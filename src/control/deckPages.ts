// THE PAGES OF THE DASHBOARD FOR A STREAM DECK (docs/work-specs/dashboard-pages/deck-rules.md;
// docs/work-specs/hardware-panel-control/protocol.md §11): what each button says to a panel's key, and how
// the page judges a press of one before the button's own function runs it.
//
// What a button is and offers comes from the same readers as the button on the page (./buttonPress.ts,
// ./quickButton.ts, ./listButton.ts), so a key and its button cannot disagree. No I/O here:
// ./panelRelay.ts carries it. A press travels as a graphic action, whose bounds the relay knows: its
// target is `page:<id>`, its capability the button's id.
//
// Runtime imports carry `.ts`, so scripts/deck-pages.test.mjs runs this in Node.

import { pointKey, toPreview, type DashboardButton, type DashboardPage } from '../model/dashboardPages.ts';
import { BUTTON_COLORS, buttonState, type ButtonFacts, type ButtonOffer, type ButtonState } from './buttonPress.ts';
import type { BoardVerbState, OnPreview } from './boardVerbs';
import type { ListState } from './listButton';
import type { ActionPress, PressDone } from './panelActions';
import { quickPart, quickState, type QuickGraphic } from './quickButton.ts';
import { stepOfButton } from './quickControls.ts';
import { TAKE_BOUNCE_MS } from './takeBounce.ts';

export const DECK_PAGE = 'page:';
export const PRESSED_TWICE = 'pressed twice at once, so it went once';
export const BUTTON_GONE = 'that button is no longer on the page';
/** At most this many pages, and buttons of one page, go to a panel (`more` says so). */
export const DECK_PAGES_MAX = 100;
export const DECK_BUTTONS_MAX = 128;
/** One message holds at most this many UTF-8 bytes of pages, or one page. */
export const DECK_MAX_BYTES = 64 * 1024;
/** A name longer than a key can show is cut. */
const WORDS_MAX = 80;

/** One button as a key shows it. */
export interface DeckButton {
  id: string;
  kind: 'cue' | 'folder' | 'figure' | 'control' | 'list' | 'verb' | 'newer';
  name: string;
  /** The graphic, where the name is a control's. */
  of?: string;
  /** A figure's value, or a list's choice. */
  value?: string;
  word?: string;
  /** Its own colour, `#rrggbb`, while it may show. */
  color?: string;
  look: ButtonState['look'] | 'on';
  /** A cue or a folder: what a press does. */
  offer?: ButtonOffer;
  /** A cue or a folder whose press puts it on PREVIEW and sends nothing: its id. It has no `offer`. */
  picks?: string;
  /** A cue or a folder, once one press of the show goes to PREVIEW: where a press of this one goes (preview-rules.md P2). */
  goes?: 'air' | 'preview';
  /** It is what is on PREVIEW. */
  preview?: true;
  /** Take, Out or another verb, and the id of what it is about, whose name is its `value`. */
  verb?: string;
  about?: string;
  /** Why a press would do nothing now. */
  refused?: string;
  /** A figure's step. */
  by?: number;
  /** Every press of it counts, as a figure's does: a second one at once is no double tap. */
  counts?: true;
}

export interface DeckPage {
  id: string;
  name: string;
  buttons: DeckButton[];
  /** It has more buttons than are sent. */
  more?: true;
}

export interface DeckPages {
  pages: DeckPage[];
  /** What a press of each button is, by its id: the same text, the same press (K4). Never sent. */
  does: ReadonlyMap<string, string>;
  /** What each points at. Never sent. */
  targets: ReadonlyMap<string, string>;
  /** What a double tap on a button that does not count would do twice. Never sent. */
  once: ReadonlyMap<string, string>;
  /** What each *Take* is about, what that holds (a folder's cues), and whether it was grey. Never sent. */
  takes: ReadonlyMap<string, { about: string | null; holds: string | null; grey: boolean }>;
}

export const NO_DECK: DeckPages = { pages: [], does: new Map(), targets: new Map(), once: new Map(), takes: new Map() };

