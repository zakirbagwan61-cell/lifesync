import { Router } from 'express';
import { createAuthController } from '../controllers/authController.js';
import { createAuthenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import {
  deleteAccountBody,
  loginBody,
  passwordBody,
  profileBody,
  registerBody,
} from '../validation/authSchemas.js';

export function createAuthRouter({ authService, rateLimits }) {
  const router = Router();
  const controller = createAuthController(authService);
  const authenticate = createAuthenticate(authService);

  // Rate limits run before any password hashing.
  router.post(
    '/register',
    rateLimits.register,
    validate({ body: registerBody }),
    controller.register,
  );
  router.post(
    '/login',
    rateLimits.loginAttempts,
    rateLimits.login,
    validate({ body: loginBody }),
    rateLimits.loginEmail, // needs the checked email
    controller.login,
  );

  router.post('/logout', authenticate, validate(), controller.logout);
  router.get('/me', authenticate, validate(), controller.getProfile);
  router.patch('/me', authenticate, validate({ body: profileBody }), controller.updateProfile);
  router.put(
    '/password',
    authenticate,
    rateLimits.confirmPassword,
    validate({ body: passwordBody }),
    controller.changePassword,
  );
  router.delete(
    '/me',
    authenticate,
    rateLimits.confirmPassword,
    validate({ body: deleteAccountBody }),
    controller.deleteAccount,
  );

  return router;
}
