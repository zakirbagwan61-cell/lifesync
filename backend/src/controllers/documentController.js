// Document routes: pass checked input to the service and shape the response.
// The owner always comes from req.user and req.session, which are set by authentication.
import { listPage } from '../utils/pagination.js';

export function createDocumentController(documentService) {
  const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

  return {
    async list(req, res) {
      const page = await listPage('documents', req.validated.query, (filters) =>
        documentService.list(req.user, filters),
      );
      send(res, page);
    },
    async get(req, res) {
      send(res, { document: await documentService.get(req.user, req.validated.params.id) });
    },
    async create(req, res) {
      const document = await documentService.create(req.session, req.validated.body);
      send(res, { document }, 201);
    },
    async update(req, res) {
      const { params, body } = req.validated;
      send(res, { document: await documentService.update(req.session, params.id, body) });
    },
    async remove(req, res) {
      const deletedDocumentId = await documentService.remove(req.session, req.validated.params.id);
      send(res, { deletedDocumentId });
    },
  };
}
