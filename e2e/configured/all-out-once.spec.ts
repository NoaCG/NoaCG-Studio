// covers: supabase/migrations/0130_all_out_once.sql, supabase/migrations/0131_all_out_once_resolve.sql
//
// ISSUE #2656, against a real database. A page sends an All out again until it lands, so a copy of
// one can arrive long after the original landed: after the head's `recent` list (64 keys) forgot it,
// and after another screen took one of its graphics again. That copy must be answered as a
// duplicate and write nothing; applied, it took the other screen's newer Take off air.
//
// The tests talk to the database directly, with no page, as publish-stamp.spec.ts does: what is
// under test is control_send_seq, called with the arguments a page sends (src/control/seqSend.ts
// `senderBody`, src/control/cueItems.ts `clearAllCueBatches`). The production is made on a
// throwaway account, deleted afterwards.

import { test, expect } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { mintAccount, haveServiceKey, serviceRoleKey, ownBackendUrl, SUPABASE_URL } from './_helpers';

const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY ?? '';
const EMAIL = 'e2e-all-out-once@example.test';
const PASSWORD = 'e2e-all-out-once-pw-1';
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

type Head = Record<string, { rev?: number; on?: boolean; by?: string; press?: number }>;
type Answer = {
  ok: boolean;
  duplicate?: boolean;
  refused?: string;
  why?: string;
  epoch: string;
  all_out_once?: boolean;
  seq_to?: number;
  head?: { graphics?: Head };
};
type Sender = { id: string; press: number; epoch?: string; base: Record<string, number>; all_out?: true; held?: true };

const play = (graphic: string) => [{ graphic, msg: { t: 'play', oid: crypto.randomUUID() } }];
/** All out's batch for one graphic, as clearAllCueBatches makes it. */
const allOutOf = (graphic: string) => [
  { graphic, msg: { t: 'stop', sound: false, oid: crypto.randomUUID() } },
  { graphic, msg: { t: 'cue', cue: null } },
];

