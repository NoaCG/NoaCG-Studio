import { forwardRef, useEffect, useId, useState } from 'react';
import { copyLink } from '../../home/copyLink';
import { AGENT_ROUTES, NO_INSTALL_LINE, SAVE_LINE, agentPrompt, type AgentId } from '../../../docs/agentRoutes';

/**
 * THE USER'S OWN CODING AGENT IS THE RECOMMENDED WAY TO MAKE GRAPHICS WITH NOACG, SO IT IS THE
 * ONLY THING THE CREATE WITH AI STEP SHOWS ON ARRIVAL.
 *
 * Owner, 2026-08-26: "steer users to their own Claude Code - better and cheaper - before any
 * key entry"; re-confirmed 2026-09-03: "That is the preferred way of using AI with NoaCG."
 * The receipt is https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/byo-key-and-create-with-ai-guidance.md. Owner, 2026-09-27: the
 * one-line card was too small, so the four steps and the install lines are always on screen.
 * Owner, 2026-09-28: the step still said too much, so this card is now its whole first screen
 * and the NoaCG agent (the built-in generator) waits behind one secondary button under it
 * (AiStep.tsx). With nothing beside it left to outrank, the card wears no Recommended tag, and
 * that button replaces its old "No coding agent?" closing line. Why the agent wins: a Claude
 * Code or Codex subscription holds a frontier model and an agent loop, and the NoaCG CLI lets
 * that agent scaffold, validate, screenshot and save into the user's library
 * (docs/AGENT_CLI.md), with no key and no second bill.
 *
 * WHAT THIS IS NOT: an execution tier. Nothing here runs in the studio - the agent runs on
 * the user's machine - so this is copy and a link, never a radio beside the generator.
 *
 * ONE WAY IN FOR EACH AGENT (#3407, owner 2026-12-13). The user picks Claude Code, Codex or
 * another agent and reads only that agent's steps: src/docs/agentRoutes.ts, the same steps the
 * Tools page and the docs show, so the three cannot drift. Every command there is the
 * Distribution table of docs/AGENT_CLI.md (scripts/agent-routes.test.mjs). The radios choose an
 * agent, never an execution tier. The Other route shows the paste-in prompt, on the reviewed CLI
 * version vite.config.ts defines, and the docs link stays for the full guide. What the user needs
 * is said plainly - their own subscription and a terminal - rather than sold around.
 */

/** The docs page's coding-agent guide: the same steps, the requirements and every install command. */
const AGENT_ROUTE_DOCS_HREF = '/docs#agent-install';

/** The paste-in prompt, on the CLI version the build pins (cli/package.json). */
const PROMPT = agentPrompt(typeof __NOACG_CLI_VERSION__ === 'string' ? __NOACG_CLI_VERSION__ : 'latest');

/** Copy text, falling back to a selected textarea where the Clipboard API is refused - a page on
 *  plain http, or a browser that denies the permission - so the button is never dead. */
async function copyCommand(text: string): Promise<boolean> {
  if (await copyLink(text)) return true;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0';
  document.body.appendChild(field);
  field.select();
  let ok: boolean;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  field.remove();
  return ok;
}

/**
 * A command block with a Copy button (its label is the button's accessible name; the step above
 * says where to type it). Select-then-copy is two motions and the second
 * has no feedback, so on a phone a partial selection looks exactly like a whole one until the
 * paste fails in a terminal (https://github.com/NoaCG/NoaCG-Studio/blob/0a6fdab63c9854b1e4bf63f251016781d1a8919e/docs/backlog/install-lines-need-a-copy-control.md). The block stays
 * selectable in one click for anyone who prefers that; the button says whether the copy landed.
 */
function CopyableCommand({ label, text, testId, prose = false }: { label: string; text: string; testId: string; prose?: boolean }) {
  const [said, setSaid] = useState<'copied' | 'failed' | null>(null);
  useEffect(() => {
    if (!said) return;
    const t = window.setTimeout(() => setSaid(null), 1600);
    return () => window.clearTimeout(t);
  }, [said]);
  // The accessible name carries the same word the button shows, so a failed copy is announced
  // as one rather than hidden behind a fixed label.
  const shown = said === 'copied' ? 'Copied' : said === 'failed' ? 'Select and copy' : 'Copy';
  return (
    <div className="ai-agent-cmd-wrap">
      <pre className={prose ? 'ai-agent-cmd ai-agent-cmd--prose' : 'ai-agent-cmd'} data-testid={testId}><code>{text}</code></pre>
      <button
        type="button"
        className="ai-agent-copy"
        data-testid={`${testId}-copy`}
        aria-label={`${shown} the ${label}`}
        onClick={() => void copyCommand(text).then((ok) => setSaid(ok ? 'copied' : 'failed'))}
      >
        {shown}
      </button>
    </div>
  );
}

const AgentRouteCard = forwardRef<HTMLElement>(function AgentRouteCard(_props, ref) {
  const titleId = useId();
  const pickName = useId();
  const [agent, setAgent] = useState<AgentId>('claude');
  const route = AGENT_ROUTES.find((r) => r.id === agent) ?? AGENT_ROUTES[0];
  return (
    <section className="ai-agent-route" data-testid="ai-agent-route" ref={ref} aria-labelledby={titleId}>
      <div className="ai-agent-route-head">
        <h3 id={titleId} className="ai-agent-route-title">
          Make graphics with your coding agent
        </h3>
      </div>
      <div className="ai-agent-picks" role="radiogroup" aria-label="Your coding agent">
        {AGENT_ROUTES.map((r) => (
          <label key={r.id} className="ai-agent-pick" data-testid={`ai-agent-pick-${r.id}`}>
            <input type="radio" name={pickName} value={r.id} checked={agent === r.id} onChange={() => setAgent(r.id)} />
            {r.label}
          </label>
        ))}
      </div>
      <ol className="ai-agent-steps" data-testid="ai-agent-route-body">
        {route.steps.map((step) => (
          <li key={step.text}>
            {step.text.includes('/noacg:graphic') ? (
              <>
                {step.text.split('/noacg:graphic')[0]}
                <code className="inline">/noacg:graphic</code>
                {step.text.split('/noacg:graphic')[1]}
              </>
            ) : (
              step.text
            )}
            {step.commands && (
              <div className="ai-agent-cmds">
                <CopyableCommand label={`${route.label} install lines`} text={step.commands.join('\n')} testId={`ai-agent-cmd-${route.id}`} />
              </div>
            )}
            {step.prompt && (
              <div className="ai-agent-cmds">
                <CopyableCommand label="prompt" text={PROMPT} testId="ai-agent-prompt" prose />
              </div>
            )}
          </li>
        ))}
      </ol>
      {agent !== 'other' && (
        <p className="hint">
          <button type="button" className="ai-agent-alt" data-testid="ai-agent-no-install" onClick={() => setAgent('other')}>
            {NO_INSTALL_LINE}
          </button>
        </p>
      )}
      <p className="hint ai-agent-route-foot">
        {SAVE_LINE} Your agent checks each graphic with NoaCG&apos;s validator and live playout test
        before it saves it. You need the agent&apos;s own subscription and a terminal, and no key.{' '}
        <a href={AGENT_ROUTE_DOCS_HREF} target="_blank" rel="noreferrer">
          The full guide
        </a>
      </p>
    </section>
  );
});

export default AgentRouteCard;
