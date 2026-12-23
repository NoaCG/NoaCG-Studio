// THE STUDIO SVG DROP'S DEFAULTS: what the mapping step would build from a dropped SVG if nobody
// touched it, or if the only touch was its Fill them in press. The `noacg` CLI's `scaffold --svg`
// (src/bridge) calls exactly this, so a graphic made from the command line is the studio's own
// default by construction, never a second copy of its rules (interaction spec AC-13, "the same
// from the CLI").
//
// Its own file, beside the index rather than through it, because the index also carries the
// step components and the bridge page must not load React to answer a scaffold
// (`.dependency-cruiser.cjs`, the bridge -> wizard/import edge names this file alone).
//
// What it cannot carry is any answer an author gives by hand.

import { SVG_CANDIDATE_ATTR, type SvgImportResult } from '../../../assets/svgImport';
import { svgMarkupWithAreas } from '../../../assets/svgAreas';
import type { DesignSvg } from '../../../model/wizard';
import { rolesOf } from '../../../templates/behaviours/recipe';
export { graphicNameFromFile } from './draft';
import type { SvgBehaviourDraft, SvgImportDraft } from './draft';
import { armTimerClock, behaviourBindingGaps, disarmTimerClock, emptyBehaviourOf, svgBehaviourTextLayers, svgDesignOptions, svgDraftFromImport, svgFillInventory, svgTypeReadPatch } from './draft';
import { artworkInk, fillGap, namesThatFill, proposeFill, recipeIdOf, withFill, type FillLayer, type FillPick } from './fieldAutoMap';
import { creditsListLayer, measureBoxes, measureLayers, panelsHoldingText, proposeStretch, readsAsStyledList, readStageType } from './stageMeasure';
import { fillFromReading, type TypeReading } from './typeReading';
import { creditsPreview } from '../../../templates/importedDesign/creditsRoll';
import { recipeById } from '../../../templates/behaviours/registry';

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
  /** Where the type came from: the layer names, what the drawing says and shows
   *  (typeReading.ts), or the caller. Absent for plain artwork. */
  from?: 'names' | 'drawing' | 'told';
  /** Types the drawing may be, where nothing settled it; `as` answers. */
  looksLike?: string[];
  /** Before any fill: the empty boxes, and the unused layers that could fill them (`fillGap`). */
  empty: number;
  spare: number;
  /** How many boxes `fill` filled; absent when no fill was asked. */
  filled?: number;
}

