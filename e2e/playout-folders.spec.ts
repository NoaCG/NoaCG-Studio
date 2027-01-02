// covers: src/control/heldRow.ts, src/components/home/rowClick.ts, src/components/home/{ProductionPage,CueRundown,FolderRow,FolderEditor,ServerCueEditor,PlayoutMonitors}.tsx
// covers: src/model/{shows,showFolders,rundownRows}.ts
// covers: src/control/{folderAir,serverPlayout,serverState,cuePlayback,playoutLink}.ts
// covers: src/components/home/{OscCueEditor,LockedCuesDialog}.tsx, src/control/oscSend.ts, src/model/controlCue.ts
// covers: src/model/heldCue.ts
// covers: src/components/home/HttpCueEditor.tsx, src/control/httpSend.ts, src/control/controlSend.ts
// covers: src/components/home/MidiCueEditor.tsx, src/control/midiSend.ts
// covers: src/components/home/useCueBridge.ts, src/control/bridgeLook.ts
// covers: src/components/home/CompanionCueEditor.tsx, src/components/home/useCompanionLook.ts, src/control/companionSend.ts, src/components/home/ObsSceneCueEditor.tsx, src/components/home/useObsScenes.ts, src/control/obsSceneSend.ts
// covers: src/components/playoutKeys.ts, src/control/keyOwner.ts, src/styles/playout-dashboard.css
// covers: src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/control/liveCue.ts, src/control/cueItems.ts
// covers: src/components/home/ProductionShell.tsx, src/components/home/useFolderCollapse.ts
// covers: src/model/{folderCollapse,rundownFind}.ts
// covers: src/control/cueWords.ts
// covers: src/control/takeBlockers.ts, src/control/serverVerbs.ts
// covers: src/control/bridgeWatch.ts
// covers: src/components/home/useRundownAuthoring.ts
// covers: src/control/folderPlayout.ts, src/control/oscMarks.ts, src/components/tabSuggest.ts
// covers: src/control/airState.ts, src/control/sessionWire.ts
// covers: src/control/graphicVerbs.ts, src/control/verbDispatch.ts, src/control/verbView.ts
// covers: src/control/cueDraft.ts
// covers: src/model/obsScenes.ts, src/components/home/PlayoutPanel.tsx
// covers: src/components/home/ObsScenesSettings.tsx, src/components/PlayoutSettingsDialog.tsx, src/control/obsSceneRows.ts
// covers: src/components/home/LiveDock.tsx, src/control/liveDock.ts, src/app/router.ts
// covers: src/components/home/Operate.tsx, src/components/home/OperateText.tsx, src/control/operate.ts
// covers: src/components/home/Multiview.tsx, src/control/multiview.ts, src/components/home/ProgramStage.tsx
// covers: src/components/home/ProductionExportDialog.tsx, src/export/showExport.ts
// covers: src/components/home/PinStrip.tsx, src/control/pinChips.ts, src/model/profile.ts
// covers: src/components/home/useAskHold.ts, src/components/home/useAskHold.css, src/control/askFirst.ts, src/model/askFirst.ts
// focus
//
// A RUNDOWN'S FOLDERS (docs/CLIP_PLAYBACK_PLAN.md §6.2, §6.5, §6.6 and §7, phase 4). The rundown half:
// a shift-click range and New folder, a header row with its cues under it on one line each, collapse,
// the ⋯ menus, a drag in and out of a folder by the thirds of a row with one write per drag, a refused
// drop said and nothing moved, the arrow keys over the rows as drawn, and a folder write that did not
// land said as such. The air half: One by one takes nothing by itself, Play through sends one
// sequence on the folder's slot (round again with Loop the folder, on a Bridge that can), and All
// together starts every cue in it and says which it could not. NoaCG Bridge is faked at the network
// layer (e2e/_fakeBridge.ts); its runner is tested against a stateful fake CasparCG in cli/test.

import { test, expect, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { addCatalogGraphic, bootstrapGraphic } from './_create';
import { settleDurableWrites } from './_durable';
import { armFirstPaint, firstPaintMs } from './_dock';
import { evaluateInPage } from './_evaluate';
import { fakeBridge, fakeVmix, seedSettings } from './_fakeBridge';
import { holdKeyRepeats, parkFocusOffControls } from './_keys';
import { armStorageFailure, fillStorage, freeStorage, refuseNextProductionSave } from './_storage';

/** What a spec lays out through the record's own writers before the page loads: more graphics
 *  (each a copy of Hairline under its own name, with its own cue), cue settings by label, and folders
 *  by their cues' labels. */
interface Seed {
  graphics?: { name: string; layer?: number }[];
  playback?: Record<string, Record<string, unknown>>;
  folders?: { labels: string[]; name?: string; mode?: 'manual' | 'through' | 'together'; end?: 'loop'; layer?: number; collapsed?: boolean; scene?: true; shared?: true }[];
  /** The production's OBS scenes switch on (obs-scenes OS1a R2). */
  obsScenes?: true;
  /** The cues that go on air only when they are pressed, by label (model/onlyPressed.ts). */
  pressed?: string[];
  /** The cues that ask before they go on air, by label (model/askFirst.ts). */
  asks?: string[];
}

/** A production: the Hairline graphic's cue first, then the given server media, each on its own
 *  item, then what `seed` lays out. The seed is written, committed to disk, and only then is the
 *  production page opened, so the page boots once per test and mounts on the seeded rundown. That
 *  the rundown reads back the same from disk is the round-trip test's ("a seeded rundown reads back
 *  whole after a reload"), and each persistence test below reloads where it says so. */
async function production(page: Page, media: Record<string, unknown>[] = [], seed: Seed = {}): Promise<string> {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  // openProductionWithCurrent's steps, with the seed between the commit and the navigation.
  const showId = await evaluateInPage(
    page,
    async ({ list, seed }) => {
      const m = await __noacgImport('/src/model/shows.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const { useTemplateStore, flushPendingProject } = await __noacgImport('/src/store/templateStore.ts');
      const { useRouter } = await __noacgImport('/src/app/router.ts');
      const { show, error: notCreated } = m.createShowNamedChecked('Evening News');
      if (notCreated) throw new Error(`production: ${notCreated}`);
      const id = show.id;
      const { template, saved } = useTemplateStore.getState();
      // A refused write stops the seed here, by name, instead of failing a test on a partial rundown.
      const landed = (what: string, { error }: { error: string | null }) => {
        if (error) throw new Error(`production: ${what} refused: ${error}`);
      };
      landed('the first graphic', m.addGraphicToShow(id, template, { graphicId: saved.graphicId }));
      for (const g of seed.graphics ?? []) {
        landed(`graphic ${g.name}`, m.addGraphicToShow(id, { ...useTemplateStore.getState().template, name: g.name }));
        const pooled = m.loadShows().find((s) => s.id === id)!.graphics.find((x) => x.name === g.name)!;
        if (g.layer) m.setShowGraphicLayer(id, pooled.id, g.layer);
      }
      for (const x of list) m.addPlayoutItem(id, { adapter: 'casparcg', kind: 'media', channel: 2, ...x } as never);
      const idOf = (label: string) => m.loadShows().find((s) => s.id === id)!.cues!.find((c) => c.label === label)!.id;
      for (const [label, playback] of Object.entries(seed.playback ?? {})) m.setCuePlayback(id, idOf(label), playback as never);
      for (const f of seed.folders ?? []) {
        const { folderId, error: refused } = m.addFolderFromSelection(id, f.labels.map(idOf), f.name);
        if (!folderId) throw new Error(`production: folder ${f.labels.join(', ')} not made: ${refused}`);
        const named = `folder ${f.labels.join(', ')}`;
        if (f.mode) landed(`${named} mode ${f.mode}`, m.setFolderMode(id, folderId, f.mode));
        if (f.end || f.layer) m.setFolderPlayback(id, folderId, { ...(f.end ? { end: f.end } : {}), ...(f.layer ? { layer: f.layer } : {}) });
        if (f.collapsed) m.setFolderCollapsed(id, folderId, true);
        if (f.scene) landed(`${named} OBS scene`, m.setFolderObsScene(id, folderId, true));
        if (f.shared) landed(`${named} shared scene`, m.setFolderObsShared(id, folderId, true));
        // Some of these writers refuse without a reason, so what the seed asked for is read back.
        const kept = m.loadShows().find((s) => s.id === id)?.folders?.find((x) => x.id === folderId);
        const missing = [
          f.mode && kept?.mode !== f.mode && `mode ${f.mode}`,
          f.end && kept?.end !== f.end && `end ${f.end}`,
          f.layer && kept?.slot?.layer !== f.layer && `layer ${f.layer}`,
          f.collapsed && !kept?.collapsed && 'collapsed',
          f.scene && !kept?.obsScene && 'OBS scene',
          f.shared && !kept?.obsShared && 'shared scene',
        ].filter(Boolean);
        if (missing.length) throw new Error(`production: ${named} did not keep ${missing.join(', ')}`);
      }
      if (seed.pressed) landed('only when pressed', m.writeShowChange(id, (show) => ({ ...show, cues: show.cues!.map((c) => (seed.pressed!.includes(c.label) ? { ...c, onlyPressed: true as const } : c)) })));
      if (seed.asks) landed('ask first', m.writeShowChange(id, (show) => ({ ...show, cues: show.cues!.map((c) => (seed.asks!.includes(c.label) ? { ...c, askFirst: true as const } : c)) })));
      if (seed.obsScenes) landed('OBS scenes', m.setShowObsScenes(id, true));
      // The new graphic's autosave is still on its debounce; it lands now, not during the test,
      // where it would count as a rundown write or meet a storage failure the test arms.
      flushPendingProject();
      const failure = await commitDurableWrites();
      if (failure) throw new Error(`production: ${failure}`);
      useRouter.getState().navigate({ view: 'production', id });
      // Answer from a later task: the page mounts in the microtasks behind `navigate` (rule
      // e2e/async-whose-last-act-starts-work).
      await new Promise((resolve) => setTimeout(resolve));
      return id;
    },
    { list: media, seed },
  );
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('cue-list').locator('.pd-cue, .pd-folder').first()).toBeVisible();
  return showId;
}

/** What the fake Bridge was sent, one line each: `take 2-10 ALPHA`, `out 2-5`, `sequence 2-10 A,B`. */
function sent(fake: { actions: { verb: string; slot: { channel: number; layer: number }; [k: string]: unknown }[] }): string[] {
  return fake.actions.map((a) => {
    const at = `${a.verb} ${a.slot.channel}-${a.slot.layer}`;
    if (a.verb === 'sequence') return `${at} ${(a.entries as { item: { name: string } }[]).map((e) => e.item.name).join(',')}${a.loop ? ' loop' : ''}`;
    if (a.verb === 'take') return `${at} ${(a.item as { name: string }).name}${a.loop ? ' loop' : ''}`;
    return at;
  });
}

async function holdFolder(page: Page, name: string): Promise<void> {
  await folder(page, name).getByTestId('select-folder').click();
  await expect(page.getByTestId('folder-editor')).toBeVisible();
  await parkFocusOffControls(page);
}

const CLIPS = [
  { name: 'ALPHA', mediaKind: 'movie', frames: 250, fps: 25 },
  { name: 'BRAVO', mediaKind: 'movie', frames: 250, fps: 25 },
  { name: 'CHARLIE', mediaKind: 'movie', frames: 250, fps: 25 },
];

const list = (page: Page) => page.getByTestId('cue-list');
const cue = (page: Page, text: string) => list(page).locator('.pd-cue', { hasText: text });
const folder = (page: Page, name: string) => list(page).locator('.pd-folder', { hasText: name });
/** The rows as drawn: a cue by its name, a header as `[name]`, a cue in a folder indented as `  name`. */
async function drawn(page: Page): Promise<string[]> {
  return list(page)
    .locator('.pd-cue, .pd-folder')
    .evaluateAll((rows) =>
      rows.map((r) => {
        const name = (r.querySelector('.pd-cue-label strong') as HTMLElement).innerText;
        if (r.classList.contains('pd-folder')) return `[${name}]`;
        return r.classList.contains('in-folder') ? `  ${name}` : name;
      }),
    );
}

async function selectCue(page: Page, text: string, shift = false): Promise<void> {
  await cue(page, text).getByTestId('select-cue').click({ modifiers: shift ? ['Shift'] : [] });
}

/** Select `from`, shift-click `to`, and make a folder of the range. */
async function folderOf(page: Page, from: string, to: string): Promise<void> {
  await selectCue(page, from);
  await selectCue(page, to, true);
  await page.getByTestId('new-folder').click();
  await expect(page.getByTestId('rundown-range')).toHaveCount(0);
}

/** Count the library's writes from here on: every saved change of the record announces one. */
async function countWrites(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const w = window as unknown as { __writes: number };
    w.__writes = 0;
    window.addEventListener('spx-data-changed', () => (w.__writes += 1));
  });
  return () => page.evaluate(() => (window as unknown as { __writes: number }).__writes);
}

/** Pick a row up by its grip and hold it: the first move starts the drag. */
async function pickUp(page: Page, row: Locator): Promise<void> {
  const box = (await row.locator('.pd-grip').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 4, { steps: 2 });
}

/** Move the held row over a third of another, so the list is told where it aims. Chromium fires
 *  `dragover` only on a move that stays over the element the last one reached (a move onto a new one
 *  is a `dragenter`), so the pointer settles there with two more small moves. */
async function aimAt(page: Page, row: Locator, band: 'top' | 'middle' | 'bottom'): Promise<void> {
  const box = (await row.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + (band === 'top' ? 3 : band === 'bottom' ? box.height - 3 : box.height / 2);
  await page.mouse.move(x, y, { steps: 4 });
  await page.mouse.move(x + 1, y);
  await page.mouse.move(x, y);
}

/** Drag a row onto another by the third of it the pointer lands in, and let go there. */
async function drag(page: Page, from: Locator, to: Locator, band: 'top' | 'middle' | 'bottom'): Promise<void> {
  await pickUp(page, from);
  await aimAt(page, to, band);
  await page.mouse.up();
}

test('shift-click selects over the rows as drawn, New folder makes a One by one folder of them, each row one line', async ({ page }) => {
  await production(page, CLIPS);
  await selectCue(page, 'ALPHA');
  await selectCue(page, 'CHARLIE', true);
  // The range: its count and its verb, and nothing else moved - the cursor, PREVIEW, what SPACE takes.
  await expect(page.getByTestId('range-count')).toHaveText('3 selected');
  await expect(cue(page, 'ALPHA').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('preview-what')).toHaveText('ALPHA');
  await expect(list(page).locator('.pd-cue.in-range')).toHaveCount(3);

  const writes = await countWrites(page);
  await page.getByTestId('new-folder').click();
  await expect(folder(page, 'Folder 1')).toBeVisible();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  ALPHA', '  BRAVO', '  CHARLIE']);
  expect(await writes()).toBe(1);
  // A new folder plays one by one and says so, and the cursor stayed on the cue it was on.
  await expect(folder(page, 'Folder 1').getByTestId('folder-kind')).toHaveAttribute('aria-label', 'Folder · One by one · 3 cues');
  await expect(folder(page, 'Folder 1').getByTestId('folder-count')).toHaveText('3');
  await expect(cue(page, 'ALPHA').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('rundown-range')).toHaveCount(0);

  // ONE LINE A ROW, header and cues alike, at both widths the dashboard is built for.
  for (const width of [1920, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    const heights = await list(page).locator('.pd-cue, .pd-folder').evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().height));
    expect(heights, `row heights at ${width}`).toEqual(heights.map(() => 34));
    // A cue in a folder sits in from the rail by one step, under its header.
    const inset = await list(page).evaluate((l) => {
      const header = l.querySelector('.pd-folder')!.getBoundingClientRect().left;
      const member = l.querySelector('.pd-cue.in-folder')!.getBoundingClientRect().left;
      return member - header;
    });
    expect(inset).toBe(12);
  }

  // It survives a reload, as the record's.
  await settleDurableWrites(page);
  await page.reload();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  ALPHA', '  BRAVO', '  CHARLIE']);
});

test('the arrow keys walk the rows as drawn: a header is a stop, a collapsed folder hides its cues, and collapse is kept', async ({ page }) => {
  await production(page, CLIPS);
  await folderOf(page, 'ALPHA', 'BRAVO');
  await selectCue(page, 'Hairline');
  await parkFocusOffControls(page);

  await page.keyboard.press('ArrowDown');
  await expect(folder(page, 'Folder 1')).toHaveClass(/selected/);
  await expect(page.getByTestId('folder-editor')).toBeVisible();
  // PREVIEW shows the cue its first press takes (docs/CLIP_PLAYBACK_PLAN.md §20.1).
  await expect(page.getByTestId('preview-what')).toHaveText('ALPHA · next in Folder 1');
  // A held header is not a cue: no cue's editor stands beside the folder's panel.
  await expect(page.getByTestId('playout-cue-where')).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(cue(page, 'ALPHA').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('folder-editor')).toHaveCount(0);
  await page.keyboard.press('ArrowUp');
  await expect(folder(page, 'Folder 1')).toHaveClass(/selected/);

  // Collapsed: its cues are gone from the list and from the walk, and the header carries the count.
  // Collapse is this screen's, not the production's: the toggle writes nothing (AC-5).
  const writes = await countWrites(page);
  await folder(page, 'Folder 1').getByTestId('folder-toggle').click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', 'CHARLIE']);
  await parkFocusOffControls(page);
  await page.keyboard.press('ArrowDown');
  await expect(cue(page, 'CHARLIE').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('ArrowUp');
  await expect(folder(page, 'Folder 1')).toHaveClass(/selected/);
  await expect(folder(page, 'Folder 1').getByTestId('folder-count')).toHaveText('2');

  expect(await writes()).toBe(0);

  // It survives a reload in this browser, nothing opens it by itself, and the production does not
  // carry it.
  await settleDurableWrites(page);
  await page.reload();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', 'CHARLIE']);
  const stored = await page.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    return m.loadShows().find((s) => s.name === 'Evening News')!.folders!.map((f) => f.collapsed ?? null);
  });
  expect(stored).toEqual([null]);
});

test('opening a folder is personal: a stored collapse is only where a browser starts, and another tab and the production keep theirs', async ({ page }) => {
  await production(page, CLIPS, { folders: [{ labels: ['ALPHA', 'BRAVO'], collapsed: true }] });
  // A browser with no record of its own starts from what the production stored.
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', 'CHARLIE']);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(other.getByTestId('cue-list').locator('.pd-folder')).toHaveCount(1);
  const writes = await countWrites(page);
  await folder(page, 'Folder 1').getByTestId('folder-toggle').click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  ALPHA', '  BRAVO', 'CHARLIE']);
  expect(await writes()).toBe(0);
  // The other tab still shows it as it was.
  await expect(other.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(2);
  await other.close();
  // Reloaded, this browser keeps it open; the production still stores it collapsed.
  await page.reload();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  ALPHA', '  BRAVO', 'CHARLIE']);
  const stored = await page.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    return m.loadShows().find((s) => s.name === 'Evening News')!.folders!.map((f) => f.collapsed ?? null);
  });
  expect(stored).toEqual([true]);
  // A browser with no record of its own (this one, its record dropped) sees it as stored.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith('spx-gfx-folder-collapse:')) localStorage.removeItem(key);
  });
  await page.reload();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', 'CHARLIE']);
});

test('the menus: a folder from one cue, a cue moved into and out of one, a duplicate after its original, and Remove folder keeps the cues', async ({ page }) => {
  await production(page, CLIPS);
  await cue(page, 'BRAVO').getByTestId('cue-menu').click();
  await page.getByTestId('cue-new-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', 'ALPHA', '[Folder 1]', '  BRAVO', 'CHARLIE']);

  await cue(page, 'CHARLIE').getByTestId('cue-menu').click();
  await page.getByTestId('cue-into-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', 'ALPHA', '[Folder 1]', '  BRAVO', '  CHARLIE']);

  // A duplicate goes right after its original, in its folder, and carries its playback.
  await selectCue(page, 'BRAVO');
  await page.getByTestId('clip-end-loop').click();
  await cue(page, 'BRAVO').getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', 'ALPHA', '[Folder 1]', '  BRAVO', '  BRAVO copy', '  CHARLIE']);
  await expect(cue(page, 'BRAVO copy').getByTestId('cue-loop')).toBeVisible();
  await expect(cue(page, 'BRAVO copy').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');

  await cue(page, 'BRAVO copy').getByTestId('cue-menu').click();
  await page.getByTestId('delete-cue').click();
  await cue(page, 'BRAVO').first().getByTestId('cue-menu').click();
  await page.getByTestId('cue-out-of-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', 'ALPHA', '[Folder 1]', '  CHARLIE', 'BRAVO']);

  // The last cue out takes the folder with it.
  await cue(page, 'CHARLIE').getByTestId('cue-menu').click();
  await page.getByTestId('cue-out-of-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', 'ALPHA', 'CHARLIE', 'BRAVO']);

  await folderOf(page, 'ALPHA', 'BRAVO');
  await folder(page, 'Folder 1').getByTestId('folder-menu').click();
  await expect(page.getByTestId('remove-folder')).toHaveText('Remove folder (keeps its 3 cues)');
  await page.getByTestId('remove-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', 'ALPHA', 'CHARLIE', 'BRAVO']);
});

test('+ Add makes a folder in an empty rundown, which can be an OBS scene with nothing in it yet and takes a graphic by a drag (#3382)', async ({ page }) => {
  // A production with no graphics yet, its OBS scenes switch on, and a graphic in the library.
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const id = await evaluateInPage(page, async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { flushPendingProject, useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { useRouter } = await __noacgImport('/src/app/router.ts');
    flushPendingProject();
    for (const name of ['Strap', 'Bumper']) {
      const saved = createGraphic({ ...useTemplateStore.getState().template, name }, { name });
      if (saved.error) throw new Error(saved.error);
    }
    const { show, error } = m.createShowNamedChecked('Stream');
    if (error) throw new Error(error);
    m.setShowObsScenes(show.id, true);
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    useRouter.getState().navigate({ view: 'production', id: show.id });
    await new Promise((resolve) => setTimeout(resolve));
    return show.id;
  });
  await expect(page.getByTestId('production-page')).toBeVisible();
  const scenes = async () => {
    await settleDurableWrites(page);
    return page.evaluate(async (showId) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const { buildOutputPayload } = await __noacgImport('/src/control/hostedControl.ts');
      return ((await buildOutputPayload(loadShows().find((s) => s.id === showId)!)).scenes ?? []).map((s) => [s.name, s.graphics]);
    }, id);
  };

  // + Add offers New folder with nothing in the rundown, and it makes one.
  await page.getByTestId('rundown-add').click();
  await expect(page.getByTestId('menu-add-folder')).toBeDisabled();
  await page.getByTestId('menu-add-empty-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]']);
  await expect(folder(page, 'Folder 1').getByTestId('folder-count')).toHaveText('0');

  // Its menu makes it an OBS scene, published with nothing in it yet so OBS can be set up first.
  await folder(page, 'Folder 1').getByTestId('folder-menu').click();
  await page.getByTestId('folder-obs-scene-toggle').click();
  await expect(folder(page, 'Folder 1').getByTestId('folder-obs-scene')).toBeVisible();
  expect(await scenes()).toEqual([['Folder 1', []]]);

  // A graphic added lands at the end, above the empty folder, and a drag onto its header puts it in.
  await page.getByTestId('add-graphic-pick').selectOption({ label: 'Strap' });
  await page.getByTestId('add-graphic').click();
  await expect.poll(() => drawn(page)).toEqual(['Strap', '[Folder 1]']);
  await drag(page, cue(page, 'Strap'), folder(page, 'Folder 1'), 'middle');
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Strap']);
  expect(await scenes()).toEqual([['Folder 1', ['Strap']]]);

  // A second one stands after every cue, and survives a reload while it is empty.
  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-add-empty-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Strap', '[Folder 2]']);
  await settleDurableWrites(page);
  await page.reload();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Strap', '[Folder 2]']);

  // Empty folders are put in order by a drag of their headers, up or down, and keep it (#3393).
  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-add-empty-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Strap', '[Folder 2]', '[Folder 3]']);
  await drag(page, folder(page, 'Folder 3'), folder(page, 'Folder 2'), 'middle');
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Strap', '[Folder 3]', '[Folder 2]']);
  await drag(page, folder(page, 'Folder 3'), folder(page, 'Folder 2'), 'middle');
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Strap', '[Folder 2]', '[Folder 3]']);
  await drag(page, folder(page, 'Folder 3'), folder(page, 'Folder 2'), 'top');
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Strap', '[Folder 3]', '[Folder 2]']);
  await settleDurableWrites(page);
  await page.reload();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Strap', '[Folder 3]', '[Folder 2]']);
  // Among the cues it cannot stand: said while it hovers, and nothing moves.
  await pickUp(page, folder(page, 'Folder 2'));
  await aimAt(page, cue(page, 'Strap'), 'top');
  await expect(page.getByTestId('rundown-note')).toContainText('Add a cue to it first');
  await page.mouse.up();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Strap', '[Folder 3]', '[Folder 2]']);

  // With a folder held, + Add puts what it adds in that folder, in the same write (#3394).
  await folder(page, 'Folder 3').getByTestId('select-folder').click();
  await page.getByTestId('add-graphic-pick').selectOption({ label: 'Bumper' });
  await page.getByTestId('add-graphic').click();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Strap', '[Folder 3]', '  Bumper', '[Folder 2]']);
  // The folder is still held, so the next graphic would land in it too.
  await expect(folder(page, 'Folder 3')).toHaveClass(/selected/);
  await folder(page, 'Folder 2').getByTestId('select-folder').click();
  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-add-osc').click();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Strap', '[Folder 3]', '  Bumper', '[Folder 2]', '  OSC cue']);
  await folder(page, 'Folder 2').getByTestId('select-folder').click();
  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-add-http').click();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Strap', '[Folder 3]', '  Bumper', '[Folder 2]', '  OSC cue', '  HTTP cue']);
  expect(await scenes()).toEqual([['Folder 1', ['Strap']]]);

  // A drag of an empty folder's header moves that folder, even with a range of cues selected.
  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-add-empty-folder').click();
  await selectCue(page, 'Strap');
  await selectCue(page, 'Bumper', true);
  await pickUp(page, folder(page, 'Folder 4'));
  await aimAt(page, cue(page, 'HTTP cue'), 'bottom');
  await expect(page.getByTestId('rundown-note')).toContainText('Add a cue to it first');
  await page.mouse.up();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Strap', '[Folder 3]', '  Bumper', '[Folder 2]', '  OSC cue', '  HTTP cue', '[Folder 4]']);
});

test('OBS scenes: the switch offers a folder as a scene, which publishes its graphics; off, nothing shows and the payload is as before (obs-scenes OS1a R1 to R3, R10)', async ({ page }) => {
  const id = await production(page, CLIPS, { folders: [{ labels: ['Hairline', 'ALPHA'], name: 'Gameplay' }] });
  /** What a publish of the production would carry about scenes, and the folder's own flag. */
  const published = () =>
    page.evaluate(async (showId) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const { buildOutputPayload } = await __noacgImport('/src/control/hostedControl.ts');
      const show = loadShows().find((s) => s.id === showId)!;
      const payload = await buildOutputPayload(show);
      return { scenes: payload.scenes ?? null, flagged: show.folders?.[0]?.obsScene === true, folder: show.folders?.[0]?.id };
    }, id);
  const menu = async () => {
    await folder(page, 'Gameplay').getByTestId('folder-menu').click();
    await expect(page.getByTestId('remove-folder')).toBeVisible();
  };

  // Off: no folder offers a scene, and nothing is published about one.
  await menu();
  await expect(page.getByTestId('folder-obs-scene-toggle')).toHaveCount(0);
  await page.keyboard.press('Escape');
  expect((await published()).scenes).toBeNull();

  const status = page.getByTestId('production-status');
  await status.click();
  const panel = page.getByTestId('production-status-panel');
  await expect(panel.getByTestId('obs-scenes-switch')).not.toBeChecked();
  await panel.getByTestId('obs-scenes-switch').click();
  await expect(panel.getByTestId('obs-scenes-switch')).toBeChecked();
  await page.keyboard.press('Escape');

  // On: the folder becomes a scene from its menu, and says so. Its link is copied only once the
  // production has an output link (it is not published here).
  await menu();
  await page.getByTestId('folder-obs-scene-toggle').click();
  await expect(folder(page, 'Gameplay').getByTestId('folder-obs-scene')).toBeVisible();
  await menu();
  await expect(page.getByTestId('folder-obs-scene-toggle')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('folder-obs-scene-copy')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await settleDurableWrites(page);
  const on = await published();
  // Its graphic cue's graphic, never its server clip.
  expect(on.scenes).toEqual([{ id: on.folder, name: 'Gameplay', graphics: ['Hairline'] }]);

  // Off again: the flag is kept for later, and nothing about scenes shows or publishes.
  await status.click();
  await panel.getByTestId('obs-scenes-switch').click();
  await expect(panel.getByTestId('obs-scenes-switch')).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(folder(page, 'Gameplay').getByTestId('folder-obs-scene')).toHaveCount(0);
  await settleDurableWrites(page);
  expect(await published()).toMatchObject({ scenes: null, flagged: true });
});

