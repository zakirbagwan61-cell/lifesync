// Snoozing and unsnoozing reminders over HTTP.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ids, startReminderApp } from '../test-support/reminderTestApp.js';

describe('PUT /api/reminders/snoozes/:reminderId', () => {
  for (const [days, until] of [
    [1, '2026-12-02'],
    [3, '2026-12-04'],
    [7, '2026-12-08'],
    [30, '2026-12-31'],
  ]) {
    test(`hides a reminder for ${days} day(s)`, async (t) => {
      const { signUp } = await startReminderApp(t);
      const asha = await signUp();
      const bill = await asha.addBill({ dueDate: '2026-12-05' });

      const res = await asha.snooze(`bill-${bill.id}`, days);

      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.deepEqual(res.data, { snooze: { reminderId: `bill-${bill.id}`, snoozedUntil: until } });
    });
  }

  test('moves the reminder to snoozed and out of attention', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill({ dueDate: '2026-12-05' });
    const other = await asha.addBill({ title: 'other', dueDate: '2026-12-06' });

    await asha.snooze(`bill-${bill.id}`, 3);
    const { snoozed, upcoming, counts } = await asha.reminders();
    const attention = await asha.attention();

    assert.deepEqual(ids(snoozed), [`bill-${bill.id}`]);
    assert.equal(snoozed[0].snoozedUntil, '2026-12-04');
    assert.deepEqual(ids(upcoming), [`bill-${other.id}`]);
    assert.deepEqual(counts, { overdue: 0, upcoming: 1, snoozed: 1, completed: 0 });
    assert.deepEqual(ids(attention.all), [`bill-${other.id}`]);
  });

  test('can snooze an overdue reminder, which comes back when the snooze ends', async (t) => {
    const { signUp, time } = await startReminderApp(t);
    const asha = await signUp();
    const task = await asha.addTask({ deadline: '2026-11-20' });
    await asha.snooze(`task-${task.id}`, 1);
    assert.equal((await asha.reminders()).overdue.length, 0);

    time.now = Date.parse('2026-12-02T05:00:00Z'); // the snooze ends today
    const { overdue, snoozed } = await asha.reminders();

    assert.deepEqual(ids(overdue), [`task-${task.id}`]);
    assert.deepEqual(snoozed, []);
  });

  test('snoozing again replaces the earlier snooze', async (t) => {
    const { signUp, store } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill({ dueDate: '2026-12-05' });

    await asha.snooze(`bill-${bill.id}`, 1);
    const res = await asha.snooze(`bill-${bill.id}`, 7);

    assert.equal(res.status, 200);
    assert.equal(res.data.snooze.snoozedUntil, '2026-12-08');
    assert.equal(await store.repos.snoozes.count(asha.user.id), 1);
    assert.deepEqual(await asha.snoozes(), [
      { reminderId: `bill-${bill.id}`, snoozedUntil: '2026-12-08' },
    ]);
  });

  test('works for every kind of reminder', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const made = [
      `bill-${(await asha.addBill()).id}`,
      `document-${(await asha.addDocument({ expiryDate: '2026-12-20' })).id}`,
      `subscription-${(await asha.addSubscription()).id}`,
      `task-${(await asha.addTask()).id}`,
      `appointment-${(await asha.addAppointment()).id}`,
    ];

    for (const id of made) assert.equal((await asha.snooze(id, 1)).status, 200, id);

    assert.equal((await asha.reminders()).snoozed.length, 5);
  });

  const invalidDays = [
    ['2 days', { days: 2 }],
    ['0 days', { days: 0 }],
    ['negative', { days: -1 }],
    ['a decimal', { days: 1.5 }],
    ['text', { days: '3' }],
    ['missing', {}],
    ['an extra field', { days: 3, until: '2030-01-01' }],
  ];
  for (const [name, body] of invalidDays) {
    test(`rejects ${name}`, async (t) => {
      const { signUp, store } = await startReminderApp(t);
      const asha = await signUp();
      const bill = await asha.addBill({ dueDate: '2026-12-05' });

      const res = await asha.as('PUT', `/reminders/snoozes/bill-${bill.id}`, body);

      assert.equal(res.status, 400);
      assert.equal(res.error.code, 'VALIDATION_ERROR');
      assert.equal(await store.repos.snoozes.count(asha.user.id), 0);
    });
  }

  test('explains which days are allowed', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill();

    const res = await asha.snooze(`bill-${bill.id}`, 5);

    assert.equal(res.error.fields.days, 'Days must be one of: 1, 3, 7, 30');
  });

  test('rejects a reminder id in the wrong form', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    for (const id of ['bill', 'invoice-1', 'bill-', 'x'.repeat(151)]) {
      const res = await asha.snooze(id, 1);
      assert.equal(res.status, 400, id);
    }
  });

  test('refuses reminders that are not overdue or upcoming', async (t) => {
    const { signUp, store } = await startReminderApp(t);
    const asha = await signUp();
    const paid = await asha.addBill({ title: 'paid' });
    await asha.pay(paid);
    const done = await asha.addTask();
    await asha.as('PATCH', `/tasks/${done.id}/complete`);
    const noExpiry = await asha.addDocument({ expiryDate: '' });
    const farBill = await asha.addBill({ dueDate: '2027-02-01' });
    const farDoc = await asha.addDocument({ expiryDate: '2027-03-01' });

    for (const id of [
      `bill-${paid.id}`,
      `task-${done.id}`,
      `document-${noExpiry.id}`,
      `bill-${farBill.id}`,
      `document-${farDoc.id}`,
    ]) {
      const res = await asha.snooze(id, 1);
      assert.equal(res.status, 409, id);
      assert.equal(res.error.code, 'REMINDER_NOT_SNOOZABLE');
    }
    assert.equal(await store.repos.snoozes.count(asha.user.id), 0);
  });

  test('gives one 404 for a missing item and for another user’s item', async (t) => {
    const { signUp, store } = await startReminderApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    const bill = await asha.addBill();

    const foreign = await ben.snooze(`bill-${bill.id}`, 1);
    const missing = await ben.snooze('bill-missing-id', 1);
    const wrongKind = await asha.snooze(`task-${bill.id}`, 1);

    assert.equal(foreign.status, 404);
    assert.equal(foreign.error.code, 'REMINDER_NOT_FOUND');
    assert.deepEqual(foreign.error, missing.error);
    assert.equal(wrongKind.status, 404);
    assert.equal(await store.repos.snoozes.count(asha.user.id), 0);
    assert.equal(await store.repos.snoozes.count(ben.user.id), 0);
  });

  test('writes nothing to the activity history', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill();
    const before = (await asha.history()).length;

    await asha.snooze(`bill-${bill.id}`, 3);
    await asha.unsnooze(`bill-${bill.id}`);

    assert.equal((await asha.history()).length, before);
  });
});

