// `noacg profile` (docs/work-specs/account-style-profile/spec.md AC-2): the printed profile stays
// short enough to read at the start of every session, and the command says what to do when the key
// cannot read it. No network beyond a local fake deployment. Run `npm run build` first.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';

import { copyDirName, profileText, PROFILE_TEXT_MAX_BYTES } from '../dist/commands/profile.js';

const exec = promisify(execFile);
const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'index.js');
const KEY = `noacg_ak_${'ab'.repeat(32)}`;

async function run(args, env) {
  const clean = { ...process.env, ...env };
  try {
    const { stdout } = await exec(process.execPath, [cli, ...args], { env: clean });
    return { code: 0, stdout };
  } catch (e) {
    return { code: e.code ?? 1, stdout: e.stdout ?? '' };
  }
}

/** A deployment answering only GET /api/me/profile, with `answer(req)` = [status, body]. */
async function deployment(answer) {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization });
    const [status, body] = answer(req);
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise((resolve) => server.close(resolve)) };
}

const brand = (i) => ({
  id: `look-${i}`,
  name: `Client ${i} brand with a long descriptive name`,
  notes: `Tone for client ${i}: `.padEnd(400, 'calm, plain words, no exclamation marks, '),
  colors: { accent: '#d4a017', text: '#ffffff', panel: '#101114' },
  font: 'Inter Tight',
  logo: true,
});
const favourite = (i) => ({ id: `0000000${i}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`, name: `Favourite graphic number ${i}`, type: 'lower-third', note: `Why number ${i} works: `.padEnd(200, 'keep the gold edge and the tight tracking, ') });
const BIG = { mode: 'interview', modeChosen: true, defaultBrand: { id: 'look-3', name: brand(3).name }, brands: Array.from({ length: 10 }, (_, i) => brand(i)), favourites: Array.from({ length: 20 }, (_, i) => favourite(i)) };

test('ten brands and twenty favourites, with the longest notes, print under 4 KB with every name', () => {
  const text = profileText(BIG);
  assert.ok(Buffer.byteLength(text) <= PROFILE_TEXT_MAX_BYTES, `${Buffer.byteLength(text)} bytes`);
  for (const b of BIG.brands) assert.ok(text.includes(b.name), b.name);
  for (const f of BIG.favourites) assert.ok(text.includes(f.name), f.name);
  assert.match(text, /^Mode: interview: ask one question at a time/m);
  assert.match(text, /\[default\]/);
  assert.match(text, /shortened here to stay short; `noacg profile --json` has it all/);
});

test('an account too large even without notes lists its first items and says how many more', () => {
  const huge = { ...BIG, brands: Array.from({ length: 40 }, (_, i) => brand(i)), favourites: Array.from({ length: 80 }, (_, i) => favourite(i)) };
  const text = profileText(huge);
  assert.ok(Buffer.byteLength(text) <= PROFILE_TEXT_MAX_BYTES, `${Buffer.byteLength(text)} bytes`);
  assert.match(text, /^- and \d+ more$/m);
  assert.doesNotMatch(text, /"…"/, 'a dropped note is gone, not an ellipsis');
});

test('a small profile prints its notes whole, and an empty one says so plainly', () => {
  const text = profileText({ mode: 'just-do-it', modeChosen: false, defaultBrand: null, brands: [{ id: 'a', name: 'Club gold', notes: 'Calm,\nno exclamation marks' }], favourites: [{ id: 'g', name: 'Winner card', type: 'lower-third', note: 'keep the gold edge' }] });
  assert.equal(
    text,
    [
      'Mode: just do it: build without asking, ask at most one question when the answer changes the result (the default; the user has not chosen)',
      'Default brand: none',
      'Brands (also called styles), 1:',
      '- Club gold. Notes: "Calm, no exclamation marks"',
      'Favourite graphics, 1 (copy one with `noacg profile favourite <name>`):',
      '- Winner card (lower-third): "keep the gold edge"',
    ].join('\n'),
  );
  assert.match(profileText({ mode: 'just-do-it', modeChosen: false, defaultBrand: null, brands: [], favourites: [] }), /Brands: none\nFavourite graphics: none$/);
});

test('a favourite is copied into a folder named after it', () => {
  assert.equal(copyDirName('Winner card: Gold / 2026'), 'winner-card-gold-2026-copy');
  assert.equal(copyDirName('***'), 'favourite-copy');
});

test('noacg profile reads the deployment with the key and prints the profile', async () => {
  const d = await deployment(() => [200, BIG]);
  try {
    const r = await run(['profile', '--json'], { NOACG_URL: d.url, NOACG_AGENT_KEY: KEY });
    assert.equal(r.code, 0);
    assert.deepEqual(JSON.parse(r.stdout).profile, BIG);
    assert.deepEqual(d.seen.map((s) => [s.url, s.auth]), [['/api/me/profile', `Bearer ${KEY}`]]);
    const plain = await run(['profile'], { NOACG_URL: d.url, NOACG_AGENT_KEY: KEY });
    assert.match(plain.stdout, /^Mode: interview/);
  } finally {
    await d.close();
  }
});

test('a key without profile:read is told to run noacg login again', async () => {
  const message = 'This key may not read your profile. Run `noacg login` again and allow reading your profile.';
  const d = await deployment(() => [403, { error: { code: 'forbidden', message } }]);
  try {
    const r = await run(['profile'], { NOACG_URL: d.url, NOACG_AGENT_KEY: KEY });
    assert.equal(r.code, 1);
    assert.equal(r.stdout.trim(), message);
    const fav = await run(['profile', 'favourite', 'Winner card'], { NOACG_URL: d.url, NOACG_AGENT_KEY: KEY });
    assert.equal(fav.code, 1);
    assert.equal(d.seen[1].url, '/api/me/profile?favourite=Winner%20card');
  } finally {
    await d.close();
  }
});

test('with no key it says how to log in, and asks nothing of the deployment', async () => {
  const d = await deployment(() => [500, {}]);
  try {
    const r = await run(['profile'], { NOACG_URL: d.url, NOACG_AGENT_KEY: '', NOACG_CREDENTIALS_DIR: path.join(path.dirname(cli), 'no-such-credentials') });
    assert.equal(r.code, 1);
    assert.match(r.stdout, /run `noacg login`/);
    assert.deepEqual(d.seen, []);
  } finally {
    await d.close();
  }
});
