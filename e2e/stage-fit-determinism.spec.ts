// covers: src/templates/**

import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import * as rules from '../scripts/rules.mjs';
import { expectLateFaceMatches, lateFaceRoute } from './_lateFace';

// THE STAGE RESERVE MUST BE A PROPERTY OF THE DESIGN, NOT OF THE MACHINE.
//
// A staged graphic measures its own lines once at load and remembers the room each one had
// (`src/templates/shared/stageFit.ts`, docs/FOOTPRINT_STABILITY.md). That reserve is written into
// the template as an inline `height` / `min-height` and stays there, so it is not a private
// implementation detail: it is part of what the graphic ships, what `e2e/catalog-baseline.spec.ts`
// fingerprints, and what an exported package puts on air.
//
// Twice it turned out to be a measurement of the MOMENT instead of the design, and both times the
// symptom was the same - the catalog baseline failing under a loaded machine with a DIFFERENT set
// of elements each run, which is a race rather than drift (2026-08-23/24):
//
//  1. A line inside a CSS-ANIMATED ancestor reads its height back through that ancestor's
//     composited matrix. gt04's clock sits in a badge carrying a 2.2s `translateY` float, and its
//     height measured 399.9999694824219 on one frame and 400.0000305175781 on the next. The
//     reserve is a `Math.ceil`, so the design shipped 400px or 401px depending on which frame the
//     fit happened to land on.
//  2. The recalibration that runs once the webfonts arrive re-measures every line "from scratch" -
//     but it left the panel's own `min-height` in place while doing it, so the FALLBACK-face pass
//     became a floor under the real one. Whether the fallback pass saw the real face at all is
//     decided by whether the woff2 had arrived by DOMContentLoaded, which is a property of the
//     machine's load. Measured on the alert strip: a 189px reserve held against a real 188.5px,
//     and the four severity tiles sized inside that panel moved with it.
//
// So this spec asks the property directly, in two independent ways, and it is deliberately NOT a
// fingerprint comparison: it is platform-free (no rasterized geometry is compared against a
// recorded number, only against this same run's other readings), so it guards on every runner
// while the render baseline can only compare on the platform that recorded it.

/**
 * The probes. A short list rather than the whole catalog, because each one pays a deliberate
 * font stall - but a list picked by MEASUREMENT: `al01` and `gt04` are the two designs whose
 * reserves the two races above were actually caught on, and the rest are every other variant whose
 * render fingerprint moved when the races were removed, so they are the catalog's known
 * reserve-sensitive designs. `stage-fit-honesty` covers the whole catalog for the honesty of the
 * reserve; this one covers whether the same reserve comes back twice.
 */
const PROBES: { id: string; why: string }[] = [
  { id: 'al01', why: 'severity tiles sized inside the panel reserve - the min-height floor' },
  { id: 'gt04', why: 'the clock sits in a badge with a running float - the composited-rect noise' },
  { id: 'gt02', why: 'reserve moved when the races were removed' },
  { id: 'sb23', why: 'reserve moved when the races were removed' },
  { id: 'sb25', why: 'reserve moved when the races were removed' },
  { id: 'ss15', why: 'reserve moved when the races were removed' },
  { id: 'ss20', why: 'reserve moved when the races were removed' },
  { id: 'card62', why: 'reserve moved when the races were removed' },
  { id: 'card76', why: 'reserve moved when the races were removed' },
];

/** What a design SHIPS as its reserve: every remembered room, and the inline styles that hold it. */
const RESERVES = `(async (ids, recalibrations) => {
  const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
  const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
  const all = [];
  for (const variants of Object.values(CATALOG)) for (const v of variants ?? []) all.push(v);
  const out = [];

  const path = (el) => {
    const parts = [];
    for (var n = el; n && n.nodeType === 1 && n.tagName !== 'BODY'; n = n.parentNode) {
      const cls = typeof n.className === 'string' && n.className.trim()
        ? '.' + n.className.trim().split(/\\s+/).join('.') : '';
      parts.unshift(n.tagName.toLowerCase() + cls);
    }
    return parts.join('>');
  };
  // The reserve as it stands: the remembered room plus the two inline properties that hold it.
  const read = (doc) => {
    const rows = [];
    for (const el of doc.body.querySelectorAll('*')) {
      const room = el.getAttribute('data-stage-room');
      const self = el.getAttribute('data-stage-selfh');
      if (room === null && self === null && !el.style.minHeight && !el.style.height) continue;
      rows.push(path(el) + ' room=' + room + ' selfh=' + self +
        ' height=' + (el.style.height || '-') + ' minHeight=' + (el.style.minHeight || '-'));
    }
    return rows;
  };

  for (const id of ids) {
    const variant = all.find((v) => v.id === id);
    const rec = { id, found: !!variant, staged: false, passes: [] };
    if (!variant) { out.push(rec); continue; }
    let frame = null;
    try {
      const tpl = variant.create({});
      rec.staged = tpl.js.indexOf('function fitStagedText') >= 0;
      if (!rec.staged) { out.push(rec); continue; }
      frame = document.createElement('iframe');
      frame.setAttribute('aria-hidden', 'true');
      frame.style.cssText = 'position:fixed;left:-10000px;top:0;border:0;width:' +
        tpl.resolution.width + 'px;height:' + tpl.resolution.height + 'px;';
      await new Promise((res, rej) => {
        frame.onload = res;
        frame.onerror = () => rej(new Error('the iframe failed to load'));
        frame.srcdoc = composeDocument(tpl);
        document.body.appendChild(frame);
      });
      const win = frame.contentWindow, doc = frame.contentDocument;
      const ready = await Promise.race([
        doc.fonts.ready.then(() => true),
        new Promise((r) => setTimeout(() => r(false), 10000)),
      ]);
      if (!ready) throw new Error(id + ': the webfonts never arrived');
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      rec.passes.push(read(doc));

      // RECALIBRATE, on successive frames, with the design's animations still running - which is
      // the point. Every pass measures the same unchanged layout, so every pass owes the same
      // answer; a reserve read off a composited rect does not give one.
      for (let i = 0; i < recalibrations; i++) {
        await new Promise((r) => win.requestAnimationFrame(r));
        for (const el of doc.body.querySelectorAll('*')) {
          el.removeAttribute('data-stage-room');
          el.removeAttribute('data-stage-fill');
          el.removeAttribute('data-stage-selfh');
          el.removeAttribute('data-stage-selffill');
          el.style.height = '';
          el.style.minHeight = '';
        }
        win.__noacgStageFaceRatios = {};
        win.stageCalibrated = false;   // measure the design's own rows, as the load-time pass does
        win.fitStagedText();
        rec.passes.push(read(doc));
      }
    } catch (e) { rec.error = String(e); }
    finally { if (frame) frame.remove(); }
    out.push(rec);
  }
  return out;
})(` + JSON.stringify(PROBES.map((p) => p.id)) + `, RECALIBRATIONS)`;