describe('DELETE /api/reminders/snoozes/:reminderId', () => {
  test('brings the reminder back', async (t) => {
    const { signUp, store } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill({ dueDate: '2026-12-05' });
    await asha.snooze(`bill-${bill.id}`, 7);

    const res = await asha.unsnooze(`bill-${bill.id}`);

    assert.equal(res.status, 200);
    assert.deepEqual(res.data, { deletedReminderId: `bill-${bill.id}` });
    assert.deepEqual(ids((await asha.reminders()).upcoming), [`bill-${bill.id}`]);
    assert.equal(await store.repos.snoozes.count(asha.user.id), 0);
  });

  test('gives 404 when the reminder is not snoozed, or the snooze has ended', async (t) => {
    const { signUp, time } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill({ dueDate: '2026-12-05' });

    const never = await asha.unsnooze(`bill-${bill.id}`);
    await asha.snooze(`bill-${bill.id}`, 1);
    assert.equal((await asha.unsnooze(`bill-${bill.id}`)).status, 200);
    const again = await asha.unsnooze(`bill-${bill.id}`);
    await asha.snooze(`bill-${bill.id}`, 1);
    time.now = Date.parse('2026-12-02T05:00:00Z');
    const ended = await asha.unsnooze(`bill-${bill.id}`);

    for (const res of [never, again, ended]) {
      assert.equal(res.status, 404);
      assert.equal(res.error.code, 'SNOOZE_NOT_FOUND');
    }
  });

  test('cannot remove another user’s snooze', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    const bill = await asha.addBill({ dueDate: '2026-12-05' });
    await asha.snooze(`bill-${bill.id}`, 7);

    const res = await ben.unsnooze(`bill-${bill.id}`);

    assert.equal(res.status, 404);
    assert.equal((await asha.snoozes()).length, 1);
  });
});

