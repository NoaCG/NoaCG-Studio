// covers: src/components/OgrafSettings.tsx, src/components/home/{OgrafCueEditor,PlayoutItemPicker,TypedForm}.tsx
// covers: src/components/{PlayoutSettingsDialog,PlayoutSettingsPanel}.tsx
// covers: src/control/{ografSetup,ografCues,ografVerbs,ografTally,ografForm}.ts, src/model/{ografItem,ografTyped}.ts
// covers: src/control/{playoutLink,serverPlayout,playoutProtocol}.ts
//
// OGRAF CUES (docs/BRIDGE.md §3a, docs/work-specs/bridge-ograf-cues): the real Bridge against a fake
// OGraf server. First every verb's exact Server API request, then the page itself over the same Bridge:
// Settings, the picker, the cue editor and the rundown. Nothing under cli/ selects a spec by itself, so
// this one stays in the focus set: the browser-to-Bridge-to-server proof runs in the merge gate.
// focus

import { test, expect, type Page, type TestInfo } from '@playwright/test';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { casparcgAdapter } from '../cli/src/playout/adapters/casparcg.ts';
import { createOgrafAdapter } from '../cli/src/playout/adapters/ograf.ts';
import { createVmixAdapter } from '../cli/src/playout/adapters/vmix.ts';
import { createVmixMedia } from '../cli/src/playout/vmixMedia.ts';
import { createBridgeServer } from '../cli/src/playout/server.ts';
import { fakeCasparServer } from '../cli/test/_fakeCasparServer.mjs';
import { startFakeVmix } from '../cli/test/_fakeVmix.mjs';
import { startFakeOgrafServer } from './fixtures/ograf-server/server.mjs';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { evaluateInPage } from './_evaluate';
import { parkFocusOffControls } from './_keys';

// NoaCG Bridge as an OGraf CLIENT (docs/BRIDGE.md §3a, https://github.com/NoaCG/NoaCG-Studio/issues/790).
// The REAL Bridge - its HTTP surface, its checks and the OGraf adapter - runs in this process,
// and a FAKE OGraf server (e2e/fixtures/ograf-server/) stands where SuperFly.tv's ograf-server or
// any other renderer would. Every call comes from a page on the studio's own origin, token in
// hand, the way the studio's own playout code calls the Bridge, so the CORS and origin checks
// are the real ones too. What is pinned is the EXACT Server API request each verb puts on the
// wire - route, method and body - the way playout-cues.spec.ts pins the CasparCG envelopes, and
// that a result the Bridge cannot be sure of comes back as uncertain and is never retried.
//
// The first three tests drive the protocol itself. The journeys after them press the page's own
// controls, and read what reached the server.

const TOKEN = 'e2e-ograf-token';
const SLOT = { adapter: 'ograf', rendererId: 'renderer-0', renderTarget: { layerId: '2' } } as const;
const GRAPHIC = { kind: 'template', name: 'hairline-l3' } as const;
const AT = (route: string) => `/renderers/renderer-0/target/graphicInstance/${route}`;
const JSON_BODY = 'application/json';

type Fake = Awaited<ReturnType<typeof startFakeOgrafServer>>;
interface Rig {
  fake: Fake;
  bridge: string;
  target: { adapter: 'ograf'; baseUrl: string };
}

type Adapters = Parameters<typeof createBridgeServer>[0]['adapters'];

async function rig(timeoutMs = 10_000, options: Parameters<typeof startFakeOgrafServer>[0] = {}, others: Adapters = [casparcgAdapter]): Promise<Rig & { close(): Promise<void> }> {
  const fake = await startFakeOgrafServer(options);
  const server: Server = createBridgeServer(
    { token: TOKEN, origins: [], adapters: [...others, createOgrafAdapter({ timeoutMs })], version: 'e2e' },
    () => {},
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    fake,
    bridge: `http://127.0.0.1:${port}`,
    target: { adapter: 'ograf', baseUrl: fake.url },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await fake.close();
    },
  };
}

/** A page on the studio's origin: any same-origin document will do, and a still is the lightest. */
async function studioPage(page: Page): Promise<void> {
  await page.goto('/favicon-32.png');
}

