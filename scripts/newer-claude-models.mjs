// The weekly look for a newer Claude model than the ones src/ai/settings.ts suggests to people who
// use their own Anthropic key. Run by .github/workflows/newer-claude-models.yml.
//
//   node scripts/newer-claude-models.mjs check --out <file>     # find, and try what it found
//   node scripts/newer-claude-models.mjs publish --in <file>    # open the pull requests or the issue
//
// `check` compares each suggested Claude with Vercel's public model list, which needs no key and
// costs nothing. For a newer model it sends two real requests through the product's own gateway,
// one with a small schema and one with the design schema, on ANTHROPIC_API_KEY. An entry has to
// come from successful real calls, because a listing also names models that refuse our requests.
// `publish` opens one pull request per model that passed, and keeps one issue for the rest: no
// key, a failed request, an unreadable list. It never merges. A model somebody picked stays theirs;
// the `default` entry is what a person who picked none gets, and the `fast` entry runs the short
// planning steps for everyone on an Anthropic key, so the pull request says which one it changes.
//
// COST. No newer model, nothing sent. Otherwise at most two requests per model and run, never
// repeated within a run, each capped by its token limit: about $1.15 at Opus 5.6 prices if both
// ran to the limit, and a few cents as a rule. A model that already has a pull request, open or
// closed, is not tried again.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SETTINGS = 'src/ai/settings.ts';
const LISTING_URL = 'https://ai-gateway.vercel.sh/v1/models';
export const ISSUE_TITLE = 'A newer Claude model needs a look';

const FAMILIES = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' };
const compare = (a, b) => a.major - b.major || a.minor - b.minor;

/** `claude-opus-5-6`, `claude-haiku-4-5-20251001` or the list's `anthropic/claude-opus-5.6`; null
 *  for every other shape, so a preview or a speed variant is never taken for a new model. */
export function parseClaude(id) {
  const m = /^(?:anthropic\/)?claude-(opus|sonnet|haiku)-(\d{1,2})(?:[.-](\d{1,2}))?(?:-\d{8})?$/.exec(id);
  return m ? { family: m[1], major: Number(m[2]), minor: Number(m[3] ?? 0) } : null;
}

const directId = ({ family, major, minor }) => `claude-${family}-${major}${minor ? `-${minor}` : ''}`;
const labelOf = ({ family, major, minor }) => `Claude ${FAMILIES[family]} ${major}${minor ? `.${minor}` : ''}`;

/** The Claude entries of the suggestion list, read from its source text. */
export function suggestedClaudes(source) {
  const entries = [...source.matchAll(/provider: 'anthropic',\s+id: '([^']+)',\s+label: '([^']+)'[^}]*/g)]
    .map(([text, id, label]) => ({ text, id, label, role: /\brole: '(\w+)'/.exec(text)?.[1] ?? null, ...parseClaude(id) }));
  if (!entries.length || entries.some((entry) => !entry.family)) {
    throw new Error(`Could not read the Claude suggestions in ${SETTINGS}.`);
  }
  return entries;
}

/** One candidate per suggested model that the list has a newer version of. */
export function newerClaudes(source, listing) {
  const listed = listing
    .map((model) => ({ ...parseClaude(String(model.id)), pricing: model.pricing }))
    .filter((model) => model.family);
  return suggestedClaudes(source).flatMap((entry) => {
    const newest = listed.filter((model) => model.family === entry.family).sort(compare).at(-1);
    if (!newest) throw new Error(`The model list names no Claude ${FAMILIES[entry.family]}, so it was not understood.`);
    if (compare(newest, entry) <= 0) return [];
    return [{
      from: { id: entry.id, label: entry.label },
      role: entry.role,
      to: { id: directId(newest), label: labelOf(newest) },
      // Dollars per token, as the list gives them.
      price: { input: Number(newest.pricing?.input) || null, output: Number(newest.pricing?.output) || null },
    }];
  });
}

