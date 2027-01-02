// THE BRIDGE API - the platform's own functions, composed for a headless driver.
//
// `/bridge` (bridge.html + main.ts) exposes this module on `window.noacgBridge` so the `noacg`
// CLI and MCP server (docs/AGENT_CLI.md) can drive it through Playwright's `page.evaluate`:
// scaffold a graphic from a type, validate + bench one, compose the document the CLI screenshots,
// read and write the dual graphic package, derive the operator surface, mint the library record.
// Everything here is the code the studio itself runs - the type registry, `publishGate`, the
// runtime bench, `composeDocument`, the exporters, the importer, the control generator - so an
// external agent is validated by the deployment it will save into, never by a copy. The page
// holds no account and no key; it answers questions about bytes it was handed. `overlayPackage`
// alone writes to the browser's store, for the length of one export: the CLI's own throwaway one.
//
// PROTOCOL: `hello()` reports `{channel, v}` - the player-host idiom (one spec module, a numeric
// version on the wire, additive fields never bump, a breaking change bumps). A CLI refuses a `v`
// it does not speak with an upgrade message rather than half-working - the pack format's posture,
// because a human can act on it.

import { contentHash } from '../model/contentHash';
import JSZip from 'jszip';
import { liftEmbeddedMediaToKeep } from '../assets/embeddedMedia';
import { parseAnimData } from '../blocks/animData';
import { spxSteps } from '../blocks/animMachine';
import { buttonLabel } from '../blocks/controlLabels';
import { animationBreach } from '../blocks/animationRegion';
import { publishGate } from '../validation/publishGate';
import { continueEvents, eventButtons, fieldDescriptors, machineStateGroups, type ControlButton } from '../control/controlModel';
import { deliveredSheetCues, type GraphicSheet } from '../control/sheetCues';
import { orderRuleProblems } from '../control/listOrder';
import { linkedFields, withListShapes } from '../control/listShapes';
import { listColumns } from '../control/listTable';
import { livePanel, type LivePanel } from '../control/livePanel';
import { ografContract } from '../control/ografContract';
import { interactionFit, type InteractionFit } from '../control/interactionFit';
import { adjustableLine, styleContractUnpainted } from '../control/cueStyle';
import { buildGraphicPackage } from '../export/noacgPackage';
import { componentEdited, componentPath, readOgrafPackage, type OgrafPackageRead, type PackageFiles } from '../export/targets/ografImport';
import type { FieldDescriptor } from '../model/fieldModel';
import { newGraphicDoc, type GraphicDocBase, type GraphicOrigin } from '../model/graphicDoc';
import { FONTS, fontFaceCss, fontStack } from '../model/fonts';
import { importZipTemplate, type ImportedTemplateResult } from '../model/importTemplate';
import { definitionUnreadable, replaceDefinitionInHtml } from '../model/spxDefinition';
import { SHOW_ROW_KINDS } from '../model/deliveredCues';
import { checkGraphicSheet, graphicDataSheet, graphicDataSheetFile, type CheckedSheet, type GraphicDataSheet } from '../control/dataSheet';
import { sheetFields } from '../control/deliveredSheets';
import type { SpxTemplate } from '../model/types';
import { PALETTES, paletteById, type WizardOptions, type Zone9 } from '../model/wizard';
import { installPack, packGraphicEntry, parsePack, realizePack, type PackGraphicFile } from '../packs/graphicsPack';
import { hydrateDurableStore } from '../model/durableStore';
import { deleteGraphics } from '../model/library';
import { deleteShow, type Show } from '../model/shows';
import { composeDocument } from '../preview/composeDocument';
import { ANIMATION_MARK_OPEN } from '../templates/lowerThirds/animPresets';
import { convertToDataRegion } from '../templates/shared/standard';
import { typeFieldsToSpx, variantFromType, variantsFromType, type GraphicType } from '../templates/types/graphicType';
import { designValueOptions, nameTemplate } from '../templates/types/recipeTemplate';
import { hasNeutralDesign, neutralDesignFor, neutralSpineFor, type NeutralFieldSpec } from '../templates/types/neutralDesign';
import { engineHeadline, engineReports, scanPackagedEngineSupport, type EngineReport } from '../validation/engineSupport';
import { readinessRows, unclaimedFindings, type ReadinessRow } from '../validation/readiness';
import { benchTemplateRuntime, mergeResults } from '../validation/runtimeBench';
import { measureTextRoom, textRoomLine, textRoomWarnings, type TextRoom } from '../validation/textRoom';
import { defaultData, stressData } from '../validation/stressValues';
import { typeFloorFor } from '../validation/typeFloor';
import { unshippedFontNotes, unshippedFontWarnings } from '../validation/shippedFonts';
import type { ValidationIssue, ValidationResult } from '../validation/validateTemplate';
import { twoControlFindings } from './twoControls';
import { hostTagFor, ografHostDocument, type OgrafHostOptions } from '../control/ografHost';
import { checkPack, checkPackRequests, type PackCandidate, type PackFinding } from '../community/packChecks';

export const BRIDGE_CHANNEL = 'noacg-bridge' as const;
/** Bump on a BREAKING change to any function below; additive fields never bump. */
export const BRIDGE_V = 1 as const;

export interface BridgeHello {
  channel: typeof BRIDGE_CHANNEL;
  v: typeof BRIDGE_V;
  /** The deployment's commit marker (dist/version.json), null on a dev server. */
  app: { commit: string; ref: string } | null;
  origin: string;
}

