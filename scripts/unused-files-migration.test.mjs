// guards: supabase/migrations/0181_unused_files.sql, src/backend/assets.ts, src/backend/supabaseProvider.ts
//
// 0181 decides which stored files are deleted for good, so a stored name it does not recognise costs
// a user their picture (#4047). Offline: the names the app really writes, against the pattern the
// migration really searches with, and the parts of the file that carry the guarantee.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { rolldown } from 'rolldown';
import ts from 'typescript';

const sql = (await readFile(new URL('../supabase/migrations/0181_unused_files.sql', import.meta.url), 'utf8')).replace(/--[^\n]*/g, '');
const body = (name) => sql.match(new RegExp(`create function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`))[0];

const bundle = await rolldown({ input: 'src/backend/assets.ts', platform: 'neutral', logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
const assets = await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);

/** The real provider over the real asset code; nothing else of it is reached here. */
async function providerClass() {
  const source = await readFile(new URL('../src/backend/supabaseProvider.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function('exports', 'require', compiled)(exports, (name) => (name === './assets' ? assets : {}));
  return exports.SupabaseProvider;
}

test('every name the app stores a file under is found in the record that names it', async () => {
  const pattern = new RegExp(body('stored_file_names').match(/regexp_matches\(r\.body,\s*'([^']+)', 'g'\)/)[1], 'g');
  const find = (text) => [...text.matchAll(pattern)].map((m) => m[1].replaceAll('\\', ''));
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const record = { template: { assets: [{ path: 'a.png', data: 'data:image/png;base64,AAAA' }] } };
  for (const strong of [false, true]) {
    for (const [folder, write] of [
      [id, (save) => assets.externalizeAssets(record, id, save, false, strong)],
      [`team/${id}`, (save) => assets.externalizeSharedAssets(record, `team/${id}`, save, strong)],
    ]) {
      const stored = [];
      const written = JSON.stringify(await write(async (key) => { stored.push(key); return true; }));
      assert.equal(stored.length, 1);
      assert.ok(stored[0].startsWith(`${folder}/`));
      assert.deepEqual(find(written), stored);
      // JSON kept as text inside JSON, as a row's text shows it.
      assert.deepEqual(find(JSON.stringify(written.replaceAll('/', '\\/')).replaceAll('\\', '\\\\')), stored);
    }
  }
});

test('every table is searched but the list itself, and never a fixed set of names', () => {
  const search = body('stored_file_names');
  assert.match(search, /c\.relnamespace = 'public'::regnamespace and c\.relkind in \('r', 'p'\) and not c\.relispartition\s+and c\.oid <> 'public\.unused_files'::regclass\s+loop/);
  assert.match(search, /select t::text as body from %s t/);
});

test('the guards that stop a deletion', () => {
  const scan = body('unused_files_scan');
  assert.match(scan, /o\.name !~ '\/audio-\[\^\/\]\*\$'/, 'sounds are never listed');
  assert.match(scan, /v_in_use < v_last\.in_use \/ 2 then\s+raise exception/, 'a check that lost sight of the names fails');
  assert.match(scan, /v_last\.checked_at is null or v_last\.checked_at < now\(\) - interval '2 days' then\s+update public\.unused_files f set since = now\(\)/, 'a break starts the count again');
  const due = body('unused_files_due');
  assert.match(due, /c\.checked_at > now\(\) - interval '6 hours'/, 'only on that night\'s check');
  assert.match(due, /f\.since <= now\(\) - interval '30 days'/);
  assert.match(due, /greatest\(o\.created_at, o\.updated_at\) <= now\(\) - interval '30 days'/, 'a file sent again is new');
  assert.match(due, /not in \(select n\.file_name from public\.stored_file_names\(v_snapshot\) n\)/, 'checked again just before');
});

test('no migration writes or deletes a stored file itself, and only the server job may ask', () => {
  assert.doesNotMatch(sql.split(/\ndo \$\$/)[0], /(delete from|update|insert into) storage\./);
  assert.match(sql, /revoke all on function public\.unused_files_due\(integer\) from public, anon, authenticated;/);
  assert.equal(sql.match(/grant execute[^;]*;/g).length, 1);
});

test('a page that stays open asks for a file again rather than trust an old upload', async () => {
  let now = 0;
  const provider = new (await providerClass())();
  provider.uploaded = new assets.StoredKeys(() => now);
  let held = false;
  const calls = [];
  const bucket = {
    exists: async () => { calls.push('exists'); return { data: held }; },
    upload: async () => { calls.push('upload'); return { error: held ? { statusCode: '403', message: 'row-level security' } : null }; },
  };
  const send = async () => {
    calls.length = 0;
    await provider.upload({ storage: { from: () => bucket } }, 'u/0a1b2c3d', 'data:image/png;base64,AAAA');
    return calls.join();
  };
  assert.equal(await send(), 'upload');
  assert.equal(await send(), '', 'trusted while it is recent');
  now += assets.STORED_TRUST_MS;
  held = true;
  assert.equal(await send(), 'exists', 'a full account refuses the upload, so a held file is not sent');
  now += assets.STORED_TRUST_MS;
  held = false;
  assert.equal(await send(), 'exists,upload', 'a deleted file is sent again');
  assert.ok(assets.STORED_TRUST_MS <= 3_600_000);
});