test('OBS scenes: a graphic added to a second scene becomes its copy, Take and Out act on one scene, and All out leaves scene graphics (obs-scenes OS1b AC-2, AC-3)', async ({ page }) => {
  const id = await production(page, [], {
    graphics: [{ name: 'Score' }, { name: 'Hand' }],
    folders: [{ labels: ['Hairline'], name: 'Gameplay', scene: true }, { labels: ['Score'], name: 'Desk', scene: true }],
    obsScenes: true,
  });
  /** The pool by name, and which graphic each cue drives. */
  const record = () =>
    page.evaluate(async (showId) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const show = loadShows().find((s) => s.id === showId)!;
      const name = (gid: string) => show.graphics.find((g) => g.id === gid)?.name;
      return {
        pool: show.graphics.map((g) => `${g.name} @${g.layer}`),
        cues: Object.fromEntries((show.cues ?? []).map((c) => [c.label, name(c.sourceId)])),
      };
    }, id);
  await expect.poll(() => drawn(page)).toEqual(['[Gameplay]', '  Hairline', '[Desk]', '  Score', 'Hand']);

  // Hairline into the second scene: a duplicate of its cue, dragged under Score, drives the Desk's
  // own copy, on a layer of its own; the Gameplay cue keeps the graphic (C2 to C4).
  // A row by its whole name: "Hairline" is also the start of "Hairline copy".
  const row = (label: string) => list(page).locator('.pd-cue').filter({ has: page.locator('.pd-cue-label strong', { hasText: new RegExp(`^${label}$`) }) });
  // A cue on air is not moved to a copy: its graphic would stay on air with no cue (C10).
  const take = async (label: string) => {
    await row(label).getByTestId('select-cue').click();
    await page.getByTestId('verb-take').click();
    await expect(row(label)).toHaveClass(/up-here/);
  };
  await row('Hairline').getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  // The folder's only cue: its duplicate comes in a copy of the folder, which is not a scene.
  const duplicated = ['[Gameplay]', '  Hairline', '[Gameplay copy]', '  Hairline copy', '[Desk]', '  Score', 'Hand'];
  await expect.poll(() => drawn(page)).toEqual(duplicated);
  await take('Hairline copy');
  await drag(page, row('Hairline copy'), row('Score'), 'bottom');
  await expect(page.getByTestId('rundown-note')).toContainText('Take "Hairline copy" off air before you put its graphic in a second OBS scene.');
  await expect.poll(() => drawn(page)).toEqual(duplicated);
  await page.getByTestId('verb-out').click();
  await expect(row('Hairline copy')).not.toHaveClass(/up-here/);
  await drag(page, row('Hairline copy'), row('Score'), 'bottom');
  await expect.poll(() => drawn(page)).toEqual(['[Gameplay]', '  Hairline', '[Desk]', '  Score', '  Hairline copy', 'Hand']);
  await settleDurableWrites(page);
  const copied = await record();
  expect(copied.cues).toEqual({ Hairline: 'Hairline', Score: 'Score', Hand: 'Hand', 'Hairline copy': 'Hairline · Desk' });
  await expect(page.getByTestId('rundown-note')).toHaveCount(0);
  expect(copied.pool.map((g) => g.split(' @')[0])).toEqual(['Hairline', 'Hairline · Desk', 'Score', 'Hand']);
  expect(new Set(copied.pool.map((g) => g.split(' @')[1])).size, 'every graphic on its own layer').toBe(4);

  // Take and Out in one scene leave the other scene's graphic as it is (C7).
  await take('Hairline');
  await take('Hairline copy');
  await expect(row('Hairline')).toHaveClass(/up-here/);
  await page.getByTestId('verb-out').click();
  await expect(row('Hairline copy')).not.toHaveClass(/up-here/);
  await expect(row('Hairline')).toHaveClass(/up-here/);

  // All out clears the hand-taken cue only: on stays on, out stays out (C9). The button says so.
  await expect(page.getByTestId('verb-out-all')).toHaveAttribute('title', /except the scenes’ graphics/);
  await take('Hand');
  // Hand is on no scene's link, and its row says so (#5467).
  await expect(row('Hand').getByTestId('cue-no-scene')).toHaveText('In no scene');
  await expect(row('Hairline').getByTestId('cue-no-scene')).toHaveCount(0);
  await page.getByTestId('verb-out-all').click();
  await expect(row('Hand')).not.toHaveClass(/up-here/);
  await expect(row('Hairline')).toHaveClass(/up-here/);
  await expect(row('Hairline copy')).not.toHaveClass(/up-here/);
  await expect(row('Score')).not.toHaveClass(/up-here/);

  // The copy publishes as the Desk's graphic, exports, and reads back the same after a reload (AC-3).
  const shipped = () =>
    page.evaluate(async (showId) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const { buildOutputPayload } = await __noacgImport('/src/control/hostedControl.ts');
      const { buildShowZip } = await __noacgImport('/src/export/showExport.ts');
      const show = loadShows().find((s) => s.id === showId)!;
      const payload = await buildOutputPayload(show);
      const zip = await buildShowZip(show);
      return {
        scenes: (payload.scenes ?? []).map((s) => `${s.name}: ${s.graphics.join(', ')}`),
        built: payload.graphics.map((g) => g.key).includes('Hairline · Desk'),
        exported: Object.keys(zip.files).some((f) => f.endsWith('/hairline_desk/hairline_desk.html')),
      };
    }, id);
  expect(await shipped()).toEqual({ scenes: ['Gameplay: Hairline', 'Desk: Score, Hairline · Desk'], built: true, exported: true });
  await page.reload();
  await expect(row('Hairline copy')).toBeVisible();
  expect(await record()).toEqual(copied);
});

test('OBS scenes: "Also in" puts one cue in a second scene with no copy; it publishes in both, survives a reload, exports no membership, and nothing shows with the switch off (obs-overlay-default AC-4, AC-7)', async ({ page }) => {
  const id = await production(page, [], {
    graphics: [{ name: 'Score' }],
    folders: [{ labels: ['Hairline'], name: 'Gameplay', scene: true }, { labels: ['Score'], name: 'Desk', scene: true }],
    obsScenes: true,
  });
  const row = (label: string) => list(page).locator('.pd-cue').filter({ has: page.locator('.pd-cue-label strong', { hasText: new RegExp(`^${label}$`) }) });
  const shipped = () =>
    page.evaluate(async (showId) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const { buildOutputPayload } = await __noacgImport('/src/control/hostedControl.ts');
      const { buildShowZip } = await __noacgImport('/src/export/showExport.ts');
      const show = loadShows().find((s) => s.id === showId)!;
      const payload = await buildOutputPayload(show);
      const zip = await buildShowZip(show);
      const texts = await Promise.all(Object.values(zip.files).filter((f) => !f.dir).map((f) => f.async('string')));
      return {
        pool: show.graphics.map((g) => g.name),
        alsoIn: show.cues?.find((c) => c.label === 'Hairline')?.alsoIn ?? null,
        scenes: (payload.scenes ?? []).map((s) => `${s.name}: ${s.graphics.join(', ')}`),
        exported: texts.some((t) => t.includes('alsoIn')),
      };
    }, id);
  await row('Hairline').getByTestId('cue-menu').click();
  const also = page.getByTestId('cue-also-in-scene');
  await expect(also).toHaveCount(1);
  await expect(also).toHaveText('Also in ▤ Desk');
  await expect(also).toHaveAttribute('aria-checked', 'false');
  await also.click();
  await expect(row('Hairline').getByTestId('cue-also-in')).toHaveAttribute('title', 'Also in Desk');
  await expect.poll(() => drawn(page)).toEqual(['[Gameplay]', '  Hairline', '[Desk]', '  Score']);
  await settleDurableWrites(page);
  expect(await shipped()).toEqual({ pool: ['Hairline', 'Score'], alsoIn: [await page.evaluate(async (showId) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === showId)!.folders!.find((f) => f.name === 'Desk')!.id, id)], scenes: ['Gameplay: Hairline', 'Desk: Hairline, Score'], exported: false });
  await page.reload();
  await expect(row('Hairline').getByTestId('cue-also-in')).toBeVisible();
  await row('Hairline').getByTestId('cue-menu').click();
  await expect(page.getByTestId('cue-also-in-scene')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');

  // The switch off: nothing about scenes shows, and the membership is kept for when it is on again.
  const flip = async () => {
    await page.getByTestId('production-status').click();
    await page.getByTestId('production-status-panel').getByTestId('obs-scenes-switch').click();
    await page.keyboard.press('Escape');
  };
  await flip();
  await expect(row('Hairline').getByTestId('cue-also-in')).toHaveCount(0);
  await row('Hairline').getByTestId('cue-menu').click();
  await expect(page.getByTestId('cue-actions-menu')).toBeVisible();
  await expect(page.getByTestId('cue-also-in-scene')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await flip();

  // Unticked: out of the Desk again, and the record reads as before.
  await expect(row('Hairline').getByTestId('cue-also-in')).toBeVisible();
  await row('Hairline').getByTestId('cue-menu').click();
  await page.getByTestId('cue-also-in-scene').click();
  await expect(row('Hairline').getByTestId('cue-also-in')).toHaveCount(0);
  await settleDurableWrites(page);
  expect((await shipped()).scenes).toEqual(['Gameplay: Hairline', 'Desk: Score']);
});

test('OBS scenes: one row per scene in the panel, Playout settings copies each link and all of them, and the overlay export offers Settled for scene graphics only (obs-scenes OS3 AC-6, AC-12)', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const id = await production(page, [], {
    graphics: [{ name: 'Score' }, { name: 'Hand' }],
    folders: [{ labels: ['Hairline'], name: 'Gameplay', scene: true }, { labels: ['Score'], name: 'Desk', scene: true }],
    obsScenes: true,
  });
  const status = page.getByTestId('production-status');
  const panel = page.getByTestId('production-status-panel');
  // Not published, so nothing can be loaded: each scene reads Not loaded, and nothing is ticked yet.
  await status.click();
  const rows = panel.getByTestId('obs-scene-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Gameplay');
  await expect(rows.nth(1)).toContainText('Desk');
  await expect(panel.getByTestId('obs-scene-state')).toHaveText(['Not loaded', 'Not loaded']);
  await expect(panel.getByTestId('obs-scene-seen')).toHaveText(['Not yet seen', 'Not yet seen']);

  // Playout settings: each scene with its graphics; the links come with the first publish.
  await panel.getByTestId('panel-playout-settings').click();
  const settings = page.getByTestId('settings-obs-scenes');
  await expect(settings.getByTestId('settings-obs-scene')).toHaveCount(2);
  await expect(settings.getByTestId('settings-obs-scene').nth(0)).toContainText('Hairline');
  await expect(settings.getByTestId('settings-obs-scene').nth(1)).toContainText('Score');
  await expect(settings.getByTestId('settings-obs-scene-link')).toHaveText(['Available after publishing', 'Available after publishing']);
  await expect(settings.getByTestId('settings-obs-copy-all')).toBeDisabled();
  await expect(settings.getByTestId('settings-obs-guide')).toHaveAttribute('href', 'https://github.com/NoaCG/NoaCG-Studio/blob/main/docs/OBS_SCENES.md');
  await expect(settings.getByTestId('settings-obs-too-many')).toHaveCount(0);
  await page.getByTestId('playout-settings-close').click();

  // With an output link (as after a publish): Copy copies one scene's link, Copy all every link with
  // its scene's name, one per line.
  const scenes = await page.evaluate(async (showId) => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.setShowOutputSlug(showId, 'probe-output');
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
    return (m.loadShows().find((s) => s.id === showId)!.folders ?? []).map((f) => f.id);
  }, id);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-playout-settings').click();
  const links = await settings.getByTestId('settings-obs-scene-link').allTextContents();
  expect(links.map((l) => new URL(l).searchParams.get('scene'))).toEqual(scenes);
  expect(links.every((l) => new URL(l).searchParams.get('production') === 'probe-output')).toBe(true);
  const clipboard = () => page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, '\n'));
  await settings.getByTestId('settings-obs-scene-copy').nth(1).click();
  await expect(settings.getByTestId('settings-obs-scene-copy').nth(1)).toHaveText('Link copied');
  expect(await clipboard()).toBe(links[1]);
  await settings.getByTestId('settings-obs-copy-all').click();
  await expect(settings.getByTestId('settings-obs-copy-all')).toHaveText('Links copied');
  expect(await clipboard()).toBe(`Gameplay: ${links[0]}\nDesk: ${links[1]}`);
  await page.getByTestId('playout-settings-close').click();

  // The export: Settled is offered on the overlay package only, ticked; it settles the scene
  // graphics and leaves Hand, in no scene, as today, and the README lists each scene's files.
  await page.getByTestId('production-setup').click();
  await page.getByTestId('export-production').click();
  const dialog = page.getByTestId('production-export-dialog');
  await dialog.getByTestId('prod-target-casparcg').check();
  await expect(dialog.getByTestId('prod-export-settled')).toHaveCount(0);
  await dialog.getByTestId('prod-target-html-overlay').check();
  await expect(dialog.getByTestId('prod-export-settled-box')).toBeChecked();
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByTestId('prod-export-download').click()]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const text = (suffix: string) => zip.file(new RegExp(`${suffix}$`))[0]!.async('string');
  expect(await text('/hairline/hairline.html')).toContain('Settled autoplay for an OBS scene fallback');
  expect(await text('/score/score.html')).toContain('Settled autoplay for an OBS scene fallback');
  const hand = await text('/hand/hand.html');
  expect(hand).not.toContain('Settled autoplay');
  expect(hand).toContain('Autoplay for browser sources');
  const readme = await text('evening_news/README.md');
  expect(readme).toContain('- Gameplay: hairline/hairline.html');
  expect(readme).toContain('- Desk: score/score.html');

  // Unticked, nothing is settled.
  await dialog.getByTestId('prod-export-settled-box').uncheck();
  const [plain] = await Promise.all([page.waitForEvent('download'), dialog.getByTestId('prod-export-download').click()]);
  const plainZip = await JSZip.loadAsync(readFileSync(await plain.path()));
  expect(await plainZip.file(/\/hairline\/hairline\.html$/)[0]!.async('string')).not.toContain('Settled autoplay');
  await dialog.locator('.gallery-close').click();

  // Switched off with no scene link loaded, there is nothing to ask (#2454).
  await status.click();
  await panel.getByTestId('obs-scenes-switch').click();
  await expect(panel.getByTestId('obs-scenes-off-ask')).toHaveCount(0);
  await expect(panel.getByTestId('obs-scenes-switch')).not.toBeChecked();
  await expect(panel.getByTestId('obs-scene-row')).toHaveCount(0);
});

test('OBS scenes: more than 16 scenes is said in Playout settings (obs-scenes OS3 M9)', async ({ page }) => {
  const names = Array.from({ length: 17 }, (_, i) => `G${i + 1}`);
  await production(page, [], {
    graphics: names.map((name) => ({ name })),
    folders: names.map((name) => ({ labels: [name], name: `Scene ${name}`, scene: true as const })),
    obsScenes: true,
  });
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-playout-settings').click();
  await expect(page.getByTestId('settings-obs-scene')).toHaveCount(17);
  await expect(page.getByTestId('settings-obs-too-many')).toHaveText(
    'More than 16 OBS scenes: NoaCG watches 16 outputs, so a scene link beyond those that stops answering is not reported.',
  );
});

test('OBS scenes: the Live dock at 300 px shows a picked scene with Take and Out, its selection, and writes the break deadline as a whole time (obs-scenes OS6 AC-11)', async ({ page }) => {
  const id = await production(page, [], {
    graphics: [{ name: 'Score' }],
    folders: [{ labels: ['Hairline'], name: 'Gameplay', scene: true }, { labels: ['Score'], name: 'Desk', scene: true }],
    obsScenes: true,
  });
  // A countdown whose start-time field is bound to data (K7): the clock its design emits names it.
  // And a Sheet source feeding Hairline, answered here, for the dock's source line (K8).
  await page.route('https://docs.google.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: 'Name,Value\nName,Ann Lee\n' }),
  );
  await evaluateInPage(
    page,
    async (showId) => {
      const m = await __noacgImport('/src/model/shows.ts');
      const { clockRuntimeJs } = await __noacgImport('/src/templates/shared/clock.ts');
      const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
      const t = useTemplateStore.getState().template;
      const { error } = m.addGraphicToShow(showId, {
        ...t,
        name: 'Break',
        fields: [...(t.fields ?? []), { field: 'f9', ftype: 'textfield', title: 'Start time', value: '' }],
        js: `${t.js}\n${clockRuntimeJs('starting-soon', 'f8', 'f9')}`,
      });
      if (error) throw new Error(error);
      m.setFieldBinding(showId, 'Break', 'f9', 'break.deadline');
      const source = { id: 's1', kind: 'sheet' as const, label: 'Studio guests', config: { sheetId: 'sheet-1', gid: null, shape: 'values' as const } };
      const field = t.fields![0].field;
      const linked = m.connectShowSource(showId, source, [{ graphic: 'Hairline', fieldId: field, path: 'sheet.s1.values.Name' }]);
      if (linked.error || linked.refused.length) throw new Error(linked.error ?? 'refused');
      const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
      if (failure) throw new Error(failure);
    },
    id,
  );
  await page.setViewportSize({ width: 300, height: 800 });
  await page.evaluate((showId) => (window.location.hash = `#/dock/${showId}`), id);
  const dock = page.getByTestId('live-dock');
  await expect(dock).toBeVisible();
  // One column: nothing wider than the dock.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(300);
  // What it controls (obs-scene-operations AC-1): the name, whose it is, and that it is not published.
  await expect(dock.getByTestId('dock-title')).toHaveText('Evening News');
  await expect(dock.getByTestId('dock-owner')).toHaveText('Personal · Not published');
  await expect(dock.getByTestId('dock-unpublished')).toHaveText('Not published');
  await expect(dock.getByTestId('dock-health')).toContainText('0 of 2 ready');
  // What Companion's selection keys act on: the first cue until one is picked (K2).
  await expect(dock.getByTestId('dock-selected')).toHaveText('Selected: Hairline');

  // The source's line as the data panel draws it, with Pause and Resume (K8).
  const line = dock.getByTestId('dock-sources').getByTestId('source-line-s1');
  await expect(line).toContainText('Studio guests');
  await expect(line).toHaveAttribute('data-state', 'ok', { timeout: 15_000 });
  await line.getByTestId('source-pause').click();
  await expect(line).toHaveAttribute('data-state', 'paused');
  await line.getByTestId('source-pause').click();
  await expect(line).toHaveAttribute('data-state', 'ok', { timeout: 15_000 });

  // No OBS report (unpublished, nothing can be loaded): one line says so, and both scenes are listed
  // unmarked and folded, in rundown order (AC-3).
  const scenes = dock.getByTestId('dock-scenes');
  await expect(scenes.getByTestId('dock-obs-unknown')).toBeVisible();
  await expect(scenes.getByTestId('dock-scene')).toHaveCount(2);
  await expect(scenes.getByTestId('dock-scene').first()).toHaveAttribute('data-mark', 'none');
  await expect(scenes.getByTestId('dock-cue')).toHaveCount(0);
  const deadline = dock.getByTestId('dock-deadline');
  const above = (await deadline.boundingBox())!.y;
  await scenes.getByTestId('dock-scene').filter({ hasText: 'Desk' }).getByTestId('dock-scene-head').click();
  const score = scenes.getByTestId('dock-cue');
  await expect(score).toHaveCount(1);
  await expect(score).toContainText('Score');
  // The controls above the scenes did not move (K5).
  expect((await deadline.boundingBox())!.y).toBe(above);

  // A press paints its feedback within 100 ms of the input (AC-2, D1); unpublished it completes
  // here and shows the new state at once.
  await expect(score.getByTestId('dock-out')).toBeDisabled();
  await armFirstPaint(score, 'dock-take');
  await score.getByTestId('dock-take').click();
  await expect(score).toHaveAttribute('data-on', 'true');
  expect(await firstPaintMs(page), 'first painted feedback after the input').toBeLessThan(100);
  await expect(score.getByTestId('dock-take')).toBeDisabled();

  // Out is the other button, so a second press in Take's place can never take it off (AC-2): a
  // Take pressed on a stale screen is refused (scripts/dock-press.test.mjs, and the configured race
  // in e2e/configured/panel-lease.spec.ts).
  await expect(score.getByTestId('dock-cue-state')).toHaveText('On');
  await score.getByTestId('dock-out').click();
  await expect(score).toHaveAttribute('data-on', 'false');

  // The break deadline: a whole time, read back as one (K7).
  await expect(deadline.getByTestId('dock-deadline-value')).toHaveText('No deadline set');
  await deadline.getByTestId('dock-deadline-5').click();
  await expect(deadline.getByTestId('dock-deadline-value')).toHaveText(/^Until .* · (5:00|4:5\d) left$/);
  await expect(deadline.getByTestId('dock-deadline-value')).toHaveAttribute('data-value', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
  const held = () => deadline.getByTestId('dock-deadline-value').textContent();
  const after5 = await held();
  await deadline.getByTestId('dock-deadline-2').click();
  await expect(deadline.getByTestId('dock-deadline-value')).toHaveText(/ · (2:00|1:5\d) left$/);
  expect(await held()).not.toBe(after5);
  await deadline.getByTestId('dock-deadline-time').fill('23:59');
  await deadline.getByTestId('dock-deadline-set').click();
  await expect(deadline.getByTestId('dock-deadline-value')).toHaveAttribute('data-value', /T23:59:00[+-]\d\d:\d\d$/);

  // The full page at its own address is the page it always was, and its settings offer the dock.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate((showId) => (window.location.hash = `#/production/${showId}`), id);
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('live-dock')).toHaveCount(0);
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-playout-settings').click();
  await expect(page.getByTestId('settings-obs-dock-link')).toHaveText(/\/app#\/dock$/);
});

// Same browser, so the edit arrives through the shared storage; a dock in a browser of its own (OBS's)
// follows the server, which is e2e/configured/live-ready.spec.ts.
test('OBS scenes: an open Live dock follows a rundown edit made in another tab of the same browser, and draws its own Out through it', async ({ page, context }) => {
  const id = await production(page, [], {
    graphics: [{ name: 'Score' }],
    folders: [{ labels: ['Hairline'], name: 'Gameplay', scene: true }, { labels: ['Score'], name: 'Desk', scene: true }],
    obsScenes: true,
  });
  const dockPage = await context.newPage();
  await dockPage.setViewportSize({ width: 300, height: 800 });
  await dockPage.goto(`/app#/dock/${id}`);
  const dock = dockPage.getByTestId('live-dock');
  await expect(dock).toBeVisible();
  const desk = dock.getByTestId('dock-scene').filter({ hasText: 'Desk' });
  await expect(desk.getByTestId('dock-shared')).toHaveCount(0);

  // The production page marks Desk a shared collection: the open dock draws it, no reload.
  await page.bringToFront();
  await folder(page, 'Desk').getByTestId('folder-menu').click();
  await page.getByTestId('folder-obs-shared-toggle').click();
  await settleDurableWrites(page);
  await expect(desk.getByTestId('dock-shared')).toBeVisible({ timeout: 5_000 });
  // And unmarked again.
  await folder(page, 'Desk').getByTestId('folder-menu').click();
  await page.getByTestId('folder-obs-shared-toggle').click();
  await settleDurableWrites(page);
  await expect(desk.getByTestId('dock-shared')).toHaveCount(0, { timeout: 5_000 });

  // The dock's own Take then Out, with a rundown edit in the other page between them: the cue is
  // drawn Out after the Out, and stays so.
  await dockPage.bringToFront();
  await desk.getByTestId('dock-scene-head').click();
  const score = desk.getByTestId('dock-cue');
  await score.getByTestId('dock-take').click();
  await expect(score).toHaveAttribute('data-on', 'true');
  await page.bringToFront();
  await folder(page, 'Gameplay').getByTestId('folder-menu').click();
  await page.getByTestId('folder-obs-shared-toggle').click();
  await dockPage.bringToFront();
  await score.getByTestId('dock-out').click();
  await expect(score).toHaveAttribute('data-on', 'false');
  await settleDurableWrites(page);
  await expect(dock.getByTestId('dock-scene').filter({ hasText: 'Gameplay' }).getByTestId('dock-shared')).toBeVisible({ timeout: 5_000 });
  await dockPage.waitForTimeout(1_500);
  await expect(score).toHaveAttribute('data-on', 'false');
  await expect(score.getByTestId('dock-cue-state')).toHaveText('');
});

test('OBS scenes: the multiview takes PROGRAM\'s place once a folder is a scene, one card per scene and a Program card for the rest (obs-scene-operations AC-5)', async ({ page }) => {
  await production(page, [], {
    graphics: [{ name: 'Score' }, { name: 'Hand' }],
    folders: [{ labels: ['Hairline'], name: 'Gameplay' }, { labels: ['Score'], name: 'Desk' }],
    obsScenes: true,
  });
  // On, with no folder marked: the two monitors, unchanged, and one line saying no folder is a scene.
  await expect(page.getByTestId('program-monitor')).toBeVisible();
  await expect(page.locator('.pd-pvw')).toHaveCount(1);
  await expect(page.getByTestId('mv-no-scene')).toHaveText('No folder is an OBS scene yet: mark one in its ⋯ menu.');
  await expect(page.getByTestId('multiview')).toHaveCount(0);

  // Marked: the card appears as soon as the mark is saved, before any publish, in PROGRAM's place,
  // with PREVIEW still first. Hand is in no scene, so the Program card draws it.
  for (const name of ['Gameplay', 'Desk']) {
    await folder(page, name).getByTestId('folder-menu').click();
    await page.getByTestId('folder-obs-scene-toggle').click();
    await expect(folder(page, name).getByTestId('folder-obs-scene')).toBeVisible();
  }
  const grid = page.getByTestId('multiview');
  await expect(grid).toBeVisible();
  await expect(page.getByTestId('program-monitor')).toHaveCount(0);
  await expect(page.getByTestId('mv-no-scene')).toHaveCount(0);
  await expect(page.locator('.pd-pvw')).toBeVisible();
  const cards = grid.getByTestId('mv-card');
  await expect(cards).toHaveCount(3);
  await expect(cards.getByTestId('mv-select').or(cards.locator('span.pd-mv-name'))).toHaveText(['Gameplay', 'Desk', 'Program']);
  await expect(grid.getByTestId('mv-title')).toHaveText('SCENES · NOT PUBLISHED');

  // Before the first publish a scene card says so and has no picture, and offers no link.
  const gameplay = cards.nth(0);
  await expect(gameplay.getByTestId('mv-empty')).toHaveText('Not published');
  await expect(gameplay.getByTestId('mv-stage')).toHaveCount(0);
  await expect(gameplay.getByTestId('mv-frame')).toHaveAttribute('data-frames', '0');
  await expect(gameplay.getByTestId('mv-copy')).toHaveCount(0);

  // The Program card draws Hand, settled, and counts what is on.
  const program = cards.nth(2);
  await expect(program.getByTestId('mv-stage')).toHaveCount(1);
  await expect(program.getByTestId('mv-frame')).toHaveAttribute('data-frames', '1');
  await expect(program.getByTestId('mv-on')).toHaveText('Nothing on');
  await cue(page, 'Hand').click();
  await parkFocusOffControls(page);
  await page.getByTestId('verb-take').click();
  await expect(program.getByTestId('mv-on')).toHaveText('1 of 1 on');
  await expect(program.getByTestId('mv-stage')).toHaveAttribute('data-plays', '1');
  // A Take of a scene graphic plays on no card before the publish, and once only on Program's.
  await cue(page, 'Score').click();
  await page.getByTestId('verb-take').click();
  await expect(cards.nth(1).getByTestId('mv-on')).toHaveText('Nothing to show');
  await expect(program.getByTestId('mv-stage')).toHaveAttribute('data-plays', '1');

  // A click on a card selects its scene in the rundown.
  await gameplay.getByTestId('mv-frame').click();
  await expect(page.getByTestId('folder-editor')).toBeVisible();
  await expect(folder(page, 'Gameplay')).toHaveClass(/pd-folder--held|selected|held/);

  // A card out of view holds no frames, and back in view its stage is rebuilt from what is on air.
  // The grid is made one column and short, so the Program card sits below its scroller's fold.
  await page.addStyleTag({ content: '.pd-mv-grid { grid-template-columns: 1fr !important; max-height: 140px !important; }' });
  await expect(program.getByTestId('mv-frame')).toHaveAttribute('data-frames', '0');
  await expect(program.getByTestId('mv-stage')).toHaveCount(0);
  await program.getByTestId('mv-frame').scrollIntoViewIfNeeded();
  await expect(program.getByTestId('mv-frame')).toHaveAttribute('data-frames', '1');
  await expect(program.getByTestId('mv-on')).toHaveText('1 of 1 on');
  // Hand is drawn again, at rest: its root shown, and no entrance replayed on the new stage.
  const handShown = async () => {
    const frame = await (await program.locator('[data-testid="mv-stage"] iframe[title="Hand"]').elementHandle())?.contentFrame();
    if (!frame) return 'no frame';
    return (await frame.evaluate(`(() => { const root = document.querySelector(NOACG_ANIM.root); return root ? getComputedStyle(root).opacity : 'no root'; })()`)) as string;
  };
  await expect.poll(handShown).toBe('1');
  await expect(program.getByTestId('mv-stage')).toHaveAttribute('data-plays', '0');
  // Taken while its card is out of view: back in view the card draws it up, never the pose its
  // last stage reported before the Take. Out first, with the card in view, and long enough for its
  // stage's once-a-second state answer to say so.
  await cue(page, 'Hand').click();
  await page.getByTestId('verb-out').click();
  await expect(program.getByTestId('mv-on')).toHaveText('Nothing on');
  await page.waitForTimeout(2_500);
  await grid.locator('.pd-mv-grid').evaluate((el) => el.scrollTo(0, 0));
  await expect(program.getByTestId('mv-frame')).toHaveAttribute('data-frames', '0');
  await page.getByTestId('verb-take').click();
  await expect(program.getByTestId('mv-on')).toHaveText('1 of 1 on');
  await program.getByTestId('mv-frame').scrollIntoViewIfNeeded();
  await expect(program.getByTestId('mv-frame')).toHaveAttribute('data-frames', '1');
  await expect.poll(handShown).toBe('1');

  // Off again: PROGRAM is back.
  await page.getByTestId('production-status').click();
  await page.getByTestId('production-status-panel').getByTestId('obs-scenes-switch').click();
  await expect(page.getByTestId('program-monitor')).toBeVisible();
  await expect(page.getByTestId('multiview')).toHaveCount(0);
  await expect(page.getByTestId('mv-no-scene')).toHaveCount(0);
});

/** Two boxes share pixels. */
function overlap(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

test('OBS scenes: Operate shows every scene with its Outs, and the rundown beside PREVIEW', async ({ page }) => {
  const id = await production(page, [], {
    graphics: [{ name: 'Score' }, { name: 'Hand' }],
    folders: [{ labels: ['Hairline'], name: 'Gameplay', scene: true }, { labels: ['Score'], name: 'Desk', scene: true }],
    obsScenes: true,
  });
  // The production page's pictures stay pictures: no Out under them.
  await expect(page.getByTestId('multiview').getByTestId('mv-card')).toHaveCount(3);
  await expect(page.getByTestId('mv-out')).toHaveCount(0);

  // Operate, at its own address.
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.evaluate((showId) => (window.location.hash = `#/operate/${showId}`), id);
  const operate = page.getByTestId('operate');
  await expect(operate).toBeVisible();
  await expect(page.getByTestId('production-page')).toHaveCount(0);
  const beside = operate.getByTestId('operate-cues');
  await expect(operate.getByTestId('mv-card')).toHaveCount(3);
  await expect(beside.getByTestId('dock-cue')).toHaveCount(3);
  await expect(beside.getByRole('heading', { level: 2 })).toHaveText('Gameplay');
  // The window itself never scrolls, so no press moves under the pointer.
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);

  // Picking the Program card puts its cue beside the pictures and on PREVIEW; nothing airs by it.
  await operate.getByTestId('mv-card').nth(2).getByTestId('mv-select').click();
  const row = beside.getByTestId('dock-cue').filter({ hasText: 'Hand' });
  await expect(row).toBeInViewport();
  await expect(row).toContainText('Hand');
  await expect(operate.getByTestId('preview-what')).toHaveText('Hand');
  await expect(operate.getByTestId('production-preview')).toBeVisible();
  const card = operate.getByTestId('mv-card').nth(2);
  await expect(card.getByTestId('mv-on')).toHaveText('Nothing on');
  // Hand's Out stands in the same place on air and off.
  await expect(card.getByTestId('mv-row')).toHaveCount(1);
  await expect(card.getByTestId('mv-out')).toBeDisabled();
  const idle = await card.getByTestId('mv-row').boundingBox();
  // Take beside the pictures, Out under the picture, and SPACE does nothing here.
  await row.getByTestId('dock-take').click();
  await expect(card.getByTestId('mv-row')).toHaveAttribute('data-on', 'true');
  expect(await card.getByTestId('mv-row').boundingBox()).toEqual(idle);
  await expect(row).toHaveAttribute('data-on', 'true');
  await operate.getByTestId('operate-title').click();
  await page.keyboard.press(' ');
  await page.keyboard.press('0');
  await expect(row).toHaveAttribute('data-on', 'true');
  await card.getByTestId('mv-out').click();
  await expect(row).toHaveAttribute('data-on', 'false');
  // A cue of another scene, picked in the rundown, brings its scene along.
  await beside.getByTestId('dock-cue-select').filter({ hasText: 'Score' }).click();
  await expect(operate.getByTestId('mv-card').nth(1)).toHaveAttribute('data-selected', 'true');
  await expect(beside.getByRole('heading', { level: 2 })).toHaveText('Desk');
});

test('OBS scenes: Operate corrects the text of the cue on PREVIEW and sends it with Update, and Take airs what was typed', async ({ page }) => {
  const id = await production(page, [], {
    graphics: [{ name: 'Score' }, { name: 'Hand' }],
    folders: [{ labels: ['Hairline'], name: 'Gameplay', scene: true }, { labels: ['Score'], name: 'Desk', scene: true }],
    obsScenes: true,
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.evaluate((showId) => (window.location.hash = `#/operate/${showId}`), id);
  const operate = page.getByTestId('operate');
  const text = operate.getByTestId('operate-text');
  const program = operate.getByTestId('mv-card').nth(2);
  await program.getByTestId('mv-select').click();
  const row = operate.getByTestId('dock-cue').filter({ hasText: 'Hand' });
  const input = text.locator('input, textarea').first();
  const place = await row.boundingBox();
  const onProgram = program.locator('[data-testid="mv-stage"] iframe[title="Hand"]').contentFrame().locator('body');

  // Off air: Update and Next do nothing, and a correction goes up with the Take.
  await expect(text).toHaveAttribute('data-live', 'false');
  await expect(text.getByTestId('operate-update')).toBeDisabled();
  await expect(text.getByTestId('operate-next')).toBeDisabled();
  await input.fill('Anna Nurminen');
  await row.getByTestId('dock-take').click();
  await expect(text).toHaveAttribute('data-live', 'true');
  await expect(onProgram).toContainText('Anna Nurminen');

  // On air: typing changes nothing until Update, and neither moves the rundown.
  await input.fill('Anna Nieminen');
  await expect(text.getByTestId('operate-update')).toHaveClass(/primary/);
  await expect(onProgram).toContainText('Anna Nurminen');
  await text.getByTestId('operate-update').click();
  await expect(onProgram).toContainText('Anna Nieminen');
  await expect(text.getByTestId('operate-update')).not.toHaveClass(/primary/);
  expect(await row.boundingBox()).toEqual(place);

  // Kept: the production page has the same words.
  await page.evaluate((showId) => (window.location.hash = `#/production/${showId}`), id);
  await expect
    .poll(() => page.evaluate(async (key) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === key)?.cues?.some((c) => Object.values(c.values).includes('Anna Nieminen')), id))
    .toBe(true);
});

test('OBS scenes: on Operate, Next plays the next step, a cue with more fields moves nothing, a live-data field is not typed, and a text lost to another page is said', async ({ page }) => {
  const id = await production(page, [], {
    graphics: [{ name: 'Hand' }],
    folders: [{ labels: ['Hairline'], name: 'Gameplay', scene: true }],
    obsScenes: true,
  });
  await addCatalogGraphic(page, id, 'House Quiz');
  await page.evaluate(async (showId) => {
    (await __noacgImport('/src/model/shows.ts')).setFieldBinding(showId, 'Hand', 'f1', 'guest.title');
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
  }, id);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.evaluate((showId) => (window.location.hash = `#/operate/${showId}`), id);
  const operate = page.getByTestId('operate');
  const text = operate.getByTestId('operate-text');
  const hand = operate.getByTestId('dock-cue').filter({ hasText: 'Hand' });
  const quiz = operate.getByTestId('dock-cue').filter({ hasText: 'House Quiz' });

  // The bound field is named and has no box; the other is typed as before.
  await hand.getByTestId('dock-cue-select').click();
  await expect(text.getByTestId('operate-source-f1')).toContainText('live data');
  await expect(text.getByTestId('operate-field-f1')).toHaveCount(0);
  await expect(text.locator('input, textarea')).toHaveCount(1);
  const [handAt, quizAt] = [await hand.boundingBox(), await quiz.boundingBox()];

  // A quiz has many more fields, and no cue moves for them.
  await quiz.getByTestId('dock-cue-select').click();
  await expect.poll(() => text.locator('input, textarea, select').count()).toBeGreaterThan(3);
  expect(await hand.boundingBox()).toEqual(handAt);
  expect(await quiz.boundingBox()).toEqual(quizAt);

  // Next reveals the answer on air.
  await quiz.getByTestId('dock-take').click();
  const aired = operate.locator('[data-testid="mv-stage"] iframe[title="House Quiz"]').contentFrame();
  await expect(aired.locator('.quiz-correct')).toHaveCount(0);
  await expect(text.getByTestId('operate-next')).toBeEnabled();
  await text.getByTestId('operate-next').click();
  await expect(aired.locator('.quiz-correct')).toHaveCount(1);

  // Typed here and changed on another page before it was saved: theirs stands, and the page says so.
  await hand.getByTestId('dock-cue-select').click();
  await text.locator('input, textarea').first().fill('Typed here');
  await page.evaluate(async (showId) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const cue = m.loadShows().find((s) => s.id === showId)!.cues!.find((c) => c.label === 'Hand')!;
    m.updateShowCue(showId, cue.id, { values: { ...cue.values, f0: 'Theirs' } });
  }, id);
  await expect(text.locator('input, textarea').first()).toHaveValue('Theirs');
  await expect(operate.getByTestId('production-note')).toContainText('what you typed was not kept');

  // A cue whose live candidate a later version set up is read-only, with the reason.
  await settleDurableWrites(page);
  await page.evaluate(async (showId) => {
    const { durable, commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const all = JSON.parse(durable.getItem('spx-gfx-shows') ?? '[]') as { id: string; cues: { label: string; selection?: unknown }[] }[];
    all.find((s) => s.id === showId)!.cues.find((c) => c.label === 'Hand')!.selection = { v: 2, recipe: 'later' };
    durable.setItem('spx-gfx-shows', JSON.stringify(all));
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
  }, id);
  await page.reload();
  await hand.getByTestId('dock-cue-select').click();
  await expect(text.getByTestId('operate-text-locked')).toContainText('later version of NoaCG');
  await expect(text.locator('input, textarea')).toHaveCount(0);
});

test('a multiview card names its scene on one line that nothing covers, and the cards fill the space (#3379)', async ({ page }) => {
  const long = 'Post-match interview with the head coach and the team captain';
  await page.setViewportSize({ width: 1920, height: 1080 });
  await production(page, [], {
    graphics: [{ name: 'Score' }],
    folders: [
      { labels: ['Hairline'], name: long, scene: true, shared: true },
      { labels: ['Score'], name: 'Desk', scene: true },
    ],
    obsScenes: true,
  });
  const grid = page.getByTestId('multiview');
  const cards = grid.getByTestId('mv-card');
  await expect(cards).toHaveCount(2);
  const names = cards.getByTestId('mv-select');
  await expect(names).toHaveText([long, 'Desk']);
  // The long name is shortened on its one line, never wrapped: no taller than the short name's line,
  // and its text runs past its box.
  const longBox = (await names.nth(0).boundingBox())!;
  const deskBox = (await names.nth(1).boundingBox())!;
  expect(longBox.height, 'the long name stays on one line').toBeLessThanOrEqual(deskBox.height + 1);
  expect(await names.nth(0).evaluate((el) => el.scrollWidth > el.clientWidth), 'and is shortened').toBe(true);
  expect(await names.nth(0).evaluate((el) => getComputedStyle(el).textOverflow)).toBe('ellipsis');
  // Nothing else in the card covers it: not its Shared words, its counts or any control.
  await expect(cards.nth(0).getByTestId('mv-shared')).toBeVisible();
  const others = cards.nth(0).locator('.pd-mv-head > :not([data-testid="mv-select"]):visible, .pd-mv-foot > :visible');
  expect(await others.count()).toBeGreaterThan(1);
  for (const other of await others.all()) {
    expect(overlap(longBox, (await other.boundingBox())!), `${await other.getAttribute('data-testid')} covers the name`).toBe(false);
  }
  // Its whole name on hover, since an OBS dock shows no tooltip (#3367).
  const full = cards.nth(0).getByTestId('mv-fullname');
  await expect(full).toBeHidden();
  await names.nth(0).hover();
  await expect(full).toBeVisible();
  await expect(full).toHaveText(long);
  await expect(cards.nth(1).getByTestId('mv-fullname')).toHaveCount(0);

  // The cards take the space there is (`fitGrid`): two cards fill the grid's width or its height,
  // where a fixed card size left most of it empty, and they fit without scrolling.
  const space = await grid.getByTestId('mv-grid').evaluate((el) => ({ width: el.clientWidth, height: parseFloat(getComputedStyle(el).maxHeight), scrolls: el.scrollHeight > el.clientHeight + 1 }));
  const box = (await cards.nth(1).boundingBox())!;
  expect(2 * box.width >= 0.85 * space.width || box.height >= 0.85 * space.height, `two cards fill the grid: ${JSON.stringify({ box, space })}`).toBe(true);
  expect(space.scrolls, 'and fit it').toBe(false);
});

test('a drag lands by the third of a row: into a folder, out of it, a folder as a whole - one write each', async ({ page }) => {
  await production(page, CLIPS);
  await folderOf(page, 'ALPHA', 'BRAVO');
  const writes = await countWrites(page);

  // CHARLIE onto BRAVO's bottom third: last in the folder.
  await drag(page, cue(page, 'CHARLIE'), cue(page, 'BRAVO'), 'bottom');
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  ALPHA', '  BRAVO', '  CHARLIE']);
  expect(await writes()).toBe(1);

  // Hairline onto the header's top third: above the folder, still outside it - nothing to do.
  // Onto ALPHA's middle third, moving down: after ALPHA, in the folder, as the old drag did.
  await drag(page, cue(page, 'Hairline'), cue(page, 'ALPHA'), 'middle');
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  ALPHA', '  Hairline', '  BRAVO', '  CHARLIE']);
  expect(await writes()).toBe(2);

  // Hairline out of the folder by the end strip.
  await pickUp(page, cue(page, 'Hairline'));
  await aimAt(page, folder(page, 'Folder 1'), 'middle');
  await aimAt(page, page.getByTestId('rundown-drop-end'), 'middle');
  await expect(page.getByTestId('rundown-drop-end')).toHaveAttribute('data-drop', 'into');
  await page.mouse.up();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  ALPHA', '  BRAVO', '  CHARLIE', 'Hairline']);
  expect(await writes()).toBe(3);

  // The folder as a whole, by its header, below Hairline.
  await drag(page, folder(page, 'Folder 1'), cue(page, 'Hairline'), 'bottom');
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  ALPHA', '  BRAVO', '  CHARLIE']);
  expect(await writes()).toBe(4);

  // Onto a collapsed header: last in it.
  await drag(page, folder(page, 'Folder 1'), cue(page, 'Hairline'), 'top');
  await folder(page, 'Folder 1').getByTestId('folder-toggle').click();
  const before = await writes();
  await drag(page, cue(page, 'Hairline'), folder(page, 'Folder 1'), 'middle');
  await expect(folder(page, 'Folder 1').getByTestId('folder-count')).toHaveText('4');
  expect(await writes()).toBe(before + 1);
});

// ── Editing the rundown (docs/CLIP_PLAYBACK_PLAN.md §20.2) ─────────────────────────────────────

test('a selection drags as one block, in its order: onto a folder header it lands last in it, the folder lit; a row outside it moves alone', async ({ page }) => {
  await production(page, CLIPS);
  await folderOf(page, 'BRAVO', 'CHARLIE');
  await selectCue(page, 'Hairline');
  await selectCue(page, 'ALPHA', true);
  await expect(page.getByTestId('range-count')).toHaveText('2 selected');
  const writes = await countWrites(page);
  await pickUp(page, cue(page, 'ALPHA'));
  await aimAt(page, folder(page, 'Folder 1'), 'middle');
  await expect(folder(page, 'Folder 1')).toHaveAttribute('data-drop', 'into');
  await expect(cue(page, 'BRAVO')).toHaveAttribute('data-drop-target', '');
  await page.mouse.up();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  BRAVO', '  CHARLIE', '  Hairline', '  ALPHA']);
  expect(await writes()).toBe(1);
  // The selection stands after the move.
  await expect(page.getByTestId('range-count')).toHaveText('2 selected');
  // A row outside it moves alone.
  await drag(page, cue(page, 'BRAVO'), cue(page, 'ALPHA'), 'bottom');
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  CHARLIE', '  Hairline', '  ALPHA', '  BRAVO']);
});

test('the menu of a selected row acts on the whole selection: move into, take out, duplicate, and remove asks first', async ({ page }) => {
  await production(page, CLIPS);
  await cue(page, 'CHARLIE').getByTestId('cue-menu').click();
  await page.getByTestId('cue-new-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', 'ALPHA', 'BRAVO', '[Folder 1]', '  CHARLIE']);
  await selectCue(page, 'ALPHA');
  await selectCue(page, 'BRAVO', true);

  await cue(page, 'BRAVO').getByTestId('cue-menu').click();
  await expect(page.getByTestId('cue-into-folder')).toHaveText('Move the 2 selected into ▤ Folder 1');
  await page.getByTestId('cue-into-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  CHARLIE', '  ALPHA', '  BRAVO']);

  await cue(page, 'ALPHA').getByTestId('cue-menu').click();
  await page.getByTestId('cue-out-of-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  CHARLIE', 'ALPHA', 'BRAVO']);

  await cue(page, 'ALPHA').getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate the 2 selected cues' }).click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  CHARLIE', 'ALPHA', 'BRAVO', 'ALPHA copy', 'BRAVO copy']);
  // The copies are the selection now; the cursor stayed on ALPHA.
  await expect(list(page).locator('.pd-cue.in-range')).toHaveCount(2);
  await expect(cue(page, 'ALPHA copy')).toHaveClass(/in-range/);
  await expect(cue(page, 'ALPHA').first().getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');

  await cue(page, 'BRAVO copy').getByTestId('cue-menu').click();
  await page.getByTestId('delete-cue').click();
  await expect(page.getByTestId('delete-cue')).toHaveText('Remove the 2 selected cues. Confirm?');
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  CHARLIE', 'ALPHA', 'BRAVO', 'ALPHA copy', 'BRAVO copy']);
  await page.getByTestId('delete-cue').click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  CHARLIE', 'ALPHA', 'BRAVO']);
});

