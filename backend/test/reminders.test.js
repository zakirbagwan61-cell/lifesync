// The reminder lists over HTTP, built from the user's real records.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SECRET_NOTES, SECRET_NUMBER } from '../test-support/documentTestApp.js';
import { ids, startReminderApp } from '../test-support/reminderTestApp.js';

const REMINDER_FIELDS = [
  'completed',
  'date',
  'daysUntil',
  'id',
  'kind',
  'label',
  'meta',
  'sourceId',
  'title',
];

const routes = [
  ['GET', '/reminders'],
  ['GET', '/reminders/attention'],
  ['GET', '/reminders/snoozes'],
  ['PUT', '/reminders/snoozes/bill-1'],
  ['DELETE', '/reminders/snoozes/bill-1'],
  ['GET', '/activity'],
  ['DELETE', '/activity'],
];

describe('GET /api/reminders', () => {
  test('is empty for a new account', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    const res = await asha.as('GET', '/reminders');

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(res.data, {
      overdue: [],
      upcoming: [],
      snoozed: [],
      completed: [],
      counts: { overdue: 0, upcoming: 0, snoozed: 0, completed: 0 },
    });
  });

  test('builds reminders from every kind of record', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill({ dueDate: '2026-12-05' });
    const doc = await asha.addDocument({ expiryDate: '2027-01-20' });
    const sub = await asha.addSubscription({ nextRenewal: '2026-12-08' });
    const task = await asha.addTask({ deadline: '2026-11-25' });
    const appt = await asha.addAppointment({ date: '2026-12-02', time: '09:15', location: 'Clinic' });

    const { overdue, upcoming, counts } = await asha.reminders();

    assert.deepEqual(ids(overdue), [`task-${task.id}`]);
    assert.deepEqual(ids(upcoming), [
      `appointment-${appt.id}`,
      `bill-${bill.id}`,
      `subscription-${sub.id}`,
      `document-${doc.id}`,
    ]);
    assert.deepEqual(counts, { overdue: 1, upcoming: 4, snoozed: 0, completed: 0 });
    const [first] = upcoming;
    assert.deepEqual(Object.keys(first).sort(), REMINDER_FIELDS);
    assert.equal(first.daysUntil, 1);
    assert.deepEqual(first.meta, { time: '09:15', location: 'Clinic' });
    assert.equal(first.title, 'Dentist check-up');
  });

  test('puts an expired document in overdue and leaves out one with no expiry', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const expired = await asha.addDocument({ issueDate: '2010-01-01', expiryDate: '2020-01-01' });
    await asha.addDocument({ expiryDate: '' });

    const { overdue, upcoming } = await asha.reminders();

    assert.deepEqual(ids(overdue), [`document-${expired.id}`]);
    assert.deepEqual(upcoming, []);
  });

  test('never exposes a document number, notes or the owner', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addDocument({ expiryDate: '2026-12-20' });

    const res = await asha.as('GET', '/reminders');
    const attention = await asha.as('GET', '/reminders/attention');

    for (const body of [res.text, attention.text]) {
      assert.ok(!body.includes(SECRET_NUMBER));
      assert.ok(!body.includes(SECRET_NOTES));
      assert.ok(!body.includes(asha.user.id));
    }
    assert.equal(res.data.upcoming[0].title, 'PAN (Asha Kumar)');
  });

  test('follows what happens to the records', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill({ dueDate: '2026-12-05', recurring: true });
    const task = await asha.addTask({ deadline: '2026-12-02' });
    const sub = await asha.addSubscription({ nextRenewal: '2026-12-03' });

    await asha.pay(bill);
    await asha.as('PATCH', `/tasks/${task.id}/complete`);
    await asha.as('PATCH', `/subscriptions/${sub.id}/renew`);
    const { upcoming, completed, counts } = await asha.reminders();

    assert.deepEqual(ids(completed).sort(), [`bill-${bill.id}`, `task-${task.id}`].sort());
    assert.equal(counts.completed, 2);
    // The next month's bill is due 5 January: too far away yet. The renewed subscription is due 3 January.
    assert.deepEqual(upcoming, []);
  });

  test('shows only the 50 most recent completed reminders but counts them all', async (t) => {
    const { signUp, store } = await startReminderApp(t);
    const asha = await signUp();
    for (let day = 1; day <= 55; day += 1) {
      await store.repos.tasks.create(asha.user.id, {
        title: `done ${day}`,
        priority: 'Low',
        deadline: `2026-10-${String(Math.min(day, 28)).padStart(2, '0')}`,
        completed: true,
        completedAt: '2026-11-01',
      });
    }

    const { completed, counts } = await asha.reminders();

    assert.equal(completed.length, 50);
    assert.equal(counts.completed, 55);
    const dates = completed.map((r) => r.date);
    assert.deepEqual(dates, [...dates].sort().reverse());
  });

  test('filters by kind, including the counts', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill({ dueDate: '2026-12-05' });
    await asha.addTask({ deadline: '2026-12-05' });

    const { upcoming, counts } = await asha.reminders('?kind=bill');

    assert.deepEqual(ids(upcoming), [`bill-${bill.id}`]);
    assert.equal(counts.upcoming, 1);
  });

  test('rejects an unknown kind or query field', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    const kind = await asha.as('GET', '/reminders?kind=invoice');
    const extra = await asha.as('GET', '/reminders?userId=1');

    assert.equal(kind.status, 400);
    assert.match(kind.error.fields.kind, /one of: bill, document, subscription, task, appointment/);
    assert.equal(extra.status, 400);
  });

  test('follows the user’s time zone for today', async (t) => {
    const { signUp, time } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addBill({ dueDate: '2026-12-01' });
    assert.equal((await asha.reminders()).upcoming.length, 1);

    // 20:00 UTC on 1 December is already 2 December in India.
    time.now = Date.parse('2026-12-01T20:00:00Z');
    const { overdue, upcoming } = await asha.reminders();

    assert.equal(overdue.length, 1);
    assert.equal(upcoming.length, 0);
  });
});