/** One Bridge call from the studio's origin, as the page makes it. */
async function call(page: Page, r: Rig, route: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  return page.evaluate(
    async ({ url, token, payload }) => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return (await res.json()) as Record<string, unknown>;
    },
    { url: `${r.bridge}${route}`, token: TOKEN, payload: { target: r.target, ...body } },
  );
}

const act = (page: Page, r: Rig, action: Record<string, unknown>) => call(page, r, '/act', { action });

test('the Bridge names the OGraf adapter, and status and list read the server, its graphics and its renderers', async ({ page }) => {
  const r = await rig();
  try {
    await studioPage(page);
    const health = await page.evaluate(async (url) => (await fetch(url)).json(), `${r.bridge}/health`);
    expect(health).toMatchObject({ ok: true, agent: 'noacg-bridge', v: 2, adapters: ['casparcg', 'ograf'] });
    expect((health as { features: string[] }).features).toContain('ograf-cues');

    // No capabilities: the Server API has no reading of a clip's position, so the page offers no
    // clock for an OGraf target (docs/CLIP_PLAYBACK_PLAN.md §6.9).
    expect(await call(page, r, '/status', {})).toEqual({ ok: true, v: 2, version: 'Fake OGraf Server 1.0.0', raw: '200', capabilities: [] });
    expect(r.fake.requests).toEqual([{ method: 'GET', path: '/' }]);

    r.fake.requests.length = 0;
    const listed = await call(page, r, '/list', { kind: 'template' });
    expect(listed.items).toEqual([
      { name: 'hairline-l3', kind: 'graphic', label: 'Hairline lower third' },
      { name: 'house-strap', kind: 'graphic', label: 'House strap' },
    ]);
    // Where they can play: the renderer, its schema for a render target, and the targets it has.
    expect(listed.renderers).toEqual([
      {
        id: 'renderer-0',
        name: 'Studio A',
        description: 'A layered renderer',
        renderTargetSchema: {
          type: 'object',
          properties: {
            layerId: { type: 'string', enum: ['1', '2', '3', '4', '5'], gddType: 'select', gddOptions: { labels: { 1: 'Layer 1', 2: 'Layer 2', 3: 'Layer 3', 4: 'Layer 4', 5: 'Layer 5' } } },
          },
          required: ['layerId'],
        },
        targets: ['1', '2', '3', '4', '5'].map((layerId) => ({ renderTarget: { layerId }, name: `Layer ${layerId}` })),
        answered: true,
      },
    ]);
    expect(r.fake.requests).toEqual([
      { method: 'GET', path: '/graphics' },
      { method: 'GET', path: '/renderers' },
      { method: 'GET', path: '/renderers/renderer-0' },
    ]);
  } finally {
    await r.close();
  }
});

