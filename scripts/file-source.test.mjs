// guards: src/control/fileSource.ts, src/control/xlsxFile.ts, src/control/contentFormats.ts, src/model/decodeText.ts, src/control/sheetSource.ts, src/model/productionData.ts, src/model/shows.ts
//
// A LOCAL FILE AS A SOURCE (issue #2184), run in Node against the real module with fake file
// handles, a fake clock and lease storage.
//
// What is pinned: a CSV file reads like a Sheet tab (quoted fields with commas, quotes and line
// breaks, a BOM, the semicolons European Excel writes, blank rows kept where they are); an .xlsx
// workbook's first sheet reads as the same rows (shared and inline strings, numbers without float
// noise, booleans, dates and times as text, missing rows and cells empty); the rows go through the
// same adapters and matching as a Sheet's, under `file.<id>.`; the reader reads every 5 s and
// parses the file only when its lastModified or size moved, so a changed file writes once and an
// unchanged one never; a file over 1 MB is refused and writes nothing; a reload's lost permission
// and a computer without the file each say so, keep the values, and go stale after three reads.
//
// And that a bad moment never reaches air (issue #4059): any usual encoding reads right, a file
// is used once it has settled or between two writes, an emptied one clears only when it stays
// empty, and an Excel cell without a value is named, never shown.

import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import './lib/tsResolve.mjs';

const { FILE_MAX_BYTES, FILE_NOT_HERE, FILE_PERMISSION, FILE_SETTLE_MS, createFileReader, fileAsk, fileChoice, fileFormatOf, fileHandleKey, fileNameOf, fileRead, parseCsvFile, parseXlsx, readCsvFile, readTextFile } = await import('../src/control/fileSource.ts');
const { cellNames, offeredValues, sheetContent, SHEET_READ_MS } = await import('../src/control/sheetSource.ts');
const { columnsFor, connectorPlan, jsonOffers, needsRepair, proposeConnector } = await import('../src/control/connectorReview.ts');
const { dataSheetRows, numberCells, valueFor } = await import('../src/control/contentFormats.ts');
const { xlsxFile } = await import('../src/control/xlsxFile.ts');
const { readExternalRegistration, readFileSettings } = await import('../src/control/externalSource.ts');
const { projectJson } = await import('../src/control/jsonSource.ts');
const { bridgeFileHandle } = await import('../src/control/bridgeFile.ts');
const { externalReadOnly, isSourcePath, proposeMapping, sourceIdOf, sourcePrefix } = await import('../src/model/productionData.ts');
const { fillsFields, sourceKindWord } = await import('../src/model/shows.ts');

/** A clock whose timers run when the test moves time (scripts/feed-source.test.mjs). */
function fakeClock() {
  let now = 1_000_000;
  let seq = 0;
  const timers = new Map();
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return {
    now: () => now,
    setTimer: (run, ms) => {
      const id = ++seq;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    clearTimer: (id) => timers.delete(id),
    async advance(ms) {
      const end = now + ms;
      await settle();
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!due) break;
        timers.delete(due[0]);
        now = Math.max(now, due[1].at);
        due[1].run();
        for (let i = 0; i < 6; i += 1) await settle();
      }
      now = end;
      await settle();
    },
  };
}

/** A file handle over text the test changes, as Chrome's would be. */
function fakeHandle(name, body, { lastModified = 1, permission = 'granted' } = {}) {
  const h = {
    name,
    body,
    lastModified,
    permission,
    opened: 0,
    missing: false,
    size: undefined,
    queryPermission: async () => h.permission,
    requestPermission: async () => (h.permission = 'granted'),
    getFile: async () => {
      if (h.missing) throw Object.assign(new Error('gone'), { name: 'NotFoundError' });
      h.opened += 1;
      const bytes = typeof h.body === 'string' ? new TextEncoder().encode(h.body) : h.body;
      return {
        name,
        size: h.size ?? bytes.byteLength,
        lastModified: h.lastModified,
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      };
    },
    /** Save the file: new content, a later lastModified. */
    save(next) {
      h.body = next;
      h.lastModified += 1000;
    },
  };
  return h;
}

/** A minimal .xlsx: the parts Excel writes, with the cells given as sheet XML. */
async function workbook(sheetRows, { shared = [], styles = null, date1904 = false, singleQuotes = false } = {}) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr${date1904 ? ' date1904="1"' : ''}/><sheets><sheet name="Results" sheetId="1" r:id="rId7"/><sheet name="Other" sheetId="2" r:id="rId8"/></sheets></workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId8" Type="x" Target="worksheets/sheet2.xml"/><Relationship Id="rId7" Type="x" Target="worksheets/results.xml"/></Relationships>',
  );
  zip.file('xl/worksheets/results.xml', `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`);
  zip.file('xl/worksheets/sheet2.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>wrong sheet</t></is></c></row></sheetData></worksheet>');
  if (shared.length > 0) zip.file('xl/sharedStrings.xml', `<sst>${shared.map((s) => `<si>${s}</si>`).join('')}</sst>`);
  if (styles) zip.file('xl/styles.xml', styles);
  if (singleQuotes) for (const name of Object.keys(zip.files).filter((one) => /\.(xml|rels)$/.test(one))) zip.file(name, (await zip.file(name).async('string')).replace(/="([^"]*)"/g, "='$1'"));
  return zip.generateAsync({ type: 'uint8array' });
}

const signal = () => new AbortController().signal;
/** How long a file that is not there is looked for before the line says so. */
const FILE_AWAY_MS = 5 * FILE_SETTLE_MS;

// ── Parsing ───────────────────────────────────────────────────────────────────

test('a CSV file reads like a Sheet tab: quoted fields, a BOM, semicolons, blank rows where they are', () => {
  assert.deepEqual(parseCsvFile('﻿Team,Score\r\n"Smith, J","He said ""go""\nnow"\r\n'), [
    ['Team', 'Score'],
    ['Smith, J', 'He said "go"\nnow'],
  ]);
  // European Excel writes semicolons, with commas as decimal points.
  assert.deepEqual(parseCsvFile('﻿Name;Value\nTemp;21,5\nWind;"3;4"\n'), [
    ['Name', 'Value'],
    ['Temp', '21,5'],
    ['Wind', '3;4'],
  ]);
  // A blank row stays where it is: a list reads an interior one as a section break, as in a Sheet.
  const rows = parseCsvFile('One\n\nTwo\n\n');
  assert.deepEqual(rows, [['One'], [''], ['Two'], ['']]);
  assert.deepEqual(sheetContent('lines', rows).leaves, sheetContent('lines', [['One'], [''], ['Two'], ['']]).leaves);
  assert.equal(sheetContent('lines', parseCsvFile('\n\n')).empty, true);
});

test('a file’s format comes from its name', () => {
  assert.equal(fileFormatOf('Results.CSV'), 'csv');
  assert.equal(fileFormatOf('league.xlsx'), 'xlsx');
  assert.equal(fileFormatOf('old.xls'), null);
  assert.equal(fileFormatOf('notes'), null);
});

test('an .xlsx workbook’s first sheet reads as the rows a Sheet’s CSV would give', async () => {
  const styles = `<styleSheet><numFmts count="2"><numFmt numFmtId="164" formatCode="hh:mm"/><numFmt numFmtId="165" formatCode="&quot;Day &quot;0"/></numFmts>
    <cellXfs count="5"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="9"/></cellXfs></styleSheet>`;
  const bytes = await workbook(
    `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>Note</t></is></c></row>
     <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>0.30000000000000004</v></c><c r="C2" t="b"><v>1</v></c></row>
     <row r="4" spans="1:4"><c r="A4" s="1"><v>46332</v></c><c r="B4" s="2"><v>0.8125</v></c><c r="C4" s="3"><v>7</v></c><c r="D4" s="4"><v>0.25</v></c></row>
     <row r="5"><c r="A5" t="str"><f>A1</f><v>Team &amp; co</v></c><c r="B5"/></row>
     <row r="6"><c r="A6"/></row>`,
    { shared: ['<t>Team</t>', '<r><t>Sc</t></r><r><t xml:space="preserve">ore</t></r><rPh><t>x</t></rPh>', '<t>Line_x000D_\nTwo</t>'], styles },
  );
  const read = await parseXlsx(bytes);
  assert.equal(read.ok, true);
  assert.deepEqual(read.rows, [
    ['Team', 'Score', '', 'Note'],
    ['Line\nTwo', '0.3', 'TRUE', ''],
    ['', '', '', ''],
    ['2026-11-06', '19:30', '7', '25%'],
    ['Team & co', '', '', ''],
  ]);
  // The 1904 date system, which old Mac workbooks use.
  const mac = await parseXlsx(await workbook('<row r="1"><c r="A1" s="1"><v>44870</v></c></row>', { styles, date1904: true }));
  assert.deepEqual(mac.rows, [['2026-11-06']]);
});

test('a workbook whose XML has single quotes reads as the same rows, in both date systems', async () => {
  const styles = '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>';
  const rows = '<row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="3"><c r="B3" t="inlineStr"><is><t>Alex "Al" Moon</t></is></c><c r="C3" s="1"><v>44870</v></c></row>';
  for (const date1904 of [false, true]) {
    const [double, single] = await Promise.all([false, true].map(async (singleQuotes) => parseXlsx(await workbook(rows, { shared: ['<t>Name</t>'], styles, date1904, singleQuotes }))));
    assert.deepEqual(single, double);
    assert.deepEqual(single.rows, [['Name', '', ''], ['', '', ''], ['', 'Alex "Al" Moon', date1904 ? '2026-11-06' : '2022-11-05']]);
  }
});

test('a quote of the other kind in the name of a sheet is part of the name', async () => {
  const zip = await JSZip.loadAsync(await workbook('<row r="1"><c r="A1" t="inlineStr"><is><t>results</t></is></c></row>'));
  const names = (await zip.file('xl/workbook.xml').async('string')).replace('name="Results"', 'name="Coach\'s list"').replace('name="Other"', `name='The "A" team'`);
  zip.file('xl/workbook.xml', names);
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  assert.deepEqual((await parseXlsx(bytes, "Coach's list")).rows, [['results']]);
  assert.deepEqual((await parseXlsx(bytes, 'The "A" team')).rows, [['wrong sheet']]);
});

test('something that is not a workbook says so', async () => {
  const read = await parseXlsx(new TextEncoder().encode('Team,Score\n'));
  assert.equal(read.ok, false);
  assert.match(read.error, /Excel workbook/);
});

// ── The source in the shared model ────────────────────────────────────────────

