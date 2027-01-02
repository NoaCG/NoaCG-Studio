// The CLI's own logic, with no network, no browser and no NoaCG deployment - so unlike
// smoke.test.mjs this file really runs in CI, on every change, and is where a regression in the
// parts an agent depends on gets caught.
//
// What is covered here is chosen by where a fault would be INVISIBLE until it hurt someone:
//
//   - the flag grammar (output.ts). Every command reads its arguments through it, and it is the
//     documented contract in `noacg --help`. A `--no-bench` that stopped meaning `bench: false`
//     would silently start benching in save; nothing else would notice.
//   - the workspace <-> zip boundary (workspace.ts). This is the module that has actually been
//     wrong twice: a PowerShell-authored zip carrying backslash separators, and a regenerate that
//     left a second manifest behind. It is also where a hostile package is refused - `unzipTo`
//     writes attacker-named paths to disk, which is the one genuinely dangerous thing the CLI does.
//   - the credential store (auth.ts). The only secret the CLI holds, and its precedence rule
//     (NOACG_AGENT_KEY beats the file) is what CI setups depend on.
//   - the field-list grammar (scaffold.ts), the one place a typo becomes a graphic.
//   - the process contract: exit codes and the JSON-on-stdout rule an agent parses.
//
// Run `npm run build` first - these import the built `dist/`.

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import JSZip from 'jszip';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, promisify } from 'node:util';
import { test } from 'node:test';

import { readDoc, skillDir } from '../dist/commands/docs.js';
import { flagBool, flagList, flagNumber, flagString, parseArgs, table, UsageError } from '../dist/output.js';
import { FRAMES_MARKER, isGeneratedFile, markFramesDir, packageEntries, readPackageInput, removeStaleGenerated, unzipTo, zipDirectory } from '../dist/workspace.js';
import { AGENT_KEY_PREFIX, credentialsPath, displayPrefix, forgetKey, isAgentKey, resolveKey, storeKey } from '../dist/auth.js';
import { bridgeVersion, cliVersion, configDir, credentialsDir, noacgUrl } from '../dist/config.js';
import { fieldListNotes, mappingLines, scaffoldedLine, parseFieldList, scaffoldRequestFrom } from '../dist/commands/scaffold.js';
import { openUrl, openUrlCommand } from '../dist/openUrl.js';
import { withTimeout } from '../dist/browser.js';

const exec = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, '..', 'dist', 'index.js');

async function tmpdir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'noacg-unit-'));
}

/** Run the built CLI. Never inherits the developer's key or deployment. */
async function run(args, env = {}) {
  const clean = { ...process.env, NOACG_URL: 'http://127.0.0.1:1', ...env };
  if (!env.NOACG_AGENT_KEY) delete clean.NOACG_AGENT_KEY;
  try {
    const { stdout, stderr } = await exec(process.execPath, [cli, ...args], { env: clean, maxBuffer: 16 * 1024 * 1024 });
    return { code: 0, stdout, stderr };
  } catch (e) {
    return { code: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

// ---------------------------------------------------------------- the flag grammar

test('parseArgs reads the documented forms', () => {
  const a = parseArgs(['validate', './pkg', '--screenshots', './shots', '--out=x.png', '--json', '--no-bench']);
  assert.deepEqual(a._, ['validate', './pkg']);
  assert.equal(a.flags.screenshots, './shots');
  assert.equal(a.flags.out, 'x.png');
  assert.equal(a.flags.json, true);
  assert.equal(a.flags.bench, false, '--no-bench must land as bench:false, not a "bench" string');
});

test('parseArgs collects a repeated key into an array', () => {
  const a = parseArgs(['pack', 'a', 'b', '--layer', '20', '--layer', '21', '--out', 'p.json']);
  assert.deepEqual(a._, ['pack', 'a', 'b']);
  assert.deepEqual(a.flags.layer, ['20', '21']);
  assert.deepEqual(flagList(a, 'layer'), ['20', '21']);
});

test('parseArgs: a lone flag before another flag is true, and `--` ends flag parsing', () => {
  const a = parseArgs(['screenshot', 'pkg', '--json', '--out', 'x.png', '--', '--not-a-flag']);
  assert.equal(a.flags.json, true);
  assert.equal(a.flags.out, 'x.png');
  assert.deepEqual(a._, ['screenshot', 'pkg', '--not-a-flag']);
});

test('parseArgs: an `=` value keeps everything after the first `=`', () => {
  // `--set` values are user data: "Home=FC Bar=None" must survive intact.
  const a = parseArgs(['scaffold', '--set=Home=FC Bar=None']);
  assert.equal(a.flags.set, 'Home=FC Bar=None');
});

test('parseArgs: an empty `=` value is an empty string, not true', () => {
  // `--name=` means "no name", and the difference matters: `true` would be stringified into one.
  const a = parseArgs(['scaffold', '--name=']);
  assert.equal(a.flags.name, '');
  assert.equal(flagString(parseArgs(['scaffold', '--name=']), 'name'), '');
});

test('flag readers: the last value wins, booleans have a fallback, numbers are checked', () => {
  const a = parseArgs(['x', '--name', 'first', '--name', 'second', '--fps', '50', '--flagged']);
  assert.equal(flagString(a, 'name'), 'second');
  assert.equal(flagString(a, 'missing'), undefined);
  assert.equal(flagString(a, 'flagged'), undefined, 'a boolean flag is not a string value');
  assert.equal(flagNumber(a, 'fps'), 50);
  assert.equal(flagNumber(a, 'missing'), undefined);
  assert.equal(flagBool(a, 'missing', true), true);
  assert.equal(flagBool(a, 'flagged', false), true);
  assert.equal(flagBool(parseArgs(['x', '--bench=false']), 'bench', true), false);
  assert.equal(flagBool(parseArgs(['x', '--bench=off']), 'bench', true), false);
  assert.equal(flagBool(parseArgs(['x', '--no-bench']), 'bench', true), false);
  assert.throws(() => flagNumber(parseArgs(['x', '--fps', 'fast']), 'fps'), UsageError);
});

test('table pads every column but the last', () => {
  const rendered = table([['a', 'bb', 'c'], ['aaa', 'b', 'dddd']]);
  assert.deepEqual(rendered.split('\n'), ['a    bb  c', 'aaa  b   dddd']);
});

// ---------------------------------------------------------------- the field-list grammar

test('parseFieldList reads kinds, defaults and select options', () => {
  const fields = parseFieldList('Artist:text=Anna, Song, Progress:number=42, Mood:select=calm|loud');
  assert.deepEqual(fields[0], { label: 'Artist', kind: 'text', value: 'Anna' });
  assert.deepEqual(fields[1], { label: 'Song', kind: 'text' }, 'no kind means text, no `=` means no default');
  assert.deepEqual(fields[2], { label: 'Progress', kind: 'number', value: '42' });
  assert.equal(fields[3].kind, 'select');
  assert.equal(fields[3].value, 'calm', 'the first option is the default');
  assert.deepEqual(fields[3].options, [{ label: 'calm', value: 'calm' }, { label: 'loud', value: 'loud' }]);
});

test('parseFieldList: an empty default is kept, and blank items are dropped', () => {
  assert.deepEqual(parseFieldList('Note:text='), [{ label: 'Note', kind: 'text', value: '' }]);
  assert.deepEqual(parseFieldList('A,,  ,B').map((f) => f.label), ['A', 'B']);
});

test('parseFieldList takes the hidden kind the contract teaches, and a leading empty select option (#769)', () => {
  assert.deepEqual(parseFieldList('Shown:hidden=A'), [{ label: 'Shown', kind: 'hidden', value: 'A' }]);
  const [pick] = parseFieldList('Pick 1:select=|A|B');
  assert.equal(pick.value, '', 'nothing picked yet is the default');
  assert.deepEqual(pick.options.map((o) => o.value), ['', 'A', 'B']);
  assert.deepEqual(parseFieldList('Mood:select=calm||loud|')[0].options.map((o) => o.value), ['calm', 'loud'], 'an inner or trailing empty is a typo');
  assert.throws(() => parseFieldList('Mood:select=|'), (e) => e instanceof UsageError && /needs options/.test(e.message));
});

test('parseFieldList refuses an unknown kind and a select with no options', () => {
  assert.throws(() => parseFieldList('Score:tally=3'), (e) => e instanceof UsageError && /kinds are/.test(e.message));
  assert.throws(() => parseFieldList('Mood:select'), (e) => e instanceof UsageError && /needs options/.test(e.message));
});

// ---------------------------------------------------------------- the workspace <-> zip boundary

test('isGeneratedFile names the generated half, and only at the top level', () => {
  for (const generated of ['thing.ograf.json', 'graphic.mjs', 'FIELDS.md', 'README.md', 'GETTING-ON-AIR.md', 'controlpanel.html', 'thumbnail.png']) {
    assert.equal(isGeneratedFile(generated), true, generated);
  }
  for (const source of ['scoreboard.html', 'css/style.css', 'js/graphic.js', 'assets/logo.png']) {
    assert.equal(isGeneratedFile(source), false, source);
  }
  assert.equal(isGeneratedFile('nested/graphic.mjs'), false, 'a nested file is never the generated half');
});

test('zipDirectory -> packageEntries round trips under one top folder, with / separators', async () => {
  const dir = await tmpdir();
  const pkg = path.join(dir, 'my-graphic');
  await fs.mkdir(path.join(pkg, 'css'), { recursive: true });
  await fs.writeFile(path.join(pkg, 'my_graphic.html'), '<h1>hi</h1>');
  await fs.writeFile(path.join(pkg, 'css', 'style.css'), 'body{}');
  await fs.mkdir(path.join(pkg, 'node_modules'), { recursive: true });
  await fs.writeFile(path.join(pkg, 'node_modules', 'junk.js'), 'nope');

  const bytes = await zipDirectory(pkg);
  const raw = Object.keys((await JSZip.loadAsync(bytes)).files).filter((p) => !p.endsWith('/'));
  assert.ok(raw.every((p) => !p.includes('\\')), `a zip entry must never carry a backslash: ${raw.join(', ')}`);
  assert.ok(raw.every((p) => p.startsWith('my-graphic/')), `every entry sits under the top folder: ${raw.join(', ')}`);
  assert.ok(!raw.some((p) => p.includes('node_modules')), 'node_modules is never packaged');

  const entries = await packageEntries(bytes);
  assert.deepEqual([...entries.keys()].sort(), ['css/style.css', 'my_graphic.html']);
  assert.equal(Buffer.from(entries.get('css/style.css')).toString('utf8'), 'body{}');
});

test('frames the CLI wrote inside a package, and the last thumbnail, are never read back in as the graphic', async () => {
  const dir = await tmpdir();
  const pkg = path.join(dir, 'my-graphic');
  await fs.mkdir(path.join(pkg, 'images'), { recursive: true });
  await fs.writeFile(path.join(pkg, 'my_graphic.html'), '<h1>hi</h1>');
  await fs.writeFile(path.join(pkg, 'images', 'logo.png'), 'a real asset');
  await fs.writeFile(path.join(pkg, 'thumbnail.png'), 'the frame of an earlier validate');

  // `--screenshots ./shots` from inside the package: marked, so the frames stay out of the zip.
  assert.equal(await markFramesDir(path.join(pkg, 'shots'), pkg), true);
  await fs.writeFile(path.join(pkg, 'shots', 'onair.png'), 'an old frame');
  // Outside the package, and the package folder itself, are left alone.
  assert.equal(await markFramesDir(path.join(dir, 'elsewhere'), pkg), false);
  assert.equal(await markFramesDir(pkg, pkg), false);
  await assert.rejects(fs.stat(path.join(pkg, FRAMES_MARKER)), 'the package folder is never marked, or nothing would be packaged');

  const entries = await packageEntries(await zipDirectory(pkg));
  assert.deepEqual([...entries.keys()].sort(), ['images/logo.png', 'my_graphic.html']);
});

test('packageEntries strips one top folder only when every entry shares it', async () => {
  const shared = new JSZip();
  shared.file('slug/a.html', 'a');
  shared.file('slug/css/b.css', 'b');
  assert.deepEqual([...(await packageEntries(await shared.generateAsync({ type: 'uint8array' }))).keys()].sort(), ['a.html', 'css/b.css']);

  // Two top folders, or a file at the root, mean there is no export wrapper to strip.
  const mixed = new JSZip();
  mixed.file('one/a.html', 'a');
  mixed.file('two/b.html', 'b');
  assert.deepEqual([...(await packageEntries(await mixed.generateAsync({ type: 'uint8array' }))).keys()].sort(), ['one/a.html', 'two/b.html']);

  const flat = new JSZip();
  flat.file('a.html', 'a');
  flat.file('css/b.css', 'b');
  assert.deepEqual([...(await packageEntries(await flat.generateAsync({ type: 'uint8array' }))).keys()].sort(), ['a.html', 'css/b.css']);
});

test('unzipTo --generatedOnly leaves every source untouched', async () => {
  const dir = await tmpdir();
  const pkg = path.join(dir, 'ws');
  await fs.mkdir(pkg, { recursive: true });
  await fs.writeFile(path.join(pkg, 'ws.html'), 'MINE - the agent designed this');
  await fs.writeFile(path.join(pkg, 'graphic.mjs'), 'old');

  const zip = new JSZip();
  zip.file('ws/ws.html', 'REGENERATED - must not land');
  zip.file('ws/graphic.mjs', 'new');
  zip.file('ws/ws.ograf.json', '{}');
  const written = await unzipTo(await zip.generateAsync({ type: 'uint8array' }), pkg, { generatedOnly: true });

  assert.deepEqual(written.sort(), ['graphic.mjs', 'ws.ograf.json']);
  assert.equal(await fs.readFile(path.join(pkg, 'ws.html'), 'utf8'), 'MINE - the agent designed this');
  assert.equal(await fs.readFile(path.join(pkg, 'graphic.mjs'), 'utf8'), 'new');
});

const BACKSLASH = String.fromCharCode(92);

/**
 * A zip carrying entry names JSZip's own API refuses to create. `zip.file('../x')` is resolved
 * away on the way in, so a traversal fixture has to be planted on the ZipObject after the fact -
 * which is exactly what a hostile zip authored by anything other than JSZip looks like on read.
 */
async function hostileZip(names) {
  const zip = new JSZip();
  zip.file('graphic.mjs', 'legitimate');
  names.forEach((name, i) => {
    const slot = `slot${i}`;
    zip.file(slot, 'pwned');
    const entry = zip.files[slot];
    delete zip.files[slot];
    entry.name = name;
    zip.files[name] = entry;
  });
  return zip.generateAsync({ type: 'uint8array' });
}

test('unzipTo refuses a zip entry that escapes the target directory', async () => {
  // A package can come from anywhere - the Import door, a colleague, a registry - so the one
  // operation here that writes attacker-named paths to disk has to refuse to leave its directory.
  //
  // Two spellings, and they are NOT defended by the same thing:
  //   `../x`  - JSZip resolves it away while reading, so it arrives already flattened to a
  //             contained path. Harmless, and asserted here so a JSZip upgrade that stopped doing
  //             it could not pass silently.
  //   `..\x`  - a zip path is `/`-separated by spec, so JSZip leaves this exactly as it found it -
  //             and then path.join on Windows reads `\` as a separator and it escapes for real.
  //             `packageEntries` normalizes the separator so both spellings meet the same check,
  //             and the check compares against `<dir><sep>` rather than `<dir>`, because
  //             `..\pkg-evil\x` resolves to a SIBLING whose name merely STARTS with the target's -
  //             which a bare startsWith accepted, until 2026-08-26.
  const dir = await tmpdir();
  const pkg = path.join(dir, 'pkg');
  const bytes = await hostileZip([
    '../../escaped.txt',
    '../pkg-evil/graphic.mjs',
    `..${BACKSLASH}..${BACKSLASH}escaped-windows.txt`,
    `..${BACKSLASH}pkg-evil${BACKSLASH}graphic.mjs`,
  ]);

  const written = await unzipTo(bytes, pkg);
  for (const rel of written) {
    const target = path.resolve(pkg, ...rel.split('/'));
    assert.ok(target.startsWith(path.resolve(pkg) + path.sep), `${rel} was written outside the package directory`);
  }
  assert.ok(!written.some((f) => /escaped-windows/.test(f)), `a \\-separated traversal must be dropped: ${written.join(', ')}`);
  assert.deepEqual((await fs.readdir(dir)).sort(), ['pkg'], 'nothing was written beside the package directory');
  assert.equal(await fs.readFile(path.join(pkg, 'graphic.mjs'), 'utf8'), 'legitimate');
});

test('packageEntries reads a Windows-authored zip the same way on every platform', async () => {
  // PowerShell's Compress-Archive writes `\` separators. Without normalizing, Linux writes one
  // file literally named `pkg\css\style.css` and the package is quietly broken.
  const zip = new JSZip();
  zip.file('slot', 'body{}');
  const entry = zip.files.slot;
  delete zip.files.slot;
  entry.name = `pkg${BACKSLASH}css${BACKSLASH}style.css`;
  zip.files[entry.name] = entry;
  zip.file('pkg/pkg.html', '<h1/>');

  const entries = await packageEntries(await zip.generateAsync({ type: 'uint8array' }));
  assert.deepEqual([...entries.keys()].sort(), ['css/style.css', 'pkg.html'], 'the top folder is stripped from both spellings');
  assert.equal(Buffer.from(entries.get('css/style.css')).toString('utf8'), 'body{}');
});

test('removeStaleGenerated drops the previous name pair, and nothing else', async () => {
  const dir = await tmpdir();
  const manifest = (html) => JSON.stringify({ v_noacg: { format: 'noacg-graphic', source: { html } } });
  await fs.writeFile(path.join(dir, 'new_name.ograf.json'), manifest('new_name.html'));
  await fs.writeFile(path.join(dir, 'new_name.html'), 'new');
  await fs.writeFile(path.join(dir, 'old_name.ograf.json'), manifest('old_name.html'));
  await fs.writeFile(path.join(dir, 'old_name.html'), 'old');
  // A third-party OGraf manifest is not ours to remove, and neither is its html.
  await fs.writeFile(path.join(dir, 'third_party.ograf.json'), JSON.stringify({ id: 'x', main: 'third_party.html' }));
  await fs.writeFile(path.join(dir, 'third_party.html'), 'theirs');
  await fs.writeFile(path.join(dir, 'broken.ograf.json'), 'not json at all');

  const removed = await removeStaleGenerated(dir, ['new_name.ograf.json', 'new_name.html', 'graphic.mjs']);
  assert.deepEqual(removed.map((r) => r.file).sort(), ['old_name.html', 'old_name.ograf.json']);
  assert.deepEqual((await fs.readdir(dir)).sort(), ['broken.ograf.json', 'new_name.html', 'new_name.ograf.json', 'third_party.html', 'third_party.ograf.json']);
});

test('removeStaleGenerated never follows a manifest to a path outside the folder', async () => {
  const dir = await tmpdir();
  const victim = path.join(dir, 'keep.html');
  await fs.writeFile(victim, 'not yours');
  await fs.mkdir(path.join(dir, 'pkg'), { recursive: true });
  await fs.writeFile(
    path.join(dir, 'pkg', 'stale.ograf.json'),
    JSON.stringify({ v_noacg: { format: 'noacg-graphic', source: { html: '../keep.html' } } }),
  );

  // On Windows `..\\` is the same way out; elsewhere it is an odd file name, left alone too.
  await fs.writeFile(
    path.join(dir, 'pkg', 'windows.ograf.json'),
    JSON.stringify({ v_noacg: { format: 'noacg-graphic', source: { html: '..\\keep.html' } } }),
  );

  const removed = await removeStaleGenerated(path.join(dir, 'pkg'), []);
  assert.deepEqual(removed.map((r) => r.file).sort(), ['stale.ograf.json', 'windows.ograf.json'], 'only the manifests go');
  assert.equal(await fs.readFile(victim, 'utf8'), 'not yours', 'a path with a separator is never followed');
});

test('readPackageInput takes a directory or a .zip, and says so when it takes neither', async () => {
  const dir = await tmpdir();
  const pkg = path.join(dir, 'graphic');
  await fs.mkdir(pkg, { recursive: true });
  await fs.writeFile(path.join(pkg, 'graphic.html'), '<h1/>');
  const fromDir = await readPackageInput(pkg);
  assert.equal(fromDir.isDirectory, true);
  assert.equal(fromDir.fileName, 'graphic.zip');
  assert.deepEqual([...(await packageEntries(fromDir.bytes)).keys()], ['graphic.html']);

  const zipFile = path.join(dir, 'exported.zip');
  await fs.writeFile(zipFile, Buffer.from(fromDir.bytes));
  const fromZip = await readPackageInput(zipFile);
  assert.equal(fromZip.isDirectory, false);
  assert.equal(fromZip.fileName, 'exported.zip');

  await fs.writeFile(path.join(dir, 'notes.txt'), 'hello');
  await assert.rejects(readPackageInput(path.join(dir, 'notes.txt')), /expected a package directory or a \.zip file/);
  await assert.rejects(readPackageInput(path.join(dir, 'nope')), /no such file or directory/);
});

// ---------------------------------------------------------------- config + the credential store

test('noacgUrl defaults to the hosted studio and strips trailing slashes', () => {
  const before = process.env.NOACG_URL;
  try {
    delete process.env.NOACG_URL;
    assert.equal(noacgUrl(), 'https://noacg.studio');
    process.env.NOACG_URL = 'http://localhost:5184///';
    assert.equal(noacgUrl(), 'http://localhost:5184');
    process.env.NOACG_URL = '  https://studio.example.com/  ';
    assert.equal(noacgUrl(), 'https://studio.example.com');
    process.env.NOACG_URL = '   ';
    assert.equal(noacgUrl(), 'https://noacg.studio', 'a blank value is not a deployment');
  } finally {
    if (before === undefined) delete process.env.NOACG_URL;
    else process.env.NOACG_URL = before;
  }
});

test('cliVersion is the package version the release tags', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(here, '..', 'package.json'), 'utf8'));
  assert.equal(cliVersion(), pkg.version);
  assert.match(cliVersion(), /^\d+\.\d+\.\d+/);
});

test("bridgeVersion is the Bridge's own line, and the exe's baked version wins", async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(here, '..', 'package.json'), 'utf8'));
  const before = process.env.NOACG_BRIDGE_VERSION;
  try {
    delete process.env.NOACG_BRIDGE_VERSION;
    assert.equal(bridgeVersion(), pkg.bridgeVersion);
    process.env.NOACG_BRIDGE_VERSION = '7.8.9';
    assert.equal(bridgeVersion(), '7.8.9');
    assert.equal(cliVersion(), pkg.version, "the Bridge's version never becomes the CLI's");
  } finally {
    if (before === undefined) delete process.env.NOACG_BRIDGE_VERSION;
    else process.env.NOACG_BRIDGE_VERSION = before;
  }
});