test.describe('All out applied once (configured)', () => {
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

  /** A published production with graphic G, and a page's door to it: the slug and the anon key. */
  async function production(title: string) {
    const id = crypto.randomUUID();
    const output = { v: 1, graphics: [{ key: 'G' }], cues: [] };
    const made = await admin.from('control_shows').insert({ id, owner_id: userId, title, output }).select('slug').single();
    expect(made.error, 'the production is published').toBeNull();
    const slug = made.data!.slug as string;
    const operator = createClient(ownBackendUrl(), ANON_KEY, noSession);
    const send = async (items: unknown[], sender: Sender): Promise<Answer> => {
      const { data, error } = await operator.rpc('control_send_seq', { p_slug: slug, p_items: items, p_sender: sender });
      expect(error, `control_send_seq answered ${JSON.stringify(error)}`).toBeNull();
      return data as Answer;
    };
    const head = async () => ((await admin.from('control_heads').select('graphics').eq('show_id', id).single()).data?.graphics ?? {}) as Head;
    const rowsOf = async (graphic: string, after: number) =>
      ((await admin.from('control_events').select('seq, msg').eq('show_id', id).eq('graphic', graphic).gt('seq', after)).data ?? []) as { seq: number }[];
    const resolve = async () => {
      const { data, error } = await operator.rpc('control_show_resolve', { p_slug: slug });
      expect(error, `control_show_resolve answered ${JSON.stringify(error)}`).toBeNull();
      return data as { all_out_once?: boolean } | null;
    };
    const remove = () => admin.from('control_shows').delete().eq('id', id);
    return { id, output, send, head, rowsOf, resolve, remove };
  }

  test('a late copy of a landed All out never takes another screen\'s later Take off air, after `recent` forgot it', async () => {
    test.setTimeout(120_000);
    const p = await production('E2E All out once');
    const S = crypto.randomUUID();
    const OTHER = crypto.randomUUID();

    // Page S takes G; its All out of G lands.
    const taken = await p.send(play('G'), { id: S, press: 1, base: {} });
    expect(taken.ok).toBe(true);
    const epoch = taken.epoch;
    const items = allOutOf('G');
    const allOut: Sender = { id: S, press: 2, epoch, base: { G: taken.head!.graphics!.G.rev! }, all_out: true, held: true };
    const landed = await p.send(items, allOut);
    expect(landed.ok && !landed.duplicate, 'the All out lands').toBe(true);

    // Another screen, having seen it, takes G again.
    let otherPress = 1;
    const retake = await p.send(play('G'), { id: OTHER, press: otherPress, epoch, base: { G: landed.head!.graphics!.G.rev! } });
    expect(retake.ok, 'the other screen takes G').toBe(true);

    // 65 presses of the other screen on other graphics, paced under the burst cap: `recent` forgets.
    for (let k = 0; k < 65; k += 1) {
      otherPress += 1;
      const rolled = await p.send(play(`R${k}`), { id: OTHER, press: otherPress, epoch, base: {} });
      expect(rolled.ok, `roll press ${k}`).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 130));
    }

    // The late copy of the All out: a duplicate, nothing written, G still on as the other screen left it.
    const late = await p.send(items, allOut);
    expect(late, 'the late copy is answered as a duplicate').toMatchObject({ ok: true, duplicate: true });
    expect(await p.rowsOf('G', retake.seq_to!), 'no row of G after the other screen\'s Take').toEqual([]);
    expect((await p.head()).G, 'G stays on, as the other screen left it').toMatchObject({ on: true, by: OTHER });
    // Every answer tells a page it may send All out until it lands.
    expect([taken, landed, retake, late].map((answer) => answer.all_out_once)).toEqual([true, true, true, true]);
    // So does the resolve, so a page whose first press is All out sends it until it lands (#2905).
    expect((await p.resolve())?.all_out_once, 'the resolve says all_out_once').toBe(true);
    await p.remove();
  });

  test('an All out that landed with nothing to clear, and one pressed before a later All out of its page, never write later', async () => {
    const p = await production('E2E All out once, nothing to clear');
    const S = crypto.randomUUID();
    const OTHER = crypto.randomUUID();
    const taken = await p.send(play('G'), { id: S, press: 1, base: {} });
    const epoch = taken.epoch;

    // Page S presses All out (2), then takes G again (3), and the Take lands first: the All out lands
    // with G left as the Take left it, so it writes no row and `recent` never holds it.
    const items = allOutOf('G');
    const allOut: Sender = { id: S, press: 2, epoch, base: { G: taken.head!.graphics!.G.rev! }, all_out: true, held: true };
    const retaken = await p.send(play('G'), { id: S, press: 3, epoch, base: { G: taken.head!.graphics!.G.rev! } });
    expect(retaken.ok).toBe(true);
    const skipped = await p.send(items, allOut);
    expect(skipped).toMatchObject({ ok: true, skipped: ['G'] });
    // Another screen takes G; a late copy of that All out is a duplicate and writes nothing.
    const retake = await p.send(play('G'), { id: OTHER, press: 1, epoch, base: { G: retaken.head!.graphics!.G.rev! } });
    expect(retake.ok).toBe(true);
    expect(await p.send(items, allOut)).toMatchObject({ ok: true, duplicate: true });
    expect(await p.rowsOf('G', retake.seq_to!)).toEqual([]);
    expect((await p.head()).G).toMatchObject({ on: true, by: OTHER });

    // S's All out numbered 5 lands; another screen takes G; S's All out numbered 4, still on its
    // way, arrives only now: the later All out stands over it, refused as superseded, nothing written.
    const later = await p.send(allOutOf('G'), { id: S, press: 5, epoch, base: {}, all_out: true, held: true });
    expect(later).toMatchObject({ ok: true });
    const again = await p.send(play('G'), { id: OTHER, press: 2, epoch, base: { G: later.head!.graphics!.G.rev! } });
    expect(again.ok).toBe(true);
    expect(await p.send(allOutOf('G'), { id: S, press: 4, epoch, base: {}, all_out: true })).toMatchObject({ ok: false, refused: 'superseded' });
    expect(await p.rowsOf('G', again.seq_to!)).toEqual([]);
    expect((await p.head()).G).toMatchObject({ on: true, by: OTHER });
    await p.remove();
  });

  test('after an unpublish and a publish, a later copy of an All out sent until it lands is refused; a first copy still clears', async () => {
    const p = await production('E2E All out once, republished');
    const S = crypto.randomUUID();
    const OTHER = crypto.randomUUID();
    const taken = await p.send(play('G'), { id: S, press: 1, base: {} });
    const oldEpoch = taken.epoch;
    const items = allOutOf('G');
    const allOut: Sender = { id: S, press: 2, epoch: oldEpoch, base: {}, all_out: true, held: true };
    expect((await p.send(items, allOut)).ok).toBe(true);

    // Unpublished and published again: a new head, which remembers neither the All out nor `recent`.
    expect((await p.remove()).error, 'the production is unpublished').toBeNull();
    const again = await admin.from('control_shows').insert({ id: p.id, owner_id: userId, title: 'E2E All out once, republished', output: p.output });
    expect(again.error, 'and published again').toBeNull();
    const retake = await p.send(play('G'), { id: OTHER, press: 1, base: {} });
    expect(retake.ok, 'another screen takes G on the new head').toBe(true);
    expect(retake.epoch).not.toBe(oldEpoch);

    // A later copy of the All out (the page marks `held` each copy sent after one that may have landed): refused as
    // from another head, nothing written.
    const late = await p.send(items, allOut);
    expect(late).toMatchObject({ ok: false, refused: 'stale', why: 'epoch' });
    expect(await p.rowsOf('G', retake.seq_to!)).toEqual([]);
    expect((await p.head()).G).toMatchObject({ on: true, by: OTHER });

    // An unmarked copy, and every All out of a page built before this, is never refused, as before.
    const once = await p.send(allOutOf('G'), { id: S, press: 3, epoch: oldEpoch, base: {}, all_out: true });
    expect(once).toMatchObject({ ok: true });
    expect((await p.head()).G).toMatchObject({ on: false });
    await p.remove();
  });
});
