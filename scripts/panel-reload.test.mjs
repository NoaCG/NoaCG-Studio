// guards: src/control/controlPanelHtml.ts, src/control/receiverScript.ts, src/control/localReceiver.ts, src/control/realtimeControl.ts, src/export/selfContained.ts, src/templates/competition/results/shared.ts, src/templates/importedDesign/behaviourRuntime.ts
// needs: browser
//
// A GRAPHIC RELOADED BESIDE ITS EXPORTED CONTROL PANEL LIGHTS WHOM IT LIT (#5161). The panel puts the
// graphic back from its own log: the values, a snap to the last state, the values again. That state
// also says whom a lit row's number found (`lit`) and which team scored (`awards`), and both were
// dropped on the way, so a table lit another row after an overtake and a score board another team.
// And the page is put back however soon the panel answers (#5173).
// Real exported files on one address, driven by the panel's own buttons.
//
//   node --test scripts/panel-reload.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';
import { installDrivenPage } from './driven-clock.mjs';

// The app's modules import without extensions, as Vite does.
registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL && /^\.\.?\//.test(spec) && !/\.[a-z]+$/.test(spec)) {
      const url = new URL(`${spec}.ts`, ctx.parentURL);
      if (existsSync(fileURLToPath(url))) return next(url.href, ctx);
    }
    return next(spec, ctx);
  },
});
const { controlReceiverScript } = await import('../src/control/receiverScript.ts');
const { applyMessageJs } = await import('../src/control/localReceiver.ts');
const { realtimeControlBlock } = await import('../src/control/realtimeControl.ts');

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const SPECS = [
  ['control/controlPanelHtml.ts', 'NOACG_PANEL'],
  ['control/localReceiver.ts', 'NOACG_RELAY'],
  ['export/common.ts', 'NOACG_COMMON'],
  ['export/selfContained.ts', 'NOACG_FILE'],
  ['templates/catalog.ts', 'NOACG_CATALOG'],
  ['assets/svgImport.ts', 'NOACG_SVG'],
  ['components/wizard/import/draft.ts', 'NOACG_DRAFT'],
  ['templates/importedDesign/svg.ts', 'NOACG_IMPORTED'],
].map(([rel, globalName]) => ({ entry: root(`src/${rel}`), globalName }));

/** Four teams in rows, and a hidden flash behind each. */
const FOUR = readFileSync(root('e2e/fixtures/jev-svg/dev/scoreboard-3.svg'), 'utf8').replace('</svg>', `${[85, 160, 235, 310]
  .map((y, i) => `<g id="object${20 + i}" style="display:none"><rect x="45" y="${y}" width="850" height="60" fill="#e0a020"/></g>\n`).join('')}</svg>`);

/** Runs in the browser: the two files of each export, its fonts left out (this page cannot read them). */
const EXPORTS = async (markup) => {
  const { NOACG_SVG: R, NOACG_DRAFT: D, NOACG_IMPORTED: I } = window;
  const svg = R.importSvgMarkup(markup);
  const draft = window.__importDraft(svg);
  const field = (sample) => draft.svgFields.find((f) => f.sample === sample).candidateId;
  const rows = [['Marsh', '7'], ['Dune', '3'], ['Reef', '8'], ['Grove', '5']]
    .map(([name, score], i) => ({ name: field(name), score: field(score), flash: svg.groups.find((g) => g.label === `object${20 + i}`).id }));
  const made = {
    tower: window.NOACG_CATALOG.variantById('tt01').create({}),
    timer: window.NOACG_CATALOG.variantById('gt05').create({}),
    scores: I.IMPORTED_SVG.create({ designSvg: D.svgDesignOptions({ ...draft, svgBehaviour: { kind: 'score', rows, final: '' } }) }),
  };
  // The lap after an overtake, and the lap before it, as saved content the operator loads. An edit in the
  // panel's own list would turn the number in its box into the name (#4759), and loading does not.
  const entries = ['NOR | +0.000\nVER | +0.412\nLEC | +3.902', 'VER | +0.000\nNOR | +1.284\nLEC | +3.902']
    .map((f2, i) => ({ id: String(i), label: ['Overtaken', 'Before'][i], values: { f2 } }));
  const out = {};
  for (const [name, template] of Object.entries(made)) {
    const t = { ...template, name, css: template.css.replace(/@font-face\s*{[^}]*}/g, '') };
    out[name] = {
      graphic: await window.NOACG_FILE.composeSelfContainedHtml(window.NOACG_COMMON.withControlReceiver(t), [{ id: 'relay', js: window.NOACG_RELAY.localReceiverJs(name) }]),
      panel: window.NOACG_PANEL.renderControlPanelHtml(t, null, { entries }),
    };
  }
  return out;
};

