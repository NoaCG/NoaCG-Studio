// Dictation from the press to the words, with a stand-in for the engine. The microphone is the page's.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitted } from '../app/ui/words.mjs';
import { isPress, Speech } from '../src/speech.mjs';

const soon = () => new Promise(setImmediate);
/** @param {(message: object, say: (message: object) => void) => void} [hears] what the engine does with a message */
function made(t, hears = ({ of, end }, say) => { if (end) say({ of, words: 'Hello.' }); say({ of, heard: true, done: end === true }); }) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const [told, engines] = [[], []];
  let healthy = true;
  let refuse = null;
  let wait = null;
  const speech = new Speech({
    tell: (what) => told.push(what),
    start: async () => {
      if (wait) await wait;
      if (refuse) throw new Error(refuse);
      const one = { got: [], over: false };
      engines.push(one);
      return Object.assign(one, { post: (message) => { one.got.push(message); hears(message, one.say); }, end: () => { one.over = true; }, onMessage: (hear) => { one.say = hear; if (healthy) hear({ ready: true }); }, onEnd: (then) => { one.die = then; } });
    },
  });
  const states = () => told.filter((one) => one.state).map(({ state, why }) => (why ? `${state}: ${why}` : state));
  const words = () => told.filter((one) => one.words).map((one) => one.words);
  return { speech, told, engines, states, words, tick: (ms) => t.mock.timers.tick(ms), sick: () => { healthy = false; }, refuse: (why) => { refuse = why; }, wait: (until) => { wait = until; } };
}

test('a press listens, and the second one writes the last words', async (t) => {
  const { speech, engines, states, words, tick } = made(t);
  const number = speech.begin();
  await soon();
  assert.equal(speech.sound(number, [0]), false);
  assert.equal(speech.opened(number), true);
  assert.equal(speech.sound(number, [1]), true);
  speech.end();
  assert.deepEqual([states(), words()], [['starting', 'listening', 'writing', 'off'], ['Hello.']]);
  assert.deepEqual(engines[0].got, [{ of: number, sound: [1] }, { of: number, end: true }]);
  // The next press soon after needs no new start. Later its memory is free again.
  speech.begin();
  speech.end();
  await soon();
  assert.equal(engines.length, 1);
  tick(299_000);
  assert.equal(engines[0].over, false);
  tick(2000);
  assert.equal(engines[0].over, true);
});

test('a microphone that opens for an older press is refused', async (t) => {
  const { speech, states, tick } = made(t);
  const first = speech.begin();
  speech.end();
  assert.equal(speech.opened(first), false);
  const second = speech.begin();
  assert.equal(speech.opened(first), false);
  speech.leave();
  assert.equal(speech.opened(second), false);
  const third = speech.begin();
  tick(61_000);
  assert.equal(speech.opened(third), false);
  assert.deepEqual(states(), ['starting', 'off', 'starting', 'off: left', 'starting', 'off: late']);
});

test('what is said before the engine is ready is written too', async (t) => {
  let ready;
  const { speech, engines, words, wait } = made(t);
  wait(new Promise((resolve) => { ready = resolve; }));
  const number = speech.begin();
  speech.opened(number);
  speech.sound(number, [1]);
  speech.end();
  assert.equal(speech.state, 'writing');
  ready();
  await soon();
  assert.deepEqual([engines[0].got.length, words(), speech.state], [2, ['Hello.'], 'off']);
});

test('it ends by itself: after a minute without speech, and after five in any case', async (t) => {
  let talking = false;
  const { speech, states, tick } = made(t, ({ of, end }, say) => say({ of, heard: true, talking, done: end === true }));
  const first = speech.begin();
  await soon();
  speech.opened(first);
  for (let i = 0; i < 59; i += 1) { speech.sound(first, [0]); tick(1000); }
  assert.equal(speech.state, 'listening');
  tick(1000);
  assert.deepEqual(states().slice(2), ['writing: quiet', 'off']);
  talking = true;
  const second = speech.begin();
  speech.opened(second);
  for (let i = 0; i < 299; i += 1) { speech.sound(second, [1]); tick(1000); }
  assert.equal(speech.state, 'listening');
  tick(1000);
  assert.deepEqual(states().slice(-2), ['writing: long', 'off']);
});

