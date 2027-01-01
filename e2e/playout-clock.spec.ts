// covers: src/components/home/{ProductionPage,CueRundown,PlayoutMonitors,ServerCueEditor,ClipClock}.tsx
// covers: src/components/home/CueEditor.tsx
// covers: src/components/home/{serverThumbnail,clipLength}.ts
// covers: src/control/{playoutLink,playoutProtocol,serverPlayout,serverPlayoutStore,serverState,serverStatePoll,playoutSlots}.ts
// covers: src/components/playoutKeys.ts, src/control/keyOwner.ts
// covers: src/control/storePart.ts, src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/components/home/ProductionShell.tsx
// covers: src/control/takeBlockers.ts, src/control/serverVerbs.ts
// covers: src/control/bridgeWatch.ts
// covers: src/control/airState.ts, src/control/sessionWire.ts
// covers: src/control/graphicVerbs.ts, src/control/verbDispatch.ts, src/control/verbView.ts
// covers: src/control/cueDraft.ts
// covers: src/components/wizard/CreationWizard.tsx
// covers: src/templates/behaviours/clock.ts, src/templates/shared/matchClock.ts, src/components/wizard/import/{BehaviourSection,ClockFold}.tsx, src/components/wizard/import/draft.ts
// focus
//
// THE CLIP CLOCK AND THE SERVER'S TRUTH (docs/CLIP_PLAYBACK_PLAN.md §6.3, §6.4 and §6.7, phase 2):
// the page asks NoaCG Bridge what each channel holds twice a second and draws the answer - the
// clock under the verbs, the rows' remaining time, NEXT ON SERVER, a cue replaced on the server,
// unidentified items, and a clip's STILL on the monitors. The Bridge and the server are faked at
// the network layer, as playout-cues.spec.ts fakes them: `/state` answers from a small model of the
// server's slots that each test moves by hand, so what is under test is the page's reading of it.
// What the Bridge itself reads off a real CasparCG is pinned in cli/test/state.test.mjs against
// captured INFO answers.

import { test, expect, type Page, type Route } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { settleDurableWrites } from './_durable';
import { evaluateInPage } from './_evaluate';
import { holdKeyRepeats, parkFocusOffControls } from './_keys';
import { dropSvg } from './_svg-import';
import { fakeVmix, fakeBridge as installFakeBridge } from './_fakeBridge';
import { takeSettled } from './_takeSettled';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BRIDGE = 'http://127.0.0.1:8899';
const TOKEN = 'e2e-token';
/** A 1x1 PNG, the shape THUMBNAIL RETRIEVE answers with. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** A studio with graphics on channel 1 and clips on channel 2, paired with the fake Bridge. */
async function seedSettings(page: Page): Promise<void> {
  await page.addInitScript(
    ([bridge, token]) => {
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
          channels: [
            { channel: 1, name: 'Graphics' },
            { channel: 2, name: 'Inserts' },
          ],
          clipChannel: 2,
        }),
      );
    },
    [BRIDGE, TOKEN] as const,
  );
}

/** One slot of the fake server: what plays there, and where it stood when. */
interface FakeSlot {
  file: string;
  /** The segment, seconds. */
  start: number;
  length: number;
  position: number;
  /** When `position` was true, on Node's clock. */
  at: number;
  paused: boolean;
  loop: boolean;
  instance?: string;
  cueId?: string;
  queued?: { file: string; auto: boolean };
  /** Readings left in which the clip is not on the layer yet: the real server answers PLAY before
   *  it is, and the Bridge keeps vouching for its instance meanwhile (cli/src/playout/slots.ts). */
  arriving?: number;
}

interface Fake {
  /** A Bridge from before phase 2: no `features`, no `capabilities`, no `/state`. */
  old: boolean;
  /** Nothing listening: the Bridge was closed. */
  gone: boolean;
  session: string;
  generation: Record<string, number>;
  slots: Record<string, FakeSlot | undefined>;
  stateCalls: number;
  /** Hold the next `/state` answer until released: a reading from before a Take landing after it. */
  holdNext: boolean;
  hold: { release: () => void } | null;
  /** How many readings after a take show the layer still empty while the clip loads. */
  arriveAfter: number;
  /** A server with no media scanner running: THUMBNAIL gives nothing. */
  noThumbnails: boolean;
  /** Every verb the page sent, in order. */
  verbs: string[];
}

/** The clips' lengths, as the server's list would give them. */
const LENGTHS: Record<string, number> = { OPENER: 15, GIORNO: 60 };

