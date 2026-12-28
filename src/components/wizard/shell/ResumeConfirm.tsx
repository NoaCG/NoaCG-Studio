import WizardConfirm from '../WizardConfirm';
import type { FinishedWalk } from './walkState';

/**
 * The walk-back warning: what stepping back into a finished walk resets, named before it happens
 * rather than discovered afterwards (owner, 2026-09-02: "there could just be a pop-up window that
 * warns you that if you go back to the wizard, these things will be reset"). The wizard
 * REGENERATES from its own answers, so it cannot carry hand-written code forward - the honest
 * answer is to say so, never a silent overwrite and never a refusal.
 */
export default function ResumeConfirm({ made, workingDirty, onConfirm, onCancel }: {
  made: FinishedWalk['made'];
  /** The created graphic was changed since the door saved it. */
  workingDirty: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <WizardConfirm
      title="Back to the wizard?"
      confirmLabel="Back to the wizard"
      cancelLabel="Leave it as it is"
      onConfirm={onConfirm}
      onCancel={onCancel}
      testid="wz-resume-confirm"
    >
      <p className="wz-confirm-lead">
        You are stepping back into the walk that made{' '}
        <strong>{made?.name ?? 'this graphic'}</strong>.
      </p>
      <div className="wz-confirm-warn">
        Finishing again rebuilds the graphic from the wizard’s answers, so it writes over
        the one that exists now.
        {workingDirty && ' Anything changed since then, on the canvas or in the code, goes with it.'}
      </div>
      <ul>
        <li>Your answers are all still here. Change what you came back for and finish again.</li>
        {made?.production ? (
          <li>The copy in “{made.production}” is replaced. Its cues stay as they are.</li>
        ) : (
          <li>The graphic keeps its place in your library rather than becoming a second copy.</li>
        )}
      </ul>
    </WizardConfirm>
  );
}