test('take, update, next, out and All out each put exactly the standard request on the wire', async ({ page }) => {
  const r = await rig();
  try {
    await studioPage(page);
    const on = (params: Record<string, unknown>) => ({ renderTarget: { layerId: '2' }, graphicInstanceId: 'gi-1', params });
    const targetRead = {
      method: 'GET',
      path: `/renderers/renderer-0/target?renderTarget=${encodeURIComponent('{"layerId":"2"}')}`,
      renderTarget: { layerId: '2' },
    };
    const step = async (action: Record<string, unknown>, wire: unknown[], raw: string, says: Record<string, unknown> = {}) => {
      r.fake.requests.length = 0;
      const reply = await act(page, r, action);
      // Every accepted action also says the slot's generation and the Bridge session that counted
      // it, and a take its instance (docs/CLIP_PLAYBACK_PLAN.md §6.7): bookkeeping of the Bridge's
      // own, which changes nothing that goes to the server.
      const { generation, session, instance, ...answer } = reply as Record<string, unknown>;
      expect(answer, `${String(action.verb)} answered`).toEqual({ ok: true, v: 2, raw, ...says });
      expect(typeof generation).toBe('number');
      expect(typeof session).toBe('string');
      expect(typeof instance).toBe(action.verb === 'take' ? 'string' : 'undefined');
      expect(r.fake.requests, `${String(action.verb)} on the wire`).toEqual(wire);
    };

    // TAKE makes sure the server has the graphic, replaces what is on the render target, loads the graphic with the cue's data, and
    // plays it from its own first step.
    await step(
      { verb: 'take', item: GRAPHIC, slot: SLOT, data: { f0: 'Ada Lovelace', f1: 'Analyst' } },
      [
        { method: 'GET', path: '/graphics/hairline-l3' },
        { method: 'PUT', path: AT('clear'), body: { filters: [{ renderTarget: { layerId: '2' } }] }, contentType: JSON_BODY },
        {
          method: 'POST',
          path: AT('load'),
          body: { renderTarget: { layerId: '2' }, graphicId: 'hairline-l3', params: { data: { f0: 'Ada Lovelace', f1: 'Analyst' } } },
          contentType: JSON_BODY,
        },
        { method: 'POST', path: AT('playAction'), body: on({}), contentType: JSON_BODY },
      ],
      'load 200 Loaded OK (gi-1); playAction 200 Playing',
      { step: 0 },
    );
    // Each later verb first asks whether the target still holds the instance the take loaded.
    await step(
      { verb: 'update', slot: SLOT, data: { f0: 'Grace Hopper', f1: 'Admiral' } },
      [targetRead, { method: 'POST', path: AT('updateAction'), body: on({ data: { f0: 'Grace Hopper', f1: 'Admiral' } }), contentType: JSON_BODY }],
      'target 200 (1 loaded); updateAction 200 Updated',
    );
    await step(
      { verb: 'next', slot: SLOT, item: GRAPHIC },
      [targetRead, { method: 'POST', path: AT('playAction'), body: on({ delta: 1 }), contentType: JSON_BODY }],
      'target 200 (1 loaded); playAction 200 Playing',
      // The graphic has one step, so Next took it off.
      { ended: true },
    );
    await step(
      { verb: 'out', slot: SLOT, item: GRAPHIC },
      [targetRead, { method: 'POST', path: AT('stopAction'), body: on({}), contentType: JSON_BODY }],
      'target 200 (1 loaded); stopAction 200 Stopped',
    );
    // ALL OUT is the standard's clear, filtered to the render target.
    await step(
      { verb: 'clear', slot: SLOT },
      [{ method: 'PUT', path: AT('clear'), body: { filters: [{ renderTarget: { layerId: '2' } }] }, contentType: JSON_BODY }],
      'clear 200 (1 cleared)',
    );
    expect(r.fake.instances).toEqual([]);
  } finally {
    await r.close();
  }
});

test('a result the Bridge cannot be sure of is uncertain and never retried; what OGraf cannot do sends nothing', async ({ page }) => {
  const r = await rig(1_000);
  try {
    await studioPage(page);
    // The play is sent and its answer never comes: the graphic is loaded, and may be on air.
    r.fake.fault('playAction', 'hang');
    const take = await act(page, r, { verb: 'take', item: GRAPHIC, slot: SLOT });
    expect(take).toMatchObject({ ok: false, v: 2, error: { hop: 'target', code: 'uncertain' } });
    expect(String((take.error as { detail: string }).detail)).toContain('is loaded (gi-1) but did not play');
    expect(r.fake.requests.filter((q) => q.path === AT('playAction'))).toHaveLength(1);

    // The graphic itself throwing is a refusal, with the server's own words.
    r.fake.clearFaults();
    r.fake.fault('updateAction', { status: 550, body: { title: 'GraphicError', detail: 'updateAction() threw' } });
    expect(await act(page, r, { verb: 'update', slot: SLOT, data: { f0: 'x' } })).toMatchObject({
      ok: false,
      error: { hop: 'target', code: 'refused', raw: '550 GraphicError: updateAction() threw' },
    });

    // A clip, a web page, pause: none is an OGraf verb, and none reaches the server.
    r.fake.clearFaults();
    r.fake.requests.length = 0;
    for (const action of [
      { verb: 'take', item: { kind: 'media', name: 'GIORNO' }, slot: SLOT },
      { verb: 'take', item: { kind: 'url', name: 'https://noacg.studio/output' }, slot: SLOT },
      { verb: 'pause', slot: SLOT },
    ]) {
      expect(await act(page, r, action), JSON.stringify(action)).toMatchObject({ ok: false, error: { hop: 'agent', code: 'usage' } });
    }
    expect(r.fake.requests).toEqual([]);
  } finally {
    await r.close();
  }
});