export interface DeckReaders {
  facts: (b: Pick<DashboardButton, 'kind' | 'target'>) => ButtonFacts;
  quick: (graphicId: string) => QuickGraphic | undefined;
  list: (b: DashboardButton) => ListState;
  verb: (verb: string) => BoardVerbState;
  /** What the page has on PREVIEW. */
  preview: OnPreview | null;
  /** Up reaches an output: only then is it red. */
  live: boolean;
}

const cut = (text: string) => (text.length > WORDS_MAX ? `${text.slice(0, WORDS_MAX - 1)}…` : text);
const part = <K extends string>(key: K, value: string | null | undefined): { [P in K]?: string } => (value ? ({ [key]: cut(value) } as { [P in K]?: string }) : {});
const nothing = async (): Promise<PressDone> => ({ outcome: 'refused' });

/** One button, and what a press of it is. */
function deckButton(b: DashboardButton, r: DeckReaders, picks: boolean, marked: boolean): { shows: DeckButton; does: string; once: string | null } {
  const own = b.color ? { color: BUTTON_COLORS[b.color] } : {};
  if (b.kind === 'control') {
    const g = r.quick(b.target);
    const s = quickState(g, b);
    const figure = s.kind === 'figure';
    const { key, about, set, counts } = quickPart(g, b, figure ? 1 : 0, nothing);
    return {
      shows: {
        id: b.id,
        kind: figure ? 'figure' : 'control',
        name: cut(s.name || s.graphic || s.word),
        ...(s.name ? part('of', s.graphic) : {}),
        ...part('value', s.figure?.value),
        ...part('word', s.word),
        look: s.kind === 'gone' ? 'gone' : s.on ? 'on' : 'off',
        ...(s.kind === 'gone' ? {} : own),
        ...part('refused', s.refused),
        ...(figure ? { by: stepOfButton(b.by) } : counts ? { counts: true as const } : {}),
      },
      does: JSON.stringify([s.kind, key, about, set ?? null]),
      once: counts ? null : key,
    };
  }
  if (b.kind === 'list') {
    const s = r.list(b);
    const waits = s.waits.length;
    return {
      shows: {
        id: b.id,
        kind: 'list',
        name: cut(s.gone ? s.name : [s.name, b.option].filter(Boolean).join(' ')),
        ...part('value', s.chosen.name),
        ...(s.gone || s.count === null ? {} : { word: waits ? `${waits} to update` : 'Up to date' }),
        look: s.gone ? 'gone' : 'off',
        ...(s.gone ? {} : own),
        ...part('refused', s.refused),
      },
      does: JSON.stringify(['list', pointKey(b), s.waits]),
      once: pointKey(b),
    };
  }
  if (b.kind === 'verb') {
    const s = r.verb(b.target);
    const counts = b.target === 'next';
    return {
      shows: {
        id: b.id,
        kind: 'verb',
        name: cut(s.text),
        ...part('value', s.name),
        look: 'off',
        ...own,
        verb: b.target,
        ...(s.about ? { about: s.about } : {}),
        ...part('refused', s.refused),
        ...(counts ? { counts: true as const } : {}),
      },
      // What a Take is about is judged by itself (`judgeDeck`).
      does: JSON.stringify(['verb', b.target, b.target === 'take' ? null : s.about]),
      once: counts ? null : `${b.target} ${s.about}`,
    };
  }
  const f = r.facts(b);
  const s = buttonState(f);
  const look = s.look === 'air' && !r.live ? 'up' : s.look;
  const goes = marked && look !== 'gone' && (b.kind === 'cue' || b.kind === 'folder') ? { goes: picks ? ('preview' as const) : ('air' as const) } : {};
  const preview = marked && look !== 'gone' && r.preview?.kind === b.kind && r.preview.target === b.target;
  const shown = look === 'off' ? (preview ? 'In preview' : null) : s.word;
  if (picks) {
    return {
      shows: {
        id: b.id,
        kind: b.kind as 'cue' | 'folder',
        name: cut(look === 'gone' ? s.word : f.name),
        ...(look === 'gone' ? {} : part('word', shown)),
        ...part('word', s.under?.title && s.under.word),
        look,
        ...(s.own ? own : {}),
        picks: b.target,
        ...goes,
        ...(preview ? { preview: true as const } : {}),
        ...(f.target === null ? part('refused', s.word) : {}),
      },
      does: JSON.stringify(['preview', b.kind, b.target, f.target]),
      // One cue, another and the first again, however fast: the last press is what is on PREVIEW.
      once: null,
    };
  }
  return {
    shows: {
      id: b.id,
      kind: b.kind === 'cue' || b.kind === 'folder' ? b.kind : 'newer',
      name: cut(look === 'gone' ? s.word : f.name),
      ...(look === 'gone' ? {} : part('word', shown)),
      ...part('word', s.under?.title && s.under.word),
      look,
      ...(s.own ? own : {}),
      ...(s.offer ? { offer: s.offer } : {}),
      ...goes,
      ...(preview ? { preview: true as const } : {}),
      ...part('refused', s.refused ?? (s.offer ? null : s.word)),
    },
    does: JSON.stringify([b.kind, b.target, f.target, s.offer]),
    once: b.target,
  };
}

