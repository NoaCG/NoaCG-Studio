// THE LIVE DOCK (docs/work-specs/obs-scenes/spec.md OS6, rules K6 and K7, and
// docs/work-specs/obs-scene-operations/spec.md AC-3, which replaced K3): which scenes the dock
// shows and how, its one health line, and the break deadline it writes. The dock itself is a layout of the
// production page (K1), so everything that airs stays the page's; this module only reads. Pure:
// scripts/live-dock.test.mjs runs it in Node.

import { isSourcePath } from '../model/productionData';
import { localTimeZone, resolveClockTarget } from './clockTarget';
import type { ObsPosition } from './obsSceneRows';
import { LATE_LINE, TONE_RANK, type ReadyTone } from './readiness';

// ── Program and Preview together (obs-scene-operations AC-3, replacing K3's pick) ─────────────────

/** One scene's block in the dock. */
export interface DockBlock {
  id: string;
  /** Where its link reports OBS has it: Program, Preview, or no mark (hidden, no report yet, or
   *  Presence lost). */
  mark: 'program' | 'preview' | null;
  /** Unmarked scenes are folded until the operator opens one. */
  folded: boolean;
}

export interface DockBlocks {
  /** Program blocks, then Preview blocks, then the rest, each part in rundown order. */
  blocks: DockBlock[];
  /** No scene has reported an OBS position yet (none since load, or Presence lost): one line says so. */
  positionUnknown: boolean;
}

/**
 * The dock's blocks (AC-3): every scene whose link reports Program, marked Program; then every
 * scene reporting Preview, marked Preview; then the others, unmarked and folded unless the operator
 * opened them. A link reporting both is Program (a row already reads the instance furthest on air,
 * obs-scenes OS3 M4). With Studio Mode off nothing reports Preview, so there is no Preview block. A
 * row with no position (null: Presence lost or nothing loaded) carries no mark, so marks are dropped
 * with Presence, never kept. A scene with no row is listed unmarked. Null without scenes.
 *
 * A shared collection (AC-7) is its own block and is always shown: shared blocks come first, in
 * rundown order, never folded, with their marks. Its source is in several OBS scenes, so it is on
 * Program most of the show; first and fixed, a cut never moves it.
 */
export function dockBlocks(
  scenes: readonly { id: string; shared?: true }[],
  rows: readonly { id: string; obs: ObsPosition | null }[],
  open: ReadonlySet<string> = new Set(),
): DockBlocks | null {
  if (scenes.length === 0) return null;
  const obs = new Map(rows.map((r) => [r.id, r.obs] as const));
  const markOf = (id: string): DockBlock['mark'] => {
    const at = obs.get(id);
    return at === 'program' ? 'program' : at === 'preview' ? 'preview' : null;
  };
  const block = (id: string, shared: boolean): DockBlock => {
    const mark = markOf(id);
    return { id, mark, folded: !shared && mark === null && !open.has(id) };
  };
  const shared = scenes.filter((s) => s.shared).map((s) => block(s.id, true));
  const all = scenes.filter((s) => !s.shared).map((s) => block(s.id, false));
  const blocks = [...shared, ...all.filter((b) => b.mark === 'program'), ...all.filter((b) => b.mark === 'preview'), ...all.filter((b) => b.mark === null)];
  const reported = scenes.some((s) => {
    const at = obs.get(s.id);
    return at === 'program' || at === 'preview' || at === 'hidden';
  });
  return { blocks, positionUnknown: !reported };
}

// ── Holding still while the operator is at it (AC-3, #3365) ───────────────────────────────────────

