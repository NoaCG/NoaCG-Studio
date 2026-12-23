// covers: src/components/home/{ProductionPage,CueRundown,ServerCueEditor,ClipClock}.tsx
// covers: src/control/{cuePlayback,serverPlayout,serverState,playoutLink,playoutProtocol}.ts
// covers: src/model/shows.ts
// covers: src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/control/takeBlockers.ts, src/control/serverVerbs.ts
// covers: src/control/bridgeWatch.ts
// covers: src/control/{graphicVerbs,verbView,verbDispatch,airState,cueDraft}.ts
// focus
//
// PLAY NEXT (docs/CLIP_PLAYBACK_PLAN.md §6.4, §6.6 and §6.10, phase 3): a clip that plays the next
// clip on its layer, found in the rundown as it stands at the Take and named where the choice is
// made; one Take sends the whole run to NoaCG Bridge as a sequence; the clip clock counts TO STUDIO
// with every fade's overlap taken off; the server's own switch moves ON AIR down the rundown; and Out
// in the middle stops it. The Bridge is faked at the network layer (e2e/_fakeBridge.ts, shared with
// e2e/playout-folders.spec.ts), and its `/state` answers from a model of what the Bridge's runner
// does - each file after the one before, a fade in starting that long before the end - on a clock the
// test moves. The runner itself is tested against a stateful fake CasparCG in cli/test/runner.test.mjs.

import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { settleDurableWrites } from './_durable';
import { evaluateInPage } from './_evaluate';
import { fakeBridge, fakeVmix, seedSettings, type Fake } from './_fakeBridge';

/** A production: its graphic, then the given server media, each on its own item. */
async function production(page: Page, media: Record<string, unknown>[]): Promise<void> {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await openProductionWithCurrent(page, 'Evening News');
  await evaluateInPage(
    page,
    async (list) => {
      const { loadShows, addPlayoutItem } = await __noacgImport('/src/model/shows.ts');
      const show = loadShows().find((s) => s.name === 'Evening News')!;
      for (const m of list) addPlayoutItem(show.id, { adapter: 'casparcg', kind: 'media', channel: 2, ...m } as never);
    },
    media,
  );
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(1 + media.length);
}

const row = (page: Page, text: string) => page.locator('.pd-cue', { hasText: text });

async function select(page: Page, text: string): Promise<void> {
  await row(page, text).getByTestId('select-cue').click();
  await expect(page.getByTestId('playout-cue-status')).toHaveAttribute('data-state', 'ok');
}

const clockTime = (page: Page) => page.getByTestId('clip-clock-time');
const clockThen = (page: Page) => page.getByTestId('clip-clock-then');

/** Seconds since the run on 2-10 started, by the fake server's clock, which runs as the wall's does. */
const played = (fake: Fake) => (Date.now() + fake.skew - fake.runs['2-10']!.startedAt) / 1000;
/** Puts the run on 2-10 exactly this many seconds in, however long the page took to get here. */
const playTo = (fake: Fake, seconds: number) => {
  fake.skew += (seconds - played(fake)) * 1000;
};

/**
 * The clip clock counts down to these moments of the run on 2-10, in seconds from its start. The
 * run plays on while the page is read, so the number is held against the server's own time at that
 * instant: a fixed number would only be right for a second or two after the Take. The page redraws
 * a moment after the second changes, and a clock one second low would look right in that moment, so
 * each read waits for that moment to pass.
 */
async function expectCountdown(page: Page, fake: Fake, ends: { studio?: number; clip: number }, next: string): Promise<void> {
  const inTime = async (locator: ReturnType<typeof clockTime>, line: (seconds: string) => string, end: number) => {
    await expect(async () => {
      await page.waitForTimeout(Math.max(0, ((end - played(fake)) % 1) - 0.7) * 1000);
      const before = end - played(fake);
      const text = (await locator.innerText({ timeout: 1000 })).replace(/\s+/g, ' ');
      const after = end - played(fake);
      expect(text).toBe(line(String(Math.ceil(before)).padStart(2, '0')));
      expect(Math.ceil(after), 'the second changed during the read').toBe(Math.ceil(before));
    }).toPass({ intervals: [100], timeout: 7000 });
  };
  if (ends.studio !== undefined) await inTime(clockTime(page), (s) => `TO STUDIO -0:${s}`, ends.studio);
  await inTime(clockThen(page), (s) => `clip -0:${s} · next ${next}`, ends.clip);
}

