// DOES THIS SHELL COMMAND START HEAVY BROWSER WORK? - the one place that decides.
//
// WHY IT IS ITS OWN MODULE. Two consumers need the same answer from opposite directions:
// `scripts/hooks/guard-command.mjs` asks it of a command ABOUT to run, and `scripts/e2e-runs.mjs`
// asks the equivalent of a process ALREADY running. Keeping the list of sweeps in both meant two
// copies of the same fact, and a sweep added to one and not the other is a silent hole - the
// guard would refuse to start it while the detector reported the machine idle, or the reverse.
//
// It also has to be importable, and the hook is not: `guard-command.mjs` reads stdin at module
// top level, so importing it to test its matchers would hang waiting for input that never comes.
// A pure module has no such problem, which is the second reason this file exists.
//
// The matchers are POSITIONAL. Matching a bare string anywhere in the command text was wrong in
// a way that bit within a day: `grep -n "npm run test:e2e" AGENTS.md` contains the phrase and
// starts nothing, and denying it teaches everyone to route around the guard. So the command is
// split on shell separators and each segment is tested at its FIRST token, where an invocation
// has to live. A quoted argument is never in that position.
//
// Positional alone is too SHY, though, because things legitimately stand in front of an
// invocation: a wrapper (`bash -c "…"`), a lone `&`, a PowerShell `if ($?) { … }` block. So the
// "did somebody START this" matchers peel those off first (`invocationParts`) and test what is
// left. Every one of them reads off that same helper - having two of them on the narrow reading
// is what let seven spellings of an e2e run past the machine-wide refusal until 2026-09-02.

/**
 * The repo scripts that spin up a dev server and a pile of headless Chromium, as one alternation
 * shared by the command matcher below and the process detector in `scripts/e2e-runs.mjs`.
 *
 * Deliberately a NAMED list rather than "every script that imports chromium" - 36 of them do, and
 * most are one-off analysis tools nobody runs during normal work. Blocking those would train
 * people to route around the guard. This covers the catalog quality gates AGENTS.md documents,
 * the factory, the render smokes, the `*bench*` family and the `*spike*` family. Anything missed
 * is still absorbed by the worker ladder (`scripts/e2e-workers.mjs`), which sizes a run off free
 * memory whatever else is resident.
 *
 * THE SPIKE FAMILY WAS ADDED 2026-08-15, AFTER FALLING INTO THE HOLE. `spike-mark-clearance-sweep`
 * renders 24 designs at 1920x1080 through the app for about four minutes - the same workload a
 * suite is, by the same measure - and it was started three times beside another worktree's live
 * configured suite, because nothing in the alternation matched its name. The `spike-*` set plus
 * `pro-spike` are one rig: the Pro spike runner and the calibration sweeps that read its
 * thresholds off the catalog. `[\w-]*spike[\w-]*` is deliberately the same shape as the `*bench*`
 * entry beside it, so a NEW spike script is covered by being named like its siblings rather than
 * by somebody remembering this file. The price of a name-shaped rule is that it also catches
 * things that merely SOUND like a job; `SERVER_SCRIPTS` below carves those back out.
 */
/**
 * The scripts whose names fall inside the families above and that are NOT browser work.
 *
 * A SERVER IS NOT A SWEEP. `dev-bench.mjs` is a Vite dev server with a crash log around it, and
 * it stays up for as long as somebody is benching - hours. `bench-dispatcher.mjs` is a module
 * that server preloads (`--import`), so it appears in the SAME process's command line and the
 * detector counted one dev server twice. `ai-bench-server.mjs` restarts that server per
 * candidate. None of the three opens a browser; what they cost is one Vite, which is what the
 * sessions running beside them already pay.
 *
 * Measured 2026-08-17: a bench server left up in one worktree reported as two running sweeps and
 * parked every other session's browser work for 55 minutes, with no finite job anywhere to wait
 * for. Mutual exclusion has to be against jobs that END; a long-lived server in the list turns
 * the guard from serialisation into a deadlock nobody can see the far end of.
 */
export const SERVER_SCRIPTS = 'dev-bench|bench-dispatcher|ai-bench-server';

export const SWEEP_SCRIPTS =
  'l3-sweep|type-floor|overflow-sweep|field-coverage|numerals|factory|catalog-geometry'
  // The two CATALOG MEASUREMENT instruments (docs/CATALOG_VARIETY.md). Both launch Chromium over
  // the whole registry, so they are browser work by every measure the guard cares about, and
  // neither is named like its siblings - the same hole the `*spike*` family sat in until
  // 2026-08-15. `palette-freedom` renders 490 designs TWICE, which is the heaviest of the two.
  + '|catalog-sameness|palette-freedom'
  // The TASTE re-judge (`pro-taste-rejudge.mjs`, docs/NOACG_PRO_PLAN.md §25). It mounts every
  // piece of every row in a finished round at 1920x1080 through the app - 108 of them on the two
  // checkpoint rounds, plus a catalog sweep in `--control` - so it is a job by every measure this
  // module cares about, and it is named like none of the families above. Renaming it into one
  // would make the name lie about what it does, so it is listed, which is the other half of the
  // rule AGENTS.md states.
  + '|pro-taste-rejudge'
  // THE `-sweep` SCRIPTS THAT LAUNCH CHROMIUM THEMSELVES, listed one by one because the family
  // is NOT safely name-shaped: of the scripts here whose name ends in `-sweep`, two
  // (`reference-companion-sweep`, `spx-corpus-sweep`) open no browser at all, so a
  // `[\w-]*-sweep` entry beside the `*bench*` and `*spike*` families would queue two scripts
  // that cost nothing - the "too eager" failure this module exists to avoid. All three below
  // render the catalog at 1920x1080 through the app: `occlusion-sweep` is the calibration the
  // occlusion rule is read off, `design-rules-audit-sweep` was already doing it unlisted, and
  // `footprint-stability-sweep` was listed the day it was written.
  // `footprint-stability-sweep` renders the whole registry TWICE (short text, then long), so it
  // is the heaviest of the three and the one that would hurt most sitting beside a live suite.
  // `text-containment-sweep` renders the whole registry once, drives every text field to a long
  // value and freezes the motion before reading, so it holds the machine for as long as its
  // siblings and belongs here for the same reason they do.
  + '|occlusion-sweep|design-rules-audit-sweep|footprint-stability-sweep'
  // `card-look-sweep` renders every design in a category full-frame and screenshots each one,
  // which is the same workload as its siblings above under a name none of them share.
  // `card-pair-sweep` renders the same set through the same rig and then compares every
  // same-category pair, so over `all` it is the whole registry - the heaviest card instrument.
  + '|card-look-sweep|card-pair-sweep'
  + '|text-containment-sweep'
  // `taste-frame-review` renders named designs (and an SVG import) at 1920x1080 through the app
  // and screenshots hold, long-text and step frames for a person to look at. A handful of
  // designs, not the registry - but it is the same rig as `card-look-sweep`, and a script that
  // is not named like a family is exactly the one the guard misses (`docs/VISUAL_TASTE_REVIEW.md`).
  + '|taste-frame-review'
  // `stage-fit-sweep` renders every STAGED design at 1920x1080 through the app and waits out the
  // webfont swap on each, which is the same workload as its siblings above.
  + '|stage-fit-sweep'
  // `svg-import-sweep` walks the whole SVG fixture corpus through the real import door in the
  // app, one Chromium context per fixture, door to export. It is named like the `-sweep` family
  // that is deliberately listed one by one above, so it is listed here for the same reason.
  + '|svg-import-sweep'
  // `flex-gap-sweep` renders every design TWICE at 1920x1080 through the app (native, and with
  // the old-engine flex-gap shim forced on) and compares the layouts - the overflow sweep's rig,
  // doubled.
  + '|flex-gap-sweep'
  // `svg-samples-check` runs the real importer over the practice library in a bundled Chromium,
  // and `docs-shots` drives the app to photograph the public docs. Neither is named like any
  // family above and neither has an npm entry, which is precisely why they were missed: a
  // script nobody types by its script name still opens a browser, and one started beside a live
  // suite is neither blocked by the guard hook nor seen by the process detector.
  + '|svg-samples-check|docs-shots'
  // `tutorial-shots` runs one e2e walk with the frame capture switched on (docs/tutorials/). It
  // spawns Playwright rather than Chromium, so the run's own globalSetup takes the machine-wide
  // e2e ticket and WAITS its turn - but waiting is not the same as not starting: priced as a walk
  // it is admitted beside a live suite and then sits in `waitForOtherRuns` for up to thirty
  // minutes holding a queue slot. Listed here so it is priced as the browser job it is.
  + '|tutorial-shots'
  // The two ACCEPTANCE artifact builders. Neither asserts anything, and that is exactly why
  // they are easy to forget here: a script nobody calls a test still opens Chromium and still
  // drives the whole app through it. `acceptance-pack` walks four productions, a hosted-page rig
  // over its own build, an exported package and a catalog category at three viewport sizes,
  // which is a job by every measure this module cares about.
  + '|acceptance-shots|acceptance-pack'
  // The PLAYOUT DASHBOARD frames, for the same reason as the two above and named like neither
  // family: it builds a production through the app and photographs it at four window sizes.
  + '|playout-dashboard-shots'
  // `ograf-external-walk` drives the SVG import road in the app, exports the package, and then
  // opens a SECOND browser page on somebody else's renderer and drives it there. Two pages and
  // two servers for the length of a wizard walk plus a graphic's whole lifecycle - the same
  // workload as the shots scripts above, under a name that matches no family here.
  // `ograf-spx-walk` is its SPX 1.4.1 sibling: four pages (app, renderer, controller and a bare
  // reference page) and two servers.
  + '|ograf-external-walk|ograf-spx-walk|ograf-server-check|ograf-bridge-check|ograf-devtool-check'
  + `|render-smoke[\\w-]*|(?!(?:${SERVER_SCRIPTS})\\.)[\\w-]*bench[\\w-]*`
  + '|[\\w-]*spike[\\w-]*';

/**
 * The programs that run code they are given: a script file, inline code, or stdin. The one list for
 * every guard. Shells are kept apart, because what they run is judged as commands.
 */
