// Templates from elsewhere: which files are read as one, what stays out, and that it goes out as it came.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import JSZip from 'jszip';
import { asksFor, formOf, inLetters, isForeign, keepZip, knownIn, leftOut, outAgain, sorted, strangeIn, topOf, touchesForeign } from '../src/elsewhere.mjs';
import { readZip } from '../src/zip.mjs';

let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-elsewhere-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

const zipOf = (files, options = {}) => {
  const zip = new JSZip();
  for (const [name, data] of Object.entries(files)) zip.file(name, data, { createFolders: false, ...options });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', platform: 'UNIX' });
};
const found = (files) => sorted(Object.keys(files), (name) => files[name]).templates.map(({ format, at, title }) => [format, at, title]);
const page = (definition, rest = '') => `<html><head><title>From the title</title>${rest}<script>window.SPXGCTemplateDefinition = ${definition};</script></head><body></body></html>`;

test('a ZIP that wants more than its place is refused as a whole', async () => {
  const wrong = async (files, words, options) => assert.rejects(readZip(await zipOf(files, options)), words);
  // The library cleans such a name, so it is put in afterwards.
  const named = async (name) => { const bytes = await zipOf({ ['x'.repeat(name.length)]: 'a' }); return Buffer.from(bytes.toString('latin1').replaceAll('x'.repeat(name.length), name), 'latin1'); };
  for (const name of ['../up.txt', 'a/../../up.txt', '/etc/passwd', 'C:\\x.txt', '..\\up.txt']) await assert.rejects(readZip(await named(name)), /names a file outside itself/, name);
  // On Windows most of these are another file than they say.
  for (const name of ['a\nb', 'a//b', './a', 'CLAUDE.md::$DATA', 'CLAUDE.md.', 'run.bat ', 'x/aux.txt', 'what?.png']) await assert.rejects(readZip(await named(name)), /name that cannot be used/, name);
  await wrong({ [`${'d/'.repeat(17)}x`]: 'a' }, /too long/);
  await wrong({ ['x'.repeat(241)]: 'a' }, /too long/);
  await wrong({ 'Logo.png': 'a', 'logo.PNG': 'b' }, /holds "logo\.PNG" twice/);
  await wrong({ 'link.css': '/etc/passwd' }, /holds a link/, { unixPermissions: 0o120777 });
  await assert.rejects(readZip(Buffer.from('not a zip at all, only words')), /cannot be opened/);
  await assert.rejects(readZip(await zipOf(Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`f${i}`, '']))), { entries: 10 }), /too large/);
});

test('a ZIP is read whichever kind of bytes it comes as', async () => {
  const pack = await new JSZip().file('a.txt', 'A').generateAsync({ type: 'uint8array' });
  // NoaCG's own maker gives a part of a larger memory.
  const larger = new Uint8Array(pack.length + 10);
  larger.set(pack, 7);
  assert.equal(String((await readZip(larger.subarray(7, 7 + pack.length))).get('a.txt')), 'A');
});

test('a name in the letters of an older program is the same name on the way in and out', async () => {
  const old = (name) => Uint8Array.from(name, (sign) => ({ ä: 0x84, ö: 0x94 })[sign] ?? sign.charCodeAt(0));
  const pack = async (...names) => {
    const zip = new JSZip();
    for (const name of names) zip.file(name, name);
    const bytes = await zip.generateAsync({ type: 'nodebuffer', encodeFileName: old });
    // The library says that the names are in UTF-8, which such a program does not.
    for (const [mark, at] of [[0x04034b50, 6], [0x02014b50, 8]]) for (let i = 0; i < bytes.length - 4; i += 1) if (bytes.readUInt32LE(i) === mark) bytes.writeUInt16LE(bytes.readUInt16LE(i + at) & ~0x800, i + at);
    return bytes;
  };
  const came = await pack('sää.png', 'söö.png', 'a.html');
  assert.deepEqual([...(await readZip(came)).keys()], ['sää.png', 'söö.png', 'a.html']);
  const [store, folder] = [path.join(root, 'store'), path.join(root, 'graphic')];
  fs.mkdirSync(folder);
  for (const name of ['sää.png', 'a.html']) fs.writeFileSync(path.join(folder, name), name);
  const out = await outAgain(folder, { zip: await keepZip(store, came) }, store);
  assert.deepEqual([out.changed, out.added, out.removed], [[], [], ['söö.png']]);
  assert.deepEqual([...(await readZip(out.bytes)).keys()], ['sää.png', 'a.html']);
});

