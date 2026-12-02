// How reminders are built, grouped and sorted, without the HTTP layer.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  LEAD_DAYS,
  buildAttention,
  buildReminders,
  groupReminders,
  isSnoozable,
  parseReminderId,
} from '../src/utils/reminders.js';

const TODAY = '2026-12-01';
const plus = (days) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + days * 86_400_000)
  .toISOString()
  .slice(0, 10);

const bill = (id, dueDate, extra = {}) => ({
  id,
  title: `bill ${id}`,
  amount: 100,
  dueDate,
  status: 'pending',
  ...extra,
});
const group = (records, snoozes = {}) =>
  groupReminders(buildReminders(records, TODAY), snoozes, TODAY);
const idsOf = (list) => list.map((r) => r.id);

describe('parseReminderId', () => {
  test('splits the kind from the item id', () => {
    assert.deepEqual(parseReminderId('bill-123'), { kind: 'bill', sourceId: '123' });
    assert.deepEqual(parseReminderId('task-a1b2-c3d4'), { kind: 'task', sourceId: 'a1b2-c3d4' });
  });

  test('rejects anything else', () => {
    for (const bad of ['', 'bill', 'bill-', 'invoice-1', 'Bill-1', ' bill-1', 'billing-1']) {
      assert.equal(parseReminderId(bad), null, bad);
    }
  });
});

describe('buildReminders', () => {
  test('builds one reminder for each kind, with the dates the frontend uses', () => {
    const reminders = buildReminders(
      {
        bills: [bill('b', plus(2), { status: 'paid' })],
        documents: [{ id: 'd', type: 'PAN', holder: 'Asha', number: 'SECRET', notes: 'private', expiryDate: plus(10) }],
        subscriptions: [{ id: 's', name: 'Netflix', cost: 649, cycle: 'Monthly', nextRenewal: plus(3) }],
        tasks: [{ id: 't', title: 'Fees', priority: 'High', deadline: plus(4), completed: true }],
        appointments: [{ id: 'a', title: 'Dentist', date: plus(5), time: '10:30', location: 'Clinic', completed: false }],
      },
      TODAY,
    );

    assert.deepEqual(
      reminders.map(({ id, title, date, daysUntil, completed, label }) => ({ id, title, date, daysUntil, completed, label })),
      [
        { id: 'bill-b', title: 'bill b', date: plus(2), daysUntil: 2, completed: true, label: 'Bill due' },
        { id: 'document-d', title: 'PAN (Asha)', date: plus(10), daysUntil: 10, completed: false, label: 'Document expires' },
        { id: 'subscription-s', title: 'Netflix', date: plus(3), daysUntil: 3, completed: false, label: 'Subscription renews' },
        { id: 'task-t', title: 'Fees', date: plus(4), daysUntil: 4, completed: true, label: 'Task due' },
        { id: 'appointment-a', title: 'Dentist', date: plus(5), daysUntil: 5, completed: false, label: 'Appointment' },
      ],
    );
    assert.deepEqual(reminders[0].meta, { amount: 100 });
    assert.deepEqual(reminders[2].meta, { cost: 649, cycle: 'Monthly' });
    assert.deepEqual(reminders[3].meta, { priority: 'High' });
    assert.deepEqual(reminders[4].meta, { time: '10:30', location: 'Clinic' });
  });

  test('never includes a document number or notes', () => {
    const [reminder] = buildReminders(
      { documents: [{ id: 'd', type: 'PAN', holder: 'Asha', number: 'SECRET', notes: 'private', expiryDate: plus(5) }] },
      TODAY,
    );
    assert.ok(!JSON.stringify(reminder).includes('SECRET'));
    assert.ok(!JSON.stringify(reminder).includes('private'));
  });

  test('a document without an expiry date makes no reminder', () => {
    const reminders = buildReminders(
      { documents: [{ id: 'd', type: 'PAN', holder: 'Asha', expiryDate: '' }] },
      TODAY,
    );
    assert.deepEqual(reminders, []);
  });
});

