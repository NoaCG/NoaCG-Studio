// runs on: dev server - rewrites the /output boot script
// AN OUTPUT TAKES A PUBLISH ONE GRAPHIC AT A TIME (docs/work-specs/per-graphic-replacement/spec.md
// AC-1, AC-2, AC-4, AC-5, D2, D4; before it, playout-ready R3 and AC-9): the real /output shell,
// stage and graphic documents over a stood-in backend, as in output-ready.spec.ts. The request that
// starts it rides the production page's Presence entry; here the page's own door for it,
// `__noacgLive.prepare`, hands it in, and `__noacgLive.command` hands in the live commands the
// fast road would bring, because the offline suite has no topic (the configured live-prepare.spec.ts
// walks the real roads).
//
// The last test is landing c's ping (R9, AC-12): a `{t: 'ping'}` row in the log, answered in the
// Presence entry and never handed to the stage. Since #5183 it also starts the preparation it
// belongs to, and one found in the boot's history is not answered.
// covers: src/output/prepare.ts, src/output/swap.ts, src/output/swapPlan.ts, src/output/main.ts, src/output/stage.ts, src/control/cueAdjust.ts

import { test, expect, type Page, type Route } from '@playwright/test';
import { standInBackendConfig } from './_backend';

const BACKEND = 'https://prepare.supabase.test';
const RESOLUTION = { width: 1920, height: 1080, label: '1080p' };
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
};

/** A template that airs: `update` writes its fields, play shows it, stop hides it, and its machine
 *  says which. `body` is what tells one version from another on screen. */
const RUNTIME = `
var on = false;
function update(d) { var f = typeof d === 'string' ? JSON.parse(d) : d; for (var k in f) { var el = document.getElementById(k); if (el) el.textContent = f[k]; } }
function play() { on = true; document.getElementById('root').style.opacity = '1'; }
function stop() { on = false; document.getElementById('root').style.opacity = '0'; }
function noacgMachineState() { return { groups: { main: on ? 'in' : 'off' } }; }
`;
const graphic = (key: string, body = 'v1', js = RUNTIME, resolution = RESOLUTION) => ({
  key,
  html: `<div id="root" style="opacity:0"><span id="f0">-</span><b id="body">${body}</b></div>`,
  css: '',
  js,
  assets: [],
  resolution,
  fps: 50,
  layer: 20,
});
type Spec = ReturnType<typeof graphic>;

/** A published production at version `n`, each graphic stamped with the digest given. */
function production(n: number, graphics: Spec[], digests: Record<string, string>, live: Record<string, unknown> = {}, resolution = RESOLUTION) {
  return {
    id: '00000000-0000-4000-8000-0000000000bb',
    title: 'Prepare Probe',
    output: { v: 1, resolution, graphics, cues: [], ver: { n, at: '2026-10-01T00:00:00.000Z', h: `h${n}`, g: digests } },
    live,
    last_event_id: 0,
  };
}

/** The stood-in backend; `current()` is what the resolve answers at the moment it is asked, and
 *  `tail` the log rows a tail read answers (none by default). */
async function standInBackend(page: Page, current: () => unknown, tail: unknown[] = []): Promise<{ resolves: number; reported: { appearance?: unknown; design?: string }[] }> {
  const seen = { resolves: 0, reported: [] as { appearance?: unknown; design?: string }[] };
  await standInBackendConfig(page, BACKEND);
  await page.route(`${BACKEND}/**`, async (route: Route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/rpc/control_output_resolve')) {
      return route.fulfill({
        status: 404,
        headers: { ...CORS, 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'PGRST202', details: null, hint: null, message: 'Could not find the function' }),
      });
    }
    let body: unknown = [];
    if (path.endsWith('/rpc/control_output_by_slug')) {
      seen.resolves += 1;
      body = [current()];
    }
    if (path.endsWith('/rpc/control_output_tail')) body = tail;
    if (path.endsWith('/rpc/control_output_version')) body = { ver: current().output.ver, rev: null };
    if (/\/rpc\/control_output_report(_seq)?$/.test(path)) seen.reported.push(req.postDataJSON().p_state ?? {});
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  });
  return seen;
}

