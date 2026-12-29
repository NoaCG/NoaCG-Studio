// covers: src/{model/shows,control/hostedControl}.ts
// covers: src/components/home/{ProductionPage,CueRundown,PlayoutMonitors,ServerCueEditor,RailResizer}.tsx
// covers: src/components/home/CueEditor.tsx
// covers: src/components/{editorFoundation/EditorFoundation,save/{SaveControls,SaveDialogs}}.tsx
// covers: src/control/takeBlockers.ts, src/control/serverVerbs.ts, src/control/obsCues.ts, src/control/obsTally.ts
// covers: src/control/bridgeWatch.ts, src/components/home/WantedFileEditor.tsx
// focus
//
// NOACG BRIDGE (docs/BRIDGE.md). The browser half is one file, and the two surfaces it grows are
// already mapped elsewhere for their own reasons - SettingsDialog to analytics/auth, ProductionPage
// into the productions set - so those rules are UNION'd with this one rather than replaced. Without
// this line a change to the link contract would run specs that pin the panels' other contents and
// never the four diagnosis states, which are the whole point of the feature. The channel table and
// the per-cue slot helpers live in playoutLink.ts too, and the rundown is what reads them.
// serverPlayout.ts (with its store and playoutSlots.ts) is what every server verb and every row
// address goes through, and the baselines draw both.
// covers: src/control/{playoutLink,playoutProtocol,serverPlayout,serverPlayoutStore,playoutSlots}.ts
//
// ProductionLinks.tsx is where BridgeAirRow itself lives since the 2026-08-28 split, so it is named
// here rather than left to the `src/components/{home,save}/**` covers line: that rule's set does
// not include this spec, and the ONE button is the whole browser half of the feature.
// covers: src/components/home/{ProductionPage,CueRundown,PlayoutMonitors,ServerCueEditor,RailResizer,ProductionLinks}.tsx
//
// Cues over the playout server's library (docs/BRIDGE.md §5): the picker, the cue editor and
// the published payload's playout cues on the hosted page.
// covers: src/components/home/PlayoutItemPicker.tsx
//
// A clip's settings (docs/CLIP_PLAYBACK_PLAN.md phase 3): At the end, fades, level and trim, each as
// it goes out with the Take, the loop rule of the record, audio on its own layer, and a cue a Bridge
// or server cannot honour kept off air with the reason.
// covers: src/control/cuePlayback.ts
// covers: src/control/liveCue.ts, src/control/cueItems.ts, src/control/storePart.ts, src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/components/home/ProductionShell.tsx
// covers: src/control/airState.ts, src/control/sessionWire.ts
// covers: src/control/graphicVerbs.ts, src/control/verbDispatch.ts, src/control/verbView.ts, src/control/serverTaking.ts
// covers: src/control/cueDraft.ts
// covers: src/components/PlayoutSettingsPanel.tsx, src/control/playoutStatus.ts
//
// The timeline and Normalize (docs/AUDIO_TIMELINE_LOUDNESS_PLAN.md §3.5-3.6): the waveform the Bridge
// reads, its handles, and the level a measurement sets.
// covers: src/components/home/ClipTimeline.tsx, src/control/audioJobs.ts, src/control/trimEffects.ts
// covers: src/components/home/{NormalizeRow,NormalizeAllDialog,ProductionSetupMenu}.tsx, src/control/loudness.ts

import { test, expect, type Page, type Request, type Route } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent, openWorkingGraphicInEditor } from './_create';
import { settleDurableWrites } from './_durable';
import { evaluateInPage } from './_evaluate';
import { parkFocusOffControls } from './_keys';
import { fakeBridge as slotBridge, fakeVmix } from './_fakeBridge';
import { takeSettled } from './_takeSettled';

// Cues over the PLAYOUT SERVER'S OWN LIBRARY (docs/BRIDGE.md §5): a template or a clip that
// already lives on the CasparCG box, listed through NoaCG Bridge, added to the rundown beside
// the production's own graphics, and taken as one command. The Bridge and the server are FAKED
// at the network layer, as in bridge-connect.spec.ts; what is under test is the studio half -
// the picker, the cue and its editor, the exact action each verb puts on the wire, and the
// honest states when the server cannot list or the Bridge is not there.

const BRIDGE = 'http://127.0.0.1:8899';
const TOKEN = 'e2e-token';
/** A 1x1 PNG, the shape THUMBNAIL RETRIEVE answers with. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** A paired studio. Without `patch` it is a record from before channels had names - one
 *  channel, no table - which is what every studio saved before 2026-09-23 holds. */
async function seedSettings(page: Page, patch: Record<string, unknown> = {}): Promise<void> {
  await page.addInitScript(
    ([bridge, token, extra]) => {
      localStorage.setItem(
        'spx-gfx-caspar',
        JSON.stringify({ agentUrl: bridge, agentToken: token, host: '127.0.0.1', amcpPort: 5250, channel: 1, layer: 20, v: 1, ...extra }),
      );
    },
    [BRIDGE, TOKEN, patch] as const,
  );
}

/** The studio a real broadcast runs: graphics on channel 1, video inserts on channel 2. */
const TWO_CHANNELS = {
  channels: [
    { channel: 1, name: 'Graphics' },
    { channel: 2, name: 'Inserts' },
  ],
  clipChannel: 2,
};

interface FakeBridge {
  missing?: boolean;
  /** The server answers VERSION and cannot list: its media scanner is not running. */
  scannerDown?: boolean;
  /** The server refuses a TAKE onto this channel, the way a channel missing from its config does. */
  refuseTakeOnChannel?: number;
  templates: string[];
  /** What CLS lists; the default is one movie and one still at the top of the media folder. */
  media?: { name: string; kind: string; frames?: number; fps?: number; bytes?: number }[];
  /** What `/health` says this Bridge understands; absent is a 0.4 Bridge, which lists nothing. */
  features?: string[];
  /** What `/status` says the server can do; absent is a 0.4 Bridge's answer. */
  capabilities?: string[];
  /** What the server's VERSION answers. */
  serverVersion?: string;
  /** Every action as sent, WITHOUT a take's `cueId`: the envelope each verb has always sent. */
  actions: unknown[];
  /** The cue id each take named, in order (docs/CLIP_PLAYBACK_PLAN.md §6.7), kept apart so the
   *  envelopes above stay pinned exactly as they were. */
  cueIds: string[];
  thumbnails: string[];
  /** With the `audio` feature: every job the page started, and a job left running until released. */
  audioJobs?: { kind: string; name: string; trimIn?: number; trimOut?: number }[];
  holdAudio?: boolean;
  /** Awaited before a take is answered: the server still opening a big file. */
  holdTake?: Promise<void>;
  cancelledJobs?: string[];
  /** What a measure job answers, per `trimIn` (absent: the whole file). */
  measures?: Record<string, unknown>;
  /** With the `media-copy` feature: every copy asked for; a copy left running until released; and
   *  a copy refused with this sentence. A finished copy is listed in `media`, in upper case. */
  copies?: { name: string; to: string }[];
  holdCopy?: boolean;
  refuseCopy?: string;
  /** With OBS on this Bridge: the NoaCG graphics `/list` finds in OBS (graphic and source), the
   *  sources of the studio's scene, and every OBS action as sent, kept apart from the CasparCG ones.
   *  `hidden` are the sources hidden by hand in OBS; `closed` is OBS not running;
   *  `offProgram`, another scene on program. */
  obs?: { graphics: { name: string; label: string }[]; scene: string[]; actions: unknown[]; hidden?: string[]; closed?: boolean; offProgram?: boolean };
}

/** GIORNO's waveform as the Bridge reads it: quiet, with a loud stretch from 0:20 to 0:40. */
const GIORNO_WAVE = (() => {
  const n = 1200;
  const level = (i: number) => (i >= 400 && i < 800 ? 0.9 : 0.1);
  return { seconds: 60, min: Array.from({ length: n }, (_, i) => -level(i)), max: Array.from({ length: n }, (_, i) => level(i)) };
})();

async function fakeBridge(page: Page, options: Partial<FakeBridge> = {}): Promise<FakeBridge> {
  const state: FakeBridge = { templates: ['BK/SB01', 'HOUSE_STRAP/HOUSE_STRAP', 'HAIRLINE'], actions: [], cueIds: [], thumbnails: [], ...options };
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  };
  const json = (route: Route, status: number, body: unknown) =>
    route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  await page.route(`${BRIDGE}/**`, async (route) => {
    if (state.missing) {
      await route.abort('connectionrefused');
      return;
    }
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/health') {
      await json(route, 200, {
        ok: true,
        agent: 'noacg-bridge',
        v: 2,
        version: state.features ? '0.5.0' : '0.4.0',
        adapters: state.obs ? ['casparcg', 'obs'] : ['casparcg'],
        ...(state.features ? { features: state.features } : {}),
      });
      return;
    }
    if (request.headers().authorization !== `Bearer ${TOKEN}`) {
      await json(route, 401, { ok: false, v: 2, error: { hop: 'agent', code: 'refused', detail: 'Bad or missing Bridge token.' } });
      return;
    }
    const body = JSON.parse(request.postData() || '{}') as { kind?: string; name?: string; action?: unknown; target?: { adapter?: string } };
    if (state.obs && body.target?.adapter === 'obs') {
      const obs = state.obs;
      if (path === '/list') {
        await json(route, 200, { ok: true, v: 2, items: obs.graphics.map((g) => ({ ...g, kind: 'template' })) });
      } else if (path === '/state') {
        if (obs.closed) {
          await json(route, 200, { ok: false, v: 2, error: { hop: 'target', code: 'unreachable', detail: 'OBS is not answering on port 4455. Start OBS.', setup: 'not-running' } });
          return;
        }
        const sent = obs.actions as { verb: string; slot: { source: string }; cueId?: string }[];
        const slots = obs.scene.map((source) => {
          const shown = !obs.hidden?.includes(source);
          const last = sent.findLastIndex((a) => a.slot.source === source && (a.verb === 'take' || a.verb === 'out'));
          const up = shown && sent[last]?.verb === 'take' ? { instance: `obs-1.${last + 1}`, cueId: sent[last].cueId } : {};
          return { source, shown, producer: shown ? 'html' : 'empty', page: `http://127.0.0.1:8000/${source}.html`, generation: sent.filter((a) => a.slot.source === source).length, ...up };
        });
        await json(route, 200, { ok: true, v: 2, scene: 'Game', session: 'obs-1', observedAt: 1, onProgram: !obs.offProgram, onPreview: false, slots });
      } else if (path === '/act') {
        obs.actions.push(body.action);
        await json(route, 200, { ok: true, v: 2, raw: 'sent', generation: obs.actions.length, session: 'obs-1', instance: `obs-1.${obs.actions.length}` });
      } else {
        await json(route, 404, { ok: false, v: 2, error: { hop: 'agent', code: 'usage', detail: `No OBS route ${path}.` } });
      }
      return;
    }
    if (path === '/status') {
      await json(route, 200, {
        ok: true,
        v: 2,
        version: state.serverVersion ?? '2.5.0 69e8ad5 Stable',
        raw: '201 VERSION OK',
        ...(state.capabilities ? { capabilities: state.capabilities } : {}),
      });
      return;
    }
    if (path === '/list') {
      if (state.scannerDown) {
        await json(route, 200, {
          ok: false,
          v: 2,
          error: {
            hop: 'target',
            code: 'no-media-scanner',
            detail: '127.0.0.1:5250 answered, but its media scanner is not running, so it cannot list its files. Start the scanner next to CasparCG on the server and try again.',
            raw: '501 TLS FAILED',
          },
        });
        return;
      }
      const items =
        body.kind === 'template'
          ? state.templates.map((name) => ({ name, kind: 'template' }))
          : (state.media ?? [
              { name: 'GIORNO', kind: 'movie', frames: 1500, fps: 25, bytes: 10485760, changed: '20260814221648' },
              { name: 'JÄÄKIEKKO', kind: 'still', frames: 0, fps: 0, bytes: 259408, changed: '20260922174500' },
            ]);
      await json(route, 200, { ok: true, v: 2, items });
      return;
    }
    if (path === '/thumbnail') {
      state.thumbnails.push(body.name ?? '');
      await json(route, 200, { ok: true, v: 2, png: PNG });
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
    if (path === '/act') {
      const { cueId, ...sent } = (body.action ?? {}) as { cueId?: string };
      state.actions.push(sent);
      if (cueId) state.cueIds.push(cueId);
      const act = body.action as { verb?: string; slot?: { channel?: number } } | undefined;
      if (act?.verb === 'take' && state.refuseTakeOnChannel !== undefined && act.slot?.channel === state.refuseTakeOnChannel) {
        await json(route, 200, {
          ok: false,
          v: 2,
          error: { hop: 'target', code: 'refused', detail: 'CasparCG refused the command: 401 CG ERROR. Check the channel and layer.', raw: '401 CG ERROR' },
        });
        return;
      }
      if (act?.verb === 'take' && state.holdTake) await state.holdTake;
      await json(route, 200, { ok: true, v: 2, raw: '202 CG OK' });
      return;
    }
    if (path.startsWith('/audio/') && state.features?.includes('audio')) {
      const jobs = (state.audioJobs ??= []);
      const ask = body as { job?: { kind: string; name: string; trimIn?: number; trimOut?: number }; id?: string };
      if (path === '/audio/start' && ask.job) jobs.push(ask.job);
      const id = path === '/audio/start' ? `job-${jobs.length}` : (ask.id ?? '');
      const job = jobs[Number(id.split('-')[1]) - 1];
      if (path === '/audio/cancel') (state.cancelledJobs ??= []).push(id);
      const cancelled = state.cancelledJobs?.includes(id);
      const reply = cancelled
        ? { state: 'cancelled', progress: 0.4 }
        : path === '/audio/start' || state.holdAudio
          ? { state: 'running', progress: 0.4 }
          : job.kind === 'waveform'
            ? { state: 'done', progress: 1, fileKey: '10485760:20260814221648', waveform: GIORNO_WAVE }
            : { state: 'done', progress: 1, fileKey: '10485760:20260814221648', measure: state.measures?.[String(job.trimIn ?? '')] ?? { kind: 'measured', integrated: -31.2, truePeak: -12, seconds: 60, layout: 'stereo' } };
      await json(route, 200, { ok: true, v: 2, id, ...reply });
      return;
    }
    if (path.startsWith('/media/') && state.features?.includes('media-copy')) {
      const copies = (state.copies ??= []);
      const ask = body as { copy?: { name: string; to: string }; id?: string };
      if (path === '/media/copy' && ask.copy) copies.push(ask.copy);
      const id = path === '/media/copy' ? `copy-${copies.length}` : (ask.id ?? '');
      const copy = copies[Number(id.split('-')[1]) - 1];
      if (state.refuseCopy) {
        await json(route, 200, { ok: true, v: 2, id, state: 'failed', progress: 0, problem: { code: 'exists', detail: state.refuseCopy } });
        return;
      }
      if (path === '/media/copy' || state.holdCopy) {
        await json(route, 200, { ok: true, v: 2, id, state: 'running', progress: 0.42 });
        return;
      }
      const media = (state.media ??= []);
      const from = media.find((item) => item.name === copy.name)!;
      const copied = `${copy.name.slice(0, copy.name.lastIndexOf('/') + 1)}${copy.to}`.toUpperCase();
      if (!media.some((item) => item.name === copied)) media.push({ ...from, name: copied });
      await json(route, 200, { ok: true, v: 2, id, state: 'done', progress: 1, copied, listed: true });
      return;
    }
    await json(route, 404, { ok: false, v: 2, error: { hop: 'agent', code: 'usage', detail: `No route ${path}.` } });
  });
  return state;
}

/** A production holding one NoaCG graphic, open on its page with the rundown showing. With
 *  `saved`, the graphic is first put in the library under its own name, which is what lets a
 *  server template be matched back to it. */
async function productionPage(page: Page, options: { saved?: boolean } = {}): Promise<void> {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  if (options.saved) {
    // The save controls are in the new editor's header; Home, where the bootstrap lands, has none.
    await openWorkingGraphicInEditor(page);
    await page.getByTestId('save-graphic').click();
    await expect(page.getByTestId('save-dialog')).toBeVisible();
    await page.getByTestId('save-name').fill('Hairline');
    await page.getByTestId('save-confirm').click();
    await expect(page.getByTestId('save-dialog')).toBeHidden();
    await expect(page.getByTestId('save-status')).toHaveText('Saved');
  }
  await openProductionWithCurrent(page, 'Evening News');
  // This suite operates CasparCG files. A paired studio alone does not opt a production in.
  await page.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const show = m.loadShows().find(s => s.name === 'Evening News')!;
    m.setShowOutputSetup(show.id, { v: 1, destinations: [{ id: 'casparcg', profile: 'casparcg' }] });
    // The page re-renders behind this write: answer from a later task (openProductionWithCurrent).
    await new Promise((resolve) => setTimeout(resolve));
  });
  await settleDurableWrites(page);
}

