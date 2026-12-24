// THE GRAPHICS MULTIVIEW (docs/work-specs/obs-scene-operations/spec.md AC-5, AC-6, O4, R3): with OBS
// scenes on and at least one scene, the playout page shows one card per scene, and a Program card
// for what no scene owns, in place of the PROGRAM monitor. The same cards open view-only in a tab of
// their own (`#/multiview/<id>`). This module decides which cards there are, what each draws and what
// each says. It only reads: what is on air stays the session's `air` part (one owner). Pure:
// scripts/multiview.test.mjs runs it in Node.

import type { ObsScene } from '../model/obsScenes';
import type { ReplayItem } from './outputRecovery';
import type { ObsPosition } from './obsSceneRows';
import type { HeldVersion, OutputReady, ReadyTone } from './readiness';
import { sameVersion } from './payloadVersion';

/** The Program card's id. Never a scene id: a scene id is a folder id, which never holds a colon. */
export const PROGRAM_CARD = ':program';

/** What the playout page shows where the monitors are (AC-5 "When it shows"). */
export type MultiviewMode =
  /** OBS scenes off: the two monitors, unchanged. */
  | 'monitors'
  /** OBS scenes on and no folder marked: the two monitors, and one line saying so. */
  | 'monitors-no-scene'
  /** OBS scenes on and at least one scene: the cue Preview card and the multiview. */
  | 'grid';

export function multiviewMode(obsScenesOn: boolean, scenes: readonly unknown[]): MultiviewMode {
  if (!obsScenesOn) return 'monitors';
  return scenes.length === 0 ? 'monitors-no-scene' : 'grid';
}

export interface MultiviewCard {
  /** The scene id, or PROGRAM_CARD. */
  id: string;
  kind: 'scene' | 'program';
  name: string;
  /** The pool graphics the card draws, in pool order: a scene's as the PUBLISHED output carries
   *  them (never saved membership), the Program card's those no saved scene owns. */
  drawn: string[];
  /** A scene card: the published output carries the scene, so its link works and is offered. */
  published: boolean;
  /** The production has been published at all. */
  productionPublished: boolean;
  /** The published output's scenes are known here (read, or written by this page's publish). */
  known: boolean;
  /** Graphics saved into the scene that the published output does not carry yet. */
  waiting: number;
  /** Graphics the published output still carries in the scene that are saved out of it: they leave
   *  its link at the next publish, and until then the link still has them. */
  leaving: number;
  /** How many of the drawn graphics are on air. */
  on: number;
  /** Where its link reports OBS has it (scene cards; null while nothing reports). */
  obs: ObsPosition | null;
  /** The link's load state in the panel's words, and its tone (scene cards; null without a row). */
  state: string | null;
  tone: ReadyTone | null;
  /** A shared collection (AC-7). */
  shared: boolean;
  /** The OBS scenes its link has been on Program in: history, never used to decide anything. */
  seen: string[];
  /** Instances of its link reporting now. */
  instances: number;
  /** What its Ready would do while its scene differs from its ready look (AC-8), else null. */
  notReady: string | null;
}

export interface MultiviewInput {
  /** The production's saved scenes, in rundown order (model/obsScenes.ts `obsScenesOf`). */
  scenes: readonly ObsScene[];
  /** The scenes the published output carries; null when the production is not published or its
   *  published scenes are not known yet. */
  published: readonly ObsScene[] | null;
  /** Whether the production is published (it may be while its scenes are still being read). */
  productionPublished: boolean;
  /** Every pool graphic name, in pool order. */
  pool: readonly string[];
  /** Operate: every graphic the published output carries. One a saved scene has taken over but no
   *  published scene draws yet then stays on the Program card, so its Out stays until the publish. */
  carried?: ReadonlySet<string>;
  /** What is on air, by graphic name (the `air` part's `liveCue`). */
  onAir: Readonly<Record<string, string | null | undefined>>;
  /** The OBS scene rows (control/obsSceneRows.ts `sceneRows`), by scene id. */
  rows: readonly { id: string; obs: ObsPosition | null; state: string; tone: ReadyTone; seen?: readonly string[]; loaded?: number }[];
  /** Each scene that is not ready, with what its Ready would do (./sceneReady.ts `readyWords`). */
  notReady?: ReadonlyMap<string, string>;
  /** Server cues are up, or the production has server cues or a clip: they belong to the Program card. */
  server: boolean;
}

/**
 * The cards, in order: one per saved scene in rundown order, then the Program card when the
 * production has graphics owned by no scene, or server cues, or a clip. Ownership is by pool graphic
 * (obs-scenes C5): a graphic any saved scene uses is that scene's, wherever its cues sit.
 *
 * A scene card appears as soon as the mark is saved, and draws only what the published output
 * carries for that scene: saved membership the output has not taken yet is counted in `waiting`,
 * never drawn. A published graphic saved out of the scene is still on its link until the next
 * publish, so it is still drawn, and counted in `leaving`.
 */