// ── The page itself ───────────────────────────────────────────────────────────────────────────

/** Two graphics with a form: one takes text, a number, a switch and a list, and has three steps. */
const GRAPHICS = [
  {
    id: 'score-strap',
    name: 'Score strap',
    stepCount: 3,
    schema: {
      type: 'object',
      properties: {
        team: { type: 'string', title: 'Team', default: 'Kiruna AIF' },
        goals: { type: 'integer', title: 'Goals', default: 0, minimum: 0, maximum: 99 },
        home: { type: 'boolean', title: 'Home side', default: false },
        scorers: { type: 'array', title: 'Scorers', items: { type: 'string', default: '' }, default: [] },
      },
    },
  },
  { id: 'clock', name: 'Match clock', stepCount: 1, schema: { type: 'object', properties: { label: { type: 'string', title: 'Label', default: 'First half' } } } },
];

/** The studio paired with this rig's Bridge, and with its OGraf server unless `ograf` says otherwise.
 *  Seeded once, so a reload finds what the page itself saved. */
async function pair(page: Page, r: Rig, patch: Record<string, unknown> = { ograf: { baseUrl: r.fake.url, rendererId: 'renderer-0' } }): Promise<void> {
  await page.addInitScript(
    ({ bridge, token, extra }) => {
      if (window.top !== window || localStorage.getItem('spx-gfx-caspar')) return;
      localStorage.setItem('spx-gfx-caspar', JSON.stringify({ agentUrl: bridge, agentToken: token, host: '127.0.0.1', amcpPort: 5250, channel: 1, layer: 20, v: 1, ...extra }));
    },
    { bridge: r.bridge, token: TOKEN, extra: patch },
  );
}

/** A production opened from its own address, playing on `system`, with these server items in it. */
async function production(page: Page, system: 'browser' | 'casparcg' | 'vmix' = 'browser', items: Record<string, unknown>[] = []): Promise<string> {
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  await awaitDurableReady(page);
  const id = await evaluateInPage(
    page,
    async ({ system, items }) => {
      const m = await __noacgImport('/src/model/shows.ts');
      const { useRouter } = await __noacgImport('/src/app/router.ts');
      const show = m.createShowNamed('Derby');
      m.setShowOutputSetup(show.id, { v: 1, destinations: system === 'browser' ? [] : [{ id: system, profile: system }] } as never);
      for (const item of items) m.addPlayoutItem(show.id, item as never);
      useRouter.getState().navigate({ view: 'production', id: show.id });
      await new Promise((resolve) => setTimeout(resolve));
      return show.id;
    },
    { system, items },
  );
  await settleDurableWrites(page);
  await expect(page.getByTestId('production-page')).toBeVisible();
  return id;
}

const row = (page: Page, name: string) => page.getByTestId('cue-list').locator('.pd-cue', { hasText: name });
const select = (page: Page, name: string) => row(page, name).getByTestId('select-cue').click();

/** Add graphics by name with From OGraf server... */
async function addFromServer(page: Page, ids: string[], info?: TestInfo): Promise<void> {
  const direct = page.getByTestId('add-from-ograf');
  if (await direct.count()) await direct.click();
  else {
    await page.getByTestId('rundown-add').click();
    await page.getByTestId('menu-add-from-ograf').click();
  }
  const picker = page.getByTestId('playout-picker');
  await expect(picker.getByTestId('picker-row').first()).toBeVisible();
  if (info) await page.screenshot({ path: info.outputPath('ograf-picker.png') });
  for (const id of ids) {
    const name = GRAPHICS.find((g) => g.id === id)!.name;
    await picker.locator(`[data-testid="picker-row"][data-name="${id}"]`).getByTestId('picker-add').click();
    await expect(picker.getByTestId('picker-added')).toHaveText(`Added ${name}`);
  }
  await picker.getByTestId('picker-done').click();
}

/** The requests that change what is on the server, as `verb layer`. */
const changes = (fake: Fake) =>
  fake.requests.filter((q) => q.method !== 'GET').map((q) => {
    const body = q.body as { renderTarget?: { layerId: string }; filters?: { renderTarget?: { layerId: string } }[] };
    return `${q.path.split('/').pop()} ${(body.renderTarget ?? body.filters?.[0]?.renderTarget)?.layerId ?? 'all'}`;
  });