interface Reserves {
  id: string;
  found: boolean;
  staged: boolean;
  passes: string[][];
  error?: string;
}

async function reserves(page: import('@playwright/test').Page, recalibrations: number): Promise<Reserves[]> {
  return (await page.evaluate(CAPTURE(recalibrations))) as Reserves[];
}

const CAPTURE = (recalibrations: number): string =>
  RESERVES.replace('RECALIBRATIONS', String(recalibrations));

/** The line the failure prints: which rows disagreed, not just that something did. */
function firstDisagreement(a: string[], b: string[]): string {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) return `\n    one run: ${a[i] ?? '<missing>'}\n    other:   ${b[i] ?? '<missing>'}`;
  }
  return '';
}

test('the probe list still describes the catalog', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');

  const got = await reserves(page, 0);
  // A renamed or unstaged design must fail here rather than quietly stop being probed - the same
  // rule the mark-height exceptions follow: a stale entry fails, it does not excuse itself.
  expect(
    got.filter((r) => !r.found).map((r) => r.id),
    'A probed design is gone from the catalog. Replace it with one that still exercises the ' +
      'same reserve (see the PROBES notes) rather than deleting the row.',
  ).toEqual([]);
  expect(
    got.filter((r) => r.found && !r.staged).map((r) => r.id),
    'A probed design no longer emits the stage-fit runtime, so it no longer guards anything. ' +
      'Replace it with a staged design that does.',
  ).toEqual([]);
});

test('a reserve is the same number every time it is measured', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');

  // Six recalibrations on six consecutive frames. A reserve taken off a composited rect flips
  // between two whole pixels from one frame to the next, so a single re-read would catch it only
  // half the time; six make the disagreement certain rather than likely.
  const got = await reserves(page, 6);
  expect(got.filter((r) => r.error).map((r) => `${r.id}: ${r.error}`)).toEqual([]);

  const unstable: string[] = [];
  for (const rec of got) {
    const first = rec.passes[0] ?? [];
    for (const pass of rec.passes.slice(1)) {
      if (JSON.stringify(pass) === JSON.stringify(first)) continue;
      unstable.push(`${rec.id}${firstDisagreement(first, pass)}`);
      break;
    }
  }
  expect(
    unstable,
    'A staged design measured its own unchanged layout twice and reserved a different amount of ' +
      'room. The reserve is written into the template as an inline height, so this is what the ' +
      'graphic ships - and it is why e2e/catalog-baseline.spec.ts failed with a drifting element ' +
      'set under load. The two ways stageFit.ts has got this wrong: measuring the reserve off the ' +
      'VISUAL rect, so an animated ancestor\'s transform lands in it (stageLayoutHeight is the ' +
      'answer), and re-measuring while the other lines are still PINNED from the previous pass ' +
      '(stageUnpin). Do not re-record a baseline over it. ' +
      rules.text('templates/measure-stage-reserves-layout-dimensions-never'),
  ).toEqual([]);
});

test('a reserve does not depend on when the webfonts arrive', async ({ browser }) => {
  test.setTimeout(300_000);

  // The two orderings the recalibration has to survive: the face already in hand when the design's
  // first pass runs, and the face still on the wire so that pass measures the fallback. Nine
  // hundred milliseconds is comfortably past DOMContentLoaded on any runner, so this is an
  // ordering the test IMPOSES rather than one it hopes for.
  const runs: string[][][] = [];
  for (const delay of [0, 900]) {
    const context = await browser.newContext();
    if (delay) {
      await context.route('**/fonts/*.woff2', async (route) => {
        await new Promise((r) => setTimeout(r, delay));
        return route.continue();
      });
    }
    const page = await context.newPage();
    await page.goto('/app');
    await page.keyboard.press('Escape');
    const got = await reserves(page, 0);
    expect(got.filter((r) => r.error).map((r) => `${r.id}: ${r.error}`)).toEqual([]);
    runs.push(got.map((r) => r.passes[0] ?? []));
    await context.close();
  }

  const moved: string[] = [];
  PROBES.forEach((probe, i) => {
    const [fast, slow] = [runs[0][i], runs[1][i]];
    if (JSON.stringify(fast) === JSON.stringify(slow)) return;
    moved.push(`${probe.id} (${probe.why})${firstDisagreement(fast, slow)}`);
  });
  expect(
    moved,
    'A staged design reserved different room depending on how fast the webfonts arrived. The ' +
      'recalibration on document.fonts.ready must clear EVERY number the first pass left behind, ' +
      'the panel min-height included (stageFit.ts) - otherwise the fallback face becomes a floor ' +
      'under the real one and the machine decides what the graphic ships.',
  ).toEqual([]);
});

