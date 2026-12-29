// gate: factory
// needs: browser
// guards: src/control/samplePeople.ts, src/templates/**
//
// The production page asks before our own sample name goes on air (#5073), and knows the names from one
// list. A design whose name field starts with a person the list lacks would air without the question.

import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';
import { isSamplePerson } from '../src/control/sampleName.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The fields that hold a person's name, by their titles in the catalog. */
const PERSON = /^(Name|Player( \d)?|Player name|Candidate( \d name)?|Speaker( [AB])?|Speaker or cue|Reporter|Guest( name)?|Host( name)?|Left name|Right name|Caller( \d)?|Caster \d|Artist|Presenter|Asked by|Read by|Given name|Surname|Creator|In \/ player|Out \/ detail|Composer|In-game name)$/;
/** What such a field starts with that is no sample person of ours: teams, screen names, real people, a penalty. */
const NOT_OURS = new Set(['THE TITANS', 'S1MPLE', 'Vantablack', 'Ada Lovelace', 'Albert Einstein', 'Ludwig van Beethoven', 'K. HAVERTZ', 'V. HEDMAN', 'M. ØDEGAARD', 'TRIPPING · 2 MIN']);

const fields = await withBundledPage([{ entry: path.join(root, 'src/templates/catalog.ts'), globalName: 'NOACG_CATALOG' }], (page) =>
  page.evaluate(() => Object.values(window.NOACG_CATALOG.CATALOG).flat().filter(Boolean).flatMap((v) => v.create({}).fields.map((f) => ({ id: v.id, title: f.title, value: f.value })))),
);

test('every sample person of the catalog is on the list', () => {
  const people = fields.filter((f) => PERSON.test(f.title ?? '') && typeof f.value === 'string' && f.value.trim());
  assert.ok(people.length > 100, `only ${people.length} name fields were read`);
  const missing = people.filter((f) => !NOT_OURS.has(f.value) && !isSamplePerson(f.value));
  assert.deepEqual(missing, [], 'add these to src/control/samplePeople.ts, or to NOT_OURS here when they are no person');
});
