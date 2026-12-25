// GROWTH CONTROLS FOR THE WHOLE DELIVERY PROCESS - the pure half of D7
// (docs/work-specs/cicd-improvement/spec.md, D7 and AC-9; ceilings frozen in
// docs/work-specs/cicd-improvement/evidence/phase-ci01.md section 4, held in growth-ceilings.json).
//
// No I/O here but its own job-to-tier map (job-tiers.json), read once. Two callers use it:
//   - scripts/e2e-capacity.mjs, the existing capacity line every pull request and merge group
//     already passes. It prices what this change ADDS to each tier and refuses additive growth
//     tier by tier. There is no aggregate per-PR gate: the sum of the tiers is a weekly report
//     line and an envelope check only.
//   - scripts/growth-report.mjs, the weekly report (weekly-audit.yml). It measures each tier's
//     runner-minutes, attributes indirect slowdowns to a landing range, reads the open items'
//     ages, and carries each breach through one bounded correction to a growth stop.
//
// THE RULES, in the order a reader needs them:
//   1. Four tiers, each judged alone against its own frozen ceiling: offline, backend (selected
//      and full), graphics (affected, broad, scheduled) and fixed overhead. Runner-minutes per
//      landing for what a landing causes, per day for scheduled work. No tier's headroom offsets
//      another's, and more shards only spend more runner-minutes against the same ceiling.
//   2. 85% warns; at 95% a change that ADDS cost is refused. A change that adds nothing is never
//      refused, so cost-reducing maintenance always passes, also over a ceiling.
//   3. Evidence: complete, partial, stale (older than the freshness bound) or missing. Missing
//      is never zero: additive growth into a tier with no measurement is refused. Partial or
//      stale evidence cannot establish the last 10 points of headroom, so additive growth is
//      refused from the 85% line instead of the 95% line. That is the weekly report's own
//      judgement. At the capacity line on a pull request weaker evidence never makes the gate
//      stricter (owner, 2026-11-12, land-2 rules B1-B5): every line is 95%, missing or unreadable
//      evidence warns, and only a stop confirmed by a complete, in-bound report refuses.
//   4. A new case is priced conservatively (growth-ceilings.json `estimates`), including the
//      setup it brings (a stack per ten configured test-minutes, a runner per new job).
//   5. Exceptions: separately reviewed, owned, at most 30 days. An expired or invalid exception
//      covers nothing, so its cost counts again. An exception's scope is its tier: the first one
//      ever recorded in a tier needs no receipt, every later one in that tier needs a measured
//      repayment receipt, and at most one is active per tier. The ledger is append-only.
//   6. Ceilings move only with a new version carrying a reviewed rationale and the owner's
//      authority; never automatically.
//   7. A single run never refuses its own change for unchanged tests: indirect slowdowns are
//      found in complete post-landing evidence, attributed to a landing range, and only then
//      raise the tier's estimate that later additive growth is judged against.
//   8. Clocks start at an observable event and never reset. Any one unfinished item past its
//      age ceiling gets an owned, dated action at once; pooled weekly reporting needs 12
//      samples across categories and keeps the categories in the report.
//   9. A breach gets one bounded correction; still breached at its due date, growth in the
//      affected tiers stops until it is measured back in bounds.

import { readFileSync } from 'node:fs';

import { parseWorkflow } from './workflow-yaml.mjs';

export const TIERS = ['offline', 'backend', 'graphics', 'overhead'];
const DAY = 86_400_000;

const isoDay = (d) => new Date(d).toISOString().slice(0, 10);
const dayMs = (s) => Date.parse(`${String(s).slice(0, 10)}T00:00:00Z`);
const addDays = (s, n) => isoDay(dayMs(s) + n * DAY);
const round1 = (x) => Math.round(x * 10) / 10;

// ---------------------------------------------------------------------------------------------
// Tiers of jobs (ci01 section 4.2): each job counts once, in one tier, by workflow and job name.

export const JOB_TIERS_FILE = 'scripts/job-tiers.json';
const JOB_TIERS = JSON.parse(readFileSync(new URL('./job-tiers.json', import.meta.url), 'utf8')).rules;

/** The tier a workflow job's runner-minutes belong to. `workflow` is the file name (ci.yml). */
export function tierOfJob(workflow, jobName, rules = JOB_TIERS) {
  const wf = String(workflow).split('/').pop();
  // A workflow's own name for a job may hold `${{ }}` expressions that become numbers at run time
  // (`E2E ${{ matrix.shardIndex }}/...` runs as `E2E 1/6 (full)`): the same job is one tier at
  // PR time and in the weekly report.
  const name = String(jobName).replace(/\$\{\{[^}]*\}\}/g, '1');
  return rules.find((r) => r.workflow === wf && (!r.job || new RegExp(r.job).test(name)))?.tier ?? 'overhead';
}

/**
 * Existing jobs a change of the map itself gives another tier (Rule X11): those that keep their
 * file and name. A renamed job or file is priced where it lands, by both maps (Rule X10), and
 * a deleted one costs nothing; an edited map alone would move the cost with no price at all.
 * `base` and `head` are the two maps' rules, `workflows` and `kept` map a file name to its text at
 * the base and at the head.
 */
