import { HttpError } from '../utils/httpError.js';

const TEMPORARY_NOTICE = 'Temporary storage: all data is lost when the server restarts';

// GET /api/health: reports whether the server and its storage are working.
export function createHealthController(store) {
  return async function getHealth(_req, res) {
    res.set('Cache-Control', 'no-store');

    if (!(await store.isReady())) {
      throw new HttpError(503, 'STORAGE_UNAVAILABLE', 'Storage is not available');
    }

    res.json({
      success: true,
      data: {
        status: 'ok',
        storage: store.kind,
        persistent: store.persistent,
        ...(store.persistent ? {} : { notice: TEMPORARY_NOTICE }),
        uptime: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      },
    });
  };
}
