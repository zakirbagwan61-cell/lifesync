import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { createMemoryStore } from '../src/data/memory/memoryStore.js';
import { MAX_ACTIVITY, createActivityService } from '../src/services/activityService.js';

const ALICE = 'owner-alice';
const BOB = 'owner-bob';
const entry = (title, extra = {}) => ({
  type: 'bill',
  action: 'added',
  title,
  itemId: 'item-1',
  ...extra,
});

describe('activity service', () => {
  let store;
  let activity;
  beforeEach(() => {
    store = createMemoryStore();
    activity = createActivityService({ store, clock: () => new Date('2026-12-01T10:00:00Z') });
  });

  test('records entries and lists the newest first', async () => {
    await activity.record(ALICE, entry('first'));
    await activity.record(ALICE, entry('second', { type: 'task', action: 'completed' }));

    const list = await activity.list(ALICE);

    assert.deepEqual(
      list.map((e) => e.title),
      ['second', 'first'],
    );
    assert.deepEqual(Object.keys(list[0]).sort(), [
      'action',
      'id',
      'itemId',
      'timestamp',
      'title',
      'type',
    ]);
    assert.equal(list[0].timestamp, '2026-12-01T10:00:00.000Z');
    assert.deepEqual(
      (await activity.list(ALICE, { type: 'bill' })).map((e) => e.title),
      ['first'],
    );
  });

  test(`keeps only the latest ${MAX_ACTIVITY} for each user`, async () => {
    await activity.record(BOB, entry('bob'));
    for (let i = 1; i <= MAX_ACTIVITY + 3; i += 1) await activity.record(ALICE, entry(`n${i}`));

    const list = await activity.list(ALICE);

    assert.equal(list.length, MAX_ACTIVITY);
    assert.equal(list[0].title, `n${MAX_ACTIVITY + 3}`);
    assert.equal(list.at(-1).title, 'n4');
    assert.equal((await activity.list(BOB)).length, 1);
  });

  test('clears only the caller’s history', async () => {
    await activity.record(ALICE, entry('a'));
    await activity.record(BOB, entry('b'));

    assert.equal(await activity.clear(ALICE), 1);
    assert.equal((await activity.list(BOB)).length, 1);
  });

  test('joins an existing transaction and is undone with it', async () => {
    await assert.rejects(
      store.transaction(async (repos) => {
        await activity.record(ALICE, entry('undone'), repos);
        throw new Error('stop');
      }),
      /stop/,
    );
    assert.deepEqual(await activity.list(ALICE), []);
  });

  test('rejects unknown types, actions and empty titles', async () => {
    for (const bad of [{ type: 'car' }, { action: 'sold' }, { title: '' }]) {
      await assert.rejects(() => activity.record(ALICE, entry('x', bad)), TypeError);
    }
    assert.deepEqual(await activity.list(ALICE), []);
  });
});
