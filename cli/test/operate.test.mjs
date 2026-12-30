// `noacg operate`: it waits for the user's Allow, sends a press with the revision this machine last
// showed, reports one outcome in words, and never sends a press a second time, whatever comes back.
// No network beyond a local fake deployment. Run `npm run build` first.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';

import { askingAgent, pickControl, pickCue, readSets, standingText } from '../dist/commands/operate.js';

const exec = promisify(execFile);
const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'index.js');
const KEY = `noacg_ak_${'ab'.repeat(32)}`;
const NEWS = { id: 'aaaaaaaa-1111-4111-8111-111111111111', name: 'Evening news' };
const STATE = {
  cues: [
    { id: 'c1', label: 'Anna', graphic: 'Name', rev: 'r1', on: true },
    { id: 'c2', label: 'Ben', graphic: 'Name', rev: 'r2', timed: true },
    { id: 'c3', label: 'Intro', kind: 'server item' },
    { id: 'c4', label: 'ben', graphic: 'Name', rev: 'r4' },
  ],
  onAir: [{ graphic: 'Name', cue: 'c1' }],
  controls: [
    { graphic: 'Score', id: 'event:goal', label: 'Goal', cue: 'c9', rev: 'k1' },
    { graphic: 'Score', id: 'event:pick', label: 'Pick', cue: 'c9', rev: 'k2', options: ['a', 'b'] },
    { graphic: 'Score', id: 'step:f1', label: 'Home', cue: 'c9', rev: 'k3', args: 'step', blocked: 'not yet' },
  ],
};

/** Whichever agent runs these tests, the command sees none. */
const UNMARKED = { CLAUDECODE: '', CODEX_THREAD_ID: '', ANTIGRAVITY_AGENT: '', AGENT: '' };

/** A fake deployment: `answer(method, body, query)` gives [status, body]. One login folder a run. */
async function world(answer) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const url = new URL(req.url, 'http://x');
    const body = text ? JSON.parse(text) : null;
    seen.push(body ?? Object.fromEntries(url.searchParams));
    const [status, reply] = answer(req.method, body, url.searchParams);
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const dir = await mkdtemp(path.join(os.tmpdir(), 'noacg-operate-'));
  const run = async (...args) => {
    try {
      const { stdout } = await exec(process.execPath, [cli, 'operate', ...args], { env: { ...process.env, ...UNMARKED, NOACG_URL: `http://127.0.0.1:${server.address().port}`, NOACG_AGENT_KEY: KEY, NOACG_CREDENTIALS_DIR: dir } });
      return { code: 0, stdout: stdout.trim() };
    } catch (e) {
      return { code: e.code ?? 1, stdout: (e.stdout ?? '').trim() };
    }
  };
  return { seen, run, dir, close: async () => { await new Promise((r) => server.close(r)); await rm(dir, { recursive: true, force: true }); } };
}

test('an agent is named only when exactly one is recognised', () => {
  assert.equal(askingAgent({}), undefined);
  assert.equal(askingAgent({ CLAUDECODE: '1' }), 'claude');
  assert.equal(askingAgent({ CODEX_THREAD_ID: 't', CLAUDECODE: '' }), 'codex');
  assert.equal(askingAgent({ ANTIGRAVITY_AGENT: '1' }), 'antigravity');
  assert.equal(askingAgent({ CODEX_THREAD_ID: 't', CLAUDECODE: '1' }), undefined, 'one started by the other');
  assert.equal(askingAgent({ CLAUDECODE: '1', AGENT: 'amp' }), undefined, 'one that borrows the mark');
});

const allowed = (over = {}) => ({ status: 'allowed', page: true, state: STATE, ...over });

