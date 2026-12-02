// GET /api/dashboard: the summary figures, document alerts and recent activity.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SECRET_NOTES, SECRET_NUMBER } from '../test-support/documentTestApp.js';
import { startReminderApp } from '../test-support/reminderTestApp.js';

const routes = [
  ['GET', '/dashboard'],
  ['GET', '/dashboard/insights'],
  ['GET', '/dashboard/charts'],
];

describe('GET /api/dashboard', () => {
  test('is empty for a new account', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    const res = await asha.as('GET', '/dashboard');

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(res.data, {
      summary: {
        pendingBills: { count: 0, outstanding: 0 },
        subscriptionsPerMonth: 0,
        documentAlerts: 0,
        tasks: { today: 0, overdue: 0 },
      },
      documentAlerts: { count: 0, items: [] },
      recentActivity: [],
      hasAnyData: false,
    });
  });

  test('works out the summary figures from every kind of record', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const paid = await asha.addBill({ amount: 700 });
    await asha.addBill({ amount: 1200.5, dueDate: '2026-12-09' });
    await asha.addBill({ amount: 99.5, dueDate: '2026-11-20' }); // overdue
    await asha.pay(paid);
    await asha.addSubscription({ cost: 649, cycle: 'Monthly' });
    await asha.addSubscription({ name: 'Prime', cost: 1200, cycle: 'Yearly' });
    await asha.addDocument({ expiryDate: '2027-01-15' });
    await asha.addDocument({ expiryDate: '2027-06-01' }); // too far away
    await asha.addTask({ deadline: '2026-12-01' });
    await asha.addTask({ deadline: '2026-12-01' });
    await asha.addTask({ deadline: '2026-11-25' });
    const done = await asha.addTask({ deadline: '2026-11-01' });
    await asha.as('PATCH', `/tasks/${done.id}/complete`);

    const { summary, hasAnyData } = (await asha.as('GET', '/dashboard')).data;

    assert.equal(hasAnyData, true);
    assert.deepEqual(summary.pendingBills, { count: 2, outstanding: 1300 });
    assert.equal(summary.subscriptionsPerMonth, 749);
    assert.equal(summary.documentAlerts, 1);
    assert.deepEqual(summary.tasks, { today: 2, overdue: 1 });
  });

  test('adds money in exact paise', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addBill({ amount: 0.1 });
    await asha.addBill({ amount: 0.2 });
    await asha.addSubscription({ cost: 0.1, cycle: 'Yearly' });
    await asha.addSubscription({ cost: 10_000_000, cycle: 'Monthly' });

    const { summary } = (await asha.as('GET', '/dashboard')).data;

    assert.equal(summary.pendingBills.outstanding, 0.3);
    assert.equal(summary.subscriptionsPerMonth, 10_000_000.01);
  });

  test('follows what happens to the records', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill({ amount: 500 });
    const task = await asha.addTask({ deadline: '2026-12-01' });
    const doc = await asha.addDocument({ expiryDate: '2026-12-20' });
    const read = async () => (await asha.as('GET', '/dashboard')).data.summary;
    assert.equal((await read()).pendingBills.count, 1);

    await asha.pay(bill);
    await asha.as('PATCH', `/tasks/${task.id}/complete`);
    await asha.as('DELETE', `/documents/${doc.id}`);
    const after = await read();

    assert.deepEqual(after.pendingBills, { count: 0, outstanding: 0 });
    assert.equal(after.tasks.today, 0);
    assert.equal(after.documentAlerts, 0);
  });

  test('lists five alerts, soonest first, but counts them all', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    for (const expiryDate of [
      '2026-12-30', '2027-01-10', '2026-11-15', '2026-12-05', '2027-01-25', '2026-12-12', '2027-01-29',
    ]) {
      await asha.addDocument({ expiryDate, issueDate: '2010-01-01' });
    }

    const { documentAlerts } = (await asha.as('GET', '/dashboard')).data;

    assert.equal(documentAlerts.count, 7);
    assert.deepEqual(
      documentAlerts.items.map((item) => item.expiryDate),
      ['2026-11-15', '2026-12-05', '2026-12-12', '2026-12-30', '2027-01-10'],
    );
    assert.equal(documentAlerts.items[0].expiryStatus, 'expired');
    assert.equal(documentAlerts.items[0].daysUntilExpiry, -16);
    assert.equal(documentAlerts.items[1].expiryStatus, 'expiring');
  });

  test('returns the six newest activity entries, newest first', async (t) => {
    const { signUp, time } = await startReminderApp(t);
    const asha = await signUp();
    for (let i = 1; i <= 8; i += 1) {
      time.now += 1000;
      await asha.addTask({ title: `Task ${i}` });
    }

    const { recentActivity } = (await asha.as('GET', '/dashboard')).data;

    assert.deepEqual(
      recentActivity.map((entry) => entry.title),
      ['Task 8', 'Task 7', 'Task 6', 'Task 5', 'Task 4', 'Task 3'],
    );
    assert.deepEqual(Object.keys(recentActivity[0]).sort(), [
      'action',
      'id',
      'itemId',
      'timestamp',
      'title',
      'type',
    ]);
  });

  test('any one kind of record is enough for hasAnyData', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    await asha.addAppointment();

    assert.equal((await asha.as('GET', '/dashboard')).data.hasAnyData, true);
  });

  test('follows the user’s time zone for today', async (t) => {
    const { signUp, time } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addTask({ deadline: '2026-12-01' });
    assert.deepEqual((await asha.as('GET', '/dashboard')).data.summary.tasks, { today: 1, overdue: 0 });

    // 20:00 UTC on 1 December is already 2 December in India.
    time.now = Date.parse('2026-12-01T20:00:00Z');

    assert.deepEqual((await asha.as('GET', '/dashboard')).data.summary.tasks, { today: 0, overdue: 1 });
  });

  test('never exposes a document number, notes or any user id', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addDocument({ expiryDate: '2026-12-20' });

    for (const path of ['/dashboard', '/dashboard/insights', '/dashboard/charts']) {
      const res = await asha.as('GET', path);
      assert.ok(!res.text.includes(SECRET_NUMBER), path);
      assert.ok(!res.text.includes(SECRET_NOTES), path);
      assert.ok(!res.text.includes(asha.user.id), path);
    }
  });
});

