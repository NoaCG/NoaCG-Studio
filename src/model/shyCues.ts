// SHY CUES (docs/work-specs/dashboard-pages/new-button-rules.md S): the cues that one person hides from their own
// rundown, and whether they are hidden now. It is this browser's own, never in the production: nobody else sees
// anything of it, and nothing that happens is changed by it. Pure but for the storage, so
// scripts/shy-cues.test.mjs runs it in Node.

export interface ShyCues {
  ids: readonly string[];
  hide: boolean;
}

const key = (showId: string) => `spx-gfx-shy:${showId}`;

export function readShy(showId: string): ShyCues {
  let saved: Partial<ShyCues> = {};
  try {
    saved = (JSON.parse(localStorage.getItem(key(showId)) ?? '{}') ?? {}) as Partial<ShyCues>;
  } catch {
    // Not readable: nothing is shy.
  }
  return { ids: Array.isArray(saved.ids) ? saved.ids.filter((id) => typeof id === 'string') : [], hide: saved.hide !== false };
}

export function writeShy(showId: string, shy: ShyCues): void {
  try {
    if (shy.ids.length) localStorage.setItem(key(showId), JSON.stringify(shy));
    else localStorage.removeItem(key(showId));
  } catch {
    // No room, or no storage: it lasts until the page is closed.
  }
}

/** `cueIds` made shy, or not any more. The first ones are hidden at once. */
export function markShy(shy: ShyCues, cueIds: readonly string[], on: boolean): ShyCues {
  const ids = [...shy.ids.filter((id) => !cueIds.includes(id)), ...(on ? cueIds : [])];
  return { ids, hide: shy.ids.length ? shy.hide : true };
}

/** The shy cues that are hidden now: none of those that something needs seen (`needed`, S3). */
export function hiddenShy(shy: ShyCues, cues: readonly { id: string }[], needed: (cueId: string) => boolean): ReadonlySet<string> {
  const own = new Set(shy.hide ? shy.ids : []);
  return new Set(own.size ? cues.filter((c) => own.has(c.id) && !needed(c.id)).map((c) => c.id) : []);
}

/** What the switch over the list says: of `shy` cues, `hidden` have no row now. */
export const shySays = (shy: number, hidden: number, hide: boolean): string => (!hide ? `Hide ${shy}` : hidden ? `${hidden} hidden · Show` : 'Shy on');
