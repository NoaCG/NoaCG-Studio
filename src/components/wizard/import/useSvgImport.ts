import { useEffect } from 'react';
import type { DraftPatch, WizardDraft } from '../draft/core';
import { useSvgClockFold } from './ClockFold';
import { savedOverRunsNothing, svgTypeReadPatch } from './draft';
import { readSvgType } from './svgDefault';

/**
 * THE TYPE READ OFF THE DRAWING (typeReading.ts), once per artwork, where the layer names did not
 * give it. Held by the shell rather than the Fields step, because the author may go from the drop
 * straight to Finish. Any answer about the type before it lands is the author's and ends it.
 */
function useSvgTypeRead(draft: WizardDraft, patch: (p: DraftPatch) => void): void {
  useEffect(() => {
    if (!draft.designSvg || draft.svgTypeRead) return;
    let stale = false;
    void readSvgType(draft, document).then((read) => {
      if (stale) return;
      // New artwork for a saved graphic that has no such buttons is offered them, never given them.
      const settled = savedOverRunsNothing(draft.name) ? read.map((r) => ({ ...r, sure: false })) : read;
      patch(svgTypeReadPatch(draft, settled));
    });
    return () => {
      stale = true;
    };
    // The callback is the shell's patch of this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
}

/** What the shell holds for an imported drawing on every step: its type, and Finish's clock question. */
export function useSvgImport(draft: WizardDraft, patch: (p: DraftPatch) => void): ReturnType<typeof useSvgClockFold> {
  useSvgTypeRead(draft, patch);
  return useSvgClockFold(draft, patch);
}
