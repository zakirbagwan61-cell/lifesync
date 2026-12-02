// How close a task or appointment is, as the frontend's Tasks page works it out.
// Reminders and the dashboard (Phases 8 and 9) use the same window.
import { daysBetween } from './dates.js';

export const DUE_SOON_DAYS = 2;

// `today` is the user's calendar date, so the answer follows their time zone. Only the date counts:
// an appointment later today is not overdue, even if its time has passed.
export function describeDue(date, completed, today) {
  const daysUntil = daysBetween(today, date);
  let dueState = 'pending';
  if (completed) dueState = 'completed';
  else if (daysUntil < 0) dueState = 'overdue';
  else if (daysUntil <= DUE_SOON_DAYS) dueState = 'soon';
  return { dueState, daysUntil };
}
