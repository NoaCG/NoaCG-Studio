// guards: src/model/productionDelivery.ts
// The production a set delivery makes (docs/AGENT_SAVE.md §11), and what installing the same
// delivery's package again would repeat (spec AC-8, AC-9). Pure: no storage, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

// Dynamic, after the resolver: the module names its sibling by `.js`, as the server's emit needs.
const { addedToProduction, deliveredCopy, deliveredProduction, deliveryOverlap, nextUpdatedAt } = await import('../src/model/productionDelivery.ts');

const template = (name, fields = [{ field: 'f0', ftype: 'textfield', title: 'Name', value: `${name} default` }]) => ({
  name, type: 'lower-third', resolution: { width: 1920, height: 1080, label: '1920×1080' }, fps: 50,
  html: '<div id="f0"></div>', css: '', js: '', fields, settings: {}, assets: [], layers: [],
});
const graphics = ['Strap', 'Score', 'Clock'].map((name, i) => ({ id: `lib-${i}`, name, template: template(name) }));
const AT = '2026-10-16T09:00:00.000Z';
const minted = () => {
  let n = 0;
  return () => `id-${++n}`;
};

test('a production pools every delivered graphic, linked to its library record, on free layers from 20', () => {
  const show = deliveredProduction({ id: 'prod-1', at: AT, request: { name: '  Evening news ' }, graphics, mintId: minted() });
  assert.equal(show.id, 'prod-1');
  assert.equal(show.name, 'Evening news');
  assert.equal(show.version, 2);
  assert.equal(show.updatedAt, AT);
  assert.deepEqual(show.outputSetup, { v: 1, destinations: [] }, 'a new, unchosen output - nothing published');
  assert.deepEqual(show.graphics.map((g) => [g.name, g.graphicId, g.layer, g.type, g.savedAt]), [
    ['Strap', 'lib-0', 20, 'lower-third', AT],
    ['Score', 'lib-1', 21, 'lower-third', AT],
    ['Clock', 'lib-2', 22, 'lower-third', AT],
  ]);
  assert.equal(show.graphics[1].template, graphics[1].template, 'the pool holds a copy of the record\'s template');
  assert.ok(!('hostedSlug' in show) && !('outputSlug' in show) && !('publishedAt' in show), 'it is not published');
  // Without a rundown, one cue per graphic in pool order, seeded from the field defaults.
  assert.deepEqual(show.cues.map((c) => [c.label, c.sourceId, c.values.f0]), show.graphics.map((g) => [g.name, g.id, `${g.name} default`]));
});

test('an ordered rundown interleaves graphics, values over the defaults, and a graphic it never names still gets a row', () => {
  const show = deliveredProduction({
    id: 'prod-2', at: AT, graphics, mintId: minted(),
    request: {
      name: 'Match',
      layers: [30, 20],
      cues: [
        { graphic: 'Score', label: 'Kick-off 0-0', values: { f0: '0-0' } },
        { graphic: 'Strap', label: 'Anna', values: { f0: 'Anna' }, note: 'host', duration: 8 },
        { graphic: 'Score', label: 'Half time', values: {} },
      ],
    },
  });
  assert.deepEqual(show.graphics.map((g) => g.layer), [30, 20, 21], 'named layers kept, the rest take the free ones');
  const pool = new Map(show.graphics.map((g) => [g.id, g.name]));
  assert.deepEqual(show.cues.map((c) => [pool.get(c.sourceId), c.label, c.values.f0, c.note ?? null]), [
    ['Score', 'Kick-off 0-0', '0-0', null],
    ['Strap', 'Anna', 'Anna', 'host'],
    ['Score', 'Half time', 'Score default', null],
    ['Clock', 'Clock', 'Clock default', null],
  ]);
  assert.deepEqual(show.cues.map((c) => c.auto), [undefined, { after: 8, then: 'out' }, undefined, undefined], 'a duration is a timed Out');
  assert.equal(new Set([...show.graphics.map((g) => g.id), ...show.cues.map((c) => c.id)]).size, 7, 'every pool and cue id is its own');
  assert.throws(
    () => deliveredProduction({ id: 'p', at: AT, graphics, mintId: minted(), request: { name: 'x', cues: [{ graphic: 'Nope', label: 'a' }] } }),
    /not in this delivery/,
  );
});