test('an agent key is recognised by prefix and length, and only ever shown as a prefix', () => {
  const key = `${AGENT_KEY_PREFIX}${'a'.repeat(32)}`;
  assert.equal(isAgentKey(key), true);
  assert.equal(isAgentKey(`${AGENT_KEY_PREFIX}short`), false);
  assert.equal(isAgentKey(`sk_live_${'a'.repeat(32)}`), false);
  const shown = displayPrefix(key);
  assert.equal(shown, `${AGENT_KEY_PREFIX}aaaaaa…`);
  assert.ok(shown.length < key.length, 'the display prefix is a prefix, never the key');
  assert.equal(shown.includes(key), false);
});

/** Run `fn` with these environment variables (undefined = unset), then put every one back. */
async function withEnv(vars, fn) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const apply = (values) => {
    for (const [k, v] of Object.entries(values)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  apply(vars);
  try {
    return await fn();
  } finally {
    apply(before);
  }
}

// The key file lives in the per-OS config directory unless NOACG_CREDENTIALS_DIR names another,
// and that override is also how these tests keep away from the developer's real key.
test('with no override the key store is exactly the per-user config directory it always was', async () => {
  const base = path.resolve('/fixed-config-home');
  await withEnv({ NOACG_CREDENTIALS_DIR: undefined, APPDATA: base, XDG_CONFIG_HOME: base }, async () => {
    const perOs = process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support', 'noacg') : path.join(base, 'noacg');
    assert.equal(configDir(), perOs);
    assert.equal(credentialsDir(), perOs);
    assert.equal(credentialsPath(), path.join(perOs, 'credentials.json'));
  });
  await withEnv({ NOACG_CREDENTIALS_DIR: '  ' }, async () => {
    assert.equal(credentialsDir(), configDir(), 'a blank override is no override');
  });
});

test('two key stores on one account: logging out in one leaves the other signed in', async () => {
  const [a, b] = [await tmpdir(), await tmpdir()];
  const origin = 'http://127.0.0.1:1'; // what run() points the CLI at; neither command calls it
  const keyA = `${AGENT_KEY_PREFIX}${'a'.repeat(32)}`;
  const keyB = `${AGENT_KEY_PREFIX}${'e'.repeat(32)}`;
  for (const [dir, key] of [[a, keyA], [b, keyB]]) {
    const r = await run(['login', '--key', key, '--json'], { NOACG_CREDENTIALS_DIR: dir });
    assert.equal(r.code, 0, r.stderr);
  }
  const out = await run(['logout', '--local', '--json'], { NOACG_CREDENTIALS_DIR: b });
  assert.equal(out.code, 0, out.stderr);
  assert.equal(JSON.parse(out.stdout).forgotten, true);

  const held = (dir) => withEnv({ NOACG_CREDENTIALS_DIR: dir, NOACG_AGENT_KEY: undefined }, () => resolveKey(origin));
  assert.equal(await held(b), null, 'the store that logged out holds nothing');
  assert.equal((await held(a))?.key, keyA, "the sibling's key is untouched");
});

test('the credential store: written per deployment, 0600 where modes exist, and forgotten on request', async () => {
  const home = await tmpdir();
  await withEnv({ NOACG_CREDENTIALS_DIR: home, NOACG_AGENT_KEY: undefined }, async () => {
    const key = `${AGENT_KEY_PREFIX}${'b'.repeat(32)}`;
    await storeKey('https://noacg.studio', { key, prefix: displayPrefix(key), name: 'laptop', createdAt: '2026-08-26T00:00:00.000Z' });
    await storeKey('http://localhost:5184', { key: `${AGENT_KEY_PREFIX}${'c'.repeat(32)}`, prefix: 'x…', name: 'dev', createdAt: '2026-08-26T00:00:00.000Z' });

    const hosted = await resolveKey('https://noacg.studio');
    assert.equal(hosted.key, key);
    assert.equal(hosted.source, 'file');
    assert.equal(hosted.stored.name, 'laptop');
    assert.equal((await resolveKey('http://localhost:5184')).stored.name, 'dev', 'one machine holds a key per deployment');
    assert.equal(await resolveKey('https://someone-elses.example'), null);

    const file = JSON.parse(await fs.readFile(credentialsPath(), 'utf8'));
    assert.equal(file.version, 1, 'a persisted format carries a version');
    if (process.platform !== 'win32') {
      assert.equal((await fs.stat(credentialsPath())).mode & 0o777, 0o600);
      assert.equal((await fs.stat(path.dirname(credentialsPath()))).mode & 0o777, 0o700);
    }
    assert.deepEqual((await fs.readdir(path.dirname(credentialsPath()))).filter((n) => n.includes('.tmp')), [], 'no temp file is left behind');

    assert.equal(await forgetKey('https://noacg.studio'), true);
    assert.equal(await forgetKey('https://noacg.studio'), false, 'forgetting twice is not an error');
    assert.equal(await resolveKey('https://noacg.studio'), null);
    assert.ok(await resolveKey('http://localhost:5184'), 'the other deployment keeps its key');

    // The rule every CI setup depends on: the environment beats the file.
    process.env.NOACG_AGENT_KEY = `${AGENT_KEY_PREFIX}${'d'.repeat(32)}`;
    const fromEnv = await resolveKey('http://localhost:5184');
    assert.equal(fromEnv.source, 'env');
    assert.equal(fromEnv.key, process.env.NOACG_AGENT_KEY);
  });
});

// ---------------------------------------------------------------- the process contract

test('--version prints the version, on stdout, as JSON when asked', async () => {
  const plain = await run(['--version']);
  assert.equal(plain.code, 0);
  assert.equal(plain.stdout.trim(), cliVersion());

  const json = await run(['version', '--json']);
  assert.equal(json.code, 0);
  assert.deepEqual(JSON.parse(json.stdout), { ok: true, version: cliVersion() });
});

test('asking for help exits 0, and a named verb gets its own usage (#769)', async () => {
  // `noacg --help` used to exit 2, which an agent reads as a usage error, and `noacg scaffold
  // --help` printed the whole tool's usage instead of scaffold's.
  const all = await run(['--help']);
  assert.equal(all.code, 0);
  assert.match(all.stdout, /Usage: noacg <command>/);
  for (const args of [['scaffold', '--help'], ['help', 'scaffold'], ['--help', 'scaffold']]) {
    const one = await run(args);
    assert.equal(one.code, 0, args.join(' '));
    assert.match(one.stdout, /^Usage: noacg scaffold/, args.join(' '));
    assert.match(one.stdout, /scaffold --fields "Label:kind/, args.join(' '));
    assert.match(one.stdout, /Kinds: text lines number color select toggle image hidden\./, args.join(' '));
    assert.doesNotMatch(one.stdout, /\n {2}validate /, `${args.join(' ')}: only scaffold's lines`);
  }
  // `--help` before a path takes the path as its value; the verb typed first still decides.
  const before = await run(['inspect', '--help', './graphic']);
  assert.equal(before.code, 0);
  assert.match(before.stdout, /^Usage: noacg inspect/);
  // A continuation line belongs to its verb.
  const shot = await run(['screenshot', '--help']);
  assert.match(shot.stdout, /--background transparent\|checker/);
  assert.doesNotMatch(shot.stdout, /\n {2}coverage /);
});

test('no command is exit 2 with usage; `help` is exit 0; an unknown command is exit 2', async () => {
  const none = await run([]);
  assert.equal(none.code, 2, 'a bare `noacg` is a usage error, so a script notices');
  assert.match(none.stdout, /Usage: noacg <command>/);

  const help = await run(['help']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /Usage: noacg <command>/);

  const unknown = await run(['sacffold']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stdout, /Unknown command "sacffold"/);
});

test('a usage error is exit 2 and, in --json mode, one parsable object on stdout', async () => {
  // The contract an agent parses (docs/AGENT_CLI.md): in JSON mode stdout carries exactly one
  // JSON object and nothing else, however the command ended.
  const r = await run(['scaffold', '--out', path.join(await tmpdir(), 'fresh'), '--json']);
  assert.equal(r.code, 2);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /--type|--fields/);
  assert.equal(r.stdout.trim().endsWith('}'), true, 'nothing follows the JSON object on stdout');
});

test('save with no key refuses before it starts a browser', async () => {
  // The cheapest refusal in the tool, and the one a logged-out agent meets first: it must not cost
  // a Chromium launch or a network round trip, and it must name the fix.
  const dir = await tmpdir();
  await fs.mkdir(path.join(dir, 'graphic'), { recursive: true });
  await fs.writeFile(path.join(dir, 'graphic', 'graphic.html'), '<h1/>');

  const started = Date.now();
  const r = await run(['save', path.join(dir, 'graphic'), '--json'], { NOACG_URL: 'http://127.0.0.1:1' });
  assert.equal(r.code, 1, 'a refusal is exit 1, not a usage error');
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reason, 'not-logged-in');
  assert.match(parsed.error, /noacg login/);
  assert.ok(Date.now() - started < 15000, 'the no-key refusal must not wait on a browser');
});

test('save needs a package argument', async () => {
  const r = await run(['save', '--json']);
  assert.equal(r.code, 2);
  assert.match(JSON.parse(r.stdout).error, /needs a package directory/);
});

test('a word left outside a command\'s flags is refused, on scaffold and on save', async () => {
  // `--name Football scoreboard` without quotes: the shell hands the CLI a stray "scoreboard",
  // and before this refusal the graphic was silently named "Football" - in its <title>, its SPX
  // description and its file names - with nothing said. Found on the 2026-09-09 time-to-air walk.
  // Both verbs must refuse before the browser starts, so a closed port is the deployment here;
  // `save` matters most, because that name is what lands in the user's library.
  const closed = { NOACG_URL: 'http://127.0.0.1:1' };

  const scaffolded = await run(
    ['scaffold', 'scoreboard', '--type', 'scoreboard', '--name', 'Football', '--out', path.join(await tmpdir(), 'fresh'), '--json'],
    closed,
  );
  assert.equal(scaffolded.code, 2);
  const parsed = JSON.parse(scaffolded.stdout);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /"scoreboard"/);
  assert.match(parsed.error, /needs quotes/);

  const dir = await tmpdir();
  await fs.mkdir(path.join(dir, 'graphic'), { recursive: true });
  await fs.writeFile(path.join(dir, 'graphic', 'graphic.html'), '<h1/>');
  const saved = await run(['save', path.join(dir, 'graphic'), 'scoreboard', '--name', 'Football', '--json'], closed);
  assert.equal(saved.code, 2, 'a stray word is a usage error, not a refusal');
  assert.match(JSON.parse(saved.stdout).error, /"scoreboard"/);

  // #769: a verb that takes a package is told to quote the path, never to drop the word - an
  // unquoted `C:\\My Shots\\frame.png` is exactly what the guard exists to catch. A verb whose one
  // argument is a single word (a docs topic, a delivery id) is told it takes one.
  for (const verb of ['inspect', 'screenshot', 'validate', 'coverage', 'preview']) {
    const r = await run([verb, path.join(dir, 'graphic'), 'Shots', '--json'], closed);
    assert.equal(r.code, 2, verb);
    const error = JSON.parse(r.stdout).error;
    assert.match(error, new RegExp(`needs quotes: noacg ${verb} "`), `${verb}: ${error}`);
    assert.doesNotMatch(error, /drop the word|Everything this verb takes is a flag/, `${verb}: ${error}`);
  }
  for (const [verb, word] of [['docs', 'contract'], ['status', '123e4567-e89b-42d3-a456-426614174000']]) {
    const error = JSON.parse((await run([verb, word, 'extra', '--json'], closed)).stdout).error;
    assert.match(error, /Give it one argument and drop the rest\./, `${verb}: ${error}`);
  }

  // The package argument itself is not a stray word: inspect gets past the grammar and fails on
  // the closed port instead, which is a different message.
  const clean = await run(['inspect', path.join(dir, 'graphic'), '--json'], closed);
  assert.doesNotMatch(JSON.parse(clean.stdout).error, /outside its flags/);
});

test('`pack --name My Pack` names the unquoted word instead of bundling it as a package', async () => {
  // `pack` takes any number of packages, so a stray word cannot be refused the way `save` and
  // `login` refuse one - "Pack" IS a package argument to the parser. Before this, the pack was
  // called "My", the browser started, and the run failed on a path the user thought was half a
  // title. Now every input is checked before the browser starts, and the refusal shows the quoting.
  const dir = await tmpdir();
  await fs.mkdir(path.join(dir, 'graphic'), { recursive: true });
  await fs.writeFile(path.join(dir, 'graphic', 'graphic.html'), '<h1/>');
  const r = await run(
    ['pack', path.join(dir, 'graphic'), '--name', 'My', 'Pack', '--out', path.join(dir, 'show.noacgpack.json'), '--json'],
    { NOACG_URL: 'http://127.0.0.1:1' },
  );
  assert.equal(r.code, 2, 'a missing package is a usage error, not a bridge failure');
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /"Pack"/);
  assert.match(parsed.error, /--name "My Pack"/, 'the refusal shows the quoting that fixes it');
});

test('pack needs somewhere to go: --save, --out, or both', async () => {
  const dir = await tmpdir();
  await fs.mkdir(path.join(dir, 'graphic'), { recursive: true });
  const neither = await run(['pack', path.join(dir, 'graphic'), '--name', 'Show', '--json']);
  assert.equal(neither.code, 2);
  assert.match(JSON.parse(neither.stdout).error, /--save .*--out/);

  // A sent package has no file name to borrow a name from, so it has to be told one.
  const unnamed = await run(['pack', path.join(dir, 'graphic'), '--save', '--json']);
  assert.equal(unnamed.code, 2);
  assert.match(JSON.parse(unnamed.stdout).error, /--name/);
});

test('pack --save with no key refuses before it starts a browser, and keeps the package it swallowed', async () => {
  // `pack --save ./a` - the parser hands "./a" to --save as its value. It must come back as a
  // package, or the run would be refused as "no packages" with the package right there.
  const dir = await tmpdir();
  await fs.mkdir(path.join(dir, 'graphic'), { recursive: true });
  await fs.writeFile(path.join(dir, 'graphic', 'graphic.html'), '<h1/>');
  const started = Date.now();
  const r = await run(['pack', '--save', path.join(dir, 'graphic'), '--name', 'Show', '--json']);
  assert.equal(r.code, 1, 'a refusal is exit 1, not a usage error');
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.reason, 'not-logged-in');
  assert.match(parsed.error, /noacg login/);
  assert.ok(Date.now() - started < 15000, 'the no-key refusal must not wait on a browser');
});

test('pack --share refuses before any browser without --save, the licence, a shown name or a description', async () => {
  // Sharing to Community packs is the user's grant, so every word of it is theirs and is checked
  // before anything starts (docs/AGENT_SAVE.md §8). Nothing here can reach a server: NOACG_URL is
  // a closed port and there is no key.
  const dir = await tmpdir();
  await fs.mkdir(path.join(dir, 'graphic'), { recursive: true });
  await fs.writeFile(path.join(dir, 'graphic', 'graphic.html'), '<h1/>');
  const graphic = path.join(dir, 'graphic');
  const full = ['--name', 'Quiz', '--description', 'A pub quiz', '--license', 'cc-by-4.0', '--shown-as', 'Quizmaster K', '--json'];
  const cases = [
    [['pack', graphic, '--share', '--out', path.join(dir, 'q.noacgpack.json'), ...full], /needs --save/],
    [['pack', graphic, '--save', '--share', '--name', 'Quiz', '--description', 'A pub quiz', '--shown-as', 'K', '--json'], /--license cc-by-4\.0/],
    [['pack', graphic, '--save', '--share', '--name', 'Quiz', '--description', 'A pub quiz', '--license', 'mit', '--shown-as', 'K', '--json'], /--license cc-by-4\.0/],
    [['pack', graphic, '--save', '--share', '--name', 'Quiz', '--description', 'A pub quiz', '--license', 'cc-by-4.0', '--json'], /--shown-as/],
    [['pack', graphic, '--save', '--share', '--name', 'Quiz', '--license', 'cc-by-4.0', '--shown-as', 'K', '--json'], /--description/],
    [['pack', graphic, '--save', '--share', '--name', 'Q'.repeat(81), '--description', 'A pub quiz', '--license', 'cc-by-4.0', '--shown-as', 'K', '--json'], /--name is at most 80/],
  ];
  for (const [args, said] of cases) {
    const r = await run(args);
    assert.equal(r.code, 2, `${args.join(' ')} should be a usage error`);
    assert.match(JSON.parse(r.stdout).error, said);
  }
  // `--share ./a` hands the package to the flag; it comes back as a package, and with every word
  // given the run reaches the next refusal: no key.
  const r = await run(['pack', '--share', graphic, '--save', ...full]);
  assert.equal(r.code, 1);
  assert.equal(JSON.parse(r.stdout).reason, 'not-logged-in');
});

/** A NoaCG with both agent doors, answering each POST with the status the test sets, and recording
 *  every POST so a test can say what was sent. */
function stubDoors(status = { packages: 201, 'community-packs': 201 }) {
  const posts = [];
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        const door = req.url.replace('/api/me/', '');
        // Only what was SENT: the readback after a delivery (GET deliveries) is not a post, and a
        // stub too old to know it answers 404, which leaves the receipt unconfirmed.
        if (req.method === 'POST') posts.push(door);
        const code = req.method === 'POST' ? status[door] ?? 404 : 404;
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(JSON.stringify(code === 201
          ? (door === 'packages' ? { id: 'p1', url: 'https://example.test/home' } : { id: 'c1', state: 'in_review' })
          : { error: { code: 'limit_exceeded', message: 'Refused by the stub.' } }));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, posts, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

/** `makePack` with a bridge that reads one graphic and returns `findings` from the community check. */
async function sharePack(origin, findings) {
  const { makePack } = await import('../dist/commands/pack.js');
  const dir = await tmpdir();
  await fs.mkdir(path.join(dir, 'strap'), { recursive: true });
  await fs.writeFile(path.join(dir, 'strap', 'strap.html'), '<h1/>');
  const bridge = {
    readPackage: async () => ({ imported: { template: { name: 'Strap' } } }),
    normalize: async (template) => ({ template }),
    validate: async () => ({ ok: true, merged: { errors: [] } }),
    packEntry: async (template) => ({ name: template.name }),
    communityCheck: async () => findings,
  };
  return withEnv({ NOACG_URL: origin, NOACG_AGENT_KEY: `${AGENT_KEY_PREFIX}${'s'.repeat(32)}` }, () => makePack([path.join(dir, 'strap')], {
    name: 'Quiz',
    save: true,
    share: { license: 'cc-by-4.0', shownAs: 'Quizmaster K', description: 'A pub quiz' },
    description: 'A pub quiz',
  }, bridge, () => {}));
}

test('pack --save --share sends nothing to Home when the share is refused, so a retry adds no copy', async (t) => {
  // #876: the Home copy used to go first, so each refused share left one more package on Home.
  const { describePack } = await import('../dist/commands/pack.js');

  const checked = await stubDoors();
  t.after(() => checked.server.close());
  const byChecks = await sharePack(checked.origin, [{ graphic: 'Strap', message: 'It still says "Lorem ipsum".' }]);
  assert.equal(byChecks.ok, false);
  assert.equal(byChecks.share.reason, 'checks');
  assert.deepEqual(checked.posts, [], 'a check refusal sends nothing anywhere');
  assert.equal(byChecks.reason, 'refused', 'a --json reader sees the refusal at the top level too');
  assert.equal(byChecks.error, byChecks.share.error);
  assert.match(describePack(byChecks), /Strap: It still says/);
  assert.match(describePack(byChecks), /Not sent: Community packs refuses/);

  const door = await stubDoors({ packages: 201, 'community-packs': 409 });
  t.after(() => door.server.close());
  const byDoor = await sharePack(door.origin, []);
  assert.equal(byDoor.ok, false);
  assert.equal(byDoor.share.reason, 'refused');
  assert.deepEqual(door.posts, ['community-packs'], 'a refusal at the share door leaves no Home copy');
  assert.equal(byDoor.url, undefined);
  assert.match(describePack(byDoor), /Refused by the stub\./);

  const both = await stubDoors();
  t.after(() => both.server.close());
  const sent = await sharePack(both.origin, []);
  assert.equal(sent.ok, true);
  assert.deepEqual(both.posts, ['community-packs', 'packages']);
  assert.equal(sent.share.id, 'c1');
  assert.equal(sent.id, 'p1');

  // Shared, then the Home door refuses: say so, and how to send the Home copy without a second share.
  const full = await stubDoors({ packages: 409, 'community-packs': 201 });
  t.after(() => full.server.close());
  const homeRefused = await sharePack(full.origin, []);
  assert.equal(homeRefused.ok, false);
  assert.equal(homeRefused.share.id, 'c1');
  const said = describePack(homeRefused);
  assert.match(said, /for review under CC BY 4\.0/);
  assert.match(said, /Not sent to your Home: Refused by the stub\./);
  assert.match(said, /without sharing/);
});

test('pack --rundown refuses a file that is not a list of cues naming a graphic', async () => {
  const dir = await tmpdir();
  await fs.mkdir(path.join(dir, 'graphic'), { recursive: true });
  const bad = path.join(dir, 'cues.json');
  await fs.writeFile(bad, JSON.stringify([{ label: 'Round 1' }]));
  const r = await run(['pack', path.join(dir, 'graphic'), '--name', 'Show', '--out', path.join(dir, 'x.noacgpack.json'), '--rundown', bad, '--json']);
  assert.equal(r.code, 2);
  assert.match(JSON.parse(r.stdout).error, /cue 1: needs "graphic"/);
});

test('`login --name My Laptop` is refused instead of naming the key "My"', async () => {
  // The same unquoted-value fault as above, with a worse victim. `--name My Laptop` gave the flag
  // "My" and left "Laptop" in the positionals, so the consent page asked the user to authorise
  // "My" and the key sat in Settings -> Account -> Agent access under that name. The name is the
  // only thing telling one machine's key from another's when the user comes to revoke one, so
  // half a name is close to no name. Reproduced 2026-09-09 on 0.3.0: the consent URL carried
  // `name=My` and the word "Laptop" was never mentioned again.
  //
  // The refusal must land BEFORE the loopback listener opens, or a refused login would still be
  // holding a port. NOACG_URL is unreachable here, which proves nothing was contacted either.
  const r = await run(['login', '--name', 'My', 'Laptop', '--no-browser', '--wait', '1', '--json']);
  assert.equal(r.code, 2, 'a stray word is a usage error, not a login failure');
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /"Laptop"/);
  assert.match(parsed.error, /--name "My Laptop"/, 'the refusal shows the quoting that fixes it');
});