export const SHELL_INTERPRETERS = Object.freeze(['bash', 'sh', 'zsh', 'dash', 'ksh']);
export const CODE_INTERPRETERS = Object.freeze(['node', 'tsx', 'ts-node', 'bun', 'deno', 'python', 'py', 'perl', 'ruby', 'php']);
/** Interpreter flags whose argument is code itself, and Deno's `eval`. `-r` is that in PHP alone; Node preloads a file with it. */
export const INLINE_CODE_FLAGS = Object.freeze(['-e', '-p', '-c', '-r', '-ne', '-pe', '--eval', '--print', 'eval']);

/** The interpreter a word names (`/usr/bin/node`, `node.exe`, `python3.12`), or null. */
export function interpreterOf(word) {
  const name = word.split(/[\\/]/).pop().replace(/\.exe$/i, '').replace(/[\d.]+$/, '').toLowerCase();
  return CODE_INTERPRETERS.includes(name) || SHELL_INTERPRETERS.includes(name) ? name : null;
}

/**
 * The quote (`'`, `"` or null) that holds after character `i`, given the one that held before it.
 *
 * WHETHER A BACKSLASH ESCAPES A DOUBLE QUOTE IS THE CALLER'S CHOICE, because either answer alone
 * opens a hole. Bash escapes with it and PowerShell does not, and a hook is not told which shell
 * reads the command. `echo \"; cat .env` is two commands only when it does, and
 * `ls "C:\dir\"; node -e '...'` only when it does not. The .env guard asks with it and the
 * production-key guard without, as each did before they shared this.
 */
function quoteAfter(quote, text, i, { escapes = false } = {}) {
  const c = text[i];
  if (c === "'") return quote === '"' ? quote : quote ? null : c;
  if (c === '"' && quote !== "'" && !(escapes && text[i - 1] === '\\')) return quote ? null : c;
  return quote;
}

/**
 * Split shell text where `at(c, text, i, inDoubleQuotes)` says, never inside single quotes. The
 * pieces keep their quotes, for a rule that judges the text as it was typed.
 */
export function splitShell(text, at) {
  const pieces = [''];
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    quote = quoteAfter(quote, text, i, { escapes: true });
    if (quote !== "'" && at(c, text, i, quote === '"')) {
      pieces.push('');
      if (c === '$') i += 1; // the `(` of `$(`
      continue;
    }
    pieces[pieces.length - 1] += c;
  }
  return pieces;
}

/** Shell expansions in a stretch of text the shell expands (`$NAME`, `${NAME}`, `$env:NAME`). */
export function expansionsIn(text) {
  return [...text.matchAll(/\$(?:env:)?\{?([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]);
}

/**
 * The readings of a command line a refusal is judged on: as it was typed, and with what hides later
 * lines from the parsers here taken out (#3953). A rule refuses when it refuses ANY of them, so a
 * reading can only add a refusal: a mistake in the second one never allows what the first refuses.
 *
 * `Push-Location` is read as the `Set-Location` every rule already follows, in a reading of its own
 * that stops at `Pop-Location`, where the move ends.
 *
 * What a heredoc body or a here-string runs is read too (#3995): on its own, and after the rest of
 * the command, so that a `cd` before it still counts and one after it hides nothing. `depth` bounds
 * how many of them inside one another are followed.
 */
export function shellReadings(command, depth = 3) {
  const read = plainShell(command);
  const { plain } = read;
  const moved = plain.replace(/\bPush-Location\b/gi, 'Set-Location');
  const readings = [command, plain, moved === plain ? plain : moved.split(/\bPop-Location\b/i)[0]];
  const fed = depth > 0 ? fedCommands(read) : null;
  if (fed) readings.push(...shellReadings(fed.alone, depth - 1), ...shellReadings(fed.after, depth - 1));
  return [...new Set(readings)];
}

/**
 * What Bash runs out of a command's heredocs and here-strings: `$(...)` and backquotes in a body
 * whose tag is not quoted, the here-string an interpreter reads as its script, and either one piped
 * into an interpreter (`cat <<EOF | bash`, #4063). It takes what `plainShell` returns, and gives
 * that text `alone` and `after` the command without its heredocs, or null when there is none.
 */
function fedCommands({ marked, plain, hereStrings }) {
  if (!marked.includes('<<') && hereStrings.size === 0) return null;
  const { text, docs } = takeHeredocs(joinContinuations(plain));
  const fed = docs.flat().filter(({ quoted }) => !quoted).flatMap(({ body }) => splitSubstitutions(body).inside);
  const byTag = heredocsByTag(docs);
  for (const { words, heredocs, feeder } of shellCommands(withoutDuplicatedOutput(marked))) {
    const { program, script, before } = scriptOnStdin(words, hereStrings);
    if (!program) continue;
    const shell = SHELL_INTERPRETERS.includes(program);
    const limited = before.includes('timeout');
    const scripts = script === null ? [] : [script];
    if (script === null && openedBy(words, byTag).length === 0) {
      // What stands earlier in the pipeline is the script, up to a program that writes one of its own.
      let written = false;
      for (let from = feeder; from && !written; from = from.feeder) {
        for (const stage of from.commands()) {
          const source = commandOnStdin(stage.words, hereStrings);
          if (interpreterOf(source.words[source.at] ?? '')) written = true;
          else scripts.push(...openedBy(stage.words, byTag).map(({ body }) => body), ...(source.script === null ? [] : [source.script]));
        }
      }
    }
    // A here-string inside a script a shell reads from a heredoc is one more level down.
    if (shell) scripts.push(...heredocs.map(({ body }) => body).filter((body) => body.includes('<<<')));
    for (const text of scripts) {
      if (shell && !limited) fed.push(text);
      else fed.push(`${program} <<'NOACG_SCRIPT'\n${text}\nNOACG_SCRIPT`);
      // A `timeout` in front limits every wait in the script, so it stays in front of it.
      if (shell && limited && !text.includes("'")) fed.push(`${before.join(' ')} ${program} -c '${text}'`);
    }
  }
  if (fed.length === 0) return null;
  const alone = fed.map(closeQuote).join('\n');
  return { alone, after: `${text.replace(HEREDOC_OPENER, ' ')}\n${alone}` };
}

/** The text with `2>&1` and `&>` taken out, whose `&` would end the command for `simpleCommands`. */
const withoutDuplicatedOutput = (text) => text.replace(/\d*>&\d|&>/g, (at) => (at === '&>' ? '>' : ' '));

/** The heredocs of a text whose tags are all different, as `plainShell` makes them, by tag. */
const heredocsByTag = (docs) => new Map(docs.flat().map((doc) => [doc.tag, doc]));

/** The heredocs a simple command opens itself, not another command on its line. */
function openedBy(words, byTag) {
  return [...words.join(' ').matchAll(/<<-?(\w+)/g)].map(([, tag]) => byTag.get(tag)).filter(Boolean);
}

/**
 * Each simple command that is given text on a heredoc or a here-string in which the shell expands
 * variables: `{ words, text, toFile }`, its words from the program on, that text without its
 * `$(...)`, whose output is what lands there, and without what a backslash keeps literal, and
 * whether its output goes to a file. One whose output a variable takes (`BODY=$(cat <<EOF`) is left out.
 */
export function expandedStdin(command) {
  const { marked, hereStrings } = plainShell(command);
  if (!marked.includes('<<') && hereStrings.size === 0) return [];
  const { docs } = takeHeredocs(joinContinuations(marked));
  const byTag = heredocsByTag(docs);
  const found = [];
  for (const { words, output, captured } of shellCommands(withoutDuplicatedOutput(marked))) {
    if (captured) continue;
    const own = commandOnStdin(words, hereStrings);
    const texts = [
      ...openedBy(words, byTag).filter(({ quoted }) => !quoted).map(({ body }) => body),
      ...words.filter((word) => hereStrings.has(word)).map((word) => withoutSingleQuoted(hereStrings.get(word).typed)),
    ];
    // One inside a `bash -c` payload, which `plainShell` leaves as it is.
    if (texts.length === 0 && own.script !== null) texts.push(own.script);
    if (texts.length === 0) continue;
    found.push({
      words: own.words.slice(own.at),
      text: texts.map((text) => splitSubstitutions(text).outside).join('\n'),
      toFile: output !== null && !/^\/dev\/(?:std|tty|fd)/.test(output),
    });
  }
  return found;
}

/** A shell word without what stands in single quotes, where nothing is expanded; one inside `"` is a letter. */
const withoutSingleQuoted = (word) => word.replace(/(\\[\s\S]|"(?:\\[\s\S]|[^"\\])*")|'[^']*'/g, (_, kept) => kept ?? '');

/** Programs that run the command after them, and the shell words that stand in front of one. */
const RUNS_NEXT = new Set(['sudo', 'nohup', 'time', 'exec', 'command', 'builtin', 'env', 'timeout', 'nice', 'npx', 'do', 'then', 'else', 'if', 'while', 'until', '{', '!']);
/** Their flags whose value is the next word, which is not the command. */
const WRAPPER_VALUE = { sudo: /^(?:-[ugUhpCTDR]|--(?:user|group))$/, nice: /^-n$/, timeout: /^-[sk]$/, env: /^-[uC]$/ };
/** Interpreter flags whose value is the next word. */
const FLAG_WITH_VALUE = /^(?:[-+]\w*o|-O|--rcfile|--init-file|--require|--import|-[rWX])$/;

/**
 * The interpreter a simple command runs on what stands on its stdin, and the here-string it reads
 * there (Bash takes the last one): `{ program, script, before }`, where `before` is the words in front
 * of the interpreter, with nulls for what there is none of. An interpreter given a script file or inline code reads its stdin as data.
 */
function scriptOnStdin(all, hereStrings) {
  const { words, script, at } = commandOnStdin(all, hereStrings);
  const sources = words[at] === 'source' || words[at] === '.';
  const program = sources ? 'bash' : interpreterOf(words[at] ?? '');
  const none = { program: null, script: null };
  if (!program) return none;
  const found = { program, script, before: words.slice(0, at) };
  const shell = SHELL_INTERPRETERS.includes(program);
  for (let i = at + 1; i < words.length; i += 1) {
    const word = words[i];
    if (shell ? /^-\w*c$/.test(word) : INLINE_CODE_FLAGS.includes(word)) return none;
    if (word === '-' || (shell && /^-\w*s$/.test(word)) || /^\/dev\/(?:stdin|fd\/0)$/.test(word)) return found;
    if (FLAG_WITH_VALUE.test(word)) i += 1;
    else if (!word.startsWith('-')) return none;
  }
  return sources ? none : found;
}

/**
 * A simple command's words without its redirections, where its program stands in them (past
 * `sudo`, `VAR=x` and the like), and the here-string it reads, or null: `{ words, script, at }`.
 */
function commandOnStdin(all, hereStrings) {
  const words = [];
  let script = null;
  for (let i = 0; i < all.length; i += 1) {
    const typed = /^\d*<<<(.*)$/s.exec(all[i]); // inside a `bash -c` payload, which `plainShell` leaves as it is
    if (hereStrings.has(all[i])) {
      script = hereStrings.get(all[i]).script;
      if (words.at(-1) === '0') words.pop(); // `0<<<`
      i += 1;
    } else if (typed) script = typed[1] || (all[(i += 1)] ?? '');
    else if (/^\d*[<>][>|]?$/.test(all[i])) i += 1;
    else if (!/^\d*[<>]/.test(all[i])) words.push(all[i]);
  }
  let at = 0;
  for (let wrapped = null; at < words.length; at += 1) {
    if (RUNS_NEXT.has(words[at])) wrapped = words[at];
    else if (WRAPPER_VALUE[wrapped]?.test(words[at])) at += 1;
    else if (!/^[A-Za-z_]\w*=/.test(words[at]) && !(wrapped && /^(?:-|\d)/.test(words[at]))) break;
  }
  // A redirection may stand right against the program: `cat<<EOF`.
  if (at < words.length) words[at] = words[at].replace(/[<>].*$/s, '');
  return { words, script, at };
}

/** The text with a quote it leaves open closed, so that it hides nothing after it. */
function closeQuote(text) {
  let quote = null;
  for (let i = 0; i < text.length; i += 1) quote = quoteAfter(quote, text, i, { escapes: true });
  return text + (quote ?? '');
}

/**
 * A heredoc body, whose own quotes do not count, as the shell text `inside` each `$(...)` and pair of
 * backquotes, and as what stands `outside` them, less the characters a backslash keeps literal.
 */
function splitSubstitutions(body) {
  const inside = [];
  let outside = '';
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] === '\\') {
      i += 1;
      outside += ' ';
      continue;
    }
    if (body[i] !== '`' && !body.startsWith('$(', i)) {
      outside += body[i];
      continue;
    }
    const end = substitutionEnd(body, i, true);
    inside.push(body.slice(i + (body[i] === '`' ? 1 : 2), end));
    outside += ' ';
    i = end;
  }
  return { inside, outside };
}

