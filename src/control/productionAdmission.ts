import { addGraphicToShow, loadShows } from '../model/shows';
import type { SpxTemplate } from '../model/types';
import { validateProductionTemplate } from '../validation/productionGate';

/** Drafts can be saved in the library. Admission to an operational production uses its air gate.
 *  `refused`: the graphic failed that gate, so nothing was written and storage had no part in it. */
export function addReadyGraphicToShow(showId: string, template: SpxTemplate, options?: { graphicId?: string | null; into?: string; layer?: number }) {
  const gate = validateProductionTemplate(template);
  if (!gate.ok) return { shows: loadShows(), cueId: null, refused: true, error: `${template.name}: ${gate.errors.map(e => e.message).join(' ')} Fix the graphic in the editor before adding it to the rundown.` };
  return { ...addGraphicToShow(showId, template, options), refused: false };
}
