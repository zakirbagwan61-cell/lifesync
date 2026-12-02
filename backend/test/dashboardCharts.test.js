// GET /api/dashboard/charts: spending by month and category, bill status and tasks by month.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { startReminderApp } from '../test-support/reminderTestApp.js';

// A bill that was paid on a given day, put straight into storage (the API can only pay "today").
const insertPaid = (store, ownerId, paidAt, amount, category = 'Rent') =>
  store.repos.bills.create(ownerId, {
    title: 'Old bill',
    category,
    amount,
    dueDate: paidAt,
    recurring: false,
    status: 'paid',
    paidAt,
    generatedFromId: null,
  });

const charts = async (user) => (await user.as('GET', '/dashboard/charts')).data;
const months = (rows) => rows.map((row) => row.month);

describe('GET /api/dashboard/charts', () => {
  test('is empty for a new account but still has the month windows', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    const res = await asha.as('GET', '/dashboard/charts');

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const { spendingByMonth, categories, billStatus, tasksByMonth } = res.data;
    assert.deepEqual(months(spendingByMonth.data), [
      '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
    ]);
    assert.ok(spendingByMonth.data.every((row) => row.value === 0));
    assert.equal(spendingByMonth.hidden, 0);
    assert.deepEqual(categories, { paid: [], all: [] });
    assert.deepEqual(billStatus, {
      counts: { paid: 0, pending: 0, overdue: 0 },
      amounts: { paid: 0, pending: 0, overdue: 0 },
      outstanding: 0,
    });
    assert.deepEqual(months(tasksByMonth.data), [
      '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02',
    ]);
    assert.ok(tasksByMonth.data.every((row) => row.completed === 0 && row.pending === 0));
  });

  describe('spending by month', () => {
    test('adds up what was paid in each of the last six months', async (t) => {
      const { signUp, store } = await startReminderApp(t);
      const asha = await signUp();
      const owner = asha.user.id;
      await insertPaid(store, owner, '2026-07-01', 100);
      await insertPaid(store, owner, '2026-07-31', 0.1);
      await insertPaid(store, owner, '2026-07-15', 0.2);
      await insertPaid(store, owner, '2026-10-05', 250);
      await insertPaid(store, owner, '2026-06-30', 70); // before the window
      await insertPaid(store, owner, '2027-01-01', 80); // after it
      await asha.pay(await asha.addBill({ amount: 300 })); // paid today
      await asha.addBill({ amount: 5000 }); // unpaid: not spending

      const { spendingByMonth } = await charts(asha);

      assert.deepEqual(
        spendingByMonth.data.map((row) => row.value),
        [100.3, 0, 0, 250, 0, 300],
      );
      assert.equal(spendingByMonth.hidden, 2);
    });

    test('runs across a year boundary in the user’s time zone', async (t) => {
      const { signUp, store, time } = await startReminderApp(t);
      // 20:00 UTC on 31 January is already 1 February in India.
      time.now = Date.parse('2027-01-31T20:00:00Z');
      const asha = await signUp();
      await insertPaid(store, asha.user.id, '2026-09-10', 60);
      await insertPaid(store, asha.user.id, '2027-01-30', 40);

      const { spendingByMonth } = await charts(asha);

      assert.deepEqual(months(spendingByMonth.data), [
        '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02',
      ]);
      assert.equal(spendingByMonth.data[0].value, 60);
      assert.equal(spendingByMonth.data[4].value, 40);
      assert.equal(spendingByMonth.data[5].value, 0);
    });
  });

  describe('categories', () => {
    test('returns the paid and all-bills modes together, largest first', async (t) => {
      const { signUp } = await startReminderApp(t);
      const asha = await signUp();
      await asha.pay(await asha.addBill({ category: 'Rent', amount: 15000 }));
      await asha.pay(await asha.addBill({ category: 'Mobile', amount: 399.5 }));
      await asha.addBill({ category: 'Mobile', amount: 600.5 });
      await asha.addBill({ category: 'Internet', amount: 1200 });

      const { categories } = await charts(asha);

      assert.deepEqual(categories.paid, [
        { label: 'Rent', value: 15000 },
        { label: 'Mobile', value: 399.5 },
      ]);
      assert.deepEqual(categories.all, [
        { label: 'Rent', value: 15000 },
        { label: 'Internet', value: 1200 },
        { label: 'Mobile', value: 1000 },
      ]);
    });
  });

  describe('bill status', () => {
    test('gives counts, amounts and what is still to pay', async (t) => {
      const { signUp } = await startReminderApp(t);
      const asha = await signUp();
      await asha.pay(await asha.addBill({ amount: 500 }));
      await asha.addBill({ amount: 100.1, dueDate: '2026-12-01' });
      await asha.addBill({ amount: 100.2, dueDate: '2026-12-25' });
      await asha.addBill({ amount: 75, dueDate: '2026-11-30' });

      const { billStatus } = await charts(asha);

      assert.deepEqual(billStatus, {
        counts: { paid: 1, pending: 2, overdue: 1 },
        amounts: { paid: 500, pending: 200.3, overdue: 75 },
        outstanding: 275.3,
      });
    });

    test('moves a bill to overdue when the user’s day changes', async (t) => {
      const { signUp, time } = await startReminderApp(t);
      const asha = await signUp();
      await asha.addBill({ dueDate: '2026-12-01' });
      assert.equal((await charts(asha)).billStatus.counts.overdue, 0);

      time.now = Date.parse('2026-12-01T20:00:00Z'); // 2 December in India

      assert.deepEqual((await charts(asha)).billStatus.counts, { paid: 0, pending: 0, overdue: 1 });
    });
  });

  describe('tasks by month', () => {
    test('counts completed tasks by completion month and pending ones by due month', async (t) => {
      const { signUp, store } = await startReminderApp(t);
      const asha = await signUp();
      const owner = asha.user.id;
      const made = (extra) =>
        store.repos.tasks.create(owner, {
          title: 'Task',
          priority: 'Low',
          deadline: '2026-12-10',
          completed: false,
          completedAt: null,
          ...extra,
        });
      await made({ completed: true, completedAt: '2026-11-20', deadline: '2026-01-01' });
      await made({ completed: true, completedAt: '2026-11-02' });
      await made({ deadline: '2026-12-31' });
      await made({ deadline: '2027-02-28' });
      await made({ deadline: '2027-03-01' }); // after the window
      await made({ completed: true, completedAt: '2026-05-01' }); // before the window
      await made({ completed: true, completedAt: null }); // no completion date

      const { tasksByMonth } = await charts(asha);

      assert.deepEqual(tasksByMonth.data, [
        { month: '2026-09', completed: 0, pending: 0 },
        { month: '2026-10', completed: 0, pending: 0 },
        { month: '2026-11', completed: 2, pending: 0 },
        { month: '2026-12', completed: 0, pending: 1 },
        { month: '2027-01', completed: 0, pending: 0 },
        { month: '2027-02', completed: 0, pending: 1 },
      ]);
      assert.equal(tasksByMonth.hidden, 3);
    });

    test('follows tasks completed through the API', async (t) => {
      const { signUp } = await startReminderApp(t);
      const asha = await signUp();
      const task = await asha.addTask({ deadline: '2026-12-15' });
      assert.equal((await charts(asha)).tasksByMonth.data[3].pending, 1);

      await asha.as('PATCH', `/tasks/${task.id}/complete`);
      const { tasksByMonth } = await charts(asha);

      assert.deepEqual(tasksByMonth.data[3], { month: '2026-12', completed: 1, pending: 0 });
    });
  });

  test('uses no labels or colours: months are plain keys', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    await asha.pay(await asha.addBill());

    const { spendingByMonth, tasksByMonth } = await charts(asha);

    assert.deepEqual(Object.keys(spendingByMonth.data[0]).sort(), ['month', 'value']);
    assert.deepEqual(Object.keys(tasksByMonth.data[0]).sort(), ['completed', 'month', 'pending']);
  });
});
