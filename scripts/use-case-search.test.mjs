// gate: factory
// needs: browser
// guards: src/templates/**
//
// FACET I — "what is this graphic FOR", and whether searching for it works.
//
// The owner asked for this on the 2026-08-28 walk with an example: *"if they're searching for a
// specific 'thanks for watching', they might not find it if we don't mention that... so if
// someone is confused and not really sure what they want, they can find guidance."*
//
// These are ASSERTIONS ABOUT THE SEARCH RESULT, not about the matcher. The matcher is easy to
// reason about and easy to be wrong about: measured on 2026-09-06, before the occasion facet
// existed, "be right back" returned all 21 holding screens at an identical score and the BRB
// card the reader had asked for came ELEVENTH, under five front doors and a service hold — an
// alias could only ever point at a category, and no facet said what a design was for. Nothing
// short of running the real engine over the real catalog would have said so.
//
// IT NEEDS A REAL DOM, and that is not an oversight — `withBundledPage`'s own comment has the
// reason: the search index is built out of CREATED designs, and creating one parses the html it
// just emitted. Chromium's DOM is the honest one and the whole file costs a couple of seconds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';
import * as rules from './rules.mjs';

const SPECS = [
  { entry: fileURLToPath(new URL('../src/templates/templateMeta.ts', import.meta.url)), globalName: 'NOACG_META' },
  { entry: fileURLToPath(new URL('../src/templates/search.ts', import.meta.url)), globalName: 'NOACG_SEARCH' },
  { entry: fileURLToPath(new URL('../src/model/taxonomy.ts', import.meta.url)), globalName: 'NOACG_TAXONOMY' },
];

/** Everything the assertions need, gathered in ONE page — the browser is the expensive part. */
const GATHER = (queries) => {
  const { browseTemplates, NO_BROWSE_FILTERS } = window.NOACG_SEARCH;
  const { validateTaxonomy, allTemplateMeta } = window.NOACG_META;
  const { OCCASIONS, PURPOSES } = window.NOACG_TAXONOMY;
  const search = {};
  // Facet J: the first phrase of every purpose is measured too, read from the source so a new
  // purpose is measured the day it is declared.
  for (const query of [...queries, ...PURPOSES.map((p) => p.phrases[0])]) {
    const out = browseTemplates({ ...NO_BROWSE_FILTERS, query });
    search[query] = {
      total: out.total,
      ignored: out.ignored,
      ids: out.best.map((r) => r.variant.id),
      occasionsById: Object.fromEntries(out.best.map((r) => [r.variant.id, r.meta.occasions])),
      purposesById: Object.fromEntries(out.best.map((r) => [r.variant.id, r.meta.purposes])),
      categoriesById: Object.fromEntries(out.best.map((r) => [r.variant.id, r.meta.category])),
    };
  }
  return {
    problems: validateTaxonomy(),
    occasions: OCCASIONS.map((o) => ({ id: o.id, name: o.name, phrases: o.phrases })),
    declared: allTemplateMeta()
      .filter(({ meta }) => meta.occasions.length > 0)
      .map(({ meta }) => ({ id: meta.id, occasions: meta.occasions })),
    catalogSize: allTemplateMeta().length,
    purposes: PURPOSES.map((p) => ({ id: p.id, name: p.name, phrases: p.phrases })),
    purposesByDesign: Object.fromEntries(allTemplateMeta().map(({ meta }) => [meta.id, meta.purposes])),
    creditsShelf: allTemplateMeta().filter(({ meta }) => meta.category === 'credits').map(({ meta }) => meta.id),
    search,
  };
};

/**
 * THE WORDS THAT NAME THE CREDITS SHELF, in the three languages the alias table speaks. Every one
 * of them is a person who knows exactly what they want, which is what separates them from a
 * moment phrase like "goodbye". Deliberately NOT here: "outro", which names both shelves in the
 * table because it honestly means either.
 */
const CREDITS_WORDS = [
  'credits',
  'closing credits',
  'rolling credits',
  'end titles',
  'crew',
  'special thanks',
  'supporters',
  'eftertexter',
  'sluttexter',
  'rulltext',
  'lopputekstit',
  'kreditit',
];

