// Tables fill graphics, and a refresh changes only what changed in the table.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setValues, valuesOf } from '../src/handedit.mjs';
import { changedValues, fill, followedRow, fromCsv, graphicAbout, isTable, isUnknown, placeOf, readLinks, readTable, readTables, replacedValues, sheetLink, sheetValues, showsValue, stillThere, toCsv, valueRows, valuesFrom } from '../src/tables.mjs';
import { workbook } from './workbook.mjs';

const PLAYERS = [['Nr', 'Name', 'Role'], ['7', 'Aino Mäki', 'Goalkeeper'], ['9', 'Lee Taylor', 'Forward'], ['11', 'Kim Berg', 'Forward']];
const STRAP = { type: 'lower-third', template: { js: '' }, assets: [], fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: 'Maya' }, { field: 'f1', ftype: 'textfield', title: 'Role', value: 'Reporter' }] };

async function folder(t) {
  const made = await fs.mkdtemp(path.join(os.tmpdir(), 'creator-tables-'));
  t.after(() => fs.rm(made, { recursive: true, force: true }));
  return made;
}

test('a table is read from CSV, Excel and JSON', async (t) => {
  const at = await folder(t);
  const files = {
    'players.csv': 'Nr;Name;Role\r\n7;Aino Mäki;Goalkeeper\r\n9;Lee Taylor;Forward\r\n11;Kim Berg;Forward\r\n\r\n',
    'old excel.csv': Buffer.from('Nr;Name;Role\n7;Aino M\xe4ki;Goalkeeper\n9;Lee Taylor;Forward\n11;Kim Berg;Forward', 'latin1'),
    'players.xlsx': await workbook({ S1: PLAYERS }),
    'players.json': JSON.stringify(PLAYERS.slice(1).map(([Nr, Name, Role]) => ({ Nr, Name, Role }))),
  };
  for (const [name, content] of Object.entries(files)) {
    await fs.writeFile(path.join(at, name), content);
    assert.ok(isTable(name));
    assert.deepEqual(await readTable({ file: path.join(at, name) }), { name, rows: PLAYERS }, name);
  }
  assert.deepEqual(fromCsv(toCsv(PLAYERS)), PLAYERS);
});

test('every sheet that a person sees in an Excel file is a table', async (t) => {
  const file = path.join(await folder(t), 'show.xlsx');
  const read = async (sheets, tabs) => {
    await fs.writeFile(file, await workbook(sheets));
    return (await readTables(file, tabs?.map((tab) => ({ tab })))).map(({ name, tab, first, rows, problem }) => [name, tab, first, rows?.length ?? problem]);
  };
  const other = [['Team', 'Points'], ['North', '3']];
  assert.deepEqual(await read({ Players: PLAYERS }), [['show.xlsx', 'Players', true, 4]]);
  assert.deepEqual(await read({ Players: PLAYERS, Table: other, Notes: [], Heads: [['A', 'B']] }), [
    ['show.xlsx, Players', 'Players', true, 4], ['show.xlsx, Table', 'Table', false, 2],
    ['show.xlsx, Notes', 'Notes', false, 'show.xlsx, Notes has no rows under its first row.'], ['show.xlsx, Heads', 'Heads', false, 'show.xlsx, Heads has no rows under its first row.'],
  ]);
  // A hidden one is not offered, but one that was hidden later is still read.
  const hidden = { 'Old & new': { hidden: true, rows: other }, Players: PLAYERS };
  assert.deepEqual(await read(hidden), [['show.xlsx, Players', 'Players', false, 4]]);
  // Also when both say the same today.
  assert.deepEqual(await read({ Old: { hidden: true, rows: PLAYERS }, Players: PLAYERS }), [['show.xlsx, Players', 'Players', false, 4]]);
  assert.deepEqual(await read({ Players: PLAYERS, Lists: { hidden: true, rows: other } }), [['show.xlsx, Players', 'Players', true, 4]]);
  assert.deepEqual(await read(hidden, ['Old & new', undefined, 'Gone']), [
    ['show.xlsx, Old & new', 'Old & new', undefined, 2], ['show.xlsx', undefined, undefined, 2],
    ['show.xlsx, Gone', 'Gone', undefined, 'show.xlsx has no sheet "Gone" any more. Give the sheet that name again, or add the file again.'],
  ]);
  assert.deepEqual((await readTable({ file, tab: 'Players' })).rows, PLAYERS);
});

