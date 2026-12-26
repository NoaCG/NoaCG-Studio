// The In and Out animation a person picks on the Tune tab, read from and written back to the
// package's animation data.
//
// Every graphic NoaCG checks holds its motion as data (`var NOACG_ANIM = {...}`, strict JSON): the
// first step is the entrance, the last the exit, each a list of keyframes per element. Picking an
// animation rewrites one of those two steps and nothing else in the file. Three promises:
//
//   - THE GRAPHIC ENDS WHERE IT DID. Only a track that lands on the element's own rest (no
//     offset, full size, not clipped) is replaced. A bar that grows to 42 %, a dimmed line, a
//     part the entrance holds back: those tracks stay, so the pose after the entrance is the same
//     whatever is picked, and a long name fits as it did.
//   - THE PARTS KEEP THEIR ORDER. A part that came in on its own, at its own moment, still does,
//     with the picked motion. Loops, clock starts and measured motion stay as they are.
//   - NOTHING IS PROMISED THAT CANNOT BE KEPT. A part placed by a CSS transform is not moved, one
//     with a clip-path of its own is not wiped. What no part can show is not offered.
//
// The names and the motions are the studio's own (src/blocks/motionPresets.ts, src/model/easings.ts),
// written again here because `cli/` imports nothing from `src/`; scripts/preview-tune-parity.test.mjs
// holds the two together. Pure: no I/O, no DOM. What only the page knows (which elements there are
// and how they rest) comes from the graphic's frame (./frame.ts) as `MotionPart`s.

import { animKeySpan, maskNonCode } from './tune.js';

export type Phase = 'in' | 'out';
type Value = number | string;
interface Key { time: number; value: Value; ease?: string }
type Tracks = Record<string, Key[]>;
interface Step {
  duration: number;
  ease: string;
  layers: Record<string, Tracks>;
  loops?: Record<string, Record<string, unknown>>;
  calls?: Array<{ time: number }>;
  dynamics?: Array<{ time?: number }>;
  [key: string]: unknown;
}
interface Data {
  root: string;
  speed: number;
  steps: Step[];
  machine?: { groups?: Array<{ defaultPath?: string[]; states?: Array<{ timeline?: { layers?: Record<string, Tracks> } }>; transitions?: Array<{ from?: string; to?: string; trigger?: string; event?: string; style?: string; after?: number }> }> };
}

/** One element the motion may move, as the graphic's frame reads it (./frame.ts `motionParts`). */
export interface MotionPart {
  selector: string;
  /** Directly under the root: the graphic's own pieces (its panel, the accent beside it). */
  unit: boolean;
  /** How many characters it shows, for an operator's text; 0 for anything else. */
  text: number;
  /** Its opacity at rest, from the stylesheet. */
  opacity: number;
  /** Free to be moved, clipped, blurred: the stylesheet does none of that to it already. */
  move: boolean;
  clip: boolean;
  blur: boolean;
}

interface Half { duration: number; ease: string; away: Record<string, Value> }
interface Motion { id: string; name: string; needs: 'none' | 'move' | 'clip' | 'blur' | 'text'; in: Half; out?: Half }

// A clip that ends outside the element, so a shadow or a letter's tail is not cut off at rest.
const SHOWN = 'inset(-50% -15% -50% -15%)';
const HIDDEN: Record<'right' | 'left', string> = { right: 'inset(-50% 100% -50% -15%)', left: 'inset(-50% -15% -50% 100%)' };
/** Where a property is when nothing is done to it. */
const REST: Record<string, Value> = { x: 0, y: 0, scale: 1, filter: 'blur(0px)', clipPath: SHOWN };

