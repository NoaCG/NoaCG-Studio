// `noacg mcp --root <dir>` and `--no-save`: a server held to one folder, and one that never sends.
//
// An MCP server runs outside the agent's own sandbox, so `--root` is the only thing between a path
// the agent writes and the rest of the disk. Every verb that takes a path is tried here against
// every way out of a folder (`..`, an absolute path, a link on the way, a link inside the package,
// a link to nothing). All of it is offline: NOACG_URL is a closed port, so a refusal that names the
// folder can only have come before the bridge. The last test makes a graphic with both options on
// a live bridge, and skips itself when none answers.
//
// Run `npm run build` first - this drives the built `dist/`.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';

import JSZip from 'jszip';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { mustBeInside, picturesFrom, stayInside } from '../dist/folderGuard.js';
import { unzipTo } from '../dist/workspace.js';

const exec = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, '..', 'dist', 'index.js');
const fixture = path.join(here, 'fixtures', 'state-timer');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** A link to a folder: a junction on Windows, which needs no special rights. */
const linkDir = (target, at) => fs.symlink(target, at, 'junction');

let base; // holds the project and, beside it, what must stay out of reach
let project;
let outside;
before(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-root-')));
  project = path.join(base, 'show');
  outside = path.join(base, 'show-private'); // begins with the project's name on purpose
  await fs.cp(fixture, path.join(project, 'pkg'), { recursive: true });
  await fs.cp(fixture, path.join(outside, 'pkg'), { recursive: true });
  await fs.writeFile(path.join(outside, 'photo.png'), 'not yours');
  await fs.writeFile(path.join(project, 'real.png'), PNG);
  // A way out on the path itself, and one inside a package.
  await linkDir(outside, path.join(project, 'way-out'));
  if (process.platform !== 'win32') await fs.symlink(path.join(outside, 'photo.png'), path.join(project, 'photo.png'));
  await fs.cp(fixture, path.join(project, 'leaky'), { recursive: true });
  await fs.rm(path.join(project, 'leaky', 'css'), { recursive: true });
  await linkDir(path.join(outside, 'pkg', 'css'), path.join(project, 'leaky', 'css'));
  // The same, one link further away: a shared folder in the project that itself leads out.
  await fs.cp(fixture, path.join(project, 'leaky-far'), { recursive: true });
  await fs.mkdir(path.join(project, 'shared'));
  await linkDir(outside, path.join(project, 'shared', 'art'));
  await linkDir(path.join(project, 'shared'), path.join(project, 'leaky-far', 'images'));
  // A link whose target does not exist yet: a write through it would create the target.
  await linkDir(path.join(outside, 'not-there'), path.join(project, 'nowhere'));
});
after(() => fs.rm(base, { recursive: true, force: true }));

async function withServer(flags, fn, url = 'http://127.0.0.1:1', key = '') {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cli, 'mcp', ...flags],
    cwd: os.tmpdir(), // never the project: a relative path has to start at --root by itself
    env: { ...process.env, NOACG_URL: url, NOACG_AGENT_KEY: key },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'noacg-cli-test', version: '0' });
  await client.connect(transport);
  try {
    return await fn((args) => client.callTool({ name: 'noacg', arguments: args }), client);
  } finally {
    await client.close().catch(() => undefined);
  }
}
const said = (result) => result.content.map((c) => c.text ?? '').join('\n');
const REFUSED = /the only folder this server works in/;

