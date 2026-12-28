// One Excel file for the words of a whole project: which text of which graphic stands in which cell, and what a
// filled-in file gives each graphic. The rules are in docs/work-specs/creator-whole-show/spreadsheet.md.
// Nothing here writes into a graphic: src/own.mjs does, as one step that can be undone.
import { asCell, bookFile, graphicDataSheet, graphicListFormat, parseWorkbook, pressedFields, sameWord, sheetFields, tabNamesOf, valueOf, wordOf } from './shared/studio.mjs';
import { manyValues, sheetValues } from './tables.mjs';

const TEXTS = 'Texts';
const HIDDEN = 'NoaCG';
const MARK = 'NoaCG Creator show';
const VERSION = '1';
const HEADS = ['What', 'Text', 'Shown in', 'NoaCG number'];

const norm = (text) => String(text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const now = (about, key) => String(about.fields.find(({ field }) => field === key)?.value ?? '');
/** As the cell for it shows it. */
const wordIn = (about, field) => wordOf(field, now(about, field.key));
const what = (field) => {
  const choices = field.kind === 'toggle' ? ['yes', 'no'] : field.kind === 'select' ? (field.options ?? []).map(({ value }) => wordOf(field, value)) : [];
  return asCell(field.label).replace(/\s+/g, ' ').trim() + (choices.length ? ` (${choices.join(', ')})` : '');
};

/** What a person types in a graphic: no picture, no color, and nothing that a button of the graphic changes. */
function typedIn(about) {
  const pressed = pressedFields(about.template.js);
  return sheetFields(about).filter(({ key, kind }) => kind !== 'image' && kind !== 'color' && !pressed.has(key));
}

/** The list or table of a graphic, for a sheet of its own.
 *  @param {string[]} away fields that stand in "Texts"
 *  @returns {{ rows: string[][], carried: string[] } | null} */
function tableIn(about, typed, away) {
  const keys = typed.map(({ key }) => key);
  const format = graphicListFormat(about);
  if (!format && !manyValues(about)) return null;
  // The form of a list is known by all its fields.
  const some = format ? about.fields : about.fields.filter(({ field }) => keys.includes(field) && !away.includes(field));
  const { rows, follows } = graphicDataSheet({ type: about.type, fields: some, js: about.template.js });
  if (!format && !/^NoaCG table$/i.test(rows[0]?.[0] ?? '')) return null;
  const carried = follows.map(({ field }) => field);
  return carried.length && carried.every((key) => keys.includes(key)) ? { rows: rows.map((row) => row.map(asCell)), carried } : null;
}

/**
 * The file for a project, with what its graphics hold now.
 * @param {{ id: string, graphics: { name: string, title: string, about: object }[] }} show
 * @returns {Promise<{ bytes: Uint8Array, fills: string[] }>} `fills` names the folders of the graphics with a word in it
 */
export async function makeShowBook({ id, graphics }) {
  const all = graphics.map((one) => ({ ...one, typed: typedIn(one.about) }));
  // Texts of one line with one title and one text are typed once.
  const joint = (field, word) => (field.kind === 'text' && word.trim() && !word.includes('\n') ? JSON.stringify([norm(field.label), word]) : null);
  const places = new Map();
  const tabled = new Map(all.map((one) => [one.name, tableIn(one.about, one.typed, [])]));
  for (const { name, about, typed } of all) {
    for (const field of typed) {
      const key = joint(field, wordIn(about, field));
      if (key) places.set(key, [...places.get(key) ?? [], { name, loose: !tabled.get(name)?.carried.includes(field.key) }]);
    }
  }
  const shared = (field, word) => { const at = places.get(joint(field, word)) ?? []; return new Set(at.map(({ name }) => name)).size > 1 && at.some(({ loose }) => loose); };

  const texts = [];
  const lists = [];
  for (const one of all) {
    const { about, typed } = one;
    const list = graphicListFormat(about);
    const table = tableIn(about, typed, list ? [] : typed.filter((field) => shared(field, wordIn(about, field))).map(({ key }) => key));
    if (table) lists.push({ ...one, ...table });
    const mine = new Map();
    for (const field of typed.filter(({ key }) => !table?.carried.includes(key))) {
      const word = wordIn(about, field);
      const key = joint(field, word);
      const same = key && !mine.has(key) && texts.find((row) => row.key === key);
      if (same) { same.uses.push({ ...one, field }); mine.set(key, same); continue; }
      const row = { key: key && !mine.has(key) ? key : null, what: what(field), word, uses: [{ ...one, field }] };
      if (key) mine.set(key, row);
      // One name under two titles stands in neighbouring rows.
      const near = key ? texts.findLastIndex((other) => other.key && norm(other.word) === norm(word)) : -1;
      texts.splice(near < 0 ? texts.length : near + 1, 0, row);
    }
  }
  const tabs = tabNamesOf(lists.map(({ title }) => title), [TEXTS, HIDDEN, 'History']);
  const hidden = [
    [MARK, VERSION, id],
    ...texts.flatMap((row, i) => row.uses.map(({ name, field }) => ['text', String(i + 1), row.what, name, field.key, field.label, field.kind])),
    ...lists.flatMap(({ name, carried, typed }, i) => carried.map((key) => { const field = typed.find((one) => one.key === key); return ['list', tabs[i], '', name, key, field.label, field.kind]; })),
  ];
  const bytes = await bookFile([
    ...(texts.length ? [{
      kind: 'table', name: TEXTS, off: new Set(),
      columns: [{ heading: HEADS[0], width: 34, wrap: true }, { heading: HEADS[1], width: 52, wrap: true }, { heading: HEADS[2], width: 40, wrap: true }, { heading: HEADS[3], width: 8, grey: true }],
      rows: texts.map((row, i) => [row.what, row.word, row.uses.map(({ title }) => asCell(title)).join(', '), String(i + 1)]),
    }] : []),
    ...lists.map(({ rows }, i) => ({ kind: 'grid', name: tabs[i], rows })),
    { kind: 'hidden', name: HIDDEN, rows: hidden },
  ]);
  return { bytes, fills: [...new Set(hidden.slice(1).map(([, , , name]) => name))] };
}

const cellName = (row, col) => `${String.fromCharCode(65 + col)}${row + 1}`;

/**
 * Reads such a file.
 * @returns {Promise<null | { id: string, uses: object[], texts: object[] | null, lists: Map<string, object>, said: string[] }>} null for any other file.
 *   `uses`: which field of which graphic each number and each sheet stands for
 */
export async function readShowBook(bytes) {
  const book = await parseWorkbook(bytes);
  if (!book.ok) return null;
  const about = book.sheets.find(({ rows }) => rows[0]?.[0] === MARK);
  if (!about) return null;
  const [[, version, id], ...lines] = about.rows;
  if (version !== VERSION) throw new Error('This spreadsheet is from another version of Creator. Make a new one.');
  const uses = lines.filter(([kind]) => kind === 'text' || kind === 'list').map(([kind, at, title, graphic, key, label = '', type]) => ({ kind, at, what: title, graphic, key, label, type }));
  const said = [];
  const sheet = book.sheets.find(({ name, hidden }) => !hidden && name === TEXTS) ?? book.sheets.find(({ hidden, rows }) => !hidden && HEADS.every((head) => rows[0]?.some((one) => norm(one) === norm(head))));
  const at = HEADS.map((head) => sheet?.rows[0]?.findIndex((one) => norm(one) === norm(head)) ?? -1);
  let texts = null;
  if (sheet && at[0] >= 0 && at[1] >= 0 && at[3] >= 0) {
    texts = [];
    const count = Map.groupBy(sheet.rows.slice(1).map((row) => (row[at[3]] ?? '').trim()).filter(Boolean), (one) => one);
    const known = new Map(uses.filter(({ kind }) => kind === 'text').map((one) => [one.at, one]));
    const twice = new Set();
    sheet.rows.forEach((row, i) => {
      if (!i || !row.some((cell) => cell.trim())) return;
      const number = (row[at[3]] ?? '').trim();
      const word = asCell(row[at[1]] ?? '');
      const place = cellName(i, at[1]);
      if (!number) { if (word) said.push(`${place} has no NoaCG number, so it was left out.`); return; }
      if (!known.has(number)) { said.push(`${place} has a number that Creator did not give, so it was left out.`); return; }
      if (count.get(number).length > 1) { twice.add(number); return; }
      if (norm(row[at[0]]) !== norm(known.get(number).what)) { said.push(`${place} is no longer beside “${known.get(number).what}”, so it was left out.`); return; }
      if (sheet.noValue.some(({ row: r, col }) => r === i && col === at[1])) { said.push(`${place} has an error in it, so what it fills stays.`); return; }
      texts.push({ number, word, place });
    });
    for (const number of twice) said.push(`“${known.get(number).what}” stands twice with one NoaCG number, so both were left out.`);
    const gone = [...known.keys()].filter((number) => !count.has(number));
    if (gone.length) said.push(`${gone.length === 1 ? '1 row is' : `${gone.length} rows are`} not in the spreadsheet any more: ${gone.slice(0, 3).map((number) => `“${known.get(number).what}”`).join(', ')}${gone.length > 3 ? ' and more' : ''}. What they filled stays.`);
  } else if (uses.some(({ kind }) => kind === 'text')) said.push(`The sheet “${TEXTS}” or one of its columns is not there any more, so its texts stay.`);
  const lists = new Map();
  for (const tab of new Set(uses.filter(({ kind }) => kind === 'list').map((one) => one.at))) {
    const read = book.sheets.find(({ name, hidden }) => !hidden && name === tab);
    if (!read) { said.push(`The sheet “${tab}” is not there any more, so its graphic stays.`); continue; }
    if (read.noValue.length) { said.push(`The sheet “${tab}” has an error in ${cellName(read.noValue[0].row, read.noValue[0].col)}, so its graphic stays.`); continue; }
    lists.set(tab, { rows: read.rows.filter((row) => row.some((cell) => cell.trim())) });
  }
  return { id, uses, texts, lists, said };
}

/**
 * What a file gives each graphic. Only what is another word than the graphic shows is in it.
 * @param {{ name: string, title: string, about: object }[]} graphics those that the file fills
 * @returns {Promise<{ values: Map<string, Record<string, string>>, held: Map<string, Record<string, string>>, said: string[], sorted: boolean, fields: Map<string, string[]> }>}
 *   `held`: what every readable cell says, by graphic and field. `sorted`: the words look as if they had
 *   moved to other rows without their numbers. `lacks`: graphics with fields that the file does not know
 */
export async function planShowBook(book, graphics) {
  const said = [...book.said];
  const values = new Map(graphics.map(({ name }) => [name, {}]));
  const held = new Map(graphics.map(({ name }) => [name, {}]));
  const other = new Set();
  const lacks = new Set();
  const all = new Map(graphics.map((one) => [one.name, { ...one, typed: typedIn(one.about) }]));
  /** The field that a number stood for when the file was made, or null when it is another one now. */
  const fieldOf = (use) => {
    const field = all.get(use.graphic).typed.find(({ key }) => key === use.key);
    if (field && asCell(field.label) === asCell(use.label) && field.kind === use.type) return field;
    other.add(use.graphic);
    return null;
  };
  const uses = book.uses.filter(({ graphic }) => all.has(graphic)).map((use) => ({ ...use, field: fieldOf(use) }));
  for (const { name, typed } of all.values()) if (typed.some(({ key }) => !uses.some((use) => use.graphic === name && use.key === key))) lacks.add(name);

  const shown = new Map();
  const moved = [];
  for (const { number, word, place } of book.texts ?? []) {
    for (const { graphic, field, key } of uses.filter((use) => use.kind === 'text' && use.at === number && use.field)) {
      const { about, title } = all.get(graphic);
      const is = wordIn(about, field);
      if (!shown.has(number)) { shown.set(number, is); moved.push({ number, word, is }); }
      const value = valueOf(field, word);
      if (value === null) { said.push(`${title}: “${field.label}” cannot be “${word}” (${place}), so it stays.`); continue; }
      // An empty choice says nothing.
      if (value === undefined) continue;
      held.get(graphic)[key] = value;
      if (!sameWord(field, word, is)) values.get(graphic)[key] = value;
    }
  }
  const went = moved.filter(({ word, is }) => word.trim() && word !== is);
  const sorted = went.filter(({ number, word }) => went.some((one) => one.number !== number && one.is === word)).length > 2;

  for (const [tab, mine] of Map.groupBy(uses.filter(({ kind }) => kind === 'list'), ({ at }) => at)) {
    const { graphic } = mine[0];
    const { about, title } = all.get(graphic);
    const list = book.lists.get(tab);
    if (!list || mine.some(({ field }) => !field)) continue;
    let read;
    try { read = await sheetValues(about, { name: `The sheet “${tab}”`, rows: list.rows }); } catch (error) { said.push(`${title} stays as it was. ${error.message}`); continue; }
    const got = Object.entries(read.values).filter(([key]) => mine.some((use) => use.key === key));
    if (!got.some(([, value]) => value.trim()) && mine.some(({ key }) => now(about, key).trim())) { said.push(`The sheet “${tab}” is empty, so ${title} stays as it was.`); continue; }
    said.push(...read.problems.map((one) => `${title}: ${one}.`));
    for (const [key, value] of got) {
      held.get(graphic)[key] = value;
      if (value !== now(about, key) && !sameWord(mine.find((use) => use.key === key).field, wordOf(mine.find((use) => use.key === key).field, value), wordIn(about, mine.find((use) => use.key === key).field))) values.get(graphic)[key] = value;
    }
  }
  for (const name of other) said.push(`${all.get(name).title} has other fields now than in the spreadsheet. What it cannot find stays.`);
  return { values, held, said, sorted, lacks: [...new Set([...other, ...lacks])] };
}
