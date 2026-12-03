// GET /api/calendar: dated items from every module within a range of dates.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SECRET_NOTES, SECRET_NUMBER } from '../test-support/documentTestApp.js';
import { ids, startReminderApp } from '../test-support/reminderTestApp.js';

const DECEMBER = '/calendar?from=2026-12-01&to=2026-12-31';

describe('GET /api/calendar', () => {
  test('is empty for a new account', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    const res = await asha.as('GET', DECEMBER);

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(res.data, {
      from: '2026-12-01',
      to: '2026-12-31',
      today: '2026-12-01',
      events: [],
    });
  });

  test('shows all five kinds, by date, then kind, then creation order', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const appointment = await asha.addAppointment({ date: '2026-12-10' });
    const task = await asha.addTask({ deadline: '2026-12-10' });
    const subscription = await asha.addSubscription({ nextRenewal: '2026-12-10' });
    const document = await asha.addDocument({ expiryDate: '2026-12-10' });
    const first = await asha.add({ title: 'First', dueDate: '2026-12-10' });
    const second = await asha.add({ title: 'Second', dueDate: '2026-12-10' });
    const earlier = await asha.addTask({ deadline: '2026-12-02' });

    const { events } = (await asha.as('GET', DECEMBER)).data;

    assert.deepEqual(ids(events), [
      `task-${earlier.id}`,
      `bill-${first.id}`,
      `bill-${second.id}`,
      `document-${document.id}`,
      `subscription-${subscription.id}`,
      `task-${task.id}`,
      `appointment-${appointment.id}`,
    ]);
    assert.deepEqual(events.at(-1), {
      id: `appointment-${appointment.id}`,
      kind: 'appointment',
      sourceId: appointment.id,
      title: 'Dentist check-up',
      label: 'Appointment',
      date: '2026-12-10',
      completed: false,
      meta: { time: '10:30', location: 'Smile Dental Clinic' },
      daysUntil: 9,
    });
  });

  test('includes both ends of the range and nothing outside it', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    for (const dueDate of ['2026-12-04', '2026-12-05', '2026-12-08', '2026-12-09']) {
      await asha.addBill({ title: dueDate, dueDate });
    }

    const range = (await asha.as('GET', '/calendar?from=2026-12-05&to=2026-12-08')).data;
    const oneDay = (await asha.as('GET', '/calendar?from=2026-12-09&to=2026-12-09')).data;

    assert.deepEqual(range.events.map((e) => e.date), ['2026-12-05', '2026-12-08']);
    assert.deepEqual(oneDay.events.map((e) => e.date), ['2026-12-09']);
  });

  test('keeps completed items, ignores snoozes and lead times, skips undated documents', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const paid = await asha.addBill({ dueDate: '2026-11-20' });
    await asha.pay(paid);
    const overdue = await asha.addTask({ deadline: '2026-11-25' });
    assert.equal((await asha.snooze(`task-${overdue.id}`, 30)).status, 200);
    await asha.addDocument({ expiryDate: '' });
    const far = await asha.addAppointment({ date: '2028-05-05' });

    const past = (await asha.as('GET', '/calendar?from=2026-11-01&to=2026-11-30')).data.events;
    const future = (await asha.as('GET', '/calendar?from=2028-05-01&to=2028-05-31')).data.events;

    assert.deepEqual(ids(past), [`bill-${paid.id}`, `task-${overdue.id}`]);
    assert.deepEqual(past.map((e) => [e.completed, e.daysUntil]), [[true, -11], [false, -6]]);
    assert.deepEqual(ids(future), [`appointment-${far.id}`]);
  });

  test('shows only stored dates: renewals and recurring bills are not projected', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addSubscription({ nextRenewal: '2026-12-10' });
    await asha.addBill({ dueDate: '2026-12-10', recurring: true });

    const { events } = (await asha.as('GET', '/calendar?from=2027-01-01&to=2027-01-31')).data;

    assert.deepEqual(events, []);
  });

  test('counts today and the days from the user’s time zone', async (t) => {
    const { signUp, time } = await startReminderApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    assert.equal((await ben.as('PATCH', '/auth/me', { timeZone: 'America/New_York' })).status, 200);
    await asha.addTask({ deadline: '2026-12-02' });
    await ben.addTask({ deadline: '2026-12-02' });
    // 20:00 UTC on 1 December: already 2 December in India, still 1 December in New York.
    time.now = Date.parse('2026-12-01T20:00:00Z');

    const india = (await asha.as('GET', DECEMBER)).data;
    const newYork = (await ben.as('GET', DECEMBER)).data;

    assert.deepEqual([india.today, india.events[0].daysUntil], ['2026-12-02', 0]);
    assert.deepEqual([newYork.today, newYork.events[0].daysUntil], ['2026-12-01', 1]);
  });
});

