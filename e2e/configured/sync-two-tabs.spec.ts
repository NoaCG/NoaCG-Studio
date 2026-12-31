// covers: src/backend/sync.ts, src/backend/syncController.ts, src/model/recordStore.ts, src/app/libraryForm.ts, supabase/migrations/0210_library_form.sql
import { test, expect, type Page } from '@playwright/test';
import { haveCreds, haveServiceKey, settleSync, signIn } from './_helpers';
import { admin, isLocalStack } from './_five';

// TWO TABS SYNCING AT ONCE KEEP BOTH EDITS (#3374), whichever form the library is stored in
// (docs/work-specs/per-document-library-storage, AC-13). The rules are pinned step by step in
// scripts/sync-two-tabs.test.mjs; this is the whole of it, with two real tabs, one real database
// and what each tab tells the other arriving late. Each round, both tabs edit another cue of one
// production and run their pass at the same time, so the cloud refuses one tab's push most rounds.

const ROUNDS = 12;
type Format = 'text' | 'records';

const store = (page: Page, format: Format) => page.evaluate(async (wanted) => {
  const { moveLibrary } = await __noacgImport('/src/model/durableStore.ts');
  return moveLibrary(wanted);
}, format);

/** Edit one cue, wait until it is stored, and run this tab's pass. */
const editAndSync = (page: Page, id: string, cue: number, label: string) => page.evaluate(async (edit) => {
  const { loadShows, updateShowCueChecked } = await __noacgImport('/src/model/shows.ts');
  const { cueTextKey } = await __noacgImport('/src/model/rundownHistory.ts');
  const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
  const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
  const show = loadShows().find((s) => s.id === edit.id)!, own = show.cues![edit.cue];
  const { error } = updateShowCueChecked(edit.id, own.id, { label: edit.label, note: null, values: own.values }, cueTextKey(show, own.id));
  const refused = error ?? await commitDurableWrites();
  if (refused) throw new Error(refused);
  await syncNow();
}, { id, cue, label });

const shown = (page: Page, name: string) => page.evaluate(async (wanted) => {
  const { loadShows } = await __noacgImport('/src/model/shows.ts');
  return loadShows().filter((s) => s.name.startsWith(wanted)).map((s) => ({ name: s.name, labels: s.cues!.map((c) => c.label) }));
}, name);

