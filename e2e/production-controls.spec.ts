// covers: src/control/**, src/templates/quiz/**
// covers: src/templates/{scoreboards/**,types/{sportsBugs.ts,scoreboard.ts}}
// covers: src/components/playoutKeys.ts, src/control/keyOwner.ts, src/components/{home,save}/**
// covers: src/components/{ExportWindow,ExportSurface}.tsx
// covers: src/components/{editorFoundation/EditorFoundation,save/{SaveControls,SaveDialogs}}.tsx
// covers: src/control/airState.ts, src/control/sessionWire.ts
// covers: src/control/graphicVerbs.ts, src/control/verbDispatch.ts, src/control/verbView.ts
// covers: src/control/cueDraft.ts, src/control/selfClear.ts
// covers: src/control/liveControls.ts, src/components/home/LiveControls.tsx, src/model/profile.ts
// covers: src/components/home/CueAdjust.tsx, src/control/cueAdjust.ts, src/control/adjustGeometry.ts, src/model/adjust.ts
// covers: src/components/home/ProductionLook.tsx, src/control/productionLook.ts
// focus
// critical: production-playout

import { test, expect, type Locator, type Page, type Route } from '@playwright/test';
import { standInBackendConfig } from './_backend';
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { addCatalogGraphic, bootstrapGraphic, openProductionWithCurrent, openExportWindow, openWorkingGraphicInEditor } from './_create';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { takeSettled } from './_takeSettled';
import { quietRpcBody } from './_quietLog';
import { relayServe, routeOrigin } from './_relay';
import { letPass, playFor } from './_clock';

// The production page's GRAPHIC ACTIONS block (docs/PLAYOUT_DASHBOARD.md §8): the machine's
// ⚡ buttons rendered from the metadata that travels inside the template, greyed by the
// structural guard, with the state chip naming what the greying is judged against. All of it
// offline — the verbs drive the local PROGRAM monitor, which is the same renderer the
// published output runs, so what these specs prove is what airs.

/** Create the current editor graphic's production and land on its page. */
async function productionFor(page: Page, name: string): Promise<void> {
  await openProductionWithCurrent(page, name);
}

test('the production page re-asks for machine state, so a change it did not cause still reaches the chip', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'Arena Quiz' });
  await productionFor(page, 'Quiz Night');

  const chip = page.getByTestId('machine-state-chip');
  await page.getByTestId('verb-take').click();
  await expect(chip).toHaveText('Question');

  // DRIVE THE MACHINE BEHIND THE PAGE'S BACK. The stage posts one `{cmd:'state'}` after each
  // command it applies, so the page's picture of the machine is only ever as fresh as its own
  // last command. Anything that moves the graphic WITHOUT going through this page — a timer
  // arrow firing in the runtime, another operator's device driving the shared log, or simply a
  // reply that lost the race with the entrance it was asking about — leaves the chip stale,
  // and the ⚡ buttons are greyed against that same stale state (`isEventLegal`).
  //
  // The /output renderer has re-asked every second since it shipped (src/output/main.ts); this
  // surface had no poll at all, which is why a state that arrived wrong stayed wrong until the
  // operator pressed something else. Measured as a red quiz-pilot run whose chip read "Off"
  // through eighteen consecutive polls with no correction ever arriving.
  const handle = await page.locator('[data-testid="program-stage"] iframe').elementHandle();
  const frame = await handle!.contentFrame();
  await frame!.evaluate(() => {
    (window as unknown as { noacgDispatch: (e: string, p?: unknown) => void }).noacgDispatch(
      'select',
      { f6: 'B' },
    );
  });

  // Nobody told the page. It has to ask again — and the chip is what says it did.
  await expect(chip).toHaveText('Answer selected', { timeout: 5_000 });
});

test('a Take pressed a moment after the page opens still airs - and stays aired', async ({ page }) => {
  // EVERY OTHER SPEC HERE TAKES INSTANTLY, and that is what hid this: a real operator opens a
  // production, reads the rundown and presses Take seconds later. The local PROGRAM monitor
  // reports its machine state once a second, so by then the page knew the graphic was "off" -
  // and the boot recovery, which was keyed on `liveCue` MOVING rather than on the wire's own
  // answer, treated the operator's own first Take as a page that had opened onto a live
  // production and replayed `snap` to that stale "off". The graphic aired and went straight
  // back off: black monitor, chip reading Off, every action greyed, nothing said. Offline it
  // was every take, because with no wire `liveCue` can only move locally.
  await bootstrapGraphic(page, { name: 'Arena Quiz' });
  await productionFor(page, 'Quiz Night');

  // Past the first state poll - the window the old bug needed.
  await expect(page.getByTestId('live-card-state')).toHaveText('Off air');
  await page.waitForTimeout(2_000);
  await page.getByTestId('verb-take').click();

  await expect(page.getByTestId('machine-state-chip')).toHaveText('Question');
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  await expect(program.locator('.quiz')).toBeVisible();
  // And it is still there after the next few polls - a graphic that airs and then quietly
  // disappears is the same defect wearing a delay.
  await page.waitForTimeout(3_000);
  await expect(page.getByTestId('machine-state-chip')).toHaveText('Question');
  await expect(page.getByTestId('cue-pick-select-B')).toBeEnabled();
});

test('an event card that clears itself reads off air, and one Take shows the next (#4163)', async ({ page }) => {
  // The card's seconds pass on the page's clock, and PROGRAM's frame runs on the same one.
  await page.clock.install();
  await bootstrapGraphic(page, { name: 'House Event Card' });
  await productionFor(page, 'Match Day');
  const onAir = page.getByTestId('live-cue-chip');
  const stage = page.getByTestId('program-stage');
  await page.getByTestId('verb-take').click();
  await expect(onAir).toContainText('House Event Card');
  // Its seven seconds, less a margin: still up, never off early.
  await playFor(page, 6_000);
  await expect(onAir).toContainText('House Event Card');
  await playFor(page, 3_000);
  await expect(onAir).toContainText('nothing on air', { timeout: 3_000 });
  await takeSettled(page);
  await page.getByTestId('verb-take').click();
  await expect(stage).toHaveAttribute('data-plays', '2');
  await expect(onAir).toContainText('House Event Card');
  // A card held on air has no timer: it stays until it is taken off.
  await page.getByRole('button', { name: /Hold on air/ }).click();
  await playFor(page, 9_000);
  await expect(onAir).toContainText('House Event Card');
  await page.getByRole('button', { name: /Clear card/ }).click();
  await expect(onAir).toContainText('nothing on air', { timeout: 10_000 });
});

test('a double-click on Take airs the cue once and leaves it up; a click a moment later takes it off', async ({ page }) => {
  // On air 2026-11-30: the button is the toggle, so the second click of a fast double-click landed
  // on TAKE OFF ~60 ms after the Take and the graphic flashed up for 0.13 s (control/takeBounce.ts).
  await bootstrapGraphic(page, { name: 'Arena Quiz' });
  await productionFor(page, 'Quiz Night');
  await expect(page.getByTestId('live-card-state')).toHaveText('Off air');

  await page.getByTestId('verb-take').dblclick();
  await expect(page.getByTestId('machine-state-chip')).toHaveText('Question');
  // Past the next state poll: a stop that went out would have taken it off by now.
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId('machine-state-chip')).toHaveText('Question');

  // A deliberate stop, outside the double-click window, still goes.
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('live-card-state')).toHaveText('Off air');
});

