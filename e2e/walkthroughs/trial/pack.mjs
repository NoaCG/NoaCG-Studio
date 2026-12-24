// THE OPERATOR TRIAL AS ONE FOLDER (docs/work-specs/operator-dashboards/spec.md): the built app, the
// made-up show, a stand-in Bridge and a page that gives the requests and times them.
//   1. npm run build:e2e, in a shell without backend settings
//   2. npm run queue -- "npx playwright test --config=e2e/walkthroughs/trial/trial.config.ts trial/make-show" --cap 5
//   3. node e2e/walkthroughs/trial/pack.mjs walkthrough-output/trial [node.exe]
//   4. the command of step 2 with `trial/walk`: both rounds, done from the packed folder
// START.cmd uses the node.exe beside it, so Windows needs nothing installed.
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '../../..');
const [out, node] = process.argv.slice(2);
if (!out || (existsSync(out) && readdirSync(out).length)) throw new Error('Name an empty or new folder.');
mkdirSync(out, { recursive: true });
cpSync(join(root, 'dist-e2e'), join(out, 'app'), { recursive: true, filter: (f) => !f.endsWith('.map') && !/dist-e2e[\\/](downloads|template-previews|landing|docs|compare)$/.test(f) });
for (const f of ['guide.html', 'show.json']) copyFileSync(join(here, f), join(out, f));
await build({ input: join(here, 'server.ts'), platform: 'node', external: ['@playwright/test'], output: { file: join(out, 'server.mjs'), format: 'esm' } });
if (node) copyFileSync(node, join(out, 'node.exe'));
writeFileSync(join(out, 'START.cmd'), '@echo off\r\ncd /d "%~dp0"\r\nstart "" /min cmd /c "timeout /t 2 >nul & start http://127.0.0.1:4599"\r\nif exist node.exe (node.exe server.mjs) else (node server.mjs)\r\npause\r\n');
