// What a running order means, for the strip, the chat and "Add to Playout".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SHOW_ROW_KINDS } from '../src/shared/studio.mjs';
import { addedBy, againstSent, arranged, behind, besides, changes, changeWords, count, cuesOf, doubles, duplicated, equipmentGoes, fault, inTheFile, missing, moved, nameless, partFor, plannedNames, readRundown, renamed, renamedSince, replaced, rowsInStudio, samePlan, seen, sentWith, shown, stillOld, strip, toBoxes, valuesOfCue, waiting } from '../src/show.mjs';
import { SHOWS } from './shows/shows.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const row = (graphic, label = graphic, more = {}) => ({ graphic, label, ...more });
const light = (label, address = '/go', more = {}) => ({ label, osc: { device: 'Desk', address, ...more } });
const devices = [{ name: 'Desk', host: '10.0.0.5', port: 53000 }];
const graphics = (...titles) => titles.map((title) => ({ name: title.toLowerCase().replaceAll(' ', '-'), title }));
const labels = (rundown) => rundown.cues.map(({ label }) => label);
const frozen = (value) => { if (typeof value === 'object' && value !== null) Object.values(Object.freeze(value)).forEach(frozen); return value; };

/** One of every kind of row, with as much left out as may be. */
const every = frozen({
  cues: [
    row('Winner'),
    { label: 'Lights', osc: { device: 'Desk', address: '/go', args: ['main', 5, { f: 0.5 }], out: { address: '/off' } } },
    { label: 'Dimmer', osc: { device: 'Later', address: '/dim' } },
    { label: 'Marker', http: { url: 'http://10.0.0.6/mark', body: 'a\nb' } },
    { label: 'Note', midi: { type: 'note-on', channel: 2, data1: 60 } },
    { label: 'Program', midi: { type: 'program', channel: 1, data1: 4, port: 'X32' } },
    { label: 'Next cue', midi: { type: 'show', show: { command: 'go' } } },
    { label: 'Cue 12.10', midi: { type: 'show', show: { command: 'go', cue: '12.10', list: '1', device: '3', format: 'sound' } } },
    { label: 'Camera', companion: { page: 1, row: 0, column: 2, name: 'Wide', pageName: 'Cameras' } },
    { label: 'Timer', companion: { address: '10.0.0.7:8000', page: 2, row: 1, column: 0, anyName: true, pageName: 'Clocks' } },
    { label: 'Film', clip: { name: 'Sponsor film' }, note: 'After the first round' },
    { label: 'Applause', clip: { name: 'Applause', kind: 'sound' } },
  ],
  devices: [...devices, { name: 'Later' }],
});

test('what the only cue of a graphic says goes into its boxes, and nobody can tell which of several is meant', () => {
  const rundown = { cues: [{ graphic: 'Name', label: 'Name', values: { f0: 'Maya', f1: 'Host', gone: 'x' } }, { graphic: 'Table', label: 'One', values: { f0: 'A' } }, { graphic: 'Table', label: 'Two' }, { graphic: 'Clock', label: 'Clock', values: { f0: '5' } }], pins: [{ cue: 'Name' }] };
  const { rundown: next, fields } = toBoxes(rundown, 'Name', { f0: 'Anna', f1: 'Host' });
  assert.deepEqual(fields, { f0: { value: 'Maya', was: 'Anna' } });
  assert.deepEqual(next, { ...rundown, cues: [{ graphic: 'Name', label: 'Name', values: { f1: 'Host', gone: 'x' } }, ...rundown.cues.slice(1)] });
  assert.deepEqual(toBoxes(rundown, 'Clock', { f0: '0' }).rundown.cues[3], { graphic: 'Clock', label: 'Clock' });
  for (const title of ['Table', 'Nobody']) assert.deepEqual(toBoxes(rundown, title, { f0: 'B' }), { rundown, fields: {} });
  assert.deepEqual(toBoxes(null, 'Name', { f0: 'B' }), { rundown: null, fields: {} });
});

test('a graphic that got more than its planned name is still the planned one, where only one can be meant', () => {
  const rundown = { cues: ['Opening', 'Name Strap', 'Menu', 'Strap'].map((graphic) => ({ graphic, label: graphic })) };
  const names = (...titles) => Object.fromEntries(plannedNames(rundown, ['Opening', ...titles].map((title) => ({ name: title, title })), (name) => name !== 'Opening'));
  assert.deepEqual(names('Salt and Smoke — Name Strap', 'Salt and Smoke: menu', 'STRAP'), { 'Salt and Smoke — Name Strap': 'Name Strap', 'Salt and Smoke: menu': 'Menu', STRAP: 'Strap' });
  // Another graphic, two that fit, one that the order knows, and one that was there.
  for (const other of ['Guest menu', 'Pre-Menu', 'Drinks/Menu', 'Salt–Menu']) assert.deepEqual(names(other), {});
  assert.deepEqual(names('A - Menu', 'B - Menu'), {});
  const two = [{ name: 'old', title: 'A: Menu' }, { name: 'new', title: 'B: Menu' }];
  assert.deepEqual(plannedNames(rundown, two, (name) => name === 'new'), new Map());
  assert.deepEqual(plannedNames(rundown, two.slice(0, 1), () => false), new Map());
  assert.deepEqual(plannedNames(null, two, () => true), new Map());
  // Three versions of one are one.
  const versions = ['m-version-1', 'm-version-2'].map((name) => ({ name, title: 'A: Menu', set: 'm' }));
  assert.deepEqual(plannedNames(rundown, versions, () => true), new Map([['m-version-1', 'Menu'], ['m-version-2', 'Menu']]));
  assert.deepEqual(plannedNames(rundown, versions, (name) => name === 'm-version-2'), new Map());
});

test('the strip follows the running order, with a place for what is not made', () => {
  const rundown = { cues: [row('Title'), light('Light'), row('Name', 'Host'), row('Table'), row('Name', 'Guest')], devices };
  const there = [...graphics('Extra', 'Name'), { name: 'title', title: ' Title ' }];
  const tiles = strip(rundown, there);
  assert.deepEqual(tiles.map(({ title, state }) => `${title} ${state}`), ['Title made', 'Name made', 'Table planned', 'Extra made']);
  assert.deepEqual([missing(tiles), count(tiles)], [['Table'], { made: 3, all: 4 }]);
  // An untouched template is there and still to be made, also without a running order.
  assert.deepEqual(count(strip(rundown, there, ['name'])), { made: 2, all: 4 });
  // One that is still being made has its place and its state, and does not count as made.
  assert.deepEqual(strip(rundown, there, [], ['name']).map(({ state }) => state).filter((one) => one === 'making').length, 1);
  assert.deepEqual(count(strip(rundown, there, [], ['name'])), { made: 2, all: 4 });
  assert.deepEqual(strip(null, there, ['name']).map(({ name, state }) => [name, state]), [['extra', 'made'], ['name', 'bare'], ['title', 'made']]);
  // The order stays when the last one is made.
  assert.deepEqual(strip(rundown, [...there, ...graphics('Table')]).map(({ title }) => title), ['Title', 'Name', 'Table', 'Extra']);
});

