// A FIELD THAT FOLLOWS A CSV FILE BESIDE THE GRAPHIC (#4324). A template says so in its head:
//   <meta name="noacg-data-file" content="results.csv" data-rows="f3" data-header="f4">
// and every HTML package gets this reader. The file is read when the page loads and at every Play and
// Update, so saving the spreadsheet and pressing Update is the whole job. Its rows go into the
// `data-rows` field, a row per line with its cells joined by " | "; its first row, the column names,
// goes into `data-header` when that is given, without the first one, as a table design takes them
// (control/contentFormats.ts). While the file can be read it wins over what is typed in
// those fields; a missing, locked or half-saved one leaves the last good rows, at first the field's
// own value.
//
// The reader is NoaCG's, not the template's: a template that opens files itself is refused by the
// bench (validation/templateBench.ts `unsafe-js-network`). It is its own script tag, stripped on
// import by its id. It reads over http (a relay, SPX), in OBS's local-file mode and in CasparCG,
// whose html producer turns off the rule that keeps a file:// page from its neighbours; a desktop
// browser on file:// keeps that rule, and shows the field's own value.
//
// ES5, for CasparCG 2.3's Chromium 71. The reading rules are those of model/csv.ts and
// model/decodeText.ts; scripts/data-file.test.mjs holds them together.

import type { SpxTemplate } from '../model/types';
import { dataFilesOf, type DataFile } from '../model/dataFile';

export const DATA_FILE_SCRIPT_ID = 'noacg-data-file';

/** The reader, as the body of a classic script. It goes right after the template's own JS, under
 *  every other script that wraps update(), so what it adds is never decoded as SPX's or CasparCG's. */
export function dataFileJs(files: DataFile[]): string {
  return `/* Reads the CSV file beside this graphic at load, Play and Update, and fills its field with it. */
(function () {
  var FILES = ${JSON.stringify(files).replace(/</g, '\\u003c')};
  var update = window.update, play = window.play;
  if (typeof update !== 'function') return;
  var held = {};

  function count(text, letters) { return (text.match(letters) || []).length; }
  // UTF-8, UTF-16 with its mark, or the Windows-1252 that Excel writes as plain CSV.
  function decode(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    var text = new TextDecoder('utf-8').decode(bytes);
    var broken = count(text, /\\uFFFD/g);
    return broken && broken > count(text, /[\\u0080-\\uFFFC]/g) ? new TextDecoder('windows-1252').decode(bytes) : text;
  }

  function split(text, separator) {
    var rows = [], row = [], cell = '', quoted = false;
    for (var i = 0; i < text.length; i++) {
      var c = text.charAt(i);
      if (quoted) {
        if (c !== '"') cell += c;
        else if (text.charAt(i + 1) === '"') { cell += '"'; i++; }
        else quoted = false;
      } else if (c === '"' && cell === '') quoted = true;
      else if (c === separator) { row.push(cell); cell = ''; }
      else if (c === '\\r' || c === '\\n') {
        if (c === '\\r' && text.charAt(i + 1) === '\\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    rows.open = quoted;
    return rows;
  }

  // The separator whose rows agree best on their width.
  function table(text) {
    var best = null, score = -1;
    [',', ';', '\\t'].forEach(function (separator) {
      var rows = split(text, separator), top = rows.slice(0, 20), width = top.length ? top[0].length : 0;
      var points = width < 2 ? 0 : top.filter(function (r) { return r.length === width; }).length * 100 + width;
      if (points > score) { score = points; best = rows; }
    });
    return best;
  }

  function line(row, width, first) {
    var cells = [];
    for (var i = first; i < width; i++) cells.push((row[i] || '').replace(/[\\s|]+/g, ' ').trim());
    return cells.join(' | ');
  }

  // The file's values, or null for one that is empty or still being written. \`settled\`: the same
  // bytes were there a moment ago, so a last row without its line end is how the file is.
  function values(source, text, settled) {
    var rows = table(text);
    if (rows.open) return null;
    var whole = settled || /[\\r\\n]$/.test(text);
    rows = rows.filter(function (r) { return r.some(function (c) { return c.trim() !== ''; }); });
    if (!rows.length || !whole) return null;
    var width = rows[0].length, out = {};
    if (source.header) out[source.header] = line(rows[0], width, 1);
    out[source.rows] = rows.slice(1).map(function (r) { return line(r, width, 0); }).join('\\n');
    return out;
  }

  function load(source, done) {
    var request = new XMLHttpRequest();
    var url = encodeURIComponent(source.file) + (/^http/.test(location.protocol) ? '?t=' + Date.now() : '');
    request.onload = function () {
      var bytes = request.response && (request.status === 200 || request.status === 0) ? new Uint8Array(request.response) : null;
      done(bytes && bytes.length ? decode(bytes) : null);
    };
    request.onerror = request.ontimeout = function () { done(null); };
    try {
      request.open('GET', url);
      request.responseType = 'arraybuffer';
      request.timeout = 5000;
      request.send();
    } catch (e) { done(null); }
  }

  // One read at a time per file; asked again meanwhile, it reads once more after this one.
  function follow(source) {
    var busy = false, again = false;
    function read(tries, last) {
      load(source, function (text) {
        var found = text === null ? null : values(source, text, text === last);
        if (!found && tries > 1) return setTimeout(function () { read(tries - 1, text); }, 300);
        busy = false;
        var changed = {}, any = false;
        for (var id in found) if (found[id] !== held[id]) { held[id] = changed[id] = found[id]; any = true; }
        if (any) update(JSON.stringify(changed));
        if (again) { again = false; start(); }
      });
    }
    function start() {
      if (busy) { again = true; return; }
      busy = true;
      read(4, null);
    }
    return start;
  }

  var readers = FILES.map(follow);
  function readAll() { readers.forEach(function (start) { start(); }); }

  window.update = function (data) {
    var fields = data;
    if (typeof data === 'string') {
      try { fields = JSON.parse(data); } catch (e) { fields = null; }
    }
    readAll();
    if (!fields || typeof fields !== 'object') return update.apply(this, arguments);
    var merged = {}, id;
    for (id in fields) merged[id] = fields[id];
    for (id in held) merged[id] = held[id];
    return update.call(this, typeof data === 'string' ? JSON.stringify(merged) : merged);
  };
  if (typeof play === 'function') window.play = function () { readAll(); return play.apply(this, arguments); };
  readAll();
})();`;
}

/** The reader as a script a single-file target runs first after the template's JS; none for a template that follows no file. */
export function dataFileScripts(template: Pick<SpxTemplate, 'html'>): { id: string; js: string }[] {
  const files = dataFilesOf(template.html);
  return files.length ? [{ id: DATA_FILE_SCRIPT_ID, js: dataFileJs(files) }] : [];
}
