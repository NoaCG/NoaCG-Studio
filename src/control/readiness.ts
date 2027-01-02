// READY (Phase 6 Step 3: docs/work-specs/playout-ready/spec.md; the design is
// docs/PLAYOUT_ISOLATION_RESEARCH.md §9).
//
// READY IS A STATUS, NEVER PERMISSION. Nothing in this file, or anything that reads it, disables
// or delays a verb: Take works whenever the output can receive it, and the page says what it knows.
//
// Two halves, one vocabulary:
//
//   THE OUTPUT'S OWN ANSWER (`outputReadiness`). Each output page decides for itself, from what it
//   can see inside itself, how many of its graphics are prepared and what fails - the same code in
//   a browser, OBS, vMix and CasparCG, so READY means the same on every player (R1). It rides the
//   output's Presence entry as `ready`.
//
//   THE OPERATOR'S READING (`describeReadiness`). The production page and the hosted page (so the
//   phone) turn every output's entry into one line per output and one summary, adding only what an
//   output cannot know: the published version (guarantee 2), the outputs that should be there and
//   are not, and the stamp of the last Prepare for Live.
//
// The words are the plan's (§9.3): "Preparing 18 of 24", "Ready for playout", "Ready · 1 change
// preparing", the Degraded lines, and "CasparCG 1-20 not answering (40 s)"; per-graphic replacement
// added "Waiting for clear: Scorebug" and "Change failed: Glass Quiz (script error)". Green is only
// ever "all of it holds"; amber is degraded, never green; red is an output that should be there and
// is not.
//
// Pure, with type-only imports: scripts/readiness.test.mjs runs it in Node, and the output renderer
// loads it in CasparCG 2.3's Chromium 71 (no `Array.prototype.at`, no `Object.fromEntries`).

import type { LiveEntry, OutputHealth } from './livePath';
import { readRun, type RunReport } from './runReport.ts';
import { sceneScopeDigest, scenesDigest } from '../model/obsScenes.ts';

// ── THE OUTPUT'S OWN ANSWER ──────────────────────────────────────────────────────────────────

/** Something an output found wrong with itself. */
export interface ReadyIssue {
  /**
   * `script`: the graphic threw while loading, or its warm update threw (it is not prepared).
   * `silent`: the graphic never answered its check (not prepared either).
   * `font`: a typeface fell back (`d` is the typeface).
   * `image`: an image did not load (`d` is its file).
   * `sync`: the output is still reading commands it missed.
   * `scene`: a scene link whose scene the payload does not know (`d` is the id; obs-scenes OS1a
   *  R8). It builds nothing, so it is not ready, never green.
   */
  k: 'script' | 'silent' | 'font' | 'image' | 'sync' | 'audio' | 'scene';
  /** The graphic, when the issue is one graphic's. */
  g?: string;
  d?: string;
}

/** A version as an output holds it: the stamp's label and identity (payloadVersion.ts). */
export interface HeldVersion {
  n: number;
  h: string;
}

/** A newer version being prepared beside the running one (Prepare for Live, R3). */
export interface ChangePrep {
  /** `preparing`: building the changes; `failed`: a change did not prepare and the running version
   *  stays; `waiting`: every change prepared, but something is on air, so it keeps its version. */
  s: 'preparing' | 'failed' | 'waiting';
  /** The version being prepared. */
  v: HeldVersion;
  /** Changed graphics: how many, and how many are done. */
  of: number;
  n: number;
  /** For `failed`, what failed. */
  is?: ReadyIssue[];
  /** For `waiting`, how many graphics are on air. */
  air?: number;
  /** For `waiting`, when it is not air that holds the reload back: its own URL did not answer in
   *  time (output/reload.ts), so it keeps its version and asks again. */
  why?: 'unreachable';
  /** The graphics whose change waits because they are on air here (per-graphic replacement,
   *  docs/work-specs/per-graphic-replacement/spec.md D3). Present, maybe empty, from every output
   *  that swaps one graphic at a time; absent from one that reloads whole. */
  w?: string[];
  /** The Prepare for Live request this answers (prepareLive.ts `PrepRequest.id`), so a run never
   *  takes the last run's answer for its own. */
  id?: string;
  /** For `preparing`: the graphics whose change is still being built, or waiting to be
   *  (live-publishing G2 section 5), at most MAX_ISSUES. */
  b?: string[];
}

/** What an output says about itself: its Presence entry's `ready`. */
export interface OutputReady {
  sounds?: { n: number; of: number; bytes: number };
  /** The output page's boot mark (live-publishing G2 section 4a, #2608), from its first join. */
  b?: string;
  /** Graphics prepared (their check finished, whatever it found), of how many in its version. */
  n: number;
  of: number;
  /** The version it holds, or null: a payload published before stamps existed. */
  v: HeldVersion | null;
  /** What fails, most important first, at most MAX_ISSUES. */
  is: ReadyIssue[];
  chg?: ChangePrep;
  /** What it has run (live-publishing G2 section 1). Absent from an output built before it, or one
   *  following the old log by row id (protocol 1). */
  run?: RunReport;
  /** Graphics it showed late without their entrance in the last minute, and how late (S4). */
  lt?: { g: string; ms: number }[];
}

/** Issues an entry carries: every graphic that failed is worth naming, a screenful is not. */
export const MAX_ISSUES = 6;

/** One graphic's check, as the output keeps it. */
export interface GraphicCheck {
  audio?: { n: number; of: number; bytes: number; error: string | null };
  /** Its check has finished (answered, or given up on). */
  done: boolean;
  /** What it threw while loading or warming, or null. */
  error: string | null;
  /** It never answered its check. */
  silent: boolean;
  fontsFailed: string[];
  fontsLoading: string[];
  imagesBroken: string[];
}

/** A warm pass's answer as far as READY reads it (the output's `PreviewReadyMessage`). */
export interface WarmAnswer {
  error: string | null;
  scriptError?: string | null;
  sounds?: { n: number; of: number; bytes: number; error: string | null };
  fonts: { failed: string[]; loading: string[] };
  images: { broken: string[] };
}

/**
 * WHETHER A NEW FRAME IS PREPARED (per-graphic replacement D1): what its document reported while
 * loading (`docError`) and its warm pass's answer (null: it never answered), as its check, or as
 * the reason it is not prepared. A sound that failed alone is an `audio` issue, not a script error.
 */
