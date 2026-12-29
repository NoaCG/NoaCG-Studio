import { useCallback, useEffect, useRef, useState } from 'react';
import { saveAs } from 'file-saver';
import { AgentPassUnavailable, agentPassDoor, type AgentRecordPass } from '../../backend/agentPass';
import { checkCloudSoon } from '../../backend/syncController';
import { agentState, runAgentPress, type AgentPage } from '../../control/agentOperate';
import { createAgentSession, practicePageId, type AgentSession, type AgentView } from '../../control/agentSession';
import { pageId, tabPageId } from '../../control/panelRelay';
import { workerInterval } from '../../control/workerTicker';
import { practised } from '../../model/practicePage';
import { plainCell } from '../../model/csv';
import { useModalGate } from '../spaceKey';

/**
 * AN AGENT OPERATES THIS PRODUCTION (docs/work-specs/agent-operation/spec.md): the line that says one
 * asks, with Allow; the same line while it works, with Stop always on it; and the list of its presses
 * behind Setup, Agents. A pass is for a rehearsal or, once the production is published, for air, and the line
 * says which. To somebody signed in. With no agent about, nothing is drawn.
 */

/** The browser's own storage in a practice too (practice-run spec Q5): a Stop outlives the page that heard
 *  it, whichever page tells the server. It holds ids of passes only. */
const STOPS_KEY = 'noacg-agent-stops';
const stops = {
  read: (): string[] => {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(STOPS_KEY) ?? '[]');
      return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === 'string') : [];
    } catch {
      return [];
    }
  },
  write: (ids: string[]) => {
    try {
      if (ids.length) localStorage.setItem(STOPS_KEY, JSON.stringify(ids.slice(-20)));
      else localStorage.removeItem(STOPS_KEY);
    } catch {
      // no storage: the Stop still holds in this tab, and is told to the server from it
    }
  },
};

const NO_VIEW: AgentView = { at: 'none' };

export interface AgentPass {
  /** The production is published. */
  air: boolean;
  view: AgentView;
  allow: () => void;
  stop: (reason?: 'stopped' | 'refused') => Promise<void>;
  dismiss: () => void;
  /** Publish was pressed. */
  beforePublish: () => Promise<void>;
  /** What a press may touch: set on every render, read when one runs. */
  feed: (page: () => AgentPage) => void;
}

/** `looks`: this tab shows the playout surface, so it also asks whether an agent asks. */
export function useAgentPass({ production, air, enabled, looks }: { production: string; air: boolean; enabled: boolean; looks: boolean }): AgentPass {
  const [view, setView] = useState<AgentView>(NO_VIEW);
  const session = useRef<AgentSession | null>(null);
  const page = useRef<(() => AgentPage) | null>(null);
  const looking = useRef(looks);
  looking.current = looks;
  const working = view.at === 'on' && view.here;
  // The agent has often just saved the graphics it asks to play, and this window may not have had focus since.
  const asked = view.at === 'asked';
  useEffect(() => { if (asked) checkCloudSoon(); }, [asked]);

  useEffect(() => {
    if (!enabled) return;
    const s = createAgentSession({
      door: agentPassDoor,
      production,
      air,
      page: practised === null ? tabPageId(`agent:${production}`) : practicePageId(pageId()),
      now: () => performance.now(),
      run: (press, limit) => runAgentPress(press, () => page.current!(), { air, limit }),
      state: () => agentState(page.current!()),
      stops,
      unavailable: (e) => e instanceof AgentPassUnavailable,
      changed: setView,
    });
    session.current = s;
    const look = () => {
      if (looking.current && document.visibilityState === 'visible' && page.current) void s.look();
    };
    look();
    document.addEventListener('visibilitychange', look);
    window.addEventListener('focus', look);
    return () => {
      document.removeEventListener('visibilitychange', look);
      window.removeEventListener('focus', look);
      s.close();
      session.current = null;
      setView(NO_VIEW);
    };
  }, [production, air, enabled]);

  // While an agent works here, on a timer a covered window cannot starve.
  useEffect(() => {
    if (!enabled) return;
    if (working) return workerInterval(500, () => void session.current?.tick());
    const timer = setInterval(() => {
      const on = session.current?.view().at === 'on';
      if (page.current && (on || (looking.current && document.visibilityState === 'visible'))) void session.current?.tick();
    }, 2_500);
    return () => clearInterval(timer);
  }, [enabled, working]);

  return {
    air,
    view,
    allow: useCallback(() => void session.current?.allow(), []),
    stop: useCallback((reason) => session.current?.stop(reason) ?? Promise.resolve(), []),
    dismiss: useCallback(() => session.current?.dismiss(), []),
    beforePublish: useCallback(() => session.current?.beforePublish() ?? Promise.resolve(), []),
    feed: (next) => {
      page.current = next;
    },
  };
}

const VERB_WORDS: Record<string, string> = { take: 'Take', retake: 'Re-take', update: 'Update', next: 'Next', out: 'Out', action: 'Control', 'all-out': 'All out' };
const OUTCOME_WORDS: Record<string, string> = { ran: 'done', refused: 'refused', failed: 'failed', unknown: 'not known' };
const pressWords = (p: { verb: string; label: string; outcome: string | null; note: string }) =>
  [[VERB_WORDS[p.verb] ?? p.verb, p.label].filter(Boolean).join(' '), p.outcome === 'ran' ? '' : (OUTCOME_WORDS[p.outcome ?? ''] ?? 'waiting'), p.note].filter(Boolean).join(', ');

