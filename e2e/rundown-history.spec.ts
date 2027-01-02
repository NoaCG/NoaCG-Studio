// covers: src/components/home/RundownColors.tsx
// covers: src/components/home/{ProductionPage,useRundownHistory,CueRundown}.ts*, src/components/playoutKeys.ts, src/control/keyOwner.ts
// covers: src/components/home/CueEditor.tsx
// covers: src/model/{rundownHistory,cuePress,shows,durableStore}.ts, src/backend/teamProductions.ts
// covers: src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/components/home/useRundownAuthoring.ts
// covers: src/components/fields/{handOrder,useListRows}.ts, src/model/handOrdered.ts
// covers: src/control/cueDraft.ts, src/model/dataChanges.ts
// covers: src/control/{bridgeWatch,serverVerbs,graphicVerbs}.ts
import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { standInBackendConfig } from './_backend';
import { settleDurableWrites } from './_durable';
import { dropSvg, intoProduction, SCORE_SVG } from './_svg-import';
import { parkFocusOffControls, holdKeyRepeats } from './_keys';
import { fillList, listRows } from './_list';
import { fakeBridge, seedSettings } from './_fakeBridge';
import { makeFile, typeInFile } from './_cueBook';
import { setCasparSwitch } from './_publish';
import type { Show } from '../src/model/shows';

const pageFaults = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const faults: string[] = []; pageFaults.set(page, faults);
  page.on('pageerror', error => faults.push(error.message));
});
test.afterEach(async ({ page }) => { expect(pageFaults.get(page)).toEqual([]); });

async function teamBackend(page: Page, server = false, make: (page: Page) => Promise<{ show: string; cues: string[] }> = page => seed(page, server)) {
  const owner = '00000000-0000-4000-8000-000000000001', team = '00000000-0000-4000-8000-000000000010';
  const user = { id: owner, aud: 'authenticated', role: 'authenticated', email: 'history@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const token = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: owner, exp: expires, role: 'authenticated' })).toString('base64url')}.test`;
  /** Gives another tab of the browser the same server. */
  const join = async (page: Page) => {
  await standInBackendConfig(page, 'https://cloudmock.invalid');
  await page.addInitScript(({ owner, user, token, expires }) => {
    if (window.top !== window) return;
    localStorage.setItem('spx-gfx-account', owner);
    localStorage.setItem('sb-cloudmock-auth-token', JSON.stringify({ access_token: token, refresh_token: 'test-refresh', expires_in: 3600, expires_at: expires, token_type: 'bearer', user }));
  }, { owner, user, token, expires });
  await page.route('https://cloudmock.invalid/**', answer);
  };
  let revision = 0;
  const state = { doc: null as Show | null, token: '2026-10-06T00:00:00.000Z', fail: false, calls: 0, hold: null as Promise<void> | null,
    /** Who saved last, and whether a save that lands is left without its answer. */
    by: owner, silent: false,
    /** Every document a save landed, in order. */
    landed: [] as Show[] };
  const advance = () => { state.token = new Date(Date.parse('2026-10-06T00:00:00Z') + ++revision).toISOString(); };
  const answer = async (route: Route) => {
    const request = route.request(), url = new URL(request.url());
    const respond = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname === '/auth/v1/user') return respond(user);
    if (url.pathname === '/rest/v1/teams') return respond([{ id: team, name: 'History team', join_code: 'testcode', owner_id: owner, created_at: state.token }]);
    if (url.pathname === '/rest/v1/team_members') return respond([{ team_id: team, user_id: owner, display_name: 'Operator', role: 'owner', joined_at: state.token }]);
    // A database without team designs (live-publishing G5): its team reads go as before.
    if (url.pathname === '/rest/v1/rpc/team_designs_state' || url.pathname === '/rest/v1/rpc/team_overview') return respond({ code: 'PGRST202', message: 'Could not find the function' }, 404);
    if (url.pathname === '/rest/v1/team_productions') return respond(state.doc ? [{ id: state.doc.id, team_id: team, updated_at: state.token, updated_by: state.by, doc: state.doc }] : []);
    // The page saves with 0124's v2 function (#2615); this mock answers it as the old one, refusals with
    // their document, which the page still takes as it is.
    url.pathname = url.pathname.replace(/\/rpc\/team_production_save_v2$/, '/rpc/team_production_save');
    if (url.pathname === '/rest/v1/rpc/team_production_save') {
      state.calls++;
      await state.hold;
      if (state.fail) return respond({ message: 'Injected team save failure', code: 'XX000' }, 503);
      const body = request.postDataJSON();
      if (body.p_expected !== state.token) return respond({ saved: false, updated_at: state.token, updated_by: state.by, doc: state.doc });
      state.doc = structuredClone(body.p_doc); state.by = owner; advance(); state.landed.push(state.doc!);
      if (state.silent) return;
      return respond({ saved: true, updated_at: state.token, updated_by: owner, doc: state.doc });
    }
    if (url.pathname === '/rest/v1/documents' && request.method() === 'POST') return respond({ body: request.postDataJSON().body });
    return respond([]);
  };
  await join(page);
  const ids = await make(page);
  state.doc = await page.evaluate(async id => (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!, ids.show);
  await page.evaluate(async owner => { const m = await __noacgImport('/src/backend/teamProductions.ts'); m.startTeamSync(owner); await m.refreshTeams(); }, owner);
  await expect.poll(() => page.evaluate(async id => (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)?.teamId, ids.show)).toBe(team);
  return { ids, state, advance, join };
}

async function seed(page: Page, server = false, byRecord = false) {
  await page.goto('/app#/home'); await expect(page.getByTestId('home-page')).toBeVisible();
  const ids = await page.evaluate(async server => {
    const m = await __noacgImport('/src/model/shows.ts'), { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const show = m.createShowNamedChecked('History').show, other = m.createShowNamedChecked('Other').show;
    m.addGraphicToShow(show.id, { ...variantsFor('lower-third')[0].create({}), name: 'Guests' });
    const first = m.loadShows().find(s => s.id === show.id)!.cues![0];
    m.updateShowCue(show.id, first.id, { label: 'Alpha' }); m.addShowCue(show.id, first.sourceId, { label: 'Beta' });
    if (server) m.addPlayoutItem(show.id, { adapter: 'casparcg', kind: 'media', name: 'GAMMA', mediaKind: 'movie', channel: 2, layer: 10, frames: 250, fps: 25 });
    else m.addGraphicToShow(show.id, { ...variantsFor('lower-third')[0].create({}), name: 'Gamma' });
    const saved = m.loadShows().find(s => s.id === show.id)!;
    const cueIds = saved.cues!.map(c => c.id);
    m.addFolderFromSelection(show.id, cueIds.slice(0, 2), 'Guests');
    if (!server) m.addFolderFromSelection(show.id, [cueIds[2]], 'Closing');
    return { show: show.id, other: other.id, cues: cueIds };
  }, server);
  await settleDurableWrites(page);
  // On Home: an open production holds the move up.
  if (byRecord) expect(await page.evaluate(async () => (await __noacgImport('/src/model/durableStore.ts')).moveLibrary('records'))).toBe('done');
  await page.goto(`/app#/production/${ids.show}`);
  await expect(page.getByTestId('production-page')).toBeVisible(); return ids;
}
const row = (page: Page, name: string) => page.getByTestId('cue-list').locator('.pd-cue').filter({ has: page.locator('.pd-cue-label strong', { hasText: new RegExp(`^${name}$`) }) });
// A server action reaching the fake Bridge is not the page knowing its answer. A press that depends
// on what is on air (Out, Delete, undo, redo) waits for the row to show it, as an operator would.
const ON_AIR = /on-air|up-here/;
const shownOn = (page: Page, name: string) => expect(row(page, name)).toHaveClass(ON_AIR);
const shownOff = (page: Page, name: string) => expect(row(page, name)).not.toHaveClass(ON_AIR);
async function select(page: Page, name: string) { await row(page, name).getByTestId('select-cue').click(); }
async function snapshot(page: Page, id: string) {
  await settleDurableWrites(page);
  return page.evaluate(async id => {
    const m = await __noacgImport('/src/model/shows.ts'), h = await __noacgImport('/src/model/rundownHistory.ts');
    return h.sliceKey(h.rundownSlice(m.loadShows().find(s => s.id === id)!));
  }, id);
}
async function expectSlice(page: Page, id: string, expected: string) { await expect.poll(() => snapshot(page, id)).toBe(expected); }
async function key(page: Page, key: string) {
  await parkFocusOffControls(page);
  // Application inverse is available after local acknowledgement. This does not drain
  // the team pump, so held/failed cloud saves still exercise unavailable history.
  if (/^(Control|Meta)\+(Shift\+)?[zy]$/.test(key)) await settleDurableWrites(page);
  await page.keyboard.press(key);
}
async function duplicate(page: Page, name = 'Alpha') {
  await row(page, name).getByTestId('cue-menu').click(); await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(row(page, `${name} copy`)).toBeVisible(); await settleDurableWrites(page);
  // Nothing is left in flight or failed; a build with no backend has no chip at all.
  await expect(page.locator('[data-testid="sync-status"]:is([data-tone="quiet"], [data-tone="warn"])')).toHaveCount(0);
}
async function failNextPut(page: Page) {
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      if (key === 'spx-gfx-shows') { IDBObjectStore.prototype.put = original; throw new DOMException('Injected refusal', 'QuotaExceededError'); }
      return original.call(this, value, key);
    };
  });
}

test('four authoring steps undo and redo exact cue, folder and pruned source identities', async ({ page }) => {
  const ids = await seed(page), states = [await snapshot(page, ids.show)];
  const from = await row(page, 'Beta').boundingBox(), to = await row(page, 'Alpha').boundingBox();
  await page.mouse.move(from!.x + 8, from!.y + from!.height / 2); await page.mouse.down();
  await page.mouse.move(to!.x + 8, to!.y + 3, { steps: 12 }); await page.mouse.up();
  await expect.poll(() => page.getByTestId('cue-list').locator('.pd-cue .pd-cue-label strong').allTextContents()).toEqual(['Beta', 'Alpha', 'Gamma']);
  states.push(await snapshot(page, ids.show)); await duplicate(page); states.push(await snapshot(page, ids.show));
  await select(page, 'Gamma'); await key(page, 'Delete'); await expect(row(page, 'Gamma')).toHaveCount(0);
  states.push(await snapshot(page, ids.show)); await select(page, 'Alpha'); await page.getByTestId('cue-label').fill('Renamed');
  await parkFocusOffControls(page); await expect(row(page, 'Renamed')).toBeVisible(); states.push(await snapshot(page, ids.show));
  for (let i = 3; i >= 0; i--) { await key(page, 'Control+z'); await expectSlice(page, ids.show, states[i]); }
  for (let i = 1; i < states.length; i++) { await key(page, i % 2 ? 'Control+Shift+z' : 'Control+y'); await expectSlice(page, ids.show, states[i]); }
  await expect(page.getByTestId('rundown-note')).toHaveClass(/status-ok/);
  await page.screenshot({ path: test.info().outputPath('history-desktop.png'), fullPage: true });
  await page.reload(); await expect(page.getByTestId('production-page')).toBeVisible(); await expectSlice(page, ids.show, states[4]);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, states[4]);
});

test('typing across idle saves is one step, native text undo owns focus, and no timer reapplies an inverse', async ({ page }) => {
  const ids = await seed(page), initial = await snapshot(page, ids.show);
  await duplicate(page); const before = await snapshot(page, ids.show);
  await select(page, 'Alpha'); const input = page.getByTestId('cue-label');
  await input.fill('One'); await expect(row(page, 'One')).toBeVisible(); await settleDurableWrites(page);
  await input.press('End'); await input.pressSequentially(' two'); await expect(row(page, 'One two')).toBeVisible();
  await input.press('Control+z'); await expect(input).not.toHaveValue('One two');
  await expect(row(page, 'Alpha copy')).toBeVisible();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(4);
  await input.fill('Final'); await parkFocusOffControls(page); await expect(row(page, 'Final')).toBeVisible(); const after = await snapshot(page, ids.show);
  await key(page, 'Meta+z'); await expectSlice(page, ids.show, before);
  await page.waitForTimeout(650); await expectSlice(page, ids.show, before);
  await key(page, 'Meta+Shift+z'); await expectSlice(page, ids.show, after);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, before);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, initial);
  await page.reload(); await expect(row(page, 'Alpha')).toBeVisible(); await expectSlice(page, ids.show, initial);
});

test('text typed without a pause is stored while the typing goes on, the caret stays, and it is one step (#4629)', async ({ page }) => {
  const ids = await seed(page, false, true), before = await snapshot(page, ids.show);
  // What a crash would leave: the stored record itself, read past the page.
  const stored = () => page.evaluate(({ show, cue }) => new Promise<string>((resolve, reject) => {
    const open = indexedDB.open('noacg-studio');
    open.onerror = () => reject(open.error as Error);
    open.onsuccess = () => {
      const get = open.result.transaction('kv').objectStore('kv').get(`spx-gfx-shows/${show}`);
      get.onsuccess = () => { open.result.close(); resolve((JSON.parse(get.result as string).v as Show).cues!.find(c => c.id === cue)!.label); };
    };
  }), { show: ids.show, cue: ids.cues[0] });
  await select(page, 'Alpha'); const input = page.getByTestId('cue-label');
  await input.press('Home'); await input.press('ArrowRight'); await input.press('ArrowRight');
  // Eight seconds of letters, 100 ms apart: never the 300 ms pause that saves.
  let typing = true;
  const text = 'typing on and '.repeat(6).slice(0, 80);
  const typed = input.pressSequentially(text, { delay: 100 }).then(() => { typing = false; });
  await expect.poll(stored, { timeout: 7500, intervals: [100] }).toMatch(/^Altyping on/);
  expect(typing, 'stored before the typing ended').toBe(true);
  await typed;
  await expect(input).toHaveValue(`Al${text}pha`);
  await expect.poll(stored).toBe(`Al${text}pha`);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, before);
});

test('failed forward edits preserve redo and a failed inverse remains retryable', async ({ page }) => {
  const ids = await seed(page), before = await snapshot(page, ids.show);
  await duplicate(page); const after = await snapshot(page, ids.show);
  await failNextPut(page); await key(page, 'Control+z');
  await expect(page.getByTestId('rundown-note')).toContainText('storage is full'); await expectSlice(page, ids.show, after);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, before);
  await failNextPut(page); await select(page, 'Gamma'); await key(page, 'Delete');
  await expect(page.getByTestId('rundown-note')).toContainText('storage is full'); await expectSlice(page, ids.show, before);
  await key(page, 'Control+y'); await expectSlice(page, ids.show, after); await expect(row(page, 'Gamma')).toBeVisible();
});

test('metadata survives inverse; remote rundown changes, another production and paused identity clear history', async ({ page }) => {
  const ids = await seed(page), before = await snapshot(page, ids.show); await duplicate(page);
  await page.evaluate(async ids => { const m = await __noacgImport('/src/model/shows.ts'); const current = m.loadShows().find(s => s.id === ids.show)!; m.upsertShow({ ...current, name: 'Renamed production', data: { score: 9 }, outputSlug: 'keep-this-link' }); m.upsertShow({ ...m.loadShows().find(s => s.id === ids.other)!, name: 'Other renamed' }); }, ids);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, before);
  expect(await page.evaluate(async id => { const s = (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!; return [s.name, s.data, s.outputSlug]; }, ids.show)).toEqual(['Renamed production', { score: 9 }, 'keep-this-link']);
  await key(page, 'Control+y'); await expect(row(page, 'Alpha copy')).toBeVisible();
  await page.evaluate(async ids => { const m = await __noacgImport('/src/model/shows.ts'); m.updateShowCue(ids.show, ids.cues[0], { label: 'Teammate' }); }, ids);
  await expect(page.getByTestId('rundown-note')).toContainText('changed elsewhere'); const remote = await snapshot(page, ids.show);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, remote);
  await select(page, 'Teammate'); await page.getByTestId('cue-label').fill('Last character');
  await page.goto(`/app#/production/${ids.other}`); await expect(page.getByTestId('production-page')).toBeVisible(); await key(page, 'Control+z');
  await page.goto(`/app#/production/${ids.show}`); await expect(row(page, 'Last character')).toBeVisible();
});

