// guards: src/control/localReceiver.ts, src/templates/competition/results/shared.ts, src/templates/importedDesign/behaviourRuntime.ts
// needs: browser
//
// A BROWSER SOURCE RELOADED ON THE LOCAL RELAY LIGHTS WHOM IT LIT (#5172). It rebuilds itself from the
// relay's log. The replay started from the newest list, so the press for number 1 lit whoever is first
// now, not whoever was first then. Here one source stays up while the rows come, and beside it one
// reloads from its own note and one starts from the whole log: all three show the same picture.
// The same for an imported score board that lights the figure that rose last (#5175): one saved before
// its buttons said who scored, or one whose buttons were changed.
//
//   node --test scripts/relay-lit-row.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';
import { installDrivenPage } from './driven-clock.mjs';

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const SPECS = [
  ['control/localReceiver.ts', 'NOACG_RELAY'],
  ['export/selfContained.ts', 'NOACG_FILE'],
  ['templates/catalog.ts', 'NOACG_CATALOG'],
  ['assets/svgImport.ts', 'NOACG_SVG'],
  ['components/wizard/import/draft.ts', 'NOACG_DRAFT'],
  ['templates/importedDesign/svg.ts', 'NOACG_IMPORTED'],
].map(([rel, globalName]) => ({ entry: root(`src/${rel}`), globalName }));

/** The boards: their press, the field that names a row, and what follows a name on a line. */
const TOWER = { id: 'tt01', event: 'focus', field: 'f3', cell: ' | +1.0' };
const TABLE = { id: 'st01', event: 'highlight', field: 'f4', cell: ' | 3' };
const LINE_UP = { id: 'rs01', event: 'spotlight', field: 'f3', cell: ' | ONE' };

/** The commands of a case, for one board. */
const words = (b) => {
  const f2 = (names) => names.split(' ').map((name) => name + b.cell).join('\n');
  return {
    list: (names, more) => ({ t: 'update', data: { ...(names === null ? {} : { f2: f2(names) }), ...more } }),
    number: (text) => ({ t: 'update', data: { [b.field]: text } }),
    press: (text) => ({ t: 'event', event: b.event, ...(text === undefined ? {} : { payload: { [b.field]: text } }) }),
    event: (event) => ({ t: 'event', event }),
    play: { t: 'play' },
    stop: { t: 'stop' },
  };
};
const start = (w, number = '1') => [w.list('VER NOR LEC'), w.number(number), w.play, w.press()];

/** What it is called, its rows, and whom every source must light (null for nobody). */
const CASES = [
  ...[TOWER, TABLE, LINE_UP].map((b) => [`${b.id}: an overtake`, b, (w) => [...start(w), w.list('NOR VER LEC')], 'VER']),
  ['two overtakes', TOWER, (w) => [...start(w), w.list('NOR VER LEC'), w.list('NOR LEC VER')], 'VER'],
  ['another number pressed after the first overtake', TOWER, (w) => [...start(w), w.list('NOR VER LEC'), w.press('1'), w.list('LEC VER NOR')], 'NOR'],
  ['the light taken off', TOWER, (w) => [...start(w), w.list('NOR VER LEC'), w.event('clear')], null],
  ['the final after a light', TOWER, (w) => [...start(w), w.list('NOR VER LEC'), w.event('final')], undefined],
  ['the number changed by an update, then an overtake', TOWER, (w) => [...start(w), w.number('2'), w.list('NOR VER LEC')], 'NOR'],
  ['the lit name corrected, then an overtake', TOWER, (w) => [...start(w), w.list('MAX NOR LEC'), w.list('NOR MAX LEC')], 'MAX'],
  ['the lit one left', TOWER, (w) => [...start(w), w.list('NOR LEC'), w.list('LEC NOR HAM')], null],
  ['off and on again', TOWER, (w) => [...start(w), w.list('NOR VER LEC'), w.stop, w.play, w.press(), w.list('LEC NOR VER')], 'NOR'],
  ['a name', TOWER, (w) => [...start(w, 'nor'), w.list('NOR VER LEC')], 'NOR'],
  ['one field only after the Play', TOWER, (w) => [w.list(null, { f1: 'BEFORE' }), ...start(w), w.list('NOR VER LEC'), w.list(null, { f0: 'LAP 25' })], 'VER'],
  ['a value it cannot take at the Play, corrected after it', TOWER, (w) => [w.list(null, { f0: 'THROWS' }), ...start(w), w.list('NOR VER LEC'), w.list(null, { f0: 'LAP 25' })], 'VER'],
  ['a value it cannot take, sent after the press', TOWER, (w) => [...start(w), w.list(null, { f0: 'THROWS' }), w.list('NOR VER LEC'), w.list(null, { f0: 'LAP 25' })], 'VER'],
  ['a note from before the values at the Play were kept', TOWER, (w) => [...start(w), w.list('NOR VER LEC')], 'VER', { note: 'old', reloads: 'NOR' }],
  ['rows without a time', TOWER, (w) => [...start(w), w.list('NOR VER LEC')], 'VER', { untimed: true, reloads: 'NOR' }],
];

