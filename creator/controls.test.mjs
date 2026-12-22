// CHROMIUM=/path/to/chromium node --test creator/controls.test.mjs
// Boot a standalone board against real Studio templates and renderer documents.
// The test has no server, agent, cloud relay, project files or account access.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const entry = resolve(root, 'creator/board-test-entry.jsx');
const origin = 'https://board.test';
const mount = `
import React from 'react'
import {createRoot} from 'react-dom/client'
import Controls from './Controls.jsx'
import {createGraphic} from './runtime'
import {replaceDefinitionInHtml} from '../src/model/spxDefinition'
import {applyTables,newTable} from './data'
const root = createRoot(document.getElementById('root'))
const graphics = []
for (const id of ['scoreboard','countdown','lower-third','title-card','quiz-board','process-steps']) {
  const template = await createGraphic(id,id)
  graphics.push({id,template,segment:graphics.length<4?'Intro':'Round 1',layer:graphics.length+1,pinned:!graphics.length})
}
const render = (project,readOnly=false) => {
  window.project=project
  root.render(<Controls project={project} onChange={render} readOnly={readOnly}/>)
}
window.seed = (name) => {
  const table = newTable(graphics[2])
  table.rows[0].values.c0 = name
  const p = applyTables(window.project,[table])
  render({...p,graphics:p.graphics.map(g=>{
    const t=g.template
    return {...g,template:{...t,html:replaceDefinitionInHtml(t.html,t.settings,t.fields)}}
  })})
}
window.linkScores = () => {
  const table = newTable(graphics[0])
  table.links = [{graphicId:'scoreboard',field:'f1',column:'c1'},{graphicId:'lower-third',field:'f0',column:'c1'}]
  render(applyTables(window.project,[table]))
}
window.readOnly = () => render(window.project,true)
render({id:'local',title:'Tournament',graphics,tables:[]})
`;

