// How the HTTP server treats slow requests, and how it stops.
export const REQUEST_TIMEOUT_MS = 30_000; // to receive a whole request
export const HEADERS_TIMEOUT_MS = 10_000; // to receive its headers
export const SHUTDOWN_GRACE_MS = 5_000; // for requests in progress to finish
export const SHUTDOWN_TIMEOUT_MS = 10_000; // after this the process ends whatever happens

const IDLE_SWEEP_MS = 50;

export function applyServerTimeouts(server) {
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
}

// Stops accepting connections and resolves when the requests in progress have been answered.
// Connections still open after `graceMs` are cut.
export function closeServer(server, { graceMs = SHUTDOWN_GRACE_MS } = {}) {
  return new Promise((resolve, reject) => {
    // A kept-alive connection becomes idle only after its answer, so look again until all are gone.
    const sweep = setInterval(() => server.closeIdleConnections(), IDLE_SWEEP_MS);
    const cut = setTimeout(() => server.closeAllConnections(), graceMs);
    server.close((error) => {
      clearInterval(sweep);
      clearTimeout(cut);
      if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
      else resolve();
    });
  });
}

// Closes the server first and the data store second, so that no request loses its storage.
export async function shutDown({ server, store, graceMs }) {
  await closeServer(server, { graceMs });
  await store.close();
}
