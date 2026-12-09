// The activity action of API mode: the same name as in the LocalStorage data layer, but it sends one
// request through the write layer (context/AccountWrites.js) and returns a promise of its outcome.
// The server removes every entry of the account. Entries recorded after that are kept.

export const CLEAR_ACTIVITY_KEY = 'activity:clear'

export function createActivityActions({ write }) {
  return {
    clearActivity: () => write({ module: 'activity', key: CLEAR_ACTIVITY_KEY, method: 'DELETE', path: '/activity' }),
  }
}