test('ask waits for Allow, then shows the cues; a press carries what was read and says its outcome', async () => {
  let looks = 0;
  const w = await world((method, body, query) => {
    if (body?.do === 'ask') return [200, { production: NEWS, status: 'asked' }];
    if (body?.do === 'press') return [200, { n: 1 }];
    if (query.has('press')) return [200, { status: 'allowed', page: true, press: { n: 1, outcome: 'ran', note: '', label: 'Anna' } }];
    looks += 1;
    return [200, looks === 1 ? { status: 'asked' } : allowed({ state: { ...STATE, cues: STATE.cues.map((c) => ({ ...c, texts: { f0: 'SECRET' } })) } })];
  });
  try {
    const asked = await w.run('ask', 'Evening', 'news');
    assert.equal(asked.code, 0);
    assert.match(asked.stdout, /nothing goes on air/);
    assert.match(asked.stdout, /1\. Anna \[c1\], Name, on/);
    const pressed = await w.run('retake', 'anna');
    assert.deepEqual(pressed, { code: 0, stdout: 'retake Anna: done.' });
    const action = await w.run('action', 'Score', 'Pick', 'b');
    assert.equal(action.code, 0);
    const pressedAt = Date.now();
    assert.match((await w.run()).stdout, /SECRET/);
    assert.ok(Date.now() - pressedAt > 1_000, 'a look right after a press waits for the graphic');
    assert.doesNotMatch(await readFile(path.join(w.dir, 'operate.json'), 'utf8'), /SECRET/);
    assert.deepEqual(w.seen.filter((s) => s.do), [
      { do: 'ask', production: 'Evening news' },
      { do: 'press', production: NEWS.id, verb: 'retake', target: 'c1', press: { rev: 'r1' } },
      { do: 'press', production: NEWS.id, verb: 'action', target: 'Score', press: { control: 'event:pick', cue: 'c9', rev: 'k2', args: { option: 'b' } } },
    ]);
  } finally {
    await w.close();
  }
});

test('Stop, a refusal and a missing answer are told apart, and a press goes out once', async () => {
  let mode = 'stop';
  const w = await world((method, body, query) => {
    if (body?.do === 'ask') return [200, { production: NEWS, status: 'allowed' }];
    if (body?.do === 'press') return mode === 'over' ? [200, { refused: 'no-pass', message: 'Ask with `noacg operate ask`.' }] : mode === 'busy' ? [200, { refused: 'busy', message: 'Still running.' }] : mode === 'lost' ? [502, {}] : [200, { n: 1 }];
    if (query.has('press')) return [200, { status: 'ended', reason: 'stopped', press: { n: 1, outcome: 'refused', note: 'the pass ended', label: '' } }];
    return [200, mode === 'over' ? { status: 'ended', reason: 'stopped' } : allowed()];
  });
  try {
    await w.run('ask', NEWS.id);
    const stopped = await w.run('take', 'c2');
    assert.equal(stopped.code, 1);
    assert.match(stopped.stdout, /refused\. the pass ended .*pressed Stop\..* Do not ask again/);
    mode = 'over';
    const over = await w.run('take', 'c2');
    assert.equal(over.code, 1);
    assert.match(over.stdout, /pressed Stop\..*Do not ask again/);
    assert.doesNotMatch(over.stdout, /operate ask/);
    mode = 'busy';
    const busy = await w.run('all-out', '--json');
    assert.deepEqual([busy.code, JSON.parse(busy.stdout).refused], [1, 'busy']);
    mode = 'lost';
    const before = w.seen.length;
    const lost = await w.run('all-out');
    assert.match(lost.stdout, /not known whether it ran/);
    assert.equal(w.seen.length, before + 1);
  } finally {
    await w.close();
  }
});

test('nothing is pressed before an ask, for a cue that was not read, or without its words', async () => {
  const w = await world((method, body) => (body?.do === 'ask' ? [200, { refused: 'published', message: 'It is published.', production: NEWS }] : [404, { error: { code: 'not_found', message: 'Not found' } }]));
  try {
    assert.match((await w.run('take', 'Anna')).stdout, /have not asked/);
    assert.equal((await w.run('take')).code, 2);
    assert.equal((await w.run('action', 'Score')).code, 2);
    assert.deepEqual(w.seen, []);
    assert.deepEqual(await w.run('ask', 'Evening news'), { code: 1, stdout: 'It is published.' });
    assert.match((await w.run('take', 'Anna')).stdout, /have not asked/, 'a refused ask is not remembered');
  } finally {
    await w.close();
  }
});

test('a cue and a control are found by id or by a name only one has', () => {
  assert.equal(pickCue(STATE.cues, 'c2').label, 'Ben');
  assert.match(pickCue(STATE.cues, 'Ben'), /Several cues.*c2, c4/);
  assert.match(pickCue(STATE.cues, 'Zed'), /No cue/);
  const pick = (...a) => pickControl(STATE.controls, 'score', ...a);
  assert.deepEqual(pick('goal').args, {});
  assert.deepEqual(pick('step:f1', '-1').args, { delta: -1 });
  assert.match(pick('Pick', 'z'), /one of: a, b/);
  assert.match(pick('Goal', 'x'), /takes no value/);
  assert.match(pick('Home'), /1 or -1/);
  assert.match(pick('Goal', undefined, '{}'), /takes no --args/);
  assert.match(pickControl(STATE.controls, 'Name', 'Goal'), /was not on/);
});

