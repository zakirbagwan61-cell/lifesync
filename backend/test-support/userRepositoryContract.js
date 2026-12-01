// Behaviour every users repository must have. The MongoDB one must pass these too (Phase 13).
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { DuplicateError } from '../src/data/errors.js';

const account = (email, extra = {}) => ({ name: 'Asha', email, tokenVersion: 0, ...extra });

export function describeUserStoreContract(name, makeStore) {
  describe(`${name}: users`, () => {
    let store;
    let users;
    beforeEach(async () => {
      store = await makeStore();
      users = store.repos.users;
    });

    test('creates a user that can be found by id and email', async () => {
      const user = await users.create(account('a@example.test'));

      assert.equal(typeof user.id, 'string');
      assert.ok(!Number.isNaN(Date.parse(user.createdAt)));
      assert.deepEqual(await users.findById(user.id), user);
      assert.deepEqual(await users.findByEmail('a@example.test'), user);
    });

    test('returns null for unknown users', async () => {
      assert.equal(await users.findById('nobody'), null);
      assert.equal(await users.findById(undefined), null);
      assert.equal(await users.findByEmail('nobody@example.test'), null);
      assert.equal(await users.findByEmail(undefined), null);
      assert.equal(await users.update('nobody', { name: 'x' }), null);
      assert.equal(await users.delete('nobody'), null);
    });

    test('keeps email addresses unique, even for simultaneous requests', async () => {
      const results = await Promise.allSettled([
        users.create(account('same@example.test')),
        users.create(account('same@example.test')),
      ]);

      assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
      assert.ok(results.find((r) => r.status === 'rejected').reason instanceof DuplicateError);
    });

    test('does not let an update take another user’s email', async () => {
      await users.create(account('first@example.test'));
      const second = await users.create(account('second@example.test'));

      await assert.rejects(
        () => users.update(second.id, { email: 'first@example.test' }),
        DuplicateError,
      );
      // Keeping your own email is fine.
      assert.ok(await users.update(second.id, { email: 'second@example.test' }));
    });

    test('requires an email', async () => {
      for (const data of [{ name: 'x' }, account('')]) {
        await assert.rejects(() => users.create(data), /needs an email/);
      }
    });

    test('ignores protected fields and rejects special names', async () => {
      const created = await users.create(account('a@example.test', { id: 'mine' }));
      const updated = await users.update(created.id, { id: 'other', createdAt: '1999' });

      assert.notEqual(created.id, 'mine');
      assert.equal(updated.id, created.id);
      assert.equal(updated.createdAt, created.createdAt);
      await assert.rejects(() => users.update(created.id, { $set: 1 }), /not allowed/);
    });

    test('returns copies', async () => {
      const created = await users.create(account('a@example.test'));
      created.name = 'Changed';

      assert.equal((await users.findById(created.id)).name, 'Asha');
    });

    test('updates only when the expected values still match', async () => {
      const { id } = await users.create(account('a@example.test'));
      const bump = () => users.update(id, { tokenVersion: 1 }, { expect: { tokenVersion: 0 } });

      assert.equal((await Promise.all([bump(), bump()])).filter(Boolean).length, 1);
    });

    test('frees the email after deletion', async () => {
      const { id } = await users.create(account('a@example.test'));

      assert.equal((await users.delete(id)).id, id);
      assert.ok(await users.create(account('a@example.test')));
    });

    test('takes part in transactions', async () => {
      const kept = await users.create(account('kept@example.test'));

      await assert.rejects(
        store.transaction(async (repos) => {
          await repos.users.delete(kept.id);
          await repos.users.create(account('undone@example.test'));
          throw new Error('stop');
        }),
        /stop/,
      );

      assert.deepEqual(await users.findById(kept.id), kept);
      assert.equal(await users.findByEmail('undone@example.test'), null);
    });
  });
}
