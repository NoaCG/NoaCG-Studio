// covers: src/components/wizard/steps/{BrowseStep,KitPicker,ReadyProduction}.tsx
// covers: public/packs/baseline-basketball.*, src/packs/graphicsPack.ts
import { expect, test, type Page } from '@playwright/test';
import { awaitDurableReady, settleDurableWrites } from './_durable';

const file = '/packs/baseline-basketball.noacgpack.json';

async function openPicker(page: Page) {
  await page.goto('/app');
  await page.locator('[data-entry="template"]').click();
  await page.locator('[data-build-mode="kit"]').click();
  return page.getByRole('button', { name: /Baseline Basketball/ });
}

test('a fresh visitor can find, save and run all of Baseline Basketball', async ({ page }) => {
  const downloads: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith(file)) downloads.push(request.url());
  });
  const card = await openPicker(page);
  await page.locator('.wz-browse-search').fill('OBS basketball scoreboard');
  await expect(page.getByTestId('kit-no-shows')).toHaveCount(0);
  await expect(card.locator('img')).toHaveJSProperty('naturalWidth', 544);
  await card.click();
  await expect(page.getByTestId('create-basketball')).toContainText('11 cues');
  expect(downloads).toHaveLength(0);
  await page.getByTestId('create-basketball-go').click();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  expect(downloads).toHaveLength(1);
  await settleDurableWrites(page);
  await page.reload();
  await awaitDurableReady(page);
  const saved = await page.evaluate(async () => {
    const { loadShows }: typeof import('../src/model/shows') = await __noacgImport('/src/model/shows.ts');
    const { loadGraphics }: typeof import('../src/model/library') = await __noacgImport('/src/model/library.ts');
    const show = loadShows().find(s => s.id === location.hash.split('/').pop())!;
    return {
      name: show.name,
      cues: show.cues?.map(c => c.label),
      folders: show.folders?.map(f => f.name),
      pins: show.profile?.pinnedItems?.map(p => show.cues?.find(c => c.id === p.id)?.label),
      editable: loadGraphics().filter(g => !g.fromPack).map(g => g.name).sort(),
    };
  });
  expect(saved).toEqual({
    name: 'Baseline Basketball',
    cues: ['Matchup', 'Starting five', 'Commentary', 'Game clock', 'Timeout', 'Halftime',
      'Announcement', 'Sponsored break', 'Final score', 'Player of the game', 'Closing slate'],
    folders: ['Before game', 'Live play', 'Breaks', 'Final'],
    pins: ['Game clock', 'Timeout', 'Halftime', 'Final score'],
    editable: ['Baseline Game Card', 'Baseline Lower Third', 'Baseline Scorebug', 'Baseline Starters'],
  });

  await page.getByTestId('select-cue').filter({ hasText: 'Game clock' }).click();
  await page.getByTestId('verb-take').click();
  const program = page.frameLocator('[data-testid="program-stage"] iframe[title="Baseline Scorebug"]');
  await expect(program.locator('#f5')).toHaveText('8:00');
  await page.getByTestId('cue-action-home2').click();
  await expect(program.locator('#f1')).toHaveText('2');
  for (const [action, score] of [['home3', '5'], ['home3', '8'], ['home2', '10']]) {
    await page.getByTestId('cue-action-' + action).click();
    await expect(program.locator('#f1')).toHaveText(score);
  }
  await page.getByTestId('cue-action-clockStart').click();
  await expect(program.locator('#f5')).toHaveText(/^7:5\d/);

  // The same picture can hide a second entrance. Count plays and check the
  // running clock's start instant in the pack as well as the visible time.
  const stage = page.getByTestId('program-stage');
  const clock = program.locator('#f5');
  const started = () => clock.evaluate(() => (window as Window & { at?: number }).at);
  const start = await started();
  expect(start).toBeGreaterThan(0);
  const secondsLeft = async () => {
    const [minutes, seconds] = (await clock.innerText()).split(':').map(Number);
    return minutes * 60 + seconds;
  };
  // Add two points, then resend the same values. Only the first changes the score.
  for (const button of ['cue-action-home2', 'verb-update']) {
    const before = await secondsLeft();
    await page.getByTestId(button).click();
    await expect.poll(secondsLeft).toBeLessThan(before);
    await expect(program.locator('#f1')).toHaveText('12');
    expect(await started()).toBe(start);
    await expect(stage).toHaveAttribute('data-plays', '1');
  }

  await page.getByTestId('verb-out').click();
  await expect(program.locator('.scoreboard')).toHaveCSS('opacity', '0');
  await page.getByTestId('verb-take').click();
  await expect(program.locator('.scoreboard')).toHaveCSS('opacity', '1');
  await expect(program.locator('.scoreboard-box')).toHaveCSS('opacity', '1');
  await expect(program.locator('#f1')).toHaveText('12');
  await expect(stage).toHaveAttribute('data-plays', '2');
});