export async function hello(): Promise<BridgeHello> {
  let app: BridgeHello['app'] = null;
  try {
    const res = await fetch('/version.json', { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as { commit?: unknown; ref?: unknown };
      if (typeof json.commit === 'string') app = { commit: json.commit, ref: typeof json.ref === 'string' ? json.ref : '' };
    }
  } catch {
    /* a dev server has no version.json - honest null */
  }
  return { channel: BRIDGE_CHANNEL, v: BRIDGE_V, app, origin: location.origin };
}

// ── Types ────────────────────────────────────────────────────────────────────

export interface BridgeTypeSummary {
  id: string;
  name: string;
  description: string;
  category: string;
  prefix: string;
  fields: Array<{ key: string; label: string; kind: string; value: string; role: string; ftype: string; options?: Array<{ label: string; value: string }> }>;
  /** The operator events the type's machine carries (its buttons), with declared labels. */
  events: Array<{
    event: string;
    label: string;
    section?: string;
    payload?: string[];
    adjust?: Record<string, number>;
    min?: Record<string, number>;
    set?: Record<string, string>;
    add?: Record<string, string>;
    remove?: Record<string, string>;
  }>;
  designs: Array<{ id: string; name: string; description: string; styleTag: string }>;
  /** Whether `scaffold({type, design:'neutral'})` is available for this type. */
  neutral: boolean;
  capabilities: { maxLines: number; logo: string; defaultZone: string; defaultSteps: boolean };
}

/** Operator events named anywhere in the type's machine declaration. */
function declaredEvents(machine: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(machine)) machine.forEach((m) => declaredEvents(m, out));
  else if (machine && typeof machine === 'object') {
    const m = machine as Record<string, unknown>;
    if (m.trigger === 'operator' && typeof m.event === 'string') out.add(m.event);
    Object.values(m).forEach((v) => declaredEvents(v, out));
  }
  return out;
}

function summarize(type: GraphicType): BridgeTypeSummary {
  const spx = typeFieldsToSpx(type.fields);
  const declared = new Map(type.controls.map((c) => [c.event, c]));
  const events = [...declaredEvents(type.machine)].map((event) => {
    const c = declared.get(event);
    return {
      event,
      label: buttonLabel(c?.label, event),
      ...(c?.section ? { section: c.section } : {}),
      ...(c?.payload?.length ? { payload: c.payload } : {}),
      ...(c?.adjust && Object.keys(c.adjust).length ? { adjust: c.adjust } : {}),
      ...(c?.min && Object.keys(c.min).length ? { min: c.min } : {}),
      ...(c?.set && Object.keys(c.set).length ? { set: c.set } : {}),
      ...(c?.add && Object.keys(c.add).length ? { add: c.add } : {}),
      ...(c?.remove && Object.keys(c.remove).length ? { remove: c.remove } : {}),
    };
  });
  return {
    id: type.id,
    name: type.name,
    description: type.description,
    category: type.structure.category,
    prefix: type.structure.prefix,
    fields: type.fields.map((f, i) => ({
      key: f.key,
      label: f.label,
      kind: f.kind,
      value: f.value,
      role: f.role,
      ftype: spx[i].ftype,
      ...(f.options ? { options: f.options.map((o) => ({ label: o.label, value: String(o.value) })) } : {}),
    })),
    events,
    designs: type.designs.map((d) => ({ id: d.id, name: d.name, description: d.description, styleTag: d.styleTag })),
    neutral: hasNeutralDesign(type),
    capabilities: {
      maxLines: type.capabilities.maxLines,
      logo: type.capabilities.logo,
      defaultZone: type.capabilities.defaultZone,
      defaultSteps: !!type.capabilities.defaultSteps,
    },
  };
}

/**
 * The type registry, kept out of the page's first payload. It imports every registered type and
 * with it every one of their designs - megabytes the page used to download before it could say
 * it was ready. main.ts starts this load right after ready, so a scaffold rarely waits for it
 * and a page kept warm across a deploy already holds it. Over `page.evaluate` an async function
 * answers exactly as a synchronous one did.
 */
export const loadTypeRegistry = () => import('../templates/types/registry');

export async function types(): Promise<BridgeTypeSummary[]> {
  const { TYPES } = await loadTypeRegistry();
  return TYPES.map(summarize);
}

// ── Fonts ────────────────────────────────────────────────────────────────────

/** One bundled face, as `noacg fonts` lists it. */
export interface BridgeFontSummary {
  /** The id `scaffold --font` takes. */
  id: string;
  family: string;
  weights: [number, number];
  /** Whether its digits hold one width, so live numbers can be set in it (model/fonts.ts). */
  tabularFigures: boolean;
  /** The bundled face its live numbers are set in when its own digits cannot hold a width. */
  numericFallbackId?: string;
  blurb: string;
  /** The `font-family` value to paint with. */
  stack: string;
  /** The @font-face rules a hand-written template.css needs to ship it: validate does not add
   *  them, and the export ships the bytes only for a face its CSS references. */
  css: string;
}

/** The faces this deployment bundles and ships with every export that references them. */
export function fonts(): BridgeFontSummary[] {
  return FONTS.map((f) => ({
    id: f.id,
    family: f.family,
    weights: f.weights,
    tabularFigures: f.tabularFigures,
    ...(f.numericFallbackId ? { numericFallbackId: f.numericFallbackId } : {}),
    blurb: f.blurb,
    stack: fontStack(f),
    css: fontFaceCss(f),
  }));
}

// ── Scaffold ─────────────────────────────────────────────────────────────────

/** Style knobs a scaffold may take - every one optional, every one a plain default otherwise. */
export interface ScaffoldStyle {
  /** A catalog palette id (model/wizard.ts PALETTES). */
  palette?: string;
  fontId?: string;
  zone?: Zone9;
  sizeScale?: number;
  typeScale?: number;
  resolution?: { width: number; height: number };
  fps?: number;
}