/** Every page as a panel's keys show it, its buttons in reading order (K1). */
export function deckPages(pages: readonly DashboardPage[], r: DeckReaders): DeckPages {
  const does = new Map<string, string>(), targets = new Map<string, string>(), once = new Map<string, string>(), takes = new Map<string, { about: string | null; holds: string | null; grey: boolean }>();
  const marked = pages.some((p) => p.groups.some((g) => g.buttons.some((b) => toPreview(p, b))));
  return {
    pages: pages.slice(0, DECK_PAGES_MAX).map((p) => {
      const all = p.groups.flatMap((g) => g.buttons);
      const buttons = all.slice(0, DECK_BUTTONS_MAX).map((b) => {
        const made = deckButton(b, r, toPreview(p, b), marked);
        does.set(b.id, made.does);
        targets.set(b.id, b.target);
        if (made.shows.verb === 'take') takes.set(b.id, { about: made.shows.about ?? null, holds: r.preview ? r.facts(r.preview).target : null, grey: made.shows.refused !== undefined });
        if (made.once !== null) once.set(b.id, made.once);
        return made.shows;
      });
      return { id: p.id, name: cut(p.name || 'Untitled page'), buttons, ...(all.length > buttons.length ? { more: true as const } : {}) };
    }),
    does,
    targets,
    once,
    takes,
  };
}

// ── The wire ─────────────────────────────────────────────────────────────────────────────────────

/** One `pages` message. */
export interface DeckMessage {
  av: 2;
  pagesVer: number;
  /** The version this one changes, or null where it starts the whole set anew. */
  base: number | null;
  page: string;
  claim: number;
  /** Every page there is, in order. */
  order: string[];
  /** Where one change needs several messages: which this is, from 0, and of how many. A panel takes them in together. */
  part?: number;
  parts?: number;
  pages: DeckPage[];
}

/** What to send so that a panel at `base` holds `now`: only the pages that differ from `was`, or, with
 *  `was` null, all of them in as many messages as they need. */
export function wireDeck(was: DeckPages | null, now: DeckPages, m: { pagesVer: number; base: number; page: string; claim: number }): DeckMessage[] {
  const before = new Map(was?.pages.map((p) => [p.id, JSON.stringify(p)]));
  const texts = now.pages.map((p) => ({ p, text: JSON.stringify(p) })).filter(({ p, text }) => before.get(p.id) !== text);
  const utf8 = new TextEncoder();
  const parts: DeckPage[][] = [[]];
  let bytes = 0;
  for (const { p, text } of texts) {
    const size = utf8.encode(text).length + 1;
    if (bytes > 0 && bytes + size > DECK_MAX_BYTES) {
      parts.push([]);
      bytes = 0;
    }
    parts[parts.length - 1].push(p);
    bytes += size;
  }
  const order = now.pages.map((p) => p.id);
  return parts.map((pages, i) => ({ av: 2, pagesVer: m.pagesVer, base: was ? m.base : null, page: m.page, claim: m.claim, order, ...(parts.length > 1 ? { part: i, parts: parts.length } : {}), pages }));
}