test('every caspar sub-command except send refuses a stray word', async () => {
  // `caspar play --url … 1 20` reads as "channel 1, layer 20" and is not: before this, the words
  // were dropped and the PLAY went out on the default channel and layer, putting a production on
  // a layer the operator did not name. a997eabe extended the guard to every verb that takes a
  // package; caspar was left out because it dispatches on a sub-command instead, and it is the
  // one family here that reaches live playout hardware.
  for (const argv of [
    ['caspar', 'play', '--url', 'http://127.0.0.1:1/output', '1', '20'],
    ['caspar', 'stop', 'nonsense'],
    ['caspar', 'status', '--server', '127.0.0.1', 'junk'],
    ['caspar', 'agent', '--token', 'a', 'token'],
  ]) {
    const r = await run([...argv, '--json']);
    assert.equal(r.code, 2, `${argv.join(' ')} should be a usage error`);
    const parsed = JSON.parse(r.stdout);
    assert.equal(parsed.ok, false);
    assert.match(parsed.error, new RegExp(`^caspar ${argv[1]} takes no argument`), 'the refusal names the sub-command');
    // No quoting advice here: not one caspar flag takes a value that can hold a space, so
    // "needs quotes" would send the operator hunting for a value that was never there.
    assert.doesNotMatch(parsed.error, /needs quotes/);
    assert.match(parsed.error, /drop the word or hand it to the flag/);
  }

  // `send` is the deliberate exception: its words ARE the AMCP command, so they must survive the
  // grammar and reach the (closed) port, which is a different failure entirely.
  const sent = await run(['caspar', 'send', 'INFO', '1', '--timeout', '200', '--json']);
  const parsed = JSON.parse(sent.stdout);
  assert.equal(parsed.command, 'INFO 1', 'send keeps every word it was given');
  assert.doesNotMatch(parsed.error ?? '', /outside its flags/);
});

// ---------------------------------------------------------------- the login handoff exits
//
// `noacg login` is the one step of the agent road with a human in it, and on 2026-09-10 it minted
// the key, stored it, printed its success line and then sat for 923 s without exiting, until it
// was killed. Nothing here covered either exit, so both are pinned below.
//
// What holds the process is a socket, and it is not the obvious one: `server.close()` closes
// connections that are IDLE in the HTTP sense, but a browser also opens a speculative connection
// it never sends a request on, and that one has no finished message, so it survives the close and
// keeps the event loop alive. These tests hold exactly that socket open across the handoff, which
// is what makes them fail without `closeAllConnections()` in `login.ts`. The timeout path is
// pinned separately because the 923 s run says nothing about it: a successful handoff cancels the
// giving-up timer by design, so that path was never taken.

/** A stand-in NoaCG deployment. The only endpoint `login` calls is the redeem. */
function stubDeployment(key) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        if (req.method === 'POST' && req.url === '/api/me/agent-keys') {
          res.writeHead(201, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ key, id: 'k_test', name: 'unit test', prefix: displayPrefix(key), createdAt: '2026-09-16T00:00:00.000Z' }));
          return;
        }
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not this deployment');
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

/**
 * Start `login` against a stub deployment, read the consent URL it prints, and behave like the
 * browser: load the callback page and leave a second, request-less socket connected.
 *
 * Returns the child, the loopback port and state, a `complete()` that posts the code back the way
 * the served page does, and `waitForExit`. The caller must call `release()`.
 */
async function drivenLogin({ waitSec }) {
  const key = `${AGENT_KEY_PREFIX}${'d'.repeat(32)}`;
  const { server: stub, origin } = await stubDeployment(key);
  const home = await tmpdir();
  const env = { ...process.env, NOACG_URL: origin, NOACG_CREDENTIALS_DIR: home };
  delete env.NOACG_AGENT_KEY;

  const child = spawn(process.execPath, [cli, 'login', '--no-browser', '--wait', String(waitSec)], { env });
  let stdout = '';
  let stderr = '';
  let exit = null;
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (d) => (stdout += d));
  child.stderr.on('data', (d) => (stderr += d));
  const exited = new Promise((resolve) => child.on('exit', (code) => { exit = { code, at: Date.now() }; resolve(exit); }));

  const browser = new http.Agent({ keepAlive: true });
  let speculative = null;
  /** Everything this helper owns, freed once. The caller's `finally` cannot cover the setup
   *  below, so anything that throws before the session object exists frees it here instead -
   *  otherwise the spawned CLI keeps its stdio attached and holds the whole test run open. */
  const release = () => {
    browser.destroy();
    speculative?.destroy();
    stub.close();
    if (exit === null) child.kill();
  };

  try {
    // The consent URL carries the loopback port and the state, and goes to stderr through out.log().
    let consent = null;
    for (let i = 0; i < 300 && !consent; i++) {
      const m = /http:\/\/\S+\/app\?\S+/.exec(stderr);
      if (m) consent = new URL(m[0]);
      else await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(consent, `login printed no consent URL in 15 s. stderr:\n${stderr}`);
    const port = Number(consent.searchParams.get('port'));
    const state = consent.searchParams.get('agent');

    const request = (options, body) =>
      new Promise((resolve, reject) => {
        const r = http.request({ host: '127.0.0.1', port, agent: browser, ...options }, (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (c) => (text += c));
          res.on('end', () => resolve({ status: res.statusCode, text }));
        });
        r.on('error', reject);
        if (body !== undefined) r.write(body);
        r.end();
      });

    const page = await request({ method: 'GET', path: '/callback' });
    assert.equal(page.status, 200, 'the listener serves the callback page');
    speculative = net.connect(port, '127.0.0.1');
    await new Promise((resolve, reject) => {
      speculative.once('connect', resolve);
      speculative.once('error', reject);
    });

    return {
      key,
      origin,
      home,
      state,
      page: page.text,
      out: () => ({ stdout, stderr }),
      complete: (params) => request({ method: 'POST', path: '/complete', headers: { 'content-type': 'text/plain' } }, params),
      waitForExit: async (withinMs) => {
        // The timer is cleared rather than left to fire: a pending one holds the whole test file
        // open for the rest of its budget after the assertion has already passed.
        let timer;
        const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve('timed out'), withinMs); });
        const which = await Promise.race([exited, deadline]).finally(() => clearTimeout(timer));
        assert.notEqual(which, 'timed out', `login did not exit within ${withinMs} ms of the handoff - it is hanging with a browser socket still open. stdout:\n${stdout}\nstderr:\n${stderr}`);
        return exit;
      },
      release,
    };
  } catch (e) {
    release();
    throw e;
  }
}

test('a successful login exits 0 promptly, with the browser tab still open', async () => {
  const session = await drivenLogin({ waitSec: 60 });
  try {
    const done = await session.complete(`code=test-code&state=${session.state}`);
    assert.equal(done.status, 200, 'the listener accepts the code the page hands back');

    // Five seconds is not the target - the fixed path exits in about 0.3 s, and the point is that
    // this never again becomes "as long as the person leaves the tab open". It is the slack a
    // loaded CI runner gets for one redeem and one credentials write.
    const exit = await session.waitForExit(5000);
    assert.equal(exit.code, 0, `a login that minted and stored a key exits 0. stdout:\n${session.out().stdout}`);

    // The line the person reads is on STDOUT (out.say), while every progress line is on stderr
    // (out.log). Reading the wrong stream is what made this defect look like a different one.
    const { stdout, stderr } = session.out();
    assert.match(stdout, /^Logged in to /m, 'the success line reaches stdout, where a person sees it');
    assert.match(stdout, /revoke it any time/, 'the success line says how to take the key back');
    assert.doesNotMatch(stderr, /Logged in to /, 'the success line is not on stderr');

    const stored = JSON.parse(await fs.readFile(path.join(session.home, 'credentials.json'), 'utf8'));
    assert.equal(stored.deployments[session.origin].key, session.key, 'the key it printed about is the key it stored');

    // The tab says what the key may do before the CLI knows which scopes were granted, so its
    // words hold for a graphics-only key and for one that may also make productions.
    assert.match(session.page, /can save graphics to your library and, if you allowed it, make productions of them/);
    assert.doesNotMatch(session.page, /can only save graphics/, 'since 0.12.0 a key may also make productions');
  } finally {
    session.release();
  }
});

test('a login whose code never arrives exits non-zero within its wait, and says it gave up', async () => {
  // Six seconds rather than two: the giving-up clock starts when the listener opens, BEFORE the
  // helper has read the consent URL and connected to it, so a short wait races its own setup on a
  // loaded runner and fails with ECONNREFUSED instead of the assertion below.
  const session = await drivenLogin({ waitSec: 6 });
  try {
    // Nothing is posted back: this is the person who never presses Allow, or closes the tab.
    const exit = await session.waitForExit(20_000);
    assert.equal(exit.code, 1, 'giving up is exit 1, the documented "refused" code');
    const { stdout } = session.out();
    assert.match(stdout, /No reply from the browser within 6 s/, 'it says what it waited for');
    assert.match(stdout, /run `noacg login` again/, 'it says what to do next');
  } finally {
    session.release();
  }
});

test('"Don\'t allow" in the browser ends the login at once, and says nothing was granted', async () => {
  // Phase 1 of the agent-delivery plan found the consent page's refusal never reached the CLI,
  // which then waited out its whole timeout. The page now sends the refusal to the same callback.
  const session = await drivenLogin({ waitSec: 60 });
  try {
    const refused = await session.complete(`error=access_denied&state=${session.state}`);
    assert.equal(refused.status, 200);
    assert.equal(refused.text, 'denied', 'the callback page is told, so it can say so');
    const exit = await session.waitForExit(5000);
    assert.equal(exit.code, 1, 'a refusal is exit 1, the documented "refused" code');
    const { stdout } = session.out();
    assert.match(stdout, /not allowed in the browser - nothing was granted/);
    await assert.rejects(fs.readFile(path.join(session.home, 'credentials.json'), 'utf8'), 'no key was stored');
  } finally {
    session.release();
  }
});

test('the consent URL tells the page this login takes a refusal, and the link names where it works', async () => {
  const session = await drivenLogin({ waitSec: 6 });
  try {
    const { stderr } = session.out();
    assert.match(/http:\/\/\S+\/app\?\S+/.exec(stderr)?.[0] ?? '', /[?&]deny=1(&|$)/);
    // The consent page redirects to 127.0.0.1 here, so any local browser signed in to the account works.
    assert.match(stderr, /any browser on this computer that is signed in to the NoaCG account you want to connect/);
    await session.waitForExit(20_000);
  } finally {
    session.release();
  }
});

// Through 0.12.0 Windows opened the consent URL with `cmd /c start "" <url>`. cmd splits a command
// line at `&`, so the browser got `/app?agent=<state>` alone, the page called it an invalid agent
// request, and cmd's failure on the rest made the CLI say it could not open a browser. The URL
// must reach the opener as one argument, with nothing in between that parses it.
test('on Windows the consent URL goes whole to the URL handler, never through cmd', async () => {
  const url = 'https://noacg.studio/app?agent=s&port=51234&name=noacg+CLI+on+PC&challenge=c&deny=1&scopes=productions%3Acreate';
  const calls = [];
  const run = (ok) => (file, args, options, done) => {
    calls.push({ file, args, options });
    done(ok ? null : new Error('failed'));
  };

  assert.equal(await openUrl(url, 'win32', run(true)), true);
  assert.deepEqual(calls[0], {
    file: 'rundll32',
    args: ['url.dll,FileProtocolHandler', url],
    options: { windowsHide: true, windowsVerbatimArguments: true },
  });
  assert.equal(await openUrl(url, 'win32', run(false)), false, 'an opener that fails is reported as not opened');

  assert.deepEqual(openUrlCommand(url, 'darwin').args, [url]);
  assert.equal(openUrlCommand(url, 'darwin').file, 'open');
  assert.equal(openUrlCommand(url, 'linux').file, 'xdg-open');
  assert.equal(
    await openUrl(url, 'win32', () => {
      throw new Error('spawn failed');
    }),
    false,
    'an opener that cannot start is reported as not opened',
  );
});

// ---------------------------------------------------------------- delivery receipts
//
// docs/AGENT_SAVE.md §9: a write names its operation BEFORE it is sent, so a lost answer can be
// asked about; a readback is what turns "accepted" into "verified"; and the CLI never sends twice.

/** A deployment whose save door answers `writeStatus` and whose readback answers `readStatus`. */
function receiptDeployment({ writeStatus = 201, readStatus = 200, readState = 'saved', code = 'x' } = {}) {
  const seen = { writes: [], reads: [] };
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        const op = req.headers['x-noacg-operation'];
        const receipt = (verified) => ({
          version: 1, operationId: op ?? seen.writes[0], deployment: 'https://noacg.test',
          account: { id: 'u1', email: 'maker@example.test' }, destination: 'library', state: 'saved',
          resources: [{ kind: 'graphic', id: 'g1', state: 'saved', link: 'https://noacg.test/app#/graphic/g1' }],
          link: 'https://noacg.test/app#/graphic/g1', nextAction: null, verified, checkedAt: '2026-10-15T00:00:00.000Z',
        });
        if (req.method === 'POST') {
          seen.writes.push(op);
          res.writeHead(writeStatus, { 'content-type': 'application/json' });
          res.end(JSON.stringify(writeStatus === 201 ? { id: 'g1', url: 'https://noacg.test/app#/graphic/g1', receipt: receipt(false) } : { error: { code, message: 'Refused by the stub.' } }));
          return;
        }
        seen.reads.push(new URL(req.url, 'http://x').searchParams.get('id'));
        res.writeHead(readStatus, { 'content-type': 'application/json' });
        const read = receipt(true);
        read.state = readState;
        read.resources = read.resources.map((r) => ({ ...r, state: readState }));
        res.end(JSON.stringify(readStatus === 200 ? { receipt: read } : { error: { code: 'not_found', message: 'Nothing.' } }));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, seen, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

test('a delivery is written once under a named operation, then confirmed by reading it back', async (t) => {
  const { deliverAndConfirm, describeReceipt } = await import('../dist/receipt.js');
  const { saveGraphic } = await import('../dist/auth.js');
  const d = await receiptDeployment();
  t.after(() => d.server.close());
  const done = await deliverAndConfirm(d.origin, 'k', 'graphic', (op) => saveGraphic(d.origin, 'k', {}, op));
  assert.equal(done.ok, true);
  assert.equal(d.seen.writes.length, 1);
  assert.match(d.seen.writes[0], /^[0-9a-f-]{36}$/, 'the operation id travels with the write');
  assert.deepEqual(d.seen.reads, [d.seen.writes[0]], 'and the readback asks about that same operation');
  assert.equal(done.receipt.verified, true);
  const said = describeReceipt(done.receipt).join('\n');
  assert.match(said, /library of maker@example\.test on https:\/\/noacg\.test \(confirmed by reading it back/);
  assert.doesNotMatch(said, /opened/, 'a readback never claims a browser opened it');
});

test('a lost answer is asked about, never resent: found means delivered, not found means unverified', async (t) => {
  const { deliverAndConfirm } = await import('../dist/receipt.js');
  const { saveGraphic } = await import('../dist/auth.js');

  const landed = await receiptDeployment({ writeStatus: 502, readStatus: 200 });
  t.after(() => landed.server.close());
  const found = await deliverAndConfirm(landed.origin, 'k', 'graphic', (op) => saveGraphic(landed.origin, 'k', {}, op));
  assert.equal(found.ok, true, 'the readback found it, so it arrived despite the 502');
  assert.equal(found.receipt.state, 'saved');
  assert.equal(landed.seen.writes.length, 1, 'never written twice');

  const lost = await receiptDeployment({ writeStatus: 502, readStatus: 404 });
  t.after(() => lost.server.close());
  const unknown = await deliverAndConfirm(lost.origin, 'k', 'graphic', (op) => saveGraphic(lost.origin, 'k', {}, op));
  assert.equal(unknown.ok, false);
  assert.equal(unknown.receipt.state, 'delivery_unverified');
  assert.equal(unknown.receipt.verified, false);
  assert.match(unknown.receipt.nextAction, new RegExp(`noacg status ${lost.seen.writes[0]}`));
  assert.equal(lost.seen.writes.length, 1, 'never written twice');

  const refused = await receiptDeployment({ writeStatus: 409 });
  t.after(() => refused.server.close());
  const no = await deliverAndConfirm(refused.origin, 'k', 'graphic', (op) => saveGraphic(refused.origin, 'k', {}, op));
  assert.equal(no.receipt.state, 'failed', 'a refusal the server sent is an answer: nothing was written');
  assert.deepEqual(refused.seen.reads, [], 'so there is nothing to ask about');

  // #3949: a deployment with no accounts says so with a 503, which is an answer too.
  const offline = await receiptDeployment({ writeStatus: 503, code: 'unavailable' });
  t.after(() => offline.server.close());
  const nowhere = await deliverAndConfirm(offline.origin, 'k', 'graphic', (op) => saveGraphic(offline.origin, 'k', {}, op));
  assert.deepEqual([nowhere.reason, nowhere.receipt.state], ['refused', 'failed']);
  assert.deepEqual(offline.seen.reads, []);
});

test('status reads back by id, and an unknown id says nothing is visible to this key', async (t) => {
  const d = await receiptDeployment({ readStatus: 404 });
  t.after(() => d.server.close());
  const env = { ...process.env, NOACG_URL: d.origin, NOACG_AGENT_KEY: `${AGENT_KEY_PREFIX}${'e'.repeat(32)}` };
  const missing = await new Promise((resolve) => {
    execFile(process.execPath, [cli, 'status', '0b7c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8'], { env }, (error, stdout) => resolve({ code: error?.code ?? 0, stdout }));
  });
  assert.equal(missing.code, 1);
  assert.match(missing.stdout, /Nothing delivered under 0b7c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8 by this key/);
  const bad = await new Promise((resolve) => {
    execFile(process.execPath, [cli, 'status', 'nope'], { env }, (error) => resolve(error?.code ?? 0));
  });
  assert.equal(bad, 2, 'a malformed id is a usage error');
});

test('status by a production id prints the latest delivery into it, marked as an add', async (t) => {
  const production = '7d1e2f30-4a5b-4c6d-8e7f-90a1b2c3d4e5';
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push(new URL(req.url, 'http://x').searchParams.get('id'));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ receipt: {
      version: 1, operationId: '1c8d4e5f-6071-4b82-9ca3-b4c5d6e7f809', deployment: 'https://noacg.test',
      account: { id: 'u1', email: 'maker@example.test' }, destination: 'production', state: 'saved',
      resources: [
        { kind: 'graphic', id: 'g9', state: 'saved', link: 'https://noacg.test/app#/graphic/g9' },
        { kind: 'production', id: production, state: 'saved', link: `https://noacg.test/app#/production/${production}`, added: true },
      ],
      link: `https://noacg.test/app#/production/${production}`, nextAction: null, verified: true, checkedAt: '2026-12-01T00:00:00.000Z',
    } }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const r = await run(['status', production], { NOACG_URL: `http://127.0.0.1:${server.address().port}`, NOACG_AGENT_KEY: `${AGENT_KEY_PREFIX}${'e'.repeat(32)}` });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(asked, [production]);
  assert.match(r.stdout, /Added to an existing production in maker@example\.test on https:\/\/noacg\.test \(confirmed by reading it back from the account\) -> https:\/\/noacg\.test\/app#\/production\/7d1e2f30/);
  assert.match(r.stdout, /Operation 1c8d4e5f-6071-4b82-9ca3-b4c5d6e7f809\./);
});

// ---------------------------------------------------------------- a set, as one delivery
//
// docs/AGENT_SAVE.md §10: `noacg save a b c` sends every graphic in one request under an operation
// named and journaled BEFORE the write. The deployment saves all or none and answers the same
// operation's first delivery when it is sent again, so here - unlike a single save - a lost answer
// IS resent, under the same operation, and a rerun after a restart finds the same operation.

const SET_IDS = ['g1', 'g2', 'g3'];

/** A deployment with the set door. `writes` is the status of each POST in turn (the last repeats). */
function setDeployment({ writes = [201], readStatus = 200, conflictMessage = 'Operation already delivered different graphics.' } = {}) {
  const seen = { writes: [], reads: [] };
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const op = req.headers['x-noacg-operation'];
        const resources = SET_IDS.map((id) => ({ kind: 'graphic', id, state: 'saved', link: `https://noacg.test/app#/graphic/${id}` }));
        const receipt = (verified) => ({
          version: 1, operationId: op ?? seen.writes[0]?.op, deployment: 'https://noacg.test', account: { id: 'u1', email: 'maker@example.test' },
          destination: 'library', state: 'saved', resources, link: resources[0].link, nextAction: null, verified, checkedAt: '2026-10-15T00:00:00.000Z',
        });
        const answer = (status, payload) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)); };
        if (req.method === 'POST') {
          const status = writes[Math.min(seen.writes.length, writes.length - 1)];
          seen.writes.push({ op, path: req.url, count: JSON.parse(body).graphics?.length });
          if (status === 201 || status === 200) {
            return answer(status, { operationId: op, replayed: status === 200, graphics: SET_IDS.map((id, i) => ({ id, name: `N${i}`, url: `https://noacg.test/app#/graphic/${id}` })), receipt: receipt(false) });
          }
          return answer(status, { error: { code: status === 409 ? 'conflict' : status === 404 ? 'not_found' : status === 503 ? 'unavailable' : 'internal', message: status === 409 ? conflictMessage : 'Down.' } });
        }
        seen.reads.push(new URL(req.url, 'http://x').searchParams.get('id'));
        return readStatus === 200 ? answer(200, { receipt: receipt(true) }) : answer(404, { error: { code: 'not_found', message: 'Nothing.' } });
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, seen, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

const OP_A = '0b7c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8';
const setDocs = () => ['N0', 'N1', 'N2'].map((name) => ({ id: crypto.randomUUID(), name, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), template: { html: name } }));

test('a set is written once under its operation, to the set door, then confirmed by reading it back', async (t) => {
  const { deliverSetAndConfirm } = await import('../dist/receipt.js');
  const { saveGraphicSet } = await import('../dist/auth.js');
  const d = await setDeployment();
  t.after(() => d.server.close());
  const done = await deliverSetAndConfirm(d.origin, 'k', OP_A, ['N0', 'N1', 'N2'], () => saveGraphicSet(d.origin, 'k', setDocs(), OP_A), [0, 0]);
  assert.equal(done.ok, true);
  assert.deepEqual(d.seen.writes, [{ op: OP_A, path: '/api/me/graphic-sets', count: 3 }]);
  assert.deepEqual(d.seen.reads, [OP_A]);
  assert.equal(done.receipt.verified, true);
  assert.deepEqual(done.graphics.map((g) => g.id), SET_IDS, 'every exact link, in the order sent');
});