async function fakeBridge(page: Page, init: Partial<Fake> = {}): Promise<Fake> {
  const fake: Fake = { old: false, gone: false, session: 'b0a1', generation: {}, slots: {}, stateCalls: 0, holdNext: false, hold: null, arriveAfter: 0, noThumbnails: false, verbs: [], ...init };
  let count = 0;
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  };
  const json = (route: Route, body: unknown) =>
    route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const positionOf = (s: FakeSlot) => {
    const p = s.position + (s.paused ? 0 : (Date.now() - s.at) / 1000);
    return s.loop ? p % s.length : Math.min(s.length, p);
  };
  await page.route(`${BRIDGE}/**`, async (route) => {
    if (fake.gone) return route.abort('connectionrefused');
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/health') {
      return json(route, {
        ok: true,
        agent: 'noacg-bridge',
        v: 2,
        version: fake.old ? '0.4.1' : '0.4.2',
        adapters: ['casparcg'],
        ...(fake.old ? {} : { features: ['state'] }),
      });
    }
    const body = JSON.parse(req.postData() || '{}') as {
      channel?: number;
      action?: { verb: string; slot: { channel: number; layer: number }; item?: { name: string }; loop?: boolean; cueId?: string };
    };
    if (path === '/status') {
      return json(route, { ok: true, v: 2, version: '2.5.0 69e8ad5 Stable', raw: '201 VERSION OK', ...(fake.old ? {} : { capabilities: ['state'] }) });
    }
    if (path === '/thumbnail') {
      if (fake.noThumbnails) {
        return json(route, { ok: false, v: 2, error: { hop: 'target', code: 'no-media-scanner', detail: 'The media scanner is not running.', raw: '501 THUMBNAIL FAILED' } });
      }
      return json(route, { ok: true, v: 2, png: PNG });
    }
    if (path === '/state') {
      fake.stateCalls += 1;
      if (fake.old) return json(route, { ok: false, v: 2, error: { hop: 'agent', code: 'usage', detail: 'No route /state.' } });
      const channel = body.channel ?? 1;
      // Every layer the server holds on the channel, and - as the real Bridge does - every layer
      // it acted on that holds nothing now, so the page still receives that slot's generation.
      const layers = new Set([...Object.keys(fake.slots), ...Object.keys(fake.generation)].filter((a) => a.startsWith(`${channel}-`)));
      const slots = [...layers].map((addr) => {
        const s = fake.slots[addr];
        const common = { layer: Number(addr.split('-')[1]), generation: fake.generation[addr] ?? 0 };
        if (!s) return { ...common, producer: 'empty', paused: false, loop: false };
        if (s.arriving) {
          s.arriving -= 1;
          return { ...common, producer: 'empty', paused: false, loop: false, instance: s.instance, cueId: s.cueId };
        }
        return {
          ...common,
          producer: 'video',
          file: s.file,
          segment: { start: s.start, length: s.length },
          position: positionOf(s),
          paused: s.paused,
          loop: s.loop,
          ...(s.queued ? { queued: s.queued } : {}),
          ...(s.instance ? { instance: s.instance } : {}),
          ...(s.cueId ? { cueId: s.cueId } : {}),
        };
      });
      const reply = { ok: true, v: 2, channel, session: fake.session, observedAt: Date.now(), slots };
      if (fake.holdNext) {
        fake.holdNext = false;
        await new Promise<void>((release) => (fake.hold = { release }));
      }
      return json(route, reply);
    }
    if (path === '/act') {
      const a = body.action!;
      fake.verbs.push(a.verb);
      const addr = `${a.slot.channel}-${a.slot.layer}`;
      if (a.verb === 'take' || a.verb === 'out') fake.generation[addr] = (fake.generation[addr] ?? 0) + 1;
      let instance: string | undefined;
      if (a.verb === 'take' && a.item) {
        instance = `${fake.session}.${++count}`;
        fake.slots[addr] = {
          file: a.item.name,
          start: 0,
          length: LENGTHS[a.item.name] ?? 30,
          position: 0,
          at: Date.now(),
          paused: false,
          loop: !!a.loop,
          instance,
          ...(a.cueId ? { cueId: a.cueId } : {}),
          ...(fake.arriveAfter ? { arriving: fake.arriveAfter } : {}),
        };
      }
      if (a.verb === 'out') fake.slots[addr] = undefined;
      const s = fake.slots[addr];
      if (s && (a.verb === 'pause' || a.verb === 'resume')) {
        s.position = positionOf(s);
        s.at = Date.now();
        s.paused = a.verb === 'pause';
      }
      return json(route, { ok: true, v: 2, raw: '202 OK', generation: fake.generation[addr] ?? 0, session: fake.session, ...(instance ? { instance } : {}) });
    }
    return json(route, { ok: true, v: 2, items: [], raw: '202 OK' });
  });
  return fake;
}

/** A production holding a graphic and two server clips on 2-10: OPENER (15 s) and GIORNO (60 s). */
async function productionWithClips(page: Page): Promise<void> {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await openProductionWithCurrent(page, 'Evening News');
  // evaluateInPage: the function ends in a store mutation, the window e2e/_evaluate.ts closes.
  await evaluateInPage(page, async () => {
    const { loadShows, addPlayoutItem } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.name === 'Evening News')!;
    addPlayoutItem(show.id, { adapter: 'casparcg', kind: 'media', name: 'OPENER', frames: 375, fps: 25, channel: 2 });
    addPlayoutItem(show.id, { adapter: 'casparcg', kind: 'media', name: 'GIORNO', frames: 1500, fps: 25, channel: 2 });
  });
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(3);
}

const row = (page: Page, text: string) => page.locator('.pd-cue', { hasText: text });

async function select(page: Page, text: string) {
  await row(page, text).getByTestId('select-cue').click();
  await expect(page.getByTestId('playout-cue-status')).toHaveAttribute('data-state', 'ok');
}

async function take(page: Page, text: string) {
  await select(page, text);
  await page.getByTestId('verb-take').click();
  await expect(row(page, text)).toContainText('ON AIR');
}

/** Move the fake server's clip on a slot so that this many seconds of it remain. */
function leave(fake: Fake, addr: string, remaining: number) {
  const s = fake.slots[addr]!;
  s.position = s.length - remaining;
  s.at = Date.now();
}

const clock = (page: Page) => page.getByTestId('clip-clock');
const clockTime = (page: Page) => page.getByTestId('clip-clock-time');