type Msg = { t: string; data?: Record<string, string>; appearance?: unknown; place?: unknown };
type ReadyWindow = {
  __noacgLive?: {
    ready: () => { n: number; of: number; v: { n: number; h: string } | null; chg?: { s: string; n: number; of: number; air?: number; w?: string[]; is?: { k: string; g?: string }[] } };
    prepare: (prep: { id: string; n: number; h: string }) => void;
    command: (graphic: string, msg: Msg) => void;
    ack: () => { id: string; late?: true };
  };
};
const readyOf = (page: Page) => page.evaluate(() => (window as ReadyWindow).__noacgLive?.ready() ?? null);
const prepare = (page: Page, id: string, n: number) =>
  page.evaluate(([id, n]) => (window as ReadyWindow).__noacgLive!.prepare({ id, n, h: `h${n}` }), [id, n] as [string, number]);
/** A command as the fast road would hand it to the renderer. */
const command = (page: Page, key: string, msg: Msg) =>
  page.evaluate(([key, msg]) => (window as ReadyWindow).__noacgLive!.command(key, msg), [key, msg] as [string, Msg]);

/** Every document the page's main frame has loaded: a second one is a reload. */
function documentsOf(page: Page): string[] {
  const documents: string[] = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) documents.push(frame.url());
  });
  return documents;
}

/** The frame element on air for `key` (not one prepared beside it), marked so a spec can tell
 *  whether it is still the same one. */
const frameEl = (page: Page, key: string) => page.locator(`iframe[title="${key}"]:not([data-prepared])`);
const mark = (page: Page, key: string) => frameEl(page, key).evaluate((el) => el.setAttribute('data-probe', 'before'));
const marked = (page: Page, key: string) => frameEl(page, key).evaluate((el) => el.getAttribute('data-probe'));
/** What the document of `key`'s frame shows: its body, its field and whether it is up. */
async function shows(page: Page, key: string): Promise<{ body: string; f0: string; state: string }> {
  const doc = await (await frameEl(page, key).elementHandle())?.contentFrame();
  if (!doc) return { body: '', f0: '', state: '' };
  return doc.evaluate(() => ({
    body: document.getElementById('body')?.textContent ?? '',
    f0: document.getElementById('f0')?.textContent ?? '',
    state: (window as unknown as { noacgMachineState: () => { groups: { main: string } } }).noacgMachineState().groups.main,
  }));
}

async function boot(page: Page, graphics: number) {
  const documents = documentsOf(page);
  await page.goto('/output?production=prepare-probe');
  await expect.poll(async () => (await readyOf(page))?.n, { timeout: 20_000 }).toBe(graphics);
  return documents;
}

