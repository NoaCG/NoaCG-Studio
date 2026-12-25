// A debate board saved on an older engine runs the current one (issue #2182).
//
// The engine is written into a board's own code when the board is made, so an engine fix used to
// reach only boards made after it. `prepareOutRuntime` (blocks/animMigration.ts) runs this on every
// preview, PROGRAM monitor, /output, export and save, so a saved board gets the current engine
// wherever it runs, and its record gets the new text the next time someone saves it. Nothing else of
// the board changes: only an engine region that is EXACTLY a released older engine is replaced, so
// an engine someone edited by hand stays as they wrote it.
//
// An engine embeds the ids of the clocks it drives (`debateFloorRuntimeJs(parts)`), so a released
// version is recognized by the hash of its text with those ids taken out. When you change
// `debateFloorRuntimeJs`, move CURRENT_ENGINE_HASH into OLDER_ENGINE_HASHES and record the new one
// (scripts/debate-engine-upgrade.test.mjs prints it), so the fix reaches saved boards too.

import { contentHash } from '../../model/contentHash';
import { debateFloorRuntimeJs, type DebateFloorParts } from './debateFloor';

/** How every released engine's header line begins. The whole region is hashed, header too. */
const HEADER = "// ---- The debate floor's two clocks (playout, not motion";
const TAIL = '} else {\n  paintIdleDebateClocks();\n}\n';

/** The current engine's hash, with its ids taken out. A test holds it to the generator. */
export const CURRENT_ENGINE_HASH = '089473c22bff5';

/**
 * The released engines a saved board may carry, oldest first. Only engines from the one that put
 * the clocks on the wire onward: a board saved before it has no `data-speaking` markup, so today's
 * engine is no drop-in there and it stays as it is.
 */
export const OLDER_ENGINE_HASHES: readonly string[] = [
  '0389e58800857', // 63fb2db26: a Take on air re-arms the floor while a clock counts (#2175).
  'e9af6a8a4e369', // ca961207d: a Snap loses the floor, and a Switch off air starts a clock.
  '916a51a91504e', // 1edc1101a: a Snap to Armed leaves a clock counting.
  '627f726223bb1', // 5887fbe80: a board with a hand-written animation region throws at load.
  '6b26d70ffa180', // a1dfef99e, 424f67086: a Switch's late call restarts the overtaken side (#2731).
  '6ac197d8110f1', // f88dc8646: the wire's floor marker outlives the floor.
  '03500b16c83f3', // b2aad9a5a: a penalty is docked twice on /output and PROGRAM (#2914).
  '5e7c0a228531f', // a480de42a: a penalty the wire docked can mark the side now speaking.
  '93628940483ff', // eb2903e52: an instant update takes a penalty again off the wire (#4354).
];

const ID = "([^'\\\\\\n]*)";
const LINES = {
  clocks: new RegExp(`^function debateClockEl\\(side\\) \\{ return document\\.getElementById\\(side === 'a' \\? '${ID}' : '${ID}'\\); \\}$`, 'gm'),
  allowance: new RegExp(`^function debateAllowance\\(\\) \\{\\n  var el = document\\.getElementById\\('${ID}'\\);$`, 'gm'),
  penalty: new RegExp(`^function debatePenaltySeconds\\(\\) \\{\\n  var el = document\\.getElementById\\('${ID}'\\);$`, 'gm'),
  badge: new RegExp(`^  var badge = (?:document\\.querySelector\\('${ID}'\\)|null);$`, 'gm'),
  sideA: new RegExp(`^  if \\(key === '${ID}'\\) return 'a';$`, 'gm'),
  sideB: new RegExp(`^  if \\(key === '${ID}'\\) return 'b';$`, 'gm'),
};

/** The one match of a line, or null when it is missing or there twice. An exec loop, not
 *  matchAll: this reaches /output, and CasparCG 2.3's Chromium 71 has no matchAll. */
function only(text: string, re: RegExp): RegExpExecArray | null {
  re.lastIndex = 0;
  const first = re.exec(text);
  const again = first ? re.exec(text) : null;
  re.lastIndex = 0;
  return first && !again ? first : null;
}

/**
 * The parts an engine region drives and its hash with them taken out, or null when the region is
 * not shaped like an engine. Each id the engine names twice has to agree with itself, or an edit to
 * one of the two would hide behind the hash.
 */
export function readDebateEngine(region: string): { parts: DebateFloorParts; hash: string } | null {
  const clocks = only(region, LINES.clocks);
  const allowance = only(region, LINES.allowance);
  const penalty = only(region, LINES.penalty);
  const badge = only(region, LINES.badge);
  const sideA = only(region, LINES.sideA);
  const sideB = only(region, LINES.sideB);
  if (!clocks || !allowance || !penalty || !badge || !sideA || !sideB) return null;
  if (sideA[1] !== clocks[1] || sideB[1] !== clocks[2]) return null;
  // The generator writes `null` for no badge, so a query for an empty selector is a hand edit.
  if (badge[1] === '') return null;
  const parts: DebateFloorParts = { clockA: clocks[1], clockB: clocks[2], allowance: allowance[1], penalty: penalty[1], penaltyBadge: badge[1] ?? '' };
  let canonical = region;
  for (const [name, re] of Object.entries(LINES)) canonical = canonical.replace(re, `<${name}>`);
  return { parts, hash: contentHash(canonical) };
}

/** The board's code with a released older debate engine replaced by the current one; else as it is. */
export function upgradeDebateEngine(js: string): string {
  const first = js.indexOf(HEADER);
  if (first === -1 || js.indexOf(HEADER, first + 1) !== -1) return js;
  // A file that went through Windows keeps its line endings: read the region as LF, write it back
  // in its own.
  const eol = js.charAt(js.indexOf('\n', first) - 1) === '\r' ? '\r\n' : '\n';
  const tail = js.indexOf(TAIL.replace(/\n/g, eol), first);
  if (tail === -1) return js;
  const end = tail + TAIL.replace(/\n/g, eol).length;
  const region = js.slice(first, end);
  const engine = readDebateEngine(eol === '\n' ? region : region.replace(/\r\n/g, '\n'));
  if (!engine || !OLDER_ENGINE_HASHES.includes(engine.hash)) return js;
  return js.slice(0, first) + debateFloorRuntimeJs(engine.parts).replace(/\n/g, eol) + js.slice(end);
}
