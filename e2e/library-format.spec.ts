// focus
// covers: {src/model/{durableStore,recordStore,heldRecords,library,shows,packets}.ts,src/backend/libraryForm.ts,src/components/home/useProductionOpen.ts,src/main.tsx}
//
// THE LIBRARY STORED ONE VALUE PER RECORD (src/model/recordStore.ts), beside a library stored as one
// text per list. A browser changes over where it was asked to (src/backend/libraryForm.ts): most of these specs
// ask for it themselves. In Firefox and WebKit: .github/workflows/library-form.yml.

import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { armStorageFailure, durableValue, fillStorage, freeStorage } from './_storage';
import { awaitDurableReady, settleDurableWrites } from './_durable';

const GRAPHICS = 'spx-gfx-graphics';
const SHOWS = 'spx-gfx-shows';

/** Tabs that do not hear each other: every announcement is lost, as if it were still on its way. */
async function deafen(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    (window as unknown as { BroadcastChannel: unknown }).BroadcastChannel = undefined;
  });
}

async function open(page: Page): Promise<void> {
  await page.goto('/app#/home');
  await awaitDurableReady(page);
}

/** Three graphics and two productions, each production with two designs and two cues. */
async function seed(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { createShowNamed, addGraphicToShow, addShowCue, loadShows } = await __noacgImport('/src/model/shows.ts');
    const { createDefaultTemplate } = await __noacgImport('/src/templates/defaultTemplate.ts');
    for (const name of ['Clock', 'Strap', 'Board']) createGraphic(createDefaultTemplate(), { name });
    for (const name of ['Friday', 'Saturday']) {
      const { id } = createShowNamed(name);
      const show = () => loadShows().find((s) => s.id === id)!;
      for (let n = 0; n < 2; n++) {
        const added = addGraphicToShow(id, { ...createDefaultTemplate(), name: `Design ${n}` });
        if (added.error) throw new Error(added.error);
      }
      while ((show().cues ?? []).length < 2) {
        const cue = addShowCue(id, show().graphics[0].id, { label: 'Cue' });
        if (cue.error) throw new Error(cue.error);
      }
    }
  });
  await settleDurableWrites(page);
}

const convert = (page: Page) => page.evaluate(async () => {
  const { moveLibrary } = await __noacgImport('/src/model/durableStore.ts');
  return moveLibrary('records');
});
const byRecord = (page: Page) => page.evaluate(async () => {
  const { libraryStoredByRecord } = await __noacgImport('/src/model/durableStore.ts');
  return libraryStoredByRecord();
});
/** Everything the app reads of the library. */
const library = (page: Page) => page.evaluate(async () => {
  const { loadAllGraphics } = await __noacgImport('/src/model/library.ts');
  const { loadAllShows } = await __noacgImport('/src/model/shows.ts');
  return JSON.stringify({ graphics: loadAllGraphics(), shows: loadAllShows() });
});
const label = (page: Page, show: string, cue: number, text: string, guarded = false) => page.evaluate(async (edit) => {
  const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
  const { loadShows, updateShowCue, updateShowCueChecked } = await __noacgImport('/src/model/shows.ts');
  const { cueTextKey } = await __noacgImport('/src/model/rundownHistory.ts');
  const own = loadShows().find((s) => s.name === edit.show)!, cue = own.cues![edit.cue];
  if (!edit.guarded) { updateShowCue(own.id, cue.id, { label: edit.text }); return null; }
  const r = updateShowCueChecked(own.id, cue.id, { label: edit.text, note: null, values: cue.values }, cueTextKey(own, cue.id));
  if (r.error) throw new Error(r.error);
  // Asked at once: a refusal nobody asks for is announced on the page a moment later instead.
  return commitDurableWrites();
}, { show, cue, text, guarded });
const rename = (page: Page, from: string, to: string) => page.evaluate(async ([was, name]) => {
  const { loadGraphics, updateGraphic } = await __noacgImport('/src/model/library.ts');
  const r = updateGraphic(loadGraphics().find((g) => g.name === was)!.id, { name });
  if (r.error) throw new Error(r.error);
}, [from, to]);
const labels = (page: Page, show: string) => page.evaluate(async (name) => {
  const { loadShows } = await __noacgImport('/src/model/shows.ts');
  return loadShows().find((s) => s.name === name)!.cues!.map((c) => c.label);
}, show);
const names = (page: Page) => page.evaluate(async () => {
  const { loadGraphics } = await __noacgImport('/src/model/library.ts');
  return loadGraphics().map((g) => g.name).sort();
});
async function fresh(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await open(page);
  return page;
}
/** Change the stored text of a list the way a build that knows only the text does. */
const olderBuildWrites = (page: Page, key: string, text: string) => page.evaluate(([k, value]) => new Promise<void>((resolve, reject) => {
  const request = indexedDB.open('noacg-studio', 1);
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const tx = request.result.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(value, k);
    tx.oncomplete = () => { request.result.close(); resolve(); };
    tx.onabort = () => reject(tx.error);
  };
}), [key, text]);

