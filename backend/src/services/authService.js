// Account rules: registration, login, sessions, profile, password and deletion.
import { COLLECTIONS } from '../data/collections.js';
import { DuplicateError } from '../data/errors.js';
import { DEFAULT_TIME_ZONE } from '../utils/dates.js';
import { HttpError } from '../utils/httpError.js';
import { requireActiveUser, unauthorized } from './session.js';

export { unauthorized };

// Only these fields ever leave the server: never the password hash or session version.
export const toPublicUser = ({ id, name, email, timeZone, createdAt }) => ({
  id,
  name,
  email,
  timeZone,
  createdAt,
});

export function createAuthService({ store, passwords, tokens }) {
  const startSession = (user) => ({ ...tokens.issue(user), user: toPublicUser(user) });

  async function confirmPassword(user, password, field) {
    if (!(await passwords.verify(password, user.passwordHash))) {
      throw new HttpError(400, 'INCORRECT_PASSWORD', 'The password is incorrect', {
        [field]: 'The password is incorrect',
      });
    }
  }

  return {
    async register({ name, email, password }) {
      const passwordHash = await passwords.hash(password);
      try {
        const user = await store.repos.users.create({
          name,
          email,
          passwordHash,
          timeZone: DEFAULT_TIME_ZONE,
          tokenVersion: 0,
        });
        return startSession(user);
      } catch (error) {
        if (!(error instanceof DuplicateError)) throw error;
        throw new HttpError(409, 'EMAIL_TAKEN', 'An account with this email already exists', {
          email: 'This email is already registered',
        });
      }
    },

    async login({ email, password }) {
      const user = await store.repos.users.findByEmail(email);
      const correct = user
        ? await passwords.verify(password, user.passwordHash)
        : await passwords.verifyUnknown(password);
      // The same answer for both cases, so it does not reveal which emails have accounts.
      if (!correct) {
        throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
      }
      return startSession(user);
    },

    // Returns the user and session for a token, or null.
    async authenticate(token) {
      const session = tokens.read(token);
      if (!session) return null;
      const user = await store.repos.users.findById(session.userId);
      if (!user || user.tokenVersion !== session.version) return null;
      return { session, user: toPublicUser(user) };
    },

    // Ends every session of this user, on all devices.
    async logout({ userId, version }) {
      await store.repos.users.update(
        userId,
        { tokenVersion: version + 1 },
        { expect: { tokenVersion: version } },
      );
    },

    async updateProfile(session, changes) {
      const user = await store.repos.users.update(session.userId, changes, {
        expect: { tokenVersion: session.version },
      });
      if (!user) throw unauthorized();
      return toPublicUser(user);
    },

    // For other actions that must be confirmed with the password, such as resetting the data.
    async verifyPassword(session, password) {
      const user = await requireActiveUser(store.repos.users, session);
      await confirmPassword(user, password, 'password');
    },

    async changePassword(session, { currentPassword, newPassword }) {
      const user = await requireActiveUser(store.repos.users, session);
      await confirmPassword(user, currentPassword, 'currentPassword');
      const passwordHash = await passwords.hash(newPassword);
      const updated = await store.repos.users.update(
        user.id,
        { passwordHash, tokenVersion: session.version + 1 },
        { expect: { tokenVersion: session.version } },
      );
      if (!updated) throw unauthorized();
    },

    async deleteAccount(session, { password }) {
      // Hashing is slow, so it happens before the transaction rather than inside it.
      const account = await requireActiveUser(store.repos.users, session);
      await confirmPassword(account, password, 'password');
      await store.transaction(async (repos) => {
        const user = await requireActiveUser(repos.users, session);
        for (const name of COLLECTIONS) await repos[name].deleteMany(user.id);
        await repos.users.delete(user.id);
      });
    },
  };
}
