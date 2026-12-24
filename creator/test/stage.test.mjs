// The previews of a project, where one look that fails does not end the looks after it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Stage } from '../src/stage.mjs';

test('one look that goes wrong does not stop the ones after it', async (t) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-stage-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true, maxRetries: 5 }));
  let fail = true;
  const stage = new Stage({ project, embedIn: 'http://127.0.0.1:1', state: project, onChange: () => {} });
  await assert.rejects(stage.follow({ *[Symbol.iterator]() { if (fail) throw new Error('EPERM'); }, filter: () => [] }), /EPERM/);
  fail = false;
  await stage.follow([]);
  await stage.close();
});

test('a folder that cannot be shown is named with the reason, until it can', async (t) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-stage-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true, maxRetries: 5 }));
  const put = (name) => { fs.mkdirSync(path.join(project, 'clock'), { recursive: true }); fs.writeFileSync(path.join(project, 'clock', name), '<title>Clock</title>'); };
  put('one.html');
  put('two.html');
  let changes = 0;
  const stage = new Stage({ project, embedIn: 'http://127.0.0.1:1', state: path.join(project, '.state'), onChange: () => { changes += 1; } });
  t.after(() => stage.close());
  await stage.follow(['clock']);
  assert.deepEqual([stage.graphics, stage.failed.map(({ name }) => name), changes], [[], ['clock'], 1]);
  assert.match(stage.failed[0].why, /\w/);
  await stage.follow(['clock']);
  assert.equal(changes, 1, 'the same fault is told once');
  fs.rmSync(path.join(project, 'clock', 'two.html'));
  await stage.follow(['clock']);
  assert.deepEqual([stage.graphics.length, stage.failed], [1, []]);
});