test('a change elsewhere in the rundown never discards the cue being typed (#2572)', async ({ page }) => {
  const ids = await seed(page);
  await select(page, 'Alpha'); const input = page.getByTestId('cue-label');
  // Typed, and before its idle save another tab or a teammate renames a different cue.
  await input.fill('Typed here');
  await page.evaluate(async ids => { const m = await __noacgImport('/src/model/shows.ts'); m.updateShowCue(ids.show, ids.cues[1], { label: 'Renamed elsewhere' }); }, ids);
  await expect(row(page, 'Renamed elsewhere')).toBeVisible();
  await expect(page.getByTestId('rundown-note')).toContainText('changed elsewhere');
  await expect(input).toHaveValue('Typed here');
  await expect(row(page, 'Typed here')).toBeVisible();
  await settleDurableWrites(page);
  await expect(page.getByTestId('rundown-note')).toContainText('changed elsewhere');
  // Typed again after its idle save landed, and the other cue changes while the save is still queued.
  await input.fill('Typed again');
  await page.waitForTimeout(320);
  await page.evaluate(async ids => { const m = await __noacgImport('/src/model/shows.ts'); m.updateShowCue(ids.show, ids.cues[1], { label: 'Renamed twice' }); }, ids);
  await expect(row(page, 'Renamed twice')).toBeVisible();
  await expect(input).toHaveValue('Typed again');
  const labels = async () => { await settleDurableWrites(page); return page.evaluate(async id => (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!.cues!.map(c => c.label), ids.show); };
  await expect.poll(labels).toEqual(['Typed again', 'Renamed twice', 'Gamma']);
  await expect(page.getByTestId('cue-unsent')).toBeEmpty();
  // D7: Undo takes back the typing only; the change made elsewhere stays.
  await key(page, 'Control+z');
  await expect.poll(labels).toEqual(['Typed here', 'Renamed twice', 'Gamma']);
});

test('a teammate\'s save to another cue, adopted while a cue is typed, keeps both (#2572, D1, D5)', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page);
  await select(page, 'Alpha');
  await page.getByTestId('cue-label').fill('Team typed');
  // Before its idle save: a teammate's save renaming a different cue lands and this page adopts it,
  // as the team read does (model/teamShows.ts applyServerTeamShows).
  state.doc = { ...state.doc!, cues: state.doc!.cues!.map(c => (c.id === ids.cues[1] ? { ...c, label: 'Teammate rename' } : c)) };
  advance();
  await page.evaluate(async ({ id, doc }) => {
    const teamShows = await __noacgImport('/src/model/teamShows.ts');
    const held = teamShows.loadTeamShows().find(s => s.id === id)!;
    teamShows.applyServerTeamShows([{ ...held, cues: doc.cues }], new Set());
  }, { id: ids.show, doc: state.doc });
  await expect(row(page, 'Teammate rename')).toBeVisible();
  await expect(page.getByTestId('cue-label')).toHaveValue('Team typed');
  await expect.poll(() => state.doc?.cues?.map(c => c.label)).toEqual(['Team typed', 'Teammate rename', 'Gamma']);
  await expect(page.getByTestId('cue-unsent')).toBeEmpty();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('after a change elsewhere kept the typing, a change to the typed cue itself still wins (#2572, D1 then D3)', async ({ page }) => {
  const ids = await seed(page);
  await select(page, 'Alpha'); const input = page.getByTestId('cue-label');
  await input.fill('Typed here');
  // Before the idle save: first a different cue, then the typed cue itself, renamed elsewhere.
  await page.evaluate(async ids => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.updateShowCue(ids.show, ids.cues[1], { label: 'Renamed elsewhere' });
    await new Promise(resolve => setTimeout(resolve, 50));
    m.updateShowCue(ids.show, ids.cues[0], { label: 'Theirs' });
  }, ids);
  await expect(row(page, 'Theirs')).toBeVisible();
  await expect(input).toHaveValue('Theirs');
  await page.waitForTimeout(700);
  await settleDurableWrites(page);
  expect(await page.evaluate(async id => (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!.cues!.map(c => c.label), ids.show)).toEqual(['Theirs', 'Renamed elsewhere', 'Gamma']);
});

test('deleting the cue just typed in stays one undoable step, with no note of a change elsewhere (#2572, D6)', async ({ page }) => {
  const ids = await seed(page);
  await select(page, 'Gamma'); await page.getByTestId('cue-label').fill('Typed then deleted');
  await parkFocusOffControls(page); await expect(row(page, 'Typed then deleted')).toBeVisible();
  await settleDurableWrites(page);
  const typed = await snapshot(page, ids.show);
  await select(page, 'Typed then deleted'); await key(page, 'Delete');
  await expect(row(page, 'Typed then deleted')).toHaveCount(0);
  await settleDurableWrites(page);
  await expect(page.getByTestId('rundown-note').filter({ hasText: 'changed elsewhere' })).toHaveCount(0);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, typed);
});

test('a typed save that storage refuses keeps the typed text and says why (#2572, D6)', async ({ page }) => {
  await seed(page);
  await select(page, 'Alpha'); const input = page.getByTestId('cue-label');
  await failNextPut(page);
  await input.fill('Typed while full');
  await expect(page.getByTestId('rundown-note')).toContainText('storage is full');
  await page.waitForTimeout(500);
  await expect(input).toHaveValue('Typed while full');
  await expect(page.getByTestId('rundown-note')).not.toContainText('changed elsewhere');
  // Storage has room again: typing on saves, and the refused write is not taken for a change elsewhere.
  await input.fill('Typed while full, then saved');
  await parkFocusOffControls(page);
  await expect(row(page, 'Typed while full, then saved')).toBeVisible();
  await expect(input).toHaveValue('Typed while full, then saved');
  await expect(page.getByTestId('rundown-note').filter({ hasText: 'changed elsewhere' })).toHaveCount(0);
});

