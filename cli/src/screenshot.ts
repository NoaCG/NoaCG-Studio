// Screenshots: frames of a composed document - the agent's eyes.
//
// The bridge composes the document (the studio's own preview composition, parked at the settled
// on-air state, or the stress frame, or nothing at all for "off"). This renders it in a page of
// its own at the APP ORIGIN - a blank page the CLI serves itself, then `setContent`, which keeps
// the page's URL, so the document's relative `/fonts/...` references resolve against the
// deployment exactly as they do in the studio - waits for fonts and two frames, then re-rasterises
// the settled frame before the shutter: a graphic's panel is a promoted compositor layer
// (`will-change`), rasterised mid-entrance and never again, so a frame taken without that step
// carries a texture from half a second earlier (scripts/pro-spike.mjs `rasterSettledFrame`,
// measured 2026-08-16). `omitBackground` keeps every unpainted pixel transparent, which is the
// only honest picture of a graphic composited over video - unless a background is asked for,
// which is painted on the root BEHIND the graphic, never into its tree.
//
// A SEQUENCE render (`shootSequence`) drives the bare "off" document the way an operator does -
// Take, the graphic's own events with the payload a press carries, field updates, Next, Out - and
// shoots at a chosen time after the last of them. Time runs on Playwright's clock, paused once the
// document has loaded and moved only by the run, so "4 s after Start timer" is the same frame
// every time and "2 minutes later" costs a second, not two minutes. `walkStates` uses it to find
// and shoot every machine state a graphic's events reach (`validate --screenshots`).

import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { adjustedValue } from './adjustedValue.js';
import { launchBrowser, newBenchContext, SiteUnreachable, withTimeout, type BenchContext, type Site } from './browser.js';
import type { BridgeClient, BridgeTypeSummary, ControlButton, SpxTemplate } from './bridgeClient.js';
import { mustBeInside } from './folderGuard.js';
import { UsageError } from './output.js';
import { readTexts, settledTexts, type TextRead } from './pictureText.js';
import { readStandings, standingsProblem } from './standings.js';
import { writeWholeFile } from './wholeFile.js';

export interface ShotOptions {
  width?: number;
  height?: number;
  /** How long to let the document settle after fonts are ready (ms). */
  settleMs?: number;
  /** A CSS `background` value painted behind the graphic (`resolveBackground`); none = transparent. */
  background?: string | null;
  /** What the caller called the background, for an error about it (`--background`, `"background"`). */
  backgroundArg?: string;
  /** Encode a frame over a background as JPEG. Such a frame has no alpha to keep, and over the
   *  video plate a full-HD PNG is about 0.9 MB, which an MCP answer of several frames cannot carry.
   *  A transparent frame stays PNG whatever this says. */
  compact?: boolean;
  /** Read something off the settled page, just before the shutter. */
  atRest?: (page: Page) => Promise<void>;
}

// ── What the caller called each argument ─────────────────────────────────────

/** The terminal and the MCP tool name the same inputs differently; an error names the one the
 *  caller used, so it can be fixed without translating it first. */
export interface ArgNames {
  /** One operator op, as the caller wrote it. */
  event: (op: string) => string;
  background: string;
}
export const TERMINAL_ARGS: ArgNames = { event: (op) => `--event ${op}`, background: '--background' };

/** JPEG quality for a compact frame: text edges stay clean at full HD (judged on the video plate). */
const JPEG_QUALITY = 85;

/** Take the shutter: PNG with transparency kept, or JPEG for a compact frame over an opaque ground. */
async function capture(page: Page, opts: ShotOptions, style?: string): Promise<Uint8Array> {
  const buffer = opts.compact && opaqueGround(opts.background)
    ? await page.screenshot({ style, type: 'jpeg', quality: JPEG_QUALITY })
    : await page.screenshot({ style, omitBackground: true, type: 'png' });
  return new Uint8Array(buffer);
}

/** Keep a picture, unless a part of the site was lost while it was made. The shutter itself waits for
 *  fonts, so only now is that known. */
async function keep(bench: BenchContext, image: Uint8Array, outPath: string | undefined): Promise<void> {
  bench.unbroken();
  if (!outPath) return;
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await writeWholeFile(outPath, image);
}

/** The image type of frame bytes, read off the bytes themselves. */
export const mimeTypeOf = (bytes: Uint8Array): 'image/jpeg' | 'image/png' => (bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg' : 'image/png');

// ── Backgrounds ───────────────────────────────────────────────────────────────

/** A defocused broadcast frame: bright and dark regions, soft colour, no flat area large enough
 *  to flatter a plate of either polarity. CSS only, so the CLI ships no binary for it. */
export const VIDEO_PLATE = [
  'radial-gradient(ellipse 34% 30% at 16% 20%, rgba(255, 212, 150, 0.9), rgba(255, 212, 150, 0) 72%)',
  'radial-gradient(ellipse 28% 34% at 84% 16%, rgba(130, 175, 255, 0.75), rgba(130, 175, 255, 0) 70%)',
  'radial-gradient(ellipse 50% 24% at 56% 60%, rgba(236, 240, 246, 0.92), rgba(236, 240, 246, 0) 72%)',
  'radial-gradient(ellipse 22% 18% at 36% 40%, rgba(70, 120, 90, 0.7), rgba(70, 120, 90, 0) 70%)',
  'radial-gradient(ellipse 38% 34% at 10% 90%, rgba(8, 10, 18, 0.95), rgba(8, 10, 18, 0) 72%)',
  'radial-gradient(ellipse 32% 28% at 90% 88%, rgba(170, 40, 52, 0.7), rgba(170, 40, 52, 0) 70%)',
  'linear-gradient(180deg, #4a515e 0%, #6b707a 42%, #33363d 78%, #1d1f24 100%)',
].join(', ');

/** The transparency checker `--background checker` paints, and `noacg preview`'s default ground. */
export const CHECKER = 'repeating-conic-gradient(#cfcfcf 0% 25%, #f2f2f2 0% 50%) 0 0 / 32px 32px';

/** A bright daylight frame - sky, a pale wall, sunlit ground - so a graphic that only reads over
 *  dark video is seen failing (`noacg coverage`'s second ground). */
export const LIGHT_PLATE = [
  'radial-gradient(ellipse 40% 30% at 20% 18%, rgba(255, 255, 255, 0.95), rgba(255, 255, 255, 0) 70%)',
  'radial-gradient(ellipse 30% 26% at 78% 70%, rgba(255, 236, 196, 0.9), rgba(255, 236, 196, 0) 72%)',
  'radial-gradient(ellipse 36% 22% at 50% 92%, rgba(196, 214, 170, 0.85), rgba(196, 214, 170, 0) 72%)',
  'linear-gradient(180deg, #cfe3f5 0%, #eef2f4 46%, #f4efe4 76%, #d9d2c1 100%)',
].join(', ');

/** A busy picture: hard edges, small detail and both polarities everywhere, the crowd or market
 *  behind a brief's `busy:` background (`noacg coverage`). */
export const BUSY_PLATE = [
  'repeating-linear-gradient(115deg, rgba(255, 255, 255, 0.55) 0 6px, rgba(0, 0, 0, 0) 6px 22px)',
  'repeating-linear-gradient(25deg, rgba(10, 12, 20, 0.6) 0 9px, rgba(0, 0, 0, 0) 9px 31px)',
  'radial-gradient(circle at 30% 40%, #e8b33c 0 8%, rgba(0, 0, 0, 0) 9%)',
  'radial-gradient(circle at 72% 30%, #2f7fd8 0 7%, rgba(0, 0, 0, 0) 8%)',
  'radial-gradient(circle at 55% 75%, #d8452f 0 9%, rgba(0, 0, 0, 0) 10%)',
  'linear-gradient(90deg, #6d5a3a 0%, #c9c2b0 25%, #3b4a2e 50%, #e9e4d8 75%, #2a2c33 100%)',
].join(', ');

const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

/** Does a `--background` name an image file, rather than a ground or a colour? */
export const isImageFile = (spec: string): boolean => path.extname(spec.trim()).toLowerCase() in IMAGE_TYPES;

/** The named grounds: `--background video|light|busy`, and the grounds `noacg coverage` shoots on. */
export const GROUND_PLATES = { video: VIDEO_PLATE, light: LIGHT_PLATE, busy: BUSY_PLATE } as const;

/** A ground with no see-through part, so a frame over it has no alpha a JPEG would flatten: the
 *  plate, the checker, a JPEG still, or a colour written without alpha. A PNG or WebP still, or a
 *  colour that may carry alpha, is not assumed opaque. */
function opaqueGround(background: string | null | undefined): boolean {
  if (!background) return false;
  if ([CHECKER, ...Object.values(GROUND_PLATES)].includes(background) || background.startsWith('url("data:image/jpeg')) return true;
  if (background.startsWith('url(')) return false;
  return !/transparent|rgba|hsla|\/|^#([0-9a-f]{4}|[0-9a-f]{8})$/i.test(background.trim());
}

/** `--background`: transparent | checker | video | a CSS colour | a local image file. Returns the
 *  CSS `background` value to paint, or null for transparent. A colour is checked by the page. */
export async function resolveBackground(spec: string | undefined, arg = TERMINAL_ARGS.background): Promise<string | null> {
  const s = (spec ?? '').trim();
  if (!s || s === 'transparent' || s === 'none') return null;
  if (s === 'checker') return CHECKER;
  if (Object.hasOwn(GROUND_PLATES, s)) return GROUND_PLATES[s as keyof typeof GROUND_PLATES];
  const type = IMAGE_TYPES[path.extname(s).toLowerCase()];
  if (type) {
    await mustBeInside(s);
    const bytes = await fs.readFile(path.resolve(s)).catch(() => null);
    if (!bytes) throw new UsageError(`${arg}: no image at ${path.resolve(s)}.`);
    return `url("data:${type};base64,${bytes.toString('base64')}") center / cover no-repeat`;
  }
  // Anything else is a colour; only characters a colour can hold reach the style rule.
  if (!/^[#a-z0-9(),.%\s/-]+$/i.test(s)) throw new UsageError(`${arg} is transparent, checker, video, light, busy, a CSS colour or a .png/.jpg/.webp file; got "${s}".`);
  return s;
}

/** Paint the ground on the root, behind the graphic and outside its tree. Done as soon as the
 *  document is open, so a colour the page does not know fails before any time is spent. */
export async function paintBackground(page: Page, background: string | null | undefined, arg = TERMINAL_ARGS.background): Promise<void> {
  if (!background) return;
  if (!(await page.evaluate((value) => CSS.supports('background', value), background))) {
    throw new UsageError(`${arg}: "${background}" is not a CSS colour (nor transparent, checker, video, light, busy or an image file).`);
  }
  await page.addStyleTag({ content: `html { background: ${background} !important; }` });
}

// ── One document in one page ──────────────────────────────────────────────────

/** Open `html` in `page` at the app origin. The page first loads a blank document the CLI serves
 *  itself (not the app's bridge, whose bundle would cost every frame a full app load). */
async function openDocument(page: Page, appOrigin: string, html: string, opts: ShotOptions, beforeContent?: () => Promise<void>): Promise<void> {
  const blank = `${appOrigin}/__noacg-frame.html`;
  await page.route(blank, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>frame</title>' }));
  await page.setViewportSize({ width: opts.width ?? 1920, height: opts.height ?? 1080 });
  await page.goto(blank, { waitUntil: 'domcontentloaded' });
  await beforeContent?.();
  await page.setContent(html, { waitUntil: 'load' });
  await paintBackground(page, opts.background, opts.backgroundArg);
}

/** `settle` waits between the passes: two animation frames, or, where a paused clock drives no
 *  frames (a sequence render), a little real time after forcing layout. */
async function rasterSettledFrame(page: Page, settle?: () => Promise<void>): Promise<void> {
  const hintOff = await page.addStyleTag({ content: '*{will-change:auto !important}' });
  const twoFrames =
    settle ??
    (() =>
      page.evaluate(async () => {
        document.body.getBoundingClientRect();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }));
  await twoFrames();
  await hintOff.evaluate((el) => (el as Element).remove());
  await twoFrames();
}

/** Render `html` at the app origin and return the frame's bytes (also written to `outPath` when given). */
export async function shoot(bench: BenchContext, appOrigin: string, html: string, outPath: string | undefined, opts: ShotOptions = {}): Promise<Uint8Array> {
  const page = await bench.newPage();
  try {
    await openDocument(page, appOrigin, html, opts);
    await page.evaluate(async (settleMs) => {
      try {
        await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))]);
      } catch {
        /* no fonts */
      }
      await new Promise((resolve) => setTimeout(resolve, settleMs));
    }, opts.settleMs ?? 1500);
    await rasterSettledFrame(page);
    await opts.atRest?.(page);
    const image = await capture(page, opts);
    await keep(bench, image, outPath);
    return image;
  } finally {
    await page.close().catch(() => undefined);
    bench.unbroken();
  }
}