test('Ctrl+C and Ctrl+V make new cues that stand on their own; Ctrl+X and Ctrl+V move a cue with its id, still on air', async ({ page }) => {
  await production(page, [], { graphics: [{ name: 'Strap A' }, { name: 'Strap B' }] });
  const rows = list(page).locator('.pd-cue');
  await selectCue(page, 'Strap A');
  await parkFocusOffControls(page);
  await page.keyboard.press('ControlOrMeta+c');
  await expect(page.getByTestId('production-note')).toHaveText('✓ 1 cue copied. Ctrl+V pastes after the selected row.');
  await selectCue(page, 'Strap B');
  await parkFocusOffControls(page);
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => drawn(page)).toEqual(['Hairline', 'Strap A', 'Strap B', 'Strap A']);
  // A new cue with its own id; the pasted row is the selection and the cursor stayed.
  const ids = await rows.evaluateAll((r) => r.map((row) => row.getAttribute('data-row')));
  expect(new Set(ids).size).toBe(4);
  await expect(rows.nth(3)).toHaveClass(/in-range/);
  await expect(cue(page, 'Strap B').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');

  // The original, on air, cut and pasted at the end: the same row, still on air.
  const original = rows.nth(1);
  const originalId = (await original.getAttribute('data-row'))!;
  await original.getByTestId('select-cue').click();
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(original.getByTestId('cue-up-here')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+x');
  await expect(page.getByTestId('production-note')).toContainText('1 cue ready to move. Still in place until you paste.');
  await expect(list(page).locator(`[data-row="${originalId}"]`)).toHaveClass(/cut/);
  await rows.last().getByTestId('select-cue').click();
  await parkFocusOffControls(page);
  await page.keyboard.press('ControlOrMeta+v');
  await expect(rows.last()).toHaveAttribute('data-row', originalId);
  await expect(rows.last().getByTestId('cue-up-here')).toBeVisible();
  await expect(list(page).locator('.pd-cue.cut')).toHaveCount(0);
  await expect.poll(() => drawn(page)).toEqual(['Hairline', 'Strap B', 'Strap A', 'Strap A']);
});

test('Ctrl-click adds and drops a row, Shift+Down extends from the cursor, Escape clears, and a right-click opens the row menu', async ({ page }) => {
  await production(page, CLIPS);
  await selectCue(page, 'Hairline');
  await cue(page, 'BRAVO').getByTestId('select-cue').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByTestId('range-count')).toHaveText('2 selected');
  await expect(list(page).locator('.pd-cue.in-range')).toHaveCount(2);
  await cue(page, 'BRAVO').getByTestId('select-cue').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByTestId('range-count')).toHaveText('1 selected');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('rundown-range')).toHaveCount(0);

  await parkFocusOffControls(page);
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(page.getByTestId('range-count')).toHaveText('3 selected');
  // The cursor, and so PREVIEW, stayed where it was.
  await expect(cue(page, 'Hairline').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('preview-what')).toHaveText('Hairline');

  await cue(page, 'ALPHA').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Duplicate the 3 selected cues' })).toBeVisible();
  // Escape closes the menu first, and the selection stands.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem', { name: 'Duplicate the 3 selected cues' })).toHaveCount(0);
  await expect(page.getByTestId('range-count')).toHaveText('3 selected');
});

test('a click on a row beside its buttons selects it, so SPACE acts on the row that was clicked (#5009)', async ({ page }) => {
  await production(page, [], { graphics: [{ name: 'Bug', layer: 5 }], folders: [{ labels: ['Bug'], name: 'Corner', mode: 'manual' }] });
  const cue = (name: string) => page.locator('.pd-cue').filter({ hasText: name });
  const held = (name: string) => cue(name).getByTestId('select-cue');
  await held('Bug').click();
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect(cue('Bug').getByTestId('cue-up-here')).toBeVisible();
  await held('Hairline').click();
  await expect(held('Hairline')).toHaveAttribute('aria-current', 'true');

  // Its menu keeps its own job, and moves no cursor.
  await cue('Bug').getByTestId('cue-menu').click();
  await page.getByTestId('cue-actions-menu').press('Escape');
  await expect(held('Hairline')).toHaveAttribute('aria-current', 'true');

  await cue('Bug').getByTestId('cue-up-here').click();
  await expect(held('Bug')).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('cue-up-here')).toHaveCount(0);

  // With Shift it extends, as on the name; and a folder's header is held by its mark too.
  await cue('Hairline').locator('.pd-cue-no').click({ modifiers: ['Shift'] });
  await expect(cue('Hairline')).toHaveClass(/in-range/);
  await expect(cue('Bug')).toHaveClass(/in-range/);
  await page.getByTestId('folder-kind').click();
  await expect(page.getByTestId('select-folder')).toHaveAttribute('aria-current', 'true');

  // In a find's results, where leaving the box would draw the whole list under the pointer.
  await held('Hairline').click();
  await page.getByTestId('rundown-find').fill('Bug');
  await page.getByTestId('rundown-find-match').locator('.pd-cue-no').click();
  await expect(page.getByTestId('rundown-find')).toHaveValue('');
  await expect(held('Bug')).toHaveAttribute('aria-current', 'true');
});

test('the held row removed elsewhere while its graphic is up: another cue of it is held, and Out works (#5014)', async ({ page }) => {
  const id = await production(page, [], { graphics: [{ name: 'Bug', layer: 5 }] });
  const cue = (name: string) => page.locator('.pd-cue').filter({ hasText: name });
  await cue('Bug').getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(cue('Bug')).toHaveCount(2);
  const elsewhere = (n: number) => evaluateInPage(page, async ({ id, n }) => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.removeShowCues(id, [m.loadShows().find((s) => s.id === id)!.cues![n].id]);
  }, { id, n });
  await cue('Bug').first().getByTestId('select-cue').click();
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect(page.getByTestId('cue-up-here')).toBeVisible();

  await elsewhere(1);
  await expect(cue('Bug')).toHaveCount(1);
  await expect(cue('Bug').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('live-cue-chip')).toContainText('up, not live');
  await page.getByTestId('verb-out').click();
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await expect(cue('Bug').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');

  // With nothing of it up the first cue is held, as before. SPACE meant for the row that is gone does not
  // take that one, nor the removed one: pressed in the page as soon as it is drawn, and again after the hold.
  await parkFocusOffControls(page);
  await evaluateInPage(page, async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const drawn = new Promise<void>((done) => {
      const seen = new MutationObserver(() => {
        if (document.querySelectorAll('.pd-cue').length !== 1) return;
        seen.disconnect();
        done();
      });
      seen.observe(document.body, { childList: true, subtree: true });
    });
    m.removeShowCues(id, [m.loadShows().find((s) => s.id === id)!.cues![1].id]);
    await drawn;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
  }, id);
  await expect(page.getByTestId('production-page')).toContainText('The selection had just moved to Hairline by itself, so that press did nothing.');
  await expect(cue('Hairline').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await page.waitForTimeout(800);
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('cue-up-here')).toBeVisible();
});

test('rows say their channel when the rundown plays on two, and a folder hangs its cues from a line', async ({ page }) => {
  // docs/CLIP_PLAYBACK_PLAN.md §20.3.
  await seedSettings(page);
  await fakeBridge(page);
  await production(page, CLIPS, { folders: [{ labels: ['ALPHA', 'BRAVO'], name: 'Block A' }] });
  await expect(page.getByTestId('channel-legend')).toContainText('Inserts');
  await expect(cue(page, 'Hairline').getByTestId('cue-layer')).toHaveAttribute('data-ch', 'output');
  await expect(cue(page, 'CHARLIE').getByTestId('cue-layer')).toHaveAttribute('data-ch', '2');
  await expect(cue(page, 'ALPHA').locator('.pd-fold-guide')).toHaveCount(1);
  await expect(cue(page, 'CHARLIE').locator('.pd-fold-guide')).toHaveCount(0);

  // A chip sets its channel's colour (#2302), and every cue on that channel wears it until a
  // more specific level says otherwise: its graphic's, then its own.
  const tone = (name: string) => cue(page, name).evaluate((el) => getComputedStyle(el).getPropertyValue('--pd-cue-accent').trim());
  const hairline = await tone('Hairline');
  const chip = page.getByTestId('channel-legend').getByTestId('channel-chip').filter({ hasText: 'Inserts' });
  // Open, it holds the rundown's keys as a menu does: Ctrl+Z undoes nothing behind it.
  await cue(page, 'ALPHA').locator('.pd-cue-label').click();
  await page.keyboard.press('Delete');
  await expect(cue(page, 'ALPHA')).toHaveCount(0);
  await settleDurableWrites(page);
  await chip.click();
  const chipMenu = page.getByTestId('channel-color-menu');
  await expect(chipMenu).toBeVisible();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Delete');
  await expect(chipMenu).toBeVisible();
  await page.waitForTimeout(300);
  await expect(cue(page, 'ALPHA'), 'Ctrl+Z in the colour popover left the rundown alone').toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(chipMenu).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(cue(page, 'ALPHA')).toHaveCount(1);
  await chip.click();
  await chipMenu.locator('input[type=color]').fill('#22aa44');
  await expect.poll(() => tone('CHARLIE')).toBe('#22aa44');
  await expect(chip).toHaveCSS('border-left-color', 'rgb(34, 170, 68)');
  expect(await tone('Hairline'), 'a cue on another route keeps its colour').toBe(hairline);
  await page.screenshot({ path: test.info().outputPath('channel-chip-colour.png') });
  await page.keyboard.press('Escape');
  await expect(chipMenu).toHaveCount(0);
  await cue(page, 'CHARLIE').getByTestId('cue-menu').click();
  await page.getByTestId('cue-actions-menu').getByLabel('Colour for all CHARLIE cues').fill('#aa2244');
  await expect.poll(() => tone('CHARLIE')).toBe('#aa2244');
  await page.getByTestId('cue-actions-menu').getByLabel('Cue highlight color').fill('#4422aa');
  await expect.poll(() => tone('CHARLIE')).toBe('#4422aa');
  await page.keyboard.press('Escape');
  // Reset on the chip takes the channel back to its own tone; the cue keeps its own colour.
  await chip.click();
  await chipMenu.getByRole('button', { name: 'Reset' }).click();
  await expect(chip).not.toHaveCSS('border-left-color', 'rgb(34, 170, 68)');
  expect(await tone('CHARLIE')).toBe('#4422aa');
  // The graphics channel's chip colours NoaCG's own graphics, which air on that channel.
  await page.keyboard.press('Escape');
  await page.getByTestId('channel-legend').getByTestId('channel-chip').filter({ hasText: 'Graphics' }).click();
  await chipMenu.locator('input[type=color]').fill('#aa8822');
  await expect.poll(() => tone('Hairline')).toBe('#aa8822');
});

test('single-route cues retain restrained route accents without a redundant channel legend', async ({ page }) => {
  await production(page, CLIPS);
  await expect(page.getByTestId('channel-legend')).toHaveCount(0);
  // A channel colour an older production set keeps a chip, so it can be changed or reset (#2302).
  const id = await page.evaluate(async () => (await __noacgImport('/src/model/shows.ts')).loadShows()[0].id);
  await page.evaluate(async (id) => { (await __noacgImport('/src/model/shows.ts')).setRundownColor(id, 'channel:2', '#ff0000'); }, id);
  const kept = page.getByTestId('channel-legend').getByTestId('channel-chip');
  await expect(kept).toHaveCount(1);
  await kept.click();
  await page.getByTestId('channel-color-menu').getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByTestId('channel-legend')).toHaveCount(0);
  await expect(cue(page, 'Hairline').getByTestId('cue-layer')).toHaveAttribute('data-ch', 'output');
  await expect(cue(page, 'ALPHA').getByTestId('cue-layer')).toHaveAttribute('data-ch', '2');
  expect(await cue(page, 'ALPHA').evaluate(el => el.style.getPropertyValue('--pd-cue-accent'))).toMatch(/^#[0-9a-f]{6}$/);
});

test('a drop that cannot land is said while it hovers and after, and nothing moves', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page);
  await production(page, CLIPS);
  await folderOf(page, 'ALPHA', 'CHARLIE');
  await folder(page, 'Folder 1').getByTestId('select-folder').click();
  await expect(page.getByTestId('folder-mode-through')).toBeEnabled();
  await page.getByTestId('folder-mode-through').click();
  const writes = await countWrites(page);

  // A graphic cannot join a Play-through folder: the line under the list says why, as it hovers.
  await pickUp(page, cue(page, 'Hairline'));
  await aimAt(page, cue(page, 'BRAVO'), 'bottom');
  await expect(cue(page, 'BRAVO')).toHaveAttribute('data-drop', 'refused');
  await expect(page.getByTestId('rundown-note')).toContainText('a graphic');
  await page.mouse.up();
  await expect(page.getByTestId('rundown-note')).toContainText('a graphic');
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  ALPHA', '  BRAVO', '  CHARLIE']);
  // + Add into the held Play-through folder is refused as that drop is, and adds nothing (#3394).
  await folder(page, 'Folder 1').getByTestId('select-folder').click();
  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-add-osc').click();
  await expect(page.getByTestId('rundown-note')).toContainText('OSC cue is an OSC cue, and a folder that plays through plays clips and audio files only.');
  // The basic graphics too, before their files are waited for: here these never come.
  await page.route('**/packs/basics/**', () => {});
  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-basics').click();
  await page.getByTestId('basics-name').click();
  await page.getByTestId('basics-add').click();
  await expect(page.getByTestId('rundown-note')).toContainText('Name is a graphic, and a folder that plays through');
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  ALPHA', '  BRAVO', '  CHARLIE']);
  expect(await writes()).toBe(0);
});

test('with a Play-through folder held, CasparCG files and Audio land last in it; an image it would refuse is said and adds nothing', async ({ page }) => {
  // Issue #3398: the most natural add-into case, which used to land every file outside the folder.
  await seedSettings(page);
  await fakeBridge(page, { list: [...CLIPS.map(({ name }) => ({ name, kind: 'movie', frames: 250, fps: 25 })), { name: 'DELTA', kind: 'movie', frames: 250, fps: 25 }, { name: 'HORN', kind: 'audio', frames: 50, fps: 25 }] });
  await production(page, CLIPS, { folders: [{ labels: ['ALPHA', 'BRAVO'], name: 'Reel' }] });
  await holdFolder(page, 'Reel');
  await page.getByTestId('folder-mode-through').click();
  const add = async (menu: string, name: string) => {
    await holdFolder(page, 'Reel');
    await page.getByTestId('rundown-add').click();
    await page.getByTestId(menu).click();
    if (menu === 'menu-add-from-server') await page.getByTestId('picker-media').click();
    await page.locator(`[data-testid="picker-row"][data-name="${name}"]`).getByTestId('picker-add').click();
    await expect(page.getByTestId('picker-added')).toHaveText('Added 1 cue');
    await page.getByTestId('picker-done').click();
  };
  await add('menu-add-from-server', 'DELTA');
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Reel]', '  ALPHA', '  BRAVO', '  DELTA', 'CHARLIE']);
  await add('menu-add-audio', 'HORN');
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Reel]', '  ALPHA', '  BRAVO', '  DELTA', '  HORN', 'CHARLIE']);

  // A picture is a graphic: the folder refuses it in its drop's words, before anything is written.
  await holdFolder(page, 'Reel');
  const writes = await countWrites(page);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.locator('#pd-rundown input[type="file"][accept="image/*"]').setInputFiles({ name: 'Photo.png', mimeType: 'image/png', buffer: png });
  // Said where an upload says how it went.
  await expect(page.getByTestId('production-note')).toHaveText('Photo is a graphic, and a folder that plays through plays clips and audio files only.');
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Reel]', '  ALPHA', '  BRAVO', '  DELTA', '  HORN', 'CHARLIE']);
  expect(await writes()).toBe(0);
});

test('a folder write that does not land is said, and the rundown keeps what was saved', async ({ page }) => {
  await armStorageFailure(page);
  await production(page, CLIPS);
  await fillStorage(page);
  await selectCue(page, 'ALPHA');
  await selectCue(page, 'BRAVO', true);
  await page.getByTestId('new-folder').click();
  await expect(page.getByTestId('rundown-note')).toContainText('The folder was not saved');
  await expect(list(page).locator('.pd-folder')).toHaveCount(0);
  await freeStorage(page);
  await folderOf(page, 'ALPHA', 'BRAVO');
  await expect(page.getByTestId('rundown-note')).toHaveCount(0);
  await expect(folder(page, 'Folder 1')).toBeVisible();
});

