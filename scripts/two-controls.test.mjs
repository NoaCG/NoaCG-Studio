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
async function check({ id, pack, name, box, add, edits = [], options = { budgetMs: 60_000 } }) {
  const given = pack && JSON.parse(readFileSync(root(`public/packs/${pack}.noacgpack.json`), 'utf8')).graphics.find((g) => g.name === name);
  return page.evaluate(async ({ id, given, box, add, edits, options }) => {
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
    if (box) Object.assign(template.fields.find((f) => f.field === 'f0'), box);
    if (add) template.js += `\n;(function () { var plain = update; var el = function () { return document.getElementById('f0'); };\n${add}\n})();`;
    return window.NOACG_CONTROLS.twoControlFindings(template, options);
  }, { id, given, box, add, edits, options });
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

/** A graphic of its own kind: a Live bug whose Status box holds `value`, and whose Replay button does `press`. */
const own = (value, press, ftype = 'number') => check({ id: 'bug09', box: { value, ftype }, add: press });
const COUNTS = "bugStatusReplay = function () { el().textContent = String(+el().textContent + 1); };";
const DRAWN = (start, digit) => `var v = ${start}; var p = function () { el().innerHTML = String(v).split('').map(function (c) { return ${digit}; }).join(''); };
  update = function (d) { plain(d); var o = JSON.parse(d); if (o.f0 !== undefined) v = +o.f0; p(); }; bugStatusReplay = function () { v++; p(); };`;

/** The Status box's number in a second element, without an id, that the page draws as `text`. */
const BESIDE = (tag, made, press, text = 'String(v)') => `var s, v = 5, t = 59; var p = function () { s.textContent = ${text}; };
  update = function (d) { plain(d); if (!s) { s = document.createElement('${tag}'); el().parentElement.appendChild(s); ${made}; } var o = JSON.parse(d); if (o.f0 !== undefined) v = +o.f0; p(); };
  bugStatusReplay = function () { ${press} };`;

test('a button with a count of its own is found however the graphic draws it', async () => {
  const cases = {
    plain: own('5', COUNTS),
    'an element put in before it': own('5', COUNTS.replace('};', "document.body.insertBefore(document.createElement('div'), document.body.firstChild); };")),
    'from one digit to two': own('9', DRAWN(9, "'<span>' + c + '</span>'")),
    'a score written like a time': own('24:21', "bugStatusReplay = function () { var m = el().textContent.split(':'); el().textContent = m[0] + ':' + (+m[1] + 1); };", 'textfield'),
    'a box of several lines': own('5', COUNTS, 'textarea'),
    'a class the press adds': own('5', BESIDE('p', "s.className = 'score'", "v++; p(); s.className = 'score pop';")),
    'a tag of its kind put in before it': own('5', BESIDE('b', '', "v++; p(); s.parentElement.insertBefore(document.createElement('b'), s).textContent = 'GOAL';")),
    'a score beside a running clock': own('5', BESIDE('p', "setInterval(function () { t--; p(); }, 1000)", 'v++; p();', "v + ' - 1  4:' + t")),
    'a period beside a running clock': own('5', BESIDE('p', "setInterval(function () { t--; p(); }, 1000)", 'v++; p();', "'Q' + v + ' 4:' + t")),
    'a box of seconds that run from the Take': own('90', "var t; var plainPlay = play; play = function () { plainPlay(); clearInterval(t); t = setInterval(function () { el().textContent = String(el().textContent - 1); }, 1000); }; bugStatusReplay = function () { el().textContent = String(+el().textContent + 30); };"),
    'something the press puts beside it': own('15', "if (el().parentElement.className !== 'wrap') { var w = document.createElement('div'); w.className = 'wrap'; var f = el(); f.parentElement.insertBefore(w, f); w.appendChild(f); }\n" + COUNTS.replace('};', "el().parentElement.appendChild(document.createElement('i')).textContent = '+1'; };")),
    'a figure with a space in it': own('500', "bugStatusReplay = function () { el().textContent = '1 500'; };"),
    'code that waits in a loop': own('5', COUNTS.replace('{ ', '{ var t = Date.now(); while (Date.now() - t < 5) {} ')),
  };
  for (const [name, checked] of Object.entries(cases)) assert.match((await checked).warnings[0]?.message ?? '', /"Replay".* and the box "Status" change the same text/, name);
});

test('a clock that runs in any writing is no finding', async () => {
  const run = (step) => `var t; bugStatusReplay = function () { clearInterval(t); t = setInterval(function () { ${step} }, 1000); };`;
  assert.deepEqual(await own('24', run('el().textContent = String(Math.max(0, el().textContent - 1));')), QUIET, 'seconds alone');
  const step = String.raw`var m = /(\d+):(\d\d)/.exec(el().textContent); if (!m) return; var s = m[1] * 60 + +m[2] - 1; el().textContent = 'Back in ' + Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2);`;
  assert.deepEqual(await own('Back in 4:59', run(step), 'textfield'), QUIET, 'words before the time');
});

test('the minutes of a clock drawn in parts give a note, never a finding', async () => {
  for (const drawn of ["'<i>' + ('0' + Math.floor(s / 60)).slice(-2) + '</i>:<b>' + ('0' + s % 60).slice(-2) + '</b>'", "Math.floor(s / 60) + ' min ' + ('0' + s % 60).slice(-2) + ' s'"]) {
    const { warnings, notChecked } = await own('5', `var s = 300, t; var p = function () { el().innerHTML = ${drawn}; };
      update = function (d) { plain(d); var o = JSON.parse(d); if (o.f0 !== undefined) s = o.f0 * 60; p(); };
      bugStatusReplay = function () { clearInterval(t); t = setInterval(function () { s--; p(); }, 1000); };`);
    // Standby, which writes its word over the clock here, is a finding of its own.
    assert.ok(!warnings.some((w) => w.message.includes('"Replay"')), drawn);
    assert.match(notChecked, /"Replay" change a clock that is drawn in parts/, drawn);
  }
});

test('what was not checked is said', async () => {
  assert.match((await check({ id: 'ss01', options: { budgetMs: 0 } })).notChecked, /did not finish in/);
  assert.match((await check({ id: 'ss01', edits: [['$(?![\\s\\S])', '\nplay = function () {};']] })).notChecked, /no box changed a text/);
  const strip = `'<span style="display:inline-block;height:1em;overflow:hidden"><b style="display:block;transform:translateY(-' + c + 'em)">0<br>1<br>2<br>3</b></span>'`;
  assert.match((await own('12', DRAWN(12, strip))).notChecked, /no box changed a text/, 'digits that roll on a strip');
});
