// runs on: dev server - swaps src/backend/config.ts over the network to stand in a backend
// covers: src/components/home/useRundownAuthoring.ts
//
// Two rundown authoring rules no rendered flow reaches (#1633), pinned on the hook's own handlers
// with a fake page around them:
// - a refresh that answers after the page moved to another production or account writes nothing,
//   neither the rundown it read nor its note;
// - an authoring write lands the cue being typed first, so the history entry it records holds it.
import { test, expect, type Page } from '@playwright/test';

const owner = '00000000-0000-4000-8000-000000000001';

/** A signed-in personal account over a cloud that answers every read with nothing, or fails. */
async function signedIn(page: Page) {
  const user = { id: owner, aud: 'authenticated', role: 'authenticated', email: 'authoring@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const token = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: owner, exp: expires, role: 'authenticated' })).toString('base64url')}.test`;
  await page.route('**/src/backend/config.ts*', route => route.fulfill({ contentType: 'text/javascript', body: "export function loadBackendConfig(){return {url:'https://cloudmock.invalid',anonKey:'test-public-key'}};export function isBackendConfigured(){return true}" }));
  await page.addInitScript(({ user, token, expires }) => {
    if (window.top !== window) return;
    localStorage.setItem('spx-gfx-account', user.id);
    localStorage.setItem('sb-cloudmock-auth-token', JSON.stringify({ access_token: token, refresh_token: 'test-refresh', expires_in: 3600, expires_at: expires, token_type: 'bearer', user }));
  }, { user, token, expires });
  const cloud = { fail: false };
  await page.route('https://cloudmock.invalid/**', route => {
    const respond = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (new URL(route.request().url()).pathname === '/auth/v1/user') return respond(user);
    if (cloud.fail) return respond({ message: 'Injected cloud read failure', code: 'XX000' }, 503);
    return respond([]);
  });
  await page.goto('/app#/home');
  await expect.poll(async () => page.evaluate(async () => (await __noacgImport('/src/backend/syncController.ts')).getSyncState().phase), { timeout: 20000 }).toBe('synced');
  return cloud;
}

type Switch = 'none' | 'production' | 'account';

/** Start a refresh of production p1, move the page per `to` while it is in flight, then let it
 *  finish. What it wrote: how many rundowns it set and the notes it said. */
function refresh(page: Page, to: Switch) {
  return page.evaluate(async ({ to, owner }) => {
    const { rundownActions } = await __noacgImport('/src/components/home/useRundownAuthoring.ts');
    const none = () => {};
    let release = none;
    const held = new Promise<void>(resolve => { release = resolve; });
    const wrote = { rundowns: 0, notes: [] as string[] };
    const state = {
      rangeIds: [], setRangeIds: none, rangeEnd: null, setRangeEnd: none, clip: null, setClip: none, pendingClip: { current: null },
      rundownNote: null, setRundownNote: (note: string | null) => { if (note) wrote.notes.push(note); }, rundownFeedback: { current: null },
      refreshingRundown: false, setRefreshingRundown: none, refreshingId: { current: null as string | null }, pageOwner: { current: { id: 'p1', userId: owner as string | undefined } },
    };
    const io = {
      id: 'p1', show: { id: 'p1', name: 'P1', graphics: [], cues: [] }, setShows: () => { wrote.rundowns++; }, setNote: none, setDraft: none,
      history: { settle: () => held, write: () => Promise.resolve(true) }, flush: () => Promise.resolve(true), draftOwner: { current: 'p1' },
      backendConfigured: true, user: { id: owner }, openSignIn: none,
    };
    const running = rundownActions(state as never, io as never).refreshRundown();
    if (to === 'production') state.pageOwner.current = { id: 'p2', userId: owner };
    if (to === 'account') state.pageOwner.current = { id: 'p1', userId: '00000000-0000-4000-8000-000000000002' };
    release();
    await running;
    return wrote;
  }, { to, owner });
}

test('a refresh that answers after the page moved to another production or account writes nothing into it', async ({ page }) => {
  const cloud = await signedIn(page);
  expect(await refresh(page, 'none'), 'the page still on p1 takes the refreshed rundown')
    .toEqual({ rundowns: 1, notes: ['Refreshing rundown…', 'Rundown refreshed from cloud.'] });
  for (const to of ['production', 'account'] as const)
    expect(await refresh(page, to), `after a ${to} switch`).toEqual({ rundowns: 0, notes: ['Refreshing rundown…'] });

  cloud.fail = true;
  const failed = await refresh(page, 'none');
  expect(failed.rundowns).toBe(0);
  expect(failed.notes[1], 'the page still on p1 is told the refresh failed').toMatch(/^Refresh failed: /);
  for (const to of ['production', 'account'] as const)
    expect(await refresh(page, to), `a failure after a ${to} switch`).toEqual({ rundowns: 0, notes: ['Refreshing rundown…'] });
});

test('an authoring write lands the cue being typed before its history entry, and stops when it does not land', async ({ page }) => {
  await page.goto('/app#/home');
  const order = await page.evaluate(async () => {
    const { rundownActions } = await __noacgImport('/src/components/home/useRundownAuthoring.ts');
    const none = () => {};
    const run = async (lands: boolean) => {
      const steps: string[] = [];
      let land = (_ok: boolean) => {};
      const typed = new Promise<boolean>(resolve => { land = resolve; });
      const state = {
        rangeIds: [], setRangeIds: none, rangeEnd: null, setRangeEnd: none, clip: null, setClip: none, pendingClip: { current: null },
        rundownNote: null, setRundownNote: none, rundownFeedback: { current: null }, refreshingRundown: false, setRefreshingRundown: none,
        refreshingId: { current: null }, pageOwner: { current: { id: 'p1', userId: undefined } },
      };
      const io = {
        id: 'p1', show: { id: 'p1', name: 'P1', graphics: [], cues: [] }, setShows: none, setNote: none, setDraft: none, draftOwner: { current: 'p1' },
        flush: () => { steps.push('flush'); return typed.then(ok => { steps.push(ok ? 'typed cue landed' : 'typed cue refused'); return ok; }); },
        history: { settle: () => Promise.resolve(), write: () => { steps.push('history.write'); return Promise.resolve(true); } },
      };
      const writing = rundownActions(state as never, io as never).writeRundown(() => ({ shows: [], error: null }), 'Move cues');
      await Promise.resolve();
      land(lands);
      return { steps, saved: await writing };
    };
    return { landed: await run(true), refused: await run(false) };
  });
  expect(order.landed).toEqual({ steps: ['flush', 'typed cue landed', 'history.write'], saved: true });
  expect(order.refused).toEqual({ steps: ['flush', 'typed cue refused'], saved: false });
});