test('Enter held on TAKE is one press, and each new press of Enter counts (#4988)', async ({ page }) => {
  // The browser clicks a focused button again at every repeat of a held Enter, and past the double
  // click's 0.4 s each of those took the cue off and on.
  await bootstrapGraphic(page, { name: 'Arena Quiz' });
  await productionFor(page, 'Quiz Night');
  const state = page.getByTestId('live-card-state');
  const take = page.getByTestId('verb-take');
  const stage = page.getByTestId('program-stage');
  await expect(state).toHaveText('Off air');

  await take.focus();
  for (const [words, plays] of [['Question', '1'], ['Off air', '1'], ['Question', '2']]) {
    await page.keyboard.down('Enter');
    await expect(words === 'Off air' ? state : page.getByTestId('machine-state-chip')).toHaveText(words);
    await page.waitForTimeout(500);
    // The play count tells a repeat that counted, whichever way round it leaves the button.
    for (let n = 0; n < 3; n++) {
      await page.keyboard.down('Enter');
      await page.waitForTimeout(100);
    }
    await page.keyboard.up('Enter');
    await page.waitForTimeout(1_000);
    await expect(words === 'Off air' ? state : page.getByTestId('machine-state-chip')).toHaveText(words);
    await expect(stage).toHaveAttribute('data-plays', plays);
    await expect(take, 'the button keeps the focus').toBeFocused();
  }

  // Held before the button had the focus, it presses nothing there.
  const card = page.getByTestId('machine-state-chip');
  await take.evaluate((el) => (el as HTMLElement).blur());
  await page.keyboard.down('Enter');
  await take.focus();
  for (let n = 0; n < 3; n++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await page.waitForTimeout(1_000);
  await expect(card).toHaveText('Question');
  await expect(stage).toHaveAttribute('data-plays', '2');

  // Every button of the page: one hold of Re-take plays the entrance once more.
  await page.getByTestId('verb-retake').focus();
  await page.keyboard.down('Enter');
  await expect(stage).toHaveAttribute('data-plays', '3');
  await page.waitForTimeout(500);
  for (let n = 0; n < 3; n++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await page.waitForTimeout(1_000);
  await expect(stage).toHaveAttribute('data-plays', '3');
  await expect(card).toHaveText('Question');
});

// ── WHAT IS KNOWN OF A COMMAND (data-sources C6, AC-16) ───────────────────────────────────────
// Selection, PREVIEW, staged edits, a pending command and the last confirmed output answer
// different questions. PROGRAM's chip says only what this page observes: before Publish, that the
// monitor is the only place; published, a send waiting for the command log, the log's answer (a
// write it took, never a picture), and a lost connection, which dims the picture rather than
// leaving it looking live.

test('before Publish, TAKE says it reaches this page only and PROGRAM stays labelled NOT PUBLISHED (C6)', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await productionFor(page, 'Rehearsal');
  await expect(page.getByTestId('verb-target')).toHaveText('To: this page only');
  await page.getByTestId('verb-take').click();
  // The header's NOT PUBLISHED is the label; the status chip adds nothing to it.
  await expect(page.getByTestId('program-monitor-name')).toHaveText('PROGRAM · NOT PUBLISHED');
  await expect(page.getByTestId('program-air')).toHaveCount(0);
});

/** `testId` is painted over PROGRAM's picture, read in the middle of what the two share. The
 *  monitor's frames ignore the pointer, so they are made to answer the hit test first. */
async function expectOverProgram(page: Page, testId: string): Promise<void> {
  await page.addStyleTag({ content: '.pd-frame, .pd-frame * { pointer-events: auto !important; }' });
  await expect(page.getByTestId(testId)).toBeVisible();
  const seen = await page.getByTestId(testId).evaluate((el) => {
    const a = el.getBoundingClientRect();
    const b = document.querySelector('[data-testid="program-frame"]')!.getBoundingClientRect();
    const [left, right] = [Math.max(a.left, b.left), Math.min(a.right, b.right)];
    const [top, bottom] = [Math.max(a.top, b.top), Math.min(a.bottom, b.bottom)];
    if (right - left < 4 || bottom - top < 4) return 'does not reach PROGRAM';
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return hit && el.contains(hit) ? 'on top' : `under ${hit?.outerHTML.slice(0, 80)}`;
  });
  expect(seen, testId).toBe('on top');
}

/** Stand in the backend on the network, as playout-feedback-health.spec.ts does: no remote
 *  project and no credentials are involved. Answers its origin; the spec routes it. */
async function standInBackend(page: Page): Promise<string> {
  const backend = 'https://status.supabase.test';
  await standInBackendConfig(page, backend);
  return backend;
}

/** A published production of one lower third, saved here, and the resolve's answer for it. */
async function seedPublishedProduction(page: Page, variant?: string) {
  return page.evaluate(async (variant) => {
    const { variantsFor, variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { createShowNamed, addGraphicToShow, setShowHostedSlug, setShowOutputSlug, loadShows } = await __noacgImport('/src/model/shows.ts');
    const { buildOutputPayload } = await __noacgImport('/src/control/hostedControl.ts');
    const { stampPayload } = await __noacgImport('/src/control/payloadVersion.ts');
    const { isSamplePerson } = await __noacgImport('/src/control/sampleName.ts');
    const made = (variant ? variantById(variant)! : variantsFor('lower-third')[0]).create({});
    // A typed name: a published Take of our own sample asks first (sample-name.spec.ts).
    const fields = made.fields.map((f) => (typeof f.value === 'string' && isSamplePerson(f.value) ? { ...f, value: 'Maija Virta' } : f));
    const { doc, error } = createGraphic({ ...made, fields }, { name: 'Guest Strap' });
    if (error || !doc) throw new Error(error ?? 'seed failed');
    const show = createShowNamed('Evening News');
    addGraphicToShow(show.id, doc.template, { graphicId: doc.id });
    setShowHostedSlug(show.id, 'status-slug');
    setShowOutputSlug(show.id, 'status-output');
    const current = loadShows().find((s) => s.id === show.id)!;
    const output = await buildOutputPayload(current);
    output.ver = await stampPayload(output, null);
    return { id: show.id, title: show.name, output, live: {}, staged: {}, last_event_id: 0 };
  }, variant);
}

test('published, a Take is pending until the command log answers, then logged, never "on air confirmed"; a lost connection dims PROGRAM (C6)', async ({ page }) => {
  test.setTimeout(90_000);
  const backend = await standInBackend(page);
  let resolveFixture: unknown = null;
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  let sends = 0;
  await page.route(`${backend}/**`, async (route) => {
    const req = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS', 'content-type': 'application/json' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/rpc/control_show_resolve')) return route.fulfill({ status: 200, headers, body: JSON.stringify(resolveFixture) });
    if (path.endsWith('/rpc/control_send_seq')) {
      sends += 1;
      // Held until the spec has seen the pending state; an attempt the page abandons meanwhile is
      // simply gone, and its resend is held the same way. Then the numbered road's plain "landed".
      await held;
      return route.fulfill({ status: 200, headers, body: JSON.stringify({ ok: true, epoch: null, head: { graphics: {} }, skipped: [] }) }).catch(() => {});
    }
    return route.fulfill({ status: 200, headers, body: quietRpcBody(path) });
  });
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible({ timeout: 30_000 });
  await awaitDurableReady(page);
  const fixture = await seedPublishedProduction(page);
  resolveFixture = fixture;
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${fixture.id}`);
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('program-monitor-name')).toHaveText('PROGRAM · ON AIR');
  // Published with nothing reporting: TAKE names the outputs it reaches, none yet.
  await expect(page.getByTestId('verb-target')).toHaveText('To: 0 outputs');
  // Nothing pressed yet: the chip claims nothing.
  await expect(page.getByTestId('program-air')).toHaveCount(0);

  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  const air = page.getByTestId('program-air');
  await expect(air).toHaveAttribute('data-state', 'pending');
  await expect(air).toHaveText('sending…');
  // The page says so from the press; the request itself leaves a moment later.
  await expect.poll(() => sends).toBeGreaterThan(0);
  release();
  await expect(air).toHaveAttribute('data-state', 'logged');
  await expect(air).toHaveText(/^logged \d{1,2}[:.]\d{2}[:.]\d{2}/);
  await expect(air).toHaveAttribute('title', /do not report their picture back, so it is not confirmed here/);
  await expect(page.getByTestId('program-frame')).not.toHaveAttribute('data-stale', 'true');

  // The network goes: the last picture stays, dimmed and marked, never looking live.
  await page.context().setOffline(true);
  await expect(air).toHaveAttribute('data-state', 'stale');
  await expect(air).toHaveText(/^last logged \d{1,2}[:.]\d{2}[:.]\d{2}/);
  await expect(page.getByTestId('program-frame')).toHaveAttribute('data-stale', 'true');
  await expect(page.getByTestId('program-stale')).toHaveText('CONNECTION LOST · NOT LIVE');
  // PROGRAM is painted after the page's own content (#4545), so its words must still be over the
  // picture, and a panel that opens across the monitor over both.
  // Not in a narrow window, where a menu of the cue editor can reach the monitors.
  const wide = page.viewportSize()!;
  await page.setViewportSize({ width: 900, height: wide.height });
  await expect(page.getByTestId('program-frame')).toHaveCSS('z-index', 'auto');
  await page.setViewportSize(wide);
  await expect(page.getByTestId('program-frame')).toHaveCSS('z-index', '1');
  await expectOverProgram(page, 'program-air');
  await expectOverProgram(page, 'program-stale');
  await page.getByTestId('production-status').click();
  await expectOverProgram(page, 'production-status-panel');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('production-status-panel')).toHaveCount(0);
  await page.context().setOffline(false);
  await expect(air).toHaveAttribute('data-state', 'logged');
  await expect(page.getByTestId('program-frame')).not.toHaveAttribute('data-stale', 'true');
});


// ONE REFUSED RESOLVE NO LONGER COSTS THE PAGE ITS ORDER (#1697). A page on today's road sends by
// row id, where a send that commits late can air over a later Take. It used to go there for good
// on any refused resolve, silently. Now a refusal is asked again, and a page that does end up
// there (a server with no sequence road) says so under the on-air chip.
//
// The page runs on an installed clock, which keeps real time until a test moves it: a send window or
// a re-ask is passed by moving it on, not by sitting through it.
async function publishedPage(page: Page, answer: (rpc: string, fixture: unknown, body: unknown) => { status: number; body: unknown } | { delay: number } | { until: Promise<{ status: number; body: unknown } | void> } | null, variant?: string): Promise<{ sendsSeq: () => number; sendsById: () => number; numbered: { t: string; press: number }[] }> {
  const backend = await standInBackend(page);
  let fixture: unknown = null;
  let seq = 0;
  let byId = 0;
  const numbered: { t: string; press: number }[] = [];
  await page.route(`${backend}/**`, async (route) => {
    const req = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS', 'content-type': 'application/json' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const rpc = new URL(req.url()).pathname.split('/').pop() ?? '';
    const special = answer(rpc, fixture, rpc === 'control_send_seq' ? req.postDataJSON() : null);
    if (special && 'until' in special) {
      const late = await special.until;
      if (late) return route.fulfill({ status: late.status, headers, body: JSON.stringify(late.body) });
    }
    else if (special && 'delay' in special) await new Promise((r) => setTimeout(r, special.delay));
    else if (special) return route.fulfill({ status: special.status, headers, body: JSON.stringify(special.body) });
    if (rpc === 'control_show_resolve') return route.fulfill({ status: 200, headers, body: JSON.stringify(fixture) });
    if (rpc === 'control_send_seq') {
      seq += 1;
      const body = req.postDataJSON() as { p_items: { msg: { t: string } }[]; p_sender: { press: number } };
      numbered.push({ t: body.p_items[0].msg.t, press: body.p_sender.press });
      return route.fulfill({ status: 200, headers, body: JSON.stringify({ ok: true, epoch: null, head: { graphics: {} }, skipped: [] }) });
    }
    if (rpc === 'control_send_many') byId += 1;
    return route.fulfill({ status: 200, headers, body: quietRpcBody(`/rpc/${rpc}`) });
  });
  await page.clock.install();
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible({ timeout: 30_000 });
  await awaitDurableReady(page);
  const seeded = await seedPublishedProduction(page, variant);
  fixture = seeded;
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${seeded.id}`);
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('verb-target')).toHaveText('To: 0 outputs');
  return { sendsSeq: () => seq, sendsById: () => byId, numbered };
}

const OWNER = { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'fixture@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };

/** Open every page signed in, as this browser's own account: what only an account may read is not
 *  asked signed out (#2800). */
async function signedIn(page: Page): Promise<void> {
  const expires = Math.floor(Date.now() / 1000) + 36_000;
  const token = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: OWNER.id, exp: expires, role: 'authenticated' })).toString('base64url')}.test`;
  await page.addInitScript(({ user, token, expires }) => {
    if (window.top !== window) return;
    localStorage.setItem('spx-gfx-account', user.id);
    localStorage.setItem('sb-status-auth-token', JSON.stringify({ access_token: token, refresh_token: 'test-refresh', expires_in: 36_000, expires_at: expires, token_type: 'bearer', user }));
  }, { user: OWNER, token, expires });
}

/** An answer the test holds back until it calls `release`. */
function held(): { until: Promise<void>; release: () => void } {
  let release!: () => void;
  const until = new Promise<void>((resolve) => { release = resolve; });
  return { until, release };
}

// #2655 R3, R6: a Take nobody answers is sent until it lands, says "still sending" with Stop
// sending past the old 4 s window, and ends with its production: leaving the page sends nothing
// more, so it can never air after the operator moved on.
// Since #2671 its copies go one at a time, each cut at 8 s (fix-2655.md R2a): copies at 0 and 8.4 s
// in place of four in the first 8 s.
test('a Take nobody answers says "still sending", and leaving the production stops it (#2655)', async ({ page }) => {
  test.setTimeout(90_000);
  let sends = 0;
  page.on('request', (r) => {
    if (r.url().includes('/rpc/control_send_seq')) sends += 1;
  });
  await publishedPage(page, (rpc, fixture) =>
    rpc === 'control_show_resolve'
      ? { status: 200, body: { ...(fixture as object), epoch: '00000000-0000-4000-8000-00000000e9c4' } }
      : rpc === 'control_send_seq'
        ? { delay: 120_000 }
        : null,
  );
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  const pressedAt = await page.evaluate(() => Date.now());
  await page.getByTestId('verb-take').click();
  await expect.poll(() => sends).toBe(1);
  const air = page.getByTestId('program-air');
  // Past the old 4 s window and held just short of 8 s after the press, in steps: a copy cut early
  // would leave its next one here.
  for (const at of [4_000, 5_000, 6_000, 7_000, 7_900]) await page.clock.pauseAt(pressedAt + at);
  await expect(air).toHaveText(/still sending/);
  await expect(page.getByTestId('stop-sending')).toBeVisible();
  await expect(page.getByTestId('production-note')).toHaveCount(0);
  // One copy at a time (#2671 R2a): the second copy leaves only once the first was cut at 8 s.
  expect(sends, 'no second copy while the first is out').toBe(1);
  await page.clock.resume();
  await expect.poll(() => sends, { message: 'sent again past the old window' }).toBe(2);
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  const left = sends;
  await letPass(page, 15_000);
  await page.waitForTimeout(500);
  expect(sends, 'nothing is sent after the production closed').toBe(left);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

// #2656: on a server that applies an All out once (its answers say all_out_once), an All out nobody
// answers is sent until it lands, past the old 4 s window: every copy after the first is marked
// `held`, "still sending" with Stop sending appears, and All out can be pressed again. Stop sending
// ends it with words, and no copy leaves after.
test('an All out nobody answers is sent until it lands, frees All out, and Stop sending ends it (#2656)', async ({ page }) => {
  test.setTimeout(90_000);
  const allOuts: { held: boolean }[] = [];
  page.on('request', (r) => {
    if (!r.url().includes('/rpc/control_send_seq') || r.method() !== 'POST') return;
    const sender = (r.postDataJSON() as { p_sender: { all_out?: true; held?: true } }).p_sender;
    if (sender.all_out) allOuts.push({ held: sender.held === true });
  });
  const epoch = '00000000-0000-4000-8000-00000000a656';
  await publishedPage(page, (rpc, fixture, body) =>
    rpc === 'control_show_resolve'
      ? { status: 200, body: { ...(fixture as object), epoch } }
      : rpc === 'control_send_seq'
        ? (body as { p_sender: { all_out?: true } }).p_sender.all_out
          ? { delay: 120_000 }
          : { status: 200, body: { ok: true, epoch, head: { graphics: {} }, skipped: [], all_out_once: true } }
        : null,
  );
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  const air = page.getByTestId('program-air');
  await expect(air).toHaveAttribute('data-state', 'logged');
  const allOut = page.getByTestId('verb-out-all');
  await allOut.click();
  await expect(allOut).toHaveText('Clearing…');
  await expect.poll(() => allOuts.length).toBe(1);
  await letPass(page, 4_000);
  await expect(air).toHaveText(/still sending/, { timeout: 6_000 });
  await expect(page.getByTestId('stop-sending')).toBeVisible();
  await expect(allOut, 'the panic control is free again').toHaveText('■ All out');
  await expect(allOut).toBeEnabled();
  await letPass(page, 4_000);
  await expect.poll(() => allOuts.length, { message: 'sent again past the old window' }).toBeGreaterThanOrEqual(2);
  expect(allOuts.map((a) => a.held).slice(0, 2), 'the first copy goes unmarked, every later one `held`').toEqual([false, true]);
  await page.getByTestId('stop-sending').click();
  await expect(page.getByTestId('production-note')).toContainText('sending stopped');
  await expect(page.getByTestId('stop-sending')).toHaveCount(0);
  const left = allOuts.length;
  await letPass(page, 15_000);
  await page.waitForTimeout(500);
  expect(allOuts.length, 'nothing is sent after Stop sending').toBe(left);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

// #2655 R7a on the row-id road (a server with no numbered road): All out is never stopped, so a
// second All out, Stop sending or the production closing cannot cut one already on its way.
test('an All out on the row-id road is not cut by a stop while it is on its way (#2655)', async ({ page }) => {
  test.setTimeout(90_000);
  const { sendsById } = await publishedPage(page, (rpc) =>
    rpc === 'control_show_resolve'
      ? { status: 404, body: { code: 'PGRST202', message: 'Could not find the function', details: null, hint: null } }
      : rpc === 'control_send_many'
        ? { delay: 600 }
        : null,
  );
  const showId = page.url().split('/production/')[1];
  const result = await page.evaluate(async (showId) => {
    const { sendControlVerbs, sendsInOrder, stopSending } = await __noacgImport('/src/control/hostedControl.ts');
    const allOut = sendControlVerbs({ slug: 'status-slug', showId, batches: [[{ graphic: 'Guest Strap', msg: { t: 'stop' } }]], allOut: true });
    await new Promise((r) => setTimeout(r, 150));
    stopSending();
    const outcome = await allOut.then(() => 'landed', (e: Error) => e.message);
    return { outcome, numbered: sendsInOrder('status-slug') };
  }, showId);
  expect(result.numbered, 'this server has no numbered road').toBe(false);
  expect(result.outcome, 'the All out was not cut').toBe('landed');
  expect(sendsById()).toBeGreaterThan(0);
});

test('a refused resolve is asked again, so the page keeps its order: no mark, and a Take goes numbered (#1697)', async ({ page }) => {
  test.setTimeout(90_000);
  // The first TWO: a dev build mounts the page's wire twice, so two resolves leave at once, and an
  // unrefused second one would rescue a page that gave up on the first.
  let asked = 0;
  const { sendsSeq } = await publishedPage(page, (rpc) =>
    rpc === 'control_show_resolve' && asked++ < 2 ? { status: 500, body: { code: 'XX000', message: 'internal error', details: null, hint: null } } : null,
  );
  await expect.poll(() => asked, { message: 'the refused resolves were asked again' }).toBeGreaterThan(2);
  await expect(page.getByTestId('unordered-sends')).toHaveCount(0);
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('program-air')).toHaveAttribute('data-state', 'logged');
  expect(sendsSeq(), 'the Take went on the numbered road').toBeGreaterThan(0);
});

test('unpublished and published again on an open page: PROGRAM shows what a teammate took before this page read air (#4135)', async ({ page }) => {
  test.setTimeout(90_000);
  let liveCue = {};
  let answered = 0;
  await publishedPage(page, (rpc, fixture) => {
    if (rpc !== 'control_show_resolve') return null;
    answered += 1;
    return { status: 200, body: { ...(fixture as object), live_cue: liveCue } };
  });
  // The first publication's boot found nothing on air.
  const plays = page.getByTestId('program-stage');
  await expect(plays).toHaveAttribute('data-plays', '0');
  const cue = await page.evaluate(async () => {
    const { loadShows, setShowHostedSlug } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.hostedSlug)!;
    setShowHostedSlug(show.id, undefined);
    return { showId: show.id, cueId: show.cues![0].id };
  });
  await expect(page.getByTestId('program-monitor-name')).toHaveText('PROGRAM · NOT PUBLISHED');
  liveCue = { v: 2, layers: { 'Guest Strap': { cue: cue.cueId } } };
  const before = answered;
  await page.evaluate(async (id) => {
    const { setShowHostedSlug } = await __noacgImport('/src/model/shows.ts');
    setShowHostedSlug(id, 'status-slug');
  }, cue.showId);
  await expect.poll(() => answered).toBeGreaterThan(before);
  // Rebuilt from the second answer: one entrance.
  await expect(plays).toHaveAttribute('data-plays', '1');
});

// The live card (#4685): while the page cannot tell what is on air it never reads "Off air", and
// a prepared figure never stands as the one there.
test('the live card, published: figures are shown once the page hears what is on air, never before', async ({ page }) => {
  test.setTimeout(90_000);
  let gate = Promise.resolve<object>({});
  await publishedPage(
    page,
    (rpc, fixture) => (rpc === 'control_show_resolve' && fixture ? { until: gate.then((air) => ({ status: 200, body: { ...(fixture as object), ...air } })) } : null),
    'sb26',
  );
  const card = page.getByTestId('live-block');
  const state = card.getByTestId('live-card-state');
  const score = card.getByTestId('live-value-f1');
  // The log is not heard, so the page cannot tell.
  await expect(state).toHaveText('Checking what is on air');
  await expect(score).toHaveText('–');
  await expect(card.getByTestId('cue-action-pointA')).toBeDisabled();

  await page.getByTestId('verb-take').click();
  // Up by the send's answer; what it carried is read from the log.
  await expect(state).toHaveText(/^Last heard on air/);
  await expect(score).toHaveText('–');

  const cue = await page.evaluate(async () => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.hostedSlug)!.cues![0].id);
  let release!: (air: object) => void;
  gate = new Promise((resolve) => { release = resolve; });
  // From here on the log is heard.
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
    ws.onMessage((raw) => {
      const sent: unknown = JSON.parse(String(raw));
      const listed = Array.isArray(sent);
      const [join, ref, topic, event] = listed ? sent : [(sent as Record<string, unknown>).join_ref, (sent as Record<string, unknown>).ref, (sent as Record<string, unknown>).topic, (sent as Record<string, unknown>).event];
      if (event !== 'phx_join' && event !== 'heartbeat') return;
      const payload = { status: 'ok', response: { postgres_changes: [] } };
      ws.send(JSON.stringify(listed ? [join, ref, topic, 'phx_reply', payload] : { join_ref: join, ref, topic, event: 'phx_reply', payload }));
    });
  });
  await page.reload();
  await expect(state).toHaveText('Checking what is on air');
  await expect(score).toHaveText('–');
  release({ live: { 'Guest Strap': { data: { f0: 'ANNA', f1: '3', f2: 'SAM', f3: '2' } } }, live_cue: { v: 2, layers: { 'Guest Strap': { cue } } } });
  await expect(state).toHaveText(/^On air/);
  await expect(score).toHaveText('3');
  await expect(card.getByTestId('live-card-team').first()).toHaveAccessibleName('ANNA');
});

test('the live card, published: a Play still being sent goes once, and its Out goes when it is up', async ({ page }) => {
  test.setTimeout(90_000);
  let gate = Promise.resolve();
  let sends = 0;
  await publishedPage(
    page,
    (rpc) => {
      if (rpc !== 'control_send_seq' && rpc !== 'control_send_many') return null;
      sends += 1;
      return { until: gate };
    },
    'sb26',
  );
  const card = page.getByTestId('live-block');
  await card.getByTestId('live-pin').click();
  const play = card.getByTestId('live-block-play');
  await expect(play).toBeEnabled();
  let release!: () => void;
  gate = new Promise((resolve) => { release = resolve; });
  await play.dblclick();
  await expect(card.getByTestId('live-card-state')).toHaveText('Sending');
  await expect(play).toBeDisabled();
  await expect(play).toHaveAttribute('title', /still being sent/);
  release();
  await expect(card.getByTestId('live-card-state')).toHaveText(/^Last heard on air/);
  expect(sends).toBe(1);
  await expect(play).toHaveAttribute('title', /Out takes it off/);
  await expect(page.getByTestId('production-note')).toHaveText(/^✓ Play now /);
  await card.getByTestId('live-block-out').dblclick();
  await expect(card.getByTestId('live-card-state')).toHaveText('Checking what is on air');
  await expect(page.getByTestId('production-note')).toHaveCount(0);
  await expect(play).toBeEnabled();
});

test('published again, a scene card is rebuilt once, from the new answer, never first from what it held before (#4135)', async ({ page }) => {
  test.setTimeout(90_000);
  let answer: Record<string, unknown> = {};
  let answered = 0;
  await publishedPage(page, (rpc, fixture) => {
    if (rpc !== 'control_show_resolve') return null;
    answered += 1;
    return { status: 200, body: { ...(fixture as object), ...answer } };
  });
  const publish = (slug: string | undefined) =>
    page.evaluate(async (to) => {
      const { loadShows, setShowHostedSlug } = await __noacgImport('/src/model/shows.ts');
      setShowHostedSlug(loadShows()[0].id, to);
    }, slug);
  // The rundown's one graphic becomes an OBS scene of its own, and the published output carries it.
  const seeded = await page.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { buildOutputPayload } = await __noacgImport('/src/control/hostedControl.ts');
    const { stampPayload } = await __noacgImport('/src/control/payloadVersion.ts');
    const show = m.loadShows()[0];
    const cue = show.cues![0].id;
    const { folderId, error } = m.addFolderFromSelection(show.id, [cue], 'Desk');
    if (!folderId) throw new Error(error ?? 'no folder');
    m.setFolderObsScene(show.id, folderId, true);
    m.setShowObsScenes(show.id, true);
    const output = await buildOutputPayload(m.loadShows()[0]);
    output.ver = await stampPayload(output, null);
    return { cue, output };
  });
  answer = { output: seeded.output };
  await publish(undefined);
  let before = answered;
  await publish('status-slug');
  await expect.poll(() => answered).toBeGreaterThan(before);
  const stage = page.getByTestId('mv-card').first().getByTestId('mv-stage');
  await expect(stage).toHaveAttribute('data-plays', '0');

  // Unpublished the card has no stage, so a Take reaches none.
  await publish(undefined);
  await expect(stage).toHaveCount(0);
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();

  answer = { ...answer, live_cue: { v: 2, layers: { 'Guest Strap': { cue: seeded.cue } } } };
  before = answered;
  await publish('status-slug');
  await expect.poll(() => answered).toBeGreaterThan(before);
  await expect(stage).toHaveAttribute('data-plays', '1');
  // The page's paced reads of its session have passed: no second rebuild was waiting.
  await page.waitForTimeout(1_000);
  await expect(stage).toHaveAttribute('data-plays', '1');
});

test('a data feed that never writes or goes quiet warns in the header, an operator edit does not clear it, and the next write does (#974)', async ({ page }) => {
  test.setTimeout(90_000);
  // The server's clock is an hour off this computer's.
  const HOUR = 3_600_000;
  let receivedAt: string | null = null;
  let down = false;
  const clock = () => page.evaluate(() => Date.now());
  let serverNow = 0;
  let reads = 0;
  await signedIn(page);
  const { numbered } = await publishedPage(page, (rpc) => {
    if (rpc === 'control_cue_arms_for') return { status: 200, body: { arms: {}, rev: 0, epoch: null, at: serverNow } };
    if (rpc === 'user') return { status: 200, body: OWNER };
    if (rpc !== 'control_shows') return null;
    reads += 1;
    return down ? { status: 503, body: { message: 'down' } } : { status: 200, body: [{ data_paused: false, data_received_at: receivedAt }] };
  });
  /** The page's next answer to this request. While a read is out the page skips a turn, and the clock below
   *  moves one turn at a time: so it moves only once the page has its answer. */
  const answer = async (part: string) => {
    const response = await page.waitForResponse((r) => r.request().method() !== 'OPTIONS' && r.url().includes(part));
    await response.finished();
  };
  const indicator = page.getByTestId('data-indicator');
  await expect(indicator, 'a production no feed writes to says nothing').toHaveCount(0);

  const write = async () => {
    serverNow = (await clock()) + HOUR;
    receivedAt = new Date(serverNow).toISOString();
  };
  // Chosen before the feed ever wrote: quiet from the choice.
  serverNow = (await clock()) + HOUR;
  await page.evaluate(async (ms) => {
    const { loadShows, setFeedQuiet } = await __noacgImport('/src/model/shows.ts');
    const { noteServerOffset } = await __noacgImport('/src/model/serverTime.ts');
    noteServerOffset(ms);
    setFeedQuiet(loadShows()[0].id, 60_000);
  }, HOUR);
  await expect(indicator).toHaveAttribute('data-tone', 'ok');
  await indicator.click();
  const line = page.getByTestId('feed-line');
  await expect(line).toHaveText('Another system · Nothing received yet');
  await page.clock.fastForward(75_000);
  await expect(indicator).toHaveAttribute('data-tone', 'warn');
  await expect(line).toHaveText('Another system · Nothing has arrived yet');

  // The first field connected starts the wait again, on the server's clock.
  serverNow = (await clock()) + HOUR;
  let clockAnswer = answer('/rpc/control_cue_arms_for');
  await page.evaluate(async () => {
    const { loadShows, connectApiFields } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    const graphic = show.graphics[0];
    const answer = connectApiFields(show.id, [{ graphic: graphic.name, fieldId: graphic.template.fields[0].field, path: 'api.name.name' }]);
    if (answer.refused.length > 0) throw new Error('the field was refused');
  });
  await expect(indicator).toHaveAttribute('data-tone', 'ok');
  // The page asks the server's clock again before its time moves on.
  await clockAnswer;
  await expect(line).toHaveText('Another system · Nothing received yet');
  await page.clock.fastForward(75_000);
  await expect(indicator).toHaveAttribute('data-tone', 'warn');
  // A field waiting for its first value holds the Take below. The page asks both again after it.
  serverNow = (await clock()) + HOUR;
  clockAnswer = answer('/rpc/control_cue_arms_for');
  await page.evaluate(async () => {
    const { loadShows, connectApiFields } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    connectApiFields(show.id, [{ graphic: show.graphics[0].name, fieldId: show.graphics[0].template.fields[0].field, path: null }]);
  });
  await clockAnswer;

  await write();
  await page.clock.fastForward(11_000);
  await expect(indicator).toHaveAttribute('data-tone', 'ok');
  await expect(line).toHaveText(/^Another system · Received \d+ s ago$/);

  // Quiet for longer than the choice.
  await page.clock.fastForward(75_000);
  await expect(indicator).toHaveAttribute('data-tone', 'warn');
  await expect(line).toHaveText(/^Another system · No data for 1 min$/);
  // The operator's own press is not the feed, and the warning sent nothing.
  expect(numbered).toEqual([]);
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  await expect.poll(() => numbered.length).toBeGreaterThan(0);
  const rowAnswer = answer('data_received_at');
  await page.clock.fastForward(11_000);
  await rowAnswer;
  await expect(indicator).toHaveAttribute('data-tone', 'warn');

  // The feed writes again.
  await write();
  await page.clock.fastForward(11_000);
  await expect(indicator).toHaveAttribute('data-tone', 'ok');

  // A page that cannot read says so and does not call the feed quiet.
  down = true;
  for (let i = 0; i < 3; i += 1) {
    const at = reads;
    await page.clock.fastForward(30_000);
    await expect.poll(() => reads).toBeGreaterThan(at);
  }
  // The press on the rundown closed the panel.
  await indicator.click();
  await expect(line).toHaveText(/^Another system · Not checked · Received/);
  await expect(indicator).toHaveAttribute('data-tone', 'ok');
});

test('the list of what went to air is saved as a table, in the order the log numbers it (#975)', async ({ page }) => {
  const press = { i: 'page', b: 'x', p: 2, at: 1 };
  const created_at = '2026-12-24T20:00:00Z';
  const row = (seq: number, msg: object) => ({ id: 100 - seq, seq, graphic: 'Lower third', created_at, msg });
  const log = [row(1, { t: 'update', data: { f0: '=Änna' }, snd: press }), row(2, { t: 'play', snd: press }), row(3, { t: 'cue', cue: 'gone', snd: press }), row(4, { t: 'stop' }), row(5, { t: 'cue', cue: null })];
  let down = true;
  const asked: string[] = [];
  await signedIn(page);
  const { numbered } = await publishedPage(page, (rpc) => (rpc === 'user' ? { status: 200, body: OWNER } : rpc === 'control_events' && down ? { status: 400, body: { message: 'down' } } : null));
  await page.route('**/rest/v1/control_events?**', (route) => {
    const url = new URL(route.request().url());
    asked.push(url.search);
    if (down) return route.fallback();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const after = Number(url.searchParams.getAll('seq').find((v) => v.startsWith('gt.'))?.slice(3) ?? NaN);
    // An instance that answers three rows at a time.
    const rows = Number.isNaN(after) ? [{ seq: 5 }] : log.filter((r) => r.seq > after).slice(0, 3);
    return route.fulfill({ status: 200, headers, body: JSON.stringify(rows) });
  });
  const panel = page.getByTestId('action-log');
  await panel.locator('summary').click();
  const save = page.getByTestId('as-run-save');
  await save.click();
  await expect(panel.getByRole('status')).toHaveText('The list did not load. Try again.');

  down = false;
  const [file] = await Promise.all([page.waitForEvent('download'), save.click()]);
  expect(file.suggestedFilename()).toMatch(/ on air \d{4}-\d\d-\d\d\.csv$/);
  const lines = readFileSync(await file.path(), 'utf8').trimEnd().split('\r\n');
  expect(lines).toHaveLength(3);
  expect(lines[0]).toBe('\ufeffTime,Action,Graphic,Layer,Cue,Values,Source');
  expect(lines[1]).toContain(',Take,Lower third,');
  expect(lines[1]).toContain('=Änna');
  expect(lines[2]).toContain(',Out,Lower third,');
  expect(asked.some((q) => q.includes('msg-%3E%3Et=not.in.'))).toBe(true);
  // Reading it sent nothing.
  expect(numbered).toEqual([]);
});

test('a press made before the resolve answers is not sent by row id (#1697)', async ({ page }) => {
  test.setTimeout(90_000);
  const outage = { status: 503, body: { code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.', details: null, hint: null } };
  const { sendsSeq, sendsById } = await publishedPage(page, (rpc) => (rpc === 'control_show_resolve' ? outage : null));
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  await letPass(page, 4_000);
  await expect(page.getByTestId('production-note')).toBeVisible();
  expect(sendsById(), 'nothing left with no per-graphic order').toBe(0);
  expect(sendsSeq()).toBe(0);
});

test('a press made while the resolve is on its way waits for it and goes numbered (#1697)', async ({ page }) => {
  test.setTimeout(90_000);
  // The reload's resolves are held on their way: they are in flight when the operator presses Take.
  let resolve: ReturnType<typeof held> | null = null;
  const { sendsSeq, sendsById } = await publishedPage(page, (rpc) => (rpc === 'control_show_resolve' ? resolve : null));
  resolve = held();
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('program-air')).toHaveAttribute('data-state', 'pending');
  expect(sendsSeq() + sendsById(), 'the press waits for the resolve').toBe(0);
  resolve.release();
  await expect(page.getByTestId('program-air')).toHaveAttribute('data-state', 'logged');
  expect(sendsSeq(), 'it went numbered once the resolve answered').toBeGreaterThan(0);
  expect(sendsById()).toBe(0);
});

// Driven through the page's own send module, so the numbers are the page's: the Update leaves 50 ms
// after the Take, both while the resolve is held. Fault-injected: with one wait per press and the
// second press waking first, it took the lower number and the Take then stood over it. (An Update,
// not an Out, since #2655 R7: an Out replaces the graphic and ends a Take it was pressed after.)
test('two presses made while the resolve is on its way keep their order (#1697)', async ({ page }) => {
  test.setTimeout(90_000);
  let resolve: ReturnType<typeof held> | null = null;
  const { numbered } = await publishedPage(page, (rpc) => (rpc === 'control_show_resolve' ? resolve : null));
  resolve = held();
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  const showId = page.url().split('/production/')[1];
  await page.evaluate(async (showId) => {
    const { sendControlVerb } = await __noacgImport('/src/control/hostedControl.ts');
    const take = sendControlVerb({ slug: 'status-slug', showId, items: [{ graphic: 'Guest Strap', msg: { t: 'play' } }] });
    await new Promise((r) => setTimeout(r, 50));
    const update = sendControlVerb({ slug: 'status-slug', showId, items: [{ graphic: 'Guest Strap', msg: { t: 'update', data: {} } }] });
    (window as unknown as { presses: Promise<unknown> }).presses = Promise.all([take, update]);
  }, showId);
  expect(numbered, 'both wait for the resolve').toEqual([]);
  resolve.release();
  await page.evaluate(() => (window as unknown as { presses: Promise<unknown> }).presses);
  const take = numbered.find((n) => n.t === 'play');
  const update = numbered.find((n) => n.t === 'update');
  expect(take && update, 'both went numbered').toBeTruthy();
  expect(take!.press, 'the Take is numbered before the Update it was pressed before').toBeLessThan(update!.press);
});

// All out, a verb of several batches, numbers them all at its press. Pressed the moment the resolve
// lands, while an older Take still waits for it, it must still come after that Take. Since #2655
// R7a it ends that Take first: the Take is never sent, so it can never air after the All out.
test('All out pressed as the resolve lands is numbered after an older waiting Take (#1697)', async ({ page }) => {
  test.setTimeout(90_000);
  let resolve: ReturnType<typeof held> | null = null;
  const { numbered } = await publishedPage(page, (rpc) => (rpc === 'control_show_resolve' ? resolve : null));
  resolve = held();
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  const showId = page.url().split('/production/')[1];
  await page.evaluate(async (showId) => {
    const { sendControlVerb, sendControlVerbs, sendsInOrder } = await __noacgImport('/src/control/hostedControl.ts');
    const take = sendControlVerb({ slug: 'status-slug', showId, items: [{ graphic: 'Guest Strap', msg: { t: 'play' } }] });
    const pressAllOut = async () => {
      while (!sendsInOrder('status-slug')) await new Promise((r) => setTimeout(r, 2));
      await sendControlVerbs({ slug: 'status-slug', showId, batches: [[{ graphic: 'Guest Strap', msg: { t: 'stop' } }]], allOut: true });
    };
    (window as unknown as { presses: Promise<unknown> }).presses = Promise.all([take.catch(() => null), pressAllOut()]);
  }, showId);
  expect(numbered, 'the Take waits for the resolve').toEqual([]);
  resolve.release();
  await page.evaluate(() => (window as unknown as { presses: Promise<unknown> }).presses);
  const take = numbered.find((n) => n.t === 'play');
  const out = numbered.find((n) => n.t === 'stop');
  expect(out, 'the All out went numbered').toBeTruthy();
  // Ended before it left, it is never sent; if it had already left as the All out was pressed, it
  // still carries the lower number, so the server refuses it after the panic.
  if (take) expect(take.press, 'the Take is numbered before the All out pressed after it').toBeLessThan(out!.press);
});

test('a press on a production the resolve called missing asks again, and goes numbered once it exists (#1697)', async ({ page }) => {
  test.setTimeout(90_000);
  let exists = false;
  const { sendsSeq, sendsById } = await publishedPage(page, (rpc) => (rpc === 'control_show_resolve' && !exists ? { status: 200, body: null } : null));
  exists = true;
  const showId = page.url().split('/production/')[1];
  await page.evaluate(async (showId) => {
    const { sendControlVerb } = await __noacgImport('/src/control/hostedControl.ts');
    await sendControlVerb({ slug: 'status-slug', showId, items: [{ graphic: 'Guest Strap', msg: { t: 'play' } }] });
  }, showId);
  expect(sendsSeq(), 'it went numbered').toBeGreaterThan(0);
  expect(sendsById()).toBe(0);
});

test('a Take whose resolve answers after its resend window is not sent late (#1697)', async ({ page }) => {
  test.setTimeout(90_000);
  let resolve: ReturnType<typeof held> | null = null;
  const { sendsSeq, sendsById } = await publishedPage(page, (rpc) => (rpc === 'control_show_resolve' ? resolve : null));
  resolve = held();
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  await letPass(page, 4_000);
  await expect(page.getByTestId('production-note')).toBeVisible();
  // Past the resolve's answer, read by the page: nothing left, numbered or not.
  resolve.release();
  await page.waitForFunction(async () => (await __noacgImport('/src/control/hostedControl.ts')).sendsInOrder('status-slug'));
  await letPass(page, 4_000);
  await page.waitForTimeout(500);
  expect(sendsSeq(), 'the press did not air seconds after its window').toBe(0);
  expect(sendsById()).toBe(0);
});

test('a stalled re-ask of a production called missing does not hold the press past its window (#1697)', async ({ page }) => {
  test.setTimeout(90_000);
  let stall = false;
  const { sendsSeq, sendsById } = await publishedPage(page, (rpc) =>
    rpc === 'control_show_resolve' ? (stall ? { delay: 30_000 } : { status: 200, body: null }) : null,
  );
  stall = true;
  const showId = page.url().split('/production/')[1];
  await page.evaluate(async (showId) => {
    const { sendControlVerb } = await __noacgImport('/src/control/hostedControl.ts');
    const started = Date.now();
    (window as unknown as { settledIn: Promise<number> }).settledIn = sendControlVerb({ slug: 'status-slug', showId, items: [{ graphic: 'Guest Strap', msg: { t: 'play' } }] })
      .catch(() => null)
      .then(() => Date.now() - started);
  }, showId);
  await letPass(page, 4_000);
  const settledIn = await page.evaluate(() => (window as unknown as { settledIn: Promise<number> }).settledIn);
  expect(settledIn, 'the press ended within its resend window').toBeLessThan(6_000);
  expect(sendsSeq()).toBe(0);
  expect(sendsById(), 'nothing went by row id').toBe(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

// Two presses share the wait; it ends at the first one's deadline, and the resolve answers on the
// ordered road while the second one still has time left. It must not then go by row id.
test('a press left without a road when its wait ends never retries by row id (#1697)', async ({ page }) => {
  test.setTimeout(90_000);
  let slow = true;
  const { sendsById } = await publishedPage(page, (rpc) => (rpc === 'control_show_resolve' && slow ? { delay: 60_000 } : null));
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  const showId = page.url().split('/production/')[1];
  const press = (t: 'play' | 'stop') =>
    page.evaluate(async ({ showId, t }) => {
      const { sendControlVerb } = await __noacgImport('/src/control/hostedControl.ts');
      const w = window as unknown as { presses?: Promise<unknown>[] };
      (w.presses ??= []).push(sendControlVerb({ slug: 'status-slug', showId, items: [{ graphic: 'Guest Strap', msg: { t } }] }).catch(() => null));
    }, { showId, t });
  await press('play');
  await letPass(page, 2_000);
  await press('stop');
  // The wait ends near 3.75 s; the ordered road then answers, with the second press's window open.
  await letPass(page, 2_000);
  await page.evaluate(() => (window as unknown as { presses: Promise<unknown>[] }).presses[0]);
  slow = false;
  await page.evaluate(async () => {
    const { controlShowBySlug } = await __noacgImport('/src/control/hostedControl.ts');
    await controlShowBySlug('status-slug');
    await Promise.all((window as unknown as { presses: Promise<unknown>[] }).presses);
  });
  expect(sendsById(), 'nothing went by row id').toBe(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a re-ask nobody answered leaves the production to be asked again (#1697)', async ({ page }) => {
  test.setTimeout(90_000);
  let answer: 'none' | 'stall' | 'exists' = 'none';
  let stalled = 0;
  const { sendsSeq, sendsById } = await publishedPage(page, (rpc) => {
    if (rpc !== 'control_show_resolve' || answer === 'exists') return null;
    if (answer === 'stall') {
      stalled += 1;
      return { delay: 30_000 };
    }
    return { status: 200, body: null };
  });
  const showId = page.url().split('/production/')[1];
  // Only a production the page was told is missing gets asked again by a press, so the page must
  // have taken a "no such production" answer before the press. Its own first resolve is no proof
  // of that: the stand-in can have answered while the page has not yet read it (merge-group run
  // 40294074273, #1742). Ask once here and await the answer inside the page.
  await page.evaluate(async () => {
    const { controlShowBySlug } = await __noacgImport('/src/control/hostedControl.ts');
    await controlShowBySlug('status-slug');
  });
  const press = (t: 'play' | 'stop') =>
    page.evaluate(
      async ({ showId, t }) => {
        const { sendControlVerb } = await __noacgImport('/src/control/hostedControl.ts');
        (window as unknown as { press: Promise<unknown> }).press = sendControlVerb({ slug: 'status-slug', showId, items: [{ graphic: 'Guest Strap', msg: { t } }] }).catch(() => null);
      },
      { showId, t },
    );
  answer = 'stall';
  const pressEnded = () => page.evaluate(() => (window as unknown as { press: Promise<unknown> }).press);
  await press('play');
  await expect.poll(() => stalled, { message: 'the press asked again and nobody answered' }).toBeGreaterThan(0);
  await letPass(page, 4_000);
  await pressEnded();
  answer = 'exists';
  await press('stop');
  await pressEnded();
  expect(sendsSeq(), 'the next press asked again and went numbered').toBeGreaterThan(0);
  expect(sendsById()).toBe(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a page on a server with no sequence road says its order is not guaranteed (#1697)', async ({ page }) => {
  test.setTimeout(90_000);
  await publishedPage(page, (rpc, fixture) =>
    rpc === 'control_show_resolve'
      ? { status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.control_show_resolve', details: null, hint: null } }
      : rpc === 'control_show_by_slug'
        ? { status: 200, body: [fixture] }
        : null,
  );
  await expect(page.getByTestId('unordered-sends')).toHaveText('⚠ order not guaranteed');
});

test('the selected cue is still identifiable once it is on air, and the editor names which one', async ({
  page,
}) => {
  // OWNER, 2026-09-05: "if you have three graphics on air, you do not know which one you have
  // selected in the queue, so you don't know what graphic you are adjusting."
  //
  // Selection was `border-color` alone, and both tally rules set border-color further down the
  // same stylesheet - so a selected row that was on air was pixel-identical to one that was not.
  // Selection now takes an OUTLINE, which no tally touches, and the two stack. The trap in the
  // other direction is just as easy: give selection a border-color again and it wins, and the
  // row loses its red. Both are asserted here, on one row, at once.
  await bootstrapGraphic(page, { name: 'Arena Quiz' });
  await productionFor(page, 'Quiz Night');

  const rows = page.locator('.pd-cue');
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('machine-state-chip')).toHaveText('Question');

  const selected = rows.first();
  await expect(selected).toHaveClass(/selected/);
  // Not started, the taken row's tally is UP's red dashes rather than the solid red; it stacks the same way.
  await expect(selected).toHaveClass(/up-here/);

  const paint = await selected.evaluate((el) => {
    const s = getComputedStyle(el);
    return { outline: s.outlineStyle, outlineWidth: s.outlineWidth, border: s.borderColor, borderStyle: s.borderTopStyle };
  });
  // The cursor is drawn…
  expect(paint.outline).toBe('solid');
  expect(paint.outlineWidth, 'the selected ring, not a thin frame other rows could share').toBe('2px');
  // …and the tally is still drawn, which is the half a border-color fix would silently take away:
  // UP's red dashes here, since the production is not started (solid red is for what airs).
  expect(paint.borderStyle).toBe('dashed');
  expect(paint.border).toContain('239, 68, 68');

  // Non-visual, for the same reason: a tally colour tells a screen reader nothing.
  await expect(selected.getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');

  // And the editor says WHICH cue, by its place in the rundown - the only thing that separates
  // two cues of one graphic, which carry the same name and the same tally.
  // Not published, so it is the cue UP on this page (playout-workflow-simplification D12).
  await expect(page.locator('.pd-editor-kicker')).toHaveText(/UP CUE · 1/);
});

test('quiz actions on the production page: greying, select/lock, live update keeps the lock, Back and Reset undo the verdict', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'Arena Quiz' });
  await productionFor(page, 'Quiz Night');

  const actions = page.getByTestId('cue-actions');
  const chip = page.getByTestId('machine-state-chip');
  // Select answer is a one-press pick (pinned live controls AC-4): its letters grey together.
  const select = page.getByTestId('cue-pick-select-B');
  const lock = page.getByTestId('cue-action-lock');
  const judge = page.getByTestId('cue-action-judge');
  const program = page.frameLocator('[data-testid="program-stage"] iframe');

  // The block is there, its ONE status says the graphic is not on air (no second "act on air"
  // beside it), and every button is dead until a Take — the graphic is not up, so firing
  // anything would be a lie the runtime happens to swallow.
  await expect(actions).toBeVisible();
  await expect(actions).not.toContainText('act on air');
  await expect(page.getByTestId('live-card-state')).toHaveText('Off air');
  await expect(select).toBeDisabled();
  await expect(select).toHaveAttribute('title', /not on air. Take the cue first/);
  await expect(lock).toBeDisabled();
  await expect(judge).toBeDisabled();

  // TAKE. The machine enters the Question state; the guard opens exactly the arrows that
  // leave it: select, judge, and lock (the hidden-pick flow seals straight from the
  // question) — while revealChoice stays grey, its only arrow leaving `sealed`.
  await page.getByTestId('verb-take').click();
  await expect(chip).toHaveText('Question');
  await expect(select).toBeEnabled();
  await expect(judge).toBeEnabled();
  await expect(lock).toBeEnabled();
  await expect(page.getByTestId('cue-action-revealChoice')).toBeDisabled();

  // Pick B: one press sets Selected answer and fires Select in one send.
  await select.click();
  await expect(chip).toHaveText('Answer selected');
  await expect(lock).toBeEnabled();
  await expect(program.locator('.quiz-option').nth(1)).toHaveClass(/quiz-sel/);

  // Lock it in: the chip says so, and select GREYS — no select arrow leaves `locked`, and the
  // panel mirrors the machine's structural guard rather than guessing.
  await lock.click();
  await expect(chip).toHaveText('Locked in');
  await expect(select).toBeDisabled();
  await expect(program.locator('.quiz')).toHaveClass(/quiz-locked/);

  // THE RECOVERY-FIDELITY FIX (tracker G9): a live ✎ Update mid-lock must repaint the board
  // from the machine's state, not wipe the selection and the lock while the chip still says
  // "Locked in".
  await page.getByTestId('cue-field-f0').fill('Still locked after an update?');
  await page.getByTestId('verb-update').click();
  await expect(program.locator('#f0')).toHaveText('Still locked after an update?');
  await expect(program.locator('.quiz')).toHaveClass(/quiz-locked/);
  await expect(program.locator('.quiz-option').nth(1)).toHaveClass(/quiz-sel/);

  // Fire the reveal, then « BACK (#2181): one step back on the walk, Question, instantly - the snap
  // fires only the target state's own call, and the data half that rides with it repaints the
  // board from the machine, so the verdict goes and nothing is left lit.
  await expect(page.getByTestId('verb-back')).toBeEnabled();
  await judge.click();
  await expect(chip).toHaveText('Reveal');
  await expect(program.locator('.quiz-correct')).toHaveCount(1);
  await page.getByTestId('verb-back').click();
  await expect(chip).toHaveText('Question');
  await expect(program.locator('.quiz-correct')).toHaveCount(0);
  await expect(program.locator('.quiz')).not.toHaveClass(/quiz-locked/);
  // On the first step there is nowhere to go back to.
  await expect(page.getByTestId('verb-back')).toBeDisabled();

  // ⟲ RESET, where the recovery list was: from a locked pick straight to the first step, still on
  // air - never off, which is all the list's "Back to start" ever did.
  await select.click();
  await lock.click();
  await expect(chip).toHaveText('Locked in');
  await page.getByTestId('cue-actions-reset').click();
  await expect(chip).toHaveText('Question');
  await expect(program.locator('.quiz')).not.toHaveClass(/quiz-locked/);
  await expect(program.locator('.quiz-option.quiz-sel')).toHaveCount(0);
  await expect(page.getByTestId('cue-actions-recovery')).toHaveCount(0);
});

test('the League Table steps: Next and Back move one step on air, Reset keeps it on air at step 1, each quick action shows (#2181)', async ({ page }) => {
  // Owner's studio test, 2026-11-05: "Highlight row" and "Whole table" changed nothing on air, and
  // the recovery list only took the table off or left it as it was. The walk here is the table's
  // steps (whole table, final table) and its one data beat (a highlighted row), read off PROGRAM,
  // the renderer /output runs.
  await bootstrapGraphic(page, { name: 'League Table' });
  await productionFor(page, 'Matchday');

  const chip = page.getByTestId('machine-state-chip');
  const back = page.getByTestId('verb-back');
  const next = page.getByTestId('verb-next');
  const reset = page.getByTestId('cue-actions-reset');
  const highlight = page.getByTestId('cue-action-highlight');
  const final = page.getByTestId('cue-action-final');
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  const board = program.locator('.results-board');
  const lit = program.locator('.results-board-row-on');

  // Two quick actions, named by what they show; "Whole table" is gone, since Back and Reset show it.
  await expect(page.getByTestId('cue-actions').locator('button.pd-action')).toHaveText(['Highlight row', 'Final table']);

  await page.getByTestId('verb-take').click();
  await expect(chip).toHaveText('Enter');
  await expect(program.locator('.results-board-row')).toHaveCount(5);
  await expect(back).toBeDisabled();
  await expect(page.getByTestId('verb-next-target')).toHaveText('Final table');

  // NEXT, then BACK: the final table and back to the provisional one.
  await next.click();
  await expect(chip).toHaveText('Final');
  await expect(board).toHaveClass(/results-board-final/);
  await back.click();
  await expect(chip).toHaveText('Enter');
  await expect(board).not.toHaveClass(/results-board-final/);
  await expect(back).toBeDisabled();

  // HIGHLIGHT ROW lights a row the first time it is pressed (the field starts at row 1), and Back
  // puts the whole table back.
  await highlight.click();
  await expect(chip).toHaveText('Row highlighted');
  await expect(lit).toHaveCount(1);
  await expect(lit).toHaveAttribute('data-row', '1');
  await back.click();
  await expect(chip).toHaveText('Enter');
  await expect(lit).toHaveCount(0);
  await expect(board).not.toHaveClass(/results-board-spotlit/);

  // FINAL TABLE from a highlighted table: the leader's row is the one lit, the highlight goes.
  await highlight.click();
  await expect(lit).toHaveCount(1);
  await final.click();
  await expect(chip).toHaveText('Final');
  await expect(board).toHaveClass(/results-board-final/);
  await expect(lit).toHaveCount(0);

  // RESET: the first step, ON AIR - the board is still drawn, provisional and level.
  await reset.click();
  await expect(chip).toHaveText('Enter');
  await expect(board).not.toHaveClass(/results-board-final/);
  await expect(lit).toHaveCount(0);
  await expect(program.locator('.results-board-row')).toHaveCount(5);
  await expect(board).toHaveCSS('opacity', '1');
  await expect(page.getByTestId('verb-out')).toBeEnabled();
});

test('scorebug actions group by section and drive the clock; a plain lower third shows no actions block', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'Club Scorebug' });
  await productionFor(page, 'Club Match');

  const actions = page.getByTestId('cue-actions');
  await expect(actions).toBeVisible();
  // The machine's controls carry their own sections ("Clock", "Match") — the panel renders
  // them as labelled groups, not one undifferentiated row.
  await expect(actions.getByRole('group', { name: 'Clock', exact: true })).toBeVisible();
  await expect(actions.getByRole('group', { name: 'Match', exact: true })).toBeVisible();

  await page.getByTestId('verb-take').click();
  const start = page.getByTestId('cue-action-clockStart');
  const stop = page.getByTestId('cue-action-clockStop');
  await expect(start).toBeEnabled();
  await expect(stop).toBeDisabled(); // armed: nothing to stop yet — the guard, mirrored

  await start.click();
  await expect(page.getByTestId('machine-state-chip')).toContainText(/running/i);
  await expect(stop).toBeEnabled();
  await expect(start).toBeDisabled();

  // ⟲ Reset moves the board to its first step and leaves the clock group alone: one stray press
  // beside Arrange must never stop a running match clock (#2181). Read off the digits, not the
  // chip: the snap cancels timers and replays every group, so the proof is that the painted
  // clock neither restarts nor freezes.
  const running = page.frameLocator('[data-testid="program-stage"] iframe').locator('[data-start]');
  const startedAt = clockSeconds(await running.textContent());
  await expect.poll(async () => Math.abs(clockSeconds(await running.textContent()) - startedAt), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  const beforeReset = clockSeconds(await running.textContent());
  await page.getByTestId('cue-actions-reset').click();
  await expect(page.getByTestId('machine-state-chip')).toContainText(/running/i);
  await expect(stop).toBeEnabled();
  const afterReset = clockSeconds(await running.textContent());
  expect(Math.abs(afterReset - startedAt), 'Reset did not put the clock back to where it started').toBeGreaterThanOrEqual(Math.abs(beforeReset - startedAt));
  await expect.poll(async () => clockSeconds(await running.textContent()), { timeout: 5_000 }).not.toBe(afterReset);

  // Full time is destructive (one way only) and marked as such.
  await expect(page.getByTestId('cue-action-final')).toHaveClass(/destructive/);

  // #1889: the operator sets the match time by typing it (the cue now stores and resends it), runs
  // the clock, pauses for a stoppage, then sends a goal with ✎ Update. The Update resends the cue's
  // whole value set, the typed time included, and that is a resend, not a correction: PROGRAM's
  // clock stays where it was paused.
  const clock = page.frameLocator('[data-testid="program-stage"] iframe').locator('[data-start]');
  await stop.click();
  await expect(start).toBeEnabled();
  const clockBox = page.getByTestId(`cue-field-${await clock.getAttribute('id')}`);
  await clockBox.fill('30:00');
  await page.getByTestId('verb-update').click();
  await expect(clock).toHaveText('30:00');
  await start.click();
  await expect.poll(async () => clockSeconds(await clock.textContent()), { timeout: 10_000 }).not.toBe(30 * 60);
  await page.waitForTimeout(1100);
  await stop.click();
  await expect(start).toBeEnabled();
  const paused = await clock.textContent();
  await page.waitForTimeout(1100);
  await expect(clock).toHaveText(paused!);
  const score = page.getByTestId('cue-field-f1');
  await score.fill(String(Number((await score.inputValue()) || '0') + 1));
  await page.getByTestId('verb-update').click();
  await expect(page.frameLocator('[data-testid="program-stage"] iframe').locator('#f1')).toHaveText(await score.inputValue());
  await page.waitForTimeout(1100);
  await expect(clock, 'a score Update after a Pause leaves the clock where it was paused').toHaveText(paused!);
});

/** "1:05" -> 65. */
function clockSeconds(text: string | null): number {
  return (text ?? '').trim().split(':').map(Number).reduce((total, n) => total * 60 + n, 0);
}

test('a match board reaches every one of its controls from the cockpit: both clock verbs, the interval, the crests', async ({ page }) => {
  test.setTimeout(120_000);
  // The scorebug test above covers Start/Stop. This covers what Phase 4 actually promised an
  // operator: the REST of the surface — reset, the interval pair, and the fields a two-team
  // board carries that a strip does not (a period breakdown, club colours, two crests).
  await bootstrapGraphic(page, { name: 'House Match Board' });
  await productionFor(page, 'Cup Tie');

  const chip = page.getByTestId('machine-state-chip');
  await page.getByTestId('verb-take').click();

  // FOUR parallel groups, not one. The quiz pilot had a single group, so nothing until now had
  // ever rendered a chip naming several at once. It reads the four state NAMES in the machine's
  // order, never the group ids ("clock:", "play:"), which were author words an operator never saw.
  await expect(chip).toHaveText('Enter · At period start · In play · Live');
  // And it must stay on ONE line inside the header rather than reflowing the panel.
  const chipLines = await chip.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { wrap: cs.whiteSpace, height: Math.round(el.getBoundingClientRect().height) };
  });
  expect(chipLines.wrap).toBe('nowrap');
  expect(chipLines.height).toBeLessThan(30);

  // THE CLOCK, all three verbs. Reset is the one the scorebug test never reached, and it is
  // the one that makes a second half possible without reloading the graphic.
  const start = page.getByTestId('cue-action-clockStart');
  const stop = page.getByTestId('cue-action-clockStop');
  const reset = page.getByTestId('cue-action-clockReset');
  await expect(reset).toBeDisabled();            // armed already: nothing to reset back to
  await start.click();
  await expect(chip).toContainText('Clock running');
  await expect(reset).toBeEnabled();
  // Taken off for a replay and back on, the clock has run on, and Stop is still offered (#4164).
  await page.getByTestId('verb-out').click();
  await expect(chip).not.toContainText('Clock running');
  await page.getByTestId('verb-take').click();
  await expect(chip).toContainText('Clock running');
  await stop.click();
  await expect(chip).toContainText('Clock stopped');
  await reset.click();
  await expect(chip).toContainText('At period start');
  await expect(reset).toBeDisabled();            // back where it started, and the guard says so

  // THE INTERVAL PAIR, which is a different group and must move on its own: holding the clock
  // for an injury is not half time, so these are separate facts and separate buttons.
  const interval = page.getByTestId('cue-action-interval');
  const resume = page.getByTestId('cue-action-resumePlay');
  await expect(resume).toBeDisabled();
  await interval.click();
  await expect(chip).toContainText('Interval');
  await expect(interval).toBeDisabled();
  await resume.click();
  await expect(chip).toContainText('In play');

  // THE FIELDS. A match board carries a period breakdown, two club colours and two crests, and
  // every one of them has to be editable from here — the crest pickers in particular were
  // rendering with no options at all, so a logo could be set from the hosted page and not from
  // the cockpit, which is exactly the divergence the dashboard contract forbids.
  await expect(page.getByTestId('cue-field-f6')).toBeVisible();          // period breakdown
  await expect(page.getByTestId('cue-field-f7')).toHaveAttribute('type', 'color');
  await expect(page.getByTestId('cue-field-f8')).toHaveAttribute('type', 'color');
  for (const logo of ['cue-field-f9', 'cue-field-f10']) {
    const picker = page.getByTestId(logo);
    await expect(picker).toBeVisible();
    await expect(picker).toHaveJSProperty('tagName', 'SELECT');
    // A brand-new board has no crest uploaded yet, so the honest state is an empty picker
    // that SAYS where pictures come from. That sentence is the proof the cockpit now passes
    // the graphic's picture list at all: the hint only renders when a list was supplied and
    // came back empty, so before this it could not appear however many crests existed.
    await expect(picker.locator('xpath=../..')).toContainText("Add pictures in the graphic's Assets tab.");
  }

  // And the scores are steppers now, so a goal is one press rather than a retype.
  const scoreA = page.getByTestId('cue-field-f1');
  await expect(scoreA).toHaveAttribute('type', 'number');
  await scoreA.fill('2');
  await page.getByTestId('verb-update').click();
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  await expect(program.locator('#f1')).toHaveText('2');
});

test('an audience Q&A cue reveals its answer; switching to a plain cue swaps the actions away honestly', async ({ page }) => {
  // A plain lower third in the library first — the leak check needs a second, machine-less
  // graphic in the same production.
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await openWorkingGraphicInEditor(page);
  await page.getByTestId('save-graphic').click();
  await page.getByTestId('save-name').fill('Plain Strap');
  await page.getByTestId('save-confirm').click();
  await expect(page.getByTestId('save-dialog')).toBeHidden();

  await bootstrapGraphic(page, { name: 'House Q&A' });
  await productionFor(page, 'Town Hall');

  const actions = page.getByTestId('cue-actions');
  const answer = page.getByTestId('cue-action-answer');
  await expect(answer).toBeVisible();
  await expect(answer).toBeDisabled();

  await page.getByTestId('verb-take').click();
  await expect(answer).toBeEnabled();
  await answer.click();
  // The answer is a real waypoint on the walk — the event advances it, and once it has been
  // given there is no arrow to fire it again.
  await expect(answer).toBeDisabled();

  // Add the plain lower third to the SAME production and select its cue: the actions block
  // must disappear (no explicit machine — no fake controls), and come back when the Q&A cue
  // is selected again. Nothing leaks between cues.
  await page.getByTestId('add-graphic-pick').selectOption({ label: 'Plain Strap' });
  await page.getByTestId('add-graphic').click();
  const rows = page.getByTestId('cue-list').locator('.pd-cue');
  await expect(rows).toHaveCount(2);
  await rows.nth(1).locator('.pd-cue-label').click();
  await expect(actions).toBeHidden();
  await rows.nth(0).locator('.pd-cue-label').click();
  await expect(actions).toBeVisible();
  await expect(page.getByTestId('cue-action-answer')).toBeVisible();
});

test('± LIVE NUMBERS bumps a figure on air without publishing other staged edits', async ({ page }) => {
  // The podium board is the block's reason to exist: game-show points change on every
  // question, and stepper-then-✎-Update was two presses under pressure. The block itself is
  // generic — any graphic with a `number` field gets it — so this walk is also the podium
  // type's playout proof: per-contestant scores, the spotlight machine beside them.
  await bootstrapGraphic(page, { name: 'House Podiums' });
  await productionFor(page, 'Game Night');

  // Off air: the block renders (the template has number fields), every button waits for Take.
  const block = page.getByTestId('live-block');
  await expect(block).toBeVisible();
  const up = page.getByTestId('live-number-f2-up');
  await expect(up).toBeDisabled();
  // The spotlight index is an ⚡ payload field, so it gets NO bump pair — it is set by its own
  // action, and a second road to it would air a value without the state that gives it meaning.
  await expect(page.getByTestId('live-number-f9-up')).toHaveCount(0);

  await page.getByTestId('verb-take').click();
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  await expect(program.locator('#f2')).toHaveText('0');

  // Stage an edit that must NOT ride the bump: a half-typed name stays staged.
  await page.getByTestId('cue-field-f1').fill('ZO');

  await expect(up).toBeEnabled();
  await up.click();
  await up.click();

  // The bump aired — just that field. The staged name did not.
  await expect(program.locator('#f2')).toHaveText('2');
  await expect(program.locator('#f1')).toHaveText('MAYA');
  // …and the cue kept the new value, so the next ⟳ Take or ✎ Update cannot regress the score.
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('2');

  // ✎ Update still publishes the whole cue — the staged name goes to air the normal way.
  await page.getByTestId('verb-update').click();
  await expect(program.locator('#f1')).toHaveText('ZO');
  await expect(program.locator('#f2')).toHaveText('2');

  // The podium machine drives beside it: spotlight podium 2, judged by the structural guard.
  await page.getByTestId('cue-field-f9').fill('2');
  await page.getByTestId('cue-action-spotlight').click();
  await expect(page.getByTestId('machine-state-chip')).toContainText('spotlit', { ignoreCase: true });
  await expect(program.locator('.scoreboard-podium-2')).toHaveClass(/scoreboard-podium-spot/);
  // A cleared name collapses its podium — contestant count is content, not a state.
  await page.getByTestId('cue-field-f7').fill('');
  await page.getByTestId('verb-update').click();
  await expect(program.locator('.scoreboard-podium-4')).toHaveClass(/scoreboard-podium-empty/);
});

test('a scoreboard GOAL raises the flag AND moves that side\'s score on the same press', async ({ page }) => {
  // Owner, 2026-08-23, running a match live: "no reason to play the goal animation if the
  // number doesn't change". The scoreboard type's goal controls carry an `adjust` - the press
  // sends the event with that side's score moved by one as its payload, so the flag and the
  // figure land together (or not at all), the cue keeps the new figure, and the next press
  // counts from it. The ± steppers stay the correction road.
  await bootstrapGraphic(page, { name: 'House Score' });
  await productionFor(page, 'Derby');

  const goalA = page.getByTestId('cue-action-goalA');
  const goalB = page.getByTestId('cue-action-goalB');
  await expect(goalA).toBeDisabled(); // off air: nothing to score on yet
  await page.getByTestId('verb-take').click();
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  await expect(program.locator('#f1')).toHaveText('0');
  await expect(goalA).toBeEnabled();

  // Stage an edit that must NOT ride the goal: a half-typed name stays staged.
  await page.getByTestId('cue-field-f0').fill('HOM');

  await goalA.click();
  await expect(page.getByTestId('machine-state-chip')).toContainText('Flag');
  await expect(program.locator('#f1')).toHaveText('1');
  await expect(program.locator('#f0')).toHaveText('HOME'); // the staged name did not air
  // A second goal while the flag is up: still pressable (the self-arrow), counts from 1.
  await expect(goalA).toBeEnabled();
  await goalA.click();
  await expect(program.locator('#f1')).toHaveText('2');
  await expect(program.locator('#f3')).toHaveText('0'); // the other side did not move
  // The cue holds the figure air shows, so a later ✎ Update cannot regress it.
  await expect(page.getByTestId('cue-field-f1')).toHaveValue('2');

  await goalB.click();
  await expect(program.locator('#f3')).toHaveText('1');
  await expect(page.getByTestId('cue-field-f3')).toHaveValue('1');

  // Clear flag takes the marker down and moves nothing.
  await page.getByTestId('cue-action-clearFlag').click();
  await expect(page.getByTestId('machine-state-chip')).toContainText('No flag');
  await expect(program.locator('#f1')).toHaveText('2');

  // The correction road: the stepper still exists for a score, and a disallowed goal comes off.
  await page.getByTestId('live-number-f1-down').click();
  await expect(program.locator('#f1')).toHaveText('1');
  // ...and the next goal counts from the corrected figure, not from a stale one.
  await goalA.click();
  await expect(program.locator('#f1')).toHaveText('2');

  // Enter held on a button that sends to air is one press (#4988). A size that is being set runs on.
  const hold = async (testId: string) => {
    await page.getByTestId(testId).focus();
    for (let n = 0; n < 4; n++) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await page.waitForTimeout(500);
  };
  await hold('live-number-f1-up');
  await expect(program.locator('#f1')).toHaveText('3');
  await hold('live-number-f1-down');
  await expect(program.locator('#f1')).toHaveText('2');
  await hold('cue-action-goalA');
  await expect(program.locator('#f1')).toHaveText('3');
  await page.getByTestId('live-number-f1-down').click();
  await expect(program.locator('#f1')).toHaveText('2');
  if (!(await page.getByTestId('adjust-larger').isVisible())) await page.getByTestId('cue-adjust-toggle').click();
  await hold('adjust-larger');
  await expect(page.getByTestId('adjust-size')).toHaveValue('120');

  // ✎ Update publishes the whole cue: the staged name airs, the scores hold.
  await page.getByTestId('verb-update').click();
  await expect(program.locator('#f0')).toHaveText('HOM');
  await expect(program.locator('#f1')).toHaveText('2');
  await expect(program.locator('#f3')).toHaveText('1');

  // A half point is kept, by the goal and by the stepper alike (#4151).
  await page.getByTestId('cue-field-f1').fill('2.5');
  await page.getByTestId('verb-update').click();
  await expect(program.locator('#f1')).toHaveText('2.5');
  await goalA.click();
  await expect(program.locator('#f1')).toHaveText('3.5');
  await page.getByTestId('live-number-f1-down').click();
  await expect(program.locator('#f1')).toHaveText('2.5');
});

test('± LIVE NUMBERS on the EXPORTED controller: the bump is a partial, carrying that field alone', async ({ page, context }) => {
  test.setTimeout(180_000);
  // The same rule as the test above, on the surface a show drops to when the network dies -
  // the exported local-control package, driven through the bundled relay. It matters MORE
  // here: this is the fallback an operator reaches for under pressure, and it used to
  // republish the cue's whole value set on every stepper press, so a half-typed name went to
  // air riding a goal.
  //
  // The assertion is the WIRE, not the DOM. What an exported operator surface puts on the
  // relay is the contract every receiver (and the log's own recovery replay) reads; a screen
  // that happens to look right can still be shipping the wrong payload, which is exactly how
  // this survived. So the rows are read straight off the in-spec relay and their SHAPE checked.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const b64 = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    // sb22 House Podiums: four scores (number) beside a spotlight index (number, but carried
    // as the ⚡ action's PAYLOAD) - both halves of §7c's derivation in one graphic.
    const tpl = variantById('sb22')!.create({});
    const { doc } = createGraphic(tpl, { name: 'House Podiums' });
    const show = shows.createShowNamed('Game Night');
    shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
    const fresh0 = shows.loadShows().find((s) => s.id === show.id)!;
    shows.updateShowCue(show.id, fresh0.cues![0].id, { label: 'Round one' });
    const fresh = shows.loadShows().find((s) => s.id === show.id)!;
    const zip = await buildShowZipFor(fresh, 'html-overlay');
    return zip.generateAsync({ type: 'base64' });
  });

  const zip = await JSZip.loadAsync(b64, { base64: true });
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    // Strip whatever folder the production's own name produced - the package is named after
    // the show, not a hard-coded slug.
    if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  }
  const manifest = JSON.parse(files.get('payload.json')!) as { graphics: { file: string }[] };
  const { serve, rows } = relayServe(files);
  const origin = 'http://podium-host.local';

  // The OBS side: the overlay addressed as the program source. Managed, so it waits for the log.
  const air = await context.newPage();
  await routeOrigin(air, origin, serve);
  await air.goto(`${origin}/${manifest.graphics[0].file}?stream=program`, { waitUntil: 'load' });

  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');
  await ctl.locator('.cue', { hasText: 'Round one' }).click();

  // OFF AIR the pair is GREYED, not quietly repurposed (docs/PLAYOUT_DASHBOARD.md §7c): a
  // control that acts on air has nothing to act on until the cue is taken, and a press that
  // silently staged instead looked exactly like a bump that did not work.
  const scoreSteps = ctl.locator('.field', { hasText: /^F2 · / }).locator('button.step');
  await expect(scoreSteps.first()).toBeDisabled();
  await expect(scoreSteps.last()).toBeDisabled();
  await expect(scoreSteps.first()).toHaveAttribute('title', /not on air\. Take it first\./);
  // The exclusion keeps its own meaning: an ⚡ payload field's pair never airs anything, so it
  // stages at all times and greying it would strand the only stepper the field has.
  await expect(ctl.locator('.field', { hasText: /^F9 · / }).locator('button.step').first()).toBeEnabled();

  await ctl.locator('#v-take').click();
  await expect(ctl.locator('.cue').first()).toHaveClass(/on-air/, { timeout: 10_000 });
  await expect(air.locator('#f2')).toHaveText('0', { timeout: 10_000 });
  // …and the take is what enables it, on the controller's own log poll.
  await expect(scoreSteps.first()).toBeEnabled({ timeout: 10_000 });

  // ONE LOG READ AT A TIME: while an answer is out, no second read asks for the same rows.
  // The page's own reads; its monitors are frames that follow the log themselves.
  const parked: Route[] = [];
  await ctl.route(`${origin}/relay/log**`, (route) => (route.request().frame() === ctl.mainFrame() ? void parked.push(route) : route.fallback()));
  await expect.poll(() => parked.length).toBe(1);
  await ctl.waitForTimeout(600);
  expect(parked.length).toBe(1);
  // A read that is never answered does not stop the page following the log.
  await expect.poll(() => parked.length, { timeout: 10_000 }).toBe(2);
  await ctl.unroute(`${origin}/relay/log**`);
  for (const route of parked) await serve(route);

  /** Every PROGRAM `update` this page has sent, newest last. */
  const programUpdates = () =>
    rows.filter((r) => r.stream === 'program' && (r.msg as { t: string }).t === 'update')
      .map((r) => (r.msg as { data: Record<string, string> }).data);

  // Stage an edit that must NOT ride the bump: a half-typed name. Typing STAGES on this
  // surface too: an edit to the cue that is up waits for ✎ Update.
  const nameRow = ctl.locator('.field', { hasText: /^F1 · / });
  await nameRow.locator('input[type="text"]').fill('ZO');
  await ctl.waitForTimeout(300);
  expect(programUpdates().some((d) => d.f1 === 'ZO')).toBe(false);
  await expect(air.locator('#f1')).toHaveText('MAYA');

  // THE BUMP. One press, one row, one key.
  const scoreRow = ctl.locator('.field', { hasText: /^F2 · / });
  const before = programUpdates().length;
  await scoreRow.locator('button.step', { hasText: '+' }).click();
  await expect.poll(() => programUpdates().length).toBe(before + 1);
  expect(programUpdates()[before]).toEqual({ f2: '1' });
  await scoreRow.locator('button.step', { hasText: '−' }).click();
  await expect.poll(() => programUpdates().length).toBe(before + 2);
  expect(programUpdates()[before + 1]).toEqual({ f2: '0' });

  // The aired board moved and the staged name did not travel with it…
  await expect(scoreRow.locator('input[type="number"]')).toHaveValue('0');
  await expect(air.locator('#f1')).toHaveText('MAYA');
  // …and the cue kept the bumped value, so the next ⟳ Take or ✎ Update cannot regress it.
  await scoreRow.locator('button.step', { hasText: '+' }).click();
  await expect(air.locator('#f2')).toHaveText('1', { timeout: 10_000 });

  // §7c's EXCLUSION: the spotlight index is an ⚡ payload field, so its stepper airs nothing -
  // it is set by its own action, and a second road to it would air a value without the state
  // that gives it meaning. Pressing + there stages, exactly like typing.
  const spotRow = ctl.locator('.field', { hasText: /^F9 · / });
  const beforeSpot = programUpdates().length;
  await spotRow.locator('button.step', { hasText: '+' }).click();
  await ctl.waitForTimeout(400);
  expect(programUpdates().length).toBe(beforeSpot);
  // The ⚡ action is how that number reaches air, carrying the state that explains it: the
  // staged 2 (the field ships as 1, #2268).
  await ctl.locator('#editor-events').getByRole('button', { name: '⚡ Spotlight' }).click();
  await expect(air.locator('.scoreboard-podium-2')).toHaveClass(/scoreboard-podium-spot/, { timeout: 10_000 });

  // ✎ Update stays the deliberate other half: the WHOLE value set, staged name included.
  await ctl.locator('#v-update').click();
  await expect(air.locator('#f1')).toHaveText('ZO', { timeout: 10_000 });
  const last = programUpdates()[programUpdates().length - 1];
  expect(last.f1).toBe('ZO');
  expect(Object.keys(last).length).toBeGreaterThan(1);
  expect(last.f2).toBe('1');   // the bump survived the full publish rather than being undone

  await ctl.close();
  await air.close();
});

test('a GOAL on the EXPORTED controller carries the new score as the event\'s payload', async ({ page, context }) => {
  test.setTimeout(180_000);
  // The third renderer of the one-control doctrine (docs/CONTROL_PANEL_PARITY.md): the exported
  // controller ships without controlModel.ts, so it carries its own copy of the adjust rule.
  // Asserted on the WIRE, like the bump above - one row, the event with the moved figure as
  // its payload, and the controller's own box moved with it.
  // One clock for every page of the context: the event card's seconds pass on it.
  await page.clock.install();
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const b64 = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { withPinnedGraphic } = await __noacgImport('/src/model/profile.ts');
    const tpl = variantById('sb03')!.create({});
    // The graphic says how low this score goes (#4083).
    tpl.js = tpl.js.replace('"adjust": { "f1": 1 }', '"adjust": { "f1": 1 }, "min": { "f1": 0 }');
    const { doc } = createGraphic(tpl, { name: 'House Score' });
    const show = shows.createShowNamed('Derby');
    shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
    const fresh0 = shows.loadShows().find((s) => s.id === show.id)!;
    shows.updateShowCue(show.id, fresh0.cues![0].id, { label: 'Kick-off' });
    const card = variantById('sb17')!.create({});
    shows.addGraphicToShow(show.id, card, { graphicId: createGraphic(card, { name: 'Event Card' }).doc!.id });
    const pool = shows.loadShows().find((s) => s.id === show.id)!.graphics.map((g) => g.name);
    shows.setShowProfile(show.id, withPinnedGraphic(undefined, pool[1], true, pool));
    const fresh = shows.loadShows().find((s) => s.id === show.id)!;
    return (await buildShowZipFor(fresh, 'html-overlay')).generateAsync({ type: 'base64' });
  });
  const zip = await JSZip.loadAsync(b64, { base64: true });
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  }
  const manifest = JSON.parse(files.get('payload.json')!) as { graphics: { file: string }[] };
  const { serve, rows } = relayServe(files);
  const origin = 'http://derby-host.local';
  const air = await context.newPage();
  await routeOrigin(air, origin, serve);
  await air.goto(`${origin}/${manifest.graphics[0].file}?stream=program`, { waitUntil: 'load' });
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');
  await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f1')).toHaveText('0', { timeout: 10_000 });

  const programEvents = () =>
    rows.filter((r) => r.stream === 'program' && (r.msg as { t: string }).t === 'event')
      .map((r) => r.msg as { event: string; payload?: Record<string, string> });
  const goalA = ctl.locator('#editor-events').getByRole('button', { name: '⚡ Goal A' });
  await goalA.click();
  await expect.poll(() => programEvents().length).toBe(1);
  const cue = (rows.findLast((r) => (r.msg as { t: string }).t === 'cue')!.msg as { cue: string }).cue;
  // What the package prepared rides along, so that a page opened later keeps the score off air too (#5015).
  expect(programEvents()[0]).toEqual({ t: 'event', event: 'goalA', payload: { f1: '1' }, cue, prepared: { f1: '0' } });
  await expect(air.locator('#f1')).toHaveText('1', { timeout: 10_000 });
  // The box moved with the press, and the second goal counts from it.
  await expect(ctl.locator('.field', { hasText: /^F1 · / }).locator('input[type="number"]')).toHaveValue('1');
  await goalA.click();
  await expect.poll(() => programEvents().length).toBe(2);
  expect(programEvents()[1].payload).toEqual({ f1: '2' });
  await expect(air.locator('#f1')).toHaveText('2', { timeout: 10_000 });
  // The other side is untouched, and a ⟳ re-take carries the goals rather than regressing them.
  await expect(air.locator('#f3')).toHaveText('0');
  await ctl.locator('#v-update').click();
  await expect(air.locator('#f1')).toHaveText('2', { timeout: 10_000 });
  // A half point is kept (#4151), typed with a comma too (#4944).
  await ctl.locator('.field', { hasText: /^F1 · / }).locator('input[type="number"]').press('ControlOrMeta+a');
  await ctl.locator('.field', { hasText: /^F1 · / }).locator('input[type="number"]').pressSequentially('2,5');
  await ctl.locator('#v-update').click();
  await expect(air.locator('#f1')).toHaveText('2.5', { timeout: 10_000 });
  await goalA.click();
  await expect(air.locator('#f1')).toHaveText('3.5', { timeout: 10_000 });
  // The − stops at the graphic's lowest figure.
  const less = ctl.locator('.field', { hasText: /^F1 · / }).getByRole('button', { name: '−' });
  const sent = () =>
    rows.filter((r) => r.stream === 'program' && (r.msg as { t: string }).t === 'update')
      .map((r) => (r.msg as { data: Record<string, string> }).data)
      .filter((d) => Object.keys(d).join() === 'f1').map((d) => d.f1);
  for (let press = 1; press <= 5; press++) {
    await less.click();
    await expect.poll(() => sent().length).toBe(press);
  }
  expect(sent()).toEqual(['2.5', '1.5', '0.5', '0', '0']);
  await expect(air.locator('#f1')).toHaveText('0', { timeout: 10_000 });

  // An event card takes itself off after seven seconds and the relay's log holds no row for it: the
  // controller reads it from its own PROGRAM, and one Take shows the next (#4163).
  const card = ctl.locator('.cue').nth(1);
  const plays = () => rows.filter((r) => r.stream === 'program' && (r.msg as { t: string }).t === 'play').length;
  const before = plays();
  await card.click();
  await ctl.locator('#v-take').click();
  await expect(card).toHaveClass(/on-air/);
  await playFor(ctl, 6_000);
  await expect(card).toHaveClass(/on-air/);
  await expect(ctl.getByTestId('live-card-state')).toHaveText('On air');
  await playFor(ctl, 3_000);
  await expect(card).not.toHaveClass(/on-air/, { timeout: 3_000 });
  await expect(ctl.getByTestId('live-card-state')).toHaveText('Off air');
  await playFor(ctl, 1_000); // past the hold of a press just after a card went off by itself (#4915)
  await ctl.locator('#v-take').click();
  await expect.poll(plays).toBe(before + 2);
  await expect(card).toHaveClass(/on-air/);

  // A reload reads the card back from the log, which never says it left: PROGRAM does again.
  await playFor(ctl, 9_000);
  await expect(card).not.toHaveClass(/on-air/, { timeout: 3_000 });
  await ctl.reload({ waitUntil: 'load' });
  await expect(ctl.locator('.cue', { hasText: 'Kick-off' })).toHaveClass(/on-air/, { timeout: 10_000 });
  await expect(card).toHaveClass(/on-air/);
  await playFor(ctl, 9_000);
  await expect(card).not.toHaveClass(/on-air/, { timeout: 3_000 });
  await playFor(ctl, 1_000);
  await card.click();
  await ctl.locator('#v-take').click();
  await expect.poll(plays).toBe(before + 3);
  await playFor(ctl, 9_000);
  await expect(ctl.getByTestId('live-card-state')).toHaveText('Off air');

  // The per-graphic panel plays it with no cue row, twice: its card says up, and off when its seconds are over.
  const { graphic } = rows.findLast((r) => (r.msg as { t: string }).t === 'play')!;
  rows.push({ id: rows.at(-1)!.id + 1, graphic, stream: 'program', msg: { t: 'cue', cue: null } });
  for (const time of ['once', 'again']) {
    rows.push({ id: rows.at(-1)!.id + 1, graphic, stream: 'program', msg: { t: 'play' } });
    await expect(ctl.getByTestId('live-card-state'), time).toHaveText('On air');
    await playFor(ctl, 5_000);
    await expect(ctl.getByTestId('live-card-state'), time).toHaveText('On air');
    await playFor(ctl, 4_000);
    await expect(ctl.getByTestId('live-card-state'), time).toHaveText('Off air');
  }

  await ctl.close();
  await air.close();
});

test('the EXPORTED controller editor presses through the live-press rule: counted from air, kept only when the relay takes them, held in order (#1727)', async ({ page, context }) => {
  test.setTimeout(120_000);
  // Every page below runs on an installed clock, in real time until the silent press moves it on.
  await page.clock.install();
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const b64 = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const tpl = variantById('sb03')!.create({});
    const { doc } = createGraphic(tpl, { name: 'House Score' });
    const show = shows.createShowNamed('Derby Rule');
    shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
    const fresh0 = shows.loadShows().find((s) => s.id === show.id)!;
    shows.updateShowCue(show.id, fresh0.cues![0].id, { label: 'Kick-off' });
    const fresh = shows.loadShows().find((s) => s.id === show.id)!;
    return (await buildShowZipFor(fresh, 'html-overlay')).generateAsync({ type: 'base64' });
  });
  const zip = await JSZip.loadAsync(b64, { base64: true });
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  }
  const { serve, rows } = relayServe(files);
  const origin = 'http://derby-rule.local';
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');
  const program = (from = 0) => rows.slice(from).filter((r) => r.stream === 'program');
  const goalA = ctl.locator('#editor-events').getByRole('button', { name: '⚡ Goal A' });
  const f1 = ctl.locator('.field', { hasText: /^F1 · / }).locator('input[type="number"]');
  const f3Row = ctl.locator('.field', { hasText: /^F3 · / });

  // Previewed first, so the second controller below boots at a log head past 0.
  await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  await ctl.locator('#v-preview').click();
  await expect.poll(() => rows.length).toBeGreaterThan(0);
  await ctl.locator('#v-take').click();
  await expect(ctl.locator('.cue', { hasText: 'Kick-off' })).toHaveClass(/on-air/, { timeout: 10_000 });

  // A correction typed and not aired is never the base of a press; air (0) is.
  await f1.fill('20');
  await f3Row.locator('input[type="number"]').fill('9');
  let before = rows.length;
  await goalA.click();
  await expect.poll(() => program(before).length).toBe(1);
  const cue = (rows.findLast((r) => (r.msg as { t: string }).t === 'cue')!.msg as { cue: string }).cue;
  expect(program(before)[0].msg).toEqual({ t: 'event', event: 'goalA', payload: { f1: '1' }, cue, prepared: { f1: '0' } });
  await expect(f1).toHaveValue('1');
  await f3Row.locator('button.step', { hasText: '+' }).click();
  await expect.poll(() => program(before).length).toBe(2);
  expect(program(before)[1].msg).toEqual({ t: 'update', data: { f3: '1' }, cue, prepared: { f3: '0' } });
  await expect(f3Row.locator('input[type="number"]')).toHaveValue('1');

  // A press whose send fails writes nothing into the cue: its box keeps the aired figure,
  // and ✎ Update sends that, not the figure that never aired.
  await ctl.route(`${origin}/relay/send`, (route) => route.abort(), { times: 1 });
  let failures = 0;
  ctl.on('requestfailed', (r) => void (r.url().endsWith('/relay/send') && failures++));
  await goalA.click();
  await expect.poll(() => failures).toBe(1);
  await expect(f1).toHaveValue('1');
  before = rows.length;
  await ctl.locator('#v-update').click();
  await expect.poll(() => program(before).length).toBe(1);
  expect((program(before)[0].msg as { data: Record<string, string> }).data.f1).toBe('1');

  // A ✎ Update made while a press is still out carries the press's figure, and once the relay takes
  // it the cue keeps that figure, even when the press itself then fails.
  const outstanding: Route[] = [];
  await ctl.route(`${origin}/relay/send`, (route) => void outstanding.push(route), { times: 1 });
  await goalA.click();
  await expect.poll(() => outstanding.length).toBe(1);
  before = rows.length;
  await ctl.locator('#v-update').click();
  await expect.poll(() => program(before).length).toBe(1);
  expect((program(before)[0].msg as { data: Record<string, string> }).data.f1).toBe('2');
  await outstanding[0].abort();
  await expect.poll(() => failures).toBe(2);
  await expect(f1).toHaveValue('2');

  // An older press still out never stands over a newer one the relay took: +1 held (3), +1 taken
  // (4), and ✎ Update sends 4. The second waits for the first, whose answer never comes, for a send's
  // window (7 s), and then goes counting both.
  const older: Route[] = [];
  await ctl.route(`${origin}/relay/send`, (route) => void older.push(route), { times: 1 });
  await goalA.click();
  await expect.poll(() => older.length).toBe(1);
  before = rows.length;
  await goalA.click();
  await ctl.waitForTimeout(300);
  expect(program(before), 'the second press waits for the first').toEqual([]);
  await letPass(ctl, 7_000);
  await expect.poll(() => program(before).length).toBe(1);
  expect(program(before)[0].msg).toEqual({ t: 'event', event: 'goalA', payload: { f1: '4' }, cue, prepared: { f1: '0' } });
  await expect(f1).toHaveValue('4');
  await ctl.locator('#v-update').click();
  await expect.poll(() => program(before).length).toBe(2);
  expect((program(before)[1].msg as { data: Record<string, string> }).data.f1).toBe('4');
  await older[0].abort();
  await expect.poll(() => failures).toBe(3);
  await expect(f1).toHaveValue('4');

  // A press with no answer in its send window (7 s, as the ledger lets it go) leaves the cue's
  // values with it: ✎ Update then sends what aired (4), not the figure still unanswered.
  const silent: Route[] = [];
  await ctl.route(`${origin}/relay/send`, (route) => void silent.push(route), { times: 1 });
  await goalA.click();
  await expect.poll(() => silent.length).toBe(1);
  await expect(f1).toHaveValue('5');
  await letPass(ctl, 7_000);
  await expect(f1).toHaveValue('4', { timeout: 3_000 });
  before = rows.length;
  await ctl.locator('#v-update').click();
  await expect.poll(() => program(before).length).toBe(1);
  expect((program(before)[0].msg as { data: Record<string, string> }).data.f1).toBe('4');
  await silent[0].abort();
  await expect.poll(() => failures).toBe(4);

  // Presses held during a second controller's boot read each count from the figure the one
  // before it sends. That page boots at the log's head, its walk of the log held open; it learns the
  // cue on air from its poll once this page takes it again.
  await ctl.locator('#v-out').click();
  await expect(ctl.locator('.cue', { hasText: 'Kick-off' })).not.toHaveClass(/on-air/, { timeout: 10_000 });
  const late = await context.newPage();
  await routeOrigin(late, origin, serve);
  // The read's own end is the only release: its 5 s fallback is off on this page, so the presses
  // below are held however long a slow machine takes to reach them.
  await late.addInitScript(() => {
    const later = window.setTimeout;
    window.setTimeout = ((run: TimerHandler, ms?: number, ...rest: unknown[]) => (ms === 5000 ? 0 : later(run, ms, ...rest))) as typeof window.setTimeout;
  });
  const walks: Route[] = [];
  await late.route(
    (url) => url.pathname === '/relay/log' && url.searchParams.get('after') === '0',
    (route) => void walks.push(route),
  );
  await late.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(late.locator('#mode')).toContainText('SHOW');
  await expect.poll(() => walks.length).toBeGreaterThan(0);
  await ctl.locator('#v-take').click();
  await expect(late.locator('.cue', { hasText: 'Kick-off' })).toHaveClass(/on-air/, { timeout: 10_000 });
  before = rows.length;
  const lateGoal = late.locator('#editor-events').getByRole('button', { name: '⚡ Goal A' });
  await lateGoal.click();
  await lateGoal.click();
  await late.waitForTimeout(500);
  expect(program(before), 'held until the boot read is done').toEqual([]);
  for (const walk of walks) await serve(walk);
  await expect.poll(() => program(before).length).toBe(2);
  expect(program(before).map((r) => (r.msg as { payload?: Record<string, string> }).payload)).toEqual([{ f1: '5' }, { f1: '6' }]);
  await late.close();

  /** A controller whose boot read is held open until `read` is called. */
  const booting = async () => {
    const p = await context.newPage();
    await routeOrigin(p, origin, serve);
    await p.addInitScript(() => {
      const real = window.setTimeout;
      window.setTimeout = ((run: TimerHandler, ms?: number, ...rest: unknown[]) => (ms === 5000 ? 0 : real(run, ms, ...rest))) as typeof window.setTimeout;
    });
    const reads: Route[] = [];
    await p.route(
      (url) => url.pathname === '/relay/log' && url.searchParams.get('after') === '0',
      (route) => void reads.push(route),
    );
    await p.goto(`${origin}/controller.html`, { waitUntil: 'load' });
    await expect.poll(() => reads.length).toBeGreaterThan(0);
    await expect(p.locator('#mode')).toContainText('SHOW');
    return { p, read: async () => { for (const r of reads) await serve(r); } };
  };
  type Msg = { t: string; payload?: Record<string, string>; data?: Record<string, string> };
  const sent = (from: number) => program(from).map((r) => r.msg as Msg);
  const goalOn = (p: Page) => p.locator('#editor-events').getByRole('button', { name: '⚡ Goal A' });

  // Held for the boot read, a press and the ✎ Update pressed after it still reach the relay in that
  // order, and the Update carries the press's figure.
  const later = await booting();
  await ctl.locator('#v-retake').click();
  await expect(later.p.locator('.cue', { hasText: 'Kick-off' })).toHaveClass(/on-air/, { timeout: 10_000 });
  before = rows.length;
  await goalOn(later.p).click();
  await later.p.locator('#v-update').click();
  await later.read();
  await expect.poll(() => sent(before).map((m) => m.t)).toEqual(['event', 'update']);
  expect(sent(before)[1].data!.f1).toBe(sent(before)[0].payload!.f1);
  await later.p.close();

  // So do a press off air and the Take after it: the Take never ends or overtakes it.
  await ctl.locator('#v-out').click();
  await expect(ctl.locator('.cue', { hasText: 'Kick-off' })).not.toHaveClass(/on-air/, { timeout: 10_000 });
  const offAir = await booting();
  before = rows.length;
  await goalOn(offAir.p).click();
  await offAir.p.locator('#v-take').click();
  await offAir.read();
  await expect.poll(() => sent(before).map((m) => m.t)).toEqual(['event', 'update', 'play', 'cue']);
  await offAir.p.close();
  await expect(ctl.locator('.cue', { hasText: 'Kick-off' })).toHaveClass(/on-air/, { timeout: 10_000 });

  // A press waits for an ✎ Update made while it was already waiting, so the Update's older figure can
  // never land on top of it: goal (out), goal (waiting), Update (out), and the first goal answered.
  const queue: Route[] = [];
  await ctl.route(`${origin}/relay/send`, (route) => void queue.push(route), { times: 2 });
  before = rows.length;
  await goalA.click();
  await goalA.click();
  await expect.poll(() => queue.length).toBe(1);
  await ctl.locator('#v-update').click();
  await expect.poll(() => queue.length).toBe(2);
  await serve(queue[0]);
  await expect.poll(() => program(before).length).toBe(1);
  await ctl.waitForTimeout(300);
  expect(program(before).length, 'the waiting press waits for the Update too').toBe(1);
  await serve(queue[1]);
  await expect.poll(() => program(before).length).toBe(3);
  const figures = program(before).map((r) => {
    const m = r.msg as { payload?: Record<string, string>; data?: Record<string, string> };
    return Number((m.payload ?? m.data)!.f1);
  });
  expect(figures).toEqual([figures[0], figures[0], figures[0] + 1]);

  // A figure corrected and sent while a press waits stands: that press, made before it, is not sent.
  await ctl.route(`${origin}/relay/send`, (route) => void queue.push(route), { times: 1 });
  before = rows.length;
  await goalA.click();
  await goalA.click();
  await expect.poll(() => queue.length).toBe(3);
  await expect(ctl.locator('#feed')).toContainText('Waiting for the relay: a press on House Score');
  await f1.fill('2');
  await ctl.locator('#v-update').click();
  await expect.poll(() => program(before).length).toBe(1);
  await serve(queue[2]);
  await expect(ctl.locator('#feed')).toContainText('Nothing sent: Kick-off was corrected after the press.');
  expect(sent(before).map((m) => m.t)).toEqual(['update', 'event']);

  // A correction whose send failed reached nothing, so it ends no press: neither the one before it,
  // made earlier than the press, nor a failed one is read in its place.
  const lost: Route[] = [];
  await ctl.locator('#v-update').click();
  await expect.poll(() => program(before).length).toBe(3);
  // Typing refreshes PREVIEW, so only the program sends are held.
  const hold = (route: Route) => (route.request().postData()!.includes('"program"') ? void lost.push(route) : route.fallback());
  await ctl.route(`${origin}/relay/send`, hold);
  const onAir = rows.length;
  await f1.fill('5');
  await ctl.locator('#v-update').click();
  await goalA.click();
  await expect.poll(() => lost.length).toBe(1);
  await f1.fill('7');
  await ctl.locator('#v-update').click();
  await expect.poll(() => lost.length).toBe(2);
  await ctl.locator('#v-update').click();
  await expect.poll(() => lost.length).toBe(3);
  await ctl.unroute(`${origin}/relay/send`, hold);
  for (const route of lost) await route.abort();
  await expect.poll(() => sent(onAir).map((m) => m.t)).toEqual(['event']);
  expect(sent(onAir)[0].payload!.f1).toBe('3');
  await f1.fill('2');
  before = rows.length;

  // After an Out and a Take, two quick goals wait for both to be back in the log: the Out clears what
  // is on air, and one goal must not count from before it.
  await ctl.locator('#v-update').click();
  await expect.poll(() => program(before).length).toBe(1);
  let release = () => {};
  const until = new Promise<void>((resolve) => (release = resolve));
  await ctl.route(
    (url) => url.pathname === '/relay/log',
    async (route) => {
      await until;
      await serve(route);
    },
  );
  await ctl.waitForTimeout(300);
  before = rows.length;
  await ctl.locator('#v-out').click();
  await ctl.locator('#v-retake').click();
  await goalA.click();
  await goalA.click();
  await ctl.waitForTimeout(500);
  expect(sent(before).map((m) => m.t)).toEqual(['stop', 'cue', 'update', 'play', 'cue']);
  release();
  await expect.poll(() => program(before).length).toBe(7);
  expect(sent(before).slice(5).map((m) => m.payload!.f1)).toEqual(['3', '4']);

  await ctl.close();
});

// ── THE MATCH CLOCK ACROSS A RENDERER RELOAD (docs/SPORTS_PACK.md) ────────────────────────────
// A clock is the one value that keeps moving with nobody commanding it, so a log of what was
// SENT cannot rebuild it. The hosted /output renderer has attached a time origin since
// 2026-08-19; the EXPORT door — the rehearsed backup when the network fails — did not, so a
// browser source reloaded mid-match came back at whatever the last Take carried and re-ran from
// there. Visibly wrong, on air, at the moment something has already gone wrong.
//
// These two cover the two exported operator surfaces a package ships. Both assert against REAL
// ELAPSED TIME or the WIRE rather than a fixed string: the clock is supposed to have kept
// running, so the only honest assertion is that it did.

/** Seconds behind the sb09 board's 10:00 start, from its rendered "M:SS". */
function behindStart(text: string): number {
  const [m, s] = text.trim().split(':');
  return 10 * 60 - ((parseInt(m, 10) || 0) * 60 + (parseInt(s, 10) || 0));
}

test('an exported package recovers a running match clock when the renderer reloads', async ({ page, context }) => {
  test.setTimeout(120_000);
  await bootstrapGraphic(page, { name: 'House Match Board' });
  await openExportWindow(page, 'SPX export');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Validate & download/ }).click(),
  ]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const files = new Map<string, string>();
  let root = '';
  for (const name of Object.keys(zip.files)) {
    if (zip.files[name].dir) continue;
    if (!root) root = `${name.split('/')[0]}/`;
    files.set(name.replace(root, ''), await zip.file(name)!.async('string'));
  }
  const graphicFile = [...files.keys()].find((n) => n.endsWith('.html') && n !== 'controlpanel.shtml')!;
  // A plain static host, NOT the relay: this is the BroadcastChannel pairing (the panel and the
  // graphic in one browser), which is the transport that carries the recovery replay.
  const serve = (route: Route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\//, '') || graphicFile;
    const body = files.get(path);
    if (body == null) return route.fulfill({ status: 404, body: 'nf' });
    const ct = path.endsWith('.css') ? 'text/css' : path.endsWith('.js') ? 'application/javascript' : 'text/html';
    return route.fulfill({ status: 200, contentType: ct, body });
  };
  const origin = 'http://clock-recovery.local';

  const graphic = await context.newPage();
  await graphic.route(`${origin}/**`, serve);
  await graphic.goto(`${origin}/${graphicFile}`, { waitUntil: 'load' });
  const panel = await context.newPage();
  await panel.route(`${origin}/**`, serve);
  await panel.goto(`${origin}/controlpanel.shtml`, { waitUntil: 'load' });
  await expect(panel.locator('.state-chip')).toBeVisible();

  // Kick off: the board airs at 10:00 and the clock starts counting down.
  await panel.getByRole('button', { name: '▶ Play' }).click();
  await expect(graphic.locator('#f5')).toHaveText('10:00');
  await panel.getByRole('button', { name: '⚡ Start clock' }).click();
  await expect(graphic.locator('#f5')).toHaveText('9:55', { timeout: 20_000 });

  // THE WIRE IS THE CONTRACT. What makes recovery possible is that the value the panel logged
  // carries the instant it was true — a plain "10:00" is a HELD time and rebuilds nothing.
  const logged = await panel.evaluate(() => {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)!;
      if (key.startsWith('noacg-log-')) return JSON.parse(localStorage.getItem(key)!) as { data: Record<string, string> };
    }
    return null;
  });
  expect(logged?.data.f5, 'the logged clock value must carry its time origin').toMatch(/^10:00@\d{13}\/10:00\/10:00$/);

  // THE RELOAD. The graphic announces itself, the panel rebuilds it from that log, and what
  // comes back must be the MATCH time — not the value the last Take carried.
  const beforeAt = Date.now();
  const before = behindStart((await graphic.locator('#f5').textContent())!);
  await graphic.reload({ waitUntil: 'load' });
  await expect(graphic.locator('#f5')).not.toHaveText('', { timeout: 10_000 });
  await page.waitForTimeout(3_000);
  const elapsed = (Date.now() - beforeAt) / 1000;
  const after = behindStart((await graphic.locator('#f5').textContent())!);
  // It kept running across the reload: the clock advanced by the wall time that passed, ±1.5 s
  // for the second boundary and the reload itself. Before the fix it came back at 10:00, so
  // `after` went BACKWARDS — the assertion fails by a wide margin rather than by a rounding.
  expect(
    after - before,
    `clock went ${before}s -> ${after}s behind the start over ${elapsed}s of real time`,
  ).toBeGreaterThan(elapsed - 1.5);
  expect(after - before).toBeLessThan(elapsed + 1.5);

  await panel.close();
  await graphic.close();
});

test('the EXPORTED CONTROLLER stamps the clock too: the origin rides the wire before the event', async ({ page, context }) => {
  test.setTimeout(180_000);
  // The same package ships two operator surfaces, and an operator who switches between them must
  // not switch behaviour (docs/CONTROL_PANEL_PARITY.md). The controller drives OBS/vMix through
  // the local relay, so the assertion is the WIRE: a screen that looks right can still be
  // shipping a plain value that rebuilds nothing.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const b64 = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const tpl = variantById('sb09')!.create({});          // House Match Board: f5 counts down from 10:00
    const { doc } = createGraphic(tpl, { name: 'House Match Board' });
    const show = shows.createShowNamed('Cup Tie');
    shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
    const fresh0 = shows.loadShows().find((s) => s.id === show.id)!;
    shows.updateShowCue(show.id, fresh0.cues![0].id, { label: 'Kick-off' });
    const fresh = shows.loadShows().find((s) => s.id === show.id)!;
    return (await buildShowZipFor(fresh, 'html-overlay')).generateAsync({ type: 'base64' });
  });

  const zip = await JSZip.loadAsync(b64, { base64: true });
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  }
  const manifest = JSON.parse(files.get('payload.json')!) as { graphics: { file: string }[] };
  const { serve, rows } = relayServe(files);
  const origin = 'http://clock-controller.local';

  const air = await context.newPage();
  await routeOrigin(air, origin, serve);
  await air.goto(`${origin}/${manifest.graphics[0].file}?stream=program`, { waitUntil: 'load' });
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');
  await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f5')).toHaveText('10:00', { timeout: 10_000 });

  const before = rows.length;
  await ctl.locator('#editor-events').getByRole('button', { name: '⚡ Start clock' }).click();
  await expect.poll(() => rows.length).toBeGreaterThan(before + 1);
  const sent = rows.slice(before).map((r) => r.msg as { t: string; event?: string; data?: Record<string, string> });
  // ORDER MATTERS: the origin has to be in the document by the time startMatchClock runs, or the
  // runtime mints a local one and the wire's origin is never the one on air.
  expect(sent[0].t).toBe('update');
  expect(sent[0].data!.f5, 'the controller must stamp the clock field').toMatch(/^10:00@\d{13}\/10:00\/10:00$/);
  expect(sent[1]).toMatchObject({ t: 'event', event: 'clockStart' });

  // …and it is STAGED into the cue, so the whole value set a later ⟳ TAKE or ✎ Update sends
  // carries the stamped value rather than dragging the running clock back to 10:00.
  const stamped = sent[0].data!.f5;
  const afterEvent = rows.length;
  await ctl.locator('#v-update').click();
  await expect.poll(() => rows.length).toBeGreaterThan(afterEvent);
  const update = rows[rows.length - 1].msg as { t: string; data: Record<string, string> };
  expect(update.data.f5).toBe(stamped);
  // The operator still reads a plain time — the stamp is wire syntax, never something to type past.
  await expect(ctl.locator('.field', { hasText: /^F5 · / }).locator('input[type="text"]')).toHaveValue('10:00');

  // Interval holds the clock too (#4114): the graphic's own Stop, then the banked time.
  const beforeInterval = rows.length;
  await ctl.locator('#editor-events').getByRole('button', { name: '⚡ Interval' }).click();
  await expect.poll(() => rows.length).toBeGreaterThan(beforeInterval + 2);
  const held = rows.slice(beforeInterval).map((r) => r.msg as { t: string; event?: string; data?: Record<string, string> });
  expect(held[0]).toMatchObject({ t: 'event', event: 'interval' });
  expect(held[1]).toMatchObject({ t: 'event', event: 'clockStop' });
  expect(held[2].data!.f5, 'the time at the press, held').toMatch(/^(10:00|9:\d\d)@(p\d{1,3})?\/10:00\/10:00$/);

  await ctl.close();
  await air.close();
});

// ── The desktop scroll model (docs/PLAYOUT_DASHBOARD.md §2) ───────────────────────────────
// Owner report 2026-08-19, from a 1080p monitor: the EDITOR — where scores, names and texts are
// changed mid-show — had its own scrollbar, so operating a graphic with many fields meant
// scrolling a small box inside a page that could not scroll at all. The owner's correction names
// both halves: "I don't mind scrolling the whole page… I also don't want it too small", and "we
// should rather make the preview and program screens a bit smaller… you see what's out all the
// time". So nothing is shrunk to fit, and the monitors stay in view.
//
// Since 2026-09-22 (owner, a real production test: the monitors and the rundown "still move or
// bounce" when the page scrolled under them) the page itself no longer scrolls. It is a fixed
// shell and the CONTROL AREA under the monitors is the one scroller; the editor inside it is
// still content-sized, so a long graphic makes the control area longer, never the editor a
// small box. The cue list keeps its own scroller inside the rail, which does not move either.
// e2e/playout-fixed-panes.spec.ts pins the geometry while a wheel scrolls it.
test.describe('the control area is the one scroller', () => {
  /** The structural half, at the nominal 1080p the report names. */
  test.describe('at 1920x1080', () => {
    test.use({ viewport: { width: 1920, height: 1080 } });

    test('only the control area and the cue list scroll, and the monitors are capped', async ({ page }) => {
      await bootstrapGraphic(page, { name: 'Arena Quiz' });
      await productionFor(page, 'Quiz Night');
      await expect(page.getByTestId('cue-editor')).toBeVisible();

      const overflowOf = (sel: string) => page.locator(sel).evaluate((el) => getComputedStyle(el).overflowY);
      // The stage column CAN scroll, as the last resort for a window too short to hold the
      // stage head at all - but at a supported size it has nothing to scroll, which is the
      // half that matters: a column that scrolls is a column whose monitors move.
      expect(await page.locator('.pd-main').evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
      // `hidden` counts as a failure here: it is what clipped the editor's own bottom rows.
      expect(await overflowOf('.pd-editor')).not.toMatch(/auto|scroll/);
      expect(await overflowOf('.pd-activity')).not.toMatch(/auto|scroll/);
      // The two scrollers, both deliberate, and neither hands its wheel on at its end.
      for (const sel of ['[data-testid="control-area"]', '.pd-cues']) {
        expect(await overflowOf(sel)).toMatch(/auto|scroll/);
        expect(await page.locator(sel).evaluate((el) => getComputedStyle(el).overscrollBehaviorY)).toBe('contain');
      }
      // The editor is INSIDE the scroller, which is what "only the control area scrolls" means.
      await expect(page.getByTestId('control-area').getByTestId('cue-editor')).toBeVisible();

      // The monitors give up the height the editor needed, both still 16:9 and still side by
      // side — smaller, never stacked (§3's rule about air staying beside preview).
      //
      // WHAT IS MEASURED IS THE STAGE HEAD, not the monitor grid, and the bound is 40% rather
      // than 32% (both changed 2026-08-21). The head now carries the VERB BAR as well — it used
      // to scroll away under the monitors, which the owner called out — so it, not the
      // monitor block, is what "how much of the screen is permanently spent" means. And the cap
      // itself grew, because the owner read 1920x1080 with the old one and rejected it: "too
      // much empty room at the bottom and the monitors are unnecessarily small".
      const head = await page.locator('.pd-stagehead').boundingBox();
      expect(head!.height).toBeLessThanOrEqual(1080 * 0.4);
      // The verb bar is INSIDE that fixed block, which is the half of the fix a height bound
      // cannot see: a bar that scrolled away would leave this assertion perfectly green.
      await expect(page.locator('.pd-stagehead [data-testid="production-verbs"]')).toBeVisible();
      const pvw = await page.locator('.pd-pvw .pd-frame').boundingBox();
      const pgm = await page.locator('.pd-pgm .pd-frame').boundingBox();
      expect(Math.abs(pvw!.y - pgm!.y)).toBeLessThanOrEqual(2);
      expect(pgm!.x).toBeGreaterThan(pvw!.x + pvw!.width - 2);
      expect(Math.abs(pvw!.width / pvw!.height - 16 / 9)).toBeLessThan(0.05);
      expect(Math.abs(pgm!.width / pgm!.height - 16 / 9)).toBeLessThan(0.05);

      // §3: a horizontal scrollbar on this surface is a layout bug, never an affordance.
      const doc = await page.evaluate(() => ({
        scrollWidth: document.scrollingElement!.scrollWidth,
        clientWidth: document.scrollingElement!.clientWidth,
      }));
      expect(doc.scrollWidth).toBeLessThanOrEqual(doc.clientWidth);
    });
  });

  /** The reported case. A 1080p monitor at the 125% Windows scaling this laptop ships with, less
   *  the browser's own chrome, is 1536x814 CSS px — and THAT is where the eight-field quiz did
   *  not fit: .pd-editor was 178px tall over 240px of content and the document could not scroll
   *  a single pixel. Nominal 1920x1080 hid it, which is why the report was not reproducible
   *  from the numbers alone. */
  test.describe('at a scaled 1080p (1536x814)', () => {
    test.use({ viewport: { width: 1536, height: 814 } });

    test('a graphic with eight fields makes the CONTROL AREA longer, not the editor scrollable', async ({ page }) => {
      await bootstrapGraphic(page, { name: 'Arena Quiz' });
      await productionFor(page, 'Quiz Night');
      const editor = page.getByTestId('cue-editor');
      await expect(editor).toBeVisible();
      // Selected answer is the LIVE block's pick now, its box under Advanced (pinned live controls
      // D8): opened, all eight fields are in the editor again.
      await page.getByTestId('cue-advanced-toggle').click();
      expect(await editor.locator('.field-row').count()).toBeGreaterThanOrEqual(8);

      // The editor shows all of itself — the reported defect, gone.
      expect(await editor.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);

      // Now take the height away: a shorter window (or a graphic with more fields than this
      // one) is where the model has to prove itself. The CONTROL AREA grows; the editor still
      // does not, and the document has nothing to scroll at all.
      await page.setViewportSize({ width: 1536, height: 560 });
      expect(await editor.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      const area = page.getByTestId('control-area');
      expect(await area.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
      const doc = await page.evaluate(() => ({
        scrollHeight: document.scrollingElement!.scrollHeight,
        clientHeight: document.scrollingElement!.clientHeight,
      }));
      expect(doc.scrollHeight).toBe(doc.clientHeight);

      // Scrolled to the bottom, preview and program are STILL on screen — "you see what's out
      // all the time" — and so is the rundown the next cue is picked from.
      await area.evaluate((el) => el.scrollTo(0, 10_000));
      await expect.poll(() => area.evaluate((el) => Math.round(el.scrollTop))).toBeGreaterThan(0);
      // THE VERB BAR IS IN THIS LIST since 2026-08-21. It used to scroll away under the
      // monitors, and the owner reading the acceptance pack called that out by name: "it's a bit
      // scary that you scroll the monitors on top of the take buttons… the buttons should be
      // visible". It is what carries TAKE and Out, so it is exactly what §2's rule is about.
      for (const sel of ['.pd-monitors', '.pd-rail', '[data-testid="production-verbs"]']) {
        const box = await page.locator(sel).boundingBox();
        expect(box!.y, `${sel} scrolled away above the fold`).toBeGreaterThanOrEqual(0);
        expect(box!.y + box!.height, `${sel} pushed off the bottom`).toBeLessThanOrEqual(561);
      }
    });
  });

  /**
   * THE MONITORS DO NOT RESIZE WHEN A DIFFERENTLY SHAPED CUE IS SELECTED.
   *
   * Owner, reading the acceptance pack 2026-08-21: "it's also important that the program and
   * preview monitors don't jump between scales depending on what graphic we are looking at."
   * They did. The cap is a grid TRACK WIDTH scaled by `--pd-ar`, and `--pd-ar` was the PREVIEWED
   * graphic's own ratio - so selecting a 9:16 cue narrowed both monitors, which is the rule
   * broken by the very mechanism enforcing the cap. It is the production's stage now, derived
   * the way `buildOutputPayload` derives it (and the way the exported controller always baked
   * it), and a cue of another shape is letterboxed into it.
   *
   * Measured on WIDTH, because that is what the track sets and what visibly moved.
   */
  test('a portrait cue is letterboxed into the production stage, it does not re-size the monitors', async ({ page }) => {
    await page.setViewportSize({ width: 1536, height: 814 });
    await bootstrapGraphic(page, { name: 'Arena Quiz' });
    await productionFor(page, 'Mixed Shapes');

    // A second graphic on the same production, drawn 1080x1920. Built here rather than through
    // the wizard because the SHAPE is the whole subject and the wizard's format picker is
    // covered by its own specs.
    await page.evaluate(async () => {
      const { variantById } = await __noacgImport('/src/templates/catalog.ts');
      const shows = await __noacgImport('/src/model/shows.ts');
      const portrait = {
        ...variantById('lt01')!.create({}),
        resolution: { width: 1080, height: 1920, label: '1080x1920' },
      };
      const show = shows.loadShows()[0];
      shows.addGraphicToShow(show.id, portrait, {});
      const fresh = shows.loadShows().find((s) => s.id === show.id)!;
      shows.updateShowCue(show.id, fresh.cues![fresh.cues!.length - 1].id, { label: 'Portrait strap' });
    });
    // A durable write is ACCEPTED synchronously and lands a moment later, so the reload below
    // was aborting it - intermittently, and only the LAST write, which is the rename this test
    // then waits sixty seconds for. Every spec that saves off the UI and reloads owes this
    // (e2e/_durable.ts); this one predates the helper. Measured from the other side on
    // 2026-08-22: without the wait it failed 3 of 3 runs, with it passed 3 of 3.
    await settleDurableWrites(page);
    await page.reload();
    await expect(page.getByTestId('production-page')).toBeVisible();

    const monitorWidth = async () => Math.round((await page.locator('.pd-pvw .pd-frame').boundingBox())!.width);
    await page.locator('.pd-cue').first().click();
    const landscape = await monitorWidth();
    expect(landscape).toBeGreaterThan(0);

    await page.locator('.pd-cue', { hasText: 'Portrait strap' }).first().click();
    await expect(page.getByTestId('cue-label')).toHaveValue('Portrait strap');
    // Same width, to the pixel. Before the fix this narrowed to roughly nine sixteenths of it.
    expect(await monitorWidth()).toBe(landscape);
  });

  /**
   * NO CUE FIELD PAINTS OVER THE FIELD BESIDE IT.
   *
   * Owner report, 2026-08-21, from a wide monitor: "the YLE box is on top of the step one, and
   * F4 Period is also on top of the step one box". `.pd-fields` is `repeat(auto-fit,
   * minmax(<floor>, 1fr))`, and that floor is a HARD track minimum — a control whose own
   * min-content is wider neither widens the track nor shrinks, it simply overflows, and the next
   * column draws on top. A number control is 245px wide at its minimum against a 210px floor, so
   * EVERY number field on the surface was 35px into its neighbour: two scores unreadable on a
   * scoreboard, which is the graphic most likely to have them.
   *
   * Measured as overflow, not as a screenshot: the fields are laid out by a grid whose column
   * count changes with the window, so what has to hold at every width is "no field is wider than
   * its own track", and that is a number the browser already keeps.
   */
  test('a scoreboard cue lays its number fields out without overlapping the fields beside them', async ({ page }) => {
    await bootstrapGraphic(page, { name: 'House Scorebug' });
    await productionFor(page, 'Match Night');
    const editor = page.getByTestId('cue-editor');
    await expect(editor).toBeVisible();
    // The subject: this graphic really does carry the number fields the report is about.
    expect(await editor.locator('.ctl-num').count()).toBeGreaterThan(0);

    // Every supported width, because the track count — and so the track WIDTH — changes with it.
    for (const width of [1366, 1536, 1920, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      const grid = page.locator('.pd-fields');
      const spills = await grid.evaluate((el) =>
        [...el.querySelectorAll('.pd-band-fields > *')]
          .filter((f) => f.scrollWidth > f.clientWidth + 1)
          .map((f) => `${f.textContent?.slice(0, 24)} (${f.scrollWidth} > ${f.clientWidth})`),
      );
      expect(spills, `fields overflow their grid track at ${width}px`).toEqual([]);

      // AND THE FLOOR IS DOING THE WORK, not the wrap backstop behind it. Both keep a field
      // inside its own track, so overflow alone cannot tell a floor that fits from one that
      // silently folds every number control onto three lines. One flex line is a row no taller
      // than its tallest control — measured that way rather than by matching tops, because the
      // step-size label is shorter than the boxes beside it and rides centred within the line.
      const wrapped = await grid.evaluate((el) =>
        [...el.querySelectorAll('.row')]
          .filter((row) => row.querySelector('.ctl-num'))
          .filter((row) => {
            const tallest = Math.max(...[...row.children].map((c) => c.getBoundingClientRect().height));
            return row.getBoundingClientRect().height > tallest + 2;
          })
          .map((row) => row.parentElement?.textContent?.slice(0, 24) ?? '?'),
      );
      expect(wrapped, `number controls wrapped onto a second line at ${width}px`).toEqual([]);
    }
  });

  // #3428: a number field's stepper is − value + on ONE row at a text input's height. Drawn as two
  // 40px buttons beside their own box it stood taller than the fields around it, and the room on
  // the playout dashboard is what the operator needs most during a live show.
  test('a timer\'s Minutes and Seconds steppers take no more height than two text inputs', async ({ page }) => {
    await bootstrapGraphic(page, { name: 'House Countdown' });
    // The catalog countdown carries one length field; a timer made elsewhere carries Minutes AND
    // Seconds. Give this one both, the way its definition would say it.
    await page.evaluate(async () => {
      const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
      const { template } = useTemplateStore.getState();
      const one = /\{[^{}]*"title":\s*"Timer \(minutes\)"[^{}]*\}/;
      if (!one.test(template.html)) throw new Error('the countdown definition changed shape');
      const html = template.html.replace(one, (entry) =>
        `${entry.replace('Timer (minutes)', 'Minutes')}, { "field": "f2", "ftype": "number", "title": "Seconds", "value": "30" }`,
      );
      useTemplateStore.getState().applyTemplate({ ...template, html }, { resetSampleData: true });
    });
    await productionFor(page, 'Timer Night');
    const editor = page.getByTestId('cue-editor');
    const minutes = editor.getByRole('spinbutton', { name: /Minutes/ });
    const seconds = editor.getByRole('spinbutton', { name: /Seconds/ });
    await expect(minutes).toHaveValue('3');
    await expect(seconds).toHaveValue('30');

    // The timer's own text field, beside the steppers: the height they must not exceed.
    const text = await editor.locator('.field-row', { hasText: 'Label' }).getByRole('textbox').boundingBox();
    expect(text, 'a text input to measure against').not.toBeNull();
    const steppers = await editor.locator('.ctl-stepper').evaluateAll((groups) =>
      groups.map((g) => {
        const box = g.getBoundingClientRect();
        // The value and both buttons sit INSIDE the group's height: one row, not a stack.
        const inside = [...g.children].every((c) => {
          const r = c.getBoundingClientRect();
          return r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5;
        });
        return { height: box.height, kids: g.children.length, inside };
      }),
    );
    expect(steppers).toHaveLength(2);
    for (const s of steppers) {
      expect(s.kids, 'the value and its − and +').toBe(3);
      expect(s.inside, 'the − and + share the value\'s row').toBe(true);
      expect(s.height, 'a stepper is a text input high').toBeLessThanOrEqual(text!.height + 0.5);
    }
    expect(steppers[0].height + steppers[1].height).toBeLessThanOrEqual(2 * text!.height + 1);

    // Pressing and typing work as before: + and − bump by one, the arrow keys step the box.
    const stepper = (name: RegExp) => editor.locator('.ctl-stepper').filter({ has: page.getByRole('spinbutton', { name }) });
    await stepper(/Seconds/).getByRole('button', { name: '+', exact: true }).click();
    await expect(seconds).toHaveValue('31');
    await stepper(/Minutes/).getByRole('button', { name: '−', exact: true }).click();
    await expect(minutes).toHaveValue('2');
    await seconds.focus();
    await page.keyboard.press('ArrowUp');
    await expect(seconds).toHaveValue('32');
    await seconds.fill('45');
    await expect(seconds).toHaveValue('45');
  });

  /**
   * THE VERB BLOCK IS TWO COLUMNS WIDE, AND PACKED RATHER THAN SPREAD.
   *
   * Two owner reads, one shape. First: "they are spaced out vertically… they could be stacked a
   * little bit closer on top of each other" — `align-content: stretch` had nothing to stretch
   * but the GAPS once the window was tall, so the buttons sat on a 75px pitch. The fix for that
   * collapsed the grid to ONE column on a tall window, which drew the second read: "I do not
   * like it when it becomes too thin with just one column… this is a very important space on
   * the screen, so it can't just be one small column that you can miss" (2026-08-22).
   *
   * So the block keeps its two-across shape at every size, TAKE spans the pair, and a tall
   * window spends its slack on button HEIGHT. Three things are pinned, because a screenshot
   * nobody re-reads is what let the thin column ship in the first place:
   *
   *   - the COLUMN COUNT, which is what actually catches the collapse (mutation-tested by
   *     restoring the old one-column rule: it fails here, `Expected: 2 Received: 1`);
   *   - the WIDTH, which catches the other way to end up thin — a block that stays two-up but
   *     has its cap squeezed. It does NOT catch the collapse on its own, because a single
   *     column still stretches to the container's width;
   *   - the PITCH, which is the 2026-08-21 spreading complaint.
   */
  test('on a tall window the verbs are two across beside PROGRAM, packed and not thin', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1000 });
    await bootstrapGraphic(page, { name: 'House Scorebug' });
    await productionFor(page, 'Match Night');
    const verbs = page.locator('.pd-stagehead [data-testid="production-verbs"]');
    await expect(verbs).toBeVisible();

    const boxes = await verbs.evaluate((el) =>
      // The block's CELLS: each verb, and the « Back and » Next pair, which shares one (#2181).
      [...el.querySelectorAll(':scope > .pd-verb, :scope > .pd-verb-step')].map((b) => {
        const r = b.getBoundingClientRect();
        return {
          take: b.classList.contains('pd-verb-take'),
          x: Math.round(r.x),
          y: Math.round(r.y),
          w: Math.round(r.width),
          h: Math.round(r.height),
        };
      }),
    );
    // TAKE · Re-take · Update · Back and Next · Out. There is no Preview verb here any more.
    expect(boxes.length).toBe(5);

    // TWO COLUMNS: the verbs under TAKE sit at exactly two distinct left edges. This is the
    // assertion the collapse fails on.
    const rest = boxes.filter((b) => !b.take);
    expect(new Set(rest.map((b) => b.x)).size).toBe(2);

    const block = (await verbs.boundingBox())!;
    // And the block is not squeezed thin while still being two-up: two columns of real buttons
    // do not fit under 240px.
    expect(block.width, `the verb block is ${block.width}px wide`).toBeGreaterThan(240);

    const take = boxes.find((b) => b.take)!;
    // TAKE spans the pair: as wide as the block itself, allowing for the grid's own edges.
    expect(take.w).toBeGreaterThanOrEqual(Math.round(block.width) - 2);

    // PACKED: one ROW to the next is a button-height plus the 6px gap. Measured per row (the
    // distinct y values), because two verbs beside each other share one.
    const rows = [...new Set(boxes.map((b) => b.y))].sort((a, b) => a - b);
    for (let i = 1; i < rows.length; i += 1) {
      const above = boxes.find((b) => b.y === rows[i - 1])!;
      const pitch = rows[i] - rows[i - 1];
      expect(pitch, `row ${i} sits ${pitch}px below the one above it`).toBe(above.h + 6);
    }

    // And the block still does not drive the sticky head's height — the monitors do.
    const head = await page.locator('.pd-stagehead').boundingBox();
    const monitors = await page.locator('.pd-monitors').boundingBox();
    expect(head!.height).toBeLessThanOrEqual(monitors!.height + 30);
  });
});