export const deckChanged = (was: DeckPages | null, now: DeckPages): boolean =>
  !was || JSON.stringify(was.pages) !== JSON.stringify(now.pages) || was.does.size !== now.does.size || [...now.does].some(([id, does]) => was.does.get(id) !== does) || [...now.takes].some(([id, t]) => was.takes.get(id)?.about !== t.about || was.takes.get(id)?.holds !== t.holds);

/** THE DOUBLE TAP on a key (deck-rules.md K5), as the board drops one: whether the same thing went less than `TAKE_BOUNCE_MS` ago. */
export function createTaps() {
  const went = new Map<string, number>();
  return {
    twice: (once: string | undefined, now: number): boolean => once !== undefined && now - (went.get(once) ?? -Infinity) < TAKE_BOUNCE_MS,
    sent: (once: string | undefined, now: number): void => { if (once !== undefined) went.set(once, now); },
  };
}

// ── A press ──────────────────────────────────────────────────────────────────────────────────────

/** A press the page may run: the button, and which half of a figure. */
export interface DeckRun {
  button: string;
  half: -1 | 1 | 0;
  /** The cue or the folder that it takes. */
  takes?: string;
  /** The same text, the same thing: sent again within a double tap's time, it is not a second press. */
  once?: string;
}

/** What a page hands the relay of its pages. */
export interface DeckOffer {
  /** As they are now. */
  read: () => DeckPages;
  /** `panel`: who pressed, by the panel's id. A question is answered by the one who was asked. */
  act: (run: DeckRun, panel: string) => Promise<PressDone> | string;
}

/** The press is for a page of the dashboard, not for a graphic: no graphic may be called so by accident, as the
 *  id of a page that this page has, or had, stands in it. */
export const isDeckPress = (press: Pick<ActionPress, 'target'>, now: DeckPages, then: DeckPages | undefined): boolean =>
  press.target.startsWith(DECK_PAGE) && [now, then].some((d) => d?.pages.some((p) => p.id === press.target.slice(DECK_PAGE.length)));

/** Judge a press against the button as it is and as its key showed it (K4). A *Take* says itself what it is for (`args.about`):
 *  what its key said, or what the same deck picked since, whatever came of that pick. */
export function judgeDeck(press: Pick<ActionPress, 'cap' | 'args'>, now: DeckPages, then: DeckPages | undefined): { refused: 'stale' | 'not-allowed' | 'invalid'; note: string } | { run: DeckRun } {
  const [kind, button] = [press.cap.slice(0, press.cap.indexOf(':')), press.cap.slice(press.cap.indexOf(':') + 1)];
  if (!then) return { refused: 'stale', note: 'the key was drawn too long ago' };
  const shown = now.pages.flatMap((p) => p.buttons).find((b) => b.id === button);
  if (!shown) return { refused: 'stale', note: BUTTON_GONE };
  const changed = { refused: 'stale', note: `${shown.name} changed since the key was drawn` } as const;
  if (then.does.get(button) !== now.does.get(button)) return changed;
  const take = now.takes.get(button), drawn = then.takes.get(button);
  // Grey as it was drawn, it was no Take that was pressed; and a folder with other cues in it is another thing to take.
  if (take && ((take.about ?? undefined) !== press.args.about || (take.about === drawn?.about && ((drawn.grey && !take.grey) || drawn.holds !== take.holds)))) return changed;
  const { delta } = press.args;
  const half = kind === 'step' ? (delta === 1 || delta === -1 ? delta : null) : kind === 'event' ? 0 : null;
  if (half === null || (half !== 0) !== (shown.kind === 'figure')) return { refused: 'invalid', note: `${shown.name} is not pressed like that` };
  if (shown.refused) return { refused: 'not-allowed', note: shown.refused };
  const once = now.once.get(button);
  return { run: { button, half, ...(once !== undefined ? { once } : {}), ...(shown.offer === 'take' ? { takes: now.targets.get(button) } : take?.about ? { takes: take.about } : {}) } };
}