test('vMix reads a playing cue, restores the exact production after reload, and marks a foreign replacement', async ({ page }, info) => {
  const folder = 'C:/Videos';
  const file = 'Replays/Opening.mp4';
  const vmix = fakeVmix(8, { folder, files: { [folder]: {
    '': [{ name: 'Replays', kind: 'folder' }],
    Replays: [{ name: file, kind: 'movie', frames: 1500, fps: 25 }],
  } } });
  await installFakeBridge(page.context(), { vmix });
  await seedSettings(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await openProductionWithCurrent(page, 'Evening News');
  const { showId, cueId, itemId, copyId } = await evaluateInPage(page, async () => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const show = shows.loadShows().find(s => s.name === 'Evening News')!;
    const { cueId } = shows.addPlayoutItem(show.id, { adapter: 'vmix', kind: 'media', name: 'Replays/Opening.mp4', mediaKind: 'movie', layer: 0, frames: 1500, fps: 25 });
    const copy = shows.duplicateShowChecked(show.id).show;
    if (!copy || !cueId) throw new Error('Both productions and their shared cue must be saved.');
    return { showId: show.id, cueId, itemId: copy.cues!.find(c => c.id === cueId)!.sourceId, copyId: copy.id };
  });
  await settleDurableWrites(page);
  const clip = page.getByTestId('cue-' + cueId);
  await clip.getByTestId('select-cue').click();
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  await expect.poll(() => vmix.routes.filter(route => route === '/state').length).toBeGreaterThan(0);

  const staleRead = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const staleSettled = Promise.withResolvers<void>();
  const freshRequested = Promise.withResolvers<void>();
  const releaseFresh = Promise.withResolvers<void>();
  let holding = false;
  const hold = async (route: Route) => {
    if (route.request().method() !== 'POST' || route.request().postDataJSON()?.outputUrl) return route.fallback();
    if (holding) {
      freshRequested.resolve();
      await releaseFresh.promise;
      return route.fallback();
    }
    holding = true;
    const snapshot = vmix.reply('/state', { target: { adapter: 'vmix' } });
    staleRead.resolve();
    await release.promise;
    try {
      await route.fulfill({ status: 200, json: snapshot, headers: { 'Access-Control-Allow-Origin': '*' } });
    } finally {
      staleSettled.resolve();
    }
  };
  await page.route(BRIDGE + '/state', hold);
  try {
    await staleRead.promise;
    await page.getByTestId('verb-take').click();
    await expect(clip).toContainText('ON AIR');
    release.resolve();
    await staleSettled.promise;
    // The serial poll must have processed the old reply before it can ask again. Hold the
    // new reply until the row proves it survived the stale one.
    await freshRequested.promise;
    await expect(clip).toContainText('ON AIR');
    await expect(clip.getByTestId('cue-replaced')).toHaveCount(0);
    releaseFresh.resolve();
    await expect(clockTime(page)).toHaveText(/^-0:5[0-9]$/);
    const before = await clockTime(page).textContent();
    await expect(clockTime(page)).not.toHaveText(before!);
    await expect(clip.getByTestId('cue-replaced')).toHaveCount(0);
    expect(vmix.media!.actions).toMatchObject([{ action: {
      verb: 'take', cueId: 'vmix:' + JSON.stringify([showId, cueId, itemId]), slot: { adapter: 'vmix', player: 'clips' },
    } }]);
  } finally {
    release.resolve();
    releaseFresh.resolve();
    await page.unroute(BRIDGE + '/state', hold);
  }

  await page.reload();
  await expect(clip).toContainText('ON AIR');
  await expect(clockTime(page)).toHaveText(/^-/);
  await page.screenshot({ path: info.outputPath('vmix-clock-after-reload.png') });
  vmix.players.clips = { ...vmix.players.clips, position: 59.8, loop: true, playerCompleted: true };
  await expect(clock(page)).toContainText('HOLDING');
  await expect(clockTime(page).locator('.pd-clipclock-num')).toHaveText(/^\+\d+:\d\d$/);
  await expect(clip.getByTestId('cue-length')).toHaveText('0:00');
  await expect(clip).toContainText('ON AIR');
  await page.goto('/app#/production/' + copyId);
  await expect(clip).toBeVisible();
  const beforeCopyRead = vmix.routes.filter(route => route === '/state').length;
  await expect.poll(() => vmix.routes.filter(route => route === '/state').length).toBeGreaterThan(beforeCopyRead);
  await expect(clip).not.toContainText('ON AIR');
  await expect(clock(page)).toHaveCount(0);
  await page.goto('/app#/production/' + showId);
  await expect(clip).toContainText('ON AIR');

  const { generation } = vmix.players.clips;
  vmix.players.clips = { player: 'clips', layer: 0, generation, producer: 'other', playerOccupied: true, paused: false, loop: false };
  await expect(clip.getByTestId('cue-replaced')).toBeVisible();
  await expect(clip).not.toContainText('ON AIR');
  await expect(clock(page)).toHaveCount(0);
  await expect(page.getByTestId('verb-out')).toBeDisabled();
  await page.screenshot({ path: info.outputPath('vmix-clip-replaced.png') });
  expect(vmix.media!.actions).toHaveLength(1);
});

test('the clock counts the segment the server reports, warns at 10 and 5, then holds and counts up', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await productionWithClips(page);
  await take(page, 'OPENER');

  await expect(clock(page)).toBeVisible();
  await expect(clock(page)).toContainText('ON AIR 2-10');
  await expect(clock(page)).toHaveAttribute('data-phase', 'counting');
  await expect(clock(page)).toHaveAttribute('data-estimated', 'false');
  await expect(page.getByTestId('clip-clock-then')).toHaveText('then holds the last frame');

  // A TRIMMED clip: the server reports a 7.5 s segment 5 s into a longer file, and the clock counts
  // the segment, never the file. The row's length column counts with it.
  Object.assign(fake.slots['2-10']!, { start: 5, length: 7.5, position: 0, at: Date.now() });
  await expect(clockTime(page)).toHaveText(/^-0:0[678]$/);
  await expect(clock(page)).toHaveAttribute('data-phase', 'warning');
  await expect(row(page, 'OPENER').getByTestId('cue-length')).toHaveText(/^-0:0[5-8]$/);

  leave(fake, '2-10', 4.2);
  await expect(clock(page)).toHaveAttribute('data-phase', 'final');
  await expect(clockTime(page)).toHaveText(/^-0:0[2345]$/);

  // At the end it holds the last frame: amber, counting up, and still on air.
  leave(fake, '2-10', 0);
  await expect(clock(page)).toHaveAttribute('data-phase', 'holding');
  await expect(clockTime(page)).toHaveText(/^HOLDING \+0:0\d$/);
  await expect(clockTime(page)).toHaveText('HOLDING +0:01', { timeout: 4000 });
  await expect(page.getByTestId('verb-out')).toBeEnabled();
});

