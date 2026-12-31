// WHAT THE PHONE PAGE DRAWS (docs/work-specs/dashboard-pages/phone-rules.md): the pins, or one page of the
// dashboard read as if its buttons were the pins. Only what is drawn comes from here; a press is the phone's own
// (./phonePresses.ts), whichever of the two it draws.
//
// Runtime imports carry `.ts`, so scripts/phone-page.test.mjs runs this in Node.

import type { DashboardPage } from '../model/dashboardPages';
import type { Show } from '../model/shows';
import { pinnedGraphicsOf, pinnedItemsOf, type PinnedItem } from '../model/profile.ts';
import { pageLocal } from '../model/practicePage.ts';
import { isGraphicCue } from '../model/controlCue.ts';

/** The pins, picked on purpose. */
export const PINS = 'pinned';

export interface PhonePins {
  /** The graphics that have a card, by name, and the cues and folders that are drawn beside them. */
  graphics: string[];
  items: PinnedItem[];
  /** It holds something that only the computer runs. */
  more: boolean;
}

/** The pages that a phone can draw: none while the dashboard is off, and no page without a button. */
export const phonePages = (show: Pick<Show, 'dashboard' | 'dashboardPages'>): DashboardPage[] =>
  show.dashboard ? (show.dashboardPages ?? []).filter((p) => p.groups.some((g) => g.buttons.length > 0)) : [];

/** The page to draw, or null for the pins. `picked`: a page's id, `PINS`, or null where nobody picked. */
export function phonePage(show: Pick<Show, 'dashboard' | 'dashboardPages' | 'profile'>, picked: string | null): DashboardPage | null {
  if (picked === PINS) return null;
  const pages = phonePages(show);
  const pinned = pinnedGraphicsOf(show.profile).length > 0 || pinnedItemsOf(show.profile).length > 0;
  return pages.find((p) => p.id === picked) ?? (pinned ? null : (pages[0] ?? null));
}

/** What the phone draws of a page (T2), or of the pins. */
export function phonePins(show: Pick<Show, 'cues' | 'graphics' | 'profile'>, page: DashboardPage | null): PhonePins {
  if (!page) return { graphics: pinnedGraphicsOf(show.profile), items: pinnedItemsOf(show.profile), more: false };
  const graphics = new Set<string>(), cues = new Set<string>();
  let more = false;
  for (const b of page.groups.flatMap((g) => g.buttons)) {
    if (b.kind === 'control') {
      const name = show.graphics.find((g) => g.id === b.target)?.name;
      if (name !== undefined) graphics.add(name);
      continue;
    }
    const cue = b.kind === 'cue' ? show.cues?.find((c) => c.id === b.target) : undefined;
    if (cue && isGraphicCue(cue)) cues.add(cue.id);
    // A button whose cue was removed is nothing that the computer has more of.
    else if (cue || b.kind !== 'cue') more = true;
  }
  return { graphics: [...graphics], items: [...cues].map((id) => ({ kind: 'cue', id })), more };
}

const key = (showId: string) => `spx-gfx-phone-page:${showId}`;

/** What was picked on this phone for this show. */
export function readPhonePick(showId: string): string | null {
  try {
    return pageLocal().getItem(key(showId));
  } catch {
    return null;
  }
}

export function writePhonePick(showId: string, picked: string): void {
  try {
    pageLocal().setItem(key(showId), picked);
  } catch {
    // No room, or no storage: it lasts until the page is closed.
  }
}
