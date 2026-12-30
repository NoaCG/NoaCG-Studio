// The running order in a backup file, as it comes back into a project.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joined, leftBehind, namesFor, showIn } from '../src/backup.mjs';
import { fault } from '../src/show.mjs';

const pack = (more, ...names) => ({ format: 'noacg-pack', version: 1, graphics: names.map((name) => ({ name })), ...more });
const cue = (graphic, label = graphic, more = {}) => ({ graphic, label, ...more });

test('cues, folders and pins come back as they were', () => {
  const show = { cues: [cue('Strap', 'Anna', { values: { f0: 'Anna' }, note: 'After the jingle', duration: 5 }), cue('Clock')], folders: [{ name: 'Guests', cues: ['Anna'] }], pins: [{ cue: 'Anna' }, { folder: 'Guests' }] };
  const read = showIn(pack(show, 'Strap', 'Clock'));
  assert.deepEqual(read, { show, left: [], stays: null });
  assert.equal(leftBehind(read.left), undefined);
});

test('only what is known is taken of a file from anybody, and what stays behind has a name', () => {
  const evil = JSON.parse('{"graphic":"Strap","label":"Anna","values":{"f0":"a","f1":{"x":1}},"osc":{"device":"x"},"__proto__":{"y":1},"hotkey":"F1","note":5,"duration":"long"}');
  const { show, left } = showIn(pack({ cues: [evil, 'row', null, cue('Gone'), cue(7), cue('Strap', 7)], pins: 'all', data: { a: {} }, brand: {}, soundAssets: [] }, 'Strap'), ['Poll']);
  assert.deepEqual(show, { cues: [{ graphic: 'Strap', label: 'Anna', values: { f0: 'a' } }] });
  assert.deepEqual(left, ['“Poll”, which opens only in NoaCG Playout', 'pins', '5 cues', 'shared data', 'the brand', 'sounds', 'settings of cues that only Playout has']);
  for (const cues of [undefined, null, {}, 'x', []]) assert.equal(showIn(pack({ cues }, 'Strap')).show, null);
  assert.equal(showIn(pack({ cues: Array.from({ length: 5000 }, (_, i) => cue('Strap', `Cue ${i}`)) }, 'Strap')).show.cues.length, 2000);
  assert.match(showIn(pack({ cues: [cue('Strap', 'Anna', { note: 'x'.repeat(501) })] }, 'Strap')).left.join(), /notes that are too long/);
});

test('a graphic can bring its own cues, and what does not fit goes, the least first', () => {
  const each = { format: 'noacg-pack', graphics: [{ name: 'Strap', cues: [{ label: 'Anna' }, { label: 'Ben' }] }, { name: 'Clock' }] };
  assert.deepEqual(showIn(each).show.cues, [cue('Strap', 'Anna'), cue('Strap', 'Ben')]);
  // A pin of a cue that is not there, and folders that are right.
  const { show, left } = showIn(pack({ cues: [cue('Strap', 'Anna')], folders: [{ name: 'Guests', cues: ['Anna'] }], pins: [{ cue: 'Nobody' }] }, 'Strap'));
  assert.deepEqual([show.folders?.length, show.pins, left], [1, undefined, ['pins']]);
});

test('which graphics stay up is read from the layers, where Creator can say it', () => {
  const on = (...layers) => showIn({ format: 'noacg-pack', graphics: layers.map((layer, i) => ({ name: `G${i}`, ...(layer && { layer }) })) }).stays;
  assert.deepEqual(on(20, 20, 21, 19), { G0: false, G1: false, G2: true, G3: 'behind' });
  assert.deepEqual([on(), on(null, null), on(20, 21), on(20, 20, 21, 21)], [null, null, null, 'other']);
  // What lies behind the others does so also where none gives way.
  assert.deepEqual(on(10, 20, 21), { G0: 'behind', G1: true, G2: true });
  // By the order of the cues, and where that is another one it is said.
  const by = (...cues) => (({ stays, left }) => [stays, left])(showIn({ format: 'noacg-pack', graphics: [{ name: 'A', layer: 21 }, { name: 'B', layer: 20 }], cues: cues.map((one) => cue(one)) }));
  assert.deepEqual(by('B', 'A'), [{ A: true, B: true }, []]);
  assert.deepEqual(by('A', 'B'), [{ A: true, B: false }, []], 'the lowest one gives way, to nobody');
  assert.deepEqual(showIn({ format: 'noacg-pack', graphics: [22, 21, 20].map((layer) => ({ name: `G${layer}`, layer })) }).left, ['which graphic lies over which']);
});

test('a name that is taken gets a number, also one that is only planned', () => {
  const rundown = { cues: [cue('Later', 'Later'), cue('Strap', 'Goal')] };
  assert.deepEqual(namesFor(['Strap', 'Later', 'Goal', 'New', ' Strap '], ['Strap', 'Strap 2'], rundown), ['Strap 3', 'Later 2', 'Goal 2', 'New', 'Strap 4']);
});

test('the order of a file comes behind the one of the project, and each cue still means its own graphic', () => {
  const rundown = { cues: [cue('Strap', 'Anna')], folders: [{ name: 'Guests', cues: ['Anna'] }], pins: [{ cue: 'Anna' }] };
  const { show } = showIn(pack({ cues: [cue('Strap', 'Anna'), cue('Strap', 'Ben')], folders: [{ name: 'Guests', cues: ['Anna', 'Ben'] }], pins: [{ cue: 'Anna' }, { folder: 'Guests' }] }, 'Strap'));
  const before = structuredClone(rundown);
  const came = joined(rundown, show, new Map([['Strap', 'Strap 2']]), ['Strap', 'Bug']);
  assert.deepEqual(came, { left: [], rundown: {
    // The one without a cue would else go behind those that came.
    cues: [cue('Strap', 'Anna'), cue('Bug'), cue('Strap 2', 'Anna 2'), cue('Strap 2', 'Ben')],
    folders: [{ name: 'Guests', cues: ['Anna'] }, { name: 'Guests 2', cues: ['Anna 2', 'Ben'] }],
    pins: [{ cue: 'Anna' }, { cue: 'Anna 2' }, { folder: 'Guests 2' }],
  } });
  assert.equal(fault(came.rundown, ['Strap', 'Bug', 'Strap 2']), null);
  assert.deepEqual(rundown, before, 'the one before stays for Undo');
});

test('a running order that needs a repair stays as it is, and an empty project takes the order alone', () => {
  const show = { cues: [cue('Clock')] };
  const names = new Map([['Clock', 'Clock']]);
  const broken = joined({ cues: [cue('Strap', 'Anna')], pins: [{ cue: 'Nobody' }] }, show, names, ['Strap']);
  assert.equal(broken.rundown, null);
  assert.match(leftBehind(broken.left), /^Not taken from the file: the running order, because rundown\.json in this project needs a repair first\.$/);
  assert.deepEqual(joined(null, show, names, []).rundown, show);
});