test('Play next names the clip it plays, past what it skips, and is off with the reason when none qualifies', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page);
  await production(page, [
    { name: 'OPENER', mediaKind: 'movie', frames: 375, fps: 25 },
    { name: 'STING', mediaKind: 'audio', frames: 75, fps: 25 },
    { name: 'GIORNO', mediaKind: 'movie', frames: 1500, fps: 25 },
    { name: 'BLIP', mediaKind: 'movie', frames: 25, fps: 25 },
    { name: 'LOGO', mediaKind: 'still' },
  ]);

  // OPENER on 2-10: the next clip on 2-10 is GIORNO, past the sting on 2-5 (owner, Q3).
  await select(page, 'OPENER');
  await expect(page.getByTestId('clip-end-next')).toBeEnabled();
  await page.getByTestId('clip-end-next').click();
  await expect(page.getByTestId('clip-end-hint')).toHaveText('Then plays GIORNO (cue 4, after STING on 2-5)');
  await expect(row(page, 'OPENER').getByRole('img', { name: 'Plays the next clip on its layer' })).toBeVisible();

  // GIORNO: the next on its layer is a second and a half, too short to queue the one after it in time.
  await select(page, 'GIORNO');
  await expect(page.getByTestId('clip-end-next')).toBeDisabled();
  await expect(page.getByTestId('clip-end-next')).toHaveAttribute('title', 'Play next is off: the next clip is shorter than 2 seconds.');
  await expect(page.getByTestId('clip-end-hint')).toHaveText('Holds its last frame until Out · Play next is off: the next clip is shorter than 2 seconds');
  // BLIP: a still never ends, so nothing after it could play.
  await select(page, 'BLIP');
  await expect(page.getByTestId('clip-end-next')).toHaveAttribute('title', 'Play next is off: the next cue on 2-10 is a still, which never ends.');
  // The sting on 2-5 has nothing after it on its own layer.
  await select(page, 'STING');
  await expect(page.getByTestId('clip-end-next')).toHaveAttribute('title', 'Play next is off: no clip after this one plays on 2-5.');

  // A cue that already says Play next when the rundown no longer gives it a clip to play - set on
  // a production edited elsewhere - is not taken as a Hold in silence.
  await evaluateInPage(page, async () => {
    const { loadShows, setCuePlayback } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.name === 'Evening News')!;
    const giorno = show.cues!.find((c) => c.label === 'GIORNO')!;
    setCuePlayback(show.id, giorno.id, { end: 'next' });
  });
  await settleDurableWrites(page);
  await page.reload();
  await select(page, 'GIORNO');
  // The taken cue's own Play next must be found: its Take is off, saying why, never taken as a Hold.
  await expect(page.getByTestId('playout-take-blocked')).toHaveText(
    'This cue plays the next clip, but the next clip is shorter than 2 seconds. Set another ending to take it.',
  );
  await expect(page.getByTestId('verb-take')).toBeDisabled();
});

