// covers: supabase/migrations/0182_agent_passes.sql, supabase/migrations/0201_agent_passes_on_air.sql, supabase/migrations/0204_agent_ask_named.sql
//
// THE PASS AN AGENT KEY NEEDS (docs/work-specs/agent-operation/spec.md AC-1, AC-4 to AC-6), asked of the
// database itself: who may allow one, that a press is handed out once and never late or after the end,
// that a published production is refused at each point, and what the record keeps.
//
// Configured only: every rule here is a function's. The page and the command are not in it.

import { test, expect } from '@playwright/test';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { deleteAccountByEmail, haveCreds, haveServiceKey, mintAccount, ownBackendUrl, serviceRoleKey, SUPABASE_URL } from './_helpers';

test.skip(!haveCreds || !haveServiceKey, 'needs the local stack and the service key');

test('only the holder lets an agent in, a press is handed out once, and a published production is refused', async () => {
  test.setTimeout(120_000);
  const admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
  const tag = randomBytes(3).toString('hex');
  const password = randomUUID();
  const emails = { holder: `pass-holder-${tag}@example.test`, stranger: `pass-stranger-${tag}@example.test` };
  const account = async (email: string) => {
    const id = await mintAccount(admin, email, password);
    const as = createClient(ownBackendUrl(), process.env.VITE_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    expect((await as.auth.signInWithPassword({ email, password })).error).toBeNull();
    const keyId = randomUUID();
    const { error } = await admin.from('agent_keys').insert({ id: keyId, user_id: id, name: `Agent ${email}`, key_hash: createHash('sha256').update(keyId).digest('hex'), prefix: 'noacg_ak_e2e…', scopes: ['productions:read'] });
    expect(error).toBeNull();
    const call = async (fn: string, args: Record<string, unknown>) => {
      const { data, error: failed } = await as.rpc(fn, args);
      expect(failed, fn).toBeNull();
      return data as unknown;
    };
    return { id, as, keyId, call };
  };
  const show = randomUUID();
  const server = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await admin.rpc(fn, args);
    expect(error, fn).toBeNull();
    return data as Record<string, unknown>;
  };
  try {
    const holder = await account(emails.holder);
    const stranger = await account(emails.stranger);
    expect((await admin.from('documents').insert({ id: show, user_id: holder.id, kind: 'show', name: 'Rehearsal', body: { id: show, name: 'Rehearsal' } })).error).toBeNull();

    const ask = () => server('agent_pass_ask', { p_user: holder.id, p_key: holder.keyId, p_production: show });
    const press = (verb = 'take', key = holder.keyId) => server('agent_pass_press', { p_key: key, p_production: show, p_verb: verb, p_target: 'cue', p_press: { value: 'Anna' } });
    const page = 'b'.repeat(16);
    const allow = (pass: string) => holder.call('agent_pass_allow', { p_pass: pass, p_page: page });
    const beat = (pass: string, had = 0, result: unknown = null, from = page) => holder.call('agent_pass_beat', { p_pass: pass, p_page: from, p_had: had, p_state: null, p_result: result });
    const open = async () => (await admin.from('agent_passes').select('id').eq('production_id', show).is('ended_at', null).single()).data!.id as string;
    const reason = async (id: string) => (await admin.from('agent_passes').select('end_reason').eq('id', id).single()).data!.end_reason as string | null;
    const publish = async () => expect((await admin.from('control_shows').insert({ id: show, owner_id: holder.id, slug: randomUUID().replace(/-/g, ''), title: 'x', panel: {} })).error).toBeNull();
    const unpublish = () => admin.from('control_shows').delete().eq('id', show);

    // AC-1: nobody but a person who holds the production lets an agent in.
    expect(await press()).toEqual({ refused: 'no-pass' });
    expect(await server('agent_pass_ask', { p_user: stranger.id, p_key: stranger.keyId, p_production: show })).toEqual({ refused: 'access' });
    expect(await ask()).toEqual({ status: 'asked' });
    expect(await press()).toEqual({ refused: 'asked' });
    const first = await open();
    expect(await stranger.call('agent_pass_look', { p_production: show })).toBeNull();
    expect(await stranger.call('agent_pass_allow', { p_pass: first, p_page: page })).toEqual({ refused: 'gone' });
    expect(await stranger.call('agent_pass_record', { p_production: show })).toEqual([]);
    for (const [fn, args] of [['agent_pass_ask', { p_user: holder.id, p_key: holder.keyId, p_production: show }], ['agent_pass_stop', { p_key: holder.keyId, p_production: show }]] as const) {
      expect((await holder.as.rpc(fn, args)).error?.code, `${fn} is the server's`).toBe('42501');
    }
    expect((await holder.as.from('agent_passes').select('id')).error?.code, 'the table is nobody\'s to read').toBe('42501');
    expect(await holder.call('agent_pass_look', { p_production: show })).toMatchObject({ id: first, mine: true, allowed: false });
    expect(await allow(first)).toEqual({ allowed: true });
    expect(await press('take', stranger.keyId), 'another key').toEqual({ refused: 'no-pass' });

    // AC-5: one press at a time, handed out once, to the page that has the pass, and never late.
    expect(await press()).toEqual({ n: 1 });
    expect(await press()).toEqual({ refused: 'busy' });
    expect(await beat(first, 0, null, 'c'.repeat(16))).toEqual({ elsewhere: true });
    expect(await beat(first)).toEqual({ press: { n: 1, verb: 'take', target: 'cue', value: 'Anna' } });
    expect(await beat(first, 1)).toEqual({});
    await beat(first, 1, { n: 1, outcome: 'ran', label: 'Anna' });
    expect(await press()).toEqual({ n: 2 });
    await admin.from('agent_presses').update({ sent_at: new Date(Date.now() - 11_000).toISOString() }).eq('pass_id', first).eq('n', 2);
    expect(await beat(first, 1)).toEqual({});

    // Stop with a press running: nothing it carried is kept, and what came of it is still heard.
    expect(await press()).toEqual({ n: 3 });
    expect(await beat(first, 1)).toMatchObject({ press: { n: 3 } });
    expect(await holder.call('agent_pass_end', { p_pass: first, p_reason: 'stopped' })).toEqual({ ended: true });
    expect((await admin.from('agent_presses').select('n').eq('pass_id', first).not('press', 'is', null)).data).toEqual([]);
    expect(await beat(first, 3, { n: 3, outcome: 'ran', label: 'Anna' })).toEqual({ ended: 'stopped' });
    expect(await press()).toEqual({ refused: 'no-pass' });

    // AC-6: the record, and what lies before its first page.
    const record = (args: Record<string, unknown> = {}) => holder.call('agent_pass_record', { p_production: show, ...args }) as Promise<Array<{ id: string; allowedBy: string; reason: string; presses: Array<{ n: number; outcome: string }> }>>;
    expect(await record()).toMatchObject([{ id: first, allowedBy: 'you', reason: 'stopped', presses: [{ n: 3, outcome: 'ran' }, { n: 2, outcome: 'refused' }, { n: 1, outcome: 'ran' }] }]);
    expect(await record({ p_after: first, p_press: 3 })).toMatchObject([{ id: first, presses: [{ n: 2 }, { n: 1 }] }]);
    expect(await record({ p_after: first })).toEqual([]);

    // AC-4: published, it is refused at the ask, at Allow, at the press and at the hand-over.
    await publish();
    expect(await ask()).toEqual({ refused: 'published' });
    await unpublish();
    const passes: string[] = [];
    const asked = async () => {
      expect(await ask()).toEqual({ status: 'asked' });
      passes.push(await open());
      return passes[passes.length - 1];
    };
    const atAllow = await asked();
    expect((await record({ p_after: atAllow })).map((p) => p.id), 'the asks before that one').toEqual([first]);
    await publish();
    expect(await allow(atAllow)).toEqual({ refused: 'gone' });
    await unpublish();
    const atPress = await asked();
    await allow(atPress);
    await publish();
    expect(await press()).toEqual({ refused: 'no-pass' });
    await unpublish();
    const atHandOver = await asked();
    await allow(atHandOver);
    expect(await press()).toEqual({ n: 1 });
    await publish();
    expect(await beat(atHandOver)).toEqual({ ended: 'published' });
    await unpublish();
    for (const pass of passes) expect(await reason(pass)).toBe('published');

    // AC-8, on air (0201): asked for, seen, allowed and pressed only by the functions for air.
    const ago = () => admin.from('agent_passes').update({ asked_at: new Date(Date.now() - 3_600_000).toISOString() }).eq('production_id', show);
    const airAsk = () => server('agent_air_ask', { p_user: holder.id, p_key: holder.keyId, p_production: show });
    const airPress = () => server('agent_air_press', { p_key: holder.keyId, p_production: show, p_verb: 'take', p_target: 'cue', p_press: { value: 'Anna' } });
    const standing = () => server('agent_pass_read', { p_key: holder.keyId, p_production: show, p_n: null });
    await ago();
    expect(await airAsk(), 'not published').toEqual({ refused: 'unpublished' });
    const rehearsing = await asked();
    expect(await holder.call('agent_air_look', { p_production: show }), 'a rehearsal is not for air').toBeNull();
    expect(await holder.call('agent_air_allow', { p_pass: rehearsing, p_page: page })).toEqual({ refused: 'gone' });
    await allow(rehearsing);
    expect(await airPress()).toEqual({ refused: 'unpublished' });
    await publish();
    expect(await airAsk()).toEqual({ status: 'asked' });
    expect(await reason(rehearsing), 'no yes to a rehearsal becomes one on air').toBe('published');
    const onAir = await open();
    expect(await ask()).toEqual({ refused: 'published' });
    expect(await holder.call('agent_pass_look', { p_production: show })).toBeNull();
    expect(await allow(onAir)).toEqual({ refused: 'gone' });
    expect(await stranger.call('agent_air_look', { p_production: show })).toBeNull();
    expect(await stranger.call('agent_air_allow', { p_pass: onAir, p_page: page })).toEqual({ refused: 'gone' });
    expect(await holder.call('agent_air_look', { p_production: show })).toMatchObject({ id: onAir, allowed: false });
    expect(await holder.call('agent_air_allow', { p_pass: onAir, p_page: page })).toEqual({ allowed: true });
    expect(await standing()).toMatchObject({ status: 'allowed', air: true });
    expect(await press()).toEqual({ refused: 'published' });
    expect(await airPress()).toEqual({ n: 1 });
    // R22: on air no other page carries on, however long the first is gone.
    await admin.from('agent_passes').update({ page_seen_at: new Date(Date.now() - 60_000).toISOString() }).eq('id', onAir);
    expect(await beat(onAir, 0, null, 'c'.repeat(16))).toEqual({ elsewhere: true });
    expect(await beat(onAir)).toMatchObject({ press: { n: 1 } });
    expect(await record()).toMatchObject([{ id: onAir, air: true }, { id: rehearsing, air: false }, {}, {}, {}, {}]);
    // Unpublished and published again before anybody looked: another publication, so the yes is over.
    await unpublish();
    await publish();
    expect(await airPress()).toEqual({ refused: 'no-pass' });
    expect(await reason(onAir)).toBe('unpublished');
    await unpublish();

    // R25: an ask that says which agent made it shows that before the sign-in, once, and gains nothing by it.
    await ago();
    const signIn = `Agent ${emails.holder}`;
    const named = (agent: string, air = false, who = holder) => server('agent_ask_named', { p_user: who.id, p_key: who.keyId, p_production: show, p_air: air, p_agent: agent });
    const shown = async (fn = 'agent_pass_look') => ((await holder.call(fn, { p_production: show })) as { agent: string } | null)?.agent;
    expect((await holder.as.rpc('agent_ask_named', { p_user: holder.id, p_key: holder.keyId, p_production: show, p_air: false, p_agent: 'Codex' })).error?.code).toBe('42501');
    expect(await named('Codex', false, stranger)).toEqual({ refused: 'access' });
    expect(await named('Codex', true)).toEqual({ refused: 'unpublished' });
    expect(await named('Codex')).toEqual({ status: 'asked' });
    expect(await shown()).toBe(`Codex (signed in as ${signIn})`);
    expect(await named('Claude'), 'asked again while it waits').toEqual({ status: 'asked' });
    expect(await ask()).toEqual({ status: 'asked' });
    expect(await shown()).toBe(`Codex (signed in as ${signIn})`);
    const byName = await open();
    expect(await press()).toEqual({ refused: 'asked' });
    await allow(byName);
    // Two agents with one sign-in share the pass. The name is who asked, as the person read it at Allow.
    expect(await named('Claude')).toEqual({ status: 'allowed' });
    expect(await shown()).toBe(`Codex (signed in as ${signIn})`);
    expect(await press()).toEqual({ n: 1 });
    await publish();
    expect(await named('Claude')).toEqual({ refused: 'published' });
    expect(await named('Claude', true)).toEqual({ status: 'asked' });
    expect(await shown('agent_air_look')).toBe(`Claude (signed in as ${signIn})`);
    expect(await holder.call('agent_pass_record', { p_production: show })).toMatchObject([{ agent: `Claude (signed in as ${signIn})` }, { agent: `Codex (signed in as ${signIn})`, reason: 'published' }, ...Array(6).fill({ agent: signIn })]);
    await unpublish();

    // A revoked key ends its pass in the same step.
    await admin.from('agent_passes').update({ asked_at: new Date(Date.now() - 3_600_000).toISOString() }).eq('production_id', show);
    const last = await asked();
    await allow(last);
    await admin.from('agent_keys').update({ revoked_at: new Date().toISOString() }).eq('id', holder.keyId);
    expect(await reason(last)).toBe('key');
    expect(await beat(last)).toEqual({ ended: 'key' });
  } finally {
    await admin.from('control_shows').delete().eq('id', show);
    await admin.from('agent_passes').delete().eq('production_id', show);
    for (const email of Object.values(emails)) await deleteAccountByEmail(admin, email).catch(() => undefined);
  }
});
