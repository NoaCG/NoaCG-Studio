// guards: src/control/connectorReview.ts, src/control/sourceMapping.ts, src/model/productionData.ts, src/model/shows.ts
//
// THE CONNECT REVIEW FOR A CONNECTOR (docs/work-specs/playout-api-mapping/spec.md, E5.2; AC-1,
// AC-3, AC-4), in Node against the real modules:
//   - what a nested sample offers, under its own words, and its bounds at their edges;
//   - the proposal: a key naming the field first, then a name, a single list for a list field;
//   - the one write: the recipe for every leaf still bound, stamped with the source's own config
//     revision, rebuilt from known keys only (a token cannot reach a show or an export), let
//     through only when readSourceRecipe reads it, and fenced on the configuration the review read;
//   - a stored recipe this build cannot read refuses the save, so no other graphic's output is
//     dropped (issue #1691), naming the graphics an explicit replace would change; the replace
//     keeps each output that still reads and drops only the rest (issue #2916); and
//     model/shows.ts `connectConnectorSource` writes only a recipe for this source and config
//     revision, of this version;
//   - a changed schema marks the mapping for repair and keeps its binding;
//   - the sample read: through the agent when one holds the source, the hosted fetcher otherwise,
//     never applied, and the data key never sent to the hosted fetcher.
// The browser walk is e2e/production-api-mapping.spec.ts; the agent's sample through the real route
// and database is e2e/configured/external-data-connector.spec.ts.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import './lib/tsResolve.mjs';

const review = await import('../src/control/connectorReview.ts');
const mapping = await import('../src/control/sourceMapping.ts');

const SAMPLE = {
  match: { home: { name: 'HIFK', score: 2 }, away: { name: 'Tappara', score: 1 }, period: 3, final: false },
  f2: 'Kaisaniemi',
  scorers: [
    { id: 'p1', name: 'Aino', team: 'HIFK', minute: 12 },
    { id: 'p2', name: 'Eero', team: 'Tappara', minute: 30 },
  ],
};

describe('registering a source only its agent can read (#1734)', () => {
  const make = (over = {}) => review.agentRegistration({ id: 'election', label: 'Results', endpoint: 'https://127.0.0.1:8443/results', taken: [], ...over });

  test('its id, name and address, at config revision 1, with no mapping', () => {
    assert.deepEqual(make(), {
      source: { id: 'election', kind: 'external', label: 'Results', config: { v: 1, configRevision: 1, endpoint: 'https://127.0.0.1:8443/results' }, registered: true },
    });
    assert.equal(make({ label: ' ' }).source.label, 'election');
  });

  test('an id a path cannot hold, an id in use, and an address the agent would refuse are errors', () => {
    for (const id of ['', 'a.b', 'two words', '-x', 'x'.repeat(65)]) assert.match(make({ id }).error, /source id takes/);
    assert.match(make({ taken: ['election'] }).error, /already has a source/);
    for (const query of ['api_key=1', 'token=1', 'access_token=1', 'key=1']) assert.match(make({ endpoint: `https://results.example/v1?${query}` }).error, /carries a key/);
    assert.equal(make({ endpoint: 'https://results.example/v1?race=7' }).source.config.endpoint, 'https://results.example/v1?race=7');
    for (const endpoint of ['http://10.0.0.5/results', 'https://user:pass@results.example/', 'results']) assert.match(make({ endpoint }).error, /https addresses only/);
  });
});

describe('what a sample offers', () => {
  test('every value under the fewest words that name it alone, a field id as its stable key, and each list of records whole', () => {
    const { scalars, collections } = review.jsonOffers('e1', SAMPLE);
    assert.deepEqual(
      scalars.map((s) => [s.path, s.label, s.sample, s.key]),
      [
        ['external.e1.match.home.name', 'home name', 'HIFK', undefined],
        ['external.e1.match.home.score', 'home score', '2', undefined],
        ['external.e1.match.away.name', 'away name', 'Tappara', undefined],
        ['external.e1.match.away.score', 'away score', '1', undefined],
        ['external.e1.match.period', 'period', '3', undefined],
        ['external.e1.match.final', 'final', 'false', undefined],
        ['external.e1.f2', 'f2', 'Kaisaniemi', 'f2'],
      ],
    );
    assert.deepEqual(collections, [{ path: 'external.e1.scorers', from: 'scorers', label: 'scorers', keys: ['id', 'name', 'team', 'minute'], id: 'id' }]);
  });

  test('null, a key the recipe cannot name, an empty list and a list that is not records are not offered', () => {
    const { scalars, collections } = review.jsonOffers('e1', { a: null, 'b c': 1, 'd.e': 2, empty: [], loose: ['x', 'y'], mixed: [{ a: 1 }, 2], ok: 0 });
    assert.deepEqual(scalars.map((s) => s.path), ['external.e1.ok']);
    assert.deepEqual(collections, []);
    assert.deepEqual(review.jsonOffers('e1', [1, 2]), { scalars: [], collections: [] }, 'a sample that is not an object offers nothing');
  });

  test('the record key: id or key when unique, else the first unique key, else none', () => {
    const key = (items) => review.jsonOffers('e1', { l: items }).collections[0].id;
    assert.equal(key([{ name: 'a', key: 1 }, { name: 'b', key: 2 }]), 'key');
    assert.equal(key([{ id: 1, name: 'a' }, { id: 1, name: 'b' }]), 'name');
    assert.equal(key([{ a: 1 }, { a: 1 }]), null);
    assert.equal(key([{ id: 1 }, { id: '1' }]), 'id', '1 and "1" are two ids');
  });

  test('bounds at their edges: 200 values, 20 lists, 8 keys deep', () => {
    const wide = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`k${i}`, i]));
    assert.equal(review.jsonOffers('e1', wide).scalars.length, review.MAX_OFFERS);
    assert.equal(review.MAX_OFFERS, 200);
    const lists = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`l${i}`, [{ a: i }]]));
    assert.equal(review.jsonOffers('e1', lists).collections.length, review.MAX_COLLECTIONS);
    assert.equal(review.MAX_COLLECTIONS, 20);
    const deep = (n) => {
      let v = 'x';
      for (let i = 0; i < n - 1; i += 1) v = { d: v };
      return { d: v };
    };
    assert.equal(review.jsonOffers('e1', deep(8)).scalars.length, 1, 'a value 8 keys deep is offered');
    assert.equal(review.jsonOffers('e1', deep(9)).scalars.length, 0, 'one 9 keys deep is not: a recipe could not read it');
    assert.equal(mapping.readSourceRecipe({ v: 1, sourceId: 'e1', configRevision: 1, outputs: { v: { from: review.jsonOffers('e1', deep(8)).scalars[0].path.slice('external.e1.'.length) } } }, 'e1', 1).status, 'ok');
  });

  test('a hostile sample costs a bounded walk', () => {
    const huge = { list: Array.from({ length: 200_000 }, (_, i) => ({ id: i, v: i })), wide: Object.fromEntries(Array.from({ length: 100_000 }, (_, i) => [`k${i}`, { x: i }])) };
    const t0 = performance.now();
    const out = review.jsonOffers('e1', huge);
    assert.ok(performance.now() - t0 < 1000, 'well under a second');
    assert.ok(out.scalars.length <= review.MAX_OFFERS && out.collections.length <= 1);
  });
});