test('a clip the server has not put on the layer yet stays ON AIR, counting from the Take', async ({ page }) => {
  // Measured on the real 2.5.0: the first reading after `202 PLAY OK` can show the layer empty.
  // The Bridge still vouches for its instance then, and the page keeps the clip up; treating that
  // reading as "ended" took every freshly taken clip off air on the real server.
  await seedSettings(page);
  const fake = await fakeBridge(page, { arriveAfter: 3 });
  await productionWithClips(page);
  // Watch the row itself, from before the Take: once ON AIR, it must not leave it for a single
  // moment while the clip arrives. (Watching from after the Take would miss a first reading that
  // lands at once, and a later one that puts the row back would hide it.)
  await row(page, 'OPENER').evaluate((el) => {
    const w = window as unknown as { droppedOffAir: number };
    w.droppedOffAir = 0;
    let wasOn = false;
    new MutationObserver(() => {
      if (el.classList.contains('on-air')) wasOn = true;
      else if (wasOn) w.droppedOffAir += 1;
    }).observe(el, { attributes: true, attributeFilter: ['class'] });
  });
  await take(page, 'OPENER');
  const calls = fake.stateCalls;
  await expect.poll(() => fake.stateCalls, { timeout: 15_000 }).toBeGreaterThan(calls + 3);
  expect(await page.evaluate(() => (window as unknown as { droppedOffAir: number }).droppedOffAir), 'times the row left ON AIR').toBe(0);
  await expect(row(page, 'OPENER')).toContainText('ON AIR');
  await expect(clock(page)).toHaveAttribute('data-phase', 'counting');
  await expect(clock(page)).toHaveAttribute('data-estimated', 'false');
  await expect(page.getByTestId('verb-out')).toBeEnabled();
});

test('PAUSED stops the count and Resume moves it on; a looping clip never warns', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await productionWithClips(page);
  await take(page, 'GIORNO');
  leave(fake, '2-10', 9.5);
  await expect(clock(page)).toHaveAttribute('data-phase', 'warning');

  await page.getByTestId('playout-pause').click();
  await expect(clock(page)).toHaveAttribute('data-phase', 'paused');
  await expect(clockTime(page)).toHaveText(/^PAUSED -0:(08|09|10)$/);
  const paused = await clockTime(page).textContent();
  // Readings keep landing while paused, and none moves the number.
  const calls = fake.stateCalls;
  await expect.poll(() => fake.stateCalls).toBeGreaterThan(calls + 2);
  await expect(clockTime(page)).toHaveText(paused!);

  await page.getByTestId('playout-resume').click();
  await expect(clock(page)).not.toHaveAttribute('data-phase', 'paused');

  // Looping: its own time, small, and never a warning, even in its last seconds.
  fake.slots['2-10']!.loop = true;
  leave(fake, '2-10', 3);
  await expect(clock(page)).toHaveAttribute('data-phase', 'looping');
  await expect(page.getByTestId('clip-clock-then')).toHaveText('loops until Out');
});

test('a Bridge from before phase 2: the clock counts from the Take, and says it is estimated', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page, { old: true });
  await productionWithClips(page);
  await take(page, 'OPENER');
  await expect(clock(page)).toHaveAttribute('data-estimated', 'true');
  await expect(page.getByTestId('clip-clock-estimated')).toBeVisible();
  await expect(clockTime(page)).toHaveText(/^-0:1[345]$/);
  // It never asks an old Bridge for a state it cannot give.
  expect(fake.stateCalls).toBe(0);
});

test('the Bridge gone mid-clip: the count carries on, and says estimated after three seconds', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await productionWithClips(page);
  await take(page, 'GIORNO');
  await expect(clock(page)).toHaveAttribute('data-estimated', 'false');
  await expect(page.getByTestId('clip-clock-estimated')).toHaveCount(0);
  fake.gone = true;
  await expect(clock(page)).toHaveAttribute('data-estimated', 'true', { timeout: 6000 });
  await expect(clockTime(page)).toHaveText(/^-0:5\d$/);
});

test('a reading from before a Take that lands after it is ignored', async ({ page }) => {
  // Plan §18, case 14. Without the generation check the held reading - OPENER, under the
  // generation before GIORNO's Take - would say GIORNO's slot holds somebody else's clip.
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await productionWithClips(page);
  await take(page, 'OPENER');
  await expect(clock(page)).toHaveAttribute('data-estimated', 'false');
  fake.holdNext = true;
  await expect.poll(() => fake.hold !== null).toBe(true);
  await take(page, 'GIORNO');
  fake.hold!.release();
  fake.hold = null;
  // Readings after the stale one land too, and GIORNO stays ON AIR, never "replaced".
  const calls = fake.stateCalls;
  await expect.poll(() => fake.stateCalls).toBeGreaterThan(calls + 2);
  await expect(row(page, 'GIORNO')).toContainText('ON AIR');
  await expect(row(page, 'GIORNO').getByTestId('cue-replaced')).toHaveCount(0);
  await expect(clock(page)).toContainText('GIORNO');
});

test('the clock and the rows move with the server; the page does not re-render with them', async ({ page }) => {
  // Plan §18, case 15. The page re-renders on timers of its own (the header's session clock once a
  // second, the monitors' state polls), and React folds updates together, so counting renders over
  // a stretch of real time cannot tell a reading's render from a timer's. So every timer on the
  // page is FROZEN (Playwright's clock) and readings are driven one at a time - a tab coming back
  // into view reads the server at once - so the only thing that can render anything is a reading.
  // Each one redraws the clock and none redraws the page. Mutation-tested by subscribing the page
  // to the timing part: the page then renders with every reading and this fails.
  await page.clock.install();
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await productionWithClips(page);
  const pageRenders = () => page.getByTestId('production-page').evaluate((el) => Number(el.getAttribute('data-renders')));
  const clockRenders = () => clock(page).evaluate((el) => Number(el.getAttribute('data-renders')));

  await take(page, 'GIORNO');
  await expect(clock(page)).toHaveAttribute('data-estimated', 'false');
  // With time running, readings arrive twice a second and the clock redraws with them.
  const [c0, calls0] = [await clockRenders(), fake.stateCalls];
  await expect.poll(() => fake.stateCalls, { timeout: 4000 }).toBeGreaterThanOrEqual(calls0 + 4);
  expect((await clockRenders()) - c0).toBeGreaterThanOrEqual(4);

  // Now freeze every timer, let whatever was in flight land, and read six times by hand.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  const settled = fake.stateCalls;
  await expect.poll(async () => {
    const before = await pageRenders();
    await page.waitForTimeout(300);
    return (await pageRenders()) - before;
  }).toBe(0);
  const p0 = await pageRenders();
  for (let i = 0; i < 6; i += 1) {
    const [calls, drawn] = [fake.stateCalls, await clockRenders()];
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect.poll(() => fake.stateCalls).toBeGreaterThan(calls);
    await expect.poll(clockRenders, { message: 'the clock redraws with a reading' }).toBeGreaterThan(drawn);
  }
  expect(fake.stateCalls - settled).toBeGreaterThanOrEqual(6);
  const moved = (await pageRenders()) - p0;
  expect(moved, `the page rendered ${moved} times over six readings`).toBe(0);
});

