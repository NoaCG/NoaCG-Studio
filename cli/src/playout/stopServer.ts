import type { Server } from 'node:http';

/** How long an answer already being worked on may still take once the Bridge is told to stop: longer than
 *  any one action's own limit, so a Take is not left half done. */
export const STOP_GRACE_MS = 8000;

/**
 * The way to stop this server, made before it listens. `server.close()` alone waits for every open
 * connection, and a browser holds spare ones it has sent nothing on, which Node does not count as idle.
 * So a stop closes every connection as soon as no request is being answered, or after the grace.
 */
export function stopper(server: Server, graceMs = STOP_GRACE_MS): (done: () => void) => void {
  let answering = 0;
  let stopping = false;
  const closeUnused = () => {
    if (stopping && answering === 0) server.closeAllConnections();
  };
  server.on('request', (_req, res) => {
    answering += 1;
    res.once('close', () => {
      answering -= 1;
      closeUnused();
    });
  });
  return (done) => {
    if (stopping) return;
    stopping = true;
    const late = setTimeout(() => server.closeAllConnections(), graceMs);
    server.close(() => {
      clearTimeout(late);
      done();
    });
    closeUnused();
  };
}