describe('calendar input', () => {
  test('accepts a six-week month view, 62 days and the first and last supported dates', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();

    for (const query of [
      'from=2026-11-30&to=2027-01-10',
      'from=2026-12-01&to=2027-01-31', // exactly 62 days
      'from=1900-01-01&to=1900-02-01',
      'from=2100-11-29&to=2100-12-31',
    ]) {
      assert.equal((await asha.as('GET', `/calendar?${query}`)).status, 200, query);
    }
  });

  test('rejects missing, impossible, reversed, too long and unknown input', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    const cases = [
      ['', ['from', 'to']],
      ['from=2026-12-01', ['to']],
      ['to=2026-12-01', ['from']],
      ['from=&to=2026-12-01', ['from']],
      ['from=2026-02-30&to=2026-03-01', ['from']],
      ['from=2026-12-01&to=tomorrow', ['to']],
      ['from=1899-12-31&to=1900-01-05', ['from']],
      ['from=2100-12-01&to=2101-01-02', ['to']],
      ['from=2026-12-02&to=2026-12-01', ['to']],
      ['from=2026-12-01&to=2027-02-01', ['to']], // 63 days
      ['from=2026-12-01&from=2026-12-02&to=2026-12-05', ['from']],
      ['from=2026-12-01&to=2026-12-05&userId=1', ['userId']],
      ['from=2026-12-01&to=2026-12-05&type=bill', ['type']],
    ];

    for (const [query, fields] of cases) {
      const res = await asha.as('GET', `/calendar?${query}`);
      assert.equal(res.status, 400, query);
      assert.equal(res.error.code, 'VALIDATION_ERROR', query);
      assert.deepEqual(Object.keys(res.error.fields).sort(), fields, query);
    }
  });
});

describe('calendar security', () => {
  test('requires a valid login', async (t) => {
    const { call, signUp, time } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addBill({ title: 'Secret landlord' });
    const assertRejected = async (token) => {
      const res = await call('GET', DECEMBER, { token });
      assert.equal(res.status, 401);
      assert.equal(res.error.code, 'UNAUTHORIZED');
      assert.ok(!res.text.includes('Secret landlord'));
    };

    await assertRejected(undefined);
    await assertRejected(`${asha.token}x`);
    await asha.as('POST', '/auth/logout');
    await assertRejected(asha.token);
    time.now += 25 * 60 * 60 * 1000;
    await assertRejected(asha.token);
  });

  test('never mixes in another user’s records', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await ben.addBill({ title: 'Ben rent' });
    await ben.addDocument({ expiryDate: '2026-12-05' });
    await ben.addSubscription();
    await ben.addTask();
    await ben.addAppointment();
    const mine = await asha.addBill({ title: 'Asha rent' });

    const { events } = (await asha.as('GET', DECEMBER)).data;

    assert.deepEqual(ids(events), [`bill-${mine.id}`]);
  });

  test('never exposes a document number, notes or any user id', async (t) => {
    const { signUp } = await startReminderApp(t);
    const asha = await signUp();
    await asha.addDocument({ expiryDate: '2026-12-20' });

    const res = await asha.as('GET', DECEMBER);

    assert.equal(res.data.events.length, 1);
    assert.ok(!res.text.includes(SECRET_NUMBER));
    assert.ok(!res.text.includes(SECRET_NOTES));
    assert.ok(!res.text.includes(asha.user.id));
  });

  test('only answers GET and writes nothing', async (t) => {
    const { signUp, store } = await startReminderApp(t);
    const asha = await signUp();
    const task = await asha.addTask({ deadline: '2026-11-25' });
    await asha.snooze(`task-${task.id}`, 3);
    const read = () =>
      Promise.all(
        ['tasks', 'activity', 'snoozes'].map((name) => store.repos[name].list(asha.user.id)),
      );
    const before = await read();

    await asha.as('GET', DECEMBER);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await asha.as(method, DECEMBER, method === 'DELETE' ? undefined : {});
      assert.equal(res.status, 404, method);
    }

    assert.deepEqual(await read(), before);
  });
});
