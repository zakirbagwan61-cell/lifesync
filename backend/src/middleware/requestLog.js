// Gives every request an ID, and writes one line per request plus a line for each security event.
//
// A line holds the method, the safe form of the path, the status, the time taken and, when signed
// in, the user's internal ID. Headers, bodies, query strings, emails and IP addresses are never read.
import { randomUUID } from 'node:crypto';
import { safePath } from '../utils/logPaths.js';

export const REQUEST_ID_HEADER = 'X-Request-Id';
const LOGIN = 'POST /api/auth/login';

// Successful requests that are security events, as "METHOD /safe/path".
const SUCCESS_EVENTS = {
  'POST /api/auth/register': 'registered',
  [LOGIN]: 'login_succeeded',
  'POST /api/auth/logout': 'logged_out',
  'PUT /api/auth/password': 'password_changed',
  'DELETE /api/auth/me': 'account_deleted',
  'POST /api/data/sample': 'sample_loaded',
  'POST /api/data/reset': 'data_reset',
  'POST /api/data/import': 'data_imported',
};

// Refusals that are security events, by error code.
const REFUSAL_EVENTS = {
  UNAUTHORIZED: ['warn', 'token_rejected'], // a missing, bad, expired or cancelled token
  TOO_MANY_REQUESTS: ['warn', 'rate_limited'],
  INCORRECT_PASSWORD: ['warn', 'password_confirmation_failed'],
  RECORD_LIMIT_REACHED: ['info', 'record_limit_reached'],
};

function securityEvents(action, status, errorCode) {
  const events = [];
  if (status < 400) {
    if (SUCCESS_EVENTS[action]) events.push(['info', SUCCESS_EVENTS[action]]);
  } else {
    // Every refused login counts, whatever the reason.
    if (action === LOGIN) events.push(['warn', 'login_failed']);
    if (Object.hasOwn(REFUSAL_EVENTS, errorCode ?? '')) events.push(REFUSAL_EVENTS[errorCode]);
  }
  return events;
}

// `log` comes from createEventLog(). Without it, requests still get an ID but nothing is written.
export function createRequestLog(log) {
  return function requestLog(req, res, next) {
    // Always made here: an ID sent by the client is never read.
    const requestId = randomUUID();
    res.locals.requestId = requestId;
    res.set(REQUEST_ID_HEADER, requestId);
    if (!log) return next();

    const started = process.hrtime.bigint();
    const method = req.method;
    const route = safePath(req.originalUrl);
    const elapsed = () => Number((process.hrtime.bigint() - started) / 1_000_000n);
    const common = () => ({
      requestId,
      method,
      route,
      durationMs: elapsed(),
      userId: req.user?.id ?? res.locals.userId,
    });

    let answered = false;
    function logAnswer() {
      const status = res.statusCode;
      const { errorCode, limit } = res.locals;
      const fields = { ...common(), status, errorCode };

      for (const [level, event] of securityEvents(`${method} ${route}`, status, errorCode)) {
        log(level, event, { ...fields, limit: event === 'rate_limited' ? limit : undefined });
      }
      // Successful health checks would drown everything else.
      if (route === '/api/health' && status < 400) return;
      log(status >= 500 ? 'error' : 'info', 'request', fields);
    }

    // The answer is logged when the server gives it, even if the client has already gone: otherwise
    // hanging up early would keep a failed login out of the log.
    const end = res.end;
    res.end = function endAndLog(...args) {
      const result = end.apply(this, args);
      if (!answered) {
        answered = true;
        logAnswer();
      }
      return result;
    };
    res.once('close', () => {
      if (!answered) log('warn', 'request_aborted', common());
    });
    next();
  };
}
