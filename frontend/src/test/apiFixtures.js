// What the backend answers for the records in fixtures.js: the same records, plus the values the
// server adds to them (see backend/API.md). Used by the tests of API mode.
import { activity, appointments, bills, documents, subscriptions, tasks } from './fixtures'

const stamps = { createdAt: '2026-11-01T08:00:00.000Z', updatedAt: '2026-11-02T08:00:00.000Z' }
const withExtras = (records, extras) => records.map((record) => ({ ...record, ...extras, ...stamps }))

// The seven lists, as the `data` of each answer. A new copy every time, so a test may change it.
export function apiAnswers(overrides = {}) {
  return structuredClone({
    '/api/bills': { bills: withExtras(bills, { dueState: 'pending' }) },
    '/api/documents': { documents: withExtras(documents, { expiryStatus: 'valid', daysUntilExpiry: 45 }) },
    '/api/subscriptions': {
      subscriptions: withExtras(subscriptions, {
        renewalState: 'upcoming',
        daysUntilRenewal: 2,
        monthlyCost: 100,
        yearlyCost: 1200,
      }),
    },
    '/api/tasks': { tasks: withExtras(tasks, { dueState: 'pending', daysUntilDeadline: 3 }) },
    '/api/appointments': { appointments: withExtras(appointments, { dueState: 'pending', daysUntilDate: 3 }) },
    '/api/activity': { activity },
    '/api/reminders/snoozes': {
      snoozes: [
        { reminderId: 'bill-b-rent', snoozedUntil: '2026-11-27' },
        { reminderId: 'task-t-fees', snoozedUntil: '2026-12-01' },
      ],
    },
    ...overrides,
  })
}

// The answers of an account that has nothing yet.
export const emptyAnswers = () =>
  apiAnswers({
    '/api/bills': { bills: [] },
    '/api/documents': { documents: [] },
    '/api/subscriptions': { subscriptions: [] },
    '/api/tasks': { tasks: [] },
    '/api/appointments': { appointments: [] },
    '/api/activity': { activity: [] },
    '/api/reminders/snoozes': { snoozes: [] },
  })

export const ok = (data) => new Response(JSON.stringify({ success: true, data }), { status: 200 })

export const refused = (status, code, headers) =>
  new Response(JSON.stringify({ success: false, error: { code, message: code } }), { status, headers })

// A stand-in fetch for the seven lists. `replies` replaces the reply for an address with a function
// of the request's options. An address that is not listed fails the test that asked for it.
export function dataFetch({ answers = apiAnswers(), replies = {} } = {}) {
  return async (url, init) => {
    if (replies[url]) return replies[url](init)
    if (url in answers) return ok(answers[url])
    throw new Error(`Unexpected request: ${url}`)
  }
}

// A reply that never comes: it ends only when the request is cancelled, as with the real fetch.
export const silent = ({ signal }) =>
  new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
  })