test('Settings: one press connects a server, a wrong address keeps the working one, an older Bridge says to update', async ({ page }, info) => {
  const r = await rig(2_000, { graphics: GRAPHICS, prefix: '/api/ograf/v1' });
  const plain = await rig(2_000, { graphics: GRAPHICS });
  try {
    await pair(page, r, {});
    await page.goto('/app#/home');
    const open = async () => {
      await page.getByTestId('home-settings').click();
      await page.getByTestId('settings-nav-playout').click();
      return page.getByTestId('settings-ograf');
    };
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('spx-gfx-caspar')!).ograf);
    let section = await open();
    const address = section.getByTestId('settings-ograf-address');
    const connect = section.getByTestId('settings-ograf-connect');
    await expect(section.getByTestId('settings-ograf-remove')).toHaveCount(0);

    // No scheme, and an API kept under /api: one press finds both. The only renderer is chosen.
    await address.fill(r.fake.url.replace('http://', ''));
    await connect.click();
    await expect(section.getByTestId('settings-ograf-connection')).toHaveText('Connected to Fake OGraf Server 1.0.0 · 2 graphics');
    await expect(section.getByTestId('settings-ograf-renderer')).toHaveValue('renderer-0');
    expect(await saved()).toEqual({ baseUrl: `${r.fake.url}/api`, rendererId: 'renderer-0' });
    await section.screenshot({ path: info.outputPath('ograf-settings.png') });

    // A wrong address says so, and the working one stays.
    await address.fill('127.0.0.1:1');
    await connect.click();
    await expect(section.getByTestId('settings-ograf-problem')).not.toBeEmpty();
    expect(await saved()).toEqual({ baseUrl: `${r.fake.url}/api`, rendererId: 'renderer-0' });
    await address.fill('not an address');
    await connect.click();
    await expect(section.getByTestId('settings-ograf-problem')).toBeVisible();
    expect(await saved()).toEqual({ baseUrl: `${r.fake.url}/api`, rendererId: 'renderer-0' });

    // Another server replaces it, unless NoaCG Bridge still holds a graphic on this one.
    await studioCall(page, r, { baseUrl: `${r.fake.url}/api` }, { verb: 'take', item: { kind: 'template', name: 'clock' }, slot: SLOT, data: {} });
    await address.fill(plain.fake.url);
    await connect.click();
    await expect(section.getByTestId('settings-ograf-problem')).toBeVisible();
    expect(await saved()).toEqual({ baseUrl: `${r.fake.url}/api`, rendererId: 'renderer-0' });
    await studioCall(page, r, { baseUrl: `${r.fake.url}/api` }, { verb: 'clear', slot: SLOT });
    await connect.click();
    await expect.poll(saved).toEqual({ baseUrl: plain.fake.url, rendererId: 'renderer-0' });
    await section.getByTestId('settings-ograf-remove').click();
    await expect.poll(saved).toBeUndefined();

    // An older Bridge: nothing to set up, and with a server already set up, what to do about it.
    await address.fill(plain.fake.url);
    await connect.click();
    await expect(section.getByTestId('settings-ograf-connection')).toBeVisible();
    await page.route(`${r.bridge}/health`, async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { features: string[] };
      await route.fulfill({ response, json: { ...body, features: body.features.filter((f) => f !== 'ograf-cues') } });
    });
    await page.reload();
    section = await open();
    await expect(section.getByTestId('settings-ograf-problem')).toHaveText('Update NoaCG Bridge to use this server.');
    // Updated meanwhile, the same press connects.
    await page.unroute(`${r.bridge}/health`);
    await section.getByTestId('settings-ograf-connect').click();
    await expect(section.getByTestId('settings-ograf-connection')).toBeVisible();

    // Another tab sets up another server while this one still waits for its answer: that one stays.
    let release = () => {};
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    let asked = false;
    await page.route(`${r.bridge}/list`, async (route) => { asked = true; await waiting; await route.continue(); });
    await section.getByTestId('settings-ograf-connect').click();
    await expect.poll(() => asked).toBe(true);
    const other = { baseUrl: `${r.fake.url}/api`, rendererId: 'renderer-0' };
    await page.evaluate((ograf) => {
      const settings = JSON.parse(localStorage.getItem('spx-gfx-caspar')!);
      localStorage.setItem('spx-gfx-caspar', JSON.stringify({ ...settings, ograf }));
    }, other);
    release();
    await expect(section.getByTestId('settings-ograf-problem')).toHaveText('The server was changed in another window.');
    await expect(section.getByTestId('settings-ograf-address')).toHaveValue(other.baseUrl.replace('http://', ''));
    expect(await saved()).toEqual(other);
  } finally {
    await r.close();
    await plain.close();
  }
});