const ITEM = (c) => c.repeat(64);
const code = (name) => ({ html: `<p>${name}</p>`, css: '', js: '' });
const library = [
  { id: 'lib-a', name: 'Strap', origin: { tool: 'noacg-cli', item: ITEM('a') }, template: code('Strap') },
  { id: 'lib-b', name: 'Score', origin: { tool: 'noacg-cli', item: ITEM('b') }, template: code('Score') },
  { id: 'lib-old', name: 'Clock', origin: { tool: 'noacg-cli' }, template: code('Clock') },
  { id: 'lib-studio', name: 'Bug', template: code('Bug') },
  { id: 'lib-gone', name: 'Ticker', deleted: true, origin: { tool: 'noacg-cli', item: ITEM('d') }, template: code('Ticker') },
  { id: 'lib-edited', name: 'Lower', origin: { tool: 'noacg-cli', item: ITEM('g') }, template: { ...code('Lower'), css: '.x{color:red}' } },
];
const item = (name, c) => ({ name, origin: c ? { item: ITEM(c) } : undefined, template: code(name) });

test('a delivered copy is found by its item identity and unchanged code, never by its name', () => {
  assert.equal(deliveredCopy(item('Strap', 'a'), library)?.id, 'lib-a');
  assert.equal(deliveredCopy(item('Ticker', 'd'), library), null, 'a deleted record is not a copy');
  assert.equal(deliveredCopy(item('Strap', 'e'), library), null);
  assert.equal(deliveredCopy(item('Strap'), library), null, 'no identity, no match - whatever the name');
  assert.equal(deliveredCopy(item('Lower', 'g'), library), null, 'edited since: the user\'s work now, not the package\'s graphic');
  // A save keeps a graphic's large pictures as files: the copy is known by either form.
  const inline = { ...item('Strap', 'a'), template: code('Strap with its picture inside') };
  assert.equal(deliveredCopy(inline, library), null);
  assert.equal(deliveredCopy({ ...inline, saved: code('Strap') }, library)?.id, 'lib-a');
  assert.equal(deliveredCopy({ ...item('Strap', 'a'), saved: code('another form') }, library)?.id, 'lib-a');
});

test('installing again names the production the delivery became, or the graphics identity cannot speak for', () => {
  const made = { id: 'show-1', deleted: false, graphics: [{ graphicId: 'lib-a' }, { graphicId: 'lib-b' }] };
  const both = [item('Strap', 'a'), item('Score', 'b')];
  assert.deepEqual(deliveryOverlap(both, library, [made]), { production: made, unidentified: [] });
  assert.deepEqual(deliveryOverlap(both, library, [{ ...made, deleted: true }]), { production: null, unidentified: [] }, 'a deleted production is not one');
  assert.deepEqual(deliveryOverlap(both.slice(0, 1), library, []), { production: null, unidentified: [] }, 'found by identity: Install pools it, no word needed');

  // No identity on the package: a same-named record made outside the studio may be this graphic.
  assert.deepEqual(deliveryOverlap([item('Strap'), item('Bug'), item('New')], library, [made]).unidentified, ['Strap']);
  // No identity on the library record (an older CLI's save): the same.
  assert.deepEqual(deliveryOverlap([item('Clock', 'c')], library, []).unidentified, ['Clock']);
  // The same identity, edited since: it may be there, so the user is asked.
  assert.deepEqual(deliveryOverlap([item('Lower', 'g')], library, []).unidentified, ['Lower']);
  // Both carry identities and they differ: different work, however alike the names.
  assert.deepEqual(deliveryOverlap([item('Strap', 'f')], library, []).unidentified, []);
});

// ── Added to an existing production (#3429) ────────────────────────────────────────────────

