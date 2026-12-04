// Limits how often requests may be made. Counts are kept in memory and reset on restart.
import { rateLimit } from 'express-rate-limit';
import { HttpError } from '../utils/httpError.js';
import { createEventLog, describeError } from '../utils/logger.js';

const MINUTE = 60 * 1000;

export const DEFAULT_RATE_LIMITS = {
  api: { windowMs: MINUTE, limit: 300 }, // all requests except health, per IP
  loginAttempts: { windowMs: 15 * MINUTE, limit: 30 }, // all attempts, per IP
  login: { windowMs: 15 * MINUTE, limit: 10 }, // failed attempts, per IP
  loginEmail: { windowMs: 15 * MINUTE, limit: 20 }, // failed attempts, per email
  register: { windowMs: 60 * MINUTE, limit: 10 }, // all attempts, per IP
  confirmPassword: { windowMs: 15 * MINUTE, limit: 5 }, // failed password confirmations, per user
  dataImport: { windowMs: 15 * MINUTE, limit: 10 }, // all attempts, per IP
};

const tooMany = () =>
  new HttpError(429, 'TOO_MANY_REQUESTS', 'Too many attempts. Please try again later');

// The library warns about wrong settings on the console, with the full error. Only the kind and the
// code of that warning are logged.
function libraryLogger(logger) {
  const log = createEventLog({ write: (line) => logger.error(line) });
  const report = (level) => (error) =>
    log(level, 'rate_limit_warning', { ...describeError(error), errorCode: error?.code });
  return { warn: report('warn'), error: report('error') };
}

export function createRateLimits(overrides = {}, { logger = console } = {}) {
  const settings = { ...DEFAULT_RATE_LIMITS, ...overrides };
  const warnings = libraryLogger(logger);
  // Names the limit for the request log, then refuses.
  const refuse = (identifier, res, next) => {
    res.locals.limit = identifier;
    next(tooMany());
  };

  // `identifier` names the limit in the RateLimit headers. Without one, two limits with the same
  // numbers could not be told apart. A limiter counts per IP address unless given a keyGenerator.
  const limiter = (identifier, options) =>
    rateLimit({
      identifier,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      logger: warnings,
      handler: (_req, res, next) => refuse(identifier, res, next),
      ...options,
    });

  // The count for one email is shared by everyone who tries it, so it is not shown: otherwise anyone
  // could see how often others had failed. A refused attempt is only told how long to wait.
  const emailLimiter = (options) =>
    limiter('login-email', {
      ...options,
      standardHeaders: false,
      requestPropertyName: 'emailRateLimit',
      // The checked body holds the email trimmed and in lower case.
      keyGenerator: (req) => req.validated.body.email,
      handler: (req, res, next) => {
        const waitMs = req.emailRateLimit.resetTime.getTime() - Date.now();
        res.set('Retry-After', String(Math.max(1, Math.ceil(waitMs / 1000))));
        refuse('login-email', res, next);
      },
    });

  return {
    api: limiter('api', settings.api),
    loginAttempts: limiter('login-attempts', settings.loginAttempts),
    login: limiter('login-failures', { ...settings.login, skipSuccessfulRequests: true }),
    // Must run after the body has been checked.
    loginEmail: emailLimiter({ ...settings.loginEmail, skipSuccessfulRequests: true }),
    register: limiter('register', settings.register),
    // Must run after authentication.
    confirmPassword: limiter('confirm-password', {
      ...settings.confirmPassword,
      skipSuccessfulRequests: true,
      keyGenerator: (req) => req.user.id,
    }),
    dataImport: limiter('data-import', settings.dataImport),
  };
}
