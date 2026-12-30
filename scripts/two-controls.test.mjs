// gate: factory
// needs: browser
// guards: src/bridge/twoControls.ts, src/preview/drivenClock.ts, src/control/airState.ts, src/templates/cornerBug/**, public/packs/home-ice.noacgpack.json, public/packs/election-night.noacgpack.json
//
// TWO CONTROLS FOR ONE THING (src/bridge/twoControls.ts): a button and a box that change the same
// text and do not agree. The faults are the real ones, put back into today's graphics: a countdown
// whose minute buttons left the minutes box alone (#5185), and a Live bug whose Live button had a
// word of its own. The quiet ones are what the first version called a fault and is none. That no
// library design has such a pair is e2e/catalog/catalog-bench.spec.ts.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const SPECS = [
  { entry: root('src/templates/catalog.ts'), globalName: 'NOACG_CATALOG' },
  { entry: root('src/bridge/twoControls.ts'), globalName: 'NOACG_CONTROLS' },
];

let page;
let done;
before(() => new Promise((ready, failed) => {
  withBundledPage(SPECS, async (opened) => {
    page = opened;
    await page.setViewportSize({ width: 1920, height: 1080 });
    ready();
    await new Promise((resolve) => { done = resolve; });
  }).catch(failed);
}));
after(() => done?.());

/** A library design, or a set's graphic, its code changed by `edits` ([from, to] pairs that must match). */
async function check({ id, pack, name, edits = [], options = { budgetMs: 60_000 } }) {
  const given = pack && JSON.parse(readFileSync(root(`public/packs/${pack}.noacgpack.json`), 'utf8')).graphics.find((g) => g.name === name);
  return page.evaluate(async ({ id, given, edits, options }) => {
    const template = given ? { assets: [], settings: {}, layers: [], ...given } : window.NOACG_CATALOG.variantById(id).create({});
    if (given && !template.fields) {
      const definition = /SPXGCTemplateDefinition\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/.exec(template.html)[1];
      template.fields = JSON.parse(definition).DataFields;
    }
    for (const [from, to] of edits) {
      const next = template.js.replace(new RegExp(from, 'g'), to);
      if (next === template.js) throw new Error(`nothing in ${id ?? given.name} matches ${from}`);
      template.js = next;
    }
    return window.NOACG_CONTROLS.twoControlFindings(template, options);
  }, { id, given, edits, options });
}

const QUIET = { warnings: [], notChecked: null };
/** The minute buttons as they were: the graphic counts the minute, and the box is not told. */
const BOX_NOT_TOLD = [',\\s*"adjust": \\{\\s*"f\\d+": -?1\\s*\\}(?:,\\s*"min": \\{[^}]*\\})?', ''];

test('a minute button that leaves the minutes box alone is found, and the repaired one is quiet', async () => {
  assert.deepEqual(await check({ id: 'ss01' }), QUIET);
  const { warnings } = await check({ id: 'ss01', edits: [BOX_NOT_TOLD] });
  assert.equal(warnings.length, 1, 'one finding a box');
  assert.equal(warnings[0].rule, 'controls-disagree');
  assert.match(warnings[0].message, /^"−1 min", "\+1 min" and the box "Countdown \(minutes\)" change the same text, but they do not agree\. After "−1 min" the graphic shows "3:\d\d", but the box says "5", which shows "4:\d\d"\./);
});

test('a button that brings back another text than the one typed is found', async () => {
  assert.deepEqual(await check({ id: 'bug09' }), QUIET);
  const { warnings } = await check({ id: 'bug09', edits: [[': bugStatusTyped;', ": 'LIVE';"]] });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].message, /After LIVEQ typed in "Status", then "Replay", then "Live" the graphic shows "LIVE", but the box says "LIVEQ"/);
});

test('a box of one state, a clock the page fills and rolling digits are no findings', async () => {
  assert.deepEqual(await check({ id: 'es01' }), QUIET, 'the word before a match');
  assert.deepEqual(await check({ id: 'dc01' }), QUIET, 'a debate board');
  assert.deepEqual(await check({ pack: 'home-ice', name: 'Score and clock' }), QUIET, 'a clock drawn digit by digit');
});

test('a graphic with "<head" in its code is played like any other', async () => {
  assert.deepEqual(await check({ pack: 'election-night', name: 'Countdown' }), QUIET);
  const { warnings } = await check({ pack: 'election-night', name: 'Countdown', edits: [BOX_NOT_TOLD] });
  assert.equal(warnings.length, 1);
});

test('a text picked at random says nothing about its box', async () => {
  const random = "$&\nvar plainUpdate = update; update = function (data) { plainUpdate(data); document.getElementById('f0').textContent = 'Guest ' + Math.random(); };\nvar plainDispatch = noacgDispatch; noacgDispatch = function (event, payload) { plainDispatch(event, payload); document.getElementById('f0').textContent = 'Guest ' + Math.random(); };";
  const { warnings } = await check({ id: 'ss01', edits: [['$(?![\\s\\S])', random]] });
  assert.deepEqual(warnings, []);
});

test('what was not checked is said', async () => {
  assert.match((await check({ id: 'ss01', options: { budgetMs: 0 } })).notChecked, /too many buttons and boxes/);
  assert.match((await check({ id: 'ss01', edits: [['$(?![\\s\\S])', '\nplay = function () {};']] })).notChecked, /its first Take showed no text/);
});
