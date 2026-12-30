// Packages and projects from earlier test versions become ordinary graphics of a project.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import JSZip from 'jszip';
import { fieldsOf } from '../src/handedit.mjs';
import { freeName, KITS, oldProjects, readPackage, write } from '../src/starts.mjs';
import { fromCsv } from '../src/tables.mjs';

const PAGE = `<!DOCTYPE html><html><head><script id="spx-template-definition" type="text/javascript">
window.SPXGCTemplateDefinition = { "description": "Strap", "playlayer": "7", "DataFields": [{ "field": "f0", "ftype": "textfield", "title": "Name", "value": "Maya" }] };
</script></head><body><span id="f0">Maya</span></body></html>`;

/** What NoaCG puts beside every page. */
const beside = (folder) => ({ [`${folder}css/template.css`]: '', [`${folder}js/template.js`]: '' });

async function folder(t) {
  const made = await fs.mkdtemp(path.join(os.tmpdir(), 'creator-starts-'));
  t.after(() => fs.rm(made, { recursive: true, force: true }));
  return made;
}
async function zipped(at, name, files) {
  const zip = new JSZip();
  for (const [one, content] of Object.entries(files)) zip.file(one, content);
  await fs.writeFile(path.join(at, name), await zip.generateAsync({ type: 'nodebuffer' }));
  return path.join(at, name);
}
/** A maker that writes down what it was asked. */
function pretend(fail) {
  const asked = [];
  return { asked, make: async () => ({
    scaffold: async (one) => { asked.push(one); return { name: one.name, html: PAGE }; },
    files: async (template) => { asked.push(template); if (template.name === fail) throw new Error('no'); return new Map([['graphic.html', Buffer.from(template.html)]]); },
    close: () => asked.push('closed'),
  }) };
}

test('a picture that SPX wrote in its own way is known by its path in the package', async (t) => {
  const at = await folder(t);
  const fields = [['f0', './images/rose.png'], ['f1', 'rose.png'], ['f2', '/media/images/thorn.png'], ['f3', 'images/rose.png'], ['f4', 'gone.png'], ['f5', 'https://example.com/rose.png']];
  const page = `<script id="spx-template-definition">window.SPXGCTemplateDefinition = ${JSON.stringify({ DataFields: fields.map(([field, value]) => ({ field, ftype: 'filelist', title: field, value })) })};</script>${PAGE}`;
  const { graphics: [one] } = await readPackage(await zipped(at, 'Strap.zip', { 'strap.html': page, ...beside(''), 'images/rose.png': 'a', 'images/thorn.png': 'b' }));
  assert.deepEqual(fieldsOf(one.files.get('strap.html').toString()).map(({ value }) => value), ['images/rose.png', 'images/rose.png', 'images/thorn.png', 'images/rose.png', 'gone.png', 'https://example.com/rose.png']);
  // One in other letters is not written again.
  const old = Buffer.concat([Buffer.from(page), Buffer.from([0x48, 0xe4])]);
  const { graphics: [other] } = await readPackage(await zipped(at, 'Old letters.zip', { 'strap.html': old, ...beside(''), 'images/rose.png': 'a' }));
  assert.deepEqual(Buffer.from(other.files.get('strap.html')), old);
});

test('a package with a page is taken as it is, without its outer folder', async (t) => {
  const at = await folder(t);
  const file = await zipped(at, 'Strap.zip', { 'my_strap/my_strap.html': PAGE, 'my_strap/controlpanel.html': '<p>', 'my_strap/css/template.css': 'a{}', 'my_strap/js/template.js': '' });
  const read = await readPackage(file);
  assert.equal(read.title, 'Strap');
  assert.deepEqual(read.graphics.map(({ name }) => name), ['Strap']);
  const project = await folder(t);
  assert.deepEqual(await write(project, read.graphics), ['strap']);
  assert.deepEqual((await fs.readdir(path.join(project, 'strap'))).sort(), ['controlpanel.html', 'css', 'js', 'my_strap.html']);
  assert.deepEqual(await write(project, read.graphics), ['strap-2'], 'a second one stands beside the first');
});