const swap = (text, from, to) => {
  assert.ok(text.includes(from), `no ${from}`);
  return text.replaceAll(from, to);
};
/** The two files as they were exported before the repair. */
const oldPanel = (html) => swap(html, 'post(snapBack(log.state))', "post({ t: 'snap', snap: log.state.groups })");
const oldGraphic = (html) => swap(html, 'noacgSnap(m.snap || null, { awards: m.awards, lit: m.lit })', 'noacgSnap(m.snap || null)');

/** One address serving both files, with a relay or without: `run` gets a page opener. */
async function show(browser, files, run, { relay = false } = {}) {
  const context = await browser.newContext();
  context.setDefaultTimeout(15_000);
  const rows = [];
  const errors = [];
  const head = () => rows.at(-1)?.id ?? 0;
  try {
    await context.route('http://export.test/**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/relay/')) {
        if (!relay) return route.fulfill({ status: 404, body: '' });
        if (url.pathname === '/relay/send') {
          const body = route.request().postDataJSON();
          for (const item of body.items ?? [body]) rows.push({ id: head() + 1, at: Date.now(), stream: 'program', ...item });
        }
        const after = Number(url.searchParams.get('after') ?? 0);
        return route.fulfill({ json: { ok: true, v: 1, head: head(), log: rows[0]?.at ?? 0, rows: rows.filter((r) => r.id > after) } });
      }
      if (url.pathname === '/slow.js') return setTimeout(() => route.fulfill({ contentType: 'text/javascript', body: '' }), 800);
      return route.fulfill({ contentType: 'text/html', body: files[url.pathname.slice(1)] });
    });
    const open = async (what) => {
      const page = await context.newPage();
      page.on('pageerror', (error) => errors.push(error.message));
      // What the panel sends, and what the graphic's receiver hands to its snap.
      await page.addInitScript(() => {
        window.sent = [];
        const post = BroadcastChannel.prototype.postMessage;
        BroadcastChannel.prototype.postMessage = function (m) { window.sent.push(JSON.parse(JSON.stringify(m))); return post.call(this, m); };
      });
      await page.goto(`http://export.test/${what}`);
      return page;
    };
    await run({ open, rows });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