/** What a shell word in quotes (`"a \"b\""`, `$'a\nb'`) says once Bash has read it. */
function unquote(word) {
  return word.replace(/\$'((?:\\[\s\S]|[^'\\])*)'|'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"|\\([\s\S])/g, (_, ansi, single, double, escaped) =>
    ansi?.replace(/\\([\s\S])/g, (_all, c) => ({ n: '\n', t: '\t' })[c] ?? c) ?? single ?? double?.replace(/\\(["\\$`])/g, '$1') ?? escaped);
}

/**
 * Where the `$(...)` or the backquotes opened at `i` close, or the end of the text. With `quotes`, a
 * bracket in quotes does not count, unless that finds no end.
 */
function substitutionEnd(text, i, quotes = false) {
  if (text[i] === '`') {
    const close = text.indexOf('`', i + 1);
    return close < 0 ? text.length : close;
  }
  let depth = 0;
  let quote = null;
  for (let j = i + 1; j < text.length; j += 1) {
    if (quotes) quote = quoteAfter(quote, text, j, { escapes: true });
    if (quote) continue;
    if (text[j] === '(') depth += 1;
    else if (text[j] === ')' && (depth -= 1) === 0) return j;
  }
  return quotes ? substitutionEnd(text, i) : text.length;
}

/**
 * The command with its comments dropped, and with `<<` left only where Bash opens a heredoc: not in
 * a here-string (`<<< word`), arithmetic (`$((1 << N))`) or quoted text. Each heredoc gets a plain
 * tag, so `<<END-OF` and `<<'END OF'` end where Bash ends them. One that never ends keeps its lines
 * as commands, because nothing says they are only text. Escaped quotes are blanked, since the parsers
 * read some of them as real ones. A shell's `-c` payload is itself shell text, so its `<<` stays.
 *
 * Returns it as `plain`, and as `marked`, where a word that is a key of `hereStrings` stands for each
 * `<<<`; its value is that here-string, as `typed` and as the `script` it says. Those words and the
 * plain tags start with a name the command does not contain, so no line of a body is one.
 */
function plainShell(command) {
  const heredocs = [];
  const blanks = [];
  const end = terminators(command);
  // PowerShell escapes with a backquote, so one without a partner opens nothing.
  const substitutes = (command.match(/`/g) ?? []).length % 2 === 0;
  // What is open around here: `"`, a backquote, or `(` for a group and for `$(`, inside which a
  // quote starts afresh.
  const open = [];
  let out = '';
  let tags = 0;
  const prefix = (command.match(/HEREDOC_*/g) ?? []).reduce((name, used) => (used.length < name.length ? name : `${used}_`), 'HEREDOC_');
  const hereStrings = new Map();
  let i = 0;
  const copy = (to, isCode = false) => {
    out += isCode ? command.slice(i, to) : command.slice(i, to).replace(/<</g, '  ');
    i = to;
  };
  while (i < command.length) {
    const c = command[i];
    const top = open.at(-1);
    const quoted = top === '"' || top === CODE;
    const rest = command.slice(i, i + 200);
    if (c === '\\') {
      if (/['"]/.test(command[i + 1] ?? '')) {
        out += '__';
        i += 2;
      } else copy(i + 2);
    } else if (c === '`' && substitutes) {
      if (top === '`') open.pop();
      else open.push('`');
      copy(i + 1);
    } else if (c === '"') {
      if (top === '"' || top === CODE) open.pop();
      else open.push(SHELL_PAYLOAD.test(command.slice(Math.max(0, i - 24), i)) ? CODE : '"');
      copy(i + 1);
    } else if (rest.startsWith('$((') || (!quoted && rest.startsWith('(('))) {
      const sum = /^\$?\(\([^\n]*?\)\)/.exec(rest)?.[0];
      if (sum) copy(i + sum.length);
      else {
        open.push('(');
        copy(i + (c === '$' ? 2 : 1));
      }
    } else if (rest.startsWith('$(')) {
      open.push('(');
      copy(i + 2);
    } else if (quoted) {
      copy(i + (rest.startsWith('<<') ? 2 : 1), top === CODE);
    } else if (/^@(['"])\r?\n/.test(rest) && command.includes(`\n${command[i + 1]}@`, i)) {
      // A PowerShell here-string: text up to its own end, whatever quotes are in it.
      copy(command.indexOf(`\n${command[i + 1]}@`, i) + 3);
    } else if (c === "'") {
      const escapes = command[i - 1] === '$';
      const isCode = SHELL_PAYLOAD.test(command.slice(Math.max(0, i - 24), i));
      let close = i + 1;
      while (close < command.length && command[close] !== "'") close += escapes && command[close] === '\\' ? 2 : 1;
      if (escapes) {
        out += command.slice(i, close + 1).replace(/\\'/g, '__').replace(/<</g, '  ');
        i = close + 1;
      } else copy(close + 1, isCode);
    } else if (c === '(') {
      open.push('(');
      copy(i + 1);
    } else if (c === ')') {
      if (top === '(') open.pop();
      copy(i + 1);
    } else if (c === '#' && /^$|[\s;|&()`]/.test(command[i - 1] ?? '')) {
      while (i < command.length && command[i] !== '\n') i += 1;
    } else if (rest.startsWith('<#') && command.includes('#>', i)) {
      i = command.indexOf('#>', i) + 2; // PowerShell's block comment
    } else if (rest.startsWith('<<<')) {
      HERE_STRING.lastIndex = i;
      const word = HERE_STRING.exec(command)?.[1];
      const mark = `${prefix}STRING${hereStrings.size}`;
      if (word) hereStrings.set(mark, { typed: word, script: unquote(word) });
      out += word ? ` ${mark} ` : '   ';
      i += 3;
    } else if (rest.startsWith('<<')) {
      const opener = /^<<(-?)[ \t]*((?:\\.|'[^'\n]*'|"[^"\n]*"|[^\s;|&()<>'"\\])+)/.exec(rest);
      if (!opener) {
        copy(i + 2);
        continue;
      }
      const tag = opener[2].replace(/\\(.)|['"]/g, '$1');
      const mark = `${prefix}${(tags += 1)}`;
      const literal = tag !== opener[2];
      heredocs.push({ tag, mark, literal, at: out.length, indented: opener[1] === '-', length: mark.length + (literal ? 4 : 2) });
      out += literal ? `<<'${mark}'` : `<<${mark}`;
      i += opener[0].length;
    } else if (c === '\n' && heredocs.length > 0) {
      out += c;
      i += 1;
      for (const doc of heredocs.splice(0)) {
        const at = end(doc, i);
        if (at < 0) {
          blanks.push(doc);
          continue;
        }
        const eol = command.indexOf('\n', at);
        // What follows the tag on its line (`EOF)`) is not part of the body.
        const after = command.slice(at, eol < 0 ? command.length : eol).trim().slice(doc.tag.length);
        // Under a quoted tag a backslash at the end of the body does not join the tag's line to it.
        const body = command.slice(i, at);
        out += `${doc.literal ? body.replace(/\\(\r?\n)$/, '$1') : body}${doc.mark}\n${after}${eol < 0 ? '' : '\n'}`;
        i = eol < 0 ? command.length : eol + 1;
      }
    } else {
      copy(i + 1);
    }
  }
  // A heredoc still waiting for its first line never ends either.
  let plain = '';
  let from = 0;
  for (const { at, length } of [...blanks, ...heredocs]) {
    plain += out.slice(from, at) + ' '.repeat(length);
    from = at + length;
  }
  const marked = plain + out.slice(from);
  return { marked, plain: hereStrings.size === 0 ? marked : marked.replaceAll(new RegExp(`${prefix}STRING\\d+`, 'g'), ' '), hereStrings };
}

/** A here-string and its word. */
const HERE_STRING = /<<<[ \t]*((?:\$?'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|\\.|[^\s;|&()<>'"\\])+)/y;
/** What stands right before the quoted text a shell is given to run. */
const SHELL_PAYLOAD = /(?:^|\s)-(?:\w*c|Command)\s+$/i;
/** Double quotes around such a payload, in `plainShell`'s record of what is open. */
const CODE = 'payload';

/**
 * Finds where the body of a heredoc ends: `({ tag, indented }, from)` gives the start of its
 * terminator line, or -1. The tag alone on its line comes first; then, as the older reading takes it,
 * the tag with space around it, or with what closes `$(...)` after it. The lines are listed once, so
 * a command that opens thousands of heredocs takes no longer than its length.
 */
function terminators(command) {
  let lists = null;
  const list = () => {
    lists = { exact: new Map(), indented: new Map(), loose: new Map() };
    let at = 0;
    for (const typed of command.split('\n')) {
      const line = typed.replace(/\r$/, '');
      for (const [kind, key] of [['exact', line], ['indented', line.replace(/^\t+/, '')], ['loose', line.trim().replace(/[)"'`;\s]+$/, '')]]) {
        const known = lists[kind].get(key);
        if (known) known.at.push(at);
        else lists[kind].set(key, { at: [at], next: 0 });
      }
      at += typed.length + 1;
    }
  };
  return ({ tag, indented }, from) => {
    if (!lists) list();
    for (const kind of [indented ? 'indented' : 'exact', 'loose']) {
      const known = lists[kind].get(tag);
      if (!known) continue;
      while (known.next < known.at.length && known.at[known.next] < from) known.next += 1;
      if (known.next < known.at.length) return known.at[known.next];
    }
    return -1;
  };
}

/** The command with each backslash-newline joined, as Bash reads it. */
export const joinContinuations = (command) => command.replace(/\\\r?\n/g, '');

/** What opens a heredoc on a line. */
const HEREDOC_OPENER = /<<-?\s*(['"]?)([A-Za-z_]\w*)\1/g;

/**
 * Heredoc bodies taken out of the text, each kept with the line that opened it: `{ text, docs }`,
 * where `docs[i]` lists `{ tag, body, quoted }` for line i of `text`. A quoted tag (`<<'EOF'`) is not
 * expanded. `perLine` is how many openers of one line are followed.
 */
function takeHeredocs(command, perLine = Infinity) {
  const all = command.split('\n');
  const lines = [];
  const docs = [];
  for (let i = 0; i < all.length; i += 1) {
    const mine = [];
    lines.push(all[i]);
    docs.push(mine);
    for (const [, quote, tag] of [...all[i].matchAll(HEREDOC_OPENER)].slice(0, perLine)) {
      const body = [];
      while (i + 1 < all.length && all[i + 1].trim() !== tag) body.push(all[(i += 1)]);
      i += 1; // the terminator
      mine.push({ tag, body: body.join('\n'), quoted: quote !== '' });
    }
  }
  return { text: lines.join('\n'), docs };
}

/**
 * The simple commands of one shell text, in order, read as the shell reads it: a quoted argument
 * may span lines. Each is `{ words, expands, nested, scope, heredocs, output, feeder }`: its words
 * with quotes removed, the variables the shell expands in it (single quotes excepted), the shell
 * text inside `$(...)` or backticks (judged as commands of their own), the subshell it runs in, the
 * heredocs opened on the lines it spans, the file its standard output goes to, or null, and the pipeline stage piped into it, or null: `{ commands(), feeder }`, a command or a whole group.
 *
 * `scope` is a path: `( ... )` opens a child of the scope it is in, so what an `unset` or `cd`
 * changes inside a subshell does not reach the commands after it.
 */
function simpleCommands(text, docs = [], root = '0') {
  const out = [];
  const scopes = [root];
  let opened = 0;
  let line = 0;
  let cur = { words: [], expands: [], nested: [], output: null, from: 0 };
  let word = null;
  let quote = null;
  // The stage before a `|` still waiting for its command, the last one that ended, and open groups.
  let piped = null;
  let last = null;
  const groups = [];
  const stage = (from, feeder) => {
    const to = out.length;
    return { commands: () => out.slice(from, to), feeder };
  };
  const openGroup = (bracket) => {
    groups.push({ bracket, from: out.length, feeder: piped ?? groups.at(-1)?.feeder ?? null });
    piped = null;
  };
  const closeGroup = (bracket) => {
    const at = groups.findLastIndex((group) => group.bracket === bracket);
    if (at < 0) return;
    const [group] = groups.splice(at);
    last = stage(group.from, group.feeder);
  };
  const endWord = () => {
    if (word !== null) cur.words.push(word);
    word = null;
  };
  const endCommand = () => {
    endWord();
    if (cur.words.length > 0) {
      cur.scope = scopes.at(-1);
      cur.heredocs = docs.slice(cur.from, line + 1).flat();
      if (cur.words[0] === '{') openGroup('{');
      cur.feeder = piped ?? groups.at(-1)?.feeder ?? null;
      piped = null;
      out.push(cur);
      last = stage(out.length - 1, cur.feeder);
      if (cur.words[0] === '}') closeGroup('{');
    }
    cur = { words: [], expands: [], nested: [], output: null, from: line };
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\n') line += 1;
    const next = quoteAfter(quote, text, i);
    if (next !== quote) {
      quote = next;
      word = word ?? '';
      continue;
    }
    if (quote === "'") {
      word += c;
      continue;
    }
    if (c === '`' || (c === '$' && text[i + 1] === '(')) {
      // A substitution: its text runs as commands of its own, and stands in this word as text.
      const end = substitutionEnd(text, i);
      cur.nested.push(text.slice(i + (c === '`' ? 1 : 2), end));
      word = (word ?? '') + text.slice(i, end + 1);
      line += (text.slice(i + 1, end + 1).match(/\n/g) ?? []).length;
      i = end;
      continue;
    }
    if (c === '$') {
      const [name] = expansionsIn(text.slice(i, i + 200));
      if (name) cur.expands.push(name);
    }
    if (quote === '"') {
      word += c;
    } else if (c === '(') {
      endCommand();
      openGroup('(');
      scopes.push(`${scopes.at(-1)}/${(opened += 1)}`);
    } else if (c === ')') {
      endCommand();
      closeGroup('(');
      if (scopes.length > 1) scopes.pop();
    } else if (c === '>') {
      const [, operator, target] = /^(>[>|]?)[ \t]*(["']?[^\s;|&<>()]*)/.exec(text.slice(i, i + 400));
      if (target && !/^(?:0|[2-9]|\d\d+)$/.test(word ?? '')) cur.output = target.replace(/["']/g, '');
      word = (word ?? '') + operator; // whole, since the `|` of `>|` is no pipe
      i += operator.length - 1;
    } else if (/[;|&\n]/.test(c)) {
      endCommand();
      if (c === '|' && text[i + 1] !== '|' && text[i - 1] !== '|') piped = last;
    } else if (/\s/.test(c)) {
      endWord();
    } else {
      word = (word ?? '') + c;
    }
  }
  endCommand();
  return out;
}

/**
 * Every simple command in a command line, as `simpleCommands` describes one, nested ones included:
 * the text of `$(...)` and backticks, and the payload of `bash -c`. A nested one runs in a child
 * scope, and is `captured` when a variable takes its output (`BODY=$(...)`). Bash joins a
 * backslash-newline before it reads anything, so this does too.
 */
export function shellCommands(command) {
  const { text, docs } = takeHeredocs(joinContinuations(command));
  const all = [];
  let nests = 0;
  const visit = (shell, heredocs, scope, depth, captured) => {
    for (const cmd of simpleCommands(shell, heredocs, scope)) {
      cmd.captured = captured;
      all.push(cmd);
      if (depth > 2) continue;
      const inner = [...cmd.nested];
      const runner = cmd.words.findIndex((w) => SHELL_INTERPRETERS.includes(interpreterOf(w)));
      // `-c`, the flags it is joined to (`bash -lc '...'`) and those after it (`bash -c -- '...'`).
      if (runner >= 0) {
        cmd.words.forEach((flag, i) => {
          if (i <= runner || !/^-\w*c$/.test(flag)) return;
          const after = cmd.words.slice(i + 1);
          inner.push(...new Set([after[0], after.find((w) => !w.startsWith('-'))].filter(Boolean)));
        });
      }
      for (const nested of inner) visit(nested, [], `${cmd.scope}/n${(nests += 1)}`, depth + 1, captured || onlyAssigns(cmd.words));
    }
  };
  visit(text, docs, '0', 0, false);
  return all;
}

/** Does this command only set variables (`A=1 B=2`, `export A=1`)? */
const onlyAssigns = (words) =>
  words.length > 0 && words.every((word, i) => /^[A-Za-z_]\w*=/.test(word) || (i === 0 && words.length > 1 && /^(?:export|local|readonly|declare)$/.test(word)));

/**
 * Drop every HERE-DOCUMENT body from a command line, leaving the command that opened it.
 *
 * A heredoc body is DATA, not commands, and the segmenter below splits on newlines - so a line
 * of prose that happens to start with an invocation-shaped word reads as an invocation. That is
 * the "too eager" failure mode this module was written to avoid, arriving by a route the quoted
 * argument rule cannot cover. It is not hypothetical: `git commit -F- <<'EOF'` with a message
 * whose paragraph opened "test:e2e:affected is the per-merge gate…" was refused as an attempt to
 * start a second suite. A guard that blocks writing a commit message is a guard people learn to
 * route around.
 *
 * Handles the three spellings that appear here - `<<TAG`, `<<'TAG'`/`<<"TAG"` and `<<-TAG` - and
 * an unterminated body (the rest of the text) rather than falling back to scanning it.
 *
 * Only the first heredoc a line opens is dropped. A `<<TAG` later on the line may be a comment or a
 * quoted word, and dropping a body for it would hide the commands that follow from every guard.
 */
export function stripHeredocBodies(text) {
  return takeHeredocs(text, 1).text;
}

/**
 * A command line's segments, each trimmed to the token an invocation would occupy. Leading
 * `VAR=value` prefixes are stripped so `NOACG_ALLOW_PARALLEL_E2E=1 npm run test:e2e` is still
 * recognised as an npm invocation.
 */
export function commandSegments(text) {
  return stripHeredocBodies(text)
    .split(/&&|\|\||[;|\n]/)
    .map((segment) => segment.trim().replace(/^(?:[A-Za-z_]\w*=\S*\s+)+/, ''));
}

/**
 * PLAN-ONLY invocations. `--list`, `--json` and `--help` make both `e2e-affected.mjs` and
 * Playwright print what they WOULD run and exit: no dev server, no browser, no memory. Treating
 * them as a suite blocks the cheapest thing a session can do - ask which specs a change selects
 * before deciding whether the run is worth queuing - and it is exactly what someone reaches for
 * while another checkout is busy, which is precisely when the guard fires. `--help` is on the
 * list for the same reason and one more: it is what a session types after the planner has just
 * REFUSED an unrecognised flag, so blocking it would answer a refusal with a second refusal.
 */
export function isPlanOnly(segment) {
  return /(?:^|\s)--(?:list|json|help)(?:\s|$)/.test(segment);
}

/**
 * Does THIS ONE INVOCATION start a Playwright run - through npm, npx, or the affected entry point?
 *
 * THE SCRIPT NAME NEEDS A RUNNER IN FRONT OF IT, and that requirement is not cosmetic tidying.
 * The prefix used to be optional, so a bare `test:e2e` token was an invocation all by itself. That
 * was harmless while a "part" was a whole shell segment - nothing sane starts a segment with the
 * bare name, because typing it runs nothing - and it stopped being harmless the moment
 * `invocationParts` began splitting on braces, which MANUFACTURES such a part out of an argument.
 * Measured 2026-09-02 against the real hook: `jq '.scripts | {test:e2e}' package.json` and
 * `echo {test:e2e}` were both refused as second suites. A guard that blocks reading package.json
 * is a guard people learn to route around, which is the failure this whole module is written
 * against.
 *
 * `run` is optional inside the prefix instead, because `pnpm test:e2e` is a real spelling the old
 * alternation missed (it allowed `npm run`, `pnpm run` and a bare `yarn`, but not `pnpm` alone) -
 * so this is narrower only on the form nobody can actually execute.
 *
 * `catalog-specs.mjs` IS AN ENTRY POINT HERE, NOT A SWEEP, for the same reason `e2e-affected.mjs`
 * is: it is a thin node door that spawns Playwright and ends, and its two runs are already seen by
 * the process detector as Playwright CLIs with their own place in the e2e queue. Listing it in
 * `SWEEP_SCRIPTS` would make the detector count the parent too, as a sweep `blockingRuns` always
 * yields to, so an earlier run waiting in globalSetup would wait on it while its own child waited
 * on that run. Unrecognised, its runs got no broader-run admission on a cloud worker (#3588).
 */
function startsE2e(part) {
  return (
    !isPlanOnly(part) &&
    (/^(?:npm|pnpm|yarn)\s+(?:run\s+)?test:e2e[\w:]*(?:\s|$)/.test(part) ||
      /^(?:npx\s+)?playwright\s+test(?:\s|$)/.test(part) ||
      /^node\s+\S*(?:e2e-affected|catalog-specs)\.mjs(?:\s|$)/.test(part))
  );
}

/**
 * Does this command start a Playwright run - through npm, npx, or the affected/focus entry point?
 *
 * READ OFF `invocationParts`, NOT OFF THE BARE SEGMENTS, and that was a hole for as long as this
 * module existed. Measured 2026-09-02 by feeding the real hook real events with a live browser job
 * on the machine: `npm run test:e2e` was refused, and `bash -c "npm run test:e2e"`,
 * `npm install; if ($?) { npm run test:e2e }`, `nohup npm run test:e2e`,
 * `powershell -NoProfile -Command "npm run test:e2e:affected"` and `cd /c/repo & npx playwright
 * test x` were all ALLOWED - seven spellings past a refusal whose whole job is to stop two
 * browser jobs sharing a 16 GB laptop. The PowerShell block form is not exotic here; `&&` is a
 * parser error in PowerShell 5.1, so the PowerShell tool's own instructions hand out
 * `A; if ($?) { B }`, which makes it the ORDINARY spelling on this machine's primary shell.
 *
 * `startsDevServer` was routed through the same helper on 2026-09-02 for the same reason, and its
 * header carries the argument for why positional matching alone is too shy once anything
 * legitimately stands in front of an invocation.
 */
export function invokesE2e(text) {
  return invocationParts(text).some(startsE2e);
}

/**
 * Why a whole-suite run is refused on this machine, and what to run instead. One text for both
 * refusals: the job queue's (`runsWholeSuite` below) and the planner's (`localRunPolicy` in
 * scripts/e2e-affected.mjs).
 */
export const WHOLE_SUITE_ON_GITHUB = [
  'Refused: the whole browser suite runs on GitHub Actions, not on this machine. CI runs it on the',
  'pull request and again on the merge group, and the machine has to stay responsive for everything',
  'else running on it.',
  '  Run the one or two specs that cover your change:  npm run queue -- "npm run test:e2e -- e2e/<name>.spec.ts"',
  '  Candidates:  node scripts/e2e-affected.mjs --list --files <changed paths>',
  '  A risky change or a CI failure to reproduce may name a larger set of specs, never the whole suite.',
].join('\n');

/** The two package scripts and the bare Playwright call that run the default config. */
const DEFAULT_SUITE_ENTRY = /^(?:(?:npm|pnpm|yarn)\s+(?:run\s+)?test:e2e(?::queued)?|(?:npx\s+)?playwright\s+test)(?=\s|$)/;
/** Flags that narrow a run, or point it at another config, so it is not the whole default suite. */
const NARROWS_RUN = /^(?:-g|--grep|--last-failed|--only-changed|-c|--config|--list|--help)(?:=|$)/;
/** Playwright flags whose value may follow as its own token, which is then not a file filter. */
const TAKES_VALUE = /^(?:--reporter|--retries|--timeout|--global-timeout|--repeat-each|--workers|-j|--project|--max-failures|--output|--trace|--shard)$/;

/**
 * Does this command run the WHOLE offline suite: Playwright on its default config with nothing
 * naming specs or narrowing it? `npm run test:e2e`, `npm run test:e2e:queued` and
 * `npx playwright test` with no file, grep or config argument. The job queue and the command
 * guard refuse these; the affected planner refuses its own whole-suite plans at run time, because
 * only it knows what a diff escalates to.
 *
 * Any other token that is not a flag or a flag's value is a file filter: the refusal is for the
 * plain spellings, not an adversary.
 */
export function runsWholeSuite(text) {
  return invocationParts(text).some((part) => {
    const entry = DEFAULT_SUITE_ENTRY.exec(part);
    if (!entry) return false;
    const rest = part.slice(entry[0].length).trim().split(/\s+/).filter((t) => t && t !== '--');
    return !rest.some((t, i) => NARROWS_RUN.test(t) || (!t.startsWith('-') && !TAKES_VALUE.test(rest[i - 1] ?? '')));
  });
}

/**
 * Does this command start a catalog sweep or a bench? They cost the same memory as a suite, so
 * they belong in the same mutual exclusion - the guard used to serialise suite-against-suite and
 * then let a sweep start alongside one, which costs exactly as much.
 *
 * Same parts helper as `invokesE2e`, and the same measurement: `bash -c "node
 * scripts/type-floor.mjs"` and `npm run build; if ($?) { node scripts/l3-sweep.mjs shots quiz }`
 * both walked past the refusal on 2026-09-02.
 */
export function invokesSweep(text) {
  return invocationParts(text).some(startsSweep);
}

const SWEEP_DIRECT = new RegExp(`^node\\s+\\S*scripts[/\\\\](${SWEEP_SCRIPTS})\\.mjs(?:\\s|$)`);
const SWEEP_VIA_NPM = /^(?:(?:npm|pnpm)\s+run\s+|yarn\s+)(?:bench|video):[\w:]+(?:\s|$)/;

/** Does THIS ONE INVOCATION start a catalog sweep or a bench? */
function startsSweep(part) {
  return SWEEP_DIRECT.test(part) || SWEEP_VIA_NPM.test(part);
}

/**
 * Does this command hand-start a DEV SERVER on a checkout's port?
 *
 * The rule it serves: a server nobody tracked, on a port a suite expects, blocks that suite (no
 * suite adopts a server it did not start, #2511) and lingers with whatever env it was started
 * with. That is why `npm run dev` and a bare `vite` are refused.
 *
 * IT LIVES HERE, NOT IN THE HOOK, for the reason this module exists at all: `guard-command.mjs`
 * reads stdin at module top level and cannot be imported, so a matcher kept inside it can never
 * be tested. This one guards a REFUSAL with a carve-out in it, which is precisely the shape that
 * must not drift - too shy and the refusal is decorative, too eager and it blocks the sanctioned
 * replacement it recommends.
 *
 * THE CARVE-OUT IS ONE SCRIPT, NOT A CATEGORY. `npm run dev:worktree` (scripts/dev-worktree.mjs)
 * is allowed because it enforces the same invariant mechanically - it serves the checkout its own
 * file sits in, on that checkout's RESERVED port, and refuses when that port is already busy. It
 * exists because the sanctioned alternative could not reach a linked worktree at all (measured
 * 2026-09-01; the full measurement is in that script's header and docs/DEV_PORTS.md). Anything
 * else that wants to start a server goes through it or through the preview tools.
 *
 * Positional like every matcher here, so `grep -n "npm run dev" AGENTS.md` and a commit message
 * quoting the command are not invocations - but positional alone is too SHY for this particular
 * rule, because a dev server is routinely reached through something else. `nohup npm run dev`,
 * `start npm run dev`, `bash -c "npm run dev"` and `cd x & npm run dev` all start a real server
 * on a real port, and the plain regex this replaced caught every one of them by matching the
 * text anywhere. So the invocation is looked for after the two things that legitimately stand in
 * front of one - a pass-through wrapper, and a `&` sequencing a segment the splitter leaves
 * whole - and nowhere else. Both directions are pinned in command-match.test.mjs.
 */
export function startsDevServer(text) {
  return invocationParts(text).some(invocationStartsDevServer);
}

/**
 * Commands that RUN another command, so what follows them is an invocation rather than an
 * argument. `bash -c` and friends take their payload quoted, which is the one place a quoted
 * string really is a command and the "a quoted argument is never in first position" rule would
 * get backwards.
 */
const RUNNER_PREFIX =
  /^(?:(?:nohup|start|time|exec)\s+|(?:bash|sh|zsh|cmd|powershell|pwsh)\s+(?:-NoProfile\s+|-NonInteractive\s+)*(?:-c|-Command|\/c|\/C)\s+)/i;

/**
 * The pieces of a command line that could each BE an invocation, with everything that legitimately
 * stands in front of one taken off.
 *
 * `commandSegments` splits on the separators every matcher shares. This adds the three things a
 * rule about "did somebody START this" needs on top, and they are kept here rather than in the
 * shared splitter because widening that would make the sweep and e2e matchers eager in ways they
 * were never measured for:
 *
 *   - a LONE `&`, which sequences in cmd/PowerShell and backgrounds in bash;
 *   - BRACES and the control-flow word in front of them. `A; if ($?) { B }` is the spelling the
 *     PowerShell tool's own instructions tell agents to use, because `&&` is a parser error in
 *     PowerShell 5.1 - so on this machine's primary shell it is the ORDINARY form, not an exotic
 *     one, and a matcher blind to it is blind most of the time. `pollsQueue` learned this the
 *     hard way ("the PowerShell shape sailed past a matcher written for the bash one");
 *   - PASS-THROUGH WRAPPERS, so `bash -c "npm run dev"` reads as the server it starts.
 *
 * Every "did somebody START this" matcher here now reads off this, which is the point: the three
 * rules it feeds - the dev-server refusal, the e2e mutual exclusion and the sweep mutual exclusion
 * - had drifted into two different answers about the same command line, and the two that were
 * still segment-only were the two that serialise the whole laptop.
 */
function invocationParts(text) {
  return partsOfSegments(startableSegments(text));
}

/**
 * The same peeling, applied to segments a caller has already chosen.
 *
 * Split out for `enqueuesWork`, which asks about the segments BEFORE an enqueue rather than about
 * the whole line. Without it that one rule would have kept the old narrow reading, and the hole
 * would simply have moved: `bash -c "npm run test:e2e" && npm run queue -- "y"` would have read as
 * a plain enqueue and been exempted from the mutual exclusion it just walked past.
 */
function partsOfSegments(segments) {
  return segments
    .flatMap((segment) => segment.split(/(?<!&)&(?!&)|[{}]/))
    .map((part) => stripRunners(part.trim().replace(CONTROL_FLOW_HEAD, '')));
}

/**
 * The loop and conditional words a shell puts in front of an invocation, in this repo's two
 * shells. Shared with `pollsQueue`, which needs exactly the same removal for the same reason.
 */
const CONTROL_FLOW_HEAD =
  /^(?:(?:do|then|else|until|while|if|foreach|for)\s*\([^)]*\)\s*|(?:do|then|else|until|while|if)\s+|[({]\s*)+/i;

/**
 * Strip pass-through wrappers and the quotes a shell runner's payload arrives in. Each pass
 * consumes a non-empty prefix, so it always terminates; the bound is only there to say that two
 * wrappers (`nohup bash -c "…"`) is already the exotic end of what this is for.
 */
function stripRunners(part) {
  let at = part;
  for (let i = 0; i < 3 && RUNNER_PREFIX.test(at); i += 1) {
    at = at.replace(RUNNER_PREFIX, '').trim().replace(/^(['"])(.*)\1$/s, '$2').trim();
  }
  return at;
}

/** The invocations themselves, once nothing legitimate is standing in front of them any more. */
function invocationStartsDevServer(part) {
  if (/^(?:(?:npm|pnpm)\s+run\s+|yarn\s+)dev:worktree(?:\s|$)/.test(part)) return false;
  // `npm run dev`, `npm run dev:bench`, `npm run preview`, and the pnpm/yarn spellings.
  if (/^(?:(?:npm|pnpm)\s+run\s+|yarn\s+)(?:dev|preview)\b/.test(part)) return true;
  // A direct Vite invocation, bare or through npx. The exclusion set keeps `vite.config.ts` and
  // path-shaped tokens out, and the QUOTES in it are what stops `grep "orphan\|vite" file` -
  // the splitter divides that on the `|` inside the pattern, leaving a segment that opens
  // `vite"`. That grep was refused for real while this branch was being reviewed.
  const vite = /^(?:npx\s+)?vite\b(?![.\-/\\'"])(.*)$/.exec(part);
  return vite ? !/^\s+build\b/.test(vite[1]) : false;
}

/** Does THIS ONE SEGMENT write a job to the queue rather than run anything? */
function segmentEnqueues(segment) {
  return (
    /^(?:(?:npm|pnpm)\s+run\s+|yarn\s+)queue(?::merge)?(?:\s|$)/.test(segment) ||
    /^node\s+\S*scripts[/\\]jobs\.mjs\s+add(?:-merge)?(?:\s|$)/.test(segment)
  );
}

/**
 * The segments that could START something, which is every segment UP TO the first enqueue.
 *
 * Everything from an enqueue onwards is that enqueue's ARGUMENT. The segmenter splits on shell
 * separators without regard for quoting, so a queued payload arrives here in pieces: `npm run
 * queue -- "set VAR=1&& npx playwright test x"` becomes `npm run queue -- "set VAR=1` followed by
 * a bare `npx playwright test x"`, and reading that second piece as an invocation is reading an
 * argument as a command. Truncating here rather than in each matcher is what makes the answer the
 * same for all of them - the guard's mutual-exclusion rule and its port check disagreed about
 * this exact command until they shared this function.
 *
 * **This is a mis-typing guard, not an adversarial one.** `npm run queue -- "…" && playwright
 * test x` is exempted too, because nothing here can tell that trailing half from the quoted
 * payload. Closing that would need a quote-aware splitter, and the rule it protects is about
 * accidental overlap between sessions.
 */
export function startableSegments(text) {
  const segments = commandSegments(text);
  const at = segments.findIndex(segmentEnqueues);
  return at === -1 ? segments : segments.slice(0, at);
}

/**
 * ENQUEUEING IS NOT RUNNING. `npm run queue` / `node scripts/jobs.mjs add` write a job and
 * return an id; the runner drains them strictly one at a time against a budget, which is the
 * mutual exclusion the guard exists to get.
 *
 * IT IS ASKED OF ANY SEGMENT, NOT ONLY THE FIRST. Testing the first segment alone meant an
 * ordinary `cd <worktree> && npm run queue -- "…"` was not recognised as an enqueue - the first
 * segment is the `cd` - and the guard then refused the one action it exists to recommend, at the
 * one moment queueing is most obviously right: something else is already running (measured
 * 2026-08-29, https://github.com/NoaCG/NoaCG-Studio/blob/0eec5a83382bfa79c8593939690fa86de12372db/docs/handoffs/2026-08-29-dd-svg-fitting-two.md).
 *
 * What the first-segment rule was really protecting is that a REAL run does not get a free pass
 * by mentioning the queue after it, and that is stated directly instead: an enqueue exempts the
 * command only when nothing BEFORE it already starts heavy work. So `npx playwright test x &&
 * npm run queue -- "y"` is still a run, and `cd x && npm run queue -- "y"` is still an enqueue.
 */
export function enqueuesWork(text) {
  const segments = commandSegments(text);
  const at = segments.findIndex(segmentEnqueues);
  if (at === -1) return false;
  const before = partsOfSegments(segments.slice(0, at));
  return !before.some((part) => startsE2e(part) || startsSweep(part));
}

/**
 * The scripts that MEASURE the app through a dev server somebody else has to have started.
 *
 * Every one of them says so in its own header, and every one of them, run without that server,
 * spends its whole slot collecting ERR_CONNECTION_REFUSED and then reports a failure that reads
 * like the app is broken. Queued at night behind a suite, that is a slot burned and a morning
 * spent on a false alarm.
 *
 * Listed rather than pattern-matched for the same reason `SWEEP_SCRIPTS` is: the names do not
 * form a family, and a matcher that guessed would either miss the next one or start refusing
 * scripts that bring their own server (Playwright configs do; nothing here does).
 */
export const DEV_SERVER_DEPENDENT_SCRIPTS =
  // `docs-shots` connects to `http://localhost:<dev-port.mjs>` and photographs the wizard for the
  // public docs page. It was already on the browser-job list above and missing from this one, so a
  // queued run with no server started, failed on connection refused, and read as a broken script.
  'docs-shots'
  + '|ai-lite-calibrate|ai-lite-regress|ai-vision-dataset|catalog-geometry|catalog-sameness|engine-floor'
  + '|factory|field-coverage|footprint-stability-sweep|import-suggest-audit|lite-on-pro-bank'
  + '|make-render-manifest|numerals|occlusion-sweep|overflow-sweep|pack8-shots|palette-freedom'
  + '|pro-harness-spike|pro-iterate-spike|pro-spike|pro-taste-rejudge|pro-type-calibrate|probe-composition'
  + '|reference-companion-sweep|reference-select-check|reference-select-simulate|svg-import-sweep'
  + '|render-smoke|render-smoke-hyperframes|render-smoke-video|spike-axis-calibrate'
  + '|spike-checkpoint-probe|spike-countdown-calibrate|spike-device-mutation-check'
  + '|spike-mark-clearance-sweep|spike-proportion-calibrate|spike-spacing-calibrate'
  + '|spike-structure-margins|spike-well-calibrate|text-containment-sweep|type-floor'
  + '|taste-frame-review';

// Built once: the job runner asks this per job on every poll, and a 40-alternative pattern is
// not worth recompiling five times a minute.
const DEV_SERVER_DEPENDENT = new RegExp(`^node\\s+\\S*scripts[/\\\\](${DEV_SERVER_DEPENDENT_SCRIPTS})\\.mjs(?:\\s|$)`);

/**
 * Does this command need a dev server that is ALREADY running on this checkout's port?
 *
 * Read off the startable segments for the same reason as the matchers above: enqueueing a script
 * that needs a server does not itself need one - the runner asks this again of the queued command
 * when it is that job's turn (`devServerPrecheck` in scripts/jobs-store.mjs).
 */
export function requiresRunningDevServer(text) {
  return startableSegments(text).some((segment) => DEV_SERVER_DEPENDENT.test(segment));
}

/**
 * Is this command a FOREGROUND POLL of the job queue - a loop, a sleep, a `--wait` around it?
 *
 * The queue's whole promise is that you enqueue and get an id back at once. Two sessions spent
 * 175 and 300+ minutes on 2026-08-28 sitting in hand-rolled poll loops over RAM-starved jobs
 * instead, which is the exact failure enqueueing exists to remove: the shell tool is killed at
 * 600 s, so past ten minutes nobody is even reading the answer the loop is waiting for.
 *
 * Answered as "queue command AND a waiting construct", because either half alone is innocent:
 * `node scripts/jobs.mjs log j-0007` is how you read a log, and `sleep 5` is not about the queue.
 */
export function pollsQueue(text) {
  // ENQUEUEING IS NEVER WAITING, whatever its payload says. `jobs.mjs add "… sleep 5 …"` returns
  // an id at once, and refusing it because the queued command contains a waiting word would deny
  // the very move this rule recommends.
  if (enqueuesWork(text)) return false;
  // A loop puts its own syntax in front of the invocation, and this repo's two shells spell it
  // differently: `while true; do node …` in bash, `while ($true) { node … }` in PowerShell. Both
  // heads are stripped, and a `{`/`}` is a separator here as much as a `;` is - without that the
  // PowerShell shape sailed past a matcher written for the bash one, on the shell this machine
  // actually uses.
  const segments = commandSegments(text)
    .flatMap((segment) => segment.split(/[{}]/))
    .map((segment) => segment.trim().replace(CONTROL_FLOW_HEAD, ''));
  const isQueueCall = (segment) =>
    /^node\s+\S*scripts[/\\]jobs\.mjs(?:\s|$)/.test(segment) ||
    /^(?:(?:npm|pnpm)\s+run\s+|yarn\s+)jobs(?:\s|$)/.test(segment);
  if (!segments.some(isQueueCall)) return false;

  // The waiting word is looked for PER SEGMENT, and never in the queue call's own arguments -
  // matching bare strings anywhere is the "too eager" failure this module exists to avoid, and
  // it would deny `jobs.mjs cancel j-7 && git branch -D claude/do-not-land`.
  const WAITING = /(^|\s)(sleep|Start-Sleep)(\s|$)|^(while|until|do|repeat)(\s|\(|$)/i;
  if (segments.some((segment) => !isQueueCall(segment) && WAITING.test(segment))) return true;

  // A `for` / `foreach` loop is a wait only when the queue call sits INSIDE it. A bounded loop
  // beside a queue read (`for f in a b; do echo $f; done; node scripts/jobs.mjs`) walks a list
  // and ends, and refusing it denied a planner's harmless listing on 2026-09-02 - the false
  // positive the orchestrator contract had carried as prose. So the loop is tracked rather than
  // pattern-matched: a `for`/`foreach` head opens it, a bash `done` closes it, and in the brace
  // form the split above leaves an EMPTY segment where the `}` was, which closes it too. A
  // sleepless `for i in $(seq 1 500); do node scripts/jobs.mjs; done`, or PowerShell's
  // `for(;;) { node scripts/jobs.mjs }`, is then still a poll.
  let depth = 0;
  for (const segment of commandSegments(text)) {
    const parts = segment.split(/[{}]/);
    const braced = parts.length > 1; // only a brace split makes an empty part mean "the loop closed"
    for (const part of parts) {
      const trimmed = part.trim();
      if (/^(?:for|foreach)\b/i.test(trimmed)) depth += 1;
      else if (depth > 0 && (trimmed === 'done' || (braced && trimmed === ''))) depth -= 1;
      else if (depth > 0 && isQueueCall(trimmed.replace(CONTROL_FLOW_HEAD, ''))) return true;
    }
  }
  return false;
}

/** The longest one wait may be given. An agent that needs longer starts a new wait. */
export const WAIT_LIMIT_MAX_SECONDS = 60 * 60;

/** What the agent is told when `endlessWait` finds `wait`: why, and how to add a limit. */
export function endlessWaitRefusal(wait) {
  return (wait.why === 'too-long'
    ? `Blocked: this polling loop is given ${Math.round(wait.seconds / 60)} minutes. One wait gets at most an hour; ` +
      'when it runs out, find out why, then start a new one.\n'
    : 'Blocked: this is a polling loop with no time limit (an `until`/`while` around a sleep, with no ' +
      '`timeout` and no deadline). A wait that cannot end never tells anyone it failed: on 2026-10-09 ' +
      '`until docker info; do sleep 5; done` polled for 14 hours because Docker was not running.\n') +
    'Give it a limit of up to an hour, so that running out ends it with a failure you are told about:\n' +
    "  timeout 600 bash -c 'until docker info >/dev/null 2>&1; do sleep 5; done'   (exits 124 when the time runs out)\n" +
    '  PowerShell: $deadline = (Get-Date).AddMinutes(10); while (-not (<check>)) { if ((Get-Date) -gt $deadline) ' +
    "{ throw 'timed out' }; Start-Sleep 5 }\n" +
    'When it runs out, find out why, fix the cause and start a new wait, or change course.';
}

/**
 * Is this command a POLLING LOOP THAT CANNOT END - an `until`/`while` (or PowerShell `while (…)` /
 * `do { } until`, or `for (;;)`) around a sleep, with no `timeout` and no deadline or counter?
 * docs/work-specs/agent-lifecycle/spec.md point 1: on 2026-10-09 `until docker info; do sleep 5;
 * done` polled for 14 hours because Docker was not running, and nothing ever said so. A loop with
 * an end fails when it runs out, and that failure is what tells its agent it is stuck.
 *
 * Returns null, `{ why: 'unbounded' }`, or `{ why: 'too-long', seconds }` for a `timeout` over
 * WAIT_LIMIT_MAX_SECONDS. Pure, so any harness can ask it: the Claude Code command guard and the
 * Codex one (`hooks/codex-guard-command.mjs`) both do, and refuse with `endlessWaitRefusal`.
 *
 * Each loop is judged on its own text, from its keyword to its `done` (or the end of the command):
 * the sleep, the counter or the clock has to be IN it, and a `timeout` counts only when the loop
 * runs inside that timeout's command. Quoted text is data unless it is a shell's `-c` / `-Command`
 * payload, so a commit message or a grep pattern that mentions a loop is not one. A `while read`
 * loop ends with its input.
 */
export function endlessWait(text) {
  // Most commands sleep nowhere, and a polling loop has to: nothing more to read for those.
  if (!SLEEP.test(String(text ?? ''))) return null;
  const body = stripHeredocBodies(String(text ?? ''));
  const code = maskQuotedData(body);
  for (const match of code.matchAll(/(?:^|[;&|\n({'"])\s*((?:while|until)\b|do\s*\{|for\s*\(\(?\s*;\s*;)/gi)) {
    const at = match.index + match[0].length - match[1].length;
    const rest = code.slice(at);
    if (/^(?:while|until)\s+(?:IFS=\S*\s+)?read\b/i.test(rest)) continue;
    const done = /\bdone\b/.exec(rest);
    const loop = done ? rest.slice(0, done.index) : rest;
    if (!SLEEP.test(loop)) continue;
    if (CLOCK.test(loop) || COUNTER.test(loop)) continue;
    const limit = timeoutSeconds(code.slice(commandStart(body, at), at));
    if (limit === null) return { why: 'unbounded' };
    if (limit > WAIT_LIMIT_MAX_SECONDS) return { why: 'too-long', seconds: limit };
  }
  return null;
}

/** What a polling loop waits with. */
const SLEEP = /(?:^|[^\w$-])(?:sleep|Start-Sleep)\b|\btimeout\s+\/t\b/i;

/** A clock in a loop is a deadline: `$SECONDS`, `date +%s`, `Get-Date`, a stopwatch. */
const CLOCK = /\$SECONDS\b|\bdate\s+\+%s|Get-Date|\[datetime\]|Stopwatch|\$deadline\b|\.Elapsed\b/;

/** A counter that moves in a loop bounds it: `i++`, `n=$((n-1))`, `i+=5`, `$i = $i + 1`, `seq`. */
const COUNTER =
  /\+\+|[a-z_]\w*--(?![\w-])|[-+]=\s*\d|\$\(\(\s*[a-z_]\w*\s*[-+]\s*\d+\s*\)\)|\(\(\s*[a-z_]\w*\s*[-+]=|\blet\s+\w+|\bseq\b|\$[a-z_]\w*\s*=\s*\$[a-z_]\w*\s*[-+]\s*\d/i;

/**
 * The text with every quoted string blanked out (same length, so indexes still line up), except a
 * string handed to a shell to run - the payload of `-c`, `-lc`, `-Command`.
 */
function maskQuotedData(text) {
  return text.replace(/("(?:[^"\\]|\\.)*"|'[^']*')/g, (quoted, _q, offset) =>
    /(?:^|\s)-(?:[a-z]*c|Command)\s+$/i.test(text.slice(Math.max(0, offset - 16), offset))
      ? quoted
      : quoted[0] + ' '.repeat(quoted.length - 2) + quoted.at(-1),
  );
}

/** Where the command containing `index` starts: just after the last separator outside quotes. */
function commandStart(text, index) {
  let start = 0;
  let quote = null;
  for (let i = 0; i < index; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === quote && text[i - 1] !== '\\') quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ';' || c === '&' || c === '|' || c === '\n') start = i + 1;
  }
  return start;
}

/**
 * The duration a coreutils `timeout` in the command is given, in seconds, or null when there is
 * none. Its options come first (`-k 5`, `--signal=KILL`, `-s TERM`), then the duration.
 */
function timeoutSeconds(command) {
  for (const match of command.matchAll(/(?:^|[\s({'"])timeout\s+([^\n;&|]*)/g)) {
    const tokens = match[1].trim().split(/\s+/);
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (/^(?:-k|-s|--kill-after|--signal)$/.test(token)) {
        i += 1;
        continue;
      }
      if (token.startsWith('-')) continue;
      const duration = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(token);
      if (!duration) break;
      return Number(duration[1]) * { '': 1, s: 1, m: 60, h: 3600, d: 86_400 }[duration[2]];
    }
  }
  return null;
}

/**
 * Does this command CREATE A BRANCH, and in which checkout does it say to do it?
 *
 * The rule it serves: the checkout that holds `main` is shared infrastructure, and a feature
 * branch parked in it breaks the landing queue in both directions - `scripts/auto-merge.mjs`
 * finds that checkout with `worktreeFor('main')`, then checks it out, merges, builds and resets
 * it on every integration. Both halves were paid for on 2026-08-28: a session that branched there
 * blocked another session's landing outright ("main is checked out nowhere"), and when the runner
 * took the tree back mid-build, that session's `npm run build` gated `main` instead of its own
 * branch AND STILL REPORTED GREEN. A green gate on the wrong tree is worse than a red one, which
 * is why this one is a refusal rather than a warning: both failures are silent in both directions.
 *
 * Returns `{ dir, branch }` per branch-creating invocation: the `git -C <path>` it names (`''` when
 * it names none, so the checkout is whatever the rest of the command line implies), and the name
 * being created. An empty array means nothing here creates a branch.
 *
 * IT IS CREATION, NOT OCCUPANCY, and that is narrower than the rule it serves. `git checkout
 * <existing-branch>` in the primary checkout causes the identical failure, but `git checkout foo`
 * and `git checkout src/foo.ts` are the same command line with the same shape - one moves HEAD and
 * one restores a file - so telling them apart needs the filesystem, which a refusal this broad
 * should not be guessing at. The narrow half is the one that is crisp, and it is the half a
 * session about to start work actually types.
 *
 * `git worktree add -b <branch> <path> origin/main` is NOT a branch creation by this definition, and must
 * not be: it is the sanctioned recipe the refusal recommends, and the branch it makes is checked
 * out somewhere else. Only `checkout` and `switch` move the tree they run in.
 */
export function branchCreations(text) {
  return gitInvocations(text)
    .map(branchCreationIn)
    .filter((creation) => creation !== null);
}

/**
 * Every git invocation this command line would RUN, as `{ dir, subcommand, args }`.
 *
 * `dir` is the `git -C <path>` it names, or `''` when it names none. One function for every git
 * rule here, so the two that ask about a checkout - which branch is being made, and where a commit
 * lands - cannot end up disagreeing about which checkout a command means. They did: the branch
 * rule read `-C` and the commit rule did not, so `git -C <other worktree> commit` was judged
 * against the wrong tree by one of the two.
 */
export function gitInvocations(text) {
  return invocationParts(text).map(parseGit).filter(Boolean);
}

/**
 * The checkouts a COMMIT in this command would land in - `''` for each invocation naming none.
 * Empty means nothing here commits.
 *
 * Deliberately narrower than the `\bgit\b[^\n;|&]*\bcommit\b` scan the commit-MESSAGE guards use.
 * Those read the raw text because the message they judge is embedded in it whatever the quoting,
 * and being over-eager there costs a rewritten message at worst. This one decides whether to go
 * and read the job queue, so it answers about an invocation: `git log --grep commit` is not one.
 */
export function commitCheckouts(text) {
  return gitInvocations(text)
    .filter((git) => git.subcommand === 'commit')
    .map((git) => git.dir);
}

/**
 * A `git` invocation split into the checkout it names, its subcommand, and that subcommand's
 * arguments - or null when the part is not a git invocation at all.
 *
 * A token walk rather than one regex, because git's GLOBAL options sit in front of the subcommand
 * and take their values in three shapes (`-C <path>`, `-c key=value`, bare flags). A balanced
 * quoted word, such as a path holding spaces, is read as one token.
 *
 * Each token loses its quotes and any closing paren. The splitter is not quote-aware, so the last
 * piece of `bash -c "cd x && git push origin main"` or `(cd x && git push)` arrives as `main"` or
 * `push)`, and read as written it named no branch and no subcommand at all. Redirections are the
 * shell's, not git's, so they are dropped: `2>/dev/null`, the `2>` the splitter leaves of `2>&1`,
 * and a bare `>` with the file after it. Read as arguments, `git push origin 2>&1` named a branch.
 */
function parseGit(part) {
  const rest = /^git\s+(.+)$/s.exec(part);
  if (!rest) return null;
  // A balanced quoted word stays one token, so a quoted -C path holding spaces still names the
  // path and leaves the subcommand after it; split on spaces, the frozen-branch rule saw no
  // subcommand there and never looked.
  const words = rest[1].trim().match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const tokens = [];
  for (let at = 0; at < words.length; at += 1) {
    if (/^[\d*&]?>>?$/.test(words[at])) at += 1;
    else if (!/^[\d*&]?>/.test(words[at])) tokens.push(words[at].replace(/^['"]+|['")]+$/g, ''));
  }
  let dir = '';
  const config = [];
  let at = 0;
  while (at < tokens.length && tokens[at].startsWith('-')) {
    if (tokens[at] === '-C' || tokens[at] === '--work-tree') {
      dir = tokens[at + 1] ?? '';
      at += 2;
      continue;
    }
    if (tokens[at] === '-c') config.push(tokens[at + 1]);
    at += tokens[at] === '-c' ? 2 : 1;
  }
  return { dir, subcommand: tokens[at] ?? '', args: tokens.slice(at + 1), ...(config.length ? { config } : {}) };
}

/** The create flags of the two subcommands that move the tree they run in. */
const BRANCH_CREATE_FLAGS = {
  checkout: ['-b', '-B', '--orphan'],
  switch: ['-c', '-C', '--create', '--force-create', '--orphan'],
};

/** `{ dir, branch }` if this invocation creates a branch, else null. */
function branchCreationIn(git) {
  const flags = BRANCH_CREATE_FLAGS[git.subcommand];
  if (!flags) return null;
  // Everything after `--` is a pathspec, so a create flag there names a FILE, not a branch.
  const end = git.args.indexOf('--');
  const options = end === -1 ? git.args : git.args.slice(0, end);
  const at = options.findIndex((token) => flags.includes(token));
  // The name is the token straight after the flag, and it is reported because ONE name is
  // legitimate in the primary checkout: `main`. Restoring that branch there is the one thing that
  // checkout is for, so a refusal that swept it up would block the recovery it exists to protect.
  return at === -1 ? null : { dir: git.dir, branch: options[at + 1] ?? '' };
}

/** A push that writes a remote. */
function isRealPush(git) {
  return git.subcommand === 'push' && !isDryRun(git);
}

/** A push that reports what it WOULD do and touches no remote: `--dry-run`, or `-n` in a cluster. */
function isDryRun(git) {
  return git.args.includes('--dry-run') || git.args.some((arg) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(arg));
}

/**
 * The pushes in this command line that could WRITE `main` on the remote, as `{ dir, how }`.
 *
 * Only GitHub's merge queue writes `main` (`root/land-finished-work-only-reconciles-current`), and
 * GitHub enforces that for everyone except a repository admin - which is what the agents run as,
 * with the ruleset's bypass set to "always". A direct push would land unreviewed and unverified,
 * and nothing would say so.
 *
 * `how` says how much the command line itself settles:
 *   - 'named': a refspec's DESTINATION is main (`main`, `HEAD:main`, `+main`, `:main`,
 *     `refs/heads/main`, `heads/main`, a `refs/heads/*` glob), the push sends every branch
 *     (`--all`, `--mirror`, `--branches`, or the matching push `:`), or the same line checked
 *     `main` out before a push of the current branch.
 *   - 'current': an implicit destination, including a source-only feature branch. Git's
 *     push.default, remote push refspecs and upstream configuration decide its destination.
 * With details=true the caller also receives the parsed invocation for local resolution.
 * `main:claude/x` writes `claude/x` and is not listed; neither is a dry run, which writes nothing.
 * Positional like every matcher here, so `echo "git push origin main"` is not a push.
 *
 * A MIS-TYPING GUARD, like `startableSegments` says of the rest: a push placed after an enqueue on
 * the same line is read as that enqueue's argument and missed, and so is a push to main inside a
 * queued payload, which the job runner later runs outside every hook.
 */
export function mainPushes(text, details = false) {
  const found = [];
  let onMain = false;
  for (const git of gitInvocations(text)) {
    onMain ||= checksOutMain(git);
    if (!isRealPush(git)) continue;
    const how = mainPushKind(git.args);
    if (how) found.push({ ...(details ? git : { dir: git.dir }), how: how === 'current' && onMain ? 'named' : how });
  }
  return found;
}

/** Push options that take the NEXT token as their value, so it is neither a remote nor a refspec. */
const PUSH_VALUE_OPTIONS = ['-o', '--push-option', '--repo', '--receive-pack', '--exec'];

/** Push options that send every branch, main among them. */
const PUSH_EVERY_BRANCH = ['--all', '--mirror', '--branches'];

/** Remote and refspecs, with Git's tag and deletion shorthand expanded. */
export function pushArguments(args) {
  const positional = [];
  let remote;
  for (let at = 0; at < args.length; at += 1) {
    if (args[at] === '--repo') remote = args[++at];
    else if (args[at].startsWith('--repo=')) remote = args[at].slice(7);
    else if (PUSH_VALUE_OPTIONS.includes(args[at])) at += 1;
    else if (!args[at].startsWith('-')) positional.push(args[at]);
  }
  if (!remote) remote = positional.shift();
  const refspecs = [];
  for (let at = 0; at < positional.length; at += 1) {
    if (positional[at] === 'tag') {
      const tag = `refs/tags/${positional[++at]}`;
      refspecs.push(`${tag}:${tag}`);
    } else refspecs.push(positional[at]);
  }
  return { remote, refspecs: args.includes('--delete') || args.includes('-d') ? refspecs.map((ref) => `:${ref}`) : refspecs };
}

function mainPushKind(args) {
  if (args.some((arg) => PUSH_EVERY_BRANCH.includes(arg))) return 'named';
  const { refspecs } = pushArguments(args);
  const writesMain = (spec) =>
    /^\+?:$/.test(spec) || /^(?:(?:refs\/)?heads\/)?(?:main|\*)$/.test(spec.replace(/^\+/, '').split(':').pop());
  if (refspecs.some(writesMain)) return 'named';
  // `--tags` with no refspec pushes the tags alone, not the checked-out branch.
  if (refspecs.length === 0) return args.includes('--tags') ? null : 'current';
  return refspecs.some((spec) => spec.includes('$') || !spec.includes(':')) ? 'current' : null;
}

/** Does this invocation leave `main` checked out (`git switch main`, `git checkout -B main …`)? */
function checksOutMain(git) {
  if (!BRANCH_CREATE_FLAGS[git.subcommand] || git.args.includes('--detach')) return false;
  const created = branchCreationIn(git);
  if (created) return created.branch === 'main';
  // `git checkout main <path>` and `git checkout main -- <path>` restore files and move nothing.
  const named = git.args.filter((arg) => !arg.startsWith('-'));
  return !git.args.includes('--') && named.length === 1 && named[0] === 'main';
}
