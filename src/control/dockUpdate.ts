// UPDATE IN THE LIVE DOCK (docs/work-specs/obs-scene-operations/spec.md AC-12): which on-air cue's
// saved text is offered to be sent, in what words, and when. The dock types nothing: the text was saved
// on another screen, and the press is the page's own Update for the cue that is on air.
//
// ONE PLACE, for one cue at a time: a line on every row would double a long list, and one that came and
// went would move the Takes under it. The place names its cue.
//
// Plain functions over a clock: scripts/dock-update.test.mjs runs it in Node.

import type { AirUnread } from './airReading.ts';

/** A saved text is offered once it has stood this long: a pause while typing saves half a name. */
export const DOCK_UPDATE_SETTLED_MS = 3_000;
/** A button that has come to mean another cue answers no press for this long. */
export const DOCK_UPDATE_NEW_MS = 1_000;
const LONGEST = 40;

/** An on-air cue whose saved text differs from what its graphic was last sent. */
export interface WaitingCue {
  graphic: string;
  cueId: string;
  label: string;
  /** The fields that differ, in the graphic's own words and order, with the saved values. */
  fields: readonly { key: string; label: string; value: string }[];
  /** The fields that a press on air moves (a goal, a plus). */
  figures: ReadonlySet<string>;
  /** Another place, size or style is asked for, and the text can be meant for it. */
  place: boolean;
  /** A list of the dashboard filled it from another row, figures too: the texts alone would mix the two (list-rules.md L4). */
  row?: boolean;
}

export const ROW_WAITS = 'Another row is chosen. Use Update all on the dashboard.';

export interface DockUpdateOffer {
  graphic: string;
  cueId: string;
  label: string;
  says: string;
  /** The texts it stands for, and all that its press sends. */
  texts: Readonly<Record<string, string>>;
  can: boolean;
  /** Others that wait behind it. */
  more: number;
}

const textsOf = (cue: WaitingCue) => cue.fields.filter((f) => !cue.figures.has(f.key));

/** What must stand still before it is offered. A figure counts only where nothing but figures differs: a
 *  goal says nothing about a text still being typed, and must not take a finished one away (#5053). */
const settlesOn = (cue: WaitingCue): string => {
  const texts = textsOf(cue);
  return JSON.stringify([cue.graphic, cue.place, (cue.place || texts.length > 0 ? texts : cue.fields).map((f) => [f.key, f.value])]);
};

/** What an Update of it would send, in words; or why it is not the dock's to send. A figure that
 *  differs can be a goal of another screen whose save has not arrived, so it is never sent. */
function wordsOf(cue: WaitingCue): { says: string; texts: Record<string, string>; can: boolean } {
  const fields = textsOf(cue);
  if (cue.place) return { says: 'Place, size or style differs. Use the production page.', texts: {}, can: false };
  if (cue.row) return { says: ROW_WAITS, texts: {}, can: false };
  if (fields.length === 0) return { says: `${cue.fields[0].label} differs. Use the production page.`, texts: {}, can: false };
  const texts = Object.fromEntries(fields.map((f) => [f.key, f.value]));
  if (fields.length > 1) return { says: `${fields.length} texts changed`, texts, can: true };
  const [{ label, value }] = fields;
  const text = value.replace(/\s+/g, ' ').trim();
  return { says: !text ? `${label}: empty` : value.trim().includes('\n') || text.length > LONGEST ? `${label} changed` : `${label}: ${text}`, texts, can: true };
}

/** What the place says while it offers nothing (#5054). `waiting`: null while air is not known, which
 *  `unread` says as the rest of the page does. A figure is no text: a goal's own save always comes a moment
 *  after it. */
export function noOfferWords(waiting: readonly WaitingCue[] | null, unread: AirUnread | null = null): string {
  if (!waiting) return unread === 'checking what is on air' ? 'Checking what is on air' : 'Cannot see what is on air';
  return waiting.some((c) => textsOf(c).length > 0) ? 'A changed text waits' : 'No changed text to send';
}

/** What stands in the place now, read at every draw. `airKnown`: when that turns, every text waits its three
 *  seconds again: the page hears of air before it has read what it missed, and its copy of the show may be
 *  older still. */
export function createDockUpdates(now: () => number): (waiting: readonly WaitingCue[], airKnown?: boolean) => DockUpdateOffer | null {
  let knew = true;
  /** What each cue waits with, and since when. */
  let since = new Map<string, { text: string; at: number }>();
  let shown: { cueId: string; at: number } | null = null;
  return (waiting, airKnown = true) => {
    const t = now();
    if (airKnown !== knew) since = new Map();
    knew = airKnown;
    since = new Map(
      waiting.map((c) => {
        const text = settlesOn(c);
        const was = since.get(c.cueId);
        return [c.cueId, was?.text === text ? was : { text, at: t }];
      }),
    );
    const ready = waiting.filter((c) => t - since.get(c.cueId)!.at >= DOCK_UPDATE_SETTLED_MS);
    // One that has something to send goes before one that has not. The one in the place keeps it among
    // those: nothing else comes under a pointer on its way there.
    const sendable = ready.filter((c) => wordsOf(c).can);
    const first = sendable.length > 0 ? sendable : ready;
    const cue = first.find((c) => c.cueId === shown?.cueId) ?? first[0];
    if (!cue) {
      shown = null;
      return null;
    }
    if (shown?.cueId !== cue.cueId) shown = { cueId: cue.cueId, at: t };
    const { says, texts, can } = wordsOf(cue);
    return { graphic: cue.graphic, cueId: cue.cueId, label: cue.label, says, texts, can: can && t - shown.at >= DOCK_UPDATE_NEW_MS, more: ready.length - 1 };
  };
}