test('a control that takes no value says where its value comes from, and in a practice how to give it (#4894)', () => {
  const state = { ...STATE, cues: [...STATE.cues, { id: 'c9', label: 'Final', graphic: 'Score', rev: 'r9' }] };
  const pick = (wanted, value, json, s) => pickControl(s.controls, 'score', wanted, value, json, s);
  const practice = { ...state, practice: { values: true, folders: [] } };
  for (const [value, json] of [['x', undefined], [undefined, '{"f1":"x"}']]) {
    assert.match(pick('Goal', value, json, practice), /If it sends a field of its cue, change that first: .*update "Final" --set <field>=<text>/);
    // Elsewhere --set is refused, so it is not offered.
    for (const s of [state, { ...practice, practice: { folders: [] } }]) assert.match(pick('Goal', value, json, s), /field of its cue, that is the value it takes\.$/);
  }
  // Two cues of that name: the command it offers has to work.
  const twice = { ...practice, cues: [...practice.cues, { id: 'c10', label: 'final', graphic: 'Score', rev: 'x' }] };
  assert.match(pick('Goal', 'x', undefined, twice), /update "c9" --set/);
  assert.match(pickControl([{ ...STATE.controls[0], args: 'json' }], 'score', 'Goal', 'x', undefined), /takes no value, only --args <json>/);
  assert.match(pick('Pick', undefined, '{"option":"a"}', practice), /takes no --args\. Give it one of: a, b/);
  assert.match(pick('Home', undefined, '{"delta":1}', practice), /takes no --args\. Give it 1 or -1/);
});

test('how it stands says who has to act', () => {
  assert.match(standingText('News', { status: 'asked' }), /user has to press Allow/);
  assert.match(standingText('News', { status: 'allowed', page: false }), /Ask the user to open/);
  const text = standingText('News', allowed());
  assert.match(text, /3\. Intro \[c3\], server item, not for an agent/);
  assert.match(text, /2\. Ben \[c2\], Name, goes off by itself/);
  assert.match(text, /"Score" step:f1 <1 \| -1>: Home, not now: not yet/);
  assert.match(text, /after the rehearsal/);
});

test('how it stands gives the texts of the cues, and of what is on as it was sent', () => {
  const [anna, ben, ...rest] = STATE.cues;
  const cues = [{ ...anna, texts: { 'f10 Note': 'x', 'f1 Role': 'Host', 'f0 Name': 'Anna Lind' } }, { ...ben, untold: 'typed' }, ...rest];
  const text = standingText('News', allowed({ state: { ...STATE, cues, onAir: [{ graphic: 'Name', cue: 'c1', texts: { 'f0 Name': 'Anna Berg' } }] } }));
  assert.match(text, /On:\n- Name with "Anna", showing f0 Name: "Anna Berg"\n/);
  assert.match(text, /1\. Anna \[c1\], Name, on: f0 Name: "Anna Lind", f1 Role: "Host", f10 Note: "x"\n/);
  assert.match(text, /2\. Ben .*, its data is typed and not shown here\n/);
  // A page from before texts were told still reads.
  assert.match(standingText('News', allowed()), /On:\n- Name with "Anna"\nCues:\n1\. Anna \[c1\], Name, on\n/);
});