export type ScaffoldRequest =
  | {
      /** A registered graphic type id (`types()`). */
      type: string;
      /** A design id of that type, or `'neutral'` for the unstyled spine. Default: the first design. */
      design?: string;
      name?: string;
      /** Starting values by the type's LOGICAL field keys (lines and content alike). */
      values?: Record<string, string>;
      style?: ScaffoldStyle;
    }
  | {
      /** A typeless graphic: the fields it needs, nothing else. */
      fields: NeutralFieldSpec[];
      name?: string;
      style?: ScaffoldStyle;
    }
  | {
      /** SVG artwork: imported as the studio imports it, its layer names deciding the fields
       *  and any behaviour (docs/SVG_AUTHORING.md). */
      svg: string;
      /** The file's own name (`quiz-board.svg`): the graphic is named after it, as the studio
       *  names a dropped file, unless `name` says otherwise. */
      fileName?: string;
      /** Fill the empty behaviour boxes as the mapping step's "Fill them in" does (#768). */
      fill?: boolean;
      /** The type the artwork is (a recipe id, or `none`), where the caller knows it. */
      as?: string;
      name?: string;
      style?: ScaffoldStyle;
    };

/** The SVG mapping as data (components/wizard/import/svgDefault.ts `SvgMapping`), named through a
 *  type query because the bridge reaches that door only by a dynamic import. */
export type SvgMapping = Awaited<ReturnType<typeof import('../components/wizard/import/svgDefault').svgDefaultImport>>['mapping'];

export interface ScaffoldResult {
  template: SpxTemplate;
  /** What the scaffold brought and what the author must keep - teaching notes, not rules. */
  notes: string[];
  /** SVG only: the mapping step's boxes as data - what each is bound to, the name that would
   *  fill an empty one, and why a filled one was filled. */
  mapping?: SvgMapping;
}

/** An id the caller named, or a refusal that lists the real ones: the wizard's own lookups answer an
 *  unknown id with their first entry, which reads as if the choice had been taken. */
function known(what: string, id: string, all: readonly { id: string }[]): string {
  if (all.some((x) => x.id === id)) return id;
  throw new Error(`"${id}" is not a ${what}. Use one of: ${all.map((x) => x.id).join(', ')}.`);
}

function styleOptions(style: ScaffoldStyle | undefined): WizardOptions {
  if (!style) return {};
  const o: WizardOptions = {};
  if (style.palette) o.palette = paletteById(known('palette', style.palette, PALETTES));
  if (style.fontId) o.fontId = known('font', style.fontId, FONTS);
  if (style.zone) o.zone = style.zone;
  if (style.sizeScale) o.sizeScale = style.sizeScale;
  if (style.typeScale) o.typeScale = style.typeScale;
  if (style.resolution) o.resolution = { ...style.resolution, label: `${style.resolution.width}×${style.resolution.height}` };
  if (style.fps) o.fps = style.fps;
  return o;
}

