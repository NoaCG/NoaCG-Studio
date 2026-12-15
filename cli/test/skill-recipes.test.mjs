// The skill's recipes stay small and their index cannot drift (docs/work-specs/
// agent-graphic-recipes/spec.md, D3, D4 and AC-2). A recipe is read only when the agent makes that
// kind of graphic, so SKILL.md carries one short index of them and nothing more: the index stays
// within 15 lines however many recipes exist, every recipe keeps the fixed shape that makes it
// testable within 60 lines, and the index and the files name the same recipes.

import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'skill', 'noacg-graphic');
const INDEX_START = '<!-- recipe index:';
const INDEX_END = '<!-- end of recipe index -->';
const INDEX_MAX_LINES = 15;
const RECIPE_MAX_LINES = 60;
/** D3's shape, in order: the headings every recipe has. */
export const RECIPE_HEADINGS = ['When to use it', 'What the operator does live', 'Fields', 'Buttons', 'Offer unasked', 'Check in `noacg inspect` before hand-in'];

const lines = (text) => text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');

/** What is wrong with the skill's recipes: `skill` is SKILL.md's text, `recipes` maps an id to its file's text. */
export function recipeProblems(skill, recipes) {
  const problems = [];
  const all = lines(skill);
  const start = all.findIndex((l) => l.startsWith(INDEX_START));
  const end = all.indexOf(INDEX_END);
  if (start < 0 || end < start) return ['SKILL.md has no recipe index between its two marker comments'];
  const index = all.slice(start, end + 1);
  if (index.length > INDEX_MAX_LINES) problems.push(`the recipe index in SKILL.md is ${index.length} lines, the limit is ${INDEX_MAX_LINES}`);
  const listed = index.map((l) => /^\s+- `([a-z0-9-]+)`:/.exec(l)?.[1]).filter(Boolean);
  for (const id of listed) if (!Object.hasOwn(recipes, id)) problems.push(`the index lists "${id}", which has no references/recipes/${id}.md`);
  for (const [id, text] of Object.entries(recipes)) {
    if (!listed.includes(id)) problems.push(`references/recipes/${id}.md is not in SKILL.md's recipe index`);
    const body = lines(text);
    if (body.length > RECIPE_MAX_LINES) problems.push(`references/recipes/${id}.md is ${body.length} lines, the limit is ${RECIPE_MAX_LINES}`);
    const headings = body.filter((l) => l.startsWith('## ')).map((l) => l.slice(3).trim());
    const missing = RECIPE_HEADINGS.filter((h) => !headings.includes(h));
    if (missing.length) problems.push(`references/recipes/${id}.md misses ${missing.map((h) => `"## ${h}"`).join(', ')}`);
  }
  return problems;
}

async function shipped() {
  const skill = await fs.readFile(path.join(SKILL, 'SKILL.md'), 'utf8');
  const dir = path.join(SKILL, 'references', 'recipes');
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.md'));
  const recipes = Object.fromEntries(await Promise.all(files.map(async (f) => [f.slice(0, -3), await fs.readFile(path.join(dir, f), 'utf8')])));
  return { skill, recipes };
}

test('the shipped recipes are small, keep their shape and match the index', async () => {
  const { skill, recipes } = await shipped();
  assert.ok(Object.keys(recipes).length > 0, 'references/recipes/ holds at least one recipe');
  assert.deepEqual(recipeProblems(skill, recipes), []);
});

test('the check fails on each kind of drift', async () => {
  const { skill, recipes } = await shipped();
  const [id, text] = Object.entries(recipes)[0];
  const grown = skill.replace(INDEX_END, `${Array.from({ length: INDEX_MAX_LINES }, (_, i) => `  - \`extra-${i}\`: words`).join('\n')}\n${INDEX_END}`);
  assert.ok(recipeProblems(grown, recipes).some((p) => /index in SKILL\.md is \d+ lines/.test(p)), 'an index over 15 lines');
  assert.ok(recipeProblems(grown, recipes).some((p) => /lists "extra-0", which has no/.test(p)), 'an index entry with no file');
  assert.ok(recipeProblems(skill, { ...recipes, unlisted: text }).some((p) => /unlisted\.md is not in SKILL\.md's recipe index/.test(p)), 'a file not in the index');
  assert.ok(recipeProblems(skill, { ...recipes, [id]: `${text}${'\nmore'.repeat(RECIPE_MAX_LINES)}` }).some((p) => /lines, the limit is 60/.test(p)), 'a recipe over 60 lines');
  assert.ok(recipeProblems(skill, { ...recipes, [id]: text.replace('## Offer unasked', '## Extras') }).some((p) => /misses "## Offer unasked"/.test(p)), 'a recipe missing a heading');
  assert.deepEqual(recipeProblems(skill.replace(INDEX_END, ''), recipes), ['SKILL.md has no recipe index between its two marker comments']);
});
