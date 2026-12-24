// guards: src/model/deliveredCues.ts, src/model/productionDelivery.ts, src/model/deliveryPlan.ts
// The rows of a delivered rundown that are not graphics (docs/work-specs/agent-whole-show/spec.md): each is
// stored locked or waiting for its file, and a wrong one is refused by name. Pure: no storage, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { readDevices, readShowRow } = await import('../src/model/deliveredCues.ts');
const { deliveredProduction, refusedOnExisting } = await import('../src/model/productionDelivery.ts');
const { planDelivery } = await import('../src/model/deliveryPlan.ts');
const { readControl, readLocked, readWanted } = await import('../src/model/controlCue.ts');
const { shownControl } = await import('../src/model/heldCue.ts');

const DESK = { name: 'Lighting desk', host: '192.168.1.40', port: 8000 };
const row = (raw) => readShowRow({ label: 'Go', ...raw }, [DESK]);
const http = (url, more = {}) => ({ http: { url, ...more } });
const COMPANION = { page: 1, row: 0, column: 2, name: 'Wide', pageName: 'Cameras' };

test('a rundown of graphics, device messages and clips keeps its order, and every message is locked', () => {
  const cues = [
    { label: 'Lights up', ...row({ osc: { device: 'Lighting desk', address: '/cue/go', args: ['main', 5, { f: 0.5 }], out: { address: '/cue/off' } } }), note: 'on the word' },
    { graphic: 'Strap', label: 'Anna' },
    { label: 'Sting', ...row({ midi: { type: 'note-on', channel: 1, data1: 60 } }) },
    { label: 'Desk', ...row({ midi: { type: 'show', show: { command: 'go', cue: '12.10' } } }) },
    { label: 'Wide shot', ...row({ companion: COMPANION }) },
    { label: 'Door', ...row(http('http://10.0.0.5/open', { body: 'x' })) },
    { label: 'Film', ...row({ clip: { name: 'Sponsor film, 20 s' } }) },
  ];
  let n = 0;
  const template = { name: 'Strap', type: 'lower-third', fields: [] };
  const show = deliveredProduction({
    id: 'p', at: '2026-12-24T10:00:00.000Z', mintId: () => `id-${++n}`,
    graphics: [{ id: 'lib', name: 'Strap', template }],
    request: { name: 'Gala', devices: [DESK, { name: 'Sound' }], cues, folders: [{ name: 'Opening', cues: ['Lights up', 'Anna'], mode: 'together' }] },
  });
  assert.deepEqual(show.cues.map((c) => c.label), cues.map((c) => c.label));
  assert.deepEqual(show.oscDestinations.map(({ name, host, port }) => [name, host, port]), [['Lighting desk', '192.168.1.40', 8000], ['Sound', '', 8000]]);
  assert.equal(show.cues[0].note, 'on the word');
  assert.equal(show.cues[0].folderId, show.cues[1].folderId);
  const devices = show.cues.filter((c) => c.control?.kind === 'held');
  assert.equal(devices.length, 5);
  for (const cue of show.cues.filter((c) => c.control)) {
    assert.deepEqual([cue.source, cue.sourceId, cue.values], ['control', '', {}], cue.label);
    assert.equal(readControl(cue.control), null, `${cue.label}: a Take finds nothing to send`);
  }
  for (const cue of devices) {
    assert.ok(readLocked(cue.control), cue.label);
    assert.ok(shownControl(cue.control), `${cue.label}: the studio reads the message it was given`);
    assert.ok(!('sent' in cue.control), 'nothing counts as tested');
  }
  assert.deepEqual(shownControl(devices[0].control), {
    v: 1, kind: 'osc', destinationId: show.oscDestinations[0].id, address: '/cue/go',
    args: [{ type: 's', value: 'main' }, { type: 'i', value: '5' }, { type: 'f', value: '0.5' }], out: { address: '/cue/off', args: [] },
  });
  assert.equal(shownControl(devices[2].control).show.cue, '12.10');
  assert.deepEqual(readWanted(show.cues[6].control), { v: 1, kind: 'wanted', file: 'clip', name: 'Sponsor film, 20 s' });
});

