// Starts the app for bill tests and offers short ways to act as a signed-in user.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { createMemoryStore } from '../src/data/memory/memoryStore.js';

export const START = '2026-12-01T06:00:00Z'; // 1 December, late morning in India

export const sampleBill = (extra = {}) => ({
  title: 'Rent',
  category: 'Rent',
  amount: 15000,
  dueDate: '2026-12-10',
  ...extra,
});

// So that tests making many requests are not refused. Rate limits have their own tests.
const generous = { windowMs: 60_000, limit: 100_000 };
export const OPEN_REQUEST_LIMITS = { api: generous, loginAttempts: generous, loginEmail: generous };

// `wrapStore` lets a test interfere with storage, for example to make one step fail.
export async function startBillApp(
  t,
  { wrapStore = (store) => store, rateLimits, recordLimits } = {},
) {
  const store = createMemoryStore();
  const time = { now: Date.parse(START) };
  const logs = [];
  const app = createApp({
    store: wrapStore(store),
    jwtSecret: randomBytes(32).toString('hex'),
    hashRounds: 4,
    clock: () => new Date(time.now),
    logger: { error: (line) => logs.push(line) },
    rateLimits: { ...OPEN_REQUEST_LIMITS, ...rateLimits },
    recordLimits,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api`;

  async function call(method, path, { body, token } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, ...JSON.parse(text) };
  }

  // Registers a throwaway user and returns helpers bound to their token.
  async function signUp(name = 'Asha') {
    const password = randomBytes(12).toString('base64url');
    const res = await call('POST', '/auth/register', {
      body: { name, email: `${name.toLowerCase()}@example.test`, password },
    });
    assert.equal(res.status, 201, res.text);
    const { token, user } = res.data;
    const as = (method, path, body) => call(method, path, { body, token });

    return {
      token,
      user,
      password,
      as,
      async add(extra) {
        const created = await as('POST', '/bills', sampleBill(extra));
        assert.equal(created.status, 201, created.text);
        return created.data.bill;
      },
      pay: (bill) => as('PATCH', `/bills/${bill.id}/pay`),
      reopen: (bill) => as('PATCH', `/bills/${bill.id}/reopen`),
      async bills(query = '') {
        return (await as('GET', `/bills${query}`)).data.bills;
      },
      // Activity has no route yet (Phase 8), so tests read it from storage, oldest first.
      async history() {
        return store.repos.activity.list(user.id);
      },
    };
  }

  return { store, time, logs, call, signUp };
}
