// Manual Windows qualification. No provider calls on import or in automated test discovery.
import { isDeepStrictEqual } from 'node:util';
import { homedir, tmpdir, release } from 'node:os';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { storage } from './storage.mjs';
import { serve } from './server.mjs';

const original = 'Alex Johnson',
  edited = 'Daniel Smith';
const ids = ['codex', 'claude', 'agy'];
const create =
  'Create one standard lower-third template. Put Alex Johnson in the name field and Head Coach in the title field. Use black with lime green accents, Oswald and the Alive motion preset. Use the default lower-third design. Keep the name and title editable.';
const change =
  'Change only the displayed name field from Alex Johnson to Daniel Smith. Keep the graphic label, role, design, motion and every other field exactly as they are.';
function requireCheck(ok) {
  if (!ok) throw Error('Check failed.');
}

export function onlyName(before, after) {
  if (before.length !== 1 || after.length !== 1) return false;
  const expected = structuredClone(before);
  const t = expected[0].template;
  const fields = t.fields.filter((f) => f.field === 'f0' && f.value === original);
  if (fields.length !== 1) return false;
  fields[0].value = edited;
  // Limit the HTML allowance to the field default in the embedded SPX definition.
  const key = /("field"\s*:\s*"f0"[^{}]*?"value"\s*:\s*")Alex Johnson(")/;
  if (!key.test(t.html)) return false;
  t.html = t.html.replace(key, '$1Daniel Smith$2');
  return isDeepStrictEqual(after, expected);
}

async function visibleFrame(page, name) {
  const view = page.frameLocator('.editable iframe');
  const root = view.locator('.lower-third');
  await root.waitFor({ state: 'attached' });
  for (const [selector, value] of [
    ['#f0', name],
    ['#f1', 'Head Coach'],
  ]) {
    // The frame can be visible before play() has applied the edited values.
    // Wait for this exact fixture text, then verify its visible rendering.
    const field = view.locator(selector).filter({ hasText: new RegExp('^\\s*' + value + '\\s*$', 'i') });
    await field.waitFor({ state: 'visible' });
    requireCheck((await field.innerText()).trim().toLowerCase() === value.toLowerCase());
  }
  await root.evaluate(
    (el) =>
      new Promise((resolve, reject) => {
        const max = Date.now() + 10000;
        function settled() {
          if (Number(getComputedStyle(el).opacity) === 1 && el.getBoundingClientRect().width > 0) resolve();
          else if (Date.now() > max) reject(Error('Frame did not enter'));
          else requestAnimationFrame(settled);
        }
        settled();
      }),
  );
  return root;
}

async function animate(root, button, target) {
  // Some designs animate the name and strap before hiding the entire container.
  // Distinct positions or opacities on the text or parent distinguish motion from a cut.
  await root.evaluate((el) => {
    const tracked = [el, el.querySelector('#f0'), el.querySelector('#f1')];
    const samples = new Set();
    const start = performance.now();
    function sample() {
      const layers = tracked.map((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return [x, y, width, height, Number(getComputedStyle(node).opacity) * 100].map(Math.round);
      });
      samples.add(JSON.stringify(layers));
      el.dataset.frames = String(samples.size);
      if (performance.now() - start < 4500 && el.dataset.sampling === 'true') requestAnimationFrame(sample);
    }
    el.dataset.sampling = 'true';
    sample();
  });
  await button.click();
  const limit = Date.now() + 6000;
  let frames = 0,
    opacity = null;
  while (Date.now() < limit) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    [frames, opacity] = await root.evaluate((el) => [
      Number(el.dataset.frames),
      Number(getComputedStyle(el).opacity),
    ]);
    if (frames >= 3 && opacity === target) {
      await root.evaluate((el) => {
        el.dataset.sampling = 'false';
      });
      return { frames, opacity };
    }
  }
  throw Error('Animation verification failed');
}

