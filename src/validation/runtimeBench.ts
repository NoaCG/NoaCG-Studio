// The runtime bench: load a template in a hidden same-origin iframe and EXERCISE it the way
// playout will - update() with real data, play(), Continue presses, stop(), replay - then
// measure the settled layout (overlap, overflow, canvas escape, double-length stress text).
//
// This is the deterministic half of the AI harness's quality guarantee: validateTemplate
// checks the code's structure, this bench checks its observable behaviour. Every finding is
// a teaching message (the exact text is fed back to the model in a repair round), and the
// whole catalog must pass its own bench - e2e/catalog/catalog-bench.spec.ts runs it over every
// variant, so the thresholds are calibrated against the house's own artifacts.
//
// Browser-only (needs a live DOM); the AI provider never imports it - the UI injects it as
// an SpxValidator (src/ai/provider.ts), the same seam the video harness uses.

import { composeDocument } from '../preview/composeDocument';
import { ANIM_DECLARATION, parseAnimData, type AnimStep } from '../blocks/animData';
import { allOperatorArrows, allTimelines, type OperatorArrow } from '../blocks/animMachine';
import { detectPrefix } from '../model/structure';
import type { SpxTemplate } from '../model/types';
import type { ValidationIssue, ValidationResult } from './validateTemplate';
import { unreachableFields } from './fieldPaint';
import { markLegibilityFindings, markLegibilityMessage } from './markLegibility';
import { designRulesWarnings, LEGIBILITY_UNMEASURED } from './designRulesWarnings';
import { clipBoxFor } from './clipBox';
import { hiddenFrameCss } from './hiddenFrame';
import { hitEverything, measureOcclusion, OCCLUSION_ERROR, OCCLUSION_WARN, lettersStandOn } from './occlusion';
import { alphaOf, frostsBackdrop, paintsSurface } from './surface';
import { benchValues, leadStressData } from './stressValues';
import type { ProjectLegibility } from '../model/designRules';

export interface RuntimeBenchOptions {
  /** Hard cap on the whole bench run (iframe load + every phase). */
  timeoutMs?: number;
  /**
   * Enforce the house editability contract (root class prefix, readable NOACG_ANIM data
   * block, :root style vars) as ERRORS. On by default - the harness promises AI output is
   * timeline/Style-panel editable like wizard output. Pass false when benching a foreign
   * template (an import being modified) where that promise doesn't apply yet.
   */
  houseContract?: boolean;
  /**
   * Field ids whose element must render on ONE line - identity metadata (a person's role, an
   * organization, a location), never a headline.
   *
   * Off unless a caller names fields, because wrapping is not a defect in general: a two-line
   * headline over a one-line kicker is correct broadcast practice, and a hand-written template
   * may wrap anything it likes. It IS a defect when the line carries identity, and the first
   * production Lite round shipped a five-line "lower third" that way (docs/AI_LITE_PLAN.md §1).
   *
   * No other check can see it. A wrapped line does not escape its frame, so the overflow and
   * clip checks below both pass it; the panel simply grows downward.
   */
  singleLineFields?: readonly string[];
  /**
   * Smallest font size, in CSS pixels at 1920x1080, that a text-bearing FIELD may render at.
   *
   * Off unless a caller names one, because a hand-written template may set any size it likes.
   * It matters on the AI path for a reason no other gate covers: scripts/type-floor.mjs
   * certifies every catalog design AS AUTHORED, and `designAdjust` then rewrites those exact
   * font sizes afterwards - so the certified number is not the number that reaches air. This
   * measures the ADJUSTED, rendered result (src/validation/typeFloor.ts).
   */
  typeFloorPx?: number;
  /**
   * Drive every text-bearing field to a sentinel in the settled on-air state and re-read the
   * frame: which declared fields reach no pixels at all (src/validation/fieldPaint.ts).
   *
   * Off unless a caller asks, and NOT because it is expensive - because of what it can and
   * cannot answer. It reads ONE state, the settled default path, so a field a later operator
   * event reveals would read as unpainted; the harness path asks the same question through
   * `structuralIntentCheck`, which knows the intent and can be told what to expect. NoaCG Lite
   * turns it on because it ships single-step lower thirds, where the settled state IS the
   * graphic - and because it is the one gate that would have caught the 2026-08-08 round's
   * worst frame: a strap whose second field painted nothing, `update()` with fresh data
   * changing nothing, and every rule code silent (benchmarks/lite/ROUND-2026-08-08-QUALITY.md
   * §4). Widening Lite past one-step categories has to revisit this note before trusting it.
   *
   * A WARNING, like the two above: nothing in the pipeline can act on it, and a Lite grounded
   * assembly has no repair loop, so refusing the result would spend a user's generation on a
   * defect they can see and we cannot fix for them.
   */
  fieldPaints?: boolean;
  /**
   * The project's legibility settings (viewing target + size-floor tri-state) the design
   * rules are computed under. Absent = the defaults (TV viewing, standard floors) - the
   * checks still run, because they are WARNINGS on every product surface (the ratified R4
   * severity policy, docs/DESIGN_RULES_PLAN.md §5) and a template with no project context
   * still airs on a TV. Pass `false` to skip them entirely (a caller measuring something
   * else, e.g. a fixture bench that would drown in them).
   */
  legibility?: ProjectLegibility | null | false;
}

/** Merge validation results: errors and warnings concatenate, ok = no errors anywhere. */
export function mergeResults(...results: ValidationResult[]): ValidationResult {
  const errors = results.flatMap((r) => r.errors);
  const warnings = results.flatMap((r) => r.warnings);
  return { ok: errors.length === 0, errors, warnings };
}

// The bench renames the preview error channel inside its composed document so a bench
// iframe's errors can never reach an app preview's 'spx-preview-error' listener
// and show up as a phantom preview error in the editor.
const BENCH_ERROR_TYPE = 'noacg-bench-error';

/** The whole-run cap. It has to clear the SUM of the phase budgets a thoroughly broken
 *  template can burn (fonts 1.5 s + entrance 2 s + exit 2 s + replay 2 s + the settles), or
 *  the run dies with one vague 'bench-timeout' instead of the three precise findings that
 *  were about to be reported - the diagnosis a repair round actually needs. */
const DEFAULT_TIMEOUT_MS = 15_000;
/** GSAP acceleration while benching: a 0.8 s entrance settles in ~40 ms of real time. */
const TIME_SCALE = 20;
/** Real-time wait that equals TIME_SCALE× that much animation time. */
const SETTLE_MS = 300;
/** How long the second Take has to show again what the first showed (bench-replay-state). */
const REPLAY_STATE_BUDGET_MS = 1000;
/** How long the on-air check keeps looking before calling a graphic invisible. Generous on
 *  purpose: it costs nothing when the graphic is already up (the poll returns immediately),
 *  and it is what keeps a starved rAF from being reported as a broken entrance. */
const ON_AIR_BUDGET_MS = 2_000;
/** The mirror budget for the graphic LEAVING. Sampling once after a fixed settle looks safe
 *  here - 300 ms of real time is ~6 s of animation time at TIME_SCALE - but that margin is
 *  measured in animation time, and animation time only advances when rAF actually ticks. A
 *  hidden iframe on a loaded machine can be starved for the whole window, and then the fade
 *  has barely moved and a perfectly good catalog template is reported as "still visible after
 *  stop()". Poll instead, symmetrically with the entrance: leaving promptly costs nothing,
 *  and only a graphic that NEVER leaves inside the budget is a real finding. */
const OFF_AIR_BUDGET_MS = 2_000;
/**
 * How many of a machine's operator ARROWS the bench presses.
 *
 * A ceiling exists for one reason and it is not tidiness: the whole run has a hard cap
 * (DEFAULT_TIMEOUT_MS, or whatever the caller passes - 20 s from the CLI), and blowing it turns
 * every precise finding the bench was about to report into one vague `bench-timeout`. Each arrow
 * costs a snap, a data re-drive and a settle, so the ceiling is the arrow budget that still
 * leaves room for the phases after it.
 *
 * 24 is the largest real machine plus a little air, and the cost is measured: the proof case's
 * totals board declares 22 arrows (eleven controls, each legal from both of its `flash` states -
 * docs/CONTROL_PANEL_ANY_GRAPHIC.md §3b) and walking all 22 took the whole bench run from 2.6 s
 * to 4.5 s, against a 15 s cap that still has to hold a failing entrance, exit and replay poll at
 * 2 s each. Past the ceiling the skipped arrows are NAMED
 * (`bench-events-skipped`) rather than silently dropped, because gate 3's promise is that the
 * bench walks every operator arrow and a promise the instrument cannot keep has to say so.
 *
 * Exported for `e2e/lite-field-paint.spec.ts`, which measures the catalog's real maximum against
 * it - the same guard `MAX_WALKED_STATES` carries, so the ceiling cannot quietly start biting as
 * machines grow.
 */
export const MAX_BENCH_ARROWS = 24;
/** How long a finding on the long values may take to fit itself away. */
const LATE_FIT_MS = 600;
/** How long the bench follows the motion one press started: 8 s of animation, at the bench's speed. */
const PRESS_MOTION_MS = 400;
/** What all presses of one run may take together, so a graphic with many slow arrows still
 *  finishes inside DEFAULT_TIMEOUT_MS: of the animation, and by the clock on the wall, which the
 *  reading adds to. After it, a press is measured where it then stands. */
const ALL_MOTION_MS = 3_000;
const ALL_MOTION_WALL_MS = 6_000;
/** How often a frame is read while a press still moves. */
const MOTION_READ_MS = 40;
/** One frame of the page. */
const FRAME_MS = 17;
/** What still counts as standing still, in the graphic's own seconds: a slow zoom or drift. */
const STILL_PX_PER_S = 25;
const STILL_OPACITY_PER_S = 0.5;
/** The start of a finding that says a box cuts its text: what is cut, and by what. '' for others. */
const cutBy = (message: string) => /^.+? is (?:cut off by its mask|clipped by) \S+/.exec(message)?.[0] ?? '';
/** What a layout finding is about, without the state it was found in or its measurements. */
const subject = (message: string) => message.split(/ (?:once|at) /)[0].replace(/\d+%/g, '');
const ON_AIR_ONLY = ' It happens when the values change while the graphic is on air: a Take with the same values shows the text whole, as the stress picture does. Measure the box again in update().';
/** What a script says that was handed no element, and why there may be none. */
const NO_ELEMENT = /\bnull\b|not of type '(?:Node|Element)'/;
const IN_HEAD = ' js/template.js loads in the <head>, before any element exists. If it looks for this element while it loads, look for it inside update() or play(), or put <script src="js/template.js"></script> at the end of the <body> instead.';
/** Title-safe margin (fraction of the canvas each side) - escaping it is a warning. */
const TITLE_SAFE = 0.035;
/** Overlap thresholds: intersection as a fraction of the SMALLER element's rect. */
const OVERLAP_ERROR = 0.25;
const OVERLAP_WARN = 0.05;

interface TemplateGlobals {
  play?: () => void;
  stop?: () => void;
  update?: (data: string) => void;
  next?: () => void;
  gsap?: { globalTimeline?: { timeScale: (v: number) => void }; ticker?: { lagSmoothing?(threshold: number, adjusted: number): void } };
}

/** The machine engine's globals (src/templates/shared/animRuntime.ts). All optional: a template
 *  whose FROZEN interpreter predates the machine carries none of them, which is why every use is
 *  guarded and why `readGroupState` has an answer for "would not say". */
interface MachineGlobals {
  noacgDispatch?: (event: string) => void;
  noacgSnap?: (assignments: Record<string, string> | null, opts: { timers: boolean }) => void;
  noacgMachineState?: () => { groups: Record<string, string> };
}

const issue = (rule: string, message: string): ValidationIssue => ({ rule, message });

/** A text that is a figure, a time or a date. */
export const numericLike = (v: string) => /\d/.test(v) && /^[\s\d.,%+:-]*$/.test(v);

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Poll a condition until it holds or the budget runs out. Returns whether it held. */
async function waitFor(condition: () => boolean, budgetMs: number, stepMs = 50): Promise<boolean> {
  for (let waited = 0; waited < budgetMs; waited += stepMs) {
    if (condition()) return true;
    await wait(stepMs);
  }
  return condition();
}

/** Where one group's pointer is, or null when the interpreter is too old to say (the machine
 *  globals arrived together, so a template without one has none of them). */
function readGroupState(win: MachineGlobals, groupId: string): string | null {
  try {
    return win.noacgMachineState?.().groups[groupId] ?? null;
  } catch {
    return null;
  }
}

/**
 * One arrow the bench did not press. `restedAt` is the whole story: absent means the arrow was
 * past the ceiling, present means the bench could not put the machine in front of it and this is
 * where the machine reported itself instead (null = the interpreter would not say).
 */
interface UnpressedArrow {
  arrow: OperatorArrow;
  restedAt?: string | null;
}