test('a lost answer is sent again under the SAME operation - safe for a set - and only then asked about', async (t) => {
  const { deliverSetAndConfirm } = await import('../dist/receipt.js');
  const { saveGraphicSet } = await import('../dist/auth.js');

  const flaky = await setDeployment({ writes: [502, 500, 200] });
  t.after(() => flaky.server.close());
  const resent = await deliverSetAndConfirm(flaky.origin, 'k', OP_A, [], () => saveGraphicSet(flaky.origin, 'k', setDocs(), OP_A), [0, 0]);
  assert.equal(resent.ok, true);
  assert.equal(resent.replayed, false, 'a replay after this run lost its own answers is this run\'s save, not an earlier one');
  assert.deepEqual(flaky.seen.writes.map((w) => w.op), [OP_A, OP_A, OP_A], 'never a new operation');

  const landed = await setDeployment({ writes: [502] });
  t.after(() => landed.server.close());
  const found = await deliverSetAndConfirm(landed.origin, 'k', OP_A, ['N0', 'N1', 'N2'], () => saveGraphicSet(landed.origin, 'k', setDocs(), OP_A), [0, 0]);
  assert.equal(found.ok, true, 'every answer lost, but the readback finds it');
  assert.deepEqual(found.graphics.map((g) => [g.name, g.id]), [['N0', 'g1'], ['N1', 'g2'], ['N2', 'g3']]);
  assert.equal(landed.seen.writes.length, 3);

  const gone = await setDeployment({ writes: [502], readStatus: 404 });
  t.after(() => gone.server.close());
  const unknown = await deliverSetAndConfirm(gone.origin, 'k', OP_A, [], () => saveGraphicSet(gone.origin, 'k', setDocs(), OP_A), [0, 0]);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, 'unverified');
  assert.equal(unknown.receipt.state, 'delivery_unverified');
  assert.match(unknown.receipt.nextAction, new RegExp(`Run the same command again: it resumes operation ${OP_A} and cannot save the set twice`));
});

test('a refusal after a lost answer is not the last word: the earlier send may have saved the set', async (t) => {
  const { deliverSetAndConfirm } = await import('../dist/receipt.js');
  const { saveGraphicSet } = await import('../dist/auth.js');
  // The first send's answer is lost, the second is refused (it met the rate limit the first used up).
  const landed = await setDeployment({ writes: [502, 429] });
  t.after(() => landed.server.close());
  const saved = await deliverSetAndConfirm(landed.origin, 'k', OP_A, ['N0', 'N1', 'N2'], () => saveGraphicSet(landed.origin, 'k', setDocs(), OP_A), [0, 0]);
  assert.equal(saved.ok, true, 'the readback found the set the first send saved');
  assert.deepEqual(saved.graphics.map((g) => g.id), SET_IDS);
  assert.deepEqual(landed.seen.reads, [OP_A]);

  const refused = await setDeployment({ writes: [502, 429], readStatus: 404 });
  t.after(() => refused.server.close());
  const no = await deliverSetAndConfirm(refused.origin, 'k', OP_A, [], () => saveGraphicSet(refused.origin, 'k', setDocs(), OP_A), [0, 0]);
  assert.equal(no.ok, false);
  assert.equal(no.reason, 'refused', 'asked, and nothing is there: the refusal stands');
});

test('a conflict, a refusal, an offline deployment and one without the set door are answers: nothing is resent', async (t) => {
  const { deliverSetAndConfirm } = await import('../dist/receipt.js');
  const { saveGraphicSet } = await import('../dist/auth.js');
  for (const [status, reason] of [[409, 'conflict'], [403, 'refused'], [404, 'unsupported'], [503, 'refused']]) {
    const d = await setDeployment({ writes: [status], conflictMessage: `Operation ${OP_A} already delivered different graphics.` });
    t.after(() => d.server.close());
    const answer = await deliverSetAndConfirm(d.origin, 'k', OP_A, [], () => saveGraphicSet(d.origin, 'k', setDocs(), OP_A), [0, 0]);
    assert.equal(answer.ok, false);
    assert.equal(answer.reason, reason, `${status}`);
    assert.equal(answer.receipt.state, 'failed');
    assert.equal(d.seen.writes.length, 1, `${status} is not resent`);
    assert.deepEqual(d.seen.reads, [], `${status}: nothing to ask about`);
    if (status === 409) assert.match(answer.error, /already delivered different graphics/, 'the deployment\'s own sentence');
  }
});

test('the journal gives the same set the same operation across runs, and a different set a new one', async (t) => {
  const dir = await tmpdir();
  const before = process.env.NOACG_CREDENTIALS_DIR;
  process.env.NOACG_CREDENTIALS_DIR = dir;
  t.after(() => { if (before === undefined) delete process.env.NOACG_CREDENTIALS_DIR; else process.env.NOACG_CREDENTIALS_DIR = before; });
  const { operationFor, setFingerprint, journalPath, OPERATION_REUSE_MS } = await import('../dist/operations.js');

  // Rebuilt by the bridge: new ids and timestamps, the same content - the same set.
  const fp = setFingerprint('https://noacg.test', 'key-1', setDocs());
  assert.equal(setFingerprint('https://noacg.test', 'key-1', setDocs()), fp);
  assert.notEqual(setFingerprint('https://noacg.test', 'key-2', setDocs()), fp, 'another key is another delivery');
  assert.notEqual(setFingerprint('https://other.test', 'key-1', setDocs()), fp);
  assert.notEqual(setFingerprint('https://noacg.test', 'key-1', setDocs().reverse()), fp);

  const first = await operationFor(fp);
  assert.equal(first.resumed, false);
  const journal = await fs.readFile(journalPath(), 'utf8');
  assert.ok(journal.includes(first.operationId), 'recorded BEFORE anything is sent');
  assert.doesNotMatch(journal, /key-1/, 'the journal never holds a key');
  assert.deepEqual(await operationFor(fp), { operationId: first.operationId, resumed: true }, 'a rerun resumes it');
  const other = await operationFor(setFingerprint('https://noacg.test', 'key-1', setDocs().slice(1)));
  assert.notEqual(other.operationId, first.operationId);

  const later = await operationFor(fp, Date.now() + OPERATION_REUSE_MS + 1000);
  assert.equal(later.resumed, false, 'a day later the same set is a new delivery');
  assert.notEqual(later.operationId, first.operationId);

  // A conflict, or a replay whose graphics were deleted since: forgotten, so the next run starts a
  // new delivery instead of meeting the same answer for a day.
  const { forgetOperation } = await import('../dist/operations.js');
  await forgetOperation(fp, later.operationId);
  const after = await operationFor(fp);
  assert.equal(after.resumed, false);
  assert.notEqual(after.operationId, later.operationId);

  // Two saves of a new set at once share one operation: the journal's lock serialises them.
  const racing = setFingerprint('https://noacg.test', 'key-1', setDocs().slice(0, 1));
  const ids = new Set((await Promise.all(Array.from({ length: 6 }, () => operationFor(racing)))).map((c) => c.operationId));
  assert.equal(ids.size, 1, 'one set, one operation, however many ran together');
  // A lock left by a crashed process is taken over rather than waited on for ever.
  const lock = `${journalPath()}.lock`;
  await fs.writeFile(lock, '');
  const old = new Date(Date.now() - 60_000);
  await fs.utimes(lock, old, old);
  assert.equal((await operationFor(racing)).resumed, true);
  await assert.rejects(fs.stat(lock), 'and released after');
});

test('one graphic on a deployment without the set door asks about its operation first, then uses the single door under it', async (t) => {
  const { saveOneTheOldWay } = await import('../dist/commands/save.js');
  const known = await receiptDeployment();
  t.after(() => known.server.close());
  const found = await saveOneTheOldWay(known.origin, 'k', OP_A, './a', 'Strap', {}, {});
  assert.equal(found.ok, true);
  assert.equal(found.replayed, true);
  assert.equal(found.id, 'g1');
  assert.deepEqual(known.seen.writes, [], 'already there under this operation: nothing is written');

  const gone = await receiptDeployment({ readState: 'missing' });
  t.after(() => gone.server.close());
  const deleted = await saveOneTheOldWay(gone.origin, 'k', OP_A, './a', 'Strap', {}, {});
  assert.equal(deleted.ok, false, 'saved earlier and deleted since is not in the library');
  assert.equal(deleted.reason, 'deleted');
  assert.deepEqual(gone.seen.writes, []);

  const fresh = await receiptDeployment({ readStatus: 404 });
  t.after(() => fresh.server.close());
  const saved = await saveOneTheOldWay(fresh.origin, 'k', OP_A, './a', 'Strap', {}, {});
  assert.deepEqual(fresh.seen.writes, [OP_A], 'written once, under the operation the CLI journaled');
  assert.equal(saved.operationId, OP_A);
});

// ── A production as well (docs/AGENT_SAVE.md §11) ────────────────────────────────────────────

/** A deployment's set door that answers a production too - or, with `old`, one from before the
 *  production destination, which reads the graphics and ignores the rest. `refuse` answers 403,
 *  `replays` answers an operation sent before as one, `slowDown` turns that many replaces away first. */
function productionDeployment({ old = false, refuse = null, plan = null, replays = false, slowDown = 0, landed = true } = {}) {
  const known = new Set();
  const seen = { bodies: [], reads: [], plans: [], replaced: [], replaceOps: [], unedited: [] };
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const op = req.headers['x-noacg-operation'];
        const answer = (status, payload) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)); };
        const graphics = SET_IDS.map((id, i) => ({ id, name: `N${i}`, url: `https://noacg.test/app#/graphic/${id}` }));
        const made = !old;
        const resources = [
          ...graphics.map((g) => ({ kind: 'graphic', id: g.id, state: 'saved', link: g.url })),
          ...(made ? [{ kind: 'production', id: 'p1', state: 'saved', link: 'https://noacg.test/app#/production/p1' }] : []),
        ];
        const receipt = (verified) => ({
          version: 1, operationId: op ?? OP_A, deployment: 'https://noacg.test', account: { id: 'u1', email: 'maker@example.test' },
          destination: made ? 'production' : 'library', state: 'saved', resources, link: resources[resources.length - 1].link, nextAction: null, verified, checkedAt: '2026-10-16T00:00:00.000Z',
        });
        // `plan(body)` answers the plan door; without it the deployment is from before that door.
        if (req.url === '/api/me/delivery-plan') {
          if (!plan) return answer(404, { error: { code: 'not_found', message: 'Not found' } });
          seen.plans.push(JSON.parse(body));
          return answer(200, plan(JSON.parse(body)));
        }
        if (req.url === '/api/me/graphic-replace') {
          if (slowDown-- > 0) {
            res.setHeader('retry-after', '1');
            return answer(429, { error: { code: 'rate_limited', message: 'slow down' } });
          }
          const sent = JSON.parse(body);
          seen.replaced.push(sent.replace);
          seen.replaceOps.push(op);
          seen.unedited.push(sent.unedited === true);
          const replayed = replays && known.has(op);
          known.add(op);
          if (known.lost) return req.socket.destroy();
          return answer(201, { operationId: op, replayed, graphic: { id: sent.replace, name: sent.graphic.name, url: `https://noacg.test/app#/graphic/${sent.replace}` }, productions: [{ id: 'p1', name: 'News', url: 'https://noacg.test/app#/production/p1' }, { id: 'p2', name: 'Late show', url: 'https://noacg.test/app#/production/p2' }], dropped: [] });
        }
        if (req.method === 'POST') {
          seen.bodies.push(JSON.parse(body));
          if (refuse) return answer(403, { error: { code: 'forbidden', message: refuse } });
          const replayed = replays && known.has(op);
          known.add(op);
          return answer(201, { operationId: op, replayed, graphics, ...(made ? { production: { id: 'p1', name: 'News', url: 'https://noacg.test/app#/production/p1' } } : {}), receipt: receipt(false) });
        }
        seen.reads.push(new URL(req.url, 'http://x').searchParams.get('id'));
        return landed ? answer(200, { receipt: receipt(true) }) : answer(404, { error: { code: 'not_found', message: 'Not found' } });
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, seen, known, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

/** What `save` needs of the bridge, without a browser: every package reads as a lower third named
 *  after its folder, validates clean, and becomes a record carrying the origin it was given. */
const fakeBridge = {
  readPackage: async (_bytes, fileName) => ({ imported: { template: { name: fileName.replace(/\.zip$/, ''), type: 'lower-third', resolution: { width: 1920, height: 1080 }, fps: 50, html: `<p>${fileName}</p>`, css: '', js: '', fields: [], settings: {}, assets: [], layers: [] } } }),
  normalize: async (template) => ({ template }),
  validate: async () => ({ ok: true, merged: { errors: [], warnings: [] } }),
  graphicDoc: async (template, opts) => ({ version: 1, id: crypto.randomUUID(), name: opts.name, template, origin: opts.origin, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }),
};

/** Three package folders N0..N2, the deployment as NOACG_URL, a key, and a journal of their own. */
async function productionWorld(t, origin) {
  const dir = await tmpdir();
  const inputs = [];
  for (const n of ['N0', 'N1', 'N2']) {
    await fs.mkdir(path.join(dir, n), { recursive: true });
    await fs.writeFile(path.join(dir, n, 'graphic.html'), `<p>${n}</p>`);
    inputs.push(path.join(dir, n));
  }
  const env = { NOACG_URL: origin, NOACG_AGENT_KEY: `${AGENT_KEY_PREFIX}${'ab'.repeat(16)}`, NOACG_CREDENTIALS_DIR: path.join(dir, 'config') };
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => { for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  return inputs;
}

const NEWS = { name: 'News', cues: [{ graphic: 'N1', label: 'Score' }, { graphic: 'N0', label: 'Anna', values: { f0: 'Anna' } }] };

test('a spreadsheet rundown becomes the one graphic\'s cues, and a wrong one sends nothing', async (t) => {
  const { savePackages } = await import('../dist/commands/save.js');
  const { readDeliveryRundown, readRundown } = await import('../dist/rundown.js');
  const d = await productionDeployment();
  t.after(() => d.server.close());
  const [input] = await productionWorld(t, d.origin);
  const file = path.join(path.dirname(input), 'guests.csv');
  await fs.writeFile(file, 'Name\nAnna\n');
  const { sheet } = await readDeliveryRundown(file, 1);
  assert.deepEqual([sheet.fileName, Buffer.from(sheet.bytes).toString()], ['guests.csv', 'Name\nAnna\n']);
  await assert.rejects(readDeliveryRundown(file, 2), /fills the cues of one graphic/);
  await assert.rejects(readRundown(file), /only save and pack read a spreadsheet/);

  const opts = { name: 'Guest', bench: false, production: { name: 'News' }, sheet };
  const wrong = await savePackages([input], opts, { ...fakeBridge, sheetCues: async () => ({ ok: false, error: 'Row 2 has nothing for this graphic.' }) }, () => undefined);
  assert.deepEqual([wrong.ok, wrong.reason, wrong.error], [false, 'bad-rundown', 'Not saved - guests.csv: Row 2 has nothing for this graphic.']);
  assert.equal(d.seen.bodies.length, 0);

  const said = [];
  const read = { ok: true, cues: [{ label: 'Anna', values: { f0: 'Anna' }, duration: 8 }], ignored: ['Phone'] };
  await savePackages([input], opts, { ...fakeBridge, sheetCues: async () => read, timesCues: async () => true }, (line) => said.push(line));
  // The cue names the graphic as it is saved, its --name included.
  assert.deepEqual(d.seen.bodies[0].production, { name: 'News', cues: [{ graphic: 'Guest', label: 'Anna', values: { f0: 'Anna' }, duration: 8 }] });
  assert.ok(said.includes('guests.csv: 1 cue, 1 with a Duration. Ignored column: Phone.'));

  // A JSON rundown to a deployment that would drop the duration sends nothing.
  const timed = { bench: false, production: { name: 'News', cues: [{ graphic: 'N0', label: 'Anna', duration: 8 }] } };
  const old = await savePackages([input], timed, { ...fakeBridge, timesCues: async () => false }, () => undefined);
  assert.deepEqual([old.ok, d.seen.bodies.length], [false, 1]);
  assert.match(old.error, /cannot keep yet/);
});

test('a cue\'s duration is read from a JSON rundown, and one that is not seconds is refused by its place', async () => {
  const { rundownInput, describeRundown } = await import('../dist/rundown.js');
  const cue = (duration) => [{ graphic: 'Strap', label: 'Anna', duration }];
  const read = rundownInput(cue(8), 'rundown');
  assert.deepEqual(read.cues, [{ graphic: 'Strap', label: 'Anna', duration: 8 }]);
  assert.match(describeRundown(read), /1\. Anna  \(Strap\), out after 8 s/);
  for (const wrong of ['8', 0, 86_401, null]) assert.throws(() => rundownInput(cue(wrong), 'rundown'), /rundown cue 1: "duration" must be a number of seconds/);
});

test('save with a production sends it in the same delivery, stamped with item identities, and names the production', async (t) => {
  const { savePackages, describeSave, itemIdentity } = await import('../dist/commands/save.js');
  const d = await productionDeployment();
  t.after(() => d.server.close());
  const inputs = await productionWorld(t, d.origin);
  const outcome = await savePackages(inputs, { bench: false, production: NEWS }, fakeBridge, () => undefined);
  assert.equal(outcome.ok, true, outcome.error);
  assert.deepEqual(outcome.production, { id: 'p1', name: 'News', url: 'https://noacg.test/app#/production/p1' });
  assert.equal(d.seen.bodies.length, 1, 'one request: the graphics and the production together');
  assert.deepEqual(d.seen.bodies[0].production, NEWS);
  // Every record carries the identity `noacg pack` writes on the same graphic's package entry.
  for (const doc of d.seen.bodies[0].graphics) {
    assert.match(doc.origin.item, /^[0-9a-f]{64}$/);
    assert.equal(doc.origin.item, itemIdentity(doc.template));
  }
  const text = describeSave(outcome).join('\n');
  assert.match(text, /Saved 3 graphics and the production "News" in one delivery:/);
  assert.match(text, /- production "News" -> https:\/\/noacg\.test\/app#\/production\/p1/);
  assert.match(text, /In the account of maker@example\.test/);

  // A rundown that names a graphic not in the set is refused before anything is sent.
  const stray = await savePackages(inputs, { bench: false, production: { name: 'News', cues: [{ graphic: 'Nope', label: 'x' }] } }, fakeBridge, () => undefined);
  assert.equal(stray.ok, false);
  assert.match(stray.error, /cues "Nope", which is not one of/);
  assert.equal(d.seen.bodies.length, 1);
});

test('a saved production says how to go on air: for the named player, or every route when none was named (#3161)', async (t) => {
  const { savePackages, describeSave } = await import('../dist/commands/save.js');
  const { parsePlayer } = await import('../dist/commands/onAir.js');
  const COPY = "open the playout status in the production's header and copy the Browser source link";
  const cases = [
    [undefined, `Add the output for your player: for OBS, vMix or a browser, ${COPY} and use it as a Browser source in OBS, a Web Browser input in vMix or a page in a browser; for CasparCG, start NoaCG Bridge (\`noacg bridge\`), switch on CasparCG under NoaCG Bridge in the same panel, and press Load on CasparCG in the header.`],
    ['obs', `For OBS: ${COPY}, then add a Browser source with that link in your scene.`],
    ['casparcg', "For CasparCG: start NoaCG Bridge (`noacg bridge`, or the NoaCG Bridge app), then open the playout status in the production's header, switch on CasparCG under NoaCG Bridge, press Pair if it asks, set your server in Playout settings, and press Load on CasparCG in the header."],
  ];
  for (const [player, output] of cases) {
    const d = await productionDeployment();
    t.after(() => d.server.close());
    const inputs = await productionWorld(t, d.origin);
    const outcome = await savePackages(inputs, { bench: false, production: NEWS, ...(player ? { player } : {}) }, fakeBridge, () => undefined);
    assert.equal(outcome.ok, true, outcome.error);
    const steps = ['Open the production link.', 'Press Publish.', output, 'Press Take on a cue.'];
    // `--json` prints the outcome as it is: the steps are a new field beside the ones it always had.
    assert.deepEqual(outcome.nextSteps, { ...(player ? { player } : {}), steps }, `--json for ${player ?? 'no player'}`);
    assert.deepEqual(outcome.production, { id: 'p1', name: 'News', url: 'https://noacg.test/app#/production/p1' });
    const lines = describeSave(outcome);
    assert.deepEqual(lines.slice(-6), [
      'To go on air:',
      ...steps.map((s, i) => `${i + 1}. ${s}`),
      'The production link opens it ready to run; nothing is published or on air until the operator does that.',
    ], `the terminal for ${player ?? 'no player'}`);
    assert.ok(!/[\u2013\u2014]/.test(lines.join('\n')), 'no dashes in the printed steps');
  }
  // `--player` reads its value loosely and refuses one it does not know.
  assert.equal(parsePlayer(' OBS '), 'obs');
  assert.throws(() => parsePlayer('tricaster'), /--player is one of obs, vmix, browser, casparcg\./);
});

/** The plan door's answer: each graphic's action by name (a new one when not listed). */
const planOf = (actions = {}, extra = {}) => (body) => ({
  production: { id: 'p1', url: 'https://noacg.test/app#/production/p1', name: 'News', isNew: false, published: true },
  graphics: body.graphics.map((g, i) => ({ name: g.name, poolName: g.name, layer: 20 + i, action: 'add', ...(actions[g.name] ? { graphicId: `lib-${g.name}`, url: `https://noacg.test/app#/graphic/lib-${g.name}`, ...actions[g.name] } : {}) })),
  cues: [{ graphic: 'N1', label: 'Score' }, { graphic: 'N1', label: 'Bye', duration: 8 }], cuesLeftOut: 0, position: { place: 'last', beside: 'Goodbye' }, folders: [], pins: [], ...extra,
});

test('save --plan says where the graphics would go and that nothing is on air, and sends no graphic', async (t) => {
  const { savePackages, describeSave, saveArgsProblem, itemIdentity } = await import('../dist/commands/save.js');
  const d = await productionDeployment({ plan: planOf() });
  t.after(() => d.server.close());
  const inputs = await productionWorld(t, d.origin);
  const outcome = await savePackages(inputs, { bench: false, production: NEWS, plan: true }, fakeBridge, () => undefined);
  assert.equal(outcome.ok, true, outcome.error);
  assert.deepEqual([d.seen.bodies.length, d.seen.replaced.length], [0, 0], 'nothing was sent to be saved');
  assert.deepEqual(d.seen.plans[0].production, NEWS);
  assert.deepEqual(Object.keys(d.seen.plans[0].graphics[0]).sort(), ['item', 'name', 'type'], 'no code travels for a plan');
  const { template } = (await fakeBridge.readPackage(null, 'N0.zip')).imported;
  assert.equal(d.seen.plans[0].graphics[0].item, itemIdentity(template));
  assert.deepEqual(describeSave(outcome), [
    'The production "News", which is published -> https://noacg.test/app#/production/p1',
    '- "N0": new on layer 20',
    '- "N1": new on layer 21',
    '- "N2": new on layer 22',
    '2 new cues after the last cue "Goodbye": "Score", "Bye" (out after 8 s)',
    'A save takes nothing and stops nothing. The outputs show it when the production is next published: Publish changes, or at once when automatic updates are on.',
    'Nothing was saved.',
  ]);
  // The plain save that follows is a first delivery: planning it journaled nothing.
  assert.equal((await savePackages(inputs, { bench: false, production: NEWS }, fakeBridge, () => undefined)).ok, true);
  assert.equal(d.seen.bodies.length, 1);

  // A deployment from before the plan says so, and is never sent a save instead.
  const old = await productionDeployment();
  t.after(() => old.server.close());
  for (const opts of [{ plan: true }, { repeat: 'update' }]) {
    const absent = await savePackages(await productionWorld(t, old.origin), { bench: false, production: NEWS, ...opts }, fakeBridge, () => undefined);
    assert.deepEqual([absent.ok, absent.reason], [false, 'no-plan']);
  }
  assert.equal(old.seen.bodies.length, 0);
  assert.match(saveArgsProblem(['a'], { plan: true }), /add --production/);
  assert.match(saveArgsProblem(['a'], { repeat: 'update' }), /add --production.*use --replace/);
});

test('large files go to the storage in parts, a busy or silent door is asked again, and small ones stay in the record', async () => {
  const { fitsOneRequest, MAX_SET_BYTES, sendLargeFiles } = await import('../dist/media.js');
  const url = (bytes, type) => `data:${type};base64,${bytes.toString('base64')}`;
  const video = Buffer.alloc(9_000_000, 'abc1');
  const small = url(Buffer.from('logo'), 'image/png');
  const file = createHash('sha256').update(url(video, 'video/mp4')).digest('hex');
  const asset = { path: 'videos/a.mp4', data: url(video, 'video/mp4') };
  const docs = [{ template: { assets: [asset, { path: 'img/l.png', data: small }] }, baseline: { assets: [{ ...asset }] } }];
  assert.ok(!fitsOneRequest(docs, { graphics: docs }));

  const parts = new Map();
  const lines = [];
  let asks = 0;
  let trouble = ['429', 'lost'];
  let door = true;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const answer = (status, value, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(value));
    if (!door) return answer(404, { error: { code: 'not_found', message: 'Not found' } });
    const query = new URL(req.url, 'http://x').searchParams;
    if (!query.has('part')) {
      asks += 1;
      assert.deepEqual(JSON.parse(body), { files: [{ file, type: 'video/mp4', bytes: video.length }] });
      return answer(200, { files: [{ file, data: `spx-storage:u/s256-${file}`, missing: [0, 1, 2].filter((n) => !parts.has(n)) }], partBytes: MAX_SET_BYTES });
    }
    const now = trouble.shift();
    if (now === '429') return answer(429, { error: { code: 'rate_limited', message: 'slow down' } }, { 'retry-after': '1' });
    if (now === 'lost') return req.socket.destroy();
    if (now === 'refused') return answer(413, { error: { code: 'quota', message: 'No room. Nothing was saved.' } });
    parts.set(Number(query.get('part')), body);
    return answer(200, { stored: parts.size === 3 });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const sent = await sendLargeFiles(origin, 'k', docs, (l) => lines.push(l));
    assert.ok(Buffer.concat([parts.get(0), parts.get(1), parts.get(2)]).equals(video));
    assert.deepEqual(sent[0].template.assets.map((a) => a.data), [`spx-storage:u/s256-${file}`, small]);
    assert.equal(sent[0].baseline.assets[0].data, `spx-storage:u/s256-${file}`);
    assert.equal(docs[0].template.assets[0].data, asset.data, 'the caller\'s records are left as they were');
    assert.ok(fitsOneRequest(sent, { graphics: sent }));
    assert.match(lines.join(), /9\.0 MB in 3 parts/);
    assert.match(lines.join(), /going on in 1 s/);
    const said = lines.length;
    await sendLargeFiles(origin, 'k', docs, (l) => lines.push(l));
    assert.deepEqual([asks, lines.length, parts.size], [2, said, 3], 'a file that is there is not sent again');
    parts.delete(1);
    trouble = ['refused'];
    await assert.rejects(sendLargeFiles(origin, 'k', docs, () => undefined), /No room/);
    door = false;
    assert.equal(await sendLargeFiles(origin, 'k', docs, () => undefined), null);
  } finally {
    server.close();
  }
});

test('more large files than the door takes in one ask are asked for in batches', async () => {
  const { sendLargeFiles } = await import('../dist/media.js');
  const assets = Array.from({ length: 201 }, (_, i) => ({ path: `img/${i}.png`, data: `data:image/png;base64,${Buffer.alloc(64 * 1024, `n${i} `).toString('base64')}` }));
  const asks = [];
  const stored = new Set();
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const answer = (status, value) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    const query = new URL(req.url, 'http://x').searchParams;
    if (query.has('part')) {
      stored.add(query.get('file'));
      return answer(200, { stored: true });
    }
    const { files } = JSON.parse(Buffer.concat(chunks));
    asks.push([files.length, stored.size]);
    if (files.length > 200) return answer(400, { error: { code: 'invalid', message: '`files` must list 1 to 200 files.' } });
    return answer(200, { files: files.map(({ file }) => ({ file, data: `spx-storage:u/s256-${file}`, missing: [0] })), partBytes: 4_000_000 });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const docs = [{ template: { assets: assets.slice(0, 101) } }, { template: { assets: assets.slice(101) } }];
    const sent = await sendLargeFiles(`http://127.0.0.1:${server.address().port}`, 'k', docs, () => undefined);
    assert.deepEqual(asks, [[200, 0], [1, 200]], 'the first batch is stored before the second is asked for');
    assert.deepEqual(sent.flatMap((d) => d.template.assets.map((a) => a.data)), assets.map((a) => `spx-storage:u/s256-${createHash('sha256').update(a.data).digest('hex')}`));
  } finally {
    server.close();
  }
});

