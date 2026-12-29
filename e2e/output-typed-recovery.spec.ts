// TYPED OGRAF DATA THROUGH AN OUTPUT'S RELOAD (docs/work-specs/playout-ograf-contract/spec.md,
// E1.2b: AC-2's output replay, baseline and renderer part, AC-3's mixed-version output part). The
// real /output shell with its real boot, stage and graphic documents on the numbered log
// (protocol 2); only the backend is stood in for, as in output-ready.spec.ts. Each graphic's own
// update() writes what it was sent, value by value with its JSON type, so what is read here is
// what the renderer's browser host received and painted, never a mock of it.
// covers: src/output/main.ts, src/output/lateness.ts, src/output/stage.ts, src/control/outputRecovery.ts, src/model/ografTyped.ts

import { test, expect, type Page, type Route } from '@playwright/test';
import { standInBackendConfig } from './_backend';
import { playFor } from './_clock';
import { OGRAF_STANDARD } from '../src/model/ografTyped';

const BACKEND = 'https://typed.supabase.test';
const RESOLUTION = { width: 1920, height: 1080, label: '1080p' };
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
};
const EPOCH = '00000000-0000-4000-8000-0000000000e1';
const LOOK = { v: 1, frame: { dx: 1270, dy: 0, s: 0.95, ox: 530, oy: 961 } };

/** A graphic with no state machine: update() writes each value as `name=type:json`, play and next
 *  count its entrance and steps, so its document shows the data and the step it holds. */
const probe = (key: string, layer: number, reports = false, slow = false) => ({
  key,
  // `slow`: a picture the stand-in answers late, so the document takes that long to load.
  html: '<div id="v"></div><div id="s">off</div>' + (slow ? `<img src="${BACKEND}/slow.png" alt="">` : ''),
  css: '',
  js: [
    'var steps = 0;',
    "window.update = function (d) { var o = JSON.parse(d); var k = Object.keys(o); if (!k.length) return;",
    "  document.getElementById('v').textContent = k.map(function (n) { return n + '=' + typeof o[n] + ':' + JSON.stringify(o[n]); }).join(' '); };",
    "window.play = function () { steps = 0; document.getElementById('s').textContent = 'step 0'; };",
    "window.next = function () { steps += 1; document.getElementById('s').textContent = 'step ' + steps; };",
    // The frame is sandboxed, so a spec reads what it paints from what it posts: its own off-air
    // opacity and its step, every animation frame.
    ...(reports
      ? ["window.noacgSnap = function () { document.getElementById('s').textContent = 'step 0'; };",
         "(function tick() { parent.postMessage({ type: 'probe-paint', key: " + JSON.stringify(key) + ", op: document.documentElement.style.getPropertyValue('opacity'), s: document.getElementById('s').textContent }, '*'); requestAnimationFrame(tick); })();"]
      : []),
  ].join('\n'),
  assets: [],
  resolution: RESOLUTION,
  fps: 50,
  layer,
});

/** A 1x1 transparent PNG. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

const envelope = (values: Record<string, unknown>, v = 1) => ({ v, kind: 'values', standard: OGRAF_STANDARD.commit, schema: 'schema-hash', values });
const TYPED = envelope({ f0: 'Anna', f1: 2, f2: true, f3: { team: ['A', 'B'] } });
const SHOWN = 'f0=string:"Anna" f1=number:2 f2=boolean:true f3=object:{"team":["A","B"]}';

type Row = { id: number; seq: number; graphic: string; msg: Record<string, unknown>; created_at: string };
const at = '2026-10-27T10:00:00.000Z';
const row = (seq: number, graphic: string, msg: Record<string, unknown>): Row => ({ id: 1000 + seq, seq, graphic, msg, created_at: at });

interface Backend {
  /** Every report the output wrote, in order. */
  reports: { graphic: string; data: unknown; state: Record<string, unknown> | null; seq: number }[];
  /** Every tail read, by its `after`. */
  tails: number[];
}

/** How the stand-in answers over time, on the page's own clock: a tail read held by its `after`, and how late the slow
 *  picture comes. `rows` may grow after the boot: the head follows it. */
interface Timing {
  tailDelayMs?: (after: number) => number;
  /** A tail read that fails (503) while this says so, by ms since the first tail read. */
  tailFails?: (sinceFirstMs: number) => boolean;
  slowMs?: number;
}

/** Wait `ms` of the page's time, which a test may play on (`sampleFacts`). */
const inPageTime = (page: Page, ms: number) => page.evaluate((wait) => new Promise<void>((resolve) => { setTimeout(resolve, wait); }), ms);

/** The stand-in backend: the numbered resolve with `live`, the numbered tail over `rows`, and the
 *  head saying which graphics are on air. */
