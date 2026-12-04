// One user must never read, change, delete or even detect anything of another's. Every route of the
// API is listed here, and a test fails if one is missing.
//
// Asha owns the data. Ben is signed in with an account of his own and tries to reach it.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, test } from 'node:test';
import { sampleAppointment } from '../test-support/appointmentTestApp.js';
import { sampleBill, startBillApp } from '../test-support/billTestApp.js';
import { EVERYTHING, localStorageData } from '../test-support/dataTestApp.js';
import { sampleDocument } from '../test-support/documentTestApp.js';
import {
  MOUNT_COUNT,
  PUBLIC_ROUTES,
  countMountedRouters,
  declaredRoutes,
} from '../test-support/routeList.js';
import { sampleSubscription } from '../test-support/subscriptionTestApp.js';
import { sampleTask } from '../test-support/taskTestApp.js';
import { createApp } from '../src/app.js';
import { createMemoryStore } from '../src/data/memory/memoryStore.js';

const MISSING = 'missing-id';
// In everything Asha writes, so that any of it appearing in an answer to Ben is noticed.
const MARK = 'ZQASHA';

// Routes that name a record. `record` picks one of Asha's, and `body` is a request that would be
// accepted if the record were the caller's own.
const ID_ROUTES = [
  ['GET /api/bills/:id', 'bill'],
  ['PATCH /api/bills/:id', 'bill', { amount: 5 }],
  ['DELETE /api/bills/:id', 'bill'],
  ['PATCH /api/bills/:id/pay', 'bill'],
  ['PATCH /api/bills/:id/reopen', 'bill'],
  ['GET /api/documents/:id', 'document'],
  // Earlier than the stored issue date: the owner would get 400, which would show the record exists.
  ['PATCH /api/documents/:id', 'document', { expiryDate: '2001-01-01' }],
  ['DELETE /api/documents/:id', 'document'],
  ['GET /api/subscriptions/:id', 'subscription'],
  ['PATCH /api/subscriptions/:id', 'subscription', { cost: 5 }],
  ['DELETE /api/subscriptions/:id', 'subscription'],
  ['PATCH /api/subscriptions/:id/renew', 'subscription'],
  ['GET /api/tasks/:id', 'task'],
  ['PATCH /api/tasks/:id', 'task', { title: 'Taken over' }],
  ['DELETE /api/tasks/:id', 'task'],
  ['PATCH /api/tasks/:id/complete', 'task'],
  ['PATCH /api/tasks/:id/reopen', 'task'],
  ['GET /api/appointments/:id', 'appointment'],
  ['PATCH /api/appointments/:id', 'appointment', { title: 'Taken over' }],
  ['DELETE /api/appointments/:id', 'appointment'],
  ['PATCH /api/appointments/:id/complete', 'appointment'],
  ['PATCH /api/appointments/:id/reopen', 'appointment'],
  ['PUT /api/reminders/snoozes/:reminderId', 'reminder', { days: 1 }],
  ['DELETE /api/reminders/snoozes/:reminderId', 'reminder'],
];

// Routes that answer with the caller's own records or figures.
const READS = [
  ['GET /api/bills', ['', '?status=pending', '?status=overdue', '?status=paid', '?category=Rent', '?limit=1&offset=1']],
  ['GET /api/bills/history', ['', '?category=Rent', '?limit=1']],
  ['GET /api/documents', ['', '?type=PAN', '?limit=1&offset=1']],
  ['GET /api/subscriptions', ['', '?cycle=Monthly', '?limit=1']],
  ['GET /api/subscriptions/summary', ['']],
  ['GET /api/tasks', ['', '?status=completed', '?priority=High', '?limit=1&offset=1']],
  ['GET /api/appointments', ['', '?status=completed', '?limit=1']],
  ['GET /api/activity', ['', '?type=bill', '?type=document']],
  ['GET /api/reminders', ['', '?kind=bill', '?kind=document']],
  ['GET /api/reminders/attention', ['', '?kind=task']],
  ['GET /api/reminders/snoozes', ['']],
  ['GET /api/dashboard', ['']],
  ['GET /api/dashboard/insights', ['']],
  ['GET /api/dashboard/charts', ['']],
  ['GET /api/calendar', ['?from=2026-11-01&to=2026-12-31', '?from=2030-01-01&to=2030-01-31']],
  ['GET /api/search', [`?q=${MARK}`, '?q=a&sort=date', `?q=${MARK}&type=document&limit=5`]],
];

