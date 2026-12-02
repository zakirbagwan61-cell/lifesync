// GET /api/dashboard/insights: spending, productivity, finances and recommendations.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { startReminderApp } from '../test-support/reminderTestApp.js';

// A bill that was paid on a given day. Bills can only be paid "today" through the API, so tests
// that need a payment in an earlier month put it straight into storage.
const insertPaid = (store, ownerId, paidAt, amount, extra = {}) =>
  store.repos.bills.create(ownerId, {
    title: 'Old bill',
    category: 'Rent',
    amount,
    dueDate: paidAt,
    recurring: false,
    status: 'paid',
    paidAt,
    generatedFromId: null,
    ...extra,
  });

const insights = async (user) => (await user.as('GET', '/dashboard/insights')).data;

describe('GET /api/dashboard/insights', () => {
  test('is empty for a new account', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    const res = await asha.as('GET', '/dashboard/insights');

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(res.data, {
      spending: {
        state: 'none',
        thisMonth: '2026-12',
        lastMonth: '2026-11',
        current: 0,
        previous: 0,
        percent: null,
      },
      productivity: { total: 0, completed: 0, percent: 0, doneThisWeek: 0, dueNextWeek: 0, overdue: 0 },
      finances: {
        hasBills: false,
        paid: { amount: 0, count: 0 },
        pending: { amount: 0, count: 0 },
        overdue: { amount: 0, count: 0 },
        outstanding: 0,
      },
      recommendations: [],
    });
  });

  describe('spending', () => {
    test('compares this month with last month', async (t) => {
      const { signUp, store } = await startReminderApp(t);
      const asha = await signUp();
      await insertPaid(store, asha.user.id, '2026-11-10', 1000);
      await insertPaid(store, asha.user.id, '2026-11-30', 500);
      await insertPaid(store, asha.user.id, '2026-10-31', 9999); // two months ago: ignored
      const bill = await asha.addBill({ amount: 1800 });
      await asha.pay(bill); // paid today

      const { spending } = await insights(asha);

      assert.deepEqual(spending, {
        state: 'up',
        thisMonth: '2026-12',
        lastMonth: '2026-11',
        current: 1800,
        previous: 1500,
        percent: 20,
      });
    });

    test('falls when this month is below last month', async (t) => {
      const { signUp, store } = await startReminderApp(t);
      const asha = await signUp();
      await insertPaid(store, asha.user.id, '2026-11-10', 200);

      const nothingYet = (await insights(asha)).spending;
      assert.equal(nothingYet.state, 'down');
      assert.equal(nothingYet.percent, -100);

      await asha.pay(await asha.addBill({ amount: 50 }));
      const { spending } = await insights(asha);

      assert.equal(spending.state, 'down');
      assert.equal(spending.percent, -75);
    });

    test('is "first" when last month has nothing to compare with', async (t) => {
      const { signUp } = await startReminderApp(t);
      const asha = await signUp();
      await asha.pay(await asha.addBill({ amount: 300 }));

      const { spending } = await insights(asha);

      assert.equal(spending.state, 'first');
      assert.equal(spending.percent, null);
      assert.equal(spending.current, 300);
    });

    test('counts months in the user’s time zone', async (t) => {
      const { signUp, store, time } = await startReminderApp(t);
      // 20:00 UTC on 31 December is already 1 January in India.
      time.now = Date.parse('2026-12-31T20:00:00Z');
      const asha = await signUp();
      await insertPaid(store, asha.user.id, '2026-12-30', 400);
      await asha.pay(await asha.addBill({ amount: 100 }));

      const { spending } = await insights(asha);

      assert.equal(spending.thisMonth, '2027-01');
      assert.equal(spending.lastMonth, '2026-12');
      assert.equal(spending.current, 100);
      assert.equal(spending.previous, 400);
    });
  });

  describe('productivity', () => {
    test('counts done, due and overdue tasks', async (t) => {
      const { signUp } = await startReminderApp(t);
      const asha = await signUp();
      const a = await asha.addTask({ deadline: '2026-11-01' });
      const b = await asha.addTask({ deadline: '2026-12-20' });
      await asha.addTask({ deadline: '2026-12-08' }); // day 7: due next week
      await asha.addTask({ deadline: '2026-12-09' }); // day 8: not yet
      await asha.addTask({ deadline: '2026-11-15' }); // overdue
      await asha.as('PATCH', `/tasks/${a.id}/complete`);
      await asha.as('PATCH', `/tasks/${b.id}/complete`);

      const { productivity } = await insights(asha);

      assert.deepEqual(productivity, {
        total: 5,
        completed: 2,
        percent: 40,
        doneThisWeek: 2,
        dueNextWeek: 1,
        overdue: 1,
      });
    });

    test('a task completed more than six days ago is not this week’s', async (t) => {
      const { signUp, store } = await startReminderApp(t);
      const asha = await signUp();
      for (const completedAt of ['2026-12-01', '2026-11-25', '2026-11-24']) {
        await store.repos.tasks.create(asha.user.id, {
          title: completedAt,
          priority: 'Low',
          deadline: '2026-11-20',
          completed: true,
          completedAt,
        });
      }

      assert.equal((await insights(asha)).productivity.doneThisWeek, 2);
    });
  });

  describe('finances', () => {
    test('splits bill amounts by status', async (t) => {
      const { signUp } = await startReminderApp(t);
      const asha = await signUp();
      await asha.pay(await asha.addBill({ amount: 250.5 }));
      await asha.addBill({ amount: 100, dueDate: '2026-12-01' });
      await asha.addBill({ amount: 40.25, dueDate: '2026-12-20' });
      await asha.addBill({ amount: 9.99, dueDate: '2026-11-01' });

      const { finances } = await insights(asha);

      assert.deepEqual(finances, {
        hasBills: true,
        paid: { amount: 250.5, count: 1 },
        pending: { amount: 140.25, count: 2 },
        overdue: { amount: 9.99, count: 1 },
        outstanding: 150.24,
      });
    });
  });

  describe('recommendations', () => {
    test('are structured data, with no wording or page paths', async (t) => {
      const { signUp } = await startReminderApp(t);
      const asha = await signUp();
      await asha.addBill({ title: 'Late', amount: 300, dueDate: '2026-11-20' });

      const { recommendations } = await insights(asha);

      assert.deepEqual(recommendations, [
        { id: 'overdue-bills', tone: 'danger', kind: 'bill', data: { count: 1, amount: 300 } },
      ]);
      assert.ok(!JSON.stringify(recommendations).includes('/bills'));
    });

    test('follow the fixed order and stop at four', async (t) => {
      const { signUp, store } = await startReminderApp(t);
      const asha = await signUp();
      await insertPaid(store, asha.user.id, '2026-11-05', 100);
      await asha.pay(await asha.addBill({ amount: 900 })); // spending far above last month
      await asha.addBill({ title: 'Late', dueDate: '2026-11-20' });
      await asha.addBill({ title: 'Soon', dueDate: '2026-12-03' });
      await asha.addDocument({ type: 'Passport', expiryDate: '2026-12-10' });
      await asha.addTask({ deadline: '2026-11-25' });
      await asha.addSubscription({ nextRenewal: '2026-12-05' });

      const { recommendations } = await insights(asha);

      assert.deepEqual(
        recommendations.map((r) => r.id),
        ['overdue-bills', 'bill-soon', 'document', 'overdue-tasks'],
      );
    });

    test('include the subscription and spending rules when there is room', async (t) => {
      const { signUp, store } = await startReminderApp(t);
      const asha = await signUp();
      await insertPaid(store, asha.user.id, '2026-11-05', 100);
      await asha.pay(await asha.addBill({ amount: 500 }));
      const sub = await asha.addSubscription({ name: 'Netflix', cost: 649, nextRenewal: '2026-12-08' });

      const { recommendations } = await insights(asha);

      assert.deepEqual(recommendations, [
        {
          id: 'renewal',
          tone: 'info',
          kind: 'subscription',
          data: {
            id: sub.id,
            name: 'Netflix',
            cost: 649,
            nextRenewal: '2026-12-08',
            daysUntil: 7,
            autoRenew: true,
          },
        },
        {
          id: 'spending-up',
          tone: 'info',
          kind: 'bill',
          data: { current: 500, previous: 100, percent: 400, lastMonth: '2026-11' },
        },
      ]);
    });

    test('mark an expired document as danger and give the count', async (t) => {
      const { signUp } = await startReminderApp(t);
      const asha = await signUp();
      await asha.addDocument({ type: 'Passport', issueDate: '2010-01-01', expiryDate: '2026-11-01' });
      await asha.addDocument({ type: 'PAN', expiryDate: '2026-12-30' });

      const [rec] = (await insights(asha)).recommendations;

      assert.equal(rec.id, 'document');
      assert.equal(rec.tone, 'danger');
      assert.equal(rec.data.type, 'Passport');
      assert.equal(rec.data.expired, true);
      assert.equal(rec.data.count, 2);
      assert.ok(!('number' in rec.data) && !('holder' in rec.data));
    });

    test('ignore paid bills and finished tasks', async (t) => {
      const { signUp } = await startReminderApp(t);
      const asha = await signUp();
      await asha.pay(await asha.addBill({ dueDate: '2026-12-02' }));
      const task = await asha.addTask({ deadline: '2026-11-01' });
      await asha.as('PATCH', `/tasks/${task.id}/complete`);

      const { recommendations } = await insights(asha);

      assert.deepEqual(recommendations.map((r) => r.id), []);
    });
  });

  test('follows the user’s time zone for today', async (t) => {
    const { signUp, time } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addTask({ deadline: '2026-12-01' });
    assert.equal((await insights(asha)).productivity.overdue, 0);

    time.now = Date.parse('2026-12-01T20:00:00Z'); // 2 December in India

    assert.equal((await insights(asha)).productivity.overdue, 1);
  });
});