test('a file that is no table says so in plain words', async (t) => {
  const at = await folder(t);
  const say = async (name, content, wanted) => {
    if (content !== null) await fs.writeFile(path.join(at, name), content);
    await assert.rejects(readTable({ file: path.join(at, name) }), wanted);
  };
  await say('gone.csv', null, /gone\.csv is not where it was/);
  await say('settings.json', '{"a":1}', /not a table/);
  await say('empty.csv', 'Name,Role\n', /no rows/);
  await say('broken.xlsx', 'not a zip', /broken\.xlsx/);
  await say('large.csv', Buffer.alloc(1_100_000, 'a,b\n'), /larger than 1 MB/);
});

test('a link to a Google Sheet is a table too', async () => {
  const link = sheetLink('https://docs.google.com/spreadsheets/d/1abcdefghijklmnopqrstuvwxyz0123456789ABCD/edit#gid=5');
  assert.ok(link);
  assert.equal(sheetLink('see https://docs.google.com/spreadsheets/d/1abcdefghijklmnopqrstuvwxyz0123456789ABCD/edit'), null);
  assert.equal(sheetLink('https://example.com/a'), null);
  let asked;
  const answer = (body, init) => async (url, options) => { asked = { url, options }; return new Response(body, init); };
  const read = await readTable({ sheet: link }, answer(toCsv(PLAYERS), { headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="x.csv"; filename*=UTF-8\'\'Players%20-%20Main.csv' } }));
  assert.deepEqual(read, { name: 'Players - Main', rows: PLAYERS });
  assert.equal(new URL(asked.url).hostname, 'docs.google.com');
  assert.equal(asked.options.credentials, 'omit');
  await assert.rejects(readTable({ sheet: link }, answer('<!DOCTYPE html><html>sign in</html>', { headers: { 'content-type': 'text/html' } })), /Google Sheet: /);
  await assert.rejects(readTable({ sheet: link }, answer('x'.repeat(1_100_000))), /Google Sheet: /);
});

test('columns go to the fields with their titles, a row at a time', () => {
  const { rows } = fill(PLAYERS, STRAP);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[1].values, { f0: 'Lee Taylor', f1: 'Forward' });
  assert.deepEqual(rows[1].mark, { column: 'Nr', value: '9', who: { column: 'Name', value: 'Lee Taylor' } });
  const other = fill([['Nr', 'Player', 'Role'], ...PLAYERS.slice(1)], STRAP, { columns: { f0: 'player' } });
  assert.equal(other.rows[0].values.f0, 'Aino Mäki');
  assert.throws(() => fill(PLAYERS, STRAP, { columns: { f0: 'Player' } }), /no column "Player"/);
  assert.throws(() => fill([['A', 'B'], ['1', '2']], STRAP));
});

test('a connected column fills its own field, whatever else has that name', () => {
  const rows = [['Nr', 'Name', 'Player'], ['1', 'Team A', 'Aino']];
  assert.deepEqual(fill(rows, STRAP, { columns: { f0: 'Player' } }).rows[0].values, { f0: 'Aino' });
  assert.deepEqual(fill(rows, STRAP, { columns: { f0: 'Player', f1: 'Player' } }).rows[0].values, { f0: 'Aino', f1: 'Aino' });
  const twice = { ...STRAP, fields: STRAP.fields.map((one) => ({ ...one, title: 'Name' })) };
  assert.deepEqual(fill(rows, twice, { columns: { f0: 'Name', f1: 'Player' } }).rows[0].values, { f0: 'Team A', f1: 'Aino' });
});

