#!/usr/bin/env node
// gate: build
// measures: none - it reports the surface it derived, and refuses an empty client half itself (a live page that calls nothing means the reach broke).
// guards: src/**, companion-module/src/**, api/**, supabase/migrations/**, scripts/live-surface.json, scripts/db-push.mjs
//
// THE LIVE SURFACE, DERIVED FROM WHAT LIVE CLIENTS CALL (docs/work-specs/live-safe-migrations/spec.md,
// L1 and AC-1; #756 step 4).
//
//   node scripts/live-surface.mjs            # print the surface; fail when the record is stale
//   node scripts/live-surface.mjs --write    # add what live clients call now to the record
//   node scripts/live-surface.mjs --seed     # rebuild the record from main's history (one-off)
//
// A migration on an object a live page calls must wait for a quiet window (scripts/db-push.mjs,
// "the live-path class"). Until this file that set was a hand-kept prefix and two lists, so the
// next live call outside them (`panel_press`, `auto_publish_state`) applied mid-show. Now:
//
// - THE LIVE CLIENTS are the pages spec L1 names, by entry module (LIVE_CLIENTS). A new page is a
//   line here; a new call from an existing page needs no edit anywhere.
// - REACH follows the entries' relative imports per declaration, not per file: an import of `a`
//   reaches the declaration `a` and what it names, plus the module's load-time code. The
//   production page imports src/templates through shared modules, and per file every editor and
//   library call would be surface. A module this cannot read with confidence (JSX text, a name it
//   did not find) is reached whole, which only ever adds. Nothing reached is left out by name: a
//   call only another page makes lives in a module only that page imports (the join page's vote,
//   src/audience/joinClient.ts).
// - A CALL is a string in reached code naming a function a migration creates (`rpc('x')`, a
//   wrapper's `call('x')`, a `/rest/v1/rpc/x` URL, or a template such as `${name}_v2` matched
//   against those functions), a table or view read through `.from('x')`, a REST path or a Realtime
//   `table: 'x'`, the columns of those tables the reached code names, and the Realtime topic
//   prefixes a policy on realtime.messages admits that reached code builds.
// - THE SERVER SIDE those calls reach (withServerReach): the tables a called function's body
//   reads or writes, the functions it calls, and the topics it builds, read from the migrations.
// - HISTORY. A name a build stopped calling stays: an open page or a Companion install may still
//   call it. `scripts/live-surface.json` records every client name main has called. It was seeded
//   from main's history (`--seed`), and the gate refuses a branch whose live clients call a name
//   the record lacks, or whose record lost a name `origin/main`'s has, so the record is the union
//   of every landed head. db-push reads the record and this checkout's derivation together.
//   Why a record and not a history walk at push time: post-land checks out blobless and other
//   checkouts are shallow, where a walk is slow or silently short. A name leaves the record only
//   with a cleanup migration (L5, a later step); until then nothing removes one.
//
// Node builtins only: post-land and held-retry run db-push, which imports this, with no install.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The pages that hold open for a show (spec L1): the output renderer, the production page, the
 *  hosted control page, the Bridge's /bridge page and the Companion module. */
export const LIVE_CLIENTS = [
  'src/output/main.ts',
  'src/components/home/ProductionPage.tsx',
  'src/components/home/GraphicControlPage.tsx',
  'src/bridge/main.ts',
  'companion-module/src/main.ts',
];
/** Paths the spec rules out of the live surface ("Anything in the editor, library or community
 *  paths"): reach does not enter them even where a live page imports one. */
export const NOT_LIVE = [
  'src/community/',
  'src/components/community/',
  // AI generation is the editor's (import analysis, consent): its routes are not the live surface.
  'api/ai/',
];
/** Where the record of every client name main has called lives. */
export const RECORD = 'scripts/live-surface.json';
const MIGRATIONS = 'supabase/migrations';

// ── Reading source ────────────────────────────────────────────────────────────────────────────

/** `read`'s answer for a text, worked out once: the compatibility legs (surface-legs.mjs) read dozens
 *  of builds that share nearly every file. Nobody may change an answer. */
function oncePerText(read) {
  const known = new Map();
  return (text) => {
    if (!known.has(text)) known.set(text, read(text));
    return known.get(text);
  };
}

/**
 * One pass over JavaScript or TypeScript: `masked` is the text with comments, string contents,
 * template text and regex bodies blanked (same length, newlines kept), so structure can be read
 * with regexes; `strings` are the literals with their offsets, a template's as a pattern with
 * `\w*` for each `${...}`. `sure` is false where the scan had to guess (a quote that never closed
 * on its line, JSX text such as `Don't`), and a caller then takes the module whole.
 */