async function standInBackend(page: Page, live: Record<string, unknown>, rows: Row[], on: string[], graphics = [probe('Strap', 20), probe('Bug', 30)], timing: Timing = {}): Promise<Backend> {
  const seen: Backend = { reports: [], tails: [] };
  let firstTail: number | undefined;
  const head = () => ({ seq: rows.length ? rows[rows.length - 1].seq : 0, graphics: Object.fromEntries(on.map((g) => [g, { on: true }])) });
  await standInBackendConfig(page, BACKEND);
  await page.route(`${BACKEND}/**`, async (route: Route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(req.url()).pathname;
    if (path === '/slow.js') {
      // A script the parser waits for: the document is not even parsed until it comes.
      await inPageTime(page, timing.slowMs ?? 1_500);
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/javascript' }, body: '/* slow */' });
    }
    if (path === '/slow.png') {
      await inPageTime(page, timing.slowMs ?? 1_500);
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'image/png' }, body: PIXEL });
    }
    const json = (body: unknown) => route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (path.endsWith('/rpc/control_output_resolve')) {
      return json({
        id: '00000000-0000-4000-8000-0000000000e2',
        title: 'Typed Probe',
        output: { v: 1, resolution: RESOLUTION, graphics, cues: [], ver: { n: 4, at, h: 'abcdef0123456789', g: {} } },
        live,
        last_event_id: 0,
        epoch: EPOCH,
        legacy: false,
      });
    }
    if (path.endsWith('/rpc/control_output_tail_seq')) {
      const after = Number((req.postDataJSON() as { p_after?: number }).p_after ?? 0);
      seen.tails.push(after);
      const now = await page.evaluate(() => Date.now());
      firstTail ??= now;
      if (timing.tailFails?.(now - firstTail)) return route.fulfill({ status: 503, headers: CORS, body: 'down' });
      const hold = timing.tailDelayMs?.(after) ?? 0;
      if (hold) await inPageTime(page, hold);
      return json({ epoch: EPOCH, rows: rows.filter((r) => r.seq > after).slice(0, 500), head: head() });
    }
    if (path.endsWith('/rpc/control_output_report_seq')) {
      const b = req.postDataJSON() as { p_graphic: string; p_data: unknown; p_state: Record<string, unknown> | null; p_seq: number };
      seen.reports.push({ graphic: b.p_graphic, data: b.p_data, state: b.p_state, seq: b.p_seq });
      return json(null);
    }
    return json([]);
  });
  return seen;
}

const doc = (page: Page, key: string) => page.frameLocator(`iframe[title="${key}"]`);
type LiveWindow = { __noacgLive?: { ready: () => unknown } };
const readyOf = (page: Page) => page.evaluate(() => JSON.stringify((window as LiveWindow).__noacgLive?.ready() ?? null));

test('a typed graphic no report banks comes back with its values, types and step from below a long log, and then banks them', async ({ page }) => {
  // Issue #1762: the Strap's first Take ever was typed (seq 1-3), on an output that never reported
  // typed data, and the Bug reported after 1200 rows of its own: the boot follows from the Bug's
  // report, three tail pages above the Take, so only the log below it holds the Strap's values.
  const rows: Row[] = [
    row(1, 'Strap', { t: 'update', data: {}, typed: TYPED }),
    row(2, 'Strap', { t: 'play' }),
    row(3, 'Strap', { t: 'next' }),
  ];
  for (let seq = 4; seq <= 1203; seq += 1) rows.push(row(seq, 'Bug', { t: 'update', data: { f0: `bug ${seq}` } }));
  rows.push(row(1204, 'Strap', { t: 'next' }));
  const backend = await standInBackend(page, { Bug: { data: { f0: 'bug 1203' }, event: 2203, seq: 1203 } }, rows, ['Strap', 'Bug']);

  await page.goto('/output?production=typed-probe');
  await expect(doc(page, 'Strap').locator('#v')).toHaveText(SHOWN, { timeout: 30_000 });
  await expect(doc(page, 'Strap').locator('#s')).toHaveText('step 2');
  await expect(doc(page, 'Bug').locator('#v')).toHaveText('f0=string:"bug 1203"');
  // The log below the reports was read for it, page by page up to the Bug's report.
  expect(backend.tails).toEqual(expect.arrayContaining([0, 500, 1000]));

  // And it reports now: its envelope as it came and its steps, with no native data.
  await expect.poll(() => backend.reports.find((r) => r.graphic === 'Strap') ?? null, { timeout: 15_000 }).not.toBeNull();
  const report = backend.reports.find((r) => r.graphic === 'Strap')!;
  expect(report.data).toEqual({});
  expect(report.state).toMatchObject({ typed: TYPED, steps: 2, on: true });
  expect(report.seq).toBe(1204);
});

test('boot reads below the bank for a native direct Take with no report or published cue (#1771)', async ({ page }) => {
  const rows = [
    row(1, 'Strap', { t: 'update', data: { f0: 'Direct name' } }),
    row(2, 'Strap', { t: 'play' }),
    row(3, 'Strap', { t: 'cue', cue: 'direct-strap', direct: true }),
  ];
  for (let seq = 4; seq <= 501; seq += 1) rows.push(row(seq, 'Bug', { t: 'update', data: { f0: 'Banked' } }));
  const live = { Bug: { data: { f0: 'Banked' }, event: 1501, seq: 501 } };
  const backend = await standInBackend(page, live, rows, ['Strap', 'Bug']);
  await page.goto('/output?production=typed-probe&debug=1');

  await expect(page.locator('pre')).toContainText('back on air');
  expect(backend.tails.slice(0, 3), 'the boot reads above the bank, then the two pages below it').toEqual([501, 0, 500]);
  await expect(doc(page, 'Strap').locator('#v')).toHaveText('f0=string:"Direct name"');
  await expect(doc(page, 'Strap').locator('#s')).toHaveText('step 0');
});

test('a typed report is the baseline: its envelope, steps and place come back exactly, the rows after it on top, a native graphic beside it as before', async ({ page }) => {
  const live = {
    Strap: { data: {}, state: { appearance: LOOK, typed: TYPED, steps: 2 }, event: 1010, seq: 10 },
    Bug: { data: { f0: 'NATIVE' }, state: { appearance: LOOK }, event: 1010, seq: 10 },
  };
  const rows = [
    // Before the reports: neither replays.
    row(8, 'Strap', { t: 'update', data: {}, typed: envelope({ f0: 'Older', f1: 1, f2: false, f3: {} }) }),
    row(9, 'Bug', { t: 'update', data: { f0: 'OLDER' } }),
    // After them.
    row(11, 'Strap', { t: 'next' }),
  ];
  const backend = await standInBackend(page, live, rows, ['Strap', 'Bug']);
  await page.goto('/output?production=typed-probe');

  await expect(doc(page, 'Strap').locator('#v')).toHaveText(SHOWN, { timeout: 30_000 });
  await expect(doc(page, 'Strap').locator('#s')).toHaveText('step 3');
  // Every graphic on air has a report: nothing below them is read.
  expect(backend.tails.every((after) => after >= 10), JSON.stringify(backend.tails)).toBe(true);
  await expect(doc(page, 'Bug').locator('#v')).toHaveText('f0=string:"NATIVE"');
  // Rule 4: the place each report says was applied, typed and native alike.
  for (const key of ['Strap', 'Bug']) await expect(page.locator(`iframe[title="${key}"]`)).toHaveAttribute('data-appearance', JSON.stringify(LOOK));
  // A boot is no new Take: the entrance is the recovery's own, not a counted play.
  await expect(page.locator('body')).toHaveAttribute('data-plays', '0');
});

