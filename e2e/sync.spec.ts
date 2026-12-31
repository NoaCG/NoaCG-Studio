// runs on: dev server - imports fresh module copies (?t=), which only the dev server serves
// covers: src/components/auth/**, src/backend/**
// focus
//
// Which account's library the page shows: the key naming (model/accountScope.ts) and every
// module that stores a per-account record under it.
// covers: src/model/{accountScope,brand}.ts

import { test, expect } from '@playwright/test';
import { awaitDurableReady } from './_durable';

// Era 5.2: the sync engine's merge policy is pure and must be provably correct offline. This drives
// reconcile()/runSync() directly (the "logic check without UI" path) with crafted records and an
// in-memory provider — no backend needed. The LIVE Supabase round-trip is maintainer-verified.

test('sync engine: reconcile + runSync behave correctly', async ({ page }) => {
  await page.goto('/app');

  const results = await page.evaluate(async () => {
    const { reconcile, runSync } = await import('/src/backend/sync.ts?t=' + Date.now());

    const rec = (id: string, updatedAt: string, extra: Record<string, unknown> = {}) => ({
      kind: 'look' as const,
      id,
      updatedAt,
      body: { id, name: id, updatedAt, ...extra },
      ...extra,
    });

    // In-memory StorageProvider that just stores whatever StoredRecords it's given. `failPut`
    // lets a test make individual puts fail (return an Error to throw, null to store normally).
    type Rec = { kind: string; id: string; updatedAt: string } & Record<string, unknown>;
    const mem = (seed: Rec[] = [], failPut?: (r: Rec) => Error | null) => {
      const store = new Map<string, Rec>(seed.map((r): [string, Rec] => [r.kind + ':' + r.id, r]));
      return {
        store,
        async list(kind: string) {
          return [...store.values()].filter((r) => r.kind === kind);
        },
        async get(kind: string, id: string) {
          return store.get(kind + ':' + id) ?? null;
        },
        async put(r: Rec) {
          const e = failPut?.(r);
          if (e) throw e;
          store.set(r.kind + ':' + r.id, r);
        },
        async remove(kind: string, id: string) {
          store.delete(kind + ':' + id);
        },
      };
    };

    const out: { name: string; pass: boolean; got?: unknown }[] = [];
    const check = (name: string, pass: boolean, got?: unknown) => out.push({ name, pass, got });

    const T0 = '2026-01-01T00:00:00.000Z';
    const T1 = '2026-02-01T00:00:00.000Z';
    const T2 = '2026-03-01T00:00:00.000Z';
    // A delete inside the 90-day grace. The fixed dates above age past it, and a tombstone past it
    // never travels to a side without the record (reconcile, #2063), so a case about a delete
    // that should travel dates it from today.
    const RECENT = new Date(Date.now() - 86_400_000).toISOString();

    // 1. new local record → push
    let p = reconcile([rec('a', T1)], [], T0);
    check('new-local pushes', p.toRemote.length === 1 && p.toLocal.length === 0 && p.conflicts.length === 0);

    // 2. new remote record → pull
    p = reconcile([], [rec('b', T1)], T0);
    check('new-remote pulls', p.toLocal.length === 1 && p.toRemote.length === 0);

    // 3. equal timestamps → no-op
    p = reconcile([rec('c', T1)], [rec('c', T1)], T0);
    check('equal is no-op', p.toRemote.length === 0 && p.toLocal.length === 0 && p.conflicts.length === 0);

    // 4. LWW: local newer, remote unchanged since last sync (since=T1) → push local
    p = reconcile([rec('d', T2)], [rec('d', T1)], T1);
    check('LWW local-newer pushes', p.toRemote.length === 1 && p.conflicts.length === 0);

    // 5. LWW: remote newer, local unchanged since last sync → pull remote
    p = reconcile([rec('e', T1)], [rec('e', T2)], T1);
    check('LWW remote-newer pulls', p.toLocal.length === 1 && p.conflicts.length === 0);

    // 6. true conflict: BOTH changed since last sync (since=T0, a real prior baseline) → remote
    //    wins, local kept as copy
    p = reconcile([rec('f', T1)], [rec('f', T2)], T0);
    check('conflict keeps both', p.toLocal.length === 1 && p.conflicts.length === 1);

    // 6b. FIRST sync (since=EPOCH): the same divergence must be pure LWW, NOT a spurious conflict
    const EPOCH = '1970-01-01T00:00:00.000Z';
    p = reconcile([rec('f2', T1)], [rec('f2', T2)], EPOCH);
    check('first-sync no spurious conflict', p.toLocal.length === 1 && p.conflicts.length === 0);

    // 6c. singleton (brand): local id 'default' vs remote id 'cloud' — matched by KIND (not id), and
    //     a concurrent edit is plain LWW, never a "(conflicted copy)" (there can only be one).
    const brandRec = (id: string, t: string) => ({ kind: 'brand' as const, id, updatedAt: t, body: { name: 'B', updatedAt: t } });
    p = reconcile([brandRec('default', T1)], [brandRec('cloud', T2)], T0);
    check('singleton matched by kind, LWW no conflict', p.toLocal.length === 1 && p.toRemote.length === 0 && p.conflicts.length === 0);

    // 7. delete propagates: local tombstone newer than remote live record → push the tombstone
    p = reconcile([rec('g', T2, { deleted: true })], [rec('g', T1)], T1);
    check('delete propagates', p.toRemote.length === 1 && p.toRemote[0].deleted === true);

    // 8. conflict where the loser is a tombstone → no meaningless "conflicted copy" of a delete
    p = reconcile([rec('h', T1, { deleted: true })], [rec('h', T2)], T0);
    check('delete-loser makes no copy', p.toLocal.length === 1 && p.conflicts.length === 0);

    // 9. runSync round-trip: push one local + pull one remote, then idempotent second run
    localStorage.removeItem('spx-gfx-sync');
    const local = mem([rec('L', T1)]);
    const remote = mem([rec('R', T1)]);
    const r1 = await runSync(local, remote);
    const remoteHasL = remote.store.has('look:L');
    const localHasR = local.store.has('look:R');
    check('runSync pushes+pulls', r1.pushed === 1 && r1.pulled === 1 && remoteHasL && localHasR);
    const r2 = await runSync(local, remote);
    check('runSync idempotent', r2.pushed === 0 && r2.pulled === 0 && r2.conflicts === 0);

    // 10. ids must be valid UUIDs (cloud documents.id is a uuid PK — a non-UUID poisons sync)
    const { uuid } = await import('/src/model/id.ts?t=' + Date.now());
    const re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    check('uuid() is valid v4', [uuid(), uuid(), uuid()].every((u: string) => re.test(u)));

    // ── fault isolation + the pending sets (per-record carry-over) ───────────────────────────────

    const readMeta = () => JSON.parse(localStorage.getItem('spx-gfx-sync') ?? '{}');

    // 11. a record whose push previously FAILED counts as locally-changed regardless of the
    //     bookmark — a later remote edit is then a true conflict, not a silent overwrite
    const T1b = '2026-02-15T00:00:00.000Z';
    const pNo = reconcile([rec('pp', T1)], [rec('pp', T2)], T1b);
    p = reconcile([rec('pp', T1)], [rec('pp', T2)], T1b, { push: new Set(['look:pp']) });
    check(
      'pending push forces conflict',
      pNo.conflicts.length === 0 && pNo.toLocal.length === 1 && p.conflicts.length === 1 && p.toLocal.length === 1,
    );

    // 12. an owed "(conflicted copy)" forces the conflict branch again until it materializes
    p = reconcile([rec('pc', T1)], [rec('pc', T2)], '2026-04-01T00:00:00.000Z', { conflict: new Set(['look:pc']) });
    check('owed conflict copy forces conflict branch', p.conflicts.length === 1 && p.toLocal.length === 1);

    // 13. one failing put never sinks the pass: the healthy record still pushes, the failure is
    //     surfaced, the bookmark ADVANCES, and the failed key lands in pendingPush
    localStorage.removeItem('spx-gfx-sync');
    const l13 = mem([rec('ok1', T1), rec('bad', T1)]);
    const r13 = mem([], (r) => (r.id === 'bad' ? new Error('boom') : null));
    const s13 = await runSync(l13, r13);
    const meta13 = readMeta();
    check(
      'per-record isolation, bookmark advances',
      s13.pushed === 1 &&
        s13.failures.length === 1 &&
        s13.failures[0].id === 'bad' &&
        s13.failures[0].op === 'push' &&
        r13.store.has('look:ok1') &&
        typeof meta13.lastSyncedAt === 'string' &&
        meta13.lastSyncedAt > T2 &&
        meta13.pendingPush.includes('look:bad'),
    );

    // 14. the frozen-bookmark disaster, replayed against the fix: the failed push's record is
    //     edited remotely before the next pass — the local edit must survive as a copy, not be
    //     silently overwritten (and the pending debt clears once handled)
    const T9 = '2036-01-01T00:00:00.000Z'; // after the just-saved bookmark
    r13.store.set('look:bad', rec('bad', T9));
    const s14 = await runSync(l13, r13);
    const copies14 = [...l13.store.values()].filter(
      (x) => typeof (x.body as { name?: unknown })?.name === 'string' && String((x.body as { name: string }).name).includes('(conflicted copy)'),
    );
    check(
      'failed push + later remote edit = conflict, copy kept',
      s14.conflicts === 1 &&
        copies14.length === 1 &&
        l13.store.get('look:bad')?.updatedAt === T9 &&
        [...r13.store.values()].some((x) => String((x.body as { name?: unknown })?.name ?? '').includes('(conflicted copy)')) &&
        readMeta().pendingPush.length === 0,
    );

    // 15. a conflict copy of a SHOW must not carry the original's hostedSlug (it would publish
    //     over the original's hosted control page)
    localStorage.setItem('spx-gfx-sync', JSON.stringify({ lastSyncedAt: T0 }));
    const showRec = (id: string, t: string, name: string) => ({
      kind: 'show' as const,
      id,
      updatedAt: t,
      body: { id, name, updatedAt: t, hostedSlug: 'live-slug', graphics: [] },
    });
    const l15 = mem([showRec('s1', T1, 'My show')]);
    const r15 = mem([showRec('s1', T2, 'My show (cloud)')]);
    const s15 = await runSync(l15, r15);
    const copy15 = [...l15.store.values()].find((x) => String((x.body as { name?: unknown })?.name ?? '').includes('(conflicted copy)'));
    check(
      'conflict copy strips hostedSlug',
      s15.conflicts === 1 && !!copy15 && (copy15.body as { hostedSlug?: unknown }).hostedSlug === undefined,
    );

    // ── cross-account id collisions (RLS-denied puts) ────────────────────────────────────────────

    const denied = () =>
      Object.assign(new Error('Cloud put(look) failed: new row violates row-level security policy'), {
        putDenied: true,
      });

    // 16. a live record whose cloud id belongs to another account is NEVER copied into this one:
    //     no fresh id, nothing pushed, the local record untouched, and the refusal reported.
    //     Re-minting it is how one account's graphics used to land in another's cloud.
    localStorage.removeItem('spx-gfx-sync');
    const l16 = mem([rec('11111111-1111-4111-8111-111111111111', T1)]);
    const r16 = mem([], (r) => (r.id === '11111111-1111-4111-8111-111111111111' ? denied() : null));
    const s16 = await runSync(l16, r16);
    check(
      'RLS-denied put stays local and is never re-minted',
      s16.pushed === 0 &&
        s16.failures.length === 1 &&
        /another account/.test(s16.failures[0].message) &&
        l16.store.size === 1 &&
        l16.store.has('look:11111111-1111-4111-8111-111111111111') &&
        r16.store.size === 0,
      s16,
    );

    // 17. a TOMBSTONE denied by RLS deletes nothing of ours in the cloud — dropped silently,
    //     never a failure (so one foreign record can never wedge sync)
    const l17 = mem([rec('ghost', RECENT, { deleted: true })]);
    const r17 = mem([], (r) => (r.id === 'ghost' ? denied() : null));
    const s17 = await runSync(l17, r17);
    check(
      'foreign tombstone dropped silently',
      s17.failures.length === 0 && s17.pushed === 0 && l17.store.has('look:ghost'),
    );

    // 18. a pull fetches a record AGAIN only when it has assets to rehydrate. list() already
    //     returned the whole row, so a body with no Storage sentinel is applied as listed; one
    //     holding a sentinel still takes get(), and its rehydrated body is what lands. Fetching
    //     every record again, one request each, cost a fresh sign-in 29 s against the hosted test
    //     account (129 saved looks, run 36252087565).
    localStorage.removeItem('spx-gfx-sync');
    const l18 = mem([]);
    const r18 = mem([
      rec('plain', T1),
      rec('gone', RECENT, { deleted: true }),
      rec('font', T1, { font: { path: 'f.woff2', data: 'spx-storage:u/abc' } }),
    ]);
    const fetched: string[] = [];
    const listed = r18.get;
    r18.get = async (kind: string, id: string) => {
      fetched.push(id);
      const r = await listed(kind, id);
      return r && { ...r, body: { ...(r.body as object), font: { path: 'f.woff2', data: 'data:font/woff2;base64,AAAA' } } };
    };
    const s18 = await runSync(l18, r18);
    const font18 = (l18.store.get('look:font')?.body as { font?: { data?: string } } | undefined)?.font?.data;
    check(
      'a pull fetches again only what has assets in Storage',
      s18.pulled === 3 &&
        fetched.join() === 'font' &&
        font18 === 'data:font/woff2;base64,AAAA' &&
        l18.store.has('look:plain') &&
        l18.store.has('look:gone'),
      { fetched, s18, font18 },
    );

    // 19. a provider that lists SUMMARIES (the cloud one does - supabaseProvider.ts says why).
    //     What a pass pulls is fetched whole, twenty to a request, before anything is applied; a
    //     summary is never written; a listed record the answer lacks is owed, because an answer
    //     without a session lacks them all (#5219); a pass with nothing to pull fetches nothing.
    localStorage.removeItem('spx-gfx-sync');
    const ids19 = Array.from({ length: 45 }, (_, i) => `s${String(i).padStart(2, '0')}`);
    const r19 = mem(ids19.map((id) => rec(id, T1, { payload: 'the whole body' })));
    const batches: string[][] = [];
    let refuse19 = false;
    const summaries = {
      ...r19,
      async list(kind: string) {
        return (await r19.list(kind)).map((r) => ({ ...r, body: { updatedAt: r.updatedAt }, summary: true }));
      },
      async get(): Promise<never> {
        throw new Error('a record with no assets must not be fetched again');
      },
      async getMany(kind: string, ids: string[]) {
        batches.push(ids);
        if (refuse19 && ids.includes('s40')) throw new Error('batch refused');
        return (await Promise.all(ids.filter((id) => id !== 's07').map((id) => r19.get(kind, id)))).filter(Boolean);
      },
    };
    const l19 = mem([]);
    const s19 = await runSync(l19, summaries);
    const written19 = [...l19.store.values()];
    check(
      'summaries are pulled whole, in batches, and never written',
      batches.map((b) => b.length).join() === '20,20,5' &&
        s19.pulled === 44 &&
        s19.failures.map((f) => `${f.op}:${f.id}`).join() === 'pull:s07' &&
        written19.every((r) => (r.body as { payload?: unknown }).payload === 'the whole body' && !('summary' in r)) &&
        !l19.store.has('look:s07'),
      { batches: batches.map((b) => b.length), s19 },
    );
    batches.length = 0;
    const again19 = await runSync(mem(written19.map((r) => ({ ...r }))), { ...summaries, list: async (kind: string) => (await summaries.list(kind)).filter((r) => r.id !== 's07') });
    check('a pass with nothing to pull fetches no bodies', batches.length === 0 && again19.pulled === 0, { batches, again19 });

    // 20. a fetch that fails is a failed READ of the remote side, like a failed list(): the pass
    //     fails before anything is applied and its bookmark stays put. As a per-record failure
    //     the bookmark would move on, and a later local edit could then win over the remote
    //     edit that never arrived by plain last-write-wins.
    localStorage.removeItem('spx-gfx-sync');
    refuse19 = true;
    const l20 = mem([]);
    const s20 = await runSync(l20, summaries).then(
      () => 'resolved',
      (e: Error) => e.message,
    );
    check(
      'a failed fetch fails the pass and applies nothing',
      s20 === 'batch refused' && l20.store.size === 0 && localStorage.getItem('spx-gfx-sync') === null,
      { s20, size: l20.store.size },
    );

    return out;
  });

  const failures = results.filter((r) => !r.pass);
  expect(failures, JSON.stringify(failures, null, 2)).toEqual([]);
  expect(results.length).toBe(24);
});

