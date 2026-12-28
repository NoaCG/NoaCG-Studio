// guards: src/blocks/templateInsert.ts, src/templates/shared/stageFit.ts, src/templates/shared/keepWords.ts
// Every staged catalog design carries the stage-fit runtime outside its animation region, and the
// designs that keep a name's words whole carry the keep-words runtime beside it.
// "Add template graphic" treats that runtime as shared scaffold only when each of its
// functions is on SCAFFOLD_FUNCTIONS; a missing name disables every staged design's card.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './lib/tsResolve.mjs';

const { stageFitRuntimeJs } = await import('../src/templates/shared/stageFit.ts');
const { keepWordsFitJs } = await import('../src/templates/shared/keepWords.ts');

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('every shared fit runtime function is allowed as insert scaffold', () => {
  // The emitted code, read as the insert reads it (outsideRegionFunctions): a named function inside a
  // call counts too.
  const functionsOf = (js) => [...js.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]);
  const stage = functionsOf(stageFitRuntimeJs('board'));
  const words = functionsOf(keepWordsFitJs('.board-name'));
  assert.ok(stage.length > 5, 'found the stage-fit runtime functions');
  assert.ok(words.length > 2, 'found the keep-words runtime functions');
  const runtime = [...stage, ...words];
  const insert = read('../src/blocks/templateInsert.ts');
  const set = insert.match(/const SCAFFOLD_FUNCTIONS = new Set\(\[([\s\S]*?)\]\)/);
  assert.ok(set, 'found SCAFFOLD_FUNCTIONS');
  const allowed = new Set([...set[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
  assert.deepEqual(runtime.filter((n) => !allowed.has(n)), []);
});
