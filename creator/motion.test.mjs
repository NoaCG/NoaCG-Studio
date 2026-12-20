import test from 'node:test';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';

// Run from Studio with node --test creator/motion.test.mjs
test('Motion survives Studio validation, Next, interruption, replay and clock callbacks', { timeout: 90000 }, async t => {
  const server = await createServer({
    configFile: false, envDir: false, logLevel: 'error',
    define: { __NOACG_E2E__: false, __NOACG_BUILD__: 'null' },
    optimizeDeps: { noDiscovery: true, include: ['jszip', 'parse5', 'react', 'react-dom'] },
    cacheDir: 'node_modules/.vite/creator-motion',
    server: { host: '127.0.0.1', open: false, hmr: false, watch: null },
  });
  t.after(() => server.close());
  await server.listen();
  const url = server.resolvedUrls.local[0];
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const target = route.request().url();
    if (target === url) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' });
    return target.startsWith(url) ? route.continue() : route.abort();
  });
  await page.goto(url);

  const summaries = await page.evaluate(async () => {
    const { createGraphic, renderGraphic } = await import('/creator/runtime.ts');
    const { validateGraphic } = await import('/creator/delivery.ts');
    const { setMotion, describeMotion } = await import('/creator/motion.ts');
    const { parseAnimData } = await import('/src/blocks/animData.ts');
    const { deriveMachine } = await import('/src/blocks/animMachine.ts');
    const { postPreviewCmd } = await import('/src/preview/previewProtocol.ts');
    const contracts = t => {
      const data = parseAnimData(t.js);
      const machine = deriveMachine(data);
      return JSON.stringify([
        t.fields, machine.controls,
        machine.groups.map(g => g.transitions.filter(e => e.trigger !== 'lifecycle')),
        data.steps.map(s => [s.calls, s.dynamics]),
      ]);
    };
    const summaries = {};
    for (const type of ['lower-third', 'scoreboard', 'countdown', 'quiz-board', 'process-steps', 'title-card', 'holding-screen', 'ticker', 'winner-card', 'quiz-show', 'goal-meter']) {
      const original = await createGraphic(type, 'Motion test');
      let template = original;
      for (const mode of ['Alive', 'Static', 'Essential', 'Cinematic', 'Alive']) {
        template = setMotion(template, mode);
        if (contracts(template) !== contracts(original)) throw Error(type + ' ' + mode + ' altered the controls');
        const { errors } = await validateGraphic(template);
        if (errors.length) throw Error([type, mode, ...errors].join(' '));
        if ((template.html.match(/class="noacg-creator-glint"/g) ?? []).length > 1) throw Error('Duplicate glint');
        summaries[type + mode] = describeMotion(template);
      }
    }

    window.mount = async (type, mode) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.width = 1920;
      frame.height = 1080;
      frame.srcdoc = await renderGraphic(setMotion(await createGraphic(type, 'Playback'), mode));
      await new Promise(resolve => {
        frame.onload = resolve;
        document.body.replaceChildren(frame);
      });
      window.fire = cmd => postPreviewCmd(frame.contentWindow, { cmd });
      window.fire('play');
    };
    return summaries;
  });
  expect(summaries['process-stepsAlive']).toBe('In · Loop · Next ×4 · Out');
  expect(summaries['lower-thirdStatic']).toBe('Cut in · Cut out');
  const mount = async (type, mode) => {
    await page.evaluate(([type, mode]) => window.mount(type, mode), [type, mode]);
    return page.frames()[1];
  };
  const send = cmd => page.evaluate(cmd => window.fire(cmd), cmd);
  const steps = await mount('process-steps', 'Alive');
  const waitForLight = () => steps.waitForFunction(() => {
    const light = document.querySelector('.noacg-creator-glint');
    const rect = light.getBoundingClientRect();
    const rail = light.parentElement.getBoundingClientRect();
    return rect.height >= 2 && rect.width > 0 && rect.left > rail.left && rect.right < rail.right && getComputedStyle(light).opacity === '1';
  }, null, { timeout: 12000 });
  await waitForLight();
  await steps.waitForFunction(() => {
    const light = document.querySelector('.noacg-creator-glint');
    return light.getBoundingClientRect().left >= light.parentElement.getBoundingClientRect().right;
  });
  await waitForLight();
  await send('next');
  await expect(steps.locator('.noacg-creator-glint')).toHaveCSS('opacity', '0');
  await expect.poll(() => steps.evaluate(() => window.noacgMachineState().groups.main)).toBe('step-2');
  await send('stop');
  await expect(steps.locator('.info-card')).toHaveCSS('opacity', '0');
  await send('play');
  await waitForLight();
  await send('stop');
  await expect(steps.locator('.info-card')).toHaveCSS('opacity', '0');

  const timer = await mount('countdown', 'Static');
  await expect(timer.locator('.game-timer-badge')).toHaveCSS('animation-name', 'none');
  await expect(timer.locator('.game-timer-clock')).toHaveText(/^2:\d\d$/);
  await send('stop');
  await expect(timer.locator('.game-timer')).toHaveCSS('opacity', '0');

  const quiz = await mount('quiz-board', 'Essential');
  await expect(quiz.locator('.quiz')).toHaveCSS('opacity', '1');
  await send('next');
  await expect(quiz.locator('.quiz-correct')).toHaveCount(1);
  await send('stop');
  await expect(quiz.locator('.quiz')).toHaveCSS('opacity', '0');
  const winner = await mount('winner-card', 'Cinematic');
  await expect(winner.locator('.reveal')).toHaveCSS('opacity', '1');
  await expect(winner.locator('.reveal-subject')).toHaveCSS('opacity', '0');
  await send('next');
  await expect(winner.locator('.reveal-subject')).toHaveCSS('opacity', '1');
  await send('stop');
  await expect(winner.locator('.reveal')).toHaveCSS('opacity', '0');
  // Studio's measured readout must settle on the actual total even when
  // a lifecycle cut suppresses callbacks during the pose change.
  const goal = await mount('goal-meter', 'Static');
  await expect(goal.locator('.infographic')).toHaveCSS('opacity', '1');
  await expect.poll(() => goal.locator('#f0').evaluate(e => e.textContent.replace(/\D/g, ''))).toBe('124213');
  await send('stop');
  await expect(goal.locator('.infographic')).toHaveCSS('opacity', '0');
  expect(errors).toEqual([]);
});
