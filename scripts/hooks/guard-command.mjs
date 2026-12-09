// PreToolUse guard for shell commands (the Bash and PowerShell tools). Enforces, cheapest
// check first:
//
//  0. No command reads or prints a .env file's values (env-secrets.mjs).
//  0b. No one-off command uses the production admin key or access token (production-reach.mjs).
//  1. Dev servers go through `npm run dev:worktree` or the Claude preview tools, never a raw
//     shell command - a stray server on this checkout's port blocks its e2e runs, which never
//     adopt a server they did not start (e2e/AGENTS.md, "Gotchas when writing a spec").
//  1b. Branches are never created in the primary checkout - it is the tree the landing queue
//     checks out, merges, builds and resets, so a feature branch parked there breaks landing in
//     both directions, silently.
//  2. Commit messages follow the house rules (`root/write-commit-message-outside-developer-reading`
//     and `root/work-feature-branch-own-worktree-made`): no Co-Authored-By trailers, no
//     AI/agent/chat-session language, no internal plan codenames.
//  2b. Text written to GitHub (`gh issue|pr ...`) carries no prompt, owner notes or session ids
//     (github-text.mjs).
//  3. Commits never include dist/ or the generated .claude/launch.json.
//  3b. Nobody polls the job queue in the foreground, and no polling loop runs without a time limit.
//  3d. Nothing pushes to `main` - only the merge queue writes it.
//  4. The e2e suites only start when (a) no OTHER checkout of this repo is already running one -
//     several worktrees are normally live and each config asks for 4 workers, so two overlapping
//     runs exhaust a 16 GB laptop rather than sharing it - and (b) their port is free, since
//     no suite adopts a server it did not start (#2495, #2511) and the run would fail on it.
//
// The commit-message scan works on the raw command text (the message is embedded in it via
// -m / heredoc / here-string), so it is quoting-style agnostic.

import { isAbsolute, join } from 'node:path';
import { readHookInput, deny, gitOutput, checkoutKind } from './lib.mjs';
import { envSecretsRefusal, showsEnvSecrets } from './env-secrets.mjs';
import { productionReachRefusal } from './production-reach.mjs';
import * as rules from '../rules.mjs';
import { portsFor } from '../dev-port.mjs';
import { mainPushRefusal } from './main-push.mjs';
import { githubTextRefusal } from './github-text.mjs';
import { isPortBusy } from '../port-probe.mjs';
import { activeRuns, describeRuns } from '../e2e-runs.mjs';
import { configPorts, e2eRunConfigs } from './e2e-port.mjs';
import {
  branchCreations,
  commitCheckouts,
  endlessWait,
  endlessWaitRefusal,
  enqueuesWork,
  invokesE2e,
  invokesSweep,
  pollsQueue,
  runsWholeSuite,
  startsDevServer,
  WHOLE_SUITE_ON_GITHUB,
} from '../command-match.mjs';
import { checkoutRoot, commandCheckout, devPortOverride } from '../command-target.mjs';
import { jobsDir, rememberedAsBrowser } from '../jobs-store.mjs';

const input = await readHookInput();
const command = input?.tool_input?.command;
if (typeof command !== 'string' || command.length === 0) process.exit(0);

// WHICH CHECKOUT IS THIS COMMAND ABOUT? Every judgement below is per-checkout - the port belongs
// to one worktree, and "is anyone ELSE running?" needs to know which root is not somebody else.
// Neither answer may come from this process's own cwd. Two ways it is wrong at once: the hook's
// cwd is whatever Claude Code launched it in rather than where the work happens, and a session
// whose own directory is the main checkout routinely drives a worktree by absolute path. That
// cost four refused integration runs on 2026-08-29 - the guard checked 5174, the MAIN checkout's
// busy port, against a run that would have used this worktree's free 5202. The session's cwd
// arrives in the hook event (session-start.mjs reads it the same way); the command's own `cd`
// wins over it, because that is where the work will actually run.
//
// Resolved LAZILY and once. This hook runs before EVERY shell command in every session, and
// asking git costs about 50 ms - a tax worth paying on the handful of commands that reach a rule
// below, and not worth paying on `ls`.
const sessionDir = typeof input?.cwd === 'string' && input.cwd ? input.cwd : process.cwd();
let resolvedTarget = null;
function targetRoot() {
  if (resolvedTarget === null) resolvedTarget = commandCheckout(command, sessionDir) ?? sessionDir;
  return resolvedTarget;
}