const lastAction = (bridge: FakeBridge) => bridge.actions[bridge.actions.length - 1];

/** A Bridge from this build in front of a CasparCG 2.5: it plays every setting. It is asked for no
 *  `/state` here (no `state` feature), which this spec does not fake; the clock's specs do. */
const PLAYS_EVERYTHING: Partial<FakeBridge> = { features: ['playback', 'sequence', 'image-fit'], capabilities: ['end', 'fade', 'trim', 'level', 'sequence', 'image-fit'] };

/** Adding keeps the next question selected. Done, then choose a cue to edit or play it. */
async function selectAddedCue(page: Page, name: string): Promise<void> {
  await expect(page.getByTestId('picker-added')).toHaveText('Added 1 cue');
  await page.getByTestId('picker-done').click();
  await page.locator('.pd-cue', { hasText: name.split('/').pop()! }).last().getByTestId('select-cue').click();
}

/** A clip on the server, added from the picker and selected in the editor. */
async function addClip(page: Page, name = 'GIORNO'): Promise<void> {
  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-media').click();
  await (await pickerFile(page, name)).getByTestId('picker-add').click();
  await selectAddedCue(page, name);
  await expect(page.getByTestId('playout-cue-editor')).toBeVisible();
  await expect(page.getByTestId('playout-cue-status')).toHaveAttribute('data-state', 'ok');
}

/** A file in the open picker by its FULL server name: step into each folder on its path, the
 *  way an operator browses, and return its row. */
async function pickerFile(page: Page, name: string) {
  const parts = name.split('/');
  for (const folder of parts.slice(0, -1)) {
    await page.locator(`[data-testid="picker-folder"][data-name="${folder}"]`).click();
  }
  return page.locator(`[data-testid="picker-row"][data-name="${name}"]`);
}

test('a row that waits for its clip becomes that clip when a file is chosen', async ({ page }) => {
  // docs/work-specs/agent-whole-show/spec.md C1 and C2.
  await seedSettings(page);
  await fakeBridge(page, PLAYS_EVERYTHING);
  await productionPage(page);
  await page.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const show = structuredClone(m.loadShows().find((s) => s.name === 'Evening News')!);
    show.cues = [{ id: 'sting', sourceId: '', source: 'control', label: 'Sting', note: 'After the titles', values: {}, control: { v: 1, kind: 'wanted', file: 'clip', name: 'Opening sting, 10 seconds' } } as never, ...show.cues!,
      { id: 'lights', sourceId: '', source: 'control', label: 'Lights', values: {}, control: { v: 1, kind: 'held', message: { v: 1, kind: 'osc', destinationId: 'desk', address: '/go', args: [] } } } as never,
      { id: 'note', sourceId: '', source: 'control', label: 'Note', values: {}, control: { v: 1, kind: 'held', message: { v: 1, kind: 'midi', port: '', type: 'note-on', channel: '1', data1: '60', data2: '127' } } } as never];
    show.oscDestinations = [{ id: 'desk', name: 'Lighting desk', host: '', port: 8000 }];
    m.upsertShow(show);
    await new Promise((resolve) => setTimeout(resolve));
  });
  await settleDurableWrites(page);
  await page.reload();
  const row = page.locator('.pd-cue').first();
  await expect(row).toContainText('Opening sting, 10 seconds');
  // What is still open is one line over the rundown, and each part of it goes to its cue (O2).
  await expect(page.getByTestId('locked-review')).toContainText('2 locked cues');
  const open = page.getByTestId('open-part');
  await expect(open).toHaveText(['1 cue without a file', 'Lighting desk has no address', '1 MIDI cue without an output']);
  await open.nth(1).click();
  await expect(page.getByTestId('osc-cue-editor')).toBeVisible();
  await open.first().click();
  await expect(page.getByTestId('wanted-file-editor')).toContainText('Opening sting, 10 seconds');
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect(page.getByTestId('production-note')).toHaveText('Take was not sent: Sting has no file yet. Choose one.');
  if (process.env.NOACG_SHOT) await page.screenshot({ path: `${process.env.NOACG_SHOT}-wanted.png` });

  await page.getByTestId('wanted-file-choose').click();
  await expect(page.getByTestId('picker-wanted')).toContainText('Opening sting, 10 seconds');
  await (await pickerFile(page, 'GIORNO')).getByTestId('picker-add').click();
  await expect(page.getByTestId('playout-picker')).toHaveCount(0);
  await expect(page.getByTestId('playout-cue-editor')).toBeVisible();
  await expect(row).toContainText('Sting');
  await expect(row).toContainText('GIORNO');
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  await expect(open).toHaveText(['Lighting desk has no address', '1 MIDI cue without an output']);
  // One undoable write: the row waits for its file again.
  await parkFocusOffControls(page);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('wanted-file-editor')).toBeVisible();
});

test('the CasparCG file action explains unavailable setup in both add surfaces', async ({ page }) => {
  await fakeBridge(page);
  await productionPage(page);
  // A production that selected CasparCG keeps its setup help while Bridge is unavailable.
  const footer = page.getByTestId('add-from-server');
  await expect(footer).toBeDisabled();
  await expect(footer).toContainText('CasparCG files');
  await page.getByTestId('rundown-add').click();
  const menu = page.getByTestId('menu-add-from-server');
  await expect(menu).toBeDisabled();
  await expect(menu).toHaveAttribute('title', (await footer.getAttribute('title'))!);
});

test('a clip from the server becomes a cue on the clip layer, and Take, Pause, Resume and Out are one command each', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page);
  await productionPage(page);

  await page.getByTestId('add-from-server').click();
  await expect(page.getByTestId('playout-picker')).toBeVisible();
  // Templates first, browsed as folders: the two folders the server's names open with, then
  // the one template that sits at the top of the template folder.
  await expect(page.getByTestId('picker-folder')).toHaveText([/BK/, /HOUSE_STRAP/]);
  await expect(page.getByTestId('picker-row')).toHaveCount(1);
  await page.getByTestId('picker-media').click();
  const rows = page.getByTestId('picker-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('GIORNO');
  await expect(rows.first()).toContainText('movie · 1:00');
  // A thumbnail was asked for only once the row was on screen, by the server's own name.
  await expect.poll(() => bridge.thumbnails).toContain('GIORNO');
  await rows.first().getByTestId('picker-add').click();
  await selectAddedCue(page, 'GIORNO');

  // The cue: the server's name, the kind word, and the shared clip layer below every graphic -
  // on the studio's one channel, since this studio has named no other.
  const cue = page.locator('.pd-cue', { hasText: 'GIORNO' });
  await expect(cue).toHaveCount(1);
  // The kind is the row's icon now (one-line rows, docs/CLIP_PLAYBACK_PLAN.md §6.2), said in words
  // by its accessible name.
  await expect(cue.getByRole('img', { name: 'Video · 1-10' })).toBeVisible();
  await expect(cue.getByTestId('cue-layer')).toHaveText('1-10');
  await expect(page.getByTestId('playout-cue-editor')).toBeVisible();
  await expect(page.getByTestId('playout-cue-editor')).toContainText('VIDEO');
  await expect(page.getByTestId('playout-cue-status')).toHaveAttribute('data-state', 'ok');
  await expect(page.getByTestId('playout-cue-status')).toContainText('2.5.0');

  await page.getByTestId('verb-take').click();
  await expect(cue).toContainText('ON AIR');
  await expect.poll(() => lastAction(bridge)).toEqual({
    verb: 'take',
    item: { kind: 'media', name: 'GIORNO' },
    slot: { adapter: 'casparcg', channel: 1, layer: 10 },
  });
  // The take names its cue, which the Bridge keeps with what it started so a reading can match
  // the slot back to this row after a reload. Only a take carries it.
  const cueId = await cue.getAttribute('data-testid');
  expect(bridge.cueIds).toEqual([cueId!.replace(/^cue-/, '')]);
  // Named on the PROGRAM header: it plays on the server.
  await expect(page.getByTestId('playout-on-air')).toContainText('GIORNO');
  await expect(page.getByTestId('production-note')).toContainText('✓ Take: GIORNO on 1-10');
  // The production is not started, yet the clip IS on air: NoaCG Bridge plays it either way, so
  // the monitor must not say NOT LIVE over it (docs/work-specs/studio-day-playout D16).
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'false');
  await expect(page.getByTestId('program-monitor-name')).toHaveText('PROGRAM · ON AIR');

  await page.getByTestId('playout-pause').click();
  await expect.poll(() => lastAction(bridge)).toMatchObject({ verb: 'pause', slot: { channel: 1, layer: 10 } });
  await page.getByTestId('playout-resume').click();
  await expect.poll(() => lastAction(bridge)).toMatchObject({ verb: 'resume', slot: { channel: 1, layer: 10 } });

  await page.getByTestId('verb-out').click();
  await expect(cue).not.toContainText('ON AIR');
  await expect.poll(() => lastAction(bridge)).toEqual({ verb: 'out', slot: { adapter: 'casparcg', channel: 1, layer: 10 }, item: { kind: 'media', name: 'GIORNO' } });
  await expect(page.getByTestId('playout-on-air')).toHaveCount(0);
  await expect(page.getByTestId('program-monitor-name')).toHaveText('PROGRAM · NOT PUBLISHED');
});

test('a second press while a clip\'s Take is still out sends nothing: the clip is taken once (#2384)', async ({ page }) => {
  // CasparCG answers PLAY only once it has opened the file, so a big clip's Take is out for a
  // while, and the row still says off air. A second SPACE or TAKE then was a second Take that
  // restarted the clip; now it waits for the first.
  await seedSettings(page);
  let release: () => void = () => {};
  const bridge = await fakeBridge(page, { holdTake: new Promise<void>((r) => (release = r)) });
  await productionPage(page);
  await addClip(page);
  const cue = page.locator('.pd-cue', { hasText: 'GIORNO' });
  const takes = () => bridge.actions.filter((a) => (a as { verb?: string }).verb === 'take').length;
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect.poll(takes).toBe(1);
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await page.keyboard.press(' ');
  await page.keyboard.press(' ');
  await expect(cue).not.toContainText('ON AIR');
  release();
  await expect(cue).toContainText('ON AIR');
  await expect(page.getByTestId('production-note')).toContainText('✓ Take: GIORNO on 1-10');
  expect(takes()).toBe(1);
  // Answered and drawn: SPACE is the toggle again, and takes it off.
  await page.keyboard.press(' ');
  await expect(cue).not.toContainText('ON AIR');
  expect(bridge.actions.at(-1)).toMatchObject({ verb: 'out' });
  expect(takes()).toBe(1);
});

test('a deep media library is browsed folder by folder, a long name gives way, and Add never leaves the popover', async ({ page }) => {
  const LONG = 'SPORTS/HOCKEY/2026_FINAL_THIRD_PERIOD_GOAL_REPLAY_SLOW_MOTION_CAMERA_ANGLE_B_WITH_CROWD_SOUND';
  await seedSettings(page);
  await fakeBridge(page, {
    media: [
      { name: LONG, kind: 'movie', frames: 250, fps: 25 },
      { name: 'SPORTS/HOCKEY/INTRO', kind: 'movie', frames: 125, fps: 25 },
      { name: 'SPORTS/FOOTBALL/KICKOFF', kind: 'movie', frames: 50, fps: 25 },
      { name: 'GIORNO', kind: 'movie', frames: 1500, fps: 25 },
    ],
  });
  await productionPage(page);
  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-media').click();

  // The top of the media folder: one folder (with everything under it counted) and one file.
  const picker = page.getByTestId('playout-picker');
  await expect(page.getByTestId('picker-folder')).toHaveCount(1);
  await expect(page.getByTestId('picker-folder')).toContainText('SPORTS');
  await expect(page.getByTestId('picker-folder')).toContainText('3 files');
  await expect(page.getByTestId('picker-row')).toHaveCount(1);
  await expect(page.getByTestId('picker-up')).toBeDisabled();

  // Into SPORTS: two folders and no files; the path line says where this is.
  await page.locator('[data-testid="picker-folder"][data-name="SPORTS"]').click();
  await expect(page.getByTestId('picker-folder')).toHaveText([/FOOTBALL/, /HOCKEY/]);
  await expect(page.getByTestId('picker-row')).toHaveCount(0);
  await expect(page.getByTestId('picker-path')).toContainText('All media');
  await expect(page.getByTestId('picker-path')).toContainText('SPORTS');

  // Into HOCKEY: files by their OWN names, the full server name on hover.
  await page.locator('[data-testid="picker-folder"][data-name="HOCKEY"]').click();
  const long = page.locator(`[data-testid="picker-row"][data-name="${LONG}"]`);
  await expect(long.locator('strong')).toHaveText(LONG.split('/').pop()!);
  await expect(long.locator('.pd-picker-name')).toHaveAttribute('title', LONG);
  // The name truncates and the Add button sits inside the popover, with nothing to scroll sideways.
  const add = long.getByTestId('picker-add');
  const [addBox, pickerBox] = [await add.boundingBox(), await picker.boundingBox()];
  expect(addBox!.x + addBox!.width).toBeLessThanOrEqual(pickerBox!.x + pickerBox!.width);
  expect(await picker.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  expect(await long.locator('strong').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);

  // Up one, then the top crumb: back out the way it came in.
  await page.getByTestId('picker-up').click();
  await expect(page.getByTestId('picker-folder')).toHaveText([/FOOTBALL/, /HOCKEY/]);
  await page.getByTestId('picker-path').getByRole('button', { name: 'All media' }).click();
  await expect(page.getByTestId('picker-row')).toHaveCount(1);

  // Adding from inside a folder still adds the server's full name, and the cue reads its own.
  await (await pickerFile(page, LONG)).getByTestId('picker-add').click();
  await selectAddedCue(page, LONG);
  await expect(page.getByTestId('playout-cue-where')).toContainText(LONG);
  await expect(page.getByTestId('cue-label')).toHaveValue(LONG.split('/').pop()!);
});

test('a media name CasparCG mishandles says to rename it with a safe name, and a very heavy clip suggests transcoding', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page, {
    media: [
      { name: 'MÅL REPLAY', kind: 'movie', frames: 250, fps: 25, bytes: 20_000_000 },
      // Another clip that happens to have the safe name, not a copy of it: a different size.
      { name: 'MAL_REPLAY', kind: 'movie', frames: 250, fps: 25, bytes: 21_000_000 },
      { name: 'KVÄLL/INTRO', kind: 'movie', frames: 250, fps: 25, bytes: 20_000_000 },
      { name: 'KVALL/OTHER', kind: 'movie', frames: 250, fps: 25, bytes: 20_000_000 },
      // Ten seconds at about 830 Mbit/s: uncompressed 1080p25.
      { name: 'ALPHA_STING', kind: 'movie', frames: 250, fps: 25, bytes: 1_040_000_000 },
    ],
  });
  await productionPage(page);
  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-media').click();
  await expect(page.getByTestId('picker-row')).toHaveCount(3);
  if (process.env.NOACG_SHOT) await page.getByTestId('playout-picker').screenshot({ path: process.env.NOACG_SHOT });

  // The unsafe name: the warning names a free safe name (MAL_REPLAY is taken). The row still adds.
  const bad = page.locator('[data-testid="picker-row"][data-name="MÅL REPLAY"]');
  await expect(bad.getByTestId('picker-rename')).toHaveText('Rename to MAL_REPLAY_2: CasparCG can fail on spaces and special letters.');
  await expect(page.locator('[data-testid="picker-row"][data-name="MAL_REPLAY"]').getByTestId('picker-rename')).toHaveCount(0);
  // A folder whose own name is unsafe says so too, with a name no folder beside it has.
  await expect(page.locator('[data-testid="picker-folder"][data-name="KVÄLL"]')).toContainText('Rename to KVALL_2:');

  // The heavy clip: advice only, with its data rate on hover.
  const heavy = page.locator('[data-testid="picker-row"][data-name="ALPHA_STING"]').getByTestId('picker-heavy');
  await expect(heavy).toHaveText('Very large file: it may play more reliably transcoded.');
  await expect(heavy).toHaveAttribute('title', /832 Mbit\/s/);
  await expect(page.getByTestId('picker-heavy')).toHaveCount(1);

  // A typed name gets the same warning before it is added.
  await page.getByTestId('picker-typed').fill('min klipp');
  await expect(page.getByTestId('picker-typed-rename')).toHaveText('Rename to min_klipp: CasparCG can fail on spaces and special letters.');
  await page.getByTestId('picker-typed').fill('MIN_KLIPP');
  await expect(page.getByTestId('picker-typed-rename')).toHaveCount(0);

  // A Bridge that cannot copy offers no copy.
  await expect(page.getByTestId('picker-copy')).toHaveCount(0);

  await bad.getByTestId('picker-add').click();
  await selectAddedCue(page, 'MÅL REPLAY');
});