test('a file’s rows match fields as a Sheet’s do, under its own `file.<id>.` paths', async () => {
  assert.equal(sourcePrefix('f1', 'file'), 'file.f1');
  assert.equal(isSourcePath('f1', 'file.f1.values.Home'), true);
  assert.equal(sourceIdOf('file.f1.lines'), 'f1');
  const source = { id: 'f1', kind: 'file', label: 'scores.xlsx', config: { name: 'scores.xlsx', format: 'xlsx', shape: 'values' } };
  assert.equal(fillsFields(source), true);
  assert.equal(sourceKindWord(source), 'File');

  const rows = (await parseXlsx(await workbook('<row r="1"><c r="A1" t="inlineStr"><is><t>Home</t></is></c><c r="B1"><v>3</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Away</t></is></c><c r="B2"><v>1</v></c></row>'))).rows;
  const offers = offeredValues('f1', 'values', sheetContent('values', rows), 'file');
  assert.deepEqual(offers.map((o) => [o.path, o.sample]), [['file.f1.values.Home', '3'], ['file.f1.values.Away', '1']]);
  const fields = [{ key: 'f0', label: 'Home', kind: 'number' }, { key: 'f1', label: 'Away', kind: 'number' }];
  const mapping = proposeMapping(fields, offers, {}, () => null, () => true);
  assert.deepEqual(mapping.map((r) => [r.fieldId, r.path]), [['f0', 'file.f1.values.Home'], ['f1', 'file.f1.values.Away']]);
});

// ── The reader ────────────────────────────────────────────────────────────────

function reader(handle, { format = 'csv', shape = 'lines', paths = ['file.f1.lines'], have = () => handle, clock = fakeClock(), leases = new Map(), tab = 'tab-1', file = { name: handle?.name ?? 'a.csv', format }, project } = {}) {
  const r = { clock, writes: [], statuses: [] };
  r.reader = createFileReader({
    key: 'prod:f1',
    sourceId: 'f1',
    tab,
    world: 'local',
    shape,
    file,
    handle: async () => have(),
    project,
    io: {
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      fetch: async () => {
        throw new Error('a file source never fetches');
      },
      readLease: (key) => (leases.has(key) ? structuredClone(leases.get(key)) : null),
      writeLease: (key, lease) => leases.set(key, structuredClone(lease)),
    },
    connected: () => new Set(paths),
    paused: () => false,
    write: async (patch) => {
      r.writes.push(patch);
      return true;
    },
    onStatus: (s) => r.statuses.push(s),
  });
  r.status = () => r.statuses.at(-1);
  return r;
}

test('a changed lastModified yields one new revision; an unchanged file yields none and is not parsed again', async () => {
  const handle = fakeHandle('ticker.csv', 'First\nSecond\n');
  const r = reader(handle);
  await r.clock.advance(FILE_SETTLE_MS);
  assert.deepEqual(r.writes, [{ file: { f1: { lines: 'First\nSecond' } } }]);
  assert.equal(r.reader.parses(), 1);

  // Read every 5 s, the file untouched: looked at, never parsed or written again.
  await r.clock.advance(4 * SHEET_READ_MS);
  assert.equal(r.writes.length, 1);
  assert.equal(r.reader.parses(), 1);
  assert.ok(handle.opened >= 5);
  assert.equal(r.status().state, 'ok');

  // Saved with a new line: exactly one write at the next read, then quiet again.
  handle.save('First\nSecond\nThird\n');
  await r.clock.advance(SHEET_READ_MS);
  assert.deepEqual(r.writes.at(-1), { file: { f1: { lines: 'First\nSecond\nThird' } } });
  assert.equal(r.writes.length, 2);
  await r.clock.advance(3 * SHEET_READ_MS);
  assert.equal(r.writes.length, 2);
  assert.equal(r.reader.parses(), 2);

  // Saved again with the same content (Excel's Save): parsed, but nothing changed to write.
  handle.save('First\nSecond\nThird\n');
  await r.clock.advance(SHEET_READ_MS);
  assert.equal(r.writes.length, 2);
  assert.equal(r.reader.parses(), 3);
  r.reader.stop();
});

test('an .xlsx file is read by the same reader', async () => {
  const handle = fakeHandle('lines.xlsx', await workbook('<row r="1"><c r="A1" t="inlineStr"><is><t>Breaking</t></is></c></row>'));
  const r = reader(handle, { format: 'xlsx' });
  // Unzipping takes real turns of the event loop, not the fake clock's.
  const unzip = () => new Promise((resolve) => setTimeout(resolve, 50));
  await r.clock.advance(FILE_SETTLE_MS);
  await unzip();
  assert.deepEqual(r.writes, [{ file: { f1: { lines: 'Breaking' } } }]);
  handle.save(await workbook('<row r="1"><c r="A1" t="inlineStr"><is><t>Update</t></is></c></row>'));
  await r.clock.advance(SHEET_READ_MS);
  await unzip();
  assert.deepEqual(r.writes.at(-1), { file: { f1: { lines: 'Update' } } });
  r.reader.stop();
});

test('a file over 1 MB is refused and writes nothing; the list holds and goes stale', async () => {
  const handle = fakeHandle('big.csv', 'One\n');
  const r = reader(handle);
  await r.clock.advance(FILE_SETTLE_MS);
  assert.equal(r.writes.length, 1);
  handle.save('Two\n');
  handle.size = FILE_MAX_BYTES + 1;
  await r.clock.advance(SHEET_READ_MS);
  assert.equal(r.writes.length, 1);
  assert.equal(r.status().state, 'failing');
  assert.match(r.status().error, /larger than 1 MB/);
  await r.clock.advance(2 * SHEET_READ_MS);
  assert.equal(r.status().stale, true);
  // Back under the limit: read, written, fresh.
  handle.size = undefined;
  await r.clock.advance(SHEET_READ_MS);
  assert.deepEqual(r.writes.at(-1), { file: { f1: { lines: 'Two' } } });
  assert.equal(r.status().stale, false);
  r.reader.stop();
});

test('after a reload Chrome wants permission again: the read says so and writes nothing until it is allowed', async () => {
  const handle = fakeHandle('ticker.csv', 'One\n', { permission: 'prompt' });
  const r = reader(handle);
  await r.clock.advance(FILE_SETTLE_MS);
  assert.equal(r.writes.length, 0);
  assert.equal(handle.opened, 0);
  assert.equal(r.status().error, FILE_PERMISSION);
  assert.equal(fileAsk(r.status().error), 'allow');
  await handle.requestPermission({ mode: 'read' });
  r.reader.poke();
  await r.clock.advance(FILE_SETTLE_MS);
  assert.deepEqual(r.writes, [{ file: { f1: { lines: 'One' } } }]);
  assert.equal(r.status().state, 'ok');
  r.reader.stop();
});

test('a computer without the file, or a file gone from its folder, says so and keeps the values', async () => {
  let have = null;
  const handle = fakeHandle('ticker.csv', 'One\n');
  const r = reader(handle, { have: () => have });
  await r.clock.advance(FILE_SETTLE_MS);
  assert.equal(r.status().error, FILE_NOT_HERE);
  assert.equal(fileAsk(r.status().error), 'choose');
  have = handle;
  r.reader.poke();
  await r.clock.advance(FILE_SETTLE_MS);
  assert.equal(r.writes.length, 1);
  handle.missing = true;
  await r.clock.advance(SHEET_READ_MS + FILE_AWAY_MS);
  assert.match(r.status().error, /can’t find the file/);
  // Choosing it again under the same source keeps every connection.
  assert.equal(fileAsk(r.status().error), 'choose');
  assert.equal(r.writes.length, 1);
  r.reader.stop();
});

/** Have the next looks at the file fail, as `fails` names them; null is a look that finds it. */
function failNext(handle, fails) {
  const real = handle.getFile;
  handle.getFile = async () => {
    const name = fails.length > 0 ? fails.shift() : null;
    if (name) throw Object.assign(new Error('away'), { name });
    return real();
  };
}

test('a save that takes the file away for a moment says nothing, and the new content arrives once (#4595)', async () => {
  // Away as the page asks whether it can read, at the first look, between two looks and after the bytes.
  const GONE = 'NotFoundError';
  for (const looks of [[GONE], [null, GONE], [null, null, GONE], [null, null, null, GONE], [GONE, GONE, GONE, GONE, GONE], [null, 'NotReadableError', GONE], [null, GONE, null, GONE, null, GONE]]) {
    const handle = fakeHandle('ticker.csv', 'One\n');
    const leases = new Map();
    const r = reader(handle, { leases });
    await r.clock.advance(FILE_SETTLE_MS);
    handle.save('Two\n');
    failNext(handle, [...looks]);
    await r.clock.advance(2 * SHEET_READ_MS);
    assert.deepEqual(r.writes.map((w) => w.file.f1.lines), ['One', 'Two'], looks.join());
    assert.deepEqual([...new Set(r.statuses.map((s) => s.state))], ['ok'], looks.join());
    assert.equal(r.reader.holds(), true);
    r.reader.stop();
  }
});

test('a file that stays away is said to be gone after 2.5 seconds, goes stale as before, and is found again', async () => {
  const handle = fakeHandle('ticker.csv', 'One\n');
  const r = reader(handle);
  await r.clock.advance(FILE_SETTLE_MS);
  handle.missing = true;
  await r.clock.advance(SHEET_READ_MS - FILE_SETTLE_MS + FILE_AWAY_MS - 1);
  assert.equal(r.status().state, 'ok');
  await r.clock.advance(1);
  assert.equal(fileAsk(r.status().error), 'choose');
  assert.equal(r.reader.holds(), false, 'another computer may read it');
  // Not waited for again: the third miss comes two reads after the first look that missed.
  await r.clock.advance(2 * SHEET_READ_MS - FILE_AWAY_MS);
  assert.equal(r.status().stale, true);
  handle.missing = false;
  handle.save('Two\n');
  await r.clock.advance(SHEET_READ_MS + FILE_SETTLE_MS);
  assert.equal(r.status().state, 'ok');
  assert.deepEqual(r.writes.map((w) => w.file.f1.lines), ['One', 'Two']);
  // Found once, so the next save may take its moment again.
  handle.save('Three\n');
  failNext(handle, ['NotFoundError', 'NotFoundError']);
  const said = r.statuses.length;
  await r.clock.advance(SHEET_READ_MS + 3 * FILE_SETTLE_MS);
  assert.equal(r.statuses.slice(said).some((s) => s.state === 'failing'), false);
  assert.equal(r.writes.length, 3);
  r.reader.stop();
});

test('a file another program holds is waited for as long, and refusals that waiting cannot help are said at once', async () => {
  const handle = fakeHandle('ticker.csv', 'One\n');
  const waits = [];
  const look = fileRead({ handle: async () => handle, format: 'csv', wait: async (ms) => void waits.push(ms) });
  assert.equal((await look.read(signal())).ok, true);
  const away = async (name, count = 99) => {
    waits.length = 0;
    const real = handle.getFile;
    failNext(handle, Array(count).fill(name));
    const read = await look.read(signal());
    handle.getFile = real;
    return [read.ok ? 'ok' : read.error, waits.length];
  };
  // Three looks for it, and one for it to settle: it may be a new file.
  assert.deepEqual(await away('NotReadableError', 3), ['ok', 4]);
  assert.deepEqual(await away('NotReadableError'), ['can’t read the file just now', 5]);
  assert.deepEqual(await away('NotReadableError'), ['can’t read the file just now', 0]);
  assert.equal((await look.read(signal())).ok, true);
  assert.deepEqual(await away('NotAllowedError'), [FILE_PERMISSION, 0]);
  handle.size = FILE_MAX_BYTES + 1;
  assert.deepEqual(await away(null), ['the file is larger than 1 MB', 0]);
});