test('the row is found again when the table was sorted anew, and not guessed when it is gone', () => {
  const link = { row: { column: 'Nr', value: '9' } };
  const sorted = [PLAYERS[0], ['9', 'Lee Taylor-Jones', 'Forward'], PLAYERS[1], PLAYERS[3]];
  assert.deepEqual(valuesFrom(sorted, STRAP, link), { f0: 'Lee Taylor-Jones', f1: 'Forward' });
  const held = { f0: 'Lee Taylor', f1: 'Forward' };
  assert.deepEqual(changedValues(PLAYERS, sorted, STRAP, link, held), { values: { f0: 'Lee Taylor-Jones' }, kept: [] });
  assert.deepEqual(changedValues(PLAYERS, PLAYERS, STRAP, link, held), { values: {}, kept: [] });
  // Its row is gone: with a list beside it that is told too.
  assert.throws(() => changedValues(PLAYERS, PLAYERS.slice(0, 1).concat([['99', 'Cara', 'Host']]), STRAP, { ...link, lists: { f9: '{x}' } }, held), /Choose a row again/);
  // What a person wrote in the graphic stays, whether the table changed there or not.
  const mine = (hand) => ({ ...link, hand });
  assert.deepEqual(changedValues(PLAYERS, sorted, STRAP, mine({ f1: 'Captain' }), { ...held, f1: 'Captain' }), { values: { f0: 'Lee Taylor-Jones' }, kept: [] });
  assert.deepEqual(changedValues(PLAYERS, sorted, STRAP, mine({ f0: 'LEE' }), { ...held, f0: 'LEE' }), { values: {}, kept: ['Name'] });
  // An agent changed it after that.
  assert.deepEqual(changedValues(PLAYERS, sorted, STRAP, mine({ f0: 'LEE' }), held), { values: { f0: 'Lee Taylor-Jones' }, kept: [] });
  const score = (points) => [['Name', 'Role'], ['Home', points]];
  assert.deepEqual(changedValues(score('3'), score('4'), STRAP, { row: { column: 'Name', value: 'Home' } }, { f0: 'Home', f1: 3 }).values, { f1: '4' });
  // The agent wrote the lines of the list itself, in its own way.
  const list = { lists: { f1: '{Name} | {Role}' } };
  for (const f1 of ['Home |', 'Home | -', 'HOME | ']) assert.deepEqual(changedValues(score(''), score('4'), STRAP, list, { f1 }), { values: { f1: 'Home | 4' }, kept: [] });
  assert.throws(() => changedValues(PLAYERS, [PLAYERS[0], PLAYERS[1]], STRAP, link, held), /"9" is not one row/);
  assert.throws(() => changedValues(PLAYERS, [...PLAYERS, ['9', 'Another', 'Coach']], STRAP, link, held), /"9" is not one row/);
});

test('a graphic stays with the person when the ranks change', () => {
  const ranks = (head, ...rows) => [[head, 'Name', 'Role'], ...rows];
  const before = (head) => ranks(head, ['1', 'Ana', '10'], ['2', 'Ben', '8'], ['3', 'Kim', '5']);
  const next = (head) => ranks(head, ['1', 'Ben', '14'], ['2', 'Ana', '12'], ['3', 'Kim', '9']);
  const go = (link, one, two) => { const said = followedRow(one, two, STRAP, link); return { ...said, values: valuesFrom(two, STRAP, { row: said.row }) }; };
  const chosen = (rows, at) => ({ row: fill(rows, STRAP).rows[at].mark });
  // A rank is no name. A number is kept too, and is the new one after that.
  assert.deepEqual(chosen(before('Rank'), 0).row, { column: 'Name', value: 'Ana' });
  for (const head of ['Rank', '#', 'Nr']) assert.deepEqual(go(chosen(before(head), 0), before(head), next(head)).values, { f0: 'Ana', f1: '12' });
  assert.deepEqual(followedRow(before('#'), next('#'), STRAP, chosen(before('#'), 0)), { row: { column: '#', value: '2', who: { column: 'Name', value: 'Ana' } } });
  // The table is newer than the connection: nothing in it is taken for hers.
  assert.throws(() => valuesFrom(next('#'), STRAP, chosen(before('#'), 0)), /"Ana" is not one row/);
  // Corrected beside its number, and followed. Gone, and somebody that was there before has the number.
  const jersey = ranks('Nr', ['7', 'Ana', 'Host'], ['9', 'Ben', 'Guest'], ['4', 'Kim', 'Guest']);
  assert.deepEqual(followedRow(jersey, ranks('Nr', ['9', 'Ben', 'Guest'], ['7', 'Anna', 'Host']), STRAP, chosen(jersey, 0)), { row: { column: 'Nr', value: '7', who: { column: 'Name', value: 'Anna' } }, was: 'Ana', now: 'Anna', there: false });
  assert.throws(() => followedRow(before('#'), ranks('#', ['1', 'Ben', '14'], ['2', 'Kim', '9']), STRAP, chosen(before('#'), 0)), /"Ana" is not one row/);
  assert.throws(() => go(chosen(before('Rank'), 0), before('Rank'), ranks('Rank', ['1', 'Ben', '14'])), /"Ana" is not one row/);
  // Gone for a while, and then somebody else has the number.
  const gap = ranks('#', ['1', 'Ben', '14'], ['2', 'Kim', '9']);
  assert.throws(() => followedRow(gap, gap, STRAP, chosen(before('#'), 0)), /"Ana" is not one row/);
  // Two of one name elsewhere change nothing for her. Two of her own name: a jersey tells them apart, a rank does not.
  const kims = (head, ...at) => ranks(head, [at[0], 'Ana', '10'], [at[1], 'Kim', '8'], [at[2], 'Kim', '5']);
  assert.deepEqual(go(chosen(kims('#', '1', '2', '3'), 0), kims('#', '1', '2', '3'), ranks('#', ['1', 'Kim', '9'], ['2', 'Ana', '8'], ['3', 'Kim', '5'])).values, { f0: 'Ana', f1: '8' });
  assert.deepEqual(chosen(kims('#', '1', '2', '3'), 1).row, { cells: ['2', 'Kim', '8'] });
  assert.deepEqual(chosen(kims('#', '7', '9', '4'), 1).row, { column: '#', value: '9' });
  const one = chosen(before('#'), 2);
  assert.throws(() => followedRow(before('#'), kims('#', '1', '2', '3'), STRAP, one), /"Kim" is not one row/);
  assert.equal(go(chosen(jersey, 2), jersey, kims('Nr', '7', '9', '4')).values.f1, '5');
});

