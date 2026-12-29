import { useEffect, useLayoutEffect } from 'react';
import { sampleQuestion } from '../../control/sampleName';

/**
 * THE QUESTION BEFORE OUR OWN SAMPLE NAME GOES ON AIR (#5073), where the page's note line stands: the
 * status slot, or the line of the phone page, the dock and Operate. No dialog and no focus, because SPACE
 * is Take, and the same Take pressed again is a yes too.
 */
export default function SampleNameQuestion({ name, onDrawn, onYes, onNo }: { name: string; onDrawn: (at: number) => void; onYes: () => void; onNo: () => void }) {
  useLayoutEffect(() => onDrawn(performance.now()));
  // A browser clicks a focused button again and again while Enter is held on it. That is no answer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat && e.key === 'Enter' && (e.target as Element | null)?.closest?.('button')) e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const text = sampleQuestion(name);
  return (
    <div className="pd-removal-ask pd-sample-ask" role="alert" data-testid="sample-ask">
      <span title={text}>{text}</span>
      {/* The second half of a double click on what stood here before is no answer. */}
      <button type="button" onClick={(e) => { if (e.detail < 2) onYes(); }} data-testid="sample-yes">Take anyway</button>
      <button type="button" onClick={onNo} data-testid="sample-no">Not now</button>
    </div>
  );
}
