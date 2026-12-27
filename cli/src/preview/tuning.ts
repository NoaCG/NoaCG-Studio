// What the Tune tab reads from a graphic and what one change does to it, as text in and text out:
// `readTune` for the rows, `applyTune` for a change, `undoTune` to step one back. No files, no
// server and no page here, so the preview's server (./server.ts) and the Creator window use the
// same three, each with its own way of reading and writing the package. The rows a person sees
// are ./tune-rows.ts.

import { isMotionParts, motionName, motionText, pickMotion, putMotionText, readMotion, type MotionPart, type MotionState, type Phase } from './motion.js';
import { controlOf, placementRange, placementValue, plainName, readPlacement, readRootSelector, readRootVars, readSpeed, SPEED_RANGE, writePlacement, writeRootVar, writeSpeed, type TuneControl } from './tune.js';

/** A graphic as its two sources and its frame. A source that is missing, or that must not be
 *  rewritten, is null: what it holds then has no control. */
export interface TuneFiles {
  /** css/template.css */
  css: string | null;
  /** js/template.js */
  js: string | null;
  width: number;
  height: number;
}

export interface TuneState {
  /** `note` says why a value has no control, when the reason is not its kind. */
  vars: Array<{ name: string; value: string; label: string; comment: string; control: TuneControl; note?: string }>;
  speed: { value: number; min: number; max: number; step: number } | null;
  /** Where the graphic sits: one entry per axis its root rule places it on (./tune.ts readPlacement).
   *  The declaration is `${prop}: ${prefix}${value}${suffix}` in the rule for `selector`. */
  place: Array<{ axis: 'x' | 'y'; prop: string; from: 'edge' | 'centre'; selector: string; value: number; prefix: string; suffix: string; min: number; max: number; step: number }>;
  /** The In and the Out animation, each null where this graphic's cannot be picked (./motion.ts). */
  motion: MotionState;
}

/** One value a person may change: a `:root` variable, the motion speed, one axis of the root's
 *  position, or the In or Out animation (`steps`: the steps it is written in, since another exit
 *  can need a word in the entrance). Where it sits is read from the text on every change. */
type Target = { kind: 'var'; name: string } | { kind: 'speed' } | { kind: 'place'; axis: 'x' | 'y' } | { kind: 'motion'; phase: Phase; steps: Phase[] };

/** What steps a change back: what the text must still hold (as `current` reads it), and the value
 *  that puts back what was there. */
export interface TuneUndo {
  target: Target;
  check: string;
  back: string;
}

export interface TuneChange {
  ok: true;
  /** `accent` for the variable `--accent`, `speed`, `left`, `in animation`. A stylesheet may well
   *  declare a `--speed` of its own: `undo.target.kind` tells the two apart. */
  name: string;
  /** Which source it is in, and that source's whole new text. */
  file: 'css' | 'js';
  text: string;
  /** As the source writes them; for a position, the declaration's whole value (`120px`,
   *  `calc(50% + 40px)`), so an offset from the centre never reads as an inset. */
  from: string;
  to: string;
  undo: TuneUndo;
}
export type TuneResult = TuneChange | { ok: false; error: string };

export function readTune(files: TuneFiles): TuneState {
  const { css, js } = files;
  const speed = js === null ? null : readSpeed(js);
  const selector = js === null ? null : readRootSelector(js);
  const places = css !== null && selector ? readPlacement(css, selector, files) : [];
  return {
    vars: css === null ? [] : readRootVars(css).map((v) => ({ name: v.name, value: v.value, label: plainName(v), comment: v.label, control: controlOf(v), ...(v.again ? { note: 'Set more than once in the stylesheet, so it has no control here.' } : {}) })),
    speed: speed === null ? null : { value: speed, ...SPEED_RANGE },
    place: places.map((p) => ({ axis: p.axis, prop: p.prop, from: p.from, selector: selector as string, value: p.value, prefix: p.prefix, suffix: p.suffix, ...placementRange(p, files) })),
    motion: js === null ? { in: null, out: null } : readMotion(js),
  };
}

/** What a target holds now, or null when it has no control. A position is its root and whole
 *  declaration, so one re-anchored since (another root, left to right, edge to centre) differs. */
function current(files: TuneFiles, target: Target): string | null {
  if (target.kind === 'motion') return files.js === null ? null : motionText(files.js, target.steps);
  const state = readTune(files);
  if (target.kind === 'speed') return state.speed ? String(state.speed.value) : null;
  if (target.kind === 'place') {
    const p = state.place.find((q) => q.axis === target.axis);
    return p ? `${p.selector} ${p.prop}: ${p.prefix}${p.value}${p.suffix}` : null; // as placementValue writes it
  }
  return state.vars.find((v) => v.name === target.name)?.value ?? null;
}