test('a rank that an agent wrote down holds, and tells who has it now', () => {
  const before = [['Rank', 'Name', 'Role'], ['1', 'Ana', '10'], ['2', 'Ben', '8']];
  const after = [before[0], ['1', 'Ben', '14'], ['2', 'Ana', '12']];
  const link = { row: { column: 'Rank', value: '1' } };
  assert.deepEqual(followedRow(before, after, STRAP, link), { ...link, was: 'Ana', now: 'Ben', there: true });
  assert.deepEqual(followedRow(before, [before[0], ['1', 'Ana', '99']], STRAP, link), link);
});

test('the name counts, and not the country or whatever else is read first', () => {
  const rows = [['Rank', 'Role', 'Name'], ['1', 'Finland', 'Ana'], ['2', 'Sweden', 'Ben']];
  const about = { ...STRAP, fields: [STRAP.fields[1], STRAP.fields[0]] };
  assert.deepEqual(fill(rows, about).rows[0].mark, { column: 'Name', value: 'Ana' });
  // With no such heading it is what the person reads when choosing.
  assert.deepEqual(fill([['Time', 'Programme'], ['19:00', 'News'], ['20:00', 'Sport']], STRAP, { columns: { f0: 'Programme' } }).rows[1].mark, { column: 'Programme', value: 'Sport' });
  // A heading that stands there twice names no column.
  assert.equal(fill([['Nr', 'Name', 'Team', 'Team'], ['1', 'Ana', 'A', 'B'], ['2', 'Ben', 'B', 'A']], STRAP).rows[0].mark.who.column, 'Name');
});

test('an error in the row or among the names is noticed where the person stands now', async () => {
  const { row } = fill([['#', 'Name', 'Role'], ['1', 'Ana', '10'], ['2', 'Ben', '8']], STRAP).rows.map(({ mark }) => ({ row: mark }))[0];
  const broken = (rows, ...cells) => ({ broken: { rows, cells: cells.map(([at, col]) => ({ row: at, col, at: '' })) } });
  assert.equal(await isUnknown(broken([['#', 'Name', 'Role'], ['1', 'Ben', '14'], ['2', 'Ana', '']], [2, 2]), STRAP, { row }), true);
  assert.equal(await isUnknown(broken([['#', 'Name', 'Role'], ['1', 'Ben', ''], ['2', 'Ana', '12']], [1, 2]), STRAP, { row }), false);
  assert.equal(await isUnknown(broken([['#', 'Name', 'Role'], ['1', 'Ben', '14'], ['2', '', '12']], [2, 1]), STRAP, { row }), true);
  // Her name was corrected in the same reading that has an error beside it.
  const shirts = [['#', 'Name', 'Role'], ['7', 'Ana', '10'], ['9', 'Ben', '8']];
  const [{ mark }] = fill(shirts, STRAP).rows;
  assert.equal(await isUnknown(broken([shirts[0], ['7', 'Anna', ''], shirts[2]], [1, 2]), STRAP, { row: mark }, shirts), true);
  assert.equal(await isUnknown(broken([shirts[0], ['7', 'Anna', '11'], ['9', 'Ben', '']], [2, 2]), STRAP, { row: mark }, shirts), false);
});