/**
 * THE CUE EDITOR GROUPS A TWO-SIDED BOARD BY SIDE — and leaves everything else alone.
 *
 * Owner, 2026-08-21: "if we have a scoring system then everything that fits one team should be
 * on one row or one column and the other team is in the next row." The grouping is DERIVED from
 * the field titles (control/cueFieldGroups.ts) - the same side tokens the data-row loader
 * already reads - because the owner's next sentence is the constraint: "we have no idea what
 * kinds of graphics we will have in the future."
 *
 * So this spec has two halves, and the second is the one that matters: a graphic the rule is not
 * confident about must render EXACTLY as it always did. A wrong grouping tells an operator two
 * fields are related when they are not, which is worse than no grouping at all.
 */
test.describe('the cue editor groups fields by what they belong to', () => {
  test('a scoreboard reads one team per band, headed by that team’s own name', async ({ page }) => {
    await bootstrapGraphic(page, { name: 'House Scorebug' });
    await productionFor(page, 'Match Night');
    const editor = page.getByTestId('cue-editor');
    await expect(editor).toBeVisible();

    // Three bands: a side each, then what both sides share.
    await expect(editor.locator('.pd-band')).toHaveCount(3);
    const band = (id: string) => editor.getByTestId(`cue-band-${id}`);
    for (const [id, fields] of [
      ['side-A', ['F0 · Team A', 'F1 · Score A', 'F6 · Team A colour']],
      ['side-B', ['F2 · Team B', 'F3 · Score B', 'F7 · Team B colour']],
      ['shared', ['F4 · Period', 'F5 · Clock']],
    ] as const) {
      await expect(band(id).locator('.pd-band-fields > *')).toHaveCount(fields.length);
      for (const f of fields) await expect(band(id)).toContainText(f);
    }

    // THE HEADING IS THE OPERATOR'S OWN WORD for that side - the value of the side's first
    // field - because "ARC" says which half of the board you are editing and "Side A" only says
    // that a split exists. Typing a new name re-heads the band live.
    await expect(band('side-A').getByTestId('cue-band-label-side-A')).toHaveText('HOME');
    await page.getByTestId('cue-field-f0').fill('ARC');
    await expect(band('side-A').getByTestId('cue-band-label-side-A')).toHaveText('ARC');
    // Emptied, it falls back rather than showing a blank heading.
    await page.getByTestId('cue-field-f0').fill('');
    await expect(band('side-A').getByTestId('cue-band-label-side-A')).toHaveText('Side A');

    // The cue's SETTINGS are not content: out of the field grid, under their own rule. This is
    // what stopped "Playout layer" flowing in as a tenth field and landing alone on a second row.
    // The note stays in sight; the layer sits under Advanced (docs/CLIP_PLAYBACK_PLAN.md §6.5).
    const meta = page.getByTestId('cue-meta');
    await expect(meta.getByTestId('cue-note')).toBeVisible();
    await page.getByTestId('cue-advanced-toggle').click();
    await expect(page.getByTestId('cue-advanced').getByTestId('graphic-layer')).toBeVisible();
    await expect(editor.locator('.pd-fields').getByTestId('graphic-layer')).toHaveCount(0);
  });

  test('a quiz is NOT grouped: A and B there are a lettered list, not two sides', async ({ page }) => {
    // The trap this pins. A quiz titles its fields "Answer A", "Answer B", "Answer C", "Answer
    // D" - the same tokens a scoreboard uses for two teams. Grouped, it would put Answer A in
    // one band, Answer B in another, and C and D in a third called "Both".
    await bootstrapGraphic(page, { name: 'Arena Quiz' });
    await productionFor(page, 'Quiz Night');
    const editor = page.getByTestId('cue-editor');
    await expect(editor).toBeVisible();

    await expect(editor.locator('.pd-band')).toHaveCount(1);
    await expect(editor.getByTestId('cue-band-all')).toHaveClass(/pd-band-plain/);
    await expect(editor.locator('.pd-band-label')).toHaveCount(0);
    // Every field is still there, in field order - the flat flow, untouched.
    await expect(editor.getByTestId('cue-band-all').locator('.pd-band-fields > *')).toHaveCount(
      await editor.locator('.pd-band-fields > *').count(),
    );

    // WHICH GUARD ACTUALLY REFUSED. The shipped quizzes carry one "Answer A" and one "Answer B",
    // so the two-fields-a-side threshold turns them away before the lettered-list rule is even
    // consulted - and a rule nothing reaches is a rule nobody has tested. This asks the module
    // directly, with the shape that gets PAST the threshold: a poll whose options each carry a
    // colour. Without the lettered-list rule it groups A against B and hides C in "Both".
    const decided = await page.evaluate(async () => {
      const { groupCueFields, groupHeading } = await __noacgImport('/src/control/cueFieldGroups.ts');
      const lettered = ['Option A', 'Option A colour', 'Option B', 'Option B colour', 'Option C', 'Option C colour']
        .map((label, i) => ({ key: `f${i}`, label }));
      const sided = ['Team A', 'Score A', 'Team B', 'Score B', 'Period'].map((label, i) => ({ key: `f${i}`, label }));
      // Two fields a side, and nothing in common: an A and a B that are not two halves of one
      // thing. The sides of a real board are described by the SAME words.
      const unmirrored = ['Camera A', 'Camera A note', 'Sponsor B', 'Sponsor B url', 'Title']
        .map((label, i) => ({ key: `f${i}`, label }));
      const rows = ['Name 1', 'Share 1', 'Name 2', 'Share 2', 'Name 3', 'Share 3', 'Status']
        .map((label, i) => ({ key: `f${i}`, label }));
      return {
        lettered: groupCueFields(lettered).length,
        sided: groupCueFields(sided).length,
        unmirrored: groupCueFields(unmirrored).length,
        shared: groupHeading(groupCueFields(sided).at(-1)!, {}),
        rows: groupHeading(groupCueFields(rows).at(-1)!, {}),
      };
    });
    expect(decided.lettered, 'a lettered list must not be split into two sides').toBe(1);
    expect(decided.unmirrored, 'an unrelated A and B must not be drawn as two sides').toBe(1);
    // …and the same call still groups a real board, so this is a rule and not a switched-off one.
    expect(decided.sided).toBe(3);
    // What the sides share is "Both"; three numbered rows are not two of anything (#4315).
    expect(decided.shared).toBe('Both');
    expect(decided.rows).toBe('All rows');
  });
});