/**
 * The unpressed arrows, as a sentence.
 *
 * Capped at twelve: a machine large enough to overrun the ceiling by more than that has a bigger
 * problem than which arrow came last, and the finding is fed to a model that pays for every word
 * of it. The cap is why the order matters. An arrow whose from-state the bench could NOT ENTER is
 * a defect - nobody can ever press it - while one past the ceiling is only a budget, so the
 * defects are named first and a machine with forty arrows cannot push them out of the sentence
 * behind twelve merely-skipped ones.
 */
function listArrows(unpressed: UnpressedArrow[]): string {
  const ordered = [...unpressed].sort((a, b) => Number('restedAt' in b) - Number('restedAt' in a));
  const shown = ordered.slice(0, 12);
  const named = shown
    .map(({ arrow, restedAt }) => {
      const why =
        restedAt === undefined
          ? `past the bench's ceiling of ${MAX_BENCH_ARROWS} arrows`
          : `the bench could not enter ${arrow.from}: the machine reported "${restedAt ?? 'nowhere'}"`;
      return `"${arrow.event}" from ${arrow.groupId}/${arrow.from} (${why})`;
    })
    .join(', ');
  const rest = unpressed.length - shown.length;
  return rest > 0 ? `${named}, and ${rest} more` : named;
}

type FrameIssues = { errors: ValidationIssue[]; warnings: ValidationIssue[] };

/**
 * ONE LAYOUT DEFECT, ONE FINDING. The overlap, overflow and occlusion checks run on every frame
 * the bench measures - the settled default look and the pose after each operator arrow - and a
 * defect on the default path is on screen in all of them, so it used to be reported once per
 * press: up to 25 copies of one overlap in `noacg validate`'s report, which an agent and a person
 * both read.
 *
 * The collapse keeps EVERY phase it merged. The phase words say which press produced the pose -
 * the diagnosis - and `e2e/lite-field-paint.spec.ts` reads them back as the only record of what
 * the bench pressed. So a repeat is not dropped: its phase joins the first finding's sentence,
 * at the first finding's place in the list. Two findings merge only when they say the same thing
 * apart from the phase, under the same rule and severity; a ratio that changed between presses
 * is a different measurement and stays its own finding.
 *
 * Returns the recorder: `found` is one frame's issues, written with `phase` (each message names
 * it once), and `rule` renames them, as the stress pass does.
 */
function layoutRecorder(errors: ValidationIssue[], warnings: ValidationIssue[]) {
  const SLOT = '\u0000';
  const seen = new Map<string, { issue: ValidationIssue; sentence: string; phases: string[] }>();
  return (found: FrameIssues, phase: string, rule?: string) => {
    for (const [list, issues, severity] of [[errors, found.errors, 'error'], [warnings, found.warnings, 'warning']] as const) {
      for (const one of issues) {
        const named = rule ?? one.rule;
        const sentence = one.message.split(phase).join(SLOT);
        const key = `${severity} ${named} ${sentence}`;
        const prior = seen.get(key);
        const issue = { rule: named, message: one.message };
        if (!prior) seen.set(key, { issue, sentence, phases: [phase] });
        if (!prior || prior.phases.includes(phase)) {
          // A twin in the SAME frame is a second element pair that reads alike (two rows named by
          // one class), not a repeat, so it keeps its own row as it always did.
          list.push(issue);
          continue;
        }
        prior.phases.push(phase);
        prior.issue.message = prior.sentence.split(SLOT).join(prior.phases.join(', '));
      }
    }
  };
}

/** '#id', '.first-class', or the tag name - how findings name an element. */
export function labelFor(el: Element): string {
  if (el.id) return `#${el.id}`;
  const cls = el.getAttribute('class')?.trim().split(/\s+/)[0];
  return cls ? `.${cls}` : el.tagName.toLowerCase();
}

/** Computed opacity multiplied up the ancestor chain (autoAlpha hides via both). */
function effectiveOpacity(el: Element, win: Window): number {
  let o = 1;
  for (let node: Element | null = el; node && node !== win.document.body; node = node.parentElement) {
    const cs = win.getComputedStyle(node);
    if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
    o *= parseFloat(cs.opacity) || 0;
    if (o <= 0) return 0;
  }
  return o;
}

export function isVisible(el: Element, win: Window): boolean {
  const rect = el.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return false;
  return effectiveOpacity(el, win) > 0.1;
}

/**
 * The elements the layout checks measure: visible elements that OWN text (a non-empty direct
 * text node) plus content images. Panels/boxes without their own text are containers -
 * text deliberately sits on them, so they are not collected.
 *
 * Exported for `scripts/occlusion-sweep.mjs`, which calibrates a rule this bench runs: a
 * calibration that collected its own idea of "a leaf" would be measuring a different frame than
 * the gate it is meant to set a number for.
 */
export function collectLeaves(win: Window): Element[] {
  const all = win.document.body.querySelectorAll<Element>('*');
  const leaves: Element[] = [];
  for (const el of all) {
    if (isTextOrImage(el) && isVisible(el, win)) leaves.push(el);
  }
  return leaves;
}

/** The visible leaves as what a viewer reads: each text leaf's own words, each image's source.
 *  Only leaves on the canvas: a layer slid out of the frame is drawn, but nobody sees it. */
function visibleLeaves(win: Window, moving: Element[], canvas: DOMRect): { el: Element; sig: string }[] {
  return collectLeaves(win).filter((el) => !isExempt(el, moving) && intersection(el.getBoundingClientRect(), canvas) > 0).map((el) => ({
    el,
    sig: el.tagName === 'IMG'
      ? `image ${(el as HTMLImageElement).getAttribute('src') ?? ''}`
      : [...el.childNodes]
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent ?? '')
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim(),
  }));
}

/** What the first Take showed that is gone now: a leaf whose own element is no longer visible
 *  and whose words are nowhere on screen. The element keeps a clock whose time moved on; the
 *  words keep a runtime that rebuilt its rows. */
function goneSince(before: { el: Element; sig: string }[], now: { el: Element; sig: string }[]): string[] {
  const els = new Set(now.map((l) => l.el));
  const sigs = new Set(now.map((l) => l.sig));
  return [...new Set(before.filter((l) => !els.has(l.el) && !sigs.has(l.sig)).map((l) => l.sig))];
}

/** What is on screen, whatever its layout: the same words mean the same moment of the graphic.
 *  Digits do not count, or a running clock would never show the same words twice. */
const wordsOnScreen = (leaves: Element[]) => leaves.map((el) => el.textContent ?? '').join('\n').replace(/\d/g, '0');

/** End the CSS transitions an update started. The bench speeds up GSAP only, so a slow one is
 *  still half way when the frame is measured. Only what the update started: an animation in
 *  `waiting` can be the graphic's own way off air. */
