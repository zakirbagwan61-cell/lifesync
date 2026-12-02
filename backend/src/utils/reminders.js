// Reminders are worked out from the user's other records every time they are asked for, never stored.
// This file only does the sums, as the frontend's reminders and attention utilities do; it never
// touches storage. Phases 9 and 10 (dashboard, calendar) use the same functions.
import { daysBetween } from './dates.js';
import { DOCUMENT_ALERT_DAYS } from './documentExpiry.js';

export const REMINDER_KINDS = ['bill', 'document', 'subscription', 'task', 'appointment'];

// How many days before its date an item starts showing as "upcoming".
export const LEAD_DAYS = {
  bill: 30,
  subscription: 30,
  document: DOCUMENT_ALERT_DAYS,
  task: 30,
  appointment: 30,
};

export const ATTENTION_WEEK_DAYS = 7;
export const COMPLETED_LIMIT = 50;
export const SNOOZE_DAYS = [1, 3, 7, 30];

// Where each kind of record is stored.
export const COLLECTION_FOR_KIND = {
  bill: 'bills',
  document: 'documents',
  subscription: 'subscriptions',
  task: 'tasks',
  appointment: 'appointments',
};

// "bill-123" -> { kind: 'bill', sourceId: '123' }, or null when it is not a reminder id.
export function parseReminderId(reminderId) {
  const match = /^(bill|document|subscription|task|appointment)-(.+)$/.exec(reminderId);
  return match ? { kind: match[1], sourceId: match[2] } : null;
}

// The reminders for the given records, in a fixed order (bills, documents, subscriptions, tasks,
// appointments; each in creation order). `daysUntil` counts from the user's `today`.
// Titles match the activity history. A document's number and notes are never included.
export function buildReminders(
  { bills = [], documents = [], subscriptions = [], tasks = [], appointments = [] },
  today,
) {
  const make = (kind, record, fields) => ({
    id: `${kind}-${record.id}`,
    kind,
    sourceId: record.id,
    ...fields,
    daysUntil: daysBetween(today, fields.date),
  });

  return [
    ...bills.map((bill) =>
      make('bill', bill, {
        title: bill.title,
        label: 'Bill due',
        date: bill.dueDate,
        completed: bill.status === 'paid',
        meta: { amount: bill.amount },
      }),
    ),
    // Only documents that have an expiry date create reminders.
    ...documents
      .filter((document) => document.expiryDate)
      .map((document) =>
        make('document', document, {
          title: `${document.type} (${document.holder})`,
          label: 'Document expires',
          date: document.expiryDate,
          completed: false,
          meta: {},
        }),
      ),
    ...subscriptions.map((subscription) =>
      make('subscription', subscription, {
        title: subscription.name,
        label: 'Subscription renews',
        date: subscription.nextRenewal,
        completed: false,
        meta: { cost: subscription.cost, cycle: subscription.cycle },
      }),
    ),
    ...tasks.map((task) =>
      make('task', task, {
        title: task.title,
        label: 'Task due',
        date: task.deadline,
        completed: task.completed,
        meta: { priority: task.priority },
      }),
    ),
    ...appointments.map((appointment) =>
      make('appointment', appointment, {
        title: appointment.title,
        label: 'Appointment',
        date: appointment.date,
        completed: appointment.completed,
        meta: { time: appointment.time, location: appointment.location },
      }),
    ),
  ];
}

// Sorts reminders into four groups. `snoozes` maps a reminder id to the date it is hidden until,
// for example { 'bill-123': '2026-12-05' }. A snooze hides a reminder until that date arrives.
// The order of the checks matters: completed first, then snoozed, then overdue, then upcoming.
// Anything further away than its lead time is not a reminder yet, unless it was snoozed.
export function groupReminders(reminders, snoozes, today) {
  const groups = { overdue: [], upcoming: [], snoozed: [], completed: [] };

  for (const reminder of reminders) {
    if (reminder.completed) {
      groups.completed.push(reminder);
      continue;
    }
    const until = snoozes[reminder.id];
    if (until && daysBetween(today, until) > 0) {
      groups.snoozed.push({ ...reminder, snoozedUntil: until });
    } else if (reminder.daysUntil < 0) {
      groups.overdue.push(reminder);
    } else if (reminder.daysUntil <= LEAD_DAYS[reminder.kind]) {
      groups.upcoming.push(reminder);
    }
  }

  // Sorting is stable, so reminders with the same date keep their order above.
  const byDate = (a, b) => a.date.localeCompare(b.date);
  groups.overdue.sort(byDate);
  groups.upcoming.sort(byDate);
  groups.snoozed.sort((a, b) => a.snoozedUntil.localeCompare(b.snoozedUntil));
  groups.completed.sort((a, b) => b.date.localeCompare(a.date)); // most recent first
  return groups;
}

// A reminder can be snoozed while it is overdue or upcoming (checked as if nothing were snoozed).
export const isSnoozable = (reminder) =>
  !reminder.completed && reminder.daysUntil <= LEAD_DAYS[reminder.kind];

// The four lists behind the dashboard's "Needs attention" panel. They come from the same groups, so
// snoozed and completed reminders are left out.
//   today   - upcoming and due today; appointments first (by time), then everything else
//   week    - upcoming and due today up to 7 days from now
//   overdue - already past
//   all     - overdue, then everything upcoming
export function buildAttention(groups) {
  const today = groups.upcoming
    .filter((reminder) => reminder.daysUntil === 0)
    .sort((a, b) => {
      const aIsAppointment = a.kind === 'appointment';
      if (aIsAppointment !== (b.kind === 'appointment')) return aIsAppointment ? -1 : 1;
      return aIsAppointment ? (a.meta.time || '').localeCompare(b.meta.time || '') : 0;
    });

  return {
    today,
    week: groups.upcoming.filter((reminder) => reminder.daysUntil <= ATTENTION_WEEK_DAYS),
    overdue: groups.overdue,
    all: [...groups.overdue, ...groups.upcoming],
  };
}
