// POST /api/data/sample: the frontend's sample records, for an account that has none.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { EVERYTHING, RECORDS, sampleBill, startDataApp } from '../test-support/dataTestApp.js';
import { buildSampleData } from '../src/utils/sampleData.js';

const CREATED = { bills: 5, documents: 5, subscriptions: 4, tasks: 5, appointments: 4 };

describe('buildSampleData', () => {
  test('dates everything from the given day', () => {
    const data = buildSampleData('2026-12-31');

    assert.equal(data.bills[0].dueDate, '2027-01-03');
    assert.equal(data.bills[4].paidAt, '2026-12-10');
    assert.equal(data.documents[3].expiryDate, '2027-02-14');
    assert.equal(data.tasks[4].completedAt, '2026-12-25');
    assert.deepEqual(
      Object.fromEntries(Object.entries(data).map(([name, list]) => [name, list.length])),
      CREATED,
    );
  });
});

describe('POST /api/data/sample', () => {
  test('creates the sample set and no activity', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();

    const res = await asha.sample();

    assert.equal(res.status, 201, res.text);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(res.data, { created: CREATED });
    assert.deepEqual(await asha.counts(), { ...CREATED, activity: 0, snoozes: 0 });
    assert.ok((await asha.stored('bills')).every((bill) => bill.generatedFromId === null));
  });

  test('gives records that the rest of the API understands', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    await asha.sample();

    const dashboard = (await asha.as('GET', '/dashboard')).data;
    const found = (await asha.as('GET', '/search?q=netflix')).data;

    assert.deepEqual(dashboard.summary, {
      pendingBills: { count: 4, outstanding: 18248 },
      subscriptionsPerMonth: 1000.42,
      documentAlerts: 2,
      tasks: { today: 1, overdue: 1 },
    });
    assert.equal(found.total, 1);
  });

  test('uses the user’s own today', async (t) => {
    const { signUp, time } = await startDataApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await ben.as('PATCH', '/auth/me', { timeZone: 'America/New_York' });
    // 20:00 UTC on 1 December: already 2 December in India, still 1 December in New York.
    time.now = Date.parse('2026-12-01T20:00:00Z');

    await asha.sample();
    await ben.sample();

    assert.equal((await asha.stored('tasks'))[2].deadline, '2026-12-02');
    assert.equal((await ben.stored('tasks'))[2].deadline, '2026-12-01');
  });

  test('is refused while the account has any record, and when repeated', async (t) => {
    const { signUp } = await startDataApp(t);
    const own = {
      bills: sampleBill(),
      documents: { type: 'PAN', holder: 'A', number: 'N1' },
      subscriptions: { name: 'S', cost: 1, cycle: 'Monthly', nextRenewal: '2026-12-10' },
      tasks: { title: 'T', priority: 'Low', deadline: '2026-12-10' },
      appointments: { title: 'A', date: '2026-12-10', time: '10:00' },
    };

    for (const name of RECORDS) {
      const user = await signUp(name);
      assert.equal((await user.as('POST', `/${name}`, own[name])).status, 201);
      const before = await user.snapshot();

      const res = await user.sample();

      assert.equal(res.status, 409, name);
      assert.equal(res.error.code, 'DATA_NOT_EMPTY');
      assert.deepEqual(await user.snapshot(), before);
    }

    const asha = await signUp('Asha');
    await asha.sample();
    assert.equal((await asha.sample()).status, 409);
    assert.equal((await asha.counts()).bills, 5);
  });

  test('works when only history is left, and keeps it', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    const { bill } = (await asha.as('POST', '/bills', sampleBill())).data;
    await asha.as('DELETE', `/bills/${bill.id}`);

    assert.equal((await asha.sample()).status, 201);
    assert.equal((await asha.counts()).activity, 2);
  });

  test('accepts an empty object and rejects any field', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();

    const bad = await asha.as('POST', '/data/sample', { userId: 'someone' });

    assert.equal(bad.status, 400);
    assert.deepEqual(Object.keys(bad.error.fields), ['userId']);
    assert.equal((await asha.as('POST', '/data/sample', {})).status, 201);
  });

  test('requires a login and affects only the signed-in user', async (t) => {
    const { call, signUp } = await startDataApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');

    assert.equal((await call('POST', '/data/sample')).status, 401);
    await asha.sample();

    assert.deepEqual(Object.values(await ben.counts()), EVERYTHING.map(() => 0));
    await asha.as('POST', '/auth/logout');
    assert.equal((await asha.sample()).status, 401);
  });

  test('only answers POST', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();

    for (const path of ['/data/sample', '/data/reset', '/data/import', '/data']) {
      assert.equal((await asha.as('GET', path)).status, 404, path);
    }
  });
});
