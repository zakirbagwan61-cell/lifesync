// Document rules: reading, changing and expiry status.
import { dateInZone } from '../utils/dates.js';
import { describeExpiry } from '../utils/documentExpiry.js';
import { HttpError } from '../utils/httpError.js';
import { createRecordLimits } from '../utils/recordLimits.js';
import { EXPIRY_BEFORE_ISSUE, datesOutOfOrder } from '../validation/documentSchemas.js';
import { requireActiveUser } from './session.js';

// A document that does not exist and another user's document give exactly the same answer.
const notFound = () => new HttpError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');

// How a document is named in the activity history. The number is never part of it.
const label = ({ type, holder }) => `${type} (${holder})`;

// The owner stays inside the server. The number is sensitive but is returned to its owner in full,
// as the frontend shows it in full; only search masks it (Phase 10).
const toPublicDocument = (document, today) => ({
  id: document.id,
  type: document.type,
  holder: document.holder,
  number: document.number,
  issueDate: document.issueDate,
  expiryDate: document.expiryDate,
  notes: document.notes,
  ...describeExpiry(document.expiryDate, today),
  createdAt: document.createdAt,
  updatedAt: document.updatedAt,
});

// Soonest expiry first, documents that never expire last. Sorting is stable, so ties keep creation order.
const FAR_FUTURE = '9999-12-31';
const soonestExpiryFirst = (a, b) =>
  (a.expiryDate || FAR_FUTURE).localeCompare(b.expiryDate || FAR_FUTURE);

export function createDocumentService({
  store,
  activity,
  clock = () => new Date(),
  recordLimits = createRecordLimits(),
}) {
  const todayFor = (user) => dateInZone(clock(), user.timeZone);

  const log = (repos, ownerId, action, document) =>
    activity.record(
      ownerId,
      { type: 'document', action, title: label(document), itemId: document.id },
      repos,
    );

  // Every change runs in one transaction that first confirms the session is still valid.
  const change = (session, work) =>
    store.transaction(async (repos) => {
      const user = await requireActiveUser(repos.users, session);
      return work({ repos, ownerId: user.id, today: todayFor(user) });
    });

  return {
    async list(user, { type } = {}) {
      const today = todayFor(user);
      const documents = await store.repos.documents.list(user.id, type ? { type } : {});
      return documents.sort(soonestExpiryFirst).map((document) => toPublicDocument(document, today));
    },

    async get(user, id) {
      const document = await store.repos.documents.findById(user.id, id);
      if (!document) throw notFound();
      return toPublicDocument(document, todayFor(user));
    },

    create: (session, data) =>
      change(session, async ({ repos, ownerId, today }) => {
        await recordLimits.ensureRoom(repos, ownerId, 'documents');
        const document = await repos.documents.create(ownerId, data);
        await log(repos, ownerId, 'added', document);
        return toPublicDocument(document, today);
      }),

    update: (session, id, changes) =>
      change(session, async ({ repos, ownerId, today }) => {
        const existing = await repos.documents.findById(ownerId, id);
        if (!existing) throw notFound();

        // The dates are checked as they will be after the change, not just the ones sent.
        if (datesOutOfOrder({ ...existing, ...changes })) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Please check the highlighted fields', {
            expiryDate: EXPIRY_BEFORE_ISSUE,
          });
        }
        const document = await repos.documents.update(ownerId, id, changes);
        await log(repos, ownerId, 'updated', document);
        return toPublicDocument(document, today);
      }),

    remove: (session, id) =>
      change(session, async ({ repos, ownerId }) => {
        const document = await repos.documents.delete(ownerId, id);
        if (!document) throw notFound();
        await log(repos, ownerId, 'deleted', document);
        return document.id;
      }),
  };
}
