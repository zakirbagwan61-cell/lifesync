// Behaviour every data store must have. test/memoryStore.test.js runs it now;
// the MongoDB store must pass the same tests in Phase 13.
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const ALICE = 'owner-alice';
const BOB = 'owner-bob';

// `makeStore` returns a new, empty store (or a promise of one).
export function describeStoreContract(name, makeStore) {
  describe(`${name}: repositories`, () => {
    let store;
    let bills;
    beforeEach(async () => {
      store = await makeStore();
      bills = store.repos.bills;
    });

    test('creates a record with its own id, owner and timestamps', async () => {
      const record = await bills.create(ALICE, { title: 'Rent', amount: 5 });

      assert.equal(typeof record.id, 'string');
      assert.equal(record.userId, ALICE);
      assert.equal(record.title, 'Rent');
      assert.ok(!Number.isNaN(Date.parse(record.createdAt)));
      assert.equal(record.updatedAt, record.createdAt);
      assert.deepEqual(await bills.findById(ALICE, record.id), record);
    });

    test('ignores protected fields supplied by a caller', async () => {
      const forged = { id: 'mine', userId: BOB, createdAt: '1999', updatedAt: '1999' };
      const created = await bills.create(ALICE, { ...forged, title: 'A' });
      const updated = await bills.update(ALICE, created.id, { ...forged, title: 'B' });

      for (const record of [created, updated]) {
        assert.notEqual(record.id, 'mine');
        assert.equal(record.userId, ALICE);
        assert.notEqual(record.createdAt, '1999');
        assert.notEqual(record.updatedAt, '1999');
      }
      assert.equal(updated.title, 'B');
    });

    test('never lets one owner reach another owner’s records', async () => {
      const { id } = await bills.create(ALICE, { title: 'Private' });

      assert.equal(await bills.findById(BOB, id), null);
      assert.equal(await bills.update(BOB, id, { title: 'Changed' }), null);
      assert.equal(await bills.delete(BOB, id), null);
      assert.equal(await bills.deleteMany(BOB), 0);
      assert.equal(await bills.count(BOB), 0);
      assert.deepEqual(await bills.list(BOB), []);
      assert.equal((await bills.findById(ALICE, id)).title, 'Private');
    });

    test('requires an owner on every method', async () => {
      for (const call of [
        () => bills.create('', {}),
        () => bills.findById(undefined, 'x'),
        () => bills.list(),
        () => bills.count(null),
        () => bills.update(undefined, 'x', {}),
        () => bills.delete('', 'x'),
        () => bills.deleteMany(),
      ]) {
        await assert.rejects(call, /owner ID is required/);
      }
    });

    test('lists in creation order, with simple filters', async () => {
      for (const title of ['one', 'two', 'three']) {
        await bills.create(ALICE, { title, paid: title === 'two' });
      }
      const titles = async (where) => (await bills.list(ALICE, where)).map((r) => r.title);

      assert.deepEqual(await titles(), ['one', 'two', 'three']);
      assert.deepEqual(await titles({ paid: false }), ['one', 'three']);
      assert.equal(await bills.count(ALICE, { paid: true }), 1);
    });

    test('keeps creation order after an update', async () => {
      const first = await bills.create(ALICE, { title: 'one' });
      await bills.create(ALICE, { title: 'two' });
      await bills.update(ALICE, first.id, { title: 'changed' });

      assert.deepEqual(
        (await bills.list(ALICE)).map((r) => r.title),
        ['changed', 'two'],
      );
    });

    test('rejects operators and special field names', async () => {
      await assert.rejects(() => bills.list(ALICE, { title: { $ne: null } }), /Filter value/);
      await assert.rejects(() => bills.list(ALICE, { $where: 'true' }), /not allowed/);
      await assert.rejects(() => bills.create(ALICE, { $set: 1 }), /not allowed/);
      await assert.rejects(() => bills.create(ALICE, { 'a.b': 1 }), /not allowed/);
      await assert.rejects(() => bills.create(ALICE, ['x']), /plain object/);
    });

    test('is not affected by later changes to objects passed in or returned', async () => {
      const input = { tags: ['a'] };
      const created = await bills.create(ALICE, input);
      input.tags.push('b');
      created.tags.push('c');
      (await bills.list(ALICE))[0].tags.push('d');

      assert.deepEqual((await bills.findById(ALICE, created.id)).tags, ['a']);
    });

    test('updates only when the expected values still match', async () => {
      const { id } = await bills.create(ALICE, { status: 'pending' });
      const pay = () =>
        bills.update(ALICE, id, { status: 'paid' }, { expect: { status: 'pending' } });

      const results = await Promise.all([pay(), pay()]);

      assert.equal(results.filter(Boolean).length, 1);
      assert.equal((await bills.findById(ALICE, id)).status, 'paid');
    });

    test('deletes one or many', async () => {
      const first = await bills.create(ALICE, { group: 'a' });
      await bills.create(ALICE, { group: 'b' });
      await bills.create(ALICE, { group: 'b' });

      assert.equal((await bills.delete(ALICE, first.id)).id, first.id);
      assert.equal(await bills.delete(ALICE, first.id), null);
      assert.equal(await bills.deleteMany(ALICE, { group: 'b' }), 2);
      assert.equal(await bills.count(ALICE), 0);
    });

    test('keeps collections separate', async () => {
      await bills.create(ALICE, { title: 'A bill' });
      assert.equal(await store.repos.tasks.count(ALICE), 0);
    });
  });

  describe(`${name}: transactions`, () => {
    let store;
    beforeEach(async () => {
      store = await makeStore();
    });

    test('saves every change and returns the result', async () => {
      const result = await store.transaction(async (repos) => {
        await repos.bills.create(ALICE, {});
        await repos.activity.create(ALICE, {});
        return 'done';
      });

      assert.equal(result, 'done');
      assert.equal(await store.repos.bills.count(ALICE), 1);
      assert.equal(await store.repos.activity.count(ALICE), 1);
    });

    test('undoes every change when the work fails', async () => {
      const kept = await store.repos.bills.create(ALICE, { title: 'before' });

      await assert.rejects(
        store.transaction(async (repos) => {
          await repos.bills.update(ALICE, kept.id, { title: 'after' });
          await repos.bills.create(ALICE, { title: 'extra' });
          await repos.activity.create(ALICE, {});
          throw new Error('stop');
        }),
        /stop/,
      );

      assert.deepEqual(await store.repos.bills.list(ALICE), [kept]);
      assert.equal(await store.repos.activity.count(ALICE), 0);
      // The store still works afterwards.
      await store.repos.bills.create(ALICE, {});
      assert.equal(await store.repos.bills.count(ALICE), 2);
    });

    test('lets only one of two simultaneous payments create next month’s bill', async () => {
      const { id } = await store.repos.bills.create(ALICE, { status: 'pending' });
      const pay = () =>
        store.transaction(async (repos) => {
          const bill = await repos.bills.findById(ALICE, id);
          if (bill.status === 'paid') return false;
          await repos.bills.update(ALICE, id, { status: 'paid' });
          await repos.bills.create(ALICE, { status: 'pending' });
          return true;
        });

      assert.deepEqual((await Promise.all([pay(), pay()])).sort(), [false, true]);
      assert.equal(await store.repos.bills.count(ALICE), 2);
    });

    test('keeps writes made while a failing transaction is running', async () => {
      const failing = store.transaction(async (repos) => {
        await repos.bills.create(ALICE, { title: 'undone' });
        await new Promise((resolve) => setTimeout(resolve, 10));
        throw new Error('stop');
      });
      const outside = store.repos.bills.create(ALICE, { title: 'kept' });

      await assert.rejects(failing, /stop/);
      await outside;
      assert.deepEqual(
        (await store.repos.bills.list(ALICE)).map((r) => r.title),
        ['kept'],
      );
    });

    test('fails clearly instead of hanging when misused', async () => {
      await assert.rejects(
        store.transaction(() => store.repos.bills.list(ALICE)),
        /only the repositories passed to it/,
      );
      await assert.rejects(
        store.transaction(() => store.transaction(async () => {})),
        /only the repositories passed to it/,
      );

      let leaked;
      await store.transaction(async (repos) => {
        leaked = repos;
      });
      await assert.rejects(() => leaked.bills.create(ALICE, {}), /already finished/);
    });
  });
}
