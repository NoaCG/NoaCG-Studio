import test from 'node:test';
import assert from 'node:assert/strict';
import { describeFreeze, readSamples } from './e2e-trace-freeze.mjs';

const ROOT_NODE = { id: 1, callFrame: { functionName: '(root)' } };
const chunk = (pid, nodes, samples, lines) => ({ name: 'ProfileChunk', pid, id: '0x1', args: { data: { cpuProfile: { nodes, samples }, lines } } });

// Two processes number their nodes alike, and a later chunk names a parent from an earlier one.
const EVENTS = [
  { name: 'Profile', pid: 7, id: '0x1', args: {} },
  chunk(7, [ROOT_NODE, { id: 2, parent: 1, callFrame: { functionName: 'outer', url: 'about:srcdoc', lineNumber: 2, columnNumber: 14 } }], [1]),
  chunk(7, [{ id: 3, parent: 2, callFrame: { functionName: '', url: 'about:srcdoc', lineNumber: 4, columnNumber: 0 } }], [3, 3, 3], [9, 7, 9]),
  chunk(8, [ROOT_NODE, { id: 2, parent: 1, callFrame: { functionName: 'elsewhere' } }, { id: 3, parent: 1, callFrame: { functionName: '(program)' } }, { id: 4, parent: 1, callFrame: { functionName: '(garbage collector)' } }], [2, 3, 3, 4, 3]),
];

/** A browser that hands over `events` when sampling ends. */
const browserWith = (events) => ({
  async newBrowserCDPSession() {
    const on = {};
    return {
      on: (name, fn) => { on[name] = fn; },
      once: (name, fn) => { on[name] = fn; },
      async send(method) {
        if (method !== 'Tracing.end') return;
        on['Tracing.dataCollected']({ value: events });
        on['Tracing.tracingComplete']();
      },
      detach: async () => {},
    };
  },
});

test('the stacks come most seen first, each with its own process, its callers and its line', () => {
  const { unnamed, stacks } = readSamples(EVENTS);
  assert.deepEqual(stacks.map(({ share, frames }) => [Math.round(share * 90), frames.map((f) => `${f.name} ${f.url}:${f.line}:${f.column} ${f.at}`)]), [
    [30, ['(anonymous) about:srcdoc:5:1 9', 'outer about:srcdoc:3:15 undefined']],
    [10, ['elsewhere :1:1 undefined']],
  ]);
  assert.equal(Math.round(unnamed * 90), 30);
});

test('a frozen page is described by what it was running, and what could not be named is said', async () => {
  assert.equal(await describeFreeze(browserWith(EVENTS), '/nowhere', 'http://127.0.0.1/app'), [
    'The page at http://127.0.0.1/app stopped answering. What it was running:',
    '  33% of the time:',
    '    (anonymous) (about:srcdoc:5:1, at line 9)',
    '    outer (about:srcdoc:3:15)',
    '  11% of the time:',
    '    elsewhere (inline script:1:1)',
    '  33% of the time: nothing Chrome could name (its own work, or a tight loop)',
  ].join('\n'));
});

test('a page that runs nothing, or a browser that refuses, is said so and never throws', async () => {
  assert.match(await describeFreeze(browserWith([]), '/nowhere', 'x'), /It was running no script\.$/);
  const refusing = { newBrowserCDPSession: async () => { throw new Error('gone\nmore'); } };
  assert.match(await describeFreeze(refusing, '/nowhere', 'x'), /It could not be sampled: gone$/);
});