async function boardPage(t) {
  const { output } = await build({
    root,
    configFile: false,
    publicDir: false,
    envFile: false,
    logLevel: 'error',
    define: { __NOACG_BUILD__: 'null', __NOACG_E2E__: 'false', __NOACG_CLI_VERSION__: '"test"' },
    plugins: [
      { name: 'board', resolveId: (id) => (id === entry ? id : null), load: (id) => (id === entry ? mount : null) },
    ],
    build: {
      write: false,
      target: 'es2022',
      rolldownOptions: {
        input: { app: entry },
        output: { entryFileNames: '[name].js', assetFileNames: '[name][extname]' },
      },
    },
  });
  const files = new Map(output.map((file) => ['/' + file.fileName, file.type === 'chunk' ? file.code : file.source]));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 900, height: 680 } });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200));
  });
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url()),
      path = u.pathname;
    if (u.origin === origin) {
      if (path === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html>
        <style>*{box-sizing:border-box} body{margin:0} #root{height:100vh}</style>
        <link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script>`,
        });
      if (files.has(path))
        return route.fulfill({
          body: files.get(path),
          contentType: path.endsWith('.css') ? 'text/css' : 'text/javascript',
        });
      if (/^\/fonts\/[\w.-]+$/.test(path))
        return route.fulfill({ body: await readFile(resolve(root, 'public' + path)) });
    }
    errors.push('Unexpected request ' + u.href.slice(0, 160));
    return route.abort();
  });
  await page.goto(origin);
  return { page, errors };
}

test(
  'Creator board operates real local Studio layers through native panel actions',
  { timeout: 100_000 },
  async (t) => {
    const { page, errors } = await boardPage(t);
    const card = (id) => page.locator('[data-cue="' + id + '"]');
    const button = (name) => page.getByRole('button', { name, exact: true });
    const take = (id) => button('Take ' + id).click();
    const action = (id, event) => card(id).locator('[data-capability="event:' + event + '"]');
    const output = (id) => page.frameLocator('.nc-monitor:last-child iframe[title="' + id + '"]');
    const quiz = (event) => action('quiz-board', event);
    const program = page.locator('.nc-monitor:last-child');
    await expect(program.locator('iframe')).toHaveCount(6);
    assert.deepEqual(errors, []);
    assert.deepEqual(
      await program.locator('iframe').evaluateAll((frames) => frames.map((f) => f.sandbox.value)),
      Array(6).fill('allow-scripts'),
    );
    await expect(output('scoreboard').locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
    await expect(action('scoreboard', 'goalA')).toBeDisabled();
    await take('scoreboard');
    await action('scoreboard', 'goalA').click({ clickCount: 3 });
    await expect(output('scoreboard').locator('#f1')).toHaveText('3');
    await card('scoreboard').locator('[data-capability="step:f1"]').click();
    await expect(output('scoreboard').locator('#f1')).toHaveText('2');
    await take('countdown');
    await action('countdown', 'pause').click();
    await expect(card('countdown')).toContainText('Paused');
    await action('countdown', 'resume').click();
    await expect(card('countdown')).not.toContainText('Paused');
    await expect(output('scoreboard').locator('#f1')).toHaveText('2');

    // A connected edit previews the new name, without updating the test output
    // or disturbing any other layer until the operator explicitly presses U.
    await take('lower-third');
    const field = output('lower-third').locator('#f0');
    await expect(field).toHaveText('Lina Berg');
    await page.evaluate(() => window.seed('Valtteri Korhonen'));
    await expect(page.frameLocator('.nc-monitor:first-child iframe').locator('#f0')).toHaveText('Valtteri Korhonen');
    await expect(field).toHaveText('Lina Berg');
    await page.keyboard.press('u');
    await expect(field).toHaveText('Valtteri Korhonen');
    await expect(output('scoreboard').locator('#f1')).toHaveText('2');
    await expect(button('Out countdown')).toBeVisible();
    await button('All out').click();
    await expect(button('All out')).toBeDisabled();

    // Shared button writes reach both real documents. The saved source stays intact.
    await page.evaluate(() => window.linkScores());
    await take('scoreboard');
    await take('lower-third');
    await expect(field).toHaveText('0');
    await action('scoreboard', 'goalA').click();
    await expect(output('scoreboard').locator('#f1')).toHaveText('1');
    await expect(field).toHaveText('1');
    assert.equal(await page.evaluate(() => window.project.tables[0].rows[0].values.c1), '0');
    await button('All out').click();

    // Test fields stay temporary. Pin and segment edits belong to the draft.
    await card('title-card').getByText('Fields').click();
    await card('title-card').getByLabel('Title', { exact: true }).fill('Final Results');
    await page.keyboard.press('Space');
    await expect(button('Take title-card')).toBeVisible();
    await card('title-card').getByLabel('Show segment').fill('Final');
    await page.keyboard.press('Enter');
    await button('Pin title-card').click();
    await take('title-card');
    await expect(output('title-card').locator('#f0')).toHaveText('Final Results');
    await button('All out').click();
    await button('Round 1').click();
    await expect(card('title-card')).toHaveCount(1);
    await expect(card('countdown')).toHaveCount(0);
    const saved = await page.evaluate(() => window.project.graphics[3]);
    assert.equal(saved.segment, 'Final');
    assert.ok(saved.pinned);
    assert.notEqual(saved.template.fields[0].value, 'Final Results');

    // An answer already shown skips the separate hidden-choice reveal.
    await take('quiz-board');
    await quiz('select').nth(1).click();
    await expect(card('quiz-board')).toContainText('Answer selected');
    await quiz('lock').click();
    await expect(quiz('judge')).toBeEnabled();
    await expect(quiz('revealChoice')).toBeDisabled();
    await quiz('judge').click();
    await expect(quiz('audience')).toBeEnabled();
    await page.keyboard.press('0');
    await expect(button('Take quiz-board')).toBeVisible();
    await take('process-steps');
    await expect(card('process-steps')).toContainText('Enter → Next · Step 2');
    await page.keyboard.press('n');
    await expect(card('process-steps')).toContainText('Step 2 → Next · Step 3');
    await card('quiz-board').locator('.nc-name').click();
    await button('Next process-steps').click();
    await expect(card('process-steps')).toContainText('Step 3 → Next · Step 4');
    await card('process-steps').locator('.nc-name').click();
    await button('Rundown').click();
    await expect(page.locator('.nc-list [data-cue]')).toHaveCount(6);
    await page.keyboard.press('ArrowUp');
    await expect(card('quiz-board')).toHaveClass(/nc-selected/);
    await page.keyboard.press('Space');
    await quiz('lock').click();
    await expect(quiz('revealChoice')).toBeEnabled();
    await quiz('revealChoice').click();
    await expect(quiz('judge')).toBeEnabled();
    await page.evaluate(() => window.readOnly());
    await expect(button('Unpin scoreboard')).toBeDisabled();
    await button('All out').click();
    await expect(button('All out')).toBeDisabled();
    assert.deepEqual(errors, []);
  },
);

test('Space opens the focused Fields button and a double Space on the stage cannot flash a cue', async (t) => {
  const { page, errors } = await boardPage(t);
  const fields = page.getByRole('button', { name: 'Fields', exact: true }).first();
  const off = page.getByRole('button', { name: 'Take scoreboard', exact: true });
  const live = page.getByRole('button', { name: 'Out scoreboard', exact: true });
  await fields.focus();
  await page.keyboard.press('Space');
  await expect(fields).toHaveAttribute('aria-expanded', 'true');
  await expect(off).toBeVisible();
  await fields.evaluate(button => button.blur());
  // Stub the local debounce clock only, independent of host scheduling or renderer speed.
  await page.evaluate(() => { window.now = Date.now(); Date.now = () => window.now; });
  await page.keyboard.press('Space');
  await expect(live).toBeVisible();
  await page.evaluate(() => { window.now += 110; });
  await page.keyboard.press('Space');
  await expect(live).toBeVisible();
  await page.keyboard.press('0');
  await expect(off).toBeVisible();
  assert.deepEqual(errors, []);
});