test('One by one steps: each SPACE on its header takes the next cue and the graphic before it off, then goes back to the top', async ({ page }) => {
  // docs/CLIP_PLAYBACK_PLAN.md §20.1 (owner, 2026-09-29).
  await production(page, [], { graphics: [{ name: 'Strap A' }, { name: 'Strap B' }], folders: [{ labels: ['Strap A', 'Strap B'], name: 'Straps' }] });
  await holdFolder(page, 'Straps');
  const take = page.getByTestId('verb-take');
  await expect(take).toBeEnabled();
  await expect(take).toHaveAttribute('title', 'Take Strap A');
  await expect(page.getByTestId('preview-what')).toHaveText('Strap A · next in Straps');
  await expect(page.getByTestId('folder-mode-manual')).toHaveAttribute('title', /one at a time/);
  // A production with no server cue cannot choose Play through, and is told why.
  await expect(page.getByTestId('folder-mode-through')).toBeDisabled();
  await expect(page.getByTestId('folder-mode-through')).toHaveAttribute('title', /no server clip/);

  // A held SPACE steps once: a step is several actions, never ten a second.
  await page.keyboard.down(' ');
  await holdKeyRepeats(page, 4);
  await page.keyboard.up(' ');
  await expect(cue(page, 'Strap A').getByTestId('cue-up-here')).toBeVisible();
  await expect(cue(page, 'Strap B').getByTestId('cue-up-here')).toHaveCount(0);
  await expect(folder(page, 'Straps').getByTestId('folder-air')).toHaveText('1 UP');
  await expect(take).toContainText('NEXT');
  await expect(take).toHaveAttribute('title', 'Take Strap B, and Strap A off');
  await expect(page.getByTestId('preview-what')).toHaveText('Strap B · next in Straps');

  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap B').getByTestId('cue-up-here')).toBeVisible();
  await expect(cue(page, 'Strap A').getByTestId('cue-up-here')).toHaveCount(0);

  // The end: the last graphic off, and back to the top.
  await expect(take).toContainText('TAKE OFF');
  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap B').getByTestId('cue-up-here')).toHaveCount(0);
  await expect(page.getByTestId('production-note')).toHaveText('✓ Straps: back to its first cue');
  await expect(page.getByTestId('preview-what')).toHaveText('Strap A · next in Straps');
  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap A').getByTestId('cue-up-here')).toBeVisible();

  // With the cursor elsewhere, the rundown still marks the cue the folder takes next.
  await selectCue(page, 'Hairline');
  await expect(cue(page, 'Strap B').getByTestId('cue-step-next')).toBeVisible();

  // All out takes it off and every folder starts again from its first cue.
  await page.getByTestId('verb-out-all').click();
  await expect(cue(page, 'Strap A').getByTestId('cue-up-here')).toHaveCount(0);
  await expect(list(page).getByTestId('cue-step-next')).toHaveCount(0);
  await holdFolder(page, 'Straps');
  await expect(page.getByTestId('preview-what')).toHaveText('Strap A · next in Straps');

  // So does 0 on the header.
  await page.keyboard.press(' ');
  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap B').getByTestId('cue-up-here')).toBeVisible();
  await page.keyboard.press('0');
  await expect(cue(page, 'Strap B').getByTestId('cue-up-here')).toHaveCount(0);
  await expect(page.getByTestId('preview-what')).toHaveText('Strap A · next in Straps');
});

test("One by one: SPACE right after the operator's own move or Undo takes the next cue as it is now (#4876)", async ({ page }) => {
  await production(page, [], {
    graphics: [{ name: 'Strap A' }, { name: 'Strap B' }, { name: 'Strap C' }],
    folders: [{ labels: ['Strap A', 'Strap B', 'Strap C'], name: 'Straps' }],
  });
  await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    createGraphic(variantsFor('lower-third')[0].create({}), { name: 'Bumper' });
  });
  await holdFolder(page, 'Straps');
  const take = page.getByTestId('verb-take');
  /** SPACE as soon as the button names `next`, faster than any hand. */
  const spaceOnceNext = (next: string) => page.evaluate((next) => new Promise<void>((done) => {
    const button = document.querySelector('[data-testid="verb-take"]')!;
    const look = () => {
      if (!button.getAttribute('title')?.startsWith(next)) return;
      watch.disconnect();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
      done();
    };
    const watch = new MutationObserver(look);
    watch.observe(button, { attributes: true });
  }), next);
  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap A').getByTestId('cue-up-here')).toBeVisible();
  await expect(take).toHaveAttribute('title', /^Take Strap B/);
  await page.waitForTimeout(1200); // its own Take no longer explains a change

  let pressed = spaceOnceNext('Take Strap C');
  await drag(page, cue(page, 'Strap C'), cue(page, 'Strap B'), 'top');
  await pressed;
  await expect(cue(page, 'Strap C').getByTestId('cue-up-here')).toBeVisible();
  await expect(take).toHaveAttribute('title', /^Take Strap B/);
  await page.waitForTimeout(1200);

  // An Undo waits for the folder to be off air: C is moved first, and the Undo makes A first again.
  await page.keyboard.press('0');
  await expect(cue(page, 'Strap C').getByTestId('cue-up-here')).toHaveCount(0);
  await expect(take).toHaveAttribute('title', /^Take Strap A/);
  await drag(page, cue(page, 'Strap C'), cue(page, 'Strap A'), 'top');
  await expect(take).toHaveAttribute('title', /^Take Strap C/);
  await page.waitForTimeout(1200);
  pressed = spaceOnceNext('Take Strap A');
  await page.keyboard.press('ControlOrMeta+z');
  await pressed;
  await expect(cue(page, 'Strap A').getByTestId('cue-up-here')).toBeVisible();

  // Something added to the held folder is the operator's own edit too.
  await page.waitForTimeout(1200);
  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap C').getByTestId('cue-up-here')).toBeVisible();
  await page.waitForTimeout(1200);
  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap B').getByTestId('cue-up-here')).toBeVisible();
  await page.waitForTimeout(1200);
  pressed = spaceOnceNext('Take Bumper');
  await page.getByTestId('add-graphic-pick').selectOption({ label: 'Bumper' });
  await page.getByTestId('add-graphic').click();
  await pressed;
  await expect(cue(page, 'Bumper').getByTestId('cue-up-here')).toBeVisible();
});

test('One by one never stops a clip: a step past it leaves it playing, a cue taken by hand moves the step, and 0 stops the folder', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, TOGETHER_MEDIA, {
    graphics: [{ name: 'Strap' }, { name: 'Logo' }],
    folders: [{ labels: ['Strap', 'Logo', 'VT', 'BED'], name: 'Item' }],
  });
  expect(await drawn(page)).toEqual(['Hairline', '[Item]', '  Strap', '  Logo', '  VT', '  BED']);
  await holdFolder(page, 'Item');
  const take = page.getByTestId('verb-take');
  // Unpublished, a graphic taken is UP on the page; a clip plays through the Bridge and is ON AIR.
  const step = async (cueName: string, says: 'UP' | 'ON AIR' = 'UP') => {
    await expect(page.getByTestId('preview-what')).toHaveText(`${cueName} · next in Item`);
    await expect(take).toBeEnabled();
    await page.keyboard.press(' ');
    await expect(cue(page, cueName).locator('.pd-tag.up, .pd-tag.air')).toHaveText(says);
  };
  /** Solid red means on air and nothing else (#4542): a row, or a collapsed folder's header. */
  const RED = 'rgb(127, 29, 29)';
  const fill = (row: ReturnType<typeof cue>) => row.evaluate((el) => getComputedStyle(el).backgroundColor);
  await step('Strap');
  expect(await fill(cue(page, 'Strap'))).not.toBe(RED);
  // Collapsed over a graphic that is up on this page only, the header is dashed and not red either.
  const toggle = folder(page, 'Item').getByTestId('folder-toggle');
  await toggle.click();
  await expect(folder(page, 'Item')).toHaveClass(/up-here/);
  expect(await fill(folder(page, 'Item'))).not.toBe(RED);
  await toggle.click();
  await parkFocusOffControls(page);
  await step('Logo');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toHaveCount(0);
  // A graphic goes off whatever comes next, a clip included.
  await step('VT', 'ON AIR');
  await expect(cue(page, 'Logo').getByTestId('cue-up-here')).toHaveCount(0);
  // A clip is never stopped by a step: the bed comes in under it.
  await step('BED', 'ON AIR');
  await expect(cue(page, 'VT')).toContainText('ON AIR');
  expect(await fill(cue(page, 'VT'))).toBe(RED);
  // A row's own color is a tint over the fill: off air it shows, on air nothing dilutes the red.
  const tint = (row: ReturnType<typeof cue>) => row.evaluate((el) => getComputedStyle(el).backgroundImage);
  expect(await tint(cue(page, 'Strap'))).toContain('gradient');
  expect(await tint(cue(page, 'VT'))).toBe('none');
  expect(await fill(cue(page, 'Strap'))).not.toBe(RED);
  await toggle.click();
  await expect(folder(page, 'Item')).toHaveClass(/on-air/);
  expect(await fill(folder(page, 'Item'))).toBe(RED);
  await toggle.click();
  await parkFocusOffControls(page);
  expect(sent(fake)).toEqual(['take 2-10 VT', 'take 2-5 BED']);

  // Nothing left: back to the top, and the clips play on.
  await expect(take).toContainText('FROM THE TOP');
  await page.keyboard.press(' ');
  await expect(page.getByTestId('production-note')).toHaveText('✓ Item: back to its first cue');
  await expect(cue(page, 'VT')).toContainText('ON AIR');
  await expect(cue(page, 'BED')).toContainText('ON AIR');

  // Logo taken by hand: the step stands on it. What comes after it is on air already, so the next
  // press takes Logo off and goes back to the top - still never touching a clip.
  await selectCue(page, 'Logo');
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(cue(page, 'Logo').getByTestId('cue-up-here')).toBeVisible();
  await holdFolder(page, 'Item');
  await expect(take).toContainText('TAKE OFF');
  await page.keyboard.press(' ');
  await expect(cue(page, 'Logo').getByTestId('cue-up-here')).toHaveCount(0);
  await expect(cue(page, 'VT')).toContainText('ON AIR');
  expect(sent(fake)).toEqual(['take 2-10 VT', 'take 2-5 BED']);

  // 0 on the header stops the folder, its clips included.
  await page.keyboard.press('0');
  await expect(cue(page, 'VT')).not.toContainText('ON AIR');
  await expect(cue(page, 'BED')).not.toContainText('ON AIR');
  expect(sent(fake)).toEqual(['take 2-10 VT', 'take 2-5 BED', 'out 2-10', 'out 2-5']);
});

test('a step whose next cue cannot be taken sends nothing at all, and says why', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state'] });
  await production(page, CLIPS, {
    graphics: [{ name: 'Strap' }],
    playback: { ALPHA: { fadeIn: 'short' } },
    folders: [{ labels: ['Strap', 'ALPHA'], name: 'Item' }],
  });
  await holdFolder(page, 'Item');
  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
  // ALPHA fades in, which this Bridge cannot do: the step is off, and Strap stays up.
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await expect(page.getByTestId('folder-take-blocked')).toContainText('Update NoaCG Bridge');
  await page.keyboard.press(' ');
  await expect(page.getByTestId('production-note')).toContainText('Take was not sent');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
  expect(sent(fake)).toEqual([]);
});

test('Out while a step is still being sent takes what lands back off, and the folder starts again from the top', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, TOGETHER_MEDIA, { graphics: [{ name: 'Strap' }], folders: [{ labels: ['Strap', 'VT'], name: 'Item' }] });
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  fake.gate = (a) => (a.verb === 'take' && a.slot.layer === 10 ? held : undefined);
  await holdFolder(page, 'Item');
  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  // VT's take waits on the server; 0 comes before it lands.
  await page.keyboard.press(' ');
  await expect.poll(() => sent(fake)).toEqual(['take 2-10 VT']);
  await page.keyboard.press('0');
  release();
  await expect.poll(() => sent(fake)).toEqual(['take 2-10 VT', 'out 2-10']);
  await expect(cue(page, 'VT')).not.toContainText('ON AIR');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toHaveCount(0);
  await expect(page.getByTestId('preview-what')).toHaveText('Strap · next in Item');
});

test('0 sends a folder under way back to the top even when nothing of it is up any more', async ({ page }) => {
  await production(page, [], {
    graphics: [{ name: 'Strap A' }, { name: 'Strap B' }, { name: 'Strap C' }],
    folders: [{ labels: ['Strap A', 'Strap B', 'Strap C'], name: 'Straps' }],
  });
  await holdFolder(page, 'Straps');
  await page.keyboard.press(' ');
  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap B').getByTestId('cue-up-here')).toBeVisible();
  // Strap B taken off on its own row: nothing of the folder is up, and it still stands after B.
  await selectCue(page, 'Strap B');
  await parkFocusOffControls(page);
  await page.keyboard.press('0');
  await expect(cue(page, 'Strap B').getByTestId('cue-up-here')).toHaveCount(0);
  await holdFolder(page, 'Straps');
  await expect(page.getByTestId('preview-what')).toHaveText('Strap C · next in Straps');
  await expect(page.getByTestId('verb-out')).toBeEnabled();
  await page.keyboard.press('0');
  await expect(page.getByTestId('preview-what')).toHaveText('Strap A · next in Straps');
  await expect(page.getByTestId('verb-out')).toBeDisabled();
});

test('a step whose next cue has lost its graphic takes nothing off, and says why', async ({ page }) => {
  await production(page, [], {
    graphics: [{ name: 'Strap A' }, { name: 'Strap B' }],
    folders: [{ labels: ['Strap A', 'Strap B'], name: 'Straps' }],
  });
  // A teammate's save took Strap B's graphic away and left its cue: a record the page can be handed.
  await evaluateInPage(page, async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const show = m.loadShows().find((s) => s.name === 'Evening News')!;
    m.upsertShow({ ...show, graphics: show.graphics.filter((g) => g.name !== 'Strap B'), updatedAt: new Date().toISOString() });
  });
  await settleDurableWrites(page);
  await page.reload();
  await holdFolder(page, 'Straps');
  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap A').getByTestId('cue-up-here')).toBeVisible();
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await expect(page.getByTestId('verb-take')).toHaveAttribute('title', 'Strap B points at a graphic this production no longer has.');
  await page.keyboard.press(' ');
  await expect(page.getByTestId('production-note')).toHaveText('Take was not sent: Strap B points at a graphic this production no longer has.');
  await expect(cue(page, 'Strap A').getByTestId('cue-up-here')).toBeVisible();
});

test('All out stops what plays on the rundown\'s slots after a Bridge restart, which no cue can name any more', async ({ page }) => {
  // docs/CLIP_PLAYBACK_PLAN.md §20.1: the panic control clears everything on this production's air.
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, CLIPS);
  await selectCue(page, 'ALPHA');
  await expect(page.getByTestId('playout-cue-status')).toHaveAttribute('data-state', 'ok');
  await page.getByTestId('verb-take').click();
  await expect(cue(page, 'ALPHA')).toContainText('ON AIR');
  fake.restart();
  await page.getByTestId('production-status').click();
  await expect(page.getByTestId('server-unidentified')).toContainText('Unidentified item on 2-10', { timeout: 10_000 });
  await expect(cue(page, 'ALPHA')).not.toContainText('ON AIR');
  await expect(page.getByTestId('verb-out-all')).toBeEnabled();
  await page.getByTestId('verb-out-all').click();
  await page.getByTestId('production-status').click();
  await expect(page.getByTestId('server-unidentified')).toHaveCount(0, { timeout: 10_000 });
  expect(sent(fake)).toEqual(['take 2-10 ALPHA', 'out 2-10']);
  await expect(page.getByTestId('verb-out-all')).toBeDisabled();
});

// ── Play through ──────────────────────────────────────────────────────────────────────────────

async function throughFolder(page: Page): Promise<void> {
  await folderOf(page, 'ALPHA', 'CHARLIE');
  await folder(page, 'Folder 1').getByTestId('select-folder').click();
  // Offered once the Bridge has said it can play one file after another.
  await expect(page.getByTestId('folder-mode-through')).toBeEnabled();
  await page.getByTestId('folder-mode-through').click();
  await expect(page.getByTestId('folder-mode-through')).toHaveAttribute('aria-checked', 'true');
}

test('Play through: one Take sends one sequence on the folder slot, ON AIR follows it, and Out stops it', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, CLIPS);
  await throughFolder(page);
  await expect(page.getByTestId('folder-slot-summary')).toHaveText('2 · Inserts · layer 10, the default for new media');
  await expect(folder(page, 'Folder 1').getByTestId('folder-slot')).toHaveText('2-10');
  // Each clip before the last plays the next by the folder's rule, and says so on its row.
  await expect(cue(page, 'ALPHA').getByRole('img', { name: 'Plays the next, set by the folder' })).toBeVisible();
  await expect(cue(page, 'CHARLIE').getByRole('img', { name: 'Plays the next, set by the folder' })).toHaveCount(0);

  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(cue(page, 'ALPHA')).toContainText('ON AIR');
  expect(fake.actions).toHaveLength(1);
  const action = fake.actions[0] as { verb: string; slot: unknown; entries: { item: { name: string } }[]; loop?: unknown };
  expect(action.verb).toBe('sequence');
  expect(action.slot).toEqual({ adapter: 'casparcg', channel: 2, layer: 10 });
  expect(action.entries.map((e) => e.item.name)).toEqual(['ALPHA', 'BRAVO', 'CHARLIE']);
  expect(action.loop).toBeUndefined();
  await expect(folder(page, 'Folder 1').getByTestId('folder-air')).toHaveText('ON AIR');

  // The server moves on by itself; ON AIR follows it down the folder.
  fake.skew += 10_500;
  await expect(cue(page, 'BRAVO')).toContainText('ON AIR', { timeout: 10_000 });
  await expect(cue(page, 'ALPHA')).not.toContainText('ON AIR');

  // Out on the header takes the folder off - its slot, and nothing else.
  await folder(page, 'Folder 1').getByTestId('select-folder').click();
  await page.getByTestId('verb-out').click();
  await expect(cue(page, 'BRAVO')).not.toContainText('ON AIR');
  expect(fake.actions.map((a) => `${a.verb} ${a.slot.channel}-${a.slot.layer}`)).toEqual(['sequence 2-10', 'out 2-10']);
});

test('Play through from a clip in it plays from there to the end, and the clip panel says the folder decides', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, CLIPS);
  await throughFolder(page);

  await selectCue(page, 'ALPHA');
  await expect(page.getByTestId('clip-end-folder')).toHaveText('→ Plays the next, set by the folder');
  await expect(page.getByTestId('playout-cue-where')).toContainText('the slot of Folder 1');
  // The last clip keeps its own ending, but never Play next: it would leave the folder.
  await selectCue(page, 'CHARLIE');
  await expect(page.getByTestId('clip-end-next')).toHaveCount(0);
  await expect(page.getByTestId('clip-end-hold')).toBeVisible();
  await expect(page.getByTestId('clip-end-loop')).toBeVisible();

  await selectCue(page, 'BRAVO');
  await page.getByTestId('verb-take').click();
  await expect(cue(page, 'BRAVO')).toContainText('ON AIR');
  const action = fake.actions[0] as { verb: string; entries: { item: { name: string } }[] };
  expect(action.verb).toBe('sequence');
  expect(action.entries.map((e) => e.item.name)).toEqual(['BRAVO', 'CHARLIE']);
});

test('Play through on vMix: the folder plays on its clips\' player, starts over, and All out still reaches a clip whose cue is gone', async ({ page }, info) => {
  const folderPath = 'C:/Videos';
  const files = ['ALPHA.mp4', 'BRAVO.mp4', 'CHARLIE.mp4'];
  const vmix = fakeVmix(8, { folder: folderPath, timed: true, sequences: true, files: { [folderPath]: { '': files.map((name) => ({ name, kind: 'movie', frames: 250, fps: 25 })) } } });
  const media = vmix.media!;
  await seedSettings(page);
  const fake = await fakeBridge(page, { vmix });
  fake.features = ['state', 'playback', 'sequence', 'sequence-loop'];
  const showId = await production(page, files.map((name) => ({ name, adapter: 'vmix', channel: undefined, layer: 0, mediaKind: 'movie', frames: 250, fps: 25 })),
    { folders: [{ labels: files, mode: 'through', end: 'loop' }] });
  await expect(folder(page, 'Folder 1').getByTestId('folder-slot')).toHaveCount(0);
  await folder(page, 'Folder 1').getByTestId('select-folder').click();
  await expect(page.getByTestId('folder-slot-summary')).toHaveText('NoaCG Clips, the vMix player of its clips');
  await expect(page.getByTestId('folder-channel')).toHaveCount(0);

  await page.getByTestId('verb-take').click();
  await expect(cue(page, 'ALPHA')).toContainText('ON AIR');
  await expect(folder(page, 'Folder 1').getByTestId('folder-air')).toHaveText('ON AIR');
  expect(media.actions).toHaveLength(1);
  expect(media.actions[0].action).toMatchObject({ verb: 'sequence', loop: true, slot: { adapter: 'vmix', player: 'clips' }, entries: files.map((name) => ({ item: { name } })) });
  await page.screenshot({ path: info.outputPath('vmix-folder.png') });
  for (const next of ['BRAVO', 'CHARLIE', 'ALPHA']) {
    vmix.playNext('clips');
    await expect(cue(page, next)).toContainText('ON AIR');
  }

  // BRAVO leaves the rundown while the run goes on, and the page opens again on it.
  await evaluateInPage(page, async (id: string) => {
    const { loadShows, removeShowCue } = await __noacgImport('/src/model/shows.ts');
    removeShowCue(id, loadShows().find((s) => s.id === id)!.cues!.find((c) => c.label.startsWith('BRAVO'))!.id);
  }, showId);
  await settleDurableWrites(page);
  vmix.playNext('clips');
  await page.reload();
  await expect(page.getByTestId('playout-on-air')).toContainText('BRAVO.mp4 (NoaCG Clips)');
  await expect(folder(page, 'Folder 1').getByTestId('folder-air')).toHaveCount(0);
  await page.getByTestId('verb-out-all').click();
  await expect.poll(() => media.actions.length).toBe(2);
  expect(media.actions[1].action).toMatchObject({ verb: 'out-player-held', slot: { adapter: 'vmix', player: 'clips' }, expectedPlayerInstance: expect.any(String) });
  await expect(page.getByTestId('playout-on-air')).toHaveCount(0);
});

test('Loop the folder is offered only by a Bridge that can loop a sequence, and its Take starts it over after the last clip', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, CLIPS);
  await throughFolder(page);
  // Bridge 0.5.0 would drop a loop it does not know: the choice is off, and says why.
  await expect(page.getByTestId('folder-end-loop')).toBeDisabled();
  await expect(page.getByTestId('folder-end-loop')).toHaveAttribute('title', /NoaCG Bridge/);

  fake.features = ['state', 'playback', 'sequence', 'sequence-loop'];
  fake.version = '0.6.0';
  await settleDurableWrites(page);
  await page.reload();
  await folder(page, 'Folder 1').getByTestId('select-folder').click();
  await expect(page.getByTestId('folder-end-loop')).toBeEnabled({ timeout: 10_000 });
  await page.getByTestId('folder-end-loop').click();
  await expect(page.getByTestId('folder-end-hint')).toHaveText('Starts over after CHARLIE, until Out');
  await expect(folder(page, 'Folder 1').getByTestId('folder-loop')).toBeVisible();
  await expect(cue(page, 'CHARLIE').getByRole('img', { name: 'Starts the folder over, set by the folder' })).toBeVisible();

  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(cue(page, 'ALPHA')).toContainText('ON AIR');
  const action = fake.actions[0] as { verb: string; entries: { item: { name: string } }[]; loop?: unknown };
  expect(action.verb).toBe('sequence');
  expect(action.loop).toBe(true);
  expect(action.entries.map((e) => e.item.name)).toEqual(['ALPHA', 'BRAVO', 'CHARLIE']);

  // Round again after the last clip.
  fake.skew += 30_500;
  await expect(cue(page, 'ALPHA')).toContainText('ON AIR', { timeout: 10_000 });
  fake.skew += 10_000;
  await expect(cue(page, 'BRAVO')).toContainText('ON AIR', { timeout: 10_000 });
});

// ── All together ──────────────────────────────────────────────────────────────────────────────

test('All together: one Take starts every cue in it, a refused one is NOT TAKEN with why, and Out takes all of it off', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, [
    { name: 'OPENER', mediaKind: 'movie', frames: 250, fps: 25 },
    { name: 'STING', mediaKind: 'audio', frames: 250, fps: 25 },
  ]);
  await folderOf(page, 'Hairline', 'STING');
  await folder(page, 'Folder 1').getByTestId('select-folder').click();
  await page.getByTestId('folder-mode-together').click();
  await expect(page.getByTestId('preview-what')).toContainText('first in Folder 1');

  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(cue(page, 'Hairline').getByTestId('cue-up-here')).toBeVisible();
  await expect(cue(page, 'OPENER')).toContainText('ON AIR');
  await expect(cue(page, 'STING')).toContainText('ON AIR');
  await expect(folder(page, 'Folder 1').getByTestId('folder-air')).toHaveText('ON AIR');
  // The server cues first, in rundown order, then the graphics.
  expect(fake.actions.map((a) => `${a.verb} ${a.slot.channel}-${a.slot.layer}`)).toEqual(['take 2-10', 'take 2-5']);

  // Out on the header: all of it, each with its own fade out, and nothing outside it.
  await page.getByTestId('verb-out').click();
  await expect(cue(page, 'Hairline').getByTestId('cue-up-here')).toHaveCount(0);
  await expect(cue(page, 'OPENER')).not.toContainText('ON AIR');
  await expect(cue(page, 'STING')).not.toContainText('ON AIR');
  expect(fake.actions.slice(2).map((a) => `${a.verb} ${a.slot.channel}-${a.slot.layer}`)).toEqual(['out 2-10', 'out 2-5']);

  // The opener's Take gets no answer in time, so it has no mark. Out still reaches it, on its slot (#4919).
  fake.refuse = (a) => (a.verb === 'take' && a.slot.layer === 10 ? 'No answer from CasparCG in time.' : null);
  fake.unanswered = true;
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(cue(page, 'STING')).toContainText('ON AIR');
  await expect(cue(page, 'OPENER')).not.toContainText('ON AIR');
  await page.getByTestId('verb-out').click();
  await expect(page.getByTestId('production-note')).toHaveText('✓ Out: Folder 1');
  expect(fake.actions.slice(6).map((a) => `${a.verb} ${a.slot.channel}-${a.slot.layer}`)).toEqual(['out 2-5', 'out 2-10']);
  fake.unanswered = false;
  // After a Bridge restart no clip has a mark. Out takes the graphic off, stops no clip it cannot name, and says so.
  fake.refuse = () => null;
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(cue(page, 'OPENER')).toContainText('ON AIR');
  await expect(cue(page, 'STING')).toContainText('ON AIR');
  fake.restart();
  await expect(cue(page, 'OPENER')).not.toContainText('ON AIR', { timeout: 10_000 });
  await expect(cue(page, 'STING')).not.toContainText('ON AIR');
  const before = fake.actions.length;
  await page.getByTestId('verb-out').click();
  await expect(page.getByTestId('production-note')).toContainText('OPENER is still on 2-10, and this page cannot tell who put it there.');
  await expect(cue(page, 'Hairline').getByTestId('cue-up-here')).toHaveCount(0);
  expect(fake.actions.length).toBe(before);
  await page.getByTestId('verb-out-all').click();
  await expect.poll(() => fake.actions.slice(before).filter((a) => a.verb === 'out').length).toBe(2);

  // The server refuses the sting: the rest goes up, and the sting says why on its own row.
  fake.refuse = (a) => (a.verb === 'take' && a.slot.layer === 5 ? 'File not found' : null);
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(cue(page, 'OPENER')).toContainText('ON AIR');
  await expect(cue(page, 'STING').getByTestId('cue-take-miss')).toHaveText('NOT TAKEN');
  await expect(folder(page, 'Folder 1').getByTestId('folder-air')).toHaveText('2 OF 3 ON AIR');
  await expect(page.getByTestId('production-note')).toContainText('STING');
  // The folder's panel lists each child's own outcome: partial success is never one green group
  // (data-sources C6, AC-16).
  const child = (label: string) => page.getByTestId('folder-child').filter({ hasText: label });
  await expect(child('OPENER')).toHaveAttribute('data-outcome', 'air');
  // Not published: the graphic is up on this page only, as its row says.
  await expect(child('Hairline')).toHaveAttribute('data-outcome', 'up');
  await expect(child('STING')).toHaveAttribute('data-outcome', 'miss');
  await expect(child('STING').getByTestId('folder-child-why')).toContainText('File not found');

  // NoaCG Bridge stops answering: what PROGRAM names on the server is the last it knew, and the
  // picture is marked so, never left looking live.
  fake.missing = true;
  await expect(page.getByTestId('playout-on-air')).toHaveAttribute('data-stale', 'true', { timeout: 15_000 });
  await expect(page.getByTestId('playout-on-air')).toHaveAttribute('title', /what the server last reported/);
  await expect(page.getByTestId('program-frame')).toHaveAttribute('data-stale', 'true');
  await expect(page.getByTestId('program-stale')).toHaveText('BRIDGE NOT ANSWERING · NOT LIVE');
  fake.missing = false;
  await expect(page.getByTestId('program-frame')).not.toHaveAttribute('data-stale', 'true', { timeout: 15_000 });
  await expect(page.getByTestId('playout-on-air')).not.toHaveAttribute('data-stale', 'true');
  await expect(page.getByTestId('playout-on-air')).toContainText('server: OPENER');
});

test('All together names the children that collide on one layer, beside the refusal that keeps the Take from going (C6)', async ({ page }) => {
  await production(page, [], {
    graphics: [{ name: 'Strap', layer: 20 }],
    folders: [{ labels: ['Hairline', 'Strap'], name: 'Pair', mode: 'together' }],
  });
  await holdFolder(page, 'Pair');
  const child = (label: string) => page.getByTestId('folder-child').filter({ has: page.locator('.pd-folder-where-cue', { hasText: new RegExp(`^${label}$`) }) });
  await expect(child('Hairline')).toContainText('L20');
  await expect(child('Strap').getByTestId('folder-child-clash')).toHaveText('same place as Hairline');
  await expect(child('Hairline').getByTestId('folder-child-clash')).toHaveText('same place as Strap');
  // The policy: All together never takes two cues to one place, so the Take waits and says why.
  await expect(page.getByTestId('folder-take-blocked')).toContainText('both air on layer 20');
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  // Where TAKE sends it, before the first publish: this page and nowhere else.
  await expect(page.getByTestId('verb-target')).toHaveText('To: this page only');
});

// ── The rundown, seeded ───────────────────────────────────────────────────────────────────────

