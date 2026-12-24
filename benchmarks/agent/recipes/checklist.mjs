#!/usr/bin/env node
// A recipe's checklist, read from `noacg inspect` (docs/work-specs/agent-graphic-recipes/spec.md,
// D6 and AC-3). Free: no session, no judge.
//
//   node benchmarks/agent/recipes/checklist.mjs <runDir> --recipe timer
//
// For every cell a scripts/short-bench.mjs run holds (each brief with and without the recipe, one
// stage each), inspects the package the cell handed in (session/work/outputs/record.zip) and says
// which checklist items it shows. A cell that handed nothing in fails every item. Writes
// <runDir>/checklist.json and prints a table per stage.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCli } from '../../harness/lib/cli.mjs';

const word = (re) => (text) => re.test(text ?? '');
const pressed = (button, label, event) => word(label)(button.label) || word(event)(button.event);
const PERIOD = /\b(period|quarter|half|sets?|inning|leg|phase|stage)\b/i;

/** Each recipe's checklist: items over the inspection's inputs (descriptors) and buttons. Written
 *  before the recipe arm ran, and kept as written: a checklist changed to fit results proves nothing. */
export const CHECKLISTS = {
  timer: {
    // AC-3: an input for a target clock time, and start, pause and reset buttons.
    'target time input': ({ inputs }) => inputs.some((d) => d.kind !== 'number' && word(/\b(ends?|end time|until|target|finish(es)?|back at|clock time|time of day)\b/i)(d.label)),
    'start button': ({ buttons }) => buttons.some((b) => word(/\b(start|begin)\b/i)(b.label) || word(/^start/i)(b.event)),
    'pause button': ({ buttons }) => buttons.some((b) => word(/\bpause\b/i)(b.label) || word(/^pause/i)(b.event)),
    'reset button': ({ buttons }) => buttons.some((b) => word(/\b(reset|restart)\b/i)(b.label) || word(/^(reset|restart)/i)(b.event)),
  },
  // AC-4's rounds. What each asks for is what the operator of that kind needs and the prompt never says.
  scoreboard: {
    'two score numbers': ({ inputs }) => inputs.filter((d) => d.kind === 'number').length >= 2,
    'a scoring button per side': ({ buttons }) => buttons.filter((b) => pressed(b, /\+ ?\d|\b(goals?|points?|score)\b/i, /goal|point|score|plus|add/i)).length >= 2,
    'the period or set, live': ({ inputs, buttons }) => [...inputs, ...buttons].some((x) => word(PERIOD)(x.label)),
    'final button': ({ buttons }) => buttons.some((b) => pressed(b, /\b(final|full[- ]?time|end (the )?(game|match)|game over|match won)\b/i, /final|fulltime|endgame|endmatch/i)),
    'take one back button': ({ buttons }) => buttons.some((b) => pressed(b, /[-−–] ?\d|\b(undo|take (one )?back|correct)/i, /undo|minus|takeback|correct/i)),
  },
  poll: {
    'the options and their votes': ({ inputs }) => inputs.some((d) => d.kind === 'lines') || inputs.filter((d) => d.kind === 'number').length >= 2,
    'close voting button': ({ buttons }) => buttons.some((b) => pressed(b, /\b(close|end|stop|lock)\b/i, /close|endvot|stop|lock/i)),
    'show result button': ({ buttons }) => buttons.some((b) => pressed(b, /\b(results?|winner|leader|reveal|highlight)\b/i, /result|winner|leader|reveal|highlight/i)),
    'where the votes come from': ({ inputs }) => inputs.some((d) => d.kind !== 'lines' && word(/\b(votes?|total|source|asked|respon\w+|how to vote|footnote)\b/i)(d.label)),
    'reopen voting button': ({ buttons }) => buttons.some((b) => pressed(b, /\b(re-?open|open|resume)\b/i, /open|resume/i)),
  },
  winner: {
    'the winner as an input': ({ inputs }) => inputs.some((d) => d.kind === 'text' && word(/\b(winner|champion|name|film|title|act|team)\b/i)(d.label)),
    // "won" was added after the round: it is the recipe's own name for this input.
    'what was won': ({ inputs }) => inputs.some((d) => word(/\b(won|award|category|prize|event|competition|tournament|contest|show|kicker|heading|headline)\b/i)(d.label)),
    'the name kept back until a press': ({ buttons, steps }) => Boolean(steps?.stepped) || buttons.some((b) => pressed(b, /\b(reveal|show|announce)\b/i, /reveal|show|announce/i)),
    'a picture or logo, empty by default': ({ inputs }) => inputs.some((d) => d.kind === 'image' && !d.defaultValue),
    'hide the name again button': ({ buttons }) => buttons.some((b) => pressed(b, /\b(hide|back|reset|cover)\b/i, /hide|back|reset|cover/i)),
  },
  'question-qr': {
    // Corrected after the first arm: it asked for a picture alone, and the join card draws the code from its link.
    'the code, from a link or a picture': ({ inputs }) => inputs.some((d) => d.kind === 'image' || (d.kind === 'text' && word(/\b(link|url)\b/i)(d.label))),
    'the address in writing': ({ inputs }) => inputs.some((d) => d.kind === 'text' && word(/\b(address|link|url|web|site|where|go to|join at)\b/i)(d.label)),
    'small in the corner button': ({ buttons }) => buttons.some((b) => pressed(b, /\b(small|corner|compact|mini\w*|shrink)\b/i, /small|corner|compact|mini|shrink/i)),
    'questions closed button': ({ buttons }) => buttons.some((b) => pressed(b, /\bclosed?\b/i, /close/i)),
  },
};

