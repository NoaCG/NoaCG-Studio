// gate: factory
// needs: browser
// guards: src/control/liveControls.ts, src/control/liveCard.ts, src/export/controllerCards.ts, src/control/fieldTable.ts, src/control/cueFieldGroups.ts, public/packs/*.noacgpack.json, src/control/controlModel.ts, src/control/panelActions.ts, src/templates/**
//
// THE ONE-PRESS PICK RULE OVER EVERY CATALOG GRAPHIC, built for real (pinned live controls AC-3,
// AC-4): `variant.create()` parses its html with `DOMParser`, so the bundled modules run in one
// blank Chromium page (the catalog-line-gate.test.mjs pattern). The rule is derived from each
// declaration, so this pins which graphics gain a pick group and that every other family (the
// quiz show boards, the podium, the competition and audience boards, the clocks, the score
// boards) gains none. The rule's own edges are scripts/live-controls.test.mjs. It also pins which
// graphics' number steps a panel's ready keys leave out, because an event already presses them.
//
// THE LIVE CARD over the same graphics and every starter pack (#4685): each control and figure is on
// it exactly once, and which graphics get a row per team is pinned.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { writeFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { wizardBrowserScript } from './wizard-load.mjs';
import { withBundledPage } from './catalog-emit.mjs';
import { installDrivenPage } from './driven-clock.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (relative) => path.join(projectRoot, 'src', relative).replaceAll('\\', '/');

/** Run `probe` in a blank page that holds the bundled modules `lines` export. */
async function inPage(lines, probe, arg) {
  const dir = mkdtempSync(path.join(tmpdir(), 'live-controls-'));
  const entry = path.join(dir, 'entry.ts');
  writeFileSync(entry, lines.join('\n'));
  let script;
  try {
    script = await wizardBrowserScript(entry, 'NOACG_LIVE');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: script });
    return await page.evaluate(probe, arg);
  } finally {
    await browser.close();
  }
}

const SHARED = [
  `export { CATALOG } from '${src('templates/catalog.ts')}';`,
  `export { arrangeControls, eventButtons, continueEvents, fieldDescriptors } from '${src('control/controlModel.ts')}';`,
  `export { pickOptions, liveNumberFields } from '${src('control/liveControls.ts')}';`,
];

