// Whole shows on every way out of Creator: a new rundown in NoaCG Studio, the package and the file for SPX. What a show
// holds is compared before and after, and then each one is played from its first cue to its last, in the project, from
// what Studio stored and from SPX's folder. What a way out does not take has to be named for the person.
// Then its files come into another project, and the show is changed and goes to the same rundown again.
//   node test/whole-shows.mjs [folder for pictures]      needs a browser, noacg.studio for its page, and `npm ci` in cli/
//   WHOLE_SHOW=hockey picks one of them
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { BridgeClient } from '@noacg/cli/dist/bridgeClient.js';
import { closeBrowser, launchBrowser } from '@noacg/cli/dist/browser.js';
import { readPackageInput, unzipTo } from '@noacg/cli/dist/workspace.js';
import { studioActions } from '../app/studio.mjs';
import { noacg } from '../src/check.mjs';
import { getPage } from '../src/page.mjs';
import { KEYS, rowsInStudio } from '../src/show.mjs';
import { maker, readPackage, write } from '../src/starts.mjs';
import { answerOf, Studio } from '../src/studio.mjs';
import { lastOf } from '../src/where.mjs';
import { makeShows } from './shows/make.mjs';
import { SHOWS } from './shows/shows.mjs';
import { studioDoors } from './studio-doors.mjs';

const pictures = process.argv[2];
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-whole-')));
const { commit } = await getPage({ fetch, to: path.join(root, 'page') });
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const site = await studioDoors(root, (pathname) => {
  const name = decodeURIComponent(pathname);
  const at = name.startsWith('/played/') ? path.join(root, name) : path.join(root, 'page', commit, name);
  return !name.startsWith('/api/') && fs.statSync(at, { throwIfNoEntry: false })?.isFile() ? [TYPES[path.extname(at)] ?? 'text/html', fs.readFileSync(at)] : null;
});
const said = (text) => console.log(`  ${text}`);

// ── The shows ──────────────────────────────────────────────────────────────────────────────────

/** Every key of a running order and every kind of row in one show. */
const { graphics: [soon, , score, goal], rundown: hockey } = SHOWS.hockey;
const EVERY = {
  graphics: [soon, score, goal],
  rundown: {
    cues: [
      ...hockey.cues.filter(({ graphic }) => [soon, score, goal].some(({ name }) => name === graphic)),
      { label: 'Dimmer', osc: { device: 'Later', address: '/dim', out: { address: '/dim/off' } } },
      { label: 'Marker', http: { url: 'http://10.0.0.6/mark', body: 'a\nb' } },
      { label: 'Note on', midi: { type: 'note-on', channel: 2, data1: 60 } },
      { label: 'Camera', companion: { page: 1, row: 0, column: 2, name: 'Wide', pageName: 'Cameras' } },
      { label: 'Film', clip: { name: 'Sponsor film' } },
    ],
    folders: [{ name: 'Goal moment', mode: 'together', cues: ['Goal', 'Dimmer'] }, { name: 'Later', cues: ['Break', 'Film'] }],
    pins: [{ cue: 'Goal' }, { graphic: 'Score and clock' }, { folder: 'Later' }],
    data: { match: { home: 'KET' } },
    bindings: { 'Score and clock': { f0: 'match.home', f2: 'sheet.Guests.values.name' } },
    sheets: [{ name: 'Guests', link: 'https://docs.google.com/spreadsheets/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcd/edit#gid=0', shape: 'values' }],
    devices: [{ name: 'Later' }],
    stays: { 'Score and clock': true, 'Back soon': false },
  },
};
assert.deepEqual(Object.keys(EVERY.rundown).toSorted(), KEYS.toSorted(), 'a new key of the running order needs its place in this show and in `held`');

// ── What a show holds ──────────────────────────────────────────────────────────────────────────

/** Which of two graphics lies over the other, and which take each other's place, whatever the numbers are. */
const ranks = (layers) => { const all = [...new Set(Object.values(layers))].sort((a, b) => a - b); return Object.fromEntries(Object.entries(layers).map(([title, layer]) => [title, all.indexOf(layer)])); };

