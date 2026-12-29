// guards: scripts/ograf-schema-baseline.json, src/export/targets/ografForeign.ts, src/model/foreignPackage.ts, src/output/foreignOgraf.ts, src/export/targets/ografImport.ts, src/control/ografOutcome.ts, src/control/ografContract.ts, e2e/fixtures/ograf-library/**
//
// A STRANGER'S OGRAF PACKAGE AS A LIBRARY ENTRY (docs/work-specs/playout-ograf-rundown/spec.md, E3.1,
// AC-1): the two committed packages by two other authors import as foreign entries with their bytes
// untouched, their identity apart from every other id, and export back to the same revision; every
// archive bound refuses at its edge with its own words; hostile archives and references are refused
// before anything is kept; vendor metadata rides along byte for byte and gives no control; and the
// reading stays linear on hostile input (measured).
//
// No browser: zip in, record out. Rolldown bundles the real modules; JSZip is pointed at this copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import JSZip from 'jszip';
import Ajv2020 from 'ajv/dist/2020.js';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = path.join(root, 'e2e/fixtures/ograf-library');

async function load(entry) {
  const external = ['jszip', 'file-saver'];
  const bundle = await rolldown({ input: entry, platform: 'neutral', external, plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  let code = output[0].code;
  // The download helper is a browser's; nothing here downloads.
  code = code.replace(/import \{ saveAs \} from "file-saver";/, 'const saveAs = () => {};');
  code = code.replaceAll('from "jszip"', `from ${JSON.stringify(import.meta.resolve('jszip'))}`);
  return import(`data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`);
}

const foreign = await load(path.join(root, 'src/export/targets/ografForeign.ts'));
const model = await load(path.join(root, 'src/model/foreignPackage.ts'));
const contract = await load(path.join(root, 'src/control/ografContract.ts'));
const { slug: slugOf } = await load(path.join(root, 'src/model/slug.ts'));
const { importForeignOgraf, readOgrafArchive, foreignPackageZip, entryNameRefusal, withoutComments, OGRAF_ARCHIVE_LIMITS: L } = foreign;
const { verifyForeignPackage, readForeignPackage } = model;

const sha = (b) => createHash('sha256').update(b).digest('hex');

/** A fixture's package files, as committed. */
function fixture(name) {
  const dir = path.join(FIXTURES, name, 'package');
  const files = new Map();
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      const full = path.join(d, e);
      if (statSync(full).isDirectory()) walk(full);
      else files.set(path.relative(dir, full).split(path.sep).join('/'), readFileSync(full));
    }
  };
  walk(dir);
  return files;
}

/** A zip of `files` under `folder/` (none when ''), as an archiver would write it. */
async function zipOf(files, folder = 'pkg/', options = {}) {
  const zip = new JSZip();
  for (const [p, b] of files) zip.file(folder + p, b, options);
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
}

/** The pinned hashes, read off PROVENANCE.md, so the table and the bytes cannot drift apart. */
const PINNED = Object.fromEntries(
  [...readFileSync(path.join(FIXTURES, 'PROVENANCE.md'), 'utf8').matchAll(/^\| `([^`]+\/package\/[^`]+)` \| `([0-9a-f]{64})` \|$/gm)].map((m) => [m[1], m[2]]),
);

test('the committed packages are the bytes their provenance pins', () => {
  assert.equal(Object.keys(PINNED).length, 6);
  for (const [file, hash] of Object.entries(PINNED)) assert.equal(sha(readFileSync(path.join(FIXTURES, file))), hash, file);
  for (const name of ['ebu-scoreboard', 'nytamin-live-poll']) {
    assert.match(readFileSync(path.join(FIXTURES, name, 'LICENSE'), 'utf8'), /^MIT License/);
    for (const p of fixture(name).keys()) assert.ok(PINNED[`${name}/package/${p}`], `${name}/${p} is pinned`);
  }
});

test('two packages by two authors import as foreign entries: bytes untouched, no native scene, identity apart', async () => {
  for (const name of ['ebu-scoreboard', 'nytamin-live-poll']) {
    const files = fixture(name);
    const read = await importForeignOgraf(`${name}.zip`, await zipOf(files));
    assert.ok(read?.ok, `${name}: ${read?.reason}`);
    const { template, record } = read;
    assert.equal(template.html + template.css + template.js, '', 'no native scene');
    assert.deepEqual(template.fields, []);
    const manifest = JSON.parse(files.get(record.manifest).toString('utf8'));
    assert.equal(record.id, manifest.id);
    assert.equal(record.version, manifest.version);
    assert.deepEqual(template.ograf, { v: 1, manifest }, 'E1 reads the manifest as it came');
    // The format is the package's word where it gives one, and said to be assumed where not.
    const req = manifest.renderRequirements?.[0];
    const stated = model.foreignFormatStated(template);
    assert.equal(stated, model.statedFormat(manifest) !== null);
    assert.equal(stated, Boolean(req?.frameRate?.ideal && req?.resolution?.width?.ideal));
    if (stated) assert.deepEqual([template.resolution.width, template.resolution.height, template.fps], [req.resolution.width.ideal, req.resolution.height.ideal, req.frameRate.ideal]);
    // Every file kept, hashed, as an asset under its own path.
    assert.deepEqual(record.files.map((f) => f.path), [...files.keys()].sort());
    for (const f of record.files) assert.equal(f.sha256, sha(files.get(f.path)), f.path);
    const check = await verifyForeignPackage(template);
    assert.ok(check.ok, check.reason);
    for (const [p, b] of files) assert.equal(sha(Buffer.from(check.files.get(p))), sha(b), `${p} kept byte for byte`);
    // The revision is the bytes', not the archive's: another folder, another compression, the same.
    const again = await importForeignOgraf('x.zip', await zipOf(files, '', { compression: 'STORE' }));
    assert.equal(again.record.revision, record.revision);
    // One byte changed anywhere is another revision.
    const changed = new Map(files);
    const main = Buffer.from(changed.get(record.main));
    main[main.length - 1] ^= 1;
    changed.set(record.main, main);
    assert.notEqual((await importForeignOgraf('x.zip', await zipOf(changed))).record.revision, record.revision);
  }
});

