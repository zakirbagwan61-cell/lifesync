// Removes credentials from text before it is written to a log. A safety net only: secrets should
// never be handed to a log in the first place.

// Everything after the scheme is removed, up to the end of the line. A badly encoded password can
// contain spaces or quotes, so stopping at the first one could leave part of it behind.
const CONNECTION_STRING = /(mongodb(?:\+srv)?:\/\/)[^\r\n]*/gi;

// user:password@ inside any other kind of URL.
const URL_CREDENTIALS = /(\/\/)[^/\s:@]*:[^/\s]*@/g;

// A signed login token (JWT), wherever it appears, and whatever follows "Bearer".
const TOKEN = /\beyJ[\w-]+\.[\w-]+\.[\w-]*/g;
const BEARER = /\b(Bearer )[^\s"',]+/gi;

export function redact(value) {
  return String(value)
    .replace(CONNECTION_STRING, '$1[redacted]')
    .replace(URL_CREDENTIALS, '$1[redacted]@')
    .replace(BEARER, '$1[redacted]')
    .replace(TOKEN, '[redacted]');
}