// ── ARRANGE, the production control profile's presentation half ───────────────────────────────
// docs/CONTROL_PANEL_ANY_GRAPHIC.md §6b, AC-5 of docs/work-specs/control-panel-any-graphic.
// The football principle: the operator should understand the show, not the software. A graphic
// declares twelve controls at equal weight and one production presses four of them.
//
// THE LINE THESE CASES GUARD is that ARRANGE is presentation and NOTHING else. A hidden control
// is still guarded by the machine's own table and a renamed one still greys by it, which is why
// the hidden button below is asserted DISABLED and then ENABLED rather than merely present — a
// profile that could change legality would be the behaviour the whole design refuses.

test('the ⚡ block arranges in place, and clearing the arrangement puts the generated one back', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'Club Scorebug' });
  await productionFor(page, 'Club Match');

  // The generated panel first, so what the profile changes is measured against it: eight controls
  // in the author's three sections, no pinned row and no drawer.
  const actions = page.getByTestId('cue-actions');
  await expect(actions.getByRole('group', { name: 'Clock', exact: true })).toBeVisible();
  await expect(page.getByTestId('cue-actions-pinned')).toHaveCount(0);
  await expect(page.getByTestId('cue-actions-more')).toHaveCount(0);
  await expect(page.getByTestId('cue-action-clockStop')).toHaveText('Stop clock');
  // There is no separate Controls panel any more: pin and hide live on the buttons.
  await expect(page.getByTestId('controls-panel')).toHaveCount(0);

  // AUTHOR IT ON THE BLOCK, not through the model: the block and its arrangement are one
  // feature, and a profile written straight into the record would pass over the half an
  // operator actually touches. While arranging, the buttons are chips and nothing fires.
  await page.getByTestId('cue-actions-arrange').click();
  await expect(page.getByTestId('cue-actions-arranging')).toBeVisible();
  await expect(page.getByTestId('cue-action-clockStart')).toBeHidden();
  await page.getByTestId('arrange-pin-clockStart').click();
  // Rename AND hide the same control, because the two questions are one: does the word the
  // production chose follow the control into the drawer, and is it still the same control.
  // The name commits on BLUR, not per keystroke: trimming every keystroke made the box refuse a
  // space, so "Stop the clock" could not be typed at all. Pressing Enter is the same commit.
  await page.getByTestId('arrange-name-clockStop').fill('Stop the clock');
  await page.getByTestId('arrange-name-clockStop').press('Enter');
  await page.getByTestId('arrange-hide-clockStop').click();
  await page.getByTestId('cue-actions-arrange').click();
  await expect(page.getByTestId('cue-actions-arranging')).toHaveCount(0);

  // PINNED: at the top, out of its section, still in the block.
  const pinned = page.getByTestId('cue-actions-pinned');
  await expect(pinned.getByTestId('cue-action-clockStart')).toBeVisible();
  // HIDDEN: behind one collapsed drawer, wearing the production's own word.
  const more = page.getByTestId('cue-actions-more');
  await expect(more.getByTestId('cue-action-clockStop')).toHaveText('Stop the clock');
  // …and out of the Clock section, rather than drawn twice.
  await expect(actions.getByRole('group', { name: 'Clock', exact: true }).getByTestId('cue-action-clockStop')).toHaveCount(0);

  // STILL GUARDED BY THE SAME TABLE. Stop clock has no arrow out of "armed", so the hidden,
  // renamed button is disabled exactly as the visible one was, and starting the clock enables
  // it. This is the assertion that says ARRANGE moved presentation and not behaviour.
  await page.getByTestId('verb-take').click();
  const hiddenStop = more.getByTestId('cue-action-clockStop');
  await expect(hiddenStop).toBeDisabled();
  await page.getByTestId('cue-action-clockStart').click();
  await expect(page.getByTestId('machine-state-chip')).toContainText(/running/i);
  await expect(hiddenStop).toBeEnabled();

  // ONE ACTION BACK to the COMPLETE generated panel (docs/CONTROL_PANEL_ROAD.md §3).
  await page.getByTestId('cue-actions-arrange').click();
  await page.getByTestId('arrange-reset').click();
  await page.getByTestId('cue-actions-arrange').click();
  await expect(page.getByTestId('cue-actions-pinned')).toHaveCount(0);
  await expect(page.getByTestId('cue-actions-more')).toHaveCount(0);
  await expect(actions.getByRole('group', { name: 'Clock', exact: true }).getByTestId('cue-action-clockStop')).toHaveText('Stop clock');
  // The record goes back to having no profile at all, rather than to an empty one: a production
  // that never had a profile and one whose last arrangement was cleared must be byte-identical,
  // or every surface downstream grows a second "no profile" to recognise.
  const stored = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.name === 'Club Match')!;
    return { hasKey: 'profile' in show, profile: show.profile ?? null };
  });
  expect(stored.hasKey, 'clearing the last arrangement must remove the key, not leave an empty profile').toBe(false);
  expect(stored.profile).toBeNull();
});