const FIELDS = [
  { key: 'f0', label: 'Home score' },
  { key: 'f1', label: 'Away name' },
  { key: 'f2', label: 'Venue' },
  { key: 'f3', label: 'Clock' },
];

describe('the proposal', () => {
  test('a key naming the field first, then a unique name; a field nothing matches is unmatched', () => {
    const rows = review.proposeConnector(FIELDS, review.jsonOffers('e1', SAMPLE), {}, {}, () => false, () => true);
    assert.deepEqual(rows.map((r) => [r.fieldId, r.status, r.path]), [
      ['f0', 'name', 'external.e1.match.home.score'],
      ['f1', 'name', 'external.e1.match.away.name'],
      ['f2', 'key', 'external.e1.f2'],
      ['f3', 'unmatched', null],
    ]);
  });

  test('a list field takes a list, never a value; the sample\'s one list is its candidate', () => {
    const rows = review.proposeConnector([{ key: 'f0', label: 'Lines' }, { key: 'f1', label: 'scorers' }], review.jsonOffers('e1', SAMPLE), {}, { f0: 'lines' }, () => false, () => true);
    assert.deepEqual(rows.map((r) => [r.status, r.path]), [['name', 'external.e1.scorers'], ['unmatched', null]]);
  });

  test('a field prepared messages use is refused; a value the field cannot hold is never proposed', () => {
    const rows = review.proposeConnector(FIELDS.slice(0, 2), review.jsonOffers('e1', SAMPLE), {}, {}, (f) => f === 'f1', (f, text) => /^\d+$/.test(text));
    assert.deepEqual(rows.map((r) => r.status), ['name', 'refused']);
  });
});

const GRAPHIC = 'Scorebug';
const rowsFor = (bindings = {}, fields = FIELDS, adapters = {}) =>
  review.proposeConnector(fields, review.jsonOffers('e1', SAMPLE), bindings[GRAPHIC] ?? {}, adapters, () => false, () => true);
const plan = (over = {}) =>
  review.connectorPlan({
    graphic: GRAPHIC,
    bindings: {},
    source: { id: 'e1', label: 'Results', endpoint: 'https://results.example/live' },
    rows: rowsFor(over.bindings),
    choices: {},
    collections: review.jsonOffers('e1', SAMPLE).collections,
    adapters: {},
    columns: {},
    ...over,
  });

