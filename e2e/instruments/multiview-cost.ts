// A TIMING INSTRUMENT, not a suite spec: it runs only through playwright.instrument.config.ts (the
// live config's backend and server), dispatched as hosted-latency.yml's `spec`, so each run meets a
// local stack at hosted latency. Only a real backend logs a command and fans it out.
//
//   npx playwright test --config=playwright.instrument.config.ts e2e/instruments/multiview-cost.ts
//
// THE MULTIVIEW'S COST LIMIT (docs/work-specs/obs-scene-operations/spec.md AC-5, measured before
// phase 2 lands): 12 visible cards of 5 native graphics each, during playout, against the same show
// with the grid closed (PROGRAM in its place, which builds the same 60 graphics unscoped):
//
//   1. press to output p95 at most 50 ms worse: the operator page's Take button pressed, to the
//      first frame its graphic draws after the play on a REAL scene link (/output&scene=) in a
//      context of its own, as OBS's browser is its own;
//   2. no main-thread task over 200 ms during a Take: the operator page's long tasks (its own
//      document and every frame in its process) from the press until 1.5 s after it;
//   3. a card shows an air change within 500 ms: the card's stage counts the play (`data-plays`),
//      from this page's own press, and from a second page's press on the same production, where
//      the clock starts when the change reaches this page (its broadcast frame).
//
// The grid is closed by a per-tab flag a dev build reads (ProductionPage.tsx MEASURE_GRID_OFF); the
// second page always has it closed, so it adds the same load in both halves. The halves alternate
// in blocks, so drift on the runner falls on both. Asserts only what the readings need; prints and
// attaches the numbers and each criterion's verdict. A p95 means something from about 20 presses,
// so it takes 24 per half by default (MULTIVIEW_COST_ROUNDS sets another count).

import { test, expect, type Page } from '@playwright/test';
import { haveCreds, readyOf, signIn, clearPublishedShows, SUPABASE_URL } from '../configured/_helpers';
import { ANON_KEY, shutStatusPanel } from '../configured/_panel';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { publishProduction } from '../_publish';

test.skip(!haveCreds || !SUPABASE_URL || !ANON_KEY, 'E2E_EMAIL / E2E_PASSWORD and the Supabase pair unset - configured-mode spec');

const SCENES = 12;
const PER_SCENE = 5;
const OFF_KEY = 'noacg-measure-multiview-off';

/** Stamps in every document of a page, on the machine's one clock (`Date.now()`): presses (capture
 *  phase, before any handler), long tasks, Realtime frames that carry a play, the multiview cards'
 *  play counts, and inside a graphic's frame the play arriving and the first frame after it. */
function stamps() {
  const w = window as unknown as { __mv: { at: number; kind: string; text: string }[] };
  w.__mv = [];
  const put = (kind: string, text: string, at = Date.now()) => w.__mv.push({ at, kind, text: text.slice(0, 300) });
  if (window.top !== window) {
    window.addEventListener('message', (e) => {
      const d = e.data as { type?: string; cmd?: string } | null;
      if (d?.type !== 'spx-preview-cmd' || d.cmd !== 'play') return;
      put('gfxRx', 'play');
      setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => put('gfxPainted', 'play'))), 0);
    });
    return;
  }
  window.addEventListener('pointerdown', (e) => {
    const hit = (e.target as Element | null)?.closest?.('[data-testid]');
    put('press', hit?.getAttribute('data-testid') ?? '', performance.timeOrigin + e.timeStamp);
  }, true);
  try {
    new PerformanceObserver((list) => {
      for (const t of list.getEntries()) put('longtask', String(Math.round(t.duration)), Math.round(performance.timeOrigin + t.startTime));
    }).observe({ type: 'longtask', buffered: false });
  } catch {
    /* no long task API: the reading says so */
  }
  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      this.addEventListener('message', (e) => {
        const at = Date.now();
        const keep = (text: string) => {
          if (/play/.test(text) && /S1G1/.test(text)) put('ws', text, at);
        };
        if (typeof e.data === 'string') keep(e.data);
        else if (e.data instanceof ArrayBuffer) keep(new TextDecoder().decode(e.data));
        else if (e.data instanceof Blob) void e.data.text().then(keep);
      });
    }
  } as typeof WebSocket;
  // The first scene's card: its play count, stamped as it moves.
  const watch = () => {
    const seen = new WeakSet<Element>();
    const look = () => {
      const stage = document.querySelector('[data-testid="mv-card"]:first-of-type [data-testid="mv-stage"]');
      if (!stage || seen.has(stage)) return;
      seen.add(stage);
      new MutationObserver(() => {
        // A '0' is a stage rebuild, not an entrance.
        const n = stage.getAttribute('data-plays') ?? '';
        if (n !== '0') put('card', n);
      }).observe(stage, { attributes: true, attributeFilter: ['data-plays'] });
    };
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
    look();
  };
  if (document.body) watch();
  else document.addEventListener('DOMContentLoaded', watch);
}