export function multiviewCards(input: MultiviewInput): MultiviewCard[] {
  const pool = new Set(input.pool);
  const order = new Map(input.pool.map((name, i) => [name, i] as const));
  const inPoolOrder = (names: Iterable<string>) => [...new Set(names)].filter((n) => pool.has(n)).sort((a, b) => order.get(a)! - order.get(b)!);
  const published = new Map((input.published ?? []).map((s) => [s.id, s] as const));
  const rows = new Map(input.rows.map((r) => [r.id, r] as const));
  const onCount = (names: readonly string[]) => names.filter((n) => !!input.onAir[n]).length;
  const cards: MultiviewCard[] = input.scenes.map((scene) => {
    const out = published.get(scene.id);
    const saved = new Set(scene.graphics);
    const drawn = out ? inPoolOrder(out.graphics) : [];
    const carried = new Set(out?.graphics ?? []);
    const row = rows.get(scene.id);
    return {
      id: scene.id,
      kind: 'scene',
      name: scene.name,
      drawn,
      published: !!out,
      productionPublished: input.productionPublished,
      known: input.published !== null,
      // Before the production's scenes are known, nothing is said to be waiting.
      waiting: input.published ? scene.graphics.filter((g) => pool.has(g) && !carried.has(g)).length : 0,
      leaving: drawn.filter((g) => !saved.has(g)).length,
      on: onCount(drawn),
      obs: row?.obs ?? null,
      state: row?.state ?? null,
      tone: row?.tone ?? null,
      shared: !!scene.shared,
      seen: [...(row?.seen ?? [])],
      instances: row?.loaded ?? 0,
      notReady: input.notReady?.get(scene.id) ?? null,
    };
  });
  const owned = new Set(input.scenes.flatMap((s) => s.graphics));
  const inPublishedScene = new Set((input.published ?? []).flatMap((s) => s.graphics));
  const rest = input.pool.filter((g) => !owned.has(g) || (!!input.published && !!input.carried?.has(g) && !inPublishedScene.has(g)));
  if (rest.length > 0 || input.server) {
    cards.push({
      id: PROGRAM_CARD,
      kind: 'program',
      name: 'Program',
      drawn: [...rest],
      published: input.productionPublished,
      productionPublished: input.productionPublished,
      known: input.published !== null,
      waiting: 0,
      leaving: 0,
      on: onCount(rest),
      obs: null,
      state: null,
      tone: null,
      shared: false,
      seen: [],
      instances: 0,
      notReady: null,
    });
  }
  return cards;
}

/** What a scene card says under its name, beside its position and load state: whether it can draw,
 *  and what its picture does not show yet. Null when there is nothing to say. */
export function cardWords(card: MultiviewCard): string | null {
  if (card.kind === 'program') return null;
  if (!card.productionPublished) return 'Not published';
  if (!card.known) return 'Reading the published production';
  const parts: string[] = [];
  if (card.notReady) parts.push(`Not ready (${card.notReady})`);
  if (!card.published) parts.push('Not in the published production yet');
  if (card.waiting > 0) parts.push(`${card.waiting} graphic${card.waiting === 1 ? '' : 's'} waiting for publish`);
  if (card.leaving > 0) parts.push(`${card.leaving} leaving at the next publish`);
  return parts.length ? parts.join(' · ') : null;
}

/** A shared collection's history line (AC-7): where its link has been on Program, labelled as
 *  history, never a claim about now. Null for a scene that is not shared or was never seen. */
export function seenWords(card: { shared: boolean; seen: readonly string[] }): string | null {
  if (!card.shared || card.seen.length === 0) return null;
  return `Seen on Program in: ${card.seen.join(', ')} (history)`;
}

export { instanceWords } from './obsSceneRows';

/** "2 of 5 on", or "Nothing on" / "Nothing to show". */
export function onWords(card: MultiviewCard): string {
  if (card.drawn.length === 0) return card.kind === 'program' ? 'No graphics' : 'Nothing to show';
  return card.on === 0 ? 'Nothing on' : `${card.on} of ${card.drawn.length} on`;
}

/**
 * ONE OF A CARD'S GRAPHICS AND ITS OUT. Every graphic the card draws has a row in pool order, on air
 * or not, so an Out never moves: what goes on or off air changes a row's words, never its place.
 */
export interface OutRow {
  graphic: string;
  /** The cue on air there, or null. What a press of this row's Out was made on. */
  cueId: string | null;
  /** The cue on air as the rundown names it, else the graphic's name. */
  label: string;
  /** The other published scenes this graphic is in: an Out takes it off in those too. */
  also: string[];
}