test('typing queued behind a held team save survives a teammate\'s change to another cue (#2572, D5)', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page);
  await select(page, 'Alpha'); const input = page.getByTestId('cue-label');
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  const calls = state.calls;
  try {
    await input.fill('One');
    await expect.poll(() => state.calls, { message: 'the first save is out' }).toBeGreaterThan(calls);
    // Typing goes on: its save waits in the page's queue behind the held one.
    await input.fill('One two');
    await page.waitForTimeout(400);
    // A teammate's save renaming a different cue lands meanwhile.
    state.doc = { ...state.doc!, cues: state.doc!.cues!.map(c => (c.id === ids.cues[1] ? { ...c, label: 'Teammate rename' } : c)) };
    advance();
  } finally { release(); }
  await expect.poll(() => state.doc?.cues?.map(c => c.label), { timeout: 15_000 }).toEqual(['One two', 'Teammate rename', 'Gamma']);
  await expect(input).toHaveValue('One two');
  await expect(page.getByTestId('cue-unsent')).toBeEmpty();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a held team draft keeps its text when a teammate changes that cue’s accent (#2572, D1, D5)', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page);
  await select(page, 'Alpha');
  const input = page.getByTestId('cue-label');
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  const calls = state.calls;
  try {
    await input.fill('Local Alpha');
    await expect.poll(() => state.calls, { message: 'the draft save is out' }).toBeGreaterThan(calls);
    state.doc = { ...state.doc!, cues: state.doc!.cues!.map(c => (c.id === ids.cues[0] ? { ...c, accentColor: '#6600CC' } : c)) };
    advance();
  } finally { release(); }
  await expect.poll(() => state.doc?.cues?.find(c => c.id === ids.cues[0]), { timeout: 15_000 })
    .toMatchObject({ label: 'Local Alpha', accentColor: '#6600CC' });
  await expect(input).toHaveValue('Local Alpha');
  await expect(page.getByTestId('cue-unsent')).toBeEmpty();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

/** A teammate's version of the first cue, saved on the server. */
const teammateValues = (state: { doc: Show | null }, id: string, values: Record<string, string>) => {
  state.doc = { ...state.doc!, cues: state.doc!.cues!.map(c => (c.id === id ? { ...c, values: { ...c.values, ...values } } : c)) };
};
const serverValues = (state: { doc: Show | null }, id: string) => state.doc?.cues?.find(c => c.id === id)?.values;

test('a teammate changing another field of the cue being typed keeps both, at every moment of the save (#4125)', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page);
  await select(page, 'Alpha');
  const [first, second] = [page.getByTestId('cue-field-f0'), page.getByTestId('cue-field-f1')];
  // Before the idle save: the page adopts the teammate's version while the text is unsent.
  await first.fill('Typed one');
  teammateValues(state, ids.cues[0], { f1: 'Kicker one' }); advance();
  await page.evaluate(async ({ id, doc }) => {
    const teamShows = await __noacgImport('/src/model/teamShows.ts');
    teamShows.applyServerTeamShows([{ ...teamShows.loadTeamShows().find(s => s.id === id)!, cues: doc.cues }], new Set());
  }, { id: ids.show, doc: state.doc });
  await expect(second).toHaveValue('Kicker one');
  await expect(first).toHaveValue('Typed one');
  await expect.poll(() => serverValues(state, ids.cues[0]), { timeout: 15_000 }).toMatchObject({ f0: 'Typed one', f1: 'Kicker one' });

  // While the save is out, with typing that goes on: its save waits behind the held one.
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  const calls = state.calls;
  try {
    await first.fill('Typed two');
    await expect.poll(() => state.calls, { message: 'the save is out' }).toBeGreaterThan(calls);
    await first.fill('Typed two and on');
    await page.waitForTimeout(400);
    teammateValues(state, ids.cues[0], { f1: 'Kicker two' }); advance();
  } finally { release(); }
  await expect.poll(() => serverValues(state, ids.cues[0]), { timeout: 15_000 }).toMatchObject({ f0: 'Typed two and on', f1: 'Kicker two' });
  await expect(first).toHaveValue('Typed two and on');
  await expect(second).toHaveValue('Kicker two');
  await expect(page.getByTestId('cue-unsent')).toBeEmpty();
  // Nothing is left over the record: a later change by the teammate shows.
  await settleDurableWrites(page);
  await expect.poll(() => page.evaluate(async id => (await __noacgImport('/src/backend/teamProductions.ts')).getTeamState().saving[id] ?? null, ids.show)).toBeNull();
  teammateValues(state, ids.cues[0], { f0: 'Theirs' }); advance();
  await page.evaluate(async () => { await (await __noacgImport('/src/backend/teamProductions.ts')).refreshTeams(); });
  await expect(first).toHaveValue('Theirs');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('in a production of one account, a change elsewhere to another field of the cue being typed keeps both (#5476)', async ({ page, context }) => {
  const ids = await seed(page);
  await select(page, 'Alpha');
  const [first, second] = [page.getByTestId('cue-field-f0'), page.getByTestId('cue-field-f1')];
  const values = async () => (await storedCue(page, ids)).values;
  const elsewhere = (from: Page, patch: Record<string, string>) => from.evaluate(async ({ ids, patch }) => {
    (await __noacgImport('/src/model/shows.ts')).updateShowCue(ids.show, ids.cues[0], { values: patch });
  }, { ids, patch });

  // Before the idle save, and with no further typing after it.
  await first.fill('Typed one');
  await elsewhere(page, { f1: '41' });
  await expect(second).toHaveValue('41');
  await expect(first).toHaveValue('Typed one');
  await expect.poll(values).toMatchObject({ f0: 'Typed one', f1: '41' });
  await expect(page.getByTestId('cue-unsent')).toBeEmpty();

  // Another window counts all the while a longer name is typed, so the saves of the two cross. It counts on what the
  // library holds, as the sync of another computer does.
  const other = await context.newPage();
  await other.goto(`/app#/production/${ids.show}`);
  await expect(other.getByTestId('production-page')).toBeVisible();
  const countTo = (to: string) => other.evaluate(async ({ ids, to }) => {
    const m = await __noacgImport('/src/model/shows.ts'), { cueFieldsKey } = await __noacgImport('/src/model/rundownHistory.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const cue = () => m.loadShows().find(s => s.id === ids.show)!.cues!.find(c => c.id === ids.cues[0])!;
    for (;;) {
      const was = cue();
      const refused = m.updateShowCueChecked(ids.show, was.id, { values: { f1: to } }, cueFieldsKey(was)).error ?? await commitDurableWrites();
      if (!refused && cue().values.f1 === to) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }, { ids, to });
  let count = 41, typing = true;
  const counting = (async () => { while (typing) { await countTo(String(++count)); await other.waitForTimeout(120); } })();
  await first.fill('');
  await first.pressSequentially('Aino Korhonen-Virtanen and the long name after it', { delay: 90 });
  await page.waitForTimeout(600);
  typing = false; await counting;
  await expect(first).toHaveValue('Aino Korhonen-Virtanen and the long name after it');
  await expect.poll(values).toMatchObject({ f0: 'Aino Korhonen-Virtanen and the long name after it', f1: String(count) });
  await expect(second).toHaveValue(String(count));
  await expect(page.getByTestId('cue-unsent')).toBeEmpty();
});

/** Another window of the same browser, which changes `ids.cues[0]` by its own library. `quiet`: the page under test
 *  does not hear of it, as when its own save crosses it. */
async function secondWindow(context: BrowserContext, ids: { show: string; cues: string[] }) {
  const other = await context.newPage();
  await other.addInitScript(() => {
    const post = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (message) {
      if (!document.documentElement.dataset.quiet) post.call(this, message);
    };
  });
  await other.goto(`/app#/production/${ids.show}`);
  await expect(other.getByTestId('production-page')).toBeVisible();
  return (patch: Record<string, string>, quiet = false) => other.evaluate(async ({ ids, patch, quiet }) => {
    if (quiet) document.documentElement.dataset.quiet = '1';
    (await __noacgImport('/src/model/shows.ts')).updateShowCue(ids.show, ids.cues[0], { values: patch });
    await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    delete document.documentElement.dataset.quiet;
  }, { ids, patch, quiet });
}

test('one account: a save refused for a change not heard of yet is made again over it, also after another cue is picked (#5476)', async ({ page, context }) => {
  const ids = await seed(page), elsewhere = await secondWindow(context, ids);
  const values = async () => { await settleDurableWrites(page); return (await storedCue(page, ids)).values; };
  const first = page.getByTestId('cue-field-f0'), second = page.getByTestId('cue-field-f1');
  await select(page, 'Alpha');
  await elsewhere({ f1: '41' }, true);
  await first.fill('Typed one');
  await expect.poll(values).toMatchObject({ f0: 'Typed one', f1: '41' });
  await expect(first).toHaveValue('Typed one');
  await expect(second).toHaveValue('41');
  await expect(page.getByTestId('cue-unsent')).toBeEmpty();

  // The editor shows another cue before the save is answered.
  await elsewhere({ f1: '42' }, true);
  await first.fill('Typed two');
  await select(page, 'Beta');
  await expect.poll(values).toMatchObject({ f0: 'Typed two', f1: '42' });

  // The same field: theirs stands, and the note names the cue whose text went.
  await select(page, 'Alpha');
  await expect(second).toHaveValue('42');
  await elsewhere({ f0: 'Theirs' }, true);
  await first.fill('Mine');
  await select(page, 'Beta');
  await expect(page.getByTestId('rundown-note')).toContainText('What you typed in “Alpha” was not kept.');
  await expect.poll(values).toMatchObject({ f0: 'Theirs', f1: '42' });
});

test('one account: text typed over a change made elsewhere outlives a hide whose save is refused, and a reload (#5476)', async ({ page, context }) => {
  const ids = await seed(page), elsewhere = await secondWindow(context, ids);
  const values = async () => { await settleDurableWrites(page); return (await storedCue(page, ids)).values; };
  const first = page.getByTestId('cue-field-f0'), second = page.getByTestId('cue-field-f1');
  await select(page, 'Alpha');
  // Hidden while typing, and the closing save is refused for a change not heard of.
  await elsewhere({ f1: '41' }, true);
  await typeAndHide(page, 'Typed one');
  await expect(second).toHaveValue('41');
  await expect(first).toHaveValue('Typed one');
  await expect.poll(values).toMatchObject({ f0: 'Typed one', f1: '41' });

  // A part of the name saved, then a count, then the rest of the name and the page gone at once.
  await first.fill('Typed t');
  await expect.poll(values).toMatchObject({ f0: 'Typed t' });
  await first.pressSequentially('w');
  await elsewhere({ f1: '42' });
  await expect(second).toHaveValue('42');
  await typeAndHide(page, 'Typed two', true);
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect.poll(values).toMatchObject({ f0: 'Typed two', f1: '42' });
});

test('one account: the typing still gives way where the cue was filled from a message, shows a result, or is gone (#5476)', async ({ page }) => {
  const ids = await seed(page), first = page.getByTestId('cue-field-f0');
  const change = (how: 'message' | 'result' | 'gone', value: string) => page.evaluate(async ({ ids, how, value }) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const show = structuredClone(m.loadShows().find(s => s.id === ids.show)!), cue = show.cues!.find(c => c.id === ids.cues[0])!;
    cue.values = { ...cue.values, f1: value };
    if (how === 'message') cue.stagedFrom = { candidateId: 'm1', fields: ['f1'], at: '2026-10-06T00:00:00.000Z' };
    if (how === 'result') show.resultCues = { q1: cue.id };
    if (how === 'gone') show.cues = show.cues!.filter(c => c !== cue);
    m.upsertShow(show);
  }, { ids, how, value });
  const original = await (async () => { await select(page, 'Alpha'); return first.inputValue(); })();
  for (const how of ['message', 'result', 'gone'] as const) {
    await select(page, 'Alpha');
    await first.fill(`Mine ${how}`);
    await change(how, how);
    await expect(page.getByTestId('rundown-note')).toContainText('What you typed in “Alpha” was not kept.');
    if (how === 'gone') { await expect(row(page, 'Alpha')).toHaveCount(0); continue; }
    await expect(first).toHaveValue(original);
    await settleDurableWrites(page);
    expect((await storedCue(page, ids)).values).toMatchObject({ f0: original, f1: how });
    await page.reload();
  }
});

test('a save that lands as the page reloads, then a teammate changing the field back: the notice names what went over theirs (#4591)', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page);
  await select(page, 'Alpha');
  const before = structuredClone(serverValues(state, ids.cues[0]))!;
  state.silent = true;
  await page.getByTestId('cue-field-f0').fill('Mine');
  await expect.poll(() => serverValues(state, ids.cues[0])?.f0, { message: 'the save landed, unanswered', timeout: 15_000 }).toBe('Mine');
  await settleDurableWrites(page);
  state.silent = false;
  teammateValues(state, ids.cues[0], before); state.by = '00000000-0000-4000-8000-000000000002'; advance();
  await page.reload();
  const title = await page.evaluate(async id => (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!.graphics[0].template.fields.find(f => f.field === 'f0')!.title, ids.show);
  await expect(page.getByText(`Its change to “${title}” in the cue “Alpha” was put on top of it. Check it, in case it had been changed back.`)).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => serverValues(state, ids.cues[0])?.f0, { timeout: 15_000 }).toBe('Mine');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('typing never goes on over a cue a teammate just filled from a message (#4125)', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page);
  await select(page, 'Alpha');
  await page.getByTestId('cue-field-f0').fill('Mine');
  teammateValues(state, ids.cues[0], { f1: 'A message' });
  state.doc!.cues!.find(c => c.id === ids.cues[0])!.stagedFrom = { candidateId: 'm1', fields: ['f1'], at: '2026-10-06T00:00:00.000Z' };
  advance();
  const theirs = structuredClone(serverValues(state, ids.cues[0]));
  await page.evaluate(async ({ id, doc }) => {
    const teamShows = await __noacgImport('/src/model/teamShows.ts');
    teamShows.applyServerTeamShows([{ ...teamShows.loadTeamShows().find(s => s.id === id)!, cues: doc.cues }], new Set());
  }, { id: ids.show, doc: state.doc });
  await expect(page.getByTestId('rundown-note')).toContainText('What you typed in “Alpha” was not kept.');
  await expect(page.getByTestId('cue-field-f0')).toHaveValue(theirs!.f0);
  expect(serverValues(state, ids.cues[0])).toEqual(theirs);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a teammate changing the same field wins, and the notice names the cue and the field (#4125)', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page);
  await select(page, 'Alpha');
  const first = page.getByTestId('cue-field-f0');
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  const calls = state.calls;
  try {
    await first.fill('Mine');
    await expect.poll(() => state.calls, { message: 'the save is out' }).toBeGreaterThan(calls);
    teammateValues(state, ids.cues[0], { f0: 'Theirs' }); advance();
  } finally { release(); }
  await expect(first).toHaveValue('Theirs', { timeout: 15_000 });
  const title = await page.evaluate(async id => (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!.graphics[0].template.fields.find(f => f.field === 'f0')!.title, ids.show);
  await expect(page.getByText(`Your change to “${title}” in the cue “Alpha” was replaced by theirs.`)).toBeVisible();
  await expect(page.getByTestId('rundown-note')).toContainText('What you typed in “Alpha” was not kept.');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a queued draft checks its own cue after the editor moves to another cue (#2572, D3)', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page);
  const input = page.getByTestId('cue-label');
  await select(page, 'Gamma');
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  const calls = state.calls;
  try {
    await input.fill('Local Gamma');
    await expect.poll(() => state.calls, { message: 'the first save is out' }).toBeGreaterThan(calls);
    await select(page, 'Alpha');
    await input.fill('Local Alpha');
    await select(page, 'Beta');
    await input.fill('Local Beta');
    state.doc = { ...state.doc!, cues: state.doc!.cues!.map(c => (c.id === ids.cues[0] ? { ...c, label: 'Teammate Alpha' } : c)) };
    advance();
  } finally { release(); }
  await expect.poll(() => state.doc?.cues?.map(c => c.label), { timeout: 15_000 }).toEqual(['Teammate Alpha', 'Local Beta', 'Local Gamma']);
  await expect(input).toHaveValue('Local Beta');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('leaving a production drops its queued draft write (#2572, D6)', async ({ page }) => {
  const { ids, state } = await teamBackend(page);
  const input = page.getByTestId('cue-label');
  await select(page, 'Gamma');
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  const calls = state.calls;
  try {
    await input.fill('Local Gamma');
    await expect.poll(() => state.calls, { message: 'the first save is out' }).toBeGreaterThan(calls);
    await select(page, 'Alpha');
    await input.fill('Queued Alpha');
    await select(page, 'Beta');
    await page.evaluate(id => { window.location.hash = '/production/' + id; }, ids.other);
    await expect(page.getByTestId('production-page')).toBeVisible();
    await expect(row(page, 'Beta')).toHaveCount(0);
  } finally { release(); }
  await expect.poll(() => state.doc?.cues?.find(c => c.id === ids.cues[2])?.label).toBe('Local Gamma');
  await expect.poll(() => page.evaluate(async id => {
    const m = await __noacgImport('/src/backend/teamProductions.ts');
    return m.getTeamState().saving[id] ?? null;
  }, ids.show)).toBeNull();
  await settleDurableWrites(page);
  expect(state.doc?.cues?.find(c => c.id === ids.cues[0])?.label).toBe('Alpha');
  expect(state.calls).toBe(calls + 1);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('leaving keeps the last keystroke over a team draft save still in flight (#2572, D6)', async ({ page }) => {
  const { ids, state } = await teamBackend(page);
  await select(page, 'Alpha');
  const input = page.getByTestId('cue-label');
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  const calls = state.calls;
  try {
    await input.fill('First draft');
    await expect.poll(() => state.calls).toBeGreaterThan(calls);
    await input.fill('Last keystroke');
    await page.evaluate(id => { window.location.hash = '/production/' + id; }, ids.other);
    await expect(page.getByTestId('production-page')).toBeVisible();
    await expect(row(page, 'Beta')).toHaveCount(0);
  } finally { release(); }
  await expect.poll(() => state.doc?.cues?.find(c => c.id === ids.cues[0])?.label, { timeout: 15_000 }).toBe('Last keystroke');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('an ordinary team save in flight keeps the checked draft that follows it (#2572, D1, D5)', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page);
  await select(page, 'Alpha');
  let releaseOrdinary!: () => void;
  let releaseDraft!: () => void;
  state.hold = new Promise<void>(resolve => { releaseOrdinary = resolve; });
  const calls = state.calls;
  try {
    await page.evaluate(async ids => {
      const shows = await __noacgImport('/src/model/shows.ts');
      shows.updateShowCueChecked(ids.show, ids.cues[0], { label: 'Ordinary update' });
    }, ids);
    await expect.poll(() => state.calls).toBeGreaterThan(calls);
    await expect(page.getByTestId('cue-label')).toHaveValue('Ordinary update');
    await page.getByTestId('cue-label').fill('Checked draft');
    await expect.poll(() => page.evaluate(async ids => {
      const shows = await __noacgImport('/src/model/shows.ts');
      return shows.loadShows().find(show => show.id === ids.show)?.cues?.find(c => c.id === ids.cues[0])?.label;
    }, ids)).toBe('Checked draft');
    await settleDurableWrites(page);
    // The draft must remain recoverable from the outbox before the earlier request is answered.
    await expect.poll(() => page.evaluate(async ({ show, cues }) => {
      const { durable } = await __noacgImport('/src/model/durableStore.ts');
      const { ownTeamEditIn } = await __noacgImport('/src/model/teamOutbox.ts');
      const pending = ownTeamEditIn(JSON.parse(durable.getItem('spx-gfx-team-outbox') ?? '{}'), show);
      return (pending?.cueDrafts ?? []).some((proof: { cueId: string; before: string; after: string }) =>
        proof.cueId === cues[0] && JSON.parse(proof.before).label === 'Ordinary update' && JSON.parse(proof.after).label === 'Checked draft');
    }, ids)).toBe(true);
    state.hold = new Promise<void>(resolve => { releaseDraft = resolve; });
    releaseOrdinary();
    await expect.poll(() => state.doc?.cues?.find(c => c.id === ids.cues[0])?.label).toBe('Ordinary update');
    await expect.poll(() => state.calls).toBeGreaterThan(calls + 1);
    state.doc = { ...state.doc!, cues: state.doc!.cues!.map(c => (c.id === ids.cues[0] ? { ...c, accentColor: '#6600CC' } : c)) };
    advance();
  } finally {
    releaseOrdinary();
    releaseDraft?.();
  }
  await expect.poll(() => state.doc?.cues?.find(c => c.id === ids.cues[0]), { timeout: 15_000 })
    .toMatchObject({ label: 'Checked draft', accentColor: '#6600CC' });
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('an ordinary cue write cannot persist a rejected draft from the mirror (#2572, D3)', async ({ page }) => {
  const ids = await seed(page);
  await select(page, 'Alpha');
  await page.evaluate(async ids => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const store = await __noacgImport('/src/model/durableStore.ts');
    const { durable } = store;
    const original = IDBObjectStore.prototype.get;
    const key = 'spx-gfx-shows';
    let reportRefusals!: (errors: (string | null)[]) => void;
    (window as unknown as { dependentWriteErrors: Promise<(string | null)[]> }).dependentWriteErrors =
      new Promise(resolve => { reportRefusals = resolve; });
    const committedElsewhere = JSON.parse(durable.getItem(key)!) as Show[];
    committedElsewhere.find(show => show.id === ids.show)!.cues!.find(cue => cue.id === ids.cues[0])!.label = 'Remote Alpha';
    // Write straight to IndexedDB to hold the mirror notification from the other tab.
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('noacg-studio');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(JSON.stringify(committedElsewhere), key);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    // Start the ordinary save while the draft's optimistic text is still in the mirror.
    IDBObjectStore.prototype.get = function(k) {
      if (k === key) {
        IDBObjectStore.prototype.get = original;
        queueMicrotask(() => {
          shows.updateShowCueChecked(ids.show, ids.cues[1], { label: 'Ordinary Beta' });
          const opaque = JSON.parse(durable.getItem(key)!) as Show[];
          const show = opaque.find(show => show.id === ids.show)!;
          const { receipts } = store.captureDurableWrites(key, () => {
            show.name = 'First dependent write';
            durable.setItem(key, JSON.stringify(opaque));
            show.name = 'Second dependent write';
            durable.setItem(key, JSON.stringify(opaque));
          });
          void Promise.all(receipts.map(store.commitDurableReceipt)).then(reportRefusals);
        });
      }
      return original.call(this, k);
    };
  }, ids);
  await page.getByTestId('cue-label').fill('Rejected Alpha');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush')));
  await expect(row(page, 'Ordinary Beta')).toBeVisible();
  const errors = await page.evaluate(() =>
    (window as unknown as { dependentWriteErrors: Promise<(string | null)[]> }).dependentWriteErrors);
  expect(errors).toEqual(Array(2).fill('The production changed before this save. Try the edit again.'));
  await settleDurableWrites(page);
  await page.reload();
  await expect(row(page, 'Remote Alpha')).toBeVisible();
  await expect(row(page, 'Ordinary Beta')).toBeVisible();
  await expect(row(page, 'Rejected Alpha')).toHaveCount(0);
  const name = () => page.evaluate(async id => {
    const shows = await __noacgImport('/src/model/shows.ts');
    return shows.loadShows().find(show => show.id === id)?.name;
  }, ids.show);
  expect(await name()).toBe('History');
  await page.evaluate(async id => {
    const { durable } = await __noacgImport('/src/model/durableStore.ts');
    const current = JSON.parse(durable.getItem('spx-gfx-shows')!) as Show[];
    current.find(show => show.id === id)!.name = 'Fresh production write';
    durable.setItem('spx-gfx-shows', JSON.stringify(current));
  }, ids.show);
  await settleDurableWrites(page);
  await page.reload();
  await expect(row(page, 'Remote Alpha')).toBeVisible();
  await expect(row(page, 'Ordinary Beta')).toBeVisible();
  expect(await name()).toBe('Fresh production write');
});

for (const scenario of [
  'continued typing', 'a separate optimistic write', 'page close', 'page close with an aborted successor',
  'page close with a competing cue edit', 'page close after an aborted predecessor and matching foreign text',
  'page close after a final commit with no completion callback',
]) {
  test(`typing survives a normalized IndexedDB write during ${scenario} (#2572, D5)`, async ({ page, context }) => {
    const ids = await seed(page);
    const cueId = await page.evaluate(async id => {
      const shows = await __noacgImport('/src/model/shows.ts');
      const { variantById } = await __noacgImport('/src/templates/catalog.ts');
      const { durable } = await __noacgImport('/src/model/durableStore.ts');
      shows.addGraphicToShow(id, { ...variantById('wc01')!.create({}), name: 'Words' });
      const records = shows.loadShows(), show = records.find(item => item.id === id)!;
      const cue = show.cues!.at(-1)!;
      cue.label = 'Words';
      cue.values = { ...cue.values, f1: 'One word?', f2: 'keep | 1' };
      show.questions = [{ id: 'q-word', type: 'word', text: 'One word?' }];
      show.resultCues = { 'q-word': cue.id };
      durable.setItem('spx-gfx-shows', JSON.stringify(records));
      return cue.id;
    }, ids.show);
    await settleDurableWrites(page);
    await page.reload();
    await select(page, 'Words');
    const field = page.getByTestId('cue-field-f2');
    await expect.poll(() => listRows(field)).toEqual([['keep', '1']]);
    await page.evaluate(async ({ id, scenario, cueId, otherId }) => {
      const { durable } = await __noacgImport('/src/model/durableStore.ts');
      const shows = await __noacgImport('/src/model/shows.ts');
      const storageKey = 'spx-gfx-shows';
      const records = JSON.parse(durable.getItem(storageKey)!) as Show[];
      records.find(show => show.id === id)!.questions = [{ id: 'q-word', type: 'word', text: 'One word?', hidden: ['apple'] }];
      // The other tab committed Hide. Hold the mirror notification until this tab rebases.
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('noacg-studio');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('kv', 'readwrite');
          tx.objectStore('kv').put(JSON.stringify(records), storageKey);
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
        });
      } finally {
        if (scenario !== 'page close with a competing cue edit') db.close();
      }
      if (scenario === 'page close with an aborted successor') {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function(value, key) {
          const result = put.call(this, value, key);
          if (key === storageKey && typeof value === 'string' && value.includes('Kept typing')) {
            document.documentElement.dataset.abortedClosingDraft = 'true';
            this.transaction.abort();
          }
          return result;
        };
      }
      if (scenario === 'page close after an aborted predecessor and matching foreign text') {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function(value, key) {
          const result = put.call(this, value, key);
          if (typeof key === 'string' && key.startsWith('__cue-draft-v1:')) {
            IDBObjectStore.prototype.put = put;
            result.addEventListener('success', () => {
              document.documentElement.dataset.abortedPredecessor = 'true';
              this.transaction.abort();
            });
          }
          return result;
        };
      }
      const original = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function(key) {
        if (key === storageKey) {
          IDBObjectStore.prototype.get = original;
          if (scenario === 'page close after a final commit with no completion callback') {
            const transaction = this.transaction;
            transaction.addEventListener('complete', () => {
              document.documentElement.dataset.committedWithoutCallback = 'true';
            });
            queueMicrotask(() => {
              transaction.oncomplete = null;
              window.dispatchEvent(new PageTransitionEvent('pagehide'));
            });
            return original.call(this, key);
          }
          // Start the next edit while the first transaction is still open.
          queueMicrotask(() => {
            const label = document.querySelector<HTMLInputElement>('[data-testid="cue-label"]')!;
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(label, 'Kept typing');
            label.dispatchEvent(new Event('input', { bubbles: true }));
            if (scenario === 'a separate optimistic write') {
              shows.updateShowCueChecked(id, otherId, { label: 'Other tab-local edit' });
            }
            if (scenario === 'page close with a competing cue edit') {
              const tx = db.transaction('kv', 'readwrite');
              const otherTab = tx.objectStore('kv');
              const current = otherTab.get(storageKey);
              current.onsuccess = () => {
                const records = JSON.parse(current.result) as Show[];
                const cue = records.find(show => show.id === id)!.cues!.find(cue => cue.id === cueId)!;
                cue.label = 'Competing edit';
                otherTab.put(JSON.stringify(records), storageKey);
              };
              tx.oncomplete = () => db.close();
            }
            if (scenario.startsWith('page close')) {
              window.dispatchEvent(new PageTransitionEvent('pagehide'));
            } else {
              window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush'));
            }
          });
        }
        return original.call(this, key);
      };
    }, { id: ids.show, scenario, cueId, otherId: ids.cues[1] });
    await fillList(field, 'keep | 1\napple | 1\nnew | 1');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush')));
    const savedText = async () => {
      const saved = JSON.parse(await snapshot(page, ids.show)) as Pick<Show, 'cues'>;
      const cue = saved.cues?.find(row => row.id === cueId);
      return [cue?.label, cue?.values.f2];
    };
    const words = 'keep | 1\nnew | 1';
    const final = scenario === 'page close after a final commit with no completion callback';
    const foreign = scenario === 'page close after an aborted predecessor and matching foreign text';
    const owed = () => page.evaluate(async id => {
      const { libraryInUse, readCueDraftCommit } = await __noacgImport('/src/model/durableStore.ts');
      const account = libraryInUse();
      const key = 'spx-gfx-owed-cue-edits' + (account ? '@' + account : '');
      const edit = JSON.parse(localStorage.getItem(key) ?? '{}').shows?.[id];
      const proof = edit?.commit && await readCueDraftCommit(id, edit.commit.stream);
      return { edit, proof };
    }, ids.show);
    if (final || foreign) {
      if (final) {
        await expect(page.locator('html')).toHaveAttribute('data-committed-without-callback', 'true');
        const { edit, proof } = await owed();
        expect(proof?.revision).toBe(edit.commit.revision);
        expect(proof?.text.values.f2).toBe(words);
      } else {
        await expect(page.locator('html')).toHaveAttribute('data-aborted-predecessor', 'true');
        await settleDurableWrites(page);
        const { edit, proof } = await owed();
        expect(edit?.fields.label).toBe('Kept typing');
        expect(proof).toBeNull();
      }
      // The separate writer never possesses the cue draft's commit identity. In the final
      // case Unhide changes only metadata, leaving the committed Words field untouched.
      await page.evaluate(async ({ id, cueId, final, words }) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('noacg-studio');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction('kv', 'readwrite');
            const store = tx.objectStore('kv'), key = 'spx-gfx-shows';
            const request = store.get(key);
            request.onsuccess = () => {
              const rows = JSON.parse(request.result) as Show[];
              const show = rows.find(row => row.id === id)!;
              if (final) delete show.questions![0].hidden;
              else show.cues!.find(cue => cue.id === cueId)!.values.f2 = words;
              store.put(JSON.stringify(rows), key);
            };
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error);
          });
        } finally { db.close(); }
      }, { id: ids.show, cueId, final, words });
    } else if (scenario === 'page close with an aborted successor') {
      await expect(page.locator('html')).toHaveAttribute('data-aborted-closing-draft', 'true');
      await expect.poll(savedText).toEqual(['Words', words]);
      const { edit, proof } = await owed();
      expect(edit?.fields.label).toBe('Kept typing');
      expect(proof?.revision).toBeLessThan(edit.commit.revision);
      expect(proof?.text).toMatchObject({ label: 'Words', values: { f2: words } });
      expect(edit.bases.map((base: { values: Record<string, string> }) => base.values.f2)).toEqual(['keep | 1']);
    } else if (scenario === 'page close with a competing cue edit') {
      await expect.poll(savedText).toEqual(['Competing edit', words]);
    } else {
      await expect.poll(savedText).toEqual(['Kept typing', words]);
    }
    const url = page.url();
    let reopened = page;
    if (!scenario.startsWith('page close')) await page.reload();
    else {
      await page.close();
      reopened = await context.newPage();
      reopened.on('pageerror', error => pageFaults.get(page)!.push(error.message));
      await reopened.goto(url);
    }
    const label = final || foreign ? 'Words' : scenario === 'page close with a competing cue edit' ? 'Competing edit' : 'Kept typing';
    await select(reopened, label);
    if (final || foreign) {
      await expect.poll(() => reopened.evaluate(id =>
        JSON.parse(localStorage.getItem('spx-gfx-owed-cue-edits') ?? '{}').shows?.[id] ?? null, ids.show)).toBeNull();
      await expect(row(reopened, 'Kept typing')).toHaveCount(0);
    }
    await expect.poll(() => listRows(reopened.getByTestId('cue-field-f2'))).toEqual(words.split('\n').map((line) => line.split(' | ')));
    if (scenario === 'page close with a competing cue edit') await expect(row(reopened, 'Kept typing')).toHaveCount(0);
    if (scenario === 'a separate optimistic write') await expect(row(reopened, 'Other tab-local edit')).toBeVisible();
  });
}