test('the Bridge copies a file to its safe name in one press, and the list then holds the copy, selected', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page, {
    ...PLAYS_EVERYTHING,
    features: [...PLAYS_EVERYTHING.features!, 'media-copy'],
    holdCopy: true,
    media: [
      { name: 'KVÄLL/MÅL REPLAY', kind: 'movie', frames: 250, fps: 25, bytes: 20_000_000 },
      { name: 'KVÄLL/SKÅL', kind: 'movie', frames: 250, fps: 25, bytes: 30_000_000 },
      { name: 'KVÄLL/INTRO', kind: 'movie', frames: 250, fps: 25, bytes: 10_000_000 },
    ],
  });
  await productionPage(page);
  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-media').click();
  await page.locator('[data-testid="picker-folder"][data-name="KVÄLL"]').click();
  await expect(page.getByTestId('picker-row')).toHaveCount(3);
  const row = (name: string) => page.locator(`[data-testid="picker-row"][data-name="${name}"]`);
  // Only a name CasparCG mishandles is offered a copy.
  await expect(row('KVÄLL/INTRO').getByTestId('picker-copy')).toHaveCount(0);
  if (process.env.NOACG_SHOT) await page.getByTestId('playout-picker').screenshot({ path: `${process.env.NOACG_SHOT}-before.png` });

  await row('KVÄLL/MÅL REPLAY').getByTestId('picker-copy').click();
  await expect(row('KVÄLL/MÅL REPLAY').getByTestId('picker-copy')).toHaveText('Copying 42%');
  await expect(row('KVÄLL/SKÅL').getByTestId('picker-copy')).toBeDisabled();
  expect(bridge.copies).toEqual([{ name: 'KVÄLL/MÅL REPLAY', to: 'MAL_REPLAY' }]);
  bridge.holdCopy = false;

  // The list is asked again: the copy is there under the name the server lists, selected, and the
  // original points to it rather than offering a second copy.
  await expect(page.getByTestId('picker-row')).toHaveCount(4);
  await expect(row('KVÄLL/MAL_REPLAY').getByTestId('picker-select')).toHaveAttribute('aria-pressed', 'true');
  await expect(row('KVÄLL/MÅL REPLAY').getByTestId('picker-rename')).toHaveText('Use MAL_REPLAY: a copy with a safe name is listed.');
  await expect(row('KVÄLL/MÅL REPLAY').getByTestId('picker-copy')).toHaveCount(0);
  if (process.env.NOACG_SHOT) await page.getByTestId('playout-picker').screenshot({ path: `${process.env.NOACG_SHOT}-after.png` });
  await page.getByTestId('picker-add-selected').click();
  await selectAddedCue(page, 'MAL_REPLAY');

  // A copy the Bridge refuses says why on the row, and nothing new is listed.
  bridge.refuseCopy = 'SKAL.mov is already in the folder, so nothing was copied.';
  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-media').click();
  await page.locator('[data-testid="picker-folder"][data-name="KVÄLL"]').click();
  await row('KVÄLL/SKÅL').getByTestId('picker-copy').click();
  await expect(row('KVÄLL/SKÅL').getByTestId('picker-copy-problem')).toContainText('is already in');
  await expect(page.getByTestId('picker-row')).toHaveCount(4);
});

test('a clip set to Loop is taken with LOOP, the row says so, and the choice survives a reload', async ({ page }) => {
  // Loop needs nothing new of a Bridge (`PLAY … LOOP` since 0.4), so a 0.4 Bridge offers it.
  await seedSettings(page);
  const bridge = await fakeBridge(page);
  await productionPage(page);
  await addClip(page);

  const loop = page.getByTestId('clip-end-loop');
  await expect(page.getByTestId('clip-end-hold')).toHaveAttribute('aria-checked', 'true');
  await expect(loop).toBeEnabled();
  await loop.click();
  await expect(loop).toHaveAttribute('aria-checked', 'true');
  const cue = page.locator('.pd-cue', { hasText: 'GIORNO' });
  await expect(cue.getByRole('img', { name: 'Loops until Out' })).toBeVisible();
  await page.getByTestId('verb-take').click();
  await expect.poll(() => lastAction(bridge)).toEqual({
    verb: 'take',
    item: { kind: 'media', name: 'GIORNO' },
    slot: { adapter: 'casparcg', channel: 1, layer: 10 },
    loop: true,
  });
  await expect(page.getByTestId('clip-end-hint')).toContainText('applies at the next Take');
  await page.getByTestId('verb-out').click();

  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('select-cue').click();
  await expect(page.getByTestId('clip-end-loop')).toHaveAttribute('aria-checked', 'true');

  // Hold again: the next take plays once. The choice lives on the CUE (docs/CLIP_PLAYBACK_PLAN.md §7),
  // and this build never writes the item's old loop flag at all.
  await page.getByTestId('clip-end-hold').click();
  await page.getByTestId('verb-take').click();
  await expect.poll(() => lastAction(bridge)).toEqual({
    verb: 'take',
    item: { kind: 'media', name: 'GIORNO' },
    slot: { adapter: 'casparcg', channel: 1, layer: 10 },
  });
  const stored = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    return { itemLoop: (show.playoutItems ?? []).map((i) => 'loop' in i), end: (show.cues ?? []).map((c) => c.playback?.end ?? null).filter(Boolean) };
  });
  expect(stored).toEqual({ itemLoop: [false], end: ['hold'] });
});

test('each setting goes out with its Take: Clear with a fade, a fade in, a level and a trim; Out fades', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page, PLAYS_EVERYTHING);
  await productionPage(page);
  await addClip(page);
  const cue = page.locator('.pd-cue', { hasText: 'GIORNO' });

  await page.getByTestId('clip-end-clear').click();
  await expect(cue.getByRole('img', { name: 'Clears at its end' })).toBeVisible();
  await page.getByTestId('clip-fade-out-short').click();
  // What the ending does, and why Play next is off in a rundown with no clip after this one.
  await expect(page.getByTestId('clip-end-hint')).toHaveText(
    'Clears the layer at its end, fading out over its last 0.5 s · Play next is off: no clip after this one plays on 1-10',
  );
  await page.getByTestId('clip-fade-in-long').click();
  // The level, from the keyboard: 12 steps down is -12 dB, saved when the key comes up.
  const level = page.getByTestId('clip-level');
  await level.focus();
  for (let i = 0; i < 12; i += 1) await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('clip-level-value')).toHaveText('−12 dB');
  // The trim, in view beside the ending and fades; the row marks it once it is kept.
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('cue-trim-mark')).toHaveCount(0);
  await page.getByTestId('clip-trim-in').fill('0:05');
  await page.getByTestId('clip-trim-out').fill('20');
  await page.getByTestId('clip-trim-out').press('Enter');
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('cue-trim-mark')).toHaveAttribute('title', 'Plays 0:05 to 0:20');
  // The row and PREVIEW read what the cue plays, not the whole minute of the file.
  await expect(cue.getByTestId('cue-length')).toHaveText('0:15');
  await expect(page.getByTestId('preview-length')).toHaveText('0:15');

  await page.getByTestId('verb-take').click();
  await expect(cue).toContainText('ON AIR');
  await expect.poll(() => bridge.actions.length).toBe(1);
  const take = lastAction(bridge) as { playback: { gain: number } };
  expect(take).toEqual({
    verb: 'take',
    item: { kind: 'media', name: 'GIORNO' },
    slot: { adapter: 'casparcg', channel: 1, layer: 10 },
    playback: { end: 'clear', fadeOut: 0.5, fadeIn: 1, gain: take.playback.gain, trim: { in: 5, out: 20 } },
  });
  // -12 dB as the clip's own gain, which the Bridge writes as `AF "volume=0.2512"`; never a MIXER.
  expect(take.playback.gain).toBeCloseTo(0.2512, 4);
  // While it is up, a change says it waits for the next Take.
  await expect(page.getByTestId('clip-end-hint')).toContainText('applies at the next Take');

  // All out, the panic control, cuts whatever the fade out says.
  await page.getByTestId('verb-out-all').click();
  await expect.poll(() => lastAction(bridge)).toEqual({ verb: 'out', slot: { adapter: 'casparcg', channel: 1, layer: 10 }, item: { kind: 'media', name: 'GIORNO' } });
  await expect(cue).not.toContainText('ON AIR');
  await page.getByTestId('verb-take').click();
  await expect(cue).toContainText('ON AIR');

  // Out fades as the cue's fade out says, rather than cutting.
  await page.getByTestId('verb-out').click();
  await expect.poll(() => lastAction(bridge)).toEqual({
    verb: 'out',
    slot: { adapter: 'casparcg', channel: 1, layer: 10 },
    item: { kind: 'media', name: 'GIORNO' },
    fadeOut: 0.5,
  });
  // The Bridge has the Out; wait until the page has its answer too. Until then the cue still reads
  // ON AIR, the button still means TAKE OFF, and a click within TAKE_BOUNCE_MS of the last Take is
  // dropped as a double-click (control/takeBounce.ts): the one failure of issue #3480.
  await expect(cue).not.toContainText('ON AIR');

  // A fade is any length in seconds: the box shows what Short and Long are, and takes the rest.
  await expect(page.getByTestId('clip-fade-in-seconds')).toHaveValue('1');
  const fadeOut = page.getByTestId('clip-fade-out-seconds');
  await expect(fadeOut).toHaveValue('0.5');
  await fadeOut.fill('30');
  await fadeOut.press('Enter');
  await expect(page.getByTestId('clip-fade-out-problem')).toHaveText('The longest fade is 10 s.');
  await fadeOut.fill('3');
  await fadeOut.press('Enter');
  await expect(page.getByTestId('clip-fade-out-problem')).toHaveCount(0);
  await expect(page.getByTestId('clip-fade-out-short')).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('clip-end-hint')).toContainText('fading out over its last 3 s');
  await page.getByTestId('verb-take').click();
  await expect.poll(() => (lastAction(bridge) as { playback?: { fadeOut?: number } } | undefined)?.playback?.fadeOut).toBe(3);
  await page.getByTestId('verb-out').click();
  await expect.poll(() => lastAction(bridge)).toEqual({
    verb: 'out',
    slot: { adapter: 'casparcg', channel: 1, layer: 10 },
    item: { kind: 'media', name: 'GIORNO' },
    fadeOut: 3,
  });
  await expect(cue).not.toContainText('ON AIR');
  // Empty is a cut, as the Cut button is.
  await fadeOut.fill('');
  await fadeOut.press('Enter');
  await expect(page.getByTestId('clip-fade-out-cut')).toHaveAttribute('aria-checked', 'true');

  // Back to every default, the cue is the record it was: no playback at all, today's action.
  await page.getByTestId('clip-end-hold').click();
  await page.getByTestId('clip-fade-in-cut').click();
  await page.getByTestId('clip-fade-out-cut').click();
  await page.getByTestId('clip-level-reset').click();
  await page.getByTestId('clip-trim-clear').click();
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('cue-trim-mark')).toHaveCount(0);
  await page.getByTestId('verb-take').click();
  await expect.poll(() => lastAction(bridge)).toEqual({ verb: 'take', item: { kind: 'media', name: 'GIORNO' }, slot: { adapter: 'casparcg', channel: 1, layer: 10 } });
  const playback = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return (loadShows()[0].cues ?? []).filter((c) => c.source === 'playout').map((c) => c.playback ?? null);
  });
  expect(playback).toEqual([{ end: 'hold' }]);
});

test('a trim outside the file or ending before it starts is refused in the panel and never saved', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page, PLAYS_EVERYTHING);
  await productionPage(page);
  await addClip(page);
  // GIORNO is 1:00 long.
  await page.getByTestId('clip-trim-in').fill('1:30');
  await page.getByTestId('clip-trim-in').press('Enter');
  await expect(page.getByTestId('clip-trim-problem')).toHaveText('The start lies past the end of the 1:00 file.');
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('cue-trim-mark')).toHaveCount(0);
  // A start that holds on its own is kept as the box is left...
  await page.getByTestId('clip-trim-in').fill('0:40');
  await page.getByTestId('clip-trim-in').press('Enter');
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('cue-trim-mark')).toHaveAttribute('title', 'Plays 0:40 to the end');
  // ...and an end before it, or a time that is not one, is refused and never saved.
  await page.getByTestId('clip-trim-out').fill('0:10');
  await page.getByTestId('clip-trim-out').press('Enter');
  await expect(page.getByTestId('clip-trim-problem')).toHaveText('The end comes after the start.');
  await page.getByTestId('clip-trim-out').fill('soon');
  await page.getByTestId('clip-trim-out').press('Enter');
  await expect(page.getByTestId('clip-trim-problem')).toHaveText('Write a time as 0:05, 1:05.5 or 65.5.');
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('cue-trim-mark')).toHaveAttribute('title', 'Plays 0:40 to the end');
  await settleDurableWrites(page);
  const stored = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return (loadShows()[0].cues ?? []).filter((c) => c.source === 'playout').map((c) => c.playback ?? null);
  });
  expect(stored).toEqual([{ trimIn: 40 }]);
});

test('the timeline draws the file\'s waveform and its handles set the part that airs, to the hundredth', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page, { ...PLAYS_EVERYTHING, features: [...PLAYS_EVERYTHING.features!, 'audio'], holdAudio: true });
  await productionPage(page);
  await addClip(page);
  await page.getByTestId('clip-timeline-toggle').click();
  const timeline = page.getByTestId('clip-timeline');
  // The read is the Bridge's: progress while it runs, and Cancel stops it there.
  await expect(page.getByTestId('clip-timeline-progress')).toHaveText('Reading the file… 40%');
  await page.getByTestId('clip-timeline-cancel').click();
  await expect(page.getByTestId('clip-timeline-problem')).toContainText('Stopped');
  // Every job started so far was stopped on the Bridge: none is left reading a file nobody waits for
  // (on the dev server React mounts the strip twice, so there may be two).
  await expect.poll(() => bridge.cancelledJobs?.length).toBe(bridge.audioJobs?.length);
  bridge.holdAudio = false;
  await page.getByTestId('clip-timeline-retry').click();
  await expect(timeline).toHaveAttribute('data-state', 'ready');
  expect(new Set(bridge.audioJobs!.map((j) => JSON.stringify(j)))).toEqual(new Set([JSON.stringify({ kind: 'waveform', name: 'GIORNO', bins: 1200 })]));
  const read = bridge.audioJobs!.length;

  // The start from the keyboard: Shift moves a second at a time, and each press is kept.
  const start = page.getByTestId('clip-timeline-in');
  await start.focus();
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('Shift+ArrowRight');
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('cue-trim-mark')).toHaveAttribute('title', 'Plays 0:05 to the end');
  // The end, dragged to the middle of the strip: GIORNO is 1:00, so about 0:30, kept on release.
  const end = page.getByTestId('clip-timeline-out');
  const strip = await timeline.locator('.pd-timeline-strip').boundingBox();
  const at = await end.boundingBox();
  await page.mouse.move(at!.x + at!.width / 2, at!.y + at!.height / 2);
  await page.mouse.down();
  await page.mouse.move(strip!.x + strip!.width * 0.5, at!.y + at!.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('cue-trim-mark')).toHaveAttribute('title', /^Plays 0:05 to 0:(29|30)/);
  // One frame back from the keyboard, then exactly a known end to check the hundredths against.
  await end.focus();
  await page.keyboard.press('ArrowLeft');
  await page.getByTestId('clip-trim-out').fill('0:29.96');
  await page.getByTestId('clip-trim-out').press('Enter');
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('cue-trim-mark')).toHaveAttribute('title', 'Plays 0:05 to 0:29.96');
  await expect(page.getByTestId('clip-timeline-part')).toHaveText('0:05–0:29.96 · 0:24.96');
  // Editing the start box never rounds away the end the timeline or a typed hundredth set.
  await page.getByTestId('clip-trim-in').fill('0:06');
  await page.getByTestId('clip-trim-in').press('Enter');
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('cue-trim-mark')).toHaveAttribute('title', 'Plays 0:06 to 0:29.96');
  await expect(page.getByTestId('clip-trim-out')).toHaveValue('0:29.96');

  await page.getByTestId('verb-take').click();
  await expect.poll(() => (lastAction(bridge) as { playback?: unknown } | undefined)?.playback).toEqual({ trim: { in: 6, out: 29.96 } });

  // Opened again, the waveform comes from this browser: the server lists the same file, so the
  // Bridge reads nothing.
  await page.getByTestId('clip-timeline-toggle').click();
  await page.getByTestId('clip-timeline-toggle').click();
  await expect(timeline).toHaveAttribute('data-state', 'ready');
  expect(bridge.audioJobs).toHaveLength(read);
});

