// needs: browser
// guards: scripts/frame-paint.mjs, src/ai/spike/spacingCheck.ts, src/ai/spike/brand.ts, src/validation/surface.ts, src/validation/runtimeBench.ts
//
// A catalog sweep must not read a blank frame as a clean design (issue #840). Pinned here, in a
// real engine because the count reads computed style and layout: which frames count as blank, and
// that one blank frame among painted ones fails the run and is named.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';
import { definePaintCounter, everyFramePainted } from './frame-paint.mjs';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** Body markup, and whether a viewer sees anything in it. */
const FRAMES = {
  text: ['<p>Ana Example</p>', true],
  panel: ['<div style="width:300px;height:80px;background:#e33"></div>', true],
  picture: [`<img style="width:80px;height:80px" src="${PNG}">`, true],
  empty: ['', false],
  // What a design is when play() never ran: laid out in full, its root still transparent.
  notPlayed: ['<div style="opacity:0"><p>Ana Example</p></div>', false],
  offFrame: ['<p style="position:absolute;left:-900px;width:300px">Ana Example</p>', false],
  emptyWrappers: ['<div style="width:300px;height:80px"><div></div></div>', false],
  missingPicture: ['<img style="width:80px;height:80px">', false],
};

test('a frame counts as painted only when a viewer sees something in it', async () => {
  const drawn = await withBundledPage([
    { entry: fileURLToPath(new URL('../src/ai/spike/spacingCheck.ts', import.meta.url)), globalName: 'NOACG_SPACING' },
    { entry: fileURLToPath(new URL('../src/validation/runtimeBench.ts', import.meta.url)), globalName: 'NOACG_BENCH' },
  ], async (page) => {
    await page.evaluate(() => {
      window.__paintParts = { collectPainted: window.NOACG_SPACING.collectPainted, isVisible: window.NOACG_BENCH.isVisible };
    });
    await page.evaluate(definePaintCounter);
    return page.evaluate(async (frames) => {
      const out = {};
      for (const [name, [body]] of Object.entries(frames)) {
        const frame = document.createElement('iframe');
        frame.style.cssText = 'position:fixed;left:-5000px;top:0;width:1920px;height:1080px;border:0';
        await new Promise((resolve) => {
          frame.onload = resolve;
          frame.srcdoc = `<!doctype html><body>${body}</body>`;
          document.body.appendChild(frame);
        });
        out[name] = window.__paintedIn(frame.contentWindow);
      }
      return out;
    }, FRAMES);
  });
  for (const [name, [, seen]] of Object.entries(FRAMES)) {
    assert.equal(drawn[name] > 0, seen, `${name}: counted ${drawn[name]} painted elements`);
  }
});

test('one blank frame fails the run and is named, whatever the others painted', (t) => {
  const lines = [];
  t.mock.method(console, 'error', (line) => lines.push(line));
  const before = process.exitCode;
  t.after(() => { process.exitCode = before; });

  everyFramePainted([{ id: 'lt01', drawn: 4 }, { id: 'lt02', drawn: 1 }]);
  assert.equal(process.exitCode, before);

  assert.throws(
    () => everyFramePainted([{ id: 'lt01', drawn: 40 }, { id: 'sb01', drawn: 0 }, { id: 'sb02', err: 'create threw' }]),
    /2 of 3 frames painted nothing/,
  );
  assert.equal(process.exitCode, 1);
  assert.match(lines.join('\n'), /sb01/);
  assert.match(lines.join('\n'), /sb02 - create threw/);
  assert.doesNotMatch(lines.join('\n'), /lt01/);
});

test('a transition that has cleared the frame is reported, not failed, and only a transition', (t) => {
  const lines = [];
  t.mock.method(console, 'log', (line) => lines.push(line));
  t.mock.method(console, 'error', () => {});
  const before = process.exitCode;
  t.after(() => { process.exitCode = before; });

  everyFramePainted([{ id: 'lt01', cat: 'lower-third', drawn: 4 }, { id: 'tr01', cat: 'transition', drawn: 0 }]);
  assert.match(lines.join('\n'), /Not measured: 1 transition.*tr01/);
  // `--only tr01`: nothing but a transition in the run, and it is still not a failure.
  everyFramePainted([{ id: 'tr01', cat: 'transition', drawn: 0 }]);
  assert.equal(process.exitCode, before);

  assert.throws(() => everyFramePainted([{ id: 'tr02', cat: 'transition', drawn: 0, err: 'create threw' }]), /1 of 1/);
  assert.throws(() => everyFramePainted([{ id: 'sb01', cat: 'scoreboard', drawn: 0 }]), /1 of 1/);
});

test('a run with no frames at all has not passed', (t) => {
  const before = process.exitCode;
  t.after(() => { process.exitCode = before; });
  assert.throws(() => everyFramePainted([]), /MEASURED NOTHING/);
});