test('an empty file that was away must be found empty twice again before it clears', async () => {
  for (const away of ['a moment', 'reported']) {
    const handle = fakeHandle('ticker.csv', 'One\n');
    const r = reader(handle);
    await r.clock.advance(FILE_SETTLE_MS);
    handle.save('');
    await r.clock.advance(SHEET_READ_MS);
    assert.match(r.status().error, /the file is empty/);
    if (away === 'reported') {
      handle.missing = true;
      await r.clock.advance(SHEET_READ_MS + FILE_AWAY_MS);
      assert.match(r.status().error, /can’t find the file/);
      handle.missing = false;
      await r.clock.advance(SHEET_READ_MS - FILE_AWAY_MS + FILE_SETTLE_MS);
    } else {
      failNext(handle, ['NotFoundError']);
      await r.clock.advance(SHEET_READ_MS + 2 * FILE_SETTLE_MS);
    }
    assert.match(r.status().error, /the file is empty/, away);
    assert.equal(r.writes.length, 1, away);
    await r.clock.advance(SHEET_READ_MS);
    assert.equal(r.writes.length, 2, away);
    r.reader.stop();
  }
});

test('a gap at any point of a read ends what was known of the file, though its size and time are the same', async () => {
  // Each look of the read that would believe the empty file, and its bytes.
  for (const at of ['look', 'bytes', 'after']) {
    const handle = fakeHandle('ticker.csv', '');
    const look = fileRead({ handle: async () => handle, format: 'csv', wait: async () => {} });
    assert.equal((await look.read(signal())).ok, false);
    if (at === 'bytes') {
      const real = handle.getFile;
      handle.getFile = async () => {
        const file = await real();
        handle.getFile = real;
        return { ...file, arrayBuffer: async () => Promise.reject(Object.assign(new Error('away'), { name: 'NotFoundError' })) };
      };
    } else {
      // A new stamp means a second look, and one after the bytes.
      failNext(handle, at === 'look' ? ['NotFoundError'] : [null, null, 'NotFoundError']);
    }
    if (at === 'after') handle.lastModified += 1000;
    assert.equal((await look.read(signal())).ok, false, at);
    assert.equal((await look.read(signal())).ok, true, at);
  }
  // Another content under the same size and time, as on a drive that keeps coarse times.
  for (const at of [[null, null, 'NotFoundError'], ['NotFoundError']]) {
    const file = fakeHandle('ticker.csv', '0-0\n');
    const reads = fileRead({ handle: async () => file, format: 'csv', wait: async () => {} });
    if (at.length === 1) await reads.read(signal());
    const real = file.getFile;
    file.getFile = async () => {
      const name = at.shift();
      if (!name) return real();
      file.body = '1-0\n';
      throw Object.assign(new Error('away'), { name });
    };
    assert.deepEqual((await reads.read(signal())).rows, [['1-0']]);
  }
  // Away between the two looks: the new file has not settled yet.
  const swapped = fakeHandle('ticker.csv', '0-0\n');
  let settling = 0;
  const swap = fileRead({ handle: async () => swapped, format: 'csv', wait: async () => void (settling += 1) });
  failNext(swapped, [null, 'NotFoundError']);
  assert.equal((await swap.read(signal())).ok, true);
  assert.equal(settling, 3, 'one before the look that missed, one before it is found, one to settle');
  // Then written a row at a time: it is not taken half way, however small it starts beside the old one.
  for (const fails of [[null, 'NotFoundError'], [null, null, 'NotFoundError']]) {
    const slow = fakeHandle('ticker.csv', 'an old file that was longer\n');
    const rows = ['A\n', 'B\n', 'C\n', 'D\n', 'E\n'];
    let gone = false;
    const written = fileRead({ handle: async () => slow, format: 'csv', wait: async () => {
      if (gone && rows.length > 0) slow.save((slow.body.startsWith('an old') ? '' : slow.body) + rows.shift());
    } });
    const real = slow.getFile;
    slow.getFile = async () => {
      const name = fails.shift();
      if (!name) return real();
      gone = true;
      throw Object.assign(new Error('away'), { name });
    };
    assert.deepEqual((await written.read(signal())).rows, [['A'], ['B'], ['C'], ['D'], ['E']]);
  }
  // Known from the read before, its bytes refused once, then away: what comes back is not known.
  const busy = fakeHandle('ticker.csv', 'One\n');
  let looks = 0;
  const known = fileRead({ handle: async () => busy, format: 'csv', wait: async () => void (looks += 1) });
  const open = busy.getFile;
  let refuse = 99;
  busy.getFile = async () => {
    const file = await open();
    return refuse-- > 0 ? { ...file, arrayBuffer: async () => Promise.reject(new Error('changed')) } : file;
  };
  assert.equal((await known.read(signal())).ok, false);
  refuse = 1;
  failNext(busy, [null, null, 'NotFoundError']);
  looks = 0;
  assert.equal((await known.read(signal())).ok, true);
  assert.equal(looks, 3);
  // Gone while it settles, and back as it was: it settles again before it is used.
  const handle = fakeHandle('ticker.csv', 'One\n');
  let waits = 0;
  const look = fileRead({ handle: async () => handle, format: 'csv', wait: async () => void (waits += 1) });
  failNext(handle, [null, ...Array(6).fill('NotFoundError')]);
  assert.match((await look.read(signal())).error, /can’t find the file/);
  waits = 0;
  assert.equal((await look.read(signal())).ok, true);
  assert.equal(waits, 1);
  // Seen half written, then away as the page asks whether it can read.
  handle.save('Tw');
  const real = handle.getFile;
  handle.getFile = async () => ({ ...(await real()), arrayBuffer: async () => Promise.reject(new Error('changed')) });
  assert.equal((await look.read(signal())).ok, false);
  handle.getFile = real;
  failNext(handle, ['NotFoundError']);
  assert.equal(await look.canRead(signal()), null);
  waits = 0;
  assert.equal((await look.read(signal())).ok, true);
  assert.equal(waits, 1);
});

test('a file that is held for a moment, or gets smaller, is not taken half way through its new text', async () => {
  const old = 'An older and longer line of text\n';
  const steps = ['Fin', 'Final score', 'Final score 2', 'Final score 2-1\n'];
  // Locked for 200 ms, let go with the old text, then written a step each 400 ms, begun at any moment of a read.
  for (const name of ['NotReadableError', 'NotFoundError']) {
    for (let start = SHEET_READ_MS - 1_000; start < 2 * SHEET_READ_MS; start += 100) {
      const handle = fakeHandle('ticker.csv', old);
      const r = reader(handle);
      const real = handle.getFile;
      r.clock.setTimer(() => { handle.getFile = async () => { throw Object.assign(new Error('held'), { name }); }; }, start);
      r.clock.setTimer(() => { handle.getFile = real; }, start + 200);
      steps.forEach((text, i) => r.clock.setTimer(() => handle.save(text), start + 700 + 400 * i));
      await r.clock.advance(5 * SHEET_READ_MS);
      assert.deepEqual(r.writes.map((w) => w.file.f1.lines), [old.trim(), 'Final score 2-1'], `${name} at ${start}`);
      r.reader.stop();
    }
  }
  // One that goes up and down all the time goes on updating, over a folder that takes its time too.
  for (const [every, slow, sizes] of [[100, 30, [2, 1]], [450, 30, [2, 1]], [310, 100, [4, 1, 3, 1, 2]], [310, 100, [1, 2, 3, 4]]]) {
    const busy = fakeHandle('ticker.csv', 'A line\n');
    const r = reader(busy);
    const real = busy.getFile;
    busy.getFile = async () => {
      await new Promise((resolve) => r.clock.setTimer(resolve, slow));
      const file = await real();
      const at = busy.lastModified;
      return { ...file, arrayBuffer: async () => {
        await new Promise((resolve) => r.clock.setTimer(resolve, slow));
        if (busy.lastModified !== at) throw Object.assign(new Error('changed'), { name: 'NotReadableError' });
        return file.arrayBuffer();
      } };
    };
    let n = 0;
    const write = () => {
      busy.save(`${n} ${'x'.repeat(10 * sizes[n % sizes.length])}\n`);
      n += 1;
      r.clock.setTimer(write, every);
    };
    r.clock.setTimer(write, every);
    await r.clock.advance(60_000);
    assert.ok(!r.statuses.some((s) => s.stale) && r.writes.length > 10, `written every ${every} ms: ${r.writes.length} updates`);
    r.reader.stop();
  }
});

test('which text of a moving file is taken: a new one when it is written, one that goes up and down between two writes', async () => {
  // What stands in the file after each wait, null while it is away, and what is taken.
  for (const [texts, taken] of [
    [['aaaaaa', 'b', 'bb', 'bbb', 'bbb'], 'bbb'], // smaller: a new file
    [['aaaaaa', 'bbb', 'b', 'bb', 'bb'], 'b'], // smaller twice
    [['a', 'bbb', 'b', 'bb', 'bb'], 'b'], // smaller after it grew
    [['aa', 'bb', null, 'cc', 'ccc', 'ccc'], 'ccc'], // away, though it had stopped growing
    [['aaaa', 'bb', null, 'ccc', 'c', 'cc', 'cc'], 'cc'], // away, and what was seen before counts no more
    [['a', 'bb', null, 'ccc', 'c', 'cc', 'cc'], 'cc'],
  ]) {
    const handle = fakeHandle('ticker.csv', texts[0]);
    let waits = 0;
    const file = fileRead({ handle: async () => handle, format: 'csv', wait: async () => {
      const next = texts[Math.min((waits += 1), texts.length - 1)];
      handle.missing = next === null;
      if (next !== null && next !== handle.body) handle.save(next);
    } });
    assert.deepEqual((await file.read(signal())).rows, [[taken]], texts.join(' '));
  }
});

test('a page asks whether it can read a file without waiting for one that another program holds', async () => {
  const handle = fakeHandle('ticker.csv', 'One\n');
  handle.getFile = async () => { throw Object.assign(new Error('held'), { name: 'NotReadableError' }); };
  let waits = 0;
  assert.equal(await fileRead({ handle: async () => handle, format: 'csv', wait: async () => void (waits += 1) }).canRead(signal()), null);
  assert.equal(waits, 0);
});