// The test above once failed at its `0:06` step: the end box still showed the drag's 0:30 when
// `fill` selected it, the ArrowLeft's 0:29.96 was written under the selection a task later, and the
// typed text was appended to it ("0:29.960:29.96"), which then refused every later commit. The
// window is one Scheduler task, so this test does not wait for it to open: it holds the next task
// off entirely and asks whether the boxes already show the record (fault injection matched the
// failure at the `0:06` step to its line and column; see the pull request that added this test).
test('a handle moved from the keyboard is in the typed box before the next key can arrive', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page, { ...PLAYS_EVERYTHING, features: [...PLAYS_EVERYTHING.features!, 'audio'] });
  await productionPage(page);
  await addClip(page);
  await page.getByTestId('clip-timeline-toggle').click();
  await expect(page.getByTestId('clip-timeline')).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('clip-trim-in')).toHaveValue('');
  // One Shift+ArrowRight on the start handle, then microtasks only: no task runs before the read,
  // as none may run between a key and the next one an operator or a test sends.
  const seen = await page.evaluate(async () => {
    const handle = document.querySelector<HTMLElement>('[data-testid="clip-timeline-in"]')!;
    handle.focus();
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true, cancelable: true }));
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    const box = document.querySelector<HTMLInputElement>('[data-testid="clip-trim-in"]')!.value;
    const mark = [...document.querySelectorAll('.pd-cue')].find((row) => row.textContent?.includes('GIORNO'))?.querySelector('[data-testid="cue-trim-mark"]');
    return { box, title: mark?.getAttribute('title') ?? null };
  });
  expect(seen).toEqual({ box: '0:01', title: 'Plays 0:01 to the end' });
});

test('a Bridge without the audio reader says so on the timeline, and the typed start and end still work', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page, PLAYS_EVERYTHING);
  await productionPage(page);
  await addClip(page);
  await page.getByTestId('clip-timeline-toggle').click();
  await expect(page.getByTestId('clip-timeline-problem')).toContainText('carries no audio reader');
  await page.getByTestId('clip-trim-in').fill('0:05');
  await page.getByTestId('clip-trim-in').press('Enter');
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('cue-trim-mark')).toHaveAttribute('title', 'Plays 0:05 to the end');
});

/** The level of every server cue in the record, in rundown order. */
async function storedLevels(page: Page): Promise<(number | null)[]> {
  await settleDurableWrites(page);
  return page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return (loadShows()[0].cues ?? []).filter((c) => c.source === 'playout').map((c) => c.playback?.levelDb ?? null);
  });
}

const NORMALIZES = { features: ['playback', 'sequence', 'image-fit', 'audio', 'gain-20'], capabilities: ['end', 'fade', 'trim', 'level', 'sequence', 'image-fit'] };

test('Normalize sets the level so the part airs at the target, and an older Bridge keeps a loud cue off air', async ({ page }) => {
  await seedSettings(page);
  // A Bridge with the audio reader but not gain-20: it would refuse a gain above +6 dB.
  await fakeBridge(page, { ...NORMALIZES, features: ['playback', 'sequence', 'image-fit', 'audio'] });
  await productionPage(page);
  await addClip(page);
  await expect(page.getByTestId('clip-normalize-unchecked')).toHaveText('Not yet checked on a real server');
  // The Bridge measures the part at -31.2 LUFS: +8.2 dB brings it to -23.
  await page.getByTestId('clip-normalize-run').click();
  await expect(page.getByTestId('clip-normalize-state')).toHaveText('Normalized to −23 LUFS');
  await expect(page.getByTestId('clip-level-value')).toHaveText('+8.2 dB');
  await expect(page.getByTestId('playout-take-blocked')).toHaveText('This cue plays at +8.2 dB. Update NoaCG Bridge to take it, or bring its level to +6 dB or less.');
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  // Moved by hand, the level stays where it is put and the result says it no longer describes it.
  const level = page.getByTestId('clip-level');
  await level.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('clip-level-value')).toHaveText('+7 dB');
  await expect(page.getByTestId('clip-normalize-state')).toHaveText('Measured for an earlier version of this cue. Normalize again.');
  expect(await storedLevels(page)).toEqual([7]);
});

test('a level moved while Normalize measures is kept, and a cancelled measurement changes nothing', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page, { ...NORMALIZES, holdAudio: true });
  await productionPage(page);
  await addClip(page);
  await page.getByTestId('clip-normalize-run').click();
  await expect(page.getByTestId('clip-normalize-run')).toHaveText('Measuring… 40%');
  const level = page.getByTestId('clip-level');
  await level.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('clip-level-value')).toHaveText('−1 dB');
  bridge.holdAudio = false;
  await expect(page.getByTestId('clip-normalize-state')).toHaveText('The cue changed while it was measured. Normalize again.');
  expect(await storedLevels(page)).toEqual([-1]);
  // Cancelled before the answer: the level stays where it was.
  bridge.holdAudio = true;
  await page.getByTestId('clip-normalize-run').click();
  await expect(page.getByTestId('clip-normalize-cancel')).toBeVisible();
  bridge.holdAudio = false;
  await page.getByTestId('clip-normalize-cancel').click();
  await expect(page.getByTestId('clip-normalize-run')).toHaveText('Normalize to −23 LUFS');
  expect(await storedLevels(page)).toEqual([-1]);
});

test('a normalized cue goes out with its gain, and a loud file is held at -1 dBTP and says so', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page, { ...NORMALIZES, measures: { '': { kind: 'measured', integrated: -31, truePeak: -4, seconds: 60, layout: 'stereo' } } });
  await productionPage(page);
  await addClip(page);
  await page.getByTestId('clip-normalize-run').click();
  await expect(page.getByTestId('clip-normalize-state')).toHaveText('Airs at −28 LUFS, peak limited (target −23 LUFS)');
  await expect(page.getByTestId('clip-level-value')).toHaveText('+3 dB');
  await page.getByTestId('verb-take').click();
  await expect.poll(() => (lastAction(bridge) as { playback?: { gain?: number } } | undefined)?.playback?.gain).toBeCloseTo(10 ** (3 / 20), 4);
  expect(bridge.audioJobs).toEqual([{ kind: 'measure', name: 'GIORNO' }]);
});

test('Normalize all sets every clip to the production target in one undo step, and keeps a level set by hand', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page, { ...NORMALIZES, measures: { '': { kind: 'measured', integrated: -31.2, truePeak: -30, seconds: 60, layout: 'stereo' } } });
  await productionPage(page);
  await addClip(page);
  await addClip(page);
  // The second cue's level is set by hand: a bed kept low on purpose.
  const level = page.getByTestId('clip-level');
  await level.focus();
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('clip-level-value')).toHaveText('−6 dB');
  expect(await storedLevels(page)).toEqual([null, -6]);

  await page.getByTestId('production-setup').click();
  // No agent without an account to allow it (docs/work-specs/agent-operation, AC-7).
  await expect(page.getByTestId('setup-agents')).toHaveCount(0);
  await expect(page.getByTestId('agent-bar')).toHaveCount(0);
  await page.getByTestId('setup-normalize').click();
  const dialog = page.getByTestId('normalize-all');
  await expect(dialog).toContainText('2 clip and audio cues. Not yet checked on a real server.');
  await expect(dialog.getByTestId('normalize-target')).toHaveValue('-23');
  await dialog.getByTestId('normalize-target').selectOption('-16');
  await expect(dialog.getByTestId('normalize-include-hand')).not.toBeChecked();
  await dialog.getByTestId('normalize-start').click();
  await expect(dialog.getByTestId('normalize-summary')).toContainText('1 cue set to −16 LUFS.');
  await expect(dialog.getByTestId('normalize-summary')).toContainText('Kept the level set by hand on GIORNO.');
  // The same file and part is read once.
  expect(bridge.audioJobs).toEqual([{ kind: 'measure', name: 'GIORNO' }]);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  expect(await storedLevels(page)).toEqual([15.2, -6]);
  const target = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows()[0].loudnessTarget ?? null;
  });
  expect(target).toBe(-16);

  // One undo brings every level back.
  await parkFocusOffControls(page);
  await settleDurableWrites(page);
  await page.keyboard.press('Control+z');
  await expect.poll(() => storedLevels(page)).toEqual([null, -6]);
});

test('an audio file plays on its own layer, 5, below the clips, and a still offers Hold only', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page, {
    ...PLAYS_EVERYTHING,
    media: [
      { name: 'GIORNO', kind: 'movie', frames: 1500, fps: 25 },
      { name: 'STING', kind: 'audio', frames: 75, fps: 25 },
      { name: 'LOGO', kind: 'still', frames: 0, fps: 0 },
    ],
  });
  await productionPage(page);
  await addClip(page, 'STING');
  const sting = page.locator('.pd-cue', { hasText: 'STING' });
  await expect(sting.getByRole('img', { name: 'Audio · 1-5' })).toBeVisible();
  await expect(sting.getByTestId('cue-layer')).toHaveText('1-5');
  await expect(page.getByTestId('playout-cue-editor')).toContainText('AUDIO');
  await addClip(page, 'GIORNO');
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('cue-layer')).toHaveText('1-10');
  await addClip(page, 'LOGO');
  await expect(page.getByTestId('clip-end-still')).toHaveText('Holds until Out');
  await expect(page.getByTestId('clip-end')).toHaveCount(0);
});

test('a sound or a video shows its fades, start, end and ending without opening anything, the row marks them, and a graphic shows none', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page, {
    ...PLAYS_EVERYTHING,
    media: [
      { name: 'GIORNO', kind: 'movie', frames: 1500, fps: 25 },
      { name: 'STING', kind: 'audio', frames: 750, fps: 25 },
    ],
  });
  await productionPage(page);
  const editor = page.getByTestId('playout-cue-editor');
  for (const name of ['STING', 'GIORNO']) {
    await addClip(page, name);
    for (const id of ['clip-end-hold', 'clip-end-clear', 'clip-end-loop', 'clip-fade-in-cut', 'clip-fade-in-seconds', 'clip-fade-out-long', 'clip-fade-out-seconds', 'clip-trim-in', 'clip-trim-out']) {
      await expect(editor.getByTestId(id), `${name}: ${id}`).toBeVisible();
    }
  }
  // A cue without fades or a trim wears no mark.
  const sting = page.locator('.pd-cue', { hasText: 'STING' });
  const giorno = page.locator('.pd-cue', { hasText: 'GIORNO' });
  await expect(sting.getByTestId('cue-fade-mark')).toHaveCount(0);
  await expect(sting.getByTestId('cue-trim-mark')).toHaveCount(0);
  // The video, trimmed: the row says what part plays.
  await editor.getByTestId('clip-trim-in').fill('0:05');
  await editor.getByTestId('clip-trim-out').fill('0:20');
  await editor.getByTestId('clip-trim-out').press('Enter');
  await expect(giorno.getByRole('img', { name: 'Plays 0:05 to 0:20' })).toBeVisible();
  await expect(giorno.getByTestId('cue-fade-mark')).toHaveCount(0);
  // The sound, faded out: the row says so, in the audio hue.
  await sting.getByTestId('select-cue').click();
  await editor.getByTestId('clip-fade-out-seconds').fill('3');
  await editor.getByTestId('clip-fade-out-seconds').press('Enter');
  await expect(sting.getByRole('img', { name: 'Fades out 3 s' })).toHaveText('◣');
  await expect(sting.getByTestId('cue-fade-mark')).toHaveCSS('color', 'rgb(94, 234, 212)');
  await expect(sting.getByTestId('cue-trim-mark')).toHaveCount(0);
  // A graphic has none of these controls.
  await page.locator('.pd-cue', { hasText: 'Hairline' }).getByTestId('select-cue').click();
  await expect(page.getByTestId('playout-cue-editor')).toHaveCount(0);
  for (const id of ['clip-settings', 'clip-fade', 'clip-part', 'clip-trim-in']) await expect(page.getByTestId(id)).toHaveCount(0);
});

test('a cue with a setting an old Bridge cannot play is not taken, and says why; a legacy cue still goes as it did', async ({ page }) => {
  // docs/CLIP_PLAYBACK_PLAN.md §18 case 12: a 0.4 Bridge would drop the fade and play the clip the
  // old way. The page never sends it: Take is off, with the reason and the way out.
  await seedSettings(page);
  const bridge = await fakeBridge(page);
  await productionPage(page);
  await addClip(page);
  // Set as a newer Bridge's studio would have left it: the controls cannot add it on this one.
  await expect(page.getByTestId('clip-fade-in-short')).toBeDisabled();
  await expect(page.getByTestId('clip-fade-in-short')).toHaveAttribute('title', 'Update NoaCG Bridge to set this.');
  await evaluateInPage(page, async () => {
    const { loadShows, setCuePlayback } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    const cue = (show.cues ?? []).find((c) => c.source === 'playout')!;
    setCuePlayback(show.id, cue.id, { end: 'clear', fadeOut: 'short' });
  });
  await settleDurableWrites(page);
  await page.reload();
  await page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('select-cue').click();
  const why = 'This cue clears at its end and fades. Update NoaCG Bridge to take it, or set it to Hold and set its fades to Cut.';
  await expect(page.getByTestId('playout-take-blocked')).toHaveText(why);
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await expect(page.getByTestId('verb-take')).toHaveAttribute('title', why);
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await page.waitForTimeout(300);
  expect(bridge.actions).toEqual([]);
  // Going back to the defaults is always offered, and the cue is takeable again, exactly the old way.
  await page.getByTestId('clip-end-hold').click();
  await page.getByTestId('clip-fade-out-cut').click();
  await expect(page.getByTestId('playout-take-blocked')).toHaveCount(0);
  await page.getByTestId('verb-take').click();
  await expect.poll(() => lastAction(bridge)).toEqual({ verb: 'take', item: { kind: 'media', name: 'GIORNO' }, slot: { adapter: 'casparcg', channel: 1, layer: 10 } });
});

test('a cue on air that the Bridge can no longer take still comes OFF by SPACE, and is never re-taken the old way', async ({ page }) => {
  // The Bridge in front of the server changes mid-show (an older one started): the cue on air has a
  // fade it cannot play. Re-take would send it the old way, so it does not; taking it off is not
  // held up by it.
  await seedSettings(page);
  const bridge = await fakeBridge(page, { ...PLAYS_EVERYTHING });
  await productionPage(page);
  await addClip(page);
  await page.getByTestId('clip-fade-in-short').click();
  await page.getByTestId('verb-take').click();
  const cue = page.locator('.pd-cue', { hasText: 'GIORNO' });
  await expect(cue).toContainText('ON AIR');
  const sent = bridge.actions.length;
  delete bridge.features;
  delete bridge.capabilities;
  await expect(page.getByTestId('playout-take-blocked')).toBeVisible({ timeout: 10_000 });
  await parkFocusOffControls(page);
  await page.keyboard.press('r');
  await expect(page.getByTestId('production-note')).toContainText('Take was not sent: This cue fades.');
  expect(bridge.actions.length).toBe(sent);
  await page.keyboard.press(' ');
  await expect(cue).not.toContainText('ON AIR');
  expect(bridge.actions.slice(sent)).toEqual([{ verb: 'out', slot: { adapter: 'casparcg', channel: 1, layer: 10 }, item: { kind: 'media', name: 'GIORNO' } }]);
});

test('a server that cannot do a setting has it off, named by its version', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page, { features: ['playback', 'sequence'], capabilities: ['end'], serverVersion: '2.2.0 fake Dev' });
  await productionPage(page);
  await addClip(page);
  await expect(page.getByTestId('clip-end-clear')).toBeEnabled();
  await expect(page.getByTestId('clip-fade-in-long')).toBeDisabled();
  await expect(page.getByTestId('clip-fade-in-long')).toHaveAttribute('title', 'CasparCG 2.2.0 cannot do this.');
  await expect(page.getByTestId('clip-level')).toBeDisabled();
});

