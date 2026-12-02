// How close a task or appointment is, without the HTTP layer.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { describeDue } from '../src/utils/dueState.js';

describe('describeDue', () => {
  const today = '2026-12-01';

  test('names the state at each boundary for an unfinished item', () => {
    const state = (date) => describeDue(date, false, today);
    assert.deepEqual(state('2026-11-30'), { dueState: 'overdue', daysUntil: -1 });
    assert.deepEqual(state('2026-12-01'), { dueState: 'soon', daysUntil: 0 });
    assert.deepEqual(state('2026-12-02'), { dueState: 'soon', daysUntil: 1 });
    assert.deepEqual(state('2026-12-03'), { dueState: 'soon', daysUntil: 2 });
    assert.deepEqual(state('2026-12-04'), { dueState: 'pending', daysUntil: 3 });
  });

  test('a finished item is completed whatever its date', () => {
    assert.equal(describeDue('2020-01-01', true, today).dueState, 'completed');
    assert.equal(describeDue('2030-01-01', true, today).dueState, 'completed');
  });
});