/** Studio gives a table an id, and what follows it names that. */
const shared = ({ data, bindings }, sources = []) => ({
  data, sheets: sources.map(({ label }) => label),
  bindings: JSON.parse(sources.reduce((text, { id, label }) => text.replaceAll(`sheet.${id}.`, `sheet.${label}.`), JSON.stringify(bindings ?? {}))),
});

let bridge;
/** A graphic as NoaCG reads it from its folder. */
const read = async (folder) => { const { bytes, fileName } = await readPackageInput(folder); return (await bridge.readPackage(bytes, fileName)).imported.template; };
const defaults = ({ fields }) => Object.fromEntries(fields.map(({ field, value }) => [field, String(value ?? '')]));

/** The project's own files. @returns the parts of a show, each by the word that the window has for it */
async function held(folder, graphics) {
  const rundown = JSON.parse(fs.readFileSync(path.join(folder, 'rundown.json'), 'utf8'));
  const templates = {};
  for (const one of graphics) templates[one.name] = await read(path.join(folder, one.folder));
  const cues = rundown.cues.filter(({ graphic }) => graphic);
  const stays = Object.fromEntries(graphics.map(({ name }) => [name, rundown.stays[name] === true]));
  const over = (title) => Number(graphics.find((one) => one.name === title).type === 'transition');
  let next = 1;
  return {
    templates,
    cues: cues.map(({ graphic, label, values }) => ({ graphic, label, values: { ...defaults(templates[graphic]), ...values } })),
    notes: cues.map(({ note }) => note),
    'how long cues stay': cues.map(({ duration }) => duration),
    'device cues': rundown.cues.filter(({ graphic, clip }) => !graphic && !clip).map(({ label }) => label),
    clips: rundown.cues.filter(({ clip }) => clip).map(({ label }) => label),
    // The rows of a folder stand together.
    order: rowsInStudio(rundown, graphics.map(({ name }) => name)).map(({ label }) => label),
    folders: (rundown.folders ?? []).map(({ name, mode, cues: labels }) => ({ name, together: mode === 'together', cues: labels })),
    pins: (rundown.pins ?? []).length,
    'shared values': shared(rundown, (rundown.sheets ?? []).map(({ name }) => ({ id: name, label: name }))),
    // In the order of their first cue: what gives way shares the lowest, each one that stays has its own, and a transition is over all.
    layers: Object.fromEntries([...new Set(cues.map(({ graphic }) => graphic))].sort((a, b) => over(a) - over(b)).map((title) => [title, stays[title] || over(title) ? next++ : 0])),
  };
}

/** The same of a production as NoaCG Studio stores it. */
function inStudio(show) {
  const titleOf = (id) => show.graphics.find((one) => one.id === id)?.name;
  const cues = show.cues.filter(({ sourceId }) => sourceId);
  const kind = (cue) => (cue.control?.file ? 'clip' : 'device');
  const others = show.cues.filter(({ sourceId }) => !sourceId);
  return {
    templates: Object.fromEntries(show.graphics.map(({ name, template }) => [name, template])),
    cues: cues.map(({ sourceId, label, values }) => ({ graphic: titleOf(sourceId), label, values })),
    notes: cues.map(({ note }) => note),
    'how long cues stay': cues.map(({ auto }) => auto?.after),
    'device cues': others.filter((one) => kind(one) === 'device').map(({ label }) => label),
    clips: others.filter((one) => kind(one) === 'clip').map(({ label }) => label),
    order: show.cues.map(({ label }) => label),
    folders: (show.folders ?? []).map(({ id, name, mode }) => ({ name, together: mode === 'together', cues: show.cues.filter(({ folderId }) => folderId === id).map(({ label }) => label) })),
    pins: [...show.profile?.pinnedItems ?? [], ...show.profile?.pinnedGraphics ?? []].length,
    'shared values': shared(show, show.sources),
    layers: ranks(Object.fromEntries(show.graphics.map(({ name, layer }) => [name, layer]))),
  };
}

