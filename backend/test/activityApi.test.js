// Reading and clearing the activity history over HTTP.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { MAX_ACTIVITY } from '../src/services/activityService.js';
import { startReminderApp } from '../test-support/reminderTestApp.js';

const ENTRY_FIELDS = ['action', 'id', 'itemId', 'timestamp', 'title', 'type'];

describe('GET /api/activity', () => {
  test('is empty for a new account', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    const res = await asha.as('GET', '/activity');

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(res.data, { activity: [] });
  });

  test('lists the newest entries first, with only public fields', async (t) => {
    const { signUp, time } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill({ title: 'Rent' });
    time.now += 60_000;
    const task = await asha.addTask({ title: 'Fees' });
    time.now += 60_000;
    await asha.pay(bill);

    const { activity } = (await asha.as('GET', '/activity')).data;

    assert.deepEqual(
      activity.map(({ type, action, title, itemId }) => ({ type, action, title, itemId })),
      [
        { type: 'bill', action: 'paid', title: 'Rent', itemId: bill.id },
        { type: 'task', action: 'added', title: 'Fees', itemId: task.id },
        { type: 'bill', action: 'added', title: 'Rent', itemId: bill.id },
      ],
    );
    assert.deepEqual(Object.keys(activity[0]).sort(), ENTRY_FIELDS);
    assert.ok(!JSON.stringify(activity).includes(asha.user.id));
    const stamps = activity.map((entry) => entry.timestamp);
    assert.deepEqual(stamps, [...stamps].sort().reverse());
  });

  test('filters by type', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addBill();
    await asha.addTask();
    await asha.addTask({ title: 'Second' });
    await asha.addAppointment();
    const types = async (query) =>
      (await asha.as('GET', `/activity${query}`)).data.activity.map((e) => e.type);

    assert.deepEqual(await types('?type=task'), ['task', 'task']);
    assert.deepEqual(await types('?type=bill'), ['bill']);
    assert.deepEqual(await types('?type=subscription'), []);
    assert.equal((await types('')).length, 4);
  });

  test('rejects an unknown type or query field', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    const type = await asha.as('GET', '/activity?type=invoice');
    const extra = await asha.as('GET', '/activity?limit=5');

    assert.equal(type.status, 400);
    assert.match(type.error.fields.type, /one of: bill, document, subscription, task, appointment/);
    assert.equal(extra.status, 400);
  });

  test('keeps only the latest 200 entries', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const task = await asha.addTask({ title: 'First' });
    for (let i = 0; i < MAX_ACTIVITY + 4; i += 1) {
      await asha.as('PATCH', `/tasks/${task.id}`, { title: `Title ${i}` });
    }

    const { activity } = (await asha.as('GET', '/activity')).data;

    assert.equal(activity.length, MAX_ACTIVITY);
    assert.equal(activity[0].title, `Title ${MAX_ACTIVITY + 3}`);
    assert.ok(!activity.some((entry) => entry.action === 'added'));
  });

  test('shows each user only their own history', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await asha.addBill({ title: 'Asha rent' });

    const mine = (await ben.as('GET', '/activity')).data.activity;

    assert.deepEqual(mine, []);
  });
});

describe('DELETE /api/activity', () => {
  test('clears the whole history and says how many entries went', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addBill();
    await asha.addTask();
    await asha.addAppointment();

    const res = await asha.as('DELETE', '/activity');

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(res.data, { deleted: 3 });
    assert.deepEqual((await asha.as('GET', '/activity')).data.activity, []);
    assert.deepEqual(await asha.history(), []); // clearing is not itself recorded
  });

  test('clearing an empty history is fine', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    const res = await asha.as('DELETE', '/activity');

    assert.equal(res.status, 200);
    assert.deepEqual(res.data, { deleted: 0 });
  });

  test('clears nobody else’s history and keeps the records themselves', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await asha.addBill();
    await ben.addBill();

    await asha.as('DELETE', '/activity');

    assert.equal((await ben.as('GET', '/activity')).data.activity.length, 1);
    assert.equal((await asha.bills()).length, 1);
  });

  test('takes no query and no type filter', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addBill();

    const res = await asha.as('DELETE', '/activity?type=bill');

    assert.equal(res.status, 400);
    assert.equal((await asha.history()).length, 1);
  });

  test('new changes are recorded again after clearing', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addBill();
    await asha.as('DELETE', '/activity');

    await asha.addTask();

    assert.equal((await asha.as('GET', '/activity')).data.activity.length, 1);
  });

  // Simulates a logout or deletion that lands after authentication but before clearing.
  const interruptions = {
    logout: (users, id) => users.update(id, { tokenVersion: 99 }),
    'account deletion': (users, id) => users.delete(id),
  };
  for (const [event, interrupt] of Object.entries(interruptions)) {
    test(`clears nothing if a ${event} happens first`, async (t) => {
      const control = { interrupt: null };
      const { signUp, store } = await startReminderApp(t, {
        wrapStore: (inner) => ({
          ...inner,
          transaction: async (work) => {
            await control.interrupt?.();
            return inner.transaction(work);
          },
        }),
      });
      const asha = await signUp();
      await asha.addBill();
      const history = await store.repos.activity.list(asha.user.id);
      control.interrupt = () => interrupt(store.repos.users, asha.user.id);

      const res = await asha.as('DELETE', '/activity');

      assert.equal(res.status, 401);
      assert.deepEqual(await store.repos.activity.list(asha.user.id), history);
    });
  }

  test('removes a user’s history with the account, and nobody else’s', async (t) => {
    const { signUp, store } = await startReminderApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await asha.addBill();
    await ben.addBill();

    await asha.as('DELETE', '/auth/me', { password: asha.password });

    assert.equal(await store.repos.activity.count(asha.user.id), 0);
    assert.equal(await store.repos.activity.count(ben.user.id), 1);
  });
});
