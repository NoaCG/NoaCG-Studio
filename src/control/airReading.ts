// WHAT A PAGE SAYS OF AIR BEFORE IT HAS READ IT (#5010). A reloaded page starts with an empty on-air map,
// which is not yet evidence that nothing is on air. Words only: no button or key follows them.

/** After this long without a first reading the page no longer says that it is still looking. */
export const AIR_READ_MS = 10_000;

export type AirUnread = 'checking what is on air' | 'cannot see what is on air';

/** The words in place of "nothing on air", or null once air was read, or where there is nothing to read. */
export function airUnread(page: {
  /** Published, with the cloud configured, and not a practice. */
  asks: boolean;
  /** Read once: a connection lost later has its own words. */
  read: boolean;
  offline: boolean;
  /** The request failed and is asked again. */
  waiting: boolean;
  /** The server knows no such production. */
  missing: boolean;
  /** `AIR_READ_MS` went by. */
  late: boolean;
}): AirUnread | null {
  if (!page.asks || page.read) return null;
  return page.offline || page.waiting || page.missing || page.late ? 'cannot see what is on air' : 'checking what is on air';
}