// ── Operator sequences ────────────────────────────────────────────────────────


/** One thing an operator does to a graphic on air. */
export type FrameOp =
  | { kind: 'take' }
  | { kind: 'next' }
  | { kind: 'out' }
  | { kind: 'event'; event: string }
  | { kind: 'set'; key: string; value: string }
  | { kind: 'wait'; ms: number };

/** The machine's pointers as the graphic reports them (`noacgMachineState()`). */
export type MachineState = { groups: Record<string, string> } & Record<string, unknown>;

/** Time between two ops, and from the last op to the shutter by default: long enough for an
 *  entrance or a state transition to land, which is what an operator waits for before the next press. */
const STEP_MS = 1500;

/** `4s`, `1.5s`, `1500ms`, `2m`, `1:30`, or a bare `0`; any other bare number is refused. */
export function parseDuration(text: string, flag: string): number {
  const s = text.trim().toLowerCase();
  let m = /^(\d+):([0-5]\d)$/.exec(s);
  if (m) return (Number(m[1]) * 60 + Number(m[2])) * 1000;
  m = /^(\d+(?:\.\d+)?)\s*(ms|s|m)?$/.exec(s);
  if (!m) throw new UsageError(`${flag} expects a duration like 4s, 1.5s, 800ms, 2m or 1:30; got "${text}".`);
  const n = Number(m[1]);
  // A bare number has no safe reading: agents have meant both seconds (`1.5`) and milliseconds
  // (`1200`), and either guess shoots a frame they did not ask for (issue #769). Zero needs no unit.
  if (!m[2] && n !== 0) throw new UsageError(`${flag} ${text}: give the unit, ${m[1]}s or ${m[1]}ms (also 2m or 1:30).`);
  const ms = m[2] === 's' ? n * 1000 : m[2] === 'm' ? n * 60_000 : n;
  if (ms > 60 * 60_000) throw new UsageError(`${flag}: ${text} is more than an hour.`);
  return Math.round(ms);
}

/** Read `--event` values into ops. Each value is ONE op: a declared event, next, out, take,
 *  field=value, wait:<duration>, or event:<name> for an event named like one of the words.
 *  `arg` names an op in an error the way the caller wrote it. */
export function parseOps(values: string[], buttons: ControlButton[], fieldIds: string[], arg = TERMINAL_ARGS.event): FrameOp[] {
  const events = buttons.map((b) => b.event);
  const listEvents = () => (events.length ? `This graphic's events: ${events.join(', ')}.` : 'This graphic declares no events (no buttons).');
  return values.map((raw): FrameOp => {
    const v = raw.trim();
    const eq = /^([A-Za-z_][\w-]*)=/.exec(v);
    if (eq) {
      if (!fieldIds.includes(eq[1])) throw new UsageError(`${arg(v)}: no field "${eq[1]}". Fields: ${fieldIds.join(', ')}.`);
      return { kind: 'set', key: eq[1], value: v.slice(eq[0].length) };
    }
    if (v.startsWith('wait:')) return { kind: 'wait', ms: parseDuration(v.slice(5), arg(v)) };
    if (v === 'take' || v === 'next' || v === 'out') return { kind: v };
    const name = v.startsWith('event:') ? v.slice(6) : v;
    if (!events.includes(name)) throw new UsageError(`${arg(v)}: not an event this graphic declares, and not take, next, out, field=value or wait:<duration>. ${listEvents()}`);
    return { kind: 'event', event: name };
  });
}

function describeOp(op: FrameOp): string {
  switch (op.kind) {
    case 'event':
      return op.event;
    case 'set':
      return `${op.key}=${op.value}`;
    case 'wait':
      return `wait:${op.ms}ms`;
    default:
      return op.kind;
  }
}

/**
 * What one press of an event button carries - a port of the studio's own rule
 * (src/control/controlModel.ts `eventPayload`, with `adjustedValue`, `addedValue` and
 * `removedValue`), so a frame shows what the operator's press would put on air: `payload` fields
 * at their current value, `adjust` moved by its delta, `set` at the declared figure, `add` and
 * `remove` a line of a list field. Undefined = the event fires bare.
 */
