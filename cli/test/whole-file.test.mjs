// An export never harms the file that is there. Run `npm run build` first.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import files from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { replaceWhole, writeWholeFile } from '../dist/wholeFile.js';

let dir;
const at = (name) => path.join(dir, name);
const read = (name) => fs.readFileSync(at(name), 'utf8');
const refused = (code) => Object.assign(new Error(code), { code });
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whole file ')); });
afterEach(() => { mock.restoreAll(); fs.rmSync(dir, { recursive: true, force: true }); });

test('a new file and one over an earlier one hold exactly what was written', async () => {
  await writeWholeFile(at('a.json'), 'one');
  await writeWholeFile(at('a.json'), new Uint8Array([1, 2, 0]));
  assert.deepEqual([...fs.readFileSync(at('a.json'))], [1, 2, 0]);
  const longest = `${'n'.repeat(251)}.zip`;
  await writeWholeFile(at(longest), 'x');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['a.json', longest]);
});

test('a write that fails in the middle leaves the earlier file and nothing else', async () => {
  fs.writeFileSync(at('show.zip'), 'the good one');
  await assert.rejects(replaceWhole(at('show.zip'), async (name) => { fs.writeFileSync(name, 'half'); throw refused('ENOSPC'); }), { code: 'ENOSPC' });
  await assert.rejects(replaceWhole(at('new.zip'), async (name) => { fs.writeFileSync(name, 'half'); throw refused('ENOSPC'); }), { code: 'ENOSPC' });
  assert.equal(read('show.zip'), 'the good one');
  assert.deepEqual(fs.readdirSync(dir), ['show.zip']);
});

test('one that another program holds open is tried for a moment, then refused', async () => {
  fs.writeFileSync(at('show.zip'), 'the good one');
  const { rename } = files;
  let tries = 0;
  const holds = mock.method(files, 'rename', async (...names) => { tries += 1; if (tries < 3) throw refused('EPERM'); return rename(...names); });
  await writeWholeFile(at('show.zip'), 'newer');
  assert.deepEqual([tries, read('show.zip')], [3, 'newer']);
  holds.mock.mockImplementation(async () => { throw refused('EBUSY'); });
  await assert.rejects(writeWholeFile(at('show.zip'), 'newest'), { code: 'EBUSY' });
  assert.equal(read('show.zip'), 'newer');
  assert.deepEqual(fs.readdirSync(dir), ['show.zip']);
});

test('one that may not be changed is refused', async () => {
  fs.writeFileSync(at('show.zip'), 'the good one');
  mock.method(files, 'access', async () => { throw refused('EACCES'); });
  await assert.rejects(writeWholeFile(at('show.zip'), 'newer'), { code: 'EACCES' });
  assert.equal(read('show.zip'), 'the good one');
});

test('a link stays a link, and its file is the one that changes', { skip: process.platform === 'win32' }, async () => {
  fs.mkdirSync(at('real'));
  fs.writeFileSync(at('real/show.zip'), 'old');
  fs.chmodSync(at('real/show.zip'), 0o640);
  fs.symlinkSync(at('real/show.zip'), at('link.zip'));
  fs.symlinkSync(at('real/later.zip'), at('nowhere.zip'));
  await writeWholeFile(at('link.zip'), 'new');
  await assert.rejects(replaceWhole(at('nowhere.zip'), async (name) => { fs.writeFileSync(name, 'half'); throw new Error('ENOSPC'); }), /ENOSPC/);
  assert.deepEqual(fs.readdirSync(at('real')), ['show.zip']);
  await writeWholeFile(at('nowhere.zip'), 'made');
  assert.ok(fs.lstatSync(at('link.zip')).isSymbolicLink() && fs.lstatSync(at('nowhere.zip')).isSymbolicLink());
  assert.deepEqual([read('real/show.zip'), read('real/later.zip')], ['new', 'made']);
  assert.equal(fs.statSync(at('real/show.zip')).mode & 0o777, 0o640);
});

test('what is no ordinary file is written to as before, and a folder is refused', async () => {
  if (process.platform !== 'win32') await writeWholeFile('/dev/null', 'gone');
  await assert.rejects(writeWholeFile(dir, 'x'));
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('a disk that cannot flush is no fault', async () => {
  const { open } = files;
  mock.method(files, 'open', async (...args) => { const handle = await open(...args); handle.sync = async () => { throw refused('ENOTSUP'); }; return handle; });
  await writeWholeFile(at('a.zip'), 'x');
  assert.equal(read('a.zip'), 'x');
});
