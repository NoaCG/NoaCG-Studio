import { useEffect, useRef } from 'react';
import { getAccessToken } from '../../backend/auth';
import { libraryInUse, readBringSlot, writeBringSlot } from '../../model/durableStore';
import { BRING_KEY, bootBring, readBringNote, readBringStash, type BringNote } from './bringOnSignIn';

// THE BRING NOTE'S LIFETIME (bringOnSignIn.ts), kept light so the app shell can hold it without the
// package code: App reads it once per page load, whatever the route, and forgets it when the sign-in
// dialog closes with no session. A note that waited on a route the production page never reached
// could otherwise be found by a later, plain sign-in.

let booted = false;
let pending: BringNote | null = null;
/** The production a bring just made that should publish when its page opens. */
let publishOnOpen: string | null = null;

const readNote = (): BringNote | null => {
  try { return readBringNote(sessionStorage.getItem(BRING_KEY)); } catch { return null; }
};

/** Forget this tab's note, and the saved production only while it is still that note's: the slot
 *  is shared, and another tab may have filled it since. */
export function dropBringNote(note: BringNote): void {
  try { sessionStorage.removeItem(BRING_KEY); } catch { /* nothing to drop */ }
  void clearBringSlotFor(note.token);
}

export async function clearBringSlotFor(token: string): Promise<void> {
  try {
    if (readBringStash(await readBringSlot(), token)) await writeBringSlot(null);
  } catch { /* left for the next bring to overwrite */ }
}

/** This page load's bring: an account library's load back on the noted production keeps it until
 *  the install starts; every other load forgets it. */
export function pendingBring(): BringNote | null {
  if (!booted) {
    booted = true;
    const note = readNote();
    if (note) {
      pending = bootBring({ note, library: libraryInUse(), hash: window.location.hash });
      if (!pending) dropBringNote(note);
    }
  }
  return pending;
}

/** The install is starting: spend the note, so a reload in the middle cannot make a second copy. */
export function spendBring(): void {
  pending = null;
  try { sessionStorage.removeItem(BRING_KEY); } catch { /* nothing to spend */ }
}

export function setPublishOnOpen(showId: string): void {
  publishOnOpen = showId;
}

/** Whether the production now opening was brought by a Publish press; answers true once. */
export function takePublishOnOpen(showId: string): boolean {
  if (publishOnOpen !== showId) return false;
  publishOnOpen = null;
  return true;
}

/**
 * Mounted once beside the sign-in dialog. Reads this page load's note, and forgets the note a closed
 * dialog was opened for when no session came of it. Asked of the auth client rather than the render's
 * status, because the dialog also closes itself the moment a session lands; and only that same note,
 * so a bring pressed again while the check runs is kept.
 */
export function useBringNoteLifetime(signInOpen: boolean): void {
  pendingBring();
  const wasOpen = useRef(signInOpen);
  useEffect(() => {
    const closed = wasOpen.current && !signInOpen;
    wasOpen.current = signInOpen;
    if (!closed) return;
    const note = readNote();
    if (!note) return;
    void getAccessToken().catch(() => null).then((token) => {
      if (!token && readNote()?.token === note.token) dropBringNote(note);
    });
  }, [signInOpen]);
}
