// A BRIEF TYPED WHILE SIGNED OUT FOLLOWS ITS VISITOR THROUGH THE SIGN-IN (#3162).
//
// Signing in reloads the page onto the account's library (backend/accountLibrary.ts), and a
// sign-up that waits on a confirmation email comes back in a new tab, so neither React state nor
// sessionStorage would keep it. The note is one plain localStorage key, written only in the
// signed-out workspace, and dropped after an hour so a brief left on a shared computer does not
// turn up the next day. The page after the sign-in decides ONCE whether to take it back
// (`decideResume`); a page that does not resume it drops it.

import { useEffect, type RefObject } from 'react';
import { libraryAccount } from '../../../model/accountScope';

const KEY = 'spx-gfx-ai-brief-carry';
const KEEP_MS = 60 * 60 * 1000;

/** The noted brief, if one was noted within the hour. Reading does not spend it. */
export function carriedBrief(now = Date.now()): string | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const note = JSON.parse(raw) as { brief?: unknown; at?: unknown };
    if (typeof note.brief !== 'string' || !note.brief.trim()) return null;
    if (typeof note.at !== 'number' || now - note.at > KEEP_MS || now < note.at) return null;
    return note.brief;
  } catch {
    return null;
  }
}

/**
 * Note the brief as typed so far; an empty brief removes the note. Only the signed-out workspace
 * notes: a signed-in visitor whose session lapsed signs back in without a reload, and their brief
 * never left the box. Re-noting the same text keeps its time, so the hour is real.
 */
export function noteBrief(brief: string): void {
  if (libraryAccount() !== null) return;
  try {
    if (!brief.trim()) localStorage.removeItem(KEY);
    else if (carriedBrief() !== brief) localStorage.setItem(KEY, JSON.stringify({ brief, at: Date.now() }));
  } catch {
    // This browser cannot remember it; the sign-in still works.
  }
}

/** Forget the note. */
function dropCarriedBrief(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to drop.
  }
}

let decided = false;
let resumed: string | null = null;

/**
 * Called once the page knows it is signed in: `canResume` says the wizard stands where a returning
 * visitor would (fresh, on Entry, not opened for a design link or a production). The first call
 * per page decides; the note is spent either way, and a resumed brief waits for the step to take.
 */
export function decideResume(canResume: boolean): boolean {
  if (decided) return false;
  decided = true;
  const brief = carriedBrief();
  dropCarriedBrief();
  resumed = canResume ? brief : null;
  return resumed !== null;
}

/** The brief `decideResume` took back, handed to the step once. */
export function takeResumedBrief(): string | null {
  const brief = resumed;
  resumed = null;
  return brief;
}

/**
 * The step's half: note `brief` while signed out (null when signed in, so nothing is written), and
 * when a resumed brief opened the step, put the cursor in the box with the section in view.
 */
export function useNoteBrief(
  brief: string | null,
  resumed: string | null,
  box: RefObject<HTMLTextAreaElement | null>,
  head: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (brief !== null) noteBrief(brief);
  }, [brief]);
  useEffect(() => {
    if (!resumed) return;
    box.current?.focus({ preventScroll: true });
    head.current?.scrollIntoView({ block: 'start' });
  }, [resumed, box, head]);
}