test('several graphics in one ZIP stay several', async (t) => {
  const at = await folder(t);
  const read = await readPackage(await zipped(at, 'Show.zip', { 'show/Lower third/a.html': PAGE, ...beside('show/Lower third/'), 'show/Bug/b.html': PAGE, ...beside('show/Bug/'), 'show/Bug/parts/inner.html': '<p>' }));
  assert.deepEqual(read.graphics.map(({ name, files }) => [name, [...files.keys()]]), [['Lower third', ['a.html', 'css/template.css', 'js/template.js']], ['Bug', ['b.html', 'css/template.css', 'js/template.js', 'parts/inner.html']]]);
});

test('the pages that control a whole show, and what a Mac adds, are no graphics', async (t) => {
  const at = await folder(t);
  const show = await readPackage(await zipped(at, 'Show.zip', { 'show/show_controlpanel.html': '<p>', 'show/controller.html': '<p>', 'show/strap/strap.html': PAGE, ...beside('show/strap/'), 'show/strap/controlpanel.html': '<p>', 'show/bug/bug.html': PAGE, ...beside('show/bug/') }));
  assert.deepEqual(show.graphics.map(({ name }) => name), ['strap', 'bug']);
  const mac = await readPackage(await zipped(at, 'Mac.zip', { 'strap/strap.html': PAGE, ...beside('strap/'), 'strap/.DS_Store': 'x', '__MACOSX/strap/._strap.html': 'x', 'strap/._strap.html': 'x' }));
  assert.deepEqual(mac.graphics.map(({ name, files }) => [name, [...files.keys()]]), [['Mac', ['strap.html', 'css/template.css', 'js/template.js']]]);
});

test('a page that ends in .htm gets the name that a graphic has', async (t) => {
  const at = await folder(t);
  const { graphics: [one] } = await readPackage(await zipped(at, 'Old.zip', { 'strap.htm': PAGE, ...beside('') }));
  assert.deepEqual([...one.files.keys()], ['strap.html', 'css/template.css', 'js/template.js']);
});

test('two pages need something that says which one is the graphic', async (t) => {
  const at = await folder(t);
  await assert.rejects(readPackage(await zipped(at, 'Two.zip', { 'a.html': PAGE, 'b.html': PAGE, ...beside('') })), /"Two" has several pages \(a\.html, b\.html\)/);
  const { graphics } = await readPackage(await zipped(at, 'Named.zip', { 'a.html': PAGE, 'b.html': PAGE, ...beside(''), 'b.ograf.json': '{}' }));
  assert.equal(graphics.length, 1);
});

test('what cannot be used says why', async (t) => {
  const at = await folder(t);
  await fs.writeFile(path.join(at, 'bad.zip'), 'nothing');
  await assert.rejects(readPackage(path.join(at, 'bad.zip')), /cannot be opened/);
  await assert.rejects(readPackage(await zipped(at, 'o.zip', { 'x.ograf.json': '{}', 'x.mjs': '' })), /is not complete/);
  await assert.rejects(readPackage(await zipped(at, 'p.zip', { 'x.png': '' })), /no graphic in this ZIP/);
  await fs.writeFile(path.join(at, 'table.json'), '[{"a":1}]');
  assert.equal(await readPackage(path.join(at, 'table.json')), null);
  assert.equal(await readPackage(path.join(at, 'x.png')), null);
});

test('a package cannot write outside its folder', async (t) => {
  const project = await folder(t);
  for (const name of ['../out.html', 'a/../../out.html', '..\\out.html']) {
    await assert.rejects(write(project, [{ name: 'Bad', files: new Map([['ok.html', Buffer.from('')], [name, Buffer.from('')]]) }]), /outside itself/);
    assert.deepEqual(await fs.readdir(project), []);
  }
  const at = await folder(t);
  await assert.rejects(readPackage(await zipped(at, 'evil.zip', { 'g/a.html': PAGE, '../../out.html': 'x' })), /outside itself/);
});