// Routes that create or change something, with a request that is valid apart from what a test adds.
const WRITES = {
  'POST /api/auth/register': () => ({ name: 'Eve', email: 'eve@example.test', password: 'long-enough-1' }),
  'POST /api/auth/login': (who) => ({ email: who.user.email, password: who.password }),
  'POST /api/auth/logout': () => ({}),
  'PATCH /api/auth/me': () => ({ name: 'Renamed' }),
  'PUT /api/auth/password': (who) => ({ currentPassword: who.password, newPassword: 'long-enough-2' }),
  'DELETE /api/auth/me': (who) => ({ password: who.password }),
  'POST /api/bills': () => sampleBill(),
  'PATCH /api/bills/:id': () => ({ amount: 5 }),
  'PATCH /api/bills/:id/pay': () => ({}),
  'PATCH /api/bills/:id/reopen': () => ({}),
  'DELETE /api/bills/:id': () => ({}),
  'POST /api/documents': () => sampleDocument(),
  'PATCH /api/documents/:id': () => ({ holder: 'Renamed' }),
  'DELETE /api/documents/:id': () => ({}),
  'POST /api/subscriptions': () => sampleSubscription(),
  'PATCH /api/subscriptions/:id': () => ({ cost: 5 }),
  'PATCH /api/subscriptions/:id/renew': () => ({}),
  'DELETE /api/subscriptions/:id': () => ({}),
  'POST /api/tasks': () => sampleTask(),
  'PATCH /api/tasks/:id': () => ({ title: 'Renamed' }),
  'PATCH /api/tasks/:id/complete': () => ({}),
  'PATCH /api/tasks/:id/reopen': () => ({}),
  'DELETE /api/tasks/:id': () => ({}),
  'POST /api/appointments': () => sampleAppointment(),
  'PATCH /api/appointments/:id': () => ({ title: 'Renamed' }),
  'PATCH /api/appointments/:id/complete': () => ({}),
  'PATCH /api/appointments/:id/reopen': () => ({}),
  'DELETE /api/appointments/:id': () => ({}),
  'DELETE /api/activity': () => ({}),
  'PUT /api/reminders/snoozes/:reminderId': () => ({ days: 1 }),
  'DELETE /api/reminders/snoozes/:reminderId': () => ({}),
  'POST /api/data/sample': () => ({}),
  'POST /api/data/reset': (who) => ({ password: who.password }),
  'POST /api/data/import': () => localStorageData(),
};

const split = (route) => route.split(' ');
const pathOf = (route, id = MISSING) =>
  split(route)[1].replace(/^\/api/, '').replace(/:\w+/, id);

// Starts the app with Asha's records in every state, and Ben with nothing.
async function setUp(t) {
  const app = await startBillApp(t);
  const asha = await app.signUp('Asha');
  const ben = await app.signUp('Ben');

  const create = async (path, body) => {
    const res = await asha.as('POST', path, body);
    assert.equal(res.status, 201, res.text);
    return Object.values(res.data)[0];
  };
  const done = async (res) => assert.equal((await res).status, 200);

  const openBill = await create('/bills', sampleBill({ title: `${MARK} open`, amount: 7771.13 }));
  const paidBill = await create('/bills', sampleBill({ title: `${MARK} paid`, recurring: true }));
  await done(asha.pay(paidBill));
  const document = await create(
    '/documents',
    sampleDocument({ holder: `${MARK} holder`, number: `${MARK}-9931`, notes: `${MARK} notes` }),
  );
  const forever = await create(
    '/documents',
    sampleDocument({ holder: `${MARK} forever`, expiryDate: '' }),
  );
  const plan = await create('/subscriptions', sampleSubscription({ name: `${MARK} plan` }));
  const lastPlan = await create(
    '/subscriptions',
    sampleSubscription({ name: `${MARK} last`, nextRenewal: '2100-12-31' }),
  );
  const openTask = await create('/tasks', sampleTask({ title: `${MARK} open` }));
  const doneTask = await create('/tasks', sampleTask({ title: `${MARK} done` }));
  await done(asha.as('PATCH', `/tasks/${doneTask.id}/complete`));
  const openVisit = await create('/appointments', sampleAppointment({ title: `${MARK} open` }));
  const doneVisit = await create(
    '/appointments',
    sampleAppointment({ title: `${MARK} done`, location: `${MARK} place` }),
  );
  await done(asha.as('PATCH', `/appointments/${doneVisit.id}/complete`));
  await done(asha.as('PUT', `/reminders/snoozes/bill-${openBill.id}`, { days: 7 }));

  // Each of Asha's records in each state that changes what the owner would be told.
  const records = {
    bill: [openBill.id, paidBill.id],
    document: [document.id, forever.id],
    subscription: [plan.id, lastPlan.id],
    task: [openTask.id, doneTask.id],
    appointment: [openVisit.id, doneVisit.id],
    reminder: [
      `bill-${openBill.id}`, // snoozed
      `bill-${paidBill.id}`, // cannot be snoozed
      `document-${forever.id}`, // has no reminder
      `task-${openTask.id}`,
    ],
  };

  // Everything stored for one user.
  const snapshot = async (who) => ({
    user: await app.store.repos.users.findById(who.user.id),
    records: await Promise.all(EVERYTHING.map((name) => app.store.repos[name].list(who.user.id))),
  });

  return { ...app, asha, ben, records, snapshot };
}

