import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createHold, HOLD_MS } from '../../control/phonePresses';
import './HoldButton.css';

const IO = { now: () => Date.now(), setTimeout: (run: () => void, ms: number) => window.setTimeout(run, ms), clearTimeout: (timer: unknown) => window.clearTimeout(timer as number) };

/** A button of the phone page and the Live dock that takes a one second hold (docs/work-specs/phone-page/spec.md D8). A tap
 *  does nothing, and a finger that leaves the button ends the hold. `mark`: what its last press came to. */
export default function HoldButton({ label, prefix = 'Hold: ', className, disabled, onHold, testId, title, mark }: { label: string; prefix?: string; className?: string; disabled?: boolean; onHold: () => void; testId: string; title?: string; mark?: Record<string, string | undefined> }) {
  const done = useRef(onHold);
  done.current = onHold;
  const [holding, setHolding] = useState(false);
  const [hold] = useState(() => createHold(IO, () => { setHolding(false); done.current(); }));
  const up = () => { hold.up(); setHolding(false); };
  const down = () => { setHolding(true); hold.down(); };
  // Greyed or hidden under the finger, or gone from the page: nothing goes.
  useEffect(() => {
    if (disabled) { hold.up(); setHolding(false); }
  }, [disabled, hold]);
  useEffect(() => {
    const stop = () => { hold.up(); setHolding(false); };
    document.addEventListener('visibilitychange', stop);
    return () => {
      document.removeEventListener('visibilitychange', stop);
      hold.up();
    };
  }, [hold]);
  return (
    <button
      type="button"
      className={`phone-hold${holding ? ' holding' : ''} ${className ?? ''}`}
      style={{ '--hold-ms': `${HOLD_MS}ms` } as CSSProperties}
      disabled={disabled}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        // A touch holds the pointer on the button wherever the finger goes: let it go, so leaving is seen.
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
        down();
      }}
      onPointerUp={up}
      onPointerLeave={up}
      onPointerCancel={up}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== ' ' && e.key !== 'Enter') return;
        e.preventDefault();
        if (!e.repeat) down();
      }}
      onKeyUp={up}
      onBlur={up}
      title={title}
      data-testid={testId}
      {...mark}
    >
      {prefix}{label}
    </button>
  );
}
