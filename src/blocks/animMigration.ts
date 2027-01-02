import { locateAnimData, losslessAnimData, parseAnimData, serializeAnimData, type AnimData } from './animData';
import { STOP_AGAIN_GUARD_JS, writeOutData } from '../templates/shared/animRuntime';
import { upgradeSvgFitRuntime } from '../assets/svgFitUpgrade';
import { upgradeDebateEngine } from '../templates/scoreboards/debateEngineUpgrade';
import { upgradeMatchClock } from '../templates/shared/matchClockUpgrade';
import { upgradeFieldWriter } from '../model/fieldWriterUpgrade';
import { upgradeStageFit } from './stageFitUpgrade';

// Output composers opt into the raster-fit correction; save/import/equivalence do not.
export { preparePlacedTextOutput } from '../templates/shared/textFit';

export { hasLoopRuntime } from '../templates/shared/animRuntime';

/**
 * The raster stretch runtime's edge walk as a design imported before #924 carries it, and as it is
 * now. The old walk summed offsets past the canvas into the renderer's page, so on an OGraf
 * renderer that does not put its stage at the page origin the design stretched short, or too far
 * when it grows leftward (issue #925). The runtime is written into a design's own code at import,
 * so a saved design keeps the line until it is upgraded here.
 */
const OLD_STRETCH_EDGE_WALK = 'for (var el = box; el; el = el.offsetParent) x += el.offsetLeft;';
const STRETCH_EDGE_WALK = 'for (var el = box; el && el !== document.body; el = el.offsetParent) x += el.offsetLeft;';

/**
 * Home Ice's penalty button as the released score bug carries it (packs/home-ice): a penalty given in
 * play stood still until the next Start clock (#5375). NoaCG's own pages correct it from outside; this is
 * for SPX and CasparCG, where the graphic is alone. Only this exact function, with the reader it leans on.
 */
const OLD_PENALTY_PRESS = 'function penPress(i) {\n  var p = pens[i];\n  p.sent = trim(el(PENALTY[i]).textContent);\n  p.left = penSeconds(p.sent);\n  p.at = null;\n  paintBug();\n}';
const PENALTY_PRESS = "function penPress(i) {\n  var raw = el(PENALTY[i]).textContent;\n  if (raw.indexOf('@') < 0) { pens[i].sent = null; penRead(i, raw); }\n  paintBug();\n}";
const PENALTY_READER = '    p.at = matchClockAt !== null && p.left ? Date.now() : null;\n';
function upgradePenaltyPress(js: string): string {
  return js.includes(PENALTY_READER) ? js.split(OLD_PENALTY_PRESS).join(PENALTY_PRESS) : js;
}

/**
 * The infographic and competition scaffolds' `stop()` bodies as a design saved before #759 carries
 * them: a repeated Stop killed the running exit and froze the graphic on air. Only these exact
 * bodies are upgraded, so a stop() someone rewrote stays as written. The guard goes in front.
 */
const OLD_STOP_OPENING = 'function stop() {\n  if (activeTl) activeTl.kill();\n';
const STOP_UPGRADES = [
  '  activeTl = buildOutTimeline();\n}',
  "  gsap.killTweensOf('*');\n  activeTl = buildOutTimeline();\n  return activeTl;\n}",
].map((rest) => [OLD_STOP_OPENING + rest, `function stop() {\n  ${STOP_AGAIN_GUARD_JS}\n  if (activeTl) activeTl.kill();\n${rest}`]);

/**
 * The built-in vote boards' 20-second voting window as a board saved before #2333 carries it: a
 * `timer` arrow into `closed` beside the operator's Close voting, on the live vote arc (it has a
 * `called` state). It closed the vote on air while phones were still voting, so it is dropped.
 * Only the catalog's own 20 seconds is: a window someone retimed by hand stays as they drew it.
 *
 * It works on the stored literal rather than on `losslessAnimData`, because a compiled machine is
 * stored without the lifecycle arrows a read injects, so no saved board reads back losslessly. The
 * literal is rewritten only when the serializer reproduces it with nothing but that arrow gone.
 */
function dropVotingWindow(js: string): string {
  const at = locateAnimData(js);
  if (!at) return js;
  let stored: AnimData;
  try {
    stored = JSON.parse(js.slice(at.start, at.end)) as AnimData;
  } catch {
    return js;
  }
  // Off-shape data degrades rather than crashes (blocks/AGENTS.md): only a block the reader accepts
  // is walked, and every list is checked before it is read.
  if (!parseAnimData(js) || !Array.isArray(stored.machine?.groups)) return js;
  let dropped = false;
  for (const group of stored.machine.groups) {
    if (!Array.isArray(group?.states) || !Array.isArray(group.transitions)) continue;
    const voteArc =
      group.states.some((s) => s?.id === 'called') &&
      group.transitions.some((t) => t?.to === 'closed' && t.trigger === 'operator' && t.event === 'close');
    if (!voteArc) continue;
    const kept = group.transitions.filter((t) => !(t?.to === 'closed' && t.trigger === 'timer' && t.after === 20));
    if (kept.length === group.transitions.length) continue;
    group.transitions = kept;
    dropped = true;
  }
  if (!dropped) return js;
  let literal: string;
  try {
    literal = serializeAnimData(stored);
    if (!sameContent(JSON.parse(literal), stored)) return js;
  } catch {
    return js;
  }
  return js.slice(0, at.start) + literal + js.slice(at.end);
}

function sameContent(a: unknown, b: unknown): boolean {
  const ordered = (value: unknown): string => {
    if (Array.isArray(value)) return '[' + value.map(ordered).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.entries(value).sort(([x], [y]) => x.localeCompare(y)).map(([k, v]) => JSON.stringify(k) + ':' + ordered(v)).join(',') + '}';
    return JSON.stringify(value);
  };
  return ordered(a) === ordered(b);
}

/** Use the same known runtime for preview, save and export; preserve foreign source. */
export function prepareOutRuntime(js: string): string {
  js = js.split(OLD_STRETCH_EDGE_WALK).join(STRETCH_EDGE_WALK);
  js = upgradeSvgFitRuntime(js);
  js = upgradeDebateEngine(js);
  js = upgradeMatchClock(js);
  js = upgradePenaltyPress(js);
  js = upgradeFieldWriter(js);
  js = upgradeStageFit(js);
  for (const [old, upgraded] of STOP_UPGRADES) js = js.split(old).join(upgraded);
  js = dropVotingWindow(js);
  const data = losslessAnimData(js);
  if (!data) return js;
  // A one-step graphic gains an empty Out, except where its author drew the states: those stay as drawn.
  if (data.steps.length === 1 && !data.machine) data.steps.push({ name: 'Out', duration: 0, ease: 'none', layers: {} });
  return writeOutData(js, data) ?? js;
}
