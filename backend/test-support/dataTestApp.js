// Starts the app for data management tests. Unlike the other test apps it can raise the rate limits
// and send a body exactly as written. "Today" is 1 December 2026 for a user in India.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { createMemoryStore } from '../src/data/memory/memoryStore.js';
import { OPEN_REQUEST_LIMITS, START, sampleBill } from './billTestApp.js';
import { SECRET_NOTES, SECRET_NUMBER } from './documentTestApp.js';

export { START, SECRET_NOTES, SECRET_NUMBER, sampleBill };

export const RECORDS = ['bills', 'documents', 'subscriptions', 'tasks', 'appointments'];
export const EVERYTHING = [...RECORDS, 'activity', 'snoozes'];

// What the frontend's LocalStorage values look like once read from JSON. A new copy on every call.
export const localStorageData = () => ({
  version: 1,
  bills: [
    { id: 'b1', title: 'Broadband', category: 'Internet', amount: 999, dueDate: '2026-11-10', recurring: true, status: 'paid', paidAt: '2026-11-09' },
    { id: 'b2', title: 'Broadband', category: 'Internet', amount: 999, dueDate: '2026-12-10', recurring: true, status: 'pending', paidAt: null },
    { id: 3, title: 'Rent', category: 'Rent', amount: 12345.67, dueDate: '2026-12-20', recurring: false, status: 'pending' },
  ],
  documents: [
    { id: 'd1', type: 'Passport', holder: 'Asha', number: SECRET_NUMBER, issueDate: '2020-01-01', expiryDate: '2027-01-05', notes: SECRET_NOTES },
    { id: 'd2', type: 'PAN', holder: 'Asha', number: 'ABCDE1234F', issueDate: '', expiryDate: '', notes: '' },
  ],
  subscriptions: [
    { id: 's1', name: 'Netflix', cost: 649, cycle: 'Monthly', nextRenewal: '2026-12-05', autoRenew: true },
  ],
  tasks: [
    { id: 't1', title: '  Buy milk  ', priority: 'High', deadline: '2026-12-03', completed: false, completedAt: null },
    { id: 't2', title: 'File taxes', priority: 'Low', deadline: '2026-11-01', completed: true, completedAt: '2026-10-30' },
  ],
  appointments: [
    // The same ID as a bill: IDs only have to be unique within their own list.
    { id: 'b1', title: 'Dentist', date: '2026-12-04', time: '10:30', location: '', completed: false },
  ],
  // Newest first, as the frontend saves it.
  activity: [
    { id: 'x4', type: 'task', action: 'completed', title: 'File taxes', itemId: 't2', timestamp: '2026-11-30T10:00:00.000Z' },
    { id: 'x3', type: 'bill', action: 'deleted', title: 'Old bill', itemId: 'gone', timestamp: '2026-11-29T10:00:00.000Z' },
    { id: 'x2', type: 'bill', action: 'added', title: 'Old bill', itemId: 'gone', timestamp: '2026-11-28T10:00:00.000Z' },
    { id: 'x1', type: 'bill', action: 'added', title: 'Rent', timestamp: '2026-11-27T10:00:00.000Z' },
  ],
  snoozes: {
    'bill-b2': '2026-12-08', // kept
    'bill-3': '2027-01-01', // kept: exactly 31 days ahead
    'task-t1': '2026-12-01', // skipped: ended
    'task-missing': '2026-12-05', // skipped: no such item
    'document-d2': '2026-12-05', // skipped: never expires, so it has no reminder
    'subscription-s1': '2027-01-02', // skipped: 32 days ahead
  },
});

export async function startDataApp(t, { wrapStore = (store) => store, rateLimits } = {}) {
  const store = createMemoryStore();
  const time = { now: Date.parse(START) };
  const logs = [];
  const app = createApp({
    store: wrapStore(store),
    jwtSecret: randomBytes(32).toString('hex'),
    hashRounds: 4,
    clock: () => new Date(time.now),
    logger: { error: (line) => logs.push(line) },
    rateLimits: {
      ...OPEN_REQUEST_LIMITS,
      dataImport: { windowMs: 60_000, limit: 1000 },
      ...rateLimits,
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api`;

  // `raw` is sent as it is; `body` is sent as JSON.
  async function call(method, path, { body, raw, token, type = 'application/json' } = {}) {
    const sent = raw ?? (body === undefined ? undefined : JSON.stringify(body));
    const headers = {};
    if (sent !== undefined) headers['Content-Type'] = type;
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${path}`, { method, headers, body: sent });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, ...JSON.parse(text) };
  }

  async function signUp(name = 'Asha') {
    const password = randomBytes(12).toString('base64url');
    const res = await call('POST', '/auth/register', {
      body: { name, email: `${name.toLowerCase()}@example.test`, password },
    });
    assert.equal(res.status, 201, res.text);
    const { token, user } = res.data;
    const as = (method, path, body) => call(method, path, { body, token });
    const stored = (collection) => store.repos[collection].list(user.id); // creation order

    return {
      token,
      user,
      password,
      as,
      stored,
      sample: () => as('POST', '/data/sample'),
      reset: (body = { password }) => as('POST', '/data/reset', body),
      import: (body = localStorageData()) => as('POST', '/data/import', body),
      async counts(names = EVERYTHING) {
        const entries = await Promise.all(names.map(async (n) => [n, (await stored(n)).length]));
        return Object.fromEntries(entries);
      },
      async snapshot() {
        return {
          user: await store.repos.users.findById(user.id),
          records: await Promise.all(EVERYTHING.map(stored)),
        };
      },
    };
  }

  return { store, time, logs, call, signUp };
}
