// covers: src/control/googleSheet.ts
// Making a workbook as a Google Sheet (docs/work-specs/type-on-graphic/spec.md, part 5): what is asked of
// Google, where the key goes, and what each refusal leaves. Google is played here; nothing is sent to it.
import './lib/tsResolve.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const { askGoogle, canMakeGoogleSheets, findTab, GOOGLE_CLIENT_ID, linkOf, makeGoogleSheet, readWhenReady, shareSheet, uploadSheet } = await import('../src/control/googleSheet.ts');

const { forGoogle, typedCells } = await import('../src/control/googleBook.ts');
const { KIT_SHEETS } = await import('../src/control/kitSheets.ts');
const { parseWorkbook } = await import('../src/control/fileSource.ts');

const KEY = 'ya29.secret-key';
const ID = '1AbCdEfGhIjKlMnOp';
const FILE = 'https://www.googleapis.com/auth/drive.file';
const sheet = { id: ID, gid: null, shared: false };
/** Google's answers in turn: a status with a body, or null for none. */
const google = (...answers) => {
  const asked = [];
  const fetcher = async (url, init) => {
    asked.push({ url, ...init, body: init.body instanceof Blob ? await init.body.text() : init.body });
    const next = answers.shift();
    if (!next) throw new TypeError(`Failed to fetch ${init.headers.Authorization}`);
    return { ok: next[0] < 300, status: next[0], json: async () => next[1] };
  };
  return { fetcher, asked };
};
const upload = (fetcher) => uploadSheet(fetcher, KEY, 'Evening live', new Uint8Array([80, 75, 3, 4]), 'edge');

test('the button needs our client and our address', () => {
  assert.equal(canMakeGoogleSheets('https://noacg.studio', 'id'), true);
  assert.equal(canMakeGoogleSheets('https://noacg.studio', null), false);
  for (const other of ['https://noacg-studio.vercel.app', 'http://noacg.studio', 'http://localhost:5173']) assert.equal(canMakeGoogleSheets(other, 'id'), false);
  assert.ok(GOOGLE_CLIENT_ID === null || /^[\w-]+\.apps\.googleusercontent\.com$/.test(GOOGLE_CLIENT_ID));
});

test('only the permission for its own files is asked for, in the press itself', async () => {
  const answered = async (act) => {
    let config, asked = 0;
    const got = askGoogle({ initTokenClient: (c) => { config = c; return { requestAccessToken: () => { asked += 1; } }; } }, 'id');
    assert.equal(asked, 1, 'before anything is waited for');
    assert.deepEqual([config.scope, config.include_granted_scopes, config.client_id], [FILE, false, 'id']);
    act(config);
    return got;
  };
  assert.deepEqual(await answered((c) => c.callback({ access_token: KEY, scope: `openid ${FILE}` })), { key: KEY });
  assert.match((await answered((c) => c.callback({ access_token: KEY, scope: 'openid' }))).error, /permission/);
  assert.match((await answered((c) => c.callback({ error: 'access_denied' }))).error, /permission/);
  assert.match((await answered((c) => c.error_callback({ type: 'popup_closed' }))).error, /permission/);
  assert.match((await answered((c) => c.error_callback({ type: 'popup_failed_to_open' }))).error, /blocked/);
});

test('a Sheet is made, its tab found and shared, and the key goes only to Google, in a header', async () => {
  const { fetcher, asked } = google([200, { id: ID }], [200, { sheets: [{ properties: { sheetId: 7, title: 'Start here' } }, { properties: { sheetId: 91, title: 'NoaCG' } }] }], [200, { id: 'anyone' }]);
  const made = await upload(fetcher);
  const found = await findTab(fetcher, KEY, made.sheet, 'NoaCG');
  const shared = await shareSheet(fetcher, KEY, found.sheet);
  assert.deepEqual(shared, { sheet: { id: ID, gid: '91', shared: true } });
  assert.deepEqual(linkOf(shared.sheet), { sheetId: ID, gid: '91' });
  assert.deepEqual(asked.map((a) => [a.method, new URL(a.url).host]), [['POST', 'www.googleapis.com'], ['GET', 'sheets.googleapis.com'], ['POST', 'www.googleapis.com']]);
  for (const a of asked) {
    assert.equal(a.headers.Authorization, `Bearer ${KEY}`);
    assert.ok(!`${a.url}${a.body}`.includes(KEY));
    assert.deepEqual([a.credentials, a.referrerPolicy], ['omit', 'no-referrer']);
  }
  assert.match(asked[0].url, /ignoreDefaultVisibility=true/);
  assert.match(asked[0].body, /"name":"Evening live","mimeType":"application\/vnd\.google-apps\.spreadsheet"/);
  assert.deepEqual(JSON.parse(asked[2].body), { type: 'anyone', role: 'reader', allowFileDiscovery: false });
});