test('THE LOOP RULE: an older build\'s Loop box still reaches cues nobody chose an ending for here, and never overrules one', async ({ page }) => {
  // docs/CLIP_PLAYBACK_PLAN.md §7 and §18 case 23, with edits made through the SHIPPED function
  // an older build calls (`setPlayoutItemLoop`), not only its reader.
  await seedSettings(page);
  const bridge = await fakeBridge(page);
  await productionPage(page);
  await addClip(page);
  // A second cue over the same file: one server file is one item, shared by its cues.
  await addClip(page);
  const rows = page.locator('.pd-cue', { hasText: 'GIORNO' });
  await expect(rows).toHaveCount(2);
  const oldBuildLoop = (on: boolean) =>
    evaluateInPage(
      page,
      async (loop) => {
        const { loadShows, setPlayoutItemLoop } = await __noacgImport('/src/model/shows.ts');
        const show = loadShows()[0];
        setPlayoutItemLoop(show.id, show.playoutItems![0].id, loop);
      },
      on,
    ).then(() => settleDurableWrites(page));
  /** Take a row, see what went out, and take it off again, so the next Take is a take. */
  const takeRow = async (i: number, sent: unknown) => {
    await rows.nth(i).getByTestId('select-cue').click();
    await page.getByTestId('verb-take').click();
    await expect(rows.nth(i)).toContainText('ON AIR');
    await expect.poll(() => lastAction(bridge)).toMatchObject(sent as object);
    expect(lastAction(bridge)).toEqual(sent);
    await page.getByTestId('verb-out').click();
    await expect(rows.nth(i)).not.toContainText('ON AIR');
  };
  const GIORNO = { verb: 'take', item: { kind: 'media', name: 'GIORNO' }, slot: { adapter: 'casparcg', channel: 1, layer: 10 } };

  // The older build turns Loop on: both cues, neither of which has an ending of its own, loop.
  await oldBuildLoop(true);
  await page.reload();
  await expect(rows.nth(0).getByRole('img', { name: 'Loops until Out' })).toBeVisible();
  await expect(rows.nth(1).getByRole('img', { name: 'Loops until Out' })).toBeVisible();
  await takeRow(0, { ...GIORNO, loop: true });

  // This build sets the first cue to Hold: that cue holds, the other still follows the old flag.
  await page.getByTestId('clip-end-hold').click();
  await expect(rows.nth(0).getByRole('img', { name: 'Loops until Out' })).toHaveCount(0);
  await expect(rows.nth(1).getByRole('img', { name: 'Loops until Out' })).toBeVisible();
  await takeRow(0, GIORNO);
  await takeRow(1, { ...GIORNO, loop: true });

  // The older build ticks Loop again: it cannot re-enable the loop this build turned off.
  await settleDurableWrites(page);
  await oldBuildLoop(true);
  await page.reload();
  await expect(rows.nth(0).getByRole('img', { name: 'Loops until Out' })).toHaveCount(0);
  await takeRow(0, GIORNO);
  // ...and it turns it off for the cue that never had an ending chosen here.
  await oldBuildLoop(false);
  await page.reload();
  await expect(rows.nth(1).getByRole('img', { name: 'Loops until Out' })).toHaveCount(0);

  // Once every cue of the item has its own ending the old flag is read by nothing, and it goes.
  await oldBuildLoop(true);
  await page.reload();
  await rows.nth(1).getByTestId('select-cue').click();
  await page.getByTestId('clip-end-loop').click();
  await settleDurableWrites(page);
  const item = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return 'loop' in loadShows()[0].playoutItems![0];
  });
  expect(item).toBe(false);
});

test('a server template takes the next free layer, carries its typed fields as JSON data, and Update, Next and Out follow', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page);
  await productionPage(page);

  await page.getByTestId('add-from-server').click();
  // A template NoaCG did not make: the field ids are typed once, beside the name.
  await page.getByTestId('picker-field-ids').fill('f0, f1');
  await (await pickerFile(page, 'HOUSE_STRAP/HOUSE_STRAP')).getByTestId('picker-add').click();
  await selectAddedCue(page, 'HOUSE_STRAP/HOUSE_STRAP');

  const cue = page.locator('.pd-cue', { hasText: 'HOUSE_STRAP' });
  await expect(cue.getByRole('img', { name: 'Server template · 1-21' })).toBeVisible();
  // The production's own graphic holds 20, so the template took the next free one.
  await expect(cue.getByTestId('cue-layer')).toHaveText('1-21');
  const editor = page.getByTestId('playout-cue-editor');
  await expect(editor).toContainText('SERVER TEMPLATE');
  await expect(editor.getByTestId('cue-field-f0')).toBeVisible();
  await editor.getByTestId('cue-field-f0').fill('Anna Andersson');

  await page.getByTestId('verb-take').click();
  await expect(cue).toContainText('ON AIR');
  await expect.poll(() => lastAction(bridge)).toEqual({
    verb: 'take',
    item: { kind: 'template', name: 'HOUSE_STRAP/HOUSE_STRAP' },
    slot: { adapter: 'casparcg', channel: 1, layer: 21 },
    data: { f0: 'Anna Andersson', f1: '' },
  });

  await editor.getByTestId('cue-field-f1').fill('Presenter');
  await page.getByTestId('verb-update').click();
  await expect.poll(() => lastAction(bridge)).toEqual({
    verb: 'update',
    slot: { adapter: 'casparcg', channel: 1, layer: 21 },
    data: { f0: 'Anna Andersson', f1: 'Presenter' },
  });
  await page.getByTestId('verb-next').click();
  await expect.poll(() => lastAction(bridge)).toMatchObject({ verb: 'next', slot: { layer: 21 } });
  // Out on a template names the item, so the Bridge plays its exit through the CG layer.
  await page.getByTestId('verb-out').click();
  await expect.poll(() => lastAction(bridge)).toEqual({
    verb: 'out',
    slot: { adapter: 'casparcg', channel: 1, layer: 21 },
    item: { kind: 'template', name: 'HOUSE_STRAP/HOUSE_STRAP' },
  });
  await expect(cue).not.toContainText('ON AIR');

  // A field added later reaches the cue editor at once.
  await editor.getByTestId('playout-add-field').fill('f2');
  await editor.getByTestId('playout-add-field-go').click();
  await expect(editor.getByTestId('cue-field-f2')).toBeVisible();
});

test('From OBS... adds a NoaCG graphic already in OBS as a cue on its source, and Take, Update, Next and Out go to that source', async ({ page }, info) => {
  await seedSettings(page, { obs: { scene: 'Game' } });
  const obs = { graphics: [{ name: 'Hairline', label: 'Strap' }, { name: 'Score', label: 'Score (another scene)' }], scene: ['Strap', 'NoaCG evening-news'], actions: [] as unknown[], hidden: [] as string[], closed: false, offProgram: false };
  const bridge = await fakeBridge(page, { obs });
  await productionPage(page, { saved: true });

  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-add-from-obs').click();
  // Only the graphics in the studio's scene, one row per source, its fields known from the library.
  await expect(page.getByTestId('picker-row')).toHaveCount(1);
  const row = page.locator('[data-testid="picker-row"][data-source="Strap"]');
  await expect(row).toContainText('Hairline · fields known from your library');
  await page.screenshot({ path: info.outputPath('obs-picker.png') });
  await row.getByTestId('picker-add').click();
  await expect(page.getByTestId('picker-added')).toHaveText('Added 1 cue');
  await page.getByTestId('picker-done').click();

  const saved = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find(s => s.name === 'Evening News')!;
    const item = (show.playoutItems ?? []).find(i => i.adapter === 'obs')!;
    return { item, cueId: show.cues!.find(c => c.sourceId === item.id)!.id };
  });
  expect(saved.item).toMatchObject({ adapter: 'obs', kind: 'template', name: 'Hairline', layer: 0, obs: { scene: 'Game', source: 'Strap' } });
  expect(saved.item).not.toHaveProperty('channel');
  const field = saved.item.fields![0].field;

  const cue = page.getByTestId('cue-' + saved.cueId);
  await cue.getByTestId('select-cue').click();
  await expect(page.getByTestId('playout-cue-where')).toContainText('Game / Strap');
  await expect(page.getByTestId('verb-target')).toHaveText('To: OBS Game / Strap');
  await expect(page.getByTestId('playout-channel')).toHaveCount(0);
  await expect(page.getByTestId('playout-layer')).toHaveCount(0);
  const editor = page.getByTestId('playout-cue-editor');
  await editor.getByTestId(`cue-field-${field}`).fill('Anna Andersson');

  const slot = { adapter: 'obs', scene: 'Game', source: 'Strap' };
  const item = { kind: 'template', name: 'Hairline' };
  await page.getByTestId('verb-take').click();
  await expect(cue).toContainText('ON AIR');
  await expect.poll(() => obs.actions.at(-1)).toMatchObject({ verb: 'take', item, slot, data: { [field]: 'Anna Andersson' }, cueId: saved.cueId });
  await editor.getByTestId(`cue-field-${field}`).fill('Bo Berg');
  await page.getByTestId('verb-update').click();
  await expect.poll(() => obs.actions.at(-1)).toEqual({ verb: 'update', slot, data: expect.objectContaining({ [field]: 'Bo Berg' }) });
  await page.getByTestId('verb-next').click();
  await expect.poll(() => obs.actions.at(-1)).toEqual({ verb: 'next', slot, item });
  // ON AIR follows OBS: hidden by hand or with OBS closed it goes, shown again it is back, and
  // nothing is sent for either (#3194).
  obs.hidden = ['Strap'];
  await expect(cue).not.toContainText('ON AIR');
  await page.screenshot({ path: info.outputPath('obs-hidden.png') });
  obs.hidden = [];
  await expect(cue).toContainText('ON AIR');
  obs.closed = true;
  await expect(cue).not.toContainText('ON AIR');
  obs.closed = false;
  await expect(cue).toContainText('ON AIR');
  // Another scene on program: the row says so instead, and Out still reaches the cue.
  obs.offProgram = true;
  await expect(cue.getByTestId('cue-off-program')).toHaveText('Scene not on program');
  // Grey dashes: red ones would say it is in PROGRAM (#4552).
  await expect(cue).toHaveClass(/up-off/);
  await expect(cue).toHaveCSS('border-top-style', 'dashed');
  await expect(cue).not.toHaveCSS('border-top-color', 'rgb(239, 68, 68)');
  await expect(cue).not.toContainText('ON AIR');
  await expect(editor).not.toContainText('ON AIR');
  await expect(page.getByTestId('playout-on-air')).toHaveCount(0);
  await expect(page.getByTestId('verb-out')).toBeEnabled();
  await page.screenshot({ path: info.outputPath('obs-off-program.png') });
  obs.offProgram = false;
  await expect(cue).toContainText('ON AIR');
  expect(obs.actions).toHaveLength(3);
  await page.getByTestId('verb-out').click();
  await expect.poll(() => obs.actions.at(-1)).toEqual({ verb: 'out', slot, item });
  await expect(cue).not.toContainText('ON AIR');
  expect(obs.actions).toHaveLength(4);
  // All out stops a cue hidden in OBS too, so showing its source again does not bring it back.
  await page.getByTestId('verb-take').click();
  await expect(cue).toContainText('ON AIR');
  obs.hidden = ['Strap'];
  await expect(cue).not.toContainText('ON AIR');
  await page.getByTestId('verb-out-all').click();
  await expect.poll(() => obs.actions.at(-1)).toEqual({ verb: 'out', slot, item });
  expect(obs.actions).toHaveLength(6);
  // Pressed while a Take is still being answered, All out takes its source off once (#4694).
  obs.hidden = [];
  const answer = Promise.withResolvers<void>();
  const taken = Promise.withResolvers<void>();
  await page.route(BRIDGE + '/act', async (route) => {
    if (route.request().method() === 'POST') {
      taken.resolve();
      // One source's actions run in the order they came, as in the Bridge.
      await answer.promise;
    }
    await route.fallback();
  });
  await takeSettled(page); // hidden in OBS, it turned the button
  await page.getByTestId('verb-take').click();
  await taken.promise;
  await page.getByTestId('verb-out-all').click();
  answer.resolve();
  await expect.poll(() => obs.actions.slice(6)).toMatchObject([{ verb: 'take', slot }, { verb: 'out', slot }]);
  await expect(page.getByTestId('production-note')).toContainText('All out was pressed after it');
  await expect(cue).not.toContainText('ON AIR');
  await expect(page.getByTestId('verb-out-all')).toBeDisabled();
  expect(obs.actions).toHaveLength(8);
  // Nothing of it went to CasparCG.
  expect(bridge.actions).toEqual([]);
  // Deleted while its scene is not on program, no viewer loses anything, so nothing is asked, unless its
  // Out does not go through: with its row gone, nothing would say it is there (#4924).
  await takeSettled(page);
  await page.getByTestId('verb-take').click();
  await expect(cue).toContainText('ON AIR');
  obs.offProgram = true;
  await expect(cue.getByTestId('cue-off-program')).toBeVisible();
  await page.route(BRIDGE + '/act', (route) => (route.request().method() === 'POST'
    ? route.fulfill({ json: { ok: false, v: 2, error: { hop: 'target', code: 'refused', detail: 'OBS refused the command.' } }, headers: { 'access-control-allow-origin': '*' } })
    : route.fallback()), { times: 1 });
  const remove = async () => {
    await cue.getByTestId('cue-menu').click();
    await page.getByTestId('delete-cue').click();
  };
  await remove();
  await expect(page.getByTestId('removal-ask')).toContainText('Out did not go through.');
  await expect(cue).toHaveCount(1);
  await page.getByTestId('removal-no').click();
  await remove();
  await expect(cue).toHaveCount(0);
  await expect(page.getByTestId('removal-ask')).toHaveCount(0);
  expect(obs.actions.at(-1)).toMatchObject({ verb: 'out', slot });
});

test('a template NoaCG exported brings its own fields, matched by the export slug', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page);
  await productionPage(page, { saved: true });
  await page.getByTestId('add-from-server').click();
  const row = page.locator('[data-testid="picker-row"][data-name="HAIRLINE"]');
  await expect(row).toContainText('fields known from your library');
  await row.getByTestId('picker-add').click();
  await selectAddedCue(page, 'HAIRLINE');
  const editor = page.getByTestId('playout-cue-editor');
  // The graphic's own field titles, not bare ids.
  await expect(editor.getByTestId('playout-cue-fields')).toContainText('F0 · ');
  await expect(editor.locator('.field-row')).not.toHaveCount(1);
});

test('the server that cannot list says so, and a typed name still makes a cue', async ({ page }) => {
  await seedSettings(page);
  const bridge = await fakeBridge(page, { scannerDown: true });
  await productionPage(page);
  await page.getByTestId('add-from-server').click();
  const error = page.getByTestId('picker-error');
  await expect(error).toHaveAttribute('data-state', 'scanner');
  await expect(error).toContainText('media scanner is not running');
  await expect(page.getByTestId('picker-row')).toHaveCount(0);
  await page.getByTestId('picker-typed').fill('NEW1/POWER_CLOCK');
  await page.getByTestId('picker-add-typed').click();
  await selectAddedCue(page, 'NEW1/POWER_CLOCK');
  await expect(page.locator('.pd-cue', { hasText: 'POWER_CLOCK' })).toHaveCount(1);
  await page.getByTestId('verb-take').click();
  await expect.poll(() => lastAction(bridge)).toMatchObject({ verb: 'take', item: { kind: 'template', name: 'NEW1/POWER_CLOCK' } });
});

test('with no Bridge running a server cue cannot be taken, and the editor names the hop', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page);
  await productionPage(page);
  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-media').click();
  await page.getByTestId('picker-row').first().getByTestId('picker-add').click();
  await selectAddedCue(page, 'GIORNO');
  await expect(page.getByTestId('playout-cue-status')).toHaveAttribute('data-state', 'ok');

  // The Bridge goes away mid-show: the next poll says so, and Take stays quiet rather than
  // sending a command that will fail.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await fakeBridge(page, { missing: true });
  await expect(page.getByTestId('playout-cue-status')).toHaveAttribute('data-state', 'bridge', { timeout: 15_000 });
  await expect(page.getByTestId('playout-cue-status')).toContainText('Start NoaCG Bridge');
  await expect(page.getByTestId('verb-take')).toBeDisabled();
});

test('a server cue and its item are removed together, and survive a reload as part of the record', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page);
  await productionPage(page);
  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-media').click();
  await page.getByTestId('picker-row').first().getByTestId('picker-add').click();
  await selectAddedCue(page, 'GIORNO');
  const cue = page.locator('.pd-cue', { hasText: 'GIORNO' });
  await expect(cue).toHaveCount(1);

  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' })).toHaveCount(1);

  await page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('cue-menu').click();
  await page.getByTestId('delete-cue').click();
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' })).toHaveCount(0);
  const items = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows()[0].playoutItems ?? [];
  });
  expect(items).toEqual([]);
});