export function tierMapMoves({ base, head, workflows = {}, kept = workflows }) {
  if (!base || !head) return [];
  const out = [];
  for (const [wf, text] of Object.entries(workflows)) {
    if (kept[wf] === undefined) continue;
    const shape = workflowShape(text);
    const still = new Set(Object.values(workflowShape(kept[wf]).runNames).flat());
    const moved = shape.jobs.filter((j) => shape.runNames[j].some((name) => still.has(name) && tierOfJob(wf, name, base) !== tierOfJob(wf, name, head)));
    for (const j of moved) out.push(`${JOB_TIERS_FILE} moves the job ${shape.names[j] ?? j} of ${wf} to another tier without a reviewed revision (rationale, authority)`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Pricing what a change adds.

/** The most matrix combinations GitHub runs for one job. */
const MATRIX_MAX = 256;
const asList = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const isExpression = (x) => typeof x === 'string' && x.includes('${{');

/**
 * A job's matrix as the list of combinations it runs, each `{ axis: value }`, or null when it is
 * built at run time (`${{ fromJSON(...) }}`): that cannot be counted here and is measured weekly.
 * Combinations of the axes, plus each `include` entry counted as its own run, so an include that
 * only extends an existing combination is overcounted, never undercounted; `exclude` only removes,
 * so it is ignored, which can only overcount too.
 */
function matrixRuns(matrix) {
  if (matrix == null) return [{}];
  if (typeof matrix !== 'object' || Array.isArray(matrix)) return null;
  const { include, ...axes } = matrix;
  delete axes.exclude;
  if (isExpression(include) || Object.values(axes).some((v) => isExpression(v) || asList(v).some(isExpression))) return null;
  let runs = Object.keys(axes).length ? [{}] : [];
  for (const [axis, values] of Object.entries(axes)) runs = runs.flatMap((r) => (asList(values).length ? asList(values) : [null]).map((v) => ({ ...r, [axis]: v }))).slice(0, MATRIX_MAX);
  return [...runs, ...asList(include)].slice(0, MATRIX_MAX);
}

/** A job's name as one matrix combination runs it: `${{ matrix.x }}` becomes its value. */
const nameIn = (name, combo) => name.replace(/\$\{\{\s*matrix\.([\w.-]+)\s*\}\}/g, (whole, key) => {
  const v = key.split('.').reduce((o, k) => o?.[k], combo);
  return v == null || typeof v === 'object' ? whole : String(v);
});

/**
 * Jobs a workflow file declares, how wide each runs and under which names, and what starts them.
 * A file this cannot read is one job of the widest matrix on an unknown trigger: unreadable is
 * never free.
 */
export function workflowShape(text) {
  const shape = { jobs: [], names: {}, crons: [], triggers: new Set(), filters: {}, width: {}, dynamic: {}, runNames: {}, conditions: {}, calls: {}, bodies: {} };
  let doc;
  try { doc = parseWorkflow(text); if (typeof doc !== 'object' || Array.isArray(doc)) throw new Error('not a map'); } catch {
    return { ...shape, jobs: ['unreadable'], names: { unreadable: 'a workflow file that cannot be read' }, triggers: new Set(['unreadable']), width: { unreadable: 1 }, dynamic: { unreadable: true }, runNames: { unreadable: ['unreadable'] }, unreadable: true };
  }
  const on = doc.on;
  if (on !== null && typeof on === 'object' && !Array.isArray(on)) {
    for (const [t, filter] of Object.entries(on)) {
      shape.triggers.add(t);
      if (t === 'schedule') shape.crons = asList(filter).map((x) => x?.cron).filter(Boolean);
      else if (filter && typeof filter === 'object') shape.filters[t] = filter;
    }
  } else for (const t of asList(on)) shape.triggers.add(t);
  for (const [job, body] of Object.entries(doc.jobs ?? {})) {
    const { name, strategy, uses } = body ?? {};
    shape.jobs.push(job);
    if (typeof name === 'string') shape.names[job] = name;
    if (body?.if != null) shape.conditions[job] = String(body.if);
    if (typeof uses === 'string') shape.calls[job] = uses;
    // With what it inherits from the workflow, and without its condition, which `widened` judges.
    shape.bodies[job] = JSON.stringify([{ ...body, if: undefined }, doc.env ?? null, doc.defaults ?? null]);
    const runs = isExpression(strategy) ? null : matrixRuns(strategy?.matrix);
    if (runs === null) shape.dynamic[job] = true;
    shape.width[job] = runs?.length ?? 1;
    shape.runNames[job] = (runs ?? [{}]).map((combo) => nameIn(shape.names[job] ?? job, combo));
  }
  return shape;
}

/** Runs per day of a five-field cron line (minute, hour, day-of-month, month, day-of-week). */
export function cronRunsPerDay(cron) {
  const [min, hour, dom, , dow] = String(cron).trim().split(/\s+/);
  const count = (field, size) => {
    if (field === undefined || field === '*') return size;
    return field.split(',').reduce((n, part) => {
      const step = /^(\*|\d+-\d+)\/(\d+)$/.exec(part);
      if (step) {
        const [lo, hi] = step[1] === '*' ? [0, size - 1] : step[1].split('-').map(Number);
        return n + Math.floor((hi - lo) / Number(step[2])) + 1;
      }
      const range = /^(\d+)-(\d+)$/.exec(part);
      return n + (range ? Number(range[2]) - Number(range[1]) + 1 : 1);
    }, 0);
  };
  let perDay = count(min, 60) * count(hour, 24);
  if (dow !== undefined && dow !== '*') perDay *= count(dow, 7) / 7;
  else if (dom !== undefined && dom !== '*') perDay *= count(dom, 31) / 30.4;
  return perDay;
}

const FOLLOWS = ['workflow_run', 'deployment_status', 'check_suite', 'check_run', 'status'];
const KNOWN = new Set(['pull_request', 'pull_request_target', 'merge_group', 'push', 'schedule', 'workflow_call', ...FOLLOWS]);

/** Whether a push trigger also runs on pull requests' branches: no branch filter, or one that names more than main. */
function pushesEverywhere(filter = {}) {
  if (filter.branches != null) return asList(filter.branches).some((b) => b !== 'main');
  return filter['branches-ignore'] != null || (filter.tags == null && filter['tags-ignore'] == null);
}

// What limits when a trigger runs; `inputs`, `secrets` and `outputs` only declare.
const FILTERS = new Set(['branches', 'branches-ignore', 'tags', 'tags-ignore', 'paths', 'paths-ignore', 'types', 'workflows']);

/** Triggers that lost a filter (`paths`, `types`, ...) between two shapes: what they ran before is not known, only that it was less. `exact` also counts a filter whose value changed. */
function unfiltered(before, after, exact = false) {
  // In one file, dropping a push trigger's branch filter is priced by the pushes it adds (`pushesEverywhere`).
  return Object.entries(before.filters).filter(([t, was]) => after.triggers.has(t) && Object.keys(was).some((k) => FILTERS.has(k) && (exact ? !same(was[k], after.filters[t]?.[k]) : !(t === 'push' && /^branches/.test(k)) && !(k in (after.filters[t] ?? {}))))).map(([t]) => t);
}

/** Whether a job's `if:` may let more runs through than before: any edit but a condition added with `&&`. */
function widened(before, after) {
  const plain = (c) => c?.replace(/^\s*\$\{\{|\}\}\s*$/g, '').replace(/\s+/g, ' ').trim();
  const [was, now] = [plain(before), plain(after)];
  if (was === undefined || was === now) return false;
  if (now === undefined) return true;
  const rest = [`${was} && `, `(${was}) && `].find((x) => now.startsWith(x));
  // Without its brackets, an `||` on either side would bind the other way.
  return !rest || now.slice(rest.length).includes('||') || (was.includes('||') && !rest.startsWith('('));
}

/**
 * How often a workflow's jobs run: per landing by trigger (every PR run, the merge-group run, the
 * push that lands, and every push to a PR's branch when no branch filter keeps them out; a job that
 * follows other runs as if on every one; a called workflow as often as its callers, `called`; any
 * other trigger at least once per landing, because an unknown frequency is not zero, except a
 * dispatch beside a cron, which is that schedule's manual re-run) and per day by its crons. A
 * workflow whose only trigger is `workflow_dispatch` runs when someone asks: none per landing,
 * unless `dispatched` says a per-landing workflow starts it (`landingDispatched`). Not knowing that
 * counts as dispatched. A trigger in `without` counts for nothing.
 */
export function cadence(shape, e, { dispatched = true, called = null, without = [] } = {}) {
  const has = (t) => shape.triggers.has(t) && !without.includes(t);
  let runs = (has('pull_request') || has('pull_request_target') ? e.prRunsPerLanding : 0) + (has('merge_group') ? 1 : 0) + (has('push') ? 1 + (pushesEverywhere(shape.filters.push) ? e.prRunsPerLanding : 0) : 0);
  if (FOLLOWS.some(has)) runs = Math.max(runs, e.runsPerLanding.everyRun);
  // Callers that cannot be read are taken as every run of a landing. None is none: the first caller
  // is then priced as the growth it is.
  if (has('workflow_call')) runs += called ? called.runs : e.runsPerLanding.everyRun;
  const manualOnly = shape.triggers.size === 1 && has('workflow_dispatch') && !dispatched;
  if (!manualOnly && [...shape.triggers].some((t) => !KNOWN.has(t) && has(t) && !(t === 'workflow_dispatch' && shape.crons.length))) runs = Math.max(runs, 1);
  return { runs, daily: shape.crons.reduce((n, c) => n + cronRunsPerDay(c), 0) + (called?.daily ?? 0) };
}

/** The old job each job of a workflow continues, by its key or, once that key is gone, by its name. */
function successors(before, after) {
  // Each old job has at most one successor: once a renamed key inherits it, a second copy under
  // the same name is a new job (Rule X10).
  const taken = new Set(after.jobs.filter((j) => before.jobs.includes(j)));
  const from = {};
  for (const job of after.jobs) {
    const name = after.names[job] ?? job;
    // A name finds the old job only when its old key is gone: a copy of a job under a new key,
    // even with the same name, is a new job (Rule X10).
    const oldKey = before.jobs.includes(job) ? job : before.jobs.find((j) => (before.names[j] ?? j) === name && !taken.has(j));
    if (oldKey !== undefined) { taken.add(oldKey); from[job] = oldKey; }
  }
  return { from, gone: before.jobs.filter((j) => !taken.has(j)) };
}

/** How often the repository's workflows call `file` (`uses: ./.github/workflows/<file>`), through callers of callers too. */
export function callsOf(file, workflows, e, starts = null, seen = [file]) {
  const out = { runs: 0, daily: 0 };
  for (const [wf, text] of Object.entries(workflows)) {
    if (!String(text ?? '').includes(file)) continue;
    const shape = workflowShape(text);
    const jobs = shape.jobs.filter((j) => shape.calls[j]?.replace(/@.*$/, '').split('/').pop() === file);
    if (!jobs.length) continue;
    const called = shape.triggers.has('workflow_call') && !seen.includes(wf) ? callsOf(wf, workflows, e, starts, [...seen, wf]) : null;
    const c = cadence(shape, e, { dispatched: !starts || starts.has(wf), called });
    const width = jobs.reduce((n, j) => n + (shape.dynamic[j] ? e.dynamicMatrixWidth : shape.width[j]), 0);
    out.runs += c.runs * width;
    out.daily += c.daily * width;
  }
  return out;
}

const escapeRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `rel` resolved against the folder of repository file `from` (posix, no I/O). */
const joinPath = (from, rel) => {
  const out = from.split('/').slice(0, -1);
  for (const part of rel.split('/')) if (part === '..') out.pop(); else if (part !== '.') out.push(part);
  return out.join('/');
};

// Built from parts so this file, which a per-landing workflow runs, is not itself a dispatch call.
const DISPATCH_CALL = new RegExp(['gh\\s+workflow\\s+run\\b', '[\'"`]work' + 'flow[\'"`]\\s*,\\s*[\'"`]run[\'"`]', 'create' + 'WorkflowDispatch', '[/]dispatches\\b', 'uses:\\s*[\'"]?[.][/][.]github[/]workflows[/]'].join('|'));

/**
 * The workflow files that something run again and again starts: a per-landing or scheduled
 * workflow, or the landing procedure (one a schedule starts keeps the old floor of a run per
 * landing): by `gh workflow run` (or its argument array,
 * `['workflow', 'run', ...]`), a dispatch API call
 * (`createWorkflowDispatch`, `.../dispatches`) or a reusable-workflow `uses:`. From each per-landing
 * workflow it follows what the steps run: repository files named by path (scripts, and the files
 * those name or import, outside the product, test and docs trees), `npm run <name>` through
 * package.json, and local actions (`uses: ./.github/actions/...`). A text that makes a dispatch
 * call starts each workflow it names, or that a line leading to it names (a command line hands
 * its arguments down, at any depth; a file that imports it directly counts whole): the file name
 * anywhere, the display `name:` only after `gh workflow run`. Comment lines are not steps. A
 * started workflow that itself runs per landing starts others in turn. `workflows` maps a file
 * name to its text; `read(path)` returns a repository file or null. Past `limit` files for one
 * workflow, every workflow counts as started. `procedures` are repository files (the landing
 * procedure) that every landing follows: what they start counts as started per landing.
 * It reads only text in the repository: a dispatch from outside it (a person, a session, another
 * repository), by a numeric workflow id, or by a name built at run time is not seen.
 */
export function landingDispatched({ workflows = {}, read = () => null, procedures = [] }, e, { limit = 2000 } = {}) {
  const code = (text) => String(text ?? '').split(/\r?\n/).filter((l) => !/^\s*(#|\/\/|\/\*|\*)/.test(l)).join('\n');
  const texts = new Map();
  const load = (node) => {
    if (!texts.has(node)) {
      let src = null;
      const npm = /^npm:(.+)$/.exec(node);
      if (npm) { try { src = JSON.parse(read('package.json') ?? 'null')?.scripts?.[npm[1]]; } catch { /* no package.json script */ } }
      else if (node.endsWith('/')) src = read(`${node}action.yml`) ?? read(`${node}action.yaml`);
      else src = read(node) ?? (/\.\w+$/.test(node) ? null : ['.mjs', '.js', '.ts', '.cjs'].map((x) => read(node + x)).find((t) => t != null));
      texts.set(node, src == null ? null : code(src));
    }
    return texts.get(node);
  };
  // What a text leads to, each with the line that leads there: files it names by path or imports,
  // npm scripts it runs, local actions. Product, test and docs trees run in no workflow step.
  const ignored = /^(src|e2e|api|docs|public|supabase|contracts)\//;
  const edges = new Map();
  const next = (node, text) => edges.get(node) ?? edges.set(node, edgesOf(node, text)).get(node);
  const edgesOf = (node, text) => text.split('\n').flatMap((line) => [
    ...[...line.matchAll(/(?<![\w./-])(?:\.\/)?((?:\.github\/)?[\w-]+(?:\/[\w.-]+)*\/[\w.-]+\.(?:mjs|cjs|js|ts|sh|py))\b/g)].map((m) => [m[1], line]),
    // An import (no line): what the importer hands down can be anywhere in its text.
    ...[...line.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => [joinPath(node.startsWith('npm:') ? 'x' : node, m[1]), null]),
    ...[...line.matchAll(/\bnpm\s+(?:run(?:-script)?\s+([\w:.-]+)|(test|start)\b)/g)].map((m) => [`npm:${m[1] ?? m[2]}`, line]),
    ...[...line.matchAll(/uses:\s*['"]?\.\/(\.github\/actions\/[\w./-]+?)\/?['"]?\s*$/g)].map((m) => [`${m[1]}/`, line]),
  ]).filter(([child]) => child !== node && !ignored.test(child));
  // The texts that make a dispatch call, each with what led to it; null past the limit.
  const dispatchers = (root, rootText) => {
    const parents = new Map([[root, new Map()]]);
    texts.set(root, rootText);
    const queue = [root];
    while (queue.length) {
      if (parents.size > limit) return null;
      const node = queue.shift();
      const text = load(node);
      if (text === null) continue;
      for (const [child, line] of next(node, text)) {
        if (child === root) continue;
        if (!parents.has(child)) { parents.set(child, new Map()); queue.push(child); }
        const via = parents.get(child);
        if (!via.has(node)) via.set(node, new Set());
        via.get(node).add(line);
      }
    }
    const out = [];
    for (const node of parents.keys()) {
      const text = load(node);
      if (!DISPATCH_CALL.test(text ?? '')) continue;
      // The dispatching text, a file that imports it directly, and every command line above.
      const seen = new Set([node]);
      const lines = [text];
      for (const [p, via] of parents.get(node)) if (via.has(null)) lines.push(load(p) ?? '');
      for (const stack = [node]; stack.length;) {
        for (const [p, via] of parents.get(stack.pop())) {
          for (const line of via) if (line !== null) lines.push(line);
          if (!seen.has(p)) { seen.add(p); stack.push(p); }
        }
      }
      // A procedure step is one instruction, however its lines wrap.
      if (root.startsWith('procedure:')) lines.push(rootText);
      out.push(lines.join('\n'));
    }
    return out;
  };
  const names = Object.fromEntries(Object.entries(workflows).map(([f, t]) => {
    const title = /^name:[ \t]*(['"]?)(.+?)\1[ \t]*(?:#.*)?$/m.exec(String(t ?? ''))?.[2];
    const byFile = new RegExp(`(?<![\\w.-])${escapeRe(f)}(?![\\w.-])`);
    const byTitle = title ? new RegExp(`gh\\s+workflow\\s+run\\s+['"]?${escapeRe(title)}(?![\\w.-])`) : null;
    return [f, (t) => byFile.test(t) || byTitle?.test(t)];
  }));
  const shapes = Object.fromEntries(Object.entries(workflows).map(([f, t]) => [f, workflowShape(t)]));
  const found = {};
  const dispatched = new Set();
  // The landing procedure runs on every landing too, read as written: its lists and headings are
  // instructions, not comments.
  // Each paragraph or list item is one step.
  for (const proc of procedures) {
    const steps = String(read(proc) ?? '').split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.)\s)/);
    steps.forEach((step, i) => {
      const calls = dispatchers(`procedure:${proc}#${i}`, step);
      for (const f of Object.keys(workflows)) if (calls === null || calls.some(names[f])) dispatched.add(f);
    });
  }
  for (let grew = true; grew;) {
    grew = false;
    for (const w of Object.keys(workflows)) {
      // A scheduled workflow is a source too: what it starts runs, even if not on a landing.
      const c = cadence(shapes[w], e, { dispatched: dispatched.has(w) });
      if (c.runs < 1 && c.daily === 0) continue;
      if (!(w in found)) found[w] = dispatchers(w, code(workflows[w]));
      for (const f of Object.keys(workflows)) {
        if (f === w || dispatched.has(f)) continue;
        if (found[w] === null || found[w].some(names[f])) { dispatched.add(f); grew = true; }
      }
    }
  }
  return dispatched;
}

/**
 * What this change adds, tier by tier, priced conservatively. Pure.
 *
 * `added` are repo-relative files the change ADDS. `workflows` maps a workflow file name to
 * `{ base, head }` text for each workflow the change touches. Offline spec files are not priced
 * here: the existing table line in e2e-capacity.mjs prices them in table-minutes, as before.
 */
export function priceAdditions({ added = [], workflows = {}, estimates, repo }) {
  const e = estimates;
  const items = [];
  for (const file of added) {
    if (/^e2e\/configured\/.+\.spec\.ts$/.test(file)) {
      // Each configured stack is set up once per ten measured test-minutes, so a case brings
      // its share of a stack's setup on every run it is part of.
      const setup = e.backendStackSetupMinutes * (e.backendCaseMinutes / e.backendStackQuantumMinutes);
      const unit = e.backendCaseMinutes + setup;
      items.push({ tier: 'backend', id: `spec:${file}`, perLanding: e.runsPerLanding.backend * unit, perDay: (e.scheduledRunsPerDay?.backend ?? 0) * unit, how: `new configured spec at ${e.backendCaseMinutes} test-min + ${setup.toFixed(2)} setup, x ${e.runsPerLanding.backend} runs per landing and ${e.scheduledRunsPerDay?.backend ?? 0} scheduled runs a day` });
    } else if (/^e2e\/catalog\/.+\.spec\.ts$/.test(file)) {
      items.push({ tier: 'graphics', id: `spec:${file}`, perLanding: e.runsPerLanding.graphics * e.graphicsCaseMinutes, perDay: (e.scheduledRunsPerDay?.graphics ?? 0) * e.graphicsCaseMinutes, how: `new catalog spec at ${e.graphicsCaseMinutes} min, x ${e.runsPerLanding.graphics} catalog runs per landing and ${e.scheduledRunsPerDay?.graphics ?? 0} scheduled runs a day` });
    }
  }
  // What per-landing workflows start, before and after the change. Without the repository's
  // workflows (`repo`), a manual workflow counts as started on every landing.
  // The base side is searched only when its answer can change a price.
  let base_;
  const baseStarts = () => (base_ ??= repo?.base ? landingDispatched(repo.base, e) : null);
  const headStarts = repo?.head ? landingDispatched(repo.head, e) : null;
  const manualOnly = (text) => { const t = workflowShape(text).triggers; return t.size === 1 && t.has('workflow_dispatch'); };
  // A manual workflow the change does not touch, which a landing now starts and did not before.
  const priced = { ...workflows };
  let baseTiers;
  try { baseTiers = JSON.parse(repo?.base?.read?.(JOB_TIERS_FILE) ?? 'null')?.rules; } catch { /* today's map */ }
  for (const f of headStarts ?? []) {
    const was = repo.base?.workflows?.[f];
    if (priced[f] || was === undefined || !manualOnly(was) || !baseStarts() || baseStarts().has(f)) continue;
    priced[f] = { base: was, head: repo.head.workflows[f] };
  }
  // A called workflow runs as often as its callers, so a caller the change adds is its growth.
  const callable = (text) => /\bworkflow_call\b/.test(text ?? '');
  for (const [f, head] of Object.entries(repo?.head?.workflows ?? {})) {
    if (!priced[f] && callable(head) && repo.base?.workflows?.[f] !== undefined) priced[f] = { base: repo.base.workflows[f], head };
  }
  const calledOn = (side, starts, f, shape) => (repo?.[side]?.workflows && shape.triggers.has('workflow_call') ? callsOf(f, repo[side].workflows, e, starts()) : null);
  const sides = Object.entries(priced).map(([wf, { base, head, baseFile = wf }]) => {
    const before = workflowShape(base);
    const after = workflowShape(head);
    const dispatched = !manualOnly(base) || !baseStarts() || baseStarts().has(baseFile);
    const calledBefore = calledOn('base', baseStarts, baseFile, before);
    const ran = (without) => cadence(before, e, { dispatched, called: calledBefore, without });
    return { wf, baseFile, before, after, ran, ...successors(before, after) };
  });
  // A job that leaves one workflow and arrives in another in the same change, with the same key,
  // name, body and inherited `env` and `defaults`, is the same job. It pays for what it runs more there, like a job that stayed.
  // Any other difference makes it a new job, and one departure pays for one arrival.
  const departed = sides.flatMap((side) => side.gone.map((key) => ({ side, key })));
  const arrivedFrom = (side, job) => {
    const i = departed.findIndex((d) => d.side !== side && d.key === job && d.side.before.bodies[job] !== undefined && d.side.before.bodies[job] === side.after.bodies[job]);
    return i < 0 ? null : departed.splice(i, 1)[0].side;
  };
  for (const side of sides) {
    const { wf, after, from } = side;
    const now = cadence(after, e, { dispatched: !headStarts || headStarts.has(wf), called: calledOn('head', () => headStarts, wf, after) });
    for (const job of after.jobs) {
      const name = after.names[job] ?? job;
      // Offline jobs are priced here like any other (Rule X10); offline SPEC minutes stay the table line's.
      // A renamed key or a renamed display name is the same job, not a new one. A removed job earns
      // no credit: pricing it would let a cheap removal pay for an expensive addition.
      const origin = from[job] === undefined ? arrivedFrom(side, job) : side;
      const { before, baseFile } = origin ?? side;
      const oldKey = origin === side ? from[job] : origin ? job : undefined;
      // A trigger that lost its filter ran less often before, by how much nobody knows, so what it
      // runs now is priced whole (Rule X10). In another file, a changed filter counts too.
      const opened = unfiltered(before, after, origin !== null && origin !== side);
      // A new job pays for every run of every matrix entry, at the slowest measured job of its tier;
      // an existing job pays for the runs a more frequent trigger or schedule adds and for any
      // matrix entries it gains, never less than nothing. A matrix built at run time is counted at
      // the widest one in the repository. Each entry is tiered by the name it runs under.
      const widths = (shape, k, tierOf) => shape.runNames[k].reduce((by, n) => { const t = tierOf(n); by[t] = (by[t] ?? 0) + (shape.dynamic[k] ? e.dynamicMatrixWidth : 1); return by; }, {});
      // The old job's tier comes from its old file name and the old map: renaming the workflow file can move it too.
      const wasIn = oldKey === undefined ? {} : widths(before, oldKey, (n) => tierOfJob(baseFile, n, baseTiers));
      // A condition that may let more runs through had an unknown cost before, so it is priced whole.
      const looser = oldKey !== undefined && widened(before.conditions[oldKey], after.conditions[job]);
      const ranBefore = looser ? { runs: 0, daily: 0 } : (origin ?? side).ran(opened);
      for (const [tier, w] of Object.entries(widths(after, job, (n) => tierOfJob(wf, n)))) {
        // A job moved into another tier by a rename brings its whole cost there: it is new to that
        // tier, so its old tier's headroom or exceptions never cover it.
        const moved = oldKey !== undefined && !wasIn[tier];
        const fresh = oldKey === undefined || moved;
        const runs = fresh ? now.runs * w : Math.max(0, now.runs * w - ranBefore.runs * wasIn[tier]);
        const daily = fresh ? now.daily * w : Math.max(0, now.daily * w - ranBefore.daily * wasIn[tier]);
        if (runs <= 0 && daily <= 0) continue;
        const minutes = e.newJobMinutesByTier?.[tier] ?? e.newJobMinutes;
        const what = moved ? 'job moved into this tier' : fresh ? 'new job' : looser ? 'job with a wider condition' : opened.length ? `job whose ${opened.join(', ')} trigger lost a filter` : 'more runs of a job';
        items.push({ tier, id: `job:${wf}/${name}`, perLanding: runs * minutes, perDay: daily * minutes, ...(moved ? { moved } : {}), how: `${what} at ${minutes} runner-min${w > 1 ? ` x ${w} matrix entries` : ''}${runs ? `, +${runs.toFixed(2)} runs per landing` : ''}${daily ? `, +${daily.toFixed(2)} runs per day` : ''}` });
      }
    }
  }
  return items;
}

/**
 * The measured jobs a cover names: a `job:` cover matches the measurement's per-job keys of its own
 * workflow and tier (a workflow `name:` with `${{ }}` matches every shard of it); a spec, or a job
 * never measured, names none. Credit and renewal are judged on these keys, never on the cover's
 * wording, so two differently worded patterns over the same jobs are the same scope.
 */
export function coverJobs(measurement) {
  const jobs = Object.keys(measurement?.jobs ?? {});
  return (cover) => {
    const job = /^job:([^/]+)\/(.+)$/.exec(cover);
    if (!job) return [];
    const pattern = new RegExp(`^${job[2].split(/\$\{\{[^}]*\}\}/).map(escapeRe).join('.*')}$`);
    // Only the cover's own tier: a pattern that also matches another tier's jobs never moves
    // their measured cost into this tier's credit.
    const tier = tierOfJob(job[1], job[2]);
    return jobs.filter((k) => k.startsWith(`${job[1]}/`) && pattern.test(k.slice(job[1].length + 1)) && tierOfJob(job[1], k.slice(job[1].length + 1)) === tier);
  };
}

/**
 * What a covered item costs per landing and per day, as far as an exception may credit it: the
 * measured cost of the jobs it names. A spec has no measured runner-minutes of its own, only a
 * deliberately high estimate, so it earns no credit: an exception naming a spec only keeps that
 * spec's addition from counting.
 */
export function coverCosts(measurement) {
  const jobs = measurement?.jobs ?? {};
  const of = coverJobs(measurement);
  return (cover) => of(cover).reduce((a, k) => ({ perLanding: a.perLanding + (jobs[k].perLanding ?? 0), perDay: a.perDay + (jobs[k].perDay ?? 0) }), { perLanding: 0, perDay: 0 });
}

/** Every cover that names something real: each workflow job (`{ file: text }`) and spec path. */
export function knownCovers(workflowTexts, specPaths) {
  const out = new Set(specPaths.map((f) => `spec:${f}`));
  for (const [wf, text] of Object.entries(workflowTexts)) {
    const shape = workflowShape(text);
    for (const j of shape.jobs) out.add(`job:${wf}/${shape.names[j] ?? j}`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Evidence and freshness.

/** complete | partial | stale | missing, with the age in days of the measurement window's end. */
export function evidenceOf(measurement, tier, today, freshnessDays) {
  const t = measurement?.tiers?.[tier];
  if (!measurement || !t || !Number.isFinite(t.perLanding) || !Number.isFinite(t.perDay)) return { state: 'missing', ageDays: null, why: 'no measurement of this tier' };
  const ageDays = Math.floor((dayMs(today) - dayMs(measurement.windowEnd)) / DAY);
  if (!Number.isFinite(ageDays)) return { state: 'missing', ageDays: null, why: 'the measurement has no window end' };
  if (ageDays > freshnessDays) return { state: 'stale', ageDays, why: `measured to ${measurement.windowEnd}, ${ageDays} days ago (bound ${freshnessDays})` };
  if (t.evidence !== 'complete') return { state: 'partial', ageDays, why: t.why ?? 'partial evidence' };
  return { state: 'complete', ageDays, why: '' };
}

/**
 * The accepted durations table's age. An open refresh pull request is pending, not accepted:
 * it never makes the table fresh, and it is named so nobody mistakes it for a refresh.
 */
export function tableFreshness({ recordedAt, today, boundDays, pending = [] }) {
  const ageDays = Math.floor((dayMs(today) - dayMs(recordedAt)) / DAY);
  const stale = !Number.isFinite(ageDays) || ageDays > boundDays;
  const pend = pending.length ? `; pending, not accepted: ${pending.map((p) => `#${p.number}${p.recordedAt ? ` (recorded ${p.recordedAt})` : ''}`).join(', ')}` : '';
  return {
    recordedAt, ageDays, stale, pending,
    reason: stale
      ? `durations table recorded ${recordedAt ?? 'never'}, ${Number.isFinite(ageDays) ? ageDays : '?'} days old, over its ${boundDays}-day bound${pend}`
      : `durations table recorded ${recordedAt}, ${ageDays} days old (bound ${boundDays})${pend}`,
  };
}

/** Whether the durations table's `head` source was recorded from a newer run than `base`: run ids only grow. */
export const newerRecording = (base, head) => Number(head?.run) > (Number(base?.run) || 0);

/**
 * The date a recording made `today` gives the table. The date says how fresh the evidence is, so
 * recording the same run again, or an older one, keeps the date the table had. Pure.
 */
export const recordingDate = (previous, source, today) => (newerRecording(previous, source) ? today : previous?.recordedAt ?? today);

/**
 * A change that makes the durations table read newer without a newer recording run. The table's age
 * is what the stale-table warning and the weekly alarm read, so an edited date would silence both.
 * Null when there is nothing wrong. Takes each side's `source`. Pure.
 */
export function tableDateProblem(base, head) {
  if (!Number.isFinite(dayMs(head?.recordedAt)) || dayMs(head.recordedAt) <= dayMs(base?.recordedAt) || newerRecording(base, head)) return null;
  return `scripts/e2e-durations.json moves recordedAt from ${base?.recordedAt ?? 'none'} to ${head.recordedAt} without a newer recording run (${base?.run ?? 'none'} to ${head.run ?? 'none'}): keep the old date, or re-record it (node scripts/e2e-durations.mjs --refresh)`;
}

/** The weekly report itself is owed every `maxAgeDays`; a missing one is an owned failure. */
export function reportCadence({ generatedAt, today, maxAgeDays }) {
  if (!generatedAt) return { overdue: true, reason: 'no weekly growth report has been published' };
  const ageDays = Math.floor((dayMs(today) - dayMs(generatedAt)) / DAY);
  return { overdue: ageDays > maxAgeDays, ageDays, reason: ageDays > maxAgeDays ? `the last weekly growth report is ${ageDays} days old (bound ${maxAgeDays})` : `weekly growth report ${ageDays} day(s) old` };
}

// ---------------------------------------------------------------------------------------------
// Exceptions.

/** A recorded decision: an issue comment in this repository, never a link to anything else. */
const ISSUE_COMMENT = /^https:\/\/github\.com\/NoaCG\/NoaCG-Studio\/issues\/\d+#issuecomment-\d+$/;

/** The tier a covered entry belongs to: `job:<workflow>/<job name>` or `spec:<path>`. */
export function tierOfCover(cover) {
  const job = /^job:([^/]+)\/(.+)$/.exec(cover);
  if (job) return tierOfJob(job[1], job[2]);
  const spec = /^spec:(e2e\/.+\.spec\.ts)$/.exec(cover);
  if (spec) return /^e2e\/configured\//.test(spec[1]) ? 'backend' : /^e2e\/catalog\//.test(spec[1]) ? 'graphics' : 'offline';
  return null;
}

/**
 * Problems with one exception, judged against the entries before it in the ledger. `known`, when
 * given, is every cover that names a real job or spec today; a cover outside it covers nothing.
 *
 * Scope is the tier (Rule X3). A pull request controls every part of a job's identity (its key,
 * name, workflow file and the wording of a cover), so no identity drawn from those can tie a
 * renewal to what it renews. The tier cannot be renamed away: the first exception ever recorded in
 * a tier needs no receipt, every later one needs a measured repayment, and only one is active at
 * a time. Every earlier entry counts, whatever its state today: a change cannot add an invalid
 * one, so an entry that reads invalid now was valid when it landed. `today`, when given, is the day
 * the entry is judged: a receipt cannot be dated after it.
 */
export function exceptionProblems(e, earlier, maxDays, known = null, today = null) {
  const p = [];
  if (!e.id) p.push('no id');
  else if (earlier.some((x) => x.id === e.id)) p.push(`repeats the id ${e.id}: each exception has its own`);
  if (!TIERS.includes(e.tier)) p.push(`unknown tier ${e.tier}`);
  if (!Array.isArray(e.covers) || e.covers.length === 0) p.push('no scope (covers)');
  for (const c of Array.isArray(e.covers) ? e.covers : []) {
    if (tierOfCover(c) !== e.tier) p.push(`covers ${c}, which is not in the ${e.tier} tier`);
    else if (known && !known.has(c)) p.push(`covers ${c}, which names no job or spec in the repository`);
  }
  if (!(e.perLanding > 0) && !(e.perDay > 0)) p.push('no cost');
  if (!e.owner) p.push('no owner');
  // A separate review is a recorded decision on an issue, not a link to anything.
  if (!ISSUE_COMMENT.test(e.reviewed ?? '')) p.push('no separate review: link the issue comment that records the decision');
  const from = dayMs(e.from);
  const exp = dayMs(e.expires);
  if (!Number.isFinite(from) || !Number.isFinite(exp) || exp < from) p.push('no valid from/expires dates');
  else if (exp - from > maxDays * DAY) p.push(`runs ${Math.round((exp - from) / DAY)} days, over ${maxDays}`);
  const prior = earlier.filter((x) => x.tier === e.tier);
  if (prior.length) {
    const ids = prior.map((x) => x.id).join(', ');
    // Rule X3: a later exception in a tier needs a measured repayment, measured on or after the
    // latest earlier start in that tier, and by the day it is judged. This never lapses.
    const latest = Math.max(...prior.map((x) => dayMs(x.from)));
    if (!receiptAfter(e.repaid, latest, today ? Math.min(from, dayMs(today)) : from)) p.push(`is not the first ${e.tier} exception (${ids} came before) and has no measured repayment receipt measured between ${Number.isFinite(latest) ? isoDay(latest) : 'the latest earlier start'} and its own start${today ? `, and no later than today (${today})` : ''}`);
    // Rule X4: one active exception per tier. A later one starts after every earlier one expires.
    const last = Math.max(...prior.map((x) => dayMs(x.expires)));
    if (!(from > last)) p.push(`overlaps an earlier ${e.tier} exception (${ids}): one active exception per tier, so it starts after ${Number.isFinite(last) ? isoDay(last) : 'the earlier one expires'}`);
  }
  return p;
}

/** How many days ahead of the day it is judged a new exception may start (Rule X2). */
export const EXCEPTION_LEAD_DAYS = 3;

/** What only the change that adds an exception is asked: it starts about now, so its review is still fresh when it does. */
export function newExceptionProblems(e, today) {
  return dayMs(e.from) - dayMs(today) > EXCEPTION_LEAD_DAYS * DAY ? [`starts ${e.from}, more than ${EXCEPTION_LEAD_DAYS} days after today (${today}): file it when it is needed`] : [];
}

/**
 * A measured repayment receipt: positive repayment, at least one numeric run id, measured on or
 * after `since` and on or before `until` (the exception's own start, or the day it is judged when
 * that is earlier): a receipt from the future measures nothing.
 */
export function receiptAfter(r, since, until) {
  const at = dayMs(r?.measuredAt);
  return Boolean(r) && (r.perLanding > 0 || r.perDay > 0 || r.minutes > 0) && Array.isArray(r.runs) && r.runs.length > 0 && r.runs.every((x) => /^\d+$/.test(String(x))) && at >= since && at <= until;
}

/** Active exceptions on `today`, and the invalid ones with why. Expired ones are listed apart. */
export function exceptionStatus(ledger = [], today, maxDays, known = null) {
  const active = [];
  const invalid = [];
  const expired = [];
  ledger.forEach((e, i) => {
    const problems = exceptionProblems(e, ledger.slice(0, i), maxDays, known, today);
    if (problems.length) invalid.push({ ...e, problems });
    else if (dayMs(e.expires) < dayMs(today)) expired.push(e);
    else if (dayMs(e.from) <= dayMs(today)) active.push(e);
  });
  return { active, invalid, expired };
}

/** Exceptions expiring within `withinDays` of today: the weekly report's expiry alert. */
export function expiringSoon(active, today, withinDays = 7) {
  return active.filter((e) => dayMs(e.expires) - dayMs(today) <= withinDays * DAY);
}

const stripLedger = (c) => Object.fromEntries(Object.entries(c ?? {}).filter(([k]) => k !== 'exceptions' && k !== 'revisions'));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What a change does to the ceilings file. The exception ledger is append-only; every other
 * field moves only with a higher version and a new revision naming a reviewed rationale and the
 * owner's authority. `mainRunners` and `shardCap` are the offline line's MAIN_RUNNERS and
 * SHARD_CAP_MINUTES before and after: the two levers that set its capacity. `tierMoves` are the
 * existing jobs an edited map gives another tier (`tierMapMoves`), and so another ceiling.
 */
/** The revision a change to the ceilings file carries, if it changed anything but the exception ledger. */
export function ceilingsRevision(base, head) {
  if (!base || !head || same(stripLedger(base), stripLedger(head))) return null;
  return (head.revisions ?? []).find((r) => r.version === head.version) ?? { version: head.version };
}

/** Whether a ledgerChanges problem is one only an owner-reviewed revision passes (cf22 fix 2). */
export const needsRevision = (problem) => /without a (?:new version and a )?reviewed revision/.test(problem);

export function ledgerChanges({ base, head, mainRunners = null, shardCap = null, tierMoves = [] }) {
  const problems = [];
  if (!base || !head) return problems;
  // One id, one entry: a duplicate id would let an edited copy stand in front of its original.
  const ids = (head.exceptions ?? []).map((e) => e.id);
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) problems.push(`exception id ${id} appears more than once: each entry has its own id`);
  const headById = new Map((head.exceptions ?? []).map((e) => [e.id, e]));
  for (const e of base.exceptions ?? []) {
    const now = headById.get(e.id);
    if (!now) problems.push(`exception ${e.id} was removed: the ledger is append-only`);
    else if (!same(e, now)) problems.push(`exception ${e.id} was edited: the ledger is append-only; add a new entry`);
  }
  // Append-only means in order too: renewal is judged against the entries BEFORE an exception,
  // so a new entry put ahead of the old ones would turn the old one into the "renewal".
  const prefix = (head.exceptions ?? []).slice(0, (base.exceptions ?? []).length).map((e) => e.id);
  if (problems.length === 0 && !same(prefix, (base.exceptions ?? []).map((e) => e.id))) problems.push('new exceptions must be appended after the existing ones: the ledger is append-only, in order');
  const revised = head.version > base.version && (head.revisions ?? []).some((r) => r.version === head.version && r.rationale && r.authority && ISSUE_COMMENT.test(r.reviewed ?? ''));
  if (!same(stripLedger(base), stripLedger(head)) && !revised) problems.push('the frozen ceilings, estimates or measurement changed without a new version and a reviewed revision (rationale, authority)');
  if (!revised) problems.push(...tierMoves);
  if (mainRunners && mainRunners.head > mainRunners.base && !revised) problems.push(`MAIN_RUNNERS rose from ${mainRunners.base} to ${mainRunners.head}: more runners never buy budget without a reviewed revision`);
  if (shardCap && shardCap.head > shardCap.base && !revised) problems.push(`SHARD_CAP_MINUTES rose from ${shardCap.base} to ${shardCap.head}: a longer shard never buys budget without a reviewed revision`);
  return problems;
}

// ---------------------------------------------------------------------------------------------
// The per-tier assessment. Pure.

/**
 * Judge each tier alone. `items` are what this change adds (priceAdditions); `measurement` is
 * the latest weekly report's (or the frozen seed's); `stops` maps a tier to the breach that
 * stopped its growth. `landed` are what earlier changes added since the measurement ended, which
 * have already used their part of an exception's room; null when that could not be read.
 */
export function assessTiers({ ceilings, measurement, items = [], today, stops = {}, exceptions = ceilings.exceptions ?? [], known = null, jobsOf = coverJobs(measurement), trustEvidence = false, landed = [] }) {
  const { active, invalid } = exceptionStatus(exceptions, today, ceilings.exceptionMaxDays, known);
  const jobCost = measurement?.jobs ?? {};
  const jobsIn = (covers) => [...new Set(covers.flatMap(jobsOf))];
  const costOf = (e, key) => jobsIn(e.covers).reduce((a, k) => a + (jobCost[k][key] ?? 0), 0);
  const tiers = {};
  for (const tier of TIERS) {
    const ceiling = ceilings.tiers[tier];
    const ev = evidenceOf(measurement, tier, today, ceilings.freshnessDays);
    // `trustEvidence` (the capacity line on a pull request): the measurement is the newest
    // complete report, or the frozen seed when none exists, and its age or a missing tier never
    // tightens the line. A tier nothing measured is judged on this change's own cost alone. An
    // exception still waives only against complete, fresh evidence (Rule X9): partial cost is a
    // lower bound, and old cost may since have grown into the room it would give.
    const unmeasured = trustEvidence && ev.state === 'missing';
    const m = unmeasured ? { perLanding: 0, perDay: 0 } : measurement?.tiers?.[tier];
    const waives = ev.state === 'complete';
    // Credit (Rule X8): the allowance, capped at the measured cost of the jobs its covers match in
    // this tier. A cover nothing measured earns nothing; one active exception per tier (X4), so
    // credit is never pooled or summed across exceptions.
    const mine = active.filter((e) => e.tier === tier).map((e) => ({
      ...e,
      perLanding: Math.min(e.perLanding ?? 0, costOf(e, 'perLanding')),
      perDay: Math.min(e.perDay ?? 0, costOf(e, 'perDay')),
      claimed: { perLanding: e.perLanding ?? 0, perDay: e.perDay ?? 0 },
    }));
    const covered = (item) => mine.find((e) => e.covers.includes(item.id));
    const tierItems = items.filter((i) => i.tier === tier);
    // An exception waives added cost only up to what is left of its approved allowance after the
    // measured cost of what it covers: growing an excepted job needs approval for the growth.
    // What landed since that measurement is in no measured cost yet, so it is taken off as well: the
    // room is one allowance, not one for every change until the next weekly report.
    const spent = (e, key) => costOf(e, key) + (landed ?? []).filter((i) => i.tier === tier && e.covers.includes(i.id)).reduce((a, i) => a + i[key], 0);
    const left = new Map(mine.map((e) => [e.id, { perLanding: Math.max(0, e.claimed.perLanding - spent(e, 'perLanding')), perDay: Math.max(0, e.claimed.perDay - spent(e, 'perDay')) }]));
    const charged = tierItems.map((i) => {
      // Room rests on measured cost (Rule X9): unless the tier's evidence is complete (partial or
      // stale evidence reads a job's cost only as a lower bound), or for an existing job no
      // measurement prices, or when what landed since could not be read, the room is unknown, so
      // nothing is waived. A spec, or a job new in this change, keeps its full allowance. A job
      // moved in from another tier has no room here (X10), also under a covered name.
      if (!waives || landed === null || i.moved) return i;
      if (/^job:/.test(i.id) && jobsOf(i.id).length === 0 && !/^new job/.test(i.how ?? '')) return i;
      const e = covered(i);
      if (!e) return i;
      const room = left.get(e.id);
      const waivedLanding = Math.min(i.perLanding, room.perLanding);
      const waivedDay = Math.min(i.perDay, room.perDay);
      room.perLanding -= waivedLanding;
      room.perDay -= waivedDay;
      return { ...i, perLanding: i.perLanding - waivedLanding, perDay: i.perDay - waivedDay };
    });
    const addedLanding = charged.reduce((a, i) => a + i.perLanding, 0);
    const addedDay = charged.reduce((a, i) => a + i.perDay, 0);
    const added = addedLanding > 0 || addedDay > 0;
    const exLanding = mine.reduce((a, e) => a + (e.perLanding ?? 0), 0);
    const exDay = mine.reduce((a, e) => a + (e.perDay ?? 0), 0);
    const usedLanding = m ? Math.max(0, m.perLanding - exLanding) : null;
    const usedDay = m ? Math.max(0, m.perDay - exDay) : null;
    const share = m ? Math.max(usedLanding / ceiling.perLanding, usedDay / ceiling.perDay) : null;
    const after = m ? Math.max((usedLanding + addedLanding) / ceiling.perLanding, (usedDay + addedDay) / ceiling.perDay) : null;
    const line = ev.state === 'complete' || trustEvidence ? ceilings.refuseShare : ceilings.warnShare;
    let status = 'ok';
    let why = unmeasured ? 'not measured; judged on this change\'s own cost' : m ? `${round1(usedLanding)}/${ceiling.perLanding} per landing, ${round1(usedDay)}/${ceiling.perDay} per day (${Math.round(100 * share)}%)` : 'not measured';
    if (mine.length) why += `, ${mine.map((e) => `${e.id} excepts ${round1(e.perLanding)}/landing${e.perLanding < e.claimed.perLanding ? ` (claims ${e.claimed.perLanding}, capped at what it covers)` : ''} to ${e.expires}`).join('; ')}`;
    if (ev.state !== 'complete') why += `; evidence ${ev.state}: ${ev.why}`;
    // A growth stop refuses any addition to its tier, waived by an exception or not (Rule E21).
    const raw = tierItems.some((i) => i.perLanding > 0 || i.perDay > 0);
    if (raw && stops[tier]) { status = 'refuse'; why += `; growth stopped: ${stops[tier]}`; }
    else if (added && ev.state === 'missing' && !unmeasured) { status = 'refuse'; why += '; headroom cannot be established, so added cost is refused'; }
    else if (added && after >= line) { status = 'refuse'; why += `; this change adds ${round1(addedLanding)}/landing ${round1(addedDay)}/day, reaching ${Math.round(100 * after)}%, at or over the ${Math.round(100 * line)}% line${line === ceilings.refuseShare ? '' : ' that partial or stale evidence sets'}`; }
    else if ((after ?? 0) >= ceilings.warnShare || (added && ev.state !== 'complete') || stops[tier]) { status = 'warn'; if (added) why += `; this change adds ${round1(addedLanding)}/landing ${round1(addedDay)}/day`; }
    tiers[tier] = { status, why, evidence: ev.state, line, share, after, used: m ? { perLanding: usedLanding, perDay: usedDay } : null, ceiling, addedLanding, addedDay, items: tierItems.map((i) => ({ ...i, exception: covered(i)?.id ?? null })) };
  }
  const order = { ok: 0, warn: 1, refuse: 2 };
  const status = Object.values(tiers).reduce((s, t) => (order[t.status] > order[s] ? t.status : s), 'ok');
  return { status, tiers, invalid };
}

/** Markdown lines for the capacity summary: one per tier, never one sum. */
export function summarizeTiers(result) {
  return [
    '#### Growth tiers (D7: each tier alone, no aggregate gate)',
    '',
    '| Tier | Verdict | Detail |',
    '|---|---|---|',
    ...TIERS.map((t) => `| ${t} | ${result.tiers[t].status.toUpperCase()} | ${result.tiers[t].why}${result.tiers[t].items.length ? `; adds ${result.tiers[t].items.map((i) => `\`${i.id}\` ${round1(i.perLanding)}/landing${i.perDay ? ` ${round1(i.perDay)}/day` : ''}${i.exception ? ` (exception ${i.exception})` : ''}`).join(', ')}` : ''} |`),
    ...(result.invalid.length ? ['', ...result.invalid.map((e) => `- Exception \`${e.id}\` covers nothing: ${e.problems.join('; ')}.`)] : []),
    '',
  ];
}

// ---------------------------------------------------------------------------------------------
// Indirect slowdown: complete post-landing evidence only, attributed to a landing range.

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };

/**
 * Find a sustained step up in a series of post-landing measurements, oldest first:
 * `[{ sha, at, complete, value }]`. Incomplete points are ignored, never read as zero or as
 * fast. A step needs `k` complete points on each side, the median after above the median before
 * by `threshold`, and EVERY point after above every point before, so one slow run is noise.
 */
export function detectSlowdown(series, { k = 3, threshold = 0.1 } = {}) {
  const usable = series.filter((p) => p.complete && Number.isFinite(p.value));
  // Points of different workloads are never compared: a full suite after a smaller one is not a slowdown.
  const groups = new Map();
  for (const p of usable) groups.set(p.workload ?? '', [...(groups.get(p.workload ?? '') ?? []), p]);
  for (const pts of groups.values()) {
    const found = slowdownIn(pts, k, threshold);
    if (found) return found;
  }
  return { found: false, ignored: series.length - usable.length };
}

function slowdownIn(pts, k, threshold) {
  for (let i = k; i + k <= pts.length; i++) {
    const prior = pts.slice(i - k, i).map((p) => p.value);
    const before = median(prior);
    const window = pts.slice(i, i + k);
    if (window.every((p) => p.value > Math.max(...prior)) && median(window.map((p) => p.value)) > before * (1 + threshold)) {
      const after = median(pts.slice(i).map((p) => p.value));
      return { found: true, before, after, ratio: after / before, runs: { before: i, after: pts.length - i }, range: { after: pts[i - 1].sha, through: pts[i].sha }, at: pts[i].at };
    }
  }
  return null;
}

/**
 * The tier measurement after an attributed slowdown: the estimate rises to what a landing costs
 * since then; the ceiling never moves. The week's average already holds the slow runs, so raising it
 * by the whole ratio would count them twice: runs of 100 (three) and 150 (seven) average 135, and
 * a landing now costs 150, not 202 (#1885).
 */
export function applySlowdown(measurement, tier, slowdown) {
  if (!slowdown?.found) return measurement;
  const t = measurement.tiers[tier];
  const { ratio, runs } = slowdown;
  const now = (t.perLanding * ratio * (runs.before + runs.after)) / (runs.before + runs.after * ratio);
  return { ...measurement, tiers: { ...measurement.tiers, [tier]: { ...t, perLanding: Math.max(t.perLanding, now), slowdown: { range: slowdown.range, ratio: slowdown.ratio } } } };
}

// ---------------------------------------------------------------------------------------------
// Clocks (ci01 section 4.3): observable starts, never reset.

/**
 * Whether a GitHub stamp falls in the hour its clock repeats: the first Sunday of November, 09:00 to
 * 10:00 UTC (US Pacific falls back at 09:00). On 2026-11-01 GitHub stamped what happened from 08:00
 * to 09:00 one hour late, so a stamp in that hour may be either (evidence/phase-ci14.md, section 2).
 */
export function inRepeatedHour(at) {
  const d = new Date(at);
  return d.getUTCMonth() === 10 && d.getUTCDay() === 0 && d.getUTCDate() <= 7 && d.getUTCHours() === 9;
}

const minutesBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 60_000;

/**
 * PR ready-to-merge. Starts at the first worker receipt with every worker gate green on a named
 * head; else the first `noacg/reviewed` stamp on any head (clipped to the PR's opening); else
 * unknown, never zero. Repairs, requeues and new heads change nothing about the start.
 */
export function prClock({ receipts = [], stamps = [], openedAt = null, mergedAt = null, closedAt = null, now }) {
  const green = receipts.filter((r) => r.gatesGreen && r.head).map((r) => r.at).sort();
  let start = green[0] ?? null;
  let source = start ? 'receipt' : null;
  if (!start) {
    const s = stamps.map((x) => (openedAt && x.at < openedAt ? openedAt : x.at)).sort();
    start = s[0] ?? null;
    source = start ? 'stamp' : 'unknown';
  }
  if (!start) return { start: null, source: 'unknown', state: mergedAt ? 'finished' : 'unfinished', minutes: null };
  if (mergedAt) return { start, source, state: 'finished', minutes: minutesBetween(start, mergedAt) };
  const end = closedAt ?? now;
  return { start, source, state: closedAt ? 'abandoned' : 'unfinished', minutes: minutesBetween(start, end) };
}

/** A phase: first ledger `build` to its final `pass`; failed, cancelled and open phases keep ageing. */
export function phaseClock({ events = [], now }) {
  const sorted = [...events].sort((a, b) => a.at.localeCompare(b.at));
  const start = sorted.find((e) => e.type === 'build')?.at ?? null;
  if (!start) return { start: null, source: 'unknown', state: 'unfinished', hours: null };
  const last = sorted.at(-1);
  if (last.type === 'pass') return { start, source: 'ledger', state: 'finished', hours: minutesBetween(start, last.at) / 60 };
  const closed = last.type === 'cancelled' || last.type === 'abandoned';
  return { start, source: 'ledger', state: closed ? 'abandoned' : 'unfinished', hours: minutesBetween(start, closed ? last.at : now) / 60 };
}

/** Queue to landing: the FIRST merge-queue entry, so a requeue never restarts it. */
export function queueClock({ queued = [], mergedAt = null, now }) {
  const start = [...queued].sort()[0] ?? null;
  if (!start) return { start: null, source: 'unknown', state: mergedAt ? 'finished' : 'unfinished', minutes: null };
  return { start, source: 'timeline', state: mergedAt ? 'finished' : 'unfinished', minutes: minutesBetween(start, mergedAt ?? now) };
}

/**
 * Phase items from a plan-run wave file (scripts/plan-run.mjs ledger lines
 * `- <time> phase <n> <event> [detail]`). A `stop` ends a phase unfinished (kept with its age); an
 * owner pause keeps ageing, because owner waits stay in gross time.
 */
export function phasesFromLedger(text) {
  const by = new Map();
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = /^- (\d{4}-\d{2}-\d{2}T\S+) phase (\S+) (\w+)/.exec(line.trim());
    if (!m) continue;
    const type = m[3] === 'stop' ? 'cancelled' : m[3];
    if (!by.has(m[2])) by.set(m[2], []);
    by.get(m[2]).push({ type, at: m[1] });
  }
  return [...by].map(([id, events]) => ({ id: `phase ${id}`, events }));
}

const ageOf = (clock) => clock.minutes ?? (clock.hours !== undefined && clock.hours !== null ? clock.hours * 60 : null);

/**
 * Per-item age alarms. ONE unfinished item over its ceiling is enough: no sample minimum.
 * Each alarm is an owned, dated action. `items` are `{ id, category: prReady|phase|queue, clock }`.
 */
export function ageAlarms(items, ceilings, now, owner = ceilings.owner) {
  const actions = [];
  for (const item of items) {
    if (item.clock.state !== 'unfinished') continue;
    const c = ceilings.timing[item.category];
    const limit = c.unit === 'hours' ? c.age * 60 : c.age;
    const age = ageOf(item.clock);
    if (age === null || age <= limit) continue;
    actions.push({ key: `age:${item.id}`, kind: 'age', subject: item.id, category: item.category, owner, due: addDays(now, 1), detail: `${item.category} ${item.id} unfinished for ${Math.round(age)} min, over its ${c.age} ${c.unit} ceiling (clock from ${item.clock.source} ${item.clock.start})` });
  }
  return actions;
}

const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] : null; };
const stats = (xs) => ({ n: xs.length, p50: pct(xs, 0.5), p90: pct(xs, 0.9), max: xs.length ? Math.max(...xs) : null });

/**
 * Pooled timing for one measure over the rolling window. `samples` are finished items,
 * `{ category, value, finishedAt }`, value in the measure's unit. The sample minimum is pooled
 * across categories, and every category stays in the result.
 */
export function pooledTiming(samples, measure, ceilings, now) {
  const c = ceilings.timing[measure];
  const from = Date.parse(now) - ceilings.timing.pooledWindowDays * DAY;
  const inWindow = samples.filter((s) => Date.parse(s.finishedAt) >= from && Date.parse(s.finishedAt) <= Date.parse(now));
  const byCategory = {};
  for (const s of inWindow) (byCategory[s.category] ??= []).push(s.value);
  const pooled = stats(inWindow.map((s) => s.value));
  const adequate = pooled.n >= ceilings.timing.pooledMinSamples;
  const above = adequate && (pooled.p50 > c.p50 || pooled.p90 > c.p90);
  return { measure, pooled, categories: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, stats(v)])), adequate, above, ceiling: { p50: c.p50, p90: c.p90 } };
}

/** Sustained: two consecutive adequately sampled weekly reports above the ceiling. */
export function sustained(previous, current) {
  return Boolean(previous?.adequate && previous.above && current.adequate && current.above);
}

// ---------------------------------------------------------------------------------------------
// Breaches: one bounded correction, then a growth stop for what the breach affects.

/**
 * Tiers whose growth a breach stops once its one correction has not fixed it. Only cost and
 * pre-merge latency breaches (every tier with pre-merge jobs) stop growth. The others stay owned, dated actions without a stop:
 * an item's age and a phase's latency are not caused by added capacity; a stale table, a missing
 * report and an invalid or expiring exception already refuse growth through the evidence and
 * exception rules. A breach that clears and comes back is a new breach with a fresh correction;
 * clearing needs a complete, in-bounds week, so that cannot be gamed by a thin week.
 */
export function affectedTiers(key) {
  const [kind, subject] = key.split(':');
  if (kind === 'cost') return [subject];
  if (kind === 'latency' && (subject === 'prReady' || subject === 'queue')) return ['offline', 'backend', 'graphics', 'overhead'];
  return [];
}

/**
 * Carry breaches from last week's report into this one. A new breach gets an owner, a dated
 * correction (one) and a remeasure date; a breach still present on that date stops growth in
 * its affected tiers; a breach measured back in bounds is cleared, and its stop with it.
 */
export function carryBreaches({ previous = [], current = [], today, owner, correctionDays = 7, confirmed = () => true }) {
  const prev = new Map(previous.map((b) => [b.key, b]));
  // A breach is cleared only by evidence that it is back in bounds. One this week's evidence
  // could not judge (a tier measured partially, a read that failed) stays as it was, stop included.
  const unconfirmed = previous.filter((b) => !current.some((c) => c.key === b.key) && !confirmed(b));
  current = [...current, ...unconfirmed.map((b) => ({ ...b, detail: `${b.detail} (not re-measured this week: kept until evidence clears it)` }))];
  const out = [];
  for (const b of current) {
    const was = prev.get(b.key);
    if (!was) { out.push({ ...b, owner: b.owner ?? owner, since: today, state: 'correcting', corrections: 1, due: b.due ?? addDays(today, correctionDays) }); continue; }
    const overdue = dayMs(today) >= dayMs(was.due);
    // The breach keeps its first date and its one correction, but follows the recorded owner:
    // an ownership change (#1951) reaches breaches already being carried.
    out.push({ ...b, owner: owner ?? was.owner, since: was.since, corrections: was.corrections, due: was.due, state: was.state === 'stopped' || overdue ? 'stopped' : 'correcting' });
  }
  const stops = {};
  for (const b of out) if (b.state === 'stopped') for (const t of affectedTiers(b.key)) stops[t] ??= `${b.key} since ${b.since}, one correction due ${b.due} did not bring it back in bounds`;
  const cleared = previous.filter((b) => !current.some((c) => c.key === b.key)).map((b) => b.key);
  return { breaches: out, stops, cleared };
}

/**
 * The reduction plan's due steps as owned actions (growth-ceilings.json `reductionPlan`): for
 * each tier and measure, the latest step whose date has come, while the line is still above its
 * target. Met on complete evidence, the action is to land the reviewed version that lowers the
 * line; not met, it is to bring the cost down or take the figure back to the owner. Raw measured
 * cost is judged, so an exception cannot meet a step. A step never moves a line or stops growth:
 * each lower line is its own reviewed version. Pure.
 */
export function planBreaches(ceilings, measurement, today) {
  const latest = new Map();
  for (const step of ceilings.reductionPlan?.steps ?? []) {
    if (dayMs(today) < dayMs(step.by)) continue;
    const key = `${step.tier}:${step.measure}`;
    if (!latest.has(key) || step.by > latest.get(key).by) latest.set(key, step);
  }
  const out = [];
  for (const step of latest.values()) {
    const line = ceilings.tiers?.[step.tier]?.[step.measure];
    if (Number.isFinite(line) && line <= step.target) continue;
    const measured = measurement?.tiers?.[step.tier]?.[step.measure];
    const shown = Number.isFinite(measured) ? `measured ${Math.round(measured * 10) / 10}` : 'not measured';
    // Met only on complete evidence: a partial week's lower bound under the target proves nothing.
    const what = planStepMet(step, measurement)
      ? `met: land the reviewed version that lowers the line from ${line} to ${step.target}`
      : `not met: bring the cost down (${step.work}), or take the figure back to the owner; the line stays at ${line}`;
    out.push({ key: `plan:${step.tier}:${step.measure}:${step.by}`, kind: 'plan', subject: step.tier, step, detail: `reduction step due ${step.by}: ${step.tier} ${step.measure} ${shown}, target ${step.target}, ${what} (owner ${ceilings.reductionPlan.owner})` });
  }
  return out;
}

/** Whether a due plan step is now met by complete evidence. Pure. */
export function planStepMet(step, measurement) {
  const t = measurement?.tiers?.[step.tier];
  return t?.evidence === 'complete' && Number.isFinite(t?.[step.measure]) && t[step.measure] <= step.target;
}

/** The week's whole cost over the account's daily envelope: an owned, dated action, never a growth stop. */
export function envelopeBreach(aggregate, ceilings) {
  const line = ceilings.envelopeRunnerMinutesPerDay;
  return aggregate.perDay > line ? [{ key: 'envelope:aggregate', kind: 'envelope', subject: 'aggregate', detail: `all tiers together used ${Math.round(aggregate.perDay)} runner-minutes a day, over the ${line} envelope` }] : [];
}

/** Cost breaches: a tier whose measured cost, net of active exceptions, is over its ceiling. */
export function costBreaches(assessment) {
  return TIERS.filter((t) => (assessment.tiers[t].share ?? 0) > 1).map((t) => ({ key: `cost:${t}`, kind: 'cost', subject: t, detail: `${t} at ${Math.round(100 * assessment.tiers[t].share)}% of its ceiling: ${assessment.tiers[t].why}` }));
}

// ---------------------------------------------------------------------------------------------
// Test admission (D7): cheapest faithful layer, named contract, overlap, cost and owner.

export const LAYERS = ['node', 'browser', 'journey', 'backend'];

/**
 * Admit a new case or refuse it with reasons. `record` names what it proves; `assessment` is
 * assessTiers over the case's priced cost, so admission and the tier gate cannot disagree.
 */
export function admit(record, assessment) {
  const reasons = [];
  for (const f of ['case', 'contract', 'failure', 'overlap', 'layer', 'cadence', 'owner', 'tier']) if (!record[f]) reasons.push(`names no ${f}`);
  if (record.layer && !LAYERS.includes(record.layer)) reasons.push(`unknown layer ${record.layer}`);
  if (record.layer && record.layer !== 'node' && !record.whyNotCheaper) reasons.push('says nothing about why a cheaper layer cannot prove it');
  if (record.layer === 'backend' && !['persistence', 'permissions', 'concurrency'].includes(record.needs)) reasons.push('a backend case must need persistence, permissions or concurrency');
  if (record.layer === 'journey' && !record.extends && !record.newJourney) reasons.push('a journey case extends a maintained journey or says why a new one is needed');
  if (!(record.costPerLanding >= 0)) reasons.push('names no incremental cost');
  const tier = assessment?.tiers?.[record.tier];
  if (tier?.status === 'refuse') reasons.push(`the ${record.tier} tier refuses its cost: ${tier.why}`);
  return { admitted: reasons.length === 0, reasons };
}

// ---------------------------------------------------------------------------------------------
// The weekly report's text.

/**
 * The quarantine coverage gaps the weekly report counts (cicd-improvement ci07, Rule Q2, AC-4/AC-8):
 * every open incident with its severity and repair date. `'unread'` when the store could not be
 * read, never "none". Absent (an older report) prints nothing.
 */
export function quarantineLines(q) {
  if (q === undefined || q === null) return [];
  if (q === 'unread') return ['Quarantine coverage gaps: UNREAD - the quarantine store could not be read, so open incidents are unknown.', ''];
  if (q.length === 0) return ['Quarantine coverage gaps: none open.', ''];
  return [
    `Quarantine coverage gaps: ${q.length} open incident(s), ${q.filter((i) => i.severity === 'critical').length} critical, ${q.filter((i) => i.overdue).length} overdue. Each blocks affected narrowing and expansion until it is back in the blocking gate.`,
    ...q.map((i) => `- \`${i.spec}\` (${i.severity}, since ${i.since}, repair due ${i.due}${i.overdue ? ', OVERDUE' : ''}): ${i.gap}. Owner ${i.owner}.`),
    '',
  ];
}

/** Markdown for the weekly report: tiers, the aggregate line, freshness, exceptions, timing, actions. */
export function weeklyMarkdown(r) {
  const fmt = (x) => (x === null || x === undefined ? 'n/a' : round1(x));
  const lines = [
    `## Growth controls, week to ${r.measurement.windowEnd}`,
    '',
    `Owner: ${r.owner}. Landings in the window: ${r.measurement.landings ?? 'unknown'}. Collection: ${r.collection ?? 'n/a'}.`,
    '',
    '| Tier | Per landing | Ceiling | Per day | Ceiling | Evidence | Verdict |',
    '|---|---:|---:|---:|---:|---|---|',
    ...TIERS.map((t) => { const m = r.measurement.tiers[t] ?? {}; const c = r.ceilings.tiers[t]; const a = r.assessment.tiers[t]; return `| ${t} | ${fmt(m.perLanding)} | ${c.perLanding} | ${fmt(m.perDay)} | ${c.perDay} | ${a.evidence} | ${a.status}${m.slowdown ? `, slowdown x${m.slowdown.ratio.toFixed(2)} after ${m.slowdown.range.after.slice(0, 8)} through ${m.slowdown.range.through.slice(0, 8)}` : ''} |`; }),
    '',
    `Aggregate (a report line, not a gate): ${fmt(r.aggregate.perDay)} runner-minutes a day of the ${r.ceilings.envelopeRunnerMinutesPerDay} envelope (${fmt(100 * r.aggregate.perDay / r.ceilings.envelopeRunnerMinutesPerDay)}%); allocated at this workload ${fmt(r.aggregate.allocatedPerDay)}.`,
    '',
    `Durations table: ${r.table.reason}${r.table.stale ? ' - OVERDUE REFRESH' : ''}.`,
    '',
    ...(r.exceptions.length ? ['Exceptions:', ...r.exceptions.map((e) => `- \`${e.id}\` (${e.tier}, ${e.covers.join(', ')}): ${e.state}${e.state === 'active' ? `, expires ${e.expires}${e.soon ? ' - EXPIRES WITHIN A WEEK' : ''}` : ''}${e.problems ? `: ${e.problems.join('; ')}` : ''}; repayment ${e.repayment ?? 'none'}`), ''] : []),
    ...r.timing.map((t) => `Timing ${t.measure}: ${t.pooled.n} samples pooled (need ${r.ceilings.timing.pooledMinSamples}${t.adequate ? '' : ', descriptive only'}), p50 ${fmt(t.pooled.p50)}, p90 ${fmt(t.pooled.p90)}, max ${fmt(t.pooled.max)} against p50 ${t.ceiling.p50}/p90 ${t.ceiling.p90}${t.sustained ? ' - SUSTAINED BREACH' : ''}. Categories: ${Object.entries(t.categories).map(([k, v]) => `${k} n=${v.n} p50 ${fmt(v.p50)}`).join(', ') || 'none'}.`),
    '',
    ...(r.unknownClocks?.length ? [`Unknown clock starts (reported, never zero): ${r.unknownClocks.join(', ')}.`, ''] : []),
    ...quarantineLines(r.quarantine),
    r.breaches.length ? '### Actions' : '### Actions: none',
    ...r.breaches.map((b) => `- **${b.key}** (${b.state}): ${b.detail}. Owner ${b.owner}; ${b.state === 'stopped' ? `growth stopped in ${affectedTiers(b.key).join(', ') || 'nothing (item-level)'} until measured back in bounds` : `correction due ${b.due}`}.`),
    '',
  ];
  return lines.join('\n');
}
