// guards: scripts/app-clean-url.mjs, vercel.json
//
// The dev and preview servers serve the join page at all three of its doors (interaction spec
// AC-5): /j/<name>, /join/<name> and /join?p=<slug>, and the other clean pages as before.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanUrlPath, pageRedirect } from './app-clean-url.mjs';

test('the three join doors serve the join entry', () => {
  assert.equal(cleanUrlPath('/j/friday-night-live'), '/join.html');
  assert.equal(cleanUrlPath('/join/friday-night-live'), '/join.html');
  assert.equal(cleanUrlPath('/join?p=friday-night-live'), '/join.html?p=friday-night-live');
  assert.equal(cleanUrlPath('/join'), '/join.html');
  // A path form keeps its query, as Vercel's rewrite does.
  assert.equal(cleanUrlPath('/j/one-name?p=other-name'), '/join.html?p=other-name');
  assert.equal(cleanUrlPath('/join/one-name?p=other-name'), '/join.html?p=other-name');
});

test('other pages keep their clean URLs, and nothing else moves', () => {
  assert.equal(cleanUrlPath('/app'), '/app.html');
  assert.equal(cleanUrlPath('/output?s=abc'), '/output.html?s=abc');
  assert.equal(cleanUrlPath('/joinery'), '/joinery');
  assert.equal(cleanUrlPath('/jx/abc'), '/jx/abc');
  assert.equal(cleanUrlPath('/src/join/main.ts'), '/src/join/main.ts');
  assert.equal(cleanUrlPath('/fonts/x.woff2'), '/fonts/x.woff2');
});

// /downloads became /tools on 2026-12-03; the dev and preview servers follow vercel.json's
// fixed-source redirects, so an old link behaves there as in production. Only a whole one-segment
// address moves: /products, the page's name, opens it too. The Template Library's files under /downloads/ stay where they are.
test('a renamed page sends its old address on, query kept, and nothing else moves', () => {
  assert.equal(pageRedirect('/products'), '/tools');
  assert.equal(pageRedirect('/downloads'), '/tools');
  assert.equal(pageRedirect('/downloads.html'), '/tools');
  assert.equal(pageRedirect('/downloads?a=1?b=2'), '/tools?a=1?b=2');
  assert.equal(pageRedirect('/downloads/NoaCG-Template-Library.zip'), null);
  assert.equal(pageRedirect('/downloads/svg/quiz-navy.svg'), null);
  assert.equal(pageRedirect('/tools'), null);
  assert.equal(pageRedirect('/docs'), null);
});
