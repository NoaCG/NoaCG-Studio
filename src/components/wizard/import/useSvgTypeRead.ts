import { useEffect } from 'react';
import type { SvgImportDraft } from './draft';
import { svgTypeReadPatch } from './draft';
import { readSvgType } from './svgDefault';

/**
 * THE TYPE READ OFF THE DRAWING (typeReading.ts), once per artwork, where the layer names did not
 * give it. Held by the shell rather than the Fields step, because the author may go from the drop
 * straight to Finish. Any answer about the type before it lands is the author's and ends it.
 */
export function useSvgTypeRead(draft: SvgImportDraft, patch: (p: ReturnType<typeof svgTypeReadPatch>) => void): void {
  useEffect(() => {
    if (!draft.designSvg || draft.svgTypeRead) return;
    let stale = false;
    void readSvgType(draft, document).then((read) => {
      if (!stale) patch(svgTypeReadPatch(draft, read));
    });
    return () => {
      stale = true;
    };
    // The callback is the shell's patch of this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
}
