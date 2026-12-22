import { identify } from './build-info.mjs';
import { build } from 'vite';
import { copyFile, cp, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('.', import.meta.url));
process.chdir(root);
const info = identify();
const version = JSON.parse(await readFile('../cli/package.json', 'utf8')).version;
// Local standalone client. No inherited deployment configuration, provider key,
// cloud settings, API routes or full Studio build required.
await build({
  root,
  configFile: false,
  envFile: false,
  envPrefix: 'NOACG_CREATOR_PUBLIC_',
  publicDir: false,
  define: {
    __CREATOR_REVISION__: JSON.stringify(info.revision),
    __NOACG_BUILD__: 'null',
    __NOACG_E2E__: 'false',
    __NOACG_CLI_VERSION__: JSON.stringify(version),
  },
  build: {
    license: { fileName: 'THIRD-PARTY-NOTICES.md' },
    target: 'es2022',
    rolldownOptions: {
      input: [path.join(root, 'index.html'), path.join(root, 'bridge.html')],
    },
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 5000,
  },
});
await cp('../public/fonts', 'dist/fonts', { recursive: true });
await copyFile('../public/noacg-mark-512.png', 'dist/noacg-mark-512.png');
const skill = await readFile('../cli/skill/noacg-graphic/SKILL.md', 'utf8');
const excerpt = skill.slice(skill.indexOf('## Made for the viewer'), skill.indexOf('## What is fixed'));
if (!excerpt.includes('Motion follows the show'))
  throw new Error('Review the updated NoaCG skill before building Creator.');
await writeFile(path.join(root, 'dist', 'skill.txt'), excerpt);
await cp('../cli/skill/noacg-graphic', 'dist/skill/noacg-graphic', {
  recursive: true,
});
await import('./build-tools.mjs');
await writeFile(path.join(root, 'dist/build.json'), JSON.stringify(info, null, 2) + '\n');
