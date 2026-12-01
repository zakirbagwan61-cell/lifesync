import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { DEFAULT_HASH_ROUNDS, createPasswordHasher } from '../src/utils/passwords.js';

const passwords = createPasswordHasher({ rounds: 4 });

describe('password hashing', () => {
  test('stores a salted bcrypt hash, never the password', async () => {
    const first = await passwords.hash('correct horse battery');
    const second = await passwords.hash('correct horse battery');

    assert.match(first, /^\$2[aby]\$04\$/);
    assert.notEqual(first, second);
    assert.ok(!first.includes('correct horse'));
  });

  test('accepts the right password only', async () => {
    const hash = await passwords.hash('correct horse battery');

    assert.equal(await passwords.verify('correct horse battery', hash), true);
    for (const wrong of ['Correct horse battery', 'correct horse battery ', '']) {
      assert.equal(await passwords.verify(wrong, hash), false);
    }
  });

  test('refuses to cut off passwords longer than 72 bytes', async () => {
    const limit = 'é'.repeat(36); // 72 bytes
    const hash = await passwords.hash(limit);

    assert.equal(await passwords.verify(limit, hash), true);
    // bcrypt alone would accept this, because it only reads the first 72 bytes.
    assert.equal(await passwords.verify(`${limit}extra`, hash), false);
    await assert.rejects(() => passwords.hash(`${limit}x`), RangeError);
  });

  test('does a real comparison for unknown users and always fails', async (t) => {
    const compare = t.mock.method(bcrypt, 'compare');

    assert.equal(await passwords.verifyUnknown('anything at all'), false);
    assert.equal(compare.mock.callCount(), 1);
    assert.match(compare.mock.calls[0].arguments[1], /^\$2[aby]\$04\$/);
  });

  test(`uses cost ${DEFAULT_HASH_ROUNDS} by default`, async () => {
    const hash = await createPasswordHasher().hash('correct horse battery');
    assert.equal(bcrypt.getRounds(hash), DEFAULT_HASH_ROUNDS);
    assert.equal(DEFAULT_HASH_ROUNDS, 12);
  });
});
