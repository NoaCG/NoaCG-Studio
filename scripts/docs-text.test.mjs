// The docs as plain text: every guide has one, nothing of the page's markup is left in it, and every
// link in it goes somewhere.
// guards: docs.html, src/docs/agentRoutes.ts, scripts/agent-prompt.mjs, scripts/site-nav.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { AGENT_ROUTES, AGENT_ROUTES_MARKER, renderAgentRoutes } from '../src/docs/agentRoutes.ts';
import { AGENT_PROMPT, renderAgentPrompt } from './agent-prompt.mjs';
import { docsTexts, ORIGIN } from './docs-text.mjs';
import { SITE_PAGES } from './site-nav.mjs';

const texts = docsTexts((html) => html.replace(AGENT_ROUTES_MARKER, () => renderAgentRoutes(renderAgentPrompt())));
const nav = /<nav class="doc-nav"[\s\S]*?<\/nav>/.exec(readFileSync(new URL('../docs.html', import.meta.url), 'utf8'))[0];
const guides = [...nav.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);

test('every guide in the docs nav has a text, and the map lists each one', () => {
  assert.ok(guides.length > 20);
  assert.deepEqual([...texts.keys()], [...guides.map((id) => `/docs/${id}.md`), '/llms.txt']);
  for (const id of guides) {
    const text = texts.get(`/docs/${id}.md`);
    assert.match(text, /^# \S/, id);
    assert.ok(text.length > 300, `${id}: ${text.length} characters`);
    assert.ok(texts.get('/llms.txt').includes(`(${ORIGIN}/docs/${id}.md)`), id);
  }
});

test('no markup is left outside code, and every link of ours goes to a page or a guide', () => {
  for (const [url, text] of texts) {
    const prose = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
    assert.ok(!/<\/?(p|div|span|strong|ul|li|a|code|section|h\d)\b/.test(prose), url);
    assert.ok(!text.includes('<!--'), url);
    for (const [, href] of prose.matchAll(/\]\(([^)]*)\)/g)) {
      assert.match(href, /^(https?|mailto):/, `${url}: ${href}`);
      if (!href.startsWith(ORIGIN)) continue;
      const path = href.slice(ORIGIN.length).split('#')[0] || '/';
      assert.ok(texts.has(path) || path in SITE_PAGES || path === '/app' || path.startsWith('/downloads/') || /^\/docs\/.+\.(png|svg)$/.test(path), `${url}: ${href}`);
    }
  }
});

test('a guide keeps its commands whole and its nested lists nested', () => {
  const agents = texts.get('/docs/claude-code.md');
  for (const route of AGENT_ROUTES) {
    assert.ok(agents.includes(`### ${route.label}\n`), route.label);
    for (const command of route.steps.flatMap((s) => s.commands ?? [])) assert.ok(agents.includes(command), command);
  }
  assert.ok(agents.includes(AGENT_PROMPT));
  assert.match(texts.get('/docs/scoreboards.md'), /^- Text\n {2}- Team 2$/m);
  assert.match(texts.get('/docs/svg.md'), /^\| App \| Settings \|\n\| --- \| --- \|$/m);
});