describe('the one write', () => {
  test('a new source: its registration at config revision 1 with the recipe for every connected leaf', () => {
    const p = plan();
    assert.deepEqual(p.source, {
      id: 'e1',
      kind: 'external',
      label: 'Results',
      config: {
        v: 1,
        configRevision: 1,
        endpoint: 'https://results.example/live',
        mapping: { v: 1, sourceId: 'e1', configRevision: 1, outputs: { 'match.home.score': { from: 'match.home.score' }, 'match.away.name': { from: 'match.away.name' }, f2: { from: 'f2' } } },
      },
    });
    assert.equal(p.fence, null);
    assert.deepEqual(p.entries.map((e) => [e.fieldId, e.path]), [['f0', 'external.e1.match.home.score'], ['f1', 'external.e1.match.away.name'], ['f2', 'external.e1.f2']]);
    assert.equal(mapping.readSourceRecipe(p.source.config.mapping, 'e1', 1).status, 'ok');
    // The sample evaluates, through the recipe, to exactly what the preview shows.
    const out = mapping.projectSource({ sourceId: 'e1', payload: SAMPLE, bindings: p.bindings, fieldsOf: () => null, mapping: p.source.config.mapping, configRevision: 1 });
    assert.deepEqual(out.writes, { 'external.e1.f2': 'Kaisaniemi', 'external.e1.match.away.name': 'Tappara', 'external.e1.match.home.score': '2' });
  });

  test('a list: its record key, the columns picked, and its native list registered', () => {
    const fields = [{ key: 'f0', label: 'Lines' }];
    const p = plan({ rows: rowsFor({}, fields, { f0: 'lines' }), adapters: { f0: 'lines' }, columns: { f0: ['team'] } });
    assert.deepEqual(p.source.config.lists, { scorers: 'lines' });
    assert.deepEqual(p.source.config.mapping.outputs, { scorers: { from: 'scorers', id: 'id', columns: [{ from: 'team' }] } });
    // A reconnect with no pick keeps the columns the source already reads for the leaf.
    const stored = { v: 1, configRevision: 1, endpoint: 'https://results.example/live', lists: { scorers: 'lines' }, mapping: p.source.config.mapping };
    const again = plan({ bindings: { [GRAPHIC]: { f0: 'external.e1.scorers' } }, source: { id: 'e1', label: 'Results', config: stored }, rows: rowsFor({ [GRAPHIC]: { f0: 'external.e1.scorers' } }, fields, { f0: 'lines' }), adapters: { f0: 'lines' } });
    assert.deepEqual(again.source.config.mapping.outputs.scorers.columns, [{ from: 'team' }]);
    const auto = plan({ rows: rowsFor({}, fields, { f0: 'schedule' }), adapters: { f0: 'schedule' } });
    assert.deepEqual(auto.source.config.mapping.outputs.scorers.columns, [{ from: 'name' }, { from: 'team' }], 'a schedule row has two cells, after the record key');
  });

  test('a reused source keeps its config revision and stamps the recipe with it; another graphic keeps its outputs', () => {
    const bindings = { Ticker: { f0: 'external.e1.scorers' }, Gone: {} };
    const stored = {
      v: 1,
      configRevision: 4,
      endpoint: 'https://results.example/live',
      lists: { scorers: 'lines', dropped: 'lines' },
      mapping: { v: 1, sourceId: 'e1', configRevision: 4, outputs: { scorers: { from: 'scorers', id: 'id', columns: [{ from: 'name' }] }, dropped: { from: 'x', columns: [{ from: 'a' }] } } },
    };
    const p = plan({ bindings, source: { id: 'e1', label: 'Results', config: stored } });
    assert.equal(p.source.config.configRevision, 4);
    assert.equal(p.source.config.mapping.configRevision, 4);
    assert.deepEqual(p.source.config.mapping.outputs.scorers, stored.mapping.outputs.scorers, 'the ticker reads as before');
    assert.equal(p.source.config.mapping.outputs.dropped, undefined, 'a leaf nobody reads any more leaves the recipe');
    assert.deepEqual(p.source.config.lists, { scorers: 'lines' });
    assert.equal(p.fence, JSON.stringify(stored), 'the write is fenced on the configuration as read');
  });

  test('nothing but the registration\'s own keys is written: a token is dropped, a local destination refused', () => {
    const stored = { v: 1, configRevision: 1, endpoint: 'https://results.example/live', token: 'SECRET-TOKEN', headers: { authorization: 'Bearer SECRET-TOKEN' } };
    const p = plan({ source: { id: 'e1', label: 'Results', config: stored } });
    assert.doesNotMatch(JSON.stringify(p.source), /SECRET-TOKEN|headers/);
    assert.deepEqual(Object.keys(p.source.config).sort(), ['configRevision', 'endpoint', 'mapping', 'v']);
    assert.match(plan({ source: { id: 'e1', label: 'Results', config: { ...stored, mode: 'local' } } }).error, /no configuration this build reads/);
    assert.match(plan({ source: { id: 'e1', label: 'Results', config: { ...stored, lists: { scorers: 'standings' } } } }).error, /no configuration/, 'an adapter the route refuses');
  });

  test('a recipe the reader would refuse is never written: too many outputs is an error, not a write', () => {
    const many = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`v${i}`, i]));
    const fields = Array.from({ length: 33 }, (_, i) => ({ key: `f${i}`, label: `v${i}` }));
    const rows = review.proposeConnector(fields, review.jsonOffers('e1', many), {}, {}, () => false, () => true);
    const p = review.connectorPlan({ graphic: GRAPHIC, bindings: {}, source: { id: 'e1', label: 'R', endpoint: 'https://x.example' }, rows, choices: {}, collections: [], adapters: {}, columns: {} });
    assert.match(p.error, /1 to 32 outputs/);
    const fits = review.connectorPlan({ graphic: GRAPHIC, bindings: {}, source: { id: 'e1', label: 'R', endpoint: 'https://x.example' }, rows: rows.slice(0, 32), choices: {}, collections: [], adapters: {}, columns: {} });
    assert.equal(Object.keys(fits.source.config.mapping.outputs).length, 32);
  });

  test('a later configuration is not rebuilt; disconnecting every field leaves no recipe', () => {
    assert.match(plan({ source: { id: 'e1', label: 'R', config: { v: 2, configRevision: 'x' } } }).error, /no configuration/);
    const bindings = { [GRAPHIC]: { f0: 'external.e1.match.home.score' } };
    const p = plan({ bindings, choices: { f0: null, f1: null, f2: null, f3: null } });
    assert.deepEqual(p.entries, [{ graphic: GRAPHIC, fieldId: 'f0', path: null }]);
    assert.equal(p.source.config.mapping, undefined);
  });
});

