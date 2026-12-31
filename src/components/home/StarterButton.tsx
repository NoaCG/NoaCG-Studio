import { useEffect, useRef, useState } from 'react';
import { STARTER_TILES } from '../../model/basics';
import { fetchStarter } from '../../packs/basicsFiles';

/** The starter show in one press (docs/work-specs/basics/start-rules.md), on Home and in an empty rundown.
 *  `onReady` gets the graphics and answers with what went wrong, or null. It is called after the button is
 *  gone too, and decides whether that means that the page was left: then nothing is made. */
export default function StarterButton({ testid, className, disabled = false, onReady }: {
  testid: string;
  className?: string;
  disabled?: boolean;
  onReady: (starter: Awaited<ReturnType<typeof fetchStarter>>) => Promise<string | null>;
}) {
  const [here, setHere] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => { shown.current = false; };
  }, []);

  async function start() {
    setError(null);
    setHere(0);
    const starter = await fetchStarter(setHere).catch(() => null);
    const error = starter ? await onReady(starter) : 'Could not get the graphics. Check the connection and try again.';
    if (!shown.current) return;
    setError(error);
    setHere(null);
  }

  return (
    <>
      <button type="button" className={className} disabled={disabled || here !== null} data-testid={testid} onClick={() => void start()}>
        {here === null ? 'Start with basic graphics' : `Adding ${here} of ${STARTER_TILES.length}…`}
      </button>
      {error && <p className="hint" role="alert">{error}</p>}
    </>
  );
}