test('a set whose graphics each hold the same small fonts sends the few that make room, once each', async () => {
  const { fitsOneRequest, sendLargeFiles, whatFills } = await import('../dist/media.js');
  const font = (n, bytes) => ({ path: `fonts/${n}.woff2`, data: `data:font/woff2;base64,${Buffer.alloc(bytes, `f${n} `).toString('base64')}` });
  const fonts = [font(0, 48_000), ...Array.from({ length: 19 }, (_, i) => font(i + 1, 20_000 + i))];
  const docs = Array.from({ length: 8 }, (_, i) => ({ name: `G${i}`, template: { js: 'x'.repeat(100_000), assets: fonts } }));
  const body = (graphics) => ({ graphics, production: { name: 'Show' } });
  assert.ok(!fitsOneRequest(docs, body(docs)));
  const sentParts = [];
  let held = new Set();
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const answer = (value) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    const query = new URL(req.url, 'http://x').searchParams;
    if (query.has('part')) {
      sentParts.push(query.get('file'));
      held.add(query.get('file'));
      return answer({ stored: true });
    }
    const { files } = JSON.parse(Buffer.concat(chunks));
    return answer({ files: files.map(({ file }) => ({ file, data: `spx-storage:u/s256-${file}`, missing: held.has(file) ? [] : [0] })), partBytes: 4_000_000 });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const lines = [];
    const sent = await sendLargeFiles(origin, 'k', docs, (l) => lines.push(l), body);
    assert.ok(fitsOneRequest(sent, body(sent)));
    const named = (d) => d.template.assets.filter((a) => a.data.startsWith('spx-storage:')).map((a) => a.path);
    assert.equal(named(sent[0])[0], 'fonts/0.woff2', 'the one that takes the most room goes first');
    assert.ok(sentParts.length < fonts.length && new Set(sentParts).size === sentParts.length, 'each once, and no more than it takes');
    for (const d of sent) assert.deepEqual(named(d), named(sent[0]));
    assert.match(lines[0], /a file of 48 kB in one part/);
    const before = sentParts.length;
    await sendLargeFiles(origin, 'k', docs, () => undefined, body);
    assert.equal(sentParts.length, before, 'run again, nothing is sent twice');
    const few = docs.slice(0, 2);
    assert.equal(await sendLargeFiles(origin, 'k', few, () => undefined, body), few, 'a set with room keeps its small files');
    const wordy = docs.map((d, i) => ({ ...d, template: { ...d.template, html: `data:image/png;base64,${'A'.repeat(600_000 + i * 50_000)}` } }));
    const still = await sendLargeFiles(origin, 'k', wordy, () => undefined, body);
    assert.ok(!fitsOneRequest(still, body(still)));
    assert.equal(whatFills(still), 'That is 6.2 MB pictures and fonts written into the code, 0.8 MB code. The largest is "G7" with 1.1 MB.');
  } finally {
    server.close();
  }
});

test('a rundown file carries shared data to save, sends the field ids it is checked against, and a package refuses it', async (t) => {
  const { savePackages, describeSave } = await import('../dist/commands/save.js');
  const { readRundown, refuseSaveOnly, describeRundown } = await import('../dist/rundown.js');
  const d = await productionDeployment({ plan: planOf({}, { bound: { fields: 1, graphics: 1 }, storage: { used: 10 * 1024 ** 2, limit: 50 * 1024 ** 2, adds: 45 * 1024 ** 2 } }) });
  t.after(() => d.server.close());
  const inputs = await productionWorld(t, d.origin);
  const file = path.join(path.dirname(inputs[0]), 'show.json');
  const shared = { data: { match: { score: 0 } }, bindings: { N1: { f0: 'match.score' } } };
  await fs.writeFile(file, JSON.stringify({ cues: [{ graphic: 'N1', label: 'Score' }], ...shared }));
  const rundown = await readRundown(file);
  assert.deepEqual([rundown.data, rundown.bindings], [shared.data, shared.bindings]);
  assert.match(describeRundown(rundown), /N1 f0 follows match\.score/);
  assert.throws(() => refuseSaveOnly(rundown, rundown.cues, '--rundown show.json'), /a package cannot carry them/);
  const outcome = await savePackages(inputs, { bench: false, plan: true, production: { name: 'Match', ...rundown } }, fakeBridge, () => undefined);
  assert.deepEqual(d.seen.plans[0].graphics[0].fields, []);
  assert.match(describeSave(outcome).join('\n'), /Shared data fills 1 field on 1 graphic\.\nStorage: 10\.0 of 50\.0 MB used, and this adds at most 45\.0 MB\. That does not fit/);
  await fs.writeFile(file, JSON.stringify({ cues: [], data: [1] }));
  await assert.rejects(readRundown(file), /"data" must be an object/);
});

