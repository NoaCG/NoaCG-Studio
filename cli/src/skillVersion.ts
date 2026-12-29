// Which NoaCG plugins this machine actually has installed - the `noacg` plugin carrying the
// `noacg-graphic` skill, and the `noacg-mcp` launcher - at which version, and how to update them.
//
// Nothing auto-updates a Claude Code or Codex marketplace. A plugin installed once keeps the skill
// text it was installed with - measured on this laptop 2026-09-16 (
// https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/nothing-tells-a-user-their-installed-noacg-plugin-is-stale.md): `claude plugin list` reported
// noacg@noacg-studio 0.2.0 while the marketplace shipped 0.3.3, and the SKILL.md a session loaded
// was eleven lines shorter than the repository's. The plugin reports itself as enabled either way,
// so a user has no reason to suspect anything. `noacg doctor` is where that becomes visible.
//
// HOW DOCTOR LEARNS THE VERSION. The backlog names two routes, and this is the second one: read
// the plugin manifest sitting next to the skill on disk. The first route - have the skill's own
// command lines pass the version they were loaded from - was rejected, for one decisive reason:
// the skill text would have to carry its version, so the check could only ever fire for people who
// had ALREADY updated to a version that carries it. The 0.2.0 copy on this laptop has no such line
// and never will, and it is exactly the copy worth warning about. (It is also a version number
// retyped by a language model reading a document, which is not a measurement.) Reading the
// manifest works on the installs that exist today, including the stale one.
//
// WHAT IT REFUSES TO DO. Never print a version it guessed. A version comes from a manifest lying
// beside a real SKILL.md (or, for the launcher, a `noacg-mcp` folder holding `mcp-server.mjs`),
// never from a cache directory's name, never from the harness's index alone. Anything unreadable,
// ambiguous or absent is silence.
//
// The reads are synchronous, unlike the rest of `src/` - a handful of local stats and two small
// JSON files, where async would buy nothing and cost every caller an await.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** One installed NoaCG plugin, with the exact command that updates it. */
export interface InstalledPlugin {
  /** `skill` for the plugin carrying the `noacg-graphic` skill, `mcp` for the `noacg-mcp` launcher,
   *  which runs only the CLI version on its own manifest (cli/plugin-mcp/mcp-server.mjs). */
  kind: 'skill' | 'mcp';
  /** The agent harness holding it, as a person would name it. */
  harness: string;
  /** The plugin id, `name@marketplace`, as the harness's own commands spell it. */
  plugin: string;
  /** The version on the plugin's own manifest. */
  version: string;
  /** The plugin root on disk. */
  path: string;
  /** What to run to bring it current. */
  update: string;
}

interface Harness {
  name: string;
  /** The harness's config directory, honouring the env var it uses to relocate it. */
  home: () => string;
  update: (plugin: string, marketplace: string) => string;
}

const HARNESSES: Harness[] = [
  {
    name: 'Claude Code',
    home: () => process.env.CLAUDE_CONFIG_DIR?.trim() || path.join(homedir(), '.claude'),
    // Two commands, because they do different halves: the first refreshes the marketplace checkout
    // (`claude plugin marketplace --help`: "Update marketplace(s) from their source"), the second
    // re-installs the plugin from it. Refreshing alone leaves the installed copy where it was.
    update: (plugin, marketplace) =>
      `claude plugin marketplace update ${marketplace} && claude plugin update ${plugin}`,
  },
  {
    name: 'Codex',
    home: () => process.env.CODEX_HOME?.trim() || path.join(homedir(), '.codex'),
    // Codex has no `update` verb - `add` re-installs. Its `marketplace upgrade` stops at 30 seconds,
    // often too short for the whole repository, which is what a marketplace added without `--sparse`
    // downloads. Codex refuses to change that in place, so ours is removed and added again.
    update: (plugin, marketplace) =>
      marketplace === 'noacg-studio'
        ? `codex plugin marketplace remove ${marketplace} && codex plugin marketplace add NoaCG/NoaCG-Studio --sparse .claude-plugin --sparse cli && codex plugin add ${plugin}`
        : `codex plugin marketplace upgrade ${marketplace} && codex plugin add ${plugin}`,
  },
];

/** Which NoaCG plugin a root is, or null for any other. The skill folder is specific enough on its
 *  own; `mcp-server.mjs` is a common name, so the launcher also has to be called `noacg-mcp`. */
function kindOf(root: string, name: string): InstalledPlugin['kind'] | null {
  if (existsSync(path.join(root, 'skills', 'noacg-graphic', 'SKILL.md'))) return 'skill';
  if (name === 'noacg-mcp' && existsSync(path.join(root, 'mcp-server.mjs'))) return 'mcp';
  return null;
}