describe('dashboard security', () => {
  test('requires a valid login on every route', async (t) => {
    const { call, signUp, time } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addBill({ title: 'Secret landlord' });
    const assertAllRejected = async (token) => {
      for (const [method, path] of routes) {
        const res = await call(method, path, { token });
        assert.equal(res.status, 401, `${method} ${path}`);
        assert.equal(res.error.code, 'UNAUTHORIZED');
        assert.ok(!res.text.includes('Secret landlord'));
      }
    };

    await assertAllRejected(undefined);
    await assertAllRejected(`${asha.token}x`);
    await asha.as('POST', '/auth/logout');
    await assertAllRejected(asha.token);
    time.now += 25 * 60 * 60 * 1000;
    await assertAllRejected(asha.token);
  });

  test('never mixes in another user’s records', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await ben.addBill({ title: 'Ben rent', amount: 9999 });
    await ben.addTask({ deadline: '2026-11-01' });
    await ben.addDocument({ expiryDate: '2026-12-05' });
    await ben.addSubscription({ cost: 5000 });
    const mine = await asha.addBill({ title: 'Asha rent', amount: 10 });

    const dashboard = (await asha.as('GET', '/dashboard')).data;
    const insights = (await asha.as('GET', '/dashboard/insights')).data;
    const charts = (await asha.as('GET', '/dashboard/charts')).data;

    assert.deepEqual(dashboard.summary.pendingBills, { count: 1, outstanding: 10 });
    assert.equal(dashboard.summary.subscriptionsPerMonth, 0);
    assert.equal(dashboard.summary.documentAlerts, 0);
    assert.deepEqual(dashboard.documentAlerts.items, []);
    assert.deepEqual(dashboard.recentActivity.map((e) => e.itemId), [mine.id]);
    assert.equal(insights.productivity.total, 0);
    assert.equal(insights.finances.outstanding, 10);
    assert.deepEqual(insights.recommendations.map((r) => r.id), []);
    assert.equal(charts.billStatus.outstanding, 10);
    assert.ok(!JSON.stringify([dashboard, insights, charts]).includes('Ben rent'));
    assert.deepEqual(charts.tasksByMonth.data.map((m) => m.pending), [0, 0, 0, 0, 0, 0]);
  });

  test('rejects any query field on every route', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    for (const [, path] of routes) {
      for (const query of ['?userId=1', '?months=3', '?mode=paid']) {
        const res = await asha.as('GET', `${path}${query}`);
        assert.equal(res.status, 400, `${path}${query}`);
        assert.equal(res.error.code, 'VALIDATION_ERROR');
      }
    }
  });

  test('only answers GET', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await asha.as(method, '/dashboard', method === 'DELETE' ? undefined : {});
      assert.equal(res.status, 404, method);
    }
  });

  test('writes nothing: no records and no activity', async (t) => {
    const { signUp, store } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addBill();
    const before = {
      bills: await store.repos.bills.list(asha.user.id),
      activity: await store.repos.activity.list(asha.user.id),
      snoozes: await store.repos.snoozes.list(asha.user.id),
    };

    for (const [, path] of routes) await asha.as('GET', path);

    assert.deepEqual(await store.repos.bills.list(asha.user.id), before.bills);
    assert.deepEqual(await store.repos.activity.list(asha.user.id), before.activity);
    assert.deepEqual(await store.repos.snoozes.list(asha.user.id), before.snoozes);
  });
});