test('a rundown file carries device cues, clips and devices to save, says what is left to do, and an older NoaCG or a package refuses them', async (t) => {
  const { savePackages, describeSave } = await import('../dist/commands/save.js');
  const { rundownInput, refuseSaveOnly, describeRundown, rundownProblem } = await import('../dist/rundown.js');
  const d = await productionDeployment();
  t.after(() => d.server.close());
  const inputs = await productionWorld(t, d.origin);
  const file = {
    devices: [{ name: 'Desk' }],
    sheets: [{ name: 'results', link: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit#gid=0', shape: 'values' }],
    cues: [{ label: 'Lights', osc: { device: 'Desk', address: '/cue/go' }, note: 'on the word' }, { graphic: 'N0', label: 'Anna' }, { label: 'Film', clip: { name: 'Film' } }],
    folders: [{ name: 'Opening', cues: ['Lights', 'Anna'] }],
  };
  const rundown = rundownInput(file, 'rundown');
  assert.deepEqual(rundown, file, 'sent as it was given');
  assert.deepEqual(rundownProblem(rundown), { problem: null, unresolved: [] });
  assert.match(describeRundown(rundown), /1\. Lights  \(osc, locked\)\n.*\n  3\. Film  \(clip, file to choose\)\n\nDevices \(1\)\n  Desk: address to fill in/);
  const opts = { bench: false, production: { name: 'Gala', ...rundown } };
  const old = await savePackages(inputs, opts, { ...fakeBridge, rundownTakes: async () => ['clip'] }, () => undefined);
  assert.match(old.error, /"osc", "devices", "sheets", which this NoaCG cannot keep yet/);
  assert.equal(d.seen.bodies.length, 0);
  const saved = await savePackages(inputs, opts, { ...fakeBridge, rundownTakes: async () => ['osc', 'clip', 'devices', 'sheets'], sheetFields: async () => ({ f0: ['values'] }) }, () => undefined);
  assert.deepEqual(d.seen.bodies[0].production, { name: 'Gala', ...file });
  assert.match(describeSave(saved).join('\n'), /1 cue is locked: .*\n1 cue waits for the user to choose its file .*\nThe user fills in the address of "Desk".*\nThe production reads "results" once it is open/);
  assert.throws(() => refuseSaveOnly(rundown, rundown.cues, 'rundown'), /device cues, clips and "devices" come with a production made by save/);
  assert.throws(() => rundownInput({ ...file, shets: [] }, 'rundown'), /a rundown has no "shets"/);
  for (const [cue, why] of [[{ label: 'a', clip: {}, graphic: 'N0' }, /"graphic" and "clip"/], [{ label: 'a', control: {} }, /written by the studio only/], [{ label: 'a', osc: 'x' }, /must be an object/], [{ label: 'a', clip: {}, duration: 3 }, /"duration" beside "clip"/], [{ label: 'a', clip: {}, note: 3 }, /"note" must be a text/], [{ clip: {} }, /cue 1: needs "label"/]]) {
    assert.throws(() => rundownInput([cue], 'rundown'), why);
  }
});

test('a graphic that is in the production already is never added again unasked; a repeat of the same save resumes instead', async (t) => {
  const { savePackages, describeSave } = await import('../dist/commands/save.js');
  let there = false;
  let same = true;
  const asking = (body) => planOf({ N0: { action: 'ask', same } }, { refused: '"N0" is in this production already from an earlier delivery, with the same design.' })(body);
  const d = await productionDeployment({ plan: (body) => (there ? asking(body) : planOf()(body)) });
  t.after(() => d.server.close());
  const inputs = await productionWorld(t, d.origin);
  const save = (extra = {}) => savePackages([inputs[0]], { bench: false, production: { name: 'News' }, ...extra }, fakeBridge, () => undefined);
  assert.equal((await save()).ok, true);
  there = true;
  // The double press: the journal knows it, so it is the first delivery's answer, not a question.
  assert.equal((await save()).ok, true);
  const op = (outcome) => outcome.operationId;
  // But not once the production holds another version (an update since): "already saved" would hide that.
  same = false;
  assert.equal((await save()).reason, 'already-there');
  same = true;

  // Another machine, or a day later: no journal, so the plan is what stops the second copy.
  process.env.NOACG_CREDENTIALS_DIR = path.join(path.dirname(inputs[0]), 'another');
  const sent = d.seen.bodies.length;
  const stopped = await save();
  assert.deepEqual([stopped.ok, stopped.reason], [false, 'already-there']);
  assert.match(stopped.error, /Run the save again with --update or --again\./);
  assert.match(describeSave(stopped).join('\n'), /"N0": there already on layer 20, with this design/);
  assert.equal(d.seen.bodies.length, sent, 'nothing was sent');
  assert.equal((await save()).reason, 'already-there', 'and refusing it left nothing that a second run would resume');

  // `--again` is a new delivery each time it has landed.
  const first = await save({ repeat: 'add' });
  const second = await save({ repeat: 'add' });
  assert.deepEqual([first.ok, second.ok], [true, true]);
  assert.notEqual(op(first), op(second));
});

test('save --update adds what is new, replaces what changed, leaves what is the same, and names what it did', async (t) => {
  const { savePackages, describeSave } = await import('../dist/commands/save.js');
  const d = await productionDeployment({ slowDown: 1, plan: planOf({ N0: { action: 'keep', same: true, edited: true, askedLayer: 30 }, N1: { action: 'update', same: false } }, { cuesLeftOut: 2 }) });
  t.after(() => d.server.close());
  const inputs = await productionWorld(t, d.origin);
  const outcome = await savePackages(inputs, { bench: false, repeat: 'update', production: { ...NEWS, layers: [30, 31, 32], cues: [...NEWS.cues, { graphic: 'N2', label: 'Clock' }] } }, fakeBridge, () => undefined);
  assert.equal(outcome.ok, true, outcome.error);
  assert.equal(d.seen.plans[0].repeat, 'update');
  assert.deepEqual(d.seen.bodies.map((b) => [b.graphics.map((g) => g.name), b.production]), [[['N2'], { name: 'News', layers: [32], cues: [{ graphic: 'N2', label: 'Clock' }] }]], 'only the new graphic, with its own layer and cues');
  assert.deepEqual(d.seen.replaced, ['lib-N1']);
  assert.deepEqual([outcome.updated.map((g) => g.name), outcome.kept.map((g) => g.name)], [['N1'], ['N0']]);
  const said = describeSave(outcome).join('\n');
  assert.match(said, /New version, every cue with its values, layer and place kept:\n- "N1" -> /);
  assert.match(said, /Already this version, left as they were:\n- "N0" -> \S+ \(edited in the studio since\)/);
  assert.deepEqual(outcome.leftOut.map((s) => said.includes(s)), [true, true]);
  assert.match(outcome.leftOut.join('\n'), /2 cues of the rundown left out.*\n"N0" stays on layer 20, not 30/);
  assert.match(said, /"N1" has the new version in "Late show" too/);
  assert.match(said, /Nothing on air changed\. .*or at once when automatic updates are on/);

  // One that may not be updated stops the whole save before anything is sent.
  const blocked = await productionDeployment({ plan: planOf({ N0: { action: 'blocked', reason: 'edited' } }, { refused: '"N0" was edited in the studio since.' }) });
  t.after(() => blocked.server.close());
  const no = await savePackages(await productionWorld(t, blocked.origin), { bench: false, repeat: 'update', production: { name: 'News' } }, fakeBridge, () => undefined);
  assert.deepEqual([no.ok, no.reason, no.error], [false, 'refused', 'Not saved: "N0" was edited in the studio since.']);
  assert.deepEqual([blocked.seen.bodies.length, blocked.seen.replaced.length], [0, 0]);
});

test('an update answered by an earlier one to the same version is sent again, and the repeat of a save that never landed asks', async (t) => {
  const { savePackages } = await import('../dist/commands/save.js');
  let there = false;
  const plan = (body) => planOf(body.repeat ? { N0: { action: 'update', same: false } } : there ? { N0: { action: 'ask', same: true } } : {}, there && !body.repeat ? { refused: 'there already.' } : {})(body);
  const d = await productionDeployment({ plan, replays: true, refuse: 'no', landed: false });
  t.after(() => d.server.close());
  const inputs = await productionWorld(t, d.origin);
  const save = (extra = {}) => savePackages([inputs[0]], { bench: false, production: { name: 'News' }, ...extra }, fakeBridge, () => undefined);
  assert.equal((await save()).ok, false, 'refused, and kept in the journal');
  there = true;
  assert.equal((await save()).reason, 'already-there', 'another delivery put it there since');

  // Version 2 landed and its answer was lost; the production went on to version 3 and now goes back.
  d.known.lost = true;
  assert.equal((await save({ repeat: 'update' })).reason, 'unverified');
  d.known.lost = false;
  const back = await save({ repeat: 'update' });
  assert.equal(back.ok, true, back.error);
  assert.equal(new Set(d.seen.replaceOps).size, 2, 'a new operation writes it');
  assert.ok(d.seen.unedited.every(Boolean), 'an update is never written over a hand edit');
});

test('--update puts back a graphic that was taken out of the production, though the same save was sent before', async (t) => {
  const { savePackages } = await import('../dist/commands/save.js');
  const d = await productionDeployment({ plan: planOf(), replays: true });
  t.after(() => d.server.close());
  const inputs = await productionWorld(t, d.origin);
  const save = (extra = {}) => savePackages([inputs[0]], { bench: false, production: { name: 'News' }, ...extra }, fakeBridge, () => undefined);
  const first = await save();
  const again = await save({ repeat: 'update' });
  assert.deepEqual([again.ok, again.replayed], [true, false], 'a new delivery, not the first one answered again');
  assert.notEqual(again.operationId, first.operationId);
});

test('a package named after --plan, --update or --again is a package', () => {
  const a = parseArgs(['save', '--update', './a', '--again', 'no', '--plan', './b', '--json']);
  assert.deepEqual([a._, a.flags.update, a.flags.again, a.flags.plan], [['save', './a', './b'], true, 'no', true]);
});

test('a graphics-only key is told how to get a production; an older deployment that made none is not reported done', async (t) => {
  const { savePackages } = await import('../dist/commands/save.js');
  const message = 'This key may save graphics to the library but not make productions. Nothing was saved. Run `noacg login` again and allow productions, or save without a production to put the graphics in the library only.';
  const refusing = await productionDeployment({ refuse: message });
  t.after(() => refusing.server.close());
  let inputs = await productionWorld(t, refusing.origin);
  const refused = await savePackages(inputs, { bench: false, production: NEWS }, fakeBridge, () => undefined);
  assert.equal(refused.ok, false);
  assert.equal(refused.error, `Not saved: ${message}`, 'the deployment\'s own sentence, with no hint that contradicts it');

  const old = await productionDeployment({ old: true });
  t.after(() => old.server.close());
  inputs = await productionWorld(t, old.origin);
  const partial = await savePackages(inputs, { bench: false, production: NEWS }, fakeBridge, () => undefined);
  assert.equal(partial.ok, false);
  assert.equal(partial.reason, 'no-production');
  assert.equal(partial.graphics.length, 3, 'the graphics it did save are named');
  assert.match(partial.error, /made no production/);
  // The person reading the terminal gets every saved link too, not only `--json`.
  const { describeSave } = await import('../dist/commands/save.js');
  const said = describeSave(partial).join('\n');
  assert.match(said, /made no production/);
  for (const g of partial.graphics) assert.ok(said.includes(`"${g.name}" -> ${g.url}`), `the link of "${g.name}" is printed`);
});

test('the same graphics for the library and as a production are two deliveries; a cause reads as its own sentence', async (t) => {
  const { setFingerprint } = await import('../dist/operations.js');
  const docs = setDocs();
  const library = setFingerprint('https://noacg.test', 'k', docs);
  assert.notEqual(setFingerprint('https://noacg.test', 'k', docs, NEWS), library);
  assert.equal(setFingerprint('https://noacg.test', 'k', setDocs(), NEWS), setFingerprint('https://noacg.test', 'k', docs, NEWS), 'rebuilt, the same delivery');
  assert.notEqual(setFingerprint('https://noacg.test', 'k', docs, { ...NEWS, name: 'Late' }), setFingerprint('https://noacg.test', 'k', docs, NEWS));

  // Nothing listening: the cause ("fetch failed") ends with its full stop before what to do next.
  const { deliverSetAndConfirm } = await import('../dist/receipt.js');
  const { saveGraphicSet } = await import('../dist/auth.js');
  const closed = 'http://127.0.0.1:1';
  const lost = await deliverSetAndConfirm(closed, 'k', OP_A, [], () => saveGraphicSet(closed, 'k', setDocs(), OP_A), [0, 0]);
  assert.equal(lost.reason, 'unverified');
  assert.match(lost.error, /^Unconfirmed: fetch failed\. Run the same command again/);
});

test('save refuses --name with several packages before any browser', async () => {
  const dir = await tmpdir();
  for (const g of ['a', 'b']) {
    await fs.mkdir(path.join(dir, g), { recursive: true });
    await fs.writeFile(path.join(dir, g, 'graphic.html'), '<h1/>');
  }
  const closed = { NOACG_URL: 'http://127.0.0.1:1' };
  const named = await run(['save', path.join(dir, 'a'), path.join(dir, 'b'), '--name', 'Both', '--json'], closed);
  assert.equal(named.code, 2);
  assert.match(JSON.parse(named.stdout).error, /--name names one graphic/);
  // A bare --production would read as absent and save library-only: refused instead, as is a bare
  // --rundown, and a rundown without a production.
  for (const flag of ['--production', '--rundown']) {
    const bare = await run(['save', path.join(dir, 'a'), path.join(dir, 'b'), '--json', flag], closed);
    assert.equal(bare.code, 2, flag);
    assert.match(JSON.parse(bare.stdout).error, new RegExp(`${flag} needs a value`));
  }
  const stray = await run(['save', path.join(dir, 'a'), '--layer', '20,21', '--json'], closed);
  assert.equal(stray.code, 2);
  assert.match(JSON.parse(stray.stdout).error, /add --production/);
  // Several packages are a set, not stray words: with no key it is the ordinary no-login refusal.
  const set = await run(['save', path.join(dir, 'a'), path.join(dir, 'b'), '--json'], closed);
  assert.equal(set.code, 1);
  assert.equal(JSON.parse(set.stdout).reason, 'not-logged-in');
});

// ---------------------------------------------------------------- the shipped skill text
//
// The skill is the only thing standing between an agent and a graphic that carries its state in
// FIELDS instead of buttons. It is plain markdown with no compiler behind it, so what it promises
// is pinned here or nowhere.
//
// WHY THE GATES and not a spell-check of the whole file: authoring a machine was opened on
// 2026-08-27 on the condition of three gates (docs/CONTROL_PANEL_ROAD.md §9), and those gates ARE
// the safety model - there is no other check that an authored machine is one a human wanted.
// A rewrite that drops a gate from the text drops it from practice, silently, because nothing
// else names them. Rewording a gate is fine and should update this test deliberately; losing one
// should fail.

/** The shipped SKILL.md, LF-normalised: a Windows checkout hands it back with CRLF, and a match
 *  that only passes on one platform's checkout teaches people to ignore the test (build-skill.mjs
 *  compares the generated copies the same way, for the same reason). */
async function shippedSkill() {
  return (await fs.readFile(path.join(skillDir(), 'SKILL.md'), 'utf8')).replace(/\r\n/g, '\n');
}

test('the shipped skill names all three gates for an authored machine', async () => {
  const contract = (await readDoc('contract')).replace(/\r\n/g, '\n');
  const skill = await shippedSkill();

  // Pinned by the TOOL and the ACT each gate names, inside the gates section, and never by the
  // sentences around them. An early cut pinned the prose "the bench walks every operator arrow"
  // and would have locked that claim into CI while the bench was still doing less than it said -
  // it capped at eight distinct event names and never snapped back between them, so the accurate
  // rewrite had to be free to change those words. (It walks every arrow since 2026-09-15, which is
  // exactly the point: the sentence became true by someone fixing the bench, not by CI insisting
  // on it.) A pin on wording makes the next author choose between a true contract and a green
  // build, which is how a gate quietly becomes a slogan.
  const section = /### 5a\. The three gates\n([\s\S]*?)\n### /.exec(contract)?.[1];
  assert.ok(section, 'references/contract.md has no "5a. The three gates" section');

  const gates = [
    { name: 'validate, with its machine findings read', tokens: ['noacg validate', 'machine'] },
    { name: 'inspect, and SHOW the user the buttons', tokens: ['noacg inspect', 'SHOW the user the buttons'] },
    { name: 'the bench walking the operator arrows', tokens: ['bench', 'operator arrow'] },
  ];
  for (const gate of gates) {
    for (const token of gate.tokens) {
      assert.ok(section.includes(token), `the gate "${gate.name}" no longer names "${token}"`);
    }
  }

  // The loop is where an agent actually works, so the gates have to be STEPS, not a reference
  // it may never open. Gate 2 is the one with a human in it and the one a loop can silently
  // skip, so it is pinned by its own words.
  assert.match(skill, /MACHINE findings/i, 'the loop does not tell the agent to read the machine findings');
  assert.match(skill, /SHOW the user the buttons/, 'the loop does not tell the agent to show the user the buttons');
  assert.match(skill, /BENCH walk/i, 'the loop does not say the bench walks the arrows');
  assert.match(skill, /Read the printed BUTTONS against/i, 'step 4 lost its read-against-the-brief instruction');
});

test('the skill no longer calls an authored machine a later capability', async () => {
  // The sentence this replaces - "Authoring your own machine is a later capability." - was the
  // measured gap (docs/CONTROL_PANEL_ANY_GRAPHIC.md §2c): everything under it already worked, and
  // the skill was the only thing still saying no. If it comes back, the capability is closed
  // again no matter what the rest of the file says.
  for (const topic of ['contract', 'control']) {
    assert.doesNotMatch(await readDoc(topic), /later capability/i, `references/${topic}.md still defers authoring a machine`);
  }
  assert.doesNotMatch(await shippedSkill(), /later capability/i, 'SKILL.md still defers authoring a machine');
});

// ---------------------------------------------------------------- the look is the agent's (D1)
//
// Owner decision, 2026-10-02 (docs/work-specs/plugin-design-quality/spec.md, D1): by default the
// agent designs freely - no house look and no taste rules in the default skill. NoaCG's half is
// everything around the artwork: the contract, the package, the fields and behaviour, and how the
// graphic works from the control panel. Taste is two OPT-IN tools, a critique and a guidelines
// switch, and neither may cost a session that does not ask for it anything.
//
// So these pin three things that would otherwise drift quietly: the operator guidance stays in
// the default skill, house rules stay out of it, and the opt-in tools stay off and free.

/** The skill's sections, split on `## ` headings (LF-normalised by shippedSkill). */
function sectionsOf(text) {
  const sections = new Map();
  for (const part of text.split(/\n(?=## )/)) {
    const title = /^## (.*)/.exec(part)?.[1];
    if (title) sections.set(title, part);
  }
  return sections;
}

test('the default skill teaches fields and behaviour, with the worked patterns behind it', async () => {
  const skill = await shippedSkill();
  const section = [...sectionsOf(skill)].find(([title]) => /^Fields and behaviour/.test(title))?.[1];
  assert.ok(section, 'SKILL.md lost its "Fields and behaviour" section');
  // Each rule is pinned by the thing it tells the agent to DO, so a rewording stays free.
  const rules = [
    { name: 'live versus set once', pattern: /Live or set once/ },
    { name: 'a live press is a button with an adjust', pattern: /"adjust"/ },
    { name: 'set-once words are hidden word sources', pattern: /"ftype": "hidden"[\s\S]*noacg-data-source/ },
    { name: 'a counter is a number field', pattern: /counter is a number[\s\S]*`number` field/i },
    { name: 'a default is a safe sample or empty', pattern: /safe sample or empty/i },
    { name: 'the common behaviour patterns', pattern: /§5e/ },
  ];
  for (const rule of rules) assert.match(section, rule.pattern, `"Fields and behaviour" no longer teaches: ${rule.name}`);

  const contract = (await readDoc('contract')).replace(/\r\n/g, '\n');
  const patterns = /### 5e\. [^\n]*\n([\s\S]*?)\n## /.exec(contract)?.[1];
  assert.ok(patterns, 'references/contract.md has no §5e worked patterns');
  for (const [name, token] of [
    ['an optional line that collapses', 'collapses when its field is empty'],
    ['a state word from a hidden source', 'hidden word source'],
    ['a second state group', 'second state group'],
    ['a graphic ending its own timed state', "noacgDispatch('timerEnd')"],
    ['a timer arrow', '"trigger": "timer"'],
    ['a clock that runs on off air', 'keeps counting off air'],
    ['Out resetting every group', 'Out resets every state group'],
    ['an event working off air', 'works off air too'],
    ['an arrow from a state to itself', 'enters that state again'],
    ['a reload starting from nothing', 'starts the page from nothing'],
    ['an action in every state', 'press in every state'],
  ]) assert.ok(patterns.includes(token), `§5e lost its pattern for ${name} ("${token}")`);
});

// §5e says each pattern "ran in one package that validates clean". fixtures/contract-5e holds that
// package's hand-written parts: e2e/bridge.spec.ts builds the package from them on a fresh scaffold,
// validates it with the bench and presses each pattern in a browser. This test keeps the
// contract's code and those parts the same code, so a fix to one that misses the other fails here
// rather than teaching code nobody ran.
test('every code block in contract §5e is code the contract-5e fixture runs', async () => {
  const contract = (await readDoc('contract')).replace(/\r\n/g, '\n');
  const patterns = /### 5e\. [^\n]*\n([\s\S]*?)\n## /.exec(contract)?.[1];
  assert.ok(patterns, 'references/contract.md has no §5e worked patterns');
  const fixture = path.join(here, 'fixtures', 'contract-5e');
  const read = (file) => fs.readFile(path.join(fixture, file), 'utf8');
  const sources = { js: await read('parts.js'), css: await read('parts.css'), html: await read('parts.html') };
  const anim = JSON.parse(await read('machine.json'));
  const flat = (text) => text.replace(/\s+/g, ' ').trim();

  const blocks = [...patterns.matchAll(/```(\w+)\n([\s\S]*?)```/g)];
  assert.equal(blocks.length, 10, '§5e changed its number of code blocks: pin the new one in fixtures/contract-5e too');
  for (const [, lang, body] of blocks) {
    if (lang === 'jsonc') {
      // A machine group, compared as data.
      const group = JSON.parse(body);
      assert.ok(
        anim.machine.groups.some((g) => isDeepStrictEqual(g, group)),
        `§5e's "${group.id}" group is not the fixture's:\n${body}`,
      );
      continue;
    }
    // Code, line by line in order, whitespace aside. The fixture may hold a little more between two
    // lines (a comment, the timer markup between the two holders), never so much that a short line
    // like `}` is found somewhere else in the interpreter.
    const source = flat(sources[lang]);
    let from = -1;
    for (const line of body.split('\n').map(flat).filter(Boolean)) {
      const at = source.indexOf(line, Math.max(0, from));
      assert.ok(at >= 0 && (from < 0 || at - from <= 600), `§5e's ${lang} line is not in the fixture right after the line before it: ${line}`);
      from = at + line.length;
    }
  }
  // The inline pieces the prose names: the goal control and the Take reset call.
  const goal = /`(\{ "event": "goal"[^`]*\})`/.exec(patterns)?.[1];
  assert.ok(goal, '§5e lost its goal control');
  assert.ok(anim.machine.controls.some((c) => isDeepStrictEqual(c, JSON.parse(goal))), `the fixture has no control ${goal}`);
  const reset = /`"calls": (\[[^`]*\])`/.exec(patterns)?.[1];
  assert.ok(reset, '§5e lost the first waypoint\'s reset call');
  assert.deepEqual(anim.enterCalls, JSON.parse(reset));
});

test('the default skill names no house look: no palette, face, size or timing rule', async () => {
  const skill = await shippedSkill();
  // The opt-in section NAMES the guidelines' topics ("type, colour, placement and motion") - that
  // is a pointer, not a rule - so everything else is the default text the agent always reads.
  const defaults = [...sectionsOf(skill)].filter(([title]) => !/opt-in/i.test(title)).map(([, body]) => body).join('\n');
  const houseRules = [
    { name: 'a colour value', pattern: /#[0-9a-f]{3,8}\b/i },
    { name: 'a pixel size', pattern: /\b\d+\s?px\b/i },
    { name: 'a duration', pattern: /\b\d+(\.\d+)?\s?(-\s?\d+(\.\d+)?\s?)?(s|ms)\b(?!\w)/ },
    { name: 'a typeface', pattern: /\b(Inter|Playfair|Oswald|Montserrat|Roboto|Bebas|Helvetica|Arial)\b/ },
    { name: 'a house palette word', pattern: /\b(amber|navy|gold|volt)\b/i },
  ];
  for (const rule of houseRules) {
    assert.doesNotMatch(defaults, rule.pattern, `the default SKILL.md text carries ${rule.name} - taste belongs in the opt-in guidelines`);
  }
  // Nor a design pass in the loop: no intent step, no critique step, no guidelines read.
  const loop = sectionsOf(skill).get('The loop');
  assert.ok(loop, 'SKILL.md lost "The loop"');
  assert.doesNotMatch(loop, /critique|design-notes|design intent|guidelines/i, 'the default loop runs a design step nobody asked for');

  // The contract's frame section once carried "entrances 0.5-1.4 s", which made a gala agent cut
  // the slower build it wanted (docs/research/plugin-graphics-quality-2026-10-02). It keeps the
  // frame-rate rule and leaves the timing to the author.
  const frame = /## 6\. Frame, safety, legibility\n([\s\S]*?)\n## /.exec((await readDoc('contract')).replace(/\r\n/g, '\n'))?.[1];
  assert.ok(frame, 'references/contract.md has no "6. Frame, safety, legibility" section');
  assert.match(frame, /transform/, 'the frame section lost the frame-rate rule');
  assert.doesNotMatch(frame, /\d(\.\d+)?\s?-\s?\d(\.\d+)?\s?s\b/, 'the contract states a motion duration range again');
});

test('the opt-in tools exist, are off by default, and are reachable in both hosts', async () => {
  const skill = await shippedSkill();
  const optIn = [...sectionsOf(skill)].find(([title]) => /opt-in/i.test(title))?.[1];
  assert.ok(optIn, 'SKILL.md lost its opt-in section');
  assert.match(optIn, /OFF unless the user asks/, 'the opt-in section no longer says the tools are off by default');
  assert.match(optIn, /When none is on, do not open their files/, 'the default no longer keeps the opt-in files closed');
  // Sharing is never offered: only the user's own request switches it on (docs/AGENT_SAVE.md §8).
  assert.match(optIn, /Never offer it, mention it, suggest it or ask\s+about it otherwise/, 'the share tool may be offered');

  for (const [file, word] of [['critique.md', 'critique'], ['design-notes.md', 'guidelines'], ['share.md', 'share']]) {
    const text = (await fs.readFile(path.join(skillDir(), 'references', file), 'utf8')).replace(/\r\n/g, '\n');
    assert.match(text.split('\n')[0], /OPT-IN/, `references/${file} no longer says on its first line that it is opt-in`);
    assert.ok(optIn.includes(`references/${file}`), `the opt-in section no longer points at references/${file} (${word})`);
  }
  // Codex loads skills, not commands, so every switch must also work as words: a request, or a
  // line in the user's own project instructions (which both hosts load with no plugin cost).
  assert.match(optIn, /"critique my\s+graphic"/, 'the critique can no longer be asked for in plain words');
  assert.match(optIn, /`NoaCG design guidelines: on`/, 'the guidelines switch lost its project-instructions line');
  // Claude Code also gets them as flags on /noacg:graphic, which is the plugin's skill itself.
  assert.match(optIn, /--guidelines/, '/noacg:graphic lost its --guidelines switch');
  assert.match(optIn, /--critique/, '/noacg:graphic lost its --critique switch');
});

test('the plugin costs an unrelated session one short skill entry', async () => {
  // docs/AGENT_CLI.md "What a session pays": a skill's description sits in every session where
  // the plugin is enabled. The plugin keeps ONE skill and no command: the skill is named `graphic`,
  // so it is /noacg:graphic itself (Claude Code namespaces plugin skills). 0.10.1 listed a 483-
  // character skill and a 104-character command; raising the ceiling is a deliberate decision.
  const description = (text) => {
    const front = /^---\n([\s\S]*?)\n---/.exec(text.replace(/\r\n/g, '\n'))?.[1] ?? '';
    const folded = /description: >-\n((?: {2}.*\n?)+)/.exec(front)?.[1];
    return (folded ? folded.split('\n').map((line) => line.trim()).join(' ') : /description: (.*)/.exec(front)?.[1] ?? '').trim();
  };
  const plugin = path.join(here, '..', 'plugin');
  assert.deepEqual(await fs.readdir(path.join(plugin, 'skills')), ['noacg-graphic'], 'the plugin ships a second skill');
  await assert.rejects(fs.access(path.join(plugin, 'commands')), 'the plugin ships a command again: the skill is /noacg:graphic');
  const copy = await fs.readFile(path.join(plugin, 'skills', 'noacg-graphic', 'SKILL.md'), 'utf8');
  assert.match(copy, /^---\r?\nname: graphic\r?\n/, 'the plugin skill is no longer named graphic, so /noacg:graphic stops working');
  const skill = description(await shippedSkill());
  assert.ok(skill.length > 100 && skill.length <= 260, `the skill description is ${skill.length} characters (ceiling 260)`);
});

// ---------------------------------------------------------------- a re-derived steps count
// The SPX `steps` is derived from the machine's default path (`spxSteps`), and the bridge's
// normalize re-derives it (e2e/bridge.spec.ts pins that half in a real bridge). This half is what
// the AUTHOR sees: the number lives in their own html, so rewriting it has to be as visible as
// every other regeneration - in the summary, and on the file it changed. Before the re-sync an
// agent that grew a scaffold's path from two waypoints to three kept "steps": "1", validate was
// green, and the OGraf stepCount told a playout server there was no Continue to press.
test('a re-derived SPX steps count is reported, in the summary and on the html it rewrote', async (t) => {
  const { describeNormalize, regenerateInPlace } = await import('../dist/commands/validate.js');
  const dir = await tmpdir();
  const definition = (steps) => `<html><head><script id="spx-template-definition">window.SPXGCTemplateDefinition = { "steps": "${steps}", "DataFields": [] };</script></head><body></body></html>`;
  await fs.mkdir(path.join(dir, 'css'));
  await fs.mkdir(path.join(dir, 'js'));
  await fs.writeFile(path.join(dir, 'grown_path.html'), definition(1));
  await fs.writeFile(path.join(dir, 'css', 'template.css'), 'body{}');
  await fs.writeFile(path.join(dir, 'js', 'template.js'), 'var NOACG_ANIM = {};');
  const template = { name: 'grown_path', resolution: { width: 1920, height: 1080 } };
  const normalized = { converted: false, dataRegion: true, note: 'already data', stepsRewritten: { from: '1', to: '2' } };

  const summary = describeNormalize(normalized);
  for (const line of summary) t.diagnostic(line);
  assert.equal(summary.length, 1, 'a data-shaped region says nothing about its region, only about the count');
  assert.match(summary[0], /^Steps: .*to 2 \(the source said 1\).*default path/);
  assert.deepEqual(describeNormalize({ ...normalized, stepsRewritten: undefined }), [], 'no rewrite, no line');

  // What the bridge exports for the normalized template: the same sources, the definition derived.
  const zip = new JSZip();
  zip.file('grown_path/grown_path.html', definition(2));
  zip.file('grown_path/css/template.css', 'body{}');
  zip.file('grown_path/js/template.js', 'var NOACG_ANIM = {};');
  zip.file('grown_path/grown_path.ograf.json', JSON.stringify({ stepCount: 2 }));
  const bridge = { exportPackage: async () => zip.generateAsync({ type: 'uint8array' }) };
  const before = { 'grown_path.html': definition(1), 'css/template.css': 'body{}', 'js/template.js': 'var NOACG_ANIM = {};' };
  const { changes } = await regenerateInPlace(bridge, dir, template, { before, normalized });
  for (const c of changes) t.diagnostic(`changed: ${c}`);
  assert.deepEqual(changes, ['grown_path.html (SPX "steps" 1 -> 2, derived from the default path)']);
  assert.match(await fs.readFile(path.join(dir, 'grown_path.html'), 'utf8'), /"steps": "2"/);
});

test('`noacg docs recipe <id>` prints a recipe and refuses an unknown id with the list (agent-graphic-recipes AC-1)', async () => {
  const { recipeIds } = await import('../dist/commands/docs.js');
  const ids = await recipeIds();
  assert.ok(ids.includes('timer'), `the timer recipe ships: ${ids.join(', ')}`);
  const printed = JSON.parse((await run(['docs', 'recipe', 'timer', '--json'])).stdout);
  assert.equal(printed.ok, true);
  assert.equal(printed.text, await readDoc('recipe timer'));
  assert.match(printed.text, /^# Recipe: timer/);
  const unknown = await run(['docs', 'recipe', 'no-such-kind', '--json']);
  assert.equal(unknown.code, 2, 'an unknown recipe is a usage error');
  assert.match(JSON.parse(unknown.stdout).error, new RegExp(`Unknown recipe "no-such-kind"\\. Recipes: ${ids.join(', ')}`));
  assert.match(JSON.parse((await run(['docs', 'recipe', '--json'])).stdout).error, /Name a recipe\. Recipes: /);
  assert.match(JSON.parse((await run(['docs', 'recipe', 'timer', 'extra', '--json'])).stdout).error, /one recipe id/);
  assert.deepEqual(JSON.parse((await run(['docs', '--json'])).stdout).recipes, ids, 'the topic list names the recipes too');
});

test('every file or doc the printed docs name exists for a CLI user (issue #769)', async () => {
  const { readDoc, docTopics, recipeIds } = await import('../dist/commands/docs.js');
  const refs = (await fs.readdir(path.join(skillDir(), 'references'))).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''));
  const recipes = (await recipeIds()).map((id) => `recipe ${id}`);
  assert.ok(recipes.length, 'the skill ships at least one recipe (agent-graphic-recipes AC-1)');
  // The files of a graphic package and the user's own project instructions: things the reader has.
  const theirs = new Set(['FIELDS.md', 'README.md', 'GETTING-ON-AIR.md', 'CLAUDE.md', 'AGENTS.md']);
  for (const topic of [...new Set([...docTopics(), ...refs]), ...recipes]) {
    const text = await readDoc(topic);
    // A repository path is something only a NoaCG checkout has.
    for (const m of text.matchAll(/(?<![\w./-])(?:src|docs|scripts|cli|e2e|benchmarks|public)\/[\w./-]+/g)) {
      assert.fail(`noacg docs ${topic} names ${m[0]}, which only the NoaCG repository has`);
    }
    // A Markdown file named by path: the skill's own references print as `noacg docs <name>`.
    for (const m of text.matchAll(/[\w./-]*\.md\b/g)) {
      assert.ok(theirs.has(m[0]), `noacg docs ${topic} names ${m[0]}, a file a CLI user does not have`);
    }
    if (topic === 'contract') assert.match(text, /<!-- now-playing\.html -->/, 'a comment inside an example is part of it');
    for (const m of text.matchAll(/`noacg docs ((?:recipe )?[a-z-]+)`/g)) {
      await assert.doesNotReject(readDoc(m[1]), `noacg docs ${topic} points at noacg docs ${m[1]}, which does not print`);
    }
  }
});

test('docs skill prints the procedure without its front matter, for a session with no plugin', async () => {
  const { readDoc, docTopics } = await import('../dist/commands/docs.js');
  assert.ok(docTopics().includes('skill'));
  const text = await readDoc('skill');
  assert.match(text, /^# Make a NoaCG graphic\r?\n/);
  // The references it names print too, though only the main ones are listed; nothing else does.
  assert.match(await readDoc('setup'), /^# Local toolkit setup/);
  await assert.rejects(readDoc('../SKILL'), /Unknown topic/);
  await assert.rejects(readDoc('nonexistent'), /Unknown topic/);
  // The delivery rules the Downloads prompt relies on: one save, the same command again, pending Install.
  assert.match(text, /save them ALL in ONE\s+command/);
  assert.match(text, /Run the SAME\s+command again/);
  assert.match(text, /pending Install/);
});

// AC-9 (docs/work-specs/pinned-live-controls/spec.md): the derived panel as PREP and LIVE, and the
// validate finding that fires only on a declared live operation left unmet. Both rules live in the
// app's src (the bridge runs them), read here directly: Node strips the types.
const { livePanel } = await import('../../src/control/livePanel.ts');
const { clearedButNeverStarted, missingLiveControls, teamNamesOnButtons } = await import('../../src/validation/liveControlsCheck.ts');
const { describeInspection } = await import('../dist/commands/inspect.js');

const select = (key, label, values) => ({ key, label, kind: 'select', defaultValue: values[0], options: values.map((v) => ({ label: v, value: v })) });
const inspection = (descriptors, buttons, pathEvents) => ({
  descriptors,
  buttons,
  stateGroups: [],
  steps: { count: 2, stepped: true },
  panel: livePanel(descriptors, buttons, new Set(pathEvents)),
  notes: [],
});

test('inspect prints the panel as LIVE and PREP: a pick group as its options, a number with its stepper', () => {
  const descriptors = [
    { key: 'f0', label: 'Question', kind: 'text', defaultValue: '' },
    select('f1', 'Answers shown', ['2', '3', '4']),
    select('f2', 'Selected answer', ['A', 'B', 'C', 'D']),
    select('f3', 'Correct answer', ['A', 'B', 'C', 'D']),
    { key: 'f4', label: 'Score', kind: 'number', defaultValue: 0 },
  ];
  // `judge` is on the default path, so its Correct answer stays preparation, never a pick.
  const buttons = [
    { event: 'select', label: 'Select answer', payload: ['f2'] },
    { event: 'judge', label: 'Reveal correct', payload: ['f3'] },
  ];
  const text = describeInspection(inspection(descriptors, buttons, ['judge']));
  assert.ok(
    text.includes('LIVE\n  Select answer: A | B | C | D\n  Reveal correct\n  Score -/+\nPREP\n  Question, Answers shown, Correct answer, Score'),
    text,
  );
  assert.ok(!text.includes('Advice:'), 'a panel with live controls carries no advice');
});

test('inspect says what each button does in field labels, and marks one that cannot be undone (#769)', () => {
  const descriptors = [
    { key: 'f1', label: 'Points 1', kind: 'number', defaultValue: 0 },
    { key: 'f3', label: 'Points 2', kind: 'number', defaultValue: 0 },
    { key: 'f15', label: 'Correct', kind: 'text', defaultValue: '' },
    { key: 'f7', label: 'Songs', kind: 'lines', defaultValue: '' },
  ];
  const buttons = [
    { event: 'plus1', label: '+1', section: 'Panelist 1', adjust: { f1: 1 } },
    { event: 'newGame', label: 'New game', section: 'Game', payload: ['f1', 'f3'], set: { f1: '0', f3: '0' }, destructive: true },
    { event: 'reveal', label: 'Reveal performer', section: 'Song', payload: ['f15'] },
    { event: 'queue', label: 'Queue', add: { f7: 'f15' } },
    { event: 'hidden', label: 'Mark', payload: ['f9'] },
  ];
  const text = describeInspection(inspection(descriptors, buttons, []));
  const row = (event) => text.split('\n').find((l) => l.startsWith(`${event} `))?.replace(/ +/g, ' ');
  assert.ok(text.includes('event '), text);
  assert.equal(row('plus1'), 'plus1 +1 Panelist 1 Points 1 +1');
  assert.equal(row('newGame'), 'newGame New game Game DESTRUCTIVE: Points 1 to 0, Points 2 to 0');
  assert.equal(row('reveal'), 'reveal Reveal performer Song carries Correct');
  assert.equal(row('queue'), 'queue Queue Actions Correct into Songs');
  assert.equal(row('hidden'), 'hidden Mark Actions carries f9', 'a field with no label is named, never dropped');
  assert.ok(!/\bf15\b/.test(text.split('Buttons')[1].split('Steps')[0]), 'a labelled field is never shown by its id');
});

test('inspect advises once when LIVE holds nothing but the transport verbs', () => {
  const text = describeInspection(inspection([{ key: 'f0', label: 'Question', kind: 'text', defaultValue: '' }, select('f1', 'Answers shown', ['2', '3', '4'])], [], []));
  assert.ok(text.includes('LIVE\n  Take / Update / Next / Out only\nPREP\n  Question, Answers shown'), text);
  assert.equal(text.split('\n').filter((l) => l.startsWith('Advice:')).length, 1, text);
});

test('inspect prints what a production can adjust, and an older bridge that says nothing prints nothing', () => {
  const text = describeInspection({ ...inspection([], [], []), adjustable: 'place and size, typeface, accent colour' });
  assert.equal(text.split('\n').filter((l) => l === 'Adjustable: place and size, typeface, accent colour').length, 1, text);
  assert.ok(!describeInspection(inspection([], [], [])).includes('Adjustable:'));
});

// #3430: which Interaction pickers a graphic fits, from the product's own matcher (src/control/
// interactionFit.ts, which the bridge runs), and why not where it nearly fits.
await import('../../scripts/lib/tsResolve.mjs');
const { interactionFit } = await import('../../src/control/interactionFit.ts');
const { describeInteraction } = await import('../dist/commands/inspect.js');
const titled = (...titles) => titles.map((title, i) => ({ field: `f${i}`, title }));
const fitLines = (...titles) => describeInspection({ ...inspection([], [], []), interaction: interactionFit(titled(...titles)) }).split('\n').filter((l) => /^(Interaction|Not )/.test(l));

test('inspect says which Interaction pickers a graphic fits, and the missing title of a near miss (#3430)', () => {
  assert.deepEqual(fitLines('Question', 'Options', 'Vote count', 'Vote status'), ['Interaction fits: Results'], 'a vote board');
  assert.deepEqual(fitLines('Instructions', 'Join link'), ['Interaction fits: Join card'], 'a join card');
  assert.deepEqual(fitLines('Question', 'Options', 'Join link'), ['Interaction fits: Results, Join card']);
  assert.deepEqual(fitLines('Name', 'Role'), ['Interaction fits: none'], 'a graphic no picker offers');
  assert.deepEqual(
    fitLines('Fråga', 'Options', 'Röster'),
    ['Interaction fits: none', 'Not Results: no field titled Question', 'Interaction finds fields by their English titles, whatever language is on air (noacg docs contract).'],
    'a vote board with its question titled in Swedish',
  );
  assert.ok(!describeInspection(inspection([], [], [])).includes('Interaction'), 'an older bridge that says nothing prints nothing');
  assert.deepEqual(fitLines('Question', 'Answer A', 'Correct answer'), ['Interaction fits: none'], 'a quiz board is no near miss');
  assert.deepEqual(describeInteraction({ fits: [], near: [{ picker: 'Word cloud', missing: ['Words'] }] })[1], 'Not Word cloud: no field titled Words');
});

const arrow = (event) => ({ from: 'a', to: 'b', trigger: 'operator', event });
const machine = (events, controls) => ({ groups: [{ id: 'main', initial: 'off', defaultPath: ['a', 'b'], states: [], transitions: events.map(arrow) }], ...(controls ? { controls } : {}) });
const live = (m, fields) => missingLiveControls(m, new Set(fields)).map((i) => `${i.rule}: ${i.message}`);

test('validate flags an operator arrow with no controls entry as controls-missing-live', () => {
  const found = live(machine(['reveal', 'next']), ['f0']);
  assert.equal(found.length, 1, found.join('\n'));
  assert.match(found[0], /^controls-missing-live: .*"reveal"/);
});

test('validate flags a set or adjust naming a field the graphic does not have', () => {
  const found = live(machine(['reset', 'goal'], [{ event: 'reset', set: { f9: '0' } }, { event: 'goal', adjust: { f8: 1 } }]), ['f0']);
  assert.deepEqual(found, [
    'controls-missing-live: Machine controls: "reset" sets "f9", but no field has that id.',
    'controls-missing-live: Machine controls: "goal" adjusts "f8", but no field has that id.',
  ]);
});

test('validate never flags a prep field for having no control: Answers shown, a clock duration, a stepped number', () => {
  // A quiz show: Answers shown is a few-option field typed before air.
  assert.deepEqual(live(machine(['judge'], [{ event: 'judge', label: 'Reveal correct', payload: ['f3'] }]), ['f0', 'f1', 'f3']), []);
  // A clock: the duration is set once; Pause and Resume are its declared controls.
  assert.deepEqual(live(machine(['pause', 'resume'], [{ event: 'pause' }, { event: 'resume' }]), ['f0', 'f2']), []);
  // A score with no +1 control: its number already has the derived stepper.
  assert.deepEqual(live(machine([]), ['f0', 'f4']), []);
});

test('validate says when the buttons name the teams in more than one way, or by the name typed now', () => {
  const text = (field, title, value) => ({ field, title, value, ftype: 'textfield' });
  const teams = [text('f0', 'Home team', 'Kettula Foxes'), text('f1', 'Away team', 'Rantasuo Icebreakers'), text('f2', 'Status', 'Final')];
  const found = (labels, fields = teams) => teamNamesOnButtons(machine([], labels.map((label) => ({ event: 'x', label }))), fields).map((i) => i.message);
  // As one set of buttons came out: two words for the same empty field, and a short name written out.
  const [mixed, ...more] = found(['Goal {f0|A}', 'Goal {f1|B}', '-1 {f0|Home}', '-1 {f1|Away}', 'Clear KET 1', 'Clear RAN 1']);
  assert.equal(more.length, 0);
  assert.match(mixed, /in 3 ways: "Goal A", "-1 Home", "Clear KET 1"/);
  assert.match(found(['Goal Kettula Foxes', 'Goal Rantasuo Icebreakers'])[0], /^The button "Goal Kettula Foxes" names a team by the name typed now/);
  // One way, only one side, or words that name no team.
  for (const labels of [['Goal {f0|A}', 'Goal {f1|B}', '-1 {f0|A}', '-1 {f1|B}', 'Clear {f0|A} 1'], ['Home +1', 'Away +1', 'Plan A'], ['Final', 'Interval', 'Reset KET'], []]) {
    assert.deepEqual(found(labels), [], labels.join());
  }
  // Letters that stand for answers are no teams.
  assert.deepEqual(found(['Lock A', 'Lock B', 'Home +1', 'Away +1'], [...teams, text('f5', 'Answer A', 'Oslo')]), []);
});

test('validate says when a button clears something timed and only typing starts it', () => {
  const fields = [{ field: 'f6', title: 'Penalty 1: number', value: '', ftype: 'number' }, { field: 'f7', title: 'Penalty 1: time left', value: '2:00', ftype: 'textfield' }];
  const found = (...controls) => clearedButNeverStarted(machine([], controls), fields).map((i) => i.message);
  const clear = { event: 'clear', label: 'Clear 1', set: { f6: '', f7: '2:00' } };
  assert.match(found(clear)[0], /"Clear 1" clears "Penalty 1: number" and its time, but no button starts it/);
  assert.deepEqual(found(clear, { event: 'penalty', label: 'Penalty 1', payload: ['f6'], set: { f7: '2:00' } }), []);
  // A text without a time of its own comes back whenever it is typed again.
  assert.deepEqual(found({ event: 'clear', set: { f6: '' } }), []);
  assert.deepEqual(found({ event: 'reset', set: { f7: '20:00' } }), []);
});

test('scaffold --svg prints each mapping box as bound, filled with its reason, or the name that would fill it', () => {
  const lines = mappingLines({
    behaviour: 'quiz',
    empty: 2,
    spare: 1,
    filled: 1,
    boxes: [
      { role: 'Answer', row: 'A', layer: 'Answer A' },
      { role: 'wrong', row: 'A', layer: 'Layer 9', filledBecause: 'the red drawing on row A' },
      { role: 'selected', row: 'B', layer: null, nameIt: 'Selected B' },
      { role: 'Locked in', layer: null },
    ],
  });
  assert.deepEqual(lines, [
    'Answer A <- "Answer A"',
    'Wrong A <- "Layer 9" (filled: the red drawing on row A)',
    'Selected B: empty - name a layer "Selected B"',
    'Locked in: empty',
  ]);
});

test('scaffold --svg reads the artwork file into the request, and refuses a second source or a missing file', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-svg-'));
  const file = path.join(dir, 'board.svg');
  const markup = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text id="Question">Q</text></svg>';
  await fs.writeFile(file, markup);
  assert.deepEqual(scaffoldRequestFrom(parseArgs(['--svg', file, '--name', 'Board', '--zone', 'bottom-left'])), {
    svg: markup,
    fileName: 'board.svg',
    name: 'Board',
    style: { zone: 'bottom-left' },
  });
  // --fill asks the mapping step's Fill them in; it means nothing without artwork.
  assert.deepEqual(scaffoldRequestFrom(parseArgs(['--svg', file, '--fill', '--out', 'x'])), { svg: markup, fileName: 'board.svg', fill: true });
  assert.throws(() => scaffoldRequestFrom(parseArgs(['--fields', 'A:text', '--fill'])), /--fill belongs to --svg/);
  // --as says what the artwork is; it means nothing without artwork either.
  assert.deepEqual(scaffoldRequestFrom(parseArgs(['--svg', file, '--as', 'vote', '--out', 'x'])), { svg: markup, fileName: 'board.svg', as: 'vote' });
  assert.throws(() => scaffoldRequestFrom(parseArgs(['--fields', 'A:text', '--as', 'vote'])), /--as belongs to --svg/);
  assert.throws(() => scaffoldRequestFrom(parseArgs(['--svg', file, '--type', 'scoreboard'])), UsageError);
  assert.throws(() => scaffoldRequestFrom(parseArgs(['--svg', file, '--set', 'question=Hi'])), UsageError);
  assert.throws(() => scaffoldRequestFrom(parseArgs(['--svg', path.join(dir, 'missing.svg')])), /cannot read/);
  await fs.rm(dir, { recursive: true, force: true });
});


// ---------------------------------------------------------------- the futsal cold-start trial (#769)

test('every reference the skill ships is a `noacg docs` topic, and --help lists them all (#769)', async () => {
  // The skill sends its reader to `noacg docs setup` and `noacg docs hand-in`; --help listed
  // neither, so a fresh agent took them for topics that did not exist.
  const files = (await fs.readdir(path.join(skillDir(), 'references'))).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
  const { docTopics } = await import('../dist/commands/docs.js');
  assert.deepEqual([...docTopics()].sort(), ['skill', ...files].sort());
  const help = await run(['docs', '--help']);
  const listed = /docs \[([^\]]+)\]/.exec(help.stdout)?.[1].split('|') ?? [];
  assert.deepEqual([...listed].sort(), [...docTopics()].sort());
  const topics = await run(['docs']);
  for (const t of files) assert.match(topics.stdout, new RegExp(`\\b${t}\\b`), `noacg docs should list ${t}`);
});

test('--at wants a unit: a bare number is refused, not read as milliseconds (#769)', async () => {
  // A trial agent wrote `--at 75` meaning seconds and got a frame 75 ms after the press; another
  // wrote `--at 0.5` and got 20 ms. Agents have meant both units, so neither guess is safe.
  const { parseDuration } = await import('../dist/screenshot.js');
  assert.equal(parseDuration('1.5s', '--at'), 1500);
  assert.equal(parseDuration('800ms', '--at'), 800);
  assert.equal(parseDuration('1:15', '--at'), 75_000);
  assert.equal(parseDuration('0', '--at'), 0);
  for (const bare of ['75', '0.5', '1200']) {
    assert.throws(() => parseDuration(bare, '--at'), (e) => e instanceof UsageError && new RegExp(`${bare.replace('.', '\\.')}s or ${bare.replace('.', '\\.')}ms`).test(e.message), bare);
  }
  const shot = await run(['screenshot', '--help']);
  assert.match(shot.stdout, /--at is how long after the last one: 1\.5s, 800ms/);
});

test('a reader that closes stdout early ends the command quietly, not with an EPIPE stack (#769)', async () => {
  // `noacg validate ./g | head -2` crashed with an unhandled EPIPE and stopped mid-run.
  const child = spawn(process.execPath, [cli, 'docs', 'contract'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NOACG_URL: 'http://127.0.0.1:1' } });
  child.stdout.destroy();
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(stderr, '');
  assert.equal(code, 0);
  // `2>&1 | head` closes stderr too: a refusal written there must not crash either.
  const both = spawn(process.execPath, [cli, 'docs', 'no-such-topic'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NOACG_URL: 'http://127.0.0.1:1' } });
  both.stdout.destroy();
  both.stderr.destroy();
  assert.equal(await new Promise((resolve) => both.on('close', resolve)), 2, 'the usage error keeps its exit code, with no crash');
});

test('--fields: a comma inside a value is written \\, and a split that may be one is named (#769)', () => {
  // "Role:text=Urban Economist, Northfield University" made a fifth field titled "Northfield
  // University" and printed success.
  const spec = 'Name:text=Sam Reyes,Role:text=Urban Economist\\, Northfield University,Photo:image';
  assert.deepEqual(parseFieldList(spec).map((f) => [f.label, f.value]), [['Name', 'Sam Reyes'], ['Role', 'Urban Economist, Northfield University'], ['Photo', undefined]]);
  assert.deepEqual(fieldListNotes(spec), []);
  const [note] = fieldListNotes('Role:text=Urban Economist, Northfield University,Photo:image');
  assert.match(note, /"Northfield University" is a new text field\. If it belongs to Role's value \("Urban Economist, Northfield University"\), write the comma as \\,/);
  // The documented kindless shorthand still makes a field, and one with its own value is no split.
  assert.deepEqual(parseFieldList('Artist:text=Anna, Song').map((f) => f.label), ['Artist', 'Song']);
  assert.deepEqual(fieldListNotes('Artist:text=Anna,Song=Hello'), []);
});

test('--background takes the light and busy grounds coverage names its frames by (#769)', async () => {
  const { BUSY_PLATE, LIGHT_PLATE, resolveBackground } = await import('../dist/screenshot.js');
  assert.equal(await resolveBackground('light'), LIGHT_PLATE);
  assert.equal(await resolveBackground('busy'), BUSY_PLATE);
  const shot = await run(['screenshot', '--help']);
  assert.match(shot.stdout, /--background transparent\|checker\|video\|light\|busy\|/);
});

test('the skill says when the stress frame uses a long real name, not that it always does (#769)', async () => {
  // A guest field whose default was already long got its own words doubled, and the agent, told
  // the long name would be there, did not test it.
  const skill = (await readDoc('skill')).replace(/\s+/g, ' ');
  assert.match(skill, /when its doubled default is still shorter than that name/);
});

test('validate names the line behind an engine requirement, not only the engines (#769)', async () => {
  // "Needs a browser engine of Chromium 87 or newer" left the agent guessing that `inset` raised it.
  const { describeValidation } = await import('../dist/commands/validate.js');
  const inset = { feature: { label: 'inset', since: 87, where: 'css' }, line: 42, source: 'inset: 0;' };
  const text = describeValidation({
    ok: true,
    merged: { errors: [], warnings: [] },
    text: '',
    readiness: [],
    unclaimed: [],
    benchSkipped: null,
    engineHeadline: 'Needs a browser engine of Chromium 87 or newer - CasparCG 2.3.x will not render it as designed.',
    engines: [
      { engine: { label: 'CasparCG 2.3.x' }, verdict: 'degraded', missing: [inset] },
      { engine: { label: 'CasparCG 2.2' }, verdict: 'degraded', missing: [inset] },
      { engine: { label: 'OBS' }, verdict: 'fine', missing: [] },
    ],
  });
  const why = text.split('\n').filter((l) => l.includes('inset'));
  assert.deepEqual(why, ['           inset (Chromium 87) in the CSS: inset: 0;'], 'each cause once, under the headline');
});

test('validate says how much text each line takes, and nothing where the deployment does not measure it', async () => {
  const { describeValidation } = await import('../dist/commands/validate.js');
  const base = { ok: true, merged: { errors: [], warnings: [] }, text: '', readiness: [], unclaimed: [], benchSkipped: null, engineHeadline: '', engines: [] };
  const lines = describeValidation({ ...base, textRoomLines: ['Name: 120 characters or more', 'Title: up to about 24 characters'] }).split('\n');
  assert.deepEqual(lines.filter((l) => l.includes('characters')), ['Text:      Name: 120 characters or more', '           Title: up to about 24 characters']);
  assert.doesNotMatch(describeValidation(base), /Text:/);
});

test('save --replace sends one new version to its own door, says where it shows, and never falls back to a copy (#3432)', async (t) => {
  const { savePackages, describeSave, saveArgsProblem } = await import('../dist/commands/save.js');
  const GRAPHIC = '2d9e5f60-7182-4c93-8db4-c5d6e7f8091a';
  const seen = [];
  let mode = 'ok';
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ path: req.url, op: req.headers['x-noacg-operation'], body: body ? JSON.parse(body) : null });
      const answer = (status, payload) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)); };
      if (mode === 'absent') return answer(404, { error: { code: 'not_found', message: 'Not found' } });
      if (mode === 'lost-then-busy') {
        if (seen.filter((s) => s.op === req.headers['x-noacg-operation']).length === 1) return req.socket.destroy();
        return answer(429, { error: { code: 'rate_limited', message: 'Too many saves - slow down.' } });
      }
      if (mode === 'foreign') return answer(400, { error: { code: 'invalid', message: 'No graphic in your library has that id: it is another account\'s, deleted, or not a graphic. Save without --replace for a new graphic. Nothing was saved.' } });
      const replayed = seen.filter((s) => s.op === req.headers['x-noacg-operation']).length > 1;
      return answer(replayed ? 200 : 201, {
        operationId: req.headers['x-noacg-operation'], replayed,
        graphic: { id: GRAPHIC, name: 'Strap', url: `https://noacg.test/app#/graphic/${GRAPHIC}` },
        productions: [{ id: 'p1', name: 'Evening', url: 'https://noacg.test/app#/production/p1' }],
        dropped: ['f1'],
      });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const inputs = await productionWorld(t, `http://127.0.0.1:${server.address().port}`);

  const outcome = await savePackages([inputs[0]], { bench: false, replace: GRAPHIC }, fakeBridge, () => undefined);
  assert.equal(outcome.ok, true, outcome.error);
  assert.equal(outcome.id, GRAPHIC);
  assert.deepEqual(outcome.replaced.productions.map((p) => p.name), ['Evening']);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].path, '/api/me/graphic-replace');
  assert.equal(seen[0].body.replace, GRAPHIC);
  assert.equal(seen[0].body.graphic.template.name, 'N0');
  const text = describeSave(outcome).join('\n');
  assert.match(text, /Saved a new version of "Strap" - the same graphic, no new copy:/);
  assert.match(text, /- production "Evening" -> https:\/\/noacg\.test\/app#\/production\/p1/);
  assert.match(text, /Nothing on air changed\. The outputs show the new version when the production is next published/);
  assert.match(text, /The new version has no field "f1": values cues hold for it no longer show\./);
  assert.ok(!/[–—]/.test(text), 'no dashes');

  // Landed, so the same content later is a new version under a new operation (an undo to it), never
  // a replay of the first.
  const again = await savePackages([inputs[0]], { bench: false, replace: GRAPHIC }, fakeBridge, () => undefined);
  assert.equal(again.ok, true);
  assert.equal(again.replayed, false);
  assert.notEqual(seen[1].op, seen[0].op);

  // A deployment without the door: refused, and no plain save was tried in its place.
  mode = 'absent';
  const absent = await savePackages([inputs[1]], { bench: false, replace: GRAPHIC }, fakeBridge, () => undefined);
  assert.equal(absent.ok, false);
  assert.equal(absent.reason, 'no-replace');
  assert.match(absent.error, /cannot save a new version of a graphic yet\. Nothing was saved, and no copy was made\./);
  assert.ok(seen.every((s) => s.path === '/api/me/graphic-replace'), 'never the save or set door');

  mode = 'foreign';
  const foreign = await savePackages([inputs[2]], { bench: false, replace: GRAPHIC }, fakeBridge, () => undefined);
  assert.equal(foreign.reason, 'refused');
  assert.match(foreign.error, /No graphic in your library has that id/);

  // An answer lost, then a rate limit on the resend: unconfirmed, and the operation is kept, so the
  // same command again resends under it rather than applying the version a second time.
  mode = 'lost-then-busy';
  const before = seen.length;
  const busy = await savePackages([inputs[2]], { bench: false, replace: GRAPHIC }, fakeBridge, () => undefined);
  assert.equal(busy.reason, 'unverified');
  assert.match(busy.error, /may have landed.*Run the same command again: it resumes operation/);
  mode = 'ok';
  await savePackages([inputs[2]], { bench: false, replace: GRAPHIC }, fakeBridge, () => undefined);
  assert.equal(seen[seen.length - 1].op, seen[before].op, 'the kept operation is resent');

  // Usage: one graphic, an id, no production, name or folder.
  assert.match(saveArgsProblem(['a', 'b'], { replace: GRAPHIC }), /give one package/);
  assert.match(saveArgsProblem(['a'], { replace: 'Strap' }), /needs the id/);
  assert.match(saveArgsProblem(['a'], { replace: GRAPHIC, production: { name: 'Evening' } }), /does not take --production/);
  assert.match(saveArgsProblem(['a'], { replace: GRAPHIC, folder: 'x' }), /leave out --name and --folder/);
  assert.equal(saveArgsProblem(['a'], { replace: GRAPHIC }), null);

  // The MCP tool's "replace" goes through the same savePackages and door, and answers the same text (#3459).
  const { save: mcpSave } = await import('../dist/mcp.js');
  const sent = seen.length;
  // The tool also prints each validation report, so this bridge answers a whole one.
  const reporting = { ...fakeBridge, validate: async () => ({ ok: true, merged: { errors: [], warnings: [] }, text: '', readiness: [], unclaimed: [], benchSkipped: null, engines: [], engineHeadline: 'Fine everywhere.' }) };
  const viaMcp = await mcpSave({ command: 'save', path: inputs[0], replace: GRAPHIC, bench: false }, async () => reporting);
  assert.notEqual(viaMcp.isError, true, viaMcp.content[0].text);
  assert.equal(seen.length, sent + 1);
  assert.equal(seen[sent].path, '/api/me/graphic-replace');
  assert.equal(seen[sent].body.replace, GRAPHIC);
  assert.match(viaMcp.content.at(-1).text, /Saved a new version of "Strap" - the same graphic, no new copy:/);
  assert.match(viaMcp.content.at(-1).text, /- production "Evening" -> https:\/\/noacg\.test\/app#\/production\/p1/);
});