test('the cues of a graphic for the screen, and what each puts on the picture', () => {
  const rundown = {
    cues: [row('Name', 'Host', { values: { f0: 'Anna\nVirtanen', f1: '', f2: '#ff0000', f3: 'images/anna.png', f4: 7, f5: ['no'] } }), light('Light'), row('Title'), row(' Name ', '', { values: { f0: 'Lina\u202E', gone: 'x' } }), row('Name', 'Bare')],
    devices, data: { home: { name: 'Kettula' }, list: {} }, bindings: { ' Name ': { f1: 'home.name', f6: 'list', f7: 'no.where' } },
  };
  assert.deepEqual(cuesOf(rundown, 'Name'), [{ label: 'Host', says: 'Anna Virtanen · 7' }, { label: 'Name', says: 'Lina⟨U+202E⟩ · x' }, { label: 'Bare', says: '' }]);
  // The words of an only cue stand below the picture.
  assert.deepEqual([cuesOf(rundown, 'Title'), cuesOf(rundown, 'Other'), cuesOf(null, 'Name')], [[], [], []]);
  const own = { f0: 'Name', f1: 'Team', f4: '1', f6: 'a', f7: 'b' };
  assert.deepEqual(valuesOfCue(rundown, 'Name', 0, own), { f0: 'Anna\nVirtanen', f1: 'Kettula', f4: '7', f6: 'a', f7: 'b' });
  assert.deepEqual(valuesOfCue(rundown, 'Name', 2, own), { ...own, f1: 'Kettula' });
  assert.deepEqual(valuesOfCue({ cues: rundown.cues }, 'Name', 1, own), { ...own, f0: 'Lina\u202E' });
  // A list of plain values has a line for each, as in Studio.
  assert.equal(valuesOfCue({ ...rundown, data: { news: ['First', 2] }, bindings: { Name: { f0: ' news ' } } }, 'Name', 0, own).f0, 'First\n2');
  assert.deepEqual([valuesOfCue(rundown, 'Name', 3, own), valuesOfCue(null, 'Name', 0, own)], [null, null]);
});

test('one title for two graphics is told, and versions of one graphic are not two', () => {
  assert.deepEqual(doubles([{ title: 'Name' }, { title: 'Name ' }, { title: 'Title' }]), ['Name']);
});

test('the finished shows have no fault, and their equipment and clip are read', () => {
  for (const { graphics: made, rundown, second } of Object.values(SHOWS)) {
    assert.equal(fault(rundown, made.map(({ name }) => name)), null);
    assert.equal(fault(second.rundown(rundown), [...made, ...second.graphics ?? []].map(({ name }) => name)), null);
  }
  const { graphics: made, rundown } = SHOWS.hockey;
  const rows = rowsInStudio(rundown, made.map(({ name }) => name));
  assert.deepEqual(rows[6], { row: 6, label: 'Goal light', note: 'Not tested yet.', folder: 'Goal moment', needs: 'approval', kind: 'osc', to: 'Lighting desk, 192.168.1.50, port 53000', take: '/cue/goal/start' });
  assert.deepEqual(waiting(rundown, rows), [{ folder: 'Goal moment', graphics: ['Goal'], for: ['Goal light'] }]);
});

test('a cue that only shows a graphic goes by its name when nobody wrote another', async (t) => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-show-'));
  t.after(() => fs.rmSync(at, { recursive: true, force: true }));
  // As an agent wrote it: two cues without a name, and a light that has to have one.
  fs.writeFileSync(path.join(at, 'rundown.json'), JSON.stringify({ cues: [{ graphic: 'Goal', note: 'Next' }, { graphic: 'Title', label: '' }, { graphic: 'Goal', label: 'Again' }, light('Light')], devices }));
  const read = await readRundown(at);
  assert.deepEqual([labels(read), fault(read, ['Goal', 'Title'])], [['Goal', 'Title', 'Again', 'Light'], null]);
  fs.writeFileSync(path.join(at, 'rundown.json'), JSON.stringify({ cues: [{ graphic: 'Goal', label: 5 }, { osc: { device: 'Desk', address: '/go' } }], devices }));
  const odd = await readRundown(at);
  assert.match(fault(odd, ['Goal']).text, /^Row 1 .*needs a `label`/);
  assert.match(fault({ ...odd, cues: odd.cues.slice(1) }, ['Goal']).text, /^Row 1 .*needs a `label`/);
});

test('a text that was replaced is named for as long as a cue says it and the graphic does not', () => {
  const rundown = { cues: [row('Topic', 'One', { values: { f0: 'Sleep' } }), row('Topic', 'Two', { values: { f0: 'Bread' } })] };
  const known = [{ title: 'Topic', label: 'One', text: 'Sleep' }, { title: 'Topic', label: 'One', text: 'Sleep' }, { title: 'Topic', label: 'Two', text: 'Music' }, { title: 'Gone', label: 'One', text: 'Sleep' }];
  assert.deepEqual(stillOld(rundown, known, { Topic: { f0: 'Buses' } }), [known[0]]);
  // Undo brought the old text back, or the cue was changed.
  assert.deepEqual(stillOld(rundown, known, { Topic: { f0: 'Sleep' } }), []);
  assert.deepEqual(stillOld({ cues: [row('Topic', 'One', { values: { f0: 'Buses' } })] }, known, { Topic: { f0: 'Buses' } }), []);
});