describe('GET /api/reminders/attention', () => {
  test('builds the four lists', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const late = await asha.addBill({ title: 'late', dueDate: '2026-11-20' });
    const bill = await asha.addBill({ title: 'today bill', dueDate: '2026-12-01' });
    const later = await asha.addAppointment({ title: 'later', date: '2026-12-01', time: '17:00' });
    const early = await asha.addAppointment({ title: 'early', date: '2026-12-01', time: '08:00' });
    const week = await asha.addTask({ deadline: '2026-12-08' });
    const far = await asha.addTask({ deadline: '2026-12-09' });

    const attention = await asha.attention();

    assert.deepEqual(ids(attention.today), [
      `appointment-${early.id}`,
      `appointment-${later.id}`,
      `bill-${bill.id}`,
    ]);
    // Same-day reminders keep their creation order here: the appointments were added bill-first.
    assert.deepEqual(ids(attention.week), [
      `bill-${bill.id}`,
      `appointment-${later.id}`,
      `appointment-${early.id}`,
      `task-${week.id}`,
    ]);
    assert.ok(!ids(attention.week).includes(`task-${far.id}`));
    assert.deepEqual(ids(attention.overdue), [`bill-${late.id}`]);
    assert.deepEqual(ids(attention.all), [
      `bill-${late.id}`,
      ...ids(attention.week),
      `task-${far.id}`,
    ]);
  });

  test('leaves out snoozed and finished reminders, and filters by kind', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const open = await asha.addBill({ title: 'open', dueDate: '2026-12-03' });
    const paid = await asha.addBill({ title: 'paid', dueDate: '2026-12-03' });
    const snoozed = await asha.addBill({ title: 'snoozed', dueDate: '2026-12-03' });
    await asha.addTask({ deadline: '2026-12-03' });
    await asha.pay(paid);
    await asha.snooze(`bill-${snoozed.id}`, 3);

    const all = await asha.attention();
    const bills = await asha.attention('?kind=bill');

    assert.equal(all.all.length, 2);
    assert.deepEqual(ids(bills.all), [`bill-${open.id}`]);
  });

  test('rejects an unknown kind', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    assert.equal((await asha.as('GET', '/reminders/attention?kind=x')).status, 400);
  });
});

describe('reminder security', () => {
  test('requires a valid login on every route', async (t) => {
    const { call, signUp, time } = await startReminderApp(t);
    const asha = await signUp();
    const bill = await asha.addBill({ title: 'Secret landlord' });
    const assertAllRejected = async (token) => {
      for (const [method, path] of routes) {
        const body = method === 'PUT' ? { days: 1 } : undefined;
        const res = await call(method, path, { token, body });
        assert.equal(res.status, 401, `${method} ${path}`);
        assert.equal(res.error.code, 'UNAUTHORIZED');
        assert.ok(!res.text.includes(bill.title));
      }
    };

    await assertAllRejected(undefined);
    await assertAllRejected(`${asha.token}x`);
    await asha.as('POST', '/auth/logout');
    await assertAllRejected(asha.token);
    time.now += 25 * 60 * 60 * 1000;
    await assertAllRejected(asha.token);
  });

  test('shows each user only their own reminders', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await asha.addBill({ title: 'Asha rent' });
    await asha.addAppointment();
    const benBill = await ben.addBill({ title: 'Ben rent' });

    const mine = await ben.reminders();
    const attention = await ben.attention();

    assert.deepEqual(ids(mine.upcoming), [`bill-${benBill.id}`]);
    assert.deepEqual(ids(attention.all), [`bill-${benBill.id}`]);
    assert.ok(!JSON.stringify([mine, attention]).includes('Asha rent'));
  });
});