test('one rundown cues a template on the graphics channel and a clip on the insert channel, any cue can move, and All out clears both', async ({ page }) => {
  await seedSettings(page, TWO_CHANNELS);
  const bridge = await fakeBridge(page);
  await productionPage(page);

  // A server template: the NoaCG output's channel, stored as its number, on a layer above the output.
  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-field-ids').fill('f0');
  await (await pickerFile(page, 'HOUSE_STRAP/HOUSE_STRAP')).getByTestId('picker-add').click();
  await selectAddedCue(page, 'HOUSE_STRAP/HOUSE_STRAP');
  const strap = page.locator('.pd-cue', { hasText: 'HOUSE_STRAP' });
  await expect(strap.getByTestId('cue-layer')).toHaveText('1-21');
  const editor = page.getByTestId('playout-cue-editor');
  await expect(editor.getByTestId('playout-channel')).toHaveValue('1');
  await expect(editor.getByTestId('playout-channel').locator('option:checked')).toHaveText('1 · Graphics');
  // Picked from the named channels, never typed.
  await expect(editor.getByTestId('playout-channel').locator('option')).toHaveText(['1 · Graphics', '2 · Inserts']);

  // A clip from the same server: the insert channel, on the clip layer.
  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-media').click();
  await page.locator('[data-testid="picker-row"][data-name="GIORNO"]').getByTestId('picker-add').click();
  await selectAddedCue(page, 'GIORNO');
  const clip = page.locator('.pd-cue', { hasText: 'GIORNO' });
  await expect(clip.getByTestId('cue-layer')).toHaveText('2-10');
  // A clip shows its channel and layer beside its note, as a template does, with nothing to open
  // first (owner, 2026-10-01: moving a clip to another channel is as easy as another layer).
  await expect(editor.getByTestId('playout-channel')).toBeVisible();
  await expect(editor.getByTestId('playout-channel')).toHaveValue('2');
  await expect(editor.getByTestId('playout-layer')).toHaveValue('10');
  await expect(editor.getByTestId('playout-cue-where')).toContainText('2-10');
  const stored = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return (loadShows()[0].playoutItems ?? []).map((i) => ({ name: i.name, channel: i.channel ?? null }));
  });
  expect(stored).toEqual([
    { name: 'HOUSE_STRAP/HOUSE_STRAP', channel: 1 },
    { name: 'GIORNO', channel: 2 },
  ]);

  // Both taken from the one rundown, each on its own channel.
  await strap.getByTestId('select-cue').click();
  await page.getByTestId('verb-take').click();
  await expect(strap).toContainText('ON AIR');
  await expect.poll(() => lastAction(bridge)).toMatchObject({ verb: 'take', slot: { channel: 1, layer: 21 } });
  await clip.getByTestId('select-cue').click();
  await page.getByTestId('verb-take').click();
  await expect(clip).toContainText('ON AIR');
  await expect.poll(() => lastAction(bridge)).toEqual({
    verb: 'take',
    item: { kind: 'media', name: 'GIORNO' },
    slot: { adapter: 'casparcg', channel: 2, layer: 10 },
  });
  await expect(page.getByTestId('production-note')).toContainText('✓ Take: GIORNO on 2-10');
  await expect(page.getByTestId('playout-on-air')).toContainText('(1-21)');
  await expect(page.getByTestId('playout-on-air')).toContainText('(2-10)');

  // The override, on a cue that is ON AIR: the pick moves the cue for its NEXT take, and Out
  // still reaches 1-21 where it actually is, so nothing is stranded on the old channel.
  await strap.getByTestId('select-cue').click();
  await editor.getByTestId('playout-channel').selectOption('2');
  await expect(strap.getByTestId('cue-layer')).toHaveText('2-21');
  await page.getByTestId('verb-out').click();
  await expect.poll(() => lastAction(bridge)).toMatchObject({ verb: 'out', slot: { channel: 1, layer: 21 } });
  await expect(strap).not.toContainText('ON AIR');
  await page.getByTestId('verb-take').click();
  await expect.poll(() => lastAction(bridge)).toMatchObject({ verb: 'take', slot: { channel: 2, layer: 21 } });
  await expect(strap).toContainText('ON AIR');

  // Moved back while on air and RE-TAKEN with no Out between: the copy on 2-21 comes off
  // first, so the move never leaves a second strap stranded on the old channel.
  await editor.getByTestId('playout-channel').selectOption('1');
  const mark = bridge.actions.length;
  await page.getByTestId('verb-retake').click();
  await expect.poll(() => bridge.actions.length - mark).toBe(2);
  expect(bridge.actions.slice(mark)).toMatchObject([
    { verb: 'out', slot: { channel: 2, layer: 21 }, item: { kind: 'template', name: 'HOUSE_STRAP/HOUSE_STRAP' } },
    { verb: 'take', slot: { channel: 1, layer: 21 } },
  ]);
  await expect(strap).toContainText('ON AIR');

  // All out: one Out per cue this rundown has up, each on the slot it went to, and nothing else
  // - no channel-wide CLEAR that would take another client's layers with it.
  const before = bridge.actions.length;
  await page.getByTestId('verb-out-all').click();
  await expect(strap).not.toContainText('ON AIR');
  await expect(clip).not.toContainText('ON AIR');
  await expect.poll(() => bridge.actions.length - before).toBe(2);
  const outs = bridge.actions.slice(before) as { verb: string; slot: { channel: number; layer: number } }[];
  expect(outs.map((a) => `${a.verb} ${a.slot.channel}-${a.slot.layer}`).sort()).toEqual(['out 1-21', 'out 2-10']);
  await expect(page.getByTestId('playout-on-air')).toHaveCount(0);

  // The hosted control page is told the same address: the published payload carries each server
  // cue's channel and its name, and survives the reader the hosted page uses.
  const published = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { buildOutputPayload, readOutputPayload } = await __noacgImport('/src/control/hostedControl.ts');
    const payload = readOutputPayload(JSON.parse(JSON.stringify(await buildOutputPayload(loadShows()[0]))));
    return (payload?.playoutCues ?? []).map((c) => ({ name: c.name, channel: c.channel, channelName: c.channelName, layer: c.layer }));
  });
  expect(published).toEqual([
    { name: 'HOUSE_STRAP/HOUSE_STRAP', channel: 1, channelName: 'Graphics', layer: 21 },
    { name: 'GIORNO', channel: 2, channelName: 'Inserts', layer: 10 },
  ]);
});

test('nothing replaces the NoaCG output: a server item on its slot is refused with the reason, and a new template never defaults there', async ({ page }) => {
  // The output on 1-21, so the template's usual default (the layer after the pool graphic's 20) is
  // exactly the output's slot.
  await seedSettings(page, { ...TWO_CHANNELS, layer: 21 });
  const bridge = await fakeBridge(page);
  await productionPage(page);

  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-field-ids').fill('f0');
  await (await pickerFile(page, 'HOUSE_STRAP/HOUSE_STRAP')).getByTestId('picker-add').click();
  await selectAddedCue(page, 'HOUSE_STRAP/HOUSE_STRAP');
  const strap = page.locator('.pd-cue', { hasText: 'HOUSE_STRAP' });
  await expect(strap.getByTestId('cue-layer')).toHaveText('1-22');

  // A clip moved onto the output's slot: the editor says why Take is off, and Take sends nothing.
  await addClip(page);
  const clip = page.locator('.pd-cue', { hasText: 'GIORNO' });
  const editor = page.getByTestId('playout-cue-editor');
  await editor.getByTestId('playout-channel').selectOption('1');
  await editor.getByTestId('playout-layer').fill('21');
  await expect(clip.getByTestId('cue-layer')).toHaveText('1-21');
  const reason = 'Layer 21 on Channel 1 is the NoaCG output. Choose another layer for this.';
  await expect(editor.getByTestId('playout-take-blocked')).toHaveText(reason);
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await expect(page.getByTestId('verb-take')).toHaveAttribute('title', reason);
  expect(bridge.actions).toEqual([]);

  // One layer above the output is the operator's to use: it plays over the graphics.
  await editor.getByTestId('playout-layer').fill('22');
  await expect(editor.getByTestId('playout-take-blocked')).toHaveCount(0);
  await page.getByTestId('verb-take').click();
  await expect.poll(() => lastAction(bridge)).toMatchObject({ verb: 'take', slot: { channel: 1, layer: 22 } });
});

test('a take on a slot another cue holds replaces it, and a channel the studio does not name stays listed as itself', async ({ page }) => {
  await seedSettings(page, TWO_CHANNELS);
  const bridge = await fakeBridge(page, PLAYS_EVERYTHING);
  await productionPage(page);
  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-media').click();
  await page.locator('[data-testid="picker-row"][data-name="GIORNO"]').getByTestId('picker-add').click();
  await selectAddedCue(page, 'GIORNO');
  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-media').click();
  await page.locator('[data-testid="picker-row"][data-name="JÄÄKIEKKO"]').getByTestId('picker-add').click();
  await selectAddedCue(page, 'JÄÄKIEKKO');
  const giorno = page.locator('.pd-cue', { hasText: 'GIORNO' });
  const still = page.locator('.pd-cue', { hasText: 'JÄÄKIEKKO' });

  // Both clips share 2-10: taking the second replaces the first on the server, so the first
  // row stops saying ON AIR and All out sends one Out, not two.
  await giorno.getByTestId('select-cue').click();
  await page.getByTestId('verb-take').click();
  await expect(giorno).toContainText('ON AIR');
  await still.getByTestId('select-cue').click();
  await page.getByTestId('verb-take').click();
  await expect(still).toContainText('ON AIR');
  await expect(giorno).not.toContainText('ON AIR');
  const before = bridge.actions.length;
  await page.getByTestId('verb-out-all').click();
  await expect(still).not.toContainText('ON AIR');
  await expect.poll(() => bridge.actions.length - before).toBe(1);
  expect(bridge.actions[before]).toMatchObject({ verb: 'out', slot: { channel: 2, layer: 10 } });

  // A production made in a studio with a channel 5 opens here with that cue still on 5.
  await page.evaluate(async () => {
    const { loadShows, setPlayoutItemChannel } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    setPlayoutItemChannel(show.id, show.playoutItems![0].id, 5);
    // Landed, not just accepted, before the reload below reads it back.
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    await commitDurableWrites();
  });
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('select-cue').click();
  const pick = page.getByTestId('playout-cue-editor').getByTestId('playout-channel');
  await expect(pick).toHaveValue('5');
  await expect(pick.locator('option:checked')).toHaveText('5 · not in Settings');
  await expect(page.locator('.pd-cue', { hasText: 'GIORNO' }).getByTestId('cue-layer')).toHaveText('5-10');
});

// CHARACTERISATION (docs/CLIP_PLAYBACK_PLAN.md §10, phase 0): today's exact wire for every verb on
// a server clip and a server template, pinned before the production page is split, so the moved
// code can be held to it byte for byte. It also pins the one behaviour phase 2 will change on
// purpose: what is up on the server is PAGE MEMORY, so a reload forgets it and sends nothing.
test('every verb sends the same action after a drag reorder and after a reload, and a reload forgets what is up', async ({ page }) => {
  await seedSettings(page, TWO_CHANNELS);
  const bridge = await fakeBridge(page);
  await productionPage(page);
  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-field-ids').fill('f0');
  await (await pickerFile(page, 'HOUSE_STRAP/HOUSE_STRAP')).getByTestId('picker-add').click();
  await selectAddedCue(page, 'HOUSE_STRAP/HOUSE_STRAP');
  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-media').click();
  await page.locator('[data-testid="picker-row"][data-name="GIORNO"]').getByTestId('picker-add').click();
  await selectAddedCue(page, 'GIORNO');
  await page.keyboard.press('Escape');

  // The drag: the clip, dropped on the first row, moves to the top of the rundown.
  const rows = page.getByTestId('cue-list').locator('.pd-cue');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2)).toContainText('GIORNO');
  await rows.nth(2).dragTo(rows.nth(0));
  await expect(rows.nth(0)).toContainText('GIORNO');
  await expect(rows.nth(1)).toContainText('Hairline');
  await expect(rows.nth(2)).toContainText('HOUSE_STRAP');
  const clip = page.locator('.pd-cue', { hasText: 'GIORNO' });
  const strap = page.locator('.pd-cue', { hasText: 'HOUSE_STRAP' });
  const CLIP_SLOT = { adapter: 'casparcg', channel: 2, layer: 10 };
  const STRAP_SLOT = { adapter: 'casparcg', channel: 1, layer: 21 };
  const CLIP_ITEM = { kind: 'media', name: 'GIORNO' };
  const STRAP_ITEM = { kind: 'template', name: 'HOUSE_STRAP/HOUSE_STRAP' };

  // The clip: Take, Pause, Resume, Out - one action each, exactly these.
  await clip.getByTestId('select-cue').click();
  let mark = bridge.actions.length;
  await page.getByTestId('verb-take').click();
  await expect(clip).toContainText('ON AIR');
  await page.getByTestId('playout-pause').click();
  await page.getByTestId('playout-resume').click();
  await page.getByTestId('verb-out').click();
  await expect(clip).not.toContainText('ON AIR');
  await expect.poll(() => bridge.actions.length - mark).toBe(4);
  expect(bridge.actions.slice(mark)).toEqual([
    { verb: 'take', item: CLIP_ITEM, slot: CLIP_SLOT },
    { verb: 'pause', slot: CLIP_SLOT, item: CLIP_ITEM },
    { verb: 'resume', slot: CLIP_SLOT, item: CLIP_ITEM },
    { verb: 'out', slot: CLIP_SLOT, item: CLIP_ITEM },
  ]);

  // The template: Take with its data, Update, Next, Out.
  await strap.getByTestId('select-cue').click();
  await page.getByTestId('playout-cue-editor').getByTestId('cue-field-f0').fill('Anna');
  mark = bridge.actions.length;
  await page.getByTestId('verb-take').click();
  await expect(strap).toContainText('ON AIR');
  await page.getByTestId('playout-cue-editor').getByTestId('cue-field-f0').fill('Ben');
  await page.getByTestId('verb-update').click();
  await page.getByTestId('verb-next').click();
  await page.getByTestId('verb-out').click();
  await expect(strap).not.toContainText('ON AIR');
  await expect.poll(() => bridge.actions.length - mark).toBe(4);
  expect(bridge.actions.slice(mark)).toEqual([
    { verb: 'take', item: STRAP_ITEM, slot: STRAP_SLOT, data: { f0: 'Anna' } },
    { verb: 'update', slot: STRAP_SLOT, data: { f0: 'Ben' } },
    { verb: 'next', slot: STRAP_SLOT, item: STRAP_ITEM },
    { verb: 'out', slot: STRAP_SLOT, item: STRAP_ITEM },
  ]);

  // Up again, then a reload. The order is the record's; what is on the server is not.
  await clip.getByTestId('select-cue').click();
  await page.getByTestId('verb-take').click();
  await expect(clip).toContainText('ON AIR');
  await expect(page.getByTestId('verb-out-all')).toBeEnabled();
  mark = bridge.actions.length;
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(rows.nth(0)).toContainText('GIORNO');
  await expect(rows.nth(2)).toContainText('HOUSE_STRAP');
  await expect(clip).not.toContainText('ON AIR');
  await expect(page.getByTestId('playout-on-air')).toHaveCount(0);
  await expect(page.getByTestId('verb-out-all')).toBeDisabled();
  await clip.getByTestId('select-cue').click();
  await expect(page.getByTestId('playout-cue-status')).toHaveAttribute('data-state', 'ok');
  await expect(page.getByTestId('verb-out')).toBeDisabled();
  await expect(page.getByTestId('playout-clip-transport')).toHaveCount(0);
  expect(bridge.actions.length - mark, 'a reload sends nothing to the server').toBe(0);

  // …and the same Take, byte for byte.
  await page.getByTestId('verb-take').click();
  await expect(clip).toContainText('ON AIR');
  await expect.poll(() => bridge.actions.length - mark).toBe(1);
  expect(lastAction(bridge)).toEqual({ verb: 'take', item: CLIP_ITEM, slot: CLIP_SLOT });
});

