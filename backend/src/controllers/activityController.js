// Activity routes: pass checked input to the service and shape the response.
// The owner always comes from req.user and req.session, which are set by authentication.

export function createActivityController(activity) {
  const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

  return {
    async list(req, res) {
      send(res, { activity: await activity.list(req.user.id, req.validated.query) });
    },
    async clear(req, res) {
      send(res, { deleted: await activity.clearHistory(req.session) });
    },
  };
}