test('a change off air swaps in place while another graphic stays on air untouched (AC-1, AC-5)', async ({ page }) => {
  let published: unknown = production(1, [graphic('Scorebug'), graphic('Strap')], { Scorebug: 'a1', Strap: 'b1' });
  await standInBackend(page, () => published);
  const documents = await boot(page, 2);
  await command(page, 'Scorebug', { t: 'update', data: { f0: '3-1' } });
  await command(page, 'Scorebug', { t: 'play' });
  await expect.poll(() => shows(page, 'Scorebug')).toEqual({ body: 'v1', f0: '3-1', state: 'in' });
  const plays = await page.locator('body').getAttribute('data-plays');
  await mark(page, 'Scorebug');
  await mark(page, 'Strap');

  published = production(2, [graphic('Scorebug'), graphic('Strap', 'v2')], { Scorebug: 'a1', Strap: 'b2' });
  await prepare(page, 'p1', 2);
  await expect.poll(async () => (await readyOf(page))?.v, { timeout: 30_000 }).toEqual({ n: 2, h: 'h2' });
  expect((await readyOf(page))!.chg).toBeUndefined();
  // The lower third is a new frame with the new body; the scorebug is the same frame, with its data
  // and its machine where they were.
  expect(await marked(page, 'Strap')).toBeNull();
  expect(await marked(page, 'Scorebug')).toBe('before');
  expect(await shows(page, 'Scorebug')).toEqual({ body: 'v1', f0: '3-1', state: 'in' });
  await expect(page.locator('iframe')).toHaveCount(2);
  // Nothing reloaded and nothing replayed an entrance.
  expect(documents).toHaveLength(1);
  expect(await page.locator('body').getAttribute('data-plays')).toBe(plays);
  // The next Take of the lower third airs the new body.
  await command(page, 'Strap', { t: 'update', data: { f0: 'Ada' } });
  await command(page, 'Strap', { t: 'play' });
  await expect.poll(() => shows(page, 'Strap')).toEqual({ body: 'v2', f0: 'Ada', state: 'in' });
});

test('a change on air waits, live content keeps reaching it, and it swaps after its Out (AC-2)', async ({ page }) => {
  let published: unknown = production(1, [graphic('Scorebug')], { Scorebug: 'a1' });
  await standInBackend(page, () => published);
  const documents = await boot(page, 1);
  await command(page, 'Scorebug', { t: 'update', data: { f0: '3-1' } });
  await command(page, 'Scorebug', { t: 'play' });
  await expect.poll(() => shows(page, 'Scorebug')).toEqual({ body: 'v1', f0: '3-1', state: 'in' });
  await mark(page, 'Scorebug');

  published = production(2, [graphic('Scorebug', 'v2')], { Scorebug: 'a2' });
  await prepare(page, 'p2', 2);
  await expect.poll(async () => (await readyOf(page))?.chg?.s, { timeout: 30_000 }).toBe('waiting');
  expect((await readyOf(page))!.chg).toMatchObject({ s: 'waiting', air: 1, w: ['Scorebug'] });
  expect((await readyOf(page))!.v).toEqual({ n: 1, h: 'h1' });
  // On air it keeps its picture, and an Update still reaches it.
  await command(page, 'Scorebug', { t: 'update', data: { f0: '4-1' } });
  await expect.poll(() => shows(page, 'Scorebug')).toEqual({ body: 'v1', f0: '4-1', state: 'in' });
  expect(await marked(page, 'Scorebug')).toBe('before');
  // Out: it clears, then the new body takes over, holding the values the graphic had.
  await command(page, 'Scorebug', { t: 'stop' });
  await expect.poll(async () => (await readyOf(page))?.v, { timeout: 15_000 }).toEqual({ n: 2, h: 'h2' });
  expect((await readyOf(page))!.chg).toBeUndefined();
  expect(await marked(page, 'Scorebug')).toBeNull();
  expect(await shows(page, 'Scorebug')).toEqual({ body: 'v2', f0: '4-1', state: 'off' });
  await command(page, 'Scorebug', { t: 'play' });
  await expect.poll(() => shows(page, 'Scorebug')).toEqual({ body: 'v2', f0: '4-1', state: 'in' });
  expect(documents).toHaveLength(1);
});