test('rows that no column tells apart are known by all their cells', () => {
  const rows = [['Name', 'Role'], ['Kim', 'Host'], ['Kim', 'Guest'], ['Lee', 'Guest']];
  const { mark } = fill(rows, STRAP).rows[1];
  assert.deepEqual(mark, { cells: ['Kim', 'Guest'] });
  assert.equal(placeOf([rows[0], rows[2], rows[1]], mark), 1);
  assert.equal(placeOf([rows[0], rows[1]], mark), -1);
});

test('a graphic that lists rows takes the whole table', () => {
  const teams = [['Team', 'Points'], ['Home', '12'], ['Away', '9']];
  const about = { ...STRAP, fields: [{ field: 'f2', ftype: 'textarea', title: 'Rows', value: '' }] };
  const link = { lists: { f2: '{Team} | {Points}' } };
  assert.deepEqual(valuesFrom(teams, about, link), { f2: 'Home | 12\nAway | 9' });
  assert.throws(() => valuesFrom([['Club', 'Points'], ['Home', '12']], about, link), /no column "Team"/);
});

test('a field takes the value beside a name, and a name that is gone or there twice is told', () => {
  const at = (...rows) => [['REHEARSAL'], ...rows];
  const now = at(['Counted %', '38,4'], ['', 'Updated', '20:15'], ['Seats', '200']);
  const link = { cells: { f0: 'counted %', f1: 'Updated' } };
  assert.deepEqual(valuesFrom(now, STRAP, link), { f0: '38,4', f1: '20:15' });
  assert.deepEqual(fill(now, STRAP, link).rows, []);
  // Also when the sheet has no heading, and when the rows changed places.
  const later = [['Updated', '22:40'], ['Counted %', '97,9']];
  assert.deepEqual(changedValues(now, later, STRAP, link, { f0: '38,4', f1: '20:15' }), { values: { f0: '97,9', f1: '22:40' }, kept: [] });
  assert.throws(() => valuesFrom(at(['Counted %', '1']), STRAP, link), /no "Updated" any more/);
  assert.throws(() => valuesFrom([...now, ['Updated', '1']], STRAP, link), /"Updated" more than once/);
  // A name that no field has now changes nothing for the others, and one row can fill the rest.
  assert.deepEqual(fill(PLAYERS, STRAP, { cells: { f9: '7' } }), fill(PLAYERS, STRAP));
  assert.deepEqual(valuesFrom(PLAYERS, STRAP, { cells: { f0: '9' }, row: { column: 'Nr', value: '7' } }), { f0: 'Lee Taylor', f1: 'Goalkeeper' });
  // What an agent left there from another table does not stop it.
  const [left] = Object.values(readLinks(JSON.stringify({ a: { table: 'a.csv', ...link, columns: {}, lists: {}, row: { column: 'Nr', value: '9' } } })));
  assert.deepEqual(valuesFrom(now, STRAP, left), { f0: '38,4', f1: '20:15' });
  assert.deepEqual(valuesFrom(now, STRAP, { ...left, cells: { f0: 'Counted %' } }), { f0: '38,4' });
  // Emptied, all of it is empty, a picture too.
  const photo = { ...STRAP, fields: [STRAP.fields[0], { field: 'f1', ftype: 'filelist', title: 'Photo', value: 'images/a.png' }] };
  assert.deepEqual(valuesFrom([['Name', ''], ['Photo', '']], photo, { cells: { f0: 'Name', f1: 'Photo' } }), { f0: '', f1: '' });
  // Read as the cells of a row are: a menu by its words, and a number that is none is refused.
  const typed = { ...STRAP, fields: [{ field: 'f0', ftype: 'dropdown', title: 'Team', value: 'a', items: [{ text: 'Alpha', value: 'a' }, { text: 'Beta', value: 'b' }] }, { field: 'f1', ftype: 'number', title: 'Points', value: '1' }] };
  const both = { cells: { f0: 'Team', f1: 'Points' } };
  assert.deepEqual(valuesFrom([['Team', 'Beta'], ['Points', '3']], typed, both), { f0: 'b', f1: '3' });
  assert.throws(() => valuesFrom([['Team', 'Beta'], ['Points', 'n/a']], typed, both), /^Error: Points cannot be "n\/a"/);
  assert.throws(() => valuesFrom([['Team', 'Gone'], ['Points', '3']], typed, both), /^Error: Team cannot be "Gone"/);
  assert.deepEqual(valuesFrom([['Team', ''], ['Points', '']], typed, both), { f1: '' });
  // The list of a graphic is left alone when only another field is named.
  const ticker = { ...STRAP, type: 'ticker' };
  assert.deepEqual(valuesFrom(now, ticker, { cells: { f1: 'Updated' } }), { f1: '20:15' });
  assert.deepEqual(readLinks(JSON.stringify({ a: { table: 'a.csv', ...link } })), { a: { table: 'a.csv', ...link } });
});

