// guards: src/control/valueFormats.ts, src/control/sourceMapping.ts, src/control/connectorReview.ts
//
// THE FORMATS THE CONNECT REVIEW OFFERS (docs/work-specs/value-formats/spec.md, phase 1), in Node
// against the real modules: what a value is offered and starts as in different browsers, which
// fields never get a format, and that what is saved evaluates to what was shown. The browser walk
// is in e2e/production-api-mapping.spec.ts.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import './lib/tsResolve.mjs';

const formats = await import('../src/control/valueFormats.ts');
const mapping = await import('../src/control/sourceMapping.ts');
const { connectorPlan, plannedRead } = await import('../src/control/connectorReview.ts');
const { DATA_SOURCE_CLASS } = await import('../src/templates/shared/base.ts');
const { clockRuntimeJs } = await import('../src/templates/shared/clock.ts');

const RAW = '2026-12-23T18:14:00Z';
const ZONE = 'Europe/Helsinki';
const plain = (text) => text.replace(/[\u00a0\u202f]/g, ' ');
const labels = (value, language, current, saved) =>
  formats.formatChoices({ value, current, saved, locale: formats.formatLocale(language), zone: ZONE }).map((c) => `${c.group}: ${plain(c.label)}`);
const inGroup = (list, group) => list.filter((l) => l.startsWith(`${group}: `)).map((l) => l.slice(group.length + 2));
const AS_SENT = { shows: false, draws: true };
const review = (over) => formats.reviewFormat({ value: RAW, stored: undefined, wasBound: false, joins: true, readers: [{ shows: true, draws: true }], picked: undefined, zone: ZONE, ...over });