test('an export is the package as imported, and re-imports to the same revision', async () => {
  for (const name of ['ebu-scoreboard', 'nytamin-live-poll']) {
    const files = fixture(name);
    const { template, record } = await importForeignOgraf(`${name}.zip`, await zipOf(files));
    const zip = await foreignPackageZip(template);
    const out = new Map();
    for (const e of Object.values(zip.files)) if (!e.dir) out.set(e.name, Buffer.from(await e.async('uint8array')));
    // Under the graphic's own folder, as every target writes it, so a production's collision-
    // suffixed name keeps two copies of one package apart.
    const folder = slugOf(template.name);
    assert.deepEqual([...out.keys()].sort(), [...files.keys()].map((p) => `${folder}/${p}`).sort());
    for (const [p, b] of files) assert.equal(sha(out.get(`${folder}/${p}`)), sha(b), p);
    assert.deepEqual(Object.keys((await foreignPackageZip({ ...template, name: 'Board 2' })).files).filter((n) => !n.endsWith('/')).map((n) => n.split('/')[0])[0], slugOf('Board 2'));
    const back = await importForeignOgraf('back.zip', await zip.generateAsync({ type: 'uint8array' }));
    assert.equal(back.record.revision, record.revision);
    assert.equal(back.record.id, record.id);
  }
});

test('an entry whose bytes changed after import never loads or exports, and says which file', async () => {
  const { template } = await importForeignOgraf('s.zip', await zipOf(fixture('ebu-scoreboard')));
  const tampered = { ...template, assets: template.assets.map((a) => (a.path === 'graphic.mjs' ? { ...a, data: `data:text/javascript;base64,${Buffer.from('export default class {}').toString('base64')}` } : a)) };
  assert.deepEqual(await verifyForeignPackage(tampered), { ok: false, reason: 'its file graphic.mjs has changed since it was imported' });
  // One byte flipped, the size the same: only the hash can tell.
  const flipped = Buffer.from(fixture('ebu-scoreboard').get('graphic.mjs'));
  flipped[100] ^= 1;
  const sameSize = { ...template, assets: template.assets.map((a) => (a.path === 'graphic.mjs' ? { ...a, data: `data:text/javascript;base64,${flipped.toString('base64')}` } : a)) };
  assert.deepEqual(await verifyForeignPackage(sameSize), { ok: false, reason: 'its file graphic.mjs has changed since it was imported' });
  await assert.rejects(foreignPackageZip({ ...tampered, name: 'Scoreboard' }), /graphic\.mjs has changed/);
  const missing = { ...template, assets: template.assets.filter((a) => a.path !== 'thumbnail.webp') };
  assert.deepEqual(await verifyForeignPackage(missing), { ok: false, reason: 'its file thumbnail.webp is missing or unreadable' });
  const damaged = { ...template, assets: template.assets.map((a) => (a.path === 'README.md' ? { ...a, data: 'data:text/markdown;base64,@@not base64@@' } : a)) };
  assert.deepEqual(await verifyForeignPackage(damaged), { ok: false, reason: 'its file README.md is missing or unreadable' });
  const relisted = { ...template, foreign: { ...template.foreign, files: template.foreign.files.filter((f) => f.path !== 'README.md') } };
  assert.deepEqual(await verifyForeignPackage(relisted), { ok: false, reason: 'its file list has changed since it was imported' });
  // A later record is read-only, an unreadable one too; neither is acted on.
  assert.deepEqual(readForeignPackage({ foreign: { ...template.foreign, v: 2 } }), { status: 'read-only', reason: 'was imported by a later version of NoaCG' });
  assert.equal(readForeignPackage({ foreign: { ...template.foreign, extra: 1 } }).status, 'read-only');
  assert.equal(readForeignPackage({ foreign: { ...template.foreign, main: 'nope.mjs' } }).status, 'read-only');
  assert.deepEqual(readForeignPackage({}), { status: 'absent' });
});

test('unknown vendor metadata is kept byte for byte and gives no control', async () => {
  const files = fixture('ebu-scoreboard');
  const manifest = JSON.parse(files.get('scoreboard.ograf.json').toString('utf8'));
  // A vendor's keys at the root, on a property and on an action, one of them shaped like SPX's
  // and one like NoaCG's own (without the sources that make a package ours).
  manifest.v_acme = { steps: 9, buttons: [{ id: 'explode' }], fields: { secret: 'textfield' } };
  manifest.v_spx = { playlayer: '3', out: 'manual', steps: '7' };
  manifest.v_noacg = { format: 'noacg-graphic', version: 1, type: 'lower-third' };
  manifest.schema.properties.homeShort.v_acme = { control: 'password' };
  manifest.customActions[0].v_acme = { hotkey: 'F1', destructive: true };
  const text = `${JSON.stringify(manifest, null, '\t')}\n`;
  const withVendor = new Map(files);
  withVendor.set('scoreboard.ograf.json', Buffer.from(text, 'utf8'));
  const read = await importForeignOgraf('s.zip', await zipOf(withVendor));
  assert.ok(read.ok, read.reason);
  const check = await verifyForeignPackage(read.template);
  assert.equal(Buffer.from(check.files.get('scoreboard.ograf.json')).toString('utf8'), text, 'the manifest bytes as they came');
  assert.equal(read.template.type, 'blank', 'no NoaCG type from a borrowed vendor block');
  assert.equal(read.template.html, '', 'and no native scene');
  // The operator surface is the same as without the vendor keys: no step, field or button more.
  const plain = contract.ografContract(JSON.parse(files.get('scoreboard.ograf.json').toString('utf8')));
  const vendored = contract.ografContract(manifest);
  assert.deepEqual(vendored.steps, plain.steps);
  assert.deepEqual(vendored.descriptors.map((d) => [d.id, d.kind]), plain.descriptors.map((d) => [d.id, d.kind]));
  assert.deepEqual(vendored.buttons.map((b) => b.id), plain.buttons.map((b) => b.id));
});

/** A minimal valid package, plus `extra` files and manifest changes. */
function minimal(extra = {}, manifest = {}) {
  const files = new Map([
    ['m.ograf.json', Buffer.from(JSON.stringify({ $schema: 'https://ograf.ebu.io/v1/specification/json-schemas/graphics/schema.json', id: 'acme-thing', name: 'Thing', main: 'graphic.mjs', supportsRealTime: true, supportsNonRealTime: false, ...manifest }))],
    ['graphic.mjs', Buffer.from("import './lib/a.mjs';\nexport default class extends HTMLElement {}\n")],
    ['lib/a.mjs', Buffer.from('export const a = 1;\n')],
  ]);
  for (const [p, b] of Object.entries(extra)) files.set(p, Buffer.isBuffer(b) ? b : Buffer.from(b));
  return files;
}
const reason = async (bytes) => {
  const r = await importForeignOgraf('x.zip', bytes);
  assert.equal(r?.ok, false, 'refused');
  return r.reason;
};