test('a clip ended on the server takes the row, Out and All out with it', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await productionWithClips(page);
  await take(page, 'GIORNO');
  await expect(page.getByTestId('verb-out')).toBeEnabled();
  await expect(page.getByTestId('verb-out-all')).toBeEnabled();

  // Somebody stops 2-10 from another client: nothing of this rundown is up any more.
  fake.slots['2-10'] = undefined;
  await expect(row(page, 'GIORNO')).not.toContainText('ON AIR');
  await expect(clock(page)).toHaveCount(0);
  await expect(page.getByTestId('verb-out')).toBeDisabled();
  await expect(page.getByTestId('verb-out-all')).toBeDisabled();
  await expect(page.getByTestId('playout-on-air')).toHaveCount(0);
});

test('a reload finds its own clip by instance; another client\'s take is "replaced", a restarted Bridge\'s unidentified', async ({ page }) => {
  // Plan §18, case 17.
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await productionWithClips(page);
  await take(page, 'OPENER');

  // RELOAD mid-clip: the Bridge still knows the instance and its cue, so the row and the clock
  // come back exactly - matched by the instance, never by the file's name.
  await page.reload();
  await expect(row(page, 'OPENER')).toContainText('ON AIR');
  await expect(clock(page)).toContainText('OPENER');
  await expect(clock(page)).toHaveAttribute('data-estimated', 'false');

  // The same file taken again from another client: the Bridge no longer vouches for it.
  await select(page, 'OPENER');
  fake.slots['2-10']!.instance = undefined;
  await expect(row(page, 'OPENER').getByTestId('cue-replaced')).toBeVisible();
  await expect(row(page, 'OPENER')).not.toContainText('ON AIR');
  await expect(page.getByTestId('verb-out')).toBeDisabled();
  await expect(clock(page)).toHaveCount(0);

  // Taking it again puts it back as this page's own.
  await takeSettled(page);
  await page.getByTestId('verb-take').click();
  await expect(row(page, 'OPENER')).toContainText('ON AIR');
  await expect(row(page, 'OPENER').getByTestId('cue-replaced')).toHaveCount(0);

  // A restarted Bridge: a new session, and an instance it never minted. What plays is listed as
  // unidentified, and no cue is guessed from the file's name.
  fake.session = 'c0ffee';
  await page.reload();
  await page.getByTestId('production-status').click();
  await expect(page.getByTestId('server-unidentified')).toContainText('Unidentified item on 2-10');
  await expect(page.getByTestId('server-unidentified')).toContainText('OPENER');
  await expect(row(page, 'OPENER')).not.toContainText('ON AIR');
  await expect(clock(page)).toHaveCount(0);
});

test('NEXT ON SERVER: a clip waiting behind another on its slot says so', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await productionWithClips(page);
  await take(page, 'OPENER');
  await expect(row(page, 'GIORNO').getByTestId('cue-next-on-server')).toHaveCount(0);
  fake.slots['2-10']!.queued = { file: 'GIORNO', auto: true };
  await expect(row(page, 'GIORNO').getByTestId('cue-next-on-server')).toHaveText('NEXT ON SERVER');
  await expect(row(page, 'OPENER').getByTestId('cue-next-on-server')).toHaveCount(0);
});

test('a server clip shows as a STILL: its picture and length on PREVIEW, its picture under PROGRAM', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page);
  await productionWithClips(page);
  await select(page, 'OPENER');
  await expect(page.getByTestId('preview-still-tag')).toHaveText('STILL');
  await expect(page.getByTestId('preview-length')).toHaveText('0:15');
  await expect(page.getByTestId('program-still-tag')).toHaveCount(0);
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('program-still-tag')).toHaveText('STILL');
  // PROGRAM shows no time: the clock beside it does.
  await expect(page.locator('.pd-pgm [data-testid="preview-length"]')).toHaveCount(0);
});

test('with no picture to show, PROGRAM names the server clip instead of standing blank', async ({ page }) => {
  // A server whose media scanner is not running has no thumbnails (measured on the real 2.5.0).
  await seedSettings(page);
  await fakeBridge(page, { noThumbnails: true });
  await productionWithClips(page);
  await take(page, 'OPENER');
  const program = page.locator('.pd-pgm');
  await expect(program).toContainText('OPENER plays on the server');
  await expect(program).not.toContainText('Nothing on air');
  await expect(page.getByTestId('program-still-tag')).toHaveCount(0);
  await expect(page.getByTestId('preview-server')).toContainText('OPENER');
});

test('the tab coming back into view reads the server at once', async ({ page }) => {
  // Plan §18, case 16. A hidden tab's timers are slowed by the browser, so a return re-reads.
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await productionWithClips(page);
  // Nothing on air: the idle pace is three seconds, so a reading straight after one is the wake.
  const before = fake.stateCalls;
  await expect.poll(() => fake.stateCalls).toBeGreaterThan(before);
  const after = fake.stateCalls;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => fake.stateCalls, { timeout: 800 }).toBeGreaterThan(after);
});

