import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resetAdminDb } from './adminAuth.js';
import route, { downloadRows, npmRows, type GitHubRelease } from './renderRoutes/downloads.js';

const release = (tag_name: string, files: Record<string, number>, draft = false): GitHubRelease => ({
  tag_name,
  draft,
  published_at: '2026-12-30T10:00:00Z',
  assets: Object.entries(files).map(([name, download_count]) => ({ name, download_count })),
});

test('only the programs of Creator and Bridge are counted', () => {
  const rows = downloadRows(
    [
      release('creator-v0.1.0-alpha.1', {
        'NoaCG-Creator-0.1.0-alpha.1-Setup.exe': 7,
        'NoaCG-Creator-0.1.0-alpha.1-Setup.exe.sha256': 2,
        'NoaCG-Creator-0.1.0-alpha.1-mac-arm64.zip': 3,
      }),
      release('creator-v0.2.0', { 'NoaCG-Creator-0.2.0-Setup.exe': 1 }, true),
      release('creator-speech-parakeet-3-2.0.4', { 'encoder.int8.onnx.gz': 22 }),
      release('bridge-v0.20.0', { 'NoaCG-Bridge-0.20.0.exe': 4, 'NoaCG-Bridge-0.20.0-ffmpeg-source.tar.gz': 1, 'NoaCG-Bridge-0.20.0-ffmpeg-BUILD.txt': 1 }),
      release('companion-v0.5.0', { 'noacg-studio-0.5.0.tgz': 4 }),
    ],
    new Date('2026-12-30T12:00:00Z'),
  );
  assert.deepEqual(
    rows.map(({ file, downloads }) => [file, downloads]),
    [
      ['NoaCG-Creator-0.1.0-alpha.1-Setup.exe', 7],
      ['NoaCG-Creator-0.1.0-alpha.1-mac-arm64.zip', 3],
      ['NoaCG-Bridge-0.20.0.exe', 4],
    ],
  );
});

test('a count belongs to the day in Helsinki', () => {
  const day = (at: string) => downloadRows([release('bridge-v0.20.0', { 'NoaCG-Bridge-0.20.0.exe': 4 })], new Date(at))[0].day;
  assert.equal(day('2026-12-30T21:59:00Z'), '2026-12-30');
  assert.equal(day('2026-12-30T22:01:00Z'), '2026-12-31');
});

test('npm’s week per version and its days are told apart', () => {
  const rows = npmRows({ '0.27.0': 12 }, [{ day: '2026-12-29', downloads: 40 }], new Date('2026-12-30T12:00:00Z'));
  assert.deepEqual(
    rows.map(({ day, tag, downloads, period }) => [day, tag, downloads, period]),
    [
      ['2026-12-30', 'cli-v0.27.0', 12, 'week'],
      ['2026-12-29', 'cli', 40, 'day'],
    ],
  );
});

test('without the cron secret nothing is read', async () => {
  const answer = await route.fetch(new Request('https://noacg.studio/api/render/downloads'));
  assert.equal(answer.status, 401);
});

test('each source is stored by itself, and a failure is reported', async (t) => {
  const env = { CRON_SECRET: 'test-secret', SUPABASE_URL: 'https://db.example', SUPABASE_SECRET_KEY: 'test-key' };
  const before = Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]]));
  Object.assign(process.env, env);
  resetAdminDb();
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
    resetAdminDb();
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  });
  let github = 200;
  let database = 201;
  const stored: { url: string; rows: { file: string; downloads: number }[] }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    // A full first page of other releases, so Creator's is on the second.
    if (url.startsWith('https://api.github.com/')) {
      const first = new URL(url).searchParams.get('page') === '1';
      return Response.json(first ? Array.from({ length: 100 }, () => release('companion-v0.5.0', {})) : [release('creator-v0.1.0', { 'NoaCG-Creator-0.1.0-Setup.exe': 9 })], { status: github });
    }
    if (url.includes('api.npmjs.org/versions/')) return Response.json({ package: '@noacg/cli', downloads: { '0.27.0': 12 } });
    if (url.includes('api.npmjs.org/downloads/')) return Response.json({ package: '@noacg/cli', downloads: [{ day: '2026-12-29', downloads: 40 }] });
    stored.push({ url, rows: JSON.parse(String(init?.body)) });
    return database === 201 ? new Response(null, { status: 201 }) : Response.json({ message: 'no such table' }, { status: database });
  };
  const ask = () => route.fetch(new Request('https://noacg.studio/api/render/downloads', { headers: { authorization: 'Bearer test-secret' } }));

  const files = () => stored.splice(0).flatMap(({ rows }) => rows.map(({ file, downloads }) => `${file} ${downloads}`)).sort();

  assert.equal((await ask()).status, 200);
  assert.match(stored[0].url, /release_downloads\?on_conflict=day%2Ctag%2Cfile/);
  assert.deepEqual(files(), ['NoaCG-Creator-0.1.0-Setup.exe 9', 'npm 12', 'npm 40']);

  // GitHub refuses: npm's counts are still stored, and the run does not pass for a good one.
  github = 403;
  assert.equal((await ask()).status, 502);
  assert.deepEqual(files(), ['npm 12', 'npm 40']);

  // The table is not there yet, as between a deploy and its migration.
  github = 200;
  database = 404;
  assert.equal((await ask()).status, 502);
});