test('pick groups appear exactly on the boards whose declaration names a few-option pick off the default path', async () => {
  const { groups, checked, moved, covered, stepped } = await inPage([...SHARED, `export { graphicCapabilities } from '${src('control/panelActions.ts')}';`], () => {
    const { CATALOG, arrangeControls, eventButtons, continueEvents, fieldDescriptors, pickOptions, liveNumberFields, graphicCapabilities } = window.NOACG_LIVE;
    const groups = {};
    const moved = [];
    const covered = {};
    let stepped = 0;
    let checked = 0;
    for (const variants of Object.values(CATALOG)) {
      for (const v of variants) {
        const t = v.create({});
        const buttons = eventButtons(t.js);
        if (buttons.length === 0) continue;
        checked += 1;
        const path = continueEvents(t.js);
        const descriptors = fieldDescriptors(t.fields);
        const found = buttons.flatMap((b) => {
          const p = pickOptions(b, descriptors, path, buttons);
          return p ? [`${b.event}:${p.options.map((o) => o.value).join('')}`] : [];
        });
        if (found.length) groups[v.id] = found.join(' ');
        // AC-7: with the pick rule applied, every control keeps its event, label, section,
        // order and bucket; only a pick group's control gains `options`.
        const before = arrangeControls(buttons, undefined);
        const after = arrangeControls(buttons, undefined, (b) => pickOptions(b, descriptors, path, buttons));
        const strip = (a) => JSON.stringify(a, (k, val) => (k === 'options' ? undefined : val));
        if (strip(before) !== strip(after)) moved.push(v.id);
        const steps = graphicCapabilities({ graphic: v.id, live: 'c', cue: 'c', arranged: after, numbers: liveNumberFields(descriptors, buttons), legal: () => true, stepping: true, aired: null, held: true, foreign: { caps: [], refused: [] } }).filter((c) => c.kind === 'step');
        stepped += steps.length;
        const said = steps.filter((c) => c.covered).map((c) => `${c.id}:${c.covered.join()}`);
        if (said.length) covered[v.id] = said.join(' ');
      }
    }
    return { groups, checked, moved, covered, stepped };
  });
  assert.ok(checked > 50, `only ${checked} catalog graphics declare controls`);
  assert.deepEqual(moved, [], 'a graphic whose arrangement the pick rule moved');
  const expected = {};
  // The classic answer boards: Select answer becomes its letters; Correct answer rides `judge`.
  for (const id of ['qz01', 'qz02', 'qz03', 'qz04']) expected[id] = 'select:ABCD';
  for (const id of ['qz05', 'qz06', 'qz07', 'qz08']) expected[id] = 'select:AB';
  for (const id of ['qz09', 'qz10', 'qz11', 'qz12']) expected[id] = 'select:ABC';
  // The match-ups' side pick and highlight, and the verdict's call: the same rule, by declaration.
  for (const id of ['mu01', 'mu02', 'mu03', 'mu04']) expected[id] = 'select:AB';
  for (const id of ['h201', 'h202', 'h203', 'h204']) expected[id] = 'highlight:AB';
  for (const id of ['vd01', 'vd02', 'vd03', 'vd04']) expected[id] = 'judge:correctincorrect';
  assert.deepEqual(groups, expected);
  // Only the boards whose point presses move one figure: the football strip's and the scorebugs' goal
  // has no undo, so its -1 stays a step. Every other number, with or without actions beside it, keeps both steps.
  assert.ok(stepped > 50, `only ${stepped} number steps in the catalog`);
  const steps = {};
  for (const id of ['sb01', 'sb02', 'sb03', 'sb04']) steps[id] = 'step:f1:1 step:f3:1';
  // The scorebugs' Goal presses (#3196) move one figure the same way, with no undo.
  for (const id of ['sb05', 'sb06', 'sb07', 'sb08', 'sb23', 'sb24']) steps[id] = 'step:f1:1 step:f3:1';
  for (const id of ['sb26', 'sb27', 'sb28']) steps[id] = 'step:f1:1,-1 step:f3:1,-1';
  // A countdown's -1 min and +1 min move its length with the count, so a panel offers no second pair for it.
  for (const id of ['gt01', 'gt02', 'gt05', 'gt06', 'gt07', 'gt08', 'gt09']) steps[id] = 'step:f1:-1,1';
  for (const id of ['ss01', 'ss02', 'ss03', 'ss04']) steps[id] = 'step:f2:-1,1';
  assert.deepEqual(covered, steps);
});

test("a countdown's OGraf package offers +1 min with no length to fill in, and NoaCG still reads what it moves", async () => {
  const { action, button } = await inPage([...SHARED, `export { buildOgrafManifest } from '${src('export/targets/ograf.ts')}';`, `export { ografContract } from '${src('control/ografContract.ts')}';`], () => {
    const { CATALOG, buildOgrafManifest, ografContract } = window.NOACG_LIVE;
    const timer = Object.values(CATALOG).flat().find((v) => v.id === 'gt05').create({});
    const manifest = JSON.parse(JSON.stringify(buildOgrafManifest(timer)));
    return { action: manifest.customActions.find((a) => a.id === 'addMinute'), button: ografContract(manifest).buttons.find((b) => b.event === 'addMinute') };
  });
  assert.equal(action.schema, null, 'a host that fills a form in would send the sample length');
  assert.deepEqual(button.adjust, { f1: 1 });
});