const settle = (page) => page.waitForTimeout(400);
/** Whom the tower lights, and who leads it. */
const lit = (page) => page.evaluate(() => {
  const names = (selector) => [...document.querySelectorAll(selector)].map((el) => el.textContent);
  return { lit: names('.results-board-row-on .results-board-row-name'), first: names('.results-board-row-name')[0] };
});
/** Which team's flash is on. */
const flash = (page) => page.evaluate(() => [1, 2, 3, 4].filter((n) => [...document.querySelectorAll(`[data-noacg-role~="team.flash/${n}"]`)].some((el) => el.classList.contains('imported-design-on'))));
const until = async (read, wanted, what) => {
  let got;
  for (let i = 0; i < 100; i++) {
    got = await read();
    if (JSON.stringify(got) === JSON.stringify(wanted)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.deepEqual(got, wanted, what);
};
const press = async (panel, name) => { await panel.locator('button', { hasText: name }).first().click(); await settle(panel); };
/** Reload a page; the graphic is there when the panel has put it back in a state that is on air. */
const reload = async (page) => {
  await page.reload();
  if (page.url().endsWith('graphic')) await rebuilt(page);
};
const rebuilt = async (page) => {
  await page.waitForFunction(() => window.noacgMachineState().groups.main !== 'off');
  await settle(page); // the values that follow the snap, and the row they light
};
const load = async (panel, label) => {
  await panel.locator('select').filter({ has: panel.locator(`option:text-is("${label}")`) }).selectOption({ label });
  await settle(panel);
};
const VER = { lit: ['VER'], first: 'NOR' };

/** The tower on air, competitor 1 lit (VER), then overtaken by NOR. */
async function overtaken({ open }) {
  const graphic = await open('graphic');
  const panel = await open('panel');
  await press(panel, /^▶ Play$/);
  await press(panel, 'Focus competitor');
  await until(() => lit(graphic), { lit: ['VER'], first: 'VER' }, 'the press lights number 1');
  await load(panel, 'Overtaken');
  await until(() => lit(graphic), VER, 'and the light follows VER');
  return { graphic, panel };
}

const browserRuns = async (run) => {
  await withBundledPage(SPECS, async (page) => {
    await installDrivenPage(page);
    const files = await page.evaluate(EXPORTS, FOUR);
    await run(page.context().browser(), files);
  });
};

test('an exported graphic reloaded beside its panel keeps its lit row and its scoring team', { concurrency: 3 }, async (t) => {
  await browserRuns(async (browser, { tower, scores, timer }) => {
    const runs = [];
    runs.push(t.test('a number that was overtaken, and a second page that stayed up', () => show(browser, tower, async ({ open }) => {
      const { graphic, panel } = await overtaken({ open });
      const second = await open('graphic');
      await until(() => lit(second), VER, 'a second page opened beside it');
      await panel.evaluate(() => { window.sent.length = 0; });
      await reload(graphic);
      await until(() => lit(graphic), VER, 'after the reload');
      assert.deepEqual(await lit(second), VER);
      const sent = await panel.evaluate(() => window.sent);
      assert.deepEqual(sent.map((m) => m.t), ['update', 'snap', 'update']);
      assert.deepEqual(sent[0], sent[2]);
      assert.deepEqual(Object.keys(sent[1]).sort(), ['lit', 'snap', 't']);
      assert.equal(sent[1].lit.name, 'ver');
      // It goes on as before: the next overtake is followed, and a new press asks the number again.
      await load(panel, 'Before');
      await until(() => lit(graphic), { lit: ['VER'], first: 'VER' }, 'the swap back is followed');
      await load(panel, 'Overtaken');
      await press(panel, 'Whole field');
      await press(panel, 'Focus competitor');
      await until(() => lit(graphic), { lit: ['NOR'], first: 'NOR' }, 'a new press lights who is first now');
      await panel.evaluate(() => { window.sent.length = 0; });
      await press(panel, 'Whole field');
      await graphic.waitForTimeout(1500); // the row goes dark a frame after the press, and is told within a second
      await reload(graphic);
      assert.deepEqual(Object.keys((await panel.evaluate(() => window.sent)).find((m) => m.t === 'snap')).sort(), ['snap', 't'], 'nobody lit, nothing beside the pose');
      assert.deepEqual((await lit(graphic)).lit, []);
    })));

    runs.push(t.test('the panel reloaded first, from its stored log', () => show(browser, tower, async ({ open }) => {
      const { graphic, panel } = await overtaken({ open });
      await reload(panel);
      await reload(graphic);
      await until(() => lit(graphic), VER, 'after the reload');
    })));

    runs.push(t.test('a stored state with something else in its place, and a competitor who is gone', () => show(browser, tower, async ({ open }) => {
      const { graphic, panel } = await overtaken({ open });
      await graphic.close();
      await settle(panel);
      const states = [];
      for (const odd of ['ver', ['ver'], 7, null, {}, { text: '1', name: 7 }, { text: '1', name: 'gone', same: 0, place: '1', named: false }]) {
        await panel.evaluate((value) => {
          const key = Object.keys(localStorage).find((k) => k.startsWith('noacg-log-'));
          const log = JSON.parse(localStorage.getItem(key));
          log.state.lit = value;
          log.state.awards = value;
          localStorage.setItem(key, JSON.stringify(log));
        }, odd);
        await panel.reload();
        const again = await open('graphic');
        await rebuilt(again);
        states.push([(await lit(again)).lit[0] ?? null, await again.evaluate(() => window.noacgMachineState().groups.main)]);
        await again.close();
      }
      const state = states[0][1];
      assert.deepEqual(states, [...Array(6).fill(['NOR', state]), [null, state]], 'asked again as before, and nobody for one who left');
    })));

    runs.push(t.test('with the local relay running', () => show(browser, tower, async ({ open, rows }) => {
      const { graphic } = await overtaken({ open });
      for (let i = 0; i < 2; i++) {
        await reload(graphic);
        await until(() => graphic.evaluate(() => document.documentElement.style.opacity), '', 'shown again');
        await until(() => lit(graphic), VER, `reload ${i + 1}`);
      }
      assert.equal(rows.filter((r) => r.msg.t === 'snap').length, 2);
      assert.equal(rows.find((r) => r.msg.t === 'snap').msg.lit.name, 'ver');
    }, { relay: true })));

    runs.push(t.test('the team that scored', () => show(browser, scores, async ({ open }) => {
      const graphic = await open('graphic');
      const panel = await open('panel');
      await press(panel, /^▶ Play$/);
      await panel.waitForTimeout(800);
      const plus = await panel.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.textContent));
      await panel.getByRole('button', { name: /\+1/ }).nth(2).click();
      await until(() => flash(graphic), [3], `the third team scored (${plus.join(', ')})`);
      await reload(graphic);
      await until(() => flash(graphic), [3], 'after the reload');
    })));

    // A countdown's +1 min on this page (#5185): the box and the graphic say the same, a length typed and
    // not sent stays off air, and before the graphic is up the press counts from what is typed.
    runs.push(t.test('the minute buttons and the length box', () => show(browser, timer, async ({ open }) => {
      const graphic = await open('graphic');
      const panel = await open('panel');
      const box = panel.locator('input[type="number"]').first();
      const says = async (minutes, what) => {
        assert.equal(await box.inputValue(), String(minutes), what);
        await until(() => graphic.evaluate(() => {
          const [m, s] = document.querySelector('.game-timer-clock').textContent.split(':').map(Number);
          return Math.ceil((m * 60 + s) / 60);
        }), minutes, what);
      };
      const type = async (value) => { await box.fill(value); await settle(panel); };
      await type('6');
      await press(panel, '+1 min');
      await says(7, 'before the Take');
      await press(panel, /^▶ Play$/);
      await press(panel, '+1 min');
      await says(8, 'on air');
      await type('12');
      await press(panel, '−1 min');
      await says(11, 'Live on: the length went out when its box was left');
      await panel.locator('#live').uncheck();
      await type('20');
      await press(panel, '−1 min');
      await says(10, 'Live off: typed and not sent, then a press');
      await type('4');
      await panel.locator('button', { hasText: 'Update' }).first().click();
      await settle(panel);
      await press(panel, '+1 min');
      await says(5, 'typed and sent, then a press');
    })));

    // The graphic's own code comes after its receiver, so an answer can be there first (#5173).
    runs.push(t.test('a panel that answers before the graphic is read', () => show(browser, {
      ...tower, graphic: tower.graphic.replace(/(<script id="spx-control-receiver">[^]*?<\/script>)/, '$1<script src="/slow.js"></script>'),
    }, async ({ open }) => {
      const { graphic } = await overtaken({ open });
      assert.ok(await graphic.evaluate(() => !!document.querySelector('#spx-control-receiver + [src="/slow.js"]')));
      await reload(graphic);
      await until(() => lit(graphic), VER, 'after the reload');
    })));

    // Files exported before go on as they were, beside new ones too.
    for (const [what, files] of [
      ['an old panel', { ...tower, panel: oldPanel(tower.panel) }],
      ['an old graphic', { ...tower, graphic: oldGraphic(tower.graphic) }],
    ]) {
      runs.push(t.test(`${what}: as it was, and no error`, () => show(browser, files, async ({ open }) => {
        const { graphic } = await overtaken({ open });
        await reload(graphic);
        await until(() => lit(graphic), { lit: ['NOR'], first: 'NOR' }, 'after the reload');
      })));
    }
    await Promise.all(runs);
  });
});