function finishStarted(win: Window, waiting: Set<Animation>): void {
  for (const a of win.document.getAnimations()) {
    if (!waiting.has(a) && a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
  }
}

type Playing = {
  totalDuration(): number; totalTime(): number; timeScale(): number; startTime(): number; time(): number;
  paused(): boolean; reversed(): boolean;
};

/**
 * Real time, in ms, until every GSAP timeline that ends by itself has ended (`timelinesEndIn` in
 * cli/src/screenshot.ts asks the same of a picture). An endless loop has no end to wait for, and a
 * delayed call is a timer, such as an auto-out: waiting for it would measure what comes after it.
 * One with more left than a press may wait for (a clock's minutes) is no transition, so it is left out.
 */
function motionEndsIn(g: TemplateGlobals): number {
  let end = 0;
  try {
    const root = g.gsap?.globalTimeline as unknown as Playing & { getChildren?(nested: boolean, tweens: boolean, timelines: boolean): Playing[] };
    const speed = root?.timeScale() || 1;
    for (const kid of root?.getChildren?.(false, true, true) ?? []) {
      const scale = Math.abs(kid.timeScale());
      const total = kid.totalDuration();
      if (kid.paused() || !scale || total === 0) continue;
      const left = Math.max(0, kid.startTime() - root.time()) + (kid.reversed() ? kid.totalTime() : total - kid.totalTime()) / scale;
      const ms = (left * 1000) / speed;
      if (ms <= PRESS_MOTION_MS) end = Math.max(end, ms);
    }
  } catch {
    /* no GSAP, or a replaced one: the fixed waits still apply */
  }
  return end;
}

type Place = { boxes: DOMRect[]; clips: string };
type Pose = { boxes: DOMRect[]; opacity: number; clips: string; open: number; covers: Map<Element, Place> };

/** Where an element stands and how it is cut: its own box and clip, and those of every box around it. */
function placeOf(el: Element, win: Window): Place {
  const place: Place = { boxes: [], clips: '' };
  for (let node: Element | null = el; node && node !== win.document.body; node = node.parentElement) {
    place.boxes.push(node.getBoundingClientRect());
    place.clips += `${win.getComputedStyle(node).clipPath};`;
  }
  return place;
}

/** Where a leaf stands, what shows of it, and where the solid things in front of it stand. */
function poseOf(el: Element, win: Window): Pose {
  const found = new Set<Element>();
  const open = openShare(el, win, 8, 3, found);
  const text = el.getBoundingClientRect();
  // Only what is big enough to hide the text: a thin bar that runs across it uncovers nothing.
  const covers = new Map([...found].filter((cover) => {
    const box = cover.getBoundingClientRect();
    return Math.max(box.height, (cover as HTMLElement).offsetHeight ?? 0) >= text.height / 2;
  }).map((cover) => [cover, placeOf(cover, win)]));
  return { ...placeOf(el, win), opacity: effectiveOpacity(el, win), open, covers };
}

/** Whether a leaf stands still for a viewer, `seconds` of its animation apart: a slow drift or a
 *  pulse during a hold is still; a line on its way in, a mask that opens, a panel that slides off it
 *  and a cross-fade are not. */
function standsStill(a: Pose, b: Pose, seconds: number): boolean {
  const drift = 1 + STILL_PX_PER_S * seconds;
  const stays = (p: Place, q: Place) => p.clips === q.clips && p.boxes.length === q.boxes.length
    && p.boxes.every((r, i) => (['left', 'top', 'right', 'bottom'] as const).every((edge) => Math.abs(r[edge] - q.boxes[i][edge]) <= drift));
  return stays(a, b) && Math.abs(a.open - b.open) <= 0.05 && Math.abs(a.opacity - b.opacity) <= 0.01 + STILL_OPACITY_PER_S * seconds
    && [...a.covers].every(([cover, place]) => !b.covers.has(cover) || stays(place, b.covers.get(cover)!));
}

/** The share of a leaf that nothing solid stands in front of, looked at in `across` times `down`
 *  points of what shows of it: 0 when nobody can see it, which includes one that the masks around it
 *  cut off whole. Any doubt (glass, a picture, a colour that lets some light through) is open. The
 *  solid things it met are added to `covers`. */
function openShare(el: Element, win: Window, across: number, down: number, covers?: Set<Element>): number {
  const solid = (hit: Element) => {
    const cs = win.getComputedStyle(hit);
    if (effectiveOpacity(hit, win) < 0.99 || cs.backgroundClip === 'text' || cs.mixBlendMode !== 'normal'
      || (cs.maskImage && cs.maskImage !== 'none')) return false;
    if (alphaOf(cs.backgroundColor) >= 0.99) return true;
    const image = cs.backgroundImage;
    const colors = image.match(/(?:rgba?|color|hsla?|hwb|lab|lch|oklab|oklch)\([^()]*\)|\btransparent\b/g);
    return /gradient\(/.test(image) && !/url\(/.test(image) && /^repeat/.test(cs.backgroundRepeat)
      && Boolean(colors) && colors!.every((c) => alphaOf(c) >= 0.99);
  };
  const box = shownBox(el, win);
  if (!box) return 0;
  let looked = 0;
  let open = 0;
  for (let i = 0; i < across; i++) {
    for (let j = 0; j < down; j++) {
      const x = box.left + ((i + 0.5) * box.width) / across;
      const y = box.top + ((j + 0.5) * box.height) / down;
      if (x < 0 || y < 0 || x >= win.innerWidth || y >= win.innerHeight) continue;
      looked += 1;
      const stack = win.document.elementsFromPoint(x, y);
      const own = stack.findIndex((hit) => hit === el || el.contains(hit) || hit.contains(el));
      const cover = stack.slice(0, own < 0 ? stack.length : own).find(solid);
      if (cover) covers?.add(cover);
      else open += 1;
    }
  }
  return looked ? open / looked : 1;
}

/** Whether something solid stands in front of all of a leaf: a rough look, then a fine one. */
function hiddenBehind(el: Element, win: Window): boolean {
  if (openShare(el, win, 8, 3) > 0) return false;
  const box = el.getBoundingClientRect();
  return openShare(el, win, Math.max(8, Math.ceil(box.width / 16)), Math.max(5, Math.ceil(box.height / 10))) === 0;
}

/** A figure without spaces ("188", "1,250", "10:45") that the layout broke onto several lines: its
 *  box is wide enough for some of the digits, so nothing is cut and no other check sees it. */
function brokenFigureIssues(leaves: Element[], exempt: Element[], phase: string): FrameIssues {
  const warnings: ValidationIssue[] = [];
  for (const el of leaves) {
    if (isExempt(el, exempt)) continue;
    for (const node of el.childNodes) {
      const figure = node.nodeType === Node.TEXT_NODE ? (node.textContent ?? '').trim() : '';
      if (!/^[+-]?\d[\d.,:]*%?$/.test(figure) || figure.length < 2) continue;
      const range = el.ownerDocument.createRange();
      range.selectNodeContents(node);
      const lines = [...range.getClientRects()].filter((r) => r.width > 0);
      if (lines.length < 2) continue;
      warnings.push(issue(
        'bench-overflow',
        `${labelFor(el)} breaks the figure "${figure}" onto ${lines.length} lines ${phase}. ` +
          'Keep it on one line (white-space: nowrap) and give its box the room, or a smaller type size.',
      ));
    }
  }
  return { errors: [], warnings };
}

/** An element that owns text (a non-empty direct text node) or is a content image. */
function isTextOrImage(el: Element): boolean {
  if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') return false;
  if (el.tagName === 'IMG') return true;
  return [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 0);
}

/**
 * The visible DRAWINGS: an inline <svg> (outermost only) with drawn geometry. A graphic can be on
 * air with no text or image at all - the Join QR Code is only its code - so for such a graphic
 * "what a viewer can see" is its drawings. They are not leaves: the layout checks measure text,
 * and a drawing is not text.
 */
function visibleDrawings(win: Window): Element[] {
  return [...win.document.body.querySelectorAll('svg')].filter((svg) => {
    if (svg.parentElement?.closest('svg') || !isVisible(svg, win)) return false;
    try {
      const box = (svg as SVGGraphicsElement).getBBox();
      return box.width > 0 && box.height > 0;
    } catch {
      return false;
    }
  });
}

/**
 * Whether the graphic lays out no text and no image at all (an input-only data holder is
 * `display: none`, so it does not count). Judged by layout, not opacity, so it reads the same
 * before the entrance as after. Only such a graphic is judged on air by its drawings: one with
 * words is still judged by its words, so a decorative icon can never stand in for text that
 * failed to reveal.
 */
/**
 * The visible painted SURFACES: an element that paints something of its own (a background, a
 * border, a shadow). With every field's default empty, a lower third is on air as its panel
 * alone - the published skill allows an empty default - so for a graphic with no text or image
 * at its defaults, a viewer sees its surfaces as well as its drawings.
 */
function visibleSurfaces(win: Window): Element[] {
  return [...win.document.body.querySelectorAll('*')]
    .filter((el) => !el.closest('svg') && isVisible(el, win) && surfacePaints(win.getComputedStyle(el)));
}

/** Whether a style paints a background, a border or a shadow. `inLetters` leaves a background out
 *  that shows only through the letters. */
function surfacePaints(cs: CSSStyleDeclaration, inLetters = false): boolean {
  const paints = (color: string) => !/^(transparent|rgba\(.*,\s*0\)|rgb\(.*\/\s*0\))$/.test(color.trim());
  // A shadow or gradient paints only through its colours: one made of transparent stops is
  // declared but draws nothing. An image (url) paints; colours this cannot read count as paint.
  const layerPaints = (value: string) => {
    if (value === 'none') return false;
    if (/url\(/.test(value)) return true;
    const colors = value.match(/rgba?\([^)]*\)|\btransparent\b/g);
    return !colors || colors.some(paints);
  };
  const border = (['Top', 'Right', 'Bottom', 'Left'] as const).some((side) =>
    cs[`border${side}Style`] !== 'none' && parseFloat(cs[`border${side}Width`]) > 0 && paints(cs[`border${side}Color`]));
  return (!inLetters && (paints(cs.backgroundColor) || layerPaints(cs.backgroundImage))) || layerPaints(cs.boxShadow) || border;
}

function drawsNoTextOrImage(win: Window): boolean {
  const laidOut = (el: Element) => {
    for (let node: Element | null = el; node && node !== win.document.body; node = node.parentElement) {
      if (win.getComputedStyle(node).display === 'none') return false;
    }
    return true;
  };
  return ![...win.document.body.querySelectorAll<Element>('*')].some((el) => isTextOrImage(el) && laidOut(el));
}

/** Roots of measured motion (NOACG_ANIM dynamics targets): they and their subtrees travel
 *  by data-derived magnitudes (marquees, rolls), so off-canvas positions are by design - and,
 *  since 2026-08-20, so are positions BEHIND something: a ticker's items crawl past a fixed
 *  label and pass under it every lap, which is the construction, not a defect. Exported for the
 *  occlusion calibration, same reason as `collectLeaves`. */
export function dynamicsRoots(template: SpxTemplate, win: Window): Element[] {
  // Every timeline the graphic can play, branch states included — a branch's measured motion
  // travels off-canvas by design just as a default-path step's does.
  return timelineTargets(template, win, (step) => (step.dynamics ?? []).flatMap((d) => (d.target ? [d.target] : [])));
}

/** Targets of looping tracks (`loops`, in any timeline): a blink or a pulse that runs forever. */
function loopRoots(template: SpxTemplate, win: Window): Element[] {
  return timelineTargets(template, win, (step) => Object.keys(step.loops ?? {}));
}

/** The elements the selectors `pick` names, across every timeline the graphic can play. */
function timelineTargets(template: SpxTemplate, win: Window, pick: (step: AnimStep) => string[]): Element[] {
  const data = parseAnimData(template.js);
  if (!data) return [];
  const roots: Element[] = [];
  for (const step of allTimelines(data)) {
    for (const selector of pick(step)) {
      try {
        win.document.querySelectorAll(selector).forEach((el) => roots.push(el));
      } catch {
        /* an exotic selector - leave it to the author */
      }
    }
  }
  return roots;
}

export const isExempt = (el: Element, roots: Element[]) => roots.some((r) => r === el || r.contains(el));

function intersection(a: DOMRect, b: DOMRect): number {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Two copies of the SAME text stacked near-coincidentally are deliberate layering — a
 *  karaoke wipe's accent fill over its base line, a glow copy. An OFFSET duplicate is a
 *  misaligned wipe, which is a real bug (the same rule the compare rig's sampler uses). */
function isDeliberateLayer(a: Element, b: Element, ra: DOMRect, rb: DOMRect, inter: number): boolean {
  if ((a.textContent ?? '').trim() !== (b.textContent ?? '').trim()) return false;
  const union = ra.width * ra.height + rb.width * rb.height - inter;
  const iou = union > 0 ? inter / union : 0;
  const dx = Math.abs((ra.left + ra.right) / 2 - (rb.left + rb.right) / 2);
  const dy = Math.abs((ra.top + ra.bottom) / 2 - (rb.top + rb.bottom) / 2);
  return iou > 0.8 && dx < 6 && dy < 6;
}

/**
 * Text a PANEL is painted over - the defect `overlapIssues` is structurally unable to see.
 *
 * That check pairs LEAVES, and a leaf owns text. A panel owns none, so a panel is never in a
 * pair, and text can disappear under one completely while every geometry check here passes.
 * Found 2026-08-20 (docs/NOACG_PRO_PLAN.md §26.1). `occlusion.ts` carries the method and the
 * two false positives it must not have; the bands here mirror `OVERLAP_ERROR`/`OVERLAP_WARN`
 * so one defect family reads one way, and the shipped catalog reads ZERO under both of them -
 * 502 designs at their own values and again with every text doubled
 * (`scripts/occlusion-sweep.mjs`, ledgers beside it).
 */
function occlusionIssues(
  win: Window,
  leaves: Element[],
  exempt: Element[],
  phase: string,
): { errors: ValidationIssue[]; warnings: ValidationIssue[] } {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  for (const reading of measureOcclusion(win, leaves, exempt)) {
    const pct = Math.round(reading.coveredShare * 100);
    const message = `${reading.el} ("${reading.snippet}") is ${pct}% painted over by `
      + `${reading.coveredBy.join(', ')} ${phase} - text hidden under a panel cannot be read at `
      + 'all. Give the panel a row of its own, or move the text out from under it; a panel that '
      + 'must sit on top belongs behind the text, not over it.';
    if (reading.coveredShare >= OCCLUSION_ERROR) errors.push(issue('bench-occluded', message));
    else if (reading.coveredShare >= OCCLUSION_WARN) warnings.push(issue('bench-occluded', message));
  }
  return { errors, warnings };
}

/**
 * The box a layout check holds a leaf to: what it paints. Clear padding paints nothing: a design
 * gives a line some so that a slanted or outlined letter is not cut, and takes the room back with
 * a negative margin. Such a line is measured by its content box and by its ink, wherever that is.
 * Whenever the padding may show (the line, a layer on it, something in it or a panel around it
 * paints there), and for an image, an SVG text and a turned line, it stays the whole box.
 */
export function paintedBox(el: Element, win: Window): DOMRect {
  const box = el.getBoundingClientRect();
  const { offsetWidth, offsetHeight } = el as HTMLElement;
  if (el.tagName === 'IMG' || !offsetWidth || !offsetHeight) return box;
  const cs = win.getComputedStyle(el);
  const [padL, padT, padR, padB] = [cs.paddingLeft, cs.paddingTop, cs.paddingRight, cs.paddingBottom].map((p) => parseFloat(p) || 0);
  if (!(padL > 0 || padT > 0 || padR > 0 || padB > 0) || isTurned(el, win) || paddingShows(el, box, { left: padL, top: padT, right: padR, bottom: padB }, win)) return box;
  const x = box.width / offsetWidth;
  const y = box.height / offsetHeight;
  const ink = inkBox(el, win, x, y);
  if (!ink) return box;
  const left = Math.max(box.left, Math.min(box.left + padL * x, ink.left));
  const top = Math.max(box.top, Math.min(box.top + padT * y, ink.top));
  const right = Math.min(box.right, Math.max(box.right - padR * x, ink.right));
  const bottom = Math.min(box.bottom, Math.max(box.bottom - padB * y, ink.bottom));
  return right > left && bottom > top ? new DOMRect(left, top, right - left, bottom - top) : box;
}

/** Where something of a leaf can be seen: its ink, or its whole box when more of it may show, less
 *  what the boxes around it cut off. Null when they cut off all of it. */
function shownBox(el: Element, win: Window): DOMRect | null {
  let box = el.getBoundingClientRect();
  const { offsetWidth, offsetHeight } = el as HTMLElement;
  if (el.tagName !== 'IMG' && offsetWidth && offsetHeight && !isTurned(el, win)
    && !paddingShows(el, box, { left: 1, top: 1, right: 1, bottom: 1 }, win)) {
    const ink = inkBox(el, win, box.width / offsetWidth, box.height / offsetHeight);
    if (ink) box = new DOMRect(ink.left, ink.top, ink.right - ink.left, ink.bottom - ink.top);
  }
  return paintedPart(el, box, win.document.body, win);
}

/** Whether a leaf is drawn turned, slanted or in perspective, so its box is not its own shape. */
function isTurned(el: Element, win: Window): boolean {
  for (let node: Element | null = el; node; node = node.parentElement) {
    const s = win.getComputedStyle(node);
    if ((s.rotate && s.rotate !== 'none') || (s.transform !== 'none' && !/^matrix\([^,]+, 0, 0, /.test(s.transform))) return true;
  }
  return false;
}

/** Whether anything but its letters may be seen in a line's padding. */
function paddingShows(el: Element, box: DOMRect, pad: Record<'left' | 'top' | 'right' | 'bottom', number>, win: Window): boolean {
  const paintsLayer = (on: Element, pseudo: string) => {
    const layer = win.getComputedStyle(on, pseudo);
    return Boolean(layer.content) && layer.content !== 'none' && surfacePaints(layer);
  };
  const cs = win.getComputedStyle(el);
  const outlined = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
  if (surfacePaints(cs, cs.backgroundClip === 'text') || outlined || cs.borderImageSource !== 'none' || frostsBackdrop(cs)
    || cs.textDecorationLine !== 'none') return true;
  if (['::before', '::after'].some((pseudo) => {
    const { content } = win.getComputedStyle(el, pseudo);
    return Boolean(content) && content !== 'none';
  })) return true;
  if ([...el.querySelectorAll('*')].some((part) => /^(img|svg|canvas|video|picture|hr)$/i.test(part.tagName) || surfacePaints(win.getComputedStyle(part)))) return true;
  // A panel that ends where the line's padding ends is this line's own chip, on a box around it.
  for (let anc = el.parentElement; anc && anc !== win.document.body; anc = anc.parentElement) {
    if (!surfacePaints(win.getComputedStyle(anc)) && !['::before', '::after'].some((pseudo) => paintsLayer(anc, pseudo))) continue;
    const r = anc.getBoundingClientRect();
    if ((['left', 'top', 'right', 'bottom'] as const).some((side) => pad[side] > 0 && Math.abs(r[side] - box[side]) <= 2)) return true;
  }
  return false;
}

/** What the letters of `el` put on screen: tails, accents and slanted ends, their stroke and their
 *  shadow. Null when that cannot be measured. `x` and `y` are the scale the element is drawn at. */
function inkBox(el: Element, win: Window, x: number, y: number): { left: number; top: number; right: number; bottom: number } | null {
  const doc = el.ownerDocument;
  const ctx = doc.createElement('canvas').getContext('2d');
  if (!ctx) return null;
  const walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
  const ink = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim();
    if (!text || !node.parentElement) continue;
    const cs = win.getComputedStyle(node.parentElement);
    ctx.font = cs.font || `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const m = ctx.measureText(transformed(text, cs.textTransform));
    const size = parseFloat(cs.fontSize);
    if (!(m.fontBoundingBoxAscent > size * 0.4 && m.fontBoundingBoxAscent < size * 3)) return null;
    // A shadow reaches as far as its offset, and as its blur can still be seen.
    const reach = { left: 0, top: 0, right: 0, bottom: 0 };
    for (const shadow of cs.textShadow === 'none' ? [] : cs.textShadow.split(/,(?![^(]*\))/)) {
      const [dx = 0, dy = 0, blur = 0] = [...shadow.replace(/\w+\([^)]*\)/g, '').matchAll(/(-?[\d.]+)px/g)].map((n) => Number(n[1]));
      if (alphaOf(/\w+\([^)]*\)/.exec(shadow)?.[0] ?? '') <= 0.1) continue;
      reach.left = Math.max(reach.left, blur / 2 - dx);
      reach.right = Math.max(reach.right, blur / 2 + dx);
      reach.top = Math.max(reach.top, blur / 2 - dy);
      reach.bottom = Math.max(reach.bottom, blur / 2 + dy);
    }
    const stroke = (parseFloat(cs.webkitTextStrokeWidth) || 0) / 2;
    const range = doc.createRange();
    range.selectNodeContents(node);
    for (const r of Array.from(range.getClientRects())) {
      if (!r.width || !r.height) continue;
      const baseline = r.top + m.fontBoundingBoxAscent * y;
      ink.left = Math.min(ink.left, r.left - (Math.max(0, m.actualBoundingBoxLeft) + stroke + reach.left) * x);
      ink.right = Math.max(ink.right, r.right + (Math.max(0, m.actualBoundingBoxRight - m.width) + stroke + reach.right) * x);
      ink.top = Math.min(ink.top, baseline - (m.actualBoundingBoxAscent + stroke + reach.top) * y);
      ink.bottom = Math.max(ink.bottom, baseline + (m.actualBoundingBoxDescent + stroke + reach.bottom) * y);
    }
  }
  return ink.bottom > ink.top ? ink : null;
}

/** A picture that is cropped to fill the place it was given, such as a photo behind a headline. */
const fillsItsPlace = (el: Element, win: Window) => el.tagName === 'IMG' && win.getComputedStyle(el).objectFit === 'cover';

/** Whether `outer` holds the whole of `inner`, give or take a rounded pixel. */
const holds = (outer: DOMRect, inner: { left: number; top: number; right: number; bottom: number }) =>
  outer.left <= inner.left + 1 && outer.top <= inner.top + 1 && outer.right >= inner.right - 1 && outer.bottom >= inner.bottom - 1;

/** A line in front of a picture, with all of its letters on the part that shows, is a caption and
 *  not a collision. One that runs over the picture's edge still is, and so is one under it. */
function standsOnPicture(a: Element, b: Element, ra: DOMRect, rb: DOMRect, win: Window): boolean {
  const [picture, text, box, line] = fillsItsPlace(a, win) ? [a, b, ra, rb] : [b, a, rb, ra];
  if (!fillsItsPlace(picture, win) || text.tagName === 'IMG') return false;
  const shown = paintedPart(picture, box, win.document.body, win);
  return !!shown && holds(shown, line) && lettersStandOn(win, text, picture, shown);
}

/** Pairwise overlap among leaves (ancestor/descendant pairs excluded - text on its own
 *  panel is design, two unrelated texts on top of each other is the #1 broadcast defect). */
function overlapIssues(
  win: Window,
  leaves: Element[],
  exempt: Element[],
  phase: string,
): { errors: ValidationIssue[]; warnings: ValidationIssue[] } {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const boxes = leaves.map((el) => paintedBox(el, win));
  for (let i = 0; i < leaves.length; i++) {
    for (let j = i + 1; j < leaves.length; j++) {
      const a = leaves[i];
      const b = leaves[j];
      if (a.contains(b) || b.contains(a)) continue;
      if (isExempt(a, exempt) || isExempt(b, exempt)) continue;
      const ra = boxes[i];
      const rb = boxes[j];
      const inter = intersection(ra, rb);
      if (inter < 4) continue;
      if (isDeliberateLayer(a, b, ra, rb, inter) || standsOnPicture(a, b, ra, rb, win)) continue;
      const smaller = Math.min(ra.width * ra.height, rb.width * rb.height);
      const ratio = smaller > 0 ? inter / smaller : 0;
      if (ratio >= OVERLAP_ERROR) {
        errors.push(
          issue(
            'bench-overlap',
            `${labelFor(a)} and ${labelFor(b)} overlap by ${Math.round(ratio * 100)}% ${phase} - ` +
              `two text/image elements must never collide. Stack them in a flex column with a gap ` +
              `(or size the panel to its content); never absolutely position two siblings where long text can reach each other.` +
              (a.tagName === 'IMG' || b.tagName === 'IMG' ? ' A picture meant to lie behind the text has object-fit: cover and holds the whole text, long ones too.' : ''),
          ),
        );
      } else if (ratio >= OVERLAP_WARN) {
        warnings.push(
          issue(
            'bench-overlap',
            `${labelFor(a)} and ${labelFor(b)} touch (${Math.round(ratio * 100)}% overlap) ${phase} - ` +
              `add breathing room between them (DESIGN_LANGUAGE: cramped spacing is the #1 tell of a bad graphic).`,
          ),
        );
      }
    }
  }
  return { errors, warnings };
}

/**
 * The nearest thing painted behind this element, or null when nothing is. "Painted" is the
 * shared surface predicate (surface.ts), so a glass panel counts here as it does for the ticker
 * and device checks.
 *
 * A PSEUDO-ELEMENT COUNTS HERE, and that is the opposite of the rule in the creative style
 * gate, on purpose. There, the question is whether the design supplied a reading surface at
 * all, and `::before` is usually an accent motif beside the words. Here the question is
 * geometric - is anything painted behind THIS text - and a `::after` scrim is the commonest way
 * a design paints one. The frame that prompted this check painted its surface exactly that way.
 *
 * The ancestor's own border box is used as the surface geometry even when the paint came from
 * its pseudo-element, because a pseudo's box is not directly measurable. That is conservative
 * in the safe direction: an inset scrim is smaller than the box, so this under-reports rather
 * than inventing an escape that is not there.
 */
export function paintedAncestor(el: Element, win: Window): Element | null {
  for (let anc: Element | null = el; anc && anc !== win.document.body; anc = anc.parentElement) {
    if (paintsSurface(win.getComputedStyle(anc))) return anc === el ? null : anc;
    for (const pseudo of ['::before', '::after']) {
      const ps = win.getComputedStyle(anc, pseudo);
      if (ps.content && ps.content !== 'none' && paintsSurface(ps)) return anc === el ? null : anc;
    }
  }
  return null;
}

/** Whether a box is the containing block of a FIXED descendant: a transform, filter or
 *  perspective, the will-change that promises one, or paint/layout containment. */
function holdsFixed(cs: CSSStyleDeclaration): boolean {
  return cs.transform !== 'none' || cs.filter !== 'none' || cs.perspective !== 'none'
    || /transform|perspective|filter/.test(cs.willChange) || /paint|layout|strict|content/.test(cs.contain);
}

/** Whether a box is the containing block of an ABSOLUTE descendant: positioned, or one that
 *  holds fixed ones too. */
function holdsAbsolute(cs: CSSStyleDeclaration): boolean {
  return cs.position !== 'static' || holdsFixed(cs);
}

/**
 * Whether `anc`'s overflow clip reaches `el`. An ancestor's overflow clips its descendants only
 * through their containing blocks: an absolute or fixed box whose containing block lies above
 * `anc` paints wherever it is placed, however small `anc` is. A pill pinned out of an empty,
 * zero-width mask (ls41's "STREAMING NOW") is not cut by it.
 */
export function clipReaches(anc: Element, el: Element, win: Window): boolean {
  let node: Element | null = el;
  while (node && node !== anc) {
    const position = win.getComputedStyle(node).position;
    const holds = position === 'fixed' ? holdsFixed : position === 'absolute' ? holdsAbsolute : null;
    let up: Element | null = node.parentElement;
    if (holds) {
      while (up && up !== anc && !holds(win.getComputedStyle(up))) up = up.parentElement;
      if (up === anc && !holds(win.getComputedStyle(anc))) return false;
    }
    node = up;
  }
  return node === anc;
}

/** An overflow value that clips. */
const clips = (overflow: string) => overflow !== 'visible';

/** Whether `el` or a box between it and `anc` is moved by a transform: a line parked off its
 *  mask for an entrance, rather than laid out there. The identity matrix an entrance leaves
 *  behind moves nothing. */
function movedWithin(el: Element, anc: Element, win: Window): boolean {
  for (let node: Element | null = el; node && node !== anc; node = node.parentElement) {
    const t = win.getComputedStyle(node).transform;
    if (t !== 'none' && t !== 'matrix(1, 0, 0, 1, 0, 0)') return true;
  }
  return false;
}

/** Whether a CSS animation or transition is running on `el` or a box between it and `anc`. */
function animating(el: Element, anc: Element): boolean {
  for (let node: Element | null = el; node && node !== anc; node = node.parentElement) {
    if (node.getAnimations().some((a) => a.playState === 'running')) return true;
  }
  return false;
}

/** Whether the line is truncated with an ellipsis between it and `anc`, inclusive. */
export function ellipsized(el: Element, anc: Element, win: Window): boolean {
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (win.getComputedStyle(node).textOverflow === 'ellipsis') return true;
    if (node === anc) break;
  }
  return false;
}

/** The text as it paints, after its text-transform. */
function transformed(text: string, transform: string): string {
  if (transform === 'uppercase') return text.toUpperCase();
  if (transform === 'lowercase') return text.toLowerCase();
  if (transform === 'capitalize') return text.replace(/(^|\s)(\S)/g, (_m, s: string, c: string) => s + c.toUpperCase());
  return text;
}

/**
 * How far up and down the BODY of `el`'s letters reaches inside `mask`: from the cap line to the
 * baseline of each text run, null when it has no text. Not its line boxes - a line box is the
 * font's ascent and descent, which most glyphs never fill (digits put nothing below the baseline),
 * so a mask that hugs one hides empty space by design. And not its whole ink either: a reveal mask
 * sized to a tight line box trims the tail of a "g" or the top of an accent across the catalog,
 * which is glyph overhang, not the cut the reader sees (#1259). The baseline is the run's box top
 * plus the font's ascent; a run, or the part of one, that a box between it and the mask already
 * clips (a two-line clamp) is not the mask's doing.
 */
function bodyExtent(el: Element, mask: Element, win: Window): { top: number; bottom: number } | null {
  const doc = el.ownerDocument;
  const ctx = doc.createElement('canvas').getContext('2d');
  if (!ctx) return null;
  const walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
  let top = Infinity;
  let bottom = -Infinity;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim();
    const parent = node.parentElement;
    if (!text || !parent) continue;
    const cs = win.getComputedStyle(parent);
    if (cs.visibility === 'hidden') continue;
    ctx.font = cs.font || `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const m = ctx.measureText(transformed(text, cs.textTransform));
    // A font string the canvas rejects leaves its 10px default in place, which would put the
    // baseline near the top of the run; such a run is not measured.
    const size = parseFloat(cs.fontSize);
    if (!(m.fontBoundingBoxAscent > size * 0.4 && m.fontBoundingBoxAscent < size * 3)) continue;
    const cap = Math.min(m.actualBoundingBoxAscent, ctx.measureText('H').actualBoundingBoxAscent);
    let clipTop = -Infinity;
    let clipBottom = Infinity;
    for (let box: Element | null = parent; box && box !== mask; box = box.parentElement) {
      if (!clips(win.getComputedStyle(box).overflowY)) continue;
      const r = box.getBoundingClientRect();
      clipTop = Math.max(clipTop, r.top);
      clipBottom = Math.min(clipBottom, r.bottom);
    }
    const range = doc.createRange();
    range.selectNodeContents(node);
    for (const r of Array.from(range.getClientRects())) {
      if (!r.width || !r.height) continue;
      const baseline = r.top + m.fontBoundingBoxAscent;
      const runTop = Math.max(baseline - cap, clipTop);
      const runBottom = Math.min(baseline, clipBottom);
      if (runBottom <= runTop) continue;
      top = Math.min(top, runTop);
      bottom = Math.max(bottom, runBottom);
    }
  }
  return bottom > top ? { top, bottom } : null;
}

/** The part of `rect` (the box of `el`) that the ancestors below `surface` let paint: each one's
 *  overflow on the axes it clips, and its clip-path. Null when they hide all of it. */
function paintedPart(el: Element, rect: DOMRect, surface: Element, win: Window): DOMRect | null {
  let { left, top, right, bottom } = rect;
  const keep = (box: { left: number; top: number; right: number; bottom: number }, x: boolean, y: boolean) => {
    if (x) { left = Math.max(left, box.left); right = Math.min(right, box.right); }
    if (y) { top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom); }
  };
  for (let anc = el.parentElement; anc && anc !== surface; anc = anc.parentElement) {
    const cs = win.getComputedStyle(anc);
    // A clip-path cuts everything the element paints, its descendants however positioned.
    const clip = clipBoxFor(anc, cs, rect);
    if (clip) keep(clip, true, true);
    const x = clips(cs.overflowX);
    const y = clips(cs.overflowY);
    if ((x || y) && clipReaches(anc, el, win)) keep(anc.getBoundingClientRect(), x, y);
  }
  return right > left && bottom > top ? new DOMRect(left, top, right - left, bottom - top) : null;
}

/** Mid-line clipping, canvas escape, and title-safe escape for every leaf. */
function overflowIssues(
  leaves: Element[],
  exempt: Element[],
  win: Window,
  canvas: { width: number; height: number },
  phase: string,
): { errors: ValidationIssue[]; warnings: ValidationIssue[] } {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const safe = {
    left: canvas.width * TITLE_SAFE,
    top: canvas.height * TITLE_SAFE,
    right: canvas.width * (1 - TITLE_SAFE),
    bottom: canvas.height * (1 - TITLE_SAFE),
  };
  for (const el of leaves) {
    if (isExempt(el, exempt)) continue;
    const rect = paintedBox(el, win);
    const area = rect.width * rect.height;
    if (area <= 0) continue;
    // A picture that fills the frame is meant to run past its edges, also while it slowly grows.
    const picture = fillsItsPlace(el, win);
    if (picture && holds(rect, { left: 0, top: 0, right: canvas.width, bottom: canvas.height })) continue;

    // (a) Clipped mid-line by an overflow-hidden or clip-path'd ancestor that is NOT a
    // reveal mask. Reveal masks (`*-mask`) clip on purpose during the entrance; at the
    // settled state the text must still fit - but the mask is sized by the text, so a real
    // clip shows up against a FIXED-size ancestor (a panel with overflow hidden).
    // The element ITSELF is checked too: `clip-path` on the text node cuts its own glyphs.
    let maskCut = false;
    for (let anc: Element | null = el; anc && anc !== win.document.body; anc = anc.parentElement) {
      const cls = anc.getAttribute('class') ?? '';
      if (/-mask\b/.test(cls)) {
        // "The mask is sized by the text" stops being true SIDEWAYS when a layout squeezes the
        // mask: a flex row shrinks an overflow-hidden mask below its text (an overflow-hidden
        // item has no minimum width), and a capped panel cannot wrap one long word. Both cut the
        // line's end off at rest - a neutral scoreboard showed "18" of a score of 188 under the
        // stress name, and its corner bug "Konstantopou" - while this loop skipped the mask and
        // (a2) below described the hidden part as text past its panel. So a mask is measured on
        // the one axis it has no business cutting at rest. Vertically its box is not compared with
        // the line's: there it hugs a line box its glyphs routinely overhang, so the vertical check
        // below measures the letters' body instead. A tracked line's last letter carries
        // its letter-spacing as empty advance past the ink, and centred tracked caps hang exactly
        // that much past their mask (lt33), so that much is not a cut. A WARNING until the
        // catalog has been calibrated against it, like (a2). The line is measured by its TEXT, so
        // a block whose nowrap words overflow its own box counts. Two shapes are not a cut: a
        // line moved wholly outside its mask is parked for an entrance, and an ellipsis is a
        // truncation the design chose and shows. A line squeezed out of sight by a mask the
        // layout shrank to nothing (ls07's role lines) is the worst cut of all and still counts.
        if (anc === el || maskCut) continue;
        const ar = anc.getBoundingClientRect();
        if (clips(win.getComputedStyle(anc).overflowX)) {
          const words = el.ownerDocument.createRange();
          words.selectNodeContents(el);
          const ink = words.getBoundingClientRect();
          const lineLeft = ink.width ? Math.min(rect.left, ink.left) : rect.left;
          const lineRight = ink.width ? Math.max(rect.right, ink.right) : rect.right;
          const tracking = Math.max(0, parseFloat(win.getComputedStyle(el).letterSpacing) || 0);
          const cut = lineLeft < ar.left - 2 || lineRight - tracking > ar.right + 2;
          const parked = (lineRight <= ar.left || lineLeft >= ar.right) && movedWithin(el, anc, win);
          if (cut && !parked && !ellipsized(el, anc, win) && clipReaches(anc, el, win)) {
            maskCut = true;
            warnings.push(
              issue(
                'bench-overflow',
                `${labelFor(el)} is cut off by its mask ${labelFor(anc)} ${phase} - the line is wider than the mask, ` +
                  `so its end never shows. Let the line wrap (overflow-wrap: anywhere) or keep the mask from shrinking (flex-shrink: 0).`,
              ),
            );
          }
        }
        // DOWN AND UP, by the letters (#1259), for a line not already cut sideways. A mask cuts a
        // line vertically at rest when its edge crosses the letters' body, cap line to baseline: a
        // numeral edited taller than its mask, a line-height pulled far below the type, a mask
        // given a fixed height. The mask's box is no
        // measure of that, and neither is the whole ink (see bodyExtent). A line is not at rest
        // when it is parked wholly above or below its mask for an entrance, or while an animation
        // runs on it or on a box between it and the mask; a transform a design keeps at rest (a
        // centring translate, a scale) does not exempt it.
        // The edge is the mask's own box where it hides overflow, and its clip-path where it does not.
        const ms = win.getComputedStyle(anc);
        const byBox = clips(ms.overflowY) && clipReaches(anc, el, win);
        const edge = byBox ? ar : clipBoxFor(anc, ms, rect);
        if (!maskCut && edge && !animating(el, anc)) {
          const body = bodyExtent(el, anc, win);
          const over = body ? Math.max(edge.top - body.top, body.bottom - edge.bottom) : 0;
          const parked = !!body && (body.bottom <= edge.top || body.top >= edge.bottom) && movedWithin(el, anc, win);
          if (body && over > 2 && !parked) {
            maskCut = true;
            const side = body.bottom - edge.bottom >= edge.top - body.top ? 'bottom' : 'top';
            warnings.push(
              issue(
                'bench-overflow',
                `${labelFor(el)} is cut off by its mask ${labelFor(anc)} ${phase} - the mask's ${side} edge cuts ${Math.round(over)}px into the letters, ` +
                  `so their ${side} never shows. Give the mask the line's height (no fixed height or max-height on it, a line-height of at least 1).`,
              ),
            );
          }
        }
        continue;
      }
      const cs = win.getComputedStyle(anc);
      const ar = anc.getBoundingClientRect();
      // A clip-path cuts on BOTH axes and applies to the element carrying it; overflow
      // only clips descendants, on the axes it hides.
      const clip = clipBoxFor(anc, cs, rect);
      const overflows = anc !== el;
      const clipsX = overflows && (cs.overflowX === 'hidden' || cs.overflowX === 'clip');
      const clipsY = overflows && (cs.overflowY === 'hidden' || cs.overflowY === 'clip');
      const cutX =
        (clipsX && (rect.left < ar.left - 2 || rect.right > ar.right + 2)) ||
        (!!clip && (rect.left < clip.left - 2 || rect.right > clip.right + 2));
      const cutY =
        (clipsY && (rect.top < ar.top - 2 || rect.bottom > ar.bottom + 2)) ||
        (!!clip && (rect.top < clip.top - 2 || rect.bottom > clip.bottom + 2));
      // The same in a smaller place: the picture still fills all of it.
      if (picture && anc !== el && !clip && holds(rect, ar)) continue;
      if (cutX || cutY) {
        const how = clip
          ? `its clip-path paints only part of it`
          : `the text is cut mid-line`;
        errors.push(
          issue(
            'bench-overflow',
            `${labelFor(el)} is clipped by ${labelFor(anc)} ${phase} - ${how}. ` +
              `Use the auto-fit pattern: width: fit-content with a max-width cap and overflow-wrap so long values wrap instead of clipping.`,
          ),
        );
        break;
      }
    }

    // (a2) The words leave the surface that backs them. Check (a) above only fires when an
    // ancestor CLIPS - overflow hidden, or a clip-path - because that is the case where the
    // text is visibly cut. Text that simply spills past a painted panel is not cut, sits
    // inside the canvas, and can sit inside title-safe, so every branch here used to miss it:
    // observed as a name running ~30px past its own plate, judged unusable by eye while the
    // bench reported the template clean.
    //
    // WARNING, not error, and deliberately so. Text breaking out of its panel is a real
    // technique - a headline overhanging its bar is a designed look, not a defect - and this
    // gate runs over the whole catalog. A rule that cannot tell the two apart may report, but
    // must not block.
    //
    // It compares what PAINTS: the part of the text its clipping ancestors (a reveal mask, an
    // overflow-hidden row) let through. A cut-off end never shows, so it cannot read against the
    // video; (a) reports the cut itself. Comparing the whole layout box sent untouched neutral
    // scaffolds a warning about text past their panel that was nowhere in the picture.
    const surface = paintedAncestor(el, win);
    const shown = surface ? paintedPart(el, rect, surface, win) : null;
    if (surface && shown) {
      const sr = surface.getBoundingClientRect();
      const escapes =
        shown.left < sr.left - 2 || shown.right > sr.right + 2 ||
        shown.top < sr.top - 2 || shown.bottom > sr.bottom + 2;
      if (escapes) {
        warnings.push(
          issue(
            'bench-unbacked-text',
            `${labelFor(el)} extends past ${labelFor(surface)}, the nearest thing painted behind it, ${phase} - ` +
              `part of the text reads straight against the video. Either let the surface follow the ` +
              `content (width: fit-content, padding) or keep the text inside it.`,
          ),
        );
      }
    }

    // (b) Canvas escape: a meaningful fraction of the element renders off the canvas.
    const canvasRect = new DOMRect(0, 0, canvas.width, canvas.height);
    // Of a picture, only what its place lets show can be off the canvas.
    const seen = (picture && paintedPart(el, rect, win.document.body, win)) || rect;
    if (1 - intersection(seen, canvasRect) / (seen.width * seen.height) > 0.05) {
      errors.push(
        issue(
          'bench-overflow',
          `${labelFor(el)} extends off the ${canvas.width}×${canvas.height} canvas ${phase} - ` +
            `it will be cut off on air. Keep the graphic inside the frame (anchor with bottom/left offsets, cap widths).`,
        ),
      );
      continue;
    }

    // (c) Title-safe: fully on canvas but outside the 3.5% broadcast-safe margin. A picture that runs
    // to the edge loses only a strip of itself.
    if (picture && (seen.left <= 1 || seen.top <= 1 || seen.right >= canvas.width - 1 || seen.bottom >= canvas.height - 1)) continue;
    if (seen.left < safe.left - 1 || seen.top < safe.top - 1 || seen.right > safe.right + 1 || seen.bottom > safe.bottom + 1) {
      warnings.push(
        issue(
          'bench-overflow',
          `${labelFor(el)} sits outside the ${Math.round(TITLE_SAFE * 100 * 10) / 10}% title-safe margin ${phase} - ` +
            `some broadcast chains crop close to the edge; consider pulling it inside the safe area.`,
        ),
      );
    }
  }
  return { errors, warnings };
}