/** One action straight to the Bridge, as another page of the studio would send it. */
const studioCall = (page: Page, r: Rig, target: { baseUrl: string }, action: Record<string, unknown>) =>
  call(page, r, '/act', { target: { adapter: 'ograf', ...target }, action });

test('a graphic is picked, filled in, taken, updated, stepped and taken off, and the server gets the exact values', async ({ page }, info) => {
  const r = await rig(5_000, { graphics: GRAPHICS });
  try {
    await pair(page, r);
    await production(page);
    await addFromServer(page, ['score-strap', 'clock'], info);
    // Each graphic plays on a place of its own.
    await expect(row(page, 'Score strap')).toContainText('Studio A · Layer 1');
    await expect(row(page, 'Match clock')).toContainText('Studio A · Layer 2');

    await select(page, 'Score strap');
    const editor = page.getByTestId('ograf-cue-editor');
    await expect(editor.getByTestId('cue-typed-team')).toHaveValue('Kiruna AIF');
    await editor.getByTestId('cue-typed-team').fill('Luleå HF');
    await editor.getByTestId('cue-typed-home').click();
    await expect(editor.getByTestId('cue-typed-home')).toBeChecked();
    await editor.getByTestId('cue-typed-add-scorers').click();
    await editor.getByTestId('cue-typed-scorers[0]').fill('Andersson');

    // A value the graphic does not take stops the Take and names the field.
    const goals = editor.getByTestId('cue-typed-goals');
    await goals.fill('200');
    await expect(page.getByTestId('playout-take-blocked')).toContainText('Goals');
    await expect(page.getByTestId('verb-take')).toBeDisabled();
    await parkFocusOffControls(page);
    await page.keyboard.press('Space');
    expect(changes(r.fake)).toEqual([]);
    await goals.fill('3');
    await expect(page.getByTestId('playout-take-blocked')).toHaveCount(0);

    // The place: chosen by name, and the same one on the wire.
    await expect(editor.getByTestId('ograf-renderer')).toBeEnabled();
    await editor.getByTestId('ograf-target').selectOption({ label: 'Layer 4' });
    await expect(row(page, 'Score strap')).toContainText('Studio A · Layer 4');
    await settleDurableWrites(page);
    await page.screenshot({ path: info.outputPath('ograf-cue.png') });

    r.fake.requests.length = 0;
    await page.getByTestId('verb-take').click();
    await expect(row(page, 'Score strap').getByTestId('cue-ograf-air')).toHaveText('Step 1 of 3');
    expect(r.fake.instances).toEqual([
      expect.objectContaining({ graphicId: 'score-strap', renderTarget: { layerId: '4' }, data: { team: 'Luleå HF', goals: 3, home: true, scorers: ['Andersson'] }, step: 0 }),
    ]);
    // PROGRAM does not draw it, and says what is up instead.
    await expect(page.getByTestId('program-monitor')).toContainText('On the server: Score strap');
    await expect(page.getByTestId('program-monitor')).not.toContainText('Nothing on air');
    // On air it stays where it is.
    await expect(editor.getByTestId('ograf-target')).toBeDisabled();
    await expect(editor.getByTestId('ograf-renderer')).toBeDisabled();
    await page.screenshot({ path: info.outputPath('ograf-on-air.png') });

    await goals.fill('4');
    await page.getByTestId('verb-update').click();
    await expect.poll(() => (r.fake.instances[0]?.data as { goals: number }).goals).toBe(4);
    await page.getByTestId('verb-next').click();
    await expect(row(page, 'Score strap').getByTestId('cue-ograf-air')).toHaveText('Step 2 of 3');

    await page.getByTestId('verb-out').click();
    await expect(row(page, 'Score strap').getByTestId('cue-ograf-air')).toHaveCount(0);
    expect(changes(r.fake)).toEqual(['clear 4', 'load 4', 'playAction 4', 'updateAction 4', 'playAction 4', 'stopAction 4']);
    // After Out there is nothing to step: off for the button and for its key.
    await expect(page.getByTestId('verb-next')).toBeDisabled();
    await parkFocusOffControls(page);
    await page.keyboard.press('n');
    await page.keyboard.press('ArrowRight');
    expect(changes(r.fake)).toHaveLength(6);

    // A graphic with one step has no Next at all, and Out stays in its place.
    await select(page, 'Match clock');
    await expect(page.getByTestId('verb-next')).toBeHidden();
    // What was filled in is the cue's, after a reload too, and with the server away.
    await settleDurableWrites(page);
    r.fake.fault('graphics', { status: 503, body: {} });
    await page.reload();
    await select(page, 'Score strap');
    await expect(editor.getByTestId('cue-typed-team')).toHaveValue('Luleå HF');
    await expect(editor.getByTestId('ograf-target').locator('option:checked')).toHaveText('Layer 4');
  } finally {
    await r.close();
  }
});

