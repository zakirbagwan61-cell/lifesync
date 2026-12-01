// Starts the real server process. No database is contacted; connection strings here are fake.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../src/server.js', import.meta.url));
const SECRET = 'fake-password-for-tests';
const FAKE_URI = `mongodb://fake_user:${SECRET}@127.0.0.1:1/lifesync`;

// Every variable is set here, so values in a local backend/.env are never used.
const environment = (overrides) => ({
  ...process.env,
  NODE_ENV: 'development',
  PORT: '5999',
  DATA_STORE: 'memory',
  CORS_ORIGINS: 'http://localhost:5173',
  MONGODB_URI: '',
  ...overrides,
});

// Opens a port chosen by the system and returns it with the server holding it.
async function occupyPort() {
  const holder = createServer().listen(0, '127.0.0.1');
  await once(holder, 'listening');
  return { holder, port: holder.address().port };
}

async function freePort() {
  const { holder, port } = await occupyPort();
  holder.close();
  await once(holder, 'close');
  return port;
}

// Starts the server, waits until it listens, and stops it when the test ends.
async function startServer(t, overrides) {
  const port = await freePort();
  const child = spawn(process.execPath, [SERVER], {
    env: environment({ PORT: String(port), ...overrides }),
  });
  t.after(() => child.kill());

  let output = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start: ${output}`)), 20_000);
    const read = (chunk) => {
      output += chunk;
      if (output.includes('API listening')) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('exit', () => reject(new Error(`Server exited: ${output}`)));
  });
  return { base: `http://127.0.0.1:${port}`, output: () => output };
}

// Runs the server in a situation where it must stop by itself.
function runToExit(overrides) {
  const options = { env: environment(overrides), timeout: 30_000 };
  return new Promise((resolve) => {
    execFile(process.execPath, [SERVER], options, (error, stdout, stderr) => {
      resolve({ exitCode: error?.code ?? 0, output: stdout + stderr });
    });
  });
}

function assertSafeFailure({ exitCode, output }, expected) {
  assert.equal(exitCode, 1);
  assert.match(output, expected);
  assert.ok(!output.includes(SECRET), 'the password must not be logged');
  assert.ok(!output.includes('API listening'), 'the server must not start');
}

describe('server startup', () => {
  test('runs without any database settings and warns that data is temporary', async (t) => {
    const server = await startServer(t);
    const res = await fetch(`${server.base}/api/health`);
    const { data } = await res.json();

    assert.equal(res.status, 200);
    assert.equal(data.storage, 'memory');
    assert.equal(data.persistent, false);
    assert.match(server.output(), /WARNING: using temporary in-memory storage/);
  });

  test('ignores a connection string in memory mode and never prints it', async (t) => {
    const server = await startServer(t, { MONGODB_URI: FAKE_URI });

    assert.equal((await fetch(`${server.base}/api/health`)).status, 200);
    assert.ok(!server.output().includes(SECRET));
  });

  test('refuses temporary storage in production', async () => {
    const result = await runToExit({ NODE_ENV: 'production' });
    assertSafeFailure(result, /DATA_STORE=memory is not allowed/);
  });

  test('refuses MongoDB mode until Phase 13, without connecting', async () => {
    const result = await runToExit({ DATA_STORE: 'mongo', MONGODB_URI: FAKE_URI });
    assertSafeFailure(result, /not available yet/);
  });

  test('stops when MongoDB mode has no connection string', async () => {
    const result = await runToExit({ DATA_STORE: 'mongo' });
    assertSafeFailure(result, /MONGODB_URI is not set/);
  });

  test('stops with a clear message when the port is already in use', async (t) => {
    const { holder, port } = await occupyPort();
    t.after(() => holder.close());

    const result = await runToExit({ PORT: String(port) });

    assertSafeFailure(result, /Could not start the server: EADDRINUSE/);
  });
});
