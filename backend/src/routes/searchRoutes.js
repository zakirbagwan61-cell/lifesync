import { Router } from 'express';
import { createSearchController } from '../controllers/searchController.js';
import { validate } from '../middleware/validate.js';
import { searchQuery } from '../validation/searchSchemas.js';

export function createSearchRouter({ searchService, authenticate }) {
  const router = Router();
  const controller = createSearchController(searchService);

  // Every route here requires a login.
  router.use(authenticate);

  router.get('/', validate({ query: searchQuery }), controller.search);

  return router;
}
