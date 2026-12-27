// covers: app.html, src/main.tsx, src/model/practicePage.ts, src/control/practiceSeal.ts, src/control/pretendBridge.ts
// covers: src/backend/practiceGuard.ts, src/components/home/PracticePage.tsx, src/app/router.ts, src/control/playoutLink.ts
// covers: scripts/practice-seal-engines.mjs, src/control/practiceCues.ts, src/control/practiceLayer.ts
// covers: src/control/practiceList.ts, src/control/practiceWords.ts, src/control/practiceStudio.ts, src/control/pretendStudio.ts, src/control/pretendCaspar.ts
// covers: cli/src/usageError.ts, cli/src/playout/act.ts, cli/src/playout/action.ts, cli/src/playout/adapters/casparcgLogic.ts
// covers: cli/src/playout/amcpText.ts, cli/src/playout/companionRequest.ts, cli/src/playout/cueAnswers.ts
// covers: cli/src/playout/httpCueMessage.ts, cli/src/playout/info.ts, cli/src/playout/midiMessage.ts, cli/src/playout/midiSending.ts
// covers: cli/src/playout/oscMessage.ts, cli/src/playout/picture.ts, cli/src/playout/protocol.ts, cli/src/playout/runner.ts
// covers: cli/src/playout/slots.ts, cli/src/playout/readings.ts, cli/src/playout/vmixState.ts, cli/src/playout/vmixPlayers.ts
// covers: cli/src/playout/vmixMediaRules.ts, cli/src/playout/vmixClipTimer.ts, cli/src/playout/adapters/vmixLogic.ts
// covers: cli/src/playout/adapters/obsLogic.ts, cli/src/playout/adapters/ografLogic.ts
// covers: src/control/pretendVmix.ts, src/control/pretendObs.ts, src/control/pretendOgraf.ts
//
// PRACTISING A WHOLE SHOW (docs/work-specs/practice-run/spec.md): the page at /app?practice runs a
// production and nothing reaches any equipment. The first test needs no app: it tries every way a
// browser can send, from a page and from a graphic's frame (AC-2). The others walk a production: a
// practice in which every kind of cue is taken, a score is pressed and a name typed, and nothing is asked of the
// Bridge, then the ordinary page with everything as it was but the name (AC-1, AC-4, AC-5); no show without the browser's refusal (AC-3); and no practice
// of a published show (AC-7). NoaCG Bridge is faked at the network layer and counts.

import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { settleDurableWrites } from './_durable';
import { evaluateInPage } from './_evaluate';
import { BRIDGE, TOKEN, fakeBridge, seedSettings } from './_fakeBridge';
import { parkFocusOffControls } from './_keys';
import { judge, tryEveryWay } from '../scripts/practice-seal-engines.mjs';

const practice = (id: string) => `/app?practice#/production/${id}`;

/** A production with a score, a light cue with an On Out message, one like it still locked, a clip, and a
 *  graphic in OBS and on an OGraf server. */
async function showWithLights(page: Page): Promise<string> {
  await bootstrapGraphic(page, { name: 'House Score' });
  const id = await openProductionWithCurrent(page, 'Quiz evening');
  await evaluateInPage(page, async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const landed = ({ error }: { error: string | null }) => { if (error) throw new Error(error); };
    landed(m.saveOscDestination(id, { id: 'desk', name: 'Lighting desk', host: '192.168.1.40', port: 8830 } as never));
    const made = m.addOscCue(id, 'desk');
    landed(made);
    landed(m.setCueControl(id, made.cueId!, { v: 1, kind: 'osc', destinationId: 'desk', address: '/go', args: [], out: { address: '/release', args: [] } }));
    m.updateShowCue(id, made.cueId!, { label: 'Lights' });
    landed(m.addPlayoutItems(id, [{ kind: 'media', name: 'OPENER', adapter: 'casparcg', channel: 2 }], { output: { channel: 1, layer: 20 } }));
    landed(m.addPlayoutItems(id, [{ kind: 'template', name: 'Map vote', adapter: 'obs', obs: { scene: 'Game', source: 'Vote' } }]));
    const place = { rendererId: 'r', rendererName: 'Studio A', renderTarget: { layerId: '2' }, targetName: 'Layer 2' };
    landed(m.addOgrafGraphic(id, { id: 'strap', name: 'Strap', manifest: { id: 'strap', name: 'Strap', stepCount: 1 }, place } as never));
    const show = m.loadShows().find((s) => s.id === id)!;
    const message = { v: 1, kind: 'osc', destinationId: 'desk', address: '/smoke', args: [] };
    // The score is timed and in a folder: a count over PROGRAM, and a folder to pin.
    const [score, ...others] = show.cues!;
    m.upsertShow({ ...show, folders: [{ id: 'break', name: 'Break', mode: 'together' }], cues: [{ ...score, folderId: 'break', auto: { after: 600, then: 'out' } }, ...others, { id: 'smoke', sourceId: '', source: 'control', label: 'Smoke', values: {}, control: { v: 1, kind: 'held', message } } as never], updatedAt: new Date().toISOString() });
  }, id);
  await settleDurableWrites(page);
  return id;
}

