// Subscription routes: pass checked input to the service and shape the response.
// The owner always comes from req.user and req.session, which are set by authentication.

export function createSubscriptionController(subscriptionService) {
  const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

  return {
    async list(req, res) {
      const subscriptions = await subscriptionService.list(req.user, req.validated.query);
      send(res, { subscriptions });
    },
    async summary(req, res) {
      send(res, { summary: await subscriptionService.summary(req.user) });
    },
    async get(req, res) {
      const id = req.validated.params.id;
      send(res, { subscription: await subscriptionService.get(req.user, id) });
    },
    async create(req, res) {
      const subscription = await subscriptionService.create(req.session, req.validated.body);
      send(res, { subscription }, 201);
    },
    async update(req, res) {
      const { params, body } = req.validated;
      const subscription = await subscriptionService.update(req.session, params.id, body);
      send(res, { subscription });
    },
    async remove(req, res) {
      const id = await subscriptionService.remove(req.session, req.validated.params.id);
      send(res, { deletedSubscriptionId: id });
    },
    async renew(req, res) {
      send(res, await subscriptionService.renew(req.session, req.validated.params.id));
    },
  };
}
