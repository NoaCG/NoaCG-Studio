// covers: src/components/{SettingsDialog,BridgePairPage,BridgeConnectStep,RecentServers,BridgeUpdate,InfoLine,CopyPairingLink,MediaFolderSetting}.tsx
// covers: src/components/home/{ProductionPage,CueRundown,PlayoutMonitors,ServerCueEditor,RailResizer}.tsx
// covers: src/control/takeBlockers.ts, src/control/serverVerbs.ts
// covers: src/control/bridgeWatch.ts, src/control/bridgeOffer.ts
//
// NOACG BRIDGE (docs/BRIDGE.md). The browser half is one file, and the two surfaces it grows are
// already mapped elsewhere for their own reasons - SettingsDialog to analytics/auth, ProductionPage
// into the productions set - so those rules are UNION'd with this one rather than replaced. Without
// this line a change to the link contract would run specs that pin the panels' other contents and
// never the four diagnosis states, which are the whole point of the feature. The channel table and
// the per-cue slot helpers live in playoutLink.ts too, and the rundown is what reads them.
// serverPlayout.ts (with its store and playoutSlots.ts) is what every server verb and every row
// address goes through, and the baselines draw both.
// covers: src/control/{playoutLink,playoutProtocol,serverPlayout,serverPlayoutStore,playoutSlots,studioSetup}.ts
//
// PlayoutPanel.tsx is where the CasparCG switch, the Bridge row and the slot's Load and Unload live
// since the playout-workflow-simplification redesign, so it is named here rather than left to the
// `src/components/{home,save}/**` covers line: that rule's set does not include this spec, and Load
// is the whole browser half of the feature.
// covers: src/components/home/{ProductionPage,CueRundown,PlayoutMonitors,ServerCueEditor,RailResizer,PlayoutPanel,PlayoutStatusControl,ProductionSetupMenu}.tsx
// covers: src/control/playoutStatus.ts
// covers: src/control/vmixSetup.ts
//
// PLAYOUT SETTINGS from the production header: the dialog and the form it shares with Settings.
// bridge-connect drives the form through a fake Bridge; playout-nav owns the header door and the
// Back/Home pair beside it.
// covers: src/components/{PlayoutSettingsDialog,PlayoutSettingsPanel}.tsx
// covers: src/control/storePart.ts, src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/components/home/useProductionPublish.ts
//
// CasparCG Connect is a NICE-TO-HAVE over routes that already air (docs/BRIDGE.md),
// so it earns a place here for one reason only: it puts a control on the production page and a
// section in Settings, both of which ARE student-critical surfaces. What it protects during the
// sprint is that those two surfaces keep working, not that CasparCG does.
// focus

import { test, expect, type Locator, type Page, type Route } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { fakeBridge as slotBridge, fakeVmix, type FakeVmixRequest } from './_fakeBridge';
import { VMIX_OUTPUT_TOKEN_PREFIX, type BridgeUpdateRequest, type BridgeUpdateWire, type RememberedServer, type StudioSetup } from '../src/control/playoutProtocol';

// NoaCG Bridge (docs/BRIDGE.md). There is no CasparCG on a test machine and there is no Bridge
// either, so both are FAKED at the network layer: `page.route` answers the Bridge's own HTTP
// surface in the playout protocol (src/control/playoutProtocol.ts), and each test says what
// that Bridge does. What is under test is the studio half - the settings that persist, pairing,
// the one button that airs a production, and above all that the hops are told apart instead of
// collapsing into one generic red.
//
// The real AMCP wire is verified on the other side of the Bridge, in the CLI, against a fake
// listener (cli/test/playout.test.mjs); a real CasparCG server is an owner acceptance step.

const BRIDGE = 'http://127.0.0.1:8899';
const TOKEN = 'e2e-token';

/** The settings pairing would have written, seeded the way pairing writes them. */
async function seedSettings(page: Page, patch: Record<string, unknown> = {}): Promise<void> {
  await page.addInitScript(
    ([bridge, token, extra]) => {
      // Written per context, never CLEARED here: clearing localStorage from addInitScript also
      // runs inside the same-origin preview iframe (e2e/AGENTS.md).
      localStorage.setItem(
        'spx-gfx-caspar',
        JSON.stringify({
          agentUrl: bridge,
          agentToken: token,
          host: '127.0.0.1',
          amcpPort: 5250,
          channel: 1,
          layer: 20,
          v: 1,
          ...(extra as Record<string, unknown>),
        }),
      );
    },
    [BRIDGE, TOKEN, patch] as const,
  );
}

/** A studio setup as NoaCG Bridge keeps it per server, and a server it remembers. */
type Studio = StudioSetup;
type Server = RememberedServer;

interface FakeBridge {
  /** Bitfocus Companion runs on this computer. */
  companion?: boolean | string;
  vmix?: ReturnType<typeof fakeVmix>;
  /** OBS on the Bridge's computer: `/health` lists the obs adapter and obs targets reach it. */
  obs?: FakeObs;
  /** Nothing is listening at all - the Bridge is not running. */
  missing?: boolean;
  /** An agent from before the protocol: answers /health as the old name, protocol 1. */
  outdated?: boolean;
  /** The Bridge answers /health but rejects the token. */
  badToken?: boolean;
  /** The Bridge is fine and CasparCG is not there. */
  serverDown?: boolean;
  /** CasparCG answered, and refused the command with this status line. */
  refuses?: string;
  /** The pairing code the Bridge holds; spent on first use. */
  pairCode?: string;
  /** Codes a Bridge with `pair-link` opened for another browser, each spent on first use. */
  openCodes: string[];
  /** What `/health` lists. None by default: the 0.4.0 this fake started as. */
  features?: string[];
  /** The servers a Bridge with the `servers` feature remembers, most recent first. `/connect`
   *  moves the one it reached to the front, as the real Bridge's file does, keeping its setup. */
  servers?: Server[];
  /** Every setup the page gave a Bridge with the `studio` feature (`/studio`), in order. */
  studios: { host: string; port: number; studio: Studio }[];
  /** How long `/servers` takes to answer, ms: a Bridge slow enough for the operator to type first. */
  slowServers?: number;
  /** Servers that do not answer: a `/status` or `/connect` naming one reports the target hop. */
  downHosts?: string[];
  /** What `/channels` reads off the server's bare INFO, per host; a host with none answers the
   *  error a server that cannot say gives. Answered whatever `/health` lists, as a tripwire: a page
   *  that asked a Bridge without the feature would show what it got. */
  reports?: Record<string, { channel: number; mode: string }[]>;
  /** With `media-folder`: each server's linked folder, by host. A folder whose path names
   *  `offline` reads as unreachable, one naming `elsewhere` as another server's. */
  mediaFolders?: Record<string, string>;
  /** What a Bridge with `update` says about a newer version of itself. */
  update?: BridgeUpdateWire;
  /** Every action the page sent, in order. */
  actions: unknown[];
  /** Every pairing code presented. */
  paired: string[];
  /** Every token-guarded route the page called, in order. */
  routes: string[];
}

/**
 * Install the fake Bridge's HTTP surface.
 *
 * The CORS headers are REAL and load-bearing. The studio's calls carry an Authorization header
 * and a JSON content type on purpose - that forces a preflight, which is what lets the real
 * Bridge refuse an origin it does not know before a single command is sent. Playwright answers
 * the preflight itself from the fulfilled response's headers (measured: the handler is only
 * ever entered for the POST), so a fake that omitted them would pass a spec the browser fails.
 */
async function fakeBridge(page: Page, options: Partial<FakeBridge> = {}): Promise<FakeBridge> {
  const state: FakeBridge = { actions: [], paired: [], routes: [], openCodes: [], studios: [], ...options };
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  };
  const json = (route: Route, status: number, body: unknown) =>
    route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  await page.route(`${BRIDGE}/**`, async (route) => {
    if (state.missing) {
      // What a browser sees when nothing is listening on that port.
      await route.abort('connectionrefused');
      return;
    }
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/health') {
      await json(
        route,
        200,
        state.outdated
          ? { ok: true, agent: 'noacg-caspar', v: 1 }
          : {
            ok: true, agent: 'noacg-bridge', v: 2, version: '0.4.0',
            adapters: [...(state.vmix ? ['casparcg', 'vmix'] : ['casparcg']), ...(state.obs ? ['obs'] : [])],
            ...(state.vmix ? { features: [...(state.features ?? []), 'vmix-output-key'] } : state.features ? { features: state.features } : {}),
          },
      );
      return;
    }
    const body = JSON.parse(request.postData() || '{}') as { code?: string; action?: unknown; target?: unknown };
    if (path === '/pair') {
      state.paired.push(body.code ?? '');
      const opened = state.openCodes.indexOf(body.code ?? '');
      if ((state.pairCode && body.code === state.pairCode) || opened >= 0) {
        if (opened >= 0) state.openCodes.splice(opened, 1);
        else state.pairCode = undefined; // spent
        await json(route, 200, { ok: true, v: 2, token: TOKEN });
      } else {
        await json(route, 401, {
          ok: false,
          v: 2,
          error: { hop: 'agent', code: 'refused', detail: 'That pairing link has been used or is more than two minutes old. Get a new one: press Enter in the NoaCG Bridge window, or start NoaCG Bridge again.' },
        });
      }
      return;
    }
    const vmix = (body.target as { adapter?: string } | undefined)?.adapter === 'vmix';
    const token = vmix && path === '/act' ? VMIX_OUTPUT_TOKEN_PREFIX + TOKEN : TOKEN;
    if (request.headers().authorization !== `Bearer ${token}` || state.badToken) {
      await json(route, 401, { ok: false, v: 2, error: { hop: 'agent', code: 'refused', detail: 'Bad or missing Bridge token.' } });
      return;
    }
    if (vmix && state.vmix) {
      await json(route, 200, state.vmix.reply(path, body as FakeVmixRequest));
      return;
    }
    if ((body.target as { adapter?: string } | undefined)?.adapter === 'obs' && state.obs) {
      await json(route, 200, state.obs.reply(path, body as FakeObsRequest));
      return;
    }
    if (path === '/act') {
      // What the real Bridge refuses, refused here too: an item must carry a name. The real
      // 2.5.0 walk of 2026-09-22 caught "Take off" sending an empty one that this fake had
      // waved through.
      const a = body.action as { item?: { name?: string } } | undefined;
      if (a && 'item' in a && !a.item?.name) {
        await json(route, 400, { ok: false, v: 2, error: { hop: 'agent', code: 'usage', detail: 'The item has no name.' } });
        return;
      }
    }
    state.routes.push(path);
    if (path === '/act') state.actions.push(body.action);
    if (path === '/servers') {
      if (state.slowServers) await new Promise((r) => setTimeout(r, state.slowServers));
      await json(route, 200, { ok: true, v: 2, servers: state.servers ?? [] });
      return;
    }
    const has = (feature: string) => !!state.features?.includes(feature);
    if (path === '/pair-link' && has('pair-link')) {
      const code = `${state.openCodes.length}`.padStart(32, 'c');
      state.openCodes.push(code);
      await json(route, 200, { ok: true, v: 2, code, expiresIn: 120 });
      return;
    }
    if (path === '/update' && state.update) {
      const asked = body as unknown as BridgeUpdateRequest;
      if (asked.do === 'get') state.update = { ...state.update, step: 'fetching', percent: 40 };
      if (asked.do === 'auto') state.update = { ...state.update, auto: asked.on };
      await json(route, 200, { ok: true, v: 2, update: state.update });
      return;
    }
    if (path === '/companion/look' && has('companion')) {
      await json(route, 200, state.companion
        ? { ok: true, v: 2, look: { buttons: [], pages: [{ page: 1, name: state.companion === true ? 'PAGE' : state.companion }] } }
        : { ok: false, v: 2, error: { hop: 'agent', code: 'unreachable', detail: 'Companion at 127.0.0.1:8000 does not answer.' } });
      return;
    }
    const aimed = body.target as { host?: string; port?: number } | undefined;
    if (path === '/studio' && has('studio')) {
      // As the real Bridge: only a server it connected to keeps a setup, and its place stays.
      const known = (state.servers ?? []).find((s) => s.host === aimed?.host && s.port === aimed?.port);
      if (!known) {
        await json(route, 400, { ok: false, v: 2, error: { hop: 'agent', code: 'usage', detail: `NoaCG Bridge has not connected to ${aimed?.host}:${aimed?.port}. Connect to it first, then its setup is kept.` } });
        return;
      }
      known.studio = (body as { studio: Studio }).studio;
      state.studios.push({ host: known.host, port: known.port, studio: known.studio });
      await json(route, 200, { ok: true, v: 2, servers: state.servers });
      return;
    }
    if (path === '/media-folder' && has('media-folder') && aimed?.host) {
      const folders = (state.mediaFolders ??= {});
      const asked = (body as { folder?: string | null }).folder;
      if (asked !== undefined) {
        if (asked === null) delete folders[aimed.host];
        else folders[aimed.host] = asked;
      }
      const folder = folders[aimed.host];
      const check = !folder
        ? { state: 'not-linked', detail: 'No media folder is linked for this server.' }
        : folder.includes('offline')
          ? { state: 'offline', folder, detail: `${folder} cannot be reached. Check that the playout computer is on and the share is available.` }
          : folder.includes('elsewhere')
            ? { state: 'not-this-server', folder, detail: `None of the server's files were found in ${folder}. Link the folder CasparCG plays its media from.` }
            : { state: 'linked', folder, detail: `${folder} holds the server's files (3 of 3 checked).` };
      await json(route, 200, { ok: true, v: 2, servers: state.servers ?? [], check });
      return;
    }
    if (path === '/channels') {
      const channels = aimed?.host ? state.reports?.[aimed.host] : undefined;
      await json(
        route,
        200,
        channels
          ? { ok: true, v: 2, channels }
          : { ok: false, v: 2, error: { hop: 'target', code: 'unsupported', detail: `CasparCG at ${aimed?.host}:${aimed?.port} answered INFO without a channel this Bridge can read.` } },
      );
      return;
    }
    if ((path === '/status' || path === '/connect') && aimed?.host && state.downHosts?.includes(aimed.host)) {
      await json(route, 200, {
        ok: false,
        v: 2,
        error: { hop: 'target', code: 'unreachable', detail: `CasparCG did not answer on ${aimed.host}:${aimed.port}. Is the server running, and is that its AMCP port?` },
      });
      return;
    }
    if (path === '/connect' && aimed?.host && !state.serverDown) {
      const at = { host: aimed.host, port: aimed.port ?? 5250 };
      const known = (state.servers ?? []).find((s) => s.host === at.host && s.port === at.port);
      state.servers = [known ?? at, ...(state.servers ?? []).filter((s) => s !== known)];
      await json(route, 200, { ok: true, v: 2, version: '2.5.0 69e8ad5 Stable', raw: '201 VERSION OK', servers: state.servers });
      return;
    }
    if (state.serverDown) {
      // The Bridge is fine; the socket behind it is not. The Bridge's own sentence, address included.
      await json(route, 200, {
        ok: false,
        v: 2,
        error: { hop: 'target', code: 'unreachable', detail: 'CasparCG did not answer on 127.0.0.1:5250 (connect ECONNREFUSED 127.0.0.1:5250). Is the server running, and is that its AMCP port?' },
      });
      return;
    }
    if (state.refuses) {
      await json(route, 200, {
        ok: false,
        v: 2,
        error: { hop: 'target', code: 'refused', detail: `CasparCG refused the command: ${state.refuses}. Check the channel and layer.`, raw: state.refuses },
      });
      return;
    }
    if (path === '/status') {
      await json(route, 200, { ok: true, v: 2, version: '2.5.0 69e8ad5 Stable', raw: '201 VERSION OK' });
      return;
    }
    await json(route, 200, { ok: true, v: 2, raw: '202 PLAY OK' });
  });
  return state;
}

/** What an OBS target is asked. */
interface FakeObsRequest {
  target: { adapter: 'obs' };
  scene?: string;
  action?: { verb: string; slot: { adapter: 'obs'; scene: string; source: string }; item?: { kind: string; name: string } };
}

/** OBS 32.2.1 behind the Bridge (docs/work-specs/bridge-obs-adapter): its scenes, the browser
 *  sources in them, and a setup state that stops /status. `kicked` holds until /connect, as the
 *  Bridge's 4011 latch does. Every route and action asked of it is recorded. */
interface FakeObs {
  setup?: 'server-off' | 'kicked' | 'not-running' | 'password';
  /** The next /act is carried out and answered with a reply the page cannot read. */
  garbleAct?: boolean;
  program: string;
  scenes: string[];
  sources: { source: string; scene: string; page: string; shown: boolean }[];
  routes: string[];
  actions: NonNullable<FakeObsRequest['action']>[];
  reply: (path: string, body: FakeObsRequest) => unknown;
}

const OBS_SENTENCES = {
  'server-off': "OBS's WebSocket server is off. In OBS, open Tools > WebSocket Server Settings, tick Enable WebSocket server, press OK.",
  'not-running': 'OBS is not answering on port 4455. Start OBS. (If OBS was started with --websocket_port, that port is not in its settings.)',
  password: 'OBS did not accept the password in its own settings. Restart OBS.',
  kicked: "Someone disconnected NoaCG Bridge in OBS's session list. Press Connect to reconnect.",
} as const;

