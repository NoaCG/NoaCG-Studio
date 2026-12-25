// gate: build
// guards: AGENTS.md, **/AGENTS.md, **/CLAUDE.md, .agent-workflows/**, .agents/**, .claude/**, docs/AGENT_WORKFLOWS.md
//
// Guard the shared Claude Code / Codex instruction architecture against drift.
//
// Canonical content:
//   - project rules: AGENTS.md
//   - reusable procedures: .agent-workflows/<name>.md
//
// Tool adapters:
//   - Claude Code: .claude/commands/<name>.md or .claude/skills/<name>/SKILL.md
//   - Codex: .agents/skills/<name>/SKILL.md
//
// A short alias (see WORKFLOW_ALIASES) is just a second pair of adapters pointing at an
// existing workflow - never a second copy of the procedure.
//
// See docs/AGENT_WORKFLOWS.md. This runs first in `npm run build`.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { parseFrontmatter as parseFrontmatterText } from './frontmatter.mjs';
import { GENERATED_MARKER } from './contracts-lib.mjs';
import { growthNote } from './growth-note.mjs';
import { measured } from './measured.mjs';
import * as rules from './rules.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_WRAPPER_LINES = 25;
// Only these execution procedures differ by harness; shared contracts and Claude stay put.
const CODEX_WORKFLOWS = new Map([
  ['plan-create', '.agents/skills/plan-create/references/codex.md'],
  ['plan-run', '.agents/skills/plan-run/references/codex.md'],
]);
const DEFAULT_PROJECT_DOC_MAX_BYTES = 32 * 1024;
// Membership means DESTRUCTIVE, not merely important - it is what earns the
// disable-model-invocation requirement below. `handoff` briefly joined while it removed its own
// worktree; it no longer touches cleanup at all, so it left again rather than diluting what this
// set means.
const EXPLICIT_ONLY_WORKFLOWS = new Set(['cleanup-worktrees']);
// Short invocation aliases: <alias> => <canonical workflow>. An alias owns adapters in BOTH
// tools, exactly as thin as a normal adapter, pointing at the target's canonical workflow -
// so a shortcut can never grow a second copy of the procedure. Never alias a destructive
// (explicit-only) workflow: a one-keystroke command must not be able to land anything.
const WORKFLOW_ALIASES = new Map([
  ['n', 'next'],
  ['o', 'orchestrator'],
  ['ask', 'walk'],
]);
const CLAUDE_ONLY_EXCEPTIONS = new Map([
  [
    'rescue',
    'Claude-specific adapter that delegates a long-running task from Claude Code to Codex.',
  ],
]);
const CRITICAL_WORKFLOW_MARKERS = new Map([
  [
    'next',
    [
      'Never invent work to have something to offer.',
      'git status --porcelain=v1 --branch',
      'node scripts/worktree-activity.mjs',
      'Never act on a collision.',
      'Verify before you list.',
      "Read, don't write.",
    ],
  ],
  [
    // The orchestrator runs a whole unattended wave, so its boundaries are pinned: each one is a
    // line a lean rewrite could drop with a green build, and each guards a failure nobody is awake
    // to catch. The rest of the file is free to change; its line limit is below.
    'orchestrator',
    [
      'One orchestrator at a time.',
      'Only the merge queue writes `main`.',
      'A gate lands alone.',
      '24 hours is the ceiling',
      "Never touch another session's worktree.",
      'One browser-driving job per machine.',
      '`docs/private/` stays private.',
      'node scripts/wave-plan-store.mjs --open',
      'node scripts/worktree-activity.mjs',
      // An unattended wave decides and records; the owner's intent, not his wording, is the target.
      'An unattended wave asks nothing.',
      "The owner's intent binds, his wording does not",
      // Every row lands itself, so the wave lands with or without anything watching it.
      'Then /check and /queue-merge.',
      // Learning edits what exists; a lesson that becomes a new file is how the docs grew.
      'Never write a new doc, record or note for a lesson.',
      'No handoff file',
    ],
  ],
  [
    // A plan run lasts until its phases are done unless the owner gave a date, phase after phase. Its order and no-repeat promises
    // live in the ledger script; these lines are the boundaries the script cannot hold.
    'plan-run',
    [
      'A wave runs alone; plan runs of different plans may run side by side',
      "A plan run ends when its phases are done, or on the owner's date if he gave one.",
      'Blocks stay at most 24 hours',
      'Only phases written in the plan.',
      'Only the merge queue writes `main`.',
      'node scripts/wave-plan-store.mjs --open',
      'node scripts/plan-run.mjs next',
      'You did not build it.',
    ],
  ],
  [
    // Every landing ends with the next session's prompt, in the final message and never on GitHub
    // (the repository is public). The heading, the empty case and the boundary are pinned.
    'queue-merge',
    [
      '**Then leave the next session its prompt, in your final message only.**',
      'the line `Nothing left.`',
      'the prompt never goes on GitHub',
    ],
  ],
  [
    'handoff',
    [
      'git rev-parse --short HEAD',
      'whether the working tree is clean',
      'last known verification command/result tied to that commit',
      // Verification already current is reused, never re-run; a fix made during handoff is verified.
      'Do not re-run verification that is',
      'Create or update no files',
      // A handoff exists so the NEXT session can judge the work, not obey a list. The why is
      // what makes that judgement possible, and it is the first thing to go when a handoff is
      // written in a hurry - so it is pinned. The other two are the fields a later session
      // cannot reconstruct once the branch is merged and the chat is archived.
      'Every item carries its WHY',
      'The files this branch touched',
      "Constraints: point, don't reprint.",
      // The archive verdict is a TEST, not an impression: archive-ready means committed, pushed
      // and contained in `main`, and containment that cannot be established reads as not safe.
      // Both ancestor checks are pinned because dropping either one turns the verdict back into
      // a feeling - a green feature branch would pass on "it all worked".
      'This is a TEST, not an impression.',
      'git merge-base --is-ancestor HEAD main',
      'git merge-base --is-ancestor HEAD origin/main',
      // Handoff FIXES what it finds (owner ruling 2026-09-20: a session reported a stale local
      // `main` as the owner's action when one fast-forward would have settled it). Pinned with
      // its limit, because the two only work together. It must also stay OUT of worktree cleanup
      // entirely - the owner does not want the option raised here, and since 2026-08-30 the
      // cleanup workflow decides eligibility itself, so a handoff has nothing to add.
      'Fix what you find, then report what you fixed.',
      'never merge into `main` yourself',
      'Never remove a worktree, and never offer to.',
    ],
  ],
  [
    // The check is only worth what its SCOPE is worth: a review of the wrong files reports this
    // branch's real diff as clean, and that has now been measured six times across four rows
    // (three wrong worktrees on 2026-08-29, rows Q and P on 2026-09-08, row J on 2026-09-09,
    // the last three all against a local `main` the merge queue no longer moves). The reviewing
    // tool is a built-in nothing here can fix, so the comparison the row runs IS the mechanism -
    // pinned in three parts, the exact command, the verdict, and the word the handoff carries,
    // because a rewrite that keeps two of the three leaves the leg unfalsifiable.
    'check',
    [
      'git diff --name-only $(git merge-base origin/main HEAD)..HEAD',
      'On any mismatch, discard the WHOLE pass',
      'review: discarded+inline',
    ],
  ],
  [
    'cleanup-worktrees',
    [
      'contained in both local `main` and `origin/main`',
      '`git branch -d`, never `-D`',
      'never `git worktree remove --force`',
      '--apply --acknowledge-risks',
      'non-empty unregistered folders are reported',
    ],
  ],
]);
const SKIP_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  '.claude',
  '.agents',
  '.codex',
  'dist',
  'worktrees',
  'coverage',
  'playwright-report',
  'test-results',
  '.vercel',
  'video-bench-out',
  '.next',
  'build',
]);

