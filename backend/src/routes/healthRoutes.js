import { Router } from 'express';
import { createHealthController } from '../controllers/healthController.js';

export function createHealthRouter(store) {
  const router = Router();
  router.get('/', createHealthController(store));
  return router;
}