export const MOTIONS: Motion[] = [
  { id: 'fade', name: 'Fade', needs: 'none', in: { duration: 0.8, ease: 'sine.out', away: {} }, out: { duration: 0.45, ease: 'sine.in', away: {} } },
  { id: 'rise', name: 'Slide up', needs: 'move', in: { duration: 0.8, ease: 'power3.out', away: { y: 110 } }, out: { duration: 0.45, ease: 'power2.in', away: { y: -80 } } },
  { id: 'drop', name: 'Slide down', needs: 'move', in: { duration: 0.8, ease: 'power3.out', away: { y: -110 } }, out: { duration: 0.45, ease: 'power2.in', away: { y: 80 } } },
  { id: 'slide-right', name: 'Slide right', needs: 'move', in: { duration: 0.8, ease: 'power3.out', away: { x: -170 } }, out: { duration: 0.45, ease: 'power2.in', away: { x: 140 } } },
  { id: 'slide-left', name: 'Slide left', needs: 'move', in: { duration: 0.8, ease: 'power3.out', away: { x: 170 } }, out: { duration: 0.45, ease: 'power2.in', away: { x: -140 } } },
  { id: 'wipe-right', name: 'Wipe right', needs: 'clip', in: { duration: 0.75, ease: 'power3.out', away: { clipPath: HIDDEN.right } }, out: { duration: 0.45, ease: 'power2.in', away: { clipPath: HIDDEN.left } } },
  { id: 'wipe-left', name: 'Wipe left', needs: 'clip', in: { duration: 0.75, ease: 'power3.out', away: { clipPath: HIDDEN.left } }, out: { duration: 0.45, ease: 'power2.in', away: { clipPath: HIDDEN.right } } },
  { id: 'pop', name: 'Pop', needs: 'move', in: { duration: 0.7, ease: 'back.out(1.5)', away: { scale: 0.72 } }, out: { duration: 0.42, ease: 'power2.in', away: { scale: 0.86 } } },
  { id: 'zoom', name: 'Zoom', needs: 'move', in: { duration: 0.9, ease: 'power3.out', away: { scale: 1.24 } }, out: { duration: 0.5, ease: 'power2.in', away: { scale: 1.14 } } },
  { id: 'blur', name: 'Blur', needs: 'blur', in: { duration: 0.85, ease: 'power2.out', away: { filter: 'blur(26px)' } }, out: { duration: 0.5, ease: 'power2.in', away: { filter: 'blur(18px)' } } },
  // The pieces fade in and each text is uncovered in as many jumps as it has letters.
  { id: 'type', name: 'Typewriter', needs: 'text', in: { duration: 0.35, ease: 'sine.out', away: {} } },
];

/** `swing`: a curve that goes past its end and comes back. It shows on a move or a size only: an
 *  opacity or a clip stops at its own end, so what is left of a bounce there is a flicker. */
export const EASES: Array<{ id: string; name: string; in?: string; out?: string; swing?: boolean; like: RegExp }> = [
  { id: 'ease-out', name: 'Smooth', in: 'power2.out', out: 'power2.in', like: /^(power[23]|cubic|quart)(\.(in|out))?$/ },
  { id: 'sine', name: 'Soft', in: 'sine.out', out: 'sine.in', like: /^(sine|power1|quad)(\.(in|out))?$/ },
  { id: 'easy-ease', name: 'Gentle, both ends', in: 'power1.inOut', out: 'power1.inOut', like: /\.inOut$/ },
  { id: 'expo', name: 'Sharp, slow end', in: 'expo.out', out: 'expo.in', like: /^(expo|power4|quint|strong)(\.(in|out))?$/ },
  { id: 'back', name: 'Overshoot', in: 'back.out(1.6)', out: 'back.in(1.4)', swing: true, like: /^back\.(in|out)/ },
  { id: 'bounce', name: 'Bounce', in: 'bounce.out', swing: true, like: /^bounce/ },
  { id: 'elastic', name: 'Spring', in: 'elastic.out(1, 0.7)', swing: true, like: /^elastic/ },
  { id: 'linear', name: 'Steady', in: 'none', out: 'none', like: /^(none|linear)$/ },
];

