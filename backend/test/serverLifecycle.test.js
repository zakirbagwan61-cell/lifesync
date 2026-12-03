// Time limits and shutdown of the HTTP server, tested inside this process: Windows cannot deliver
// a shutdown signal to a child process.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Agent, createServer, get } from 'node:http';
import { describe, test } from 'node:test';
import {
  HEADERS_TIMEOUT_MS,
  REQUEST_TIMEOUT_MS,
  SHUTDOWN_GRACE_MS,
  SHUTDOWN_TIMEOUT_MS,
  applyServerTimeouts,
  closeServer,
  shutDown,
} from '../src/utils/serverLifecycle.js';

// A server whose answers are sent only when the test says so.
async function startHeldServer(t) {
  const held = [];
  const server = createServer((_req, res) => {
    held.push(res);
    server.emit('held');
  });
  server.keepAliveTimeout = 60_000; // so that only closeServer can end an idle connection
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const agent = new Agent({ keepAlive: true });
  t.after(() => {
    agent.destroy();
    server.closeAllConnections();
    server.close();
  });

  const send = () =>
    new Promise((resolve, reject) => {
      get({ port: server.address().port, host: '127.0.0.1', agent }, (res) => {
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => resolve(text));
      }).on('error', reject);
    });

  async function request() {
    const arrived = once(server, 'held');
    const answer = send();
    await arrived;
    return { answer, response: held.at(-1) };
  }

  return { server, request };
}

describe('server time limits', () => {
  test('limit how long a request and its headers may take', () => {
    const server = createServer();
    applyServerTimeouts(server);

    assert.equal(server.requestTimeout, REQUEST_TIMEOUT_MS);
    assert.equal(server.headersTimeout, HEADERS_TIMEOUT_MS);
    assert.ok(HEADERS_TIMEOUT_MS < REQUEST_TIMEOUT_MS);
    assert.ok(SHUTDOWN_GRACE_MS < SHUTDOWN_TIMEOUT_MS);
  });
});

describe('shutdown', () => {
  test('answers the request in progress before closing the store', async (t) => {
    const { server, request } = await startHeldServer(t);
    const { answer, response } = await request();
    const events = [];
    response.on('finish', () => events.push('answered'));

    const done = shutDown({
      server,
      store: { close: async () => events.push('store closed') },
      graceMs: 20_000,
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(events, [], 'nothing may close while the request is unanswered');

    const started = Date.now();
    response.end('finished');
    assert.equal(await answer, 'finished');
    await done;

    assert.deepEqual(events, ['answered', 'store closed']);
    assert.equal(server.listening, false);
    assert.ok(Date.now() - started < 5_000, 'the kept-alive connection must not delay shutdown');
  });

  test('cuts a request that is still unanswered after the grace period', async (t) => {
    const { server, request } = await startHeldServer(t);
    const { answer } = await request();
    const cut = assert.rejects(answer);

    await closeServer(server, { graceMs: 100 });

    await cut;
    assert.equal(server.listening, false);
  });

  test('accepts a server that is not listening and reports a store that will not close', async () => {
    const server = createServer();
    await closeServer(server);
    await assert.rejects(
      shutDown({
        server,
        store: {
          close: async () => {
            throw new Error('stuck');
          },
        },
      }),
      /stuck/,
    );
  });
});
