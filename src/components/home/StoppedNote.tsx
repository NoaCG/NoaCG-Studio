import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { saysStopped } from '../../preview/guardLoops';

/** Whether the graphic in `frame` had a loop stopped (preview/guardLoops.ts) since `doc` came into it,
 *  or since `load` rose, which loads the same document again. `now` answers inside a message handler. */
export function useStopped(frame: RefObject<HTMLIFrameElement | null>, doc: string, load = 0): { stopped: boolean; now: () => boolean } {
  // A new object for each document that comes into the frame, also for one that was there before.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const visit = useMemo(() => ({}), [doc, load]);
  const current = useRef(visit);
  current.current = visit;
  const heard = useRef<object | null>(null);
  const [stopped, setStopped] = useState<object | null>(null);
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!ev.source || ev.source !== frame.current?.contentWindow || !saysStopped(ev.data, doc)) return;
      heard.current = visit;
      setStopped(visit);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [frame, doc, visit]);
  const now = useCallback(() => heard.current === current.current, []);
  return { stopped: stopped === visit, now };
}

/** Over a picture whose graphic had a loop stopped. `names`: which ones, where several are drawn. */
export function StoppedNote({ names, onRetry }: { names?: string[]; onRetry: () => void }) {
  return (
    <div className="pd-stopped" role="status" title="A loop in its script ran too long. An output runs the script as it is, and may stop on it." data-testid="preview-stopped">
      <span>Script stopped{names ? `: ${names.join(', ')}` : ''}. Outputs may stop on it.</span>
      <button type="button" onClick={(e) => { e.stopPropagation(); onRetry(); }}>Try again</button>
    </div>
  );
}