export async function scaffold(req: ScaffoldRequest): Promise<ScaffoldResult> {
  if ('svg' in req) {
    // The studio SVG drop's own default (components/wizard/import/svgDefault.ts), not a copy of it.
    const [{ importSvgMarkup }, { shrinkSvgPictures, describePictureShrink }, { svgDefaultImport, graphicNameFromFile, isSvgType }, { IMPORTED_SVG }, { BEHAVIOUR_RECIPES }] = await Promise.all([
      import('../assets/svgImport'),
      import('../assets/svgPictureShrink'),
      import('../components/wizard/import/svgDefault'),
      import('../templates/importedDesign/svg'),
      import('../templates/behaviours/registry'),
    ]);
    if (req.as && !isSvgType(req.as)) {
      throw new Error(`"${req.as}" is not a type an SVG can be. Use one of: none, ${BEHAVIOUR_RECIPES.map((r) => r.id).filter(isSvgType).join(', ')}.`);
    }
    const options = styleOptions(req.style);
    const imported = importSvgMarkup(req.svg);
    // An upright drawing in the shape of a phone is made for an upright picture.
    if (!options.resolution && imported.width >= 720 && Math.abs((imported.width * 16) / (imported.height * 9) - 1) < 0.005) {
      options.resolution = { width: 1080, height: 1920, label: '1080×1920' };
    }
    const pictures = await shrinkSvgPictures(imported.markup);
    const { design: designSvg, mapping } = await svgDefaultImport(
      { ...imported, markup: pictures.markup },
      options.resolution ?? { width: 1920, height: 1080 },
      { fill: req.fill, as: req.as },
    );
    const template = IMPORTED_SVG.create({ ...options, designSvg });
    const empty = mapping.boxes.filter((b) => !b.layer);
    // The importer offers `static:` text too, and no text that is hidden or unused. The words in a
    // `choice:` are switched by its dropdown. `noacg scaffold` reads the words "no text layers" in this
    // note to leave out its "never redraw the artwork".
    const textless = !mapping.behaviour && imported.candidates.length === 0 && !template.fields.some((f) => f.ftype === 'dropdown');
    const notes = [
      'Imported as the studio imports a dropped SVG by default: the layer names, then the drawing itself, decide the fields and any behaviour (https://noacg.studio/docs#svg-layers).',
      mapping.behaviour
        ? `${mapping.from === 'told' ? 'As you said, this is' : mapping.from === 'drawing' ? 'What the drawing says and how it is laid out made this' : 'Your layer names made this'} a "${mapping.behaviour}" graphic: the layers it writes are not operator fields.${mapping.from === 'drawing' ? ' It starts with its own fields, so words and figures drawn there are empty until they are filled in. If it is something else, scaffold again with --as; `--as none` keeps everything as drawn.' : ''}`
        : mapping.proposed
          ? `${mapping.from === 'told' ? 'You said this is' : 'Your layer names point at'} a "${mapping.proposed.behaviour}" graphic, but it still needs ${mapping.proposed.needs.join(', ')}. Until those layers are named it is plain artwork whose text layers are operator fields.`
          : 'Plain artwork: its text layers are operator fields.',
      ...(mapping.looksLike
        ? [`It may be ${mapping.looksLike.map((id) => `"${id}"`).join(' or ')}. If so, scaffold again into a new folder with --as ${mapping.looksLike[0]}.`]
        : []),
      `Operator fields: ${template.fields.map((f) => f.title).join(', ') || 'none'}.`,
      ...(textless
        ? ['Nobody can change a word in this graphic: the SVG has no text layers. If it shows words, they are shapes or part of a picture, unless a note below says otherwise. Shapes: in a copy of the SVG, replace only those with <text> layers that say the same in the same place, and scaffold it into a new folder. A picture: rebuild the graphic from it, each text a field.']
        : []),
      ...imported.notices,
      ...(mapping.filled !== undefined
        ? [mapping.filled > 0 ? `Filled ${mapping.filled} empty ${mapping.filled === 1 ? 'box' : 'boxes'} from where each layer sits; check each reason below.` : 'Nothing filled: no unused layer sits where an empty box needs it.']
        : []),
      ...(empty.length > 0 && mapping.behaviour
        ? [
            `${empty.length} ${empty.length === 1 ? 'box has' : 'boxes have'} no layer: the graphic works, with NoaCG's own look for an undrawn moment. ` +
              (mapping.spare > 0 && mapping.filled === undefined
                ? `The file has ${mapping.spare} unused ${mapping.spare === 1 ? 'layer' : 'layers'} that could fill them: rename them as below and scaffold again into a new folder, or scaffold again with --fill and check what it chose.`
                : 'To use your own drawing for one, name a layer as below and scaffold again into a new folder.'),
          ]
        : []),
      ...(pictures.note ? [`${describePictureShrink(pictures.note)}.`] : []),
      ...unshippedFontNotes(template),
      'What the studio asks by hand (a lower third\'s measured growth, picked pictures, outlined text) is not applied; to change the drawing, change the SVG and scaffold again.',
    ];
    const name = req.name || graphicNameFromFile(req.fileName ?? '');
    return { template: name ? nameTemplate(template, name) : template, notes, mapping };
  }
  if ('fields' in req) {
    const template = neutralSpineFor(req.fields, { ...styleOptions(req.style), name: req.name });
    return {
      template,
      notes: [
        'Typeless graphic (type "blank"): every field you declared is an operator input; the implicit lifecycle machine gives Take/Update/Next/Out. No category is consulted anywhere.',
        'Keep the structure contract - the root, one `.graphic-box`, one `.graphic-mask` per line, the `id="fN"` ids - and the :root variables; everything else is yours.',
      ],
    };
  }
  const { TYPES, typeById } = await loadTypeRegistry();
  const type = typeById(req.type);
  if (!type) {
    throw new Error(`Unknown graphic type "${req.type}". Known types: ${TYPES.map((t) => t.id).join(', ')}.`);
  }
  const designId = req.design ?? type.designs[0]?.id;
  let variant;
  const notes: string[] = [];
  if (designId === 'neutral') {
    const design = neutralDesignFor(type);
    if (!design) {
      throw new Error(
        `The "${type.id}" type has no neutral scaffold. ` +
          `Start from one of its designs instead: ${type.designs.map((d) => d.id).join(', ')}.`,
      );
    }
    variant = variantFromType(type, design);
    notes.push('Neutral scaffold: the type\'s fields, machine, controls and runtime on a plain spine. The look is a placeholder - design it.');
  } else {
    variant = variantsFromType(type).find((v) => v.id === designId);
    if (!variant) {
      throw new Error(`"${designId}" is not a design of "${type.id}". Designs: ${type.designs.map((d) => d.id).join(', ')}${hasNeutralDesign(type) ? ', neutral' : ''}.`);
    }
    notes.push(`Catalog chassis "${variant.name}": a proven composition to restyle or to keep.`);
  }
  const options: WizardOptions = { ...styleOptions(req.style), ...designValueOptions(type, req.values ?? {}) };
  const template = variant.create(options);
  const events = [...declaredEvents(type.machine)];
  if (events.length) {
    notes.push(`The type's state machine travels inside js/template.js (the marked ANIMATION region's NOACG_ANIM block): operator events ${events.join(', ')} become control-panel buttons. Keep the interpreter below the data untouched; edit the keyframe DATA for different motion.`);
  } else {
    notes.push('No explicit machine: the implicit lifecycle machine (Take/Update/Next/Out) drives it.');
  }
  notes.push('Keep every `id="fN"` the SPX definition declares, the `.<prefix>-box` / `-mask` structure and the :root variables; restyle everything else.');
  return { template: req.name ? nameTemplate(template, req.name) : template, notes };
}

// ── Normalize (an authored ANIMATION region -> NoaCG's keyframe data) ────────

export interface NormalizeResult {
  template: SpxTemplate;
  /** True when the marked region was in the AUTHORING shape (GSAP builders) and was converted
   *  to the NOACG_ANIM data block + interpreter - the same conversion every wizard create and
   *  every in-app AI emit goes through. False = already data-shaped, or not convertible. */
  converted: boolean;
  /** Whether the region is data-shaped AFTER this call (timeline-editable in the studio). */
  dataRegion: boolean;
  note: string;
  /** Set when the SPX definition's `steps` was rewritten. It is DERIVED from the default path
   *  (`spxSteps`, the one rule), so a hand-kept number that fell behind an added waypoint is
   *  corrected here instead of shipping as an OGraf `stepCount` that hides a Continue from a
   *  playout server. `from` is the author's value, reported so the rewrite is never silent. */
  stepsRewritten?: { from: string; to: string };
}

