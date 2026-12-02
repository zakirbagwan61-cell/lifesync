// Creating, reading, changing, completing and protecting appointments over HTTP.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  sampleAppointment,
  startAppointmentApp,
} from '../test-support/appointmentTestApp.js';

const PUBLIC_FIELDS = [
  'completed',
  'createdAt',
  'date',
  'daysUntilDate',
  'dueState',
  'id',
  'location',
  'time',
  'title',
  'updatedAt',
];

const routes = (id) => [
  ['GET', '/appointments'],
  ['POST', '/appointments'],
  ['GET', `/appointments/${id}`],
  ['PATCH', `/appointments/${id}`],
  ['DELETE', `/appointments/${id}`],
  ['PATCH', `/appointments/${id}/complete`],
  ['PATCH', `/appointments/${id}/reopen`],
];

describe('POST /api/appointments', () => {
  test('creates a pending appointment and returns only public fields', async (t) => {
    const { signUp, store } = await startAppointmentApp(t);
    const asha = await signUp();

    const res = await asha.as(
      'POST',
      '/appointments',
      sampleAppointment({ title: '  Dentist ', location: ' Clinic ' }),
    );

    assert.equal(res.status, 201);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const { appointment } = res.data;
    assert.deepEqual(Object.keys(appointment).sort(), PUBLIC_FIELDS);
    assert.equal(appointment.title, 'Dentist');
    assert.equal(appointment.location, 'Clinic');
    assert.equal(appointment.completed, false);
    assert.equal(appointment.dueState, 'pending');
    assert.equal(appointment.daysUntilDate, 9);
    const stored = await store.repos.appointments.findById(asha.user.id, appointment.id);
    assert.equal(stored.userId, asha.user.id);
  });

  test('needs no location, and stores an empty one', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    const { location, ...withoutLocation } = sampleAppointment();

    const res = await asha.as('POST', '/appointments', withoutLocation);
    const blank = await asha.addAppointment({ location: '   ' });

    assert.equal(res.status, 201);
    assert.equal(res.data.appointment.location, '');
    assert.equal(blank.location, '');
  });

  test('accepts the edges of a day', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();

    assert.equal((await asha.addAppointment({ time: '00:00' })).time, '00:00');
    assert.equal((await asha.addAppointment({ time: '23:59' })).time, '23:59');
  });

  const invalid = [
    ['title', { title: '' }, /required/],
    ['title', { title: 'x'.repeat(101) }, /100 characters/],
    ['title', { title: 5 }, /must be text/],
    ['date', { date: '' }, /required/],
    ['date', { date: '2026-02-30' }, /valid date/],
    ['date', { date: '1899-12-31' }, /between 1900 and 2100/],
    ['date', { date: '2101-01-01' }, /between 1900 and 2100/],
    ['time', { time: '24:00' }, /time such as 09:30/],
    ['time', { time: '09:60' }, /time such as 09:30/],
    ['time', { time: '9:30' }, /time such as 09:30/],
    ['time', { time: '09:30:00' }, /time such as 09:30/],
    ['time', { time: '' }, /time such as 09:30/],
    ['time', { time: 930 }, /must be a time/],
    ['location', { location: 'x'.repeat(101) }, /100 characters/],
    ['location', { location: 5 }, /must be text/],
  ];
  for (const [field, extra, message] of invalid) {
    test(`rejects ${field} ${JSON.stringify(extra[field])}`, async (t) => {
      const { signUp } = await startAppointmentApp(t);
      const asha = await signUp();

      const res = await asha.as('POST', '/appointments', sampleAppointment(extra));

      assert.equal(res.status, 400);
      assert.equal(res.error.code, 'VALIDATION_ERROR');
      assert.match(res.error.fields[field], message);
      assert.deepEqual(await asha.appointments(), []);
    });
  }

  test('reports every missing required field', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();

    const res = await asha.as('POST', '/appointments', {});

    assert.deepEqual(Object.keys(res.error.fields).sort(), ['date', 'time', 'title']);
  });

  test('refuses fields the server controls', async (t) => {
    const { signUp, store } = await startAppointmentApp(t);
    const asha = await signUp();
    const ben = await signUp('Ben');
    const forbidden = {
      id: 'chosen-id',
      userId: ben.user.id,
      completed: true,
      dueState: 'completed',
      createdAt: '2000-01-01T00:00:00.000Z',
    };

    const res = await asha.as('POST', '/appointments', sampleAppointment(forbidden));

    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.error.fields).sort(), Object.keys(forbidden).sort());
    assert.equal(await store.repos.appointments.count(ben.user.id), 0);
    assert.equal(await store.repos.appointments.count(asha.user.id), 0);
  });
});