describe('what is offered', () => {
  test('a number, in the browser\'s own language first, with its own decimals', () => {
    assert.deepEqual(labels(225000, 'fi-FI'), ['Number: 225 000', 'Number: 225,000', 'Number: 225.000']);
    assert.deepEqual(labels(225000, 'en-US'), ['Number: 225,000', 'Number: 225 000', 'Number: 225.000']);
    assert.deepEqual(labels(1234.5, 'en-GB'), ['Number: 1,234.5', 'Number: 1 234,5', 'Number: 1.234,5']);
  });

  test('a time: the colon first, the dot one pick away, dates in the browser\'s own way first', () => {
    const finnish = labels(RAW, 'fi-FI');
    assert.deepEqual(inGroup(finnish, 'Time'), ['20:14', '20.14', '8:14 PM']);
    assert.deepEqual(inGroup(finnish, 'Date').slice(0, 2), ['23.12.2026', '23/12/2026']);
    assert.equal(inGroup(finnish, 'Date and time')[0], '23.12.2026 klo 20.14');
    const american = labels(RAW, 'en-US');
    assert.deepEqual(inGroup(american, 'Time'), ['20:14', '20.14', '8:14 PM']);
    assert.equal(inGroup(american, 'Date')[0], '12/23/2026');
  });

  test('the 12-hour clock is a choice in every browser, in its own way where that is the custom, and the start in none', () => {
    const twelve = { fi: ['8:14 PM'], 'en-US': ['8:14 PM'], 'en-AU': ['8:14 pm', '8:14 PM'], 'es-419': ['8:14 PM'], 'de-DE': ['8:14 PM'] };
    for (const [language, expected] of Object.entries(twelve)) {
      const all = formats.formatChoices({ value: RAW, current: undefined, saved: undefined, locale: formats.formatLocale(language), zone: ZONE });
      const times = all.filter((c) => c.group === 'Time');
      assert.equal(times[0].label, '20:14', language);
      assert.deepEqual(times.filter((c) => c.format.hours === 12).map((c) => plain(c.label)), expected, language);
      assert.ok(all.some((c) => c.group === 'Date and time' && plain(c.label) === '12/23/2026, 8:14 PM'), language);
      for (const c of all) assert.equal(mapping.usableFormat(c.format), true, c.label);
    }
    assert.equal(review({}).format.hours, undefined);
    const at = (value) => formats.formatChoices({ value, current: undefined, saved: undefined, locale: 'en-US', zone: 'UTC' }).filter((c) => c.format.hours === 12 && c.group === 'Time').map((c) => c.label);
    assert.deepEqual([at('2026-12-23T00:05:00Z'), at('2026-12-23T12:00:00Z')], [['12:05 AM'], ['12:00 PM']]);
  });

  test('a value that reads the same in several formats shows an example that tells them apart', () => {
    assert.deepEqual(labels(225, 'fi-FI'), ['Number: 225 (as 1 234 568)', 'Number: 225 (as 1,234,568)', 'Number: 225 (as 1.234.568)']);
    const dates = inGroup(labels('2026-12-12T10:00:00Z', 'en-US'), 'Date');
    assert.ok(dates.includes('12/12/2026 (as 12/31/2026)') && dates.includes('12/12/2026 (as 31/12/2026)'), dates.join(' | '));
    for (const value of [0, 225, 225000, RAW, '2026-12-12T12:12:00Z']) for (const l of ['fi-FI', 'en-US', 'es-419', 'ar-EG', 'da-DK']) {
      const all = labels(value, l);
      assert.equal(new Set(all).size, all.length, `${l} ${value}: ${all.join(' | ')}`);
    }
  });

  test('text, a number written as text, a time without its zone and a bare number of seconds are no time', () => {
    for (const value of ['Aino', '225000', '2026-12-23T18:14:00', '20:14', true, null, undefined]) {
      assert.deepEqual(labels(value, 'fi-FI'), [], String(value));
      assert.deepEqual(review({ value }), { offered: false, format: undefined, sets: false }, String(value));
    }
  });

  test('a saved format is always a choice, itself, even when its value is gone from the sample', () => {
    const swiss = { kind: 'number', locale: 'de-CH', decimals: 3 };
    for (const value of [225000, undefined, 'n/a']) {
      const choices = formats.formatChoices({ value, current: swiss, locale: 'fi-FI', zone: ZONE });
      assert.equal(choices.filter((c) => c.format === swiss).length, 1);
    }
    const became = formats.formatChoices({ value: 5, current: undefined, saved: { kind: 'date', locale: 'en-GB', timeZone: ZONE, show: 'time' }, locale: 'fi-FI', zone: ZONE });
    assert.deepEqual(became.map((c) => c.group), ['Number', 'Number', 'Number', 'Time'], 'a value that changed kind keeps the saved one');
    const danish = { kind: 'date', locale: 'da-DK', timeZone: 'UTC', show: 'time' };
    const times = formats.formatChoices({ value: RAW, current: danish, locale: 'fi-FI', zone: ZONE }).filter((c) => c.group === 'Time');
    assert.deepEqual(times.map((c) => c.label), ['18:14', '18.14', '6:14 PM'], 'it stands for the choice that reads as it does');
    assert.equal(times[1].format, danish);
  });
});

describe('while the operator compares', () => {
  const london = { kind: 'date', locale: 'it-IT', timeZone: 'Europe/London', show: 'time', hours: 12 };

  test('the saved way stays a choice, and its zone and decimals stand after As sent', () => {
    const colon = { kind: 'date', locale: 'en-GB', timeZone: 'Europe/London', show: 'time' };
    for (const current of [colon, undefined]) assert.deepEqual(inGroup(labels(RAW, 'fi-FI', current, london), 'Time'), ['18:14', '18.14', '6:14 PM']);
    assert.deepEqual(inGroup(labels(RAW, 'fi-FI', { ...colon, timeZone: ZONE }, london), 'Time'), ['20:14', '20.14', '8:14 PM'], 'in the zone picked now');
    assert.equal(labels(225000, 'fi-FI', undefined, { kind: 'number', locale: 'fi-FI', decimals: 2 })[0], 'Number: 225 000,00');
  });

  test('a browser that reports no real zone still draws the review', () => {
    const times = formats.formatChoices({ value: RAW, current: undefined, saved: undefined, locale: 'fi-FI', zone: 'Etc/Unknown' });
    assert.deepEqual([times[0].label, times[0].format.timeZone], ['18:14', 'UTC']);
    assert.equal(review({ zone: 'Etc/Unknown' }).format.timeZone, 'UTC');
  });
});