const existing = (extra = {}) => ({
  id: 'prod-9', name: 'Morning show', version: 2, updatedAt: '2026-12-01T10:00:00.000Z',
  hostedSlug: 'morning', publishedRecord: { digest: 'x' },
  graphics: [{ id: 'pool-a', name: 'Strap', layer: 20 }, { id: 'pool-b', name: 'Score', layer: 21 }],
  cues: [{ id: 'cue-a', sourceId: 'pool-a', label: 'Host', values: {} }, { id: 'cue-b', sourceId: 'pool-b', label: '0-0', values: {} }],
  ...extra,
});

test('an add pools each graphic under a free name and layer, stamped, with one seeded cue each, last', () => {
  const added = addedToProduction({ show: existing(), at: '2026-12-02T08:00:00.000Z', request: { name: 'Morning show' }, graphics, mintId: minted() });
  assert.equal(added.ok, true);
  assert.equal(added.first, false);
  assert.equal(added.updatedAt, '2026-12-02T08:00:00.000Z');
  // "Strap" and "Score" are taken by other graphics of the production, so the new ones take free names.
  assert.deepEqual(added.graphics.map((g) => [g.name, g.template.name, g.graphicId, g.layer, g.savedAt, g.designAt]), [
    ['Strap 2', 'Strap 2', 'lib-0', 22, added.updatedAt, added.updatedAt],
    ['Score 2', 'Score 2', 'lib-1', 23, added.updatedAt, added.updatedAt],
    ['Clock', 'Clock', 'lib-2', 24, added.updatedAt, added.updatedAt],
  ]);
  assert.deepEqual(added.cues.map((c) => [c.sourceId, c.label, c.values.f0]), [
    [added.graphics[0].id, 'Strap 2', 'Strap default'],
    [added.graphics[1].id, 'Score 2', 'Score default'],
    [added.graphics[2].id, 'Clock', 'Clock default'],
  ]);
});

test('an add takes the rundown it is given, names a free layer it is given, and goes first only when asked', () => {
  const added = addedToProduction({
    show: existing(), at: AT, mintId: minted(), graphics: graphics.slice(2),
    request: { name: 'x', layers: [40], cues: [{ graphic: 'Clock', label: 'Countdown', values: { f0: '10:00' }, duration: 30 }], first: true },
  });
  assert.equal(added.ok, true);
  assert.equal(added.first, true);
  assert.deepEqual(added.graphics.map((g) => g.layer), [40]);
  assert.deepEqual(added.cues.map((c) => [c.label, c.values.f0]), [['Countdown', '10:00']]);
  assert.deepEqual(added.cues[0].auto, { after: 30, then: 'out' });
});

test('an add counts each pool entry on the layer the studio airs it on, a missing or odd layer as 20', () => {
  const legacy = existing({ graphics: [{ id: 'old', name: 'Old' }, { id: 'odd', name: 'Odd', layer: '21.4' }] });
  const added = addedToProduction({ show: legacy, at: AT, request: { name: 'x' }, graphics: graphics.slice(0, 1), mintId: minted() });
  assert.deepEqual(added.graphics.map((g) => g.layer), [22]);
  const asked = addedToProduction({ show: legacy, at: AT, request: { name: 'x', layers: [20] }, graphics: graphics.slice(0, 1), mintId: minted() });
  assert.equal(asked.ok, false, 'layer 20 is the legacy entry\'s');
});

test('an add refuses when the production has too few free layers for the delivery', () => {
  const full = existing({ graphics: Array.from({ length: 99 }, (_, i) => ({ id: `p${i}`, name: `G${i}`, layer: i + 1 })) });
  const two = addedToProduction({ show: full, at: AT, request: { name: 'x' }, graphics: graphics.slice(0, 2), mintId: minted() });
  assert.equal(two.ok, false);
  assert.match(two.reason, /has 1 free layer and the delivery needs 2 more/);
  const one = addedToProduction({ show: full, at: AT, request: { name: 'x' }, graphics: graphics.slice(0, 1), mintId: minted() });
  assert.deepEqual(one.ok && one.graphics.map((g) => g.layer), [100]);
});