function fakeObs(init: Partial<Pick<FakeObs, 'setup' | 'program' | 'scenes' | 'sources'>> = {}): FakeObs {
  const obs: FakeObs = {
    program: 'Scene', scenes: ['Scene', 'Game', 'Break'], sources: [], routes: [], actions: [], ...init,
    reply(path, body) {
      obs.routes.push(path);
      if (path === '/connect' && obs.setup === 'kicked') obs.setup = undefined;
      if (obs.setup) {
        return { ok: false, v: 2, error: { hop: 'target', code: obs.setup === 'kicked' ? 'refused' : 'unreachable', detail: OBS_SENTENCES[obs.setup], setup: obs.setup } };
      }
      if (path === '/status' || path === '/connect') {
        return {
          ok: true, v: 2, version: '32.2.1', raw: 'OBS 32.2.1, obs-websocket 5.7.4', capabilities: ['state'],
          obs: { canvas: { width: 1920, height: 1080 }, programScene: obs.program, scenes: obs.scenes },
          ...(path === '/connect' ? { servers: [] } : {}),
        };
      }
      if (path === '/state') {
        return {
          ok: true, v: 2, scene: body.scene, session: 's1', link: '1', observedAt: 1,
          onProgram: body.scene === obs.program, onPreview: false,
          slots: obs.sources.filter(s => s.scene === body.scene).map(s => ({ source: s.source, shown: s.shown, producer: 'html', page: s.page, generation: 1 })),
        };
      }
      if (path === '/act' && body.action) {
        const { verb, slot, item } = body.action;
        obs.actions.push(body.action);
        if (verb === 'take' && obs.scenes.includes(slot.source)) {
          return { ok: false, v: 2, error: { hop: 'target', code: 'refused', detail: `"${slot.source}" is the name of a scene in OBS, not of a source.` } };
        }
        const held = obs.sources.find(s => s.source === slot.source && s.scene === slot.scene);
        if (verb === 'take' && item) {
          if (held) Object.assign(held, { page: item.name, shown: true });
          else obs.sources.push({ source: slot.source, scene: slot.scene, page: item.name, shown: true });
        } else if (held) held.shown = false;
        if (obs.garbleAct) {
          obs.garbleAct = false;
          return { ok: true, v: 2 };
        }
        return { ok: true, v: 2, raw: 'SetSceneItemEnabled 100', generation: obs.actions.length, session: 's1' };
      }
      return { ok: false, v: 2, error: { hop: 'agent', code: 'unsupported', detail: `The fake OBS has no ${path}.` } };
    },
  };
  return obs;
}

const storedObs = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem('spx-gfx-caspar') ?? '{}') as { obs?: unknown }).obs);

/** Home's gear is the no-account door into Settings; jump to the Playout section. A RELOAD is
 *  NOT this: closing the wizard moves the route to Home, so a reloaded page lands on Home with
 *  no wizard to close - `reopenPlayoutSettings` is that path. */
async function openPlayoutSettings(page: Page): Promise<void> {
  await page.goto('/app');
  await expect(page.locator('.wz-modal')).toBeVisible();
  await page.getByTestId('creation-wizard').locator('.gallery-close').click();
  await reopenPlayoutSettings(page);
}

/** Channels and layers are folded away on a studio still on the defaults (#2125): open the fold
 *  before editing them. A studio that changed them opens it by itself. */
async function openChannelsAndLayers(page: Page): Promise<void> {
  const fold = page.getByTestId('caspar-channels-and-layers');
  if ((await fold.getAttribute('open')) === null) await fold.locator('summary').click();
  await expect(fold).toHaveAttribute('open');
}

async function reopenPlayoutSettings(page: Page): Promise<void> {
  await page.getByTestId('home-settings').click();
  await expect(page.getByTestId('settings')).toBeVisible();
  await page.getByTestId('settings-nav-playout').click();
  await expect(page.getByTestId('settings-playout')).toBeVisible();
}

const verdict = (page: Page) => page.getByTestId('playout-result');

// ── The panel with nothing set up ───────────────────────────────────────────────────────────

test('with no Bridge paired the Playout section is complete, and never looks broken', async ({ page }) => {
  // The feature is a NICE-TO-HAVE over routes that already air, so an unconfigured studio must
  // read as "here is what to run", not as a fault.
  await openPlayoutSettings(page);
  const section = page.getByTestId('settings-playout');
  await expect(section).toContainText('NoaCG Bridge');
  // The one way in is the download: the Bridge is its own product, and nothing here asks a
  // playout operator to know about the CLI package it is built from.
  await expect(section.getByTestId('bridge-download')).toHaveAttribute('href', '/tools#bridge');
  await expect(section).not.toContainText('npx');
  // The defaults are filled in, so the only empty box is the one pairing fills.
  await expect(section.getByTestId('bridge-url')).toHaveValue('http://127.0.0.1:8899');
  await expect(section.getByTestId('caspar-amcp-port')).toHaveValue('5250');
  await expect(section.getByTestId('bridge-token')).toHaveValue('');
  await expect(section.getByTestId('bridge-paired')).toHaveAttribute('data-paired', 'no');
  // Nothing to test yet: the button is off rather than offering a call that must fail.
  await expect(section.getByTestId('playout-test')).toBeDisabled();
  await expect(verdict(page)).toHaveCount(0);
});

// ── Pairing ─────────────────────────────────────────────────────────────────────────────────

test('the link the Bridge prints pairs this browser with one click, and the code is spent', async ({ page }) => {
  const bridge = await fakeBridge(page, { pairCode: 'a1b2c3d4e5f60718a1b2c3d4e5f60718' });
  await page.goto('/app?bridge=8899&code=a1b2c3d4e5f60718a1b2c3d4e5f60718');
  await expect(page.getByTestId('bridge-pair')).toBeVisible();
  // Nothing is stored by merely opening the link.
  await expect(page.getByTestId('bridge-pair-connect')).toBeVisible();
  await page.getByTestId('bridge-pair-connect').click();
  await expect(page.getByTestId('bridge-pair-done')).toBeVisible();
  expect(bridge.paired).toEqual(['a1b2c3d4e5f60718a1b2c3d4e5f60718']);
  // The token came back over loopback and is now the one Settings holds; the page's own URL
  // never carried it.
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('spx-gfx-caspar') ?? '{}'));
  expect(stored).toMatchObject({ agentUrl: BRIDGE, agentToken: TOKEN, v: 1 });

  // "Open NoaCG" lands on Home, where the gear is the door into Settings.
  await page.getByTestId('bridge-pair-open').click();
  await reopenPlayoutSettings(page);
  await expect(page.getByTestId('bridge-paired')).toHaveAttribute('data-paired', 'yes');
});

test('a spent or wrong pairing code is refused on the page, and a malformed link changes nothing', async ({ page }) => {
  await fakeBridge(page, { pairCode: 'a1b2c3d4e5f60718a1b2c3d4e5f60718' });
  await page.goto('/app?bridge=8899&code=ffffffffffffffffffffffffffffffff');
  await page.getByTestId('bridge-pair-connect').click();
  await expect(page.getByTestId('bridge-pair-error')).toHaveAttribute('data-state', 'token');
  await expect(page.getByTestId('bridge-pair-error')).toContainText('has been used or is more than two minutes old');

  await page.goto('/app?bridge=80&code=nope');
  await expect(page.getByTestId('bridge-pair-invalid')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('spx-gfx-caspar'))).toBeNull();
});

// ── After pairing: connecting to CasparCG (docs/work-specs/bridge-casparcg-connect) ─────────────

const CODE = 'a1b2c3d4e5f60718a1b2c3d4e5f60718';
/** A Bridge 0.7.0: everything 0.6.0 understood, and the servers it remembers. */
const WITH_SERVERS = ['state', 'playback', 'sequence', 'sequence-loop', 'servers'];

async function pair(page: Page): Promise<void> {
  await page.goto(`/app?bridge=8899&code=${CODE}`);
  await page.getByTestId('bridge-pair-connect').click();
  await expect(page.getByTestId('bridge-pair-done')).toBeVisible();
}

const storedHost = (page: Page) =>
  page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('spx-gfx-caspar') ?? '{}') as { host?: string; amcpPort?: number };
    return `${s.host}:${s.amcpPort}`;
  });

test('after pairing, the server the Bridge remembers is connected by itself, and nothing goes on air', async ({ page }) => {
  const bridge = await fakeBridge(page, { pairCode: CODE, features: WITH_SERVERS, servers: [{ host: '192.168.1.20', port: 5250 }] });
  await pair(page);
  const connected = page.getByTestId('bridge-connected');
  await expect(connected).toHaveText('✓CasparCG 2.5.0At 192.168.1.20');
  await expect(page.getByTestId('bridge-vmix-connected')).toHaveCount(0);
  // That the Bridge remembers it is said behind the step's info button, not as more lines on the page.
  await expect(page.getByTestId('bridge-pair')).not.toContainText('remembers');
  await page.getByTestId('bridge-elsewhere').click();
  await page.getByTestId('bridge-connect-line-info').click();
  await expect(page.getByTestId('bridge-connect-line-more')).toContainText('NoaCG Bridge remembers the server and its channels');
  // The studio's server is now this browser's too, so every production page names it.
  expect(await storedHost(page)).toBe('192.168.1.20:5250');
  // AC-5: pairing and connecting ask the server its VERSION and nothing else. No take, no out.
  expect(bridge.routes).toEqual(['/servers', '/connect']);
  expect(bridge.actions).toEqual([]);
  // Open NoaCG is the next step once connected; Put on air lives in the production.
  await expect(page.getByTestId('bridge-pair-open')).toHaveClass(/primary/);
});

test('when the last server does not answer, pairing offers it and the others, and Connect remembers the one that does', async ({ page }) => {
  const bridge = await fakeBridge(page, {
    pairCode: CODE,
    features: WITH_SERVERS,
    servers: [
      { host: '192.168.1.20', port: 5250 },
      { host: '192.168.1.30', port: 5251 },
    ],
    downHosts: ['192.168.1.20'],
  });
  await pair(page);
  // The last server used is filled in and said not to answer, rather than the page going quiet.
  await expect(page.getByTestId('bridge-connect-host')).toHaveValue('192.168.1.20');
  await expect(page.getByTestId('bridge-connect-error')).toContainText('did not answer on 192.168.1.20:5250');
  const recent = page.getByTestId('bridge-connect-recent');
  await expect(recent.getByRole('button')).toHaveText(['This computer', '192.168.1.20', '192.168.1.30:5251']);
  // One click on a server used before connects to it, port and all.
  await recent.getByRole('button', { name: '192.168.1.30:5251' }).click();
  await expect(page.getByTestId('bridge-connected')).toContainText('At 192.168.1.30:5251');
  expect(await storedHost(page)).toBe('192.168.1.30:5251');
  expect(bridge.servers?.[0]).toEqual({ host: '192.168.1.30', port: 5251 });
  expect(bridge.actions).toEqual([]);
});

test('a first pairing with nothing remembered takes the server once, and the choices stay once connected', async ({ page }) => {
  const bridge = await fakeBridge(page, { pairCode: CODE, features: WITH_SERVERS, downHosts: ['127.0.0.1'] });
  await pair(page);
  // Nobody has chosen a server yet, so none is blamed; "This computer" is offered.
  await page.getByTestId('bridge-elsewhere').click();
  await expect(page.getByTestId('bridge-connect-host')).toHaveValue('');
  await expect(page.getByTestId('bridge-connect-error')).toHaveCount(0);
  await expect(page.getByTestId('bridge-connect-recent').getByRole('button')).toHaveText(['This computer']);
  await expect(page.getByTestId('bridge-connect')).toBeDisabled();
  await page.getByTestId('bridge-connect-host').fill('10.0.0.5');
  await page.getByTestId('bridge-connect').click();
  await expect(page.getByTestId('bridge-connected')).toContainText('At 10.0.0.5');
  expect(bridge.servers).toEqual([{ host: '10.0.0.5', port: 5250 }]);
  // Connected, the address stays in its box and the server is one of the servers used before now,
  // marked as the one in use, without a reload; another is still one press away.
  await expect(page.getByTestId('bridge-connect-host')).toHaveValue('10.0.0.5');
  const recent = page.getByTestId('bridge-connect-recent');
  await expect(recent.getByRole('button')).toHaveText(['This computer', '10.0.0.5']);
  await expect(recent.getByRole('button', { name: '10.0.0.5' })).toHaveAttribute('aria-current', 'true');
  bridge.downHosts = [];
  await recent.getByRole('button', { name: 'This computer' }).click();
  await expect(page.getByTestId('bridge-connected')).toContainText('On this computer');
  expect(await storedHost(page)).toBe('127.0.0.1:5250');
});

test('with a Bridge from before 0.7.0, pairing still connects to the server this browser used', async ({ page }) => {
  await seedSettings(page, { host: '192.168.1.40' });
  const bridge = await fakeBridge(page, { pairCode: CODE });
  await pair(page);
  await expect(page.getByTestId('bridge-connected')).toContainText('At 192.168.1.40');
  // No memory to write in an old Bridge: the connect is its Test connection, and it says nothing
  // about a Bridge remembering anything.
  expect(bridge.routes).toEqual(['/status']);
  await expect(page.getByTestId('bridge-pair')).not.toContainText('remembers');
});

test('Settings: a server used before is one press, Connect remembers one, and Test does not', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page, {
    features: WITH_SERVERS,
    servers: [
      { host: '192.168.1.20', port: 5250 },
      { host: '192.168.1.30', port: 5251 },
    ],
  });
  await openPlayoutSettings(page);
  const recent = page.getByTestId('caspar-recent');
  await expect(recent.getByRole('button')).toHaveText(['This computer', '192.168.1.20', '192.168.1.30:5251']);

  // Test connection is /status and remembers nothing; only Connect is /connect.
  await page.getByTestId('playout-test').click();
  await expect(verdict(page)).toHaveText('✓ Connected - CasparCG 2.5.0 69e8ad5 Stable');
  expect(bridge.routes).not.toContain('/connect');

  // One press on a server used before fills in its address AND port, and connects to it.
  await recent.getByRole('button', { name: '192.168.1.30:5251' }).click();
  await expect(verdict(page)).toHaveText('✓ Connected - CasparCG 2.5.0 69e8ad5 Stable. NoaCG Bridge remembers this server.');
  await expect(page.getByTestId('caspar-host')).toHaveValue('192.168.1.30');
  await expect(page.getByTestId('caspar-amcp-port')).toHaveValue('5251');
  expect(bridge.servers?.[0]).toEqual({ host: '192.168.1.30', port: 5251 });
  await expect(recent.getByRole('button')).toHaveText(['This computer', '192.168.1.30:5251', '192.168.1.20']);

  // A typed address connects the same way.
  await page.getByTestId('caspar-host').fill('192.168.1.40');
  await page.getByTestId('caspar-amcp-port').fill('5250');
  await page.getByTestId('playout-connect').click();
  await expect(verdict(page)).toContainText('NoaCG Bridge remembers this server.');
  expect(bridge.servers?.[0]).toEqual({ host: '192.168.1.40', port: 5250 });
  // General Settings has no production, so there is nothing to put on air from here.
  await expect(page.getByTestId('playout-put-on-air')).toHaveCount(0);
  expect(bridge.actions).toEqual([]);
});

// ── The studio setup kept in NoaCG Bridge (docs/work-specs/studio-day-playout AC-11, D17, D18) ──

/** A Bridge 0.8.0: the servers with their setups, and links for another browser. */
const WITH_STUDIO = [...WITH_SERVERS, 'studio', 'pair-link'];
const STUDIO: Studio = {
  channels: [
    { channel: 1, name: 'Graphics' },
    { channel: 2, name: 'Inserts' },
  ],
  output: { channel: 1, layer: 30 },
  newMedia: 2,
};

/** seedSettings, written only when the browser holds no settings yet, so a reload reads back what
 *  the page itself wrote (the pending mark included) rather than the seed again. */
async function seedOnce(page: Page, patch: Record<string, unknown>): Promise<void> {
  await page.addInitScript(
    ([bridge, token, extra]) => {
      if (localStorage.getItem('spx-gfx-caspar')) return;
      localStorage.setItem(
        'spx-gfx-caspar',
        JSON.stringify({ agentUrl: bridge, agentToken: token, host: '127.0.0.1', amcpPort: 5250, channel: 1, layer: 20, v: 1, ...(extra as Record<string, unknown>) }),
      );
    },
    [BRIDGE, TOKEN, patch] as const,
  );
}