/** Every argument that carries a path, on every verb that reads it. */
const CALLS = {
  'scaffold out': (p) => ({ command: 'scaffold', type: 'scoreboard', out: p }),
  'scaffold svg': (p) => ({ command: 'scaffold', svg: p, out: 'fresh' }),
  'psd file': (p) => ({ command: 'psd', file: p }),
  'psd out': (p) => ({ command: 'psd', file: 'gone.psd', out: p }),
  'fonts path': (p) => ({ command: 'fonts', font: '?', path: p }), // no family name, so nothing is asked of the network
  'picture path': (p) => ({ command: 'picture', file: 'gone.png', path: p }),
  'validate path': (p) => ({ command: 'validate', path: p }),
  'inspect path': (p) => ({ command: 'inspect', path: p }),
  'screenshot path': (p) => ({ command: 'screenshot', path: p }),
  'save path': (p) => ({ command: 'save', path: p }),
  'save paths': (p) => ({ command: 'save', paths: ['pkg', p] }),
  'pack paths': (p) => ({ command: 'pack', name: 'Show', paths: ['pkg', p], out: 'show.noacgpack.json' }),
  'pack out': (p) => ({ command: 'pack', name: 'Show', paths: ['pkg'], out: p }),
};
const IMAGE_CALLS = {
  'validate background': (p) => ({ command: 'validate', path: 'pkg', screenshots: true, background: p }),
  'screenshot background': (p) => ({ command: 'screenshot', path: 'pkg', background: p }),
  'screenshot against': (p) => ({ command: 'screenshot', path: 'pkg', against: p }),
};

test('--root refuses every way out of the folder, for every argument that takes a path', async () => {
  const waysOut = {
    'up with ..': '../show-private/pkg',
    'up from inside': 'pkg/../../show-private/pkg',
    'an absolute path': path.join(outside, 'pkg'),
    'through a link': 'way-out/pkg',
    'through a link, not there yet': 'way-out/new/pkg',
    'a link to nothing': 'nowhere',
    'the folder above': '..',
  };
  await withServer(['--root', project], async (call) => {
    for (const [argument, args] of Object.entries(CALLS)) {
      for (const [how, p] of Object.entries(waysOut)) {
        const result = await call(args(p));
        assert.equal(result.isError, true, `${argument}, ${how}: went through`);
        assert.match(said(result), REFUSED, `${argument}, ${how}: ${said(result)}`);
      }
    }
    for (const [argument, args] of Object.entries(IMAGE_CALLS)) {
      for (const p of ['../show-private/photo.png', path.join(outside, 'photo.png'), 'way-out/photo.png', 'way-out/photo.png ', ...(process.platform === 'win32' ? [] : ['photo.png', ' photo.png '])]) {
        assert.match(said(await call(args(p))), REFUSED, `${argument}, ${p}`);
      }
    }
  });
  assert.deepEqual((await fs.readdir(outside)).sort(), ['photo.png', 'pkg'], 'something was written outside');
});

test('--root refuses a package that holds a link out of the folder, even one link further away', async () => {
  await withServer(['--root', project], async (call) => {
    for (const verb of ['validate', 'inspect', 'screenshot', 'save']) {
      for (const pkg of ['leaky', 'leaky-far']) {
        assert.match(said(await call({ command: verb, path: pkg })), REFUSED, `${verb} ${pkg}`);
      }
    }
    assert.match(said(await call({ command: 'pack', name: 'Show', paths: ['leaky'], out: 'x.json' })), REFUSED);
  });
});

test('--root lets every path inside through, relative ones starting at the folder', async () => {
  await withServer(['--root', project], async (call) => {
    for (const [argument, args] of Object.entries(CALLS)) {
      for (const p of ['./pkg', path.join(project, 'pkg'), '..dots/new']) {
        // What stops it next is the missing bridge, key or package, or the full folder: never the root.
        const result = await call(args(p));
        assert.equal(result.isError, true);
        assert.doesNotMatch(said(result), REFUSED, `${argument} ${p}: ${said(result)}`);
      }
    }
    assert.match(said(await call({ command: 'scaffold', type: 'scoreboard', out: 'pkg' })), /is not empty/, 'a relative path starts at the root');
    assert.ok(said(await call({ command: 'screenshot', path: 'pkg', against: 'none.png' })).includes(`no picture at ${path.join(project, 'none.png')}`), 'the picture to compare with too');
    // A colour or a named ground is not a path.
    assert.doesNotMatch(said(await call({ command: 'screenshot', path: 'pkg', background: 'video' })), REFUSED);
  });
});

