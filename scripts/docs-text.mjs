// THE DOCS AS PLAIN TEXT, for agents and anything else that reads without a browser: each guide of
// docs.html as Markdown at /docs/<guide>.md, and /llms.txt, the map that lists them. Made from
// docs.html, whose nav says what the guides are and in which order, so a guide is written once.
// vite.config.ts serves them in the dev server and writes them in the build.

import { readFileSync } from 'node:fs';
import { parse } from 'parse5';

export const ORIGIN = 'https://noacg.studio';

const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value;
const hasClass = (node, name) => (attr(node, 'class') ?? '').split(/\s+/).includes(name);
const kids = (node) => node.childNodes ?? [];
const textOf = (node) => (node.nodeName === '#text' ? node.value : kids(node).map(textOf).join(''));
const squash = (text) => text.replace(/[\s\u00a0]+/g, ' ');
function* walk(node) {
  yield node;
  for (const child of kids(node)) yield* walk(child);
}

const BLOCKS = new Set(['p', 'ul', 'ol', 'dl', 'dt', 'dd', 'div', 'section', 'figure', 'figcaption', 'table', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5']);
/** Drawn by the page and empty of words, or a control that only the page can use. */
const SKIP = new Set(['#comment', 'script', 'style', 'input', 'svg', 'button']);
const skipped = (node) => SKIP.has(node.nodeName) || (node.nodeName === 'i' && (hasClass(node, 'eye') || hasClass(node, 'ico'))) || hasClass(node, 'agent-tabs') || hasClass(node, 'agent-alt');

function inline(node, link) {
  if (skipped(node)) return '';
  if (node.nodeName === '#text') return squash(node.value);
  const inner = () => kids(node).map((n) => inline(n, link)).join('');
  const wrap = (mark) => {
    const text = inner();
    return text.trim() ? text.replace(/^(\s*)([\s\S]*?)(\s*)$/, `$1${mark}$2${mark}$3`) : text;
  };
  switch (node.nodeName) {
    case 'code': return `\`${squash(textOf(node)).trim()}\``;
    case 'strong': case 'b': return hasClass(node, 'nm') ? textOf(node) : wrap('**');
    case 'em': return hasClass(node, 'tag') ? ` (${textOf(node)})` : wrap('*');
    case 'br': return '\n';
    case 'a': {
      const to = link(attr(node, 'href') ?? '');
      return to ? `[${inner().trim()}](${to})` : inner();
    }
    case 'img': return `![${squash(attr(node, 'alt') ?? '')}](${link(attr(node, 'src') ?? '')})`;
    default: return inner();
  }
}

const indent = (text, by) => text.split('\n').map((line, i) => (i && line ? by + line : line)).join('\n');

/** A node's content as Markdown blocks: runs of inline content become one paragraph each. */
function blocks(node, link) {
  const out = [];
  let run = '';
  const flush = () => {
    if (run.trim()) out.push(run.trim().replace(/ *\n */g, '\n'));
    run = '';
  };
  for (const child of kids(node)) {
    if (skipped(child)) continue;
    if (!BLOCKS.has(child.nodeName)) {
      run += inline(child, link);
      continue;
    }
    flush();
    out.push(...block(child, link));
  }
  flush();
  return out;
}

function block(node, link) {
  const one = () => kids(node).map((n) => inline(n, link)).join('').trim();
  switch (node.nodeName) {
    case 'h2': return [`# ${one()}`];
    case 'h3': return [`## ${one()}`];
    case 'h4': case 'h5': return [`### ${one()}`];
    case 'pre': return ['```\n' + textOf(node).trim() + '\n```'];
    case 'ul': case 'ol': {
      const items = kids(node).filter((n) => n.nodeName === 'li').map((li, i) => {
        const mark = node.nodeName === 'ol' ? `${i + 1}. ` : '- ';
        return mark + indent(blocks(li, link).join('\n\n').replace(/\n\n(?=\s*[-\d])/g, '\n'), ' '.repeat(mark.length));
      });
      return [items.join('\n')];
    }
    case 'table': {
      const rows = [...walk(node)].filter((n) => n.nodeName === 'tr').map((tr) =>
        kids(tr).filter((c) => c.nodeName === 'td' || c.nodeName === 'th').map((c) => blocks(c, link).join(' ').replace(/\s*\n\s*/g, ' ').replace(/[\\|]/g, '\\$&')));
      const line = (cells) => `| ${cells.join(' | ')} |`;
      return [[line(rows[0]), line(rows[0].map(() => '---')), ...rows.slice(1).map(line)].join('\n')];
    }
    default: {
      const label = attr(node, 'data-label');
      return [...(label ? [`### ${label}`] : []), ...blocks(node, link)];
    }
  }
}

/** The guides in the order of the docs' own nav: `{ id, title, summary, markdown }`. `html` is the
 *  page with its build-time markers already filled in. */
export function docsGuides(html) {
  const all = [...walk(parse(html))];
  const byId = new Map(all.filter((n) => attr(n, 'id')).map((n) => [attr(n, 'id'), n]));
  const nav = all.find((n) => n.nodeName === 'nav' && hasClass(n, 'doc-nav'));
  const ids = [...walk(nav)].filter((n) => n.nodeName === 'a').map((a) => (attr(a, 'href') ?? '').slice(1));
  // A guide nested in another (the graphic types, under Graphics) is left to its own file.
  const owner = new Map();
  for (const id of ids) for (const n of walk(byId.get(id))) if (attr(n, 'id')) owner.set(attr(n, 'id'), id);

  return ids.map((id) => {
    const section = byId.get(id);
    const own = { ...section, childNodes: kids(section).filter((n) => !(n.nodeName === 'section' && ids.includes(attr(n, 'id')))) };
    const link = (href) => {
      if (!href.startsWith('#')) return new URL(href, `${ORIGIN}/docs`).href;
      const guide = owner.get(href.slice(1));
      // A link inside the same guide has nowhere to go in a text.
      return !guide || guide === id ? '' : `${ORIGIN}/docs/${guide}.md`;
    };
    const [heading, ...rest] = blocks(own, link);
    const title = heading.replace(/^#+ /, '');
    // Every file starts at the top level, whichever level the guide has on the page.
    const body = heading.startsWith('## ') ? rest.map((b) => b.replace(/^###(?= )/, '##')) : rest;
    // The opening sentence, where the guide opens with one.
    const first = /^[A-Z][\s\S]*[.:?]$/.test(rest[0]) ? rest[0] : '';
    const summary = squash(first.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '')).split(/(?<=[.!?:]) /)[0].replace(/:$/, '.');
    return { id, title, summary, markdown: `# ${title}\n\n${body.join('\n\n')}\n\nOn the web: ${ORIGIN}/docs#${id}\n` };
  });
}

/** /llms.txt (llmstxt.org): what NoaCG is, how an agent works with it, and every guide. */
export function llmsTxt(guides) {
  return `# NoaCG Studio

> Broadcast graphics and playout in the browser: lower thirds, scoreboards, tickers, quizzes and more, made from a template, an SVG or code, then played live from noacg.studio or exported to OGraf, CasparCG, SPX Graphics, H2R Graphics, LiveOS, OBS and vMix. Free and open source (AGPL-3.0).

## For an agent

For the person: [Use NoaCG with your agent](${ORIGIN}/agents)

- With a terminal: use the \`noacg\` command, \`npx -y @noacg/cli\`. \`noacg docs skill\` prints how to make, check and save a graphic. Guide: [Make graphics with a coding agent](${ORIGIN}/docs/claude-code.md)
- In a chat app that takes connectors: the MCP address is ${ORIGIN}/mcp. It reads the person's library and prepares a production. Guide: [Prepare a show from a chat app](${ORIGIN}/docs/chat-connector.md)
- By screen: the app is ${ORIGIN}/app and needs JavaScript. Productions are at ${ORIGIN}/app#/home/productions. A person signs in themselves.

## Docs

${guides.map((g) => `- [${g.title}](${ORIGIN}/docs/${g.id}.md)${g.summary ? `: ${g.summary}` : ''}`).join('\n')}

## More

- [Products](${ORIGIN}/tools): NoaCG Bridge for CasparCG, the Companion module and the command line tool
- [Graphics templates](${ORIGIN}/templates)
- [SVG templates to edit and import](${ORIGIN}/svg-templates)
- [What's new](${ORIGIN}/whats-new), and [every version of the tools](${ORIGIN}/changelog)
- [Status](https://status.noacg.studio)
- [Source and issues](https://github.com/NoaCG/NoaCG-Studio)
`;
}

/** Every text by its address. `fill` puts the generated parts into docs.html, as the page's own build does. */
export function docsTexts(fill = (html) => html) {
  const guides = docsGuides(fill(readFileSync(new URL('../docs.html', import.meta.url), 'utf8')));
  return new Map([...guides.map((g) => [`/docs/${g.id}.md`, g.markdown]), ['/llms.txt', llmsTxt(guides)]]);
}