function eventPayload(button: ControlButton, valueOf: (key: string) => string | undefined): Record<string, string> | undefined {
  const lines = (v: string | undefined) => String(v ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  const payload: Record<string, string> = {};
  for (const key of button.payload ?? []) {
    const value = valueOf(key);
    if (value !== undefined) payload[key] = String(value);
  }
  for (const [key, delta] of Object.entries(button.adjust ?? {})) payload[key] = adjustedValue(valueOf(key), delta, button.min?.[key]);
  for (const [key, value] of Object.entries(button.set ?? {})) payload[key] = value;
  for (const [key, source] of Object.entries(button.add ?? {})) {
    const line = String(valueOf(source) ?? '').trim();
    if (!line) continue;
    const list = lines(valueOf(key));
    if (!list.includes(line)) list.push(line);
    payload[key] = list.join('\n');
  }
  for (const [key, source] of Object.entries(button.remove ?? {})) {
    const line = String(valueOf(source) ?? '').trim();
    if (!line) continue;
    const list = lines(valueOf(key));
    const at = list.lastIndexOf(line);
    if (at !== -1) {
      list.splice(at, 1);
      payload[key] = list.join('\n');
    }
  }
  return Object.keys(payload).length ? payload : undefined;
}

export interface SequenceOptions extends ShotOptions {
  /** Check these sponsor slots only in settled coverage renders. */
  sponsorStrip?: string[];
  standings?: true | 'headings';
  /** Read the ticker category at the final shutter of a settled coverage render. */
  readTickerLabel?: boolean;
  /** Read what each settled text is covered by: the stand-in pictures in `data`, by data URI. */
  readTexts?: Record<string, string>;
  /** The data the Take airs (and every later update starts from). */
  data: Record<string, string>;
  /** The ops after the Take. A sequence that does not start with `take` gets one. */
  ops: FrameOp[];
  /** Time from the last op to the shutter (default STEP_MS). */
  atMs?: number;
  /** The graphic's buttons, for the payload each event press carries. */
  buttons: ControlButton[];
  /** The longest this render may take (default SEQUENCE_DEADLINE_MS). */
  deadlineMs?: number;
  /** A STRIP instead of one frame: shoot at each of these times after the last op, in one run
   *  (`noacg coverage`'s entrance, transition and exit strips). Overrides `atMs`. */
  offsets?: number[];
  /** Field ids to crop at native pixels from the last frame, where the element can be found and
   *  has a size (`noacg coverage`'s detail crops). */
  crops?: string[];
  /** The offset that means SETTLED (`noacg coverage`'s 1.5 s): it waits at least until the
   *  timelines the last op started have ended, and each op before the last waits for its own,
   *  as an operator does before the next press. Without it every wait is fixed. */
  settleAt?: number;
}

/** What one op of a sequence did, and the frame once it had settled. */
export interface Press {
  /** The op, as `describeOp` writes it. */
  op: string;
  /** The machine's groups this op moved: from and to. */
  moved: Array<{ group: string; from: string; to: string }>;
  /** An event the graphic has no arrow for where it stands, so the press did nothing and what it
   *  carried was dropped. Known only from a graphic that runs NoaCG's machine. */
  refused: boolean;
  /** The field values it changed: what a press carries, or an update. */
  values: Array<{ key: string; from: string; to: string }>;
  /** What the graphic's own code threw. */
  threw: string[];
  /** The settled frame is the one before it, pixel for pixel. An effect that plays and ends, such
   *  as a flash, looks like this too. */
  unchanged: boolean;
  image: Uint8Array;
}

/** `shootPresses`: a frame after EVERY op instead of one after the last. */
interface EachPress {
  /** Filled as the run goes, so a run that dies keeps what came before. */
  presses: Press[];
  /** Given the frame before the Take: the ground alone. */
  before?: Uint8Array;
  /** Press nothing more after this time (`Date.now()`). */
  until?: number;
}

export interface SequenceShot {
  sponsorStripProblem?: string | null;
  standingsProblem?: string | null;
  /** One entry per visible label block, including a block left blank on screen. */
  tickerLabels?: string[];
  /** The settled texts and the frame they were read from, when `readTexts` asked for them. */
  reads?: SettledRead[];
  /** The frame: PNG, or JPEG when `compact` and over a background. */
  image: Uint8Array;
  /** The ops that ran, the Take included, as `describeOp` writes them. */
  ran: string[];
  /** The time from the last op to the shutter that was actually used. */
  atMs: number;
  /** The machine's pointers at the shutter; null for a graphic without a machine. */
  machine: MachineState | null;
  /** Things the agent must hear: an event that moved nothing, a call that threw. */
  notes: string[];
  /** The events whose press left the machine where it was, with the note that says so. */
  unmoved: Array<{ event: string; note: string }>;
  /** The events after which the machine stood where it did before, answered or not. */
  kept: string[];
  /** Every frame shot, in time order, the last being `image` (one entry without `offsets`). */
  strip: Array<{ atMs: number; image: Uint8Array }>;
  /** The detail crops `crops` asked for, of the last frame. */
  crops: Array<{ key: string; image: Uint8Array; box: { x: number; y: number; width: number; height: number } }>;
}

/** The longest one sequence render may take before its context is closed: a template that spins
 *  in an event handler must not hold `screenshot` or `validate` for ever (browser.ts). */
const SEQUENCE_DEADLINE_MS = 90_000;

/** Time enough for one frame, in which a dispatched event reaches the machine. */
const FIRST_FRAME_MS = 20;
const SLICE_MS = 100;

async function machineState(page: Page): Promise<MachineState | null> {
  return page.evaluate(() => {
    try {
      const w = window as unknown as { noacgMachineState?: () => unknown };
      const s = w.noacgMachineState ? w.noacgMachineState() : null;
      return s && typeof s === 'object' && (s as { groups?: unknown }).groups ? (s as MachineState) : null;
    } catch {
      return null;
    }
  });
}

/** Move the document's time on by `ms`: Playwright's clock for the template's timers, frames and
 *  GSAP, and the same amount for the CSS animations and transitions, which that clock does not
 *  drive. Those are HELD (paused by us) between advances and moved by hand, so real time spent
 *  in round trips never reaches them. One that starts during a step joins the held set at its end,
 *  from its beginning. So a step stops first after one frame, where a press lands, and then every
 *  100 ms for two seconds, where a timer starts the next fade: each then runs for the rest of it. */
async function advance(page: Page, ms: number): Promise<void> {
  for (let at = 0; at < ms; ) {
    const slice = Math.min(ms - at, at === 0 ? FIRST_FRAME_MS : at < 2000 ? SLICE_MS : Infinity);
    await step(page, slice);
    at += slice;
  }
}

export async function step(page: Page, ms: number): Promise<void> {
  // step = 0 holds what is running now (an op may just have started it); then, after the clock
  // has run, every held animation moves by the step and any that started during it is held.
  const hold = (step: number) =>
    page.evaluate((step) => {
      // The document's own timeline: real time, which the paused clock does not hold.
      const w = window as unknown as { __noacgHeld?: WeakSet<Animation>; __noacgHeldAt?: number };
      const now = Number(document.timeline.currentTime ?? 0);
      const held = (w.__noacgHeld ??= new WeakSet<Animation>());
      const all = document.getAnimations?.() ?? [];
      for (const a of all) if (step && held.has(a) && a.playState === 'paused' && typeof a.currentTime === 'number') a.currentTime += step;
      for (const a of all) {
        if (a.playState === 'running') {
          a.pause();
          // What real time a new one ran since the last hold is no part of the run's own time. One
          // further along than that was put there by the graphic (a ring that resumes half way).
          const css = a instanceof CSSTransition || a instanceof CSSAnimation;
          if (css && !held.has(a) && typeof a.currentTime === 'number' && a.currentTime > 0 && a.currentTime <= now - (w.__noacgHeldAt ?? 0) + 1) a.currentTime = 0;
          held.add(a);
        }
      }
      w.__noacgHeldAt = now;
    }, step);
  await hold(0);
  await page.clock.runFor(ms);
  await hold(ms);
}

/** The longest a settled frame waits for a timeline: under coverage's 10 s frame, and a bound on
 *  a timeline that only looks finite. */
const SETTLE_CAP_MS = 9000;

/**
 * How long until every finite timeline now running in the page has ended, in ms: GSAP's (an
 * endless loop's finite parts only, as the OBS overlay finishes them) and the CSS animations,
 * which `advance` holds paused. A step that runs 1.8 s is not settled at 1.5 s (#3213).
 */
async function timelinesEndIn(page: Page): Promise<number> {
  return page.evaluate(() => {
    type Tl = {
      totalDuration(): number; totalTime(): number; time(): number; startTime(): number; timeScale(): number;
      paused(): boolean; reversed(): boolean; getChildren?(nested: boolean, tweens: boolean, timelines: boolean): Tl[];
    };
    const w = window as unknown as { gsap?: { globalTimeline?: Tl }; __noacgHeld?: WeakSet<Animation> };
    let end = 0;
    try {
      const root = w.gsap?.globalTimeline;
      for (const kid of root?.getChildren?.(false, true, true) ?? []) {
        const scale = Math.abs(kid.timeScale());
        const total = kid.totalDuration();
        // A paused or frozen timeline is not running, and a delayed call (no length of its own) is
        // a timer, such as an auto-out: waiting for it would shoot what comes after it.
        if (kid.paused() || !scale || total === 0) continue;
        const delay = Math.max(0, kid.startTime() - root!.time());
        // An Out written as reverse() runs back to its start.
        if (Number.isFinite(total) && total < 1e9) end = Math.max(end, delay + (kid.reversed() ? kid.totalTime() : total - kid.totalTime()) / scale);
        else for (const part of kid.getChildren?.(false, true, true) ?? []) {
          const length = part.totalDuration();
          if (Number.isFinite(length) && length < 1e9) end = Math.max(end, delay + (part.startTime() + length - kid.time()) / scale);
        }
      }
    } catch {
      /* a page without GSAP, or one that broke it: the CSS half still answers */
    }
    end *= 1000;
    const held = w.__noacgHeld;
    for (const a of document.getAnimations?.() ?? []) {
      if (a.playState !== 'running' && !(a.playState === 'paused' && held?.has(a))) continue;
      const timing = a.effect?.getComputedTiming();
      const stop = Number(timing?.endTime);
      if (Number.isFinite(stop) && typeof a.currentTime === 'number') end = Math.max(end, stop - a.currentTime);
    }
    return end;
  });
}

/** Drive the bare document through `ops` and shoot `atMs` after the last one. */
export async function shootSequence(from: string | Site, html: string, outPath: string | undefined, opts: SequenceOptions): Promise<SequenceShot> {
  // A contained context of its own: Playwright's clock belongs to a CONTEXT, and pausing the
  // bench's would stop the bridge page's timers too, and every other render's.
  const own = await newBenchContext(await launchBrowser(), from);
  const appOrigin = typeof from === 'string' ? from : from.origin;
  try {
    return await withTimeout(runSequence(own, appOrigin, html, outPath, opts), opts.deadlineMs ?? SEQUENCE_DEADLINE_MS, 'the state render', () => own.close());
  } finally {
    await own.close();
    own.unbroken();
  }
}

/** Open the bare document on a clock only the run moves, with its fonts and load-time timers done. */
export async function openPaused(own: BenchContext, appOrigin: string, html: string, opts: ShotOptions): Promise<Page> {
  const page = await own.newPage();
  // The clock goes in, paused, before the document, so its timers, Date and frames are the
  // clock's and time moves only when the run moves it.
  const start = Math.ceil(Date.now() / 1000 + 1) * 1000;
  await page.clock.pauseAt(start);
  await openDocument(page, appOrigin, html, opts, async () => {
    // The clock can count some real time on the empty page before it holds, and it draws a frame
    // at every 16 ms of its own count. The graphic starts on such a mark, and on a whole second:
    // started between two, every moving frame fell a few milliseconds off, another few on each
    // run, and a graphic nobody had changed gave new pictures to look at (#4053).
    const past = (await page.evaluate(() => performance.now())) % 16;
    if (past) await page.clock.runFor(16 - past);
    await page.clock.setSystemTime(start);
  });
  // Fonts load in real time, which the paused clock cannot cap, so the cap is real time too.
  await Promise.race([
    page.evaluate(() => document.fonts.ready.then(() => undefined, () => undefined)),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
  // A document is loaded a moment before anyone takes it: let its load-time timers run.
  await advance(page, 500);
  return page;
}

/** The last frame before the shutter, where a paused clock drives no frames of its own. */
const rasterPausedFrame = (page: Page) =>
  rasterSettledFrame(page, async () => {
    await page.evaluate(() => document.body.getBoundingClientRect());
    await page.waitForTimeout(50);
  });

/** Do one op as the studio's renderer does it, and return what the graphic threw. `data` is what is
 *  on air: an update and what a press carries are written into it, as every control surface does,
 *  so the next press counts from it (two goals make 2). `carried` says the press carried values,
 *  `answered` whether the machine had an arrow for it (null: this graphic cannot tell). */
export async function runOp(page: Page, op: Exclude<FrameOp, { kind: 'wait' }>, data: Record<string, string>, buttons: ControlButton[]): Promise<{ threw: string[]; carried: boolean; answered: boolean | null }> {
  let payload: Record<string, string> | undefined;
  if (op.kind === 'set') data[op.key] = op.value;
  if (op.kind === 'event') {
    const button = buttons.find((b) => b.event === op.event);
    payload = button ? eventPayload(button, (key) => data[key]) : undefined;
    Object.assign(data, payload ?? {});
  }
  // Each call is caught, as the studio's own command channel catches it (composeDocument.ts),
  // and what it threw is said: the frame then shows what air would show after the throw.
  const { errors: threw, answered } = await page.evaluate(
    ({ op, data, payload }) => {
      const w = window as unknown as Record<string, ((...a: unknown[]) => unknown) | unknown>;
      const errors: string[] = [];
      let answered: boolean | null = null;
      const call = (fn: string, ...args: unknown[]) => {
        const f = w[fn];
        try {
          if (typeof f === 'function') f(...args);
        } catch (e) {
          errors.push(`${fn}() threw: ${e instanceof Error ? e.message : String(e)}`);
        }
      };
      if (op.kind === 'take') {
        call('update', JSON.stringify(data));
        call('play');
      } else if (op.kind === 'set') call('update', JSON.stringify(data));
      else if (op.kind === 'next') call('next');
      else if (op.kind === 'out') call('stop');
      else if (op.kind === 'event') {
        // As the studio's renderer does: no event instant, so a clock reads the page's own time.
        w.noacgEventAt = null;
        // The machine fires an arrow through this one function, and only when it has one.
        const fire = w.noacgFire;
        if (typeof fire === 'function') {
          answered = false;
          w.noacgFire = (...args: unknown[]) => {
            answered = true;
            return fire(...args);
          };
        }
        call('noacgDispatch', op.event, payload);
        if (typeof fire === 'function') w.noacgFire = fire;
      }
      return { errors, answered };
    },
    { op, data, payload },
  );
  return { threw, carried: Boolean(payload), answered };
}

/** The pictures asked for, in `--data` and in `field=value` ops, that the render cannot show, one
 *  line each. A frame reaches the files of its own package and nothing else, neither a path on this
 *  computer nor the web, and all it would show is a broken picture. */
export function missingPictures(template: SpxTemplate, values: Record<string, string>, events: string[] = []): string[] {
  const inPackage = new Set(template.assets.map((a) => a.path));
  const isPicture = new Set(template.fields.filter((f) => f.ftype === 'filelist').map((f) => f.field));
  const set = events.map((op) => /^\s*([A-Za-z_][\w-]*)=([^]*)$/.exec(op)).flatMap((m) => (m ? [[m[1], m[2]]] : []));
  return [...Object.entries(values), ...set].flatMap(([key, raw]) => {
    const value = raw.trim();
    if (!isPicture.has(key) || !value || /^(data|blob):/i.test(value) || inPackage.has(value.replace(/^\.\//, ''))) return [];
    if (/^https?:/i.test(value)) return [`${key}: a frame loads nothing from the web, so ${short(value, 80)} is not drawn here. To see it, put the picture in the package's images/ folder and give images/<name>.`];
    return [`${key}: ${short(value, 80)} is not a file in the package, so it is not drawn. Put the picture in the package's images/ folder and give images/<name>.`];
  });
}

/** What a single frame airs. Own values go over the long ones, as they do in a sequence. They used
 *  to replace them all, so a stress frame with one value set quietly showed the short sample text. */
export async function stillData(bridge: BridgeClient, template: SpxTemplate, state: 'off' | 'onair' | 'stress', values: Record<string, string> | null): Promise<typeof state | Record<string, string>> {
  if (!values) return state;
  return state === 'stress' ? { ...(await bridge.stateData(template, 'stress')), ...values } : values;
}

/** The longest a read waits for the pictures on the page, in real time. */
const PICTURES_CAP_MS = 3000;

/** The texts that stood still at one moment, and the frame of that moment. */
export interface SettledRead {
  texts: TextRead[];
  image: Uint8Array;
}

/**
 * The texts of the settled page (`readTexts`), once its pictures have loaded. A transition that
 * starts part way through a step is held where it is (`advance`), so at the settled frame a
 * picture can still be fading in, too faint to cover anything: the page is read again each time
 * what is still running has ended. Every read is kept, since an alert may have gone by the last.
 */
async function textsAtRest(page: Page, opts: SequenceOptions, pictures: Record<string, string>): Promise<SettledRead[]> {
  const loaded = page.evaluate(() => Promise.all(Array.from(document.images).map((img) => img.decode().catch(() => undefined))).then(() => undefined));
  await Promise.race([loaded.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, PICTURES_CAP_MS))]);
  const reads: SettledRead[] = [];
  for (let i = 0; i < 3; i++) {
    const before = await page.evaluate(readTexts, pictures);
    await advance(page, 400);
    const texts = settledTexts(before, await page.evaluate(readTexts, pictures));
    if (texts.length) {
      await rasterPausedFrame(page);
      reads.push({ texts, image: await capture(page, opts) });
    }
    const endsIn = await timelinesEndIn(page);
    if (endsIn <= 0) break;
    await advance(page, Math.min(Math.ceil(endsIn) + 40, SETTLE_CAP_MS));
  }
  return reads;
}

/** The ops with the Take they start from. */
const fromTake = (ops: FrameOp[]): FrameOp[] => (ops[0]?.kind === 'take' ? ops : [{ kind: 'take' }, ...ops]);

/** Drive the bare document through `ops` as `runSequence` does, and keep a settled frame and what
 *  changed for every one of them. */
async function runPresses(own: BenchContext, appOrigin: string, html: string, opts: SequenceOptions, run: EachPress): Promise<void> {
  const page = await openPaused(own, appOrigin, html, opts);
  const data = { ...opts.data };
  let groups: Record<string, string> = (await machineState(page))?.groups ?? {};
  await rasterPausedFrame(page);
  let image = await capture(page, opts);
  run.before = image;
  for (const op of fromTake(opts.ops)) {
    if (run.until !== undefined && Date.now() > run.until) return;
    const before = { ...data };
    let threw: string[] = [];
    let answered: boolean | null = null;
    if (op.kind === 'wait') await advance(page, op.ms);
    else {
      ({ threw, answered } = await runOp(page, op, data, opts.buttons));
      await advance(page, FIRST_FRAME_MS);
      await advance(page, Math.max(STEP_MS - FIRST_FRAME_MS, Math.min(Math.ceil(await timelinesEndIn(page)) + 40, SETTLE_CAP_MS)));
    }
    await rasterPausedFrame(page);
    const frame = await capture(page, opts);
    const now = (await machineState(page))?.groups ?? {};
    const refused = answered === false;
    run.presses.push({
      op: describeOp(op),
      moved: Object.keys(now).filter((g) => now[g] !== groups[g]).map((g) => ({ group: g, from: groups[g] ?? '', to: now[g] })),
      refused,
      values: refused ? [] : Object.keys(data).filter((k) => data[k] !== before[k]).map((k) => ({ key: k, from: before[k] ?? '', to: data[k] })),
      threw,
      unchanged: Buffer.from(frame).equals(image),
      image: frame,
    });
    groups = now;
    image = frame;
  }
}

async function runSequence(own: BenchContext, appOrigin: string, html: string, outPath: string | undefined, opts: SequenceOptions): Promise<SequenceShot> {
  const page = await openPaused(own, appOrigin, html, opts);
  const notes: string[] = [];
  const unmoved: SequenceShot['unmoved'] = [];
  const kept: string[] = [];
  const data = { ...opts.data };
  const ops = fromTake(opts.ops);
  // At least a frame, even for --at 0: a dispatched event lands a frame later.
  const shutters = (list: number[]) => [...new Set(list.map((ms) => Math.max(ms, FIRST_FRAME_MS)))].sort((a, b) => a - b);
  let offsets = shutters(opts.offsets?.length ? opts.offsets : [opts.atMs ?? STEP_MS]);
  let atMs = offsets[0];
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    const last = i === ops.length - 1;
    if (op.kind === 'wait') {
      await advance(page, op.ms + (last ? atMs : 0));
      continue;
    }
    const before = op.kind === 'event' ? await machineState(page) : null;
    const { threw, carried, answered } = await runOp(page, op, data, opts.buttons);
    for (const message of threw) notes.push(`${describeOp(op)}: ${message}`);
    // What the press starts is running one frame later, not yet at the press.
    await advance(page, FIRST_FRAME_MS);
    const endsIn = opts.settleAt === undefined ? 0 : Math.min(FIRST_FRAME_MS + Math.ceil(await timelinesEndIn(page)) + 40, SETTLE_CAP_MS);
    if (last && opts.settleAt !== undefined) {
      offsets = shutters(offsets.map((ms) => (ms === opts.settleAt ? Math.max(ms, endsIn) : ms)));
      atMs = offsets[0];
    }
    await advance(page, (last ? atMs : Math.max(STEP_MS, endsIn)) - FIRST_FRAME_MS);
    if (op.kind === 'event') {
      const after = await machineState(page);
      const same = before && after && JSON.stringify(before.groups) === JSON.stringify(after.groups);
      if (same) kept.push(op.event);
      // An arrow back to its own state answers the press and leaves the state as it was (+1 min in
      // the contract's "press in every state" group): that is no refusal.
      if (same && !carried && !answered) {
        const where = Object.entries(after.groups).map(([g, s]) => `${g}=${s}`).join(', ');
        const note = `${op.event} did not move the machine (still ${where}). If it should have, the machine does not answer ${op.event} from there.`;
        notes.push(note);
        unmoved.push({ event: op.event, note });
      }
    }
  }

  const strip: SequenceShot['strip'] = [];
  let at = atMs;
  for (let k = 0; k < offsets.length; k++) {
    if (k > 0) {
      await advance(page, offsets[k] - at);
      at = offsets[k];
    }
    await rasterPausedFrame(page);
    strip.push({ atMs: at, image: await capture(page, opts) });
  }
  const tickerLabels = opts.readTickerLabel ? await page.evaluate(visibleTickerLabels) : undefined;
  const machine = await machineState(page);
  const crops = await cropFields(page, opts.crops ?? [], opts);
  const image = strip[strip.length - 1].image;
  const sponsorStripProblem = opts.sponsorStrip ? await checkSponsorStrip(page, opts, opts.sponsorStrip, image) : undefined;
  const shot: SequenceShot = { image, ran: ops.map(describeOp), atMs: at, machine, notes, unmoved, kept, strip, crops, tickerLabels, sponsorStripProblem };
  if (opts.readTexts) shot.reads = await textsAtRest(page, opts, opts.readTexts);
  if (opts.standings) {
    const hasTeam = data.f2.split('\n').some((line) => line.split('|')[0].trim());
    if (hasTeam) shot.standingsProblem = standingsProblem(data, await page.evaluate(readStandings), opts.standings === 'headings');
    else if (!await onlyBackground(page, opts, image)) shot.standingsProblem = 'Hide the entire standings board when no team names are supplied.';
    else shot.standingsProblem = null;
  }
  await keep(own, image, outPath);
  return shot;
}

/** Compare at the same paused instant. The ground is painted on html, outside the body. */
async function onlyBackground(page: Page, opts: ShotOptions, image: Uint8Array): Promise<boolean> {
  return Buffer.from(image).equals(await capture(page, opts, 'body { opacity: 0 !important }'));
}

/** Hiding just one image keeps the layout intact and tests that it contributed pixels. */
async function checkSponsorStrip(page: Page, opts: SequenceOptions, keys: string[], image: Uint8Array): Promise<string | null> {
  const supplied = keys.filter((key) => opts.data[key]?.trim());
  const unchanged = async (style: string) => Buffer.from(image).equals(await capture(page, opts, style));
  if (!supplied.length) {
    return await onlyBackground(page, opts, image) ? null : 'Hide the entire sponsor strip when no logos are supplied.';
  }
  const slots = await page.evaluate((keys) => keys.map((key) => {
    const img = document.getElementById(key);
    const slot = img?.closest('.corner-bug-media') ?? img;
    const box = slot?.getBoundingClientRect();
    const sameSource = keys.find((other) => {
      const peer = document.getElementById(other);
      return img instanceof HTMLImageElement && peer instanceof HTMLImageElement && img.currentSrc === peer.currentSrc;
    });
    return {
      reserved: box && box.width > 0 && box.height > 0,
      loaded: img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0,
      sameSource,
      selector: '#' + CSS.escape(key),
    };
  }), keys);
  for (const [i, key] of keys.entries()) {
    const slot = slots[i];
    if (!supplied.includes(key)) {
      if (slot.reserved) return `Collapse the unused sponsor slot ${key}.`;
    } else if (!slot.loaded || await unchanged(`${slot.selector} { visibility: hidden !important }`)) {
      return `Show the supplied logo in sponsor slot ${key}. Check that it loads and is visible.`;
    } else if (slot.sameSource && supplied.includes(slot.sameSource) && opts.data[slot.sameSource] !== opts.data[key]) {
      return `Sponsor slots ${slot.sameSource} and ${key} show the same image for different inputs.`;
    }
  }
  return null;
}

/** Runs in the graphic's page. A padded wrapper can stay visible after its text disappears. */
function visibleTickerLabels(): string[] {
  const selector = '.ticker-label, .ticker-masthead, [id="f1"], [data-field="f1"]';
  const slots = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter((el) => {
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.left < innerWidth && r.top < innerHeight;
  });
  // Count a wrapper and its field together, but catch two copies inside the same wrapper.
  return slots.filter((el) => !slots.some((parent) => parent !== el && parent.contains(el))).map((el) => el.innerText ?? el.textContent ?? '');
}

/**
 * The share of pixels that differ between two frames, a pixel counting when any channel moved by
 * more than `tolerance` (JPEG noise stays under it). Frames of different sizes differ entirely.
 * Read in a page of its own, which decodes both pictures; nothing in it reaches the network.
 */
export async function changedShare(a: Uint8Array, b: Uint8Array, tolerance = 24): Promise<number> {
  const context = await (await launchBrowser()).newContext();
  try {
    const page = await context.newPage();
    await context.route('**/*', (route) => route.abort('blockedbyclient'));
    const url = (x: Uint8Array) => `data:${mimeTypeOf(x)};base64,${Buffer.from(x).toString('base64')}`;
    return await page.evaluate(
      async ({ a, b, tolerance }) => {
        const pixels = async (src: string) => {
          const bitmap = await createImageBitmap(await (await fetch(src)).blob());
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          const g = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
          g.drawImage(bitmap, 0, 0);
          return g.getImageData(0, 0, bitmap.width, bitmap.height);
        };
        const [p, q] = await Promise.all([pixels(a), pixels(b)]);
        if (p.width !== q.width || p.height !== q.height) return 1;
        let changed = 0;
        for (let i = 0; i < p.data.length; i += 4) {
          if (Math.abs(p.data[i] - q.data[i]) > tolerance || Math.abs(p.data[i + 1] - q.data[i + 1]) > tolerance || Math.abs(p.data[i + 2] - q.data[i + 2]) > tolerance || Math.abs(p.data[i + 3] - q.data[i + 3]) > tolerance) changed++;
        }
        return changed / (p.width * p.height);
      },
      { a: url(a), b: url(b), tolerance },
    );
  } finally {
    await context.close();
  }
}

/** How many moments a strip picture puts side by side. */
export const STRIP_COLUMNS = 3;

/** The time under a strip's moment: `120 ms`, `1.5 s`, `10 s`. */
export const momentLabel = (ms: number) => (ms < 1000 ? `${ms} ms` : `${Number((ms / 1000).toFixed(1))} s`);

/**
 * One timeline as one picture: its moments in time order, `STRIP_COLUMNS` across and as many rows
 * as they need, each at a third of the frame's size with its time under it. An agent reads one
 * picture per timeline instead of one per moment: a full-HD frame costs a reader about as much as
 * the whole strip does.
 */
export function composeStrip(moments: Array<{ atMs: number; image: Uint8Array }>, size: { width: number; height: number }): Promise<Uint8Array> {
  return composeTiles(moments.map((m) => ({ label: momentLabel(m.atMs), image: m.image })), size);
}

interface Box { x: number; y: number; width: number; height: number }

/** Labelled frames of one size as one picture, `STRIP_COLUMNS` across, the label under each.
 *  `crop` shows that part of every frame instead of the whole of it; it has the frame's shape. */
function composeTiles(frames: Array<{ label: string; image: Uint8Array }>, size: { width: number; height: number }, crop: Box = { x: 0, y: 0, ...size }): Promise<Uint8Array> {
  const tileW = Math.round(size.width / STRIP_COLUMNS);
  const tileH = Math.round((size.height * tileW) / size.width);
  const label = 30;
  const rows = Math.ceil(frames.length / STRIP_COLUMNS);
  const zoom = tileW / crop.width;
  const tiles = frames
    .map((f) => `<figure><div><img src="data:${mimeTypeOf(f.image)};base64,${Buffer.from(f.image).toString('base64')}"></div><figcaption>${escapeHtml(f.label)}</figcaption></figure>`)
    .join('');
  const html = `<!doctype html><style>*{margin:0;box-sizing:border-box}body{background:#000;display:grid;grid-template-columns:repeat(${STRIP_COLUMNS},${tileW}px);width:${tileW * STRIP_COLUMNS}px}figure{width:${tileW}px;height:${tileH + label}px;border:1px solid #444}div{height:${tileH}px;overflow:hidden;background:#777}img{display:block;width:${size.width * zoom}px;height:${size.height * zoom}px;margin:${-crop.y * zoom}px 0 0 ${-crop.x * zoom}px}figcaption{height:${label}px;font:600 20px/30px sans-serif;color:#fff;padding-left:8px}</style>${tiles}`;
  return picturePage(html, { width: tileW * STRIP_COLUMNS, height: rows * (tileH + label) });
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/**
 * A type's catalog designs as one picture, each on air with its own sample text over the video
 * plate and its id under it, so an agent picks a design by its look rather than by its name.
 * Every tile shows the same part of the frame, the part the designs draw in, or a live bug would
 * be a few pixels of a third-size frame.
 */
export async function shootDesigns(bridge: BridgeClient, type: BridgeTypeSummary): Promise<Uint8Array> {
  if (!type.designs.length) throw new UsageError(`Type "${type.id}" has no catalog designs to show.`);
  const size = { width: 1920, height: 1080 };
  const frames: Array<{ label: string; image: Uint8Array }> = [];
  for (let i = 0; i < type.designs.length; i += WALK_PARALLEL) {
    const batch = type.designs.slice(i, i + WALK_PARALLEL);
    frames.push(...(await Promise.all(batch.map(async (d) => {
      const { template } = await bridge.scaffold({ type: type.id, design: d.id, style: { resolution: size } });
      const image = await shoot(bridge.bench, bridge.origin, await bridge.compose(template, 'onair'), undefined, { ...size, background: VIDEO_PLATE, compact: true });
      return { label: `${d.id}  ${d.name}`, image };
    }))));
  }
  const plate = await shoot(bridge.bench, bridge.origin, '<!doctype html><style>html,body{margin:0;width:1920px;height:1080px}</style>', undefined, { ...size, background: VIDEO_PLATE, compact: true, settleMs: 0 });
  return composeTiles(frames, size, cropAround(await drawnBox(plate, frames.map((f) => f.image)), size));
}

/** The part of a frame to show for what is drawn in `box`: a margin around it, the frame's shape,
 *  inside the frame, and never closer than the frame's own pixels in a strip tile. */
export function cropAround(box: Box | null, size: { width: number; height: number }): Box {
  if (!box) return { x: 0, y: 0, ...size };
  const MARGIN = 40;
  const share = Math.min(1, Math.max(1 / STRIP_COLUMNS, (box.width + 2 * MARGIN) / size.width, (box.height + 2 * MARGIN) / size.height));
  const width = size.width * share;
  const height = size.height * share;
  const inside = (at: number, room: number) => Math.min(Math.max(0, at), room);
  return {
    x: inside(box.x + box.width / 2 - width / 2, size.width - width),
    y: inside(box.y + box.height / 2 - height / 2, size.height - height),
    width,
    height,
  };
}

/** The box around every pixel where any of `frames` differs from `ground`; null when none does. */
async function drawnBox(ground: Uint8Array, frames: Uint8Array[]): Promise<Box | null> {
  const context = await (await launchBrowser()).newContext();
  try {
    const page = await context.newPage();
    await context.route('**/*', (route) => route.abort('blockedbyclient'));
    const url = (x: Uint8Array) => `data:${mimeTypeOf(x)};base64,${Buffer.from(x).toString('base64')}`;
    return await page.evaluate(
      async ({ ground, frames }) => {
        const pixels = async (src: string) => {
          const bitmap = await createImageBitmap(await (await fetch(src)).blob());
          const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d') as OffscreenCanvasRenderingContext2D;
          g.drawImage(bitmap, 0, 0);
          return g.getImageData(0, 0, bitmap.width, bitmap.height);
        };
        const base = await pixels(ground);
        let [left, top, right, bottom] = [base.width, base.height, -1, -1];
        for (const src of frames) {
          const { data } = await pixels(src);
          for (let i = 0; i < data.length; i += 4) {
            // 24 is above JPEG noise, as in changedShare. Alpha counts: a black plate on no ground is drawn.
            if (Math.abs(data[i + 3] - base.data[i + 3]) <= 24 && Math.abs(data[i] - base.data[i]) <= 24 && Math.abs(data[i + 1] - base.data[i + 1]) <= 24 && Math.abs(data[i + 2] - base.data[i + 2]) <= 24) continue;
            const x = (i / 4) % base.width;
            const y = Math.floor(i / 4 / base.width);
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
          }
        }
        return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
      },
      { ground: url(ground), frames: frames.map(url) },
    );
  } finally {
    await context.close();
  }
}

/** Reduce the exact settled picture, without a second render or a different layout. */
export function viewingFrame(image: Uint8Array) {
  const src = `data:${mimeTypeOf(image)};base64,${Buffer.from(image).toString('base64')}`;
  return picturePage(`<!doctype html><body style="margin:0;background:black"><img style="display:block;width:100vw;height:100vh;object-fit:contain" src="${src}">`, { width: 640, height: 360 });
}

async function picturePage(html: string, viewport: { width: number; height: number }) {
  const context = await (await launchBrowser()).newContext({ viewport, javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    // Only data: images: nothing in this page reaches the network.
    await context.route('**/*', (route) => (route.request().url().startsWith('data:') ? route.continue() : route.abort('blockedbyclient')));
    await page.setContent(html, { waitUntil: 'load' });
    return new Uint8Array(await page.screenshot({ type: 'jpeg', quality: JPEG_QUALITY }));
  } finally {
    await context.close();
  }
}

/** Detail crops of field elements at native pixels: the element a field's value is written into
 *  (SPX binds a field to the element with its id), with a margin, inside the frame. A field with
 *  no element, or one with no size (hidden, empty), has no crop. */
async function cropFields(page: Page, keys: string[], opts: ShotOptions): Promise<SequenceShot['crops']> {
  const crops: SequenceShot['crops'] = [];
  const width = opts.width ?? 1920;
  const height = opts.height ?? 1080;
  const MARGIN = 16;
  for (const key of keys) {
    const box = await page.evaluate((key) => {
      const el = document.getElementById(key) ?? document.querySelector(`[data-field="${CSS.escape(key)}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return r.width >= 1 && r.height >= 1 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
    }, key);
    if (!box) continue;
    const x = Math.max(0, Math.floor(box.x - MARGIN));
    const y = Math.max(0, Math.floor(box.y - MARGIN));
    const clip = { x, y, width: Math.min(width, Math.ceil(box.x + box.width + MARGIN)) - x, height: Math.min(height, Math.ceil(box.y + box.height + MARGIN)) - y };
    if (clip.width < 1 || clip.height < 1) continue;
    const image = await page.screenshot({ clip, type: 'png', omitBackground: !opts.background });
    crops.push({ key, image: new Uint8Array(image), box });
  }
  return crops;
}

// ── Every state a graphic's events reach ──────────────────────────────────────

export interface StateFrame {
  /** The file name to write (`<group>-<state>.png`, or `step-<n>.png` without a machine). */
  name: string;
  image: Uint8Array;
  /** The (group, state) pairs this frame is the first to show. */
  reached: Array<{ group: string; state: string }>;
  /** The ops after the Take that reach it, ready for `screenshot --event`. */
  via: string[];
}

export interface StateWalk {
  frames: StateFrame[];
  /** Declared states (or steps) with no frame: past the walk's own bounds, or past a caller's limit. */
  unshot: string[];
  /** The caller's limit that stopped the walk with states still unshot: `maxFrames` or `until`. */
  stopped?: 'frames' | 'time';
  /** Why a render failed and ended the walk early; the frames before it are kept. */
  failure?: string;
}

const WALK_DEPTH = 3;
const WALK_RENDERS = 40;
const WALK_PARALLEL = 4;
/** How long a walk's render may run past the caller's `until`: a normal render takes 2-5 s. */
const UNTIL_GRACE_MS = 15_000;

/** A name as a file stem: lower case, runs of anything else one dash, none at either end. */
export const safe = (s: string, fallback = 'state') => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || fallback;

/**
 * Walk a graphic's machine breadth-first from the on-air state over its declared events (and
 * Next while it has steps), each path replayed from the Take in a page of its own, and shoot ONE
 * frame for every (group, state) pair the on-air frame does not already show, at the shortest
 * path that reaches it. Paths that land on a machine state already seen are not walked further.
 * A graphic without a machine gets one frame per extra step instead. Bounded: depth 3, 40 renders,
 * the caller's `maxFrames` and `until`, and done as soon as every declared state but the
 * lifecycle's own off and out has its frame. What it did not shoot is said, never left for the
 * caller to infer.
 */
export async function walkStates(
  from: string | Site,
  html: string,
  opts: ShotOptions & {
    data: Record<string, string>;
    buttons: ControlButton[];
    stepCount: number;
    /** The declared groups (`inspect`); the first is the lifecycle. */
    stateGroups: Array<{ id: string; states: Array<{ id: string; name?: string }> }>;
    /** Stop once this many frames are shot (an MCP answer's cap). */
    maxFrames?: number;
    /** Start no render after this time (`Date.now()`), and let none run more than UNTIL_GRACE_MS
     *  past it, so an answer has an end a client can wait for. */
    until?: number;
  },
): Promise<StateWalk> {
  const deadlineMs = () => (opts.until === undefined ? undefined : Math.max(0, opts.until - Date.now()) + UNTIL_GRACE_MS);
  const render = (ops: FrameOp[]) => shootSequence(from, html, undefined, { ...opts, ops, deadlineMs: deadlineMs() });
  // A render that fails ends the walk, keeping every frame shot before it and naming the rest.
  let failure: string | undefined;
  const batchOf = async (paths: FrameOp[][]) => {
    try {
      return await Promise.all(paths.map((ops) => render(ops)));
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
      return null;
    }
  };
  const key = (group: string, state: string) => `${group}\u0000${state}`;
  const maxFrames = opts.maxFrames ?? Infinity;
  const timeLeft = () => Date.now() < (opts.until ?? Infinity);
  // The limit the walk actually stopped on (`stillMore`: work was left when it did), never one
  // that merely passed meanwhile; none when a failure ended it or nothing is unshot.
  const stoppedBy = (unshot: string[], stillMore: boolean): StateWalk['stopped'] =>
    !unshot.length || failure ? undefined : frames.length >= maxFrames ? 'frames' : stillMore ? 'time' : undefined;
  const frames: StateFrame[] = [];
  const names = new Set<string>(['off', 'onair', 'stress']);
  const nameFor = (wanted: string) => {
    let name = wanted;
    for (let n = 2; names.has(name); n++) name = `${wanted}-${n}`;
    names.add(name);
    return name;
  };

  // No machine: the steps are the states, step 1 being the on-air frame, within the same bounds.
  const stepFrames = async (): Promise<StateWalk> => {
    const last = Math.min(opts.stepCount, WALK_RENDERS + 1);
    const paths: FrameOp[][] = [];
    for (let step = 2; step <= Math.min(last, maxFrames + 1); step++) paths.push(Array.from({ length: step - 1 }, () => ({ kind: 'next' })));
    let i = 0;
    for (; i < paths.length && timeLeft() && !failure; i += WALK_PARALLEL) {
      const batch = paths.slice(i, i + WALK_PARALLEL);
      const shots = await batchOf(batch);
      if (!shots) break;
      batch.forEach((ops, j) => frames.push({ name: nameFor(`step-${ops.length + 1}`), image: shots[j].image, reached: [], via: ops.map(describeOp) }));
    }
    const unshot = Array.from({ length: Math.max(0, last - frames.length - 1) }, (_, k) => `step ${frames.length + 2 + k}`);
    return { frames, unshot, stopped: stoppedBy(unshot, i < paths.length), failure };
  };
  // inspect already says whether there is a machine; a render is spent only to find its start.
  if (!opts.stateGroups.length) return stepFrames();
  // Nothing to press: the on-air frame already shows the only state there is.
  if (!opts.buttons.length && !(opts.stepCount > 1 || opts.stepCount === -1)) return { frames, unshot: [] };
  const [start] = (await batchOf([[]])) ?? [];
  if (!start) return { frames, unshot: [], failure };
  if (!start.machine) return stepFrames();

  const candidates: FrameOp[] = [
    ...opts.buttons.map((b): FrameOp => ({ kind: 'event', event: b.event })),
    ...(opts.stepCount > 1 || opts.stepCount === -1 ? [{ kind: 'next' } as FrameOp] : []),
  ];
  const signature = (m: MachineState | null) => JSON.stringify(m?.groups ?? null);
  const seen = new Set<string>([signature(start.machine)]);
  const shown = new Set<string>(Object.entries(start.machine.groups).map(([g, s]) => key(g, s)));
  // Off is off.png and Out is the exit, so the lifecycle's own two are not looked for.
  const wanted = opts.stateGroups.flatMap((g, i) => g.states.filter((st) => i > 0 || (st.id !== 'off' && st.id !== 'out')).map((st) => key(g.id, st.id)));
  const queue: FrameOp[][] = candidates.map((op) => [op]);
  let renders = 1;
  const more = () => queue.length > 0 && renders < WALK_RENDERS && !wanted.every((w) => shown.has(w));
  while (more() && frames.length < maxFrames && timeLeft() && !failure) {
    const batch = queue.splice(0, Math.min(WALK_PARALLEL, WALK_RENDERS - renders));
    renders += batch.length;
    const shots = await batchOf(batch);
    if (!shots) break;
    batch.forEach((ops, i) => {
      const { machine, image } = shots[i];
      const sig = signature(machine);
      if (!machine || seen.has(sig)) return;
      seen.add(sig);
      const reached = Object.entries(machine.groups)
        .filter(([g, s]) => !shown.has(key(g, s)))
        .map(([group, state]) => ({ group, state }));
      // A batch can overshoot the cap; what it found past it is left unshown, so it is said as unshot.
      if (frames.length >= maxFrames) return;
      for (const r of reached) shown.add(key(r.group, r.state));
      if (reached.length) frames.push({ name: nameFor(`${safe(reached[0].group)}-${safe(reached[0].state)}`), image, reached, via: ops.map(describeOp) });
      if (ops.length < WALK_DEPTH) for (const op of candidates) queue.push([...ops, op]);
    });
  }
  const unshot = opts.stateGroups.flatMap((g) =>
    g.states.filter((st) => wanted.includes(key(g.id, st.id)) && !shown.has(key(g.id, st.id))).map((st) => `${g.id}: ${st.name ?? st.id}`),
  );
  return { frames, unshot, stopped: stoppedBy(unshot, more()), failure };
}

/** The line that says frames stopped part way, and the declared states left without one. */
export function describeShotFailure(failure: string, unshot: string[]): string {
  return `Screenshots stopped part way: ${failure}${unshot.length ? `. Not shot: ${unshot.join(', ')}` : ''}`;
}

/** The line that names declared states a walk did not reach within its own bounds. */
export function describeUnreached(unshot: string[], remedy: string): string {
  return `Declared states the walk did not reach (it stops at ${WALK_DEPTH} presses and ${WALK_RENDERS} renders): ${unshot.join(', ')}. ${remedy}`;
}

// ── The two renders the terminal and the MCP tool share ───────────────────────
//
// `validate --screenshots` / `validate screenshots: true`, and `screenshot --event` /
// `screenshot events`, are one render each, called from cli/src/commands/ and from cli/src/mcp.ts.
// They were two copies once and had to be fixed twice; each caller now only writes or returns.

export interface NamedFrame {
  /** off, onair, stress, or a reached state's file name (`pp-b`, `step-2`). */
  name: string;
  image: Uint8Array;
  /** For a reached state: what it shows (`pp: Power play B`) and the ops after the Take that reproduce it. */
  state?: { shows: string; via: string[]; reached: Array<{ group: string; state: string }> };
}

export type Thumbnail = { png: Uint8Array; width: number; height: number };

export interface ValidateFrames {
  frames: NamedFrame[];
  /** The on-air frame on no ground, for the package thumbnail: the graphic itself, never what it was judged on. */
  thumbnail?: Thumbnail;
  /** Declared states with no frame, and the caller's limit that left them so (`walkStates`). */
  unshot: string[];
  /** The graphic's buttons that no state frame shows pressed: one that only moves a number, say. */
  unpressed?: string[];
  stopped?: StateWalk['stopped'];
  /** Why shooting stopped part way, when it did. The frames shot before it are kept. */
  failure?: string;
}

/**
 * Off, on air and stress, then one frame per state the graphic's events reach. A failure part way
 * (a template that spins in an event handler, a browser that dies) does not throw: the frames
 * before it and the reason come back, so the caller still answers with the validation report it
 * already paid for. A usage error - a background colour the page does not know - still throws.
 */
export async function shootValidateFrames(
  bridge: BridgeClient,
  template: SpxTemplate,
  opts: ShotOptions & { maxStateFrames?: number; walkUntil?: number },
): Promise<ValidateFrames> {
  const frame: ShotOptions = { ...opts, width: template.resolution.width, height: template.resolution.height };
  const out: ValidateFrames = { frames: [], unshot: [] };
  try {
    const base = ['off', 'onair', 'stress'] as const;
    const html: string[] = [];
    for (const state of base) html.push(await bridge.compose(template, state));
    // The three are independent pages of one context, so they settle together rather than in turn;
    // all of them are waited for, so one that fails neither loses the others nor outlives the call.
    const settled = await Promise.allSettled([
      ...html.map((h) => shoot(bridge.bench, bridge.origin, h, undefined, frame)),
      opts.background ? shoot(bridge.bench, bridge.origin, html[1], undefined, { ...frame, background: null }) : Promise.resolve(null),
    ]);
    const images = settled.map((r) => (r.status === 'fulfilled' ? r.value : null));
    base.forEach((name, i) => images[i] && out.frames.push({ name, image: images[i] }));
    const onair = images[3] ?? images[1];
    if (onair) out.thumbnail = { png: onair, width: template.resolution.width, height: template.resolution.height };
    const failed = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;

    const inspection = await bridge.inspect({ template });
    const walk = await walkStates(bridge.site, html[0], {
      ...frame,
      data: await bridge.stateData(template, 'onair'),
      buttons: inspection.buttons,
      stepCount: inspection.steps.count,
      stateGroups: inspection.stateGroups,
      maxFrames: opts.maxStateFrames,
      until: opts.walkUntil,
    });
    const nameOf = (group: string, state: string) => inspection.stateGroups.find((g) => g.id === group)?.states.find((s) => s.id === state)?.name ?? state;
    for (const f of walk.frames) {
      const shows = f.reached.length ? f.reached.map((r) => `${r.group}: ${nameOf(r.group, r.state)}`).join(', ') : f.name;
      out.frames.push({ name: f.name, image: f.image, state: { shows, via: f.via, reached: f.reached } });
    }
    out.unshot = walk.unshot;
    out.unpressed = notPressed(inspection.buttons, walk.frames.flatMap((f) => f.via));
    out.stopped = walk.stopped;
    out.failure = walk.failure;
  } catch (e) {
    if (e instanceof UsageError) throw e;
    out.failure = e instanceof Error ? e.message : String(e);
  }
  bridge.bench.unbroken();
  return out;
}

/** The lines that say what a sequence frame shows beyond its picture: the machine at the shutter
 *  (so a frame is never taken for a state it does not show), and every note. */
export function describeSequence(shot: SequenceShot): string[] {
  const lines: string[] = [];
  if (shot.machine) lines.push(`Machine at the shutter: ${Object.entries(shot.machine.groups).map(([g, s]) => `${g}=${s}`).join(', ')}`);
  for (const note of shot.notes) lines.push(`Note: ${note}`);
  return lines;
}

/** What `validate` warns about the pressed buttons, in its own words: a press that counts a text
 *  as a number still draws something, and a frame that shows it said nothing (#4194). */
async function buttonWarnings(bridge: BridgeClient, template: SpxTemplate, ops: FrameOp[]): Promise<string[]> {
  const pressed = [...new Set(ops.flatMap((op) => (op.kind === 'event' ? [op.event] : [])))];
  if (!pressed.length) return [];
  let merged;
  try {
    ({ merged } = await bridge.validate((await bridge.normalize(template)).template, { bench: false }));
  } catch (e) {
    if (e instanceof SiteUnreachable) throw e;
    // The pictures are made: they are worth more than what could be said about them.
    return [`What validate says of these buttons could not be read (${e instanceof Error ? e.message.split('\n')[0] : String(e)}).`];
  }
  return merged.warnings.map((w) => w.message).filter((m) => pressed.some((event) => m.startsWith(`Machine controls: "${event}" `) || m.startsWith(`Machine controls: the "${event}" label `)));
}

/** A Take with the state's data (and `values` over it), then the caller's ops, shot `atMs` after
 *  the last of them - the operator sequence `screenshot` renders. */
export async function shootEvents(
  bridge: BridgeClient,
  template: SpxTemplate,
  opts: ShotOptions & { state: 'onair' | 'stress'; values: Record<string, string> | null; events: string[]; atMs?: number; args: ArgNames },
  outPath?: string,
): Promise<SequenceShot> {
  const inspection = await bridge.inspect({ template });
  const ops = parseOps(opts.events, inspection.buttons, template.fields.map((f) => f.field), opts.args.event);
  const data = { ...(await bridge.stateData(template, opts.state)), ...(opts.values ?? {}) };
  const shot = await shootSequence(bridge.site, await bridge.compose(template, 'off'), outPath, {
    ...opts,
    width: template.resolution.width,
    height: template.resolution.height,
    backgroundArg: opts.args.background,
    data,
    ops,
    buttons: inspection.buttons,
  });
  return { ...shot, notes: [...await buttonWarnings(bridge, template, ops), ...shot.notes] };
}

// ── Every action, pressed ─────────────────────────────────────────────────────

/** The declared events that are not among `ran`. */
const notPressed = (buttons: ControlButton[], ran: string[]): string[] => buttons.map((b) => b.event).filter((e) => !ran.includes(e));

/** The line that names buttons the state frames do not show, and how to see them. */
export const describeUnpressed = (events: string[], remedy: string): string => `Buttons no frame above shows pressed: ${events.join(', ')}. ${remedy}`;

/** The pressed ops on one picture: three across, three down, so each stays readable. */
const PRESSES_PER_SHEET = 9;
/** What each press adds to the longest a run without a caller's limit may take. */
const PRESS_MS = 5000;
/** A long value (a paragraph, a picture as a data URL) cut for a line or a caption. */
const short = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);

export interface PressedShots {
  presses: Press[];
  /** The frames side by side, in order, `PRESSES_PER_SHEET` to a picture, all cropped alike. */
  sheets: Uint8Array[];
  /** Ops asked for and not done, and why: `time`, or what failed. */
  notRun: string[];
  stopped?: string;
  /** The graphic's own actions that were not asked for. */
  notAsked: string[];
  /** What `validate` warns about the pressed buttons. */
  warnings: string[];
}

/**
 * Press everything in `events`, in order from one Take, and show what each press did: a frame, the
 * machine's move, the values it changed. What was not pressed is always named: an op the time or a
 * failure cut off, and every action of the graphic the caller left out.
 */
export async function shootPresses(
  bridge: BridgeClient,
  template: SpxTemplate,
  opts: ShotOptions & { state: 'onair' | 'stress'; values: Record<string, string> | null; events: string[]; args: ArgNames; until?: number },
): Promise<PressedShots> {
  const inspection = await bridge.inspect({ template });
  const asked = parseOps(opts.events, inspection.buttons, template.fields.map((f) => f.field), opts.args.event);
  const size = { width: template.resolution.width, height: template.resolution.height };
  const frame: SequenceOptions = {
    ...opts,
    ...size,
    backgroundArg: opts.args.background,
    data: { ...(await bridge.stateData(template, opts.state)), ...(opts.values ?? {}) },
    ops: asked,
    buttons: inspection.buttons,
  };
  const html = await bridge.compose(template, 'off');
  const run: EachPress = { presses: [], until: opts.until };
  let failure: string | undefined;
  const own = await newBenchContext(await launchBrowser(), bridge.site);
  try {
    const deadline = opts.until === undefined ? SEQUENCE_DEADLINE_MS + asked.length * PRESS_MS : Math.max(0, opts.until - Date.now()) + UNTIL_GRACE_MS;
    await withTimeout(runPresses(own, bridge.origin, html, frame, run), deadline, 'pressing the actions', () => own.close());
  } catch (e) {
    if (e instanceof UsageError) throw e;
    failure = e instanceof Error ? e.message : String(e);
  } finally {
    await own.close();
  }
  own.unbroken();
  const ran = [...run.presses]; // a run that timed out may still be adding to its own list
  const all = fromTake(asked).map(describeOp);
  const notRun = all.slice(ran.length);
  const sheets: Uint8Array[] = [];
  if (ran.length && run.before) {
    const crop = cropAround(await drawnBox(run.before, ran.map((p) => p.image)), size);
    for (let i = 0; i < ran.length; i += PRESSES_PER_SHEET) {
      sheets.push(await composeTiles(ran.slice(i, i + PRESSES_PER_SHEET).map((p, j) => ({ label: short(`${i + j + 1}. ${p.op}`, 44), image: p.image })), size, crop));
    }
  }
  const steps = inspection.steps.count > 1 || inspection.steps.count === -1;
  return {
    warnings: await buttonWarnings(bridge, template, asked),
    presses: ran,
    sheets,
    notRun,
    ...(notRun.length ? { stopped: failure ?? 'time' } : {}),
    notAsked: [...notPressed(inspection.buttons, all), ...(steps && !all.includes('next') ? ['next'] : [])],
  };
}

/** One line per press, then what was not pressed. */
export function describePresses(shot: PressedShots, more: string): string[] {
  const lines = shot.presses.map((p, i) => {
    const did = [
      ...p.moved.map((m) => `${m.group} ${m.from || 'off'} > ${m.to}`),
      ...p.values.map((v) => `${v.key} ${JSON.stringify(short(v.from, 80))} > ${JSON.stringify(short(v.to, 80))}`),
      ...p.threw,
      ...(p.refused ? ['REFUSED, the graphic does not take this press where it stands'] : p.unchanged ? ['looks the same as before once settled'] : []),
    ];
    return `${i + 1}. ${short(p.op, 80)}${did.length ? `: ${did.join('; ')}` : ''}`;
  });
  for (const warning of shot.warnings) lines.push(`Note: ${warning}`);
  if (shot.notRun.length) lines.push(`NOT TESTED, ${shot.stopped === 'time' ? 'the time for one answer ran out' : shot.stopped}: ${shot.notRun.map((op) => short(op, 80)).join(', ')}. ${more}`);
  if (shot.notAsked.length) lines.push(`Not asked for, so not tested: ${shot.notAsked.join(', ')}.`);
  return lines;
}