describe('what a value starts as', () => {
  test('a raw time starts 20:14 in every browser, and saves; everything else as sent', () => {
    const start = review({});
    assert.equal(start.sets, true);
    assert.equal(mapping.formattedText(start.format, RAW), '20:14');
    assert.equal(mapping.usableFormat(start.format), true);
    assert.deepEqual(review({ value: 225000 }), { offered: true, format: undefined, sets: false });
  });

  test('a browser language the evaluator does not take is reduced to one it does', () => {
    assert.deepEqual(['fi-FI', 'fi', 'es-419', 'ar-EG', 'de-DE-u-co-phonebk', 'zh-Hans-CN', '', undefined, 'not a tag'].map(formats.formatLocale), ['fi-FI', 'fi', 'es', 'ar-EG', 'de-DE', 'zh-Hans-CN', 'en-GB', 'en-GB', 'en-GB']);
    for (const l of ['es-419', 'da-DK', 'ar-EG', 'xx']) {
      for (const value of [225000, RAW]) for (const c of formats.formatChoices({ value, current: undefined, locale: formats.formatLocale(l), zone: ZONE })) assert.equal(mapping.usableFormat(c.format), true, `${l} ${c.label}`);
      assert.equal(inGroup(labels(RAW, l), 'Time')[0], '20:14');
    }
  });

  test('a value something is connected to never starts formatted; one left behind by a disconnected field does', () => {
    assert.equal(mapping.formattedText(review({ stored: { from: 'at' } }).format, RAW), '20:14');
    assert.deepEqual(review({ readers: [{ shows: true, draws: false }] }), { offered: true, format: undefined, sets: false }, 'the graphic may read it in its script');
    assert.deepEqual(review({ wasBound: true }), { offered: true, format: undefined, sets: false });
    const format = { kind: 'date', locale: 'fi-FI', timeZone: ZONE, show: 'time' };
    assert.deepEqual(review({ stored: { from: 'at', format }, wasBound: true }), { offered: true, format, sets: false });
    assert.deepEqual(review({ stored: { from: 'at', format } }), { offered: true, format, sets: false }, 'a mapping written before anything was connected');
    assert.deepEqual(review({ stored: { from: 'at', format }, wasBound: true, picked: null }), { offered: true, format: undefined, sets: true });
  });
});

/** A graphic whose OGraf manifest types f0. */
const TYPED = { v: 1, manifest: { id: 'x', schema: { type: 'object', properties: { f0: { type: 'string' } } } } };