export function warmVerdict(graphic: string, docError: string | null | undefined, answer: WarmAnswer | null): GraphicCheck | ReadyIssue {
  const error = docError ?? (answer ? answer.error : null);
  if (answer?.sounds?.error && !answer.scriptError && error === answer.sounds.error) return { k: 'audio', g: graphic, d: error.slice(0, 120) };
  if (error !== null && error !== undefined) return { k: 'script', g: graphic, d: error.slice(0, 120) };
  if (!answer) return { k: 'silent', g: graphic };
  return { done: true, error: null, audio: answer.sounds, silent: false, fontsFailed: answer.fonts.failed, fontsLoading: answer.fonts.loading, imagesBroken: answer.images.broken };
}

/**
 * THE OUTPUT'S ANSWER, from its graphics' checks. `held` is the stage's list of graphics released
 * on a fallback face because a font had not answered by the cap; one whose font answered later is
 * no longer on a fallback face and is not an issue.
 */
export function outputReadiness(input: {
  graphics: readonly string[];
  checks: ReadonlyMap<string, GraphicCheck>;
  held?: ReadonlyMap<string, { fonts: string[]; late: boolean }>;
  version: HeldVersion | null;
  /** The follower is still reading commands it missed (R8). */
  catchingUp?: boolean;
  chg?: ChangePrep;
  /** A scene link's scene the payload does not know (obs-scenes OS1a R8), or undefined. */
  unknownScene?: string;
}): OutputReady {
  const scripts: ReadyIssue[] = [];
  const audio: ReadyIssue[] = [], sounds = { n: 0, of: 0, bytes: 0 };
  const quiet: ReadyIssue[] = [];
  const fonts: ReadyIssue[] = [];
  const images: ReadyIssue[] = [];
  const typefaces: string[] = [];
  const addFont = (graphic: string, typeface: string) => {
    if (typefaces.indexOf(typeface) >= 0) return;
    typefaces.push(typeface);
    fonts.push({ k: 'font', g: graphic, d: typeface });
  };
  let done = 0;
  for (const graphic of input.graphics) {
    const check = input.checks.get(graphic);
    if (!check || !check.done) continue;
    done += 1;
    if (check.audio) {
      sounds.n += check.audio.n; sounds.of += check.audio.of; sounds.bytes += check.audio.bytes;
      if (check.audio.error) audio.push({ k: 'audio', g: graphic, d: check.audio.error.slice(0,120) });
    }
    if (check.error !== null) scripts.push({ k: 'script', g: graphic, d: check.error.slice(0, 120) });
    else if (check.silent) quiet.push({ k: 'silent', g: graphic });
    for (const typeface of check.fontsFailed.concat(check.fontsLoading)) addFont(graphic, typeface);
    for (const file of check.imagesBroken) images.push({ k: 'image', g: graphic, d: file });
  }
  if (input.held) {
    input.held.forEach((hold, graphic) => {
      if (hold.late) return;
      if (hold.fonts.length === 0) addFont(graphic, '');
      for (const typeface of hold.fonts) addFont(graphic, typeface);
    });
  }
  const sync: ReadyIssue[] = input.catchingUp ? [{ k: 'sync' }] : [];
  const scene: ReadyIssue[] = input.unknownScene !== undefined ? [{ k: 'scene', g: 'Scene link', d: input.unknownScene.slice(0, 80) }] : [];
  const is = scene.concat(scripts,audio, quiet, fonts, images, sync).slice(0, MAX_ISSUES);
  return { n: done, of: input.graphics.length, v: input.version, is, ...(sounds.of ? { sounds } : {}), ...(input.chg ? { chg: input.chg } : {}) };
}

/** An entry's `ready`, read off the wire like any other input (anyone holding the show id can
 *  track an entry), or undefined when it has none: an output built before this step. */
export function readOutputReady(value: unknown): OutputReady | undefined {
  const r = value as Partial<OutputReady> | null;
  if (!r || typeof r !== 'object' || typeof r.n !== 'number' || typeof r.of !== 'number') return undefined;
  const version = readHeld(r.v);
  const chg = readChange(r.chg);
  return {
    n: Math.max(0, Math.min(r.n, r.of)),
    of: Math.max(0, r.of),
    v: version,
    is: readIssues(r.is),
    ...(r.sounds && [r.sounds.n,r.sounds.of,r.sounds.bytes].every(n=>Number.isInteger(n) && n >= 0) && r.sounds.n <= r.sounds.of ? { sounds: r.sounds } : {}),
    ...(chg ? { chg } : {}),
    ...(readRun((r as { run?: unknown }).run) ? { run: readRun((r as { run?: unknown }).run)! } : {}),
    ...(typeof r.b === 'string' && r.b ? { b: r.b.slice(0, 16) } : {}),
    ...(Array.isArray((r as { lt?: unknown }).lt)
      ? { lt: ((r as { lt: unknown[] }).lt).filter((x): x is { g: string; ms: number } => !!x && typeof (x as { g?: unknown }).g === 'string' && typeof (x as { ms?: unknown }).ms === 'number').slice(0, 6).map((x) => ({ g: x.g.slice(0, 80), ms: x.ms })) }
      : {}),
  };
}

/** A held version off the wire, or null. */
export function readHeld(value: unknown): HeldVersion | null {
  const v = value as Partial<HeldVersion> | null;
  return v && typeof v === 'object' && typeof v.n === 'number' && typeof v.h === 'string' ? { n: v.n, h: v.h.slice(0, 40) } : null;
}

function readIssues(value: unknown): ReadyIssue[] {
  if (!Array.isArray(value)) return [];
  const kinds = ['script', 'silent', 'font', 'image', 'sync', 'audio', 'scene'];
  const out: ReadyIssue[] = [];
  for (const item of value.slice(0, MAX_ISSUES)) {
    const i = item as Partial<ReadyIssue> | null;
    if (!i || typeof i !== 'object' || typeof i.k !== 'string' || kinds.indexOf(i.k) < 0) continue;
    out.push({
      k: i.k,
      ...(typeof i.g === 'string' ? { g: i.g.slice(0, 80) } : {}),
      ...(typeof i.d === 'string' ? { d: i.d.slice(0, 120) } : {}),
    });
  }
  return out;
}

/** A Prepare for Live stamp off the wire, or undefined. */
export function readReadyStamp(value: unknown): ReadyStamp | undefined {
  const s = value as Partial<ReadyStamp> | null;
  if (!s || typeof s !== 'object' || typeof s.at !== 'number') return undefined;
  const v = readHeld(s.v);
  if (!v) return undefined;
  const count = (n: unknown) => (typeof n === 'number' && n >= 0 ? Math.floor(n) : 0);
  return { at: s.at, v, outputs: count(s.outputs), ready: count(s.ready), warnings: count(s.warnings), problems: count(s.problems), ...(typeof s.s === 'string' ? { s: s.s.slice(0, 16) } : {}) };
}

