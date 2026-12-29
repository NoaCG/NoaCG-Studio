// Does the door notice it is serving last month's instructions?
//
// A Claude Code or Codex marketplace never updates itself, so a plugin installed once keeps the
// skill text it was installed with - on this laptop, for nineteen days, with nothing on screen
// saying so (https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/nothing-tells-a-user-their-installed-noacg-plugin-is-stale.md). The row
// `noacg doctor` prints about it is only worth anything if it is never WRONG, so what is covered
// here is mostly the refusals: an unreadable install, a version that could only be guessed, and a
// plugin with two versions cached all have to end in silence rather than a confident number.
//
// Everything runs against fake config directories, so the test says the same thing on a machine
// with the plugin installed, without it, or with a stale copy - and it never reads the real
// ~/.claude. `doctor` is spawned with a browser path that cannot exist and a planted registry
// cache, which keeps it offline and fast: the two version rows print before either matters.
//
// Run `npm run build` first - this drives the built `dist/`.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { folderSkills, installedPlugins } from '../dist/skillVersion.js';
import { isBehind } from '../dist/npmLatest.mjs';
import { BrowserDidNotStart, noBrowser } from '../dist/browser.js';

/** `s` as a regular expression that matches it literally. */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');

/** A scratch config directory, removed when the test that asked for it ends. */
async function tempDir(t, name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `noacg-${name}-`));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A plugin as a harness caches it: `plugins/cache/<marketplace>/<plugin>/<version>/`. */
async function plantPlugin(home, { marketplace = 'noacg-studio', name = 'noacg', dir, manifest, manifestVersion, skill = true, launcher = false } = {}) {
  const root = path.join(home, 'plugins', 'cache', marketplace, name, dir);
  if (launcher) {
    await fs.mkdir(root, { recursive: true });
    await fs.writeFile(path.join(root, 'mcp-server.mjs'), '// launcher\n');
  }
  if (skill) {
    await fs.mkdir(path.join(root, 'skills', 'noacg-graphic'), { recursive: true });
    await fs.writeFile(path.join(root, 'skills', 'noacg-graphic', 'SKILL.md'), '# skill\n');
  }
  if (manifest) {
    await fs.mkdir(path.join(root, manifest), { recursive: true });
    await fs.writeFile(path.join(root, manifest, 'plugin.json'), JSON.stringify({ name, version: manifestVersion }));
  }
  return root;
}

/** The harness's own install record, which names the ACTIVE install path. */
async function plantIndex(home, plugins) {
  await fs.mkdir(path.join(home, 'plugins'), { recursive: true });
  await fs.writeFile(path.join(home, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins }));
}

