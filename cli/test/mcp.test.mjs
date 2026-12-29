// The MCP entrance, offline.
//
// `noacg mcp` is one of the three ways an agent reaches the door (docs/AGENT_CLI.md), and until
// this file it was the only one with no test that runs in CI: unit.test.mjs covers the terminal
// entrance, and everything the MCP server does end to end lives in smoke.test.mjs, which skips
// itself whenever no bridge answers. So the surface an installed plugin actually talks to could
// change shape - a verb renamed, an argument dropped, `caspar` quietly exposed - and every green
// run in this repository would have said nothing.
//
// What is covered is what a fault would make INVISIBLE rather than loud:
//
//   - the server exposes ONE tool, `noacg`, whose `command` enum is exactly the seven authoring
//     verbs, and `caspar` is NOT among them. That exclusion is a deliberate rule (it drives live
//     playout hardware, which is an operator's decision and not an authoring agent's) and it was
//     prose only. Prose does not fail a build.
//   - the tool carries a title, a description and the arguments the docs promise, and every
//     argument's description opens with the verbs that read it - the schema is where an agent
//     learns which flag belongs to which verb, and it is generated from the same table that
//     refuses a stray argument.
//   - the schema stays SMALL. An MCP client puts it into the model's context in every session
//     where the server is configured, NoaCG-related or not (docs/AGENT_CLI.md "What a session
//     pays" measured the seven-tool shape at about 1,160 tokens and this one at about 590). The
//     ceiling here is in characters, which is what the token count follows; a teaching sentence
//     added to a description fails it, which is the point - the teaching belongs in the skill.
//   - the server identifies itself as `noacg` at the package's own version - what an MCP client
//     shows the user, and what the plugin manifests are stamped from.
//   - `docs` answers WITHOUT a deployment. It is the one verb that reads the shipped skill off
//     disk, so an agent can learn the contract before it has a bridge, a browser or a key - and a
//     refactor that routed it through the bridge would break that silently.
//   - a verb missing its argument, or given one it does not read, is a usage error naming the
//     argument, not a bridge attempt and never a silent drop.
//   - the doc topics are also resources, and an unknown topic is an error rather than a hang.
//   - `screenshot` and `validate` take the state-render arguments the terminal takes (`--event`,
//     `--at`, `--background`), refuse a wrong one before any bridge is reached, name it the way
//     the tool does (`"background"`, never `--background`), and - against a live bridge only -
//     render the same frame the terminal does.
//   - a frame answer stays inside a client's limits: frames over a background are JPEG, at most
//     MCP_LIMITS.stateFrames state frames and MCP_LIMITS.imageBytes of images, and what is left
//     out is said. Measured before the limits: 11 MB for nine frames over the video plate, past
//     the 10 MiB one stdio message may be in the MCP SDK's own client, which then drops the
//     connection. A walk that fails part way keeps the frames and the report before it.
//
// Nothing above the live section starts a browser or reaches a deployment: NOACG_URL points at a
// closed port, and only the verbs that need no bridge are ever CALLED. The live section drives
// the state-timer fixture against NOACG_URL and skips itself when no bridge answers there, like
// screenshot-states.test.mjs.
//
// Run `npm run build` first - this drives the built `dist/`.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { cliVersion } from '../dist/config.js';
import { docTopics } from '../dist/commands/docs.js';
import { framesContent, MCP_LIMITS, pressesContent } from '../dist/mcp.js';
import { UsageError } from '../dist/output.js';
import { BridgeClient } from '../dist/bridgeClient.js';
import { closeBrowser } from '../dist/browser.js';
import { describePresses, shootPresses, shootValidateFrames, TERMINAL_ARGS } from '../dist/screenshot.js';
import { readPackageInput } from '../dist/workspace.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, '..', 'dist', 'index.js');

/** The verbs the one tool speaks, in the order the loop uses them. */
const EXPECTED_COMMANDS = ['types', 'scaffold', 'picture', 'validate', 'inspect', 'screenshot', 'docs', 'save', 'pack'];

/** Every argument the tool promises, and the verbs that read it - what each description must
 *  open with. Only `command` is required at the schema level; each verb checks its own. */
