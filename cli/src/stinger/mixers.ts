// What each mixer takes as a stinger. Read in the makers' own manuals and data sheets on
// 2026-12-26; only OBS and CasparCG were tried. Where one maker gives two lengths for one model,
// the shorter one is here.

import { frameMs, type FrameRate } from './judge.js';

export type StingerFormat = 'mov' | 'png' | 'tga' | 'prores' | 'webm';

export interface Mixer {
  name: string;
  format: StingerFormat;
  /** Colours over black, for the formats where that is a choice. */
  premultiplied?: boolean;
  /** The most frames one clip holds, by picture height. */
  most?: Record<number, number>;
  /** Its clips share that memory, so each starts with this part of it. */
  shared?: number;
  /** It takes the sound as a file of its own (`file`), or not with the stinger at all (`none`). */
  sound?: 'file' | 'none';
  /** A stinger of ours was played in the program itself. */
  tried?: true;
  /** Why it plays no stinger, and what to do there. */
  refuse?: string;
  /** What the person does in the mixer. */
  setup?: (stinger: Setup) => string;
}

export interface Setup {
  frames: number;
  cut: number;
  clip: string;
  rate: FrameRate;
  /** What the mixer runs at, when it was said. */
  video: { height: number; interlaced: boolean } | null;
}

/** OBS 32.2.2 shows a movie three of its own frames after it starts counting to the cut, at every rate
 *  measured (23.98 to 59.94). Its other way to say the point, "Frame", cuts later the further into the
 *  movie the point is: it adds a quarter of a second to the length it takes the share of. */
const OBS_LATE_FRAMES = 3;

/** CasparCG counts to the cut in fields on an interlaced channel, so the number doubles there. */
function casparcg({ cut, clip, rate, video }: Setup): string {
  const perSecond = video?.interlaced ? { num: rate.num * 2, den: rate.den } : rate;
  const channel = video
    ? `a ${video.height}${video.interlaced ? 'i' : 'p'}${Math.round((perSecond.num / perSecond.den) * 100)} channel`
    : `a channel at ${rate.name} whole frames a second (for an interlaced one give --video, because the number differs)`;
  return `CasparCG, on ${channel}: put the file in its media folder. Load it as soon as you know the next clip, well before you need it (the cut shows if the file is still opening), then play: LOADBG 1-10 "NEXT CLIP" STING empty ${video?.interlaced ? cut * 2 : cut} "${clip}", then PLAY 1-10`;
}

const STILLS_ONLY = 'It holds still pictures only, no clip, so it has no stinger of its own.';
const atem = (name: string, most: Record<number, number>, shared?: number): Mixer => ({
  name,
  format: 'tga',
  premultiplied: true,
  most,
  ...(shared ? { shared } : {}),
  sound: 'file',
  setup: ({ frames, cut }) =>
    `ATEM Software Control: in Media, select every picture of the folder and drag them onto a clip, and the sound onto that clip's audio. Put the clip in a media player. In Transitions pick Sting with that player as source, tick Pre Multiplied Key, and set Clip Duration ${frames}, Trigger Point ${cut}, Mix Rate 1, Pre Roll 0.`,
});
const none = (name: string, refuse: string): Mixer => ({ name, format: 'tga', refuse });

export const MIXERS: Record<string, Mixer> = {
  obs: { name: 'OBS', format: 'mov', tried: true, setup: ({ cut, rate }) => `OBS, running at ${rate.name} frames a second: Scene Transitions, +, Stinger. Pick the file, Transition Point Type "Time", Transition Point ${frameMs(rate, cut + OBS_LATE_FRAMES)} ms. It is a little after the cut because OBS shows the movie that much late.` },
  casparcg: {
    name: 'CasparCG',
    format: 'mov',
    tried: true,
    // A plain PLAY counts to the cut before the file is open, so CasparCG 2.5.1 cuts some frames early.
    setup: casparcg,
  },
  vmix: {
    name: 'vMix',
    format: 'png',
    sound: 'none',
    setup: ({ frames, cut }) => `vMix: Add Input, Image Sequence, and pick the folder. Settings, Overlay, Stinger 1: Effect Cut, Duration ${frames} frames, Stinger Input that input, Stinger Cut Point ${cut} frames.`,
  },
  'atem-1me-ps4k': atem('ATEM 1 M/E Production Studio 4K', { 720: 1600, 1080: 720, 2160: 180 }, 2),
  'atem-2me-ps4k': atem('ATEM 2 M/E Production Studio 4K', { 720: 1600, 1080: 720, 2160: 180 }, 2),
  'atem-4me-bs4k': atem('ATEM 4 M/E Broadcast Studio 4K', { 720: 3200, 1080: 1440, 2160: 360 }, 2),
  'atem-tvs-pro-4k': atem('ATEM Television Studio Pro 4K', { 720: 1440, 1080: 360, 2160: 90 }, 2),
  'atem-tvs-4k8': atem('ATEM Television Studio 4K8', { 720: 720, 1080: 360, 2160: 90 }),
  'atem-tvs-hd8': atem('ATEM Television Studio HD8 and HD8 ISO', { 720: 400, 1080: 200 }),
  'atem-1me-constellation-hd': atem('ATEM 1 M/E Constellation HD', { 720: 400, 1080: 200 }),
  'atem-2me-constellation-hd': atem('ATEM 2 M/E Constellation HD', { 720: 800, 1080: 400 }),
  'atem-4me-constellation-hd': atem('ATEM 4 M/E Constellation HD', { 720: 1200, 1080: 600 }),
  'atem-1me-constellation-4k': atem('ATEM 1 M/E Constellation 4K', { 720: 1600, 1080: 800, 2160: 200 }),
  'atem-2me-constellation-4k': atem('ATEM 2 M/E Constellation 4K', { 720: 3200, 1080: 1600, 2160: 400 }),
  'atem-4me-constellation-4k': atem('ATEM 4 M/E Constellation 4K', { 720: 3200, 1080: 1600, 2160: 400 }),
  'atem-ps4k': none('ATEM Production Studio 4K', STILLS_ONLY),
  'atem-mini': none('ATEM Mini, Mini Pro, Mini Extreme and SDI', STILLS_ONLY),
  'atem-mini-extreme-iso-g2': none('ATEM Mini Extreme ISO G2', 'It plays clips, and has no stinger transition.'),
};
