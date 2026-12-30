// "Add to Playout" from Creator's own side to what NoaCG Studio stores, without an account and without the
// internet: the real `noacg` command, and Studio's own doors (api/_lib/me/) over a store in memory. Only the
// page that reads and checks a graphic (/bridge) is a small one of this file's: it calls a graphic with
// "broken" in it faulty, so that a save can refuse what its plan let through.
//
//   node test/delivery.mjs      needs Chrome or Edge, and `npm ci` in cli/ for esbuild
import { BASICS } from '../src/basics.mjs';
import { marked } from '../src/layers.mjs';
import { readBasics } from '../src/starts.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { leftToDo } from '@noacg/cli/dist/showRows.js';
import { studioActions } from '../app/studio.mjs';
import { partFor, readRundown, rowsInStudio, writeRundown } from '../src/show.mjs';
import { answerOf, Studio } from '../src/studio.mjs';
import { lastOf } from '../src/where.mjs';
import { SHOWS } from './shows/shows.mjs';
import { made, studioDoors } from './studio-doors.mjs';

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-delivery-')));
const require = createRequire(import.meta.url);
const inPage = fs.readFileSync(await made(`
  export { newGraphicDoc } from './src/model/graphicDoc';
  export { SHOW_ROW_KINDS } from './src/model/deliveredCues';
  export { sheetFields } from './src/control/deliveredSheets';
`, path.join(root, 'page.js'), { format: 'iife', globalName: 'studio', platform: 'browser' }), 'utf8');
const unzip = fs.readFileSync(path.join(path.dirname(require.resolve('jszip/package.json')), 'dist', 'jszip.min.js'), 'utf8');
const PAGE = `<!doctype html><script src="/jszip.js"></script><script src="/studio.js"></script><script>
  const good = { ok: true, errors: [], warnings: [] };
  const read = async (bytes) => {
    const zip = await JSZip.loadAsync(bytes);
    const file = (end) => { const found = Object.keys(zip.files).find((name) => name.endsWith(end)); return found ? zip.file(found).async('string') : ''; };
    const [html, js] = [await file('index.html'), await file('template.js')];
    const { description, DataFields: fields } = JSON.parse(/SPXGCTemplateDefinition = (.*?);<\\/script>/.exec(html)[1]);
    return { name: description, type: 'lower-third', resolution: { width: 1920, height: 1080, label: '1920x1080' }, fps: 50, html, css: '', js, fields, settings: {}, assets: [], layers: [] };
  };
  window.noacgBridge = {
    hello: async () => ({ channel: 'noacg-bridge', v: 1, app: null, origin: location.origin }),
    readPackage: async (bytes) => ({ kind: 'noacg', imported: { template: await read(bytes) }, ograf: null }),
    normalize: async (template) => ({ template, converted: false, dataRegion: false, note: '' }),
    validate: async (template, { bench }) => {
      const found = bench && template.js.includes('broken') ? { ok: false, errors: [{ rule: 'play', message: 'broken' }], warnings: [] } : good;
      return { ok: found.ok, gate: good, bench: found, benchSkipped: null, merged: found, readiness: [], unclaimed: [], engines: [], engineHeadline: '', text: '' };
    },
    graphicDoc: async (template, options) => studio.newGraphicDoc(template, options),
    rundownTakes: () => [...studio.SHOW_ROW_KINDS, 'devices', 'sheets'],
    sheetFields: async (template) => studio.sheetFields({ type: template.type, template }),
    timesCues: () => true,
  };
  window.__noacgBridgeReady = true;
</script>`;

const pages = { '/bridge': ['text/html', PAGE], '/jszip.js': ['text/javascript', unzip], '/studio.js': ['text/javascript', inPage] };
const studio = await studioDoors(root, (pathname) => pages[pathname]);
const { store, came } = studio;