describe('GET /api/appointments', () => {
  test('sorts by date, then time, then creation order', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    await asha.addAppointment({ title: 'later', date: '2027-01-01' });
    await asha.addAppointment({ title: 'afternoon', date: '2026-12-05', time: '15:00' });
    await asha.addAppointment({ title: 'morning', date: '2026-12-05', time: '09:00' });
    await asha.addAppointment({ title: 'tie one', date: '2026-12-06', time: '10:00' });
    await asha.addAppointment({ title: 'tie two', date: '2026-12-06', time: '10:00' });
    await asha.addAppointment({ title: 'past', date: '2026-11-01', time: '23:00' });

    const titles = (await asha.appointments()).map((a) => a.title);

    assert.deepEqual(titles, ['past', 'morning', 'afternoon', 'tie one', 'tie two', 'later']);
  });

  test('returns every appointment when no status is given', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    const done = await asha.addAppointment({ title: 'done' });
    await asha.addAppointment({ title: 'open' });
    await asha.addAppointment({ title: 'past', date: '2026-11-01' });
    await asha.complete(done);

    assert.equal((await asha.appointments()).length, 3);
  });

  test('filters by status', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    const done = await asha.addAppointment({ title: 'done', date: '2026-11-01' });
    await asha.addAppointment({ title: 'overdue', date: '2026-11-02' });
    await asha.addAppointment({ title: 'open' });
    await asha.complete(done);
    const names = async (query) => (await asha.appointments(query)).map((a) => a.title);

    assert.deepEqual(await names('?status=completed'), ['done']);
    assert.deepEqual(await names('?status=pending'), ['overdue', 'open']);
    assert.deepEqual(await names('?status=overdue'), ['overdue']);
  });

  test('rejects an unknown filter value or query field', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();

    assert.equal((await asha.as('GET', '/appointments?status=all')).status, 400);
    assert.equal((await asha.as('GET', '/appointments?priority=High')).status, 400);
  });

  test('lists nothing for a new account, and gets one by id', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    assert.deepEqual(await asha.appointments(), []);
    const appointment = await asha.addAppointment();

    const res = await asha.as('GET', `/appointments/${appointment.id}`);

    assert.equal(res.status, 200);
    assert.deepEqual(res.data.appointment, appointment);
  });
});

describe('due state', () => {
  test('is judged by date only, never by time of day', async (t) => {
    const { signUp, time } = await startAppointmentApp(t);
    const asha = await signUp();
    // 06:00 UTC is 11:30 in India, so 09:00 today has already passed.
    const earlierToday = await asha.addAppointment({ date: '2026-12-01', time: '09:00' });
    const yesterdayLate = await asha.addAppointment({ date: '2026-11-30', time: '23:59' });

    assert.equal(earlierToday.dueState, 'soon');
    assert.equal(yesterdayLate.dueState, 'overdue');

    // 20:00 UTC on 1 December is already 2 December in India.
    time.now = Date.parse('2026-12-01T20:00:00Z');
    const byTitle = Object.fromEntries((await asha.appointments()).map((a) => [a.id, a.dueState]));
    assert.equal(byTitle[earlierToday.id], 'overdue');
  });

  test('follows the boundaries of the frontend’s Tasks page', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    const state = async (date) => (await asha.addAppointment({ date })).dueState;

    assert.equal(await state('2026-11-30'), 'overdue');
    assert.equal(await state('2026-12-03'), 'soon');
    assert.equal(await state('2026-12-04'), 'pending');
  });
});

describe('PATCH /api/appointments/:id', () => {
  test('changes only the fields sent', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    const appointment = await asha.addAppointment();

    const res = await asha.as('PATCH', `/appointments/${appointment.id}`, { time: '16:45' });

    assert.equal(res.status, 200);
    assert.equal(res.data.appointment.time, '16:45');
    assert.equal(res.data.appointment.title, appointment.title);
    assert.equal(res.data.appointment.location, appointment.location);
  });

  test('can clear the location, and a completed appointment stays completed', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    const appointment = await asha.addAppointment();
    await asha.complete(appointment);

    const res = await asha.as('PATCH', `/appointments/${appointment.id}`, { location: '' });

    assert.equal(res.data.appointment.location, '');
    assert.equal(res.data.appointment.completed, true);
  });

  test('rejects empty, invalid and protected changes', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    const ben = await signUp('Ben');
    const appointment = await asha.addAppointment();
    const patch = (body) => asha.as('PATCH', `/appointments/${appointment.id}`, body);

    assert.equal((await patch({})).error.fields.body, 'Send at least one field to change');
    assert.equal((await patch({ time: '25:00' })).status, 400);
    assert.equal((await patch({ completed: true })).status, 400);
    assert.equal((await patch({ userId: ben.user.id })).status, 400);
    assert.deepEqual(await asha.appointments(), [appointment]);
  });
});