test('a converted library reads the same, stores only what an edit changed, and opens in a new tab', async ({ page, context }) => {
  await open(page);
  await seed(page);
  const before = await library(page), text = await durableValue(page, SHOWS);
  expect(await byRecord(page), 'nobody is converted unasked').toBe(false);
  expect(await convert(page)).toBe('done');
  expect(await byRecord(page)).toBe(true);
  expect(await library(page)).toBe(before);

  const puts = async (edit: () => Promise<unknown>) => {
    await page.evaluate(() => {
      const w = window as unknown as { __puts: string[]; __put?: IDBObjectStore['put'] };
      w.__puts = [];
      w.__put ??= IDBObjectStore.prototype.put;
      const real = w.__put;
      IDBObjectStore.prototype.put = function put(value: unknown, key?: IDBValidKey) { w.__puts.push(String(key)); return real.call(this, value, key); };
    });
    await edit();
    await settleDurableWrites(page);
    return page.evaluate(() => [...new Set((window as unknown as { __puts: string[] }).__puts)].sort());
  };
  const ids = JSON.parse(before) as { graphics: { id: string; name: string }[]; shows: { id: string; name: string }[] };
  const friday = ids.shows.find((s) => s.name === 'Friday')!.id, strap = ids.graphics.find((g) => g.name === 'Strap')!.id;
  expect(await puts(() => label(page, 'Friday', 1, 'Edited'))).toEqual([`${SHOWS}//index`, `${SHOWS}/${friday}`]);
  expect((await puts(() => label(page, 'Friday', 0, 'Typed', true))).filter((key) => key.startsWith('spx-gfx-'))).toEqual([`${SHOWS}//index`, `${SHOWS}/${friday}`]);
  expect(await puts(() => rename(page, 'Strap', 'Lower third'))).toEqual([`${GRAPHICS}//index`, `${GRAPHICS}/${strap}`]);

  const after = await library(page);
  const other = await fresh(context);
  expect(await byRecord(other)).toBe(true);
  expect(await library(other)).toBe(after);
  expect(await labels(other, 'Friday')).toEqual(['Typed', 'Edited']);
  expect(await durableValue(page, SHOWS), 'the text is left for an older build').toBe(text);
});