test('a re-take onto a channel the server refuses leaves nothing marked ON AIR, since the old copy already came off', async ({ page }) => {
  await seedSettings(page, TWO_CHANNELS);
  const bridge = await fakeBridge(page, { refuseTakeOnChannel: 2 });
  await productionPage(page);
  await page.getByTestId('add-from-server').click();
  await page.getByTestId('picker-field-ids').fill('f0');
  await (await pickerFile(page, 'HOUSE_STRAP/HOUSE_STRAP')).getByTestId('picker-add').click();
  await selectAddedCue(page, 'HOUSE_STRAP/HOUSE_STRAP');
  const strap = page.locator('.pd-cue', { hasText: 'HOUSE_STRAP' });
  await page.getByTestId('verb-take').click();
  await expect(strap).toContainText('ON AIR');

  // Moved to a channel this server does not have, then re-taken: the copy on 1-21 comes off,
  // the take on 2-21 is refused, and the row stops claiming anything is up.
  await page.getByTestId('playout-cue-editor').getByTestId('playout-channel').selectOption('2');
  await page.getByTestId('verb-retake').click();
  await expect(page.getByTestId('production-note')).toHaveText("Take failed: CasparCG refused 2-21 (401 CG ERROR). Check that channel 2 exists in the server's config.");
  expect(bridge.actions.slice(-2)).toMatchObject([
    { verb: 'out', slot: { channel: 1, layer: 21 } },
    { verb: 'take', slot: { channel: 2, layer: 21 } },
  ]);
  await expect(strap).not.toContainText('ON AIR');
  await expect(page.getByTestId('playout-on-air')).toHaveCount(0);
});