test('a ZIP that unpacks to more than it says is stopped', async () => {
  const bytes = await zipOf({ 'big.bin': Buffer.alloc(5e6) });
  await assert.rejects(readZip(bytes, { bytes: 1e6 }), /too large/);
  // It says that the file has one byte.
  const lies = Buffer.from(bytes);
  const at = lies.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  lies.writeUInt32LE(1, at + 24);
  await assert.rejects(readZip(lies), /damaged/);
  const broken = Buffer.from(await zipOf({ 'a.txt': 'words that are here' }, { compression: 'STORE' }));
  broken[broken.indexOf('words')] ^= 1;
  await assert.rejects(readZip(broken), /damaged/);
  assert.equal(deflateRawSync(Buffer.alloc(5e6)).length < bytes.length, true);
});

test('SPX pages are found by their definition, wherever it is written', () => {
  assert.deepEqual(found({
    'pack/a/one.html': page('{ description: "First \\"one\\"", DataFields: [{ field: "f0", },], }'),
    'pack/a/two.htm': '<html><head><title>Second</title><script src="../js/two.js"></script></head><body></body></html>',
    'pack/js/two.js': "var SPXGCTemplateDefinition = { 'steps': 2 }",
    'pack/after.html': '<html><body></body></html><script>window.SPXGCTemplateDefinition = {}</script>',
    'pack/plain.html': '<html></html>',
    'pack/away.html': '<script src="https://example.com/two.js"></script>',
  }), [['spx', 'pack/a/one.html', 'First "one"'], ['spx', 'pack/a/two.htm', 'Second'], ['spx', 'pack/after.html', 'after']]);
});

test('an OGraf graphic is found by its manifest, with or without a page', () => {
  const manifest = (more) => JSON.stringify({ name: 'Strap', main: './lib/graphic.mjs', ...more });
  assert.deepEqual(found({ 'g/strap.ograf.json': manifest(), 'g/lib/graphic.mjs': '' }), [['ograf', 'g/strap.ograf.json', 'Strap']]);
  assert.deepEqual(found({ 'g/strap.ograf.json': manifest() }), []);
  assert.deepEqual(found({ 'strap.ograf.json': manifest({ main: '../graphic.mjs' }), 'graphic.mjs': '' }), []);
  assert.deepEqual(found({ 'strap.ograf.json': '{', 'graphic.mjs': '' }), []);
});

test('what NoaCG made opens as before', () => {
  const definition = page('{}');
  const form = { 'css/template.css': '', 'js/template.js': '' };
  const marked = [definition.replace('<title>', '<meta name="noacg-project-format" content="width=1920; height=1080"><title>'), definition.replace('<script>', '<script id="spx-template-definition">')];
  for (const one of marked) assert.deepEqual(found({ 'a.html': one, ...form }), []);
  // The mark alone is a text that anybody can write, also into a remark.
  for (const one of [...marked, `${definition}<!-- id="spx-template-definition" -->`]) assert.equal(found({ 'a.html': one, 'css/a.css': '' }).length, 1);
  // Others name their files like that as well.
  const files = { 'a.html': definition, ...form };
  assert.equal(found(files).length, 1);
  const manifest = JSON.stringify({ main: 'graphic.mjs', v_noacg: { format: 'noacg-graphic' } });
  assert.deepEqual(found({ 'a.html': definition, 'a.ograf.json': manifest, 'graphic.mjs': '', ...form }), []);
  assert.deepEqual(found({ 'a.ograf.json': manifest, 'graphic.mjs': '' }).length, 1);
});