const failures = [];
for (const name of ['plan-create', 'plan-run']) {
  if (!CODEX_WORKFLOWS.has(name)) failures.push(`CODEX_WORKFLOWS: missing execution mapping for ${name}`);
}

function rel(file) {
  return path.relative(ROOT, file).replace(/\\/g, '/');
}

function absolute(relative) {
  return path.join(ROOT, ...relative.split('/'));
}

function text(file) {
  return readFileSync(file, 'utf8');
}

function lineCount(file) {
  return text(file).split('\n').length;
}

/**
 * What one instruction file COSTS a Codex session, measured LF-normalised.
 *
 * The number that matters is the size of the file as committed, which is what a fresh checkout
 * hands the agent. A Windows working copy checks these out with CRLF (`core.autocrlf`), so
 * measuring the bytes on disk adds one per line - 1,468 of them across the largest chain here.
 * That was enough to report the chain 759 bytes OVER a budget it was actually 709 bytes under,
 * so the check failed on every Windows machine while CI, which checks out LF, stayed green. A
 * gate that says different things on different machines teaches people to ignore it.
 */
function chainBytes(file) {
  return Buffer.byteLength(text(file).replace(/\r\n/g, '\n'), 'utf8');
}

function checkThinWrapper(file, mustContain, label) {
  if (!existsSync(file)) {
    failures.push(`${label}: missing ${rel(file)}`);
    return;
  }
  const content = text(file);
  if (!content.includes(mustContain)) {
    failures.push(`${label}: ${rel(file)} must reference "${mustContain}"`);
  }
  const lines = lineCount(file);
  if (lines > MAX_WRAPPER_LINES) {
    growthNote('workflow file length', `${label}: ${rel(file)} is ${lines} lines, over ${MAX_WRAPPER_LINES}; canonical instructions belong in ${mustContain}`);
  }
}

