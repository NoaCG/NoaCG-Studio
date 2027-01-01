import { accentColor } from '../model/outputSetup';
// A downloadable GRAPHICS PACK — several finished templates that install as one production.
//
// The file format (`<name>.noacgpack.json`) is the look file's pattern scaled up
// (model/packets.ts `importLook`): one JSON document, everything inlined (assets are data
// URLs inside each template), downloadable from anywhere and importable offline. It exists so
// a complete news/show package can be shipped READY — imported into a production with its
// cue rundown and playout layers already set, operated from the production page with zero
// editing — without touching the wizard catalog or the template generators.
//
// This module owns the format: parsing/normalizing a pack file, validating every graphic
// through the ONE publication gate (validation/publishGate.ts), and installing the set
// through the ONE multi-template save path (model/templateSet.ts). It lives outside
// src/model because the validation gate imports template machinery the model layer must not
// reach (docs/ARCHITECTURE.md).

import {
  DEFAULT_GRAPHICS_FORMAT,
  DEFAULT_GRAPHICS_RESOLUTION,
} from '../model/projectFormat';
import { parseDefinition } from '../model/spxDefinition';
import {
  addFolderFromSelection,
  addShowCue,
  graphicLayer,
  loadShows,
  setFieldBindings,
  setCueAccentColor,
  setCueAuto,
  setShowCues,
  setShowSeedData,
  setShowSelections,
  setGraphicColor,
  setShowGraphicLayer,
  updateShowCue,
  setGraphicSounds,
  setShowBrand,
  setFolderMode,
  setShowProfile,
  type CueAuto,
  type Show,
  type ShowCue,
} from '../model/shows';
import { loadGraphics, templateForSavedGraphic, packStampFor, type GraphicDoc } from '../model/library';
import { applyLookToTemplate, loadLooks } from '../model/packets';
import type { ProjectBrand } from '../model/brand';
import { templateFromRecipe, type TemplateRecipe } from '../templates/types/recipeTemplate';
import { readPackStamp, shapeOrigin, type GraphicOrigin, type PackStamp } from '../model/graphicDoc';
import { isProductionSounds } from '../assets/productionSounds';
import { foreignRefusal, readForeignPackage } from '../model/foreignPackage';
import { rememberSound, soundBlob, materializeSoundAssets, isSoundAssetRef } from '../assets/soundAssets';
import { liftEmbeddedMediaToKeep } from '../assets/embeddedMedia';
import { fileToDataUrl as blobToDataUrl, dataUrlToBlob } from '../assets/assetUtils';
import { readSound } from '../assets/graphicSound';
import type { ProductionSounds, SoundAssetRef } from '../model/types';
import { saveTemplateSetToProduction, type ProductionDest } from '../model/templateSet';
import { deliveredCopy, deliveryOverlap } from '../model/productionDelivery';
import {
  DEFAULT_SETTINGS,
  TEMPLATE_TYPE_LABELS,
  type AssetFile,
  type SpxTemplate,
  type TemplateType,
} from '../model/types';
import { publishGate } from '../validation/publishGate';
import { readCollectionRecipe, selectionCheck, selectionWriteError } from '../control/sourceMapping';
import type { CollectionRecipe, CueSelection, JsonObject, ProductionBindings } from '../model/productionData';
import { clearLiveData, saveLiveData } from '../model/productionState';
import { AFTER_MAX_S, AFTER_MIN_S, deliveredDuration, DURATION_RULE, outAfter } from '../model/cueLength';
import { isGraphicCue } from '../model/controlCue';
import { nextGraphicCue, playsOut, readAuto, takesNext } from '../model/cueEnd';
import { shortcutRefusal } from '../model/cueShortcuts';
import { handOrderedMember } from '../model/handOrdered';
import { askFirstMember } from '../model/askFirst';
import { onlyPressed, onlyPressedMember } from '../model/onlyPressed';
import { readOgrafDeclared, readTypedArgs, typedValuesOf, type TypedArgs, type TypedValues } from '../model/ografTyped';
import { MAX_TOGETHER_DELAY_MS, togetherDelayMs } from '../model/showFolders';
import { gatheredOrder, HANDOVER_LIMITS, handoverProblem, handoverRows, hasHandover, pinTarget, readHandover, resolveHandover, type Handover, type HandoverFolder, type HandoverPin } from '../model/productionHandover';
import { pinnedGraphicsOf, pinnedItemsOf, withPinnedGraphic, withPinnedItem, type ShowProfile } from '../model/profile';

/** A prepared cue shipped with a pack graphic — label + field values, ready to Take. */
export interface PackCue {
  accentColor?: string;
  label: string;
  values: Record<string, string>;
  note?: string;
  /** Seconds on air, after which the graphic goes out by itself (model/cueLength.ts). */
  duration?: number;
}

/** One graphic of a pack, normalized: the full template plus its playout intent. */
export interface PackGraphic {
  sounds?: ProductionSounds;
  template: SpxTemplate;
  /** The playout layer the graphic installs on (1–100; back = low). */
  layer?: number;
  /** The rundown colour of every cue of it (`Show.graphicColors`, #2302). */
  accentColor?: string;
  /** Prepared cues. The first REPLACES the auto-seeded default cue; the rest append. */
  cues: PackCue[];
  /** The community pack the graphic was installed from, carried through an export so the
   *  import stays locked (spec AC-5). */
  fromPack?: PackStamp;
  /** A RECIPE entry: a catalog design to build at install, not code. Until `installPack` builds
   *  it, `template` is a placeholder carrying only the name. */
  recipe?: TemplateRecipe;
  /** The tool that built it and the DELIVERED ITEM's identity (model/graphicDoc.ts GraphicOrigin):
   *  a library record with the same `item` is this graphic already delivered, which Install pools
   *  instead of saving a second copy. */
  origin?: GraphicOrigin;
}

/**
 * One RECIPE entry of the pack FILE (additive, format v1): a catalog type and design, optionally
 * a palette and font, and starting values by the type's LOGICAL field keys - no code at all. The
 * studio builds it at install with the same function the bridge's scaffold uses
 * (templates/types/recipeTemplate.ts), then it is validated like every other graphic. It is how
 * a chat client's package names catalog designs (docs/REMOTE_MCP_PLAN.md, key decision 5).
 * Cues address its fields by their SPX ids (`f0`, `f1`, ...), as for any graphic.
 */
export interface PackRecipeFile {
  name: string;
  recipe: TemplateRecipe;
  layer?: number;
  cues?: PackCue[];
}

/**
 * The pack's BRAND (additive, format v1): a saved look, carried as data so the file installs on
 * any account. `installPack` applies it to every graphic of the pack (model/packets.ts
 * `applyLookToTemplate`, the studio's own "apply a brand"), and points the production at the
 * look when the installing account has a look of that id.
 */
export interface PackBrand {
  id?: string;
  name: string;
  look: ProjectBrand;
}

/**
 * One graphic ENTRY of the pack FILE - the wire shape `buildPack` writes and `parsePack` reads
 * (`fields`/`settings` are never carried: the code is the source of truth). Named because it is
 * also the shape a single graphic travels in on its own: the bridge hands it to the CLI and the
 * save API accepts exactly one of these (docs/AGENT_CLI.md) - one wire shape, not a second one.
 */