test('a practice shows every cue, the folders and what came of it, and its presses say what they were made for', async () => {
  const practice = {
    folders: [{ id: 'f1', label: 'Opening', mode: 'manual', rev: 'r9', cues: ['c3', 'c2'], next: 'c3' }],
    rows: [{ n: 1, at: '2026-12-25T12:00:05.000Z', cue: 'Lights', to: '10.0.0.9', what: 'POST ROWTEXT', notes: ['Locked in the show'] }, { n: 2, at: '2026-12-25T12:00:06.000Z', cue: 'Intro', to: '', what: '', refused: 'no file.' }],
    open: ['Lights is locked until a person tests or allows it'],
    untried: ['c2'],
  };
  const w = await world((method, body, query) => {
    if (body?.do === 'ask') return [200, { production: NEWS, status: 'allowed' }];
    if (body) return [200, { n: 1 }];
    return [200, query.has('press') ? { status: 'allowed', page: true, press: { n: 1, outcome: 'ran', note: 'It took Intro.', label: 'Opening' } } : allowed({ state: { ...STATE, practice } })];
  });
  try {
    const { stdout } = await w.run('ask', NEWS.id);
    for (const line of [
      'You operate a practice of "Evening news": every cue can be pressed, and nothing reaches any equipment.',
      '3. Intro [c3], server item',
      '- Opening [f1], one cue at each take or next, next: "Intro": "Intro", "Ben"',
      '- 12:00:05 Lights | 10.0.0.9 | POST ROWTEXT | Locked in the show',
      '- 12:00:06 Intro | refused: no file.',
      '- Lights is locked until a person tests or allows it',
      'Not tried yet: "Ben"',
    ]) assert.ok(stdout.split('\n').includes(line), `${line}\n---\n${stdout}`);
    assert.doesNotMatch(await readFile(path.join(w.dir, 'operate.json'), 'utf8'), /ROWTEXT/);
    assert.deepEqual(await w.run('next', 'opening'), { code: 0, stdout: 'next Opening: done. It took Intro.' });
    await w.run('all-out');
    assert.deepEqual(w.seen.filter((s) => s.do === 'press').map((s) => [s.verb, s.target, s.press]), [
      ['next', 'f1', { rev: 'r9', practice: true }],
      ['all-out', '', { practice: true }],
    ]);
  } finally {
    await w.close();
  }
});

test('a press that is only paced waits its turn and runs once', { timeout: 30_000 }, async () => {
  let presses = 0;
  const w = await world((method, body, query) => {
    if (body?.do === 'ask') return [200, { status: 'asked', production: NEWS }];
    if (body) return ++presses === 1 ? [200, { refused: 'slow-down', message: 'Wait.' }] : [200, { n: 7 }];
    return [200, query.get('press') ? { status: 'allowed', page: true, press: { n: 7, outcome: 'ran', label: 'Anna' } } : { status: 'allowed', page: true, state: STATE }];
  });
  try {
    await w.run('ask', 'Evening news');
    assert.deepEqual(await w.run('out', 'Anna'), { code: 0, stdout: 'out Anna: done.' });
    assert.equal(presses, 2);
  } finally {
    await w.close();
  }
});

test('a press no page fetched in time says that nothing ran; another answer with that note does not (#4895)', { timeout: 30_000 }, async () => {
  let press;
  const w = await world((method, body, query) => {
    if (body?.do === 'ask') return [200, { production: NEWS }];
    if (body) return [200, { n: 1 }];
    return [200, query.has('press') ? { status: 'allowed', page: true, press } : allowed()];
  });
  try {
    await w.run('ask', NEWS.name);
    press = { n: 1, outcome: 'refused', note: 'the page did not take it in time', label: '' };
    assert.deepEqual(await w.run('out', 'Anna'), { code: 1, stdout: 'out: refused. the page did not take it in time. Nothing ran. Look with `noacg operate`, then press again if it is still wanted.' });
    for (const [outcome, note] of [['refused', 'It is not on.'], ['failed', 'the page did not take it in time'], ['unknown', 'the page did not take it in time']]) {
      press = { n: 1, outcome, note, label: '' };
      assert.doesNotMatch((await w.run('out', 'Anna')).stdout, /Nothing ran/, `${outcome} ${note}`);
    }
  } finally {
    await w.close();
  }
});

const PRACTICE = { folders: [], rows: [], open: [], untried: [] };
/** A rehearsal where the agent has read STATE and nothing of Score is up. `state` and `over` give what the page tells at
 *  each read after the first press, counted from 1; `over(-1)` is what it told before. */