describe('the list of routes', () => {
  test('covers every router of the app', () => {
    const app = createApp({ store: createMemoryStore(), jwtSecret: randomBytes(32).toString('hex') });

    assert.equal(countMountedRouters(app), MOUNT_COUNT);
    assert.equal(declaredRoutes().length, 57);
  });

  test('leaves no route without a cross-user test', () => {
    const covered = new Set([
      ...PUBLIC_ROUTES,
      ...ID_ROUTES.map(([route]) => route),
      ...READS.map(([route]) => route),
      ...Object.keys(WRITES),
      'GET /api/auth/me',
    ]);

    assert.deepEqual([...covered].sort(), declaredRoutes().sort());
  });

  test('has a write request for every route that changes something', () => {
    const changing = declaredRoutes().filter((route) => !route.startsWith('GET '));

    assert.deepEqual(Object.keys(WRITES).sort(), changing.sort());
  });
});

describe('a route that needs a login', () => {
  const protectedRoutes = declaredRoutes().filter((route) => !PUBLIC_ROUTES.includes(route));
  const base64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

  // Asha's ID put into Ben's genuine token, keeping Ben's signature.
  function tampered(token, userId) {
    const [header, payload, signature] = token.split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url'));
    return [header, base64({ ...claims, sub: userId }), signature].join('.');
  }

  const cases = {
    'no token': async () => undefined,
    'a token that is not one': async () => 'not-a-token',
    'a token altered to name another user': async ({ ben, asha }) =>
      tampered(ben.token, asha.user.id),
    'a token from before signing out': async ({ ben }) => {
      await ben.as('POST', '/auth/logout');
      return ben.token;
    },
    'a token of a deleted account': async ({ ben }) => {
      await ben.as('DELETE', '/auth/me', { password: ben.password });
      return ben.token;
    },
    'an expired token': async ({ ben, time }) => {
      time.now += 25 * 60 * 60 * 1000;
      return ben.token;
    },
  };

  for (const [name, makeToken] of Object.entries(cases)) {
    test(`refuses ${name}`, async (t) => {
      const world = await setUp(t);
      const token = await makeToken(world);
      const before = await world.snapshot(world.asha);

      for (const route of protectedRoutes) {
        const [method] = split(route);
        const body = method === 'GET' ? undefined : (WRITES[route]?.(world.ben) ?? {});
        const res = await world.call(method, pathOf(route, world.records.bill[0]), { token, body });
        assert.equal(res.status, 401, route);
        assert.equal(res.error.code, 'UNAUTHORIZED', route);
      }
      assert.deepEqual(await world.snapshot(world.asha), before);
    });
  }
});

describe('another user’s record', () => {
  for (const [route, kind, body] of ID_ROUTES) {
    test(`looks missing to ${route}`, async (t) => {
      const { ben, asha, records, snapshot } = await setUp(t);
      const [method] = split(route);
      const before = await snapshot(asha);
      const bensBefore = await snapshot(ben);

      for (const id of records[kind]) {
        // A reminder keeps its kind: "task-<their id>" is compared with "task-<no such id>".
        const nothing = kind === 'reminder' ? `${id.split('-')[0]}-${MISSING}` : MISSING;
        const theirs = await ben.as(method, pathOf(route, id), body);
        const missing = await ben.as(method, pathOf(route, nothing), body);

        assert.equal(theirs.status, 404, `${route} ${id}: ${theirs.text}`);
        assert.equal(theirs.text, missing.text);
      }

      assert.deepEqual(await snapshot(asha), before);
      assert.deepEqual(await snapshot(ben), bensBefore);
    });
  }

  test('cannot be reached through another kind of record', async (t) => {
    const { ben, asha, records, snapshot } = await setUp(t);
    const before = await snapshot(asha);

    for (const collection of ['bills', 'documents', 'subscriptions', 'tasks', 'appointments']) {
      for (const id of Object.values(records).flat()) {
        assert.equal((await ben.as('GET', `/${collection}/${id}`)).status, 404);
        assert.equal((await ben.as('DELETE', `/${collection}/${id}`)).status, 404);
      }
    }
    assert.deepEqual(await snapshot(asha), before);
  });
});

