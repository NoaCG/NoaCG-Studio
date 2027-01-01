import { forwardRef, useCallback, useEffect, useRef, useState } from 'react';
import { buildOutputPayload, type OutputPayload } from '../../control/hostedControl';
import { isLogoSrc } from '../../control/cueAdjust';
import { onAirLookFile } from '../../control/productionLook';
import PayloadStage, { type PayloadStageHandle } from './PayloadStage';
import type { GraphicDoc } from '../../model/library';
import type { Show } from '../../model/shows';
import { said } from '../../control/practiceWords';

/**
 * The in-app PROGRAM monitor: a PayloadStage over the production's own output payload, built
 * from the LOCAL show (the authoring cockpit renders what it is about to publish).
 *
 * This was the rehearsal stage. Rehearsal is gone (docs/PLAYOUT_DASHBOARD.md §6): preview is
 * local and always available, so a separate practise mode was a second way to do what the
 * surface already does — and the one mistake it could cause, believing you were rehearsing
 * while you were live, went with it.
 */
export type ProgramStageHandle = PayloadStageHandle;

/**
 * The production's own output payload, built from the LOCAL show, and the production look's
 * own files: what PROGRAM draws, and what the multiview's cards scope (control/multiview.ts).
 */
export function useLocalPayload(show: Show | null, library: GraphicDoc[], enabled = true, logos?: ReadonlyMap<string, string>): { payload: OutputPayload | null; error: string | null; faceAsset: (src: string) => string | null } {
  const [payload, setPayload] = useState<OutputPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Rebuild only when the pool's own content changes. The show object gets a new identity on
  // every store write (renaming a cue, typing a field), and rebuilding here re-inlines every
  // asset as a data URL and reloads every iframe — which would restart the monitor under the
  // operator on a keystroke. Cue VALUES deliberately do not appear in the signature: they ride
  // each take as `update` data, so a rebuild is never needed to pick them up. The LAYER does:
  // it is the stage's paint order.
  const poolSignature = enabled && show ? show.graphics.map((g) => `${g.id}:${g.savedAt}:${g.layer ?? ''}`).join('|') : null;
  useEffect(() => {
    if (poolSignature === null || !show) {
      setPayload(null);
      return;
    }
    let alive = true;
    setError(null);
    void buildOutputPayload(show, library)
      .then((p) => {
        // The look's logo is asked for below, never read off this copy: what the outputs hold decides.
        if (alive) setPayload({ ...p, graphics: p.graphics.map((g) => (g.assets.some((a) => isLogoSrc(a.path)) ? { ...g, assets: g.assets.filter((a) => !isLogoSrc(a.path)) } : g)) });
      })
      .catch((e: Error) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poolSignature, library]);

  // The production look's own files, read when a style names it: the payload above is built
  // once per pool, and a look turned on later must reach PROGRAM without reloading what airs.
  const showRef = useRef(show);
  showRef.current = show;
  // Another function once a publish brings a logo: the stage then draws it on what waits for it.
  const faceAsset = useCallback((src: string) => onAirLookFile(showRef.current, logos, src), [logos]);

  return { payload, error, faceAsset };
}

const ProgramStage = forwardRef<
  ProgramStageHandle,
  {
    show: Show;
    library: GraphicDoc[];
    /** The look's logo files the outputs hold, when known (control/playoutSession.ts `logos`). */
    logos?: ReadonlyMap<string, string>;
    empty: boolean;
    /** What an empty monitor says; "Nothing on air" unless the page knows better. */
    emptyLabel?: string;
    /** Machine-state replies from the monitor's documents, with the values that did not fit —
     *  see PayloadStage. */
    onState?: (
      graphic: string,
      state: { groups?: Record<string, string> } | null,
      overflow: string[],
      stopped: boolean,
    ) => void;
    /** A held list with a newer one waiting for the next Take — see PayloadStage.onWaits. */
    onWaits?: (graphic: string, waits: boolean) => void;
    /** A fresh stage exists and knows nothing about air — see PayloadStage.onReady. */
    onReady?: () => void;
  }
>(
  function ProgramStage({ show, library, logos, empty, emptyLabel, onState, onWaits, onReady }, ref) {
    const { payload, error, faceAsset } = useLocalPayload(show, library, true, logos);

    return (
      <PayloadStage
        ref={ref}
        payload={payload}
        faceAsset={faceAsset}
        error={error}
        emptyLabel={empty ? (emptyLabel ?? said('Nothing on air')) : undefined}
        onState={onState}
        onWaits={onWaits}
        onReady={onReady}
      />
    );
  },
);

export default ProgramStage;
