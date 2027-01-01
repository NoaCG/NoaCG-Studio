// covers: api/_lib/me/operate.ts, cli/src/commands/operate.ts
// covers: src/backend/agentPass.ts, src/control/{agentOperate,agentSession,graphicVerbs}.ts, src/components/home/AgentBar.tsx
//
// AN AGENT OPERATES A PUBLISHED PRODUCTION (docs/work-specs/agent-operation/spec.md AC-8 to AC-10): the
// built `noacg` against the real page, route and database, watched on a real output page. It asks for air
// in so many words and a person allows it; what it presses is what viewers see; and when something goes
// wrong (Stop over a dead link, a lost live link, another page, a person's press between) nothing airs that
// nobody meant. Each rule by itself is in scripts/agent-operate.test.mjs.
//
// Configured only: the pass, the log and the outputs are the backend's.

import { test, expect, type Page, type WebSocketRoute } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { addCatalogGraphic, bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { publishProduction } from '../_publish';
import { clearPublishedShows, dismissWizard, E2E_EMAIL, haveCreds, haveServiceKey, openProductionTab, serviceRoleKey, settleSync, signIn, SUPABASE_URL, unpublishForCleanup, wipeMyGraphics } from './_helpers';

test.skip(!haveCreds || !haveServiceKey, 'needs the test account and the service key');

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

test('an agent operates a published production on air, and nothing airs that nobody meant', async ({ page, context, baseURL }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const origin = baseURL!.replace(/\/+$/, '');
  const work = await mkdtemp(path.join(os.tmpdir(), 'noacg-on-air-e2e-'));
  // A build of its own, inside cli/ for its dependencies: other specs build theirs beside it.
  // Its types are checked where the CLI's own packages are installed (ci.yml); the Bridge's need some that are not here.
  const cli = path.join(ROOT, 'cli', 'dist-e2e', 'on-air');
  const built = spawnSync(process.execPath, [createRequire(import.meta.url).resolve('typescript/bin/tsc'), '-p', path.join(ROOT, 'cli', 'tsconfig.json'), '--noCheck', '--outDir', cli], { cwd: ROOT, encoding: 'utf8' });
  expect(built.status, built.stdout).toBe(0);

  const admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
  const user = (await admin.auth.admin.listUsers({ perPage: 1000 })).data.users.find((u) => u.email === E2E_EMAIL)?.id ?? '';
  const tag = randomBytes(3).toString('hex');
  // As long as an ordinary sign-in, with an agent's name before it.
  const agent = `noacg CLI on DESKTOP-${tag.toUpperCase()}`;
  const key = `noacg_ak_${randomBytes(32).toString('hex')}`;
  expect((await admin.from('agent_keys').insert({ user_id: user, name: agent, key_hash: createHash('sha256').update(key).digest('hex'), prefix: 'noacg_ak_e2e…', scopes: ['graphics:create', 'productions:read'] })).error).toBeNull();
  /** One command, as Codex runs it, whoever runs this test. */
  const run = (...args: string[]) =>
    new Promise<string>((resolve) => {
      const child = spawn(process.execPath, [path.join(cli, 'index.js'), 'operate', ...args], { env: { ...process.env, CLAUDECODE: '', ANTIGRAVITY_AGENT: '', AGENT: '', CODEX_THREAD_ID: 'e2e', NOACG_URL: origin, NOACG_AGENT_KEY: key, NOACG_CREDENTIALS_DIR: work } });
      let text = '';
      child.stdout.on('data', (d: Buffer) => { text += d.toString(); });
      child.on('close', () => resolve(text.trim()));
    });
  // The page's live link, to cut and give back.
  let cut = false;
  const links: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
    if (cut) return void ws.close();
    ws.connectToServer();
    links.push(ws);
  });
  const show = `On air ${tag}`;
  const bar = page.getByTestId('agent-bar');
  /** Ask for air and press Allow on air on this page. */
  const letIn = async (on: Page = page) => {
    const asking = run('ask', show, '--on-air');
    const line = on.getByTestId('agent-bar');
    await expect(line).toHaveAttribute('data-at', 'asked', { timeout: 40_000 });
    await expect(line).toContainText(`Codex (signed in as ${agent})`);
    await expect(line).toContainText('ON AIR');
    await expect(line).toContainText('can make mistakes');
    await expect(on.getByTestId('agent-allow')).toHaveText('Allow on air');
    // The buttons stay in reach on a phone, whatever the length of the name.
    const size = on.viewportSize()!;
    await on.setViewportSize({ width: 390, height: 844 });
    await expect(on.getByTestId('agent-refuse')).toBeInViewport({ ratio: 1 });
    await expect(on.getByTestId('agent-allow')).toBeInViewport({ ratio: 1 });
    await on.getByTestId('agent-allow').click();
    await expect(on.getByTestId('agent-stop')).toBeInViewport({ ratio: 1 });
    await on.setViewportSize(size);
    return asking;
  };
  try {
    await signIn(page);
    await dismissWizard(page);
    await clearPublishedShows(page);
    await wipeMyGraphics(page);
    await bootstrapGraphic(page, { name: 'House Scorebug' });
    const showId = await openProductionWithCurrent(page, show);
    await addCatalogGraphic(page, showId, 'Hairline');
    const cues = await page.evaluate(async (id) => {
      const { loadShows, addShowCue, updateShowCue, addHttpCue } = await __noacgImport('/src/model/shows.ts');
      const s = loadShows().find((x) => x.id === id)!;
      const [board, first] = s.cues!;
      updateShowCue(id, first.id, { label: 'Anna', values: { ...first.values, f0: 'Anna Andersson' } });
      const { cueId } = addShowCue(id, first.sourceId) as { cueId: string };
      updateShowCue(id, cueId, { label: 'Ben', values: { ...first.values, f0: 'Ben Berg' } });
      addHttpCue(id);
      return { board: board.id, anna: first.id, ben: cueId, name: s.graphics[1].name, boardName: s.graphics[0].name };
    }, showId);
    await settleSync(page);
    await publishProduction(page);
    await page.getByTestId('production-status').click();
    await expect(page.getByTestId('production-status-panel')).toBeHidden();

    // ── What viewers see ──
    const { data: published } = await admin.from('control_shows').select('output_slug').eq('id', showId).single();
    const air = await context.newPage();
    await air.goto(`/output?production=${encodeURIComponent(published!.output_slug as string)}&debug=1`);
    await expect(air.locator('pre')).toContainText('realtime:', { timeout: 60_000 });
    const viewers = (graphic: string) => air.frameLocator(`iframe[title="${graphic}"]`);
    const name = viewers(cues.name).locator('#f0');
    const seen = (graphic: string) =>
      air.evaluate((title) => {
        const frame = document.querySelector<HTMLIFrameElement>(`iframe[title="${title}"]`);
        return !!frame && getComputedStyle(frame).visibility !== 'hidden' && getComputedStyle(frame).opacity !== '0';
      }, graphic);
    await page.bringToFront();

    // ── AC-8: a rehearsal is refused here, and nobody is let in without reading that it is on air ──
    expect(await run('ask', show)).toContain('--on-air');
    await expect(bar).toHaveCount(0);
    const allowed = await letIn();
    expect(allowed).toContain('ON AIR: viewers see what you press');
    expect(allowed).not.toContain('nothing goes on air');
    await expect(bar).toContainText('operates this production ON AIR');

    // ── AC-9: by command, seen on the output ──
    expect(await run('take', 'Anna')).toBe('take Anna: done.');
    await expect(name).toHaveText('Anna Andersson', { timeout: 15_000 });
    await page.evaluate(async ([id, cue]) => {
      const { loadShows, updateShowCueChecked } = await __noacgImport('/src/model/shows.ts');
      const held = loadShows().find((s) => s.id === id)!.cues!.find((c) => c.id === cue)!;
      updateShowCueChecked(id, cue, { values: { ...held.values, f0: 'Anna Ek' } });
    }, [showId, cues.anna]);
    await expect.poll(() => run('update', 'Anna'), { timeout: 15_000 }).toContain('edited since you read it');
    await expect.poll(async () => { await run(); return run('update', 'Anna'); }, { timeout: 20_000 }).toBe('update Anna: done.');
    await expect(name).toHaveText('Anna Ek', { timeout: 15_000 });
    expect(await run('take', cues.board)).toContain('done.');
    await expect.poll(() => run(), { timeout: 15_000 }).toContain(`"${cues.boardName}" step:f1 <1 | -1>`);
    const score = viewers(cues.boardName).locator('#f1');
    const before = Number(await score.textContent());
    expect(await run('action', cues.boardName, 'step:f1', '1')).toContain('done.');
    await expect(score).toHaveText(String(before + 1), { timeout: 15_000 });
    expect(await run('take', 'HTTP cue')).toContain('graphics only');

    // A person takes the graphic between the look and the Next: the agent's Next is not theirs to add.
    await run();
    const rows = page.getByTestId('cue-list').locator('.pd-cue');
    const pick = (label: string) => rows.filter({ hasText: label }).getByTestId('select-cue').click();
    await pick('Ben');
    await page.getByTestId('verb-take').click();
    await expect(name).toHaveText('Ben Berg', { timeout: 15_000 });
    await expect.poll(() => run('next', 'Anna')).toContain('refused');
    await run();
    await page.getByTestId('verb-retake').click();
    await page.waitForTimeout(500);
    expect(await run('next', 'Ben')).toContain('Somebody else moved');
    expect(await run('all-out')).toBe('all-out: done.');
    await expect.poll(() => run(), { timeout: 15_000 }).toContain('No graphic is on.');

    // A cue that asks first waits for the person's yes: an agent's All out ends that too, with nothing up.
    const asksFirst = (on: boolean) => page.evaluate(async ([id, cue, asks]) => {
      const { writeShowChange } = await __noacgImport('/src/model/shows.ts');
      writeShowChange(id, (s) => ({ ...s, cues: s.cues!.map((c) => (c.id === cue ? { ...c, askFirst: asks ? (true as const) : undefined } : c)) }));
    }, [showId, cues.ben, on] as const);
    await asksFirst(true);
    await pick('Ben');
    await expect(page.getByTestId('verb-take')).toHaveAccessibleName(/Hold/);
    await page.getByTestId('verb-take').click();
    await expect(page.getByTestId('first-ask')).toBeVisible();
    expect(await run('all-out')).toContain('No graphic was up.');
    await expect(page.getByTestId('first-ask')).toHaveCount(0);
    await asksFirst(false);

    // ── AC-10: the page's live link is lost ──
    expect(await run('take', 'Anna')).toBe('take Anna: done.');
    await expect(name).toHaveText('Anna Ek', { timeout: 15_000 });
    cut = true;
    for (const link of links.splice(0)) await link.close();
    await expect.poll(() => run('take', cues.board), { timeout: 30_000 }).toContain('lost its live link');
    expect(await run()).toContain('Only out and all-out work');
    expect(await run('out', 'Anna')).toContain('done.');
    cut = false;
    await expect.poll(() => run(), { timeout: 60_000 }).toContain('No graphic is on.');

    // ── AC-10: another page does not carry on, and Stop on it holds ──
    const other = await openProductionTab(page, showId);
    await expect(other.getByTestId('agent-bar')).toContainText('in another window', { timeout: 40_000 });
    await page.goto('/privacy');
    await expect.poll(() => run('take', 'Anna'), { timeout: 60_000 }).toContain('Ask them to bring that tab back');
    await expect(other.getByTestId('agent-bar')).toContainText('does not answer', { timeout: 40_000 });
    // Its own tab goes on after a reload, and only that.
    await page.goto(`/app#/production/${showId}`);
    await expect(bar).toContainText('operates this production ON AIR', { timeout: 60_000 });
    await expect.poll(() => run('take', 'Anna'), { timeout: 60_000 }).toBe('take Anna: done.');
    await expect(name).toHaveText('Anna Ek', { timeout: 15_000 });
    await other.getByTestId('agent-stop').click();
    expect(await run('take', 'Ben')).toContain('pressed Stop');
    await expect(name, 'what was on stays').toHaveText('Anna Ek');
    await other.close();
    await page.bringToFront();
    await expect(bar).toHaveAttribute('data-at', 'ended', { timeout: 40_000 });

    // ── AC-10: a person's Take still being sent: the agent waits for nobody's turn, and theirs lands ──
    await page.getByTestId('agent-dismiss').click();
    await letIn();
    await page.route('**/rest/v1/rpc/control_send_*', (r) => r.abort());
    await pick('Ben');
    await page.getByTestId('verb-take').click();
    expect(await run('out', 'Anna')).toContain('A press of the user is still being sent');
    await page.unroute('**/rest/v1/rpc/control_send_*');
    await expect(name).toHaveText('Ben Berg', { timeout: 30_000 });
    // Stop is in view wherever on the page the person is.
    for (const view of ['data', 'audience']) {
      await page.evaluate((v) => { location.hash = location.hash.replace(/(\/production\/[^/?]+).*/, `$1/${v}`); }, view);
      await expect(page.getByTestId(`tab-${view}`)).toHaveAttribute('aria-current', 'page');
      await expect(page.getByTestId('agent-stop')).toBeInViewport();
    }
    await page.getByTestId('tab-playout').click();
    await page.getByTestId('agent-stop').click();
    await pick('Anna');
    await page.getByTestId('verb-take').click();
    await expect(name).toHaveText('Anna Ek', { timeout: 15_000 });

    // ── AC-10: Stop while its Take is sent over a dead link; a person's own press still lands ──
    await page.getByTestId('agent-dismiss').click();
    await letIn();
    let tried = 0;
    await page.route('**/rest/v1/rpc/control_send_*', (r) => { tried += 1; return r.abort(); });
    const dying = run('take', 'Ben');
    await expect.poll(() => tried, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(page.getByTestId('live-cue-chip'), 'PROGRAM waits for the server').not.toContainText('Ben');
    await page.getByTestId('agent-stop').click();
    expect(await dying).toContain('not known whether it ran');
    await pick(cues.boardName);
    await page.getByTestId('verb-take').click();
    await page.unroute('**/rest/v1/rpc/control_send_*');
    await expect.poll(() => seen(cues.boardName), { timeout: 30_000 }).toBe(true);
    await expect(name, 'the stopped Take never lands').toHaveText('Anna Ek');
    await expect(page.getByTestId('live-cue-chip')).not.toContainText('Ben');

    // ── The record says on air ──
    await page.getByTestId('production-setup').click();
    await page.getByTestId('setup-agents').click();
    const record = page.getByTestId('agent-record');
    await expect(record.getByTestId('agent-record-pass')).toHaveCount(3);
    await expect(record.getByTestId('agent-record-pass').first()).toContainText('on air');
    await expect(record.getByTestId('agent-record-press').filter({ hasText: 'Take Anna' }).first()).toBeVisible();
    await page.keyboard.press('Escape');

    // ── AC-8: unpublished, the pass is over, and publishing again does not bring it back ──
    await page.getByTestId('agent-dismiss').click();
    await letIn();
    await unpublishForCleanup(page);
    await publishProduction(page);
    expect(await run('take', 'Anna')).toContain('no longer published');
    await expect(bar).toHaveCount(0);
  } finally {
    await admin.from('agent_keys').delete().eq('name', agent);
    await clearPublishedShows(page).catch(() => undefined);
    await wipeMyGraphics(page).catch(() => undefined);
    await rm(work, { recursive: true, force: true });
  }
});