describe('another user’s lists and figures', () => {
  for (const [route, queries] of READS) {
    test(`${route} answers as if there were no other users`, async (t) => {
      const { ben, asha, records, signUp } = await setUp(t);
      const carol = await signUp('Carol'); // signed up after Asha's records, and also empty
      const ashas = [asha.user.id, MARK, '7771.13', ...records.bill, ...records.document,
        ...records.subscription, ...records.task, ...records.appointment];

      for (const query of queries) {
        const path = `${split(route)[1].replace(/^\/api/, '')}${query}`;
        const bens = await ben.as('GET', path);

        assert.equal(bens.status, 200, `${path}: ${bens.text}`);
        assert.equal(bens.text, (await carol.as('GET', path)).text, path);
        for (const value of ashas) {
          // The search for the marker must not even echo it.
          assert.ok(!bens.text.includes(value), `${path} shows ${value}`);
        }
      }
    });
  }

  test('are there for the owner, so that the comparison means something', async (t) => {
    const { asha } = await setUp(t);

    for (const path of ['/bills', '/documents', '/subscriptions', '/tasks', '/appointments',
      '/activity', '/reminders', '/dashboard', `/search?q=${MARK}`,
      '/calendar?from=2026-11-01&to=2026-12-31']) {
      assert.ok((await asha.as('GET', path)).text.includes(MARK), path);
    }
  });
});

describe('naming another user in a request', () => {
  for (const [route, build] of Object.entries(WRITES)) {
    test(`is refused by ${route}`, async (t) => {
      const { ben, asha, call, snapshot, store } = await setUp(t);
      const [method] = split(route);
      const before = await snapshot(asha);
      const bensBefore = await snapshot(ben);
      const token = PUBLIC_ROUTES.includes(route) ? undefined : ben.token;
      const path = pathOf(route);

      const attempts = [];
      for (const field of ['userId', 'ownerId', 'id']) {
        attempts.push(call(method, path, { token, body: { ...build(ben), [field]: asha.user.id } }));
      }
      attempts.push(call(method, `${path}?userId=${asha.user.id}`, { token, body: build(ben) }));

      for (const res of await Promise.all(attempts)) {
        assert.equal(res.status, 400, `${route}: ${res.text}`);
        assert.equal(res.error.code, 'VALIDATION_ERROR', route);
      }
      assert.deepEqual(await snapshot(asha), before);
      assert.deepEqual(await snapshot(ben), bensBefore);
      assert.equal(await store.repos.users.findByEmail('eve@example.test'), null);
    });
  }

  test('is refused by the profile too', async (t) => {
    const { ben, asha } = await setUp(t);

    const asked = await ben.as('GET', `/auth/me?userId=${asha.user.id}`);

    assert.equal(asked.status, 400);
    assert.equal((await ben.as('GET', '/auth/me')).data.user.id, ben.user.id);
  });
});

describe('what one user does to their own account and data', () => {
  const actions = {
    'changes their profile': (ben) => ben.as('PATCH', '/auth/me', { name: 'Asha', timeZone: 'UTC' }),
    'signs out': (ben) => ben.as('POST', '/auth/logout'),
    'changes their password': (ben) =>
      ben.as('PUT', '/auth/password', { currentPassword: ben.password, newPassword: 'long-enough-2' }),
    'deletes their account': (ben) => ben.as('DELETE', '/auth/me', { password: ben.password }),
    'clears their history': (ben) => ben.as('DELETE', '/activity'),
    'loads sample data': (ben) => ben.as('POST', '/data/sample'),
    'resets their data': (ben) => ben.as('POST', '/data/reset', { password: ben.password }),
    'imports data': (ben) => ben.as('POST', '/data/import', localStorageData()),
  };

  for (const [name, act] of Object.entries(actions)) {
    test(`leaves others untouched when they ${name.replace(/^\w+/, (verb) => verb)}`, async (t) => {
      const { ben, asha, snapshot } = await setUp(t);
      const before = await snapshot(asha);

      const res = await act(ben);

      assert.ok(res.status < 300, res.text);
      assert.deepEqual(await snapshot(asha), before);
      assert.equal((await asha.as('GET', '/auth/me')).status, 200); // still signed in
    });
  }

  test('cannot be confirmed with another user’s password', async (t) => {
    const { ben, asha, snapshot } = await setUp(t);
    const before = await snapshot(asha);
    const bensBefore = await snapshot(ben);

    for (const [method, path, body] of [
      ['PUT', '/auth/password', { currentPassword: asha.password, newPassword: 'long-enough-2' }],
      ['DELETE', '/auth/me', { password: asha.password }],
      ['POST', '/data/reset', { password: asha.password }],
    ]) {
      const res = await ben.as(method, path, body);
      assert.equal(res.error.code, 'INCORRECT_PASSWORD', `${method} ${path}`);
    }
    assert.deepEqual(await snapshot(asha), before);
    assert.deepEqual(await snapshot(ben), bensBefore);
  });
});