test('what an agent wrote about the tables is read with care', () => {
  assert.deepEqual(readLinks('not json'), {});
  assert.deepEqual(readLinks('[]'), {});
  assert.deepEqual(readLinks(JSON.stringify({ strap: { table: 'a.csv', columns: { f0: 1 }, row: { column: 'Nr', value: '9' }, extra: 1 }, other: { table: 3 }, none: null })), { strap: { table: 'a.csv', row: { column: 'Nr', value: '9' } } });
});

test('values are written into the page and its list of fields', async (t) => {
  const at = await folder(t);
  const page = `<html><head><script id="spx-template-definition">window.SPXGCTemplateDefinition = { "DataFields": [
  { "field": "f0", "ftype": "textfield", "title": "Name", "value": "Maya" }, { "field": "f1", "ftype": "textarea", "title": "Rows", "value": "" } ] };</script></head><body><span id="f0">Maya</span><div id="f1"><b>drawn</b></div></body></html>`;
  await fs.writeFile(path.join(at, 'a.html'), page);
  await fs.writeFile(path.join(at, 'a.ograf.json'), JSON.stringify({ v_noacg: { type: 'lower-third' } }));
  assert.equal(await setValues(at, 'a.html', { f0: 'Lee "L" </script>', f1: 'a | b\nc | d' }), true);
  assert.deepEqual(await valuesOf(at, 'a.html'), { f0: 'Lee "L" </script>', f1: 'a | b\nc | d' });
  assert.match(await fs.readFile(path.join(at, 'a.html'), 'utf8'), /<div id="f1"><b>drawn<\/b><\/div>/);
  assert.equal(await setValues(at, 'a.html', { f1: 'a | b\nc | d' }), false);
  const about = await graphicAbout(at, 'a.html');
  assert.equal(about.type, 'lower-third');
  assert.equal(about.fields.length, 2);
});