// ── Creator's side ─────────────────────────────────────────────────────────────────────────────
const words = (title, broken) => [
  ['index.html', `<html><head><title>${title}</title><script>window.SPXGCTemplateDefinition = ${JSON.stringify({ description: title, DataFields: Array.from({ length: 12 }, (_, i) => ({ field: `f${i}`, ftype: 'textfield', title: `Field ${i}`, value: '' })) })};</script></head><body><b id="f0"></b></body></html>`],
  ['js/template.js', `window.play = () => {}; window.update = () => {}; window.stop = () => {};${broken ? ' // broken' : ''}`],
];
let count = 0;
function creator(rundown, titles, { broken = [] } = {}) {
  const folder = path.join(root, `project-${count += 1}`);
  const nameOf = (title) => title.toLowerCase().replaceAll(/[^a-z]+/g, '-');
  for (const title of titles) for (const [name, text] of words(title, broken.includes(title))) {
    const at = path.join(folder, nameOf(title), name);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, text);
  }
  if (rundown) fs.writeFileSync(path.join(folder, 'rundown.json'), JSON.stringify(rundown));
  const checks = {};
  const bench = {
    project: { id: `p${count}`, name: 'Show', folder }, graphics: titles.map((title) => ({ name: nameOf(title), title, width: 1920, height: 1080 })),
    graphic: (name) => ({ folder: path.join(folder, name) }), view: async () => ({ cannot: [], checks, entries: [], steps: [], agents: [] }), marks: async () => ({}),
    step: (label, work) => work({ project: bench.project }), rememberFor: async (_id, change) => { Object.assign(bench.project, change); },
    keepChecks: async (results) => { for (const { graphic } of results) checks[graphic] = 'fault'; },
  };
  const { actions } = studioActions({ bench, scratch: path.join(root, 'scratch'), onChange() {}, open() {}, where: async () => null, command: async () => ({ ok: true, output: '' }), studio: new Studio({ scratch: path.join(root, 'scratch'), answer: answerOf }) });
  return { actions, bench, folder, plan: (production, more) => actions.plan({ graphics: bench.graphics.map(({ name }) => name), where: typeof production === 'string' ? { kind: 'new', name: production } : production, ...more }) };
}
const stored = (name) => store.productions.find((one) => one.body.name === name && !store.deletedProductions.has(one.id))?.body ?? null;
/** The rundown that the graphics went to last, as the window offers it. */
const last = ({ bench }) => ({ kind: 'there', id: lastOf(bench.project, false).id });
const labels = (show) => show.cues.map(({ label }) => label);
const said = (name) => console.log(`  ${name}`);

/** One row of every kind, devices with and without an address, and a sheet. */
const EVERY = {
  cues: [
    { graphic: 'Strap', label: 'Anna' },
    { label: 'Lights', osc: { device: 'Desk', address: '/go', args: [1] } }, { label: 'Dimmer', osc: { device: 'Later', address: '/dim' } },
    { label: 'Marker', http: { url: 'http://10.0.0.6/mark' } },
    { label: 'Note', midi: { type: 'note-on', channel: 2, data1: 60 } }, { label: 'Program', midi: { type: 'program', channel: 1, data1: 4, port: 'X32' } },
    { label: 'Camera', companion: { page: 1, row: 0, column: 2, name: 'Wide', pageName: 'Cameras' } },
    { label: 'Film', clip: { name: 'Sponsor film' } }, { label: 'Applause', clip: { name: 'Applause', kind: 'sound' } },
  ],
  devices: [{ name: 'Desk', host: '10.0.0.5' }, { name: 'Later' }],
  sheets: [{ name: 'Guests', link: 'https://docs.google.com/spreadsheets/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcd/edit#gid=0', shape: 'values' }],
  bindings: { Strap: { f0: 'sheet.Guests.values.name' } },
};

