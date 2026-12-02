// Renewal dates and cost totals for subscriptions, as the frontend's Subscriptions page works them out.
// Reminders and the dashboard (Phases 8 and 9) use the same window.
import { addMonths, daysBetween } from './dates.js';

export const SUBSCRIPTION_SOON_DAYS = 7;

// One billing cycle later. The day stays inside shorter months (31 Jan -> 28 Feb).
export const nextRenewalDate = (date, cycle) => addMonths(date, cycle === 'Yearly' ? 12 : 1);

// `today` is the user's calendar date, so the answer follows their time zone.
export function describeRenewal(nextRenewal, today) {
  const daysUntilRenewal = daysBetween(today, nextRenewal);
  let renewalState = 'upcoming';
  if (daysUntilRenewal < 0) renewalState = 'overdue';
  else if (daysUntilRenewal === 0) renewalState = 'today';
  else if (daysUntilRenewal <= SUBSCRIPTION_SOON_DAYS) renewalState = 'soon';
  return { renewalState, daysUntilRenewal };
}

// Rupees (at most two decimals) to whole paise, so sums are exact.
export const toPaise = (rupees) => Math.round(rupees * 100);
const toRupees = (paise) => paise / 100;

// What one plan costs over a year, in paise. Exact, because monthly plans are multiplied, not divided.
export const yearlyPaise = ({ cost, cycle }) =>
  cycle === 'Yearly' ? toPaise(cost) : toPaise(cost) * 12;

// Per-month and per-year cost of one plan, in rupees. A yearly plan is divided by 12 and rounded once.
export const costPerYear = (subscription) => toRupees(yearlyPaise(subscription));
export const costPerMonth = (subscription) => toRupees(Math.round(yearlyPaise(subscription) / 12));

// Totals for a list of plans. The yearly total is exact; the monthly total is rounded once, at the end.
export function totalCosts(subscriptions) {
  const total = (list) => list.reduce((sum, s) => sum + yearlyPaise(s), 0);
  const group = (cycle) => {
    const members = subscriptions.filter((s) => s.cycle === cycle);
    return { count: members.length, yearlyPaise: total(members) };
  };
  const all = total(subscriptions);
  return {
    monthlyTotal: toRupees(Math.round(all / 12)),
    yearlyTotal: toRupees(all),
    byCycle: Object.fromEntries(
      ['Monthly', 'Yearly'].map((cycle) => {
        const { count, yearlyPaise: paise } = group(cycle);
        return [
          cycle,
          { count, monthlyTotal: toRupees(Math.round(paise / 12)), yearlyTotal: toRupees(paise) },
        ];
      }),
    ),
  };
}