export const scanSource = oncePerText((text) => {
  const out = text.split('');
  const strings = [];
  let sure = true;
  const blank = (from, to) => { for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '; };
  const stack = []; // open template literals: { start, parts, partStart, depth }
  let i = 0;
  let prev = ''; // last significant code character, for telling a regex from a division
  let prevWord = '';
  const regexAllowed = () => !prev || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev) || /^(?:return|typeof|case|do|else|in|of|void|yield|await|throw|delete|new)$/.test(prevWord);
  const openTemplate = (at) => stack.push({ start: at, parts: [], partStart: at + 1, depth: 0, holes: 0 });
  // Scan template text from i until it closes or opens a hole.
  const templateText = () => {
    const t = stack[stack.length - 1];
    while (i < text.length) {
      const ch = text[i];
      if (ch === '\\') { i += 2; continue; }
      if (ch === '`') {
        t.parts.push(text.slice(t.partStart, i));
        blank(t.partStart, i);
        stack.pop();
        const pattern = t.parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\w*');
        strings.push({ at: t.start, value: t.parts.join(''), pattern: t.holes ? pattern : null });
        i++;
        prev = '`';
        return;
      }
      if (ch === '$' && text[i + 1] === '{') {
        t.parts.push(text.slice(t.partStart, i));
        blank(t.partStart, i);
        t.holes++;
        t.depth = 1;
        i += 2;
        prev = '{';
        return;
      }
      i++;
    }
    sure = false;
  };
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    const top = stack[stack.length - 1];
    if (top && top.depth > 0) {
      if (ch === '{') top.depth++;
      if (ch === '}' && --top.depth === 0) { top.partStart = i + 1; i++; templateText(); continue; }
    }
    if (ch === '/' && next === '/') { const end = text.indexOf('\n', i); const to = end < 0 ? text.length : end; blank(i, to); i = to; continue; }
    if (ch === '/' && next === '*') { const end = text.indexOf('*/', i + 2); const to = end < 0 ? text.length : end + 2; blank(i, to); i = to; continue; }
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== ch && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      if (text[j] !== ch) { sure = false; i++; continue; } // JSX text, not a string
      strings.push({ at: i, value: text.slice(i + 1, j), pattern: null });
      blank(i + 1, j);
      i = j + 1;
      prev = ch;
      continue;
    }
    if (ch === '`') { openTemplate(i); i++; templateText(); continue; }
    // `</li>` and `{b} />` are JSX, never a regex.
    if (ch === '/' && regexAllowed() && prev !== '<' && next !== '>') {
      let j = i + 1;
      let cls = false;
      while (j < text.length && text[j] !== '\n') {
        if (text[j] === '\\') { j += 2; continue; }
        if (text[j] === '[') cls = true;
        else if (text[j] === ']') cls = false;
        else if (text[j] === '/' && !cls) break;
        j++;
      }
      if (text[j] === '/') {
        // A quote inside reads more like JSX text than a pattern: say the scan guessed.
        if (/['"`]/.test(text.slice(i + 1, j))) sure = false;
        blank(i + 1, j);
        i = j + 1;
        prev = '/';
        prevWord = '';
        continue;
      }
    }
    if (/[\w$#]/.test(ch)) {
      let j = i;
      while (j < text.length && /[\w$#]/.test(text[j])) j++;
      prevWord = text.slice(i, j);
      prev = 'a';
      i = j;
      continue;
    }
    if (!/\s/.test(ch)) { prev = ch; prevWord = ''; }
    i++;
  }
  if (stack.length) sure = false;
  return { masked: out.join(''), strings, sure };
});

const DECLARES = /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:abstract\s+)?(function\*?|class|const|let|var|enum|interface|type|namespace)\s+([\w$]+)?/;
const IDENT = /[A-Za-z_$][\w$]*/g;

/**
 * A module read as top-level chunks: each starts at a column-0 line of masked code that is not a
 * closer. Returns imports `{ from, names: [[imported, local]], ns, sideEffect }`, re-exports
 * `{ from, names: [[theirs, ours]] | null }`, and chunks `{ names, eager, idents, from, to }`.
 * `eager` code runs when the module loads; a function, class or a const holding one runs only
 * when something names it.
 */
export const readModule = oncePerText((text) => {
  const { masked, strings, sure } = scanSource(text);
  const starts = [];
  let at = 0;
  for (const line of masked.split('\n')) {
    if (/^[^\s})\]]/.test(line)) starts.push(at);
    at += line.length + 1;
  }
  const imports = [];
  const reexports = [];
  const chunks = [];
  const byOffset = new Map(strings.map((s) => [s.at, s.value]));
  const literalAt = (pos) => byOffset.get(pos) ?? null;
  // A specifier is a masked string: find the quote after `from` / `import` and read the literal.
  const specifierAfter = (code, offset) => {
    const q = /['"]/.exec(code);
    return q ? literalAt(offset + q.index) : null;
  };
  for (const [n, from] of starts.entries()) {
    const to = n + 1 < starts.length ? starts[n + 1] : masked.length;
    const code = masked.slice(from, to);
    let m;
    if (/^import\s+type\b/.test(code) || /^export\s+type\s/.test(code)) continue;
    if ((m = /^import\s*(?:([\w$]+)\s*,?\s*)?(?:\*\s*as\s+([\w$]+)|\{([^}]*)\})?\s*(?:from\s*)?(['"])/.exec(code))) {
      const spec = specifierAfter(code, from);
      const names = [];
      if (m[1]) names.push(['default', m[1]]);
      for (const part of (m[3] ?? '').split(',')) {
        const p = part.trim();
        if (!p || /^type\s/.test(p)) continue;
        const [imported, local] = p.split(/\s+as\s+/);
        names.push([imported.trim(), (local ?? imported).trim()]);
      }
      imports.push({ from: spec, names, ns: m[2] ?? null, sideEffect: !m[1] && !m[2] && !m[3] });
      continue;
    }
    if ((m = /^export\s*(\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*['"]/.exec(code))) {
      const spec = specifierAfter(code.slice(code.indexOf('from')), from + code.indexOf('from'));
      const names = m[1].startsWith('*') ? null : m[1].slice(1, -1).split(',').map((p) => p.trim()).filter((p) => p && !/^type\s/.test(p))
        .map((p) => { const [theirs, ours] = p.split(/\s+as\s+/); return [theirs.trim(), (ours ?? theirs).trim()]; });
      reexports.push({ from: spec, names });
      continue;
    }
    const idents = new Set(code.match(IDENT) ?? []);
    if ((m = /^export\s*\{([^}]*)\}/.exec(code))) {
      // `export { a, b as c }`: c is a name for the local a.
      for (const part of m[1].split(',')) {
        const p = part.trim();
        if (!p || /^type\s/.test(p)) continue;
        const [local, exported] = p.split(/\s+as\s+/);
        chunks.push({ names: [(exported ?? local).trim()], eager: false, idents: new Set([local.trim()]), from, to });
      }
      continue;
    }
    const d = DECLARES.exec(code);
    if (d && (d[1] === 'interface' || d[1] === 'type')) continue;
    const names = [];
    if (/^export\s+default\b/.test(code)) names.push('default');
    let eager = true;
    if (d) {
      if (d[2]) names.push(d[2]);
      if (/^(?:const|let|var)$/.test(d[1])) {
        const destructured = /^(?:export\s+)?(?:const|let|var)\s*[{[]([^=]*)[}\]]\s*=/.exec(code);
        if (destructured) for (const id of destructured[1].match(IDENT) ?? []) names.push(id);
        // A const that holds a function runs nothing when the module loads.
        eager = !/^(?:export\s+)?(?:const|let|var)\s+[\w$]+\s*(?::[^=]*)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]*)?=>|[\w$]+\s*=>)/.test(code);
      } else {
        eager = d[1] === 'enum' || d[1] === 'namespace';
      }
    }
    chunks.push({ names, eager, idents, from, to });
  }
  const dynamic = [];
  for (const m of masked.matchAll(/\bimport\s*\(\s*(['"`])/g)) {
    const spec = literalAt(m.index + m[0].length - 1);
    if (spec) dynamic.push(spec);
  }
  return { imports, reexports, chunks, strings, sure, dynamic, masked };
});

/** Is the string at `at` (its value `length` long) next to a single `|`, as in a union type? */
function isUnionMember(masked, at, length) {
  const before = masked.slice(Math.max(0, at - 3), at);
  const after = masked.slice(at + length + 2, at + length + 5);
  return /(?:^|[^|])\|\s*$/.test(before) || /^\s*\|(?!\|)/.test(after);
}

/** A relative specifier resolved the way the bundler does: as written, a `.js` that is TypeScript
 *  on disk, an added extension, or a directory's index. */
function resolveImport(file, spec, exists) {
  if (!spec || !spec.startsWith('.')) return null;
  const base = posix.normalize(posix.join(posix.dirname(file), spec.replace(/\?.*$/, '')));
  const stem = base.replace(/\.(?:m?js|jsx)$/, '');
  const candidates = [base, `${stem}.ts`, `${stem}.tsx`, ...['.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.tsx', '/index.js'].map((e) => base + e)];
  return candidates.find((c) => exists(c)) ?? null;
}

/**
 * The code the live clients run, as the strings in it: per declaration reach from `entries`.
 * `read(file)` returns a repo-relative file's text or null. Returns `{ files, texts, strings, words }`:
 * the modules reached and their texts, the string literals in reached code, and every identifier there.
 */
/** A module read whole: asked for all of it, or read with a guess. */
const isWhole = (m) => m.all || !m.sure;

export function liveReach(entries, read) {
  const modules = new Map();
  const mod = (file) => {
    if (!modules.has(file)) {
      const text = read(file);
      modules.set(file, text === null ? null : { ...readModule(text), text, reached: false, used: new Set(), all: false, done: new Set() });
    }
    return modules.get(file);
  };
  const exists = (f) => mod(f) !== null;
  const queue = [];
  const use = (file, name) => {
    if (!file || NOT_LIVE.some((p) => file.startsWith(p))) return;
    const m = mod(file);
    if (!m) return;
    if (!m.reached) { m.reached = true; queue.push([file, '#load']); }
    if (name === '*') { if (!m.all) { m.all = true; queue.push([file, '*']); } return; }
    if (name && !m.used.has(name)) { m.used.add(name); queue.push([file, name]); }
  };
  for (const e of entries) use(e, '*');
  while (queue.length) {
    const [file, name] = queue.shift();
    const m = mod(file);
    const whole = isWhole(m);
    if (!m.byName) {
      // Built once per module: declarations by name, and each local name's import binding.
      m.byName = new Map();
      for (const c of m.chunks) for (const n of c.names) m.byName.set(n, [...(m.byName.get(n) ?? []), c]);
      const resolved = new Map();
      m.resolve = (spec) => { if (!resolved.has(spec)) resolved.set(spec, resolveImport(file, spec, exists)); return resolved.get(spec); };
      m.bound = new Map();
      for (const imp of m.imports) {
        if (imp.ns) m.bound.set(imp.ns, [imp.from, '*']);
        for (const [imported, local] of imp.names) m.bound.set(local, [imp.from, imported]);
      }
    }
    const take = (chunk) => {
      if (m.done.has(chunk)) return;
      m.done.add(chunk);
      for (const id of chunk.idents) {
        for (const other of m.byName.get(id) ?? []) if (other !== chunk) take(other);
        const bound = m.bound.get(id);
        if (bound) use(m.resolve(bound[0]), bound[1]);
      }
    };
    if (name === '#load') {
      for (const imp of m.imports) if (imp.sideEffect) use(m.resolve(imp.from), null);
      for (const spec of m.dynamic) use(m.resolve(spec), '*');
      for (const c of m.chunks) if (c.eager || whole) take(c);
      if (whole) for (const imp of m.imports) { const t = m.resolve(imp.from); if (imp.ns) use(t, '*'); for (const [i] of imp.names) use(t, i); }
      continue;
    }
    const wanted = name === '*' ? null : name;
    let found = false;
    for (const c of wanted === null ? m.chunks : m.byName.get(wanted) ?? []) { take(c); found = true; }
    for (const r of m.reexports) {
      const target = m.resolve(r.from);
      if (r.names === null) use(target, wanted ?? '*');
      else for (const [theirs, ours] of r.names) if (wanted === null || ours === wanted) { use(target, theirs); found = true; }
    }
    // A name this did not find a declaration for was read wrong: take the module whole.
    if (!found && wanted !== null && !m.reexports.some((r) => r.names === null)) for (const c of m.chunks) take(c);
  }
  const files = [];
  const strings = [];
  const words = new Set();
  for (const [file, m] of modules) {
    if (!m?.reached) continue;
    files.push(file);
    const whole = isWhole(m);
    const spans = whole ? [[0, m.text.length]] : [...m.done].filter((c) => c.to !== undefined).map((c) => [c.from, c.to]);
    const inside = (at) => spans.some(([a, b]) => at >= a && at < b);
    for (const s of m.strings) {
      if (!inside(s.at)) continue;
      // A member of a union type (`fn: 'audience_vote' | 'audience_submit'`) is erased at build.
      if (!s.pattern && isUnionMember(m.masked, s.at, s.value.length)) continue;
      strings.push(s);
      for (const w of s.value.match(/[a-z_][a-z0-9_]*/g) ?? []) words.add(w);
    }
    for (const c of whole ? m.chunks : m.done) for (const id of c.idents ?? []) words.add(id);
  }
  return { files: files.sort(), texts: files.map((f) => modules.get(f).text), strings, words };
}

// ── Reading migrations ────────────────────────────────────────────────────────────────────────

/** Split a parenthesised list at its top-level commas. */
function topLevelParts(body) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '(') depth++;
    else if (body[i] === ')') depth--;
    else if (body[i] === ',' && depth === 0) { parts.push(body.slice(start, i)); start = i + 1; }
  }
  parts.push(body.slice(start));
  return parts;
}

/**
 * What the migrations create, as the client half needs it: `functions` (name -> its newest body),
 * `tables` (table or view -> Set of columns) and `topics` (prefixes a policy on realtime.messages
 * admits through `realtime.topic() ~ '^<prefix>`).
 */
export function databaseObjects(texts) {
  const functions = new Map();
  const tables = new Map();
  const topics = new Set();
  for (const raw of texts) {
    const text = raw.replace(/--[^\n]*/g, ' ');
    for (const m of text.matchAll(/create\s+(?:or\s+replace\s+)?(?:function|procedure)\s+(?:public\.)?"?(\w+)"?\s*\(/gi)) {
      const rest = text.slice(m.index + m[0].length);
      const body = /\$(\w*)\$([\s\S]*?)\$\1\$/.exec(rest);
      functions.set(m[1].toLowerCase(), body ? body[2] : '');
    }
    for (const m of text.matchAll(/create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?(\w+)"?\s*\(/gi)) {
      const name = m[1].toLowerCase();
      const cols = tables.get(name) ?? new Set();
      let depth = 1;
      let j = m.index + m[0].length;
      const from = j;
      while (j < text.length && depth > 0) { if (text[j] === '(') depth++; if (text[j] === ')') depth--; j++; }
      for (const part of topLevelParts(text.slice(from, j - 1))) {
        const col = /^\s*"?(\w+)"?\s+\w/.exec(part)?.[1]?.toLowerCase();
        if (col && !/^(?:constraint|primary|unique|foreign|check|exclude|like)$/.test(col)) cols.add(col);
      }
      tables.set(name, cols);
    }
    for (const m of text.matchAll(/create\s+(?:or\s+replace\s+)?(?:materialized\s+)?view\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?(\w+)"?/gi)) {
      if (!tables.has(m[1].toLowerCase())) tables.set(m[1].toLowerCase(), new Set());
    }
    for (const m of text.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:public\.)?"?(\w+)"?([^;]*)/gi)) {
      const cols = tables.get(m[1].toLowerCase());
      if (!cols) continue;
      for (const c of m[2].matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?"?(\w+)"?/gi)) cols.add(c[1].toLowerCase());
    }
    for (const m of text.matchAll(/topic\s*\(\s*\)\s*~\s*'\^([a-z][a-z0-9]*(?:-[a-z0-9]+)*-)/gi)) topics.add(m[1]);
  }
  return { functions, tables, topics };
}

// ── The client half ───────────────────────────────────────────────────────────────────────────

/** A sorted surface: `{ functions, tables, columns: { table: [col] }, topics }`. */
const sorted = (s) => ({
  functions: [...new Set(s.functions)].sort(),
  tables: [...new Set(s.tables)].sort(),
  columns: Object.fromEntries(Object.keys(s.columns).sort().map((t) => [t, [...new Set(s.columns[t])].sort()])),
  topics: [...new Set(s.topics)].sort(),
});

/**
 * What the live clients in a tree call. `read(file)` gives a repo-relative file's text or null;
 * `list(dir)` the repo-relative files under a directory.
 */
export function deriveClientSurface(tree) {
  return clientSurface(tree).surface;
}

/** deriveClientSurface for the clients at `entries`, with the reach it read them through. */
export function clientSurface({ read, list }, entries = LIVE_CLIENTS) {
  const db = databaseObjects(migrationTexts({ read, list }));
  const missing = entries.filter((e) => read(e) === null);
  const reach = clientReach({ read }, entries);
  const functions = new Set();
  const tables = new Set();
  const built = new Set(); // topic prefixes reached code or a called function's body builds
  const fnPatterns = [];
  for (const s of reach.strings) {
    for (const w of s.value.match(/[a-z_][a-z0-9_]*/g) ?? []) if (db.functions.has(w)) functions.add(w);
    // `${name}_v2`: a template whose fixed text looks like a database name matches the functions
    // it can spell.
    if (s.pattern && /^[a-z0-9_]+$/.test(s.value) && /_/.test(s.value) && s.value.length >= 3 && /[a-z]/.test(s.value)) fnPatterns.push(new RegExp(`^${s.pattern}$`));
    const prefix = /^([a-z][a-z0-9]*(?:-[a-z0-9]+)*-)$/.exec(s.value)?.[1];
    if (prefix) built.add(prefix);
  }
  for (const re of fnPatterns) for (const f of db.functions.keys()) if (re.test(f)) functions.add(f);
  // A table: `.from('x')`, a REST path `/rest/v1/x`, or a Realtime `table: 'x'`, and only in that
  // position: the bare string 'shows' or 'teams' is copy as often as a table.
  const text = reach.texts.join('\n');
  for (const s of reach.strings) {
    const t = db.tables.has(s.value) ? s.value : /\/rest\/v1\/(\w+)/.exec(s.value)?.[1];
    if (!t || !db.tables.has(t) || tables.has(t)) continue;
    if (new RegExp(`(?:\\.from\\s*\\(\\s*|\\btable\\s*:\\s*)['"\`]${t}['"\`]|/rest/v1/${t}\\b`).test(text)) tables.add(t);
  }
  const columns = {};
  for (const t of tables) columns[t] = [...(db.tables.get(t) ?? [])].filter((c) => reach.words.has(c));
  return { surface: { ...sorted({ functions, tables: [...tables], columns, topics: [...db.topics].filter((p) => built.has(p)) }), missing }, reach };
}

/**
 * The code the live clients in a tree run: the pages' reach from `entries`, and the /api routes
 * reached code calls, followed into their handlers, which run for the page. Returns liveReach's
 * `{ files, texts, strings, words }` over both.
 */
export function clientReach({ read }, entries = LIVE_CLIENTS) {
  const pages = liveReach(entries.filter((e) => read(e) !== null), read);
  const handlers = new Set();
  for (const s of pages.strings) for (const m of s.value.matchAll(/\/api\/([\w-]+(?:\/[\w-]+)*)/g)) {
    const handler = apiHandler(m[1], read);
    if (handler) handlers.add(handler);
  }
  const api = liveReach([...handlers], read);
  return {
    files: [...pages.files, ...api.files],
    texts: [...pages.texts, ...api.texts],
    strings: [...pages.strings, ...api.strings],
    words: new Set([...pages.words, ...api.words]),
  };
}

/** The file that answers `/api/<route>` (Vercel's file routing): the route's own file or index,
 *  or the nearest `[...path].ts` catch-all above it; null when none does. */
export function apiHandler(route, read) {
  const parts = route.split('/');
  for (const f of [`api/${route}.ts`, `api/${route}/index.ts`]) if (read(f) !== null) return f;
  for (let n = parts.length - 1; n >= 0; n--) {
    const f = `api/${[...parts.slice(0, n), '[...path].ts'].join('/')}`;
    if (read(f) !== null) return f;
  }
  return null;
}

const migrationTexts = ({ read, list }) => list(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort().map(read);

/**
 * The server side the client calls reach (L1), read from the migrations: the tables a called
 * function's body reads or writes, the functions it calls in turn, and the topics it builds. Not
 * kept in the record: it follows the functions' current bodies.
 */
export function withServerReach(surface, texts) {
  const db = databaseObjects(texts);
  const tables = new Set(surface.tables);
  const topics = new Set(surface.topics);
  const called = new Set(surface.functions);
  for (const f of called) {
    const body = (db.functions.get(f) ?? '').replace(/--[^\n]*/g, ' ').toLowerCase();
    for (const m of body.matchAll(/'([a-z][a-z0-9]*(?:-[a-z0-9]+)*-)'\s*\|\|/g)) if (db.topics.has(m[1])) topics.add(m[1]);
    for (const m of body.matchAll(/(?<![\w.])(?:public\.)?([a-z_]\w*)\s*\(/g)) if (db.functions.has(m[1])) called.add(m[1]);
    for (const m of body.matchAll(/\b(?:from|join|into|update|delete\s+from)\s+(?:only\s+)?(?:public\.)?([a-z_]\w*)\b/g)) {
      if (db.tables.has(m[1])) tables.add(m[1]);
    }
  }
  return { ...surface, functions: [...called].sort(), tables: [...tables].sort(), topics: [...topics].sort() };
}

/** The checkout's files, for deriveClientSurface. */
export function checkoutTree(root = ROOT) {
  return {
    read: (file) => { try { const p = join(root, file); return statSync(p).isFile() ? readFileSync(p, 'utf8') : null; } catch { return null; } },
    list: (dir) => { try { return readdirSync(join(root, dir), { recursive: true }).map((f) => posix.join(dir, String(f).replaceAll('\\', '/'))); } catch { return []; } },
  };
}

/** The text of each blob, by id, read in one `git cat-file --batch`. Throws when git cannot give one:
 *  a file read as empty would look like code that calls nothing. */
export function readBlobs(oids, root = ROOT) {
  const texts = new Map();
  const wanted = [...new Set(oids)];
  if (!wanted.length) return texts;
  const r = spawnSync('git', ['cat-file', '--batch'], { cwd: root, input: `${wanted.join('\n')}\n`, maxBuffer: 1 << 30, windowsHide: true });
  if (r.error || r.status !== 0) throw new Error(`git cat-file failed: ${(r.error?.message || r.stderr.toString() || `exit ${r.status}`).trim().split('\n').pop()}`);
  let at = 0;
  for (const oid of wanted) {
    const nl = r.stdout.indexOf(10, at);
    const [, type, bytes] = nl < 0 ? [] : r.stdout.subarray(at, nl).toString().split(' ');
    const size = Number(bytes);
    if (type !== 'blob' || !Number.isInteger(size)) throw new Error(`git has no contents for ${oid}`);
    texts.set(oid, r.stdout.subarray(nl + 1, nl + 1 + size).toString('utf8'));
    at = nl + 1 + size + 1;
  }
  return texts;
}

/** Every blob gitTree has read, by id: two builds share most of theirs. */
const blobTexts = new Map();

/** A commit's files under `dirs`. */
export function gitTree(rev, root = ROOT, dirs = ['src', 'companion-module/src', 'api', MIGRATIONS]) {
  const listed = spawnSync('git', ['ls-tree', '-r', rev, '--', ...dirs], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 30, windowsHide: true });
  if (listed.error || listed.status !== 0) throw new Error(`git ls-tree failed: ${(listed.error?.message || listed.stderr || `exit ${listed.status}`).trim().split('\n').pop()}`);
  const listing = listed.stdout;
  const blobs = new Map();
  for (const line of listing.split('\n')) {
    const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line);
    if (m && /\.(?:m?[jt]sx?|sql)$/.test(m[2])) blobs.set(m[2], m[1]);
  }
  const paths = [...blobs.keys()];
  for (const [oid, text] of readBlobs([...blobs.values()].filter((oid) => !blobTexts.has(oid)), root)) blobTexts.set(oid, text);
  return { read: (f) => blobTexts.get(blobs.get(f)) ?? null, list: (dir) => paths.filter((p) => p.startsWith(`${dir}/`)) };
}

// ── The record ────────────────────────────────────────────────────────────────────────────────

export const EMPTY = Object.freeze({ functions: [], tables: [], columns: {}, topics: [] });

/** Two surfaces together. */
export function unionSurface(a, b) {
  const columns = { ...a.columns };
  for (const [t, cols] of Object.entries(b.columns ?? {})) columns[t] = [...(columns[t] ?? []), ...cols];
  return sorted({ functions: [...a.functions, ...b.functions], tables: [...a.tables, ...b.tables], columns, topics: [...a.topics, ...b.topics] });
}

/** What `have` lacks of `want`, as readable names (`table.column`, `topic-`), or []. */
export function missingFrom(have, want) {
  const missing = [];
  for (const f of want.functions) if (!have.functions.includes(f)) missing.push(f);
  for (const t of want.tables) if (!have.tables.includes(t)) missing.push(t);
  for (const [t, cols] of Object.entries(want.columns)) for (const c of cols) if (!(have.columns[t] ?? []).includes(c)) missing.push(`${t}.${c}`);
  for (const p of want.topics) if (!have.topics.includes(p)) missing.push(`${p}*`);
  return missing;
}

/** The record at `root`, or an empty surface. */
export function readRecord(root = ROOT) {
  let text;
  try { text = readFileSync(join(root, RECORD), 'utf8'); } catch (error) { if (error.code === 'ENOENT') return EMPTY; throw error; }
  // A record that does not parse must stop db-push, not drop every name it holds.
  return { ...EMPTY, ...JSON.parse(text) };
}
export function writeRecord(surface, root = ROOT) {
  mkdirSync(dirname(join(root, RECORD)), { recursive: true });
  writeFileSync(join(root, RECORD), `${JSON.stringify(sorted(surface), null, 2)}\n`);
}

/** The client half db-push uses: the record together with what this tree's clients call now,
 *  and the server side those calls reach. */
export function liveSurface(root = ROOT, now = null) {
  const tree = checkoutTree(root);
  return withServerReach(unionSurface(readRecord(root), now ?? deriveClientSurface(tree)), migrationTexts(tree));
}

/** Why the record at `root` is stale, as lines, or [] when it is not. `base` is origin/main's
 *  record text, or null when that ref cannot be read. */
export function recordProblems(root = ROOT, { base, now = deriveClientSurface(checkoutTree(root)) } = {}) {
  const problems = [];
  const record = readRecord(root);
  const lacking = missingFrom(record, now);
  if (now.missing.length) problems.push(`a live client's entry is gone: ${now.missing.join(', ')}. Point LIVE_CLIENTS in scripts/live-surface.mjs at the page's new entry`);
  if (lacking.length) problems.push(`live clients call ${lacking.join(', ')}, which ${RECORD} does not record: run \`npm run check:live-surface -- --write\` and commit it`);
  if (base === null) problems.push(`cannot read origin/main's ${RECORD} to check that no name left it: fetch origin main`);
  else if (base !== undefined) {
    const lost = missingFrom(record, { ...EMPTY, ...JSON.parse(base) });
    if (lost.length) problems.push(`${RECORD} lacks ${lost.join(', ')}, which origin/main records. If main recorded it since this branch forked, merge origin/main and rerun \`npm run check:live-surface -- --write\`; otherwise a name leaves the live surface only through a cleanup migration (spec L1)`);
  }
  return problems;
}

/** origin/main's record text; undefined when origin/main predates the record, null when the ref
 *  itself is missing. */
function baseRecord(root = ROOT) {
  const ref = spawnSync('git', ['rev-parse', '--verify', '--quiet', 'origin/main'], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (ref.status !== 0) return null;
  // Only "not in that tree" means origin/main predates the record; any other failure (a blob a
  // partial clone could not fetch) is a missing base, and the gate says so.
  const listed = spawnSync('git', ['ls-tree', '--name-only', 'origin/main', '--', RECORD], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (listed.status !== 0) return null;
  if (!listed.stdout.trim()) return undefined;
  const shown = spawnSync('git', ['show', `origin/main:${RECORD}`], { cwd: root, encoding: 'utf8', windowsHide: true });
  return shown.status === 0 ? shown.stdout : null;
}

/** The record seeded from main's history: the client half at every `step`th first-parent commit
 *  that changed a live client's tree, and at the tip. */
export function seedFromHistory({ rev = 'origin/main', step = 1, root = ROOT, say = () => {} } = {}) {
  const commits = spawnSync('git', ['rev-list', '--first-parent', rev, '--', 'src', 'companion-module/src'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true })
    .stdout.split('\n').filter(Boolean);
  let surface = EMPTY;
  const picked = commits.filter((_, i) => i % step === 0);
  for (const [n, c] of picked.entries()) {
    surface = unionSurface(surface, deriveClientSurface(gitTree(c, root)));
    if (n % 50 === 0) say(`${n + 1}/${picked.length} ${c.slice(0, 9)}: ${surface.functions.length} functions`);
  }
  return surface;
}

/** The whole surface for printing: the server half db-push names, and the client half. */
export function printSurface(server, client) {
  const lines = ['THE LIVE SURFACE (scripts/live-surface.mjs; spec L1)', '', 'Server half (scripts/db-push.mjs):'];
  lines.push(`  every public table and function named ${server.prefix}*`);
  lines.push(`  tables: ${server.tables.join(', ')}`);
  lines.push(`  functions: ${server.functions.join(', ')}`);
  lines.push('', `Client half (what live clients call, now and in main's history):`);
  lines.push(`  functions (${client.functions.length}): ${client.functions.join(', ')}`);
  lines.push(`  tables (${client.tables.length}):`);
  for (const t of client.tables) lines.push(`    ${t}: ${(client.columns[t] ?? []).join(', ')}`);
  lines.push(`  realtime topics: ${client.topics.map((p) => `${p}*`).join(', ')}`);
  return lines.join('\n');
}

async function main(argv) {
  if (argv.includes('--seed')) {
    const step = Number(argv[argv.indexOf('--seed') + 1]) || 1;
    const seeded = unionSurface(seedFromHistory({ step, say: (l) => console.log(l) }), deriveClientSurface(checkoutTree()));
    writeRecord(unionSurface(readRecord(), seeded));
    console.log(`wrote ${RECORD}`);
    return 0;
  }
  if (argv.includes('--write')) {
    writeRecord(unionSurface(readRecord(), deriveClientSurface(checkoutTree())));
    console.log(`wrote ${RECORD}`);
    return 0;
  }
  const { LIVE_PATH_PREFIX, LIVE_PATH_SERVER_TABLES, LIVE_PATH_SERVER_FUNCTIONS } = await import('./db-push.mjs');
  const now = deriveClientSurface(checkoutTree());
  const client = liveSurface(ROOT, now);
  console.log(printSurface({ prefix: LIVE_PATH_PREFIX, tables: LIVE_PATH_SERVER_TABLES, functions: LIVE_PATH_SERVER_FUNCTIONS }, client));
  if (!now.functions.length) { console.error(`\nlive-surface: the live clients reach no database call (${LIVE_CLIENTS.join(', ')}); the reach broke`); return 1; }
  const problems = recordProblems(ROOT, { base: baseRecord(), now });
  for (const p of problems) console.error(`\nlive-surface: ${p}`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Not a top-level await: db-push imports this module, and main imports db-push.
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
