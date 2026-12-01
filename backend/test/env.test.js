// Environment variable checks. All connection strings here are fake.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import dotenv from 'dotenv';
import { ConfigError, loadConfig } from '../src/config/env.js';

const URI = 'mongodb+srv://fake_user:fake-password@cluster.example.net/lifesync?retryWrites=true';
const MONGO = { DATA_STORE: 'mongo', MONGODB_URI: URI };

// Expects a ConfigError that mentions the variable but not the bad value.
function assertRejected(env, variable) {
  assert.throws(
    () => loadConfig(env),
    (error) => {
      assert.ok(error instanceof ConfigError);
      assert.ok(error.message.includes(variable));
      assert.ok(!error.message.includes('fake-password'));
      return true;
    },
  );
}

describe('loadConfig', () => {
  test('works with no variables at all, using temporary storage', () => {
    assert.deepEqual(loadConfig({}), {
      nodeEnv: 'development',
      port: 5000,
      dataStore: 'memory',
      mongoUri: null,
      corsOrigins: ['http://localhost:5173'],
      jwtSecret: null,
    });
  });

  test('reads every variable and trims spaces', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      PORT: ' 8080 ',
      DATA_STORE: ' mongo ',
      MONGODB_URI: ` ${URI} `,
      CORS_ORIGINS: 'http://localhost:5173/, https://app.example.com',
      JWT_SECRET: ` ${'s'.repeat(32)} `,
    });

    assert.equal(config.jwtSecret, 's'.repeat(32));
    assert.equal(config.nodeEnv, 'production');
    assert.equal(config.port, 8080);
    assert.equal(config.dataStore, 'mongo');
    assert.equal(config.mongoUri, URI);
    assert.deepEqual(config.corsOrigins, ['http://localhost:5173', 'https://app.example.com']);
  });

  test('does not read the connection string in memory mode', () => {
    for (const value of [URI, 'nonsense']) {
      assert.equal(loadConfig({ MONGODB_URI: value }).mongoUri, null);
    }
  });

  test('refuses temporary storage in production', () => {
    assertRejected({ NODE_ENV: 'production' }, 'DATA_STORE');
    assertRejected({ NODE_ENV: 'production', DATA_STORE: 'memory' }, 'DATA_STORE');
  });

  test('rejects an unknown DATA_STORE', () => {
    assertRejected({ DATA_STORE: 'files' }, 'DATA_STORE');
  });

  test('accepts a local, non-SRV address', () => {
    const uri = 'mongodb://127.0.0.1:27017/lifesync';
    assert.equal(loadConfig({ ...MONGO, MONGODB_URI: uri }).mongoUri, uri);
  });

  test('requires MONGODB_URI in MongoDB mode', () => {
    for (const value of [undefined, '', '   ']) {
      assertRejected({ ...MONGO, MONGODB_URI: value }, 'MONGODB_URI');
    }
  });

  test('rejects a badly formed MONGODB_URI without printing it', () => {
    const bad = [
      'https://fake_user:fake-password@cluster.example.net/lifesync',
      'mongodb+srv://fake_user:<db_password>@cluster.example.net/lifesync',
      'mongodb+srv://fake_user:fake-password@cluster.example.net',
      'mongodb+srv://fake_user:fake-password@cluster.example.net/?retryWrites=true',
      'mongodb+srv://fake_user:fake-password/unencoded@cluster.example.net/?w=majority',
    ];
    for (const value of bad) assertRejected({ ...MONGO, MONGODB_URI: value }, 'MONGODB_URI');
  });

  test('requires JWT_SECRET in production', () => {
    assertRejected({ ...MONGO, NODE_ENV: 'production' }, 'JWT_SECRET');
    assertRejected({ ...MONGO, NODE_ENV: 'production', JWT_SECRET: '  ' }, 'JWT_SECRET');
  });

  test('rejects a short JWT_SECRET without printing it', () => {
    assertRejected({ JWT_SECRET: 'fake-password' }, 'JWT_SECRET');
    assertRejected({ JWT_SECRET: 's'.repeat(31) }, 'JWT_SECRET');
  });

  test('rejects a bad PORT', () => {
    for (const value of ['abc', '0', '70000', '50.5', '-1']) {
      assertRejected({ PORT: value }, 'PORT');
    }
  });

  test('rejects an unknown NODE_ENV', () => {
    assertRejected({ NODE_ENV: 'prod' }, 'NODE_ENV');
  });

  test('rejects wildcards, paths and non-web origins', () => {
    const bad = ['*', 'http://*.example.com', 'http://localhost:5173/app', 'localhost:5173'];
    for (const value of bad) assertRejected({ CORS_ORIGINS: value }, 'CORS_ORIGINS');
  });
});

describe('.env.example', () => {
  const example = dotenv.parse(readFileSync(new URL('../.env.example', import.meta.url)));

  test('lists exactly the variables the server reads', () => {
    assert.deepEqual(Object.keys(example).sort(), [
      'CORS_ORIGINS',
      'DATA_STORE',
      'JWT_SECRET',
      'MONGODB_URI',
      'NODE_ENV',
      'PORT',
    ]);
  });

  test('works as it is, with temporary storage and no stored secret', () => {
    assert.equal(example.JWT_SECRET, '');
    assert.equal(loadConfig(example).dataStore, 'memory');
  });

  test('holds only placeholders, which MongoDB mode refuses to use', () => {
    assert.match(example.MONGODB_URI, /<db_username>:<db_password>@<cluster_host>/);
    assert.throws(() => loadConfig({ ...example, DATA_STORE: 'mongo' }), /placeholder/);
  });
});