test('tracked cue draft recovery reads the stored predecessor when the production mirror is stale', async ({ page }) => {
  const ids = await seed(page);
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  const result = await page.evaluate(async ({ showId, cueId, otherCueId }) => {
    const { durable } = await __noacgImport('/src/model/durableStore.ts');
    const key = 'spx-gfx-shows';
    const docs = JSON.parse(durable.getItem(key)!) as Show[];
    const show = docs.find(doc => doc.id === showId)!;
    const cue = show.cues!.find(item => item.id === cueId)!;
    const base = { label: cue.label, note: cue.note ?? null, values: cue.values };
    const accepted = { ...base, label: 'First revision committed elsewhere' };
    const stream = '00000000-0000-4000-8000-000000000002';
    localStorage.setItem('spx-gfx-owed-cue-edits', JSON.stringify({ v: 1, shows: {
      [showId]: { cueId, bases: [base], fields: { ...accepted, label: 'Newer owed revision' }, commit: { stream, revision: 2 }, retired: true },
    } }));
    cue.label = accepted.label;
    show.cues!.find(item => item.id === otherCueId)!.label = 'Other stored edit';
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('noacg-studio');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    // Commit as a second tab would, withholding its mirror notification to the original tab.
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('kv', 'readwrite');
        const store = tx.objectStore('kv');
        store.put(JSON.stringify(docs), key);
        store.put(JSON.stringify({ v: 1, cueId, revision: 1, text: accepted, submitted: accepted }),
          '__cue-draft-v1:' + encodeURIComponent(showId) + ':' + stream);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
    const raw = JSON.parse(durable.getItem(key)!) as Show[];
    return raw.find(doc => doc.id === showId)!.cues!.find(cue => cue.id === cueId)!.label;
  }, { showId: ids.show, cueId: ids.cues[0], otherCueId: ids.cues[1] });
  expect(result).toBe('Alpha');
  await page.goto('/app#/production/' + ids.show);
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(row(page, 'Newer owed revision')).toBeVisible();
  await expect(row(page, 'Other stored edit')).toBeVisible();
  await expect.poll(() => page.evaluate(async id => {
    const { readCueDraftCommit } = await __noacgImport('/src/model/durableStore.ts');
    return await readCueDraftCommit(id, '00000000-0000-4000-8000-000000000002');
  }, ids.show)).toBeNull();
  await key(page, 'Control+z');
  await expect(row(page, 'First revision committed elsewhere')).toBeVisible();
  await expect(row(page, 'Other stored edit')).toBeVisible();
});

// #2885: the typing's save committed, another write of the page moved the cue from there, and the
// tab died before the next save landed. The moved text is listed under the edit; any other is not.
for (const [stored, recovered] of [['Moved by another write', true], ['Changed in another tab', false]] as const) {
  test(`tracked cue draft recovery over a ${recovered ? 'listed move' : 'text it does not list'} of its committed save (#2885)`, async ({ page }) => {
    const ids = await seed(page);
    await page.goto('/app#/home');
    await expect(page.getByTestId('home-page')).toBeVisible();
    await page.evaluate(async ({ showId, cueId, stored }) => {
      const { durable } = await __noacgImport('/src/model/durableStore.ts');
      const key = 'spx-gfx-shows';
      const docs = JSON.parse(durable.getItem(key)!) as Show[];
      const cue = docs.find(doc => doc.id === showId)!.cues!.find(item => item.id === cueId)!;
      const base = { label: cue.label, note: cue.note ?? null, values: cue.values };
      const saved = { ...base, label: 'First saved revision' };
      const stream = '00000000-0000-4000-8000-000000000003';
      localStorage.setItem('spx-gfx-owed-cue-edits', JSON.stringify({ v: 1, shows: {
        [showId]: { cueId, bases: [base, { ...base, label: 'Moved by another write' }], fields: { ...base, label: 'Typed after the move' }, commit: { stream, revision: 2 } },
      } }));
      cue.label = stored;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('noacg-studio');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('kv', 'readwrite');
          const store = tx.objectStore('kv');
          store.put(JSON.stringify(docs), key);
          store.put(JSON.stringify({ v: 1, cueId, revision: 1, text: saved, submitted: saved }),
            '__cue-draft-v1:' + encodeURIComponent(showId) + ':' + stream);
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
        });
      } finally { db.close(); }
    }, { showId: ids.show, cueId: ids.cues[0], stored });
    await page.goto('/app#/production/' + ids.show);
    await expect(page.getByTestId('production-page')).toBeVisible();
    await expect.poll(() => page.evaluate(id =>
      JSON.parse(localStorage.getItem('spx-gfx-owed-cue-edits') ?? '{}').shows?.[id] ?? null, ids.show)).toBeNull();
    await expect(row(page, 'Typed after the move')).toHaveCount(recovered ? 1 : 0);
    await expect(row(page, stored)).toHaveCount(recovered ? 0 : 1);
  });
}

test('tracked cue draft receipt survives a temporary hide and is removed on disposal', async ({ page }) => {
  const ids = await seed(page);
  await select(page, 'Alpha');
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      const result = put.call(this, value, key);
      if (typeof key === 'string' && key.startsWith('__cue-draft-v1:')) {
        document.documentElement.dataset.ownedDraft = key.split(':').pop();
        IDBObjectStore.prototype.put = put;
      }
      return result;
    };
  });
  await page.getByTestId('cue-label').fill('Saved on hide');
  await page.evaluate(() => {
    // The synchronous change notification normally retires this editor's group. Hold it
    // during this save to exercise a temporary hide with the draft stream still active.
    const dispatch = window.dispatchEvent;
    window.dispatchEvent = function(event) {
      return event.type === 'spx-data-changed' ? true : dispatch.call(this, event);
    };
    try { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); }
    finally { window.dispatchEvent = dispatch; }
  });
  await settleDurableWrites(page);
  const stream = await page.locator('html').getAttribute('data-owned-draft');
  expect(stream).toMatch(/^[a-f0-9-]{36}$/);
  const receipt = () => page.evaluate(async ({ id, stream }) => {
    const { readCueDraftCommit } = await __noacgImport('/src/model/durableStore.ts');
    return await readCueDraftCommit(id, stream!);
  }, { id: ids.show, stream });
  await expect.poll(receipt).toMatchObject({ text: { label: 'Saved on hide' } });
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  await expect.poll(receipt).toBeNull();
});

