// Loaded before the adapter for Claude Code when Anthropic's part is not beside it (part.mjs). The part is
// then looked for in the folder it was put in, and what the part itself needs, beside the adapter.
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const NAME = '@anthropic-ai/claude-agent-sdk';
const from = pathToFileURL(process.env.NOACG_CREATOR_PART).href;
const place = new URL('node_modules/', from).href;
const adapter = import.meta.resolve('@agentclientprotocol/claude-agent-acp');
// The agent's own programs have no use for it.
delete process.env.NOACG_CREATOR_PART;

registerHooks({
  resolve(name, context, next) {
    if (name === NAME || name.startsWith(`${NAME}/`)) return next(name, { ...context, parentURL: from });
    if (context.parentURL?.startsWith(place) && !/^(\.|\/|node:|file:|#)/.test(name)) return next(name, { ...context, parentURL: adapter });
    return next(name, context);
  },
});
