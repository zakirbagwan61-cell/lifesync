// Calendar dates are "YYYY-MM-DD" text, as in the frontend. All arithmetic is done in UTC, so the
// server's own time zone never changes a result. Only dateInZone() asks "what day is it for this user?".

export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';
const DAY_MS = 24 * 60 * 60 * 1000;

// "2026-11-16" -> { y: 2026, m: 11, d: 16 }, or null when it is not a real date.
export function parseDateOnly(text) {
  const match = typeof text === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const [y, m, d] = match.slice(1).map(Number);
  const check = new Date(Date.UTC(y, m - 1, d));
  const real =
    check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === d;
  return real ? { y, m, d } : null;
}

function requireDate(text) {
  const parts = parseDateOnly(text);
  if (!parts) throw new RangeError('Expected a real YYYY-MM-DD date.');
  return parts;
}

const toUtc = (text) => {
  const { y, m, d } = requireDate(text);
  return Date.UTC(y, m - 1, d);
};

const format = (time) => new Date(time).toISOString().slice(0, 10);

export const addDays = (text, days) => format(toUtc(text) + days * DAY_MS);

// "2026-01-31" + 1 month -> "2026-02-28" (the day stays inside the shorter month)
export function addMonths(text, months) {
  const { y, m, d } = requireDate(text);
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return format(Date.UTC(y, m - 1 + months, Math.min(d, lastDay)));
}

// Whole days from one date to another: negative when `to` is earlier.
export const daysBetween = (from, to) => Math.round((toUtc(to) - toUtc(from)) / DAY_MS);

export function isValidTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || timeZone === '') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

// The calendar date at a given moment for someone in `timeZone`.
export function dateInZone(instant, timeZone = DEFAULT_TIME_ZONE) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const part = (type) => parts.find((p) => p.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