test('the live card holds every control and figure once, and a row per team only where the declaration names the teams', async () => {
  const dir = path.join(projectRoot, 'public', 'packs');
  const packs = readdirSync(dir).filter((f) => f.endsWith('.noacgpack.json')).map((f) => [f.replace('.noacgpack.json', ''), readFileSync(path.join(dir, f), 'utf8')]);
  const { checked, wrong, teams } = await inPage(
    [...SHARED, `export { liveCardLayout } from '${src('control/liveCard.ts')}';`, `export { controllerCard } from '${src('export/controllerCards.ts')}';`, `export { parsePack } from '${src('packs/graphicsPack.ts')}';`],
    (packs) => {
      const { CATALOG, arrangeControls, eventButtons, continueEvents, fieldDescriptors, pickOptions, liveNumberFields, liveCardLayout, controllerCard, parsePack } = window.NOACG_LIVE;
      const wrong = [];
      const teams = {};
      let checked = 0;
      const check = (id, { js, fields }) => {
        const buttons = eventButtons(js);
        const descriptors = fieldDescriptors(fields);
        const numbers = liveNumberFields(descriptors, buttons);
        if (buttons.length + numbers.length === 0) return;
        checked += 1;
        const path = continueEvents(js);
        const arranged = arrangeControls(buttons, undefined, (b) => pickOptions(b, descriptors, path, buttons));
        const card = liveCardLayout(arranged, numbers, descriptors);
        const drawn = [...card.sections, ...card.teams.flatMap((t) => t.sections)].flatMap((s) => s.controls.map((c) => c.control));
        const figures = [...card.numbers, ...card.teams.flatMap((t) => t.numbers)].map((n) => n.field.key);
        const events = (controls) => controls.map((c) => c.button.event).sort().join();
        if (events(drawn) !== events(arranged.sections.flatMap(([, c]) => c)) || figures.sort().join() !== numbers.map((n) => n.key).sort().join()) wrong.push(id);
        // The exported controller's card, with the first button lifted and the last one hidden.
        const arrange = buttons.length > 1 ? { [buttons[0].event]: { pinned: true }, [buttons.at(-1).event]: { hidden: true } } : undefined;
        const baked = controllerCard({ name: id, buttons, fields: descriptors, arranged: arrangeControls(buttons, arrange, (b) => pickOptions(b, descriptors, path, buttons)) }, [], new Set(), []);
        const on = [...baked.lifted, ...baked.more, ...[...baked.sections, ...baked.teams.flatMap((t) => t.sections)].flatMap((x) => x.controls)].map((c) => c.event);
        const keys = [...baked.numbers, ...baked.teams.flatMap((t) => t.numbers)].map((n) => n.key);
        if (on.sort().join() !== buttons.map((b) => b.event).sort().join() || keys.sort().join() !== numbers.map((n) => n.key).sort().join()) wrong.push(`${id}, exported`);
        const say = (t) => `${t.nameField}: ${[...t.numbers.map((n) => n.field.key), ...t.sections.flatMap((s) => s.controls.map((c) => c.control.button.event))].join(' ')}`;
        if (card.teams.length) teams[id] = card.teams.map(say).join(' | ');
      };
      for (const variants of Object.values(CATALOG)) for (const v of variants) check(v.id, v.create({}));
      for (const [name, raw] of packs) for (const g of parsePack(raw).pack.graphics) if (!g.recipe) check(`${name}/${g.template.name}`, g.template);
      return { checked, wrong, teams };
    },
    packs,
  );
  assert.ok(checked > 200, `only ${checked} graphics with live controls`);
  assert.deepEqual(wrong, [], 'a control or figure missing from the card, or on it twice');
  const expected = {};
  const each = (ids, rows) => { for (const id of ids) expected[id] = rows; };
  each(['sb01', 'sb02', 'sb03', 'sb04', 'sb05', 'sb06', 'sb07', 'sb08', 'sb23', 'sb24'], 'f0: f1 goalA | f2: f3 goalB');
  each(['sb09', 'sb10', 'sb11', 'sb12', 'sb13', 'sb14', 'sb15', 'sb16', 'sb25', 'es01', 'es02', 'es03', 'es04', 'baseline-basketball/Baseline Game Card'], 'f0: f1 | f2: f3');
  each(['sb21', 'sb22'], 'f1: f2 | f3: f4 | f5: f6 | f7: f8');
  each(['sb26', 'sb27', 'sb28'], 'f0: f1 pointA undoA | f2: f3 pointB undoB');
  each(['ig07'], 'f0: f2 | f3: f5 | f6: f8');
  each(['home-ice/Score and clock', 'home-ice/Score and clock, counting up'], 'f0: f1 goal1 less1 pen1 end1 pen2 end2 | f2: f3 goal2 less2 pen3 end3 pen4 end4');
  each(['home-ground/Score and clock'], 'f0: f1 f6 goal1 less1 red1 notRed1 | f2: f3 f7 goal2 less2 red2 notRed2');
  each(['full-court/Score and clock'], 'f0: f1 f6 f8 one1 two1 three1 less1 foul1 time1 | f2: f3 f7 f9 one2 two2 three2 less2 foul2 time2');
  each(['baseline-basketball/Baseline Scorebug'], 'f0: f1 f11 f13 home1 home2 home3 homeUndo | f2: f3 f12 f14 away1 away2 away3 awayUndo');
  assert.deepEqual(teams, expected);
});

