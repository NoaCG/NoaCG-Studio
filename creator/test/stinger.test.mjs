// A transition graphic as a movie for OBS or CasparCG: what the command is asked, and what the person gets.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { makeStinger, ratesFor, soundIn, transitionIn } from '../src/stinger.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-stinger-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const HD = { width: 1920, height: 1080 };
const beside = path.join(root, 'beside');
fs.mkdirSync(beside);
const what = (more = {}) => ({ folder: path.join(root, 'graphic'), beside, file: path.join(root, 'My sting.mov'), size: HD, program: 'obs', rate: '50', ...more });
/** The command, as far as this side sees it. */
const command = (told, asked = []) => async (args, { onLine }) => {
  asked.push(args);
  onLine('noacg: 50 frames drawn');
  if (told.ok) {
    fs.writeFileSync(args.at(-1), 'movie');
    fs.writeFileSync(args.at(-1).replace('.mov', '-moments.jpg'), 'picture');
  }
  return told;
};

test('only a transition is offered, with the frame rate it was made for', async () => {
  const graphic = (name, manifest) => {
    const folder = path.join(root, name);
    fs.mkdirSync(folder);
    if (manifest) fs.writeFileSync(path.join(folder, `${name}.ograf.json`), manifest);
    return folder;
  };
  const made = (type, ideal) => JSON.stringify({ v_noacg: { type }, renderRequirements: [{ frameRate: { ideal } }] });
  assert.deepEqual(await transitionIn(graphic('sting', made('transition', 25))), { rate: '25' });
  assert.deepEqual(await transitionIn(graphic('odd', made('transition', 48))), { rate: '50' });
  for (const folder of [graphic('strap', made('lower-third', 50)), graphic('half', '{ "v_noacg"'), graphic('bare'), path.join(root, 'gone')]) assert.equal(await transitionIn(folder), null);
});

test('the sound that lies with a graphic is found, and of several the newest', async () => {
  const folder = path.join(root, 'with-sound');
  fs.mkdirSync(path.join(folder, 'audio', 'old.wav'), { recursive: true });
  assert.equal(await soundIn(folder), null, 'a folder is no sound');
  assert.equal(await soundIn(path.join(root, 'gone')), null);
  const lay = (name, at) => { const file = path.join(folder, name); fs.writeFileSync(file, 'x'); fs.utimesSync(file, at, at); return file; };
  const first = lay('Whoosh.WAV', 1000);
  lay('whoosh.mp3', 3000);
  assert.equal(await soundIn(folder), first);
  const second = lay(path.join('audio', 'whoosh-2.wav'), 2000);
  assert.equal(await soundIn(folder), second);
});

test('the command is told the program, its rate, the sound and the values on the picture', async () => {
  const asked = [];
  const drawn = [];
  const answer = command({ ok: true, setup: ['OBS: do this'], notes: [] }, asked);
  const result = await makeStinger(what({ sound: '/sounds/whoosh.wav', data: { f0: 'GOAL = 1' } }), { answer, onFrames: (n) => drawn.push(n) });
  assert.deepEqual(result, { ok: true, setup: ['OBS: do this'], notes: [] });
  assert.deepEqual(asked[0].slice(2, -1), ['--for', 'obs', '--fps', '50', '--sound', '/sounds/whoosh.wav', '--data', 'f0=GOAL = 1', '--out']);
  assert.deepEqual(drawn, [50]);
  assert.deepEqual(fs.readdirSync(root).filter((name) => name.includes('My sting') || name.startsWith('.')), ['My sting.mov'], 'one file, and nothing beside it');
  if (process.platform !== 'win32') {
    // Through a link the movie that OBS has is the one that changes.
    const real = path.join(root, 'in OBS.mov');
    fs.writeFileSync(real, 'earlier');
    fs.symlinkSync(real, path.join(root, 'link.mov'));
    assert.equal((await makeStinger(what({ file: path.join(root, 'link.mov') }), { answer })).ok, true);
    assert.equal(fs.readFileSync(real, 'utf8'), 'movie');
    asked.splice(1);
  }

  // CasparCG counts to the cut in fields on an interlaced channel, so the command has to know the channel.
  for (const [size, rate, words] of [
    [HD, '50i', ['--video', '1080i50']],
    [HD, '59.94', ['--video', '1080p59.94']],
    [{ width: 1080, height: 1080 }, '25', ['--fps', '25']],
  ]) {
    await makeStinger(what({ program: 'casparcg', size, rate }), { answer });
    assert.deepEqual(asked.at(-1).slice(2, -1), ['--for', 'casparcg', ...words, '--silent', '--out']);
  }
  await assert.rejects(makeStinger(what({ rate: '50i' }), { answer }), /Choose the program/);
  assert.ok(!ratesFor('casparcg', { width: 1280, height: 720 }).includes('50i'));
});

