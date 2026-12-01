// What every service needs to know about a signed-in user.
import { HttpError } from '../utils/httpError.js';

export const unauthorized = () => new HttpError(401, 'UNAUTHORIZED', 'Please sign in again');

// The signed-in user, provided the account still exists and the session has not been ended.
// Call it with the transaction's users repository before saving, so a logout or account deletion
// that happens during a request cannot leave data behind.
export async function requireActiveUser(users, { userId, version }) {
  const user = await users.findById(userId);
  if (!user || user.tokenVersion !== version) throw unauthorized();
  return user;
}