/** The source with one suggestion moved to the newer model. */
export function withSuggestion(source, { from, to }) {
  const entry = suggestedClaudes(source).find((candidate) => candidate.id === from.id);
  if (!entry) throw new Error(`${SETTINGS} no longer suggests ${from.id}.`);
  return source.replace(entry.text, () => entry.text
    .replace(`id: '${from.id}'`, `id: '${to.id}'`)
    .replace(`label: '${from.label}'`, `label: '${to.label}'`));
}

export const branchFor = (candidate) => `bot/${candidate.to.id}`;

/** The two requests a new model has to answer. */
export function testRequests({ outputBudget, DESIGN_SPEC_TOOL }) {
  return [
    {
      name: 'Small structured answer',
      request: {
        system: 'You write short text for television graphics.',
        messages: [{ role: 'user', content: 'Write a headline and a subline for an evening news programme.' }],
        maxTokens: outputBudget(500),
        structuredOutput: {
          name: 'emit_text',
          description: 'Return the headline and the subline.',
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['headline', 'subline'],
            properties: { headline: { type: 'string' }, subline: { type: 'string' } },
          },
        },
      },
    },
    {
      name: 'Full design answer',
      request: {
        system: 'You are a broadcast graphics designer. Decide the design for the brief.',
        messages: [{ role: 'user', content: 'A clean lower third for an evening news programme: name and title, dark blue, calm motion.' }],
        maxTokens: outputBudget(8000),
        structuredOutput: {
          name: DESIGN_SPEC_TOOL.name,
          description: DESIGN_SPEC_TOOL.description,
          schema: DESIGN_SPEC_TOOL.input_schema,
        },
      },
    },
  ];
}

/** Send each request once and stop at the first that fails. Never throws for a refusal. */
export async function tryModel(candidate, requests, execute, now = Date.now) {
  const results = [];
  for (const { name, request } of requests) {
    const started = now();
    try {
      const { usage } = await execute({ route: { provider: 'anthropic', model: candidate.to.id }, request });
      const { input, output } = candidate.price;
      results.push({
        name,
        ok: true,
        seconds: Math.round((now() - started) / 1000),
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        usd: input && output ? usage.inputTokens * input + usage.outputTokens * output : null,
      });
    } catch (error) {
      // The gateway's errors are written for a person and carry no key.
      results.push({ name, ok: false, seconds: Math.round((now() - started) / 1000), error: String(error?.message ?? error).slice(0, 300) });
      break;
    }
  }
  return results;
}

/** Who a changed entry reaches (`defaultModelForProvider` and `callModelDetailed` in src/ai). */
const REACH = {
  default: 'It becomes the model for anyone who has not picked one. A model somebody picked does not change.',
  fast: 'It takes over the short planning steps for everyone on an Anthropic key, whichever model they picked.',
};

/**
 * Find and try. Every way this cannot answer comes back in the result, so `publish` can say it.
 * @param deps { source, list(), proposed(branch), hasKey, load(fn) } - load hands `fn` the
 *   product's modules: { execute, outputBudget, DESIGN_SPEC_TOOL }.
 */
export async function check(deps) {
  const candidates = [];
  try {
    for (const candidate of newerClaudes(deps.source, await deps.list())) {
      const proposal = deps.proposed(branchFor(candidate));
      candidates.push(proposal ? { ...candidate, state: 'proposed', proposal } : { ...candidate, state: 'untested' });
    }
    const untested = candidates.filter((candidate) => candidate.state === 'untested');
    if (untested.length && deps.hasKey) {
      await deps.load(async (modules) => {
        const requests = testRequests(modules);
        for (const candidate of untested) {
          candidate.tests = await tryModel(candidate, requests, modules.execute);
          candidate.state = candidate.tests.every((result) => result.ok) ? 'passed' : 'failed';
        }
      });
    }
    return { problem: null, candidates, hasKey: deps.hasKey };
  } catch (error) {
    return { problem: String(error?.message ?? error).slice(0, 500), candidates, hasKey: deps.hasKey };
  }
}

