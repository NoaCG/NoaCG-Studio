// State renders: `screenshot --event/--at/--background` and `validate --screenshots`' state walk,
// on the built CLI against a live NoaCG bridge (NOACG_URL); skips when none answers, like
// smoke.test.mjs. Run `npm run build` first.
//
// The fixture (fixtures/state-timer) is a small machine graphic with THREE groups: `main`
// (on air -> Revealed, a green bar), `timer` (hidden <-> running, a countdown from Seconds (f1)
// that paints ceil(seconds left)), and `score` (Add point, which carries f2+1). Its time-offset
// checks compare two renders that must show the SAME countdown digit by different roads, so they
// prove the offset without reading any text off the frame.

import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { inflateSync } from 'node:zlib';
import { test } from 'node:test';

const exec = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, '..', 'dist', 'index.js');
const fixture = path.join(here, 'fixtures', 'state-timer');
const url = process.env.NOACG_URL?.replace(/\/+$/, '');

async function bridgeUp() {
  if (!url) return false;
  try {
    const res = await fetch(`${url}/bridge`, { signal: AbortSignal.timeout(5000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function run(args) {
  try {
    const { stdout, stderr } = await exec(process.execPath, [cli, ...args], { maxBuffer: 64 * 1024 * 1024 });
    return { code: 0, stdout, stderr };
  } catch (e) {
    return { code: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

/** Decode an 8-bit, non-interlaced RGB or RGBA PNG (what Chromium writes) into RGBA pixels. */
function decodePng(buf) {
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      assert.equal(data[8], 8, 'bit depth 8');
      colorType = data[9];
      assert.ok(colorType === 6 || colorType === 2, `colour type ${colorType}`);
      assert.equal(data[12], 0, 'not interlaced');
    } else if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const px = Buffer.alloc(width * height * bpp);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[y * stride + x] = v & 0xff;
    }
  }
  const at = (x, y) => {
    const i = (y * width + x) * bpp;
    return [px[i], px[i + 1], px[i + 2], bpp === 4 ? px[i + 3] : 255];
  };
  return { width, height, at, pixels: px, bpp };
}

const up = await bridgeUp();
const skip = up ? false : `no NoaCG bridge at NOACG_URL=${url ?? '(unset)'} - start a dev server and set NOACG_URL`;
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-states-'));

async function shot(name, ...args) {
  const file = path.join(dir, `${name}.png`);
  const r = await run(['screenshot', fixture, '--out', file, '--json', ...args]);
  assert.equal(r.code, 0, r.stderr);
  return { json: JSON.parse(r.stdout), png: await fs.readFile(file), file };
}

/** The same picture, pixel for pixel. */
function samePixels(a, b, label) {
  const pa = decodePng(a);
  const pb = decodePng(b);
  assert.equal(pa.width, pb.width);
  assert.ok(pa.pixels.equals(pb.pixels) && pa.bpp === pb.bpp, label);
}

test('an event sequence airs the state it names, and says so', { skip }, async () => {
  const onair = await shot('onair');
  const revealed = await shot('revealed', '--event', 'reveal');
  assert.deepEqual(revealed.json.events, ['take', 'reveal']);
  assert.equal(revealed.json.machine.groups.main, 'revealed');
  assert.equal(revealed.json.machine.groups.timer, 'hidden');
  assert.ok(!onair.png.equals(revealed.png), 'the revealed frame differs from on air');
});

test('a press carries its payload and the next press counts from it', { skip }, async () => {
  const pressed = await shot('two-points', '--event', 'addPoint', '--event', 'addPoint');
  // Take, two presses 1.5 s apart, shutter 1.5 s later = 4.5 s after the Take.
  const typed = await shot('typed-points', '--data', 'f2=2', '--at', '4.5s');
  samePixels(pressed.png, typed.png, 'two Add point presses look exactly like f2=2');
});

test('--at is exact: the countdown shows the same digit by two roads', { skip }, async () => {
  // 30 s timer, 10.5 s after Start: ceil(19.5) = 20. A 21 s timer 1.5 s after Start: ceil(19.5) = 20.
  const late = await shot('timer-late', '--event', 'startTimer', '--at', '10.5s');
  const short = await shot('timer-short', '--data', 'f1=21', '--event', 'startTimer', '--at', '1.5s');
  samePixels(late.png, short.png, '30 s at 10.5 s = 21 s at 1.5 s');
  assert.equal(late.json.atMs, 10_500);
  assert.equal(late.json.machine.groups.timer, 'running');
  const early = await shot('timer-early', '--event', 'startTimer', '--at', '1.5s');
  assert.ok(!early.png.equals(late.png), 'a different offset is a different frame');
  // Two minutes on costs seconds, not two minutes, and `wait:` adds time between ops.
  const started = Date.now();
  const done = await shot('timer-done', '--event', 'startTimer', '--event', 'wait:1m', '--at', '1m');
  assert.ok(Date.now() - started < 60_000, `a two-minute offset took ${Date.now() - started} ms`);
  const zero = await shot('timer-zero', '--data', 'f1=1', '--event', 'startTimer', '--at', '5s');
  samePixels(done.png, zero.png, 'both timers have run out');
});

test('an event the machine does not answer is reported, not passed off as a state', { skip }, async () => {
  const r = await shot('refused', '--event', 'hideTimer');
  assert.equal(r.json.machine.groups.timer, 'hidden');
  assert.equal(r.json.notes.length, 1);
  assert.match(r.json.notes[0], /hideTimer did not move the machine/);
});

test('--screenshots writes a frame per press, tells a refused press from one that lands, and replaces the last run', { skip }, async () => {
  const out = path.join(dir, 'presses');
  const press = async (...ops) => {
    const r = await run(['screenshot', fixture, '--screenshots', out, '--json', ...ops.flatMap((op) => ['--event', op])]);
    return { code: r.code, json: JSON.parse(r.stdout) };
  };
  // hideTimer while the clock is hidden has no arrow; pressed again beside a running clock, the
  // picture changes anyway, so only the machine's own answer can say it.
  const long = await press('hideTimer', 'addPoint', 'startTimer', 'startTimer', `f0=${'Long name '.repeat(60)}`, 'hideTimer', 'reveal', 'wait:1s', 'out');
  assert.equal(long.code, 0);
  assert.deepEqual(long.json.presses.map((p) => p.refused), [false, true, false, false, true, false, false, false, false, false]);
  assert.deepEqual(long.json.presses[2].values, [{ key: 'f2', from: '0', to: '1' }]);
  assert.equal(long.json.presses[1].unchanged, true);
  assert.equal(long.json.presses[4].unchanged, false, 'the clock went on');
  assert.deepEqual(long.json.notAsked, []);
  assert.equal(long.json.sheets.length, 2);
  await fs.writeFile(path.join(out, 'mine.png'), 'kept');
  const next = await press('reveal');
  assert.deepEqual(next.json.notAsked.sort(), ['addPoint', 'hideTimer', 'startTimer']);
  assert.deepEqual((await fs.readdir(out)).sort(), ['01-take.png', '02-reveal.png', 'mine.png', 'presses.jpg', 'presses.json']);
  for (const own of ['.', 'images']) {
    const r = await run(['screenshot', fixture, '--event', 'reveal', '--screenshots', path.join(fixture, own)]);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /part of the graphic/);
  }
});

test('--panel shows the control panel after the presses, with what is greyed and what the count is (#769)', { skip }, async () => {
  const out = path.join(dir, 'panel.png');
  const shoot = async (...flags) => {
    const r = await run(['screenshot', fixture, '--panel', ...flags, '--out', out, '--json']);
    assert.equal(r.code, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const before = await shoot('--state', 'off');
  assert.deepEqual(before.events, []);
  assert.ok(before.greyed.includes('Reveal'), 'Reveal needs the graphic on air');
  const after = await shoot('--data', 'f2=5', '--event', 'addPoint', '--event', 'addPoint', '--event', 'hideTimer');
  assert.deepEqual(after.events, ['take', 'addPoint', 'addPoint', 'hideTimer']);
  assert.ok(!after.greyed.includes('Reveal'), 'and on air it can be pressed');
  assert.equal(after.numbers.f2, '7', 'the panel counts from the value typed in it');
  assert.match(after.notes.join(), /hideTimer was greyed out/, 'a press an operator could not make is said');
  assert.ok(decodePng(await fs.readFile(out)).height > 400, 'the whole panel');
  const refused = await shoot('--event', 'addPoint', '--event', 'f2=many');
  assert.equal(refused.numbers.f2, '1', 'a value the box cannot hold does not empty the field');
  assert.match(refused.notes.join(), /cannot hold "many"/);
  assert.equal((await run(['screenshot', '--panel', fixture, '--state', 'off', '--out', out])).code, 0, '--panel takes no value');
});

test('--panel names a tick it does not understand and a press the panel ignores, and takes a list with Windows line endings (#769)', { skip }, async () => {
  const pkg = path.join(dir, 'panel-boxes');
  await fs.cp(fixture, pkg, { recursive: true });
  const html = path.join(pkg, 'timer_fixture.html');
  const more = ', { "field": "f3", "ftype": "checkbox", "title": "Live", "value": "1" }, { "field": "f4", "ftype": "textarea", "title": "Names", "value": "Ann" }\n    ]\n};';
  await fs.writeFile(html, (await fs.readFile(html, 'utf8')).replace(/\s*\]\s*\};/, more));
  // A graphic that says Add point is the choice on air.
  await fs.appendFile(path.join(pkg, 'js', 'template.js'), "\n(function () { var own = window.noacgMachineState; window.noacgMachineState = function () { var s = own(); s.showing = ['addPoint']; return s; }; })();\n");
  const r = await run(['screenshot', pkg, '--panel', '--data', 'f3=yes', '--data', 'f4=Ann\r\nBen', '--event', 'wait:1600ms', '--event', 'addPoint', '--out', path.join(dir, 'boxes.png'), '--json']);
  assert.equal(r.code, 0, r.stderr);
  const { notes, numbers } = JSON.parse(r.stdout);
  assert.match(notes.join('\n'), /f3 cannot hold "yes"/);
  assert.doesNotMatch(notes.join('\n'), /f4/);
  assert.match(notes.join('\n'), /addPoint was on air already/);
  assert.equal(numbers.f2, '0', 'the ignored press counted nothing');
});

test('own values keep the long text in the other fields of a stress frame, and a picture outside the package is named (#769)', async () => {
  const { missingPictures, stillData } = await import('../dist/screenshot.js');
  const bridge = { stateData: async () => ({ f0: 'long long', f1: '188' }) };
  assert.deepEqual(await stillData(bridge, {}, 'stress', { f1: '3' }), { f0: 'long long', f1: '3' });
  assert.deepEqual(await stillData(bridge, {}, 'onair', { f1: '3' }), { f1: '3' });
  assert.equal(await stillData(bridge, {}, 'stress', null), 'stress');
  const template = { assets: [{ path: 'images/a.jpg', data: '' }], fields: ['f0', 'f1', 'f2', 'f3'].map((field) => ({ field, ftype: 'filelist' })) };
  const said = missingPictures(template, { f0: 'file:///tmp/a.jpg', f1: './images/a.jpg', f2: 'https://example.com/a.jpg', f3: '' }, ['take', 'f3=/tmp/b.jpg', 'f1=images/a.jpg']);
  assert.deepEqual(said.map((line) => line.slice(0, 3)), ['f0:', 'f2:', 'f3:'], 'in the values and in the ops');
  assert.match(said[1], /nothing from the web/, 'the render is closed to the web');
});

test('validate fails on a definition it cannot read, and leaves the file as it was (#769)', { skip }, async () => {
  const pkg = path.join(dir, 'broken-definition');
  await fs.cp(fixture, pkg, { recursive: true });
  const file = path.join(pkg, 'timer_fixture.html');
  // A missing comma, and an SPX step count that would have been rewritten.
  const broken = (await fs.readFile(file, 'utf8')).replace(/"ftype": "textfield",/, '"ftype": "textfield"').replace(/"steps": "\d+"/, '"steps": "7"');
  await fs.writeFile(file, broken);
  const r = await run(['validate', pkg, '--no-bench']);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /ERROR definition/);
  assert.match(r.stdout, /Nothing was written/);
  assert.equal(await fs.readFile(file, 'utf8'), broken);
});

test('backgrounds: transparent, a colour, an image, the checker and the video plate', { skip }, async () => {
  const corner = (png) => decodePng(png).at(1900, 20);
  assert.equal(corner((await shot('bg-none', '--event', 'reveal')).png)[3], 0, 'transparent stays alpha 0');
  const red = await shot('bg-red', '--event', 'reveal', '--background', '#ff0000');
  assert.deepEqual(corner(red.png), [255, 0, 0, 255]);
  assert.equal(red.json.background, '#ff0000');
  // The graphic is painted OVER the ground: the plate pixel is not red.
  assert.notDeepEqual(decodePng(red.png).at(130, 870), [255, 0, 0, 255]);
  const image = await shot('bg-image', '--background', red.file);
  assert.deepEqual(corner(image.png), [255, 0, 0, 255], 'an image file covers the frame');
  const checker = decodePng((await shot('bg-checker', '--background', 'checker')).png);
  // One 16 px cell apart, so the two differ wherever the pattern starts.
  assert.notDeepEqual(checker.at(1900, 8), checker.at(1900, 24), 'checker cells alternate');
  assert.equal(checker.at(1900, 10)[3], 255);
  const video = decodePng((await shot('bg-video', '--background', 'video')).png);
  const samples = [video.at(300, 200), video.at(1100, 640), video.at(200, 1000), video.at(1700, 950)];
  for (const s of samples) assert.equal(s[3], 255, 'the plate is opaque');
  assert.ok(new Set(samples.map((s) => s.slice(0, 3).join())).size === samples.length, 'the plate is not one flat colour');
  // A plain still takes the background too, and without one it is exactly today's frame.
  const still = await shot('still-video', '--state', 'stress', '--background', 'video');
  assert.equal(decodePng(still.png).at(1900, 20)[3], 255);
});

test('validate --screenshots writes one frame per state the events reach', { skip }, async () => {
  const pkg = path.join(dir, 'pkg');
  await fs.cp(fixture, pkg, { recursive: true });
  const shots = path.join(dir, 'shots');
  const r = await run(['validate', pkg, '--screenshots', shots, '--background', 'video', '--json']);
  assert.ok(r.code === 0 || r.code === 1, r.stderr);
  const json = JSON.parse(r.stdout);
  const files = await fs.readdir(shots);
  for (const name of ['off.png', 'onair.png', 'stress.png', 'main-revealed.png', 'timer-running.png']) assert.ok(files.includes(name), `${name} in ${files.join(', ')}`);
  const timer = json.stateFrames.find((f) => f.reached.some((s) => s.group === 'timer' && s.state === 'running'));
  assert.deepEqual(timer.via, ['startTimer']);
  assert.equal(json.screenshots['timer-running'], path.join(shots, 'timer-running.png'));
  // Every frame is over the plate; the package's thumbnail is still the graphic alone.
  assert.equal(decodePng(await fs.readFile(path.join(shots, 'timer-running.png'))).at(1900, 20)[3], 255);
  assert.equal(decodePng(await fs.readFile(path.join(pkg, 'thumbnail.png'))).at(1900, 20)[3], 0);
});

test('a walk stops at its frame cap or its time, and names the states it did not shoot', { skip }, async () => {
  const { BridgeClient } = await import('../dist/bridgeClient.js');
  const { closeBrowser } = await import('../dist/browser.js');
  const { mimeTypeOf, resolveBackground, shootValidateFrames } = await import('../dist/screenshot.js');
  const { readPackageInput } = await import('../dist/workspace.js');
  const bridge = await BridgeClient.connect();
  try {
    const { bytes, fileName } = await readPackageInput(fixture);
    const template = (await bridge.readPackage(bytes, fileName)).imported.template;
    // The fixture reaches two states; a cap of one shoots one and names the other.
    const capped = await shootValidateFrames(bridge, template, { background: await resolveBackground('video'), compact: true, maxStateFrames: 1 });
    assert.equal(capped.failure, undefined);
    assert.deepEqual(capped.frames.slice(0, 3).map((f) => f.name), ['off', 'onair', 'stress']);
    assert.equal(capped.frames.length, 4);
    assert.equal(capped.stopped, 'frames');
    assert.equal(capped.unshot.length, 1);
    assert.ok(['main: Revealed', 'timer: Timer running'].includes(capped.unshot[0]), capped.unshot[0]);
    assert.ok(capped.frames.every((f) => mimeTypeOf(f.image) === 'image/jpeg'), 'compact frames over a background are JPEG');
    assert.equal(mimeTypeOf(capped.thumbnail.png), 'image/png', 'the thumbnail is the graphic alone, with its alpha');
    // Out of time before the walk starts: the three frames, and both states named.
    const timed = await shootValidateFrames(bridge, template, { compact: true, walkUntil: Date.now() });
    assert.equal(timed.frames.length, 3);
    assert.equal(timed.stopped, 'time');
    assert.deepEqual([...timed.unshot].sort(), ['main: Revealed', 'timer: Timer running']);
    assert.ok(timed.frames.every((f) => mimeTypeOf(f.image) === 'image/png'), 'a transparent frame stays PNG, compact or not');
  } finally {
    await bridge.close();
    await closeBrowser();
  }
});

test('usage errors name what there is to choose from', { skip }, async () => {
  const out = path.join(dir, 'never.png');
  const unknown = await run(['screenshot', fixture, '--out', out, '--event', 'goalA']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /--event goalA: not an event/);
  assert.match(unknown.stderr, /reveal, startTimer, hideTimer, addPoint/);
  const field = await run(['screenshot', fixture, '--out', out, '--event', 'f9=1']);
  assert.equal(field.code, 2);
  assert.match(field.stderr, /Fields: f0, f1, f2/);
  const bare = await run(['screenshot', fixture, '--event', '--out', out]);
  assert.equal(bare.code, 2, 'a bare --event is refused, not dropped for a plain still');
  assert.match(bare.stderr, /--event needs a value/);
  const off = await run(['screenshot', fixture, '--out', out, '--state', 'off', '--event', 'reveal']);
  assert.equal(off.code, 2);
  const duration = await run(['screenshot', fixture, '--out', out, '--at', 'soon']);
  assert.equal(duration.code, 2);
  const colour = await run(['screenshot', fixture, '--out', out, '--background', 'notacolour']);
  assert.equal(colour.code, 2);
  assert.match(colour.stderr, /not a CSS colour/);
});

// `coverage`'s "shows no change on screen": the share of pixels two frames differ by. The same
// picture is 0; a badge of 120 x 40 on a full-HD frame is well over the line a press must cross.
test('coverage settles a step after its own timeline, and shoots the end of the path, Out from there and a second Take (#3213)', { skip }, async () => {
  // The fixture's second step fades its score in over 2.4 s, longer than the strip's fixed 1.5 s.
  const out = path.join(dir, 'slow-reveal-coverage');
  const r = await run(['coverage', path.join(here, 'fixtures', 'slow-reveal'), '--out', out, '--json']);
  assert.ok(r.code === 0 || r.code === 1, r.stderr);
  const { frames } = JSON.parse(await fs.readFile(path.join(out, 'coverage.json'), 'utf8'));
  const last = (render) => Math.max(...frames.filter((f) => f.render === render).map((f) => f.atMs));
  assert.ok(last('next-2') >= 2400, `the step's settled frame waits for its 2.4 s reveal, not 1.5 s (got ${last('next-2')} ms)`);
  assert.equal(last('take'), 10_000, 'the Take strip keeps its frame 10 s later');
  for (const render of ['long-end', 'empty-end', 'out-end', 'take-2']) assert.ok(frames.some((f) => f.render === render), `${render} is shot`);
  assert.ok(last('long-end') >= 2400, 'the long values at the end of the path are shot settled');
  assert.deepEqual(frames.find((f) => f.render === 'take-2').ops, ['take', 'next', 'out', 'take'], 'the second Take follows the path and its Out');
});

test('coverage finds the start each action needs, and judges a press that keeps its state by what it draws', { skip }, async () => {
  const pkg = path.join(dir, 'press-starts');
  const out = path.join(dir, 'press-starts-coverage');
  await fs.cp(fixture, pkg, { recursive: true });
  const file = path.join(pkg, 'js', 'template.js');
  const swap = (text, from, to) => {
    assert.ok(text.includes(from), `the fixture still holds ${from}`);
    return text.replace(from, to);
  };
  let js = (await fs.readFile(file, 'utf8')).replace(/\r\n/g, '\n');
  // Continue needs Start timer, then Hold. Fire needs Start timer, then Arm, and each of those also
  // works straight from the Take. Mark and Nothing return to the state they left.
  js = swap(js, '"event": "hideTimer" }\n', `"event": "hideTimer" },
          { "from": "running", "to": "held", "trigger": "operator", "event": "hold" },
          { "from": "held", "to": "running", "trigger": "operator", "event": "goOn" },
          { "from": "hidden", "to": "armed", "trigger": "operator", "event": "arm" },
          { "from": "running", "to": "ready", "trigger": "operator", "event": "arm" },
          { "from": "ready", "to": "hidden", "trigger": "operator", "event": "fire" }
`);
  js = swap(js, '"id": "timer",\n        "initial": "hidden",\n        "states": [', '"id": "timer",\n        "initial": "hidden",\n        "states": [\n          { "id": "held", "name": "Timer held" }, { "id": "armed", "name": "Armed" }, { "id": "ready", "name": "Ready" },');
  const loop = (id, call) => `{ "id": "${id}", "initial": "idle",
        "states": [{ "id": "idle", "name": "${id}"${call ? `, "timeline": { "name": "${id}", "duration": 0.1, "ease": "none", "calls": [{ "time": 0, "call": "${call}" }], "layers": {} }` : ''} }],
        "transitions": [{ "from": "idle", "to": "idle", "trigger": "operator", "event": "${id}" }] },
      `;
  js = swap(js, '{\n        "id": "score",', `${loop('mark', 'markFixture')}${loop('nothing')}{\n        "id": "score",`);
  js = swap(js, '"controls": [', `"controls": [
      { "event": "hold", "label": "Hold", "order": 5, "section": "Timer" },
      { "event": "goOn", "label": "Continue", "order": 6, "section": "Timer" },
      { "event": "arm", "label": "Arm", "order": 9, "section": "Timer" },
      { "event": "fire", "label": "Fire", "order": 10, "section": "Timer" },
      { "event": "mark", "label": "Mark", "order": 7, "section": "Timer" },
      { "event": "nothing", "label": "Nothing", "order": 8, "section": "Timer" },`);
  js = swap(js, 'function startFixtureTimer() {', `function markFixture() {
  var box = document.createElement('div');
  box.style.cssText = 'position:absolute;left:200px;top:200px;width:300px;height:300px;background:#fff';
  document.body.appendChild(box);
}
function startFixtureTimer() {`);
  await fs.writeFile(file, js);

  const r = await run(['coverage', pkg, '--out', out, '--json']);
  assert.ok(r.code === 0 || r.code === 1, r.stderr);
  const { frames, findings } = JSON.parse(await fs.readFile(path.join(out, 'coverage.json'), 'utf8'));
  assert.deepEqual(findings.filter((f) => /did not move the machine/.test(f)), [], 'every action has an arrow somewhere');
  assert.ok(frames.some((f) => f.render === 'event-goon-after-starttimer-hold'), `Continue is pressed after Start timer and Hold (${[...new Set(frames.map((f) => f.render))].join(', ')})`);
  assert.ok(frames.some((f) => f.render === 'event-fire-after-starttimer-arm'), 'Fire is pressed after Start timer and Arm');
  assert.ok(!findings.some((f) => /^event-mark:/.test(f)), 'a press that draws is no finding, though its state stays');
  assert.ok(findings.some((f) => /^event-nothing: Nothing shows no change on screen/.test(f)), 'a press that draws nothing is');
});

test('standings coverage catches promotions, misplaced figures and a visible empty shell', async (t) => {
  const { closeBrowser, launchBrowser } = await import('../dist/browser.js');
  const { shootSequence, GROUND_PLATES } = await import('../dist/screenshot.js');
  const { standingsCases } = await import('../dist/standings.js');
  try {
    await launchBrowser();
  } catch (error) {
    if (process.env.CI) throw error;
    return t.skip('no browser to render standings');
  }
  t.after(closeBrowser);
  const cases = standingsCases({});
  const check = async (state, fault = '') => {
    const html = `<!doctype html><style>span { display:inline-block; padding:2px }</style>
      <main><div id="results-board-columns"></div><div id="results-board-rows"></div></main>
      <script>
        function update(json) {
          const data = JSON.parse(json);
          const board = document.getElementById('results-board-rows');
          const fault = '${fault}';
          function cell(parent, kind, value) {
            const el = document.createElement('span');
            el.className = 'results-board-' + kind;
            el.textContent = value.trim();
            parent.append(el);
          }
          data.f3.split('|').forEach(label => cell(document.getElementById('results-board-columns'), 'col', label));
          data.f2.split('\\n').forEach((line, i) => {
            const [team, ...scores] = line.split('|');
            if (!team.trim() && fault !== 'anonymous') return;
            const row = document.createElement('div');
            row.className = 'results-board-row';
            const rank = fault === 'promote' ? board.childElementCount + 1 : i + 1;
            cell(row, 'row-index', String(rank));
            cell(row, 'row-name', team);
            if (fault === 'shift' && i === 3) scores[3] = '32';
            scores.forEach(score => cell(row, 'cell', score));
            board.append(row);
          });
          if (fault === 'orphan') cell(board, 'cell', '32');
          document.querySelector('main').hidden = !board.childElementCount && fault !== 'shell';
        }
      </script>`;
    const shot = await shootSequence('https://example.test', html, undefined, {
      width: 640, height: 360, data: cases['standings-' + state], ops: [], buttons: [],
      standings: true, compact: true, background: GROUND_PLATES.light,
    });
    assert.deepEqual(shot.notes, []);
    return shot.standingsProblem;
  };
  assert.equal(await check('complete'), null);
  assert.equal(await check('missing-third'), null);
  assert.match(await check('missing-third', 'promote'), /East Vale at position 4/);
  assert.match(await check('missing-third', 'shift'), /statistics with East Vale/);
  assert.match(await check('missing-third', 'anonymous'), /only the 4 named teams/);
  assert.match(await check('missing-third', 'orphan'), /statistics for each named team only/);
  assert.match(await check('no-names', 'shell'), /Hide the entire standings board/);
  assert.equal(await check('no-names'), null);
});

test('sponsor strip coverage checks the painted strip with zero, one and three logos', async (t) => {
  const { closeBrowser, launchBrowser } = await import('../dist/browser.js');
  const { shootSequence, GROUND_PLATES } = await import('../dist/screenshot.js');
  const { fixtureLogo, fixturePhoto } = await import('../dist/coverage.js');
  try {
    await launchBrowser();
  } catch (error) {
    if (process.env.CI) throw error;
    return t.skip('no browser to render the sponsor strip');
  }
  t.after(closeBrowser);
  const keys = ['f1', 'f2', 'f3'];
  const check = async (data, css = '', repeat = false) => {
    const html = `<!doctype html><style>
      .strip { display:flex; background:white; padding:6px }
      .corner-bug-media, img { width:48px; height:48px }
      .corner-bug-media:has(img:not([src])) { display:none }
      .strip:not(:has(img[src])) { display:none }
      ${css}
      </style><div class="strip">Partners
      ${keys.map(k => `<div class="corner-bug-media"><img id="${k}"></div>`).join('')}</div>
      <script>function update(data) {
        for (const [k,v] of Object.entries(JSON.parse(data))) if (v) document.getElementById(k).src = v;
        if (${repeat}) document.getElementById('f3').src = document.getElementById('f2').src;
      }</script>`;
    const shot = await shootSequence('https://example.test', html, undefined, {
      width: 400, height: 100, data, ops: [], buttons: [], sponsorStrip: keys, compact: true, background: GROUND_PLATES.video,
    });
    assert.deepEqual(shot.notes, []);
    return shot.sponsorStripProblem;
  };
  const none = { f1: '', f2: '', f3: '' };
  const one = { ...none, f2: fixtureLogo('dark') };
  const three = { ...one, f1: fixtureLogo('bright'), f3: fixturePhoto() };
  assert.equal(await check(none), null);
  assert.match(await check(none, '.strip { display:flex !important }'), /entire sponsor strip/);
  assert.equal(await check(one), null);
  assert.match(await check(one, '.corner-bug-media { display:block !important }'), /unused sponsor slot/);
  assert.equal(await check(three), null);
  assert.match(await check(three, '', true), /same image/);
  assert.match(await check(three, '#f3 { opacity:0 }'), /slot f3/);
  assert.match(await check({ ...one, f2: 'data:image/png;base64,AAAA' }), /slot f2/);
});

test('the same motion gives the same pictures on every run, on a busy machine too (#4053)', async (t) => {
  const { closeBrowser, launchBrowser } = await import('../dist/browser.js');
  const { shootSequence, GROUND_PLATES } = await import('../dist/screenshot.js');
  try {
    await launchBrowser();
  } catch (error) {
    if (process.env.CI) throw error;
    return t.skip('no browser to shoot with');
  }
  t.after(closeBrowser);
  // A bar that grows by the frame's own time, and the wall clock's milliseconds since the whole second.
  const html = `<!doctype html><style>body { margin:0; font:20px monospace } i { display:block; height:40px; background:#c33 }</style><i></i><b></b>
    <script>function play() {
      const bar = document.querySelector('i'), from = Date.now();
      const step = () => { bar.style.width = (Date.now() - from) / 2 + 'px'; document.querySelector('b').textContent = Date.now() % 1000; requestAnimationFrame(step); };
      requestAnimationFrame(step);
    }</script>`;
  const run = async () => {
    const shot = await shootSequence('https://example.test', html, undefined, {
      width: 400, height: 100, data: {}, ops: [], buttons: [], offsets: [20, 120, 300, 600], compact: true, background: GROUND_PLATES.video,
    });
    return shot.strip.map((f) => createHash('sha256').update(f.image).digest('hex'));
  };
  const [first, ...others] = await Promise.all(Array.from({ length: 6 }, run));
  assert.equal(new Set(first).size, 4, 'the bar moved between the moments');
  for (const other of others) assert.deepEqual(other, first);
});

test('a CSS fade that a press starts a frame later runs in the frames, and has ended in the settled one', async (t) => {
  const { closeBrowser, launchBrowser } = await import('../dist/browser.js');
  const { shootSequence } = await import('../dist/screenshot.js');
  try {
    await launchBrowser();
  } catch (error) {
    if (process.env.CI) throw error;
    return t.skip('no browser to shoot with');
  }
  t.after(closeBrowser);
  const page = (wait, then) => `<!doctype html><style>body { margin:0 } i { display:block; width:0; height:100px; background:#f00; transition:width 2s linear } .on i { width:400px }</style><i></i>
    <script>function noacgDispatch() { const go = () => { document.body.classList.add('on'); ${then} }; ${wait} ? setTimeout(go, ${wait}) : requestAnimationFrame(go); }</script>`;
  // How far the bar has come at each moment after the press, in pixels.
  const widths = async (offsets, more = {}, wait = 0, then = '') => {
    const shot = await shootSequence('https://example.test', page(wait, then), undefined, {
      width: 400, height: 100, data: {}, ops: [{ kind: 'event', event: 'go' }], buttons: [], offsets, compact: false, background: '#000000', ...more,
    });
    return shot.strip.map((f) => {
      const png = decodePng(Buffer.from(f.image));
      let x = 0;
      while (x < png.width && png.at(x, 50)[0] > 128) x += 1;
      return x;
    });
  };
  const [half, end] = await widths([1020, 2500]);
  assert.ok(half > 190 && half < 210, `half way after a second: ${half}`);
  assert.equal(end, 400);
  assert.deepEqual(await widths([1500], { settleAt: 1500 }), [400], 'the settled frame waits for the fade');
  // Started by a timer 600 ms after the press.
  const [late] = await widths([1620], {}, 600);
  assert.ok(late > 180 && late < 220, `half way a second after it started: ${late}`);
  // The graphic resumes its own animation half way.
  const [resumed] = await widths([520], {}, 0, "document.getAnimations()[0].currentTime = 1000");
  assert.ok(resumed > 290 && resumed < 310, `half a second on from half way: ${resumed}`);
  // No real time gets in: a page that needs far longer for each frame than the frame stands for gives the same
  // picture as a quick one.
  const frames = (work) => `document.getAnimations()[0].currentTime = 1000; const frame = () => { for (let i = 0; i < ${work}; i++) Math.sqrt(i); requestAnimationFrame(frame); }; requestAnimationFrame(frame)`;
  const [quick] = await widths([1070], {}, 550, frames(0));
  const [slow] = await widths([1070], {}, 550, frames(4e7));
  assert.equal(slow, quick, 'a slow machine moves the bar no further');
});

test('the picture check sees a real picture over the text, and leaves a well placed one alone (#4054)', async (t) => {
  const { closeBrowser, launchBrowser } = await import('../dist/browser.js');
  const { shootSequence, GROUND_PLATES } = await import('../dist/screenshot.js');
  const { checkPictures } = await import('../dist/commands/coverage.js');
  try {
    await launchBrowser();
  } catch (error) {
    if (process.env.CI) throw error;
    return t.skip('no browser to load a picture');
  }
  t.after(closeBrowser);
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-pictures-'));
  t.after(() => fs.rm(out, { recursive: true, force: true }));
  const check = async (css, slot = '<img id="f1">', set = "if (d.f1) document.getElementById('f1').src = d.f1;", presses = []) => {
    const html = `<!doctype html><style>
      body { margin:0; font:20px sans-serif } h1 { position:absolute; left:20px; top:20px; margin:0; font-size:24px }
      #f1 { position:absolute; left:20px; top:80px } #f1:not([src], .bg, image) { display:none } ${css}
      </style><h1 id="f0">Best Nordic Short</h1>${slot}
      <script>function update(data) { const d = JSON.parse(data); ${set} }
      function noacgDispatch() { document.body.classList.add('pressed'); }</script>`;
    const { findings, notes } = await checkPictures({
      keys: ['f1'], sample: { f0: 'Best Nordic Short', f1: '' }, title: () => 'Still', presses, dir: out,
      render: (ops, more) => shootSequence('https://example.test', html, undefined, {
        width: 600, height: 400, data: { f1: '' }, ops, buttons: [], offsets: [1500], settleAt: 1500, compact: true, background: GROUND_PLATES.video, ...more,
      }),
    });
    assert.deepEqual(notes, []);
    return findings;
  };
  const box = '#f1 { width:320px; height:180px; object-fit:cover }';
  assert.deepEqual(await check(box), []);
  // No box: the picture takes its own size. Under the text it is a background, over it a fault.
  assert.match((await check('#f1 { top:0 }')).join('\n'), /^picture-wide-take: after the Take, a 16:9 picture in Still covers the text "Best Nordic Short" \(100%\)\./);
  assert.deepEqual(await check('#f1 { top:0; z-index:-1 }'), []);
  assert.deepEqual(await check('#f1 { top:0; opacity:.2 }'), [], 'a tint leaves the text readable');
  // Only a tall picture reaches the text here, and a contained one leaves its slot's bars open.
  const tall = await check('#f1 { width:120px; top:auto; bottom:0; left:60px }');
  assert.equal(tall.length, 0, '120 px wide is 213 px tall, clear of the title');
  assert.match((await check('#f1 { width:240px; top:auto; bottom:0 }')).join('\n'), /^picture-tall-take: .*a tall 9:16 picture in Still covers/);
  assert.deepEqual(await check('#f1 { left:0; top:0; width:600px; height:400px; object-fit:contain; object-position:100% 50% } h1 { left:0; width:150px; font-size:10px; top:2px }'), []);
  // The other ways a template draws a picture.
  const over = 'left:0; top:0; width:600px; height:400px';
  assert.equal((await check(`#f1 { ${over}; background-size:cover }`, '<div id="f1" class="bg"></div>', "if (d.f1) document.getElementById('f1').style.backgroundImage = `url(${d.f1})`;".replaceAll('`', "'").replace("'url(${d.f1})'", "'url(' + d.f1 + ')'"))).length, 1);
  assert.equal((await check(`svg { position:absolute; ${over} }`, '<svg viewBox="0 0 600 400"><image id="f1" width="600" height="400" preserveAspectRatio="xMidYMid slice"/></svg>', "if (d.f1) document.getElementById('f1').setAttribute('href', d.f1);")).length, 1);
  const paint = (image) => `if (d.f1) document.getElementById('f1').style.backgroundImage = ${image};`;
  const tinted = paint("'linear-gradient(transparent, rgba(0,0,0,.6)), url(' + d.f1 + ')'");
  assert.equal((await check(`#f1 { ${over}; background-size:cover }`, '<div id="f1" class="bg"></div>', tinted)).length, 1, 'a photo under a tint of its own');
  // Where a contained picture lies: at the left edge it reaches the title, at the right it does not.
  const title = 'h1 { left:0; width:150px; font-size:10px; top:2px }';
  const contained = `${over}; object-fit:contain; object-position`;
  assert.match((await check(`#f1 { ${contained}:0 0 } ${title}`)).join('\n'), /^picture-wide-take: .*Best Nordic Short/);
  const aligned = (at) => check(`svg { position:absolute; ${over} } ${title}`, `<svg viewBox="0 0 600 400"><image id="f1" width="600" height="400" preserveAspectRatio="${at} meet"/></svg>`, "if (d.f1) document.getElementById('f1').setAttribute('href', d.f1);");
  assert.equal((await aligned('xMinYMin')).length, 1);
  assert.equal((await aligned('xMaxYMax')).length, 0);
  // A slot's own word gives way to its picture, and so does a title under a card laid over it.
  const word = '<div style="position:absolute; left:20px; top:80px; width:320px; height:180px"><span>PHOTO</span><img id="f1" style="left:0; top:0"></div>';
  assert.deepEqual(await check(box, word), []);
  // A layout as large as the photo that fills it is no slot, so its own label counts.
  const live = '<b style="position:absolute; left:450px; top:200px">LIVE</b><img id="f1">';
  assert.match((await check(`#f1 { ${over} } body { height:400px } h1 { z-index:2 }`, live)).join('\n'), /covers the text "LIVE" \(100%\)/);
  const card = '<div style="position:absolute; inset:0; background:#123"><img id="f1" style="left:0; top:0"></div>';
  assert.deepEqual(await check('#f1 { width:300px }', card), []);
  // A picture in the row pushes the words after it out of the frame.
  assert.match((await check('h1, #f1 { position:static } body { display:flex; width:max-content } h1 { order:2 }')).join('\n'), /pushes out of the frame the text "Best Nordic Short"\./);
  // A fault only a press shows, whose picture fades in from part way through the step.
  const press = [[{ event: 'reveal', label: 'Reveal' }]];
  const late = `${box} #f1 { opacity:0; transition:opacity .6s .25s } .pressed #f1 { opacity:1; top:0 }`;
  assert.match((await check(late, undefined, undefined, press)).join('\n'), /^picture-wide-event-reveal: after Reveal, /);
  // An alert with an endless pulse that takes itself off: read while it is up, not once it has gone.
  const alert = `#f1 { top:0; animation:pulse 2s infinite } @keyframes pulse { 50% { opacity:.9 } }`;
  assert.equal((await check(alert, undefined, `if (d.f1) { document.getElementById('f1').src = d.f1; setTimeout(() => { document.body.innerHTML = ''; }, 5000); }`)).length, 1);
  // The same alert beside a line that stays: the last read holds only that line.
  const beside = '<img id="f1"><p style="position:absolute; right:0; bottom:0; margin:0">Channel</p>';
  const leaves = `if (d.f1) { document.getElementById('f1').src = d.f1; setTimeout(() => { document.getElementById('f0').remove(); document.getElementById('f1').remove(); }, 5000); }`;
  assert.equal((await check(alert, beside, leaves)).length, 1);
  await check(late, undefined, undefined, press);
  const files = await fs.readdir(out);
  assert.ok(files.includes('picture-wide-event-reveal.jpg'), 'the frame a finding names is on disk');
});

test('ticker label coverage reads the settled block independently of the story', async (t) => {
  const { closeBrowser, launchBrowser } = await import('../dist/browser.js');
  const { shootSequence } = await import('../dist/screenshot.js');
  const { tickerLabelProblem } = await import('../dist/coverage.js');
  try {
    await launchBrowser();
  } catch (error) {
    if (process.env.CI) throw error;
    return t.skip('no browser to render the ticker');
  }
  t.after(closeBrowser);
  const check = async (label, markup) => {
    const html = `<!doctype html><body><div>City news today</div>${markup}
      <script>function update(data) { document.getElementById('f1').textContent = JSON.parse(data).f1; }</script>`;
    const shot = await shootSequence('https://example.test', html, undefined, {
      width: 400, height: 100, data: { f1: label }, ops: [], buttons: [], readTickerLabel: true,
    });
    assert.deepEqual(shot.notes, []);
    return tickerLabelProblem(label, shot.tickerLabels);
  };
  const field = '<span id="f1"></span>';
  assert.equal(await check('City', `<div class="ticker-label">${field}</div><span hidden data-field="f1">City</span>`), null);
  assert.ok(await check('City', `<div class="ticker-masthead">City ${field}</div>`));
  assert.ok(await check('', `<div class="ticker-label" style="padding:6px">${field}</div>`));
  assert.equal(await check('', `<div class="ticker-label" hidden>${field}</div>`), null);
});

/** Wait until the page has drawn, as the command does before every picture (`rasterSettledFrame`). A
 *  page that has drawn nothing yet may refuse the capture (#4025). */
const drawn = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

test('two frames differ by the share of pixels a press changed, and identical ones by none', async (t) => {
  const { closeBrowser, launchBrowser } = await import('../dist/browser.js');
  const { changedShare } = await import('../dist/screenshot.js');
  let browser;
  try {
    browser = await launchBrowser();
  } catch {
    t.skip('no browser to compare with');
    return;
  }
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await page.setContent('<body style="margin:0;background:#123"><div id="b" style="position:absolute;left:900px;top:500px;width:120px;height:40px;background:#123"></div></body>');
    await drawn(page);
    const before = new Uint8Array(await page.screenshot({ type: 'jpeg', quality: 85 }));
    const again = new Uint8Array(await page.screenshot({ type: 'jpeg', quality: 85 }));
    await page.evaluate(() => {
      document.getElementById('b').style.background = '#fc0';
    });
    await drawn(page);
    const after = new Uint8Array(await page.screenshot({ type: 'jpeg', quality: 85 }));
    await page.close();
    assert.equal(await changedShare(before, again), 0, 'the same frame twice');
    const share = await changedShare(before, after);
    assert.ok(share > 0.0005 && share < 0.01, `a 120 x 40 badge is ${share} of the frame`);
  } finally {
    await closeBrowser();
  }
});

/** A JPEG's size, from its first start-of-frame marker. */
function jpegSize(bytes) {
  for (let i = 2; i < bytes.length - 9; ) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker >= 0xc0 && marker <= 0xc3) return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
    i += 2 + bytes.readUInt16BE(i + 2);
  }
  return null;
}

