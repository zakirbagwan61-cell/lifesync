// The document actions of API mode: the same names as in the LocalStorage data layer, but each sends
// one request through the write layer (context/AccountWrites.js) and returns a promise of its outcome.
// The server logs the activity itself. A document number goes only in a request body, never an address.

export const NEW_DOCUMENT_KEY = 'documents:new'
// One key for every change to a document, so two of them can never be on their way at once.
export const documentKey = (id) => `documents:${id}`

const documentPath = (id) => `/documents/${encodeURIComponent(id)}`

export function createDocumentActions({ write, edit }) {
  return {
    addDocument: (values) =>
      write({ module: 'documents', key: NEW_DOCUMENT_KEY, method: 'POST', path: '/documents', body: values }),
    // `before` is the document as the form was opened with it: only what differs from that is sent.
    updateDocument: (id, values, before) =>
      edit({ module: 'documents', key: documentKey(id), path: documentPath(id), before, values }),
    deleteDocument: (id) =>
      write({ module: 'documents', key: documentKey(id), method: 'DELETE', path: documentPath(id) }),
  }
}