test('a range over a collapsed header takes the whole folder, and a folder made from a member lands after its old one', async ({ page }) => {
  await production(page, CLIPS, { folders: [{ labels: ['ALPHA', 'BRAVO'], collapsed: true }] });
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', 'CHARLIE']);
  await selectCue(page, 'Hairline');
  await selectCue(page, 'CHARLIE', true);
  // The collapsed header stands for its hidden cues: 4 in the range, and the new folder takes them,
  // so the old one is gone and its name is free again.
  await expect(page.getByTestId('range-count')).toHaveText('4 selected');
  await page.getByTestId('new-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Hairline', '  ALPHA', '  BRAVO', '  CHARLIE']);

  // A folder from a member: it leaves its folder and lands right after it, one past the highest name.
  await cue(page, 'ALPHA').getByTestId('cue-menu').click();
  await page.getByTestId('cue-new-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Hairline', '  BRAVO', '  CHARLIE', '[Folder 2]', '  ALPHA']);
});

test('a pointer in the gap between rows keeps its aim, and a folder dragged onto another folder lands beside it', async ({ page }) => {
  await production(page, CLIPS, { folders: [{ labels: ['Hairline', 'ALPHA'] }, { labels: ['BRAVO', 'CHARLIE'] }] });
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Hairline', '  ALPHA', '[Folder 2]', '  BRAVO', '  CHARLIE']);
  const writes = await countWrites(page);

  // Folder 1 down onto a member of Folder 2: after Folder 2, never inside it - and the line is drawn
  // there, under Folder 2's last cue, not on the row under the pointer.
  await pickUp(page, folder(page, 'Folder 1'));
  await aimAt(page, cue(page, 'BRAVO'), 'middle');
  await expect(cue(page, 'CHARLIE')).toHaveAttribute('data-drop', 'after');
  await expect(cue(page, 'CHARLIE')).toHaveAttribute('data-drop-inside', 'false');
  await expect(cue(page, 'BRAVO')).not.toHaveAttribute('data-drop');
  await page.mouse.up();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 2]', '  BRAVO', '  CHARLIE', '[Folder 1]', '  Hairline', '  ALPHA']);
  // And onto Folder 2's header, top third: before it.
  await drag(page, folder(page, 'Folder 1'), folder(page, 'Folder 2'), 'top');
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  Hairline', '  ALPHA', '[Folder 2]', '  BRAVO', '  CHARLIE']);
  expect(await writes()).toBe(2);

  // Aimed at BRAVO, then resting in the 3px gap under it: the aim stays on BRAVO, the end strip is
  // never the aim, and letting go there lands after BRAVO, not at the end.
  await pickUp(page, cue(page, 'Hairline'));
  await aimAt(page, cue(page, 'BRAVO'), 'bottom');
  await expect(cue(page, 'BRAVO')).toHaveAttribute('data-drop', 'after');
  const bravo = (await cue(page, 'BRAVO').boundingBox())!;
  await page.mouse.move(bravo.x + bravo.width / 2, bravo.y + bravo.height + 1.5, { steps: 2 });
  await page.mouse.move(bravo.x + bravo.width / 2 + 1, bravo.y + bravo.height + 1.5);
  await expect(page.getByTestId('rundown-drop-end')).not.toHaveAttribute('data-drop');
  await page.mouse.up();
  await expect.poll(() => drawn(page)).toEqual(['[Folder 1]', '  ALPHA', '[Folder 2]', '  BRAVO', '  Hairline', '  CHARLIE']);
  expect(await writes()).toBe(3);
});

test('a graphic cannot be moved into a Play-through folder from its menu either; a clip can', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page);
  await production(page, CLIPS, { folders: [{ labels: ['ALPHA', 'BRAVO'], mode: 'through' }] });
  await cue(page, 'Hairline').getByTestId('cue-menu').click();
  const into = page.getByTestId('cue-into-folder');
  await expect(into).toBeDisabled();
  await expect(into).toHaveAttribute('title', /Hairline is a graphic/);
  await page.keyboard.press('Escape');
  await cue(page, 'CHARLIE').getByTestId('cue-menu').click();
  await expect(page.getByTestId('cue-into-folder')).toBeEnabled();
  await page.getByTestId('cue-into-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  ALPHA', '  BRAVO', '  CHARLIE']);
});

test('the cursor in a folder that collapses: the header holds it, SPACE takes the cue, the next arrow leaves the folder', async ({ page }) => {
  await production(page, CLIPS, { folders: [{ labels: ['Hairline', 'ALPHA'] }] });
  await selectCue(page, 'Hairline');
  await folder(page, 'Folder 1').getByTestId('folder-toggle').click();
  await expect(folder(page, 'Folder 1')).toHaveClass(/holds-cursor/);
  await expect(folder(page, 'Folder 1')).not.toHaveClass(/selected/);
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  // The hidden cue went up, and the collapsed header carries its tally.
  await expect(folder(page, 'Folder 1')).toHaveClass(/up-here/);
  await expect(folder(page, 'Folder 1').getByTestId('folder-air')).toHaveText('1 UP');
  // It is the list's one stop for Tab too, in place of the row it hides.
  const stops = () => list(page).locator('.pd-cue, .pd-folder').evaluateAll((rows) =>
    rows.flatMap((r, i) => ([...r.querySelectorAll('button')].some((b) => b.tabIndex >= 0) ? [i] : [])));
  expect(await stops()).toEqual([0]);
  // The toggle keeps the keyboard through opening and closing, and gives it up when the cursor moves on.
  const toggle = folder(page, 'Folder 1').getByTestId('folder-toggle');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(cue(page, 'Hairline')).toBeVisible();
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(cue(page, 'Hairline')).toHaveCount(0);
  await expect(toggle).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(cue(page, 'BRAVO').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  await expect(cue(page, 'BRAVO').getByTestId('select-cue')).toBeFocused();
});

test('Remove folder while its header is held: the cues keep their order and lose their indent, the cursor goes to its first cue, nothing airs', async ({ page }) => {
  await production(page, CLIPS, { folders: [{ labels: ['ALPHA', 'BRAVO'] }] });
  await holdFolder(page, 'Folder 1');
  await folder(page, 'Folder 1').getByTestId('folder-menu').click();
  await page.getByTestId('remove-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', 'ALPHA', 'BRAVO', 'CHARLIE']);
  await expect(cue(page, 'ALPHA').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('folder-editor')).toHaveCount(0);
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
});

test('§18 cases 20 and 21: an orphan folderId and an empty folder draw no header; a split folder shows (continued) and the next drag gathers it', async ({ page }) => {
  await production(page, CLIPS);
  // A record as an older build or a merge could leave it: A(F) B C(F), a folder no cue names, and a
  // cue naming a folder that does not exist.
  await evaluateInPage(page, async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const show = structuredClone(m.loadShows().find((s) => s.name === 'Evening News')!);
    const [h, a, b, c] = show.cues!;
    show.folders = [
      { id: 'F', name: 'Block A', mode: 'manual' },
      { id: 'EMPTY', name: 'Nobody', mode: 'manual' },
    ];
    show.cues = [{ ...h, folderId: 'GONE' }, { ...a, folderId: 'F' }, b, { ...c, folderId: 'F' }];
    m.upsertShow(show);
  });
  await settleDurableWrites(page);
  await page.reload();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Block A]', '  ALPHA', 'BRAVO', '[Block A]', '  CHARLIE']);
  await expect(list(page).locator('.pd-folder-cont')).toHaveCount(1);
  await expect(folder(page, 'Block A').nth(1)).toContainText('(continued)');
  await expect(list(page).locator('.pd-folder', { hasText: 'Nobody' })).toHaveCount(0);

  // The (continued) header is a stop for the keys and can be held.
  await selectCue(page, 'BRAVO');
  await parkFocusOffControls(page);
  await page.keyboard.press('ArrowDown');
  await expect(folder(page, 'Block A').nth(1)).toHaveClass(/selected/);

  // The next move gathers it, in one write.
  const writes = await countWrites(page);
  await drag(page, cue(page, 'Hairline'), cue(page, 'BRAVO'), 'bottom');
  await expect.poll(() => drawn(page)).toEqual(['[Block A]', '  ALPHA', '  CHARLIE', 'BRAVO', 'Hairline']);
  expect(await writes()).toBe(1);
});

test('a folder write that does not land - a drag, Remove folder - is said, and the rundown keeps what was saved', async ({ page }) => {
  await armStorageFailure(page);
  await production(page, CLIPS, { folders: [{ labels: ['ALPHA', 'BRAVO'] }] });
  await fillStorage(page);
  await drag(page, cue(page, 'CHARLIE'), cue(page, 'BRAVO'), 'bottom');
  await expect(page.getByTestId('rundown-note')).toContainText('The move was not saved');
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  ALPHA', '  BRAVO', 'CHARLIE']);
  await folder(page, 'Folder 1').getByTestId('folder-menu').click();
  await page.getByTestId('remove-folder').click();
  await expect(page.getByTestId('rundown-note')).toContainText('The folder was not removed');
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  ALPHA', '  BRAVO', 'CHARLIE']);
  // The claimed failure is the note's alone: no second, general storage dialog.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await freeStorage(page);
});

test('a duplicate of a cue in no folder goes right after it', async ({ page }) => {
  await production(page, CLIPS);
  await cue(page, 'ALPHA').getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', 'ALPHA', 'ALPHA copy', 'BRAVO', 'CHARLIE']);
});

test('the list follows the air into a collapsed folder: its header comes into view, and it stays collapsed', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page);
  const many = Array.from({ length: 24 }, (_, i) => ({ name: `FILLER_${String(i + 1).padStart(2, '0')}`, mediaKind: 'movie', frames: 250, fps: 25 }));
  await production(page, [...many, ...CLIPS], { folders: [{ labels: ['ALPHA', 'BRAVO', 'CHARLIE'], mode: 'through', collapsed: true }] });
  const header = folder(page, 'Folder 1');
  // Hold the header by the keys, then scroll it away without a hand on the list (a wheel would hold
  // the list still for ten seconds).
  await selectCue(page, 'FILLER_24');
  await parkFocusOffControls(page);
  await page.keyboard.press('ArrowDown');
  await expect(header).toHaveClass(/selected/);
  await list(page).evaluate((l) => l.scrollTo({ top: 0 }));
  await expect(header).not.toBeInViewport();
  await page.keyboard.press(' ');
  await expect(header).toHaveClass(/on-air/);
  await expect(header).toBeInViewport();
  await expect(header.getByTestId('folder-toggle')).toHaveAttribute('aria-expanded', 'false');
});

test('the find: `/` and a few words find a cue, Down and Enter select it without airing it, and SPACE takes it', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  const many = Array.from({ length: 24 }, (_, i) => ({ name: `FILLER_${String(i + 1).padStart(2, '0')}`, mediaKind: 'movie', frames: 250, fps: 25 }));
  await production(page, [...many, ...CLIPS], { folders: [{ labels: ['ALPHA', 'BRAVO', 'CHARLIE'], collapsed: true }] });
  const find = page.getByTestId('rundown-find');
  const matches = list(page).getByTestId('rundown-find-match');
  const active = matches.and(page.locator('[aria-current="true"]'));
  await selectCue(page, 'Hairline');
  await parkFocusOffControls(page);

  // Typing in a cue's own field never opens the find.
  await page.locator('.pd-cue-title').first().click();
  await page.keyboard.press('/');
  await expect(find).not.toBeFocused();
  await expect(page.locator('.pd-cue-title').first()).toHaveValue(/\/$/);
  await page.keyboard.press('Backspace');
  await parkFocusOffControls(page);

  // Every word, any case and accent: FILLER_02, 12, 20 to 24, in rundown order, the first active.
  await page.keyboard.press('/');
  await expect(find).toBeFocused();
  await page.keyboard.type('fÏll 2');
  await expect(matches.locator('.pd-cue-label strong')).toHaveText(['FILLER_02', 'FILLER_12', 'FILLER_20', 'FILLER_21', 'FILLER_22', 'FILLER_23', 'FILLER_24']);
  await expect(active).toHaveCount(1);
  await expect(active).toContainText('FILLER_02');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await expect(active).toContainText('FILLER_20');
  await page.keyboard.press('Enter');

  // Selected, in view, the list whole again, and nothing aired.
  await expect(find).toHaveValue('');
  await expect(cue(page, 'FILLER_20').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  await expect(cue(page, 'FILLER_20')).toBeInViewport();
  await expect(folder(page, 'Folder 1')).toHaveCount(1);
  await expect(list(page).locator('.pd-cue.on-air, .pd-cue.up-here')).toHaveCount(0);
  expect(sent(fake)).toEqual([]);
  // Focus is back on the rundown, so SPACE takes the cue it chose.
  await expect(find).not.toBeFocused();
  await page.keyboard.press(' ');
  await expect.poll(() => sent(fake)).toEqual(['take 2-10 FILLER_20']);
});

test('cues of one graphic with the same first texts read the choice they differ in, and the find still knows both (#4953)', async ({ page }) => {
  await production(page);
  await page.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { template } = useTemplateStore.getState();
    const show = m.loadShows().at(-1)!;
    // A graphic that holds a whole tournament: its first texts are the same in every cue, a choice picks the player.
    const items = ['Opening match, left', 'Final, upper player', 'Final, lower player'].map((text, i) => ({ text, value: String(i) }));
    const { error } = m.addGraphicToShow(show.id, { ...template, name: 'Cup players', fields: [...template.fields, { field: 'f90', ftype: 'dropdown', title: 'Player on air', value: '0', items }] });
    if (error) throw new Error(error);
    const pooled = m.loadShows().find((s) => s.id === show.id)!.graphics.find((g) => g.name === 'Cup players')!;
    const first = m.loadShows().find((s) => s.id === show.id)!.cues!.find((c) => c.sourceId === pooled.id)!;
    const all = { f0: 'Vantar', f1: 'Mirelle' };
    m.updateShowCue(show.id, first.id, { label: 'Player one', values: { ...all, f90: '0' } });
    m.addShowCue(show.id, pooled.id, { label: 'Player two', values: { ...all, f90: '1' } });
    m.addShowCue(show.id, pooled.id, { label: 'Player three', values: { ...all, f90: '2' } });
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
  });
  await page.reload();
  const words = (label: string) => cue(page, label).locator('.pd-cue-sum');
  await expect(words('Player one')).toHaveText('Opening match, left');
  await expect(words('Player two')).toHaveText('Final, upper player');
  await expect(words('Player three')).toHaveText('Final, lower player');

  // A name typed into one cue tells that cue apart by itself; the others keep their choice.
  await selectCue(page, 'Player three');
  await page.getByTestId('cue-field-f0').fill('Tessera');
  await expect(words('Player three')).toHaveText('Tessera · Mirelle');
  await expect(words('Player two')).toHaveText('Final, upper player');

  const find = page.getByTestId('rundown-find');
  const matches = list(page).getByTestId('rundown-find-match').locator('.pd-cue-label strong');
  await find.fill('final upper');
  await expect(matches).toHaveText(['Player two']);
  await find.fill('vantar');
  await expect(matches).toHaveText(['Player one', 'Player two']);
});

test('the find reaches into a collapsed folder by the folder\'s name, and Escape puts the selection, the scroll and the folder back', async ({ page }) => {
  const many = Array.from({ length: 24 }, (_, i) => ({ name: `FILLER_${String(i + 1).padStart(2, '0')}`, mediaKind: 'movie', frames: 250, fps: 25 }));
  await production(page, [...many, ...CLIPS], { folders: [{ labels: ['ALPHA', 'BRAVO', 'CHARLIE'], name: 'Opening titles', collapsed: true }] });
  await selectCue(page, 'FILLER_03');
  await list(page).evaluate((l) => l.scrollTo({ top: 120 }));
  const before = await list(page).evaluate((l) => l.scrollTop);
  await parkFocusOffControls(page);

  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('rundown-find')).toBeFocused();
  await page.keyboard.type('opening bravo');
  await expect(list(page).getByTestId('rundown-find-match').locator('.pd-cue-label strong')).toHaveText(['BRAVO']);
  await page.keyboard.press('Escape');

  await expect(page.getByTestId('rundown-find')).toHaveValue('');
  await expect(cue(page, 'FILLER_03').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  await expect(folder(page, 'Opening titles').getByTestId('folder-toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(cue(page, 'BRAVO')).toHaveCount(0);
  await expect.poll(() => list(page).evaluate((l) => l.scrollTop)).toBe(before);

  // Opened and closed with nothing typed, the list stays where it was.
  await parkFocusOffControls(page);
  await page.keyboard.press('/');
  await page.keyboard.press('Escape');
  await expect.poll(() => list(page).evaluate((l) => l.scrollTop)).toBe(before);
  // Leaving the box for anything but a match puts the whole list back, so the keys never walk rows
  // that are not drawn.
  await page.keyboard.press('/');
  await page.keyboard.type('bravo');
  await expect(list(page).getByTestId('rundown-find-match')).toHaveCount(1);
  await page.getByTestId('production-page').locator('.pd-monitors').first().click({ position: { x: 5, y: 5 } });
  await expect(list(page).getByTestId('rundown-find-match')).toHaveCount(0);
  await expect(page.getByTestId('rundown-find')).toHaveValue('');
  await expect(cue(page, 'FILLER_03').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  // A match's ⋯ menu is not a match: pressing it leaves the find too, so the arrows that follow walk
  // the whole list.
  await parkFocusOffControls(page);
  await page.keyboard.press('/');
  await page.keyboard.type('bravo');
  await list(page).getByTestId('rundown-find-match').getByTestId('cue-menu').click();
  await expect(list(page).getByTestId('rundown-find-match')).toHaveCount(0);
  await expect(page.getByTestId('rundown-find')).toHaveValue('');
});

test('a cue that already had `/` as its shortcut keeps it; Ctrl+K still opens the find', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, CLIPS);
  await page.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const show = m.loadShows().find((s) => s.name === 'Evening News')!;
    const bravo = show.cues!.find((c) => c.label === 'BRAVO')!;
    const { error } = m.setCueShortcut(show.id, bravo.id, '@Slash:/');
    if (error) throw new Error(error);
  });
  await expect(cue(page, 'BRAVO').locator('.pd-cue-hotkey')).toHaveText('/');
  await parkFocusOffControls(page);
  await page.keyboard.press('/');
  await expect.poll(() => sent(fake)).toEqual(['take 2-10 BRAVO']);
  await expect(page.getByTestId('rundown-find')).not.toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('rundown-find')).toBeFocused();
});

// ── Play through, seeded ─────────────────────────────────────────────────────────────────────

const THROUGH_MEDIA = [
  { name: 'ALPHA', mediaKind: 'audio', frames: 250, fps: 25 },
  { name: 'BRAVO', mediaKind: 'movie', frames: 250, fps: 25 },
  { name: 'CHARLIE', mediaKind: 'movie', frames: 250, fps: 25 },
];

test('Play through: each clip gives up its own ending but the last, the sequence plays on the folder slot, and a new slot takes the next Take', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, THROUGH_MEDIA, {
    playback: {
      BRAVO: { end: 'clear', fadeOut: 'short', fadeIn: 'long' },
      CHARLIE: { end: 'clear', fadeOut: 'short' },
    },
    folders: [{ labels: ['ALPHA', 'BRAVO', 'CHARLIE'], mode: 'through' }],
  });
  await holdFolder(page, 'Folder 1');
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  await page.keyboard.press(' ');
  await expect(cue(page, 'ALPHA')).toContainText('ON AIR');
  expect(sent(fake)).toEqual(['sequence 2-10 ALPHA,BRAVO,CHARLIE']);
  const entries = fake.actions[0].entries as { playback?: Record<string, unknown> }[];
  // The audio file plays on the folder's slot like the rest; BRAVO keeps only its fade in; CHARLIE,
  // the last, keeps its own ending with its fade out.
  expect(entries[1].playback).toEqual({ fadeIn: 1 });
  expect(entries[2].playback).toMatchObject({ end: 'clear', fadeOut: 0.5 });
  await page.getByTestId('verb-out').click();
  await expect(cue(page, 'ALPHA')).not.toContainText('ON AIR');

  // Layer 12: the next Take plays there; the clip default puts it back.
  await page.getByTestId('folder-layer').fill('12');
  await expect(page.getByTestId('folder-slot-summary')).toContainText('layer 12, set for this folder');
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(cue(page, 'ALPHA')).toContainText('ON AIR');
  await page.getByTestId('verb-out').click();
  await expect(cue(page, 'ALPHA')).not.toContainText('ON AIR');
  await page.getByTestId('folder-slot-default').click();
  await expect(page.getByTestId('folder-slot-summary')).toContainText('layer 10, the default for new media');
  expect(sent(fake)).toEqual(['sequence 2-10 ALPHA,BRAVO,CHARLIE', 'out 2-10', 'sequence 2-12 ALPHA,BRAVO,CHARLIE', 'out 2-12']);
});

test('Play through with Loop the folder from a clip in it: the rotation, and the selection stays', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state', 'playback', 'sequence', 'sequence-loop'], version: '0.6.0' });
  await production(page, CLIPS, { folders: [{ labels: ['ALPHA', 'BRAVO', 'CHARLIE'], mode: 'through', end: 'loop' }] });
  await selectCue(page, 'BRAVO');
  await expect(page.getByTestId('playout-cue-status')).toHaveAttribute('data-state', 'ok');
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(cue(page, 'BRAVO')).toContainText('ON AIR');
  expect(sent(fake)).toEqual(['sequence 2-10 BRAVO,CHARLIE,ALPHA loop']);
  await expect(cue(page, 'BRAVO').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  // The clock says it never ends by itself.
  await expect(page.getByTestId('clip-clock')).toHaveAttribute('data-phase', 'looping');
  await expect(page.getByTestId('clip-clock-then')).toContainText('loops until Out');
});

test('a one-clip Play-through folder sends a plain take on its slot, with the server loop when it loops, on any Bridge', async ({ page }) => {
  await seedSettings(page);
  // Bridge 0.5.0, which cannot loop a sequence: one clip that loops is a plain looping take, so
  // Loop the folder is offered all the same.
  const fake = await fakeBridge(page);
  await production(page, CLIPS, { folders: [{ labels: ['BRAVO'], mode: 'through', layer: 12 }] });
  await holdFolder(page, 'Folder 1');
  await expect(page.getByTestId('folder-end-loop')).toBeEnabled();
  await page.getByTestId('folder-end-loop').click();
  await parkFocusOffControls(page);
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  await page.keyboard.press(' ');
  await expect(cue(page, 'BRAVO')).toContainText('ON AIR');
  expect(sent(fake)).toEqual(['take 2-12 BRAVO loop']);
});

test("§18 case 12: a folder set to loop on a Bridge that cannot loop a sequence is not taken and says why; the last clip's own ending takes it", async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, CLIPS, { folders: [{ labels: ['ALPHA', 'BRAVO', 'CHARLIE'], mode: 'through', end: 'loop' }] });
  await holdFolder(page, 'Folder 1');
  await expect(page.getByTestId('folder-take-blocked')).toContainText('starts over after its last clip');
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await page.keyboard.press(' ');
  await expect(page.getByTestId('production-note')).toContainText('Take was not sent');
  // A member's Take says the same, and sends nothing either.
  await selectCue(page, 'BRAVO');
  await expect(page.getByTestId('playout-take-blocked')).toContainText('starts over after its last clip');
  expect(fake.actions).toEqual([]);

  await holdFolder(page, 'Folder 1');
  await expect(page.getByTestId('folder-end-loop')).toHaveAttribute('title', 'Update NoaCG Bridge to set this.');
  await page.getByTestId('folder-end-last').click();
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(cue(page, 'ALPHA')).toContainText('ON AIR');
  expect(sent(fake)).toEqual(['sequence 2-10 ALPHA,BRAVO,CHARLIE']);
});

test('a Play-through folder is not taken on a server that cannot play one file after another, nor over a clip too short to queue', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page, { capabilities: ['state', 'end', 'fade', 'trim', 'level'] });
  await production(page, [...CLIPS, { name: 'BLIP', mediaKind: 'movie', frames: 37, fps: 25 }], {
    folders: [
      { labels: ['ALPHA', 'BRAVO'], mode: 'through' },
      { labels: ['CHARLIE', 'BLIP'], mode: 'through' },
    ],
  });
  await holdFolder(page, 'Folder 1');
  await expect(page.getByTestId('folder-take-blocked')).toHaveText(
    'This folder plays its clips one after another, which CasparCG 2.5.0 cannot do. To take it, set How it plays to One by one.',
  );
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await holdFolder(page, 'Folder 2');
  await expect(page.getByTestId('folder-take-blocked')).toContainText('BLIP');
  expect(fake.actions).toEqual([]);
});

test('one file never plays on two slots: another cue of a file up in a folder is refused, and a folder moved while it runs leaves its old slot first', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, THROUGH_MEDIA, { folders: [{ labels: ['ALPHA', 'BRAVO', 'CHARLIE'] }] });
  // ALPHA taken on its own in a One by one folder plays on its item's slot, 2-5.
  await selectCue(page, 'ALPHA');
  await expect(page.getByTestId('playout-cue-status')).toHaveAttribute('data-state', 'ok');
  await page.getByTestId('verb-take').click();
  await expect(cue(page, 'ALPHA')).toContainText('ON AIR');
  // Made to play through with ALPHA up, the folder is up: SPACE on it takes ALPHA off, and SPACE again
  // plays the folder on its own slot.
  await holdFolder(page, 'Folder 1');
  await page.getByTestId('folder-mode-through').click();
  await expect(page.getByTestId('verb-take')).toContainText('TAKE OFF');
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(cue(page, 'ALPHA')).not.toContainText('ON AIR');
  await page.keyboard.press(' ');
  await expect(cue(page, 'ALPHA')).toContainText('ON AIR');
  expect(sent(fake)).toEqual(['take 2-5 ALPHA', 'out 2-5', 'sequence 2-10 ALPHA,BRAVO,CHARLIE']);

  // A second cue of the same file, outside the folder, would play it on 2-5 while the folder has it
  // up on 2-10: refused, naming where it is.
  await cue(page, 'ALPHA').getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await cue(page, 'ALPHA copy').getByTestId('cue-menu').click();
  await page.getByTestId('cue-out-of-folder').click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', '[Folder 1]', '  ALPHA', '  BRAVO', '  CHARLIE', 'ALPHA copy']);
  await selectCue(page, 'ALPHA copy');
  await expect(page.getByTestId('playout-take-blocked')).toHaveText('ALPHA is up on 2-10. Take it off there first.');
  await expect(page.getByTestId('verb-take')).toBeDisabled();

  // Moved to 2-12 while it runs, a re-take from a clip in it clears 2-10 first.
  await holdFolder(page, 'Folder 1');
  await page.getByTestId('folder-layer').fill('12');
  await selectCue(page, 'BRAVO');
  await page.getByTestId('verb-take').click();
  await expect(cue(page, 'BRAVO')).toContainText('ON AIR');
  expect(sent(fake).slice(3)).toEqual(['out 2-10', 'sequence 2-12 BRAVO,CHARLIE']);
});

test('a Bridge restart mid-loop says the folder stopped, by its name', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state', 'playback', 'sequence', 'sequence-loop'], version: '0.6.0' });
  await production(page, CLIPS, { folders: [{ labels: ['ALPHA', 'BRAVO', 'CHARLIE'], name: 'Block A', mode: 'through', end: 'loop' }] });
  await holdFolder(page, 'Block A');
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  await page.keyboard.press(' ');
  await expect(cue(page, 'ALPHA')).toContainText('ON AIR');
  fake.restart();
  // An operator may open diagnostics after several polls, not in the first half-second.
  const restartingAt = fake.stateCalls;
  await expect.poll(() => fake.stateCalls).toBeGreaterThan(restartingAt + 2);
  await page.getByTestId('production-status').click();
  await expect(page.getByTestId('server-sequence-stopped')).toHaveText('Block A stopped: NoaCG Bridge restarted', { timeout: 10_000 });
  await expect(page.getByTestId('server-sequence-stopped')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('studio-sequence-stopped.png') });
});

// ── All together, seeded ─────────────────────────────────────────────────────────────────────

const TOGETHER_MEDIA = [
  { name: 'VT', mediaKind: 'movie', frames: 1500, fps: 25 },
  { name: 'BED', mediaKind: 'audio', frames: 500, fps: 25 },
];
/** Hold BED's take on its way to the server until the returned function is called. */
function holdBed(fake: Awaited<ReturnType<typeof fakeBridge>>, verb: 'take' | 'out' = 'take'): () => void {
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  fake.gate = (a) => (a.verb === verb && a.slot.layer === 5 ? held : undefined);
  return () => release();
}

test('All together: server cues first, then the graphics; the clock follows the longest file; the header stays held', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, TOGETHER_MEDIA, {
    graphics: [{ name: 'Strap' }],
    folders: [{ labels: ['VT', 'BED', 'Strap'], name: 'Opening', mode: 'together' }],
  });
  await holdFolder(page, 'Opening');
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  const release = holdBed(fake);
  await page.keyboard.press(' ');
  await expect(cue(page, 'VT')).toContainText('ON AIR');
  // BED is held on its way: the graphic after it is not up yet, and the folder counts as up.
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toHaveCount(0);
  await expect(page.getByTestId('verb-take')).toContainText('TAKE OFF');
  release();
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
  await expect(cue(page, 'BED')).toContainText('ON AIR');
  await expect(folder(page, 'Opening').getByTestId('folder-air')).toHaveText('ON AIR');
  await expect(page.getByTestId('production-note')).toHaveText('✓ Take: Opening, 3 of 3 on air');
  expect(sent(fake)).toEqual(['take 2-10 VT', 'take 2-5 BED']);
  await expect(page.getByTestId('clip-clock')).toHaveAttribute('aria-label', /^VT on 2-10/);
  await expect(folder(page, 'Opening')).toHaveClass(/selected/);
});

