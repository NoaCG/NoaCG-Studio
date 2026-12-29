// runs on: dev server - serves the module that holds the client id and our address with this page's own; the build has it in a bundle
// covers: src/components/home/MakeSheet.tsx, src/control/{googleSheet,googleBook,liveBook}.ts
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { parseWorkbook, parseXlsx } from '../src/control/fileSource';
import { typeAndSave } from '../scripts/lib/sheetProgram.mjs';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { openWorkspace } from './_workspace';

// "Make my Google Sheet": the workbook of make-sheet.spec.ts made in the person's own Drive and followed by its
// link. Google is played here: no request leaves for it. The button needs our client id and our own address, so
// the module that holds both is served with this page's.

const KEY = 'ya29.only-for-google';
const ID = '1TestSheetOfTheEvening';
const HEADERS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

/** Google as this test plays it. */
class Google {
  /** Every request, as "METHOD address". */
  asked: string[] = [];
  /** What the permission's window answers. */
  permission: Record<string, string> = { access_token: KEY, scope: 'https://www.googleapis.com/auth/drive.file' };
  /** Statuses to refuse the next requests with, by a word of their address. */
  refuse: Record<string, number[]> = {};
  /** Runs before an answer goes out. */
  before: Record<string, () => Promise<void>> = {};
  /** The workbook as it was sent, or typed in since; null is a Sheet that asks for a sign-in. */
  book: Uint8Array | null = null;
  shared = false;
  /** Cells of the NoaCG tab that Google shows otherwise, by their name. */
  shows: Record<string, string> = {};

  times = (word: string) => this.asked.filter((a) => a.includes(word)).length;

