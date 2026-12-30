// SAVE TO AIR: both roads from a graphic to a readable frame on a player, driven and counted.
//
//   node scripts/jobs.mjs add "node scripts/save-to-air-bench.mjs" --cost 0.5
//
// Nobody can say how long a first graphic takes to reach air, or how much a person has to do for
// it, without walking it. This walks it twice, on a deployment with accounts, and writes a text
// receipt (scripts/time-to-air-receipt.mjs has the counting rules) to
// test-results/save-to-air/receipt.txt, or `--out <file>`:
//
//   APP    a signed-in person: the wizard's template road (search, pick, type the name, Skip to finish,
//          Add to the production), then Publish, the output in a player, Take.
//   AGENT  the CLI built from this checkout: scaffold, login with Allow pressed in the browser,
//          validate, `save --production`. Then a person takes the printed link to air: open it,
//          Publish, the output in a player, Take.
//
// The player is a browser with no session, opened on the link the Copy button put on the clipboard:
// what a browser source in OBS or vMix does. What the walk cannot time is thinking, reading and the
// agent's own design rounds; the receipt is the tool's share, the same way each run.
//
// Then one cue goes off air and on again with the output still open, the number a show repeats.
// Both productions and both graphics are deleted and the key is revoked, because the account may be
// shared and a production left published keeps its address.
//
// Exit 0: both roads reached air in at most four actions from the production. 1: a road stopped, or
// the cleanup did. 2: no test account. 3: a road needs more than four actions, which is a finding
// about the product, not a broken run.
//
// NOACG_URL names the deployment (default https://noacg.studio). E2E_EMAIL / E2E_PASSWORD name the
// throwaway account, from the environment or .env. The run after each CLI
// release is .github/workflows/time-to-air.yml, against a local stack. The configured suite's backend rule
// (scripts/configured-target.mjs) does not cover this script on purpose: against the live site it
// reads production as a user meets it, through the account's own session, with no admin key.
//
// It is named `*bench*` on purpose: that puts it in `SWEEP_SCRIPTS` (scripts/command-match.mjs), one
// browser-driving job per machine.

import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { activeRuns, describeRuns, selfAndAncestors } from './e2e-runs.mjs';
import { formatReceipt, startWalk, verdict } from './time-to-air-receipt.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'cli', 'dist', 'index.js');
const origin = (process.env.NOACG_URL || 'https://noacg.studio').replace(/\/+$/, '');
const shots = path.join(root, 'test-results', 'save-to-air');
const outFlag = process.argv.indexOf('--out');
const receiptPath = outFlag > 0 ? path.resolve(process.argv[outFlag + 1]) : path.join(shots, 'receipt.txt');
// Six digits of the clock would repeat every 16m40s, and a leftover production keeps its address,
// so a collision would hand this run the previous one's rows. Four random characters after it.
const stamp = `${String(Date.now()).slice(-6)}${Math.random().toString(36).slice(2, 6)}`;
// One pair per road: `save --production` adds to a production that already has the name.
const names = (road) => ({ graphic: `Air ${road} ${stamp}`, show: `Air ${road} show ${stamp}` });

const fileEnv = loadEnv('development', root, '');
const EMAIL = process.env.E2E_EMAIL || fileEnv.E2E_EMAIL;
const PASSWORD = process.env.E2E_PASSWORD || fileEnv.E2E_PASSWORD;
if (!EMAIL || !PASSWORD) {
  console.error('save-to-air-bench: E2E_EMAIL / E2E_PASSWORD unset (put them in .env, as the live suite does).');
  process.exit(2);
}

// Wait for our turn on the machine, by process identity rather than by checkout - this script is
// itself one of the jobs the detector lists, so excluding only the caller's checkout would queue
// it behind itself (`scripts/cli-bench.mjs` measured that on 2026-08-22).
const mine = selfAndAncestors();
for (let waited = 0, runs = activeRuns({ excludePids: mine }); runs.length > 0; waited += 5, runs = activeRuns({ excludePids: mine })) {
  if (waited === 0) console.log(`[air] waiting for ${runs.length} browser-driving job(s):\n${describeRuns(runs)}`);
  else if (waited % 60 === 0) console.log(`[air] still waiting (${waited / 60} min)...`);
  await new Promise((done) => setTimeout(done, 5_000));
}

