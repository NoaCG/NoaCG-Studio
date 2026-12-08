// WHICH PORT AN E2E RUN BINDS, read off the config the run really loads (issue #2503).
//
// The command guard refuses a run whose port is already busy, because every suite starts its own
// server with --strictPort and dies without a word on a busy one. It used to decide live or
// offline from two spellings, so every other config that binds the live port was judged against
// the offline one, and the npm scripts that start the endurance walks never reached the check.
//
// So the run's config is resolved positionally - `--config` / `-c` on the Playwright invocation,
// through an npm script's own text, or through the literal spawn inside a node script - and the
// config is classified by its own text. Plain reads only: loading a config runs its module scope,
// and playwright.endurance.config.ts throws there by design. A guard that dies reading a config is
// worse than one that guesses.
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { stripHeredocBodies } from '../command-match.mjs';

const DEFAULT_CONFIG = 'playwright.config.ts';

function read(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/**
 * The ports a config's own server binds: ['live'], ['offline'], or [] when it starts none of ours.
 * A config that cannot be read (a path this cannot resolve) answers both: a missed busy port is
 * the silent failure the guard exists to prevent, so not knowing never skips the check.
 *
 * The FIRST `--port ${livePort()}` or `--port ${devPort()}` decides: playwright.config.ts binds its
 * dev port, and names the live port only for the second server it starts when the suite runs on a
 * production build (CI). A config naming neither follows one import of another `*.config` file -
 * playwright.instrument.config.ts and measure.config.ts spread the live config's webServer.
 */
export function configPorts(root, config, hops = 1) {
  const file = isAbsolute(config) ? config : join(root, config);
  const text = read(file);
  if (text === null) return ['offline', 'live'];
  const bound = /--port \$\{(livePort|devPort)\(\)\}/.exec(text);
  if (bound) return [bound[1] === 'livePort' ? 'live' : 'offline'];
  const base = /^import\s+\w+\s+from\s+['"](\.{1,2}\/[^'"]*\.config)(?:\.ts)?['"]/m.exec(text);
  return base && hops > 0 ? configPorts(root, join(dirname(file), `${base[1]}.ts`), hops - 1) : [];
}

/**
 * A command line's invocations, each as its words, split on the shell's separators OUTSIDE quotes:
 * `;`, newlines, `|`, `&` (and their doubled forms), braces and parentheses. A quoted string is
 * part of its word, quotes removed, so `--grep "a|b" --config=x` stays one invocation. Leading
 * `NAME=value` assignments are dropped. A backslash escapes only inside double quotes, so a
 * Windows path keeps its separators.
 */
function invocations(text) {
  const segments = [];
  let words = [];
  let word = null;
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endSegment = () => {
    endWord();
    while (words.length && /^[A-Za-z_]\w*=/.test(words[0])) words.shift();
    if (words.length) segments.push(words);
    words = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"' || c === "'") {
      let inner = '';
      let j = i + 1;
      for (; j < text.length && text[j] !== c; j += 1) {
        if (c === '"' && text[j] === '\\' && j + 1 < text.length) j += 1;
        inner += text[j];
      }
      word = (word ?? '') + inner;
      i = j;
    } else if (/\s/.test(c) && c !== '\n') endWord();
    else if (/[;\n|&{}()]/.test(c)) endSegment();
    else word = (word ?? '') + c;
  }
  endSegment();
  return segments;
}

const PASS_THROUGH = /^(?:nohup|start|time|exec|do|then|else|if|while|until)$/i;
const SHELL = /^(?:bash|sh|zsh|cmd|powershell|pwsh)$/i;
const SHELL_PAYLOAD = /^(?:-c|-Command|\/c)$/i;

/** The checkout's npm scripts; none when package.json is missing or mid-edit. */
function packageScripts(root) {
  try {
    return JSON.parse(read(join(root, 'package.json')) ?? '{}').scripts ?? {};
  } catch {
    return {};
  }
}

/** The config names a node script hands to the Playwright it spawns, read off its literal call. */
function spawnedConfigs(text) {
  const out = [];
  for (const m of text.matchAll(/(?:playwright|cli\.js)['"],\s*['"]test['"],\s*([`'"])--config=([^\n]*?)\1/g)) {
    out.push(...[...m[2].matchAll(/[\w./-]+\.config\.ts/g)].map((n) => n[0]));
  }
  // A spawn that names no config runs the default one (e2e-affected.mjs's suite run).
  if (/(?:playwright|cli\.js)['"],\s*['"]test['"](?!,\s*[`'"]--config=)/.test(text)) out.push(DEFAULT_CONFIG);
  return out;
}

/**
 * The configs one invocation (already split into words) will run, empty when it starts no
 * Playwright run. A node script whose spawn picks between configs answers with all of them.
 */
function configsOfWords(words, root, depth) {
  let w = words;
  while (w.length && PASS_THROUGH.test(w[0])) w = w.slice(1);
  if (w.length === 0) return [];
  if (SHELL.test(w[0])) {
    const at = w.findIndex((t) => SHELL_PAYLOAD.test(t));
    return at === -1 || at + 1 >= w.length ? [] : configsOfCommand(w[at + 1], root, depth);
  }
  if (w[0] === 'npx') w = w.slice(1);
  if (w[0] === 'playwright' && w[1] === 'test') {
    // The last `--config` wins, as it does in Playwright's own option parser.
    const args = w.slice(2);
    let config = DEFAULT_CONFIG;
    for (let i = 0; i < args.length; i += 1) {
      const joined = /^(?:--config=|-c=?)(.+)$/.exec(args[i]);
      if (joined) config = joined[1];
      else if (/^(?:--config|-c)$/.test(args[i]) && args[i + 1]) config = args[(i += 1)];
    }
    return [config];
  }
  if (/^(?:npm|pnpm|yarn)$/.test(w[0]) && depth > 0) {
    const rest = w[1] === 'run' ? w.slice(2) : w.slice(1);
    const script = rest[0] && packageScripts(root)[rest[0]];
    if (typeof script !== 'string') return [];
    const args = rest.slice(1).filter((t) => t !== '--');
    return configsOfCommand([script, ...args].join(' '), root, depth - 1);
  }
  if (w[0] === 'node') {
    // `node --test` and a test file run unit tests, which may hold Playwright arguments as data.
    const file = w.slice(1).find((t) => !t.startsWith('-'));
    if (w.includes('--test') || !file || !/\.[cm]?js$/.test(file) || /\.(?:test|spec)\.[cm]?js$/.test(file)) return [];
    const path = isAbsolute(file) ? file : join(root, file);
    return relative(root, path).startsWith('..') ? [] : spawnedConfigs(read(path) ?? '');
  }
  return [];
}

function configsOfCommand(text, root, depth) {
  // Plan-only flags make Playwright print what it would run and exit (command-match.mjs).
  return invocations(stripHeredocBodies(text))
    .filter((words) => !words.some((w) => /^--(?:list|json|help)$/.test(w)))
    .flatMap((words) => configsOfWords(words, root, depth));
}

/**
 * The Playwright configs `command` will run in the checkout at `root`, by the config each
 * invocation really names: `[npx] playwright test --config X`, an npm script (read from
 * package.json, so `test:e2e:live` and `endurance:election` are derived rather than listed), a
 * node script that spawns Playwright, and any of those inside `bash -c`. Empty when it runs none.
 */
export function e2eRunConfigs(command, root) {
  return [...new Set(configsOfCommand(command, root, 3))];
}

