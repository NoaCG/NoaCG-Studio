// AN OPEN QUESTION'S ANSWERS, on its own row of the Interaction page (issue #3425): approve them
// one by one or all at once, choose the one the lower third shows, step to the next or the
// previous, and put every approved answer on the answer wall. Props only: the workspace owns the
// provider and the writes (control/answerStaging.ts). Only approved answers can be shown; nothing
// here airs anything.

import type { ReactNode } from 'react';
import { broadcastValues, type AudienceSubmission } from '../../audience/audienceTypes';

export default function OpenAnswers({
  answers,
  onStrip,
  destination,
  busy,
  onApprove,
  onReject,
  onShow,
  onStep,
  onChange,
  picker,
  wallDestination,
  onWall,
  onWallChange,
  wallPicker,
}: {
  /** The question's answers that are not rejected, oldest first. */
  answers: readonly AudienceSubmission[];
  /** The answer the lower-third cue holds, by id. */
  onStrip: string | null;
  /** The graphic the lower third is written on, as the button names it. */
  destination: string | null;
  busy: boolean;
  /** Approve exactly these answers: the ones on screen, never one that arrived unseen. */
  onApprove: (ids: string[]) => void;
  onReject: (id: string) => void;
  /** Put this approved answer on the lower-third cue. */
  onShow: (id: string) => void;
  onStep: (by: number) => void;
  /** Ask again where the answer goes. */
  onChange: (() => void) | null;
  /** The design picker, while it asks. */
  picker: ReactNode;
  /** The graphic the answer wall is written on, as its button names it. */
  wallDestination: string | null;
  /** Put every approved answer on the question's answer wall cue. */
  onWall: () => void;
  onWallChange: (() => void) | null;
  wallPicker: ReactNode;
}) {
  const waiting = answers.filter((a) => a.status === 'new');
  const approved = answers.filter((a) => a.status === 'approved');
  const at = approved.findIndex((a) => a.id === onStrip);
  return (
    <div className="pd-aud-answers" data-testid="open-answers">
      <div className="pd-aud-round-actions">
        <span className="hint" data-testid="question-selected-answers">
          {answers.length} {answers.length === 1 ? 'answer' : 'answers'}, {approved.length} approved
        </span>
        {waiting.length > 1 && (
          <button disabled={busy} onClick={() => onApprove(waiting.map((a) => a.id))} data-testid="answers-approve-all">
            ✓ Approve all ({waiting.length})
          </button>
        )}
      </div>
      {answers.length > 0 && (
        <ul className="pd-aud-answer-list">
          {answers.map((a) => {
            const air = broadcastValues(a);
            const shown = a.id === onStrip;
            return (
              <li key={a.id} className={`pd-aud-answer${a.status === 'approved' ? ' is-approved' : ''}${shown ? ' is-shown' : ''}`} data-testid="open-answer">
                <span className="pd-aud-answer-text">
                  <span data-testid="open-answer-body">{air.body}</span> <span className="hint">{air.author}</span>
                </span>
                {a.status === 'new' ? (
                  <button disabled={busy} onClick={() => onApprove([a.id])} data-testid="answer-approve">
                    ✓ Approve
                  </button>
                ) : shown ? (
                  <span className="pd-aud-answer-on" data-testid="answer-on-strip">On the lower third</span>
                ) : (
                  <button disabled={busy} onClick={() => onShow(a.id)} data-testid="answer-show">
                    Show
                  </button>
                )}
                <button disabled={busy} onClick={() => onReject(a.id)} title="Reject" aria-label="Reject" data-testid="answer-reject">
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {approved.length > 0 && (
        <div className="pd-aud-round-actions">
          <button
            className="primary"
            disabled={busy}
            onClick={() => onShow(at >= 0 ? approved[at].id : approved[0].id)}
            data-testid="answers-strip-stage"
          >
            {destination ? `Add lower third to rundown on ${destination}` : 'Add lower third to rundown'}
          </button>
          {onChange && (
            <button disabled={busy} onClick={onChange} data-testid="answers-strip-change">
              Change
            </button>
          )}
          <button disabled={busy || at <= 0} onClick={() => onStep(-1)} data-testid="answers-strip-prev">
            ‹ Previous
          </button>
          <button disabled={busy || at < 0 || at >= approved.length - 1} onClick={() => onStep(1)} data-testid="answers-strip-next">
            Next ›
          </button>
          {at >= 0 && (
            <span className="hint" data-testid="answers-strip-at">
              {at + 1} of {approved.length}
            </span>
          )}
        </div>
      )}
      {picker}
      {approved.length > 0 && (
        <div className="pd-aud-round-actions">
          <button className="primary" disabled={busy} onClick={onWall} data-testid="answers-wall-stage">
            {wallDestination ? `Add answer wall to rundown on ${wallDestination}` : 'Add answer wall to rundown'}
          </button>
          {onWallChange && (
            <button disabled={busy} onClick={onWallChange} data-testid="answers-wall-change">
              Change
            </button>
          )}
        </div>
      )}
      {wallPicker}
    </div>
  );
}