const testLine = (result) => result.ok
  ? `- ${result.name}: passed in ${result.seconds} s, ${result.inputTokens} tokens in, ${result.outputTokens} out${result.usd === null ? '' : `, about $${result.usd.toFixed(3)}`}.`
  : `- ${result.name}: failed after ${result.seconds} s. ${result.error}`;

export function pullRequestBody(candidate) {
  return [
    `${candidate.to.label} is out, so this suggests it in place of ${candidate.from.label} to people who use their own Anthropic key.`,
    '',
    'Risk: the new model answers differently or costs more than the one before it. ' + (REACH[candidate.role] ?? 'Only the list to pick from changes; a model somebody picked does not.'),
    '',
    'Real requests sent through the gateway:',
    ...candidate.tests.map(testLine),
    '',
    'Check the one-line description of the entry still fits before merging. Closing this pull request declines the model: it is not suggested again.',
    '',
    'Opened by .github/workflows/newer-claude-models.yml.',
  ].join('\n');
}

/** What the issue says, or null when nothing needs a person. */
export function issueBody({ problem, candidates, hasKey = false }) {
  const blocks = [];
  if (problem) blocks.push(`The weekly look for newer Claude models could not run: ${problem}`);
  const untested = candidates.filter((candidate) => candidate.state === 'untested');
  if (untested.length && !hasKey) {
    blocks.push([
      'Newer Claude models are out, but they were not tried because the repository secret `ANTHROPIC_API_KEY` is not set:',
      ...untested.map((candidate) => `- ${candidate.to.label} (we suggest ${candidate.from.label})`),
      '',
      'Add the secret, then run the "newer-claude-models" workflow or wait for Monday.',
    ].join('\n'));
  }
  for (const candidate of candidates.filter((entry) => entry.state === 'failed')) {
    blocks.push([
      `${candidate.to.label} is out, but a test request failed, so we still suggest ${candidate.from.label}. It is tried again next Monday.`,
      ...candidate.tests.map(testLine),
    ].join('\n'));
  }
  for (const candidate of candidates.filter((entry) => entry.unopened)) {
    blocks.push(`${candidate.to.label} passed its test requests, but its pull request could not be opened: ${candidate.unopened}`);
  }
  if (!blocks.length) return null;
  return [...blocks, 'This issue is updated every Monday and closes itself when nothing is waiting.'].join('\n\n');
}

export function summary({ problem, candidates, hasKey = false }) {
  if (!problem && !candidates.length) return 'Every suggested Claude model is the newest of its family.';
  const said = {
    proposed: (candidate) => `already has a pull request: ${candidate.proposal}`,
    untested: () => (hasKey ? 'not tried' : 'not tried, ANTHROPIC_API_KEY is not set'),
    passed: () => 'passed both test requests',
    failed: () => 'failed a test request',
  };
  return [
    ...(problem ? [`Could not check: ${problem}`] : []),
    ...candidates.map((candidate) => `- ${candidate.from.label} to ${candidate.to.label}: ${said[candidate.state](candidate)}`),
  ].join('\n');
}

// ---- The command ----

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', ...options });
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 3).join(' ')} failed: ${(result.stderr || result.error?.message || '').trim()}`);
  return result.stdout.trim();
}
const gh = (...args) => run('gh', args);
const git = (...args) => run('git', args);

async function listModels() {
  const response = await fetch(LISTING_URL);
  if (!response.ok) throw new Error(`Vercel's model list answered ${response.status}.`);
  return (await response.json()).data;
}