/** `installedPlugins()` reads the environment, so every case runs with both homes pinned. */
async function withHomes(claudeHome, codexHome, fn) {
  const before = { c: process.env.CLAUDE_CONFIG_DIR, x: process.env.CODEX_HOME };
  process.env.CLAUDE_CONFIG_DIR = claudeHome;
  process.env.CODEX_HOME = codexHome;
  try {
    return await fn();
  } finally {
    if (before.c === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before.c;
    if (before.x === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = before.x;
  }
}

test('no plugin installed is silence, not an error', async (t) => {
  const empty = await tempDir(t, 'empty');
  const skills = await withHomes(path.join(empty, 'claude'), path.join(empty, 'codex'), installedPlugins);
  assert.deepEqual(skills, [], 'a terminal user who never installed a plugin has nothing to report');
});

test('the version comes from the manifest beside the skill, never from the directory name', async (t) => {
  // The two disagree on purpose: a cache directory is named by whoever wrote it, and the whole
  // point of this command is that it states a measured version rather than a plausible one.
  const home = await tempDir(t, 'claude');
  const root = await plantPlugin(home, { dir: '9.9.9', manifest: '.claude-plugin', manifestVersion: '0.2.0' });
  await plantIndex(home, { 'noacg@noacg-studio': [{ scope: 'user', installPath: root, version: '9.9.9' }] });

  const [skill, ...rest] = await withHomes(home, path.join(home, 'no-codex'), installedPlugins);
  assert.equal(rest.length, 0);
  assert.equal(skill.version, '0.2.0');
  assert.equal(skill.harness, 'Claude Code');
  assert.equal(skill.plugin, 'noacg@noacg-studio');
  assert.equal(skill.update, 'claude plugin marketplace update noacg-studio && claude plugin update noacg@noacg-studio');
});

test('a skill folder with no manifest beside it is reported as nothing', async (t) => {
  // How a Codex user without `codex plugin` installs it: copy skills/noacg-graphic/ by hand
  // (cli/README.md). There is no version anywhere in those files, so there is nothing to say.
  const home = await tempDir(t, 'manifestless');
  await plantPlugin(home, { dir: '0.3.3' });
  const skills = await withHomes(home, path.join(home, 'no-codex'), installedPlugins);
  assert.deepEqual(skills, []);
});

test('a plugin with two versions cached and no install record is ambiguous, so silent', async (t) => {
  const home = await tempDir(t, 'codex');
  await plantPlugin(home, { dir: '0.2.0', manifest: '.codex-plugin', manifestVersion: '0.2.0' });
  const skills = await withHomes(path.join(home, 'no-claude'), home, installedPlugins);
  assert.equal(skills.length, 1, 'one cached version is unambiguous - that one is the install');
  assert.equal(skills[0].harness, 'Codex');
  assert.equal(skills[0].update, 'codex plugin marketplace remove noacg-studio && codex plugin marketplace add NoaCG/NoaCG-Studio --sparse .claude-plugin --sparse cli && codex plugin add noacg@noacg-studio');

  await plantPlugin(home, { dir: '0.3.3', manifest: '.codex-plugin', manifestVersion: '0.3.3' });
  const both = await withHomes(path.join(home, 'no-claude'), home, installedPlugins);
  assert.deepEqual(both, [], 'with two cached versions, which one a session loaded is a guess');
});

test('the noacg-mcp launcher is found by its name and file, and no other plugin is', async (t) => {
  const home = await tempDir(t, 'launcher');
  const root = await plantPlugin(home, { name: 'noacg-mcp', dir: '0.10.0', manifest: '.claude-plugin', manifestVersion: '0.10.0', skill: false, launcher: true });
  const other = await plantPlugin(home, { name: 'someone-else', dir: '1.0.0', manifest: '.claude-plugin', manifestVersion: '1.0.0', skill: false, launcher: true });
  await plantIndex(home, {
    'noacg-mcp@noacg-studio': [{ scope: 'user', installPath: root }],
    'someone-else@noacg-studio': [{ scope: 'user', installPath: other }],
  });
  const found = await withHomes(home, path.join(home, 'no-codex'), installedPlugins);
  assert.deepEqual(found.map((p) => [p.kind, p.plugin, p.version]), [['mcp', 'noacg-mcp@noacg-studio', '0.10.0']]);

  // Uninstalled: the record no longer lists it, and its cache folder left behind is not an install.
  await plantIndex(home, { 'someone-else@noacg-studio': [{ scope: 'user', installPath: other }] });
  assert.deepEqual(await withHomes(home, path.join(home, 'no-codex'), installedPlugins), []);
});

test('isBehind orders releases and refuses everything it cannot order', () => {
  assert.equal(isBehind('0.2.0', '0.3.3'), true);
  assert.equal(isBehind('0.3.3', '0.3.3'), false);
  assert.equal(isBehind('0.3.4', '0.3.3'), false, 'a checkout built ahead of the release is not stale');
  assert.equal(isBehind('0.9.0', '1.0.0'), true);
  assert.equal(isBehind('0.10.0', '0.9.0'), false, 'numeric, not lexical');
  assert.equal(isBehind('0.3.3-rc.1', '0.3.3'), false, 'a prerelease of the same triple is not behind it');
  for (const bad of [null, undefined, '', 'latest', 'v0.3.3', '0.3']) {
    assert.equal(isBehind(bad, '0.3.3'), false, `"${bad}" is unknown, and unknown is not behind`);
    assert.equal(isBehind('0.3.3', bad), false, `"${bad}" is unknown, and nothing is behind unknown`);
  }
});

/** `noacg doctor` against the fake config directories under `home` and the planted `latest` in
 *  `cache`. Its browser cannot exist: doctor reports it as missing and never opens one, so a run
 *  costs no browser launch and no network. */
function runDoctor(home, cache, cwd = home, agent = {}, flags = []) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(DIST, 'index.js'), 'doctor', ...flags], {
      cwd,
      env: {
        ...process.env,
        // Whichever agent runs these tests, the command sees the one the test names, or none.
        CLAUDECODE: '', CODEX_THREAD_ID: '', ANTIGRAVITY_AGENT: '', AGENT: '',
        ...agent,
        // The personal skill folders live under the home directory: never this machine's own.
        HOME: home,
        USERPROFILE: home,
        CLAUDE_CONFIG_DIR: home,
        CODEX_HOME: path.join(home, 'no-codex'),
        NOACG_CLI_LATEST_CACHE_FILE: cache,
        NOACG_BROWSER: path.join(home, 'no-such-browser'),
      },
    });
    let stdout = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.resume();
    child.on('close', (code) => resolve({ stdout, code }));
  });
}