describe('stale snoozes', () => {
  test('are ignored on reads and removed on the next snooze change', async (t) => {
    const { signUp, store } = await startReminderApp(t);
    const asha = await signUp();
    const ended = await asha.addBill({ title: 'ended', dueDate: '2026-12-05' });
    const orphan = await asha.addBill({ title: 'orphan', dueDate: '2026-12-06' });
    const fresh = await asha.addBill({ title: 'fresh', dueDate: '2026-12-07' });
    const owner = asha.user.id;
    await store.repos.snoozes.create(owner, { reminderId: `bill-${ended.id}`, until: '2026-12-01' });
    await store.repos.snoozes.create(owner, { reminderId: `bill-${orphan.id}`, until: '2026-12-20' });
    await asha.as('DELETE', `/bills/${orphan.id}`);

    // Reads ignore them and change nothing.
    const { upcoming, snoozed } = await asha.reminders();
    assert.deepEqual(ids(upcoming), [`bill-${ended.id}`, `bill-${fresh.id}`]);
    assert.deepEqual(snoozed, []);
    assert.deepEqual(await asha.snoozes(), []);
    assert.equal(await store.repos.snoozes.count(owner), 2);

    // A snooze change removes them.
    await asha.snooze(`bill-${fresh.id}`, 3);
    const left = await store.repos.snoozes.list(owner);
    assert.deepEqual(left.map((s) => s.reminderId), [`bill-${fresh.id}`]);
  });

  test('a deleted item’s snooze stops hiding and listing', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill({ dueDate: '2026-12-05' });
    await asha.snooze(`bill-${bill.id}`, 7);
    assert.equal((await asha.snoozes()).length, 1);

    await asha.as('DELETE', `/bills/${bill.id}`);

    assert.deepEqual(await asha.snoozes(), []);
    assert.equal((await asha.reminders()).counts.snoozed, 0);
  });
});

describe('GET /api/reminders/snoozes', () => {
  test('lists active snoozes, soonest end first', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const a = await asha.addBill({ title: 'a', dueDate: '2026-12-05' });
    const b = await asha.addTask({ deadline: '2026-12-05' });
    await asha.snooze(`bill-${a.id}`, 30);
    await asha.snooze(`task-${b.id}`, 1);

    assert.deepEqual(await asha.snoozes(), [
      { reminderId: `task-${b.id}`, snoozedUntil: '2026-12-02' },
      { reminderId: `bill-${a.id}`, snoozedUntil: '2026-12-31' },
    ]);
  });

  test('shows each user only their own', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    const bill = await asha.addBill();
    await asha.snooze(`bill-${bill.id}`, 1);

    assert.deepEqual(await ben.snoozes(), []);
    assert.equal((await ben.as('GET', '/reminders/snoozes?x=1')).status, 400);
  });
});

describe('snooze safety', () => {
  test('removes a user’s snoozes with the account, and nobody else’s', async (t) => {
    const { signUp, store } = await startReminderApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await asha.snooze(`bill-${(await asha.addBill()).id}`, 1);
    await ben.snooze(`bill-${(await ben.addBill()).id}`, 1);

    await asha.as('DELETE', '/auth/me', { password: asha.password });

    assert.equal(await store.repos.snoozes.count(asha.user.id), 0);
    assert.equal(await store.repos.snoozes.count(ben.user.id), 1);
  });

  // Simulates a logout or deletion that lands after authentication but before saving.
  const interruptions = {
    logout: (users, id) => users.update(id, { tokenVersion: 99 }),
    'account deletion': (users, id) => users.delete(id),
  };
  for (const [event, interrupt] of Object.entries(interruptions)) {
    for (const action of ['snooze', 'unsnooze']) {
      test(`saves nothing if a ${event} happens during ${action}`, async (t) => {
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
        const bill = await asha.addBill({ dueDate: '2026-12-05' });
        if (action === 'unsnooze') await asha.snooze(`bill-${bill.id}`, 7);
        const before = await store.repos.snoozes.list(asha.user.id);
        control.interrupt = () => interrupt(store.repos.users, asha.user.id);

        const res =
          action === 'snooze'
            ? await asha.snooze(`bill-${bill.id}`, 3)
            : await asha.unsnooze(`bill-${bill.id}`);

        assert.equal(res.status, 401);
        assert.deepEqual(await store.repos.snoozes.list(asha.user.id), before);
      });
    }
  }
});
