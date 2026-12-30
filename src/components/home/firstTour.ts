/**
 * THE FIRST-TIME TOUR of the production page: which steps, who gets it, and when. FirstTour.tsx draws it.
 *
 * It opens by itself once, for somebody whose first production has just got its first cue. An empty
 * production is no place for it (Take, Out and Preview have nothing to act on), so there the rundown's
 * own empty state says what to do first.
 */

/** This browser's one note: 'new' for somebody who had no production when the note was first written,
 *  'done' once they saw or skipped the tour, or had productions already. */
export const TOUR_KEY = 'noacg-first-tour';
export type TourNote = 'new' | 'done';

export interface TourStep {
  id: 'rundown' | 'panel' | 'take' | 'publish' | 'link' | 'setup';
  /** What is ringed: the first of these that is on screen. */
  targets: readonly string[];
  title: string;
  text: string;
}

const byTest = (id: string) => `[data-testid="${id}"]`;

export const TOUR_STEPS: readonly TourStep[] = [
  { id: 'rundown', targets: ['.pd-rundown'], title: 'Your rundown', text: 'Everything you can put on air. Select a cue to see it in Preview, and press + Add for more.' },
  { id: 'panel', targets: ['.pd-editor'], title: 'The cue\'s panel', text: 'The selected cue opens here. Change its text, its look and more.' },
  { id: 'take', targets: [byTest('production-verbs')], title: 'On air and off', text: 'TAKE puts the selected graphic on air, and Out removes it.' },
  { id: 'publish', targets: [byTest('production-publish')], title: 'Go online', text: 'Publish puts your show online, with a free account.' },
  { id: 'link', targets: [byTest('production-status')], title: 'Into OBS, vMix or CasparCG', text: 'After publishing, the link for OBS and the switches for vMix and CasparCG are here.' },
  { id: 'setup', targets: [byTest('production-setup')], title: 'Everything else', text: 'Practice, data and export are in Setup, and so is this tour.' },
];

/** What to write at the start, or null while it cannot be known: an account whose library is still
 *  arriving looks like one with nothing in it. */
export function firstNote(f: { note: string | null; productions: number; arriving: boolean }): TourNote | null {
  if (f.note !== null) return null;
  if (f.productions > 0) return 'done';
  return f.arriving ? null : 'new';
}

export interface TourFacts {
  /** The production page itself on Playout: no dock, phone page, practice, Data or Interaction. */
  onPlayout: boolean;
  /** Something is up, as far as this page can know: a graphic, a clip, a send on its way. */
  up: boolean;
  /** What is up cannot be read now: just published, reloading, offline, a silent Bridge. */
  unknown: boolean;
  /** A Take reaches others: published, a player on, or a cue that is not a graphic. Without it a Take is
   *  a rehearsal on this page alone. */
  reaches: boolean;
}

/** Whether it opens by itself. */
export function tourStarts(f: TourFacts & { note: string | null; productions: number; cues: number; team: boolean; arriving: boolean }): boolean {
  return f.note === 'new' && f.onPlayout && !f.up && !f.unknown && !f.reaches
    && f.productions === 1 && f.cues > 0 && !f.team && !f.arriving;
}

/** What an open tour does. Unknown is judged first and only hides it: the first draws after a publish
 *  still hold the marks of a rehearsal, and the tour goes on once the live state is read. */
export function tourNow(f: TourFacts): 'show' | 'hide' | 'end' {
  if (!f.onPlayout) return 'end';
  if (f.unknown) return 'hide';
  return f.up && f.reaches ? 'end' : 'show';
}

export interface Box { left: number; top: number; right: number; bottom: number }
const GAP = 14;
const EDGE = 8;
const meets = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** Where the card stands: beside what it points at, inside the window, and never over a box in `clear`
 *  (what sends to air). Null when there is no such place. */
export function placeCard(target: Box, card: { width: number; height: number }, view: { width: number; height: number }, clear: readonly Box[]): { left: number; top: number } | null {
  const midX = (target.left + target.right - card.width) / 2;
  const maxX = view.width - card.width - EDGE;
  const maxY = view.height - card.height - EDGE;
  const inX = (x: number) => Math.max(EDGE, Math.min(maxX, x));
  const inY = (y: number) => Math.max(EDGE, Math.min(maxY, y));
  const places = [
    ...[midX, target.right - card.width, target.left].map((x) => ({ left: inX(x), top: target.bottom + GAP })),
    ...[target.top, (target.top + target.bottom - card.height) / 2].map((y) => ({ left: target.left - card.width - GAP, top: inY(y) })),
    { left: target.right + GAP, top: inY(target.top) },
    { left: inX(midX), top: target.top - card.height - GAP },
  ];
  // A target that fills a phone's screen leaves no side: the card then stands inside it, low or high.
  const inside = [inY(target.bottom - card.height - GAP), inY(target.top + GAP), maxY, EDGE].map((top) => ({ left: inX(midX), top }));
  const free = (p: { left: number; top: number }, over: readonly Box[]) => {
    const box = { left: p.left, top: p.top, right: p.left + card.width, bottom: p.top + card.height };
    return p.left >= EDGE && p.left <= maxX && p.top >= EDGE && p.top <= maxY && !over.some((o) => meets(box, o));
  };
  return places.find((p) => free(p, [target, ...clear])) ?? inside.find((p) => free(p, clear)) ?? null;
}