/**
 * A list an operator points at or types in, held still while they are at it (AC-3: "a block moving
 * does not move focus or change which cue a button under the pointer belongs to"). `held` is what
 * was last drawn: its items keep their places, each one merged with its fresh state by `keep`, so a
 * caller holds whatever would move something (order, folding) and lets the rest follow OBS (marks).
 * An item that is gone is dropped; a new one goes last, below everything already drawn. Without
 * `held` the fresh list is drawn. The caller holds while the pointer is over it or a control in it
 * has keyboard focus, and passes no `held` once both have left, so the latest positions show then.
 * The dock's blocks use it; phase 2's multiview cards, if they reorder, should too.
 */
export function holdOrder<T extends { id: string }>(fresh: readonly T[], held: readonly T[] | null, keep: (fresh: T, held: T) => T = (f) => f): T[] {
  if (!held) return [...fresh];
  const now = new Map(fresh.map((x) => [x.id, x] as const));
  const kept = held.flatMap((h) => {
    const f = now.get(h.id);
    return f ? [keep(f, h)] : [];
  });
  const drawn = new Set(held.map((h) => h.id));
  return [...kept, ...fresh.filter((f) => !drawn.has(f.id))];
}

/** The dock's blocks held still (`holdOrder`): order, folding and the "position unknown" line stay
 *  as drawn, so nothing under the pointer or the focus moves; the marks follow OBS. */
export function holdBlocks(fresh: DockBlocks, held: DockBlocks | null): DockBlocks {
  if (!held) return fresh;
  return {
    blocks: holdOrder(fresh.blocks, held.blocks, (f, h) => ({ ...f, folded: h.folded })),
    positionUnknown: held.positionUnknown,
  };
}

// ── K6: the health line ────────────────────────────────────────────────────────────────────────

/**
 * The OS3 rows folded into one line, toned as the worst row. Null without rows. `notReady` holds
 * each scene whose block reads Not ready (AC-8), by id, with what its Ready would do ('' while it is
 * sending): such a scene is never counted ready, whatever its link says (#3378), and reads at least
 * warn. A link problem keeps its own words, before "Not ready".
 */
export function sceneHealth(
  rows: readonly { id?: string; name: string; tone: ReadyTone; state: string }[],
  notReady: ReadonlyMap<string, string> = new Map(),
): { tone: ReadyTone; words: string; title: string } | null {
  if (rows.length === 0) return null;
  const scenes = rows.map((r) => {
    const list = r.id === undefined ? undefined : notReady.get(r.id);
    if (list === undefined) return { name: r.name, tone: r.tone, state: r.state, long: r.state };
    const link = r.tone === 'ok' ? '' : `${r.state} · `;
    return { name: r.name, tone: TONE_RANK[r.tone] > TONE_RANK.warn ? r.tone : ('warn' as const), state: `${link}Not ready`, long: `${link}Not ready${list ? ` (${list})` : ''}` };
  });
  const title = scenes.map((s) => `${s.name}: ${s.long}`).join('\n');
  const ready = scenes.filter((s) => s.tone === 'ok').length;
  if (ready === scenes.length) return { tone: 'ok', words: scenes.length === 1 ? 'The scene is ready' : `All ${scenes.length} scenes ready`, title };
  const worst = scenes.reduce((w, s) => (TONE_RANK[s.tone] > TONE_RANK[w.tone] ? s : w));
  return { tone: worst.tone, words: `${ready} of ${scenes.length} ready · ${worst.name}: ${worst.state}`, title };
}

/** Whether late presses come before the scenes in that line (AC-13): no scene link has another fault of
 *  its own. A scene not made ready yet is none, and its own block says it. */
export const lateFirst = (rows: readonly { tone: ReadyTone; state: string }[]): boolean =>
  rows.every((r) => TONE_RANK[r.tone] < TONE_RANK.warn || r.state === LATE_LINE);

// ── K7: the break deadline ─────────────────────────────────────────────────────────────────────

/**
 * The start-time field a design's clock reads (templates/shared/clock.ts `clockTargetSeconds`), from
 * the code it emits; null for a design whose clock counts a duration only.
 */