/** A zip with raw entry names JSZip would not write itself: built by hand, stored, one file each. */
function rawZip(entries) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name, data, mode } of entries) {
    const n = Buffer.from(name, 'utf8');
    const d = Buffer.from(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt32LE(crc(d), 14);
    h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    locals.push(h, n, d);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(mode ? 0x0314 : 20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8);
    c.writeUInt32LE(crc(d), 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(mode ? (mode << 16) >>> 0 : 0, 38); c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}
const okEntries = () => [...minimal()].map(([name, data]) => ({ name: `pkg/${name}`, data }));

test('hostile entry names are refused before anything is kept', async () => {
  assert.match(await reason(rawZip([...okEntries(), { name: 'pkg/../../evil.mjs', data: 'x' }])), /"pkg\/\.\.\/\.\.\/evil\.mjs" climbs out of the archive with "\.\."/);
  assert.match(await reason(rawZip([...okEntries(), { name: '/etc/passwd', data: 'x' }])), /"\/etc\/passwd" is an absolute path/);
  assert.match(await reason(rawZip([...okEntries(), { name: 'C:\\Windows\\x.dll', data: 'x' }])), /"C:\/Windows\/x\.dll" is an absolute path/);
  assert.match(await reason(rawZip([...okEntries(), { name: 'pkg\\..\\evil.mjs', data: 'x' }])), /climbs out/);
  assert.match(await reason(rawZip([...okEntries(), { name: 'pkg/a\u0000.mjs', data: 'x' }])), /control character/);
  assert.match(await reason(rawZip([...okEntries(), { name: 'pkg/./a.mjs', data: 'x' }])), /empty or "\." folder/);
  assert.match(await reason(rawZip([...okEntries(), { name: 'pkg/link', data: '/etc/passwd', mode: 0o120777 }])), /"pkg\/link" is a link/);
  assert.match(await reason(rawZip([...okEntries(), { name: 'pkg/LIB/A.MJS', data: 'x' }])), /"pkg\/LIB\/A\.MJS" is in the archive twice/);
  assert.match(await reason(rawZip([...okEntries(), { name: 'pkg/caf\u00e9.txt', data: 'x' }, { name: 'pkg/cafe\u0301.txt', data: 'y' }])), /is in the archive twice/);
  // The zip library would clean the first name into the second and keep only the later one: the
  // names are judged from the archive's own directory, before it does.
  assert.match(await reason(rawZip([{ name: 'pkg/../pkg/graphic.mjs', data: 'export default class {}' }, ...okEntries()])), /climbs out/);
  assert.match(await reason(rawZip([...okEntries(), { name: '../', data: '' }])), /"\.\.\/" climbs out/);
  // The same names, judged alone (the function the archive reader asks).
  assert.equal(entryNameRefusal('pkg/lib/a.mjs'), null);
  assert.equal(entryNameRefusal('pkg/lib/'), null, 'a folder entry');
});

test('every archive bound refuses one past its edge and admits its edge', async () => {
  // Path length.
  const long = (n) => `pkg/${'a'.repeat(n - 4)}`;
  assert.equal(entryNameRefusal(long(L.pathLength)), null);
  assert.match(entryNameRefusal(long(L.pathLength + 1)), /longer than 240 characters/);
  // Depth.
  const deep = (n) => `${Array.from({ length: n - 1 }, () => 'd').join('/')}/f`;
  assert.equal(entryNameRefusal(deep(L.pathDepth)), null);
  assert.match(entryNameRefusal(deep(L.pathDepth + 1)), /more than 16 folders deep/);
  // Entries: the package's three files plus filler, at the bound and one past it.
  const filler = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}.txt`, '']));
  assert.ok((await importForeignOgraf('x.zip', await zipOf(minimal(filler(L.entries - 4)), ''))).ok);
  assert.match(await reason(await zipOf(minimal(filler(L.entries - 3)), '')), /has 1001 entries; a package may have at most 1000/);
  // One file inflated: at the bound, and one byte past it (packed small, as a bomb is).
  const at = Buffer.alloc(L.fileBytes);
  assert.ok((await readOgrafArchive(await zipOf(new Map([['big.bin', at]])))).ok);
  assert.match(await reason(await zipOf(minimal({ 'big.bin': Buffer.alloc(L.fileBytes + 1) }))), /"pkg\/big\.bin" is larger than 16 MB unpacked/);
  // The whole extraction.
  const parts = Object.fromEntries(Array.from({ length: 3 }, (_, i) => [`p${i}.bin`, Buffer.alloc(L.totalBytes / 3)]));
  assert.ok((await readOgrafArchive(await zipOf(new Map(Object.entries(parts)), ''))).ok);
  assert.match((await readOgrafArchive(await zipOf(new Map(Object.entries({ ...parts, 'one-more.bin': Buffer.alloc(1) })), ''))).reason, /unpacks to more than 48 MB/);
  // The archive itself.
  assert.match((await readOgrafArchive(new Uint8Array(L.archiveBytes + 1))).reason, /larger than 32 MB/);
  // Its references per file.
  const refs = (n) => Array.from({ length: n }, () => "import './lib/a.mjs';").join('\n');
  assert.ok((await importForeignOgraf('x.zip', await zipOf(minimal({ 'graphic.mjs': refs(L.referencesPerFile) })))).ok);
  assert.match(await reason(await zipOf(minimal({ 'graphic.mjs': refs(L.referencesPerFile + 1) }))), /graphic\.mjs names more than 2000 files/);
  // The values themselves, so a changed bound is a decision, not a drift.
  assert.deepEqual({ ...L }, { archiveBytes: 33554432, entries: 1000, fileBytes: 16777216, totalBytes: 50331648, pathLength: 240, pathDepth: 16, referencesPerFile: 2000 });
});

test('a lying end record, a zip64 one and garbage are refused with their reasons', async () => {
  const bytes = await zipOf(minimal(), '');
  const lying = new Uint8Array(bytes);
  lying[lying.length - 12] = 0xff; lying[lying.length - 11] = 0xff; // total entries 0xffff
  assert.match((await readOgrafArchive(lying)).reason, /Zip64/);
  const many = new Uint8Array(bytes);
  many[many.length - 12] = 0xe9; many[many.length - 11] = 0x03; // claims 1001
  assert.match((await readOgrafArchive(many)).reason, /1001 entries/);
  assert.match((await readOgrafArchive(new Uint8Array(100))).reason, /not a readable zip archive/);
  // Bytes prepended to an archive move its directory away from where the end record says.
  const prefixed = new Uint8Array(bytes.length + 16);
  prefixed.set(bytes, 16);
  assert.match((await readOgrafArchive(prefixed)).reason, /directory is not where its end record says/);
});

test('references that leave the package or name nothing are refused with the file and the words', async () => {
  const cases = [
    [{ 'graphic.mjs': "import '../../secret.mjs';\nexport default class {}" }, /graphic\.mjs refers to "\.\.\/\.\.\/secret\.mjs", which is outside the package/],
    [{ 'graphic.mjs': "import x from '/api/me';\nexport default class {}" }, /graphic\.mjs refers to "\/api\/me", which is outside the package/],
    [{ 'graphic.mjs': "import x from './lib/%2e%2e/%2e%2e/x.mjs';\nexport default class {}" }, /outside the package/],
    [{ 'graphic.mjs': "const u = new URL('../peer/data.json', import.meta.url);\nexport default class {}" }, /outside the package/],
    [{ 'graphic.mjs': "import { x } from './nope.mjs';\nexport default class {}" }, /graphic\.mjs refers to "\.\/nope\.mjs", which the package does not contain/],
    [{ 'graphic.mjs': "const m = () => import('../out.mjs');\nexport default class {}" }, /graphic\.mjs refers to "\.\.\/out\.mjs", which is outside the package/],
    [{ 'graphic.mjs': "import _ from 'lodash';\nexport default class {}" }, /graphic\.mjs imports "lodash", which is not a path inside the package/],
    [{ 'style.css': '@import "../theme.css";' }, /style\.css refers to "\.\.\/theme\.css", which is outside the package/],
    [{ 'style.css': '.a { background: url(img/x.png) }' }, /style\.css refers to "img\/x\.png", which the package does not contain/],
  ];
  for (const [extra, expected] of cases) assert.match(await reason(await zipOf(minimal(extra))), expected);
  assert.match(await reason(await zipOf(minimal({}, { main: '../graphic.mjs' }))), /main/);
  assert.match(await reason(await zipOf(minimal({}, { thumbnails: [{ file: 'shot.png', resolution: { width: 1, height: 1 } }] }))), /does not contain "shot\.png"/);
  assert.match(await reason(await zipOf(minimal({ 'm.ograf.json': '{ nope' }))), /m\.ograf\.json is not readable JSON/);
  // What is fine: other schemes, comments, and references inside the package.
  const fine = minimal({
    'graphic.mjs': "// import '../commented.mjs';\n/* import('../also.mjs') */\nimport { a } from './lib/a.mjs';\nconst u = 'http://x//y';\nconst img = new URL('./lib/a.mjs', import.meta.url);\nexport default class extends HTMLElement {}\n",
    'style.css': '.a { background: url(data:image/png;base64,AAAA); } .b { background: url("https://cdn.example/x.png") }',
  });
  fine.set('lazy.mjs', Buffer.from("export const later = () => import('./maybe-never.mjs');"));
  const ok = await importForeignOgraf('x.zip', await zipOf(fine));
  assert.ok(ok.ok, ok.reason);
});

test('only a stranger\'s module Graphic takes this road; ours and an html page beside a manifest do not', async () => {
  const page = new Map([['board.html', Buffer.from('<html></html>')], ['board.ograf.json', Buffer.from(JSON.stringify({ id: 'x-y', main: 'graphic.mjs' }))]]);
  assert.equal(await importForeignOgraf('b.zip', await zipOf(page)), null, 'E1\'s html-with-manifest stays native');
  assert.equal(await importForeignOgraf('b.zip', await zipOf(new Map([['a.html', Buffer.from('<p>')]]))), null, 'an SPX zip');
  const ours = minimal({}, { v_noacg: { format: 'noacg-graphic', version: 1, type: 'lower-third', source: { html: 'a.html', css: 'a.css', js: 'a.js' } } });
  assert.equal(await importForeignOgraf('o.zip', await zipOf(ours)), null, 'a NoaCG dual package');
});

test('comments are stripped in one pass, strings kept', () => {
  assert.equal(withoutComments("a // b\nc /* d */ e 'f // g' \"h /* i\" `j // k`"), "a \nc   e 'f // g' \"h /* i\" `j // k`");
  assert.equal(withoutComments('a /* never closed'), 'a  ');
  assert.equal(withoutComments('import Default/* vendor */from'), 'import Default from', 'a comment still separates tokens');
});

/** CPU milliseconds this thread spends on `reps` calls of `fn`. CPU time, not wall time: on a busy
 *  runner a run of a few milliseconds can finish inside one time slice while a longer one is always
 *  interrupted, which stretches the longer one by about the load. This thread's, not the process's,
 *  which adds the garbage collector's helper threads. */
async function cpuMs(fn, reps) {
  const now = () => {
    const { user, system } = process.threadCpuUsage();
    return (user + system) / 1000;
  };
  const before = now();
  for (let i = 0; i < reps; i++) await fn();
  return now() - before;
}

/** Asserts that reading 4x the input takes under 8x the time: linear reading takes about 4x,
 *  quadratic about 16x. Each sample reads the small input four times as often as the large one,
 *  so both last about as long and garbage collection and the CPU counter's ticks of about 4 ms
 *  land in both alike. The count is set after a warm-up read, doubling until the lower of two
 *  runs of the small input takes 25 ms, so a sample lasts about 100 ms. Each size's fastest of
 *  five samples counts, the sizes taken in turn. The rounds stop past 10 s of CPU (a linear reader
 *  needs 1 to 3 s), so a quadratic one fails with its numbers well inside the CI job's time limit. */
async function assertLinear(label, small, big) {
  await small();
  let reps = 1;
  while (Math.min(await cpuMs(small, reps), await cpuMs(small, reps)) < 25) reps *= 2;
  let s = Infinity;
  let b = Infinity;
  let spent = 0;
  for (let i = 0; i < 5 && spent < 10_000; i++) {
    const smalls = await cpuMs(small, 4 * reps);
    const bigs = await cpuMs(big, reps);
    s = Math.min(s, smalls);
    b = Math.min(b, bigs);
    spent += smalls + bigs;
  }
  const one = s / (4 * reps);
  const four = b / reps;
  assert.ok(four < one * 8, `${label}: ${one.toFixed(1)} ms CPU a read then ${four.toFixed(1)} ms (${(four / one).toFixed(1)}x for 4x the input)`);
  console.log(`  ${label}: ${one.toFixed(1)} ms CPU a read, 4x input ${four.toFixed(1)} ms (${(four / one).toFixed(1)}x)`);
}

test('reading hostile input stays linear: 4x the input takes about 4x the time, never 16x', async () => {
  // Inputs built to make a careless reader quadratic: an unclosed comment opened over and over, an
  // import keyword with no specifier repeated, a huge run of name characters after `import`, and an
  // archive of many entries. Archives are built before timing, so only the reading is timed.
  const N = 25_000;
  const shapes = {
    comments: (n) => '/*'.repeat(n),
    imports: (n) => 'import '.repeat(n),
    names: (n) => `import ${'a '.repeat(n)}`,
    urls: (n) => 'url('.repeat(n),
  };
  for (const [label, make] of Object.entries(shapes)) {
    const ext = label === 'urls' ? 'style.css' : 'graphic.mjs';
    const read = async (n) => {
      const extra = { [ext]: make(n) };
      if (ext === 'graphic.mjs') extra[ext] += '\nexport default class {}';
      const zip = await zipOf(minimal(extra), '', { compression: 'STORE' });
      return () => importForeignOgraf('x.zip', zip);
    };
    await assertLinear(label, await read(N), await read(4 * N));
  }
  const entries = async (n) => {
    const zip = await zipOf(new Map(Array.from({ length: n }, (_, i) => [`e${i}.txt`, Buffer.from('x')])), '');
    return () => readOgrafArchive(zip);
  };
  await assertLinear('entries', await entries(L.entries / 4), await entries(L.entries));
});

test('the bounds are this road\'s: an html zip past them is the native importer\'s, as before', async () => {
  const pack = new Map(Array.from({ length: L.entries + 5 }, (_, i) => [`t${i}.html`, Buffer.from('<p>')]));
  assert.equal(await importForeignOgraf('pack.zip', await zipOf(pack, '')), null);
  const video = new Map([['index.html', Buffer.from('<video src="clip.mp4">')], ['clip.mp4', Buffer.alloc(L.fileBytes + 1)], ['x.ograf.json', Buffer.from('{}')]]);
  assert.equal(await importForeignOgraf('video.zip', await zipOf(video, '')), null);
  // A stranger's package with an html demo page beside it is still one: past a bound it is
  // refused, never handed to the native importer, which reads without these bounds.
  const demo = minimal({ 'index.html': '<p>demo</p>', 'big.png': Buffer.alloc(L.fileBytes + 1) });
  assert.match(await reason(await zipOf(demo)), /"pkg\/big\.png" is larger than 16 MB unpacked/);
  // One of ours is the native importer's past a bound too, unless its component was changed by
  // hand or cannot be read: making it again from its sources could lose that change.
  const { componentHashOf } = await load(path.join(root, 'src/export/targets/ografImport.ts'));
  const ours = async (component, more) => importForeignOgraf('ours.zip', await zipped(component, more));
  const zipped = (component, more) => zipOf(new Map(Object.entries({
    'x.html': '<p>', 'css/template.css': '', 'js/template.js': '', 'mine.mjs': component, ...more,
    'x.ograf.json': JSON.stringify({ main: 'mine.mjs', v_noacg: { format: 'noacg-graphic', version: 1, type: 'lower-third', source: { html: 'x.html', css: 'css/template.css', js: 'js/template.js' }, componentHash: componentHashOf('one') } }),
  }).map(([name, data]) => [name, Buffer.from(data)])), '');
  const clip = { 'clip.mp4': Buffer.alloc(L.fileBytes + 1) };
  assert.equal(await ours('one', clip), null);
  assert.match((await ours('two', clip)).reason, /"clip\.mp4" is larger/);
  assert.match((await ours(Buffer.alloc(L.fileBytes + 1), {})).reason, /"mine\.mjs" is larger/);
});

test('a foreign entry passes the gate on its record, is refused in a pack, and leaves by OGraf alone', async () => {
  const { publishGate } = await load(path.join(root, 'src/validation/publishGate.ts'));
  const { EXPORT_TARGETS, exportTargetsFor } = await load(path.join(root, 'src/export/registry.ts'));
  const packs = await load(path.join(root, 'src/community/packChecks.ts'));
  const { template } = await importForeignOgraf('s.zip', await zipOf(fixture('ebu-scoreboard')));
  assert.deepEqual(publishGate(template, true), { ok: true, errors: [], warnings: [] });
  const later = publishGate({ ...template, foreign: { ...template.foreign, v: 2 } }, true);
  assert.equal(later.ok, false);
  assert.match(later.errors[0].message, /was imported by a later version of NoaCG, so it is kept as it is/);
  assert.deepEqual(exportTargetsFor(template).map((t) => t.id), ['ograf']);
  assert.equal(exportTargetsFor({ ...template, foreign: undefined }).length, EXPORT_TARGETS.length);
  const zip = await EXPORT_TARGETS.find((t) => t.id === 'ograf').build(template);
  assert.ok(zip.file(`${slugOf(template.name)}/graphic.mjs`), 'the package itself');
  for (const t of EXPORT_TARGETS.filter((x) => x.id !== 'ograf')) await assert.rejects(t.build(template), /imported OGraf package, so it exports only as OGraf/, t.id);
  const findings = packs.checkPackGraphics([{ name: 'Board', template }]);
  assert.ok(JSON.stringify(findings).includes('imported OGraf package, made by someone else'), JSON.stringify(findings));
});

test('the production gate: a foreign package publishes (E3.2a), exports by OGraf alone, and says why', async () => {
  const gate = await load(path.join(root, 'src/validation/productionGate.ts'));
  const { template } = await importForeignOgraf('s.zip', await zipOf(fixture('ebu-scoreboard')));
  const graphics = [{ id: 'g', name: 'Scoreboard', type: 'blank', savedAt: '', template }];
  assert.deepEqual(gate.productionGateFailures(graphics, []), [], 'no door named: the record gate alone');
  assert.deepEqual(gate.productionGateFailures(graphics, [], 'ograf'), []);
  assert.deepEqual(gate.productionGateFailures(graphics, [], 'publish'), [], 'its bytes are checked again as the payload is built');
  for (const target of ['spx', 'casparcg', 'html-overlay']) {
    assert.equal(gate.describeProductionGate(gate.productionGateFailures(graphics, [], target)), '"Scoreboard": Scoreboard is an imported OGraf package, so it exports only as OGraf.');
  }
  // The doors ask it with their own way out.
  assert.match(readFileSync(path.join(root, 'src/control/hostedControl.ts'), 'utf8'), /assertProductionGate\(show\.graphics, library, 'publish'\);/);
  const exporter = readFileSync(path.join(root, 'src/export/showExport.ts'), 'utf8');
  assert.match(exporter, /assertProductionGate\(show\.graphics, library, 'spx'\);/);
  assert.match(exporter, /assertProductionGate\(show\.graphics, library, targetId\);/);
});

test('the names JSZip keys files by are the names judged: local headers and an understated directory', async () => {
  // Central names fine, local header names climbing out: the zip library would key by the local ones.
  const zip = rawZip(okEntries());
  const buf = Buffer.from(zip);
  const local = buf.indexOf('pkg/lib/a.mjs');
  buf.write('pkg/../../a.mjs'.slice(0, 13), local, 'latin1');
  assert.match((await readOgrafArchive(new Uint8Array(buf))).reason, /local and central entry names disagree/);
  // An end record claiming two entries over a directory of three.
  const under = Buffer.from(rawZip(okEntries()));
  under.writeUInt16LE(2, under.length - 12);
  under.writeUInt16LE(2, under.length - 14);
  assert.match((await readOgrafArchive(new Uint8Array(under))).reason, /central directory does not match its end record/);
});

test('references: root-absolute leaves, a folder name with # stays a folder, prose in a string is not an import', async () => {
  assert.match(await reason(await zipOf(minimal({ 'p/lib.js': 'x', 'graphic.mjs': "import '/p/lib.js';\nexport default class {}" }))), /"\/p\/lib\.js", which is outside the package/);
  const hash = await importForeignOgraf('x.zip', await zipOf(minimal({ 'a#b/graphic2.mjs': "import './c.mjs';", 'a#b/c.mjs': 'export {}' })));
  assert.ok(hash.ok, hash.reason);
  const prose = await importForeignOgraf('x.zip', await zipOf(minimal({ 'graphic.mjs': "const help = \"usage: import 'my-lib'\"; const t = `see import(\"./demo.js\")`;\nexport default class extends HTMLElement {}\n" })));
  assert.ok(prose.ok, prose.reason);
});

test('a package whose id is dots exports under its name, never climbing out', async () => {
  const files = minimal({}, { id: '..' });
  const read = await importForeignOgraf('x.zip', await zipOf(files));
  assert.ok(read.ok, read.reason);
  const names = Object.keys((await foreignPackageZip({ ...read.template, name: '..' })).files);
  assert.ok(names.every((n) => !n.split('/').includes('..')), names.join(', '));
});

test('a production export to SPX refuses a foreign package by name', async () => {
  const { buildShowZip } = await load(path.join(root, 'src/export/showExport.ts'));
  const { template } = await importForeignOgraf('s.zip', await zipOf(fixture('ebu-scoreboard')));
  const show = { id: 's', name: 'Show', graphics: [{ id: 'g', name: 'Scoreboard', type: 'blank', savedAt: '', template }], cues: [], updatedAt: '' };
  await assert.rejects(buildShowZip(show), /Scoreboard is an imported OGraf package, so it exports only as OGraf\./);
});

test('a page with no crypto.subtle (plain http on a LAN) gets the same sha256', async () => {
  const bytes = fixture('ebu-scoreboard').get('graphic.mjs');
  const withSubtle = await model.sha256(bytes);
  const real = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
  try {
    assert.equal(await model.sha256(bytes), withSubtle);
    assert.equal(withSubtle, sha(bytes));
  } finally {
    Object.defineProperty(globalThis, 'crypto', real);
  }
});

test('minified static imports are read too', async () => {
  assert.match(await reason(await zipOf(minimal({ 'graphic.mjs': "import{a}from'./missing.mjs';export default class extends HTMLElement{}" }))), /graphic\.mjs refers to "\.\/missing\.mjs", which the package does not contain/);
  assert.match(await reason(await zipOf(minimal({ 'graphic.mjs': "import*as x from\"../out.mjs\";export default class{}" }))), /outside the package/);
  assert.match(await reason(await zipOf(minimal({ 'graphic.mjs': "import Default/* vendor */from './missing.mjs';\nexport default class{}" }))), /graphic\.mjs refers to "\.\/missing\.mjs", which the package does not contain/);
  // A comment, now a space, inside a dynamic import or import.meta is still read.
  assert.match(await reason(await zipOf(minimal({ 'graphic.mjs': "const m = () => import/**/('../out.mjs');\nexport default class{}" }))), /"\.\.\/out\.mjs", which is outside the package/);
  assert.match(await reason(await zipOf(minimal({ 'graphic.mjs': "const u = new URL('../peer.json', import.meta/**/.url);\nexport default class{}" }))), /"\.\.\/peer\.json", which is outside the package/);
  const ok = await importForeignOgraf('x.zip', await zipOf(minimal({ 'graphic.mjs': "import{a}from'./lib/a.mjs';export{a}from'./lib/a.mjs';export default class extends HTMLElement{}" })));
  assert.ok(ok.ok, ok.reason);
});

test('a production pack carries a foreign package and reads it back the same', async () => {
  const packs = await load(path.join(root, 'src/packs/graphicsPack.ts'));
  const { template, record } = await importForeignOgraf('s.zip', await zipOf(fixture('ebu-scoreboard')));
  const entry = await packs.packGraphicEntry(template, { name: 'Scoreboard', layer: 5 });
  const { pack, error } = packs.parsePack(JSON.stringify({ format: 'noacg-pack', version: 1, name: 'Backup', graphics: [entry] }));
  assert.equal(error, null);
  const back = pack.graphics[0].template;
  assert.deepEqual(back.foreign, template.foreign);
  assert.deepEqual(back.ograf, template.ograf);
  const check = await verifyForeignPackage(back);
  assert.ok(check.ok, check.reason);
  assert.equal(check.record.revision, record.revision);
  // A record this build cannot read is refused by name, never read as a native graphic.
  const later = { ...entry, foreign: { ...entry.foreign, v: 2 } };
  assert.match(packs.parsePack(JSON.stringify({ format: 'noacg-pack', version: 1, name: 'Backup', graphics: [later] })).error, /“Scoreboard” was imported by a later version of NoaCG/);
});

test('E3.2a: the configured rundown spec\'s own package imports as a foreign entry the outputs can serve', async () => {
  const dir = path.join(root, 'e2e/fixtures/foreign-ograf/rundown');
  const files = new Map(readdirSync(dir).map((n) => [n, readFileSync(path.join(dir, n))]));
  const read = await importForeignOgraf('rundown.zip', await zipOf(files, 'rundown/'));
  assert.ok(read && read.ok, read && !read.ok ? read.reason : 'not read as foreign');
  const check = await model.verifyForeignPackage(read.template);
  assert.ok(check.ok);
  assert.deepEqual([...check.files.keys()].sort(), ['graphic.mjs', 'rundown.ograf.json']);
  assert.equal(read.template.ograf.manifest.stepCount, 3);
  assert.equal(model.foreignTakeRefusal(read.template, 'Board'), null, 'a package this build reads takes');
  assert.match(model.foreignTakeRefusal({ ...read.template, foreign: { ...read.template.foreign, v: 2 } }, 'Board'), /^Board was imported by a later version of NoaCG/);
});

test('#791: a package laid out at 1080p fits a 720p layer whole, and is an "OGraf package" in the library', async () => {
  const output = await load(path.join(root, 'src/output/foreignOgraf.ts'));
  const { libraryKind, statedSize, statedFormat } = model;
  const { graphicKindLabel } = await load(path.join(root, 'src/model/types.ts'));
  const at = (w, h, fps) => ({ renderRequirements: [{ resolution: { width: { ideal: w }, height: { ideal: h } }, ...(fps ? { frameRate: { ideal: fps } } : {}) }] });

  // The size alone is enough to fit by; the format still needs the frame rate.
  assert.deepEqual(statedSize(at(1920, 1080)), { width: 1920, height: 1080 });
  assert.equal(statedFormat(at(1920, 1080)), null);
  assert.deepEqual(statedFormat(at(1920, 1080, 50)), { width: 1920, height: 1080, fps: 50 });
  assert.equal(statedSize({}), null);
  assert.equal(statedSize(at(0, 1080)), null);

  // 1920x1080 onto 1280x720: two thirds, no offset, so the canvas covers the layer exactly.
  const fit = output.foreignFit(at(1920, 1080), { width: 1280, height: 720 });
  assert.deepEqual(fit, { width: 1920, height: 1080, k: 2 / 3, x: 0, y: 0, px: 1, py: 1 });
  assert.equal(fit.width * fit.k, 1280);
  assert.equal(fit.height * fit.k, 720);
  // Another aspect is centred, never stretched; the stage's own size and no size are no fit.
  assert.deepEqual(output.foreignFit(at(1440, 1080), { width: 1920, height: 1080 }), { width: 1440, height: 1080, k: 1, x: 240, y: 0, px: 1, py: 1 });
  assert.equal(output.foreignFit(at(1920, 1080), { width: 1920, height: 1080 }), null);
  assert.equal(output.foreignFit({}, { width: 1280, height: 720 }), null);
  // The picture follows the stated canvas even when an older entry recorded the default; the pivot
  // the adjust tools give in that recorded canvas is mapped onto it. No stated canvas, no fit.
  const old = output.foreignFit(at(1280, 720), { width: 1920, height: 1080 }, { width: 1920, height: 1080 });
  assert.deepEqual([old.width, old.k, old.px, old.py], [1280, 1.5, 1280 / 1920, 720 / 1080]);
  assert.match(output.fittedTransform(old, { dx: 0, dy: 0, s: 0.5, ox: 960, oy: 540 }), /^translate\(960px, 540px\)/);
  // Another shape than the recorded default: each axis is mapped on its own, so the recorded
  // centre is still the picture's centre (a portrait 1080x1920 package, centred on a 1080p stage).
  const portrait = output.foreignFit(at(1080, 1920), { width: 1920, height: 1080 }, { width: 1920, height: 1080 });
  assert.match(output.fittedTransform(portrait, { dx: 0, dy: 0, s: 0.5, ox: 960, oy: 540 }), /^translate\(960px, 540px\)/);
  assert.equal(output.foreignFit({}, { width: 1280, height: 720 }, { width: 1920, height: 1080 }), null);

  // With an adjustment the pivot is carried through the fit: the matrix equals the fit followed by
  // the adjustment about the fitted pivot (playout adjustments AC-10, unchanged for unfitted frames).
  const css = output.fittedTransform(fit, { dx: 30, dy: -12, s: 0.5, ox: 960, oy: 540 });
  const pivot = { x: 0 + (2 / 3) * 960, y: (2 / 3) * 540 };
  const apply = (p) => {
    const f = { x: fit.x + fit.k * p.x, y: fit.y + fit.k * p.y };
    return { x: pivot.x + 30 + 0.5 * (f.x - pivot.x), y: pivot.y - 12 + 0.5 * (f.y - pivot.y) };
  };
  assert.equal(css, `translate(${pivot.x}px, ${pivot.y}px) translate(30px, -12px) scale(0.5) translate(${-pivot.x}px, ${-pivot.y}px) translate(0px, 0px) scale(${2 / 3})`);
  // The canvas centre stays the picture's centre plus the offset.
  assert.deepEqual(apply({ x: 960, y: 540 }), { x: 640 + 30, y: 360 - 12 });

  // The entry carries the size it states even without a frame rate, and names its kind.
  const { template } = await importForeignOgraf('f.zip', await zipOf(fixture('stranger-1080')));
  assert.deepEqual([template.resolution.width, template.resolution.height], [1920, 1080]);
  assert.equal(libraryKind({ type: template.type, template }), 'ograf-package');
  assert.equal(graphicKindLabel(libraryKind({ type: template.type, template })), 'OGraf package');
  assert.equal(libraryKind({ type: 'lower-third', template: {} }), 'lower-third');

  // The stage is sized by NoaCG graphics only: a 4K package is fitted down, never enlarges it.
  const stageOf = (templates) => {
    const s = model.productionStage(templates);
    return [s.width, s.height];
  };
  const fourK = { resolution: { width: 3840, height: 2160, label: '' }, foreign: template.foreign };
  assert.deepEqual(stageOf([]), [1920, 1080]);
  assert.deepEqual(stageOf([fourK]), [1920, 1080]);
  assert.deepEqual(stageOf([fourK, { resolution: fourK.resolution }]), [3840, 2160]);
});

// THE INTEROP MATRIX (#3220): packages written here in the shapes other OGraf tools produce, each
// recorded in interop/matrix.json. Their bytes are what it pins, and the importer and the control
// contract make of each what it records; a variant that breaks the standard is refused in its words.
const { ografLoadData } = await load(path.join(root, 'src/control/ografOutcome.ts'));
const MATRIX = JSON.parse(readFileSync(path.join(FIXTURES, 'interop/matrix.json'), 'utf8'));

test('#3220: each interop package is the bytes the matrix pins and imports with the capabilities it records', async () => {
  assert.deepEqual(MATRIX.packages.map((p) => p.name), ['font-lower-third', 'two-step', 'step-loop', 'nested-table', 'lottie']);
  for (const p of MATRIX.packages) {
    const files = fixture(`interop/${p.name}`);
    assert.deepEqual(Object.fromEntries([...files].map(([f, b]) => [f, sha(b)]).sort()), Object.fromEntries(Object.entries(p.files).sort()), p.name);
    assert.equal(p.origin, 'original, written here', p.name);
    const read = await importForeignOgraf(`${p.name}.zip`, await zipOf(files, `${p.name}/`));
    assert.ok(read?.ok, `${p.name}: ${read && read.reason}`);
    const text = files.get(read.record.manifest).toString('utf8');
    const manifest = JSON.parse(text);
    const surface = contract.ografContract(manifest);
    assert.deepEqual(
      {
        id: read.record.id,
        manifest: read.record.manifest,
        main: read.record.main,
        fields: surface.descriptors.map((d) => [d.key, d.kind, d.label]),
        steps: surface.steps,
        notes: surface.notes,
        loadData: ografLoadData(manifest),
      },
      p.import,
      p.name,
    );
    for (const v of p.variants ?? []) {
      const [from, to] = v.replace;
      assert.ok(text.includes(from), `${p.name}: ${v.cell}`);
      const changed = new Map(files).set(read.record.manifest, Buffer.from(text.replace(from, to)));
      const refused = await importForeignOgraf(`${p.name}.zip`, await zipOf(changed, `${p.name}/`));
      assert.equal(refused?.ok, false, `${p.name}: ${v.cell}`);
      assert.equal(refused.reason, v.refused, `${p.name}: ${v.cell}`);
    }
  }
});

// #3220, NoaCG's own exports beside them (matrix.json `schema`, `tools`, `exports`): the EBU schema
// files vendored for the conformance spec are the bytes the matrix pins, the licence that lets them
// be here, and the revision the weekly drift report was last reviewed against; the packages here
// pass them too; and every package and export has a named result from each outside tool, so a tool
// that did not run says why rather than leaving a gap.
const SCHEMA_DIR = path.join(FIXTURES, 'interop/ebu-schema');
const SCHEMA_BASE = 'https://ograf.ebu.io/v1/specification/json-schemas/';

test('#3220: the vendored EBU schema files are the pinned bytes, under their licence, at the reviewed revision', () => {
  const files = new Map();
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      const full = path.join(d, e);
      if (statSync(full).isDirectory()) walk(full);
      else files.set(path.relative(SCHEMA_DIR, full).split(path.sep).join('/'), readFileSync(full));
    }
  };
  walk(SCHEMA_DIR);
  assert.match(files.get('LICENSE').toString('utf8'), /^MIT License\n\nCopyright \(c\) \d{4} European Broadcasting Union \(EBU\)/);
  files.delete('LICENSE');
  assert.deepEqual(Object.fromEntries([...files].map(([f, b]) => [f, sha(b)]).sort()), Object.fromEntries(Object.entries(MATRIX.schema.files).sort()));
  const baseline = JSON.parse(readFileSync(path.join(root, 'scripts/ograf-schema-baseline.json'), 'utf8')).files;
  assert.deepEqual(Object.keys(baseline).sort(), Object.keys(MATRIX.schema.files).map((f) => SCHEMA_BASE + f).sort());
  for (const [file, hash] of Object.entries(MATRIX.schema.files)) {
    const known = baseline[SCHEMA_BASE + file];
    assert.ok([known.sha256, ...(known.reviewed ?? []).map((r) => r.sha256)].includes(hash), `${file} is a revision the drift report knows`);
  }
});