test('a refusal is shown in the command’s own words, and an earlier movie stays', async () => {
  const file = path.join(root, 'My sting.mov');
  fs.writeFileSync(file, 'earlier');
  const refusals = [
    [{ ok: false, errors: ['The picture shows at frame 40.', 'It never ends.'] }, ['The picture shows at frame 40.', 'It never ends.']],
    [{ ok: false, errors: ['The sound is 9000 ms and the stinger 2360 ms.'] }, ['The sound is 9000 ms and the stinger 2360 ms.']],
    [{ ok: false, error: 'No Chromium found' }, ['Google Chrome or Microsoft Edge was not found on this computer. Install one of them, then try again.']],
    [{ ok: false, error: 'Google Chrome is installed but could not start here. A sandbox around the agent usually does this.' }, ['Google Chrome or Microsoft Edge did not start. Try again. If that does not help, restart the computer.']],
    [{ ok: false }, ['The movie could not be made.']],
  ];
  // Without the place on the disk, and what the agent can repair goes to it.
  const picture = "f1: logo.png is not a file in the package, so it is not drawn. Put the picture in the package's images/ folder and give images/<name>.";
  for (const [error, wanted] of [
    ['--sound /home/me/my: sound.wav: Its sound is 24-bit with 2 channels. Save it as a 16-bit PCM WAV, mono or stereo.', { errors: ['Its sound is 24-bit with 2 channels. Save it as a 16-bit PCM WAV, mono or stereo.'] }],
    ['--sound: no file at /home/me/my: sound.wav.', { errors: ['“my: sound.wav” is not there any more. Choose it again.'] }],
    [`${picture}\n${picture.replace('f1', 'f2')}`, { repair: true, errors: [picture, picture.replace('f1', 'f2')] }],
  ]) assert.deepEqual(await makeStinger(what({ sound: '/home/me/my: sound.wav' }), { answer: command({ ok: false, error }) }), { ok: false, ...wanted });
  for (const [told, errors] of refusals) assert.deepEqual(await makeStinger(what(), { answer: command(told) }), { ok: false, ...(told.errors?.length === 2 && { repair: true }), errors });

  const stop = new AbortController();
  const stopped = async () => { stop.abort(); return { ok: false, error: 'The operation was aborted' }; };
  assert.deepEqual(await makeStinger(what(), { answer: stopped, signal: stop.signal }), { ok: false, stopped: true, errors: [] });
  assert.equal(fs.readFileSync(file, 'utf8'), 'earlier');
});

test('each way a check could not run has its own words wherever one is shown', () => {
  const source = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const ways = [...source('src/check.mjs').match(/@returns \{(.*)\|null\}/)[1].matchAll(/'(\w+)'/g)].map(([, way]) => way);
  assert.ok(ways.includes('blocked') && ways.length >= 5);
  for (const [file, table] of [['src/check.mjs', 'SAID'], ['src/workbench.mjs', 'AWAY'], ['app/ui/ui.mjs', 'NOT_RUN']]) {
    const words = source(file).match(new RegExp(`const ${table} = \\{([^}]*)\\}`))[1];
    assert.deepEqual([...words.matchAll(/^\s*(\w+):/gm)].map(([, way]) => way).sort(), [...ways].sort(), table);
  }
});