test('a cue that goes only when pressed: the page opens past it, the arrows and the folder leave it out, and Out reaches it', async ({ page }) => {
  await production(page, [], {
    graphics: [{ name: 'Strap', layer: 5 }, { name: 'Goal', layer: 6 }, { name: 'Bug', layer: 7 }],
    folders: [{ labels: ['Strap', 'Goal', 'Bug'], name: 'Opening', mode: 'together' }],
    pressed: ['Hairline', 'Goal'],
  });
  const isHeld = (name: string) => expect(cue(page, name).getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  const up = (name: string) => expect(cue(page, name).getByTestId('cue-up-here'));
  await isHeld('Strap');
  await parkFocusOffControls(page);
  await page.keyboard.press('ArrowDown');
  await isHeld('Bug');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(folder(page, 'Opening')).toHaveClass(/selected/);
  await page.keyboard.press('ArrowUp');
  await expect(folder(page, 'Opening'), 'nothing of the order stands above it').toHaveClass(/selected/);

  // Its own press takes it, and its folder can still be taken as a whole.
  await selectCue(page, 'Goal');
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await up('Goal').toBeVisible();
  await holdFolder(page, 'Opening');
  await expect(page.getByTestId('verb-out')).toBeEnabled();
  await page.keyboard.press('Space');
  for (const name of ['Strap', 'Goal', 'Bug']) await up(name).toBeVisible();
  await page.keyboard.press('Space');
  for (const name of ['Strap', 'Goal', 'Bug']) await up(name).toHaveCount(0);
});

test('a cue that asks first: every way to take it is held for a second or answered in the line, and Out never waits', async ({ page }) => {
  const id = await production(page, [], {
    graphics: [{ name: 'Strap', layer: 5 }, { name: 'Goal', layer: 6 }, { name: 'Bug', layer: 7 }],
    folders: [{ labels: ['Goal', 'Bug'], name: 'Opening', mode: 'together' }],
    asks: ['Strap', 'Goal'],
  });
  await page.evaluate(async (showId) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const strap = m.loadShows().find((s) => s.id === showId)!.cues!.find((c) => c.label === 'Strap')!.id;
    const error = m.setCueShortcut(showId, strap, 'k').error ?? m.setDashboard(showId, true).error;
    if (error) throw new Error(error);
  }, id);
  const up = (name: string, count: number) => expect(cue(page, name).getByTestId('cue-up-here'), `${name} up`).toHaveCount(count);
  const line = page.getByTestId('first-ask');
  const HOLD = 1_250;
  const off = async (name: string) => {
    await selectCue(page, name);
    await page.getByTestId('verb-out').click();
    await up(name, 0);
    await page.waitForTimeout(600);
  };
  const press = async (at: Locator, ms: number) => {
    const box = (await at.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(ms);
    await page.mouse.up();
  };
  const strike = async (key: string, ms: number) => {
    await parkFocusOffControls(page);
    await page.keyboard.down(key);
    await page.waitForTimeout(ms);
    await page.keyboard.up(key);
  };
  /** A short press only asks, and No leaves it; a held one goes, and its release is no second press. */
  const both = async (way: string, run: (ms: number) => Promise<void>) => {
    await test.step(way, async () => {
      await run(150);
      await expect(line).toContainText('Hold for one second to take “Strap”');
      await up('Strap', 0);
      await page.getByTestId('first-no').click();
      await expect(line).toHaveCount(0);
      await run(HOLD);
      await up('Strap', 1);
      await expect(line).toHaveCount(0);
      await page.waitForTimeout(400);
      await up('Strap', 1);
      await off('Strap');
    });
  };

  await selectCue(page, 'Strap');
  const take = page.getByTestId('verb-take');
  await both('TAKE', (ms) => press(take, ms));
  await both('Space', (ms) => strike('Space', ms));
  await both('its own shortcut', (ms) => strike('k', ms));

  // The line's own Take, for a press that cannot be held.
  await press(take, 100);
  await page.getByTestId('first-yes').click();
  await up('Strap', 1);
  await expect(line).toHaveCount(0);

  // What changed since the question is not taken on its answer.
  await strike('r', 100);
  await expect(line).toBeVisible();
  await page.getByTestId('verb-out').click();
  await up('Strap', 0);
  await expect(line, 'an Out ends the question').toHaveCount(0);
  await page.waitForTimeout(600);

  // Re-take, by button and by key.
  await press(take, HOLD);
  await up('Strap', 1);
  for (const [way, run] of [['Re-take', (ms: number) => press(page.getByTestId('verb-retake'), ms)], ['R', (ms: number) => strike('r', ms)]] as const) {
    await test.step(way, async () => {
      await run(100);
      await expect(line).toBeVisible();
      await page.getByTestId('first-no').click();
      await run(HOLD);
      await page.waitForTimeout(200);
      await expect(line).toHaveCount(0);
      await up('Strap', 1);
    });
  }

  // Space on the cue that is up is its Out: at once.
  await strike('Space', 50);
  await up('Strap', 0);
  await page.waitForTimeout(600);

  // A finger that leaves, and All out, end the hold.
  const at = (await take.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(300);
  await page.mouse.move(at.x + at.width / 2, at.y - 200, { steps: 3 });
  await page.waitForTimeout(HOLD);
  await page.mouse.up();
  await up('Strap', 0);

  // The folder asks once and names the cue that asks; its answer takes the whole.
  await holdFolder(page, 'Opening');
  await page.keyboard.press('Space');
  await expect(line).toContainText('“Goal” asks first. Take “Opening”?');
  await up('Bug', 0);
  await page.keyboard.press('Space');
  await up('Bug', 0);
  await page.getByTestId('first-yes').click();
  for (const name of ['Goal', 'Bug']) await up(name, 1);
  await page.waitForTimeout(600);
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  for (const name of ['Goal', 'Bug']) await up(name, 0);

  // Its button on a dashboard page.
  await page.getByTestId('view-dashboard').click();
  await page.getByTestId('dashboard-fill').click();
  const button = page.getByTestId('dashboard-button').filter({ has: page.getByText('Strap', { exact: true }) });
  await expect(button).toHaveAccessibleName(/^Hold: Strap/);
  await press(button, 150);
  await expect(line).toBeVisible();
  await expect(button).toHaveAttribute('data-offer', 'take');
  await page.getByTestId('first-no').click();
  await page.waitForTimeout(600);
  await press(button, HOLD);
  await expect(button).toHaveAttribute('data-offer', 'out');
  await page.waitForTimeout(700);
  await expect(button, 'the release is no press').toHaveAttribute('data-offer', 'out');
  await expect(button).toHaveAccessibleName(/^Strap/);
  await press(button, 50);
  await expect(button).toHaveAttribute('data-offer', 'take');
});

test('a cue that asks first, on its pin, its card, the Live dock and Operate, and with typing not saved yet', async ({ page }) => {
  const id = await production(page, [], {
    graphics: [{ name: 'Strap', layer: 5 }, { name: 'Goal', layer: 6 }, { name: 'Bug', layer: 7 }],
    folders: [{ labels: ['Goal', 'Bug'], name: 'Opening', mode: 'together' }, { labels: ['Hairline'], name: 'Steps' }],
    asks: ['Strap', 'Goal', 'Hairline'],
  });
  const line = page.getByTestId('first-ask');
  const up = (name: string, count: number) => expect(cue(page, name).getByTestId('cue-up-here'), `${name} up`).toHaveCount(count);
  const press = async (at: Locator, ms: number) => {
    await at.hover();
    await page.mouse.down();
    await page.waitForTimeout(ms);
    await page.mouse.up();
  };
  const HOLD = 1_250;
  const both = async (way: string, at: Locator, on: () => Promise<void>, off: () => Promise<void>) => test.step(way, async () => {
    await press(at, 150);
    await expect(line).toContainText('Hold for one second');
    await page.getByTestId('first-no').click();
    await expect(line).toHaveCount(0);
    await press(at, HOLD);
    await on();
    await page.waitForTimeout(600);
    await on();
    await expect(line).toHaveCount(0);
    await off();
    await page.waitForTimeout(600);
  });

  await cue(page, 'Strap').getByTestId('cue-menu').click();
  await page.getByTestId('cue-pin').click();
  await folder(page, 'Opening').getByTestId('folder-menu').click();
  await page.getByRole('menuitem', { name: 'Pin folder' }).click();
  const strip = page.getByTestId('pin-strip');
  const chip = (name: string) => strip.getByTestId('pin-chip').filter({ hasText: name });
  // A pinned cue is a chip, or a card when its graphic has live controls.
  const pin = page.locator('[data-testid="pin-play"][data-takes], [data-testid="live-block-play"][data-takes]').first();
  await both('its pin', pin, () => up('Strap', 1), async () => { await page.locator('[data-testid="pin-out"]:enabled, [data-testid="live-block-out"]:enabled').first().click(); await up('Strap', 0); });

  await test.step('a pinned folder asks once', async () => {
    await press(chip('Opening').getByTestId('pin-play'), HOLD);
    await expect(line).toContainText('“Goal” asks first. Take “Opening”?');
    await up('Bug', 0);
    await page.getByTestId('first-yes').click();
    for (const name of ['Goal', 'Bug']) await up(name, 1);
    await page.waitForTimeout(600);
    await chip('Opening').getByTestId('pin-out').click();
    for (const name of ['Goal', 'Bug']) await up(name, 0);
  });

  await test.step('the next step of a folder', async () => {
    await holdFolder(page, 'Steps');
    await page.keyboard.press('Space');
    await expect(line).toContainText('“Hairline” asks first. Take “Steps”?');
    await up('Hairline', 0);
    await page.getByTestId('first-yes').click();
    await up('Hairline', 1);
  });

  await test.step('typing that is saved while the line stands is no change, and more typing is', async () => {
    await selectCue(page, 'Strap');
    const field = page.getByTestId('cue-field-f0');
    const take = page.getByTestId('verb-take');
    await field.fill('Anna');
    await press(take, 100);
    await expect(line).toBeVisible();
    await page.waitForTimeout(1_000);
    await page.getByTestId('first-yes').click();
    await up('Strap', 1);
    await page.waitForTimeout(600);
    await page.getByTestId('verb-out').click();
    await up('Strap', 0);
    await page.waitForTimeout(600);
    await press(take, 100);
    await expect(line).toBeVisible();
    await field.fill('Bertil');
    await field.blur();
    await expect(line, 'it is about another text now').toHaveCount(0);
    await up('Strap', 0);
  });

  await settleDurableWrites(page);
  for (const at of ['dock', 'operate']) {
    await page.evaluate(([where, showId]) => (window.location.hash = `#/${where}/${showId}`), [at, id]);
    const row = page.getByTestId('dock-cue').filter({ hasText: 'Strap' });
    await both(at, row.getByTestId('dock-take'), () => expect(row.getByTestId('dock-out')).toBeEnabled(), async () => { await row.getByTestId('dock-out').click(); await expect(row.getByTestId('dock-take')).toBeEnabled(); });
  }
});

test('shy cues leave this browser\'s rundown only: hidden until selected or up, passed by a range, and nothing else changes', async ({ page }) => {
  await production(page, [], {
    graphics: [{ name: 'Strap', layer: 5 }, { name: 'Goal', layer: 6 }, { name: 'Bug', layer: 7 }, { name: 'Clock', layer: 8 }],
    folders: [{ labels: ['Goal', 'Bug'], name: 'Opening', mode: 'together' }],
  });
  const has = (name: string, count: number) => expect(cue(page, name), name).toHaveCount(count);
  const shy = async (name: string) => {
    await cue(page, name).getByTestId('cue-menu').click();
    await cue(page, name).getByTestId('cue-shy').click();
  };
  const sign = page.getByTestId('rundown-shy');
  await expect(sign).toHaveCount(0);
  await selectCue(page, 'Hairline');
  for (const name of ['Strap', 'Goal', 'Bug']) await shy(name);
  for (const name of ['Strap', 'Goal', 'Bug']) await has(name, 0);
  await expect(sign).toHaveText('3 hidden · Show');
  await expect(folder(page, 'Opening').getByTestId('folder-hidden')).toHaveText('2 hidden');

  // The arrows stand on it as on any other, and it shows for as long as they do.
  await parkFocusOffControls(page);
  await page.keyboard.press('ArrowDown');
  await has('Strap', 1);
  await expect(cue(page, 'Strap').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  // Up, it stays when the cursor leaves it.
  await page.keyboard.press('Space');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
  await selectCue(page, 'Hairline');
  await expect(sign).toHaveText('2 hidden · Show');
  await has('Strap', 1);
  await selectCue(page, 'Strap');
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toHaveCount(0);
  await selectCue(page, 'Hairline');
  await has('Strap', 0);

  // A range between two rows leaves out what nobody saw. A folder is all of its cues.
  await cue(page, 'Clock').getByTestId('select-cue').click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('range-count')).toHaveText('4 selected');
  await expect(page.getByTestId('rundown-note')).toHaveText('1 hidden cue was left out.');
  await page.getByTestId('range-clear').click();

  // The folder's Take takes them, and they show.
  await holdFolder(page, 'Opening');
  await page.keyboard.press('Space');
  for (const name of ['Goal', 'Bug']) await expect(cue(page, name).getByTestId('cue-up-here')).toBeVisible();
  await page.keyboard.press('Space');
  // The first one is the folder's on PREVIEW for as long as the folder is held.
  await has('Bug', 0);
  await selectCue(page, 'Hairline');
  await has('Goal', 0);
  await page.screenshot({ path: test.info().outputPath('shy.png') });

  // The switch, a reload, and Find.
  await sign.click();
  await expect(sign).toHaveText('Hide 3');
  await has('Goal', 1);
  await sign.click();
  await page.reload();
  await expect(sign).toHaveText('3 hidden · Show');
  // A second press before the list has settled holds it still for as long as it lasts.
  await selectCue(page, 'Hairline');
  await parkFocusOffControls(page);
  await page.keyboard.press('ArrowDown');
  await has('Strap', 1);
  const at = (await cue(page, 'Hairline').getByTestId('select-cue').boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.down();
  await expect(cue(page, 'Hairline').getByTestId('select-cue')).toHaveAttribute('aria-current', 'true');
  await page.waitForTimeout(900);
  await has('Strap', 1);
  await page.mouse.up();
  await has('Strap', 0);
  // Dropped above a row, it is directly after the shown row above that one, not after the hidden one.
  await drag(page, cue(page, 'Clock'), folder(page, 'Opening'), 'top');
  await expect.poll(() => drawn(page)).toEqual(['Hairline', 'Clock', '[Opening]']);
  await sign.click();
  await expect.poll(() => drawn(page)).toEqual(['Hairline', 'Clock', 'Strap', '[Opening]', '  Goal', '  Bug']);
  await sign.click();
  await page.getByTestId('rundown-find').fill('Goal');
  await expect(page.getByTestId('rundown-find-match')).toHaveCount(1);
});

test('All together, refused before anything is sent: two cues on one slot, a Play-next member, two cues of one graphic', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, [...TOGETHER_MEDIA, { name: 'VT2', mediaKind: 'movie', frames: 250, fps: 25 }], {
    playback: { BED: { end: 'next' } },
    folders: [
      { labels: ['VT', 'VT2'], name: 'Two clips', mode: 'together' },
      { labels: ['BED'], name: 'Chained', mode: 'together' },
    ],
  });
  await holdFolder(page, 'Two clips');
  await expect(page.getByTestId('verb-take')).toHaveAttribute(
    'title',
    'VT and VT2 both play on 2-10, which holds one thing at a time. Move one of them to another layer to take this folder.',
  );
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await page.keyboard.press(' ');
  await expect(page.getByTestId('production-note')).toContainText('Take was not sent: VT and VT2 both play on 2-10');
  await holdFolder(page, 'Chained');
  await expect(page.getByTestId('verb-take')).toHaveAttribute('title', /^BED: /);

  // Two cues of one graphic in one folder: Hairline and its duplicate, right after it.
  await cue(page, 'Hairline').getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await selectCue(page, 'Hairline copy');
  await cue(page, 'Hairline').first().getByTestId('select-cue').click({ modifiers: ['Shift'] });
  await page.getByTestId('new-folder').click();
  await holdFolder(page, 'Folder 1');
  await page.getByTestId('folder-mode-together').click();
  await expect(page.getByTestId('verb-take')).toHaveAttribute('title', /are both cues of Hairline, which shows one cue at a time/);
  expect(fake.actions).toEqual([]);
});

test('All together with no Bridge set up: a folder with a server cue waits with the reason; a graphics-only folder takes', async ({ page }) => {
  await production(page, TOGETHER_MEDIA, {
    graphics: [{ name: 'Strap' }],
    folders: [
      { labels: ['VT', 'Hairline'], name: 'With clip', mode: 'together' },
      { labels: ['Strap'], name: 'Graphics', mode: 'together' },
    ],
  });
  await holdFolder(page, 'With clip');
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await expect(page.getByTestId('verb-take')).toHaveAttribute('title', 'VT plays on the playout server, and NoaCG Bridge is not connected.');
  await holdFolder(page, 'Graphics');
  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
  await expect(page.getByTestId('verb-out-all')).toBeEnabled();
  await page.keyboard.press('0');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toHaveCount(0);
});

test('Out on a folder takes its graphics off at once, and a graphic or clip taken again while another clip is slow to go stays (#4934, #5274)', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, TOGETHER_MEDIA, {
    graphics: [{ name: 'Strap' }],
    folders: [{ labels: ['BED', 'VT', 'Strap'], name: 'Opening', mode: 'together' }],
  });
  await holdFolder(page, 'Opening');
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  await page.keyboard.press(' ');
  const up = cue(page, 'Strap').getByTestId('cue-up-here');
  await expect(up).toBeVisible();
  const release = holdBed(fake, 'out');
  await page.keyboard.press('0');
  await expect(up).toHaveCount(0);
  await expect(cue(page, 'VT')).not.toContainText('ON AIR');
  await expect(cue(page, 'BED')).toContainText('ON AIR');
  await selectCue(page, 'Strap');
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(up).toBeVisible();
  await selectCue(page, 'VT');
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(cue(page, 'VT')).toContainText('ON AIR');
  release();
  await expect(cue(page, 'BED')).not.toContainText('ON AIR');
  await expect(page.getByTestId('production-note')).toHaveText('✓ Out: Opening');
  await expect(up).toBeVisible();
  await expect(cue(page, 'VT')).toContainText('ON AIR');
});

test("Out on a folder uses each clip's own fade out; All out cuts, as it always did", async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, TOGETHER_MEDIA, {
    graphics: [{ name: 'Strap' }],
    playback: { VT: { fadeOut: 'short' } },
    folders: [{ labels: ['VT', 'BED', 'Strap'], name: 'Opening', mode: 'together' }],
  });
  await holdFolder(page, 'Opening');
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
  await page.keyboard.press('0');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toHaveCount(0);
  await expect(page.getByTestId('verb-out-all')).toBeDisabled();
  const outs = () => fake.actions.filter((a) => a.verb === 'out').map((a) => `${a.slot.layer} ${a.fadeOut ?? 'cut'}`);
  expect(outs()).toEqual(['10 0.5', '5 cut']);

  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
  // Both up: a clip whose Take is still out would be cut with a clear instead (#4694).
  for (const clip of ['VT', 'BED']) await expect(cue(page, clip)).toContainText('ON AIR');
  await expect(page.getByTestId('verb-out-all')).toBeEnabled();
  await page.getByTestId('verb-out-all').click();
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toHaveCount(0);
  await expect(cue(page, 'VT')).not.toContainText('ON AIR');
  expect(outs()).toEqual(['10 0.5', '5 cut', '10 cut', '5 cut']);
  await expect(page.getByTestId('verb-out-all')).toBeDisabled();
});

test('One by one: a cue in it airs as it would anywhere; Out on the header takes off only its own cues', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, TOGETHER_MEDIA, {
    graphics: [{ name: 'Strap' }],
    folders: [{ labels: ['VT', 'BED'], name: 'Pair' }],
  });
  await selectCue(page, 'VT');
  await expect(page.getByTestId('playout-cue-status')).toHaveAttribute('data-state', 'ok');
  await page.getByTestId('verb-take').click();
  await expect(cue(page, 'VT')).toContainText('ON AIR');
  await selectCue(page, 'BED');
  await page.getByTestId('verb-take').click();
  await expect(cue(page, 'BED')).toContainText('ON AIR');
  await selectCue(page, 'Strap');
  await page.getByTestId('verb-take').click();
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
  expect(sent(fake)).toEqual(['take 2-10 VT', 'take 2-5 BED']);
  await holdFolder(page, 'Pair');
  await expect(folder(page, 'Pair').getByTestId('folder-air')).toHaveText('2 ON AIR');
  await page.keyboard.press('0');
  await expect(cue(page, 'VT')).not.toContainText('ON AIR');
  await expect(cue(page, 'BED')).not.toContainText('ON AIR');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
});

test('SPACE on a folder in preview-then-take mode previews it, then takes it; a held SPACE takes each cue once, a held 0 takes each off once', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, TOGETHER_MEDIA, {
    graphics: [{ name: 'Strap' }],
    folders: [{ labels: ['VT', 'BED', 'Strap'], name: 'Opening', mode: 'together' }],
  });
  await page.getByTestId('space-mode').check();
  await holdFolder(page, 'Opening');
  // Not on PREVIEW yet: the first press puts it there and sends nothing (issue #3381).
  await expect(page.getByTestId('verb-take')).toContainText('PREVIEW');
  await page.keyboard.press(' ');
  await expect(page.getByTestId('preview-what')).toHaveText(/ · first in Opening$/);
  expect(sent(fake)).toEqual([]);
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  const label = await page.getByTestId('preview-what').innerText();
  await expect(page.getByTestId('verb-take')).not.toContainText('PREVIEW');
  await page.keyboard.down(' ');
  await holdKeyRepeats(page, 8);
  await page.keyboard.up(' ');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
  await expect(page.getByTestId('preview-what')).toHaveText(label);
  expect(sent(fake)).toEqual(['take 2-10 VT', 'take 2-5 BED']);
  await page.keyboard.down('0');
  await holdKeyRepeats(page, 8, 'Digit0', '0');
  await page.keyboard.up('0');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toHaveCount(0);
  expect(sent(fake).slice(2)).toEqual(['out 2-10', 'out 2-5']);
});

test('Out while an All-together Take is still sending stops the rest: what lands after it goes back off, and nothing after that is sent', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, TOGETHER_MEDIA, {
    graphics: [{ name: 'Strap' }],
    folders: [{ labels: ['VT', 'BED', 'Strap'], name: 'Opening', mode: 'together' }],
  });
  await holdFolder(page, 'Opening');
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  const release = holdBed(fake);
  await page.keyboard.press(' ');
  await expect(cue(page, 'VT')).toContainText('ON AIR');
  await expect(page.getByTestId('verb-out')).toBeEnabled();
  await page.keyboard.press('0');
  await expect(cue(page, 'VT')).not.toContainText('ON AIR');
  release();
  await expect.poll(() => sent(fake)).toEqual(['take 2-10 VT', 'take 2-5 BED', 'out 2-10', 'out 2-5']);
  await page.waitForTimeout(500);
  await expect(cue(page, 'Strap').locator('.pd-tag.up, .pd-tag.air')).toHaveCount(0);
  await expect(cue(page, 'BED')).not.toContainText('ON AIR');
});

test('the line of a folder\'s Take goes once All out took it all off, and stays while part of it is up (#5010)', async ({ page }) => {
  await production(page, [], {
    graphics: [{ name: 'Strap', layer: 5 }, { name: 'Bug', layer: 6 }],
    folders: [{ labels: ['Strap', 'Bug'], name: 'Opening', mode: 'together' }],
  });
  const note = page.getByTestId('production-note');
  await holdFolder(page, 'Opening');
  await page.keyboard.press(' ');
  await expect(note).toHaveText('✓ Take: Opening, 2 of 2 on air');
  await expect(page.getByTestId('cue-up-here')).toHaveCount(2);
  await cue(page, 'Bug').getByTestId('select-cue').click();
  await page.getByTestId('verb-out').click();
  await expect(page.getByTestId('cue-up-here')).toHaveCount(1);
  await expect(note).toHaveText('✓ Take: Opening, 2 of 2 on air');
  await page.getByTestId('verb-out-all').click();
  await expect(page.getByTestId('cue-up-here')).toHaveCount(0);
  await expect(page.getByText('2 of 2 on air')).toHaveCount(0);

  // The same line said a second time ends the same way.
  await holdFolder(page, 'Opening');
  await page.waitForTimeout(800);
  await page.keyboard.press(' ');
  await expect(note).toHaveText('✓ Take: Opening, 2 of 2 on air');
  await page.getByTestId('verb-out-all').click();
  await expect(page.getByTestId('cue-up-here')).toHaveCount(0);
  await expect(page.getByText('2 of 2 on air')).toHaveCount(0);
});

test('All out while an All-together Take is still sending cuts what lands after it', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, TOGETHER_MEDIA, {
    graphics: [{ name: 'Strap' }],
    playback: { BED: { fadeOut: 'long' } },
    folders: [{ labels: ['VT', 'BED', 'Strap'], name: 'Opening', mode: 'together' }],
  });
  await holdFolder(page, 'Opening');
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  const release = holdBed(fake);
  await page.keyboard.press(' ');
  await expect(cue(page, 'VT')).toContainText('ON AIR');
  await page.getByTestId('verb-out-all').click();
  await expect(cue(page, 'VT')).not.toContainText('ON AIR');
  release();
  // The one up is cut, and the one still being taken had its own cut sent at the press.
  const offs = () => fake.actions.filter((a) => a.verb !== 'take').map((a) => `${a.slot.layer} ${a.fadeOut ?? 'cut'}`).sort();
  await expect.poll(offs).toEqual(['10 cut', '5 cut']);
  expect(fake.actions.find((a) => a.verb !== 'take' && a.slot.layer === 5)?.verb).toBe('clear');
  await page.waitForTimeout(500);
  expect(offs()).toEqual(['10 cut', '5 cut']);
  await expect(cue(page, 'BED')).not.toContainText('ON AIR');
  await expect(cue(page, 'Strap').locator('.pd-tag.up, .pd-tag.air')).toHaveCount(0);
});


// ── The seed's disk round trip ──────────────────────────────────────────────────────────────

test('a seeded rundown reads back whole after a reload: graphics, layers, playback and every kind of folder', async ({ page }) => {
  const showId = await production(page, [...CLIPS, { name: 'DELTA', mediaKind: 'movie', frames: 250, fps: 25 }], {
    graphics: [{ name: 'Strap', layer: 30 }],
    playback: { ALPHA: { end: 'loop', fadeIn: 'short' } },
    folders: [
      { labels: ['Hairline', 'Strap'], name: 'Pair', mode: 'together', collapsed: true },
      { labels: ['BRAVO', 'CHARLIE'], name: 'Run', mode: 'through', end: 'loop', layer: 12 },
      { labels: ['DELTA'], name: 'Single' },
    ],
  });
  /** The record as stored, and what the rundown draws of it. */
  const read = async () => ({
    record: await evaluateInPage(
      page,
      async (id) => JSON.stringify((await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)),
      showId,
    ),
    rows: await drawn(page),
    kinds: await list(page).getByTestId('folder-kind').evaluateAll((k) => k.map((e) => e.getAttribute('aria-label'))),
  });
  const before = await read();
  // The seed reached the record, so the comparison after the reload is not of an empty one.
  const show = JSON.parse(before.record) as {
    graphics: { name: string; layer?: number }[];
    cues: { label: string; playback?: Record<string, unknown> }[];
    folders: { name: string; mode: string; end?: string; slot?: unknown; collapsed?: boolean }[];
  };
  expect(show.graphics.find((g) => g.name === 'Strap')!.layer).toBe(30);
  expect(show.cues.find((c) => c.label === 'ALPHA')!.playback).toMatchObject({ end: 'loop', fadeIn: 'short' });
  expect(show.folders.map(({ name, mode, end, slot, collapsed }) => ({ name, mode, end, slot, collapsed }))).toEqual([
    { name: 'Pair', mode: 'together', end: undefined, slot: undefined, collapsed: true },
    { name: 'Run', mode: 'through', end: 'loop', slot: { layer: 12 }, collapsed: undefined },
    { name: 'Single', mode: 'manual', end: undefined, slot: undefined, collapsed: undefined },
  ]);
  expect(before.rows).toEqual(['[Pair]', 'ALPHA', '[Run]', '  BRAVO', '  CHARLIE', '[Single]', '  DELTA']);

  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect.poll(() => drawn(page)).toEqual(before.rows);
  // The WHOLE record, not the fields this test seeded: it is the one check of every seeded field's
  // trip through the disk for this spec (the tests above mount on a seed that never reloaded). If a
  // page mount ever writes the record, compare what it may change by name; do not drop the check.
  expect(await read()).toEqual(before);
});

// ── §18 case 22: every writer of the cue order keeps a folder whole ─────────────────────────────

test('§18 case 22: every writer of the rundown keeps each folder whole, and an append never lands in one', async ({ page }) => {
  await production(page, [...CLIPS, { name: 'DELTA', mediaKind: 'movie', frames: 250, fps: 25 }], {
    graphics: [{ name: 'Strap' }],
    folders: [{ labels: ['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA'], name: 'Block' }],
  });
  const steps = await evaluateInPage(page, async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const id = m.loadShows().find((s) => s.name === 'Evening News')!.id;
    const now = () => m.loadShows().find((s) => s.id === id)!;
    const cueOf = (label: string) => now().cues!.find((c) => c.label === label)!;
    /** The rundown as `Hairline [Block: ALPHA BRAVO]`, marked when the record is not whole: a folder
     *  in two runs, a cue naming no folder entry, or a folder entry no cue names. */
    const read = () => {
      const show = now();
      const names = new Map((show.folders ?? []).map((f) => [f.id, f.name] as const));
      const seen = new Set<string>();
      let text = '';
      let open: string | undefined;
      let whole = true;
      for (const c of show.cues ?? []) {
        if (c.folderId !== open) {
          if (open) text += ']';
          if (c.folderId) {
            if (seen.has(c.folderId) || !names.has(c.folderId)) whole = false;
            seen.add(c.folderId);
            text += ` [${names.get(c.folderId)}:`;
          }
          open = c.folderId;
        }
        text += ` ${c.label}`;
      }
      if (open) text += ']';
      for (const f of names.keys()) if (!seen.has(f)) whole = false;
      return `${text.trim()}${whole ? '' : '  (NOT WHOLE)'}`;
    };
    const out: Record<string, string> = { start: read() };
    // Choosing what a folder already has writes nothing.
    let writes = 0;
    window.addEventListener('spx-data-changed', () => (writes += 1));
    const fid = now().folders![0].id;
    m.setFolderPlayback(id, fid, { end: null, channel: null, layer: null });
    m.setFolderCollapsed(id, fid, false);
    m.renameFolder(id, fid, 'Block');
    m.setFolderMode(id, fid, 'manual');
    out.noop = `${writes} writes`;
    m.removeShowCue(id, cueOf('BRAVO').id);
    out.removeCue = read();
    // One step at the folder's edge steps out of it; one step onto it from outside steps over it.
    m.moveShowCue(id, cueOf('DELTA').id, 1);
    out.stepOut = read();
    m.moveShowCue(id, cueOf('Strap').id, 1);
    out.stepOver = read();
    m.moveShowCue(id, cueOf('DELTA').id, -1);
    m.moveShowCue(id, cueOf('DELTA').id, -1);
    m.moveShowCue(id, cueOf('Strap').id, -1);
    out.folderLast = read();
    // Appends with the folder last in the rundown: a cue, a server item and a graphic, all outside it.
    m.addShowCue(id, cueOf('Hairline').sourceId, { label: 'Hairline two', values: {} });
    m.addPlayoutItem(id, { adapter: 'casparcg', kind: 'media', name: 'ECHO', channel: 2, mediaKind: 'movie', frames: 250, fps: 25 });
    m.addGraphicToShow(id, { ...useTemplateStore.getState().template, name: 'Bug' });
    out.appends = read();
    // The server item under a cue in the folder goes, then the folder's last cue: the folder goes too.
    m.removePlayoutItem(id, cueOf('ALPHA').sourceId);
    out.removeItem = read();
    m.removeShowCue(id, cueOf('CHARLIE').id);
    out.removeLast = read();
    // A graphic whose only cue is a folder's only cue: removing the graphic removes the folder.
    m.addFolderFromSelection(id, [cueOf('Strap').id], 'Straps');
    m.removeShowGraphic(id, cueOf('Strap').sourceId);
    out.removeGraphic = read();
    // The whole rundown replaced, as a pack's ordered write does: no cue names a folder any more.
    m.addFolderFromSelection(id, [cueOf('Hairline two').id, cueOf('ECHO').id], 'Tail');
    const graphicCues = now().cues!.filter((c) => c.source !== 'playout').map((c) => ({ sourceId: c.sourceId, label: c.label, values: c.values }));
    m.setShowCues(id, graphicCues);
    out.replaced = read();
    return out;
  });
  expect(steps).toEqual({
    start: 'Hairline Strap [Block: ALPHA BRAVO CHARLIE DELTA]',
    noop: '0 writes',
    removeCue: 'Hairline Strap [Block: ALPHA CHARLIE DELTA]',
    stepOut: 'Hairline Strap [Block: ALPHA CHARLIE] DELTA',
    stepOver: 'Hairline [Block: ALPHA CHARLIE] Strap DELTA',
    folderLast: 'Hairline DELTA Strap [Block: ALPHA CHARLIE]',
    appends: 'Hairline DELTA Strap [Block: ALPHA CHARLIE] Hairline two ECHO Bug',
    removeItem: 'Hairline DELTA Strap [Block: CHARLIE] Hairline two ECHO Bug',
    removeLast: 'Hairline DELTA Strap Hairline two ECHO Bug',
    removeGraphic: 'Hairline DELTA Hairline two ECHO Bug',
    replaced: 'Hairline Hairline two Bug',
  });
});