// --- 0. No .env value reaches the transcript (#1281) ----------------------------------------
//
// Codex runs the same rule through codex-guard-command.mjs, and the Read and Grep tools through
// guard-read.mjs; env-secrets.mjs decides for all three.
const secretRead = showsEnvSecrets(command, sessionDir);
if (secretRead) deny(envSecretsRefusal(secretRead));

// --- 0b. No one-off command reaches production with the admin key (#2560) ---------------------
//
// production-reach.mjs decides; the Codex guard asks it too.
const productionReach = productionReachRefusal(command, { env: process.env, cwd: sessionDir });
if (productionReach) deny(productionReach);

// --- 1. Dev-server policy -----------------------------------------------------------------

// The matcher lives in command-match.mjs so it can be tested; this file cannot be imported.
if (startsDevServer(command)) {
  deny(
    "Blocked: this starts a dev server on a checkout's port without anything owning it - " +
      'every e2e suite starts its own pinned server and never adopts one it did not start ' +
      '(issues #2495, #2511), so this checkout\'s e2e runs would die on the busy port (see ' +
      'e2e/AGENTS.md "Gotchas when writing a spec").\n' +
      'Start it the sanctioned way instead:\n' +
      '  npm run dev:worktree   works in ANY checkout, and is the ONLY thing that works in a ' +
      'linked worktree. It serves the checkout its own file sits in, on that checkout\'s reserved ' +
      'port, and refuses if that port is busy. `node scripts/dev-worktree.mjs --print` shows the ' +
      'URL and the `--base` to hand a sweep, without starting anything.\n' +
      '  preview_start {name: "dev"}   fine in the PRIMARY checkout, where the preview tools own ' +
      'the process and preview_stop closes it. It does NOT reach a linked worktree: measured ' +
      "2026-09-01, one call served the launching session's checkout, reported a third checkout's " +
      'port, and the server was reaped because nothing answered there (docs/DEV_PORTS.md ' +
      '"Starting a dev server").\n' +
      'For a production build, run `npm run build`.',
  );
}

// --- 1b. A feature branch is never created in the PRIMARY checkout ---------------------------
//
// That checkout is shared infrastructure: it is where `main` lives, and a build run there gates
// `main` rather than your branch while still reporting green (root/never-occupy-checkout). It is
// also where every session goes to read what has landed. A feature branch sitting there breaks
// both, and both halves are silent - see `branchCreations` in command-match.mjs for the 2026-08-28
// measurement, made when the laptop lander also merged and RESET that checkout on every landing.
// Hence a refusal: a warning is only as good as somebody reading it, and neither failure
// announces itself.
// A Claude Code cloud session is the one exception: its machine is its own, no landing queue runs
// there, and its primary checkout is where `node_modules` were installed. A worktree there only
// cost the 2026-12-03 test wave's rows a dependency install they then had to link by hand.
const creations = process.env.CLAUDE_CODE_REMOTE === 'true' ? [] : branchCreations(command);
if (creations.length > 0) {
  const inPrimary = creations
    // `main` is the ONE name that belongs there. Recreating or resetting it in the primary
    // checkout is the recovery this rule protects, so refusing it would answer a broken tree with
    // a refusal to fix it.
    .filter(({ branch }) => branch !== 'main')
    .map(({ dir }) => namedCheckout(dir))
    .filter(Boolean)
    .find((root) => checkoutKind(root) === 'primary');
  if (inPrimary) {
    deny(
      `Blocked: this creates a branch in the PRIMARY checkout (${inPrimary}), which is shared ` +
        'infrastructure rather than a place to work - the landing queue checks it out, merges, ' +
        'builds and resets it on every integration ' +
        '(`root/never-occupy-checkout-holds-feature-branch`).\n' +
        'On 2026-08-28 that cost both halves at once: a branch parked there made every landing of ' +
        'the wave refuse with "main is checked out nowhere", and when the runner took the tree back ' +
        "mid-build, that session's `npm run build` gated `main` instead of its own branch and still " +
        'reported GREEN.\n' +
        'Make a worktree and do the work there instead:\n' +
        '  git fetch origin\n' +
        '  git worktree add -b <branch> .claude/worktrees/<name> origin/main\n' +
        '  cd .claude/worktrees/<name>\n' +
        'Branching inside a LINKED worktree is fine and is not what this refuses - only the one ' +
        'checkout whose job is being on `main`.',
    );
  }
}