  async csv(): Promise<string> {
    const read = await parseXlsx(this.book!, 'NoaCG');
    if (!read.ok) throw new Error(read.error);
    return read.rows.map((r) => [r[0], this.shows[r[0]] ?? r[1]].map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\r\n');
  }

  async serve(context: BrowserContext) {
    await context.route('**/src/control/googleSheet.ts*', async (route) => {
      const response = await route.fetch();
      const code = await response.text();
      const origin = new URL(route.request().url()).origin;
      const now = code.replace(/GOOGLE_CLIENT_ID = (null|"[^"]*")/, 'GOOGLE_CLIENT_ID = "test.apps.googleusercontent.com"').replace(/HOME = "https:\/\/noacg\.studio"/, `HOME = "${origin}"`);
      expect(now).toContain(`HOME = "${origin}"`);
      expect(now).toContain('test.apps.googleusercontent.com');
      await route.fulfill({ response, body: now });
    });
    await context.route(/^https:\/\/([\w-]+\.)*(google|googleapis)\.com\//, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: HEADERS });
      this.asked.push(`${request.method()} ${request.url()}`);
      const word = ['/client', '/test-permission', '/upload/', '/permissions', ':batchUpdate', '/v4/', '/export'].find((w) => url.href.includes(w)) ?? url.href;
      await this.before[word]?.();
      const refused = this.refuse[word]?.shift();
      const answer = (body: unknown) => route.fulfill({ status: 200, headers: HEADERS, contentType: 'application/json', body: JSON.stringify(body) });
      if (refused === 0) return route.abort();
      if (refused) return route.fulfill({ status: refused, headers: HEADERS, contentType: 'application/json', body: '{}' });
      if (word === '/client') {
        return route.fulfill({
          contentType: 'text/javascript',
          body: `window.google = { accounts: { oauth2: { initTokenClient: (c) => ({ requestAccessToken: () => fetch('https://accounts.google.com/test-permission').then((r) => r.json()).then((a) => (a.type ? c.error_callback(a) : c.callback(a))) }) } } };`,
        });
      }
      if (word === '/test-permission') return answer(this.permission);
      if (word !== '/export') expect(request.headers().authorization).toBe(`Bearer ${KEY}`);
      if (word === '/upload/') {
        const sent = request.postDataBuffer()!;
        const zip = sent.indexOf('PK\u0003\u0004');
        this.book = new Uint8Array(sent.subarray(zip, sent.lastIndexOf('\r\n--')));
        return answer({ id: ID });
      }
      if (word === '/v4/') {
        const read = await parseWorkbook(this.book!);
        return answer({ sheets: read.ok ? read.sheets.map((s, i) => ({ properties: { title: s.name, sheetId: 100 + i } })) : [] });
      }
      if (word === '/permissions') this.shared = true;
      if (word !== '/export') return answer({});
      expect(request.headers().authorization).toBeUndefined();
      return this.shared ? route.fulfill({ headers: HEADERS, contentType: 'text/csv', body: await this.csv() }) : route.abort();
    });
  }
}

/** A production of our own graphics, one cue each, and its Data tab. */
async function evening(page: Page) {
  const google = new Google();
  await google.serve(page.context());
  await page.goto('/app');
  await awaitDurableReady(page);
  const show = await page.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const made = m.createShowNamedChecked('Evening').show!;
    for (const name of ['Host', 'Topic', 'Late']) m.addGraphicToShow(made.id, { ...variantsFor('lower-third')[0].create({}), name });
    const now = m.loadShows().find((s) => s.id === made.id)!;
    const field = (title: string) => now.graphics[0].template.fields.find((f) => f.title === title)!.field;
    for (const g of now.graphics) m.updateShowCue(made.id, now.cues!.find((c) => c.sourceId === g.id)!.id, { label: g.name, values: { [field('Name')]: `${g.name} one`, [field('Title')]: 'First' } });
    return made.id;
  });
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${show}`);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  const data = await openWorkspace(page, 'data');
  const [save, note, plan, cancel] = ['save', 'note', 'plan', 'cancel'].map((part) => data.getByTestId(`make-sheet-${part}`));
  return { google, show, data, save, note, plan, cancel, open: data.getByTestId('make-google-open') };
}

const sources = (page: Page, show: string) => page.evaluate(async (id) => {
  const { loadShows } = await __noacgImport('/src/model/shows.ts');
  const s = loadShows().find((o) => o.id === id)!;
  return { connected: Object.keys(s.bindings ?? {}).sort(), sources: (s.sources ?? []).map((o) => [o.kind, o.label, o.config]) };
}, show);
const NOTHING = { connected: [], sources: [] };

test('one press makes the Sheet, and what is typed in it goes on air', async ({ page }) => {
  const { google, show, data, save, note, plan, open } = await evening(page);
  await expect(open).toBeVisible();
  expect(google.asked).toEqual([]);
  await open.click();
  await expect(plan).toContainText('Anyone who has its link can read all of it, hidden tabs and names not shown yet too.');
  await expect(plan).toContainText('goes on air at once, cell by cell');
  await expect(plan).toContainText('They go on showing what they show now.');
  await plan.getByRole('checkbox', { name: 'Late', exact: true }).uncheck();
  await expect(save).toHaveText('Make the Google Sheet…');
  await data.screenshot({ path: test.info().outputPath('card.png') });
  await save.click();
  await expect(note).toContainText('Evening live now fills 2 graphics. What you type in it goes on air at once.');
  await expect(note.getByRole('link')).toHaveAttribute('href', `https://docs.google.com/spreadsheets/d/${ID}/edit`);
  const book = await parseWorkbook(google.book!);
  const gid = String(100 + (book.ok ? book.sheets.findIndex((s) => s.name === 'NoaCG') : -1));
  expect(await sources(data, show)).toEqual({ connected: ['Host', 'Topic'], sources: [['sheet', 'Evening live', { sheetId: ID, gid, shape: 'values' }]] });
  await expect(data.getByTestId('data-source-state')).toHaveText('✓ Works');
  expect(google.times('/upload/')).toBe(1);

  // The key is nowhere but in Google's own requests.
  await settleDurableWrites(data);
  const kept = await data.evaluate(async () => {
    const all: unknown[] = [Object.entries(localStorage), Object.entries(sessionStorage), document.cookie, location.href, document.body.innerHTML];
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open(name!); r.onsuccess = () => ok(r.result); r.onerror = no; });
      for (const store of db.objectStoreNames) all.push(await new Promise((ok) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); }));
      db.close();
    }
    return JSON.stringify(all);
  });
  expect(kept).toContain(ID);
  expect(kept).not.toContain(KEY);
  expect(google.asked.join('\n')).not.toContain(KEY);

  await page.getByTestId('select-cue').filter({ hasText: 'Host' }).click();
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="Host"]');
  await expect(air.getByText('Host one', { exact: true })).toBeVisible();
  google.book = await typeAndSave(google.book!, { 'Host!B4': 'Harriet Vane' });
  await expect(air.getByText('Harriet Vane', { exact: true })).toBeVisible({ timeout: 30_000 });
});

