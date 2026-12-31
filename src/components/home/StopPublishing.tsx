import { useEffect, useRef, useState } from 'react';
import LibMenu from './LibMenu';
import { IconDots, IconStop } from '../icons';
import { useTeamState } from '../teams/useTeamState';
import { stopPublishing, type StopOutcome } from '../../control/publishedTidy';
import type { Agreed, StopQuestion } from '../../control/publishedUse';
import type { Show } from '../../model/shows';

/**
 * STOP PUBLISHING, right after the playout status (#5031). The press only asks; the yes takes the graphics off air
 * and stops (control/publishedTidy.ts), so the rules are those of the card on Home (#5041). The question hangs from the header
 * and covers neither Take, Out nor All out.
 */
export default function StopPublishing({ show, account, busy, playing, before, onStopped, onNote }: {
  show: Pick<Show, 'id' | 'hostedSlug' | 'teamId'>;
  account: string | null;
  /** A publish of this page is on its way: the yes waits for it. */
  busy: boolean;
  /** What plays on a playout server from this page. */
  playing: readonly string[];
  /** Ends what this page may still send. */
  before: () => void;
  /** Clears the record's addresses, and with them this control. `note`: what to say beside it. */
  onStopped: (note?: string) => void;
  /** Says what became of a yes when the question was closed meanwhile. */
  onNote: (message: string) => void;
}) {
  const teams = useTeamState().teams;
  const [open, setOpen] = useState(false);
  /** What a press is doing, in words, or null. */
  const [step, setStep] = useState<string | null>(null);
  const [answer, setAnswer] = useState<Exclude<StopOutcome, { kind: 'stopped' }> | null>(null);
  const now = useRef({ busy, open, before, onStopped, onNote });
  useEffect(() => { now.current = { busy, open, before, onStopped, onNote }; });
  // In a team only its owner may (migration 0054).
  if (show.teamId && teams.find((t) => t.id === show.teamId)?.ownerId !== account) return null;

  const press = async (agreed: Agreed | null) => {
    if (step) return;
    setStep('Checking…');
    if (agreed) for (const until = Date.now() + PUBLISH_WAIT_MS; now.current.busy && Date.now() < until;) await new Promise((r) => setTimeout(r, 200));
    const outcome: StopOutcome = agreed && now.current.busy
      ? { kind: 'failed', message: 'A publish is still on its way, so nothing was stopped. Try again.' }
      : await stopPublishing(show.id, { agreed, slug: show.hostedSlug, before: () => now.current.before(), onStep: (at) => setStep(STOP_STEPS[at]) })
        .catch(() => ({ kind: 'failed' as const, message: 'Could not reach the server. Try again.' }));
    setStep(null);
    if (outcome.kind === 'stopped') return now.current.onStopped(outcome.note);
    if (now.current.open) setAnswer(outcome);
    else if (agreed) now.current.onNote(outcome.kind === 'ask' ? `${outcome.message.split('\n')[0]} Nothing more was stopped.` : outcome.message);
  };
  const close = () => { setOpen(false); setAnswer(null); };
  const ask = answer?.kind === 'ask' ? answer : null;

  return (
    <div className="lib-menu-host">
      <button onClick={() => (open ? close() : setOpen(true))} title="More about publishing" aria-label="More about publishing" aria-expanded={open} data-testid="publish-menu">
        <IconDots />
      </button>
      {/* Keyed, so that the wider question is placed afresh, clear of Take. */}
      <LibMenu key={answer ? 'answer' : 'menu'} open={open} onClose={close} keepClear=".pd-verb-take" role={answer ? 'group' : 'menu'} className={answer ? 'pd-stop-ask' : undefined}>
        {!answer ? (
          <button role="menuitem" disabled={!!step} onClick={() => void press(null)} data-testid="page-stop-publishing">
            <IconStop /> {step ?? 'Stop publishing'}
          </button>
        ) : (
          <>
            <p role="alert" data-testid={ask ? 'page-stop-ask' : 'page-stop-failed'}>
              {ask && playing.length > 0 && `${playing.join(', ')} ${playing.length === 1 ? 'keeps' : 'keep'} playing on the playout server. `}
              {answer.message}
            </p>
            {ask ? (
              <StopAnswer ask={ask} step={step} onYes={() => void press(ask.agree)} onKeep={close} testid="page-stop" />
            ) : (
              <div className="row"><button onClick={close} data-testid="page-stop-no">Close</button></div>
            )}
          </>
        )}
      </LibMenu>
    </div>
  );
}

/** How long a yes waits for a publish of this page. */
const PUBLISH_WAIT_MS = 10_000;

/** What a stop is doing, in the words both surfaces show. */
export const STOP_STEPS = { off: 'Taking off air…', waiting: 'Waiting for the output…', stopping: 'Stopping…' } as const;

/** The question's two buttons, on the production page and on Home's card. With something on air, keeping
 *  it published is the button that stands out. */
export function StopAnswer({ ask, step, onYes, onKeep, testid }: {
  ask: StopQuestion;
  step: string | null;
  onYes: () => void;
  onKeep: () => void;
  testid: string;
}) {
  return (
    <div className="row">
      <button className={ask.strong ? 'primary' : undefined} disabled={!!step} onClick={onKeep} data-testid={`${testid}-no`}>Keep published</button>
      {/* A double click on the menu is no answer to the question that takes its place. */}
      <button className="destructive" disabled={!!step} onClick={(e) => { if (e.detail < 2) onYes(); }} data-testid={`${testid}-yes`}>{step ?? ask.yes}</button>
    </div>
  );
}