test('on a phone the clock sits in the stacked column, and the verbs stay pinned', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedSettings(page);
  await fakeBridge(page);
  await productionWithClips(page);
  await take(page, 'GIORNO');
  await expect(clock(page)).toBeVisible();
  const [monitors, clockBox, rail] = await Promise.all([
    page.locator('.pd-monitors').boundingBox(),
    clock(page).boundingBox(),
    page.locator('#pd-rundown').boundingBox(),
  ]);
  expect(clockBox!.y, 'under the monitors').toBeGreaterThanOrEqual(monitors!.y + monitors!.height - 1);
  expect(clockBox!.y + clockBox!.height, 'above the rundown').toBeLessThanOrEqual(rail!.y + 1);
  // Never inside the verb bar pinned to the bottom of the screen.
  expect(await page.getByTestId('production-verbs').locator('[data-testid="clip-clock"]').count()).toBe(0);
});

test('P pauses the clip on air and P again resumes it; held, typed into a box, or off the Playout screen it does nothing more', async ({ page }) => {
  // docs/CLIP_PLAYBACK_PLAN.md §18 case 19: the key is a named verb in the one keymap
  // (components/playoutKeys.ts), a toggle, and bound only while playout is on screen.
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await productionWithClips(page);
  await take(page, 'GIORNO');
  // The selection walks on ahead while a clip plays: P still reaches the clip on air, the one the
  // clock follows.
  await row(page, 'OPENER').getByTestId('select-cue').click();
  await parkFocusOffControls(page);
  await page.keyboard.press('p');
  await expect.poll(() => fake.verbs.at(-1)).toBe('pause');
  await expect(clock(page)).toHaveAttribute('data-phase', 'paused');
  await page.keyboard.press('p');
  await expect.poll(() => fake.verbs.at(-1)).toBe('resume');
  await expect(clock(page)).not.toHaveAttribute('data-phase', 'paused');

  // A HELD P is one press: an auto-repeating toggle would pause and resume the clip over and over.
  const before = fake.verbs.length;
  await holdKeyRepeats(page, 8, 'KeyP', 'p');
  await page.waitForTimeout(400);
  expect(fake.verbs.slice(before)).toEqual([]);

  // Typing a p into the note is typing.
  await page.getByTestId('cue-note').click();
  await page.keyboard.type('pp');
  await expect(page.getByTestId('cue-note')).toHaveValue('pp');
  await page.waitForTimeout(300);
  expect(fake.verbs.slice(before)).toEqual([]);

  // On the Data workspace the monitors are not on screen, and the key is not the operator's.
  await parkFocusOffControls(page);
  const url = page.url();
  await page.evaluate(() => (location.hash = `${location.hash}/data`));
  await expect(page.getByTestId('tab-data')).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('p');
  await page.waitForTimeout(400);
  expect(fake.verbs.slice(before)).toEqual([]);
  expect(page.url()).not.toBe(url);
});

// ── AN IMPORTED CLOCK ON THE PLAYOUT PAGE (docs/work-specs/jev-svg-import, row 11, AC-8, AC-9) ──
// The clock an author picks on their own artwork, each mode with only its own controls: counting up
// waits for Start, a duration starts on the Take, and a target time counts to its instant with no
// Start, Pause or Reset, painted in hours from an hour. The match-clock runtime and wire under it
// are pinned in scripts/imported-clock-wire.test.mjs and scripts/clock-target.test.mjs.

const SCORE_CLOCK_SVG = fileURLToPath(new URL('./fixtures/jev-svg/dev/score-clock-1.svg', import.meta.url));
/** The time the designer drew on the clock layer. */
const DRAWN = '12:08';
const CLOCK_EVENTS = ['clock_start', 'clock_pause', 'clock_reset'];

/** The score-clock fixture built with its clock in `mode` (the wizard's own draft and assembler),
 *  saved as the working graphic and put in a new production. */