rmSync(shots, { recursive: true, force: true }); // an earlier run's pictures would read as this one's
mkdirSync(shots, { recursive: true });
// One sandbox per run, holding two SIBLINGS: the graphic `scaffold` writes, and the credential
// store this run's key lives in (see `cliEnv` above). Siblings rather than nested, because
// `scaffold` refuses a target directory that is not empty and a config folder inside it counts.
const sandbox = mkdtempSync(path.join(os.tmpdir(), 'noacg-air-'));
const work = path.join(sandbox, 'graphic');
const store = path.join(sandbox, 'config');
mkdirSync(work, { recursive: true });
mkdirSync(store, { recursive: true });

/**
 * The environment every CLI child gets: this deployment, and a credential store of its own.
 *
 * The store is redirected into the run's temp directory and `NOACG_AGENT_KEY` is dropped, so the
 * key this walk mints lives and dies with the run. Without that, the bench reaches straight into
 * the machine's real credentials: the interactive login would overwrite whatever key is stored for
 * this deployment, `save` would silently use `NOACG_AGENT_KEY` instead of the one it just minted -
 * measuring a walk nobody made - and the `logout` in the cleanup would REVOKE that key on the
 * server, which for a CI key means killing it for everyone. `cli/test/unit.test.mjs` sandboxes
 * itself the same way and for the same reason.
 */
const cliEnv = () => {
  const env = { ...process.env, NOACG_URL: origin, NOACG_CREDENTIALS_DIR: store };
  delete env.NOACG_AGENT_KEY;
  return env;
};

/** Run the local CLI and give back its exit code and both streams. */
function noacg(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args, '--json'], { env: cliEnv(), windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
      process.stderr.write(`    | ${d}`);
    });
    child.on('exit', (code) => resolve({ code, stdout, stderr }));
    child.on('error', (e) => resolve({ code: -1, stdout, stderr: String(e) }));
  });
}

const browser = await chromium.launch();
// The person's browser. It may read the clipboard, because the output link reaches the player the way
// a person carries it: through the Copy button.
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
const page = await context.newPage();
const viewers = [];
const walks = [];
/** Everything that went wrong, for the receipt as well as the console. */
const problems = [];
const problem = (what, e) => {
  const line = `${what}: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}`;
  problems.push(line);
  console.error(`[air] ${line}\n${e instanceof Error ? e.stack : ''}`);
};
let loggedIn = false;
let warm = null;

const shot = async (target, name) => {
  await target.screenshot({ path: path.join(shots, `${name}.png`) }).catch(() => undefined);
};

/** Click and type through the walk's counter, so the receipt counts exactly what was driven. */
const click = async (did, locator) => {
  await locator.click();
  did('click');
};
const type = async (did, locator, text) => {
  await locator.fill(text);
  did('field');
};

/**
 * What a viewer sees of the graphic's first text line: `on` when it is painted at all, and `key`, which
 * changes while anything about it still moves.
 *
 * Every opacity from the text up to the page counts, and so does the output page's own stage: a fresh
 * output replays the rows it missed with the stage hidden (src/output/main.ts), so a graphic can be
 * opaque inside its iframe and paint nothing. A line still travelling under its mask is opaque too, so
 * it counts only once it lies inside every box that clips it.
 */
async function look(output) {
  const stage = await output
    .evaluate(() => {
      const frame = document.querySelector('iframe');
      return frame?.parentElement ? Number(getComputedStyle(frame.parentElement).opacity) : 0;
    })
    .catch(() => 0);
  const text = await output
    .frameLocator('iframe')
    .first()
    .locator('#f0')
    .evaluate((el) => {
      const box = el.getBoundingClientRect();
      let opacity = 1;
      let shown = Boolean(el.textContent?.trim()) && box.width > 0 && box.height > 0;
      const clips = [];
      for (let node = el; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        opacity *= Number(style.opacity);
        if (style.visibility === 'hidden') shown = false;
        if (style.clipPath !== 'none') clips.push(style.clipPath);
        if (node !== el && style.overflow !== 'visible') {
          const mask = node.getBoundingClientRect();
          if (box.bottom <= mask.top + 1 || box.top >= mask.bottom - 1 || box.right <= mask.left + 1 || box.left >= mask.right - 1) shown = false;
        }
      }
      return { opacity: shown ? opacity : 0, key: [box.x, box.y, box.width].map(Math.round).join() + clips.join() };
    }, undefined, { timeout: 1_000 })
    .catch(() => ({ opacity: 0, key: '' }));
  return { stage, on: stage * text.opacity > 0.9, off: stage * text.opacity < 0.05, key: text.key };
}