test('doctor names the stale install and the command that fixes it', async (t) => {
  const home = await tempDir(t, 'doctor');
  const root = await plantPlugin(home, { dir: '0.2.0', manifest: '.claude-plugin', manifestVersion: '0.2.0' });
  await plantIndex(home, { 'noacg@noacg-studio': [{ scope: 'user', installPath: root }] });
  // A planted registry cache keeps the run offline; `latest` equal to whatever this CLI is means
  // the second row - the CLI's own staleness - stays silent and cannot be confused with the first.
  const cache = path.join(home, 'latest.json');
  const { version } = JSON.parse(await fs.readFile(path.join(DIST, '..', 'package.json'), 'utf8'));
  await fs.writeFile(cache, JSON.stringify({ latest: version, checkedAt: Date.now() }));

  const run = () => runDoctor(home, cache);

  const stale = await run();
  assert.match(stale.stdout, /skill plugin 0\.2\.0 in Claude Code, but this CLI ships /);
  assert.match(stale.stdout, /run: claude plugin marketplace update noacg-studio\n +then: claude plugin update noacg@noacg-studio$/m);
  assert.doesNotMatch(stale.stdout, /^update /m, 'the CLI matches the planted latest, so it says nothing about itself');

  // The same run with the version the CLI ships: no row at all.
  await fs.writeFile(path.join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'noacg', version }));
  const current = await run();
  assert.doesNotMatch(current.stdout, /^skill/m, 'matching versions print nothing');
  assert.equal(current.code, stale.code, 'a version row never changes the exit code');

  // The ordinary machine: the CLI and the plugin were installed on the same day and are equally
  // old. Measured against the CLI alone they agree and nothing is said, and the user would hear
  // about the skill only on the doctor run AFTER the one that told them to update the CLI.
  await fs.writeFile(cache, JSON.stringify({ latest: '9.9.9', checkedAt: Date.now() }));
  // The CLI itself is not told to move to npm's latest: it already runs what the plugin runs, and a
  // newer CLI is what the plugin's launcher would skip. Updating the plugin comes first.
  const bothOld = await run();
  assert.match(bothOld.stdout, new RegExp(`^skill plugin ${escapeRe(version)} in Claude Code, but npm's latest is 9\\.9\\.9`, 'm'));
  assert.doesNotMatch(bothOld.stdout, /^update /m, 'the CLI matches the plugin, so it is not told to move');
  assert.doesNotMatch(bothOld.stdout, /@latest/);
});

