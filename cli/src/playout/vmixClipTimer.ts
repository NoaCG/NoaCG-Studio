// Time and level for the vMix players (./vmixPlayers.ts): a clip's trimmed part, its level as vMix's
// own functions take it, and the alpha of a fade. vMix has no in or out point, fade or Clear at the
// end for a Video List item, so the Bridge runs them itself against vMix's reported position.

import type { MediaPlayback } from './protocol.js';

/** One frame at 25 fps: how close a seek must land on the in point. */
export const VMIX_FRAME_MS = 40;
/** A fade's alpha moves every other frame: one function each, inside the per-port turn. */
export const VMIX_FADE_STEP_MS = 80;
/** The longest the Bridge goes without reading a timed clip's position. */
export const VMIX_WATCH_MS = 250;
/** The loudest gain `SetGain` takes, dB (vMix shortcut function reference: "Gain dB 0-24"). */
const VMIX_MAX_GAIN_DB = 24;
/** A level vMix's whole fader points and whole dB cannot reach this closely is refused. */
const LEVEL_TOLERANCE_DB = 0.5;

/** The clock the timed parts run on. Tests drive their own. */
export interface VmixClock {
  now(): number;
  wait(ms: number): Promise<void>;
}

export const vmixClock: VmixClock = {
  now: () => Date.now(),
  wait: ms => new Promise(resolve => {
    const timer = setTimeout(resolve, Math.max(0, ms));
    timer.unref?.();
  }),
};

/** The part of the file that plays, milliseconds: the out point clamped to the file's length, the
 *  shared rule of `playedSeconds`. Undefined when nothing of the file would play. */
export function clipSegment(trim: MediaPlayback['trim'], durationMs: number): { inMs: number; outMs: number } | undefined {
  const inMs = Math.round((trim?.in ?? 0) * 1000);
  const outMs = trim?.out === undefined ? durationMs : Math.min(durationMs, Math.round(trim.out * 1000));
  return inMs < outMs ? { inMs, outMs } : undefined;
}

/** vMix's input volume is a fader position 0-100 whose amplitude is (fader/100)^4 (vMix staff on the
 *  vMix forum, "API SetVolume scale"); `SetVolume` and `SetGain` take whole numbers. A gain at or
 *  below 1 is a fader position at 0 dB gain, above 1 the full fader with whole dB of gain. */
export function vmixLevel(gain = 1): { fader: number; gainDb: number } | undefined {
  if (!(gain >= 0) || !Number.isFinite(gain)) return;
  if (gain === 0) return { fader: 0, gainDb: 0 };
  const level = gain <= 1
    ? { fader: Math.round(100 * gain ** 0.25), gainDb: 0 }
    : { fader: 100, gainDb: Math.round(20 * Math.log10(gain)) };
  if (level.gainDb > VMIX_MAX_GAIN_DB || level.fader === 0) return;
  const reached = 20 * Math.log10((level.fader / 100) ** 4) + level.gainDb;
  return Math.abs(reached - 20 * Math.log10(gain)) <= LEVEL_TOLERANCE_DB ? level : undefined;
}

/** A fade of the player's alpha on the clock: from, to, when it began and how long it runs. */
export interface AlphaRamp {
  from: number;
  to: number;
  at: number;
  durationMs: number;
}

export function alphaAt(ramp: AlphaRamp, now: number): number {
  const progress = ramp.durationMs > 0 ? Math.min(1, Math.max(0, (now - ramp.at) / ramp.durationMs)) : 1;
  return Math.round(ramp.from + (ramp.to - ramp.from) * progress);
}