test('a renderer that asks for a channel and a layer gets both filled in, and a Take with no answer is never said to be on air', async ({ page }, info) => {
  const number = (title: string) => ({ type: 'integer', title, minimum: 1, maximum: 20 });
  const r = await rig(1_000, {
    graphics: GRAPHICS,
    renderers: [{
      id: 'renderer-0', name: 'Studio B', description: '',
      renderTargetSchema: { type: 'object', properties: { channel: number('Channel'), layer: number('Layer') }, required: ['channel', 'layer'] },
      targets: [{ renderTarget: { channel: 12, layer: 3 }, name: 'Desk' }],
    }],
  });
  try {
    await pair(page, r);
    await production(page);
    await addFromServer(page, ['clock']);
    await expect(row(page, 'Match clock').getByTestId('cue-ograf-off')).toHaveText('No place');
    // Listed, but failing when it is asked for its places: it is asked again until it answers.
    r.fake.fault('renderer', { status: 503, body: {} });
    r.fake.requests.length = 0;
    await select(page, 'Match clock');
    const editor = page.getByTestId('ograf-cue-editor');
    await expect(page.getByTestId('verb-take')).toBeDisabled();
    await expect(editor.getByTestId('ograf-renderer')).toBeEnabled();
    await expect(editor.getByTestId('ograf-target-channel')).toHaveCount(0);
    expect(r.fake.requests.some((q) => q.path === '/renderers/renderer-0')).toBe(true);
    r.fake.clearFaults();
    await editor.getByTestId('ograf-target-channel').fill('12');
    await editor.getByTestId('ograf-target-layer').fill('3');
    // Filled in, and used only by the press.
    await expect(row(page, 'Match clock').getByTestId('cue-ograf-off')).toBeVisible();
    await page.screenshot({ path: info.outputPath('ograf-place-form.png') });
    await editor.getByTestId('ograf-use-place').click();
    await expect(row(page, 'Match clock')).toContainText('Studio B · Channel 12, Layer 3');
    // A long place never squeezes the cue's name out of its row.
    expect(await row(page, 'Match clock').locator('.pd-cue-label strong').evaluate((el) => el.clientWidth)).toBeGreaterThan(40);

    await evaluateInPage(page, async () => {
      const m = await __noacgImport('/src/model/shows.ts');
      const show = m.loadShows().find((s) => s.name === 'Derby')!;
      m.addFolderFromSelection(show.id, show.cues!.map((c) => c.id), 'Opening');
      await new Promise((resolve) => setTimeout(resolve));
    });
    r.fake.fault('playAction', 'hang');
    await page.getByTestId('verb-take').click();
    const tag = row(page, 'Match clock').getByTestId('cue-ograf-air');
    await expect(tag).toHaveClass(/unsent/);
    await expect(page.getByTestId('cue-list').locator('.pd-folder')).toContainText('May be on air');
    await expect(page.getByTestId('live-cue-chip')).toHaveText('may be on air: ○ Match clock');
    await expect(page.getByTestId('program-monitor')).toHaveAttribute('data-live', 'false');
    await expect(page.getByTestId('program-monitor')).toContainText('May be on air: Match clock');
    await page.screenshot({ path: info.outputPath('ograf-unsure.png') });
    r.fake.clearFaults();
    await page.getByTestId('verb-out').click();
    await expect(tag).toHaveCount(0);
  } finally {
    await r.close();
  }
});