/** What one half of the motion is now, and what may be picked for its ease. */
export interface PhaseState {
  /** One of MOTIONS, or null: motion of the graphic's own. */
  motion: string | null;
  /** One of EASES, or null: several, or one that has no name here. */
  ease: string | null;
  /** The eases this half can show. Empty when a pick would change nothing. */
  eases: string[];
  /** How long it plays, at the graphic's own speed. */
  seconds: number;
}
export type MotionState = Record<Phase, PhaseState | null>;

const round = (n: number) => Math.round(n * 1000) / 1000;
const MOVES = /^(x|y|xPercent|yPercent|scale|scaleX|scaleY|rotation|rotate|rotationX|rotationY|skewX|skewY)$/;

/** Does this value leave the element as its stylesheet has it? */
function atRest(prop: string, value: Value): boolean {
  if (/^scale[XY]?$/.test(prop)) return Number(value) === 1;
  if (MOVES.test(prop)) return parseFloat(String(value)) === 0;
  if (prop === 'filter') return /^(none|blur\(0(px)?\))$/.test(String(value));
  // Every inset at or outside the edge: 0, or below it.
  if (prop === 'clipPath') return /^inset\(\s*(-[\d.]+(px|%)|0(\.0+)?(px|%)?)(\s+(-[\d.]+(px|%)|0(\.0+)?(px|%)?))*\s*\)$/.test(String(value));
  return false;
}

/** The end of a track that is the shown one: where an entrance lands, where an exit leaves from. */
const shownKey = (keys: Key[], phase: Phase): Key => (phase === 'in' ? keys[keys.length - 1] : keys[0]);

/** Is this track part of the coming or going, so that another motion may take its place? */
function isTravel(step: Step, selector: string, prop: string, phase: Phase): boolean {
  const keys = step.layers[selector][prop];
  if (step.loops?.[selector]?.[prop] || !Array.isArray(keys) || keys.length < 2) return false;
  // A fade counts with whatever opacity it lands on, which the new fade then lands on too.
  if (prop === 'opacity') return Number(shownKey(keys, phase).value) > 0;
  return atRest(prop, shownKey(keys, phase).value);
}

const stepIndex = (data: Data, phase: Phase) => (phase === 'in' ? 0 : data.steps.length - 1);

