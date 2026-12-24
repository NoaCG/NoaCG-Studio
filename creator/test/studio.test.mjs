// "Add to Studio" without a Studio: what is asked of `noacg save`, and what the window hears.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { ADDED, moved, readRundown, RUNDOWN, Studio, writeRundown } from '../src/studio.mjs';

let root; let asked; let answers;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-studio-')); asked = []; answers = []; });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const studio = () => new Studio({
  scratch: path.join(root, 'scratch'),
  answer: async (args) => {
    const at = args.indexOf('--rundown');
    asked.push({ args: at < 0 ? args : args.toSpliced(at, 2), rundown: at < 0 ? null : JSON.parse(fs.readFileSync(args[at + 1], 'utf8')) });
    return answers.shift();
  },
});
const what = { graphics: ['strap', 'clock'], production: 'News' };
const RUN = { cues: [{ graphic: 'Strap', label: 'Anna' }, { graphic: 'Clock', label: 'Clock' }], folders: [{ name: 'Guests', cues: ['Anna'] }], pins: [{ cue: 'Clock' }], data: { a: 1 }, bindings: { Strap: { f0: 'a' } } };

test('the plan of a new production carries the arrangement, and leaves nothing of it on the disk', async () => {
  await writeRundown(root, RUN);
  answers = [{ ok: true, plan: { production: { isNew: true } } }];
  assert.deepEqual(await studio().plan({ project: root, ...what }), { plan: { production: { isNew: true } }, leftOut: [], ask: false });
  assert.deepEqual(asked, [{ args: ['save', path.join(root, 'strap'), path.join(root, 'clock'), '--production', 'News', '--plan', '--no-bench'], rundown: RUN }]);
  assert.deepEqual(fs.readdirSync(path.join(root, 'scratch')), []);
});

test('what a production that is there cannot take is named, then left out of the plan and of the add', async () => {
  await writeRundown(root, RUN);
  answers = [
    { ok: false, reason: 'refused', error: 'no', plan: { onlyForNew: ['folders', 'pins', 'data'] } },
    { ok: false, reason: 'already-there', error: 'there', plan: { graphics: [] } },
    { ok: true, production: { name: 'News', url: 'https://studio/x' } },
  ];
  const plan = await studio().plan({ project: root, ...what });
  assert.deepEqual([plan.leftOut, plan.ask], [['folders', 'pins', 'data'], true]);
  assert.deepEqual(await studio().add({ project: root, ...what, repeat: 'update', leftOut: plan.leftOut }), { ok: true, message: ADDED, production: 'News', url: 'https://studio/x' });
  assert.deepEqual(asked.slice(1).map((one) => one.rundown), [{ cues: RUN.cues }, { cues: RUN.cues }]);
  assert.equal(asked[2].args.at(-1), '--update');
});

test('pressed twice, it is added once; a refusal is passed on, and the next press is a new one', async () => {
  answers = [{ ok: false, reason: 'refused', error: 'Not saved: no room.' }, { ok: true, production: { name: 'News', url: 'u' } }];
  const one = studio();
  const [first, second] = await Promise.all([one.add({ project: root, ...what }), one.add({ project: root, ...what })]);
  assert.equal(first, second);
  assert.deepEqual(first, { ok: false, ask: false, error: 'Not saved: no room.', reason: 'refused' });
  assert.equal((await one.add({ project: root, ...what })).ok, true);
  assert.equal(asked.length, 2);
  assert.equal(asked[0].rundown, null);
});

test('files that have no room are refused in the plan already, and a full storage takes what adds nothing', async () => {
  const planned = async (storage) => { answers = [{ ok: true, plan: { storage } }]; return studio().plan({ project: root, ...what }); };
  const refused = await planned({ used: 40, limit: 50, adds: 11 });
  assert.deepEqual([refused.ask, refused.reason], [false, 'quota']);
  assert.match(refused.error, /do not fit in your NoaCG Studio storage/);
  assert.equal((await planned({ used: 40, limit: 50, adds: 10 })).error, undefined);
  assert.equal((await planned({ used: 60, limit: 50, adds: 0 })).error, undefined);
});

test('the arrangement: none, a plain list, a broken file, and a cue moved', async () => {
  assert.equal(await readRundown(root), null);
  fs.writeFileSync(path.join(root, RUNDOWN), JSON.stringify(RUN.cues));
  assert.deepEqual(await readRundown(root), { cues: RUN.cues });
  for (const bad of ['{', '{}', 'null']) {
    fs.writeFileSync(path.join(root, RUNDOWN), bad);
    await assert.rejects(readRundown(root), /cannot be read\. Ask the agent/);
  }
  assert.deepEqual(moved(RUN, 1, 0).cues.map((cue) => cue.label), ['Clock', 'Anna']);
  assert.deepEqual(moved(RUN, 9, 0).cues, RUN.cues);
});

test('whether someone is signed in', async () => {
  answers = [{ ok: true, loggedIn: true, url: 'https://studio', account: { email: 'a@b.c' } }, { ok: false, loggedIn: false, url: 'https://studio' }];
  assert.deepEqual(await studio().account(), { signedIn: true });
  assert.equal((await studio().account()).signedIn, false);
});

test('nothing of the account or its key comes back from a sign-in', async () => {
  const said = ['Open this page in your browser', 'https://studio/app?agent=1', 'Logged in as a@b.c - key "NoaCG Creator" (noacg_ak_1234)'];
  const one = new Studio({ scratch: root, answer: async (args, { onLine }) => { said.forEach((line) => onLine(line)); return { ok: true, prefix: 'noacg_ak_1234', account: { email: 'a@b.c' } }; } });
  const pages = [];
  assert.deepEqual(await one.signIn((page) => pages.push(page)), { signedIn: true });
  assert.deepEqual(pages, ['https://studio/app?agent=1']);
});

test('graphics that are there already are updated or added again, as the person chose', async () => {
  for (const [repeat, flag] of [['update', '--update'], ['add', '--again']]) {
    answers = [{ ok: true, production: { name: 'News', url: 'u' } }];
    assert.equal((await studio().add({ project: root, ...what, repeat })).ok, true);
    assert.ok(asked.at(-1).args.includes(flag), JSON.stringify(asked.at(-1)));
  }
});