describe('a field that takes the value as sent', () => {
  const field = (key, kind = 'text') => ({ key, kind, label: key, defaultValue: '' });
  const template = { html: `<div class="box" id="f0"></div><div id="f2" class="${DATA_SOURCE_CLASS} x"></div><p id="f20"></p>`, js: '', fields: [{ field: 'f0', ftype: 'textfield' }] };

  test('one the graphic never draws, a countdown\'s Start time, a number, a choice and a typed one', () => {
    assert.equal(formats.showsText(template, field('f0')), true);
    assert.equal(formats.showsText(template, field('f20')), true, 'f2 is not f20');
    assert.equal(formats.showsText(template, field('f2')), false);
    assert.equal(formats.showsText({ ...template, js: clockRuntimeJs('ss', 'f1', 'f0') }, field('f0')), false);
    assert.equal(formats.showsText({ ...template, ograf: TYPED }, field('f0')), false);
    assert.equal(formats.showsText({ ...template, ograf: TYPED }, field('f20')), true, 'the manifest does not name it');
    for (const kind of ['number', 'select', 'color', 'toggle', 'image']) assert.equal(formats.showsText(template, field('f0', kind)), false, kind);
    // `de-DE` writes 225.000, which a number field would take as 225.
    assert.equal(mapping.formattedText({ kind: 'number', locale: 'de-DE', decimals: 0 }, 225000), '225.000');
  });

  test('it is offered nothing, starts as sent, and a pick made before it was connected sets nothing', () => {
    assert.deepEqual(review({ readers: [AS_SENT] }), { offered: false, format: undefined, sets: false });
    assert.deepEqual(review({ readers: [AS_SENT, { shows: true, draws: true }], picked: { kind: 'date', locale: 'en-GB', timeZone: ZONE, show: 'time' } }), { offered: false, format: undefined, sets: false });
  });
});

test('a format whose readers are gone is dropped for a field that takes the value as sent, and kept while one reads it', () => {
  const format = { kind: 'date', locale: 'en-GB', timeZone: ZONE, show: 'time' };
  const stored = { from: 'at', format };
  assert.deepEqual(review({ stored, readers: [AS_SENT] }), { offered: false, format: undefined, sets: true });
  assert.deepEqual(review({ stored, readers: [AS_SENT], wasBound: true }), { offered: false, format: undefined, sets: true }, 'its text field moved off in this review');
  assert.deepEqual(review({ stored, readers: [AS_SENT, { shows: true, draws: true }], wasBound: true }), { offered: false, format, sets: false });
  assert.deepEqual(review({ stored, readers: [AS_SENT], wasBound: true, joins: false }), { offered: false, format, sets: false }, 'saved that way, and not touched here');
});

test('a hidden input takes the value as sent, and one the graphic does not draw never starts formatted', () => {
  const html = '<div id="f0" title="is hidden here"></div><div id="f1" style="color: red; display:none"></div><div hidden id="f2"></div><p class="hidden" id="f3"></p>';
  const template = { html, js: '', fields: [{ field: 'f0', ftype: 'hidden' }] };
  assert.equal(formats.showsText(template, { key: 'f0', kind: 'text' }), false);
  assert.deepEqual(['f0', 'f1', 'f2', 'f3', 'f9'].map((key) => formats.drawsText(template, key)), [true, false, false, true, false]);
});