describe('a reconnect keeps what the source already reads', () => {
  const fields = [{ key: 'f0', label: 'Lines' }];
  const bindings = { [GRAPHIC]: { f0: 'external.e1.scorers', f1: 'external.e1.match.home.score' } };
  const shares = { from: 'match.home.score', format: { kind: 'number', locale: 'fi-FI', decimals: 1 }, fallback: '-' };
  const scorers = { from: 'scorers', id: 'id', where: { path: 'team', equals: 'HIFK' }, sort: { by: 'minute', order: 'desc' }, limit: 5, columns: [{ from: 'name', fallback: '?' }] };
  const stored = { v: 1, configRevision: 3, endpoint: 'https://results.example/live', lists: { scorers: 'lines' }, mapping: { v: 1, sourceId: 'e1', configRevision: 3, outputs: { scorers, 'match.home.score': shares } } };
  const reconnect = (columns = {}) => {
    const all = [...fields, { key: 'f1', label: 'Home score' }];
    const rows = review.proposeConnector(all, review.jsonOffers('e1', SAMPLE), bindings[GRAPHIC], { f0: 'lines' }, () => false, () => true);
    return review.connectorPlan({ graphic: GRAPHIC, bindings, source: { id: 'e1', label: 'Results', config: stored }, rows, choices: {}, collections: review.jsonOffers('e1', SAMPLE).collections, adapters: { f0: 'lines' }, columns });
  };

  test('an untouched reconnect writes every output back as it was: formats, fallback, filter, sort and limit', () => {
    const p = reconnect();
    assert.deepEqual(p.entries, []);
    assert.deepEqual(p.source.config.mapping.outputs, stored.mapping.outputs);
    const out = mapping.projectSource({ sourceId: 'e1', payload: SAMPLE, bindings, fieldsOf: () => null, lists: p.source.config.lists, mapping: p.source.config.mapping, configRevision: 3 });
    assert.equal(out.writes['external.e1.match.home.score'], '2,0', 'still formatted');
  });

  test('a column pick replaces the columns only, keeping each picked column\'s own format', () => {
    const p = reconnect({ f0: ['name'] });
    assert.deepEqual(p.source.config.mapping.outputs.scorers, scorers);
    const q = reconnect({ f0: ['team'] });
    assert.deepEqual(q.source.config.mapping.outputs.scorers, { ...scorers, columns: [{ from: 'team' }] });
  });

  test('a pick made for another list does not apply: the field switched lists', () => {
    const p = reconnect({ f0: ['title'] });
    assert.deepEqual(p.source.config.mapping.outputs.scorers, scorers, 'kept, never a column the list lacks');
    const collection = review.jsonOffers('e1', SAMPLE).collections[0];
    assert.deepEqual(review.columnsFor(collection, 'lines', ['title'], undefined), ['name']);
    assert.deepEqual(review.columnsFor(collection, 'lines', ['team'], undefined), ['team']);
  });

  test('a field the review does not show (the graphic lost it) keeps its leaf as stored, for every graphic sharing it', () => {
    const shared = { ...bindings, Ticker: { f0: 'external.e1.scorers' } };
    const shown = [{ key: 'f1', label: 'Home score' }];
    const rows = review.proposeConnector(shown, review.jsonOffers('e1', SAMPLE), shared[GRAPHIC], {}, () => false, () => true);
    const p = review.connectorPlan({ graphic: GRAPHIC, bindings: shared, source: { id: 'e1', label: 'Results', config: stored }, rows, choices: {}, collections: review.jsonOffers('e1', SAMPLE).collections, adapters: {}, columns: {} });
    assert.deepEqual(p.source.config.mapping.outputs, stored.mapping.outputs);
    assert.deepEqual(p.source.config.lists, { scorers: 'lines' });
  });

  test('a list leaf read by identity (registered, no recipe output) is left as registered when its field is not shown', () => {
    const registered = { v: 1, configRevision: 3, endpoint: 'https://results.example/live', lists: { scorers: 'lines' } };
    const shown = [{ key: 'f1', label: 'Home score' }];
    const rows = review.proposeConnector(shown, review.jsonOffers('e1', SAMPLE), bindings[GRAPHIC], {}, () => false, () => true);
    const p = review.connectorPlan({ graphic: GRAPHIC, bindings, source: { id: 'e1', label: 'Results', config: registered }, rows, choices: {}, collections: [], adapters: {}, columns: {} });
    assert.deepEqual(p.source.config.lists, { scorers: 'lines' });
    assert.equal(p.source.config.mapping.outputs.scorers, undefined, 'still read through its registered list');
  });

  test('a scalar field on a leaf another graphic reads as a list leaves that reading alone', () => {
    const shared = { [GRAPHIC]: { f1: 'external.e1.scorers' }, Ticker: { f0: 'external.e1.scorers' } };
    const shown = [{ key: 'f1', label: 'Home score' }];
    const rows = review.proposeConnector(shown, review.jsonOffers('e1', SAMPLE), shared[GRAPHIC], {}, () => false, () => true);
    const p = review.connectorPlan({ graphic: GRAPHIC, bindings: shared, source: { id: 'e1', label: 'Results', config: stored }, rows, choices: {}, collections: [], adapters: {}, columns: {} });
    assert.deepEqual(p.source.config.mapping.outputs.scorers, scorers);
    assert.deepEqual(p.source.config.lists, { scorers: 'lines' });
  });

  test('a stored list of more cells than the default keeps all of them', () => {
    const two = { ...scorers, columns: [{ from: 'name' }, { from: 'minute', format: { kind: 'number', locale: 'en-GB', decimals: 0 } }] };
    const collection = review.jsonOffers('e1', SAMPLE).collections[0];
    assert.deepEqual(review.columnsFor(collection, 'lines', undefined, two), ['name', 'minute']);
    const s2 = { ...stored, mapping: { ...stored.mapping, outputs: { ...stored.mapping.outputs, scorers: two } } };
    const all = [...fields, { key: 'f1', label: 'Home score' }];
    const rows = review.proposeConnector(all, review.jsonOffers('e1', SAMPLE), bindings[GRAPHIC], { f0: 'lines' }, () => false, () => true);
    const p = review.connectorPlan({ graphic: GRAPHIC, bindings, source: { id: 'e1', label: 'Results', config: s2 }, rows, choices: {}, collections: [collection], adapters: { f0: 'lines' }, columns: {} });
    assert.deepEqual(p.source.config.mapping.outputs.scorers, two);
  });
});