test('a text that was replaced in one graphic is found in the others, and nothing by chance', () => {
  const before = { lines: { f0: '7 | Aino | Icebreakers\n9 | Lee | Foxes' }, bug: { f0: 'ICEBREAKERS', f1: '7' }, soon: { f0: 'Foxes against Icebreakers' }, other: { f0: 'Icebreakersson' } };
  const after = { ...before, lines: { f0: '9 | Lee | Foxes\n8 | Aino | Icebears' } };
  const old = [['Nr', 'Name', 'Team'], ['7', 'Aino', 'Icebreakers'], ['9', 'Lee', 'Foxes']];
  assert.deepEqual(stillThere(before, after, old), [{ text: 'Icebreakers', graphics: ['bug', 'soon'] }]);
  assert.deepEqual(stillThere(before, before, old), []);
  // Rows that changed places replaced nothing.
  assert.deepEqual(stillThere(before, { ...before, lines: { f0: '9 | Lee | Foxes\n7 | Aino | Icebreakers' } }, old), []);
  // A sample text came from no spreadsheet.
  assert.deepEqual(stillThere(before, after, [['Nr', 'Name']]), []);
  // The new name can hold the old one, and numbers are elsewhere by chance.
  assert.deepEqual(stillThere({ a: { f0: 'Foxes', f1: '0.4' }, b: { f0: '-0.4' } }, { a: { f0: 'Foxes HC', f1: '-0.4' }, b: { f0: '-0.4' } }, [['Foxes', '0.4']]), []);
  assert.deepEqual(stillThere({ a: { f0: '24:18' }, b: { f0: '24:18' } }, { a: { f0: '25:18' }, b: { f0: '24:18' } }, [['24:18']]), []);
  // Another match is no other name, while the league table still has both teams.
  const match = [{ next: { f0: 'Foxes', f1: 'Bears' }, league: { f0: '1 | Foxes\n2 | Bears\n3 | Wolves' } }, { next: { f0: 'Wolves', f1: 'Bears' }, league: { f0: '1 | Foxes\n2 | Bears\n3 | Wolves' } }];
  assert.deepEqual(stillThere(...match, old, [['Place', 'Team'], ['1', 'FOXES'], ['2', 'Bears'], ['3', 'Wolves']], ['league']), []);
  // One that was typed by hand and shows the team that left is named.
  assert.deepEqual(stillThere(...match.map((one) => ({ ...one, bug: { f0: 'FOXES' } })), old, [['1', 'Foxes']], ['next', 'league']), [{ text: 'Foxes', graphics: ['bug'] }]);
  // Another team with the old name in its own is not the old one.
  assert.deepEqual(stillThere(...match.map((one) => ({ ...one, bug: { f0: 'Foxes II' } })), old, [['1', 'Foxes'], ['2', 'Foxes II']], ['next', 'league']), []);
  assert.deepEqual(stillThere(...match, old), [{ text: 'Foxes', graphics: ['league'] }]);
});

test('a text file is no table', () => {
  assert.deepEqual(['notes.txt', 'a.csv', 'a.tsv', 'a.xlsx', 'a.json'].map((name) => isTable(name)), [false, true, true, true, true]);
});

test('what depends on a cell with an error in it is not known, for every kind of field', async () => {
  const kinds = [['textfield', 'Title', 'Cup'], ['number', 'Score', '3'], ['dropdown', 'Team', 'red'], ['checkbox', 'Live', '1'], ['color', 'Shade', '#ff0000'], ['textarea', 'Note', 'Final'], ['textfield', 'Place', 'Oslo']];
  const about = { type: 'blank', template: { js: '' }, assets: [], fields: kinds.map(([ftype, title, value], i) => ({ field: `f${i}`, ftype, title, value, ...(ftype === 'dropdown' && { items: [{ text: 'Red', value: 'red' }, { text: 'Blue', value: 'blue' }] }) })) };
  const all = valueRows(about);
  const without = (rows, row, col) => ({ rows: rows.map((cells, r) => cells.map((cell, c) => (r === row && c === col ? '' : cell))), cells: [{ row, col, at: 'X' }] });
  const table = [kinds.map(([, title]) => title), kinds.map(([, , value]) => value)];
  const columns = Object.fromEntries(kinds.map(([, title], i) => [`f${i}`, title]));
  for (const [i, [, title, value]] of kinds.entries()) {
    const row = all.findIndex((cells) => cells.includes(title));
    const broken = without(all, row, all[row].lastIndexOf(value));
    const read = await sheetValues(about, { name: 'one', rows: broken.rows, broken });
    assert.deepEqual([read.unknown, Object.keys(read.values).length, read.values[`f${i}`]], [[`f${i}`], kinds.length - 1, undefined], title);
    const mark = { column: i ? 'Title' : 'Place', value: i ? 'Cup' : 'Oslo' };
    const cell = without(table, 1, i);
    assert.equal(await isUnknown({ rows: cell.rows, broken: cell }, about, { columns, row: mark }), true, title);
    const { [`f${i}`]: _, ...others } = columns;
    if (i > 1) assert.equal(await isUnknown({ rows: cell.rows, broken: cell }, { ...about, fields: about.fields.filter((_, at) => at !== i) }, { columns: others, row: mark }), false, title);
  }
});