/** The animation data, or null when it is not the strict JSON the runtime's data is. */
function readData(js: string): Data | null {
  const masked = maskNonCode(js, true, true);
  const open = /\bvar\s+NOACG_ANIM\s*=\s*\{/.exec(masked);
  if (!open) return null;
  const start = open.index + open[0].length - 1;
  try {
    const data = JSON.parse(js.slice(start, closing(masked, start) + 1)) as Data;
    const whole = typeof data.root === 'string' && Array.isArray(data.steps) && data.steps.every((s) => s && typeof s.duration === 'number' && s.layers && typeof s.layers === 'object');
    return whole ? data : null;
  } catch {
    return null;
  }
}

/** Where the bracket opened at `start` closes, in a text whose strings and comments are blank. */
function closing(masked: string, start: number): number {
  let depth = 0;
  for (let i = start; i < masked.length; i++) {
    if (masked[i] === '{' || masked[i] === '[') depth++;
    else if ((masked[i] === '}' || masked[i] === ']') && --depth === 0) return i;
  }
  return masked.length - 1;
}

/** Where one step's own text sits. */
function stepSpan(js: string, index: number): { start: number; end: number } | null {
  const list = animKeySpan(js, 'steps', '(\\[)');
  if (!list) return null;
  const masked = maskNonCode(js, true, true);
  const last = closing(masked, list.start);
  for (let i = list.start + 1, at = 0; i < last; i++) {
    if (masked[i] !== '{') continue;
    const end = closing(masked, i) + 1;
    if (at++ === index) return { start: i, end };
    i = end - 1;
  }
  return null;
}

/** A half this can rewrite: a step of its own, with no visibility spans or carried motion (the
 *  editor's own bookkeeping), and no styled arrow that plays instead of it. Nor a graphic that
 *  leaves by itself as soon as it is in: a stinger is one timed move, which has to cover the
 *  picture at the cut. */
function open(data: Data, phase: Phase): boolean {
  if (data.steps.length < 2) return false;
  const step = data.steps[stepIndex(data, phase)];
  if (step.spans || step.carried !== undefined) return false;
  const event = phase === 'in' ? 'play' : 'stop';
  const main = data.machine?.groups?.[0];
  return !main?.transitions?.some((t) =>
    (t.trigger === 'lifecycle' && t.event === event && t.style) ||
    (t.trigger === 'timer' && t.from === main.defaultPath?.[0] && t.to === main.defaultPath?.at(-1) && Number(t.after) < data.steps[0].duration + 1));
}

/** Which motion one element's travelling tracks are. A plain fade answers 'fade'. */
function motionOf(step: Step, selector: string, props: string[], phase: Phase): string | null {
  const rest = props.filter((p) => p !== 'opacity');
  if (props.some((p) => step.layers[selector][p].length !== 2)) return null;
  if (rest.length === 0) return 'fade';
  if (rest.length > 1) return null;
  const keys = step.layers[selector][rest[0]];
  const away = keys[phase === 'in' ? 0 : 1].value;
  // An exit leaves the way the entrance was going, so its name reads the other sign.
  const side = phase === 'in' ? 1 : -1;
  const n = Number(away) * side;
  switch (rest[0]) {
    case 'y': return n > 0 ? 'rise' : 'drop';
    case 'x': return n > 0 ? 'slide-left' : 'slide-right';
    case 'scale': return Number(away) < 1 ? 'pop' : 'zoom';
    case 'filter': return 'blur';
    case 'clipPath': {
      const [, right, , left] = /^inset\(([^)]*)\)$/.exec(String(away))?.[1].trim().split(/\s+/).map(parseFloat) ?? [];
      if (/^steps\(/.test(keys[1].ease ?? '')) return phase === 'in' ? 'type' : null;
      if (right === 100 && !(left > 0)) return phase === 'in' ? 'wipe-right' : 'wipe-left';
      if (left === 100 && !(right > 0)) return phase === 'in' ? 'wipe-left' : 'wipe-right';
      return null;
    }
    default: return null;
  }
}

function readPhase(data: Data, phase: Phase): PhaseState | null {
  if (!open(data, phase)) return null;
  const step = data.steps[stepIndex(data, phase)];
  const found = new Set<string | null>();
  const eases = new Set<string>();
  let moving = false;
  let any = false;
  for (const selector of Object.keys(step.layers)) {
    const props = Object.keys(step.layers[selector]).filter((p) => isTravel(step, selector, p, phase));
    if (!props.length) continue;
    any = true;
    found.add(motionOf(step, selector, props, phase));
    for (const prop of props) {
      const ease = step.layers[selector][prop].at(-1)?.ease ?? step.ease;
      if (/^steps\(/.test(ease)) continue;
      if (MOVES.test(prop)) moving = true;
      eases.add(`${MOVES.test(prop) ? 'move' : 'other'}:${ease}`);
    }
  }
  const named = [...found].filter((id) => id !== 'fade');
  const motion = !any || named.length > 1 ? null : named.length ? named[0] : 'fade';
  // The moving tracks say the ease where there are any: a fade beside a bounce has a plain one.
  const heard = [...eases].filter((e) => !moving || e.startsWith('move:')).map((e) => EASES.find((k) => k[phase] && k.like.test(e.slice(e.indexOf(':') + 1)))?.id ?? null);
  const ease = heard.length && heard.every((id) => id === heard[0]) ? heard[0] : null;
  return {
    motion,
    ease,
    eases: motion === 'type' || !any ? [] : EASES.filter((e) => e[phase] && (moving || !e.swing)).map((e) => e.id),
    seconds: round(step.duration / (data.speed || 1)),
  };
}

/** Both halves as they are, or null where this graphic's motion cannot be picked here. */
export function readMotion(js: string): MotionState {
  const data = readData(js);
  return { in: data && readPhase(data, 'in'), out: data && readPhase(data, 'out') };
}

/** The text of the steps named, as one string, for an undo that puts back every byte. */
export function motionText(js: string, phases: Phase[]): string | null {
  const data = readData(js);
  const spans = data ? phases.map((phase) => stepSpan(js, stepIndex(data, phase))) : [];
  return data && spans.every((s) => s) ? JSON.stringify(spans.map((s) => js.slice(s!.start, s!.end))) : null;
}

/** The script with those steps' text replaced by what `motionText` gave, or null when it cannot be. */
export function putMotionText(js: string, phases: Phase[], text: string): string | null {
  let next = js;
  for (const [i, step] of (JSON.parse(text) as string[]).entries()) {
    const data = readData(next);
    const span = data && stepSpan(next, stepIndex(data, phases[i]));
    if (!span) return null;
    next = next.slice(0, span.start) + step + next.slice(span.end);
  }
  return readData(next) ? next : null;
}

/** What a person and an agent call it. */
export function motionName(state: PhaseState | null): string {
  if (!state) return 'none';
  const motion = MOTIONS.find((m) => m.id === state.motion)?.name ?? 'Custom';
  if (state.motion === 'type') return motion;
  return `${motion}, ${EASES.find((e) => e.id === state.ease)?.name ?? 'custom ease'}`;
}

/** The ease a track gets: a swinging curve only where there is room to swing. */
const easeFor = (prop: string, ease: { in?: string; out?: string; swing?: boolean }, phase: Phase): string => (ease.swing && !MOVES.test(prop) ? (phase === 'in' ? 'power2.out' : 'power2.in') : (ease[phase] as string));

/** Can this part show the motion? What it cannot, it fades. */
const can = (part: MotionPart, needs: Motion['needs']) => needs === 'none' || needs === 'text' || part[needs];

/** The motions every piece of this graphic can show, for one half. */
export function offered(parts: MotionPart[], phase: Phase): string[] {
  const units = parts.filter((p) => p.unit && p.opacity > 0);
  if (!units.length) return [];
  return MOTIONS.filter((m) => m[phase] && units.every((p) => can(p, m.needs)) && (m.needs !== 'text' || parts.some((p) => p.text && p.clip))).map((m) => m.id);
}

/**
 * The step with another motion, another ease, or both; null when nothing here can take it.
 * `parts` is what the graphic's frame says it is made of.
 */
function rewrite(data: Data, phase: Phase, motionId: string | undefined, easeId: string | undefined, parts: MotionPart[]): Step | null {
  const step = structuredClone(data.steps[stepIndex(data, phase)]);
  const was = readPhase(data, phase);
  const ease = EASES.find((e) => e.id === easeId && e[phase]);
  if (easeId !== undefined && (!ease || (motionId === undefined && !was?.eases.includes(easeId)))) return null;
  if (motionId === undefined) {
    if (!ease) return null;
    for (const selector of Object.keys(step.layers)) {
      for (const prop of Object.keys(step.layers[selector])) {
        if (!isTravel(step, selector, prop, phase)) continue;
        const keys = step.layers[selector][prop];
        keys[keys.length - 1].ease = easeFor(prop, ease, phase);
      }
    }
    return step;
  }

  const motion = MOTIONS.find((m) => m.id === motionId);
  const half = motion?.[phase];
  if (!motion || !half || !offered(parts, phase).includes(motionId)) return null;
  // Parts a later cue shows or hides are that cue's: the entrance leaves them alone, and an exit
  // only takes one it already took out, since it may not be on screen.
  const middle = data.steps.slice(1, -1);
  const revealed = new Set(middle.flatMap((s) => (s.reveals as string[] | undefined) ?? []));
  const cued = new Set([...middle.flatMap((s) => [...Object.keys(s.layers), ...((s.hides as string[] | undefined) ?? [])]), ...(data.machine?.groups ?? []).flatMap((g) => (g.states ?? []).flatMap((s) => Object.keys(s.timeline?.layers ?? {})))]);

  const made: Array<{ selector: string; tracks: Tracks }> = [];
  const texts = parts.filter((p) => p.text > 0 && p.clip).length;
  let typedUntil = 0;
  for (const part of parts) {
    const old = step.layers[part.selector] ?? {};
    const travel = Object.keys(old).filter((prop) => isTravel(step, part.selector, prop, phase));
    const stays = Object.keys(old).filter((prop) => !travel.includes(prop) && !isReset(step, part.selector, prop));
    const typed = motion.needs === 'text' && part.text > 0 && part.clip && !stays.includes('clipPath');
    if (!part.unit && !travel.length && !typed) continue; // It comes and goes with the piece it is in.
    if (revealed.has(part.selector) && phase === 'in') continue;
    if (!travel.length && phase === 'out' && (cued.has(part.selector) || revealed.has(part.selector))) continue;
    const shown = travel.includes('opacity') ? Number(shownKey(old.opacity, phase).value) : part.opacity;
    // Held back, or see-through by its own stylesheet: not this step's to show.
    if (stays.includes('opacity') || !(shown > 0)) continue;
    let start = travel.length ? Math.min(...travel.map((prop) => old[prop][0].time)) : 0;

    const tracks: Tracks = {};
    const track = (prop: string, away: Value, there: Value, curve: string, seconds: number) => {
      const from = phase === 'in' ? away : there;
      const to = phase === 'in' ? there : away;
      tracks[prop] = [{ time: round(start), value: from }, { time: round(start + seconds), value: to, ease: curve }];
    };
    if (typed) {
      const letters = Math.max(4, Math.min(48, part.text));
      const seconds = Math.min(1.4, Math.max(0.4, letters * 0.045));
      // After the piece it stands on, and a few texts one after another, as somebody types them.
      start = Math.max(start, 0.3, texts <= 3 ? typedUntil : 0);
      typedUntil = start + seconds + 0.1;
      track('clipPath', 'inset(-50% 100% -50% -5%)', 'inset(-50% -3% -50% -5%)', `steps(${letters})`, seconds);
    } else {
      const curve = (prop: string) => (ease ? easeFor(prop, ease, phase) : half.ease.startsWith('back') && !MOVES.test(prop) ? 'power2.out' : half.ease);
      const free = can(part, motion.needs) && !stays.some((p) => p in half.away || (motion.needs === 'move' && MOVES.test(p)));
      if (free) {
        for (const [prop, away] of Object.entries(half.away)) {
          // A part inside a moving piece adds a shorter way of its own to the piece's.
          const near = part.unit ? away : typeof away !== 'number' ? away : prop === 'scale' ? round(1 + (away - 1) * 0.5) : round(away * 0.4);
          track(prop, near, REST[prop], curve(prop), half.duration);
        }
      }
      if (!tracks.clipPath) track('opacity', 0, shown, curve('opacity'), half.duration);
    }
    // A clip shows the element as its stylesheet has it: one the old entrance left dimmer stays so.
    if (tracks.clipPath && phase === 'in' && shown !== part.opacity) tracks.opacity = tracks.clipPath.map((key) => ({ ...key, value: shown }));
    made.push({ selector: part.selector, tracks: { ...Object.fromEntries(stays.filter((p) => !(p in tracks)).map((p) => [p, old[p]])), ...tracks } });
  }
  if (!made.length) return null;
  // The pieces carry the motion now, so the root brings none of its own.
  for (const prop of Object.keys(step.layers[data.root] ?? {})) if (isTravel(step, data.root, prop, phase)) delete step.layers[data.root][prop];
  if (step.layers[data.root] && !Object.keys(step.layers[data.root]).length) delete step.layers[data.root];
  for (const { selector, tracks } of made) step.layers[selector] = tracks;
  let end = 0;
  for (const tracks of Object.values(step.layers)) for (const keys of Object.values(tracks)) for (const key of keys) end = Math.max(end, key.time);
  for (const call of step.calls ?? []) end = Math.max(end, call.time);
  for (const move of step.dynamics ?? []) end = Math.max(end, move.time ?? 0);
  step.duration = round(end);
  // `step.ease` stays: every track made here names its own, and the ones kept may lean on it.
  return step;
}

/** A track of one key at rest: it only puts back what an exit moved (`rearm`). */
const isReset = (step: Step, selector: string, prop: string) => MOVES.test(prop) && step.layers[selector][prop].length === 1 && !step.loops?.[selector]?.[prop] && atRest(prop, step.layers[selector][prop][0].value);

/**
 * The entrance, opening with what the exit moved put back. The runtime does that by itself only
 * for an element with no transform of its own yet (#4526): after an entrance that scales, or a
 * Next on the way, how far an exit slid would still be there at the next Take.
 */
function rearm(data: Data, entrance: Step, exit: Step): Step {
  const step = structuredClone(entrance);
  const later = data.steps.slice(1, -1);
  for (const [selector, tracks] of Object.entries(step.layers)) {
    for (const prop of Object.keys(tracks)) if (isReset(step, selector, prop)) delete tracks[prop];
    for (const [prop, keys] of Object.entries(exit.layers[selector] ?? {})) {
      if (!MOVES.test(prop) || prop in tracks || !atRest(prop, keys[0]?.value) || later.some((s) => s.layers[selector]?.[prop])) continue;
      tracks[prop] = [{ time: 0, value: keys[0].value }];
    }
  }
  return step;
}

/** The step as the studio lays it out: one line per keyframe, so a diff names what changed. */
function format(step: Step): string {
  const line = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(line).join(', ')}]`;
    if (value && typeof value === 'object') return `{ ${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${line(v)}`).join(', ')} }`;
    return JSON.stringify(value);
  };
  const list = (items: string[], indent: string) => items.map((item) => `${indent}${item}`).join(',\n');
  const layer = ([selector, tracks]: [string, Tracks]) =>
    `${JSON.stringify(selector)}: {\n${list(Object.entries(tracks).map(([prop, keys]) => `${JSON.stringify(prop)}: [\n${list(keys.map(line), '            ')}\n          ]`), '          ')}\n        }`;
  const entries = Object.entries(step).map(([key, value]) => {
    if (key !== 'layers') return `${JSON.stringify(key)}: ${line(value)}`;
    const layers = Object.entries(step.layers);
    return layers.length ? `"layers": {\n${list(layers.map(layer), '        ')}\n      }` : '"layers": {}';
  });
  return `{\n${list(entries, '      ')}\n    }`;
}

const SELECTOR = /^[\w .#:>()*[\]="~^$|+,-]{1,200}$/;

/** Is this what a frame says of its parts? It comes from a page that runs the graphic's own code. */
export function isMotionParts(value: unknown): value is MotionPart[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 400 && value.every((p: MotionPart) => p && typeof p.selector === 'string' && SELECTOR.test(p.selector) && Number.isFinite(p.text) && Number.isFinite(p.opacity) && [p.unit, p.move, p.clip, p.blur].every((b) => typeof b === 'boolean'));
}

/** What a pick makes: the steps it changes and their new text (`putMotionText` takes both), or
 *  null when this graphic cannot take it. */
export function pickMotion(js: string, phase: Phase, pick: { motion?: string; ease?: string }, parts: MotionPart[]): { phases: Phase[]; text: string } | null {
  const data = readData(js);
  if (!data || !open(data, phase)) return null;
  const step = rewrite(data, phase, pick.motion, pick.ease, parts);
  if (!step) return null;
  const was = data.steps[0];
  const entrance = rearm(data, phase === 'in' ? step : was, phase === 'out' ? step : data.steps[data.steps.length - 1]);
  if (phase === 'in') return { phases: ['in'], text: JSON.stringify([format(entrance)]) };
  const same = JSON.stringify(entrance) === JSON.stringify(was);
  return { phases: same ? ['out'] : ['in', 'out'], text: JSON.stringify([...(same ? [] : [format(entrance)]), format(step)]) };
}