const EXPECTED_ARGUMENTS = {
  path: ['picture', 'validate', 'inspect', 'screenshot', 'save'],
  file: ['picture'],
  paths: ['save', 'pack'],
  out: ['scaffold', 'pack'],
  type: ['types', 'scaffold'],
  design: ['scaffold'],
  fields: ['scaffold'],
  name: ['scaffold', 'save', 'pack'],
  values: ['scaffold'],
  palette: ['scaffold'],
  font: ['scaffold'],
  resolution: ['scaffold'],
  zone: ['scaffold'],
  bench: ['validate', 'save', 'pack'],
  houseContract: ['validate', 'save', 'pack'],
  screenshots: ['types', 'validate', 'screenshot'],
  state: ['screenshot'],
  data: ['screenshot'],
  events: ['screenshot'],
  at: ['screenshot'],
  background: ['validate', 'screenshot'],
  topic: ['docs'],
  folder: ['save'],
  rundown: ['save', 'pack'],
  production: ['save'],
  replace: ['save'],
  repeat: ['save'],
  share: ['pack'],
};

/** Connect a real MCP client to `noacg mcp` over stdio, run `fn`, always close. `url` is the
 *  deployment the server may reach; by default a closed port, so any verb that tried to reach one
 *  would fail fast rather than quietly driving the developer's own studio. */
async function withServer(fn, url = 'http://127.0.0.1:1') {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cli, 'mcp'],
    env: { ...process.env, NOACG_URL: url, NOACG_AGENT_KEY: '' },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'noacg-cli-test', version: '0' });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => undefined);
  }
}

const call = (client, args) => client.callTool({ name: 'noacg', arguments: args });

/** One `tools/list`, shared by every assertion about the schema - a server start per assertion
 *  was the file's whole cost. */
let tools;
before(async () => {
  tools = await withServer(async (client) => (await client.listTools()).tools);
});

// ------------------------------------------------------------------ the tool set

test('the MCP server exposes exactly one tool, noacg, speaking the authoring verbs', () => {
  assert.deepEqual(tools.map((t) => t.name), ['noacg']);
  assert.deepEqual(tools[0].inputSchema.properties.command.enum, EXPECTED_COMMANDS);
});

test('caspar is not a verb: it drives live playout hardware, which is not an authoring verb', () => {
  for (const verb of tools[0].inputSchema.properties.command.enum) {
    assert.ok(!/caspar/i.test(verb), `${verb} would put live playout in an authoring agent's hands`);
  }
});

/** The terminal commands the tool deliberately does not speak, each with its reason. A new
 *  terminal verb has to land in the tool or here, so neither list can grow without the other. */
const TERMINAL_ONLY = {
  doctor: 'checks the machine the terminal runs on',
  mcp: 'is the server itself',
  skill: 'writes into the settings of another program on this computer',
  login: 'stores a key: a person does that once, in a terminal',
  logout: 'removes that key',
  whoami: 'reports that key',
  stinger: 'writes a movie for the switcher, once the graphic is made; the schema stays small',
  companion: 'reads the network around this computer, for a rundown rather than a graphic',
  status: 'reads back a delivery later; the save and pack answers already carry the confirmed receipt',
  caspar: 'drives live playout hardware',
  bridge: 'drives a playout server',
  coverage: 'writes a folder of frames for a host to collect; an answer cannot carry them',
  record: 'writes hand-in files for a host to collect; save is the door into the library',
  preview: 'serves a page for a person to watch in a browser; an answer cannot carry a playing graphic',
  // Decided 2026-12-07 (#769 item 6): the schema sits at its ceiling, which every MCP session pays
  // whether or not it touches a font, and adding a font is a once-per-brand step the skill runs in a
  // terminal. A server started with --root offers it (mcp-root.test.mjs): its agent may have none.
  fonts: 'adds a font once per brand; the schema every session pays is at its ceiling',
  psd: 'converts somebody\'s file once, before scaffold --svg, which a server without --root does not offer either (mcp-root.test.mjs)',
  productions: 'reads the logged-in account for an agent with a terminal, as profile does; the schema is at its ceiling',
  sheet: 'writes a spreadsheet for a person to fill in, once per graphic; the schema is at its ceiling',
  operate: 'needs a person at the open production page to allow it, and remembers what was read between presses; the schema is at its ceiling',
  profile: "reads the logged-in key's account once per session, in the terminal beside whoami; the schema is at its ceiling",
};