/** The code in a block of one script. */
const inside = (block) => block.slice(block.indexOf('>') + 1, block.lastIndexOf('<'));

test('every receiver hands on what the snap carries, and nothing more', () => {
  const lit = { text: '1' };
  const awards = { score: 'f3' };
  const receivers = {
    'the local relay and the OBS event block': (page) => vm.runInNewContext(`${applyMessageJs(false)}; apply`, page),
    'the browser channel': (page) => {
      const channel = { postMessage: () => {} };
      Object.assign(page, { BroadcastChannel: function () { return channel; }, setInterval: () => 0 });
      vm.runInNewContext(inside(controlReceiverScript('G', 'c')), page);
      return (m) => channel.onmessage({ data: m });
    },
    'the realtime block': (page) => {
      let socket;
      Object.assign(page, { WebSocket: function () { socket = this; }, setInterval: () => 0 });
      vm.runInNewContext(realtimeControlBlock({ ref: 'r', key: 'k', topic: 't' }), page);
      return (m) => socket.onmessage({ data: JSON.stringify({ event: 'broadcast', payload: { event: 'control', payload: m } }) });
    },
  };
  for (const [what, start] of Object.entries(receivers)) {
    const snaps = [];
    const page = { location: { search: '' }, URLSearchParams, document: { readyState: 'complete' }, noacgSnap: (...args) => snaps.push(JSON.parse(JSON.stringify(args))) };
    page.window = page;
    const receive = start(page);
    receive({ t: 'snap', snap: { main: 'on' }, awards, lit, timers: false });
    receive({ t: 'snap', snap: { main: 'on' } });
    receive({ t: 'snap' });
    assert.deepEqual(snaps, [[{ main: 'on' }, { awards, lit }], [{ main: 'on' }, {}], [null, {}]], what);
  }
});