test('what tells an agent what to do stays out, and so do programs', () => {
  const names = ['a.html', 'CLAUDE.md', 'x/claude.local.md', '.claude/settings.json', '.mcp.json', 'x/.git/config', '_agents/one.md', 'AGENTS.override.md', 'Gemini.md', 'run.bat', 'x/node_modules/y/z.js', '__MACOSX/._a.html', '.DS_Store', 'Thumbs.db', 'agents.html'];
  assert.deepEqual(leftOut(names).told, names.slice(1, 11));
  assert.deepEqual(leftOut(names).out, names.slice(1, 14));
  // Letters that a computer can take for the plain ones.
  assert.deepEqual(leftOut(['AGENT\u017f.md', 'run.p\u017f1']).told, ['AGENT\u017f.md', 'run.p\u017f1']);
  assert.deepEqual([topOf(['p/a', 'p/b/c']), topOf(['p/a', 'q']), topOf(['a']), topOf([])], ['p/', '', '', '']);
});

test('it goes out as the very file that came, and after a change with only that change', async () => {
  const [store, folder] = [path.join(root, 'store'), path.join(root, 'graphic')];
  const files = { 'pack/a.html': page('{}'), 'pack/css/a.css': 'a{}', 'pack/old.js': '1', 'pack/run.bat': 'x', 'pack/desktop.ini': 'y' };
  const came = await zipOf(files);
  const { out } = leftOut(Object.keys(files));
  const note = { zip: await keepZip(store, came), top: 'pack/', out };
  for (const [name, data] of await readZip(came)) if (!out.includes(name)) { const at = path.join(folder, name.slice(5)); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, data); }
  // Windows writes this one by itself.
  fs.writeFileSync(path.join(folder, 'desktop.ini'), 'other');
  const first = await outAgain(folder, note, store);
  assert.equal(first.same, true);
  assert.equal(first.bytes.equals(came), true);

  fs.writeFileSync(path.join(folder, 'css', 'a.css'), 'a{color:red}');
  fs.writeFileSync(path.join(folder, 'new.png'), 'p');
  fs.rmSync(path.join(folder, 'old.js'));
  try { fs.symlinkSync(path.join(root, 'store'), path.join(folder, 'link'), 'junction'); } catch { /* not everybody may */ }
  const second = await outAgain(folder, note, store);
  assert.deepEqual([second.same, second.changed, second.added, second.removed], [false, ['pack/css/a.css'], ['pack/new.png'], ['pack/old.js']]);
  const again = Object.fromEntries([...await readZip(second.bytes)].map(([name, data]) => [name, data.toString()]));
  assert.deepEqual(again, { 'pack/a.html': files['pack/a.html'], 'pack/css/a.css': 'a{color:red}', 'pack/run.bat': 'x', 'pack/desktop.ini': 'y', 'pack/new.png': 'p' });

  fs.appendFileSync(path.join(store, note.zip), 'x');
  await assert.rejects(outAgain(folder, note, store), /damaged/);
  fs.rmSync(path.join(store, note.zip));
  await assert.rejects(outAgain(folder, note, store), /not there any more/);
});

test('a copy beside one from elsewhere is protected too, and nothing in other projects', () => {
  const put = (name, data) => { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), data); };
  for (const name of ['came', 'copy', 'mine']) put(`${name}/a.html`, page('{ "description": "A" }'));
  put('made/a.html', page('{}').replace('<script>', '<script id="spx-template-definition">'));
  put('made/css/template.css', '');
  put('made/js/template.js', '');
  assert.deepEqual(knownIn(root), { names: ['came', 'copy', 'made', 'mine'], elsewhere: {}, noted: [] });
  assert.deepEqual(Object.keys(strangeIn(root)), ['came', 'copy', 'mine']);
  // One without a page, as OGraf allows, counts beside another one.
  put('strap/strap.ograf.json', '{ "main": "graphic.mjs", "name": "Strap" }');
  put('strap/graphic.mjs', '');
  const note = { format: 'spx', at: 'a.html', title: 'My name' };
  const known = knownIn(root, { elsewhere: { came: note, gone: note }, ours: ['mine'] });
  assert.deepEqual(known, { names: ['came', 'copy', 'made', 'mine', 'strap'], elsewhere: { came: note, copy: { format: 'spx', at: 'a.html', title: 'A' }, strap: { format: 'ograf', at: 'strap.ograf.json', title: 'Strap' } }, noted: ['came', 'gone'] });
  assert.deepEqual(['came/README.md', 'made/README.md', 'camel/a.css', 'rundown.json'].map((name) => isForeign(name, known)), [true, false, false, false]);
  assert.deepEqual(['came', 'came/css', '', '.', 'made', 'made/a.html', 'new'].map((name) => touchesForeign(name, known)), [true, true, true, true, false, false, false]);
});