// ── What folders never reach (docs/CLIP_PLAYBACK_PLAN.md §8, §18 case 25) ─────────────────────
// covers: src/control/hostedControl.ts, src/export/showExport.ts, src/packs/graphicsPack.ts

test('folders never reach the published payload or the export package; the pack names its graphics\' folder and no id', async ({ page }) => {
  await seedSettings(page);
  await fakeBridge(page);
  await production(page, CLIPS, {
    playback: { ALPHA: { end: 'loop', fadeIn: 'short' } },
    folders: [
      { labels: ['Hairline', 'ALPHA'], name: 'Zq7 opener', mode: 'together' },
      { labels: ['BRAVO', 'CHARLIE'], name: 'Zq7 block', mode: 'through', end: 'loop', layer: 12 },
    ],
  });
  const carried = await evaluateInPage(page, async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { buildOutputPayload } = await __noacgImport('/src/control/hostedControl.ts');
    const { buildShowZip, buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { buildPack } = await __noacgImport('/src/packs/graphicsPack.ts');
    const show = loadShows().find((s) => s.name === 'Evening News')!;
    const payload = JSON.parse(JSON.stringify(await buildOutputPayload(show)));
    const texts: string[] = [JSON.stringify(payload.cues), JSON.stringify(payload.playoutCues ?? [])];
    for (const zip of [await buildShowZip(show), await buildShowZipFor(show, 'casparcg')]) {
      for (const name of Object.keys(zip.files)) {
        if (!zip.files[name].dir && /\.(html|js|json|md)$/.test(name)) texts.push(await zip.file(name)!.async('string'));
      }
    }
    const pack = await buildPack(show);
    return {
      hasFolders: show.folders!.length === 2,
      leaks: texts.filter((t) => /folderId|"folders"|Zq7/.test(t)).length,
      cues: JSON.stringify(pack.cues),
      folders: pack.folders,
    };
  });
  expect(carried.hasFolders).toBe(true);
  expect(carried.leaks).toBe(0);
  // The pack (#3635) carries a folder by name over its graphic cues, never an id; a clip is no
  // pack cue, so the Play-through folder of clips has nothing to name.
  expect(carried.cues).not.toMatch(/folder|Zq7/);
  expect(carried.folders).toEqual([{ name: 'Zq7 opener', cues: ['Hairline'], mode: 'together' }]);
});

test('with a Play-through and an All-together folder up, the server readings redraw the clock and never the page', async ({ page }) => {
  // Plan §18, case 15, with folders: every state a header lights comes from the ownership part and
  // liveCue, never from the timing part. Every timer on the page is frozen and readings are driven one
  // at a time (a tab coming back into view reads the server at once), so only a reading can render.
  await page.clock.install();
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state', 'playback', 'sequence', 'sequence-loop'], version: '0.6.0' });
  await production(page, [...CLIPS, ...TOGETHER_MEDIA.map((m) => ({ ...m, name: `${m.name}_T` }))], {
    folders: [
      { labels: ['ALPHA', 'BRAVO', 'CHARLIE'], name: 'Loop', mode: 'through', end: 'loop', layer: 12 },
      { labels: ['VT_T', 'BED_T'], name: 'Pair', mode: 'together' },
    ],
  });
  await holdFolder(page, 'Loop');
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  await page.keyboard.press(' ');
  await holdFolder(page, 'Pair');
  await page.keyboard.press(' ');
  await expect(cue(page, 'BED_T')).toContainText('ON AIR');
  await expect(cue(page, 'ALPHA')).toContainText('ON AIR');
  const pageRenders = () => page.getByTestId('production-page').evaluate((el) => Number(el.getAttribute('data-renders')));
  const clockRenders = () => page.getByTestId('clip-clock').evaluate((el) => Number(el.getAttribute('data-renders')));
  const headers = () => list(page).locator('.pd-folder').allInnerTexts();

  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await expect.poll(async () => {
    const before = await pageRenders();
    await page.waitForTimeout(300);
    return (await pageRenders()) - before;
  }).toBe(0);
  const [p0, h0] = [await pageRenders(), await headers()];
  for (let i = 0; i < 6; i += 1) {
    const [calls, drawn] = [fake.stateCalls, await clockRenders()];
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect.poll(() => fake.stateCalls).toBeGreaterThan(calls);
    await expect.poll(clockRenders, { message: 'the clock redraws with a reading' }).toBeGreaterThan(drawn);
  }
  const moved = (await pageRenders()) - p0;
  expect(moved, `the page rendered ${moved} times over six readings`).toBe(0);
  expect(await headers()).toEqual(h0);
});

test('All out stops a folder Take that has put nothing up yet', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, TOGETHER_MEDIA, {
    graphics: [{ name: 'Strap' }],
    folders: [{ labels: ['VT', 'BED', 'Strap'], name: 'Opening', mode: 'together' }],
  });
  await holdFolder(page, 'Opening');
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  // The first take is slow to answer: nothing of the folder is on air yet.
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  fake.gate = (a) => (a.verb === 'take' && a.slot.layer === 10 ? held : undefined);
  await page.keyboard.press(' ');
  await expect.poll(() => fake.actions.length).toBe(1);
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  // The panic control is there for it, and it stops the rest.
  await expect(page.getByTestId('verb-out-all')).toBeEnabled();
  await page.getByTestId('verb-out-all').click();
  release();
  await expect.poll(() => sent(fake)).toEqual(['take 2-10 VT', 'clear 2-10']);
  await page.waitForTimeout(500);
  expect(sent(fake)).toEqual(['take 2-10 VT', 'clear 2-10']);
  await expect(cue(page, 'Strap').locator('.pd-tag.up, .pd-tag.air')).toHaveCount(0);
  await expect(cue(page, 'VT')).not.toContainText('ON AIR');
});

test('All out takes off a clip whose Take is still being answered, and a clip taken after it stays (#4694)', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page);
  await production(page, CLIPS, { folders: [{ labels: ['BRAVO', 'CHARLIE'], name: 'Run', mode: 'through' }] });
  const { gate } = fake;
  const allOut = page.getByTestId('verb-out-all');
  /** Take what is selected, the server slow to open it: All out is there for it, and cuts at once. */
  const takeAndAllOut = async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    const before = fake.actions.length;
    fake.gate = (a) => (a.verb === 'take' || a.verb === 'sequence' ? promise : undefined);
    await expect(allOut).toBeDisabled();
    await page.getByTestId('verb-take').click();
    await expect.poll(() => fake.actions.length).toBe(before + 1);
    await allOut.click();
    await expect.poll(() => sent(fake).slice(before + 1)).toEqual(['clear 2-10']);
    return () => { fake.gate = gate; resolve(); };
  };

  await cue(page, 'ALPHA').getByTestId('select-cue').click();
  let answer = await takeAndAllOut();
  answer();
  await expect(page.getByTestId('production-note')).toContainText('All out was pressed after it');
  await expect(allOut).toBeDisabled();
  await expect(cue(page, 'ALPHA')).not.toContainText('ON AIR');
  expect(fake.runs['2-10']).toBeUndefined();

  // The same clip taken again before the first answer is a new Take, and stays.
  answer = await takeAndAllOut();
  await page.getByTestId('verb-take').click();
  await expect.poll(() => sent(fake).slice(2)).toEqual(['take 2-10 ALPHA', 'clear 2-10', 'take 2-10 ALPHA']);
  answer();
  await expect(cue(page, 'ALPHA')).toContainText('ON AIR');
  await expect.poll(() => fake.runs['2-10']?.entries[0].file).toBe('ALPHA');
  await allOut.click();
  await expect(cue(page, 'ALPHA')).not.toContainText('ON AIR');

  // A Play-through folder gets the one cut, and none of its own once it is answered.
  await folder(page, 'Run').getByTestId('select-folder').click();
  const upTo = fake.actions.length;
  answer = await takeAndAllOut();
  answer();
  await expect(allOut).toBeDisabled();
  await page.waitForTimeout(500);
  expect(sent(fake).slice(upTo)).toEqual(['sequence 2-10 BRAVO,CHARLIE', 'clear 2-10']);
  await expect(folder(page, 'Run').getByTestId('folder-air')).toHaveCount(0);

  // The production is left before the answer: the cut has gone all the same.
  await cue(page, 'ALPHA').getByTestId('select-cue').click();
  answer = await takeAndAllOut();
  await page.evaluate(() => { location.hash = '#/home'; });
  await expect(allOut).toHaveCount(0);
  answer();
  await expect.poll(() => fake.runs['2-10']).toBeUndefined();
});

// ── OSC cues (docs/work-specs/osc-control-cues/spec.md AC-2, AC-3, AC-9) ─────────────────────────

test('an OSC cue is made from + Add, sends once per Take and Send test, and nothing else sends', async ({ page }) => {
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state', 'playback', 'sequence', 'osc'] });
  await production(page);

  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-add-osc').click();
  const editor = page.getByTestId('osc-cue-editor');
  await expect(editor).toBeVisible();
  await expect(editor.getByTestId('osc-bridge-status')).toHaveText('NoaCG Bridge ready');
  // The (i) explains every field in place, and links the full guide.
  await editor.getByTestId('osc-help').click();
  await expect(page.getByTestId('osc-help-panel')).toContainText('OSC port');
  await expect(page.getByTestId('osc-help-panel').getByRole('link', { name: 'Full guide' })).toHaveAttribute('href', '/docs#osc');
  await page.keyboard.press('Escape');
  await expect(editor.getByTestId('osc-take-blocked')).toContainText('no destination');

  await editor.getByTestId('osc-destination').selectOption('+new');
  // Tab types a box's suggestion in (components/tabSuggest.ts), where the suggestion is a value:
  // the name and the port take theirs, an example IP address offers none, and a filled box moves on.
  await editor.getByTestId('osc-dest-name').focus();
  await page.keyboard.press('Tab');
  await expect(editor.getByTestId('osc-dest-name')).toHaveValue('Lighting desk');
  await expect(editor.getByTestId('osc-dest-name')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(editor.getByTestId('osc-dest-host')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(editor.getByTestId('osc-dest-host'), 'no address is typed in for the operator').toHaveValue('');
  await editor.getByTestId('osc-dest-host').fill('192.168.1.40');
  await editor.getByTestId('osc-dest-port').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(editor.getByTestId('osc-dest-port'), 'Shift+Tab never types').toHaveValue('');
  await editor.getByTestId('osc-dest-port').focus();
  await page.keyboard.press('Tab');
  await expect(editor.getByTestId('osc-dest-port')).toHaveValue('8830');
  await editor.getByTestId('osc-dest-save').click();
  await editor.getByTestId('osc-address').fill('/zeros/cue/go');
  await editor.getByTestId('osc-address').press('Tab');
  for (const value of ['0', '5']) {
    await editor.getByTestId('osc-arg-add').click();
    await editor.getByTestId('osc-arg-value').last().fill(value);
    await editor.getByTestId('osc-arg-value').last().press('Tab');
  }
  await editor.getByTestId('cue-label').fill('Lights: winner');
  await editor.getByTestId('cue-label').press('Tab');
  const row = cue(page, 'Lights: winner');
  await expect(row).toContainText('Lighting desk  /zeros/cue/go "0" "5"');
  await expect(editor.getByTestId('osc-take-blocked')).toHaveCount(0);
  // An edit is one undo step, and undo puts the message back.
  await editor.getByTestId('osc-address').fill('/other');
  await editor.getByTestId('osc-address').press('Tab');
  await expect(row).toContainText('/other');
  await parkFocusOffControls(page);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(row).toContainText('/zeros/cue/go');
  await expect(editor.getByTestId('osc-address')).toHaveValue('/zeros/cue/go');
  expect(fake.osc, 'editing sends nothing').toHaveLength(0);

  await page.getByTestId('verb-take').click();
  await expect.poll(() => fake.osc.length).toBe(1);
  expect(fake.osc[0]).toMatchObject({ host: '192.168.1.40', port: 8830, address: '/zeros/cue/go', args: [{ type: 's', value: '0' }, { type: 's', value: '5' }] });
  await expect(row).not.toContainText('ON AIR');
  // Nothing goes on air, so the row answers the press: it flashes and reads SENT with the time.
  await expect(row.getByTestId('cue-osc-sent')).toHaveText(/^SENT \d\d:\d\d:\d\d$/);
  await expect(row.getByTestId('cue-osc-owed'), 'no On Out message, so nothing waits').toHaveCount(0);
  await expect(page.getByTestId('verb-out')).toBeDisabled();

  await editor.getByTestId('osc-send-test').click();
  await expect.poll(() => fake.osc.length).toBe(2);
  expect(new Set(fake.osc.map((o) => o.sendId)).size, 'each press is its own send').toBe(2);

  // On Out: a second message, typed here and tested on its own button.
  await expect(editor.getByTestId('osc-send-out-test'), 'no On Out test without an On Out address').toHaveCount(0);
  await editor.getByTestId('osc-out-address').fill('/zeros/cue/release');
  await editor.getByTestId('osc-out-address').press('Tab');
  await editor.getByTestId('osc-send-out-test').click();
  await expect.poll(() => fake.osc.length).toBe(3);
  expect(fake.osc[2]).toMatchObject({ host: '192.168.1.40', port: 8830, address: '/zeros/cue/release', args: [] });
  await expect(row.getByTestId('cue-osc-sent')).toHaveText(/^OUT SENT /);

  // One cue holds the lights' go and their return (owner request 2026-11-23): Take sends the Take
  // message and the row waits for Out; Out sends the On Out message, once.
  await page.getByTestId('verb-take').click();
  await expect.poll(() => fake.osc.length).toBe(4);
  await expect(row.getByTestId('cue-osc-owed')).toHaveText('OUT WAITING');
  await expect(row.getByTestId('cue-osc-sent'), 'one tag says both').toHaveCount(0);
  await page.getByTestId('verb-out').click();
  await expect.poll(() => fake.osc.length).toBe(5);
  expect(fake.osc[4]).toMatchObject({ address: '/zeros/cue/release' });
  await expect(row.getByTestId('cue-osc-owed')).toHaveCount(0);
  await expect(row.getByTestId('cue-osc-sent')).toHaveText(/^OUT SENT /);
  await expect(page.getByTestId('verb-out')).toBeDisabled();

  // Selecting, reloading and selecting again send nothing.
  await selectCue(page, 'Hairline');
  await settleDurableWrites(page);
  await page.reload();
  await expect(cue(page, 'Lights: winner')).toContainText('/zeros/cue/go');
  await selectCue(page, 'Lights: winner');
  await page.waitForTimeout(300);
  expect(fake.osc).toHaveLength(5);

  // One that asks first asks for its test too, and its On Out never waits.
  await page.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const show = m.loadShows().find((s) => s.cues?.some((c) => c.label === 'Lights: winner'))!;
    m.writeShowChange(show.id, (s) => ({ ...s, cues: s.cues!.map((c) => ({ ...c, askFirst: true as const })) }));
  });
  await expect(editor.getByTestId('osc-send-test')).toHaveAccessibleName(/^Hold/);
  await editor.getByTestId('osc-send-test').click();
  await expect(page.getByTestId('first-ask')).toContainText('Hold for one second to send “Lights: winner”');
  expect(fake.osc).toHaveLength(5);
  await page.getByTestId('first-yes').click();
  await expect.poll(() => fake.osc.length).toBe(6);
  await editor.getByTestId('osc-send-test').hover();
  await page.mouse.down();
  await expect.poll(() => fake.osc.length).toBe(7);
  await page.mouse.up();
  await editor.getByTestId('osc-send-out-test').click();
  await expect.poll(() => fake.osc.length).toBe(8);
});

test('a delivered device cue is locked until a person has tested each of its messages', async ({ page }) => {
  // docs/work-specs/agent-whole-show/spec.md AC-1 and AC-2: no Take sends it, its own Send test does.
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state', 'playback', 'sequence', 'osc'] });
  const showId = await production(page);
  await evaluateInPage(page, async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const show = structuredClone(m.loadShows().find((s) => s.id === id)!);
    const message = { v: 1, kind: 'osc', destinationId: 'desk', address: '/cue/go', args: [], out: { address: '/cue/release', args: [] } };
    show.oscDestinations = [{ id: 'desk', name: 'Lighting desk', host: '192.168.1.40', port: 8830 }];
    show.folders = [{ id: 'moment', name: 'Moment', mode: 'together' }];
    show.cues = [...show.cues!.map((c) => ({ ...c, folderId: 'moment' })), { id: 'lights', sourceId: '', source: 'control', label: 'Lights', values: {}, folderId: 'moment', control: { v: 1, kind: 'held', message } } as never];
    m.upsertShow(show);
    await commitDurableWrites();
  }, showId);
  await page.reload();
  const row = cue(page, 'Lights');
  await expect(row.getByTestId('cue-lock')).toHaveText('LOCKED');
  await expect(row).toContainText('Lighting desk  /cue/go');

  await holdFolder(page, 'Moment');
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await selectCue(page, 'Lights');
  const editor = page.getByTestId('osc-cue-editor');
  await expect(page.getByTestId('cue-locked')).toBeVisible();
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');

  // An edit is allowed and leaves it locked; one of two tests is not enough.
  await editor.getByTestId('osc-address').fill('/cue/go/2');
  await editor.getByTestId('osc-address').press('Tab');
  await expect(row).toContainText('/cue/go/2');
  expect(fake.osc, 'nothing but its Send test sends a locked cue').toHaveLength(0);
  // An edit that was not saved is not tested: the message from before it is not what was typed.
  await settleDurableWrites(page);
  await refuseNextProductionSave(page);
  await editor.getByTestId('osc-address').fill('/cue/go/lost');
  await editor.getByTestId('osc-send-test').click();
  await expect(row).toContainText('/cue/go/2');
  await expect(page.getByText('Send test was not sent: the change to this cue was not saved.')).toBeVisible();
  expect(fake.osc).toHaveLength(0);
  await editor.getByTestId('osc-send-test').click();
  await expect.poll(() => fake.osc.map((o) => o.address)).toEqual(['/cue/go/2']);
  await expect(row.getByTestId('cue-osc-sent')).toBeVisible();
  await expect(row.getByTestId('cue-lock')).toBeVisible();
  await editor.getByTestId('osc-send-out-test').click();
  await expect(row.getByTestId('cue-lock')).toHaveCount(0);
  await expect(page.getByTestId('cue-locked')).toHaveCount(0);

  await page.getByTestId('verb-take').click();
  await expect.poll(() => fake.osc.map((o) => o.address)).toEqual(['/cue/go/2', '/cue/release', '/cue/go/2']);
  // Undoing the test locks the cue again, but not while its On Out is owed.
  await expect(row.getByTestId('cue-osc-owed')).toBeVisible();
  await parkFocusOffControls(page);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(row.getByTestId('cue-lock')).toHaveCount(0);
  await page.getByTestId('verb-out').click();
  await expect.poll(() => fake.osc.length).toBe(4);
  await parkFocusOffControls(page);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(row.getByTestId('cue-lock')).toBeVisible();
  await expect(page.getByTestId('verb-take')).toBeDisabled();

  // Or the person reads every locked message in one list and allows them together, which sends nothing.
  await page.getByTestId('locked-review').click();
  await expect(page.getByTestId('locked-cue')).toContainText('Take: Lighting desk 192.168.1.40:8830');
  await expect(page.getByTestId('locked-cue')).toContainText('/cue/go/2');
  await expect(page.getByTestId('locked-cue')).toContainText('/cue/release');
  // A teammate changes the message while the list is open: nothing is allowed, and the change is unticked.
  await evaluateInPage(page, async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.setCueControl(id, 'lights', (c) => ({ ...c, address: '/cue/go/3' }) as typeof c, 'osc');
  }, showId);
  await page.getByTestId('locked-cues-allow').click();
  await expect(page.getByTestId('locked-cues-changed')).toBeVisible();
  await expect(page.getByTestId('locked-cue')).toContainText('/cue/go/3');
  await expect(page.getByTestId('locked-cues-allow')).toBeDisabled();
  await page.getByTestId('locked-cue').getByRole('checkbox').check();
  await page.getByTestId('locked-cues-allow').click();
  await expect(page.getByTestId('locked-cues')).toHaveCount(0);
  await expect(row.getByTestId('cue-lock')).toHaveCount(0);
  await expect(page.getByTestId('locked-line')).toHaveCount(0);
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  expect(fake.osc).toHaveLength(4);
});

test('an HTTP cue is made from + Add, sends the exact request on Take, and a device error is shown, not swallowed', async ({ page }) => {
  // Issue #3151: method, URL and body reach the Bridge exactly; the device's answer is on the row.
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state', 'playback', 'sequence', 'osc', 'http'] });
  await production(page);

  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-add-http').click();
  const editor = page.getByTestId('http-cue-editor');
  await expect(editor).toBeVisible();
  await expect(editor.getByTestId('http-bridge-status')).toHaveText('NoaCG Bridge ready');
  await expect(editor.getByTestId('http-take-blocked')).toContainText('Enter the URL');

  await editor.getByTestId('cue-label').fill('Scene: goal');
  await editor.getByTestId('cue-label').press('Tab');
  await editor.getByTestId('http-url').fill('http://192.168.1.50:8080/api/scene?id=goal');
  await editor.getByTestId('http-url').press('Tab');
  await editor.getByTestId('http-body').fill('{"go":true}');
  await editor.getByTestId('http-body').press('Tab');
  await expect(editor.getByTestId('http-take-blocked')).toHaveCount(0);
  const row = cue(page, 'Scene: goal');
  await expect(row).toContainText('POST 192.168.1.50:8080/api/scene?id=goal');
  expect(fake.http, 'editing sends nothing').toHaveLength(0);

  await page.getByTestId('verb-take').click();
  await expect.poll(() => fake.http.length).toBe(1);
  expect(fake.http[0]).toEqual({ sendId: expect.any(String), method: 'POST', url: 'http://192.168.1.50:8080/api/scene?id=goal', body: '{"go":true}' });
  await expect(row.getByTestId('cue-osc-sent')).toHaveText(/^SENT \d\d:\d\d:\d\d$/);
  await expect(row.getByTestId('cue-osc-sent')).toHaveAttribute('title', /192\.168\.1\.50:8080 answered 200/);

  // A GET sends no body; the device answers an error, and the operator reads it.
  fake.httpStatus = () => 404;
  await editor.getByTestId('http-method').selectOption('GET');
  await expect(editor.getByTestId('http-body')).toHaveCount(0);
  await editor.getByTestId('http-send-test').click();
  await expect.poll(() => fake.http.length).toBe(2);
  expect(fake.http[1]).toEqual({ sendId: expect.any(String), method: 'GET', url: 'http://192.168.1.50:8080/api/scene?id=goal' });
  expect(fake.http[1].sendId, 'each press is its own send').not.toBe(fake.http[0].sendId);
  await expect(row.getByTestId('cue-osc-failed')).toHaveText('FAILED');
  await expect(row.getByTestId('cue-osc-failed')).toHaveAttribute('title', /answered 404/);
  await expect(page.getByText('Scene: goal: 192.168.1.50:8080 answered 404.')).toBeVisible();

  // Selecting, reloading and selecting again send nothing.
  await settleDurableWrites(page);
  await page.reload();
  await expect(cue(page, 'Scene: goal')).toContainText('GET 192.168.1.50:8080/api/scene?id=goal');
  await selectCue(page, 'Scene: goal');
  await page.waitForTimeout(300);
  expect(fake.http).toHaveLength(2);
});

test('a MIDI cue is made from + Add, sends the exact message on Take, and a missing output is named', async ({ page }) => {
  // Issue #3151: the output and the message reach the Bridge exactly; what came of it is on the row.
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state', 'playback', 'sequence', 'osc', 'midi'], midiPorts: ['Desk', 'loopMIDI Port'] });
  await production(page);
  await page.waitForTimeout(300);
  expect(fake.midiPortsAsked, 'a rundown with no MIDI cue asks the Bridge nothing about MIDI').toBe(0);

  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-add-midi').click();
  const editor = page.getByTestId('midi-cue-editor');
  await expect(editor.getByTestId('midi-bridge-status')).toHaveText('NoaCG Bridge ready');
  await expect(editor.getByTestId('midi-take-blocked')).toContainText('has no MIDI output');

  await editor.getByTestId('cue-label').fill('Strobe');
  await editor.getByTestId('cue-label').press('Tab');
  await editor.getByTestId('midi-port').selectOption('loopMIDI Port');
  await editor.getByTestId('midi-data1').fill('200');
  await editor.getByTestId('midi-data1').press('Tab');
  await expect(editor.getByTestId('midi-take-blocked')).toContainText('The note is a whole number from 0 to 127');
  await editor.getByTestId('midi-data1').fill('64');
  await editor.getByTestId('midi-data1').press('Tab');
  await expect(editor.getByTestId('midi-take-blocked')).toHaveCount(0);
  const row = cue(page, 'Strobe');
  await expect(row).toContainText('loopMIDI Port  Note on 64  127  ch 1');
  expect(fake.midi, 'editing sends nothing').toHaveLength(0);

  await page.getByTestId('verb-take').click();
  await expect.poll(() => fake.midi.length).toBe(1);
  expect(fake.midi[0]).toEqual({ sendId: expect.any(String), port: 'loopMIDI Port', message: { type: 'note-on', channel: 1, data1: 64, data2: 127 } });
  await expect(row.getByTestId('cue-osc-sent')).toHaveText(/^SENT \d\d:\d\d:\d\d$/);
  await expect(row.getByTestId('cue-osc-sent')).toHaveAttribute('title', /Sent to loopMIDI Port\. MIDI gets no reply/);

  // Show Control for a lighting desk, then the output unplugged: refused, and said on the row.
  await editor.getByTestId('midi-type').selectOption('show');
  await editor.getByTestId('midi-cue').fill('12.5');
  await editor.getByTestId('midi-cue').press('Tab');
  await editor.getByTestId('midi-send-test').click();
  await expect.poll(() => fake.midi.length).toBe(2);
  expect(fake.midi[1].message).toEqual({ type: 'show', device: 127, format: 'lighting', command: 'go', cue: '12.5', list: '' });
  await expect(row).toContainText('loopMIDI Port  Go cue 12.5');
  fake.midiPorts = [];
  await editor.getByTestId('midi-refresh').click();
  await expect(editor.getByTestId('midi-bridge-status')).toHaveText('This computer has no MIDI outputs.');
  await expect(editor.getByTestId('midi-port')).toContainText('loopMIDI Port (not found)');
  await page.getByTestId('verb-take').click();
  await expect(row.getByTestId('cue-osc-refused')).toHaveAttribute('title', /no MIDI output named loopMIDI Port/);

  // Reloading and selecting send nothing.
  await settleDurableWrites(page);
  await page.reload();
  await selectCue(page, 'Strobe');
  await expect(editor.getByTestId('midi-cue')).toHaveValue('12.5');
  await page.waitForTimeout(300);
  expect(fake.midi).toHaveLength(3);
});

test('the Bridge line of an open HTTP, OSC or MIDI cue follows a Bridge that stops and comes back', async ({ page }) => {
  // Issue #4598: the line was asked once, when the cue was opened, and said ready long after the stop.
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state', 'playback', 'sequence', 'osc', 'http', 'midi'], midiPorts: ['Desk'] });
  await production(page);
  const looks = { timeout: 12_000 };
  for (const kind of ['http', 'osc', 'midi']) {
    await page.getByTestId('rundown-add').click();
    await page.getByTestId(`menu-add-${kind}`).click();
    const editor = page.getByTestId(`${kind}-cue-editor`);
    const line = editor.getByTestId(`${kind}-bridge-status`);
    await expect(line).toHaveText('NoaCG Bridge ready');
    if (kind === 'http') await editor.getByTestId('http-url').fill('http://192.168.1.50/go');
    if (kind === 'midi') await editor.getByTestId('midi-port').selectOption('Desk');
    const asked = fake.midiPortsAsked;

    // Typing not saved yet, and the box it is in, survive the line changing.
    const name = editor.getByTestId('cue-label');
    await name.fill(`Desk ${kind}`);
    fake.missing = true;
    await expect(line).toContainText('Could not reach', looks);
    await expect(name).toBeFocused();
    await expect(name).toHaveValue(`Desk ${kind}`);
    if (kind === 'http') {
      await page.getByTestId('verb-take').click();
      await expect(page.getByText(/^Desk http was not sent: Could not reach/)).toBeVisible();
    }
    if (kind === 'midi') await expect(editor.getByTestId('midi-port')).toHaveValue('Desk');
    if (kind === 'midi') await expect(editor.getByTestId('midi-port')).not.toContainText('not found');

    fake.missing = false;
    await expect(line).toHaveText('NoaCG Bridge ready', looks);
    if (kind === 'midi') {
      const back = fake.midiPortsAsked;
      expect(back, 'listed again once it is back').toBeGreaterThan(asked);
      await page.waitForTimeout(3500);
      expect(fake.midiPortsAsked, 'a look does not list the outputs').toBe(back);
    }
  }
  expect([fake.http.length, fake.osc.length, fake.midi.length], 'looking sends nothing').toEqual([0, 0, 0]);
});