// AN UPDATE THAT CHANGES NOTHING LEAVES THE GRAPHIC AS THE TAKE SHOWED IT (#4190). A design that builds
// its rows from a list builds them again on Take and on every Update, and only the Update fitted
// them: 54 designs changed size on air at the first one. `long` puts a name far past its room in the
// first row, which must be fitted at the Take already.
// A name a little too long gives up only what it must: tt01's fills its column, and is not dropped to 71%.
const LONG_ROW = 'Deportivo Alavés Sociedad Anónima Deportiva Fundación';
test('an update that changes nothing leaves every list as the take showed it', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const { checked, moved, small } = await page.evaluate(`(async (longRow) => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const lists = Object.values(CATALOG).flat().map((v) => ({ id: v.id, template: v.create({}) }))
      .filter(({ template }) => template.js.includes('function fitStagedText') && template.fields.some((f) => f.ftype === 'textarea'));
    const checked = [], moved = [], small = {};
    const one = async ({ id, template }) => {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:0;top:0;border:0;width:1920px;height:1080px';
      await new Promise((res) => { frame.onload = res; frame.srcdoc = composeDocument(template); document.body.appendChild(frame); });
      const win = frame.contentWindow, doc = frame.contentDocument;
      const own = Object.fromEntries(template.fields.map((f) => [f.field, f.value]));
      const long = Object.fromEntries(template.fields.map((f) => [f.field, f.ftype === 'textarea' ? f.value.replace(/^[^|·,\\n]+/, longRow) : f.value]));
      const sizes = () => [...doc.body.querySelectorAll('*')].filter((el) => el.offsetParent).map((el) =>
        [el.tagName + '.' + (el.getAttribute('class') || ''), el.offsetWidth, el.offsetHeight, el.children.length ? 0 : Math.round(parseFloat(win.getComputedStyle(el).fontSize) * 10) / 10]);
      try {
        await doc.fonts.ready;
        for (const [words, values] of [['own', own], ['long', long]]) {
          const data = JSON.stringify(values);
          win.update(data);
          await doc.fonts.ready;            // a value can ask for a face the design did not
          win.play();
          // To the end of the entrance: a bar that grows into place is still growing before it.
          win.gsap.globalTimeline.getChildren(false).forEach((tl) => tl.progress(1));
          const taken = sizes();
          win.update(data);
          const updated = sizes();
          const at = taken.findIndex((row, i) => !updated[i] || row.slice(1).some((n, k) => Math.abs(n - updated[i][k + 1]) > 1));
          if (at >= 0) moved.push([id, words, taken[at].join(' '), 'became', String(updated[at]?.slice(1).join(' '))].join(' '));
          if (id === 'st01') small[words] = Math.min(...[...doc.querySelectorAll('.results-board-row-name')].map((el) => parseFloat(win.getComputedStyle(el).fontSize)));
        }
        if (id === 'tt01') {
          win.update(JSON.stringify({ ...own, f2: own.f2.replace(/^[^|]+/, 'Nico Hülkenberg ') }));
          const name = doc.querySelector('.results-board-row-name'), range = doc.createRange();
          range.selectNodeContents(name);
          small.fills = name.style.fontSize && range.getClientRects().length === 1 ? range.getBoundingClientRect().width / name.clientWidth : 0;
        }
        checked.push(id);
      } finally { frame.remove(); }
    };
    await Promise.all([0, 1, 2, 3].map(async () => { while (lists.length) await one(lists.shift()); }));
    return { checked, moved, small };
  })(${JSON.stringify(LONG_ROW)})`) as { checked: string[]; moved: string[]; small: Record<string, number> };
  expect(checked.length, 'the staged designs with a list field').toBeGreaterThan(90);
  expect(moved, 'Changed size on air at an Update that changed nothing (width, height, type size). Rows ' +
    'rebuilt by play() have to be fitted there as update() fits them, and a row that fits is never held.').toEqual([]);
  expect(small.long, 'a name that is really too long still shrinks').toBeLessThan(small.own);
  expect(small.fills, 'a name a little too long is smaller, on one row, and uses the width it has').toBeGreaterThan(0.93);
});

