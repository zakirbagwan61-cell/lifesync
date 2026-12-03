// Calendar routes: pass the signed-in user to the service and shape the response.
// The owner always comes from req.user, which is set by authentication.

export function createCalendarController(calendarService) {
  return {
    async events(req, res) {
      const data = await calendarService.events(req.user, req.validated.query);
      res.status(200).json({ success: true, data });
    },
  };
}
