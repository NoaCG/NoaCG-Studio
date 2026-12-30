// guards: scripts/changelog.mjs, changelog.html, cli/CHANGELOG.md, cli/BRIDGE_CHANGELOG.md, creator/CHANGELOG.md, companion-module/CHANGELOG.md
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { loadTools, renderChangelogHtml, textHtml, TOOLS, versionsIn } from './changelog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('every numbered version of every change list is found, and what waits for a release is not', () => {
  for (const { file } of TOOLS) {
    const text = readFileSync(path.join(ROOT, file), 'utf8');
    const headings = [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]).filter((one) => !/^(Unreleased|Earlier versions)$/.test(one));
    assert.deepEqual(versionsIn(text).map(({ version }) => version), headings.map((one) => one.split(/\s/)[0]), file);
  }
  assert.deepEqual(versionsIn('# T\n\n## Unreleased\n\nSoon.\n\n## 0.2.0-alpha.1\n\nTwo.\n\n## 0.1.0 - 2026-12-01\n\nOne.\n'),
    [{ version: '0.2.0-alpha.1', date: null, text: 'Two.' }, { version: '0.1.0', date: '2026-12-01', text: 'One.' }]);
});

test('text, lists, commands and links come out as such, and nothing in them is taken for HTML', () => {
  assert.equal(textHtml('One\ntwo.\n\n- **A <b>.** Run `x **y** <dir>`\n  now.\n- See [it](https://x.test/a) or https://x.test/b.\n\n```\na <b>\n```'),
    '<p>One two.</p>\n<ul><li><strong>A &lt;b&gt;.</strong> Run <code>x **y** &lt;dir&gt;</code> now.</li>' +
    '<li>See <a href="https://x.test/a">it</a> or <a href="https://x.test/b">https://x.test/b</a>.</li></ul>\n<pre><code>a &lt;b&gt;</code></pre>');
  assert.throws(() => textHtml('```\nnever closed'), /no end/);
});

test('Creator is listed once its page is on the site', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'changelog-'));
  try {
    for (const { file } of TOOLS) {
      mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
      writeFileSync(path.join(root, file), '## 1.0.0\n\nFirst.\n');
    }
    assert.deepEqual(loadTools(root).map(({ id }) => id), ['bridge', 'cli', 'companion']);
    writeFileSync(path.join(root, 'creator.html'), '');
    assert.match(renderChangelogHtml(loadTools(root)), /<section class="cl-tool" id="creator">[^]*id="creator-1\.0\.0"/);
    writeFileSync(path.join(root, TOOLS[1].file), '## Unreleased\n\nSoon.\n');
    assert.throws(() => loadTools(root), /has no version/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the page holds the real lists, every version once', () => {
  const html = renderChangelogHtml();
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(html.includes('\0'), false);
  assert.equal(html.includes('**'), false, 'a bold mark that was not closed on its line');
});