describe('DELETE /api/appointments/:id', () => {
  test('deletes the appointment and says which one', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    const appointment = await asha.addAppointment();

    const res = await asha.as('DELETE', `/appointments/${appointment.id}`);

    assert.equal(res.status, 200);
    assert.deepEqual(res.data, { deletedAppointmentId: appointment.id });
    assert.deepEqual(await asha.appointments(), []);
    assert.equal((await asha.as('DELETE', `/appointments/${appointment.id}`)).status, 404);
  });
});

describe('complete and reopen', () => {
  test('completing and reopening flip the state', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    const appointment = await asha.addAppointment({ date: '2026-11-01' });

    const done = await asha.complete(appointment);
    const reopened = await asha.reopen(appointment);

    assert.equal(done.status, 200);
    assert.equal(done.data.appointment.completed, true);
    assert.equal(done.data.appointment.dueState, 'completed');
    assert.deepEqual(Object.keys(done.data.appointment).sort(), PUBLIC_FIELDS);
    assert.equal(reopened.data.appointment.completed, false);
    assert.equal(reopened.data.appointment.dueState, 'overdue');
  });

  test('repeating either action gives 409 and changes nothing', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    const appointment = await asha.addAppointment();

    const early = await asha.reopen(appointment);
    await asha.complete(appointment);
    const history = await asha.history();
    const again = await asha.complete(appointment);

    assert.equal(early.status, 409);
    assert.equal(early.error.code, 'APPOINTMENT_NOT_COMPLETED');
    assert.equal(again.status, 409);
    assert.equal(again.error.code, 'APPOINTMENT_ALREADY_COMPLETED');
    assert.deepEqual(await asha.history(), history);
  });

  test('two completions at once give one success and one conflict', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    const appointment = await asha.addAppointment();

    const results = await Promise.all([asha.complete(appointment), asha.complete(appointment)]);

    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const completed = (await asha.history()).filter((entry) => entry.action === 'completed');
    assert.equal(completed.length, 1);
  });

  test('take no input', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    const appointment = await asha.addAppointment();

    const res = await asha.as('PATCH', `/appointments/${appointment.id}/complete`, {
      completed: false,
    });

    assert.equal(res.status, 400);
    assert.equal((await asha.appointments())[0].completed, false);
  });
});

describe('appointment activity', () => {
  test('records every kind of change with the appointment title', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();

    const appointment = await asha.addAppointment({ title: 'Dentist' });
    await asha.as('PATCH', `/appointments/${appointment.id}`, { title: 'Dentist visit' });
    await asha.complete(appointment);
    await asha.reopen(appointment);
    await asha.as('DELETE', `/appointments/${appointment.id}`);

    const history = await asha.history();
    assert.deepEqual(
      history.map(({ type, action, title, itemId }) => ({ type, action, title, itemId })),
      [
        { type: 'appointment', action: 'added', title: 'Dentist', itemId: appointment.id },
        { type: 'appointment', action: 'updated', title: 'Dentist visit', itemId: appointment.id },
        { type: 'appointment', action: 'completed', title: 'Dentist visit', itemId: appointment.id },
        { type: 'appointment', action: 'reopened', title: 'Dentist visit', itemId: appointment.id },
        { type: 'appointment', action: 'deleted', title: 'Dentist visit', itemId: appointment.id },
      ],
    );
  });

  test('records nothing for rejected or failed requests', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    const appointment = await asha.addAppointment();
    const before = (await asha.history()).length;

    await asha.as('POST', '/appointments', sampleAppointment({ time: 'noon' }));
    await asha.as('PATCH', `/appointments/${appointment.id}`, {});
    await asha.as('PATCH', '/appointments/missing/complete');
    await asha.as('DELETE', '/appointments/missing');
    await asha.reopen(appointment);

    assert.equal((await asha.history()).length, before);
  });
});

