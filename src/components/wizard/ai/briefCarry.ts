// A BRIEF TYPED WHILE SIGNED OUT FOLLOWS ITS VISITOR THROUGH THE SIGN-IN (#3162).
//
// Signing in reloads the page onto the account's library (backend/accountLibrary.ts), and a
// sign-up that waits on a confirmation email comes back in a new tab, so neither React state nor
// sessionStorage would keep it. The note is one plain localStorage key, written only while the
// visitor is signed out, read once after the sign-in, and dropped after an hour so a brief left
// on a shared computer does not turn up the next day.

const KEY = 'spx-gfx-ai-brief-carry';
const KEEP_MS = 60 * 60 * 1000;

/** Note the brief as typed so far; an empty brief removes the note. */
export function noteBrief(brief: string, now = Date.now()): void {
  try {
    if (brief.trim()) localStorage.setItem(KEY, JSON.stringify({ brief, at: now }));
    else localStorage.removeItem(KEY);
  } catch {
    // This browser cannot remember it; the sign-in still works.
  }
}

/** The carried brief, if one was noted within the hour. Reading does not spend it. */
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

/** Spend the note: the brief is back in the box. */
export function dropCarriedBrief(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to drop.
  }
}