test('asset externalization: round-trips through a Storage stub', async ({ page }) => {
  await page.goto('/app');

  const result = await page.evaluate(async () => {
    const { externalizeAssets, rehydrateAssets, STORAGE_SENTINEL } = await import('/src/backend/assets.ts?t=' + Date.now());

    // In-memory "Storage": key -> data-URL.
    const store = new Map<string, string>();
    const upload = async (key: string, dataUrl: string) => { store.set(key, dataUrl); };
    const download = async (key: string) => store.get(key) ?? null;

    // Use the corpus-standard valid transparent pixel because only byte round-tripping is under test.
    const png =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=';

    // A packet-shaped body: the asset is nested deep (graphics[].template.assets[]).
    const body = {
      id: 'p1', name: 'Show', updatedAt: 'x',
      graphics: [{ template: { assets: [{ path: 'images/logo.png', data: png }] } }],
    };

    const ext = await externalizeAssets(body, 'user123', upload);
    const extData: string = ext.graphics[0].template.assets[0].data;
    const re = await rehydrateAssets(ext, download);
    const reData: string = re.graphics[0].template.assets[0].data;

    // A non-base64 data-URL (inline SVG) must be left inline, not externalized.
    const svg = 'data:image/svg+xml,<svg/>';
    const extSvg = await externalizeAssets({ a: { path: 'x', data: svg } }, 'u', upload);

    return {
      sentinel: extData.startsWith(STORAGE_SENTINEL),
      keyScopedToUser: extData.includes('user123/'),
      storedExactlyOne: store.size === 1,
      bodyShrank: JSON.stringify(ext).length < JSON.stringify(body).length,
      roundTrips: reData === png,
      nonBase64LeftInline: extSvg.a.data === svg,
    };
  });

  expect(result).toEqual({
    sentinel: true,
    keyScopedToUser: true,
    storedExactlyOne: true,
    bodyShrank: true,
    roundTrips: true,
    nonBase64LeftInline: true,
  });
});