test('one Take plays the run as a sequence: TO STUDIO less the overlaps, ON AIR follows the server, Out stops it', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, [
    { name: 'ALPHA', mediaKind: 'movie', frames: 250, fps: 25 },
    { name: 'BRAVO', mediaKind: 'movie', frames: 250, fps: 25 },
    { name: 'CHARLIE', mediaKind: 'movie', frames: 250, fps: 25 },
  ]);
  await select(page, 'ALPHA');
  await page.getByTestId('clip-end-next').click();
  await select(page, 'BRAVO');
  await page.getByTestId('clip-end-next').click();
  await page.getByTestId('clip-fade-in-long').click();
  await select(page, 'CHARLIE');
  await page.getByTestId('clip-end-clear').click();
  await page.getByTestId('clip-fade-in-long').click();
  await page.getByTestId('clip-fade-out-short').click();

  await select(page, 'ALPHA');
  await page.getByTestId('verb-take').click();
  await expect(row(page, 'ALPHA')).toContainText('ON AIR');
  // ONE action: the run, each file with its own settings and the last with its own ending.
  expect(fake.actions).toHaveLength(1);
  const cueIds = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return Object.fromEntries(loadShows()[0].cues!.map((c) => [c.label, c.id]));
  });
  expect(fake.actions[0]).toEqual({
    verb: 'sequence',
    slot: { adapter: 'casparcg', channel: 2, layer: 10 },
    entries: [
      { item: { kind: 'media', name: 'ALPHA' }, cueId: cueIds.ALPHA, media: { kind: 'movie', seconds: 10 } },
      { item: { kind: 'media', name: 'BRAVO' }, cueId: cueIds.BRAVO, playback: { fadeIn: 1 }, media: { kind: 'movie', seconds: 10 } },
      { item: { kind: 'media', name: 'CHARLIE' }, cueId: cueIds.CHARLIE, playback: { end: 'clear', fadeOut: 0.5, fadeIn: 1 }, media: { kind: 'movie', seconds: 10 } },
    ],
  });

  // Three 10-second clips joined by two 1-second fades end after 28 seconds, not 30 (§18 case 18).
  await expectCountdown(page, fake, { studio: 28, clip: 10 }, 'BRAVO 0:10');
  await expect(row(page, 'BRAVO').getByTestId('cue-next-on-server')).toBeVisible();

  // The server switches to B by itself 9 seconds in: ON AIR moves with it, the clip's own time is B's.
  playTo(fake, 9.5);
  await expect(row(page, 'BRAVO')).toContainText('ON AIR');
  await expect(row(page, 'ALPHA')).not.toContainText('ON AIR');
  await expectCountdown(page, fake, { studio: 28, clip: 19 }, 'CHARLIE 0:10');
  // No timer on the page moved anything: the selection stays where the operator left it.
  await expect(row(page, 'ALPHA').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');

  // In its last seconds the warning is on TO STUDIO.
  playTo(fake, 23.5);
  await expect(page.getByTestId('clip-clock')).toHaveAttribute('data-phase', 'final');

  // Out in the middle: the one on air goes, and nothing else is sent or airs.
  playTo(fake, 18.5);
  await expect(row(page, 'CHARLIE')).toContainText('ON AIR');
  await select(page, 'CHARLIE');
  await page.getByTestId('verb-out').click();
  await expect(row(page, 'CHARLIE')).not.toContainText('ON AIR');
  // With CHARLIE's own fade out: the Bridge mixes the layer to nothing, which also takes anything
  // queued behind it away (cli/test/runner.test.mjs).
  expect(fake.actions.at(-1)).toEqual({ verb: 'out', slot: { adapter: 'casparcg', channel: 2, layer: 10 }, item: { kind: 'media', name: 'CHARLIE' }, fadeOut: 0.5 });
  await expect(page.getByTestId('clip-clock')).toHaveCount(0);
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
});

