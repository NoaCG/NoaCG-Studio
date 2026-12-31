// PICKING BUTTONS OF COMPANION FOR A PAGE (docs/work-specs/dashboard-pages/companion-rules.md B2 and B3): what is chosen, in
// what order, and which buttons' words are seen to change by themselves, over every reading of Companion's pages
// while the picker is open. Pure: runs in Node (scripts/companion-pick.test.mjs).

import type { CompanionControlV1 } from '../model/controlCue';
import { buttonName } from './companionSend.ts';
import type { CompanionPageWire, CompanionPlaceWire } from './playoutProtocol';

/** So often its words must change in one view of its page: once is somebody who gives it another name. */
const CHANGES_BY_ITSELF = 2;

interface SeenButton extends CompanionPlaceWire {
  text: string;
  pageName: string;
  /** How often its words changed in one view of the page: at `CHANGES_BY_ITSELF` that is settled. */
  changes: number;
}

export interface CompanionPick {
  seen: ReadonlyMap<string, SeenButton>;
  /** The place, and what stood there when it was chosen: that is the button somebody means. In the order they were chosen. */
  chosen: ReadonlyMap<string, SeenButton>;
}

export const NO_PICK: CompanionPick = { seen: new Map(), chosen: new Map() };
export const placeKey = (b: CompanionPlaceWire): string => `${b.page}/${b.row}/${b.column}`;

/** One reading of a page. `again`: it was in view since the reading before. A page with another name is another page,
 *  so what was chosen on it is let go of, as is a button that is gone. */
export function pickRead(pick: CompanionPick, page: CompanionPageWire, again: boolean): CompanionPick {
  const seen = new Map([...pick.seen].filter(([, b]) => b.page !== page.page));
  for (const { row, column, text } of page.buttons) {
    const place = { page: page.page, row, column };
    const was = pick.seen.get(placeKey(place));
    const before = was?.pageName === page.name ? was : undefined;
    const count = before && (again || before.changes >= CHANGES_BY_ITSELF) ? before.changes : 0;
    seen.set(placeKey(place), { ...place, text, pageName: page.name, changes: count + (again && before && before.text !== text ? 1 : 0) });
  }
  return { seen, chosen: new Map([...pick.chosen].filter(([key, b]) => seen.get(key)?.pageName === b.pageName)) };
}

export function pickToggle(pick: CompanionPick, key: string): CompanionPick {
  const chosen = new Map(pick.chosen);
  const now = pick.seen.get(key);
  if (!chosen.delete(key) && now) chosen.set(key, now);
  return { ...pick, chosen };
}

const byItself = (pick: CompanionPick, key: string) => (pick.seen.get(key)?.changes ?? 0) >= CHANGES_BY_ITSELF;

/** The chosen buttons whose words change by themselves: the name they were chosen by, and what they say now, so that a
 *  button that somebody put another in the place of can be told from a clock. */
export const pickChanging = (pick: CompanionPick): string[] => [...pick.chosen].flatMap(([key, b]) => {
  const now = pick.seen.get(key)!;
  return byItself(pick, key) ? [`${buttonName({ ...b, name: b.text })}${now.text === b.text ? '' : ` (now ${buttonName({ ...now, name: now.text })})`}`] : [];
});

/** The cues of the chosen buttons. */
export const pickCues = (pick: CompanionPick, address: string): { label: string; control: CompanionControlV1 }[] => [...pick.chosen].map(([key, { text: name, page, row, column, pageName }]) => {
  const control: CompanionControlV1 = { v: 1, kind: 'companion', address, page, row, column, name, pageName, ...(byItself(pick, key) ? { anyName: true } : {}) };
  const label = buttonName(control);
  return { label: name ? label : label.charAt(0).toUpperCase() + label.slice(1), control };
});
