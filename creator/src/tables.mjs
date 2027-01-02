// Spreadsheets as a source for graphics. A table is read as NoaCG Studio reads it, kept as a CSV file
// in the project, and a graphic's fields take their values from one of its rows or from all of them.
// Nothing here writes: src/workbench.mjs does, as steps that can be undone.
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { checkGraphicSheet, FILE_MAX_BYTES, fileFormatOf, fillList, graphicDataSheet, graphicDataSheetFile, graphicListFormat, parseCsvFile, parseJsonTable, parseSheetLink, parseXlsx, readGraphicSheet, readSheet, serializeCsv, SHEET_TIMEOUT_MS, xlsxFile } from './shared/studio.mjs';
import { fieldsOf } from './handedit.mjs';

const norm = (text) => String(text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const filled = (cells) => cells.some((cell) => cell.trim() !== '');

const letters = (col) => (col < 26 ? '' : letters(Math.floor(col / 26) - 1)) + String.fromCharCode(65 + (col % 26));
/** The name that a spreadsheet gives a cell: B3. */
export const cellName = (row, col) => `${letters(col)}${row + 1}`;

/** The rows with something in them. A cell with an error in it reads as empty, so `broken` tells where those are:
 *  what depends on one is not known, and that is no reason to empty a graphic. */
function usable({ rows, noValue = [] }) {
  const all = rows.map((cells, row) => ({ cells, errors: noValue.filter((one) => one.row === row) })).filter(({ cells, errors }) => errors.length || filled(cells));
  const cells = all.flatMap(({ errors }, row) => errors.map((one) => ({ row, col: one.col, at: cellName(one.row, one.col) })));
  return { rows: rows.filter(filled), ...(cells.length && { broken: { rows: all.map((one) => one.cells), cells } }) };
}

/** Whether two readings differ when something else stands in the broken cells.
 *  @param {{ rows: string[][], cells: { row: number, col: number }[] }} [broken]
 *  @param {(rows: string[][]) => Promise<Record<string, unknown>>|Record<string, unknown>} read what the rows give, by name
 *  @returns {Promise<string[]>} the names that depend on one of them */
async function unknownIn(broken, read) {
  if (!broken) return [];
  const [one, ...others] = await Promise.all(['', '7', '8'].map((word) => read(broken.rows.map((cells, row) => {
    const at = broken.cells.filter((cell) => cell.row === row).map(({ col }) => col);
    return at.length ? Array.from({ length: Math.max(cells.length, ...at.map((col) => col + 1)) }, (_, col) => (at.includes(col) ? word : cells[col] ?? '')) : cells;
  }))));
  const names = new Set([one, ...others].flatMap((values) => Object.keys(values)));
  return [...names].filter((name) => others.some((values) => JSON.stringify(values[name]) !== JSON.stringify(one[name])));
}

/** Whether what a graphic takes from a table depends on a cell with an error in it.
 *  @param {string[][]} [before] the earlier reading, which tells where its row went */
export async function isUnknown({ broken }, about, link, before = broken?.rows) {
  if (!broken) return false;
  if (link.row && !link.row.cells) {
    const { column, who } = link.row;
    const under = () => broken.cells.some(({ row, col }) => row === 0 || [column, who?.column].some((name) => name && columnOf(broken.rows, name) === col));
    try {
      const { row, was } = followedRow(before, broken.rows, about, link);
      // The name can stand under the error, so it is not known whether it was corrected.
      if (who && was && under()) return true;
      link = { ...link, row };
    } catch { if (who) return under(); }
  }
  const place = placeOf(broken.rows, link.row);
  const own = ({ row }) => place < 0 || row === 0 || row === place;
  const tried = (read) => (rows) => { try { return read(rows); } catch (error) { return { error: error.message }; } };
  // A row is read only when all rows can be: a menu refuses the word that is tried in the row of another graphic.
  // So the other rows count only for what comes from the whole table.
  const format = graphicListFormat(about);
  const whole = link.lists || link.cells || format;
  // The name that is looked for can be under the error itself, and no word that is tried brings it back.
  const { column, cells: marked } = link.row ?? {};
  const key = broken.rows[0].findIndex((name) => norm(name) === norm(column));
  const hides = ({ row, col }) => row === 0 || link.cells || format || (marked ? marked.every((cell, at) => broken.cells.some((one) => one.row === row && one.col === at) || cell === (broken.rows[row][at] ?? '')) : col === key);
  if (broken.cells.some(hides)) try { valuesFrom(broken.rows, about, link); } catch { return true; }
  const found = await Promise.all([
    unknownIn({ ...broken, cells: broken.cells.filter(own) }, tried((rows) => valuesFrom(rows, about, link))),
    whole ? unknownIn({ ...broken, cells: broken.cells.filter((cell) => !own(cell)) }, tried((rows) => fill(rows, about, link).values)) : [],
  ]);
  return found.flat().length > 0;
}

export const isTable = (name) => ['csv', 'xlsx'].includes(fileFormatOf(name)) || /\.json$/i.test(name);

/** @returns {{ sheetId: string, gid: string|null }|null} when the whole text is a link to a Google Sheet */
export function sheetLink(text) {
  if (/\s/.test(text.trim())) return null;
  return parseSheetLink(text).link ?? null;
}

/** Studio's own reading stops at 1 MB, so Creator does too: a larger table could not go there. */
const TOO_LARGE = `This table is larger than ${FILE_MAX_BYTES / 1e6} MB. Keep the rows of this show in it.`;

/** The bytes of a spreadsheet, or a plain reason why they cannot be read now. */
export async function bytesOf(file) {
  const name = path.basename(file);
  const stat = await fs.stat(file).catch(() => { throw new Error(`${name} is not where it was. Add it again.`); });
  if (stat.size > FILE_MAX_BYTES) throw new Error(TOO_LARGE);
  return fs.readFile(file).catch(() => { throw new Error(`${name} cannot be read now. Close it in the other program and try again.`); });
}

function plainRows(name, bytes) {
  if (!/\.json$/i.test(name)) return parseCsvFile(csvText(bytes), name);
  const { header, rows, error } = parseJsonTable(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  if (error) throw new Error(`${name} is not a table. A table in JSON is a list of rows with the same names in each.`);
  return [header, ...rows];
}

/** The sheet of a set's Excel file with the values of all its graphics. */
const SET = 'NoaCG';

/** All sheets in an Excel file's own list, in its order, with the ones that nobody sees. */
async function listedIn(bytes) {
  const book = await (await JSZip.loadAsync(bytes)).file('xl/workbook.xml').async('string');
  return (book.match(/<(?:\w+:)?sheet\b[^>]*/g) ?? []).map((one) => ({ hidden: /\bstate\s*=\s*["'](very)?hidden["']/i.test(one) }));
}

/** One sheet of an Excel file, or its first one when no name is given. The only sheet of a file is still
 *  the one when its name changes, for as long as it is the only one.
 *  @returns {Promise<{ rows: string[][], tab?: string, only?: boolean }>} with the name that the sheet has now */
async function sheetOf(name, bytes, { tab, only }) {
  const read = await parseXlsx(bytes, tab);
  if (read.ok) return { rows: read.rows, noValue: read.noValue, tab, only: only && (await listedIn(bytes)).length === 1 };
  if (tab !== undefined && /find the sheet/.test(read.error)) {
    if (only) {
      const now = await parseXlsx(bytes, null);
      if (now.ok && (await listedIn(bytes)).length === 1) return { rows: now.rows, noValue: now.noValue, tab: now.workbook.sheet, only };
    }
    throw new Error(`${name} has no sheet "${tab}" any more. Give the sheet that name again, or add the file again.`);
  }
  throw new Error(`${tab === undefined || only ? name : `${name}, ${tab}`}: ${read.error}. ${read.fix}`);
}

/** The sheets that a person sees in an Excel file. */
async function sheetsIn(name, bytes) {
  const read = await parseXlsx(bytes, null);
  const sheets = read.workbook?.sheets ?? [];
  if (!sheets.length) return [{ first: true }];
  // A hidden sheet can come before the first one that a person sees.
  const all = await listedIn(bytes);
  return sheets.map((tab, i) => ({ tab, only: all.length === 1, first: i === 0 && !all[0].hidden }));
}

/**
 * The tables in a file. All come from one reading of it, so that they belong together.
 * @param {string} file
 * @param {{ tab?: string, only?: boolean }[]} [wanted] these sheets, instead of all that a person sees. One
 *   without a name is the first sheet: so it was for every table before Creator read the others
 * @returns {Promise<{ file: string, name: string, rows?: string[][], problem?: string, blank?: boolean, tab?: string, only?: boolean, first?: boolean }[]>}
 *   the first of the rows names the columns; one that cannot be used has a `problem` in their place
 */
export async function readTables(file, wanted) {
  const name = path.basename(file);
  const bytes = await bytesOf(file);
  const book = fileFormatOf(name) === 'xlsx';
  // The Excel file of a set shows its own pages first. What NoaCG reads is on this one.
  const own = !wanted && book ? await parseXlsx(bytes, SET) : null;
  if (own?.ok && isSetSheet(own.rows)) return [{ file: name, name, tab: SET, ...usable(own) }];
  const all = wanted ?? (book ? await sheetsIn(name, bytes) : [{ first: true }]);
  return Promise.all(all.map(async (one) => {
    const about = { ...one, file: name, name: one.tab === undefined || one.only ? name : `${name}, ${one.tab}` };
    try {
      const read = book ? await sheetOf(name, bytes, one) : { rows: plainRows(name, bytes) };
      const { rows, broken } = usable(read);
      const { noValue: _, ...sheet } = read;
      return rows.length < 2 ? { ...about, problem: noRows(about.name), blank: !rows.length } : { ...about, ...sheet, rows, ...(broken && { broken }) };
    } catch (error) { return { ...about, problem: error.message }; }
  }));
}

const noRows = (name) => `${name} has no rows under its first row.`;

/** Excel writes "CSV" in the old Windows letters when it is not told otherwise. */
function csvText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

async function fromSheet(link, request) {
  let name = null;
  const read = await readSheet(async (url, { signal }) => {
    const answer = await request(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    const said = /filename\*=UTF-8''([^;]+)/i.exec(answer.headers.get('content-disposition') ?? '')?.[1];
    try { name = said && decodeURIComponent(said).replace(/\.csv$/i, ''); } catch { /* a name is only a help */ }
    return { ok: answer.ok, status: answer.status, text: async () => {
      const parts = [];
      let size = 0;
      for await (const part of answer.body ?? []) {
        size += part.length;
        if (size > FILE_MAX_BYTES) throw Object.assign(new Error('too large'), { code: 'too_large' });
        parts.push(part);
      }
      return Buffer.concat(parts).toString('utf8');
    } };
  }, link, AbortSignal.timeout(SHEET_TIMEOUT_MS));
  if (!read.ok) throw new Error(`Google Sheet: ${read.error}. ${read.fix}`);
  return { name: name || 'Google Sheet', rows: read.rows, noValue: read.noValue };
}

/** @param {{ file: string, tab?: string, only?: boolean }|{ sheet: object }} source
 *  @returns {Promise<{ name: string, rows: string[][], broken?: object, tab?: string, only?: boolean }>} the first row names the columns */
export async function readTable(source, request = fetch) {
  if (!source.sheet) {
    const [{ name, rows, broken, problem, tab, only }] = await readTables(source.file, [{ tab: source.tab, only: source.only }]);
    if (problem) throw new Error(problem);
    return { name, rows, ...(broken && { broken }), ...(tab !== undefined && { tab, only }) };
  }
  const { name, ...read } = await fromSheet(source.sheet, request);
  const { rows, broken } = usable(read);
  if (rows.length < 2) throw new Error(noRows(name));
  return { name, rows, ...(broken && { broken }) };
}

// ── One spreadsheet for all values of a graphic ──
// Its rows and columns come from the titles of the fields, and "Connect data" in Studio reads the same file.

/** So many boxes are easier to fill in a spreadsheet. */
const MANY = 7;
const templateOf = ({ type, fields, template }) => ({ type, fields, js: template.js });

/** Whether a graphic has so many values that a spreadsheet helps. */
export const manyValues = (about) => Boolean(graphicListFormat(about)) || about.fields.filter(({ ftype }) => ['textfield', 'textarea', 'number', 'dropdown', 'checkbox'].includes(ftype)).length >= MANY;

/** The rows of the spreadsheet, with the values that the graphic has now. */
export const valueRows = (about) => graphicDataSheet(templateOf(about)).rows;

/** The same as an Excel file, in which the cells of number fields are numbers and all others text. */
export const valueFile = (about) => graphicDataSheetFile(templateOf(about));

/** Whether a table is such a spreadsheet, of whichever graphic. */
export const isValueSheet = ([[first]]) => /^NoaCG (table|values)$/i.test(String(first).trim());

/** Whether a table can be the one that fills all graphics of a set: a name and a value in each row. */
export const isSetSheet = ([header]) => ['name', 'value'].every((one, at) => norm(header?.[at]) === one);

/** What every field takes from a spreadsheet that somebody filled in.
 *  @returns {Promise<{ values: Record<string, string>, missing: string[], problems: string[] }>} */
export async function sheetValues(about, { name, rows, broken }) {
  const check = (rows) => checkGraphicSheet(templateOf(about), new File([toCsv(rows)], 'values.csv'));
  const read = await check(rows);
  if (!read.ok) throw new Error(`${name}: ${read.error}`);
  const unknown = await unknownIn(broken, async (rows) => Object.fromEntries(((await check(rows)).fields ?? []).map(({ field, value, problem }) => [field, [value, problem]])));
  const known = read.fields.filter(({ field }) => !unknown.includes(field));
  return {
    values: Object.fromEntries(known.filter(({ value }) => value !== null).map(({ field, value }) => [field, value])),
    unknown,
    missing: read.missing,
    problems: [...read.problems, ...known.filter(({ problem }) => problem).map(({ label, problem }) => `${label}: ${problem}`)],
  };
}

/** An Excel file with these rows, in which every cell is text. */
export { xlsxFile };

export const toCsv = ([header, ...rows]) => serializeCsv(header, rows);
export const fromCsv = (text) => parseCsvFile(text).filter(filled);

/** What has to be known of a graphic to fill it. */
export async function graphicAbout(folder, entry) {
  const text = async (...name) => fs.readFile(path.join(folder, ...name), 'utf8').catch(() => '');
  const names = await fs.readdir(folder);
  const manifest = names.find((name) => name.endsWith('.ograf.json'));
  let type = 'blank';
  try { type = JSON.parse(await text(manifest)).v_noacg.type; } catch { /* not checked yet */ }
  const pictures = await fs.readdir(path.join(folder, 'images')).catch(() => []);
  return { type, fields: fieldsOf(await text(entry)), template: { js: await text('js', 'template.js') }, assets: pictures.map((name) => ({ path: `images/${name}` })) };
}

/** Whether the columns of a newer table have all names of the ones before. */
export const sameColumns = (before, after) => before.some((name) => name.trim()) && before.every((name) => !name.trim() || after.some((one) => norm(one) === norm(name)));

const cellOf = (row, at) => (row[at] ?? '').trim();
const columnOf = (rows, name) => rows[0].findIndex((one) => norm(one) === norm(name));
/** Where a word stands in a column, in any case of its letters. */
const placesOf = (rows, at, word) => rows.flatMap((row, i) => (i > 0 && at >= 0 && norm(row[at]) === norm(word) ? [i] : []));

const NUMBERED = /^(id|key|code|nro|no\.?|nr\.?|#)$/i;
/** Headings of a person's name, and of what several rows can share. */
const PERSON = /^((full |player'?s? |driver'?s? )?name|player|athlete|driver|rider|competitor|contestant|participant|candidate|speaker|artist|(koko )?nimi|pelaaja|urheilija|kuljettaja|kilpailija|ehdokas|puhuja|artisti|namn|spelare|idrottare|förare|kandidat|talare)$/i;
const GROUP = /^(team|club|country|nation|nationality|city|joukkue|seura|maa|kaupunki|lag|klubb|förening|land|stad)$/i;

/** Whether the numbers of a column can be places in an order: none is larger than there are rows. "T3" is a shared third place. */
function isPlace(rows, at) {
  const cells = at < 0 ? [] : rows.slice(1).map((row) => cellOf(row, at)).filter(Boolean);
  return cells.length > 0 && cells.every((cell) => { const [, n] = /^[T=]?(\d+)[.)=]?$/i.exec(cell) ?? []; return n && Number(n) <= rows.length - 1; });
}

/** The columns that can tell the rows apart.
 *  @param {string[]} labels what the person reads for each row when choosing one
 *  @returns {{ key: number, names: number[] }} `key`: one that says so, or the first where every cell differs.
 *   `names`: those that hold names, the best first */
function columnsOf([header, ...rows], labels = []) {
  const once = header.map((_, at) => at).filter((at) => header[at].trim() && header.filter((name) => norm(name) === norm(header[at])).length === 1);
  const cells = (at) => rows.map((row) => cellOf(row, at));
  const apart = (at) => { const all = cells(at); return all.every(Boolean) && new Set(all.map(norm)).size === all.length; };
  const all = once.filter(apart);
  const key = all.find((at) => NUMBERED.test(header[at].trim())) ?? all[0] ?? -1;
  const words = once.filter((at) => { const full = cells(at).filter(Boolean); return full.filter((cell) => /^\p{L}/u.test(cell)).length > full.length / 2; });
  const is = (kind) => (at) => kind.test(header[at].trim());
  const alone = words.filter(apart);
  const read = alone.filter((at) => labels.length === rows.length && cells(at).every((cell, i) => cell === labels[i]));
  // A person's name can be there twice. Of any other column the cells have to differ, or it does not tell who it is.
  return { key, names: [...new Set([...words.filter(is(PERSON)), ...read.filter((at) => !is(GROUP)(at)), ...alone.filter(is(GROUP)), ...alone])] };
}

/** Which row a graphic shows, so that it is found again when rows moved. A number can be a rank, which another one
 *  has the next day. So the name in the row counts, and it stands beside the number as `who`. */
function markOf(rows, at, columns) {
  const { key, names: [best] } = columns;
  const value = (column) => ({ column: rows[0][column], value: cellOf(rows[at], column) });
  const who = best !== undefined && cellOf(rows[at], best) && placesOf(rows, best, cellOf(rows[at], best)).length === 1 ? value(best) : null;
  const numbered = key >= 0 && NUMBERED.test(rows[0][key].trim());
  if (who) return numbered && key !== best ? { ...value(key), who } : who;
  // Two of one name: neither a place in the order nor their points tell which of them is meant.
  return numbered && !isPlace(rows, key) ? value(key) : key < 0 || best !== undefined ? { cells: rows[at] } : value(key);
}

/** @returns {number} the place of the marked row, or -1 when no row or more than one fits */
export function placeOf(rows, mark) {
  if (!mark || mark.twice) return -1;
  const column = columnOf(rows, mark.column);
  const fits = rows.flatMap((row, at) => ((mark.cells ? JSON.stringify(row) === JSON.stringify(mark.cells) : at > 0 && column >= 0 && cellOf(row, column) === mark.value) ? [at] : []));
  if (fits.length !== 1 || (mark.who && norm(rows[fits[0]][columnOf(rows, mark.who.column)]) !== norm(mark.who.value))) return -1;
  return fits[0];
}

/** What a connection means, to know whether an agent gave the graphic another row since. */
export const meantBy = ({ row, cells, columns }) => JSON.stringify([row?.column, row?.value, row?.who?.value, row?.cells, cells, columns]);

/** What a table gave a graphic, or gave it last when nothing was taken since.
 *  @returns {Record<string, string>|undefined} */
export function gave(rows, about, link) {
  const { last, of } = link;
  // For another row than the one it was taken from, nobody knows: the graphic never took the table before.
  if (last && of) return of === meantBy(link) ? last : undefined;
  // Without `of` an earlier Creator kept it.
  try { return valuesFrom(rows, about, link); } catch { return last; }
}

/** The name in the row that a connection without one means, by the table or as it was when the graphic last took something. */
export function nameIn(rows, about, { row, ...link }) {
  if (!row || row.cells || row.who || row.from) return row?.from ?? null;
  try { return fill(rows, about, link).rows.find(({ place }) => place === placeOf(rows, row))?.name ?? null; } catch { return null; }
}
const namesUnder = (rows, about, link) => { try { return fill(rows, about, link).rows.find(({ name }) => name)?.name.column; } catch { return undefined; } };

/**
 * The row that a graphic shows in a newer reading of its table: the same person, also when another one has the number now.
 * @param {boolean} [other] whether the person gave the graphic another table
 * @returns {{ row?: object, was?: string, now?: string, there?: boolean }} `row` is the mark in the newer table. When another name
 *   stands in it, `was` and `now` say so, and `there` whether the earlier one is still in the table
 */
export function followedRow(before, after, about, link, other = false) {
  const { row } = link;
  if (!row || row.cells) return { row };
  // A graphic that only lists the table, or names its cells, has no row of its own.
  try { if (!Object.keys(fill(after, about, link).rows[0]?.values ?? {}).length) return { row }; } catch { return { row }; /* what is wrong is said when it is filled */ }
  const stood = placeOf(before, row);
  const who = row.who ?? (norm(namesUnder(before, about, link) ?? namesUnder(after, about, link)) === norm(row.column) ? row : null);
  if (!who) {
    // An agent wrote it, or an earlier Creator. It can mean whoever is first, so it holds.
    const from = nameIn(before, about, link);
    const { from: _, ...same } = row;
    const [is, at] = [placeOf(after, row), from ? columnOf(after, from.column) : -1];
    if (is < 0 || at < 0 || norm(after[is][at]) === norm(from.value)) return { row: same };
    return { row: same, was: from.value, now: cellOf(after[is], at) || 'nobody', there: placesOf(after, at, from.value).length > 0 };
  }
  const name = columnOf(after, who.column);
  const own = placesOf(after, name, who.value);
  const key = row.who ? columnOf(after, row.column) : -1;
  const was = row.who ? columnOf(before, row.column) : -1;
  const place = (isPlace(after, key) || isPlace(before, was)) && !(Number(row.value) >= Math.max(before.length, after.length));
  // A number that is no place in the order, such as the one on a shirt, belongs to one person.
  const numbered = key >= 0 && !place ? own.filter((at) => cellOf(after[at], key) === row.value) : [];
  const found = (at) => {
    const mark = { column: who.column, value: cellOf(after[at], name) };
    const value = key < 0 ? '' : cellOf(after[at], key);
    return { row: value && placesOf(after, key, value).length === 1 ? { column: row.column, value, who: mark } : mark };
  };
  if (numbered.length === 1) return found(numbered[0]);
  // Two of one name, now or before: the one that is left can be the other one.
  if (own.length > 1 || (own.length && (row.twice || placesOf(before, columnOf(before, who.column), who.value).length > 1))) throw Object.assign(gone(row), { twice: true });
  // With another number than before it is the same person only if both stood together until now.
  if (own.length) { if (key < 0 || place || stood > 0) return found(own[0]); throw gone(row); }
  const [at] = placesOf(after, key, row.value);
  // One row, such as the match of today, is that row also the next day. In another table it is, when it has the number.
  if (after.length === 2 && ((other && at === 1) || (stood > 0 && before.length === 2)) && name >= 0) return { row: fill(after, about, link).rows[0]?.mark ?? row, was: who.value, now: cellOf(after[1], name) || 'nobody', there: false };
  // A name that is new in the table, beside the number of the earlier one, was corrected. Any other belongs to somebody else.
  // A place in the order goes to the next one, so there the rest of the row has to be the same too. "Lee" is surely "Lee Taylor".
  const now = at === undefined || name < 0 ? '' : cellOf(after[at], name);
  const rest = (rows, one) => JSON.stringify(rows[one].filter((_, col) => col !== columnOf(rows, who.column)));
  const isLonger = (one) => [norm(one), norm(who.value)].some((name, i, both) => name && both[1 - i].startsWith(`${name} `));
  const longer = isLonger(now) && (!place || (stood > 0 && after.filter((cells, i) => i > 0 && isLonger(cells[name])).length === 1));
  if (now && !placesOf(before, columnOf(before, who.column), now).length && (longer || (stood > 0 && (!place || rest(after, at) === rest(before, stood))))) return { ...found(at), was: who.value, now, there: false };
  throw gone(row);
}

const gone = (row) => new Error(`"${row?.who?.value ?? row?.value ?? 'The chosen row'}" is not one row of the table any more. Choose a row again.`);

const LINE = /\{([^{}]+)\}/g;

/** The rows of a table as one text, each in the form of `line`: "{Team} | {Points}". */
function asLines([header, ...rows], line) {
  const at = (name) => header.findIndex((one) => norm(one) === norm(name));
  const missing = [...line.matchAll(LINE)].find(([, name]) => at(name) < 0);
  if (missing) throw new Error(`The table has no column "${missing[1]}" any more.`);
  return rows.map((row) => line.replace(LINE, (_, name) => (row[at(name)] ?? '').replace(/\s*\n\s*/g, ' ').trim())).join('\n');
}

/** The first cell of a row that has something in it, where such a sheet has its names. */
const nameAt = (row) => row.findIndex((cell) => cell.trim());
/** The names in a sheet that has a value beside each of them, instead of names over its columns. */
export const namesIn = (rows) => rows.filter((row) => nameAt(row) >= 0).map((row) => norm(row[nameAt(row)]));
/** Whether each name that a graphic takes a value from is there once. */
export const hasNames = (names, { cells = {} }) => Object.values(cells).every((name) => names.filter((one) => one === norm(name)).length === 1);

function beside(rows, name) {
  const fits = rows.filter((row) => nameAt(row) >= 0 && norm(row[nameAt(row)]) === norm(name));
  if (fits.length !== 1) throw new Error(fits.length ? `The table has "${name}" more than once.` : `The table has no "${name}" any more.`);
  return (fits[0][nameAt(fits[0]) + 1] ?? '').trim();
}

/** The fields that take a value beside a name, read as the cells of a row are: a menu, a color or a number too. */
function cellsOf(rows, { fields, assets }, cells) {
  const table = [fields.map(({ field }) => field), fields.map(({ field }) => beside(rows, cells[field]))];
  // Without anything to read there is nothing to refuse either.
  if (!table[1].some(Boolean)) return Object.fromEntries(fields.filter(({ ftype }) => ['textfield', 'textarea', 'number', 'filelist'].includes(ftype)).map(({ field }) => [field, '']));
  const read = readGraphicSheet(table, { fields: fields.map((one) => ({ ...one, title: one.field })), assets });
  if (!read.ok) throw new Error(fields.reduce((text, { field, title }) => text.replace(`: ${field} cannot`, () => `: ${title} cannot`), read.error).replace(/^Row 2: /, ''));
  return read.cues[0].values;
}

/**
 * What a table gives a graphic.
 * @param {string[][]} rows
 * @param {Awaited<ReturnType<typeof graphicAbout>>} about
 * @param {{ columns?: Record<string, string>, lists?: Record<string, string>, cells?: Record<string, string> }} link
 * @returns {{ values: Record<string, string>, rows: { label: string, mark: object, name: { column: string, value: string }|null, values: Record<string, string> }[] }}
 *   `values` come from the whole table, and each of `rows` adds those of one row. `name`: who or what the row is about
 */
export function fill(rows, about, link = {}) {
  const besides = about.fields.filter(({ field }) => link.cells?.[field] !== undefined);
  if (besides.length) {
    const values = cellsOf(rows, { ...about, fields: besides }, link.cells);
    // The first row of such a sheet is a heading or a value, and names no columns. So no other field is guessed.
    if (!link.columns && !link.lists && !link.row) return { values, rows: [] };
    let rest;
    try { rest = fill(rows, { ...about, fields: about.fields.filter((one) => !besides.includes(one)) }, { ...link, cells: undefined }); } catch (error) {
      // A row that was left from another table, where no other field finds a column.
      if (link.columns || link.lists) throw error;
      return { values, rows: [] };
    }
    return { ...rest, values: { ...rest.values, ...values } };
  }
  const format = graphicListFormat(about);
  if (format) {
    const { values, rows: lines } = fillList(format, rows);
    const wrong = lines.find((line) => line.problem);
    if (wrong) throw new Error(`"${wrong.text.slice(0, 60)}": ${wrong.problem}`);
    return { values, rows: [] };
  }
  const values = Object.fromEntries(Object.entries(link.lists ?? {}).filter(([field]) => about.fields.some((one) => one.field === field)).map(([field, line]) => [field, asLines(rows, line)]));
  const lists = Object.keys(values);
  const at = (column) => rows[0].findIndex((name) => norm(name) === norm(column));
  const linked = Object.entries(link.columns ?? {}).filter(([field]) => !lists.includes(field) && about.fields.some((one) => one.field === field));
  const missing = linked.find(([, column]) => at(column) < 0);
  if (missing) throw new Error(`The table has no column "${missing[1]}" any more.`);
  // Studio reads a column by the title of its field. So each connected field gets a column of its own
  // under that title, in place of one that has the title by chance.
  const own = new Map(linked.map(([field]) => {
    const { title } = about.fields.find((one) => one.field === field);
    return [field, about.fields.some((one) => one.field !== field && norm(one.title) === norm(title)) ? `${title} ${field}` : title];
  }));
  const fields = about.fields.filter((one) => !lists.includes(one.field)).map((one) => ({ ...one, title: own.get(one.field) ?? one.title }));
  const titles = [...own.values()].map(norm);
  const others = rows[0].flatMap((name, i) => (titles.includes(norm(name)) ? [] : [i]));
  const table = linked.length ? rows.map((row, i) => [...linked.map(([field, column]) => (i ? row[at(column)] ?? '' : own.get(field))), ...others.map((one) => row[one] ?? '')]) : rows;
  const sheet = readGraphicSheet(table, { fields, assets: about.assets });
  if (!sheet.ok) {
    if (lists.length) return { values, rows: [] };
    throw new Error(sheet.error);
  }
  // A question list may come without a first row of names. Then the first row is a question too.
  const first = rows.length - sheet.cues.length;
  const columns = first > 0 ? columnsOf(rows, sheet.cues.map((cue) => cue.label)) : { key: -1, names: [] };
  const [best] = columns.names;
  return { values, rows: sheet.cues.map((cue, i) => ({ label: cue.label, mark: markOf(rows, first + i, columns), name: best !== undefined && cellOf(rows[first + i], best) ? { column: rows[0][best], value: cellOf(rows[first + i], best) } : null, place: first + i, values: cue.values })) };
}

/** The texts of a graphic that a table with a row for each has no column for. They keep what they say, such as the
 *  sample of a design. A graphic that only lists its table has none.
 *  @param {ReturnType<typeof fill>} filled what the table gave */
export function withoutColumn(rows, about, link, filled) {
  if (!filled.rows.length) return [];
  const head = (rows.find((row) => row.some((cell) => cell.trim())) ?? []).map(norm);
  const has = ({ field, title }) => Object.hasOwn(filled.values, field) || Object.hasOwn(link.columns ?? {}, field) || head.includes(norm(title ?? field)) || filled.rows.some(({ values }) => Object.hasOwn(values, field));
  return about.fields.filter((one) => ['textfield', 'textarea', 'number'].includes(one.ftype) && String(one.value ?? '').trim() && !has(one));
}

/** The values of a connected graphic, or a plain reason why they cannot be told. */
export function valuesFrom(rows, about, link) {
  const { values, rows: each } = fill(rows, about, link);
  if (!each.length) return values;
  const place = placeOf(rows, link.row);
  const row = each.find((one) => one.place === place);
  // A graphic that only lists the table has no row of its own, even when the note names one.
  if (!row && link.lists && !link.columns && (!link.row || !Object.keys(each[0].values).length)) return values;
  if (!row) throw gone(link.row);
  return { ...values, ...row.values };
}

/**
 * What a new reading of the table changes in a graphic.
 * @param {Record<string, string>} values what the graphic holds now
 * @param {object} [next] the connection in the newer table, when its row has another mark there
 * @returns {{ values: Record<string, string>, kept: string[] }} `kept` names the fields that changed in the
 *   table and that a person had changed by hand: what a person wrote stays
 */
export function changedValues(before, after, about, link, values, next = link) {
  const now = valuesFrom(after, about, next);
  // It can have taken nothing for a while. Then what it was filled with last tells what the table changed.
  const old = gave(before, about, link) ?? {};
  // An agent may have written a number where the table has text.
  const held = (field) => String(values[field] ?? '');
  const changed = Object.entries(now).filter(([field, value]) => old[field] !== value && held(field) !== value);
  // Written down when a person did it. What the graphic holds cannot tell: an agent fills a list in its own
  // way, with a dash for an empty cell or a name in capitals. A text as in the table is no change.
  const byHand = ([field]) => link.hand?.[field] !== undefined && link.hand[field] === held(field) && held(field) !== old[field];
  return { values: Object.fromEntries(changed.filter((one) => !byHand(one))), kept: changed.filter(byHand).map(([field]) => about.fields.find((one) => one.field === field)?.title ?? field) };
}

const textsIn = (value) => String(value ?? '').split(/[\n|]/).map((one) => one.trim()).filter(Boolean);
const holds = (all, one) => {
  const letter = (at) => /[\p{L}\p{N}]/u.test(all[at] ?? '');
  for (let at = all.indexOf(one); at >= 0; at = all.indexOf(one, at + 1)) if (!letter(at - 1) && !letter(at + one.length)) return true;
  return false;
};
/**
 * Texts that a spreadsheet replaced and that another graphic still shows: a team that has another name now.
 * Another choice is no other name: a graphic with a table may show what the tables in use still hold.
 * @param {Record<string, Record<string, string>>} before the texts of all graphics
 * @param {Record<string, Record<string, string>>} after
 * @param {string[][]} old rows of all tables in use before. A text that was in none is a sample or typed by hand
 * @param {string[][]} [rows] of all tables in use, as they are now
 * @param {string[]} [follow] the graphics that have a table
 * @param {string[]} [cells] those of them that one file fills cell by cell. One where the text was not replaced is left behind,
 *   also when its own cell still holds it
 * @returns {{ text: string, graphics: string[] }[]}
 */
export function stillThere(before, after, old, rows = [], follow = [], cells = []) {
  const low = (text) => text.toLowerCase();
  const other = (graphic, field) => Boolean(before[graphic]) && String(before[graphic][field] ?? '') !== String(after[graphic][field] ?? '');
  const held = new Set(rows.flat().flatMap(textsIn).map(low));
  const lost = (graphic, text) => Object.keys(after[graphic]).some((field) => other(graphic, field) && textsIn(before[graphic][field]).some((one) => low(one) === text));
  const excused = (graphic, text) => held.has(text) && follow.includes(graphic) && (!cells.includes(graphic) || lost(graphic, text));
  const now = new Set();
  const had = new Set(old.flat().flatMap(textsIn).map(low));
  const gone = new Set();
  // A long list is often in many graphics, so each text is looked at once.
  const shown = new Map();
  for (const graphic of Object.keys(after)) {
    for (const [field, value] of Object.entries(after[graphic])) {
      if (other(graphic, field)) {
        for (const text of textsIn(before[graphic][field])) if (had.has(low(text))) gone.add(text);
        for (const text of textsIn(value)) now.add(low(text));
      } else for (const text of textsIn(value).map(low)) if (!excused(graphic, text)) shown.set(text, (shown.get(text) ?? new Set()).add(graphic));
    }
  }
  // A name that a table holds is that name, also when an old one is a part of it.
  const names = new Set([...gone].map(low));
  const left = [...shown].filter(([text]) => !now.has(text) && (!held.has(text) || names.has(text)));
  const together = left.map(([text]) => text).join('\n');
  // Numbers, times and scores say nothing: they are in other graphics by chance.
  return [...gone].filter((text) => text.length > 2 && /\p{L}/u.test(text) && !now.has(low(text)) && holds(together, low(text))).map((text) => {
    const graphics = new Set(left.filter(([one]) => one === low(text) || (!held.has(one) && holds(one, low(text)))).flatMap(([, all]) => [...all]));
    return { text, graphics: Object.keys(after).filter((graphic) => graphics.has(graphic) && !excused(graphic, low(text))) };
  }).filter(({ graphics }) => graphics.length);
}

/** The project's own note of which graphic takes its values from which table. An agent may write it. */
export function readLinks(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return {}; }
  const words = (one) => (one && typeof one === 'object' && !Array.isArray(one) && Object.values(one).length && Object.values(one).every((value) => typeof value === 'string') ? one : undefined);
  return Object.fromEntries(Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}).filter(([, link]) => typeof link?.table === 'string').map(([graphic, { table, columns, lists, cells, row, last, of, hand, beside }]) => [graphic, {
    table,
    ...(words(columns) && { columns }),
    ...(words(lists) && { lists }),
    ...(words(cells) && { cells }),
    ...(words(last) && { last, ...(typeof of === 'string' && { of }) }),
    ...(words(hand) && { hand }),
    ...(((typeof row?.column === 'string' && typeof row.value === 'string') || Array.isArray(row?.cells)) && { row: rowIn(row) }),
    // A second table gives only the values that are named.
    ...(typeof beside?.table === 'string' && words(beside.cells) && { beside: { table: beside.table, cells: beside.cells, ...(words(beside.last) && { last: beside.last, ...(typeof beside.of === 'string' && { of: beside.of }) }), ...(words(beside.hand) && { hand: beside.hand }) } }),
  }]));
}
const rowIn = ({ who, ...row }) => ({ ...row, ...(!row.cells && typeof who?.column === 'string' && typeof who.value === 'string' && { who }) });
/** Whether a text shows this value: alone, or also among other words when it is a time or a number with decimals. */
export const showsValue = (all, value) => {
  const text = String(all ?? '').trim();
  return text === value || (/\d[.,:]\d/.test(value) ? holds(text, value) : text.startsWith(value) && /^\s*[%€$£°]$/.test(text.slice(value.length)));
};
/** The connections of one graphic: that to its table, and that to a second one with values by name. */
export const partsOf = (link) => [link, ...(link?.beside ? [link.beside] : [])].filter(Boolean);
/** The fields of a graphic that one of its connections may fill. */
export function aboutPart(about, link, part = link) {
  if (!link?.beside) return about;
  return { ...about, fields: about.fields.filter(({ field }) => Object.hasOwn(link.beside.cells, field) === (part === link.beside)) };
}

/** The values that stand beside another one for the same name in a newer copy of a sheet: { name, old }. Short ones
 *  are in a graphic by chance. */
export function replacedValues(before, after) {
  const read = (rows) => new Map(rows.filter((row) => nameAt(row) >= 0).map((row) => [norm(row[nameAt(row)]), (row[nameAt(row) + 1] ?? '').trim()]).filter(([, value]) => value));
  const now = read(after);
  const values = new Set(now.values());
  return [...read(before)].filter(([name, value]) => value.length > 2 && now.has(name) && !values.has(value)).map(([name, value]) => ({ name, old: value }));
}