test('Play next on vMix: one Take plays the run on its player, ON AIR follows it, and Out stops it', async ({ page }, info) => {
  const folder = 'C:/Videos';
  const files = ['ALPHA.mp4', 'BRAVO.mp4', 'CHARLIE.mp4'];
  const vmix = fakeVmix(8, {
    folder, timed: true, sequences: true,
    files: { [folder]: { '': [...files.map((name) => ({ name, kind: 'movie', frames: 250, fps: 25 })), { name: 'STING.wav', kind: 'audio', frames: 75, fps: 25 }] } },
  });
  const media = vmix.media!;
  await seedSettings(page);
  await fakeBridge(page, { vmix });
  const at = { adapter: 'vmix', channel: undefined, layer: 0, frames: 250, fps: 25 };
  await production(page, [
    { ...at, name: files[0], mediaKind: 'movie' },
    { ...at, name: 'STING.wav', mediaKind: 'audio', frames: 75 },
    { ...at, name: files[1], mediaKind: 'movie' },
    { ...at, name: files[2], mediaKind: 'movie' },
  ]);
  // The next clip on the same player, past the audio file on the other one.
  await select(page, 'ALPHA');
  await page.getByTestId('clip-end-next').click();
  await expect(page.getByTestId('clip-end-hint')).toHaveText('Then plays BRAVO.mp4 (cue 4, after STING.wav on NoaCG Audio)');
  await select(page, 'BRAVO');
  await page.getByTestId('clip-end-next').click();
  await page.getByTestId('clip-fade-in-long').click();
  await select(page, 'CHARLIE');
  await page.getByTestId('clip-end-clear').click();

  await select(page, 'ALPHA');
  await page.getByTestId('verb-take').click();
  await expect(row(page, 'ALPHA')).toContainText('ON AIR');
  expect(media.actions).toHaveLength(1);
  const identity = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    return Object.fromEntries(show.cues!.map((c) => [c.label.replace('.mp4', ''), 'vmix:' + JSON.stringify([show.id, c.id, c.sourceId])]));
  });
  expect(media.actions[0].action).toEqual({
    verb: 'sequence',
    slot: { adapter: 'vmix', player: 'clips' },
    entries: [
      { item: { kind: 'media', name: files[0] }, cueId: identity.ALPHA, media: { kind: 'movie', seconds: 10 } },
      { item: { kind: 'media', name: files[1] }, cueId: identity.BRAVO, playback: { fadeIn: 1 }, media: { kind: 'movie', seconds: 10 } },
      { item: { kind: 'media', name: files[2] }, cueId: identity.CHARLIE, playback: { end: 'clear' }, media: { kind: 'movie', seconds: 10 } },
    ],
  });
  // One player shows one file at a time: a fade in overlaps nothing, so all 30 seconds count.
  await expect(clockTime(page)).toHaveText(/^TO STUDIO -0:(2[6-9]|30)$/);
  await expect(clockThen(page)).toHaveText(/next BRAVO\.mp4 0:10$/);
  // vMix gets each file only at its switch, so no file is marked as waiting on the server.
  await expect(row(page, 'BRAVO').getByTestId('cue-next-on-server')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('vmix-play-next.png') });

  // The Bridge plays the next file by itself, under the one Take.
  vmix.playNext('clips');
  await expect(row(page, 'BRAVO')).toContainText('ON AIR');
  await expect(row(page, 'ALPHA')).not.toContainText('ON AIR');
  await expect(clockThen(page)).toHaveText(/next CHARLIE\.mp4 0:10$/);

  // A reload finds the run again on the Bridge's word alone.
  await page.reload();
  await expect(row(page, 'BRAVO')).toContainText('ON AIR');
  await expect(clockThen(page)).toHaveText(/next CHARLIE\.mp4 0:10$/);

  await select(page, 'BRAVO');
  await page.getByTestId('verb-out').click();
  await expect(row(page, 'BRAVO')).not.toContainText('ON AIR');
  expect(media.actions).toHaveLength(2);
  expect(media.actions[1].action).toMatchObject({ verb: 'out-player-held', slot: { adapter: 'vmix', player: 'clips' }, expectedPlayerInstance: expect.any(String) });
  await expect(page.getByTestId('clip-clock')).toHaveCount(0);

  // A clip already on air starts a run at its next Take: nothing is sent, and the note says so.
  await select(page, 'CHARLIE');
  await page.getByTestId('verb-take').click();
  await expect(row(page, 'CHARLIE')).toContainText('ON AIR');
  await select(page, 'BRAVO');
  await page.getByTestId('clip-end-hold').click();
  await page.getByTestId('verb-take').click();
  await expect(row(page, 'BRAVO')).toContainText('ON AIR');
  await page.getByTestId('clip-end-next').click();
  await expect(page.getByTestId('production-note')).toContainText('it applies at the next Take: vMix starts Play next with a Take.');
  expect(media.actions).toHaveLength(4);
  await expect(row(page, 'BRAVO')).toContainText('ON AIR');
});

test('a looping clip switched to Play next while it plays finishes its pass, then the next plays (issue #763)', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state', 'playback', 'sequence', 'ending'] });
  await production(page, [
    { name: 'OPENER', mediaKind: 'movie', frames: 250, fps: 25 },
    { name: 'SHOW', mediaKind: 'movie', frames: 250, fps: 25 },
  ]);
  await select(page, 'OPENER');
  await page.getByTestId('clip-end-loop').click();
  await page.getByTestId('verb-take').click();
  await expect(row(page, 'OPENER')).toContainText('ON AIR');
  expect(fake.actions).toHaveLength(1);
  // A Bridge that changes the ending as the clip plays: no "applies at the next Take".
  await expect(page.getByTestId('clip-end-hint')).toHaveText('Repeats until Out');

  // Twenty-three seconds in, in its third pass, the host is ready.
  fake.skew += 23_000;
  await page.getByTestId('clip-end-next').click();
  const showId = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows()[0].cues!.find((c) => c.label === 'SHOW')!.id;
  });
  await expect.poll(() => fake.actions.length).toBe(2);
  expect(fake.actions[1]).toEqual({
    verb: 'ending',
    slot: { adapter: 'casparcg', channel: 2, layer: 10 },
    item: { kind: 'media', name: 'OPENER' },
    then: [{ item: { kind: 'media', name: 'SHOW' }, cueId: showId, media: { kind: 'movie', seconds: 10 } }],
  });
  await expect(page.getByTestId('production-note')).toHaveText('✓ OPENER then plays SHOW');
  await expect(page.getByTestId('clip-end-hint')).toHaveText('Then plays SHOW (cue 3)');
  // The clip clock counts the rest of this pass, then the next clip.
  await expectCountdown(page, fake, { clip: 10 }, 'SHOW 0:10');
  await expect(row(page, 'OPENER')).toContainText('ON AIR');

  // At the end of the pass the server plays SHOW.
  fake.skew += 8_000;
  await expect(row(page, 'SHOW')).toContainText('ON AIR');
  await expect(row(page, 'OPENER')).not.toContainText('ON AIR');
  expect(fake.actions).toHaveLength(2);
});