// --- 2 + 3. Commit guards ------------------------------------------------------------------

// "git ... commit" within one shell command segment (not across ; | & or newlines).
const commitAt = command.search(/\bgit\b[^\n;|&]*\bcommit\b/);
const isCommit = commitAt !== -1;
// The message checks read from the commit onward: a report written by a heredoc before it is not
// the message (the 2026-12-03 test wave's coordinator was refused for quoting this rule in one).
// A commit that takes its message from a file (-F, --file) may have written it earlier in the same
// command, so it is read whole.
const fromFile = isCommit && /\s(?:-F|--file)(?:\s|=)/.test(command.slice(commitAt));
const commitText = !isCommit ? '' : fromFile ? command : command.slice(commitAt);

// The checkouts the commits actually land in. A `git -C <path>` on the commit itself wins, as it
// does at runtime: reading only the command line's cd chain refused a commit in a scratch worktree
// as FROZEN because the session's own branch had a live landing (measured 2026-12-08). Read off
// git INVOCATIONS, so text that merely mentions a commit (a `node -e` probe) reads no job queue.
// A `-C` git cannot resolve (a quoted path with spaces is not reassembled) is judged against the
// command line's checkout instead, so the frozen rule never loses a commit it cannot place.
const commitRoots = [...new Set(commitCheckouts(command).map((dir) => namedCheckout(dir) ?? targetRoot()))];

