// PICKING BUTTONS OF COMPANION FOR A PAGE (docs/work-specs/dashboard-pages/companion-rules.md B2 and B3): what is chosen, in
// what order, and which buttons' words were seen to change, over every reading of Companion's pages while the
// picker is open. Pure: runs in Node (scripts/companion-pick.test.mjs).

import type { CompanionControlV1 } from '../model/controlCue';
import { buttonName } from './companionSend.ts';
import type { CompanionPageWire, CompanionPlaceWire } from './playoutProtocol';

interface SeenButton extends CompanionPlaceWire {
  text: string;
  pageName: string;
  /** Its words changed while it was in view. */
  changes: boolean;
}

export interface CompanionPick {
  seen: ReadonlyMap<string, SeenButton>;
  /** In the order they were chosen. */
  chosen: readonly string[];
}

export const NO_PICK: CompanionPick = { seen: new Map(), chosen: [] };
export const placeKey = (b: CompanionPlaceWire): string => `${b.page}/${b.row}/${b.column}`;

/** One reading of a page: its buttons as they are now. One that is gone is let go of. */
export function pickRead(pick: CompanionPick, page: CompanionPageWire): CompanionPick {
  const seen = new Map([...pick.seen].filter(([, b]) => b.page !== page.page));
  for (const { row, column, text } of page.buttons) {
    const place = { page: page.page, row, column };
    const before = pick.seen.get(placeKey(place));
    seen.set(placeKey(place), { ...place, text, pageName: page.name, changes: !!before && (before.changes || before.text !== text) });
  }
  return { seen, chosen: pick.chosen.filter((key) => seen.has(key)) };
}

export const pickToggle = (pick: CompanionPick, key: string): CompanionPick =>
  ({ ...pick, chosen: pick.chosen.includes(key) ? pick.chosen.filter((k) => k !== key) : pick.seen.has(key) ? [...pick.chosen, key] : pick.chosen });

/** The chosen buttons whose words change by themselves, by name. */
export const pickChanging = (pick: CompanionPick): string[] => pick.chosen.flatMap((key) => { const b = pick.seen.get(key)!; return b.changes ? [buttonName({ ...b, name: b.text })] : []; });

/** The cues of the chosen buttons. */
export const pickCues = (pick: CompanionPick, address: string): { label: string; control: CompanionControlV1 }[] => pick.chosen.map((key) => {
  const { text: name, changes, page, row, column, pageName } = pick.seen.get(key)!;
  const control: CompanionControlV1 = { v: 1, kind: 'companion', address, page, row, column, name, pageName, ...(changes ? { anyName: true } : {}) };
  const label = buttonName(control);
  return { label: name ? label : label.charAt(0).toUpperCase() + label.slice(1), control };
});
