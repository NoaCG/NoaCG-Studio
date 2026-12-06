// THE STUDIO SVG DROP'S DEFAULTS, as one pure function: what the mapping step would build from a
// dropped SVG if nobody touched it. The `noacg` CLI's `scaffold --svg` (src/bridge) calls exactly
// this, so a graphic made from the command line is the studio's own default by construction,
// never a second copy of its rules (interaction spec AC-13, "the same from the CLI").
//
// Its own file, beside the index rather than through it, because the index also carries the
// step components and the bridge page must not load React to answer a scaffold
// (`.dependency-cruiser.cjs`, the bridge -> wizard/import edge names this file alone).
//
// What it cannot carry is what the mapping step measures or asks: a lower third's measured
// growth (proposeBannerGrowth needs layout) and any answer an author gives by hand.

import { SVG_CANDIDATE_ATTR, type SvgImportResult } from '../../../assets/svgImport';
import { svgMarkupWithAreas } from '../../../assets/svgAreas';
import type { DesignSvg } from '../../../model/wizard';
import { rolesOf } from '../../../templates/behaviours/recipe';
export { graphicNameFromFile } from './draft';
import { behaviourBindingGaps, svgBehaviourTextLayers, svgDesignOptions, svgDraftFromImport, svgFillInventory } from './draft';
import { artworkInk, fillGap, namesThatFill, pickersOf, proposeFill, recipeIdOf, withFill, type FillLayer, type FillPick } from './fieldAutoMap';
import { measureBoxes, measureLayers } from './stageMeasure';

/** The DesignSvg the studio builds from this import by default, for a frame of this size. */
export function svgDefaultDesign(result: SvgImportResult, resolution: { width: number; height: number }): DesignSvg | undefined {
  const patch = svgDraftFromImport(result, { resolution, previous: { name: '', designSvg: null } });
  return svgDesignOptions({ ...patch, designKeepBakedText: false });
}

// ── THE MAPPING, SAID OUT LOUD FOR AN AGENT (https://github.com/NoaCG/NoaCG-Studio/issues/768) ──
// The step shows three things beside its pickers: the name that would fill an empty box, the count
// of what did not match, and one press that fills the rest with a reason per pick. An agent driving
// `noacg scaffold --svg` sees no pickers, so the same three come back as data, read off the same
// functions (fieldAutoMap.ts) over the same inventory (draft.ts `svgFillInventory`), measured on
// the same kind of render: the sanitized artwork laid out off screen at its own width.

/** One box of the mapping step, as the agent reads it. */
export interface SvgMappingBox {
  /** The role's own label (`Selected`, `Bar`) and its row key (`A`, `2`) where it has rows. */
  role: string;
  row?: string;
  /** The layer bound to it, by its name in the file, or null when the box is empty. */
  layer: string | null;
  /** For an empty box: the layer name that would fill it on the next import. */
  nameIt?: string;
  /** For a box `fill` filled: why that layer. */
  filledBecause?: string;
}

export interface SvgMapping {
  /** The behaviour the built graphic runs (`quiz`, `vote`, `score`), or null for plain artwork. */
  behaviour: string | null;
  /** Names that proposed a behaviour the graphic could not take yet: what it still needs (the
   *  step's "Still to say"). The graphic is built as plain artwork until those are named. */
  proposed?: { behaviour: string; needs: string[] };
  boxes: SvgMappingBox[];
  /** Before any fill: the empty boxes, and the unused layers that could fill them (`fillGap`). */
  empty: number;
  spare: number;
  /** How many boxes `fill` filled; absent when no fill was asked. */
  filled?: number;
}

/** The step's own measuring stage, off screen at the artwork's width; removed by the caller. */
function measuringStage(doc: Document, markup: string, width: number): HTMLElement {
  const host = doc.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:absolute;left:-20000px;top:0;width:1px;height:1px;overflow:hidden;pointer-events:none';
  // mapSvgFields.css's two rules the measurement depends on: the artwork at the stage's width, and
  // every hiding lifted while `data-reveal` is on (stageMeasure.ts sets it for one read).
  const style = doc.createElement('style');
  style.textContent =
    '.map-svg-stage svg{display:block;width:100%;height:auto}' +
    '.map-svg-stage[data-reveal] svg *{display:inline!important;visibility:visible!important}';
  const stage = doc.createElement('div');
  stage.className = 'map-svg-stage';
  stage.style.width = `${width}px`;
  // Our own sanitizer's output (assets/svgImport.ts), as the step renders it.
  stage.innerHTML = markup;
  host.append(style, stage);
  doc.body.append(host);
  return stage;
}