if (isCommit) {
  // A queued branch is frozen: a commit after queueing kills the landing (frozen-branch.mjs).
  const { liveLandingFor, frozenMessage } = await import('./frozen-branch.mjs');
  for (const root of commitRoots) {
    const frozen = await liveLandingFor(root);
    if (frozen) deny(frozenMessage({ ...frozen, what: 'commit' }));
  }

  // Never allowed, no escape hatch: agent co-author trailers and generated-with footers.
  if (/co-authored-by/i.test(commitText) || /🤖/u.test(commitText)) {
    deny(
      'Blocked: commit messages in this repo never carry Co-Authored-By trailers or ' +
        '"Generated with" footers (`root/work-feature-branch-own-worktree-made`). Rewrite the ' +
        'message without them.',
    );
  }

  // The em-dash, which is the tell readers actually complain about (owner, 2026-08-26: it is
  // "the one thing people complain about, claiming it's AI-written"). No escape hatch, because
  // a commit subject has never needed one - a plain dash, a comma or a colon always works, and
  // the character is not reachable by accident on any keyboard. Same rule as the copy gate on
  // user-facing text (scripts/check-copy.mjs); a commit message is read by outsiders too.
  if (/—/u.test(commitText)) {
    deny(
      'Blocked: this commit message contains an em-dash (—). Use a plain dash (-), a comma, or ' +
        'two sentences - the em-dash is the single most common reason a reader decides text was ' +
        'machine-written, and the history is read by outside developers.',
    );
  }

  // House-style violations: AI/agent mentions, chat-session phrases, internal plan codenames.
  // A commit genuinely about AI tooling may mention these - bypass by putting
  // ALLOW_AI_MENTION=1 in the command (any shell syntax; the literal text is what counts).
  const escaped = /ALLOW_AI_MENTION\s*=\s*1/.test(command);
  if (!escaped) {
    const STYLE_VIOLATIONS = [
      // (?![./\\-]) lets file/branch/path references through: CLAUDE.md, .claude/,
      // claude/branch-name, and Windows paths like C:\claude\repo (backslash separator).
      [/\bclaude\b(?![./\\-])/i, 'mentions Claude'],
      [/\bcodex\b/i, 'mentions Codex'],
      [/\bchatgpt\b/i, 'mentions ChatGPT'],
      [/\bcopilot\b/i, 'mentions Copilot'],
      [/\banthropic\b/i, 'mentions Anthropic'],
      [/\bopenai\b/i, 'mentions OpenAI'],
      [/\bas requested\b/i, 'chat phrase "as requested"'],
      [/\bas instructed\b/i, 'chat phrase "as instructed"'],
      [/\bper (?:your|the|my) instruction/i, 'chat phrase "per ... instructions"'],
      [/\bthis session\b/i, 'chat phrase "this session"'],
      [/\bthis conversation\b/i, 'chat phrase "this conversation"'],
      [/\bcontinued work\b/i, 'vague phrase "continued work"'],
      [/\bmade changes\b/i, 'vague phrase "made changes"'],
      [/\bai update\b/i, 'vague phrase "AI update"'],
      [/\bera[ -]?\d/i, 'internal era codename'],
      [/\bT\d\.\d\b/, 'internal plan codename (T3.5-style)'],
    ];
    const hits = STYLE_VIOLATIONS.filter(([pattern]) => pattern.test(command)).map(([, why]) => why);
    if (hits.length > 0) {
      deny(
        'Blocked: this commit command trips the commit-message style rules ' +
          `(\`root/write-commit-message-outside-developer-reading\`): ${hits.join('; ')}.\n` +
          `${rules.text('root/write-commit-message-outside-developer-reading')}\n` +
          'If a mention is deliberate because the commit is genuinely about AI tooling, include ' +
          'ALLOW_AI_MENTION=1 in the command to bypass this check.',
      );
    }
  }

  // Staged-content check: dist/ and the generated launch.json are never committed. Both are
  // gitignored, so reaching the index takes a force-add - catch it here. `git commit -a`
  // also sweeps in unstaged tracked changes, so scan those too when -a/--all is present.
  const indexRoot = commitRoots[0] ?? targetRoot();
  const staged = gitLines(indexRoot, ['diff', '--cached', '--name-only']);
  const sweepsTracked = /\bgit\b[^\n;|&]*\bcommit\b[^\n;|&]*(\s--all\b|\s-(?!-)[a-zA-Z]*a)/.test(command);
  const candidates = sweepsTracked ? staged.concat(gitLines(indexRoot, ['diff', '--name-only'])) : staged;
  const forbidden = candidates.filter((f) => f.startsWith('dist/') || f === '.claude/launch.json');
  if (forbidden.length > 0) {
    deny(
      `Blocked: this commit would include generated files that never go into the repo: ${[...new Set(forbidden)].join(', ')}.\n` +
        'dist/ is build output and .claude/launch.json is regenerated per-checkout by postinstall. ' +
        'Unstage them (git restore --staged <path>) and commit again.',
    );
  }
}

// --- 2b. GitHub text is for outside readers (github-text.mjs) ----------------------------------
const githubText = githubTextRefusal(command, sessionDir);
if (githubText) deny(githubText);

// --- 3b. No unbounded foreground wait on a queued job ----------------------------------------
//
// Enqueueing exists so nobody sits and waits, and a hand-rolled poll loop over the queue gives
// that back. Two sessions spent 175 and 300+ minutes in one on 2026-08-28, both on jobs the RAM
// floor was holding: the shell tool dies at 600 s, so from ten minutes on the loop was running
// with nobody reading it, and nothing anywhere said so. The bounded wait below is the most a
// session may do; past that the answer is a handoff, not a longer wait.
if (pollsQueue(command)) {
  deny(
    'Blocked: this waits on the job queue in the foreground, which is what enqueueing exists to ' +
      'remove - the shell tool is killed at 600 s and the wait outlives it, so a long poll is a ' +
      'session sitting on an answer nobody is reading (two ran 175 and 300+ minutes on 2026-08-28).\n' +
      'Read the queue once (`node scripts/jobs.mjs`), or wait with a bound: ' +
      '`node scripts/jobs.mjs wait <id>` gives up after 30 minutes and tells you what to do next.\n' +
      'If the job is genuinely long, ENQUEUE AND HAND OFF: the runner finishes it without you, and ' +
      'SessionStart reports what landed while you were away.',
  );
}