// #2562 through the REAL local store: the merge base a pass keeps lands in IndexedDB, and the next
// pass merges a production both sides changed from it, with no "(conflicted copy)". The policy
// itself is scripts/sync-production-merge.test.mjs's.
test('a production another device changed merges this device\'s edit of another cue (#2562)', async ({ page }) => {
  await page.goto('/app');
  // The seed rewrites the productions list, so it waits for the durable store (e2e/AGENTS.md).
  await awaitDurableReady(page);

  const result = await page.evaluate(async () => {
    const { runSync } = await import('/src/backend/sync.ts?t=' + Date.now());
    const { LocalStorageProvider } = await __noacgImport('/src/backend/storage.ts');
    const { loadAllShows, upsertShow } = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites, readSyncBase } = await __noacgImport('/src/model/durableStore.ts');

    type Rec = { kind: string; id: string; updatedAt: string; deleted?: boolean; body: Record<string, unknown> };
    const cloud = new Map<string, Rec>();
    const remote = {
      async list(kind: string) { return [...cloud.values()].filter((r) => r.kind === kind); },
      async get(_kind: string, id: string) { return cloud.get(id) ?? null; },
      async put(r: Rec) { cloud.set(r.id, structuredClone(r)); },
      async remove(_kind: string, id: string) { cloud.delete(id); },
    };
    const local = new LocalStorageProvider();
    const wait = () => new Promise((resolve) => setTimeout(resolve, 5));
    const stamp = async () => { await wait(); return new Date().toISOString(); };
    const id = crypto.randomUUID();
    const show = (updatedAt: string, a: string, b: string) => ({
      id, name: 'Merge finals', version: 2 as const, updatedAt, graphics: [],
      cues: [{ id: 'a', label: a }, { id: 'b', label: b }],
    });
    localStorage.removeItem('spx-gfx-sync');

    upsertShow(show(await stamp(), 'A', 'B'));
    await commitDurableWrites();
    await runSync(local, remote);
    const kept = await readSyncBase(`show:${id}`);

    // The other device saves cue a; this device, which has not pulled it, edits cue b.
    const there = show(await stamp(), 'A there', 'B');
    cloud.set(id, { kind: 'show', id, updatedAt: there.updatedAt, deleted: false, body: there });
    upsertShow(show(await stamp(), 'A', 'B here'));
    await commitDurableWrites();
    const pass = await runSync(local, remote);
    await commitDurableWrites();

    const labels = (s?: { cues?: { label: string }[] }) => (s?.cues ?? []).map((c) => c.label);
    const here = loadAllShows().find((s) => s.id === id);
    const out = {
      baseKept: kept !== null,
      conflicts: pass.conflicts,
      copies: loadAllShows().filter((s) => s.name.includes('(conflicted copy)')).length,
      here: labels(here),
      cloud: labels(cloud.get(id)?.body as { cues?: { label: string }[] }),
    };
    upsertShow({ ...here!, deleted: true, updatedAt: new Date().toISOString() });
    await commitDurableWrites();
    return out;
  });

  expect(result).toEqual({ baseKept: true, conflicts: 0, copies: 0, here: ['A there', 'B here'], cloud: ['A there', 'B here'] });
});