test('ordinary cue writes back to the sent draft text revoke draft-only merge authority (#2572, D6)', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page);
  await select(page, 'Alpha');
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  const calls = state.calls;
  try {
    await page.getByTestId('cue-label').fill('Sent draft');
    await expect.poll(() => state.calls).toBeGreaterThan(calls);
    await page.evaluate(async ids => {
      const shows = await __noacgImport('/src/model/shows.ts');
      shows.updateShowCueChecked(ids.show, ids.cues[0], { label: 'Ordinary edit' });
      shows.updateShowCueChecked(ids.show, ids.cues[0], { label: 'Sent draft' });
    }, ids);
    await settleDurableWrites(page);
    // The saved entry a cue was made from is not merged apart from its text, so their cue stands whole
    // unless the draft's own proof keeps its text.
    state.doc = { ...state.doc!, cues: state.doc!.cues!.map(c => (c.id === ids.cues[0] ? { ...c, entryId: 'entry-2' } : c)) };
    advance();
  } finally { release(); }
  await expect.poll(() => state.calls).toBeGreaterThan(calls + 1);
  await expect.poll(() => page.evaluate(async id => {
    const team = await __noacgImport('/src/backend/teamProductions.ts');
    return team.getTeamState().saving[id] ?? null;
  }, ids.show)).toBeNull();
  // The merge's own save. The refused text stays typed in the box, and an account sync that starts before
  // this line rightly saves it as a new edit over their cue.
  expect(state.landed[0]?.cues?.find(c => c.id === ids.cues[0])).toMatchObject({ label: 'Alpha', entryId: 'entry-2' });
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('an ordinary team edit cannot inherit another tab’s draft proof (#2572, D6)', async ({ page }) => {
  const { ids, state } = await teamBackend(page);
  const proofs = await page.evaluate(async ({ ids, token }) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const history = await __noacgImport('/src/model/rundownHistory.ts');
    const { durable, libraryInUse } = await __noacgImport('/src/model/durableStore.ts');
    const base = shows.loadShows().find(show => show.id === ids.show)!;
    const local = structuredClone(base);
    const cueId = ids.cues[0];
    local.cues!.find(cue => cue.id === cueId)!.label = 'Same bytes';
    const cueDrafts = [{ cueId, before: history.cueTextKey(base, cueId), after: history.cueTextKey(local, cueId) }];
    // As an adopted account-scoped outbox write arrives, this tab still holds its own base.
    const key = 'spx-gfx-team-outbox';
    // Written by another tab of this build, and by an older build, which kept one slot (#3198).
    const other = { token, base, local, teamId: base.teamId, updatedBy: null, cueDrafts };
    durable.setItem(key, JSON.stringify({ v: 1, owner: libraryInUse(), edits: { [ids.show]: other },
      tabs: { [ids.show]: { 'other-tab': { ...other, tab: 'other-tab' } } } }));
    shows.updateShowCueChecked(ids.show, cueId, { label: 'Same bytes' });
    const { ownTeamEditIn } = await __noacgImport('/src/model/teamOutbox.ts');
    const edit = ownTeamEditIn(JSON.parse(durable.getItem(key)!), ids.show)!;
    return edit.cueDrafts ?? [];
  }, { ids, token: state.token });
  expect(proofs).toEqual([]);
  await settleDurableWrites(page);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('an acknowledged team draft cannot authorize the next save from its older baseline (#2572, D3)', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page);
  await select(page, 'Alpha');
  const input = page.getByTestId('cue-label');
  let releaseFirst!: () => void;
  let releaseNext!: () => void;
  state.hold = new Promise<void>(resolve => { releaseFirst = resolve; });
  const calls = state.calls;
  try {
    await input.fill('First draft');
    await expect.poll(() => state.calls).toBeGreaterThan(calls);
    await input.fill('Next draft');
    await page.evaluate(id => { window.location.hash = '/production/' + id; }, ids.other);
    await expect(row(page, 'Beta')).toHaveCount(0);
    await settleDurableWrites(page);
    state.hold = new Promise<void>(resolve => { releaseNext = resolve; });
    releaseFirst();
    await expect.poll(() => state.doc?.cues?.find(c => c.id === ids.cues[0])?.label).toBe('First draft');
    await expect.poll(() => state.calls).toBeGreaterThan(calls + 1);
    state.doc = { ...state.doc!, cues: state.doc!.cues!.map(c => (c.id === ids.cues[0] ? { ...c, label: 'Alpha', accentColor: '#6600CC' } : c)) };
    advance();
  } finally {
    releaseFirst();
    releaseNext?.();
  }
  await expect.poll(() => state.calls).toBeGreaterThan(calls + 2);
  await expect.poll(() => page.evaluate(async id => {
    const team = await __noacgImport('/src/backend/teamProductions.ts');
    return team.getTeamState().saving[id] ?? null;
  }, ids.show)).toBeNull();
  expect(state.doc?.cues?.find(c => c.id === ids.cues[0])).toMatchObject({ label: 'Alpha', accentColor: '#6600CC' });
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('hiding keeps an owed team draft if its local outbox never confirmed it (#2572, D6)', async ({ page }) => {
  const { ids, state } = await teamBackend(page);
  await select(page, 'Alpha');
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  try {
    await page.evaluate(async () => {
      const { durable } = await __noacgImport('/src/model/durableStore.ts');
      const put = durable.setItem;
      durable.setItem = function(key, value) {
        if (key === 'spx-gfx-team-outbox') throw new DOMException('Injected full store', 'QuotaExceededError');
        put.call(this, key, value);
      };
    });
    await page.getByTestId('cue-label').fill('Recover this cue');
    await expect.poll(() => page.evaluate(async ids => {
      const shows = await __noacgImport('/src/model/shows.ts');
      return shows.loadShows().find(show => show.id === ids.show)?.cues?.find(c => c.id === ids.cues[0])?.label;
    }, ids)).toBe('Recover this cue');
    const owed = await page.evaluate(async id => {
      const { libraryInUse } = await __noacgImport('/src/model/durableStore.ts');
      window.dispatchEvent(new PageTransitionEvent('pagehide'));
      await new Promise(resolve => setTimeout(resolve, 0));
      return JSON.parse(localStorage.getItem('spx-gfx-owed-cue-edits@' + libraryInUse()) ?? '{}').shows?.[id];
    }, ids.show);
    expect(owed?.fields.label).toBe('Recover this cue');
  } finally { release(); }
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a change elsewhere to the cue being typed itself keeps today\'s rule: the typed text gives way (#2572, D3)', async ({ page }) => {
  const ids = await seed(page);
  await select(page, 'Alpha'); const input = page.getByTestId('cue-label');
  await input.fill('Typed here');
  await page.evaluate(async ids => { const m = await __noacgImport('/src/model/shows.ts'); m.updateShowCue(ids.show, ids.cues[0], { label: 'Renamed elsewhere' }); }, ids);
  await expect(page.getByTestId('rundown-note')).toContainText('changed elsewhere');
  await expect(row(page, 'Renamed elsewhere')).toBeVisible();
  await expect(input).toHaveValue('Renamed elsewhere');
  await expect(row(page, 'Typed here')).toHaveCount(0);
});

test('menus, repeat, composition and hidden workspaces never run application inverse', async ({ page }) => {
  const ids = await seed(page); await duplicate(page); const after = await snapshot(page, ids.show);
  await row(page, 'Alpha').getByTestId('cue-menu').click(); await page.keyboard.press('Control+z'); await expectSlice(page, ids.show, after); await page.keyboard.press('Escape');
  // Playout settings are offered while a playout system is on (#2302).
  await setCasparSwitch(page, true);
  await page.getByTestId('production-setup').click(); await page.getByTestId('setup-playout-settings').click();
  await expect(page.getByTestId('playout-settings')).toBeVisible();
  await key(page, 'Control+z'); await expectSlice(page, ids.show, after);
  await page.getByTestId('playout-settings-close').click();
  await setCasparSwitch(page, false);
  await holdKeyRepeats(page, 4, 'Delete', 'Delete'); await expectSlice(page, ids.show, after);
  await page.evaluate(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, isComposing: true })); const e = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, cancelable: true }); e.preventDefault(); window.dispatchEvent(e); });
  await expectSlice(page, ids.show, after);
  await page.goto(`/app#/production/${ids.show}/data`); await expect(page.getByTestId('production-data')).toBeVisible();
  await key(page, 'Control+z'); await expectSlice(page, ids.show, after);
  await page.goto(`/app#/production/${ids.show}`); await expect(page.getByTestId('production-page')).toBeVisible();
  await key(page, 'Control+z'); await expect(row(page, 'Alpha copy')).toHaveCount(0);
});

test('multi-cue deletion restores the exact shared source and its pruned folder', async ({ page }) => {
  const ids = await seed(page), before = await snapshot(page, ids.show);
  await select(page, 'Alpha'); await row(page, 'Beta').getByTestId('select-cue').click({ modifiers: ['Control'] });
  await key(page, 'Delete'); await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(1);
  const removed = await snapshot(page, ids.show), slice = JSON.parse(removed);
  expect(slice.graphics).toHaveLength(1); expect(slice.folders).toHaveLength(1);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, before);
  await key(page, 'Control+y'); await expectSlice(page, ids.show, removed);
  await page.reload(); await expect(page.getByTestId('production-page')).toBeVisible(); await expectSlice(page, ids.show, removed);
});

test('team inverse retries a failed save and refuses a conflicting teammate rundown', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page), before = await snapshot(page, ids.show);
  await duplicate(page); await expect.poll(() => state.doc?.cues?.length).toBe(4); const after = await snapshot(page, ids.show);
  state.fail = true; await key(page, 'Control+z');
  await expect(page.getByTestId('rundown-note')).toContainText('Injected team save failure'); await expectSlice(page, ids.show, after);
  state.fail = false; await key(page, 'Control+z'); await expectSlice(page, ids.show, before);
  await key(page, 'Control+y'); await expectSlice(page, ids.show, after);
  state.doc!.cues![0].label = 'Teammate'; advance();
  await key(page, 'Control+z');
  await expect(page.getByTestId('rundown-note')).toContainText('changed elsewhere'); await expect(row(page, 'Teammate')).toBeVisible(); await expect(row(page, 'Alpha copy')).toBeVisible();
  const remote = await snapshot(page, ids.show); await key(page, 'Control+z'); await expectSlice(page, ids.show, remote);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a teammate’s save that crosses the press of cues in a spreadsheet stands and is named (#4636)', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page);
  await makeFile(page, 'History cues.xlsx');
  await typeInFile(page, 'History cues.xlsx', 'Guests', { Alpha: { Title: 'From the file' }, Beta: { Title: 'From the file' } });
  await page.getByTestId('cue-book-read').click();
  await expect(page.getByTestId('cue-book-change')).toHaveText('Change 2 cues');
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  const calls = state.calls;
  try {
    await page.getByTestId('cue-book-change').click();
    await expect.poll(() => state.calls, { message: 'the save is out' }).toBeGreaterThan(calls);
    teammateValues(state, ids.cues[0], { f1: 'Theirs' }); advance();
  } finally { release(); }
  await expect(page.getByTestId('rundown-note')).toContainText('1 cue changed from History cues.xlsx. Changed by somebody else at the same time, so left as they are: Alpha.');
  expect([serverValues(state, ids.cues[0])?.f1, serverValues(state, ids.cues[1])?.f1]).toEqual(['Theirs', 'From the file']);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a shortcut the team did not take yet is said to work here, as it does', async ({ page }) => {
  const { ids, state } = await teamBackend(page), hotkey = async () => JSON.parse(await snapshot(page, ids.show)).cues[1].hotkey ?? null;
  await row(page, 'Beta').getByTestId('cue-menu').click(); await page.getByTestId('cue-shortcut').click();
  const dialog = page.getByRole('dialog', { name: 'Cue shortcut' });
  state.fail = true; await dialog.getByRole('textbox').press('g');
  await expect(dialog.getByTestId('shortcut-said')).toContainText('The key works here'); expect(await hotkey()).toBe('@KeyG:G');
  state.fail = false; await dialog.getByRole('textbox').press('j');
  await expect(dialog.getByTestId('shortcut-said')).toHaveText('Assigned');
  await expect.poll(() => state.doc?.cues?.[1].hotkey).toBe('@KeyJ:J');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('team metadata CAS retry preserves metadata and a recovered forward save becomes one acknowledged step', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page), before = await snapshot(page, ids.show);
  await duplicate(page); await expect.poll(() => state.doc?.cues?.length).toBe(4);
  state.doc!.name = 'Remote production name'; state.doc!.data = { remote: 7 }; advance();
  const calls = state.calls; await key(page, 'Control+z'); await expectSlice(page, ids.show, before);
  expect(state.calls - calls).toBe(2); expect(state.doc!.name).toBe('Remote production name'); expect(state.doc!.data).toEqual({ remote: 7 });
  state.fail = true; await select(page, 'Gamma'); await key(page, 'Delete');
  await expect(page.getByTestId('rundown-note')).toContainText('Injected team save failure'); await expect(row(page, 'Gamma')).toHaveCount(0);
  const failedCalls = state.calls; await key(page, 'Control+y'); expect(state.calls).toBe(failedCalls);
  state.fail = false;
  await page.evaluate(async id => { await (await __noacgImport('/src/backend/teamProductions.ts')).flushTeamProduction(id); }, ids.show);
  await expect.poll(() => state.doc?.cues?.length).toBe(2);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, before);
  await key(page, 'Control+y'); await expect(row(page, 'Gamma')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('live Take and Out remain independent of a held team authoring acknowledgement and Delete queues behind it', async ({ page }) => {
  const fake = await fakeBridge(page); await seedSettings(page);
  const { state } = await teamBackend(page, true);
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  const calls = state.calls;
  try {
    await select(page, 'Alpha'); await page.getByTestId('cue-label').fill('Waiting for cloud');
    await parkFocusOffControls(page); await expect.poll(() => state.calls).toBeGreaterThan(calls);
    await select(page, 'GAMMA'); await key(page, 'Space');
    await expect.poll(() => fake.actions.length, { message: 'Take must reach Bridge while the authoring save remains held' }).toBe(1);
    await shownOn(page, 'GAMMA');
    await key(page, '0');
    await expect.poll(() => fake.actions.length, { message: 'Out must reach Bridge while the authoring save remains held' }).toBe(2);
    await shownOff(page, 'GAMMA');
    await key(page, 'Delete');
  } finally { release(); }
  await expect(page.getByTestId('sync-status')).toHaveText('Synced');
  await expect(row(page, 'GAMMA'), 'the Delete press must remain queued while the previous save is pending').toHaveCount(0);
  expect(fake.actions).toHaveLength(2);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('timed advancement during typing remains independent of a held team acknowledgement', async ({ page }) => {
  const { ids, state } = await teamBackend(page);
  await page.evaluate(async ids => {
    (await __noacgImport('/src/model/shows.ts')).setCueAuto(ids.show, ids.cues[0], { after: 2, then: 'next' });
    await (await __noacgImport('/src/backend/teamProductions.ts')).flushTeamProduction(ids.show);
  }, ids);
  await select(page, 'Alpha'); await key(page, 'Space'); await expect(row(page, 'Alpha')).toHaveClass(/up-here/);
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  try {
    await page.getByTestId('cue-label').fill('Still typing');
    // Allow the documented three-second output-anchor fallback plus the two-second cue timer.
    await expect(row(page, 'Beta'), 'the timed cue must advance before the held authoring save is released').toHaveClass(/up-here/, { timeout: 10000 });
  } finally { release(); }
  await expect(page.getByTestId('sync-status')).toHaveText('Synced');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

// Its first Ctrl+Z comes right after the Delete's save settles, while the rundown history's queue
// can still be finishing that write. Such a press used to be dropped (#1649); it is now held until
// the write lands. Verified by fault injection (a 1.5 s delay after the durable receipt in
// useRundownHistory's write: 3 of 3 failed here before the fix, 3 of 3 passed after), not by a spec
// for the window, which nothing a spec does can hold open.
test('restored server sources stay off, live redo refuses removal, and inverse sends zero Bridge commands', async ({ page }) => {
  const fake = await fakeBridge(page); await seedSettings(page); const ids = await seed(page, true), before = await snapshot(page, ids.show);
  await select(page, 'GAMMA'); await key(page, 'Delete'); await expect(row(page, 'GAMMA')).toHaveCount(0);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, before); expect(fake.actions).toHaveLength(0);
  await select(page, 'GAMMA'); await key(page, 'Space'); await expect.poll(() => fake.actions.length).toBe(1); await shownOn(page, 'GAMMA');
  await key(page, 'Control+y'); await expect(page.getByTestId('rundown-note')).toContainText('off air'); expect(fake.actions).toHaveLength(1); await expect(row(page, 'GAMMA')).toBeVisible();
  await key(page, '0'); await expect.poll(() => fake.actions.length).toBe(2); await shownOff(page, 'GAMMA');
  await key(page, 'Control+y'); await expect(row(page, 'GAMMA')).toHaveCount(0); expect(fake.actions).toHaveLength(2);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, before); expect(fake.actions).toHaveLength(2);
});

test('a running folder keeps its members until stopped, and folder undo never sends Out', async ({ page }) => {
  const fake = await fakeBridge(page); await seedSettings(page); const ids = await seed(page, true), before = await snapshot(page, ids.show);
  await row(page, 'GAMMA').getByTestId('cue-menu').click(); await page.getByTestId('cue-new-folder').click();
  const folder = page.getByTestId('cue-list').locator('.pd-folder').last(); await expect(folder).toBeVisible(); await folder.getByTestId('select-folder').click();
  await key(page, 'Space'); await expect.poll(() => fake.actions.length).toBe(1); await shownOn(page, 'GAMMA');
  await key(page, 'Control+z'); await expect(page.getByTestId('rundown-note')).toContainText('Stop the affected folder'); expect(fake.actions).toHaveLength(1);
  await key(page, '0'); await expect.poll(() => fake.actions.length).toBe(2); await shownOff(page, 'GAMMA');
  await key(page, 'Control+z'); await expectSlice(page, ids.show, before); expect(fake.actions).toHaveLength(2);
});

test('prepared fields and notes are distinct intentions and a new successful edit clears redo', async ({ page }) => {
  const ids = await seed(page), before = await snapshot(page, ids.show); await select(page, 'Alpha');
  const field = page.getByTestId('cue-field-f0'); await field.fill('Prepared name'); await parkFocusOffControls(page);
  await expect.poll(async () => JSON.parse(await snapshot(page, ids.show)).cues[0].values.f0).toBe('Prepared name'); const prepared = await snapshot(page, ids.show);
  await page.getByTestId('cue-note').fill('After the intro'); await parkFocusOffControls(page);
  await expect.poll(async () => JSON.parse(await snapshot(page, ids.show)).cues[0].note).toBe('After the intro'); const noted = await snapshot(page, ids.show);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, prepared); await key(page, 'Control+z'); await expectSlice(page, ids.show, before);
  await key(page, 'Control+y'); await expectSlice(page, ids.show, prepared);
  await duplicate(page); const branch = await snapshot(page, ids.show); await key(page, 'Control+y'); await expectSlice(page, ids.show, branch);
  expect(branch).not.toBe(noted);
});

// Issue #5341: the shortcut's own window wrote beside the history.
test('a cue shortcut given after typing in another cue is a step of Undo, a moved one both ways', async ({ page }) => {
  const ids = await seed(page), before = await snapshot(page, ids.show); await select(page, 'Alpha');
  const keys = async () => (JSON.parse(await snapshot(page, ids.show)).cues as { hotkey?: string }[]).map(c => c.hotkey ?? null);
  const give = async (name: string, press: string, move = false) => {
    await row(page, name).getByTestId('cue-menu').click(); await page.getByTestId('cue-shortcut').click();
    const dialog = page.getByRole('dialog', { name: 'Cue shortcut' });
    await dialog.getByRole('textbox').press(press);
    if (move) await dialog.getByTestId('shortcut-move').click();
    await expect(dialog.getByTestId('shortcut-said')).toHaveText('Assigned');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click(); await expect(dialog).toHaveCount(0);
  };
  await page.getByTestId('cue-field-f0').fill('Typed name'); await select(page, 'Beta');
  await expect.poll(async () => JSON.parse(await snapshot(page, ids.show)).cues[0].values.f0).toBe('Typed name'); const typed = await snapshot(page, ids.show);
  await give('Gamma', 'g'); await expect.poll(keys).toEqual([null, null, '@KeyG:G']);
  await expect(page.getByText('changed elsewhere')).toHaveCount(0);
  await give('Beta', 'g', true); await expect.poll(keys).toEqual([null, '@KeyG:G', null]);
  await parkFocusOffControls(page);
  await key(page, 'Control+z'); await expect.poll(keys).toEqual([null, null, '@KeyG:G']);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, typed);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, before);
  await key(page, 'Control+y'); await key(page, 'Control+y'); await expect.poll(keys).toEqual([null, null, '@KeyG:G']);
});

