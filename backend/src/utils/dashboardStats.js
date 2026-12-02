// The dashboard's figures, worked out as the frontend's insights and chart utilities do.
// Everything is calculated from the user's records on each request and nothing is stored. This file
// only does the sums and never touches storage. `today` is the user's calendar date, so every answer
// follows their time zone. Money is added up in whole paise, so totals are exact.
import { addMonths, daysBetween } from './dates.js';
import { DOCUMENT_ALERT_DAYS, describeExpiry } from './documentExpiry.js';
import { SUBSCRIPTION_SOON_DAYS, toPaise } from './subscriptionRenewal.js';

export const BILL_SOON_DAYS = 3; // the "due soon" recommendation
export const WEEK_DAYS = 7;
export const RECOMMENDATION_LIMIT = 4;
export const SPENDING_UP_PERCENT = 20; // spending this far above last month gets a recommendation
export const SPENDING_MONTHS_BACK = 5; // this month and the five before it
export const TASK_MONTHS_BACK = 3;
export const TASK_MONTHS_AHEAD = 2;
export const DOCUMENT_ALERT_LIMIT = 5;
export const RECENT_ACTIVITY_LIMIT = 6;

const toRupees = (paise) => paise / 100;
const paiseOf = (list, pick) => list.reduce((total, item) => total + toPaise(pick(item)), 0);
const monthOf = (date) => date.slice(0, 7);
// "2026-12" + 1 -> "2027-01"
const shiftMonth = (month, by) => addMonths(`${month}-01`, by).slice(0, 7);
const isPaid = (bill) => bill.status === 'paid';
const roundTo = (value, places) => Math.round(value * 10 ** places) / 10 ** places;

// ----- Bills: paid, pending (unpaid, not yet overdue) and overdue, with amounts -----
export function financialInsight(bills, today) {
  const unpaid = bills.filter((bill) => !isPaid(bill));
  const overdue = unpaid.filter((bill) => daysBetween(today, bill.dueDate) < 0);
  const pending = unpaid.filter((bill) => daysBetween(today, bill.dueDate) >= 0);
  const part = (list) => ({ amount: toRupees(paiseOf(list, (b) => b.amount)), count: list.length });
  return {
    hasBills: bills.length > 0,
    paid: part(bills.filter(isPaid)),
    pending: part(pending),
    overdue: part(overdue),
    outstanding: toRupees(paiseOf(unpaid, (b) => b.amount)),
  };
}

// ----- Spending: money paid this month against last month, counted by the month it was paid -----
export function spendingInsight(bills, today) {
  const thisMonth = monthOf(today);
  const lastMonth = shiftMonth(thisMonth, -1);
  const paidIn = (month) =>
    paiseOf(
      bills.filter((bill) => isPaid(bill) && bill.paidAt && monthOf(bill.paidAt) === month),
      (bill) => bill.amount,
    );
  const current = paidIn(thisMonth);
  const previous = paidIn(lastMonth);

  // The comparisons use whole paise, so they are exact.
  let state;
  let percent = null;
  if (current === 0 && previous === 0) state = 'none';
  else if (previous === 0) state = 'first';
  else {
    percent = roundTo(((current - previous) / previous) * 100, 2);
    if (Math.abs(current - previous) * 100 < previous) state = 'same'; // less than 1% apart
    else state = current > previous ? 'up' : 'down';
  }

  return {
    state,
    thisMonth,
    lastMonth,
    current: toRupees(current),
    previous: toRupees(previous),
    percent,
    // Exactly 20% or more above last month. Kept out of the response; only the recommendations use it.
    risenEnough: state === 'up' && (current - previous) * 100 >= SPENDING_UP_PERCENT * previous,
  };
}

// ----- Tasks: done against total, plus a seven day summary -----
export function productivityInsight(tasks, today) {
  const total = tasks.length;
  const completed = tasks.filter((task) => task.completed).length;
  const pending = tasks.filter((task) => !task.completed);
  const daysTo = (date) => daysBetween(today, date);
  return {
    total,
    completed,
    percent: total ? Math.round((completed / total) * 100) : 0,
    // Completed in the last seven days, counting today.
    doneThisWeek: tasks.filter(
      (task) => task.completed && task.completedAt && daysTo(task.completedAt) >= -(WEEK_DAYS - 1) && daysTo(task.completedAt) <= 0,
    ).length,
    dueNextWeek: pending.filter((task) => daysTo(task.deadline) >= 0 && daysTo(task.deadline) <= WEEK_DAYS).length,
    overdue: pending.filter((task) => daysTo(task.deadline) < 0).length,
  };
}

// ----- Documents that expire within the alert window, or already have -----
// A document's number and notes are never included.
export function documentAlerts(documents, today) {
  const alerts = documents
    .filter((doc) => doc.expiryDate && daysBetween(today, doc.expiryDate) <= DOCUMENT_ALERT_DAYS)
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
  return {
    count: alerts.length,
    items: alerts.slice(0, DOCUMENT_ALERT_LIMIT).map((doc) => ({
      id: doc.id,
      type: doc.type,
      holder: doc.holder,
      expiryDate: doc.expiryDate,
      ...describeExpiry(doc.expiryDate, today),
    })),
  };
}