test('a pack goes through NoaCG\'s own maker', async (t) => {
  const at = await folder(t);
  await fs.writeFile(path.join(at, 'show.noacgpack.json'), JSON.stringify({ format: 'noacg-pack', version: 3, name: 'Night', cues: [{}], graphics: [{ name: 'Äänestys', type: 'blank', html: PAGE, css: 'a{}', js: '', resolution: { width: 1920, height: 1080 }, fps: 50, assets: [{ path: 'images/a.png', data: 'data:image/png;base64,AAAA' }] }] }));
  const read = await readPackage(path.join(at, 'show.noacgpack.json'));
  assert.deepEqual(read.backup, { show: null, left: [], stays: null, layers: new Map([['Äänestys', 20]]) }, 'a cue without a graphic is none');
  const { template } = read.graphics[0];
  assert.deepEqual(template.settings, { description: 'Strap', playlayer: '7' });
  assert.equal(template.fields[0].title, 'Name');
  assert.equal(template.fps, 50);
  const project = await folder(t);
  const maker = pretend();
  assert.deepEqual(await write(project, read.graphics, maker), ['aanestys']);
  assert.equal(maker.asked.at(-1), 'closed');
});

test('when one of several graphics fails, none is left behind', async (t) => {
  const project = await folder(t);
  const maker = pretend('Two');
  await assert.rejects(write(project, [{ name: 'One', type: 'a', design: 'b' }, { name: 'Two', type: 'a', design: 'c' }], maker), /no/);
  assert.deepEqual(await fs.readdir(project), []);
  assert.equal(maker.asked.at(-1), 'closed');
});

test('a project from an earlier test version opens with its tables, and only its newest state', async (t) => {
  const store = await folder(t);
  const id = '0008065d-8af7-42e6-a51c-0da2ff6ffb4e';
  const old = {
    id, title: 'Old show', rev: 2, updated: 1798018797281, messages: [],
    graphics: [{ id: 'g1', kind: 'lower-third', template: { name: 'Strap', type: 'lower-third', html: PAGE, css: '', js: '', fields: [{ field: 'f0', title: 'Name', ftype: 'textfield', value: 'Lee' }], settings: { playlayer: '1' }, assets: [] } }],
    tables: [{ id: 't', name: 'districts', columns: [{ label: 'ID', key: 'c0' }, { label: 'Who', key: 'c1' }], rows: [{ id: 'r1', values: { c0: 'D1', c1: 'Mira, K' } }, { id: 'r2', values: { c0: 'D2', c1: 'Lee' } }], selected: 'r2', links: [{ graphicId: 'g1', field: 'f0', column: 'c1' }] }],
  };
  await fs.mkdir(path.join(store, id));
  await fs.mkdir(path.join(store, 'something else'));
  await fs.writeFile(path.join(store, id, '0000000001.json'), JSON.stringify({ ...old, title: 'Before' }));
  await fs.writeFile(path.join(store, id, '0000000002.json'), JSON.stringify(old));
  const [found, ...more] = await oldProjects(store);
  assert.equal(more.length, 0);
  assert.deepEqual([found.id, found.name, found.opened], [id, 'Old show', new Date(old.updated).toISOString()]);
  const { title, graphics, tables } = await readPackage(found.file);
  assert.equal(title, 'Old show');
  assert.equal(graphics[0].template.settings.playlayer, '1');
  assert.deepEqual(fromCsv(tables[0].csv), [['ID', 'Who'], ['D1', 'Mira, K'], ['D2', 'Lee']]);
  assert.deepEqual(tables[0].links, [{ at: 0, columns: { f0: 'Who' }, row: { column: 'ID', value: 'D2' } }]);
  assert.deepEqual(await oldProjects(path.join(store, 'nothing')), []);
});

test('folder names are safe on every system', async (t) => {
  const project = await folder(t);
  assert.equal(await freeName(project, 'CON'), 'con-graphic');
  assert.equal(await freeName(project, 'Material'), 'material-graphic');
  assert.equal(await freeName(project, '日本'), 'graphic');
  assert.equal(await freeName(project, ' Löylyä & co. '), 'loylya-co');
});