test('a fault names its row in the file, and a name must be one row in the whole file', () => {
  const wrong = (cues, more = {}) => fault({ cues, devices, ...more }, ['Goal', 'Title'])?.text;
  assert.match(wrong([row('Title'), row('Goal'), light('Light', 'go')]), /^Row 3 of rundown\.json \(“Light”\) .*starts with \//);
  assert.match(wrong([{ label: 'Both', graphic: 'Goal', clip: { name: 'x' } }]), /^Row 1 .*holds `graphic` and `clip`/);
  assert.match(wrong([{ label: 'Unlocked', ...light('x'), control: {} }]), /only NoaCG Studio writes/);
  assert.match(wrong([null]), /^Row 1 .*is not an object/);
  assert.match(wrong([{ graphic: 'Goal' }]), /needs a `label`/);
  assert.match(wrong([row('Goal', 'Goal', { duration: 0 })]), /duration/);
  assert.match(wrong([row('Goal', 'Goal', { values: { f0: 1 } })]), /texts only/);
  assert.match(wrong([light('Light')], { devices: [] }), /names the device "Desk"/);
  // The light and the graphic have one label: without the graphic, the folder would quietly mean the light.
  assert.match(wrong([row('Goal'), light('Goal')], { folders: [{ name: 'Moment', cues: ['Goal'], mode: 'together' }] }), /2 cues share/);
  assert.equal(wrong([row('Goal'), light('Goal')]), undefined);
  // What a part of the file would lose without a word is told from the whole.
  assert.match(wrong([row('Goal')], { bindngs: {} }), /has "bindngs"/);
  for (const name of ['Gaol', ' Goal']) assert.match(wrong([row('Goal')], { data: { x: 1 }, bindings: { [name]: { f0: 'x' } } }), /no graphic has exactly that name/);
  assert.equal(wrong([row('Later')], { data: { x: 1 }, bindings: { Later: { f0: 'x' }, Goal: { f0: 'x' } } }), undefined);
  // A name that may be the one of a graphic that cannot be read holds up nothing else.
  const broken = { cues: [row('Goal')], devices, data: { x: 1 }, folders: [{ name: 'Moment', cues: ['Goal', 'Broken'] }], bindings: { Broken: { f0: 'x' }, Goal: { f0: 'x' } } };
  assert.ok(fault(broken, ['Goal']));
  assert.deepEqual(nameless(broken, ['Goal']), ['Broken']);
  const all = ['Goal', ...nameless(broken, ['Goal'])];
  assert.equal(fault(broken, all), null);
  assert.deepEqual(partFor(broken, { titles: ['Goal'], all }).torn, [{ name: 'Moment', without: ['Broken'] }]);
  assert.match(wrong([row('Goal ')]), /^Row 1 .*a space before or after/);
  assert.match(wrong([row('Goal', 'x'.repeat(121))]), /more than 120/);
  assert.match(wrong([row('Goal', 'Goal', { note: 'x'.repeat(501) })]), /more than 500/);
  assert.equal(wrong([row('Goal', 'Goal', { values: null })]), undefined);
  // Studio makes a row for a graphic without one, and a folder can name it.
  assert.equal(wrong([row('Goal')], { folders: [{ name: 'Start', cues: ['Title'] }] }), undefined);
});

test('a sentence of the command names the row of the project\'s file', () => {
  const rundown = { cues: [row('Left out'), row('Goal'), light('Light')] };
  assert.equal(inTheFile('Production cue 2 ("Light") `osc` needs an address.', rundown, [1, 2]), 'Row 3 of rundown.json (“Light”) `osc` needs an address.');
  assert.equal(inTheFile('--rundown cue 1: "values" must all be strings.', rundown, [1, 2]), 'Row 2 of rundown.json (“Goal”): "values" must all be strings.');
  assert.equal(inTheFile('Not signed in.', rundown, [1, 2]), 'Not signed in.');
});

test('a graphic that is left out takes what is its own, and nothing else', () => {
  const rundown = frozen({
    cues: [row('Title'), row('Goal'), light('Light'), row('Table'), row('Goal', 'Goal again')],
    folders: [{ name: 'Moment', cues: ['Goal', 'Light'], mode: 'together' }, { name: 'Only goals', cues: ['Goal again'] }, { name: 'Start', cues: ['Title', 'Name'] }],
    pins: [{ cue: 'Goal' }, { cue: 'Light' }, { folder: 'Only goals' }, { graphic: 'Goal' }, { graphic: 'Table' }, { folder: 'Moment' }],
    devices: [...devices, { name: 'Spare' }],
    data: { home: 1 }, bindings: { Goal: { f0: 'home', f1: 'sheet.goals.values.a' }, Table: { f0: 'sheet.table.lines' } },
    sheets: [{ name: 'goals' }, { name: 'table' }, { name: 'nobody' }],
  });
  const all = ['Title', 'Goal', 'Table', 'Name'];
  const part = partFor(rundown, { titles: ['Title', 'Table'], all, equipment: true });
  assert.deepEqual([labels(part.rundown), part.rows], [['Title', 'Light', 'Table'], [0, 2, 3]]);
  assert.deepEqual(part.rundown.folders, [{ name: 'Moment', cues: ['Light'], mode: 'together' }, { name: 'Start', cues: ['Title'] }]);
  assert.deepEqual(part.torn, [{ name: 'Moment', without: ['Goal'] }, { name: 'Start', without: ['Name'] }]);
  assert.deepEqual(part.rundown.pins, [{ cue: 'Light' }, { graphic: 'Table' }, { folder: 'Moment' }]);
  assert.deepEqual([part.rundown.bindings, part.rundown.sheets, part.rundown.data, part.idle], [{ Table: { f0: 'sheet.table.lines' } }, [{ name: 'table' }], { home: 1 }, ['nobody']]);
  assert.deepEqual(part.rundown.devices, rundown.devices);
  // What is left makes a production without a complaint.
  assert.equal(fault({ ...part.rundown, sheets: undefined }, ['Title', 'Table']), null);

  // The other shape: no light, no device, and the folder that held nothing else is gone.
  const other = partFor(rundown, { titles: ['Name'], all });
  assert.deepEqual([labels(other.rundown), other.rundown.devices, other.rundown.folders], [['Name'], undefined, [{ name: 'Start', cues: ['Name'] }]]);
  assert.equal(rowsInStudio(other.rundown, ['Name'], other.rows)[0].row, null);
  // One that is there takes graphics and their cues only.
  assert.deepEqual(partFor(rundown, { titles: ['Goal'], all, equipment: true, existing: true }).rundown, { cues: [rundown.cues[1], rundown.cues[4]] });
});

test('equipment goes to one production, whichever graphics come or go', () => {
  const goes = (now) => { const { goes: yes, where, offer } = equipmentGoes({ taken: null, ...now }); return [yes, where, offer]; };
  assert.deepEqual(goes({ upright: false, hasWide: true }), [true, null, false]);
  assert.deepEqual(goes({ upright: true, hasWide: true }), [false, null, true]);
  assert.deepEqual(goes({ upright: true, hasWide: false }), [true, null, false]);
  // The upright one took them. A wide graphic was made later, and then deleted.
  const taken = { id: 'p1', name: 'Phone show' };
  assert.deepEqual(goes({ upright: false, hasWide: true, taken }), [false, 'Phone show', true]);
  assert.deepEqual(goes({ upright: true, hasWide: false, taken }), [false, 'Phone show', true]);
  assert.deepEqual(goes({ upright: false, hasWide: true, taken, here: true }), [true, 'Phone show', false]);
  assert.deepEqual(goes({ upright: false, hasWide: true, existing: true, here: true }), [false, null, false]);
});

test('every kind of message is said whole, with what the file left out', () => {
  const rows = rowsInStudio(every, ['Winner', 'Unnamed']);
  const said = Object.fromEntries(rows.filter(({ take }) => take).map(({ label, to, take, out }) => [label, [to, take, ...(out ? [out] : [])]]));
  assert.deepEqual(said, {
    Lights: ['Desk, 10.0.0.5, port 53000', '/go “main” 5 0.5 (decimal)', '/off'],
    Dimmer: ['Later, address to fill in, port 8000', '/dim'],
    Marker: ['http://10.0.0.6/mark', 'POST, with the text: a\nb'],
    Note: ['MIDI output to choose in Playout', 'Note on, channel 2, note 60, velocity 127'],
    Program: ['X32', 'Program change, channel 1, program 4'],
    'Next cue': ['MIDI output to choose in Playout', 'Show Control: go, the desk\'s next cue, lighting, every device'],
    'Cue 12.10': ['MIDI output to choose in Playout', 'Show Control: go, cue 12.10 of list 1, sound, device 3'],
    Camera: ['Companion, 127.0.0.1:8000', 'Press the button in row 0, column 2 of page 1, “Cameras”: “Wide”'],
    Timer: ['Companion, 10.0.0.7:8000', 'Press the button in row 1, column 0 of page 2, “Clocks”: whatever its text is then'],
  });
  assert.deepEqual(rows.filter(({ needs }) => needs === 'file').map(({ label, kind, file, note }) => [label, kind, file, note]), [['Film', 'clip', 'Sponsor film', 'After the first round'], ['Applause', 'sound', 'Applause', undefined]]);
  assert.deepEqual(rows.at(-1), { row: null, label: 'Unnamed', graphic: 'Unnamed' });
  // A new kind of row in Studio needs words here.
  assert.deepEqual(SHOW_ROW_KINDS.filter((kind) => !every.cues.some((cue) => cue[kind])), []);
});

test('two cues with one label keep their own messages when a folder gathers the rows', () => {
  const rundown = { cues: [light('Light', '/one'), row('Title'), light('Light', '/two'), row('Goal'), light('Third', '/three')], devices, folders: [{ name: 'Moment', cues: ['Title', 'Goal'] }] };
  const rows = rowsInStudio(rundown, ['Title', 'Goal'], [3, 4, 6, 7, 9]);
  assert.deepEqual(rows.map((one) => [one.row, one.label, one.take]), [[3, 'Light', '/one'], [4, 'Title', undefined], [7, 'Goal', undefined], [6, 'Light', '/two'], [9, 'Third', '/three']]);
});

test('a character that cannot be seen is its code, and an emoji stays one', () => {
  assert.equal(seen('a\u202Eb\nc\u00A0d\u200Be\u2028'), 'a⟨U+202E⟩b⟨U+000A⟩c⟨U+00A0⟩d⟨U+200B⟩e⟨U+2028⟩');
  assert.equal(seen('Åkerlind-Öhrnberg <b> ❤️ 👩‍🚀'), 'Åkerlind-Öhrnberg <b> ❤️ 👩‍🚀');
  assert.equal(seen('a\u200Db\uFE0F'), 'a⟨U+200D⟩b⟨U+FE0F⟩');
  assert.equal(seen('x'.repeat(2000)).length, 2000);
  assert.equal(seen('👩🏽‍🚀a\u2800'), '👩🏽‍🚀a⟨U+2800⟩');
  // A text cannot look like two.
  const said = (args) => rowsInStudio({ cues: [light('Light', '/go', { args })], devices }, [])[0].take;
  assert.notEqual(said(['a” 5 “b']), said(['a', 5, 'b']));
  assert.match(rowsInStudio({ cues: [{ label: 'Stop', midi: { type: 'show', show: { command: 'stop', device: '0127' } } }] }, [])[0].take, /every device$/);
  assert.deepEqual(shown({ row: 2, label: 'a\tb', take: '/go' }), { row: 2, label: 'a⟨U+0009⟩b', take: '/go' });
});

test('a row goes up and down as the person sees the rows', () => {
  const rundown = { cues: [row('A'), row('Hidden'), row('B'), light('Light'), row('C'), row('D')], devices, folders: [{ name: 'Moment', cues: ['B', 'C'] }] };
  const all = ['A', 'B', 'C', 'D', 'Hidden', 'E'];
  const view = (now) => { const { rundown: part, rows } = partFor(now, { titles: ['A', 'B', 'C', 'D', 'E'], all, equipment: true }); return rowsInStudio(part, ['A', 'B', 'C', 'D', 'E'], rows); };
  const seenLabels = (now) => view(now).map(({ label }) => label).join(' ');
  const press = (now, label, by) => { const rows = view(now); return moved(now, rows, rows.findIndex((one) => one.label === label), by); };
  assert.equal(seenLabels(rundown), 'A B C Light D E');
  assert.equal(seenLabels(press(rundown, 'C', -1)), 'A C B Light D E');
  // At its edge the folder goes as a whole, and another row passes it as a whole.
  assert.equal(seenLabels(press(rundown, 'C', 1)), 'A Light B C D E');
  assert.equal(seenLabels(press(rundown, 'A', 1)), 'B C A Light D E');
  assert.equal(seenLabels(press(rundown, 'Light', -1)), 'A Light B C D E');
  assert.equal(seenLabels(press(rundown, 'E', -1)), 'A B C Light E D');
  // The one that is not shown keeps its place in the file, and the ends stay the ends.
  assert.equal(press(rundown, 'A', 1).cues[1].label, 'Hidden');
  for (const [label, by] of [['A', -1], ['E', 1]]) assert.equal(seenLabels(press(rundown, label, by)), 'A B C Light D E');
  assert.equal(new Set(labels(press(rundown, 'A', 1))).size, 7);
  assert.equal(press(rundown, 'A', -1), rundown);
});

test('a graphic gets another place in the row, and Studio has the same order', () => {
  /** What the row and Studio show after it, which has to be the same. Without a cue a graphic stands at the end. */
  const go = (rundown, all, which, before) => {
    const there = (now) => strip(now, all.map((title) => ({ name: title, title }))).map(({ title }) => title);
    const now = arranged(rundown, there(rundown), [which].flat(), before);
    if (now) {
      assert.equal(fault(now, all), null);
      const studio = rowsInStudio(now, there(now).filter((title) => all.includes(title))).map(({ graphic }) => graphic).filter(Boolean);
      assert.deepEqual([...new Set(studio)], there(now));
    }
    return { now, row: there(now).join(' '), cues: now && labels(now).join(' ') };
  };
  const all = ['A', 'B', 'C', 'D'];
  const plain = { cues: all.map((one) => row(one)) };
  for (const [which, before, is] of [['D', 'A', 'D A B C'], ['A', null, 'B C D A'], ['A', 'D', 'B C A D'], ['C', 'B', 'A C B D'], [['B', 'D'], 'A', 'B D A C']]) {
    assert.equal(go(plain, all, which, before).row, is);
    assert.equal(go(null, all, which, before).row, is);
  }
  // A name that is too long for a cue, and a folder that holds the order already.
  const long = 'A'.repeat(130);
  assert.equal(fault(arranged(null, ['B', long], [long], 'B'), ['B', long]), null);
  assert.equal(fault(arranged({ cues: [], pins: [{ cue: long }] }, ['B', long], [long], 'B'), ['B', long]), null);
  const held = { cues: [], folders: [{ name: 'F', cues: ['B', 'C'], mode: 'together' }] };
  assert.equal(arranged(held, ['A', 'B', 'C', 'D'], ['A'], 'B'), held);
  // Only as many cues are made as the order needs, and none for an order that is there already.
  assert.equal(go(null, all, 'B', 'A').cues, 'B');
  assert.equal(go(null, all, 'A', 'C').cues, 'B');
  assert.equal(go(null, all, 'A', null).cues, 'B C D');
  for (const [which, before] of [['A', 'B'], ['D', null], ['A', 'A'], ['Gone', 'A'], ['A', 'Gone'], [all, null]]) {
    assert.equal(arranged(null, all, [which].flat(), before), null);
    assert.equal(arranged(plain, all, [which].flat(), before), plain);
  }
  // Several cues of one graphic: the ones that would hold it back go along, and a later one stays where it was.
  const twice = { cues: [row('A', 'A1'), row('A', 'A2'), row('B'), row('A', 'A3'), row('C')], data: { x: '1' } };
  assert.equal(go(twice, ['A', 'B', 'C'], 'A', 'C').cues, 'B A1 A2 A3 C');
  assert.equal(go(twice, ['A', 'B', 'C'], 'B', 'A').cues, 'B A1 A2 A3 C');
  assert.equal(go(twice, ['A', 'B', 'C'], 'C', 'A').cues, 'C A1 A2 B A3');
  assert.deepEqual(go(twice, ['A', 'B', 'C'], 'C', 'A').now.data, twice.data);
  // One that is only planned has a place too, and what is no graphic's keeps its own.
  const show = { cues: [row('A'), light('Light'), row('Later'), row('B')], devices };
  assert.deepEqual(labels(arranged(show, ['A', 'Later', 'B'], ['B'], 'Later')), ['A', 'Light', 'B', 'Later']);
  assert.deepEqual(labels(arranged(show, ['A', 'Later', 'B'], ['A'], null)), ['Light', 'Later', 'B', 'A']);
});

test('folders stay as they were meant when a graphic gets another place', () => {
  const all = ['A', 'B', 'C', 'D', 'E'];
  const show = (mode) => ({ cues: all.map((one) => row(one)), folders: [{ name: 'F', cues: ['B', 'C'], ...(mode && { mode }) }], pins: [{ folder: 'F' }, { cue: 'A' }] });
  const go = (rundown, which, before) => {
    const now = arranged(rundown, strip(rundown, all.map((title) => ({ name: title, title }))).map(({ title }) => title), [which], before);
    assert.equal(fault(now, all), null);
    // Studio gathers a folder, and then it has to be the same still.
    assert.deepEqual(rowsInStudio(now, all).map(({ graphic }) => graphic), strip(now, all.map((title) => ({ name: title, title }))).map(({ title }) => title));
    return [labels(now).join(''), now.folders.map(({ cues }) => cues.join('')).join(), now.pins.length];
  };
  // Out of it, into it, past it, and within it.
  assert.deepEqual(go(show(), 'B', 'A'), ['BACDE', 'C', 2]);
  assert.deepEqual(go(show(), 'E', 'C'), ['ABECD', 'BCE', 2]);
  assert.deepEqual(go(show(), 'A', 'D'), ['BCADE', 'BC', 2]);
  assert.deepEqual(go(show(), 'C', 'B'), ['ACBDE', 'BC', 2]);
  // With one Take: nothing is taken out, and nothing comes in between.
  assert.deepEqual(go(show('together'), 'C', 'A'), ['BCADE', 'BC', 2]);
  assert.deepEqual(go(show('together'), 'B', null), ['ADEBC', 'BC', 2]);
  assert.deepEqual(go(show('together'), 'E', 'C'), ['AEBCD', 'BC', 2]);
  // One place along by key goes past the whole folder.
  assert.deepEqual(go(show('together'), 'A', 'C'), ['BCADE', 'BC', 2]);
  assert.deepEqual(go(show('together'), 'B', 'D'), ['ACBDE', 'BC', 2]);
  // A folder whose only cue goes is not lost.
  const one = { ...show(), folders: [{ name: 'F', cues: ['B'] }] };
  assert.deepEqual(go(one, 'B', 'E'), ['ACDBE', 'B', 2]);
  // A graphic with a cue in each of two such folders takes both along, and both stay as they are.
  const both = { cues: [row('B'), row('C', 'C1'), row('C', 'C2'), row('A')], folders: [{ name: 'F', cues: ['B', 'C1'], mode: 'together' }, { name: 'G', cues: ['C2', 'A'], mode: 'together' }] };
  assert.equal(arranged(both, ['B', 'C', 'A', 'D'], ['C'], 'D'), both);
  assert.deepEqual(labels(arranged(both, ['B', 'C', 'A', 'D'], ['D'], 'A')), ['B', 'C1', 'D', 'C2', 'A']);
  // Versions, of which one is in the folder.
  const mixed = { cues: [row('E'), row('B'), row('D'), row('A')], folders: [{ name: 'F', cues: ['A', 'D'], mode: 'together' }] };
  assert.equal(arranged(mixed, ['E', 'B', 'D', 'A'], ['A', 'B'], null), mixed);
  // It does not go into another one either, where it would be empty and its pin gone.
  const two = { ...show(), folders: [{ name: 'F', cues: ['A'] }, { name: 'G', cues: ['C', 'D'] }] };
  assert.deepEqual(go(two, 'A', 'D'), ['BCDAE', 'A,CD', 2]);
  // A folder can name a graphic that has no cue.
  const bare = { cues: [row('A')], folders: [{ name: 'F', cues: ['C', 'D'] }], pins: [] };
  assert.deepEqual(go(bare, 'E', 'A'), ['EABCD', 'CD', 0]);
  // Folders that mean nothing stay as they are, and only the cues move.
  const wrong = { ...show(), folders: [{ name: 'F', cues: ['Gone'] }] };
  assert.deepEqual(arranged(wrong, all, ['E'], 'A'), { ...wrong, cues: ['E', 'A', 'B', 'C', 'D'].map((title) => row(title)) });
});

test('what a message changed is said from the files', () => {
  const say = (before, now) => changeWords(changes(before, now));
  for (const [name, { rundown, second }] of Object.entries(SHOWS)) {
    const next = second.rundown(rundown);
    const told = changes(rundown, next);
    const { added = [], removed = [], moved: gone = [], message = [] } = second.changed;
    assert.deepEqual([told.added, told.removed, told.order, told.messages.map(({ label }) => label)], [added, removed, gone.length > 0, message], name);
    assert.equal(changes(rundown, structuredClone(rundown)), null);
  }
  const base = { cues: [row('A'), light('Light'), { label: 'Film', clip: { name: 'Old' } }], devices };
  assert.deepEqual(say(base, { ...base, devices: [{ ...devices[0], host: '10.0.0.9' }] }), ['“Light” sends something else now.']);
  assert.deepEqual(say(base, { ...base, cues: [...base.cues.slice(0, 2), { label: 'Film', clip: { name: 'New' } }] }), ['“Film” waits for another file now.']);
  assert.deepEqual(say(null, base), ['Added to the running order: “A”, “Light”, and “Film”.']);
  assert.deepEqual(say(base, null), ['Removed from the running order: “A”, “Light”, and “Film”.']);
  // Written another way it is the same message, and a note is no message.
  for (const same of [{ ...base, cues: [row('A'), light('Light', ' /go ', { args: [] }), base.cues[2]] }, { ...base, cues: [row('A', 'A', { values: {} }), ...base.cues.slice(1)] }]) assert.equal(changes(base, same), null);
  assert.deepEqual(say({ ...base, devices: [{ name: 'Desk', host: '10.0.0.5' }] }, { ...base, devices: [{ name: 'Desk', host: '10.0.0.5', port: 8000 }] }), []);
  // One that no cue uses is told, also beside a changed message. A cue without a device is not told for a broken list.
  assert.deepEqual(say({ ...base, devices: [...devices, { name: 'Spare' }] }, { ...base, cues: [row('A'), light('Light', '/other'), base.cues[2]] }), ['“Light” sends something else now.', 'Changed in the running order: the devices.']);
  const web = { cues: [{ label: 'H', http: { url: 'http://10.0.0.6/a' } }], devices };
  assert.deepEqual(say(web, { ...web, devices: [{ name: 'Desk', host: 'a:b' }] }), ['Changed in the running order: the devices.']);
  assert.deepEqual(say(base, { ...base, cues: [row('A'), { ...light('Light'), note: 'After the whistle' }, base.cues[2]] }), ['Changed in the running order: the notes.']);
  // A light that now goes with a graphic is told beside a new row.
  assert.deepEqual(say(base, { ...base, cues: [row('A', 'A', { values: { f0: 'x' } }), ...base.cues.slice(1), row('B')], folders: [{ name: 'M', cues: ['A', 'Light'], mode: 'together' }] }),
    ['Added to the running order: “B”.', 'Changed in the running order: the texts of cues and the folders.']);
  // An agent may have written anything.
  for (const odd of [{ devices: { Desk: {} } }, { devices: [null] }, { devices: 'x' }, { cues: [null, 3, 'x', { graphic: 4 }, { label: 'L', osc: 'x' }] }, { folders: 3, pins: 'x', bindings: null }]) {
    assert.ok(Array.isArray(say(base, { ...base, ...odd })));
    assert.ok(Array.isArray(say({ ...base, ...odd }, base)));
  }
  assert.deepEqual(say(base, { ...base, pins: [{ cue: 'A' }] }), ['Changed in the running order: the pinned cues.']);
});

test('what a production got is remembered, and adds up', () => {
  const rundown = { cues: [row('A'), light('Light'), row('B')], devices, folders: [{ name: 'Moment', cues: ['A', 'Light'] }], data: { x: 1 }, bindings: { A: { f0: 'x' } } };
  const all = ['A', 'B', 'C'];
  const first = sentWith(undefined, rundown, ['A', 'B']);
  // Later one graphic is made and added alone. The light stays known.
  const later = { ...rundown, cues: [...rundown.cues, row('C')] };
  const sent = sentWith(first, { cues: [row('C')] }, ['C']);
  assert.deepEqual(labels(sent), ['A', 'Light', 'B', 'C']);
  const states = (now, was, more) => Object.fromEntries(againstSent(now, was, { titles: all, all, ...more }).map((one) => [one.label ?? one.what, one.state]));
  assert.deepEqual(states(later, sent), { A: 'before', Light: 'before', B: 'before', C: 'before', Moment: 'before', data: 'before' });
  assert.deepEqual(states(later, first, { adding: ['C'] }), { A: 'before', Light: 'before', B: 'before', Moment: 'before', data: 'before' });
  const changed = { ...later, cues: [row('C'), row('A'), light('Goal light'), row('B'), light('Second', '/two')], data: { x: 2 }, folders: [{ name: 'Moment', cues: ['A', 'Goal light'] }] };
  assert.deepEqual(states(changed, sent), { C: 'before', A: 'before', 'Goal light': 'changed', B: 'before', Second: 'new', Moment: 'changed', data: 'changed', order: 'changed' });
  assert.deepEqual(againstSent(changed, sent, { titles: all, all })[4], { what: 'cue', row: 4, kind: 'osc', label: 'Second', state: 'new' });
  // A row that somebody took away is still there, and its light can still be sent. One that is only left out is not gone.
  assert.deepEqual(againstSent({ ...rundown, cues: [row('A'), row('B')], folders: [] }, first, { titles: ['A'], all }).filter(({ state }) => state === 'gone'), [{ what: 'cue', kind: 'osc', label: 'Light', state: 'gone' }, { what: 'folder', label: 'Moment', state: 'gone' }]);
  // Folders, pins and shared values stay in Studio too.
  const pinned = sentWith(undefined, { ...rundown, pins: [{ cue: 'A' }] }, ['A', 'B']);
  assert.deepEqual(states({ cues: rundown.cues, devices }, pinned), { A: 'before', Light: 'before', B: 'before', Moment: 'gone', pins: 'gone', data: 'gone' });
  assert.deepEqual(states(rundown, undefined, { equipment: true }), { A: 'new', Light: 'new', B: 'new', Moment: 'new', data: 'new' });
  assert.deepEqual(renamedSince({ table: { title: 'Table' }, name: { title: 'Name' }, old: {} }, [{ name: 'table', title: 'League table' }, { name: 'name', title: 'Name' }, { name: 'old', title: 'Old' }]), [{ name: 'table', title: 'League table', before: 'Table' }]);

  // Studio made a row for a graphic without one. A row for it in the file later is no new cue.
  assert.deepEqual(labels(sentWith(undefined, { cues: [row('A')] }, ['A', 'C'])), ['A', 'C']);
  // Added again with another text: the newer one counts.
  const again = { cues: [row('A', 'A', { values: { f0: 'new' } })] };
  assert.deepEqual(states(again, sentWith({ cues: [row('A', 'A', { values: { f0: 'old' } })] }, again, ['A'])), { A: 'before' });
  // An updated graphic brings no cues.
  assert.deepEqual(addedBy({ graphics: [{ name: 'A', action: 'update' }, { name: 'C', action: 'add' }] }), ['C']);
});

test('right after an adding nothing has changed, in either shape', () => {
  const rundown = {
    cues: [row('Wide'), light('Light'), row('Upright'), row('Left out')], devices,
    folders: [{ name: 'One', cues: ['Wide', 'Light', 'Left out'] }, { name: 'Two', cues: ['Upright'] }], pins: [{ cue: 'Wide' }, { cue: 'Upright' }],
    data: { x: 1 }, bindings: { Wide: { f0: 'sheet.w.values.a' }, Upright: { f0: 'sheet.u.values.a' }, 'Left out': { f0: 'x' } }, sheets: [{ name: 'w' }, { name: 'u' }],
  };
  const all = ['Wide', 'Upright', 'Left out'];
  const added = (titles, equipment) => sentWith(undefined, partFor(rundown, { titles, all, equipment }).rundown, titles);
  for (const [titles, equipment] of [[['Wide'], true], [['Upright'], false]]) {
    const told = againstSent(rundown, added(titles, equipment), { titles, all });
    assert.deepEqual([...new Set(told.map(({ state }) => state))], ['before']);
    // Equipment that another production has is no new cue here.
    assert.equal(told.some(({ kind }) => kind), equipment);
  }
  // The one that was left out comes later. Its place in the folder, its order and its values do not come along.
  const sent = sentWith(added(['Wide'], true), partFor(rundown, { titles: ['Left out'], all, existing: true }).rundown, ['Left out']);
  assert.deepEqual(againstSent(rundown, sent, { titles: ['Wide', 'Left out'], all }).filter(({ state }) => state !== 'before').map(({ what }) => what), ['folder', 'data']);
  // Taken from this production while the other one keeps its own. A graphic that is only left out takes nothing with it.
  const { data: _, ...rest } = rundown;
  const bound = { ...rest, folders: [rundown.folders[1]], pins: [{ cue: 'Upright' }], bindings: { Upright: rundown.bindings.Upright } };
  const wide = sentWith(undefined, partFor(rest, { titles: ['Wide'], all, equipment: true }).rundown, ['Wide']);
  const told = (now, titles) => againstSent(now, wide, { titles, all }).filter(({ state }) => state !== 'before').map(({ what, state }) => `${what} ${state}`);
  assert.deepEqual(told(bound, ['Wide']), ['folder gone', 'pins gone', 'data gone']);
  assert.deepEqual(told({ ...rest, folders: [{ name: 'One', cues: ['Upright'] }] }, ['Wide']), ['folder changed']);
  assert.deepEqual(told(rest, []), []);
});

// Studio's own reading of a delivery and its own plan, from the source: what the person reads must be what
// the server stores, and the comparison with the plan must hold for a set that nothing is wrong with.
test('the rows are the ones that the server stores and the command plans', async (t) => {
  let build;
  try { ({ build } = createRequire(path.join(root, 'cli', 'package.json'))('esbuild')); } catch {
    if (process.env.CI) throw new Error('cli/ is not installed, so the server\'s own reading cannot be compared.');
    return t.skip('needs `npm ci` in cli/');
  }
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-show-'));
  try {
    const outfile = path.join(folder, 'server.mjs');
    await build({ stdin: { contents: 'export { productionRequestShape } from "./api/_lib/me/packageShape";\nexport { planDelivery } from "./src/model/deliveryPlan";\nexport { deliveredProduction } from "./src/model/productionDelivery";', resolveDir: root, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' });
    const { productionRequestShape, planDelivery, deliveredProduction } = await import(pathToFileURL(outfile));
    const cases = [[every, ['Winner', 'Unnamed']], ...Object.values(SHOWS).map(({ graphics: made, rundown }) => [rundown, made.map(({ name }) => name)])];
    for (const [rundown, titles] of cases) {
      const read = productionRequestShape({ name: 'Show', ...rundown }, titles.map((name) => ({ name, fields: ['f0'], ownReader: false })));
      assert.equal(read.reason, undefined);
      for (const one of titles) {
        const part = partFor(rundown, { titles: [one], all: titles, equipment: true });
        assert.equal(productionRequestShape({ name: 'Show', ...part.rundown }, [{ name: one, fields: ['f0'], ownReader: false }]).reason, undefined, one);
      }
      const rows = rowsInStudio(rundown, titles);
      const { cues } = planDelivery({ show: null, request: read.request, graphics: titles.map((name) => ({ name, type: 'blank' })), records: [] });
      assert.ok(samePlan(rows, cues));
      assert.ok(!samePlan(rows, cues.toReversed()));
      // The same for a production that is there and has some of them.
      const [has, ...comes] = titles;
      const part = partFor(rundown, { titles: comes, all: titles, existing: true });
      const asked = productionRequestShape({ name: 'Show', cues: rundown.cues.filter(({ graphic }) => graphic) }, titles.map((name) => ({ name, fields: ['f0'], ownReader: false }))).request;
      const plan = planDelivery({ show: { name: 'Show', graphics: [{ name: has, graphicId: 'g', layer: 1 }], cues: [] }, request: asked, graphics: titles.map((name) => ({ name, type: 'blank' })), records: [{ id: 'g', name: has, type: 'blank', origin: { tool: 'x' }, edited: false }], repeat: 'update' });
      assert.deepEqual(addedBy(plan), comes);
      assert.ok(samePlan(rowsInStudio(part.rundown, comes, part.rows), plan.cues));
      let n = 0;
      const stored = deliveredProduction({ id: 'x', at: '', mintId: () => String(n += 1), request: read.request, graphics: titles.map((name) => ({ id: name, name, template: { name, type: 'blank', fields: [] } })) });
      // The stored message, from what the person reads: nothing in it may be missing there.
      for (const [i, { control, label }] of stored.cues.entries()) {
        if (!control) continue;
        assert.equal(rows[i].label, label);
        if (control.kind === 'wanted') { assert.deepEqual([rows[i].kind, rows[i].file], [control.file, control.name]); continue; }
        assert.equal(control.kind, 'held');
        const { v, kind, destinationId, port, type, out, show, args, ...plain } = control.message;
        const words = [rows[i].to, rows[i].take, rows[i].out].join('\n');
        const parts = type === 'show' ? [show.command, show.format, show.cue || 'next cue', show.list, show.device === '127' ? 'every device' : show.device]
          : [...Object.entries(plain).filter(([key, value]) => !(key === 'anyName' || (key === 'data2' && type === 'program'))).map(([, value]) => value), ...(args ?? []).map(({ value }) => value), port, out?.address];
        for (const part of parts) if (part !== undefined) assert.ok(words.includes(String(part)), `${label}: ${part}`);
      }
    }
  } finally { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); }
});

test('what a package leaves behind is named, and only what the show really has', () => {
  const all = ['Strap', 'Clock'];
  const says = (rundown, titles = all) => behind({ cues: [{ graphic: 'Strap', label: 'Anna' }], ...rundown }, { titles, all });
  assert.deepEqual(says({}), []);
  assert.deepEqual(says({ folders: [], pins: [], bindings: {}, data: {} }), []);
  const whole = { cues: [{ graphic: 'Strap', label: 'Anna' }, { graphic: 'Clock', label: 'Clock' }, { label: 'Camera', osc: { device: 'Lights', address: '/a' } }], folders: [{ name: 'Guests', cues: ['Anna'] }], pins: [{ cue: 'Anna' }], data: { a: { b: '1' } }, bindings: { Strap: { f0: 'a.b' } } };
  // The backup takes the folders and the pins, and SPX has no place for them.
  assert.deepEqual([says(whole), behind(whole, { titles: all, all, spx: true })], [['device cues', 'shared values'], ['folders', 'pins', 'device cues', 'shared values']]);
  // The words of one that is not made yet, or was made elsewhere, are in no file.
  assert.deepEqual(says({ cues: [{ graphic: 'Strap' }, { graphic: 'Later' }, { graphic: 'Later', label: 'Two' }] }), ['the cues of “Later”']);
  assert.deepEqual(behind({ cues: [{ graphic: 'Strap' }, { graphic: 'Clock' }] }, { titles: ['Strap'], all, elsewhere: ['Clock'] }), ['the cues of “Clock”']);
  assert.deepEqual(behind({ cues: [{ graphic: 'Strap' }, { graphic: 'Clock' }] }, { titles: ['Strap'], all }), [], 'the other shape has a file of its own');
  // Of some graphics only what is theirs.
  assert.deepEqual([['Strap'], ['Clock']].map((titles) => behind(whole, { titles, all, part: true })), [['shared values'], []]);
  assert.deepEqual(says({ folders: [{ name: 'Guests', cues: ['Anna'] }], pins: [{ cue: 'Anna' }], bindings: { Strap: { f0: 'a' } } }, ['Clock']), [], 'of graphics that do not go');
  assert.deepEqual(says({ cues: [{ label: 'Camera', osc: { device: 'Lights', address: '/a' } }] }), ['device cues']);
  assert.deepEqual(says({ cues: [{ label: 'Film', clip: { name: 'Film' } }] }), ['clips']);
  const timed = { cues: [{ graphic: 'Strap', label: 'Anna', note: 'After the jingle', duration: 5 }] };
  assert.deepEqual([says(timed), behind(timed, { titles: all, all, spx: true })], [[], ['notes', 'how long cues stay']]);
});

test('shared data goes with some of the graphics only where one of them follows it, and equipment only when asked for', () => {
  const rundown = { cues: [{ graphic: 'Strap', label: 'Anna' }, { graphic: 'Clock', label: 'Clock' }], data: { a: { b: '1' } }, bindings: { Strap: { f0: 'a.b' } } };
  const data = (titles, part) => partFor(rundown, { titles, all: ['Strap', 'Clock'], part }).rundown.data;
  assert.deepEqual([data(['Strap'], true), data(['Clock'], true), data(['Clock'], false)], [rundown.data, undefined, rundown.data]);
  const wide = { upright: false, hasWide: true, taken: null };
  assert.deepEqual([equipmentGoes(wide).goes, equipmentGoes({ ...wide, part: true }), equipmentGoes({ ...wide, part: true, here: true }).goes], [true, { goes: false, where: null, offer: true }, true]);
});

test('a copy of a graphic follows the same live values, with a cue only where the original has one', () => {
  const rundown = { cues: [row('Title')], bindings: { Goal: { f0: 'a.b' } } };
  assert.deepEqual(duplicated(rundown, 'Goal', 'Goal 2'), { ...rundown, bindings: { Goal: { f0: 'a.b' }, 'Goal 2': { f0: 'a.b' } } });
  assert.deepEqual(duplicated({ cues: [row('Goal'), row('Title')] }, 'Goal', 'Goal 2').cues.map(({ graphic }) => graphic), ['Goal', 'Goal 2', 'Title']);
});

test('a copy of a graphic leaves a folder that goes up with one Take as it is, and comes after it', () => {
  const rundown = { cues: [row('Goal'), row('Title'), row('End')], folders: [{ name: 'Opening', mode: 'together', cues: ['Goal', 'Title'] }] };
  const now = duplicated(rundown, 'Goal', 'Goal 2');
  assert.deepEqual([now.cues.map(({ graphic }) => graphic), now.folders], [['Goal', 'Title', 'Goal 2', 'End'], rundown.folders]);
  assert.equal(fault(now, ['Goal', 'Title', 'End', 'Goal 2']), null);
  const open = { ...rundown, folders: [{ name: 'Opening', cues: ['Goal', 'Title'] }] };
  assert.deepEqual(duplicated(open, 'Goal', 'Goal 2').folders[0].cues, ['Goal', 'Goal 2', 'Title']);
});

test('which graphics stay up goes with their names, and never to the command', () => {
  const titles = ['Goal', 'Title'];
  const rundown = { cues: [row('Goal'), row('Title')], stays: { Goal: true, Title: 'behind' } };
  assert.equal(fault(rundown, titles), null);
  assert.equal(fault({ ...rundown, stays: {} }, titles), null);
  for (const stays of [['Goal'], 'Goal', null, { Goal: 'yes' }, { Goal: 1 }]) assert.match(fault({ ...rundown, stays }, titles).text, /`stays` is \{/);
  assert.match(fault({ ...rundown, stays: { Gaol: true } }, titles).text, /`stays` names “Gaol”/);
  assert.equal(fault({ cues: [row('Later')], stays: { Later: true } }, titles), null, 'one that is still to be made');
  assert.deepEqual(nameless({ ...rundown, stays: { Other: true } }, titles), ['Other']);
  assert.deepEqual(renamed(rundown, 'Goal', 'Score').stays, { Score: true, Title: 'behind' });
  assert.deepEqual(besides(rundown, ['Title']).stays, { Goal: true });
  assert.deepEqual(replaced({ cues: [row('Goal'), row('Goal 2')], stays: { Goal: true } }, 'Goal', 'Goal 2').stays, { 'Goal 2': true });
  assert.deepEqual(replaced({ cues: [], stays: { Goal: true, 'Goal 2': false } }, 'Goal', 'Goal 2').stays, { 'Goal 2': true });
  // Whichever of the two keeps its cues.
  assert.deepEqual(replaced({ cues: [row('Goal'), row('Goal 2', 'Now', { duration: 5 })], stays: { Goal: true } }, 'Goal', 'Goal 2').stays, { 'Goal 2': true });
  assert.deepEqual(replaced({ cues: [row('Goal', 'One'), row('Goal 2', 'Two')], stays: { 'Goal 2': false, Goal: true } }, 'Goal', 'Goal 2').stays, { 'Goal 2': true });
  assert.equal('stays' in partFor(rundown, { titles, all: titles }).rundown, false);
  assert.deepEqual(changeWords(changes(rundown, { ...rundown, stays: { Goal: true } })), ['Changed in the running order: which graphics stay up.']);
});
