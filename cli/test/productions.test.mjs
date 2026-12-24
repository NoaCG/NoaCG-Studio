// `noacg productions`: the printed text says what is on air and what is not known, the command
// reads with the key and asks nothing without one, and a key from before it is told what to do.
// No network beyond a local fake deployment. Run `npm run build` first.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';

import { ago, productionsText, productionText } from '../dist/commands/productions.js';

const exec = promisify(execFile);
const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'index.js');
const KEY = `noacg_ak_${'ab'.repeat(32)}`;
const NOW = Date.parse('2026-12-24T10:00:00.000Z');

async function run(args, env) {
  try {
    const { stdout } = await exec(process.execPath, [cli, ...args], { env: { ...process.env, ...env } });
    return { code: 0, stdout };
  } catch (e) {
    return { code: e.code ?? 1, stdout: e.stdout ?? '' };
  }
}

async function deployment(status, body) {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push([req.method, req.url, req.headers.authorization]);
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise((resolve) => server.close(resolve)) };
}

const NEWS = {
  id: 'id-news',
  name: 'Evening news',
  updatedAt: '2026-12-24T09:00:00.000Z',
  published: true,
  outputSeenAt: '2026-12-24T09:59:40.000Z',
  graphics: [
    { id: 'g1', name: 'Name', type: 'lower-third', layer: 5, fields: [{ id: 'f0', title: 'Name', type: 'textfield' }] },
    { id: 'g2', name: 'Score', type: 'scoreboard', fields: [{ id: 'f1', title: 'Home', type: 'number' }], fromData: ['f1'] },
  ],
  rundown: [
    { id: 'c1', label: 'Anna', kind: 'graphic', graphic: 'Name', values: { f0: 'Anna\nAndersson' }, folder: 'Opening', note: 'After the headline', endsAfterSeconds: 8 },
    { id: 'c2', label: 'Intro', kind: 'server item' },
    { id: 'c3', label: 'Gone', kind: 'graphic', graphic: null, values: {} },
  ],
  onAir: [{ graphic: 'Name', cue: { id: 'c1', label: 'Anna' }, showing: { f0: 'Anna Andersson' }, reportedAt: '2026-12-24T09:55:00.000Z' }],
  onAirNote: 'Clips are not known.',
};

test('the list says what is on air, what is not published and how many are left out', () => {
  assert.equal(
    productionsText({ productions: [{ ...NEWS, onAir: ['Name'] }, { id: 'id-2', name: 'Match', team: 'Sports', updatedAt: '', published: false }, { ...NEWS, id: 'id-3', name: 'Clips', onAir: [] }], more: 4, onAirNote: 'Clips are not known.' }, NOW),
    [
      '- Evening news [id-news]: published, output last seen 20 s ago, graphics on air: Name',
      '- Match (team Sports) [id-2]: not published',
      '- Clips [id-3]: published, output last seen 20 s ago, no graphics on air',
      '- and 4 older',
      'Clips are not known.',
      'Read one with `noacg productions "<name or id>"`.',
    ].join('\n'),
  );
  assert.equal(productionsText({ productions: [] }), 'No productions yet.');
});

test('one production prints what is on air first, then its graphics and its rundown in order', () => {
  assert.equal(
    productionText(NEWS, NOW),
    [
      'Evening news [id-news], published, output last seen 20 s ago',
      'Graphics on air:',
      '- Name, cue "Anna" [c1]. Reported 5 min ago: f0 Name: "Anna Andersson"',
      'Clips are not known.',
      'Graphics:',
      '- Name (lower-third): f0 Name',
      '- Score (scoreboard): f1 Home. From production data, not from the cue: f1',
      'Rundown:',
      '1. Anna [c1], folder Opening, Name: f0 Name: "Anna Andersson"; goes out after 8 s; note: "After the headline"',
      '2. Intro [c2], server item',
      '3. Gone [c3], a graphic that is no longer in the production',
    ].join('\n'),
  );
});

test('an unpublished production never reads as "nothing on air"', () => {
  const text = productionText({ ...NEWS, published: false, outputSeenAt: undefined, onAir: null, onAirNote: 'Not published, so only its open production page knows what is playing.' }, NOW);
  assert.doesNotMatch(text, /graphics on air/i);
  assert.match(text, /only its open production page knows/);
});

test('an old report reads as old', () => {
  assert.equal(ago('2026-12-24T09:59:00.000Z', NOW), '60 s ago');
  assert.equal(ago('2026-12-24T04:00:00.000Z', NOW), '6 h ago');
  assert.equal(ago('2026-12-20T10:00:00.000Z', NOW), '4 days ago');
  assert.equal(ago('nonsense', NOW), 'at an unknown time');
});

test('it reads with the key, and an unquoted name of several words is one name', async () => {
  const d = await deployment(200, { production: NEWS });
  try {
    const r = await run(['productions', 'Evening', 'news', '--json'], { NOACG_URL: d.url, NOACG_AGENT_KEY: KEY });
    assert.equal(r.code, 0);
    assert.deepEqual(JSON.parse(r.stdout).production, NEWS);
    assert.deepEqual(d.seen, [['GET', '/api/me/productions?id=Evening%20news', `Bearer ${KEY}`]]);
  } finally {
    await d.close();
  }
});

test('a key from before it is told to log in again; without a key nothing is asked', async () => {
  const message = 'This key may not read your productions. Run `noacg login` again and allow reading your productions.';
  const d = await deployment(403, { error: { code: 'forbidden', message } });
  try {
    const refused = await run(['productions'], { NOACG_URL: d.url, NOACG_AGENT_KEY: KEY });
    assert.deepEqual([refused.code, refused.stdout.trim()], [1, message]);
    assert.deepEqual(d.seen.map((s) => s[1]), ['/api/me/productions']);
    const none = await run(['productions'], { NOACG_URL: d.url, NOACG_AGENT_KEY: '', NOACG_CREDENTIALS_DIR: path.join(path.dirname(cli), 'no-such-credentials') });
    assert.equal(none.code, 1);
    assert.match(none.stdout, /run `noacg login`/);
    assert.equal(d.seen.length, 1);
  } finally {
    await d.close();
  }
});

test('a timed cue says what its timer does', () => {
  const says = (then) => productionText({ ...NEWS, rundown: [{ ...NEWS.rundown[0], then }] }, NOW);
  assert.match(says('next'), /takes the next cue, and itself stays on, after 8 s/);
  assert.match(says('out-next'), /goes out and takes the next cue after 8 s/);
  assert.match(says('out'), /; goes out after 8 s/);
});
