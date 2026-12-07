// The titles of the lines db-push leaves in Actions for the 30-minute retry of held migrations
// (L7; scripts/held-retry.mjs reads them). Their own file so the retry's cheap gate job checks out
// and loads two small files, not db-push and its imports.

/** db-push left work a later run may finish with nobody acting: files still held after a clean
 *  push, a lock it could not get, a project that did not answer. Its message is one JSON object,
 *  `{ ref, why, held, alarm }`. */
export const RETRY_TITLE = 'Migrations to retry';

/** Every other ending: applied, up to date, refused, or a failed push, which need a person or
 *  nothing. A run with neither line never got as far as db-push. */
export const SETTLED_TITLE = 'Migrations settled';
