// THE ONE PROMPT A PERSON PASTES INTO THEIR CODING AGENT to make NoaCG graphics in the session
// they already have open (docs/work-specs/agent-delivery/spec.md, Phase 1).
//
// Owner, 2026-10-15: one short prompt that works without installing the plugin, connects the
// account at the beginning, and ends with the graphics in that account. Since 2026-12-13 (#3407)
// it is the way in for any agent other than Claude Code and Codex, whose plugin leads, and one
// click away on theirs (src/docs/agentRoutes.ts). A plugin only loads in the NEXT session, so the prompt has to
// carry the workflow itself: preflight once, reuse or ask for the account connection before the
// brief, save every graphic to the library and return its link, and name what is still pending.
//
// ONE SOURCE, RENDERED WHERE IT IS SHOWN. tools.html (#cli) and docs.html (#agent-install) each
// hold the agent-routes marker, and the generated-pages plugin in vite.config.ts replaces it with
// renderAgentRoutes(renderAgentPrompt()), in the dev server and in the build, so the pages are
// complete without JavaScript and cannot carry two different prompts. The studio's Create with AI
// card builds the same words from the same version (AgentRouteCard.tsx). The CLI version is cli/package.json's, the same number
// cli/scripts/build-skill.mjs pins into the skill and the plugin READMEs, so the prompt names the
// reviewed release rather than whatever npm calls latest.

import { readFileSync } from 'node:fs';

import { agentPrompt } from '../src/docs/agentRoutes.ts';

/** The reviewed CLI version: the one number a release bumps (cli/package.json). */
export const CLI_VERSION = JSON.parse(readFileSync(new URL('../cli/package.json', import.meta.url), 'utf8')).version;

/** The prompt, as the Copy button puts it on the clipboard. Its words live in
 *  src/docs/agentRoutes.ts, so the studio's card shows the same ones. At most 80 words (AC-2). */
export const AGENT_PROMPT = agentPrompt(CLI_VERSION);

const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The prompt block a page shows: a `pre.prompt`, which wraps as prose, and which
 *  src/docs/docs.ts gives the docs' Copy button like every other command block. */
export function renderAgentPrompt() {
  return `<pre class="prompt" data-testid="agent-prompt"><code>${escapeHtml(AGENT_PROMPT)}</code></pre>`;
}