test('one format per value, over every field in the production that is on it', () => {
  const format = { kind: 'date', locale: 'en-GB', timeZone: ZONE, show: 'time' };
  const graphics = {
    Strap: { html: '<b id="f0"></b><b id="f1"></b>', js: '', fields: [{ field: 'f0', ftype: 'textfield', title: 'Time' }, { field: 'f1', ftype: 'textfield', title: 'Name' }] },
    Other: { html: '<b id="f0"></b>', js: '', fields: [{ field: 'f0', ftype: 'textfield', title: 'Text' }] },
    Count: { html: '<b id="f0"></b>', js: clockRuntimeJs('ss', 'f0', 'f0'), fields: [{ field: 'f0', ftype: 'textfield', title: 'Start time' }] },
    Hold: { html: '<b id="f0"></b>', js: '', fields: [{ field: 'f0', ftype: 'hidden', title: 'Target' }] },
  };
  const field = (graphic, key) => ({ key, kind: 'text', label: key, defaultValue: '', graphic });
  const run = (graphic, before, after, over = {}) =>
    formats.reviewFormats({
      rows: Object.entries(after[graphic]).map(([key, path]) => ({ field: field(graphic, key), leaf: path.slice('external.e1.'.length), current: before[graphic]?.[key] ?? null })),
      graphic,
      prefix: 'external.e1.',
      before,
      after,
      templateOf: (name) => graphics[name],
      fieldsOf: (name) => (graphics[name] ? graphics[name].fields.filter((f) => f.ftype !== 'hidden').map((f) => field(name, f.field)) : null),
      outputs: {},
      sample: { at: RAW, constructor: 5 },
      picked: {},
      zone: ZONE,
      ...over,
    });
  const at = 'external.e1.at';
  const own = run('Strap', {}, { Strap: { f0: at, f1: at } });
  assert.deepEqual(own.byLeaf.get('at').format, format);
  // A Start time or a hidden input on the value, in any graphic, keeps it as sent; a graphic gone from the show does not.
  for (const other of ['Count', 'Hold']) {
    const r = run('Strap', { [other]: { f0: at } }, { [other]: { f0: at }, Strap: { f0: at } });
    assert.deepEqual([r.byLeaf.get('at').offered, r.byLeaf.get('at').format], [false, undefined], other);
  }
  assert.equal(run('Strap', { Gone: { f0: at } }, { Gone: { f0: at }, Strap: { f0: at } }).byLeaf.get('at').offered, true);
  // One already on another graphic as sent stays so for both; one saved formatted stays so too.
  const joined = run('Strap', { Other: { f0: at } }, { Other: { f0: at }, Strap: { f0: at } }).byLeaf.get('at');
  assert.deepEqual([joined.offered, joined.format, joined.sets], [true, undefined, false]);
  const kept = run('Count', { Count: { f0: at } }, { Count: { f0: at } }, { outputs: { at: { from: 'at', format } } }).byLeaf.get('at');
  assert.deepEqual([kept.format, kept.sets], [format, false], 'saved by hand on a Start time, and not touched here');
  // A Start time joining a formatted value is refused while a text shows it, and drops a format nothing shows.
  const outputs = { at: { from: 'at', format } };
  const refused = run('Count', { Strap: { f0: at } }, { Strap: { f0: at }, Count: { f0: at } }, { outputs });
  assert.deepEqual([[...refused.needsAsSent], refused.byLeaf.get('at').sets], [['f0'], false]);
  const dropped = run('Count', {}, { Count: { f0: at } }, { outputs });
  assert.deepEqual([dropped.needsAsSent.size, dropped.byLeaf.get('at').sets, dropped.byLeaf.get('at').format], [0, true, undefined]);
  assert.equal(run('Strap', {}, { Strap: { f0: 'external.e1.constructor' } }).byLeaf.get('constructor').value, 5);
});