test('an older Bridge without the ending verb sends nothing and says the ending applies at the next Take', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, [
    { name: 'OPENER', mediaKind: 'movie', frames: 250, fps: 25 },
    { name: 'SHOW', mediaKind: 'movie', frames: 250, fps: 25 },
  ]);
  await select(page, 'OPENER');
  await page.getByTestId('clip-end-loop').click();
  await page.getByTestId('verb-take').click();
  await expect(row(page, 'OPENER')).toContainText('ON AIR');
  await page.getByTestId('clip-end-next').click();
  await expect(page.getByTestId('clip-end-hint')).toHaveText('Then plays SHOW (cue 3) · applies at the next Take');
  expect(fake.actions.map((a) => a.verb)).toEqual(['take']);
});

test('an older clip learns its kind from the server\'s list; one the list does not have cannot join a sequence', async ({ page }) => {
  // §18 case 5. Items saved before the kind was kept: the page asks the server's list once.
  await seedSettings(page);
  await fakeBridge(page, { list: [{ name: 'ALPHA', kind: 'movie', frames: 250, fps: 25 }] });
  await production(page, [
    { name: 'ALPHA', frames: 250, fps: 25 },
    { name: 'BRAVO', frames: 250, fps: 25 },
  ]);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { loadShows } = await __noacgImport('/src/model/shows.ts');
        return loadShows()[0].playoutItems!.map((i) => i.mediaKind ?? null);
      }),
    )
    .toEqual(['movie', null]);
  await select(page, 'ALPHA');
  await expect(page.getByTestId('clip-end-next')).toHaveAttribute('title', "Play next is off: the next clip on 2-10 is not in the server's list yet, so its kind is not known.");
  // Named by the operator in the cue's settings, it can.
  await select(page, 'BRAVO');
  await page.getByTestId('clip-kind').selectOption('movie');
  await select(page, 'ALPHA');
  await expect(page.getByTestId('clip-end-next')).toBeEnabled();
});

test('the rundown reads at a glance: each kind its own colour, and a file the server lacks says MEDIA OFFLINE on its row', async ({ page }) => {
  // GOALS outcome 5. The owner, after three live streams: "with just a glance, know that it's a
  // sound file, that's a video file, and that's a graphic", and an offline file "very obvious,
  // like 'media offline', bright red". The server's list has ALPHA and THEME, not GONE.
  await seedSettings(page);
  await fakeBridge(page, { list: [{ name: 'ALPHA', kind: 'movie', frames: 250, fps: 25 }, { name: 'THEME', kind: 'audio', frames: 250, fps: 25 }] });
  await production(page, [
    { name: 'ALPHA', mediaKind: 'movie', frames: 250, fps: 25 },
    { name: 'THEME', mediaKind: 'audio', frames: 250, fps: 25 },
    { name: 'GONE', mediaKind: 'movie', frames: 250, fps: 25 },
  ]);
  const offline = page.getByTestId('cue-media-offline');
  await expect(offline).toHaveCount(1);
  await expect(row(page, 'GONE').getByTestId('cue-media-offline')).toHaveText(/MEDIA OFFLINE/);
  await expect(row(page, 'GONE').getByTestId('cue-media-offline')).toHaveAttribute('title', /GONE is not on the CasparCG server/);
  await expect(row(page, 'GONE')).toHaveClass(/media-offline/);
  for (const known of ['ALPHA', 'THEME', 'Hairline']) {
    await expect(row(page, known)).not.toHaveClass(/media-offline/);
    await expect(row(page, known).getByTestId('cue-media-offline')).toHaveCount(0);
  }
  // Each kind wears its own colour on its icon: graphic, video and audio all differ, and none is
  // the plain grey every icon used to share.
  const tone = (text: string) => row(page, text).getByTestId('cue-kind').evaluate((el) => getComputedStyle(el).backgroundColor);
  const tones = [await tone('Hairline'), await tone('ALPHA'), await tone('THEME')];
  expect(new Set(tones).size).toBe(3);
  expect(tones).not.toContain('rgba(0, 0, 0, 0)');
  if (process.env.NOACG_ROW_A_SHOT) await page.locator('#pd-rundown').screenshot({ path: process.env.NOACG_ROW_A_SHOT });
});
