// Protects a route. On success req.user holds the safe profile and req.session identifies the login.
// Routes must take the owner's ID from here, never from the request body, query or address.
import { unauthorized } from '../services/authService.js';

export function createAuthenticate(authService) {
  return async function authenticate(req, res, next) {
    const token = /^Bearer (\S+)$/i.exec(req.get('authorization') ?? '')?.[1];
    const found = token ? await authService.authenticate(token) : null;

    // Missing, malformed, expired and cancelled tokens all get the same answer.
    if (!found) {
      res.set('WWW-Authenticate', 'Bearer');
      throw unauthorized();
    }
    req.user = found.user;
    req.session = found.session;
    next();
  };
}