test('the EXPORTED controller carries the arrangement, and a deleted profile exports the generated panel byte for byte', async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  // The third deployment (docs/CONTROL_PANEL_ANY_GRAPHIC.md §6e: ARRANGE renders on all three,
  // because it is presentation and the exported page is built from the same generator). It is
  // resolved at GENERATION time rather than re-derived in the package's own JS, so what this
  // asserts is both halves: that the zip carries the arrangement, and that the page draws it.
  await page.goto('/app');
  await page.keyboard.press('Escape');

  const exported = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { withGraphicArrange } = await __noacgImport('/src/model/profile.ts');
    // sb08 Club Scorebug: the same clock machine the in-app case above arranges, so the two
    // deployments are measured on ONE graphic rather than on two that happen to agree.
    const tpl = variantById('sb08')!.create({});
    const { doc } = createGraphic(tpl, { name: 'Club Scorebug' });
    const show = shows.createShowNamed('Club Match');
    shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
    const seeded = shows.loadShows().find((s) => s.id === show.id)!;
    shows.updateShowCue(show.id, seeded.cues![0].id, { label: 'Kick off' });

    /** A freshly built package's files, folder prefix stripped (it is named after the show). */
    const packageFor = async (id: string) => {
      const zip = await buildShowZipFor(shows.loadShows().find((s) => s.id === id)!, 'html-overlay');
      const files: Record<string, string> = {};
      for (const n of Object.keys(zip.files)) {
        if (!zip.files[n].dir && /\.(html|json)$/.test(n)) {
          files[n.replace(/^[^/]+\//, '')] = await zip.file(n)!.async('string');
        }
      }
      return files;
    };

    // (1) No profile — the panel every profile-less package has always had.
    const generated = (await packageFor(show.id))['controller.html'];

    // (2) With one. The pool graphic's NAME is the key, the same one the bindings and the
    //     published panel use — not the template's, which an import may have renamed.
    const arrange = () =>
      withGraphicArrange(undefined, shows.loadShows().find((s) => s.id === show.id)!.graphics[0].name, {
        clockStart: { pinned: true },
        clockStop: { name: 'Stop the clock', hidden: true },
      });
    shows.setShowProfile(show.id, arrange());
    const withProfile = await packageFor(show.id);

    // (3) Deleted — which must restore (1) exactly, on the surface furthest from the panel that
    //     deleted it. Re-applied afterwards so the loaded package below is the arranged one.
    shows.deleteShowProfile(show.id);
    const restored = (await packageFor(show.id))['controller.html'];
    shows.setShowProfile(show.id, arrange());

    return { generated, arranged: withProfile['controller.html'], restored, files: withProfile };
  });

  // THE ZIP CARRIES IT. The arrangement is baked as data, so a package opened with no network
  // and no NoaCG anywhere near it still shows the production's own panel.
  expect(exported.arranged).toContain('Stop the clock');
  expect(exported.generated).not.toContain('Stop the clock');
  // AND DELETING RESTORES IT BYTE FOR BYTE. Not "renders the same": the same bytes, because the
  // whole promise of the profile is that removing it leaves nothing behind.
  expect(exported.restored).toBe(exported.generated);

  // THE PAGE DRAWS IT. A zip carrying the right data and a page that ignores it look identical
  // from here, which is why the arranged package is actually loaded and read.
  const { serve } = relayServe(new Map(Object.entries(exported.files)));
  const origin = 'http://arranged-host.local';
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await ctl.locator('.cue', { hasText: 'Kick off' }).click();

  // Pinned above the fold, out of its section; hidden behind the one drawer, wearing the
  // production's word; the rest of the generated panel untouched under them.
  await expect(ctl.locator('.events-pinned button', { hasText: 'Start clock' })).toBeVisible();
  const drawer = ctl.locator('.events-more');
  await expect(drawer.locator('summary')).toHaveText('More (1)');
  await expect(drawer.locator('button', { hasText: 'Stop the clock' })).toHaveCount(1);
  await expect(ctl.locator('#editor-events h4', { hasText: 'Match' })).toBeVisible();
  await expect(ctl.locator('#editor-events button', { hasText: 'Full time' })).toBeVisible();
});