test('nothing is connected, and no second Sheet made, when Google refuses', async ({ page }) => {
  const { google, show, data, save, note, plan, cancel, open } = await evening(page);

  // Google's script does not load; then it does.
  google.refuse['/client'] = [0];
  await open.click();
  await expect(note).toContainText('Google’s sign-in could not be loaded');
  await expect(save).toBeDisabled();
  await cancel.click();
  await open.click();

  const allowed = google.permission;
  for (const [answer, words] of [
    [{ type: 'popup_failed_to_open' }, 'The browser blocked Google’s window.'],
    [{ type: 'popup_closed' }, 'Google did not get your permission. Nothing was made.'],
    [{ access_token: KEY, scope: 'openid' }, 'Google did not get your permission. Nothing was made.'],
  ] as const) {
    google.permission = answer;
    await save.click();
    await expect(note).toContainText(words);
  }
  google.permission = allowed;
  expect(google.times('googleapis.com')).toBe(0);

  google.refuse['/upload/'] = [403];
  await save.click();
  await expect(note).toHaveText('Google refused to make the Sheet (403). Nothing was made.');
  google.refuse['/upload/'] = [500];
  await save.click();
  await expect(note).toContainText('Look for “Evening live” in your Google Drive before you press again.');
  await expect(note).not.toContainText('Nothing was made');
  google.refuse['/upload/'] = [403];
  await save.click();
  await expect(note).toHaveText('Google refused to make the Sheet (403). Google may have made “Evening live” before: look in your Google Drive.');

  // What fails after the making keeps the Sheet, and the next press goes on with it.
  google.refuse['/v4/'] = [500];
  await save.click();
  await expect(note).toContainText('“Evening live” is in your Google Drive, not connected. It is not shared.');
  await expect(note.getByRole('link')).toHaveText('Open the Sheet');
  await expect(plan.getByRole('checkbox', { name: 'Host', exact: true })).toBeDisabled();
  const made = google.times('/upload/');
  google.refuse[':batchUpdate'] = [500];
  google.refuse['/permissions'] = [401, 403];
  await save.click();
  await expect(note).toContainText('Google asks for the permission again.');
  const permissions = google.times('/test-permission');
  await expect(save).toHaveText('Try again…');
  await save.click();
  await expect(note).toContainText('Google does not let this account share a Sheet');
  await expect(note).toContainText('It is not shared.');
  expect(google.times('/test-permission')).toBe(permissions + 1);
  expect(await sources(data, show)).toEqual(NOTHING);
  expect(google.times('/upload/')).toBe(made);
});

