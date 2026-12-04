// Entry point: load settings, open the data store, then start listening.
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config/env.js';
import { createStore } from './data/createStore.js';
import { createEventLog, describeError } from './utils/logger.js';
import { SHUTDOWN_TIMEOUT_MS, applyServerTimeouts, shutDown } from './utils/serverLifecycle.js';

const HOST = '127.0.0.1'; // reachable from this computer only

const consoleFor = { error: console.error, warn: console.warn, info: console.log };
const log = createEventLog({ write: (line, level) => consoleFor[level](line) });

// `detail` is always wording written in this file or in the configuration checks.
function fail(event, detail) {
  log('error', event, { detail });
  process.exit(1);
}

// An exception nobody handled: only its kind and its position in the code are logged.
function crash(event, error) {
  log('error', event, describeError(error, { stack: true }));
  process.exit(1);
}

function handleShutdown(server, store) {
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    log('info', 'shutting_down', { detail: 'Shutting down' });
    // Do not hang forever if something refuses to close.
    setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
    try {
      await shutDown({ server, store });
      process.exit(0);
    } catch (error) {
      const { errorName } = describeError(error);
      fail('shutdown_failed', `Could not shut down cleanly: ${errorName}`);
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
    // The configuration checks name the variable at fault and never include its value.
    fail('configuration_error', `Configuration error: ${error.message}`);
  }

  if (!store.persistent) {
    log('warn', 'temporary_storage', {
      detail: 'WARNING: using temporary in-memory storage. All data is lost when the server restarts.',
    });
  }

  if (!config.jwtSecret) {
    log('warn', 'temporary_jwt_secret', {
      detail:
        'JWT_SECRET is not set: using a temporary one. Everyone is signed out when the server restarts.',
    });
  }

  const app = createApp({
    store,
    jwtSecret: config.jwtSecret ?? randomBytes(48).toString('base64url'),
    corsOrigins: config.corsOrigins,
    showStack: config.nodeEnv === 'development',
    production: config.nodeEnv === 'production',
    eventSink: (line) => console.log(line),
  });
  const server = app.listen(config.port, HOST, (error) => {
    if (error) fail('start_failed', `Could not start the server: ${error.code ?? error.name}`);
    log('info', 'listening', { detail: `API listening on http://${HOST}:${config.port}` });
  });
  applyServerTimeouts(server);
  handleShutdown(server, store);
}

// Last-resort handlers, so that Node does not print the exception itself.
process.on('uncaughtException', (error) => crash('uncaught_exception', error));
process.on('unhandledRejection', (error) => crash('unhandled_rejection', error));

start();
