// Reminder routes: pass checked input to the service and shape the response.
// The owner always comes from req.user and req.session, which are set by authentication.

export function createReminderController(reminderService) {
  const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

  return {
    async list(req, res) {
      send(res, await reminderService.list(req.user, req.validated.query));
    },
    async attention(req, res) {
      send(res, await reminderService.attention(req.user, req.validated.query));
    },
    async listSnoozes(req, res) {
      send(res, { snoozes: await reminderService.listSnoozes(req.user) });
    },
    async snooze(req, res) {
      const { params, body } = req.validated;
      send(res, { snooze: await reminderService.snooze(req.session, params.reminderId, body.days) });
    },
    async unsnooze(req, res) {
      const id = req.validated.params.reminderId;
      send(res, { deletedReminderId: await reminderService.unsnooze(req.session, id) });
    },
  };
}
