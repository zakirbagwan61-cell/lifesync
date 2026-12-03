import { Router } from 'express';
import { createDashboardController } from '../controllers/dashboardController.js';
import { validate } from '../middleware/validate.js';

export function createDashboardRouter({ dashboardService, authenticate }) {
  const router = Router();
  const controller = createDashboardController(dashboardService);

  // Every route here requires a login.
  router.use(authenticate);

  router.get('/', validate(), controller.overview);
  router.get('/insights', validate(), controller.insights);
  router.get('/charts', validate(), controller.charts);

  return router;
}