/** Why a pass ended (migration 0182). */
const END_WORDS: Record<string, string> = {
  stopped: 'Stopped',
  refused: 'Not allowed',
  agent: 'The agent stopped',
  published: 'Ended by Publish',
  unpublished: 'The production was unpublished',
  key: 'Its key no longer works',
  access: 'Access to the production ended',
  lapsed: 'The request ran out',
  idle: 'A day without a press',
  'page-gone': 'No page was open',
  gone: 'Stopped',
};
const endWords = (reason: string | null) => END_WORDS[reason ?? ''] ?? 'Ended';

export function AgentBar({ pass }: { pass: AgentPass }) {
  const { view } = pass;
  if (view.at === 'none') return null;
  return (
    <div className={`pd-team-note pd-agent pd-agent--${view.at}`} role="status" data-testid="agent-bar" data-at={view.at}>
      <strong title={view.agent || undefined}>{view.agent || 'An agent'}</strong>
      {view.at === 'asked' && (
        <>
          <span>
            {pass.air
              ? 'asks to operate this production ON AIR. It is published. The agent will take, change and remove graphics on your outputs without asking each time, until you press Stop, and it can make mistakes. Keep this page open.'
              : practised === null
              ? 'asks to operate this production. It will take, change and remove graphics without asking each time, until you press Stop. Nothing goes on air, because the production is not published.'
              : 'asks to operate this practice. It will run every cue without asking each time, until you press Stop. Nothing reaches your equipment.'}
          </span>
          <div className="spacer" />
          <button onClick={() => pass.stop('refused')} data-testid="agent-refuse">Don’t allow</button>
          <button className="primary" onClick={pass.allow} data-testid="agent-allow">{pass.air ? 'Allow on air' : 'Allow'}</button>
        </>
      )}
      {view.at === 'on' && (
        <>
          <span data-testid="agent-last">
            {pass.air ? 'operates this production ON AIR' : 'operates this production'}
            {view.here ? '.' : view.away ? ' in another window, which does not answer. Press Stop, and it can ask here.' : ' in another window.'}
            {view.last && ` ${pressWords(view.last)}`}
          </span>
          <div className="spacer" />
          <button className="pd-agent-stop" onClick={() => pass.stop()} title="The agent can press nothing more. Graphics stay as they are." data-testid="agent-stop">
            Stop agent
          </button>
        </>
      )}
      {view.at === 'ended' && (
        <>
          <span>no longer operates this production. {endWords(view.reason)}.</span>
          <div className="spacer" />
          <button onClick={pass.dismiss} data-testid="agent-dismiss">OK</button>
        </>
      )}
    </div>
  );
}

const cell = (value: string) => `"${plainCell(value).replace(/"/g, '""')}"`;

function recordCsv(passes: AgentRecordPass[]): string {
  const rows = passes.flatMap((p) =>
    p.presses.map((r) => [r.at, p.agent, VERB_WORDS[r.verb] ?? r.verb, r.label || r.target, OUTCOME_WORDS[r.outcome ?? ''] ?? '', r.note, p.allowedBy ?? '', p.air ? 'yes' : '']),
  );
  return [['Time', 'Agent', 'Press', 'Cue or control', 'Outcome', 'Note', 'Allowed by', 'On air'], ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** SETUP, AGENTS: every press of the last 30 days, newest first (R13). */
export function AgentRecordDialog({ production, name, onClose }: { production: string; name: string; onClose: () => void }) {
  useModalGate();
  const [passes, setPasses] = useState<AgentRecordPass[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    agentPassDoor.record(production).then(setPasses, (e: unknown) =>
      setFailed(e instanceof AgentPassUnavailable ? 'This NoaCG cannot let an agent operate a production yet.' : 'The list did not load. Close this and open it again.'),
    );
  }, [production]);
  const pressed = passes?.some((p) => p.presses.length > 0);
  return (
    <div className="gallery-backdrop" onClick={onClose}>
      <div
        className="wz-modal settings-modal pd-agent-record"
        role="dialog"
        aria-modal="true"
        aria-label="Agents"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onClose();
        }}
        data-testid="agent-record"
      >
        <div className="wz-header">
          <h2>Agents</h2>
          <button className="gallery-close" onClick={onClose} title="Close" autoFocus>✕</button>
        </div>
        <div className="prod-export-body">
          {failed ? <p className="hint" role="alert">{failed}</p> : !passes ? <p className="hint">Loading…</p> : passes.length === 0 ? (
            <p className="hint" data-testid="agent-record-empty">No agent has operated this production in the last 30 days.</p>
          ) : (
            passes.map((p) => (
              <section key={p.id} data-testid="agent-record-pass">
                <p className="dlg-caption">
                  {p.agent || 'An agent'}, {when(p.askedAt)}{p.air && ', on air'}
                </p>
                <p className="hint">
                  {[p.allowedAt ? `Allowed by ${p.allowedBy ?? 'a member who has left'}` : p.endedAt ? '' : 'Waits for Allow', p.endedAt ? `${endWords(p.reason)} ${clock(p.endedAt)}` : ''].filter(Boolean).join('. ')}
                </p>
                {p.presses.length > 0 && (
                  <ul className="pd-agent-presses">
                    {p.presses.map((r) => (
                      <li key={r.n} data-testid="agent-record-press" data-outcome={r.outcome ?? ''}>
                        <time dateTime={r.at}>{clock(r.at)}</time>
                        <span>{pressWords(r)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))
          )}
        </div>
        <div className="dlg-foot">
          <button disabled={!pressed} onClick={() => saveAs(new Blob([recordCsv(passes!)], { type: 'text/csv' }), `${name || 'production'} agent presses.csv`)} data-testid="agent-record-download">
            Download
          </button>
          <button onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
