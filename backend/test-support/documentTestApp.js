// Document tests reuse the bill test app: it starts the whole API with a controllable clock.
import assert from 'node:assert/strict';
import { startBillApp } from './billTestApp.js';

export { START } from './billTestApp.js';

// Distinctive values, so tests can check that they never leak into logs, errors or activity.
export const SECRET_NUMBER = 'ZXQ-4417-SECRET';
export const SECRET_NOTES = 'private-notes-8832';

export const sampleDocument = (extra = {}) => ({
  type: 'PAN',
  holder: 'Asha Kumar',
  number: SECRET_NUMBER,
  issueDate: '2020-01-10',
  expiryDate: '2030-01-10',
  notes: SECRET_NOTES,
  ...extra,
});

export async function startDocumentApp(t, options) {
  const app = await startBillApp(t, options);

  async function signUp(name) {
    const user = await app.signUp(name);
    return {
      ...user,
      async addDocument(extra) {
        const res = await user.as('POST', '/documents', sampleDocument(extra));
        assert.equal(res.status, 201, res.text);
        return res.data.document;
      },
      async documents(query = '') {
        return (await user.as('GET', `/documents${query}`)).data.documents;
      },
    };
  }

  return { ...app, signUp };
}
