// Data management routes: pass the signed-in session to the service and shape the response.
// The owner always comes from req.session, which is set by authentication.

export function createDataController(dataService) {
  const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

  return {
    async sample(req, res) {
      send(res, await dataService.loadSample(req.session), 201);
    },
    async reset(req, res) {
      send(res, await dataService.reset(req.session, req.validated.body));
    },
    async import(req, res) {
      send(res, await dataService.importData(req.session, req.validated.body), 201);
    },
  };
}
