// POST /api/data/reset: erases a user's data after confirming the password.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { EVERYTHING, startDataApp } from '../test-support/dataTestApp.js';
import { COLLECTIONS } from '../src/data/collections.js';

const NOTHING = Object.fromEntries(EVERYTHING.map((name) => [name, 0]));

describe('POST /api/data/reset', () => {
  test('erases every collection and keeps the account and the login', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    await asha.import();
    const before = await asha.counts();

    const res = await asha.reset();

    assert.equal(res.status, 200, res.text);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(res.data, { deleted: before });
    assert.deepEqual(Object.keys(res.data.deleted).sort(), [...COLLECTIONS].sort());
    assert.ok(Object.values(before).every((count) => count > 0));
    assert.deepEqual(await asha.counts(), NOTHING);
    const me = await asha.as('GET', '/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.data.user.name, 'Asha');
  });

  test('succeeds on an empty account', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();

    const res = await asha.reset();

    assert.deepEqual(res.data, { deleted: NOTHING });
  });

  test('keeps the import marker, but allows sample data again', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    await asha.import();
    await asha.reset();

    const again = await asha.import();

    assert.equal(again.status, 409);
    assert.equal(again.error.code, 'DATA_ALREADY_IMPORTED');
    assert.equal((await asha.sample()).status, 201);
  });

  test('needs the right password and changes nothing without it', async (t) => {
    const { signUp, logs } = await startDataApp(t);
    const asha = await signUp();
    await asha.sample();
    const before = await asha.snapshot();

    for (const body of [{}, { password: '' }, { password: 12345678 }, { password: asha.password, userId: 'x' }]) {
      const res = await asha.reset(body);
      assert.equal(res.status, 400, JSON.stringify(Object.keys(body)));
      assert.equal(res.error.code, 'VALIDATION_ERROR');
    }
    const wrong = await asha.reset({ password: 'not-the-password' });

    assert.equal(wrong.status, 400);
    assert.equal(wrong.error.code, 'INCORRECT_PASSWORD');
    assert.ok(!wrong.text.includes('not-the-password'));
    assert.deepEqual(await asha.snapshot(), before);
    assert.deepEqual(logs, []);
  });

  test('shares the failed password limit with account deletion', async (t) => {
    const { signUp } = await startDataApp(t);
    const asha = await signUp();
    await asha.sample();
    for (let i = 0; i < 5; i += 1) {
      assert.equal((await asha.reset({ password: 'wrong-password' })).status, 400);
    }

    const limited = await asha.reset();
    const deletion = await asha.as('DELETE', '/auth/me', { password: asha.password });

    assert.equal(limited.status, 429);
    assert.equal(deletion.status, 429);
    assert.equal((await asha.counts()).bills, 5);
  });

  test('requires a login and leaves other users alone', async (t) => {
    const { call, signUp } = await startDataApp(t);
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');
    await asha.sample();
    await ben.import();
    const bens = await ben.snapshot();

    assert.equal((await call('POST', '/data/reset', { body: { password: asha.password } })).status, 401);
    // Another user's password does not confirm this account.
    assert.equal((await asha.reset({ password: ben.password })).status, 400);
    assert.equal((await asha.reset()).status, 200);

    assert.deepEqual(await ben.snapshot(), bens);
  });

  test('erases nothing if the session ends while the request runs', async (t) => {
    let endSession = false;
    const wrapStore = (store) => ({
      ...store,
      transaction: (work) =>
        store.transaction(async (repos) => {
          if (endSession) {
            const users = { ...repos.users, findById: async (id) => ({ ...(await repos.users.findById(id)), tokenVersion: 99 }) };
            return work({ ...repos, users });
          }
          return work(repos);
        }),
    });
    const { signUp } = await startDataApp(t, { wrapStore });
    const asha = await signUp();
    await asha.sample();
    const before = await asha.snapshot();
    endSession = true;

    assert.equal((await asha.reset()).status, 401);
    assert.deepEqual(await asha.snapshot(), before);
  });

  test('is all or nothing when storage fails midway', async (t) => {
    const wrapStore = (store) => ({
      ...store,
      transaction: (work) =>
        store.transaction((repos) =>
          work({
            ...repos,
            snoozes: { ...repos.snoozes, deleteMany: async () => { throw new Error('storage failed'); } },
          }),
        ),
    });
    const { signUp } = await startDataApp(t, { wrapStore });
    const asha = await signUp();
    await asha.sample();
    const before = await asha.snapshot();

    assert.equal((await asha.reset()).status, 500);
    assert.deepEqual(await asha.snapshot(), before);
  });
});
