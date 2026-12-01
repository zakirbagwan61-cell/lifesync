// Reads and checks the environment variables the server needs.
// Error messages name the variable but never print its value, because it may be a secret.
import { MIN_SECRET_LENGTH } from '../utils/tokens.js';

const NODE_ENVS = ['development', 'production', 'test'];
const DATA_STORES = ['memory', 'mongo']; // memory is temporary: a restart erases it
const DEFAULT_PORT = '5000';
const DEFAULT_CORS_ORIGINS = 'http://localhost:5173'; // the Vite dev server

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

function readNodeEnv(value) {
  const nodeEnv = value?.trim() || 'development';
  if (!NODE_ENVS.includes(nodeEnv)) {
    throw new ConfigError(`NODE_ENV must be one of: ${NODE_ENVS.join(', ')}.`);
  }
  return nodeEnv;
}

function readDataStore(value, nodeEnv) {
  const dataStore = value?.trim() || 'memory';
  if (!DATA_STORES.includes(dataStore)) {
    throw new ConfigError(`DATA_STORE must be one of: ${DATA_STORES.join(', ')}.`);
  }
  if (dataStore === 'memory' && nodeEnv === 'production') {
    throw new ConfigError(
      'DATA_STORE=memory is not allowed when NODE_ENV is production: data would be lost on restart.',
    );
  }
  return dataStore;
}

function readPort(value) {
  const text = value?.trim() || DEFAULT_PORT;
  const port = Number(text);
  if (!/^\d+$/.test(text) || port < 1 || port > 65535) {
    throw new ConfigError('PORT must be a whole number from 1 to 65535.');
  }
  return port;
}

function readMongoUri(value) {
  const uri = value?.trim();
  if (!uri) {
    throw new ConfigError('MONGODB_URI is not set. Add it to backend/.env (see .env.example).');
  }
  if (!/^mongodb(\+srv)?:\/\//.test(uri)) {
    throw new ConfigError('MONGODB_URI must start with mongodb:// or mongodb+srv://.');
  }
  if (/[<>]/.test(uri)) {
    throw new ConfigError('MONGODB_URI still contains a <placeholder>. Replace it with your real value.');
  }
  // Without a database name MongoDB falls back to "test", which the app user cannot use.
  if (!/^mongodb(\+srv)?:\/\/[^/?]+\/[^/?]+(\?|$)/.test(uri)) {
    throw new ConfigError(
      'MONGODB_URI must name the database, for example /lifesync before the "?". ' +
        'Also check that special characters in the password are percent-encoded.',
    );
  }
  return uri;
}

// Returns null when no secret is set outside production: the server then makes a temporary one.
function readJwtSecret(value, nodeEnv) {
  const secret = value?.trim();
  if (!secret) {
    if (nodeEnv === 'production') throw new ConfigError('JWT_SECRET is required in production.');
    return null;
  }
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new ConfigError(`JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters long.`);
  }
  return secret;
}

function readCorsOrigins(value) {
  const entries = (value?.trim() || DEFAULT_CORS_ORIGINS)
    .split(',')
    .map((entry) => entry.trim().replace(/\/$/, ''))
    .filter(Boolean);

  for (const entry of entries) {
    const url = URL.canParse(entry) ? new URL(entry) : null;
    // An origin is only scheme + host + port, so wildcards and paths are rejected.
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.origin !== entry || entry.includes('*')) {
      throw new ConfigError(
        'CORS_ORIGINS must be a comma-separated list of origins such as http://localhost:5173.',
      );
    }
  }
  return entries;
}

export function loadConfig(env = process.env) {
  const nodeEnv = readNodeEnv(env.NODE_ENV);
  const dataStore = readDataStore(env.DATA_STORE, nodeEnv);
  return {
    nodeEnv,
    port: readPort(env.PORT),
    dataStore,
    // In memory mode the connection string is not read at all.
    mongoUri: dataStore === 'mongo' ? readMongoUri(env.MONGODB_URI) : null,
    corsOrigins: readCorsOrigins(env.CORS_ORIGINS),
    jwtSecret: readJwtSecret(env.JWT_SECRET, nodeEnv),
  };
}
