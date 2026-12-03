// Entry point: load settings, open the data store, then start listening.
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config/env.js';
import { createStore } from './data/createStore.js';
import { redact } from './utils/redact.js';
import { SHUTDOWN_TIMEOUT_MS, applyServerTimeouts, shutDown } from './utils/serverLifecycle.js';

const HOST = '127.0.0.1'; // reachable from this computer only

function fail(message) {
  console.error(redact(message));
  process.exit(1);
}

function handleShutdown(server, store) {
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    console.log('Shutting down');
    // Do not hang forever if something refuses to close.
    setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
    try {
      await shutDown({ server, store });
      process.exit(0);
    } catch (error) {
      fail(`Could not shut down cleanly: ${error.name}`);
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

function start() {
  // backend/.env, wherever the command is run from. Existing environment variables win.
  dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });

  let config;
  let store;
  try {
    config = loadConfig();
    store = createStore(config);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    fail(`Configuration error: ${error.message}`);
  }

  if (!store.persistent) {
    console.warn(
      'WARNING: using temporary in-memory storage. All data is lost when the server restarts.',
    );
  }

  if (!config.jwtSecret) {
    console.warn(
      'JWT_SECRET is not set: using a temporary one. Everyone is signed out when the server restarts.',
    );
  }

  const app = createApp({
    store,
    jwtSecret: config.jwtSecret ?? randomBytes(48).toString('base64url'),
    corsOrigins: config.corsOrigins,
    showStack: config.nodeEnv === 'development',
    production: config.nodeEnv === 'production',
  });
  const server = app.listen(config.port, HOST, (error) => {
    if (error) fail(`Could not start the server: ${error.code ?? error.name}`);
    console.log(`API listening on http://${HOST}:${config.port}`);
  });
  applyServerTimeouts(server);
  handleShutdown(server, store);
}

// Last-resort handlers so an unexpected crash cannot print a connection string.
process.on('uncaughtException', (error) => fail(`Unexpected error: ${error?.name}: ${error?.message}`));
process.on('unhandledRejection', (error) => fail(`Unhandled rejection: ${error?.name}: ${error?.message}`));

start();