/** Artwork with four teams, and a flash to light for each. */
const FOUR = readFileSync(root('e2e/fixtures/jev-svg/dev/scoreboard-3.svg'), 'utf8').replace('</svg>', `${[85, 160, 235, 310]
  .map((y, i) => `<g id="object${20 + i}" style="display:none"><rect x="45" y="${y}" width="850" height="60" fill="#e0a020"/></g>\n`).join('')}</svg>`);
/** The score board, and what is changed in its code. The figures are f3, f5, f7 and f9. */
const board = (id) => ({ id });
const NOW = board('as it is made now');
const BARE = board('no button adds to a figure');
const OLD = board('saved before the buttons said who scored');
const HOLED = board('a table with a hole');
const METER = board('no number among its kinds');
const score = (team, figure) => ({ t: 'event', event: `score${team}`, payload: { [`f${team * 2 + 1}`]: String(figure) } });
const figures = (...n) => ({ t: 'update', data: Object.fromEntries(n.map((v, i) => [`f${i * 2 + 3}`, String(v)])) });
const PLAY = { t: 'play' };
const noFlash = { t: 'event', event: 'clearFlag' };
const zero = [figures(0, 0, 0, 0), PLAY];
/** Their first values on a reload: those at the Play, or the newest (`newest`), as before. */
const SCORES = [
  ['team 1, then team 2', BARE, () => [...zero, score(1, 1), score(2, 1)], '2'],
  ['team 2, then team 1', BARE, () => [...zero, score(2, 1), score(1, 1)], '1'],
  ['a board saved earlier', OLD, () => [...zero, score(2, 1), score(1, 1)], '1'],
  ['two points in one read', BARE, () => [...zero, [score(2, 1), score(1, 1)]], undefined],
  ['two points close together', BARE, () => [...zero, score(2, 1), score(1, 1)], '1', { quick: true }],
  ['two figures typed up, one after the other', BARE, () => [...zero, score(2, 1), figures(0, 1, 4, 0), figures(6, 1, 4, 0)], '1'],
  ['a figure typed up before a point', BARE, () => [...zero, score(2, 1), figures(0, 1, 0, 4), score(1, 1)], '1'],
  ['a figure typed up after a point', BARE, () => [...zero, score(2, 1), figures(0, 1, 4, 0)], '3'],
  ['a figure corrected down after a point', BARE, () => [...zero, score(2, 1), score(1, 1), figures(0, 1, 0, 0)], '1'],
  ['the flash cleared', BARE, () => [...zero, score(2, 1), score(1, 1), noFlash], null],
  ['figures above the artwork\'s own at the Play', BARE, () => [figures(20, 30, 40, 50), PLAY, score(3, 41)], '3'],
  ['a board made now', NOW, () => [...zero, score(2, 1), score(1, 1)], '1', { newest: true }],
  ['no number among its kinds', METER, () => [...zero, score(2, 1), score(1, 1)], undefined, { newest: true }],
  ['a table with a hole', HOLED, () => [...zero, score(2, 1), score(1, 1)], undefined],
];