/** Poll `look` until `done` says so; the time of the first sample it was true for. */
async function until(output, done, problem, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const at = Date.now();
    const answer = done(await look(output), at);
    if (answer) return typeof answer === 'number' ? answer : at;
    if (Date.now() > end) throw new Error(problem);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** Readable: painted, and still for 300 ms. The answer is when it came to rest, not when that was known. */
function readable(output) {
  let still = null;
  return until(output, (now, at) => {
    if (!now.on) still = null;
    else if (still?.key !== now.key) still = { key: now.key, at };
    return still && at - still.at >= 300 ? still.at : null;
  }, 'the graphic never settled into a readable frame');
}

/** From an open production page to a readable frame: the same for both roads. */
async function takeToAir(run, name) {
  await run.leg('Publish', 'person', async (did) => {
    await click(did, page.getByTestId('production-publish'));
    await page.locator('[data-testid="production-status"][data-started="true"]').waitFor({ timeout: 60_000 });
  });
  const output = await run.leg('Add the output to the player', 'person', async (did) => {
    // A first publish opens the playout panel by itself. Pressing the status then would close it.
    const copy = page.getByTestId('copy-output-url');
    await copy.waitFor({ timeout: 3_000 }).catch(() => click(did, page.getByTestId('production-status')));
    await click(did, copy);
    const link = await page.evaluate(() => navigator.clipboard.readText());
    if (!/\/output\b/.test(link)) throw new Error('Copy put no output link on the clipboard');
    const viewer = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    viewers.push(viewer);
    const source = await viewer.newPage();
    source.on('pageerror', (e) => console.log('[output pageerror]', e.message));
    await source.goto(link, { waitUntil: 'domcontentloaded' });
    did('field'); // the link pasted into the player
    return source;
  });
  // A browser source is opened once and left there, so a Take during its boot is not what a show
  // does. The stage has to stay up for longer than the 1.2 s its own catch-up hides it.
  await run.leg('The output settles', 'wait', async () => {
    let up = null;
    await until(output, (now, at) => {
      if (now.stage <= 0.9) up = null;
      else up ??= at;
      return up !== null && at - up >= 1_500;
    }, 'the output page never settled with its stage up', 30_000);
  });
  await shot(output, `${name}-1-before-take`);
  // The panel the link was copied from stays open, and where it lies over Take a person has to close
  // it first. That is one more thing to do, so it is a leg of its own and counts.
  const covered = await page.getByTestId('verb-take').evaluate((take) => {
    const box = take.getBoundingClientRect();
    return !take.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });
  if (covered) {
    await run.leg('Close the panel over Take', 'person', (did) => click(did, page.getByTestId('production-status')));
  }
  await run.leg('Take', 'person', async (did) => {
    await click(did, page.getByTestId('verb-take'));
    run.readable(await readable(output));
  });
  await shot(output, `${name}-2-on-air`);
  await shot(page, `${name}-3-production`);
  return output;
}

/** One cue off and on again with the output already open. The Out is proven before the Take is timed:
 *  a Take pressed while the graphic is still up would time the click. */
async function takeAgain(output) {
  await page.getByTestId('verb-out').click();
  await until(output, (now) => now.off, 'the graphic never left air, so the second Take cannot be timed', 30_000);
  const pressed = Date.now();
  await page.getByTestId('verb-take').click();
  return (await readable(output)) - pressed;
}

/** The app's shortest road, six clicks, a search and the name on the graphic from the wizard to the
 *  production page, plus the names of the graphic and the production: those carry this run's stamp,
 *  which is how the cleanup knows what is its own. */
async function appWalk(run) {
  await run.leg('Open the wizard', 'person', async (did) => {
    await page.goto(`${origin}/app#/new`, { waitUntil: 'domcontentloaded' });
    did('link');
    await page.locator('[data-entry="template"]').waitFor({ timeout: 60_000 });
  });
  await run.leg('Pick a template', 'person', async (did) => {
    await click(did, page.locator('[data-entry="template"]'));
    await type(did, page.locator('.wz-browse-search'), 'Hairline');
    await click(did, page.locator('.wz-variant', { hasText: 'Hairline' }).first());
  });
  // Typed here as the agent's road types it in `scaffold`: a Take of the design's own sample name asks
  // first (src/control/sampleName.ts), and no show airs that name.
  await run.leg('Type the name', 'person', async (did) => {
    await click(did, page.getByRole('button', { name: 'Next →' }));
    await type(did, page.locator('.wz-line-row').first().getByPlaceholder('Sample text shown in the design'), `Air ${stamp}`);
  });
  await run.leg('Add it to a new production', 'person', async (did) => {
    await click(did, page.getByTestId('wz-skip-to-finish'));
    // An account that has productions gets its newest one offered. This walk never writes into a
    // production it did not make, so there it chooses "new", and the receipt shows the choice.
    const where = page.getByTestId('wz-finish-production');
    if ((await where.inputValue()) !== 'new') {
      await where.selectOption('new');
      did('click');
    }
    await type(did, page.getByTestId('wz-finish-name'), names('app').graphic);
    await type(did, page.getByTestId('wz-finish-production-name'), names('app').show);
    await click(did, page.getByTestId('wz-finish-production-go'));
    await click(did, page.getByTestId('wz-finish-production-confirm-go'));
    await page.getByTestId('production-page').waitFor({ timeout: 60_000 });
  });
  run.delivered();
  return takeToAir(run, 'app');
}

/** The agent's road: the CLI delivers a production, and a person takes its link to air. */
async function agentWalk(run) {
  const cliLeg = (name, args) =>
    run.leg(name, 'agent', async (did) => {
      did('command');
      const answer = await noacg(args);
      if (answer.code !== 0) throw new Error(`noacg ${args[0]} exited ${answer.code}: ${answer.stdout}${answer.stderr}`);
      return answer;
    });

  // `--set` takes the type's logical field keys. The stamp makes the frame on air identifiably ours.
  await cliLeg('noacg scaffold', ['scaffold', '--type', 'lower-third', '--design', 'lt11', '--name', names('agent').graphic, '--set', `name=Air ${stamp}`, '--out', work]);
  await cliLeg('noacg validate', ['validate', work]);

  // `--no-browser` because the consent page is opened here, in the person's own browser.
  let consent = '';
  let login;
  await run.leg('noacg login', 'agent', async (did) => {
    did('command');
    const child = spawn(process.execPath, [cli, 'login', '--no-browser', '--wait', '120'], { env: cliEnv(), windowsHide: true });
    let said = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { said += d; });
    child.stdout.resume();
    login = new Promise((resolve) => child.on('exit', (code) => resolve({ code, said })));
    for (let i = 0; i < 300 && !consent; i++) {
      consent = said.split(/\s+/).find((word) => word.startsWith(`${origin}/app?`)) ?? '';
      if (!consent) await new Promise((r) => setTimeout(r, 50));
    }
    if (!consent) throw new Error(`login printed no consent link:\n${said}`);
  });
  await run.leg('Allow it in the browser', 'person', async (did) => {
    await page.goto(consent, { waitUntil: 'domcontentloaded' });
    await click(did, page.getByTestId('agent-consent-allow'));
    const { code, said } = await login;
    if (code !== 0) throw new Error(`login exited ${code}:\n${said}`);
    loggedIn = true;
  });

  const { stdout } = await cliLeg('noacg save --production', ['save', work, '--production', names('agent').show, '--player', 'browser']);
  const saved = JSON.parse(stdout);
  run.delivered();

  await run.leg('Open the production link', 'person', async (did) => {
    await page.goto(saved.production.url, { waitUntil: 'domcontentloaded' });
    did('link');
    await page.getByTestId('production-publish').waitFor({ timeout: 60_000 });
  });
  return takeToAir(run, 'agent');
}

