import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BATCH, BATCHES, deleteUnusedFiles, type UnusedFilesDb } from './unusedFiles.js';

const names = (n: number) => Array.from({ length: n }, (_, i) => `u/${i}`);

/** Storage holding `stored`, all of it due. `keeps` names the files a removal leaves behind. */
function fake(stored: string[], { keeps = [] as string[], refuses = '' } = {}) {
  const left = new Set(stored);
  const calls = { due: 0, removed: [] as string[][], buckets: [] as string[] };
  const db: UnusedFilesDb = {
    rpc: async (_name, { p_limit }) => {
      calls.due++;
      return refuses ? { data: null, error: { message: refuses } } : { data: [...left].slice(0, p_limit), error: null };
    },
    storage: {
      from: (bucket) => {
        calls.buckets.push(bucket);
        return {
          remove: async (batch) => {
            calls.removed.push(batch);
            const gone = batch.filter((n) => !keeps.includes(n));
            for (const n of gone) left.delete(n);
            return { data: gone, error: null };
          },
        };
      },
    },
  };
  return { db, left, calls };
}

test('the files the database lists are removed, and it is asked again before each batch', async () => {
  const f = fake(names(BATCH + 5));
  assert.equal(await deleteUnusedFiles(f.db), BATCH + 5);
  assert.equal(f.left.size, 0);
  assert.equal(f.calls.due, 3);
  assert.deepEqual([...new Set(f.calls.buckets)], ['user-assets']);
});

test('nothing due removes nothing', async () => {
  const f = fake([]);
  assert.equal(await deleteUnusedFiles(f.db), 0);
  assert.equal(f.calls.removed.length, 0);
});

test('a night stops at its limit', async () => {
  const f = fake(names(BATCH * BATCHES + 1));
  assert.equal(await deleteUnusedFiles(f.db), BATCH * BATCHES);
  assert.equal(f.left.size, 1);
});

test('files storage keeps are not asked for again the same night', async () => {
  const f = fake(names(3), { keeps: ['u/1'] });
  assert.equal(await deleteUnusedFiles(f.db), 2);
  assert.equal(f.calls.due, 1);
});

test('a refusal by the database removes nothing', async () => {
  const f = fake(names(3), { refuses: 'no such function' });
  await assert.rejects(deleteUnusedFiles(f.db), /no such function/);
  assert.equal(f.calls.removed.length, 0);
});
