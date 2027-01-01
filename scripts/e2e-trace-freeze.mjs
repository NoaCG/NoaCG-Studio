// WHAT A FROZEN PAGE WAS RUNNING, for the trace fixture (e2e/_trace.ts).
//
// A page whose script never ends answers nothing: not the test, not a debugger attached late. Twice
// a browser test ended that way in CI (#5433) and its recording said only that the page had stopped.
// Chrome can sample a page's script from outside the page, so when one does not hand over its
// coverage the fixture samples it here, and the log names the functions it was in.
//
// An ordinary run pays for `readyToSample` alone: one start and stop per browser, about 40 ms. It is
// needed because a page joins the browser's first sampling only while it still answers.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { sourcesOf } from './e2e-build-sources.mjs';

const SAMPLE_MS = 1_500;
/** What an answer from the browser may take before sampling is given up. */
const ANSWER_MS = 5_000;

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref(); });
const inTime = (promise) => Promise.race([promise, wait(ANSWER_MS).then(() => { throw new Error('the browser did not answer'); })]);

/** Sample every page of the browser for `ms`, and answer the browser's trace events. */
async function sample(browser, ms) {
  const session = await inTime(browser.newBrowserCDPSession());
  try {
    const events = [];
    session.on('Tracing.dataCollected', ({ value }) => events.push(...value));
    const complete = new Promise((resolve) => { session.once('Tracing.tracingComplete', resolve); });
    await inTime(session.send('Tracing.start', {
      transferMode: 'ReportEvents',
      traceConfig: { includedCategories: ['disabled-by-default-v8.cpu_profiler'], excludedCategories: ['*'] },
    }));
    if (ms) await wait(ms);
    await inTime(session.send('Tracing.end'));
    await inTime(complete);
    return events;
  } finally {
    session.detach().catch(() => {});
  }
}

const ready = new WeakSet();

/** Once per browser, while its page still answers. Never throws: it only serves a diagnosis. */
export async function readyToSample(browser) {
  if (!browser || ready.has(browser)) return;
  ready.add(browser);
  await sample(browser, 0).catch(() => {});
}

/** The profiler's own entries, such as (root) and (garbage collector). */
const NOT_SCRIPT = /^\(.*\)$/;

/**
 * What the samples saw: `stacks`, most often seen first, each with its share of all samples and its
 * frames innermost first (`line` and `column` are where the function begins; the innermost has the
 * line it was mostly `at`), and `unnamed`, the share spent where Chrome could name no function: the
 * browser's own work, or a tight loop it compiled while the loop ran. Pure.
 * @returns {{ unnamed: number, stacks: { share: number, frames: { name: string, url: string, line: number, column: number, at?: number }[] }[] }}
 */
export function readSamples(events, limit = 3) {
  const nodes = new Map();
  const seen = new Map();
  let total = 0;
  for (const event of events) {
    if (event.name !== 'ProfileChunk') continue;
    const { cpuProfile = {}, lines = [] } = event.args?.data ?? {};
    const key = (id) => `${event.pid}:${event.id}:${id}`;
    for (const node of cpuProfile.nodes ?? []) nodes.set(key(node.id), { frame: node.callFrame, parent: node.parent === undefined ? null : key(node.parent) });
    for (const [i, id] of (cpuProfile.samples ?? []).entries()) {
      total += 1;
      const hit = seen.get(key(id)) ?? { count: 0, lines: new Map() };
      hit.count += 1;
      if (lines[i]) hit.lines.set(lines[i], (hit.lines.get(lines[i]) ?? 0) + 1);
      seen.set(key(id), hit);
    }
  }
  let unnamed = 0;
  const stacks = [];
  for (const [id, hit] of [...seen].sort((a, b) => b[1].count - a[1].count)) {
    const share = hit.count / total;
    if (nodes.get(id)?.frame.functionName === '(program)') unnamed += share;
    const frames = [];
    for (let node = nodes.get(id); node; node = nodes.get(node.parent)) {
      const { functionName, url = '', lineNumber = 0, columnNumber = 0 } = node.frame;
      if (!NOT_SCRIPT.test(functionName)) frames.push({ name: functionName || '(anonymous)', url, line: lineNumber + 1, column: columnNumber + 1 });
    }
    if (frames.length === 0) continue;
    const at = [...hit.lines].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (at) frames[0].at = at;
    stacks.push({ share, frames });
  }
  return { unnamed, stacks: stacks.slice(0, limit) };
}

/** The source file of a frame in a chunk of the e2e build, or nothing when it is not one. */
function sourceOf(root, { url, line, column }) {
  const chunk = /^https?:\/\/[^/]+\/(assets\/[^?#]+\.js)/.exec(url)?.[1];
  if (!chunk) return '';
  try {
    const before = readFileSync(path.join(root, 'dist-e2e', chunk), 'utf8').split('\n').slice(0, line - 1);
    const offset = before.reduce((sum, text) => sum + text.length + 1, 0) + column - 1;
    return sourcesOf(root, 'dist-e2e', chunk, [offset])[0] ?? '';
  } catch {
    return '';
  }
}

/** Sample a page that does not answer and say what it was running. Never throws. */
export async function describeFreeze(browser, root, pageUrl) {
  const head = `The page at ${pageUrl} stopped answering.`;
  try {
    const { unnamed, stacks } = readSamples(await sample(browser, SAMPLE_MS));
    const percent = (share) => `${Math.round(share * 100)}% of the time`;
    const said = stacks.flatMap(({ share, frames }) => [
      `  ${percent(share)}:`,
      ...frames.map((frame) => {
        const source = sourceOf(root, frame);
        const at = frame.at && frame.at !== frame.line ? `, at line ${frame.at}` : '';
        return `    ${frame.name} (${source ? `${source}, ` : ''}${frame.url || 'inline script'}:${frame.line}:${frame.column}${at})`;
      }),
    ]);
    if (unnamed >= 0.01) said.push(`  ${percent(unnamed)}: nothing Chrome could name (its own work, or a tight loop)`);
    return said.length ? [`${head} What it was running:`, ...said].join('\n') : `${head} It was running no script.`;
  } catch (e) {
    return `${head} It could not be sampled: ${String(e?.message ?? e).split('\n')[0]}`;
  }
}