test('a Take that replaces an on-air graphic airs its waiting change at once (AC-2)', async ({ page }) => {
  let published: unknown = production(1, [graphic('Scorebug')], { Scorebug: 'a1' });
  await standInBackend(page, () => published);
  const documents = await boot(page, 1);
  await command(page, 'Scorebug', { t: 'play' });
  await expect.poll(async () => (await shows(page, 'Scorebug')).state).toBe('in');
  await mark(page, 'Scorebug');
  published = production(2, [graphic('Scorebug', 'v2')], { Scorebug: 'a2' });
  await prepare(page, 'p3', 2);
  await expect.poll(async () => (await readyOf(page))?.chg?.s, { timeout: 30_000 }).toBe('waiting');
  // Another cue on the same graphic: its update, then its play, with no Out between.
  await command(page, 'Scorebug', { t: 'update', data: { f0: 'Second cue' } });
  await command(page, 'Scorebug', { t: 'play' });
  await expect.poll(() => shows(page, 'Scorebug')).toEqual({ body: 'v2', f0: 'Second cue', state: 'in' });
  expect(await marked(page, 'Scorebug')).toBeNull();
  await expect(page.locator('iframe')).toHaveCount(1);
  await expect.poll(async () => (await readyOf(page))?.v).toEqual({ n: 2, h: 'h2' });
  expect(documents).toHaveLength(1);
});

// ── A MOVED GRAPHIC whose new design is another width (#1733): the preset holds, not the pixels. ──

/** A strap `width` px wide at the bottom left, its information box an image that fills it. */
const strap = (width: number, body: string): Spec => ({
  ...graphic('Strap', body),
  html: `<div id="root" style="opacity:0"><img alt="" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"><span id="f0">-</span><b id="body">${body}</b></div>`,
  css: `#root { position: absolute; left: 120px; bottom: 119px; width: ${width}px; height: 96px; font: 20px sans-serif }
#root img { position: absolute; left: 0; top: 0; width: ${width}px; height: 96px }`,
});
const HD = { width: 1920, height: 1080 };
const BOTTOM_RIGHT = { v: 1, place: 'br', anchor: 'bl', frame: HD, stage: HD };
/** Bottom right as resolved for a strap `width` px wide: its right edge on the safe area at 1800. */
const placedFor = (width: number) => ({ v: 1, frame: { dx: 1680 - width, dy: 0, s: 1, ox: 120 + width, oy: 961 } });
const placed = async (page: Page) => JSON.parse((await frameEl(page, 'Strap').getAttribute('data-appearance')) ?? 'null') as unknown;

test('a graphic published in another width while on air: an output that restarts puts it back at its preset', async ({ page }) => {
  const appearance = { ...placedFor(400), from: BOTTOM_RIGHT };
  let design = 'a1';
  await standInBackend(page, () =>
    production(2, [strap(800, 'v2')], { Strap: 'a2' }, { Strap: { data: { f0: 'Ada' }, state: { groups: { main: 'in' }, appearance, design }, event: 0 } }),
  );
  await boot(page, 1);
  await expect.poll(() => placed(page), { timeout: 15_000 }).toEqual(placedFor(800));
  expect((await shows(page, 'Strap')).f0).toBe('Ada');
  // A page still holding the older place sends it back with a new style alone: the place holds.
  await command(page, 'Strap', { t: 'update', data: {}, appearance: { ...appearance, vars: { accent: '#ff0000' } } });
  await expect.poll(() => placed(page)).toEqual({ ...placedFor(800), vars: { accent: '#ff0000' } });
  // A report of the design published now is restored exactly as it was applied.
  design = 'a2';
  await boot(page, 1);
  await expect.poll(() => placed(page), { timeout: 15_000 }).toEqual(placedFor(400));
});