const picture = (page) => page.evaluate(() => ({
  lit: [
    ...[...document.querySelectorAll('.results-board-row-on .results-board-row-name')].map((el) => el.textContent),
    ...['1', '2', '3', '4'].filter((n) => document.querySelector(`[data-noacg-role~="team.flash/${n}"].imported-design-on`)),
  ],
  names: [...document.querySelectorAll('.results-board-row-name')].map((el) => el.textContent),
  fields: ['f0', 'f1', 'f3', 'f5', 'f7', 'f9'].map((id) => document.getElementById(id)?.textContent),
  state: JSON.stringify(window.noacgMachineState().groups),
  shown: document.documentElement.style.opacity !== '0',
}));
const until = async (read, ok, what) => {
  let got;
  for (let i = 0; i < 120; i++) {
    got = await read();
    if (ok(got)) return got;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`${what}: ${JSON.stringify(got)}`);
};

/** One case: a source that stays up, then the same page reloaded twice and a fresh one. */
async function play(browser, html, [, b, script, , { untimed, note, quick } = {}]) {
  const rows = [];
  const read = { after: 0, answered: 0 };
  const serve = async (context) => {
    await context.route('http://relay.test/**', async (route) => {
      const url = new URL(route.request().url());
      if (!url.pathname.startsWith('/relay/')) return route.fulfill({ contentType: 'text/html', body: html[b.id] });
      const after = Number(url.searchParams.get('after') ?? 0);
      const log = url.pathname === '/relay/log';
      if (log) read.after = after;
      await route.fulfill({ json: { ok: true, v: 1, head: rows.length, log: 0, rows: rows.filter((r) => r.id > after) } });
      if (log) read.answered += 1;
    });
    const page = await context.newPage();
    // A template that cannot take one value, as a script of somebody's own does.
    await page.addInitScript(() => {
      window.addEventListener('DOMContentLoaded', () => {
        const own = window.update;
        window.update = (json) => { window.firstValues ??= JSON.parse(json); if (JSON.parse(json).f0 === 'THROWS') throw new Error('cannot take it'); return own(json); };
      });
    });
    return page;
  };
  const [one, two] = [await browser.newContext(), await browser.newContext()];
  try {
    const live = await serve(one);
    await live.goto('http://relay.test/');
    // It follows the log before the first row is sent: its boot read and one poll are answered. A
    // source opened between the values and the Play goes on air with the artwork's own figures.
    await until(() => read.answered, (answered) => answered >= 2, 'the source follows the log');
    for (const sent of script(words(b)).map((s) => [s].flat())) {
      const at = Date.now();
      rows.push(...sent.map((msg, i) => ({ id: rows.length + 1 + i, graphic: 'board', stream: 'program', msg, ...(untimed ? {} : { at }) })));
      await until(() => read.after, (after) => after >= rows.length, 'the row was read');
      await live.waitForTimeout(sent.at(-1).t === 'update' || (quick && sent.at(-1).t === 'event') ? 150 : 700);
    }
    await live.waitForTimeout(900); // its note is written half a second after the last row
    const up = await picture(live);
    const recovered = async (page) => {
      await until(() => page.evaluate(() => JSON.stringify(window.noacgMachineState().groups)), (state) => state === up.state, 'back in its state');
      await until(() => picture(page), (p) => p.shown, 'shown');
      await page.waitForTimeout(300);
      return picture(page);
    };
    const again = [];
    for (let i = 0; i < 2; i++) {
      if (note === 'old') {
        await live.evaluate(() => {
          for (const key of Object.keys(localStorage)) {
            const kept = JSON.parse(localStorage.getItem(key));
            delete kept.start;
            localStorage.setItem(key, JSON.stringify(kept));
          }
        });
      }
      await live.reload();
      again.push(await recovered(live));
      await live.waitForTimeout(700);
    }
    const fresh = await serve(two);
    await fresh.goto('http://relay.test/');
    return { up, again, fresh: await recovered(fresh), first: await live.evaluate(() => window.firstValues) };
  } finally {
    await one.close();
    await two.close();
  }
}