test('a value that looks like a flag stays a value: a name cannot name a file to read', async () => {
  await withServer(['--root', project], async (call) => {
    const secret = path.join(outside, 'photo.png');
    for (const key of ['name', 'palette', 'font', 'zone', 'design']) {
      const text = said(await call({ command: 'scaffold', out: 'fresh', [key]: `--svg=${secret}` }));
      assert.match(text, /scaffold needs --type/, `${key}: ${text}`);
    }
    // Beside a real `svg` too: the file read is the one that was checked, whatever the others say.
    for (const key of ['name', 'as']) {
      const text = said(await call({ command: 'scaffold', out: 'fresh', svg: 'gone.svg', [key]: `--svg=${secret}` }));
      assert.match(text, /cannot read .*show.gone\.svg/, `${key}: ${text}`);
    }
  });
});

test('a link made while a verb runs is still refused at the write', async () => {
  await stayInside(project);
  const zip = new JSZip();
  zip.file('g/css/template.css', 'body{}');
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const late = path.join(project, 'late');
  await fs.mkdir(late);
  await linkDir(path.join(outside, 'pkg', 'js'), path.join(late, 'css'));
  // One more file, so the shared top folder is stripped to g/ and css/ is the link.
  zip.file('g/a.html', '');
  await assert.rejects(unzipTo(await zip.generateAsync({ type: 'uint8array' }), late), REFUSED);
  await assert.rejects(unzipTo(bytes, path.join(outside, 'new')), REFUSED);
  assert.ok(!(await fs.readdir(path.join(outside, 'pkg', 'js'))).includes('template.css'));
  await mustBeInside(path.join(project, 'deep', 'and', 'new'));
});

test('a folder that another call makes meanwhile is not taken for a link that leaves', async () => {
  await stayInside(project);
  const images = path.join(project, 'made-meanwhile');
  for (let n = 0; n < 200; n++) {
    await Promise.all([mustBeInside(images), fs.mkdir(images), mustBeInside(images), mustBeInside(images)]);
    await fs.rmdir(images);
  }
});

test('--root needs one folder that exists, and a flag the server does not know is refused', async () => {
  const start = (...flags) => exec(process.execPath, [cli, 'mcp', ...flags], { timeout: 10_000 }).then(() => 'started', (e) => `${e.code} ${e.stderr}`);
  assert.match(await start('--root', path.join(base, 'missing')), /^2 .*no such folder/s);
  assert.match(await start('--root', path.join(outside, 'photo.png')), /^2 .*no such folder/s);
  assert.match(await start('--root'), /^2 .*--root needs one folder/s);
  assert.match(await start('--root='), /^2 .*--root needs one folder/s);
  assert.match(await start('--root', project, '--root', outside), /^2 .*--root needs one folder/s);
  assert.match(await start('--rot', project), /^2 .*mcp does not take --rot/s);
});

test('--no-save offers no save verb or argument, and pack only writes its file, whatever key there is', async () => {
  // The key is held, so only the option stands between this server and the account.
  await withServer(['--no-save'], async (call, client) => {
    const [tool] = (await client.listTools()).tools;
    const { properties } = tool.inputSchema;
    assert.deepEqual(properties.command.enum, ['types', 'scaffold', 'picture', 'validate', 'inspect', 'screenshot', 'docs', 'pack']);
    for (const gone of ['folder', 'production', 'replace', 'share']) assert.ok(!(gone in properties), `${gone} is still offered`);
    assert.doesNotMatch(JSON.stringify(tool.inputSchema), /\bsave\b/, 'the schema still speaks of save');
    assert.match(tool.description, /Cannot save to NoaCG/);
    assert.equal((await call({ command: 'save', path: 'pkg' })).isError, true);
    assert.match(said(await call({ command: 'pack', name: 'Show', paths: ['pkg'] })), /needs "out"/);
  }, undefined, 'noacg_ak_held');
});