/** A nested repository's files belong to it, not here, so the walk stops at its root. */
function isNestedRepository(dir) {
  return dir !== ROOT && existsSync(path.join(dir, '.git'));
}

function findFilesNamed(dir, filename, found = []) {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIR_NAMES.has(entry.name)) continue;
      if (isNestedRepository(path.join(dir, entry.name))) continue;
      findFilesNamed(path.join(dir, entry.name), filename, found);
    } else if (entry.name === filename) {
      found.push(path.join(dir, entry.name));
    }
  }
  return found;
}

/** A file's front matter as a flat object, through the repo's one parser (frontmatter.mjs). */
function parseFrontmatter(file) {
  return parseFrontmatterText(text(file))?.data ?? null;
}

function checkSkillMetadata(file, expectedName, label) {
  const metadata = parseFrontmatter(file);
  if (!metadata) {
    failures.push(`${label}: ${rel(file)} has invalid or missing YAML frontmatter`);
    return;
  }
  if (metadata.name !== expectedName) {
    failures.push(
      `${label}: ${rel(file)} name must be "${expectedName}", found "${metadata.name ?? ''}"`,
    );
  }
  if (!metadata.description) {
    failures.push(`${label}: ${rel(file)} needs a non-empty description`);
  }
}

function repoFiles() {
  const result = spawnSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard'],
    { cwd: ROOT, encoding: 'utf8', windowsHide: true },
  );
  if (result.status !== 0) {
    failures.push(`could not enumerate repository files: ${result.stderr.trim()}`);
    return [];
  }
  return result.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((file) => file.replace(/\\/g, '/'))
    .filter((file) => existsSync(absolute(file)));
}

function directChildrenWithFile(dir, filename) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(path.join(dir, entry.name, filename)))
    .map((entry) => entry.name);
}

function configuredInstructionLimit() {
  const config = path.join(ROOT, '.codex', 'config.toml');
  if (!existsSync(config)) return DEFAULT_PROJECT_DOC_MAX_BYTES;
  const match = text(config).match(/^\s*project_doc_max_bytes\s*=\s*(\d+)\s*$/m);
  if (!match) {
    failures.push(
      '.codex/config.toml must declare numeric project_doc_max_bytes for the checked instruction budget',
    );
    return DEFAULT_PROJECT_DOC_MAX_BYTES;
  }
  return Number(match[1]);
}

