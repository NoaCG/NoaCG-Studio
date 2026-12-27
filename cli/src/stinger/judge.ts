// Whether the drawn frames make a stinger, and where the cut goes (docs/NOACG_VIDEO_PLAN.md 2.2).

import type { FrameAlpha } from './alpha.js';

export interface FrameRate {
  /** As it is written: "50", "59.94". */
  name: string;
  /** Frames a second as a fraction: 60000/1001 for 59.94. */
  num: number;
  den: number;
}

const RATES: Record<string, [number, number]> = {
  '24': [24, 1], '25': [25, 1], '30': [30, 1], '50': [50, 1], '60': [60, 1],
  '23.98': [24000, 1001], '29.97': [30000, 1001], '59.94': [60000, 1001],
};
export const RATE_NAMES = Object.keys(RATES).sort((a, b) => Number(a) - Number(b));
/** How other programs write the same rates. */
const ALSO: Record<string, string> = { '23.976': '23.98', '24000/1001': '23.98', '30000/1001': '29.97', '60000/1001': '59.94' };

/** Never the nearest one: a file at 30 played as 29.97 is a file at the wrong rate. */
export function frameRate(written: string): FrameRate | null {
  const name = Object.hasOwn(ALSO, written) ? ALSO[written] : written;
  const rate = Object.hasOwn(RATES, name) ? RATES[name] : null;
  return rate && { name, num: rate[0], den: rate[1] };
}

/** What a mixer runs at, as its own settings write it: "1080i50" is 25 whole frames a second. */
export function videoFormat(name: string): { height: number; rate: FrameRate; interlaced: boolean } | null {
  const [, height, scan, number] = /^(720|1080|2160)([pi])([\d.]+)$/.exec(name) ?? [];
  if (!height || (scan === 'i' && height !== '1080')) return null;
  const rate = frameRate(scan === 'i' ? { 50: '25', 59.94: '29.97', 60: '30' }[number] ?? '' : number);
  return rate && { height: Number(height), rate, interlaced: scan === 'i' };
}

export const frameMs = (rate: FrameRate, frame: number): number => Math.round((frame * 1000 * rate.den) / rate.num);

/** Frames kept covered on each side of the cut: a switcher can be a frame early or late. */
const SAFE_FRAMES = 2;
/** The cut stands in the middle of the cover, or this far into a long one: more room gains nothing,
 *  and the next picture should be running before it is seen. */
const ROOM_MS = 240;
const LONGEST_MS = 3000;
/** A frame this solid at its weakest spot covers everything, only not enough. */
const SEE_THROUGH = 0.5;
/** Longer than this without a change reads as a stop. */
const STILL_MS = 200;

export interface Verdict {
  errors: string[];
  notes: string[];
  frames: number;
  /** The first and last frame of the longest unbroken cover. */
  cover: { start: number; end: number } | null;
  /** The frame the switcher changes the picture on, counted from 0. */
  cut: number | null;
}

/** `same[i]` says frame i is the very picture frame i-1 was. */
export function judge(frames: FrameAlpha[], same: boolean[], rate: FrameRate, ended: boolean): Verdict {
  const errors: string[] = [];
  const notes: string[] = [];
  const at = (frame: number) => `frame ${frame} (${frameMs(rate, frame)} ms)`;
  const covered = longest(frames.length, (i) => frames[i].covered);
  // The frame that comes nearest to hiding the picture, for saying what it lacks.
  const solid = (f: FrameAlpha) => (f.weakest >= SEE_THROUGH ? 1 + f.weakest : f.opaque);
  const best = frames.reduce((a, f, i) => (solid(f) > solid(frames[a]) ? i : a), 0);

  if (frames.every((f) => f.clear)) {
    return { errors: ['Nothing is drawn after the Take.'], notes, frames: frames.length, cover: null, cut: null };
  }
  if (!frames[0].clear) errors.push('The first frame already draws something, so the stinger would pop on. Start with everything outside the picture or invisible.');
  if (!covered) {
    const { hole, opaque, weakest } = frames[best];
    errors.push(hole
      ? `The picture is never fully covered: at ${at(best)} the live picture still shows through at x ${hole.x}-${hole.x + hole.width - 1}, y ${hole.y}-${hole.y + hole.height - 1}.`
      : weakest >= SEE_THROUGH
        ? `The cover is see-through: at ${at(best)} it is only ${Math.floor(weakest * 100)}% solid, so the cut shows behind it. Give what covers the picture a solid colour, with no opacity below 1.`
        : `The picture is never fully covered: the most is ${Math.floor(opaque * 1000) / 10}% at ${at(best)}. A stinger hides the whole picture, corners included.`);
  } else if (covered.end - covered.start < SAFE_FRAMES * 2) {
    errors.push(`The picture is fully covered for only ${covered.end - covered.start + 1} frames from ${at(covered.start)}. The cut needs ${SAFE_FRAMES * 2 + 1}.`);
  }
  if (!ended) errors.push(`It is still on screen ${(frameMs(rate, frames.length - 1) / 1000).toFixed(1)} s after the Take. A stinger clears by itself, with no Out.`);

  const length = frameMs(rate, frames.length);
  if (ended && length > LONGEST_MS) notes.push(`It runs ${(length / 1000).toFixed(1)} s. Two seconds is usual, three is the most a transition carries.`);
  if (covered) {
    const still = longest(frames.length, (i) => i > covered.start && i <= covered.end && same[i]);
    if (still && frameMs(rate, still.end - still.start + 1) > STILL_MS) {
      notes.push(`Nothing moves from ${at(still.start - 1)} to ${at(still.end)}, while the picture is covered. Let the design keep moving there.`);
    }
  }
  return { errors, notes, frames: frames.length, cover: covered, cut: errors.length || !covered ? null : covered.start + Math.min(Math.floor((covered.end - covered.start) / 2), Math.round((ROOM_MS * rate.num) / rate.den / 1000)) };
}

function longest(count: number, is: (i: number) => boolean): { start: number; end: number } | null {
  let best: { start: number; end: number } | null = null;
  for (let i = 0, start = 0; i < count; i++) {
    if (!is(i)) start = i + 1;
    else if (!best || i - start > best.end - best.start) best = { start, end: i };
  }
  return best;
}