test('a refused write takes back what it carried, and an edit made on top of it lands', async ({ page, context }) => {
  await armStorageFailure(page);
  await open(page);
  await seed(page);
  await convert(page);
  const refused = await page.evaluate(async () => {
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { loadShows, updateShowCue } = await __noacgImport('/src/model/shows.ts');
    const w = window as unknown as { __noacgStorageFull: boolean };
    const [friday, saturday] = ['Friday', 'Saturday'].map((name) => loadShows().find((s) => s.name === name)!);
    w.__noacgStorageFull = true;
    updateShowCue(friday.id, friday.cues![0].id, { label: 'Refused' });
    w.__noacgStorageFull = false;
    // Handed to the store before the first one is known to have failed.
    updateShowCue(saturday.id, saturday.cues![0].id, { label: 'Lands' });
    return commitDurableWrites();
  });
  expect(refused).toMatch(/storage is full/i);
  for (const tab of [page, await fresh(context)]) {
    expect((await labels(tab, 'Friday'))[0]).not.toBe('Refused');
    expect((await labels(tab, 'Saturday'))[0]).toBe('Lands');
  }
  await label(page, 'Friday', 0, 'Tried again');
  await settleDurableWrites(page);
  expect((await labels(await fresh(context), 'Friday'))[0]).toBe('Tried again');
});

test('a guarded write that is refused takes its record back', async ({ page }) => {
  await armStorageFailure(page);
  await open(page);
  await seed(page);
  await convert(page);
  const before = await library(page);
  await fillStorage(page);
  expect(await label(page, 'Friday', 0, 'Refused', true)).toMatch(/storage is full/i);
  expect(await library(page)).toBe(before);
});

test('two tabs that never hear each other keep both edits', async ({ page, context }) => {
  await deafen(context);
  await open(page);
  await seed(page);
  await convert(page);
  const b = await fresh(context);
  // Different documents, by ordinary writes.
  await label(page, 'Friday', 0, 'From A');
  await label(b, 'Saturday', 0, 'From B');
  await rename(page, 'Clock', 'Clock A');
  await rename(b, 'Strap', 'Strap B');
  await Promise.all([settleDurableWrites(page), settleDurableWrites(b)]);
  // Different cues of one production, by guarded writes.
  await label(page, 'Saturday', 1, 'Guarded A', true);
  await settleDurableWrites(page);
  const c = await fresh(context);
  expect((await labels(c, 'Friday'))[0]).toBe('From A');
  expect(await labels(c, 'Saturday')).toEqual(['From B', 'Guarded A']);
  expect(await names(c)).toEqual(['Board', 'Clock A', 'Strap B']);
  // A record each tab added.
  for (const [tab, name] of [[page, 'New A'], [b, 'New B']] as const) {
    await tab.evaluate(async (n) => {
      const { createGraphic } = await __noacgImport('/src/model/library.ts');
      const { createDefaultTemplate } = await __noacgImport('/src/templates/defaultTemplate.ts');
      createGraphic(createDefaultTemplate(), { name: n });
    }, name);
    await settleDurableWrites(tab);
  }
  expect(await names(await fresh(context))).toEqual(['Board', 'Clock A', 'New A', 'New B', 'Strap B']);
});

test('two tabs of a library stored as text that never hear each other keep what both saved (#5012)', async ({ page, context }) => {
  await deafen(context);
  await open(page);
  await seed(page);
  const other = await fresh(context);
  const add = (to: Page, name: string) => to.evaluate(async (called) => {
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { createShowNamedChecked } = await __noacgImport('/src/model/shows.ts');
    const { createDefaultTemplate } = await __noacgImport('/src/templates/defaultTemplate.ts');
    const error = createGraphic(createDefaultTemplate(), { name: called }).error ?? createShowNamedChecked(called).error;
    if (error) throw new Error(error);
  }, name);
  await Promise.all([add(page, 'From A'), add(other, 'From B')]);
  await rename(other, 'Strap', 'Renamed by B');
  await label(page, 'Friday', 0, 'Labelled by A');
  for (const each of [page, other]) await settleDurableWrites(each);
  const later = await fresh(context);
  expect(await byRecord(later)).toBe(false);
  expect(await names(later)).toEqual(['Board', 'Clock', 'From A', 'From B', 'Renamed by B']);
  expect(await labels(later, 'Friday')).toEqual(['Labelled by A', expect.any(String)]);
  expect(JSON.parse(await library(later)).shows.map((s: { name: string }) => s.name).sort()).toEqual(['Friday', 'From A', 'From B', 'Saturday']);
});

