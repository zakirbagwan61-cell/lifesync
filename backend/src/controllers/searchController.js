// Search routes: pass the signed-in user to the service and shape the response.
// The owner always comes from req.user, which is set by authentication. The search text is not
// repeated in the response, because it may be a full document number.

export function createSearchController(searchService) {
  return {
    async search(req, res) {
      const data = await searchService.search(req.user, req.validated.query);
      res.status(200).json({ success: true, data });
    },
  };
}