describe('the columns of a list', () => {
  const programme = [{ id: 1, start: RAW, title: 'News', watched: 1200, live: true }, { id: 2, start: '2026-12-23T19:00:00Z', title: 'Weather', watched: 90, live: false }];
  const cols = (over = {}) => formats.reviewColumns({ columns: ['start', 'title'], from: 'programme', stored: undefined, wasBound: false, sample: { programme }, picked: undefined, zone: ZONE, ...over });
  const set = (reviewed) => formats.formatsSet(reviewed.entries());
  const time = { kind: 'date', locale: 'en-GB', timeZone: ZONE, show: 'time' };

  test('a raw time in a new list starts 20:14, a number is offered as sent, text is offered nothing', () => {
    const by = cols({ columns: ['start', 'title', 'watched'] });
    assert.deepEqual(by.map((r) => [r.offered, r.format, r.sets]), [[true, time, true], [false, undefined, false], [true, undefined, false]]);
    assert.deepEqual(set(by), { 0: time });
  });

  test('a list read before keeps every column; only one it did not read starts', () => {
    const stored = { from: 'programme', id: 'id', columns: [{ from: 'start' }, { from: 'title' }] };
    assert.deepEqual(set(cols({ stored, wasBound: true })), {});
    assert.deepEqual(set(cols({ wasBound: true })), {}, 'read before without a mapping');
    const titles = { from: 'programme', columns: [{ from: 'title' }] };
    assert.deepEqual(set(cols({ stored: titles, wasBound: true })), { 0: time });
    const saved = { from: 'programme', columns: [{ from: 'start', format: { ...time, locale: 'fi-FI' } }] };
    assert.equal(cols({ stored: saved, wasBound: true })[0].format.locale, 'fi-FI');
    assert.deepEqual(set(cols({ stored: saved, wasBound: true, picked: { 0: null } })), { 0: null });
  });

  test('one key read twice, as a date and as a time: each place has its own format', () => {
    const day = { ...time, show: 'date' };
    const twice = { from: 'programme', columns: [{ from: 'start', format: day }, { from: 'start', format: time }] };
    const by = cols({ columns: ['start', 'start'], stored: twice, wasBound: true, picked: { 1: { ...time, locale: 'fi-FI' } } });
    assert.deepEqual(by.map((r) => [r.format, r.sets]), [[day, false], [{ ...time, locale: 'fi-FI' }, true]]);
    assert.deepEqual(set(by), { 1: { ...time, locale: 'fi-FI' } });
  });

  test('a number column starts with room for every row\'s decimals', () => {
    const { value } = cols({ columns: ['n'], sample: { programme: [{ n: 12 }, { n: 7.25 }, { n: 3.5 }] } })[0];
    assert.equal(formats.formatChoices({ value, current: undefined, saved: undefined, locale: 'en-GB', zone: ZONE })[0].format.decimals, 2);
  });

  test('a column one shown record of which is no time is offered nothing: it would hold the list', () => {
    const late = [...programme, { id: 3, start: 'TBD', title: 'Film' }];
    assert.equal(cols({ sample: { programme: late } })[0].offered, false);
    const stored = { from: 'programme', id: 'id', where: { path: 'title', equals: 'News' }, columns: [{ from: 'start' }] };
    assert.equal(cols({ sample: { programme: late }, stored, wasBound: true })[0].offered, true, 'the filter leaves it out');
    const titles = { from: 'programme', id: 'id', limit: 1, columns: [{ from: 'title' }] };
    assert.equal(cols({ sample: { programme: late }, stored: titles, wasBound: true })[0].offered, false, 'the limit may show it at the next read');
    const gaps = { from: 'programme', columns: [{ from: 'start', fallback: '-' }] };
    assert.equal(cols({ sample: { programme: [...programme, { id: 3, start: null }] }, stored: gaps, wasBound: true })[0].offered, true, 'its fallback covers a missing time');
    for (const sample of [{ programme: [] }, {}, { programme: 'x' }]) assert.equal(cols({ sample })[0].offered, false);
  });

  test('the plan formats the column, and its filter, sort, limit and the other columns stay', () => {
    const list = { from: 'programme', id: 'id', where: { path: 'live', equals: true }, sort: { by: 'start', order: 'desc' }, limit: 5, columns: [{ from: 'start', fallback: '-' }, { from: 'title' }] };
    const path = 'external.e1.programme';
    const plan = (mappingOf, columnFormats) =>
      connectorPlan({
        graphic: 'G',
        bindings: mappingOf ? { G: { f0: path } } : {},
        source: { id: 'e1', label: 'R', endpoint: 'https://r.example/x', ...(mappingOf ? { config: { v: 1, configRevision: 1, endpoint: 'https://r.example/x', lists: { programme: 'schedule' }, mapping: { v: 1, sourceId: 'e1', configRevision: 1, outputs: { programme: mappingOf } } } } : {}) },
        rows: [{ fieldId: 'f0', label: 'Rows', status: 'name', path, candidates: [], current: mappingOf ? path : null }],
        choices: {},
        collections: [{ path, from: 'programme', label: 'programme', keys: ['id', 'start', 'title'], id: 'id' }],
        adapters: { f0: 'schedule' },
        columns: {},
        columnFormats,
      }).source.config;
    assert.deepEqual(plan(list, {}).mapping.outputs.programme, list);
    const twice = { ...list, columns: [{ from: 'start', format: time }, { from: 'start', format: { ...time, show: 'date' } }] };
    assert.deepEqual(plan(twice, {}).mapping.outputs.programme, twice, 'one key read twice keeps both formats');
    assert.deepEqual(plan(twice, { f0: { 1: null } }).mapping.outputs.programme.columns, [twice.columns[0], { from: 'start' }], 'and a pick changes one');
    assert.deepEqual(plan(list, { f0: { 0: time } }).mapping.outputs.programme, { ...list, columns: [{ from: 'start', fallback: '-', format: time }, { from: 'title' }] });
    const fresh = plan(undefined, { f0: set(cols()) });
    const { writes } = mapping.projectSource({
      sourceId: 'e1',
      payload: { programme },
      bindings: { G: { f0: path } },
      fieldsOf: () => [{ key: 'f0', kind: 'lines', label: 'Rows', defaultValue: '' }],
      lists: fresh.lists,
      mapping: fresh.mapping,
      configRevision: 1,
    });
    assert.equal(writes[path], '20:14 | News\n21:00 | Weather');
  });
});

