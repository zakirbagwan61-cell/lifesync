// The dashboard's sums, without the HTTP layer.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  buildRecommendations,
  documentAlerts,
  financialInsight,
  monthWindow,
  productivityInsight,
  spendingByCategory,
  spendingByMonth,
  spendingInsight,
  tasksByMonth,
} from '../src/utils/dashboardStats.js';
import { addDays } from '../src/utils/dates.js';

const TODAY = '2026-12-01';
const day = (offset) => addDays(TODAY, offset);

let nextId = 0;
const bill = (extra = {}) => ({
  id: `b${(nextId += 1)}`,
  title: 'Rent',
  category: 'Rent',
  amount: 100,
  dueDate: day(10),
  status: 'pending',
  paidAt: null,
  ...extra,
});
const paid = (paidAt, amount = 100, extra = {}) => bill({ status: 'paid', paidAt, amount, ...extra });
const task = (extra = {}) => ({
  id: `t${(nextId += 1)}`,
  title: 'Task',
  deadline: day(10),
  completed: false,
  completedAt: null,
  ...extra,
});
const doc = (expiryDate, extra = {}) => ({
  id: `d${(nextId += 1)}`,
  type: 'PAN',
  holder: 'Asha',
  number: 'SECRET-NUMBER',
  notes: 'private notes',
  expiryDate,
  ...extra,
});

describe('financialInsight', () => {
  test('splits bills into paid, pending and overdue with exact amounts', () => {
    const result = financialInsight(
      [
        paid('2026-11-05', 0.1),
        paid('2026-11-06', 0.2),
        bill({ dueDate: day(0), amount: 10.5 }),
        bill({ dueDate: day(5), amount: 20.25 }),
        bill({ dueDate: day(-1), amount: 99.99 }),
      ],
      TODAY,
    );

    assert.deepEqual(result.paid, { amount: 0.3, count: 2 });
    assert.deepEqual(result.pending, { amount: 30.75, count: 2 });
    assert.deepEqual(result.overdue, { amount: 99.99, count: 1 });
    assert.equal(result.outstanding, 130.74);
    assert.equal(result.hasBills, true);
  });

  test('is all zero without bills', () => {
    const result = financialInsight([], TODAY);

    assert.equal(result.hasBills, false);
    assert.equal(result.outstanding, 0);
    assert.deepEqual(result.paid, { amount: 0, count: 0 });
  });
});

describe('spendingInsight', () => {
  const state = (current, previous) =>
    spendingInsight(
      [
        ...(current ? [paid('2026-12-01', current)] : []),
        ...(previous ? [paid('2026-11-30', previous)] : []),
      ],
      TODAY,
    );

  test('compares this month with last month by the month each bill was paid', () => {
    const result = state(150, 100);

    assert.equal(result.thisMonth, '2026-12');
    assert.equal(result.lastMonth, '2026-11');
    assert.equal(result.current, 150);
    assert.equal(result.previous, 100);
    assert.equal(result.percent, 50);
    assert.equal(result.state, 'up');
  });

  test('names each state', () => {
    assert.equal(state(0, 0).state, 'none');
    assert.equal(state(100, 0).state, 'first');
    assert.equal(state(100, 0).percent, null);
    assert.equal(state(50, 100).state, 'down');
    assert.equal(state(50, 100).percent, -50);
  });

  test('less than 1% apart is the same, and exactly 1% is not', () => {
    assert.equal(state(100.99, 100).state, 'same');
    assert.equal(state(99.01, 100).state, 'same');
    assert.equal(state(101, 100).state, 'up');
    assert.equal(state(99, 100).state, 'down');
  });

  test('flags a rise of at least 20%, exactly', () => {
    assert.equal(state(120, 100).risenEnough, true);
    assert.equal(state(119.99, 100).risenEnough, false);
    assert.equal(state(200, 100).risenEnough, true);
    assert.equal(state(100, 100).risenEnough, false);
    assert.equal(state(150, 0).risenEnough, false);
  });

  test('ignores unpaid bills and payments from other months', () => {
    const result = spendingInsight(
      [bill({ amount: 500 }), paid('2026-10-31', 700), paid('2027-01-01', 900), paid('2026-12-15', 40)],
      TODAY,
    );

    assert.equal(result.current, 40);
    assert.equal(result.previous, 0);
  });

  test('last month of January is December of the year before', () => {
    const result = spendingInsight([paid('2025-12-20', 80)], '2026-01-10');

    assert.equal(result.lastMonth, '2025-12');
    assert.equal(result.previous, 80);
  });
});

