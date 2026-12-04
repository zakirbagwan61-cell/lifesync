// Makes a request address safe to log. Only words that are part of the API's own routes are kept:
// record IDs, and anything else a client put in the address, become ":id". The query is dropped.
//   "/api/bills/abc123/pay?x=1" -> "/api/bills/:id/pay"

// Every fixed word in a route. A new route word must be added here; a test checks this.
export const ROUTE_WORDS = new Set([
  'activity',
  'api',
  'appointments',
  'attention',
  'auth',
  'bills',
  'calendar',
  'charts',
  'complete',
  'dashboard',
  'data',
  'documents',
  'health',
  'history',
  'import',
  'insights',
  'login',
  'logout',
  'me',
  'password',
  'pay',
  'register',
  'reminders',
  'renew',
  'reopen',
  'reset',
  'sample',
  'search',
  'snoozes',
  'subscriptions',
  'summary',
  'tasks',
]);

const MAX_SEGMENTS = 8; // more than any real route, so a very long address gives a short line

export function safePath(url) {
  const segments = String(url ?? '')
    .split(/[?#]/)[0]
    .split('/')
    .filter(Boolean);

  const safe = segments.slice(0, MAX_SEGMENTS).map((segment) => {
    // Routes match whatever the capitals, so the log does too.
    const word = segment.toLowerCase();
    return ROUTE_WORDS.has(word) ? word : ':id';
  });
  if (segments.length > MAX_SEGMENTS) safe.push('...');
  return `/${safe.join('/')}`;
}