/** The rows of one Home section that carry this run's stamp. Nothing else is ever deleted: the
 *  account may be shared. */
async function ourRows(section, prefix) {
  await page.goto(`${origin}/app#/home/${section}`, { waitUntil: 'domcontentloaded' });
  await page.locator('.sync-status.sync-synced').waitFor({ timeout: 60_000 });
  return page.locator(`[data-testid^="${prefix}"]`, { hasText: stamp }).evaluateAll((rows) => rows.map((row) => row.dataset.testid));
}

/** Unpublish this run's production over REST, with the page's own session. The app refuses to delete a
 *  production whose output reported in the last minutes, and this run's output just did. */
async function unpublish(id) {
  const asked = page.waitForRequest((r) => r.url().includes('/rest/v1/') && (r.headers().authorization ?? '').length > 7 && r.headers().authorization !== `Bearer ${r.headers().apikey}`, { timeout: 60_000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const { apikey, authorization } = (await asked).headers();
  const rest = new URL((await asked).url()).origin;
  const res = await fetch(`${rest}/rest/v1/control_shows?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE', headers: { apikey, authorization } });
  if (!res.ok) throw new Error(`the unpublish answered ${res.status}`);
  await page.locator('.sync-status.sync-synced').waitFor({ timeout: 60_000 });
}

async function deleteProduction(row) {
  await unpublish((await row.getAttribute('data-testid')).slice('production-row-'.length));
  await row.getByRole('button', { name: /^Delete / }).click();
  await row.getByTestId('production-delete-confirm').click();
  await row.waitFor({ state: 'detached', timeout: 20_000 });
}

async function deleteGraphic(row) {
  await row.getByTestId('row-menu').click();
  await page.getByTestId('delete-graphic').click();
  await page.getByTestId('delete-graphic').click();
  await row.waitFor({ state: 'detached', timeout: 20_000 });
}

/** Put the account back, as its owner would on Home. One refused delete does not stop the rest. */
async function cleanUp() {
  const sections = [['productions', 'production-row-', deleteProduction], ['graphics', 'graphic-row-', deleteGraphic]];
  let deleted = 0;
  for (const [section, prefix, remove] of sections) {
    for (const id of await ourRows(section, prefix)) {
      try {
        await remove(page.getByTestId(id));
        deleted += 1;
      } catch (e) {
        problem(`Cleanup of ${id} (${stamp})`, e);
      }
    }
  }
  // A fresh load reads the account, not this page's memory: the deletes have to have reached it.
  await page.waitForTimeout(3_000);
  await page.reload({ waitUntil: 'domcontentloaded' });
  for (const [section, prefix] of sections) {
    const left = await ourRows(section, prefix);
    if (left.length) throw new Error(`${left.length} of this run's ${section} still in the account (${stamp})`);
  }
  console.log(`[air] account cleaned: ${deleted} item(s) deleted`);
}

try {
  await page.goto(`${origin}/app#/home`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'No thanks' }).click({ timeout: 5_000 }).catch(() => undefined);
  await page.locator('.auth-signin').click();
  await page.locator('#auth-email').fill(EMAIL);
  await page.locator('#auth-pass').fill(PASSWORD);
  await page.locator('.auth-card').getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('.auth-status').waitFor({ timeout: 30_000 });

  // The app first: with no production in the account yet, Finish offers "new", as a first-time
  // person would see it. One road stopping does not stop the other.
  for (const [door, name, road] of [
    ['APP: a signed-in person, from the wizard', 'app', appWalk],
    ['AGENT: the CLI, then a person with the production link', 'agent', agentWalk],
  ]) {
    const run = startWalk(door);
    walks.push(run.walk);
    let output = null;
    try {
      output = await road(run);
    } catch (e) {
      problem(`The ${name} road`, e);
      await shot(page, `${name}-failure`);
    }
    if (output && warm === null) warm = await takeAgain(output).catch((e) => problem('The second Take', e) ?? null);
  }
} catch (e) {
  problem('Before the first road', e);
  await shot(page, 'failure');
} finally {
  await cleanUp().catch((e) => problem('Cleanup', e));
  if (loggedIn) {
    // `logout` revokes the key on the deployment, and exits 0 even when the deployment refused.
    const out = await noacg(['logout']);
    let revoked = false;
    try {
      revoked = JSON.parse(out.stdout).revoked === true;
    } catch {
      /* no readable answer: not revoked, as far as anyone can tell */
    }
    if (!revoked) problem('The agent key was not revoked', out.stdout.trim() || out.stderr.trim());
  }
  for (const viewer of viewers) await viewer.close();
  await context.close();
  await browser.close();
}

const cliVersion = JSON.parse(readFileSync(path.join(root, 'cli', 'package.json'), 'utf8')).version;
const receipt = formatReceipt({
  Deployment: origin,
  CLI: cliVersion,
  Date: new Date().toISOString(),
  ...(warm === null ? {} : { 'A second Take, output already open': `${(warm / 1000).toFixed(1)} s to a readable frame` }),
}, walks, problems);
mkdirSync(path.dirname(receiptPath), { recursive: true });
writeFileSync(receiptPath, receipt);
console.log(`\n${receipt}\n[air] receipt: ${receiptPath}`);

const answer = verdict(walks);
process.exit(problems.length || answer === 'incomplete' ? 1 : answer === 'over' ? 3 : 0);