test('screenshot --help names every op --event takes, not only presses (#769)', async () => {
  // The help said "--event runs operator presses", so an agent checking that an update moves its
  // bars found `--event "f1=..."` only by guessing from coverage.json.
  const shot = await run(['screenshot', '--help']);
  const text = shot.stdout.replace(/\s+/g, ' ');
  for (const op of ['take', 'next', 'out', 'field=value', 'wait:<time>']) assert.ok(text.includes(op), `--help does not name ${op}`);
});

test('coverage --help says what the --stress file holds (#769)', async () => {
  // The format was only in the error a wrong file drew.
  const cov = await run(['coverage', '--help']);
  assert.match(cov.stdout.replace(/\s+/g, ' '), /--stress .*JSON object of field id = value/);
});

test('scaffold names the type it was asked for, not its SPX category (#769)', () => {
  // `scaffold --type live-poll` printed `Scaffolded "Snack poll" (poll)`.
  const template = { name: 'Snack poll', type: 'poll' };
  assert.match(scaffoldedLine('live-poll', template, '/x'), /^Scaffolded "Snack poll" \(live-poll\) into /);
  assert.match(scaffoldedLine(undefined, template, '/x'), /^Scaffolded "Snack poll" into /);
});

test('the skill says the stress frame widens number fields, and what it does to list lines (#769)', async () => {
  // "widens every number" read as covering the numbers inside a list line ("Popcorn | 42"),
  // which the stress frame doubled as text until #3581; now they get a digit more.
  const skill = (await readDoc('skill')).replace(/\s+/g, ' ');
  assert.match(skill, /widens every number field/);
  assert.match(skill, /doubles a list line's last cell \(a number there gets a digit more/);
});

// ── Folders and pins handed over with the rundown (show-control-surfaces AC-6) ─────────────────

/** A rundown over N0..N2 with two folders and three pins, as the --rundown file and the MCP take it. */
const HANDOVER = {
  cues: [{ graphic: 'N0', label: 'Host' }, { graphic: 'N1', label: 'Sponsor' }, { graphic: 'N0', label: 'Guest' }, { graphic: 'N2', label: 'Halftime' }],
  folders: [{ name: 'Straps', cues: ['Host', 'Guest'] }, { name: 'Breaks', cues: ['Sponsor', 'Halftime'], mode: 'together' }],
  pins: [{ cue: 'Sponsor' }, { folder: 'Breaks' }, { cue: 'Halftime' }],
};
const withPin = (pin) => ({ ...HANDOVER, pins: [pin] });
const SAVE_BRIDGE = fakeBridge;
const SHARED = { cues: [{ graphic: 'N0', label: 'Sponsor' }, { graphic: 'N1', label: 'Sponsor' }], pins: [{ cue: 'Sponsor' }] };

test('save hands folders and pins over with a new production, and refuses one naming a missing or shared label before sending', async (t) => {
  const { savePackages, saveArgsProblem } = await import('../dist/commands/save.js');
  const d = await productionDeployment();
  t.after(() => d.server.close());
  const inputs = await productionWorld(t, d.origin);
  const outcome = await savePackages(inputs, { bench: false, production: { name: 'Match night', ...HANDOVER } }, fakeBridge, () => undefined);
  assert.equal(outcome.ok, true, outcome.error);
  assert.deepEqual(d.seen.bodies[0].production, { name: 'Match night', ...HANDOVER });

  const missing = await savePackages(inputs, { bench: false, production: { name: 'Match night', ...withPin({ cue: 'Weather' }) } }, fakeBridge, () => undefined);
  assert.equal(missing.ok, false);
  assert.equal(missing.error, 'Not saved - A pin names the cue "Weather", and no cue is labelled that.');
  const shared = await savePackages(inputs, { bench: false, production: { name: 'Match night', ...SHARED } }, fakeBridge, () => undefined);
  assert.equal(shared.ok, false);
  assert.match(shared.error, /names the cue "Sponsor", which 2 cues share: row 1 \(N0\) and row 2 \(N1\)/);
  assert.equal(d.seen.bodies.length, 1, 'neither refusal sent anything');

  // A production saved without them is sent exactly as before.
  await savePackages(inputs, { bench: false, production: NEWS }, fakeBridge, () => undefined);
  assert.deepEqual(d.seen.bodies[1].production, NEWS);
  // --first adds to an existing production, which keeps its own folders and pins.
  assert.match(saveArgsProblem(['a'], { production: { name: 'News', first: true, ...HANDOVER } }), /Folders and pins come with a new production/);
});

/** `makePack` over N0..N2 with the save bridge, writing to `out` only. */
async function packWith(t, extra) {
  const { makePack } = await import('../dist/commands/pack.js');
  const dir = await tmpdir();
  const inputs = [];
  for (const n of ['N0', 'N1', 'N2']) {
    await fs.mkdir(path.join(dir, n), { recursive: true });
    await fs.writeFile(path.join(dir, n, 'graphic.html'), `<p>${n}</p>`);
    inputs.push(path.join(dir, n));
  }
  const bridge = { ...fakeBridge, packEntry: async (template) => ({ name: template.name }) };
  const outFile = path.join(dir, 'show.noacgpack.json');
  const outcome = await makePack(inputs, { name: 'Match night', outFile, ...extra }, bridge, () => undefined);
  const written = await fs.readFile(outFile, 'utf8').then(JSON.parse, () => null);
  return { outcome, written };
}

test('pack writes folders and pins beside the rundown, and refuses a missing or shared label before writing anything', async (t) => {
  const { outcome, written } = await packWith(t, { rundown: HANDOVER.cues, folders: HANDOVER.folders, pins: HANDOVER.pins });
  assert.equal(outcome.ok, true, outcome.error);
  assert.deepEqual(written.cues, HANDOVER.cues);
  assert.deepEqual(written.folders, HANDOVER.folders);
  assert.deepEqual(written.pins, HANDOVER.pins);

  const missing = await packWith(t, { rundown: HANDOVER.cues, folders: [{ name: 'Straps', cues: ['Host', 'Nobody'] }] });
  assert.equal(missing.outcome.reason, 'bad-rundown');
  assert.equal(missing.outcome.error, 'Folder "Straps" names the cue "Nobody", and no cue is labelled that.');
  assert.equal(missing.written, null, 'no file was written');
  const shared = await packWith(t, { rundown: SHARED.cues, pins: SHARED.pins });
  assert.match(shared.outcome.error, /which 2 cues share: row 1 \(N0\) and row 2 \(N1\)/);
  assert.equal(shared.written, null);
  // A pin on a folder the pack does not have, and folders without a rundown.
  assert.match((await packWith(t, { rundown: HANDOVER.cues, pins: [{ folder: 'Breaks' }] })).outcome.error, /no folder is named that/);
  assert.match((await packWith(t, { pins: [{ cue: 'N0' }] })).outcome.error, /need the rundown/);

  // Without them the file is exactly as before: no folders or pins keys.
  const plain = await packWith(t, { rundown: HANDOVER.cues });
  assert.equal('folders' in plain.written, false);
  assert.equal('pins' in plain.written, false);
});

test('the MCP save and pack take folders and pins in the rundown, and refuse by name before anything is sent', async (t) => {
  const mcp = await import('../dist/mcp.js');
  // The MCP reports every validation in full, so its bridge answers one.
  const fakeBridge = { ...SAVE_BRIDGE, validate: async () => ({ ok: true, gate: { errors: [], warnings: [] }, bench: null, benchSkipped: null, merged: { errors: [], warnings: [] }, unclaimed: [], text: '', readiness: [], engineHeadline: 'all', engines: [] }) };
  const d = await productionDeployment();
  t.after(() => d.server.close());
  const inputs = await productionWorld(t, d.origin);
  const saved = await mcp.save({ command: 'save', paths: inputs, production: 'Match night', rundown: HANDOVER, bench: false }, async () => fakeBridge);
  assert.equal(saved.isError, false, JSON.stringify(saved.content));
  assert.deepEqual(d.seen.bodies[0].production, { name: 'Match night', ...HANDOVER });
  const refused = await mcp.save({ command: 'save', paths: inputs, production: 'Match night', rundown: withPin({ folder: 'Weather' }), bench: false }, async () => fakeBridge);
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /A pin names the folder "Weather", and no folder is named that\./);
  assert.equal(d.seen.bodies.length, 1);
  await assert.rejects(mcp.save({ command: 'save', paths: inputs, production: 'X', rundown: { cues: HANDOVER.cues, pins: [{ cue: 'Host', folder: 'Straps' }] } }, async () => fakeBridge), /rundown: `pins` must be a list/);

  const dir = await tmpdir();
  const out = path.join(dir, 'show.noacgpack.json');
  const bridge = { ...fakeBridge, packEntry: async (template) => ({ name: template.name }) };
  const packed = await withEnv({ NOACG_AGENT_KEY: '' }, () => mcp.pack({ command: 'pack', paths: inputs, name: 'Match night', rundown: HANDOVER, out, bench: false }, async () => bridge));
  assert.equal(packed.isError, false, JSON.stringify(packed.content));
  const file = JSON.parse(await fs.readFile(out, 'utf8'));
  assert.deepEqual([file.folders, file.pins], [HANDOVER.folders, HANDOVER.pins]);
});