/**
 * Where a plugin keeps its manifest. One plugin folder ships both (`cli/plugin/`), and which one
 * an install was made by does not matter here: `cli/scripts/build-skill.mjs` stamps both from the
 * package's single version, and its `--check` refuses a tree where they disagree. So the first one
 * found answers, and the order is arbitrary rather than per-harness.
 */
const MANIFEST_DIRS = ['.claude-plugin', '.codex-plugin'];

function readJson(file: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function dirNames(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
}

/** The version on the manifest beside the skill, or null when no manifest there carries one. */
function manifestVersion(root: string): string | null {
  for (const dir of MANIFEST_DIRS) {
    const version = readJson(path.join(root, dir, 'plugin.json'))?.version;
    if (typeof version === 'string' && version) return version;
  }
  return null;
}

/** One NoaCG plugin root, with its id split the way the harness's commands spell it. */
interface PluginRoot {
  root: string;
  kind: InstalledPlugin['kind'];
  /** `name@marketplace`. */
  plugin: string;
  marketplace: string;
}

/**
 * The NoaCG plugin roots under one harness home.
 *
 * Preferred source is the harness's own install record, which names the ACTIVE install path. The
 * cache-directory scan is the fallback for a harness that keeps no such file (Codex, today), and
 * it refuses to choose when a plugin has several versions cached: the newest directory is not
 * necessarily the one a session loaded, and a guess here is exactly what this command must not do.
 */
function pluginRoots(home: string): PluginRoot[] {
  const plugins = path.join(home, 'plugins');
  const found: PluginRoot[] = [];
  const add = (root: string, name: string, plugin: string, marketplace: string) => {
    const kind = kindOf(root, name);
    if (kind) found.push({ root, kind, plugin, marketplace });
  };

  const index = readJson(path.join(plugins, 'installed_plugins.json'))?.plugins;
  if (index && typeof index === 'object') {
    for (const [plugin, records] of Object.entries(index as Record<string, unknown>)) {
      const at = plugin.lastIndexOf('@');
      const [name, marketplace] = at > 0 ? [plugin.slice(0, at), plugin.slice(at + 1)] : [plugin, plugin];
      // The records are an ARRAY because one plugin can be recorded once per scope (user and
      // project), and those records share one cache directory. Same folder, same manifest, same
      // version - so keep the first and drop the rest, or `doctor` prints one identical stale
      // block per scope.
      const seen = new Set<string>();
      for (const record of Array.isArray(records) ? records : []) {
        const installPath = (record as { installPath?: unknown })?.installPath;
        if (typeof installPath !== 'string' || seen.has(installPath)) continue;
        seen.add(installPath);
        add(installPath, name, plugin, marketplace);
      }
    }
    // A harness that keeps the record is believed, absence included: a plugin it does not list
    // is uninstalled, even when its old cache directory is still on disk.
    return found;
  }

  // `plugins/cache/<marketplace>/<plugin>/<version>/`, the layout both harnesses use.
  const cache = path.join(plugins, 'cache');
  for (const marketplace of dirNames(cache)) {
    for (const name of dirNames(path.join(cache, marketplace))) {
      const versions = dirNames(path.join(cache, marketplace, name))
        .map((v) => path.join(cache, marketplace, name, v))
        .filter((root) => kindOf(root, name));
      if (versions.length === 1) add(versions[0], name, `${name}@${marketplace}`, marketplace);
    }
  }
  return found;
}

/**
 * Every installed NoaCG plugin this machine can be shown to have, per harness and kind. An empty
 * list is the normal answer for a terminal user who never installed a plugin, and also the answer
 * whenever anything about an install is unreadable.
 *
 * It reports what is INSTALLED rather than trying to work out which harness invoked it. A
 * subprocess cannot tell that reliably - this laptop's own sessions carry both `CLAUDECODE` and
 * `CODEX_*` in the same environment - and a wrong attribution would print the wrong update
 * command. Naming the harness on the line costs one word and is always true. `doctor` words a plugin of
 * another agent differently, and only when exactly one agent is recognised.
 */
export function installedPlugins(): InstalledPlugin[] {
  const out: InstalledPlugin[] = [];
  for (const harness of HARNESSES) {
    let home: string;
    try {
      home = harness.home();
    } catch {
      continue; // no home directory to speak of (a service account) - not an error worth a word
    }
    for (const { root, kind, plugin, marketplace } of pluginRoots(home)) {
      const version = manifestVersion(root);
      if (!version) continue; // no manifest, no claim - a hand-copied skill folder has no version
      out.push({ kind, harness: harness.name, plugin, version, path: root, update: harness.update(plugin, marketplace) });
    }
  }
  return out;
}

/** A copy of the NoaCG skill sitting in a skills FOLDER rather than in a plugin: the way the
 *  setup and the cold-start trials hand an agent the skill (`.claude/skills/noacg-graphic/`,
 *  Codex's `.agents/skills/noacg-graphic/`). */
export interface FolderSkill {
  /** The harness that loads a skill from this folder. */
  harness: string;
  /** `project` for a folder a session started in or under this directory loads; `personal` for
   *  the one every session of that harness loads. */
  scope: 'project' | 'personal';
  /** The CLI version the copy pins (`@noacg/cli@X.Y.Z` in its text), or null when it pins none. */
  version: string | null;
  /** The skill folder on disk. */
  path: string;
}

export const ANTIGRAVITY = 'Antigravity';

/** The skills folder every Antigravity session reads (cli/src/commands/skill.ts). */
export const antigravitySkills = (): string => path.join(homedir(), '.gemini', 'config', 'skills');

/** Where each harness reads skill folders: project-relative, and personal under its own home
 *  (`HARNESSES`, so a relocated config directory is honoured the same way for both reports). */
const SKILL_FOLDERS: { harness: Pick<Harness, 'name' | 'home'>; project?: string; personal: (home: string) => string[] }[] = [
  { harness: HARNESSES[0], project: path.join('.claude', 'skills'), personal: (home) => [path.join(home, 'skills')] },
  {
    harness: HARNESSES[1],
    project: path.join('.agents', 'skills'),
    personal: (home) => [path.join(homedir(), '.agents', 'skills'), path.join(home, 'skills')],
  },
  // It reads the two `.agents/skills` folders above as well, which are listed once, under Codex.
  { harness: { name: ANTIGRAVITY, home: () => path.join(homedir(), '.gemini', 'config') }, personal: () => [antigravitySkills()] },
];

const PIN = /@noacg\/cli@(\d+\.\d+\.\d+)/;

/** The pinned version when `dir` holds the NoaCG skill (its frontmatter names it `graphic` or
 *  `noacg-graphic` and its text names the CLI), `undefined` when it holds another skill. */
export function folderSkillVersion(dir: string): string | null | undefined {
  let text: string;
  try {
    text = readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
  } catch {
    return undefined;
  }
  const name = /^---[\s\S]*?^name:\s*["']?([\w-]+)/m.exec(text)?.[1];
  if ((name !== 'graphic' && name !== 'noacg-graphic') || !/\bnoacg\b/i.test(text)) return undefined;
  const pin = PIN.exec(text)?.[1];
  if (pin) return pin;
  try {
    return PIN.exec(readFileSync(path.join(dir, 'references', 'setup.md'), 'utf8'))?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Every NoaCG skill copy in a skills folder that a session started in `cwd` would load: the
 * project folders of `cwd` and each directory above it up to its git root, then the personal ones. This is the
 * answer to "which skill is this session following" that the plugin list alone cannot give: three
 * trial agents were handed a current project copy, read `doctor` call their stale PLUGIN out of
 * date, and took it to mean their own instructions were (issue #769).
 */
export function folderSkills(cwd = process.cwd()): FolderSkill[] {
  const out: FolderSkill[] = [];
  const seen = new Set<string>();
  const look = (harness: string, scope: FolderSkill['scope'], skillsDir: string) => {
    // Every entry, not only directories: a skill installed as a symlink to one shared copy is
    // still the copy the session loads, and reading its SKILL.md is what decides.
    let names: string[];
    try {
      names = readdirSync(skillsDir);
    } catch {
      return;
    }
    for (const name of names) {
      const dir = path.join(skillsDir, name);
      if (seen.has(dir)) continue;
      const version = folderSkillVersion(dir);
      if (version === undefined) continue;
      seen.add(dir);
      out.push({ harness, scope, version, path: dir });
    }
  };
  // No home directory to speak of (a service account) leaves only the project folders.
  const personalDirs = SKILL_FOLDERS.map((f) => {
    try {
      return f.personal(f.harness.home()).map((dir) => path.resolve(dir));
    } catch {
      return [];
    }
  });
  const personal = new Set(personalDirs.flat());
  // The project folders from here up to the enclosing git repository's root, which is as far up
  // as a harness looks for project skills; outside a repository, only here.
  const ancestors: string[] = [];
  for (let dir = path.resolve(cwd); !ancestors.includes(dir); dir = path.dirname(dir)) ancestors.push(dir);
  const root = ancestors.findIndex((dir) => existsSync(path.join(dir, '.git')));
  const projectDirs = ancestors.slice(0, root + 1 || 1);
  for (const f of SKILL_FOLDERS) {
    if (f.project) for (const dir of projectDirs) {
      const skillsDir = path.join(dir, f.project);
      // A home directory's `.claude/skills` is the personal folder, reported as that below.
      if (!personal.has(skillsDir)) look(f.harness.name, 'project', skillsDir);
    }
  }
  SKILL_FOLDERS.forEach((f, i) => personalDirs[i].forEach((dir) => look(f.harness.name, 'personal', dir)));
  return out;
}
