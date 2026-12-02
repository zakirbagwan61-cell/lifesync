import { Router } from 'express';
import { createDashboardController } from '../controllers/dashboardController.js';
import { validate } from '../middleware/validate.js';
import { dashboardQuery } from '../validation/dashboardSchemas.js';

export function createDashboardRouter({ dashboardService, authenticate }) {
  const router = Router();
  const controller = createDashboardController(dashboardService);

  // The dashboard is personal, so nothing may cache it. Every route here requires a login.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(authenticate);

  router.get('/', validate({ query: dashboardQuery }), controller.overview);
  router.get('/insights', validate({ query: dashboardQuery }), controller.insights);
  router.get('/charts', validate({ query: dashboardQuery }), controller.charts);

  return router;
}
