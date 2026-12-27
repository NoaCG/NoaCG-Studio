// `noacg picture <file> <dir>`: one picture into a package's images/, judged by its bytes, never over
// another file. What a server held to a folder may read is in mcp-root.test.mjs.
//
// Run `npm run build` first - this drives the built `dist/`.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, beforeEach, test } from 'node:test';

import { addPicture, describePicture, PACKAGE_LIMITS, pictureType } from '../dist/commands/picture.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, '..', 'dist', 'index.js');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const WEBP = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');
// A JPEG by its parts: a segment that holds a thumbnail with its own end marker, then the coded
// picture with an escaped FF and a restart mark in it.
const THUMBNAIL = Buffer.from([0xff, 0xe1, 0, 8, 0xff, 0xd8, 1, 2, 0xff, 0xd9]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8]), THUMBNAIL, Buffer.from([0xff, 0xda, 0, 4, 1, 1]), Buffer.from([5, 0xff, 0x00, 6, 0xff, 0xd0]), Buffer.alloc(40, 1), Buffer.from([0xff, 0xd9])]);

const made = [];
let base;
let pkg;
beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-picture-'));
  made.push(base);
  pkg = path.join(base, 'pkg');
  await fs.mkdir(pkg);
  await fs.writeFile(path.join(pkg, 'title.html'), '<html></html>');
});
after(() => Promise.all(made.map((d) => fs.rm(d, { recursive: true, force: true }))));

const put = async (name, bytes) => {
  const file = path.join(base, name);
  await fs.writeFile(file, bytes);
  return file;
};
const images = () => fs.readdir(path.join(pkg, 'images')).catch(() => []);
const noacg = (...args) => new Promise((done) => execFile(process.execPath, [cli, ...args], { cwd: base }, (e, stdout, stderr) => done({ code: e?.code ?? 0, stdout, stderr })));

test('a picture goes into images/, which is made when missing, and the answer is the path to use', async () => {
  const added = await addPicture(await put('Stadion yöllä (1).png', PNG), pkg);
  assert.deepEqual(added, { path: 'images/Stadion-yo-lla-1.png', bytes: PNG.length, imagesBytes: PNG.length, imagesFiles: 1 });
  assert.deepEqual(await fs.readFile(path.join(pkg, added.path)), PNG);
});

test('the bytes decide what it is: four picture types, the extension corrected, everything else refused', async () => {
  assert.deepEqual([PNG, GIF, WEBP, JPEG].map(pictureType), ['png', 'gif', 'webp', 'jpg']);
  assert.equal((await addPicture(await put('art.png', JPEG), pkg)).path, 'images/art.jpg');
  const not = { 'keys.png': 'SECRET=1', 'empty.png': '', 'drawing.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' };
  for (const [name, bytes] of Object.entries(not)) await assert.rejects(addPicture(await put(name, bytes), pkg), /not a whole PNG, JPEG, WebP or GIF/, name);
  // Still being written: it begins like a picture and stops.
  for (const bytes of [PNG, GIF, WEBP, JPEG]) assert.equal(pictureType(bytes.subarray(0, bytes.length - 12)), null);
  // A stray end byte or a thumbnail's end marker is not the picture's end; what follows the end is fine.
  assert.equal(pictureType(Buffer.concat([GIF.subarray(0, 19), Buffer.from([0x21, 0xfe, 9]), Buffer.from('so far;')])), null);
  const signature = PNG.subarray(0, 8);
  assert.equal(pictureType(Buffer.concat([signature, Buffer.from('notes\n'), PNG.subarray(-12)])), null);
  assert.equal(pictureType(Buffer.concat([JPEG, Buffer.from('phone data')])), 'jpg');
  assert.deepEqual(await images(), ['art.jpg']);
});

test('nothing is replaced: another picture gets a new name, the same one keeps its name', async () => {
  const file = await put('sky.png', PNG);
  assert.equal((await addPicture(file, pkg)).path, 'images/sky.png');
  assert.equal((await addPicture(file, pkg)).path, 'images/sky.png');
  const other = Buffer.concat([PNG, Buffer.from('x')]);
  await fs.writeFile(file, other);
  assert.equal((await addPicture(file, pkg)).path, 'images/sky-2.png');
  assert.deepEqual(await fs.readFile(path.join(pkg, 'images', 'sky.png')), PNG);
  assert.deepEqual((await images()).sort(), ['sky-2.png', 'sky.png']);
});

test('pictures in folders under images/ count: a save carries them too', async () => {
  await fs.mkdir(path.join(pkg, 'images', 'logos'), { recursive: true });
  await fs.writeFile(path.join(pkg, 'images', 'logos', 'club.png'), Buffer.alloc(1000));
  assert.equal((await addPicture(await put('sky.png', PNG), pkg)).imagesBytes, PNG.length + 1000);
});

test('the answer names the limits, and says when images/ is past what validate takes', async () => {
  const small = describePicture({ path: 'images/a.png', bytes: 1_200_000, imagesBytes: 1_200_000 });
  assert.match(small, /^images\/a\.png \(from css\/template\.css: \.\.\/images\/a\.png\)\n1\.2 MB; .* one graphic may come to 9\.4 MB, in 24 files\.$/);
  assert.match(describePicture({ path: 'images/a.png', bytes: 1, imagesBytes: 9_300_000 }), /24 files\.$/);
  assert.match(describePicture({ path: 'images/a.png', bytes: 1, imagesBytes: 9_500_000 }), /Too large as it is/);
  assert.match(describePicture({ path: 'images/a.png', bytes: 1, imagesBytes: 1, imagesFiles: 25 }), /Too many files as it is: images\/ alone holds 25/);
  const huge = await put('huge.png', PNG);
  await fs.truncate(huge, 10_000_000);
  await assert.rejects(addPicture(huge, pkg), /huge\.png is 10\.0 MB; .* 9\.4 MB/);
});

test('the limits are the ones validate checks', async () => {
  const bench = await fs.readFile(path.join(here, '..', '..', 'src', 'validation', 'templateBench.ts'), 'utf8');
  assert.equal(PACKAGE_LIMITS.files, Number(/MAX_ASSET_COUNT = (\d+);/.exec(bench)[1]));
  assert.equal(PACKAGE_LIMITS.mediaBytes, Number(/MAX_ASSET_BYTES = (\d+) \* 1024 \* 1024;/.exec(bench)[1]) * 1024 * 1024);
});

test('the terminal: the path first, JSON when asked, and a usage error for a missing word, file or package', async () => {
  await put('my logo.png', PNG);
  const ok = await noacg('picture', 'my logo.png', 'pkg');
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stdout, /^images\/my-logo\.png /);
  assert.equal(JSON.parse((await noacg('picture', 'my logo.png', 'pkg', '--json')).stdout).path, 'images/my-logo.png');
  for (const [args, says] of [
    [['my logo.png'], /Usage: noacg picture <file> <dir>/],
    [['my', 'logo.png', 'pkg'], /needs quotes/],
    [['gone.png', 'pkg'], /gone\.png: no such file/],
    [['pkg', 'pkg'], /pkg: no such file/],
    [['my logo.png', '.'], /not a graphic's folder/],
    [['my logo.png', 'nowhere'], /not a graphic's folder/],
  ]) {
    const r = await noacg('picture', ...args);
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.stderr, says);
  }
  assert.deepEqual((await fs.readdir(base)).sort(), ['my logo.png', 'pkg'], 'a folder was made for a package that is not there');
});
