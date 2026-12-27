// When the system hears of the agent's work.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Notices } from '../app/notice.mjs';

test('a message comes when the agent waits or is done and nobody looks, and the computer stays awake while it works', () => {
  let [shown, awake, n] = [[], 0, 0];
  const heard = [];
  const notices = new Notices({ show: (title) => { shown.push(title); return () => shown.push('gone'); }, tell: ({ title, project }) => shown.push(`${title} in ${project}`), sound: (kind) => heard.push(kind), awake: () => { awake += 1; return () => { awake -= 1; }; } });
  const now = (state, last, { looking = false, later = [], here = true, messages = true, sounds = true } = {}) => {
    shown = [];
    notices.follow({ messages, sounds, agents: [{ id: 'a', name: 'Codex' }], runs: [{ id: 'other', name: 'Sports', state: 'idle', later: 0 }, { id: 'news', name: 'News', here, state, later: later.length, last: last && { id: `${n += 1}`, agent: 'a', ...last } }] }, looking);
    return [shown, awake];
  };
  assert.deepEqual(now('idle', { type: 'done', end: 'end_turn' }), [[], 0], 'an opened project is no news');
  assert.deepEqual(now('working'), [[], 1]);
  assert.deepEqual(now('waiting', { type: 'question' }), [['Codex waits for your answer'], 0]);
  assert.deepEqual(now('working'), [[], 1]);
  assert.deepEqual(now('waiting', { type: 'asked' }), [['gone', 'Codex has a question'], 0]);
  assert.deepEqual(now('waiting', { type: 'asked' }, { looking: true }), [['gone'], 0]);
  now('working');
  assert.deepEqual(now('checking'), [[], 1]);
  assert.deepEqual(now('idle', { type: 'done', end: 'end_turn' }), [['Codex is done'], 0]);
  now('working');
  assert.deepEqual(now('idle', { type: 'done', end: 'end_turn', checks: [{ ok: false }] })[0], ['gone', 'The check found a problem']);
  now('working');
  assert.deepEqual(now('idle', { type: 'done', end: 'end_turn', checks: [{ ok: false, away: 'studio' }] })[0], ['gone', 'Codex is done, but the check could not run']);
  now('working');
  assert.deepEqual(now('idle', { type: 'done', end: 'stopped' }), [[], 0]);
  now('working');
  assert.deepEqual(now('idle', { type: 'done', end: 'end_turn' }, { later: [{}] }), [[], 0]);
  now('working');
  assert.deepEqual(now('idle', { type: 'done', end: 'end_turn' }, { looking: true }), [['gone'], 0]);
  now('starting');
  assert.deepEqual(now('idle', { type: 'trouble' }), [['Codex could not finish'], 0]);
  assert.deepEqual(heard, ['waiting', 'waiting', 'done', 'failed', 'done', 'done', 'failed'], 'one sound for each, and none after a stop');
  now('working');
  assert.deepEqual(now('idle', { type: 'done', end: 'end_turn', asks: true }), [['gone', 'Codex waits for your answer'], 0], 'it asked in plain words');
  assert.equal(heard.pop(), 'waiting');
  // The person looks at another project, or wants no messages and no sounds.
  now('working');
  assert.deepEqual(now('idle', { type: 'done', end: 'end_turn' }, { looking: true, here: false }), [['gone', 'Codex is done in news'], 0]);
  now('working');
  assert.deepEqual(now('waiting', { type: 'question' }, { messages: false, sounds: false }), [[], 0]);
  assert.equal(heard.length, 8);
});