test('an add refuses a layer the production already uses, or one given twice', () => {
  const taken = addedToProduction({ show: existing(), at: AT, request: { name: 'x', layers: [21] }, graphics: graphics.slice(0, 1), mintId: minted() });
  assert.equal(taken.ok, false);
  assert.match(taken.reason, /Layer 21 is already taken in this production: two graphics on one layer/);
  const twice = addedToProduction({ show: existing(), at: AT, request: { name: 'x', layers: [30, 30] }, graphics: graphics.slice(0, 2), mintId: minted() });
  assert.equal(twice.ok, false);
  assert.match(twice.reason, /Layer 30 is already taken in this production by another graphic of this delivery/);
});

test('an add after a timed cue that takes the next one is refused, since it would go on air by itself; first is not', () => {
  const timed = existing({
    cues: [
      { id: 'cue-a', sourceId: 'pool-a', label: 'Host', values: {}, auto: { after: 8, then: 'next' } },
      // A server cue after it does not count: a timed end looks past it to the next graphic cue.
      { id: 'cue-s', sourceId: '', label: 'Clip', values: {}, source: 'playout' },
    ],
  });
  const last = addedToProduction({ show: timed, at: AT, request: { name: 'x' }, graphics: graphics.slice(0, 1), mintId: minted() });
  assert.equal(last.ok, false);
  assert.match(last.reason, /last graphic cue "Host" takes the next cue by itself when its timer ends/);
  // Nor does one that goes only when pressed, before it or as the last one with a timer of its own.
  const add = (cues) => addedToProduction({ show: existing({ cues }), at: AT, request: { name: 'x' }, graphics: graphics.slice(0, 1), mintId: minted() }).ok;
  const [host] = timed.cues;
  assert.equal(add([host, { ...host, id: 'cue-b', auto: undefined, onlyPressed: true }]), false);
  assert.equal(add([{ ...host, auto: undefined }, { ...host, id: 'cue-b', onlyPressed: true }]), true);
  assert.match(last.reason, /--first/);
  for (const then of ['out-next']) {
    const t = existing({ cues: [{ id: 'c', sourceId: 'pool-a', label: 'Host', values: {}, auto: { after: 3, then } }] });
    assert.equal(addedToProduction({ show: t, at: AT, request: { name: 'x' }, graphics: graphics.slice(0, 1), mintId: minted() }).ok, false);
  }
  // A timed end that only plays its own layer off takes nothing.
  const out = existing({ cues: [{ id: 'c', sourceId: 'pool-a', label: 'Host', values: {}, auto: { after: 3, then: 'out' } }] });
  assert.equal(addedToProduction({ show: out, at: AT, request: { name: 'x' }, graphics: graphics.slice(0, 1), mintId: minted() }).ok, true);
  assert.equal(addedToProduction({ show: timed, at: AT, request: { name: 'x', first: true }, graphics: graphics.slice(0, 1), mintId: minted() }).ok, true);
});

test('the stamp is the server clock, or one millisecond after a stored stamp from a clock running ahead', () => {
  assert.equal(nextUpdatedAt('2026-12-01T10:00:00.000Z', '2026-12-02T08:00:00.000Z'), '2026-12-02T08:00:00.000Z');
  assert.equal(nextUpdatedAt('2026-12-03T00:00:00.000Z', '2026-12-02T08:00:00.000Z'), '2026-12-03T00:00:00.001Z');
  assert.equal(nextUpdatedAt(undefined, '2026-12-02T08:00:00Z'), '2026-12-02T08:00:00.000Z');
  // An empty production (no pool, no rundown) takes graphics as any other.
  const empty = addedToProduction({ show: { name: 'e' }, at: AT, request: { name: 'e' }, graphics: graphics.slice(0, 1), mintId: minted() });
  assert.deepEqual(empty.ok && empty.graphics.map((g) => [g.name, g.layer]), [['Strap', 20]]);
});