async function rehearsal({ outcome = () => 'ran', before = {}, over = () => ({}), state }) {
  let n = 0;
  const reads = [];
  const w = await world((method, body, query) => {
    if (body?.do === 'ask') return [200, { production: NEWS, status: 'allowed' }];
    if (body) return [200, { n: ++n }];
    if (query.has('press')) return [200, { status: 'allowed', page: true, press: { n, outcome: outcome(n), note: '', label: 'x' } }];
    reads.push(n);
    if (n === 0) return [200, allowed({ state: { ...TAKING, ...before }, ...over(-1) })];
    const at = reads.filter((r) => r > 0).length;
    const extra = over(at);
    return extra === 'gone' ? [500, {}] : [200, allowed({ state: { ...TAKING, ...state?.(at) }, ...extra })];
  });
  await w.run('ask', NEWS.id);
  return { ...w, reads: () => reads.filter((r) => r > 0).length, presses: () => w.seen.filter((s) => s.do === 'press'), kept: async () => Object.values(JSON.parse(await readFile(path.join(w.dir, 'operate.json'), 'utf8')))[0] };
}
const TAKING = { cues: [{ id: 'd1', label: 'Dog 1', graphic: 'Clock', rev: 'r1' }, { id: 'd2', label: 'Dog 2', graphic: 'Clock', rev: 'r2' }], onAir: [], controls: [{ graphic: 'Score', id: 'event:goal', label: 'Goal', cue: 'c9', rev: 'k1' }] };
const START = (cue) => ({ graphic: 'Clock', id: 'event:start', label: 'Start clock', cue, rev: `s-${cue}` });
const up = (cue, controls = [START(cue)]) => ({ onAir: [{ graphic: 'Clock', cue }], controls });
const slow = { timeout: 60_000 };

test('a button works by its name right after a take, with one read and one press (#5095)', slow, async () => {
  // The user edits Dog 2 meanwhile: the read for the button must not renew what the agent read of it.
  const w = await rehearsal({ state: () => ({ ...up('d1'), cues: [TAKING.cues[0], { ...TAKING.cues[1], rev: 'edited' }] }) });
  try {
    await w.run('take', 'Dog 1');
    assert.deepEqual((await w.run('action', 'clock', 'start clock')).code, 0);
    assert.deepEqual([w.reads(), w.presses().at(-1).target, w.presses().at(-1).press], [1, 'Clock', { control: 'event:start', cue: 'd1', rev: 's-d1', args: {} }]);
    const kept = await w.kept();
    assert.deepEqual([kept.taken, kept.state.controls.map((c) => c.graphic)], [{}, ['Score', 'Clock']]);
    await w.run('action', 'Clock', 'event:start');
    assert.equal(w.reads(), 1, 'known now, so not read again');
    const wrong = await w.run('action', 'Clock', 'Go');
    assert.deepEqual(wrong, { code: 1, stdout: 'No control "Go" on "Clock". It has: "Start clock" [event:start].' });
    await w.run('take', 'Dog 2');
    assert.deepEqual(w.presses().map((s) => s.press.rev), ['r1', 's-d1', 's-d1', 'r2']);
  } finally {
    await w.close();
  }
});

test('the buttons of an earlier cue are not used, and a page that is a moment behind is read again (#5095)', slow, async () => {
  // First the earlier cue, then the new one with the old buttons, then all of it.
  // In a practice, and with a retake, for good measure.
  const w = await rehearsal({ before: { ...up('d1'), practice: PRACTICE }, state: (at) => ({ ...(at === 1 ? up('d1') : at === 2 ? up('d2', [START('d1')]) : up('d2')), practice: PRACTICE }) });
  try {
    await w.run('retake', 'Dog 2');
    assert.equal((await w.run('action', 'Clock', 'Start clock')).code, 0);
    assert.deepEqual([w.reads(), w.presses().length, w.presses().at(-1).press.cue, w.presses().at(-1).press.practice], [3, 2, 'd2', true]);
  } finally {
    await w.close();
  }
});