test('every minute press and a typed length count when an output that starts again gets them all in one frame (#5185)', async () => {
  const pack = JSON.parse(readFileSync(path.join(projectRoot, 'public/packs/election-night.noacgpack.json'), 'utf8')).graphics.find((g) => g.js.includes('function addClockTime('));
  const drawn = readFileSync(path.join(projectRoot, 'e2e/fixtures/svg-corpus/illustrator-question-timer-board.svg'), 'utf8');
  const specs = [['templates/catalog.ts', 'NOACG_CATALOG'], ['preview/composeDocument.ts', 'NOACG_COMPOSE'], ['assets/svgImport.ts', 'NOACG_SVG'], ['components/wizard/import/draft.ts', 'NOACG_DRAFT'], ['templates/importedDesign/svg.ts', 'NOACG_IMPORTED']].map(([rel, globalName]) => ({ entry: src(rel), globalName }));
  const seen = await withBundledPage(specs, async (page) => {
    await installDrivenPage(page);
    return page.evaluate(async ({ pack, drawn }) => {
      const out = [];
      const imported = window.NOACG_IMPORTED.IMPORTED_SVG.create({ designSvg: window.NOACG_DRAFT.svgDesignOptions(window.__importDraft(window.NOACG_SVG.importSvgMarkup(drawn))) });
      const all = Object.values(window.NOACG_CATALOG.CATALOG).flat();
      const designs = [['ss01', 'f2'], ['gt05', 'f1']].map(([id, field]) => [all.find((v) => v.id === id).create({}), field]);
      for (const [template, field] of [...designs, [{ fields: [], ...pack, html: `<head></head>${pack.html}` }, 'f3'], [imported, 'f1']]) {
        const w = await window.__mountDesign(template);
        const left = () => w.eval('clockSecondsLeft');
        w.update(JSON.stringify({ [field]: '5', ...(field === 'f3' ? { f2: '' } : {}) }));
        w.play();
        w.__advance(3000);
        const before = left();
        for (const [event, length] of [['addMinute', '6'], ['addMinute', '7'], ['removeMinute', '6'], ['addMinute', '7'], ['addMinute', '8']]) w.noacgDispatch(event, { [field]: length });
        w.update(JSON.stringify({ [field]: '9' })); // typed right behind them
        w.__advance(1000);
        out.push([Math.round((left() - before) / 60), w.document.getElementById(field).textContent]);
        // Presses without a length, as an outside controller sends them, keep their order too.
        const alone = [['removeMinute', 'addMinute', 'addMinute'], ['pause', 'addMinute', 'resume', 'addMinute'], ['pause', 'resume', 'addMinute', 'addMinute']].map((presses) => {
          const at = left();
          for (const event of presses) w.noacgDispatch(event);
          w.__advance(100);
          return Math.round((left() - at) / 60);
        });
        // Right behind the Take they count where the count starts with it (gt05), not before it starts.
        w.stop();
        w.__advance(3000);
        w.update(JSON.stringify({ [field]: '1' }));
        w.play();
        for (const event of ['addMinute', 'addMinute']) w.noacgDispatch(event);
        w.__advance(3000);
        const started = Math.ceil(left() / 60);
        // A shared length: the presses are bare, and the rows with the new lengths land behind them.
        const at = left();
        for (const event of ['addMinute', 'addMinute']) w.noacgDispatch(event);
        for (const length of ['2', '3']) w.update(JSON.stringify({ [field]: length }));
        w.__advance(100);
        const shared = Math.round((left() - at) / 60);
        // Only the imported countdown has a Reset: from 3 minutes, Start and one more.
        for (const event of template === imported ? ['reset', 'start', 'addMinute'] : []) w.noacgDispatch(event);
        w.__advance(100);
        out.push([...alone, started, shared, ...(template === imported ? [Math.ceil(left() / 60)] : [])]);
      }
      return out;
    }, { pack, drawn });
  });
  assert.deepEqual(seen, [[4, '9'], [1, 2, 2, 1, 2], [4, '9'], [1, 2, 2, 3, 2], [4, '9'], [1, 2, 2, 1, 2], [4, '9'], [1, 2, 2, 1, 2, 4]]);
});
