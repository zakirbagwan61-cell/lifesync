// Writes log lines as JSON, one object per line.
//
// Only the fields listed below can appear, so a value cannot reach the log by being passed along by
// accident. Exception messages are never logged: they may repeat whatever caused the error.
import { redact } from './redact.js';

const isText = (value) => typeof value === 'string' && value !== '';
const isNumber = (value) => Number.isFinite(value);
const isTextList = (value) => Array.isArray(value) && value.length > 0 && value.every(isText);

// Field names and the kind of value each one accepts, in the order they are written.
const FIELDS = {
  requestId: isText,
  method: isText,
  route: isText, // already made safe: see logPaths.js
  status: isNumber,
  durationMs: isNumber,
  userId: isText, // the internal ID only: never an email address or an IP address
  errorCode: isText,
  errorName: isText,
  limit: isText, // the name of a rate limit
  detail: isText, // fixed wording of the server's own, for starting and stopping
  stack: isTextList, // positions in the code, without the exception message
};

const MAX_STACK_LINES = 20;
const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,60}$/;
// "at name (file:///path/file.js:1:2)" or "at node:internal/file:1:2". Nothing else is kept.
const STACK_FRAME = /^\s+at (?:[^()]*\()?(?:file:|node:|\/|[A-Za-z]:\\)[^()]*:\d+:\d+\)?$/;

function stackFrames(error) {
  const { stack, message } = error ?? {};
  if (typeof stack !== 'string') return [];

  // A stack starts with the message, which may span lines that look like positions in the code.
  // So everything up to the end of the message is cut off first. If the message cannot be found
  // there, it was changed after the error was made, and no part of the stack can be trusted.
  let positions = stack;
  if (message) {
    const start = stack.indexOf(String(message));
    if (start === -1) return [];
    positions = stack.slice(start + String(message).length);
  }
  return positions
    .split(/\r?\n/)
    .filter((line) => STACK_FRAME.test(line))
    .slice(0, MAX_STACK_LINES)
    .map((line) => line.trim());
}

// What may be said about an exception: its kind and, if asked for, where it happened.
export function describeError(error, { stack = false } = {}) {
  const name = error?.name;
  return {
    errorName: typeof name === 'string' && SAFE_NAME.test(name) ? name : 'Error',
    stack: stack ? stackFrames(error) : undefined,
  };
}

// `write(line, level)` receives each finished line. A log that cannot be written is dropped, so that
// logging never changes the outcome of a request.
export function createEventLog({ write, clock = () => new Date() }) {
  return function log(level, event, fields = {}) {
    try {
      const entry = { time: clock().toISOString(), level, event };
      for (const [name, accepts] of Object.entries(FIELDS)) {
        const value = fields[name];
        if (!accepts(value)) continue;
        // Redacted one value at a time, so that the line stays valid JSON.
        if (typeof value === 'string') entry[name] = redact(value);
        else entry[name] = Array.isArray(value) ? value.map(redact) : value;
      }
      write(JSON.stringify(entry), level);
    } catch {
      // Nothing can be done, and the message of this failure must not be logged either.
    }
  };
}
