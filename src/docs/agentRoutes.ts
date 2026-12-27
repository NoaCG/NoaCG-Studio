// ONE WAY IN FOR EACH CODING AGENT (#3407). A newcomer picks their agent and reads only that
// agent's steps. The Tools page (#cli), the docs (#agent-install) and the studio's Create with AI
// card (src/components/wizard/ai/AgentRouteCard.tsx) all show these, so they cannot drift:
// the two static pages get renderAgentRoutes() at build (the generated-pages plugin in
// vite.config.ts), and the card maps AGENT_ROUTES itself.
//
// Every command is a row of the Distribution table in docs/AGENT_CLI.md, and
// scripts/agent-routes.test.mjs holds them to it.
//
// WHAT LEADS (owner, 2026-12-13, on #3407: "Keep the shorter install steps from the proposal"):
// the plugin for Claude Code and Codex, and the skill folder for Antigravity, which has no plugin of
// ours (#4510), because they stay installed; the paste-in prompt for any
// other agent, and one click away for anyone who would rather install nothing. A plugin loads in
// the NEXT session, so step two says to start one. This replaces "the prompt leads" of 2026-10-15.
//
// The radios choose an AGENT, never an execution tier: nothing runs in the studio.
//
// Plain erasable TypeScript with no imports, so node --test can load it from scripts/.

export type AgentId = 'claude' | 'codex' | 'antigravity' | 'other';

export interface AgentStep {
  /** The sentence, in plain text. */
  text: string;
  /** Commands to type, each its own copyable block, in order. */
  commands?: string[];
  /** Show the paste-in prompt (scripts/agent-prompt.mjs) after the sentence. */
  prompt?: boolean;
}

export interface AgentRoute {
  id: AgentId;
  label: string;
  steps: AgentStep[];
}

export const AGENT_ROUTES: AgentRoute[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    steps: [
      {
        text: 'In a Claude Code session (version 2.1.275 or newer), type:',
        commands: ['/plugin install noacg --marketplace NoaCG/NoaCG-Studio'],
      },
      { text: 'Start a new session and describe the graphic you want, or type /noacg:graphic.' },
    ],
  },
  {
    id: 'codex',
    label: 'Codex',
    steps: [
      {
        text: 'In a terminal, run:',
        commands: ['codex plugin marketplace add NoaCG/NoaCG-Studio --sparse .claude-plugin --sparse cli', 'codex plugin add noacg@noacg-studio'],
      },
      { text: 'Start a new Codex session and describe the graphic you want.' },
    ],
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    steps: [
      {
        text: 'In a terminal, run:',
        commands: ['npx -y @noacg/cli@latest skill install antigravity'],
      },
      { text: 'Start a new chat and describe the graphic you want.' },
    ],
  },
  {
    id: 'other',
    label: 'Other',
    steps: [
      { text: 'Paste this prompt into your agent. It needs nothing installed.', prompt: true },
      { text: 'Describe the graphic you want.' },
    ],
  },
];

/** Under the plugin routes: the prompt route, for anyone who would rather install nothing. */
export const NO_INSTALL_LINE = 'Rather not install anything? Paste a prompt instead.';

/** Under every route: the one step that needs the person. */
export const SAVE_LINE = 'To save a graphic, approve the sign-in it opens in your browser.';

/** The paste-in prompt's words, on the given CLI version. At most 80 words
 *  (scripts/agent-prompt.test.mjs); scripts/agent-prompt.mjs pins cli/package.json's version. */
export function agentPrompt(version: string): string {
  return [
    `Use npx -y @noacg/cli@${version} for every NoaCG command in this session.`,
    'Run its doctor, read docs skill and follow it, and check whoami.',
    'If I am not logged in, run login so I can connect my account in the browser;',
    'if I decline, work locally and say nothing was saved.',
    'Then ask what to make.',
    'Build, validate with screenshots, save every graphic to my library, and return the direct links.',
    'Clearly state anything still pending or unconfirmed.',
  ].join(' ');
}

export const AGENT_ROUTES_MARKER = '<!--agent:routes-->';

/** Safe in text and in a quoted attribute alike, so a label cannot end the attribute it sits in. */
const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** A step's sentence, with `/noacg:graphic` set as code. */
const stepHtml = (text: string) => escapeHtml(text).replace('/noacg:graphic', '<code>/noacg:graphic</code>');

/**
 * The picker for a static page, complete without JavaScript: three radios, then the panels. The
 * stylesheet shows the panel whose radio is checked (`:checked ~`), so the radios must stay
 * siblings before the panels. Each command is its own `pre`, which src/docs/docs.ts gives a Copy
 * button; `promptHtml` is renderAgentPrompt()'s block.
 */
export function renderAgentRoutes(promptHtml: string, routes: AgentRoute[] = AGENT_ROUTES): string {
  const radios = routes.map(
    (r, i) =>
      `<input type="radio" class="agent-pick" name="agent" id="agent-${r.id}" value="${r.id}"${i === 0 ? ' checked' : ''} />`,
  ).join('');
  const labels = routes.map((r) => `<label for="agent-${r.id}" data-testid="agent-pick-${r.id}">${escapeHtml(r.label)}</label>`).join('');
  const panels = routes.map((r) => {
    const steps = r.steps
      .map((s) => {
        const blocks = (s.commands ?? []).map((c) => `<pre><code>${escapeHtml(c)}</code></pre>`).join('');
        return `<li><p>${stepHtml(s.text)}</p>${blocks}${s.prompt ? promptHtml : ''}</li>`;
      })
      .join('');
    const noInstall = r.id === 'other' ? '' : `<p class="agent-alt"><label for="agent-other">${escapeHtml(NO_INSTALL_LINE)}</label></p>`;
    return `<div class="agent-panel" data-agent="${r.id}" data-label="${escapeHtml(r.label)}" data-testid="agent-steps-${r.id}"><ol>${steps}</ol>${noInstall}</div>`;
  }).join('');
  return (
    `<div class="agent-routes" data-testid="agent-routes">${radios}` +
    `<div class="agent-tabs">${labels}</div>` +
    `${panels}<p class="agent-save">${escapeHtml(SAVE_LINE)}</p></div>`
  );
}