// A FITTED SIZE HOLDS THROUGH WHAT AN OPERATOR DOES NEXT. A snap (Back, Reset, a recovery) clears every
// inline style, the fitted size among them (#4199), and an update during an entrance read the widths
// through its motion and shrank a text that fits (#4198). One design per category, and those the
// second fault was measured on. A text of two letters needs no fitting, and gives the smaller size of
// the long name before it back all the same.
test('a long name keeps its size through a snap, and an update mid-entrance shrinks nothing', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const runs = await page.evaluate(`(async () => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const all = Object.values(CATALOG).flat(), out = [];
    for (const id of ['al01', 'al04', 'card02', 'card73', 'sb01', 'sb06', 'sb18', 'sb21', 'ss20', 'gt02', 'qz01', 'pl02', 'aq01']) {
      const template = all.find((v) => v.id === id).create({});
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:0;top:0;border:0;width:1920px;height:1080px';
      await new Promise((res) => { frame.onload = res; frame.srcdoc = composeDocument(template); document.body.appendChild(frame); });
      const win = frame.contentWindow, doc = frame.contentDocument;
      await doc.fonts.ready;
      const values = (more) => JSON.stringify(Object.fromEntries(template.fields.map((f) => [f.field, f.ftype === 'textfield' && /[a-z]{3}/i.test(f.value) ? f.value + more : f.value])));
      const sizes = () => Object.fromEntries([...doc.querySelectorAll('[id]')].filter((el) => /^f\\d+$/.test(el.id) && el.offsetParent && el.textContent.trim())
        .map((el) => [el.id, Math.round(parseFloat(win.getComputedStyle(el).fontSize) * 10) / 10]));
      const two = JSON.stringify(Object.fromEntries(template.fields.map((f) => [f.field, f.ftype === 'textfield' && /[a-z]{3}/i.test(f.value) ? 'NY' : f.value])));
      const shapes = () => Object.fromEntries(Object.entries(sizes()).map(([f, px]) => [f, [px, doc.getElementById(f).offsetHeight, win.getComputedStyle(doc.getElementById(f)).textAlign].join(' ')]));
      const seek = (at) => win.gsap.globalTimeline.getChildren(false).forEach((tl) => tl.progress(at));
      const run = { id, during: [] };
      win.update(values(''));
      win.play(); seek(1);
      win.update(values(''));
      run.own = sizes();
      win.update(two);
      run.fresh = shapes();
      for (const at of [0, 0.05, 0.15, 0.3]) { win.play(); seek(at); win.update(values('')); run.during.push(sizes()); }
      const long = values(' Maximilian Oberhausen-Westerholt of Mönchengladbach');
      win.update(long); win.play(); seek(1); win.update(long);
      run.long = sizes();
      win.noacgSnap(win.noacgMachineState().groups);
      run.snapped = sizes();
      win.update(two);
      run.short = shapes();
      if (id === 'sb21') {
        // Every transform from the name to the top, as one: no lean may be left in it.
        let turn = new DOMMatrix();
        for (let el = doc.getElementById('f1'); el; el = el.parentElement) {
          const own = win.getComputedStyle(el).transform;
          if (own !== 'none') turn = new DOMMatrix(own).multiply(turn);
        }
        run.upright = Math.abs(turn.c) < 0.001 && win.getComputedStyle(doc.querySelector('.scoreboard-box'), '::before').transform !== 'none';
      }
      out.push(run);
      frame.remove();
    }
    return out;
  })()`) as { id: string; own: Record<string, number>; during: Record<string, number>[]; long: Record<string, number>; snapped: Record<string, number>; fresh: Record<string, string>; short: Record<string, string>; upright?: boolean }[];
  for (const { id, own, during, long, snapped, fresh, short } of runs) {
    during.forEach((sizes, i) => expect(sizes, `${id}: updated during the entrance (${i})`).toEqual(own));
    expect(snapped, `${id}: after a snap`).toEqual(long);
    expect(short, `${id}: two letters after a long name`).toEqual(fresh);
  }
  expect(runs.filter(({ own, long }) => Object.keys(own).some((f) => long[f] < own[f])).length, 'the long name shrinks on most of them').toBeGreaterThan(6);
  expect(runs.find(({ id }) => id === 'sb21')?.upright, 'Sport Podiums: a leaning slab with upright type').toBe(true);
});

// A PLACE AND SIZE SET ON AN EXPORTED GRAPHIC IS A PICTURE OF IT, never a new fit: the same words come
// out at the same size at any scale (control/appearanceRuntime.ts maps the rects back, and the fit
// must not take the scale out a second time).
test('a graphic scaled by its place and size keeps the type size it had', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const sizes = await page.evaluate(`(async () => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const { APPEARANCE_RUNTIME_JS } = await __noacgImport('/src/control/appearanceRuntime.ts');
    const all = Object.values(CATALOG).flat(), out = [];
    for (const id of ['al01', 'al03', 'card75', 'sb01', 'sb18']) {
      const template = all.find((v) => v.id === id).create({});
      const data = (more) => JSON.stringify(Object.fromEntries(template.fields.map((f) => [f.field, f.ftype === 'textfield' && /[a-z]{3}/i.test(f.value) ? f.value + more : f.value])));
      for (const more of ['', ' WISNIEWSKA', ' Maximilian Oberhausen-Westerholt']) {
        const read = [];
        for (const s of [1, 0.85, 1.2]) {
          const frame = document.createElement('iframe');
          frame.style.cssText = 'position:fixed;left:0;top:0;border:0;width:1920px;height:1080px';
          await new Promise((res) => { frame.onload = res; frame.srcdoc = composeDocument(template); document.body.appendChild(frame); });
          const win = frame.contentWindow, doc = frame.contentDocument;
          await doc.fonts.ready;
          const script = doc.createElement('script');
          script.textContent = APPEARANCE_RUNTIME_JS;
          doc.head.appendChild(script);
          if (s !== 1) win.noacgApplyAppearance({ v: 1, frame: { dx: 0, dy: 0, s, ox: 960, oy: 540 } });
          win.update(data(more));
          read.push([...doc.querySelectorAll('[id^="f"]')].filter((el) => el.offsetParent && el.textContent.trim())
            .map((el) => el.id + ' ' + (Math.round(parseFloat(win.getComputedStyle(el).fontSize) * 2) / 2)).join(', '));
          frame.remove();
        }
        out.push({ id: id + more, read });
      }
    }
    return out;
  })()`) as { id: string; read: string[] }[];
  for (const { id, read: [own, small, large] } of sizes) {
    expect(small, `${id} at 85 %`).toBe(own);
    expect(large, `${id} at 120 %`).toBe(own);
  }
});