const refuse = (error: string) => ({ ok: false as const, error });

/** Replace one value. For an animation, `value` is its steps' whole text: what a pick made of it,
 *  or what an undo puts back. */
function put(files: TuneFiles, target: Target, value: string): TuneResult {
  const { css, js } = files;
  const file = target.kind === 'speed' || target.kind === 'motion' ? 'js' : 'css';
  if (files[file] === null) return refuse(`This package has no ${file}/template.${file}.`);
  if (target.kind === 'speed') {
    const next = writeSpeed(js as string, Number(value));
    if (!next) return refuse('Not a speed this graphic can take.');
    const to = String(readSpeed(next.js));
    return { ok: true, name: 'speed', file, text: next.js, from: String(next.from), to, undo: { target, check: to, back: String(next.from) } };
  }
  if (target.kind === 'motion') {
    const was = motionText(js as string, target.steps);
    const text = was === null ? null : putMotionText(js as string, target.steps, value);
    if (was === null || text === null) return refuse('This graphic has no animation to pick there.');
    const name = (source: string) => motionName(readMotion(source)[target.phase]);
    return { ok: true, name: `${target.phase} animation`, file, text, from: name(js as string), to: name(text), undo: { target, check: value, back: was } };
  }
  if (target.kind === 'place') {
    const selector = js === null ? null : readRootSelector(js);
    const next = selector ? writePlacement(css as string, selector, files, target.axis, Number(value)) : null;
    if (!next) return refuse('This graphic has no position control on that axis, or that is not a number of pixels.');
    const to = placementValue(next.to);
    return { ok: true, name: next.to.prop, file, text: next.css, from: placementValue(next.from), to, undo: { target, check: `${selector} ${next.to.prop}: ${to}`, back: String(next.from.value) } };
  }
  const next = writeRootVar(css as string, target.name, value);
  if (!next) return refuse(`--${target.name} is not declared in :root, or "${value}" is not a value of its kind.`);
  return { ok: true, name: target.name, file, text: next.css, from: next.from, to: value.trim(), undo: { target, check: value.trim(), back: next.from } };
}

/** What was asked to change, or null. It names one kind of value, never two at once. */
function targetOf(body: Record<string, unknown>): { target: Target; value: string } | null {
  if (['speed', 'axis', 'name'].filter((key) => key in body).length !== 1) return null;
  if (typeof body.speed === 'number') return { target: { kind: 'speed' }, value: String(body.speed) };
  if ((body.axis === 'x' || body.axis === 'y') && typeof body.value === 'number') return { target: { kind: 'place', axis: body.axis }, value: String(body.value) };
  if (typeof body.name === 'string' && typeof body.value === 'string') return { target: { kind: 'var', name: body.name }, value: body.value };
  return null;
}

/** An animation picked for the In or the Out: worked out from the text as it is, and the
 *  graphic's own account of its pieces. */
function pick(files: TuneFiles, body: Record<string, unknown>): TuneResult {
  const { phase, motion, ease, parts } = body;
  const named = (id: unknown): id is string | undefined => id === undefined || typeof id === 'string';
  if ((phase !== 'in' && phase !== 'out') || !named(motion) || !named(ease) || (motion ?? ease) === undefined || (motion !== undefined && !isMotionParts(parts))) return refuse('Expected { phase, motion, ease, parts }.');
  const made = files.js === null ? null : pickMotion(files.js, phase, { motion, ease }, (motion === undefined ? [] : parts) as MotionPart[]);
  return made ? put(files, { kind: 'motion', phase, steps: made.phases }, made.text) : refuse('This graphic cannot take that animation.');
}

/** One change, as the page asks for it: `{ name, value }`, `{ speed }`, `{ axis, value }`, or
 *  `{ phase, motion?, ease?, parts? }`. Asked for what is there already, the text comes back as
 *  it was. */
export function applyTune(files: TuneFiles, body: Record<string, unknown>): TuneResult {
  if ('phase' in body) return pick(files, body);
  const asked = targetOf(body);
  return asked ? put(files, asked.target, asked.value) : refuse('Expected { name, value }, { speed } or { axis, value }.');
}

/** Step one change back, only while the text still holds what it wrote: an edit made since (an
 *  agent's, or a hand's) is not Tune's to overwrite. */
export function undoTune(files: TuneFiles, { target, check, back }: TuneUndo): TuneResult {
  if (current(files, target) === check) return put(files, target, back);
  const what = target.kind === 'speed' ? 'The speed' : target.kind === 'place' ? 'The position' : target.kind === 'motion' ? 'The animation' : `--${target.name}`;
  return refuse(`${what} was changed since, so it was left as it is.`);
}