// Issue #5344: the colour and the adds wrote beside the history.
test('a cue\'s own color and every added cue is a step of Undo, and the steps before it stay', async ({ page }) => {
  const ids = await seed(page), before = await snapshot(page, ids.show); await select(page, 'Alpha');
  await page.getByTestId('cue-field-f0').fill('Typed name'); await select(page, 'Beta');
  await expect.poll(async () => JSON.parse(await snapshot(page, ids.show)).cues[0].values.f0).toBe('Typed name'); const typed = await snapshot(page, ids.show);
  const states = [typed];
  const stored = () => snapshot(page, ids.show);
  const step = async (act: () => Promise<void>) => {
    await act(); await expect.poll(stored).not.toBe(states.at(-1)); states.push(await stored());
    await expect(page.getByText('changed elsewhere')).toHaveCount(0);
  };
  await step(async () => {
    await row(page, 'Gamma').getByTestId('cue-menu').click();
    const color = page.getByTestId('cue-actions-menu').getByLabel('Cue highlight color');
    await color.fill('#ff8800'); await color.blur();
  });
  expect(JSON.parse(states[1]).cues[2].accentColor).toBe('#ff8800');
  await page.keyboard.press('Escape');
  for (const id of ['add-cue', 'menu-add-osc', 'menu-add-http', 'menu-add-midi', 'menu-add-companion', 'menu-add-obs-scene']) {
    await step(async () => { await page.getByTestId('rundown-add').click(); await page.getByTestId('rundown-add-menu').getByTestId(id).click(); });
    // The added cue has the cursor, as the next Take is its.
    const cues = JSON.parse(states.at(-1)!).cues as { id: string }[];
    const added = cues.find(c => !states.at(-2)!.includes(c.id))!;
    await expect(page.locator(`[data-row="${added.id}"]`)).toHaveClass(/selected/);
  }
  await step(async () => { await page.getByTestId('add-pictures-input').setInputFiles(['one.png', 'two.png'].map(name => ({ name, mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }))); });
  expect(JSON.parse(states.at(-1)!).cues).toHaveLength(11);
  await expect(page.getByText('2 pictures added')).toBeVisible();
  await parkFocusOffControls(page);
  for (const state of states.slice(0, -1).reverse()) { await key(page, 'Control+z'); await expectSlice(page, ids.show, state); }
  await key(page, 'Control+z'); await expectSlice(page, ids.show, before);
  for (const state of states) { await key(page, 'Control+y'); await expectSlice(page, ids.show, state); }
});

const addFrom = async (page: Page, id: string) => { await page.getByTestId('rundown-add').click(); await page.getByTestId('rundown-add-menu').getByTestId(id).click(); };
const cueCount = (page: Page, id: string) => snapshot(page, id).then(held => (JSON.parse(held).cues as unknown[]).length);

test('a Basics tile, a library graphic and its saved entries are steps of Undo; on air and refused, nothing is lost (#5344)', async ({ page }) => {
  const ids = await seed(page);
  await page.evaluate(async id => {
    const { createGraphic, upsertGraphic } = await __noacgImport('/src/model/library.ts'), m = await __noacgImport('/src/model/shows.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts'), { createPictureTemplate } = await __noacgImport('/src/templates/picture.ts');
    const strap = createGraphic({ ...variantsFor('lower-third')[0].create({}), name: 'Strap' }, { name: 'Strap' }).doc;
    upsertGraphic({ ...strap, entries: [{ id: 'first', label: 'First guest', values: { f0: 'First' } }] as never });
    // The production's own picture graphic, and one of the library with its name.
    m.addGraphicToShow(id, { ...createPictureTemplate(''), name: 'Pictures' });
    createGraphic({ ...createPictureTemplate(''), name: 'Pictures' }, { name: 'Pictures' });
  }, ids.show);
  await settleDurableWrites(page); await page.reload(); await expect(page.getByTestId('production-page')).toBeVisible();
  const states = [await snapshot(page, ids.show)];
  const added = async (act: () => Promise<void>) => { await act(); await expect.poll(() => snapshot(page, ids.show)).not.toBe(states.at(-1)); states.push(await snapshot(page, ids.show)); };
  const fromLibrary = async (label: string) => { await page.getByTestId('add-graphic-pick').selectOption({ label }); await page.getByTestId('add-graphic').click(); };
  await added(async () => { await addFrom(page, 'menu-basics'); for (const id of ['title', 'name', 'score']) await page.getByTestId(`basics-${id}`).click(); await page.getByTestId('basics-add').click(); });
  await added(() => fromLibrary('Strap'));
  await expect(page.getByTestId('add-graphic-pick')).toHaveValue('');
  await added(() => addFrom(page, 'menu-add-osc'));
  for (const state of states.slice(0, -1).reverse()) { await key(page, 'Control+z'); await expectSlice(page, ids.show, state); }
  for (const state of states.slice(1)) { await key(page, 'Control+y'); await expectSlice(page, ids.show, state); }

  // A refused add changes nothing, says so once, and the steps before it stay.
  await failNextPut(page); await addFrom(page, 'menu-add-http');
  await expect(page.getByTestId('rundown-note')).toContainText('Nothing was added');
  await expectSlice(page, ids.show, states.at(-1)!);
  await key(page, 'Control+z'); await expectSlice(page, ids.show, states.at(-2)!);

  // The added cue on air: Undo takes nothing from under it, and works once it is off.
  await select(page, 'First guest'); await key(page, 'Space'); await shownOn(page, 'First guest');
  await key(page, 'Control+z');
  await expect(page.getByTestId('rundown-note')).toContainText('off air before undoing');
  await expectSlice(page, ids.show, states.at(-2)!);
  await key(page, '0'); await shownOff(page, 'First guest');
  await key(page, 'Control+z'); await expectSlice(page, ids.show, states.at(-3)!);

  // The library's picture graphic moves the production's own one to another name, with what follows that
  // name outside the rundown: no step, so Undo cannot leave half of it behind.
  await added(() => fromLibrary('Pictures'));
  await key(page, 'Control+z'); await page.waitForTimeout(300); await expectSlice(page, ids.show, states.at(-1)!);
});

test('cues added while a team save is out are there at once, and outlast a teammate\'s change and leaving the page (#5344)', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page);
  // With nothing out, an added cue is a step of Undo for a team too.
  const before = await snapshot(page, ids.show);
  await addFrom(page, 'menu-add-osc'); await expect.poll(() => state.doc?.cues?.length).toBe(4);
  await expect(page.getByTestId('sync-status')).toHaveText('Synced');
  await key(page, 'Control+z'); await expectSlice(page, ids.show, before); await expect.poll(() => state.doc?.cues?.length).toBe(3);
  await expect(page.getByTestId('sync-status')).toHaveText('Synced');

  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  const calls = state.calls;
  try {
    await select(page, 'Alpha'); await page.getByTestId('cue-label').fill('Renamed');
    await parkFocusOffControls(page); await expect.poll(() => state.calls, { message: 'the save is out' }).toBeGreaterThan(calls);
    await addFrom(page, 'menu-add-http'); await expect.poll(() => cueCount(page, ids.show)).toBe(4);
    await addFrom(page, 'menu-add-midi'); await expect.poll(() => cueCount(page, ids.show)).toBe(5);
    // In the order pressed, each after the one before, which had the cursor.
    const cues = JSON.parse(await snapshot(page, ids.show)).cues as { id: string; label: string }[];
    const at = (label: string) => cues.findIndex(cue => cue.label === label);
    expect(at('MIDI cue')).toBe(at('HTTP cue') + 1);
    await expect(page.locator(`[data-row="${cues[at('MIDI cue')].id}"]`)).toHaveClass(/selected/);
    teammateValues(state, ids.cues[1], { f1: 'Theirs' }); advance();
    await page.evaluate(() => { location.hash = '#/home'; }); await expect(page.getByTestId('home-page')).toBeVisible();
  } finally { release(); }
  await expect.poll(() => state.doc?.cues?.length, { timeout: 15_000 }).toBe(5);
  expect(state.doc!.cues!.find(cue => cue.id === ids.cues[0])!.label).toBe('Renamed');
  expect(serverValues(state, ids.cues[1])?.f1).toBe('Theirs');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a cue and a color the team did not take yet are kept here, and never said to be lost (#5344)', async ({ page }) => {
  const { ids, state } = await teamBackend(page), calls = state.calls;
  state.fail = true;
  await addFrom(page, 'menu-add-osc');
  await expect.poll(() => state.calls).toBeGreaterThan(calls); await expect.poll(() => cueCount(page, ids.show)).toBe(4);
  await row(page, 'Beta').getByTestId('cue-menu').click();
  const color = page.getByTestId('cue-actions-menu').getByLabel('Cue highlight color');
  await color.fill('#ff8800'); await color.blur();
  await expect.poll(async () => (JSON.parse(await snapshot(page, ids.show)).cues as { id: string; accentColor?: string }[]).find(cue => cue.id === ids.cues[1])?.accentColor).toBe('#ff8800');
  await expect(page.getByText(/Nothing was added|color was not saved/)).toHaveCount(0);
  state.fail = false;
  await page.evaluate(async id => { await (await __noacgImport('/src/backend/teamProductions.ts')).flushTeamProduction(id); }, ids.show);
  await expect.poll(() => [state.doc?.cues?.length, state.doc?.cues?.find(cue => cue.id === ids.cues[1])?.accentColor]).toEqual([4, '#ff8800']);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('account pausing retains the last character and clears application history', async ({ page }) => {
  await page.addInitScript(() => { if (window.top === window) localStorage.setItem('spx-gfx-account', 'history-account'); });
  const ids = await seed(page);
  await expect(row(page, 'Alpha')).toBeVisible(); await duplicate(page); await select(page, 'Alpha');
  await page.getByTestId('cue-label').fill('Retain last character');
  await page.evaluate(async () => (await __noacgImport('/src/model/durableStore.ts')).setAccountAuthoringEnabled(false));
  await settleDurableWrites(page); const paused = await snapshot(page, ids.show);
  expect(JSON.parse(paused).cues[0].label).toBe('Retain last character');
  await key(page, 'Control+z'); await expectSlice(page, ids.show, paused);
  await page.evaluate(async () => (await __noacgImport('/src/model/durableStore.ts')).setAccountAuthoringEnabled(true));
  await key(page, 'Control+z'); await expectSlice(page, ids.show, paused);
});

test('retention bounds embedded assets and records actual heap separately from serialized bytes', async ({ page }) => {
  const ids = await seed(page), cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.collectGarbage'); const baseline = await cdp.send('Runtime.getHeapUsage');
  const retained = await page.evaluate(async id => {
    const m = await __noacgImport('/src/model/shows.ts'), h = await __noacgImport('/src/model/rundownHistory.ts');
    const history = new h.RundownHistory(), start = h.rundownSlice(m.loadShows().find(s => s.id === id)!);
    start.graphics[0].template.assets.push({ path: 'retained-asset.png', mime: 'image/png', data: 'a'.repeat(512 * 1024) });
    let before = start;
    for (let i = 0; i < 75; i++) { const next = structuredClone(before); next.cues[0].label = String(i); history.record(before, next, 'Edit cue'); before = next; }
    (window as unknown as { __measuredHistory: unknown }).__measuredHistory = history;
    return { entries: history.undo.length, bytes: history.bytes(), limit: history.byteLimit };
  }, ids.show);
  await cdp.send('HeapProfiler.collectGarbage'); const measured = await cdp.send('Runtime.getHeapUsage'); await cdp.detach();
  expect(retained.entries, 'embedded assets must also exercise the byte limit').toBeLessThan(50);
  expect(retained.entries).toBeGreaterThan(0); expect(retained.bytes).toBeLessThanOrEqual(retained.limit);
  const report = JSON.stringify({ ...retained, baselineHeap: baseline.usedSize, retainedHeap: measured.usedSize });
  console.log('History retention', report);
  await test.info().attach('history-retention.json', { body: report, contentType: 'application/json' });
});

// playout-workflow-simplification AC-12: a team production wears the same cloud chip. A save in
// flight is quiet "Syncing"; only one still unconfirmed a minute later turns amber, and a failed
// one shows at once.
test('the team production chip is quiet while a save is in flight, amber after a minute, and at once on failure', async ({ page }) => {
  await page.clock.install();
  const { state } = await teamBackend(page);
  const chip = page.getByTestId('sync-status');
  await expect(chip).toHaveText('Synced');
  await expect(chip).toHaveAttribute('data-tone', 'ok');
  let release!: () => void;
  state.hold = new Promise<void>((resolve) => { release = resolve; });
  try {
    await select(page, 'Alpha');
    await page.getByTestId('cue-label').fill('Held save');
    await page.getByTestId('cue-label').blur();
    await expect(chip).toHaveText('Syncing');
    await expect(chip).toHaveAttribute('data-tone', 'quiet');
    await page.clock.fastForward(45_000);
    await expect(chip).toHaveText('Syncing');
    await page.clock.fastForward(16_000);
    await expect(chip).toHaveText('Not synced');
    await expect(chip).toHaveAttribute('data-tone', 'warn');
  } finally { release(); }
  await expect(chip).toHaveText('Synced');
  // A refused save says so without waiting out the minute.
  state.fail = true;
  await page.getByTestId('cue-label').fill('Refused save');
  await page.getByTestId('cue-label').blur();
  await expect(chip).toHaveText('Not synced');
  await expect(chip).toHaveAttribute('data-tone', 'warn');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

/** A tracked owed edit renaming the first cue, and the start of its recovery's read made to fire
 *  `trigger` before the recovery decides (the Windows j-5318 sequence, PR #2573). */
async function owedRecoveryInterrupted(page: Page, trigger: 'switch' | 'flush', account: string) {
  const ids = await seed(page);
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  await page.evaluate(async ({ id, cueId, account, trigger }) => {
    const { durable } = await __noacgImport('/src/model/durableStore.ts');
    const { bindLibraryToAccount } = await __noacgImport('/src/backend/accountLibrary.ts');
    const key = 'spx-gfx-shows';
    const records = JSON.parse(durable.getItem(key)!) as Show[];
    const cue = records.find(record => record.id === id)!.cues!.find(cue => cue.id === cueId)!;
    const before = { label: cue.label, note: cue.note ?? null, values: cue.values };
    localStorage.setItem('spx-gfx-owed-cue-edits', JSON.stringify({ v: 1, shows: {
      [id]: { cueId, bases: [before], fields: { ...before, label: 'Owed at switch' },
        commit: { stream: '00000000-0000-4000-8000-000000000004', revision: 1 }, retired: true },
    } }));
    const original = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function(storedKey) {
      const request = original.call(this, storedKey);
      if (storedKey === key && this.transaction.mode === 'readwrite') {
        IDBObjectStore.prototype.get = original;
        request.addEventListener('success', () => {
          if (trigger === 'switch') void bindLibraryToAccount(account);
          else window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush'));
        }, { once: true });
      }
      return request;
    };
  }, { id: ids.show, cueId: ids.cues[0], account, trigger });
  return ids;
}
/** What the signed-out library holds for the cue, read from IndexedDB itself. */
const storedText = (page: Page, ids: { show: string; cues: string[] }) => page.evaluate(async ({ id, cueId }) => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('noacg-studio');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const records = await new Promise<Show[]>((resolve, reject) => {
      const request = db.transaction('kv', 'readonly').objectStore('kv').get('spx-gfx-shows');
      request.onsuccess = () => resolve(JSON.parse(request.result));
      request.onerror = () => reject(request.error);
    });
    const cue = records.find(show => show.id === id)!.cues!.find(cue => cue.id === cueId)!;
    return { label: cue.label, note: cue.note ?? null };
  } finally { db.close(); }
}, { id: ids.show, cueId: ids.cues[0] });
const storedSignedOutLabel = async (page: Page, ids: { show: string; cues: string[] }) => (await storedText(page, ids)).label;
const owedLabel = (page: Page, id: string) => page.evaluate(id => JSON.parse(localStorage.getItem('spx-gfx-owed-cue-edits') ?? '{}').shows?.[id]?.fields.label ?? null, id);

test('a cue recovery waiting on storage when an account switch starts leaves the old library alone (#2573)', async ({ page }) => {
  const account = '00000000-0000-4000-8000-000000000005';
  const ids = await owedRecoveryInterrupted(page, 'switch', account);
  await Promise.all([page.waitForEvent('load'), page.goto('/app#/production/' + ids.show)]);
  expect(await page.evaluate(() => localStorage.getItem('spx-gfx-account'))).toBe(account);
  expect(await storedSignedOutLabel(page, ids)).toBe('Alpha');
  expect(await owedLabel(page, ids.show)).toBe('Owed at switch');
});

test('an ordinary save request during a cue recovery lets the recovery land (#2573)', async ({ page }) => {
  const ids = await owedRecoveryInterrupted(page, 'flush', '');
  await page.goto('/app#/production/' + ids.show);
  await expect.poll(() => storedSignedOutLabel(page, ids)).toBe('Owed at switch');
  await expect.poll(() => owedLabel(page, ids.show)).toBe(null);
});

// The recovery's write is on its way to the disk and can no longer be stopped when a key is pressed
// and the page goes. The page that goes gets nothing more done: no storage, no answer (#2933).
test('text typed as a recovery commits and the page reloads is kept with the recovered text (#2933)', async ({ page }) => {
  const ids = await seed(page);
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  await page.evaluate(async ({ id, cueId }) => {
    const { durable } = await __noacgImport('/src/model/durableStore.ts');
    const records = JSON.parse(durable.getItem('spx-gfx-shows')!) as Show[];
    const cue = records.find(record => record.id === id)!.cues!.find(cue => cue.id === cueId)!;
    const before = { label: cue.label, note: cue.note ?? null, values: cue.values };
    localStorage.setItem('spx-gfx-owed-cue-edits', JSON.stringify({ v: 1, shows: {
      [id]: { cueId, bases: [before], fields: { ...before, note: 'Recovered note' },
        commit: { stream: '00000000-0000-4000-8000-000000000006', revision: 1 }, retired: true },
    } }));
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      const request = put.call(this, value, key);
      if (typeof key !== 'string' || !key.startsWith('__cue-draft-v1:')) return request;
      this.transaction.commit();
      IDBObjectStore.prototype.put = function() { throw new DOMException('The page is gone.', 'AbortError'); };
      const input = document.querySelector<HTMLInputElement>('[data-testid="cue-label"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Typed at the reload');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
      Storage.prototype.setItem = Storage.prototype.removeItem = () => {};
      document.documentElement.dataset.typedAtReload = '1';
      return request;
    };
  }, { id: ids.show, cueId: ids.cues[0] });
  await page.goto('/app#/production/' + ids.show);
  await expect(page.locator('html[data-typed-at-reload]')).toBeAttached();
  await expect.poll(() => storedText(page, ids)).toEqual({ label: 'Alpha', note: 'Recovered note' });
  await page.reload();
  await expect(row(page, 'Typed at the reload')).toBeVisible();
  await expect.poll(() => storedText(page, ids)).toEqual({ label: 'Typed at the reload', note: 'Recovered note' });
  await expect.poll(() => owedLabel(page, ids.show)).toBe(null);
});