describe('a stored recipe this build cannot read is refused, and replaced only explicitly (#1691, #2916)', () => {
  // Scorebug reads a list and a formatted score; Ticker reads the away team through its own output.
  const away = { from: 'match.away.name', fallback: '?' };
  const score = { from: 'match.home.score', format: { kind: 'number', locale: 'fi-FI', decimals: 1 } };
  const recipe = { v: 1, sourceId: 'e1', configRevision: 3, outputs: { 'match.home.score': score, away } };
  const config = (mapping) => ({ v: 1, configRevision: 3, endpoint: 'https://results.example/live', mapping });
  const bindings = { [GRAPHIC]: { f1: 'external.e1.match.home.score' }, Ticker: { f0: 'external.e1.away' } };
  const save = (mapping, replace) => {
    const rows = review.proposeConnector([{ key: 'f1', label: 'Home score' }], review.jsonOffers('e1', SAMPLE), bindings[GRAPHIC], {}, () => false, () => true);
    return review.connectorPlan({ graphic: GRAPHIC, bindings, source: { id: 'e1', label: 'Results', config: config(mapping) }, rows, choices: {}, collections: [], adapters: {}, columns: {}, ...(replace ? { replace } : {}) });
  };
  const badAway = { ...recipe, outputs: { ...recipe.outputs, away: { from: 'match.away.name', format: { kind: 'number' } } } };

  test('a readable recipe: the other graphic\'s output and this one\'s format are written back', () => {
    assert.deepEqual(save(recipe).source.config.mapping.outputs, recipe.outputs);
  });

  for (const [name, mapping, reason] of [
    ['a stale config revision', { ...recipe, configRevision: 2 }, /config revision 2, not 3/],
    ['another source', { ...recipe, sourceId: 'e2' }, /another source/],
    ['an unknown key', { ...recipe, token: 'x' }, /outputs only/],
    ['no outputs', { ...recipe, outputs: {} }, /1 to 32 outputs/],
    ['a bad output', badAway, /output away/],
    ['a later version', { v: 2, steps: ['a later shape'] }, /version 2, a later one/],
  ]) {
    test(`${name}: the save is refused, naming why`, () => {
      const p = save(mapping);
      assert.equal(p.source, undefined, 'nothing to write: Ticker would lose its output');
      assert.match(p.error, /saved mapping cannot be read here .*It is kept as it is/);
      assert.match(p.error, reason);
      // A later version is read-only here: no replace is offered, and none is made.
      if (name === 'a later version') {
        assert.equal(p.replaces, undefined);
        assert.equal(save(mapping, true).source, undefined);
      } else if (name === 'a bad output') {
        assert.deepEqual(p.replaces, ['Ticker'], 'the replace names the graphic whose reading it changes');
      } else {
        // Made for another source or revision it applies nowhere; with an unknown key or no
        // outputs every output still reads: nobody's reading changes.
        assert.deepEqual(p.replaces, []);
      }
    });
  }

  test('a replace keeps each output that still reads and drops only the unreadable one', () => {
    const p = save(badAway, true);
    assert.deepEqual(p.source.config.mapping, { v: 1, sourceId: 'e1', configRevision: 3, outputs: { 'match.home.score': score } }, 'the format kept, the bad output gone');
    assert.deepEqual(p.bindings.Ticker, bindings.Ticker, 'Ticker stays connected, reading its own path');
    assert.equal(p.fence, JSON.stringify(config(badAway)), 'fenced on the configuration the review read');
    assert.equal(mapping.readSourceRecipe(p.source.config.mapping, 'e1', 3).status, 'ok');
  });

  test('an unreadable output only this review remakes names nobody, and the replace remakes it', () => {
    const badScore = { ...recipe, outputs: { ...recipe.outputs, 'match.home.score': { from: 'match.home.score', format: { kind: 'date' } } } };
    assert.deepEqual(save(badScore).replaces, []);
    assert.deepEqual(save(badScore, true).source.config.mapping.outputs, { 'match.home.score': { from: 'match.home.score' }, away });
  });

  test('a replace over a recipe for another config revision carries nothing over', () => {
    assert.deepEqual(save({ ...recipe, configRevision: 2 }, true).source.config.mapping, { v: 1, sourceId: 'e1', configRevision: 3, outputs: { 'match.home.score': { from: 'match.home.score' } } });
  });

  test('a replace over a readable recipe is the ordinary save', () => {
    assert.deepEqual(save(recipe, true), save(recipe));
  });

  test('a list another graphic reads starts again from its record key and default columns, never read whole', () => {
    const lists = { scorers: 'lines' };
    const shared = { [GRAPHIC]: { f1: 'external.e1.match.home.score' }, Ticker: { f0: 'external.e1.scorers' } };
    const stale = { v: 1, sourceId: 'e1', configRevision: 2, outputs: { scorers: { from: 'scorers', id: 'id', columns: [{ from: 'minute' }] } } };
    const rows = review.proposeConnector([{ key: 'f1', label: 'Home score' }], review.jsonOffers('e1', SAMPLE), shared[GRAPHIC], {}, () => false, () => true);
    const plan = (replace) =>
      review.connectorPlan({ graphic: GRAPHIC, bindings: shared, source: { id: 'e1', label: 'Results', config: { ...config(stale), lists } }, rows, choices: {}, collections: review.jsonOffers('e1', SAMPLE).collections, adapters: {}, columns: {}, replace });
    assert.deepEqual(plan(false).replaces, [], 'a recipe for another revision applies nowhere: nothing of it is lost');
    const p = plan(true);
    assert.deepEqual(p.source.config.lists, lists);
    assert.match(
      review.connectorPlan({ graphic: GRAPHIC, bindings: shared, source: { id: 'e1', label: 'Results', config: { ...config(stale), lists } }, rows, choices: {}, collections: [], adapters: {}, columns: {}, replace: true }).error,
      /cannot be replaced: the sample has no scorers list/,
      'a list the sample does not carry is never left to be read whole',
    );
    assert.deepEqual(p.source.config.mapping.outputs.scorers, { from: 'scorers', id: 'id', columns: [{ from: 'name' }] });
    const out = mapping.projectSource({ sourceId: 'e1', payload: SAMPLE, bindings: p.bindings, fieldsOf: () => null, lists, mapping: p.source.config.mapping, configRevision: 3 });
    assert.equal(out.writes['external.e1.scorers'], 'Aino\nEero');
  });

  test('a leaf named like an inherited property (constructor) is read as its own: a list restarts, a value gets its output', () => {
    const sample = { constructor: SAMPLE.scorers, toString: 'HIFK' };
    const offers = review.jsonOffers('e1', sample);
    const shared = { [GRAPHIC]: { f1: 'external.e1.toString' }, Ticker: { f0: 'external.e1.constructor' } };
    const stale = { v: 1, sourceId: 'e1', configRevision: 2, outputs: { constructor: { from: 'constructor', id: 'id', columns: [{ from: 'minute' }] } } };
    const rows = review.proposeConnector([{ key: 'f1', label: 'Home' }], offers, shared[GRAPHIC], {}, () => false, () => true);
    const p = review.connectorPlan({ graphic: GRAPHIC, bindings: shared, source: { id: 'e1', label: 'Results', config: { ...config(stale), lists: { constructor: 'lines' } } }, rows, choices: {}, collections: offers.collections, adapters: {}, columns: {}, replace: true });
    const outputs = p.source.config.mapping.outputs;
    assert.ok(Object.hasOwn(outputs, 'constructor'), 'the list is not left to be read whole');
    assert.deepEqual(outputs.constructor, { from: 'constructor', id: 'id', columns: [{ from: 'name' }] });
    assert.deepEqual(outputs.toString, { from: 'toString' });
  });

  test('what of a stored recipe is still usable: all of a readable one, each readable output under a readable envelope, nothing else', () => {
    assert.deepEqual(review.usableOutputs(recipe, 'e1', 3), { outputs: recipe.outputs, lost: [] });
    assert.deepEqual(review.usableOutputs(badAway, 'e1', 3), { outputs: { 'match.home.score': score }, lost: ['away'] });
    assert.deepEqual(review.usableOutputs({ ...recipe, outputs: { ...recipe.outputs, away: null } }, 'e1', 3), { outputs: { 'match.home.score': score }, lost: ['away'] });
    assert.deepEqual(review.usableOutputs({ ...recipe, sourceId: 'e2' }, 'e1', 3), { outputs: {}, lost: [] });
    assert.deepEqual(review.usableOutputs({ ...recipe, configRevision: 2 }, 'e1', 3), { outputs: {}, lost: [] });
    assert.deepEqual(review.usableOutputs({ ...recipe, token: 'x' }, 'e1', 3), { outputs: recipe.outputs, lost: [] });
    assert.deepEqual(review.usableOutputs({ ...recipe, outputs: 'x' }, 'e1', 3), { outputs: {}, lost: null });
    assert.deepEqual(review.usableOutputs({ v: 2 }, 'e1', 3), { outputs: {}, lost: null });
    assert.deepEqual(review.usableOutputs(undefined, 'e1', 3), { outputs: {}, lost: [] });
  });
});