test('a tab hears another tab’s edit, and reads only that record again', async ({ page, context }) => {
  await open(page);
  await seed(page);
  await convert(page);
  const b = await fresh(context);
  await label(page, 'Friday', 1, 'Heard');
  await settleDurableWrites(page);
  await expect.poll(() => labels(b, 'Friday').then((l) => l[1])).toBe('Heard');
});

for (const hears of [true, false]) {
  test(`a tab open during the conversion follows it, ${hears ? 'told at once' : 'or finds out when it writes'}`, async ({ page, context }) => {
    if (!hears) await deafen(context);
    await open(page);
    await seed(page);
    const b = await fresh(context), guarded = await fresh(context);
    expect(await convert(page)).toBe('done');
    await label(page, 'Friday', 0, 'After the switch');
    await settleDurableWrites(page);
    if (hears) await expect.poll(() => byRecord(b)).toBe(true);
    await label(b, 'Saturday', 0, 'From the older form');
    await label(b, 'Saturday', 1, 'And again');
    await settleDurableWrites(b);
    await label(guarded, 'Friday', 1, 'Guarded', true);
    await settleDurableWrites(guarded);
    for (const tab of [b, guarded]) expect(await byRecord(tab)).toBe(true);
    const c = await fresh(context), all = await library(c);
    expect(await labels(c, 'Friday')).toEqual(['After the switch', 'Guarded']);
    expect(await labels(c, 'Saturday')).toEqual(['From the older form', 'And again']);
    // The text the tab wrote before it knew is its own work, not an older build's to merge.
    await c.evaluate(async () => {
      const { settleLibrary } = await __noacgImport('/src/model/durableStore.ts');
      await settleLibrary((record) => ({ ...record, id: 'copy' }));
    });
    expect(await library(c)).toBe(all);
  });
}

test('what an older build wrote after the conversion is merged, record by record', async ({ page, context }) => {
  await open(page);
  await page.evaluate(async () => {
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { createDefaultTemplate } = await __noacgImport('/src/templates/defaultTemplate.ts');
    for (const name of ['Same', 'TheirEdit', 'TheirDelete', 'BothEdit', 'DeleteVsEdit', 'EditVsDelete', 'Missing', 'OurEdit', 'OurDelete']) createGraphic(createDefaultTemplate(), { name });
  });
  await settleDurableWrites(page);
  await convert(page);
  // This build's own edits, on the records.
  await page.evaluate(async () => {
    const { loadGraphics, updateGraphic, deleteGraphic } = await __noacgImport('/src/model/library.ts');
    const id = (name: string) => loadGraphics().find((g) => g.name === name)!.id;
    updateGraphic(id('BothEdit'), { name: 'BothEdit ours' });
    updateGraphic(id('DeleteVsEdit'), { name: 'DeleteVsEdit ours' });
    updateGraphic(id('OurEdit'), { name: 'OurEdit ours' });
    deleteGraphic(id('EditVsDelete'));
    deleteGraphic(id('OurDelete'));
  });
  await settleDurableWrites(page);
  // The older build's, on the text it still has.
  type Doc = { name: string; deleted?: boolean; updatedAt: string };
  const list = JSON.parse((await durableValue(page, GRAPHICS))!) as Doc[];
  const at = new Date().toISOString();
  const written = list.filter((g) => g.name !== 'Missing').map((g) => {
    if (['TheirEdit', 'BothEdit', 'EditVsDelete'].includes(g.name)) return { ...g, name: `${g.name} theirs`, updatedAt: at };
    return ['TheirDelete', 'DeleteVsEdit'].includes(g.name) ? { ...g, deleted: true, updatedAt: at } : g;
  });
  await olderBuildWrites(page, GRAPHICS, JSON.stringify(written));
  const wanted = ['BothEdit ours', 'BothEdit theirs (conflicted copy)', 'DeleteVsEdit ours', 'EditVsDelete theirs', 'Missing', 'OurEdit ours', 'Same', 'TheirEdit theirs'];
  const c = await fresh(context);
  await expect.poll(() => names(c)).toEqual(wanted);
  // Told once: the next start, and a write of the same text, change nothing.
  const d = await fresh(context);
  await olderBuildWrites(d, GRAPHICS, JSON.stringify(written));
  await d.evaluate(() => {
    const channel = new BroadcastChannel('noacg-durable-writes');
    channel.postMessage({ key: 'spx-gfx-graphics' });
  });
  expect(await names(d)).toEqual(wanted);
  // A second edit by the older build, on a record this build has not touched since.
  await olderBuildWrites(d, GRAPHICS, JSON.stringify(written.map((g) => (g.name === 'Same' ? { ...g, name: 'Same theirs' } : g))));
  await d.evaluate(() => new BroadcastChannel('noacg-durable-writes').postMessage({ key: 'spx-gfx-graphics' }));
  await expect.poll(() => names(c)).toContain('Same theirs');
});