// THE STATUS SLOT (owner, after three live streams: "the buttons and layout jump up and down
// because there's an error message"). A message arriving, wrapping to two lines, being replaced
// and being read in full moves neither the verbs nor the cue editor, wide or narrow.
for (const size of [{ width: 1600, height: 900 }, { width: 1100, height: 800 }]) {
  test(`a playout error under the monitors moves no button and no editor at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await seedSettings(page, TWO_CHANNELS);
    await fakeBridge(page, { refuseTakeOnChannel: 2 });
    await productionPage(page);
    await page.getByTestId('add-from-server').click();
    await page.getByTestId('picker-field-ids').fill('f0');
    await (await pickerFile(page, 'HOUSE_STRAP/HOUSE_STRAP')).getByTestId('picker-add').click();
    await selectAddedCue(page, 'HOUSE_STRAP/HOUSE_STRAP');
    const note = page.getByTestId('production-note');
    // Where everything is: TAKE's face changes with what is on air, so a verb is held to its row
    // (y and height), the editor and the slot to their whole box.
    const where = async () => {
      const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
      const [take, out, editor, slot] = await Promise.all(['verb-take', 'verb-out', 'playout-cue-editor', 'status-slot'].map(box));
      return { take: [take.y, take.height], out: [out.y, out.height], editor, slot };
    };
    const shot = async (name: string) => {
      if (process.env.NOACG_SHOTS) await page.screenshot({ path: `${process.env.NOACG_SHOTS}/status-slot-${size.width}-${name}.png` });
    };
    await expect(note).toHaveCount(0);
    const rest = await where();
    await shot('rest');

    await page.getByTestId('verb-take').click();
    await expect(note).toHaveText('✓ Take: HOUSE_STRAP/HOUSE_STRAP on 1-21');
    expect(await where(), 'a one-line note moves nothing').toEqual(rest);

    await page.getByTestId('playout-cue-editor').getByTestId('playout-channel').selectOption('2');
    await page.getByTestId('verb-retake').click();
    await expect(note).toHaveText("Take failed: CasparCG refused 2-21 (401 CG ERROR). Check that channel 2 exists in the server's config.");
    expect(await where(), 'an error moves nothing').toEqual(rest);
    await shot('error');

    // Read in full: it opens over the control area, still moving nothing.
    await page.getByTestId('status-slot').hover();
    expect(await where(), 'reading the whole message moves nothing').toEqual(rest);
    await page.mouse.move(0, 0);

    await page.getByTestId('playout-cue-editor').getByTestId('playout-channel').selectOption('1');
    await takeSettled(page); // the refused Re-take turned the button
    await page.getByTestId('verb-take').click();
    await expect(note).toHaveText('✓ Take: HOUSE_STRAP/HOUSE_STRAP on 1-21');
    expect(await where(), 'the error replaced moves nothing').toEqual(rest);
  });
}

test('vMix media browses the selected folder and plays on separate clip and audio players', async ({ page }, info) => {
  const folder = 'C:\\Videos';
  const chosen = 'D:\\Show media';
  const movie = 'Replays/Opening.mp4';
  const sound = 'Sting.wav';
  const vmix = fakeVmix(8, {
    folder,
    files: {
      [folder]: {
        '': [{ name: 'Replays', kind: 'folder' }, { name: 'Removed', kind: 'folder' }, { name: sound, kind: 'audio', frames: 240000, fps: 48000 }],
        Replays: [{ name: movie, kind: 'movie', frames: 250, fps: 25 }],
      },
      [chosen]: { '': [{ name: 'New clip.mov', kind: 'movie' }] },
    },
  });
  const media = vmix.media!;
  const bridge = await slotBridge(page.context(), { vmix });
  await seedSettings(page);
  await productionPage(page);
  const casparCueId = await evaluateInPage(page, async (name: string) => {
    const { addPlayoutItem, loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find(s => s.name === 'Evening News')!;
    const { cueId } = addPlayoutItem(show.id, { adapter: 'casparcg', kind: 'media', name, layer: 10, channel: 2 });
    await new Promise(resolve => setTimeout(resolve));
    return cueId;
  }, movie);
  await settleDurableWrites(page);
  await page.getByTestId('production-status').click();
  const panel = page.getByTestId('production-status-panel');
  await panel.getByTestId('vmix-switch').click();
  await expect(panel.getByTestId('vmix-switch')).toBeChecked();
  await page.keyboard.press('Escape');

  const oldCue = page.getByTestId('cue-' + casparCueId);
  await oldCue.getByTestId('select-cue').click();
  await expect(oldCue.getByTestId('cue-caspar-off')).toHaveAttribute('title', 'This cue plays on CasparCG. This production uses vMix.');
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await expect(page.getByTestId('playout-take-blocked')).toContainText('This production uses vMix.');
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await page.keyboard.press('0');
  expect(bridge.actions).toEqual([]);
  expect(media.actions).toEqual([]);

  const openPicker = async (tab = page) => {
    await tab.getByTestId('rundown-add').click();
    await tab.getByTestId('menu-add-from-vmix').click();
  };
  await openPicker();
  await expect(page.getByTestId('picker-templates')).toHaveCount(0);
  await expect(page.getByTestId('picker-add-typed')).toHaveCount(0);
  const root = page.getByTestId('picker-path').getByRole('button', { name: 'All media' });
  await page.getByTestId('picker-folder').filter({ hasText: 'Removed' }).click();
  await expect(page.getByTestId('picker-error')).toContainText('could not be listed');
  await page.getByTestId('picker-up').click();
  await page.getByTestId('picker-folder').filter({ hasText: 'Replays' }).click();
  const clip = page.getByTestId('picker-row').filter({ hasText: 'Opening.mp4' });
  await expect(clip).toHaveAttribute('data-name', movie);
  await page.screenshot({ path: info.outputPath('vmix-media-picker.png') });
  await clip.getByTestId('picker-add').click();
  await expect(page.getByTestId('picker-added')).toHaveText('Added 1 cue');
  await root.click();
  await page.getByTestId('picker-row').filter({ hasText: sound }).getByTestId('picker-add').click();
  await expect(page.getByTestId('picker-added')).toHaveText('Added 1 cue');
  await page.getByTestId('picker-done').click();

  const saved = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find(s => s.name === 'Evening News')!;
    return (show.playoutItems ?? []).map(item => ({ item, showId: show.id, cueId: show.cues?.find(c => c.sourceId === item.id)?.id }));
  });
  const clips = saved.find(({ item }) => item.adapter === 'vmix' && item.name === movie)!;
  const audio = saved.find(({ item }) => item.adapter === 'vmix' && item.name === sound)!;
  expect(saved.filter(({ item }) => item.name === movie)).toHaveLength(2);
  expect(clips.item).toMatchObject({ adapter: 'vmix', kind: 'media', layer: 0, mediaKind: 'movie', frames: 250, fps: 25 });
  expect(audio.item).toMatchObject({ adapter: 'vmix', kind: 'media', layer: 0, mediaKind: 'audio' });
  expect(clips.item).not.toHaveProperty('channel');
  expect(audio.item).not.toHaveProperty('channel');
  expect(media.paths).toContain('Replays');

  const clipRow = page.getByTestId('cue-' + clips.cueId);
  const audioRow = page.getByTestId('cue-' + audio.cueId);
  await clipRow.getByTestId('select-cue').click();
  await expect(page.getByTestId('playout-cue-where')).toContainText('NoaCG Clips');
  await expect(page.getByTestId('verb-target')).toHaveText('To: NoaCG Clips');
  await expect(page.getByTestId('playout-channel')).toHaveCount(0);
  await expect(page.getByTestId('playout-layer')).toHaveCount(0);
  await expect(page.getByTestId('clip-end-hold')).toBeEnabled();
  await expect(page.getByTestId('clip-end-loop')).toBeEnabled();
  await expect(page.getByTestId('clip-end-clear')).toBeDisabled();
  await expect(page.getByTestId('clip-end-next')).toBeDisabled();
  await page.screenshot({ path: info.outputPath('vmix-cue-editor.png') });
  await page.getByTestId('verb-take').click();
  await expect(clipRow).toContainText('ON AIR');
  const clipInstance = vmix.players.clips.instance;
  expect(clipInstance).toBeTruthy();
  await page.getByTestId('playout-pause').click();
  await expect.poll(() => media.actions.length).toBe(2);
  await page.getByTestId('playout-resume').click();
  await expect.poll(() => media.actions.length).toBe(3);

  await audioRow.getByTestId('select-cue').click();
  await expect(page.getByTestId('playout-cue-where')).toContainText('NoaCG Audio');
  await expect(page.getByTestId('verb-target')).toHaveText('To: NoaCG Audio');
  await page.getByTestId('verb-take').click();
  await expect(audioRow).toContainText('ON AIR');
  await expect(clipRow).toContainText('ON AIR');
  const audioInstance = vmix.players.audio.instance;
  expect(audioInstance).toBeTruthy();
  await page.getByTestId('verb-out').click();
  await expect(audioRow).not.toContainText('ON AIR');
  await expect(clipRow).toContainText('ON AIR');
  await clipRow.getByTestId('select-cue').click();
  await page.getByTestId('verb-out').click();
  await expect(clipRow).not.toContainText('ON AIR');
  const player = (verb: string, slot: 'clips' | 'audio', name: string, identity: { cueId: string } | { expectedPlayerInstance: string }) => ({
    target: { adapter: 'vmix' },
    action: { verb, slot: { adapter: 'vmix', player: slot }, item: { kind: 'media', name }, ...identity },
  });
  expect(media.actions).toEqual([
    player('take', 'clips', movie, { cueId: 'vmix:' + JSON.stringify([clips.showId, clips.cueId, clips.item.id]) }),
    player('pause-player-held', 'clips', movie, { expectedPlayerInstance: clipInstance! }),
    player('resume-player-held', 'clips', movie, { expectedPlayerInstance: clipInstance! }),
    player('take', 'audio', sound, { cueId: 'vmix:' + JSON.stringify([audio.showId, audio.cueId, audio.item.id]) }),
    player('out-player-held', 'audio', sound, { expectedPlayerInstance: audioInstance! }),
    player('out-player-held', 'clips', movie, { expectedPlayerInstance: clipInstance! }),
  ]);
  expect(bridge.actions).toEqual([]);
  expect(vmix.actions).toEqual([]);

  // Both pairing transitions can arrive before React commits another render. The original
  // Bridge really accepted this Take, but its reply cannot establish ownership in the new scope.
  const takeSent = Promise.withResolvers<void>();
  const releaseTake = Promise.withResolvers<void>();
  const holdTake = async (route: Route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    takeSent.resolve();
    await releaseTake.promise;
    await route.fallback();
  };
  const unavailablePlayerReading = (route: Route) =>
    route.request().method() === 'POST' && !route.request().postDataJSON()?.outputUrl
      ? route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' } })
      : route.fallback();
  await page.route(BRIDGE + '/state', unavailablePlayerReading);
  await page.route(BRIDGE + '/act', holdTake);
  try {
    await page.getByTestId('verb-take').click();
    await takeSent.promise;
    await page.evaluate(() => {
      const key = 'spx-gfx-caspar';
      const current = localStorage.getItem(key)!;
      const other = JSON.stringify({ ...JSON.parse(current), agentUrl: 'http://127.0.0.1:8900' });
      const changed = (oldValue: string, newValue: string) => {
        window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage, oldValue, newValue }));
      };
      changed(current, other);
      changed(other, current);
    });
    releaseTake.resolve();
    await expect(page.getByTestId('production-note')).toContainText('The vMix connection changed.');
    await expect(clipRow).not.toContainText('ON AIR');
  } finally {
    releaseTake.resolve();
    await page.unroute(BRIDGE + '/act', holdTake);
    // With observations held off, this assertion checks the old reply alone. A fresh read
    // from the current pairing may now recover the instance, independently of that reply.
    await page.unroute(BRIDGE + '/state', unavailablePlayerReading);
  }
  // That fresh read recovers the held take, which turns Take into Take off. Readings come every
  // 10 s, so one used to land just before or after the press, and the press then sent nothing
  // (#2801). Ask for the reading now, see the recovery, and Re-take for a fresh entrance.
  const heldInstance = vmix.players.clips.instance;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(clipRow).toContainText('ON AIR');
  await expect(page.getByTestId('verb-take')).toContainText('TAKE OFF');
  await page.getByTestId('verb-retake').click();
  await expect.poll(() => vmix.players.clips.instance).not.toBe(heldInstance);
  await expect(clipRow).toContainText('ON AIR');
  const retakenInstance = vmix.players.clips.instance;
  expect(retakenInstance).toBeTruthy();
  await page.getByTestId('verb-out').click();
  await expect(clipRow).not.toContainText('ON AIR');

  // Out and All out pressed while the Re-take still waits for its answer take off what it starts (#4692).
  const already = media.actions.length;
  for (const stop of ['verb-out', 'verb-out-all']) {
    await page.getByTestId('verb-take').click();
    await expect(clipRow).toContainText('ON AIR');
    const before = vmix.players.clips.instance;
    const sent = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const hold = async (route: Route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      sent.resolve();
      await release.promise;
      await route.fallback();
    };
    await page.route(BRIDGE + '/act', hold);
    await page.getByTestId('verb-retake').click();
    await sent.promise;
    await page.getByTestId(stop).click();
    release.resolve();
    await expect(clipRow).not.toContainText('ON AIR');
    await page.unroute(BRIDGE + '/act', hold);
    const [retake, off] = media.actions.slice(-2).map(({ action }) => action as { verb: string; expectedPlayerInstance?: string });
    expect(retake.verb).toBe('take');
    expect(off.verb).toMatch(/^out/);
    expect(off.expectedPlayerInstance, 'the playback the Re-take started').not.toBe(before);
    expect(vmix.players.clips.instance).toBeFalsy();
  }
  media.actions.splice(already); // the whole list is read again below

  await page.getByTestId('production-status').click();
  await panel.getByTestId('panel-playout-settings').click();
  const settings = page.getByTestId('playout-settings');
  const mediaFolder = settings.getByTestId('vmix-media-folder');
  const choose = settings.getByTestId('vmix-choose-folder');
  await expect(choose).toHaveAccessibleName('Choose folder…');
  await expect(mediaFolder).toHaveText(folder);
  await settleDurableWrites(page);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await openPicker(other);
  const otherPicker = other.getByTestId('playout-picker');
  await expect(otherPicker.getByTestId('picker-folder').filter({ hasText: 'Replays' })).toBeVisible();

  await choose.click();
  await expect(choose).toBeEnabled();
  await expect(mediaFolder).toHaveText(folder);
  await expect(otherPicker.getByTestId('picker-folder').filter({ hasText: 'Replays' })).toBeVisible();

  // Hold an old root response across a successful choice in the other tab. A late list
  // must not replace the newly read root or make its old files addable again.
  const oldRead = Promise.withResolvers<void>();
  let held: Request | undefined;
  await other.route(BRIDGE + '/list', async route => {
    const request = route.request().postDataJSON();
    if (held || request?.target?.adapter !== 'vmix' || request.path) return route.fallback();
    held = route.request();
    const snapshot = vmix.reply('/list', request);
    await oldRead.promise;
    await route.fulfill({ json: snapshot, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  try {
    await otherPicker.getByTestId('picker-refresh').click();
    await expect.poll(() => Boolean(held)).toBe(true);
    media.choice = chosen;
    await choose.click();
    await expect(mediaFolder).toHaveText(chosen);
    const newClip = otherPicker.getByTestId('picker-row').filter({ hasText: 'New clip.mov' });
    await expect(newClip).toBeVisible();
    const late = other.waitForResponse(response => response.request() === held);
    oldRead.resolve();
    await (await late).finished();
    await other.evaluate(() => new Promise(resolve => setTimeout(resolve)));
    await expect(newClip).toBeVisible();
    await expect(otherPicker.getByTestId('picker-folder')).toHaveCount(0);
    expect(media.choices).toBe(2);

    // Pairing changes in a different tab while the old Bridge's native picker is open.
    const nextBridge = 'http://127.0.0.1:8900';
    const nextFolder = 'E:/Other Bridge';
    const nextVmix = fakeVmix(8, { folder: nextFolder, files: {} });
    await slotBridge({ route: (_url, handler) => page.context().route(nextBridge + '/**', handler) }, { vmix: nextVmix });
    // The picker still belongs to the original pairing when Refresh is pressed in this task.
    await other.evaluate(bridgeUrl => {
      const key = 'spx-gfx-caspar';
      const saved = localStorage.getItem(key)!;
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(saved), agentUrl: bridgeUrl }));
      try {
        document.querySelector<HTMLButtonElement>('[data-testid="picker-refresh"]')!.click();
      } finally {
        localStorage.setItem(key, saved);
      }
    }, nextBridge);
    await otherPicker.getByTestId('picker-refresh').click();
    await expect(newClip).toBeVisible();
    expect(nextVmix.media!.paths).toEqual([]);
    const opened = Promise.withResolvers<void>();
    const finishChoice = Promise.withResolvers<void>();
    await page.route(BRIDGE + '/vmix/choose-folder', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      opened.resolve();
      await finishChoice.promise;
      await route.fallback();
    });
    const pairedFromOtherTab = (agentUrl: string) => evaluateInPage(other, async (url: string) => {
      const { savePlayoutSettings } = await __noacgImport('/src/control/playoutLink.ts');
      savePlayoutSettings({ agentUrl: url });
      await new Promise(resolve => setTimeout(resolve));
    }, agentUrl);
    try {
      await choose.click();
      await opened.promise;
      await expect(choose).toBeDisabled();
      await pairedFromOtherTab(nextBridge);
      await expect(mediaFolder).toHaveText(nextFolder);
      await expect(choose).toBeEnabled();
      const oldChoice = page.waitForResponse(response =>
        response.url() === BRIDGE + '/vmix/choose-folder' && response.request().method() === 'POST');
      finishChoice.resolve();
      await (await oldChoice).finished();
      await expect(mediaFolder).toHaveText(nextFolder);
      await pairedFromOtherTab(BRIDGE);
      await expect(mediaFolder).toHaveText(chosen);
      expect(media.choices).toBe(3);

      const unsettled = { hop: 'agent' as const, code: 'uncertain' as const, detail: 'The folder save is still settling.' };
      media.chooseError = unsettled;
      const pendingStudio = (route: Route) => route.fulfill({
        json: { ok: false, v: 2, error: unsettled }, headers: { 'Access-Control-Allow-Origin': '*' },
      });
      await page.route(BRIDGE + '/studio', pendingStudio);
      try {
        await choose.click();
        await expect(settings.getByRole('status').filter({ hasText: unsettled.detail })).toBeVisible();
        await expect(mediaFolder).toHaveCount(0);
        await expect(choose).toBeEnabled();
      } finally {
        media.chooseError = undefined;
        await page.unroute(BRIDGE + '/studio', pendingStudio);
      }
      await choose.click();
      await expect(mediaFolder).toHaveText(chosen);
    } finally {
      finishChoice.resolve();
    }
  } finally {
    oldRead.resolve();
    await other.close();
  }
  await page.screenshot({ path: info.outputPath('vmix-media-settings.png') });
  await settings.getByTestId('playout-settings-close').click();
  await openPicker();
  await expect(page.getByTestId('picker-row')).toHaveText(/New clip\.mov/);
  await page.getByTestId('picker-done').click();

  vmix.state.setup = { hop: 'target', code: 'unreachable', setup: 'not-running', detail: 'Start vMix.' };
  await clipRow.getByTestId('select-cue').click();
  await expect(page.getByTestId('playout-cue-status')).toHaveAttribute('data-state', 'server');
  const mixed = await evaluateInPage(page, async (disabledId: string) => {
    const { addFolderFromSelection, loadShows, setFolderMode } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find(s => s.name === 'Evening News')!;
    const graphic = show.cues!.find(c => c.source !== 'playout')!;
    const { folderId } = addFolderFromSelection(show.id, [graphic.id, disabledId], 'Mixed rundown');
    if (!folderId) throw new Error('No folder was saved');
    setFolderMode(show.id, folderId, 'together');
    return { folderId, graphicId: graphic.id };
  }, casparCueId!);
  const folderRow = page.getByTestId('folder-row-' + mixed.folderId);
  await folderRow.getByTestId('select-folder').click();
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  await expect(page.getByTestId('verb-target')).toHaveText('To: this page only');
  expect(media.actions.slice(6)).toEqual([
    player('take', 'clips', movie, { cueId: 'vmix:' + JSON.stringify([clips.showId, clips.cueId, clips.item.id]) }),
    player('take', 'clips', movie, { cueId: 'vmix:' + JSON.stringify([clips.showId, clips.cueId, clips.item.id]) }),
    player('out-player-held', 'clips', movie, { expectedPlayerInstance: retakenInstance! }),
  ]);
  const actionsBeforeMixedTake = media.actions.length;
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  const graphicRow = page.getByTestId('cue-' + mixed.graphicId);
  await expect(graphicRow.getByTestId('cue-up-here')).toBeVisible();
  expect(bridge.actions).toEqual([]);
  expect(media.actions).toHaveLength(actionsBeforeMixedTake);
  await page.getByTestId('verb-out').click();
  await expect(graphicRow.getByTestId('cue-up-here')).toHaveCount(0);

  await evaluateInPage(page, async ({ folderId, cueId }) => {
    const { loadShows, moveCueIntoFolder } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find(s => s.name === 'Evening News')!;
    moveCueIntoFolder(show.id, cueId!, folderId);
  }, { folderId: mixed.folderId, cueId: clips.cueId });
  await folderRow.getByTestId('select-folder').click();
  await expect(page.getByTestId('verb-take')).toBeDisabled();
});

test('a vMix clip takes its trim, fades and level, changes its ending on air, and fades out', async ({ page }, info) => {
  const movie = 'Opening.mp4';
  const still = 'Hold.png';
  const vmix = fakeVmix(8, {
    folder: 'C:\\Videos',
    files: { 'C:\\Videos': { '': [{ name: movie, kind: 'movie', frames: 1500, fps: 25 }, { name: still, kind: 'still' }] } },
    timed: true,
  });
  const media = vmix.media!;
  await slotBridge(page.context(), { vmix });
  await seedSettings(page);
  await productionPage(page);
  await page.getByTestId('production-status').click();
  await page.getByTestId('production-status-panel').getByTestId('vmix-switch').click();
  await page.keyboard.press('Escape');
  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-add-from-vmix').click();
  for (const name of [movie, still]) {
    await page.getByTestId('picker-row').filter({ hasText: name }).getByTestId('picker-add').click();
    await expect(page.getByTestId('picker-added')).toHaveText('Added 1 cue');
  }
  await page.getByTestId('picker-done').click();

  // A still has no fade in or level on vMix, and says so where they would be set.
  const row = (name: string) => page.locator('.pd-cue', { hasText: name });
  await row('Hold').getByTestId('select-cue').click();
  await expect(page.getByTestId('clip-fade-in-short')).toBeDisabled();
  await expect(page.getByTestId('clip-fade-in-short')).toHaveAttribute('title', 'A still on vMix has no fade in or level.');
  await expect(page.getByTestId('clip-level')).toBeDisabled();
  await expect(page.getByTestId('clip-fade-out-short')).toBeEnabled();

  const clip = row('Opening');
  await clip.getByTestId('select-cue').click();
  await page.getByTestId('clip-trim-in').fill('0:10');
  await page.getByTestId('clip-trim-out').fill('0:50');
  await page.getByTestId('clip-trim-out').press('Enter');
  await page.getByTestId('clip-fade-in-short').click();
  await page.getByTestId('clip-fade-out-long').click();
  await page.getByTestId('clip-level').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('clip-level-value')).toHaveText('−1 dB');
  await page.getByTestId('clip-end-clear').click();
  await expect(page.getByTestId('clip-end-hint')).toContainText('Clears the player at its end, fading out over its last 1 s');
  // Play next is not vMix's yet.
  await expect(page.getByTestId('clip-end-next')).toBeDisabled();
  await page.screenshot({ path: info.outputPath('vmix-clip-settings.png') });
  await page.getByTestId('verb-take').click();
  await expect(clip).toContainText('ON AIR');
  const instance = vmix.players.clips.instance!;
  expect(media.actions[0].action).toMatchObject({
    verb: 'take', item: { name: movie }, playback: { end: 'clear', fadeIn: 0.5, fadeOut: 1, trim: { in: 10, out: 50 } },
  });
  expect(media.actions[0].action!.playback!.gain).toBeCloseTo(10 ** (-1 / 20));

  // The ending reaches the clip that is playing, and the hint stops deferring to the next Take.
  await expect(page.getByTestId('clip-end-hint')).not.toContainText('next Take');
  await page.getByTestId('clip-end-loop').click();
  await expect.poll(() => media.actions.at(-1)?.action).toEqual({
    verb: 'ending-player-held', slot: { adapter: 'vmix', player: 'clips' }, item: { kind: 'media', name: movie },
    playback: { end: 'loop' }, expectedPlayerInstance: instance,
  });
  await expect(clip).toContainText('ON AIR');
  await page.screenshot({ path: info.outputPath('vmix-clip-live-ending.png') });

  // A clip that clears at its end hears a new fade out as it plays.
  await page.getByTestId('clip-end-clear').click();
  await expect.poll(() => media.actions.at(-1)?.action?.playback).toEqual({ end: 'clear', fadeOut: 1 });
  await page.getByTestId('clip-fade-out-short').click();
  await expect.poll(() => media.actions.at(-1)?.action?.playback).toEqual({ end: 'clear', fadeOut: 0.5 });
  await page.getByTestId('clip-fade-out-long').click();
  await expect.poll(() => media.actions.at(-1)?.action?.playback).toEqual({ end: 'clear', fadeOut: 1 });

  // A faded Out takes the cue off air at once, and the readings while it fades do not bring it back.
  const sent = media.actions.length;
  await page.getByTestId('verb-out').click();
  await expect.poll(() => media.actions.length).toBe(sent + 1);
  expect(media.actions.at(-1)!.action).toMatchObject({ verb: 'out-player-held', fadeOut: 1, expectedPlayerInstance: instance });
  await expect(clip).not.toContainText('ON AIR');
  expect(vmix.players.clips.playerLeaving).toBe(true);
  await expect.poll(() => vmix.players.clips.producer).toBe('empty');
  await expect(clip).not.toContainText('ON AIR');
});

test('an accepted vMix All out finishes both original players after leaving the production', async ({ page }) => {
  const folder = 'C:/Videos';
  const vmix = fakeVmix(8, { folder, files: { [folder]: { '': [
    { name: 'Clip.mp4', kind: 'movie' }, { name: 'Sting.wav', kind: 'audio' },
  ] } } });
  const media = vmix.media!;
  await slotBridge(page.context(), { vmix });
  await seedSettings(page);
  await productionPage(page);
  const saved = await evaluateInPage(page, async () => {
    const { addPlayoutItem, loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find(s => s.name === 'Evening News')!;
    const clips = addPlayoutItem(show.id, { adapter: 'vmix', kind: 'media', name: 'Clip.mp4', mediaKind: 'movie', layer: 0 }).cueId;
    const audio = addPlayoutItem(show.id, { adapter: 'vmix', kind: 'media', name: 'Sting.wav', mediaKind: 'audio', layer: 0 }).cueId;
    if (!clips || !audio) throw new Error('Both vMix cues must be saved.');
    await new Promise(resolve => setTimeout(resolve));
    const stored = loadShows().find(s => s.id === show.id)!;
    return { showId: show.id, clips, audio, cues: stored.cues! };
  });
  await page.getByTestId('production-status').click();
  await page.getByTestId('production-status-panel').getByTestId('vmix-switch').click();
  await page.keyboard.press('Escape');
  const take = async (id: string) => {
    const row = page.getByTestId('cue-' + id);
    await row.getByTestId('select-cue').click();
    const itemId = saved.cues.find(c => c.id === id)!.sourceId;
    const sent = page.waitForResponse(response => response.url() === BRIDGE + '/act' &&
      response.request().postDataJSON()?.action?.cueId === 'vmix:' + JSON.stringify([saved.showId, id, itemId]));
    await page.getByTestId('verb-take').click();
    await expect(row).toContainText('ON AIR');
    return (await (await sent).json()).instance as string;
  };
  const clipInstance = await take(saved.clips);
  const audioInstance = await take(saved.audio);
  const firstSent = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  let holding = true;
  await page.route(BRIDGE + '/act', async route => {
    if (route.request().method() !== 'POST' || route.request().postDataJSON()?.action?.verb !== 'out-player-held') return route.fallback();
    if (holding) {
      holding = false;
      firstSent.resolve();
      await finish.promise;
    }
    await route.fallback();
  });
  try {
    await page.getByTestId('verb-out-all').click();
    await firstSent.promise;
    await page.evaluate(() => { location.hash = '#/home'; });
    await expect(page.getByTestId('verb-out-all')).toHaveCount(0);
    finish.resolve();
    await expect.poll(() => media.actions.filter(call => call.action.verb === 'out-player-held')
      .map(call => [call.action.slot.player, call.action.expectedPlayerInstance]).sort()).toEqual([
      ['audio', audioInstance],
      ['clips', clipInstance],
    ]);
  } finally {
    finish.resolve();
  }
});

test('All out takes off a vMix clip whose Take is still being answered, with and without another clip up (#4694)', async ({ page }) => {
  const folder = 'C:/Videos';
  const vmix = fakeVmix(8, { folder, files: { [folder]: { '': [{ name: 'Clip.mp4', kind: 'movie' }, { name: 'Two.mp4', kind: 'movie' }] } } });
  await slotBridge(page.context(), { vmix });
  await seedSettings(page);
  await productionPage(page);
  const ids = await evaluateInPage(page, async () => {
    const { addPlayoutItem, loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find(s => s.name === 'Evening News')!;
    return ['Clip.mp4', 'Two.mp4'].map(name => addPlayoutItem(show.id, { adapter: 'vmix', kind: 'media', name, mediaKind: 'movie', layer: 0 }).cueId!);
  });
  await page.getByTestId('production-status').click();
  await page.getByTestId('production-status-panel').getByTestId('vmix-switch').click();
  await page.keyboard.press('Escape');
  const row = (i: number) => page.getByTestId('cue-' + ids[i]);
  const allOut = page.getByTestId('verb-out-all');
  let hold: { sent: PromiseWithResolvers<void>; answer: PromiseWithResolvers<void> } | null = null;
  await page.route(BRIDGE + '/act', async route => {
    if (hold && route.request().method() === 'POST' && route.request().postDataJSON()?.action?.verb === 'take') {
      const { sent, answer } = hold;
      hold = null;
      sent.resolve();
      await answer.promise;
    }
    await route.fallback();
  });
  for (const other of [false, true]) {
    if (other) {
      await row(1).getByTestId('select-cue').click();
      await page.getByTestId('verb-take').click();
      await expect(row(1)).toContainText('ON AIR');
    }
    await row(0).getByTestId('select-cue').click();
    const held = hold = { sent: Promise.withResolvers<void>(), answer: Promise.withResolvers<void>() };
    const before = vmix.media!.actions.length;
    await page.getByTestId('verb-take').click();
    await held.sent.promise;
    await allOut.click();
    held.answer.resolve();
    // The clip's own playback is cut, once, by the instance its answer named.
    await expect.poll(() => vmix.media!.actions.slice(before).map(a => a.action.verb)).toEqual(['take', 'out-player-held']);
    await expect(allOut).toBeDisabled();
    for (const i of [0, 1]) await expect(row(i)).not.toContainText('ON AIR');
    expect(vmix.players.clips.instance).toBeFalsy();
    await expect(page.getByTestId('production-note')).toContainText('All out was pressed after it');
  }
});
