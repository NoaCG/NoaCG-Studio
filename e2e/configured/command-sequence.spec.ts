// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). The offline suite has no server to refuse a press.
//
// THE NUMBERED LOG AND THE STALE PRESS (Phase 6 Step 2, migrations 0070 and 0071): a production's
// rows are numbered in commit order, and every press says what the operator had seen, so the server
// can refuse a press that another screen, or the same page's own later press, has overtaken. Both
// can only be judged against a real server, and both are about AIR: a refused press must write
// nothing to the log, so no renderer can ever apply it.
// covers: src/control/seqSend.ts, src/control/seqFollow.ts, src/control/hostedControl.ts
// covers: src/output/main.ts, src/output/lateness.ts, src/components/home/ProductionPage.tsx, src/control/commandRoads.ts
// covers: supabase/migrations/0069_control_heads.sql, supabase/migrations/0070_seq_topic.sql
// covers: supabase/migrations/0071_command_sequence.sql, supabase/migrations/0109_seq_head_announce.sql
// covers: src/control/liveCue.ts, src/control/cueItems.ts
// covers: src/control/airState.ts, src/control/sessionWire.ts
// covers: src/control/takeTurned.ts, src/control/graphicVerbs.ts, src/control/verbDispatch.ts, src/control/verbView.ts
// covers: src/control/cueDraft.ts, src/control/folderPlayout.ts, src/control/folderEnds.ts
//
// Measured before this existed (docs/PLAYOUT_ISOLATION_RESEARCH.md §5.6): a Take held 6 s on its
// way to the database, with the Out pressed 1.5 s behind it, aired AFTER the Out, and air ended
// with the graphic up while the operator's page said nothing was on air.

import { publishProduction } from '../_publish';
import { test, expect, type Page, type Route } from '@playwright/test';
import { addCatalogGraphic, bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { clearPublishedShows, haveCreds, signIn, watchLogReads, wipeMyGraphics, openSecondProductionPage, type ReadyWindow } from './_helpers';
import { installDoor } from '../_door';
import { openOutput, publishHomeIce, SCORE, scoreOn } from './_homeIce';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset — configured-mode spec');

const GRAPHIC = 'House Scorebug';

/** Does this server have the sequence road? A server without 0071 answers PGRST202 for its resolve. */
async function hasSequenceRoad(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
    const sb = await getSupabase();
    if (!sb) return false;
    const { error } = await sb.rpc('control_show_resolve', { p_slug: 'no-such-production' });
    return !error;
  });
}

/** The server's own log after `afterSeq`, read by its control slug. */
async function rowsAfter(page: Page, slug: string, afterSeq: number): Promise<{ seq: number; graphic: string; t: string }[]> {
  return page.evaluate(
    async ({ slug, afterSeq }) => {
      const { hostedControlTailSeq } = await __noacgImport('/src/control/hostedControl.ts');
      const tail = await hostedControlTailSeq(slug, afterSeq, null);
      return (tail?.rows ?? []).map((r) => ({ seq: r.seq, graphic: r.graphic, t: r.msg.t }));
    },
    { slug, afterSeq },
  );
}

/** The head's seq and this graphic's summary, from the proto-2 resolve. */
async function head(page: Page, slug: string, graphic = GRAPHIC): Promise<{ seq: number; on: boolean | null }> {
  return page.evaluate(
    async ({ slug, graphic }) => {
      const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
      const sb = await getSupabase();
      const { data } = await sb!.rpc('control_show_resolve', { p_slug: slug });
      const d = data as { seq?: number; graphics?: Record<string, { on?: boolean }> } | null;
      return { seq: Number(d?.seq ?? 0), on: d?.graphics?.[graphic]?.on ?? null };
    },
    { slug, graphic },
  );
}

async function publishScorebug(page: Page, showName: string, prepare?: (showId: string) => Promise<void>): Promise<{ showId: string; hosted: string; output: string }> {
  await bootstrapGraphic(page, { name: GRAPHIC });
  const showId = await openProductionWithCurrent(page, showName);
  await prepare?.(showId);
  await publishProduction(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  const links = page.getByTestId('production-status-panel');
  await expect(links).toBeVisible();
  await page.getByTestId('production-status').click();
  await expect(links).toBeHidden();
  const slugs = await page.evaluate(async (name) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const s = loadShows().find((x) => x.name === name);
    return { hosted: s?.hostedSlug ?? '', output: s?.outputSlug ?? '' };
  }, showName);
  expect(slugs.hosted, 'publishing must mint a hosted control slug').toBeTruthy();
  expect(slugs.output, 'publishing must mint an output slug').toBeTruthy();
  return { showId, ...slugs };
}

async function openAir(page: Page, output: string): Promise<Page> {
  const air = await page.context().newPage();
  await air.goto(`/output?production=${encodeURIComponent(output)}&debug=1`);
  // The renderer says which road it follows; this file is about the numbered one.
  await expect(air.locator('pre')).toContainText('protocol: numbered log', { timeout: 60_000 });
  await expect(air.locator('pre')).toContainText('realtime: following', { timeout: 60_000 });
  return air;
}

/** A second operator's production page on the same production, its first cue selected and level
 *  with the log: a press made while it still reads the tail would leave its monitor alone, and Out
 *  would stay disabled behind a held Take (`watchLogReads`). */
async function openOperator(page: Page, showId: string, prepare?: (op: Page) => Promise<void>): Promise<Page> {
  let level: () => Promise<void> = async () => {};
  const op = await openSecondProductionPage(page, showId, {
    prepare: async (tab) => {
      await prepare?.(tab);
      level = await watchLogReads(tab);
    },
  });
  await op.getByTestId('cue-list').locator('.pd-cue').first().getByTestId('select-cue').click();
  await level();
  return op;
}

/**
 * Hold every attempt of the page's NEXT press on control_send_seq (its first request's
 * `p_sender.press`, and each resend the page makes of it) until `release` resolves, then deliver
 * each to the server from here whatever the page has done with it meanwhile, and hand back the
 * server's answer to the first. Holding only the first attempt is not enough: the page abandons it
 * at 1.5 s and sends it again 0.4 s later (failedSends.ts), and that resend, let through, raced
 * the next press to the server, so which one landed first was up to the machine's load.
 * Fault-injected with the Out pressed 2.5 s after the Take, so the resend always leaves first:
 * holding only the first request, the late Take was answered as a duplicate; holding every attempt,
 * as the page's earlier press (then refused as superseded, now left out per graphic).
 */
function holdNextPress(op: Page, release: Promise<void>): Promise<unknown> {
  return new Promise((resolveAnswer) => {
    let press: unknown;
    let first = true;
    void op.route('**/rest/v1/rpc/control_send_seq', async (route: Route) => {
      const body = route.request().postDataJSON() as { p_sender?: { press?: unknown } } | null;
      if (first) press = body?.p_sender?.press;
      else if (body?.p_sender?.press !== press) return route.continue();
      const answerThis = first;
      first = false;
      await release;
      // A resend still held when the test closes its pages has nowhere to go: nothing to deliver.
      const response = await route.fetch().catch(() => null);
      if (answerThis) resolveAnswer(response ? await response.json().catch(() => null) : null);
      if (response) await route.fulfill({ response }).catch(() => {});
    });
  });
}

const airPlays = (air: Page) => air.evaluate(() => document.body.getAttribute('data-plays'));