test('a conversion that is refused leaves the library as it was, and completes later', async ({ page, context }) => {
  await armStorageFailure(page);
  await open(page);
  await seed(page);
  const before = await library(page);
  // Refused after a few records were copied.
  await page.evaluate(() => {
    const w = window as unknown as { __noacgStorageFull: boolean };
    const put = IDBObjectStore.prototype.put;
    let left = 4;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (left-- <= 0) { IDBObjectStore.prototype.put = put; w.__noacgStorageFull = true; }
      return put.call(this, value, key);
    };
  });
  expect(await convert(page)).toBe('no-room');
  await freeStorage(page);
  expect(await library(await fresh(context))).toBe(before);
  await label(page, 'Friday', 0, 'Meanwhile');
  await settleDurableWrites(page);
  expect(await convert(page)).toBe('done');
  const c = await fresh(context);
  expect(await byRecord(c)).toBe(true);
  expect((await labels(c, 'Friday'))[0]).toBe('Meanwhile');
});

test('an edit made while the library is being converted is in it', async ({ page, context }) => {
  await open(page);
  await seed(page);
  await page.evaluate(async () => {
    const { moveLibrary } = await __noacgImport('/src/model/durableStore.ts');
    const { loadShows, updateShowCue } = await __noacgImport('/src/model/shows.ts');
    let done = false, n = 0;
    const converting = moveLibrary('records').then(() => { done = true; });
    const show = loadShows().find((s) => s.name === 'Friday')!;
    while (!done) { updateShowCue(show.id, show.cues![0].id, { label: `Edit ${++n}` }); await new Promise((r) => setTimeout(r, 1)); }
    await converting;
    updateShowCue(show.id, show.cues![1].id, { label: `Last ${n}` });
  });
  await settleDurableWrites(page);
  const shown = await library(page);
  expect((await labels(page, 'Friday'))[1]).toMatch(/^Last [1-9]/);
  expect(await library(await fresh(context))).toBe(shown);
});

test('the library goes back to one text per list with every later edit, and a tab still on records follows', async ({ page, context }) => {
  await deafen(context);
  await open(page);
  await seed(page);
  await convert(page);
  const b = await fresh(context);
  await label(page, 'Friday', 0, 'On records');
  await settleDurableWrites(page);
  expect(await page.evaluate(async () => (await __noacgImport('/src/model/durableStore.ts')).moveLibrary('text'))).toBe('done');
  expect(await byRecord(page)).toBe(false);
  expect(await durableValue(page, SHOWS)).toContain('On records');
  await label(b, 'Saturday', 0, 'Did not know');
  await settleDurableWrites(b);
  const c = await fresh(context);
  expect(await byRecord(c)).toBe(false);
  expect((await labels(c, 'Friday'))[0]).toBe('On records');
  expect((await labels(c, 'Saturday'))[0]).toBe('Did not know');
  expect(await convert(c), 'and forward again').toBe('done');
  expect((await labels(await fresh(context), 'Saturday'))[0]).toBe('Did not know');
});