function readChange(value: unknown): ChangePrep | undefined {
  const c = value as Partial<ChangePrep> | null;
  if (!c || typeof c !== 'object' || (c.s !== 'preparing' && c.s !== 'failed' && c.s !== 'waiting')) return undefined;
  const v = readHeld(c.v);
  if (!v || typeof c.of !== 'number' || typeof c.n !== 'number') return undefined;
  return {
    s: c.s,
    v,
    of: c.of,
    n: c.n,
    ...(c.s === 'failed' ? { is: readIssues(c.is) } : {}),
    ...(typeof c.air === 'number' ? { air: c.air } : {}),
    ...(c.why === 'unreachable' ? { why: c.why } : {}),
    ...(Array.isArray(c.w) ? { w: c.w.filter((g): g is string => typeof g === 'string').slice(0, MAX_ISSUES).map((g) => g.slice(0, 80)) } : {}),
    ...(typeof c.id === 'string' ? { id: c.id.slice(0, 40) } : {}),
    ...(Array.isArray(c.b) ? { b: c.b.filter((g): g is string => typeof g === 'string').slice(0, MAX_ISSUES).map((g) => g.slice(0, 80)) } : {}),
  };
}

// ── THE WORDS FOR ONE ISSUE ──────────────────────────────────────────────────────────────────

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** An issue that keeps its output from playing: named, amber, never green. */
const isBroken = (i: ReadyIssue): boolean => i.k === 'script' || i.k === 'silent' || i.k === 'audio' || i.k === 'scene';

/** "(script error)", the reason a graphic did not prepare, as the plan words it. */
function reasonOf(issue: ReadyIssue): string {
  if (issue.k === 'audio') return 'sound not prepared';
  if (issue.k === 'script') return 'script error';
  if (issue.k === 'silent') return 'did not answer';
  if (issue.k === 'image') return 'image not loaded';
  if (issue.k === 'font') return 'font not loaded';
  if (issue.k === 'scene') return 'no such OBS scene';
  return 'not prepared';
}

/** The graphics a compact line names: "Scorebug", "Scorebug and Clock", "Scorebug +2". */
function graphicNames(graphics: readonly string[]): string {
  return graphics.length <= 2 ? listWords(graphics) : `${graphics[0]} +${graphics.length - 1}`;
}