test('a place the new design was never measured for is reported with the design it was made for, so the next restart tries again', async ({ page }) => {
  const appearance = { ...placedFor(400), from: BOTTOM_RIGHT };
  // Nothing of this design shows, so it has no box to measure.
  const empty = { ...strap(800, 'v2'), css: '#root { display: none }' };
  let published: unknown = production(2, [empty], { Strap: 'a2' }, { Strap: { data: { f0: 'Ada' }, state: { groups: { main: 'in' }, appearance, design: 'a1' }, event: 0 } });
  const { reported: states } = await standInBackend(page, () => published);
  await boot(page, 1);
  await expect.poll(() => placed(page), { timeout: 15_000 }).toEqual(placedFor(400));
  await command(page, 'Strap', { t: 'update', data: { f0: 'Grace' } });
  await expect.poll(() => states[states.length - 1]).toMatchObject({ appearance, design: 'a1' });
  // A design that swaps in off air under a place that stays applied is no different.
  published = production(1, [strap(400, 'v1')], { Strap: 'a1' });
  await boot(page, 1);
  await command(page, 'Strap', { t: 'update', data: { f0: 'Ada' }, appearance });
  await expect.poll(() => states[states.length - 1]).toMatchObject({ appearance, design: 'a1' });
  published = production(2, [strap(800, 'v2')], { Strap: 'a2' });
  await prepare(page, 'p6', 2);
  await expect.poll(async () => (await readyOf(page))?.v?.n, { timeout: 30_000 }).toBe(2);
  const before = states.length;
  await command(page, 'Strap', { t: 'update', data: { f0: 'Grace' } });
  await expect.poll(() => states.length).toBeGreaterThan(before);
  expect(states[states.length - 1]).toMatchObject({ appearance, design: 'a1' });
});

test('a Take whose play brings a waiting change in lands at the preset of the new design, though its place began measuring on the old one', async ({ page }) => {
  let published: unknown = production(1, [strap(400, 'v1')], { Strap: 'a1' });
  await standInBackend(page, () => published);
  await boot(page, 1);
  await command(page, 'Strap', { t: 'update', data: { f0: 'Ada' }, appearance: placedFor(400) });
  await command(page, 'Strap', { t: 'play' });
  await expect.poll(() => shows(page, 'Strap')).toEqual({ body: 'v1', f0: 'Ada', state: 'in' });
  published = production(2, [strap(800, 'v2')], { Strap: 'a2' });
  await prepare(page, 'p5', 2);
  await expect.poll(async () => (await readyOf(page))?.chg?.s, { timeout: 30_000 }).toBe('waiting');
  expect(await placed(page), 'on air it keeps its design and its place').toEqual(placedFor(400));
  await command(page, 'Strap', { t: 'update', data: { f0: 'Grace' }, appearance: placedFor(400), place: BOTTOM_RIGHT });
  // Until the measurement of the old design has begun: a frame of its own beside the stage's.
  await expect(page.locator('body > iframe[aria-hidden="true"]')).toHaveCount(1);
  await command(page, 'Strap', { t: 'play' });
  await expect.poll(() => shows(page, 'Strap'), { timeout: 15_000 }).toEqual({ body: 'v2', f0: 'Grace', state: 'in' });
  expect(await placed(page)).toEqual(placedFor(800));
});

/** A published cue of the strap, with the box its design gives it. */
const boxedCue = (width: number, name: string) => {
  const rect = { x: 120, y: 865, w: width, h: 96 };
  return { id: `c-${name}`, graphic: 'Strap', label: name, values: { f0: name }, adjust: { graphicId: 'g', box: { info: rect, paint: rect, exact: true }, frame: HD, stage: HD } };
};