test('picture reads from the project and from the folders named at the start, links followed first', async () => {
  const made = path.join(base, 'generated');
  const later = path.join(base, 'later'); // not there when the server starts
  await fs.mkdir(path.join(made, 'today'), { recursive: true });
  await fs.writeFile(path.join(made, 'today', 'stadium.png'), PNG);
  await fs.writeFile(path.join(outside, 'secret.png'), PNG);
  await linkDir(outside, path.join(made, 'out'));
  await linkDir(made, path.join(project, 'art'));
  const pkg = path.join(project, 'pictures');
  await fs.cp(fixture, pkg, { recursive: true });
  const add = (file) => ({ command: 'picture', file, path: 'pictures' });
  const NOT_READ = /outside the folders this server reads pictures from/;
  await withServer(['--root', project, '--pictures-from', made, '--pictures-from', later], async (call, client) => {
    const [tool] = (await client.listTools()).tools;
    assert.ok(tool.description.includes(`picture also reads from ${made}, ${later}.`), tool.description);
    for (const [file, saved] of [['real.png', 'real.png'], [path.join(made, 'today', 'stadium.png'), 'stadium.png'], ['art/today/stadium.png', 'stadium.png']]) {
      const result = await call(add(file));
      assert.ok(!result.isError, said(result));
      assert.match(said(result), new RegExp(`^images/${saved} `));
      assert.deepEqual(await fs.readFile(path.join(pkg, 'images', saved)), PNG);
    }
    for (const file of [path.join(outside, 'secret.png'), '../show-private/secret.png', 'way-out/secret.png', path.join(made, 'out', 'secret.png'), path.join(made, '..', 'show-private', 'secret.png')]) {
      assert.match(said(await call(add(file))), NOT_READ, file);
    }
    // The folder that was not there: read once it is, but not when a link took its place.
    await linkDir(outside, later);
    assert.match(said(await call(add(path.join(later, 'secret.png')))), NOT_READ);
    await fs.rm(later);
    await fs.mkdir(later);
    await fs.writeFile(path.join(later, 'new.png'), PNG);
    assert.match(said(await call(add(path.join(later, 'new.png')))), /^images\/new\.png /);
    // For pictures only: no other verb reads there, and nothing is written there.
    assert.match(said(await call({ command: 'validate', path: made })), REFUSED);
    assert.match(said(await call({ command: 'picture', file: 'real.png', path: made })), REFUSED);
  });
  await withServer(['--root', project], async (call) => {
    assert.match(said(await call(add(path.join(made, 'today', 'stadium.png')))), NOT_READ);
    assert.match(said(await call(add('art/today/stadium.png'))), NOT_READ);
  });
  assert.ok(!(await fs.readdir(path.join(pkg, 'images'))).includes('secret.png'));
});

