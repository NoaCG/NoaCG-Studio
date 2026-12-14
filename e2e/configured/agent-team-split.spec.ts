// AN AGENT ADDS TO A TEAM PRODUCTION WHOSE DESIGNS ARE KEPT APART (#3545, migration 0147).
//
// `noacg save --production <team production>` reaches `agent_deliver_into_team_production` as the
// service role. On a split record (0126) it stores each new design under its content name, names it
// in the pool entry with `designRef`, and writes through the split save; that save needs the
// `team_designs` switch on. The migration's own self-check never writes the switch, so on a stack
// where it is off it proves only the refusal; this walk turns it on, on the local stack only, and
// proves the add itself against the real functions: the entry, the stored design, the token, the
// author, the receipt, and a stale token refused with nothing left.
//
// covers: supabase/migrations/0147_agent_add_to_split_team_production.sql, supabase/migrations/0146_agent_add_to_team_production.sql
// covers: supabase/migrations/0126_team_designs.sql

import { test, expect } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { E2E_EMAIL, deleteAccountByEmail, mintAccount, SERVICE_ROLE_KEY, SUPABASE_URL } from './_helpers';
import { isLocalStack, setSwitch } from './_five';

const email = () => `e2e-agent-split${E2E_EMAIL.slice(E2E_EMAIL.indexOf('@'))}`;

test.describe('agent add to a split team production (configured)', () => {
  test.skip(!E2E_EMAIL || !SERVICE_ROLE_KEY || !isLocalStack(), 'writes the team_designs switch and mints an account: local stack and its service key only');

  let admin: SupabaseClient;
  test.beforeAll(() => {
    admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  });
  test.afterAll(async () => {
    await setSwitch('team_designs', false).catch(() => undefined);
    if (admin) await deleteAccountByEmail(admin, email()).catch(() => undefined);
  });

  test('a split record takes the add: the design stored apart and named, through its compare-and-swap; a stale token leaves nothing', async () => {
    const user = await mintAccount(admin, email(), `pw-${randomUUID()}`);
    const team = randomUUID();
    const production = randomUUID();
    const must = <T>(r: { data: T; error: { message: string } | null }): T => {
      if (r.error) throw new Error(r.error.message);
      return r.data;
    };
    must(await admin.from('teams').insert({ id: team, name: 'Split walk', owner_id: user }));
    must(await admin.from('team_members').upsert({ team_id: team, user_id: user, display_name: 'walk', role: 'owner' }, { onConflict: 'team_id,user_id', ignoreDuplicates: true }));
    const whole = {
      id: production, name: 'Split walk', version: 2, updatedAt: '2026-12-01T10:00:00.000Z',
      graphics: [{ id: 'pool-1', name: 'Strap', layer: 20, template: { html: '<p>strap</p>' } }],
      cues: [{ id: 'cue-1', sourceId: 'pool-1', label: 'Strap', values: {} }],
    };
    must(await admin.from('team_productions').insert({ id: production, team_id: team, doc: whole }));
    // Split it, as a page built for 0126 does: the design stored apart, the entry naming it.
    must(await admin.from('team_production_designs').insert({ production_id: production, name: 'walk-strap', body: { html: '<p>strap</p>' }, bytes: 20 }));
    const splitGraphics = [{ id: 'pool-1', name: 'Strap', layer: 20, designRef: 'walk-strap' }];
    const split = must(await admin.from('team_productions').update({ doc: { ...whole, graphics: splitGraphics } }).eq('id', production).select('updated_at, doc_form').single()) as { updated_at: string; doc_form: number | null };
    expect(split.doc_form).toBe(1);
    await setSwitch('team_designs', true);

    const template = { name: 'Score', type: 'lower-third', html: '<p>score</p>', css: '', js: '' };
    const deliver = (operation: string, graphic: string, expected: string) => admin.rpc('agent_deliver_into_team_production', {
      p_user_id: user, p_key_id: null, p_operation_id: operation, p_payload_hash: 'a'.repeat(64),
      p_graphics: [{ id: graphic, name: 'Score', body: { id: graphic } }],
      p_production: {
        id: production, expected, updatedAt: '2026-12-01T10:00:00.001Z',
        graphics: [{ id: 'pool-2', name: 'Score', layer: 21, graphicId: graphic, template }],
        cues: [{ id: 'cue-2', sourceId: 'pool-2', label: 'Score', values: {} }],
      },
    });

    // A stale token: refused, and nothing of it stays.
    const staleOp = randomUUID();
    const stale = await deliver(staleOp, randomUUID(), '2026-12-01T09:00:00.000Z');
    expect(stale.error?.code).toBe('NC409');
    expect(must(await admin.from('agent_operations').select('operation_id').eq('operation_id', staleOp))).toEqual([]);
    expect(must(await admin.from('team_production_designs').select('name').eq('production_id', production))).toEqual([{ name: 'walk-strap' }]);

    const graphic = randomUUID();
    const added = await deliver(randomUUID(), graphic, split.updated_at);
    expect(added.error).toBeNull();
    expect(added.data).toMatchObject({ outcome: 'created', ids: [graphic], production, added: true });

    const row = must(await admin.from('team_productions').select('doc, doc_form, updated_at, updated_by').eq('id', production).single()) as {
      doc: { graphics: Array<Record<string, unknown>>; cues: Array<{ id: string }>; updatedAt: string }; doc_form: number | null; updated_at: string; updated_by: string;
    };
    expect(row.doc_form).toBe(1);
    expect(row.updated_by).toBe(user);
    expect(Date.parse(row.updated_at)).toBeGreaterThan(Date.parse(split.updated_at));
    expect(row.doc.graphics[0]).toEqual(splitGraphics[0]);
    const entry = row.doc.graphics[1];
    expect(entry).toMatchObject({ id: 'pool-2', name: 'Score', layer: 21, graphicId: graphic });
    expect('template' in entry).toBe(false);
    expect(typeof entry.designRef).toBe('string');
    expect(row.doc.cues.map((c) => c.id)).toEqual(['cue-1', 'cue-2']);
    const design = must(await admin.from('team_production_designs').select('body').eq('production_id', production).eq('name', entry.designRef as string).single()) as { body: unknown };
    expect(design.body).toEqual(template);
  });
});
