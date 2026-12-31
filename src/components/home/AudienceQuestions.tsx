// A QUESTIONS AND ANSWERS' QUESTIONS, on its own row of the Interaction page (audience-question-types
// AC-5): approve what phones may see, hide one again, and read the result in the order it would air.
// AC-6: put one question on the lower third, step through them, and put the top of the list on a board.
// Props only: the workspace owns the provider and the writes. Nothing here airs anything.

import type { ReactNode } from 'react';
import { broadcastValues, type AudienceSubmission } from '../../audience/audienceTypes';
import StripActions from './StripActions';

export default function AudienceQuestions({
  waiting,
  ranked,
  counts,
  upvotes,
  busy,
  onApprove,
  onHide,
  onMove,
  onUpvotes,
  onStrip,
  destination,
  onShow,
  onStep,
  onChange,
  picker,
  boardDestination,
  onBoard,
  onBoardChange,
  boardPicker,
}: {
  /** The questions no phone sees yet, oldest first. */
  waiting: readonly AudienceSubmission[];
  /** The approved questions in result order (model/questionOrder.ts). */
  ranked: readonly AudienceSubmission[];
  /** Upvotes by message id. */
  counts: Readonly<Record<string, number>>;
  /** Whether phones may upvote; off, the operator orders the questions. */
  upvotes: boolean;
  busy: boolean;
  /** Approve exactly these: the ones on screen, never one that arrived unseen. */
  onApprove: (ids: string[]) => void;
  onHide: (id: string) => void;
  onMove: (id: string, by: number) => void;
  onUpvotes: (on: boolean) => void;
  /** The question the lower-third cue holds, by id. */
  onStrip: string | null;
  /** The graphic the lower third is written on, as the button names it. */
  destination: string | null;
  /** Put this approved question on the lower-third cue; null prepares the cue before there is one. */
  onShow: (id: string | null) => void;
  onStep: (by: number) => void;
  onChange: (() => void) | null;
  /** The design picker, while it asks. */
  picker: ReactNode;
  /** The graphic the top questions are written on, as its button names it. */
  boardDestination: string | null;
  onBoard: () => void;
  onBoardChange: (() => void) | null;
  boardPicker: ReactNode;
}) {
  const row = (a: AudienceSubmission) => {
    const air = broadcastValues(a);
    return (
      <span className="pd-aud-answer-text">
        <span data-testid="qa-question-body">{air.body}</span> <span className="hint">{air.author}</span>
      </span>
    );
  };
  return (
    <div className="pd-aud-answers" data-testid="qa-questions">
      <label className="pd-aud-check">
        <input type="checkbox" checked={upvotes} disabled={busy} onChange={(e) => onUpvotes(e.currentTarget.checked)} data-testid="qa-upvotes" />
        Upvotes
      </label>
      {waiting.length > 0 && (
        <>
          <div className="pd-aud-round-actions">
            <span className="hint">{waiting.length} waiting</span>
            {waiting.length > 1 && (
              <button disabled={busy} onClick={() => onApprove(waiting.map((a) => a.id))} data-testid="qa-approve-all">
                ✓ Approve all ({waiting.length})
              </button>
            )}
          </div>
          <ul className="pd-aud-answer-list">
            {waiting.map((a) => (
              <li key={a.id} className="pd-aud-answer" data-testid="qa-waiting">
                {row(a)}
                <button disabled={busy} onClick={() => onApprove([a.id])} data-testid="qa-approve">
                  ✓ Approve
                </button>
                <button disabled={busy} onClick={() => onHide(a.id)} title="Reject" aria-label="Reject" data-testid="qa-reject">
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <span className="hint" data-testid="qa-approved-count">
        {ranked.length} approved
      </span>
      {ranked.length > 0 && (
        <ol className="pd-aud-answer-list">
          {ranked.map((a, i) => (
            <li key={a.id} className={`pd-aud-answer is-approved${a.id === onStrip ? ' is-shown' : ''}`} data-testid="qa-approved">
              {row(a)}
              {upvotes ? (
                <span className="pd-aud-upvotes" title="Upvotes" aria-label={`${counts[a.id] ?? 0} upvotes`} data-testid="qa-count">
                  ▲ {counts[a.id] ?? 0}
                </span>
              ) : (
                <>
                  <button data-held-runs="" disabled={busy || i === 0} onClick={() => onMove(a.id, -1)} title="Move up" aria-label="Move up" data-testid="qa-up">
                    ↑
                  </button>
                  <button data-held-runs="" disabled={busy || i === ranked.length - 1} onClick={() => onMove(a.id, 1)} title="Move down" aria-label="Move down" data-testid="qa-down">
                    ↓
                  </button>
                </>
              )}
              {a.id === onStrip ? (
                <span className="pd-aud-answer-on" data-testid="qa-on-strip">On the lower third</span>
              ) : (
                <button disabled={busy} onClick={() => onShow(a.id)} data-testid="qa-show">
                  Show
                </button>
              )}
              <button disabled={busy} onClick={() => onHide(a.id)} data-testid="qa-hide">
                Hide
              </button>
            </li>
          ))}
        </ol>
      )}
      <StripActions approved={ranked} onStrip={onStrip} destination={destination} busy={busy} onShow={onShow} onStep={onStep} onChange={onChange} />
      {picker}
      <div className="pd-aud-round-actions">
        <button className="primary" disabled={busy} onClick={onBoard} data-testid="qa-board-stage">
          {boardDestination ? `Add top questions to rundown on ${boardDestination}` : 'Add top questions to rundown'}
        </button>
        {onBoardChange && (
          <button disabled={busy} onClick={onBoardChange} data-testid="qa-board-change">
            Change
          </button>
        )}
      </div>
      {boardPicker}
    </div>
  );
}
