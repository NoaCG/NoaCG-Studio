// guards: src/export/dataFile.ts, src/model/dataFile.ts
//
// A FIELD THAT FOLLOWS A CSV FILE BESIDE THE GRAPHIC (#4324). These run the reader a package carries,
// against a template's update() and a file that changes, goes missing and is caught half saved.

import test from 'node:test';
import assert from 'node:assert/strict';

import vm from 'node:vm';

import './lib/tsResolve.mjs';
const { dataFileJs, dataFileScripts } = await import('../src/export/dataFile.ts');
const { dataFilesOf, dataFileProblems } = await import('../src/model/dataFile.ts');
const { parseCsv } = await import('../src/model/csv.ts');
const { decodeText } = await import('../src/model/decodeText.ts');

const utf8 = (text) => new TextEncoder().encode(text);
const latin = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));

/** A loaded page: `disk.bytes` is the file now (null: missing), or `disk.reads` its next readings. */
function page(disk, { protocol = 'file:', files = [{ file: 'results.csv', rows: 'f3', header: 'f4' }], throwsFirst = false } = {}) {
  const shown = { f0: 'Results', f3: 'Sample | 1', f4: '' };
  const updates = [];
  const timers = [];
  const urls = [];
  const window = {
    update(data) { if (throwsFirst) { throwsFirst = false; throw Error('not ready'); } const fields = typeof data === 'string' ? JSON.parse(data) : data; updates.push(fields); Object.assign(shown, fields); },
    play() { shown.on = true; },
    noacgDispatch(_event, payload) { Object.assign(shown, payload); },
  };
  class XMLHttpRequest {
    open(_method, url, async = true) { urls.push(url); this.async = async; }
    overrideMimeType(type) { assert.match(type, /x-user-defined/); }
    send() {
      const bytes = disk.reads?.length ? disk.reads.shift() : disk.bytes;
      this.status = 0;
      // As a browser does: a read that is not waited for ends later.
      if (!bytes) { if (!this.async) throw Error('no file'); timers.push(() => this.onerror()); return; }
      this.status = protocol === 'file:' ? 0 : 200;
      if (!this.async) { this.responseText = Array.from(bytes, (b) => String.fromCharCode(b < 128 ? b : 0xf700 + b)).join(''); return; }
      this.response = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      timers.push(() => this.onload());
    }
  }
  vm.runInNewContext(dataFileJs(files), { window, XMLHttpRequest, TextDecoder, Uint8Array, console: { error() {} }, location: { protocol }, setTimeout: (fn) => timers.push(fn) });
  return { window, shown, updates, urls, wait: () => { while (timers.length) timers.shift()(); } };
}

test('the rows fill the field at load, and again at Update and Play', () => {
  const disk = { bytes: utf8('Name,Points\r\nAnna,10\r\nBen,8\r\n') };
  const { window, shown, wait } = page(disk);
  assert.deepEqual([shown.f4, shown.f3], ['Points', 'Anna | 10\nBen | 8']);

  disk.bytes = utf8('Name,Points\r\nBen,18\r\nAnna,10\r\n');
  window.update('{"f0":"Final","f3":"typed by hand"}');
  wait();
  assert.deepEqual([shown.f0, shown.f3], ['Final', 'Ben | 18\nAnna | 10']);

  disk.bytes = utf8('Name,Points\r\nCarl,20\r\n');
  window.play();
  wait();
  assert.deepEqual([shown.on, shown.f3], [true, 'Carl | 20']);
});

test('a machine event does not put a typed value over the file', () => {
  const { window, shown } = page({ bytes: utf8('Name\nAnna\n') }, { files: [{ file: 'winner.csv', rows: 'f3', header: '' }] });
  window.noacgDispatch('reveal', { f3: 'Sample', f0: 'Winner' });
  assert.deepEqual([shown.f3, shown.f0], ['Anna', 'Winner']);
});

test('an unchanged file updates nothing by itself', () => {
  const { window, updates, wait } = page({ bytes: utf8('Name,Points\nAnna,10\n') });
  window.play();
  wait();
  window.play();
  wait();
  assert.equal(updates.length, 1);
});

test('a missing file leaves the field as it is, and a lost one the last good rows', () => {
  const disk = { bytes: null };
  const { window, shown, wait } = page(disk);
  wait();
  window.update({ f3: 'Typed | 5' });
  wait();
  assert.equal(shown.f3, 'Typed | 5');

  disk.bytes = utf8('Name,Points\nAnna,10\n');
  window.play();
  wait();
  disk.bytes = null;
  window.update({ f3: 'Typed | 5' });
  wait();
  assert.equal(shown.f3, 'Anna | 10');
});

