// Bundle the same SDK and CLI code used by noacg mcp, without its account or
// publishing operations. Chromium automation loads playwright-core at runtime.
import { createRequire } from 'node:module';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const cli = path.resolve(import.meta.dirname, '../cli');
const { build } = createRequire(path.join(cli, 'package.json'))('esbuild');
const { metafile } = await build({
  metafile: true,
  stdin: {
    contents: `
      export { Server } from '@modelcontextprotocol/sdk/server/index.js';
      export { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
      export { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
      export { BridgeClient } from './src/bridgeClient.ts';
      export { launchBrowser, newBenchContext, closeBrowser, withTimeout } from './src/browser.ts';
      export { unzipTo, zipDirectory, packageEntries } from './src/workspace.ts';
      export { shootValidateFrames, viewingFrame, shootEvents, TERMINAL_ARGS } from './src/screenshot.ts';
      export { ografBench } from './src/ografBench.ts';
    `,
    resolveDir: cli,
  },
  banner: {
    js: "import { createRequire as nodeRequire } from 'node:module'; const require = nodeRequire(import.meta.url);",
  },
  platform: 'node',
  format: 'esm',
  bundle: true,
  external: ['playwright-core'],
  outfile: path.join(import.meta.dirname, 'dist/draft-cli.mjs'),
});

// Collect notices from the exact transitive packages in the CLI bundle.
const dependencies = new Set();
for (const input of Object.keys(metafile.inputs)) {
  const match = input.replaceAll('\\', '/').match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)/);
  if (match) dependencies.add(match[1]);
}
const notices = [];
for (const dir of [...dependencies].sort()) {
  const info = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
  const files = (await readdir(dir)).filter((f) => /^(license|licence|notice|copyright)([.-]|$)/i.test(f));
  if (info.name === 'isarray' && !files.length) files.push('README.md');
  if (!files.length) throw Error('Missing license for ' + info.name);
  notices.push(info.name + ' ' + info.version);
  for (const file of files.sort()) notices.push((await readFile(path.join(dir, file), 'utf8')).trim());
}
await writeFile(path.join(import.meta.dirname, 'dist/draft-licenses.txt'), notices.join('\n\n') + '\n');
