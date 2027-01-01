import { useLayoutEffect } from 'react';
import { sampleQuestion } from '../../control/sampleName';

/**
 * THE QUESTION BEFORE OUR OWN SAMPLE NAME GOES ON AIR (#5073), where the page's note line stands: the
 * status slot, or the line of the phone page, the dock and Operate. No dialog and no focus, because SPACE
 * is Take, and the same Take pressed again is a yes too.
 */
export default function SampleNameQuestion({ name, onDrawn, onYes, onNo }: { name: string; onDrawn: (at: number) => void; onYes: () => void; onNo: () => void }) {
  return <DrawnQuestion text={sampleQuestion(name)} yes="Take anyway" onDrawn={onDrawn} onYes={onYes} onNo={onNo} testId="sample" />;
}

/** Such a question that the same press answers too, from a moment after it was drawn. */
export function DrawnQuestion({ onDrawn, ...question }: { onDrawn: (at: number) => void } & Parameters<typeof PressQuestion>[0]) {
  useLayoutEffect(() => onDrawn(performance.now()));
  return <PressQuestion {...question} />;
}

/** Such a question of any press: the phone page and the Live dock ask one before a press while they cannot see
 *  what is on air (control/phoneVerbs.ts `airQuestion`). */
export function PressQuestion({ text, yes, onYes, onNo, testId }: { text: string; yes: string; onYes: () => void; onNo: () => void; testId: string }) {
  return (
    <div className="pd-removal-ask pd-sample-ask" role="alert" data-testid={`${testId}-ask`}>
      <span title={text}>{text}</span>
      {/* The second half of a double click on what stood here before is no answer. */}
      <button type="button" onClick={(e) => { if (e.detail < 2) onYes(); }} data-testid={`${testId}-yes`}>{yes}</button>
      <button type="button" onClick={onNo} data-testid={`${testId}-no`}>Not now</button>
    </div>
  );
}