test('an engine that hangs, ends or does not start closes the microphone and says so', async (t) => {
  const { speech, engines, states, tick, refuse } = made(t, () => {});
  const first = speech.begin();
  await soon();
  speech.opened(first);
  speech.sound(first, [1]);
  tick(59_000);
  speech.sound(first, [1]);
  tick(2000);
  assert.equal(engines[0].over, true);
  assert.equal(states().at(-1), 'off: ended');
  assert.equal(speech.sound(first, [1]), false);

  const second = speech.begin();
  await soon();
  speech.opened(second);
  engines[1].die();
  assert.equal(states().at(-1), 'off: ended');

  refuse('Not enough memory');
  speech.begin();
  await soon();
  assert.equal(states().at(-1), 'off: Not enough memory');
  refuse(null);
  speech.begin();
  await soon();
  assert.equal(engines.length, 3);
});

test('an engine that never gets ready says something else than one that ended', async (t) => {
  const { speech, engines, states, tick, sick } = made(t, () => {});
  sick();
  speech.opened(speech.begin());
  await soon();
  engines[0].die();
  assert.equal(states().at(-1), 'off: cannot');
  const number = speech.begin();
  await soon();
  speech.opened(number);
  speech.sound(number, [1]);
  tick(61_000);
  assert.deepEqual([states().at(-1), engines[1].over], ['off: cannot', true]);
});

test('a slow engine has a minute for each piece, not for all of them', async (t) => {
  const waits = [];
  const { speech, engines, words, tick } = made(t, (message) => waits.push(message));
  const number = speech.begin();
  await soon();
  speech.opened(number);
  for (let i = 0; i < 3; i += 1) speech.sound(number, [1]);
  speech.end();
  for (const { of, end } of waits) { tick(50_000); if (end) engines[0].say({ of, words: 'Late.' }); engines[0].say({ of, heard: true, done: end === true }); }
  assert.deepEqual([words(), speech.state], [['Late.'], 'off']);
});

test('words of a project that was left go nowhere', async (t) => {
  const { speech, engines, words, states } = made(t, () => {});
  const number = speech.begin();
  await soon();
  speech.opened(number);
  speech.sound(number, [1]);
  speech.leave();
  assert.equal(engines[0].over, true);
  engines[0].say({ of: number, words: 'For the other project' });
  assert.deepEqual([words(), states().at(-1)], [[], 'off: left']);
  speech.leave();
  assert.equal(states().length, 3);
});

test('a press while the last words are written changes nothing', async (t) => {
  const { speech } = made(t, () => {});
  const number = speech.begin();
  await soon();
  speech.opened(number);
  speech.end();
  assert.equal(speech.begin(), number);
  assert.equal(speech.state, 'writing');
});

test('only the page of the window itself may open the microphone, and nothing else', () => {
  const [own, hidden] = [{}, {}];
  const yes = isPress(own, 'noacg-creator://app');
  const wish = { isMainFrame: true, requestingUrl: 'noacg-creator://app/', mediaTypes: ['audio'] };
  assert.equal(yes(own, 'media', wish), true);
  for (const [contents, permission, details] of [
    [hidden, 'media', wish], [null, 'media', wish], [own, 'geolocation', wish], [own, 'display-capture', wish], [own, 'media'],
    [own, 'media', { ...wish, isMainFrame: false }], [own, 'media', { ...wish, requestingUrl: 'http://127.0.0.1:5000/index.html' }], [own, 'media', { ...wish, requestingUrl: 'noacg-creator://other/' }], [own, 'media', { ...wish, requestingUrl: '' }],
    [own, 'media', { ...wish, mediaTypes: ['video'] }], [own, 'media', { ...wish, mediaTypes: ['audio', 'video'] }], [own, 'media', { ...wish, mediaTypes: [] }],
  ]) assert.equal(yes(contents, permission, details), false, JSON.stringify([permission, details]));
});

test('words get a space where one is needed', () => {
  for (const [before, words, after, whole] of [['', 'Hei.', '', 'Hei.'], ['Tee', 'uusi.', '', 'Tee uusi.'], ['Tee ', 'uusi', ' heti', 'Tee uusi heti'], ['Tee ', 'uusi', 'heti', 'Tee uusi heti'], ['(', 'uusi', ')', '(uusi)'], ['Yksi.\n', 'Kaksi.', '', 'Yksi.\nKaksi.'], ['Tee', 'uusi', '.', 'Tee uusi.']]) assert.equal(before + fitted(before, words, after) + after, whole);
});