export function outRows(
  card: Pick<MultiviewCard, 'id' | 'drawn'>,
  input: {
    published: readonly ObsScene[] | null;
    onAir: MultiviewInput['onAir'];
    labelOf: (cueId: string) => string | null;
  },
): OutRow[] {
  return card.drawn.map((graphic) => {
    const cueId = input.onAir[graphic] || null;
    return {
      graphic,
      cueId,
      label: (cueId && input.labelOf(cueId)) || graphic,
      also: (input.published ?? []).filter((s) => s.id !== card.id && s.graphics.includes(graphic)).map((s) => s.name),
    };
  });
}

/** The most Out rows a card shows at once; more scroll inside the card. */
const OUT_ROWS = 4;

/** How many rows every card keeps room for, so nothing going on or off air changes a card's height.
 *  The scenes decide it: a long Program card scrolls past two rather than shrink every picture. */
export function outRoom(cards: readonly { program: boolean; rows: number }[]): number {
  const most = (program: boolean) => Math.max(0, ...cards.filter((c) => c.program === program).map((c) => c.rows));
  return Math.min(OUT_ROWS, Math.max(most(false), Math.min(2, most(true))));
}

/** What an Out says when what it was pressed on is not what is on air any more; null when it is. */
export function outMoved(seen: string | null, now: string | null, labelOf: (cueId: string) => string | null): string | null {
  if (!now || seen === now) return null;
  return `Out was not sent: ${labelOf(now) ?? 'another cue'} went on air as you pressed.`;
}

/** The space the cards have and what each card needs besides its picture. */
export interface GridSpace {
  count: number;
  /** The grid's width and the height its cards may fill, in px. */
  width: number;
  height: number;
  /** The stage's width over its height. */
  aspect: number;
  /** A card's height besides its picture: its name line, its foot and the gaps between them. */
  chrome: number;
  gap: number;
  /** The narrowest card that still reads. */
  min: number;
}

/**
 * HOW BIG THE CARDS ARE (#3379): as large as the space allows for the number of cards. Every column
 * count is tried, and the one giving the widest card whose rows all fit the height wins. When even
 * that card is narrower than `min`, the grid keeps cards of at least `min` and scrolls.
 */
export function fitGrid(space: GridSpace): { columns: number; width: number } {
  const { count, width, height, aspect, chrome, gap, min } = space;
  const n = Math.max(1, count);
  let best = { columns: 1, width: 0 };
  for (let columns = 1; columns <= n; columns++) {
    const rows = Math.ceil(n / columns);
    const byWidth = (width - (columns - 1) * gap) / columns;
    const byHeight = ((height - (rows - 1) * gap) / rows - chrome) * aspect;
    const w = Math.min(byWidth, byHeight);
    if (w > best.width) best = { columns, width: w };
  }
  if (best.width < min) {
    const columns = Math.max(1, Math.min(n, Math.floor((width + gap) / (min + gap))));
    best = { columns, width: (width - (columns - 1) * gap) / columns };
  }
  return { columns: best.columns, width: Math.max(0, Math.floor(best.width)) };
}

/** Each graphic the commands name, sent to every card that draws it: a card's stage holds only its
 *  own graphics, so a command for another card's graphic never reaches it. */
export function routeItems<T extends { graphic: string }>(cards: readonly { id: string; drawn: readonly string[] }[], items: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const card of cards) {
    const own = new Set(card.drawn);
    const mine = items.filter((i) => own.has(i.graphic));
    if (mine.length) out.set(card.id, mine);
  }
  return out;
}

/** Hands each card's commands to its stage (`routeItems`), and names the graphics whose commands no
 *  stage took, for want of a card in view or of a stage built yet (`apply` answers false): those are the poses a later rebuild may not snap to. */
export function deliverItems<T extends { graphic: string }>(
  cards: readonly { id: string; drawn: readonly string[] }[],
  items: readonly T[],
  stageOf: (cardId: string) => { apply: (items: T[]) => boolean } | undefined,
): string[] {
  const routed = new Set<string>();
  const took = new Set<string>();
  for (const [id, mine] of routeItems(cards, items)) {
    for (const item of mine) routed.add(item.graphic);
    if (!stageOf(id)?.apply(mine)) continue;
    for (const item of mine) took.add(item.graphic);
  }
  return [...routed].filter((graphic) => !took.has(graphic));
}

/** What never makes the last reported pose an older one. */
const STILL: readonly string[] = ['update', 'cue', 'snap'];

/**
 * The graphics whose last reported pose PROGRAM's next stage may not snap to after these commands
 * (`poseClock`, #4124): an entrance outdates the pose from before it until the stage answers, which
 * one still loading its graphics has not when the next graphic to arrive replaces it. With no stage
 * to take them (`staged` false, a stage still being built included, #4135), so does every other command that can move the graphic.
 */
