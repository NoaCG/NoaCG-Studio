// Export target registry. Each target transforms the template into a downloadable zip
// package: SPX (folder), HTML overlay (single autoplay html for OBS/vMix browser sources),
// CasparCG (single self-contained html), OGraf (manifest + Web Component), LiveOS (the
// OGraf package with NetOn.Live install steps — LiveOS's graphics engine is OGraf-compliant).

import type { AppliedAppearance } from '../control/cueAdjust';
import type JSZip from 'jszip';
import type { SpxTemplate } from '../model/types';
import type { ControlEntry } from '../model/library';

export interface ExportContext {
  /** The Data panel's sample values (field id → value) at export time — targets with no
   *  playout server (the HTML overlay) bake these in as the on-load data. */
  sampleData?: Record<string, string>;
  /** The graphic's saved control-panel ENTRIES, resolved from the library by the caller — baked
   *  into the bundled controlpanel.html as a data switcher (docs/SAVED_CONTENT_MODEL.md §4).
   *  Absent when the working project has no library link (never saved), which is the only
   *  honest answer there: entries are authored on the RECORD, not on the code. */
  entries?: ControlEntry[];
  /** OGraf playout intent. Other targets ignore it. */
  graphicUsage?: GraphicUsage;
  /** The production's PLACE AND SIZE for this graphic (docs/work-specs/playout-adjustments/spec.md,
   *  phase 1b): its default resolved at export, baked so the file shows it from load
   *  (control/appearanceRuntime.ts `bakeAppearance`). An identity bakes nothing. Present at all, an identity
   *  included, means the production holds place and size for this graphic, so a relay receiver
   *  also applies what the controller's rows carry. Absent: the package is what it always was. */
  appearance?: AppliedAppearance;
  /** The HTML overlay only: drawn at rest from load, no entrance, no automatic Out, deaf to OBS's
   *  show and hide (docs/work-specs/obs-scenes/spec.md OS3 M11). `'off'`: settled the same way, but
   *  off from load until a play (an on-demand scene graphic, obs-scene-operations AC-8). Absent: the
   *  file is today's. */
  settled?: boolean | 'off';
  /** The HTML overlay only: this graphic's folder ships inside a production, whose controller takes
   *  it, so its own texts give no address that plays by itself (#4154). */
  inProduction?: boolean;
  /** Called with one short line the user should read beside the success message, such as a font
   *  licence that could not be fetched (export/googleFontLicences.ts). The export still completes. */
  onNotice?: (line: string) => void;
}

export type GraphicUsage = 'live' | 'post-production' | 'both';

export interface ExportTarget {
  id: string;
  label: string;
  description: string;
  /** Success line shown after a download. Each target speaks for its own workflow — SPX says
   *  "drop the folder in", a browser-source target says "add the .html as a source", etc. */
  successMessage: string;
  build: (template: SpxTemplate, ctx?: ExportContext) => Promise<JSZip>;
  /** A target whose graphic also leaves as ONE page with nothing beside it, no zip (#5072). */
  oneFile?: {
    /** Why this graphic cannot, for the person exporting it; null when it can. */
    refusal: (template: SpxTemplate) => string | null;
    successMessage: string;
    build: (template: SpxTemplate, ctx?: ExportContext) => Promise<string>;
  };
}

// Imported AFTER the interfaces so targets can import types from here without a cycle.
import { spxTarget } from './targets/spxStarter';
import { htmlOverlayTarget } from './targets/htmlOverlay';
import { h2rTarget } from './targets/h2r';
import { casparTarget } from './targets/casparcg';
import { ografTarget } from './targets/ograf';
import { liveosTarget } from './targets/liveos';

import { foreignPackageZip } from './targets/ografForeign';
import { foreignExportRefusal, isForeignGraphic } from '../model/foreignPackage';
import { upgradeSoundRuntime } from '../assets/productionSounds';
import { licenceOfflineNotice, withGoogleFontLicences } from './googleFontLicences';

/** A graphic saved before the current sound runtime still carries the V1 one, which refuses every
 *  command once a sound fails (#3094). Every target ships the current runtime; a template already
 *  on it passes through untouched. */
function withCurrentSoundRuntime(template: SpxTemplate): SpxTemplate {
  const js = upgradeSoundRuntime(template.js);
  return js === template.js ? template : { ...template, js };
}

/** A stranger's OGraf package (model/foreignPackage.ts) leaves only as itself: the OGraf target
 *  hands back its own bytes, verified first, and every other target refuses it, since nothing here
 *  can rebuild somebody else's Graphic for another host. */
const foreignAware = (target: ExportTarget): ExportTarget => {
  // A Google font picked before #3080 gains its licence here (#3104), so every target ships it.
  const current = (template: SpxTemplate, ctx?: ExportContext) =>
    withGoogleFontLicences(withCurrentSoundRuntime(template), (families) => ctx?.onNotice?.(licenceOfflineNotice(families)));
  const { oneFile } = target;
  return {
    ...target,
    build: async (template, ctx) => {
      if (!isForeignGraphic(template)) return target.build(await current(template, ctx), ctx);
      if (target.id === 'ograf') return foreignPackageZip(template);
      throw new Error(foreignExportRefusal(template.name));
    },
    ...(oneFile && {
      oneFile: {
        ...oneFile,
        build: async (template, ctx) => {
          if (isForeignGraphic(template)) throw new Error(foreignExportRefusal(template.name));
          return oneFile.build(await current(template, ctx), ctx);
        },
      },
    }),
  };
};

/** In the order every picker lists them. The FIRST is what a picker opens on until somebody has
 *  chosen: OBS, which most newcomers have, with SPX right under it. */
export const EXPORT_TARGETS: ExportTarget[] = [htmlOverlayTarget, spxTarget, h2rTarget, casparTarget, ografTarget, liveosTarget].map(foreignAware);
/** The targets a graphic can leave by: all of them, or OGraf alone for a stranger's package. */
export const exportTargetsFor = (template: SpxTemplate): ExportTarget[] =>
  isForeignGraphic(template) ? EXPORT_TARGETS.filter((t) => t.id === 'ograf') : EXPORT_TARGETS;
