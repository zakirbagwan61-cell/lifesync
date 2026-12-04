// Account routes: pass checked input to the service and shape the response.

export function createAuthController(authService) {
  const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

  return {
    async register(req, res) {
      const session = await authService.register(req.validated.body);
      res.locals.userId = session.user.id; // for the request log
      send(res, session, 201);
    },
    async login(req, res) {
      const session = await authService.login(req.validated.body);
      res.locals.userId = session.user.id; // for the request log
      send(res, session);
    },
    async logout(req, res) {
      await authService.logout(req.session);
      send(res, { message: 'Signed out on all devices' });
    },
    getProfile(req, res) {
      send(res, { user: req.user });
    },
    async updateProfile(req, res) {
      send(res, { user: await authService.updateProfile(req.session, req.validated.body) });
    },
    async changePassword(req, res) {
      await authService.changePassword(req.session, req.validated.body);
      send(res, { message: 'Password changed. Please sign in again' });
    },
    async deleteAccount(req, res) {
      await authService.deleteAccount(req.session, req.validated.body);
      send(res, { message: 'Account deleted' });
    },
  };
}