test('a slow folder without the file says it is gone, not that it opens slowly, and a stop ends the wait', async () => {
  const handle = fakeHandle('ticker.csv', 'One\n');
  const r = reader(handle);
  await r.clock.advance(FILE_SETTLE_MS);
  handle.getFile = () => new Promise((_, reject) => void r.clock.setTimer(() => reject(Object.assign(new Error('gone'), { name: 'NotFoundError' })), 3000));
  await r.clock.advance(SHEET_READ_MS + 10_000);
  assert.match(r.status().error, /can’t find the file/);
  r.reader.stop();

  const other = fakeHandle('ticker.csv', 'One\n');
  const s = reader(other);
  await s.clock.advance(FILE_SETTLE_MS);
  other.missing = true;
  await s.clock.advance(SHEET_READ_MS);
  s.reader.stop();
  const said = s.statuses.length;
  await s.clock.advance(4 * SHEET_READ_MS);
  assert.equal(s.statuses.length, said);
  assert.equal(s.writes.length, 1);
});

test('a page that cannot read the file never holds the lease, so the page that can reads it', async () => {
  // Two pages sharing one lease, as two computers share a published production's row: the one
  // without the file opens first and must not keep the other from reading.
  const clock = fakeClock();
  const leases = new Map();
  const handle = fakeHandle('ticker.csv', 'One\n');
  const without = reader(null, { have: () => null, clock, leases, tab: 'laptop' });
  await clock.advance(0);
  assert.equal(without.status().error, FILE_NOT_HERE);
  assert.equal(without.status().reader, 'this');
  const held = () => [...leases.values()].some((l) => l.until > clock.now());
  assert.equal(held(), false, 'it keeps no lease');
  // Nothing reads: its reason counts as a miss, and the data goes stale after three.
  await clock.advance(2 * SHEET_READ_MS);
  assert.equal(without.status().stale, true);
  assert.equal(fileAsk(without.status().error), 'choose');
  const withFile = reader(handle, { clock, leases, tab: 'studio' });
  await clock.advance(SHEET_READ_MS);
  assert.deepEqual(withFile.writes, [{ file: { f1: { lines: 'One' } } }]);
  assert.equal(withFile.status().state, 'ok');
  handle.save('Two\n');
  await clock.advance(3 * SHEET_READ_MS);
  assert.deepEqual(withFile.writes.at(-1), { file: { f1: { lines: 'Two' } } });
  assert.equal(without.writes.length, 0);
  // The page without the file now shows the reading page's healthy status, with no button.
  assert.equal(without.status().reader, 'other');
  assert.equal(without.status().state, 'ok');
  assert.equal(without.status().stale, false);
  // A page that held the lease and then lost the file's permission lets it go.
  handle.permission = 'prompt';
  await clock.advance(SHEET_READ_MS);
  assert.equal(withFile.status().error, FILE_PERMISSION);
  assert.equal(held(), false, 'the lease was let go');
  // Now nothing reads: both pages count their misses and the data goes stale on each.
  await clock.advance(3 * SHEET_READ_MS);
  assert.equal(without.status().stale, true);
  assert.equal(withFile.status().stale, true);
  assert.equal(fileAsk(withFile.status().error), 'allow');
  without.reader.stop();
  withFile.reader.stop();
});

test('a workbook that unpacks past the limit is refused before it is inflated', async () => {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet r:id="rId1"/></sheets></workbook>');
  zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData/></worksheet>');
  zip.file('xl/sharedStrings.xml', `<sst><si><t>${'a'.repeat(21_000_000)}</t></si></sst>`);
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  assert.ok(bytes.byteLength < FILE_MAX_BYTES, 'small on disk');
  const read = await parseXlsx(bytes);
  assert.equal(read.ok, false);
  assert.match(read.error, /too large/);
});

test('a sparse workbook cannot grow into a grid past the cell limit', async () => {
  // A formatting-only cell far to the right sizes nothing.
  const styled = await parseXlsx(await workbook('<row r="1"><c r="XFD1" s="1"/></row><row r="3"><c r="A3" t="inlineStr"><is><t>Only</t></is></c></row>'));
  assert.deepEqual(styled.rows, [[''], [''], ['Only']]);
  // A value far right and another far down would fill 16,384 × 1,000 cells: refused.
  const spread = await parseXlsx(await workbook('<row r="1"><c r="XFD1" t="inlineStr"><is><t>x</t></is></c></row><row r="1000"><c r="A1000" t="inlineStr"><is><t>y</t></is></c></row>'));
  assert.equal(spread.ok, false);
  assert.match(spread.error, /too large/);
});

test('a file read that stalls past the timeout is a missed read, and reading carries on', async () => {
  const handle = fakeHandle('ticker.csv', 'One\n');
  const r = reader(handle);
  await r.clock.advance(FILE_SETTLE_MS);
  assert.equal(r.writes.length, 1);
  // The next save's text never arrives (a disk or a sync client that hangs).
  handle.save('Two\n');
  const getFile = handle.getFile;
  handle.getFile = async () => ({ ...(await getFile()), arrayBuffer: () => new Promise(() => {}) });
  await r.clock.advance(SHEET_READ_MS + 10_000);
  assert.equal(r.status().state, 'failing');
  assert.match(r.status().error, /did not open in time/);
  assert.equal(r.writes.length, 1);
  // The reader is not stuck on the stalled read: once the file answers, reading goes on.
  handle.getFile = getFile;
  await r.clock.advance(SHEET_READ_MS + 10_000);
  assert.deepEqual(r.writes.at(-1), { file: { f1: { lines: 'Two' } } });
  assert.equal(r.status().state, 'ok');
  r.reader.stop();
});

test('a file whose opening hangs (a network share, a cloud placeholder) goes stale and reading carries on', async () => {
  const handle = fakeHandle('ticker.csv', 'One\n');
  const r = reader(handle);
  await r.clock.advance(FILE_SETTLE_MS);
  assert.equal(r.writes.length, 1);
  const getFile = handle.getFile;
  handle.getFile = () => new Promise(() => {});
  // Each turn the check gives up at 10 s and tries again at once, a miss, as a Sheet read that
  // times out does: three make it stale at 30 s, on a Sheet's clock.
  await r.clock.advance(SHEET_READ_MS + 3 * 10_000);
  assert.equal(r.status().stale, true);
  assert.equal(r.status().state, 'failing');
  assert.equal(r.status().stale, true);
  assert.equal(r.writes.length, 1);
  handle.getFile = getFile;
  handle.save('Two\n');
  await r.clock.advance(SHEET_READ_MS + 10_000);
  assert.deepEqual(r.writes.at(-1), { file: { f1: { lines: 'Two' } } });
  assert.equal(r.status().stale, false);
  r.reader.stop();
});

test('the review reads a file once, through the reader’s own read', async () => {
  const handle = fakeHandle('a.csv', 'Name,Value\nHome,2\n');
  const read = await fileRead({ handle: async () => handle, format: 'csv' }).read(signal());
  assert.deepEqual(read, { ok: true, rows: [['Name', 'Value'], ['Home', '2']] });
});

// ── A bad moment never reaches air (issue #4059) ──────────────────────────────

const utf16 = (text, big = false) => {
  const b = Buffer.from(`\uFEFF${text}`, 'utf16le');
  return new Uint8Array(big ? b.swap16() : b);
};
const latin = (text) => new Uint8Array(Buffer.from(text, 'latin1'));

test('a name reads right in every usual encoding, and a cut last letter writes nothing', async () => {
  const csv = 'Name;Value\nHome;Järvinen\n';
  for (const [from, bytes] of Object.entries({ utf8: csv, marked: `\uFEFF${csv}`, utf16le: utf16(csv), utf16be: utf16(csv, true), windows1252: latin(csv) })) {
    const r = reader(fakeHandle('a.csv', bytes), { shape: 'values', paths: ['file.f1.values.Home'] });
    await r.clock.advance(FILE_SETTLE_MS);
    assert.deepEqual(r.writes, [{ file: { f1: { values: { Home: 'Järvinen' } } } }], from);
    r.reader.stop();
  }
  const whole = new TextEncoder().encode('One\nMiljä');
  const handle = fakeHandle('a.csv', whole.slice(0, -1));
  const r = reader(handle);
  await r.clock.advance(FILE_SETTLE_MS);
  assert.deepEqual(r.writes, []);
  assert.match(r.status().error, /middle of a letter/);
  handle.save(whole);
  await r.clock.advance(SHEET_READ_MS);
  assert.deepEqual(r.writes, [{ file: { f1: { lines: 'One\nMiljä' } } }]);
  r.reader.stop();
});

test('a file emptied and then written keeps the last value; one that stays empty clears its list', async () => {
  const handle = fakeHandle('ticker.csv', 'One\nTwo\n');
  const r = reader(handle);
  await r.clock.advance(FILE_SETTLE_MS);
  // Emptied when the read falls, written before it is looked at again.
  await r.clock.advance(SHEET_READ_MS - FILE_SETTLE_MS - 100);
  handle.save('');
  await r.clock.advance(300);
  handle.save('Three\n');
  await r.clock.advance(SHEET_READ_MS + 400);
  assert.deepEqual(r.writes.slice(1), [{ file: { f1: { lines: 'Three' } } }]);
  // Empty for a whole read, then written: held, then followed.
  handle.save('');
  await r.clock.advance(SHEET_READ_MS);
  assert.equal(r.writes.length, 2);
  assert.match(r.status().error, /the file is empty/);
  handle.save('Four\n');
  await r.clock.advance(SHEET_READ_MS);
  assert.deepEqual(r.writes.at(-1), { file: { f1: { lines: 'Four' } } });
  // Still empty at the next read: the operator emptied it.
  handle.save('');
  await r.clock.advance(SHEET_READ_MS);
  assert.equal(r.writes.length, 3);
  await r.clock.advance(SHEET_READ_MS);
  assert.deepEqual(r.writes.at(-1), { file: { f1: { lines: '' } } });
  assert.equal(r.status().state, 'empty');
  r.reader.stop();
});

test('a half-written file waits until it has settled', async () => {
  const handle = fakeHandle('ticker.csv', 'One\nTwo\nThree\n');
  const r = reader(handle);
  await r.clock.advance(FILE_SETTLE_MS);
  await r.clock.advance(SHEET_READ_MS - FILE_SETTLE_MS - 100);
  handle.save('Four\n');
  await r.clock.advance(300);
  handle.save('Four\nFive\nSix\n');
  await r.clock.advance(SHEET_READ_MS);
  assert.deepEqual(r.writes.slice(1), [{ file: { f1: { lines: 'Four\nFive\nSix' } } }]);
  r.reader.stop();
});