/** A type an import can be told it is: any recipe that is a whole graphic, or `none`. */
export function isSvgType(id: string): boolean {
  const recipe = recipeById(id);
  return id === 'none' || (!!recipe && !recipe.instanced && id !== 'clock');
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

/** Load every face the stage's text names, for the characters it draws, and wait for the rest. */
async function stageFontsLoaded(doc: Document, stage: HTMLElement): Promise<void> {
  const view = doc.defaultView;
  const asks = new Set<string>();
  for (const t of stage.querySelectorAll('text, tspan')) {
    const cs = view?.getComputedStyle(t);
    if (cs) asks.add(`${cs.fontStyle} ${cs.fontWeight} 16px ${cs.fontFamily}`);
  }
  const chars = stage.textContent ?? '';
  // A family nothing declares resolves to no faces, and a face that fails to load (or a name the
  // font shorthand refuses) measures in its fallback exactly as the step would: none stops the import.
  await Promise.all([...asks].map((font) => Promise.resolve().then(() => doc.fonts.load(font, chars || undefined)).catch(() => [])));
  await doc.fonts.ready;
}

/** The ticked text layers' ids: what the drawing is read by. */
const onIds = (draft: SvgImportDraft) => draft.svgFields.filter((f) => f.on).map((f) => f.candidateId);

/** What a dropped drawing reads as (typeReading.ts), measured off screen once its faces are in. */
export async function readSvgType(draft: SvgImportDraft, doc: Document): Promise<TypeReading[]> {
  const svg = draft.designSvg;
  if (!svg) return [];
  const stage = measuringStage(doc, svgMarkupWithAreas(svg.markup, draft.svgAreas, SVG_CANDIDATE_ATTR), svg.width);
  try {
    await stageFontsLoaded(doc, stage);
    return readStageType(stage, svg, onIds(draft));
  } finally {
    stage.parentElement?.remove();
  }
}

/** The type an import was told it is. The names' own boxes stand, the drawing's reading fills what
 *  they left empty, and what neither says stays empty to fill or name. */
function toldBehaviour(as: string, named: SvgBehaviourDraft | null, read: TypeReading[], stage: HTMLElement | null, svg: SvgImportResult, on: string[]): SvgBehaviourDraft | null {
  if (as === 'none') return null;
  const seen = read.find((r) => r.recipe === as)?.behaviour;
  if (named && recipeIdOf(named) === as) return (seen && fillFromReading(named, seen)) || named;
  const told = seen ?? emptyBehaviourOf(as);
  if (told.kind !== 'recipe' || as !== 'credits') return told;
  // Credits start from their list, in the styling the drawing gives it, as the step's own pick does.
  const root = stage?.querySelector('svg');
  const ids = svg.candidates.map((c) => c.id);
  const credits = creditsListLayer(root, ids, on);
  if (!credits) return told;
  const list = root ? creditsPreview(root, ids, credits) : null;
  return {
    ...told,
    fields: { credits },
    ...(list && readsAsStyledList(list)
      ? { creditsFor: credits, credits: { v: 1, layout: list.layout, playback: 'roll', anchors: list.anchors, ...(list.title ? { title: list.title } : {}) } }
      : {}),
  };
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
  opts: { fill?: boolean; doc?: Document; as?: string } = {},
): Promise<{ design: DesignSvg | undefined; mapping: SvgMapping }> {
  const patch = svgDraftFromImport(result, { resolution, previous: { name: '', designSvg: null } });
  let draft = { ...patch, designKeepBakedText: false };
  if (!draft.designSvg) return { design: svgDesignOptions(draft), mapping: { behaviour: null, boxes: [], empty: 0, spare: 0 } };
  const svg = draft.designSvg;
  const doc = opts.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const stage = doc?.body ? measuringStage(doc, svgMarkupWithAreas(svg.markup, draft.svgAreas, SVG_CANDIDATE_ATTR), svg.width) : null;
  let behaviour = draft.svgBehaviour;
  let recipeId = '';
  let from: SvgMapping['from'];
  let looksLike: string[] = [];
  let inv: ReturnType<typeof svgFillInventory>;
  let picks: FillPick[] = [];
  let gap: { empty: number; spare: number };
  try {
    // The step measures again whenever a face its text names lands, so its final answer is the
    // one in those faces. Here there is one measurement, so every face the stage's text asks for
    // is loaded first: a bundled face the page declares (styles/bundled-faces.css, on the bridge
    // page too) or one the artwork's own stylesheet declares. `fonts.ready` alone can settle
    // before the first layout has asked for anything (#3023).
    if (stage && doc?.fonts) await stageFontsLoaded(doc, stage);
    const named = behaviour;
    const read = stage ? readStageType(stage, svg, onIds(draft)) : [];
    if (opts.as) {
      // TOLD ITS TYPE: whoever made the artwork knows it, so nothing is guessed.
      behaviour = toldBehaviour(opts.as, named, read, stage, svg, onIds(draft));
      const rows = disarmTimerClock(draft.svgFields);
      draft = { ...draft, svgBehaviour: behaviour, svgFields: armTimerClock(rows, behaviour) };
      from = 'told';
    } else {
      // The mapping step's own first look at the drawing, by its own rule.
      draft = { ...draft, ...svgTypeReadPatch(draft, read) };
      behaviour = draft.svgBehaviour;
      looksLike = (draft.svgTypeRead?.offers ?? []).map((o) => o.recipe);
      if (behaviour) from = behaviour === named ? 'names' : 'drawing';
    }
    // The step's measured answer for a value longer or shorter than the drawing's.
    if (stage) {
      const on = onIds(draft);
      draft = { ...draft, svgStretch: proposeStretch(stage, svg, on, panelsHoldingText(stage, svg, on, []), !!behaviour) };
    }
    if (!behaviour) {
      return {
        design: svgDesignOptions(draft),
        mapping: { behaviour: null, boxes: [], empty: 0, spare: 0, ...(from ? { from } : {}), ...(looksLike.length > 0 ? { looksLike } : {}) },
      };
    }
    recipeId = recipeIdOf(behaviour);
    inv = svgFillInventory(draft, svgBehaviourTextLayers(draft));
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
  const roles = rolesOf(recipeId);
  // Every layer by its name in the file, not only the fill's pools: a box may hold any of them.
  const labelOf = new Map([...svg.candidates, ...svg.groups, ...svg.shapes, ...svg.images, ...svg.outlines].map((l) => [l.id, l.label]));
  // The step's boxes as the fill left them: a box keeps its own value, an empty one takes its pick.
  const boxes: SvgMappingBox[] = inv.pickers
    .filter((p) => !roles.find((r) => r.id === p.role)?.countdown)
    .map((p) => {
      const role = roles.find((r) => r.id === p.role)?.label ?? p.role;
      const pick = p.value ? undefined : picks.find((k) => k.role === p.role && k.key === p.key);
      const value = p.value || pick?.candidateId;
      const hint = value ? null : namesThatFill(recipeId, p.role, p.key)[0];
      return {
        role,
        ...(p.key ? { row: p.key } : {}),
        layer: value ? (labelOf.get(value) ?? value) : null,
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
      ...(from ? { from } : {}),
      ...(looksLike.length > 0 ? { looksLike } : {}),
      ...(opts.fill ? { filled: picks.length } : {}),
    },
  };
}