// A face that lands after the page settled (#3020): a value that needs a face nothing used at
// load is measured in the fallback, so the stage fit refits once that face is in. The size a
// value ends at is the size it gets when its face was there from the start.
test('a value whose face lands late ends at the size its face gives it', async ({ page }) => {
  test.setTimeout(120_000);
  await lateFaceRoute(page);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  for (const id of ['al01', 'pl06']) await expectLateFaceMatches(page, id, 'Maximilian Oberhausen-Westerholt');
});

// A GRAPHIC LOADED BEFORE IT IS SHOWN. A production's Preview loads its frame before the frame has a
// size, and Program loads one while its monitor is not shown. The calibration used to end there with
// nothing measured, and the next update held every line to one row: gt03's digits sat 147px above
// the middle of their ring. `saved` is the same graphic with the runtime it was saved with before
// the fix, which every preview, output and export upgrades (src/blocks/stageFitUpgrade.ts).
const HIDDEN_CASES: Record<string, string[]> = {
  gt03: ['own words', 'long words'],
  gt04: ['own words', 'long words'],
  gt07: ['own words', 'long words'],
  gt08: ['own words', 'long words'],
  al01: ['own words', 'long words'],
  qz01: ['own words', 'long words'],
  card80: ['own words', 'long words'],
  // These drop an empty line or tile by a class their own code sets, which moves the lines around it.
  sb22: ['cleared, then filled'],
  lb02: ['cleared, then filled'],
  // Its rows are rebuilt on every update.
  pl11: ['more rows'],
  // Its rows take a size of their own once they would leave the picture (competition/results).
  st02: ['a long list'],
  // A changed answer count lets the panel's reserve go (quiz/shared.ts applyAnswerCount).
  qz13: ['two answers'],
  card62: ['a picture'],
  card05: ['a picture, then none'],
};
test('a graphic loaded before it is shown ends exactly where one loaded on the page does', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const look = (ids: Record<string, string[]>) => page.evaluate(`(async (ids) => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const fit = await __noacgImport('/src/templates/shared/stageFit.ts');
    const all = Object.values(CATALOG).flat();
    const frames = (win) => new Promise((r) => win.requestAnimationFrame(() => win.requestAnimationFrame(r)));
    const settled = async (frame) => {
      const fonts = frame.contentDocument.fonts;
      // A shown frame asks for its fonts on its first layout; the refits run just after they land.
      do { await frames(window); await fonts.ready; await new Promise((r) => setTimeout(r, 50)); } while (fonts.status === 'loading');
    };
    // Layout numbers only: they are blind to the entrance and to a badge that floats.
    const read = (doc) => [...doc.body.querySelectorAll('*')].filter((el) => el.offsetParent).map((el) => {
      const row = { at: el.tagName + '.' + el.className, box: [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight, parseFloat(doc.defaultView.getComputedStyle(el).fontSize)] };
      if (!el.children.length && el.textContent.trim()) {
        // Where the words are inside their parent, not only how tall their box is.
        const range = doc.createRange();
        range.selectNodeContents(el);
        const words = range.getBoundingClientRect(), box = el.parentElement.getBoundingClientRect();
        row.box.push(words.top + words.height / 2 - box.top - box.height / 2);
      }
      return row;
    });
    // typed is sent before anyone has seen the graphic, values once it is shown. glimpse hides
    // it again while the fonts its first layout asked for are still on their way. before arrives with
    // the document, ahead of its fonts, so it counts as the design's own.
    const run = async (html, size, { before, typed, values, glimpse, reset }, early) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('aria-hidden', 'true');
      frame.style.cssText = 'position:fixed;left:0;top:0;border:0;width:' + size.width + 'px;height:' + size.height + 'px;' + (early ? 'display:none' : '');
      await new Promise((res) => { frame.onload = res; frame.srcdoc = before ? html.replace('</body>', () => '<script>update(' + JSON.stringify(JSON.stringify(before)) + ')</' + 'script></body>') : html; document.body.appendChild(frame); });
      const win = frame.contentWindow, doc = frame.contentDocument;
      try {
        await doc.fonts.ready;
        await frames(window);
        // The room is still the design's, never this value's.
        win.update(JSON.stringify(typed));
        await frames(window);
        if (early) {
          frame.style.display = '';
          if (glimpse) {
            await frames(window);
            const loading = doc.fonts.status;
            frame.style.display = 'none';
            if (loading !== 'loading') throw new Error('the fonts landed before the graphic was hidden');
            await new Promise((r) => setTimeout(r, 600));
            frame.style.display = '';
          }
        }
        await settled(frame);
        if (reset) win.noacgResetGraphic();
        const shown = read(doc);
        win.update(JSON.stringify(values));
        await settled(frame);
        const once = read(doc);
        // Off the page and back, as a monitor that closes and opens again.
        frame.style.display = 'none';
        await frames(window);
        frame.style.display = '';
        await settled(frame);
        win.update(JSON.stringify(values));
        await settled(frame);
        return [shown, once, read(doc)];
      } finally { frame.remove(); }
    };
    const square = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22300%22 height=%22300%22/%3E';
    const out = [];
    for (const [id, only] of Object.entries(ids)) {
      const template = all.find((v) => v && v.id === id).create(only.some((words) => words.startsWith('a picture')) ? { logoEnabled: true } : {});
      const saved = { ...template, js: template.js
        .split(fit.STAGE_FIT_HEAD).join(fit.STAGE_FIT_HEAD_V1).split(fit.STAGE_READY).join(fit.STAGE_READY_V1) };
      if (saved.js === template.js) { out.push(id + ': no longer carries the two openings'); continue; }
      const own = Object.fromEntries(template.fields.map((f) => [f.field, f.value]));
      const long = Object.fromEntries(template.fields.map((f) =>
        [f.field, f.ftype === 'textfield' && /[a-z]{3}/i.test(f.value) ? 'Maximilian Oberhausen-Westerholt' : f.value]));
      // Every line but the first is cleared, and every list gets rows it was not drawn with.
      const bare = Object.fromEntries(template.fields.map((f, i) => [f.field, i && /^text/.test(f.ftype) ? '' : f.value]));
      const rows = Object.fromEntries(template.fields.map((f) =>
        [f.field, f.value.includes('\\n') ? (f.value + '\\n' + f.value).split('\\n').slice(0, 6).join('\\n') : f.value]));
      const many = Object.fromEntries(template.fields.map((f) =>
        [f.field, f.value.includes('\\n') ? Array.from({ length: 22 }, (_, i) => f.value.split('\\n')[i % f.value.split('\\n').length]).join('\\n') : f.value]));
      const two = Object.fromEntries(template.fields.map((f) => [f.field, f.title === 'Answers shown' ? '2' : f.value]));
      const pictured = Object.fromEntries(template.fields.map((f) => [f.field, f.ftype === 'filelist' ? square : f.value]));
      const cases = {
        'own words': { typed: own, values: own },
        'long words': { typed: long, values: long },
        'cleared, then filled': { typed: bare, values: own },
        'two answers': { typed: two, values: two },
        // The reset opens every slot that still names a picture, so a cleared one must name none.
        'a picture, then none': { before: pictured, typed: own, values: own, reset: true },
        'a picture': { typed: pictured, values: pictured },
        'more rows': { typed: rows, values: rows },
        'a long list': { typed: many, values: many },
        'hidden before its fonts are in': { typed: long, values: long, glimpse: true },
      };
      for (const words of only) {
        const want = await run(composeDocument(template), template.resolution, cases[words], false);
        for (const [made, from] of [['new', template], ['saved', saved]]) {
          (await run(composeDocument(from), template.resolution, cases[words], true)).forEach((rows, step) => {
            const as = want[Math.min(step, 1)];
            const off = as.findIndex((row, i) => !rows[i] || row.at !== rows[i].at || row.box.some((n, k) => !(Math.abs(n - rows[i].box[k]) <= 1)));
            if (off >= 0 || rows.length !== as.length) out.push([id, made, words, ['first shown', 'updated', 'shown again'][step],
              JSON.stringify(as[off]), JSON.stringify(rows[off])].join(' | '));
          });
        }
      }
    }
    return out;
  })(${JSON.stringify(ids)})`) as Promise<string[]>;
  const got = await look(HIDDEN_CASES);
  // Fonts slow enough that a glimpse of the graphic is over before they land.
  await page.route('**/fonts/*.woff2*', async (route) => {
    await new Promise((r) => setTimeout(r, 300));
    await route.continue();
  });
  got.push(...await look({ gt03: ['hidden before its fonts are in'], qz01: ['hidden before its fonts are in'] }));
  expect(got, 'Loaded before it was shown, a staged graphic kept different room for its words (the ' +
    'first number list is the graphic loaded on the page: left, top, width, height, size, words from ' +
    'the middle). The calibration has to wait for the page: STAGE_DRAWN_JS in stageFit.ts.').toEqual([]);
});