test('nothing is pressed when what is up is not what the agent took, however often it tries (#5095)', slow, async () => {
  await Promise.all([
    [() => up('d1'), (at) => (at < 0 ? {} : { air: true }), /is on air now, and you read a rehearsal/],
    [() => up('d1'), undefined, /A practice has started or ended/, { practice: PRACTICE }],
    [() => ({ ...up('d1'), practice: PRACTICE }), (at) => (at < 0 ? {} : { page: false }), /^((?!rehearsal).)*No open production page((?!rehearsal).)*$/, { practice: PRACTICE }],
    [() => up('d2'), undefined, /"Clock" shows "Dog 2" now, not the cue you took/],
    [() => ({}), undefined, /"Clock" is not on/],
    [() => up('d1', []), undefined, /has no controls with the cue you took/],
    [() => ({ ...up('d1'), practice: PRACTICE }), undefined, /A practice has started or ended/],
    [() => up('d1'), (at) => (at < 0 ? {} : { status: 'ended', reason: 'stopped' }), /pressed Stop/],
    [() => up('d1'), (at) => (at < 0 ? {} : { status: 'none' }), /have not asked/],
    [() => up('d1'), (at) => (at < 0 ? {} : { page: false }), /No open production page/],
    [() => up('d1'), (at) => (at < 0 ? {} : { state: null }), /has not told how it stands/],
    [() => up('d1'), (at) => (at < 0 ? {} : 'gone'), /Nothing was pressed/],
  ].map(async ([state, over, says, before]) => {
    const w = await rehearsal({ state, before, ...(over ? { over } : {}) });
    try {
      await w.run('take', 'Dog 1');
      for (let twice = 0; twice < 2; twice += 1) {
        const { code, stdout } = await w.run('action', 'Clock', 'Start clock');
        assert.equal(code, 1);
        assert.match(stdout, /^Nothing was pressed\. /);
        assert.match(stdout, says);
        assert.ok(w.reads() <= 3 * (twice + 1), 'three reads at most');
      }
      assert.equal(w.presses().length, 1, 'only the take');
      assert.deepEqual((await w.kept()).taken, { Clock: 'd1' });
    } finally {
      await w.close();
    }
  }));
});

test('a take that did not run leaves nothing to read for, and a refused press is not made again (#5095)', slow, async () => {
  for (const outcome of ['refused', 'unknown', 'failed']) {
    const w = await rehearsal({ outcome: () => outcome, state: () => up('d1') });
    try {
      await w.run('take', 'Dog 1');
      assert.match((await w.run('action', 'Clock', 'Start clock')).stdout, /was not on, or has no controls, in what you last read/);
      assert.deepEqual([w.reads(), w.presses().length], [0, 1]);
    } finally {
      await w.close();
    }
  }
  for (const outcome of ['refused', 'unknown']) {
    const w = await rehearsal({ outcome: (n) => (n === 1 ? 'ran' : outcome), state: () => up('d1') });
    try {
      await w.run('take', 'Dog 1');
      assert.equal((await w.run('action', 'Clock', 'Start clock')).code, 1);
      assert.deepEqual([w.reads(), w.presses().length], [1, 2]);
    } finally {
      await w.close();
    }
  }
});

test('on air a button after a take still waits for a look, in the words it had (#5095)', slow, async () => {
  const w = await rehearsal({ before: up('d1'), over: () => ({ air: true }), state: () => up('d2') });
  try {
    await w.run('take', 'Dog 2');
    // The button it read, of the earlier cue: sent as it was read, for the page to refuse.
    await w.run('action', 'Clock', 'Start clock');
    assert.deepEqual(w.presses().at(-1).press, { control: 'event:start', cue: 'd1', rev: 's-d1', args: {} });
    assert.equal((await w.run('action', 'Clock', 'Go')).stdout, 'No control "Go" on "Clock". `noacg operate` lists them.');
    assert.deepEqual([w.reads(), (await w.kept()).taken], [0, undefined]);
  } finally {
    await w.close();
  }
});

test('on air is asked for in so many words, said first, and carried by every press', async () => {
  let pass = { status: 'allowed', page: true, air: true, state: { ...STATE, onAir: [{ graphic: 'Name', cue: 'c1', step: 'x3' }], air: { known: true, output: true } } };
  let noPage = false;
  const w = await world((method, body, query) => {
    if (body?.do === 'ask') return [200, { production: NEWS, status: 'asked' }];
    if (body?.do === 'press') return [200, noPage ? { refused: 'no-page', message: 'No open production page answers.' } : { n: 1 }];
    if (query.has('press')) return [200, { ...pass, press: { n: 1, outcome: 'ran', note: '', label: 'Anna' } }];
    return [200, pass];
  });
  const presses = () => w.seen.filter((s) => s.do === 'press');
  try {
    const asked = await w.run('ask', '--on-air', 'Evening news');
    assert.match(asked.stdout, /^You operate "Evening news" ON AIR: viewers see what you press\./);
    assert.doesNotMatch(asked.stdout, /rehears|nothing goes on air/i);
    assert.deepEqual(w.seen[0], { do: 'ask', production: 'Evening news', air: true });
    assert.ok(w.seen.filter((s) => !s.do).every((s) => s.air === '1'), 'every read says that this command knows of air');
    await w.run('next', 'Anna');
    await w.run('all-out');
    assert.deepEqual(presses().map((p) => [p.verb, p.air, p.press]), [['next', true, { rev: 'r1', step: 'x3' }], ['all-out', true, undefined]]);
    noPage = true;
    assert.match((await w.run('out', 'Anna')).stdout, /bring that tab back/);
    noPage = false;
    // Read again as a rehearsal's pass, nothing is meant for air any more.
    pass = allowed({ air: false });
    await w.run();
    await w.run('out', 'Anna');
    assert.equal(presses().at(-1).air, undefined);
    assert.equal((await w.run('ask', 'Evening news')).code, 0);
    assert.deepEqual(w.seen.filter((s) => s.do === 'ask').at(-1), { do: 'ask', production: 'Evening news' });
  } finally {
    await w.close();
  }
});