describe('productivityInsight', () => {
  test('counts done, due and overdue tasks', () => {
    const result = productivityInsight(
      [
        task({ completed: true, completedAt: day(0) }),
        task({ completed: true, completedAt: day(-6) }),
        task({ completed: true, completedAt: day(-7) }),
        task({ completed: true, completedAt: day(1) }),
        task({ completed: true, completedAt: null }),
        task({ deadline: day(0) }),
        task({ deadline: day(7) }),
        task({ deadline: day(8) }),
        task({ deadline: day(-1) }),
      ],
      TODAY,
    );

    assert.equal(result.total, 9);
    assert.equal(result.completed, 5);
    assert.equal(result.percent, 56);
    assert.equal(result.doneThisWeek, 2); // today and six days ago; not seven, not tomorrow, not undated
    assert.equal(result.dueNextWeek, 2);
    assert.equal(result.overdue, 1);
  });

  test('rounds the percentage and handles no tasks', () => {
    const third = productivityInsight([task({ completed: true }), task(), task()], TODAY);

    assert.equal(third.percent, 33);
    assert.deepEqual(productivityInsight([], TODAY), {
      total: 0,
      completed: 0,
      percent: 0,
      doneThisWeek: 0,
      dueNextWeek: 0,
      overdue: 0,
    });
  });
});

describe('documentAlerts', () => {
  test('includes expired documents and those within 60 days, soonest first', () => {
    const result = documentAlerts(
      [doc(day(61)), doc(day(60)), doc(day(-30)), doc(''), doc(day(0))],
      TODAY,
    );

    assert.equal(result.count, 3);
    assert.deepEqual(
      result.items.map((item) => [item.daysUntilExpiry, item.expiryStatus]),
      [
        [-30, 'expired'],
        [0, 'expiring'],
        [60, 'expiring'],
      ],
    );
  });

  test('lists five but counts all, and never includes the number or notes', () => {
    const result = documentAlerts(Array.from({ length: 7 }, (_, i) => doc(day(i))), TODAY);

    assert.equal(result.count, 7);
    assert.equal(result.items.length, 5);
    assert.ok(!JSON.stringify(result).includes('SECRET-NUMBER'));
    assert.ok(!JSON.stringify(result).includes('private notes'));
    assert.deepEqual(Object.keys(result.items[0]).sort(), [
      'daysUntilExpiry',
      'expiryDate',
      'expiryStatus',
      'holder',
      'id',
      'type',
    ]);
  });
});

describe('buildRecommendations', () => {
  const none = { bills: [], documents: [], subscriptions: [], tasks: [] };
  const quiet = spendingInsight([], TODAY);
  const build = (records, spending = quiet) =>
    buildRecommendations({ ...none, ...records }, spending, TODAY);
  const sub = (nextRenewal, extra = {}) => ({
    id: 's1',
    name: 'Netflix',
    cost: 649,
    nextRenewal,
    autoRenew: true,
    ...extra,
  });

  test('is empty when nothing needs attention', () => {
    assert.deepEqual(build({}), []);
  });

  test('flags overdue bills with the count and exact amount', () => {
    const [rec] = build({
      bills: [bill({ dueDate: day(-1), amount: 0.1 }), bill({ dueDate: day(-9), amount: 0.2 }), paid('2026-11-01')],
    });

    assert.equal(rec.id, 'overdue-bills');
    assert.equal(rec.tone, 'danger');
    assert.equal(rec.kind, 'bill');
    assert.deepEqual(rec.data, { count: 2, amount: 0.3 });
  });

  test('flags the next bill due within three days, and not four', () => {
    const [rec] = build({
      bills: [bill({ title: 'Later', dueDate: day(3) }), bill({ title: 'Sooner', dueDate: day(1) })],
    });
    assert.equal(rec.id, 'bill-soon');
    assert.equal(rec.data.title, 'Sooner');
    assert.equal(rec.data.daysUntil, 1);

    assert.equal(build({ bills: [bill({ dueDate: day(3) })] }).length, 1);
    assert.deepEqual(build({ bills: [bill({ dueDate: day(4) })] }), []);
    assert.deepEqual(build({ bills: [bill({ dueDate: day(1), status: 'paid' })] }), []);
  });

  test('flags the soonest expiring document, danger once expired', () => {
    const [soon] = build({ documents: [doc(day(40)), doc(day(10)), doc(day(100))] });
    assert.equal(soon.id, 'document');
    assert.equal(soon.tone, 'warning');
    assert.equal(soon.data.daysUntil, 10);
    assert.equal(soon.data.count, 2);
    assert.equal(soon.data.expired, false);

    const [expired] = build({ documents: [doc(day(-1))] });
    assert.equal(expired.tone, 'danger');
    assert.equal(expired.data.expired, true);
    assert.deepEqual(build({ documents: [doc(day(61)), doc('')] }), []);
  });

  test('flags overdue tasks', () => {
    const [rec] = build({ tasks: [task({ deadline: day(-2) }), task({ deadline: day(-1), completed: true })] });

    assert.equal(rec.id, 'overdue-tasks');
    assert.deepEqual(rec.data, { count: 1 });
  });

  test('flags a subscription renewing within seven days, and not eight', () => {
    const [rec] = build({ subscriptions: [sub(day(7))] });
    assert.equal(rec.id, 'renewal');
    assert.equal(rec.tone, 'info');
    assert.equal(rec.data.daysUntil, 7);
    assert.equal(rec.data.autoRenew, true);

    assert.deepEqual(build({ subscriptions: [sub(day(8))] }), []);
    assert.deepEqual(build({ subscriptions: [sub(day(-1))] }), []);
  });

  test('flags spending 20% or more above last month', () => {
    const rising = spendingInsight([paid('2026-12-02', 130), paid('2026-11-02', 100)], TODAY);
    const [rec] = build({}, rising);

    assert.equal(rec.id, 'spending-up');
    assert.deepEqual(rec.data, { current: 130, previous: 100, percent: 30, lastMonth: '2026-11' });
    const mild = spendingInsight([paid('2026-12-02', 119), paid('2026-11-02', 100)], TODAY);
    assert.deepEqual(build({}, mild), []);
  });

  test('keeps a fixed order and at most four', () => {
    const rising = spendingInsight([paid('2026-12-02', 500), paid('2026-11-02', 100)], TODAY);
    const recs = build(
      {
        bills: [bill({ dueDate: day(-1) }), bill({ dueDate: day(2) })],
        documents: [doc(day(5))],
        tasks: [task({ deadline: day(-1) })],
        subscriptions: [sub(day(3))],
      },
      rising,
    );

    assert.deepEqual(recs.map((r) => r.id), ['overdue-bills', 'bill-soon', 'document', 'overdue-tasks']);
  });

  test('carries data and no wording or page paths', () => {
    const recs = build({ bills: [bill({ dueDate: day(-1) })], subscriptions: [sub(day(1))] });

    for (const rec of recs) {
      assert.deepEqual(Object.keys(rec).sort(), ['data', 'id', 'kind', 'tone']);
    }
    assert.ok(!JSON.stringify(recs).includes('/bills'));
  });
});