export interface PackGraphicFile {
  sounds?: ProductionSounds;
  name: string;
  type: TemplateType;
  /** Playout layer 1-100 (back = low). Optional: a library graphic has no layer yet. */
  layer?: number;
  /** The rundown colour of every cue of it (`Show.graphicColors`, #2302). Optional. */
  accentColor?: string;
  html: string;
  css: string;
  js: string;
  /** Inlined assets (data URLs), at the paths the markup uses. */
  assets?: Array<{ path: string; data: string }>;
  resolution?: { width: number; height: number };
  fps?: number;
  cues?: PackCue[];
  /** The library record's community pack stamp (spec D7), written by a production export. */
  fromPack?: PackStamp;
  /** Where it came from, with the delivered item's identity (`noacg pack` writes it). */
  origin?: GraphicOrigin;
  /** A stranger's OGraf package (model/foreignPackage.ts): its record, and its manifest for typed
   *  data. Its files are `assets`; its html, css and js are empty. An older build refuses the entry
   *  as missing its HTML or JS, which keeps it rather than reading it as a native graphic. */
  foreign?: SpxTemplate['foreign'];
  ograf?: SpxTemplate['ograf'];
}

/** One row of a pack's WHOLE-SHOW rundown: a cue addressing a graphic by pool name. */
export interface RundownCue extends PackCue {
  graphic: string;
  /** The cue's live candidate (format v3, E7.2a): a recipe of the pack's `collections` and the
   *  entity's key, kept outside the cue's values. */
  selection?: CueSelection;
  /** A timed end that takes the next cue, which `duration` cannot say. A field of its own, so a build
   *  from before it installs the cue as manual, never with an Out nobody asked for. Never beside
   *  `duration`, and only here: a graphic's own cues do not stand together once installed. */
  ends?: CueAuto;
  /** How long after an All together folder's Take it goes (`ShowCue.delayMs`). */
  delayMs?: number;
  /** The cue's keyboard shortcut (`ShowCue.hotkey`), one the shortcut dialog would accept. */
  hotkey?: string;
  /** The lists whose order is set by hand (`ShowCue.handOrdered`). */
  handOrdered?: string[];
  /** It goes on air only when it is pressed (`ShowCue.onlyPressed`). */
  onlyPressed?: true;
  /** A Take of it asks first (`ShowCue.askFirst`). */
  askFirst?: true;
  /** Its typed OGraf values and its actions' arguments (`ShowCue.typed`, `typedArgs`), whole. A build
   *  from before them installs the cue with its plain `values`. */
  typed?: TypedValues;
  typedArgs?: TypedArgs;
}

/** A parsed, normalized pack — what `installPack` consumes. */
export interface GraphicsPack {
  soundAssets?: { ref: SoundAssetRef; data: string }[];
  name: string;
  description: string;
  graphics: PackGraphic[];
  /**
   * Optional top-level cue rundown, ORDERED ACROSS graphics (additive, format v1 - a pack
   * without it behaves exactly as before). Per-graphic cues can only append in pool order;
   * a real show walk interleaves graphics (bug up, round card, stats, bug again), which is
   * an ordering only one list can carry. Mutually exclusive with per-graphic `cues`.
   */
  rundown?: RundownCue[];
  /**
   * Folders and pins over the rundown, by cue label and folder name (additive, format v1:
   * model/productionHandover.ts, show-control-surfaces AC-6). Every name resolved to exactly one
   * cue or folder when the file was read. Installed as the studio's own New folder from selection
   * and Pin, never with `collapsed`.
   */
  folders?: Handover['folders'];
  pins?: Handover['pins'];
  brand?: PackBrand;
  /**
   * The production's DATA (format v3, docs/work-specs/playout-election-package/spec.md E7.2a):
   * the seed tree its fields start from (resolved defaults, never a credential), the shared
   * bindings by pool graphic name, and the collection recipes its candidate cues select from. No
   * source is carried: a connector is registered again in the production that installs it, so the
   * rebind is explicit (playout-api-mapping AC-4). An older build refuses a v3 file rather than
   * install candidate cues as plain ones.
   */
  data?: JsonObject;
  bindings?: ProductionBindings;
  collections?: CollectionRecipe[];
}

/** The format marker every pack file carries — a fast, honest "this is not a pack" answer
 *  for a template, a look, or an unrelated JSON dropped on the pack door. */
const PACK_FORMAT = 'noacg-pack';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const asString = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A pack's `type` must be a real TemplateType — the label table is total over the union,
 *  so its keys ARE the runtime list of legal values. */
const isTemplateType = (v: unknown): v is TemplateType =>
  typeof v === 'string' && v in TEMPLATE_TYPE_LABELS;