test('a design sheet crops to what the designs draw, inside the frame and no closer than its own pixels', async () => {
  const { cropAround } = await import('../dist/screenshot.js');
  const hd = { width: 1920, height: 1080 };
  const whole = { x: 0, y: 0, ...hd };
  assert.deepEqual(cropAround(null, hd), whole, 'nothing drawn: the whole frame');
  assert.deepEqual(cropAround(whole, hd), whole, 'a full-screen design: the whole frame');
  assert.deepEqual(cropAround({ x: 1700, y: 80, width: 100, height: 40 }, hd), { x: 1280, y: 0, width: 640, height: 360 }, 'a corner bug: native pixels, held inside the frame');
  const strap = cropAround({ x: 120, y: 800, width: 1120, height: 160 }, hd);
  assert.deepEqual([strap.x, strap.width, strap.height, strap.y], [80, 1200, 675, 405], 'a wide strap: its width and the margin, held at the bottom');
});

// `coverage` strips (its default): a timeline's moments as one picture, three across, each a third of the
// frame with its time under it. Needs a browser, not a bridge.
test("a strip draws a timeline's moments as one picture, three across with their times", async (t) => {
  const { closeBrowser, launchBrowser } = await import('../dist/browser.js');
  const { composeStrip, mimeTypeOf, momentLabel, STRIP_COLUMNS } = await import('../dist/screenshot.js');
  const { stripFile } = await import('../dist/coverage.js');
  let browser;
  try {
    browser = await launchBrowser();
  } catch {
    t.skip('no browser to draw with');
    return;
  }
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await drawn(page);
    const frame = new Uint8Array(await page.screenshot({ type: 'jpeg' }));
    await page.close();
    const moments = [20, 120, 300, 600, 1500, 10000].map((atMs) => ({ atMs, image: frame }));
    const strip = Buffer.from(await composeStrip(moments, { width: 1920, height: 1080 }));
    assert.equal(mimeTypeOf(strip), 'image/jpeg');
    assert.equal(STRIP_COLUMNS, 3);
    assert.deepEqual(jpegSize(strip), { width: 1920, height: 2 * (360 + 30) }, 'two rows of three, each a third of the frame over its time');
    assert.deepEqual([20, 1500, 10000].map(momentLabel), ['20 ms', '1.5 s', '10 s']);
    assert.equal(stripFile({ name: 'event-goalhome' }, 'jpg'), 'event-goalhome-strip.jpg');
  } finally {
    await closeBrowser();
  }
});