test('a note holds for as long as there is a graphic in its folder, whatever its files say', () => {
  const put = (name, data) => { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), data); };
  const note = { format: 'spx', at: 'a.html', title: 'A' };
  const known = () => Object.keys(knownIn(root, { elsewhere: { came: note }, ours: [] }).elsewhere);
  put('came/.DS_Store', '');
  assert.deepEqual(known(), []);
  put('came/b.html', page('{}'));
  assert.deepEqual(known(), ['came'], 'an agent gave the page another name');
  for (const name of ['a', 'b']) {
    fs.rmSync(path.join(root, 'came'), { recursive: true });
    for (const one of ['css/template.css', 'js/template.js']) put(`came/${one}`, '');
    put(`came/${name}.html`, page('{}').replace('<script>', '<script id="spx-template-definition">'));
    assert.deepEqual(known(), ['came'], name);
  }
});

test('one that is the whole folder stays when a copy of it lies in it', () => {
  for (const name of ['a.html', 'variant/a.html', 'variant/css/a.css']) { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), page('{ "description": "A" }')); }
  const elsewhere = strangeIn(root);
  assert.deepEqual(knownIn(root, { elsewhere }).names, ['.', 'variant']);
  // Without its page it is gone, whatever is in the folders of the others.
  fs.rmSync(path.join(root, 'a.html'));
  assert.deepEqual(knownIn(root, { elsewhere }).names, ['variant']);
  fs.writeFileSync(path.join(root, 'b.html'), page('{}'));
  assert.deepEqual(knownIn(root, { elsewhere }).names, ['.', 'variant']);
});

test('a page made to be slow to read is read at once', () => {
  const began = performance.now();
  assert.deepEqual(found({ 'a.html': '<script '.repeat(200_000) }), []);
  assert.ok(performance.now() - began < 2000);
});

const CALLS = '<script>const play = () => {}; window["update"] = (text) => {};</script>';

test('a page counts only where nothing says more, and those for playout come first', () => {
  const look = (files) => { const { templates, pages, ours } = sorted(Object.keys(files), (name) => files[name]); return [...[templates, pages].map((all) => all.map(({ at }) => at)), ours]; };
  const files = { 'about.html': '<title>About &amp; more</title>', 'strap.htm': CALLS, 'controlpanel.html': CALLS, 'far/bug.html': '<script src="../js/bug.js"></script>', 'js/bug.js': 'webcg.on("play", go)', 'gdd.html': '<script name="graphics-data-definition">{}</script>' };
  const pages = ['strap.htm', 'far/bug.html', 'gdd.html', 'about.html'];
  assert.deepEqual(look(files), [[], pages, []]);
  assert.deepEqual(sorted(['about.html'], () => files['about.html']).pages, [{ format: 'html', at: 'about.html', title: 'About & more' }]);
  // One of the two functions is in many a page with a video in it.
  assert.deepEqual(look({ 'a.html': '<script>function play() { video.play(); } if (window.update == null) go()</script>', 'b.html': CALLS })[1], ['b.html', 'a.html']);
  assert.deepEqual(look({ ...files, 'spx/a.html': page('{}') }), [['spx/a.html'], pages, []]);
  assert.deepEqual(look({ ...files, 'x/a.html': '<meta name="noacg-project-format">', 'x/css/template.css': '', 'x/js/template.js': '' }), [[], pages, ['x/a.html']]);
});

