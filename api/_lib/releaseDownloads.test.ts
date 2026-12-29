import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resetAdminDb } from './adminAuth.js';
import route, { downloadRows, type GitHubRelease } from './renderRoutes/downloads.js';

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

test('without the cron secret nothing is read', async () => {
  const answer = await route.fetch(new Request('https://noacg.studio/api/render/downloads'));
  assert.equal(answer.status, 401);
});

test('GitHub’s totals are stored, and a refusal by GitHub stores nothing', async (t) => {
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
  const stored: { url: string; rows: { file: string; downloads: number }[] }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith('https://api.github.com/')) return Response.json([release('creator-v0.1.0', { 'NoaCG-Creator-0.1.0-Setup.exe': 9 })], { status: github });
    stored.push({ url, rows: JSON.parse(String(init?.body)) });
    return new Response(null, { status: 201 });
  };
  const ask = () => route.fetch(new Request('https://noacg.studio/api/render/downloads', { headers: { authorization: 'Bearer test-secret' } }));

  assert.equal((await ask()).status, 200);
  assert.match(stored[0].url, /release_downloads\?on_conflict=day%2Ctag%2Cfile/);
  assert.deepEqual(stored[0].rows.map(({ file, downloads }) => [file, downloads]), [['NoaCG-Creator-0.1.0-Setup.exe', 9]]);

  github = 403;
  assert.equal((await ask()).status, 502);
  assert.equal(stored.length, 1);
});