test('an adapter the source keeps is planned also where the review does not offer it', () => {
  const stored = { read: { everyMs: 30000 }, adapter: { kind: 'x' } };
  assert.equal(plannedRead(stored, {}).shaped, true);
  assert.equal(plannedRead(stored, { read: null }).shaped, false);
  assert.equal(plannedRead(stored, { adapter: null }).shaped, false);
  assert.equal(plannedRead(null, { read: { everyMs: 30000 }, adapter: { kind: 'x' } }).shaped, true);
});

test('the election figures from the page: the runbook\'s mapping, from an English browser in Helsinki', () => {
  const { config } = JSON.parse(readFileSync(new URL('../docs/work-specs/playout-election-package/replay-source.json', import.meta.url), 'utf8'));
  const by = config.mapping.outputs;
  assert.deepEqual(formats.formatChoices({ value: 225000, current: undefined, locale: 'en-GB', zone: ZONE })[0].format, by['parties.KOK.votes'].format);
  assert.deepEqual(review({ value: '2026-12-23T18:14:00Z' }).format, by['summary.updated'].format);
});

test('the plan writes a set format, takes one away, keeps a fallback, and leaves every other output alone', () => {
  const format = { kind: 'number', locale: 'fi-FI', decimals: 0 };
  const outputs = { votes: { from: 'votes', format, fallback: '-' }, other: { from: 'other', format } };
  const bindings = { G: { f0: 'external.e1.votes' }, H: { f0: 'external.e1.other' } };
  const plan = (formatsSet) =>
    connectorPlan({
      graphic: 'G',
      bindings,
      source: { id: 'e1', label: 'R', config: { v: 1, configRevision: 1, endpoint: 'https://r.example/x', mapping: { v: 1, sourceId: 'e1', configRevision: 1, outputs } } },
      rows: [{ fieldId: 'f0', label: 'Votes', status: 'name', path: 'external.e1.votes', candidates: [], current: 'external.e1.votes' }],
      choices: {},
      collections: [],
      adapters: {},
      columns: {},
      formats: formatsSet,
    }).source.config.mapping.outputs;
  assert.deepEqual(plan({}), outputs);
  const twelve = { kind: 'date', locale: 'en-US', timeZone: ZONE, show: 'time', hours: 12 };
  assert.deepEqual(plan({ votes: twelve }), { ...outputs, votes: { from: 'votes', fallback: '-', format: twelve } });
  const english = { ...format, locale: 'en-GB' };
  assert.deepEqual(plan({ votes: english }), { ...outputs, votes: { from: 'votes', fallback: '-', format: english } });
  assert.deepEqual(plan({ votes: null }), { ...outputs, votes: { from: 'votes', fallback: '-' } });
});