async function importedClockProduction(page: Page, mode: 'count-up' | 'duration' | 'target-time', target?: string): Promise<void> {
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(
    async ({ markup, mode, target }) => {
      const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
      const D = await __noacgImport('/src/components/wizard/import/draft.ts');
      const { svgSourceRevision } = await __noacgImport('/src/ai/svgInterpretation/contract.ts');
      const { IMPORTED_SVG } = await __noacgImport('/src/templates/importedDesign/svg.ts');
      const { formatTemplate } = await __noacgImport('/src/format/formatCode.ts');
      const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
      const { useDocKindStore } = await __noacgImport('/src/store/docKindStore.ts');
      const { saveProject } = await __noacgImport('/src/model/project.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const draft = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
      const row = draft.svgFields.find((f) => f.on && f.clock)!;
      const svgClock = { candidateId: row.candidateId, mode, revision: svgSourceRevision(draft.designSvg!.markup), ...(target ? { target } : {}) };
      const template = await formatTemplate(IMPORTED_SVG.create({ designSvg: D.svgDesignOptions({ ...draft, svgClock }) }));
      useTemplateStore.getState().applyTemplate(template, { resetSampleData: true });
      useDocKindStore.getState().setKind('spx');
      const made = useTemplateStore.getState();
      saveProject(made.template, made.baseline, { graphicId: made.saved.graphicId, dirty: made.saved.dirty }, made.aiSpec, made.aiThread);
      const failure = await commitDurableWrites();
      if (failure) throw new Error(failure);
    },
    { markup: readFileSync(SCORE_CLOCK_SVG, 'utf8'), mode, target },
  );
  await openProductionWithCurrent(page, 'Match Night');
  await page.getByTestId('cue-list').locator('.pd-cue').first().getByTestId('select-cue').click();
}

const airClock = (page: Page) => page.frameLocator('[data-testid="program-stage"] iframe').locator('.imported-design-clock');
const secondsOf = (text: string | null) => {
  const parts = (text ?? '').trim().split(':').map(Number);
  return parts.reduce((total, n) => total * 60 + n, 0);
};

test('an imported count-up waits for Start; Pause holds it and Reset returns to the drawn time', async ({ page }) => {
  await importedClockProduction(page, 'count-up');
  await page.getByTestId('verb-take').click();
  const clock = airClock(page);
  await expect(clock).toHaveText(DRAWN);
  for (const event of CLOCK_EVENTS) await expect(page.getByTestId(`cue-action-${event}`)).toBeVisible();
  // Taken, it holds: the operator starts it, and nothing is running to pause yet.
  await expect(page.getByTestId('cue-action-clock_pause')).toBeDisabled();
  await page.waitForTimeout(1500);
  await expect(clock).toHaveText(DRAWN);
  await page.getByTestId('cue-action-clock_start').click();
  await expect(page.getByTestId('cue-action-clock_pause')).toBeEnabled();
  await expect.poll(async () => secondsOf(await clock.textContent()), { timeout: 5000 }).toBeGreaterThan(secondsOf(DRAWN));
  await page.getByTestId('cue-action-clock_pause').click();
  // Held once the graphic's machine says so (the button greys from the monitor's own state).
  await expect(page.getByTestId('cue-action-clock_pause')).toBeDisabled();
  const held = await clock.textContent();
  await page.waitForTimeout(1500);
  await expect(clock).toHaveText(held!);
  await page.getByTestId('cue-action-clock_reset').click();
  await expect(clock).toHaveText(DRAWN);
});

test('an imported duration starts on the Take and counts down from its drawn time', async ({ page }, testInfo) => {
  await importedClockProduction(page, 'duration');
  await page.getByTestId('verb-take').click();
  const clock = airClock(page);
  // No Start pressed: the Take started it.
  await expect.poll(async () => secondsOf(await clock.textContent()), { timeout: 5000 }).toBeLessThan(secondsOf(DRAWN));
  for (const event of CLOCK_EVENTS) await expect(page.getByTestId(`cue-action-${event}`)).toBeVisible();
  const field = page.getByTestId(`cue-field-${await clock.getAttribute('id')}`);
  await field.fill('0:30');
  await page.getByTestId('verb-update').click();
  await expect.poll(async () => secondsOf(await clock.textContent())).toBeLessThan(30);
  await page.getByTestId('cue-action-clock_reset').click();
  await expect(clock).toHaveText(DRAWN);
  await field.fill('0:30');
  await page.getByTestId('verb-update').click();
  await page.getByTestId('verb-out').click();
  await field.fill('0:30');
  await page.getByTestId('verb-take').click();
  await expect(clock).toHaveAttribute('data-start', '0:30');
  await expect.poll(async () => secondsOf(await clock.textContent())).toBeLessThan(30);
  await testInfo.attach('Same-value off-air duration', { body: await page.screenshot(), contentType: 'image/png' });
});

test('an imported target time shows hours, offers no Start, Pause or Reset, and no live mode choice', async ({ page }) => {
  // Three hours and forty minutes on, to the minute, in UTC: the clock reads 3:39:xx.
  const at = new Date(Math.ceil((Date.now() + (3 * 60 + 40) * 60_000) / 60_000) * 60_000);
  const target = `${at.toISOString().slice(0, 16)}:00+00:00[UTC]`;
  await importedClockProduction(page, 'target-time', target);
  const clock = airClock(page);
  await page.getByTestId('verb-take').click();
  await expect(clock).toHaveText(/^3:(39|40):\d\d$/);
  const left = secondsOf(await clock.textContent());
  expect(Math.abs(left - (at.getTime() - Date.now()) / 1000), 'it counts to the instant').toBeLessThan(5);
  for (const event of CLOCK_EVENTS) await expect(page.getByTestId(`cue-action-${event}`)).toHaveCount(0);
  await expect(page.locator('select', { hasText: /Counts (up|down)/ })).toHaveCount(0);
  // An Out and a second Take do not restart it: it still counts to the same instant.
  await page.getByTestId('verb-out').click();
  await page.getByTestId('verb-take').click();
  await expect.poll(async () => Math.abs(secondsOf(await clock.textContent()) - (at.getTime() - Date.now()) / 1000), { timeout: 5000 }).toBeLessThan(5);
});

test('editing a target time: a time the clocks skip asks for another and says what it still counts to', async ({ page }) => {
  await page.goto('/app');
  await dropSvg(page, SCORE_CLOCK_SVG);
  await page.getByTestId('map-svg-clock-mode').selectOption('target-time');
  const reads = page.getByTestId('map-svg-clock-target-reads');
  await page.getByTestId('map-svg-clock-target-zone').selectOption('Europe/Helsinki');
  await page.getByTestId('map-svg-clock-target-date').fill('2031-03-30');
  await page.getByTestId('map-svg-clock-target-time').fill('19:00');
  await expect(reads).toContainText('2031');
  await expect(reads).not.toContainText('still counts');
  // Helsinki skips 03:00-03:59 on 2031-03-30.
  await page.getByTestId('map-svg-clock-target-time').fill('03:30');
  await expect(reads).toContainText('The clocks skip that time. Choose another.');
  await expect(reads).toContainText(/still counts to .*2031.*(19[:.]00|7[:.]00)/);
});

test('an undated target that passes into a DST fold before Finish is asked there, and no door builds until it is answered (#1898)', async ({ page }) => {
  // 03:10 summer time in Helsinki on the eve of the fall-back night: 03:30 typed alone is today's.
  await page.clock.install({ time: new Date('2026-10-24T00:10:00Z') });
  await page.goto('/app');
  await dropSvg(page, SCORE_CLOCK_SVG);
  await page.getByTestId('map-svg-clock-mode').selectOption('target-time');
  await page.getByTestId('map-svg-clock-target-zone').selectOption('Europe/Helsinki');
  await page.getByTestId('map-svg-clock-target-time').fill('03:30');
  await expect(page.getByTestId('map-svg-clock-target-reads')).toContainText('2026');
  await page.getByTestId('wz-skip-to-finish').click();
  const fold = page.getByTestId('wz-finish-clock-fold');
  const exportDoor = page.getByTestId('wz-finish-export');
  // Still ahead: nothing to ask.
  await expect(exportDoor).toBeEnabled();
  await expect(fold).toHaveCount(0);
  // It passes while Finish is open; its next occurrence, tomorrow's 03:30, happens twice.
  await page.clock.fastForward('30:00');
  await expect(fold).toBeVisible();
  await expect(fold).toContainText('Which one');
  await expect(fold.getByTestId('wz-finish-clock-fold-pick').locator('option:not([disabled])')).toHaveCount(2);
  await expect(exportDoor).toBeDisabled();
  await expect(page.getByTestId('wz-finish-production-go')).toBeDisabled();
  // The second one (winter time) is chosen, and the graphic is built counting to it.
  await fold.getByTestId('wz-finish-clock-fold-pick').selectOption('later');
  await expect(fold).toHaveCount(0);
  await expect(exportDoor).toBeEnabled();
  await exportDoor.click();
  await expect(page.getByTestId('export-window')).toBeVisible();
  const built = await evaluateInPage(page, async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { clockTargetStart } = await __noacgImport('/src/templates/behaviours/clock.ts');
    const doc = new DOMParser().parseFromString(useTemplateStore.getState().template.html, 'text/html');
    return { start: doc.querySelector('.imported-design-clock')?.getAttribute('data-start'), later: clockTargetStart('2026-10-25T03:30:00+02:00[Europe/Helsinki]') };
  });
  expect(built.later).toBeTruthy();
  expect(built.start).toBe(built.later);
});