test('a Take or an Update made for a design this output does not run yet lands at the preset of the one it runs, at once', async ({ page }) => {
  const withCues = (p: ReturnType<typeof production>, width: number) => ({ ...p, output: { ...p.output, cues: ['Ada', 'Grace'].map((n) => boxedCue(width, n)) } });
  const made = (width: number, design: string) => ({ ...placedFor(width), from: { ...BOTTOM_RIGHT, design } });
  let published: unknown = withCues(production(1, [strap(400, 'v1')], { Strap: 'a1' }), 400);
  const { reported } = await standInBackend(page, () => published);
  await boot(page, 1);
  // The page has published an 800 px design; this output has not heard of it.
  const placedAtOnce = (msgs: Msg[]) =>
    page.evaluate((msgs) => {
      for (const m of msgs) (window as ReadyWindow).__noacgLive!.command('Strap', m);
      // The frame a swap replaces is hidden at once and leaves a moment later.
      const shown = Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe[title="Strap"]:not([data-prepared])')).find((f) => f.style.visibility !== 'hidden');
      return JSON.parse(shown?.dataset.appearance ?? 'null') as unknown;
    }, msgs);
  expect(await placedAtOnce([{ t: 'update', data: { f0: 'Ada' }, appearance: made(800, 'a2') }, { t: 'play' }])).toEqual(placedFor(400));
  await expect.poll(() => shows(page, 'Strap')).toEqual({ body: 'v1', f0: 'Ada', state: 'in' });
  // Reported as sent: the page draws the design it published, and a restart builds it.
  await expect.poll(() => reported[reported.length - 1]).toMatchObject({ appearance: made(800, 'a2'), design: 'a2' });
  // A new type sent alone, which no published cue has: the graphic stays where it is. Then an Update.
  const bold = { vars: { 'display-weight': '800' } };
  expect(await placedAtOnce([{ t: 'update', data: {}, appearance: { ...made(800, 'a2'), ...bold } }])).toEqual({ ...placedFor(400), ...bold });
  expect(await placedAtOnce([{ t: 'update', data: { f0: 'Grace' }, appearance: made(800, 'a2') }])).toEqual(placedFor(400));
  // Values no published cue has: nothing says their box here, so the place is taken as sent.
  expect(await placedAtOnce([{ t: 'update', data: { f0: 'Alan' }, appearance: made(800, 'a2') }])).toEqual(placedFor(800));
  await placedAtOnce([{ t: 'update', data: { f0: 'Ada' }, appearance: made(800, 'a2') }]);
  // A place that needs no move on this design is held as none: a type sent alone still keeps it.
  const home = { v: 1, place: 'bl', anchor: 'bl', frame: HD, stage: HD, design: 'a2' };
  const left = { v: 1, frame: { dx: -80, dy: 0, s: 1, ox: 200, oy: 961 }, from: home };
  expect(await placedAtOnce([{ t: 'update', data: { f0: 'Ada' }, appearance: left }])).toBeNull();
  expect(await placedAtOnce([{ t: 'update', data: {}, appearance: { ...left, ...bold } }])).toEqual({ v: 1, ...bold });
  await placedAtOnce([{ t: 'update', data: { f0: 'Ada' }, appearance: made(800, 'a2') }]);
  // The publish arrives and waits; the next Take brings its design in, at the place made for it.
  published = withCues(production(2, [strap(800, 'v2')], { Strap: 'a2' }), 800);
  await prepare(page, 'p7', 2);
  await expect.poll(async () => (await readyOf(page))?.chg?.s, { timeout: 30_000 }).toBe('waiting');
  expect(await placed(page)).toEqual(placedFor(400));
  expect(await placedAtOnce([{ t: 'update', data: { f0: 'Grace' }, appearance: made(800, 'a2') }, { t: 'play' }])).toEqual(placedFor(800));
  await expect.poll(() => shows(page, 'Strap')).toEqual({ body: 'v2', f0: 'Grace', state: 'in' });
  // A page still on the older design: its place is resolved for this one.
  expect(await placedAtOnce([{ t: 'update', data: { f0: 'Ada' }, appearance: made(400, 'a1') }])).toEqual(placedFor(800));
});