test('every verb is a terminal command, and every terminal command is a verb or named terminal-only', async () => {
  // The terminal's table is read from source: cli/src/index.ts runs the CLI when imported.
  const source = await fs.readFile(path.join(here, '..', 'src', 'index.ts'), 'utf8');
  const table = /const COMMANDS: Record<string, Command> = \{([^}]+)\}/.exec(source);
  assert.ok(table, 'the COMMANDS table moved - point this test at it');
  const terminal = [...table[1].matchAll(/^\s*(\w+):/gm)].map((m) => m[1]);
  const verbs = tools[0].inputSchema.properties.command.enum;
  assert.deepEqual(verbs.filter((v) => !terminal.includes(v)), [], 'a verb the terminal does not have');
  assert.deepEqual(terminal.filter((c) => !verbs.includes(c)).sort(), Object.keys(TERMINAL_ONLY).sort());
});

test('the tool states what it is, takes the arguments the docs promise, and says which verb reads each', () => {
  const [tool] = tools;
  assert.ok(tool.title && tool.title.length > 0, 'the tool has no title');
  assert.ok(tool.description && tool.description.length > 40, 'the tool has no usable description');
  const { properties, required } = tool.inputSchema;
  assert.deepEqual(Object.keys(properties).sort(), ['command', ...Object.keys(EXPECTED_ARGUMENTS)].sort(), 'arguments changed');
  assert.deepEqual(required, ['command'], 'only command is required; every verb checks its own');
  for (const [name, verbs] of Object.entries(EXPECTED_ARGUMENTS)) {
    const description = properties[name].description ?? '';
    assert.ok(description.startsWith(verbs.join('/')), `"${name}" should open with "${verbs.join('/')}", says: ${description}`);
  }
});

test('the server names itself noacg at the version the release tags', async () => {
  const info = await withServer(async (client) => client.getServerVersion());
  assert.equal(info.name, 'noacg');
  assert.equal(info.version, cliVersion());
});

// ------------------------------------------------------------------ the contract, with no bridge

test('docs answers off the shipped skill - no deployment, no browser, no key', async () => {
  const result = await withServer((client) => call(client, { command: 'docs', topic: 'contract' }));
  assert.notEqual(result.isError, true, 'docs must not need a deployment');
  assert.equal(result.content[0].type, 'text');
  assert.ok(result.content[0].text.length > 500, 'the contract reference came back empty');
});

test('save takes one "path" or several "paths" as one delivery, and refuses a mix before any browser', async () => {
  await withServer(async (client) => {
    const both = await call(client, { command: 'save', path: 'a', paths: ['b'] });
    assert.equal(both.isError, true);
    assert.match(both.content[0].text, /"path" or "paths", not both/);
    const named = await call(client, { command: 'save', paths: ['a', 'b'], name: 'Both' });
    assert.equal(named.isError, true);
    assert.match(named.content[0].text, /"name" names one graphic/);
    // Past the grammar, a set with no key is the ordinary no-login refusal.
    const unkeyed = await call(client, { command: 'save', paths: ['a', 'b'] });
    assert.equal(unkeyed.isError, true);
    assert.match(unkeyed.content[0].text, /noacg login/);
  });
});

test('scaffold checks "resolution" as the terminal does, and an argument the tool does not have is refused by name', async () => {
  await withServer(async (client) => {
    const size = await call(client, { command: 'scaffold', type: 'lower-third', out: path.join(os.tmpdir(), 'noacg-never-made'), resolution: 'upright' });
    assert.equal(size.isError, true);
    assert.match(size.content[0].text, /--resolution expects WIDTHxHEIGHT, as 1080x1920, got "upright"/);
    const unknown = await call(client, { command: 'docs', topic: 'contract', aspect: '9:16' });
    assert.equal(unknown.isError, true);
    assert.match(unknown.content[0].text, /aspect/);
  });
});

test('save "replace" is refused as the terminal refuses --replace, in the tool\'s words, before any browser (#3459)', async () => {
  const GRAPHIC = '2d9e5f60-7182-4c93-8db4-c5d6e7f8091a';
  await withServer(async (client) => {
    const named = await call(client, { command: 'save', path: 'a', replace: 'Strap' });
    assert.equal(named.isError, true);
    assert.match(named.content[0].text, /^"replace" needs the id of the library graphic/);
    const withProduction = await call(client, { command: 'save', path: 'a', replace: GRAPHIC, production: 'Evening' });
    assert.equal(withProduction.isError, true);
    assert.match(withProduction.content[0].text, /it does not take "production"\./);
    const several = await call(client, { command: 'save', paths: ['a', 'b'], replace: GRAPHIC });
    assert.match(several.content[0].text, /give one package/);
  });
});

