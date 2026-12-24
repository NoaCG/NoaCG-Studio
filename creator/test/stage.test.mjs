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
