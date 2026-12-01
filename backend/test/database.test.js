// Database helpers and log redaction, using fake connections.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, test } from 'node:test';
import { describeConnectionError, isDatabaseReady, watchDatabase } from '../src/config/db.js';
import { redact } from '../src/utils/redact.js';

const fakeConnection = (command, readyState = 1) => ({
  readyState,
  db: { admin: () => ({ command }) },
});

describe('isDatabaseReady', () => {
  test('is true when the ping succeeds', async () => {
    const connection = fakeConnection(async () => ({ ok: 1 }));
    assert.equal(await isDatabaseReady({ connection }), true);
  });

  test('is false when not connected, without pinging', async () => {
    const connection = fakeConnection(() => assert.fail('should not ping'), 0);
    assert.equal(await isDatabaseReady({ connection }), false);
  });

  test('is false when the ping fails', async () => {
    const connection = fakeConnection(async () => {
      throw new Error('no');
    });
    assert.equal(await isDatabaseReady({ connection }), false);
  });

  test('is false when the ping takes too long', async () => {
    const connection = fakeConnection(() => new Promise(() => {}));
    assert.equal(await isDatabaseReady({ connection, timeoutMs: 20 }), false);
  });
});

describe('watchDatabase', () => {
  test('logs connection changes without error messages', () => {
    const connection = new EventEmitter();
    const lines = [];
    const log = (line) => lines.push(line);
    watchDatabase(connection, { log, warn: log, error: log });

    connection.emit('disconnected');
    connection.emit('reconnected');
    connection.emit('error', new Error('fake-secret'));

    assert.deepEqual(lines, ['MongoDB disconnected', 'MongoDB reconnected', 'MongoDB error: Error']);
  });
});

describe('describeConnectionError', () => {
  test('gives a hint and never repeats the error message', () => {
    const cases = [
      [{ name: 'MongoParseError' }, /format/],
      [{ name: 'MongoServerError', code: 8000 }, /Authentication failed/],
      [{ name: 'Error', code: 'ENOTFOUND' }, /could not be reached/],
      [{ name: 'MongooseServerSelectionError' }, /IP Access List/],
      [{ name: 'SomethingElse' }, /Check MONGODB_URI/],
    ];
    for (const [error, hint] of cases) {
      const text = describeConnectionError({ ...error, message: 'fake-secret' });
      assert.match(text, hint);
      assert.ok(!text.includes('fake-secret'));
    }
  });
});

describe('redact', () => {
  test('hides connection strings, even with spaces or quotes in the password', () => {
    for (const uri of [
      'mongodb://user:fake-secret@localhost:27017/lifesync',
      'mongodb+srv://user:pa "fake-secret"@cluster.example.net/lifesync?w=majority',
    ]) {
      const text = redact(`Failed: ${uri}\nnext line`);
      assert.ok(!text.includes('fake-secret'));
      assert.ok(text.includes('[redacted]'));
      assert.ok(text.endsWith('\nnext line'));
    }
  });

  test('hides credentials in other URLs and leaves normal text alone', () => {
    assert.equal(redact('see https://me:pw@host/x'), 'see https://[redacted]@host/x');
    assert.equal(redact('GET http://localhost:5000/api'), 'GET http://localhost:5000/api');
  });
});