test('a second browser paired with the same Bridge opens with the studio setup, and nothing is typed', async ({ page }) => {
  // A browser with nothing in its storage: a second browser, another account's browser profile, or
  // one that forgot. The Bridge remembers the server and, since 0.8.0, its setup.
  const bridge = await fakeBridge(page, { pairCode: CODE, features: WITH_STUDIO, servers: [{ host: '192.168.1.20', port: 5250, studio: STUDIO }] });
  await pair(page);
  await expect(page.getByTestId('bridge-connected')).toHaveText('✓CasparCG 2.5.0At 192.168.1.20. 2 channels, NoaCG output on 1-30');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('spx-gfx-caspar') ?? '{}'));
  expect(stored).toMatchObject({ host: '192.168.1.20', amcpPort: 5250, channels: STUDIO.channels, channel: 1, layer: 30, clipChannel: 2 });
  // Taking the Bridge's setup gives it nothing back, and nothing airs.
  expect(bridge.studios).toEqual([]);
  expect(bridge.actions).toEqual([]);

  await page.getByTestId('bridge-pair-open').click();
  await reopenPlayoutSettings(page);
  const section = page.getByTestId('settings-playout');
  await expect(section.getByTestId('caspar-channel-name')).toHaveCount(2);
  await expect(section.getByTestId('caspar-channel-name').nth(0)).toHaveValue('Graphics');
  await expect(section.getByTestId('caspar-channel-name').nth(1)).toHaveValue('Inserts');
  await expect(section.getByTestId('caspar-layer')).toHaveValue('30');
  await expect(section.getByTestId('caspar-clip-channel')).toHaveValue('2');
  await expect(section.getByTestId('playout-studio-keeper')).toHaveText('Kept in NoaCG Bridge');
  await expect(section.getByTestId('playout-studio-keeper')).toHaveAttribute('title', 'NoaCG Bridge keeps this setup for 192.168.1.20, for every browser paired with it.');
});

test('a setup changed in Playout settings is kept in the Bridge for its server, and two servers keep their own', async ({ page }) => {
  await seedSettings(page, { host: '192.168.1.20' });
  const bridge = await fakeBridge(page, {
    features: WITH_STUDIO,
    servers: [
      { host: '192.168.1.20', port: 5250 },
      { host: '192.168.1.30', port: 5250, studio: STUDIO },
    ],
  });
  await openPlayoutSettings(page);
  const section = page.getByTestId('settings-playout');
  const keeper = section.getByTestId('playout-studio-keeper');
  // An untouched default is nobody's choice, so opening gives the Bridge nothing (D18).
  await expect(keeper).toHaveAttribute('data-keeper', 'ready');
  await expect(keeper).toHaveText('Kept in NoaCG Bridge');
  await expect(keeper).toHaveAttribute('title', 'Change anything here and NoaCG Bridge keeps it for 192.168.1.20, for every browser paired with it.');
  expect(bridge.studios).toEqual([]);

  await openChannelsAndLayers(page);
  await section.getByTestId('caspar-channel-add').click();
  await section.getByTestId('caspar-channel-name').nth(1).fill('Inserts');
  await expect
    .poll(() => bridge.servers?.find((s) => s.host === '192.168.1.20')?.studio)
    .toEqual({ channels: [{ channel: 1, name: 'Channel 1' }, { channel: 2, name: 'Inserts' }], output: { channel: 1, layer: 20 }, newMedia: 2 });
  await expect(keeper).toHaveText('Kept in NoaCG Bridge');
  await expect(keeper).toHaveAttribute('title', 'NoaCG Bridge keeps this setup for 192.168.1.20, for every browser paired with it.');

  // The other server is one press, and its own setup comes with it.
  const recent = section.getByTestId('caspar-recent');
  await recent.getByRole('button', { name: '192.168.1.30' }).click();
  await expect(verdict(page)).toContainText('✓ Connected');
  await expect(section.getByTestId('caspar-layer')).toHaveValue('30');
  await expect(section.getByTestId('caspar-channel-name').nth(0)).toHaveValue('Graphics');
  // And back: the first kept its own.
  await recent.getByRole('button', { name: '192.168.1.20' }).click();
  await expect(section.getByTestId('caspar-layer')).toHaveValue('20');
  await expect(section.getByTestId('caspar-channel-name').nth(0)).toHaveValue('Channel 1');
  await expect(section.getByTestId('caspar-channel-name').nth(1)).toHaveValue('Inserts');
  // Moving between servers never wrote one server's setup over the other's.
  expect(new Set(bridge.studios.map((s) => s.host))).toEqual(new Set(['192.168.1.20']));
  expect(bridge.servers?.find((s) => s.host === '192.168.1.30')?.studio).toEqual(STUDIO);
  expect(bridge.actions).toEqual([]);
});

test('a layer past what the Bridge keeps is held to it here too, so both copies name one slot', async ({ page }) => {
  await seedSettings(page, { host: '192.168.1.20' });
  const bridge = await fakeBridge(page, { features: WITH_STUDIO, servers: [{ host: '192.168.1.20', port: 5250 }] });
  await openPlayoutSettings(page);
  const section = page.getByTestId('settings-playout');
  // The Bridge keeps layers up to 9999. Typed past it, the browser used to keep 12000 and play there
  // while the Bridge, and every other browser paired with it, kept 9999.
  await openChannelsAndLayers(page);
  await section.getByTestId('caspar-layer').fill('12000');
  await expect.poll(() => bridge.servers?.[0].studio?.output).toEqual({ channel: 1, layer: 9999 });
  await expect(section.getByTestId('caspar-layer')).toHaveValue('9999');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('spx-gfx-caspar') ?? '{}').layer)).toBe(9999);
  // A negative or a fraction is held the same way the Bridge holds it.
  await section.getByTestId('caspar-layer').fill('-5');
  await expect.poll(() => bridge.servers?.[0].studio?.output.layer).toBe(0);
  await expect(section.getByTestId('caspar-layer')).toHaveValue('0');
  await section.getByTestId('caspar-layer').fill('12.6');
  await expect.poll(() => bridge.servers?.[0].studio?.output.layer).toBe(13);
  await expect(section.getByTestId('caspar-layer')).toHaveValue('13');
});

test('a change made while the Bridge is not running is given to it the next time, not replaced by its older copy', async ({ page }) => {
  await seedOnce(page, { host: '192.168.1.20', channels: STUDIO.channels, layer: 30, clipChannel: 2 });
  const bridge = await fakeBridge(page, { missing: true, features: WITH_STUDIO, servers: [{ host: '192.168.1.20', port: 5250, studio: STUDIO }] });
  await openPlayoutSettings(page);
  const section = page.getByTestId('settings-playout');
  await section.getByTestId('caspar-channel-name').nth(1).fill('Clean feed');
  await expect(section.getByTestId('playout-studio-keeper')).toHaveText('Kept in this browser');
  await expect(section.getByTestId('playout-studio-keeper')).toHaveAttribute('title', 'Kept in this browser. NoaCG Bridge is given it the next time it answers.');

  // The Bridge is started again, still holding the setup from before the change.
  bridge.missing = false;
  await page.reload();
  await reopenPlayoutSettings(page);
  const back = page.getByTestId('settings-playout');
  await expect(back.getByTestId('playout-studio-keeper')).toHaveAttribute('data-keeper', 'bridge');
  await expect(back.getByTestId('caspar-channel-name').nth(1)).toHaveValue('Clean feed');
  expect(bridge.servers?.[0].studio?.channels[1].name).toBe('Clean feed');
});

test('Playout settings left open on Home give a waiting change to the Bridge as soon as it answers', async ({ page }) => {
  await seedOnce(page, { host: '192.168.1.20', channels: STUDIO.channels, layer: 30, clipChannel: 2 });
  const bridge = await fakeBridge(page, { missing: true, features: WITH_STUDIO, servers: [{ host: '192.168.1.20', port: 5250, studio: STUDIO }] });
  await openPlayoutSettings(page);
  const section = page.getByTestId('settings-playout');
  await section.getByTestId('caspar-channel-name').nth(1).fill('Clean feed');
  const keeper = section.getByTestId('playout-studio-keeper');
  await expect(keeper).toHaveText('Kept in this browser');
  await expect(keeper).toHaveAttribute('title', 'Kept in this browser. NoaCG Bridge is given it the next time it answers.');
  // The Bridge is started while the panel is still open. Home has no status poll, and the change
  // used to wait there until the panel was closed and opened again.
  bridge.missing = false;
  await expect.poll(() => bridge.servers?.[0].studio?.channels[1].name, { timeout: 10_000 }).toBe('Clean feed');
  await expect(keeper).toHaveAttribute('data-keeper', 'bridge');
});

test('a change typed while the Bridge is still being asked is kept, not replaced by the setup it answers with', async ({ page }) => {
  await seedSettings(page, { host: '192.168.1.20' });
  const bridge = await fakeBridge(page, { features: WITH_STUDIO, slowServers: 1000, servers: [{ host: '192.168.1.20', port: 5250, studio: STUDIO }] });
  await openPlayoutSettings(page);
  const section = page.getByTestId('settings-playout');
  // Typed before the Bridge's list arrives: the sync that started first must not write over it.
  await openChannelsAndLayers(page);
  await section.getByTestId('caspar-channel-name').first().fill('Program');
  await expect(section.getByTestId('playout-studio-keeper')).toHaveAttribute('data-keeper', 'bridge', { timeout: 10_000 });
  await expect(section.getByTestId('caspar-channel-name').first()).toHaveValue('Program');
  await expect.poll(() => bridge.servers?.[0].studio?.channels[0].name, { timeout: 10_000 }).toBe('Program');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('spx-gfx-caspar') ?? '{}').studioPending ?? null)).toBeNull();
});

test('a newer NoaCG Bridge is got by a press, or by itself with the switch, and an older Bridge shows none of it', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page, { features: [], update: { version: '0.20.0', opened: '0.20.0', newer: '0.21.0', withdrawn: false, step: 'offered', auto: false } });
  await openPlayoutSettings(page);
  await expect(page.getByTestId('bridge-paired')).toHaveText('Paired');
  expect(bridge.routes).not.toContain('/update');
  await expect(page.getByTestId('bridge-update-auto')).toHaveCount(0);

  bridge.features = ['update'];
  await page.reload();
  await reopenPlayoutSettings(page);
  const line = page.getByTestId('bridge-update');
  await expect(line).toHaveText('NoaCG Bridge 0.21.0 is out. Update What’s new');
  await page.getByTestId('bridge-update-get').click();
  await expect(line).toHaveText('Getting NoaCG Bridge 0.21.0… 40 % What’s new');
  bridge.update = { ...bridge.update!, step: 'ready', percent: undefined };
  await expect(line).toHaveText('NoaCG Bridge 0.21.0 is ready. It is used the next time you start NoaCG Bridge. What’s new');
  const auto = page.getByTestId('bridge-update-auto');
  await expect(auto).not.toBeChecked();
  await auto.click();
  await expect(auto).toBeChecked();
  expect(bridge.update.auto).toBe(true);
  bridge.update = { ...bridge.update, newer: null, withdrawn: true, step: 'link' };
  await page.reload();
  await reopenPlayoutSettings(page);
  await expect(line).toHaveText('NoaCG Bridge 0.20.0 was withdrawn because of a fault. Download');
});

test('with a Bridge older than 0.8.0 the setup stays in this browser, and it says so', async ({ page }) => {
  await seedSettings(page, { host: '192.168.1.20' });
  const bridge = await fakeBridge(page, { features: WITH_SERVERS, servers: [{ host: '192.168.1.20', port: 5250 }] });
  await openPlayoutSettings(page);
  const section = page.getByTestId('settings-playout');
  const keeper = section.getByTestId('playout-studio-keeper');
  await expect(keeper).toHaveText('Kept in this browser');
  await expect(keeper).toHaveAttribute('title', 'Kept in this browser. NoaCG Bridge 0.8.0 or newer keeps it for every browser paired with it.');
  await openChannelsAndLayers(page);
  await section.getByTestId('caspar-channel-add').click();
  // The change is synced as with a new Bridge (one more reading of the list) and nothing is sent.
  const readings = () => bridge.routes.filter((r) => r === '/servers').length;
  await expect.poll(readings).toBeGreaterThanOrEqual(2);
  expect(bridge.routes).not.toContain('/studio');
  await expect(section.getByTestId('caspar-channel-row')).toHaveCount(2);
  // An older Bridge cannot make a link for another browser: the page says what to do instead.
  await section.getByTestId('playout-pair-another-copy').click();
  await expect(section.getByTestId('playout-pair-another-unavailable')).toHaveText(
    'This NoaCG Bridge cannot make another link. Start it again and copy the link it opens into the other browser.',
  );
});

