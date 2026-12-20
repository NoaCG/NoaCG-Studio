import test from 'node:test';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';

test('Renaming a button survives Studio pack import and a Companion-style press', { timeout: 90000 }, async (t) => {
  const server = await createServer({
    configFile: false,
    envDir: false,
    logLevel: 'error',
    define: { __NOACG_E2E__: false, __NOACG_BUILD__: 'null' },
    optimizeDeps: { noDiscovery: true, include: ['jszip', 'parse5', 'react', 'react-dom'] },
    cacheDir: 'node_modules/.vite/creator-labels',
    server: { host: '127.0.0.1', open: false, hmr: false, watch: null },
  });
  t.after(() => server.close());
  await server.listen();
  const url = server.resolvedUrls.local[0];
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => {
    const target = route.request().url();
    if (target === url) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' });
    return target.startsWith(url) ? route.continue() : route.abort();
  });
  await page.goto(url);

  const report = await page.evaluate(async () => {
    const { createGraphic, renderGraphic } = await import('/creator/runtime.ts');
    const { setMotion } = await import('/creator/motion.ts');
    const { actionLabels, relabelActions } = await import('/creator/actionLabels.ts');
    const { buildPack } = await import('/creator/delivery.ts');
    const { parsePack } = await import('/src/packs/graphicsPack.ts');
    const { parseAnimData } = await import('/src/blocks/animData.ts');
    const { graphicControls, graphicCapabilities, capabilityPress } = await import('/src/control/panelActions.ts');
    const { eventButtons, fieldDescriptors, eventLegality, continueEvents, pressSend } =
      await import('/src/control/controlModel.ts');
    const { postPreviewCmd } = await import('/src/preview/previewProtocol.ts');

    const original = setMotion(await createGraphic('scoreboard', 'Scores'), 'Alive');
    const fields = Object.fromEntries(original.fields.map((f) => [f.field, f.value]));
    const before = original.js;
    const labels = actionLabels(original);
    const invalid = [
      { goalA: '' },
      { goalA: '\u200b' },
      { goalA: 'Show $`' },
      { goalA: 4 },
      { goalA: 'x'.repeat(61) },
      { goalA: '+2 for Team A' },
      { goalB: '{f0}' },
      { goalA: '</script>' },
      { goalA: 'A\nB' },
      { constructor: 'Unsafe' },
      { goalA: 'Change', unknown: 'Surprise' },
      { 'step:f1': 'Change' },
      { next: 'Skip' },
      null,
      [],
    ];
    for (const patch of invalid) {
      let refused = false;
      try {
        relabelActions(original, patch);
      } catch {
        refused = true;
      }
      if (!refused) throw Error('Invalid rename accepted: ' + JSON.stringify(patch));
    }
    if (relabelActions(original, labels) !== original) throw Error('Unchanged labels lost their live templates.');
    const changed = relabelActions(original, { goalA: '  +1  Team A  ' });
    if (original.js !== before) throw Error('Changed the original.');
    const graphics = [{ id: 'one', template: changed, pinned: true }];
    for (const [type, event] of [
      ['countdown', 'pause'],
      ['quiz-board', 'judge'],
      ['ticker', 'skip'],
    ]) {
      const t = await createGraphic(type, type);
      graphics.push({ id: type, template: relabelActions(t, { [event]: 'Operator label' }) });
    }
    const pack = await buildPack({ title: 'Evening', graphics });
    const parsed = parsePack(JSON.stringify(pack)).pack.graphics;
    for (const { template } of parsed.slice(1)) {
      if (!Object.values(actionLabels(template)).includes('Operator label'))
        throw Error('Lost label on ' + template.name);
    }
    const { template } = parsed[0];
    const expected = parseAnimData(original.js);
    expected.machine.controls.find((c) => c.event === 'goalA').label = '+1 Team A';
    if (JSON.stringify(parseAnimData(template.js)) !== JSON.stringify(expected))
      throw Error('Changed more than a label.');
    const { js } = template;
    const machine = {
      buttons: eventButtons(js),
      descriptors: fieldDescriptors(template.fields),
      legality: eventLegality(js),
      path: continueEvents(js),
    };
    const panel = (arrange) =>
      graphicControls({
        graphic: template.name,
        machine,
        sel: { airCue: { label: 'Scores' }, editingIsLive: true },
        live: 'one',
        state: null,
        aired: fields,
        arrange,
        candidate: [],
      });
    const caps = graphicCapabilities(panel());
    const cap = caps.find((c) => c.id === 'event:goalA');
    const profile = graphicCapabilities(panel({ goalA: { name: 'Operator name' } })).find((c) => c.id === cap.id);
    const { event } = capabilityPress({ cap, args: {} }, machine.buttons, () => null);
    const { payload } = pressSend(event, {}, (key) => fields[key]);
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.srcdoc = await renderGraphic(template);
    await new Promise((resolve) => {
      frame.onload = resolve;
      document.body.appendChild(frame);
    });
    postPreviewCmd(frame.contentWindow, { cmd: 'play', data: JSON.stringify(fields) });
    window.press = () => postPreviewCmd(frame.contentWindow, { cmd: 'dispatch', event: event.event, payload });
    return {
      label: cap.label,
      other: caps.find((c) => c.id === 'event:goalB').label,
      profile: profile.label,
      event: event.event,
      payload,
    };
  });
  expect(report).toEqual({
    label: '+1 Team A',
    other: 'Goal AWAY',
    profile: 'Operator name',
    event: 'goalA',
    payload: { f1: '1' },
  });
  const field = page.frameLocator('iframe').locator('#f1');
  await expect(field).toHaveText('0');
  await page.evaluate(() => window.press());
  await expect(field).toHaveText('1');
  expect(errors).toEqual([]);
});
