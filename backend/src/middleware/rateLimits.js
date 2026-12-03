// Limits repeated attempts from one IP address. Counts are kept in memory and reset on restart.
import { rateLimit } from 'express-rate-limit';
import { HttpError } from '../utils/httpError.js';

const MINUTE = 60 * 1000;

export const DEFAULT_RATE_LIMITS = {
  login: { windowMs: 15 * MINUTE, limit: 10 }, // failed attempts
  register: { windowMs: 60 * MINUTE, limit: 10 }, // all attempts
  confirmPassword: { windowMs: 15 * MINUTE, limit: 5 }, // failed password confirmations
  dataImport: { windowMs: 15 * MINUTE, limit: 10 }, // all attempts
};

export function createRateLimits(overrides = {}) {
  const settings = { ...DEFAULT_RATE_LIMITS, ...overrides };
  const limiter = (options) =>
    rateLimit({
      ...options,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, _res, next) =>
        next(
          new HttpError(429, 'TOO_MANY_REQUESTS', 'Too many attempts. Please try again later'),
        ),
    });

  return {
    login: limiter({ ...settings.login, skipSuccessfulRequests: true }),
    register: limiter(settings.register),
    confirmPassword: limiter({ ...settings.confirmPassword, skipSuccessfulRequests: true }),
    dataImport: limiter(settings.dataImport),
  };
}
