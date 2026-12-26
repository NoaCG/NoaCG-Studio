// One way in for each coding agent, the same steps on the Tools page, the docs and the studio card (#3407).
// guards: src/docs/agentRoutes.ts, .claude-plugin/marketplace.json, README.md, cli/README.md, cli/src/skillVersion.ts, docs/AGENT_CLI.md, tools.html, docs.html, vite.config.ts, src/components/wizard/ai/AgentRouteCard.tsx
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { AGENT_ROUTES, AGENT_ROUTES_MARKER, renderAgentRoutes } from '../src/docs/agentRoutes.ts';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const count = (text, needle) => text.split(needle).length - 1;
const commands = AGENT_ROUTES.flatMap((r) => r.steps.flatMap((s) => s.commands ?? []));

test('Claude Code, Codex, Antigravity and another agent each have a short way in', () => {
  assert.deepEqual(AGENT_ROUTES.map((r) => r.id), ['claude', 'codex', 'antigravity', 'other']);
  for (const r of AGENT_ROUTES) assert.ok(r.steps.length <= 2, `${r.label}: ${r.steps.length} steps`);
  assert.equal(AGENT_ROUTES.find((r) => r.id === 'other').steps.filter((s) => s.prompt).length, 1);
  assert.doesNotMatch(JSON.stringify(AGENT_ROUTES), /—/);
});

test('every command is a row of the Distribution table in docs/AGENT_CLI.md', () => {
  const doc = read('docs/AGENT_CLI.md');
  const from = doc.indexOf('## Distribution');
  const table = doc.slice(from, doc.indexOf('\n## ', from + 1)).split('\n').filter((line) => line.startsWith('|')).join('\n');
  assert.ok(commands.length >= 3);
  for (const command of commands) assert.ok(table.includes(command), `not in the table: ${command}`);
});

test('the folders Codex downloads hold every plugin, in each place the command is written', () => {
  const add = commands.find((c) => c.startsWith('codex plugin marketplace add'));
  const folders = [...add.matchAll(/--sparse (\S+)/g)].map((m) => m[1]);
  assert.ok(folders.includes('.claude-plugin'), add);
  for (const { source } of JSON.parse(read('.claude-plugin/marketplace.json')).plugins) {
    assert.ok(folders.some((f) => source.startsWith(`./${f}/`)), `${source} is outside ${folders}`);
  }
  for (const file of ['README.md', 'cli/README.md', 'docs.html', 'cli/src/skillVersion.ts']) {
    const text = read(file);
    assert.ok(text.includes(add), `${file} does not have: ${add}`);
    assert.equal(count(text, add), count(text, 'codex plugin marketplace add NoaCG/'), `${file} has an add without --sparse`);
  }
});

test('the Tools page and the docs render the routes and hand-write none of their commands', () => {
  for (const file of ['tools.html', 'docs.html']) {
    const html = read(file);
    assert.equal(count(html, AGENT_ROUTES_MARKER), 1, `${file} holds the marker once`);
  }
  // The docs keep every command one by one in Reference (#agent-setup); nothing before it repeats them.
  const docs = read('docs.html');
  const guide = docs.slice(docs.indexOf('<section id="claude-code">'), docs.indexOf('id="agent-setup"'));
  const tools = read('tools.html');
  for (const command of commands) {
    assert.ok(!tools.includes(command), `tools.html hand-writes ${command}`);
    assert.ok(!guide.includes(command), `the docs guide hand-writes ${command} before Reference`);
  }
  assert.ok(read('vite.config.ts').includes('[AGENT_ROUTES_MARKER]: () => renderAgentRoutes(renderAgentPrompt())'));
});

test('the studio card maps the same routes and holds no command of its own', () => {
  const card = read('src/components/wizard/ai/AgentRouteCard.tsx');
  assert.match(card, /import \{[^}]*AGENT_ROUTES[^}]*\} from '..\/..\/..\/docs\/agentRoutes'/);
  for (const command of commands) assert.ok(!card.includes(command), `the card hand-writes ${command}`);
});

test('the static picker works without JavaScript: radios first, Claude Code checked, one panel each', () => {
  const html = renderAgentRoutes('<pre class="prompt">P</pre>');
  const firstPanel = html.indexOf('class="agent-panel"');
  for (const r of AGENT_ROUTES) assert.ok(html.indexOf(`id="agent-${r.id}"`) < firstPanel, `${r.id} radio before the panels`);
  assert.match(html, /id="agent-claude" value="claude" checked/);
  assert.equal(count(html, 'class="agent-panel"'), AGENT_ROUTES.length);
  assert.equal(count(html, '<pre class="prompt">P</pre>'), 1);
  for (const command of commands) assert.equal(count(html, `<pre><code>${command}</code></pre>`), 1, command);
});

test('a label or step with quotes cannot break out of its attribute or element', () => {
  const html = renderAgentRoutes('', [
    { id: 'other', label: 'Say "hi" onclick=\'x\'', steps: [{ text: '<b>"t"</b>', commands: ['a "b" <c>'] }] },
  ]);
  assert.ok(html.includes('data-label="Say &quot;hi&quot; onclick=&#39;x&#39;"'), html);
  assert.ok(!html.includes('onclick=\''));
  assert.ok(html.includes('<pre><code>a &quot;b&quot; &lt;c&gt;</code></pre>'));
  assert.ok(!html.includes('<b>'));
});