test('a source reloaded on the relay shows what the one that stayed up shows', { concurrency: 5 }, async (t) => {
  await withBundledPage(SPECS, async (page) => {
    const html = await page.evaluate(async (ids) => {
      const out = {};
      for (const id of ids) {
        const made = window.NOACG_CATALOG.variantById(id).create({});
        out[id] = await window.NOACG_FILE.composeSelfContainedHtml({ ...made, css: made.css.replace(/@font-face\s*{[^}]*}/g, '') }, [{ id: 'relay', js: window.NOACG_RELAY.localReceiverJs('board') }]);
      }
      return out;
    }, ['tt01', 'st01', 'rs01']);
    const browser = page.context().browser();
    await Promise.all(CASES.map((one) => t.test(one[0], async () => {
      const got = await play(browser, html, one);
      const [, , , wanted, { note, untimed, reloads } = {}] = one;
      if (wanted !== undefined) assert.deepEqual(got.up.lit, wanted === null ? [] : [wanted], 'the source that stayed up');
      if (untimed || note === 'old') {
        // As before: the number is asked against the newest list.
        assert.deepEqual(got.again[0].lit, [reloads]);
        assert.deepEqual(got.fresh.lit, [untimed ? reloads : wanted]);
        return;
      }
      for (const picture of [...got.again, got.fresh]) assert.deepEqual(picture, got.up);
    })));
  });
});

test('a score board that lights the figure that rose shows after a reload what the one that stayed up shows', { concurrency: 4 }, async (t) => {
  await withBundledPage(SPECS, async (page) => {
    await installDrivenPage(page);
    const html = await page.evaluate(async ([markup, ids]) => {
      const svg = window.NOACG_SVG.importSvgMarkup(markup);
      const draft = window.__importDraft(svg);
      const field = (sample) => draft.svgFields.find((f) => f.sample === sample).candidateId;
      const rows = [['Marsh', '7'], ['Dune', '3'], ['Reef', '8'], ['Grove', '5']]
        .map(([name, figure], i) => ({ name: field(name), score: field(figure), flash: svg.groups.find((g) => g.label === `object${20 + i}`).id }));
      const made = window.NOACG_IMPORTED.IMPORTED_SVG.create({ designSvg: window.NOACG_DRAFT.svgDesignOptions({ ...draft, svgBehaviour: { kind: 'score', rows, final: '' } }) });
      const swap = (js, from, to) => {
        if (js.search(from) < 0) throw new Error(`the board has no ${from}`);
        return js.replace(from, to);
      };
      const bare = swap(made.js, /"adjust":\s*\{[^}]*\}/g, '"adjust": {}');
      const code = {
        [ids.NOW]: made.js,
        [ids.BARE]: bare,
        // Its code then had no such function, and noted every rise.
        [ids.OLD]: swap(bare, /\bnoacgHasAwards\b/g, 'noacgNotThere'),
        [ids.HOLED]: `${bare}\nNOACG_BEHAVIOUR.kinds = Object.assign({ f99: null }, NOACG_BEHAVIOUR.kinds);`,
        [ids.METER]: `${bare}\nfor (var each in NOACG_BEHAVIOUR.kinds) NOACG_BEHAVIOUR.kinds[each].kind = 'counter';`,
      };
      const out = {};
      for (const [id, js] of Object.entries(code)) {
        out[id] = await window.NOACG_FILE.composeSelfContainedHtml({ ...made, js, css: made.css.replace(/@font-face\s*{[^}]*}/g, '') }, [{ id: 'relay', js: window.NOACG_RELAY.localReceiverJs('board') }]);
      }
      return out;
    }, [FOUR, { NOW: NOW.id, BARE: BARE.id, OLD: OLD.id, HOLED: HOLED.id, METER: METER.id }]);
    const browser = page.context().browser();
    await Promise.all(SCORES.map((one) => t.test(one[0], async () => {
      const got = await play(browser, html, one);
      const [, , script, wanted, { newest } = {}] = one;
      if (wanted !== undefined) assert.deepEqual(got.up.lit, wanted === null ? [] : [wanted], 'the source that stayed up');
      for (const picture of [...got.again, got.fresh]) assert.deepEqual(picture, got.up);
      const sent = script().flat();
      const values = newest ? sent.reduce((all, m) => ({ ...all, ...m.data, ...m.payload }), {}) : sent[0].data;
      assert.deepEqual(got.first, values, 'the values the replay starts from');
    })));
  });
});