// --- 3b'. Every wait has a time limit ----------------------------------------------------------
//
// docs/work-specs/agent-lifecycle/spec.md point 1. A polling loop with no end never tells anyone it
// failed: on 2026-10-09 one polled `docker info` for 14 hours, and kept its session from being
// archived. With a limit, running out is a failure the agent is told about, in the foreground and
// in the background alike, and it can find the cause, fix it and wait again.
// Codex runs the same rule through its own hook (codex-guard-command.mjs), with the same words.
const wait = endlessWait(command);
if (wait) deny(endlessWaitRefusal(wait));

// --- 3d. Nothing pushes to `main`: only the merge queue writes it ------------------------------
//
const pushRefusal = mainPushRefusal(command, sessionDir);
if (pushRefusal) deny(pushRefusal);

// --- 4. Heavy browser work: one job per MACHINE ----------------------------------------------

// 4a. Nothing that drives a pile of headless Chromium may start while another such job is
//     running - an e2e suite, a catalog sweep, or a bench, in ANY checkout. They are the same
//     workload under different names: a dev server plus browsers, on a box measured to run out
//     of memory at around six browser workers. Two at once produced 59 live browser shells,
//     10.9 GB held by the test processes and available RAM down to 35 MB, at which point every
//     foreground app is being paged out. Neither job is at fault; the overlap is, and no
//     session can see it from inside its own checkout.
//     Serialising costs nothing: two jobs sharing one box do not finish sooner than two run
//     back to back, they only make everything else unusable while they do it.
//     A command the job runner caught launching a browser is browser work here too (#920): its
//     text says nothing, but the queue already knows (`rememberedAsBrowser` in jobs-store.mjs).
//     The configs a Playwright run will load, resolved off the command (e2e-port.mjs). It also
//     finds the npm and node spellings that spawn Playwright from a script, such as
//     `npm run endurance:election` and `npm run qualify:editor-projects` (#2503): `invokesE2e`
//     cannot see a child process, and those runs cost the same browsers as any suite. Only a
//     command that names a runner pays for resolving the checkout.
const e2eConfigs = /\b(?:playwright|npm|pnpm|yarn|node)\b/.test(command) ? e2eRunConfigs(command, targetRoot()) : [];
const spawnsE2e = invokesE2e(command) || e2eConfigs.length > 0;
const namedBrowserWork = spawnsE2e || invokesSweep(command);
if (namedBrowserWork || rememberedAsBrowser(jobsDir(), command)) {
  //   The whole default suite runs on GitHub Actions, never here: the job queue refuses it as a
  //   job, and this refuses it typed straight into the shell.
  if (runsWholeSuite(command)) deny(WHOLE_SUITE_ON_GITHUB);
  //   A command that already routes through the waiter serialises itself, so it is exempt:
  //   blocking it would be refusing the very fix this rule recommends.
  //   ENQUEUING is the strongest form of that fix and starts nothing at all - see
  //   `enqueuesWork` in command-match.mjs, which is where that answer lives so the matcher and
  //   its tests cannot drift apart from the rule.
  const selfQueuing =
    enqueuesWork(command) ||
    /e2e-runs\.mjs\s+--wait/.test(command) ||
    /\btest:e2e[\w:]*:queued\b/.test(command);
  const others = selfQueuing ? [] : activeRuns({ exclude: targetRoot() });
  if (others.length > 0 && !/NOACG_ALLOW_PARALLEL_E2E\s*=\s*1/.test(command)) {
    deny(
      `Blocked: browser-driving work is already running on this machine:\n${describeRuns(others)}\n` +
        (namedBrowserWork
          ? ''
          : 'The job queue caught this command opening a browser, so it counts as browser work; ' +
            '`npm run queue -- "<this command>"` runs it after.\n') +
        'A suite, a catalog sweep and a bench all cost the same memory, and two at once exhaust it ' +
        'rather than sharing it (see `root/enqueue-browser-driving-work-rather-than`).\n' +
        'Wait for it with `node scripts/e2e-runs.mjs --wait` (it blocks until clear, then exits 0), ' +
        'or queue the specs you need behind it: `npm run queue -- "npm run test:e2e -- e2e/<name>.spec.ts"`.\n' +
        'If the overlap is genuinely wanted, include NOACG_ALLOW_PARALLEL_E2E=1 in the command.',
    );
  }
}