test('a file rewritten every 200 ms still updates, and one always caught mid-write says so', async () => {
  const handle = fakeHandle('clock.csv', 'Tick 0\n');
  const r = reader(handle);
  let on = true;
  let tick = 0;
  const rewrite = () => {
    if (!on) return;
    handle.save(`Tick ${(tick += 1)}\n`);
    r.clock.setTimer(rewrite, 200);
  };
  r.clock.setTimer(rewrite, 200);
  await r.clock.advance(4 * SHEET_READ_MS);
  assert.ok(r.writes.length >= 3, `${r.writes.length} writes`);
  assert.equal(r.status().state, 'ok');
  on = false;
  await r.clock.advance(2 * SHEET_READ_MS);
  assert.deepEqual(r.writes.at(-1), { file: { f1: { lines: `Tick ${tick}` } } });

  // Every look finds another size: nothing half written is used, and the line says why.
  const before = r.writes.length;
  const getFile = handle.getFile;
  handle.getFile = async () => {
    handle.save(`${handle.body}x`);
    return getFile();
  };
  await r.clock.advance(SHEET_READ_MS + 10_000);
  assert.equal(r.writes.length, before);
  assert.match(r.status().error, /still being written/);
  r.reader.stop();
});

/** Rows of a workbook: text, numbers, and cells with no value. */
const T = (ref, text) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
const ERR = (ref) => `<c r="${ref}" t="e"><f>1/0</f><v>#DIV/0!</v></c>`;
const UNSAVED = (ref, v = '') => `<c r="${ref}"><f>A1</f>${v}</c>`;
const row = (n, ...cells) => `<row r="${n}">${cells.join('')}</row>`;

test('an Excel error and a formula with no saved result have no value; a real blank is one', async () => {
  const read = await parseXlsx(await workbook(
    row(1, T('A1', 'Home'), ERR('B1')) + row(2, UNSAVED('A2'), UNSAVED('B2', '<v></v>'), UNSAVED('C2', '<v/>')) +
      row(3, T('A3', 'Away'), '<c r="B3" t="str"><f>A9</f><v></v></c>', '<c r="C3"><v></v></c>') + row(4, '<c r="A4"><f>1+1</f><v>2</v></c>')));
  assert.deepEqual(read.rows, [['Home'], [''], ['Away'], ['2']]);
  assert.deepEqual(read.noValue.map((c) => [c.row, c.col, c.why]), [[0, 1, '#DIV/0!'], [1, 0, 'no saved result'], [1, 1, 'no saved result'], [1, 2, 'no saved result']]);
  assert.equal(cellNames(read.noValue), 'B1 (#DIV/0!), A2 (no saved result), B2 (no saved result) and C2 (no saved result)');
  assert.equal(cellNames([...read.noValue, { row: 9, col: 27, why: '#N/A' }]), 'B1 (#DIV/0!), A2 (no saved result), B2 (no saved result) and 2 more');
  assert.equal(cellNames([{ row: 9, col: 27, why: '#N/A' }]), 'AB10 (#N/A)');
});

test('a cell without a value holds its field, and its list’s other rows go on updating', async () => {
  const unzip = () => new Promise((resolve) => setTimeout(resolve, 50));
  const good = await workbook(row(1, T('A1', 'Home'), '<c r="B1"><v>3</v></c>') + row(2, T('A2', 'Away'), '<c r="B2"><v>1</v></c>'));
  const handle = fakeHandle('score.xlsx', good);
  const r = reader(handle, { format: 'xlsx', shape: 'values', paths: ['file.f1.values.Home', 'file.f1.values.Away'] });
  const next = async (rows) => {
    handle.save(await workbook(rows));
    await r.clock.advance(SHEET_READ_MS);
    await unzip();
  };
  await r.clock.advance(FILE_SETTLE_MS);
  await unzip();
  assert.equal(r.writes.length, 1);
  await next(row(1, T('A1', 'Home'), ERR('B1')) + row(2, T('A2', 'Away'), UNSAVED('B2')));
  assert.equal(r.writes.length, 1);
  assert.deepEqual(r.status().problems, ['No value in B1 (#DIV/0!) and B2 (no saved result), so their fields keep what they have']);
  // A real blank clears its field, and only its field.
  await next(row(1, T('A1', 'Home'), ERR('B1')) + row(2, T('A2', 'Away'), '<c r="B2" t="str"><f>A9</f><v></v></c>'));
  assert.deepEqual(r.writes.slice(1), [{ file: { f1: { values: { Away: '' } } } }]);
  r.reader.stop();

  const lines = async (rows) => {
    const read = await parseXlsx(await workbook(rows));
    return sheetContent('lines', read.rows, read.noValue);
  };
  // The row left with nothing goes, so no blank line opens in the list.
  const some = await lines(row(1, T('A1', 'One')) + row(2, ERR('A2')) + row(3, T('A3', 'Three'), ERR('B3')));
  assert.deepEqual(some.leaves, { lines: 'One\nThree' });
  assert.deepEqual(some.problems, ['No value in A2 (#DIV/0!) and B3 (#DIV/0!), left out of the list']);
  // Nothing left at all is not an empty list.
  const none = await lines(row(1, ERR('A1')) + row(2, ERR('A2')));
  assert.deepEqual([none.leaves, none.empty, none.held], [{}, false, ['lines']]);
  // An error in a column the list never reads is nothing to it.
  const beside = await lines(row(1, T('A1', 'One'), T('B1', 'Two'), ERR('C1')));
  assert.deepEqual([beside.leaves, beside.problems], [{ lines: 'One\tTwo' }, []]);
  // A standings header that is lost never makes the first team the header.
  const table = await parseXlsx(await workbook(row(1, ERR('A1'), ERR('B1')) + row(2, T('A2', 'Ajax'), '<c r="B2"><v>9</v></c>')));
  assert.deepEqual(sheetContent('standings', table.rows, table.noValue).leaves, {});
  assert.deepEqual(offeredValues('f1', 'standings', sheetContent('standings', table.rows, table.noValue), 'file'), []);
});

test('a CSV cell that is exactly an Excel error word has no value; any other text with a # is text', async () => {
  const read = readCsvFile('Headline;#DIV/0!\n#N/A;" #NIMI? "\n\n#TYHJÄ!;7\n');
  assert.deepEqual(read.rows, [['Headline', ''], ['', ''], [''], ['', '7']]);
  assert.equal(cellNames(read.noValue), 'B1 (#DIV/0!), A2 (#N/A), B2 (#NIMI?) and A4 (#TYHJÄ!)');
  const text = [['#1 in Finland', '#Eurovision'], ['#VALUE! is an error', '#ref!'], ['#GOAL!', '#'], ['N/A', '# N/A']];
  assert.deepEqual(readCsvFile(text.map((r) => r.join(',')).join('\n')), { ok: true, rows: text });

  // The linked file, end to end: the field holds, the line names the cell, and the mended cell airs.
  const handle = fakeHandle('breaking.csv', 'f0,Hallitus sopuun\n');
  const r = reader(handle, { shape: 'values', paths: ['file.f1.values.f0'] });
  const next = async (body) => {
    handle.save(body);
    await r.clock.advance(SHEET_READ_MS);
  };
  await r.clock.advance(FILE_SETTLE_MS);
  assert.equal(r.writes.length, 1);
  await next('f0,#DIV/0!\n');
  assert.equal(r.writes.length, 1);
  assert.deepEqual(r.status().problems, ['No value in B1 (#DIV/0!), so its field keeps what it has']);
  await next('f0,#1 in Finland\n');
  assert.deepEqual(r.writes.at(-1), { file: { f1: { values: { f0: '#1 in Finland' } } } });
  r.reader.stop();

  // A ticker leaves the row out.
  const list = readCsvFile('One\n#REF!\nThree\n');
  assert.deepEqual(sheetContent('lines', list.rows, list.noValue).leaves, { lines: 'One\nThree' });
});

test('standings never show a team in the wrong place or a figure under the wrong heading', async () => {
  const board = async (rows) => {
    const read = await parseXlsx(await workbook(rows));
    return sheetContent('standings', read.rows, read.noValue).leaves;
  };
  const N = (ref, v) => `<c r="${ref}"><v>${v}</v></c>`;
  const head = row(1, T('A1', 'Team'), T('B1', 'P'), T('C1', 'Pts'));
  const ajax = row(2, T('A2', 'Ajax'), N('B2', 1), N('C2', 9));
  const all = { headers: 'P | Pts', rows: 'Ajax | 1 | 9\nPSV | 1 | 3' };
  assert.deepEqual(await board(head + ajax + row(3, T('A3', 'PSV'), N('B3', 1), N('C3', 3))), all);
  // A whole row lost between two teams would move the next one up a place; at the end it is only gone.
  assert.deepEqual(await board(head + ajax + row(3, ERR('A3'), ERR('B3'), ERR('C3')) + row(4, T('A4', 'PSV'), N('B4', 1), N('C4', 3))), {});
  assert.deepEqual(await board(head + ajax + row(3, T('A3', 'PSV'), N('B3', 1), N('C3', 3)) + row(4, ERR('A4'), ERR('B4'))), all);
  // A lost heading would move the others over the wrong figures.
  assert.deepEqual(await board(row(1, T('A1', 'Team'), ERR('B1'), T('C1', 'Pts')) + ajax), {});
  // One lost figure is an empty cell, and a cell beside or above the table is nothing to it.
  assert.deepEqual((await board(head + row(2, T('A2', 'Ajax'), ERR('B2'), N('C2', 9)))).rows, 'Ajax |  | 9');
  assert.deepEqual(await board(row(1, UNSAVED('H1')) + row(2, T('A2', 'Team'), T('B2', 'P')) + row(3, T('A3', 'Ajax'), N('B3', 1))), { headers: 'P', rows: 'Ajax | 1' });
});

test('a file written a row at a time is not taken half way, and an empty moment is believed only twice running', async () => {
  const all = Array.from({ length: 6 }, (_, i) => `Row ${i}\n`);
  const handle = fakeHandle('ticker.csv', all[0]);
  const r = reader(handle);
  let n = 1;
  const append = () => {
    handle.save(all.slice(0, (n += 1)).join(''));
    if (n < all.length) r.clock.setTimer(append, 400);
  };
  r.clock.setTimer(append, 300);
  await r.clock.advance(SHEET_READ_MS);
  assert.deepEqual(r.writes, [{ file: { f1: { lines: all.join('').trim() } } }]);

  // Empty, then content that cannot be used yet, then empty again: the first was not the second.
  await r.clock.advance(FILE_SETTLE_MS);
  const cut = new TextEncoder().encode('One\nMiljä').slice(0, -1);
  for (const body of ['', cut, '']) {
    handle.save(body);
    await r.clock.advance(SHEET_READ_MS);
    assert.equal(r.writes.length, 1);
  }
  await r.clock.advance(SHEET_READ_MS);
  assert.deepEqual(r.writes.at(-1), { file: { f1: { lines: '' } } });
  // Nor when the content between could not be read at all.
  handle.save('Back\n');
  await r.clock.advance(SHEET_READ_MS);
  const getFile = handle.getFile;
  const held = r.writes.length;
  handle.save('');
  await r.clock.advance(SHEET_READ_MS);
  handle.save('More\n');
  handle.getFile = async () => ({ ...(await getFile()), arrayBuffer: async () => Promise.reject(new Error('busy')) });
  await r.clock.advance(SHEET_READ_MS + 3_000);
  handle.getFile = getFile;
  handle.save('');
  await r.clock.advance(SHEET_READ_MS - 3_000);
  assert.equal(r.writes.length, held);
  r.reader.stop();
});