const BACKGROUND_WORDS = ['background', 'moving background', 'animated background', 'bakgrund', 'tausta'];

const QUERIES = [
  ...BACKGROUND_WORDS,
  'thanks for watching', // the owner's own words
  'goodbye', // the same moment, from a design NOT named after the phrase
  'be right back', // the measured failure: the right card was 11th
  'technical difficulties',
  'starting soon',
  'lower third', // an unrelated query, to prove nothing else moved
  // The two words that caught the facet stealing from the rest of the catalog — see the test
  // at the bottom of this file. Both are ordinary English words the catalog already used.
  'halftime',
  'standby',
  // FACET I MUST NOT WIDEN A WORD THAT ALREADY NAMES ONE SHELF - see the test at the bottom.
  ...CREDITS_WORDS,
  // Facet J: the jobs the row that added it was asked for, in a person's words.
  'speakers name',
  'introduce a guest',
  'keep score',
  'news flash',
  'raise money',
];

const gathered = await withBundledPage(SPECS, (page) => page.evaluate(GATHER, QUERIES));

test('the taxonomy validates, occasion rule included', () => {
  assert.deepEqual(gathered.problems, [], `${gathered.problems.join('\n')}\n${rules.text('templates/enforce-occasion-admission-through-limit-occasion')}`);
});

test('the occasion vocabulary stays closed and small', () => {
  // The ceiling and the floor are gated inside validateTaxonomy; this is the other half of the
  // rule — every value declares the words a person would actually type, or it is a filing word.
  assert.ok(gathered.occasions.length > 0 && gathered.occasions.length <= 8);
  for (const occasion of gathered.occasions) {
    assert.ok(occasion.phrases.length >= 3, `occasion "${occasion.id}" declares too few phrases`);
    for (const phrase of occasion.phrases) {
      assert.equal(phrase, phrase.toLowerCase().trim(), `phrase "${phrase}" is not written the way it is typed`);
    }
  }
});

test("the owner's example: \"thanks for watching\" finds ss09, and its company is honest", () => {
  const result = gathered.search['thanks for watching'];
  assert.equal(result.ids[0], 'ss09', `expected ss09 first, got ${result.ids.slice(0, 3).join(', ')}`);
  assert.deepEqual(result.ignored, [], 'no word of the phrase may be dropped');
  // "does not drown in every same-skin sibling": every design that comes back is a sign-off, so
  // the front doors ss09 shares a skin and a shelf with (ss04 House Hold and its siblings) are
  // not in the list at all.
  for (const id of result.ids) {
    assert.ok(
      result.occasionsById[id].includes('sign-off'),
      `${id} came back for "thanks for watching" without being a sign-off`,
    );
  }
  assert.ok(result.total >= 5, 'a confused reader should be shown the family, not one card');
  assert.ok(result.total < gathered.catalogSize / 10, 'a moment must narrow the catalog, not open it');
});

test('a sign-off is findable by a word no design is named after', () => {
  const result = gathered.search['goodbye'];
  // Measured 2026-09-06 before facet I: "goodbye" returned NOTHING and the word was reported as
  // ignored. It is the case the owner's own phrase hides, because ss09 is literally called
  // "Thanks for Watching" and would have been found by its name alone.
  assert.ok(result.total > 0, '"goodbye" reaches no design');
  assert.deepEqual(result.ignored, []);
  assert.ok(result.ids.includes('ss09'));
  assert.ok(result.ids.includes('cr01'), 'the moment must cross the shelf: a credit roll is an ending too');
  for (const id of result.ids) assert.ok(result.occasionsById[id].includes('sign-off'));
});

test('the moment outranks the form: "be right back" leads with break cards', () => {
  const result = gathered.search['be right back'];
  // The phrase is also an alias for the whole holding CATEGORY, and that stays true — a front
  // door is still offered, just under the five cards that are actually for a break. Ranking,
  // never hiding, is the rule the programme facets already follow.
  const lead = result.ids.slice(0, 5);
  for (const id of lead) {
    assert.ok(
      result.occasionsById[id].includes('break'),
      `"${id}" leads "be right back" without being a break card`,
    );
  }
  assert.ok(result.ids.includes('ss06'), 'the house BRB card must be in the result');
  assert.ok(result.ids.indexOf('ss06') < 5, 'and near the top — it was 11th before facet I');
  assert.ok(result.ids.includes('ss04'), 'the front doors are ranked down, never hidden');
  assert.ok(result.ids.indexOf('ss04') > result.ids.indexOf('ss06'));
});