/** The same of a package, whose rundown is a list of cues beside its graphics. */
async function inPackage(file, templates) {
  const { graphics, cues } = JSON.parse(fs.readFileSync(file, 'utf8'));
  return {
    templates: Object.fromEntries((await bridge.packGraphics(fs.readFileSync(file, 'utf8'))).map((one) => [one.name, one])),
    cues: cues.map(({ graphic, label, values }) => ({ graphic, label, values: { ...defaults(templates[graphic]), ...values } })),
    notes: cues.map(({ note }) => note),
    'how long cues stay': cues.map(({ duration }) => duration),
    order: cues.map(({ label }) => label),
    'shared values': shared({}),
    layers: ranks(Object.fromEntries(graphics.map(({ name, layer }) => [name, layer]))),
  };
}

/** The same of the folders for SPX. */
function inSpx(folder) {
  const data = path.join(folder, 'DATAROOT');
  const { templates: items } = JSON.parse(fs.readFileSync(path.join(data, fs.readdirSync(data)[0], 'data', 'rundown.json'), 'utf8'));
  const names = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(data, fs.readdirSync(data)[0], 'profile.json'), 'utf8')).templates.map(({ relpath, description }) => [relpath, description]));
  return {
    pages: Object.fromEntries(items.map(({ relpath }) => [names[relpath], relpath.split('/').slice(2).join('/')])),
    cues: items.map(({ relpath, description, DataFields }) => ({ graphic: names[relpath], label: description, values: Object.fromEntries(DataFields.filter(({ field }) => field).map(({ field, value }) => [field, String(value)])) })),
    // A number there is the time after which SPX takes it out.
    'how long cues stay': items.map(({ out }) => (Number(out) ? Number(out) / 1000 : undefined)),
    order: items.map(({ description }) => description),
    'shared values': shared({}),
    layers: ranks(Object.fromEntries(items.map(({ relpath, webplayout }) => [names[relpath], Number(webplayout)]))),
  };
}

/** For comparing. The size's own name and the layer that a file writes into a page are no part of the graphic. */
const plain = (value) => JSON.parse(JSON.stringify(value ?? null, (key, one) => (key === 'resolution' ? { ...one, label: undefined } : key === 'html' ? one?.replace(/"(playlayer|webplayout)": "\d+"/g, '') : one)));
const LOOK = ['html', 'css', 'js', 'fields', 'resolution', 'fps', 'assets'];
const nothing = (part) => (Array.isArray(part) ? part.map(() => undefined) : undefined);
const alike = (a, b) => isDeepStrictEqual(plain(a), plain(b));
/** The parts of a show that are not the same after it as before. A row that is gone is said once, by its kind. */
function lost(before, after) {
  const other = {
    templates: () => after.templates && Object.entries(before.templates).some(([name, one]) => LOOK.some((key) => !alike({ [key]: one[key] }, { [key]: after.templates[name]?.[key] }))),
    order: () => !alike(before.order.filter((label) => after.order.includes(label)), after.order),
  };
  return Object.keys(before).filter((part) => (other[part] ?? (() => before[part]?.length !== 0 && !alike(before[part], after[part] ?? nothing(before[part]))))());
}

// ── Playing it ─────────────────────────────────────────────────────────────────────────────────

/** Takes the cues one after the other the way a program does: what is up on the same layer goes, and the rest stays.
 *  @param {{ label: string, graphic: string, layer: number, url: string, values: object, ends: boolean }[]} cues
 *  @returns for each cue its words on the picture, and how much of it is seen past what lies over it, from 0 to 1 */
