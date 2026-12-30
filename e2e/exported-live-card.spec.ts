// covers: src/control/{controllerCardsPageJs,productionControllerHtml,liveCard,cardWords,pinChips}.ts
// covers: src/export/{controllerCards,controllerPins,showExport}.ts, src/styles/live-card.css
//
// THE LIVE CARD ON THE EXPORTED CONTROLLER (#4685): what its Play, Out, ⚡ and ± send, and what it says is up,
// when the page's own presses race each other, when the relay fails, and when somebody else plays the graphic.
// What a card is made of is scripts/controller-cards.test.mjs; its ⚡ and ± payloads are
// e2e/production-controls.spec.ts.

import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Locator, type Page, type Route } from '@playwright/test';
import { awaitDurableReady } from './_durable';
import { relayServe, routeOrigin } from './_relay';

const ORIGIN = 'http://live-card-host.local';
const SCORE = 'Score <i>A</i>';
const LONG = { f0: 'International Football Club Helsinki Reds', f2: 'International Football Club Helsinki Blues' };
type Msg = { t: string; cue?: string | null; data?: Record<string, string>; payload?: Record<string, string> };

/** A show with a scoreboard and a podium board on ONE layer, both pinned, the podiums with two pinned cues, and a
 *  pinned strap that has nothing to press. Gives its package's files. */