test('a list is never blanked, nor a credit moved, by cells without a value', async () => {
  const content = async (shape, rows) => {
    const read = await parseXlsx(await workbook(rows));
    return sheetContent(shape, read.rows, read.noValue);
  };
  // What is left has text, but nothing its graphic would draw: the list on air stays.
  const blanks = {
    schedule: row(1, T('A1', '20:00'), UNSAVED('B1')) + row(2, T('A2', '21:00'), UNSAVED('B2')),
    lines: row(1, ERR('A1'), T('C1', 'a note')) + row(2, ERR('A2'), T('C2', 'another')),
    standings: row(1, T('A1', 'Team'), T('B1', 'P')) + row(2, ERR('A2'), T('B2', '3')) + row(3, ERR('A3'), T('B3', '1')),
  };
  for (const [shape, rows] of Object.entries(blanks)) {
    const made = await content(shape, rows);
    assert.deepEqual([made.leaves, made.problems.length], [{}, 1], shape);
  }
  // One bad programme takes its row alone.
  assert.deepEqual((await content('schedule', row(1, T('A1', '20:00'), UNSAVED('B1')) + row(2, T('A2', '21:00'), T('B2', 'News')))).leaves, { lines: '21:00 | News' });
  // A name whose role is lost never joins the role above it.
  assert.deepEqual((await content('credits', row(1, T('A1', 'Director'), T('B1', 'Ann')) + row(2, ERR('A2'), T('B2', 'Bob')) + row(3, T('A3', 'Camera'), T('B3', 'Cy')))).leaves,
    { lines: 'Director | Ann\nCamera | Cy' });
  // Nor do the names under a lost role, or a ticker line whose label is lost.
  assert.deepEqual((await content('credits', row(1, T('A1', 'Director'), T('B1', 'Ann')) + row(2, ERR('A2'), T('B2', 'Bob')) + row(3, T('B3', 'Cy')) + row(4, T('A4', 'Camera'), T('B4', 'Di')))).leaves,
    { lines: 'Director | Ann\nCamera | Di' });
  assert.deepEqual((await content('lines', row(1, T('A1', 'SPORT'), T('B1', 'United win')) + row(2, ERR('A2'), T('B2', 'Rain tonight')))).leaves, { lines: 'SPORT\tUnited win\n\nRain tonight' });
  // Credits that lost every name keep the list, with a header row or without; one lost name does not.
  const nameless = (at) => row(at, T(`A${at}`, 'Director'), ERR(`B${at}`)) + row(at + 1, T(`A${at + 1}`, 'Producer'), UNSAVED(`B${at + 1}`));
  assert.deepEqual((await content('credits', nameless(1))).leaves, {});
  assert.deepEqual((await content('credits', row(1, T('A1', 'Role'), T('B1', 'Name')) + nameless(2))).leaves, {});
  assert.deepEqual((await content('credits', row(1, T('A1', 'Director'), ERR('B1')) + row(2, T('A2', 'Camera'), T('B2', 'Cy')))).leaves, { lines: 'Director:\nCamera | Cy' });
  // A last column lost whole is still the table's.
  assert.match((await content('credits', nameless(1))).problems[0], /B1 .* and B2/);
  assert.deepEqual((await content('standings', row(1, T('A1', 'Team'), T('B1', 'P'), ERR('C1')) + row(2, T('A2', 'Ajax'), T('B2', '3'), ERR('C2')))).leaves, {});
});

test('a very long list reads, with and without a cell that has no value', () => {
  const rows = Array.from({ length: 200_000 }, (_, i) => [`${i}`, 'x']);
  for (const shape of ['lines', 'schedule', 'standings', 'credits']) {
    assert.notEqual(Object.values(sheetContent(shape, rows).leaves)[0], '');
    assert.notEqual(Object.values(sheetContent(shape, rows, [{ row: 5, col: 1, why: '#N/A' }]).leaves)[0], '');
  }
});

test('a folder too slow for every look in one read is still read by the next', async () => {
  const handle = fakeHandle('ticker.csv', 'One\n');
  const r = reader(handle);
  const getFile = handle.getFile;
  handle.getFile = async () => {
    await new Promise((resolve) => r.clock.setTimer(resolve, 6_000));
    return getFile();
  };
  await r.clock.advance(60_000);
  assert.deepEqual(r.writes, [{ file: { f1: { lines: 'One' } } }]);
  assert.equal(r.status().state, 'ok');
  r.reader.stop();
});

// ── Choosing the sheet, and text files (docs/work-specs/file-and-excel-sources, phase 2) ─────────

/** A workbook of several sheets, each `{ name, cells, id?, state?, type? }`, `cells` as [ref, text]. */
async function sheetsBook(sheets) {
  const zip = new JSZip();
  const list = sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${s.id ?? i + 1}"${s.state ? ` state="${s.state}"` : ''} r:id="rId${s.id ?? i + 1}"/>`);
  const rels = sheets.map((s, i) => `<Relationship Id="rId${s.id ?? i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${s.type ?? 'worksheet'}" Target="worksheets/sheet${s.id ?? i + 1}.xml"/>`);
  zip.file('xl/workbook.xml', `<workbook><sheets>${list.join('')}</sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships>${rels.join('')}</Relationships>`);
  sheets.forEach((s, i) => {
    if (s.cells) zip.file(`xl/worksheets/sheet${s.id ?? i + 1}.xml`, `<worksheet><sheetData>${row(1, ...s.cells.map(([ref, text]) => T(ref, text)))}</sheetData></worksheet>`);
  });
  return zip.generateAsync({ type: 'uint8array' });
}
const NOTES = { name: 'Notes', id: 1, cells: [['A1', 'note']] };
const RESULTS = { name: 'Results &amp; more', id: 2, cells: [['A1', 'Ann']] };

test('a workbook offers its visible sheets, the first one read, and any other by its name', async () => {
  const bytes = await sheetsBook([
    { name: 'Chart', id: 5, type: 'chartsheet' },
    { name: 'Raw', id: 4, state: 'hidden', cells: [['A1', 'raw']] },
    NOTES,
    RESULTS,
    { name: 'Deep', id: 3, state: 'veryHidden', cells: [['A1', 'deep']] },
  ]);
  const sheets = ['Notes', 'Results & more'];
  assert.deepEqual(await parseXlsx(bytes, null), { ok: true, rows: [['note']], workbook: { sheets, sheet: 'Notes' } });
  assert.deepEqual(await parseXlsx(bytes, 'Results & more'), { ok: true, rows: [['Ann']], workbook: { sheets, sheet: 'Results & more' } });
  // Hiding the chosen sheet does not stop it.
  assert.deepEqual((await parseXlsx(bytes, 'Raw')).rows, [['raw']]);
  const gone = await parseXlsx(bytes, 'Teams');
  assert.equal(gone.ok, false);
  assert.match(gone.error, /can’t find the sheet “Teams”/);
  assert.deepEqual(gone.workbook.sheets, sheets);
  // A sheet whose cells are missing is never answered with another sheet's.
  assert.equal((await parseXlsx(await sheetsBook([NOTES, { name: 'Broken', id: 2 }]), 'Broken')).ok, false);
});

/** Unzipping takes real turns of the event loop, not the fake clock's. */
const unzip = () => new Promise((resolve) => setTimeout(resolve, 50));

test('a chosen sheet is followed by name when the workbook is written anew, and holds when it is gone', async () => {
  const handle = fakeHandle('scores.xlsx', await sheetsBook([NOTES, RESULTS]));
  const r = reader(handle, { file: fileChoice('scores.xlsx', 'xlsx', 'Results & more') });
  await r.clock.advance(FILE_SETTLE_MS);
  await unzip();
  assert.deepEqual(r.writes, [{ file: { f1: { lines: 'Ann' } } }]);
  // Another program writes it with the sheets in another order and under other numbers.
  handle.save(await sheetsBook([{ ...RESULTS, id: 1, cells: [['A1', 'Bo']] }, { ...NOTES, id: 2 }]));
  await r.clock.advance(SHEET_READ_MS + FILE_SETTLE_MS);
  await unzip();
  assert.deepEqual(r.writes.at(-1), { file: { f1: { lines: 'Bo' } } });
  for (const sheets of [[NOTES, { ...RESULTS, name: 'Final' }], [NOTES]]) {
    handle.save(await sheetsBook(sheets));
    await r.clock.advance(SHEET_READ_MS + FILE_SETTLE_MS);
    await unzip();
    assert.equal(r.writes.length, 2);
    assert.equal(r.status().state, 'failing');
    assert.match(r.status().error, /can’t find the sheet “Results & more”/);
    assert.match(r.status().fix, /choose another one/);
    assert.equal(fileAsk(r.status().error), null);
  }
  r.reader.stop();
});

test('a source saved before sheets could be chosen reads the first sheet and keeps its handle', async () => {
  const saved = { name: 'scores.xlsx', format: 'xlsx', shape: 'lines' };
  const handle = fakeHandle('scores.xlsx', await sheetsBook([{ ...NOTES, state: 'hidden' }, RESULTS]));
  const r = reader(handle, { file: saved });
  await r.clock.advance(FILE_SETTLE_MS);
  await unzip();
  assert.deepEqual(r.writes, [{ file: { f1: { lines: 'note' } } }]);
  r.reader.stop();
  assert.equal(fileHandleKey('f1', saved), 'f1');
  assert.equal(fileNameOf(saved), 'scores.xlsx');
  // A CSV is still recorded as before.
  assert.deepEqual(fileChoice('a.csv', 'csv'), { name: 'a.csv', format: 'csv' });
  assert.equal(fileHandleKey('f1', fileChoice('a.csv', 'csv')), 'f1');
});

test('a page opened before this finds no handle for a chosen sheet or a text file, and refuses every pick', async () => {
  // That page's own rules: the handle under the source's id, a pick by extension and by stored name.
  const oldFormat = (name) => (/\.(csv|tsv)$/i.test(name) ? 'csv' : /\.xlsx$/i.test(name) ? 'xlsx' : null);
  const takes = (config, picked) => oldFormat(picked) !== null && picked === config.name;
  for (const config of [fileChoice('scores.xlsx', 'xlsx', 'Results'), fileChoice('home_score.txt', 'text'), fileChoice('match.json', 'json')]) {
    const handles = new Map([[fileHandleKey('f1', config), fakeHandle(fileNameOf(config), 'x')]]);
    const old = reader(null, { file: { name: config.name, format: config.format }, have: () => handles.get('f1') ?? null });
    await old.clock.advance(3 * SHEET_READ_MS);
    assert.deepEqual(old.writes, []);
    assert.equal(old.status().error, FILE_NOT_HERE);
    old.reader.stop();
    assert.equal(takes(config, fileNameOf(config)), false);
    // No Windows file can be called what a chosen sheet's name holds.
    if (config.sheet) assert.match(config.name, />/);
  }
});

