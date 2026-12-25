// How large the one MCP tool is, in characters of the JSON an MCP client receives. Every MCP
// session pays for it whether or not it uses the tool (docs/AGENT_CLI.md, "What a session pays").
//
//   node cli/scripts/tool-schema-size.mjs    # after `npm run build`; the last step of `npm test`
//
// Over the ceiling it warns and passes: the change lands and an issue is kept
// (scripts/growth-note.mjs). A script and not a test, because the test runner prefixes what a test
// prints, and GitHub reads an annotation only at the start of a line.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { growthNote } from '../../scripts/growth-note.mjs';

/** The measured shape was about 3,110 characters (~750 tokens, 2026-10-02); the ceiling leaves room
 *  for a verb, not for prose. Raise it only with a measurement in docs/AGENT_CLI.md. */
export const SCHEMA_CHAR_CEILING = 3400;

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'index.js');
const client = new Client({ name: 'noacg-schema-size', version: '0' });
await client.connect(new StdioClientTransport({
  command: process.execPath,
  args: [cli, 'mcp'],
  env: { ...process.env, NOACG_URL: 'http://127.0.0.1:1', NOACG_AGENT_KEY: '' },
  stderr: 'ignore',
}));
try {
  const [tool] = (await client.listTools()).tools;
  const size = JSON.stringify({ description: tool.description, name: tool.name, parameters: tool.inputSchema }).length;
  console.log(`MCP tool schema: ${size} of ${SCHEMA_CHAR_CEILING} characters`);
  if (size > SCHEMA_CHAR_CEILING) growthNote('agent tool description size', `the tool schema is ${size} characters, over the ${SCHEMA_CHAR_CEILING} ceiling: move the prose into the skill`);
} finally {
  await client.close().catch(() => undefined);
}