async function packaged(page: Page, last = 'Final'): Promise<Map<string, string>> {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  await awaitDurableReady(page);
  const files = await page.evaluate(async ({ SCORE, names, last }) => {
    const { variantById, variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { withPinnedGraphic, withPinnedItem } = await __noacgImport('/src/model/profile.ts');
    const id = shows.createShowNamed('Card Night, the last evening of the winter league').id;
    const show = () => shows.loadShows().find((s) => s.id === id)!;
    const pool = [[SCORE, variantById('sb03')!, 20], ['Podiums', variantById('sb22')!, 20], ['Strap', variantsFor('lower-third')[0], 21]] as const;
    for (const [name, variant, layer] of pool) {
      shows.addGraphicToShow(id, { ...variant.create({}), name });
      shows.setShowGraphicLayer(id, show().graphics.at(-1)!.id, layer);
    }
    const [score, semi, strap] = show().cues!;
    shows.updateShowCue(id, score.id, { label: 'Kick-off', values: { ...score.values, ...names } });
    shows.updateShowCue(id, semi.id, { label: 'Semi' });
    shows.updateShowCue(id, strap.id, { label: last === 'Final' ? 'Anna' : last });
    shows.addShowCue(id, semi.sourceId, { label: last });
    const final = show().cues!.find((c) => c.label === last)!;
    let profile = [final, semi, strap].reduce((p, c) => withPinnedItem(p, { kind: 'cue', id: c.id }, true), undefined as ReturnType<typeof withPinnedItem> | undefined);
    for (const [name] of pool) profile = withPinnedGraphic(profile, name, true, pool.map((g) => g[0]));
    shows.setShowProfile(id, profile!);
    const zip = await buildShowZipFor(show(), 'html-overlay');
    const out: Record<string, string> = {};
    for (const n of Object.keys(zip.files)) {
      if (!zip.files[n].dir && /\.(html|json)$/.test(n)) out[n.replace(/^[^/]+\//, '')] = await zip.file(n)!.async('string');
    }
    return out;
  }, { SCORE, names: LONG, last });
  return new Map(Object.entries(files));
}

async function open(context: BrowserContext, serve: (route: Route) => unknown, path = 'controller.html', before?: (page: Page) => Promise<unknown>): Promise<Page> {
  const page = await context.newPage();
  page.on('pageerror', (e) => { throw e; });
  await routeOrigin(page, ORIGIN, serve);
  await before?.(page);
  await page.goto(`${ORIGIN}/${path}`, { waitUntil: 'load' });
  return page;
}

function card(page: Page, graphic: string) {
  const root = page.locator(`[data-testid="live-block"][data-graphic="${graphic}"]`);
  return {
    root,
    state: root.getByTestId('live-card-state'),
    play: (name?: string) => (name ? root.getByTestId('live-block-play').filter({ hasText: name }) : root.getByTestId('live-block-play')),
    out: root.getByTestId('live-block-out'),
    goal: root.getByTestId('cue-action-goalA'),
    plus: root.getByTestId('live-number-f1-up'),
    figure: root.getByTestId('live-value-f1'),
  };
}

test('quick presses on the card: one Take, plus counts each, a failed send takes its figure back, and Out and Play in either order end on the last', async ({ page, context }) => {
  test.setTimeout(120_000);
  const { serve, rows } = relayServe(await packaged(page));
  const ctl = await open(context, serve);
  const program = (from = 0) => rows.slice(from).filter((r) => r.stream === 'program').map((r) => r.msg as Msg);
  const a = card(ctl, SCORE);
  const b = card(ctl, 'Podiums');

  // Off air: the figures and names of the one cue a Play would send. A name is text, never markup.
  await expect(a.state).toHaveText('Off air');
  await expect(a.root.getByTestId('live-block-name')).toHaveText(SCORE);
  await expect(a.figure).toHaveText('0');
  await expect(a.out).toBeDisabled();
  await expect(a.goal).toBeDisabled();
  await expect(a.root.getByTestId('live-card-team').first()).toHaveAttribute('aria-label', LONG.f0);
  await expect(b.play()).toHaveText(['Play Final', 'Play Semi']);
  // The strap has nothing to press: no card, and its pinned cue keeps its chip. The cues on a card have none.
  await expect(ctl.getByTestId('live-block')).toHaveCount(2);
  await expect(ctl.getByTestId('pin-chip')).toHaveText(['Off airAnnaPlayOut']);

  const at = await a.play().boundingBox();
  await a.play().dblclick();
  await expect(a.state).toHaveText('On air');
  await ctl.waitForTimeout(400);
  expect(program().map((m) => m.t), 'a double press is one Take').toEqual(['update', 'play', 'cue']);
  await expect(a.play()).toBeDisabled();
  expect(await a.play().boundingBox(), 'nothing moves when it goes on air').toEqual(at);

  // Two presses in one go count two; a third that never reaches the relay takes its figure back.
  await a.plus.dblclick();
  await expect(a.figure).toHaveText('2');
  await expect.poll(() => program().filter((m) => m.t === 'update').map((m) => m.data!.f1)).toEqual([program()[0].data!.f1, '1', '2']);
  const lost: Route[] = [];
  await ctl.route(`${ORIGIN}/relay/send`, (route) => void lost.push(route), { times: 1 });
  await a.plus.click();
  await expect(a.figure).toHaveText('3');
  await lost[0].abort();
  await expect(a.figure).toHaveText('2');

  await a.out.dblclick();
  await expect(a.state).toHaveText('Off air');
  await expect(a.play()).toBeEnabled();

  // Its Take still on the way is said, and a second one is refused.
  const slow: Route[] = [];
  await ctl.route(`${ORIGIN}/relay/send`, (route) => void slow.push(route), { times: 1 });
  await a.play().click();
  await expect(a.state).toHaveText('Sending');
  await expect(a.play()).toBeDisabled();
  await expect(a.out).toBeEnabled();
  await expect.poll(() => slow.length).toBe(1);
  await serve(slow[0]);
  await expect(a.state).toHaveText('On air');

  // Out and Play in one go end on the one pressed last.
  const both = (first: Locator, then: Locator) =>
    Promise.all([first.elementHandle(), then.elementHandle()]).then((pair) =>
      ctl.evaluate(([one, two]) => {
        (one as HTMLElement).click();
        return new Promise<void>((done) => setTimeout(() => { (two as HTMLElement).click(); done(); }, 30));
      }, pair),
    );
  let from = rows.length;
  await both(a.out, a.play());
  await expect.poll(() => program(from).map((m) => m.t)).toEqual(['stop', 'cue', 'update', 'play', 'cue']);
  await expect(a.state).toHaveText('On air');
  await a.out.click();
  await expect(a.state).toHaveText('Off air');
  from = rows.length;
  await both(a.play(), a.out);
  await expect.poll(() => program(from).map((m) => m.t)).toEqual(['update', 'play', 'cue', 'stop', 'cue']);
  await expect(a.state).toHaveText('Off air');

  // The other graphic of the layer takes it off, and each cue has a Play of its own.
  await b.play('Final').click();
  await expect(b.state).toHaveText('On air');
  await expect(a.state).toHaveText('Off air');
  await expect(b.play('Final')).toBeDisabled();
  await b.play('Semi').click();
  await expect(b.play('Semi')).toBeDisabled();
  await expect(b.play('Final')).toBeEnabled();
  await expect(b.root.locator('.pd-card-cue')).toHaveText('Semi');

  // The page's own TAKE and Out, with the card on screen.
  await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  await ctl.locator('#v-take').click();
  await expect(a.state).toHaveText('On air');
  await expect(b.state).toHaveText('Off air');
});

test('when the relay fails the card says what it knows: last heard, not answered yet, checking, or no relay', async ({ page, context }, testInfo) => {
  test.setTimeout(120_000);
  const files = await packaged(page);
  const { serve, rows } = relayServe(files);
  const ctl = await open(context, serve);
  const a = card(ctl, SCORE);
  const dead = (route: Route) => route.abort();
  const die = (p: Page) => p.route(`${ORIGIN}/relay/log*`, dead);
  const back = (p: Page) => p.unroute(`${ORIGIN}/relay/log*`, dead);

  await a.play().click();
  await expect(a.state).toHaveText('On air');
  await die(ctl);
  await expect(a.state).toHaveText('Last heard on air');
  await expect(a.out).toBeEnabled();
  await back(ctl);
  await expect(a.state).toHaveText('On air');
  await a.out.click();
  await expect(a.state).toHaveText('Off air');

  // The relay dies between a Take and its answer: neither on nor off is claimed, and Out can be pressed.
  await die(ctl);
  await expect(a.state).toHaveText('Last heard off air');
  await ctl.route(`${ORIGIN}/relay/send`, dead, { times: 1 });
  await a.play().click();
  await expect(a.state).toHaveText('Not answered yet');
  await expect(a.out).toBeEnabled();
  await expect(a.play()).toBeEnabled();
  await back(ctl);
  await expect(a.state).toHaveText('Off air');
  // It took the Take and died before it said so: the log tells.
  await ctl.route(`${ORIGIN}/relay/send`, async (route) => {
    for (const item of (route.request().postDataJSON() as { items: { graphic: string; msg: unknown }[] }).items) rows.push({ id: (rows.at(-1)?.id ?? 0) + 1, at: Date.now(), stream: 'program', ...item });
    await route.abort();
  }, { times: 1 });
  await a.play().click();
  await expect(a.state).toHaveText('On air');

  await a.out.click();
  await expect(a.state).toHaveText('Off air');
  // An answer later than a send's window: until it is in, the log saying nothing does not say off air.
  const late: Route[] = [];
  await ctl.route(`${ORIGIN}/relay/send`, (route) => void late.push(route), { times: 1 });
  await a.play().click();
  await expect(a.state).toHaveText('Not answered yet', { timeout: 10_000 });
  await ctl.waitForTimeout(500);
  await expect(a.state).toHaveText('Not answered yet');
  await expect(a.out).toBeEnabled();
  await serve(late[0]);
  await expect(a.state).toHaveText('On air');

  // Opened mid-show with a first read that never ends: nothing is claimed, Out works, and Play waits 5 s at the most.
  const hung = await open(context, serve, 'controller.html', (p) => p.route(`${ORIGIN}/relay/log?after=0`, () => {}));
  const h = card(hung, SCORE);
  await expect(h.state).toHaveText('Checking what is on air');
  await expect(h.figure).toHaveText('–');
  await expect(h.play()).toBeDisabled();
  await expect(h.out).toBeEnabled();
  await expect(h.play()).toBeEnabled({ timeout: 8_000 });
  await hung.close();

  // No relay at all, and the page opened as a file: it says so and sends nothing.
  const sent = rows.length;
  const file = testInfo.outputPath('controller.html');
  writeFileSync(file, files.get('controller.html')!);
  const alone = await context.newPage();
  await alone.goto(pathToFileURL(file).href);
  for (const p of [await open(context, serve, 'controller.html', (q) => q.route(`${ORIGIN}/relay/ping`, dead)), alone]) {
    const c = card(p, SCORE);
    await expect(c.state).toHaveText('No relay');
    for (const button of [c.play(), c.out, c.goal, c.plus]) await expect(button).toBeDisabled();
    await expect(p.getByTestId('pin-state')).toHaveText('No relay');
    await p.close();
  }
  expect(rows.length).toBe(sent);
});

test('what others do shows on the card: the per-graphic panel, a second window, and a cue this package does not know', async ({ page, context }) => {
  test.setTimeout(120_000);
  const { serve, rows } = relayServe(await packaged(page));
  const ctl = await open(context, serve);
  const a = card(ctl, SCORE);
  const last = () => rows.at(-1)!.msg as Msg;
  await a.play().click();
  await a.plus.dblclick();
  await expect(a.figure).toHaveText('2');

  // Opened mid-show: what is up, its figure, and a press that counts on from it.
  const second = await open(context, serve);
  const two = card(second, SCORE);
  await expect(two.state).toHaveText('On air');
  await expect(two.play()).toBeDisabled();
  await expect(two.figure).toHaveText('2');
  await two.plus.click();
  await expect(a.figure).toHaveText('3');

  // The per-graphic panel stops and plays with no cue row: both windows, and one opened later, say the same.
  const panel = await open(context, serve, 'show_controlpanel.html');
  const its = panel.locator('.card', { hasText: SCORE });
  await its.getByRole('button', { name: '■ Stop' }).click();
  const between = card(await open(context, serve), SCORE);
  for (const c of [a, two, between]) {
    await expect(c.state).toHaveText('Off air');
    await expect(c.goal).toBeDisabled();
    await expect(c.play()).toBeEnabled();
  }
  await its.getByRole('button', { name: '▶ Play' }).click();
  const late = card(await open(context, serve), SCORE);
  for (const c of [a, two, between, late]) await expect(c.state).toHaveText('On air');
  // Opened between the two it never heard which cue: it says so, and its Out works like the others'.
  await expect(between.goal).toHaveAttribute('title', 'This page does not know which cue is on air.');
  await expect(between.out).toBeEnabled();
  const played = (rows.findLast((r) => (r.msg as Msg).data?.f1 !== undefined)!.msg as Msg).data!.f1;
  await expect(late.figure).toHaveText(played);
  await expect(a.figure).toHaveText(played);
  await a.plus.click();
  await expect.poll(() => last().data?.f1).toBe(String(Number(played) + 1));
  await two.out.click();
  for (const c of [a, two, between, late]) await expect(c.state).toHaveText('Off air');

  // A cue made after this package was: on air, with air's figure, nothing to count from and an Out that works.
  const push = (graphic: string, ...msgs: Msg[]) => msgs.forEach((msg) => rows.push({ id: rows.at(-1)!.id + 1, at: Date.now(), graphic, stream: 'program', msg }));
  push(SCORE, { t: 'update', data: { f1: '7' }, cue: 'made-later' }, { t: 'play' }, { t: 'cue', cue: 'made-later' });
  await expect(a.state).toHaveText('On air');
  await expect(a.figure).toHaveText('7');
  await expect(a.plus).toBeDisabled();
  await expect(a.goal).toBeDisabled();
  await expect(a.goal).toHaveAttribute('title', 'This page does not know which cue is on air.');
  await expect(a.play()).toBeEnabled();
  await a.out.click();
  await expect(a.state).toHaveText('Off air');
  // Played with no cue ever named: the chip of a cue that may be the one says as much as is known.
  push('Strap', { t: 'play' });
  await expect(ctl.getByTestId('pin-state')).toHaveText('On air?');
});

test('the card fits a big screen, a laptop and a phone, on air and off', async ({ page, context }) => {
  test.setTimeout(120_000);
  const { serve } = relayServe(await packaged(page, `Final ${'and a long name '.repeat(6)}${'x'.repeat(60)}`));
  const ctl = await open(context, serve);
  const a = card(ctl, SCORE);
  // The sheet both pages share is what sizes its buttons, not this page's own.
  for (const button of [a.play(), a.goal]) await expect(button).toHaveCSS('font-size', '12.5px');
  for (const width of [1920, 1366, 1000, 375, 360, 320]) {
    await ctl.setViewportSize({ width, height: 900 });
    const places = () => Promise.all([a.root, ...['#v-take', '#v-retake', '#v-next', '#v-out'].map((id) => ctl.locator(id))].map((it) => it.boundingBox()));
    const off = await places();
    await ctl.locator('#v-take').click();
    await expect(a.state).toHaveText('On air');
    await expect(ctl.locator('#v-take')).toContainText('TAKE OFF');
    expect(await places(), `${width}: nothing moves, the card or the buttons beside TAKE`).toEqual(off);
    // Nor when a second graphic, with a long name, joins it.
    await ctl.getByTestId('pin-play').click();
    await expect(ctl.getByTestId('pin-state')).toHaveText('On air');
    expect(await places(), `${width}: nor with two on air`).toEqual(off);
    const outside = await ctl.evaluate(() =>
      Array.from(document.querySelectorAll('.pd-card')).flatMap((c) => {
        const box = c.getBoundingClientRect();
        const rail = document.querySelector('.rail')!.getBoundingClientRect();
        const over = (r: DOMRect) => r.left < box.left || r.right > box.right + 0.5 || r.top < box.top || r.bottom > box.bottom + 0.5;
        const cut = Array.from(c.querySelectorAll('button, .pd-card-value, .pd-card-state')).filter((el) => (el as HTMLElement).offsetParent && (over(el.getBoundingClientRect()) || (!el.matches('.pd-card-play') && el.scrollWidth > el.clientWidth + 1)));
        return [...cut.map((el) => el.textContent), ...(innerWidth <= 900 && box.bottom > rail.top ? ['under the rundown'] : [])];
      }),
    );
    expect(outside, `${width}: nothing cut off`).toEqual([]);
    expect(await ctl.locator('.verbs button:visible').evaluateAll((all) => all.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent)), `${width}: every word of the TAKE row`).toEqual([]);
    expect(await ctl.evaluate(() => document.querySelector('main')!.scrollWidth - innerWidth), `${width}: no sideways scroll`).toBeLessThanOrEqual(0);
    await expect(ctl.locator('#v-allout'), `${width}: a long show name leaves All out in the window`).toBeInViewport({ ratio: 1 });
    if (width <= 375) expect((await a.plus.boundingBox())!.height, 'a finger’s height').toBeGreaterThanOrEqual(40);
    await ctl.locator('#v-allout').click();
    await expect(a.state).toHaveText('Off air');
    await expect(ctl.getByTestId('pin-state')).toHaveText('Off air');
  }
});
