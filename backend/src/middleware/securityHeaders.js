// Headers added to every response. The API only returns JSON, so nothing in a response may load,
// run, be framed, be cached or pass its address on.
import helmet from 'helmet';

const HSTS_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

// `production` turns on HSTS. It is left off elsewhere, because a browser would remember it and
// refuse plain HTTP on a development computer.
export function createSecurityHeaders({ production = false } = {}) {
  const headers = helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    xFrameOptions: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
    // Subdomains are not included: which domain will be used is not decided yet.
    strictTransportSecurity: production
      ? { maxAge: HSTS_MAX_AGE_SECONDS, includeSubDomains: false }
      : false,
  });

  return [
    headers,
    // Answers may hold tokens and personal details, so nothing may store them.
    (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    },
  ];
}