test('W1: a Take sends before its own save, with the typed value from memory, and airs while every save is held', async ({ page }) => {
  // live-publishing spec W1 (S1), AC-1's order: a Take never waits on the page's own work. The
  // page's durable writes are held open (a disk that does not confirm), a value is typed and Take
  // pressed at once: the numbered send leaves carrying the typed value and air plays it with the
  // save still held; the save lands once the disk answers.
  test.setTimeout(360_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  const { output } = await publishScorebug(page, `Take First ${Date.now()}`);
  const air = await openAir(page, output);
  await page.getByTestId('cue-list').locator('.pd-cue').first().getByTestId('select-cue').click();
  const box = page.getByTestId('cue-editor').locator('input[type="text"][data-testid^="cue-field-"]').first();
  await expect(box).toBeVisible();
  // Hold every IndexedDB write from here: a read issued from the last one's success keeps the
  // transaction from committing until the flag drops (as e2e/playout-air-contract.spec.ts does).
  await page.evaluate(() => {
    const w = window as unknown as { __holdWrites?: boolean; __held?: number };
    w.__holdWrites = true;
    w.__held = 0;
    const realPut = IDBObjectStore.prototype.put;
    const holdOpen = (store: IDBObjectStore) => {
      if (w.__holdWrites) store.get('__noacg_hold__').onsuccess = () => holdOpen(store);
    };
    IDBObjectStore.prototype.put = function put(this: IDBObjectStore, ...args: unknown[]) {
      const request = (realPut as (...a: unknown[]) => IDBRequest).apply(this, args);
      w.__held = (w.__held ?? 0) + 1;
      holdOpen(this);
      return request;
    } as typeof IDBObjectStore.prototype.put;
  });
  const sends: string[] = [];
  page.on('request', (req) => {
    if (/control_send_seq/.test(req.url())) sends.push(req.postData() ?? '');
  });
  await box.fill('W1 typed first');
  await page.getByTestId('verb-take').click();
  await expect.poll(() => sends.some((b) => b.includes('W1 typed first')), { message: 'the Take is sent with the typed value', timeout: 10_000 }).toBe(true);
  await expect.poll(() => airPlays(air), { message: 'air plays it while the save is held', timeout: 30_000 }).toBe('1');
  // The Take's own save starts only once its send is answered, which can come after air plays
  // (#2400): polled, with every write still held, so it proves the same order.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __held?: number }).__held ?? 0), { message: 'a save was owed and is still held', timeout: 10_000 })
    .toBeGreaterThan(0);
  await page.evaluate(() => { (window as unknown as { __holdWrites?: boolean }).__holdWrites = false; });
  // The save lands after the send: the typed value is the cue's.
  await expect(page.getByTestId('cue-unsent')).toBeEmpty({ timeout: 15_000 });
  await expect(box).toHaveValue('W1 typed first');

  await air.close();
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

test('typed, Take with the send still unanswered, then the page reloads: the edit is kept', async ({ page }) => {
  // Live-publishing phase 3 check on 92e581a7: the Take's own save waits for the send, so a reload
  // while the send is out found only the page-hide save, which a reload aborts. The page keeps the
  // owed edit where a reload cannot drop it and applies it on the next visit.
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  await publishScorebug(page, `Take Reload ${Date.now()}`);
  const first = () => page.getByTestId('cue-list').locator('.pd-cue').first().getByTestId('select-cue');
  await first().click();
  const box = page.getByTestId('cue-editor').locator('input[type="text"][data-testid^="cue-field-"]').first();
  await expect(box).toBeVisible();
  const field = (await box.getAttribute('data-testid'))!;
  await page.route('**/rest/v1/rpc/control_send_seq', async (route: Route) => {
    await new Promise((r) => setTimeout(r, 800));
    await route.continue().catch(() => {});
  });
  await box.fill('Kept over the reload');
  const sent = page.waitForRequest('**/rest/v1/rpc/control_send_seq');
  await page.getByTestId('verb-take').click();
  // The reload comes while the Take's send is out and held unanswered.
  await sent;
  await page.reload();
  // The route stays up until the reloaded page has booted (#3634): unrouting turns request
  // interception off, and turned off while the boot was still importing its modules it left three
  // of them never fetched, so the app never mounted.
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  await first().click();
  await expect(page.getByTestId(field)).toHaveValue('Kept over the reload');
  await page.unrouteAll({ behavior: 'ignoreErrors' });

  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

test('a press another screen overtook is refused, writes nothing, and the operator is told', async ({ page }) => {
  test.setTimeout(360_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  const { showId, hosted, output } = await publishScorebug(page, `Stale Press ${Date.now()}`);
  const air = await openAir(page, output);
  const a = await openOperator(page, showId);
  const b = await openOperator(page, showId);

  // A takes the cue; both operators see it on air, and so does air.
  await a.getByTestId('verb-take').click();
  await expect.poll(() => airPlays(air), { timeout: 30_000 }).toBe('1');
  await expect(b.getByTestId('live-cue-chip')).toContainText('on air:', { timeout: 30_000 });

  // A presses Out, and its request is held on the way. While it is held, B re-takes the cue.
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  const answered = holdNextPress(a, released);
  let aSends = 0;
  a.on('request', (r) => {
    if (r.url().includes('/rpc/control_send_seq')) aSends += 1;
  });
  await a.getByTestId('verb-out').click();
  // A's first attempt is abandoned at 1.5 s and sent again (#2655: an Out is sent until it lands),
  // so whatever A reads next follows an attempt nobody answered.
  await expect.poll(() => aSends, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  await b.getByTestId('verb-retake').click();
  await expect.poll(() => airPlays(air), { timeout: 30_000 }).toBe('2');
  const before = await head(page, hosted);
  expect(before.on, 'B re-took it: on air per the server').toBe(true);

  // A's Out reaches the server now, made on what A saw before B's re-take.
  release();
  const answer = (await answered) as { ok?: boolean; refused?: string } | null;
  expect(answer?.ok, 'the server refused it').toBe(false);
  expect(answer?.refused).toBe('stale');

  // It wrote NOTHING, so no renderer can ever apply it: air stays on B's re-take.
  expect(await rowsAfter(page, hosted, before.seq), 'the refused Out left no row').toEqual(
    expect.not.arrayContaining([expect.objectContaining({ t: 'stop' })]),
  );
  expect((await head(page, hosted)).on).toBe(true);
  await expect.poll(() => airPlays(air), { timeout: 5_000 }).toBe('2');

  // And A is told, in plain words, what is known. A copy of its Out that went unanswered might have
  // landed before B's re-take, as far as A can tell, so A is never told "air did not change"
  // (#2655 R6a): the outcome is unknown until a row says otherwise.
  const aNote = a.getByTestId('production-note');
  await expect(aNote).toContainText('not confirmed (another screen changed it while it was being sent)', { timeout: 15_000 });
  await expect(aNote).not.toContainText('air did not change');
  // A's own page follows the log, so it ends agreeing with air.
  await expect(a.getByTestId('live-cue-chip')).toContainText('on air:', { timeout: 30_000 });

  await Promise.all([a.close(), b.close(), air.close()]);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

test('an Out refused as overtaken stays refused until the page has drawn what overtook it', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  const { showId, hosted } = await publishScorebug(page, `Unseen Retake ${Date.now()}`);
  const a = await openOperator(page, showId);
  // B's log can be cut off: its live frames and its tail reads wait until `resume`.
  let cut = false;
  const waiting: (() => void)[] = [];
  const whenOpen = (run: () => void) => (cut ? void waiting.push(run) : run());
  const b = await openOperator(page, showId, async (tab) => {
    await tab.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((m) => server.send(m));
      server.onMessage((m) => whenOpen(() => ws.send(m)));
    });
    await tab.route('**/rpc/control_tail_seq*', (route) => whenOpen(() => void route.fallback()));
  });
  await a.getByTestId('verb-take').click();
  await expect(b.getByTestId('live-cue-chip')).toContainText('on air:', { timeout: 30_000 });
  const answers: { ok?: boolean; refused?: string }[] = [];
  b.on('response', (r) => {
    if (r.url().includes('/rpc/control_send_seq')) void r.json().then((j) => answers.push(j), () => {});
  });

  // A takes it again while B cannot hear the log. B's Out is refused, and so is the next one: what is
  // on air is not what B has on screen.
  cut = true;
  const before = await head(page, hosted);
  await a.getByTestId('verb-retake').click();
  await expect.poll(async () => (await head(page, hosted)).seq, { timeout: 30_000 }).toBeGreaterThan(before.seq);
  for (const count of [1, 2]) {
    await b.getByTestId('verb-out').click();
    await expect.poll(() => answers.length, { timeout: 15_000 }).toBe(count);
    expect(answers[count - 1]).toMatchObject({ ok: false, refused: 'stale' });
  }
  await expect(b.getByTestId('production-note')).toContainText('air did not change');
  expect((await head(page, hosted)).on).toBe(true);

  // B hears the log again: the Out is made on what B now sees, and goes.
  cut = false;
  for (const run of waiting.splice(0)) run();
  await expect
    .poll(async () => {
      await b.getByTestId('verb-out').click({ timeout: 2_000 }).catch(() => {});
      return (await head(page, hosted)).on;
    }, { timeout: 30_000 })
    .toBe(false);

  await Promise.all([a.close(), b.close()]);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

// A FOLDER'S WAITING MEMBER AND ANOTHER PAGE'S OUT (#4862): the delayed graphic waits in the page that
// pressed Take, so an Out or All out on another page has to reach it there, and hold when it does not.
test("Out or All out on another page also stops a folder's delayed graphic, and a new Take right after still airs", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  const LATE = 'Hairline';
  const DELAY = 4_000;
  const { showId, hosted } = await publishScorebug(page, `Folder Out ${Date.now()}`, async (id) => {
    await addCatalogGraphic(page, id, LATE);
    const refused = await page.evaluate(async ({ id, delay }) => {
      const { addFolderFromSelection, loadShows, setCueDelay, setFolderMode } = await __noacgImport('/src/model/shows.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const cues = loadShows().find((x) => x.id === id)!.cues!;
      const made = addFolderFromSelection(id, cues.map((c) => c.id), 'Opening');
      const error = setFolderMode(id, made.folderId!, 'together').error ?? setCueDelay(id, cues[1].id, delay).error;
      await commitDurableWrites();
      await new Promise((r) => setTimeout(r));
      return error ?? null;
    }, { id, delay: DELAY });
    expect(refused).toBeNull();
  });
  let cut = false;
  const waiting: (() => void)[] = [];
  const whenOpen = (run: () => void) => (cut ? void waiting.push(run) : run());
  const a = await openOperator(page, showId, async (tab) => {
    await tab.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((m) => server.send(m));
      server.onMessage((m) => whenOpen(() => ws.send(m)));
    });
    await tab.route('**/rpc/control_tail_seq*', (route) => whenOpen(() => void route.fallback()));
  });
  const b = await openOperator(page, showId);
  for (const op of [a, b]) await op.getByTestId('select-folder').first().click();
  const late = async () => (await head(page, hosted, LATE)).on ?? false;
  const first = async () => (await head(page, hosted)).on ?? false;
  /** Every answer A's sends of the late graphic got. */
  const answers: { ok?: boolean; refused?: string }[] = [];
  a.on('response', (r) => {
    if (r.url().includes('/rpc/control_send_seq') && r.request().postData()?.includes(LATE)) void r.json().then((j) => answers.push(j), () => {});
  });
  /** A takes the folder; B sees its first graphic on. */
  const take = async () => {
    await a.getByTestId('verb-take').click();
    await expect.poll(first, { timeout: 10_000 }).toBe(true);
    await expect(b.getByTestId('live-cue-chip')).toContainText('on air:', { timeout: 10_000 });
  };

  // A hears B's Out of the folder: its waiting graphic is not sent at all.
  await take();
  await b.getByTestId('verb-out').click();
  await expect(a.getByTestId('production-note')).toContainText('another screen took it off, so', { timeout: DELAY });
  await a.waitForTimeout(DELAY);
  expect(answers, 'A sent nothing of it').toEqual([]);
  expect([await first(), await late()]).toEqual([false, false]);

  // A cannot hear B's All out: its graphic is sent when due, and the server refuses it. It stays off
  // once A hears the log again.
  await take();
  cut = true;
  await b.getByTestId('verb-out-all').click();
  await expect.poll(first, { timeout: 10_000 }).toBe(false);
  await expect.poll(() => answers.length, { timeout: DELAY + 10_000 }).toBeGreaterThan(0);
  expect(answers[0]).toMatchObject({ ok: false, refused: 'stale' });
  cut = false;
  for (const run of waiting.splice(0)) run();
  await expect(a.getByTestId('live-cue-chip')).toContainText('nothing on air', { timeout: 30_000 });
  await a.waitForTimeout(2_000);
  expect([await first(), await late()]).toEqual([false, false]);

  // A new Take of the folder on B, right after its own Out: both graphics air and stay.
  await take();
  await b.getByTestId('verb-out').click();
  await expect(b.getByTestId('verb-take')).toBeEnabled();
  await b.getByTestId('verb-take').click();
  await expect.poll(late, { timeout: DELAY + 10_000 }).toBe(true);
  await a.waitForTimeout(1_000);
  expect([await first(), await late()]).toEqual([true, true]);

  await Promise.all([a.close(), b.close()]);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

test("another screen's Out read together with this page's own Take stands, whatever the late answer says (#4565)", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  const { showId, hosted } = await publishScorebug(page, `Late Answer ${Date.now()}`);
  // A loses the frame of its own Take, so the next one has it read the log: both rows come at once.
  let deaf = false;
  const a = await openOperator(page, showId, (tab) =>
    tab.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((m) => server.send(m));
      server.onMessage((m) => {
        if (!deaf) ws.send(m);
      });
    }),
  );
  const b = await openOperator(page, showId);
  // Every answer to A is held; the server has each press at once.
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  await a.route('**/rest/v1/rpc/control_send_seq', async (route: Route) => {
    const response = await route.fetch().catch(() => null);
    await released;
    if (response) await route.fulfill({ response }).catch(() => {});
  });
  const chip = a.getByTestId('live-cue-chip');
  deaf = true;
  await a.getByTestId('verb-take').click();
  await expect(chip).toContainText('on air:');
  await expect(b.getByTestId('live-cue-chip')).toContainText('on air:', { timeout: 30_000 });
  deaf = false;
  await b.getByTestId('verb-out').click();
  await expect.poll(async () => (await head(page, hosted)).on, { timeout: 30_000 }).toBe(false);
  await expect(chip).not.toContainText('on air:', { timeout: 40_000 });
  release();
  // The answer settles in the same second; on air would come back with it.
  await a.waitForTimeout(1_000);
  await expect(chip).not.toContainText('on air:');

  await Promise.all([a.close(), b.close()]);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

test("a press meant for the Take button as it stood before another screen turned it does nothing, and says why (#4835)", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  const { showId, hosted } = await publishScorebug(page, `Two Presses ${Date.now()}`);
  const a = await openOperator(page, showId);
  const b = await openOperator(page, showId);
  const on = async () => (await head(page, hosted)).on === true;
  /** B presses 60 ms after its button turned: a click, or SPACE. */
  const pressAsItTurns = (how: 'click' | 'space') =>
    b.getByTestId('verb-take').evaluate((button, how) => new Promise<void>((done) => {
      const was = button.textContent;
      const seen = new MutationObserver(() => {
        if (button.textContent === was) return;
        seen.disconnect();
        setTimeout(() => {
          if (how === 'click') (button as HTMLElement).click();
          else document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
          done();
        }, 60);
      });
      seen.observe(button, { childList: true, subtree: true, characterData: true });
    }), how);

  // Both mean to take the cue, and A is first.
  let pressed = pressAsItTurns('click');
  await a.getByTestId('verb-take').click();
  await pressed;
  await expect(b.getByTestId('production-note')).toContainText('had just gone on air');
  await b.waitForTimeout(1_500);
  expect(await on(), 'the cue stays on air').toBe(true);
  await expect(b.getByTestId('live-cue-chip')).toContainText('on air:');

  // Both mean to take it off, and A is first: B's SPACE does not put it back.
  pressed = pressAsItTurns('space');
  await a.getByTestId('verb-take').click();
  await pressed;
  await expect(b.getByTestId('production-note')).toContainText('had just changed back to Take');
  await b.waitForTimeout(1_500);
  expect(await on(), 'the cue stays off air').toBe(false);

  // B's own Take and, at once, its own Take off go, and so does Out as A's Take turns the button.
  await b.getByTestId('verb-take').click();
  await expect(b.getByTestId('live-cue-chip')).toContainText('on air:');
  await b.waitForTimeout(450);
  await b.getByTestId('verb-take').click();
  await expect(b.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await expect.poll(on, { timeout: 30_000 }).toBe(false);
  // B's Take off turned A's button too, so A presses once that is past.
  await a.waitForTimeout(1_500);
  const out = b.getByTestId('verb-out').evaluate((button) => new Promise<void>((done) => {
    const wait = setInterval(() => {
      if ((button as HTMLButtonElement).disabled) return;
      clearInterval(wait);
      (button as HTMLElement).click();
      done();
    }, 10);
  }));
  await a.getByTestId('verb-take').click();
  await out;
  await expect(b.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await expect.poll(on, { timeout: 30_000 }).toBe(false);

  await Promise.all([a.close(), b.close()]);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

test('a Take held on its way arrives after the Out, is left out, and never airs', async ({ page }) => {
  test.setTimeout(360_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  const { showId, hosted, output } = await publishScorebug(page, `Late Take ${Date.now()}`);
  const air = await openAir(page, output);
  const op = await openOperator(page, showId);
  await expect.poll(() => airPlays(air), { timeout: 30_000 }).toBe('0');

  // The Take is held 6 s on its way, every attempt of it (a slow uplink, a queue in front of the
  // database); the operator presses Out 1.5 s after the Take, as in the measured case.
  const answered = holdNextPress(op, new Promise((r) => setTimeout(r, 6_000)));
  await op.getByTestId('verb-take').click();
  await op.waitForTimeout(1_500);
  await op.getByTestId('verb-out').click();
  await expect(op.getByTestId('live-cue-chip')).toContainText('nothing on air', { timeout: 30_000 });
  const afterOut = await head(page, hosted);

  // The held Take reaches the server after the Out: it is the page's own EARLIER press on the
  // graphic, so the graphic is left as the Out left it (`skipped`), and it writes nothing.
  const answer = (await answered) as { ok?: boolean; skipped?: string[] } | null;
  expect(answer?.ok).toBe(true);
  expect(answer?.skipped).toEqual([GRAPHIC]);
  expect(await rowsAfter(page, hosted, afterOut.seq)).toEqual(expect.not.arrayContaining([expect.objectContaining({ t: 'play' })]));
  expect((await head(page, hosted)).on).not.toBe(true);

  // Air never played it, and the operator's page still says what air shows: the operator's last
  // press is what stands, so the refusal itself needs no sentence.
  await op.waitForTimeout(3_000);
  expect(await airPlays(air)).toBe('0');
  await expect(op.getByTestId('live-cue-chip')).toContainText('nothing on air');
  expect((await op.getByTestId('production-note').allInnerTexts()).join(' ')).not.toContain('changed from another screen');

  await Promise.all([op.close(), air.close()]);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

// ONE REFUSED RESOLVE NO LONGER COSTS A PAGE ITS ORDER (#1697). Any answered error on the first
// resolve used to put the operator page on today's road, by row id, for the rest of its life, where
// nothing orders a graphic's sends: the held Take below then committed after the Out and aired. The
// page now asks again (failedSends.ts `seqRoadVerdict`) and stays on the numbered road.
// On the old rule the page sends by row id, and the sendsInOrder check below fails.
test('an operator page whose first resolves are refused stays on the numbered road, and a held Take never airs over the later Out', async ({ page }) => {
  test.setTimeout(360_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  const { showId, hosted, output } = await publishScorebug(page, `Refused Resolve ${Date.now()}`);
  const air = await openAir(page, output);
  const resolves = { refused: 0, through: 0 };
  const op = await openOperator(page, showId, (op) =>
    op.route('**/rest/v1/rpc/control_show_resolve', (route) => {
      // The first TWO: a dev build mounts the page twice, so two resolves can leave at once, and an
      // unrefused second one would rescue a page that gave up on the first.
      if (resolves.refused >= 2) {
        resolves.through += 1;
        return route.continue();
      }
      resolves.refused += 1;
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'XX000', details: null, hint: null, message: 'internal error' }),
      });
    }),
  );
  expect(resolves.refused, 'the first resolves were refused').toBe(2);
  expect(resolves.through, 'and the page asked again').toBeGreaterThan(0);
  expect(await op.evaluate(async (slug) => (await __noacgImport('/src/control/hostedControl.ts')).sendsInOrder(slug), hosted), 'on the numbered road').toBe(true);
  await expect(op.getByTestId('unordered-sends')).toHaveCount(0);
  await expect.poll(() => airPlays(air), { timeout: 30_000 }).toBe('0');

  // The Take is held 6 s on its way, every attempt of it; the operator presses Out 1.5 s later.
  const answered = holdNextPress(op, new Promise((r) => setTimeout(r, 6_000)));
  await op.getByTestId('verb-take').click();
  await op.waitForTimeout(1_500);
  await op.getByTestId('verb-out').click();
  await expect(op.getByTestId('live-cue-chip')).toContainText('nothing on air', { timeout: 30_000 });
  const afterOut = await head(page, hosted);

  // The held Take arrives after the Out: the graphic is left as the Out left it, and nothing airs.
  const answer = (await answered) as { ok?: boolean; skipped?: string[] } | null;
  expect(answer?.skipped).toEqual([GRAPHIC]);
  expect(await rowsAfter(page, hosted, afterOut.seq)).toEqual(expect.not.arrayContaining([expect.objectContaining({ t: 'play' })]));
  await op.waitForTimeout(3_000);
  expect(await airPlays(air)).toBe('0');
  await expect(op.getByTestId('live-cue-chip')).toContainText('nothing on air');

  await op.unrouteAll({ behavior: 'ignoreErrors' });
  await Promise.all([op.close(), air.close()]);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

// ONE PRESS, SEVERAL BATCHES (reviews 2 and 3). A verb that leaves as batches is numbered and
// based at the press (hostedControl.ts `sendControlVerbs`), so a press the operator makes while an
// earlier batch is on its way is LATER than the batches after it: the server leaves that graphic as
// the later press left it (per graphic, `skipped`), the batch's other graphics still apply, and the
// page's own monitor leaves it alone too. And nothing the page pressed before its own All out airs
// after it (the panic mark). Driven through the page's own send module, so the numbers are the
// page's; the graphics are names only (the send checks the verb, not the rundown).
// Mutation-tested: numbered as each batch leaves, the All out's second batch took the re-Take off.
test('a press of several batches never undoes a later press, and nothing pressed before All out airs after it', async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  const { showId, hosted } = await publishScorebug(page, `Two Batches ${Date.now()}`);
  const op = await openOperator(page, showId);

  /** Hold every attempt of the first send `matches` picks (by its press number) until the page
   *  calls `__releaseHeld()`, then deliver each to the server from here. */
  type SendBody = { p_items?: { graphic?: string; msg?: { t?: string } }[]; p_sender?: { press?: unknown; all_out?: boolean } };
  const releases: (() => void)[] = [];
  await op.exposeFunction('__releaseHeld', () => releases.shift()?.());
  const holdFirst = async (matches: (body: SendBody) => boolean) => {
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let heldPress: unknown;
    await op.route('**/rest/v1/rpc/control_send_seq', async (route: Route) => {
      const body = route.request().postDataJSON() as SendBody | null;
      if (heldPress === undefined && body && matches(body)) heldPress = body.p_sender?.press;
      if (heldPress === undefined || body?.p_sender?.press !== heldPress) return route.continue();
      await released;
      const response = await route.fetch().catch(() => null);
      if (response) await route.fulfill({ response }).catch(() => {});
    });
    releases.push(release);
  };
  const onAir = (graphics: string[]) =>
    op.evaluate(
      async ({ slug, graphics }) => {
        const { sendControlVerbs } = await __noacgImport('/src/control/hostedControl.ts');
        const batches: { graphic: string; msg: { t: 'play' } }[][] = [];
        for (let i = 0; i < graphics.length; i += 8) batches.push(graphics.slice(i, i + 8).map((graphic) => ({ graphic, msg: { t: 'play' } })));
        await sendControlVerbs({ slug, showId: null, batches });
      },
      { slug: hosted, graphics },
    );

  // ── A. All out over five layers leaves as two batches. The first is held; meanwhile the operator
  //    re-takes L5, which is in the second. The page's monitor (an applyHere that records) and air
  //    both keep L5. ──
  const layers = ['L1', 'L2', 'L3', 'L4', 'L5'];
  await onAir(layers);
  await holdFirst((b) => b.p_sender?.all_out === true && !!b.p_items?.some((i) => i.graphic === 'L1'));
  const a = await op.evaluate(
    async ({ slug, layers }) => {
      const { clearAllCueBatches, sendControlVerb, sendControlVerbs } = await __noacgImport('/src/control/hostedControl.ts');
      const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
      const sb = await getSupabase();
      const showId = ((await sb!.rpc('control_show_resolve', { p_slug: slug })).data as { id: string }).id;
      const w = window as unknown as { __releaseHeld: () => Promise<void> };
      const monitor: string[] = [];
      const applyHere = (items: { graphic: string; msg: { t: string } }[]) => monitor.push(...items.map((i) => `${i.graphic}:${i.msg.t}`));
      const allOut = sendControlVerbs({ slug, showId, batches: clearAllCueBatches(layers), allOut: true, applyHere });
      const retake = await sendControlVerb({ slug, showId, items: [{ graphic: 'L5', msg: { t: 'play' } }], applyHere });
      await w.__releaseHeld();
      return { retake, allOut: await allOut, monitor };
    },
    { slug: hosted, layers },
  );
  await op.unrouteAll({ behavior: 'ignoreErrors' });
  expect(a.allOut.skipped, 'the All out left the later Take alone').toEqual(['L5']);
  expect(a.monitor, 'the monitor took the re-Take').toContain('L5:play');
  expect(a.monitor, 'the monitor never took the All out of L5 after it').not.toContain('L5:stop');
  expect(a.monitor).toContain('L1:stop');

  // ── B. An Out of nine graphics (not All out) leaves as three batches. The first is held; the
  //    operator re-takes M6, in the second. Only M6 stays: M5, M7, M8 and M9 go off (review 3
  //    client:F1: the whole second batch used to be refused, losing three Outs). ──
  const nine = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9'];
  await onAir(nine);
  await holdFirst((b) => !b.p_sender?.all_out && !!b.p_items?.some((i) => i.graphic === 'M1' && i.msg?.t === 'stop'));
  const b = await op.evaluate(
    async ({ slug, nine }) => {
      const { clearAllCueBatches, sendControlVerb, sendControlVerbs } = await __noacgImport('/src/control/hostedControl.ts');
      const w = window as unknown as { __releaseHeld: () => Promise<void> };
      const out = sendControlVerbs({ slug, showId: null, batches: clearAllCueBatches(nine) });
      const retake = await sendControlVerb({ slug, showId: null, items: [{ graphic: 'M6', msg: { t: 'play' } }] });
      await w.__releaseHeld();
      return { retake, out: await out };
    },
    { slug: hosted, nine },
  );
  await op.unrouteAll({ behavior: 'ignoreErrors' });
  expect(b.out.skipped, 'the Out left only the re-taken graphic alone').toEqual(['M6']);
  expect(b.out.superseded).toEqual([]);

  // ── C. The panic control (review 2 ordering:F2). H is on air. A press on H is held; a press
  //    {Take G, Update H} queues behind it; an All out of H, which never queues, lands first.
  //    Since #2655 R7a the All out ends both earlier presses as it is pressed: the queued one
  //    never leaves ("sending stopped"), and G never airs after the All out. ──
  await onAir(['H']);
  await holdFirst((b) => !b.p_sender?.all_out && b.p_items?.length === 1 && b.p_items[0].graphic === 'H');
  const c = await op.evaluate(async ({ slug }) => {
    const { clearAllCueBatches, sendControlVerb, sendControlVerbs } = await __noacgImport('/src/control/hostedControl.ts');
    const w = window as unknown as { __releaseHeld: () => Promise<void> };
    const settle = (p: Promise<unknown>) => p.then((v) => v, (e: Error) => ({ error: e.message }));
    const p4 = settle(sendControlVerb({ slug, showId: null, items: [{ graphic: 'H', msg: { t: 'update', data: { f0: 'p4' } } }] }));
    const p5 = settle(
      sendControlVerb({
        slug,
        showId: null,
        items: [
          { graphic: 'G', msg: { t: 'play' } },
          { graphic: 'H', msg: { t: 'update', data: { f0: 'p5' } } },
        ],
      }),
    );
    const allOut = await sendControlVerbs({ slug, showId: null, batches: clearAllCueBatches(['H']), allOut: true });
    await w.__releaseHeld();
    return { p4: await p4, p5: await p5, allOut };
  }, { slug: hosted });
  await op.unrouteAll({ behavior: 'ignoreErrors' });
  expect((c.p5 as { error?: string }).error, 'the press queued before the All out never left').toBe('sending stopped');

  const heads = await page.evaluate(
    async ({ slug }) => {
      const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
      const sb = await getSupabase();
      const { data } = await sb!.rpc('control_show_resolve', { p_slug: slug });
      return ((data as { graphics?: Record<string, { on?: boolean }> } | null)?.graphics ?? {}) as Record<string, { on?: boolean }>;
    },
    { slug: hosted },
  );
  expect(heads.L5?.on, 'A: the Take pressed during the All out stays on air').toBe(true);
  for (const g of ['L1', 'L2', 'L3', 'L4']) expect(heads[g]?.on, `A: ${g} went off`).toBe(false);
  expect(heads.M6?.on, 'B: the re-taken graphic stays on air').toBe(true);
  for (const g of ['M1', 'M2', 'M3', 'M4', 'M5', 'M7', 'M8', 'M9']) expect(heads[g]?.on, `B: ${g} went off`).toBe(false);
  expect(heads.H?.on, 'C: the All out took H off').toBe(false);
  expect(heads.G?.on ?? false, 'C: G never aired after the All out').toBe(false);

  await op.close();
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

/**
 * Stand between one page and Realtime, passing every frame through, with three faults on demand:
 * `refuseFirst(prefix)` answers the first join of a topic starting with `prefix` with an error (a
 * passing failure: a playout box whose network is not up yet, a slow authorisation),
 * `close(prefix)` sends the page a server close of that topic's channel, as Realtime does when a
 * channel exceeds its Presence rate limit, and `dropBroadcasts(prefix, event)` loses every
 * broadcast of that event on such a topic until it is called with an empty prefix.
 */
async function realtimeFaults(page: Page) {
  const faults = { refuse: '' as string, refused: 0, closed: 0, drop: { prefix: '', event: '' }, dropped: 0 };
  /** Is this server message a broadcast `faults.drop` names? Realtime sends a broadcast as text
   *  (`[joinRef, ref, topic, 'broadcast', {event, payload}]`, or the v1 object) or as a binary
   *  frame (kind 4, then the topic's and the event's lengths; realtime-js serializer.js). */
  const dropped = (message: string | Buffer): boolean => {
    const { prefix, event } = faults.drop;
    if (!prefix) return false;
    let topic: unknown;
    let name: unknown;
    if (typeof message === 'string') {
      try {
        const m = JSON.parse(message) as unknown;
        const [, , t, e, payload] = Array.isArray(m)
          ? (m as unknown[])
          : [null, null, (m as { topic?: unknown }).topic, (m as { event?: unknown }).event, (m as { payload?: unknown }).payload];
        if (e !== 'broadcast') return false;
        topic = t;
        name = (payload as { event?: unknown } | null)?.event;
      } catch {
        return false;
      }
    } else {
      if (message.length < 5 || message[0] !== 4) return false;
      const topicEnd = 5 + message[1];
      topic = message.subarray(5, topicEnd).toString('utf8');
      name = message.subarray(topicEnd, topicEnd + message[2]).toString('utf8');
    }
    return typeof topic === 'string' && topic.startsWith(`realtime:${prefix}`) && name === event;
  };
  /** Per joined topic, its join ref and whether the page speaks the array (v2) wire format. */
  const joined = new Map<string, { joinRef: unknown; array: boolean }>();
  let toPage: ((message: string) => void) | null = null;
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
    const server = ws.connectToServer();
    toPage = (message) => ws.send(message);
    ws.onMessage((message) => {
      if (typeof message === 'string') {
        try {
          const m = JSON.parse(message) as unknown;
          const array = Array.isArray(m);
          const [joinRef, ref, topic, event] = array
            ? (m as unknown[])
            : [(m as { join_ref?: unknown }).join_ref, (m as { ref?: unknown }).ref, (m as { topic?: unknown }).topic, (m as { event?: unknown }).event];
          if (event === 'phx_join' && typeof topic === 'string') {
            if (faults.refuse && topic.startsWith(`realtime:${faults.refuse}`)) {
              faults.refuse = '';
              faults.refused += 1;
              const payload = { status: 'error', response: { reason: 'refused once by command-sequence.spec.ts' } };
              ws.send(JSON.stringify(array ? [joinRef, ref, topic, 'phx_reply', payload] : { topic, event: 'phx_reply', payload, ref, join_ref: joinRef }));
              return;
            }
            joined.set(topic, { joinRef, array });
          }
        } catch {
          // not a JSON frame: pass it through
        }
      }
      server.send(message);
    });
    server.onMessage((message) => {
      if (dropped(message)) {
        faults.dropped += 1;
        return;
      }
      ws.send(message);
    });
  });
  return {
    faults,
    dropBroadcasts: (prefix: string, event: string) => {
      faults.drop = { prefix, event };
    },
    refuseFirst: (prefix: string) => {
      faults.refuse = prefix;
    },
    close: (prefix: string) => {
      for (const [topic, { joinRef, array }] of joined) {
        if (!topic.startsWith(`realtime:${prefix}`)) continue;
        const payload = { message: 'Client presence rate limit exceeded' };
        toPage?.(JSON.stringify(array ? [joinRef, null, topic, 'system', payload] : { topic, event: 'system', payload, ref: null, join_ref: joinRef }));
        toPage?.(JSON.stringify(array ? [joinRef, null, topic, 'phx_close', {}] : { topic, event: 'phx_close', payload: {}, ref: null, join_ref: joinRef }));
        joined.delete(topic);
        faults.closed += 1;
      }
    },
  };
}

// On protocol 2 the numbered topic is the renderer's road for commands. A first join that fails
// for a passing reason is asked again within 1 to 5 s (seqFollow.ts `seqJoinRetryDelay`), not on a
// 15 s backoff, which left every Take in between to the 30 s poll (review oldclients:F1).
// Mutation-tested: with the first retry at 15 s, the Take reaches air only after that retry and the
// bound below fails.
test('a renderer whose first numbered join fails joins again within seconds, and a Take reaches air', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  const { showId, output } = await publishScorebug(page, `Join Retry ${Date.now()}`);
  const op = await openOperator(page, showId);

  const air = await page.context().newPage();
  const realtime = await realtimeFaults(air);
  realtime.refuseFirst('seq-');
  await air.goto(`/output?production=${encodeURIComponent(output)}&debug=1`);
  await expect(air.locator('pre')).toContainText('protocol: numbered log', { timeout: 60_000 });
  // The first join was refused, and the renderer says so...
  await expect(air.locator('pre')).toContainText('realtime: NOT JOINED', { timeout: 30_000 });
  // ...and the Take pressed now reaches air within the quick retry and its refill, not the poll.
  const pressedAt = Date.now();
  await op.getByTestId('verb-take').click();
  await expect.poll(() => airPlays(air), { timeout: 20_000 }).toBe('1');
  const tookMs = Date.now() - pressedAt;
  expect(tookMs, 'the Take reached air within the quick retry, not the 15 s backoff or the 30 s poll').toBeLessThan(8_000);
  expect(realtime.faults.refused).toBe(1);
  await expect(air.locator('pre')).toContainText('realtime: following');

  await air.unrouteAll({ behavior: 'ignoreErrors' });
  await Promise.all([op.close(), air.close()]);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

// A FRAME LOST WITH NO LATER ROW (#1802, migration 0109). A follower finds a lost frame from the
// gap in front of the next one, and the last write before a production goes quiet has no next one:
// before 0109 it waited for the 30 s poll, past the 10 s ceiling a bound field is held to. Here the
// renderer loses every `batch` frame from the Take on, so nothing but the database's head
// announcement can tell it, and the Take is pressed just after a tail read, so no poll is near.
// Red without either half: with no announcement, or a renderer that ignores it, the Take airs at the
// poll.
test('a Take whose frame the renderer lost, with nothing after it, airs within the 10 s ceiling', async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  const { showId, output } = await publishScorebug(page, `Lost Frame ${Date.now()}`);
  const op = await openOperator(page, showId);

  const air = await page.context().newPage();
  const realtime = await realtimeFaults(air);
  await air.goto(`/output?production=${encodeURIComponent(output)}&debug=1`);
  await expect(air.locator('pre')).toContainText('protocol: numbered log', { timeout: 60_000 });
  await expect(air.locator('pre')).toContainText('realtime: following', { timeout: 60_000 });
  // A tail read (the join's refill, or failing that a 30 s poll tick): the next tick is then at
  // least 25 s away, so a Take that airs inside 10 s was not brought by the poll.
  await air.waitForRequest(/\/rpc\/control_output_tail_seq\b/, { timeout: 45_000 });

  realtime.dropBroadcasts('seq-', 'batch');
  const pressedAt = Date.now();
  await op.getByTestId('verb-take').click();
  await expect.poll(() => airPlays(air), { timeout: 45_000 }).toBe('1');
  const tookMs = Date.now() - pressedAt;
  realtime.dropBroadcasts('', '');
  expect(realtime.faults.dropped, 'the Take\'s frame was lost on its way to the renderer').toBeGreaterThan(0);
  expect(tookMs, 'the lost Take reached air at the head announcement, not at the 30 s poll').toBeLessThan(10_000);

  await air.unrouteAll({ behavior: 'ignoreErrors' });
  await Promise.all([op.close(), air.close()]);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

// THE COMMAND ROAD DOES NOT SHARE FATE WITH PRESENCE (design D-s). Measured with the two on one
// channel: Realtime closed it 25 to 27 s after it opened ("Client presence rate limit exceeded"),
// and a third of the Takes pressed before it joined again never played. Here the renderer's
// Presence channel is closed by the server mid-burst; every Take still airs within a second or two
// of its press, because the numbered frames are on `seq-<show>`, which nothing closed.
test('a Presence channel closed by the server mid-burst costs the renderer no Take', async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  const { showId, output } = await publishScorebug(page, `Presence Close ${Date.now()}`);
  const op = await openOperator(page, showId);

  const air = await page.context().newPage();
  const realtime = await realtimeFaults(air);
  await air.goto(`/output?production=${encodeURIComponent(output)}&debug=1`);
  const debug = air.locator('pre');
  await expect(debug).toContainText('protocol: numbered log', { timeout: 60_000 });
  await expect(debug).toContainText('realtime: following', { timeout: 60_000 });
  await expect(debug).toContainText('presence: announced on the live topic', { timeout: 30_000 });

  // Every attempt the operator page makes at sending a press, so a late Take says which half was
  // late: the send (an attempt abandoned at 1.5 s and sent again, failedSends.ts) or the road
  // to air. Seen once locally on a stack just started: Take 1 at 2040 and 2080 ms, the
  // abandon-and-resend signature, but never again in 23 runs with this record on.
  const sends: string[] = [];
  const sentAt = new Map<object, number>();
  let markedAt = Date.now();
  const attempt = (request: object, outcome: string) => {
    const at = sentAt.get(request);
    if (at !== undefined) sends.push(`+${at - markedAt}ms ${outcome} after ${Date.now() - at}ms`);
  };
  op.on('request', (r) => {
    if (r.url().includes('/rpc/control_send_seq')) sentAt.set(r, Date.now());
  });
  op.on('requestfinished', (r) => attempt(r, 'answered'));
  op.on('requestfailed', (r) => attempt(r, `failed (${r.failure()?.errorText})`));
  // Take and Out, 800 ms apart, five Takes; the Presence channel is closed after the first.
  const late: number[] = [];
  for (let take = 1; take <= 5; take += 1) {
    const pressedAt = (markedAt = Date.now());
    sends.push(`Take ${take}:`);
    await op.getByTestId('verb-take').click();
    await expect.poll(() => airPlays(air), { timeout: 30_000 }).toBe(String(take));
    late.push(Date.now() - pressedAt);
    if (take === 1) {
      realtime.close('live-');
      await expect(debug).toContainText('presence: NOT JOINED', { timeout: 10_000 });
    }
    await op.waitForTimeout(800);
    markedAt = Date.now();
    sends.push('Out:');
    await op.getByTestId('verb-out').click();
    await op.waitForTimeout(800);
  }
  expect(realtime.faults.closed, 'the Presence channel was closed').toBe(1);
  // Every Take aired within 2 s of its press (a quiet Take is well under 0.5 s here).
  expect(Math.max(...late), `press to air per Take: ${late.join(', ')} ms; sends: ${sends.join(' ')}`).toBeLessThan(2_000);
  await expect(debug).toContainText('realtime: following');

  await air.unrouteAll({ behavior: 'ignoreErrors' });
  await Promise.all([op.close(), air.close()]);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

// A RENDERER IS NEVER LEFT DARK BY THE NEW RESOLVE (review 2 oldclients:F2; design D-u). The
// protocol-2 resolve reads more than today's, and a statement timeout on it used to be retried
// forever. Here every protocol-2 resolve answers the timeout PostgREST gives (57014): after three
// in a row the renderer boots on today's resolve, follows by row id, and airs the Take.
test('a renderer whose new resolve keeps timing out boots on today\'s road and airs', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  const { showId, output } = await publishScorebug(page, `Resolve Timeout ${Date.now()}`);
  const op = await openOperator(page, showId);
  await op.getByTestId('verb-take').click();

  const air = await page.context().newPage();
  let timedOut = 0;
  await air.route(/\/rest\/v1\/rpc\/control_output_resolve(\?|$)/, (route) => {
    timedOut += 1;
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ code: '57014', details: null, hint: null, message: 'canceling statement due to statement timeout' }),
    });
  });
  await air.goto(`/output?production=${encodeURIComponent(output)}&debug=1`);
  await expect(air.locator('pre')).toContainText('protocol: row id (proto 1)', { timeout: 60_000 });
  await expect.poll(() => airPlays(air), { timeout: 30_000 }).toBe('1');
  expect(timedOut, 'it gave the new resolve three tries, no more').toBe(3);

  await air.unrouteAll({ behavior: 'ignoreErrors' });
  await Promise.all([op.close(), air.close()]);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

// A PRESS SENT UNTIL IT LANDS NEVER AIRS TWICE (#2655 R4,
// docs/work-specs/live-publishing/evidence/fix-2655.md "R4, the proof"). The page now sends a Take
// or an Out again for as long as the server does not answer, so copies of one press can reach
// control_send_seq long after the original landed: after the page stopped waiting for it, and
// after the head's `recent` list (the last 64 presses) has forgotten it. Driven at the RPC, as a
// page sends it, so each case is exact: every copy is answered as a duplicate or refused, and the
// log holds the press's rows once. "Racing itself" is two copies sent together after the original
// landed; a copy racing the original itself is serialised by the head lock (R4 proof, point 1).
test('a copy of a held press never writes again: after it landed, after `recent` forgot it, and racing itself', async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  test.skip(!(await hasSequenceRoad(page)), 'this server has not applied 0071 (the sequence road); see expected-run.json');
  await clearPublishedShows(page);
  const { hosted } = await publishScorebug(page, `Held Copies ${Date.now()}`);

  const result = await page.evaluate(async (slug) => {
    const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
    const { hostedControlTailSeq } = await __noacgImport('/src/control/hostedControl.ts');
    const sb = (await getSupabase())!;
    type Head = Record<string, { rev?: number; by?: string; press?: number }>;
    const resolve = async () => (await sb.rpc('control_show_resolve', { p_slug: slug })).data as { epoch: string; graphics?: Head };
    let { epoch } = await resolve();
    const S = crypto.randomUUID();
    const OTHER = crypto.randomUUID();
    let otherPress = 0;
    const press = async (id: string, n: number, items: { graphic: string; msg: Record<string, unknown> }[]) => {
      const head = (await resolve()).graphics ?? {};
      const base = Object.fromEntries([...new Set(items.map((i) => i.graphic))].map((g) => [g, head[g]?.rev ?? 0]));
      return { id, press: n, epoch, base, items };
    };
    const send = async (p: { id: string; press: number; epoch: string; base: Record<string, number>; items: unknown[] }) => {
      const { data, error } = await sb.rpc('control_send_seq', { p_slug: slug, p_items: p.items, p_sender: { id: p.id, press: p.press, epoch: p.epoch, base: p.base } });
      if (error) throw new Error(`${error.code} ${error.message}`);
      return data as { ok: boolean; duplicate?: boolean; refused?: string; graphics?: Head; head?: { graphics?: Head } };
    };
    const take = (graphic: string, oid: string) => [
      { graphic, msg: { t: 'update', data: { n: oid }, oid } },
      { graphic, msg: { t: 'play', oid: `${oid}-play` } },
    ];
    /** 65 presses of another page on other graphics, paced under the burst cap: `recent` forgets. */
    const roll = async (tag: string) => {
      for (let k = 0; k < 65; k += 1) {
        otherPress += 1;
        const answer = await send(await press(OTHER, otherPress, [{ graphic: `${tag}${k}`, msg: { t: 'play', oid: `${tag}-${k}-${crypto.randomUUID()}` } }]));
        if (!answer.ok) throw new Error(`roll press refused: ${JSON.stringify(answer)}`);
        await new Promise((r) => setTimeout(r, 130));
      }
    };
    const rowsWith = async (oid: string) => {
      let after = 0;
      let count = 0;
      for (;;) {
        const tail = await hostedControlTailSeq(slug, after, epoch);
        const rows = tail?.rows ?? [];
        if (rows.length === 0) return count;
        count += rows.filter((r) => (r.msg as { oid?: string }).oid === oid).length;
        after = rows[rows.length - 1].seq;
      }
    };

    // ── 1. The original lands; its copy later, after `recent` forgot it, is a duplicate. ──
    const p1 = await press(S, 1, take('G', 'o1'));
    const first = await send(p1);
    epoch = (await resolve()).epoch;
    const racing = await Promise.all([send(p1), send(p1)]);
    await roll('r1-');
    const late1 = await send(p1);

    // ── 2. A press on two graphics, one of them pressed again by the same page since. ──
    const p2 = await press(S, 2, [...take('H', 'o2'), ...take('J', 'o2j')]);
    await send(p2);
    await send(await press(S, 3, take('J', 'o3')));
    await roll('r2-');
    const late2 = await send(p2);

    // ── 3. Another screen took the graphic since. ──
    const p4 = await press(S, 4, take('K', 'o4'));
    await send(p4);
    otherPress += 1;
    await send(await press(OTHER, otherPress, take('K', 'other-k')));
    await roll('r3-');
    const late4 = await send(p4);

    return {
      first,
      racing,
      late1,
      late2,
      late4,
      rows: { o1: await rowsWith('o1'), o2: await rowsWith('o2'), o2j: await rowsWith('o2j'), o4: await rowsWith('o4') },
      S,
    };
  }, hosted);

  expect(result.first.ok, 'the original lands').toBe(true);
  for (const copy of result.racing) expect(copy.ok && copy.duplicate, 'a copy racing the landing is a duplicate').toBe(true);
  expect(result.late1.ok && result.late1.duplicate, 'after `recent` forgot it, the head still knows it: a duplicate').toBe(true);
  // A mix of this page's later press and this press: refused, and the page reads it as landed (R6a).
  expect(result.late2.ok).toBe(false);
  expect(result.late2.graphics?.H).toMatchObject({ by: result.S, press: 2 });
  expect(result.late2.graphics?.J).toMatchObject({ by: result.S, press: 3 });
  // Another screen's later press: refused as stale, nothing written.
  expect(result.late4).toMatchObject({ ok: false, refused: 'stale' });
  // THE CLAIM: every press's rows are in the log once.
  expect(result.rows).toEqual({ o1: 1, o2: 1, o2j: 1, o4: 1 });

  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

// ONE PRODUCTION'S LOG, READ ON ITS OWN (#1698, migration 0136). Row ids are one sequence across
// every production, so the action log's history read before this ("the rows after this
// production's head minus 400") lost this production's earlier rows whenever another production
// wrote 400 rows in between. And a read that failed answered [], which a reopened page took for
// "nothing happened". Two productions are made directly (no publish needed for a log), their rows
// written through the renderer's report road, which has no burst cap.
test('the history and the recovery reads are this production\'s own log, and a failed read is not an empty one (#1698)', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  const made = await page.evaluate(async () => {
    const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
    const sb = (await getSupabase())!;
    const { data, error } = await sb
      .from('control_shows')
      .insert([{ id: crypto.randomUUID(), title: '1698 A' }, { id: crypto.randomUUID(), title: '1698 B' }])
      .select('id, slug, output_slug, title');
    if (error) throw new Error(`${error.code} ${error.message}`);
    const rows = data as { id: string; slug: string; output_slug: string; title: string }[];
    return { a: rows.find((r) => r.title.endsWith('A'))!, b: rows.find((r) => r.title.endsWith('B'))! };
  });
  try {
    const read = await page.evaluate(async ({ a, b }) => {
      const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
      const { hostedControlHistory, hostedControlTail, readControlLog } = await __noacgImport('/src/control/hostedControl.ts');
      const { LOG_HISTORY_SPAN } = await __noacgImport('/src/control/sessionWire.ts');
      const sb = (await getSupabase())!;
      const report = async (output: string, graphic: string, n: number) => {
        const { error } = await sb.rpc('control_output_report_seq', { p_output_slug: output, p_graphic: graphic, p_data: { n }, p_state: null, p_seq: null, p_event: null, p_epoch: null });
        if (error) throw new Error(`${error.code} ${error.message}`);
      };
      for (let n = 0; n < 3; n += 1) await report(a.output_slug, 'A', n);
      // One after another: reports of one production wait for the same row, each for a second at most, and nothing
      // here sends a refused one again.
      for (let n = 0; n < LOG_HISTORY_SPAN + 50; n += 1) await report(b.output_slug, 'B', n);
      await report(a.output_slug, 'A', 3);
      const head = (await readControlLog(a.slug, { after: 0 }))?.head ?? 0;
      const named = (rows: { graphic: string; msg: unknown }[]) => rows.map((r) => `${r.graphic}${(r.msg as { data?: { n?: number } }).data?.n}`);
      return {
        history: named(await hostedControlHistory(a.slug, head, LOG_HISTORY_SPAN)),
        // The read this replaced, kept here as the evidence: the window of ids behind A's head.
        oldWindow: named((await hostedControlTail(a.slug, Math.max(0, head - LOG_HISTORY_SPAN))) ?? []),
        gone: await readControlLog(`${a.slug}-gone`, { after: 0 }),
      };
    }, made);
    expect(read.history, 'the history is this production\'s newest rows, whatever the others wrote').toEqual(['A0', 'A1', 'A2', 'A3']);
    expect(read.oldWindow, 'the old window lost A\'s earlier rows to B\'s').toEqual(['A3']);
    expect(read.gone, 'no production with that slug is not known, never an empty log').toBeNull();

    // A read that fails is not known: null, where the old tail answered [].
    await page.route(/\/rest\/v1\/rpc\/control_log_read(\?|$)/, (route) => route.abort('failed'));
    const failed = await page.evaluate(async (slug) => {
      const { hostedControlTail, readControlLog } = await __noacgImport('/src/control/hostedControl.ts');
      return { tail: await hostedControlTail(slug, 0), page: await readControlLog(slug, { after: 0 }) };
    }, made.a.slug);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    expect(failed).toEqual({ tail: null, page: null });

    // A server without 0136 (post-land holds a live-path file while a production is on air): the
    // page reads control_tail's real answer instead, and asks the missing function once.
    let probes = 0;
    await page.route(/\/rest\/v1\/rpc\/control_log_read(\?|$)/, (route) => {
      probes += 1;
      return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST202', details: null, hint: null, message: 'Could not find the function public.control_log_read' }) });
    });
    await page.reload();
    await page.waitForFunction(() => typeof (window as unknown as { __noacgImport?: unknown }).__noacgImport === 'function');
    const older = await page.evaluate(async (slug) => {
      const { hostedControlTail, readControlLog } = await __noacgImport('/src/control/hostedControl.ts');
      const rows = (await hostedControlTail(slug, 0)) ?? [];
      const again = await readControlLog(slug, { after: 0 });
      const newest = await readControlLog(slug, { after: null });
      return { rows: rows.map((r) => r.graphic), again: again?.rows.length ?? null, head: again?.head, newest };
    }, made.a.slug);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    expect(older, 'read through control_tail: head unknown, and no newest-rows read there').toEqual({ rows: ['A', 'A', 'A', 'A'], again: 4, head: null, newest: null });
    expect(probes, 'the missing function is asked once').toBe(1);
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.evaluate(async (ids) => {
      const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
      await (await getSupabase())!.from('control_shows').delete().in('id', ids);
    }, [made.a.id, made.b.id]);
  }
});

// A GOAL THAT CAME LATE IS OVER (#5017): the output shows its score and plays nothing, whether a read
// of the log brings it or a connection that stood still lets its old frame go. Its rules are
// scripts/output-lateness.test.mjs.
test('a goal pressed while the output had no connection shows its score there without its animation; the next one plays', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const { output } = await publishHomeIce(page);
  let holding = false;
  const kept: (() => void)[] = [];
  const air = await openOutput(browser, output, (tab) =>
    tab.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
      const server = ws.connectToServer();
      server.onMessage((message) => (holding ? void kept.push(() => ws.send(message)) : ws.send(message)));
    }),
  );
  await page.getByTestId('cue-list').locator('.pd-cue', { hasText: SCORE }).first().click();
  await page.getByTestId('verb-take').click();
  const goal = page.getByTestId('live-stack').getByRole('button', { name: 'Goal NPI' });
  await expect(goal).toBeEnabled({ timeout: 30_000 });
  await expect.poll(() => scoreOn(air)).toBe('0');
  await air.waitForTimeout(3_000);
  // Every frame of the scoreboard on which something of its own moves.
  const board = await (async () => { for (const f of air.frames()) if (await f.locator('#much1').count()) return f; throw new Error('no scoreboard'); })();
  await board.evaluate(() => {
    const w = window as unknown as { moved: number; gsap: { globalTimeline: { getChildren: (nested: boolean, tweens: boolean, timelines: boolean) => { isActive: () => boolean; repeat: () => number }[] } } };
    w.moved = 0;
    (function look() {
      if (w.gsap.globalTimeline.getChildren(true, true, false).some((t) => t.isActive() && t.repeat() >= 0)) w.moved += 1;
      requestAnimationFrame(look);
    })();
  });
  const moved = async () => { await air.waitForTimeout(3_000); return board.evaluate(() => { const w = window as unknown as { moved: number }; const n = w.moved; w.moved = 0; return n; }); };
  expect(await moved()).toBe(0);
  await goal.click();
  await expect.poll(() => scoreOn(air)).toBe('1');
  expect(await moved(), 'a goal plays').toBeGreaterThan(20);

  // The connection stands still, and lets the old frames go.
  holding = true;
  await air.route('**/rest/v1/rpc/control_output_tail_seq', (route) => route.abort());
  await goal.click();
  await air.waitForTimeout(9_000);
  expect(await scoreOn(air)).toBe('1');
  await moved();
  holding = false;
  for (const send of kept.splice(0)) send();
  await expect.poll(() => scoreOn(air)).toBe('2');
  expect(await moved(), 'an old frame').toBeLessThan(5);

  // The frames are lost, and a read brings the goal.
  holding = true;
  await goal.click();
  await air.waitForTimeout(9_000);
  kept.length = 0;
  await moved();
  await air.unrouteAll({ behavior: 'ignoreErrors' });
  holding = false;
  await expect.poll(() => scoreOn(air), { timeout: 45_000 }).toBe('3');
  expect(await moved(), 'an old goal that was read').toBeLessThan(5);

  // A lost frame can have been the socket's heartbeat: the output may join again first.
  await expect.poll(() => air.evaluate(() => (window as ReadyWindow).__noacgLive?.entry().log ?? null), { timeout: 60_000 }).toBe(true);
  await air.waitForTimeout(2_000);
  await goal.click();
  await expect.poll(() => scoreOn(air)).toBe('4');
  expect(await moved(), 'the next goal plays').toBeGreaterThan(20);
  await air.context().close();
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});
