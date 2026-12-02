// When a document expires, as the frontend's Documents page works it out.
// Reminders and the dashboard (Phases 8 and 9) use the same window.
import { daysBetween } from './dates.js';

export const DOCUMENT_ALERT_DAYS = 60;

// `today` is the user's calendar date, so the answer follows their time zone.
export function describeExpiry(expiryDate, today) {
  if (!expiryDate) return { expiryStatus: null, daysUntilExpiry: null };

  const daysUntilExpiry = daysBetween(today, expiryDate);
  let expiryStatus = 'valid';
  if (daysUntilExpiry < 0) expiryStatus = 'expired';
  else if (daysUntilExpiry <= DOCUMENT_ALERT_DAYS) expiryStatus = 'expiring'; // includes "today"
  return { expiryStatus, daysUntilExpiry };
}