test('a tab still on records that saves as it closes, after the library went back, costs no record', async ({ page, context }) => {
  await deafen(context);
  await open(page);
  await seed(page);
  await convert(page);
  const b = await fresh(context), before = JSON.parse(await library(page)) as { graphics: unknown; shows: { name: string; graphics: unknown }[] };
  const back = () => page.evaluate(async () => (await __noacgImport('/src/model/durableStore.ts')).moveLibrary('text'));
  expect(await back()).toBe('done');
  await label(page, 'Saturday', 0, 'In the text');
  await settleDurableWrites(page);
  await b.evaluate(async () => {
    const { loadShows, updateShowCue } = await __noacgImport('/src/model/shows.ts');
    const own = loadShows().find((s) => s.name === 'Friday')!;
    window.addEventListener('pagehide', () => { updateShowCue(own.id, own.cues![0].id, { label: 'As it closed' }); });
  });
  await b.goto('about:blank');
  const after = async (tab: Page) => {
    await expect.poll(async () => [(await labels(tab, 'Friday'))[0], (await labels(tab, 'Saturday'))[0]]).toEqual(['As it closed', 'In the text']);
    const all = JSON.parse(await library(tab)) as typeof before;
    expect(all.graphics).toEqual(before.graphics);
    expect(all.shows.map((s) => [s.name, s.graphics])).toEqual(before.shows.map((s) => [s.name, s.graphics]));
  };
  await after(await fresh(context));
  // The open tab follows, and writes everything back at the next visit.
  await label(page, 'Friday', 1, 'Later', true);
  await settleDurableWrites(page);
  await after(page);
  await expect.poll(back, 'nothing is left to move').toBe(null);
  const c = await fresh(context);
  expect(await byRecord(c)).toBe(false);
  await after(c);
  expect((await labels(c, 'Friday'))[1]).toBe('Later');
});

test('an account that takes the signed-out workspace over takes its records', async ({ page }) => {
  await open(page);
  await seed(page);
  await convert(page);
  const before = await library(page);
  const adopted = await page.evaluate(async () => {
    const { adoptSignedOutLibrary, flushDurableStore } = await __noacgImport('/src/model/durableStore.ts');
    const { loadShows, updateShowCue } = await __noacgImport('/src/model/shows.ts');
    const moving = adoptSignedOutLibrary('someone');
    const show = loadShows().find((s) => s.name === 'Friday')!;
    updateShowCue(show.id, show.cues![0].id, { label: 'While moving' });
    const moved = await moving;
    await flushDurableStore();
    const keys = await new Promise<string[]>((resolve) => {
      const request = indexedDB.open('noacg-studio', 1);
      request.onsuccess = () => { const all = request.result.transaction('kv').objectStore('kv').getAllKeys(); all.onsuccess = () => resolve(all.result.map(String)); };
    });
    return { moved, keys };
  });
  expect(adopted.moved).toBe(true);
  expect(adopted.keys.filter((key) => /^spx-gfx-(shows|graphics)(\/|$)/.test(key))).toEqual([]);
  await page.evaluate(() => localStorage.setItem('spx-gfx-account', 'someone'));
  await page.reload();
  await awaitDurableReady(page);
  expect(await byRecord(page)).toBe(true);
  expect((await labels(page, 'Friday'))[0]).toBe('While moving');
  expect(JSON.parse(await library(page)).graphics).toEqual(JSON.parse(before).graphics);
});

