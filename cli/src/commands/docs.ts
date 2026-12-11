// `noacg docs` - print the skill and its reference texts (shipped in the package under skill/).
// `docs skill` is the procedure itself, so a session that never installed the plugin (the
// Downloads prompt says "read docs skill") follows the same loop, delivery and reporting rules.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT_OK, refuseStrayArgs, UsageError, type Out, type ParsedArgs } from '../output.js';

/** The reference texts, one file each under references/ (benchmarks/harness/lib/skill-pin.mjs reads
 *  this list as written). `skill` is SKILL.md itself, listed before them. Every reference is here:
 *  the skill sends its reader to `noacg docs setup` and `noacg docs hand-in`, so a topic missing
 *  from this list reads as one that does not exist (issue #769, the futsal trial). */
const TOPICS = ['contract', 'package', 'validator', 'control', 'preview', 'setup', 'critique', 'hand-in', 'share', 'design-notes'] as const;
const ALL_TOPICS = ['skill', ...TOPICS] as const;
export type DocTopic = (typeof ALL_TOPICS)[number];

/** The skill directory: `<package>/skill/noacg-graphic`, resolved beside dist/. */
export function skillDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'skill', 'noacg-graphic');
}

let referenceNames: Promise<string[]> | undefined;

/** The text as a reader of `noacg docs` or the MCP docs tool gets it (issue #769). The skill's texts
 *  name each other as files (`references/<name>.md`), which a plugin install has beside them and
 *  this reader does not, so each becomes the command that prints it. A line that is only an HTML
 *  comment goes: it is a note for whoever maintains the file (a generated block's source), invisible
 *  when rendered. */
async function forCliReader(text: string): Promise<string> {
  referenceNames ??= fs.readdir(path.join(skillDir(), 'references')).then((files) => files.filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)));
  const names = await referenceNames;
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
            .replace(/`(?:references\/)?([a-z][a-z-]*)\.md`/g, (whole, name: string) => (names.includes(name) ? `\`noacg docs ${name}\`` : whole)),
    )
    .join('');
}

export async function readDoc(topic: string): Promise<string> {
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

export function docTopics(): readonly string[] {
  return ALL_TOPICS;
}

export async function runDocs(args: ParsedArgs, out: Out): Promise<number> {
  refuseStrayArgs(args, 1);
  const topic = args._[1];
  if (!topic) {
    out.result({ ok: true, topics: ALL_TOPICS });
    out.say(`Topics: ${ALL_TOPICS.join(', ')}  (noacg docs <topic>)`);
    return EXIT_OK;
  }
  const text = await readDoc(topic);
  out.result({ ok: true, topic, text });
  out.say(text);
  return EXIT_OK;
}