test('a cell with an error in the row of another graphic is no reason to stop, unless the graphic lists the whole table', async () => {
  const about = { type: 'blank', template: { js: '' }, assets: [], fields: [
    { field: 'f0', ftype: 'textfield', title: 'Name', value: 'Aino' },
    { field: 'f1', ftype: 'dropdown', title: 'Team', value: 'blue', items: [{ text: 'Red', value: 'red' }, { text: 'Blue', value: 'blue' }] },
    { field: 'f2', ftype: 'textarea', title: 'All', value: '' }] };
  const link = { columns: { f0: 'Name', f1: 'Team' }, row: { column: 'Name', value: 'Aino' } };
  const rows = (own, other) => [['Name', 'Team', 'Points'], ['Aino', own, '3'], ['Lee', other, '']];
  const unknown = (table, row, col, more) => isUnknown({ broken: { rows: table, cells: [{ row, col }] } }, about, { ...link, ...more });
  assert.deepEqual(valuesFrom(rows('blue', ''), about, link), { f0: 'Aino', f1: 'blue' });
  assert.equal(await unknown(rows('blue', ''), 2, 1), false);
  assert.equal(await unknown(rows('', 'red'), 1, 1), true);
  assert.equal(await unknown(rows('blue', ''), 2, 1, { lists: { f2: '{Name} | {Team}' } }), true);
  assert.equal(await unknown(rows('blue', ''), 2, 1, { lists: { f2: '{Name} | {Points}' } }), false);
});

test('a name that a graphic looks for can be under the error', async () => {
  const about = { type: 'blank', template: { js: '' }, assets: [], fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: 'Aino' }, { field: 'f1', ftype: 'number', title: 'Score', value: '3' }] };
  const link = { columns: { f1: 'Score' }, row: { column: 'Name', value: 'Aino' } };
  const unknown = (rows, at, more) => isUnknown({ broken: { rows, cells: at.map(([row, col]) => ({ row, col })) } }, about, { ...link, ...more });
  const table = [['Name', 'Score', 'Average'], ['', '9', '1'], ['', '10', '2']];
  assert.equal(await unknown(table, [[1, 0]]), true);
  assert.equal(await unknown(table, [[1, 0], [2, 0]]), true);
  assert.equal(await unknown([['Name', '', 'Average'], ['Aino', '9', '1']], [[0, 1]]), true);
  assert.equal(await unknown([['', 'Score', 'Average'], ['Aino', '9', '1']], [[0, 0]]), true);
  assert.equal(await unknown(table, [[1, 0]], { row: { cells: ['Aino', '9', '1'] } }), true);
  assert.equal(await unknown([['', '3'], ['Score', '4']], [[0, 0]], { columns: undefined, row: undefined, cells: { f0: 'Title', f1: 'Score' } }), true);
  // Aino's row was taken out long ago, or is there: the error is somewhere else.
  assert.equal(await unknown([['Name', 'Score', 'Average'], ['Lee', '9', '']], [[1, 2]]), false);
  assert.equal(await unknown([['Name', 'Score', 'Average'], ['Aino', '9', '1'], ['', '10', '2']], [[2, 0]]), false);
});

test('a value of an older sheet is known by its name, and found in a text only where it cannot be chance', () => {
  const before = [['Situation'], ['', 'Counted %', '38.4'], ['Status', 'Open'], ['Votes', '100'], ['Same', 'yes']];
  const after = [['Situation'], ['', 'Counted %', '97.9'], ['Status', 'Closed'], ['Votes', '250'], ['Same', 'yes']];
  assert.deepEqual(replacedValues(before, after).map(({ old }) => old), ['38.4', 'Open', '100']);
  assert.deepEqual([['38.4 %', '38.4'], ['Counted 38.4 %', '38.4'], ['Updated 20:15', '20:15'], ['Open', 'Open'], ['100 %', '100']].map(([text, value]) => showsValue(text, value)), [true, true, true, true, true]);
  assert.deepEqual([['Open Championship', 'Open'], ['1.100 km', '100'], ['138.4', '38.4']].map(([text, value]) => showsValue(text, value)), [false, false, false]);
});