// The merged record goes up only once IndexedDB has KEPT it (PR #2876 review). The durable store
// answers a write from its mirror at once and rolls the mirror back when IndexedDB refuses it later
// (storage full). A merge pushed on the mirror's answer alone leaves the cloud holding the merge
// and this device its own older version, which the next pass pushed over the other device's edit.
test('a merged production IndexedDB refuses is not pushed, and merges again once storage takes it (#2562)', async ({ page }) => {
  await page.goto('/app');
  // The seed rewrites the productions list, so it waits for the durable store (e2e/AGENTS.md).
  await awaitDurableReady(page);

  const result = await page.evaluate(async () => {
    const { runSync } = await import('/src/backend/sync.ts?t=' + Date.now());
    const { LocalStorageProvider } = await __noacgImport('/src/backend/storage.ts');
    const { loadAllShows, upsertShow } = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');

    type Rec = { kind: string; id: string; updatedAt: string; deleted?: boolean; body: Record<string, unknown> };
    const cloud = new Map<string, Rec>();
    const remote = {
      async list(kind: string) { return [...cloud.values()].filter((r) => r.kind === kind); },
      async get(_kind: string, id: string) { return cloud.get(id) ?? null; },
      async put(r: Rec) { cloud.set(r.id, structuredClone(r)); },
      async remove(_kind: string, id: string) { cloud.delete(id); },
    };
    const local = new LocalStorageProvider();
    const wait = () => new Promise((resolve) => setTimeout(resolve, 5));
    const stamp = async () => { await wait(); return new Date().toISOString(); };
    const id = crypto.randomUUID();
    const show = (updatedAt: string, a: string, b: string) => ({
      id, name: 'Refused merge', version: 2 as const, updatedAt, graphics: [],
      cues: [{ id: 'a', label: a }, { id: 'b', label: b }],
    });
    localStorage.removeItem('spx-gfx-sync');
    const labels = (s?: { cues?: { label: string }[] }) => (s?.cues ?? []).map((c) => c.label);
    const cloudLabels = () => labels(cloud.get(id)?.body as { cues?: { label: string }[] });
    const hereLabels = () => labels(loadAllShows().find((s) => s.id === id));

    upsertShow(show(await stamp(), 'A', 'B'));
    await commitDurableWrites();
    await runSync(local, remote);
    const there = show(await stamp(), 'A there', 'B');
    cloud.set(id, { kind: 'show', id, updatedAt: there.updatedAt, deleted: false, body: there });
    upsertShow(show(await stamp(), 'A', 'B here'));
    await commitDurableWrites();

    // IndexedDB refuses every write of the productions during the merging pass.
    const put = IDBObjectStore.prototype.put;
    let refuse = true;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (refuse && String(key).includes('spx-gfx-shows')) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return put.call(this, value, key);
    };
    let refused: { failures: number; cloud: string[]; here: string[] };
    try {
      const pass = await runSync(local, remote);
      await commitDurableWrites();
      refused = { failures: pass.failures.length, cloud: cloudLabels(), here: hereLabels() };
    } finally {
      refuse = false;
      IDBObjectStore.prototype.put = put;
    }
    // Storage takes it again: two passes, as the debts of the refused one play out.
    await runSync(local, remote);
    await runSync(local, remote);
    await commitDurableWrites();
    const settled = { cloud: cloudLabels(), here: hereLabels(), copies: loadAllShows().filter((s) => s.name.includes('(conflicted copy)')).length };
    const held = loadAllShows().find((s) => s.id === id);
    upsertShow({ ...held!, deleted: true, updatedAt: new Date().toISOString() });
    await commitDurableWrites();
    return { refused, settled };
  });

  expect(result.refused, 'nothing went up on a write this device did not keep').toEqual({ failures: 1, cloud: ['A there', 'B'], here: ['A', 'B here'] });
  expect(result.settled, 'the next passes merge both edits').toEqual({ cloud: ['A there', 'B here'], here: ['A there', 'B here'], copies: 0 });
});