test('a production whose design is missing is reported and kept, and the rest opens', async ({ page, context }) => {
  await open(page);
  await seed(page);
  await convert(page);
  const friday = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.name === 'Friday')!;
    await new Promise<void>((resolve) => {
      const request = indexedDB.open('noacg-studio', 1);
      request.onsuccess = () => {
        const tx = request.result.transaction('kv', 'readwrite');
        tx.objectStore('kv').delete(`spx-gfx-shows/${show.id}/${show.graphics[0].id}`);
        tx.oncomplete = () => { request.result.close(); resolve(); };
      };
    });
    return show.id;
  });
  const kept = await durableValue(page, `${SHOWS}/${friday}`);
  const c = await fresh(context);
  await expect(c.getByTestId('storage-health-notice')).toContainText('One saved item is not shown');
  await label(c, 'Saturday', 0, 'Still editable');
  await settleDurableWrites(c);
  expect((await labels(await fresh(context), 'Saturday'))[0]).toBe('Still editable');
  expect(await durableValue(c, `${SHOWS}/${friday}`)).toBe(kept);
});

test('an undo reads what another tab stored: refused over its edit, kept beside its other work', async ({ page, context }) => {
  await deafen(context);
  await open(page);
  await seed(page);
  await convert(page);
  const b = await fresh(context);
  const undo = (text: string) => page.evaluate(async (wanted) => {
    const { loadShows, restorePersonalRundown } = await __noacgImport('/src/model/shows.ts');
    const { rundownSlice } = await __noacgImport('/src/model/rundownHistory.ts');
    const show = loadShows().find((s) => s.name === 'Friday')!;
    const expected = rundownSlice(show), replacement = structuredClone(expected);
    replacement.cues[0].label = wanted;
    return restorePersonalRundown(show.id, expected, replacement, () => true);
  }, text);
  // Another production, and a graphic, which this tab has not heard of.
  await label(b, 'Saturday', 0, 'Other production');
  await settleDurableWrites(b);
  expect((await undo('Undone')).status).toBe('saved');
  expect((await labels(page, 'Saturday'))[0], 'this tab has caught up').toBe('Other production');
  const c = await fresh(context);
  expect((await labels(c, 'Friday'))[0]).toBe('Undone');
  expect((await labels(c, 'Saturday'))[0]).toBe('Other production');
  // The same rundown.
  await label(c, 'Friday', 1, 'Other tab');
  await settleDurableWrites(c);
  const refused = await undo('Never');
  expect(refused.status).toBe('refused');
  expect(refused.error).toContain('changed elsewhere');
  expect(await labels(await fresh(context), 'Friday')).toEqual(['Undone', 'Other tab']);
});

test('a newer edit cancels an undo still reading, and each write has its own receipt', async ({ page, context }) => {
  await open(page);
  await seed(page);
  await convert(page);
  const result = await page.evaluate(async () => {
    const d = await __noacgImport('/src/model/durableStore.ts');
    const { loadShows, restorePersonalRundown, updateShowCue } = await __noacgImport('/src/model/shows.ts');
    const { rundownSlice } = await __noacgImport('/src/model/rundownHistory.ts');
    const show = loadShows().find((s) => s.name === 'Friday')!, cue = show.cues![0].id;
    const expected = rundownSlice(show), replacement = structuredClone(expected);
    replacement.cues[0].label = 'Inverse';
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      if (key === 'spx-gfx-shows//index') {
        IDBObjectStore.prototype.get = get;
        request.addEventListener('success', () => updateShowCue(show.id, cue, { label: 'New pending edit' }), { once: true });
      }
      return request;
    };
    const undone = await restorePersonalRundown(show.id, expected, replacement, () => true);
    await d.commitDurableWrites();
    const label = loadShows().find((s) => s.id === show.id)!.cues![0].label;
    // One edit refused, and the next, of the same cue, stored.
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = () => { throw new DOMException('Injected', 'QuotaExceededError'); };
    updateShowCue(show.id, cue, { label: 'Failed' });
    const failed = d.lastDurableWrite('spx-gfx-shows')!;
    IDBObjectStore.prototype.put = put;
    updateShowCue(show.id, cue, { label: 'Newer' });
    const newer = d.lastDurableWrite('spx-gfx-shows')!;
    return { undone: undone.status, label, failed: await d.commitDurableReceipt(failed), newer: await d.commitDurableReceipt(newer) };
  });
  expect(result).toMatchObject({ undone: 'refused', label: 'New pending edit', newer: null });
  expect(result.failed).toMatch(/storage is full/i);
  expect((await labels(await fresh(context), 'Friday'))[0]).toBe('Newer');
});