test('an old plugin of another agent is not told as the one this session uses (#5097)', async (t) => {
  const home = await tempDir(t, 'doctor-agent');
  const root = await plantPlugin(home, { dir: '0.2.0', manifest: '.claude-plugin', manifestVersion: '0.2.0' });
  await plantIndex(home, { 'noacg@noacg-studio': [{ scope: 'user', installPath: root }] });
  const cache = path.join(home, 'latest.json');
  await fs.writeFile(cache, JSON.stringify({ latest: '0.2.0', checkedAt: Date.now() }));
  const run = async (agent) => (await runDoctor(home, cache, home, agent)).stdout;
  const none = await run({});
  assert.match(none, /^skill plugin 0\.2\.0 in Claude Code/m);
  assert.equal(await run({ CLAUDECODE: '1' }), none, 'its own agent hears it as before');
  assert.equal(await run({ CLAUDECODE: '1', CODEX_THREAD_ID: 't' }), none, 'so does a session with two marks');
  for (const [mark, name] of [['CODEX_THREAD_ID', 'Codex'], ['ANTIGRAVITY_AGENT', 'Antigravity']]) {
    const other = await run({ [mark]: 't' });
    assert.match(other, new RegExp(`^other agent  the skill plugin in Claude Code is 0\\.2\\.0, this CLI ships .* - this session in ${name} does not use it$`, 'm'));
    assert.doesNotMatch(other, /^skill plugin|claude plugin/m);
  }
  // The other way round, with the launcher, and nothing left out of --json.
  const codex = path.join(home, 'no-codex');
  await plantPlugin(codex, { name: 'noacg-mcp', dir: '0.1.0', manifest: '.codex-plugin', manifestVersion: '0.1.0', skill: false, launcher: true });
  const both = await run({ CLAUDECODE: '1' });
  assert.match(both, /^skill plugin 0\.2\.0 in Claude Code/m);
  assert.match(both, /^other agent  the mcp plugin in Codex is 0\.1\.0, .* - this session in Claude Code does not use it$/m);
  const json = JSON.parse((await runDoctor(home, cache, home, { CLAUDECODE: '1' }, ['--json'])).stdout);
  assert.match(json.mcpPlugins[0].update, /codex plugin/);
});

/** A doctor run against fake config directories, a planted `latest` and no browser. */
async function doctorWith(t, { latest, plugins = [] }) {
  const home = await tempDir(t, 'doctor-pin');
  const entries = {};
  for (const p of plugins) {
    const root = await plantPlugin(home, { ...p, dir: p.manifestVersion, manifest: '.claude-plugin' });
    entries[`${p.name ?? 'noacg'}@noacg-studio`] = [{ scope: 'user', installPath: root }];
  }
  await plantIndex(home, entries);
  const cache = path.join(home, 'latest.json');
  await fs.writeFile(cache, JSON.stringify({ latest, checkedAt: Date.now() }));
  return (await runDoctor(home, cache)).stdout;
}