test('a production page opens with the setup the Bridge keeps for its server', async ({ page }) => {
  // This browser still holds the default; another browser has set the studio up since.
  await seedSettings(page);
  // The Bridge's list answers slowly, so the status has answered well before the setup arrives:
  // what the setup then does to the status is seen on its own.
  await fakeBridge(page, { features: WITH_STUDIO, slowServers: 1000, servers: [{ host: '127.0.0.1', port: 5250, studio: STUDIO }] });
  // Follow the Bridge row itself (the Playout panel's, playout-workflow-simplification AC-3).
  await page.addInitScript(() => {
    const said: string[] = [];
    (window as unknown as { statusSaid: string[] }).statusSaid = said;
    new MutationObserver(() => {
      const text = document.querySelector('[data-testid="caspar-bridge"]')?.textContent ?? '';
      if (text && said[said.length - 1] !== text) said.push(text);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await seededPublishedProduction(page);
  await page.getByTestId('production-status').click();
  const panel = page.getByTestId('production-status-panel');
  await expect(panel.getByTestId('caspar-bridge')).toHaveAttribute('data-tone', 'ok');
  // The setup summary line is gone with the panel's Setup section; the setup the page took shows
  // where it is used: the server in the Bridge row, the output slot in its own row, and the
  // channels in Playout settings.
  await expect(panel.getByTestId('caspar-bridge')).toContainText('127.0.0.1');
  await expect(panel.getByTestId('caspar-slot').getByText('CasparCG output')).toHaveAttribute('title', 'On channel 1 (Graphics), layer 30', { timeout: 10_000 });
  // The setup it took names channels and a slot, never where the Bridge and the server are, so the
  // Bridge status poll carries on. Restarting it for the setup cleared the status back to Checking
  // and asked everything keyed on an answering Bridge again.
  await page.waitForTimeout(500);
  const said = await page.evaluate(() => (window as unknown as { statusSaid: string[] }).statusSaid);
  const answered = said.findIndex((t) => !t.includes('Checking'));
  expect(answered, said.join(' | ')).toBeGreaterThanOrEqual(0);
  expect(said.slice(answered).filter((t) => t.includes('Checking')), said.join(' | ')).toEqual([]);
  await page.keyboard.press('Escape');
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-playout-settings').click();
  await expect(page.getByTestId('playout-settings').getByTestId('caspar-channel-row')).toHaveCount(2);
});

test('a change made while the Bridge was away reaches it once the production page sees it answer', async ({ page }) => {
  // Changed here while NoaCG Bridge was closed: the browser holds the change, marked for the Bridge.
  await seedOnce(page, { channels: [{ channel: 1, name: 'Program' }], studioPending: { host: '127.0.0.1', port: 5250 } });
  const bridge = await fakeBridge(page, { missing: true, features: WITH_STUDIO, servers: [{ host: '127.0.0.1', port: 5250, studio: STUDIO }] });
  await seededPublishedProduction(page);
  await expect(page.getByTestId('production-status')).toContainText('Bridge not running');
  // The Bridge is started again; the page's own status poll sees it, and the change goes to it.
  bridge.missing = false;
  await expect.poll(() => bridge.servers?.[0].studio?.channels[0].name, { timeout: 15_000 }).toBe('Program');
});

// ── Pairing says only what is needed (AC-12, D8, D19) ───────────────────────────────────────────

test('pairing says one line per step with the rest behind info buttons, and the servers stay once connected', async ({ page }) => {
  await fakeBridge(page, {
    pairCode: CODE,
    features: WITH_STUDIO,
    servers: [
      { host: '192.168.1.20', port: 5250, studio: STUDIO },
      { host: '192.168.1.30', port: 5251 },
    ],
  });
  await page.goto(`/app?bridge=8899&code=${CODE}`);
  // On a local page there is no permission prompt to warn about, so the step is just the press.
  await expect(page.getByTestId('bridge-pair-line')).toContainText('Press Pair to let this browser use NoaCG Bridge.');
  await expect(page.getByTestId('bridge-pair-line-more')).toHaveCount(0);
  await page.getByTestId('bridge-pair-line-info').click();
  await expect(page.getByTestId('bridge-pair-line-info')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('bridge-pair-line-more')).toContainText('This link works once, within two minutes.');

  await page.getByTestId('bridge-pair-connect').click();
  await expect(page.getByTestId('bridge-connected')).toContainText('At 192.168.1.20');
  // The addresses are behind one line, and the details behind the info button.
  await page.getByTestId('bridge-elsewhere').click();
  await expect(page.getByTestId('bridge-pair')).not.toContainText('AMCP port');
  await page.getByTestId('bridge-connect-line-info').click();
  await expect(page.getByTestId('bridge-connect-line-more')).toContainText('its AMCP port (5250 unless it was changed)');
  // Connected by itself, and still offering This computer and every server used before.
  const recent = page.getByTestId('bridge-connect-recent');
  await expect(recent.getByRole('button')).toHaveText(['This computer', '192.168.1.20', '192.168.1.30:5251']);
  await expect(recent.getByRole('button', { name: '192.168.1.20' })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('bridge-another-copy')).toBeVisible();

  // The card fits a phone: no sideways scroll at 390 px.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('another browser pairs from a copied link: this page before pairing, a fresh one from the Bridge after', async ({ page, browser }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const bridge = await fakeBridge(page, { pairCode: CODE, features: WITH_STUDIO });
  await page.goto(`/app?bridge=8899&code=${CODE}`);
  // Before pairing: not the browser the operator uses? This page's own link, its code not spent.
  await page.getByTestId('bridge-pair-copy-copy').click();
  await expect(page.getByTestId('bridge-pair-copy-link')).toHaveValue(page.url());
  await expect(page.getByTestId('bridge-pair-copy-done')).toHaveText('Link copied. Paste it into the other browser’s address bar. It works once, within two minutes.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());

  // After pairing here, the Bridge opens one more code for the next browser.
  await page.getByTestId('bridge-pair-connect').click();
  await expect(page.getByTestId('bridge-pair-done')).toBeVisible();
  await page.getByTestId('bridge-another-copy').click();
  const link = await page.getByTestId('bridge-another-link').inputValue();
  expect(link).toBe(`${new URL(page.url()).origin}/app?bridge=8899&code=${bridge.openCodes[0]}`);

  // The other browser: its own profile, the same Bridge.
  const other = await (await browser.newContext()).newPage();
  await fakeBridge(other, { features: WITH_STUDIO, openCodes: bridge.openCodes, servers: bridge.servers });
  await other.goto(link);
  await other.getByTestId('bridge-pair-connect').click();
  await expect(other.getByTestId('bridge-pair-done')).toBeVisible();
  // Each code works once.
  expect(bridge.openCodes).toEqual([]);
  await other.context().close();
});

// ── What NoaCG Bridge found, once paired ────────────────────────────────────────────────────────

/** Everything a current Bridge on Windows can do. */
const WITH_ALL = [...WITH_SERVERS, 'osc', 'http', 'midi', 'companion', 'ograf-cues', 'data-file'];
/** No CasparCG on this computer. */
const NONE_HERE = ['127.0.0.1'];

test('pairing asks nothing: it says what it found, and nothing goes on air', async ({ page }) => {
  const obs = fakeObs();
  const bridge = await fakeBridge(page, { pairCode: CODE, features: WITH_ALL, obs, vmix: fakeVmix(), companion: true });
  await pair(page);
  await expect(page.getByRole('heading', { name: 'NoaCG Bridge is ready' })).toBeVisible();
  await expect(page.getByTestId('bridge-found').getByRole('listitem')).toHaveCount(4);
  await expect(page.getByTestId('bridge-connected')).toContainText('On this computer');
  await expect(page.getByTestId('bridge-obs-connected')).toContainText('OBS 32.2.1');
  await expect(page.getByTestId('bridge-companion-found')).toContainText('Bitfocus Companion');
  // No address is asked for until somebody wants one.
  await expect(page.getByTestId('bridge-connect-host')).toHaveCount(0);
  await expect(page.getByTestId('bridge-pair-open')).toHaveClass(/primary/);
  // Each program was asked what it is and nothing else.
  expect(bridge.routes.toSorted()).toEqual(['/companion/look', '/servers', '/status']);
  // A CasparCG nobody chose is shown and not remembered as the studio's server.
  expect(bridge.servers ?? []).toEqual([]);
  expect(bridge.actions).toEqual([]);
  expect(obs.actions).toEqual([]);
});

test('with nothing on this computer the page says so without a fault, and Look again finds what was started since', async ({ page }) => {
  const obs = fakeObs({ setup: 'not-running' });
  const bridge = await fakeBridge(page, { pairCode: CODE, features: WITH_ALL, obs, downHosts: NONE_HERE });
  await pair(page);
  await expect(page.getByTestId('bridge-found-nothing')).toBeVisible();
  await expect(page.getByTestId('bridge-found')).toHaveCount(0);
  await expect(page.getByTestId('bridge-connect-error')).toHaveCount(0);
  await expect(page.getByTestId('bridge-obs-problem')).toHaveCount(0);
  // A look that found no CasparCG leaves nothing behind.
  expect(bridge.servers ?? []).toEqual([]);

  obs.setup = undefined;
  bridge.downHosts = [];
  await page.getByTestId('bridge-look-again').click();
  await expect(page.getByTestId('bridge-obs-connected')).toBeVisible();
  await expect(page.getByTestId('bridge-connected')).toContainText('On this computer');
  await expect(page.getByTestId('bridge-found-nothing')).toHaveCount(0);
});

test('one line opens the addresses, for CasparCG and for an OGraf server', async ({ page }) => {
  await fakeBridge(page, { pairCode: CODE, features: WITH_ALL, obs: fakeObs(), downHosts: NONE_HERE });
  await pair(page);
  await expect(page.getByTestId('bridge-obs-connected')).toBeVisible();
  await page.getByTestId('bridge-elsewhere').click();
  await expect(page.getByTestId('settings-ograf-address')).toBeVisible();
  await page.getByTestId('bridge-connect-host').fill('10.0.0.5');
  await page.getByTestId('bridge-connect').click();
  await expect(page.getByTestId('bridge-connected')).toContainText('At 10.0.0.5');
  expect(await storedHost(page)).toBe('10.0.0.5:5250');
  await expect(page.getByTestId('bridge-obs-connected')).toBeVisible();
});

test('a server used before that is down is said, and this computer is not tried in its place', async ({ page }) => {
  const bridge = await fakeBridge(page, { pairCode: CODE, features: WITH_ALL, servers: [{ host: '192.168.1.20', port: 5250 }], downHosts: ['192.168.1.20'] });
  await pair(page);
  await expect(page.getByTestId('bridge-connect-error')).toContainText('did not answer on 192.168.1.20:5250');
  await expect(page.getByTestId('bridge-connect-host')).toHaveValue('192.168.1.20');
  await expect(page.getByTestId('bridge-found-nothing')).toHaveCount(0);
  expect(bridge.servers).toEqual([{ host: '192.168.1.20', port: 5250 }]);
});

test('a CasparCG and an OBS found once are not blamed when they are closed at the next pairing', async ({ page }) => {
  const obs = fakeObs();
  const bridge = await fakeBridge(page, { pairCode: CODE, features: WITH_ALL, obs, vmix: fakeVmix() });
  await pair(page);
  await expect(page.getByTestId('bridge-connected')).toBeVisible();
  await expect(page.getByTestId('bridge-obs-connected')).toBeVisible();

  bridge.pairCode = CODE;
  bridge.downHosts = NONE_HERE;
  obs.setup = 'not-running';
  await pair(page);
  await expect(page.getByTestId('bridge-vmix-connected')).toBeVisible();
  await expect(page.getByTestId('bridge-connect-checking')).toHaveCount(0);
  await expect.poll(() => bridge.routes.filter((r) => r === '/status').length).toBe(2);
  await page.waitForTimeout(300);
  await expect(page.getByTestId('bridge-obs-problem')).toHaveCount(0);
  await expect(page.getByTestId('bridge-connect-error')).toHaveCount(0);
  await expect(page.getByTestId('bridge-connect-host')).toHaveCount(0);
});

test('an OBS that runs and cannot be used is said, and Try again looks for everything', async ({ page }) => {
  const obs = fakeObs({ setup: 'password' });
  const bridge = await fakeBridge(page, { pairCode: CODE, features: WITH_ALL, obs, downHosts: NONE_HERE });
  await pair(page);
  await expect(page.getByTestId('bridge-obs-problem')).toContainText(OBS_SENTENCES.password);
  await expect(page.getByTestId('bridge-found-nothing')).toHaveCount(0);
  bridge.downHosts = [];
  await page.getByTestId('bridge-obs-retry').click();
  await expect(page.getByTestId('bridge-connected')).toContainText('On this computer');
});

for (const { setup, said } of [{ setup: 'not-running', said: false }, { setup: 'not-vmix', said: true }] as const) {
  test(`a vMix never used here that is ${setup} is ${said ? 'said' : 'no fault'}`, async ({ page }) => {
    const vmix = fakeVmix();
    vmix.state.setup = { hop: 'target', code: 'unreachable', setup, detail: 'What the Bridge says about vMix.' };
    await fakeBridge(page, { pairCode: CODE, features: WITH_ALL, vmix, downHosts: NONE_HERE });
    await pair(page);
    await expect(page.getByTestId(said ? 'bridge-vmix-problem' : 'bridge-found-nothing')).toBeVisible();
    await expect(page.getByTestId('bridge-vmix-problem')).toHaveCount(said ? 1 : 0);
  });
}

test('a Bridge that cannot say which servers it remembers gets none added by the look', async ({ page }) => {
  const bridge = await fakeBridge(page, { pairCode: CODE, features: WITH_ALL, servers: [{ host: '192.168.1.20', port: 5250 }] });
  await page.route(`${BRIDGE}/servers`, (route) => route.abort('connectionrefused'));
  await pair(page);
  await expect(page.getByTestId('bridge-connected')).toContainText('On this computer');
  expect(bridge.servers).toEqual([{ host: '192.168.1.20', port: 5250 }]);
});

test('a web page answering on the port of Companion is not shown as Companion', async ({ page }) => {
  const bridge = await fakeBridge(page, { pairCode: CODE, features: WITH_ALL, companion: '<!doctype html><title>App</title>', downHosts: NONE_HERE });
  await pair(page);
  await expect(page.getByTestId('bridge-found-nothing')).toBeVisible();
  expect(bridge.routes).toContain('/companion/look');
  await expect(page.getByTestId('bridge-companion-found')).toHaveCount(0);
});

for (const up of [true, false]) {
  test(`the OGraf server set up here ${up ? 'is named when it answers' : 'opens the addresses when it does not answer'}`, async ({ page }) => {
    await seedSettings(page, { ograf: { baseUrl: 'http://192.168.1.40:8080' } });
    await fakeBridge(page, { pairCode: CODE, features: WITH_ALL, downHosts: NONE_HERE });
    await page.route(/127\.0\.0\.1:8899\/(status|list)$|localhost:8899\/(status|list)$/, async (route) => {
      if (!route.request().postData()?.includes('"ograf"')) return route.fallback();
      const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type' };
      if (!up) return route.fulfill({ headers, json: { ok: false, v: 2, error: { hop: 'target', code: 'unreachable', detail: 'The OGraf server did not answer.' } } });
      return route.fulfill({ headers, json: { ok: true, v: 2, version: 'Studio OGraf', raw: '200', items: [], renderers: [] } });
    });
    await pair(page);
    if (up) await expect(page.getByTestId('bridge-ograf-connected')).toContainText('At 192.168.1.40:8080');
    else await expect(page.getByTestId('settings-ograf-address')).toHaveValue(/192\.168\.1\.40:8080/);
  });
}

test('an address connected while the look at this computer is still out is not replaced by it', async ({ page }) => {
  const bridge = await fakeBridge(page, { pairCode: CODE, features: WITH_ALL });
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route(`${BRIDGE}/status`, async (route) => {
    if (route.request().postData()?.includes('127.0.0.1')) await held;
    await route.fallback();
  });
  await pair(page);
  await expect(page.getByTestId('bridge-pair-open')).toBeVisible();
  await page.getByTestId('bridge-elsewhere').click();
  await page.getByTestId('bridge-connect-host').fill('10.0.0.5');
  await page.getByTestId('bridge-connect').click();
  await expect(page.getByTestId('bridge-connected')).toContainText('At 10.0.0.5');
  const late = page.waitForResponse(`${BRIDGE}/status`);
  answer();
  await (await late).finished();
  // Time for a wrong page to act on it.
  await page.waitForTimeout(300);
  expect(bridge.routes.filter((r) => r === '/connect')).toHaveLength(1);
  await expect(page.getByTestId('bridge-connected')).toContainText('At 10.0.0.5');
  expect(await storedHost(page)).toBe('10.0.0.5:5250');
});

test('a Bridge that stops answering after pairing is said, with NoaCG still one press away', async ({ page }) => {
  await fakeBridge(page, { pairCode: CODE, features: WITH_ALL, obs: fakeObs() });
  let healths = 0;
  await page.route(`${BRIDGE}/health`, (route) => (++healths === 1 ? route.fallback() : route.abort('connectionrefused')));
  await pair(page);
  await expect(page.getByTestId('bridge-connect-error')).toHaveAttribute('data-state', 'bridge');
  await expect(page.getByTestId('bridge-pair-open')).toBeVisible();
});

test.describe('in Safari', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' });

  test('a studio without https still offers Pair, as Safari only stops a secure page', async ({ page, baseURL }) => {
    const site = 'http://studio.example';
    await page.route(`${site}/**`, async (route) => {
      const asked = new URL(route.request().url());
      await route.fulfill({ response: await route.fetch({ url: `${baseURL}${asked.pathname}${asked.search}` }) });
    });
    await page.goto(`${site}/app?bridge=8899&code=${CODE}`);
    await expect(page.getByTestId('bridge-pair-connect')).toBeVisible();
    await expect(page.getByTestId('bridge-pair-safari')).toHaveCount(0);
  });

  test('the hosted pairing page says at once that Safari cannot connect, and gives the link for another browser', async ({ page, baseURL }) => {
    // The hosted studio is a public origin, where the browser gates a program on this computer.
    const hosted = 'https://studio.example';
    await page.route(`${hosted}/**`, async (route) => {
      const asked = new URL(route.request().url());
      await route.fulfill({ response: await route.fetch({ url: `${baseURL}${asked.pathname}${asked.search}` }) });
    });
    // Safari knows neither name of the permission.
    await page.addInitScript(() => {
      navigator.permissions.query = () => Promise.reject(new TypeError('not a permission name'));
    });
    const bridge = await fakeBridge(page, { pairCode: CODE });
    await page.goto(`${hosted}/app?bridge=8899&code=${CODE}`);
    await expect(page.getByTestId('bridge-pair-safari')).toContainText('Chrome, Edge or Firefox');
    await expect(page.getByTestId('bridge-pair-connect')).toHaveCount(0);
    await page.getByTestId('bridge-pair-copy-copy').click();
    await expect(page.getByTestId('bridge-pair-copy-link')).toHaveValue(`${hosted}/app?bridge=8899&code=${CODE}`);
    expect(bridge.paired).toEqual([]);
  });
});

test.describe('on a Mac', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' });

  test('vMix is not asked for, but a production that uses it keeps its settings', async ({ page }) => {
    const vmix = fakeVmix();
    await fakeBridge(page, { pairCode: CODE, features: WITH_ALL, vmix });
    await pair(page);
    await expect(page.getByTestId('bridge-connected')).toBeVisible();
    await expect(page.getByTestId('bridge-vmix-connected')).toHaveCount(0);
    await page.getByTestId('bridge-pair-open').click();
    await reopenPlayoutSettings(page);
    await expect(page.getByTestId('settings-ograf')).toBeVisible();
    await expect(page.getByTestId('settings-vmix')).toHaveCount(0);
    expect(vmix.routes).toEqual([]);

    await seededPublishedProduction(page);
    await page.getByTestId('production-status').click();
    await page.getByTestId('production-status-panel').getByTestId('vmix-switch').click();
    await expect.poll(() => vmix.routes.length).toBeGreaterThan(0);
  });
});

// ── The hops, each told apart ───────────────────────────────────────────────────────────────

test("a working connection reports CasparCG's own version, from a real VERSION round-trip", async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page);
  await openPlayoutSettings(page);
  await page.getByTestId('playout-test').click();
  await expect(verdict(page)).toHaveAttribute('data-state', 'ok');
  await expect(verdict(page)).toContainText('2.5.0 69e8ad5 Stable');
  // It asked the server, rather than concluding from the settings being filled in.
  expect(bridge.actions).toEqual([]);
});

test('no Bridge running says so, and says what to start', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page, { missing: true });
  await openPlayoutSettings(page);
  await page.getByTestId('playout-test').click();
  await expect(verdict(page)).toHaveAttribute('data-state', 'bridge');
  await expect(verdict(page)).toContainText('Start NoaCG Bridge');
  await expect(verdict(page)).toContainText('the NoaCG Bridge file you downloaded');
});

test('an agent from before the protocol is "update NoaCG Bridge", not "not running"', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page, { outdated: true });
  await openPlayoutSettings(page);
  await page.getByTestId('playout-test').click();
  await expect(verdict(page)).toHaveAttribute('data-state', 'outdated');
  await expect(verdict(page)).toContainText('too old for this page');
});

test('a rejected token is its own verdict, not "unreachable"', async ({ page }) => {
  await seedSettings(page, { agentToken: 'stale-token' });
  await fakeBridge(page);
  await openPlayoutSettings(page);
  await page.getByTestId('playout-test').click();
  await expect(verdict(page)).toHaveAttribute('data-state', 'token');
  await expect(verdict(page)).toContainText('rejected this token');
});

test('a missing CasparCG names the server and port, not a raw socket error on its own', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page, { serverDown: true });
  await openPlayoutSettings(page);
  await page.getByTestId('playout-test').click();
  await expect(verdict(page)).toHaveAttribute('data-state', 'server');
  // `ECONNREFUSED 127.0.0.1:5250` alone is not a sentence anyone should have to read.
  await expect(verdict(page)).toContainText('CasparCG did not answer on 127.0.0.1:5250');
});

test('a CasparCG that answers and refuses is a different verdict from one that never answered', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page, { refuses: '404 PLAY FAILED' });
  await openPlayoutSettings(page);
  await page.getByTestId('playout-test').click();
  await expect(verdict(page)).toHaveAttribute('data-state', 'server');
  await expect(verdict(page)).toContainText('404 PLAY FAILED');
  await expect(verdict(page)).not.toContainText('did not answer');
});

// ── Local Network Access ────────────────────────────────────────────────────────────────────