test('a page is read in the letters that it has', () => {
  const words = 'Päivä „1“ €';
  const old = Buffer.from([0x50, 0xe4, 0x69, 0x76, 0xe4, 0x20, 0x84, 0x31, 0x93, 0x20, 0x80]);
  const [little, big] = [Buffer.from(`\ufeff${words}`, 'utf16le'), Buffer.from(`\ufeff${words}`, 'utf16le').swap16()];
  for (const bytes of [Buffer.from(words), Buffer.from(`\ufeff${words}`), old, little, big]) assert.equal(inLetters(bytes), words);
  assert.equal(inLetters(old, 'windows-1252'), words);
  assert.equal(inLetters(old, 'no such letters'), words);
  assert.equal(inLetters(Buffer.concat([Buffer.from(words), Buffer.from([0xe4])])), `${words}\ufffd`, 'one broken letter does not change the others');
  for (const text of ['“HYVÄ” päivää Jyväskylä', '«CAFÉ» à Orléans, été']) assert.equal(inLetters(Buffer.from([...text].map((sign) => ({ '“': 0x93, '”': 0x94 })[sign] ?? sign.charCodeAt(0)))), text, 'two old letters that look like one of today');
  assert.equal(inLetters(Buffer.concat([Buffer.from('<meta charset="iso-8859-5">'), Buffer.from([0xb4])])).at(-1), 'Д');
  assert.equal(inLetters(Buffer.alloc(0)), '');
});

test('beside such a page every other counts that is new and not in NoaCG’s form, and a real template goes first', () => {
  const put = (name, data) => { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), data); };
  for (const name of ['came', 'copy', 'mine']) put(`${name}/a.html`, CALLS);
  put('pack/index.html', CALLS);
  put('pack/spx/a.html', page('{ "description": "A" }'));
  put('page/a.html', '<p>Only words</p>');
  for (const [name, words] of [['a.html', '<meta name="noacg-project-format">'], ['css/template.css', ''], ['js/template.js', ''], ['more/b.html', CALLS]]) put(`made/${name}`, words);
  assert.deepEqual(Object.keys(strangeIn(root)), ['pack'], 'a folder that is opened is not looked through for pages');
  const note = (format) => ({ format, at: 'a.html', title: 'A' });
  const known = (format) => Object.entries(knownIn(root, { elsewhere: { came: note(format) }, ours: ['mine'] }).elsewhere).map(([name, one]) => [name, one.format, one.at]);
  assert.deepEqual(known('spx'), [['came', 'spx', 'a.html'], ['pack', 'spx', 'spx/a.html']]);
  assert.deepEqual(known('html'), [['came', 'html', 'a.html'], ['copy', 'html', 'a.html'], ['pack', 'spx', 'spx/a.html'], ['page', 'html', 'a.html']]);
  assert.deepEqual([undefined, {}, { a: note('ograf') }, { a: note('ograf'), b: note('html') }].map(formOf), [1, 2, 2, 3]);
});

test('a single page goes out as one, and as a ZIP when files came beside it', async () => {
  const [store, folder] = [path.join(root, 'store'), path.join(root, 'graphic')];
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'a.html'), CALLS);
  const note = { zip: await keepZip(store, await zipOf({ 'a.html': CALLS })), single: true };
  const out = async () => { const { bytes, same, page: one, changed, added } = await outAgain(folder, note, store); return [one ? String(bytes) : [...(await readZip(bytes)).keys()], same, changed, added]; };
  assert.deepEqual(await out(), [CALLS, true, [], []]);
  fs.writeFileSync(path.join(folder, 'a.html'), '<p>');
  assert.deepEqual(await out(), ['<p>', false, ['a.html'], []]);
  fs.writeFileSync(path.join(folder, 'a.css'), '');
  assert.deepEqual(await out(), [['a.html', 'a.css'], false, ['a.html'], ['a.css']]);
});

test('a page names the files that lie beside it, and no address', () => {
  assert.deepEqual(asksFor('<link rel="stylesheet" href="css/a.css?1"><script src=\'js/a%20b.js\'></script><img alt="" src=logo.png><img src="logo.png"><script src="https://cdn.example/x.js"></script><img src="data:image/png;base64,x"><img src="../up.png"><a href="other.html">'), ['css/a.css', 'js/a b.js', 'logo.png']);
});