try {
  // The three shows and every kind of row, whole: the rows in their order, every message locked, and what is
  // left to do as the command says it to an agent, but to "you".
  for (const [name, { graphics, rundown }] of Object.entries({ ...SHOWS, every: { graphics: [{ name: 'Strap' }], rundown: EVERY } })) {
    const titles = graphics.map((one) => one.name);
    const one = creator(rundown, titles);
    const plan = await one.plan(`Whole ${name}`);
    assert.ok(plan.id, JSON.stringify(plan.error ?? plan.held));
    const told = await one.actions.addtostudio(plan.id);
    assert.equal(told.ok, true, told.error);
    const show = stored(`Whole ${name}`);
    assert.deepEqual(labels(show), rowsInStudio(rundown, titles).map(({ label }) => label));
    assert.ok(show.cues.every(({ control }) => !control || ['held', 'wanted'].includes(control.kind)), 'nothing can be sent yet');
    const plain = (lines) => lines.map((line) => line.replaceAll('the user', 'you').replaceAll('The user', 'You').replace(/(you \w+?)s\b/gi, '$1').replace('or allows', 'or allow'));
    const left = told.leftToDo ?? [];
    assert.deepEqual(left, plain(leftToDo(partFor(rundown, { titles, all: titles, equipment: true }).rundown)));
    // The rows of the summary count the same.
    const needs = (kind) => plan.show.rows.filter((row) => row.needs === kind).length;
    const counted = (words) => Number(left.map((line) => words.exec(line)?.[1]).find(Boolean) ?? 0);
    assert.deepEqual([needs('approval'), needs('file')], [counted(/^(\d+) cues? (?:is|are) locked/), counted(/^(\d+) cues? waits? for/)]);
    said(`${name}: ${show.cues.length} cues, ${told.leftToDo?.length ?? 0} things left to do`);
  }

  // The sample show's graphics keep the layers of their set in a new rundown, and one that an agent made gets its own.
  // One that is there keeps what it has, and what is added to it gets free ones.
  const layersIn = (name) => stored(name).graphics.map(({ layer }) => layer);
  const sample = creator(null, [...BASICS.show, 'Score']);
  for (const { name, place } of readBasics(BASICS.graphics.map(({ design }) => design))) {
    const folder = sample.bench.graphics.find(({ title }) => title === name).name;
    const page = path.join(sample.folder, folder, 'index.html');
    fs.writeFileSync(page, marked(fs.readFileSync(page, 'utf8'), place, folder));
  }
  assert.equal((await sample.actions.addtostudio((await sample.plan('Sample')).id)).ok, true);
  const given = [20, 20, 30, 20, 20, 20, 18, 20, 21];
  assert.deepEqual(layersIn('Sample'), given);
  const update = await sample.plan(last(sample), { repeat: 'update' });
  assert.deepEqual(update.plan.graphics.map(({ action, askedLayer }) => [action, askedLayer]), given.map(() => ['keep', undefined]));
  assert.equal((await sample.actions.addtostudio((await sample.plan(last(sample), { repeat: 'add' })).id)).ok, true);
  assert.deepEqual(layersIn('Sample'), [...given, 22, 23, 24, 25, 26, 27, 28, 29, 31]);
  said('the layers of a set: in a new rundown, and never in one that is there');

  // Of a show that an agent made, the running order says which graphics stay. The others share a layer in Studio.
  const evening = creator({ cues: ['Backdrop', 'Bracket', 'Score', 'Winner'].map((title) => ({ graphic: title, label: title })), stays: { Score: true, Backdrop: 'behind' } }, ['Backdrop', 'Bracket', 'Score', 'Winner']);
  assert.equal((await evening.actions.addtostudio((await evening.plan('Evening')).id)).ok, true);
  assert.deepEqual(layersIn('Evening'), [10, 20, 21, 20]);
  said('which graphics stay up: the others replace each other');

  // A save that refuses a graphic which its plan let through: nothing is stored. It is held back, the
  // light of its folder still goes, and so do the others, in their order and with their values and pins.
  const SHOW = {
    cues: [{ graphic: 'Strap', label: 'Anna', values: { f0: 'Anna' } }, { graphic: 'Goal', label: 'Goal' }, { label: 'Goal light', osc: { device: 'Desk', address: '/goal' } }, { graphic: 'Clock', label: 'Clock' }, { graphic: 'Strap', label: 'Bo', values: { f0: 'Bo' } }],
    folders: [{ name: 'Goal moment', cues: ['Goal', 'Goal light'] }], pins: [{ cue: 'Bo' }], devices: [{ name: 'Desk' }],
  };
  const one = creator(SHOW, ['Strap', 'Goal', 'Clock'], { broken: ['Goal'] });
  const first = await one.plan('Late show');
  assert.ok(first.id, 'the plan does not run the graphics');
  const graphicsBefore = store.graphics.length;
  assert.deepEqual(await one.actions.addtostudio(first.id), { ok: false, error: 'The check found something, so nothing was added.', reason: 'invalid', again: true });
  assert.deepEqual([stored('Late show'), store.graphics.length], [null, graphicsBefore]);
  const { held, id } = await one.plan('Late show');
  assert.deepEqual([id, held.list, held.torn], [null, [{ title: 'Goal', why: 'fault' }], [{ name: 'Goal moment', without: ['Goal'] }]]);
  // The order changes while it is left out: the clock goes above the light.
  const without = await one.plan('Late show', { without: held.key });
  assert.deepEqual(without.show.rows.map(({ label }) => label), ['Anna', 'Goal light', 'Clock', 'Bo']);
  await one.actions.cue(2, -1);
  assert.deepEqual((await readRundown(one.folder)).cues.map(({ label }) => label).filter((label) => label !== 'Goal'), ['Anna', 'Clock', 'Goal light', 'Bo']);
  const next = await one.plan('Late show', { without: held.key });
  assert.equal((await one.actions.addtostudio(next.id)).ok, true);
  const late = stored('Late show');
  assert.deepEqual(labels(late), ['Anna', 'Clock', 'Goal light', 'Bo']);
  assert.deepEqual([late.graphics.map((each) => each.name ?? each.template.name), late.cues.map(({ values }) => values?.f0).filter(Boolean)], [['Strap', 'Clock'], ['Anna', 'Bo']]);
  const bo = late.cues.find(({ label }) => label === 'Bo');
  assert.ok(JSON.stringify(late).includes('Goal moment'), 'the folder of the light');
  assert.ok(JSON.stringify({ ...late, cues: [], graphics: [] }).includes(bo.id), 'the pin');
  said('one refused graphic: the others went, in their order, once the person chose');

  // The fault is repaired: it comes to the same production, and no row and no light a second time.
  for (const [name, text] of words('Goal')) fs.writeFileSync(path.join(one.folder, 'goal', name), text);
  one.bench.view = async () => ({ cannot: [], checks: {}, entries: [], steps: [], agents: [] });
  const rest = await one.plan(last(one), { repeat: 'update' });
  assert.ok(rest.id, rest.error);
  assert.equal((await one.actions.addtostudio(rest.id)).ok, true);
  assert.deepEqual(labels(stored('Late show')).toSorted(), ['Anna', 'Bo', 'Clock', 'Goal', 'Goal light']);
  said('the last graphic later: every row is there once');

  // Every answer is lost after it landed, also the ones to the command's own tries. Nothing more is added until
  // it is found, and it is there once.
  const lost = creator(SHOW, ['Strap', 'Goal', 'Clock']);
  const plan = await lost.plan('Lost show');
  studio.away = true;
  assert.equal((await lost.actions.addtostudio(plan.id)).unconfirmed?.production, 'Lost show');
  assert.equal((await lost.actions.settle()).unconfirmed?.production, 'Lost show');
  studio.away = false;
  const sends = came.filter((name) => name === 'graphic-sets').length;
  const told = await lost.actions.settle();
  assert.equal(came.filter((name) => name === 'graphic-sets').length, sends, 'found, not sent again');
  assert.deepEqual(Object.values(lost.bench.project.added.graphics).map(({ title }) => title), ['Strap', 'Goal', 'Clock']);
  assert.equal(told.ok, true, told.error);
  assert.equal(store.productions.filter((each) => each.body.name === 'Lost show').length, 1);
  assert.equal(lost.bench.project.pending, null);
  said('a lost answer: it is there once');

  // Deleted in Studio, then the very same again, with its light: said as it is, and the next look adds it.
  store.deletedProductions.add(store.productions.find((each) => each.body.name === 'Lost show').id);
  assert.match((await lost.plan(last(lost))).error, /^This rundown was not found in your account\./);
  const again = await lost.plan('Lost show', { here: true });
  const gone = await lost.actions.addtostudio(again.id);
  assert.deepEqual([gone.ok, gone.reason], [false, 'deleted'], JSON.stringify(gone));
  assert.equal((await lost.actions.addtostudio((await lost.plan('Lost show', { here: true })).id)).ok, true);
  assert.equal(labels(stored('Lost show')).length, SHOW.cues.length);
  said('one that was deleted there: told, and added as new after another look');

  // A wrong address below a graphic that is left out: the right row is named, and no command runs.
  const asked = came.length;
  await writeRundown(lost.folder, { ...SHOW, cues: [...SHOW.cues, { label: 'Off', osc: { device: 'Desk', address: 'off' } }] });
  assert.match((await lost.plan('Other show')).repair, /Row 6 of rundown\.json \(“Off”\)/);
  assert.equal(came.length, asked);
  said('a row with a wrong address is named by its place');
  console.log('Every delivery went through.');
} finally {
  studio.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