test('the permission diagnosis is only ever offered where the browser actually gates it', async ({ page }) => {
  // The measured matrix from docs/BRIDGE.md §1b, pinned as code. Getting this wrong in either
  // direction is a lie told to an operator: a page on localhost that blames a permission sends
  // them to a setting that is not the problem, and a hosted page that stays silent about it
  // leaves them with a call that HANGS on an unanswered prompt.
  await page.goto('/app');
  const matrix = await page.evaluate(async () => {
    const { localNetworkGateApplies } = await __noacgImport('/src/control/playoutLink.ts');
    const bridge = 'http://127.0.0.1:8899';
    return {
      hostedToLoopback: localNetworkGateApplies('https://noacg.studio', bridge),
      loopbackToLoopback: localNetworkGateApplies('http://localhost:5184', bridge),
      lanSelfHostToLoopback: localNetworkGateApplies('http://192.168.0.120:3000', bridge),
      hostedToLanBridge: localNetworkGateApplies('https://noacg.studio', 'http://10.0.0.4:8899'),
      hostedToPublicBridge: localNetworkGateApplies('https://noacg.studio', 'https://bridge.example.com'),
      // Ordinary PUBLIC names that a prefix match would read as local. Getting these wrong
      // withholds the one diagnosis that explains the failure.
      lookalikeLocalhost: localNetworkGateApplies('https://localhost.evil.example', bridge),
      lookalikeLan: localNetworkGateApplies('https://10.0.0.1.evil.example', bridge),
    };
  });
  expect(matrix).toEqual({
    hostedToLoopback: true,
    loopbackToLoopback: false,
    lanSelfHostToLoopback: false,
    hostedToLanBridge: true,
    hostedToPublicBridge: false,
    lookalikeLocalhost: true,
    lookalikeLan: true,
  });
});

test('a browser that has no such permission reports "unknown" rather than pretending it is granted', async ({ page }) => {
  // Chrome and Firefox 153+ expose the gate as an ordinary permission; Safari and an older
  // Firefox know none of its names and throw. Reading that as "granted" would produce a call that simply fails with no
  // explanation, and reading it as "prompt" would send a Safari user hunting for a bubble that
  // browser never shows - so it has its own answer, and its own sentence in the panel.
  await page.goto('/app');
  const state = await page.evaluate(async () => {
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: { query: () => Promise.reject(new TypeError('unknown permission name')) },
    });
    const { localNetworkPermission } = await __noacgImport('/src/control/playoutLink.ts');
    return localNetworkPermission();
  });
  expect(state).toBe('unknown');
});

test('the loopback permission is read by the name Firefox and current Chrome use, and an older Chrome still answers', async ({ page }) => {
  // The Bridge is on loopback. Firefox 153+ and Chrome after the split call that half
  // `loopback-network`; an older Chrome knows only `local-network-access`. Asking for the old
  // name alone read Firefox as "no such permission" and blamed the browser for a waiting prompt.
  await page.goto('/app');
  const read = async (known: Record<string, string>) =>
    page.evaluate(async (names) => {
      Object.defineProperty(navigator, 'permissions', {
        configurable: true,
        value: {
          query: ({ name }: { name: string }) =>
            name in names ? Promise.resolve({ state: names[name] }) : Promise.reject(new TypeError(`unknown ${name}`)),
        },
      });
      const { localNetworkPermission } = await __noacgImport('/src/control/playoutLink.ts');
      return localNetworkPermission();
    }, known);
  expect(await read({ 'loopback-network': 'prompt', 'local-network': 'granted' })).toBe('prompt');
  expect(await read({ 'local-network-access': 'granted' })).toBe('granted');

  // Which browser, by user agent, only to word the sentence: every Chromium and Firefox UA also
  // says "Safari", so Safari is the one that says it with nothing else.
  const who = await page.evaluate(async () => {
    const { isFirefox, isSafari } = await __noacgImport('/src/control/playoutLink.ts');
    const ua = {
      firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:156.0) Gecko/20100101 Firefox/156.0',
      chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
      edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36 Edg/149.0.0.0',
      safari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    };
    return Object.fromEntries(Object.entries(ua).map(([k, v]) => [k, { firefox: isFirefox(v), safari: isSafari(v) }]));
  });
  expect(who).toEqual({
    firefox: { firefox: true, safari: false },
    chrome: { firefox: false, safari: false },
    edge: { firefox: false, safari: false },
    safari: { firefox: false, safari: true },
  });
});

// ── The settings themselves ─────────────────────────────────────────────────────────────────

test('the server is configured once, app-wide, and survives a reload', async ({ page }) => {
  await fakeBridge(page);
  await openPlayoutSettings(page);
  const section = page.getByTestId('settings-playout');
  await section.getByTestId('caspar-host').fill('caspar-01.studio.lan');
  // Renumbering the graphics channel's row carries the graphics default along with it.
  await openChannelsAndLayers(page);
  await section.getByTestId('caspar-channel-number').first().fill('2');
  await section.getByTestId('caspar-layer').fill('30');
  await section.getByTestId('bridge-token').fill(TOKEN);
  // The NoaCG output's tooltip tracks the numbers, so where CasparCG will be told is there before it is sent.
  await expect(section.locator('label[for="caspar-graphics-channel"]')).toHaveAttribute('title', /2-30/);

  await page.reload();
  await reopenPlayoutSettings(page);
  const back = page.getByTestId('settings-playout');
  await expect(back.getByTestId('caspar-host')).toHaveValue('caspar-01.studio.lan');
  // A studio that changed them finds Channels and layers open by itself.
  await expect(back.getByTestId('caspar-channels-and-layers')).toHaveAttribute('open');
  await expect(back.getByTestId('caspar-channel-number')).toHaveValue('2');
  await expect(back.getByTestId('caspar-graphics-channel')).toHaveValue('2');
  await expect(back.getByTestId('caspar-layer')).toHaveValue('30');
});

test('a studio saved before channels had names reads as one row, and one click adds a second channel named by its number', async ({ page }) => {
  // A v1 record with one channel and no table: the table is that one channel, named by its number,
  // and clips still go where they always went. Seeded only when ABSENT, unlike seedSettings,
  // because the reload below must read back what the table wrote, not the seed again.
  await page.addInitScript(
    ([bridge, token]) => {
      if (localStorage.getItem('spx-gfx-caspar')) return;
      localStorage.setItem(
        'spx-gfx-caspar',
        JSON.stringify({ agentUrl: bridge, agentToken: token, host: '127.0.0.1', amcpPort: 5250, channel: 3, layer: 20, v: 1 }),
      );
    },
    [BRIDGE, TOKEN] as const,
  );
  await fakeBridge(page);
  await openPlayoutSettings(page);
  const section = page.getByTestId('settings-playout');
  await expect(section.getByTestId('caspar-channel-row')).toHaveCount(1);
  await expect(section.getByTestId('caspar-channel-number')).toHaveValue('3');
  // Named by number, never by a use: NoaCG does not assume what a studio puts on a channel.
  await expect(section.getByTestId('caspar-channel-name')).toHaveValue('Channel 3');
  await expect(section.getByTestId('caspar-graphics-channel')).toHaveValue('3');
  await expect(section.getByTestId('caspar-clip-channel')).toHaveValue('3');
  // The graphics channel cannot be removed out from under the output URL.
  await expect(section.getByTestId('caspar-channel-remove')).toBeDisabled();

  // Add channel: the next number, named by that number and made the clip default.
  await section.getByTestId('caspar-channel-add').click();
  const rows = section.getByTestId('caspar-channel-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1).getByTestId('caspar-channel-number')).toHaveValue('4');
  await expect(rows.nth(1).getByTestId('caspar-channel-name')).toHaveValue('Channel 4');
  await expect(section.getByTestId('caspar-clip-channel')).toHaveValue('4');
  // A starting name is not said twice: the pick reads `Channel 4`, not `4 · Channel 4`.
  await expect(section.getByTestId('caspar-clip-channel').locator('option:checked')).toHaveText('Channel 4');
  // A second added row: named the same way, and the clip default stays where it was put.
  await section.getByTestId('caspar-channel-add').click();
  await expect(rows.nth(2).getByTestId('caspar-channel-name')).toHaveValue('Channel 5');
  await expect(section.getByTestId('caspar-clip-channel')).toHaveValue('4');

  // The operator's own word for a channel is kept; a starting name follows its number.
  await rows.nth(1).getByTestId('caspar-channel-name').fill('Inserts');
  await expect(section.getByTestId('caspar-clip-channel').locator('option:checked')).toHaveText('4 · Inserts');
  await rows.nth(2).getByTestId('caspar-channel-number').fill('7');
  await expect(rows.nth(2).getByTestId('caspar-channel-name')).toHaveValue('Channel 7');

  // A number past the range is clamped, never a row that silently vanishes on the next load.
  await rows.nth(2).getByTestId('caspar-channel-number').fill('150');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2).getByTestId('caspar-channel-number')).toHaveValue('99');

  // Two rows on one number is a typo the table says out loud.
  await rows.nth(2).getByTestId('caspar-channel-number').fill('4');
  await expect(section.getByTestId('caspar-channel-duplicate')).toContainText('channel 4');
  await rows.nth(2).getByTestId('caspar-channel-remove').click();
  await expect(section.getByTestId('caspar-channel-duplicate')).toHaveCount(0);

  await page.reload();
  await reopenPlayoutSettings(page);
  const back = page.getByTestId('settings-playout');
  await expect(back.getByTestId('caspar-channel-row')).toHaveCount(2);
  await expect(back.getByTestId('caspar-clip-channel')).toHaveValue('4');
  await expect(back.getByTestId('caspar-graphics-channel')).toHaveValue('3');

  // Removing the insert channel sends clips back to the graphics channel rather than to a
  // number no row names.
  await back.getByTestId('caspar-channel-row').nth(1).getByTestId('caspar-channel-remove').click();
  await expect(back.getByTestId('caspar-channel-row')).toHaveCount(1);
  await expect(back.getByTestId('caspar-clip-channel')).toHaveValue('3');
});

test('the channel table offers the channels the server reports, and says which row it lacks', async ({ page }) => {
  // A studio that typed channel 3, on a server whose casparcg.config has 1 and 2: a cue on 3
  // would be a silent no-show on air.
  await seedSettings(page, {
    channels: [
      { channel: 1, name: 'Program' },
      { channel: 3, name: 'Channel 3' },
    ],
    clipChannel: 1,
  });
  const bridge = await fakeBridge(page, {
    features: ['servers', 'channels'],
    reports: {
      '127.0.0.1': [
        { channel: 1, mode: '1080i5000' },
        { channel: 2, mode: '720p5000' },
      ],
    },
  });
  await openPlayoutSettings(page);
  const section = page.getByTestId('settings-playout');
  const rows = section.getByTestId('caspar-channel-row');
  await expect(rows.nth(0).getByTestId('caspar-channel-mode')).toHaveText('1080i5000');
  await expect(rows.nth(1).getByTestId('caspar-channel-mode')).toHaveText('Not on server');
  await expect(section.getByTestId('caspar-channel-missing')).toContainText('no channel 3');
  await expect(section.getByTestId('caspar-channels-hint')).toContainText('The server reports 2 channels.');

  // Add channel offers the channel the server has and no row names, never a guessed number.
  const add = section.getByTestId('caspar-channel-add');
  await expect(add).toHaveText('+ Add channel 2');
  await add.click();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2).getByTestId('caspar-channel-number')).toHaveValue('2');
  await expect(rows.nth(2).getByTestId('caspar-channel-name')).toHaveValue('Channel 2');
  await expect(rows.nth(2).getByTestId('caspar-channel-mode')).toHaveText('720p5000');
  // The first channel added beside the graphics one takes the clips, as it always has.
  await expect(section.getByTestId('caspar-clip-channel')).toHaveValue('2');
  // Every channel the server has is listed now: Add channel is the next number up again, and
  // the row it adds is said to be one the server lacks.
  await expect(add).toHaveText('+ Add channel');
  await add.click();
  await expect(rows.nth(3).getByTestId('caspar-channel-number')).toHaveValue('4');
  await expect(rows.nth(3).getByTestId('caspar-channel-mode')).toHaveText('Not on server');
  await expect(section.getByTestId('caspar-channel-missing')).toContainText('no channel 3 or 4');
  await rows.nth(3).getByTestId('caspar-channel-remove').click();

  // The stray row, removed: nothing left to warn about.
  await rows.nth(1).getByTestId('caspar-channel-remove').click();
  await expect(section.getByTestId('caspar-channel-missing')).toHaveCount(0);

  // A list read from one server never speaks for another typed since; Connect reads that one's.
  await section.getByTestId('caspar-host').fill('192.168.1.40');
  await expect(section.getByTestId('caspar-channel-mode')).toHaveCount(0);
  bridge.reports!['192.168.1.40'] = [{ channel: 1, mode: '1080p5000' }];
  await section.getByTestId('playout-connect').click();
  await expect(rows.nth(0).getByTestId('caspar-channel-mode')).toHaveText('1080p5000');
  await expect(rows.nth(1).getByTestId('caspar-channel-mode')).toHaveText('Not on server');
  // Asked only through its own route; nothing went to a layer.
  expect(bridge.actions).toEqual([]);
});

// A Bridge with the route whose server gave no channel it could read, and a Bridge without it.
for (const [features, which] of [
  [['servers', 'channels'], 'a server that cannot say which channels it has'],
  [['servers'], 'a Bridge older than the channel list'],
] as const) {
  test(`${which} leaves the channel table as it always was`, async ({ page }) => {
    const asks = (features as readonly string[]).includes('channels');
    await seedSettings(page, { channels: [{ channel: 1, name: 'Program' }] });
    // The older Bridge's fake would answer a list if the page asked it (the tripwire above).
    const bridge = await fakeBridge(page, { features: [...features], reports: asks ? {} : { '127.0.0.1': [{ channel: 1, mode: '1080i5000' }] } });
    await openPlayoutSettings(page);
    const section = page.getByTestId('settings-playout');
    if (asks) await expect.poll(() => bridge.routes.includes('/channels')).toBe(true);
    await expect(section.getByTestId('caspar-channel-add')).toHaveText('+ Add channel');
    await section.getByTestId('caspar-channel-add').click();
    await expect(section.getByTestId('caspar-channel-number').nth(1)).toHaveValue('2');
    // Connect reads the channels again once it has answered.
    const reads = () => bridge.routes.filter((r) => r === '/channels').length;
    const before = reads();
    await section.getByTestId('playout-connect').click();
    await expect(verdict(page)).toContainText('Connected');
    if (asks) await expect.poll(reads).toBeGreaterThan(before);
    // Had the page asked the older Bridge, the second row would read "Not on server" by now.
    // A server that does not report its channels gets no count line (playout-workflow-simplification AC-10).
    await expect(section.getByTestId('caspar-channels-hint')).toHaveCount(0);
    await expect(section.getByTestId('caspar-channel-mode')).toHaveCount(0);
    if (!asks) expect(bridge.routes).not.toContain('/channels');
  });
}

test('editing a setting drops the last verdict, so a stale tick never speaks for new numbers', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page);
  await openPlayoutSettings(page);
  await page.getByTestId('playout-test').click();
  await expect(verdict(page)).toHaveAttribute('data-state', 'ok');
  await page.getByTestId('settings-playout').getByTestId('caspar-host').fill('another-box.lan');
  await expect(verdict(page)).toHaveCount(0);
});

// ── Load and Unload on the output slot (playout-workflow-simplification AC-3, AC-5) ─────────────

/** A production with its published capabilities faked in - publishing is backend-gated and
 *  lives on the live checklist (the same door e2e/productions.spec.ts opens for the SPX file).
 *  Its CasparCG destination starts its CasparCG switch on (AC-4); the Playout panel is left open. */
async function publishedProduction(page: Page): Promise<void> {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await openProductionWithCurrent(page, 'Evening News');
  await page.evaluate(async () => {
    const { loadShows, setShowHostedSlug, setShowOutputSlug, setShowOutputSetup } = await __noacgImport('/src/model/shows.ts');
    const id = loadShows()[0].id;
    setShowOutputSetup(id, { v: 1, destinations: [{ id: 'casparcg', profile: 'casparcg' }] });
    setShowHostedSlug(id, 'demo-slug');
    setShowOutputSlug(id, 'demo-output');
  });
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.getByTestId('production-status').click();
}

/** THE WHOLE LIVE LINK is one action: a take of the production's own output URL, on the
 *  configured slot. Everything after it - every cue, take, update, recovery - travels on the
 *  durable command log the /output page already follows, which is why there is no per-cue
 *  traffic here and no second copy of the graphics on the wire. The dev port is per checkout
 *  (docs/DEV_PORTS.md), so the ORIGIN is not pinned - what is pinned is that the action carries
 *  this production's own output URL and nothing else, in the protocol's own words - named for
 *  the layer it lands on, which is what READY calls it (docs/work-specs/playout-ready R5). */
