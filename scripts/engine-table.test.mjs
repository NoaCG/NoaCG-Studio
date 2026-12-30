// guards: src/validation/engineSupport.ts, docs/PLAYOUT_COMPATIBILITY.md
//
// The playout engine list in code is the source of truth, and docs/PLAYOUT_COMPATIBILITY.md §1
// carries a copy for operators. These keep the two from drifting: every engine in code has its
// row with the same Chromium, the table has no row the code lacks, and the code's list stays
// oldest first, which is the order a report reads in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function load(entry) {
  const bundle = await rolldown({ input: path.join(root, entry), platform: 'neutral', logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  return import(`data:text/javascript;base64,${Buffer.from(output[0].code, 'utf8').toString('base64')}`);
}

const { PLAYOUT_ENGINES, SUPPORTED_FLOOR } = await load('src/validation/engineSupport.ts');
const doc = fs.readFileSync(path.join(root, 'docs/PLAYOUT_COMPATIBILITY.md'), 'utf8');

/** The rows of the first table under "Playout system | Engine", as { label, chromium }. */
function docRows() {
  const lines = doc.split('\n');
  const start = lines.findIndex((l) => /^\|\s*Playout system\s*\|\s*Engine\s*\|/.test(l));
  assert.ok(start >= 0, 'the engine table is missing from PLAYOUT_COMPATIBILITY.md');
  const rows = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break;
    const [label, engine] = line.split('|').slice(1, 3).map((c) => c.replace(/\*\*/g, '').replace(/\(.*?\)/g, '').trim());
    const m = /Chromium (\d+)/.exec(engine);
    rows.push({ label, chromium: m ? Number(m[1]) : null });
  }
  return rows;
}

test('every engine in code has its row in the compatibility table, with the same Chromium', () => {
  const rows = docRows();
  for (const engine of PLAYOUT_ENGINES.filter((e) => e.chromium !== null)) {
    const row = rows.find((r) => r.label === engine.label);
    assert.ok(row, `PLAYOUT_COMPATIBILITY.md has no row for ${engine.label}`);
    assert.equal(row.chromium, engine.chromium, `${engine.label}: the table says ${row.chromium}, the code ${engine.chromium}`);
  }
  for (const row of rows.filter((r) => r.chromium !== null)) {
    assert.ok(PLAYOUT_ENGINES.some((e) => e.label === row.label), `the table's ${row.label} is not in PLAYOUT_ENGINES`);
  }
});

test('the engines run oldest first, with the floor among them', () => {
  const versions = PLAYOUT_ENGINES.filter((e) => e.chromium !== null).map((e) => e.chromium);
  assert.deepEqual(versions, [...versions].sort((a, b) => a - b));
  assert.ok(versions.includes(SUPPORTED_FLOOR));
  assert.equal(PLAYOUT_ENGINES.at(-1).chromium, null, 'the current browser row stays last');
});

test('vMix 30 has its own row, apart from the older vMix versions', () => {
  assert.equal(PLAYOUT_ENGINES.find((e) => e.id === 'vmix')?.label, 'vMix 27 to 29');
  assert.equal(PLAYOUT_ENGINES.find((e) => e.id === 'vmix-30')?.chromium, 152);
});

test('OBS 33 is listed at Chromium 150', () => {
  assert.equal(PLAYOUT_ENGINES.find((e) => e.id === 'obs-33')?.chromium, 150);
});
