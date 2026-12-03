import { Router } from 'express';
import { createDocumentController } from '../controllers/documentController.js';
import { validate } from '../middleware/validate.js';
import {
  createDocumentBody,
  documentListQuery,
  documentParams,
  updateDocumentBody,
} from '../validation/documentSchemas.js';

export function createDocumentRouter({ documentService, authenticate }) {
  const router = Router();
  const controller = createDocumentController(documentService);

  // Every route here requires a login.
  router.use(authenticate);

  router.get('/', validate({ query: documentListQuery }), controller.list);
  router.post('/', validate({ body: createDocumentBody }), controller.create);
  router.get('/:id', validate({ params: documentParams }), controller.get);
  router.patch(
    '/:id',
    validate({ params: documentParams, body: updateDocumentBody }),
    controller.update,
  );
  router.delete('/:id', validate({ params: documentParams }), controller.remove);

  return router;
}