/** "A", "A and B", "A, B and C". */
function listWords(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** What to do about a graphic that did not prepare, for the panel. */
function adviceOf(issue: ReadyIssue): string {
  if (issue.k === 'audio') return `${issue.g ?? 'A graphic'}: ${issue.d ?? 'Sound is not prepared'}. Check Sounds and the receiving browser audio, then Prepare again. Visual commands remain available.`;
  if (issue.k === 'script') {
    return `${issue.g ?? 'A graphic'} threw an error while loading${issue.d ? `: ${issue.d}` : ''}. It will not play on this output. Fix it in the editor and publish again.`;
  }
  if (issue.k === 'scene') {
    return `This link names no OBS scene of the production${issue.d ? ` (${issue.d})` : ''}, so it shows nothing. Copy the scene's link again from its folder's menu, with “One link per OBS scene” on.`;
  }
  return `${issue.g ?? 'A graphic'} did not answer its check. Reload this output.`;
}

/**
 * THE DEGRADED LINES for the issues that do not stop a graphic, ONE PER KIND, so an output whose
 * font host is unreachable says so once ("Using a fallback font for Space Grotesk and Inter")
 * rather than once per typeface. Each comes with what to do about it.
 */
function degradedLines(issues: readonly ReadyIssue[]): { line: string; advice: string }[] {
  const out: { line: string; advice: string }[] = [];
  const fonts = issues.filter((i) => i.k === 'font');
  if (fonts.length > 0) {
    const faces = fonts.map((i) => i.d ?? '').filter((d, at, all) => d && all.indexOf(d) === at);
    out.push({
      line: faces.length > 0 ? `Using a fallback font for ${listWords(faces)}` : 'Using a fallback font',
      advice: `Text in ${faces.length === 1 ? 'that typeface' : 'those typefaces'} shows in a fallback face. Check that the output can reach the fonts (its network, or a proxy in the way), then reload it.`,
    });
  }
  const images = issues.filter((i) => i.k === 'image');
  if (images.length > 0) {
    const first = images[0];
    out.push({
      line: images.length === 1 ? `An image did not load in ${first.g ?? 'a graphic'}${first.d ? ` (${first.d})` : ''}` : `${images.length} images did not load`,
      advice: `${images.map((i) => `${i.g ?? 'a graphic'}${i.d ? `: ${i.d}` : ''}`).join('; ')}. Check the picture in the graphic, then publish again.`,
    });
  }
  if (issues.some((i) => i.k === 'sync')) {
    out.push({ line: 'Catching up on missed commands', advice: 'It is reading commands it missed. It settles by itself; if it stays, reload this output.' });
  }
  return out;
}

/** The output's own debug line: READY as far as the output itself can tell, without what only an
 *  operator page knows (the published version, and the roads it judges from the entry). */
export function outputStateWords(ready: OutputReady): string {
  const version = ready.v ? ` (v${ready.v.n})` : '';
  if (ready.n < ready.of) return `Preparing ${ready.n} of ${ready.of}${version}`;
  const broken = ready.is.filter((i) => isBroken(i));
  if (broken.length > 0) return `Not ready: ${broken.map((i) => `${i.g ?? 'a graphic'} (${reasonOf(i)})`).join(', ')}${version}`;
  const degraded = degradedLines(ready.is).map((d) => d.line);
  return `${degraded.length > 0 ? degraded.join('; ') : 'Ready for playout'}${version}`;
}

// ── THE OPERATOR'S READING ───────────────────────────────────────────────────────────────────

/** An output the production page has seen, remembered so that its absence is a red line. */
export interface ExpectedOutput {
  /** Its instance id (livePath.ts `liveInstanceId`). */
  id: string;
  /** What the operator calls it: `&name=` on its URL, else its engine. */
  name: string;
  /** When it was last seen on the live topic, epoch ms on this page's clock. */
  seen: number;
  /** It joined as a new row at `at` (this page's clock) while these outputs of the same name were
   *  already on the topic, seen there by an earlier update: one of them may be its own dead page
   *  still lingering after a restart (`rememberOutputs`). */
  beside?: { at: number; ids: string[] };
  /** The OBS scene whose link it held when last seen: gone, it is missed only while the published
   *  production has that scene (`rememberOutputs`). */
  scene?: string;
}

/** An expected output with no entry for this long reads "not answering" in red. A reload is back in
 *  2 to 5 s; a gone socket leaves Presence at once. */
export const NOT_ANSWERING_MS = 15_000;

/** The last Prepare for Live's result (landing b), as the production page keeps and announces it. */
export interface ReadyStamp {
  /** When it was checked, epoch ms. */
  at: number;
  /** The version it checked. */
  v: HeldVersion;
  /** Outputs it counted, and how many of them were ready. */
  outputs: number;
  ready: number;
  /** Lines that were amber, and lines that were red. */
  warnings: number;
  problems: number;
  /** The published scenes it checked (model/obsScenes.ts `scenesDigest`, #3541). Absent: a stamp
   *  from before it, or a page that did not know the scenes of that version. */
  s?: string;
}

export type ReadyTone = 'ok' | 'warn' | 'bad' | 'idle';

/** How bad a tone is, for picking the worst of several lines. */
export const TONE_RANK: Record<ReadyTone, number> = { ok: 0, idle: 1, warn: 2, bad: 3 };

/** What an output that hears presses by its 30 s read is said to do. */
export const LATE_LINE = 'Commands may arrive up to 30 s late';

/** The glyph each tone wears beside its words, on every READY and playout status surface. */
export const TONE_DOT: Record<ReadyTone, string> = { ok: '●', warn: '▲', bad: '✕', idle: '○' };

/** One output, as the panel lists it. */
export interface OutputLine {
  id: string;
  name: string;
  tone: ReadyTone;
  /** The headline, in the plan's words; a gone output's reads after its name ("not answering (40 s)"). */
  state: string;
  /** Everything else worth knowing: what fails and what to do, the engine, the version. */
  detail: string[];
  present: boolean;
  /** An absent expected output: forgetting it is offered. */
  gone: boolean;
  /** An old scene link (`oldSceneLink`) beside an output that plays the production: listed, and
   *  counted nowhere. */
  retired?: true;
  /** A graphic here cannot play: the headline's short form without the reason ("Not ready:
   *  Hairline"). READY reads it amber, because the output's other graphics still air; the
   *  production page's status reads it red (control/playoutStatus.ts). */
  broken?: string;
  /** An amber headline's own short form, for the production page's one status ("Waiting for
   *  clear: Scorebug", "Commands slow"); absent where the headline is already short. */
  short?: string;
}

export interface ReadySummary {
  tone: ReadyTone;
  /** The header line on a desktop. */
  label: string;
  /** The header line on a phone. */
  short: string;
  /** The tooltip: every output's line. */
  why: string;
  show: boolean;
  /** Outputs counted, and ready. */
  outputs: number;
  ready: number;
  /** Where it came from: READY entries, or Step 1's health line underneath. */
  source: 'ready' | OutputHealth['source'];
  /** READY's own deciding words, without the dot or the count ("Behind: showing v12", "Preparing 3
   *  of 8"); on Step 1's line only when it is amber. What the production page's status reads, never the label. */
  lead?: string;
  /** The outputs are still loading their graphics. */
  preparing?: boolean;
  /** The first output naming a graphic that cannot play: its headline, and the short form. */
  broken?: { line: string; short: string } | null;
  /** The deciding amber line's short form (`OutputLine.short`), when it has one. */
  leadShort?: string;
  /** The name of the first expected output gone long enough to count as lost. */
  lost?: string;
}

export interface ReadinessView {
  summary: ReadySummary;
  outputs: OutputLine[];
}

/** "40 s", "3 min", "1 h 5 min". */
export function ageWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90) return `${s} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
}

/** "14:02", on the reading page's clock. */
export function clockWords(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * The outputs among the peers, ONE PER INSTANCE, the newest entry winning. A reloaded browser
 * source keeps its instance id (session storage), and a page that was on the topic before the
 * reload can hold the old entry beside the new one for a while (seen on the preview branch: the
 * dashboard read "2 outputs" for one renderer reloaded 20 s earlier). One id is one renderer.
 * Step 1's health line and READY count them by this one rule.
 */
export function oneEntryPerOutput(peers: readonly LiveEntry[]): LiveEntry[] {
  const byId = new Map<string, LiveEntry>();
  for (const p of peers) {
    if (p.kind !== 'output') continue;
    const held = byId.get(p.id);
    if (!held || p.at > held.at) byId.set(p.id, p);
  }
  return Array.from(byId.values());
}

/** What an output is called on the panel: the name its URL gave it, else its engine. */
export function outputName(entry: Pick<LiveEntry, 'name' | 'engine'>): string {
  return entry.name || entry.engine;
}

/** The newest of several known versions, by number: a page that opened before a publish learns it
 *  from an output that booted after it. */
export function newestVersion(...versions: (HeldVersion | null | undefined)[]): HeldVersion | null {
  let best: HeldVersion | null = null;
  for (const v of versions) if (v && (!best || v.n > best.n)) best = v;
  return best;
}

/** The outputs a production page remembers at most (obs-scenes OS3 M9): what the stored list
 *  (model/readyMemory.ts) and an announced list (livePath.ts `readLiveEntry`) keep. A new output
 *  past it is not remembered, and the panel says so (`unwatchedOutputs`). */
export const MAX_EXPECTED_OUTPUTS = 16;

/**
 * HOW LONG A DEAD PAGE CAN STAY ON THE TOPIC. A page that closes leaves Presence at once, but one
 * whose machine lost power or crashed sends no close: Realtime keeps its entry until the socket
 * times out (60 s, Phoenix's default), plus a heartbeat of margin. A restarted output can therefore
 * join under its new id while its old entry still reads present (#2611).
 */
export const RESTART_OVERLAP_MS = 90_000;

/**
 * THE EXPECTED OUTPUTS after a Presence update (R5): every output present is expected from now on.
 * One this page already remembers keeps its place and is seen now. A new one whose name matches a
 * remembered output that is gone TAKES ITS PLACE - a CasparCG layer played again is a new page with
 * a new instance id, and without this it would read as a new output beside a dead one. Otherwise it
 * is added at the end. One that was present at the last update (`wasPresent`) and is gone now was
 * last seen NOW: that is when it stopped answering, whenever its entry last changed.
 *
 * A RESTART THAT OVERLAPS (#2611): the new id joined while the old entry still lingered, so it was
 * added as a row of its own, noting the same-named outputs it joined `beside`. When one of those goes
 * no later than `RESTART_OVERLAP_MS` after the new one joined, it was the new one's dead page: the
 * new one takes its row, which never reads red. It is decided only at the update the old one is
 * seen leaving. A same-named output that joined long before another really died, one that took the
 * place of a row that had just gone, and outputs the page found together at its first update
 * (nothing was seen there before them) are never matched: a lost one stays red. Outputs that share
 * a name are one output to this rule, as to the one above: `&name=` tells them apart.
 *
 * A SCENE LINK WITH NO SCENE shows nothing (#5465), so it is not expected, and closing it is no loss.
 * Nor is one that is gone whose scene the published production (`scenes`) no longer has.
 */
export function rememberOutputs(
  expected: readonly ExpectedOutput[],
  present: readonly LiveEntry[],
  now: number,
  wasPresent: ReadonlySet<string> = new Set(),
  scenes: PublishedScenes | null = null,
): ExpectedOutput[] {
  const all = oneEntryPerOutput(present);
  const here = all.filter((o) => !namesNoScene(o));
  const ids = new Set(here.map((o) => o.id));
  const empty = new Set(all.filter(namesNoScene).map((o) => o.id));
  const current = scenesOfNewest(scenes, newestVersion(scenes?.v, ...all.map((o) => o.ready?.v)));
  const over = (e: ExpectedOutput) => !ids.has(e.id) && !!current && e.scene !== undefined && !current.list.some((s) => s.id === e.scene);
  let next = expected.filter((e) => !empty.has(e.id) && !over(e)).map((e) => ({ ...e }));
  for (const e of next) if (wasPresent.has(e.id) && !ids.has(e.id)) e.seen = now;
  for (const o of here) {
    const name = outputName(o);
    const scene = o.scene ? { scene: o.scene.id } : {};
    const known = next.find((e) => e.id === o.id);
    if (known) {
      known.seen = now;
      known.name = name;
      delete known.scene;
      Object.assign(known, scene);
      continue;
    }
    const twins = next.filter((e) => e.name === name && wasPresent.has(e.id) && ids.has(e.id)).map((e) => e.id);
    const beside = twins.length > 0 ? { beside: { at: now, ids: twins } } : {};
    const replaced = next.find((e) => !ids.has(e.id) && e.name === name);
    if (replaced) {
      // A row that just went is this page's own restart. One gone long ago says nothing about it:
      // the restart may be of a twin still lingering, so it notes them.
      const longGone = now - replaced.seen > RESTART_OVERLAP_MS;
      delete replaced.beside;
      delete replaced.scene;
      Object.assign(replaced, { id: o.id, seen: now }, scene, longGone ? beside : {});
      continue;
    }
    if (next.length < MAX_EXPECTED_OUTPUTS) next.push({ id: o.id, name, seen: now, ...scene, ...beside });
  }
  // Only at the update an output is seen leaving: a row found gone on opening left at an unknown time.
  for (const old of next.filter((e) => !ids.has(e.id) && wasPresent.has(e.id))) {
    const successor = next.find((e) => ids.has(e.id) && e.beside && e.beside.ids.includes(old.id) && now - e.beside.at <= RESTART_OVERLAP_MS);
    if (!successor) continue;
    old.id = successor.id;
    old.seen = successor.seen;
    delete old.beside;
    delete old.scene;
    if (successor.scene !== undefined) old.scene = successor.scene;
    next = next.filter((e) => e !== successor);
  }
  return next;
}

/** How many outputs are present now that the expected list has no room for (M9): each of them
 *  vanishes without a red line if it goes away. */
export function unwatchedOutputs(expected: readonly ExpectedOutput[], present: readonly LiveEntry[]): number {
  if (expected.length < MAX_EXPECTED_OUTPUTS) return 0;
  const known = new Set(expected.map((e) => e.id));
  return oneEntryPerOutput(present).filter((o) => !known.has(o.id) && !namesNoScene(o)).length;
}

/** The expected list without one output (the panel's Forget). */
export function forgetOutput(expected: readonly ExpectedOutput[], id: string): ExpectedOutput[] {
  return expected.filter((e) => e.id !== id);
}

/** Whether two expected lists differ in anything but the times: what is worth storing or announcing. */
export function sameOutputs(a: readonly ExpectedOutput[], b: readonly ExpectedOutput[]): boolean {
  return a.length === b.length && a.every((e, i) => e.id === b[i].id && e.name === b[i].name && e.scene === b[i].scene);
}

/** The published OBS scenes, with the version they are of: only a reading of that very version can
 *  judge a scene link's scope by them. */
export interface PublishedScenes {
  v: HeldVersion;
  list: readonly { id: string; graphics: readonly string[] }[];
  /** The ids of the scenes the production has now, published or not. */
  draft?: ReadonlySet<string>;
}

/** The published scenes, when they are of the newest version known: older ones are no evidence. */
function scenesOfNewest(scenes: PublishedScenes | null | undefined, newest: HeldVersion | null): PublishedScenes | null {
  return scenes && newest && scenes.v.n === newest.n && scenes.v.h === newest.h ? scenes : null;
}

/** A scene link whose payload has no such scene: it builds nothing and shows nothing. */
const namesNoScene = (entry: Pick<LiveEntry, 'ready'>): boolean => !!entry.ready && entry.ready.is.some((i) => i.k === 'scene');

/** IS THIS THE LINK OF A SCENE FROM BEFORE OBS SCENES WERE SWITCHED OFF (#5465)? It names no scene,
 *  and the published production has none at all. With scenes still on, a link that names none is a
 *  mistake to put right and keeps reading Not ready. */
function oldSceneLink(entry: Pick<LiveEntry, 'ready'>, published: HeldVersion | null, scenes: PublishedScenes | null | undefined): boolean {
  return namesNoScene(entry) && scenesOfNewest(scenes, published)?.list.length === 0;
}

/**
 * IS THIS SCENE LINK BEHIND IN WHAT IT HOLDS, though its graphics are the published ones (#3541)? A
 * publish that changes only which graphics an OBS scene holds keeps `h` and moves `n`. An output that
 * takes it adopts the new number and a scene link takes the new scope with it, so a link on an older
 * number of the same graphics missed that publish: behind where the scope it reports is not the
 * published scene's. An ordinary output plays every graphic, so the same graphics are all it needs.
 * A link of a build before the scope report cannot say: some of those never move their number on a
 * publish of the same graphics, so it is no evidence. Nor is a list of scenes of another version
 * than the one judged.
 */
export function sceneScopeBehind(entry: Pick<LiveEntry, 'ready' | 'scene'>, published: HeldVersion | null, scenes: PublishedScenes | null | undefined): boolean {
  const v = entry.ready?.v;
  if (!entry.scene || entry.scene.k === undefined || !v || !published || !scenes) return false;
  if (v.h !== published.h || v.n >= published.n) return false;
  if (scenes.v.n !== published.n || scenes.v.h !== published.h) return false;
  const scene = scenes.list.find((s) => s.id === entry.scene!.id);
  return entry.scene.k !== sceneScopeDigest(scene ? scene.graphics : []);
}

/** Is the link's scene published, in a version the link has not taken yet? Then it is behind, and there
 *  is nothing left to publish. */
export function missedItsScene(entry: Pick<LiveEntry, 'ready' | 'scene'>, published: HeldVersion | null, scenes: PublishedScenes | null | undefined): boolean {
  if (sceneScopeBehind(entry, published, scenes)) return true;
  const v = entry.ready?.v;
  return !!v && v.h !== published?.h && !!scenesOfNewest(scenes, published)?.list.some((s) => s.id === entry.scene?.id);
}

/** The stamp with the scenes it checked, when the page knows the scenes of the version it checked. */
export function stampWithScenes(stamp: ReadyStamp, scenes: PublishedScenes | null | undefined): ReadyStamp {
  return scenes && scenes.v.n === stamp.v.n && scenes.v.h === stamp.v.h ? { ...stamp, s: scenesDigest(scenes.list) } : stamp;
}

/** Does a Ready for Live check of the same graphics still cover the published version? A publish that
 *  moves graphics between OBS scenes keeps `h`: the check stands only over the scenes it saw. Without
 *  either side's scenes there is no evidence, and it stands as before. */
function stampCoversScenes(stamp: ReadyStamp, published: HeldVersion, scenes: PublishedScenes | null | undefined): boolean {
  if (stamp.v.n === published.n || stamp.s === undefined) return true;
  if (!scenes || scenes.v.n !== published.n || scenes.v.h !== published.h) return true;
  return stamp.s === scenesDigest(scenes.list);
}

/** An output that has been asked for the published version and has not said yet that it holds it. */
const GETTING_IT = 'Getting the change';

const OLD_SCENE_LINK = 'Old scene link';

/** A scene link opened before the publish that names its scene. */
export const PUBLISH_TO_LOAD = { tone: 'warn', state: 'Publish to load', detail: ['The link loaded before this scene was published. Publish, and it builds the scene’s graphics.'] } satisfies Partial<OutputLine>;

/** One present output's line: the panel's, and an OBS scene row's (control/obsSceneRows.ts).
 *  `updating`: this page has asked for the published version and waits for the output's word. */
export function presentLine(entry: LiveEntry, name: string, published: HeldVersion | null, scenes?: PublishedScenes | null, updating = false): OutputLine {
  /** The header's words while the published version is on its way: the publish itself is done. */
  const onItsWay = updating ? 'Published, updating outputs' : 'Updating outputs';
  const ready = entry.ready;
  const engine = `${entry.engine}${entry.build ? `, build ${entry.build}` : ''}`;
  const detail: string[] = [];
  const base = { id: entry.id, name, present: true, gone: false };
  if (!ready) {
    return {
      ...base,
      tone: 'idle',
      state: 'Connected, but loaded before READY existed',
      detail: [`Reload it to see whether it is ready. ${engine}.`],
    };
  }
  // Published since and not fetched yet, the link is behind, which the lines below say.
  const sceneOut = namesNoScene(entry) && missedItsScene(entry, published, scenes);
  if (namesNoScene(entry) && !sceneOut && entry.scene && scenes?.draft?.has(entry.scene.id)) return { ...base, ...PUBLISH_TO_LOAD };
  if (oldSceneLink(entry, published, scenes)) {
    return {
      ...base,
      tone: 'warn',
      state: 'Old scene link. Remove this source in OBS.',
      detail: ['This production has no OBS scene for this link, so it shows nothing. The link under Browser source shows the whole production.', `${engine}.`],
      broken: OLD_SCENE_LINK,
    };
  }
  detail.push(`${ready.v ? `Holds v${ready.v.n} · ` : ''}${engine}.`);
  // S4, after the fact: a Take that waited past 5 s appeared without its entrance (G2 section 6).
  for (const late of ready.lt ?? []) detail.unshift(`${late.g} appeared without its entrance (loaded after ${Math.round(late.ms / 1000)} s).`);
  if (ready.sounds) detail.push(`Sounds prepared: ${ready.sounds.n} of ${ready.sounds.of} · ${(ready.sounds.bytes / 1048576).toFixed(1)} MiB decoded.${ready.sounds.bytes > 134217728 ? ' Large audio load. Reduce sound lengths or the number of assets before rehearsal.' : ''}`);
  const warn = (state: string, extra: string[] = []): OutputLine => ({ ...base, tone: 'warn', state, detail: extra.concat(detail) });

  // Still loading: nothing else can be judged yet.
  if (ready.n < ready.of) {
    return { ...base, tone: 'idle', state: `Preparing ${ready.n} of ${ready.of}`, detail };
  }
  // Everything that is wrong, most serious first, one line per kind: the first is the headline and
  // the others follow it in the panel ("Also: ..."), each with what to do.
  const problems: { line: string; advice: string[]; short?: string }[] = [];
  // A graphic that cannot play: named, amber, never green.
  const broken = ready.is.filter((i) => isBroken(i) && !(sceneOut && i.k === 'scene'));
  let brokenShort: string | undefined;
  if (broken.length > 0) {
    const first = broken[0];
    const more = broken.length > 1 ? ` and ${plural(broken.length - 1, 'more graphic')}` : '';
    brokenShort = `Not ready: ${first.g ?? 'a graphic'}${more}`;
    problems.push({ line: `Not ready: ${first.g ?? 'a graphic'} (${reasonOf(first)})${more}`, advice: broken.map(adviceOf) });
  }
  // A change of the published version did not prepare: its graphic keeps the frame it has, and
  // the line says which. The status reads it red, like a graphic that cannot play.
  const chg = ready.chg;
  /** The change this output reports, if it is about the published version; one about an older
   *  publish says nothing a newer one has not replaced. */
  // A link that missed a scene-only publish (`scopeBehind`) may still report a change of the publish
  // before it, of the same graphics: that is about an older one too.
  const scopeBehind = sceneScopeBehind(entry, published, scenes);
  const pubChg = chg && published && chg.v.h === published.h && !(scopeBehind && chg.v.n < published.n) ? chg : undefined;
  if (pubChg && pubChg.s === 'failed' && published) {
    const failed = pubChg.is ?? [];
    const names = graphicNames(failed.map((i) => i.g ?? 'a graphic'));
    const changeShort = `Change failed: ${names || 'a graphic'}`;
    brokenShort = brokenShort ?? changeShort;
    problems.push({
      line: failed.length === 1 ? `${changeShort} (${reasonOf(failed[0])})` : changeShort,
      // Not `adviceOf`: the graphic still plays here, in the version it had before v<n>.
      advice: failed.map((i) => `${i.g ?? 'A graphic'}: v${published.n} ${reasonOf(i)}${i.d ? ` (${i.d})` : ''}. It keeps playing its previous version here. Fix it in the editor and publish again.`),
    });
  }
  // A change of the published version waits because its graphic is on air here (G1): named, and
  // only while it waits.
  // O3 (live-publishing G2 section 5): prepared and on air here, it takes its new design at its next
  // Take, and that is green. Only the graphics listed in `w` of a `waiting` report: a whole-page
  // reload waiting for air (no `w`) keeps its amber words below.
  const waitingFor = pubChg && pubChg.s === 'waiting' && pubChg.w && pubChg.w.length > 0 && published ? pubChg.w : null;
  const nextTake = waitingFor ? `${graphicNames(waitingFor)}: new design at next Take` : null;
  // A change still being built reads amber "Updating outputs" (O2), naming what is still loading.
  if (pubChg && pubChg.s === 'preparing' && published) {
    const building = pubChg.b && pubChg.b.length > 0 ? pubChg.b : [];
    problems.push({
      line: building.length > 0 ? `Updating outputs: ${graphicNames(building)} loading` : updating ? GETTING_IT : 'Updating outputs',
      short: onItsWay,
      advice: [
        `Preparing v${published.n}: ${pubChg.n} of ${pubChg.of} done.${building.length > 0 ? ` ${listWords(building)} ${building.length === 1 ? 'plays its' : 'play their'} previous design if taken before ${building.length === 1 ? 'it loads' : 'they load'}.` : ''}`,
      ],
    });
  }
  // Degraded: reachable, but a guarantee fails.
  const degraded: { line: string; advice: string; short?: string }[] = [];
  if (entry.log === false) {
    degraded.push({
      line: LATE_LINE,
      short: 'Commands slow',
      advice: 'It is not on the live channel, so what you take reaches it through the 30 s poll. Check its network, or reload it.',
    });
  } else if (entry.cmd === false) {
    degraded.push({ line: 'Commands may arrive late', short: 'Commands slow', advice: 'Its fast road has not joined, so commands come by the log, a few hundred ms slower.' });
  }
  degraded.push(...degradedLines(ready.is));
  // Preparing the published version is the one way of being behind that is on its way to being
  // fixed: it reads as the plan's "Ready · 1 change preparing", green, below.
  const preparingPublished = pubChg?.s === 'preparing';
  // A change that failed for the published version already says why this output is behind, and
  // pressing Prepare for Live again would not fix it: no second line for it.
  const failedPublished = pubChg?.s === 'failed';
  const behind =
    !preparingPublished &&
    !failedPublished &&
    !waitingFor &&
    !!published &&
    ((published.h !== (ready.v?.h ?? '') && (!ready.v || ready.v.n < published.n)) || scopeBehind);
  if (behind) {
    // What the output reports about the published version only: a report about an older one says
    // nothing true about this one.
    const waits = pubChg?.s === 'waiting' ? pubChg : undefined;
    const unreachable = waits?.why === 'unreachable';
    degraded.push({
      line: updating && !waits ? GETTING_IT : ready.v ? `Behind: showing v${ready.v.n}` : 'Behind: showing an older version',
      short: unreachable ? 'Page not reachable' : waits ? 'Waiting for clear' : onItsWay,
      advice: unreachable
        ? `v${published.n} is prepared, but this output could not reach its own page to reload onto it. It retries automatically. Check this playout computer's network.`
        : waits
          ? `v${published.n} is prepared, but ${plural(waits.air ?? 1, 'graphic')} ${waits.air === 1 ? 'is' : 'are'} on air here. Preparation resumes automatically after all graphics are off air. Keep running the current prepared cues while output and connection checks stay green.`
          : `v${published.n} is published${updating && ready.v ? `; this output still shows v${ready.v.n}` : ''}. A deferred preparation retries automatically. Check now asks again.`,
    });
  }
  for (const d of degraded) problems.push({ line: d.line, short: d.short, advice: [d.advice] });
  // A prepared design waiting on air beside a problem is said after it, never as one.
  const waitsToo = pubChg && pubChg.w && pubChg.w.length > 0 && published ? `${graphicNames(pubChg.w)}: new design at next Take` : null;
  if (problems.length > 0) {
    // What to do first, then what else is wrong, then who it is.
    const others = problems.slice(1).map((p) => p.line).concat(waitsToo ? [waitsToo] : []);
    const also = others.length > 0 ? [`Also: ${others.join('; ')}.`] : [];
    const line = warn(problems[0].line, problems[0].advice.concat(also, ...problems.slice(1).map((p) => p.advice)));
    return { ...line, ...(brokenShort ? { broken: brokenShort } : {}), ...(problems[0].short ? { short: problems[0].short } : {}) };
  }
  if (nextTake && published && waitingFor) {
    return { ...base, tone: 'ok', state: nextTake, detail: [`${listWords(waitingFor)} ${waitingFor.length === 1 ? 'takes' : 'take'} v${published.n} at ${waitingFor.length === 1 ? 'its' : 'their'} next Take.`].concat(detail) };
  }
  return { ...base, tone: 'ok', state: 'Ready for playout', detail };
}