/**
 * The studio's default for this import, plus the mapping as data. With `fill`, the empty boxes are
 * filled exactly as the step's "Fill them in" press fills them, before the design is built.
 * Measuring needs a laid-out document (the bridge page has one); without one the mapping is the
 * names' alone and `fill` can only use them.
 */
export async function svgDefaultImport(
  result: SvgImportResult,
  resolution: { width: number; height: number },
  opts: { fill?: boolean; doc?: Document } = {},
): Promise<{ design: DesignSvg | undefined; mapping: SvgMapping }> {
  const patch = svgDraftFromImport(result, { resolution, previous: { name: '', designSvg: null } });
  const draft = { ...patch, designKeepBakedText: false };
  let behaviour = draft.svgBehaviour;
  if (!behaviour || !draft.designSvg) {
    return { design: svgDesignOptions(draft), mapping: { behaviour: null, boxes: [], empty: 0, spare: 0 } };
  }
  const svg = draft.designSvg;
  const recipeId = recipeIdOf(behaviour);
  const roles = rolesOf(recipeId);
  const inv = svgFillInventory(draft, svgBehaviourTextLayers(draft));
  const doc = opts.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const stage = doc?.body ? measuringStage(doc, svgMarkupWithAreas(svg.markup, draft.svgAreas, SVG_CANDIDATE_ATTR), svg.width) : null;
  let picks: FillPick[] = [];
  let gap: { empty: number; spare: number };
  try {
    // A face the artwork's own stylesheet declares starts loading once the stage is in the page;
    // the step measures again when a font lands, so this measures once they have.
    if (stage) await doc?.fonts?.ready;
    // The plate rule's ink is read off every layer the step measures (MapSvgFieldsStep `layerBoxes`).
    const everyId = [...new Set([...svg.groups, ...svg.shapes, ...svg.candidates, ...svg.images, ...svg.outlines].map((c) => c.id))];
    const ink = stage ? artworkInk([...measureBoxes(stage, everyId).values()]) : null;
    const measured = stage
      ? measureLayers(stage, [...inv.text, ...inv.drawn].map((l) => l.id))
      : new Map<string, Pick<FillLayer, 'box' | 'color'>>();
    const withGeometry = (l: FillLayer): FillLayer => ({ ...l, ...(measured.get(l.id) ?? {}) });
    const text = inv.text.map(withGeometry);
    const drawn = inv.drawn.map(withGeometry);
    gap = fillGap(recipeId, inv.pickers, text, drawn, inv.taken, ink);
    if (opts.fill) {
      picks = proposeFill(recipeId, inv.pickers, text, drawn, inv.taken, ink);
      if (picks.length > 0) behaviour = withFill(behaviour, picks, inv.text);
    }
  } finally {
    stage?.parentElement?.remove();
  }
  // Every layer by its name in the file, not only the fill's pools: a box may hold any of them.
  const labelOf = new Map([...svg.candidates, ...svg.groups, ...svg.shapes, ...svg.images, ...svg.outlines].map((l) => [l.id, l.label]));
  const boxes: SvgMappingBox[] = pickersOf(behaviour, inv.text)
    .filter((p) => recipeId !== 'credits' || p.role !== 'box')
    .filter((p) => !roles.find((r) => r.id === p.role)?.countdown)
    .map((p) => {
      const role = roles.find((r) => r.id === p.role)?.label ?? p.role;
      const pick = picks.find((k) => k.role === p.role && k.key === p.key);
      const hint = p.value ? null : namesThatFill(recipeId, p.role, p.key)[0];
      return {
        role,
        ...(p.key ? { row: p.key } : {}),
        layer: p.value ? (labelOf.get(p.value) ?? p.value) : null,
        ...(hint ? { nameIt: hint } : {}),
        ...(pick ? { filledBecause: pick.reason } : {}),
      };
    });
  const built = { ...draft, svgBehaviour: behaviour };
  const design = svgDesignOptions(built);
  // A behaviour with a gap is dropped at build (`svgBehaviourOption`), so the graphic is plain
  // artwork; say what it still needs rather than describe a quiz that is not there.
  const needs = behaviourBindingGaps(built);
  return {
    design,
    mapping: {
      behaviour: needs.length > 0 ? null : recipeId,
      ...(needs.length > 0 ? { proposed: { behaviour: recipeId, needs } } : {}),
      boxes,
      ...gap,
      ...(opts.fill ? { filled: picks.length } : {}),
    },
  };
}