type Stamp = { at: number; kind: string; text: string };
/** The stamps taken so far, cleared. An operator page keeps every stamp in its top document (its
 *  frames only listen for the graphic's commands), so only the output page is read frame by frame:
 *  sixty card frames read one by one cost a round about 40 s. */
async function stampsOf(p: Page, everyFrame = false): Promise<Stamp[]> {
  const all: Stamp[] = [];
  for (const f of everyFrame ? p.frames() : [p.mainFrame()]) {
    const got = await f.evaluate(() => (window as unknown as { __mv?: Stamp[] }).__mv?.splice(0) ?? []).catch(() => [] as Stamp[]);
    all.push(...got);
  }
  return all.sort((a, b) => a.at - b.at);
}

function stats(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  return { n: s.length, p50: s[Math.floor((s.length - 1) / 2)], p95: s[Math.max(0, Math.ceil(0.95 * s.length) - 1)], max: s[s.length - 1], all: xs };
}

test('the multiview costs the playout page no more than its limit (obs-scene-operations AC-5)', async ({ page, browser, context }) => {
  const ROUNDS = Number(process.env.MULTIVIEW_COST_ROUNDS ?? 24);
  test.setTimeout(600_000 + ROUNDS * 2 * 15_000);
  const name = `Multiview Cost ${Date.now()}`;
  await context.addInitScript(stamps);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const id = await openProductionWithCurrent(page, name);
  // Seeded from Home: on the production page every added graphic rebuilds its monitor, and a retry
  // crashed the page there.
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  // Twelve scenes of five native graphics, each graphic its own copy with its own cue, each scene a
  // marked folder, the switch on: written through the record's own writers, then read by the page.
  const scenes = await page.evaluate(
    async ({ id, SCENES, PER_SCENE }) => {
      const m = await __noacgImport('/src/model/shows.ts');
      const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const t = useTemplateStore.getState().template;
      for (let s = 1; s <= SCENES; s++) {
        for (let g = 1; g <= PER_SCENE; g++) {
          const { error } = m.addGraphicToShow(id, { ...t, name: `S${s}G${g}` });
          if (error) throw new Error(error);
        }
      }
      // The bootstrap graphic goes, with its cue: every graphic is one of the sixty.
      const first = m.loadShows().find((x) => x.id === id)!.graphics.find((g) => !/^S\d+G\d+$/.test(g.name));
      if (first) {
        const { error } = m.removeShowGraphicChecked(id, first.id);
        if (error) throw new Error(error);
      }
      const cueOf = (label: string) => m.loadShows().find((x) => x.id === id)!.cues!.find((c) => c.label === label)!.id;
      const out: string[] = [];
      for (let s = 1; s <= SCENES; s++) {
        const ids = Array.from({ length: PER_SCENE }, (_, g) => cueOf(`S${s}G${g + 1}`));
        const { folderId, error } = m.addFolderFromSelection(id, ids, `Scene ${s}`);
        if (!folderId) throw new Error(error ?? 'no folder');
        m.setFolderObsScene(id, folderId, true);
        out.push(folderId);
      }
      m.setShowObsScenes(id, true);
      const failure = await commitDurableWrites();
      if (failure) throw new Error(failure);
      return out;
    },
    { id, SCENES, PER_SCENE },
  );
  await page.goto(`/app#/production/${id}`);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await publishProduction(page);
  await shutStatusPanel(page);
  const slug = await page.evaluate(async (n) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((x) => x.name === n)?.outputSlug ?? null, name);
  expect(slug, 'publishing must mint an output slug').toBeTruthy();

  // The first scene's real link, in a browser context of its own.
  const outCtx = await browser.newContext();
  await outCtx.addInitScript(stamps);
  const air = await outCtx.newPage();
  await air.goto(`/output?production=${encodeURIComponent(slug!)}&scene=${scenes[0]}`);
  await expect.poll(async () => { const r = await readyOf(air); return r ? r.n === r.of && r.n === PER_SCENE : false; }, { timeout: 90_000 }).toBe(true);

  // The second operator page, grid closed in its own tab.
  const other = await context.newPage();
  await other.addInitScript((key) => sessionStorage.setItem(key, '1'), OFF_KEY);
  await other.goto(`/app#/production/${id}`);
  await expect(other.getByTestId('production-page')).toBeVisible();
  await expect(other.getByTestId('program-monitor')).toBeVisible();

  // A row by its label element: the row's text runs the label into its type ("S2G2Graphic"), so a
  // word boundary on the whole row never matches.
  const cue = (p: Page, label: string) =>
    p.getByTestId('cue-list').locator('.pd-cue').filter({ has: p.locator('.pd-cue-label strong', { hasText: new RegExp(`^${label}$`) }) });
  const take = async (p: Page, label: string, verb: 'verb-take' | 'verb-out') => {
    await cue(p, label).getByTestId('select-cue').click();
    await p.getByTestId(verb).click();
  };
  const onAir = (p: Page, label: string) => expect(cue(p, label)).toHaveClass(/\bon-air\b/, { timeout: 15_000 });
  const offAir = (p: Page, label: string) => expect(cue(p, label)).not.toHaveClass(/\bon-air\b/, { timeout: 15_000 });

  const open = async (grid: boolean) => {
    await page.evaluate(([key, off]) => (off ? sessionStorage.setItem(key as string, '1') : sessionStorage.removeItem(key as string)), [OFF_KEY, !grid] as const);
    await page.reload();
    await expect(page.getByTestId('production-page')).toBeVisible();
    await shutStatusPanel(page);
    if (grid) {
      await expect(page.getByTestId('mv-card')).toHaveCount(SCENES);
      // Every card in view: the limit is for 12 VISIBLE cards. The cards' stages are up.
      await page.setViewportSize({ width: 1920, height: 1600 });
      await expect.poll(() => page.locator('[data-testid="mv-card"] [data-testid="mv-stage"]').count(), { timeout: 60_000 }).toBe(SCENES);
      const shown = await page.locator('[data-testid="mv-frame"]').evaluateAll((els) => els.filter((e) => Number(e.getAttribute('data-frames')) > 0).length);
      expect(shown, 'every card holds its frames').toBe(SCENES);
    } else {
      await page.setViewportSize({ width: 1920, height: 1600 });
      await expect(page.getByTestId('program-monitor')).toBeVisible();
      await expect(page.getByTestId('multiview')).toHaveCount(0);
    }
    // Let the stages load before anything is timed.
    await page.waitForTimeout(5_000);
  };

  // A first publish JOINS every scene graphic: each is taken by the page that published
  // (docs/work-specs/obs-scene-operations/spec.md, "Scenes, joins and All out"). Once all sixty are
  // up, every scene goes out, so the measurement starts from nothing on.
  const upRows = page.getByTestId('cue-list').locator('.pd-cue.on-air');
  await expect(upRows).toHaveCount(SCENES * PER_SCENE, { timeout: 120_000 });
  const folderOf = (p: Page, folderName: string) =>
    p.getByTestId('cue-list').locator('.pd-folder').filter({ has: p.getByTestId('folder-name').filter({ hasText: new RegExp(`^${folderName}$`) }) });
  for (let s = 1; s <= SCENES; s++) {
    await folderOf(page, `Scene ${s}`).getByTestId('select-folder').click();
    await page.getByTestId('verb-out').click();
  }
  await expect(upRows).toHaveCount(0, { timeout: 60_000 });

  // During playout: one graphic of every other scene up, from the second page.
  for (let s = 2; s <= SCENES; s++) {
    await take(other, `S${s}G2`, 'verb-take');
    await onAir(other, `S${s}G2`);
  }

  const halves = { grid: { pressToOutput: [] as number[], longest: [] as number[], pressToCard: [] as number[], remoteToCard: [] as number[], frameToCard: [] as number[] }, closed: { pressToOutput: [] as number[], longest: [] as number[], pressToCard: [] as number[], remoteToCard: [] as number[], frameToCard: [] as number[] } };
  const plays = () => air.evaluate(() => Number(document.body.getAttribute('data-plays')));
  const blocks: boolean[] = [true, false, true, false];
  for (const grid of blocks) {
    await open(grid);
    const half = grid ? halves.grid : halves.closed;
    for (let r = 0; r < ROUNDS / 2; r++) {
      // This page's own Take of S1G1.
      const before = await plays();
      await stampsOf(page);
      await stampsOf(air, true);
      await take(page, 'S1G1', 'verb-take');
      await expect.poll(plays, { timeout: 15_000 }).toBe(before + 1);
      await page.waitForTimeout(1_600);
      const mine = await stampsOf(page);
      const out = await stampsOf(air, true);
      const press = mine.find((s) => s.kind === 'press' && s.text === 'verb-take');
      const painted = press && out.find((s) => s.kind === 'gfxPainted' && s.at >= press.at);
      if (press && painted) half.pressToOutput.push(painted.at - press.at);
      if (press) half.longest.push(Math.max(0, ...mine.filter((s) => s.kind === 'longtask' && s.at >= press.at && s.at <= press.at + 1_500).map((s) => Number(s.text))));
      const card = press && mine.find((s) => s.kind === 'card' && s.at >= press.at);
      if (grid && card) half.pressToCard.push(card.at - press.at);
      await take(page, 'S1G1', 'verb-out');
      await offAir(page, 'S1G1');
      await page.waitForTimeout(600);

      // The second page's Take of S1G1: an air change this page hears.
      await stampsOf(page);
      await stampsOf(other);
      await take(other, 'S1G1', 'verb-take');
      await onAir(page, 'S1G1');
      await page.waitForTimeout(1_000);
      const theirs = await stampsOf(other);
      const heard = await stampsOf(page);
      const remote = theirs.find((s) => s.kind === 'press' && s.text === 'verb-take');
      const frame = remote && heard.find((s) => s.kind === 'ws' && s.at >= remote.at);
      const shown = remote && heard.find((s) => s.kind === 'card' && s.at >= remote.at);
      if (grid && remote && shown) half.remoteToCard.push(shown.at - remote.at);
      if (grid && frame && shown) half.frameToCard.push(shown.at - frame.at);
      await take(other, 'S1G1', 'verb-out');
      await offAir(page, 'S1G1');
      await page.waitForTimeout(600);
    }
  }
  await outCtx.close();

  const report = {
    grid: Object.fromEntries(Object.entries(halves.grid).map(([k, v]) => [k, stats(v)])),
    closed: Object.fromEntries(Object.entries(halves.closed).map(([k, v]) => [k, stats(v)])),
  };
  const worse = report.grid.pressToOutput.p95 - report.closed.pressToOutput.p95;
  const verdict = {
    pressToOutputP95WorseMs: worse,
    pressToOutputPass: worse <= 50,
    longestTaskDuringTakeMs: report.grid.longest.max,
    longestTaskPass: report.grid.longest.max <= 200,
    cardP95FromOwnPressMs: report.grid.pressToCard.p95,
    cardP95FromHeardFrameMs: report.grid.frameToCard.p95,
    cardPass: report.grid.pressToCard.max <= 500 && (report.grid.frameToCard.n === 0 || report.grid.frameToCard.max <= 500),
  };
  console.log('obs-scene-operations AC-5, the multiview cost limit:');
  for (const [half, r] of Object.entries(report)) {
    for (const [k, s] of Object.entries(r)) console.log(`  ${half.padEnd(6)} ${k.padEnd(14)} n ${s.n}  median ${s.p50} ms  p95 ${s.p95} ms  slowest ${s.max} ms`);
  }
  console.log(`  verdict ${JSON.stringify(verdict)}`);
  await test.info().attach('multiview-cost.json', { body: JSON.stringify({ report, verdict }, null, 2), contentType: 'application/json' });
  // The instrument measured something in every half.
  expect(report.grid.pressToOutput.n).toBeGreaterThanOrEqual(ROUNDS - 2);
  expect(report.closed.pressToOutput.n).toBeGreaterThanOrEqual(ROUNDS - 2);
  expect(report.grid.pressToCard.n).toBeGreaterThanOrEqual(ROUNDS - 2);
});
