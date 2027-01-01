// covers: src/backend/libraryForm.ts, supabase/migrations/0210_library_form.sql
import { test, expect, type Page } from '@playwright/test';
import { haveCreds, haveServiceKey, settleSync, signIn } from './_helpers';
import { admin, isLocalStack } from './_five';

// THE SERVER MOVES A LIBRARY BETWEEN ITS TWO FORMS (#5262, docs/work-specs/per-document-library-storage), with the
// real function and one real account. Every answer is pinned in scripts/library-form.test.mjs. In a file of its own
// because it writes a switch, which only the local stack allows (allowedSkips in expected-run.json).

const kept = (page: Page, name: string) => page.evaluate(async (wanted) => {
  const { loadShows } = await __noacgImport('/src/model/shows.ts');
  return loadShows().filter((s) => s.name === wanted).length;
}, name);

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
  /** The move is over, with its result kept for the next question: a page closed before that loses the count. */
  const moved = (result: string) => expect.poll(() => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('noacg-library-form-result')).map(([, value]) => value).join())).toContain(result);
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
    await moved('records done');
    expect(await form()).toBe(true);
    expect(await kept(page, name)).toBe(1);
    await visit();
    await expect.poll(async () => (await counted())['records done'] ?? 0).toBe((before['records done'] ?? 0) + 1);

    await set({ form: 'text' });
    await visit();
    await moved('text done');
    expect(await form()).toBe(false);
    expect(await kept(page, name)).toBe(1);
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
