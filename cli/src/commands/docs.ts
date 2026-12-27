// `noacg docs` - print the skill and its reference texts (shipped in the package under skill/).
// `docs skill` is the procedure itself, so a session that never installed the plugin (the
// Downloads prompt says "read docs skill") follows the same loop, delivery and reporting rules.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT_OK, refuseStray, refuseStrayArgs, UsageError, type Out, type ParsedArgs } from '../output.js';

/** The reference texts, one file each under references/ (benchmarks/harness/lib/skill-pin.mjs reads
 *  this list as written). `skill` is SKILL.md itself, listed before them. Every reference is here:
 *  the skill sends its reader to `noacg docs setup` and `noacg docs hand-in`, so a topic missing
 *  from this list reads as one that does not exist (issue #769, the futsal trial). */
const TOPICS = ['contract', 'package', 'validator', 'control', 'preview', 'setup', 'self-check', 'critique', 'hand-in', 'share', 'show', 'values', 'design-notes', 'brand', 'svg', 'production', 'replace', 'delivery', 'operate'] as const;
const ALL_TOPICS = ['skill', ...TOPICS] as const;
export type DocTopic = (typeof ALL_TOPICS)[number];

/** The skill directory: `<package>/skill/noacg-graphic`, resolved beside dist/. */
export function skillDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'skill', 'noacg-graphic');
}

let referenceNames: Promise<string[]> | undefined;
let recipeNames: Promise<string[]> | undefined;

/** The recipe ids: one file each under references/recipes/ (docs/work-specs/agent-graphic-recipes,
 *  D1). A recipe is read only when the agent makes that kind of graphic, so it is not a topic. */
export function recipeIds(): Promise<string[]> {
  recipeNames ??= fs
    .readdir(path.join(skillDir(), 'references', 'recipes'))
    .then((files) => files.filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort())
    .catch(() => []);
  return recipeNames;
}

/** The text as a reader of `noacg docs` or the MCP docs tool gets it (issue #769). The skill's texts
 *  name each other as files (`references/<name>.md`), which a plugin install has beside them and
 *  this reader does not, so each becomes the command that prints it. A line that is only an HTML
 *  comment goes: it is a note for whoever maintains the file (a generated block's source), invisible
 *  when rendered. */
async function forCliReader(text: string): Promise<string> {
  referenceNames ??= fs.readdir(path.join(skillDir(), 'references')).then((files) => files.filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)));
  const names = await referenceNames;
  const recipes = await recipeIds();
  // Code fences (indented ones too) stay as written: what is in them is part of an example
  // (`<!-- now-playing.html -->`).
  return text
    .split(/(^[ \t]*```[\s\S]*?^[ \t]*```)/m)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .split('\n')
            .filter((line) => !(line.trim().startsWith('<!--') && line.trim().endsWith('-->')))
            .join('\n')
            .replace(/`(?:references\/)?recipes\/([a-z][a-z0-9-]*)\.md`/g, (whole, id: string) => (recipes.includes(id) ? `\`noacg docs recipe ${id}\`` : whole))
            .replace(/`(?:references\/)?([a-z][a-z-]*)\.md`/g, (whole, name: string) => (names.includes(name) ? `\`noacg docs ${name}\`` : whole)),
    )
    .join('');
}

/** `topic` is a topic, or `recipe <id>` (`recipe/<id>` too): the MCP tool takes the words of the
 *  CLI command the skill names, `noacg docs recipe timer`, as one topic. */
export async function readDoc(topic: string): Promise<string> {
  const recipe = /^recipe(?:[\s/]+(\S*))?\s*$/.exec(topic.trim());
  if (recipe) return readRecipe(recipe[1] ?? '');
  if (topic === 'skill') {
    // The skill without its front matter, which only a plugin loader reads.
    return forCliReader((await fs.readFile(path.join(skillDir(), 'SKILL.md'), 'utf8')).replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n)+/, ''));
  }
  const file = path.join(skillDir(), 'references', `${topic}.md`);
  if (!(TOPICS as readonly string[]).includes(topic)) {
    throw new UsageError(`Unknown topic "${topic}". Topics: ${ALL_TOPICS.join(', ')}.`);
  }
  return forCliReader(await fs.readFile(file, 'utf8'));
}

async function readRecipe(id: string): Promise<string> {
  const ids = await recipeIds();
  if (!ids.includes(id)) {
    throw new UsageError(`${id ? `Unknown recipe "${id}"` : 'Name a recipe'}. Recipes: ${ids.join(', ') || 'none'}  (noacg docs recipe <id>).`);
  }
  return forCliReader(await fs.readFile(path.join(skillDir(), 'references', 'recipes', `${id}.md`), 'utf8'));
}

export function docTopics(): readonly string[] {
  return ALL_TOPICS;
}

export async function runDocs(args: ParsedArgs, out: Out): Promise<number> {
  const topic = args._[1];
  // `docs recipe <id>` takes the recipe's id as its second word; every other topic is one word.
  if (topic === 'recipe') refuseStray('docs recipe', args._.slice(3), 'one recipe id');
  else refuseStrayArgs(args, 1);
  if (!topic) {
    const recipes = await recipeIds();
    out.result({ ok: true, topics: ALL_TOPICS, recipes });
    out.say(`Topics: ${ALL_TOPICS.join(', ')}  (noacg docs <topic>)\nRecipes: ${recipes.join(', ') || 'none'}  (noacg docs recipe <id>)`);
    return EXIT_OK;
  }
  const recipe = topic === 'recipe' ? (args._[2] ?? '') : undefined;
  const text = recipe === undefined ? await readDoc(topic) : await readRecipe(recipe);
  out.result({ ok: true, topic, ...(recipe === undefined ? {} : { recipe }), text });
  out.say(text);
  return EXIT_OK;
}