/**
 * Ground a hand-authored template the way the studio grounds every emit: a marked ANIMATION
 * region written as plain GSAP builders (`buildInTimeline`/`buildOutTimeline` - what a coding
 * agent naturally writes) is converted into NoaCG's keyframe DATA block + interpreter through
 * the same parity-proven importer the wizard categories use at create
 * (`templates/shared/standard.ts convertToDataRegion`), so the studio's timeline and Style
 * panel can edit it. An already data-shaped region passes through untouched; a region the
 * importer cannot read keeps the author's code byte-identical - honest hand-crafted output the
 * timeline renders read-only. Mirrors `src/ai/claudeProvider.ts convertEmittedRegion`.
 * Whenever the region is data-shaped afterwards, the SPX `steps` is re-derived from it and a
 * rewrite is reported in `stepsRewritten`: an agent that adds a waypoint by hand never has to
 * keep that number itself.
 *
 * A definition that is there but cannot be read stays as the author wrote it. Rewriting it put an
 * empty field list in its place, and the check then passed on a graphic with no fields.
 */
export function normalize(template: SpxTemplate): NormalizeResult {
  if (definitionUnreadable(template.html)) {
    return { template, converted: false, dataRegion: Boolean(parseAnimData(template.js)), note: 'Nothing was changed, because the SPXGCTemplateDefinition could not be read.' };
  }
  const result = normalizeRegion(template);
  const data = result.dataRegion ? parseAnimData(result.template.js) : null;
  if (!data) return result;
  // This is a re-sync site of `settings.steps`, so it calls spxSteps like every other one
  // (contracts: blocks/rule-default-path-length-minus-numerically). The compare is against the
  // AUTHOR's value: the conversion below already re-syncs a converted region, and that rewrite
  // has to be reported too.
  const steps = String(spxSteps(data));
  if (template.settings.steps === steps) return result;
  const settings = { ...result.template.settings, steps };
  const html = replaceDefinitionInHtml(result.template.html, settings, result.template.fields);
  return { ...result, template: { ...result.template, settings, html }, stepsRewritten: { from: template.settings.steps, to: steps } };
}