test('every kit has graphics to start with', () => {
  assert.ok(KITS.length >= 10);
  for (const key of ['id', 'name']) assert.equal(new Set(KITS.map((kit) => kit[key])).size, KITS.length, `two kits with the same ${key}`);
  for (const kit of KITS) assert.ok(kit.graphics.length && kit.graphics.some((one) => one.starter) && kit.graphics.every((one) => one.type && one.design && one.name), kit.name);
});

test('a page without a definition was made elsewhere, alone and in a ZIP', async (t) => {
  const at = await folder(t);
  const plain = '<title>Clock</title><link rel="stylesheet" href="css/a.css"><p>12:00</p>';
  const take = async (name) => { const { graphics, elsewhere, note } = await readPackage(path.join(at, name)); return [graphics.length, elsewhere.templates.map(({ format, at: page }) => [format, page]), elsewhere.single, note]; };
  await fs.writeFile(path.join(at, 'clock.html'), plain);
  assert.deepEqual(await take('clock.html'), [0, [['html', 'clock.html']], true, 'clock.html asks for other files, such as css/a.css. To bring them along, put the whole folder into a ZIP and open that.']);
  await zipped(at, 'Two.zip', { 'x/a.html': plain, 'x/b/b.html': '<script>function play() {} function update() {}</script>', 'x/css/a.css': '' });
  assert.deepEqual(await take('Two.zip'), [0, [['html', 'b/b.html'], ['html', 'a.html']], undefined, undefined]);
  // An SPX template can be a single page too, and NoaCG's own export for CasparCG is one.
  await fs.writeFile(path.join(at, 'strap.html'), PAGE);
  assert.deepEqual((await take('strap.html'))[1], [['spx', 'strap.html']]);
  await fs.writeFile(path.join(at, '.hidden.html'), plain);
  await assert.rejects(readPackage(path.join(at, '.hidden.html')), /cannot open a page with the name/);
  await assert.rejects(readPackage(await zipped(at, 'Half.zip', { 'a.ograf.json': '{', 'index.html': plain })), /This OGraf graphic is not complete/);
});

test('a page beside a graphic of NoaCG’s stays out, and is named', async (t) => {
  const at = await folder(t);
  const marked = PAGE.replace('<head>', '<head><meta name="noacg-project-format" content="width=1920; height=1080">');
  const own = (under) => ({ [`${under}a.html`]: marked, [`${under}css/template.css`]: '', [`${under}js/template.js`]: '', [`${under}extra/more.html`]: '<p>' });
  const take = async (files) => { const { graphics, elsewhere, note } = await readPackage(await zipped(at, 'Mixed.zip', files)); return [graphics.map(({ name, files: all }) => [name, all.size]), elsewhere, note]; };
  const told = (name) => `Not made with NoaCG, so open it in a ZIP of its own: ${name}.`;
  assert.deepEqual(await take({ ...own('good/'), 'bad/index.html': '<p>' }), [[['good', 4]], undefined, told('bad/index.html')]);
  assert.deepEqual(await take({ ...own('good/'), ...own('two/'), 'index.html': '<p>' }), [[['good', 4], ['two', 4]], undefined, told('index.html')]);
  assert.deepEqual(await take({ ...own(''), 'bad/index.html': '<p>' }), [[['Mixed', 5]], undefined, undefined], 'all in its folder belongs to it');
  assert.deepEqual(await take({ ...own('show/good/'), 'show/show_controlpanel.html': '<p>', 'show/index.html': '<p>' }), [[['good', 4]], undefined, undefined]);
});

test('a graphic of NoaCG’s comes in without programs, and they are named', async (t) => {
  const at = await folder(t);
  const marked = PAGE.replace('<head>', '<head><meta name="noacg-project-format" content="width=1920; height=1080">');
  const { graphics, elsewhere, note } = await readPackage(await zipped(at, 'Strap.zip', { 'strap/strap.html': marked, 'strap/css/template.css': '', 'strap/js/template.js': '', 'strap/run.exe': 'MZ' }));
  assert.deepEqual([[...graphics[0].files.keys()], elsewhere, note], [['strap.html', 'css/template.css', 'js/template.js'], undefined, 'Not taken from Strap.zip: strap/run.exe. A graphic does not need such files.']);
});