/**
 * The lines of a `server` cell that need explaining. Plain is: every call answered 200 (a refusal,
 * for an action the graphic does not declare), nothing drawn before play and after stop, the
 * graphic drawn and on the step it was sent to while it is on, an update showing, a second layer
 * leaving the first alone, and clear removing the graphic. Any other line is trouble.
 */
function serverMismatches(server) {
  let step = 0;
  return server.filter((beat) => {
    const [, label, said] = beat.match(/^([^:]+): (.*)$/) ?? [];
    if (!label || /^(console|page error|upload)/.test(label)) return true;
    if (label === 'undeclared action') return !(/^4\d\d /.test(said) && said.endsWith('unmoved'));
    if (!said.startsWith('200')) return true;
    if (label === 'load' || label === 'stop after the end') return !said.includes('blank');
    if (label === 'stop') return said !== '200, blank, moved';
    if (label === 'play past the end') return false;
    if (label === 'play') return !(said.startsWith(`200, step ${step++}, drawn, `) && !said.endsWith('unmoved'));
    if (label === 'play again') return !(said.startsWith('200, step 0, drawn, ') && !said.endsWith('unmoved'));
    if (label.startsWith('play to step ')) return !said.startsWith(`200, step ${parseInt(label.slice(13), 10)}, drawn`);
    if (label === 'update') return !(said.includes('drawn') && said.includes(', shows '));
    if (label.startsWith('action ')) return !said.includes('drawn');
    if (label === 'clear') return said !== '200, removed, blank';
    if (label === 'second layer, load and play') return !(/^200; 200, step 0/.test(said) && said.endsWith('first unmoved') && !said.includes('does not show'));
    if (label === 'second layer, stop and clear') return said !== '200; 200, removed, first unmoved';
    return true;
  });
}

