// A QUESTIONS AND ANSWERS' QUESTIONS, on its own row of the Interaction page (audience-question-types
// AC-5): approve what phones may see, hide one again, and read the result in the order it would air.
// Props only: the workspace owns the provider and the writes. Nothing here airs anything.

import { broadcastValues, type AudienceSubmission } from '../../audience/audienceTypes';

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
            <li key={a.id} className="pd-aud-answer is-approved" data-testid="qa-approved">
              {row(a)}
              {upvotes ? (
                <span className="pd-aud-upvotes" title="Upvotes" aria-label={`${counts[a.id] ?? 0} upvotes`} data-testid="qa-count">
                  ▲ {counts[a.id] ?? 0}
                </span>
              ) : (
                <>
                  <button disabled={busy || i === 0} onClick={() => onMove(a.id, -1)} title="Move up" aria-label="Move up" data-testid="qa-up">
                    ↑
                  </button>
                  <button disabled={busy || i === ranked.length - 1} onClick={() => onMove(a.id, 1)} title="Move down" aria-label="Move down" data-testid="qa-down">
                    ↓
                  </button>
                </>
              )}
              <button disabled={busy} onClick={() => onHide(a.id)} data-testid="qa-hide">
                Hide
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