test('an unknown doc topic is an error that names the topics, not a hang', async () => {
  const result = await withServer((client) => call(client, { command: 'docs', topic: 'no-such-topic' }));
  assert.equal(result.isError, true);
  const said = result.content.map((c) => c.text ?? '').join('\n');
  for (const topic of docTopics()) assert.ok(said.includes(topic), `the refusal should name "${topic}"`);
});

test('a verb without its argument, or with one it does not read, is a usage error naming the argument', async () => {
  const missing = [['docs', 'topic'], ['scaffold', 'out'], ['validate', 'path'], ['inspect', 'path'], ['screenshot', 'path'], ['save', 'path'], ['pack', 'paths']];
  await withServer(async (client) => {
    for (const [command, argument] of missing) {
      const result = await call(client, { command });
      assert.equal(result.isError, true, `${command} without ${argument} should refuse`);
      assert.ok(result.content[0].text.includes(`"${argument}"`), `${command}: the refusal should name "${argument}", said: ${result.content[0].text}`);
    }
    // A stray argument is refused before anything else happens - `docs` never reaches a bridge,
    // so a refusal here can only be the table saying no.
    const stray = await call(client, { command: 'docs', topic: 'contract', houseContract: false });
    assert.equal(stray.isError, true, 'docs with houseContract should refuse');
    assert.ok(stray.content[0].text.includes('"houseContract"'), `the refusal should name the stray argument, said: ${stray.content[0].text}`);
  });
});

test('pack shares only with a login and the user\'s own licence, name and description', async () => {
  // The share is opt-in (docs/AGENT_SAVE.md §8); its refusals need no bridge and send nothing.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-mcp-share-'));
  try {
    await withServer(async (client) => {
      const share = { license: 'cc-by-4.0', shownAs: 'Quizmaster K', description: 'A pub quiz' };
      const unsaved = await call(client, { command: 'pack', paths: [dir], name: 'Quiz', out: path.join(dir, 'q.noacgpack.json'), share });
      assert.equal(unsaved.isError, true);
      assert.match(unsaved.content[0].text, /noacg login/, `a share needs the Home copy, said: ${unsaved.content[0].text}`);
    });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('an unknown verb is refused by the schema itself, before dispatch', async () => {
  const result = await withServer((client) => call(client, { command: 'caspar' }));
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /validation/i, `the refusal should come from input validation, said: ${result.content[0].text}`);
});

test('docs "recipe <id>" returns the text `noacg docs recipe <id>` prints (agent-graphic-recipes AC-1)', async () => {
  const { readDoc } = await import('../dist/commands/docs.js');
  const [ok, unknown] = await withServer(async (client) => [
    await call(client, { command: 'docs', topic: 'recipe timer' }),
    await call(client, { command: 'docs', topic: 'recipe no-such-kind' }),
  ]);
  assert.notEqual(ok.isError, true);
  assert.equal(ok.content[0].text, await readDoc('recipe timer'));
  assert.equal(unknown.isError, true);
  assert.match(unknown.content.map((c) => c.text ?? '').join('\n'), /Recipes: .*timer/);
});

test('every doc topic is also a resource, so a client can read the contract without a tool call', async () => {
  const uris = await withServer(async (client) => (await client.listResources()).resources.map((r) => r.uri).sort());
  assert.deepEqual(uris, docTopics().map((t) => `noacg://docs/${t}`).sort());
});

test('a resource returns the same markdown the tool does', async () => {
  const [viaResource, viaTool] = await withServer(async (client) => [
    await client.readResource({ uri: 'noacg://docs/package' }),
    await call(client, { command: 'docs', topic: 'package' }),
  ]);
  assert.equal(viaResource.contents[0].mimeType, 'text/markdown');
  assert.equal(viaResource.contents[0].text, viaTool.content[0].text);
});

// ------------------------------------------------------------------ state renders, refused offline

const fixture = path.join(here, 'fixtures', 'state-timer');

test('the state-render arguments are checked before any bridge is reached', async () => {
  const refusals = [
    [{ command: 'screenshot', path: fixture, state: 'off', events: ['reveal'] }, /start from a Take/],
    [{ command: 'screenshot', path: fixture, at: 'soon' }, /"at" expects a duration/],
    [{ command: 'screenshot', path: fixture, background: 'red;x' }, /^"background" is transparent, checker, video/],
    [{ command: 'screenshot', path: fixture, screenshots: true }, /needs "events"/],
    [{ command: 'screenshot', path: fixture, events: ['reveal'], at: '2s', screenshots: true }, /put "wait:2s" among/],
    [{ command: 'types', screenshots: true }, /"screenshots" only with "type"/],
    [{ command: 'validate', path: fixture, background: 'video' }, /"background" only with "screenshots"/],
  ];
  await withServer(async (client) => {
    for (const [args, said] of refusals) {
      const result = await call(client, args);
      assert.equal(result.isError, true, `${JSON.stringify(args)} should refuse`);
      assert.match(result.content[0].text, said);
    }
  });
});

// ------------------------------------------------------------------ frame answers, offline

const jpeg = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(n)]);
const png = (n) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(n)]);