test('#3220: the interop packages pass the vendored EBU schema, and every row has a named result from each outside tool', () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  for (const file of Object.keys(MATRIX.schema.files)) ajv.addSchema(JSON.parse(readFileSync(path.join(SCHEMA_DIR, file), 'utf8')), SCHEMA_BASE + file);
  const validate = ajv.getSchema(`${SCHEMA_BASE}graphics/schema.json`);
  for (const p of MATRIX.packages) {
    const manifest = JSON.parse(fixture(`interop/${p.name}`).get(p.import.manifest).toString('utf8'));
    assert.ok(validate(manifest), `${p.name}: ${JSON.stringify(validate.errors)}`);
  }

  for (const tool of ['ograf-devtool', 'ograf-server']) {
    const pin = MATRIX.tools[tool];
    assert.match(pin.commit, /^[0-9a-f]{40}$/, tool);
    assert.match(pin.licence, /^MIT\b/, `${tool}: nothing under another licence is run for the matrix`);
  }
  const rows = [...MATRIX.packages, ...MATRIX.exports];
  assert.equal(new Set(rows.map((r) => r.name)).size, rows.length, 'row names are unique');
  for (const row of rows) {
    const { devtool, server } = row;
    assert.ok(Array.isArray(devtool?.issues) && Array.isArray(devtool.said) && ['passed', 'failed'].includes(devtool.test), `${row.name}: devtool cell`);
    assert.ok(Array.isArray(server) && server.length && server.every((beat) => typeof beat === 'string'), `${row.name}: server cell`);
    // A devtool complaint is a named result: the row says what it is and why.
    const complained = devtool.test === 'failed' || devtool.issues.some((i) => i.startsWith('error')) || devtool.said.length > 0;
    const named = (row.expected ?? []).filter((e) => e.cell.startsWith('devtool'));
    assert.equal(named.length > 0, complained, `${row.name}: a devtool complaint has an expected entry, and only a complaint does`);
    // So is a beat in ograf-server that did not go as an operator expects.
    const wrong = serverMismatches(server);
    const explained = (row.expected ?? []).filter((e) => e.cell.startsWith('server'));
    assert.equal(explained.length > 0, wrong.length > 0, `${row.name}: a server mismatch has an expected entry, and only a mismatch does: ${wrong.join('; ')}`);
  }
});