for (const [title, formats] of [
  ['as text', ['text']],
  ['one value per record', ['records']],
  ['with one tab on each form', ['records', 'text']],
] as [string, Format[]][]) {
  test(`two tabs that edit and sync one production at once keep both edits, ${title}`, async ({ browser }) => {
    test.skip(!haveCreds, 'needs E2E_EMAIL / E2E_PASSWORD');
    test.setTimeout(240_000);
    const context = await browser.newContext();
    // A write is announced to the other tab a while after it landed.
    await context.addInitScript(() => {
      const Real = window.BroadcastChannel;
      window.BroadcastChannel = class extends Real {
        postMessage(message: unknown) {
          if (this.name !== 'noacg-durable-writes') super.postMessage(message);
          else setTimeout(() => { try { super.postMessage(message); } catch { /* the page went */ } }, 700);
        }
      };
    });
    const a = await context.newPage();
    await signIn(a);
    await settleSync(a);
    const name = `Two tabs ${Date.now()}`;
    const id = await a.evaluate(async (wanted) => {
      const { addGraphicToShow, addShowCue, createShowNamed, loadShows } = await __noacgImport('/src/model/shows.ts');
      const { createDefaultTemplate } = await __noacgImport('/src/templates/defaultTemplate.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const show = createShowNamed(wanted), own = () => loadShows().find((s) => s.id === show.id)!;
      addGraphicToShow(show.id, createDefaultTemplate());
      for (let made = 0; made < 2 && (own().cues ?? []).length < 2; made++) addShowCue(show.id, own().graphics[0].id, { label: 'Cue' });
      if ((own().cues ?? []).length < 2) throw new Error('the two cues were not made');
      await commitDurableWrites();
      return show.id;
    }, name);
    let b: Page | undefined;
    try {
      expect([null, 'done'], 'null: it was in that form').toContain(await store(a, formats[0]));
      await settleSync(a);
      b = await context.newPage();
      await b.goto('/app');
      await settleSync(b);
      for (let round = 0; round < ROUNDS; round++) {
        // The other tab has not heard of the change of form when it writes.
        if (formats.length > 1) expect(await store(a, formats[round % 2])).toBe('done');
        await Promise.all([editAndSync(a, id, 0, `A ${round}`), editAndSync(b!, id, 1, `B ${round}`)]);
      }
      const wanted = [{ name, labels: [`A ${ROUNDS - 1}`, `B ${ROUNDS - 1}`] }];
      for (const tab of [a, b]) await expect.poll(() => shown(tab, name), { timeout: 20_000 }).toEqual(wanted);
      // Each tab may still wait for the other's confirmation, which a backstop settles after half a
      // minute (settleAdoptedLater); a pass asked for here pushes what both tabs hold now.
      expect((await a.evaluate(async () => (await __noacgImport('/src/backend/syncController.ts')).syncNow())).completed).toBe(true);
      // What the account holds, read by a browser that has nothing of its own.
      const other = await browser.newContext();
      const c = await other.newPage();
      await signIn(c);
      await settleSync(c);
      await expect.poll(() => shown(c, name), { timeout: 20_000 }).toEqual(wanted);
      await other.close();
    } finally {
      // The other tab goes first: a push of its own could have the cloud refuse this delete.
      await b?.close();
      await a.evaluate(async (wanted) => {
        const { deleteShow, loadShows } = await __noacgImport('/src/model/shows.ts');
        const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
        for (const show of loadShows().filter((s) => s.name.startsWith(wanted))) deleteShow(show.id);
        await syncNow();
      }, name);
      await context.close();
    }
  });
}

test('the server moves the library of an account it names, says so once, and brings it back', async ({ page }) => {
  test.skip(!haveCreds || !haveServiceKey || !isLocalStack(), 'writes the library_form switch: local stack and its service key only');
  test.setTimeout(120_000);
  const set = async (value: object) => {
    const { error } = await admin().from('system_settings').upsert({ key: 'library_form', value });
    if (error) throw new Error(error.message);
  };
  const counted = async () => {
    const { data, error } = await admin().from('library_form_results').select('result, times');
    if (error) throw new Error(error.message);
    return Object.fromEntries((data as { result: string; times: number }[]).map((r) => [r.result, r.times]));
  };
  const form = () => page.evaluate(async () => (await __noacgImport('/src/model/durableStore.ts')).libraryStoredByRecord());
  /** Home as it opens. */
  const visit = async () => { await page.goto('/app#/home'); await page.reload(); await settleSync(page); };
  const name = `Library form ${Date.now()}`;
  try {
    await set({ form: 'stay' });
    await signIn(page);
    await visit();
    const account = await page.evaluate(async (wanted) => {
      const { createShowNamed } = await __noacgImport('/src/model/shows.ts');
      const { commitDurableWrites, libraryInUse } = await __noacgImport('/src/model/durableStore.ts');
      createShowNamed(wanted);
      await commitDurableWrites();
      return libraryInUse()!;
    }, name);
    const before = await counted();

    await set({ form: 'records', share: 0, accounts: ['00000000-0000-4000-8000-000000000000'] });
    const asked = page.waitForResponse((r) => r.url().includes('/rpc/library_form'));
    await visit();
    expect(await (await asked).json()).toBe('stay');
    expect(await form()).toBe(false);

    await set({ form: 'records', share: 0, accounts: [account] });
    await visit();
    await expect.poll(form).toBe(true);
    expect(await shown(page, name)).toHaveLength(1);
    await visit();
    await expect.poll(async () => (await counted())['records done'] ?? 0).toBe((before['records done'] ?? 0) + 1);

    await set({ form: 'text' });
    await visit();
    await expect.poll(form).toBe(false);
    expect(await shown(page, name)).toHaveLength(1);
    await visit();
    await expect.poll(async () => (await counted())['text done'] ?? 0).toBe((before['text done'] ?? 0) + 1);
    expect((await counted())['records done'], 'said once').toBe((before['records done'] ?? 0) + 1);
  } finally {
    await set({ form: 'stay' });
    await page.evaluate(async (wanted) => {
      const { deleteShow, loadShows } = await __noacgImport('/src/model/shows.ts');
      const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
      for (const show of loadShows().filter((s) => s.name === wanted)) deleteShow(show.id);
      await syncNow();
    }, name).catch(() => undefined);
  }
});
