// Renewal dates, renewal state and cost totals, without the HTTP layer.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  costPerMonth,
  costPerYear,
  describeRenewal,
  nextRenewalDate,
  toPaise,
  totalCosts,
} from '../src/utils/subscriptionRenewal.js';

describe('nextRenewalDate', () => {
  test('moves one month for monthly and twelve for yearly plans', () => {
    assert.equal(nextRenewalDate('2026-12-10', 'Monthly'), '2027-01-10');
    assert.equal(nextRenewalDate('2026-12-10', 'Yearly'), '2027-12-10');
  });

  test('keeps the date inside shorter months', () => {
    assert.equal(nextRenewalDate('2026-01-31', 'Monthly'), '2026-02-28');
    assert.equal(nextRenewalDate('2028-01-31', 'Monthly'), '2028-02-29');
    assert.equal(nextRenewalDate('2028-02-29', 'Yearly'), '2029-02-28');
  });
});

describe('describeRenewal', () => {
  const today = '2026-12-01';
  const state = (date) => describeRenewal(date, today);

  test('names the state at each boundary', () => {
    assert.deepEqual(state('2026-11-30'), { renewalState: 'overdue', daysUntilRenewal: -1 });
    assert.deepEqual(state('2026-12-01'), { renewalState: 'today', daysUntilRenewal: 0 });
    assert.deepEqual(state('2026-12-02'), { renewalState: 'soon', daysUntilRenewal: 1 });
    assert.deepEqual(state('2026-12-08'), { renewalState: 'soon', daysUntilRenewal: 7 });
    assert.deepEqual(state('2026-12-09'), { renewalState: 'upcoming', daysUntilRenewal: 8 });
  });
});

describe('costs', () => {
  test('converts rupees to exact paise', () => {
    assert.equal(toPaise(0.1 + 0.2), 30);
    assert.equal(toPaise(1499.99), 149999);
    assert.equal(toPaise(10_000_000), 1_000_000_000);
  });

  test('a yearly plan of 1200 costs 100 a month', () => {
    const plan = { cost: 1200, cycle: 'Yearly' };
    assert.equal(costPerMonth(plan), 100);
    assert.equal(costPerYear(plan), 1200);
    assert.equal(costPerMonth({ cost: 649, cycle: 'Monthly' }), 649);
    assert.equal(costPerYear({ cost: 649, cycle: 'Monthly' }), 7788);
  });

  test('totals mixed plans exactly, rounding only the monthly figure once', () => {
    const plans = [
      { cost: 649, cycle: 'Monthly' },
      { cost: 119, cycle: 'Monthly' },
      { cost: 1290, cycle: 'Yearly' },
      { cost: 1499, cycle: 'Yearly' },
    ];
    const totals = totalCosts(plans);
    assert.equal(totals.yearlyTotal, 649 * 12 + 119 * 12 + 1290 + 1499);
    assert.equal(totals.monthlyTotal, 1000.42); // 12005 / 12 = 1000.4166...
    assert.deepEqual(totals.byCycle.Monthly, { count: 2, monthlyTotal: 768, yearlyTotal: 9216 });
    assert.deepEqual(totals.byCycle.Yearly, { count: 2, monthlyTotal: 232.42, yearlyTotal: 2789 });
  });

  test('does not drift when many yearly plans are added', () => {
    const plans = Array.from({ length: 1000 }, () => ({ cost: 0.1, cycle: 'Yearly' }));
    const totals = totalCosts(plans);
    assert.equal(totals.yearlyTotal, 100);
    assert.equal(totals.monthlyTotal, 8.33);
  });

  test('an empty list totals zero', () => {
    const totals = totalCosts([]);
    assert.equal(totals.monthlyTotal, 0);
    assert.equal(totals.yearlyTotal, 0);
    assert.equal(totals.byCycle.Monthly.count, 0);
  });
});
