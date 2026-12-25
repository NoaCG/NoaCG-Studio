// covers: app.html, src/main.tsx, src/model/practicePage.ts, src/control/practiceSeal.ts, src/control/pretendBridge.ts
// covers: src/backend/practiceGuard.ts, src/components/home/PracticePage.tsx, src/app/router.ts, src/control/playoutLink.ts
// covers: scripts/practice-seal-engines.mjs
//
// PRACTISING A WHOLE SHOW (docs/work-specs/practice-run/spec.md): the page at /app?practice runs a
// production and nothing reaches any equipment. The first test needs no app: it tries every way a
// browser can send, from a page and from a graphic's frame (AC-2). The others walk a production: a
// practice in which a cue is taken and nothing is asked of the Bridge, then the ordinary page with
// everything as it was (AC-1, AC-4); no show without the browser's refusal (AC-3); and no practice
// of a published show (AC-7). NoaCG Bridge is faked at the network layer and counts.

import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { settleDurableWrites } from './_durable';
import { evaluateInPage } from './_evaluate';
import { BRIDGE, TOKEN, fakeBridge, seedSettings } from './_fakeBridge';
import { parkFocusOffControls } from './_keys';
import { judge, tryEveryWay } from '../scripts/practice-seal-engines.mjs';

const practice = (id: string) => `/app?practice#/production/${id}`;

/** A production with a graphic, then a light cue with an On Out message. */
async function showWithLights(page: Page): Promise<string> {
  await bootstrapGraphic(page, 'Hairline');
  const id = await openProductionWithCurrent(page, 'Quiz evening');
  await evaluateInPage(page, async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const landed = ({ error }: { error: string | null }) => { if (error) throw new Error(error); };
    landed(m.saveOscDestination(id, { id: 'desk', name: 'Lighting desk', host: '192.168.1.40', port: 8830 } as never));
    const made = m.addOscCue(id, 'desk');
    landed(made);
    landed(m.setCueControl(id, made.cueId!, { v: 1, kind: 'osc', destinationId: 'desk', address: '/go', args: [], out: { address: '/release', args: [] } }));
    m.updateShowCue(id, made.cueId!, { label: 'Lights' });
  }, id);
  await settleDurableWrites(page);
  return id;
}

test('a practice page sends nothing to a device in any way a browser has', async ({ browser }) => {
  judge(await tryEveryWay(browser));
});