/** Field values ride the wire as strings (the SPX update() contract) — keep only those. */
function stringValues(v: unknown): Record<string, string> {
  if (!isRecord(v)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(v)) {
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

/** Assets are `{ path, data }` with data-URL (or text) payloads, exactly `AssetFile`. */
function packAssets(v: unknown): AssetFile[] {
  if (!Array.isArray(v)) return [];
  const out: AssetFile[] = [];
  for (const entry of v) {
    if (!isRecord(entry)) continue;
    const path = asString(entry.path);
    const data = asString(entry.data);
    if (path && data) out.push({ path, data });
  }
  return out;
}

/**
 * Parse a pack file's text into a normalized `GraphicsPack`.
 *
 * Refuses with a reason rather than coercing (the csv.ts doctrine): a malformed pack that
 * "mostly imports" would land a production with graphics missing and nothing saying so.
 * Template-level correctness (definition present, runtime entry points, machine shape) is
 * the validation gate's job — `installPack` runs it per graphic.
 */
/** A pack entry's canvas, or the default one. */
function packResolution(raw: unknown) {
  if (!isRecord(raw)) return DEFAULT_GRAPHICS_RESOLUTION;
  const width = Number(raw.width) || DEFAULT_GRAPHICS_RESOLUTION.width;
  const height = Number(raw.height) || DEFAULT_GRAPHICS_RESOLUTION.height;
  return { width, height, label: `${width}×${height}` };
}

export function parsePack(json: string): { pack: GraphicsPack | null; error: string | null } {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { pack: null, error: 'That file is not readable JSON.' };
  }
  if (!isRecord(raw) || raw.format !== PACK_FORMAT) {
    return { pack: null, error: 'That file is not a NoaCG graphics pack.' };
  }
  if (raw.version !== 1 && raw.version !== 2 && raw.version !== 3) {
    return {
      pack: null,
      error: 'This pack was made with a newer version of NoaCG Studio — update to import it.',
    };
  }
  const name = asString(raw.name).trim();
  if (!name) return { pack: null, error: 'The pack has no name.' };
  if (!Array.isArray(raw.graphics) || raw.graphics.length === 0) {
    return { pack: null, error: 'The pack holds no graphics.' };
  }

  const graphics: PackGraphic[] = [];
  const soundAssets: NonNullable<GraphicsPack['soundAssets']> = [];
  if (raw.soundAssets !== undefined) {
    if (!Array.isArray(raw.soundAssets)) return {pack:null,error:'Unreadable pack sound assets.'};
    for (const a of raw.soundAssets) {
      if (!isRecord(a) || !isSoundAssetRef(a.ref) || typeof a.data !== 'string' || !/^data:[^,]*;base64,/.test(a.data)) return {pack:null,error:'Invalid pack sound asset.'};
      const { storageKey: _cloud, ...ref } = a.ref;
      soundAssets.push({ref,data:a.data});
    }
  }
  const seenNames = new Set<string>();
  for (const [i, entry] of raw.graphics.entries()) {
    const label = `Graphic ${i + 1}`;
    if (!isRecord(entry)) return { pack: null, error: `${label} is not an object.` };
    if (entry.sounds !== undefined && (!isProductionSounds(entry.sounds) || entry.sounds.assets.some(a=>!soundAssets.some(s=>s.ref.hash === a.hash && s.ref.bytes === a.bytes)))) return {pack:null,error:`${label} has invalid or missing sound assets.`};
    const graphicName = asString(entry.name).trim();
    if (!graphicName) return { pack: null, error: `${label} has no name.` };
    // The production pool replaces by NAME, so duplicate names would silently collapse two
    // pack graphics into one pool entry with the second one's code.
    if (seenNames.has(graphicName)) {
      return { pack: null, error: `Two graphics are both named “${graphicName}”.` };
    }
    seenNames.add(graphicName);
    const layerNum = Number(entry.layer);
    const color = accentColor(entry.accentColor);
    // Its playout intent: the layer it installs on and the colour of its cues.
    const intent = {
      ...(Number.isFinite(layerNum) && layerNum >= 1 && layerNum <= 100 ? { layer: Math.round(layerNum) } : {}),
      ...(color ? { accentColor: color } : {}),
    };
    const unreadable = badCue(entry.cues, false);
    if (unreadable) return { pack: null, error: unreadable };
    const cues = packCues(entry.cues);

    if (entry.recipe !== undefined) {
      const recipe = parseRecipe(entry.recipe);
      if (!recipe) return { pack: null, error: `“${graphicName}” has a recipe without a graphic type and a design.` };
      graphics.push({ template: recipeStub(graphicName), recipe, ...intent, cues });
      continue;
    }

    if (!isTemplateType(entry.type)) {
      return { pack: null, error: `“${graphicName}” has an unknown graphic type.` };
    }
    const resolution = packResolution(entry.resolution);
    const ograf = isRecord(entry.ograf) ? (entry.ograf as SpxTemplate['ograf']) : undefined;
    if (entry.foreign !== undefined) {
      // A stranger's package travels as its record and files; its bytes are verified again
      // wherever they are used (model/foreignPackage.ts `verifyForeignPackage`).
      const read = readForeignPackage({ foreign: entry.foreign as SpxTemplate['foreign'] });
      if (read.status !== 'ok') return { pack: null, error: foreignRefusal(`“${graphicName}”`, read.status === 'read-only' ? read.reason : 'is not an OGraf package') };
      const template: SpxTemplate = {
        name: graphicName, type: entry.type, resolution, fps: Number(entry.fps) || DEFAULT_GRAPHICS_FORMAT.fps,
        html: '', css: '', js: '', fields: [], settings: { ...DEFAULT_SETTINGS, description: graphicName },
        assets: packAssets(entry.assets), layers: [], ...(ograf ? { ograf } : {}), foreign: entry.foreign as SpxTemplate['foreign'],
      };
      graphics.push({ template, ...intent, cues });
      continue;
    }
    const html = asString(entry.html);
    const css = asString(entry.css);
    const js = asString(entry.js);
    if (!html || !js) {
      return { pack: null, error: `“${graphicName}” is missing its HTML or JS.` };
    }

    // fields/settings are the parsed view of the definition inside the HTML — the code is
    // the source of truth, so the pack file never carries them separately.
    const parsed = parseDefinition(html);
    if (!parsed) {
      return {
        pack: null,
        error: `“${graphicName}” has no readable SPXGCTemplateDefinition in its HTML.`,
      };
    }

    const template: SpxTemplate = {
      name: graphicName,
      type: entry.type,
      resolution,
      fps: Number(entry.fps) || DEFAULT_GRAPHICS_FORMAT.fps,
      html,
      css,
      js,
      fields: parsed.fields,
      settings: parsed.settings ?? { ...DEFAULT_SETTINGS },
      assets: packAssets(entry.assets),
      layers: [],
      ...(ograf ? { ograf } : {}),
    };

    const stamp = readPackStamp(entry.fromPack);
    const shapedOrigin = shapeOrigin(entry.origin);
    const origin = typeof shapedOrigin === 'string' ? null : shapedOrigin;
    graphics.push({
      template,
      ...(stamp ? { fromPack: stamp } : {}),
      ...(origin ? { origin } : {}),
      ...(entry.sounds ? { sounds: { ...entry.sounds as ProductionSounds, assets: (entry.sounds as ProductionSounds).assets.map(a=>{ const {storageKey:_cloud,...ref}=a; return ref; }) } } : {}),
      ...intent,
      cues,
    });
  }

  // The optional top-level rundown (ordered across graphics). One rundown per pack: a file
  // carrying BOTH forms would leave one of them silently ignored, so it is refused instead.
  const rundown: RundownCue[] = [];
  if (Array.isArray(raw.cues) && raw.cues.length) {
    const unreadable = badCue(raw.cues, true);
    if (unreadable) return { pack: null, error: unreadable };
    if (graphics.some((g) => g.cues.length)) {
      return {
        pack: null,
        error: 'The pack carries both a top-level cue rundown and per-graphic cues — use one.',
      };
    }
    for (const [i, entry] of raw.cues.entries()) {
      if (!isRecord(entry)) return { pack: null, error: `Cue ${i + 1} is not an object.` };
      const graphic = asString(entry.graphic).trim();
      if (!seenNames.has(graphic)) {
        return {
          pack: null,
          error: `Cue ${i + 1} points at “${graphic || '?'}”, which is not a graphic in this pack.`,
        };
      }
      const cueLabel = asString(entry.label).trim();
      if (!cueLabel) return { pack: null, error: `Cue ${i + 1} has no label.` };
      if (entry.typed !== undefined && !takesTyped(graphics.find((g) => g.template.name === graphic)?.template)) return { pack: null, error: `The cue “${cueLabel}”: “${graphic}” takes no typed data.` };
      if (entry.selection !== undefined && raw.version !== 3) return { pack: null, error: `Cue ${i + 1} has a live candidate, which needs a version 3 pack.` };
      rundown.push({
        graphic,
        label: cueLabel,
        ...(entry.selection !== undefined ? { selection: entry.selection as CueSelection } : {}),
        values: stringValues(entry.values),
        ...(asString(entry.note) ? { note: asString(entry.note) } : {}),
        ...cueDuration(entry),
        ...(entry.ends !== undefined ? { ends: endsOf(entry)! } : {}),
        ...(togetherDelayMs(entry) ? { delayMs: togetherDelayMs(entry) } : {}),
        ...(accentColor(entry.accentColor) ? { accentColor: accentColor(entry.accentColor) } : {}),
        ...handOrderedMember(entry.handOrdered),
        ...onlyPressedMember(entry),
        ...askFirstMember(entry),
        // Each read by `badCue`.
        ...(entry.hotkey !== undefined ? { hotkey: entry.hotkey as string } : {}),
        ...(entry.typed !== undefined ? { typed: entry.typed as TypedValues } : {}),
        ...(entry.typedArgs !== undefined ? { typedArgs: entry.typedArgs as TypedArgs } : {}),
      });
    }
  }

  // Folders and pins name the rundown's cues: they need the top-level one, and each name must find
  // exactly one cue or folder of the production as it will be built.
  const problem = handoverProblem(raw, rundown, graphics.map((g) => g.template.name));
  if (problem) return { pack: null, error: problem };
  const handover = readHandover(raw) as Handover;
  const moved = movedNext(rundown, graphics.map((g) => g.template.name), handover);
  if (moved) return { pack: null, error: moved };

  let brand: PackBrand | undefined;
  if (raw.brand !== undefined) {
    brand = parseBrand(raw.brand) ?? undefined;
    if (!brand) return { pack: null, error: 'The pack’s brand is not readable.' };
  }

  const production = packData(raw, seenNames, rundown);
  if ('error' in production) return { pack: null, error: production.error };

  return {
    pack: {
      name,
      description: asString(raw.description).trim(),
      ...production.data,
      graphics,
      ...(soundAssets.length ? {soundAssets} : {}),
      ...(rundown.length ? { rundown } : {}),
      ...handover,
      ...(brand ? { brand } : {}),
    },
    error: null,
  };
}

const stringRecord = (v: unknown): v is Record<string, string> => isRecord(v) && Object.values(v).every((x) => typeof x === 'string');

/**
 * A v3 pack's production data, checked before anything installs: the seed is a record, every
 * binding names a graphic of the pack, every recipe reads (`readCollectionRecipe`), and every live
 * candidate passes the writer's own check (`selectionWriteError`) against them. A v1 or v2 file
 * carrying any of it is refused, never installed without it.
 */
function packData(
  raw: Record<string, unknown>,
  names: ReadonlySet<string>,
  rundown: RundownCue[],
): { data: Pick<GraphicsPack, 'data' | 'bindings' | 'collections'> } | { error: string } {
  if (raw.data === undefined && raw.bindings === undefined && raw.collections === undefined && !rundown.some((c) => c.selection !== undefined)) return { data: {} };
  if (raw.version !== 3) return { error: 'The pack carries production data, which needs a version 3 pack.' };
  const out: Pick<GraphicsPack, 'data' | 'bindings' | 'collections'> = {};
  if (raw.data !== undefined) {
    if (!isRecord(raw.data)) return { error: 'The pack’s production data is not a record.' };
    out.data = raw.data as JsonObject;
  }
  if (raw.bindings !== undefined) {
    if (!isRecord(raw.bindings)) return { error: 'The pack’s bindings are not readable.' };
    for (const [graphic, fields] of Object.entries(raw.bindings)) {
      if (!names.has(graphic)) return { error: `The pack binds “${graphic}”, which is not a graphic in this pack.` };
      if (!stringRecord(fields)) return { error: `The pack’s bindings for “${graphic}” are not readable.` };
    }
    out.bindings = raw.bindings as ProductionBindings;
  }
  if (raw.collections !== undefined) {
    if (!Array.isArray(raw.collections)) return { error: 'The pack’s collections are not a list.' };
    for (const [i, recipe] of raw.collections.entries()) {
      const read = readCollectionRecipe(recipe);
      if (read.status !== 'ok') return { error: `Collection ${i + 1}: ${read.status === 'invalid' ? read.error : 'it was made by a newer version of NoaCG Studio'}.` };
      if (!names.has(read.recipe.graphic)) return { error: `Collection ${i + 1} is for “${read.recipe.graphic}”, which is not a graphic in this pack.` };
    }
    if (new Set(raw.collections.map((r) => (r as { id: string }).id)).size !== raw.collections.length) return { error: 'Two collections of the pack share an id.' };
    out.collections = raw.collections as CollectionRecipe[];
    // A field a collection maps never also follows a shared value (the read gate's rule).
    for (const recipe of out.collections) {
      const bound = Object.keys(recipe.fields).find((f) => out.bindings?.[recipe.graphic]?.[f] !== undefined);
      if (bound) return { error: `“${recipe.graphic}” field ${bound} is both a live candidate's and bound to a shared value.` };
    }
  }
  for (const [i, cue] of rundown.entries()) {
    if (cue.selection === undefined) continue;
    const refused = selectionWriteError(cue, out.collections, cue.graphic, out.bindings);
    if (refused) return { error: `Cue ${i + 1}: ${refused}` };
  }
  return { data: out };
}

/**
 * What installing this pack would repeat (model/productionDelivery.ts `deliveryOverlap`): the
 * production its delivery already became, or graphics a library copy of the same name may be.
 * Asked before a waiting package's Install, so the user chooses instead of finding a duplicate.
 */
export function installOverlap(
  pack: GraphicsPack,
  library: readonly GraphicDoc[] = loadGraphics(),
  shows: readonly Show[] = loadShows(),
): { production: Show | null; unidentified: string[] } {
  return deliveryOverlap(pack.graphics.map((g) => ({ name: g.template.name, origin: g.origin, template: g.template, saved: liftEmbeddedMediaToKeep(g.template) })), library, shows);
}

/** A cue's length as the file carries it, for a file `badCue` let through. */
function cueDuration(cue: Record<string, unknown>): Pick<PackCue, 'duration'> {
  const duration = deliveredDuration(cue.duration);
  return duration === null ? {} : { duration };
}

/** Whether a graphic declares the data a cue's typed values are made for: without it, Take refuses them. */
function takesTyped(template: Pick<SpxTemplate, 'ograf'> | undefined): boolean {
  const declared = readOgrafDeclared(template?.ograf);
  return declared.status === 'ok' && !!declared.fields;
}

const endsOf = (cue: Record<string, unknown>): CueAuto | null => readAuto({ auto: cue.ends as CueAuto | undefined });

/** The refusal of a cue whose timing, shortcut or typed data cannot be read, so none is installed
 *  without it; null when all can. */
function badCue(cues: unknown, inRundown: boolean): string | null {
  for (const c of Array.isArray(cues) ? cues : []) {
    if (!isRecord(c)) continue;
    const delay = c.delayMs;
    const why =
      c.duration !== undefined && deliveredDuration(c.duration) === null ? DURATION_RULE
      : c.ends !== undefined && !inRundown ? '`ends` needs the top-level rundown (`cues`), where the next cue is the one listed after it.'
      : delay !== undefined && !inRundown ? '`delayMs` needs the top-level rundown (`cues`), as the folder it counts from does.'
      : c.ends !== undefined && !endsOf(c) ? `\`ends\` must be { "after": seconds from ${AFTER_MIN_S} to ${AFTER_MAX_S}, "then": "out", "next" or "out-next" }.`
      : c.ends !== undefined && c.duration !== undefined ? 'it has both `duration` and `ends` - use one.'
      : delay !== undefined && !(typeof delay === 'number' && delay >= 0 && delay <= MAX_TOGETHER_DELAY_MS) ? `\`delayMs\` must be from 0 to ${MAX_TOGETHER_DELAY_MS}.`
      : !inRundown && (c.hotkey !== undefined || c.typed !== undefined || c.typedArgs !== undefined) ? '`hotkey`, `typed` and `typedArgs` need the top-level rundown (`cues`).'
      : c.hotkey !== undefined ? shortcutRefusal(c.hotkey)
      : null;
    const typed = (c.typed !== undefined && !typedValuesOf(c.typed)) || readTypedArgs(c.typedArgs).status === 'read-only';
    const problem = why ?? (typed ? 'its typed data cannot be read by this version of NoaCG Studio.' : null);
    if (problem) return `The cue “${asString(c.label).trim() || '?'}”: ${problem}`;
  }
  return null;
}

/** The refusal of a cue that takes the next one when install would put another row after it than the
 *  one listed there - a graphic without a cue, whose default row comes last, or a cue its folder
 *  gathers - so a cue nobody meant would air with nobody pressing anything. Null when none does. */
function movedNext(rundown: readonly RundownCue[], graphics: readonly string[], handover: Handover): string | null {
  if (!rundown.some((c) => c.ends && takesNext(c.ends.then))) return null;
  const rows = handoverRows(rundown, graphics);
  const resolved = resolveHandover(rows, handover);
  if (typeof resolved === 'string') return resolved;
  const order = gatheredOrder(rows.length, resolved);
  for (const [i, cue] of rundown.entries()) {
    if (!cue.ends || !takesNext(cue.ends.then)) continue;
    // One that only a press takes is passed by, here as on the page (model/onlyPressed.ts).
    const goes = (row: number) => row >= rundown.length || !onlyPressed(rundown[row]);
    const after = order.slice(order.indexOf(i) + 1).find(goes);
    const listed = rundown.findIndex((_, row) => row > i && goes(row));
    if ((after ?? -1) === listed) continue;
    const label = (row = -1) => (row < 0 ? 'no cue' : `“${rows[row].label}”`);
    return `The cue “${cue.label}” takes the next cue. The pack lists ${label(listed)} after it, but installed it would be ${label(after)}. List each folder's cues together, and give every graphic a cue in the rundown.`;
  }
  return null;
}

/** The timed end a pack cue installs with. */
function packCueAuto(cue: PackCue & Pick<RundownCue, 'ends'>): { auto?: CueAuto } {
  const auto = cue.ends ?? (cue.duration !== undefined ? outAfter(cue.duration) : undefined);
  return auto ? { auto } : {};
}

/** A graphic's prepared cues as the file carries them; a row without a label is skipped. */
function packCues(v: unknown): PackCue[] {
  const cues: PackCue[] = [];
  for (const cue of Array.isArray(v) ? v : []) {
    if (!isRecord(cue)) continue;
    const cueLabel = asString(cue.label).trim();
    if (!cueLabel) continue;
    cues.push({
      label: cueLabel,
      values: stringValues(cue.values),
      ...(asString(cue.note) ? { note: asString(cue.note) } : {}),
      ...cueDuration(cue),
      ...(accentColor(cue.accentColor) ? { accentColor: accentColor(cue.accentColor) } : {}),
    });
  }
  return cues;
}

/** A recipe entry's recipe, or null without a type and a design. Whether the ids exist is the
 *  build's question at install (templateFromRecipe), which answers it with a sentence. */
function parseRecipe(v: unknown): TemplateRecipe | null {
  if (!isRecord(v)) return null;
  const type = asString(v.type).trim();
  const design = asString(v.design).trim();
  if (!type || !design) return null;
  const palette = asString(v.palette).trim();
  const font = asString(v.font).trim();
  const values = stringValues(v.values);
  return { type, design, ...(palette ? { palette } : {}), ...(font ? { font } : {}), ...(Object.keys(values).length ? { values } : {}) };
}

/** What a recipe entry holds until install builds it: its name and nothing to run. */
function recipeStub(name: string): SpxTemplate {
  return {
    name,
    type: 'blank',
    resolution: DEFAULT_GRAPHICS_RESOLUTION,
    fps: DEFAULT_GRAPHICS_FORMAT.fps,
    html: '',
    css: '',
    js: '',
    fields: [],
    settings: { ...DEFAULT_SETTINGS },
    assets: [],
    layers: [],
  };
}

const isDataAsset = (v: unknown): v is AssetFile =>
  isRecord(v) && typeof v.path === 'string' && typeof v.data === 'string' && v.data.startsWith('data:');

/** The pack's brand narrowed to the look's own keys, or null when it is not one. */
function parseBrand(v: unknown): PackBrand | null {
  if (!isRecord(v) || !isRecord(v.look)) return null;
  const look = v.look;
  const p = look.palette;
  if (!isRecord(p) || ![p.accent, p.text, p.textDim, p.panel].every((c) => typeof c === 'string')) return null;
  const font = look.customFont;
  let customFont: ProjectBrand['customFont'] = null;
  if (font !== undefined && font !== null) {
    if (!isRecord(font) || typeof font.family !== 'string' || !isDataAsset(font.asset)) return null;
    customFont = font as unknown as NonNullable<ProjectBrand['customFont']>;
  }
  if (look.logo !== undefined && !isDataAsset(look.logo)) return null;
  const tokens = stringValues(look.tokens);
  const id = asString(v.id).trim();
  return {
    ...(id ? { id } : {}),
    name: asString(v.name).trim() || 'Brand',
    look: {
      styleTag: (asString(look.styleTag) || 'minimal') as ProjectBrand['styleTag'],
      palette: {
        id: asString(p.id) || 'custom',
        name: asString(p.name) || 'Brand',
        styleTags: Array.isArray(p.styleTags) ? (p.styleTags.filter((t) => typeof t === 'string') as ProjectBrand['palette']['styleTags']) : [],
        accent: p.accent as string,
        text: p.text as string,
        textDim: p.textDim as string,
        panel: p.panel as string,
      },
      fontId: typeof look.fontId === 'string' && look.fontId ? look.fontId : null,
      customFont,
      ...(Object.keys(tokens).length ? { tokens } : {}),
      ...(isDataAsset(look.logo) ? { logo: { path: look.logo.path, data: look.logo.data } } : {}),
    },
  };
}

/**
 * Build what a pack only names: each RECIPE entry becomes its template (the bridge scaffold's
 * own function), and the pack's BRAND is applied to every graphic. A pack with neither comes
 * back as it was. Throws a sentence naming the graphic when a recipe names something this build
 * does not have.
 */
export async function realizePack(pack: GraphicsPack): Promise<GraphicsPack> {
  const look = pack.brand?.look;
  if (!look && !pack.graphics.some((g) => g.recipe)) return pack;
  const graphics: PackGraphic[] = [];
  for (const { recipe, ...g } of pack.graphics) {
    let template = recipe ? await templateFromRecipe(recipe, g.template.name, look?.logo) : g.template;
    if (look) template = applyLookToTemplate(template, look);
    graphics.push({ ...g, template });
  }
  return { ...pack, graphics };
}

/**
 * Validate every graphic of a pack through the production gate. Returns the first failure as a
 * user-readable message naming the graphic, or null when the whole pack passes.
 */
export function validatePack(pack: GraphicsPack): string | null {
  for (const g of pack.graphics) {
    const result = publishGate(g.template, true);
    if (!result.ok) {
      const first = result.errors[0];
      return `“${g.template.name}” failed validation: ${first?.message ?? 'unknown error'}`;
    }
  }
  return null;
}

/**
 * Install a validated pack: every graphic to the library, pooled into one production
 * (model/templateSet.ts — the same claimed-write path the wizard's kit uses), then the
 * pack's playout intent applied on top: explicit layers, and the prepared cue rundown.
 *
 * Returns the production, THROWS with a user-readable message on any failure. Callers show
 * the message and navigate on the returned show — nothing here touches the editor.
 */
export async function installPack(
  pack: GraphicsPack,
  dest?: ProductionDest,
  /** Where the pack came from, stamped on every graphic it creates (community shelf, spec D7).
   *  Without it, each graphic keeps the stamp its file entry carries. */
  fromPack?: PackStamp,
): Promise<Show> {
  // A pack's production data is a whole production's: its seed, live tree and candidates go into
  // a production of their own, never over one that has its own.
  if ((pack.data || pack.bindings || pack.collections) && dest?.kind === 'existing') throw new Error('This pack carries its production’s data, so it installs as a new production.');
  // Its folders and pins are a new production's set-up; one someone already runs keeps its own.
  if (hasHandover(pack) && dest?.kind === 'existing') throw new Error('This pack carries folders and pins, so it installs as a new production.');
  pack = await realizePack(pack);
  const failure = validatePack(pack);
  if (failure) throw new Error(failure);
  for (const a of pack.soundAssets ?? []) {
    const blob = dataUrlToBlob(a.data);
    const asset = await readSound(new File([blob],a.ref.name,{type:a.ref.mime}));
    const ref = await rememberSound(asset);
    if (ref.hash !== a.ref.hash || ref.bytes !== a.ref.bytes) throw new Error(`Pack sound changed: ${a.ref.name}`);
  }

  const templates = pack.graphics.map((g) => g.template);
  // A graphic a save already delivered is POOLED from the library, not saved again: the package and
  // the save are one delivery of it (its item identity says so). Everything else is a new record,
  // carrying the identity on, so a later Install of the same graphic finds this one.
  const library = loadGraphics();
  let made: string | undefined;
  let show: Show;
  try {
    show = await saveTemplateSetToProduction(
      templates,
      pack.name,
      dest ?? { kind: 'new', name: pack.name },
      pack.graphics.map((g) => fromPack ?? g.fromPack),
      {
        reuse: pack.graphics.map((g) => deliveredCopy({ ...g, saved: liftEmbeddedMediaToKeep(g.template) }, library)),
        origins: pack.graphics.map((g) => g.origin),
        finish: (id) => fillProduction(pack, made = id),
      },
    );
  } catch (error) {
    // A new production that failed is not stored, whatever the page still shows of it.
    if (made && dest?.kind !== 'existing') clearLiveData(made);
    throw error;
  }
  return loadShows().find((s) => s.id === show.id) ?? show;
}

/** The pack's playout intent, applied over the defaults the pool assign gave. Pool entries are found
 *  by NAME — `addGraphicToShow` keys the pool on it, and the parser refused duplicates, so the lookup
 *  is exact. Throws a sentence on the first refusal. */
function fillProduction(pack: GraphicsPack, showId: string): void {
  const installed = loadShows().find((s) => s.id === showId);
  if (!installed) throw new Error('The production could not be read back after saving.');

  // The whole-show rundown, when the pack carries one: ONE ordered write (setShowCues).
  // A pool graphic the rundown never names keeps a seeded default cue at the end - the
  // rundown is the production's only list, so a row-less graphic would be unreachable.
  if (pack.rundown?.length) {
    const byName = new Map(installed.graphics.map((p) => [p.name, p]));
    const ordered = pack.rundown.map((cue) => ({
      sourceId: byName.get(cue.graphic)!.id,
      label: cue.label,
      values: cue.values,
      ...(cue.note ? { note: cue.note } : {}),
      ...(accentColor(cue.accentColor) ? { accentColor: accentColor(cue.accentColor) } : {}),
      ...packCueAuto(cue),
      ...(cue.delayMs ? { delayMs: cue.delayMs } : {}),
      ...(cue.hotkey ? { hotkey: cue.hotkey } : {}),
      ...handOrderedMember(cue.handOrdered),
      ...onlyPressedMember(cue),
      ...askFirstMember(cue),
      ...(cue.typed ? { typed: cue.typed } : {}),
      ...(cue.typedArgs ? { typedArgs: cue.typedArgs } : {}),
    }));
    const covered = new Set(pack.rundown.map((c) => c.graphic));
    for (const p of installed.graphics) {
      if (!covered.has(p.name)) ordered.push({ sourceId: p.id, label: p.name, values: {} });
    }
    const { error } = setShowCues(showId, ordered);
    if (error) throw new Error(error);
  }

  installData(pack, showId);
  installHandover(pack, showId);

  for (const g of pack.graphics) {
    const pooled = installed.graphics.find((p) => p.name === g.template.name);
    if (!pooled) continue;
    if (g.sounds) { const result = setGraphicSounds(showId,pooled.id,g.sounds,JSON.stringify(pooled.soundConfig ?? null)); if(result.error) throw new Error(result.error); }
    if (g.layer !== undefined) setShowGraphicLayer(showId, pooled.id, g.layer);
    if (g.accentColor) setGraphicColor(showId, pooled.id, g.accentColor);
    if (g.cues.length) {
      // Every new pool graphic arrives with one auto-seeded cue (docs/CLOUD_PLAYOUT.md §2).
      // The pack's FIRST cue takes that slot over rather than leaving a default beside it;
      // the rest append in order.
      const [first, ...rest] = g.cues;
      const seeded = loadShows()
        .find((s) => s.id === showId)
        ?.cues?.find((c) => c.sourceId === pooled.id);
      if (seeded) {
        updateShowCue(showId, seeded.id, {
          label: first.label,
          values: first.values,
          ...(first.note ? { note: first.note } : {}),
        });
        if (first.accentColor) setCueAccentColor(showId, seeded.id, first.accentColor);
        const { auto } = packCueAuto(first);
        if (auto) setCueAuto(showId, seeded.id, auto);
      } else {
        addPackCue(showId, pooled.id, first);
      }
      for (const cue of rest) addPackCue(showId, pooled.id, cue);
    }
  }

  // The production is IN the pack's brand when this account has that look (a file from another
  // account carries the look's data, already applied above, but not a look this one can name).
  const brandId = pack.brand?.id;
  if (brandId && loadLooks().some((l) => l.id === brandId)) setShowBrand(showId, brandId);
}

/** One of the pack's prepared cues, last in the rundown. Throws when it is refused. */
function addPackCue(showId: string, graphicId: string, cue: PackCue): void {
  const { error } = addShowCue(showId, graphicId, { ...cue, ...packCueAuto(cue) });
  if (error) throw new Error(error);
}

/** A v3 pack's production data onto its new production: the seed, which the live tree starts from
 *  as Reset to seed would make it, the shared bindings, then the recipes with the candidate cues
 *  that select from them (one write). Throws a sentence on the first refusal. */
function installData(pack: GraphicsPack, showId: string): void {
  if (pack.data) {
    setShowSeedData(showId, pack.data);
    saveLiveData(showId, pack.data);
  }
  if (pack.bindings) {
    const entries = Object.entries(pack.bindings).flatMap(([graphic, fields]) => Object.entries(fields).map(([fieldId, path]) => ({ graphic, fieldId, path })));
    const stored = setFieldBindings(showId, entries).find((s) => s.id === showId)?.bindings ?? {};
    if (entries.some((e) => stored[e.graphic]?.[e.fieldId] !== e.path)) throw new Error('The pack’s data connections could not all be made.');
  }
  if (pack.collections?.length) {
    const cues = loadShows().find((s) => s.id === showId)?.cues ?? [];
    // `setShowCues` wrote the rundown in order, so the pack's row i is the production's cue i.
    const selections = new Map((pack.rundown ?? []).flatMap((c, i) => (c.selection && cues[i] ? [[cues[i].id, c.selection] as const] : [])));
    const { error } = setShowSelections(showId, pack.collections, selections, selectionCheck);
    if (error) throw new Error(error);
  }
}

/** A pack's folders and pins onto its new production, after the rundown and data are written (the
 *  data step addresses cues by position, which folders may change): each folder through the
 *  studio's own New folder from selection, then its mode, then one profile write with the pins in
 *  order. Throws a sentence on the first refusal. */
function installHandover(pack: GraphicsPack, showId: string): void {
  if (!hasHandover(pack)) return;
  const show = loadShows().find((s) => s.id === showId);
  const cues = show?.cues ?? [];
  // `setShowCues` wrote the rundown, then a row per graphic it never names, in pool order.
  const pool = (show?.graphics ?? []).map((g) => g.name);
  const resolved = resolveHandover(handoverRows(pack.rundown ?? [], pool), pack);
  if (typeof resolved === 'string') throw new Error(resolved);
  const folderIds: string[] = [];
  for (const f of resolved.folders) {
    const made = addFolderFromSelection(showId, f.rows.map((r) => cues[r].id), f.name);
    if (made.error || !made.folderId) throw new Error(made.error ?? `The folder “${f.name}” could not be made.`);
    if (f.mode !== 'manual') {
      const moded = setFolderMode(showId, made.folderId, f.mode);
      if (moded.error) throw new Error(moded.error);
    }
    folderIds.push(made.folderId);
  }
  if (!resolved.pins.length) return;
  const profile = resolved.pins.reduce<ShowProfile | undefined>(
    (p, pin) => pin.kind === 'graphic'
      ? withPinnedGraphic(p, pin.graphic, true, pool)
      : withPinnedItem(p, pin.kind === 'cue' ? { kind: 'cue', id: cues[pin.row].id } : { kind: 'folder', id: folderIds[pin.folder] }, true),
    show?.profile,
  );
  if (profile && setShowProfile(showId, profile).refused) throw new Error('The pack’s pins could not be saved.');
}

/** An asset stored as a Blob has no JSON form — embed it, the way every export does. */
async function assetAsDataUrl(asset: AssetFile): Promise<AssetFile> {
  if (typeof asset.data === 'string') return asset;
  const data = await new Promise<string>((resolvePromise, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolvePromise(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(asset.data as Blob);
  });
  return { path: asset.path, data };
}

/**
 * Serialize a live production back into the pack file shape — the EXPORT half of the round
 * trip, which is what makes the format a way to share whole productions rather than a one-way
 * loader for shipped packs. Templates come from the LIBRARY (what actually ships — the same
 * resolution every production export uses); the cue rundown exports as the top-level ordered
 * list. The returned object stringifies straight into a `<name>.noacgpack.json`.
 */
/** One template as a pack-file graphic entry (assets inlined as data URLs). */
export async function packGraphicEntry(
  template: SpxTemplate,
  opts: { name?: string; layer?: number; cues?: PackCue[] } = {},
): Promise<PackGraphicFile> {
  template = await materializeSoundAssets(template);
  return {
    name: opts.name ?? template.name,
    type: template.type,
    ...(opts.layer !== undefined ? { layer: opts.layer } : {}),
    html: template.html,
    css: template.css,
    js: template.js,
    ...(template.assets.length
      ? {
          assets: (await Promise.all(template.assets.map(assetAsDataUrl))).map((a) => ({
            path: a.path,
            data: typeof a.data === 'string' ? a.data : '',
          })),
        }
      : {}),
    resolution: { width: template.resolution.width, height: template.resolution.height },
    fps: template.fps,
    ...(opts.cues?.length ? { cues: opts.cues } : {}),
    ...(template.foreign !== undefined ? { foreign: template.foreign } : {}),
    // Its OGraf declaration, on an HTML graphic too: a cue's typed data is made for it.
    ...(template.ograf ? { ograf: template.ograf } : {}),
  };
}

/**
 * The production's folders and pins as the pack names them (#3635), and what had to be left out.
 * The rule: the file never carries a name its own import refuses. A cue is named by the label it
 * is built under (`handoverRows`, so a cue-less graphic's default row counts), and only a label no
 * other row shares can name it. A folder travels with the cues a pack carries (a clip or control
 * cue is no pack cue), all of them or none: it is left out when one of them has a shared label,
 * when it plays through (a pack's folders play graphics), when they do not stand together (an
 * import would move them), or when its name is blank, too long or already taken. A pin travels
 * when its cue or folder does; one on a cue the pack does not carry or a gone folder goes quietly,
 * and so does a folder with no cue the pack carries (nothing to name).
 */
export function packHandover(
  show: Show,
  cues: ReadonlyArray<{ graphic: string; label: string }>,
  exported: readonly ShowCue[],
): { handover: Handover; leftOut: string[] } {
  const rows = handoverRows(cues, show.graphics.map((g) => g.name));
  const count = new Map<string, number>();
  for (const r of rows) count.set(r.label, (count.get(r.label) ?? 0) + 1);
  const labelOf = (i: number): string | null => (count.get(rows[i].label) === 1 ? rows[i].label : null);
  const leftOut: string[] = [];
  const live = new Map((show.folders ?? []).map((f) => [f.id, f]));
  const folders: HandoverFolder[] = [];
  const written = new Map<string, string>(); // folder id -> name in the file
  const seen = new Set<string>();
  for (const id of new Set(exported.flatMap((c) => (c.folderId && live.has(c.folderId) ? [c.folderId] : [])))) {
    const f = live.get(id)!;
    const name = f.name.trim();
    const at = exported.flatMap((c, i) => (c.folderId === id ? [i] : []));
    const labels = at.map(labelOf);
    const why =
      f.mode === 'through' ? 'Play through'
      : labels.includes(null) ? 'shared cue label'
      : at[at.length - 1] - at[0] !== at.length - 1 ? 'cues apart'
      : !name ? 'no name'
      : name.length > HANDOVER_LIMITS.name ? 'name too long'
      : seen.has(name) ? 'shared folder name'
      : folders.length >= HANDOVER_LIMITS.folders ? 'too many folders'
      : null;
    if (why) {
      leftOut.push(`folder “${name || f.name}” (${why})`);
      continue;
    }
    seen.add(name);
    written.set(id, name);
    folders.push({ name, cues: labels as string[], ...(f.mode === 'together' ? { mode: 'together' as const } : {}) });
  }
  const pins: HandoverPin[] = [];
  const pinned = new Set<string>();
  for (const p of pinnedItemsOf(show.profile)) {
    let pin: HandoverPin | null = null;
    if (p.kind === 'folder') {
      // A folder left out is already named; its pin goes with it.
      const name = written.get(p.id);
      if (name) pin = { folder: name };
    } else {
      const i = exported.findIndex((c) => c.id === p.id);
      if (i < 0) continue;
      const label = labelOf(i);
      if (!label) {
        leftOut.push(`pin “${rows[i].label}” (shared cue label)`);
        continue;
      }
      pin = { cue: label };
    }
    if (!pin) continue;
    const key = `${p.kind}:${pinTarget(pin)}`;
    if (pinned.has(key)) continue;
    pinned.add(key);
    if (pins.length >= HANDOVER_LIMITS.pins) {
      leftOut.push(`pin “${pinTarget(pin)}” (too many pins)`);
      continue;
    }
    pins.push(pin);
  }
  // The live controls kept on screen are pinned by their graphic's name, which the pack keeps.
  const names = new Set(show.graphics.map((g) => g.name));
  for (const graphic of pinnedGraphicsOf(show.profile)) {
    if (!names.has(graphic)) continue;
    if (pins.length < HANDOVER_LIMITS.pins) pins.push({ graphic });
    else leftOut.push(`pin “${graphic}” (too many pins)`);
  }
  const handover: Handover = { ...(folders.length ? { folders } : {}), ...(pins.length ? { pins } : {}) };
  // The import's own check, last: should it still refuse, the file carries neither.
  if (hasHandover(handover) && handoverProblem(handover, cues, show.graphics.map((g) => g.name))) {
    return { handover: {}, leftOut: [...leftOut, ...folders.map((f) => `folder “${f.name}”`), ...pins.map((p) => `pin “${pinTarget(p)}”`)] };
  }
  return { handover, leftOut };
}

/**
 * Each exported cue's timed end as the pack writes it, and what had to be left out. The rule: an
 * imported cue never takes by itself a cue the original would not. The import could, where the row
 * after it is a typed cue (which a timed end never takes, but which a build from before typed data
 * travelled imports as a plain one) or the default row of a graphic with no cue (which import adds last). Such an ending keeps its Out, if it
 * has one, and loses its Next, which took nothing here either.
 */
function packTimings(show: Show, exported: readonly ShowCue[]): { timings: Pick<RundownCue, 'duration' | 'ends'>[]; leftOut: string[] } {
  const leftOut: string[] = [];
  const addsRow = show.graphics.some((g) => !exported.some((c) => c.sourceId === g.id));
  const timings = exported.map((cue, i): Pick<RundownCue, 'duration' | 'ends'> => {
    const auto = readAuto(cue);
    if (!auto) {
      if (cue.auto) leftOut.push(`timing of “${cue.label}”`);
      return {};
    }
    if (!takesNext(auto.then)) return { duration: auto.after };
    const after = exported[i + 1];
    const wouldTake = after ? after.selection === undefined : addsRow;
    if (!wouldTake || (after && after.id === nextGraphicCue(show.cues ?? [], cue.id))) return { ends: auto };
    leftOut.push(`Next cue after “${cue.label}”`);
    return playsOut(auto.then) ? { duration: auto.after } : {};
  });
  return { timings, leftOut };
}

/** Whole parts of a production that the file has no place for (#5410). A duplicate keeps each of them. */
export function packMissingParts(show: Pick<Show, 'datasets' | 'dashboardPages' | 'sources' | 'questions'>): string[] {
  const counted = (n: number | undefined, one: string): string[] => (n ? [`${n} ${one}${n === 1 ? '' : 's'}`] : []);
  return [
    ...counted(show.datasets?.length, 'table'),
    ...(show.dashboardPages?.length ? ['the dashboard'] : []),
    ...counted(show.sources?.length, 'linked data source'),
    ...counted(show.questions?.length, 'audience question'),
  ];
}

/** What the export dialog says of what the pack left out, or '' when nothing was: the whole `parts`, all
 *  of them, and then the smaller things of the rundown. */
export function packLeftOutNote(leftOut: readonly string[], parts: readonly string[] = []): string {
  if (parts.length) {
    const all = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
    const rest = packLeftOutNote(leftOut).replace('Left out:', 'Also left out:');
    return [`Left out: ${all}. For a copy with everything, use “Duplicate production” in its menu on Home.`, rest].filter(Boolean).join(' ');
  }
  if (!leftOut.length) return '';
  const shown = leftOut.slice(0, 2);
  const rest = leftOut.length - shown.length;
  return `Left out: ${rest > 0 ? `${shown.join(', ')} and ${rest} more` : leftOut.length === 2 ? shown.join(' and ') : shown[0]}.`;
}

export async function buildPack(
  show: Show,
  /** Told what the pack leaves out of the rundown. */
  onLeftOut?: (leftOut: string[]) => void,
): Promise<Record<string, unknown>> {
  const library = loadGraphics();
  const graphics: PackGraphicFile[] = [];
  const soundAssets: NonNullable<GraphicsPack['soundAssets']> = [];
  for (const g of show.graphics) {
    // The copy (live-publishing G1); with sounds, the pack carries them itself, as before.
    const template = g.soundConfig ? g.template : templateForSavedGraphic(g, library);
    const entry = await packGraphicEntry(template, { name: g.name, layer: graphicLayer(g) });
    const color = accentColor(show.graphicColors?.[g.id]);
    if (color) entry.accentColor = color;
    // A graphic installed from the community shelf stays one through Export and Import.
    const stamp = packStampFor(g, library);
    if (stamp) entry.fromPack = stamp;
    if (g.soundConfig) {
      if (!isProductionSounds(g.soundConfig)) throw new Error(`Unreadable sounds: ${g.name}`);
      entry.sounds = g.soundConfig;
      for (const ref of g.soundConfig.assets) if (!soundAssets.some(a=>a.ref.hash === ref.hash)) soundAssets.push({ref,data:await blobToDataUrl(await soundBlob(ref))});
    }
    graphics.push(entry);
  }
  const byId = new Map(show.graphics.map((g) => [g.id, g.name]));
  // An orphaned cue has nothing to import into.
  const exported = (show.cues ?? []).filter((cue) => byId.has(cue.sourceId));
  const { timings, leftOut: untimed } = packTimings(show, exported);
  // What this build cannot read, or the import would refuse, is named instead of written.
  const unkept: string[] = [];
  const kept = exported.map((cue): Pick<RundownCue, 'hotkey' | 'typed' | 'typedArgs'> => {
    const typed = takesTyped(show.graphics.find((g) => g.id === cue.sourceId)?.template) ? typedValuesOf(cue.typed) : null;
    const args = readTypedArgs(cue.typedArgs);
    if ((cue.typed !== undefined && !typed) || args.status === 'read-only') unkept.push(`typed data of “${cue.label}”`);
    const key = cue.hotkey && !shortcutRefusal(cue.hotkey) ? cue.hotkey : null;
    if (cue.hotkey && !key) unkept.push(`shortcut of “${cue.label}”`);
    return {
      ...(key ? { hotkey: key } : {}),
      ...(typed ? { typed: structuredClone(typed) } : {}),
      ...(args.status === 'ok' ? { typedArgs: structuredClone(args.args) } : {}),
    };
  });
  const cues = exported.map((cue, i) => {
    const delayMs = togetherDelayMs(cue);
    return {
      graphic: byId.get(cue.sourceId)!,
      label: cue.label,
      // A live candidate travels as its record; a later version's is left as it is, and the
      // importing build judges it.
      ...(cue.selection !== undefined ? { selection: structuredClone(cue.selection) } : {}),
      values: { ...cue.values },
      ...(cue.note ? { note: cue.note } : {}),
      ...timings[i],
      ...(delayMs ? { delayMs } : {}),
      ...(accentColor(cue.accentColor) ? { accentColor: accentColor(cue.accentColor) } : {}),
      ...handOrderedMember(cue.handOrdered),
      ...onlyPressedMember(cue),
      ...askFirstMember(cue),
      ...kept[i],
    };
  });
  // The production's data (v3): its seed, its bindings and its recipes, never a source, so the
  // file carries no connector, address or credential and an import rebinds explicitly.
  const pooled = new Set(show.graphics.map((g) => g.name));
  const bindings = Object.entries(structuredClone(show.bindings ?? {})).filter(([graphic, fields]) => pooled.has(graphic) && Object.keys(fields).length > 0);
  // A recipe of a later version always travels, so the file is refused on import, never flattened.
  const collections = structuredClone(show.collections ?? []).filter((r) => readCollectionRecipe(r).status === 'read-only' || pooled.has((r as { graphic?: unknown }).graphic as string));
  const data = {
    ...(show.data && Object.keys(show.data).length ? { data: structuredClone(show.data) } : {}),
    // Bindings of a graphic no longer in the pool bind nothing, and would make the file refused.
    ...(bindings.length ? { bindings: Object.fromEntries(bindings) } : {}),
    // Likewise a recipe whose graphic has gone (its cues went with it).
    ...(collections.length ? { collections } : {}),
  };
  // Folders and pins (format v1, additive). A build that knows no graphic pin refuses one.
  const { handover, leftOut } = packHandover(show, cues, exported);
  // Never carried (docs/work-specs/playout-adjustments/spec.md, "Lifecycle").
  if (show.graphics.some((g) => g.adjust !== undefined) || show.cues?.some((c) => c.adjust !== undefined)) leftOut.unshift('the cues’ adjustments');
  leftOut.push(...untimed, ...unkept);
  const others = (show.cues ?? []).filter((c) => !isGraphicCue(c)).length;
  if (others) leftOut.unshift(others === 1 ? '1 cue that is not a graphic' : `${others} cues that are not graphics`);
  if (leftOut.length) onLeftOut?.(leftOut);
  return {
    format: PACK_FORMAT,
    version: Object.keys(data).length || cues.some((c) => 'selection' in c) ? 3 : soundAssets.length ? 2 : 1,
    name: show.name,
    description: '',
    graphics,
    ...(soundAssets.length ? {soundAssets} : {}),
    ...(cues.length ? { cues } : {}),
    ...handover,
    ...data,
  };
}

/** The download name: readable slug + the extension that says what the file is. */
export function packFileName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'pack'}.noacgpack.json`;
}
