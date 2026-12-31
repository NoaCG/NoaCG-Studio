import { useState } from 'react';
import { OGRAF_STEP_GOTO_MAX } from '../../control/ografSteps';

/** The step controls of an imported OGraf package (#1775), as the page works them out. */
export interface OgrafStepsView {
  /** How many steps its manifest declares; -1 when only the graphic knows. */
  count: number;
  /** The step the outputs say it is on, from 0, or null when that is not known. */
  at: number | null;
  /** On air on a published production, so a step has an output to reach. */
  live: boolean;
  /** Steps land without their animation, « Back and » Next too. */
  skip: boolean;
  setSkip: (skip: boolean) => void;
  go: (step: number) => void;
}

/** Up to this many steps are a button each; more, or a count only the graphic knows, is typed. */
const STEP_BUTTONS_MAX = 12;

/** One row under the card's own: go to a step, and whether steps animate. « Back and » Next are on
 *  the verb bar, as for every graphic. */
export default function OgrafSteps({ steps }: { steps: OgrafStepsView }) {
  const [typed, setTyped] = useState('1');
  const { count, at, live, skip } = steps;
  const target = Number(typed);
  const last = count > 0 ? count : OGRAF_STEP_GOTO_MAX + 1;
  const valid = Number.isInteger(target) && target >= 1 && target <= last;
  return (
    <div className="pd-actions pd-live-numbers" data-testid="ograf-steps">
      <span className="pd-actions-kicker">STEPS</span>
      {count > 0 && count <= STEP_BUTTONS_MAX ? (
        <div className="pd-actions-row" role="group" aria-label="Go to step">
          {Array.from({ length: count }, (_, i) => (
            <button
              key={i}
              type="button"
              className={`pd-action pd-pick-option${at === i ? ' active' : ''}`}
              aria-pressed={at === i}
              aria-label={`Go to step ${i + 1}`}
              disabled={!live}
              onClick={() => steps.go(i)}
              data-testid={`ograf-step-${i + 1}`}
              data-sends-first
            >
              {i + 1}
            </button>
          ))}
        </div>
      ) : (
        <form
          className="pd-live-number"
          onSubmit={(e) => {
            e.preventDefault();
            if (live && valid) steps.go(target - 1);
          }}
        >
          <input
            className="pd-step-input"
            // Enter held here would send the step again and again (control/heldEnter.ts).
            onKeyDown={(e) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); }}
            type="number"
            min={1}
            max={last}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            aria-label="Step"
            data-testid="ograf-step-input"
          />
          <button type="submit" disabled={!live || !valid} data-testid="ograf-step-go" data-sends-first>
            Go
          </button>
        </form>
      )}
      <label className="pd-step-skip">
        <input type="checkbox" checked={skip} onChange={(e) => steps.setSkip(e.target.checked)} data-testid="ograf-step-skip" />
        Skip animation
      </label>
    </div>
  );
}