test('only changed score digits move on a press or edit', async ({ page }) => {
  await page.goto('/app');
  const pack = await (await page.request.get(file)).json();
  const graphic = pack.graphics.find((g: { name: string }) => g.name === 'Baseline Scorebug');
  const frame = await page.evaluateHandle(async graphic => {
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const el = document.createElement('iframe');
    document.body.appendChild(el);
    await new Promise<void>(resolve => {
      el.onload = () => resolve();
      el.srcdoc = composeDocument(graphic);
    });
    await el.contentDocument!.fonts.ready;
    return el.contentWindow!;
  }, graphic);
  const exercise = () => frame.evaluate(win => {
    const player = win as Window & {
      play(): void; stop(): void; update(data: string): void;
      noacgDispatch(name: string, data: Record<string, string>): void;
      gsap: { getTweensOf(target: Element[]): { progress(n: number): void }[] };
    };
    const score = win.document.getElementById('f1')!;
    const edit = (f1: string) => player.update(JSON.stringify({ f1 }));
    const moving = () => Array.from(score.children).filter(el => player.gsap.getTweensOf([el]).length).map(el => el.textContent);
    const settle = () => player.gsap.getTweensOf(Array.from(score.children)).forEach(tween => tween.progress(1));
    edit('10');
    player.play();
    const entry = moving();
    player.noacgDispatch('home2', { f1: '12' });
    const press = moving();
    settle();
    edit('12');
    const duplicate = moving();
    edit('32');
    const direct = moving();
    settle();
    edit('132');
    const leading = moving();
    player.stop();
    player.play();
    const replay = moving();
    return { entry, press, duplicate, direct, leading, replay, value: score.textContent };
  });
  const still = { entry: [], press: [], duplicate: [], direct: [], leading: [], replay: [], value: '132' };
  expect(await exercise()).toEqual({ ...still, press: ['2'], direct: ['3'], leading: ['1'] });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await exercise()).toEqual(still);
});

test('similar team names stay readable without moving the scoring buttons', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const card = await openPicker(page);
  await card.click();
  await page.getByTestId('create-basketball-go').click();
  await page.getByTestId('select-cue').filter({ hasText: 'Game clock' }).click();
  await page.getByTestId('verb-take').click();
  const home = page.getByTestId('cue-action-home2');
  const away = page.getByTestId('cue-action-away2');
  await expect(home).toBeEnabled();
  const positions = () => Promise.all([home, away].map(button => button.evaluate(el => {
    const r = el.getBoundingClientRect();
    const panel = el.closest('[data-testid="cue-actions"]')!.getBoundingClientRect();
    return [r.left - panel.left, r.top - panel.top, r.width, r.height];
  })));
  const before = await positions();
  const names = ['Northview Community Basketball Blue', 'Northview Community Basketball Gold'];
  await page.getByTestId('cue-field-f0').fill(names[0]);
  await page.getByTestId('cue-field-f2').fill(names[1]);
  await page.getByTestId('verb-update').click();
  await expect(home).toHaveAccessibleName(/\+2 Northview Community Basketball Blue/);
  await expect(away).toHaveAccessibleName(/\+2 Northview Community Basketball Gold/);
  const scores = page.getByTestId('cue-actions').first();
  for (const width of [1280, 900, 390]) {
    await page.setViewportSize({ width, height: 720 });
    await scores.scrollIntoViewIfNeeded();
    for (const name of names) {
      // Alike at the start, so the middle may be cut: the word that tells them apart is read whole, and the
      // whole name is the row's name and its hover.
      const label = scores.getByRole('group', { name, exact: true }).getByTitle(name, { exact: true });
      const apart = label.locator('.end');
      await expect(apart).toHaveText(name.split(' ').at(-1)!);
      await expect(apart).toBeVisible();
      expect(await apart.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
    }
    if (width === 1280) expect(await positions()).toEqual(before);
  }
  await away.click();
  const program = page.frameLocator('[data-testid="program-stage"] iframe[title="Baseline Scorebug"]');
  await expect(program.locator('#f3')).toHaveText('2');
  await expect(program.locator('#f1')).toHaveText('0');
});

test('back keeps the kit selection and a failed download can be retried', async ({ page }) => {
  const card = await openPicker(page);
  await page.locator('[data-kit="sports"]').click();
  const total = page.getByTestId('kit-total');
  const count = await total.innerText();
  await card.click();
  await page.getByTestId('create-basketball-cancel').click();
  await expect(total).toHaveText(count);
  await page.route('**' + file, route => route.fulfill({ status: 503 }), { times: 1 });
  await card.click();
  await page.getByTestId('create-basketball-go').click();
  await expect(page.getByTestId('create-basketball').getByRole('alert')).toContainText('try again');
  expect(await page.evaluate(async () => (await __noacgImport('/src/model/shows.ts')).loadShows())).toHaveLength(0);
  await page.getByTestId('create-basketball-go').click();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
});
