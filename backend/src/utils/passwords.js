// Password hashing with bcrypt. Only the salted hash is ever stored.
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';

export const MIN_PASSWORD_CHARACTERS = 8;
export const MAX_PASSWORD_BYTES = 72; // bcrypt ignores anything beyond this
export const DEFAULT_HASH_ROUNDS = 12; // each step up doubles the work; tests use fewer

export function createPasswordHasher({ rounds = DEFAULT_HASH_ROUNDS } = {}) {
  // A hash of a random value, used so that unknown emails take as long as wrong passwords.
  const decoy = bcrypt.hash(randomUUID(), rounds);

  async function verify(password, hash) {
    // Always compare first, so a long password does not answer faster than a wrong one.
    const matches = await bcrypt.compare(password, hash);
    return matches && !bcrypt.truncates(password);
  }

  return {
    async hash(password) {
      if (bcrypt.truncates(password)) throw new RangeError('Password is too long to hash.');
      return bcrypt.hash(password, rounds);
    },
    verify,
    // For a login with an unknown email: does the same work as verify() and always fails.
    async verifyUnknown(password) {
      await verify(password, await decoy);
      return false;
    },
  };
}