test('"technical difficulties" reaches all three of them, across two shelves', () => {
  const result = gathered.search['technical difficulties'];
  for (const id of ['ss08', 'al07', 'al10']) assert.ok(result.ids.includes(id), `${id} missing`);
  assert.deepEqual(result.ignored, [], '"difficulties" used to be dropped as an unreachable word');
});

test('a background, moving or not, brings up the holding screens (#4389)', () => {
  // "background" reached no design, and "moving" alone led to the board whose description says
  // that nothing moves.
  for (const word of BACKGROUND_WORDS) {
    const { ids, ignored, categoriesById } = gathered.search[word];
    assert.deepEqual(ignored, [], word);
    assert.ok(ids.includes('ss03'), `"${word}" does not reach Glass Hold`);
    for (const id of ids) assert.equal(categoriesById[id], 'holding', `"${word}" brought up ${id}`);
  }
});

test('an undeclared design behaves exactly as it did before facet I', () => {
  // Most of the catalog declares no occasion, and that is the designed default rather than a
  // gap to be filled with guesses. The proof it costs nothing: a moment query never returns one,
  // and an ordinary query is untouched by the facet.
  const declaredIds = new Set(gathered.declared.map((d) => d.id));
  assert.ok(declaredIds.size < gathered.catalogSize / 2, 'occasions are the exception, not the rule');
  for (const query of ['thanks for watching', 'goodbye', 'technical difficulties']) {
    for (const id of gathered.search[query].ids) {
      assert.ok(declaredIds.has(id), `undeclared "${id}" answered the moment query "${query}"`);
    }
  }
  // An unrelated query still answers with the shelf it always did.
  assert.ok(gathered.search['lower third'].total > 50);
});

test('every declared occasion is one of the closed vocabulary', () => {
  const known = new Set(gathered.occasions.map((o) => o.id));
  for (const { id, occasions } of gathered.declared) {
    for (const occasion of occasions) assert.ok(known.has(occasion), `${id} declares unknown occasion "${occasion}"`);
  }
});

test('an occasion phrase adds a purpose and never DELETES a word', () => {
  // THE REGRESSION THIS FILE EXISTS FOR, after the gate itself missed it once.
  //
  // Alias expansion normally CONSUMES its phrase, and facet I mints a key for every phrase a
  // person might type at a moment — so the first version of it quietly ate ordinary English words
  // the catalog was already using. Measured on the branch: "halftime" lost ig20, the half-time
  // notes board and the ONLY design that answers the word, and "standby" lost the four live bugs.
  // Nothing downstream can rescue that: `browseTemplates` drops a design scoring zero on both
  // halves before the named-alias bonus is ever reached.
  //
  // The general rule, asserted through the two words that broke: a moment ranks its designs up,
  // and every design the word ALREADY reached is still reachable by it.
  const halftime = gathered.search['halftime'];
  assert.ok(halftime.ids.includes('ig20'), '"halftime" no longer reaches the half-time notes board');
  assert.ok(
    halftime.occasionsById[halftime.ids[0]].includes('break'),
    'and the break screens should still lead it',
  );

  const standby = gathered.search['standby'];
  for (const id of ['bug09', 'bug10', 'bug11', 'bug12']) {
    assert.ok(standby.ids.includes(id), `"standby" no longer reaches the live bug ${id}`);
  }
  assert.ok(standby.ids.includes('al10') && standby.ids.includes('ss08'));
  assert.ok(
    standby.occasionsById[standby.ids[0]].includes('technical-problem'),
    'and a standby card should still lead it',
  );
});