describe('chart data', () => {
  test('builds month windows across a year boundary', () => {
    assert.deepEqual(monthWindow('2026-02-10', 5), [
      '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02',
    ]);
    assert.deepEqual(monthWindow('2026-12-31', 3, 2), [
      '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02',
    ]);
  });

  test('adds up money paid per month and counts older payments as hidden', () => {
    const months = monthWindow(TODAY, 5);
    const result = spendingByMonth(
      [
        paid('2026-12-01', 0.1),
        paid('2026-12-20', 0.2),
        paid('2026-07-01', 50),
        paid('2026-06-30', 70),
        paid('2027-01-01', 80),
        bill({ amount: 999 }),
      ],
      months,
    );

    assert.equal(result.data.length, 6);
    assert.deepEqual(result.data[0], { month: '2026-07', value: 50 });
    assert.deepEqual(result.data[5], { month: '2026-12', value: 0.3 });
    assert.equal(result.hidden, 2); // June is before the window, January is after it
  });

  test('groups categories, largest first, in both modes', () => {
    const bills = [
      paid('2026-11-01', 100, { category: 'Rent' }),
      bill({ category: 'Mobile', amount: 300 }),
      bill({ category: 'Rent', amount: 50 }),
      paid('2026-11-02', 20, { category: undefined }),
    ];

    assert.deepEqual(spendingByCategory(bills, 'paid'), [
      { label: 'Rent', value: 100 },
      { label: 'Other', value: 20 },
    ]);
    assert.deepEqual(spendingByCategory(bills, 'all'), [
      { label: 'Mobile', value: 300 },
      { label: 'Rent', value: 150 },
      { label: 'Other', value: 20 },
    ]);
    assert.deepEqual(spendingByCategory([], 'all'), []);
  });

  test('counts tasks by the month they were completed or are due', () => {
    const months = monthWindow(TODAY, 3, 2);
    const result = tasksByMonth(
      [
        task({ completed: true, completedAt: '2026-11-20', deadline: '2026-01-01' }),
        task({ deadline: '2026-12-31' }),
        task({ deadline: '2027-02-01' }),
        task({ deadline: '2027-03-01' }),
        task({ completed: true, completedAt: null }),
        task({ completed: true, completedAt: '2026-01-01' }),
      ],
      months,
    );

    assert.deepEqual(result.data.map((row) => row.month), [
      '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02',
    ]);
    assert.deepEqual(result.data[2], { month: '2026-11', completed: 1, pending: 0 });
    assert.deepEqual(result.data[3], { month: '2026-12', completed: 0, pending: 1 });
    assert.deepEqual(result.data[5], { month: '2027-02', completed: 0, pending: 1 });
    assert.equal(result.hidden, 3);
  });
});