test('on air it says when the page has lost its link, when nothing shows it, and why it ended', () => {
  const on = (air, over = {}) => standingText('News', allowed({ air: true, state: { ...STATE, air, ...over } }));
  assert.doesNotMatch(on({ known: true, output: true }), /lost its live link|No output answers/);
  assert.match(on({ known: false, output: true }), /lost its live link.*Only out and all-out work/);
  assert.match(on({ known: false, output: true }, { onAir: [] }), /when the page last knew/);
  assert.match(on({ known: true, output: false }), /No output answers/);
  assert.match(on({ known: true, output: true }), /after the show/);
  assert.match(standingText('News', { status: 'ended', reason: 'unpublished', air: true }), /no longer published/);
});

test('--set is read whole or refused', () => {
  assert.deepEqual(readSets(['f3=38.42', 'f0=a=b', 'f1=']), { f3: '38.42', f0: 'a=b', f1: '' });
  for (const sets of [['f3'], ['=x'], ['f3=1', 'f3=2'], [`f3=${'x'.repeat(12_000)}`]]) assert.throws(() => readSets(sets), sets[0].slice(0, 9));
});

test('values go out only to a practice page that says it takes them', async () => {
  const practice = { folders: [{ id: 'f1', label: 'Opening', mode: 'manual', rev: 'r9', cues: ['c1'] }], rows: [], open: [], untried: [] };
  let state = STATE;
  let air = false;
  const w = await world((method, body, query) => {
    if (body?.do === 'ask') return [200, { production: NEWS, status: 'allowed' }];
    if (body) return [200, { n: 1 }];
    return [200, query.has('press') ? { status: 'allowed', page: true, press: { n: 1, outcome: 'ran', note: '', label: 'Anna' } } : allowed({ state, air })];
  });
  try {
    await w.run('ask', NEWS.id);
    assert.match((await w.run('update', 'Anna', '--set', 'f0=Nalle')).stdout, /only in a practice/);
    state = { ...STATE, practice };
    await w.run();
    assert.match((await w.run('update', 'Anna', '--set', 'f0=Nalle')).stdout, /older than this command/);
    state = { ...STATE, practice: { ...practice, values: true } };
    assert.match((await w.run()).stdout, /--set f3=38\.42/);
    for (const [verb, target] of [['take', 'Intro'], ['take', 'Opening']]) assert.match((await w.run(verb, target, '--set', 'f0=Nalle')).stdout, /Only a cue of a graphic/);
    for (const args of [['next', 'Anna'], ['out', 'Anna'], ['action', 'Score', 'Goal'], ['all-out'], ['stop'], ['ask', 'x']]) assert.equal((await w.run(...args, '--set', 'f0=Nalle')).code, 2, args[0]);
    assert.equal((await w.run('update', 'Anna', '--set')).code, 2);
    assert.deepEqual(w.seen.filter((s) => s.do === 'press' || s.do === 'stop'), [], 'nothing was sent so far');
    assert.equal((await w.run('update', 'Anna', '--set', 'f0=Nalle', '--set', 'f3=38.42')).stdout, 'update Anna: done.');
    assert.deepEqual(w.seen.filter((s) => s.do === 'press').map((s) => s.press), [{ rev: 'r1', values: { f0: 'Nalle', f3: '38.42' }, practice: true }]);
    air = true;
    await w.run();
    assert.match((await w.run('update', 'Anna', '--set', 'f0=Nalle')).stdout, /only in a practice/);
  } finally {
    await w.close();
  }
});