describe('the write door checks the recipe it writes (#1691)', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dir = mkdtempSync(path.join(tmpdir(), 'connector-review-'));
  after(() => rmSync(dir, { recursive: true, force: true }));

  test('a recipe for another source or config revision, malformed or of a later version is refused whole; a valid one is written', async () => {
    const bundle = await rolldown({ input: path.join(root, 'src/model/shows.ts'), platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
    const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
    await bundle.close();
    const file = path.join(dir, 'shows.mjs');
    writeFileSync(file, output[0].code);
    const kept = new Map();
    const previous = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (k) => kept.get(k) ?? null,
      setItem: (k, v) => kept.set(k, String(v)),
      removeItem: (k) => kept.delete(k),
      key: (i) => [...kept.keys()][i] ?? null,
      get length() {
        return kept.size;
      },
    };
    try {
      const shows = await import(pathToFileURL(file).href);
      // A source no field follows is pruned, so each write binds the graphic's one field to it.
      const template = { name: 'Strap', type: 'lowerThird', resolution: { width: 1920, height: 1080, label: '1080p' }, fps: 50, html: '<div></div>', css: '', js: '', fields: [{ field: 'f0', ftype: 'textfield', title: 'Score', value: '' }], settings: {}, assets: [], layers: [] };
      const show = shows.createShowNamed('Results night');
      shows.addGraphicToShow(show.id, template);
      const entries = (sourceId, leaf) => [{ graphic: 'Strap', fieldId: 'f0', path: `external.${sourceId}.${leaf}` }];
      const sources = () => shows.loadShows().find((s) => s.id === show.id).sources ?? [];
      const recipe = { v: 1, sourceId: 'e1', configRevision: 1, outputs: { 'match.home.score': { from: 'match.home.score' } } };
      const source = (over = {}) => ({ id: 'e1', kind: 'external', label: 'Results', config: { v: 1, configRevision: 1, endpoint: 'https://results.example/live', ...over } });
      for (const [config, reason] of [
        [{ mapping: { ...recipe, configRevision: 2 } }, /config revision 2, not 1/],
        [{ mapping: { ...recipe, sourceId: 'e2' } }, /another source/],
        [{ mapping: { ...recipe, token: 'secret' } }, /outputs only/],
        [{ mapping: { ...recipe, outputs: {} } }, /1 to 32 outputs/],
        [{ mapping: { v: 2, steps: [] } }, /later version/],
        [{ v: 2 }, /later version/],
        [{ configRevision: undefined, mapping: { ...recipe, configRevision: undefined } }, /no configuration this build reads/],
        [{ configRevision: 1.5 }, /no configuration this build reads/],
      ]) {
        assert.match(shows.connectConnectorSource(show.id, source(config), entries('e1', 'match.home.score'), null).error, reason);
        assert.deepEqual(sources(), [], 'nothing written');
      }
      assert.match(shows.connectConnectorSource(show.id, { id: 'e1', kind: 'external', label: 'Results' }, entries('e1', 'match.home.score'), null).error, /no configuration/);
      assert.deepEqual(sources(), [], 'nothing written');
      assert.equal(shows.connectConnectorSource(show.id, source({ mapping: recipe }), entries('e1', 'match.home.score'), null).error, null);
      assert.deepEqual(sources()[0].config.mapping, recipe);
      // A JSON file takes the same door: fenced, and never written over a connector.
      const files = shows.createShowNamed('File night');
      shows.addGraphicToShow(files.id, template);
      const fileSource = (over = {}) => ({ id: 'e1', kind: 'file', label: 'match.json', config: { name: 'match.json > JSON', file: 'match.json', format: 'json', shape: 'values', v: 1, configRevision: 1, mapping: recipe, ...over } });
      const filed = [{ graphic: 'Strap', fieldId: 'f0', path: 'file.e1.match.home.score' }];
      assert.match(shows.connectConnectorSource(files.id, fileSource({ v: 2 }), filed, null).error, /cannot save a file of a later version/);
      assert.equal(shows.connectConnectorSource(files.id, fileSource(), filed, null).error, null);
      assert.match(shows.connectConnectorSource(files.id, fileSource(), filed, null).error, /This file changed while/);
      assert.match(shows.connectConnectorSource(files.id, source(), filed, JSON.stringify(fileSource().config)).error, /set up by a later version/);
      assert.deepEqual(shows.loadShows().find((s) => s.id === files.id).sources, [fileSource()]);
      // The election replay registration the rehearsal runbook and the e2e write through this door.
      const replay = JSON.parse(readFileSync(path.join(root, 'docs/work-specs/playout-election-package/replay-source.json'), 'utf8'));
      const other = shows.createShowNamed('Election night');
      shows.addGraphicToShow(other.id, template);
      assert.equal(shows.connectConnectorSource(other.id, replay, entries('election', 'summary.updated'), null).error, null);
      assert.equal(shows.loadShows().find((s) => s.id === other.id).sources[0].id, 'election');
      assert.equal(mapping.readSourceRecipe(replay.config.mapping, replay.id, replay.config.configRevision).status, 'ok');
      // A source registered for its agent stays while nothing follows it, through another field's
      // binding write and its own last field; only Remove takes it, and never one in use (#1734).
      const agents = shows.createShowNamed('Agent night');
      shows.addGraphicToShow(agents.id, template);
      const listed = () => (shows.loadShows().find((s) => s.id === agents.id).sources ?? []).map((s) => s.id);
      const { source: made } = review.agentRegistration({ id: 'results', label: 'Results', endpoint: 'https://127.0.0.1:8443/results', taken: [] });
      assert.equal(shows.connectConnectorSource(agents.id, made, [], null).error, null);
      assert.deepEqual(listed(), ['results']);
      assert.equal(shows.connectConnectorSource(agents.id, source({ mapping: recipe }), entries('e1', 'match.home.score'), null).error, null);
      shows.setFieldBinding(agents.id, 'Strap', 'f0', 'external.results.status');
      assert.deepEqual(listed(), ['results'], 'the other source went with its last field');
      shows.removeRegisteredSource(agents.id, 'results');
      assert.deepEqual(listed(), ['results'], 'in use');
      shows.setFieldBinding(agents.id, 'Strap', 'f0', null);
      assert.deepEqual(listed(), ['results']);
      shows.removeRegisteredSource(agents.id, 'results');
      assert.deepEqual(listed(), []);
      // A graphic taken out of the production leaves its connections behind: they do not hold it.
      assert.equal(shows.connectConnectorSource(agents.id, made, [{ graphic: 'Strap', fieldId: 'f0', path: 'external.results.status' }], null).error, null);
      shows.removeShowGraphic(agents.id, shows.loadShows().find((s) => s.id === agents.id).graphics[0].id);
      assert.deepEqual(listed(), ['results']);
      shows.removeRegisteredSource(agents.id, 'results');
      assert.deepEqual(listed(), []);
      assert.equal(shows.loadShows().find((s) => s.id === agents.id).bindings, undefined);
    } finally {
      globalThis.localStorage = previous;
    }
  });
});