test('a whole practice asks nothing of the Bridge and leaves the ordinary page as it was', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state', 'playback', 'sequence', 'osc'] });
  const id = await showWithLights(page);
  const cue = (name: string) => page.locator('.pd-cue', { hasText: name });
  const take = async (name: string) => {
    await cue(name).getByTestId('select-cue').click();
    await parkFocusOffControls(page);
    await page.keyboard.press('Space');
  };

  // What a real run left in this tab, which the practice neither reads nor changes.
  const owed = { [`spx-gfx-osc-sent:${id}`]: '{"folder":["cue"]}', [`spx-gfx-osc-steps:${id}`]: '{"folder":"cue"}' };
  await page.evaluate((kept) => { for (const [key, value] of Object.entries(kept)) sessionStorage.setItem(key, value); }, owed);
  // Counted from here on, by the Bridge's address and by the one that stands for it in practice.
  let asked = 0;
  page.on('request', (request) => { if (request.url().startsWith(BRIDGE) || request.url().includes('practice.invalid')) asked += 1; });
  // By way of a page without the app, so the ordinary page's last requests are not the practice's.
  await page.goto('/privacy');
  asked = 0;
  // The practice: opened by its address, and said across the page.
  await page.goto(practice(id));
  await expect(page.getByTestId('practice-band')).toContainText('Nothing reaches your equipment.');
  await expect(page.getByTestId('production-page')).toBeVisible();
  const settings = await evaluateInPage(page, async () => (await __noacgImport('/src/control/playoutLink.ts')).loadPlayoutSettings());
  expect(settings, 'the studio\'s channels').toMatchObject({ clipChannel: 2, channels: [{ name: 'Graphics' }, { name: 'Inserts' }] });
  expect(JSON.stringify(settings), 'and not its pairing').not.toContain(TOKEN);

  // The graphic goes on air in the page's own monitor. The light cue is refused: no equipment yet.
  await take('Hairline');
  await expect(cue('Hairline')).toHaveClass(/up-here/);
  await take('Lights');
  await expect(page.getByTestId('production-page')).toContainText('Lights was not sent');
  await expect(cue('Lights').getByTestId('cue-osc-sent')).toHaveCount(0);
  await expect(cue('Lights').getByTestId('cue-osc-owed')).toHaveCount(0);

  // A page of the ordinary app is a load of the ordinary app.
  expect(asked, 'the practice asked the Bridge nothing').toBe(0);
  expect(fake.osc).toEqual([]);
  expect(await page.evaluate((keys) => Object.fromEntries(keys.map((key) => [key, sessionStorage.getItem(key)])), Object.keys(owed))).toEqual(owed);
  await page.evaluate((keys) => { for (const key of keys) sessionStorage.removeItem(key); }, Object.keys(owed));
  await page.evaluate(() => { location.hash = '#/home'; });
  await expect(page).toHaveURL(/\/app#\/home$/);
  await expect(page.getByTestId('practice-band')).toHaveCount(0);

  // The ordinary page: nothing is on air, nothing is owed, and it sends as before.
  await page.goto(practice(id));
  await page.getByTestId('practice-end').click();
  await expect(page).toHaveURL(new RegExp(`/app#/production/${id}$`));
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('practice-band')).toHaveCount(0);
  await expect(cue('Hairline')).not.toHaveClass(/up-here/);
  await expect.poll(() => asked, 'the ordinary page asks the Bridge').toBeGreaterThan(0);
  expect(fake.osc, 'opening it sends nothing').toEqual([]);
  await take('Lights');
  await expect.poll(() => fake.osc.map((o) => o.address)).toEqual(['/go']);
  expect(errors).toEqual([]);
});

test('a published production cannot be practised, nor one published while it is practised', async ({ page }) => {
  await bootstrapGraphic(page, 'Hairline');
  const id = await openProductionWithCurrent(page, 'Quiz evening');
  await settleDurableWrites(page);
  await page.goto(practice(id));
  await expect(page.getByTestId('production-page')).toBeVisible();

  // The record a teammate's publish brings.
  await evaluateInPage(page, async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.upsertShow({ ...m.loadShows().find((s) => s.id === id)!, hostedSlug: 'quiz-evening', updatedAt: new Date().toISOString() });
  }, id);
  await expect(page.getByTestId('practice-ended')).toContainText('This production was published. Practice has ended.');
  await expect(page.getByTestId('production-page')).toHaveCount(0);
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('practice-ended')).toBeVisible();
  await expect(page.getByTestId('production-page')).toHaveCount(0);
});

test('an address that names no production to practise is the ordinary app', async ({ page }) => {
  for (const [from, to] of [['/app?practice#/home', '/app#/home'], ['/app?practice&x=1#/production/none', '/app?x=1#/production/none']]) {
    await page.goto(from);
    await expect(page).toHaveURL((url) => url.pathname + url.search + url.hash === to);
    await expect(page.getByTestId('practice-band')).toHaveCount(0);
  }
});

test.describe('in a browser that does not refuse', () => {
  // Playwright takes every content policy out of the page, as a broken or foreign browser might.
  test.use({ bypassCSP: true });
  test('no production is drawn and the pretend Bridge does not answer', async ({ page }) => {
    await page.goto(practice('any'));
    await expect(page.getByTestId('practice-refused')).toContainText('Practice could not open', { timeout: 15_000 });
    await expect(page.getByTestId('production-page')).toHaveCount(0);
    const answer = await evaluateInPage(page, async () => {
      const { pretendBridge, PRETEND_ADDRESS } = await __noacgImport('/src/control/pretendBridge.ts');
      return pretendBridge(`${PRETEND_ADDRESS}/health`).then(() => 'answered', (e: Error) => e.message);
    });
    expect(answer).toBe('Practice is not open.');
  });
});