test('a Companion cue is made by picking a button, presses it once on Take, and warns when it is renamed', async ({ page }) => {
  // docs/work-specs/companion-cues/spec.md AC-2 and AC-4: picking never presses, the row warns before
  // the show, and a warning does not take the Take away - the Bridge's look decides.
  await seedSettings(page);
  const fake = await fakeBridge(page, {
    features: ['state', 'playback', 'sequence', 'osc', 'companion'],
    companionPages: [{ page: 1, name: 'PAGE', buttons: [] }, { page: 2, name: 'Mixer', buttons: [{ row: 0, column: 0, text: 'Logo on' }, { row: 0, column: 3, text: 'Logo off' }] }],
  });
  await production(page);
  await page.waitForTimeout(300);

  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-add-companion').click();
  const editor = page.getByTestId('companion-cue-editor');
  await expect(editor.getByTestId('companion-page')).toHaveText('1 · PAGE');
  await expect(editor.getByTestId('companion-take-blocked')).toContainText('Pick one');
  expect(fake.companionLooks, 'a rundown with no button picked asks Companion about none').toBe(0);
  await editor.getByTestId('companion-next').click();
  await expect(editor.getByTestId('companion-page')).toHaveText('2 · Mixer');
  await expect(editor.getByTestId('companion-next')).toBeDisabled();
  await editor.getByTestId('companion-button-0-3').click();
  await expect(editor.getByTestId('companion-button-0-3')).toHaveAttribute('aria-pressed', 'true');
  await expect(editor.getByTestId('companion-take-blocked')).toHaveCount(0);
  // A cue nobody named takes the button's name.
  const row = cue(page, 'Logo off');
  await expect(row).toContainText('2/0/3');
  expect(fake.companion, 'picking presses nothing').toHaveLength(0);

  await page.getByTestId('verb-take').click();
  await expect.poll(() => fake.companion.length).toBe(1);
  expect(fake.companion[0]).toEqual({ sendId: expect.any(String), address: '127.0.0.1:8000', page: 2, row: 0, column: 3, pageName: 'Mixer', name: 'Logo off' });
  await expect(row.getByTestId('cue-osc-sent')).toHaveAttribute('title', /Companion pressed Logo off\. It does not say whether the device obeyed/);

  // Somebody changes the button in Companion: the row says so before the next Take, which presses nothing.
  fake.companionPages[1].buttons[1].text = 'Camera 1';
  await expect(row.getByTestId('cue-device-warning')).toHaveText('RENAMED');
  await page.getByTestId('verb-take').click();
  await expect(row.getByTestId('cue-osc-refused')).toHaveAttribute('title', /now “Camera 1”, not “Logo off”/);
  expect(fake.companion).toHaveLength(1);
  // With Companion gone too, the row wears two warnings and still shows its whole name (#4342).
  const shown = fake.companionPages;
  fake.companionPages = [];
  await expect(row.getByTestId('cue-device-warning')).toHaveText('NO COMPANION');
  await expect(row.getByTestId('cue-osc-refused')).toBeVisible();
  await expect.poll(() => row.getByTestId('select-cue').evaluate((label) => {
    const name = label.querySelector('strong')!;
    return name.scrollWidth <= name.clientWidth && name.getBoundingClientRect().right <= label.getBoundingClientRect().right + 1;
  }), 'the name is not cut').toBe(true);
  fake.companionPages = shown;
  await expect(row.getByTestId('cue-device-warning')).toHaveText('RENAMED');
  await editor.getByTestId('companion-use-now').click();
  await expect(row.getByTestId('cue-device-warning')).toHaveCount(0);

  // Reloading and selecting press nothing, and the cue keeps its button.
  await settleDurableWrites(page);
  await page.reload();
  await selectCue(page, 'Logo off');
  await expect(editor.getByTestId('companion-page')).toHaveText('2 · Mixer');
  await expect(editor.getByTestId('companion-button-0-3')).toHaveAttribute('aria-pressed', 'true');
  expect(fake.companion).toHaveLength(1);

  // An address moves every cue that has it, so a pause in the middle of typing saves nothing.
  const address = editor.getByTestId('companion-address');
  await address.fill('10.0.0.5');
  await page.waitForTimeout(900);
  await address.fill('10.0.0.50');
  await address.press('Enter');
  await expect.poll(() => fake.companionPagesFrom.at(-1)).toBe('10.0.0.50');
  expect(fake.companionPagesFrom).not.toContain('10.0.0.5');
});

test('an OBS scene change is made by choosing a scene and a transition, and changes the scene once on Take', async ({ page }) => {
  // docs/work-specs/obs-scene-cues/spec.md AC-4: choosing sends nothing, the row warns and blocks nothing.
  await seedSettings(page);
  const fake = await fakeBridge(page, {
    features: ['state', 'playback', 'sequence', 'osc', 'obs-scenes'],
    obsHas: { program: 'Camera 1', scenes: ['Camera 1', 'Camera 2'], transitions: [{ name: 'Goal', stinger: true }, { name: 'Cut' }] },
  });
  await production(page);
  await page.waitForTimeout(300);
  expect(fake.obsLooks, 'a rundown without such a cue asks OBS nothing').toBe(0);

  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-add-obs-scene').click();
  const editor = page.getByTestId('obs-scene-cue-editor');
  await expect(editor.getByTestId('obs-scene-status')).toHaveText('OBS ready');
  await expect(editor.getByTestId('obs-scene-take-blocked')).toContainText('Choose one');
  // The wrong scene first: the name follows the one the cue ends with.
  await editor.getByTestId('obs-scene-scene').selectOption('Camera 1');
  await expect(cue(page, 'Camera 1')).toBeVisible();
  await editor.getByTestId('obs-scene-scene').selectOption('Camera 2');
  await expect(editor.getByTestId('obs-scene-take-blocked')).toHaveCount(0);
  await editor.getByTestId('obs-scene-transition').selectOption({ label: 'Goal (stinger)' });
  // A cue nobody named takes the scene's name.
  const row = cue(page, 'Camera 2');
  await expect(row).toContainText('Goal');
  expect(fake.obsScene, 'choosing changes nothing').toHaveLength(0);

  await page.getByTestId('verb-take').click();
  await expect.poll(() => fake.obsScene.length).toBe(1);
  expect(fake.obsScene[0]).toEqual({ sendId: expect.any(String), scene: 'Camera 2', transition: 'Goal' });
  await expect(row.getByTestId('cue-osc-sent')).toHaveAttribute('title', /OBS changed to “Camera 2”/);

  // The scene is renamed in OBS: the row says so, and the Take is refused by OBS's own answer.
  const had = fake.obsHas!;
  fake.obsHas = { ...had, scenes: ['Camera 1', 'Wide'] };
  await expect(row.getByTestId('cue-device-warning')).toHaveText('NO SCENE');
  await page.getByTestId('verb-take').click();
  await expect(row.getByTestId('cue-osc-refused')).toHaveAttribute('title', /OBS has no scene "Camera 2"/);
  fake.obsHas = null;
  await expect(row.getByTestId('cue-device-warning')).toHaveText('NO OBS');
  fake.obsHas = had;
  await expect(row.getByTestId('cue-device-warning')).toHaveCount(0);

  // Reloading sends nothing, and the cue keeps what it had. The next such cue starts with its transition.
  await settleDurableWrites(page);
  await page.reload();
  await selectCue(page, 'Camera 2');
  await expect(editor.getByTestId('obs-scene-scene')).toHaveValue('Camera 2');
  await expect(editor.getByTestId('obs-scene-transition')).toHaveValue('Goal');
  await page.getByTestId('rundown-add').click();
  await page.getByTestId('menu-add-obs-scene').click();
  await expect(editor.getByTestId('obs-scene-scene')).toHaveValue('');
  await expect(editor.getByTestId('obs-scene-transition')).toHaveValue('Goal');
  expect(fake.obsScene).toHaveLength(1);
});

test('a winner graphic and a lighting cue go together on one folder Take, with no playout server', async ({ page }) => {
  // docs/work-specs/osc-control-cues/spec.md AC-1: browser output, one Take, one datagram.
  await seedSettings(page);
  const fake = await fakeBridge(page, { features: ['state', 'playback', 'sequence', 'osc'] });
  const showId = await production(page, [], { graphics: [{ name: 'Winner' }] });
  await evaluateInPage(page, async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    m.saveOscDestination(id, { id: 'desk', name: 'Lighting desk', host: '192.168.1.40', port: 8830 });
    const { cueId } = m.addOscCue(id, 'desk');
    m.setCueControl(id, cueId!, { v: 1, kind: 'osc', destinationId: 'desk', address: '/zeros/cue/go', args: [{ type: 's', value: '0' }, { type: 's', value: '5' }], out: { address: '/zeros/cue/release', args: [] } });
    m.updateShowCueChecked(id, cueId!, { label: 'Lights' });
    const winner = m.loadShows().find((s) => s.id === id)!.cues!.find((c) => c.label === 'Winner')!.id;
    const { folderId } = m.addFolderFromSelection(id, [winner, cueId!], 'Result');
    m.setFolderMode(id, folderId!, 'together');
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
  }, showId);
  await page.reload();
  await expect(folder(page, 'Result')).toBeVisible();
  await holdFolder(page, 'Result');
  // The lights land a second after the graphic: the OSC member's delay, set in the folder panel.
  const delays = page.getByTestId('folder-child-delay');
  await expect(delays, 'a graphic and an OSC cue each get a delay box').toHaveCount(2);
  await delays.nth(1).fill('1');
  await delays.nth(1).press('Enter');
  await expect.poll(async () => evaluateInPage(page, async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)!.cues!.find((c) => c.label === 'Lights')!.delayMs, showId)).toBe(1000);
  await parkFocusOffControls(page);
  await page.getByTestId('verb-take').click();
  await expect(cue(page, 'Winner').locator('.pd-tag.up, .pd-tag.air')).toHaveCount(1);
  expect(fake.osc, 'the lights wait their second').toHaveLength(0);

  await expect.poll(() => fake.osc.length, { timeout: 5000 }).toBe(1);
  expect(fake.osc[0]).toMatchObject({ host: '192.168.1.40', port: 8830, address: '/zeros/cue/go' });
  await expect(page.getByTestId('production-note')).toContainText('1 of 1 on air, 1 of 1 sent to devices');
  await expect(cue(page, 'Winner').locator('.pd-tag.up, .pd-tag.air')).toHaveCount(1);
  await expect(cue(page, 'Lights')).not.toContainText('ON AIR');
  await page.waitForTimeout(300);
  expect(fake.osc, 'one Take, one datagram').toHaveLength(1);
  expect(sent(fake), 'nothing went to a playout server').toEqual([]);
  // The folder owes the lights' On Out: its row says so, and the cue's own Out stays grey, since
  // the folder's Out is what sends it.
  await expect(cue(page, 'Lights').getByTestId('cue-osc-owed')).toHaveText('OUT WAITING');
  await selectCue(page, 'Lights');
  await expect(page.getByTestId('verb-out')).toBeDisabled();
  // The winner taken off on its own leaves nothing of the folder on air, yet the folder still owes
  // the lights' return, so its Out stays ready (issue #3628).
  await selectCue(page, 'Winner');
  await page.getByTestId('verb-out').click();
  await expect(cue(page, 'Winner').locator('.pd-tag.up, .pd-tag.air')).toHaveCount(0);
  expect(fake.osc, 'the winner alone sends no On Out').toHaveLength(1);
  await holdFolder(page, 'Result');
  await expect(page.getByTestId('verb-out')).toBeEnabled();

  // Out sends the lights' On Out message, once, and then has nothing left to send.
  await page.getByTestId('verb-out').click();
  await expect.poll(() => fake.osc.length).toBe(2);
  expect(fake.osc[1]).toMatchObject({ host: '192.168.1.40', port: 8830, address: '/zeros/cue/release' });
  await expect(page.getByTestId('verb-out')).toBeDisabled();
  await page.waitForTimeout(300);
  expect(fake.osc).toHaveLength(2);
});

// ── PREVIEW as it will air (issue #3381, control/previewScene.ts) ──────────────────────────────

/** What PREVIEW draws, back to front: each frame's graphic, by the paint order the page gave it. */
async function previewStack(page: Page): Promise<string[]> {
  const frames = page.getByTestId('production-preview').locator('iframe');
  const all = await frames.evaluateAll((els) =>
    els.map((el) => ({ graphic: el.getAttribute('data-graphic') ?? 'cue', z: Number(getComputedStyle(el).zIndex) })),
  );
  return all.sort((a, b) => a.z - b.z).map((f) => f.graphic);
}

test('a shared layer stays quiet until the selected cue would meet a graphic that is up on it (#4552)', async ({ page }, info) => {
  // A long name, so the line would push the buttons about if it could.
  const SCORE = 'Score of the Nordic semi-final';
  await page.setViewportSize({ width: 1366, height: 768 });
  await production(page, [], { graphics: [{ name: SCORE, layer: 10 }, { name: 'Strap', layer: 30 }, { name: 'Bug', layer: 10 }, { name: 'Crest', layer: 10 }] });
  const line = page.getByTestId('layer-meets');
  const mark = (label: string) => cue(page, label).getByTestId('cue-layer');
  const verbs = () => page.locator('.pd-verbs .pd-verb').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); }));
  const take = async (label: string) => {
    await selectCue(page, label);
    await page.getByTestId('verb-take').click();
    await expect(cue(page, label).getByTestId('cue-up-here')).toBeVisible();
  };

  // Nothing up: the marks are quiet, the selected one too.
  await selectCue(page, 'Bug');
  await expect(list(page).locator('.pd-cue-layer.shared')).toHaveCount(3);
  await expect(list(page).locator('.meets')).toHaveCount(0);
  await expect(line).toHaveText('');
  // A graphic up on another layer changes nothing.
  await take('Strap');
  await selectCue(page, 'Bug');
  const quiet = await mark('Bug').evaluate((el) => getComputedStyle(el).color);
  await expect(line).toHaveText('');

  // Up in PROGRAM on this page only: red dashes and no red fill.
  await take('Score');
  await expect(cue(page, 'Score')).toHaveCSS('border-top-style', 'dashed');
  await expect(cue(page, 'Score')).toHaveCSS('border-top-color', 'rgb(239, 68, 68)');
  await expect(line, 'a graphic that is up meets nothing by itself').toHaveText('');
  const before = await verbs();

  // The selected cue would meet it: its own number turns amber and one line names what its Take
  // takes off, and no button moves.
  await selectCue(page, 'Bug');
  await expect(line).toHaveText(`Replaces ${SCORE}`);
  await expect(line).toHaveAttribute('title', `The Take takes ${SCORE} off.`);
  await expect(list(page).locator('.meets')).toHaveCount(1);
  await expect(mark('Bug')).toHaveClass(/meets/);
  await expect(mark('Bug')).toHaveAccessibleName(/Replaces Score of the Nordic semi-final/);
  expect(await mark('Bug').evaluate((el) => getComputedStyle(el).color)).not.toBe(quiet);
  expect(await verbs()).toEqual(before);
  await page.screenshot({ path: info.outputPath('meets-1366.png') });

  // A Take on the layer replaces what is up there, and nothing on another layer (#4554).
  await take('Crest');
  await expect(cue(page, 'Score').getByTestId('cue-up-here')).toHaveCount(0);
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
  await selectCue(page, 'Bug');
  await expect(line).toHaveText('Replaces Crest');

  // Below 1366 the buttons and the small print share a row: there too nothing moves.
  await page.setViewportSize({ width: 1280, height: 720 });
  const narrow = await verbs();
  await selectCue(page, 'Hairline');
  await expect(line).toHaveText('');
  expect(await verbs()).toEqual(narrow);
  await selectCue(page, 'Bug');
  await page.screenshot({ path: info.outputPath('meets-1280.png') });
  await page.setViewportSize({ width: 1366, height: 768 });

  // Preview first: the same line before and after the cue is on PREVIEW.
  await page.getByTestId('space-mode').check();
  await selectCue(page, 'Strap');
  await selectCue(page, 'Bug');
  await expect(line).toHaveText('Replaces Crest');
  await page.getByTestId('space-mode').uncheck();

  // A phone has no small print: the number says it alone, and the buttons stand still.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(line).toBeHidden();
  await expect(mark('Bug')).toHaveClass(/meets/);
  await page.screenshot({ path: info.outputPath('meets-390.png') });
  const phone = await verbs();
  await selectCue(page, 'Crest');
  await page.getByTestId('verb-out').click();
  await expect(cue(page, 'Crest').getByTestId('cue-up-here')).toHaveCount(0);
  await selectCue(page, 'Bug');
  await expect(list(page).locator('.meets')).toHaveCount(0);
  expect(await verbs()).toEqual(phone);

  // The number is the door to the layer's setting, also when nothing is up.
  await page.setViewportSize({ width: 1366, height: 768 });
  await mark('Score').click();
  await expect(cue(page, 'Score')).toHaveClass(/selected/);
  await expect(page.getByTestId('layer-clash-fix')).toBeFocused();
  await expect(page.getByTestId('layer-clash')).toContainText('A Take of it takes Bug and Crest off air.');
  // Closed again, it stays closed: a shared layer forces nothing open.
  await page.getByTestId('cue-advanced-toggle').click();
  await expect(page.getByTestId('graphic-layer')).toHaveCount(0);
});

test('an OBS scene cue meets its scene, a cue outside meets all that is up, a held folder nothing, and a collapsed folder carries the amber of its selected cue (#4552)', async ({ page }) => {
  await production(page, [], {
    graphics: [{ name: 'Strap', layer: 10 }, { name: 'Score', layer: 10 }, { name: 'Bug', layer: 10 }],
    folders: [{ labels: ['Strap', 'Score'], name: 'Studio', scene: true }],
    obsScenes: true,
  });
  const line = page.getByTestId('layer-meets');
  for (const label of ['Bug', 'Score']) {
    await selectCue(page, label);
    await page.getByTestId('verb-take').click();
    await expect(cue(page, label).getByTestId('cue-up-here')).toBeVisible();
    // In its scene's own output Score does not meet Bug, which is outside it.
    if (label === 'Bug') { await selectCue(page, 'Score'); await expect(line).toHaveText(''); }
  }
  await holdFolder(page, 'Studio');
  await expect(line).toHaveText('');
  await expect(list(page).locator('.meets')).toHaveCount(0);
  await selectCue(page, 'Strap');
  // Bug, outside the scene, is still up beside Score: neither Take took the other off.
  await expect(cue(page, 'Bug').getByTestId('cue-up-here')).toBeVisible();
  await expect(line).toHaveText('Replaces Score');
  await cue(page, 'Strap').getByTestId('cue-layer').click();
  await expect(page.getByTestId('layer-clash')).toContainText('The Take takes Score off.');
  await folder(page, 'Studio').getByTestId('folder-toggle').click();
  await expect(cue(page, 'Strap')).toHaveCount(0);
  await expect(folder(page, 'Studio')).toHaveClass(/up-here/);
  await expect(folder(page, 'Studio').getByTestId('folder-clash')).toHaveClass(/meets/);
});

test('PREVIEW of a cue in an OBS scene draws the scene graphics that are up, by layer; a cue outside it draws every graphic up (#3381, #3626)', async ({ page }) => {
  await production(page, [], {
    graphics: [{ name: 'Strap', layer: 30 }, { name: 'Score', layer: 10 }, { name: 'Ticker', layer: 50 }, { name: 'Bug', layer: 40 }],
    folders: [{ labels: ['Strap', 'Score', 'Ticker'], name: 'Studio', scene: true }],
    obsScenes: true,
  });
  for (const label of ['Score', 'Ticker']) {
    await selectCue(page, label);
    await parkFocusOffControls(page);
    await page.keyboard.press(' ');
    await expect(cue(page, label).getByTestId('cue-up-here')).toBeVisible();
  }
  // The scene as the Take of Strap leaves it: Score under it, Ticker over it, painted by layer.
  await selectCue(page, 'Strap');
  await expect(page.getByTestId('preview-companion')).toHaveCount(2);
  expect(await previewStack(page)).toEqual(['Score', 'cue', 'Ticker']);
  // A graphic that is up is drawn where air holds it: a place set since and not sent is not on air,
  // and the Take of Strap does not send it.
  await evaluateInPage(page, async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const show = m.loadShows().find((s) => s.name === 'Evening News')!;
    m.setGraphicAdjust(show.id, show.graphics.find((g) => g.name === 'Score')!.id, { y: -200 });
    await new Promise((resolve) => setTimeout(resolve));
  });
  await expect(page.locator('[data-testid="preview-companion"][data-graphic="Score"]')).not.toHaveAttribute('data-appearance', /.+/);
  await selectCue(page, 'Score');
  await expect(page.getByTestId('production-preview').locator('iframe[title="Cue preview"]')).toHaveAttribute('data-appearance', /-200|"y"/);
  // A cue whose own graphic is up replaces itself: it is drawn once.
  await expect(page.getByTestId('preview-companion')).toHaveCount(1);
  expect(await previewStack(page)).toEqual(['cue', 'Ticker']);
  // Outside every scene a Take adds one graphic to the ordinary output, which draws every graphic up,
  // scene graphics included (#3626 D1; this replaces #3381's "PREVIEW shows it alone").
  await selectCue(page, 'Bug');
  await expect(page.getByTestId('preview-what')).toHaveText('Bug');
  await expect(page.locator('[data-testid="preview-companion"][data-live="true"]')).toHaveCount(2);
  expect(await previewStack(page)).toEqual(['Score', 'cue', 'Ticker']);
});

test('PREVIEW draws what is on air behind its cue, warns in one quiet line when they overlap, and the Take goes as always (#3626)', async ({ page }) => {
  // Every graphic here is the same lower third, so two of them always cover each other.
  await production(page, [], { graphics: [{ name: 'Score', layer: 10 }, { name: 'Strap', layer: 30 }, { name: 'Bug', layer: 10 }] });
  const companions = page.getByTestId('preview-companion');
  const overlap = page.getByTestId('preview-overlap');
  // Nothing up: PREVIEW as before, and no line.
  await selectCue(page, 'Strap');
  await expect(companions).toHaveCount(0);
  await expect(overlap).toHaveCount(0);
  await selectCue(page, 'Score');
  await page.getByTestId('verb-take').click();
  await expect(cue(page, 'Score').getByTestId('cue-up-here')).toBeVisible();

  // The on-air cue itself: drawn once, never behind itself, never warned about.
  await expect(companions).toHaveCount(0);
  await page.getByTestId('cue-field-f0').fill('Score again');
  await page.getByTestId('verb-update').click();
  await expect(companions).toHaveCount(0);
  await page.getByTestId('verb-retake').click();
  await expect(cue(page, 'Score').getByTestId('cue-up-here')).toBeVisible();
  await expect(companions).toHaveCount(0);
  await expect(overlap).toHaveCount(0);

  // Another cue: Score drawn behind it as aired, measured unadjusted in the background, and named.
  await selectCue(page, 'Strap');
  await expect(page.locator('[data-testid="preview-companion"][data-live="true"][data-graphic="Score"]')).toHaveCount(1);
  expect(await previewStack(page)).toEqual(['Score', 'cue']);
  await expect(overlap).toHaveText('Overlaps Score');
  // A graphic on Score's own layer: its Take takes Score off (#4554), so PREVIEW draws it alone.
  await selectCue(page, 'Bug');
  await expect(companions).toHaveCount(0);
  await expect(overlap).toHaveCount(0);
  await expect(page.getByTestId('layer-meets')).toHaveText('Replaces Score');

  // Information only: Take is as it always is, and both are up after it.
  await selectCue(page, 'Strap');
  await expect(overlap).toHaveText('Overlaps Score');
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  await page.getByTestId('verb-take').click();
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
  await expect(cue(page, 'Score').getByTestId('cue-up-here')).toBeVisible();
  // Bug replaces Score on their layer; Strap, on its own, stays. Its Out brings nothing back.
  await selectCue(page, 'Bug');
  await page.getByTestId('verb-take').click();
  await expect(cue(page, 'Bug').getByTestId('cue-up-here')).toBeVisible();
  await expect(cue(page, 'Score').getByTestId('cue-up-here')).toHaveCount(0);
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
  await page.getByTestId('verb-out').click();
  await expect(cue(page, 'Bug').getByTestId('cue-up-here')).toHaveCount(0);
  await expect(cue(page, 'Score').getByTestId('cue-up-here')).toHaveCount(0);
  await selectCue(page, 'Score');
  await page.getByTestId('verb-take').click();
  await expect(cue(page, 'Score').getByTestId('cue-up-here')).toBeVisible();

  // Preview-first mode: with nothing in PREVIEW nothing is drawn, before SPACE; the staged cue with
  // what is up behind it after; SPACE again takes it. PREVIEW is emptied with Score and Strap up by
  // deleting the cue it shows, which then reads as nothing staged.
  await selectCue(page, 'Bug');
  await page.getByTestId('space-mode').check();
  await expect(page.getByTestId('preview-what')).toHaveText('Bug');
  await expect(companions, 'Strap only: Bug would replace Score').toHaveCount(1);
  await evaluateInPage(page, async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const show = m.loadShows().find((s) => s.name === 'Evening News')!;
    m.removeShowCue(show.id, show.cues!.find((c) => c.label === 'Bug')!.id);
    await new Promise((resolve) => setTimeout(resolve));
  });
  await expect(cue(page, 'Bug')).toHaveCount(0);
  await expect(page.getByTestId('preview-what')).toHaveText('nothing in preview');
  await expect(companions).toHaveCount(0);
  await selectCue(page, 'Hairline');
  await expect(page.getByTestId('preview-what')).toHaveText('nothing in preview');
  await expect(page.getByTestId('production-preview')).toHaveCount(0);
  await expect(companions).toHaveCount(0);
  await expect(overlap).toHaveCount(0);
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(page.getByTestId('preview-what')).toHaveText('Hairline');
  expect(await previewStack(page)).toEqual(['Score', 'cue', 'Strap']);
  await expect(overlap).toHaveText('Overlaps Strap, Score');
  await page.keyboard.press(' ');
  await expect(cue(page, 'Hairline').getByTestId('cue-up-here')).toBeVisible();
});

test('an All-together folder previews all its graphics; in preview-then-take mode SPACE previews it, then takes it, and a cue still previews first (#3381)', async ({ page }) => {
  await production(page, [], {
    graphics: [{ name: 'Strap', layer: 30 }, { name: 'Score', layer: 10 }],
    folders: [{ labels: ['Strap', 'Score'], name: 'Block', mode: 'together' }],
  });
  await holdFolder(page, 'Block');
  await expect(page.getByTestId('preview-what')).toHaveText('Strap · first in Block');
  await expect(page.getByTestId('preview-companion')).toHaveCount(1);
  expect(await previewStack(page)).toEqual(['Score', 'cue']);

  await page.getByTestId('space-mode').check();
  // Ticking the box keeps the picture: the held folder is what PREVIEW shows.
  await expect(page.getByTestId('preview-what')).toHaveText('Strap · first in Block');
  // Another cue put on PREVIEW; holding the folder then leaves it there until SPACE.
  await selectCue(page, 'Hairline');
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await holdFolder(page, 'Block');
  await expect(page.getByTestId('preview-what')).toHaveText('Hairline');
  await expect(page.getByTestId('verb-take')).toContainText('PREVIEW');
  await page.keyboard.press(' ');
  await expect(page.getByTestId('preview-what')).toHaveText('Strap · first in Block');
  await expect(page.getByTestId('preview-companion')).toHaveCount(1);
  await expect(list(page).getByTestId('cue-up-here'), 'previewing airs nothing').toHaveCount(0);
  await expect(page.getByTestId('verb-take')).not.toContainText('PREVIEW');
  await page.keyboard.press(' ');
  await expect(cue(page, 'Strap').getByTestId('cue-up-here')).toBeVisible();
  await expect(cue(page, 'Score').getByTestId('cue-up-here')).toBeVisible();
  // SPACE takes it off, and it stays on PREVIEW.
  await page.keyboard.press(' ');
  await expect(list(page).getByTestId('cue-up-here')).toHaveCount(0);
  await expect(page.getByTestId('preview-what')).toHaveText('Strap · first in Block');

  // A cue: SPACE previews it, then takes it, as before.
  await selectCue(page, 'Hairline');
  await parkFocusOffControls(page);
  await page.keyboard.press(' ');
  await expect(page.getByTestId('preview-what')).toHaveText('Hairline');
  await expect(list(page).getByTestId('cue-up-here')).toHaveCount(0);
  await page.keyboard.press(' ');
  await expect(cue(page, 'Hairline').getByTestId('cue-up-here')).toBeVisible();
});

// ── THE PIN STRIP'S FOLDERS (docs/work-specs/show-control-surfaces/spec.md AC-2) ─────────────────

test('a pinned All together folder airs and clears with one press each while a cue elsewhere stays selected; a One by one folder offers Out only; a removed folder greys (AC-2)', async ({ page }) => {
  await production(page, [], {
    graphics: [
      { name: 'Strap B', layer: 21 },
      { name: 'Strap C', layer: 22 },
      { name: 'Ticker', layer: 23 },
      { name: 'Weather', layer: 24 },
    ],
    folders: [
      { labels: ['Hairline', 'Strap B', 'Strap C'], name: 'Results', mode: 'together' },
      { labels: ['Ticker'], name: 'Steps' },
    ],
  });
  const strip = page.getByTestId('pin-strip');
  const chip = (name: string) => strip.getByTestId('pin-chip').filter({ hasText: name });
  // Nothing pinned takes no room (D4).
  await expect(strip).toHaveCount(0);
  // One word pins a cue, whether or not its graphic has live controls (#4685).
  await cue(page, 'Weather').getByTestId('cue-menu').click();
  await expect(page.getByRole('menuitem', { name: 'Pin', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  for (const name of ['Results', 'Steps']) {
    await folder(page, name).getByTestId('folder-menu').click();
    await page.getByRole('menuitem', { name: 'Pin folder' }).click();
  }
  await expect(chip('Results')).toHaveAttribute('data-kind', 'folder');
  await expect(folder(page, 'Results').getByRole('img', { name: 'Pinned' })).toBeVisible();
  await expect(chip('Results').getByTestId('pin-play')).toBeVisible();
  await expect(chip('Results').getByTestId('pin-out')).toBeDisabled();
  // One by one takes nothing by itself, so its chip is Out only.
  await expect(chip('Steps').getByTestId('pin-play')).toHaveCount(0);
  await expect(chip('Steps').getByTestId('pin-out')).toBeVisible();

  await selectCue(page, 'Weather');
  await chip('Results').getByTestId('pin-play').click();
  for (const name of ['Hairline', 'Strap B', 'Strap C']) await expect(cue(page, name).getByTestId('cue-up-here')).toBeVisible();
  await expect(chip('Results')).toHaveAttribute('data-live', 'true');
  // Up, its Play is refused, so a second press never sends the whole folder again.
  await expect(chip('Results').getByTestId('pin-play')).toBeDisabled();
  await expect(cue(page, 'Weather')).toHaveClass(/\bselected\b/);
  await expect(cue(page, 'Weather').getByTestId('cue-up-here')).toHaveCount(0);

  await chip('Results').getByTestId('pin-out').click();
  for (const name of ['Hairline', 'Strap B', 'Strap C']) await expect(cue(page, name).getByTestId('cue-up-here')).toHaveCount(0);
  await expect(chip('Results')).not.toHaveAttribute('data-live', 'true');
  await expect(cue(page, 'Weather')).toHaveClass(/\bselected\b/);

  // The menu says it is pinned, and the pin survives a reload.
  await folder(page, 'Results').getByTestId('folder-menu').click();
  await expect(page.getByRole('menuitem', { name: 'Unpin folder' })).toBeVisible();
  await page.keyboard.press('Escape');
  await settleDurableWrites(page);
  await page.reload();
  await expect(chip('Results')).toBeVisible();

  // Removing the folder greys its chip with why; Play sends nothing, and the chip can still be unpinned.
  await folder(page, 'Results').getByTestId('folder-menu').click();
  await page.getByTestId('remove-folder').click();
  const gone = strip.locator('[data-testid="pin-chip"][data-kind="folder"]').filter({ hasText: 'This folder was removed' });
  await expect(gone).toBeVisible();
  await expect(gone.getByTestId('pin-play')).toBeDisabled();
  await gone.getByTestId('pin-unpin').click();
  await expect(strip.getByTestId('pin-chip')).toHaveCount(1);
});
