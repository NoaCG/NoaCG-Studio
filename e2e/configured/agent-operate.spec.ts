// covers: api/_lib/me/operate.ts, cli/src/commands/operate.ts
// covers: src/backend/agentPass.ts, src/control/{agentOperate,agentPractice,agentSession}.ts, src/components/home/AgentBar.tsx
//
// AN AGENT PLAYS A REHEARSAL (docs/work-specs/agent-operation/spec.md AC-1 to AC-3, AC-5, AC-6): the built `noacg`
// against the real page, route and database. Nobody but the person on the page lets it in; its presses
// move that page's PROGRAM and it hears what came of each; and Stop holds, for a press on its way too. The
// database's own rules, a published production's among them, are agent-passes.spec.ts's.
//
// Configured only: the pass and the key are the database's.

import { test, expect } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { addCatalogGraphic, bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { clearPublishedShows, deleteAccountByEmail, dismissWizard, E2E_EMAIL, haveCreds, haveServiceKey, mintAccount, ownBackendUrl, serviceRoleKey, settleSync, signIn, SUPABASE_URL, wipeMyGraphics } from './_helpers';

test.skip(!haveCreds || !haveServiceKey, 'needs the test account and the service key');

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** A build of this spec's own: `agent-access.spec.ts` deletes and rebuilds `cli/dist`, and the two can
 *  run at once from one checkout (scripts/configured-lanes.mjs). Types are checked in ci.yml, not here. */
const CLI_DIR = path.join(ROOT, 'cli', 'dist-e2e');
const CLI = path.join(CLI_DIR, 'index.js');

test('an agent is allowed on the page, plays a rehearsal, and is stopped', async ({ page, baseURL }) => {
  test.setTimeout(420_000);
  const origin = baseURL!.replace(/\/+$/, '');
  const built = spawnSync(process.execPath, [createRequire(import.meta.url).resolve('typescript/bin/tsc'), '-p', path.join(ROOT, 'cli', 'tsconfig.json'), '--noCheck', '--outDir', CLI_DIR], { cwd: ROOT, encoding: 'utf8' });
  expect(built.status, built.stdout).toBe(0);

  const admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
  const user = (await admin.auth.admin.listUsers({ perPage: 1000 })).data.users.find((u) => u.email === E2E_EMAIL)?.id ?? '';
  expect(user, `the test account ${E2E_EMAIL} exists`).not.toBe('');
  const tag = randomBytes(3).toString('hex');
  const mint = async (owner: string, name: string) => {
    const key = `noacg_ak_${randomBytes(32).toString('hex')}`;
    const { error } = await admin.from('agent_keys').insert({ user_id: owner, name, key_hash: createHash('sha256').update(key).digest('hex'), prefix: 'noacg_ak_e2e…', scopes: ['graphics:create', 'productions:read'] });
    expect(error).toBeNull();
    return key;
  };
  const work = await mkdtemp(path.join(os.tmpdir(), 'noacg-operate-e2e-'));
  const stranger = `operate-${tag}@example.test`;
  const program = page.locator('[data-testid="program-stage"] iframe');
  try {
    await signIn(page);
    await dismissWizard(page);
    await clearPublishedShows(page);
    await wipeMyGraphics(page);
    const agent = `Agent ${tag}`;
    const key = await mint(user, agent);
    const otherKey = await mint(user, `Other ${tag}`);

    // A scoreboard with controls of its own, two names on one graphic, and a device cue.
    await bootstrapGraphic(page, { name: 'House Scorebug' });
    const showId = await openProductionWithCurrent(page, `Rehearsal ${tag}`);
    await addCatalogGraphic(page, showId, 'Hairline');
    const cues = await page.evaluate(async (id) => {
      const { loadShows, addShowCue, updateShowCue, addHttpCue } = await __noacgImport('/src/model/shows.ts');
      const show = loadShows().find((s) => s.id === id)!;
      const [board, first] = show.cues!;
      updateShowCue(id, first.id, { label: 'Anna', values: { ...first.values, f0: 'Anna Andersson' } });
      const { cueId } = addShowCue(id, first.sourceId) as { cueId: string };
      updateShowCue(id, cueId, { label: 'Ben', values: { ...first.values, f0: 'Ben Berg' } });
      addHttpCue(id);
      return { board: board.id, anna: first.id, ben: cueId, name: show.graphics[1].name, boardName: show.graphics[0].name };
    }, showId);
    await settleSync(page);

    /** One command, as an agent runs it. */
    const run = (args: string[], as = key) =>
      new Promise<{ code: number | null; text: string }>((resolve) => {
        const child = spawn(process.execPath, [CLI, 'operate', ...args], { env: { ...process.env, NOACG_URL: origin, NOACG_AGENT_KEY: as, NOACG_CREDENTIALS_DIR: path.join(work, as.slice(-8)) } });
        let text = '';
        child.stdout.on('data', (d: Buffer) => { text += d.toString(); });
        child.on('close', (code) => resolve({ code, text: text.trim() }));
      });
    const route = async (body: Record<string, unknown>, as = key) =>
      (await (await fetch(`${origin}/api/me/operate`, { method: 'POST', headers: { authorization: `Bearer ${as}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as { refused?: string; n?: number; status?: string };

    // ── AC-1: only a person on the page lets an agent in ──
    await expect.poll(() => route({ do: 'press', production: showId, verb: 'all-out' }), { timeout: 30_000 }).toMatchObject({ refused: 'no-pass' });
    const bar = page.getByTestId('agent-bar');
    await expect(bar).toHaveCount(0);
    const asking = run(['ask', `Rehearsal ${tag}`]);
    await expect(bar).toHaveAttribute('data-at', 'asked', { timeout: 40_000 });
    await expect(bar).toContainText(agent);
    expect(await route({ do: 'press', production: showId, verb: 'all-out' })).toMatchObject({ refused: 'asked' });
    expect(await route({ do: 'ask', production: showId }, otherKey)).toMatchObject({ refused: 'taken' });
    const { data: ask } = await admin.from('agent_passes').select('id').eq('production_id', showId).single();
    const strangerId = await mintAccount(admin, stranger, 'operate-stranger-1');
    const theirs = createClient(ownBackendUrl(), process.env.VITE_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    expect((await theirs.auth.signInWithPassword({ email: stranger, password: 'operate-stranger-1' })).error).toBeNull();
    expect((await theirs.rpc('agent_pass_look', { p_production: showId })).data).toBeNull();
    expect((await theirs.rpc('agent_pass_allow', { p_pass: ask!.id, p_page: 'a'.repeat(16) })).data).toEqual({ refused: 'gone' });
    expect((await theirs.from('agent_passes').select('id')).error?.code, 'the table is nobody\'s to read').toBe('42501');
    expect(await route({ do: 'ask', production: showId }, await mint(strangerId, 'Stranger'))).toMatchObject({ error: { code: 'not_found' } });

    await page.getByTestId('agent-allow').click();
    await expect(bar).toHaveAttribute('data-at', 'on');
    const allowed = await asking;
    expect(allowed.code, allowed.text).toBe(0);
    expect(allowed.text).toContain('nothing goes on air');
    expect(allowed.text).toContain('device cue, not for an agent');
    expect(await route({ do: 'press', production: showId, verb: 'all-out' }, otherKey)).toMatchObject({ refused: 'no-pass' });

    // ── AC-2: a whole rehearsal by command, seen on PROGRAM ──
    const name = page.frameLocator(`[data-testid="program-stage"] iframe[title="${cues.name}"]`);
    expect(await run(['take', 'Anna'])).toEqual({ code: 0, text: 'take Anna: done.' });
    await expect(name.locator('#f0')).toHaveText('Anna Andersson');
    await expect(page.getByTestId('agent-last')).toContainText('Take Anna');
    expect((await run(['take', 'Anna'])).text).toContain('already on');

    // AC-5: an edit it has not read is refused; read again, it airs.
    await page.evaluate(async ([id, cue]) => {
      const { loadShows, updateShowCueChecked } = await __noacgImport('/src/model/shows.ts');
      const held = loadShows().find((s) => s.id === id)!.cues!.find((c) => c.id === cue)!;
      updateShowCueChecked(id, cue, { values: { ...held.values, f0: 'Anna Ek' } });
    }, [showId, cues.anna]);
    await expect.poll(async () => (await run(['update', 'Anna'])).text, { timeout: 15_000 }).toContain('edited since you read it');
    await expect.poll(async () => { await run([]); return (await run(['update', 'Anna'])).text; }, { timeout: 15_000 }).toBe('update Anna: done.');
    await expect(name.locator('#f0')).toHaveText('Anna Ek');

    expect((await run(['take', cues.ben])).text).toBe('take Ben: done.');
    await expect(name.locator('#f0')).toHaveText('Ben Berg');
    expect((await run(['next', 'Ben'])).text).toBe('next Ben: done.');
    expect((await run(['take', cues.board])).code).toBe(0);
    await expect(program).toHaveCount(2);
    await expect.poll(async () => (await run([])).text, { timeout: 15_000 }).toContain(`"${cues.boardName}" step:f1 <1 | -1>`);
    const score = page.frameLocator(`[data-testid="program-stage"] iframe[title="${cues.boardName}"]`).locator('#f1');
    const before = Number(await score.textContent());
    expect((await run(['action', cues.boardName, 'step:f1', '1'])).code).toBe(0);
    await expect(score).toHaveText(String(before + 1));
    // The agent reads the number that is up, in one look.
    expect((await run([])).text).toMatch(new RegExp(`- ${cues.boardName} with .*, showing .*f1 Score A: "${before + 1}"`));
    expect((await run(['take', 'HTTP cue'])).text, 'a device cue').toContain('refused');
    expect((await run(['out', 'Ben'])).text).toBe('out Ben: done.');
    expect((await run(['all-out'])).text).toBe('all-out: done.');
    await expect.poll(async () => (await run([])).text, { timeout: 15_000 }).toContain('No graphic is on.');

    // ── AC-3: Stop, with a press on its way ──
    expect((await run(['take', 'Anna'])).code).toBe(0);
    await page.route('**/rpc/agent_pass_beat', async (r) => { await new Promise((go) => setTimeout(go, 1_500)); await r.continue().catch(() => undefined); });
    const onItsWay = run(['out', 'Anna']);
    await page.waitForTimeout(700);
    await page.getByTestId('agent-stop').click();
    await expect(bar).toHaveAttribute('data-at', 'ended');
    const stopped = await onItsWay;
    expect(stopped.code, stopped.text).toBe(1);
    expect(stopped.text).toContain('pressed Stop');
    await page.unroute('**/rpc/agent_pass_beat');
    await expect(name.locator('#f0')).toHaveText('Anna Ek');
    expect((await run(['out', 'Anna'])).text, 'told why, not how to ask again').toContain('pressed Stop');
    await page.getByTestId('agent-dismiss').click();
    await expect(bar).toHaveCount(0);

    // ── AC-6: the record says each press, who allowed it and why it ended, and no text of a cue ──
    await page.getByTestId('production-setup').click();
    await page.getByTestId('setup-agents').click();
    const record = page.getByTestId('agent-record');
    await expect(record.getByTestId('agent-record-pass')).toHaveCount(1);
    await expect(record).toContainText('Allowed by you');
    await expect(record).toContainText('Stopped');
    await expect(record.getByTestId('agent-record-press').filter({ hasText: 'Take Anna' }).first()).toBeVisible();
    await expect(record).not.toContainText('Andersson');
    await page.keyboard.press('Escape');
    const { data: pass } = await admin.from('agent_passes').select('state, end_reason').eq('id', ask!.id).single();
    expect(pass).toEqual({ state: null, end_reason: 'stopped' });
    expect((await admin.from('agent_presses').select('n').eq('pass_id', ask!.id).not('press', 'is', null)).data).toEqual([]);

    await admin.from('agent_passes').delete().eq('production_id', showId);

    // ── A PRACTICE (docs/work-specs/practice-run/spec.md Q16 to Q18): after one Allow every cue, a folder and All out ──
    await page.evaluate(async ([id, anna]) => {
      const { loadShows, upsertShow, addPlayoutItems, addOgrafGraphic } = await __noacgImport('/src/model/shows.ts');
      addPlayoutItems(id, [{ kind: 'media', name: 'OPENER', adapter: 'casparcg', channel: 2 }], { output: { channel: 1, layer: 20 } });
      const place = { rendererId: 'r', rendererName: 'Studio A', renderTarget: { layerId: '2' }, targetName: 'Layer 2' };
      addOgrafGraphic(id, { id: 'strap', name: 'Strap', manifest: { id: 'strap', name: 'Strap', stepCount: 2 }, place } as never);
      const show = loadShows().find((s) => s.id === id)!;
      const http = { v: 1, kind: 'http', method: 'POST', url: 'http://192.168.1.60/api/go?key=HIDDEN', body: 'HIDDEN' };
      upsertShow({
        ...show,
        folders: [{ id: 'opening', name: 'Opening', mode: 'manual' }, { id: 'show', name: 'Whole', mode: 'together' }],
        cues: [...show.cues!.map((c) => (c.id === anna ? { ...c, folderId: 'opening' } : c.source && c.source !== 'control' ? { ...c, folderId: 'show' } : c)), { id: 'smoke', sourceId: '', source: 'control', label: 'Smoke', values: {}, folderId: 'opening', control: { v: 1, kind: 'held', message: http } } as never],
        updatedAt: new Date().toISOString(),
      });
    }, [showId, cues.anna]);
    await settleSync(page);
    let devices = 0;
    page.on('request', (request) => { if (/^http:\/\/(192\.168|127\.0\.0\.1:8899)/.test(request.url())) devices += 1; });
    await page.goto(`/app?practice#/production/${showId}`);
    await expect(page.getByTestId('practice-band')).toBeVisible();
    const practising = run(['ask', `Rehearsal ${tag}`]);
    await expect(bar).toHaveAttribute('data-at', 'asked', { timeout: 40_000 });
    await expect(bar).toContainText('It will run every cue');
    await page.getByTestId('agent-allow').click();
    const inPractice = (await practising).text;
    expect(inPractice).toContain('nothing reaches any equipment');
    expect(inPractice).toContain('Smoke is locked until a person tests or allows it');
    expect((await run(['next', 'Opening'])).text).toBe('next Opening: done. It took Anna.');
    await expect(name.locator('#f0')).toHaveText('Anna Ek');
    // A value given with a press is in the picture, in no record, and in no show (Q19).
    expect((await run([])).code).toBe(0);
    expect(await run(['update', 'Anna', '--set', 'f0=Given Åke'])).toMatchObject({ code: 0, text: 'update Anna: done.' });
    await expect(name.locator('#f0')).toHaveText('Given Åke');
    expect((await run(['update', 'Anna', '--set', 'f99=x'])).text).toContain('edited since');
    await expect.poll(async () => (await run([])).text, { timeout: 15_000 }).toContain('Given Åke');
    expect((await run(['update', 'Anna', '--set', 'f99=x'])).text).toContain('no such field');
    const { data: presses } = await admin.from('agent_presses').select('note, press, agent_passes!inner(production_id)').eq('agent_passes.production_id', showId);
    expect(presses!.length).toBeGreaterThan(0);
    expect(JSON.stringify(presses)).not.toContain('Given');
    expect((await run(['next', 'Opening'])).text).toBe('next Opening: done. It took Smoke. Outside a practice this press is refused until a person tests or allows Smoke.');
    expect((await run(['take', 'Smoke'])).code).toBe(0);
    await expect(page.getByTestId('practice-row')).toHaveCount(2);
    await expect(page.getByTestId('practice-row').first(), 'the person reads all of it').toContainText('HIDDEN');
    await expect.poll(async () => (await run([])).text, { timeout: 15_000 }).toMatch(/Smoke \| 192\.168\.1\.60 \| POST \| Locked in the show/);
    const read = (await run([])).text;
    expect(read, 'the agent does not').not.toContain('HIDDEN');
    expect(read).toMatch(/Not tried yet: .*"Ben"/);
    // A clip and an OGraf graphic: together, on their own, and off by All out.
    expect((await run(['take', 'Whole'])).text).toBe('take Whole: done.');
    await expect.poll(async () => (await run([])).text, { timeout: 15_000 }).toMatch(/OPENER \[.*\], server item, on\n/);
    expect((await run(['take', 'OPENER'])).text).toContain('already on');
    expect((await run(['next', 'Strap'])).code).toBe(0);
    expect((await run(['out', 'OPENER'])).code).toBe(0);
    await expect.poll(async () => (await run([])).text, { timeout: 15_000 }).toMatch(/OPENER \[.*\], server item\n/);
    expect((await run(['take', 'OPENER'])).code).toBe(0);
    expect((await run(['all-out'])).text).toBe('all-out: done.');
    await expect.poll(async () => (await run([])).text, { timeout: 15_000 }).not.toMatch(/server item, on\n/);

    // End practice ends the pass, and the ordinary page in the same tab does not go on with it.
    await page.getByTestId('practice-end').click();
    await expect(page.getByTestId('practice-band')).toHaveCount(0);
    await expect(page.getByTestId('production-page')).toBeVisible();
    await settleSync(page);
    expect(await page.evaluate(async (id) => JSON.stringify((await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)), showId)).not.toContain('Given');
    expect((await run(['take', 'Smoke'])).text).toContain('pressed Stop');
    await expect(bar).toHaveCount(0);
    expect(devices).toBe(0);

    // A practice that is only gone, its pass still open: the ordinary page says so, and answers nothing.
    await page.goto(`/app?practice#/production/${showId}`);
    const again = run(['ask', `Rehearsal ${tag}`]);
    await expect(bar).toHaveAttribute('data-at', 'asked', { timeout: 40_000 });
    await page.getByTestId('agent-allow').click();
    expect((await again).code).toBe(0);
    await page.goto('/privacy');
    await page.goto(`/app#/production/${showId}`);
    await expect(bar).toContainText('in another window', { timeout: 40_000 });
    await expect.poll(async () => (await run(['take', 'Ben'])).text, { timeout: 60_000 }).toContain('No open production page answers');
    await expect(bar).toContainText('in another window');
    await page.getByTestId('agent-stop').click();
    await expect.poll(async () => (await run([])).text).toContain('pressed Stop');
    await admin.from('agent_passes').delete().eq('production_id', showId);
  } finally {
    await admin.from('agent_keys').delete().like('name', `% ${tag}`);
    await deleteAccountByEmail(admin, stranger).catch(() => undefined);
    await clearPublishedShows(page).catch(() => undefined);
    await wipeMyGraphics(page).catch(() => undefined);
    await rm(work, { recursive: true, force: true });
  }
});