// 4b. The port check applies to e2e runs only - a sweep starts its own server on the same port
//     and has no adopt rule to break.
if (spawnsE2e) {
  // WHICH PORT this run will bind: the one its config's own server binds (#2503). A config that
  // starts no server of ours (the production suite) has nothing to check. The port belongs to the
  // checkout the run will happen in, not to whoever is asking. An explicit DEV_PORT in the
  // command beats the record, because it beats it at runtime too, and the live port is then its
  // odd neighbour (scripts/dev-port.mjs).
  const ports = e2eConfigs.length ? new Set(e2eConfigs.flatMap((config) => configPorts(targetRoot(), config))) : ['offline'];
  const record = await portsFor(targetRoot());
  const override = devPortOverride(command);
  for (const kind of ports) {
    const live = kind === 'live';
    const port = override !== null ? override + (live ? 1 : 0) : live ? record.livePort : record.port;
    if (!(await isPortBusy(port, 750))) continue;
    deny(
      `Blocked: something is already listening on port ${port} - the ${kind} e2e port ` +
        `of the checkout this command runs in (${targetRoot()}).\n` +
        'Every e2e suite STARTS its own pinned server and never adopts one (issues #2495, #2511): a ' +
        'server started by hand holds its starter\'s backend and admin key in its api/ handlers, ' +
        'where no check can read them. So the run cannot start while this port is busy (see ' +
        'e2e/AGENTS.md "Gotchas when writing a spec").\n' +
        'Stop that server first (preview_stop if it was started with the preview tools), then re-run. ' +
        'If a killed run left it behind, nothing owns it and there is nothing to stop it FROM - ' +
        '`node scripts/e2e-runs.mjs --orphans` says whether that is the case, and `--kill-orphans` ' +
        'closes it.\n' +
        "Servers in other worktrees are harmless - they live on their own ports.",
    );
  }
}

process.exit(0);

/**
 * Does this command actually START an e2e run, as opposed to merely mentioning one?
 *
 * Matching the bare string anywhere in the text was wrong in a way that bites daily: `grep -n
 * "npm run test:e2e" AGENTS.md` contains the phrase and starts nothing, and denying it teaches
 * everyone to route around the guard. So the check is positional - the command is split on
 * shell separators and each segment is tested at its FIRST token, where an invocation has to
 * live. A quoted argument is never in that position, which is exactly the distinction we want.
 */
/**
 * Run git with the given args in `root`, and return stdout as trimmed lines. Callers pass the
 * checkout the command acts on rather than this process's cwd, for the same reason the port is
 * resolved that way: a commit made in one worktree must be judged against THAT worktree's index.
 */
function gitLines(root, args) {
  const out = gitOutput(root, args) ?? ''; // fail open - git itself will complain
  return out.split('\n').map((l) => l.trim()).filter(Boolean);
}

/**
 * The checkout an invocation's own `git -C <path>` names, or the one the command line implies.
 *
 * `-C` beats every other reading of the line, because it beats them at runtime too. It is resolved
 * against the checkout the command RUNS in rather than against this hook's cwd, which is somewhere
 * else entirely; and a `-C` git cannot resolve answers NULL rather than falling back, so a command
 * explicitly pointed somewhere unresolvable is never attributed to the tree the session happens to
 * be sitting in - that would refuse a command for a checkout it never named.
 */
function namedCheckout(dir) {
  if (!dir) return targetRoot();
  return checkoutRoot(isAbsolute(dir) ? dir : join(targetRoot(), dir));
}