// THE SAME WORDS GIVE THE SAME PANEL, WHENEVER THEY ARRIVE (#5140). A value sent with the page (OGraf's
// load(), a web page file's own values, an output opened again) used to be measured as if it were the
// design, so a long text kept its full size and took more rows, and no later update put it right. The
// panel is also only as tall as its words need, up to its drawn room, so a short text must not find
// what the one before it left. `saved` is a graphic with each opening of the runtime published before.
const ARRIVALS: Record<string, string> = {
  card35: 'a card of text lines', card80: 'two columns of text', card23: 'a line in the middle left empty',
  al01: 'tiles as tall as the panel', sb01: 'names beside a score', sb05: 'a strip that keeps its height',
  sb22: 'four long names go two by two', qz01: 'a board of rows', qz13: 'an answer count above the panel',
  pl11: 'rows with a column of figures', st02: 'a table that keeps its height', tt02: 'a table that keeps its height', rs01: 'a board whose rows take a size of their own', ig02: 'rows built from a list',
  gt04: 'a badge that floats', pi03: 'a line emptied after a long text', lb02: 'tiles closed by a class',
};
test('the same words give the same panel whenever they arrive', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const openings = ['2026-12-23', '2026-12-24'].map((day) => readFileSync(new URL(`../scripts/fixtures/stage-fit/head-${day}.txt`, import.meta.url), 'utf8'));
  const { off, heights } = await page.evaluate(async ({ ids, openings }) => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const { variantById } = await __noacgImport('/src/templates/catalog.ts') as any;
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts') as any;
    const fit = await __noacgImport('/src/templates/shared/stageFit.ts') as any;
    const LONG = ' of the Wisniewska Konstantinopolitan Federation';
    const off: string[] = [], heights: Record<string, Record<string, number>> = {};
    const one = async (id: string) => {
      const template = variantById(id).create({});
      // qz01's own question takes two rows here and one where the face is hinted narrower; this one always takes two.
      if (id === 'qz01') {
        const asked = template.fields[0].value;
        template.fields[0].value = asked + ' Look at the night sky';
        template.html = template.html.split(asked).join(template.fields[0].value);
      }
      const wordy = template.fields.filter((f: any) => /^text/.test(f.ftype) && /[a-z]{2}/i.test(f.value));
      const values = (kind: string) => JSON.stringify(Object.fromEntries([
        ...wordy.map((f: any, i: number) => [f.field, kind === 'long' ? f.value.replace(/^[^|·,\n]+/, (m: string) => m + LONG)
          : kind === 'short' ? (f.ftype === 'textarea' ? f.value : f.value.split(' ')[0])
          : kind === 'gaps' ? (i % 2 && f.ftype !== 'textarea' ? '' : f.value) : f.value]),
        ...template.fields.filter((f: any) => f.title === 'Answers shown').map((f: any) => [f.field, kind === 'short' ? '3' : f.value]),
      ]));
      const settled = async (win: any) => { for (let i = 0; i < 2; i++) { await win.document.fonts.ready; await new Promise((r) => setTimeout(r, 20)); } };
      const open = async (js: string, early?: string) => {
        const frame = document.createElement('iframe');
        frame.style.cssText = 'position:fixed;left:0;top:0;border:0;width:1920px;height:1080px';
        await new Promise<void>((res) => { frame.onload = () => { if (early) (frame.contentWindow as any).update(early); res(); }; frame.srcdoc = composeDocument({ ...template, js }); document.body.appendChild(frame); });
        await settled(frame.contentWindow);
        return frame;
      };
      const read = (win: any) => [...win.document.body.querySelectorAll('*')].filter((el: any) => el.offsetWidth && !win.stageFitBoxes().every((b: any) => !b.contains(el))).map((el: any) =>
        [(el.id || el.className) + '', el.offsetWidth, el.offsetHeight, el.children.length ? 0 : parseFloat(win.getComputedStyle(el).fontSize)]);
      const same = (what: string, want: any[], got: any[]) => {
        const at = want.findIndex((row, i) => !got[i] || row[0] !== got[i][0] || [1, 2, 3].some((k) => Math.abs(row[k] - got[i][k]) > 1));
        if (at >= 0 || want.length !== got.length) off.push([id, what, JSON.stringify(want[at]), 'became', JSON.stringify(got[at])].join(' '));
      };
      const kinds = ['own', 'long', 'short', 'gaps'], want: Record<string, any[]> = {};
      heights[id] = {};
      for (const kind of kinds) {
        const frame = await open(template.js), win = frame.contentWindow as any;
        want.drawn = read(win); heights[id].drawn = win.stageFitBoxes()[0].offsetHeight;
        win.update(values(kind)); await settled(win);
        want[kind] = read(win); heights[id][kind] = win.stageFitBoxes()[0].offsetHeight;
        frame.remove();
      }
      const readyV2 = fit.STAGE_READY_V1.replace('then(function () {\n', 'then(function stageCalibrate() {\n    if (stageHoldForPage(stageCalibrate)) return;\n');
      const saved = [[fit.STAGE_FIT_HEAD_V1, fit.STAGE_READY_V1], ...openings.map((head) => [head, readyV2])]
        .map(([head, ready]) => template.js.split(fit.STAGE_FIT_HEAD).join(head).split(fit.STAGE_READY).join(ready));
      for (const kind of kinds) for (const [made, js] of [['new', template.js], ...(kind === 'long' ? saved.map((js, i) => ['saved ' + i, js]) : [])]) {
        const frame = await open(js, values(kind)), win = frame.contentWindow as any;
        // The design's own words sent with the page are the page as drawn, which is what the studio shows.
        same(`${kind}, sent with the page (${made})`, want[kind === 'own' ? 'drawn' : kind], read(win));
        if (win.document.querySelectorAll('[id="f0"]').length > 1) off.push(id + ' left the design\'s copy on the page');
        if (made === 'new') for (const next of kinds) {
          win.update(values(kind)); await settled(win);
          win.update(values(next)); await settled(win);
          same(`${next} after ${kind}`, want[next], read(win));
          win.noacgSnap(win.noacgMachineState().groups); win.update(values(next)); await settled(win);
          same(`${next} after a snap`, want[next], read(win));
        }
        frame.remove();
      }
    };
    const left = [...ids];
    await Promise.all([0, 1, 2, 3].map(async () => { while (left.length) await one(left.shift()!); }));
    return { off, heights };
  }, { ids: Object.keys(ARRIVALS), openings });
  expect(off, 'A panel depends on when its words came, or on the words before them (STAGE_DRAWN_JS in stageFit.ts).').toEqual([]);
  expect(heights.qz01.short, 'qz01: a short question makes a lower panel').toBeLessThan(heights.qz01.own - 20);
  for (const id of ['card35', 'card80', 'card23']) {
    expect(Math.abs(heights[id].own - heights[id].drawn), `${id}: the design's own words sent later leave it as drawn`).toBeLessThanOrEqual(1);
    expect(heights[id].short, `${id}: a short text makes a lower panel`).toBeLessThan(heights[id].own - 20);
    expect(heights[id].gaps, `${id}: a line left empty closes up`).toBeLessThan(heights[id].own - 20);
    // The small lines of these cards are at the smallest legible size already, so there a long text grows.
    expect(heights[id].long, `${id}: a long text never makes a lower panel`).toBeGreaterThanOrEqual(heights[id].own);
  }
  // A strip on air all match keeps its height exactly. A table's rows are built again, a few pixels off, but never a row.
  for (const [id, off] of Object.entries({ sb05: 1, st02: 19, tt02: 19 })) for (const kind of ['short', 'gaps']) {
    expect(Math.abs(heights[id][kind] - heights[id].own), `${id}: keeps its height with ${kind} words`).toBeLessThanOrEqual(off);
  }
});

