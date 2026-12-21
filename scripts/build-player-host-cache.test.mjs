// guards: scripts/build-player-host.mjs

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';

test('a Vercel build refreshes stale cached player-host dependencies and output', t => {
  const root = mkdtempSync(join(tmpdir(), 'noacg-player-host-cache-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const put = (file, contents, mode) => {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents, { mode });
    return path;
  };

  mkdirSync(join(root, 'scripts'));
  const script = join(root, 'scripts', 'build-player-host.mjs');
  copyFileSync(new URL('./build-player-host.mjs', import.meta.url), script);
  put('src/video/videoFonts.ts', 'export const VIDEO_FONTS = []; export const videoFontFaceCss = () => "";');
  put('src/video/textChecks.js', '');
  put('src/assets/OFL.txt', '');
  put('player-host/src/index.ts', '');
  put('player-host/index.html', '<head></head>');
  put('player-host/vite.config.ts', '');
  put('player-host/package.json', '{"type":"module"}');
  put('player-host/package-lock.json', '{"version":"8.3.7"}');
  put('player-host/node_modules/installed-version', '8.3.4');

  // Model npm's relevant behaviour without downloading a real dependency tree in a unit test.
  const mock = put('bin/npm.mjs', `
    import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
    const [command] = process.argv.slice(2);
    if (command === 'ci') {
      const { version } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
      writeFileSync('node_modules/installed-version', version);
    } else if (command === 'run') {
      const version = readFileSync('node_modules/installed-version', 'utf8');
      mkdirSync('../public/player-host', { recursive: true });
      writeFileSync('../public/player-host/index.html', '<head></head><body>' + version + '</body>');
    } else {
      throw new Error('Unexpected npm command: ' + command);
    }
  `);
  put('bin/npm.cmd', `@"${process.execPath}" "${mock}" %*\r\n`);
  put('bin/npm', `#!/bin/sh\nexec "${process.execPath}" "${mock}" "$@"\n`, 0o755);

  const env = { ...process.env };
  delete env.VERCEL;
  delete env.VERCEL_DEPLOYMENT_ID;
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH';
  env[pathKey] = `${join(root, 'bin')}${delimiter}${env[pathKey] ?? ''}`;
  const run = (extraEnv = {}) => execFileSync(process.execPath, [script], {
    cwd: root, env: { ...env, ...extraEnv }, encoding: 'utf8', windowsHide: true,
  });
  const output = () => readFileSync(join(root, 'public/player-host/index.html'), 'utf8');

  // A legacy cache contains an old installation and generates an apparently current build hash.
  assert.match(run(), /\[player-host\] npm run build/);
  assert.match(output(), /8\.3\.4/);
  assert.match(run(), /\[player-host\] up to date/);

  // Even with the same input hash, the Vercel deployment must use the lockfile's version.
  const vercelLog = run({ VERCEL: '1' });
  assert.match(vercelLog, /\[player-host\] npm ci/);
  assert.match(vercelLog, /\[player-host\] npm run build/);
  assert.match(output(), /8\.3\.7/);
  assert.match(run({ VERCEL_DEPLOYMENT_ID: 'dpl_test' }), /\[player-host\] npm ci/);
});
