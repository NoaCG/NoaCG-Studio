import { useEffect, useRef, useState } from 'react';
import LibMenu from './LibMenu';
import { IconDots, IconStop } from '../icons';
import { useTeamState } from '../teams/useTeamState';
import { stopPublishing } from '../../control/publishedTidy';
import type { Show } from '../../model/shows';

/**
 * STOP PUBLISHING, beside Publish (#5031). The press only asks the server; the yes asks it again and stops
 * (control/publishedTidy.ts), so the rules are those of the card on Home. The question hangs from the header
 * and covers neither Take, Out nor All out.
 */
export default function StopPublishing({ show, account, busy, playing, onStopped }: {
  show: Pick<Show, 'id' | 'hostedSlug' | 'teamId'>;
  account: string | null;
  /** Why this page cannot stop now, or null. */
  busy: string | null;
  /** What plays on a playout server from this page. */
  playing: readonly string[];
  /** Clears the record's addresses, and with them this control. */
  onStopped: () => void;
}) {
  const teams = useTeamState().teams;
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [answer, setAnswer] = useState<{ kind: 'ask' | 'refused'; message: string } | null>(null);
  const now = useRef({ busy, onStopped });
  useEffect(() => { now.current = { busy, onStopped }; });
  // In a team only its owner may (migration 0054).
  if (show.teamId && teams.find((t) => t.id === show.teamId)?.ownerId !== account) return null;

  const press = async (agreed: string | null) => {
    if (checking) return;
    const waits = now.current.busy;
    if (waits) return setAnswer({ kind: 'refused', message: waits });
    setChecking(true);
    const outcome = await stopPublishing(show.id, { agreed, slug: show.hostedSlug, alwaysAsk: true })
      .catch(() => ({ kind: 'refused' as const, message: 'Could not reach the server. Try again.' }));
    setChecking(false);
    if (outcome.kind !== 'stopped') return setAnswer(outcome);
    now.current.onStopped();
  };
  const close = () => { setOpen(false); setAnswer(null); };
  const asks = answer?.kind === 'ask' ? answer.message : null;

  return (
    <div className="lib-menu-host">
      <button onClick={() => (open ? close() : setOpen(true))} title="More about publishing" aria-label="More about publishing" aria-expanded={open} data-testid="publish-menu">
        <IconDots />
      </button>
      <LibMenu open={open} onClose={close} role={answer ? 'group' : 'menu'} className={answer ? 'pd-stop-ask' : undefined}>
        {!answer ? (
          <button role="menuitem" disabled={checking} onClick={() => void press(null)} data-testid="page-stop-publishing">
            <IconStop /> {checking ? 'Checking…' : 'Stop publishing'}
          </button>
        ) : (
          <>
            <p role="alert" data-testid={asks ? 'page-stop-ask' : 'page-stop-refused'}>
              {asks && playing.length > 0 && `${playing.join(', ')} ${playing.length === 1 ? 'keeps' : 'keep'} playing on the playout server. `}
              {answer.message}
            </p>
            <div className="row">
              {/* A double click on the menu is no answer to the question that takes its place. */}
              {asks && <button className="destructive" disabled={checking} onClick={(e) => { if (e.detail < 2) void press(asks); }} data-testid="page-stop-yes">{checking ? 'Stopping…' : 'Stop publishing'}</button>}
              <button onClick={close} data-testid="page-stop-no">{asks ? 'Keep' : 'Close'}</button>
            </div>
          </>
        )}
      </LibMenu>
    </div>
  );
}