async function played(cues, called) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const faults = [];
  page.on('pageerror', (error) => faults.push(error.message));
  await page.goto(`${process.env.NOACG_URL}/played/stage.html`);
  const seen = [];
  for (const [i, cue] of cues.entries()) {
    const words = await page.evaluate(async ({ url, layer, values }) => {
      for (const one of document.querySelectorAll(`iframe[data-layer="${layer}"], iframe[data-ends]`)) one.remove();
      const frame = Object.assign(document.createElement('iframe'), { src: url });
      frame.dataset.layer = layer;
      frame.style.zIndex = layer;
      document.body.append(frame);
      await new Promise((resolve) => { frame.onload = resolve; });
      const { contentWindow: own, contentDocument: inside } = frame;
      await inside.fonts.ready;
      own.update(JSON.stringify(values));
      own.play();
      await new Promise((resolve) => { setTimeout(resolve, 2500); });
      const shown = [];
      const walk = inside.createTreeWalker(inside.body, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const { textContent, parentElement } = walk.currentNode;
        if (textContent.trim() && !['SCRIPT', 'STYLE'].includes(parentElement.tagName) && parentElement.checkVisibility({ opacityProperty: true, visibilityProperty: true })) shown.push(textContent.trim());
      }
      // A clock runs on between two of these.
      return shown.join(' ').replace(/\d+/g, '0');
    }, cue);
    const shot = async (which) => {
      await page.evaluate((only) => { const all = [...document.querySelectorAll('iframe')]; for (const one of all) one.style.visibility = only === 'all' || (one === all.at(-1)) === (only === 'it') ? '' : 'hidden'; }, which);
      return (await page.screenshot({ omitBackground: true })).toString('base64');
    };
    const [all, others, it] = [await shot('all'), await shot('others'), await shot('it')];
    if (pictures) { fs.mkdirSync(path.join(pictures, called), { recursive: true }); fs.writeFileSync(path.join(pictures, called, `${String(i + 1).padStart(2, '0')}.png`), Buffer.from(all, 'base64')); }
    const past = await page.evaluate(async (shots) => {
      const [whole, rest, alone] = await Promise.all(shots.map(async (one) => {
        const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${one}`)).blob());
        const canvas = new OffscreenCanvas(picture.width, picture.height).getContext('2d');
        canvas.drawImage(picture, 0, 0);
        return canvas.getImageData(0, 0, picture.width, picture.height).data;
      }));
      let [own, seenOf] = [0, 0];
      for (let at = 0; at < alone.length; at += 4) {
        if (alone[at + 3] < 100) continue;
        own += 1;
        // Where it is covered, the picture is the same with it and without it.
        if ([0, 1, 2, 3].some((part) => Math.abs(whole[at + part] - rest[at + part]) > 6)) seenOf += 1;
      }
      return own < 200 ? null : seenOf / own;
    }, [all, others, it]);
    await page.evaluate((ends) => { for (const one of document.querySelectorAll('iframe')) one.style.visibility = ''; if (ends) [...document.querySelectorAll('iframe')].at(-1).dataset.ends = ''; }, cue.ends);
    seen.push({ label: cue.label, words, past });
  }
  await page.close();
  assert.deepEqual(faults, [], called);
  return seen;
}

/** @param {(title: string) => string} urlOf where the page of a graphic is */
const cuesToPlay = (show, layers, urlOf) => show.cues.map(({ graphic, label, values }, i) => ({ graphic, label, values, layer: layers[graphic] + 1, url: urlOf(graphic), ends: Boolean(show['how long cues stay'][i]) }));

/** Puts files where the site has them. */
const serve = (name, content) => { const at = path.join(root, 'played', name); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, content); return `/played/${name.split('/').map(encodeURIComponent).join('/')}`; };

// ── Creator ────────────────────────────────────────────────────────────────────────────────────

/** Creator's own side of "Export" for one project. */
function creator(name, folder, graphics) {
  const bench = {
    project: { id: name, name, folder }, graphics: graphics.map((one) => ({ name: one.folder, title: one.name, width: 1920, height: 1080 })),
    graphic: (one) => ({ folder: path.join(folder, one) }), view: async () => ({ cannot: [], checks: {}, entries: [], steps: [], agents: [] }), marks: async () => ({}), valuesOf: async () => ({}),
    step: (label, work) => work({ project: bench.project }), rememberFor: async (_id, change) => { Object.assign(bench.project, change); }, keepChecks: async () => {},
  };
  const { actions } = studioActions({ bench, scratch: path.join(root, 'scratch'), onChange() {}, open() {}, where: async (file) => path.join(root, `${name} ${file}`), command: noacg, studio: new Studio({ scratch: path.join(root, 'scratch'), answer: answerOf }) });
  const send = async (where, more) => {
    const plan = await actions.plan({ graphics: bench.graphics.map((one) => one.name), where, ...more });
    if (!plan.id) return plan;
    const told = await actions.addtostudio(plan.id);
    assert.equal(told.ok, true, told.error);
    return { ...plan, told };
  };
  return { actions, bench, send, stored: () => site.store.productions.findLast((one) => one.body.name === name).body };
}

let browser;
try {
  await makeShows(path.join(root, 'shows'));
  serve('stage.html', '<!doctype html><style>body { margin: 0; overflow: hidden; background: transparent; } iframe { position: absolute; inset: 0; border: 0; width: 1920px; height: 1080px; transform: scale(.5); transform-origin: 0 0; background: transparent; color-scheme: normal; }</style>');
  const every = path.join(root, 'shows', 'every', 'first');
  fs.cpSync(path.join(root, 'shows', 'hockey', 'first'), every, { recursive: true });
  fs.writeFileSync(path.join(every, 'rundown.json'), JSON.stringify(EVERY.rundown));
  bridge = await BridgeClient.connect();
  browser = await launchBrowser();
  // Creator closes its browser after each file, and here it is the one of everything else.
  const makes = { ...await maker(), close: async () => {} };
  const only = process.env.WHOLE_SHOW;
  for (const [name, { graphics, second }] of Object.entries({ every: EVERY, ...SHOWS })) {
    if (only && only !== name) continue;
    const folder = path.join(root, 'shows', name, 'first');
    const before = await held(folder, graphics);
    const { actions, bench, send, stored } = creator(name, folder, graphics);

    // Out of it: what is not the same afterwards has to be named.
    const plan = await send({ kind: 'new', name });
    assert.ok(plan.id, plan.error ?? JSON.stringify(plan.held));
    const studio = inStudio(stored());
    assert.deepEqual(lost(before, studio), [], `${name}: a new rundown in NoaCG Studio`);
    const pack = path.join(root, await actions.pack());
    const zip = path.join(root, await actions.spx(false));
    const spxFolder = path.join(root, 'played', name, 'spx');
    await unzipTo(fs.readFileSync(zip), spxFolder);
    const spx = inSpx(spxFolder);
    assert.deepEqual(lost(before, await inPackage(pack, before.templates)).toSorted(), (await actions.behind(null)).toSorted(), `${name}: the package`);
    assert.deepEqual(lost(before, spx).toSorted(), (await actions.behind(false)).toSorted(), `${name}: the file for SPX`);
    said(`${name}: whole in a new rundown, and what the package and the file for SPX leave out is named`);

    // Played in the project, from what Studio stored and from the folder for SPX.
    fs.cpSync(folder, path.join(root, 'played', name, 'before'), { recursive: true });
    const pageOf = Object.fromEntries(graphics.map((one) => [one.name, `${one.folder}/${fs.readdirSync(path.join(folder, one.folder)).find((file) => /\.html$/.test(file) && file !== 'controlpanel.html')}`]));
    const composed = {};
    // The dark ground of Studio's preview is not one of the graphic, and would hide what lies under it.
    for (const [title, template] of Object.entries(studio.templates)) composed[title] = serve(`${name}/studio/${title}.html`, (await bridge.call('compose', template, 'off')).replace('<meta name="color-scheme" content="dark">', ''));
    const spxValues = (cues) => cues.map((cue) => ({ ...cue, values: Object.fromEntries(Object.entries(cue.values).map(([field, value]) => [field, value.replace(/\r?\n/g, '<br>')])) }));
    const runs = await Promise.all([
      played(cuesToPlay(before, before.layers, (title) => `/played/${name}/before/${pageOf[title]}`), `${name} before`),
      played(cuesToPlay(studio, studio.layers, (title) => composed[title]), `${name} studio`),
      played(spxValues(cuesToPlay(spx, spx.layers, (title) => `/played/${name}/spx/${spx.pages[title]}`)), `${name} spx`),
    ]);
    // One that covers a cut is gone again by itself.
    const passing = new Set(graphics.filter(({ type }) => type === 'transition').map((one) => one.name));
    const wordsOf = (run) => run.map(({ label, words }) => [label, words]);
    for (const [i, where] of ['NoaCG Studio', 'SPX'].entries()) assert.deepEqual(wordsOf(runs[i + 1]), wordsOf(runs[0]), `${name}: other words on the picture in ${where}`);
    for (const [i, where] of ['the project', 'NoaCG Studio', 'SPX'].entries()) assert.deepEqual(runs[i].filter(({ past, words }, at) => !passing.has(before.cues[at].graphic) && (!words || past === null || past < 0.5)).map(({ label }) => label), [], `${name}: cues that are not seen in ${where}`);
    said(`${name}: ${runs[0].length} cues taken one after the other, each one seen and with the same words everywhere`);

    // Into another project, from each file.
    for (const [file, whole] of [[pack, true], [zip, true], [path.join(root, await actions.ograf(graphics[0].folder)), false]]) {
      const into = fs.mkdtempSync(path.join(root, 'into-'));
      const found = await readPackage(file);
      const folders = await write(into, found.graphics, { make: async () => makes });
      const come = {};
      for (const one of folders) { const template = await read(path.join(into, one)); come[template.name] = template; }
      const wanted = whole ? before.templates : { [graphics[0].name]: before.templates[graphics[0].name] };
      assert.deepEqual([Object.keys(come).toSorted(), lost({ templates: wanted }, { templates: come })], [Object.keys(wanted).toSorted(), []], `${name}: ${path.basename(file)} in another project`);
    }
    said(`${name}: the package, the file for SPX and an OGraf file come into another project as they were`);
    if (!second) continue;

    // The show changes after it went, and goes again.
    const after = path.join(root, 'shows', name, 'second');
    const all = [...graphics, ...second.graphics ?? []];
    const goal = path.join(after, graphics[0].folder);
    const page = path.join(goal, fs.readdirSync(goal).find((file) => /\.html$/.test(file) && file !== 'controlpanel.html'));
    fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace('</head>', '<style>.changed { color: red; }</style></head>'));
    fs.cpSync(after, folder, { recursive: true });
    bench.graphics = all.map((one) => ({ name: one.folder, title: one.name, width: 1920, height: 1080 }));
    const now = await held(folder, all);
    const again = await actions.plan({ graphics: bench.graphics.map((one) => one.name), where: { kind: 'there', id: lastOf(bench.project, false).id }, repeat: 'update' });
    assert.ok(again.id, again.error);
    const [had, told] = [inStudio(stored()), await actions.addtostudio(again.id)];
    assert.equal(told.ok, true, told.error);
    const there = inStudio(stored());
    // A graphic comes as it is now. Of the running order only the cues of a new graphic come, and the rest is named.
    assert.ok(!isDeepStrictEqual(plain(had.templates), plain(there.templates)), `${name}: the changed graphic`);
    assert.deepEqual(lost({ templates: now.templates }, there), [], `${name}: the graphics after the second adding`);
    const rows = (show) => Object.fromEntries([
      ...show.cues.map((cue, i) => [cue.label, plain({ ...cue, note: show.notes[i], stays: show['how long cues stay'][i] })]),
      ...show['device cues'].map((label) => [label, 'device']), ...show.clips.map((label) => [label, 'clip']),
    ]);
    const [wanted, has] = [rows(now), rows(there)];
    const others = [...new Set([...Object.keys(wanted), ...Object.keys(has)])].filter((label) => !isDeepStrictEqual(wanted[label], has[label]));
    const named = again.show.against.filter(({ state }) => state !== 'before');
    const common = (order, other) => order.filter((label) => other.includes(label));
    // A new one comes last there, and the panel says after which cue.
    if (again.show.rows.length) assert.deepEqual(again.plan.position, { place: 'last', beside: had.order.at(-1) }, `${name}: where the new cues go`);
    assert.deepEqual(there.order, [...had.order, ...again.show.rows.map(({ label }) => label)], `${name}: what was there keeps its place`);
    const moved = !isDeepStrictEqual(common(now.order, had.order), common(had.order, now.order));
    for (const label of others) assert.ok(named.some((one) => one.what === 'cue' && one.label === label), `${name}: ${label} is other in Studio, and nothing says so`);
    assert.equal(named.some(({ what }) => what === 'order'), moved, `${name}: whether the order is another one there`);
    said(`${name}: changed and added again, the graphics are the new ones, and what Studio does not get is named`);
  }
} finally {
  await browser?.close();
  await bridge?.close();
  await closeBrowser();
  site.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
