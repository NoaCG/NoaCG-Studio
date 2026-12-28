// The previews of a project, where one look that fails does not end the looks after it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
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

test('a page that is only being written gives its graphic no other name', async (t) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-stage-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true, maxRetries: 5 }));
  const page = path.join(project, 'back-soon', 'back-soon.html');
  fs.mkdirSync(path.dirname(page));
  fs.writeFileSync(page, '');
  const titles = new Set();
  const stage = new Stage({ project, embedIn: 'http://127.0.0.1:1', state: path.join(project, '.state'), onChange: () => { for (const { title } of stage.graphics) titles.add(title); } });
  t.after(() => stage.close());
  await stage.follow(['back-soon']);
  assert.deepEqual([stage.graphics, stage.failed.map(({ name }) => name)], [[], ['back-soon']]);
  fs.writeFileSync(page, '<title>Back soon</title>');
  await stage.follow(['back-soon']);
  // Written anew: empty for a moment, and it keeps its name.
  fs.writeFileSync(page, '');
  await stage.follow(['back-soon']);
  fs.writeFileSync(page, '<title>Back soon</title><p>');
  await stage.follow(['back-soon']);
  assert.deepEqual([[...titles], stage.failed], [['Back soon'], []]);
  // One that never says its name goes by its folder.
  fs.writeFileSync(page, '<p>');
  await stage.follow(['back-soon']);
  assert.equal(stage.graphics[0].title, 'back-soon');
});

test('a port that the system keeps for itself is not the end of a graphic', async (t) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-stage-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true, maxRetries: 5 }));
  fs.mkdirSync(path.join(project, 'clock'));
  fs.writeFileSync(path.join(project, 'clock', 'clock.html'), '<title>Clock</title>');
  const stage = new Stage({ project, embedIn: 'http://127.0.0.1:1', state: path.join(project, '.state'), onChange: () => {} });
  const servers = new Set();
  // The page of a start that did not work stays open until the program ends, and here that is the test.
  t.after(async () => { await stage.close(); for (const server of servers) server.close(); });
  const listen = net.Server.prototype.listen;
  let kept = 2;
  t.mock.method(net.Server.prototype, 'listen', function (port, ...rest) {
    servers.add(this);
    if (!port || !kept) return listen.call(this, port, ...rest);
    kept -= 1;
    process.nextTick(() => this.emit('error', Object.assign(new Error('listen EACCES: permission denied'), { code: 'EACCES' })));
    return this;
  });
  await stage.follow(['clock']);
  // Newer NoaCG tools take another port by themselves, so that not each of the two has to be met.
  assert.ok(kept < 2, 'one was refused');
  assert.deepEqual([stage.graphics.length, stage.failed], [1, []]);
});

test('a change that is told late, or twice, loads the picture once', async (t) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-stage-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true, maxRetries: 5 }));
  const page = path.join(project, 'clock', 'clock.html');
  fs.mkdirSync(path.dirname(page));
  fs.writeFileSync(page, '<title>Clock</title>');
  let changes = 0;
  const stage = new Stage({ project, embedIn: 'http://127.0.0.1:1', state: path.join(project, '.state'), onChange: () => { changes += 1; } });
  t.after(() => stage.close());
  // What the preview tells of its files comes from this test.
  let events;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({ start: (one) => { events = one; } })));
  const told = async () => {
    const before = changes;
    events.enqueue(new TextEncoder().encode('data: {"graphic":true,"panel":true}\n\n'));
    while (changes === before) await new Promise((next) => { setTimeout(next, 5); });
    const [{ stamp, panelStamp, title }] = stage.graphics;
    return [stamp, panelStamp, title];
  };
  await stage.follow(['clock']);
  fs.writeFileSync(page, '<title>Big clock</title>');
  assert.deepEqual(await told(), [1, 0, 'Big clock']);
  assert.deepEqual(await told(), [1, 0, 'Big clock']);
  // The picture shows this one already, also when the preview tells of it before all of it is written.
  await stage.shownAlready('clock', async () => {
    fs.writeFileSync(page, '<title>Smaller clock</title>');
    assert.deepEqual(await told(), [1, 0, 'Smaller clock']);
    fs.writeFileSync(page, '<title>Small clock</title>');
  });
  assert.deepEqual(await told(), [1, 0, 'Small clock']);
  fs.writeFileSync(path.join(project, 'clock', 'controlpanel.html'), 'panel');
  assert.deepEqual(await told(), [1, 1, 'Small clock']);
  fs.writeFileSync(page, '<title>Clock</title>');
  assert.deepEqual(await told(), [2, 1, 'Clock']);
  // Work that fails halfway is seen a moment later.
  await assert.rejects(stage.shownAlready('clock', () => { fs.writeFileSync(page, '<title>Half a clock</title>'); throw new Error('full'); }), /full/);
  while (stage.graphics[0].stamp === 2) await new Promise((next) => { setTimeout(next, 20); });
  assert.deepEqual([stage.graphics[0].stamp, stage.graphics[0].title], [3, 'Half a clock']);
  // A change that nobody told of yet, and another one right after it: the picture still loads for the first.
  fs.writeFileSync(page, '<title>First</title>');
  await stage.shownAlready('clock', () => fs.writeFileSync(page, '<title>First and second</title>'));
  assert.deepEqual(await told(), [4, 1, 'First and second']);
  // The work is through, and nobody told of it yet: the picture is told to load by then, and only once.
  fs.writeFileSync(page, '<title>Third</title>');
  await stage.follow(['clock'], true);
  assert.equal(stage.graphics[0].stamp, 4, 'somebody still writes');
  await stage.follow(['clock']);
  assert.deepEqual([stage.graphics[0].stamp, stage.graphics[0].title], [5, 'Third']);
  assert.deepEqual(await told(), [5, 1, 'Third']);
  // The check of a graphic writes its files again as they were.
  fs.utimesSync(page, new Date(), new Date(Date.now() - 60_000));
  fs.writeFileSync(path.join(project, 'clock', 'controlpanel.html'), 'panel');
  assert.deepEqual(await told(), [5, 1, 'Third']);
});