for (const boundary of ['while Finish is open', 'at a door press']) {
  test(`an undated target that passes into a DST gap ${boundary} is corrected before building (#2118)`, async ({ page }) => {
    // 03:10 winter time in Helsinki, a day before the clocks skip tomorrow's 03:30.
    await page.clock.install({ time: new Date('2027-03-27T01:10:00Z') });
    await page.goto('/app');
    await dropSvg(page, SCORE_CLOCK_SVG);
    await page.getByTestId('map-svg-clock-mode').selectOption('target-time');
    await page.getByTestId('map-svg-clock-target-zone').selectOption('Europe/Helsinki');
    await page.getByTestId('map-svg-clock-target-time').fill('03:30');
    await page.getByTestId('wz-skip-to-finish').click();
    const gap = page.getByTestId('wz-finish-clock-gap');
    const doors = ['wz-finish-export', 'wz-finish-production-go', 'wz-finish-edit-artwork'];
    for (const id of doors) await expect(page.getByTestId(id)).toBeEnabled();
    await expect(gap).toHaveCount(0);
    if (boundary === 'at a door press') {
      // Date changes without running the wake timer: the enabled door must recheck before building.
      await page.clock.setSystemTime(new Date('2027-03-27T01:40:00Z'));
      await page.getByTestId('wz-finish-export').click();
      await expect(page.getByTestId('export-window')).toHaveCount(0);
    } else await page.clock.fastForward('30:00');
    await expect(gap).toBeVisible();
    for (const id of doors) await expect(page.getByTestId(id)).toBeDisabled();
    if (process.env.NOACG_SHOTS) await page.screenshot({ path: `${process.env.NOACG_SHOTS}/finish-clock-gap-${boundary.replaceAll(' ', '-')}.png` });
    const time = page.getByTestId('wz-finish-clock-gap-time');
    await expect(time).toHaveValue('03:30');
    // Another skipped time and an empty field must both leave the doors blocked.
    await time.fill('03:15');
    await expect(gap).toBeVisible();
    await expect(time).toHaveValue('03:15');
    for (const id of doors) await expect(page.getByTestId(id)).toBeDisabled();
    await time.fill('');
    for (const id of doors) await expect(page.getByTestId(id)).toBeDisabled();
    // An unambiguous future time resolves on Finish itself; the build stores that exact instant.
    await time.fill('04:30');
    await expect(gap).toHaveCount(0);
    for (const id of doors) await expect(page.getByTestId(id)).toBeEnabled();
    // The correction is today's next 04:30, not the skipped date tomorrow. Confirm it in view
    // before a door builds it, with the complete zone rather than the browser's own zone.
    const targetSummary = page.locator('.wz-finish-summary > div').filter({ has: page.getByText('Clock target', { exact: true }) });
    await expect(targetSummary).toBeVisible();
    await expect(targetSummary).toContainText(/Mar.*27.*2027|27.*Mar.*2027/);
    await expect(targetSummary).toContainText(/0?4:30/);
    await expect(targetSummary).toContainText('Europe/Helsinki');
    let expectedTarget = '2027-03-27T04:30:00+02:00[Europe/Helsinki]';
    if (boundary === 'while Finish is open') {
      // Keep Finish open through two successive targets: after the stored instant passes,
      // the next resolved occurrence must keep waking the summary too (including the DST shift).
      await page.clock.fastForward('51:00');
      await expect(targetSummary).toContainText(/Mar.*28.*2027|28.*Mar.*2027/);
      await page.clock.fastForward('23:00:00');
      await expect(targetSummary).toContainText(/Mar.*29.*2027|29.*Mar.*2027/);
      await expect(targetSummary).toContainText(/0?4:30/);
      await expect(targetSummary).toContainText('Europe/Helsinki');
      expectedTarget = '2027-03-29T04:30:00+03:00[Europe/Helsinki]';
    }
    await page.getByTestId('wz-finish-export').click();
    await expect(page.getByTestId('export-window')).toBeVisible();
    const built = await evaluateInPage(page, async (target) => {
      const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
      const { clockTargetStart } = await __noacgImport('/src/templates/behaviours/clock.ts');
      const doc = new DOMParser().parseFromString(useTemplateStore.getState().template.html, 'text/html');
      return { start: doc.querySelector('.imported-design-clock')?.getAttribute('data-start'), expected: clockTargetStart(target) };
    }, expectedTarget);
    expect(built.expected).toBeTruthy();
    expect(built.start).toBe(built.expected);
  });
}
