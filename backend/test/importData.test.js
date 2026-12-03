// The import's input rules and pure helpers, without the API.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { localStorageData } from '../test-support/dataTestApp.js';
import { prepareActivity, remapReminderId, selectSnoozes } from '../src/utils/importData.js';
import { importBody } from '../src/validation/dataSchemas.js';

// The positions reported for a changed copy of the fixture; [] when it is accepted.
function problems(change) {
  const body = localStorageData();
  change(body);
  const result = importBody.safeParse(body);
  if (result.success) return [];
  const names = result.error.issues.flatMap((issue) =>
    issue.code === 'unrecognized_keys'
      ? issue.keys.map((key) => [...issue.path, key].join('.'))
      : [issue.path.join('.')],
  );
  return [...new Set(names)].sort();
}

describe('import rules', () => {
  test('accept the frontend’s saved data', () => {
    assert.deepEqual(problems(() => {}), []);
  });

  test('apply the same field rules as the forms', () => {
    const cases = [
      ['bills.0.title', (d) => { d.bills[0].title = 'x'.repeat(81); }],
      ['bills.0.title', (d) => { d.bills[0].title = '   '; }],
      ['bills.0.category', (d) => { d.bills[0].category = 'Food'; }],
      ['bills.0.amount', (d) => { d.bills[0].amount = 0; }],
      ['bills.0.amount', (d) => { d.bills[0].amount = '999'; }],
      ['bills.0.amount', (d) => { d.bills[0].amount = 10_000_001; }],
      ['bills.0.dueDate', (d) => { d.bills[0].dueDate = '2026-02-30'; }],
      ['bills.0.dueDate', (d) => { d.bills[0].dueDate = '2101-01-01'; }],
      ['bills.0.recurring', (d) => { d.bills[0].recurring = 'yes'; }],
      ['documents.0.number', (d) => { d.documents[0].number = 'x'.repeat(41); }],
      ['documents.0.notes', (d) => { d.documents[0].notes = 'x'.repeat(501); }],
      ['documents.0.expiryDate', (d) => { d.documents[0].expiryDate = '2019-01-01'; }],
      ['subscriptions.0.cycle', (d) => { d.subscriptions[0].cycle = 'Weekly'; }],
      ['tasks.0.priority', (d) => { d.tasks[0].priority = 'Urgent'; }],
      ['appointments.0.time', (d) => { d.appointments[0].time = '25:00'; }],
      ['appointments.0.completed', (d) => { delete d.appointments[0].completed; }],
    ];
    for (const [position, change] of cases) assert.deepEqual(problems(change), [position], position);
  });

  test('require finished items, and only them, to have a date', () => {
    const cases = [
      ['bills.0.paidAt', (d) => { d.bills[0].paidAt = null; }],
      ['bills.0.paidAt', (d) => { delete d.bills[0].paidAt; }],
      ['bills.1.paidAt', (d) => { d.bills[1].paidAt = '2026-11-01'; }],
      ['bills.0.status', (d) => { d.bills[0].status = 'overdue'; delete d.bills[0].paidAt; }],
      ['tasks.1.completedAt', (d) => { d.tasks[1].completedAt = null; }],
      ['tasks.0.completedAt', (d) => { d.tasks[0].completedAt = '2026-11-01'; }],
    ];
    for (const [position, change] of cases) assert.deepEqual(problems(change), [position], position);
  });

  test('require an ID that is unique in its list', () => {
    assert.deepEqual(problems((d) => { delete d.bills[0].id; }), ['bills.0.id']);
    assert.deepEqual(problems((d) => { d.bills[0].id = ''; }), ['bills.0.id']);
    assert.deepEqual(problems((d) => { d.bills[0].id = { a: 1 }; }), ['bills.0.id']);
    assert.deepEqual(problems((d) => { d.bills[1].id = 'b1'; }), ['bills.1.id']);
    // 3 and "3" are the same ID once read as text.
    assert.deepEqual(problems((d) => { d.bills[1].id = '3'; }), ['bills.2.id']);
  });

  test('reject fields only the server may set', () => {
    for (const field of ['userId', 'createdAt', 'updatedAt', 'generatedFromId']) {
      assert.deepEqual(problems((d) => { d.bills[0][field] = 'x'; }), [`bills.0.${field}`]);
    }
  });

  test('check history entries', () => {
    const cases = [
      ['activity.0.type', (d) => { d.activity[0].type = 'user'; }],
      ['activity.0.action', (d) => { d.activity[0].action = 'hacked'; }],
      ['activity.0.title', (d) => { d.activity[0].title = 'x'.repeat(201); }],
      ['activity.0.timestamp', (d) => { d.activity[0].timestamp = 'yesterday'; }],
      ['activity', (d) => { d.activity = Array(201).fill(d.activity[0]); }],
    ];
    for (const [position, change] of cases) assert.deepEqual(problems(change), [position], position);
    assert.deepEqual(problems((d) => { d.activity = Array(200).fill(d.activity[0]); }), []);
  });

  test('check snoozes', () => {
    assert.deepEqual(problems((d) => { d.snoozes = []; }), ['snoozes']);
    assert.deepEqual(problems((d) => { d.snoozes = null; }), ['snoozes']);
    assert.deepEqual(problems((d) => { d.snoozes = { 'car-1': '2026-12-05' }; }), ['snoozes.0']);
    assert.deepEqual(problems((d) => { d.snoozes = { 'bill-b2': 5 }; }), ['snoozes.0']);
    assert.deepEqual(problems((d) => { d.snoozes = { 'bill-b2': '2026-13-01' }; }), ['snoozes.0']);
    const many = (count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`bill-${i}`, '2026-12-05']));
    assert.deepEqual(problems((d) => { d.snoozes = many(5001); }), ['snoozes']);
    assert.deepEqual(problems((d) => { d.snoozes = many(5000); }), []);
  });

  test('check the version, the lists and their size', () => {
    assert.deepEqual(problems((d) => { delete d.version; }), ['version']);
    assert.deepEqual(problems((d) => { d.version = 2; }), ['version']);
    assert.deepEqual(problems((d) => { d.bills = null; }), ['bills']);
    assert.deepEqual(problems((d) => { d.tasks = {}; }), ['tasks']);
    assert.deepEqual(problems((d) => { d.extra = 1; }), ['extra']);
    for (const name of ['bills', 'documents', 'subscriptions', 'tasks', 'appointments']) {
      assert.deepEqual(problems((d) => { d[name] = Array(1001).fill(d[name][0]); }), [name]);
    }
  });

  test('need at least one record', () => {
    for (const body of [{ version: 1 }, { version: 1, bills: [], activity: localStorageData().activity }]) {
      const result = importBody.safeParse(body);
      assert.deepEqual(result.error.issues.map((i) => i.path.join('.')), ['records']);
    }
  });
});