test('a change that fails keeps its old frame and is named; the other changes still swap (AC-4)', async ({ page }) => {
  let published: unknown = production(1, [graphic('Strap'), graphic('Bug')], { Strap: 'b1', Bug: 'c1' });
  await standInBackend(page, () => published);
  const documents = await boot(page, 2);
  await mark(page, 'Strap');
  await mark(page, 'Bug');
  published = production(2, [graphic('Strap', 'v2', "throw new Error('boom in v2');"), graphic('Bug', 'v2')], { Strap: 'b2', Bug: 'c2' });
  await prepare(page, 'p4', 2);
  await expect.poll(async () => (await readyOf(page))?.chg?.s, { timeout: 30_000 }).toBe('failed');
  const ready = (await readyOf(page))!;
  expect(ready.v).toEqual({ n: 1, h: 'h1' });
  expect(ready.chg).toMatchObject({ s: 'failed', is: [{ k: 'script', g: 'Strap' }], w: [] });
  // The failed change left nothing behind; its graphic keeps the frame it had and stays takeable.
  await expect(page.locator('iframe')).toHaveCount(2);
  expect(await marked(page, 'Strap')).toBe('before');
  await expect.poll(() => marked(page, 'Bug')).toBeNull();
  expect((await shows(page, 'Bug')).body).toBe('v2');
  await command(page, 'Strap', { t: 'play' });
  await expect.poll(() => shows(page, 'Strap')).toMatchObject({ body: 'v1', state: 'in' });
  expect(documents, 'no reload').toHaveLength(1);
});

test('a graphic added mid-show joins at once; a removed one leaves once off air (D4)', async ({ page }) => {
  let published: unknown = production(1, [graphic('Strap'), graphic('Bug')], { Strap: 'b1', Bug: 'c1' });
  await standInBackend(page, () => published);
  const documents = await boot(page, 2);
  await command(page, 'Bug', { t: 'play' });
  await expect.poll(async () => (await shows(page, 'Bug')).state).toBe('in');
  published = production(2, [graphic('Strap'), graphic('Ticker')], { Strap: 'b1', Ticker: 'd1' });
  await prepare(page, 'p5', 2);
  await expect.poll(async () => (await readyOf(page))?.chg?.w, { timeout: 30_000 }).toEqual(['Bug']);
  await expect(frameEl(page, 'Ticker')).toHaveCount(1);
  await expect.poll(async () => (await readyOf(page))?.n).toBe(3);
  await command(page, 'Ticker', { t: 'play' });
  await expect.poll(async () => (await shows(page, 'Ticker')).state).toBe('in');
  // On air, the removed bug stays up; after its Out it leaves.
  expect((await shows(page, 'Bug')).state).toBe('in');
  await command(page, 'Bug', { t: 'stop' });
  await expect(frameEl(page, 'Bug')).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(async () => (await readyOf(page))?.v).toEqual({ n: 2, h: 'h2' });
  expect((await readyOf(page))!.of).toBe(2);
  expect(documents).toHaveLength(1);
});

test('another resolution still reloads the whole output, and only once nothing is on air (D2)', async ({ page }) => {
  const HD = { width: 1280, height: 720, label: '720p' };
  let published: unknown = production(1, [graphic('Strap')], { Strap: 'b1' });
  await standInBackend(page, () => published);
  const documents = await boot(page, 1);
  await command(page, 'Strap', { t: 'play' });
  published = production(2, [graphic('Strap', 'v1', RUNTIME, HD)], { Strap: 'b2' }, {}, HD);
  await prepare(page, 'p6', 2);
  await expect.poll(async () => (await readyOf(page))?.chg?.s, { timeout: 30_000 }).toBe('waiting');
  expect(documents, 'never reloaded under a graphic on air').toHaveLength(1);
  // A whole-page preparation runs again once air clears, no sooner than PREPARE_EVERY_MS after the last.
  await command(page, 'Strap', { t: 'stop' });
  await expect.poll(() => documents.length, { timeout: 30_000 }).toBe(2);
  await expect.poll(async () => (await readyOf(page))?.v?.n, { timeout: 20_000 }).toBe(2);
});