// ----- Recommendations: only from real data, at most RECOMMENDATION_LIMIT, in this fixed order -----
// Each one is data, not wording: `id` says which rule, `tone` how urgent, `kind` the kind of record, and
// `data` the figures. The client writes the text and picks where it links.
export function buildRecommendations({ bills, documents, subscriptions, tasks }, spending, today) {
  const recommendations = [];
  const daysTo = (date) => daysBetween(today, date);
  const unpaid = bills.filter((bill) => !isPaid(bill));

  const overdueBills = unpaid.filter((bill) => daysTo(bill.dueDate) < 0);
  if (overdueBills.length) {
    recommendations.push({
      id: 'overdue-bills',
      tone: 'danger',
      kind: 'bill',
      data: { count: overdueBills.length, amount: toRupees(paiseOf(overdueBills, (b) => b.amount)) },
    });
  }

  const nextBill = unpaid
    .filter((bill) => daysTo(bill.dueDate) >= 0 && daysTo(bill.dueDate) <= BILL_SOON_DAYS)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  if (nextBill) {
    recommendations.push({
      id: 'bill-soon',
      tone: 'warning',
      kind: 'bill',
      data: {
        id: nextBill.id,
        title: nextBill.title,
        amount: nextBill.amount,
        dueDate: nextBill.dueDate,
        daysUntil: daysTo(nextBill.dueDate),
      },
    });
  }

  const expiring = documents
    .filter((doc) => doc.expiryDate && daysTo(doc.expiryDate) <= DOCUMENT_ALERT_DAYS)
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
  if (expiring[0]) {
    const left = daysTo(expiring[0].expiryDate);
    recommendations.push({
      id: 'document',
      tone: left < 0 ? 'danger' : 'warning',
      kind: 'document',
      data: {
        id: expiring[0].id,
        type: expiring[0].type,
        expiryDate: expiring[0].expiryDate,
        daysUntil: left,
        expired: left < 0,
        count: expiring.length,
      },
    });
  }

  const overdueTasks = tasks.filter((task) => !task.completed && daysTo(task.deadline) < 0);
  if (overdueTasks.length) {
    recommendations.push({
      id: 'overdue-tasks',
      tone: 'warning',
      kind: 'task',
      data: { count: overdueTasks.length },
    });
  }

  const renewal = subscriptions
    .filter((sub) => daysTo(sub.nextRenewal) >= 0 && daysTo(sub.nextRenewal) <= SUBSCRIPTION_SOON_DAYS)
    .sort((a, b) => a.nextRenewal.localeCompare(b.nextRenewal))[0];
  if (renewal) {
    recommendations.push({
      id: 'renewal',
      tone: 'info',
      kind: 'subscription',
      data: {
        id: renewal.id,
        name: renewal.name,
        cost: renewal.cost,
        nextRenewal: renewal.nextRenewal,
        daysUntil: daysTo(renewal.nextRenewal),
        autoRenew: renewal.autoRenew,
      },
    });
  }

  if (spending.risenEnough) {
    recommendations.push({
      id: 'spending-up',
      tone: 'info',
      kind: 'bill',
      data: {
        current: spending.current,
        previous: spending.previous,
        percent: spending.percent,
        lastMonth: spending.lastMonth,
      },
    });
  }

  return recommendations.slice(0, RECOMMENDATION_LIMIT);
}

// ----- Chart data. Months are "YYYY-MM"; the client writes the labels. -----

// `back` months before this one, this month, then `ahead` months after it.
export function monthWindow(today, back, ahead = 0) {
  const thisMonth = monthOf(today);
  return Array.from({ length: back + ahead + 1 }, (_, i) => shiftMonth(thisMonth, i - back));
}

// Money actually paid per month. `hidden` counts paid bills from months outside the window.
export function spendingByMonth(bills, months) {
  const totals = Object.fromEntries(months.map((month) => [month, 0]));
  let hidden = 0;
  for (const bill of bills.filter((b) => isPaid(b) && b.paidAt)) {
    const month = monthOf(bill.paidAt);
    if (month in totals) totals[month] += toPaise(bill.amount);
    else hidden += 1;
  }
  return {
    data: months.map((month) => ({ month, value: toRupees(totals[month]) })),
    hidden,
  };
}

// Amount per category, largest first. "paid" counts paid bills only, "all" every bill.
export function spendingByCategory(bills, mode) {
  const totals = new Map();
  for (const bill of bills) {
    if (mode === 'paid' && !isPaid(bill)) continue;
    const label = bill.category || 'Other';
    totals.set(label, (totals.get(label) || 0) + toPaise(bill.amount));
  }
  return [...totals]
    .filter(([, paise]) => paise > 0)
    .map(([label, paise]) => ({ label, value: toRupees(paise) }))
    .sort((a, b) => b.value - a.value);
}

// Tasks per month: completed ones in the month they were completed, pending ones in the month due.
export function tasksByMonth(tasks, months) {
  const rows = Object.fromEntries(months.map((month) => [month, { completed: 0, pending: 0 }]));
  let hidden = 0;
  for (const task of tasks) {
    const date = task.completed ? task.completedAt : task.deadline;
    const month = date ? monthOf(date) : null;
    if (month && month in rows) rows[month][task.completed ? 'completed' : 'pending'] += 1;
    else hidden += 1;
  }
  return {
    data: months.map((month) => ({ month, ...rows[month] })),
    hidden,
  };
}
