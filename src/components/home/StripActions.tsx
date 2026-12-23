// THE LOWER THIRD OF A QUESTION'S ANSWERS, as one row of buttons on the Interaction page: put the chosen
// one on its cue, change the graphic, step to the next or the previous. Shared by an Open question's
// answers and a Questions and answers' questions. Props only; nothing here airs anything.

export default function StripActions({
  approved,
  onStrip,
  destination,
  busy,
  onShow,
  onStep,
  onChange,
}: {
  /** The approved ones, in the order Next steps through. */
  approved: readonly { id: string }[];
  /** The one the lower-third cue holds, by id. */
  onStrip: string | null;
  /** The graphic it is written on, as the button names it. */
  destination: string | null;
  busy: boolean;
  /** Put this one on the lower-third cue; null when there is none yet. */
  onShow: (id: string | null) => void;
  onStep: (by: number) => void;
  /** Ask again where it goes. */
  onChange: (() => void) | null;
}) {
  const at = approved.findIndex((a) => a.id === onStrip);
  return (
    <div className="pd-aud-round-actions">
      <button className="primary" disabled={busy} onClick={() => onShow((approved[at] ?? approved[0])?.id ?? null)} data-testid="answers-strip-stage">
        {destination ? `Add lower third to rundown on ${destination}` : 'Add lower third to rundown'}
      </button>
      {onChange && (
        <button disabled={busy} onClick={onChange} data-testid="answers-strip-change">
          Change
        </button>
      )}
      {approved.length > 0 && (
        <>
          <button disabled={busy || at <= 0} onClick={() => onStep(-1)} data-testid="answers-strip-prev">
            ‹ Previous
          </button>
          <button disabled={busy || at < 0 || at >= approved.length - 1} onClick={() => onStep(1)} data-testid="answers-strip-next">
            Next ›
          </button>
        </>
      )}
      {at >= 0 && (
        <span className="hint pd-aud-strip-at" data-testid="answers-strip-at">
          {at + 1} of {approved.length}
        </span>
      )}
    </div>
  );
}