/** Every word on the production page, tooltips included, that claims air or a send (Q10). */
const claims = (page: Page) => page.getByTestId('production-page').evaluate((root: HTMLElement) =>
  [root.innerText, ...[...root.querySelectorAll('[title], [aria-label]')].filter((e) => (e as HTMLElement).offsetParent).flatMap((e) => [e.getAttribute('title'), e.getAttribute('aria-label')])]
    .flatMap((text) => (text ?? '').split('\n')).filter((text) => /\bon air\b|\bsent\b/i.test(text.replace(/what would have been sent|would not be sent/gi, ''))));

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

  await expect(page).toHaveTitle('PRACTICE Quiz evening - NoaCG Studio');
  const rows = page.getByTestId('practice-row');
  await expect(rows).toHaveCount(0);
  await expect(page.getByTestId('practice-untried')).toHaveText('Not tried yet: House Score, Lights, OPENER, Map vote, Strap, Smoke');
  await expect(page.getByTestId('practice-not-ready')).toHaveText('1 locked cue');
  // What acts on the studio is not there; the data page opens here, not as a second practice.
  await page.getByTestId('production-setup').click();
  for (const gone of ['setup-practice', 'setup-links', 'setup-playout-settings', 'panel-open', 'production-status']) await expect(page.getByTestId(gone)).toHaveCount(0);
  await page.getByTestId('setup-data').click();
  await expect(page).toHaveURL(/practice#\/production\/.*\/data$/);
  await expect(page.getByTestId('practice-band')).toBeVisible();
  await page.goBack();

  // The pretend systems have only what the show names, so nothing is added from them.
  await expect(page.getByRole('button', { name: /From (OBS|OGraf|vMix)|CasparCG files/ })).toHaveCount(0);

  // The score goes up in the page's own monitor and takes a goal; then a name is corrected.
  await take('House Score');
  await expect(cue('House Score')).toHaveClass(/up-here/);
  // Its dashes and its UP are the practice's blue, not the red of PROGRAM (#4552).
  await expect(cue('House Score')).toHaveCSS('border-top-color', 'rgb(124, 196, 255)');
  await expect(cue('House Score').locator('.pd-tag.up')).toHaveCSS('color', 'rgb(124, 196, 255)');
  // The folder's own panel says it in the same blue.
  await page.locator('.pd-folder', { hasText: 'Break' }).getByTestId('select-folder').click();
  await expect(page.locator('.pd-folder-editor .pd-tag.up').first()).toHaveCSS('color', 'rgb(124, 196, 255)');
  await cue('House Score').getByTestId('select-cue').click();
  await page.getByTestId('cue-action-goalA').click();
  await expect(page.getByTestId('cue-field-f1')).toHaveValue('1');
  await page.getByTestId('cue-field-f0').fill('HOM');
  await page.getByTestId('cue-field-f0').blur();
  await page.getByTestId('cue-action-goalA').click();
  await expect(page.getByTestId('cue-field-f1')).toHaveValue('2');
  // The lights answer as the Bridge would, their On Out owed. The locked cue goes too, and stays locked.
  await take('Lights');
  await expect(cue('Lights').getByTestId('cue-osc-owed')).toHaveCount(1);
  await take('Smoke');
  await expect(cue('Smoke').getByTestId('cue-osc-sent')).toHaveCount(1);
  await expect(cue('Smoke').getByTestId('cue-lock')).toHaveCount(1);
  await expect(page.getByTestId('osc-send-test')).toHaveCount(0);
  await expect(rows.first()).toContainText('Smoke');
  await expect(rows.first()).toContainText('Lighting desk 192.168.1.40:8830');
  await expect(rows.first()).toContainText('/smoke');
  await expect(rows.first()).toContainText('Locked in the show');
  await expect(page.getByTestId('locked-review')).toHaveCount(0);
  // The clip plays on the pretend CasparCG and is taken off.
  await take('OPENER');
  await expect(cue('OPENER')).toHaveClass(/on-air/);
  // Nothing is on air in a practice, so no row is red: it wears the practice line's blue (#4542).
  expect(await cue('OPENER').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(16, 52, 77)');
  await expect(cue('OPENER').getByTestId('cue-length')).toHaveText(/^-0:0\d/);
  await expect(rows.first()).toContainText('Play OPENER');
  await expect(rows.first()).toContainText('Length not known');
  // So do the graphics in OBS and on the OGraf server, though this studio has set up neither.
  await take('Map vote');
  await expect(cue('Map vote')).toHaveClass(/on-air/);
  await expect(rows.first()).toContainText('OBS, scene Game, source Vote');
  await take('Strap');
  await expect(cue('Strap')).toHaveClass(/on-air/);
  await expect(rows.first()).toContainText('Studio A · Layer 2');
  await expect(page.getByTestId('practice-untried')).toHaveCount(0);
  await expect(page.getByTestId('program-monitor-name')).toHaveText('PROGRAM · PRACTICE');
  await page.getByTestId('folder-menu').click();
  await page.getByRole('menuitem', { name: 'Pin folder' }).click();
  await expect(page.getByTestId('pin-chip')).toHaveAttribute('data-live', 'true');
  await expect(page.getByTestId('program-auto')).toBeVisible();
  expect(await claims(page), 'nothing here is on air or sent').toEqual([]);
  await page.getByTestId('verb-out-all').click();
  for (const name of ['OPENER', 'Map vote', 'Strap']) await expect(cue(name)).not.toHaveClass(/on-air/);

  // Of all that the show keeps the typed name, and nothing a press did.
  await settleDurableWrites(page);
  const kept = await evaluateInPage(page, async (id) => {
    const show = (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)!;
    return { score: show.cues![0].values, smoke: (show.cues!.find((c) => c.id === 'smoke')!.control as { kind: string }).kind, frames: show.playoutItems![0].frames };
  }, id);
  expect(kept).toEqual({ score: expect.objectContaining({ f0: 'HOM', f1: '0' }), smoke: 'held' });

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
  await cue('House Score').getByTestId('select-cue').click();
  await page.getByTestId('cue-field-f2').fill('AWY');
  await page.getByTestId('practice-end').click();
  await expect(page).toHaveURL(new RegExp(`/app#/production/${id}$`));
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('practice-band')).toHaveCount(0);
  await expect(cue('House Score')).not.toHaveClass(/up-here/);
  await cue('House Score').getByTestId('select-cue').click();
  await expect(page.getByTestId('cue-field-f2'), 'typed as practice ended').toHaveValue('AWY');
  await expect.poll(() => asked, 'the ordinary page asks the Bridge').toBeGreaterThan(0);
  expect(fake.osc, 'opening it sends nothing').toEqual([]);
  await take('Lights');
  await expect.poll(() => fake.osc.map((o) => o.address)).toEqual(['/go']);

  // Practice opens from here, once what is up is off.
  const start = async () => {
    await page.getByTestId('production-setup').click();
    await page.getByTestId('setup-practice').click();
  };
  await start();
  await expect(page.getByTestId('production-note')).toHaveText('Take these off first: Lights');
  await parkFocusOffControls(page);
  await page.keyboard.press('0');
  await expect.poll(() => fake.osc.map((o) => o.address)).toEqual(['/go', '/release']);
  await start();
  await expect(page).toHaveURL(new RegExp(`/app\\?practice#/production/${id}$`));
  await expect(page.getByTestId('practice-band')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a published production cannot be practised, nor one published while it is practised; its copy can', async ({ page }) => {
  await bootstrapGraphic(page, 'Hairline');
  const id = await openProductionWithCurrent(page, 'Quiz evening');
  await evaluateInPage(page, async (id) => {
    const { error } = (await __noacgImport('/src/model/shows.ts')).addPlayoutItems(id, [{ kind: 'media', name: 'film.mp4', adapter: 'vmix', mediaKind: 'movie', frames: 750, fps: 25 }]);
    if (error) throw new Error(error);
  }, id);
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

  // Its own page offers a copy to practise, which is not published (Q12).
  await page.getByTestId('practice-open').click();
  await page.getByTestId('production-setup').click();
  await expect(page.getByTestId('setup-practice')).toHaveText('Practise a copy');
  await page.getByTestId('setup-practice').click();
  await expect(page.getByTestId('practice-copied')).toBeVisible();
  // This show's clips are on vMix.
  const film = page.locator('.pd-cue', { hasText: 'film.mp4' });
  await film.getByTestId('select-cue').click();
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect(film).toHaveClass(/on-air/);
  await expect(film.getByTestId('cue-length')).toHaveText(/^-0:[12]\d/);
  await expect(page.getByTestId('practice-row').first()).toContainText('vMix, NoaCG Clips');
  await page.keyboard.press('0');
  await expect(film).not.toHaveClass(/on-air/);
  await expect(page.getByTestId('production-name')).toHaveText('Quiz evening practice');
  expect(page.url()).not.toContain(id);
  const shows = await evaluateInPage(page, async () => (await __noacgImport('/src/model/shows.ts')).loadShows().map((s) => [s.name, s.hostedSlug ?? null]));
  expect(shows.filter(([name]) => name === 'Quiz evening practice')).toEqual([['Quiz evening practice', null]]);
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