function isDirectoryAncestor(ancestor, candidate) {
  const relative = path.relative(ancestor, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// Reporting these on a GREEN run is the point: a chain three hundred bytes under the budget is
// indistinguishable from a comfortable one unless the number is printed, and the ratchet in
// .codex/config.toml only ever moves DOWN - so "lower the limit until it fails" is not an
// available way to discover headroom.
const CHAIN_REPORT_COUNT = 3;
const CHAIN_TIGHT_FRACTION = 0.8;

/**
 * The reserve: how much room a chain should keep, in BYTES. Inside it the check reports and the
 * change lands (scripts/growth-note.mjs). Over the limit itself the build fails, because Codex cuts
 * off what is past it.
 *
 * This gate deliberately does NOT fire on a percentage of the limit, because
 * project_doc_max_bytes is a ratchet that only goes down, and a percentage trigger punishes the
 * one move it exists to reward. Measured 2026-09-03, and the two halves are separate: cutting
 * 11,343 bytes out of src/components/wizard's chain took it 99.7% -> 89.5%, and then BANKING
 * 2,000 of those bytes in the ceiling (112,000 -> 110,000) took it back UP to 91.2% with nothing
 * written. That second step is the problem - every ratchet from here makes every chain's
 * percentage worse, so a percentage gate creeps toward the whole repository as contracts get
 * tidier. A reserve in bytes is the same size whatever the ceiling is, and it measures the thing
 * that actually matters: how much a contract can still grow before the next session cannot land
 * its paragraph.
 *
 * 4 KB, because the number is squeezed from both sides. Much below it the gate fires so late that
 * tripping it and breaking the chain are the same event - 99% of 110,000 leaves 1,100 bytes, about
 * four paragraphs, so the author who trips it has no room to work in. Above 9,708 it fires TODAY
 * on src/components/wizard, and well before that it leaves that chain too little to grow into:
 * the 2026-09-03 staleness pass found no lossless cut left in it, so a reserve of 8 KB would hand
 * it 1.7 KB of room and recreate the 365-byte wall the headroom work just removed. 4,096 leaves it
 * 5,612 bytes of honest growth and still refuses a future ratchet that would set the ceiling
 * within 4 KB of a live chain.
 *
 * The 80% report below stays a percentage, and stays advisory. It answers a different question -
 * what share of the budget one area is claiming - and it always fires first, because the reserve
 * sits above the warning line for any limit over 5x the reserve (20,480; the configured limit is
 * 110,000 and the fallback default 32,768).
 */
const CHAIN_MIN_FREE_BYTES = 4096;
// The advice is the same whichever way a chain ran out of room, so it is written once. Both moves
// are RELOCATIONS - the rules keep firing where they are read, which is what makes them free
// (docs/AGENT_WORKFLOWS.md, "Instruction size"). Deleting a live rule is not on the list.
const CHAIN_OVERFLOW_ADVICE =
  'Two ways out: move REFERENCE material - what a session looks up, not what fires while it ' +
  'edits - behind a pointer into docs/, or SPLIT the contract so SIBLING directories stop paying ' +
  "for each other's rules. Raising project_doc_max_bytes is not one of them: it is a ratchet that " +
  'only goes down, and the header in .codex/config.toml says why.';
const chainUsage = [];

function checkInstructionChains(agentsFiles) {
  const limit = configuredInstructionLimit();
  for (const leaf of agentsFiles) {
    const leafDir = path.dirname(leaf);
    const chain = agentsFiles.filter((candidate) =>
      isDirectoryAncestor(path.dirname(candidate), leafDir),
    );
    // Biggest first: a failing chain is fixed where its bytes are, and the author reading the
    // message does not know which of the three files that is.
    const parts = chain
      .map((file) => ({ file: rel(file), bytes: chainBytes(file) }))
      .sort((a, b) => b.bytes - a.bytes);
    const bytes =
      parts.reduce((sum, part) => sum + part.bytes, 0) + Math.max(0, parts.length - 1) * 2;
    const headroom = limit - bytes;
    chainUsage.push({ leaf: rel(leaf), bytes, limit, headroom });
    if (headroom >= CHAIN_MIN_FREE_BYTES) continue;
    const inventory = parts.map((part) => `${part.file} (${part.bytes})`).join(' + ');
    const state =
      headroom < 0
        ? `is ${bytes} bytes, ${-headroom} OVER project_doc_max_bytes=${limit}`
        : `has ${headroom} bytes free of project_doc_max_bytes=${limit}, inside the ` +
          `${CHAIN_MIN_FREE_BYTES}-byte reserve`;
    const message =
      `Codex instruction chain ending at ${rel(leaf)} ${state}. The chain is ${inventory}, so ` +
      `${parts[0].file} is where the bytes are. ${CHAIN_OVERFLOW_ADVICE}`;
    if (headroom < 0) failures.push(message);
    else growthNote('instruction chain room', message);
  }
}

function reportChainHeadroom() {
  if (chainUsage.length === 0) return;
  const ranked = [...chainUsage].sort((a, b) => a.headroom - b.headroom);
  const tight = ranked.filter((chain) => chain.bytes > chain.limit * CHAIN_TIGHT_FRACTION);
  const shown = ranked.slice(0, Math.max(CHAIN_REPORT_COUNT, tight.length));
  console.log(
    `Tightest instruction chain(s) against project_doc_max_bytes=${shown[0].limit}, past which ` +
      `the build FAILS; below ${CHAIN_MIN_FREE_BYTES} bytes free is reported (${chainUsage.length} chain(s) checked):`,
  );
  for (const chain of shown) {
    const percent = ((chain.bytes / chain.limit) * 100).toFixed(1);
    const flag = chain.bytes > chain.limit * CHAIN_TIGHT_FRACTION ? '  <-- near the limit' : '';
    console.log(
      `  - ${chain.leaf}: ${chain.bytes} bytes used, ${chain.headroom} free (${percent}%)${flag}`,
    );
  }
}

// A workflow named here carries a LINE LIMIT, reported when passed (scripts/growth-note.mjs),
// because a budget nothing measures is the failure it exists to fix: the orchestrator contract reached 924 lines under a rule that said every wave
// should improve it (2026-09-01), then 2,036 lines across fourteen modules that every coordinator
// read in full before planning anyway (2026-10-07). It is one file now, so a lesson that needs words
// has to displace words. Raise a limit only with the reason in the commit.
const WORKFLOW_LINE_LIMITS = new Map([['orchestrator', 170], ['plan-run', 90]]);

function checkWorkflowScriptReferences(file) {
  const content = text(file);
  const references = [...content.matchAll(/`(scripts\/[A-Za-z0-9._/-]+)/g)].map((match) => match[1]);
  for (const reference of new Set(references)) {
    if (!existsSync(absolute(reference))) {
      failures.push(`${rel(file)} references missing ${reference}`);
    }
  }
  // An `npm run <script>` a contract names must exist: a stale name is a cached fact that
  // reads as an instruction (an incident entry named the wrong gate for a day, 2026-09-02).
  const scripts = [...content.matchAll(/`npm run ([A-Za-z0-9:_-]+)/g)].map((match) => match[1]);
  for (const script of new Set(scripts)) {
    if (!PACKAGE_SCRIPTS.has(script)) {
      failures.push(`${rel(file)} names \`npm run ${script}\`, which package.json does not define`);
    }
  }
}

const PACKAGE_SCRIPTS = new Set(Object.keys(JSON.parse(text(absolute('package.json'))).scripts ?? {}));

/**
 * An agent a contract names must EXIST, because the fallback is silent.
 *
 * A wave row is launched by naming the agent definition that carries its model AND its reasoning
 * effort; a launch that names a definition Claude Code cannot find falls back to the session's own
 * effort and says nothing, so the row runs at a rung nobody chose and the plan still reads as
 * honoured. Every `` `wave-row…` `` the orchestrator contract mentions is checked against
 * `.claude/agents/`.
 *
 * What is deliberately NOT checked: the VALUES of `model:`, `effort:` and `isolation:`. Those are
 * harness capabilities that change with the installed build, and a gate holding a copy of them
 * would be one more cached fact going stale - the exact defect this file was extended to prevent.
 * Structure is checked; capability is left to the harness that owns it.
 */
function readAgentDefinitions() {
  const dir = absolute('.claude/agents');
  const defined = new Map();
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return defined;
  for (const file of readdirSync(dir).filter((entry) => entry.endsWith('.md'))) {
    const content = text(path.join(dir, file));
    const declared = /^---\r?\n[\s\S]*?^name:\s*(\S+)\s*$/m.exec(content)?.[1];
    const slug = file.slice(0, -'.md'.length);
    if (!declared) {
      failures.push(`.claude/agents/${file} has no \`name:\` in its frontmatter, so nothing can address it`);
      continue;
    }
    // The name is the address and the filename is how a person finds it; when they disagree,
    // one of the two is wrong and only the reader ever notices.
    if (declared !== slug) {
      failures.push(`.claude/agents/${file} declares name "${declared}", which its filename does not match`);
    }
    if (!/^---\r?\n[\s\S]*?^description:\s*\S/m.test(content)) {
      failures.push(`.claude/agents/${file} has no \`description:\`, so nothing can tell when to use it`);
    }
    defined.set(declared, file);
  }
  return defined;
}

// Read ONCE. The reference check below runs per workflow, and a directory scanned per workflow
// would report each malformed definition fifteen times.
const AGENT_DEFINITIONS = readAgentDefinitions();

function checkNamedAgents(file) {
  for (const name of new Set([...text(file).matchAll(/`(wave-row[a-z0-9-]*)`/g)].map((match) => match[1]))) {
    if (!AGENT_DEFINITIONS.has(name)) {
      failures.push(`${rel(file)} names the agent \`${name}\`, which .claude/agents/ does not define`);
    }
  }
}

function checkCriticalWorkflowContract(name, workflowFile) {
  const files = [workflowFile];
  const normalizedContent = text(workflowFile).replace(/\s+/g, ' ');
  const where = rel(workflowFile);
  for (const marker of CRITICAL_WORKFLOW_MARKERS.get(name) ?? []) {
    const normalizedMarker = marker.replace(/\s+/g, ' ');
    if (!normalizedContent.includes(normalizedMarker)) {
      failures.push(`${where} is missing critical contract marker "${normalizedMarker}"`);
    }
  }
  for (const file of files) {
    if (/C:\\Users\\[^\\]+\\\.claude\\/i.test(text(file))) {
      failures.push(
        `${rel(file)} references tool-private memory under a user-specific home directory`,
      );
    }
  }
}

// A workflow is one file. A directory of modules was tried for the orchestrator, and every
// coordinator read all of it before planning, so the split saved nothing and hid the size.
function checkWorkflowShape(name, workflowFile) {
  if (existsSync(absolute(`.agent-workflows/${name}`))) {
    failures.push(`.agent-workflows/${name}/ exists - a workflow is one file; fold the text into ${rel(workflowFile)} or cut it`);
  }
  const limit = WORKFLOW_LINE_LIMITS.get(name);
  if (limit === undefined) return;
  const lines = lineCount(workflowFile);
  if (lines > limit) {
    growthNote('workflow file length', `${rel(workflowFile)} is ${lines} lines, over its limit of ${limit} - replace or cut text rather than add it`);
  } else {
    console.log(`Workflow ${name}: ${lines}/${limit} lines.`);
  }
}

const files = repoFiles();
const fileSet = new Set(files);

function checkRepositoryFile(file, label) {
  const relative = rel(file);
  if (!fileSet.has(relative)) {
    failures.push(`${label}: ${relative} is ignored or absent from the repository file set`);
  }
}

// 1. Every HAND-WRITTEN repository AGENTS.md has a thin sibling CLAUDE.md importing it.
//
// A contract compiled from the rule store (scripts/compile-contracts.mjs) has no sibling and must
// not grow one: Claude Code already loads the same rules from `.claude/rules/` at the moment it
// reads a file they scope to, so a wrapper here would charge every Claude session for them twice.
// That saving is the whole point of migrating an area - the pair rule holds for the prose files
// that have not migrated yet, which is still nearly all of them.
//
// The ROOT is the exception: its `**` rules are written nowhere else, and `.claude/settings.json`
// sets Claude's instructionFiles to claude-md, so the root CLAUDE.md import is Claude's only way to
// them. Measured with scripts/instruction-load-probe.mjs: every instruction file loads once.
const agentsFiles = findFilesNamed(ROOT, 'AGENTS.md').filter(
  (file) => rel(file) === 'AGENTS.md' || !rel(file).startsWith('.'),
);
measured(agentsFiles.length, 'AGENTS.md contracts');
const isGeneratedContract = (file) => existsSync(file) && text(file).includes(GENERATED_MARKER);
for (const agentsFile of agentsFiles) {
  checkRepositoryFile(agentsFile, 'authoritative project instructions');
  const claudeFile = path.join(path.dirname(agentsFile), 'CLAUDE.md');
  if (isGeneratedContract(agentsFile) && rel(agentsFile) !== 'AGENTS.md') {
    if (existsSync(claudeFile)) {
      failures.push(
        `${rel(claudeFile)} sits beside a GENERATED contract. Claude Code loads those rules from ` +
          '.claude/rules/ already, so this wrapper makes every Claude session pay for them twice - ' +
          'delete it.',
      );
    }
    continue;
  }
  checkRepositoryFile(claudeFile, 'Claude import');
  checkThinWrapper(claudeFile, '@AGENTS.md', 'AGENTS.md/CLAUDE.md pair');
}
checkInstructionChains(agentsFiles);
checkRepositoryFile(absolute('.codex/config.toml'), 'Codex project configuration');

// 1b. Every template category carries its own contract.
//
// `src/templates/AGENTS.md` is read in full by every session touching any template, so a
// category's rules belong beside its code. That was prose with nothing behind it until
// 2026-09-02, and it was already false: `streamNotifications/` had been a registered category
// for months with no contract and no row in the parent's index, so the rule read as satisfied
// while the one category it had never described went on collecting its lessons nowhere. A rule
// this file states about itself is worth a gate; `shared/` is the deliberate exception, holding
// assembler pieces whose rules bind in the CATEGORIES that call them rather than where they live.
const TEMPLATE_DIRS_WITHOUT_CONTRACT = new Set(['shared']);
const templatesRoot = path.join(ROOT, 'src', 'templates');
if (existsSync(templatesRoot)) {
  for (const entry of readdirSync(templatesRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (TEMPLATE_DIRS_WITHOUT_CONTRACT.has(entry.name)) continue;
    if (existsSync(path.join(templatesRoot, entry.name, 'AGENTS.md'))) continue;
    failures.push(
      `template category src/templates/${entry.name}/ has no AGENTS.md. ` +
        rules.text('templates/give-every-new-category-own-thin'),
    );
  }
}

// 2. Every canonical workflow has one thin Claude adapter and one valid Codex skill.
const workflowsDir = path.join(ROOT, '.agent-workflows');
const workflowNames = existsSync(workflowsDir)
  ? readdirSync(workflowsDir)
      .filter((file) => file.endsWith('.md'))
      .map((file) => file.slice(0, -3))
      .sort()
  : [];
measured(workflowNames.length, 'workflow definitions');

// A TABLE KEYED BY NAME IS A GATE THAT STOPS FIRING WHEN THE NAME MOVES. Each of these four is
// consulted as `TABLE.get(name)` while walking the workflows below, and a miss is a `?? []` or an
// early `return` - so renaming `orchestrator.md` would drop its critical markers and its line
// limit in one edit, and this check would print OK.
// Counting the workflows does not catch that: the population is intact, it is the lookup that
// stopped resolving. A key naming no workflow is a stale declaration, exactly like a `guards:`
// glob that matches no file.
const declaredWorkflows = new Set(workflowNames);
for (const [table, keys] of [
  ['CODEX_WORKFLOWS', CODEX_WORKFLOWS.keys()],
  ['CRITICAL_WORKFLOW_MARKERS', CRITICAL_WORKFLOW_MARKERS.keys()],
  ['WORKFLOW_LINE_LIMITS', WORKFLOW_LINE_LIMITS.keys()],
  ['EXPLICIT_ONLY_WORKFLOWS', EXPLICIT_ONLY_WORKFLOWS.values()],
]) {
  for (const key of keys) {
    if (declaredWorkflows.has(key)) continue;
    failures.push(
      `${table} has a row for "${key}", and .agent-workflows/${key}.md does not exist - `
      + 'the workflow was renamed or removed, and everything that row enforces stopped applying silently',
    );
  }
}

for (const name of workflowNames) {
  const canonical = `.agent-workflows/${name}.md`;
  const canonicalFile = absolute(canonical);
  const claudeCommand = absolute(`.claude/commands/${name}.md`);
  const claudeSkill = absolute(`.claude/skills/${name}/SKILL.md`);
  const codexSkill = absolute(`.agents/skills/${name}/SKILL.md`);
  const hasClaudeCommand = existsSync(claudeCommand);
  const hasClaudeSkill = existsSync(claudeSkill);

  checkRepositoryFile(canonicalFile, 'canonical workflow');
  if (!hasClaudeCommand && !hasClaudeSkill) {
    failures.push(`${canonical}: missing Claude command or skill adapter`);
  }
  if (hasClaudeCommand) {
    checkRepositoryFile(claudeCommand, 'Claude command adapter');
    checkThinWrapper(claudeCommand, canonical, 'Claude command adapter');
    const metadata = parseFrontmatter(claudeCommand);
    if (!metadata?.description) {
      failures.push(`Claude command adapter: ${rel(claudeCommand)} needs a description`);
    }
  }
  if (hasClaudeSkill) {
    checkRepositoryFile(claudeSkill, 'Claude skill adapter');
    checkThinWrapper(claudeSkill, canonical, 'Claude skill adapter');
    checkSkillMetadata(claudeSkill, name, 'Claude skill adapter');
  }

  checkRepositoryFile(codexSkill, 'Codex skill adapter');
  const codexWorkflow = CODEX_WORKFLOWS.get(name) ?? canonical;
  checkThinWrapper(codexSkill, codexWorkflow, 'Codex skill adapter');
  if (CODEX_WORKFLOWS.has(name)) {
    if (!['plan-create', 'plan-run'].includes(name)
        || codexWorkflow !== `.agents/skills/${name}/references/codex.md`) {
      failures.push(`CODEX_WORKFLOWS: unsupported execution mapping for ${name}`);
    }
    const file = absolute(codexWorkflow);
    checkRepositoryFile(file, 'Codex execution procedure');
    if (existsSync(file)) {
      checkWorkflowScriptReferences(file);
      checkCriticalWorkflowContract(name, file);
      checkWorkflowShape(name, file);
    }
  }
  if (existsSync(codexSkill)) checkSkillMetadata(codexSkill, name, 'Codex skill adapter');
  checkWorkflowScriptReferences(canonicalFile);
  checkNamedAgents(canonicalFile);
  checkCriticalWorkflowContract(name, canonicalFile);
  checkWorkflowShape(name, canonicalFile);

  if (EXPLICIT_ONLY_WORKFLOWS.has(name)) {
    const claudeAdapter = hasClaudeCommand ? claudeCommand : claudeSkill;
    const claudeMetadata = parseFrontmatter(claudeAdapter);
    if (claudeMetadata?.['disable-model-invocation'] !== 'true') {
      failures.push(
        `${rel(claudeAdapter)} must set disable-model-invocation: true for destructive workflow ${name}`,
      );
    }
    const openAiMetadata = absolute(`.agents/skills/${name}/agents/openai.yaml`);
    checkRepositoryFile(openAiMetadata, 'Codex explicit-invocation metadata');
    if (
      !existsSync(openAiMetadata) ||
      !/^\s*allow_implicit_invocation:\s*false\s*$/m.test(text(openAiMetadata))
    ) {
      failures.push(
        `${rel(openAiMetadata)} must set policy.allow_implicit_invocation to false`,
      );
    }
  }
}

// 2b. Every alias resolves to a real workflow and has one thin adapter per tool.
for (const [alias, target] of WORKFLOW_ALIASES) {
  const canonical = `.agent-workflows/${target}.md`;
  if (!workflowNames.includes(target)) {
    failures.push(`alias ${alias}: no canonical workflow ${canonical} to alias`);
    continue;
  }
  if (workflowNames.includes(alias)) {
    failures.push(`alias ${alias}: shadows the canonical workflow .agent-workflows/${alias}.md`);
  }
  if (EXPLICIT_ONLY_WORKFLOWS.has(target)) {
    failures.push(`alias ${alias}: ${target} is destructive and must stay explicit-only, not aliased`);
  }

  const claudeCommand = absolute(`.claude/commands/${alias}.md`);
  checkRepositoryFile(claudeCommand, `alias ${alias}: Claude command adapter`);
  checkThinWrapper(claudeCommand, canonical, `alias ${alias}: Claude command adapter`);
  if (existsSync(claudeCommand) && !parseFrontmatter(claudeCommand)?.description) {
    failures.push(`alias ${alias}: ${rel(claudeCommand)} needs a description`);
  }

  const codexSkill = absolute(`.agents/skills/${alias}/SKILL.md`);
  checkRepositoryFile(codexSkill, `alias ${alias}: Codex skill adapter`);
  checkThinWrapper(codexSkill, canonical, `alias ${alias}: Codex skill adapter`);
  if (existsSync(codexSkill)) checkSkillMetadata(codexSkill, alias, `alias ${alias}: Codex skill adapter`);
}

// 3. Reverse mapping: no repository-owned adapter silently escapes the canonical workflow.
const claudeCommands = files
  .filter((file) => /^\.claude\/commands\/[^/]+\.md$/.test(file))
  .map((file) => path.basename(file, '.md'));
const claudeSkills = files
  .filter((file) => /^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(file))
  .map((file) => file.split('/')[2]);
const codexSkills = directChildrenWithFile(path.join(ROOT, '.agents', 'skills'), 'SKILL.md');

for (const name of new Set([...claudeCommands, ...claudeSkills])) {
  if (workflowNames.includes(name)) continue;
  if (WORKFLOW_ALIASES.has(name)) continue;
  if (CLAUDE_ONLY_EXCEPTIONS.has(name)) continue;
  failures.push(
    `Claude adapter ${name} has no .agent-workflows/${name}.md and is not an explicit exception`,
  );
}
for (const [name, reason] of CLAUDE_ONLY_EXCEPTIONS) {
  if (![...claudeCommands, ...claudeSkills].includes(name)) {
    failures.push(`documented Claude-only exception ${name} is missing (${reason})`);
  }
}
for (const name of codexSkills) {
  if (WORKFLOW_ALIASES.has(name)) continue;
  if (!workflowNames.includes(name)) {
    failures.push(
      `.agents/skills/${name}/SKILL.md has no matching .agent-workflows/${name}.md`,
    );
  }
}

// 4. Legacy repository Codex skills must not return and create duplicate registrations.
if (files.some((file) => file.startsWith('.codex/skills/'))) {
  failures.push('legacy .codex/skills files found; repository skills belong in .agents/skills');
}

// Ensure the architecture document itself remains committed/discoverable.
if (!fileSet.has('docs/AGENT_WORKFLOWS.md')) {
  failures.push('missing docs/AGENT_WORKFLOWS.md');
}

if (failures.length > 0) {
  // The ranked table BEFORE the failures, and on the failing path too. Running out of room is now
  // the designed failure, and the one thing the author needs and the message cannot carry is where
  // the other 51 chains sit - trimming the root file to clear one chain moves all of them.
  reportChainHeadroom();
  console.error(`\nShared-instructions check failed (${failures.length}):\n`);
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error('\nSee docs/AGENT_WORKFLOWS.md for the shared-instruction contract.\n');
  process.exit(1);
}

console.log(
  `Shared instructions OK: ${agentsFiles.length} AGENTS.md/CLAUDE.md pair(s), ` +
    `${workflowNames.length} Claude/Codex workflow pair(s), ${WORKFLOW_ALIASES.size} alias(es), ` +
    `${CLAUDE_ONLY_EXCEPTIONS.size} documented tool-specific exception(s).`,
);
reportChainHeadroom();
