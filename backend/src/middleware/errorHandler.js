// Every error leaves the API in the same shape: { success: false, error: { code, message } }.
import { HttpError } from '../utils/httpError.js';
import { safePath } from '../utils/logPaths.js';
import { createEventLog, describeError } from '../utils/logger.js';

// Errors raised by the JSON body parser, with our own safe wording.
const BODY_ERRORS = {
  'entity.parse.failed': new HttpError(400, 'INVALID_JSON', 'Request body is not valid JSON'),
  'entity.too.large': new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large'),
};

export function notFound(_req, _res, next) {
  next(new HttpError(404, 'NOT_FOUND', 'Route not found'));
}

function toHttpError(error) {
  if (error instanceof HttpError) return error;
  if (BODY_ERRORS[error?.type]) return BODY_ERRORS[error.type];

  // Other client mistakes reported by Express keep their status but not their message.
  const status = error?.status ?? error?.statusCode;
  if (status >= 400 && status < 500) {
    return new HttpError(status, 'BAD_REQUEST', 'The request could not be processed');
  }
  return null;
}

// Logs where an unexpected error happened, never its message, the query, the headers or the body.
function logUnexpected(log, showStack, req, res, error) {
  log('error', 'unexpected_error', {
    requestId: res.locals.requestId,
    method: req.method,
    route: safePath(req.originalUrl),
    userId: req.user?.id,
    ...describeError(error, { stack: showStack }),
  });
}

export function createErrorHandler({ logger = console, showStack = false } = {}) {
  const log = createEventLog({ write: (line) => logger.error(line) });

  // Express recognises an error handler by its four parameters.
  return function errorHandler(error, req, res, _next) {
    let safeError = toHttpError(error);
    if (!safeError) {
      logUnexpected(log, showStack, req, res, error);
      safeError = new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong');
    }

    // If part of the response was already sent, all we can do is cut the connection.
    if (res.headersSent) {
      res.destroy();
      return;
    }

    const { status, code, message, fields } = safeError;
    res.locals.errorCode = code; // for the request log
    // `fields` is left out of the JSON when there are no field messages.
    res.status(status).json({ success: false, error: { code, message, fields } });
  };
}