describe('repair', () => {
  test('a bound path the new sample lacks needs repair, keeps its binding, and is not retargeted', () => {
    const changed = { match: { home: { team: 'HIFK', goals: 2 } } };
    const offers = review.jsonOffers('e1', changed);
    const current = { f0: 'external.e1.match.home.score', f1: 'sheet.s1.x' };
    assert.deepEqual([...review.needsRepair(current, 'e1', offers)], ['f0']);
    // A recipe output named apart from its input is judged by the input it reads.
    const alias = { share: { from: 'match.home.goals', format: { kind: 'number', locale: 'fi-FI', decimals: 1 } } };
    assert.deepEqual([...review.needsRepair({ f0: 'external.e1.share' }, 'e1', offers, alias)], [], 'its input is in the sample');
    assert.deepEqual([...review.needsRepair({ f0: 'external.e1.share' }, 'e1', offers, { share: { from: 'match.home.score' } })], ['f0'], 'its input is gone');
    assert.deepEqual([...review.needsRepair({ f0: 'external.e1.share' }, 'e1', offers)], ['f0'], 'no recipe: the leaf is its own input');
    const rows = review.proposeConnector([{ key: 'f0', label: 'goals' }], offers, current, {}, () => false, () => true);
    assert.equal(rows[0].path, 'external.e1.match.home.goals', 'the proposal');
    const p = review.connectorPlan({ graphic: GRAPHIC, bindings: { [GRAPHIC]: current }, source: { id: 'e1', label: 'R', config: { v: 1, configRevision: 1, endpoint: 'https://x.example' } }, rows, choices: {}, collections: [], adapters: {}, columns: {} });
    assert.deepEqual(p.entries, [], 'kept until the operator picks the new path');
    const picked = review.connectorPlan({ graphic: GRAPHIC, bindings: { [GRAPHIC]: current }, source: { id: 'e1', label: 'R', config: { v: 1, configRevision: 1, endpoint: 'https://x.example' } }, rows, choices: { f0: rows[0].path }, collections: [], adapters: {}, columns: {} });
    assert.deepEqual(picked.entries, [{ graphic: GRAPHIC, fieldId: 'f0', path: 'external.e1.match.home.goals' }]);
  });
});

