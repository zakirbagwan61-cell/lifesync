// Signed login tokens (JSON Web Tokens). A token names the user and their session version; raising
// the version (logout, password change) cancels every token issued before.
import jwt from 'jsonwebtoken';

export const TOKEN_LIFETIME_SECONDS = 24 * 60 * 60; // 1 day
export const MIN_SECRET_LENGTH = 32;
export const TOKEN_ISSUER = 'lifesync-api';
export const TOKEN_AUDIENCE = 'lifesync';
const ALGORITHM = 'HS256';

export function createTokenService({ secret, clock = () => new Date() }) {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH) {
    throw new TypeError(`The token secret must be at least ${MIN_SECRET_LENGTH} characters.`);
  }
  const nowSeconds = () => Math.floor(clock().getTime() / 1000);

  return {
    issue({ id, tokenVersion }) {
      const iat = nowSeconds();
      const exp = iat + TOKEN_LIFETIME_SECONDS;
      const token = jwt.sign({ sub: id, ver: tokenVersion, iat, exp }, secret, {
        algorithm: ALGORITHM,
        issuer: TOKEN_ISSUER,
        audience: TOKEN_AUDIENCE,
      });
      return { token, expiresAt: new Date(exp * 1000).toISOString() };
    },

    // Returns { userId, version } for a genuine, unexpired token, otherwise null.
    read(token) {
      try {
        const claims = jwt.verify(token, secret, {
          algorithms: [ALGORITHM], // never trust the algorithm named inside the token
          issuer: TOKEN_ISSUER,
          audience: TOKEN_AUDIENCE,
          clockTimestamp: nowSeconds(),
        });
        // A token without an expiry would last forever, so it is refused.
        const complete =
          typeof claims.sub === 'string' &&
          Number.isInteger(claims.ver) &&
          Number.isInteger(claims.exp);
        return complete ? { userId: claims.sub, version: claims.ver } : null;
      } catch {
        return null;
      }
    },
  };
}
