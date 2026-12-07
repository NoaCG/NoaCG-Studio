// gate: factory
// needs: browser
// guards: src/components/editorFoundation/session.ts, src/components/editorFoundation/operations.ts, scripts/editor-undo-walk.mjs
//
// Feature: editor undo and redo over a sequence of layer edits.
// Rule: undoing a walk of up to 25 edits restores each saved graphic in turn, back to the first;
//   redoing restores each edited one (scripts/editor-undo-walk.mjs states every check).
// Checks: this walk (the session against a stand-in store); the same walk on the real store in
//   e2e/editor-commands.spec.ts; single edits, one undo and one redo, in e2e/editor-*.spec.ts.
// Evidence: "N walks, 0 failing"; a failure prints its seed and the shortest failing steps.
// Replay: UNDO_SEED=<seed> UNDO_STEPS=<steps> node --test scripts/editor-undo-walk.test.mjs
// Not covered: what the canvas renders; groups, steps, keys, paths, folders, images; the
//   30-step history cap.
//
// The layer edits parse html with `DOMParser`, so the bundled modules run in one blank Chromium
// page (the catalog-line-gate.test.mjs pattern). The store here is a stand-in with
// templateStore's history rules: a snapshot per apply, at most 30, redo cleared by an edit.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { wizardBrowserScript } from './wizard-load.mjs';
import { runUndoWalks, describeUndoWalks } from './editor-undo-walk.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (relative) => path.join(projectRoot, 'src', relative).replaceAll('\\', '/');
const only = process.env.UNDO_SEED ? Number(process.env.UNDO_SEED) : undefined;
const options = { seeds: 200, steps: Number(process.env.UNDO_STEPS ?? 25), only };

test('undo and redo restore every saved graphic over 200 random walks of layer edits', async () => {
  const scripts = await Promise.all([
    browserScript('components/editorFoundation/session.ts', 'NOACG_SESSION'),
    browserScript('components/editorFoundation/timelineView.ts', 'NOACG_TIMELINE'),
  ]);
  const fixture = JSON.parse(readFileSync(path.join(projectRoot, 'docs/research/editor-r1-foundation/fixture-catalog.json'), 'utf8'));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    for (const content of scripts) await page.addScriptTag({ content });
    await page.addScriptTag({ content: `window.runUndoWalks = ${runUndoWalks.toString()};` });
    const result = await page.evaluate(({ fixture, options }) => {
      // A blank page is not a secure context, so it has no randomUUID for the session's own id.
      if (!crypto.randomUUID) { let n = 0; crypto.randomUUID = () => `session-${n += 1}`; }
      const { EditorSession } = window.NOACG_SESSION, { readTimeline } = window.NOACG_TIMELINE;
      return window.runUndoWalks(() => {
        let source = structuredClone(fixture), view = { selectedParts: [], time: 0, sampleData: {} }, history = [], future = [];
        const session = new EditorSession('undo-walk', {
          read: () => source, view: () => view, restore: (next) => { view = next; }, subscribe: () => () => {},
          apply: (next) => { history = [...history, source].slice(-30); future = []; source = next; },
          undo: () => { if (history.length) { future.push(source); source = history.pop(); } },
          redo: () => { if (future.length) { history.push(source); source = future.pop(); } },
        });
        return { session, readTimeline, storeDepth: () => history.length };
      }, options);
    }, { fixture, options });
    console.log(`${result.walks} walks, ${result.failing.length} failing: ${result.edits} edits (${Object.entries(result.kinds).map(([k, n]) => `${k} ${n}`).join(', ')}), ${result.refused} refused, ${result.unchanged} unchanged`);
    assert.equal(result.failing.length, 0, describeUndoWalks(result, (f) => `UNDO_SEED=${f.seed} UNDO_STEPS=${f.steps} node --test scripts/editor-undo-walk.test.mjs`));
    // A walk that edits nothing proves nothing: every kind of edit must have been applied.
    if (only === undefined) for (const kind of ['layer.create', 'layer.duplicate', 'layer.delete', 'base.set', 'layer.rename', 'layer.visibility', 'layer.reorder', 'text.set']) assert.ok(result.kinds[kind] > 50, `${kind} was applied ${result.kinds[kind] ?? 0} times`);
  } finally {
    await browser.close();
  }
});

function browserScript(relative, globalName) { return wizardBrowserScript(src(relative), globalName); }