async function loadModules(fn) {
  const { withSsrServer } = await import('./catalogIndexPlugin.mjs');
  await withSsrServer(async (server) => {
    const [gateway, types, spec] = await Promise.all(
      ['/api/_lib/aiGateway.ts', '/src/ai/modelTypes.ts', '/src/ai/designSpec.ts'].map((file) => server.ssrLoadModule(file)),
    );
    await fn({
      outputBudget: types.outputBudget,
      DESIGN_SPEC_TOOL: spec.DESIGN_SPEC_TOOL,
      execute: (body) => gateway.executeGatewayRequest(body, { keyFor: async () => process.env.ANTHROPIC_API_KEY }, { retryLimit: 0 }),
    });
  });
}

function openPullRequest(candidate) {
  const branch = branchFor(candidate);
  const title = `Suggest ${candidate.to.label} instead of ${candidate.from.label}`;
  git('fetch', '--no-tags', 'origin', 'main');
  git('checkout', '--force', '-B', branch, 'FETCH_HEAD');
  const base = git('rev-parse', 'HEAD');
  const file = path.join(ROOT, SETTINGS);
  writeFileSync(file, withSuggestion(readFileSync(file, 'utf8'), candidate));
  git('add', SETTINGS);
  git('commit', '-m', title, '-m', 'Both test requests through the gateway passed; the pull request has the numbers.');
  // The branch belongs to this job alone, and a run that died before its pull request leaves one behind.
  git('push', '--force', 'origin', `HEAD:refs/heads/${branch}`);
  // A branch pushed with the workflow's own token starts no CI (e2e-durations-refresh.yml). Before
  // the pull request, because once that exists no later run comes back to repair this.
  if (process.env.BOT_APP !== 'true') gh('workflow', 'run', 'ci.yml', '--ref', branch, '-f', `diff_base=${base}`);
  return gh('pr', 'create', '--base', 'main', '--head', branch, '--title', title, '--body', pullRequestBody(candidate));
}

function syncIssue(body) {
  const open = JSON.parse(gh('issue', 'list', '--state', 'open', '--search', `"${ISSUE_TITLE}" in:title`, '--json', 'number,title'))
    .find((issue) => issue.title === ISSUE_TITLE);
  if (body && open) gh('issue', 'edit', String(open.number), '--body', body);
  else if (body) gh('issue', 'create', '--title', ISSUE_TITLE, '--body', body);
  else if (open) gh('issue', 'close', String(open.number), '--comment', 'Nothing is waiting any more.');
}

async function main([mode, flag, file]) {
  if (mode === 'check' && flag === '--out' && file) {
    const result = await check({
      source: readFileSync(path.join(ROOT, SETTINGS), 'utf8'),
      list: listModels,
      // `--head` matches the name alone, so a fork's branch of the same name must not count.
      proposed: (branch) => JSON.parse(gh('pr', 'list', '--head', branch, '--state', 'all', '--json', 'url,isCrossRepository'))
        .find((pull) => !pull.isCrossRepository)?.url ?? null,
      hasKey: Boolean(process.env.ANTHROPIC_API_KEY),
      load: loadModules,
    });
    writeFileSync(file, JSON.stringify(result, null, 2));
    console.log(summary(result));
    if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary(result)}\n`, { flag: 'a' });
  } else if (mode === 'publish' && flag === '--in' && file) {
    const result = JSON.parse(readFileSync(file, 'utf8'));
    for (const candidate of result.candidates.filter((entry) => entry.state === 'passed')) {
      try {
        console.log(openPullRequest(candidate));
      } catch (error) {
        candidate.unopened = String(error?.message ?? error).slice(0, 300);
        console.error(candidate.unopened);
        process.exitCode = 1;
      }
    }
    withIssueToken(() => syncIssue(issueBody(result)));
  } else {
    throw new Error('Usage: newer-claude-models.mjs check --out <file> | publish --in <file>');
  }
}

/** The bot's token may write pull requests but not issues, so the issue uses the workflow's own. */
function withIssueToken(fn) {
  const token = process.env.GH_TOKEN;
  if (process.env.ISSUE_TOKEN) process.env.GH_TOKEN = process.env.ISSUE_TOKEN;
  try { fn(); } finally { if (token !== undefined) process.env.GH_TOKEN = token; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