test('a half-saved file is read again, and never shown', () => {
  const disk = { bytes: utf8('Name,Points\nAnna,10\nBen,8\n') };
  const { window, shown, updates, wait } = page(disk);
  wait();
  // Caught empty, inside a row and after a whole row.
  disk.reads = [utf8(''), utf8('Name,Points\nAnna,1'), utf8('Name,Points\nAnna,12\n'), utf8('Name,Points\nAnna,12\nBen,8\n')];
  disk.bytes = utf8('Name,Points\nAnna,12\nBen,8\n');
  window.play();
  assert.equal(shown.f3, 'Anna | 10\nBen | 8');
  wait();
  assert.equal(shown.f3, 'Anna | 12\nBen | 8');
  assert.equal(updates.length, 2);

  // Cut for good inside a quoted cell or a letter: the last good rows stay.
  for (const cut of [utf8('Name,Points\n"Anna'), utf8('Name,Points\nÖhman,1\nBen,ö').slice(0, -1)]) {
    disk.bytes = cut;
    window.play();
    wait();
    assert.equal(shown.f3, 'Anna | 12\nBen | 8');
  }
});

test('a first reading without a line end is shown at once when its last row is whole, else once it stands still', () => {
  assert.equal(page({ bytes: utf8('Name,Points\nAnna,10') }).shown.f3, 'Anna | 10');
  const { shown, wait } = page({ bytes: utf8('Name,Points,Team\nAnna,10') });
  assert.equal(shown.f3, 'Sample | 1');
  wait();
  assert.equal(shown.f3, 'Anna | 10 | ');
});

test('a file with headings alone leaves what is there', () => {
  const disk = { bytes: utf8('Name,Points\n') };
  const { window, shown, wait } = page(disk);
  wait();
  assert.equal(shown.f3, 'Sample | 1');
  disk.bytes = utf8('Name,Points\nAnna,10\n');
  window.play();
  wait();
  disk.bytes = utf8('Name,Points\n');
  window.play();
  wait();
  assert.equal(shown.f3, 'Anna | 10');
});

test('a template that throws on the file\'s rows does not stop the reading', () => {
  const disk = { bytes: utf8('Name\nAnna\n') };
  const { window, shown, wait } = page(disk, { throwsFirst: true });
  wait();
  disk.bytes = utf8('Name\nBen\n');
  window.update({});
  wait();
  assert.equal(shown.f3, 'Ben');
});

test('it reads what spreadsheets write, as the studio does', () => {
  const texts = [
    'Name;Points\r\nÄijälä;1,5\r\nÖhman;2,5\r\n',
    'Name\tPoints\r\nAnna\t10\r\n',
    'Name,Quote\r\n"Smith, John","He said ""hi"""\r\n',
    'Name,Points,Team\r\nAnna,10\r\n\r\nBen,8,Reds\r\n',
    'Name\r\nAnna\r\nBen\r\n',
  ];
  for (const text of texts) {
    const encodings = [utf8(text), utf8(`\uFEFF${text}`), latin(text), new Uint8Array([0xff, 0xfe, ...new Uint8Array(Uint16Array.from(text, (c) => c.charCodeAt(0)).buffer)])];
    for (const bytes of encodings) {
      const studio = parseCsv(decodeText(bytes));
      const { shown } = page({ bytes });
      assert.equal(shown.f4, studio.header.slice(1).join(' | '));
      assert.equal(shown.f3, studio.rows.map((r) => r.join(' | ')).join('\n'));
    }
  }
});

test('over http every read asks for the file as it is now', () => {
  const { urls } = page({ bytes: utf8('A,B\n1,2\n') }, { protocol: 'http:', files: [{ file: 'results.csv', rows: 'f3', header: '' }] });
  assert.match(urls[0], /^results\.csv\?t=\d+$/);
});

test('a template says which file, and a wrong name is told', () => {
  const html = '<head><!-- <meta name="noacg-data-file" content="old.csv" data-rows="f1"> --><meta name="noacg-data-file" content="results.csv" data-rows="f3"></head>';
  assert.deepEqual(dataFilesOf(html), [{ file: 'results.csv', rows: 'f3', header: '' }]);
  assert.equal(dataFileScripts({ html })[0].id, 'noacg-data-file');
  assert.deepEqual(dataFileScripts({ html: '<head></head>' }), []);
  const fields = [{ field: 'f3' }];
  assert.deepEqual(dataFileProblems({ html, fields, settings: {} }), []);
  assert.equal(dataFileProblems({ html, fields, settings: { dataformat: 'xml' } }).length, 1);
  assert.equal(dataFileProblems({ html: html.replace('results.csv', 'my results.csv'), fields, settings: {} }).length, 1);
  const wrong = '<meta name="noacg-data-file" content="../data/results.xlsx" data-rows="f9" data-header="f8">';
  assert.equal(dataFileProblems({ html: wrong, fields, settings: {} }).length, 3);
});