describe('reading a sample', () => {
  /** A fake of the two doors, recording every request. */
  const doors = (answers) => {
    const asked = [];
    const fetcher = async (url, init = {}) => {
      asked.push({ url, init });
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return { status: next.status ?? 200, json: async () => next.body };
    };
    return { asked, fetcher };
  };
  let clock = 0;
  const base = { endpoint: 'https://results.example/live', wait: async (ms) => void (clock += ms), now: () => clock };

  test('a registered source with an agent: the ask, then its sample, the data key only to NoaCG', async () => {
    clock = 0;
    const { asked, fetcher } = doors([{ body: { ok: false, waiting: true, asked: 't1' } }, { body: { ok: false, waiting: true } }, { body: { ok: true, sample: SAMPLE } }]);
    const read = await review.readConnectorSample({ ...base, fetcher, key: 'DATA-KEY', sourceId: 'e1' });
    assert.deepEqual(read, { ok: true, sample: SAMPLE, via: 'agent' });
    assert.deepEqual(asked.map((a) => [a.url, JSON.parse(a.init.body)]), [
      ['/api/data/source', { v: 1, op: 'sample', sourceId: 'e1' }],
      ['/api/data/source', { v: 1, op: 'sample', sourceId: 'e1', asked: 't1' }],
      ['/api/data/source', { v: 1, op: 'sample', sourceId: 'e1', asked: 't1' }],
    ]);
    assert.ok(asked.every((a) => a.init.headers.authorization === 'Bearer DATA-KEY'));
  });

  test('no agent holds it: the hosted fetcher reads the public address, without the key', async () => {
    const { asked, fetcher } = doors([{ body: { ok: false, agent: false } }, { body: { ok: true, sample: SAMPLE } }]);
    assert.deepEqual(await review.readConnectorSample({ ...base, fetcher, key: 'DATA-KEY', sourceId: 'e1' }), { ok: true, sample: SAMPLE, via: 'hosted' });
    assert.equal(asked[1].url, `/api/data/feed?as=json&url=${encodeURIComponent(base.endpoint)}`);
    assert.equal(asked[1].init.headers, undefined, 'no credential of any kind travels to the hosted fetcher');
  });

  test('a new endpoint is read by the hosted fetcher alone; its refusal is said with its fix', async () => {
    const { asked, fetcher } = doors([{ status: 502, body: { ok: false, error: 'the address needs a credential', fix: 'Its agent reads it.' } }]);
    assert.deepEqual(await review.readConnectorSample({ ...base, fetcher }), { ok: false, error: 'the address needs a credential', fix: 'Its agent reads it.' });
    assert.equal(asked.length, 1);
  });

  test('a source only its agent can read says what is missing; another port never reaches the hosted fetcher; any other source keeps the hosted fix', async () => {
    const denied = { status: 502, body: { ok: false, error: 'the address needs a credential', fix: 'x' } };
    for (const [first, error, fix] of [
      [{ status: 404, body: { ok: false, refused: 'gone', message: 'm' } }, /does not have this source yet/, /in a moment/],
      [{ status: 409, body: { ok: false, refused: 'config', message: 'The production holds another revision.' } }, /^The production holds another revision$/, /in a moment/],
      [{ status: 500, body: {} }, /could not ask its agent \(500\)/, /in a moment/],
    ]) {
      const read = await review.readConnectorSample({ ...base, fetcher: doors([first, denied]).fetcher, key: 'K', sourceId: 'e1', agentOnly: true });
      assert.match(read.error, error);
      assert.match(read.fix, fix);
    }
    const hosted = await review.readConnectorSample({ ...base, fetcher: doors([{ status: 409, body: { ok: false, refused: 'read_by_noacg' } }, denied]).fetcher, key: 'K', sourceId: 'e1' });
    assert.deepEqual(hosted, { ok: false, error: 'the address needs a credential', fix: 'x' });
    const refusedBoth = doors([{ body: { ok: false, agent: false } }, { status: 502, body: { ok: false, error: 'the address needs a credential', fix: 'x' } }]);
    assert.deepEqual(await review.readConnectorSample({ ...base, fetcher: refusedBoth.fetcher, key: 'K', sourceId: 'e1', agentOnly: true }), {
      ok: false,
      error: 'no agent is reading it',
      fix: 'Start its agent, then read again.',
    });
    const local = doors([]);
    assert.deepEqual(await review.readConnectorSample({ ...base, endpoint: 'https://127.0.0.1:8443/results', fetcher: local.fetcher, key: null, sourceId: 'e1' }), {
      ok: false,
      error: 'no agent is reading it',
      fix: 'Publish this production and start its agent, then read again.',
    });
    assert.equal(local.asked.length, 0);
  });

  test('an agent that never answers is given up at 45 seconds, polled every 1.5', async () => {
    clock = 0;
    const waiting = Array.from({ length: 100 }, () => ({ body: { ok: false, waiting: true } }));
    const { asked, fetcher } = doors([{ body: { ok: false, waiting: true, asked: 't1' } }, ...waiting]);
    const read = await review.readConnectorSample({ ...base, fetcher, key: 'K', sourceId: 'e1' });
    assert.match(read.error, /agent did not answer/);
    assert.equal(review.SAMPLE_WAIT_MS, 45_000);
    assert.equal(review.SAMPLE_POLL_MS, 1_500);
    assert.equal(asked.length, 1 + review.SAMPLE_WAIT_MS / review.SAMPLE_POLL_MS);
  });

  test('offline; any refusal of the source falls back to the hosted read; a closed review stops asking', async () => {
    assert.match((await review.readConnectorSample({ ...base, fetcher: doors([new Error('down')]).fetcher })).error, /could not be reached/);
    const gone = doors([{ status: 404, body: { ok: false, refused: 'gone' } }, { body: { ok: true, sample: SAMPLE } }]);
    assert.deepEqual(await review.readConnectorSample({ ...base, fetcher: gone.fetcher, key: 'K', sourceId: 'e1' }), { ok: true, sample: SAMPLE, via: 'hosted' });
    clock = 0;
    const stop = new AbortController();
    const waiting = doors([{ body: { ok: false, waiting: true, asked: 't1' } }, ...Array.from({ length: 50 }, () => ({ body: { ok: false, waiting: true } }))]);
    const wait = async (ms) => {
      clock += ms;
      if (clock >= 3 * review.SAMPLE_POLL_MS) stop.abort();
    };
    const read = await review.readConnectorSample({ ...base, wait, fetcher: waiting.fetcher, key: 'K', sourceId: 'e1', signal: stop.signal });
    assert.equal(read.ok, false);
    assert.equal(waiting.asked.length, 3, 'the ask, then two polls before the review closed: no more');
  });
});