// ── A PROFILE STORED BEFORE COMBINED CONTROLS WERE REMOVED (2026-10-02) ──────────────────────
//
// Combined controls were removed after a read-only count found none in any stored production.
// A record written before that may still carry a `combine` list beside its arrangement, so the
// fixture here is that record, written straight into storage the way an older build left it:
// the production must open, its ARRANGE must still render and still be editable, and nothing of
// the old list may reach the page or an export.

test('a production stored with Combined controls still opens, arranged, and carries none of them', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/app');
  await page.keyboard.press('Escape');

  const id = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { durable, commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    // sb08 Club Scorebug: the clock machine the ARRANGE cases above use.
    const tpl = variantById('sb08')!.create({});
    const { doc } = createGraphic(tpl, { name: 'Club Scorebug' });
    const show = shows.createShowNamed('Legacy Match');
    shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
    const graphic = shows.loadShows().find((s) => s.id === show.id)!.graphics[0].name;
    // THE RECORD AS AN OLDER BUILD STORED IT, past every write door: `setShowProfile` would
    // canonicalize the list away, and the case is a record that never went through this build.
    const list = JSON.parse(durable.getItem('spx-gfx-shows') ?? '[]') as { id: string; profile?: unknown }[];
    list.find((s) => s.id === show.id)!.profile = {
      v: 1,
      arrange: { [graphic]: { clockStart: { pinned: true }, clockStop: { name: 'Stop the clock', hidden: true } } },
      combine: [
        {
          id: 'c1',
          name: 'Kick off sequence',
          steps: [
            { kind: 'event', graphic, control: 'clockStart' },
            { kind: 'event', graphic, control: 'clockStop', after: 3, ask: { default: true } },
          ],
        },
      ],
    };
    durable.setItem('spx-gfx-shows', JSON.stringify(list));
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    return show.id;
  });

  // OPENED THE WAY AN OPERATOR OPENS IT, from a fresh load of the productions list.
  await page.goto('/app#/home/productions');
  await page.getByTestId(`production-row-${id}`).getByTestId('open-production').click();
  await expect(page.getByTestId('production-page')).toBeVisible();

  // THE ARRANGEMENT RENDERS: pinned above the fold, hidden behind "More" under its own name.
  await expect(page.getByTestId('cue-actions-pinned').getByTestId('cue-action-clockStart')).toBeVisible();
  await expect(page.getByTestId('cue-actions-more').getByTestId('cue-action-clockStop')).toHaveText('Stop the clock');
  // …and nothing of the removed list: no section, no button, nothing while arranging either.
  await expect(page.getByTestId('cue-actions')).not.toContainText('Combined');
  await expect(page.getByText('Kick off sequence')).toHaveCount(0);
  await page.getByTestId('cue-actions-arrange').click();
  await expect(page.getByTestId('cue-actions-arranging')).toBeVisible();
  await expect(page.getByTestId('live-block')).not.toContainText(/combined/i);

  /** The stored profile, and the text of both packages this production exports right now. */
  const read = () =>
    page.evaluate(async (showId) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const { buildShowZip, buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
      const show = loadShows().find((s) => s.id === showId)!;
      const text = async (zip: Awaited<ReturnType<typeof buildShowZip>>) => {
        const out: string[] = [];
        for (const n of Object.keys(zip.files)) {
          if (!zip.files[n].dir && /\.(html|json|md)$/.test(n)) out.push(await zip.file(n)!.async('string'));
        }
        return out.join('\n');
      };
      return {
        profile: JSON.stringify(show.profile),
        overlay: await text(await buildShowZipFor(show, 'html-overlay')),
        spx: await text(await buildShowZip(show)),
      };
    }, id);

  // THE EXPORTS' EMPTY PATH, from the record as the older build left it: opening the production
  // wrote nothing, so the list is still stored, and neither package says a word about it.
  const before = await read();
  expect(before.profile, 'opening a production must not rewrite its profile').toContain('Kick off sequence');
  for (const text of [before.overlay, before.spx]) {
    expect(text).not.toContain('Kick off sequence');
    expect(text).not.toMatch(/combined control/i);
  }
  expect(before.overlay, 'the arrangement still rides into the exported controller').toContain('Stop the clock');

  // ARRANGE STILL WORKS ON IT: unpinning writes the profile, and the write is canonical, so the
  // old list leaves the record with it while the rest of the arrangement stays.
  await page.getByTestId('arrange-pin-clockStart').click();
  await page.getByTestId('cue-actions-arrange').click();
  await expect(page.getByTestId('cue-actions-pinned')).toHaveCount(0);
  const after = await read();
  expect(after.profile).not.toContain('combine');
  expect(after.profile).toContain('Stop the clock');
  expect(errors).toEqual([]);
});

// ── THE TWO SPACE MODES (owner, 2026-09-10, docs/PLAYOUT_DASHBOARD.md §2 "Two Space modes"). ──
//
// A two-cue rundown of one lower third, driven from the keys the way an operator drives it.
// Both modes are pinned on this page; the exported controller has its own copy of the decision
// and is pinned below it; the hosted page reads the same table (hosted-control.spec.ts).

/** A production of two cues on one lower third, named so the rundown reads in order. */
async function twoCueRundown(page: Page): Promise<Locator> {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await productionFor(page, 'Evening News');
  const rows = page.getByTestId('cue-list').locator('.pd-cue');
  await page.getByTestId('cue-label').fill('Anna');
  await expect(rows.first()).toContainText('Anna');
  await page.getByTestId('rundown-add').click();
  await page.getByTestId('add-cue').click();
  await expect(rows).toHaveCount(2);
  await page.getByTestId('cue-label').fill('Ben');
  await expect(rows.nth(1)).toContainText('Ben');
  // The verb keys stand down while a field has focus; the walk below is from the rundown.
  await page.getByTestId('cue-label').blur();
  return rows;
}

test('SPACE previews first: the cursor previews nothing, SPACE stages, SPACE airs, SPACE cuts back to PREVIEW', async ({
  page,
}) => {
  const rows = await twoCueRundown(page);
  const previewWhat = page.getByTestId('preview-what');
  const take = page.getByTestId('verb-take');
  const chip = page.getByTestId('live-cue-chip');
  const mode = page.getByTestId('space-mode');

  // Unchecked is the default, and today's behaviour: Ben was selected by adding him, so he is
  // on PREVIEW.
  await expect(mode).not.toBeChecked();
  await expect(previewWhat).toHaveText('Ben');
  await mode.check();
  await expect(mode).toBeChecked();
  // Switching keeps the picture still: what the operator was looking at stays on PREVIEW.
  await expect(previewWhat).toHaveText('Ben');

  // THE CURSOR IS ONLY A CURSOR. Up to Anna: she is selected, Ben is still on PREVIEW, and the
  // button says what the next press does. (Focus is still on the checkbox after the click; a
  // checkbox is not typing, so the keys stay the verbs' - `typingInto` in playoutKeys.ts.)
  await page.keyboard.press('ArrowUp');
  await expect(rows.nth(0)).toHaveClass(/selected/);
  await expect(rows.nth(0)).not.toHaveClass(/on-pvw/);
  await expect(rows.nth(1)).toHaveClass(/on-pvw/);
  await expect(previewWhat).toHaveText('Ben');
  await expect(take).toHaveText(/→ PREVIEW/);
  await expect(page.locator('.pd-editor-kicker')).toHaveText(/SELECTED CUE · 1/);

  // SPACE stages. Nothing airs; the press was a verb, not a second flip of the checkbox.
  await page.keyboard.press('Space');
  await expect(mode).toBeChecked();
  await expect(rows.nth(0)).toHaveClass(/on-pvw/);
  await expect(rows.nth(1)).not.toHaveClass(/on-pvw/);
  await expect(previewWhat).toHaveText('Anna');
  await expect(chip).toContainText('nothing on air');
  await expect(take).toHaveText(/⟳ TAKE/);
  await expect(page.locator('.pd-editor-kicker')).toHaveText(/PREVIEW CUE · 1/);

  // SPACE airs, and the cue STAYS on PREVIEW so the next press is the off half of the toggle.
  await page.keyboard.press('Space');
  await expect(rows.nth(0)).toHaveClass(/up-here/);
  await expect(chip).toContainText('Anna');
  await expect(previewWhat).toHaveText('Anna');
  await expect(take).toHaveText(/■ TAKE OFF/);

  // SPACE takes it off and leaves it on PREVIEW.
  await page.keyboard.press('Space');
  await expect(rows.nth(0)).not.toHaveClass(/up-here/);
  await expect(rows.nth(0)).toHaveClass(/on-pvw/);
  await expect(chip).toContainText('nothing on air');

  // THE MIXER CUT from a cue the cursor had left. Anna back on air; Ben staged beside her (she
  // stays up - PREVIEW is a check, not a tally); back to Anna, and SPACE takes her off AND puts
  // her on PREVIEW in Ben's place.
  await page.keyboard.press('Space');
  await expect(rows.nth(0)).toHaveClass(/up-here/);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await expect(rows.nth(1)).toHaveClass(/on-pvw/);
  await expect(rows.nth(0)).toHaveClass(/up-here/);
  await expect(previewWhat).toHaveText('Ben');
  await page.keyboard.press('ArrowUp');
  await expect(take).toHaveText(/■ TAKE OFF/);
  await page.keyboard.press('Space');
  await expect(rows.nth(0)).not.toHaveClass(/up-here/);
  await expect(rows.nth(0)).toHaveClass(/on-pvw/);
  await expect(rows.nth(1)).not.toHaveClass(/on-pvw/);
  await expect(previewWhat).toHaveText('Anna');
  await expect(chip).toContainText('nothing on air');

  // The habit survives a reload; the PREVIEW does not, because a check of what is about to air
  // is not something to trust from before the page went away.
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('space-mode')).toBeChecked();
  await expect(page.getByTestId('preview-what')).toHaveText('nothing in preview');
  await expect(page.locator('.pd-pvw .pd-frame-empty')).toContainText('SPACE on the selected cue');
  await expect(page.getByTestId('verb-take')).toHaveText(/→ PREVIEW/);
});

test('the default SPACE mode is unchanged: selecting previews, SPACE airs, SPACE takes off', async ({ page }) => {
  const rows = await twoCueRundown(page);
  const previewWhat = page.getByTestId('preview-what');
  const take = page.getByTestId('verb-take');
  await expect(page.getByTestId('space-mode')).not.toBeChecked();

  // Walking the rundown IS previewing: the arrow moves the amber tally with the cursor.
  await page.keyboard.press('ArrowUp');
  await expect(rows.nth(0)).toHaveClass(/selected/);
  await expect(rows.nth(0)).toHaveClass(/on-pvw/);
  await expect(rows.nth(1)).not.toHaveClass(/on-pvw/);
  await expect(previewWhat).toHaveText('Anna');
  // There is no PREVIEW face in this mode: the first press airs.
  await expect(take).toHaveText(/⟳ TAKE/);
  await page.keyboard.press('Space');
  await expect(rows.nth(0)).toHaveClass(/up-here/);
  await expect(take).toHaveText(/■ TAKE OFF/);
  await page.keyboard.press('Space');
  await expect(rows.nth(0)).not.toHaveClass(/up-here/);
  await expect(rows.nth(0)).toHaveClass(/on-pvw/);

  // The two modes are the same table on every surface - the decision itself, pinned once.
  const table = await page.evaluate(async () => {
    const { spaceAction } = await __noacgImport('/src/components/playoutKeys.ts');
    const states = [
      { live: false, previewed: false },
      { live: false, previewed: true },
      { live: true, previewed: true },
      { live: true, previewed: false },
    ];
    return {
      take: states.map((s) => spaceAction('take', s)),
      previewThenTake: states.map((s) => spaceAction('preview-then-take', s)),
    };
  });
  expect(table.take).toEqual(['take', 'take', 'take-off', 'take-off']);
  expect(table.previewThenTake).toEqual(['preview', 'take', 'take-off', 'take-off']);
});

/** Press Tab until `to` has the focus, and say every kind of element it stopped at on the way. */
async function tabTo(page: Page, from: Locator, to: Locator): Promise<Set<string>> {
  const stops = new Set<string>();
  await from.focus();
  for (let i = 0; i < 40 && !(await to.evaluate((el) => el === document.activeElement)); i += 1) {
    await page.keyboard.press('Tab');
    stops.add(await page.evaluate(() => document.activeElement?.tagName ?? ''));
  }
  await expect(to).toBeFocused();
  return stops;
}

test('Tab goes past the monitors, so the playout keys work wherever it has been (#4783)', async ({ page }) => {
  const rows = await twoCueRundown(page);
  const chip = page.getByTestId('live-cue-chip');
  await page.keyboard.press('Space');
  await expect(rows.nth(1)).toHaveClass(/up-here/);
  await expect(page.getByTestId('production-preview').locator('iframe')).not.toHaveCount(0);
  await expect(page.getByTestId('program-stage').locator('iframe')).not.toHaveCount(0);
  expect(await tabTo(page, page.getByTestId('verb-out-all'), page.getByTestId('verb-take'))).not.toContain('IFRAME');

  // An imported package that this version cannot read: the output is not built again, and what airs stays.
  await page.evaluate(async () => {
    const { addGraphicToShow, loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    addGraphicToShow(show.id, { ...structuredClone(show.graphics[0].template), foreign: { v: 99 } } as never);
  });
  await expect(page.getByTestId('program-stage')).toContainText('Could not build the output');
  await expect(page.getByTestId('program-stage').locator('iframe')).not.toHaveCount(0);
  expect(await tabTo(page, page.getByTestId('verb-out-all'), page.getByTestId('verb-take'))).not.toContain('IFRAME');
  await page.keyboard.press('0');
  await expect(chip).toContainText('nothing on air');
});

test('the EXPORTED controller carries both SPACE modes, read off the relay: preview stream first, then program', async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  // The third surface, with its own copy of the decision (docs/CONTROL_PANEL_PARITY.md). Its
  // PREVIEW is a real second stream, so "on PREVIEW" is a row on the wire and the assertions
  // read the wire: which STREAM each `cue` tally row went to, and in what order.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const b64 = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const tpl = variantById('lt01')!.create({});
    const { doc } = createGraphic(tpl, { name: 'Hairline' });
    const show = shows.createShowNamed('Evening News');
    shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
    const first = shows.loadShows().find((s) => s.id === show.id)!;
    shows.updateShowCue(show.id, first.cues![0].id, { label: 'Anna' });
    shows.addShowCue(show.id, first.graphics[0].id, { label: 'Ben' });
    // A THIRD cue on a SECOND graphic (its own layer), for the cross-graphic half below.
    const tpl2 = variantById('lt02')!.create({});
    const { doc: doc2 } = createGraphic(tpl2, { name: 'Second strap' });
    shows.addGraphicToShow(show.id, tpl2, { graphicId: doc2!.id });
    const withSecond = shows.loadShows().find((s) => s.id === show.id)!;
    shows.updateShowCue(show.id, withSecond.cues![2].id, { label: 'Cara' });
    const fresh = shows.loadShows().find((s) => s.id === show.id)!;
    const zip = await buildShowZipFor(fresh, 'html-overlay');
    return zip.generateAsync({ type: 'base64' });
  });

  const zip = await JSZip.loadAsync(b64, { base64: true });
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  }
  const { serve, rows } = relayServe(files);
  const origin = 'http://evening-host.local';
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');

  /** The tally rows so far, as `stream:on|off`, oldest first. Both cues are one graphic, so the
   *  stream and the direction are the whole story. */
  const tallies = () =>
    rows
      .filter((r) => (r.msg as { t: string }).t === 'cue')
      .map((r) => `${r.stream}:${(r.msg as { cue: string | null }).cue === null ? 'off' : 'on'}`);
  const anna = ctl.locator('.cue', { hasText: 'Anna' });
  const ben = ctl.locator('.cue', { hasText: 'Ben' });
  const take = ctl.locator('#v-take');
  const mode = ctl.locator('#space-mode');

  // Tab stops at no monitor picture: a key pressed there would reach nobody (#4783).
  await ctl.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const stops = new Set<string>();
  for (let i = 0; i < 40; i += 1) {
    await ctl.keyboard.press('Tab');
    stops.add(await ctl.evaluate(() => document.activeElement?.tagName ?? ''));
  }
  expect(stops).toContain('BUTTON');
  expect(stops).not.toContain('IFRAME');

  // DEFAULT MODE: the page opens with the first cue selected, and selecting a row previews it.
  await expect(mode).not.toBeChecked();
  await ben.click();
  await expect(ben).toHaveClass(/on-pvw/, { timeout: 10_000 });
  expect(tallies()).toEqual(['preview:on']);
  await expect(take).toHaveText(/⟳ TAKE/);

  // PREVIEW-THEN-TAKE. Selecting Anna sends nothing; the button says the next press previews.
  await mode.check();
  await expect(mode).toBeChecked();
  await anna.click();
  await expect(anna).toHaveClass(/selected/);
  await expect(take).toHaveText(/→ PREVIEW/);
  expect(tallies()).toEqual(['preview:on']);

  // SPACE stages: one preview-stream tally, no program row. The press was a verb, and the
  // checkbox is still checked - it gave the keys back on its own click.
  await ctl.keyboard.press('Space');
  await expect(anna).toHaveClass(/on-pvw/, { timeout: 10_000 });
  await expect(mode).toBeChecked();
  expect(tallies()).toEqual(['preview:on', 'preview:on']);
  await expect(take).toHaveText(/⟳ TAKE/);

  // SPACE airs; SPACE takes off. Both program-stream rows, and PREVIEW keeps the cue.
  await ctl.keyboard.press('Space');
  await expect(anna).toHaveClass(/on-air/, { timeout: 10_000 });
  await expect(take).toHaveText(/■ TAKE OFF/);
  await ctl.keyboard.press('Space');
  await expect(anna).not.toHaveClass(/on-air/, { timeout: 10_000 });
  await expect(anna).toHaveClass(/on-pvw/);
  expect(tallies()).toEqual(['preview:on', 'preview:on', 'program:on', 'program:off']);

  // THE MIXER CUT from a cue the cursor left: Anna on air, Ben staged over her on PREVIEW (same
  // graphic, same layer), back to Anna, SPACE. Program goes off, and Anna returns to PREVIEW
  // with a preview-stream row of her own, because Ben had taken that stream from her.
  await ctl.keyboard.press('Space');
  await expect(anna).toHaveClass(/on-air/, { timeout: 10_000 });
  await ctl.keyboard.press('ArrowDown');
  await expect(ben).toHaveClass(/selected/);
  await ctl.keyboard.press('Space');
  await expect(ben).toHaveClass(/on-pvw/, { timeout: 10_000 });
  await expect(anna).toHaveClass(/on-air/);
  await ctl.keyboard.press('ArrowUp');
  await expect(take).toHaveText(/■ TAKE OFF/);
  await ctl.keyboard.press('Space');
  await expect(anna).not.toHaveClass(/on-air/, { timeout: 10_000 });
  await expect(anna).toHaveClass(/on-pvw/);
  await expect(ben).not.toHaveClass(/on-pvw/);
  expect(tallies().slice(-3)).toEqual(['preview:on', 'program:off', 'preview:on']);

  // THE OWNER'S GESTURE AS FAST AS A HAND MAKES IT: two presses inside this page's log
  // poll, on a fresh cue. "On PREVIEW" is held the moment the preview rows are sent, so the
  // second press AIRS. Read back off the poll instead, both presses previewed and nothing aired.
  await ctl.keyboard.press('ArrowDown');
  await expect(ben).toHaveClass(/selected/);
  await ctl.keyboard.press('Space');
  await ctl.keyboard.press('Space');
  await expect(ben).toHaveClass(/on-air/, { timeout: 10_000 });
  expect(tallies().slice(-2)).toEqual(['preview:on', 'program:on']);

  // CROSS-GRAPHIC: staging Cara (a second graphic on its own layer) REPLACES Ben on PREVIEW -
  // the strap leaves the preview stream - and coming back to Ben reads as not previewed, the
  // answer the React pages give from their single staged id.
  const cara = ctl.locator('.cue', { hasText: 'Cara' });
  await ctl.keyboard.press('Space');
  await expect(ben).not.toHaveClass(/on-air/, { timeout: 10_000 });
  await cara.click();
  await ctl.keyboard.press('Space');
  await expect(cara).toHaveClass(/on-pvw/, { timeout: 10_000 });
  await expect(ben).not.toHaveClass(/on-pvw/);
  expect(tallies().slice(-2)).toEqual(['preview:off', 'preview:on']);
  await ben.click();
  await expect(take).toHaveText(/→ PREVIEW/);
});

// ── PINNED LIVE CONTROLS ON THE EXPORTED CONTROLLER (docs/work-specs/pinned-live-controls/spec.md
// AC-5) ─────────────────────────────────────────────────────────────────────────────────────────
// The pin is baked at export like ARRANGE. The controller draws the pinned graphic's block above
// the editor whatever cue is selected, and a press there acts on THAT graphic's on-air cue with the
// payload shape an editor press has always sent, counted from what air was sent rather than from a
// value staged in the editor and not aired.

test('the EXPORTED controller draws a pinned graphic above the editor and presses its on-air cue', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const exported = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { withPinnedGraphic } = await __noacgImport('/src/model/profile.ts');
    const show = shows.createShowNamed('Pinned Night');
    shows.addGraphicToShow(show.id, { ...variantById('sb03')!.create({}), name: 'House Score' });
    shows.addGraphicToShow(show.id, { ...variantById('sb22')!.create({}), name: 'Podiums' });
    const added = shows.loadShows().find((s) => s.id === show.id)!;
    shows.setShowGraphicLayer(show.id, added.graphics[0].id, 20);
    shows.setShowGraphicLayer(show.id, added.graphics[1].id, 21);
    const [scoreCue, podiumCue] = added.cues!;
    shows.updateShowCue(show.id, scoreCue.id, { label: 'Score up' });
    shows.updateShowCue(show.id, podiumCue.id, { label: 'Podiums up' });
    const pool = added.graphics.map((g) => g.name);
    shows.setShowProfile(show.id, withPinnedGraphic(undefined, 'House Score', true, pool));
    const zip = await buildShowZipFor(shows.loadShows().find((s) => s.id === show.id)!, 'html-overlay');
    const files: Record<string, string> = {};
    for (const n of Object.keys(zip.files)) {
      if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files[n.replace(/^[^/]+\//, '')] = await zip.file(n)!.async('string');
    }
    return files;
  });

  const { serve, rows } = relayServe(new Map(Object.entries(exported)));
  const origin = 'http://pinned-host.local';
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');

  // THE STACK: one pinned block, above the editor, greyed until its graphic is on air.
  const block = ctl.getByTestId('live-block');
  await expect(block).toHaveCount(1);
  await expect(block.getByTestId('live-block-name')).toHaveText('House Score');
  await expect(block.getByTestId('live-card-state')).toHaveText('Off air');
  const goalA = block.getByRole('button', { name: 'Goal A' });
  await expect(goalA).toBeDisabled();
  expect(
    await ctl.evaluate(() => !!(document.getElementById('live-stack')!.compareDocumentPosition(document.getElementById('editor')!) & Node.DOCUMENT_POSITION_FOLLOWING)),
    'the LIVE stack sits above the editor',
  ).toBe(true);

  // Both graphics on air. The pinned graphic's own cue draws its controls once, in the stack.
  await ctl.locator('.cue', { hasText: 'Score up' }).click();
  await expect(ctl.locator('#editor-events button', { hasText: 'Goal A' })).toHaveCount(0);
  await ctl.locator('#v-take').click();
  await expect(block.getByTestId('live-card-state')).toHaveText('On air', { timeout: 10_000 });
  await expect(block.locator('.pd-card-cue')).toHaveText('Score up');
  await expect(goalA).toBeEnabled();

  // A correction typed into the score's cue and NOT aired: never the base of a pinned press.
  await ctl.locator('.field', { hasText: /^F1 · / }).locator('input[type="number"]').fill('20');

  await ctl.locator('.cue', { hasText: 'Podiums up' }).click();
  await ctl.locator('#v-take').click();
  await expect(ctl.locator('.cue', { hasText: 'Podiums up' })).toHaveClass(/on-air/, { timeout: 10_000 });
  // The selected graphic's own controls stay in its editor.
  await expect(ctl.locator('#editor-events').getByRole('button', { name: '⚡ Spotlight' })).toBeVisible();

  const program = () => rows.filter((r) => r.stream === 'program');
  let before = program().length;
  await goalA.click();
  await expect.poll(() => program().length).toBe(before + 1);
  // The payload shape an editor press sends, on the PINNED graphic, counted from air (0), not 20.
  expect(program()[before]).toMatchObject({ graphic: 'House Score', msg: { t: 'event', event: 'goalA', payload: { f1: '1' } } });
  await goalA.click();
  await expect.poll(() => program().length).toBe(before + 2);
  expect((program()[before + 1].msg as { payload: Record<string, string> }).payload).toEqual({ f1: '2' });

  // The ± pair on the pinned block is the editor's partial update, on the pinned graphic.
  await block.getByTestId('live-number-f3-up').click();
  await expect.poll(() => program().length).toBe(before + 3);
  expect(program()[before + 2]).toMatchObject({ graphic: 'House Score', msg: { t: 'update', data: { f3: '1' } } });
  // A second quick press waits until the first is answered (#1727). Sends that never reach the relay
  // hold nothing: both failing, one after the other, leave the next press counting from air (1).
  const plus = block.getByTestId('live-number-f3-up');
  const held: Route[] = [];
  await ctl.route(`${origin}/relay/send`, (route) => void held.push(route), { times: 2 });
  await plus.click();
  await plus.click();
  await expect.poll(() => held.length).toBe(1);
  await ctl.waitForTimeout(300);
  expect(held.length, 'the second press waits for the first').toBe(1);
  let failures = 0;
  ctl.on('requestfailed', (r) => void (r.url().endsWith('/relay/send') && failures++));
  await held[0].abort();
  await expect.poll(() => held.length).toBe(2);
  // The figures the two sends carry: the first failed, so each counts from air.
  const cue = (program().findLast((r) => r.graphic === 'House Score' && (r.msg as { t: string }).t === 'cue')!.msg as { cue: string }).cue;
  expect(held.map((r) => (r.request().postDataJSON() as { items: { msg: unknown }[] }).items[0].msg)).toEqual([
    { t: 'update', data: { f3: '2' }, cue, prepared: { f3: '0' } },
    { t: 'update', data: { f3: '2' }, cue, prepared: { f3: '0' } },
  ]);
  await held[1].abort();
  await expect.poll(() => failures).toBe(2);
  await plus.click();
  await expect.poll(() => program().length).toBe(before + 4);
  expect(program()[before + 3]).toMatchObject({ graphic: 'House Score', msg: { t: 'update', data: { f3: '2' } } });
  // …and the selection never moved.
  await expect(ctl.locator('#ed-name')).toHaveText('Podiums up');

  // Two quick goals reach the relay in order however slow the first is, and count two. Another
  // graphic's press does not wait for them.
  const slow: Route[] = [];
  await ctl.route(`${origin}/relay/send`, (route) => void slow.push(route), { times: 1 });
  await goalA.click();
  await goalA.click();
  await expect.poll(() => slow.length).toBe(1);
  await ctl.locator('#editor-events').getByRole('button', { name: '⚡ Spotlight' }).click();
  await expect.poll(() => program().length).toBe(before + 5);
  expect(program()[before + 4].graphic).toBe('Podiums');
  await serve(slow[0]);
  await expect.poll(() => program().length).toBe(before + 7);
  expect(program().slice(before + 5).map((r) => (r.msg as { payload?: Record<string, string> }).payload)).toEqual([{ f1: '3' }, { f1: '4' }]);

  // A payload field typed and sent while a press waits is what that press carries: the older text
  // never goes back on air.
  const spotlight = ctl.locator('#editor-events').getByRole('button', { name: '⚡ Spotlight' });
  const spot: Route[] = [];
  await ctl.route(`${origin}/relay/send`, (route) => void spot.push(route), { times: 1 });
  const from = program().length;
  await spotlight.click();
  await spotlight.click();
  await expect.poll(() => spot.length).toBe(1);
  await ctl.locator('.field', { hasText: /^F9 · / }).locator('input[type="number"]').fill('3');
  await ctl.locator('#v-update').click();
  await expect.poll(() => program().length).toBe(from + 1);
  await serve(spot[0]);
  await expect.poll(() => program().length).toBe(from + 3);
  expect((program()[from + 2].msg as { payload: Record<string, string> }).payload.f9).toBe('3');
  before = program().length - 7;

  // ■ Out never waits: it goes while a press is still out, and ends the press waiting behind it.
  await ctl.locator('.cue', { hasText: 'Score up' }).click();
  const stuck: Route[] = [];
  await ctl.route(`${origin}/relay/send`, (route) => void stuck.push(route), { times: 1 });
  await goalA.click();
  await goalA.click();
  await expect.poll(() => stuck.length).toBe(1);
  await ctl.locator('#v-out').click();
  await expect.poll(() => program().length).toBe(before + 9);
  expect(program().slice(before + 7).map((r) => (r.msg as { t: string }).t)).toEqual(['stop', 'cue']);
  await stuck[0].abort();
  await expect(ctl.locator('#feed')).toContainText('Nothing sent: the cue on House Score changed.');
  expect(program().length, 'the press that waited is not sent').toBe(before + 9);
  await ctl.close();
});

