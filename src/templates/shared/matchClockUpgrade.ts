// A graphic saved on an older match clock runs the current one (#4112).
//
// The clock is written into a graphic's own code when the graphic is made, so a clock fix used to
// reach only graphics made after it. `prepareOutRuntime` (blocks/animMigration.ts) runs this on every
// preview, monitor, /output, export and save, as it does for the debate engine
// (scoreboards/debateEngineUpgrade.ts). Only a clock that is EXACTLY a released older one is
// replaced, so one somebody edited by hand stays as they wrote it.
//
// A clock names its design's class prefix, so a released version is recognized by the hash of its
// text with the prefix taken out. When you change `matchClockJs`, move the CURRENT hashes into
// OLDER_CLOCK_HASHES and record the new ones (scripts/match-clock-upgrade.test.mjs prints them).

import { contentHash } from '../../model/contentHash';
import { matchClockJs } from './matchClock';

/** How every released clock begins and ends. The whole region is hashed, both included. */
const HEADER = "// ---- Match clock (playout, not motion";
const TAIL = 'initMatchClock();                // DOM already parsed (e.g. an inline preview build)\n}';
/** Only the clock that counts to a fixed instant says this (`target`). */
const TARGET = '// A FIXED INSTANT: its data-start is its whole truth';

/** The current clocks' hashes: the match clock's, and the fixed instant's. A test holds them. */
export const CURRENT_CLOCK_HASHES: readonly string[] = ['34e03be48e6cb', '18a7b71a9c71d'];

/** The released clocks a saved graphic may carry, oldest first. */
export const OLDER_CLOCK_HASHES: readonly string[] = [
  '320ab2fcd00b7', // c000e8ff8: counts repaints, so a throttled page falls behind.
  '1bf9ac648a925', // 41e9a0035, the same.
  '2bf94e56c5e79', // 3d0427652, the same.
  'e5150d2d7c4c2', // bc7cc1182: a score bump re-anchors a running clock to its typed time.
  'db4f5852f5403', // d6c690d4c, comments only.
  'a6cf7269894ea', // 9860ac8dd: each stop drops the part of a second already run (#4112).
  'c2ff9d695150a', // 4cee560f6, the fixed instant's: repaints up to a second late.
  'c5572c28fe6b3', // e456025dc: a Take leaves the buttons at the period's start (#4164).
  'e350157e83389', // e456025dc, the fixed instant's.
  '2702299c9b859', // #4179: a countdown that has run out still says it is running (#4175).
  '55a0d496a9293', // #4179, the fixed instant's.
  '9a1cd87c1de41', // #4214: a clock that counts up cannot say where it stops (#4737).
  'a439e4220a16b', // #4214, the fixed instant's.
  '5c234126d5f8b', // #4746: a time that arrives after the end, before the repaint, runs on (#4872).
  '49ef75ec81809', // #4746, the fixed instant's.
];

/** The prefix a clock region is written for and its hash with that taken out, or null. */
export function readMatchClock(region: string): { prefix: string; target: boolean; hash: string } | null {
  const prefix = /return document\.querySelector\('\.([\w-]+)-clock'\);/.exec(region)?.[1];
  if (!prefix) return null;
  const canonical = region.split(`${prefix}-`).join('<prefix>-').split(`'.${prefix}'`).join("'.<prefix>'");
  return { prefix, target: region.includes(TARGET), hash: contentHash(canonical) };
}

/** The graphic's code with a released older match clock replaced by the current one; else as it is. */
export function upgradeMatchClock(js: string): string {
  const first = js.indexOf(HEADER);
  if (first === -1 || js.indexOf(HEADER, first + 1) !== -1) return js;
  // A file that went through Windows keeps its line endings.
  const eol = js.charAt(js.indexOf('\n', first) - 1) === '\r' ? '\r\n' : '\n';
  const tail = TAIL.replace(/\n/g, eol);
  const at = js.indexOf(tail, first);
  if (at === -1) return js;
  const end = at + tail.length;
  const clock = readMatchClock(js.slice(first, end).replace(/\r\n/g, '\n'));
  if (!clock || !OLDER_CLOCK_HASHES.includes(clock.hash)) return js;
  return js.slice(0, first) + matchClockJs(clock.prefix, { target: clock.target }).replace(/\n/g, eol) + js.slice(end);
}
