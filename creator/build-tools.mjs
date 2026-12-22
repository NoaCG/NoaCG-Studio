// Bundle the same SDK and CLI code used by noacg mcp, without its account or
// publishing operations. Chromium automation loads playwright-core at runtime.
import { createRequire } from 'node:module';
import path from 'node:path';

const cli = path.resolve(import.meta.dirname, '../cli');
const { build } = createRequire(path.join(cli, 'package.json'))('esbuild');
await build({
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
