// guards: src/control/tourFeed.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import './lib/tsResolve.mjs';
const { sampleTour, readTour, validateTour, pickTour, refreshTour } =
  await import('../src/control/tourFeed.ts');
const { FILE_MAX_BYTES } = await import('../src/control/fileSource.ts');
const asFile = (name, data) => new File([data], name);
const card = () => structuredClone(sampleTour);

test('Scorecards preserve player identity and accept only complete, bounded rosters', async () => {
  const valid = card();
  const result = await readTour(asFile('scores.JSON', JSON.stringify(valid)), sampleTour);
  assert.deepEqual(result, sampleTour);
  valid.players[0].score = 123;
  assert.equal(sampleTour.players[0].score, -12);
  for (const bad of [null, '', '1.1', 2.2, NaN, true, '03/04']) {
    const raw = card();
    raw.players[3].score = bad;
    assert.throws(() => validateTour(raw), /player 4 score/);
  }
  const duplicate = card();
  duplicate.players[4].id = ' p1 ';
  assert.throws(() => validateTour(duplicate), /Duplicate/);
  for (const n of [3, 4, 144, 145]) {
    const raw = {
      ...sampleTour,
      players: Array.from({ length: n }, (_, i) => ({ ...sampleTour.players[0], id: String(i) })),
    };
    if (n === 4 || n === 144) assert.equal(validateTour(raw).players.length, n);
    else assert.throws(() => validateTour(raw), /4 to 144/);
  }
  await assert.rejects(readTour(asFile('scores.json', '{"players":[]'), sampleTour), /valid JSON/);
  await assert.rejects(readTour(asFile('scores.json', ' '.repeat(FILE_MAX_BYTES + 1)), sampleTour), /1 MB/);
});

const rows = [
  ['ID', 'Group', 'Name', 'Score', 'Country', 'Thru'],
  ['4', 'B', 'Éloi', '−4', 'FRA', '9'],
  ['2', 'B', 'Aino', 'E', 'FIN', '9'],
  ['3', 'A', 'Mia', '+3', 'FIN', '7'],
  ['1', 'A', 'Sami', '-1', 'FIN', '7'],
];
test('Spreadsheet columns are named, signed values include even par, conflicting metadata refuses the whole refresh', async () => {
  const read = (table) =>
    readTour(asFile('card.csv', '\uFEFF' + table.map((row) => row.join(';')).join('\n')), sampleTour);
  const updated = await read(rows.map((r, i) => [...r, i ? '15' : 'Hole']));
  assert.equal(updated.hole, 15);
  assert.equal(sampleTour.hole, 14);
  assert.equal(updated.venue, sampleTour.venue);
  assert.deepEqual(
    updated.players.map((p) => [p.id, p.score]),
    [
      ['4', -4],
      ['2', 0],
      ['3', 3],
      ['1', -1],
    ],
  );
  await assert.rejects(read(rows.map((r, i) => [...r, i ? String(i) : 'Round'])), /one round/);
  await assert.rejects(read(rows.map((r) => r.slice(1))), /Missing column/);
  await assert.rejects(read(rows.map((r) => [...r, r[0]])), /Duplicate column/);
});

test('Valid Excel, corrupt Excel and refresh through a retained read-only file handle', async (t) => {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Scores" r:id="rId1"/></sheets></workbook>');
  zip.file(
    'xl/worksheets/sheet1.xml',
    '<worksheet><sheetData>' +
      rows
        .map(
          (r, i) =>
            '<row r="' +
            (i + 1) +
            '">' +
            r
              .map(
                (v, j) =>
                  '<c r="' +
                  String.fromCharCode(65 + j) +
                  (i + 1) +
                  '" t="inlineStr"><is><t>' +
                  v +
                  '</t></is></c>',
              )
              .join('') +
            '</row>',
        )
        .join('') +
      '</sheetData></worksheet>',
  );
  const workbook = asFile('score.xlsx', await zip.generateAsync({ type: 'uint8array' }));
  const result = await readTour(workbook, sampleTour);
  assert.equal(result.players[0].name, 'Éloi');
  assert.equal(result.players[0].score, -4);
  await assert.rejects(readTour(asFile('score.xlsx', 'bad'), sampleTour), /workbook|Excel|xlsx/);
  let current = asFile('scores.json', JSON.stringify(sampleTour));
  const handle = {
    name: current.name,
    getFile: async () => current,
    queryPermission: async () => 'prompt',
    requestPermission: async ({ mode }) => (mode === 'read' ? 'granted' : 'denied'),
  };
  globalThis.window = { showOpenFilePicker: async () => [handle] };
  t.after(() => delete globalThis.window);
  const link = await pickTour(sampleTour);
  assert.equal(link.persisted, false);
  const corrected = card();
  corrected.players[1].score = -13;
  current = asFile('scores.json', JSON.stringify(corrected));
  assert.deepEqual(await refreshTour(link.handleId, sampleTour), corrected);
  assert.equal(link.tour.players[1].score, -10);
  handle.requestPermission = async () => 'denied';
  await assert.rejects(refreshTour(link.handleId, sampleTour), /Allow read/);
  await assert.rejects(refreshTour('tour-other', sampleTour), /again/);
});

test('Public JSON reads omit credentials, refuse redirects, limit streamed bytes and preserve the current show', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://scores.example.org/card');
    assert.equal(init.mode, 'cors');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    assert.equal(init.referrerPolicy, 'no-referrer');
    return Response.json(sampleTour);
  });
  const read = () => readTour('https://scores.example.org/card', sampleTour);
  for (const url of [
    'file:///private',
    'https://user:pass@example.org/card',
    'http://test.example/?token=key',
    '/private',
  ]) {
    await assert.rejects(readTour(url, sampleTour), /public HTTP/);
  }
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(await read(), sampleTour);
  request.mock.mockImplementation(async () => new Response(' '.repeat(FILE_MAX_BYTES + 1)));
  await assert.rejects(read(), /1 MB/);
  request.mock.mockImplementation(async () => new Response(null, { status: 403 }));
  await assert.rejects(read(), /HTTP 403/);
  request.mock.mockImplementation(async () => {
    throw new TypeError('network failed');
  });
  await assert.rejects(read(), /CORS/);
});
