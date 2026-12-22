// covers: supabase/migrations/0129_publish_parts_full_stamp.sql
//
// ISSUE #2557, against a real database. An unpublish deletes the published row, and the next
// publish (a teammate's) inserts it again with the stamp's number restarting at 1. A page that
// still holds its own stamp from before the unpublish names that same number. Its publish in parts
// must not land on the teammate's new publication: a stamp is its number and its time.
//
// The test talks to the database directly, with no page, as control-link-guard.spec.ts does: what
// is under test is control_publish_parts, called with the arguments a page sends
// (src/control/publishParts.ts). The production is made on a throwaway account, deleted afterwards.

import { test, expect } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { mintAccount, haveServiceKey, serviceRoleKey, ownBackendUrl, SUPABASE_URL } from './_helpers';

const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY ?? '';
const EMAIL = 'e2e-publish-stamp@example.test';
const PASSWORD = 'e2e-publish-stamp-pw-1';
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

test.describe('publish stamp identity (configured)', () => {
  test.skip(!SUPABASE_URL || !haveServiceKey || !ANON_KEY, 'needs VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY');

  let admin: SupabaseClient;
  let userId = '';

  test.beforeAll(async () => {
    admin = createClient(SUPABASE_URL, serviceRoleKey(), noSession);
    userId = await mintAccount(admin, EMAIL, PASSWORD);
  });

  test.afterAll(async () => {
    if (admin && userId) await admin.auth.admin.deleteUser(userId);
  });

  test('a publish over a stale stamp of the same number after an unpublish and a republish is refused', async () => {
    // The page's client: signed in, with the mark the app's REST requests carry (0115).
    const page = createClient(ownBackendUrl(), ANON_KEY, { ...noSession, global: { headers: { 'x-noacg-production-copies': '1' } } });
    const { error: signInError } = await page.auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
    expect(signInError, 'the account signs in').toBeNull();

    const id = crypto.randomUUID();
    const stampAt = (hour: number) => `2026-12-06T${String(hour).padStart(2, '0')}:00:00.000Z`;
    const output = (hour: number) => ({ v: 1, cues: [], graphics: [], ver: { n: 1, h: 'h1', at: stampAt(hour), g: {} } });
    const stored = async () => (await admin.from('control_shows').select('published_ver').eq('id', id).single()).data?.published_ver as { n: number; at: string };
    const whole = { whole: { v: 1, cues: [], graphics: [] }, units: { f: 1, m: {} } };
    const panel = { whole: [], units: { f: 1, m: {} } };
    const publish = (named: { n: number; at?: string | null }, ver: { n: number; at: string }) =>
      page.rpc('control_publish_parts', {
        p_id: id,
        p_named_n: named.n,
        ...(named.at === undefined ? {} : { p_named_at: named.at }),
        p_ver: { ...ver, h: 'h2' },
        p_head: whole,
        p_panel: panel,
        p_parts: [],
        p_columns: { title: 'E2E publish stamp' },
      });

    // This page publishes (n = 1 at 10:00) and keeps that stamp as its own.
    const first = await admin.from('control_shows').insert({ id, owner_id: userId, title: 'E2E publish stamp', output: output(10) });
    expect(first.error, 'the production is published').toBeNull();
    // Unpublished, then a teammate publishes again: n = 1 once more, at 11:00.
    expect((await page.from('control_shows').delete().eq('id', id)).error, 'the production is unpublished').toBeNull();
    const again = await admin.from('control_shows').insert({ id, owner_id: userId, title: 'E2E publish stamp', output: output(11) });
    expect(again.error, 'the teammate publishes again').toBeNull();

    // The page's publish in parts over its own stale stamp: refused as moved, nothing written.
    const stale = await publish({ n: 1, at: stampAt(10) }, { n: 2, at: stampAt(12) });
    expect(stale.error).toBeNull();
    expect(stale.data).toMatchObject({ moved: true });
    expect(await stored()).toMatchObject({ n: 1, at: stampAt(11) });

    // Over the stamp that is stored, it lands.
    const current = await publish({ n: 1, at: stampAt(11) }, { n: 2, at: stampAt(12) });
    expect(current.error).toBeNull();
    expect(current.data).toMatchObject({ landed: true });
    expect(await stored()).toMatchObject({ n: 2, at: stampAt(12) });

    // A page built before the time was named calls the seven-argument function: the number only,
    // as before.
    const older = await publish({ n: 2 }, { n: 3, at: stampAt(13) });
    expect(older.error).toBeNull();
    expect(older.data).toMatchObject({ landed: true });
    expect(await stored()).toMatchObject({ n: 3, at: stampAt(13) });
  });
});
