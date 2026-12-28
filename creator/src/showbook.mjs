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
/** The last row of a sheet that several graphics take their table from. */
const FOR = 'Shown in';
const names = (all) => new Intl.ListFormat('en').format(all);
/** The first of many. */
const some = (all) => names(all.length > 4 ? [...all.slice(0, 3), `${all.length - 3} more`] : all);

const norm = (text) => String(text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const now = (about, key) => String(about.fields.find(({ field }) => field === key)?.value ?? '');
/** As the cell for it shows it. */
const wordIn = (about, field) => wordOf(field, now(about, field.key));
const what = (field) => {
  const choices = field.kind === 'toggle' ? ['yes', 'no'] : field.kind === 'select' ? (field.options ?? []).map(({ value }) => wordOf(field, value)) : [];
  return asCell(field.label).replace(/\s+/g, ' ').trim() + (choices.length ? ` (${choices.join(', ')})` : '');
};

/** What a person types in a graphic: no picture, no color, and nothing that a button of the graphic changes. */
export function typedIn(about) {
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

/** The fields of a graphic that stand in its table, and not under it, by their titles. None for a list that Studio knows. */
function cellsIn({ about, typed }) {
  const table = graphicListFormat(about) ? null : tableIn(about, typed, []);
  if (!table) return new Map();
  const under = table.rows.findIndex(([first]) => norm(first) === 'noacg values');
  const loose = under < 0 ? [] : table.rows.slice(under + 1).map(([first]) => norm(first));
  return byTitle(about, typed.filter(({ key, label }) => table.carried.includes(key) && !loose.includes(norm(label))));
}
const byTitle = (about, fields) => new Map(fields.map((field) => [norm(field.label), { field, word: wordIn(about, field), like: JSON.stringify([field.kind, field.options?.map(({ value }) => value)]) }]));

/** How two graphics hold one table: which titles both have, how many different names are the same in both, and what differs. */
function alike(one, other) {
  const both = [...one].filter(([title]) => other.has(title)).map(([title, cell]) => [cell, other.get(title)]);
  const equal = ([a, b]) => a.like === b.like && a.word === b.word;
  const texts = new Set(both.filter((pair) => equal(pair) && pair[0].field.kind === 'text' && /\p{L}/u.test(pair[0].word) && !pair[0].word.includes('\n')).map(([{ word }]) => norm(word)));
  return { same: texts.size > 2, differs: both.filter((pair) => !equal(pair)).map(([, { field }]) => field.label) };
}

/** Graphics that hold the same table take it from one sheet: a result that is typed once for each of them is old in one.
 *  A graphic joins only when it agrees with each that is there, so making the file changes nothing.
 *  @returns {Promise<{ tables: { of: object[], rows: string[][], carried: Map<string, string[]> }[], apart: { of: object[], near: object, differs: string[] }[] }>} */
async function tablesOfSeveral(all) {
  const groups = [];
  for (const one of all) {
    const cells = cellsIn(one);
    if (!cells.size) continue;
    const fits = groups.find(({ of }) => of.every((other) => { const { same, differs } = alike(other.cells, cells); return same && !differs.length; }));
    if (fits) fits.of.push({ ...one, cells }); else groups.push({ of: [{ ...one, cells }] });
  }
  const apart = [];
  /** What nearly was one table. The person has to know that it is typed in two places. */
  const near = (of, others) => {
    const found = others.flatMap((group) => group.of).map((one) => ({ one, ...alike(one.cells, of[0].cells) })).find(({ same, differs }) => same && differs.length);
    if (found) apart.push({ of, near: found.one, differs: found.differs });
  };
  // One with only the names of a table has no table of its own.
  for (const one of all.filter((each) => !graphicListFormat(each.about) && !groups.some(({ of }) => of.some(({ name }) => name === each.name)))) {
    const once = byTitle(one.about, one.typed.filter(({ key, label }) => !one.typed.some((other) => other.key !== key && norm(other.label) === norm(label))));
    const fits = groups.find(({ of }) => of.every((other) => { const { same, differs } = alike(other.cells, once); return same && !differs.length; }));
    if (fits) fits.of.push({ ...one, cells: new Map([...once].filter(([title]) => fits.of.some((other) => other.cells.has(title)))) });
    else near([{ ...one, cells: once }], groups);
  }
  const tables = [];
  for (const { of } of groups.filter(({ of }) => of.length > 1)) {
    const union = new Map(of.toReversed().flatMap(({ about, cells }) => [...cells].map(([title, { field }]) => [title, about.fields.find((one) => one.field === field.key)])));
    // In the order of the first graphic, then what only others have.
    const titles = [...new Set(of.flatMap(({ cells }) => [...cells.keys()]))];
    const { rows, follows } = graphicDataSheet({ type: of[0].about.type, fields: titles.map((title, i) => ({ ...union.get(title), field: `f${i}` })), js: '' });
    // Each has to find in it what it holds. Otherwise they keep sheets of their own.
    const reads = async ({ about, cells }) => {
      try {
        const { values } = await sheetValues(about, { name: '', rows });
        return [...cells.values()].every(({ field, word }) => values[field.key] !== undefined && sameWord(field, wordOf(field, values[field.key]), word));
      } catch { return false; }
    };
    if (follows.length === titles.length && /^NoaCG table$/i.test(rows[0]?.[0] ?? '') && (await Promise.all(of.map(reads))).every(Boolean)) {
      tables.push({ of, rows: rows.map((row) => row.map(asCell)), carried: new Map(of.map(({ name, cells }) => [name, [...cells.values()].map(({ field }) => field.key)])) });
    }
  }
  groups.forEach(({ of }, i) => near(of, groups.slice(0, i)));
  return { tables, apart };
}

/**
 * The file for a project, with what its graphics hold now.
 * @param {{ id: string, graphics: { name: string, title: string, about: object }[] }} show
 * @returns {Promise<{ bytes: Uint8Array, fills: string[], said: string[] }>} `fills` names the folders of the graphics with a word in it
 */
export async function makeShowBook({ id, graphics }) {
  const all = graphics.map((one) => ({ ...one, typed: typedIn(one.about) }));
  const { tables, apart } = await tablesOfSeveral(all);
  const tableOf = (name) => tables.findIndex(({ carried }) => carried.has(name));
  // Texts of one line with one title and one text are typed once. So are numbers and menus of graphics that share a table.
  const joint = ({ name }, field, word) => {
    if (!word.trim()) return null;
    if (field.kind === 'text' && !word.includes('\n')) return JSON.stringify([norm(field.label), word]);
    const at = tableOf(name);
    return at < 0 || !['number', 'select', 'toggle'].includes(field.kind) ? null : JSON.stringify([at, norm(field.label), word, field.kind, field.options?.map(({ value }) => value)]);
  };
  const places = new Map();
  const tabled = new Map(all.map((one) => [one.name, tables[tableOf(one.name)]?.carried.get(one.name) ?? tableIn(one.about, one.typed, [])?.carried ?? []]));
  for (const one of all) {
    for (const field of one.typed) {
      const key = joint(one, field, wordIn(one.about, field));
      if (key) places.set(key, [...places.get(key) ?? [], { name: one.name, loose: !tabled.get(one.name).includes(field.key) }]);
    }
  }
  const shared = (one, field) => { const at = places.get(joint(one, field, wordIn(one.about, field))) ?? []; return new Set(at.map(({ name }) => name)).size > 1 && at.some(({ loose }) => loose); };

  const texts = [];
  const lists = [];
  for (const one of all) {
    const { about, typed, name } = one;
    const several = tables[tableOf(name)];
    const table = several ? { carried: several.carried.get(name) } : tableIn(about, typed, graphicListFormat(about) ? [] : typed.filter((field) => shared(one, field)).map(({ key }) => key));
    if (several && several.of[0].name === name) {
      const { of } = several;
      lists.push({ title: `${of[0].title} and ${of.length - 1} more`, rows: [...several.rows, [], [FOR, of.map(({ title }) => asCell(title)).join(', ')]], of: of.map((other) => ({ ...other, carried: several.carried.get(other.name) })) });
    } else if (table && !several) lists.push({ title: one.title, rows: table.rows, of: [{ ...one, carried: table.carried }] });
    const mine = new Map();
    for (const field of typed.filter(({ key }) => !table?.carried.includes(key))) {
      const word = wordIn(about, field);
      const key = joint(one, field, word);
      const same = key && !mine.has(key) && texts.find((row) => row.key === key);
      if (same) { same.uses.push({ ...one, field }); mine.set(key, same); continue; }
      const row = { key: key && !mine.has(key) ? key : null, what: what(field), word, uses: [{ ...one, field }] };
      if (key) mine.set(key, row);
      // One name under two titles stands in neighbouring rows.
      const near = key && field.kind === 'text' ? texts.findLastIndex((other) => other.key && norm(other.word) === norm(word)) : -1;
      texts.splice(near < 0 ? texts.length : near + 1, 0, row);
    }
  }
  const tabs = tabNamesOf(lists.map(({ title }) => title), [TEXTS, HIDDEN, 'History']);
  const tabWith = (name) => tabs[lists.findIndex(({ of }) => of.some((one) => one.name === name))];
  const hidden = [
    [MARK, VERSION, id],
    ...texts.flatMap((row, i) => row.uses.map(({ name, title, field }) => ['text', String(i + 1), row.what, name, field.key, field.label, field.kind, title])),
    ...lists.flatMap(({ of }, i) => of.flatMap(({ name, title, carried, typed }) => carried.map((key) => { const field = typed.find((one) => one.key === key); return ['list', tabs[i], '', name, key, field.label, field.kind, title]; }))),
  ];
  const said = lists.filter(({ of }) => of.length > 1).map(({ of }, i) => `${i ? 'One more table is' : 'One table is'} typed once for ${names(of.map(({ title }) => title))}.`);
  for (const { of, near, differs } of apart) {
    // Without a sheet all of it stands in "Texts", each word with its graphics beside it.
    if (!tabWith(near.name)) continue;
    for (const { name, title } of of) hidden.push(['apart', tabWith(near.name), '', name, '', '', '', title]);
    said.push(`${names(of.map(({ title }) => title))} ${of.length === 1 ? 'has' : 'have'} ${differs.length === 1 ? 'another value' : `${differs.length} other values`} than ${near.title} (${some(differs)}), so ${of.length === 1 ? 'it is' : 'they are'} typed apart.`);
  }
  // A button of one graphic changes what is a cell for the others.
  for (const { of } of lists.filter((one) => one.of.length > 1)) {
    const cells = new Set(of.flatMap(({ typed, carried }) => typed.filter(({ key }) => carried.includes(key)).map(({ label }) => norm(label))));
    for (const { title, about } of all) {
      const pressed = pressedFields(about.template.js);
      const left = sheetFields(about).filter(({ key, label }) => pressed.has(key) && cells.has(norm(label)));
      if (left.length) said.push(`${title} changes ${some(left.map(({ label }) => label))} with a button, so the spreadsheet does not fill that there.`);
    }
  }
  const bytes = await bookFile([
    ...(texts.length ? [{
      kind: 'table', name: TEXTS, off: new Set(),
      columns: [{ heading: HEADS[0], width: 34, wrap: true }, { heading: HEADS[1], width: 52, wrap: true }, { heading: HEADS[2], width: 40, wrap: true }, { heading: HEADS[3], width: 8, grey: true }],
      rows: texts.map((row, i) => [row.what, row.word, row.uses.map(({ title }) => asCell(title)).join(', '), String(i + 1)]),
    }] : []),
    ...lists.map(({ rows }, i) => ({ kind: 'grid', name: tabs[i], rows })),
    { kind: 'hidden', name: HIDDEN, rows: hidden },
  ]);
  return { bytes, fills: [...new Set(hidden.slice(1).map(([, , , name]) => name))], said };
}

const cellName = (row, col) => `${String.fromCharCode(65 + col)}${row + 1}`;

/**
 * Reads such a file.
 * @returns {Promise<null | { id: string, uses: object[], apart: { at: string, graphic: string }[], texts: object[] | null, lists: Map<string, object>, said: string[] }>} null for any other file.
 *   `uses`: which field of which graphic each number and each sheet stands for. `apart`: graphics with a sheet of their
 *   own whose table was nearly the one of another sheet
 */
export async function readShowBook(bytes) {
  const book = await parseWorkbook(bytes);
  if (!book.ok) return null;
  const about = book.sheets.find(({ rows }) => rows[0]?.[0] === MARK);
  if (!about) return null;
  const [[, version, id], ...lines] = about.rows;
  if (version !== VERSION) throw new Error('This spreadsheet is from another version of Creator. Make a new one.');
  const uses = lines.filter(([kind]) => kind === 'text' || kind === 'list').map(([kind, at, said, graphic, key, label = '', type, title = graphic]) => ({ kind, at, what: said, graphic, key, label, type, title }));
  const apart = lines.filter(([kind]) => kind === 'apart').map(([, at, , graphic]) => ({ at, graphic }));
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
    if (!read) { said.push(`The sheet “${tab}” is not there any more, so what it fills stays.`); continue; }
    if (read.noValue.length) { said.push(`The sheet “${tab}” has an error in ${cellName(read.noValue[0].row, read.noValue[0].col)}, so what it fills stays.`); continue; }
    const several = new Set(uses.filter(({ kind, at: one }) => kind === 'list' && one === tab).map(({ graphic }) => graphic)).size > 1;
    lists.set(tab, { rows: read.rows.filter((row) => row.some((cell) => cell.trim()) && !(several && norm(row[0]) === norm(FOR))) });
  }
  return { id, uses, apart, texts, lists, said };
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
      // It may have held what its menu does not offer.
      if (value === null && word === is) continue;
      if (value === null) { said.push(`${title}: “${field.label}” cannot be “${word}” (${place}), so it stays.`); continue; }
      // An empty choice says nothing.
      if (value === undefined) continue;
      held.get(graphic)[key] = value;
      if (!sameWord(field, word, is)) values.get(graphic)[key] = value;
    }
  }
  const went = moved.filter(({ word, is }) => word.trim() && word !== is);
  const sorted = went.filter(({ number, word }) => went.some((one) => one.number !== number && one.is === word)).length > 2;

  for (const [tab, those] of Map.groupBy(uses.filter(({ kind }) => kind === 'list'), ({ at }) => at)) {
    const list = book.lists.get(tab);
    if (!list) continue;
    // What is wrong in a sheet of several graphics is said once.
    const wrong = new Map();
    const lost = new Set();
    for (const [graphic, mine] of Map.groupBy(those, (use) => use.graphic)) {
      const { about, title } = all.get(graphic);
      if (mine.some(({ field }) => !field)) continue;
      if (!list.rows.length) { said.push(`The sheet “${tab}” is empty, so ${title} stays as it was.`); continue; }
      let read;
      try { read = await sheetValues(about, { name: `The sheet “${tab}”`, rows: list.rows }); } catch (error) { said.push(`${title} stays as it was. ${error.message}`); continue; }
      const fields = new Map(mine.map(({ key, field }) => [key, field]));
      const got = Object.entries(read.values).filter(([key]) => fields.has(key));
      if (graphicListFormat(about) && !got.some(([, value]) => value.trim()) && mine.some(({ key }) => now(about, key).trim())) { said.push(`The sheet “${tab}” is empty, so ${title} stays as it was.`); continue; }
      for (const one of read.problems) wrong.set(one, [...wrong.get(one) ?? [], title]);
      for (const { key, field } of mine) if (read.missing.includes(field.label) && !Object.hasOwn(read.values, key)) lost.add(field.label);
      for (const [key, value] of got) {
        const field = fields.get(key);
        held.get(graphic)[key] = value;
        if (value !== now(about, key) && !sameWord(field, wordOf(field, value), wordIn(about, field))) values.get(graphic)[key] = value;
      }
    }
    for (const [text, titles] of wrong) said.push(`${names(titles)}: ${text}.`);
    if (lost.size) said.push(`Not found in the sheet “${tab}”: ${some([...lost])}. What it filled stays.`);
  }
  for (const name of other) said.push(`${all.get(name).title} has other fields now than in the spreadsheet. What it cannot find stays.`);
  return { values, held, said, sorted, lacks: [...new Set([...other, ...lacks])] };
}
