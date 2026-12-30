// guards: src/control/localReceiver.ts, src/templates/competition/results/shared.ts
// needs: browser
//
// A BROWSER SOURCE RELOADED ON THE LOCAL RELAY LIGHTS WHOM IT LIT (#5172). It rebuilds itself from the
// relay's log. The replay started from the newest list, so the press for number 1 lit whoever is first
// now, not whoever was first then. Here one source stays up while the rows come, and beside it one
// reloads from its own note and one starts from the whole log: all three show the same picture.
//
//   node --test scripts/relay-lit-row.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const SPECS = [
  ['control/localReceiver.ts', 'NOACG_RELAY'],
  ['export/selfContained.ts', 'NOACG_FILE'],
  ['templates/catalog.ts', 'NOACG_CATALOG'],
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

const picture = (page) => page.evaluate(() => ({
  lit: [...document.querySelectorAll('.results-board-row-on .results-board-row-name')].map((el) => el.textContent),
  names: [...document.querySelectorAll('.results-board-row-name')].map((el) => el.textContent),
  fields: ['f0', 'f1'].map((id) => document.getElementById(id)?.textContent),
  state: window.noacgMachineState().groups.main,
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
async function play(browser, html, [, b, script, , { untimed, note } = {}]) {
  const rows = [];
  const read = [0, 0];
  const serve = async (context) => {
    await context.route('http://relay.test/**', (route) => {
      const url = new URL(route.request().url());
      if (!url.pathname.startsWith('/relay/')) return route.fulfill({ contentType: 'text/html', body: html[b.id] });
      const after = Number(url.searchParams.get('after') ?? 0);
      if (url.pathname === '/relay/log') read[0] = after;
      return route.fulfill({ json: { ok: true, v: 1, head: rows.length, log: 0, rows: rows.filter((r) => r.id > after) } });
    });
    const page = await context.newPage();
    // A template that cannot take one value, as a script of somebody's own does.
    await page.addInitScript(() => {
      window.addEventListener('DOMContentLoaded', () => {
        const own = window.update;
        window.update = (json) => { if (JSON.parse(json).f0 === 'THROWS') throw new Error('cannot take it'); return own(json); };
      });
    });
    return page;
  };
  const [one, two] = [await browser.newContext(), await browser.newContext()];
  try {
    const live = await serve(one);
    await live.goto('http://relay.test/');
    for (const msg of script(words(b))) {
      rows.push({ id: rows.length + 1, graphic: 'board', stream: 'program', msg, ...(untimed ? {} : { at: Date.now() }) });
      await until(() => read[0], (after) => after >= rows.length, 'the row was read');
      await live.waitForTimeout(msg.t === 'update' ? 150 : 700);
    }
    await live.waitForTimeout(900); // its note is written half a second after the last row
    const up = await picture(live);
    const recovered = async (page) => {
      await until(() => page.evaluate(() => window.noacgMachineState().groups.main), (state) => state === up.state, 'back in its state');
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
    return { up, again, fresh: await recovered(fresh) };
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
