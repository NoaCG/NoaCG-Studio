// covers: supabase/migrations/0182_agent_passes.sql, api/_lib/me/operate.ts, cli/src/commands/operate.ts
// covers: src/backend/agentPass.ts, src/control/{agentOperate,agentSession}.ts, src/components/home/AgentBar.tsx
//
// AN AGENT PLAYS A REHEARSAL (docs/work-specs/agent-operation/spec.md AC-1 to AC-6): the built `noacg`
// against the real page, route and database. Nobody but the person on the page lets it in; its presses
// move that page's PROGRAM and it hears what came of each; Stop holds, for a press on its way too; and a
// production that is published is refused at every point, whatever an agent was allowed before.
//
// Configured only: the pass, the key and the publish are the database's.

import { test, expect, type Page } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { addCatalogGraphic, bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { clearPublishedShows, deleteAccountByEmail, dismissWizard, E2E_EMAIL, haveCreds, haveServiceKey, mintAccount, serviceRoleKey, settleSync, signIn, SUPABASE_URL, wipeMyGraphics } from './_helpers';

test.skip(!haveCreds || !haveServiceKey, 'needs the test account and the service key');

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CLI = path.join(ROOT, 'cli', 'dist', 'index.js');

test('an agent is allowed on the page, plays a rehearsal, is stopped, and never reaches a published production', async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  const origin = baseURL!.replace(/\/+$/, '');
  const built = spawnSync(process.execPath, [createRequire(import.meta.url).resolve('typescript/bin/tsc'), '-p', path.join(ROOT, 'cli', 'tsconfig.json')], { cwd: ROOT, encoding: 'utf8' });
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
    /** A call the page's own session makes. */
    const asPage = (on: Page, fn: string, args: Record<string, unknown>) =>
      on.evaluate(async ([name, given]) => {
        const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
        const { data, error } = await (await getSupabase())!.rpc(name as string, given as Record<string, unknown>);
        return { data: data as unknown, error: error?.code ?? null };
      }, [fn, args] as const);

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
    const theirs = createClient(SUPABASE_URL, process.env.VITE_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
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
    expect((await run(['out', 'Anna'])).text).toContain('may not operate');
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

    // ── AC-4: a published production is refused at each point, and ends a pass that was allowed ──
    const publish = async () => {
      const { error } = await admin.from('control_shows').insert({ id: showId, owner_id: user, slug: randomUUID().replace(/-/g, ''), title: 'x', panel: {} });
      expect(error).toBeNull();
    };
    const unpublish = () => admin.from('control_shows').delete().eq('id', showId);
    const openPass = async () => {
      expect(await route({ do: 'ask', production: showId })).toMatchObject({ status: 'asked' });
      return (await admin.from('agent_passes').select('id').eq('production_id', showId).is('ended_at', null).single()).data!.id as string;
    };
    const reason = async (id: string) => (await admin.from('agent_passes').select('end_reason').eq('id', id).single()).data!.end_reason as string | null;
    // The page is elsewhere, so only the database answers here.
    await page.goto('/app#/home');
    const me = 'b'.repeat(16);
    await publish();
    expect(await route({ do: 'ask', production: showId })).toMatchObject({ refused: 'published' });
    await unpublish();
    const atAllow = await openPass();
    await publish();
    expect((await asPage(page, 'agent_pass_allow', { p_pass: atAllow, p_page: me })).data).toEqual({ refused: 'gone' });
    expect(await reason(atAllow)).toBe('published');
    await unpublish();
    const atPress = await openPass();
    expect((await asPage(page, 'agent_pass_allow', { p_pass: atPress, p_page: me })).data).toEqual({ allowed: true });
    await publish();
    expect(await route({ do: 'press', production: showId, verb: 'all-out' })).toMatchObject({ refused: 'no-pass' });
    expect(await reason(atPress)).toBe('published');
    await unpublish();
    const atHandOver = await openPass();
    await asPage(page, 'agent_pass_allow', { p_pass: atHandOver, p_page: me });
    const beat = async (had: number, result: unknown = null) =>
      (await asPage(page, 'agent_pass_beat', { p_pass: atHandOver, p_page: me, p_had: had, p_state: null, p_result: result })).data;
    // AC-5: one press at a time, each handed out once, and only to the page that has the pass.
    expect(await route({ do: 'press', production: showId, verb: 'all-out' })).toEqual({ n: 1 });
    expect(await route({ do: 'press', production: showId, verb: 'all-out' })).toMatchObject({ refused: 'busy' });
    expect((await asPage(page, 'agent_pass_beat', { p_pass: atHandOver, p_page: 'c'.repeat(16), p_had: 0, p_state: null, p_result: null })).data).toEqual({ elsewhere: true });
    expect(await beat(0)).toEqual({ press: { n: 1, verb: 'all-out', target: '' } });
    expect(await beat(1)).toEqual({});
    await beat(1, { n: 1, outcome: 'ran', label: '' });
    expect(await route({ do: 'press', production: showId, verb: 'all-out' })).toEqual({ n: 2 });
    // One sent too long ago never runs.
    await admin.from('agent_presses').update({ sent_at: new Date(Date.now() - 11_000).toISOString() }).eq('pass_id', atHandOver).eq('n', 2);
    expect(await beat(1)).toEqual({});
    expect(await route({ do: 'press', production: showId, verb: 'all-out' })).toEqual({ n: 3 });
    await publish();
    expect(await beat(1)).toEqual({ ended: 'published' });
    await unpublish();

    // A revoked key ends its pass at once.
    const last = await openPass();
    await asPage(page, 'agent_pass_allow', { p_pass: last, p_page: me });
    await admin.from('agent_keys').update({ revoked_at: new Date().toISOString() }).eq('name', agent);
    expect((await asPage(page, 'agent_pass_beat', { p_pass: last, p_page: me, p_had: 0, p_state: null, p_result: null })).data).toEqual({ ended: 'key' });
    await admin.from('agent_passes').delete().eq('production_id', showId);
  } finally {
    await admin.from('agent_keys').delete().like('name', `% ${tag}`);
    await deleteAccountByEmail(admin, stranger).catch(() => undefined);
    await clearPublishedShows(page).catch(() => undefined);
    await wipeMyGraphics(page).catch(() => undefined);
    await rm(work, { recursive: true, force: true });
  }
});
