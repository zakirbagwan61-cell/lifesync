import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  addDays,
  addMonths,
  dateInZone,
  daysBetween,
  isValidTimeZone,
  parseDateOnly,
} from '../src/utils/dates.js';

describe('calendar dates', () => {
  test('accepts real dates only', () => {
    assert.deepEqual(parseDateOnly('2028-02-29'), { y: 2028, m: 2, d: 29 });
    for (const bad of ['2026-02-29', '2026-13-01', '2026-1-01', '01-01-2026', '', null, 20260101]) {
      assert.equal(parseDateOnly(bad), null, String(bad));
    }
  });

  test('adds days across month, year and daylight saving boundaries', () => {
    assert.equal(addDays('2026-12-30', 3), '2027-01-02');
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
    assert.equal(addDays('2026-03-08', 1), '2026-03-09');
  });

  test('adds months, staying inside shorter months (same rule as the frontend)', () => {
    assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
    assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
    assert.equal(addMonths('2026-12-15', 1), '2027-01-15');
    assert.equal(addMonths('2028-02-29', 12), '2029-02-28');
    assert.equal(addMonths('2026-03-15', -1), '2026-02-15');
  });

  test('counts whole days, negative for the past', () => {
    assert.equal(daysBetween('2026-12-01', '2026-12-01'), 0);
    assert.equal(daysBetween('2026-12-01', '2027-01-30'), 60);
    assert.equal(daysBetween('2026-12-01', '2026-11-29'), -2);
  });

  test('throws on a date that does not exist', () => {
    assert.throws(() => addDays('2026-02-30', 1), RangeError);
    assert.throws(() => daysBetween('', '2026-01-01'), RangeError);
  });
});

describe('time zones', () => {
  const instant = new Date('2026-12-01T20:00:00Z');

  test('gives each user their own calendar date', () => {
    assert.equal(dateInZone(instant), '2026-12-02'); // default: Asia/Kolkata
    assert.equal(dateInZone(instant, 'UTC'), '2026-12-01');
    assert.equal(dateInZone(new Date('2027-01-01T03:00:00Z'), 'America/New_York'), '2026-12-31');
  });

  test('recognises valid time zone names', () => {
    assert.equal(isValidTimeZone('Europe/Stockholm'), true);
    for (const bad of ['Mars/Base', '', undefined, 5]) assert.equal(isValidTimeZone(bad), false);
  });
});