export function startTimeField(js: string): string | null {
  return /function clockTargetSeconds\(\)\s*\{\s*var text = clockFieldText\('([A-Za-z0-9_-]+)'\)/.exec(js)?.[1] ?? null;
}

export interface DeadlinePath {
  path: string;
  /** The graphics whose start time it feeds, in pool order. */
  graphics: string[];
}

/** The data paths bound to a countdown's start-time field, in pool order, one per path. A path a
 *  source writes is left out: its next read would overwrite the dock's value. */
export function deadlinePaths(
  graphics: readonly { name: string; template: { js: string } }[],
  bindings: Readonly<Record<string, Readonly<Record<string, string>>>> | undefined,
  sourceIds: readonly string[] = [],
): DeadlinePath[] {
  const byPath = new Map<string, string[]>();
  for (const g of graphics) {
    const field = startTimeField(g.template.js);
    const path = field ? bindings?.[g.name]?.[field] : undefined;
    if (!path || sourceIds.some((id) => isSourcePath(id, path))) continue;
    byPath.set(path, [...(byPath.get(path) ?? []), g.name]);
  }
  return [...byPath].map(([path, names]) => ({ path, graphics: names }));
}

/** Whether any graphic has a countdown with a start time: only then does the dock's deadline line
 *  say, with no path bound, that none is bound. A production with no countdown shows no line. */
export function hasCountdownStart(graphics: readonly { template: { js: string } }[]): boolean {
  return graphics.some((g) => startTimeField(g.template.js) !== null);
}

const two = (n: number) => String(n).padStart(2, '0');

/**
 * An instant as an ISO date and time with an offset (OS4 R7), seconds included: `offset` is minutes
 * east of UTC, as `-Date#getTimezoneOffset()` gives it.
 */
export function deadlineText(at: number, offset: number): string {
  const wall = new Date(Math.floor(at / 1000) * 1000 + offset * 60_000);
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  return (
    `${wall.getUTCFullYear()}-${two(wall.getUTCMonth() + 1)}-${two(wall.getUTCDate())}` +
    `T${two(wall.getUTCHours())}:${two(wall.getUTCMinutes())}:${two(wall.getUTCSeconds())}` +
    `${sign}${two(Math.floor(abs / 60))}:${two(abs % 60)}`
  );
}

/** This computer's offset at an instant, in minutes east of UTC. */
const localOffset = (at: number): number => -new Date(at).getTimezoneOffset();

/** "In N min": now plus N minutes, to the whole second, so a second press is a new value from now. */
export function deadlineIn(now: number, minutes: number): string {
  const at = Math.floor(now / 1000) * 1000 + minutes * 60_000;
  return deadlineText(at, localOffset(at));
}

/** "Set": the next time a local HH:MM comes round in `zone`, today if still ahead, else tomorrow
 *  (clockTarget.ts T1); in a repeated hour its next occurrence. Null for a value that is not a time
 *  of day, or a time the zone skips that day (T4). */
export function deadlineAtLocal(hhmm: string, now: number, zone: string = localTimeZone()): string | null {
  const text = hhmm.trim();
  if (!/^\d{1,2}:\d{2}$/.test(text)) return null;
  const r = resolveClockTarget({ time: text, zone, fold: 'earlier' }, now);
  return r.kind === 'resolved' ? `${r.date}T${r.time}:00${r.offset}` : null;
}

/** A held deadline value read back: its instant, or null for anything that is not a whole ISO date
 *  and time with its offset (the clock reads an `HH:MM` value its own way). */
export function deadlineOf(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  // The clock's own reading (templates/shared/clock.ts `clockDeadlineAt`): an impossible date or
  // hour is no deadline there, so it is none here either.
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number);
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (mo < 1 || mo > 12 || d < 1 || d > days || h > 23 || mi > 59 || s > 59) return null;
  const at = Date.parse(m[0]);
  return Number.isFinite(at) ? at : null;
}
