import { useLayoutEffect } from 'react';
import { sampleQuestion } from '../../control/sampleName';

/**
 * THE QUESTION BEFORE OUR OWN SAMPLE NAME GOES ON AIR (#5073), where the page's note line stands: the
 * status slot, or the line of the phone page, the dock and Operate. No dialog and no focus, because SPACE
 * is Take, and the same Take pressed again is a yes too.
 */
export default function SampleNameQuestion({ name, onDrawn, onYes, onNo }: { name: string; onDrawn: (at: number) => void; onYes: () => void; onNo: () => void }) {
  useLayoutEffect(() => onDrawn(performance.now()));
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