test('a text file fills a list line by line, or is one value named after the file', async () => {
  assert.equal(fileFormatOf('home_score.TXT'), 'text');
  const lines = fakeHandle('ticker.txt', 'First, with a comma\r\n"Quoted" words\r\nLast\r\n');
  const list = reader(lines, { file: fileChoice('ticker.txt', 'text') });
  await list.clock.advance(FILE_SETTLE_MS);
  assert.deepEqual(list.writes, [{ file: { f1: { lines: 'First, with a comma\n"Quoted" words\nLast' } } }]);
  list.reader.stop();

  const { rows } = readTextFile('3\r\n', 'home_score.txt', 'values');
  const offers = offeredValues('f1', 'values', sheetContent('values', rows), 'file');
  assert.deepEqual(offers.map((o) => [o.path, o.label, o.sample]), [['file.f1.values.home score', 'home score', '3']]);
  const fields = [{ key: 'f1', label: 'Home score' }, { key: 'f2', label: 'Away score' }];
  assert.deepEqual(proposeMapping(fields, offers, {}, () => false).map((m) => m.path), ['file.f1.values.home score', null]);
  // Excel saves text files too, with its error words: such a cell has no value here either.
  assert.deepEqual(sheetContent('values', readTextFile('#N/A\n', 'home_score.txt', 'values').rows, readTextFile('#N/A\n', 'home_score.txt', 'values').noValue).leaves, {});
  assert.deepEqual(readTextFile('Ann\t#N/A\n', 'table.txt', 'standings').rows, [['Ann', '']]);
  // Whatever the file is called or says, it is that one value.
  assert.deepEqual(sheetContent('values', readTextFile('value', 'field.txt', 'values').rows).leaves, { 'values.field': 'value' });
  assert.deepEqual(sheetContent('values', readTextFile('a\tb\nc\n\n', '7.txt', 'values').rows).leaves, { 'values.7 txt': 'a\tb\nc' });
});

// ── JSON files (docs/work-specs/file-and-excel-sources D3, AC-5, AC-6) ─────────

const MATCH = {
  match: { home: { name: 'HIFK', score: 2.5 }, away: { name: 'Tappara', score: 1 } },
  scorers: [
    { id: 'p1', name: 'Aino', team: 'HIFK' },
    { id: 'p2', name: 'Väinö', team: 'Tappara' },
  ],
};
const JSON_FIELDS = [
  { key: 'f0', label: 'Scorers' },
  { key: 'f1', label: 'Home score' },
  { key: 'f2', label: 'Away name' },
];

/** What the Connect review saves of MATCH for one graphic, from an address or from a file. */
function connectMatch(kind, { graphic = 'Board', bindings = {}, stored, columns = {}, formats } = {}) {
  const offers = jsonOffers('f1', MATCH, {}, kind);
  const adapters = { f0: 'lines' };
  const from = kind === 'file' ? { file: fileChoice('match.json', 'json') } : { endpoint: 'https://results.example/match' };
  const made = connectorPlan({
    graphic,
    bindings,
    source: { id: 'f1', label: 'Match', ...(stored ? { config: stored } : {}), ...from },
    rows: proposeConnector(JSON_FIELDS, offers, bindings[graphic] ?? {}, adapters, () => false, () => true),
    choices: {},
    collections: offers.collections,
    adapters,
    columns,
    formats,
  });
  assert.equal(made.error, undefined);
  return { ...made, offers };
}

const evaluate = (kind, made, payload = MATCH) =>
  projectJson({
    sourceId: 'f1',
    kind,
    payload,
    bindings: made.bindings,
    fieldsOf: () => null,
    registration: kind === 'file' ? readFileSettings(made.source.config) : readExternalRegistration(made.source),
  });

test('one JSON payload offers and writes the same from a file as from an address', () => {
  const asFile = (value) => JSON.parse(JSON.stringify(value).replaceAll('external.f1', 'file.f1'));
  const formats = { 'match.home.score': { kind: 'number', locale: 'fi-FI', decimals: 1 } };
  const address = connectMatch('external', { formats });
  const file = connectMatch('file', { formats });
  assert.deepEqual(file.offers, asFile(address.offers));
  assert.deepEqual(file.entries, asFile(address.entries));
  assert.deepEqual(evaluate('file', file), asFile(evaluate('external', address)));
  assert.deepEqual(evaluate('file', file).writes, { 'file.f1.match.away.name': 'Tappara', 'file.f1.match.home.score': '2,5', 'file.f1.scorers': 'Aino\nVäinö' });
  // The record names the file, and holds what an address's does.
  const settings = { ...address.source.config };
  delete settings.endpoint;
  assert.deepEqual(file.source, { id: 'f1', kind: 'file', label: 'Match', config: { name: 'match.json > JSON', file: 'match.json', format: 'json', shape: 'values', ...settings } });
  // A value gone from the file is marked for repair, as one gone from an address is.
  assert.deepEqual([...needsRepair(file.bindings.Board, 'f1', jsonOffers('f1', {}, {}, 'file'), {}, 'file')].sort(), ['f0', 'f1', 'f2']);
});

test('a second graphic on the same JSON file keeps its own columns, and the first keeps its format', () => {
  const format = { kind: 'number', locale: 'fi-FI', decimals: 1 };
  const first = connectMatch('file', { formats: { 'match.home.score': format } });
  const second = connectMatch('file', { graphic: 'Strap', bindings: first.bindings, stored: first.source.config });
  assert.equal(second.fence, JSON.stringify(first.source.config));
  assert.deepEqual(second.source.config.mapping.outputs['match.home.score'].format, format);
  assert.deepEqual(Object.keys(second.bindings), ['Board', 'Strap']);
  // Reconnected with nothing touched, the record is the same, in the same order.
  assert.equal(JSON.stringify(second.source.config), JSON.stringify(first.source.config));
  const offers = jsonOffers('f1', MATCH, {}, 'file');
  assert.deepEqual(columnsFor(offers.collections[0], 'lines', undefined, second.source.config.mapping.outputs.scorers), ['name']);
  assert.deepEqual(connectMatch('file', { graphic: 'Strap', bindings: second.bindings, stored: second.source.config, columns: { f0: ['team'] } }).source.config.mapping.outputs.scorers.columns, [{ from: 'team' }]);
});

test('a JSON file is followed; half-written, malformed, empty or too deep it writes nothing', async () => {
  const made = connectMatch('file');
  const handle = fakeHandle('match.json', JSON.stringify(MATCH));
  const paths = Object.values(made.bindings.Board);
  const r = reader(handle, { file: made.source.config, shape: 'values', paths, project: (payload) => evaluate('file', made, payload) });
  await r.clock.advance(FILE_SETTLE_MS);
  assert.deepEqual(r.writes, [{ file: { f1: { match: { home: { score: '2.5' }, away: { name: 'Tappara' } }, scorers: 'Aino\nVäinö' } } }]);
  assert.equal(r.status().state, 'ok');

  for (const [bad, says] of [
    [JSON.stringify(MATCH).slice(0, 60), /can’t read it as JSON/],
    ['Name;Value\nHome score;9\n', /can’t read it as JSON/],
    ['['.repeat(200_000) + ']'.repeat(200_000), /can’t read it as JSON/],
    ['', /the file is empty/],
  ]) {
    handle.save(bad);
    await r.clock.advance(3 * SHEET_READ_MS);
    assert.equal(r.writes.length, 1, bad.slice(0, 20));
    assert.match(r.status().error, says);
  }
  // A byte order mark, as Windows programs write one, is not part of the JSON.
  handle.save('\uFEFF' + JSON.stringify({ ...MATCH, match: { ...MATCH.match, home: { name: 'HIFK', score: 3 } } }));
  await r.clock.advance(SHEET_READ_MS + FILE_SETTLE_MS);
  assert.deepEqual(r.writes.at(-1), { file: { f1: { match: { home: { score: '3' } } } } });
  assert.equal(r.status().state, 'ok');
  // Valid JSON without a value holds that value, and the line names it.
  handle.save(JSON.stringify({ scorers: MATCH.scorers }));
  await r.clock.advance(SHEET_READ_MS + FILE_SETTLE_MS);
  assert.equal(r.writes.length, 2);
  assert.match(r.status().problems.join(), /match\.home\.score is not in the JSON/);
  r.reader.stop();
});

test('a JSON file set up by a later version is held read-only and writes nothing', () => {
  const made = connectMatch('file');
  assert.equal(externalReadOnly(made.source), false);
  for (const config of [{ ...made.source.config, v: 2 }, { ...made.source.config, mapping: { v: 2 } }]) {
    const later = { ...made, source: { ...made.source, config } };
    assert.equal(externalReadOnly(later.source), true);
    assert.deepEqual(evaluate('file', later).writes, {});
    assert.equal(evaluate('file', later).problems.length, 1);
  }
  // A file is never taken for a connector, which the source route writes for an agent.
  assert.equal(readExternalRegistration(made.source).ok, false);
});

test('a page from before JSON files looks for no handle of one, and takes none', () => {
  const config = fileChoice('match.json', 'json');
  assert.equal(fileFormatOf('match.JSON'), 'json');
  assert.equal(fileNameOf(config), 'match.json');
  // Where the page with sheets and text files looks, and the page before it.
  assert.ok(!['f1', 'f1:2'].includes(fileHandleKey('f1', config)));
  assert.match(config.name, />/);
});

test('one value from a text file holds while the file is written and clears once it stays empty', async () => {
  const handle = fakeHandle('home_score.txt', '3\n');
  const r = reader(handle, { shape: 'values', paths: ['file.f1.values.home score'], file: fileChoice('home_score.txt', 'text') });
  await r.clock.advance(FILE_SETTLE_MS);
  handle.save('');
  await r.clock.advance(SHEET_READ_MS + FILE_SETTLE_MS);
  assert.deepEqual(r.writes, [{ file: { f1: { values: { 'home score': '3' } } } }]);
  await r.clock.advance(SHEET_READ_MS + FILE_SETTLE_MS);
  assert.deepEqual(r.writes.at(-1), { file: { f1: { values: { 'home score': '' } } } });
  r.reader.stop();
});

test('a .tsv file’s cells are apart at its tabs, whatever else they hold', async () => {
  const text = 'a, b, c\t1\nd, e, f\t2\n';
  assert.deepEqual(parseCsvFile(text, 'names.tsv'), [['a, b, c', '1'], ['d, e, f', '2']]);
  // One without a tab reads as it always has.
  assert.deepEqual(parseCsvFile('Ann;1\nBo;2\n', 'names.tsv'), [['Ann', '1'], ['Bo', '2']]);
  // The reader goes by the file's name.
  const handle = fakeHandle('names.tsv', text);
  const read = await fileRead({ handle: async () => handle, format: 'csv', name: 'names.tsv', wait: async () => {} }).read(signal());
  assert.deepEqual(read.rows, [['a, b, c', '1'], ['d, e, f', '2']]);
});