test('the limits keep the largest frame answer far inside a 10 MiB stdio message and a 60 s tool timeout', () => {
  assert.equal(MCP_LIMITS.stateFrames, 6, 'the cap the docs and the changelog say');
  // Base64 is 4/3 of the bytes; the labels and the report are a few kilobytes on top.
  assert.ok((MCP_LIMITS.imageBytes * 4) / 3 + 100_000 < 0.6 * 10 * 1024 * 1024, 'the image budget leaves no margin under 10 MiB');
  assert.ok(MCP_LIMITS.walkMs <= 20_000, 'the walk alone could take most of a 60 s timeout');
});

test('a frame answer says its type per frame, keeps to its image budget, and says what it left out and why', () => {
  const limits = { stateFrames: 2, imageBytes: 250, walkMs: 20_000 };
  const state = (via) => ({ shows: 'timer: Timer running', via, reached: [{ group: 'timer', state: 'running' }] });
  const content = framesContent(
    {
      frames: [
        { name: 'off', image: png(100) },
        { name: 'onair', image: jpeg(100) },
        { name: 'stress', image: jpeg(100) },
        { name: 'timer-running', image: jpeg(10), state: state(['startTimer']) },
      ],
      unshot: ['main: Revealed'],
      stopped: 'frames',
    },
    limits,
  );
  assert.deepEqual(content.filter((c) => c.type === 'image').map((c) => c.mimeType), ['image/png', 'image/jpeg', 'image/jpeg']);
  const said = content.filter((c) => c.type === 'text').map((c) => c.text);
  assert.ok(said.some((t) => /^stress: not returned: this answer is at its/.test(t)), said.join(' | '));
  assert.ok(said.includes('timer-running: timer: Timer running (screenshot events ["startTimer"])'), said.join(' | '));
  assert.ok(said.some((t) => t.startsWith('This answer carries at most 2 state frames. Not shot: main: Revealed.')), said.join(' | '));
  const timed = framesContent({ frames: [], unshot: ['main: Revealed'], stopped: 'time' }, limits).map((c) => c.text).join('\n');
  assert.match(timed, /stopped at its 20 s limit for one answer\. Not shot: main: Revealed/);
});

test('a press answer says what each press did, and names what it did not press or could not return', () => {
  const press = (op, more = {}) => ({ op, moved: [], values: [], threw: [], refused: false, unchanged: false, image: jpeg(1), ...more });
  const shot = {
    presses: [press('take', { moved: [{ group: 'main', from: 'off', to: 'on' }] }), press('goal', { values: [{ key: 'f1', from: '0', to: '1' }] }), press('reset', { unchanged: true, threw: ['noacgDispatch() threw: no'] })],
    sheets: [jpeg(100), jpeg(200), jpeg(10)],
    notRun: ['final'],
    stopped: 'time',
    notAsked: ['undo'],
    warnings: ['Machine controls: "goal" adjusts "f1", which is a hidden field, not a number.'],
  };
  const { content, isError } = pressesContent(shot, { stateFrames: 6, imageBytes: 250, walkMs: 20_000 });
  assert.equal(isError, true, 'a press that was asked for and not made is not a pass');
  const lines = content[0].text.split('\n');
  assert.equal(lines[0], '1. take: main off > on');
  assert.equal(lines[1], '2. goal: f1 "0" > "1"');
  assert.equal(lines[2], '3. reset: noacgDispatch() threw: no; looks the same as before once settled');
  assert.equal(lines[3], 'Note: Machine controls: "goal" adjusts "f1", which is a hidden field, not a number.');
  assert.match(lines[4], /^NOT TESTED, the time for one answer ran out: final\./);
  assert.equal(lines[5], 'Not asked for, so not tested: undo.');
  assert.equal(content.filter((c) => c.type === 'image').length, 1);
  assert.match(content.at(-1).text, /^Pictures 2 to 3 not returned/);
  assert.equal(pressesContent({ ...shot, notRun: [], stopped: undefined }).isError, false);
});

