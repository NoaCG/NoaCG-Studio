// What a save that does not fit says, and what to do about it. On the reserve copy (accountScope.ts)
// the library is whole and out of reach, so deleting something there helps nobody, and with sync on
// could delete it from the account (#5406).
import { onReserveCopy } from './accountScope.ts';

/** Safari, and every browser on an iPhone or iPad: a page kept for the Back button can hold the
 *  database until the browser is quit (#5377). Chromium names its frozen version, 537.36. */
export const HELD_BY_ANOTHER_PAGE = typeof navigator !== 'undefined' && /AppleWebKit\/(?!537\.36)/.test(navigator.userAgent ?? '');

export const LIBRARY_NOT_OPEN = `Your saved library did not open, so this page has only a small reserve to save in, and this did not fit. The library itself is not lost. Export what you want to keep from this page, then ${
  HELD_BY_ANOTHER_PAGE ? 'quit this browser and open it again (on iPhone or iPad, swipe it away first)' : 'reload it'}.`;

/** `words` where a full storage is what it says. */
export const storageFull = (words: string): string => (onReserveCopy() ? LIBRARY_NOT_OPEN : words);
/** The advice to make room and try again, where that can work. */
export const ifRoomHelps = (advice: string): string => (onReserveCopy() ? '' : advice);
