// guards: src/model/mediaName.ts
//
// MEDIA NAMES AND SIZES CASPARCG PLAYS BADLY, in Node. Pinned: spaces, Nordic letters, emoji and
// other characters make a name unsafe while plain names (folders included) pass; the suggested
// name drops accents, spells out letters that have no base letter, avoids a name already on the
// server, and is itself safe; a clip is flagged heavy only above the justified data rate.

import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { mediaNameSafe, safeMediaName, safeLeafName, mediaBitRate, mediaHeavy, HEAVY_BITS_PER_SECOND } = await import('../src/model/mediaName.ts');

test('safe names pass, folders included', () => {
  for (const name of ['GOAL_REPLAY', 'sports/hockey/goal-2', 'Intro.v2', 'AMB/BED_01']) assert.equal(mediaNameSafe(name), true, name);
});

test('spaces, Nordic letters, emoji and other characters are unsafe', () => {
  for (const name of ['goal replay', 'Mökkiläinen', 'Åland', 'Ærø', 'party 🎉', '🎉', 'news/kväll/intro', 'what?', 'a&b', 'tab\tname']) {
    assert.equal(mediaNameSafe(name), false, name);
  }
});

test('the suggested name', () => {
  assert.equal(safeMediaName('goal replay'), 'goal_replay');
  assert.equal(safeMediaName('Mökkiläinen  Ö'), 'Mokkilainen_O');
  assert.equal(safeMediaName('Åland'), 'Aland');
  assert.equal(safeMediaName('Ærø straße'), 'AEro_strasse');
  assert.equal(safeMediaName('party 🎉'), 'party');
  assert.equal(safeMediaName('take 2 ...'), 'take_2', 'no trailing dot: Windows drops it from a file name');
  assert.equal(safeMediaName('côn'), 'con_', 'not a name Windows reserves');
  assert.equal(safeMediaName('Intro..final cut'), 'Intro.final_cut');
  assert.equal(safeMediaName('🎉'), 'clip');
  assert.equal(safeMediaName('Uutiset/kväll intro'), 'Uutiset/kvall_intro');
  assert.equal(safeMediaName('Häät (final)!'), 'Haat_final');
  assert.equal(safeMediaName('GOAL_REPLAY'), 'GOAL_REPLAY');
});

test('the suggestion avoids a name already on the server, ignoring case', () => {
  assert.equal(safeMediaName('goal replay', ['GOAL_REPLAY']), 'goal_replay_2');
  assert.equal(safeMediaName('goal replay', ['goal_replay', 'GOAL_REPLAY_2']), 'goal_replay_3');
  assert.equal(safeMediaName('goal replay', ['goal replay']), 'goal_replay');
});

test('a file is renamed in its own folder: free among its siblings, even under an unsafe folder', () => {
  const listed = ['KVÄLL/goal replay', 'KVÄLL/goal_replay', 'KVALL/goal_replay_2', 'goal_replay_2', 'KVÄLL/sub/goal_replay_2'];
  assert.equal(safeLeafName('KVÄLL/goal replay', listed), 'goal_replay_2');
  assert.equal(safeLeafName('kväll/GOAL REPLAY', listed), 'GOAL_REPLAY_2', 'folder compared ignoring case');
  assert.equal(safeLeafName('goal replay', listed), 'goal_replay');
  assert.equal(safeLeafName('goal replay', ['goal_replay']), 'goal_replay_2');
});

test('every suggestion is itself safe', () => {
  for (const name of ['goal replay', 'Mökki/Ä Ö', '🎉/🎉', ' . leading', 'x..y', '-dash', 'ünïcödé ñ']) {
    assert.equal(mediaNameSafe(safeMediaName(name)), true, `${name} -> ${safeMediaName(name)}`);
  }
});

test('a clip is heavy only above the threshold', () => {
  const seconds = 10;
  const at = (mbit) => ({ kind: 'movie', bytes: (mbit * 1e6 * seconds) / 8, frames: 25 * seconds, fps: 25 });
  assert.equal(HEAVY_BITS_PER_SECOND, 500e6);
  assert.equal(Math.round(mediaBitRate(at(367))), 367e6);
  assert.equal(mediaHeavy(at(367)), false, 'ProRes 422 HQ 1080p50');
  assert.equal(mediaHeavy(at(15)), false, 'H.264');
  assert.equal(mediaHeavy(at(830)), true, 'uncompressed 1080p25');
  assert.equal(mediaHeavy({ ...at(830), kind: 'MOVIE' }), true, 'kind in any case');
  assert.equal(mediaHeavy({ ...at(830), kind: 'still' }), false, 'a still');
  assert.equal(mediaHeavy({ ...at(830), kind: 'audio' }), false, 'audio');
  assert.equal(mediaHeavy({ kind: 'movie', bytes: 1e12 }), false, 'length unknown');
  assert.equal(mediaHeavy({ kind: 'movie', bytes: 1e12, frames: 0, fps: 25 }), false, 'no frames');
});