describe('groupReminders', () => {
  test('uses the lead time of each kind', () => {
    assert.equal(LEAD_DAYS.bill, 30);
    assert.equal(LEAD_DAYS.document, 60);
    const groups = group({
      bills: [bill('in30', plus(30)), bill('in31', plus(31))],
      documents: [
        { id: 'in60', type: 'PAN', holder: 'A', expiryDate: plus(60) },
        { id: 'in61', type: 'PAN', holder: 'B', expiryDate: plus(61) },
      ],
    });

    assert.deepEqual(idsOf(groups.upcoming), ['bill-in30', 'document-in60']);
    assert.deepEqual(groups.overdue, []);
  });

  test('today is upcoming and yesterday is overdue', () => {
    const groups = group({ bills: [bill('today', plus(0)), bill('yesterday', plus(-1))] });

    assert.deepEqual(idsOf(groups.upcoming), ['bill-today']);
    assert.deepEqual(idsOf(groups.overdue), ['bill-yesterday']);
  });

  test('completed wins over snoozed and overdue', () => {
    const groups = group(
      { bills: [bill('paid', plus(-5), { status: 'paid' })] },
      { 'bill-paid': plus(3) },
    );

    assert.deepEqual(idsOf(groups.completed), ['bill-paid']);
    assert.deepEqual(groups.snoozed, []);
    assert.deepEqual(groups.overdue, []);
  });

  test('a snooze hides a reminder until its date arrives', () => {
    const records = { bills: [bill('x', plus(-2))] };

    const hidden = group(records, { 'bill-x': plus(1) });
    assert.deepEqual(idsOf(hidden.snoozed), ['bill-x']);
    assert.equal(hidden.snoozed[0].snoozedUntil, plus(1));
    assert.deepEqual(hidden.overdue, []);

    const back = group(records, { 'bill-x': plus(0) }); // the snooze ends today
    assert.deepEqual(idsOf(back.overdue), ['bill-x']);
    assert.deepEqual(back.snoozed, []);
  });

  test('a far-off snoozed reminder still shows as snoozed', () => {
    const groups = group({ bills: [bill('far', plus(90))] }, { 'bill-far': plus(7) });

    assert.deepEqual(idsOf(groups.snoozed), ['bill-far']);
  });

  test('sorts each group, keeping creation order for ties', () => {
    const groups = group(
      {
        bills: [
          bill('late', plus(20)),
          bill('tie1', plus(5)),
          bill('tie2', plus(5)),
          bill('o2', plus(-1)),
          bill('o1', plus(-9)),
          bill('p1', plus(-30), { status: 'paid' }),
          bill('p2', plus(-2), { status: 'paid' }),
          bill('s2', plus(6)),
          bill('s1', plus(7)),
        ],
      },
      { 'bill-s2': plus(9), 'bill-s1': plus(2) },
    );

    assert.deepEqual(idsOf(groups.upcoming), ['bill-tie1', 'bill-tie2', 'bill-late']);
    assert.deepEqual(idsOf(groups.overdue), ['bill-o1', 'bill-o2']);
    assert.deepEqual(idsOf(groups.completed), ['bill-p2', 'bill-p1']); // most recent first
    assert.deepEqual(idsOf(groups.snoozed), ['bill-s1', 'bill-s2']); // soonest snooze end first
  });
});

describe('isSnoozable', () => {
  const reminder = (kind, daysUntil, completed = false) => ({ kind, daysUntil, completed });

  test('overdue and upcoming reminders can be snoozed', () => {
    assert.equal(isSnoozable(reminder('bill', -3)), true);
    assert.equal(isSnoozable(reminder('bill', 0)), true);
    assert.equal(isSnoozable(reminder('bill', 30)), true);
    assert.equal(isSnoozable(reminder('document', 60)), true);
  });

  test('completed and far-off reminders cannot', () => {
    assert.equal(isSnoozable(reminder('bill', 31)), false);
    assert.equal(isSnoozable(reminder('document', 61)), false);
    assert.equal(isSnoozable(reminder('task', -1, true)), false);
  });
});

describe('buildAttention', () => {
  const appointment = (id, date, time) => ({ id, title: id, date, time, location: '', completed: false });

  test('puts today’s appointments first, by time, then everything else', () => {
    const groups = group({
      bills: [bill('bill', plus(0))],
      appointments: [appointment('late', plus(0), '16:00'), appointment('early', plus(0), '08:30')],
      tasks: [{ id: 'task', title: 'x', priority: 'Low', deadline: plus(0), completed: false }],
    });

    assert.deepEqual(idsOf(buildAttention(groups).today), [
      'appointment-early',
      'appointment-late',
      'bill-bill',
      'task-task',
    ]);
  });

  test('week runs from today to day 7 and leaves out day 8', () => {
    const groups = group({
      bills: [bill('d0', plus(0)), bill('d7', plus(7)), bill('d8', plus(8)), bill('over', plus(-1))],
    });
    const attention = buildAttention(groups);

    assert.deepEqual(idsOf(attention.week), ['bill-d0', 'bill-d7']);
    assert.deepEqual(idsOf(attention.overdue), ['bill-over']);
    assert.deepEqual(idsOf(attention.all), ['bill-over', 'bill-d0', 'bill-d7', 'bill-d8']);
  });

  test('leaves out snoozed and completed reminders', () => {
    const groups = group(
      { bills: [bill('snoozed', plus(1)), bill('paid', plus(1), { status: 'paid' }), bill('open', plus(1))] },
      { 'bill-snoozed': plus(5) },
    );

    assert.deepEqual(idsOf(buildAttention(groups).all), ['bill-open']);
  });
});
