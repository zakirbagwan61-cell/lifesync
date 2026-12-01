// Everything that talks to MongoDB through Mongoose.
import mongoose from 'mongoose';

const CONNECT_TIMEOUT_MS = 10_000;
const PING_TIMEOUT_MS = 2_000;

export async function connectDatabase(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: CONNECT_TIMEOUT_MS });
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
}

// Logs connection changes after startup. Only fixed text and error names are logged.
export function watchDatabase(connection = mongoose.connection, logger = console) {
  connection.on('disconnected', () => logger.warn('MongoDB disconnected'));
  connection.on('reconnected', () => logger.log('MongoDB reconnected'));
  connection.on('error', (error) => logger.error(`MongoDB error: ${error.name}`));
}

// True only if the database answers a ping in time.
export async function isDatabaseReady({
  connection = mongoose.connection,
  timeoutMs = PING_TIMEOUT_MS,
} = {}) {
  const CONNECTED = 1;
  if (connection.readyState !== CONNECTED || !connection.db) return false;

  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Ping timed out')), timeoutMs);
  });
  try {
    await Promise.race([connection.db.admin().command({ ping: 1 }), timeout]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// A short, safe explanation of a failed connection. The raw error message is deliberately left out:
// if a password is badly encoded, the driver can repeat part of it inside that message.
export function describeConnectionError(error) {
  const name = error?.name ?? 'Error';
  const code = error?.code ? ` (code ${error.code})` : '';

  let hint = 'Check MONGODB_URI, your network and the Atlas settings.';
  if (name === 'MongoParseError' || name === 'MongoInvalidArgumentError') {
    hint = 'The format of MONGODB_URI is invalid. Check it, including password percent-encoding.';
  } else if (error?.code === 8000 || error?.code === 18) {
    hint = 'Authentication failed. Check the database username and password.';
  } else if (['ENOTFOUND', 'ECONNREFUSED', 'ETIMEOUT'].includes(error?.code)) {
    hint = 'The server address could not be reached. Check the cluster address, DNS and network.';
  } else if (name === 'MongooseServerSelectionError') {
    hint = 'No database server answered. Check the Atlas IP Access List and your network.';
  }

  return `${name}${code}. ${hint}`;
}