test('a cue draft owed by a closed page is recovered onto what is stored', async ({ page, context }) => {
  await deafen(context);
  await open(page);
  await seed(page);
  await convert(page);
  const b = await fresh(context);
  await label(b, 'Friday', 1, 'Other tab');
  await settleDurableWrites(b);
  const stream = '11111111-1111-4111-8111-111111111111';
  const recovered = await page.evaluate(async (id) => {
    const { loadShows, recoverPersonalCueDraft } = await __noacgImport('/src/model/shows.ts');
    const { readCueDraftCommit } = await __noacgImport('/src/model/durableStore.ts');
    const show = loadShows().find((s) => s.name === 'Friday')!, cue = show.cues![0];
    const edit = { cueId: cue.id, bases: [{ label: cue.label, note: cue.note ?? null, values: cue.values }], fields: { label: 'Owed', note: null, values: cue.values }, commit: { stream: id, revision: 1 } };
    const first = await recoverPersonalCueDraft(show.id, edit, () => true);
    return { settled: first.settled, error: first.error, receipt: await readCueDraftCommit(show.id, id) };
  }, stream);
  expect(recovered.error).toBeUndefined();
  expect(recovered.settled).toBe(true);
  expect(recovered.receipt).toMatchObject({ revision: 1, text: { label: 'Owed' } });
  expect(await labels(await fresh(context), 'Friday')).toEqual(['Owed', 'Other tab']);
});

test('the library takes the form it was asked for on Home, there and back, and waits for an open production', async ({ page, context }) => {
  await open(page);
  await seed(page);
  const before = await library(page);
  const friday = await page.evaluate(async () => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.name === 'Friday')!.id);
  const locks = (tab: Page) => tab.evaluate(async () => (await navigator.locks.query()).held!.filter((l) => l.name === 'noacg-library-format').length);
  const other = await context.newPage();
  await other.goto(`/app#/production/${friday}`);
  await expect(other.getByTestId('production-page')).toBeVisible();
  await expect.poll(() => locks(other)).toBe(1);

  await page.evaluate(() => localStorage.setItem('noacg-library-format', 'records'));
  // What a person at Home sees of it: nothing. So the page is asked itself, as it is when Home is shown.
  const follow = (tab: Page) => tab.evaluate(async () => {
    const { ASK_EVERY_MS, followLibraryForm } = await __noacgImport('/src/backend/libraryForm.ts');
    const w = window as unknown as { __later?: number };
    w.__later = (w.__later ?? Date.now()) + 2 * ASK_EVERY_MS;
    await followLibraryForm(() => location.hash.startsWith('#/home'), w.__later);
  });
  await follow(page);
  expect(await byRecord(page)).toBe(false);

  // Left for Home in the same tab, the production lets go.
  await other.evaluate(() => { location.hash = '#/home'; });
  await expect(other.getByTestId('production-page')).toHaveCount(0);
  await expect.poll(() => locks(other)).toBe(0);
  await follow(page);
  await expect.poll(() => byRecord(page)).toBe(true);
  expect(await library(page)).toBe(before);
  await expect.poll(() => byRecord(other)).toBe(true);
  await label(other, 'Friday', 0, 'By record');
  await settleDurableWrites(other);

  // The page does it by itself as it opens.
  await page.evaluate(() => localStorage.setItem('noacg-library-format', 'text'));
  await other.close();
  await page.reload();
  await awaitDurableReady(page);
  await expect.poll(() => byRecord(page)).toBe(false);
  expect(await labels(page, 'Friday')).toEqual(['By record', 'Design 1']);
  expect(await library(await fresh(context))).toBe(await library(page));
});