/** The house editability contract, checked statically (no iframe needed). */
function editabilityIssues(template: SpxTemplate): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!detectPrefix(template.html)) {
    issues.push(
      issue(
        'bench-editability',
        'No recognizable root element - the canvas, timeline and Style panel find the graphic through ' +
          'its structure contract, and this template has no "-box" element. Pick one prefix for the ' +
          'design (e.g. "lower-third") and wrap it in <div class="PREFIX"> holding ' +
          '<div class="PREFIX-box">: that exact -box class, ALONE on the element, is what the editor ' +
          'looks for. Prefix every other class with the same PREFIX.',
      ),
    );
  }
  if (!template.js.includes(ANIM_DECLARATION)) {
    issues.push(
      issue(
        'bench-editability',
        'The marked ANIMATION region must declare its choreography as the NOACG_ANIM data block ' +
          '(strict JSON, version 1) plus the standard interpreter - hand-rolled GSAP there is not editable by the timeline.',
      ),
    );
  } else if (!parseAnimData(template.js)) {
    issues.push(
      issue(
        'bench-editability',
        'The NOACG_ANIM block is not readable as animation data (strict JSON, version 1, root/speed/steps) - ' +
          'the timeline and Inspector would treat this template as hand-crafted code.',
      ),
    );
  }
  const missingVars = ['--accent', '--scale'].filter((v) => !template.css.includes(`${v}:`));
  if (missingVars.length) {
    issues.push(
      issue(
        'bench-editability',
        `The :root style contract is incomplete - missing ${missingVars.join(', ')}. ` +
          'Declare --accent, --text-color, --text-dim, --panel-bg, --font-heading and --scale on :root so the Style panel can edit the look.',
      ),
    );
  }
  return issues;
}