test('validate names the buttons its state frames do not show pressed', () => {
  const said = framesContent({ frames: [], unshot: [], unpressed: ['addPoint'] }).map((c) => c.text).join('\n');
  assert.match(said, /^Buttons no frame above shows pressed: addPoint\./);
  assert.deepEqual(framesContent({ frames: [], unshot: [], unpressed: [] }), []);
});

test('a state walk that fails part way keeps what came before it; a usage error still refuses', async () => {
  const template = { resolution: { width: 1920, height: 1080 } };
  const failing = (error) => ({ origin: 'http://127.0.0.1:1', compose: async () => '<!doctype html>', bench: { unbroken: () => undefined, newPage: async () => { throw error; } } });
  const shot = await shootValidateFrames(failing(new Error('the browser went away')), template, {});
  assert.equal(shot.failure, 'the browser went away');
  assert.deepEqual(shot.frames, []);
  // The MCP verb puts the validation report first and this after it, so the report stays.
  assert.equal(framesContent(shot).at(-1).text, 'Screenshots stopped part way: the browser went away');
  await assert.rejects(shootValidateFrames(failing(new UsageError('"background": "x" is not a CSS colour')), template, {}), UsageError);
});

// ------------------------------------------------------------------ state renders, live

const liveUrl = process.env.NOACG_URL?.replace(/\/+$/, '');
async function bridgeUp() {
  if (!liveUrl) return false;
  try {
    return (await fetch(`${liveUrl}/bridge`, { signal: AbortSignal.timeout(5000) })).ok;
  } catch {
    return false;
  }
}
const live = (await bridgeUp()) ? false : `no NoaCG bridge at NOACG_URL=${liveUrl ?? '(unset)'} - start a dev server and set NOACG_URL`;
const exec = promisify(execFile);
/** One scratch folder for the live tests' frames and package copy, removed when they are done. */
const scratch = live ? null : await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-mcp-'));
after(() => scratch && fs.rm(scratch, { recursive: true, force: true }));

/** The frame the terminal writes for the same request, to hold the MCP image against. */
async function terminalFrame(...flags) {
  const file = path.join(scratch, `${flags.join(' ').replace(/[^\w-]+/g, '_')}.png`);
  await exec(process.execPath, [cli, 'screenshot', fixture, '--out', file, ...flags], { env: { ...process.env, NOACG_URL: liveUrl } });
  return fs.readFile(file);
}
test('an answer with pictures says to open them where the client hands over file names', async () => {
  const { openedPictures } = await import('../dist/mcp.js');
  const picture = { type: 'image', data: 'AA==', mimeType: 'image/png' };
  const shown = openedPictures({ content: [picture, picture], isError: true });
  assert.equal(shown.isError, true, 'a failed answer stays failed');
  assert.equal(shown.content.length, 3, 'one line for all of its pictures');
  assert.match(shown.content[2].text, /open each file before you judge/);
  const words = { content: [{ type: 'text', text: 'ok' }] };
  assert.deepEqual(openedPictures(words), words, 'an answer without pictures says nothing about them');
});

const imageOf = (result) => Buffer.from(result.content.find((c) => c.type === 'image').data, 'base64');
const textOf = (result) => result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');

test('screenshot drives an event sequence to a moment, says the machine, and matches the terminal', { skip: live }, async () => {
  const result = await withServer((client) => call(client, { command: 'screenshot', path: fixture, events: ['startTimer'], at: '10.5s' }), liveUrl);
  assert.notEqual(result.isError, true, textOf(result));
  assert.match(textOf(result), /take > startTimer, then 10500 ms/);
  assert.match(textOf(result), /timer=running/);
  assert.ok(imageOf(result).equals(await terminalFrame('--event', 'startTimer', '--at', '10.5s')), "the MCP frame is the terminal's frame");
});

