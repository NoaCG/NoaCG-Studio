// Run from the Studio root with node --test creator/delivery.test.mjs.
// Use CHROMIUM for a local Chromium executable instead of Playwright's download.
import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';
import offline from '../playwright.config.ts';
import { readActions } from '../companion-module/src/protocol.ts';

test('Creator project → Studio installation → isolated operator playout', { timeout: 120000 }, async (t) => {
  // Same offline pins and private server as Studio's suite. Never adopt another
  // process's server, sign in, connect to a publisher or modify a real project.
  const { url, env } = offline.webServer[0];
  Object.assign(process.env, env);
  const server = await createServer({
    logLevel: 'error',
    server: { host: '127.0.0.1', port: Number(new URL(url).port), open: false, strictPort: true },
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  await page.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(url + '/')
      ? route.continue()
      : route.abort(),
  );
  await page.goto(url + '/app#/home/productions');
  const card = page.getByTestId('import-pack-card');
  await card.waitFor({ timeout: 40000 });
  const pack = await page.evaluate(async () => {
    const { buildPack } = await import('/creator/delivery.ts');
    const { makeDraft, newProject } = await import('/creator/changes.js');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 12;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#904833';
    ctx.fillRect(0, 0, 12, 12);
    const exact = { ext: 'png', url: canvas.toDataURL() };
    const plan = [
      { create: 'lower-third', name: 'Guest', segment: 'Open', pinned: true, logo: true },
      { create: 'quiz-board', name: 'Quiz', segment: 'Game' },
      { create: 'scoreboard', name: 'Scores', segment: 'Game', pinned: true },
      { create: 'countdown', name: 'Clock' },
      { create: 'title-card', name: 'Title', segment: 'Open' },
      { create: 'process-steps', name: 'Steps' },
      { create: 'holding-screen', name: 'Hold' },
      {
        create: 'custom',
        name: 'Bonus',
        fields: [
          { label: 'Prize', value: 'Extra round' },
          { label: 'Player A', value: 'Unbound default' },
          { label: 'Player B', value: 'Elias' },
          { label: 'Result', value: '' },
        ],
      },
    ];
    const { project } = await makeDraft(newProject('Creator test'), plan, { exact });
    const { graphics } = project;
    const replacement = { ext: 'jpg', url: canvas.toDataURL('image/jpeg') };
    const logoChange = await makeDraft(project, [{ id: graphics[0].id, logo: true }], { exact: replacement });
    const marks = logoChange.project.graphics[0].template.assets.filter((a) =>
      a.path.includes('creator-logo'),
    );
    if (marks.length !== 1 || marks[0].data !== replacement.url) throw Error('Old logo still in delivery');
    for (const change of [
      { id: graphics[2].id, values: { f1: 'unknown' } },
      { id: graphics[1].id, values: { f5: 'Z' } },
      { create: 'countdown', values: { minutes: 'unknown' } },
      {
        id: graphics[0].id,
        styles: [{ selector: '.lower-third-extra', declarations: { fontSize: '25px' } }],
      },
    ]) {
      const error = await makeDraft(project, [change]).then(
        () => '',
        (e) => e.message,
      );
      if (!/Invalid value|existing graphic element/.test(error))
        throw Error('Accepted an invalid field or missing element');
    }
    const tables = [
      {
        id: 'roster',
        name: 'Roster',
        kind: 'generic',
        selected: 'row1',
        columns: [
          { key: 'c0', label: 'Name' },
          { key: 'c1', label: 'Private' },
        ],
        rows: [
          { id: 'row1', values: { c0: 'Mira Koski', c1: 'DO_NOT_EXPORT' } },
          { id: 'row2', values: { c0: 'DO_NOT_EXPORT' } },
        ],
        links: [
          { graphicId: graphics[0].id, field: 'f0', column: 'c0' },
          { graphicId: graphics[7].id, field: 'f1', column: 'c0' },
        ],
        source: { handleId: 'DO_NOT_EXPORT', name: 'DO_NOT_EXPORT', readAt: 0 },
      },
    ];
    const { jsonTable } = await import('/creator/data.ts');
    const studio = jsonTable('{"game":{"home":{"score":37},"private":"DO_NOT_EXPORT"}}', 'game.json');
    studio.links = [{ graphicId: graphics[2].id, field: 'f1', column: 'c0' }];
    tables.push(studio);
    // An ordinary manual edit must survive serialization even before the next
    // canvas repaint patches the SPX block. Leave the bound field unbaked to
    // exercise production data resolution, independent of stored field values.
    graphics[4].template.fields.find((f) => f.field === 'f0').value = 'Match $& show';
    // A standalone graphic includes a dashboard declaration in its own source.
    graphics[7].template.js +=
      '\n// @noacg-dashboard {"version":1,"title":"Bonus match","matches":[["Final","f3","f1","f2"]]}\n';
    const [guest] = graphics;
    const external = {
      ...guest,
      template: {
        ...guest.template,
        name: 'External',
        css: 'body { background:url(https://example.com/image.jpg); }',
      },
    };
    for (const [invalid, reason] of [
      [[guest, guest], /both named/],
      [[{ ...guest, layer: 101 }], /layer/],
      [[external], /validation/],
      [[{ ...guest, template: { ...guest.template, html: '' } }], /HTML/],
    ]) {
      const bad = { title: 'Bad', graphics: invalid };
      const failure = await buildPack(bad).then(
        () => '',
        (error) => error.message,
      );
      if (!reason.test(failure)) throw Error('Unexpected pack validation result: ' + failure);
    }
    const basic = await buildPack({ title: 'Simple', graphics: [guest] });
    if (basic.version !== 1 || basic.bindings)
      throw Error('Unbound graphics must install without production data.');
    return buildPack({ ...project, tables });
  });
  expect(pack.version).toBe(3);
  expect(JSON.stringify(pack)).not.toContain('DO_NOT_EXPORT');
  await card.getByTestId('import-pack-file').setInputFiles({
    name: 'studio.noacgpack.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(pack)),
  });
  await expect(page.getByTestId('production-page')).toContainText('Creator test');
  const list = page.getByTestId('cue-list');
  await expect(list.locator('.pd-cue')).toHaveCount(8);
  await expect(list.locator('.pd-folder')).toHaveCount(2);
  await expect(page.getByTestId('pin-strip').getByTestId('pin-chip')).toHaveCount(2);
  const installed = await page.evaluate(async () => {
    const { loadShows } = await import('/src/model/shows.ts');
    const show = loadShows().find((s) => s.name === 'Creator test');
    // Build the real publication payload locally. Pass its declarations through
    // Studio's action encoder and the Companion module's decoder, with the
    // production off air and no relay, credentials or hardware.
    const { buildPanelSpec, buildOutputPayload } = await import('/src/control/hostedControl.ts');
    const { eventButtons, eventLegality, fieldDescriptors, continueEvents } =
      await import('/src/control/controlModel.ts');
    const { liveSelection } = await import('/src/control/liveControls.ts');
    const { pinnedGraphicsOf } = await import('/src/model/profile.ts');
    const { graphicControls, panelGraphic, wireActions } = await import('/src/control/panelActions.ts');
    const output = await buildOutputPayload(show);
    const panel = buildPanelSpec(show);
    const graphics = output.graphics
      .map(({ key, js }) => {
        const fields = panel.find((g) => g.name === key).fields;
        const machine = {
          buttons: eventButtons(js),
          legality: eventLegality(js),
          descriptors: fieldDescriptors(fields),
          path: continueEvents(js),
        };
        return panelGraphic(
          graphicControls({
            graphic: key,
            machine,
            sel: liveSelection(key, show.cues, {}),
            live: null,
            state: null,
            aired: null,
            candidate: [],
          }),
          pinnedGraphicsOf(show.profile).includes(key),
        );
      })
      .filter(Boolean);
    const encoded = wireActions({ graphics, relay: false }, { actionsVer: 1, claim: 1, page: 'offline' });
    return {
      encoded,
      payloadCues: output.cues.map((c) => c.label),
      layers: show.graphics.map((g) => g.layer),
      cues: show.cues.map((c) => c.label),
      data: show.data,
      bindings: show.bindings,
      sources: show.sources,
    };
  });
  expect(installed.layers).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(installed.cues).toEqual(['Guest', 'Title', 'Quiz', 'Scores', 'Clock', 'Steps', 'Hold', 'Bonus']);
  expect(installed.data).toEqual({
    creator: { roster: { c0: 'Mira Koski' } },
    game: { home: { score: 37 } },
  });
  expect(installed.bindings).toEqual({
    Guest: { f0: 'creator.roster.c0' },
    Scores: { f1: 'game.home.score' },
    Bonus: { f1: 'creator.roster.c0' },
  });
  expect(installed.sources).toBeUndefined();
  expect(installed.payloadCues).toEqual(installed.cues);
  const decoded = readActions(installed.encoded);
  const offers = Object.fromEntries(decoded.graphics.map((g) => [g.graphic, g.caps]));
  for (const [graphic, event] of [
    ['Quiz', 'select'],
    ['Scores', 'goalA'],
    ['Clock', 'pause'],
    ['Hold', 'addMinute'],
  ]) {
    const cap = offers[graphic].find((c) => c.id === 'event:' + event);
    expect(cap).toMatchObject({ allowed: false, invocable: true });
    if (event === 'select') expect(cap.options.map((o) => o.value)).toContain('B');
  }

  const select = (label) =>
    list.locator('.pd-cue').filter({ hasText: label }).first().locator('.pd-cue-label').click();
  const program = (name) => page.frameLocator('[data-testid="program-stage"] iframe[title="' + name + '"]');
  const take = () => page.getByTestId('verb-take').click();
  const out = () => page.getByTestId('verb-out').click();
  const stage = page.getByTestId('program-stage');
  await expect(stage).toHaveAttribute('data-plays', '0');
  await select('Guest');
  await take();
  await expect(program('Guest').locator('#f0')).toHaveText('Mira Koski');
  const mark = program('Guest').locator('#creator-mark');
  await expect(mark).toHaveJSProperty('naturalWidth', 12);
  await expect
    .poll(() =>
      mark.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const strap = el.parentElement.getBoundingClientRect();
        return box.height >= 80 && box.top >= 0 && box.bottom < strap.top;
      }),
    )
    .toBe(true);
  await out();
  await select('Quiz');
  const pick = page.getByTestId('cue-pick-select-B');
  await expect(pick).toBeDisabled();
  await take();
  await pick.click();
  await page.getByTestId('cue-action-lock').click();
  await expect(program('Quiz').locator('.quiz')).toHaveClass(/quiz-locked/);
  await out();
  await select('Scores');
  await take();
  const score = program('Scores').locator('#f1');
  await expect(score).toHaveText(/^\d+$/);
  const initial = Number(await score.innerText());
  expect(initial).toBe(37);
  await page.getByTestId('cue-action-goalA').click();
  await expect(score).toHaveText(String(initial + 1));
  await out();

  await select('Clock');
  await take();
  await page.getByTestId('cue-action-pause').click();
  const status = page.getByTestId('machine-state-chip');
  await expect(status).toContainText('Paused');
  const clock = program('Clock').locator('.game-timer-clock');
  const [minutes, seconds] = (await clock.innerText()).split(':');
  await page.getByTestId('cue-action-addMinute').click();
  await expect(clock).toHaveText(String(Number(minutes) + 1) + ':' + seconds);
  await page.getByTestId('cue-action-resume').click();
  await expect(status).toContainText('Running');
  const offset = () =>
    program('Clock')
      .locator('.game-timer-ring-fill')
      .evaluate((el) => parseFloat(el.style.strokeDashoffset));
  // Adding a minute used to send the ring backwards past its full length.
  const start = await offset();
  expect(start).toBeGreaterThanOrEqual(0);
  await expect.poll(offset).toBeGreaterThan(start);
  await page.getByTestId('cue-action-pause').click();
  await expect(status).toContainText('Paused');
  await page.waitForTimeout(350); // two 150 ms paint passes after pause
  expect(await offset()).toBeGreaterThan(0);
  await out();

  await select('Steps');
  await take();
  const y = (id) =>
    program('Steps')
      .locator(id)
      .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m42);
  await expect.poll(() => y('#f1')).toBeGreaterThan(0);
  await page.getByTestId('verb-next').click();
  await expect.poll(() => y('#f1')).toBe(0);
  await expect.poll(() => y('#f2')).toBeGreaterThan(0);
  await out();

  await select('Title');
  await take();
  await expect(program('Title').locator('#f0')).toHaveText('Match $& show');
  await out();
  await select('Hold');
  await take();
  await expect(program('Hold').locator('.starting-soon-clock')).toHaveText(/\d+:\d+/);
  await out();
  await expect(program('Hold').locator('.starting-soon')).toHaveCSS('opacity', '0');
  await select('Bonus');
  await take();
  await expect(program('Bonus').locator('#f0')).toHaveText('Extra round');
  const board = page.getByRole('region', { name: 'Bonus match' });
  const result = program('Bonus').locator('#f3');
  await board.getByRole('button', { name: 'Final · Mira Koski wins' }).click();
  await expect(board).toContainText('Champion · Mira Koski');
  await expect(result).toHaveText('');
  await page.getByTestId('verb-update').click();
  await expect(result).toHaveText('A');
  await board.getByRole('button', { name: 'Final · Elias wins' }).click();
  await board.getByRole('button', { name: 'Confirm correction' }).click();
  await expect(board).toContainText('Champion · Elias');
  await expect(result).toHaveText('A');
  await page.getByTestId('verb-update').click();
  await expect(result).toHaveText('B');
  await out();
  await expect(stage).toHaveAttribute('data-plays', '8');
  await expect(stage.locator('.prod-monitor-empty')).toBeVisible();
});