/**
 * Load the template in a hidden iframe and exercise its full lifecycle, measuring the
 * settled layout with default AND stress data. Never throws; a harness-level failure
 * (no DOM, iframe never loaded) degrades to a warning so callers fall back to static
 * validation rather than blocking on the bench itself.
 */
export async function benchTemplateRuntime(
  template: SpxTemplate,
  opts: RuntimeBenchOptions = {},
): Promise<ValidationResult> {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  if (opts.houseContract !== false) errors.push(...editabilityIssues(template));

  if (typeof document === 'undefined') {
    warnings.push(issue('bench-skipped', 'The runtime bench needs a browser DOM and was skipped.'));
    return { ok: errors.length === 0, errors, warnings };
  }

  const { width, height } = template.resolution;
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = hiddenFrameCss(width, height);

  // Runtime errors surface two ways: synchronous throws from the entry points we call
  // (caught directly below) and async errors from GSAP callbacks/timeouts, which the
  // composed document's capture script posts to the parent. The bench renames that
  // channel (see BENCH_ERROR_TYPE) and filters by source so nothing cross-talks.
  const asyncErrors: string[] = [];
  let phase = 'load';
  let scriptInHead = false as boolean;
  const startedAt = Date.now();
  const onMessage = (ev: MessageEvent) => {
    if (ev.source === iframe.contentWindow && ev.data && ev.data.type === BENCH_ERROR_TYPE) {
      asyncErrors.push(`${phase}: ${String(ev.data.message)}`);
    }
  };
  window.addEventListener('message', onMessage);

  const run = async (): Promise<void> => {
    await new Promise<void>((resolve, reject) => {
      iframe.onload = () => resolve();
      iframe.onerror = () => reject(new Error('the bench iframe failed to load'));
      // The script runs where the package runs it: one that looks for an element while it loads in
      // the head is fine at the end of the body, and never comes on air in the package (#5254).
      iframe.srcdoc = composeDocument(template, { scriptInPlace: true }).split('spx-preview-error').join(BENCH_ERROR_TYPE);
      document.body.appendChild(iframe);
    });

    const win = iframe.contentWindow;
    const doc = iframe.contentDocument;
    if (!win || !doc) throw new Error('the bench iframe has no document');
    const g = win as unknown as TemplateGlobals;
    scriptInHead = !!doc.head?.querySelector('#spx-template-js');

    // Fonts change every measurement - wait for them (capped: a missing font must not hang
    // the bench), then two frames so layout is current.
    await Promise.race([doc.fonts.ready.then(() => undefined), wait(1500)]);
    await new Promise((r) => win.requestAnimationFrame(() => win.requestAnimationFrame(r)));

    // Accelerate GSAP so entrance/exit settle in tens of milliseconds of real time.
    try {
      g.gsap?.globalTimeline?.timeScale(TIME_SCALE);
    } catch {
      /* no gsap - the runtime checks below still apply */
    }

    /** Call one of the template's entry points. Returns false when it threw, so a caller that
     *  would otherwise call it again in a loop can stop: the throw is already reported, and
     *  twenty more copies of it differ only in the phase they name. */
    const call = (name: 'play' | 'stop' | 'update' | 'next', arg?: string): boolean => {
      const fn = g[name];
      if (typeof fn !== 'function') return false;
      try {
        (fn as (a?: string) => void).call(win, arg);
        return true;
      } catch (e) {
        errors.push(
          issue('bench-runtime', `${name}() threw during ${phase}: ${e instanceof Error ? e.message : String(e)}`),
        );
        return false;
      }
    };

    // ── Binding: every text field must land in its element ──────────────────────────
    // Numeric-looking text fields are exempt: data-driven runtimes legitimately REFORMAT
    // them (a count-up adds thousand separators, a clock renders M:SS), so an exact match
    // would be a false positive. For the rest, a rebuild may transform the value too -
    // "landed" means the element contains the marker OR its content visibly changed.
    phase = 'update';
    const bindable = template.fields.filter(
      (f) => (f.ftype === 'textfield' || f.ftype === 'textarea') && !numericLike(f.value ?? ''),
    );
    const before = new Map(bindable.map((f) => [f.field, doc.getElementById(f.field)?.textContent ?? null]));
    call('update', JSON.stringify(benchValues(template, 'marker')));
    await wait(30);
    for (const f of bindable) {
      const el = doc.getElementById(f.field);
      if (!el) continue; // validateTemplate already warns about the missing id
      const text = el.textContent ?? '';
      if (!text.includes(`Bench ${f.field} marker`) && text === before.get(f.field)) {
        errors.push(
          issue(
            'bench-binding',
            `update() did not land field ${f.field} ("${f.title}") in its element - ` +
              `write each field's value into the element with the same id (setFieldValue / getElementById('${f.field}')).`,
          ),
        );
      }
    }
    call('update', JSON.stringify(benchValues(template, 'default')));
    await wait(30);

    // ── Identity lines stay on one line ─────────────────────────────────────────────
    // Measured HERE, before play(): the root starts CSS-hidden at opacity 0, which preserves
    // layout, so this is the settled geometry without racing an entrance that scales or clips
    // its own lines mid-flight.
    for (const field of opts.singleLineFields ?? []) {
      const el = doc.getElementById(field);
      if (!el) continue; // validateTemplate already warns about a missing id
      const cs = win.getComputedStyle(el);
      const lineHeight = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
      const rect = el.getBoundingClientRect();
      if (!lineHeight || rect.height <= 0) continue;
      // Line COUNT rather than a wrap detector: getClientRects() answers per fragment, and a
      // design that pads its own line would report a number unrelated to what a viewer sees.
      const lines = Math.round(rect.height / lineHeight);
      if (lines > 1) {
        // A WARNING, and the severity is measured rather than chosen. Raised as an error it
        // flagged 11 of 18 generations in the 2026-08-07 comparison round - Lite has no repair
        // loop on the grounded path, so that would have refused two thirds of requests outright
        // for a graphic that is mediocre but airable. Nothing can currently ACT on this finding;
        // it becomes an error the day something can (docs/AI_LITE_PLAN.md §1).
        warnings.push(
          issue(
            'bench-line-wrap',
            `Field ${field} carries identity (a name, role, organization or location) and wrapped ` +
              `onto ${lines} lines at its own sample values - the graphic stops reading as a strap. ` +
              `Choose a chassis whose stated character capacity holds this copy, or shorten it.`,
          ),
        );
      }
    }

    // ── Text is big enough to read on air ───────────────────────────────────────────
    // Measured at the same settled, pre-play moment as the wrap check above, and for the same
    // reason: an entrance that scales its own lines would report a size nobody ever sees.
    //
    // Scoped to FIELDS, not to every text node. A field is operator-facing copy that must be
    // legible at broadcast distance; a design's own decorative micro-label is a deliberate
    // authored choice the catalog gate already passed. Widening this to all text would flag
    // designs that are correct.
    if (opts.typeFloorPx) {
      for (const field of template.fields) {
        const el = doc.getElementById(field.field);
        if (!el || !(el.textContent ?? '').trim()) continue;
        const cs = win.getComputedStyle(el);
        // Hidden holders carry values, not type - an input-only field (a countdown duration)
        // legitimately renders at whatever size, because it renders nowhere.
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const px = parseFloat(cs.fontSize);
        if (!px || px >= opts.typeFloorPx) continue;
        warnings.push(
          issue(
            'bench-type-floor',
            `Field ${field.field} renders at ${Math.round(px)}px, under the ${opts.typeFloorPx}px `
              + `floor for this category - it is too small to read on air at broadcast distance. `
              + `The design was authored above the floor; a size adjustment took it below.`,
          ),
        );
      }
    }

    // ── Entrance + settled measurement with the field defaults ──────────────────────
    phase = 'play';

    // The design-unit ARTWORK (`.{prefix}-art`, the imported-design contract) is exempt
    // from the layout checks alongside the dynamics roots: placed text sits ON the artwork
    // by construction - it is the design's canvas, not a sibling that can collide. It still
    // counts for onAir() above, so an art-only design keeps a measurable entrance. Field
    // images (a logo slot's <img id="fN">) are NOT exempt - those are content.
    const prefix = detectPrefix(template.html);
    const artElements = prefix
      ? Array.from(win.document.querySelectorAll(`.${prefix}-art`))
      : [];
    const exempt = [...dynamicsRoots(template, win), ...artElements];
    const parsedData = parseAnimData(template.js);

    // "On air" is measured by what a viewer can see: at least one visible text/image leaf
    // intersecting the canvas, or for a graphic with no text or image at all, a visible drawing.
    // (A root box can legitimately have zero height when all its children are absolutely
    // positioned, so the root's own rect proves nothing.)
    const canvasRect = new DOMRect(0, 0, width, height);
    const drawingsOnly = drawsNoTextOrImage(win);
    const onAir = () =>
      [...collectLeaves(win), ...(drawingsOnly ? [...visibleDrawings(win), ...visibleSurfaces(win)] : [])]
        .some((el) => intersection(el.getBoundingClientRect(), canvasRect) > 0);
    // A graphic that collapses to nothing when its fields are empty has nothing a viewer could
    // see at its defaults: say so, rather than send the author to the animation code.
    const emptyDefaults = drawingsOnly
      && template.fields.some((f) => (f.ftype === 'textfield' || f.ftype === 'textarea') && !f.value.trim())
      ? ' Its default field values are empty and the design shows nothing without them: give a field a '
        + 'sample default, or keep a panel or drawing visible when the fields are empty.'
      : '';

    // ── Cleared before the cue ───────────────────────────────────────────────────────
    // A keyed graphic must render NOTHING until it is cued: the template loads in
    // CasparCG/OBS/vMix long before the operator hits play, so anything visible at rest
    // is on the programme output the moment the page loads. The root starts CSS-hidden
    // and only the entrance reveals it - checked here at the exact rest state playout
    // sees (fields updated, play() not yet called).
    if (onAir()) {
      errors.push(
        issue(
          'bench-preplay',
          'Before play() the graphic already renders visible content - the root must start ' +
            'CSS-hidden (opacity 0) so the frame is completely clear until the entrance reveals it.',
        ),
      );
    }

    call('play');

    // THE ENTRANCE CHECK LOOKS WHILE THE ENTRANCE IS PLAYING, not after everything settles.
    //
    // Sampling once after a fixed wait would make this a race, not a check: an entrance that
    // fades in reads as invisible until enough of it has played, and a starved rAF in a hidden
    // iframe can stretch that out. So it polls, and the moment the graphic is up we move on.
    //
    // It polls BEFORE the settle wait because a graphic is not obliged to stay. A transition
    // covers the frame, holds for its cut, and clears ITSELF on a timer (docs/STATE_MACHINE_
    // SCHEMA.md; the transition type is the one that does it) - and the bench accelerates GSAP
    // 20x, which accelerates that timer too, so by the end of a 300 ms settle the stinger is
    // long gone. Checking afterwards would report "never appeared" for a graphic that appeared
    // exactly as designed. Asking the question at the right moment costs nothing for every
    // other template: they are on air by then and stay there.
    if (!(await waitFor(onAir, ON_AIR_BUDGET_MS))) {
      errors.push(
        issue(
          'bench-entrance',
          'After play() the graphic is not visible on the canvas - the entrance must reveal the root ' +
            '(the root starts CSS-hidden and play() shows it).' + emptyDefaults,
        ),
      );
    }
    await wait(SETTLE_MS);
    // What the first Take shows, before any Next: the replay check below holds the second Take
    // to it (goneSince says what counts as gone).
    // Layers that move or change on their own (a crawl, a roll, a looping blink) are left out:
    // they show something else at any later moment by design.
    const moving = [...exempt, ...loopRoots(template, win)];
    const firstTake = visibleLeaves(win, moving, canvasRect);

    let motionLeft = ALL_MOTION_MS;
    let wallLeft = ALL_MOTION_WALL_MS;
    /** The visible leaves that stand still now: two looks, one step of the animation apart. A leaf
     *  that nobody sees is left out: cut off whole by a mask, or behind a solid panel. */
    const stillLeaves = async (): Promise<Element[]> => {
      const clock = g.gsap?.globalTimeline as unknown as Playing;
      const from = clock.time();
      let release = hitEverything(doc);
      const first = new Map(collectLeaves(win).map((el) => [el, poseOf(el, win)]));
      release();
      await waitFor(() => clock.time() > from, PRESS_MOTION_MS, 4);
      const seconds = clock.time() - from;
      // No frame was drawn in between, so nothing says what stands still.
      if (!(seconds > 0)) return [];
      release = hitEverything(doc);
      try {
        return collectLeaves(win).filter((el) => {
          const was = first.get(el);
          return was && standsStill(was, poseOf(el, win), seconds) && !isExempt(el, exempt) && !hiddenBehind(el, win);
        });
      } finally {
        release();
      }
    };
    /**
     * Wait 80 ms after a press, and on until the motion it started has ended, so a frame is judged
     * where it comes to rest: texts that pass each other on the way are no collision. A graphic can
     * also show something, hold it and take it away again in that one motion (a goal banner), so
     * the frames on the way are read too, for the leaves that stand still in them. Returns what was
     * wrong with those. `moving` is called once when a motion is still under way after the 80 ms.
     */
    const pressSettles = async (check?: (leaves: Element[]) => FrameIssues[], moving?: () => void): Promise<FrameIssues[]> => {
      await wait(80);
      if (moving && motionEndsIn(g) > 0) moving();
      // Reading a frame takes time, and a busy machine takes more: GSAP counts such a gap as one
      // frame, so what holds for a while is not over before it was looked at.
      g.gsap?.ticker?.lagSmoothing?.(2 * FRAME_MS, FRAME_MS);
      try {
        const stood = new Map<string, FrameIssues>();
        const clock = g.gsap?.globalTimeline as unknown as Playing;
        const speed = clock?.timeScale?.() || 1;
        /** The time of the animation, as the milliseconds it takes at the bench's speed. */
        const now = () => (clock.time() * 1000) / speed;
        const started = motionEndsIn(g) > 0 ? now() : 0;
        const most = Math.min(PRESS_MOTION_MS, motionLeft);
        const since = Date.now();
        while (motionEndsIn(g) > 0 && now() - started < most && Date.now() - since < wallLeft) {
          const read = now();
          if (check) {
            for (const { errors: bad, warnings: poor } of check(await stillLeaves())) {
              for (const one of bad) stood.set(subject(one.message), { errors: [one], warnings: [] });
              for (const one of poor) if (!stood.has(subject(one.message))) stood.set(subject(one.message), { errors: [], warnings: [one] });
            }
          }
          await waitFor(() => now() - read >= MOTION_READ_MS || motionEndsIn(g) <= 0, PRESS_MOTION_MS, 5);
          // The graphic stopped the clock itself: nothing more is going to happen.
          if (now() === read) break;
        }
        if (started) motionLeft -= now() - started;
        wallLeft -= Date.now() - since;
        return [...stood.values()];
      } finally {
        g.gsap?.ticker?.lagSmoothing?.(500, 33);
      }
    };
    /** Record a frame at rest, and what stood wrong on the way there and is gone from it, or is less
     *  wrong in it: of the same fault the error is kept, not the warning. */
    const recordRest = (rest: FrameIssues[], onTheWay: FrameIssues[], where: string, rule?: string) => {
      const named = (list: ValidationIssue[]) => list.map((i) => subject(i.message));
      const bad = new Set(rest.flatMap((f) => named(f.errors)));
      const poor = new Set(rest.flatMap((f) => named(f.warnings)));
      const worse = onTheWay.filter((f) => f.errors.length && !named(f.errors).some((one) => bad.has(one)));
      const outranked = new Set(worse.flatMap((f) => named(f.errors)));
      for (const found of rest) {
        recordLayout({ ...found, warnings: found.warnings.filter((i) => !outranked.has(subject(i.message))) }, where, rule);
      }
      for (const found of onTheWay) {
        const fresh = found.errors.length ? worse.includes(found) : !named(found.warnings).some((one) => bad.has(one) || poor.has(one));
        if (fresh) recordLayout(found, where, rule);
      }
    };
    const recordLayout = layoutRecorder(errors, warnings);
    const atRest = 'with the default field values';
    const restIssues = (frame: Element[]) => [
      overlapIssues(win, frame, exempt, atRest),
      overflowIssues(frame, exempt, win, { width, height }, atRest),
      brokenFigureIssues(frame, exempt, atRest),
      occlusionIssues(win, frame, exempt, atRest),
    ];

    const presses = Math.max(0, (parseInt(template.settings.steps, 10) || 1) - 1);
    // How the frame looks, as plain-language warnings: size vs role, contrast + protection, safe
    // area for field-bound text, and the ticker-margin rule where a crawl exists; each states the
    // viewing profile it was computed under. And the brand mark: NOT opt-in, unlike `fieldPaints` -
    // that one has a false positive the caller has to rule out (a field only a later state paints),
    // and this one has none: an image is either readable against its own surface or it is not, and
    // the check skips anything it cannot measure. A WARNING, because the two available repairs were
    // both ruled out as worse than the defect (§3.7) - so the honest act is to say so, not to block
    // an author who knows their mark sits over video.
    const lookWarnings = (): ValidationIssue[] => [
      ...(opts.legibility === false ? [] : designRulesWarnings(win.document, template, opts.legibility ?? null)),
      ...markLegibilityFindings(doc, win).map((finding) => issue('bench-mark-unreadable', markLegibilityMessage(finding))),
    ];

    phase = 'next';
    let onTheWay: FrameIssues[] = [];
    let looksOnTheWay = null as ValidationIssue[] | null;
    for (let i = 0; i < presses; i++) {
      call('next');
      // Only the last step is judged, as it always was; the ones before it just get their time.
      const last = i === presses - 1;
      onTheWay = await pressSettles(last ? restIssues : undefined, () => { if (last) looksOnTheWay = lookWarnings(); });
    }

    phase = 'settled (default data)';
    recordRest(restIssues(collectLeaves(win)), onTheWay, atRest);

    // ── The design rules, as plain-language warnings (R4: warn-first, never blocking), and
    //    whether the brand mark can be SEEN where the design puts it ──
    // Measured here (lookWarnings above), on the settled default look with the whole path walked -
    // the frame that goes to air. A last step that still moved after its 80 ms was measured then
    // too: what it showed for a while and took away again is not in this frame.
    phase = 'design rules';
    // The same words under the same rule are one warning; the frame at rest has the last word on it.
    const kindOf = ({ rule, message }: ValidationIssue) => `${rule} ${/"([^"]+)"/.exec(message)?.[1] ?? message}`;
    const atLast = lookWarnings();
    const known = new Set(atLast.map(kindOf));
    const passedBy = (looksOnTheWay ?? []).filter((one) => !known.has(kindOf(one)));
    // A frame with no text left in it was measured while it had some.
    const measured = looksOnTheWay && !looksOnTheWay.some((one) => one.rule === LEGIBILITY_UNMEASURED);
    warnings.push(...passedBy, ...atLast.filter((one) => !measured || one.rule !== LEGIBILITY_UNMEASURED));

    // ── Every declared field reaches the screen ──────────────────────────────────────
    // Here rather than at the end, because this is where the question starts: the settled
    // on-air look with the whole default path walked. It does not END there - the drive snaps
    // through the machine's other states and unions what each shows, so a field only a later
    // branch paints counts as reachable (fieldPaint.ts says why). It restores the machine
    // itself; the DATA half is ours, and the defaults go straight back before anything else is
    // measured - the branch, exit, replay and stress phases below must see exactly what they
    // saw before this existed.
    if (opts.fieldPaints) {
      phase = 'field paint';
      const unpainted = await unreachableFields(win.document, win as Window & { update?: (d: string) => void }, template, SETTLE_MS);
      call('update', JSON.stringify(benchValues(template, 'default')));
      await wait(SETTLE_MS);
      for (const name of unpainted) {
        warnings.push(
          issue(
            'bench-field-unpainted',
            `Field ${name} is declared and operator-editable, but the test value typed into it reached no `
              + 'pixels in ANY of the graphic\'s states. Either the design draws it nowhere, or a colour '
              + 'or size decision made it invisible. Expected only for a value the graphic looks '
              + 'something up by and never draws, such as a row number: press it with a real one to see.',
          ),
        );
      }
    }

    // ── Branch states: the default path is only half a machine ───────────────────────
    // A branching graphic's alert badge or selection highlight only ever appears after an
    // operator EVENT, so walking play/next/stop never renders it and its layout is never
    // measured. Press each authored ARROW and check the pose it produces, then put the default
    // path back so the stress phase still measures the default look.
    //
    // ONE PRESS PER (FROM-STATE, EVENT) PAIR, and each press is made FROM THE ARROW'S OWN
    // FROM-STATE. Both halves were missing until 2026-09-15, and each made gate 3's promise
    // ("the bench walks every operator arrow", docs/CONTROL_PANEL_ANY_GRAPHIC.md §2c) quietly
    // false. `allOperatorEvents` folds by event NAME, so a scoreboard's `+1` - one button, five
    // arrows - was one dispatch and four unmeasured poses. And the dispatches ran in sequence
    // from wherever the last one left the machine, so an arrow out of a state the walk had
    // already left was dropped by structural guarding, silently, with the bench reporting the
    // pose it was standing in as though it had measured the press. Measured on the proof case:
    // `validate` reported 0 errors and 0 warnings on the totals board having pressed 8 of its 22
    // arrows (https://github.com/NoaCG/NoaCG-Studio/blob/285c936ebb0b8b7ab0761501e64e434d27c1876e/docs/handoffs/2026-09-15-hb-release-and-first-walk.md).
    //
    // So each press snaps first. `noacgSnap` enters a state by replaying its canonical route
    // with callbacks suppressed (docs/STATE_MACHINE_SCHEMA.md §3), which is also why the DATA
    // goes back in behind it: a state whose look is painted by a call composes empty otherwise.
    // That is the recovery sequence's own trailing `update()`, not a special case - the same
    // pairing `fieldPaint.ts` uses for its own walk. Groups the arrow does not name keep the
    // state they are in, so a parallel graphic is measured as a whole graphic.
    const machine = parsedData?.machine;
    if (machine) {
      const arrows = allOperatorArrows(machine);
      const walked = arrows.slice(0, MAX_BENCH_ARROWS);
      /** Arrows the bench did NOT press - the `bench-events-skipped` list. Seeded with the ones
       *  past the ceiling; the ones it could not reach are appended as the walk finds them. */
      const unpressed: UnpressedArrow[] = arrows.slice(MAX_BENCH_ARROWS).map((arrow) => ({ arrow }));
      const machineWin = win as unknown as MachineGlobals;
      const defaults = JSON.stringify(benchValues(template, 'default'));
      /** Cleared the first time `update()` throws or turns out not to exist. Either way the
       *  phases above have already said so, and re-driving the data once per arrow would add one
       *  more copy of that same finding per press. */
      let dataDrivable = true;
      for (const arrow of walked) {
        const at = `${arrow.groupId}/${arrow.from}`;
        phase = `event "${arrow.event}" from ${at}`;
        try {
          machineWin.noacgSnap?.({ [arrow.groupId]: arrow.from }, { timers: false });
        } catch {
          // A throwing snap is the template's own exception; the runtime-error channel has it.
        }
        if (dataDrivable) dataDrivable = call('update', defaults);
        // 30 ms is 0.6 s of animation time at TIME_SCALE, and the frame is not read for another
        // 80 ms after the press - the same budget the stress phase gives an update before it
        // measures. Deliberately NOT `fieldPaint.ts`'s 300 ms: that walk waits for a rebuild
        // runtime to re-fit text it is about to read as a string, and 22 arrows at 300 ms would
        // cost 6 s of a 15 s run. Measured across every machine-bearing catalog family on
        // 2026-09-15 - 108 variants, quiz to matchup - and none of them measured a torn frame.
        await wait(30);

        // IS THE MACHINE WHERE THE PRESS NEEDS IT? Dispatching from anywhere else presses a
        // DIFFERENT arrow, or none, while this loop goes on to measure the pose and report it
        // under this arrow's name - which is the defect being fixed, not a smaller version of it.
        // So the answer is read back, and an arrow the bench could not stand in front of is NAMED
        // rather than claimed. One check covers every way that happens: an unreachable from-state,
        // a snap that threw, a machine that moved under the data (which `update()` must never do -
        // docs/STATE_MACHINE_SCHEMA.md §3, "Data never transitions"), and an interpreter with no
        // machine globals at all, which answers null and is treated as a state it could not reach.
        // Pressing blind is not the lesser evil here: blind IS the defect.
        const landed = readGroupState(machineWin, arrow.groupId);
        if (landed !== arrow.from) {
          unpressed.push({ arrow, restedAt: landed });
          continue;
        }

        machineWin.noacgDispatch?.(arrow.event);
        const where = `after the "${arrow.event}" event from ${at}`;
        const branchIssues = (frame: Element[]) => [
          overlapIssues(win, frame, exempt, where),
          overflowIssues(frame, exempt, win, { width, height }, where),
          brokenFigureIssues(frame, exempt, where),
        ];
        const passed = await pressSettles(branchIssues);
        recordRest(branchIssues(collectLeaves(win)), passed, where);
      }
      if (unpressed.length > 0) {
        warnings.push(
          issue(
            'bench-events-skipped',
            `The bench pressed ${arrows.length - unpressed.length} of this machine's ${arrows.length} ` +
              `operator arrows and left ${unpressed.length} unwalked: ${listArrows(unpressed)}. Nothing ` +
              'here measured the pose those presses produce - press them by hand before air, or give ' +
              'the graphic fewer arrows (a control surface an operator can actually read is smaller ' +
              'than this one).',
          ),
        );
      }
      if (arrows.length > 0) {
        phase = 'restore (default path)';
        machineWin.noacgSnap?.(null, { timers: false });
        call('play');
        for (let i = 0; i < presses; i++) call('next');
        await wait(SETTLE_MS);
      }
    }

    // ── Exit: the graphic must actually leave ────────────────────────────────────────
    phase = 'stop';
    call('stop');
    if (!(await waitFor(() => !onAir(), OFF_AIR_BUDGET_MS))) {
      errors.push(
        issue(
          'bench-hidden',
          'After stop() the graphic is still visible - the Out step must hide the root completely ' +
            '(fade/slide it out and end at opacity 0).',
        ),
      );
    }

    // ── Replay: play after stop must reach the same on-air state (the doctrine's own
    //    replay-safety promise, enforced) ───────────────────────────────────────────────
    phase = 'replay';
    call('play');
    if (!(await waitFor(onAir, ON_AIR_BUDGET_MS))) {
      errors.push(
        issue(
          'bench-replay',
          'play() after stop() does not bring the graphic back - reset transient state at the top of ' +
            'the entrance so the graphic replays cleanly (a leaked exit end-state is the usual cause).' + emptyDefaults,
        ),
      );
    } else if (presses > 0) {
      // On air is not the same on-air state. The walk above pressed every Next before Out. Take
      // puts back what a step's keyframes, hides and spans changed (take-rearm-v1), but not what a
      // call or a dynamics builder changed (contract 5e). Until 2026-12 this phase only asked whether
      // anything was visible, and passed a judging graphic whose second Take aired empty
      // score slots (#3212). Only a graphic with steps: with no Next there is no step to leave
      // anything behind, and what a one-step graphic changes on its own (a ticker turning to
      // its next item) is its design.
      // Polled, not sampled once: a staggered entrance on a starved frame clock is still drawing
      // its later rows at any fixed moment, and a correct graphic answers on the first read.
      let missing: string[] = [];
      await waitFor(() => (missing = goneSince(firstTake, visibleLeaves(win, moving, canvasRect))).length === 0, REPLAY_STATE_BUDGET_MS);
      if (missing.length > 0) {
        warnings.push(
          issue(
            'bench-replay-state',
            'After every step, Out and a second Take, the graphic no longer shows what the first '
              + `Take showed: ${missing.slice(0, 4).map((sig) => `"${sig}"`).join(', ')}${missing.length > 4 ? ', ...' : ''}. `
              + 'Take puts back what a step\'s keyframes, hides and spans changed, not what a call or a dynamics '
              + 'builder changed. Undo those at the start of the first step (a call at time 0).',
          ),
        );
      }
    }

    // ── Stress: double-length text must survive (the #1 rejection reason, mechanical) ──
    phase = 'stress';
    const waitingBefore = new Set(win.document.getAnimations());
    call('update', JSON.stringify(benchValues(template, 'stress')));
    await wait(120);
    finishStarted(win, waitingBefore);
    const doubled = 'once every text value is doubled in length';
    // A panel grown by long text is the likeliest way a graphic comes to cover its own line, so
    // the occlusion check belongs here as much as in the settled frame. All of them are remapped
    // to `bench-stress`, because what failed is the doubled value, not the design at rest.
    const judge = (phrase: string, leaves = collectLeaves(win)) => {
      return {
        words: wordsOnScreen(leaves),
        found: [
          overlapIssues(win, leaves, exempt, phrase),
          overflowIssues(leaves, exempt, win, { width, height }, phrase),
          occlusionIssues(win, leaves, exempt, phrase),
          brokenFigureIssues(leaves, exempt, phrase),
        ],
      };
    };
    const messages = (found: FrameIssues[]) => found.flatMap((f) => [...f.errors, ...f.warnings].map((i) => i.message));
    // A graphic that fits its text a moment after the update (a timer, an observer, a font) is read
    // again before it is blamed (#1244). Only while the same words are up: a list that has turned
    // to its next line says nothing about the line that was found. At the graphic's own speed: at
    // the bench's, half a second is ten of its animation.
    const judgeSettled = async (phrase: string) => {
      let now = judge(phrase);
      if (!messages(now.found).length) return now;
      const { words } = now;
      g.gsap?.globalTimeline?.timeScale(1);
      await waitFor(() => {
        const later = judge(phrase);
        if (later.words !== words) return true;
        now = later;
        return !messages(now.found).length;
      }, LATE_FIT_MS, 100);
      g.gsap?.globalTimeline?.timeScale(TIME_SCALE);
      return now;
    };
    /** How a leaf is moved and cut, by itself and by every box around it. Fitting a text changes its layout. */
    const movedBy = (el: Element) => {
      let by = '';
      for (let node: Element | null = el; node; node = node.parentElement) {
        const cs = win.getComputedStyle(node);
        by += `${cs.transform} ${cs.translate} ${cs.scale} ${cs.left} ${cs.top};`;
      }
      return `${by} ${placeOf(el, win).clips}`;
    };
    /** The same for what covers a text, which can also fade. */
    const uncoveredBy = (el: Element) => `${movedBy(el)} ${effectiveOpacity(el, win)}`;
    /** How large the letters of a text are, and in how many lines: what fitting it changes. Moving
     *  it, by a margin for example, or opening a box around it does not. */
    const lettersOf = (el: Element) => {
      const range = doc.createRange();
      range.selectNodeContents(el);
      return `${win.getComputedStyle(el).fontSize} ${[...range.getClientRects()].map((b) => `${b.width.toFixed(1)}x${b.height.toFixed(1)}`)}`;
    };
    /** The faults of one frame, each with the very texts it is about: two rows can share a name. */
    const faultsIn = (frame: Element[], found: string[]) => {
      const names = new Set(found.flatMap((message) => subject(message).split(/[\s,]+/)));
      const named = frame.filter((el) => names.has(labelFor(el)));
      const boxes = named.map((el) => paintedBox(el, win));
      return named.flatMap((el, i) => [
        { texts: [el], found: [overflowIssues([el], exempt, win, { width, height }, doubled), occlusionIssues(win, [el], exempt, doubled), brokenFigureIssues([el], exempt, doubled)] },
        ...named.filter((_, j) => j > i && intersection(boxes[i], boxes[j]) > 0).map((other) => ({ texts: [el, other], found: [overlapIssues(win, [el, other], exempt, doubled)] })),
      ]).flatMap(({ texts, found: own }) => messages(own).map((message) => ({ texts, what: subject(message) })));
    };
    /** For each fault found on the way, whether a text it is about was fitted since each frame that
     *  showed it: the same words, in letters of another size, moved by nothing, under the same covers. */
    const fittedSince = new Map<string, Array<() => boolean>>();
    const remember = (frame: Element[], found: string[]) => {
      const covers = new Set<Element>();
      measureOcclusion(win, frame, exempt, covers);
      const words = wordsOnScreen(collectLeaves(win));
      const places = frame.map((el) => [el, movedBy(el)] as const);
      const over = [...covers].map((el) => [el, uncoveredBy(el)] as const);
      for (const { texts, what } of faultsIn(frame, found)) {
        const letters = texts.map((el) => [el, lettersOf(el)] as const);
        fittedSince.set(what, [...(fittedSince.get(what) ?? []), () => wordsOnScreen(collectLeaves(win)) === words
          && letters.some(([el, size]) => lettersOf(el) !== size)
          && places.every(([el, by]) => movedBy(el) === by) && over.every(([el, by]) => uncoveredBy(el) === by)]);
      }
    };
    let stressedOnTheWay: FrameIssues[] = [];
    for (let i = 0; i < presses; i++) {
      call('next');
      stressedOnTheWay = await pressSettles(i < presses - 1 ? undefined : (frame) => {
        const { found } = judge(doubled, frame);
        if (messages(found).length) remember(frame, messages(found));
        return found;
      });
    }
    await wait(80);
    const stressed = await judgeSettled(doubled);
    // A fault that is gone because the graphic fitted that text on the way.
    // A banner that slid in and out again has the same words too, but something moved them, or what
    // covered them.
    stressedOnTheWay = stressedOnTheWay.filter((f) => !messages([f]).every((m) => fittedSince.get(subject(m))?.every((fitted) => fitted())));
    recordRest(stressed.found, stressedOnTheWay, doubled, 'bench-stress');

    // A number can choose what is drawn (the next talk, a page): one digit wider points past the
    // list, and the pass above then judged a frame with no rows. The doubled text is judged with
    // the sample numbers too; the recorder merges what both passes find.
    if (template.fields.some((f) => f.ftype === 'number')) {
      const samples = benchValues(template, 'default');
      const text = benchValues(template, 'stress');
      for (const f of template.fields) if (f.ftype === 'number') text[f.field] = samples[f.field];
      const waiting = new Set(win.document.getAnimations());
      call('update', JSON.stringify(text));
      await wait(160);
      finishStarted(win, waiting);
      const sampled = `${doubled}, with every number at its sample`;
      for (const found of (await judgeSettled(sampled)).found) recordLayout(found, sampled, 'bench-stress');
    }

    // A list line's last part was lengthened above; the parts before it now are (#769). A warning
    // only: what stands there can be a value the graphic reads, where a long one never occurs.
    const lead = leadStressData(template);
    if (lead) {
      const [threwBefore, asyncBefore] = [errors.length, asyncErrors.length];
      const waiting = new Set(win.document.getAnimations());
      const took = call('update', JSON.stringify(lead));
      await wait(160);
      finishStarted(win, waiting);
      const phrase = 'once the earlier parts of each list line are doubled too';
      const known = new Set([...errors, ...warnings].flatMap((i) => (i.rule === 'bench-stress' ? [subject(i.message)] : [])));
      const found = took ? (await judgeSettled(phrase)).found.flatMap((f) => [...f.errors, ...f.warnings]) : [];
      errors.length = threwBefore;
      asyncErrors.length = asyncBefore;
      recordLayout({ errors: [], warnings: found.filter((i) => !known.has(subject(i.message))) }, phrase, 'bench-stress');
    }

    // The stress picture is a Take with the long values already in place; the pass above changed
    // them on air. A box sized by its entrance cuts the text only on air, so the finding says so:
    // read beside a picture that shows the text whole, it looked untrue (#1244).
    const cuts = messages(stressed.found).map(cutBy).filter(Boolean);
    if (cuts.length && Date.now() - startedAt < (opts.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 2) {
      phase = 'stress (a new Take)';
      call('stop');
      await waitFor(() => !onAir(), OFF_AIR_BUDGET_MS);
      call('update', JSON.stringify(benchValues(template, 'stress')));
      const waiting = new Set(win.document.getAnimations());
      call('play');
      if (await waitFor(onAir, ON_AIR_BUDGET_MS)) {
        await wait(SETTLE_MS);
        for (let i = 0; i < presses; i++) {
          call('next');
          await pressSettles();
        }
        await wait(80);
        // A mask is not measured while its line still moves, so a slow entrance would read as whole.
        finishStarted(win, waiting);
        const taken = await judgeSettled(doubled);
        const stillCut = messages(taken.found).map(cutBy);
        const onAirOnly = cuts.filter((cut) => !stillCut.includes(cut));
        if (taken.words === stressed.words) {
          for (const one of [...errors, ...warnings]) {
            if (one.rule === 'bench-stress' && onAirOnly.includes(cutBy(one.message))) one.message += ON_AIR_ONLY;
          }
        }
      }
    }

    // Let any trailing async errors arrive before we detach.
    await wait(50);
  };

  try {
    await Promise.race([
      run(),
      wait(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS).then(() => {
        throw new Error('timed out');
      }),
    ]);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg === 'timed out') {
      errors.push(
        issue(
          'bench-timeout',
          `The template did not finish its lifecycle within ${opts.timeoutMs ?? DEFAULT_TIMEOUT_MS} ms - ` +
            'check for blocking work at load time (all setup must be event-driven, never a busy wait).',
        ),
      );
    } else {
      warnings.push(issue('bench-skipped', `The runtime bench could not run (${msg}) - static validation only.`));
    }
  } finally {
    window.removeEventListener('message', onMessage);
    iframe.remove();
  }

  // Async runtime errors (GSAP callbacks, delayed code) collected across all phases.
  for (const msg of [...new Set(asyncErrors)].slice(0, 3)) {
    errors.push(issue('bench-runtime', `Runtime error during ${msg}`));
  }
  const noElement = errors.find((e) => e.rule === 'bench-runtime' && NO_ELEMENT.test(e.message));
  if (noElement && scriptInHead) noElement.message += IN_HEAD;

  return { ok: errors.length === 0, errors, warnings };
}