// THE SCRIPTS OF AN SPX PACKAGE ARE FILES OF THEIR OWN, and there the fonts are "ready" before the body is
// parsed. The calibration then found no lines, and every one was held to one row: 56 designs showed
// their own example text smaller than drawn (#5142). And a measurement that fails must leave the
// operator's panel on the page, with nothing of the design's copy.
test('fonts that are ready before the body, and a measurement that fails, keep the drawn sizes', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const got = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts') as any;
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts') as any;
    const out: Record<string, unknown[]> = {};
    const size = (win: any, el: any) => Math.round(parseFloat(win.getComputedStyle(el).fontSize) * 10) / 10;
    for (const id of ['qz01', 'card35', 'ig02']) {
      const template = variantById(id).create({});
      const whole = composeDocument(template) as string;
      const at = whole.indexOf(template.js.slice(0, 200)), start = whole.lastIndexOf('<script', at);
      if (at < 0) throw new Error(id + ': the template script was not found in the document');
      // The promise those pages get: resolved while the head is still being read, and the real one later.
      const soon = `<script>(() => { const real = document.fonts.ready;
        Object.defineProperty(document.fonts, 'ready', { get: () => document.readyState === 'loading' ? Promise.resolve() : real }); })()</` + 'script>';
      const sizes = async (html: string, run?: (win: any) => void) => {
        const frame = document.createElement('iframe');
        frame.style.cssText = 'position:fixed;left:0;top:0;border:0;width:1920px;height:1080px';
        await new Promise<void>((res) => { frame.onload = () => { run?.(frame.contentWindow); res(); }; frame.srcdoc = html; document.body.appendChild(frame); });
        const win = frame.contentWindow as any;
        for (let i = 0; i < 2; i++) { await win.document.fonts.ready; await new Promise((r) => setTimeout(r, 30)); }
        const f0 = win.document.querySelectorAll('[id="f0"]');
        const box = win.stageFitBoxes()[0];
        const read = [f0.length, f0[0].textContent.slice(0, 12), win.stageCalibrated, box.style.visibility, box.offsetHeight,
          Math.min(...[...box.querySelectorAll('*')].filter((el: any) => !el.children.length && el.offsetWidth && el.textContent.trim().length > 60).map((el) => size(win, el)))];
        frame.remove();
        return read;
      };
      const long = 'Sent with the page and far too long for the room of any line that was drawn here, which is why it has to get smaller to stay inside';
      const early = (win: any) => win.update(JSON.stringify(Object.fromEntries(template.fields.filter((f: any) => /^text/.test(f.ftype) && f.value.length > 3)
        .map((f: any) => [f.field, f.ftype === 'textarea' ? f.value.split('\n').concat(f.value.split('\n')).map((l: string) => l.replace(/^[^|]+/, long)).join('\n') : long]))));
      out[id] = [
        await sizes(whole),
        await sizes(whole.slice(0, start) + soon + whole.slice(start)),
        await sizes(whole, early),
        await sizes(whole, (win) => { win.stageLayRowsOut = () => { win.stageLayRowsOut = () => {}; throw new Error('a measurement that fails'); }; early(win); }),
      ];
    }
    return out;
  });
  for (const [id, [whole, files, sent, failed]] of Object.entries(got) as [string, unknown[][]][]) {
    expect(files, `${id}: the example text with the fonts ready before the body`).toEqual(whole);
    // The reserves it falls back to are those of the substitute face, so a row's height apart is right.
    expect(failed.slice(0, 4), `${id}: a measurement that fails`).toEqual(sent.slice(0, 4));
    expect(failed[5], `${id}: the long words are fitted all the same`).toBe(sent[5]);
    expect(Math.abs(Number(failed[4]) - Number(sent[4])), `${id}: in the design's rows, not one each`).toBeLessThan(60);
    expect(sent.slice(0, 4), id).toEqual([1, 'Sent with th', true, '']);
  }
});