test('a lost answer to the making is not taken for a refusal', async () => {
  for (const status of [400, 403, 429]) {
    const got = await upload(google([status, {}]).fetcher);
    assert.match(got.error, /Google refused to make the Sheet/);
    assert.equal(got.made, undefined);
  }
  assert.equal((await upload(google([401, {}]).fetcher)).expired, true);
  for (const answer of [null, [500, {}], [200, {}], [200, { id: '../x' }]]) {
    const got = await upload(google(answer).fetcher);
    assert.equal(got.made, 'unknown');
    assert.match(got.error, /Look for “Evening live”/);
    assert.ok(!JSON.stringify(got).includes(KEY));
  }
});

test('the tab is known by its name and Google’s number, never guessed', async () => {
  const tabs = async (...sheets) => findTab(google([200, { sheets: sheets.map(([title, sheetId]) => ({ properties: { title, sheetId } })) }]).fetcher, KEY, sheet, 'NoaCG');
  assert.equal((await tabs(['NoaCG', undefined], ['One', 5])).sheet.gid, '0');
  for (const none of [await tabs(['One', 0]), await tabs(['NoaCG', 1], ['NoaCG', 2]), await tabs(['NoaCG', 'x']), await tabs()]) assert.match(none.error, /no NoaCG tab/);
  assert.equal((await findTab(google([401, {}]).fetcher, KEY, sheet, 'NoaCG')).expired, true);
  assert.ok((await findTab(google(null).fetcher, KEY, sheet, 'NoaCG')).error);
});

test('a refused sharing says so, and a lost answer leaves it unknown', async () => {
  const share = async (answer) => shareSheet(google(answer).fetcher, KEY, sheet);
  for (const status of [400, 403]) {
    const got = await share([status, {}]);
    assert.match(got.error, /does not let this account share/);
    assert.equal(got.sheet.shared, false);
  }
  for (const busy of [[429, {}], [403, { error: { errors: [{ reason: 'userRateLimitExceeded' }] } }]]) assert.match((await share(busy)).error, /busy/);
  assert.deepEqual([(await share([401, {}])).expired, (await share([401, {}])).sheet.shared], [true, false]);
  for (const lost of [null, [503, {}]]) assert.equal((await share(lost)).sheet.shared, 'unknown');
});

const TABS = [200, { sheets: [{ properties: { title: 'NoaCG', sheetId: 9 } }, { properties: { title: 'Goal', sheetId: 4 } }] }];
const HOME_ICE = new Uint8Array(await readFile('public/packs/home-ice/home-ice-sheet-example.xlsx'));
/** One press: the requests made, every state told, and the answer. `closeAt`: the card is closed at that request. */
const press = async (answers, made = null, closeAt = Infinity) => {
  const { fetcher, asked } = google(...answers);
  const told = [];
  const got = await makeGoogleSheet(async (...a) => fetcher(...a), KEY, 'Home Ice', 'NoaCG', HOME_ICE, made, (s) => told.push(s), () => asked.length < closeAt);
  return { got, told, last: told.at(-1) ?? made, did: asked.map((a) => `${a.method} ${new URL(a.url).pathname.split('/').pop()}`), asked };
};

