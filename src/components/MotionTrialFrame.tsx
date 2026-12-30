import { useEffect, useMemo, useRef, useState } from 'react';
import { composeDocument } from '../preview/composeDocument';
import { postPreviewCmd, PREVIEW_BOX_TYPE, type PreviewCmd } from '../preview/previewProtocol';
import { DEMO_HOLD_MS, demoCycle, STILL_PLAY_BOUND_MS } from './motionDemo';
import type { MotionTrial } from './motionTrial';

/**
 * A MOTION, SHOWN BEFORE IT IS CHOSEN (motionTrial.ts): the graphic with that motion, playing over
 * the host's own preview. The preview underneath keeps its document and its state, and is simply
 * there again when this goes away. Covers it only from its own first frame, so the stage never
 * goes blank while the document loads.
 */
export default function MotionTrialFrame({ trial, data, transform, still = false }: {
  trial: MotionTrial;
  /** The values the preview shows, as the JSON a play takes. */
  data: string;
  /** The host's own frame transform, so the trial lies exactly over its graphic. */
  transform: string;
  /** The host's preview is a still one (WizardPreview's `still`, #3159): stop this document's clock
   *  too, as soon as the motion is over. */
  still?: boolean;
}) {
  const { template, phase } = trial;
  const doc = useMemo(() => composeDocument(template, { liveControl: true }), [template]);
  const frame = useRef<HTMLIFrameElement>(null);
  const timers = useRef<number[]>([]);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.source === frame.current?.contentWindow && ev.data?.type === PREVIEW_BOX_TYPE) setShown(true);
    };
    const pending = timers.current;
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      pending.forEach((t) => clearTimeout(t));
    };
  }, []);

  const run = () => {
    const post = (msg: PreviewCmd) => postPreviewCmd(frame.current?.contentWindow, msg);
    const later = (ms: number, msg: PreviewCmd) => timers.current.push(window.setTimeout(() => post(msg), ms));
    const { stopAt, replayAt } = demoCycle(template.js);
    // The exit alone starts from the graphic on air; everything else starts with its entrance.
    const outAt = phase === 'out' ? DEMO_HOLD_MS : stopAt;
    if (phase === 'in') {
      post({ cmd: 'play', data, ...(still ? { still: { after: stopAt - DEMO_HOLD_MS, within: STILL_PLAY_BOUND_MS } } : {}) });
      return;
    }
    post({ cmd: phase === 'out' ? 'settle' : 'play', data });
    later(outAt, { cmd: 'stop' });
    later(outAt + (replayAt - stopAt), { cmd: 'settle', data, ...(still ? { still: true as const } : {}) });
  };

  return (
    <div className="motion-trial" data-testid="motion-trial" data-shown={shown ? 'true' : undefined} aria-hidden="true">
      <iframe
        ref={frame}
        title="Motion trial"
        srcDoc={doc}
        sandbox="allow-scripts"
        tabIndex={-1}
        onLoad={run}
        style={{ width: template.resolution.width, height: template.resolution.height, transform }}
      />
    </div>
  );
}