/** One cell's verdict: every item, and whether all hold. */
export function scoreCell(checklist, inspection) {
  const surface = { inputs: inspection?.descriptors ?? [], buttons: inspection?.buttons ?? [], steps: inspection?.steps };
  const items = Object.fromEntries(Object.entries(checklist).map(([name, holds]) => [name, Boolean(inspection) && holds(surface)]));
  return { items, all: Object.values(items).every(Boolean), inputs: surface.inputs.map((d) => `${d.label} (${d.kind})`), buttons: surface.buttons.map((b) => b.label) };
}

async function main(argv) {
  const runDir = path.resolve(argv[0] ?? '');
  const recipe = argv[argv.indexOf('--recipe') + 1];
  const checklist = CHECKLISTS[recipe];
  if (!existsSync(path.join(runDir, 'cells')) || !checklist) {
    console.error(`usage: checklist.mjs <runDir> --recipe ${Object.keys(CHECKLISTS).join('|')}`);
    return 2;
  }
  const cli = makeCli({ url: process.env.NOACG_URL || 'https://noacg.studio' });
  const rows = [];
  for (const id of readdirSync(path.join(runDir, 'cells')).sort()) {
    const dir = path.join(runDir, 'cells', id);
    if (!existsSync(path.join(dir, 'cell.json'))) continue;
    const cell = JSON.parse(readFileSync(path.join(dir, 'cell.json'), 'utf8'));
    const zip = path.join(dir, 'session', 'work', 'outputs', 'record.zip');
    const inspected = existsSync(zip) ? await cli(['inspect', zip, '--json'], { cwd: dir }) : null;
    rows.push({ brief: cell.brief, stage: cell.arm, outcome: cell.outcome, ...scoreCell(checklist, inspected?.json?.inspection ?? null) });
  }
  const stages = [...new Set(rows.map((r) => r.stage))];
  const result = { recipe, items: Object.keys(checklist), stages: Object.fromEntries(stages.map((s) => [s, { passed: rows.filter((r) => r.stage === s && r.all).length, of: rows.filter((r) => r.stage === s).length }])), rows };
  writeFileSync(path.join(runDir, 'checklist.json'), `${JSON.stringify(result, null, 2)}\n`);
  for (const s of stages) {
    console.log(`\n${s}: ${result.stages[s].passed} of ${result.stages[s].of} show every item`);
    console.log(`| brief | outcome | ${result.items.join(' | ')} |`);
    console.log(`|---|---|${result.items.map(() => '---').join('|')}|`);
    for (const r of rows.filter((x) => x.stage === s)) console.log(`| ${r.brief} | ${r.outcome} | ${result.items.map((i) => (r.items[i] ? 'yes' : 'no')).join(' | ')} |`);
  }
  console.log(`\n${path.join(runDir, 'checklist.json')}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