export async function qualify(browser, id) {
  requireCheck(ids.includes(id));
  const result = { provider: id, mode: 'template chat', passed: [], ok: false };
  const dir = await mkdtemp(join(tmpdir(), 'noacg-qualification-'));
  const repo = storage(dir);
  const title = 'Agent check ' + id;
  let page,
    server,
    stage = 'local startup';
  async function boot() {
    const local = await serve({ dir });
    server = local.server;
    page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
    page.setDefaultTimeout(16000);
    await page.route('**/*', (r) =>
      r
        .request()
        .url()
        .startsWith(local.origin + '/')
        ? r.continue()
        : r.abort(),
    );
    const discovery = page.waitForResponse((r) => r.url() === local.origin + '/providers', {
      timeout: 30000,
    });
    await page.goto(local.origin);
    return (await (await discovery).json()).agents.find((a) => a.id === id);
  }
  const button = (name) => page.getByRole('button', { name, exact: true }).first();
  const click = (name) => button(name).click();
  async function stop() {
    await page?.close({ runBeforeUnload: false }).catch(() => {});
    if (server) {
      const current = server;
      server = null;
      await new Promise((resolve) => {
        current.close(resolve);
        current.closeAllConnections();
      });
    }
  }
  async function turn(prompt, name, step) {
    stage = step + ' reply';
    const reply = page.waitForResponse((r) => new URL(r.url()).pathname === '/ask', { timeout: 210000 });
    await page.getByLabel('Message', { exact: true }).fill(prompt);
    await click('Send');
    const response = await reply;
    const body = response.request().postDataJSON();
    requireCheck(body.provider === id && body.allowApi === false && response.ok());
    result.passed.push(stage);
    stage = step + ' render';
    await button('Keep in draft').waitFor();
    await visibleFrame(page, name);
    result.passed.push(stage);
    stage = step + ' save';
    await click('Keep in draft');
    await button('Keep in draft').waitFor({ state: 'detached' });
    const projects = await repo.list();
    requireCheck(projects.length === 1);
    const saved = await repo.load(projects[0].id);
    requireCheck(
      saved.graphics.length === 1 &&
        saved.graphics[0].template.fields.some((f) => f.field === 'f0' && f.value === name),
    );
    result.passed.push(stage);
    return saved;
  }
  try {
    const status = await boot();
    result.version = status.version;
    stage = 'installation';
    requireCheck(status.installed);
    result.passed.push(stage);
    stage = 'personal sign-in';
    requireCheck(status.authenticated && ['ready', 'experimental'].includes(status.status));
    result.passed.push(stage);
    stage = 'new project';
    await click('Projects');
    await page.getByLabel('New project name').fill(title);
    await click('Create project');
    await page.locator('dialog').waitFor({ state: 'detached' });
    await click('Connect agent');
    const row = page.locator('[data-provider="' + id + '"]');
    if (id === 'codex') await row.locator('summary').click();
    await row
      .getByRole('button', { name: id === 'codex' ? 'Use template edits only' : 'Use agent', exact: true })
      .click();
    const before = await turn(create, original, 'creation');
    const after = await turn(change, edited, 'edit');
    stage = 'only the name changed';
    requireCheck(
      before.rev === 2 &&
        after.rev === 3 &&
        before.id === after.id &&
        onlyName(before.graphics, after.graphics),
    );
    result.passed.push(stage);
    stage = 'connection status';
    await page.locator('.chatTop .muted').click();
    requireCheck((await row.getByRole('status').innerText()).includes('Tested this session'));
    result.passed.push(stage);
    await stop();
    stage = 'restart and reopen';
    await boot();
    await click('Projects');
    await page.locator('button.projectRow').filter({ hasText: title }).click();
    await click('Open ' + after.graphics[0].template.name);
    const root = await visibleFrame(page, edited);
    requireCheck(isDeepStrictEqual(await storage(dir).load(after.id), after));
    result.passed.push(stage);
    // The title can reach full opacity before the entrance timeline completes.
    await page.waitForTimeout(1700);
    stage = 'animated Out';
    result.out = await animate(root, button('Out'), 0);
    result.passed.push(stage);
    stage = 'animated In';
    result.in = await animate(root, button('In'), 1);
    result.passed.push(stage);
    result.ok = true;
  } catch {
    // Do not write page text, CLI output, account details or Playwright logs.
    result.failedAt = stage;
  } finally {
    await stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
  return result;
}

async function main() {
  const [consent, selection] = process.argv.slice(2);
  if (process.platform !== 'win32' || consent !== '--live-account' || ![...ids, 'all'].includes(selection))
    throw Error('Use Qualify-Agents.cmd on Windows.');
  const build = JSON.parse(await readFile(new URL('./dist/build.json', import.meta.url), 'utf8'));
  const report = {
    build,
    windows: release(),
    node: process.version,
    time: new Date().toISOString(),
    results: [],
  };
  const { launchBrowser, closeBrowser } = await import('./dist/draft-cli.mjs');
  const folder = join(homedir(), 'NoaCG Creator', 'Agent checks');
  await mkdir(folder, { recursive: true });
  const filename = 'qualification-' + randomUUID() + '.json';
  try {
    const browser = await launchBrowser();
    report.browser = browser.version();
    for (const id of selection === 'all' ? ids : [selection]) {
      console.log('Checking ' + id + ' with two account messages…');
      const result = await qualify(browser, id);
      report.results.push(result);
      console.log(id + ' ' + (result.ok ? 'passed' : 'failed during ' + result.failedAt));
      if (!result.ok) process.exitCode = 1;
      await writeFile(join(folder, filename), JSON.stringify(report, null, 2) + '\n');
    }
    console.log('Saved under %USERPROFILE%\\NoaCG Creator\\Agent checks\\' + filename);
  } finally {
    await closeBrowser();
  }
}
if (import.meta.main)
  await main().catch(() => {
    console.error(
      'Unable to complete checks. Use Qualify-Agents.cmd on Windows with Chrome or Edge and a writable profile.',
    );
    process.exitCode = 1;
  });