test('validate --rundown says whether every folder and pin finds one cue, and inspect --rundown prints them', async () => {
  const dir = await tmpdir();
  const file = async (name, body) => { const p = path.join(dir, name); await fs.writeFile(p, JSON.stringify(body)); return p; };
  const good = await validateAndInspect(await file('good.json', HANDOVER));
  assert.equal(good.validate.code, 0);
  assert.match(good.validate.stdout, /Rundown: OK - 4 cue\(s\), 2 folder\(s\), 3 pin\(s\)/);
  assert.equal(good.inspect.code, 0);
  assert.match(good.inspect.stdout, /Breaks - All together: Sponsor, Halftime/);
  assert.match(good.inspect.stdout, /Pins \(3\)\n {2}1\. cue "Sponsor"\n {2}2\. folder "Breaks"\n {2}3\. cue "Halftime"/);

  // A name no row has is settled only by the graphics saved with it (a default row), so validate
  // alone calls it unresolved, naming it, and save and pack refuse it if no such graphic comes.
  const missing = await run(['validate', '--rundown', await file('missing.json', withPin({ cue: 'Weather' })), '--json']);
  assert.equal(missing.code, 0);
  assert.deepEqual(JSON.parse(missing.stdout).rundown.unresolved, ['Weather']);
  assert.match((await run(['validate', '--rundown', await file('missing2.json', withPin({ cue: 'Weather' }))])).stdout, /Rundown: UNRESOLVED - .*No cue is labelled "Weather"/);
  // A pin on a folder that is not there, or on a graphic the rundown names (it has no default row), fails.
  const noFolder = await run(['validate', '--rundown', await file('nofolder.json', withPin({ folder: 'Weather' })), '--json']);
  assert.equal(noFolder.code, 1);
  assert.equal(JSON.parse(noFolder.stdout).rundown.error, 'A pin names the folder "Weather", and no folder is named that.');
  assert.equal((await run(['validate', '--rundown', await file('n2.json', withPin({ cue: 'N2' }))])).code, 1);
  const shared = await run(['validate', '--rundown', await file('shared.json', SHARED)]);
  assert.equal(shared.code, 1);
  assert.match(shared.stdout, /row 1 \(N0\) and row 2 \(N1\)/);
  // A plain list of cues is a rundown with nothing to hand over.
  assert.equal((await run(['validate', '--rundown', await file('list.json', HANDOVER.cues)])).code, 0);
});

test('validate --rundown beside a package counts that graphic\'s default row', async () => {
  const { rundownProblem } = await import('../dist/rundown.js');
  // A pin on a graphic the rundown never names is its default row, labelled with its name.
  assert.deepEqual(rundownProblem(withPin({ cue: 'Clock' }), ['Clock']), { problem: null, unresolved: [] });
  assert.deepEqual(rundownProblem(withPin({ cue: 'Clock' })), { problem: null, unresolved: ['Clock'] });
  // A graphic the rundown names has no default row, so its name is no label.
  assert.match(rundownProblem(withPin({ cue: 'N2' }), ['N2']).problem, /no cue is labelled that/);
});

async function validateAndInspect(rundown) {
  return { validate: await run(['validate', '--rundown', rundown]), inspect: await run(['inspect', '--rundown', rundown]) };
}

// ---------------------------------------------------------------- the brief (#3436)
//
// `noacg whoami` says whether the account allows NoaCG to use its data to improve NoaCG, and the
// skill sends a brief with `save --brief-file` only then. The brief rides beside the graphics in the
// set request, read from a file so the user's words never pass through a shell, and the answer says
// whether the deployment kept it.

test('a brief is sent beside the set and its answer is carried back', async (t) => {
  const { deliverSetAndConfirm } = await import('../dist/receipt.js');
  const { saveGraphicSet } = await import('../dist/auth.js');
  const bodies = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.writeHead(req.method === 'POST' ? 201 : 404, { 'content-type': 'application/json' });
      if (req.method !== 'POST') return res.end(JSON.stringify({ error: { code: 'not_found', message: 'Nothing.' } }));
      const sent = JSON.parse(body);
      bodies.push(sent);
      res.end(JSON.stringify({ operationId: OP_A, replayed: false, graphics: [], receipt: undefined, ...(sent.brief ? { brief: 'kept' } : {}) }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const kept = await deliverSetAndConfirm(origin, 'k', OP_A, [], () => saveGraphicSet(origin, 'k', setDocs(), OP_A, undefined, 'A scorebug for the final'), [0]);
  assert.equal(kept.brief, 'kept');
  assert.equal(bodies[0].brief, 'A scorebug for the final');
  const none = await deliverSetAndConfirm(origin, 'k', OP_A, [], () => saveGraphicSet(origin, 'k', setDocs(), OP_A), [0]);
  assert.equal(none.brief, undefined);
  assert.equal('brief' in bodies[1], false, 'no brief, no field');
});

test('--brief-file reads the brief as one line, and a missing file is a usage error', async (t) => {
  const { readBrief } = await import('../dist/commands/save.js');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-brief-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'brief.txt');
  await fs.writeFile(file, '  A lower third\n\nfor the $(school) match  \n');
  assert.equal(await readBrief(file), 'A lower third for the $(school) match');
  await assert.rejects(readBrief(path.join(dir, 'none.txt')), (e) => e instanceof UsageError && /no brief file/.test(e.message));
  await assert.rejects(readBrief(dir), (e) => e instanceof UsageError && /cannot read the brief file/.test(e.message));
  // A long file is cut to what a deployment keeps, so it can never make the save too large.
  await fs.writeFile(file, 'z'.repeat(50_000));
  assert.equal((await readBrief(file)).length, 2000);
  // A new version keeps no brief, and says so rather than dropping it unseen.
  const { saveArgsProblem } = await import('../dist/commands/save.js');
  assert.match(saveArgsProblem(['./g'], { replace: '0b7c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8', brief: 'x' }), /keeps no brief; leave out --brief-file/);
});

test('whoami says whether the account allows NoaCG to use its data to improve NoaCG', async (t) => {
  let improve;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      key: { id: 'k1', name: 'Claude Code', prefix: 'noacg_ak_ab', scopes: ['graphics:create'], createdAt: '2026-12-01T00:00:00.000Z', lastUsedAt: null },
      account: { id: 'u1', email: 'maker@example.test' }, deployment: 'https://noacg.test', ...(improve === undefined ? {} : { improve }),
    }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const env = { NOACG_URL: `http://127.0.0.1:${server.address().port}`, NOACG_AGENT_KEY: `${AGENT_KEY_PREFIX}${'e'.repeat(32)}` };
  improve = true;
  const on = await run(['whoami'], env);
  assert.equal(on.code, 0, on.stderr);
  assert.match(on.stdout, /Improve NoaCG: on\./);
  const json = await run(['whoami', '--json'], env);
  assert.equal(JSON.parse(json.stdout).improve, true);
  improve = false;
  assert.match((await run(['whoami'], env)).stdout, /Improve NoaCG: off\. Send no brief\./);
  // A deployment too old to say reads as off.
  improve = undefined;
  assert.equal(JSON.parse((await run(['whoami', '--json'], env)).stdout).improve, false);
});

// Two checks an agent is sent to by name, from the loop and from an app that runs it.
test('the self-check reference keeps its limits: two repair rounds, opened pictures, a reviewer who was not there', async () => {
  const text = (await readDoc('self-check')).replace(/\s+/g, ' ');
  assert.match(text, /Repair in at most two rounds/);
  assert.match(text, /counts only once you have OPENED it/);
  assert.match(text, /do not play the reviewer yourself/);
  assert.match(text, /Do NOT give it your reasons/);
  assert.match(text, /runs only when the user, or the app you work in, asks/);
  const skill = await readDoc('skill');
  assert.ok(skill.includes('`noacg docs self-check`'), 'the loop no longer points at it');
});

test('a deadline says what did not finish, not that the page it closed is gone', async () => {
  let closed;
  const waiting = new Promise((_, reject) => { closed = () => reject(new Error('Target page, context or browser has been closed')); });
  await assert.rejects(withTimeout(waiting, 10, 'the runtime bench', async () => closed()), /the runtime bench did not finish within/);
});

test('a refusal from the site is its sentence alone, and a crash keeps its stack (#4240)', async () => {
  const { plainRefusal } = await import('../dist/bridgeClient.js');
  const stack = '\n    at scaffold (http://localhost/src/bridge/bridgeApi.ts:245:10)\n    at async eval (eval at evaluate (:303:30), <anonymous>:6:21)';
  const said = plainRefusal(new Error(`page.evaluate: Error: No such type.\nKnown types: a, b.${stack}`));
  assert.equal(said.message, 'No such type.\nKnown types: a, b.');
  for (const message of [`page.evaluate: TypeError: x is undefined${stack}`, 'page.evaluate: Target page, context or browser has been closed']) {
    const crash = new Error(message);
    assert.equal(plainRefusal(crash), crash);
  }
});

test('sheet names each way a set is read once, whatever comes first', async () => {
  const { connection } = await import('../dist/commands/sheet.js');
  const list = { name: 'Ticker', shape: 'lines', follows: [{ field: 'f0', label: 'Lines', leaf: 'lines' }] };
  const card = { name: 'Card', shape: 'values', follows: [{ field: 'f1', label: 'Home', leaf: 'values.Home' }] };
  const { sheets, bindings } = connection([list, card]);
  assert.deepEqual(sheets.map((s) => s.name), ['lines', 'values']);
  assert.deepEqual(bindings, { Ticker: { f0: 'sheet.lines.lines' }, Card: { f1: 'sheet.values.values.Home' } });
});