test('a press goes through, and what fails after the making is gone on with, never made twice', async () => {
  const whole = await press([[200, { id: ID }], TABS, [200, {}], [200, {}]]);
  assert.deepEqual(whole.did, ['POST files', 'GET ' + ID, 'POST ' + ID + ':batchUpdate', 'POST permissions']);
  assert.deepEqual(whole.got, { sheet: { id: ID, gid: '9', shared: true } });
  assert.equal(whole.told.at(-2).shared, 'unknown', 'while Google has not answered');

  // The warnings are only a help.
  assert.equal((await press([[200, { id: ID }], TABS, [500, {}], [200, {}]])).got.sheet.shared, true);

  const noTabs = await press([[200, { id: ID }], [503, {}]]);
  assert.ok(noTabs.got.error);
  assert.deepEqual(noTabs.last, { id: ID, gid: null, shared: false });
  assert.deepEqual((await press([TABS, [200, {}], [200, {}]], noTabs.last)).did, ['GET ' + ID, 'POST ' + ID + ':batchUpdate', 'POST permissions']);

  const noShare = await press([[200, { id: ID }], TABS, [200, {}], [401, {}]]);
  assert.deepEqual([noShare.got.expired, noShare.last.shared], [true, false]);
  assert.deepEqual((await press([[200, {}]], noShare.last)).did, ['POST permissions']);
  assert.deepEqual((await press([], { id: ID, gid: '9', shared: true })).did, []);
});

test('a card closed meanwhile asks nothing more of Google', async () => {
  for (const at of [1, 2, 3]) {
    const { got, did, last } = await press([[200, { id: ID }], TABS, [200, {}], [200, {}]], null, at);
    assert.equal(got, null);
    assert.equal(did.length, at);
    assert.equal(last.shared, false);
  }
});

test('Google’s cells are waited for, and a difference is given back only at the end', async () => {
  const read = (text) => ({ ok: true, rows: [[text]] });
  const run = async (answers, going = () => true) => {
    let reads = 0;
    const got = await readWhenReady(async () => answers[Math.min(reads++, answers.length - 1)], (r) => r.rows[0][0] === 'new', going, 60, 10);
    return { got, reads };
  };
  assert.deepEqual(await run([{ ok: false, error: 'x', fix: '' }, read('old'), read('new')]), { got: read('new'), reads: 3 });
  const other = await run([read('old')]);
  assert.deepEqual(other.got, read('old'));
  assert.ok(other.reads > 2);
  assert.equal((await run([read('new')], () => false)).got, null);
});

test('every kit’s workbook says nothing of files in a Sheet, and only its words change', async () => {
  for (const { path } of KIT_SHEETS) {
    const bytes = new Uint8Array(await readFile(`public/packs/${path}-example.xlsx`));
    const [was, now] = await Promise.all([parseWorkbook(bytes), forGoogle(bytes).then(parseWorkbook)]);
    const said = now.sheets[0].rows.flat().join('\n');
    assert.doesNotMatch(said, /\bfile\b|Excel|Ctrl|AutoSave|\bSave\b/, path);
    for (const once of [/In Google Sheets/g, /Do not insert or delete rows/g, /Anyone who has its link/g, /A value you emptied may wait/g, /A cell counts when you leave it/g]) assert.equal(said.match(once)?.length, 1, `${path} ${once}`);
    assert.deepEqual(now.sheets.slice(1), was.sheets.slice(1), path);
  }
});

test('the cells to type in are the ones without a lock', async () => {
  const typed = await typedCells(HOME_ICE);
  assert.deepEqual(typed.get('NoaCG'), []);
  assert.ok(typed.get('Goal').some((r) => r.startRowIndex === 10 && r.endRowIndex === 40 && r.startColumnIndex === 1), JSON.stringify(typed.get('Goal')));
  const { asked } = await press([[200, { id: ID }], TABS, [200, {}], [200, {}]]);
  const [first, ...rest] = JSON.parse(asked[2].body).requests.map((r) => r.addProtectedRange.protectedRange);
  assert.deepEqual([first, ...rest].map((p) => [p.range.sheetId, p.warningOnly]), [[4, true], [9, true]]);
  assert.ok(first.unprotectedRanges.every((r) => r.sheetId === 4));
});

test('no header of ours cuts the page off from Google’s window', async () => {
  assert.doesNotMatch(await readFile('vercel.json', 'utf8'), /Cross-Origin-Opener-Policy/i);
});
