// Removes credentials from text before it is written to a log.

// Everything after the scheme is removed, up to the end of the line. A badly encoded password can
// contain spaces or quotes, so stopping at the first one could leave part of it behind.
const CONNECTION_STRING = /(mongodb(?:\+srv)?:\/\/)[^\r\n]*/gi;

// user:password@ inside any other kind of URL.
const URL_CREDENTIALS = /(\/\/)[^/\s:@]*:[^/\s]*@/g;

export function redact(value) {
  return String(value)
    .replace(CONNECTION_STRING, '$1[redacted]')
    .replace(URL_CREDENTIALS, '$1[redacted]@');
}