test('a row says what is wrong with it, and nothing it holds is dropped in silence', () => {
  const refused = [
    [{ osc: { device: 'Desk', address: '/go' } }, /"Desk", which is not one of the `devices`: "Lighting desk"/],
    [{ osc: { address: '/go' } }, /names its `device`/],
    [{ osc: { device: 'Lighting desk', address: 'go' } }, /starts with \//],
    [{ osc: { device: 'Lighting desk', address: '/go', args: [0.5] } }, /\{ "f": 0\.5 \}/],
    [{ osc: { device: 'Lighting desk', address: '/go', out: { address: '/a b' } } }, /`out`: .*no spaces/],
    [{ osc: { device: 'Lighting desk', address: '/go', destinationId: 'x' } }, /has no `destinationId`/],
    [http('ftp://10.0.0.5/'), /http:\/\/ or https:\/\//],
    [http('http://me:secret@10.0.0.5/'), /user name or password/],
    [http('http://10.0.0.5/', { headers: {} }), /has no `headers`/],
    [http('http://10.0.0.5/', { method: 'TRACE' }), /`method` is one of/],
    [{ midi: { type: 'note-on', channel: 1 } }, /needs `data1`/],
    [{ midi: { type: 'note-on', data1: 60 } }, /needs its `channel`/],
    [{ midi: { type: 'show', show: { command: 'go', cue: 12.5 } } }, /written as a text/],
    [{ midi: { type: 'note-on', channel: 1, data1: 200 } }, /from 0 to 127/],
    [{ midi: { type: 'control', channel: 1, data1: 7 } }, /needs `data2`/],
    [{ midi: { type: 'show' } }, /needs `show`/],
    [{ midi: { type: 'show', show: { command: 'fire' } } }, /`show\.command` is one of/],
    [{ companion: { ...COMPANION, page: 0 } }, /`page` \(from 1\)/],
    [{ companion: { page: 1, row: 0, column: 2 } }, /needs the button's `name`/],
    [{ companion: { ...COMPANION, address: 'http://x' } }, /Companion’s address/],
    [{ clip: { name: '' } }, /which file is wanted/],
    [{ clip: { name: 'a', path: 'C:/film.mp4' } }, /has no `path`/],
    [{ clip: { name: 'a' }, osc: {} }, /holds `osc` and `clip`/],
    [{ clip: { name: 'a' }, duration: 5 }, /has `duration` beside `clip`/],
    [{ midi: { type: 'note-on', channel: 1, data1: 60 }, channel: 5 }, /has `channel` beside `midi`/],
    [http('http://10.0.0.5/', { method: 'GET', body: 'x' }), /a GET has no `body`/],
    [http('http://10.0.0.5/', { body: 'a\0' }), /cannot be stored/],
    [{ clip: { name: 'a\ud800' } }, /cannot be stored/],
    [{ midi: { type: 'note-on', channel: 1, data1: 60, port: 'x'.repeat(201) } }, /at most 200/],
    [{ companion: { ...COMPANION, pageName: undefined } }, /needs `pageName`/],
    [{ companion: { ...COMPANION, row: 5000 } }, /`row` and `column`/],
    [{ osc: 'go' }, /must be an object/],
  ];
  for (const [raw, why] of refused) {
    const read = row(raw);
    assert.equal(typeof read, 'string', JSON.stringify(raw));
    assert.match(read, why);
  }
  // Stored as the browser reads it: a hidden character or another spelling of a host is not kept.
  assert.equal(row(http('http://2130706433/a b')).http.url, 'http://127.0.0.1/a%20b');
  assert.equal(row({ companion: { ...COMPANION, name: 'Wide\nshot ' } }).companion.name, 'Wide shot');
  assert.equal(row({ companion: { ...COMPANION, name: undefined, anyName: true } }).companion.anyName, true);
});

test('a device may come without its address, and its cue then waits for one; a wrong or repeated device is refused', () => {
  assert.deepEqual(readDevices([{ name: ' Desk ' }]), [{ name: 'Desk' }]);
  assert.deepEqual(readDevices(undefined), []);
  for (const [raw, why] of [
    ['x', /must be a list/], [[{}], /Device 1 needs a name/], [[{ name: 'a' }, { name: 'a' }], /both named "a"/],
    [[{ name: 'a', port: 0 }], /Device "a": .*port/i], [[{ name: 'a', ip: '1' }], /has no `ip`/], [[{ name: 'a', host: '10.0.0.1:9000' }], /goes in `port`/], [Array.from({ length: 51 }, (_, i) => ({ name: `${i}` })), /At most 50/],
  ]) assert.match(readDevices(raw), why);
});

test('an existing production refuses these rows, and a plan says what each still needs', () => {
  const request = { name: 'News', cues: [{ graphic: 'Strap', label: 'Anna' }, { label: 'Film', clip: { name: 'Film', kind: 'clip' } }, { label: 'Go', http: { method: 'GET', url: 'http://10.0.0.5/' } }] };
  assert.match(refusedOnExisting(request), /device cues and clips come with a new production/);
  assert.match(refusedOnExisting({ name: 'News', devices: [DESK] }), /device cues and clips/);
  const plan = (show) => planDelivery({ show, request, graphics: [{ name: 'Strap', type: 'lower-third' }], records: [] });
  assert.deepEqual(plan(null).cues, [{ graphic: 'Strap', label: 'Anna' }, { label: 'Film', needs: 'file' }, { label: 'Go', needs: 'approval' }]);
  const onto = plan({ name: 'News', graphics: [], cues: [] });
  assert.deepEqual(onto.onlyForNew, ['cues']);
  assert.match(onto.refused, /device cues and clips/);
});