test('a renderer build deployed since the output loaded reloads it once nothing is on air (D2)', async ({ page }) => {
  let published: unknown = production(1, [graphic('Strap')], { Strap: 'b1' });
  await standInBackend(page, () => published);
  // The output's own URL, fetched by the page itself, now names another script: another build.
  let newBuild = false;
  await page.route('**/output?production=*', async (route) => {
    if (!newBuild || route.request().resourceType() !== 'fetch') return route.fallback();
    const served = await route.fetch();
    const html = (await served.text()).replace('src="/src/output/main.ts"', 'src="/assets/output-NEWBUILD.js"');
    return route.fulfill({ response: served, body: html });
  });
  const documents = await boot(page, 1);
  await command(page, 'Strap', { t: 'play' });
  newBuild = true;
  published = production(2, [graphic('Strap', 'v2')], { Strap: 'b2' });
  await prepare(page, 'p7', 2);
  await expect.poll(async () => (await readyOf(page))?.chg?.s, { timeout: 30_000 }).toBe('waiting');
  await page.waitForTimeout(1_500);
  expect(documents, 'never reloaded under a graphic on air').toHaveLength(1);
  newBuild = false;
  await command(page, 'Strap', { t: 'stop' });
  await expect.poll(() => documents.length, { timeout: 30_000 }).toBe(2);
});

test('asked to prepare the version it already holds, the output only checks again', async ({ page }) => {
  const v1 = production(1, [graphic('Strap')], { Strap: 'b1' });
  const backend = await standInBackend(page, () => v1);
  const documents = await boot(page, 1);
  await prepare(page, 'p8', 1);
  await expect.poll(() => backend.resolves, { timeout: 10_000 }).toBe(2);
  await page.waitForTimeout(1_000);
  expect((await readyOf(page))!.chg).toBeUndefined();
  expect(documents).toHaveLength(1);
});

test('a ping that reaches a running output is answered, prepares the published version under its own id, and never reaches the stage', async ({ page }) => {
  // The output is on the id log with no topic here, so a live row comes with its 30 s read.
  test.setTimeout(120_000);
  const live = { Strap: { data: { f0: 'x' }, state: { groups: { main: 'in' } }, event: 0 } };
  let published = production(1, [graphic('Strap')], { Strap: 'b1' }, live);
  const ping = (id: number, name: string, age = 0) => ({ id, graphic: '', msg: { t: 'ping', id: name, at: Date.now() - age }, created_at: new Date(Date.now() - age).toISOString() });
  // One in the history the boot reads: it says nothing about this page's own command path.
  const tail: unknown[] = [ping(7, 'pinghistory1')];
  await standInBackend(page, () => published, tail);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const documents = await boot(page, 1);
  const ack = () => page.evaluate(() => (window as ReadyWindow).__noacgLive!.ack());
  const handled = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('noacg-ready-prep') ?? '[]') as string[]);

  published = production(2, [graphic('Strap')], { Strap: 'b1' }, live);
  // A hand-over's check beside it: not this output's to answer or to prepare for.
  tail.push(ping(8, 'pingoffline01', 20_000), ping(9, 'handover-0000001'));
  await expect.poll(async () => (await ack()).id, { timeout: 45_000 }).toBe('pingoffline01');
  // Read well after it was sent, as a Take would be: the answer says so.
  expect((await ack()).late).toBe(true);
  expect(await handled()).not.toContain('pinghistory1');
  // The same 30 s may have brought the version by the output's own check: then this is a check of
  // the version it holds, which waits for its 15 s spacing.
  await expect.poll(handled, { timeout: 25_000 }).toContain('pingoffline01');
  expect((await handled()).filter((id) => id.startsWith('handover'))).toEqual([]);
  await expect.poll(async () => (await readyOf(page))?.v?.n, { timeout: 10_000 }).toBe(2);
  // The same request over Presence later is the one already done.
  await prepare(page, 'pingoffline01', 2);
  expect((await handled()).filter((id) => id === 'pingoffline01')).toHaveLength(1);
  // Nothing built for it and nothing broken by it: the graphic on air keeps its one frame, and the
  // page did not reload.
  await expect(page.locator('iframe')).toHaveCount(1);
  expect(await readyOf(page)).toMatchObject({ n: 1, of: 1, v: { n: 2, h: 'h2' } });
  expect(errors).toEqual([]);
  expect(documents).toHaveLength(1);
});