const LOAD_2_30 = {
  verb: 'take',
  item: { kind: 'url', name: expect.stringMatching(/^https?:\/\/[^"]+\/output\?production=demo-output&destination=casparcg&name=CasparCG%202-30$/) },
  slot: { adapter: 'casparcg', channel: 2, layer: 30 },
};

test('the CasparCG slot row is absent until a Bridge is paired, which the panel offers instead', async ({ page }) => {
  await fakeBridge(page);
  await publishedProduction(page);
  const panel = page.getByTestId('production-status-panel');
  // The output URL row - the manual route that has always worked - is there either way.
  await expect(panel.getByTestId('copy-output-url')).toBeVisible();
  // A dead control on the busiest surface in the app would be worse than no control: with CasparCG
  // on and no Bridge paired, the Bridge row offers Download and Pair instead (D8).
  await expect(panel.getByTestId('caspar-switch')).toBeChecked();
  await expect(panel.getByTestId('bridge-pair')).toBeVisible();
  await expect(panel.getByTestId('caspar-slot')).toHaveCount(0);
  await expect(page.getByTestId('caspar-put-on-air')).toHaveCount(0);
  await expect(page.getByTestId('caspar-load')).toHaveCount(0);
});

test('one button puts the production on the configured channel, and one takes it off', async ({ page }) => {
  // The Bridge this fake models by default lists no `state` feature, so the slot cannot be read
  // (an older Bridge, which must keep working: the spec's preserved behaviour).
  await seedSettings(page, { channel: 2, layer: 30 });
  const bridge = await fakeBridge(page);
  await publishedProduction(page);
  const slot = page.getByTestId('production-status-panel').getByTestId('caspar-slot');

  // The row names CasparCG, not a channel and layer (#2125); where it will send is its tooltip,
  // there BEFORE it is pressed.
  await expect(slot.getByText('CasparCG output')).toHaveAttribute('title', 'On channel 2, layer 30');
  await expect(slot).not.toContainText('2-30');
  await slot.getByTestId('caspar-put-on-air').click();
  await expect.poll(() => bridge.actions.length).toBe(1);
  expect(bridge.actions[0]).toMatchObject(LOAD_2_30);
  await expect(page.getByTestId('production-note').filter({ hasText: 'failed' })).toHaveCount(0);
  // It cannot read the slot, so it says what it sent, and keeps both buttons.
  await expect(slot).toContainText('Loaded');

  await slot.getByTestId('caspar-take-off-air').click();
  await expect.poll(() => bridge.actions.length).toBe(2);
  expect(bridge.actions[1]).toMatchObject({ verb: 'out', slot: { adapter: 'casparcg', channel: 2, layer: 30 } });
  await expect(slot).toContainText('Unknown');
});

/** Playout settings from the production header's Setup menu, with the panel closed first. */
async function openSetupPlayoutSettings(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-playout-settings').click();
  await expect(page.getByTestId('settings-playout')).toBeVisible();
}

test('a CasparCG production loads and unloads with one press each, with no channel or layer to choose (#2125)', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page);
  await publishedProduction(page);
  const panel = page.getByTestId('production-status-panel');
  const slot = panel.getByTestId('caspar-slot');
  await expect(slot).toContainText('CasparCG output');
  // The main path asks nothing about channels or layers and does not print them.
  await expect(panel).not.toContainText('1-20');
  await expect(panel.getByRole('spinbutton')).toHaveCount(0);
  await expect(panel.getByRole('combobox')).toHaveCount(0);

  await slot.getByTestId('caspar-put-on-air').click();
  await expect.poll(() => bridge.actions.length).toBe(1);
  expect(bridge.actions[0]).toMatchObject({ verb: 'take', item: { kind: 'url' }, slot: { adapter: 'casparcg', channel: 1, layer: 20 } });
  await slot.getByTestId('caspar-take-off-air').click();
  await expect.poll(() => bridge.actions.length).toBe(2);
  expect(bridge.actions[1]).toMatchObject({ verb: 'out', slot: { adapter: 'casparcg', channel: 1, layer: 20 } });

  // The defaults live in Playout settings, folded away until someone opens them.
  await openSetupPlayoutSettings(page);
  const fold = page.getByTestId('caspar-channels-and-layers');
  await expect(fold).not.toHaveAttribute('open');
  await expect(page.getByTestId('caspar-layer')).toBeHidden();
  await fold.getByText('Channels and layers').click();
  await expect(page.getByTestId('caspar-layer')).toHaveValue('20');
  await expect(page.getByTestId('caspar-graphics-channel')).toHaveValue('1');
});

test('a studio that set its own channel and layer finds them in Playout settings, open and unchanged (#2125)', async ({ page }) => {
  await seedSettings(page, { channel: 2, layer: 30 });
  await fakeBridge(page);
  await publishedProduction(page);
  await expect(page.getByTestId('production-status-panel').getByTestId('caspar-slot')).toBeVisible();
  await openSetupPlayoutSettings(page);
  await expect(page.getByTestId('caspar-channels-and-layers')).toHaveAttribute('open');
  await expect(page.getByTestId('caspar-graphics-channel')).toHaveValue('2');
  await expect(page.getByTestId('caspar-layer')).toHaveValue('30');
});

test('a slot that cannot be read is never loaded over, and a double press loads once', async ({ page }) => {
  await seedSettings(page, { channel: 2, layer: 30 });
  const bridge = await slotBridge(page);
  bridge.refuseState = true;
  await publishedProduction(page);
  const slot = page.getByTestId('production-status-panel').getByTestId('caspar-slot');
  await expect(slot).toContainText('Cannot read');
  // The header offers no Load for a slot it cannot read, and the panel's Load sends nothing.
  await expect(page.getByTestId('playout-action-slot').getByTestId('caspar-load')).toHaveCount(0);
  await slot.getByTestId('caspar-put-on-air').click();
  await expect(page.getByTestId('production-note')).toContainText('Load on CasparCG was not sent: cannot read 2-30');
  expect(bridge.actions).toEqual([]);
  // Readable again: two quick presses put the output on the slot once.
  bridge.refuseState = false;
  await page.getByTestId('production-status-panel').getByTestId('playout-check-now').click();
  await expect(slot).toContainText('Empty', { timeout: 20_000 });
  await slot.getByTestId('caspar-put-on-air').dblclick();
  await expect(slot).toContainText('Loading…');
  expect(bridge.actions).toHaveLength(1);
});

test('with a Bridge that reads the slot, Load and Unload each show in the slot row, in their own words', async ({ page }) => {
  await seedSettings(page, { channel: 2, layer: 30 });
  const bridge = await slotBridge(page);
  await publishedProduction(page);
  const slot = page.getByTestId('production-status-panel').getByTestId('caspar-slot');
  await expect(slot.getByText('CasparCG output')).toHaveAttribute('title', 'On channel 2, layer 30');
  await expect(slot).toContainText('Empty');
  // Load is due, so the header's one action slot offers it too (D1).
  await expect(page.getByTestId('playout-action-slot').getByTestId('caspar-load')).toHaveText('Load on CasparCG');
  await slot.getByTestId('caspar-put-on-air').click();
  // A success shows once the slot is read again and holds this production. No renderer reports
  // in this offline walk, so it is loading rather than connected.
  await expect(slot).toContainText('Loading…');
  await expect(page.getByTestId('production-status')).toContainText('Loading…');
  expect(bridge.actions).toHaveLength(1);
  expect(bridge.actions[0]).toMatchObject(LOAD_2_30);
  await expect(page.getByTestId('playout-action-slot').getByTestId('caspar-load')).toHaveCount(0);
  // THE WORDS, not only the state: both presses succeed identically, so a message written from the
  // result alone once read "On 2-30" after Take off too. The slot row reads the slot instead.
  await slot.getByTestId('caspar-take-off-air').click();
  await expect(slot).toContainText('Empty');
  await expect(slot.getByTestId('caspar-take-off-air')).toHaveCount(0);
  expect(bridge.actions[1]).toMatchObject({ verb: 'out', slot: { channel: 2, layer: 30 } });
});

test('after a CasparCG restart the output this browser loaded goes back on its slot by itself, also after a page reload (#1657, #2245)', async ({ page }) => {
  await seedSettings(page, { channel: 2, layer: 30 });
  const bridge = await slotBridge(page);
  await publishedProduction(page);
  const panel = page.getByTestId('production-status-panel');
  const slot = panel.getByTestId('caspar-slot');
  await slot.getByTestId('caspar-put-on-air').click();
  await expect(slot).toContainText('Loading…');
  expect(bridge.actions).toHaveLength(1);
  // Emptied while everything kept answering (another browser's Unload, a client's CLEAR): left alone.
  // Check again reads the slot at once rather than at the next 10 s reading.
  bridge.showPage('2-30', null);
  const reads = bridge.stateCalls;
  await panel.getByTestId('playout-check-now').click();
  await expect.poll(() => bridge.stateCalls).toBeGreaterThan(reads);
  await expect(slot).toContainText('Empty');
  expect(bridge.actions).toHaveLength(1);
  // A restart: the server is put back on the slot, then goes away, and answers again with every
  // layer wiped (the Bridge stands in for it going quiet here).
  await slot.getByTestId('caspar-put-on-air').click();
  await expect(slot).toContainText('Loading…');
  expect(bridge.actions).toHaveLength(2);
  bridge.missing = true;
  await panel.getByTestId('playout-check-now').click();
  await expect(panel.getByTestId('caspar-bridge')).toHaveAttribute('data-tone', 'bad');
  bridge.showPage('2-30', null);
  bridge.missing = false;
  await panel.getByTestId('playout-check-now').click();
  // It is loaded again onto the same slot with no press, once.
  await expect.poll(() => bridge.actions.length).toBe(3);
  expect(bridge.actions[2]).toMatchObject(LOAD_2_30);
  await expect(slot).toContainText('Loading…');
  await expect(page.getByTestId('production-note').filter({ hasText: 'failed' })).toHaveCount(0);
  // THE PAGE RELOADED SINCE THE LOAD (#2245): this browser still knows it loaded the output, so the
  // next restart brings it back with no press too.
  await page.reload();
  await page.getByTestId('production-status').click();
  await expect(slot).toContainText('Loading…');
  bridge.missing = true;
  await panel.getByTestId('playout-check-now').click();
  await expect(panel.getByTestId('caspar-bridge')).toHaveAttribute('data-tone', 'bad');
  bridge.showPage('2-30', null);
  bridge.missing = false;
  await panel.getByTestId('playout-check-now').click();
  await expect.poll(() => bridge.actions.length).toBe(4);
  expect(bridge.actions[3]).toMatchObject(LOAD_2_30);
  await expect(slot).toContainText('Loading…');
  // Unloaded on purpose, a slot emptied by a restart stays empty, also after a page reload.
  await slot.getByTestId('caspar-take-off-air').click();
  await expect(slot).toContainText('Empty');
  await page.reload();
  await page.getByTestId('production-status').click();
  await expect(slot).toContainText('Empty');
  bridge.missing = true;
  await panel.getByTestId('playout-check-now').click();
  await expect(panel.getByTestId('caspar-bridge')).toHaveAttribute('data-tone', 'bad');
  bridge.missing = false;
  const after = bridge.stateCalls;
  await panel.getByTestId('playout-check-now').click();
  await expect.poll(() => bridge.stateCalls).toBeGreaterThan(after);
  await expect(slot).toContainText('Empty');
  expect(bridge.actions.map((a) => a.verb)).toEqual(['take', 'take', 'take', 'take', 'out']);
});

test('two tabs of one browser on the production: after a CasparCG restart one of them reloads the slot, once (#2245)', async ({ page }) => {
  await seedSettings(page, { channel: 2, layer: 30 });
  const bridge = await slotBridge(page.context());
  await publishedProduction(page);
  const slot = page.getByTestId('production-status-panel').getByTestId('caspar-slot');
  await slot.getByTestId('caspar-put-on-air').click();
  await expect(slot).toContainText('Loading…');
  const second = await page.context().newPage();
  await second.goto(page.url());
  await second.getByTestId('production-status').click();
  const tabs = [page, second].map((p) => p.getByTestId('production-status-panel'));
  await expect(tabs[1].getByTestId('caspar-slot')).toContainText('Loading…');
  bridge.missing = true;
  for (const panel of tabs) {
    await panel.getByTestId('playout-check-now').click();
    await expect(panel.getByTestId('caspar-bridge')).toHaveAttribute('data-tone', 'bad');
  }
  bridge.showPage('2-30', null);
  bridge.missing = false;
  for (const panel of tabs) await panel.getByTestId('playout-check-now').click();
  await expect.poll(() => bridge.actions.length).toBe(2);
  expect(bridge.actions[1]).toMatchObject(LOAD_2_30);
  // The tab that did not reload reads the slot at its next 10 s reading; Check again reads it now.
  for (const panel of tabs) {
    await panel.getByTestId('playout-check-now').click();
    await expect(panel.getByTestId('caspar-slot')).toContainText('Loading…');
  }
  expect(bridge.actions).toHaveLength(2);
  await second.close();
});

test('Load asks before replacing another production on the slot, and Cancel sends nothing', async ({ page }) => {
  await seedSettings(page, { channel: 2, layer: 30 });
  const bridge = await slotBridge(page);
  bridge.showPage('2-30', 'http://studio.example/output?production=someone-else&name=CasparCG%202-30');
  await publishedProduction(page);
  const panel = page.getByTestId('production-status-panel');
  const slot = panel.getByTestId('caspar-slot');
  await expect(slot).toContainText('Another production');
  await expect(slot).toHaveAttribute('data-tone', 'bad');
  await expect(page.getByTestId('production-status')).toContainText('Another production on 2-30');
  await slot.getByTestId('caspar-put-on-air').click();
  const ask = panel.getByTestId('caspar-replace');
  await expect(ask).toContainText('Replace the other production on CasparCG?');
  expect(bridge.actions).toEqual([]);
  await ask.getByTestId('caspar-replace-cancel').click();
  await expect(ask).toHaveCount(0);
  expect(bridge.actions).toEqual([]);
  await slot.getByTestId('caspar-put-on-air').click();
  await panel.getByTestId('caspar-replace-confirm').click();
  await expect(slot).toContainText('Loading…');
  expect(bridge.actions).toHaveLength(1);
  expect(bridge.actions[0]).toMatchObject(LOAD_2_30);
});

test('a failure to air is reported, and never as a success', async ({ page }) => {
  // CasparCG refuses the take: the note names the step and the reason, and the slot stays empty.
  await seedSettings(page);
  const refused = 'CasparCG refused the command: 404 PLAY FAILED. Check the channel and layer.';
  const bridge = await slotBridge(page, { refuse: (a) => (a.verb === 'take' ? refused : null) });
  await publishedProduction(page);
  const slot = page.getByTestId('production-status-panel').getByTestId('caspar-slot');
  await slot.getByTestId('caspar-put-on-air').click();
  await expect(page.getByTestId('production-note')).toContainText('Load on CasparCG failed: CasparCG could not open the NoaCG output page on 1-20 (404 PLAY FAILED).');
  expect(bridge.actions).toHaveLength(1);
  await expect(slot).toContainText('Empty');
  await expect(slot).not.toContainText(/Loaded|Loading/);
});

test('a CasparCG that does not answer is said on the Bridge row, and Load is not offered', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page, { serverDown: true });
  await publishedProduction(page);
  const panel = page.getByTestId('production-status-panel');
  await expect(panel.getByTestId('caspar-bridge')).toHaveAttribute('data-tone', 'bad');
  await expect(panel.getByTestId('caspar-bridge')).toContainText('CasparCG is not answering');
  await expect(panel.getByTestId('caspar-bridge')).toContainText('CasparCG did not answer');
  await expect(page.getByTestId('production-status')).toContainText('CasparCG not answering');
  await expect(panel.getByTestId('caspar-put-on-air')).toHaveCount(0);
  expect(bridge.actions).toEqual([]);
});

// ── The header's playout status and its panel (docs/work-specs/playout-workflow-simplification AC-2, AC-3) ──

/**
 * The Playout settings dialog, from the production header's Setup menu (the panel's own door went
 * with its Setup section). Wait for the Bridge to answer first, as the panel's Bridge row says it,
 * so the dialog opens on a settled connection rather than racing the first poll.
 */
async function openPlayoutDialog(page: Page): Promise<void> {
  await page.getByTestId('production-status').click();
  await expect(page.getByTestId('production-status-panel').getByTestId('caspar-bridge')).toHaveAttribute('data-tone', 'ok');
  await page.keyboard.press('Escape');
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-playout-settings').click();
}

/** A production seeded through the model and opened from its own URL - no editor on the way.
 *  Publishing is backend-gated, so its capabilities are faked in, as above. */
