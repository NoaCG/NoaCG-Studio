// What `noacg validate` tells an agent about an entrance that looks cheap: everything fades in at
// once, everything arrives as one block, or everything moves at one even speed. The runtime bench
// proves that a graphic comes in; nothing said how that looks.
//
// A HINT, NEVER A FINDING. It is no error and no warning, changes no verdict and no exit code, and
// only the agent reads it. It is read from the animation data alone and says nothing whenever that
// cannot tell: a builder or a call of the graphic's own moves it, an arrow's style plays instead,
// the data is broken (the studio's check reports that), or the graphic is a mark, a clock or a list
// with fewer than two lines of text to put in an order.
// Measured against the catalog: scripts/motion-hint-catalog.test.mjs.
//
// A graphic that is meant to be quiet says so in its stylesheet, where the next session reads it too.

import { MOVES, readData, type Key } from './preview/motion.js';

/** Closer than this and the eye sees one moment: about one picture at 25 a second. */
const SAME_MOMENT = 0.05;
/** A longer even move is a countdown bar, a roll or a drift: it should be even, and is no part of the entrance. */
const LONGEST_ENTRANCE = 1.5;
const QUIET = /\/\*(?:(?!\*\/)[\s\S])*(?<![\w-])motion\s*:\s*(?:quiet|still)\b/i;
const FADES = /^(opacity|autoAlpha)$/;
const EVEN = /^(none|linear|power0(\.\w+)?)$/;

interface Track { selector: string; prop: string; from: number; to: number; eases: string[] }

/** The part of a track in which its value changes, or null when it never does. */
function travel(selector: string, prop: string, keys: Key[], ease: string): Track | null {
  const first = keys.findIndex((key, i) => i + 1 < keys.length && keys[i + 1].value !== key.value);
  if (first < 0) return null;
  let last = keys.length - 1;
  while (keys[last - 1].value === keys[last].value) last -= 1;
  return { selector, prop, from: keys[first].time, to: keys[last].time, eases: keys.slice(first + 1, last + 1).map((key) => key.ease ?? ease) };
}

const isMove = (prop: string): boolean => MOVES.test(prop) || prop === 'clipPath';
/** One segment at one speed. Several keys can draw a curve of their own. */
const isEven = ({ eases }: Track): boolean => eases.length === 1 && EVEN.test(eases[0]);

/** What looks cheap about the entrance, as the end of "Motion: ", or null. */
function cheap(template: { js: string; type?: string; fields: Array<{ ftype: string }> }): string | null {
  // A stinger is one timed move that has to cover the picture.
  if (template.type === 'transition') return null;
  const data = readData(template.js);
  const step = data?.steps[0];
  if (!data || !step || step.dynamics?.length || step.calls?.length || step.spans) return null;
  if (data.machine?.groups?.[0]?.transitions?.some((t) => t.event === 'play' && t.style)) return null;
  // Stored times are divided by the speed on air.
  const seconds = (stored: number): number => stored / data.speed;
  const tracks = Object.entries(step.layers).flatMap(([selector, props]) => Object.entries(props).flatMap(([prop, keys]) => {
    if (step.loops?.[selector]?.[prop] || !Array.isArray(keys)) return [];
    const track = travel(selector, prop, keys, step.ease);
    return track && !(isMove(prop) && isEven(track) && seconds(track.to - track.from) > LONGEST_ENTRANCE) ? track : [];
  }));
  // Nothing changes, or it only cuts.
  if (tracks.every(({ from, to }) => from === to)) return null;
  const oneMoment = (times: number[]): boolean => seconds(Math.max(...times) - Math.min(...times)) < SAME_MOMENT;
  const moves = tracks.filter(({ prop }) => !FADES.test(prop));
  if (moves.length && moves.every((track) => isMove(track.prop) && isEven(track))) {
    return 'everything moves in at one even speed, which looks mechanical. Let what arrives slow down as it lands (power3.out, expo.out).';
  }
  // Two lines of text are the least that can come in one after the other.
  if (template.fields.filter(({ ftype }) => ftype === 'textfield').length < 2) return null;
  const parts = [...new Set(tracks.map(({ selector }) => selector))].map((selector) => tracks.filter((track) => track.selector === selector));
  if (!oneMoment(parts.map((own) => Math.min(...own.map(({ from }) => from)))) || !oneMoment(parts.map((own) => Math.max(...own.map(({ to }) => to))))) return null;
  return moves.length
    ? 'everything arrives as one block, at the same moment. Let the shape make room first and the words follow, the next part starting while the one before it still moves.'
    : 'everything only fades in, at the same moment. Give it one idea of how it arrives: the shape makes room first, then the words follow.';
}

/** One line for an agent, or null. */
export function motionHint(template: { js: string; css: string; type?: string; fields: Array<{ ftype: string }> }): string | null {
  let what: string | null = null;
  try {
    what = QUIET.test(template.css) ? null : cheap(template);
  } catch {
    // Data in a shape nobody wrote on purpose. The validator says what is wrong with it.
  }
  return what && `Motion:    a hint, not a fault: ${what} If it is meant to be this quiet, write "motion: quiet" in a comment of its stylesheet, and this is not said again.`;
}
