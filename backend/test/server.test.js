// Starts the real server process. No database is contacted; connection strings here are fake.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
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
  JWT_SECRET: '',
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

  test('supports a full sign-up, sign-in and sign-out without logging secrets', async (t) => {
    const server = await startServer(t);
    const password = randomBytes(18).toString('base64url');
    const call = async (method, path, body, token) => {
      const res = await fetch(`${server.base}/api/auth${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body && JSON.stringify(body),
      });
      return { status: res.status, ...(await res.json()) };
    };
    const email = 'startup@example.test';

    const registered = await call('POST', '/register', { name: 'Test', email, password });
    const loggedIn = await call('POST', '/login', { email, password });
    const { token } = loggedIn.data;

    assert.equal(registered.status, 201);
    assert.equal((await call('GET', '/me', undefined, token)).data.user.email, email);
    assert.equal((await call('POST', '/logout', undefined, token)).status, 200);
    assert.equal((await call('GET', '/me', undefined, token)).status, 401);
    assert.match(server.output(), /JWT_SECRET is not set: using a temporary one/);
    for (const secret of [password, token, registered.data.token]) {
      assert.ok(!server.output().includes(secret));
    }
  });

  test('writes one JSON line per event, including the request log', async (t) => {
    const server = await startServer(t);

    await fetch(`${server.base}/api/bills/private-record-id?q=private-query`);
    for (let i = 0; i < 200 && !server.output().includes('"event":"request"'); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    const lines = server.output().trim().split('\n').map((line) => JSON.parse(line));
    const request = lines.find((line) => line.event === 'request');
    assert.equal(request.route, '/api/bills/:id');
    assert.equal(request.status, 401);
    assert.ok(lines.some((line) => line.event === 'token_rejected'));
    assert.ok(!server.output().includes('private-'));
  });

  for (const [event, failure] of [
    ['uncaught_exception', 'throw new TypeError("CRASH-SECRET")'],
    ['unhandled_rejection', 'Promise.reject(new TypeError("CRASH-SECRET"))'],
  ]) {
    test(`stops on an ${event.replace('_', ' ')} without logging its message`, async () => {
      // Loaded before the server: it waits for the server's handlers, then fails.
      const preload = `const wait = setInterval(() => {
        if (!process.listenerCount("uncaughtException")) return;
        clearInterval(wait);
        setTimeout(() => { ${failure}; }, 50);
      }, 5);`;
      const args = ['--import', `data:text/javascript,${encodeURIComponent(preload)}`, SERVER];
      const port = await freePort();

      const result = await new Promise((resolve) => {
        const options = { env: environment({ PORT: String(port) }), timeout: 30_000 };
        execFile(process.execPath, args, options, (error, stdout, stderr) => {
          resolve({ exitCode: error?.code ?? 0, output: stdout + stderr });
        });
      });

      assert.equal(result.exitCode, 1);
      assert.ok(!result.output.includes('CRASH-SECRET'), result.output);
      const line = result.output.split('\n').find((text) => text.includes(`"event":"${event}"`));
      assert.equal(JSON.parse(line).errorName, 'TypeError');
    });
  }

  test('stops on a short JWT_SECRET without printing it', async () => {
    const result = await runToExit({ JWT_SECRET: SECRET });
    assertSafeFailure(result, /JWT_SECRET must be at least 32 characters/);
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
