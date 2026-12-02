// Dashboard routes: pass the signed-in user to the service and shape the response.
// The owner always comes from req.user, which is set by authentication.

export function createDashboardController(dashboardService) {
  const send = (res, data) => res.status(200).json({ success: true, data });

  return {
    async overview(req, res) {
      send(res, await dashboardService.overview(req.user));
    },
    async insights(req, res) {
      send(res, await dashboardService.insights(req.user));
    },
    async charts(req, res) {
      send(res, await dashboardService.charts(req.user));
    },
  };
}