describe('appointment security', () => {
  test('requires a valid login on every route', async (t) => {
    const { call, signUp, time } = await startAppointmentApp(t);
    const asha = await signUp();
    const appointment = await asha.addAppointment();
    const assertAllRejected = async (token) => {
      for (const [method, path] of routes(appointment.id)) {
        const res = await call(method, path, { token });
        assert.equal(res.status, 401, `${method} ${path}`);
        assert.equal(res.error.code, 'UNAUTHORIZED');
        assert.ok(!res.text.includes(appointment.title));
      }
    };

    await assertAllRejected(undefined);
    await assertAllRejected(`${asha.token}x`);
    await asha.as('POST', '/auth/logout');
    await assertAllRejected(asha.token);
    time.now += 25 * 60 * 60 * 1000;
    await assertAllRejected(asha.token);
  });

  test('hides other users’ appointments exactly like missing ones', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    const appointment = await asha.addAppointment();
    const before = await asha.appointments();
    const historyBefore = await asha.history();

    for (const [method, path, body] of [
      ['GET', `/appointments/${appointment.id}`],
      ['PATCH', `/appointments/${appointment.id}`, { title: 'Hijacked' }],
      ['PATCH', `/appointments/${appointment.id}/complete`],
      ['PATCH', `/appointments/${appointment.id}/reopen`],
      ['DELETE', `/appointments/${appointment.id}`],
    ]) {
      const foreign = await ben.as(method, path, body);
      const missing = await ben.as(method, path.replace(appointment.id, 'missing-id'), body);
      assert.equal(foreign.status, 404, `${method} ${path}`);
      assert.equal(foreign.error.code, 'APPOINTMENT_NOT_FOUND');
      assert.deepEqual(foreign.error, missing.error);
    }

    assert.deepEqual(await ben.appointments(), []);
    assert.deepEqual(await asha.appointments(), before);
    assert.deepEqual(await asha.history(), historyBefore);
    assert.deepEqual(await ben.history(), []);
  });

  test('keeps tasks and appointments apart', async (t) => {
    const { signUp } = await startAppointmentApp(t);
    const asha = await signUp();
    const appointment = await asha.addAppointment();

    const res = await asha.as('GET', `/tasks/${appointment.id}`);

    assert.equal(res.status, 404);
    assert.equal(res.error.code, 'TASK_NOT_FOUND');
  });

  test('removes a user’s appointments with the account, and nobody else’s', async (t) => {
    const { signUp, store } = await startAppointmentApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await asha.addAppointment();
    await ben.addAppointment();

    await asha.as('DELETE', '/auth/me', { password: asha.password });

    assert.equal(await store.repos.appointments.count(asha.user.id), 0);
    assert.equal(await store.repos.appointments.count(ben.user.id), 1);
  });

  // Simulates a logout or deletion that lands after authentication but before saving.
  const interruptions = {
    logout: (users, id) => users.update(id, { tokenVersion: 99 }),
    'account deletion': (users, id) => users.delete(id),
  };
  const changes = {
    create: () => ['POST', '/appointments', sampleAppointment()],
    update: (existing) => ['PATCH', `/appointments/${existing.id}`, { title: 'Changed' }],
    delete: (existing) => ['DELETE', `/appointments/${existing.id}`],
    complete: (existing) => ['PATCH', `/appointments/${existing.id}/complete`],
  };
  for (const [event, interrupt] of Object.entries(interruptions)) {
    for (const [change, request] of Object.entries(changes)) {
      test(`saves nothing if a ${event} happens during ${change}`, async (t) => {
        const control = { interrupt: null };
        const { signUp, store } = await startAppointmentApp(t, {
          wrapStore: (inner) => ({
            ...inner,
            transaction: async (work) => {
              await control.interrupt?.();
              return inner.transaction(work);
            },
          }),
        });
        const asha = await signUp();
        const existing = await asha.addAppointment();
        const appointments = await store.repos.appointments.list(asha.user.id);
        const history = await asha.history();
        control.interrupt = () => interrupt(store.repos.users, asha.user.id);

        const res = await asha.as(...request(existing));

        assert.equal(res.status, 401);
        assert.deepEqual(await store.repos.appointments.list(asha.user.id), appointments);
        assert.deepEqual(await asha.history(), history);
      });
    }
  }

  test('a failed history write undoes the whole change', async (t) => {
    const control = { fail: false };
    const { signUp, store } = await startAppointmentApp(t, {
      wrapStore: (inner) => ({
        ...inner,
        transaction: (work) =>
          inner.transaction((repos) =>
            work({
              ...repos,
              activity: {
                ...repos.activity,
                create: async (...args) => {
                  if (control.fail) throw new Error('history is down');
                  return repos.activity.create(...args);
                },
              },
            }),
          ),
      }),
    });
    const asha = await signUp();
    const appointment = await asha.addAppointment();
    control.fail = true;

    const res = await asha.complete(appointment);

    assert.equal(res.status, 500);
    const stored = await store.repos.appointments.findById(asha.user.id, appointment.id);
    assert.equal(stored.completed, false);
  });
});
