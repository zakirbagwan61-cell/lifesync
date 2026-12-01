// Every error leaves the API in the same shape: { success: false, error: { code, message } }.
import { HttpError } from '../utils/httpError.js';
import { redact } from '../utils/redact.js';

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

// Logs the method and path only: never the query string, headers or body.
function logUnexpected(logger, showStack, req, error) {
  const path = req.originalUrl.split('?')[0];
  const detail = showStack && error?.stack ? error.stack : `${error?.name}: ${error?.message}`;
  logger.error(redact(`Request failed: ${req.method} ${path}\n${detail}`));
}

export function createErrorHandler({ logger = console, showStack = false } = {}) {
  // Express recognises an error handler by its four parameters.
  return function errorHandler(error, req, res, _next) {
    let safeError = toHttpError(error);
    if (!safeError) {
      logUnexpected(logger, showStack, req, error);
      safeError = new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong');
    }

    // If part of the response was already sent, all we can do is cut the connection.
    if (res.headersSent) {
      res.destroy();
      return;
    }

    const { status, code, message, fields } = safeError;
    // `fields` is left out of the JSON when there are no field messages.
    res.status(status).json({ success: false, error: { code, message, fields } });
  };
}