async function seededPublishedProduction(page: Page, published = true): Promise<void> {
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  await awaitDurableReady(page);
  const id = await page.evaluate(async (started) => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { createShowNamed, addGraphicToShow, setShowHostedSlug, setShowOutputSlug, setShowOutputSetup } = await __noacgImport('/src/model/shows.ts');
    const { doc, error } = createGraphic(variantsFor('lower-third')[0].create({}), { name: 'Guest Strap', packageId: null });
    if (error || !doc) throw new Error(error ?? 'seed failed');
    const show = createShowNamed('Evening News');
    setShowOutputSetup(show.id, { v: 1, destinations: [{ id: 'casparcg', profile: 'casparcg' }] });
    addGraphicToShow(show.id, doc.template, { graphicId: doc.id });
    if (started) {
      setShowHostedSlug(show.id, 'demo-slug');
      setShowOutputSlug(show.id, 'demo-output');
    }
    return show.id;
  }, published);
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${id}`);
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
}

test('the production header says whether CasparCG answers, and its panel holds the output links', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page);
  // Before the first publish, a CasparCG production whose Bridge and server answer can already air
  // its native cues, so the header says so in green, in words (AC-2, AC-6).
  await seededPublishedProduction(page, false);
  const status = page.getByTestId('production-status');
  await expect(status).toHaveAttribute('data-tone', 'ok');
  await expect(status).toContainText('CasparCG ready');
  // A paired Bridge is asked on this page too, so the operator reads the connection where they
  // work instead of opening Settings to find out (owner, 2026-09-23). It is the Bridge row of the
  // panel behind the playout status, and the output an OBS operator copies sits above it.
  await page.evaluate(async () => {
    const { loadShows, setShowHostedSlug, setShowOutputSlug } = await __noacgImport('/src/model/shows.ts');
    const id = loadShows()[0].id;
    setShowHostedSlug(id, 'demo-slug');
    setShowOutputSlug(id, 'demo-output');
  });
  await settleDurableWrites(page);
  await page.reload();
  await status.click();
  const panel = page.getByTestId('production-status-panel');
  await expect(panel.getByTestId('caspar-bridge')).toHaveAttribute('data-tone', 'ok');
  await expect(panel.getByTestId('caspar-bridge')).toContainText('Bridge connected');
  await expect(panel.getByTestId('playout-panel-browser').getByTestId('copy-output-url')).toBeEnabled();
  await expect(panel.getByTestId('output-url')).toContainText('/output?production=demo-output');
  // The Bridge answering alone is not Connected: that needs a renderer (D3).
  await expect(status).not.toContainText('Connected');
});

test('a paired Bridge that is not running turns the header status red, with the reason', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page, { missing: true });
  await seededPublishedProduction(page);
  const status = page.getByTestId('production-status');
  await expect(status).toHaveAttribute('data-tone', 'bad');
  await expect(status).toContainText('Bridge not running');
});

test("the production's Playout dialog puts its output on air with one press, and says where it went", async ({ page }) => {
  await seedSettings(page, { channel: 2, layer: 30 });
  const bridge = await fakeBridge(page, { features: WITH_SERVERS });
  await seededPublishedProduction(page);
  await openPlayoutDialog(page);
  await expect(page.getByTestId('playout-settings')).toBeVisible();
  // Opening the dialog, and the status poll behind the header, send nothing to a layer (AC-5).
  await expect(page.getByTestId('playout-put-on-air')).toBeEnabled();
  expect(bridge.actions).toEqual([]);
  await page.getByTestId('playout-put-on-air').click();
  await expect(verdict(page)).toHaveText('✓ On 2-30 of 127.0.0.1');
  await expect(verdict(page)).toHaveAttribute('data-verb', 'air');
  expect(bridge.actions).toHaveLength(1);
  expect(bridge.actions[0]).toMatchObject({
    verb: 'take',
    item: { kind: 'url', name: expect.stringMatching(/^https?:\/\/[^"]+\/output\?production=demo-output&destination=casparcg&name=CasparCG%202-30$/) },
    slot: { adapter: 'casparcg', channel: 2, layer: 30 },
  });
});

test('a production that is not started cannot be put on air from its Playout dialog, and says why', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page);
  await seededPublishedProduction(page, false);
  await openPlayoutDialog(page);
  await expect(page.getByTestId('playout-put-on-air')).toBeDisabled();
  // It says why, naming the control that exists: there is no "Start production" any more
  // (playout-workflow-simplification AC-10 fixes those stale texts; Publish is the header's action).
  const why = page.getByTestId('playout-air-unstarted');
  await expect(why).toBeVisible();
  await expect(why).not.toContainText('Start production');
  expect(bridge.actions).toEqual([]);
});

test('vMix pairing and Settings report the connection and keep the selected overlay', async ({ page }) => {
  const vmix = fakeVmix();
  await fakeBridge(page, { pairCode: CODE, vmix });
  await pair(page);
  await expect(page.getByTestId('bridge-vmix-connected')).toContainText('vMix 29.0.0.49');
  await page.getByTestId('bridge-pair-open').click();
  vmix.state.setup = { hop: 'target', code: 'unreachable', setup: 'not-running', detail: 'vMix is not running on this computer. Start vMix.' };
  await reopenPlayoutSettings(page);
  const section = page.getByTestId('settings-vmix');
  await expect(section).toContainText('vMix is not running on this computer.');
  const retry = section.getByRole('button', { name: 'Try again' });
  let health: 'online' | 'offline' | 'invalid' | 'older' = 'offline';
  await page.route(BRIDGE + '/health', route => {
    if (health === 'offline') return route.abort('failed');
    if (health === 'older' || health === 'invalid') return route.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*' },
      json: { ok: health === 'older', agent: 'noacg-bridge', v: 2, version: '0.10.2', adapters: ['casparcg'] },
    });
    return route.fallback();
  });
  await retry.click();
  await expect(section.getByTestId('settings-vmix-connection')).toContainText(/NoaCG Bridge/);
  await expect(retry).toBeEnabled();
  health = 'invalid';
  await retry.click();
  await expect(section.getByTestId('settings-vmix-connection')).toContainText('did not return a valid playout capability response');
  await expect(retry).toBeEnabled();
  health = 'online';
  vmix.state.setup = { hop: 'target', code: 'unreachable', setup: 'not-vmix', detail: "Something on port 8099 is not vMix's TCP API." };
  await retry.click();
  await expect(section).toContainText("Something on port 8099 is not vMix's TCP API.");
  health = 'older';
  await retry.click();
  await expect(section).toHaveCount(0);
  health = 'online';
  await page.reload();
  await reopenPlayoutSettings(page);
  await expect(section).toContainText("Something on port 8099 is not vMix's TCP API.");
  delete vmix.state.setup;
  await retry.click();
  await expect(section).toContainText('vMix 29.0.0.49, Trial, 8 overlay channels, on this computer');
  expect(vmix.routes.filter(path => path === '/connect')).toHaveLength(2);
  const overlay = section.getByRole('combobox', { name: 'NoaCG output' });
  await expect(overlay.locator('option')).toHaveText(['1', '2', '3', '4', '5', '6', '7', '8']);
  await expect(overlay).toHaveValue('8');
  await overlay.selectOption('3');
  await page.screenshot({ path: test.info().outputPath('vmix-settings.png') });
  await page.reload();
  await reopenPlayoutSettings(page);
  await expect(overlay).toHaveValue('3');
  expect(vmix.actions).toEqual([]);
});

test('vMix Load, Unload, and Replace use the selected overlay and leave CasparCG cues disabled', async ({ page }) => {
  const vmix = fakeVmix();
  const bridge = await fakeBridge(page, { vmix });
  await seedOnce(page, { vmix: { overlay: 3 } });
  await seededPublishedProduction(page);
  await page.evaluate(async () => {
    const { addPlayoutItem, loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    addPlayoutItem(show.id, { adapter: 'casparcg', kind: 'media', name: 'Intro.mov', layer: 10 });
    await new Promise(resolve => setTimeout(resolve));
  });
  await settleDurableWrites(page);
  await page.reload();
  await page.getByTestId('production-status').click();
  const panel = page.getByTestId('production-status-panel');
  const toggle = panel.getByTestId('vmix-switch');
  const caspar = panel.getByTestId('caspar-switch');
  await expect(caspar).toBeChecked();
  await toggle.click();
  await expect(caspar).not.toBeChecked();
  await expect(page.getByTestId('cue-caspar-off')).toHaveAttribute('title', 'This cue plays on CasparCG. This production uses vMix.');
  const row = panel.getByTestId('vmix-output');
  await expect(row).toContainText('Output on Overlay 3');
  // Another tab can save a new choice after this row renders and before the click.
  await row.getByTestId('vmix-load').evaluate(async button => {
    const key = 'spx-gfx-caspar';
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...saved, vmix: { overlay: 4 } }));
    (button as HTMLButtonElement).click();
    await new Promise(resolve => setTimeout(resolve));
  });
  await expect(page.getByTestId('production-note')).toContainText('The vMix overlay changed.');
  await expect(row).toContainText('Output on Overlay 4');
  expect(vmix.actions).toEqual([]);
  await panel.getByTestId('panel-playout-settings').click();
  const settings = page.getByTestId('playout-settings');
  await settings.getByTestId('vmix-overlay').selectOption('3');
  await settings.getByTestId('playout-settings-close').click();
  await page.getByTestId('production-status').click();
  await expect(row).toContainText('Output on Overlay 3');
  const postLoadReading = Promise.withResolvers<void>();
  const releaseReading = Promise.withResolvers<void>();
  await page.route(BRIDGE + '/state', async route => {
    if (vmix.actions.length === 1 && route.request().postDataJSON()?.target?.adapter === 'vmix') {
      postLoadReading.resolve();
      await releaseReading.promise;
    }
    await route.fallback();
  });
  try {
    await row.getByRole('button', { name: 'Load' }).click();
    await postLoadReading.promise;
    await expect(panel.getByTestId('vmix-load')).toHaveCount(0);
    expect(vmix.actions).toHaveLength(1);
  } finally {
    releaseReading.resolve();
  }
  await expect(row).toContainText('Source unverified');
  const load = {
    target: { adapter: 'vmix' },
    action: {
      verb: 'take', slot: { adapter: 'vmix', overlay: 3 }, expectedOverlayInput: null,
      item: { kind: 'url', name: expect.stringMatching(/\/output\?production=demo-output&name=vMix%20Overlay%203$/), label: 'Evening News' },
    },
  };
  expect(vmix.actions).toEqual([load]);
  await page.screenshot({ path: test.info().outputPath('vmix-output.png') });
  // A settings change is a destination choice for the next Load, not a live mixer operation.
  await panel.getByTestId('panel-playout-settings').click();
  await settings.getByTestId('vmix-overlay').selectOption('2');
  await settings.getByTestId('playout-settings-close').click();
  await page.getByTestId('production-status').click();
  await expect(row).toContainText('Output on Overlay 3');
  const originalKey = vmix.held[3]?.input.key;
  expect(originalKey).toBeTruthy();
  await row.getByRole('button', { name: 'Unload' }).click();
  await expect(row).toContainText('Off');
  await expect(row).toContainText('Output on Overlay 2');
  expect(vmix.actions[1]).toEqual({
    target: { adapter: 'vmix' },
    action: { verb: 'out', slot: load.action.slot, item: vmix.actions[0].action?.item, expectedOverlayInput: originalKey },
  });

  const nextLoad = row.getByRole('button', { name: 'Load' });
  await expect(nextLoad).toBeDisabled();
  await expect(panel.getByTestId('vmix-bridge')).toContainText('Bridge cannot verify the current vMix Browser page.');
  expect(vmix.actions).toHaveLength(2);

  // The operator removes the unused Browser in vMix before the next Load.
  expect(vmix.removeInput(vmix.actions[0].action!.item.name)).toBe(true);
  vmix.held[2] = { input: { key: '1a111111-aaaa-41aa-8aaa-aaaaaaaaaaaa', type: 'Image', number: 1, title: 'Sponsor bug' } };
  await expect(nextLoad).toBeEnabled();
  await nextLoad.click();
  const confirm = panel.getByTestId('vmix-replace');
  await expect(confirm).toContainText('Replace “Sponsor bug” on Overlay 2?');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  expect(vmix.actions).toHaveLength(2);
  await row.getByRole('button', { name: 'Load' }).click();
  vmix.state.refuseAction = { hop: 'target', code: 'unreachable', setup: 'not-running', detail: 'Start vMix before loading the output.' };
  await confirm.getByRole('button', { name: 'Replace' }).click();
  await expect(page.getByTestId('production-note')).toContainText('Start vMix before loading the output.');
  expect(vmix.actions[2].action?.expectedOverlayInput).toBe(vmix.held[2]?.input.key);
  delete vmix.state.refuseAction;

  await row.getByRole('button', { name: 'Load' }).click();
  await expect(confirm).toBeVisible();
  vmix.state.actionReply = { ok: true, v: 2 };
  // Let Replace's fresh preflight read pass, then lose both the action reply and the next poll.
  await page.route(BRIDGE + '/act', async route => {
    vmix.state.stateReply = null;
    await route.fallback();
  }, { times: 1 });
  await confirm.getByRole('button', { name: 'Replace' }).click();
  await expect(page.getByTestId('production-note')).toContainText('The vMix action result is unknown.');
  await expect(panel.getByTestId('vmix-bridge')).toContainText('did not return a valid vMix reading');
  await expect(row).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  expect(vmix.actions).toHaveLength(4);

  delete vmix.state.stateReply;
  delete vmix.state.actionReply;
  await expect(row).toContainText('Source unverified');
  await expect(page.getByTestId('production-note')).toContainText('The vMix action result is unknown.');
  expect(vmix.actions).toHaveLength(4);
  await row.getByRole('button', { name: 'Unload' }).click();
  await expect(row).toContainText('Off');
  await expect(page.getByTestId('production-note')).toHaveCount(0);
  expect(vmix.actions).toHaveLength(5);

  await page.getByText('Intro.mov', { exact: true }).click();
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await expect(page.getByTestId('verb-take')).toHaveAttribute('title', /This production uses vMix/);
  await expect(page.getByTestId('verb-clear-slot')).toBeDisabled();
  await page.getByTestId('production-status').click();
  await caspar.click();
  await expect(toggle).not.toBeChecked();
  await expect(caspar).toBeChecked();
  expect(bridge.actions).toEqual([]);
});

test('vMix polls and manual actions keep the pairing that supplied the displayed row', async ({ page }) => {
  const first = fakeVmix();
  const second = fakeVmix();
  const secondToken = 'changed-pairing-fixture';
  const otherInput = { key: '1a111111-aaaa-41aa-8aaa-aaaaaaaaaaaa', type: 'Image', number: 1, title: 'Bridge B plate' };
  second.held[3] = { input: otherInput };
  await fakeBridge(page, { vmix: first });
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let holdFirst = false;
  await page.route(BRIDGE + '/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const body = request.postDataJSON() as FakeVmixRequest | null;
    const token = request.headers().authorization;
    if (body?.target?.adapter === 'vmix' && token === 'Bearer ' + (path === '/act' ? VMIX_OUTPUT_TOKEN_PREFIX : '') + secondToken) {
      await route.fulfill({
        headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type' },
        json: second.reply(path, body),
      });
      return;
    }
    if (holdFirst && path === '/state' && body?.target?.adapter === 'vmix' && token === 'Bearer ' + TOKEN) {
      entered.resolve();
      await release.promise;
    }
    await route.fallback();
  });
  await seedOnce(page, { vmix: { overlay: 3 } });
  await seededPublishedProduction(page);
  await page.getByTestId('production-status').click();
  await page.getByTestId('vmix-switch').click();
  const row = page.getByTestId('vmix-output');
  const load = row.getByTestId('vmix-load');
  const unload = row.getByTestId('vmix-unload');
  const note = page.getByTestId('production-note');
  const savePairingAndRender = (token: string) => page.evaluate(async token => {
    const key = 'spx-gfx-caspar';
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...saved, agentToken: token }));
    window.dispatchEvent(new Event('spx-data-changed'));
    await new Promise(resolve => setTimeout(resolve));
  }, token);
  const staleClick = (button: Locator) => button.evaluate(async (element, { token, bridge }) => {
    const key = 'spx-gfx-caspar';
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...saved, agentToken: token }));
    // This turn owns the stale click. A poll started by a later render is independent.
    const calls: string[] = [];
    const fetch = window.fetch;
    window.fetch = (...args) => {
      const url = String(args[0]);
      if (url.startsWith(bridge + '/')) calls.push(new URL(url).pathname);
      return fetch.apply(window, args);
    };
    try {
      (element as HTMLButtonElement).click();
    } finally {
      window.fetch = fetch;
    }
    await new Promise(resolve => setTimeout(resolve));
    return calls;
  }, { token: secondToken, bridge: BRIDGE });

  await expect(load).toBeEnabled();
  expect(await staleClick(load)).toEqual([]);
  await expect(note).toContainText('Check the current row and press Load again.');
  expect(first.actions).toHaveLength(0);
  await savePairingAndRender(TOKEN);
  await expect(row).toContainText('Off');
  await load.click();
  await expect(row).toContainText('Source unverified');
  expect(first.actions).toHaveLength(1);

  expect(await staleClick(unload)).toEqual([]);
  await expect(note).toContainText('Check the current row and press Unload again.');
  expect(first.actions).toHaveLength(1);
  await savePairingAndRender(TOKEN);
  await unload.click();
  await expect(row).toContainText('Off');
  expect(first.actions).toHaveLength(2);

  // Keep a real A observation pending while the same panel observes B.
  holdFirst = true;
  await entered.promise;
  try {
    await savePairingAndRender(secondToken);
    await expect(row).toContainText('Bridge B plate');
    const returned = page.waitForResponse(response => response.url() === BRIDGE + '/state' &&
      response.request().headers().authorization === 'Bearer ' + TOKEN);
    release.resolve();
    const late = await returned;
    expect(await late.finished()).toBeNull();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve)));
    await expect(row).toContainText('Bridge B plate');
    expect(second.actions).toHaveLength(0);
  } finally {
    release.resolve();
  }
});

test('a vMix Load still waiting for state is abandoned when its production closes', async ({ page }) => {
  await page.clock.install();
  const vmix = fakeVmix();
  await fakeBridge(page, { vmix });
  await seedOnce(page, {});
  await seededPublishedProduction(page);
  await page.getByTestId('production-status').click();
  await page.getByTestId('vmix-switch').click();
  const load = page.getByTestId('vmix-load');
  await expect(load).toBeEnabled();
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(`${BRIDGE}/state`, async route => {
    if (route.request().postDataJSON()?.target?.adapter === 'vmix') {
      entered.resolve();
      await release.promise;
    }
    await route.fallback();
  });
  try {
    await load.click();
    await entered.promise;
    // Keep the old page's deferred session disposal from running during this race.
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    await page.evaluate(() => { window.location.hash = '#/home'; });
    await expect(page.getByTestId('home-page')).toBeVisible();
    const state = page.waitForResponse(response => response.url() === `${BRIDGE}/state` && response.request().postDataJSON()?.target?.adapter === 'vmix');
    const unexpected = page.waitForRequest(request => request.url() === `${BRIDGE}/act`, { timeout: 1000 })
      .then(() => true, error => { if (error.name !== 'TimeoutError') throw error; return false; });
    release.resolve();
    await state;
    expect(await unexpected).toBe(false);
    expect(vmix.actions).toEqual([]);
  } finally {
    release.resolve();
  }
});

test('an older Bridge hides vMix Settings and offers Update from the production switch', async ({ page }) => {
  await seedOnce(page, {});
  await fakeBridge(page);
  await openPlayoutSettings(page);
  await expect(page.getByTestId('settings-vmix')).toHaveCount(0);
  await seededPublishedProduction(page);
  await page.getByTestId('production-status').click();
  const panel = page.getByTestId('production-status-panel');
  await panel.getByTestId('vmix-switch').click();
  await expect(panel.getByTestId('vmix-bridge-download')).toHaveText('Update');
  await expect(panel.getByTestId('vmix-output')).toHaveCount(0);
});

// ── The server's shared media folder (docs/AUDIO_TIMELINE_LOUDNESS_PLAN.md §3.2) ──────────────

test('a server\'s media folder is linked, checked and forgotten in Playout settings, in the Bridge\'s words', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page, { features: ['servers', 'media-folder'], servers: [{ host: '127.0.0.1', port: 5250 }] });
  await openPlayoutSettings(page);
  const section = page.getByTestId('settings-playout');
  const stateLine = section.getByTestId('caspar-media-folder-state');
  await expect(stateLine).toHaveAttribute('data-state', 'not-linked');
  const field = section.getByTestId('caspar-media-folder');
  const link = section.getByTestId('caspar-media-folder-link');
  await expect(link).toBeDisabled();

  // A share this computer cannot reach says so, and is still kept for when it comes back.
  await field.fill('\\\\PLAYOUT-offline\\media');
  await link.click();
  await expect(stateLine).toHaveAttribute('data-state', 'offline');
  await expect(stateLine).toContainText('cannot be reached');

  await field.fill('\\\\PLAYOUT\\media');
  await field.press('Enter');
  await expect(stateLine).toHaveAttribute('data-state', 'linked');
  await expect(stateLine).toContainText('holds the server\'s files');
  expect(bridge.mediaFolders).toEqual({ '127.0.0.1': '\\\\PLAYOUT\\media' });

  // Kept by the Bridge, so the panel opened again reads it back.
  await page.reload();
  await reopenPlayoutSettings(page);
  await expect(section.getByTestId('caspar-media-folder')).toHaveValue('\\\\PLAYOUT\\media');
  await expect(stateLine).toHaveAttribute('data-state', 'linked');

  await section.getByTestId('caspar-media-folder-forget').click();
  await expect(stateLine).toHaveAttribute('data-state', 'not-linked');
  expect(bridge.mediaFolders).toEqual({});
});

test('a Bridge from before media folders says it cannot read the server\'s files, and nothing else changes', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page, { features: ['servers'] });
  await openPlayoutSettings(page);
  const stateLine = page.getByTestId('caspar-media-folder-state');
  await expect(stateLine).toHaveAttribute('data-state', 'unavailable');
  await expect(stateLine).toContainText('Download the current NoaCG Bridge');
  expect(bridge.routes, 'an older Bridge is never sent a route it does not know').not.toContain('/media-folder');
});

// ── OBS on this computer (docs/work-specs/bridge-obs-adapter, #761 step 3) ──────────────────────

test('AC-2: pairing connects to OBS on this computer by itself, and Settings names OBS and its program scene', async ({ page }) => {
  const obs = fakeObs({ program: 'Game' });
  await fakeBridge(page, { pairCode: CODE, obs });
  await pair(page);
  await expect(page.getByTestId('bridge-obs-connected')).toContainText('OBS 32.2.1');
  await expect(page.getByTestId('bridge-obs-problem')).toHaveCount(0);
  // Connecting is a status read and nothing else: no take, no out.
  expect(obs.routes).toEqual(['/status']);
  expect(obs.actions).toEqual([]);
  expect(await storedObs(page)).toEqual({ scene: 'Game' });
  await expect(page.getByTestId('bridge-pair-open')).toHaveClass(/primary/);

  await page.getByTestId('bridge-pair-open').click();
  await reopenPlayoutSettings(page);
  const section = page.getByTestId('settings-obs');
  await expect(section.getByTestId('settings-obs-connection')).toHaveText('OBS 32.2.1 on this computer');
  await expect(section.getByTestId('settings-obs-scene')).toHaveValue('Game');
  // The scene the output goes to and the source's name are kept app-wide; a blank name is the default.
  await section.getByTestId('settings-obs-scene').selectOption('Break');
  await section.getByTestId('settings-obs-source').fill('Overlay');
  expect(await storedObs(page)).toEqual({ scene: 'Break', source: 'Overlay' });
  await section.getByTestId('settings-obs-source').fill('');
  expect(await storedObs(page)).toEqual({ scene: 'Break' });
  expect(obs.actions).toEqual([]);
});

test('AC-2: with its server off, pairing says the one sentence and connects on Try again once it is ticked', async ({ page }) => {
  const obs = fakeObs({ setup: 'server-off' });
  await fakeBridge(page, { pairCode: CODE, obs, downHosts: ['127.0.0.1'] });
  await pair(page);
  const problem = page.getByTestId('bridge-obs-problem');
  await expect(problem).toHaveAttribute('data-setup', 'server-off');
  await expect(problem).toContainText(OBS_SENTENCES['server-off']);
  await expect(page.getByTestId('bridge-obs-connected')).toHaveCount(0);
  expect(await storedObs(page)).toBeUndefined();

  obs.setup = undefined;
  await page.getByTestId('bridge-obs-retry').click();
  await expect(page.getByTestId('bridge-obs-connected')).toContainText('OBS 32.2.1');
  expect(obs.routes).toEqual(['/status', '/connect']);
  expect(await storedObs(page)).toEqual({ scene: 'Scene' });
  expect(obs.actions).toEqual([]);
});

test('a Bridge without the OBS adapter offers nothing about OBS, and drops an OBS set up for an earlier pairing', async ({ page }) => {
  await seedSettings(page, { obs: { scene: 'Game' } });
  await fakeBridge(page, { pairCode: CODE });
  await pair(page);
  await expect(page.getByTestId('bridge-connected')).toBeVisible();
  await expect(page.getByTestId('bridge-obs-connected')).toHaveCount(0);
  await expect(page.getByTestId('bridge-obs-problem')).toHaveCount(0);
  await expect.poll(() => storedObs(page)).toBeUndefined();
  // (The seed is written again on every load, so Settings below opens with an OBS set up.)
  await page.getByTestId('bridge-pair-open').click();
  await reopenPlayoutSettings(page);
  await expect(page.getByTestId('settings-vmix')).toHaveCount(0);
  await expect(page.getByTestId('settings-obs')).toHaveCount(0);
});

test('Settings: after OBS disconnected the Bridge, Connect reconnects it', async ({ page }) => {
  // A blank source name is no name: the default stands.
  await seedSettings(page, { obs: { scene: 'Scene', source: '  ' } });
  const obs = fakeObs({ setup: 'kicked' });
  await fakeBridge(page, { obs });
  await openPlayoutSettings(page);
  const section = page.getByTestId('settings-obs');
  await expect(section.getByTestId('settings-obs-connection')).toHaveText(OBS_SENTENCES.kicked);
  await section.getByTestId('settings-obs-connect').click();
  await expect(section.getByTestId('settings-obs-connection')).toHaveText('OBS 32.2.1 on this computer');
  // Opening Settings only reads; the press is the one /connect, which clears the latch.
  expect(obs.routes.filter(r => r !== '/status')).toEqual(['/connect']);
  expect(obs.routes.at(-1)).toBe('/connect');
  expect(obs.actions).toEqual([]);
  const read = await page.evaluate(async () => (await __noacgImport('/src/control/playoutLink.ts')).loadPlayoutSettings().obs);
  expect(read).toEqual({ scene: 'Scene' });
});

test('Put on air makes the production a browser source in the OBS scene, and Take off hides it', async ({ page }) => {
  await seedSettings(page, { obs: { scene: 'Game' } });
  const obs = fakeObs();
  await fakeBridge(page, { obs });
  await publishedProduction(page);
  const row = page.getByTestId('production-status-panel').getByTestId('obs-output');
  await expect(row).toContainText('OBS · Game');
  await expect(row.getByTestId('obs-output-state')).toHaveText('Off');
  expect(obs.actions).toEqual([]);

  await row.getByTestId('obs-put-on-air').click();
  await expect.poll(() => obs.actions.length).toBe(1);
  expect(obs.actions[0]).toMatchObject({
    verb: 'take',
    slot: { adapter: 'obs', scene: 'Game', source: 'NoaCG demo-output' },
    item: { kind: 'url', name: expect.stringMatching(/\/output\?production=demo-output$/) },
  });
  // Shown, but its scene is not the one on program: not on air.
  await expect(row.getByTestId('obs-output-state')).toHaveText('Scene not on program');
  obs.program = 'Game';
  await expect(row.getByTestId('obs-output-state')).toHaveText('On air');
  await expect(row).toHaveAttribute('data-tone', 'ok');

  // Another page in that source is never this production on air.
  obs.sources[0].page = 'https://example.com/other';
  await expect(row.getByTestId('obs-output-state')).toHaveText('Another page');
  obs.sources[0].page = (obs.actions[0].item as { name: string }).name;
  await expect(row.getByTestId('obs-output-state')).toHaveText('On air');

  await row.getByTestId('obs-take-off').click();
  await expect.poll(() => obs.actions.length).toBe(2);
  expect(obs.actions[1]).toEqual({ verb: 'out', slot: { adapter: 'obs', scene: 'Game', source: 'NoaCG demo-output' } });
  await expect(row.getByTestId('obs-output-state')).toHaveText('Off');
});

test('the OBS row is absent until OBS is set up', async ({ page }) => {
  await fakeBridge(page, { obs: fakeObs() });
  await seedSettings(page);
  await publishedProduction(page);
  await expect(page.getByTestId('production-status-panel').getByTestId('caspar-switch')).toBeVisible();
  await expect(page.getByTestId('obs-output')).toHaveCount(0);
  await expect(page.getByTestId('obs-output-switch')).toHaveCount(0);
});

test('OBS via Bridge is quiet without a Bridge, and its switch hides the row, keeps the scene and sends nothing', async ({ page }) => {
  await seedOnce(page, { obs: { scene: 'Game' } });
  const obs = fakeObs({ program: 'Game' });
  const bridge = await fakeBridge(page, { obs, missing: true });
  await publishedProduction(page);
  const panel = page.getByTestId('production-status-panel');
  const row = panel.getByTestId('obs-output');
  const state = row.getByTestId('obs-output-state');
  await expect(state).toHaveText('Bridge not running');
  await expect(row).toHaveAttribute('data-tone', 'idle');
  await expect(row.getByTestId('obs-output-problem')).toHaveCount(0);

  // A Bridge that runs and refuses this site looks the same to `/state`; `/health` tells them apart.
  bridge.missing = false;
  await page.route(`${BRIDGE}/state`, route => route.abort('failed'));
  await expect(state).toHaveText('Not answering');
  await expect(row).toHaveAttribute('data-tone', 'bad');
  await page.unroute(`${BRIDGE}/state`);
  await expect(state).toHaveText('Off');

  // The switch waits for a press's answer, which is said in the row it would remove.
  const toggle = panel.getByTestId('obs-output-switch');
  const answer = Promise.withResolvers<void>();
  await page.route(`${BRIDGE}/act`, async route => {
    await answer.promise;
    await route.fallback();
  });
  await row.getByTestId('obs-put-on-air').click();
  await expect(toggle).toBeDisabled();
  answer.resolve();
  await expect(state).toHaveText('On air');
  await expect(toggle).toBeEnabled();

  // On air when the Bridge stops: a fault, also after the panel was closed.
  bridge.missing = true;
  await expect(state).toHaveText('Not answering');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await page.getByTestId('production-status').click();
  await expect(state).toHaveText('Not answering');
  await expect(row).toHaveAttribute('data-tone', 'bad');
  bridge.missing = false;
  await expect(state).toHaveText('On air');

  // Off: no row and no readings, OBS untouched, the scene kept, and it stays off after a reload.
  const sent = obs.actions.length;
  await toggle.click();
  await expect(row).toHaveCount(0);
  const reading = await page.waitForRequest(request => request.url() === `${BRIDGE}/state` && request.postDataJSON()?.target?.adapter === 'obs', { timeout: 4000 })
    .then(() => true, error => { if (error.name !== 'TimeoutError') throw error; return false; });
  expect(reading, 'a row that is off reads nothing').toBe(false);
  await expect(toggle).not.toBeChecked();
  expect(await storedObs(page)).toEqual({ scene: 'Game' });
  await page.reload();
  await page.getByTestId('production-status').click();
  await expect(toggle).not.toBeChecked();
  await expect(row).toHaveCount(0);
  expect(obs.actions).toHaveLength(sent);
  expect(obs.sources[0].shown).toBe(true);
  await toggle.click();
  await expect(state).toHaveText('On air');
  expect(obs.actions).toHaveLength(sent);
});

test('a Put on air OBS refuses says why, and changes nothing', async ({ page }) => {
  await seedSettings(page, { obs: { scene: 'Game', source: 'Break' } });
  const obs = fakeObs();
  await fakeBridge(page, { obs });
  await publishedProduction(page);
  const row = page.getByTestId('production-status-panel').getByTestId('obs-output');
  await row.getByTestId('obs-put-on-air').click();
  await expect(row.getByTestId('obs-output-problem')).toHaveText('"Break" is the name of a scene in OBS, not of a source.');
  await expect(row).toHaveAttribute('data-tone', 'bad');
  await expect(row.getByTestId('obs-output-state')).toHaveText('Off');
  expect(obs.sources).toEqual([]);
});

test('a Put on air with no clear answer says to look at OBS, is not sent again, and the next reading tells', async ({ page }) => {
  await seedSettings(page, { obs: { scene: 'Scene' } });
  const obs = fakeObs();
  obs.garbleAct = true;
  await fakeBridge(page, { obs });
  await publishedProduction(page);
  const row = page.getByTestId('production-status-panel').getByTestId('obs-output');
  await row.getByTestId('obs-put-on-air').click();
  await expect(row.getByTestId('obs-output-state')).toHaveText('On air');
  await expect(row.getByTestId('obs-output-problem')).toHaveCount(0);
  await expect(row).toHaveAttribute('data-tone', 'ok');
  expect(obs.actions).toHaveLength(1);
});

test('Settings: a saved OBS scene that OBS no longer has is kept and said, until another is chosen', async ({ page }) => {
  await seedSettings(page, { obs: { scene: 'Old', source: 'Overlay' }, obsOutputOff: true });
  const obs = fakeObs();
  await fakeBridge(page, { obs });
  await openPlayoutSettings(page);
  const section = page.getByTestId('settings-obs');
  await expect(section.getByTestId('settings-obs-connection')).toHaveText('OBS 32.2.1 on this computer');
  await expect(section.getByTestId('settings-obs-missing')).toHaveText('OBS has no scene “Old”. Choose one.');
  await expect(section.getByTestId('settings-obs-scene')).toHaveValue('Old');
  expect(await storedObs(page)).toEqual({ scene: 'Old', source: 'Overlay' });
  await section.getByTestId('settings-obs-scene').selectOption('Game');
  await expect(section.getByTestId('settings-obs-missing')).toHaveCount(0);
  expect(await storedObs(page)).toEqual({ scene: 'Game', source: 'Overlay' });
  // Another scene does not switch the output's row on again.
  expect(await page.evaluate(async () => (await __noacgImport('/src/control/playoutLink.ts')).loadPlayoutSettings().obsOutputOff)).toBe(true);
});

test('pairing keeps a saved OBS scene this OBS does not have, and says so', async ({ page }) => {
  await seedSettings(page, { obs: { scene: 'Old' } });
  const obs = fakeObs();
  await fakeBridge(page, { pairCode: CODE, obs });
  await pair(page);
  await expect(page.getByTestId('bridge-obs-connected')).toContainText('OBS 32.2.1');
  await expect(page.getByTestId('bridge-obs-missing')).toHaveText('. OBS has no scene “Old”. Choose one in Playout settings.');
  expect(await storedObs(page)).toEqual({ scene: 'Old' });
  expect(obs.actions).toEqual([]);
});