test('Undo after New game brings the scores back on air and in the cue, once the edits made since are undone', async ({ page }) => {
  await page.goto('/app');
  await dropSvg(page, SCORE_SVG);
  await intoProduction(page, 'Four teams', 'Four teams night');
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe').locator('body');
  await page.getByTestId('cue-action-score1').click();
  await expect(air).toContainText(/KETUT\s*1/);
  await page.getByTestId('cue-action-newGame').click();
  await expect(air).toContainText(/KETUT\s*0/);
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('0');
  await row(page, 'Four teams').first().getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(row(page, 'Four teams copy')).toBeVisible();

  // Twice at once: the edit first, then New game, never an edit before it.
  await key(page, 'Control+z');
  await page.keyboard.press('Control+z');
  await expect(row(page, 'Four teams copy')).toHaveCount(0);
  await expect(air).toContainText(/KETUT\s*1/);
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('1');
  await expect(page.getByText('✓ Undid: New game')).toBeVisible();

  // Pressed at once after New game, with an older edit behind it: still New game's.
  await row(page, 'Four teams').first().getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(row(page, 'Four teams copy')).toBeVisible();
  await row(page, 'Four teams').first().click();
  await page.getByTestId('cue-action-newGame').click();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('1');
  await expect(air).toContainText(/KETUT\s*1/);
  await expect(row(page, 'Four teams copy')).toBeVisible();
});

/** A production with one score cue, taken: its goal button puts KETUT's figure on air and into the cue. */
async function scoreOnAir(page: Page) {
  await page.goto('/app');
  await dropSvg(page, SCORE_SVG);
  await intoProduction(page, 'Four teams', 'Four teams night');
  await settleDurableWrites(page);
  const ids = await page.evaluate(async () => {
    const show = (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.name === 'Four teams night')!;
    return { show: show.id, cues: show.cues!.map(c => c.id) };
  });
  return ids;
}
const air = (page: Page) => page.frameLocator('[data-testid="program-stage"] iframe').locator('body');
/** `count` goals, each on air before the next; the cue holds the last one. */
async function goals(page: Page, from: number, count = 1) {
  for (let score = from + 1; score <= from + count; score++) {
    await page.getByTestId('cue-action-score1').click();
    await expect(air(page)).toContainText(new RegExp(`KETUT\\s*${score}\\b`));
  }
  await expect(page.getByTestId('cue-field-f2')).toHaveValue(String(from + count));
}
const elsewhere = (page: Page) => page.getByTestId('rundown-note').filter({ hasText: 'changed elsewhere' });
/** What the store holds of the score cue: its name and KETUT's figure. */
const stored = async (page: Page, ids: { show: string; cues: string[] }) => {
  await settleDurableWrites(page);
  return page.evaluate(async ids => {
    const cue = (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === ids.show)!.cues!.find(c => c.id === ids.cues[0])!;
    return [cue.label, cue.values.f2];
  }, ids);
};

test('goals keep the undo history: Undo and Redo go on over them and never move the score (#4592)', async ({ page }) => {
  const ids = await scoreOnAir(page);
  await page.getByTestId('verb-take').click();
  await goals(page, 0);
  await duplicate(page, 'Four teams'); await select(page, 'Four teams');
  await goals(page, 1, 2);
  await expect(elsewhere(page)).toHaveCount(0);
  await key(page, 'Control+z');
  await expect(row(page, 'Four teams copy')).toHaveCount(0);
  await goals(page, 3);
  await key(page, 'Control+y');
  await expect(row(page, 'Four teams copy')).toBeVisible();
  await select(page, 'Four teams');
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('4');
  await expect(air(page)).toContainText(/KETUT\s*4/);

  // Typed in the score cue with a goal at once after it: one Undo takes the name back, the goal stays.
  await page.getByTestId('cue-label').fill('Semi final');
  await goals(page, 4);
  await expect(page.getByTestId('cue-label')).toHaveValue('Semi final');
  await expect.poll(() => stored(page, ids)).toEqual(['Semi final', '5']);
  await key(page, 'Control+z');
  await expect.poll(() => stored(page, ids)).toEqual(['Four teams', '5']);
  await expect(air(page)).toContainText(/KETUT\s*5/);
  await expect(elsewhere(page)).toHaveCount(0);

  // Typed, a goal and a reload at once: both are kept.
  await page.getByTestId('cue-label').fill('Final');
  await page.getByTestId('cue-action-score1').click();
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('6');
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect.poll(() => stored(page, ids)).toEqual(['Final', '6']);
});

test('a change made elsewhere before or after a goal still ends the undo history (#4592)', async ({ page }) => {
  const ids = await scoreOnAir(page);
  await page.getByTestId('verb-take').click();
  await goals(page, 0);
  for (const [first, score] of [[true, 1], [false, 2]] as const) {
    await duplicate(page, 'Four teams'); await select(page, 'Four teams');
    const rename = () => page.evaluate(async ([id, label]) => {
      const m = await __noacgImport('/src/model/shows.ts');
      const copy = m.loadShows().find(s => s.id === id)!.cues!.find(c => c.label === 'Four teams copy')!;
      m.updateShowCue(id, copy.id, { label });
    }, [ids.show, `Theirs ${score}`] as const);
    if (first) await rename();
    await goals(page, score);
    if (!first) await rename();
    await expect(elsewhere(page)).toBeVisible();
    await key(page, 'Control+z');
    await expect(row(page, `Theirs ${score}`)).toBeVisible();
    await expect.poll(() => stored(page, ids)).toEqual(['Four teams', String(score + 1)]);
  }
});

test('team: goals while a save or an Undo is on its way keep the history and the score (#4592)', async ({ page }) => {
  const { state } = await teamBackend(page, false, scoreOnAir);
  const server = () => state.doc!.cues!.map(cue => `${cue.label} ${cue.values.f2}`);
  /** `act` while the server holds its answers. */
  const slowly = async (act: () => Promise<void>) => {
    let release!: () => void;
    const calls = state.calls;
    state.hold = new Promise<void>(resolve => { release = resolve; });
    try { await act(); await expect.poll(() => state.calls).toBeGreaterThan(calls); } finally { release(); state.hold = null; }
  };
  await page.getByTestId('verb-take').click();
  await goals(page, 0);
  await synced(page);
  await slowly(async () => {
    await page.getByTestId('cue-label').fill('Semi final');
    await parkFocusOffControls(page);
    await expect(row(page, 'Semi final')).toBeVisible();
    await goals(page, 1);
  });
  await expect.poll(server).toEqual(['Semi final 2']);
  await synced(page);
  const calls = state.calls;
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  await key(page, 'Control+z');
  await expect.poll(() => state.calls, { message: 'the Undo is out' }).toBeGreaterThan(calls);
  await goals(page, 2);
  release(); state.hold = null;
  await expect.poll(server).toEqual(['Four teams 3']);
  await synced(page);
  // Redo right after a goal waits for the goal's save.
  await goals(page, 3);
  await key(page, 'Control+y');
  await expect.poll(server).toEqual(['Semi final 4']);
  await expect(page.getByTestId('cue-field-f2')).toHaveValue('4');
  await expect(air(page)).toContainText(/KETUT\s*4/);
  // Typing begun while the Undo waits for the goal's save is kept, and the Undo asks to be pressed again.
  await synced(page);
  await slowly(async () => {
    await goals(page, 4);
    await key(page, 'Control+z');
    await page.getByTestId('cue-label').fill('Final');
  });
  await expect(page.getByTestId('rundown-note')).toContainText('Press Undo again');
  await expect(page.getByTestId('cue-label')).toHaveValue('Final');
  await expect.poll(server).toEqual(['Final 5']);
  await expect(elsewhere(page)).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

/** The first cue's graphic with a ranking for its f0: Ann, Bo and Cy by their points. */
async function ranking(page: Page, ids: { show: string; cues: string[] }, state?: { doc: Show | null }, advance?: () => void) {
  const make = (show: Show, cueId: string) => {
    const cue = show.cues!.find(c => c.id === cueId)!, graphic = show.graphics.find(g => g.id === cue.sourceId)!;
    const rule = JSON.stringify({ by: [{ column: 'Points', top: 'high' }] });
    graphic.template.html = graphic.template.html.replace('id="f0"', `id="f0" data-order='${rule}'`);
    graphic.template.fields = graphic.template.fields.map(f => (f.field === 'f0' ? { ...f, ftype: 'textarea', title: 'Table (team | points)' } : f));
    graphic.savedAt = graphic.designAt = new Date().toISOString(); // another design, so the page reads it anew
    cue.values = { ...cue.values, f0: 'Ann | 9\nBo | 6\nCy | 3' };
    return show;
  };
  if (state) { state.doc = make(structuredClone(state.doc!), ids.cues[0]); advance!(); await synced(page); }
  else await page.evaluate(async ([id, cueId, source]) => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.upsertShow((new Function(`return ${source}`)() as typeof make)(structuredClone(m.loadShows().find(s => s.id === id)!), cueId));
  }, [ids.show, ids.cues[0], make.toString()] as const);
  await settleDurableWrites(page);
  await select(page, 'Alpha');
  await expect(page.getByTestId('cue-field-f0-order')).toBeChecked();
}
/** The presses kept in the browser that no tab has seen land. */
const waiting = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('noacg-fixed-order:'))
  .map(k => JSON.parse(localStorage.getItem(k)!)).filter(press => !press.landedAt).map(press => press.byHand as boolean));
const synced = (page: Page) => page.evaluate(async () => (await __noacgImport('/src/backend/teamProductions.ts')).refreshTeams());
/** The page knows that the server has its edits. Until then a reload sends them once more, and a teammate who sets back exactly what was there before is not seen. */
const saved = (page: Page, show: string) => expect.poll(() => page.evaluate(async id => (await __noacgImport('/src/backend/teamProductions.ts')).teamEditOwed(id), show)).toBe(false);
const teams = (page: Page) => page.getByTestId('cue-field-f0').locator('tbody tr td:first-child input').evaluateAll(all => all.map(one => (one as HTMLInputElement).value).filter(Boolean));
const points = (page: Page, r: number) => page.getByTestId('cue-field-f0').getByLabel(`Points, row ${r}`, { exact: true });