export function outdatedPoses(items: readonly { graphic: string; msg: { t: string } }[], staged: boolean): string[] {
  return [...new Set(items.filter(({ msg }) => (staged ? msg.t === 'play' : !STILL.includes(msg.t))).map((item) => item.graphic))];
}

/**
 * WHICH REPORTED POSES A CARD'S NEW STAGE MAY SNAP TO. A card out of view has no stage, so a command
 * for its graphics reaches no renderer there, and the pose its last stage reported is the picture
 * from before that command (a graphic taken while its card was scrolled away would come back drawn
 * out). Each report and each such command is ordered on one counter; a pose reported before the
 * graphic's latest missed command is dropped, and the rebuild plays the graphic in from the current
 * state instead. A command a stage took needs no mark: a renderer reports only a pose that changed,
 * so after an Update that moves nothing the last report is still the current one.
 *
 * A missed `next` keeps the pose: the rebuild snaps to it and takes the steps after it (`steps`,
 * #4135), or a graphic on its fourth line would come back on its first.
 */
export interface PoseClock {
  /** The page asks what is on air: every command before now is in the answer, so no step waits. */
  asked: () => void;
  /** A renderer said where this graphic stands. `answer`: the report came with the answer to `asked`,
   *  so a command missed since the question is newer than it and still counts. */
  reported: (graphic: string, answer?: boolean) => void;
  /** Commands for these graphics reached no stage (`deliverItems`): `items`, theirs among others'.
   *  A rebuild's own are no new command and are left out. */
  missed: (graphics: Iterable<string>, items?: readonly ReplayItem[]) => void;
  /** The poses reported since each graphic's latest missed command. */
  fresh: <T>(states: Readonly<Record<string, T>>) => Record<string, T>;
  /** The `next`s each graphic missed since its last report or missed entrance. */
  steps: () => ReadonlyMap<string, readonly ReplayItem[]>;
}

export function poseClock(): PoseClock {
  let tick = 0;
  let askedAt = 0;
  const reportedAt = new Map<string, number>();
  const missedAt = new Map<string, number>();
  const steps = new Map<string, ReplayItem[]>();
  return {
    asked: () => {
      askedAt = ++tick;
      steps.clear();
    },
    reported: (graphic, answer = false) => {
      if (answer && (missedAt.get(graphic) ?? 0) > askedAt) return;
      reportedAt.set(graphic, ++tick);
      if (!answer) steps.delete(graphic);
    },
    missed: (graphics, items = []) => {
      for (const graphic of graphics) {
        const moves = items.filter((item) => item.graphic === graphic && !STILL.includes(item.msg.t));
        const last = moves.map((item) => item.msg.t !== 'next').lastIndexOf(true);
        const nexts = moves.slice(last + 1);
        if (moves.length > 0 && last < 0) steps.set(graphic, [...(steps.get(graphic) ?? []), ...nexts]);
        else {
          missedAt.set(graphic, ++tick);
          if (moves.length > 0) steps.set(graphic, nexts);
        }
      }
    },
    steps: () => steps,
    fresh: (states) => {
      const out: Record<string, (typeof states)[string]> = {};
      for (const [graphic, state] of Object.entries(states)) {
        if ((reportedAt.get(graphic) ?? 0) >= (missedAt.get(graphic) ?? 0)) out[graphic] = state;
      }
      return out;
    },
  };
}

/**
 * Publications said to be newer than the one the tab drew (#3389): the tab reads the published
 * output at its resolve only, so a publish made after it, by any page and an additive one included,
 * reaches it when the live topic says the stored version moved. The topic as the tab hears it
 * (OutputHealth `useLivePresence`): its outputs and, apart, the operator pages, which say a publish
 * even when no output is open. Each version an entry reports (an
 * output's READY version or the one it prepares, a page's newest known or its prepare request) that
 * is not the one held: a higher number, or the same number of another publication. Every one, as
 * `n:h` keys, not only the highest: numbers start again after an unpublish (#3345), so a stale entry
 * of the old publication must not hide a later publish. The tab reads again for a key it has not
 * read for yet.
 */
type TopicEntry = { ready?: Pick<OutputReady, 'v' | 'chg'>; pub?: HeldVersion; prep?: HeldVersion };

export function publishedMoved(topic: { peers: readonly TopicEntry[]; operators: readonly TopicEntry[] }, held: HeldVersion | null): string[] {
  const said = new Set<string>();
  for (const e of [...topic.peers, ...topic.operators]) {
    for (const v of [e.ready?.v, e.ready?.chg?.v, e.pub, e.prep]) {
      if (!v || typeof v.n !== 'number' || typeof v.h !== 'string') continue;
      if (held && (v.n < held.n || sameVersion(v, held))) continue;
      said.add(`${v.n}:${v.h}`);
    }
  }
  return [...said].sort();
}