/** The width and height a baseline or progressive JPEG declares in its start-of-frame segment. */
function jpegSize(buf) {
  for (let i = 2; i < buf.length - 9; ) {
    const marker = buf[i + 1];
    if (marker === 0xc0 || marker === 0xc2) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

test('screenshot paints a background behind the graphic, and that frame comes back as a full-size JPEG', { skip: live }, async () => {
  const [plain, red] = await withServer(
    async (client) => [
      await call(client, { command: 'screenshot', path: fixture, events: ['reveal'] }),
      await call(client, { command: 'screenshot', path: fixture, events: ['reveal'], background: '#ff0000' }),
    ],
    liveUrl,
  );
  assert.notEqual(red.isError, true, textOf(red));
  // The terminal writes the same frame as PNG (screenshot-states.test.mjs); over MCP a frame with
  // no alpha to keep is JPEG, at the graphic's own size, and a transparent one stays PNG.
  assert.equal(plain.content.find((c) => c.type === 'image').mimeType, 'image/png');
  assert.equal(red.content.find((c) => c.type === 'image').mimeType, 'image/jpeg');
  assert.deepEqual(jpegSize(imageOf(red)), { width: 1920, height: 1080 });
  assert.ok(imageOf(red).length < 200_000, `a red frame is ${imageOf(red).length} bytes`);
});

test('validate with screenshots returns a frame per state the events reach, and the events that reach it', { skip: live }, async () => {
  const pkg = path.join(scratch, 'pkg');
  await fs.cp(fixture, pkg, { recursive: true });
  const [overVideo, transparent] = await withServer(
    async (client) => [
      await call(client, { command: 'validate', path: pkg, screenshots: true, background: 'video' }),
      await call(client, { command: 'validate', path: pkg, screenshots: true }),
    ],
    liveUrl,
  );
  const labels = overVideo.content.map((c, i) => (c.type === 'text' && overVideo.content[i + 1]?.type === 'image' ? c.text : null)).filter(Boolean);
  assert.deepEqual(labels.slice(0, 3), ['off:', 'onair:', 'stress:']);
  assert.ok(labels.some((l) => l.startsWith('timer-running:') && l.includes('["startTimer"]')), `labels: ${labels.join(' | ')}`);
  assert.ok(labels.some((l) => l.startsWith('main-revealed:')), `labels: ${labels.join(' | ')}`);
  // Over the plate every frame is JPEG and the answer is small (6.1 MB of PNG before); a frame
  // with nothing behind it keeps its alpha as PNG.
  const types = (r) => [...new Set(r.content.filter((c) => c.type === 'image').map((c) => c.mimeType))];
  assert.deepEqual(types(overVideo), ['image/jpeg']);
  assert.deepEqual(types(transparent), ['image/png']);
  assert.ok(JSON.stringify(overVideo).length < 1_000_000, `the answer over the plate is ${JSON.stringify(overVideo).length} characters`);
});

test('a graphic with more buttons than validate has frames gets every asked action pressed and pictured, and the rest named', { skip: live }, async () => {
  const pkg = path.join(scratch, 'scorebug');
  const ops = ['goalA', 'goalA', 'goalB', 'clockStart', 'wait:3s', 'clockStop', 'clockReset', 'interval', 'resumePlay', 'final'];
  const [made, all, some] = await withServer(
    async (client) => [
      await call(client, { command: 'scaffold', type: 'scorebug', out: pkg }),
      await call(client, { command: 'screenshot', path: pkg, events: ops, screenshots: true, background: 'video' }),
      await call(client, { command: 'screenshot', path: pkg, events: ['goalA'], screenshots: true }),
    ],
    liveUrl,
  );
  assert.notEqual(made.isError, true, textOf(made));
  assert.notEqual(all.isError, true, textOf(all));
  const lines = all.content[0].text.split('\n');
  assert.equal(lines.length, ops.length + 1, `the Take and every press, and nothing left to name: ${all.content[0].text}`);
  assert.match(lines[2], /^3\. goalA: .*"1" > "2"/, 'the second goal counts from the first');
  assert.equal(all.content.filter((c) => c.type === 'image').length, 2, 'eleven frames, nine to a picture');
  assert.ok(JSON.stringify(all).length < 2_000_000);
  assert.match(textOf(some), /Not asked for, so not tested: .*clockReset.*final/);
});

test('presses the time ran out for are named, never passed over', { skip: live }, async () => {
  const before = process.env.NOACG_URL;
  process.env.NOACG_URL = liveUrl;
  const bridge = await BridgeClient.connect();
  try {
    const { bytes, fileName } = await readPackageInput(fixture);
    const { template } = (await bridge.readPackage(bytes, fileName)).imported;
    const shot = await shootPresses(bridge, template, { state: 'onair', values: null, events: ['addPoint', 'reveal'], args: TERMINAL_ARGS, until: Date.now() - 1 });
    assert.deepEqual([shot.presses.length, shot.sheets.length], [0, 0]);
    assert.deepEqual(shot.notRun, ['take', 'addPoint', 'reveal']);
    assert.match(describePresses(shot, 'Again.')[0], /^NOT TESTED, the time for one answer ran out: take, addPoint, reveal\. Again\./);
  } finally {
    await bridge.close();
    await closeBrowser();
    process.env.NOACG_URL = before;
  }
});

test('a press that validate warns about is named by screenshot too, in one frame and in one per press (#4194)', { skip: live }, async () => {
  const pkg = path.join(scratch, 'hidden-figure');
  await fs.cp(fixture, pkg, { recursive: true });
  const html = path.join(pkg, 'timer_fixture.html');
  const source = await fs.readFile(html, 'utf8');
  const field = source.indexOf('"f2"');
  const kind = source.indexOf('"number"', field);
  assert.ok(field > 0 && kind > field);
  await fs.writeFile(html, `${source.slice(0, kind)}"hidden"${source.slice(kind + 8)}`);
  const script = path.join(pkg, 'js', 'template.js');
  const code = await fs.readFile(script, 'utf8');
  assert.ok(code.includes('"label": "Add point"'));
  await fs.writeFile(script, code.replace('"label": "Add point"', '"label": "Add {f9|point}"'));
  const warning = /Machine controls: "addPoint" adjusts "f2", which is a hidden field, not a number/;
  const [checked, one, each, other] = await withServer(
    async (client) => [
      await call(client, { command: 'validate', path: pkg, bench: false }),
      await call(client, { command: 'screenshot', path: pkg, events: ['addPoint'] }),
      await call(client, { command: 'screenshot', path: pkg, events: ['addPoint'], screenshots: true }),
      await call(client, { command: 'screenshot', path: pkg, events: ['reveal'] }),
    ],
    liveUrl,
  );
  for (const answer of [checked, one, each]) {
    assert.match(textOf(answer), warning);
    assert.match(textOf(answer), /Machine controls: the "addPoint" label names \{f9\}/);
  }
  assert.doesNotMatch(textOf(other), warning, 'only the press that was made');
});

test('a refusal names the argument the caller used, not the terminal flag', { skip: live }, async () => {
  const [event, colour] = await withServer(
    async (client) => [
      await call(client, { command: 'screenshot', path: fixture, events: ['goalA'] }),
      await call(client, { command: 'screenshot', path: fixture, background: 'notacolour' }),
    ],
    liveUrl,
  );
  assert.equal(event.isError, true);
  assert.match(textOf(event), /^"events" entry "goalA": not an event this graphic declares/);
  assert.equal(colour.isError, true);
  assert.match(textOf(colour), /^"background": "notacolour" is not a CSS colour/);
  for (const r of [event, colour]) assert.ok(!/--event|--background/.test(textOf(r)), textOf(r));
});


test('record arguments reach verb validation and retain string value constraints', async () => {
  await withServer(async client => {
    for (const [args, missing] of [
      [{ command: 'scaffold', values: { f0: 'Name' } }, 'out'],
      [{ command: 'screenshot', data: { f0: 'Name' } }, 'path'],
      [{ command: 'save', rundown: [{ graphic: 'demo', values: { f0: 'Name' } }] }, 'path'],
    ]) {
      const result = await call(client, args);
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, new RegExp('needs .*' + missing));
    }
    for (const [command, key] of [['scaffold', 'values'], ['screenshot', 'data']]) {
      const result = await call(client, { command, [key]: { f0: 12 } });
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /[Ii]nvalid/);
    }
  });
});
