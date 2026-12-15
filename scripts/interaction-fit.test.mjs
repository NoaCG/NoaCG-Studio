// guards: src/control/interactionFit.ts
// guards: src/control/audiencePickers.ts
// guards: src/control/messageStaging.ts
// guards: src/control/resultStaging.ts
// guards: src/control/answerStaging.ts
// guards: src/model/joinCues.ts
// guards: src/model/voteFields.ts
// guards: src/model/wordCloud.ts
// guards: cli/skill/noacg-graphic/references/contract.md
//
// THE INTERACTION FIELD TITLES (#3430). The agent skill's table (contract.md section 8) lists
// exactly the titles the Interaction pickers match on, read from the matchers' own constants; a
// title added, renamed or dropped on either side fails here. And `interactionFit` agrees with the
// matcher the pickers use, with a near miss only where one needed title is missing.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { INTERACTION_PICKERS, interactionFit } = await import('../src/control/interactionFit.ts');
const { fitsPicker } = await import('../src/control/audiencePickers.ts');

const contract = readFileSync(new URL('../cli/skill/noacg-graphic/references/contract.md', import.meta.url), 'utf8');

/** The section 8 table as `picker -> [{ titles, needed }]`, in its row order. */
function documentedPickers() {
  const section = contract.split(/^## 8\. /m)[1]?.split(/^## /m)[0];
  assert.ok(section, 'contract.md has a section 8 for the Interaction fields');
  const rows = section
    .split('\n')
    .filter((l) => /^\| (?!Picker|---)/.test(l))
    .map((l) => l.replace(/\\\|/g, '\u0000').split('|').slice(1, -1).map((c) => c.trim()));
  const byPicker = new Map();
  for (const [picker, titles, needed] of rows) {
    assert.match(needed, /^(yes|no)$/, `${picker}: Needed is yes or no`);
    if (!byPicker.has(picker)) byPicker.set(picker, []);
    byPicker.get(picker).push({ titles: titles.split(',').map((t) => t.trim().toLowerCase()), needed: needed === 'yes' });
  }
  return byPicker;
}

test('the skill lists every Interaction picker with exactly the titles the product matches on', () => {
  const documented = documentedPickers();
  assert.deepEqual([...documented.keys()].sort(), INTERACTION_PICKERS.map((p) => p.name).sort());
  for (const p of INTERACTION_PICKERS) {
    const product = p.fields.map((f) => ({ titles: [...f.titles], needed: f.needed }));
    assert.deepEqual(documented.get(p.name), product, `${p.name}: the skill's rows match the product's titles, in order`);
  }
});

test('the listed titles are the ones each picker matches: any one title in a row fills its field', () => {
  for (const p of INTERACTION_PICKERS) {
    const needed = p.fields.filter((f) => f.needed);
    for (const [i, f] of needed.entries()) {
      for (const title of f.titles) {
        const fields = needed.map((g, j) => ({ field: `f${j}`, title: j === i ? title : g.titles[0] }));
        assert.equal(fitsPicker(p.kind, fields), true, `${p.name} takes a field titled ${title}`);
        assert.equal(fitsPicker(p.kind, fields.filter((_, j) => j !== i)), false, `${p.name} needs ${title} or another title of its row`);
      }
    }
  }
});

const f = (field, title) => ({ field, title });

test('interactionFit names the pickers that offer a graphic, and a near miss by its missing title', () => {
  const vote = [f('f0', 'Question'), f('f1', 'Options'), f('f2', 'Vote count')];
  assert.deepEqual(interactionFit(vote), { fits: ['Results'], near: [] }, "a vote board's Question makes it no near word cloud");
  assert.deepEqual(interactionFit([...vote, f('f3', 'Join link')]).fits, ['Results', 'Join card']);
  assert.deepEqual(interactionFit([f('f0', 'Instructions'), f('f1', 'Join link')]), { fits: ['Join card'], near: [] });
  assert.deepEqual(interactionFit([f('f0', 'Name'), f('f1', 'Role')]), { fits: [], near: [] });
  assert.deepEqual(interactionFit([f('f0', 'Kysymys'), f('f1', 'Options')]), { fits: [], near: [{ picker: 'Results', missing: ['Question'] }] });
  assert.deepEqual(interactionFit([f('f0', 'Question'), f('f1', 'Vaihtoehdot'), f('f2', 'Vote status')]).near, [{ picker: 'Results', missing: ['Options'] }]);
  assert.deepEqual(interactionFit([f('f0', 'Kysymys'), f('f1', 'Words')]), { fits: [], near: [{ picker: 'Word cloud', missing: ['Question'] }] });
  assert.deepEqual(interactionFit([f('f0', 'Otsikko'), f('f1', 'Answer cards')]), { fits: [], near: [{ picker: 'Answer wall', missing: ['Heading'] }] });
  assert.deepEqual(interactionFit([f('f0', 'Question'), f('f1', 'Words')]), { fits: ['Word cloud'], near: [] });
  // A rating board (audience-question-types D6) fits Results: it is offered for a rating.
  assert.deepEqual(interactionFit([...vote, f('f5', 'Average'), f('f6', 'Average label')]), { fits: ['Results'], near: [] });
});

test('a shared or everyday title is no near miss: a quiz, a Q&A card, a lower third with a Heading', () => {
  const quiz = [f('f0', 'Question'), f('f1', 'Answer A'), f('f2', 'Correct answer')];
  assert.deepEqual(interactionFit(quiz), { fits: [], near: [] }, 'a quiz is no message card and no near vote board');
  assert.deepEqual(interactionFit([f('f0', 'Question'), f('f1', 'Name')]), { fits: ['Message'], near: [] });
  assert.deepEqual(interactionFit([f('f0', 'Heading'), f('f1', 'Name')]), { fits: [], near: [] });
});