test('fonts adds a Google family on a server held to a folder, and only there', async () => {
  // Google's three doors, answered inside the server's own process.
  const web = path.join(base, 'google.mjs');
  await fs.writeFile(web, `
    const licence = 'Copyright 2019 The Font Project Authors. SIL OPEN FONT LICENSE Version 1.1 '.repeat(5);
    globalThis.fetch = async (url) => {
      const at = String(url);
      const name = ['Lexend', 'Lora', 'Karla'].find((n) => at.toLowerCase().includes(n.toLowerCase()));
      if (!name) return new Response('', { status: 404 });
      const file = name.toLowerCase();
      if (at.endsWith('/ofl/' + file + '/METADATA.pb')) return new Response('name: "' + name + '"\\nlicense: "OFL"\\ncategory: "SANS_SERIF"\\nfonts {\\n  style: "normal"\\n  weight: 400\\n}\\n');
      if (at.endsWith('/ofl/' + file + '/OFL.txt')) return new Response(licence);
      if (at.startsWith('https://fonts.googleapis.com/')) return new Response("/* latin */\\n@font-face {\\n  font-family: '" + name + "';\\n  font-weight: 400;\\n  src: url(https://fonts.gstatic.com/s/" + file + "/l.woff2) format('woff2');\\n}");
      if (at.startsWith('https://fonts.gstatic.com/')) {
        if (name !== 'Lexend') await new Promise((done) => setTimeout(done, 500));
        return new Response(new Uint8Array([1, 2, 3]));
      }
      return new Response('', { status: 404 });
    };`);
  await fs.cp(fixture, path.join(project, 'lettering'), { recursive: true });
  const before = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `${before ?? ''} --import=${pathToFileURL(web).href}`;
  try {
    await withServer(['--root', project], async (call) => {
      const added = await call({ command: 'fonts', font: 'Lexend', path: 'lettering' });
      assert.ok(!added.isError, said(added));
      assert.match(said(added), /Added Lexend .*fonts\/lexend-400-latin\.woff2.*--font-heading: "Lexend"/s);
      assert.deepEqual([...(await fs.readFile(path.join(project, 'lettering', 'fonts', 'lexend-400-latin.woff2')))], [1, 2, 3]);
      // Two at once, and an edit while they download: all three stay.
      const sheet = path.join(project, 'lettering', 'css', 'template.css');
      const two = Promise.all(['Lora', 'Karla'].map((font) => call({ command: 'fonts', font, path: 'lettering' })));
      await new Promise((r) => setTimeout(r, 150));
      await fs.appendFile(sheet, '\n.mine { color: red; }\n');
      for (const r of await two) assert.ok(!r.isError, said(r));
      const css = await fs.readFile(sheet, 'utf8');
      for (const has of [/font-family: .Lexend/, /font-family: .Lora/, /font-family: .Karla/, /\.mine \{/]) assert.match(css, has);
      const unknown = await call({ command: 'fonts', font: 'No Such Face', path: 'lettering' });
      assert.equal(unknown.isError, true);
      assert.match(said(unknown), /its licence cannot be checked/);
      assert.match(said(await call({ command: 'fonts', font: 'Lexend' })), /needs "path"/);
      assert.match(said(await call({ command: 'fonts', path: 'lettering' })), /needs "font"/);
    });
    await withServer([], async (call) => assert.equal((await call({ command: 'fonts' })).isError, true));
  } finally {
    if (before === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = before;
  }
});

test('--pictures-from takes ~ for the home folder, and says when a folder is not there yet', async () => {
  const notes = [];
  const missing = path.join(base, 'mistyped');
  assert.deepEqual(await picturesFrom(['~', '~/noacg-not-there', missing], (line) => notes.push(line)), [
    await fs.realpath(os.homedir()),
    path.join(await fs.realpath(os.homedir()), 'noacg-not-there'),
    missing,
  ]);
  assert.equal(notes.length, 2);
  assert.match(notes[1], /mistyped is not there yet/);
  await picturesFrom([], () => undefined);
});

test('--pictures-from needs a folder and goes with --root', async () => {
  const start = (...flags) => exec(process.execPath, [cli, 'mcp', ...flags], { timeout: 10_000 }).then(() => 'started', (e) => `${e.code} ${e.stderr}`);
  assert.match(await start('--pictures-from', outside), /^2 .*goes with --root/s);
  assert.match(await start('--root', project, '--pictures-from'), /^2 .*--pictures-from needs a value/s);
  assert.match(await start('--root', project, '--pictures-from='), /^2 .*--pictures-from needs a folder/s);
  assert.match(await start('--root', project, '--pictures-from', path.join(outside, 'photo.png')), /^2 .*not a folder/s);
});

test('only a server held to a folder offers to import an SVG', async () => {
  const properties = async (...flags) => withServer(flags, async (_call, client) => Object.keys((await client.listTools()).tools[0].inputSchema.properties));
  const free = await properties();
  const held = await properties('--root', project);
  assert.deepEqual(held.filter((a) => !free.includes(a)), ['svg', 'artboard', 'as', 'fill', 'against']);
  await withServer([], async (call) => {
    assert.match(said(await call({ command: 'scaffold', svg: path.join(project, 'board.svg'), out: path.join(project, 'fresh') })), /Unrecognized key: "svg"/);
  });
});

test('psd is refused before a browser starts when the file or the folder will not do, and nothing is written', async () => {
  const made = path.join(project, 'made');
  await fs.mkdir(path.join(project, 'full'));
  await fs.writeFile(path.join(project, 'full', 'mine.txt'), 'mine');
  await fs.writeFile(path.join(project, 'board.psd'), '8BPS and then nothing');
  await fs.writeFile(path.join(project, 'photo.psd'), 'GIF89a');
  await withServer(['--root', project], async (call) => {
    const ask = async (args) => { const result = await call({ command: 'psd', ...args }); assert.equal(result.isError, true); return said(result); };
    assert.match(await ask({}), /needs "file"/);
    assert.match(await ask({ file: 'gone.psd', out: 'made' }), /no such file/);
    assert.match(await ask({ file: 'photo.psd', out: 'made' }), /is not a Photoshop file/);
    assert.match(await ask({ file: 'board.psd', out: 'full' }), /is not empty/);
    assert.match(await ask({ file: 'board.psd', artboard: 'Bug' }), /takes "artboard" only with "out"/);
    // `picture` keeps its own rule about "file", and its own words.
    assert.doesNotMatch(said(await call({ command: 'picture', file: path.join(outside, 'photo.png'), path: 'pkg' })), /psd/);
  });
  assert.deepEqual(await fs.readdir(path.join(project, 'full')), ['mine.txt']);
  await assert.rejects(fs.stat(made));
  await withServer([], async (call) => assert.equal((await call({ command: 'psd', file: path.join(project, 'board.psd') })).isError, true));
});

test('the tool says which folder it is held to', async () => {
  await withServer(['--root', project], async (_call, client) => {
    const [tool] = (await client.listTools()).tools;
    assert.ok(tool.description.includes(`Works only inside ${project}`), tool.description);
  });
});

// ------------------------------------------------------------------ live

const liveUrl = process.env.NOACG_URL?.replace(/\/+$/, '');
const live = await (async () => {
  try {
    if (liveUrl && (await fetch(`${liveUrl}/bridge`, { signal: AbortSignal.timeout(5000) })).ok) return false;
  } catch {
    /* no bridge */
  }
  return `no NoaCG bridge at NOACG_URL=${liveUrl ?? '(unset)'} - start a dev server and set NOACG_URL`;
})();

test('an SVG in the folder is imported with its Mapping, as in the terminal, and a broken one is refused at its fault', { skip: live }, async () => {
  const svg = (end) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080"><rect id="Panel" x="100" y="700" width="900" height="280"/>
<text id="Question" x="140" y="780" font-size="48">Who wins?</text><rect id="Bar_1" x="140" y="820" width="600" height="40"/><text id="Option_1" x="140" y="850">Red</text>
<rect id="Bar_2" x="140" y="880" width="600" height="40"/><text id="Option_2" x="140" y="910">Blue${end}</svg>`;
  await fs.writeFile(path.join(project, 'board.svg'), svg('</text>'));
  await fs.writeFile(path.join(project, 'broken.svg'), svg(''));
  await withServer(['--root', project], async (call) => {
    const made = said(await call({ command: 'scaffold', svg: 'board.svg', as: 'vote', name: 'Board', out: 'drawn' }));
    const terminal = await exec(process.execPath, [cli, 'scaffold', '--svg', path.join(project, 'board.svg'), '--as', 'vote', '--name', 'Board', '--out', path.join(base, 'board-terminal')], { env: { ...process.env, NOACG_URL: liveUrl } });
    const mapping = (text) => /Mapping \([\s\S]*?\n\n/.exec(text)?.[0];
    assert.match(mapping(made), /^Mapping \(vote\):\n {2}Question <- "Question"\n/);
    assert.equal(mapping(made), mapping(terminal.stdout));
    const broken = await call({ command: 'scaffold', svg: 'broken.svg', out: 'broken' });
    assert.equal(broken.isError, true);
    assert.match(said(broken), /could not be read as SVG: line 3, column \d+/);
    assert.ok(!(await fs.readdir(project)).includes('broken'), 'a broken drawing left a folder');
  }, liveUrl);
});

test('a graphic is made, checked and packed inside the folder with both options on', { skip: live }, async () => {
  await withServer(['--root', project, '--no-save'], async (call) => {
    const made = await call({ command: 'scaffold', type: 'scoreboard', design: 'neutral', name: '--Late', out: 'board' });
    assert.notEqual(made.isError, true, said(made));
    assert.match(said(made), /Scaffolded "--Late"/);
    const checked = await call({ command: 'validate', path: 'board', bench: false });
    assert.match(said(checked), /Regenerated the package in/);
    const packed = await call({ command: 'pack', name: 'Show', paths: ['board'], out: 'out/show.noacgpack.json' });
    assert.notEqual(packed.isError, true, said(packed));
    assert.doesNotMatch(said(packed), /Sent/);
    assert.equal(JSON.parse(await fs.readFile(path.join(project, 'out', 'show.noacgpack.json'), 'utf8')).graphics.length, 1);
  }, liveUrl, 'noacg_ak_held');
});