// ── A file NoaCG Bridge reads ─────────────────────────────────────────────────

/** The Bridge's read route over a file the test changes (cli/src/playout/dataFile.ts). */
function fakeBridge(body) {
  const b = { body, modified: 1, running: true, problem: null, sent: 0, asked: [] };
  b.save = (text) => { b.body = text; b.modified += 1; };
  b.ask = async (route, ref, known) => {
    b.asked.push([route, ref]);
    if (!b.running) return { refused: { error: 'NoaCG Bridge is not running', fix: 'Start NoaCG Bridge to go on reading it.' } };
    if (b.problem) return { body: { problem: { code: b.problem, detail: 'a reason' } } };
    const bytes = Buffer.from(b.body);
    const file = { name: 'ticker.csv', size: bytes.length, modified: b.modified };
    if (known.size === file.size && known.modified === file.modified) return { body: { file } };
    b.sent += 1;
    return { body: { file, bytes: bytes.toString('base64') } };
  };
  return b;
}

test('through the Bridge a file is followed, held while the Bridge is stopped, and followed again; unchanged it sends no bytes (AC-8)', async () => {
  const bridge = fakeBridge('Järvi\n');
  const ref = { production: 'show-1', source: 'f1' };
  const r = reader(bridgeFileHandle(ref, 'ticker.csv', bridge.ask));
  await r.clock.advance(FILE_SETTLE_MS);
  assert.deepEqual(r.writes, [{ file: { f1: { lines: 'Järvi' } } }]);
  assert.deepEqual(bridge.asked[0], ['read', ref]);
  assert.equal(bridge.sent, 1);
  await r.clock.advance(3 * SHEET_READ_MS);
  assert.equal(bridge.sent, 1);
  assert.equal(r.status().state, 'ok');

  bridge.save('Järvi\nLahti\n');
  await r.clock.advance(SHEET_READ_MS + FILE_SETTLE_MS);
  assert.deepEqual(r.writes.at(-1), { file: { f1: { lines: 'Järvi\nLahti' } } });
  assert.equal(bridge.sent, 2);

  // A save in Excel, met half way.
  const { ask } = bridge;
  let missed = 0;
  const away = bridgeFileHandle(ref, 'ticker.csv', async (...a) => (missed++ < 2 ? { body: { problem: { code: 'missing', detail: 'a reason' } } } : ask(...a)));
  const once = await fileRead({ handle: async () => away, format: 'csv', wait: async () => {} }).read(signal());
  assert.deepEqual(once.rows, [['Järvi'], ['Lahti']]);

  // Away, or held, for a moment: another file with the same size and time is not taken for the old one.
  for (const code of ['missing', 'unreadable', 'not-chosen']) {
    const twin = fakeBridge('Kotka\n');
    const twinHandle = bridgeFileHandle(ref, 'ticker.csv', twin.ask);
    const back = fileRead({ handle: async () => twinHandle, format: 'csv', wait: async () => { twin.problem = null; } });
    assert.deepEqual((await back.read(signal())).rows, [['Kotka']]);
    twin.problem = code;
    twin.body = 'Vaasa\n';
    // Met as the page asks whether it can read, or as it reads.
    assert.equal((await back.canRead(signal())) === null, code !== 'not-chosen', code);
    twin.problem = null;
    assert.deepEqual((await back.read(signal())).rows, [['Vaasa']], code);
    twin.problem = code;
    twin.body = 'Turku\n';
    if (code === 'not-chosen') {
      assert.equal((await back.read(signal())).ok, false);
      twin.problem = null;
    }
    assert.deepEqual((await back.read(signal())).rows, [['Turku']], code);
  }
  // In the browser too, where nothing was chosen for a while.
  const files = [fakeHandle('ticker.csv', 'Kotka\n'), null, fakeHandle('ticker.csv', 'Vaasa\n')];
  const chosen = fileRead({ handle: async () => files[0], format: 'csv', wait: async () => {} });
  assert.deepEqual((await chosen.read(signal())).rows, [['Kotka']]);
  files.shift();
  assert.equal((await chosen.read(signal())).ok, false);
  files.shift();
  assert.deepEqual((await chosen.read(signal())).rows, [['Vaasa']]);
  // A slow folder says nothing of the file: no bytes are sent again.
  const slowly = fakeBridge('Kotka\n');
  const handle = bridgeFileHandle(ref, 'ticker.csv', slowly.ask);
  await handle.getFile();
  slowly.problem = 'slow';
  await assert.rejects(handle.getFile());
  slowly.problem = null;
  await handle.getFile();
  assert.equal(slowly.sent, 1);

  bridge.running = false;
  bridge.save('Oulu\n');
  await r.clock.advance(4 * SHEET_READ_MS);
  assert.equal(r.writes.length, 2);
  assert.equal(r.status().error, 'NoaCG Bridge is not running');
  assert.equal(r.status().fix, 'Start NoaCG Bridge to go on reading it.');
  assert.equal(r.status().stale, true);
  assert.equal(fileAsk(r.status().error), null);

  bridge.running = true;
  await r.clock.advance(SHEET_READ_MS + FILE_SETTLE_MS);
  assert.deepEqual(r.writes.at(-1), { file: { f1: { lines: 'Oulu' } } });
  assert.equal(r.status().state, 'ok');
  r.reader.stop();
});

test('what the Bridge says of a file reads as Chrome’s own answers do', async () => {
  const bridge = fakeBridge('a\n');
  const look = fileRead({ handle: async () => bridgeFileHandle({ production: 'p', source: 's' }, 'ticker.csv', bridge.ask), format: 'csv', wait: async () => {} });
  const signal = AbortSignal.timeout(5000);
  const says = async (problem) => {
    bridge.problem = problem;
    const read = await look.read(signal);
    assert.equal(read.ok, false);
    return [fileAsk(read.error), (await look.canRead(signal)) === null];
  };
  // Which click it wants, and whether this page is still the one to read it.
  assert.deepEqual(await says('not-chosen'), ['choose', false]);
  assert.deepEqual(await says('missing'), ['choose', false]);
  assert.deepEqual(await says('slow'), [null, false]);
  assert.deepEqual(await says('busy'), [null, true]);
  assert.deepEqual(await says('unreadable'), [null, true]);
  assert.deepEqual(await says('a-later-word'), [null, true]);
});

test('a starter workbook is read back exactly as it was written, and stays text (#2184)', async () => {
  const rows = [
    ['Name', 'Pts', 'Form', ...Array.from({ length: 24 }, (_, i) => `C${i + 4}`)],
    ['Järvinen & <Sons>', '007', '2-1', '=1+1'],
    ['  two  spaces ', '', 'line one\nline two', '1e5', 'Team_x0041_', '_x005F_x000a_'],
  ];
  const bytes = await xlsxFile(rows);
  const { rows: back } = await parseXlsx(bytes);
  const full = (r) => Array.from({ length: 27 }, (_, i) => r[i] ?? '');
  assert.deepEqual(back.map(full), rows.map(full));

  // Every cell and column is Excel's Text format (49), so a typed "3-2" is not made a date.
  const zip = await JSZip.loadAsync(bytes);
  const sheet = await zip.file('xl/worksheets/sheet1.xml').async('string');
  assert.match(sheet, /<c r="AA1" /);
  assert.equal((sheet.match(/<c /g) ?? []).length, (sheet.match(/ s="1"/g) ?? []).length);
  assert.equal((sheet.match(/<col /g) ?? []).length, 27);
  assert.equal((sheet.match(/ style="1"/g) ?? []).length, 27);
  assert.match(await zip.file('xl/styles.xml').async('string'), /<xf numFmtId="49"/);
  // Its numbers are text on purpose, so Excel is told not to mark them, typed ones included.
  assert.match(sheet, /<\/sheetData><ignoredErrors><ignoredError sqref="A1:AA1048576" twoDigitTextYear="1" numberStoredAsText="1"\/><\/ignoredErrors><\/worksheet>$/);

  // A control character would make the file unreadable; an empty graphic still gives a file.
  assert.deepEqual((await parseXlsx(await xlsxFile([['a\u0007b']]))).rows, [['ab']]);
  assert.deepEqual((await parseXlsx(await xlsxFile([]))).rows, []);
});

test('the cells of number fields are numbers in Excel, and everything reads back as it was written', async () => {
  const kinds = { name: 'text', score: 'number' };
  const written = { 'P 1': ['Serral', '3'], 'P 2': ['007', ''], 'P 3': ['2-1', '2.5'], 'P 4': ['4', '-1'], 'P 5': ['x', '007'], 'P 6': ['x', '10+'], 'P 7': ['x', '2-1'], 'P 8': ['x', '2,5'], 'P 9': ['x', '1234567890123456'] };
  const fields = Object.keys(written).flatMap((p) => ['name', 'score'].map((what) => ({ key: `${p} ${what}`, label: `${p}: ${what}`, kind: kinds[what], defaultValue: '' })));
  const values = Object.fromEntries(Object.entries(written).flatMap(([p, [name, score]]) => [[`${p} name`, name], [`${p} score`, score]]));
  const rows = dataSheetRows(fields, values);
  assert.deepEqual(rows[0], ['NoaCG table', 'Name', 'Score']);
  const bytes = await xlsxFile(rows, numberCells(fields));
  assert.deepEqual((await parseXlsx(bytes)).rows, rows);
  const zip = await JSZip.loadAsync(bytes);
  const sheet = await zip.file('xl/worksheets/sheet1.xml').async('string');
  // Excel marks a number that is typed into a text cell, whatever the file says of the marks. An empty
  // score has to be a number cell too, since that is where one is typed.
  assert.deepEqual([...sheet.matchAll(/<c r="(\w+)" s="2"(?:\/>|><v>([^<]*)<\/v>)/g)].map(([, name, v]) => [name, v]), [['C2', '3'], ['C3', undefined], ['C5', '-1']]);
  assert.match(await zip.file('xl/styles.xml').async('string'), /<cellXfs count="3">.*<xf numFmtId="0"[^>]*><alignment horizontal="left"\/><\/xf><\/cellXfs>/);
  // Without a table of its own, the values stand in the data template.
  const plain = [{ key: 'f0', label: 'Name', kind: 'text', defaultValue: '' }, { key: 'f1', label: 'Points', kind: 'number', defaultValue: 0 }];
  assert.deepEqual([...numberCells(plain)], ['2:2']);
  // A field with decimals stays text: a Finnish Excel makes a typed "2.1" a date.
  assert.deepEqual([...numberCells([{ ...plain[1], defaultValue: '2.5' }, { ...plain[1], step: 0.1 }])], []);
  // What Excel makes a date in such a cell never reaches the graphic.
  assert.equal(valueFor(plain[1], '2026-02-01'), null);
});