test('a Sheet that is made and not connected is named until it is connected', async ({ page }) => {
  // The page waits up to 30 seconds for Google to work the Sheet out.
  test.setTimeout(120_000);
  const { google, show, data, save, note, plan, cancel, open } = await evening(page);

  // Google comes to another value than the list has: a new list, and a press of its own.
  await open.click();
  google.shows = { 'Host: Name': 'Someone else' };
  await save.click();
  await expect(note).toContainText('The Sheet shows other values.', { timeout: 45_000 });
  const made = google.times('/upload/');
  await expect(note).toContainText('Anyone who has its link can read it.');
  await expect(plan).toContainText('1 value would change to the Sheet’s, in Host.');
  expect(await sources(data, show)).toEqual(NOTHING);

  // A graphic it fills goes on air while the Sheet is read.
  google.before['/export'] = async () => {
    delete google.before['/export'];
    await page.getByTestId('select-cue').filter({ hasText: 'Topic' }).click();
    await page.getByTestId('verb-take').click();
    await expect(plan).toContainText('On air now: Topic.');
  };
  await save.click();
  await expect(note).toContainText('Not connected: a graphic it fills has gone on air.');
  await expect(note).toContainText('Anyone who has its link can read it.');
  await expect(save).toBeDisabled();
  await page.getByTestId('verb-out').click();
  expect(await sources(data, show)).toEqual(NOTHING);

  // The card is closed while the Sheet is read: the words stay on the tab.
  google.before['/export'] = async () => {
    delete google.before['/export'];
    await cancel.click();
  };
  await save.click();
  await expect(plan).toHaveCount(0);
  await expect(note).toContainText('Anyone who has its link can read it. To stop that, press Share in it');
  await expect(note.getByRole('link')).toBeVisible();
  expect(await sources(data, show)).toEqual(NOTHING);
  expect(google.times('/upload/')).toBe(made);

  // The key went with the card, so Google is asked again. The card is closed before it answers: nothing is made.
  google.shows = {};
  await open.click();
  await expect(note).toHaveCount(0);
  // The shared Sheet that is left stays named, whatever is opened next.
  const left = data.getByTestId('make-sheet-left');
  await expect(left).toContainText('Anyone who has its link can read it.');
  const before = google.times('/test-permission');
  google.before['/test-permission'] = async () => {
    delete google.before['/test-permission'];
    await cancel.click();
  };
  await save.click();
  await expect(plan).toHaveCount(0);
  expect(google.times('/test-permission')).toBe(before + 1);

  // Closed while the Sheet is made: it is there, and it is not shared.
  await open.click();
  google.shared = false;
  google.before['/upload/'] = async () => {
    delete google.before['/upload/'];
    await cancel.click();
    await expect(note).toContainText('Google may still make “Evening live” in your Google Drive.');
  };
  await save.click();
  await expect(note).toContainText('“Evening live” is in your Google Drive, not connected. It is not shared.');
  expect(google.times('/upload/')).toBe(made + 1);
  expect(google.shared).toBe(false);

  // Another page changes the production while the Sheet is read.
  await open.click();
  google.before['/export'] = async () => {
    delete google.before['/export'];
    await data.evaluate(async (id) => {
      const shows = await __noacgImport('/src/model/shows.ts');
      const s = shows.loadShows().find((o) => o.id === id)!;
      const topic = s.graphics.find((g) => g.name === 'Topic')!;
      const cue = s.cues!.find((c) => c.sourceId === topic.id)!;
      shows.updateShowCue(id, cue.id, { values: { ...cue.values, [topic.template.fields[0].field]: 'Changed meanwhile' } });
    }, show);
  };
  await save.click();
  await expect(note).toContainText('Not connected: The production has changed.');
  expect(await sources(data, show)).toEqual(NOTHING);

  // Connected by hand from another page: it is not called left over any more.
  await cancel.click();
  await expect(note).toContainText('is in your Google Drive, not connected.');
  const sheetId = (await note.getByRole('link').getAttribute('href'))!.split('/d/')[1].split('/')[0];
  const other = await page.context().newPage();
  await other.goto('/app');
  await awaitDurableReady(other);
  await other.evaluate(async ([id, sheet]) => {
    const { addMessageSource } = await __noacgImport('/src/model/shows.ts');
    addMessageSource(id, { id: 'byhand', kind: 'sheet', label: 'By hand', config: { sheetId: sheet, gid: null, shape: 'values' } });
  }, [show, sheetId]);
  await settleDurableWrites(other);
  await expect(note).toHaveCount(0);
  await expect(left).toHaveCount(0);
});

test('a kit’s own workbook goes to Google too, with words for a Sheet', async ({ page }) => {
  const google = new Google();
  await google.serve(page.context());
  await page.goto('/app');
  await awaitDurableReady(page);
  const show = await page.evaluate(async () => {
    const { parsePack, installPack } = await __noacgImport('/src/packs/graphicsPack.ts');
    const { pack } = parsePack(await (await fetch('/packs/home-ice.noacgpack.json')).text());
    return (await installPack(pack!)).id;
  });
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${show}`);
  const data = await openWorkspace(page, 'data');
  await data.getByTestId('make-google-open').click();
  await expect(data.getByTestId('make-sheet-plan')).toContainText('Fills 12 graphics');
  await data.getByTestId('make-sheet-save').click();
  await expect(data.getByTestId('make-sheet-note')).toContainText('Home Ice now fills 12 graphics.');
  const read = await parseWorkbook(google.book!);
  expect(read.ok && read.sheets[0].rows.flat().join(' ')).toContain('NoaCG connects this Sheet for you.');
});