/**
 * THE READY LINE, decided once for both operator surfaces.
 *
 * From the outputs' own entries while this page's Presence is joined and there is an output to talk
 * about (present, or expected and gone). Otherwise, and also when every output present was loaded
 * before this step and none is missing, Step 1's health line (`fallback`) stands exactly as it was:
 * a server without the live topic, or an old output, reads as it did yesterday.
 */
export function describeReadiness(input: {
  presence: 'off' | 'joining' | 'joined' | 'down';
  peers: readonly LiveEntry[];
  expected: readonly ExpectedOutput[];
  /** The newest published version this page knows (its resolve, its own publish, an operator's
   *  announcement); raised further by any output holding a newer one. */
  published: HeldVersion | null;
  stamp?: ReadyStamp | null;
  /** The published OBS scenes this page knows, with their version (`sceneScopeBehind`). */
  scenes?: PublishedScenes | null;
  /** This page has asked the outputs for the published version and waits for their word: one that
   *  has not said it yet is getting it, not behind. */
  updating?: boolean;
  /** Step 1's line, for when READY has nothing to say. */
  fallback: OutputHealth;
  now: number;
}): ReadinessView {
  const fallbackView = (): ReadinessView => ({
    summary: { ...input.fallback, ready: 0, outputs: input.fallback.outputs },
    outputs: [],
  });
  if (input.presence !== 'joined') return fallbackView();
  const present = oneEntryPerOutput(input.peers);
  const published = newestVersion(input.published, ...present.map((o) => o.ready?.v));
  const presentIds = new Set(present.map((o) => o.id));
  const gone = input.expected.filter((e) => !presentIds.has(e.id));
  if (present.length === 0 && gone.length === 0) return fallbackView();
  if (gone.length === 0 && present.every((o) => !o.ready)) {
    return { summary: { ...input.fallback, ready: 0 }, outputs: present.map((o) => presentLine(o, outputName(o), published, input.scenes, input.updating)) };
  }

  // Names, told apart when two outputs share one ("OBS · Chromium 127", "OBS · Chromium 127 #2").
  const order = input.expected.map((e) => e.id);
  const rank = (id: string) => {
    const at = order.indexOf(id);
    return at < 0 ? order.length : at;
  };
  const lines: OutputLine[] = [
    ...present.map((o) => presentLine(o, outputName(o), published, input.scenes, input.updating)),
    ...gone.map((e): OutputLine => {
      // `seen` 0: announced while it was present, and this page never saw it leave.
      const age = e.seen > 0 ? input.now - e.seen : NOT_ANSWERING_MS;
      const late = age >= NOT_ANSWERING_MS;
      return {
        id: e.id,
        name: e.name,
        tone: late ? 'bad' : 'idle',
        state: `not answering${e.seen > 0 ? ` (${ageWords(age)})` : ''}`,
        detail: [
          late
            ? 'It was connected and is gone. Check that its browser source or CasparCG layer is still open on the output URL, or forget it if it is not coming back.'
            : 'It has just left; a reloading output is back in a few seconds.',
        ],
        present: false,
        gone: true,
      };
    }),
  ].sort((a, b) => rank(a.id) - rank(b.id));
  const seen = new Map<string, number>();
  for (const line of lines) {
    const n = (seen.get(line.name) ?? 0) + 1;
    seen.set(line.name, n);
    if (n > 1) {
      line.name = `${line.name} #${n}`;
    }
  }

  // Beside an output of the production, an old scene link is only listed: it takes nothing off air,
  // so it must not hide a real fault. Alone, nothing plays the production, and the status says so.
  if (lines.some((l) => l.broken !== OLD_SCENE_LINK)) {
    for (const line of lines) {
      if (line.broken !== OLD_SCENE_LINK) continue;
      delete line.broken;
      line.tone = 'idle';
      line.retired = true;
    }
  }
  const counted = lines.filter((l) => !l.retired);
  const total = counted.length;
  const readyCount = lines.filter((l) => l.tone === 'ok').length;
  const of = `${readyCount} of ${total} output${total === 1 ? '' : 's'}`;
  // A gone output's state is about it by name ("CasparCG 1-20 not answering (40 s)"); a present
  // one's is prefixed with its name only when there is more than one to tell apart.
  const headline = (line: OutputLine) => (!line.present ? `${line.name} ${line.state}` : total > 1 ? `${line.name}: ${line.state}` : line.state);
  const why = lines.map((l) => `${l.name}: ${l.state}.${l.detail.length ? ` ${l.detail[0]}` : ''}`).join('\n');
  const firstBroken = lines.find((l) => l.present && l.broken);
  const broken = firstBroken
    ? { line: headline(firstBroken), short: total > 1 ? `${firstBroken.name}: ${firstBroken.broken}` : firstBroken.broken! }
    : null;
  const lost = lines.find((l) => l.gone && l.tone === 'bad')?.name;
  /** The line is the dot, the deciding words (`lead`) and, red, the count. */
  const summary = (tone: ReadyTone, lead: string, short: string, { suffix = '', preparing = false } = {}): ReadinessView => ({
    summary: {
      tone,
      label: `${TONE_DOT[tone]} ${lead}${suffix}`,
      short: `${TONE_DOT[tone]} ${short}`,
      why,
      show: true,
      outputs: total,
      ready: readyCount,
      source: 'ready',
      lead,
      preparing,
      broken,
      lost,
    },
    outputs: lines,
  });

  const bad = lines.filter((l) => l.tone === 'bad');
  if (bad.length > 0) return summary('bad', headline(bad[0]), `${readyCount}/${total} ready`, { suffix: ` · ${of} ready` });
  const warn = lines.filter((l) => l.tone === 'warn');
  if (warn.length > 0) {
    const view = summary('warn', headline(warn[0]), `${readyCount}/${total} ready`);
    return warn[0].short ? { ...view, summary: { ...view.summary, leadShort: warn[0].short } } : view;
  }
  const preparing = present
    .filter((o) => o.ready && o.ready.n < o.ready.of)
    .sort((a, b) => a.ready!.n / Math.max(1, a.ready!.of) - b.ready!.n / Math.max(1, b.ready!.of));
  if (preparing.length > 0) {
    const r = preparing[0].ready!;
    return summary('idle', `Preparing ${r.n} of ${r.of}`, `${r.n}/${r.of}`, { preparing: true });
  }
  const idle = counted.filter((l) => l.tone === 'idle');
  if (idle.length > 0) return summary('idle', headline(idle[0]), `${readyCount}/${total} ready`);
  const changing = lines.find((l) => l.state.indexOf('new design at next Take') >= 0);
  if (changing) return summary('ok', changing.state, `Ready ${readyCount}/${total}`);
  const stamp = input.stamp;
  if (stamp && published && stamp.v.h === published.h && stampCoversScenes(stamp, published, input.scenes) && stamp.problems === 0 && stamp.warnings === 0) {
    return summary('ok', `Ready for Live · ${of} · checked ${clockWords(stamp.at)}`, `Ready ${readyCount}/${total}`);
  }
  return summary('ok', `Ready for playout · ${of}`, `Ready ${readyCount}/${total}`);
}