describe('import helpers', () => {
  const records = { bills: [{ id: 'a', dueDate: '2026-12-10', status: 'pending' }] };

  test('select only snoozes that still make sense', () => {
    const pairs = (until) => [['bill-a', until]];
    const keptFor = (until) => selectSnoozes(pairs(until), records, '2026-12-01').kept.length;

    assert.deepEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2027-01-01', '2027-01-02', '2200-01-01'].map(keptFor), [0, 0, 1, 1, 0, 0]);
    assert.deepEqual(selectSnoozes([['bill-z', '2026-12-05']], records, '2026-12-01'), { kept: [], skipped: 1 });
  });

  test('give reminder IDs their new item ID', () => {
    const ids = { bill: new Map([['a-b', 'new']]) };

    assert.equal(remapReminderId('bill-a-b', ids), 'bill-new');
  });

  test('prepare history oldest first without changing the input', () => {
    const input = [
      { id: '2', type: 'task', action: 'added', title: 'B', itemId: 'x', timestamp: '2026-11-02T10:00:00Z' },
      { id: '1', type: 'bill', action: 'added', title: 'A', itemId: 'x', timestamp: '2026-11-01T10:00:00Z' },
    ];
    const ids = { bill: new Map([['x', 'bill-new']]), task: new Map() };

    const entries = prepareActivity(input, ids, () => 'fresh');

    assert.deepEqual(entries.map((e) => [e.title, e.itemId, e.timestamp]), [
      ['A', 'bill-new', '2026-11-01T10:00:00.000Z'],
      ['B', 'fresh', '2026-11-02T10:00:00.000Z'],
    ]);
    assert.ok(entries.every((e) => !('id' in e)));
    assert.equal(input[0].title, 'B');
  });
});