test('a word that NAMES one shelf is not widened by the moment it happens at', () => {
  // THE SECOND WAY FACET I CAN DAMAGE A WORD, and the one that reached the merge queue.
  //
  // The first (the test above) was an occasion phrase EATING a word. This is the mirror: eight
  // credits aliases were handed `occasions: ['sign-off']` as well as their shelf, and an occasion
  // ADMITS designs rather than only ranking them. `sign-off` spans two shelves, so "end titles"
  // began answering with the credits shelf PLUS five holding screens - 17 where the shelf holds
  // 12. Measured 2026-09-06 on the integrated branch, where it turned the whole wave's landing
  // red on e2e/wizard-filters.spec.ts.
  //
  // The rule, and the reason this list is words rather than a derived property: whether a phrase
  // is a SHELF word or a MOMENT word is editorial, not structural. "stream ending" legitimately
  // reaches both shelves and "eftertexter" legitimately reaches one, and nothing in the data
  // tells them apart - so the vocabulary is written down and measured.
  const shelf = gathered.creditsShelf.length;
  assert.ok(shelf > 0, 'the credits shelf is empty - this test is measuring nothing');
  for (const phrase of CREDITS_WORDS) {
    const result = gathered.search[phrase];
    assert.equal(result.total, shelf, `"${phrase}" answers with ${result.total} designs, not the ${shelf} on the credits shelf`);
    for (const id of result.ids) {
      assert.equal(result.categoriesById[id], 'credits', `"${phrase}" reached ${id}, which is not on the credits shelf`);
    }
  }
});

// ── FACET J: what JOB a design does ─────────────────────────────────────────
//
// Outside users arriving with a need search by purpose ("introduce a guest", "keep score"). Every
// design does at least one job from a small closed list, and a purpose phrase finds every design
// that does that job, with those designs first.

test('every design does at least one job, and every job is in the closed vocabulary', () => {
  const known = new Set(gathered.purposes.map((p) => p.id));
  assert.ok(known.size > 0 && known.size <= 20, `${known.size} purposes is not a small list`);
  const ids = Object.keys(gathered.purposesByDesign);
  assert.equal(ids.length, gathered.catalogSize);
  for (const id of ids) {
    const purposes = gathered.purposesByDesign[id];
    assert.ok(purposes.length > 0, `${id} does no job from the vocabulary`);
    for (const purpose of purposes) assert.ok(known.has(purpose), `${id} declares "${purpose}", which is not in PURPOSES`);
  }
  for (const purpose of gathered.purposes) {
    assert.ok(purpose.phrases.length >= 3, `purpose "${purpose.id}" declares too few phrases`);
    for (const phrase of purpose.phrases) {
      assert.equal(phrase, phrase.toLowerCase().trim(), `phrase "${phrase}" is not written the way it is typed`);
    }
  }
});

test('a purpose phrase finds every design that does the job, and leads with them', () => {
  for (const purpose of gathered.purposes) {
    const phrase = purpose.phrases[0];
    const result = gathered.search[phrase];
    assert.deepEqual(result.ignored, [], `"${phrase}" dropped a word`);
    const doers = Object.entries(gathered.purposesByDesign).filter(([, list]) => list.includes(purpose.id)).map(([id]) => id);
    for (const id of doers) assert.ok(result.ids.includes(id), `"${phrase}" does not find ${id}, which does "${purpose.id}"`);
    const lead = result.ids.slice(0, doers.length);
    for (const id of lead) {
      assert.ok(result.purposesById[id].includes(purpose.id), `${id} leads "${phrase}" without doing "${purpose.id}"`);
    }
  }
});

test('the jobs the row names are findable by the words a person types', () => {
  // A speaker's name, scores, breaking news: each answers with designs that do that job first.
  for (const [phrase, purpose] of [
    ['speakers name', 'introduce-someone'],
    ['introduce a guest', 'introduce-someone'],
    ['keep score', 'scores-and-results'],
    ['news flash', 'news-and-alerts'],
    ['raise money', 'raise-money'],
  ]) {
    const result = gathered.search[phrase] ?? null;
    assert.ok(result, `"${phrase}" was not measured`);
    assert.ok(result.total > 0, `"${phrase}" finds nothing`);
    assert.ok(result.purposesById[result.ids[0]].includes(purpose), `"${phrase}" leads with ${result.ids[0]}`);
  }
});