/** An All together folder of the two cues, taken with one press. */
async function takeTogether(page: Page, showId: string): Promise<void> {
  await evaluateInPage(
    page,
    async (id) => {
      const m = await __noacgImport('/src/model/shows.ts');
      const { folderId, error } = m.addFolderFromSelection(id, m.loadShows().find((s) => s.id === id)!.cues!.map((c) => c.id), 'Opening');
      if (!folderId) throw new Error(String(error));
      m.setFolderMode(id, folderId, 'together');
      await new Promise((resolve) => setTimeout(resolve));
    },
    showId,
  );
  await page.getByTestId('select-folder').click();
  await page.getByTestId('verb-take').click();
}

test('beside CasparCG each cue goes to its own server, and a stopped CasparCG holds nothing back', async ({ page }) => {
  const caspar = await fakeCasparServer({ media: { OPENER: { kind: 'movie', seconds: 600 } }, channels: { 1: { fps: 25 }, 2: { fps: 25 } } });
  const r = await rig(5_000, { graphics: GRAPHICS });
  let up = true;
  const playing = () => caspar.commands.filter((c: { line: string }) => /^(PLAY|STOP|CLEAR)/.test(c.line)).map((c: { line: string }) => c.line);
  try {
    await pair(page, r, { amcpPort: caspar.port, ograf: { baseUrl: r.fake.url, rendererId: 'renderer-0' } });
    const showId = await production(page, 'casparcg', [{ adapter: 'casparcg', kind: 'media', name: 'OPENER', mediaKind: 'movie', frames: 15000, fps: 25, channel: 1, layer: 10 }]);
    await addFromServer(page, ['clock']);

    await takeTogether(page, showId);
    await expect(row(page, 'Match clock').getByTestId('cue-ograf-air')).toHaveText('ON AIR');
    await expect.poll(() => playing().length).toBe(1);
    expect(playing()[0]).toContain('OPENER');
    expect(changes(r.fake)).toEqual(['clear 1', 'load 1', 'playAction 1']);

    await page.getByTestId('verb-out-all').click();
    await expect.poll(() => r.fake.instances.length).toBe(0);
    await expect.poll(() => playing().length).toBeGreaterThan(1);
    await expect(row(page, 'Match clock').getByTestId('cue-ograf-air')).toHaveCount(0);

    // CasparCG stops: its cue waits, this one does not.
    await caspar.close();
    up = false;
    await select(page, 'Match clock');
    await page.getByTestId('verb-take').click();
    await expect(row(page, 'Match clock').getByTestId('cue-ograf-air')).toHaveText('ON AIR');
    expect(r.fake.instances).toHaveLength(1);
  } finally {
    await r.close();
    if (up) await caspar.close();
  }
});

test('beside vMix an OGraf cue takes, and one folder and one All out reach both', async ({ page }) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'noacg-ograf-'));
  writeFileSync(path.join(dir, 'Opener.mp4'), 'clip');
  const vmix = await startFakeVmix();
  const adapter = createVmixAdapter({ port: vmix.port, media: createVmixMedia({ defaultFolder: async () => dir }) });
  const r = await rig(5_000, { graphics: GRAPHICS }, [adapter]);
  try {
    await pair(page, r);
    const showId = await production(page, 'vmix', [{ adapter: 'vmix', kind: 'media', name: 'Opener.mp4', mediaKind: 'movie' }]);
    await addFromServer(page, ['clock']);
    await takeTogether(page, showId);
    await expect(row(page, 'Match clock').getByTestId('cue-ograf-air')).toHaveText('ON AIR');
    await expect.poll(() => vmix.functions.some((f: { name: string }) => /^OverlayInput\dIn$|^Play$/.test(f.name))).toBe(true);
    await page.getByTestId('verb-out-all').click();
    await expect.poll(() => r.fake.instances.length).toBe(0);
    await expect(row(page, 'Match clock').getByTestId('cue-ograf-air')).toHaveCount(0);
  } finally {
    await r.close();
    await vmix.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