test('a native graphic with no pose comes back on the step it stood on, and its reports count its steps', async ({ page }) => {
  // A hand-written template has no state machine, so its report carries no pose: an output that
  // reloaded during a match's second step came back on its first, beside another output on its second.
  const live = {
    Strap: { data: { f0: 'MAPS' }, state: { steps: 1 }, event: 1010, seq: 10 },
    // An output from before reports counted steps wrote this one: played in, as it always was.
    Bug: { data: { f0: 'OLDER' }, state: null, event: 1010, seq: 10 },
  };
  const rows = [row(8, 'Strap', { t: 'play' }), row(9, 'Strap', { t: 'next' }), row(10, 'Bug', { t: 'play' }), row(11, 'Strap', { t: 'next' })];
  const backend = await standInBackend(page, live, rows, ['Strap', 'Bug']);
  await page.goto('/output?production=typed-probe');

  await expect(doc(page, 'Strap').locator('#v')).toHaveText('f0=string:"MAPS"', { timeout: 30_000 });
  await expect(doc(page, 'Strap').locator('#s')).toHaveText('step 2');
  await expect(doc(page, 'Bug').locator('#s')).toHaveText('step 0');
  await expect.poll(() => backend.reports.filter((r) => r.graphic === 'Strap').at(-1)?.state?.steps, { timeout: 15_000 }).toBe(2);
});

test('an envelope this output cannot read is refused with its reason, last good stays on air, and native graphics keep airing', async ({ page }) => {
  // The mixed-version case seen from the output: an envelope of a later version is what an older
  // output meets from a newer page. Here it is a row after a good typed baseline, and a report
  // banking one on a graphic of its own.
  const live = {
    Strap: { data: {}, state: { typed: TYPED, steps: 0 }, event: 1010, seq: 10 },
    Bug: { data: {}, state: { typed: envelope({ f0: 'Later' }, 2), steps: 0 }, event: 1010, seq: 10 },
  };
  const rows = [
    row(11, 'Strap', { t: 'update', data: {}, typed: envelope({ f0: 'Newer' }, 2) }),
    row(12, 'Strap', { t: 'next' }),
    row(13, 'Bug', { t: 'stop' }),
    row(14, 'Bug', { t: 'update', data: { f0: 'NATIVE AGAIN' } }),
    row(15, 'Bug', { t: 'play' }),
  ];
  await standInBackend(page, live, rows, ['Strap', 'Bug']);
  await page.goto('/output?production=typed-probe');

  // The Bug's later envelope was refused and held; its native Take then aired.
  await expect(doc(page, 'Bug').locator('#v')).toHaveText('f0=string:"NATIVE AGAIN"', { timeout: 30_000 });
  await expect(doc(page, 'Bug').locator('#s')).toHaveText('step 0');
  // The Strap keeps its last good values, and its refused Take's entrance never ran over them.
  await expect(doc(page, 'Strap').locator('#v')).toHaveText(SHOWN);
  await expect(doc(page, 'Strap').locator('#s')).toHaveText('step 0');
  await expect.poll(() => readyOf(page), { timeout: 15_000 }).toContain('cannot read this command');
  expect(await readyOf(page)).toContain('Strap');
  await expect(page.locator('body')).toHaveAttribute('data-plays', '1');
});

test('boot keeps an unreadable held graphic off even when the head says it was on air (#1771)', async ({ page }) => {
  const live = {
    Strap: { data: {}, state: { typed: envelope({ f0: 'Later' }, 2), steps: 0, on: true }, event: 1010, seq: 10 },
    Bug: { data: { f0: 'Banked' }, event: 1010, seq: 10 },
  };
  const rows = [row(10, 'Bug', { t: 'update', data: { f0: 'Banked' } })];
  await standInBackend(page, live, rows, ['Strap', 'Bug']);
  await page.goto('/output?production=typed-probe&debug=1');

  await expect(page.locator('pre')).toContainText('back on air');
  await expect(doc(page, 'Bug').locator('#s')).toHaveText('step 0');
  const ready = await readyOf(page);
  expect(ready).toContain('cannot read this command');
  expect(ready).toContain('Strap');
  await expect(doc(page, 'Strap').locator('#s')).toHaveText('off');
});

test('by row id (protocol 1, no log head), a typed report puts its graphic back on air at its step', async ({ page }) => {
  // A server without the numbered log, or a renderer that fell back to row ids: no head says what is
  // on air, and the Take is older than the report, so the report's own `on` is the only word.
  await standInBackendConfig(page, BACKEND);
  await page.route(`${BACKEND}/**`, async (route: Route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/rpc/control_output_resolve')) {
      return route.fulfill({ status: 404, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ code: 'PGRST202', details: null, hint: null, message: 'Could not find the function' }) });
    }
    const body = path.endsWith('/rpc/control_output_by_slug')
      ? [{
          id: '00000000-0000-4000-8000-0000000000e3',
          title: 'Typed Probe',
          output: { v: 1, resolution: RESOLUTION, graphics: [probe('Strap', 20), probe('Bug', 30)], cues: [], ver: { n: 4, at, h: 'abcdef0123456789', g: {} } },
          live: {
            Strap: { data: {}, state: { typed: TYPED, steps: 1, on: true }, event: 10 },
            Bug: { data: {}, state: { typed: envelope({ f0: 'Off' }), steps: 0, on: false }, event: 10 },
          },
          last_event_id: 10,
        }]
      : [];
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  });
  await page.goto('/output?production=typed-probe');
  await expect(doc(page, 'Strap').locator('#v')).toHaveText(SHOWN, { timeout: 30_000 });
  await expect(doc(page, 'Strap').locator('#s')).toHaveText('step 1');
  // A typed graphic its report says was off keeps its values and stays off.
  await expect(doc(page, 'Bug').locator('#v')).toHaveText('f0=string:"Off"');
  await expect(doc(page, 'Bug').locator('#s')).toHaveText('off');
});

