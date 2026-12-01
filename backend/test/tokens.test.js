import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, test } from 'node:test';
import jwt from 'jsonwebtoken';
import {
  TOKEN_AUDIENCE,
  TOKEN_ISSUER,
  TOKEN_LIFETIME_SECONDS,
  createTokenService,
} from '../src/utils/tokens.js';

const secret = randomBytes(32).toString('hex');
const START = Date.parse('2026-12-01T10:00:00Z');
const user = { id: 'user-1', tokenVersion: 3 };

function service() {
  const time = { now: START };
  return { time, tokens: createTokenService({ secret, clock: () => new Date(time.now) }) };
}

// A token signed by hand, so single details can be wrong.
const forge = (claims = {}, options = {}, key = secret) =>
  jwt.sign({ sub: 'user-1', ver: 3, iat: START / 1000, exp: START / 1000 + 60, ...claims }, key, {
    algorithm: 'HS256',
    issuer: TOKEN_ISSUER,
    audience: TOKEN_AUDIENCE,
    ...options,
  });

describe('login tokens', () => {
  test('carry only the user id and session version, for one day', () => {
    const { tokens } = service();
    const { token, expiresAt } = tokens.issue({ ...user, email: 'a@example.test' });

    assert.deepEqual(tokens.read(token), { userId: 'user-1', version: 3 });
    assert.equal(expiresAt, '2026-12-02T10:00:00.000Z');
    assert.deepEqual(Object.keys(jwt.decode(token)).sort(), [
      'aud',
      'exp',
      'iat',
      'iss',
      'sub',
      'ver',
    ]);
  });

  test('stop working after one day', () => {
    const { tokens, time } = service();
    const { token } = tokens.issue(user);

    time.now = START + (TOKEN_LIFETIME_SECONDS - 1) * 1000;
    assert.ok(tokens.read(token));
    time.now = START + TOKEN_LIFETIME_SECONDS * 1000;
    assert.equal(tokens.read(token), null);
  });

  test('are refused when altered', () => {
    const { tokens } = service();
    const [header, , signature] = tokens.issue(user).token.split('.');
    const payload = Buffer.from(JSON.stringify({ sub: 'someone-else', ver: 3 })).toString(
      'base64url',
    );

    assert.equal(tokens.read(`${header}.${payload}.${signature}`), null);
  });

  test('are refused when unsigned or signed another way', () => {
    const { tokens } = service();
    const unsigned = forge({}, { algorithm: 'none' }, null);

    assert.ok(tokens.read(forge()), 'the control token must be valid');
    assert.equal(tokens.read(unsigned), null);
    assert.equal(tokens.read(forge({}, { algorithm: 'HS512' })), null);
  });

  test('are refused with the wrong secret, issuer or audience', () => {
    const { tokens } = service();

    assert.equal(tokens.read(forge({}, {}, randomBytes(32).toString('hex'))), null);
    assert.equal(tokens.read(forge({}, { issuer: 'other' })), null);
    assert.equal(tokens.read(forge({}, { audience: 'other' })), null);
  });

  test('are refused when a required claim is missing or wrong', () => {
    const { tokens } = service();

    for (const claims of [{ sub: undefined }, { ver: undefined }, { ver: '3' }]) {
      assert.equal(tokens.read(forge(claims)), null);
    }
    const endless = jwt.sign({ sub: 'user-1', ver: 3 }, secret, {
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    });
    assert.equal(tokens.read(endless), null);
  });

  test('treat nonsense as invalid', () => {
    const { tokens } = service();
    for (const bad of ['', 'abc', 'a.b.c', undefined, null]) assert.equal(tokens.read(bad), null);
  });

  test('need a long secret', () => {
    for (const bad of [undefined, '', 'short']) {
      assert.throws(() => createTokenService({ secret: bad }), /token secret/);
    }
  });
});