// ONE ⚡ BUTTON MODEL (#1727 item 1): the exported controller draws its ⚡ buttons and pick groups
// from control/actionButtons.ts, the module the production page's CueActions draws from, so the
// two pages show the same hover, greying and pick options for the same cue state. The model's own
// cases run on the module and on the controller's page script in scripts/action-buttons.test.mjs.

test('the EXPORTED controller draws ⚡ buttons and pick options from the production page\'s model (#1727)', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const exported = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { withPinnedGraphic } = await __noacgImport('/src/model/profile.ts');
    const show = shows.createShowNamed('Button Night');
    shows.addGraphicToShow(show.id, { ...variantById('sb03')!.create({}), name: 'House Score' });
    shows.addGraphicToShow(show.id, { ...variantById('qz05')!.create({}), name: 'Quiz' });
    const added = shows.loadShows().find((s) => s.id === show.id)!;
    shows.setShowGraphicLayer(show.id, added.graphics[0].id, 20);
    shows.setShowGraphicLayer(show.id, added.graphics[1].id, 21);
    const [scoreCue, quizCue] = added.cues!;
    shows.updateShowCue(show.id, scoreCue.id, { label: 'Score up' });
    shows.updateShowCue(show.id, quizCue.id, { label: 'Question 1' });
    shows.addShowCue(show.id, added.graphics[1].id, { label: 'Question 2' }, quizCue.id);
    shows.setShowProfile(show.id, withPinnedGraphic(undefined, 'House Score', true, added.graphics.map((g) => g.name)));
    const zip = await buildShowZipFor(shows.loadShows().find((s) => s.id === show.id)!, 'html-overlay');
    const files: Record<string, string> = {};
    for (const n of Object.keys(zip.files)) {
      if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files[n.replace(/^[^/]+\//, '')] = await zip.file(n)!.async('string');
    }
    return files;
  });
  const { serve, rows } = relayServe(new Map(Object.entries(exported)));
  const origin = 'http://buttons-host.local';
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');
  const drawn = () =>
    ctl.evaluate(() =>
      Array.from(document.querySelectorAll('#live-stack .pd-action, #editor-events button')).map((b) => {
        const el = b as HTMLButtonElement;
        return [el.textContent, el.disabled || (el.getAttribute('aria-disabled') === 'true' && 'grey'), el.title, el.getAttribute('aria-pressed')].join(' | ');
      }),
    );
  const offAir = 'The graphic is not on air. Take the cue first.';
  const pinnedOff = ['Goal', 'Goal', 'Clear flag', 'Full time'].map((t) => `${t} | true | ${offAir} | `);
  // The quiz's controls, those named in `illegal` greyed because the machine ignores them where it is.
  // One that waits for a single press names it (#5023).
  const quiz = (pressed: [string, string], illegal: string[] = [], waits: Record<string, string> = {}) => {
    const said = (name: string, fires: string) =>
      !illegal.includes(name) ? `false | ${fires}`
        : waits[name] ? `grey | Press ${waits[name]} first. ${name} waits for it.`
          : `grey | ${name} does nothing from where the graphic is now, so it is greyed out`;
    return [
      `A | ${said('Select answer', 'Fires Pick, then lock Select answer on the live graphic with A.')} | ${pressed[0]}`,
      `B | ${said('Select answer', 'Fires Pick, then lock Select answer on the live graphic with B.')} | ${pressed[1]}`,
      `⚡ Lock it in | ${said('Lock it in', 'Fires Pick, then lock Lock it in on the live graphic.')} | `,
      `⚡ Reveal choice | ${said('Reveal choice', 'Fires Pick, then lock Reveal choice on the live graphic.')} | `,
      `⚡ Reveal correct | ${said('Reveal correct', "Fires Reveal correct on the live graphic, carrying this cue's Correct answer.")} | `,
      `⚡ Audience result | ${said('Audience result', "Fires Reveal Audience result on the live graphic, carrying this cue's Audience results.")} | `,
    ];
  };

  // Nothing on air: the pinned block is greyed and says why; the editor's cue still presses with
  // its layer empty (#2117), each control named under its section heading as the production page
  // names it.
  await ctl.locator('.cue', { hasText: 'Question 1' }).click();
  await expect.poll(drawn).toEqual([...pinnedOff, ...quiz(['false', 'false'])]);

  // The cue on air: a pick press reads its option active once the relay has it.
  await ctl.locator('#v-take').click();
  await expect(ctl.locator('.cue', { hasText: 'Question 1' })).toHaveClass(/on-air/, { timeout: 10_000 });
  await ctl.locator('#editor-events .pick-option', { hasText: 'B' }).click();
  await expect.poll(drawn).toEqual([...pinnedOff, ...quiz(['false', 'true'], ['Reveal choice', 'Reveal correct', 'Audience result'], { 'Reveal correct': 'Lock it in' })]);

  // Another cue of the graphic selected while this one holds its layer: the controls read and press
  // the one on air, as on the production page.
  await ctl.locator('.cue', { hasText: 'Question 2' }).click();
  await expect(ctl.locator('#ed-name')).toHaveText('Question 2');
  await expect.poll(drawn).toEqual([...pinnedOff, ...quiz(['false', 'true'], ['Reveal choice', 'Reveal correct', 'Audience result'], { 'Reveal correct': 'Lock it in' })]);

  // Locked: what the graphic now takes reads pressable, the rest grey. A grey button still sends,
  // since the output may stand somewhere this page cannot see (NoaCG Bridge moves it off the log).
  await ctl.locator('#editor-events').getByRole('button', { name: '⚡ Lock it in' }).click();
  await expect.poll(drawn).toEqual([...pinnedOff, ...quiz(['false', 'true'], ['Select answer', 'Lock it in', 'Reveal choice', 'Audience result'], { 'Audience result': 'Reveal correct' })]);
  const greyPress = rows.length;
  const question1 = (rows.findLast((r) => r.stream === 'program' && (r.msg as { t: string }).t === 'cue')!.msg as { cue: string }).cue;
  await ctl.locator('#editor-events').getByRole('button', { name: '⚡ Audience result' }).click({ force: true });
  await expect.poll(() => rows.slice(greyPress).map((r) => r.msg)).toMatchObject([{ t: 'event', event: 'audience', cue: question1 }]);
  await ctl.locator('.cue', { hasText: 'Question 1' }).click();
  // A group a timer moves is not judged: the log holds no timer, so the monitor's may run late.
  await ctl.evaluate(() => {
    const frames = (window as unknown as { stageFrames: { program: Record<string, HTMLIFrameElement> } }).stageFrames;
    const monitor = frames.program.Quiz.contentWindow as unknown as { noacgMachine: { groups: { transitions: object[] }[] } };
    monitor.noacgMachine.groups[0].transitions.push({ from: 'locked', to: 'reveal', trigger: 'timer', after: 600 });
  });
  await expect.poll(drawn).toEqual([...pinnedOff, ...quiz(['false', 'true'])]);
  const sent = rows.length;
  await ctl.keyboard.press('0');
  await expect.poll(() => rows.slice(sent).map((r) => (r.msg as { t: string }).t)).toEqual(['stop', 'cue']);
  // Off air no machine state greys the editor's cue.
  await expect.poll(drawn).toEqual([...pinnedOff, ...quiz(['false', 'false'])]);
  await ctl.close();
});

// ── PINNED LIVE CONTROLS (docs/work-specs/pinned-live-controls/spec.md) ───────────────────────────
// A quiz board and a score in one production, as the 2026-10-23 game show ran them: the score's
// block is pinned, so its controls stay on screen and act on ITS on-air cue whatever is selected.

/** Every PROGRAM layer's text at `selector`. */
async function programTexts(page: Page, selector: string): Promise<string[]> {
  const frames = page.locator('[data-testid="program-stage"] iframe');
  const texts: string[] = [];
  for (let i = 0; i < (await frames.count()); i++) {
    const node = frames.nth(i).contentFrame().locator(selector);
    if ((await node.count()) > 0) texts.push(((await node.first().textContent()) ?? '').trim());
  }
  return texts;
}

test('pinned live controls: the pinned score stays on screen, presses its own on-air cue, travels with a reload, and leaves with its graphic (AC-1, AC-2, AC-6, AC-10)', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootstrapGraphic(page, { name: 'Arena Quiz' });
  const showId = await openProductionWithCurrent(page, 'Game Show');
  await addCatalogGraphic(page, showId, 'House Podiums');
  const rows = page.getByTestId('cue-list').locator('.pd-cue');
  await expect(rows).toHaveCount(2);
  const blocks = page.getByTestId('live-block');
  const podium = page.locator('[data-testid="live-block"][data-graphic="House Podiums"]');
  const quiz = page.locator('[data-testid="live-block"][data-graphic="Arena Quiz"]');

  // Pin the score from its block head. Off air it stays, greyed, and says so.
  await rows.nth(1).locator('.pd-cue-label').click();
  await expect(page.getByTestId('live-pin')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('live-pin').click();
  await expect(podium.getByTestId('live-pin')).toHaveAttribute('aria-pressed', 'true');
  await rows.nth(0).locator('.pd-cue-label').click();
  // Pinned first, then the selected quiz, never twice.
  await expect(blocks).toHaveCount(2);
  await expect(blocks.nth(0)).toHaveAttribute('data-graphic', 'House Podiums');
  await expect(blocks.nth(1)).toHaveAttribute('data-graphic', 'Arena Quiz');
  await expect(quiz).toHaveAttribute('data-selected', 'true');
  await expect(podium.getByTestId('live-card-state')).toHaveText('Off air');
  await expect(podium.getByTestId('live-number-f2-up')).toBeDisabled();

  // Both on air, the quiz selected.
  await rows.nth(1).locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  await rows.nth(0).locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('cue-field-f0')).toHaveValue(/Red Planet/);
  await expect(podium.getByTestId('live-number-f2-up')).toBeEnabled();
  await expect.poll(() => programTexts(page, '#f2')).toContain('0');
  const plays = Number(await page.getByTestId('program-stage').getAttribute('data-plays'));

  // +1 twice on the PINNED score: two partial updates to the score's layer, counted 1 then 2, no
  // entrance replayed, and the selected quiz cue untouched.
  await podium.getByTestId('live-number-f2-up').click();
  await podium.getByTestId('live-number-f2-up').click();
  await expect.poll(() => programTexts(page, '#f2')).toContain('2');
  expect(Number(await page.getByTestId('program-stage').getAttribute('data-plays'))).toBe(plays);
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('Mars');
  // The quiz's one-press pick on its own block.
  await quiz.getByTestId('cue-pick-select-B').click();
  await expect(quiz.getByTestId('cue-pick-select-B')).toHaveAttribute('aria-pressed', 'true');
  // The score's cue kept the figure it aired.
  await rows.nth(1).locator('.pd-cue-label').click();
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('2');
  await rows.nth(0).locator('.pd-cue-label').click();

  // The row's menu is the second gesture: it unpins, and pins again.
  const menuOf = async (i: number) => {
    await rows.nth(i).getByTestId('cue-menu').click();
    return page.getByTestId('cue-pin');
  };
  await expect(await menuOf(1)).toHaveText('Unpin');
  await page.getByTestId('cue-pin').click();
  await expect(podium).toHaveCount(0);
  await expect(quiz.getByTestId('live-pin')).toHaveAttribute('aria-pressed', 'false');
  await expect(await menuOf(1)).toHaveText('Pin');
  await page.getByTestId('cue-pin').click();
  await expect(blocks).toHaveCount(2);

  // The pin is the production's: a reload keeps it.
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(podium).toHaveCount(1);

  // On a phone the stack scrolls in the one column: every live button a finger's height, no
  // sideways scroll, and the verb bar stays.
  await page.setViewportSize({ width: 375, height: 812 });
  const heights = await page.getByTestId('live-stack').locator('button:visible').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  expect(heights.length).toBeGreaterThan(5);
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(40);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.getByTestId('verb-take')).toBeInViewport();
  await page.setViewportSize({ width: 1600, height: 900 });

  // Removing the pinned graphic draws no block and raises nothing; the selected block is today's.
  await rows.nth(1).getByTestId('cue-menu').click();
  await page.getByTestId('delete-cue').click();
  await expect(rows).toHaveCount(1);
  await expect(podium).toHaveCount(0);
  await expect(page.getByTestId('live-pin')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('cue-actions')).toBeVisible();
});

/**
 * PLACE AND SIZE FROM THE PRODUCTION PAGE (docs/work-specs/playout-adjustments/spec.md, phase 1;
 * AC-1, AC-4 and AC-8 as the operator meets them). A monitor at 1600x900 draws the stage at about
 * 0.3, so this reads the appearance each stage wrote (`data-appearance`) and the direction of the
 * move; the px claims are e2e/playout-adjust.spec.ts and scripts/cue-adjust.test.mjs.
 */
test('Adjust moves a lower third to the other side and shrinks it on PREVIEW; only Take and Update reach PROGRAM, with no replay', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  // Installed before the page boots, so EVERY timer it starts is Playwright's and stops with the
  // clock below. A clock first touched by `pauseAt` fakes only the timers made after it: the
  // header clock's once-a-second page render (ProductionPage's `setNow`), started at mount, kept
  // real time and could commit with the measurement (#1946).
  await page.clock.install();
  await bootstrapGraphic(page, 'Hairline');
  const showId = await openProductionWithCurrent(page, 'Adjust Night');
  // A second cue of the same lower third, for the cue exception.
  await page.evaluate(async (id) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const g = shows.loadShows().find((s) => s.id === id)!.graphics[0];
    shows.addShowCue(id, g.id, { label: 'Second guest', values: { f0: 'Ben', f1: 'Guest' } });
    await new Promise((r) => setTimeout(r));
  }, showId);
  await page.locator('.pd-cue').first().click();
  const look = (where: 'preview' | 'program') =>
    page.locator(where === 'preview' ? '[data-testid="production-preview"] iframe[title="Cue preview"]' : '[data-testid="program-stage"] iframe').first().getAttribute('data-appearance');
  const frameOf = async (where: 'preview' | 'program') => JSON.parse((await look(where)) ?? '{"frame":null}').frame as { dx: number; s: number } | null;
  const summary = page.getByTestId('cue-adjust-summary');

  // Closed, it says what the graphic is: as designed, and nothing is measured or moved.
  await expect(summary).toHaveText(/as designed/);
  expect(await look('preview')).toBeNull();
  await expect(page.getByTestId('cue-adjusted-mark')).toHaveCount(0);

  // A MEASUREMENT NEVER RENDERS THE PAGE (src/components/home/AGENTS.md, "typing a value never
  // renders the page"): it redraws the block and PREVIEW, which subscribe to it themselves. Opening
  // the block starts the graphic's first measurement, with nothing saved: on a paused clock, PREVIEW
  // settles (150 ms) and answers, and the second answer, due 250 ms after the first, qualifies and
  // is kept. A render the measurement caused commits WITH the block's own redraw, so it is asserted
  // as cause, not as a count: no batch of DOM mutations holds both the measurement's redraw and a
  // page render. (A count over a window also caught renders from elsewhere on a loaded runner.)
  // That holds only while nothing else renders the page in the measurement's window, and the
  // header clock does, once a second. So the measurement starts just after one of its ticks: the
  // clock steps until the page renders (at most a second), and the next tick is then further off
  // than the 411 ms the measurement takes.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  const pageRenders = () => page.getByTestId('production-page').getAttribute('data-renders');
  await expect.poll(async () => {
    const before = await pageRenders();
    await page.waitForTimeout(300);
    return (await pageRenders()) === before;
  }, { message: 'the paused page stops rendering' }).toBe(true);
  const quiet = await pageRenders();
  for (let ran = 0; ran < 1000 && (await pageRenders()) === quiet; ran += 20) await page.clock.runFor(20);
  await expect.poll(pageRenders, { message: 'the header clock ticked, so the measurement starts just after it' }).not.toBe(quiet);
  await page.getByTestId('cue-adjust-toggle').click();
  await expect(page.getByTestId('preview-guides')).toBeVisible();
  await page.clock.runFor(160);
  await page.waitForTimeout(500);
  await page.clock.runFor(249);
  await expect(page.getByTestId('adjust-why')).toHaveText('measuring');
  await page.evaluate(() => {
    const root = document.querySelector('[data-testid="production-page"]')!;
    const batches: { renders: boolean; measured: boolean }[] = [];
    (window as unknown as { __adjustBatches: typeof batches }).__adjustBatches = batches;
    new MutationObserver((records) =>
      batches.push({
        renders: records.some((r) => r.type === 'attributes' && r.target === root),
        measured: records.some((r) => [...r.removedNodes].some((n) => n instanceof Element && (n.matches('[data-testid="adjust-why"]') || !!n.querySelector('[data-testid="adjust-why"]')))),
      }),
    ).observe(root, { attributes: true, attributeFilter: ['data-renders'], childList: true, subtree: true });
  });
  await page.clock.runFor(2);
  await expect(page.getByTestId('adjust-why')).toHaveCount(0);
  const batches = await page.evaluate(() => (window as unknown as { __adjustBatches: { renders: boolean; measured: boolean }[] }).__adjustBatches);
  const measuredIn = batches.filter((b) => b.measured);
  expect(measuredIn.length, 'the measurement redrew the block').toBe(1);
  expect(measuredIn[0].renders, 'the measurement rendered the page').toBe(false);
  await page.clock.resume();
  // Measured: the pivot shows on the grid and the readability line appears.
  await expect(page.getByTestId('adjust-floor')).toHaveText(/smallest text \d/);
  await page.getByTestId('adjust-place-tl').focus();

  // AC-1: bottom-right, then three 1 px and one 10 px nudge with the keys inside the block.
  await page.getByTestId('adjust-place-br').click();
  await expect(summary).toHaveText(/all 2 Hairline cues · bottom-right/);
  await expect.poll(async () => (await frameOf('preview'))?.dx ?? 0).toBeGreaterThan(800);
  const placed = (await frameOf('preview'))!.dx;
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'Shift+ArrowLeft']) await page.keyboard.press(key);
  await expect(page.getByTestId('adjust-x')).toHaveValue('-13');
  await expect.poll(async () => (await frameOf('preview'))!.dx).toBeCloseTo(placed - 13, 1);
  // AC-2's flow: about five percent smaller.
  await page.getByTestId('adjust-smaller').click();
  await expect(page.getByTestId('adjust-size')).toHaveValue('95');
  // Nothing reaches PROGRAM by being prepared.
  expect(await look('program')).toBeNull();

  // Take: PROGRAM takes exactly what PREVIEW shows.
  await page.getByTestId('verb-take').click();
  await expect.poll(() => look('program')).toBe(await look('preview'));
  const program = page.getByTestId('program-stage');
  await expect(program).toHaveAttribute('data-plays', '1');

  // AC-8: a change prepared on the on-air cue waits, and says so; ✎ Update applies it, no replay.
  const aired = await look('program');
  await page.getByTestId('adjust-nudge-up').click();
  await expect(page.locator('.pd-editor-fate')).toContainText('1 change not');
  expect(await look('program')).toBe(aired);
  await page.getByTestId('verb-update').click();
  await expect.poll(() => look('program')).not.toBe(aired);
  await expect(program).toHaveAttribute('data-plays', '1');
  // Ctrl+Z reverts the press, which then waits again.
  await page.locator('[data-testid="adjust-nudge-up"]').focus();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('adjust-y')).toHaveValue('0');
  // A nudge and ✎ Update pressed at once: the Update waits for the nudge's write and airs it.
  await page.getByTestId('adjust-nudge-left').click();
  await page.getByTestId('verb-update').click();
  await expect(page.getByTestId('adjust-x')).toHaveValue('-14');
  await expect.poll(async () => (await look('program')) === (await look('preview'))).toBe(true);
  await expect(page.locator('.pd-editor-fate')).not.toContainText('not on PROGRAM');
  // A BOX BEING TYPED INTO KEEPS ITS TEXT when another operator moves the same record
  // (home/useDeferredEdits.ts); the box commits when the edit is over, never on a pause.
  await page.getByTestId('adjust-y').fill('5');
  await expect(page.getByTestId('adjust-y')).toHaveAttribute('data-dirty', 'true');
  await page.evaluate(async (id) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const cue = shows.loadShows().find((s) => s.id === id)!.cues![0];
    shows.stepAdjust(id, cue.id, 'graphic', { y: 3 });
    await new Promise((r) => setTimeout(r));
  }, showId);
  await expect(page.getByTestId('adjust-y')).toHaveValue('5');
  await page.getByTestId('adjust-y').press('Enter');
  await expect(page.getByTestId('adjust-y')).not.toHaveAttribute('data-dirty');
  await expect(page.getByTestId('adjust-y')).toHaveValue('5');
  await page.getByTestId('adjust-y').fill('0');
  await page.getByTestId('adjust-y').press('Enter');
  await expect(page.getByTestId('adjust-y')).toHaveValue('0');

  // AC-4's visible half: the second cue, only this cue, bottom-left; the first keeps bottom-right.
  await page.locator('.pd-cue', { hasText: 'Second guest' }).first().click();
  await page.getByTestId('adjust-only-this-cue').click();
  await page.getByTestId('adjust-place-bl').click();
  await expect(summary).toHaveText(/only this cue · bottom-left/);
  // The rundown marks both cues, each with what it airs.
  await expect(page.locator('.pd-cue', { hasText: 'Second guest' }).getByTestId('cue-adjusted-mark')).toHaveAttribute('aria-label', /^Adjusted: bottom-left, 95 %/);
  await expect(page.locator('.pd-cue').first().getByTestId('cue-adjusted-mark')).toHaveAttribute('aria-label', /^Adjusted: bottom-right, 95 %/);
  await page.locator('.pd-cue').first().click();
  await expect(summary).toHaveText(/all 2 Hairline cues · bottom-right.*1 cue keeps its own/);
  await page.locator('.pd-cue', { hasText: 'Second guest' }).first().click();
  await page.getByTestId('adjust-stop-exception').click();
  await expect(summary).toHaveText(/all 2 Hairline cues · bottom-right/);

  // Reset to as designed, on the cue on air: Update sends the identity and PROGRAM goes back.
  await page.locator('.pd-cue').first().click();
  await page.getByTestId('adjust-reset').click();
  await expect(summary).toHaveText(/as designed/);
  await expect(page.getByTestId('cue-adjusted-mark')).toHaveCount(0);
  await page.getByTestId('verb-update').click();
  await expect.poll(() => look('program')).toBeNull();
  await expect(program).toHaveAttribute('data-plays', '1');

  // Every package carries each graphic's place and size (phase 1b); a cue's own exception travels
  // only with the overlay package's controller, so the dialog says so for the other targets, and
  // only while a cue has one.
  const exportDialog = async () => {
    await page.getByTestId('production-setup').click();
    await page.getByTestId('export-production').click();
    await expect(page.getByTestId('production-export-dialog')).toBeVisible();
    await page.getByTestId('prod-target-casparcg').check();
  };
  await page.getByTestId('adjust-smaller').click();
  await expect(page.getByTestId('adjust-size')).toHaveValue('95');
  await exportDialog();
  await expect(page.getByTestId('prod-export-adjust')).toHaveCount(0);
  await page.getByTestId('production-export-dialog').locator('.gallery-close').click();
  await page.locator('.pd-cue', { hasText: 'Second guest' }).first().click();
  await page.getByTestId('adjust-only-this-cue').click();
  await page.getByTestId('adjust-place-bl').click();
  await expect(summary).toHaveText(/only this cue · bottom-left/);
  await exportDialog();
  await expect(page.getByTestId('prod-export-adjust')).toContainText('only in the HTML overlay package');
  await page.getByTestId('prod-target-html-overlay').check();
  await expect(page.getByTestId('prod-export-adjust')).toHaveCount(0);
  await expect(page.getByTestId('production-export-dialog')).toContainText('“Start controller.cmd” on Windows or “start-controller.command” on a Mac');
});

/**
 * A COPY MOVES ON ITS OWN (issue #3421): the block names what a change moves before it is made,
 * a Duplicate opens on "Only this cue" so moving the copy leaves the original where it was, and
 * the graphic's default still moves every cue without a place and size of its own.
 */
test('Adjust after Duplicate: the copy moves alone, the block names what moves, the graphic default still moves the rest', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootstrapGraphic(page, 'Hairline');
  const showId = await openProductionWithCurrent(page, 'Copy Night');
  await page.evaluate(async (id) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const g = shows.loadShows().find((s) => s.id === id)!.graphics[0];
    shows.addShowCue(id, g.id, { label: 'Second guest', values: { f0: 'Ben', f1: 'Guest' } });
    await new Promise((r) => setTimeout(r));
  }, showId);
  const places = () =>
    page.evaluate(async (id) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const s = loadShows().find((x) => x.id === id)!;
      const at = (a: unknown) => ((a ?? {}) as { place?: string }).place ?? null;
      return { graphic: at(s.graphics[0].adjust), cues: (s.cues ?? []).map((c) => [c.label, at(c.adjust)]) };
    }, showId);
  const summary = page.getByTestId('cue-adjust-summary');
  const all = page.getByTestId('adjust-scope-all');
  const only = page.getByTestId('adjust-only-this-cue');
  const first = page.locator('.pd-cue').first();

  // The graphic's default is the scope to start with, named before anything changes.
  await first.click();
  await page.getByTestId('cue-adjust-toggle').click();
  await expect(all).toHaveText('All 2 cues');
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await expect(only).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('adjust-place-br').click();
  await expect(summary).toHaveText(/all 2 Hairline cues · bottom-right/);

  // Duplicate: the copy opens on Only this cue, and says so before the change.
  await page.getByTestId('cue-menu').first().click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(page.locator('.pd-cue')).toHaveCount(3);
  await expect(page.locator('.pd-cue').nth(1)).toHaveClass(/\bselected\b/);
  await expect(only).toHaveAttribute('aria-pressed', 'true');
  await expect(summary).toHaveText(/^only this cue · bottom-right/);
  await page.getByTestId('adjust-place-tl').click();
  await expect(summary).toHaveText(/only this cue · top-left/);
  await settleDurableWrites(page);
  const copied = await places();
  expect(copied.graphic, 'the original stays at the graphic default').toBe('br');
  expect(copied.cues.map((c) => c[1])).toEqual([null, 'tl', null]);
  expect(copied.cues[1][0]).toMatch(/ copy$/);

  // The original edits the graphic: it moves every cue without its own, and the copy keeps its own.
  await first.click();
  await expect(all).toHaveText('All 3 cues');
  await expect(summary).toHaveText(/all 3 Hairline cues · bottom-right · 1 cue keeps its own place$/);
  await page.getByTestId('adjust-place-bl').click();
  await settleDurableWrites(page);
  expect(await places()).toEqual({ graphic: 'bl', cues: [copied.cues[0], copied.cues[1], ['Second guest', null]] });
  await page.locator('.pd-cue', { hasText: 'Second guest' }).first().click();
  await expect(summary).toHaveText(/all 3 Hairline cues · bottom-left/);

  // The choice is the cue's while the page is open: it survives opening another cue.
  await only.click();
  await expect(summary).toHaveText(/^only this cue/);
  await first.click();
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.pd-cue', { hasText: 'Second guest' }).first().click();
  await expect(only).toHaveAttribute('aria-pressed', 'true');
  await all.click();
  await expect(summary).toHaveText(/^all 3 Hairline cues/);

  // The copy's way back: Stop this cue's exception returns it to the graphic and to All.
  await page.locator('.pd-cue').nth(1).click();
  await page.getByTestId('adjust-stop-exception').click();
  await expect(summary).toHaveText(/all 3 Hairline cues · bottom-left/);
  await expect(all).toHaveAttribute('aria-pressed', 'true');

  // A colour of its own is not a place of its own (issue #3442): each part decides its scope, so
  // such a cue still moves with the graphic, and a place press on it moves the graphic's default.
  const onlyStyle = page.getByTestId('adjust-only-this-cue-style');
  await page.locator('.pd-cue', { hasText: 'Second guest' }).first().click();
  await expect(page.getByTestId('adjust-scope-all-style')).toHaveAttribute('aria-pressed', 'true');
  await onlyStyle.click();
  await page.getByTestId('adjust-colour-accent').fill('#00aaff');
  await expect(page.getByTestId('adjust-stop-exception-style')).toBeVisible();
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await expect(summary).toHaveText(/^all 3 Hairline cues · bottom-left · only this cue: accent$/);
  await page.getByTestId('adjust-place-tc').click();
  await expect(summary).toHaveText(/^all 3 Hairline cues · top · only this cue: accent$/);
  await settleDurableWrites(page);
  expect(await places()).toEqual({ graphic: 'tc', cues: [copied.cues[0], [copied.cues[1][0], null], ['Second guest', null]] });
  expect(await page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const c = loadShows().find((x) => x.id === id)!.cues!.find((x) => x.label === 'Second guest')!;
    return ((c.adjust ?? {}) as { vars?: Record<string, string> }).vars ?? null;
  }, showId), 'the cue keeps its own colour').toEqual({ accent: '#00aaff' });
  await page.getByTestId('adjust-place-bl').click();
  await first.click();
  await expect(all).toHaveText('All 3 cues');
  // While type and colour edit the default, the block names the cue that keeps its own colour (issue #3496).
  await expect(summary).toHaveText(/^all 3 Hairline cues · bottom-left · 1 cue keeps its own colour$/);

  // Each member folds on its own: a cue with only its own size still follows a new place, so the
  // block counts it among the cues a change moves and names what it keeps.
  await page.evaluate(async (id) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const s = shows.loadShows().find((x) => x.id === id)!;
    const second = s.cues!.find((c) => c.label === 'Second guest')!;
    shows.setCueAdjust(id, second.id, null);
    shows.setCueAdjust(id, second.id, { scale: 0.9 });
    const copy = s.cues!.find((c) => / copy$/.test(c.label))!;
    shows.setCueAdjust(id, copy.id, null);
    await new Promise((r) => setTimeout(r));
  }, showId);
  await first.click();
  await expect(all).toHaveText('All 3 cues');
  await expect(summary).toHaveText(/all 3 Hairline cues · bottom-left · 1 cue keeps its own size$/);
  await page.getByTestId('adjust-place-tr').click();
  await settleDurableWrites(page);
  expect((await places()).cues.map((c) => c[1]), 'the sized cue keeps no place of its own').toEqual([null, null, null]);
  await page.locator('.pd-cue', { hasText: 'Second guest' }).first().click();
  await expect(summary).toHaveText(/only this cue · top-right, 90 %/);

  // A copy left as its graphic's only cue edits the graphic: there is nothing for it to differ from.
  await page.getByTestId('cue-menu').first().click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(page.locator('.pd-cue')).toHaveCount(4);
  await page.evaluate(async (id) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const s = shows.loadShows().find((x) => x.id === id)!;
    const keep = s.cues![1].id;
    shows.removeShowCuesChecked(id, s.cues!.filter((c) => c.id !== keep).map((c) => c.id));
    await new Promise((r) => setTimeout(r));
  }, showId);
  await expect(page.locator('.pd-cue')).toHaveCount(1);
  await first.click();
  await expect(page.getByTestId('adjust-scope')).toHaveCount(0);
  await expect(summary).toHaveText(/^Hairline · top-right/);
});