function normalizeRegion(template: SpxTemplate): NormalizeResult {
  if (parseAnimData(template.js)) {
    return { template, converted: false, dataRegion: true, note: 'The ANIMATION region is already NoaCG keyframe data (timeline-editable).' };
  }
  const attempt: SpxTemplate = { ...template, js: template.js.replace(/\/\* == ANIMATION[^\n]*?== \*\//, () => ANIMATION_MARK_OPEN) };
  convertToDataRegion(attempt);
  if (parseAnimData(attempt.js)) {
    return {
      template: attempt,
      converted: true,
      dataRegion: true,
      note: 'Converted the authored GSAP builders inside the ANIMATION markers into the NOACG_ANIM keyframe data block + interpreter (timeline-editable). Edit the DATA for different motion; never the interpreter.',
    };
  }
  // NAME THE PRECONDITION, NEVER THE GRAMMAR. This used to hand back a list of things the
  // converter cannot read, which is no help to an agent whose region contains none of them: on
  // 2026-09-06 the identical sentence in the Pro Harness cost a correct timeline four rounds and
  // $0.072, and the whole defect was two absent `var` lines (docs/AI_ATTEMPTS.md). `animationBreach`
  // walks the importer's own checks in the importer's own order and quotes the first unmet one.
  const breach = animationBreach(template.js);
  return {
    template,
    converted: false,
    dataRegion: false,
    note: breach
      ? `The ANIMATION region could not be converted to keyframe data: ${breach} The graphic still plays and exports; the studio timeline shows its motion read-only.`
      : 'The ANIMATION region met every declaration the importer requires, so what it cannot read is inside a tween - use literal values only, durations as N / animSpeed, and no DOM measurement. The graphic still plays and exports; the studio timeline shows its motion read-only.',
  };
}

// ── Validate ─────────────────────────────────────────────────────────────────

const EDITABILITY_RULE = 'bench-editability';

/** Residual editability findings on an unconvertible region become warnings: the template
 *  plays and exports, the studio timeline just reads its motion read-only (the harness's own
 *  posture, `src/ai/claudeProvider.ts demoteEditability`). */
function demoteEditability(v: ValidationResult): ValidationResult {
  const demoted = v.errors.filter((e) => e.rule === EDITABILITY_RULE);
  if (!demoted.length) return v;
  const errors = v.errors.filter((e) => e.rule !== EDITABILITY_RULE);
  return { ok: errors.length === 0, errors, warnings: [...v.warnings, ...demoted] };
}

export interface BridgeValidateOptions {
  /** Run the live runtime bench (default true). False = the static gate only. */
  bench?: boolean;
  /** The house EDITABILITY contract (prefix box, readable NOACG_ANIM, :root vars) as errors
   *  (default true - a graphic NoaCG cannot edit is a lesser deliverable; pass false for a
   *  graphic meant to be playable but not editable in the studio). A hand-authored region the
   *  converter could not read is not failed over it: those findings demote to warnings. */
  houseContract?: boolean;
  timeoutMs?: number;
}

export interface BridgeValidation {
  ok: boolean;
  /** The static gate (publishGate: validateTemplate + the share-safety screen). */
  gate: ValidationResult;
  /** The live bench, or null with `benchSkipped` saying why. */
  bench: ValidationResult | null;
  benchSkipped: string | null;
  merged: ValidationResult;
  readiness: ReadinessRow[];
  unclaimed: ValidationIssue[];
  /** How much text each field takes and what the design does with more (validation/textRoom.ts). */
  textRoom: TextRoom[];
  /** The same as one line a field. */
  textRoomLines: string[];
  engines: EngineReport[];
  engineHeadline: string;
  /** The findings as teaching lines - the shape the in-app repair loop hands a model. */
  text: string;
}

const categoryFor = (template: SpxTemplate): string => (template.type === 'bug' ? 'corner-bug' : template.type);

export async function validate(template: SpxTemplate, opts: BridgeValidateOptions = {}): Promise<BridgeValidation> {
  const gate = publishGate(template);
  const unsafe = gate.errors.filter((e) => e.rule.startsWith('unsafe-js'));
  let bench: ValidationResult | null = null;
  let benchSkipped: string | null = null;
  if (opts.bench === false) benchSkipped = 'not requested';
  else if (unsafe.length) {
    // Fail closed: the bench EXECUTES the template, and the share-safety screen just said it
    // reaches for the network, storage, code building or another frame. Teach; do not run.
    benchSkipped = `the safety screen refused to execute this template (${unsafe.map((u) => u.rule).join(', ')})`;
  } else {
    bench = await benchTemplateRuntime(template, {
      timeoutMs: opts.timeoutMs ?? 20_000,
      houseContract: opts.houseContract ?? true,
      fieldPaints: true,
      typeFloorPx: typeFloorFor(categoryFor(template)),
    });
    // A region that is honestly hand-crafted (no keyframe data, and nothing to convert) is not a
    // failure over panel editability - the in-app harness's own rule after conversion had its chance.
    if (!parseAnimData(template.js)) bench = demoteEditability(bench);
  }
  const benched = bench ? mergeResults(gate, bench) : gate;
  // Only a template that got through its lifecycle can be asked how long its text may be.
  const textRoom = bench && !bench.errors.some((e) => e.rule === 'bench-timeout') ? await measureTextRoom(template, typeFloorFor(categoryFor(template))).catch(() => []) : [];
  // Only one that plays: a graphic that never settles would be reported for that instead. A check that
  // fails is said to be one that did not run, never a finding of the graphic's.
  const controls = bench && !bench.errors.some((e) => e.rule === 'bench-timeout')
    ? await twoControlFindings(template).catch(() => ({ warnings: [], notChecked: 'the check itself failed' }))
    : { warnings: [], notChecked: null };
  // Not in validateTemplate: the editor would warn on every imported SVG, which paints none of
  // the contract by design.
  const unpainted = styleContractUnpainted(template);
  // For whoever writes the rule by hand, and validateTemplate is part of every output page.
  const lists = new Map(linkedFields(withListShapes(fieldDescriptors(template.fields), template), (key) => template.fields.find((f) => f.field === key)?.value).filter((f) => f.kind === 'lines').map((f) => [f.key, listColumns(f)]));
  const orders = orderRuleProblems(template.html, lists).map((message) => ({ rule: 'list-order', message }));
  // Nor this: in the editor the import's own font step says it, and offers the file.
  const merged = { ...benched, warnings: [...benched.warnings, ...(unpainted ? [unpainted] : []), ...orders, ...unshippedFontWarnings(template), ...textRoomWarnings(template, textRoom), ...controls.warnings] };
  // The package regeneration writes, not the source it read (#3199).
  const support = scanPackagedEngineSupport(template);
  const lines = [
    ...merged.errors.map((e) => `- ERROR ${e.rule}: ${e.message}`),
    ...merged.warnings.map((w) => `- WARN ${w.rule}: ${w.message}`),
  ];
  if (benchSkipped) lines.push(`- NOTE bench-skipped: ${benchSkipped}`);
  if (controls.notChecked) lines.push(`- NOTE controls-disagree: not checked whole, ${controls.notChecked}. Press each button beside its box yourself (\`noacg preview\`).`);
  return {
    ok: merged.ok,
    gate,
    bench,
    benchSkipped,
    merged,
    readiness: readinessRows(merged, bench !== null),
    unclaimed: unclaimedFindings(merged),
    textRoom,
    textRoomLines: textRoom.map(textRoomLine),
    engines: engineReports(support),
    engineHeadline: engineHeadline(support),
    text: lines.join('\n'),
  };
}

// ── Inspect (the operator surface) ───────────────────────────────────────────

export interface BridgeInspection {
  descriptors: FieldDescriptor[];
  buttons: ControlButton[];
  /** Snap-able state groups (a NoaCG template with an explicit machine); empty otherwise. */
  stateGroups: Array<{ id: string; states: Array<{ id: string; name: string }> }>;
  steps: { count: number; stepped: boolean };
  /** The same surface as PREP and LIVE (control/livePanel.ts). */
  panel: LivePanel;
  /** What a production's Adjust can change on it, in one line (control/cueStyle.ts `adjustableLine`). */
  adjustable: string;
  /** The Interaction pickers that offer it, and the ones it nearly fits (control/interactionFit.ts). */
  interaction: InteractionFit;
  notes: string[];
}

/** The operator surface a graphic gets - derived from the graphic's own contract, never a category. */
export function inspect(input: { template?: SpxTemplate; manifest?: unknown }): BridgeInspection {
  if (input.template) {
    const t = input.template;
    const count = Math.max(1, Number(t.settings.steps) || 1);
    const descriptors = fieldDescriptors(t.fields);
    const buttons = eventButtons(t.js);
    return {
      descriptors,
      buttons,
      stateGroups: machineStateGroups(t.js),
      steps: { count, stepped: count > 1 },
      panel: livePanel(descriptors, buttons, continueEvents(t.js)),
      adjustable: adjustableLine(t),
      interaction: interactionFit(t.fields),
      notes: ['Derived from the SPX DataFields (inputs) and the NOACG_ANIM machine (buttons) inside the template - the same generator every NoaCG control surface renders.'],
    };
  }
  const c = ografContract(input.manifest);
  const interaction = interactionFit(c.descriptors.map((d) => ({ field: d.key, title: d.label })));
  return { descriptors: c.descriptors, buttons: c.buttons, stateGroups: [], steps: c.steps, panel: livePanel(c.descriptors, c.buttons, new Set()), adjustable: adjustableLine(null), interaction, notes: c.notes };
}

// ── Compose (what the CLI screenshots) ───────────────────────────────────────

/**
 * The runnable document for a state: `'off'` (nothing settled - what a keyed graphic shows
 * before its cue, which should be nothing), `'onair'` (settled with the defaults), `'stress'`,
 * or an explicit data object. The CLI renders it in a second page and screenshots it.
 */
export function compose(template: SpxTemplate, state: 'off' | 'onair' | 'stress' | Record<string, string> = 'onair'): string {
  if (state === 'off') return composeDocument(template);
  const data = state === 'onair' ? defaultData(template) : state === 'stress' ? stressData(template) : state;
  return composeDocument(template, { settleWithData: JSON.stringify(data) });
}

// ── Packages ─────────────────────────────────────────────────────────────────

export interface PackageRead {
  /** 'noacg' = our dual package (sources + v_noacg); 'spx' = an SPX/html zip; 'ograf' = a
   *  third-party OGraf package with no NoaCG sources. */
  kind: 'noacg' | 'spx' | 'ograf';
  imported: ImportedTemplateResult | null;
  ograf: OgrafPackageRead | null;
  /** One of ours whose `graphic.mjs` was changed by hand, so it is read as a finished graphic. */
  componentEdited?: boolean;
}

const TEXT_EXT = /\.(json|mjs|js|css|html?|md|txt|svg|xml)$/i;

/** Read any package zip: a NoaCG dual package, an SPX zip, or a stranger's OGraf Graphic. */
export async function readPackage(bytes: ArrayBuffer | Uint8Array, fileName = 'package.zip'): Promise<PackageRead> {
  const buffer = bytes instanceof Uint8Array ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer : bytes;
  const zip = await JSZip.loadAsync(buffer);
  const files: Map<string, string | Uint8Array> = new Map();
  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    files.set(path, TEXT_EXT.test(path) ? await entry.async('string') : await entry.async('uint8array'));
  }
  const ograf = readOgrafPackage(files as PackageFiles);
  // No html at all = a pure OGraf Graphic (or not a graphic package); the importer's throw is
  // that answer, not an error here.
  // Nor has one of ours whose component was changed by hand: rebuilding it would drop that change.
  const main = ograf && files.get(componentPath(ograf.manifestPath, ograf.manifest) ?? '');
  const edited = typeof main === 'string' && componentEdited(ograf!.manifest, main);
  const imported: ImportedTemplateResult | null = edited ? null : await importZipTemplate(fileName, buffer).catch(() => null);
  if (!imported && !ograf) throw new Error('Not a graphic package: no .html entry and no .ograf.json manifest.');
  const kind: PackageRead['kind'] = imported ? (ograf?.noacg ? 'noacg' : 'spx') : 'ograf';
  return { kind, imported, ograf, ...(edited ? { componentEdited: true } : {}) };
}

export interface ExportPackageOptions {
  /** A PNG for the manifest's `thumbnails` - base64 bytes plus its pixel size. */
  thumbnail?: { base64: string; width: number; height: number };
}

/** The dual package as zip bytes (export/noacgPackage.ts). */
export async function exportPackage(template: SpxTemplate, opts: ExportPackageOptions = {}): Promise<Uint8Array> {
  const zip = await buildGraphicPackage(template, {
    thumbnail: opts.thumbnail
      ? { file: 'thumbnail.png', data: opts.thumbnail.base64, width: opts.thumbnail.width, height: opts.thumbnail.height }
      : undefined,
  });
  return zip.generateAsync({ type: 'uint8array' });
}

/** One graphic as the pack file's entry - the save API's payload (packs/graphicsPack.ts). */
export function packEntry(template: SpxTemplate, opts: { name?: string; layer?: number } = {}): Promise<PackGraphicFile> {
  return packGraphicEntry(template, opts);
}

/** The production with cue ids made from what each cue is, not from this install. The operator page
 *  finds what is on air by them after a restart, so a show written again must keep them. */
function withStableCueIds(show: Show): Show {
  const names = new Map(show.graphics.map((g) => [g.id, g.name]));
  const cues = show.cues ?? [];
  // Exact, whatever the script it is written in: two cues must never share or swap an id.
  const called = (cue: (typeof cues)[number]) => [names.get(cue.sourceId), cue.label].map((part) => encodeURIComponent(part ?? '')).join('/');
  const taken = new Map<string, number>();
  let json = JSON.stringify(show);
  for (const cue of cues) {
    // Cues that share a name are told apart by their values, so their order may change.
    const shared = cues.some((other) => other !== cue && called(other) === called(cue));
    const key = shared ? `${called(cue)}/${contentHash(JSON.stringify(cue.values))}` : called(cue);
    const n = (taken.get(key) ?? 0) + 1;
    taken.set(key, n);
    json = json.split(JSON.stringify(cue.id)).join(JSON.stringify(`cue/${key}/${n}`));
  }
  return JSON.parse(json) as Show;
}

/** A pack file as the folder the studio's HTML overlay production export writes: every graphic, the
 *  operator page with the rundown, and the launcher that runs them on one computer with no account
 *  (export/localControl.ts). Installed and exported by the studio's own code, then taken back out. */
export async function overlayPackage(packJson: string): Promise<{ zipBase64: string; notices: string[] }> {
  const { CONTROLLER_TARGET } = await import('../export/showExport');
  return productionPackage(packJson, CONTROLLER_TARGET);
}

/** A pack file as the studio's SPX production export: every graphic for SPX's templates folder, and
 *  the SPX project with the rundown (export/spxProject.ts). */
export function spxPackage(packJson: string): Promise<{ zipBase64: string; notices: string[] }> {
  return productionPackage(packJson, 'spx');
}

async function productionPackage(packJson: string, target: string): Promise<{ zipBase64: string; notices: string[] }> {
  const { pack, error } = parsePack(packJson);
  if (!pack) throw new Error(error ?? 'That file is not a NoaCG graphics pack.');
  const { buildShowZipFor } = await import('../export/showExport');
  await hydrateDurableStore();
  // Every graphic a copy of its own: one already delivered here would be pooled, then deleted below.
  const show = await installPack({ ...pack, graphics: pack.graphics.map(({ origin: _origin, ...g }) => g) });
  try {
    const notices: string[] = [];
    const zip = await buildShowZipFor(withStableCueIds(show), target, { onNotice: (line) => notices.push(line) });
    return { zipBase64: await zip.generateAsync({ type: 'base64' }), notices };
  } finally {
    deleteShow(show.id);
    deleteGraphics(show.graphics.flatMap((g) => (g.graphicId ? [g.graphicId] : [])));
  }
}

/** The library record for a template (model/graphicDoc.ts - the same shape the studio saves). Code
 *  over the record's limit gives up its large pictures as files, as in a publish. */
export function graphicDoc(
  template: SpxTemplate,
  opts: { name: string; folder?: string; origin?: GraphicOrigin },
): GraphicDocBase {
  return newGraphicDoc(liftEmbeddedMediaToKeep(template), {
    name: opts.name,
    ...(opts.folder ? { folder: opts.folder } : {}),
    origin: opts.origin ?? { tool: 'noacg-cli' },
  });
}

/** A spreadsheet's rows as this graphic's cues, read as the studio's own import reads the file.
 *  `timed`: the caller carries a cue's Duration (control/sheetCues.ts). */
export function sheetCues(template: SpxTemplate, bytes: Uint8Array<ArrayBuffer>, fileName: string, opts: { timed?: boolean } = {}): Promise<GraphicSheet> {
  return deliveredSheetCues(template, new File([bytes], fileName), opts.timed);
}

/** The sheet to fill this graphic from, as rows and as an Excel file (control/dataSheet.ts). */
export async function dataSheet(template: SpxTemplate): Promise<GraphicDataSheet & { xlsxBase64: string }> {
  const bytes = await graphicDataSheetFile(template);
  return { ...graphicDataSheet(template), xlsxBase64: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')) };
}

/** What every field would take from a filled-in sheet: a Google Sheet's link, or a file's bytes and, in
 *  a workbook, the `tab` to read. */
export function checkSheet(template: SpxTemplate, from: { link: string } | { bytes: Uint8Array<ArrayBuffer>; fileName: string; tab?: string }): Promise<CheckedSheet> {
  return 'link' in from ? checkGraphicSheet(template, from.link) : checkGraphicSheet(template, new File([from.bytes], from.fileName), from.tab);
}

/** The graphics of a pack file as Install would build them, its brand and recipes included. */
export async function packGraphics(packJson: string): Promise<SpxTemplate[]> {
  const { pack, error } = parsePack(packJson);
  if (!pack) throw new Error(error ?? 'That file is not a NoaCG graphics pack.');
  return (await realizePack(pack)).graphics.map((g) => g.template);
}

/** That this deployment keeps a delivered cue's `duration`: its doors and Install are of this build. One
 *  from before has no such function, and would drop the timing without a word. */
export function timesCues(): true {
  return true;
}

/** What a delivered rundown may hold here beside graphics (model/deliveredCues.ts). A deployment from
 *  before one of these would drop it without a word, so the CLI asks first. */
export const rundownTakes = (): string[] => [...SHOW_ROW_KINDS, 'devices', 'sheets'];

// ── Community packs (docs/work-specs/community-packs/spec.md AC-12) ──────────

/** The studio's own checks over a pack an agent is about to share, the ones the submit sheet runs:
 *  its words, each graphic through the share gate, and then each graphic played with outside
 *  requests refused (D5). Empty means it may be sent; the admin checks the stored pack again. */
export async function communityCheck(candidate: PackCandidate): Promise<PackFinding[]> {
  const found = checkPack(candidate);
  return found.length ? found : checkPackRequests(candidate.graphics);
}

// ── The OGraf host (third-party packages) ────────────────────────────────────

export { hostTagFor };
export function ografHost(opts: OgrafHostOptions): string {
  return ografHostDocument(opts);
}

// ── A Photoshop file as a layered SVG (`noacg psd`) ─────────────────────────
// Loaded when asked for: the package that reads the file lives in a worker of its own.

const loadPsd = () => import('../assets/psd');
export const psdInput = async (): Promise<void> => (await loadPsd()).openInput();
export const psdStructure = async (timeoutMs: number) => (await loadPsd()).structure(timeoutMs);
export const psdConvert = async (artboard: string | null, timeoutMs: number) => (await loadPsd()).convert(artboard ?? undefined, timeoutMs);
export const psdPicturePart = async (from: number, to: number): Promise<string> => (await loadPsd()).picturePart(from, to);
export const psdCompare = async (shots: Parameters<typeof import('../assets/psd').compare>[0]) => (await loadPsd()).compare(shots);

/** Everything the page installs on `window.noacgBridge`. */
export const bridgeApi = {
  BRIDGE_CHANNEL,
  BRIDGE_V,
  hello,
  types,
  fonts,
  scaffold,
  normalize,
  validate,
  inspect,
  defaultData,
  stressData,
  compose,
  readPackage,
  exportPackage,
  packEntry,
  overlayPackage,
  spxPackage,
  graphicDoc,
  sheetCues,
  dataSheet,
  checkSheet,
  packGraphics,
  timesCues,
  rundownTakes,
  sheetFields: (template: SpxTemplate) => sheetFields({ type: template.type, template }),
  communityCheck,
  psdInput,
  psdStructure,
  psdConvert,
  psdPicturePart,
  psdCompare,
  ografHost,
  hostTagFor,
};

export type BridgeApi = typeof bridgeApi;
