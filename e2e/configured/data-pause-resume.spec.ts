// covers: supabase/migrations/0100_data_api_pause.sql
//
// ANOTHER SYSTEM'S PAUSE KEEPS WHAT IT DID NOT TOUCH (issue #1606; data-sources C5, AC-7). Pause
// takes the tree on air as the API's starting point, so a path patched while paused is merged into
// it and Resume puts back every path the pause never touched. Two paths go on air through the data
// key, Pause, one of them is patched, Resume: the untouched path is still on air with its value,
// and Resume sends only the patched one.
//
// The database functions are the ones /api/data calls (control_data_patch with the key, and the
// page's control_data_pause_by_slug), run against the configured stack's Postgres.

import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { deleteAccountByEmail, haveCreds, mintAccount, haveServiceKey, serviceRoleKey, SUPABASE_URL } from './_helpers';

test.skip(!haveCreds || !haveServiceKey, 'E2E_EMAIL / E2E_PASSWORD / SUPABASE_SERVICE_ROLE_KEY unset - configured-mode spec');

const admin = () => createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
const EMAIL = `e2e-data-pause-${Date.now()}@noacg-e2e.example`;
const id = crypto.randomUUID();

test.afterAll(async () => {
  await admin().from('control_shows').delete().eq('id', id);
  await deleteAccountByEmail(admin(), EMAIL);
});

test('Pause, a patch to one path, Resume: the untouched path is still on air with its value', async () => {
  const db = admin();
  const owner = await mintAccount(db, EMAIL, `pw-${crypto.randomUUID()}`);
  const made = await db
    .from('control_shows')
    .insert({ id, owner_id: owner, title: 'E2E data pause', bindings: { Bug: { f0: 'api.bug.score', f1: 'api.bug.clock' } } })
    .select('slug, data_key')
    .single();
  expect(made.error, 'the production is published').toBeNull();
  const { slug, data_key: key } = made.data as { slug: string; data_key: string };

  const call = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await db.rpc(fn, args);
    expect(error, `${fn} answered ${JSON.stringify(error)}`).toBeNull();
    return data;
  };
  const onAir = async () => (await db.from('control_shows').select('data').eq('id', id).single()).data?.data;

  await call('control_data_patch', { p_key: key, p_patch: { api: { bug: { score: 1, clock: '12:00' } } } });
  expect(await onAir()).toEqual({ api: { bug: { score: 1, clock: '12:00' } } });

  await call('control_data_pause_by_slug', { p_slug: slug, p_paused: true });
  expect(await call('control_data_patch', { p_key: key, p_patch: { api: { bug: { score: 2 } } } })).toMatchObject({ paused: true, writes: [] });
  expect(await onAir(), 'operators still read the tree on air while paused').toEqual({ api: { bug: { score: 1, clock: '12:00' } } });

  const resumed = await call('control_data_pause_by_slug', { p_slug: slug, p_paused: false });
  expect(await onAir(), 'the untouched clock is still on air with its value').toEqual({ api: { bug: { score: 2, clock: '12:00' } } });
  expect(resumed.paused).toBe(false);
  expect(resumed.writes, 'Resume sends one graphic').toHaveLength(1);
  expect(resumed.writes[0].graphic).toBe('Bug');
  expect(resumed.writes[0].applied, 'Resume sends only the patched field, never the untouched clock again').toEqual({ f0: '2' });
});
