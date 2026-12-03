import express, { Router } from 'express';
import { createDataController } from '../controllers/dataController.js';
import { validate } from '../middleware/validate.js';
import { importBody, noInputBody, resetBody } from '../validation/dataSchemas.js';

export const IMPORT_BODY_LIMIT = '1mb';
const BODY_LIMIT = '100kb'; // the same as the rest of the API

// This router reads its own request bodies, so it must be mounted before the app-wide JSON reader.
// Login is checked first: only a signed-in user can send a large body.
export function createDataRouter({ dataService, authenticate, rateLimits }) {
  const router = Router();
  const controller = createDataController(dataService);
  const readBody = express.json({ limit: BODY_LIMIT });
  const readImport = express.json({ limit: IMPORT_BODY_LIMIT });

  // These answers are personal, so nothing may cache them. Every route here requires a login.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(authenticate);

  // A missing body is fine for sample data; any field in it is rejected.
  const noInput = [
    readBody,
    (req, _res, next) => {
      req.body ??= {};
      next();
    },
    validate({ body: noInputBody }),
  ];

  router.post('/sample', noInput, controller.sample);
  router.post(
    '/reset',
    rateLimits.confirmPassword,
    readBody,
    validate({ body: resetBody }),
    controller.reset,
  );
  router.post(
    '/import',
    rateLimits.dataImport,
    readImport,
    validate({ body: importBody }),
    controller.import,
  );

  return router;
}