/** Every animation frame from the first script on: what the run report says of the Strap's Take
 *  (`ranFor`, G2 section 1) and whether the Strap's own document has painted it on air. */
async function sampleRunAndPaint(page: Page) {
  await page.addInitScript(() => {
    if (window.top !== window) return;
    type Sample = { ran: number | null; onAir: boolean; t: number; held: number; p: number | null; w?: string | 0; b?: string; eb?: string };
    const samples: Sample[] = [];
    (window as unknown as { __samples: Sample[] }).__samples = samples;
    let paint: { op: string; s: string } | null = null;
    window.addEventListener('message', (ev) => {
      if (ev.data && ev.data.type === 'probe-paint' && ev.data.key === 'Strap') paint = { op: ev.data.op, s: ev.data.s };
    });
    const tick = (t: number) => {
      const live = (window as unknown as { __noacgLive?: { entry: () => { ready?: { b?: string; run?: { p: number; h: Record<string, [number]>; w?: string | 0; b?: string } } } } }).__noacgLive;
      const ready = live?.entry().ready;
      const run = ready?.run;
      const frame = document.querySelector('iframe[title="Strap"]');
      const onAir = !!paint && paint.op !== '0' && paint.s === 'step 0' && !!frame && getComputedStyle(frame).visibility !== 'hidden';
      samples.push({ ran: run ? (run.h.Strap ? run.h.Strap[0] - 1 : run.p) : null, onAir, t, held: run ? Object.keys(run.h).length : 0, p: run ? run.p : null, w: run?.w, b: run?.b, eb: ready?.b });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

type RunSample = { ran: number | null; onAir: boolean; t: number; held: number; p: number | null; w?: string | 0; b?: string; eb?: string };
/** Wait for the picture and the report, then: the report reached the Take no earlier than the
 *  picture (the frame says what it painted by a message, a few frames late on a busy runner;
 *  without the fix the report ran ahead by 0.6 s or more), and the window was really sampled. */
async function expectRunNotBeforePaint(page: Page, take: number) {
  const read = () => page.evaluate(() => (window as unknown as { __samples: RunSample[] }).__samples);
  await expect.poll(async () => (await read()).some((s) => s.onAir), { timeout: 30_000 }).toBe(true);
  await expect.poll(async () => (await read()).at(-1)?.ran ?? null, { timeout: 15_000 }).toBeGreaterThanOrEqual(take);
  const samples = await read();
  const ran = samples.find((s) => s.ran !== null && s.ran >= take);
  const drawn = samples.find((s) => s.onAir);
  expect(ran && drawn, JSON.stringify({ ran, drawn })).toBeTruthy();
  expect(ran!.t, 'the Take was reported run before its picture was on air').toBeGreaterThanOrEqual(drawn!.t - 250);
  expect(samples.filter((s) => s.ran !== null && !s.onAir).length).toBeGreaterThan(10);
}

test('a Take held when the output reloads is not reported run until its graphic is back on air (#2604)', async ({ page }) => {
  // The phase 9 hardware check: a Take no output had run yet, then the output reloaded. The boot
  // replays it off air and comes back once it stands still; the run report it gives the production
  // page must not reach the Take before the picture does, or the light turns green early.
  await sampleRunAndPaint(page);
  const rows = [row(1, 'Strap', { t: 'update', data: { f0: 'Held' } }), row(2, 'Strap', { t: 'play' })];
  await standInBackend(page, {}, rows, ['Strap'], [probe('Strap', 20, true)]);
  await page.goto('/output?production=typed-probe');
  await expectRunNotBeforePaint(page, 2);
});

test('a restarted output says it is settled only once its restored graphic is on air (#2608)', async ({ page }) => {
  // G2 section 4a, M2: the boot carries one mark in its entry and its report, and `w` stays a wait
  // tag until the boot has read what to put back and the Strap is drawn; the page turns green on
  // `w` 0 alone, so a 0 before the picture is the early green this fix removes.
  await sampleRunAndPaint(page);
  const rows = [row(1, 'Strap', { t: 'update', data: { f0: 'Held' } }), row(2, 'Strap', { t: 'play' })];
  await standInBackend(page, {}, rows, ['Strap'], [probe('Strap', 20, true)]);
  await page.goto('/output?production=typed-probe');
  const read = () => page.evaluate(() => (window as unknown as { __samples: RunSample[] }).__samples);
  await expect.poll(async () => (await read()).at(-1)?.w ?? null, { timeout: 30_000 }).toBe(0);
  const samples = (await read()).filter((s) => s.w !== undefined);
  const settled = samples.find((s) => s.w === 0);
  const drawn = samples.find((s) => s.onAir);
  expect(settled && drawn, JSON.stringify({ settled, drawn })).toBeTruthy();
  expect(settled!.t, 'the output said settled before its picture was on air').toBeGreaterThanOrEqual(drawn!.t - 250);
  expect(samples.filter((s) => s.w !== 0).length, 'the wait was really sampled').toBeGreaterThan(10);
  const marks = new Set(samples.flatMap((s) => [s.b, s.eb]));
  expect(marks.size, 'one boot mark in the entry and every report').toBe(1);
});

test('a graphic put back from another output\'s report is not reported run until its frame has drawn it (#2604)', async ({ page }) => {
  // The other half of the hardware case: another output ran the Take and reported it, so the
  // reloaded output restores the graphic from that report (its pose) and replays nothing; its
  // cursor already covers the Take before the frame has drawn anything.
  await sampleRunAndPaint(page);
  const rows = [row(1, 'Strap', { t: 'update', data: { f0: 'Held' } }), row(2, 'Strap', { t: 'play' })];
  const live = { Strap: { data: { f0: 'Held' }, state: { groups: { main: 'in' } }, event: 1002, seq: 2 } };
  await standInBackend(page, live, rows, ['Strap'], [probe('Strap', 20, true, true)]);
  await page.goto('/output?production=typed-probe');
  await expectRunNotBeforePaint(page, 2);
});

test('on a restart of a large production only what is on air waits for its frame (#2604)', async ({ page }) => {
  // Thirteen more graphics, off air, with reports of their data and frames as slow as the Strap's,
  // and rows of their own the boot reads but does not replay (inside their reports): nothing of
  // them is on air, so they do not wait. Past twelve waiting entries the report's cursor would drop
  // to 0 (`listed`), and every owed command would read as not received.
  await sampleRunAndPaint(page);
  const others = Array.from({ length: 13 }, (_, i) => `G${i + 1}`);
  const rows = [row(1, 'Strap', { t: 'update', data: { f0: 'Held' } }), row(2, 'Strap', { t: 'play' })];
  others.forEach((key, i) => rows.push(row(3 + i, key, { t: 'update', data: { f0: key } })));
  const live: Record<string, unknown> = { Strap: { data: { f0: 'Held' }, state: { groups: { main: 'in' } }, event: 1002, seq: 2 } };
  for (const key of others) live[key] = { data: { f0: key }, event: 1015, seq: 15 };
  await standInBackend(page, live, rows, ['Strap'], [probe('Strap', 20, true, true), ...others.map((key, i) => probe(key, 30 + i, false, true))]);
  await page.goto('/output?production=typed-probe');
  await expectRunNotBeforePaint(page, 2);
  const samples = await page.evaluate(() => (window as unknown as { __samples: RunSample[] }).__samples);
  // Once the boot knows what it put back, the Strap alone waits, and the cursor is not lowered.
  const waiting = samples.filter((s) => s.ran !== null && s.ran < 2 && !s.onAir);
  const last = waiting[waiting.length - 1];
  expect(last && last.held, JSON.stringify(waiting.slice(-3))).toBe(1);
  expect(last.p, 'the cursor while the Strap waits').toBeGreaterThanOrEqual(15);
});

// ── G2 section 4a (#2608): the settled fact the output says, over time. ───────────────────────

/** A picture holds a frame back only briefly (a parsed document releases itself), so a slow frame
 *  waits for a script before it can even parse: it loads only when the stand-in answers it. */
const slowFrame = (key: string, layer: number) => {
  const g = probe(key, layer);
  return { ...g, html: `<script src="${BACKEND}/slow.js"></script>` + g.html };
};

type Fact = { t: number; w: string | 0 | null; k: string | null; y: string | null; wa: number | null };
/** Every animation frame from the first script on: the settled fact in the output's own entry. The
 *  page runs on an installed clock from here, so `settledAt` plays the long waits instead of sitting
 *  through them. */
async function sampleFacts(page: Page) {
  await page.clock.install();
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const facts: { t: number; w: string | 0 | null; k: string | null; y: string | null; wa: number | null }[] = [];
    (window as unknown as { __facts: typeof facts }).__facts = facts;
    const tick = (t: number) => {
      const live = (window as unknown as { __noacgLive?: { entry: () => { ready?: { run?: { w?: string | 0; k?: string; y?: string; wa?: number } } } } }).__noacgLive;
      const run = live?.entry().ready?.run;
      const last = facts[facts.length - 1];
      const f = { t, w: run ? (run.w ?? null) : null, k: run?.k ?? null, y: run?.y ?? null, wa: run?.wa ?? null };
      // Only changes are kept: a long wait is thousands of frames.
      if (!last || last.w !== f.w || last.k !== f.k || last.y !== f.y || last.wa !== f.wa) facts.push(f);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
const factsOf = (page: Page) => page.evaluate(() => (window as unknown as { __facts: Fact[] }).__facts);
const settledAt = async (page: Page, timeout: number) => {
  const settled = async () => (await factsOf(page)).at(-1)?.w ?? null;
  for (let played = 0; played < timeout && (await settled()) !== 0; played += 1_000) await playFor(page, 1_000);
  await expect.poll(settled).toBe(0);
  return factsOf(page);
};
/** The first fact at which the output said this, or null. */
const firstWhen = (facts: Fact[], test: (f: Fact) => boolean) => facts.find(test) ?? null;

test('a restart whose catch-up read is held 25 s waits placing, says it is late at 5 s, and is never failed (#2608)', async ({ page }) => {
  // G2 section 9: amber "Updating outputs" from 5 s (the output tells its age once as it passes),
  // never red before 60 s, green only once it has read and the Strap is back on air.
  test.setTimeout(90_000);
  await sampleFacts(page);
  const rows = [row(1, 'Strap', { t: 'update', data: { f0: 'Held' } }), row(2, 'Strap', { t: 'play' })];
  await standInBackend(page, {}, rows, ['Strap'], [probe('Strap', 20)], { tailDelayMs: (after) => (after === 0 ? 25_000 : 0) });
  await page.goto('/output?production=typed-probe');
  const facts = await settledAt(page, 60_000);
  const waiting = facts.filter((f) => f.w !== null && f.w !== 0);
  expect(waiting.length, JSON.stringify(facts.slice(0, 8))).toBeGreaterThan(0);
  expect(waiting.every((f) => f.k === 'placing'), JSON.stringify(waiting.filter((f) => f.k !== 'placing').slice(0, 3))).toBe(true);
  const told = firstWhen(facts, (f) => (f.wa ?? 0) >= 5_000);
  expect(told, 'the output said its wait passed 5 s').not.toBeNull();
  expect(told!.wa!).toBeLessThan(7_000);
  const done = firstWhen(facts, (f) => f.w === 0)!;
  expect(done.t, 'settled before the catch-up read came back').toBeGreaterThanOrEqual(25_000);
  await expect(doc(page, 'Strap').locator('#s')).toHaveText('step 0');
});

test('a restored graphic gets its 20 s from the boot\'s read, not from the boot\'s start (#2608, P1)', async ({ page }) => {
  // The catch-up read is held 25 s and the restored frame loads at 35 s: counted from the start it
  // would be failed `load` as the boot comes back; counted from the read it loads in time.
  test.setTimeout(90_000);
  await sampleFacts(page);
  const rows = [row(1, 'Strap', { t: 'update', data: { f0: 'Held' } }), row(2, 'Strap', { t: 'play' })];
  const live = { Strap: { data: { f0: 'Held' }, state: { groups: { main: 'in' } }, event: 1002, seq: 2 } };
  await standInBackend(page, live, rows, ['Strap'], [slowFrame('Strap', 20)], { tailDelayMs: (after) => (after === 2 ? 25_000 : 0), slowMs: 35_000 });
  await page.goto('/output?production=typed-probe');
  const facts = await settledAt(page, 70_000);
  expect(facts.filter((f) => f.k === 'failed'), JSON.stringify(facts.slice(0, 10))).toEqual([]);
  expect(firstWhen(facts, (f) => f.w === 0)!.t, 'settled before the frame loaded').toBeGreaterThanOrEqual(35_000);
});

test('a boot whose catch-up read fails is not settled until a read reaches the log (#2608)', async ({ page }) => {
  // M2: "the boot has read what to put back" means a read that came back. When every catch-up read
  // fails, the boot comes back on air with what it has, and the follow reads the log later; until
  // then the output says it is still waiting, never settled.
  test.setTimeout(110_000);
  await sampleFacts(page);
  const rows = [row(1, 'Strap', { t: 'update', data: { f0: 'Held' } }), row(2, 'Strap', { t: 'play' })];
  const backend = await standInBackend(page, {}, rows, ['Strap'], [probe('Strap', 20)], { tailFails: (ms) => ms < 20_000 });
  await page.goto('/output?production=typed-probe');
  const facts = await settledAt(page, 90_000);
  const done = firstWhen(facts, (f) => f.w === 0)!;
  expect(backend.tails.length, 'the catch-up read was retried').toBeGreaterThan(1);
  expect(done.t, 'settled before any read of the log came back').toBeGreaterThanOrEqual(20_000);
  await expect(doc(page, 'Strap').locator('#s')).toHaveText('step 0');
  // What it said at each touch, the moment an entry can go out: never settled before the rows the
  // follow read were applied (a frame sample cannot see a touch inside one task).
  const told = await page.evaluate(() => (window as unknown as { __noacgLive: { told: () => { p: number; w?: string | 0 }[] } }).__noacgLive.told());
  expect(told.some((f) => f.w === 0), 'it did tell a settled entry').toBe(true);
  expect(told.filter((f) => f.w === 0 && f.p < 2), JSON.stringify(told.slice(-6))).toEqual([]);
});

test('a boot whose second catch-up page is held 70 s is failed boot at 60 s, then waits again and settles (#2608)', async ({ page }) => {
  // G2 section 9 and M5: "it did not read what is on air in 60 s", red, and it clears to placing
  // and then green when the read comes after all.
  test.setTimeout(115_000);
  await sampleFacts(page);
  const rows = [row(1, 'Strap', { t: 'update', data: { f0: 'Held' } }), row(2, 'Strap', { t: 'play' })];
  for (let seq = 3; seq <= 620; seq += 1) rows.push(row(seq, 'Bug', { t: 'update', data: { f0: `bug ${seq}` } }));
  const backend = await standInBackend(page, {}, rows, ['Strap', 'Bug'], [probe('Strap', 20), probe('Bug', 30)], { tailDelayMs: (after) => (after === 500 ? 70_000 : 0) });
  await page.goto('/output?production=typed-probe');
  const facts = await settledAt(page, 100_000);
  expect(backend.tails).toEqual(expect.arrayContaining([0, 500]));
  const failed = firstWhen(facts, (f) => f.k === 'failed');
  expect(failed, JSON.stringify(facts.slice(0, 12))).not.toBeNull();
  expect(failed!.y).toBe('boot');
  expect(failed!.t, 'failed boot only after 60 s').toBeGreaterThanOrEqual(60_000);
  expect(failed!.t).toBeLessThan(66_000);
  // Before it, only placing; after the read, a fresh wait (a new tag) and then settled.
  expect(facts.filter((f) => f.t < failed!.t && f.w !== null && f.w !== 0).every((f) => f.k === 'placing')).toBe(true);
  const after = facts.filter((f) => f.t > failed!.t && f.w !== 0 && f.k !== 'failed');
  if (after.length) expect(after[0].w, 'leaving failed draws a new tag').not.toBe(failed!.w);
  expect(facts.at(-1)!.t).toBeGreaterThanOrEqual(70_000);
});

test('a restart with 13 graphics on air whose frames take 16 s to load is never failed (#2608)', async ({ page }) => {
  // G2 section 9: amber while they load, never red before 20 s from the boot's read.
  test.setTimeout(90_000);
  await sampleFacts(page);
  const keys = Array.from({ length: 13 }, (_, i) => `G${i + 1}`);
  const rows = keys.map((key, i) => row(1 + i, key, { t: 'update', data: { f0: key } }));
  const live: Record<string, unknown> = {};
  for (const key of keys) live[key] = { data: { f0: key }, state: { groups: { main: 'in' } }, event: 1013, seq: 13 };
  // Each frame waits for a script before it can even parse: a frame that truly takes 16 s.
  await standInBackend(page, live, rows, keys, keys.map((key, i) => slowFrame(key, 20 + i)), { slowMs: 16_000 });
  await page.goto('/output?production=typed-probe');
  const facts = await settledAt(page, 60_000);
  expect(facts.some((f) => f.k === 'failed'), JSON.stringify(facts.filter((f) => f.k === 'failed').slice(0, 2))).toBe(false);
  const done = firstWhen(facts, (f) => f.w === 0)!;
  expect(done.t, 'settled only once the frames had loaded').toBeGreaterThanOrEqual(15_000);
  expect(facts.some((f) => (f.wa ?? 0) >= 5_000), 'it said the wait passed 5 s').toBe(true);
});

test('a data feed every 200 ms to a graphic on air never unsettles the output (#2608)', async ({ page }) => {
  // G2 section 9: the light stays green through a feed. With no socket here, the output reads the
  // feed at its poll floor, a burst of 150 updates at once, which is the harder case.
  test.setTimeout(115_000);
  await sampleFacts(page);
  const rows = [row(1, 'Strap', { t: 'update', data: { f0: 'Held' } }), row(2, 'Strap', { t: 'play' })];
  const backend = await standInBackend(page, {}, rows, ['Strap'], [probe('Strap', 20)]);
  await page.goto('/output?production=typed-probe');
  await settledAt(page, 30_000);
  const from = await page.evaluate(() => performance.now());
  for (let i = 0; i < 150; i += 1) {
    rows.push(row(3 + i, 'Strap', { t: 'update', data: { f0: `feed ${i}` } }));
    await playFor(page, 200);
  }
  const shown = () => doc(page, 'Strap').locator('#v').textContent();
  for (let played = 0; played < 45_000 && !(await shown())?.includes('feed 149'); played += 1_000) await playFor(page, 1_000);
  await expect(doc(page, 'Strap').locator('#v')).toHaveText('f0=string:"feed 149"');
  await playFor(page, 1_000);
  expect(backend.tails.some((after) => after >= 2)).toBe(true);
  const facts = (await factsOf(page)).filter((f) => f.t >= from);
  const unsettled = facts.filter((f) => f.w !== 0);
  expect(unsettled, JSON.stringify(unsettled.slice(0, 5))).toEqual([]);
});

test('shown again after its connection was gone, the output reads the log at once: an old Out is not seen leaving, a new Take enters (#4619)', async ({ page }) => {
  await page.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    (window as unknown as { __hide(on: boolean): void }).__hide = (on) => { hidden = on; document.dispatchEvent(new Event('visibilitychange')); };
  });
  // A one-second entrance and exit, and every opacity a frame drew.
  const fader = {
    ...probe('Strap', 20),
    html: '<div id="card" style="opacity:0">On</div>',
    js: [
      'window.update = function () {}; window.seen = [];',
      "window.play = function () { gsap.fromTo('#card', { opacity: 0 }, { opacity: 1, duration: 1 }); };",
      "window.stop = function () { gsap.to('#card', { opacity: 0, duration: 1 }); };",
      "(function look() { requestAnimationFrame(function () { setTimeout(function () { window.seen.push(Math.round(getComputedStyle(document.getElementById('card')).opacity * 100) / 100); look(); }, 0); }); })();",
    ].join('\n'),
  };
  const rows = [{ ...row(1, 'Strap', { t: 'play' }), created_at: new Date().toISOString() }];
  let down = false;
  const backend = await standInBackend(page, {}, rows, ['Strap'], [fader], { tailFails: () => down });
  await page.goto('/output?production=typed-probe');
  const card = doc(page, 'Strap').locator('#card');
  await expect(card).toHaveCSS('opacity', '1', { timeout: 30_000 });
  const hide = async (on: boolean) => { for (const f of page.frames()) await f.evaluate((on) => (window as unknown as { __hide(on: boolean): void }).__hide(on), on); };
  const graphic = page.frames().find((f) => f !== page.mainFrame())!;
  const drawn = () => graphic.evaluate(() => (window as unknown as { seen: number[] }).seen.splice(0));

  await hide(true);
  rows.push({ ...row(2, 'Strap', { t: 'stop' }), created_at: new Date().toISOString() });
  await page.waitForTimeout(2_000);
  // The first read after the return fails, as it does while the connection comes back.
  down = true;
  const reads = backend.tails.length;
  await drawn();
  await hide(false);
  await expect.poll(() => backend.tails.length, { message: 'the log is read at the return, not at the next poll' }).toBeGreaterThan(reads);
  await expect(card, 'an unanswered read empties nothing').toHaveCSS('opacity', '1');
  down = false;
  await expect(card).toHaveCSS('opacity', '0');
  expect((await drawn()).filter((o) => o > 0 && o < 1), 'no frame of the old exit').toEqual([]);

  // A command sent after the return is no late one, even read by the same walk's next page or the poll.
  await hide(true);
  down = true;
  rows.push({ ...row(3, 'Strap', { t: 'update', data: { a: '1' } }), created_at: new Date().toISOString() });
  await hide(false);
  await page.waitForTimeout(100);
  rows.push({ ...row(4, 'Strap', { t: 'play' }), created_at: new Date().toISOString() });
  down = false;
  await expect(card).toHaveCSS('opacity', '1', { timeout: 15_000 });
  expect((await drawn()).filter((o) => o > 0 && o < 1).length, 'its entrance is drawn').toBeGreaterThan(5);
});

test('a late Take of a graphic that is still loading runs at the time it was sent once it has loaded (#4619)', async ({ page }) => {
  await page.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    (window as unknown as { __hide(on: boolean): void }).__hide = (on) => { hidden = on; document.dispatchEvent(new Event('visibilitychange')); };
  });
  const slow = { ...probe('Bug', 30, false, true), js: "window.update = function () {}; window.play = function () { document.getElementById('s').textContent = String(Date.now()); };" };
  const rows = [row(1, 'Strap', { t: 'play' })];
  const backend = await standInBackend(page, {}, rows, ['Strap'], [probe('Strap', 20), slow], { slowMs: 9_000 });
  await page.goto('/output?production=typed-probe');
  await expect(doc(page, 'Strap').locator('#s')).toHaveText('step 0', { timeout: 30_000 });
  const hide = (on: boolean) => page.evaluate((on) => (window as unknown as { __hide(on: boolean): void }).__hide(on), on);
  await hide(true);
  const sent = Date.now();
  rows.push({ ...row(2, 'Bug', { t: 'play' }), created_at: new Date(sent).toISOString() });
  await page.waitForTimeout(1_000);
  const reads = backend.tails.length;
  await hide(false);
  await expect.poll(() => backend.tails.length).toBeGreaterThan(reads);
  await expect(doc(page, 'Bug').locator('#s')).toHaveText(/^\d+$/, { timeout: 20_000 });
  expect(Math.abs(Number(await doc(page, 'Bug').locator('#s').textContent()) - sent)).toBeLessThan(200);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a visible output that lost its connection does not play an old goal: the score is there at once, and a missed Take still enters (#5017)', async ({ page }) => {
  // One-second animations, and every frame that was drawn: the card's opacity and the goal's.
  const scene = (key: string, layer: number) => ({
    ...probe(key, layer),
    html: '<div id="card" style="opacity:0">On</div><div id="goal" style="opacity:0">GOAL</div><div id="score">0</div>',
    js: [
      "window.seen = []; window.update = function (d) { var o = JSON.parse(d); if (o.score) document.getElementById('score').textContent = o.score; };",
      "window.play = function () { gsap.fromTo('#card', { opacity: 0 }, { opacity: 1, duration: 1 }); };",
      "window.stop = function () { gsap.to('#card', { opacity: 0, duration: 1 }); };",
      "window.noacgDispatch = function () { gsap.timeline().to('#goal', { opacity: 1, duration: 1 }).to('#goal', { opacity: 0, duration: 1 }); return true; };",
      "(function look() { requestAnimationFrame(function () { setTimeout(function () { window.seen.push(['card', 'goal'].map(function (id) { return Math.round(getComputedStyle(document.getElementById(id)).opacity * 100) / 100; }).concat(document.getElementById('score').textContent)); look(); }, 0); }); })();",
    ].join('\n'),
  });
  const sent = (seq: number, graphic: string, msg: Record<string, unknown>, ago = 0) => ({ ...row(seq, graphic, msg), created_at: new Date(Date.now() - ago).toISOString() });
  const rows = [sent(1, 'Score', { t: 'play' }), sent(2, 'Leaving', { t: 'play' })];
  let down = false;
  const backend = await standInBackend(page, {}, rows, ['Score', 'Leaving'], ['Score', 'Leaving', 'Card', 'Entering'].map((key, i) => scene(key, 20 + i)), { tailFails: () => down });
  await page.goto('/output?production=typed-probe');
  for (const key of ['Score', 'Leaving']) await expect(doc(page, key).locator('#card')).toHaveCSS('opacity', '1', { timeout: 30_000 });
  type Seen = [card: number, goal: number, score: string][];
  const drawn = async (key: string) => {
    const frame = await (await page.locator(`iframe[title="${key}"]`).elementHandle())!.contentFrame();
    return frame!.evaluate(() => (window as unknown as { seen: Seen }).seen.splice(0));
  };
  /** The connection is back: the log is read now, not at the next poll. */
  const back = async () => {
    down = false;
    const reads = backend.tails.length;
    await page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')));
    await expect.poll(() => backend.tails.length).toBeGreaterThan(reads);
  };
  await back();
  await page.waitForTimeout(500);

  down = true;
  await page.waitForTimeout(8_000);
  const goal = { t: 'event', event: 'goal', payload: {} };
  rows.push(
    sent(3, 'Score', goal, 7_000),
    sent(4, 'Score', { t: 'update', data: { score: '1' } }, 6_900),
    sent(5, 'Card', { t: 'play' }, 6_800),
    sent(6, 'Card', goal, 6_700),
    sent(7, 'Leaving', goal, 6_600),
    sent(8, 'Card', { t: 'stop' }, 6_500),
    sent(9, 'Entering', { t: 'play' }, 6_400),
    sent(10, 'Leaving', { t: 'stop' }, 6_300),
  );
  for (const key of ['Score', 'Leaving', 'Card', 'Entering']) await drawn(key);
  await back();
  await expect(doc(page, 'Entering').locator('#card')).toHaveCSS('opacity', '1');
  await expect(doc(page, 'Leaving').locator('#card')).toHaveCSS('opacity', '0');
  await page.waitForTimeout(1_000);
  const part = (o: number) => o > 0 && o < 1;
  const score = await drawn('Score');
  expect(score.at(-1)).toEqual([1, 0, '1']);
  expect(score.filter(([card, goal]) => card < 1 || goal > 0), 'the old goal is not drawn').toEqual([]);
  expect((await drawn('Card')).filter(([card, goal]) => card > 0 || goal > 0), 'taken, scored and out again: never drawn').toEqual([]);
  expect((await drawn('Entering')).filter(([card]) => part(card)).length, 'a missed Take enters').toBeGreaterThan(5);
  const leaving = await drawn('Leaving');
  expect(leaving.filter(([card]) => part(card)).length, 'a missed Out leaves').toBeGreaterThan(5);
  expect(leaving.filter(([, goal]) => goal > 0)).toEqual([]);

  // A goal from just now plays, although a read brought it.
  rows.push(sent(11, 'Score', goal));
  await back();
  await page.waitForTimeout(2_500);
  expect((await drawn('Score')).filter(([, goal]) => part(goal)).length, 'a fresh goal plays').toBeGreaterThan(5);
});