test('a list ordered by hand on another device keeps its order here, also while its cue is typed in (#4568)', async ({ page }) => {
  const { ids, state, advance } = await teamBackend(page);
  await ranking(page, ids, state, advance);
  const tick = page.getByTestId('cue-field-f0-order'), cue = () => state.doc!.cues!.find(c => c.id === ids.cues[0])!;
  const teammate = async (change: object) => {
    state.doc = { ...state.doc!, cues: state.doc!.cues!.map(c => (c.id === ids.cues[0] ? { ...c, ...change } : c)) };
    advance(); await synced(page);
  };
  // A name being typed is kept beside the teammate's choice.
  await page.getByTestId('cue-label').fill('Alpha league');
  await teammate({ handOrdered: ['f0'] });
  await expect(tick).not.toBeChecked();
  await points(page, 3).fill('12');
  await points(page, 1).click();
  expect(await teams(page)).toEqual(['Ann', 'Bo', 'Cy']);
  await parkFocusOffControls(page);
  await expect.poll(() => [cue().label, cue().handOrdered, cue().values.f0]).toEqual(['Alpha league', ['f0'], 'Ann | 9\nBo | 6\nCy | 12']);

  // Ticked here, the teammate's record orders itself again; unticked, it does not.
  await tick.click();
  await expect(tick).toBeChecked();
  expect(await teams(page)).toEqual(['Cy', 'Ann', 'Bo']);
  await expect.poll(() => ['handOrdered' in cue(), cue().values.f0]).toEqual([false, 'Cy | 12\nAnn | 9\nBo | 6']);
  await tick.click();
  await expect.poll(() => cue().handOrdered).toEqual(['f0']);
  // The teammate ticks it, with this browser having chosen last: the cue is right.
  await expect.poll(() => waiting(page)).toEqual([]);
  await teammate({ handOrdered: undefined });
  await expect(tick).toBeChecked();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('the choice to order by hand is undone after the move it belongs to, and outlives a reload (#4568)', async ({ page }) => {
  const ids = await seed(page);
  await ranking(page, ids);
  const tick = page.getByTestId('cue-field-f0-order');
  const stored = () => page.evaluate(async ([id, cueId]) => {
    const cue = (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!.cues!.find(c => c.id === cueId)!;
    return [cue.values.f0.split('\n').map(l => l[0]).join(''), cue.handOrdered ?? null];
  }, [ids.show, ids.cues[0]] as const);
  await page.getByTestId('cue-field-f0').getByLabel('Move row 3 up').click();
  await expect(tick).not.toBeChecked();
  await expect.poll(stored).toEqual(['ACB', ['f0']]);
  await key(page, 'Control+z');
  await expect.poll(stored).toEqual(['ABC', ['f0']]);
  await expect(tick).not.toBeChecked();
  await key(page, 'Control+z');
  await expect.poll(stored).toEqual(['ABC', null]);
  await expect(tick).toBeChecked();
  await key(page, 'Control+y');
  await expect(tick).not.toBeChecked();
  await expect.poll(stored).toEqual(['ABC', ['f0']]);
  await tick.click();
  await expect.poll(stored).toEqual(['ABC', null]);

  // A third press on a heading puts back the list and the choice.
  const team = page.getByTestId('cue-field-f0').getByRole('button', { name: 'Team', exact: true });
  for (let press = 0; press < 3; press++) await team.click();
  await expect(tick).toBeChecked();
  await settleDurableWrites(page);
  await expect.poll(stored).toEqual(['ABC', null]);

  // Unticked, typed in at once and reloaded: both are there.
  await tick.click();
  await points(page, 3).fill('20');
  await page.reload();
  await select(page, 'Alpha');
  await expect(points(page, 3)).toHaveValue('20');
  await expect(tick).not.toBeChecked();
  await expect.poll(stored).toEqual(['ABC', ['f0']]);

  // A save that storage refuses leaves the box as it was pressed, and it is saved when the cue is opened again.
  await settleDurableWrites(page);
  await points(page, 3).fill('1');
  await parkFocusOffControls(page);
  await settleDurableWrites(page);
  await tick.click();
  await expect.poll(stored).toEqual(['ABC', null]);
  await settleDurableWrites(page);
  await failNextPut(page);
  await tick.click();
  await expect(page.getByTestId('rundown-note')).toContainText('storage is full');
  await expect(tick).not.toBeChecked();
  await select(page, 'Beta');
  await select(page, 'Alpha');
  await expect(tick).not.toBeChecked();
  await expect.poll(stored).toEqual(['ABC', ['f0']]);
});

test('a choice this browser kept before cues held it goes to the cue once (#4568)', async ({ page }) => {
  const ids = await seed(page);
  await ranking(page, ids);
  const kept = `noacg-fixed-order:${ids.cues[0]}:f0`;
  await page.evaluate(k => localStorage.setItem(k, '1'), kept);
  await page.reload();
  await select(page, 'Alpha');
  await expect(page.getByTestId('cue-field-f0-order')).not.toBeChecked();
  await expect.poll(() => page.evaluate(async ([id, k]) => [
    (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!.cues![0].handOrdered, localStorage.getItem(k),
  ], [ids.show, kept] as const)).toEqual([['f0'], null]);
});

test('another tab of the browser keeps to a choice that landed until its own cue says so (#4568)', async ({ page, context }) => {
  const { ids, state, advance, join } = await teamBackend(page);
  await ranking(page, ids, state, advance);
  const cue = () => state.doc!.cues!.find(c => c.id === ids.cues[0])!;
  const other = await context.newPage();
  await join(other);
  await other.goto(`/app#/operate/${ids.show}`);
  // Asked for by nothing but the test, the other tab reads the server's newer record only at the end.
  const box = other.getByTestId('operate-text'), theirs = box.getByTestId('operate-field-f0-order');
  await expect(theirs).toBeChecked();
  let blocked = true;
  await other.route('**/rest/v1/team_productions**', route => (blocked ? route.abort() : route.fallback()));

  // Three presses while the first save is out end where they began.
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  const tick = page.getByTestId('cue-field-f0-order');
  const team = page.getByTestId('cue-field-f0').getByRole('button', { name: 'Team', exact: true });
  for (let press = 0; press < 3; press++) await team.click();
  await expect(tick).toBeChecked();
  release(); state.hold = null;
  await expect.poll(() => waiting(page), { timeout: 15_000 }).toEqual([]);
  await expect(tick).toBeChecked();
  expect('handOrdered' in cue()).toBe(false);

  await tick.click();
  await expect.poll(() => cue().handOrdered).toEqual(['f0']);
  await expect.poll(() => waiting(page)).toEqual([]);
  await expect(theirs).not.toBeChecked();
  await other.waitForTimeout(500);
  await expect(theirs).not.toBeChecked();
  const at = (cell: string) => box.getByLabel(cell, { exact: true });
  await at('Points, row 3').fill('12');
  await at('Points, row 1').click();
  await expect(at('Team, row 1')).toHaveValue('Ann');

  // Ticked again before the other tab has read the first choice, while its save is out: the press is kept.
  state.hold = new Promise<void>(resolve => { release = resolve; });
  await tick.click();
  await expect(tick).toBeChecked();
  await other.waitForTimeout(500);
  expect(await waiting(page)).toEqual([false]);
  release(); state.hold = null;
  blocked = false;
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await other.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a choice that landed hides no later one, in another tab and after a reload (#4568)', async ({ page, context }) => {
  const { ids, state, advance, join } = await teamBackend(page);
  await ranking(page, ids, state, advance);
  const cue = () => state.doc!.cues!.find(c => c.id === ids.cues[0])!, tick = page.getByTestId('cue-field-f0-order');
  const teammate = async (handOrdered: string[] | undefined, tab: Page) => {
    await saved(page, ids.show);
    state.doc = { ...state.doc!, cues: state.doc!.cues!.map(c => (c.id === ids.cues[0] ? { ...c, handOrdered } : c)) };
    advance(); await synced(tab);
  };
  // Unticked, reloaded, ticked by a teammate: the tick stands, also once the cue is opened again.
  await tick.click();
  await expect.poll(() => cue().handOrdered).toEqual(['f0']);
  await saved(page, ids.show);
  await page.reload();
  await select(page, 'Alpha');
  await expect(tick).not.toBeChecked();
  await expect.poll(() => waiting(page)).toEqual([]);
  await teammate(undefined, page);
  await expect(tick).toBeChecked();
  await select(page, 'Beta');
  await select(page, 'Alpha');
  await expect(tick).toBeChecked();
  await page.waitForTimeout(500);
  expect(cue().handOrdered).toBeUndefined();

  // Unticked, another cue opened before the save has landed, and ticked by a teammate since.
  let release!: () => void;
  state.hold = new Promise<void>(resolve => { release = resolve; });
  await tick.click();
  await select(page, 'Beta');
  release(); state.hold = null;
  await expect.poll(() => cue().handOrdered).toEqual(['f0']);
  await expect.poll(() => waiting(page)).toEqual([]);
  await teammate(undefined, page);
  await select(page, 'Alpha');
  await expect(tick).toBeChecked();
  await page.waitForTimeout(500);
  expect(cue().handOrdered).toBeUndefined();

  // By hand; ticked here while the other tab shows another cue, then by hand again: so it opens there.
  await tick.click();
  await expect.poll(() => cue().handOrdered).toEqual(['f0']);
  const other = await context.newPage();
  await join(other);
  await other.goto(`/app#/production/${ids.show}`);
  await select(other, 'Beta');
  await tick.click();
  await expect.poll(() => cue().handOrdered).toBeUndefined();
  await synced(other);
  await expect.poll(() => waiting(page)).toEqual([]);
  await teammate(['f0'], page);
  await synced(other);
  await other.evaluate(() => { const late = Date.now() + 21_000; Date.now = () => late; });
  await select(other, 'Alpha');
  await expect(other.getByTestId('cue-field-f0-order')).not.toBeChecked();
  await expect(tick).not.toBeChecked();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await other.unrouteAll({ behavior: 'ignoreErrors' });
});

/** Type into the box `typed` names and leave for `hash` in the same moment, before the idle save. */
/** Types into the first field and hides the page in the same task, before any idle save; `reload`: and leaves it. */
const typeAndHide = (page: Page, text: string, reload = false) => page.evaluate(({ text, reload }) => {
  const box = document.querySelector<HTMLInputElement>('[data-testid="cue-field-f0"]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text);
  box.dispatchEvent(new Event('input', { bubbles: true }));
  if (reload) location.reload();
  else {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  }
}, { text, reload });
const typeAndGo = (page: Page, typed: { testid: string; text: string }, hash: string) => page.evaluate(({ typed, hash }) => {
  const box = document.querySelector<HTMLInputElement>(`[data-testid="${typed.testid}"]`)!;
  box.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, typed.text);
  box.dispatchEvent(new Event('input', { bubbles: true }));
  window.location.hash = hash;
}, { typed, hash });
const storedCue = (page: Page, ids: { show: string; cues: string[] }) => page.evaluate(async ids =>
  (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === ids.show)!.cues!.find(c => c.id === ids.cues[0])!, ids);

test('text typed just before the page changes is what the next page shows, takes and saves over (#4609)', async ({ page }) => {
  const ids = await seed(page);
  await select(page, 'Alpha');
  await expect(page.getByTestId('cue-field-f0')).not.toHaveValue('Typed and gone');
  await typeAndGo(page, { testid: 'cue-field-f0', text: 'Typed and gone' }, `#/operate/${ids.show}`);

  const cue = page.getByTestId('dock-cue').filter({ hasText: 'Alpha' });
  const box = (field: string) => page.getByTestId('operate-text').getByTestId(`operate-field-${field}`);
  await cue.getByTestId('dock-cue-select').click();
  await expect(box('f0')).toHaveValue('Typed and gone');
  expect((await storedCue(page, ids)).values.f0).toBe('Typed and gone');
  await cue.getByTestId('dock-take').click();
  await expect(page.locator('[data-testid="operate"] iframe[title="Guests"]').last().contentFrame().locator('body')).toContainText('Typed and gone');

  // Typing goes on over it, and back to the production page the same way.
  await typeAndGo(page, { testid: 'operate-field-f1', text: 'And the second' }, `#/production/${ids.show}`);
  await select(page, 'Alpha');
  await expect(page.getByTestId('cue-field-f0')).toHaveValue('Typed and gone');
  await expect(page.getByTestId('cue-field-f1')).toHaveValue('And the second');
  expect((await storedCue(page, ids)).values).toMatchObject({ f0: 'Typed and gone', f1: 'And the second' });
  await expect(page.getByTestId('rundown-note')).toHaveCount(0);

  await typeAndGo(page, { testid: 'cue-label', text: 'Renamed and gone' }, `#/dock/${ids.show}`);
  await expect(page.getByTestId('dock-cue').filter({ hasText: 'Renamed and gone' })).toBeVisible();
});

test('a team production\'s text typed just before the page changes is there too, and an older owed edit is not put over it (#4609)', async ({ page }) => {
  const { ids, state } = await teamBackend(page);
  await select(page, 'Alpha');
  const kept = () => page.evaluate(async id => {
    const { libraryInUse } = await __noacgImport('/src/model/durableStore.ts');
    return JSON.parse(localStorage.getItem('spx-gfx-owed-cue-edits@' + libraryInUse()) ?? '{}').shows?.[id]?.fields.values.f0 ?? null;
  }, ids.show);
  // The second page is Operate, whose edit is typed as the production page opens again.
  await typeAndGo(page, { testid: 'cue-field-f0', text: 'Typed first' }, `#/operate/${ids.show}`);
  await page.getByTestId('dock-cue').filter({ hasText: 'Alpha' }).getByTestId('dock-cue-select').click();
  await expect(page.getByTestId('operate-field-f0')).toHaveValue('Typed first');
  const server = () => state.doc?.cues?.find(c => c.id === ids.cues[0])?.values.f0;
  await expect.poll(server).toBe('Typed first');
  // An edit a page of this production left owed over the text there now, as after a save that never landed.
  await page.evaluate(async ({ show, cue }) => {
    const { libraryInUse } = await __noacgImport('/src/model/durableStore.ts');
    const text = { label: cue.label, note: cue.note ?? null, values: cue.values };
    (await __noacgImport('/src/model/owedCueEdit.ts')).keepOwedCueEdit(show, { cueId: cue.id, bases: [text], fields: { ...text, values: { ...text.values, f0: 'Older owed text' } } }, libraryInUse());
  }, { show: ids.show, cue: await storedCue(page, ids) });
  expect(await kept()).toBe('Older owed text');

  // Every notice the page shows on the way counts, one that goes again at once too.
  const notices = await page.evaluateHandle(() => {
    const seen = new Set<string>();
    new MutationObserver(() => { const note = document.querySelector('[data-testid="rundown-note"]')?.textContent; if (note) seen.add(note); })
      .observe(document.body, { subtree: true, childList: true, characterData: true });
    return seen;
  });
  await typeAndGo(page, { testid: 'operate-field-f0', text: 'Newest text' }, `#/production/${ids.show}`);
  await select(page, 'Alpha');
  await expect(page.getByTestId('cue-field-f0')).toHaveValue('Newest text');
  await expect.poll(kept, 'the older edit is let go, not offered').toBeNull();
  await expect.poll(server).toBe('Newest text');
  expect(await notices.evaluate(seen => [...seen])).toEqual([]);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a delete that waited for a slow team save asks when it would now take the clip off air (#4924)', async ({ page }) => {
  await seedSettings(page); const fake = await fakeBridge(page);
  const { state } = await teamBackend(page, true); await expect(row(page, 'GAMMA')).toBeVisible();
  await duplicate(page, 'Alpha');
  let release = () => {}; state.hold = new Promise<void>(resolve => { release = resolve; });
  // The first delete is being saved, and the second waits behind it with its clip off air.
  await select(page, 'Alpha copy'); await key(page, 'Delete');
  await select(page, 'GAMMA'); await key(page, 'Delete');
  await expect(row(page, 'GAMMA')).toHaveCount(1);
  await page.keyboard.press('Space'); await shownOn(page, 'GAMMA');
  release(); state.hold = null;
  await expect(page.getByTestId('removal-ask')).toContainText('“GAMMA” is on air.');
  await expect(row(page, 'GAMMA')).toHaveCount(1);
  await page.getByTestId('removal-yes').click(); await expect(row(page, 'GAMMA')).toHaveCount(0);
  expect(fake.actions.map(a => a.verb)).toEqual(['take', 'out']);
});

test('a delete that waited for a slow team save never takes the place of a newer question (#4924)', async ({ page }) => {
  await seedSettings(page); const fake = await fakeBridge(page);
  const { state } = await teamBackend(page, true, async page => {
    const ids = await seed(page, true);
    await page.evaluate(async id => { (await __noacgImport('/src/model/shows.ts')).addPlayoutItem(id, { adapter: 'casparcg', kind: 'media', name: 'DELTA', mediaKind: 'movie', channel: 2, layer: 11, frames: 250, fps: 25 }); }, ids.show);
    await settleDurableWrites(page); return ids;
  });
  await select(page, 'DELTA'); await key(page, 'Space'); await shownOn(page, 'DELTA');
  await duplicate(page, 'Alpha');
  let release = () => {}; state.hold = new Promise<void>(resolve => { release = resolve; });
  await select(page, 'Alpha copy'); await key(page, 'Delete');
  await select(page, 'GAMMA'); await key(page, 'Delete');
  await page.keyboard.press('Space'); await shownOn(page, 'GAMMA');
  await select(page, 'DELTA'); await key(page, 'Delete');
  await expect(page.getByTestId('removal-ask')).toContainText('“DELTA” is on air.');
  const calls = state.calls;
  release(); state.hold = null;
  // GAMMA's own delete comes round now, finds it on air, and leaves both the question and its cue alone.
  await settleDurableWrites(page); await page.waitForTimeout(1_000);
  expect(state.calls).toBe(calls);
  await expect(page.getByTestId('removal-ask')).toContainText('“DELTA” is on air.');
  await page.getByTestId('removal-yes').click(); await expect(row(page, 'DELTA')).toHaveCount(0);
  await expect(row(page, 'GAMMA')).toHaveClass(ON_AIR);
  expect(fake.actions.map(a => a.verb)).toEqual(['take', 'take', 'out']);
});