test('doctor recommends the CLI version the installed plugin runs, never one its launcher skips', async (t) => {
  // #863: the noacg-mcp launcher runs only the CLI version on its own manifest. Telling its user
  // to install npm's latest moves them onto the slower npx path whenever the plugin is older.
  const mcp = { name: 'noacg-mcp', skill: false, launcher: true };

  // The plugin is ahead of this CLI: name the plugin's version, not latest.
  const ahead = await doctorWith(t, { latest: '9.9.9', plugins: [{ ...mcp, manifestVersion: '9.9.8' }] });
  assert.match(ahead, /^update {7}the installed plugin uses @noacg\/cli 9\.9\.8 - run: npm i -g @noacg\/cli@9\.9\.8$/m);
  assert.match(ahead, /^mcp plugin {3}9\.9\.8 in Claude Code, but npm's latest is 9\.9\.9/m, 'a newer plugin is named separately');
  assert.doesNotMatch(ahead, /@latest/);

  // The launcher wins over the skill: the skill plugin is newer, but 9.9.7 is what would run.
  const both = await doctorWith(t, {
    latest: '9.9.9',
    plugins: [{ ...mcp, manifestVersion: '9.9.7' }, { manifestVersion: '9.9.9' }],
  });
  assert.match(both, /^update {7}the installed plugin uses @noacg\/cli 9\.9\.7 - run: npm i -g @noacg\/cli@9\.9\.7$/m);
  assert.match(both, /^mcp plugin {3}9\.9\.7 in Claude Code, but npm's latest is 9\.9\.9/m);
  assert.doesNotMatch(both, /@latest/);

  // A skill plugin alone pins the same way: its setup reference says to run its own version.
  const skillOnly = await doctorWith(t, { latest: '9.9.9', plugins: [{ manifestVersion: '9.9.9' }] });
  assert.match(skillOnly, /^update {7}the installed plugin uses @noacg\/cli 9\.9\.9 - run: npm i -g @noacg\/cli@9\.9\.9$/m);
  assert.doesNotMatch(skillOnly, /NEWER|@latest/);

  // A plugin ahead of npm names a version npm does not have yet, so nothing is advised.
  const unpublished = await doctorWith(t, { latest: '9.9.8', plugins: [{ ...mcp, manifestVersion: '9.9.9' }] });
  assert.doesNotMatch(unpublished, /^update /m);

  // With no plugin at all, latest is still the advice.
  const none = await doctorWith(t, { latest: '9.9.9' });
  assert.match(none, /^update {7}npm's latest @noacg\/cli is 9\.9\.9 - run: npm i -g @noacg\/cli@latest$/m);
});

test('a doctor that is not ready ends with one line naming what failed and the fix (#769)', async (t) => {
  // The setup prompt used to ask an agent to infer failure from "browser NONE" inside a report
  // that otherwise reads as a success. The last line now says it, beside the non-zero exit.
  const home = await tempDir(t, 'doctor-not-ready');
  const cache = path.join(home, 'latest.json');
  const { version } = JSON.parse(await fs.readFile(path.join(DIST, '..', 'package.json'), 'utf8'));
  await fs.writeFile(cache, JSON.stringify({ latest: version, checkedAt: Date.now() }));
  const { stdout, code } = await runDoctor(home, cache);
  assert.notEqual(code, 0);
  const last = stdout.trimEnd().split('\n').pop();
  // runDoctor points NOACG_BROWSER at a file that does not exist, so the line names that setting.
  assert.match(last, /^NOT READY: NOACG_BROWSER \(.*no-such-browser\) does not start a browser\. Point it at a Chromium executable, or unset it/);
});

test('a browser that is there and does not start is never called missing (#4893)', () => {
  const missing = (label) => ({ label, said: label === 'Chromium (Playwright)' ? "browserType.launch: Executable doesn't exist at /x/chrome" : `browserType.launch: Chromium distribution 'x' is not found at /x` });
  const closed = { label: 'Google Chrome', said: 'browserType.launch: Target page, context or browser has been closed' };
  const others = [missing('Microsoft Edge'), missing('Chromium (Playwright)')];

  const blocked = noBrowser([closed, ...others], false);
  assert.ok(blocked instanceof BrowserDidNotStart);
  assert.match(blocked.message, /^Google Chrome is installed but could not start here\. A sandbox/);
  assert.doesNotMatch(blocked.message, /Install/);
  assert.match(blocked.message, /has been closed/, 'the details stay');

  const none = noBrowser([missing('Google Chrome'), ...others], false);
  assert.match(none.message, /^No Chromium found .*Install Google Chrome/);
  const unsupported = { label: 'Chromium (Playwright)', said: 'browserType.launch: chromium-headless-shell is not supported on <unknown>' };
  assert.match(noBrowser([missing('Google Chrome'), missing('Microsoft Edge'), unsupported], false).message, /^No Chromium found/);
  // NOACG_BROWSER can name a file that is no browser at all.
  assert.match(noBrowser([{ ...closed, label: 'NOACG_BROWSER (/bin/ls)' }], true).message, /^No Chromium found/);
});

/** A skill folder as the setup and the trials hand it over: SKILL.md with its front matter, and
 *  the CLI pin in its text, the way cli/scripts/build-skill.mjs stamps every copy. */
async function plantFolderSkill(skillsDir, { folder = 'noacg-graphic', name = 'graphic', pin } = {}) {
  const dir = path.join(skillsDir, folder);
  await fs.mkdir(dir, { recursive: true });
  const pinLine = pin ? `Run \`npx -y @noacg/cli@${pin} <command>\` when nothing is installed.\n` : '';
  await fs.writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Make a NoaCG graphic.\n---\n\n# Make a NoaCG graphic\n\n${pinLine}`);
  return dir;
}

test('folder copies of the skill: project ones up the tree, personal ones, never another skill', async (t) => {
  const home = await tempDir(t, 'folders');
  const project = path.join(home, 'work', 'show');
  const nested = path.join(project, 'graphics');
  await fs.mkdir(path.join(project, '.git'), { recursive: true });
  // Above the repository: no harness loads it for a session started inside.
  await plantFolderSkill(path.join(home, 'work', '.claude', 'skills'), { pin: '0.9.0' });
  await fs.mkdir(nested, { recursive: true });
  const claudeCopy = await plantFolderSkill(path.join(project, '.claude', 'skills'), { pin: '0.12.4' });
  const codexCopy = await plantFolderSkill(path.join(project, '.agents', 'skills'), { name: 'noacg-graphic', pin: '0.11.0' });
  const personal = await plantFolderSkill(path.join(home, 'claude', 'skills'), { folder: 'mine' });
  // Another skill in the same folder, and one that only borrows the name, are not the NoaCG skill.
  await plantFolderSkill(path.join(project, '.claude', 'skills'), { folder: 'other', name: 'other', pin: '1.0.0' });
  const borrowed = path.join(project, '.claude', 'skills', 'borrowed');
  await fs.mkdir(borrowed, { recursive: true });
  await fs.writeFile(path.join(borrowed, 'SKILL.md'), '---\nname: graphic\ndescription: Draw charts.\n---\n');

  const before = { h: process.env.HOME };
  process.env.HOME = home;
  t.after(() => { if (before.h === undefined) delete process.env.HOME; else process.env.HOME = before.h; });
  const copies = await withHomes(path.join(home, 'claude'), path.join(home, 'codex'), () => folderSkills(nested));
  assert.deepEqual(copies, [
    { harness: 'Claude Code', scope: 'project', version: '0.12.4', path: claudeCopy },
    { harness: 'Codex', scope: 'project', version: '0.11.0', path: codexCopy },
    { harness: 'Claude Code', scope: 'personal', version: null, path: personal },
  ]);
});

test('doctor names the skill copy a session started here follows, beside the plugin (#769)', async (t) => {
  // The trial's confusion, planted: a current project copy, and an old plugin on the machine.
  const home = await tempDir(t, 'doctor-folder');
  const { version } = JSON.parse(await fs.readFile(path.join(DIST, '..', 'package.json'), 'utf8'));
  const root = await plantPlugin(home, { dir: '0.2.0', manifest: '.claude-plugin', manifestVersion: '0.2.0' });
  await plantIndex(home, { 'noacg@noacg-studio': [{ scope: 'user', installPath: root }] });
  const project = path.join(home, 'show');
  const copy = await plantFolderSkill(path.join(project, '.claude', 'skills'), { pin: version });
  const cache = path.join(home, 'latest.json');
  await fs.writeFile(cache, JSON.stringify({ latest: version, checkedAt: Date.now() }));

  const current = await runDoctor(home, cache, project);
  assert.ok(current.stdout.includes(`skill folder ${version} for Claude Code sessions started here: ${copy}\n`), current.stdout);
  assert.match(current.stdout, /^skill plugin 0\.2\.0 in Claude Code, but this CLI ships /m, 'the plugin row says it is the plugin');

  // An old folder copy says so, and where the current one is.
  await plantFolderSkill(path.join(project, '.claude', 'skills'), { pin: '0.1.0' });
  const old = await runDoctor(home, cache, project);
  assert.match(old.stdout, new RegExp(`^skill folder 0\\.1\\.0 for Claude Code sessions started here: .+ - older than this CLI's ${escapeRe(version)}; replace that folder with .+noacg-graphic$`, 'm'));
  assert.equal(old.code, current.code, 'a skill row never changes the exit code');
});

test('a skill folder that is a symlink to one shared copy is still found', async (t) => {
  const home = await tempDir(t, 'linked');
  const shared = await plantFolderSkill(path.join(home, 'shared'), { pin: '0.12.4' });
  const project = path.join(home, 'show');
  await fs.mkdir(path.join(project, '.claude', 'skills'), { recursive: true });
  const link = path.join(project, '.claude', 'skills', 'noacg-graphic');
  await fs.symlink(shared, link, 'dir');
  const copies = await withHomes(path.join(home, 'claude'), path.join(home, 'codex'), () => folderSkills(project));
  assert.deepEqual(copies.filter((c) => c.scope === 'project'), [{ harness: 'Claude Code', scope: 'project', version: '0.12.4', path: link }]);
});

test('skill install antigravity: a new copy, an older one replaced, another skill left alone (#4510)', async (t) => {
  const home = await tempDir(t, 'antigravity');
  const skills = path.join(home, '.gemini', 'config', 'skills');
  const folder = path.join(skills, 'noacg-graphic');
  const { version } = JSON.parse(await fs.readFile(path.join(DIST, '..', 'package.json'), 'utf8'));
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const install = async (...words) => {
    const run = spawnSync(process.execPath, [path.join(DIST, 'index.js'), 'skill', 'install', ...words, '--json'], { env, encoding: 'utf8' });
    return { code: run.status, stdout: run.stdout, said: run.stdout + run.stderr };
  };
  const shipped = await fs.readdir(path.join(DIST, '..', 'skill', 'noacg-graphic'), { recursive: true });

  assert.deepEqual(JSON.parse((await install('antigravity')).stdout), { ok: true, path: folder, version, replaced: null });
  assert.deepEqual((await fs.readdir(folder, { recursive: true })).sort(), shipped.sort());

  // An older copy goes whole, a file the skill no longer has included, and doctor names it before.
  await fs.rm(folder, { recursive: true });
  await plantFolderSkill(skills, { name: 'noacg-graphic', pin: '0.1.0' });
  await fs.writeFile(path.join(folder, 'gone.md'), 'old');
  const cache = path.join(home, 'latest.json');
  await fs.writeFile(cache, JSON.stringify({ latest: version, checkedAt: Date.now() }));
  const old = await runDoctor(home, cache, home);
  assert.match(old.stdout, /^skill folder 0\.1\.0 for every Antigravity session: .+; run: noacg skill install antigravity$/m);
  assert.deepEqual(JSON.parse((await install('antigravity')).stdout).replaced, { version: '0.1.0' });
  assert.deepEqual((await fs.readdir(folder, { recursive: true })).sort(), shipped.sort());
  assert.deepEqual(await fs.readdir(skills), ['noacg-graphic'], 'nothing is left beside it');

  await fs.writeFile(path.join(folder, 'SKILL.md'), '---\nname: mine\n---\n');
  const refused = await install('antigravity');
  assert.notEqual(refused.code, 0);
  assert.match(refused.said, /is not the NoaCG skill/);
  assert.match(await fs.readFile(path.join(folder, 'SKILL.md'), 'utf8'), /name: mine/);
  assert.match((await install('codex')).said, /the noacg plugin brings the skill/);
});