// The same for a PULL: a production pulled into a store IndexedDB then refuses was counted as
// pulled (and kept as the merge base), so this device's next edit of its older version went up
// over the other device's edit (PR #2876 review).
test('a pulled production IndexedDB refuses stays owed: the next edit here merges with it, never over it', async ({ page }) => {
  await page.goto('/app');
  // The seed rewrites the productions list, so it waits for the durable store (e2e/AGENTS.md).
  await awaitDurableReady(page);

  const result = await page.evaluate(async () => {
    const { runSync } = await import('/src/backend/sync.ts?t=' + Date.now());
    const { LocalStorageProvider } = await __noacgImport('/src/backend/storage.ts');
    const { loadAllShows, upsertShow } = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');

    type Rec = { kind: string; id: string; updatedAt: string; deleted?: boolean; body: Record<string, unknown> };
    const cloud = new Map<string, Rec>();
    const remote = {
      async list(kind: string) { return [...cloud.values()].filter((r) => r.kind === kind); },
      async get(_kind: string, id: string) { return cloud.get(id) ?? null; },
      async put(r: Rec) { cloud.set(r.id, structuredClone(r)); },
      async remove(_kind: string, id: string) { cloud.delete(id); },
    };
    const local = new LocalStorageProvider();
    const wait = () => new Promise((resolve) => setTimeout(resolve, 5));
    const stamp = async () => { await wait(); return new Date().toISOString(); };
    const id = crypto.randomUUID();
    const show = (updatedAt: string, a: string, b: string) => ({
      id, name: 'Refused pull', version: 2 as const, updatedAt, graphics: [],
      cues: [{ id: 'a', label: a }, { id: 'b', label: b }],
    });
    localStorage.removeItem('spx-gfx-sync');
    const label = (s?: { cues?: { label: string }[] }) => (s?.cues ?? []).map((c) => c.label);

    upsertShow(show(await stamp(), 'A', 'B'));
    await commitDurableWrites();
    await runSync(local, remote);
    const there = show(await stamp(), 'A there', 'B');
    cloud.set(id, { kind: 'show', id, updatedAt: there.updatedAt, deleted: false, body: there });

    const put = IDBObjectStore.prototype.put;
    let refuse = true;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (refuse && String(key).includes('spx-gfx-shows')) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return put.call(this, value, key);
    };
    try {
      await runSync(local, remote);
      await commitDurableWrites();
    } finally {
      refuse = false;
      IDBObjectStore.prototype.put = put;
    }
    // This device, holding its older version again, edits cue b.
    upsertShow(show(await stamp(), 'A', 'B here'));
    await commitDurableWrites();
    await runSync(local, remote);
    await runSync(local, remote);
    await commitDurableWrites();
    const out = { cloud: label(cloud.get(id)?.body as { cues?: { label: string }[] }), here: label(loadAllShows().find((s) => s.id === id)) };
    const held = loadAllShows().find((s) => s.id === id);
    upsertShow({ ...held!, deleted: true, updatedAt: new Date().toISOString() });
    await commitDurableWrites();
    return out;
  });

  expect(result).toEqual({ cloud: ['A there', 'B here'], here: ['A there', 'B here'] });
});