/**
 * TYPE AND COLOUR FROM THE PRODUCTION PAGE (docs/work-specs/playout-adjustments/spec.md, phase 2;
 * AC-6's per-graphic and per-cue half as the operator meets it). The style goes into each graphic's
 * document as `:root` variables on its root element, so this reads them there, on PREVIEW and on
 * PROGRAM, and counts entrances (`data-plays`) to show Update applies them with no replay. The
 * rendered-face claims are e2e/playout-adjust.spec.ts and scripts/cue-adjust.test.mjs.
 */
test('Adjust retypes and recolours a lower third: a cue colour overrides the graphic colour, As designed returns, Update airs it with no replay', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootstrapGraphic(page, 'Hairline');
  const showId = await openProductionWithCurrent(page, 'Type Night');
  await page.evaluate(async (id) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const g = shows.loadShows().find((s) => s.id === id)!.graphics[0];
    shows.addShowCue(id, g.id, { label: 'Second guest', values: { f0: 'Ben', f1: 'Guest' } });
    await new Promise((r) => setTimeout(r));
  }, showId);
  const rootVar = (where: 'preview' | 'program', name: string) =>
    page
      .frameLocator(where === 'preview' ? '[data-testid="production-preview"] iframe[title="Cue preview"]' : '[data-testid="program-stage"] iframe')
      .locator('html')
      .evaluate((el, n) => el.style.getPropertyValue(n), name)
      .catch(() => null);
  const designAccent = await page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { templateForSavedGraphic, loadGraphics } = await __noacgImport('/src/model/library.ts');
    const { getCssVariable } = await __noacgImport('/src/model/cssVars.ts');
    return getCssVariable(templateForSavedGraphic(loadShows().find((s) => s.id === id)!.graphics[0], loadGraphics()).css, 'accent');
  }, showId);
  const summary = page.getByTestId('cue-adjust-summary');

  await page.locator('.pd-cue').first().click();
  await page.getByTestId('cue-adjust-toggle').click();
  // The rows the design paints with, and nothing it does not.
  await expect(page.getByTestId('adjust-type')).toBeVisible();
  await expect(page.getByTestId('adjust-colour-accent')).toBeVisible();
  await expect(page.getByTestId('adjust-style-none')).toHaveCount(0);
  // As designed on a row that already is writes nothing: an empty record would make the graphic
  // count as adjusted (measured, an appearance on every Take) with nothing on screen to show it.
  await page.getByTestId('adjust-type-designed').click();
  await page.getByTestId('adjust-colour-designed').click();
  await settleDurableWrites(page);
  expect(await page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const s = loadShows().find((x) => x.id === id)!;
    return [s.graphics[0].adjust ?? null, ...(s.cues ?? []).map((c) => c.adjust ?? null)];
  }, showId)).toEqual([null, null, null]);

  // The graphic's default: Archivo, Bold, an orange accent. PREVIEW takes each at once.
  await page.getByTestId('adjust-typeface').selectOption({ label: 'Archivo' });
  await expect.poll(() => rootVar('preview', '--font-heading')).toContain('Archivo');
  // The select's arrows choose a face; they never nudge the graphic as the block's arrows do.
  await page.getByTestId('adjust-typeface').press('ArrowDown');
  await page.getByTestId('adjust-typeface').press('ArrowUp');
  await expect(page.getByTestId('adjust-typeface')).toHaveValue('b:archivo');
  await settleDurableWrites(page);
  expect(await page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const a = (loadShows().find((x) => x.id === id)!.graphics[0].adjust ?? {}) as Record<string, unknown>;
    return { x: a.x ?? null, y: a.y ?? null };
  }, showId), 'no nudge from the select').toEqual({ x: null, y: null });
  await page.getByTestId('adjust-weight').getByRole('button', { name: 'Bold', exact: true }).click();
  await expect.poll(() => rootVar('preview', '--display-weight')).toBe('700');
  // A face with one weight takes the Bold with the old face, so nothing names a bold it never draws.
  await page.getByTestId('adjust-typeface').selectOption({ label: 'Bebas Neue' });
  await expect.poll(() => rootVar('preview', '--display-weight')).toBe('');
  await expect(page.getByTestId('adjust-weight')).toHaveCount(0);
  await expect(summary).toHaveText(/Bebas Neue$/);
  await page.getByTestId('adjust-typeface').selectOption({ label: 'Archivo' });
  await page.getByTestId('adjust-weight').getByRole('button', { name: 'Bold', exact: true }).click();
  await expect.poll(() => rootVar('preview', '--display-weight')).toBe('700');
  await page.getByTestId('adjust-colour-accent').fill('#ff7a00');
  await expect.poll(() => rootVar('preview', '--accent')).toBe('#ff7a00');
  await expect(summary).toHaveText(/all 2 Hairline cues · Archivo Bold accent/);
  // Nothing reaches PROGRAM by being prepared.
  await page.getByTestId('verb-take').click();
  const program = page.getByTestId('program-stage');
  await expect(program).toHaveAttribute('data-plays', '1');
  await expect.poll(() => rootVar('program', '--accent')).toBe('#ff7a00');
  await expect.poll(() => rootVar('program', '--font-heading')).toContain('Archivo');

  // The second cue's own accent overrides the graphic's and keeps its face.
  await page.locator('.pd-cue', { hasText: 'Second guest' }).first().click();
  await page.getByTestId('adjust-only-this-cue-style').click();
  await page.getByTestId('adjust-colour-accent').fill('#00aaff');
  await expect.poll(() => rootVar('preview', '--accent')).toBe('#00aaff');
  await expect.poll(() => rootVar('preview', '--font-heading')).toContain('Archivo');
  await expect(summary).toHaveText(/all 2 Hairline cues · as designed · only this cue: Archivo Bold accent/);
  // As designed on its Colour row: the design's own accent, while the graphic's stays orange.
  await page.getByTestId('adjust-colour-designed').click();
  await expect.poll(() => rootVar('preview', '--accent')).toBe('');
  await expect(page.getByTestId('adjust-colour-designed')).toHaveAttribute('aria-pressed', 'true');
  expect(designAccent).toBeTruthy();
  // Stop the exception: the graphic's orange is back.
  await page.getByTestId('adjust-stop-exception-style').click();
  await expect.poll(() => rootVar('preview', '--accent')).toBe('#ff7a00');

  // AC-8 for style: a change to the cue on air waits; ✎ Update airs it with no replay.
  await page.locator('.pd-cue').first().click();
  await page.getByTestId('adjust-colour-accent').fill('#22cc66');
  await expect(page.locator('.pd-editor-fate')).toContainText('1 change not');
  expect(await rootVar('program', '--accent')).toBe('#ff7a00');
  await page.getByTestId('verb-update').click();
  await expect.poll(() => rootVar('program', '--accent')).toBe('#22cc66');
  await expect(program).toHaveAttribute('data-plays', '1');
  // Type as designed, then Reset: Update takes every variable off PROGRAM.
  await page.getByTestId('adjust-type-designed').click();
  await expect.poll(() => rootVar('preview', '--font-heading')).toBe('');
  await page.getByTestId('adjust-reset').click();
  await expect(summary).toHaveText(/as designed/);
  await page.getByTestId('verb-update').click();
  await expect.poll(() => rootVar('program', '--accent')).toBe('');
  await expect(program).toHaveAttribute('data-plays', '1');
});

/**
 * AC-6 AND AC-7, THE PRODUCTION LOOK AS THE OPERATOR USES IT (playout adjustments, phase 3): a
 * captured look styles nothing until it is turned on in Setup ▾ Look; then PREVIEW takes it at once
 * where a graphic paints it, an imported SVG keeps its "as designed" line, a cue set "As designed"
 * is an exception "Clear exceptions" clears, and only "Send to on-air graphics" (or a Take or an
 * Update) reaches PROGRAM, with no replay and never a half-typed name. A duplicate turns another
 * brand on and the original keeps its own. The fold, the reach and the bulk send's capture and
 * recheck are scripts/production-look.test.mjs and scripts/graphic-verbs.test.mjs.
 */
// A production made from library graphics captures no look, and nobody may have saved a brand:
// the panel then starts from a look captured off its first graphic, so the feature still works.
test('Setup ▾ Look works on a production with no captured look and no saved brand', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootstrapGraphic(page, 'Hairline');
  const showId = await openProductionWithCurrent(page, 'No Look');
  await page.evaluate(async (id) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    shows.setShowLook(id, undefined);
    await new Promise((r) => setTimeout(r));
  }, showId);
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-look').click();
  await expect(page.getByTestId('look-typeface')).toBeEnabled();
  await expect(page.getByTestId('look-on')).toBeEnabled();
  await page.getByTestId('look-typeface').selectOption({ label: 'Oswald' });
  await page.getByTestId('look-on').click();
  await expect(page.getByTestId('look-on')).toHaveAttribute('aria-pressed', 'true');
  const look = await page.evaluate(async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)?.look?.fontId, showId);
  expect(look).toBe('oswald');
});

// The Type row reads the look's imported face while it is the face in effect, though it never
// offers that face to pick (control/productionLook.ts `pickableFaces`).
test('the Type row reads a look\'s imported face in effect, and offers no other copy of it', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootstrapGraphic(page, 'Hairline');
  const showId = await openProductionWithCurrent(page, 'Look Face');
  await page.evaluate(async (id) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    shows.setShowLookApplied(id, true, {
      styleTag: 'clean',
      palette: { id: 'custom', name: 'Custom', styleTags: [], accent: '#ff7a00', text: '#ffffff', textDim: '#cccccc', panel: '#101820' },
      fontId: null,
      customFont: { family: 'Brand Sans', format: 'woff2', asset: { path: 'fonts/brand-sans.woff2', data: 'data:font/woff2;base64,AAAA' } },
    } as never);
    await new Promise((r) => setTimeout(r));
  }, showId);
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.locator('.pd-cue').first().click();
  await page.getByTestId('cue-adjust-toggle').click();
  const select = page.getByTestId('adjust-typeface');
  await expect(select).toHaveValue(/^i:Brand Sans\|fonts\/look\//);
  await expect(select.locator('option:checked')).toHaveText('Brand Sans');
  await expect(select.locator('option', { hasText: 'Brand Sans' })).toHaveCount(1);
  // Another face picked: the look's own is no longer offered.
  await select.selectOption({ label: 'Archivo' });
  await expect(select).toHaveValue('b:archivo');
  await expect(select.locator('option', { hasText: 'Brand Sans' })).toHaveCount(0);
});

// #1777: Publish carries only the current look's face file, so a graphic still airing a replaced
// imported face would draw a fallback after an output reload. The Look panel says so while it is
// on air, and only then.
test('the Look panel warns while a replaced imported face is on air, and not once it is sent', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootstrapGraphic(page, 'Hairline');
  const showId = await openProductionWithCurrent(page, 'Look Swap');
  const brand = (family: string, file: string) => ({
    styleTag: 'clean',
    palette: { id: 'custom', name: 'Custom', styleTags: [], accent: '#ff7a00', text: '#ffffff', textDim: '#cccccc', panel: '#101820' },
    fontId: null,
    customFont: { family, format: 'woff2', asset: { path: `fonts/${file}`, data: `data:font/woff2;base64,${file.length}AAA` } },
  });
  await page.evaluate(async ([id, look]) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    shows.setShowLookApplied(id, true, look as never);
    await new Promise((r) => setTimeout(r));
  }, [showId, brand('Old Sans', 'old-sans.woff2')] as const);
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.locator('.pd-cue').first().click();
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('program-stage')).toHaveAttribute('data-plays', '1');
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-look').click();
  const warning = page.getByTestId('look-replaced-on-air');
  // On air in the look's own face: Publish carries it.
  await expect(page.getByTestId('look-on-air')).toHaveText('(1 on air)');
  await expect(warning).toHaveCount(0);

  // The look's face replaced while the graphic still airs the old one.
  await page.evaluate(async ([id, look]) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    shows.editShowLook(id, look as never, null);
    await new Promise((r) => setTimeout(r));
  }, [showId, brand('New Sans', 'new-sans.woff2')] as const);
  await expect(warning).toHaveText('Old Sans is still on air. Send to on-air graphics before you Publish, or a reloaded output shows a fallback font.');

  // Sent: the graphic airs the new face, nothing is left to warn about.
  await page.getByTestId('look-send').click();
  await expect(page.getByTestId('look-sent')).toHaveText('Look sent to the graphic on air.');
  await expect(warning).toHaveCount(0);
});

test('Setup ▾ Look turns a production look on and off, counts its reach, keeps exceptions, and sends it to air without what is typed', async ({ page }) => {
  test.setTimeout(110_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootstrapGraphic(page, 'Hairline');
  const showId = await openProductionWithCurrent(page, 'Look Night');
  await addCatalogGraphic(page, showId, 'Imported SVG design');
  const look = { styleTag: 'clean', palette: { id: 'custom', name: 'Custom', styleTags: [], accent: '#ff7a00', text: '#ffffff', textDim: '#cccccc', panel: '#101820' }, fontId: 'archivo', customFont: null };
  await page.evaluate(async ([id, captured]) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const g = shows.loadShows().find((s) => s.id === id)!.graphics[0];
    shows.addShowCue(id, g.id, { label: 'Second guest', values: { f0: 'Ben', f1: 'Guest' } });
    // An old production's captured look, never turned on.
    shows.setShowLook(id, captured as never);
    const { addLook } = await __noacgImport('/src/model/packets.ts');
    addLook('Autumn Quiz', { ...(captured as object), palette: { ...(captured as { palette: object }).palette, accent: '#00a3ff' }, fontId: 'oswald' } as never);
    await new Promise((r) => setTimeout(r));
  }, [showId, look] as const);
  // The seed's writes land a moment after they are accepted: a reload before then loses the last
  // one (#1778: the saved brand, so `look-brand` never offered it).
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  // PROGRAM holds a frame per pool graphic; the strap's is the first, in pool order.
  const strapFrame = () => page.frameLocator('[data-testid="program-stage"] iframe').first();
  const rootVar = (where: 'preview' | 'program', name: string) =>
    (where === 'preview' ? page.frameLocator('[data-testid="production-preview"] iframe[title="Cue preview"]') : strapFrame())
      .locator('html')
      .evaluate((el, n) => el.style.getPropertyValue(n), name)
      .catch(() => null);
  const program = page.getByTestId('program-stage');
  const strap = page.locator('.pd-cue', { hasNotText: 'Second guest' }).filter({ hasText: 'Hairline' }).first();

  // Captured, not on: the graphics change nothing.
  await strap.click();
  await page.getByTestId('verb-take').click();
  await expect(program).toHaveAttribute('data-plays', '1');
  expect(await rootVar('preview', '--accent')).toBe('');

  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-look').click();
  const panel = page.getByTestId('production-look');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('look-off')).toHaveAttribute('aria-pressed', 'true');
  // Per property over the pool of two: the strap takes both, the imported artwork neither.
  await expect(page.getByTestId('look-reach')).toHaveText(/Type reaches 1 of 2 · Accent reaches 1 of 2 · Imported SVG design: as designed/);
  await expect(page.getByTestId('look-on-air')).toHaveText('(1 on air)');

  // On: PREVIEW takes it at once; PROGRAM does not until it is sent.
  await page.getByTestId('look-on').click();
  await expect.poll(() => rootVar('preview', '--accent')).toBe('#ff7a00');
  await expect.poll(() => rootVar('preview', '--font-heading')).toContain('Archivo');
  expect(await rootVar('program', '--accent')).toBe('');
  await expect(page.locator('.pd-editor-fate')).toContainText('1 change not');

  // A half-typed name on the cue on air never airs with the look.
  await page.getByTestId('cue-field-f0').fill('Half typ');
  await page.getByTestId('look-send').click();
  await expect(page.getByTestId('look-sent')).toHaveText('Look sent to the graphic on air.');
  await expect.poll(() => rootVar('program', '--accent')).toBe('#ff7a00');
  await expect.poll(() => rootVar('program', '--font-heading')).toContain('Archivo');
  await expect(program).toHaveAttribute('data-plays', '1');
  await expect(strapFrame().locator('body')).not.toContainText('Half typ');

  // The imported artwork says so in one line.
  await page.locator('.pd-cue', { hasText: 'Imported SVG design' }).first().click();
  await page.getByTestId('cue-adjust-toggle').click();
  await expect(page.getByTestId('adjust-style-none')).toHaveText('Type and colour: as designed (imported artwork)');

  // One cue set "As designed": an exception, kept out of the look; "Clear exceptions" clears it.
  await page.locator('.pd-cue', { hasText: 'Second guest' }).first().click();
  await page.getByTestId('adjust-only-this-cue-style').click();
  await page.getByTestId('adjust-colour-designed').click();
  await expect.poll(() => rootVar('preview', '--accent')).toBe('');
  await expect(page.getByTestId('look-exceptions')).toContainText('Exceptions (1): Hairline · Second guest');
  await page.getByTestId('look-clear-exceptions').click();
  await expect(page.getByTestId('look-exceptions')).toHaveCount(0);
  await expect.poll(() => rootVar('preview', '--accent')).toBe('#ff7a00');

  // Off restores PREVIEW at once; air keeps the look until it is sent again.
  await page.getByTestId('look-off').click();
  await expect.poll(() => rootVar('preview', '--accent')).toBe('');
  expect(await rootVar('program', '--accent')).toBe('#ff7a00');
  await page.getByTestId('look-send').click();
  await expect.poll(() => rootVar('program', '--accent')).toBe('');
  await expect(program).toHaveAttribute('data-plays', '1');
  await settleDurableWrites(page);

  // AC-7: duplicate, turn another brand on in the copy; the original keeps its own.
  const copyId = await page.evaluate(async (id) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { routeHash } = await __noacgImport('/src/app/router.ts');
    const copy = shows.duplicateShowChecked(id).show!;
    location.hash = routeHash({ view: 'production', id: copy.id });
    await new Promise((r) => setTimeout(r));
    return copy.id;
  }, showId);
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-look').click();
  await page.getByTestId('look-brand').selectOption({ label: 'Autumn Quiz' });
  await page.getByTestId('look-on').click();
  for (const label of ['Hairline', 'Second guest']) {
    await page.locator('.pd-cue', { hasText: label }).first().click();
    await expect.poll(() => rootVar('preview', '--accent')).toBe('#00a3ff');
  }
  await settleDurableWrites(page);
  expect(await page.evaluate(async ([a, b]) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { audienceBrandFor } = await __noacgImport('/src/audience/audienceBrand.ts');
    const of = (id: string) => loadShows().find((s) => s.id === id)!;
    return [of(a).lookApplied ?? null, audienceBrandFor(of(a).look)?.accent, of(b).lookApplied ?? null, audienceBrandFor(of(b).look)?.accent];
  }, [showId, copyId] as const)).toEqual([null, '#ff7a00', true, '#00a3ff']);
});

// One brand for a whole production (#4758): its logo reaches every place a design keeps for one, an
// edited brand is taken with one press, and PROGRAM moves only when it is sent.
test('Setup ▾ Look puts the brand logo on the graphics, takes the newest version of the brand, and PROGRAM waits for Send', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootstrapGraphic(page, 'Glass Mark');
  const showId = await openProductionWithCurrent(page, 'Logo Night');
  const gif = (colour: string) => `data:image/gif;base64,R0lGODlhAQABAIAAA${colour}AP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7`;
  const [first, second] = [gif('P8A'), gif('AD/')];
  const brand = (data: string) => ({ styleTag: 'clean', palette: { id: 'custom', name: 'Custom', styleTags: [], accent: '#00a3ff', text: '#ffffff', textDim: '#cccccc', panel: '#101820' }, fontId: 'oswald', customFont: null, logo: { path: 'images/mark.gif', data } });
  await page.evaluate(async (b) => {
    const { addLook } = await __noacgImport('/src/model/packets.ts');
    addLook('Autumn Quiz', b as never);
    await new Promise((r) => setTimeout(r));
  }, brand(first));
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.locator('.pd-cue').first().click();
  await page.getByTestId('verb-take').click();
  const program = page.getByTestId('program-stage');
  await expect(program).toHaveAttribute('data-plays', '1');
  const inPreview = page.frameLocator('[data-testid="production-preview"] iframe[title="Cue preview"]').locator('img[class*="-logo"]').first();
  const onAir = page.frameLocator('[data-testid="program-stage"] iframe').first().locator('img[class*="-logo"]').first();
  await expect(onAir).toBeHidden();

  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-look').click();
  await page.getByTestId('look-brand').selectOption({ label: 'Autumn Quiz' });
  await page.getByTestId('look-on').click();
  await expect(page.getByTestId('look-logo')).toBeChecked();
  await expect(page.getByTestId('look-reach')).toContainText('Logo reaches 1 of 1');
  await expect(inPreview).toHaveAttribute('src', first);
  await expect(onAir).toBeHidden();
  await page.getByTestId('look-send').click();
  await expect(onAir).toHaveAttribute('src', first);
  await expect(onAir).toBeVisible();
  await expect(program).toHaveAttribute('data-plays', '1');

  // The saved brand gets a new logo: nothing moves until its newest version is taken, and then sent.
  await expect(page.getByTestId('look-newest-brand')).toHaveCount(0);
  await page.evaluate(async (b) => {
    const { loadLooks, upsertLook } = await __noacgImport('/src/model/packets.ts');
    const saved = loadLooks().find((l) => l.name === 'Autumn Quiz')!;
    upsertLook({ ...saved, brand: b as never, updatedAt: new Date().toISOString() } as never);
    await new Promise((r) => setTimeout(r));
  }, brand(second));
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.locator('.pd-cue').first().click();
  await page.getByTestId('verb-take').click();
  await expect(onAir).toHaveAttribute('src', first);
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-look').click();
  await page.getByTestId('look-newest-brand').click();
  await expect(inPreview).toHaveAttribute('src', second);
  await expect(page.getByTestId('look-newest-brand')).toHaveCount(0);
  await expect(onAir).toHaveAttribute('src', first);
  await expect(page.getByTestId('look-replaced-logo')).toBeVisible();
  await page.getByTestId('look-send').click();
  await expect(onAir).toHaveAttribute('src', second);
  await expect(page.getByTestId('look-replaced-logo')).toHaveCount(0);

  // The logo alone off: the colours stay, and air keeps the logo until it is sent.
  await page.getByTestId('look-logo').uncheck();
  await expect(inPreview).toBeHidden();
  await expect(onAir).toBeVisible();
  await page.getByTestId('look-send').click();
  await expect(onAir).toBeHidden();
  await settleDurableWrites(page);
  // The graphic itself was never rewritten.
  expect(await page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.id === id)!;
    return [show.lookLogo, show.graphics[0].template.assets.filter((a) => a.path.includes('mark.gif')).length];
  }, showId)).toEqual([false, 0]);
});

/**
 * AC-3 AS THE OPERATOR READS IT: the readability line under Size, from the board's own measured
 * smallest text, on the two catalog boards the receipt measured (qz01 Arena Quiz, qz05 Arena Split).
 */
test('Adjust reads a quiz board\'s smallest text and warns when a smaller size would break the floor', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootstrapGraphic(page, 'Arena Quiz');
  const showId = await openProductionWithCurrent(page, 'Quiz Adjust');
  await addCatalogGraphic(page, showId, 'Arena Split');
  const floor = page.getByTestId('adjust-floor');
  const px = async () => Number(/smallest text ([\d.]+) px/.exec((await floor.textContent()) ?? '')?.[1]);

  await page.locator('.pd-cue', { hasText: 'Arena Quiz' }).first().click();
  await page.getByTestId('cue-adjust-toggle').click();
  await expect(floor).toHaveAttribute('data-tone', 'ok');
  expect(Math.abs((await px()) - 22)).toBeLessThanOrEqual(1);
  // The receipt's fit for a 240 px band, 84 %: under the 20 px floor, amber, no remedy yet.
  await page.getByTestId('adjust-size').fill('84');
  await page.getByTestId('adjust-size').press('Enter');
  await expect(floor).toHaveAttribute('data-tone', 'amber');
  await expect(floor).not.toContainText('lower-third');
  // Half size: red, and the remedy is named.
  await page.getByTestId('adjust-size').fill('47');
  await page.getByTestId('adjust-size').press('Enter');
  await expect(floor).toHaveAttribute('data-tone', 'red');
  await expect(floor).toContainText('use a lower-third graphic');

  await page.locator('.pd-cue', { hasText: 'Arena Split' }).first().click();
  await expect(floor).toHaveAttribute('data-tone', 'ok');
  expect(Math.abs((await px()) - 26)).toBeLessThanOrEqual(1);
});

// A GRAPHIC WHOSE SCRIPT NEVER ENDS (#5444). Its preview frames share this page's thread, so each
// stops its loop itself (preview/guardLoops.ts; the arithmetic is scripts/guard-loops.test.mjs).
test('a graphic whose script never ends leaves Home and the production page working, and says why', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/app#/home');
  await awaitDurableReady(page);
  const id = await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { createShowNamed, addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
    const show = createShowNamed('Evening News');
    const add = (name: string, js: string) => {
      const made = variantsFor('lower-third')[0].create({});
      const { doc } = createGraphic({ ...made, js: made.js + js }, { name });
      addGraphicToShow(show.id, doc!.template, { graphicId: doc!.id });
    };
    add('Endless Strap', '\n(function () { while (true) { document.body.offsetWidth; } })();\n');
    add('Endless Play', '\nvar playOnce = play; window.play = function () { playOnce(); for (;;) document.body.offsetWidth; };\n');
    add('Good Strap', '');
    return show.id;
  });
  await settleDurableWrites(page);

  await page.goto('/app#/home/graphics');
  await page.reload();
  await expect(page.getByTestId('graphic-thumb')).toHaveCount(3);
  // A small picture is drawn settled, never played, so the one that loops when it plays is drawn there.
  await expect(page.getByTestId('thumb-stopped')).toHaveCount(1, { timeout: 30_000 });

  await page.goto(`/app#/production/${id}`);
  const preview = page.getByTestId('production-preview');
  const program = page.getByTestId('program-frame');
  const cue = (name: string) => page.getByTestId('cue-list').getByText(name).first();
  await cue('Endless Strap').click();
  await expect(preview.getByTestId('preview-stopped')).toHaveText(/^Script stopped\. Outputs may stop on it\./, { timeout: 30_000 });
  await expect(program.getByTestId('preview-stopped')).toContainText('Endless Strap');

  // Nothing is held back: the cue is taken, updated and cleared as any other.
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('program-monitor').locator('.pd-what')).toContainText('Endless Strap');
  await page.getByTestId('verb-update').click();
  await page.getByTestId('verb-out').click();
  await expect(page.getByTestId('program-monitor').locator('.pd-what')).not.toContainText('Endless Strap');

  // Try again draws it once more, and it is stopped once more.
  const loads = await preview.locator('iframe').first().elementHandle();
  await preview.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => loads!.evaluate((frame) => frame.isConnected)).toBe(false);
  await expect(preview.getByTestId('preview-stopped')).toBeVisible({ timeout: 30_000 });

  // One that loops when it plays is stopped where it plays.
  await cue('Endless Play').click();
  await page.getByTestId('verb-take').click();
  await expect(program.getByTestId('preview-stopped')).toContainText('Endless Strap, Endless Play', { timeout: 30_000 });

  // Stopped by playing, it is still measured, which never plays it: its place on air and in an export
  // comes from that. What a stopped frame drew is no measurement.
  const boxes = await page.evaluate(async () => {
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    const { measureCueBehind } = await __noacgImport('/src/components/home/measureCue.ts');
    const measured = (name: string) => measureCueBehind(loadGraphics().find((g) => g.name === name)!.template, {});
    return { strap: await measured('Endless Strap'), play: await measured('Endless Play') };
  });
  expect(boxes.strap).toBeNull();
  expect(boxes.play).not.toBeNull();

  // The good one on PREVIEW has no note, and PROGRAM names only what it stopped itself.
  await cue('Good Strap').click();
  await expect(preview.getByTestId('preview-stopped')).toHaveCount(0);
  await expect(program.getByTestId('preview-stopped')).not.toContainText('Good Strap');
});

test('published, a graphic stopped on PROGRAM here no longer says where the outputs stand', async ({ page }) => {
  await publishedPage(page, () => null, 'qz01');
  const chip = page.getByTestId('machine-state-chip');
  await page.getByTestId('verb-take').click();
  const program = page.getByTestId('program-stage').locator('iframe');
  const frame = (await (await program.elementHandle())!.contentFrame())!;
  await expect(chip).toHaveText('Off');
  await frame.evaluate(() => (window as unknown as { play: () => void }).play());
  await expect(chip, 'PROGRAM is heard until then').toHaveText('Question');
  const stopped = await frame.evaluate(() => {
    const check = (window as unknown as { __noacgLoop: () => void }).__noacgLoop;
    try { for (;;) check(); } catch (e) { return String(e); }
  });
  expect(stopped).toContain('ran too long');
  await expect(page.getByTestId('program-frame').getByTestId('preview-stopped')).toBeVisible();
  // The press that the first test here sees on the chip within a poll.
  await frame.evaluate(() => (window as unknown as { noacgDispatch: (e: string, p: unknown) => void }).noacgDispatch('select', { f6: 'B' }));
  await page.clock.runFor(3000);
  await expect(chip).toHaveText('Question');
});
