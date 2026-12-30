// The bridge client: opens `${NOACG_URL}/bridge` in the contained context, checks the protocol
// version, and wraps every bridge function (src/bridge/bridgeApi.ts) as a typed call through
// page.evaluate. ONE bridge page per process - the MCP server keeps it warm across tool calls.
//
// Binary crosses the boundary as base64 strings (the package zip in, the package zip out, PNG
// thumbnails); everything else is plain JSON - an SpxTemplate is JSON (its assets are data URLs).

import type { Page } from 'playwright-core';
import { keptPageFolder, noacgUrl, SUPPORTED_BRIDGE_V } from './config.js';
import { launchBrowser, newBenchContext, SiteUnreachable, withTimeout, type BenchContext, type Site } from './browser.js';
import { findKeptPage, noteSite, type PageBuild } from './keptPage.js';

// ── The bridge's shapes (mirrors src/bridge/bridgeApi.ts; kept loose where the CLI only prints) ──

export interface BridgeHello {
  channel: string;
  v: number;
  app: { commit: string; ref: string } | null;
  origin: string;
}

export interface ValidationIssue {
  rule: string;
  message: string;
}
export interface ValidationResult {
  ok: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}
export interface ReadinessRow {
  id: string;
  label: string;
  state: 'pass' | 'warn' | 'fail' | 'untested';
  messages: ValidationIssue[];
}
export interface BridgeValidation {
  ok: boolean;
  gate: ValidationResult;
  bench: ValidationResult | null;
  benchSkipped: string | null;
  merged: ValidationResult;
  readiness: ReadinessRow[];
  unclaimed: ValidationIssue[];
  /** How much text each field takes, one line a field; absent from an older deployment. */
  textRoomLines?: string[];
  /** Per playout engine (src/validation/engineSupport.ts EngineReport): `missing` is what that
   *  engine cannot render, each with the line it was found on. */
  engines: Array<{ engine: { label: string }; verdict: string; missing?: Array<{ feature: { label: string; since: number; where: string }; line: number; source: string }> }>;
  engineHeadline: string;
  text: string;
}

export interface SpxTemplate {
  name: string;
  type: string;
  resolution: { width: number; height: number; label?: string };
  fps: number;
  html: string;
  css: string;
  js: string;
  fields: Array<{ field: string; ftype: string; title: string; value: string; extension?: string; items?: Array<{ text: string; value: string }> }>;
  settings: Record<string, string>;
  assets: Array<{ path: string; data: string }>;
  layers: unknown[];
}

export interface FieldDescriptor {
  key: string;
  label: string;
  kind: string;
  defaultValue: string | number;
  options?: Array<{ label: string; value: string }>;
}
export interface ControlButton {
  event: string;
  label: string;
  section?: string;
  payload?: string[];
  /** Field ids whose current value, moved by the delta, rides the event (a goal's +1). */
  adjust?: Record<string, number>;
  /** The lowest figure a lowering press leaves in an `adjust` field. */
  min?: Record<string, number>;
  /** Field ids set to the figure the control declares (a "New game" back to 0). */
  set?: Record<string, string>;
  /** List field id -> source field id whose value is added as a line / taken out. */
  add?: Record<string, string>;
  remove?: Record<string, string>;
  destructive?: boolean;
}
export interface BridgeInspection {
  descriptors: FieldDescriptor[];
  buttons: ControlButton[];
  stateGroups: Array<{ id: string; states: Array<{ id: string; name: string }> }>;
  steps: { count: number; stepped: boolean };
  /** The panel as PREP and LIVE (src/control/livePanel.ts). Absent from an older bridge. */
  panel?: {
    controls: Array<{ event: string; label: string; pick?: { field: string; options: Array<{ label: string; value: string }> } }>;
    steppers: string[];
    prep: string[];
  };
  /** What a production's Adjust can change on it, in one line. Absent from an older bridge. */
  adjustable?: string;
  /** The Interaction pickers that offer it (by name) and the ones it nearly fits, with the
   *  titles it lacks (src/control/interactionFit.ts). Absent from an older bridge. */
  interaction?: { fits: string[]; near: Array<{ picker: string; missing: string[] }> };
  notes: string[];
}

export interface ScaffoldStyle {
  palette?: string;
  fontId?: string;
  zone?: string;
  sizeScale?: number;
  typeScale?: number;
  resolution?: { width: number; height: number };
  fps?: number;
}
export interface NeutralFieldSpec {
  label: string;
  kind: string;
  value?: string;
  options?: Array<{ label: string; value: string }>;
}
export type ScaffoldRequest =
  | { type: string; design?: string; name?: string; values?: Record<string, string>; style?: ScaffoldStyle }
  | { fields: NeutralFieldSpec[]; name?: string; style?: ScaffoldStyle }
  | { svg: string; fileName?: string; fill?: boolean; as?: string; name?: string; style?: ScaffoldStyle };
/** The SVG import's mapping step as data (src/components/wizard/import/svgDefault.ts). */
export interface SvgMapping {
  behaviour: string | null;
  proposed?: { behaviour: string; needs: string[] };
  boxes: Array<{ role: string; row?: string; layer: string | null; nameIt?: string; filledBecause?: string }>;
  empty: number;
  spare: number;
  filled?: number;
  from?: 'names' | 'drawing' | 'told';
  looksLike?: string[];
}
export interface ScaffoldResult {
  template: SpxTemplate;
  notes: string[];
  mapping?: SvgMapping;
}

/** A Photoshop file opened in the page (src/assets/psd/index.ts). */
export interface PsdStructure {
  width: number;
  height: number;
  mode: string;
  bits: number;
  artboards: string[];
  layers: number;
}
export interface PsdLayer {
  name: string;
  path: string[];
  state: 'editable' | 'picture' | 'not kept';
  notes: string[];
  hidden?: true;
  box?: { left: number; top: number; right: number; bottom: number };
  joined?: string[];
}
export interface PsdConverted extends Omit<PsdStructure, 'layers'> {
  artboard?: string;
  svg: string;
  layers: PsdLayer[];
  typefaces: Array<{ name: string; family: string; weight: number; carried: boolean; layers: string[] }>;
  pictureBytes: number;
  /** The finished picture is see-through nowhere: over video it stands in a box. */
  pictureOpaque?: boolean;
}
export interface PsdComparison {
  result: 'agrees' | 'differs' | 'not compared';
  share?: number;
  layers: Array<{ name: string; share: number }>;
  unchecked: string[];
  standIn: string[];
  notes: string[];
  /** Layers that stand as drawn at first and elsewhere once the graphic has settled. */
  moves?: string[];
  /** How much of the picture differs then. */
  settledShare?: number;
}
export interface PsdShot {
  png: string;
  box: { x: number; y: number; width: number; height: number };
}
export interface PsdPage {
  structure(timeoutMs: number): Promise<PsdStructure>;
  convert(artboard: string | undefined, timeoutMs: number): Promise<PsdConverted>;
  picturePart(from: number, to: number): Promise<string>;
  compare(shots: { black: PsdShot; white: PsdShot }): Promise<PsdComparison>;
}

export interface OgrafPackageRead {
  manifestPath: string;
  manifest: Record<string, unknown>;
  errors: string[];
  noacg: { type: string; source?: { html: string; css: string; js: string }; sourceHash: string } | null;
  stale: boolean;
  files: string[];
  contract: { descriptors: FieldDescriptor[]; buttons: ControlButton[]; steps: { count: number; stepped: boolean }; notes: string[] };
}
export interface PackageRead {
  kind: 'noacg' | 'spx' | 'ograf';
  imported: { template: SpxTemplate; noacg?: { type: string | null; sourceHash: string | null; stale: boolean } | null } | null;
  ograf: OgrafPackageRead | null;
  /** One of NoaCG's whose graphic.mjs was changed by hand. Absent from an older page. */
  componentEdited?: boolean;
}

/** Said by every `validate` that reads such a package. */
export const COMPONENT_EDITED = 'graphic.mjs was changed by hand, so it was checked as it is and not made again from the html, css and js files. To work on those instead, remove "componentHash" from "v_noacg" in the manifest: the next validate then writes graphic.mjs again.';

export interface NormalizeResult {
  template: SpxTemplate;
  converted: boolean;
  dataRegion: boolean;
  note: string;
  /** The SPX `steps` normalize re-derived from the default path, when it differed from the
   *  author's. Absent from a deployment older than the re-sync. */
  stepsRewritten?: { from: string; to: string };
}

export interface BridgeTypeSummary {
  id: string;
  name: string;
  description: string;
  category: string;
  prefix: string;
  fields: Array<{ key: string; label: string; kind: string; value: string; role: string; ftype: string; options?: Array<{ label: string; value: string }> }>;
  events: Array<{ event: string; label: string; section?: string; payload?: string[]; adjust?: Record<string, number> }>;
  designs: Array<{ id: string; name: string; description: string; styleTag: string }>;
  neutral: boolean;
  capabilities: { maxLines: number; logo: string; defaultZone: string; defaultSteps: boolean };
}

/** The sheet made for one graphic, and what it takes from a filled-in one (src/control/dataSheet.ts). */
export interface SheetFollows {
  field: string;
  label: string;
  leaf: string;
}
export interface DataSheet {
  shape: string;
  rows: string[][];
  follows: SheetFollows[];
  left: string[];
  xlsxBase64: string;
}
export type CheckedSheet =
  | { ok: true; shape: string; fields: Array<SheetFollows & { value: string | null; problem?: string }>; missing: string[]; problems: string[]; workbook?: { sheets: string[]; sheet: string } }
  | { ok: false; error: string };

/** A spreadsheet read as one graphic's cues (src/control/sheetCues.ts GraphicSheet). */
export type SheetCues =
  | { ok: true; cues: Array<{ label: string; values: Record<string, string>; duration?: number }>; ignored: string[]; note?: string }
  | { ok: false; error: string };

/** One bundled face (src/bridge/bridgeApi.ts BridgeFontSummary). */
export interface BridgeFontSummary {
  id: string;
  family: string;
  weights: [number, number];
  tabularFigures: boolean;
  numericFallbackId?: string;
  blurb: string;
  stack: string;
  css: string;
}

/** The build of the site the page comes from, read inside the page; null where the site does not say. */
const readBuild = async (): Promise<PageBuild | null> => {
  const answer = await fetch('/version.json', { cache: 'no-store' });
  const said = (await answer.json().catch(() => null)) as { commit?: unknown; builtAt?: unknown } | null;
  return typeof said?.commit === 'string' && typeof said.builtAt === 'string' ? { commit: said.commit, made: said.builtAt } : null;
};

// ── The client ───────────────────────────────────────────────────────────────

/** The number fields the bench's stress pass widens, for the message of a bench that never came
 *  back: a graphic that draws one element per count stops the page there. */
const stressedNumbers = (template: SpxTemplate): string => {
  const numbers = template.fields.filter((f) => f.ftype === 'number').map((f) => `${f.title || f.field} (${f.field})`);
  return numbers.length ? `, which also sets every number field to a value one digit wider, at least 188 (${numbers.join(', ')}),` : '';
};

/** A refusal the bridge words for the caller crosses the page wrapped by the browser driver, with
 *  a stack of the site's own files. Hand on the sentence alone. A crash (a TypeError) keeps all of
 *  it, because there the stack is the report. */
export function plainRefusal(e: unknown): unknown {
  const said = e instanceof Error ? /^page\.evaluate: Error: ([\s\S]+?)(?:\n {4}at |$)/.exec(e.message) : null;
  return said ? new Error(said[1], { cause: e }) : e;
}

const refusePlainly = (e: unknown): never => {
  throw plainRefusal(e);
};

/** How long the site gets when a kept page can take its place: to answer, and to be ready. */
const WITH_KEPT = { answer: 8_000, ready: 15_000 };

export class BridgeClient {
  private constructor(
    readonly site: Site,
    readonly bench: BenchContext,
    readonly page: Page,
    readonly hello: BridgeHello,
    /** Which page this is, for a program that keeps pages (NOACG_KEPT_PAGE); absent without one. */
    readonly source?: { from: 'site' | 'kept'; commit: string | null; made: string | null },
  ) {}

  get origin(): string {
    return this.site.origin;
  }

  /** Open the bridge of the configured deployment and check its protocol version. When it cannot be
   *  reached, a kept page takes its place (keptPage.ts), unless `siteOnly`: what goes into somebody's
   *  library is checked by the site. */
  static async connect(opts: { timeoutMs?: number; siteOnly?: boolean } = {}): Promise<BridgeClient> {
    const origin = noacgUrl();
    const folder = keptPageFolder();
    const usable = () => (folder && !opts.siteOnly ? findKeptPage(folder, origin) : null);
    let client: BridgeClient;
    try {
      client = await BridgeClient.open({ origin }, { timeoutMs: opts.timeoutMs, instead: usable() !== null, folder });
    } catch (e) {
      // Looked up anew: another command can have met a newer page on the site meanwhile.
      const kept = e instanceof SiteUnreachable ? usable() : null;
      if (!kept) throw e;
      client = await BridgeClient.open({ origin, kept });
    }
    if (folder) {
      const { from, commit, made } = client.source!;
      process.stderr.write(`Page: ${from}, commit ${commit ?? 'unknown'}, made ${made ?? 'unknown'}\n`);
    }
    return client;
  }

  private static async open(site: Site, opts: { timeoutMs?: number; instead?: boolean; folder?: string } = {}): Promise<BridgeClient> {
    const bench = await newBenchContext(await launchBrowser(), site);
    const page = await bench.newPage();
    const url = `${site.origin}/bridge`;
    const timeout = opts.timeoutMs ?? 30_000;
    let hello: BridgeHello;
    let build: PageBuild | null = site.kept ?? null;
    let late: NodeJS.Timeout | undefined;
    try {
      if (opts.instead) {
        late = setTimeout(() => void bench.close(), WITH_KEPT.ready);
        const answer = await page.goto(url, { waitUntil: 'commit', timeout: WITH_KEPT.answer });
        if (!answer?.ok()) throw new Error(`HTTP ${answer?.status()}`);
      } else await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
      await page.waitForFunction(() => (window as unknown as { __noacgBridgeReady?: boolean }).__noacgBridgeReady === true, undefined, { timeout });
      hello = (await page.evaluate(() => (window as unknown as { noacgBridge: { hello(): Promise<unknown> } }).noacgBridge.hello())) as BridgeHello;
      if (opts.folder) build = await page.evaluate(readBuild);
      bench.unbroken();
    } catch (e) {
      await bench.close();
      throw new SiteUnreachable(
        `No NoaCG bridge at ${url} - is NOACG_URL right? This NoaCG build may predate the bridge. (${site.broke ?? (e instanceof Error ? e.message.split('\n')[0] : String(e))})`,
      );
    } finally {
      clearTimeout(late);
    }
    if (hello.channel !== 'noacg-bridge') {
      await bench.close();
      throw new Error(`${url} answered on channel "${hello.channel}", not "noacg-bridge".`);
    }
    // Also of a page too new for this command: from then on an older kept page is out of date.
    if (opts.folder) noteSite(opts.folder, site.origin, build);
    if (!SUPPORTED_BRIDGE_V.includes(hello.v)) {
      await bench.close();
      const newest = Math.max(...SUPPORTED_BRIDGE_V);
      throw new Error(
        hello.v > newest
          ? `This NoaCG speaks bridge v${hello.v} and this noacg speaks v${newest} - update noacg (npm i -g @noacg/cli@latest).`
          : `This noacg speaks bridge v${newest} and the deployment at ${site.origin} speaks v${hello.v} - update NoaCG, or point NOACG_URL at a newer deployment.`,
      );
    }
    const source = opts.folder || site.kept ? { from: site.kept ? 'kept' as const : 'site' as const, commit: build?.commit ?? null, made: build?.made ?? null } : undefined;
    return new BridgeClient(site, bench, page, hello, source);
  }

  /** What the page answered, unless a part of it was lost on the way: then it judged nothing. */
  private async whole<T>(answer: Promise<T>): Promise<T> {
    try {
      return await answer;
    } finally {
      await this.bench.arrived();
      this.bench.unbroken();
    }
  }

  async close(): Promise<void> {
    await this.bench.close();
  }

  private call<T>(fn: string, ...args: unknown[]): Promise<T> {
    return this.whole(this.page.evaluate(
      async ({ fn, args }) => {
        const bridge = (window as unknown as { noacgBridge: Record<string, (...a: unknown[]) => unknown> }).noacgBridge;
        const f = bridge[fn];
        if (typeof f !== 'function') throw new Error(`the bridge has no function "${fn}"`);
        return (await f(...args)) as unknown;
      },
      { fn, args },
    ).catch(refusePlainly) as Promise<T>);
  }

  types(): Promise<BridgeTypeSummary[]> {
    return this.call('types');
  }

  /** The bundled faces. A deployment from before the verb says so plainly. */
  async fonts(): Promise<BridgeFontSummary[]> {
    try {
      return await this.call<BridgeFontSummary[]>('fonts');
    } catch (e) {
      if (e instanceof Error && e.message.includes('has no function "fonts"')) {
        throw new Error(`The NoaCG at ${this.origin} cannot list its fonts yet - point NOACG_URL at a newer deployment.`);
      }
      throw e;
    }
  }

  scaffold(req: ScaffoldRequest): Promise<ScaffoldResult> {
    return this.call('scaffold', req);
  }

  normalize(template: SpxTemplate): Promise<NormalizeResult> {
    return this.call('normalize', template);
  }

  validate(template: SpxTemplate, opts: { bench?: boolean; houseContract?: boolean; timeoutMs?: number } = {}): Promise<BridgeValidation> {
    const timeoutMs = opts.timeoutMs ?? 20_000;
    // The bench's own race only stops WAITING; the outer deadline closes the context.
    return withTimeout(
      this.call<BridgeValidation>('validate', template, { ...opts, timeoutMs }),
      timeoutMs * 2 + 10_000,
      `the runtime bench${stressedNumbers(template)}`,
      () => this.bench.close(),
    );
  }

  /** The studio's Community packs checks over a pack about to be shared: its words, the share
   *  gate per graphic, and each graphic played with outside requests refused. A deployment that
   *  predates the check says so plainly rather than failing late. */
  async communityCheck(candidate: {
    name: string;
    description: string;
    author: string;
    graphics: Array<{ name: string; template: SpxTemplate }>;
  }): Promise<Array<{ graphic?: string; message: string }>> {
    try {
      return await withTimeout(
        this.call<Array<{ graphic?: string; message: string }>>('communityCheck', candidate),
        30_000 + 5_000 * candidate.graphics.length,
        'the Community packs check',
        () => this.bench.close(),
      );
    } catch (e) {
      if (e instanceof Error && e.message.includes('has no function "communityCheck"')) {
        throw new Error(`The NoaCG at ${this.origin} cannot check a pack for Community packs yet - point NOACG_URL at a newer deployment.`);
      }
      throw e;
    }
  }

  /** The structure of a Photoshop file, or the file as a layered SVG (src/assets/psd). The page takes the
   *  file by its path: one of 200 MB does not fit through a call. */
  async psd(file: string): Promise<PsdPage> {
    try {
      await this.call('psdInput');
    } catch (e) {
      if (e instanceof Error && e.message.includes('has no function "psdInput"')) {
        throw new Error(`The NoaCG at ${this.origin} cannot read Photoshop files yet - point NOACG_URL at a newer deployment.`);
      }
      throw e;
    }
    await this.page.setInputFiles('#noacg-psd', file);
    return {
      structure: (timeoutMs) => this.call('psdStructure', timeoutMs),
      convert: (artboard, timeoutMs) => this.call('psdConvert', artboard ?? null, timeoutMs),
      picturePart: (from, to) => this.call('psdPicturePart', from, to),
      compare: (shots) => this.call('psdCompare', shots),
    };
  }

  inspect(input: { template?: SpxTemplate; manifest?: unknown }): Promise<BridgeInspection> {
    return this.call('inspect', input);
  }

  /** The data a state airs: every field at its default, or the stress recipe. */
  stateData(template: SpxTemplate, state: 'onair' | 'stress'): Promise<Record<string, string>> {
    return this.call(state === 'stress' ? 'stressData' : 'defaultData', template);
  }

  compose(template: SpxTemplate, state: 'off' | 'onair' | 'stress' | Record<string, string>): Promise<string> {
    return this.call('compose', template, state);
  }

  async readPackage(bytes: Uint8Array, fileName: string): Promise<PackageRead> {
    const base64 = Buffer.from(bytes).toString('base64');
    return this.whole(this.page.evaluate(
      async ({ base64, fileName }) => {
        const bin = atob(base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const bridge = (window as unknown as { noacgBridge: { readPackage(b: Uint8Array, n: string): Promise<unknown> } }).noacgBridge;
        return bridge.readPackage(bytes, fileName);
      },
      { base64, fileName },
    ).catch(refusePlainly) as Promise<PackageRead>);
  }

  async exportPackage(template: SpxTemplate, opts: { thumbnail?: { png: Uint8Array; width: number; height: number } } = {}): Promise<Uint8Array> {
    const thumbnail = opts.thumbnail
      ? { base64: Buffer.from(opts.thumbnail.png).toString('base64'), width: opts.thumbnail.width, height: opts.thumbnail.height }
      : undefined;
    const base64 = (await this.whole(this.page.evaluate(
      async ({ template, thumbnail }) => {
        const bridge = (window as unknown as { noacgBridge: { exportPackage(t: unknown, o: unknown): Promise<Uint8Array> } }).noacgBridge;
        const bytes = await bridge.exportPackage(template, thumbnail ? { thumbnail } : {});
        let bin = '';
        const CHUNK = 0x8000;
        for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
        return btoa(bin);
      },
      { template, thumbnail },
    ).catch(refusePlainly))) as string;
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }

  /** A pack file's production as the folder the website exports for OBS and vMix, zipped, with the
   *  lines that export would show beside its success. */
  overlayPackage(pack: unknown): Promise<{ zip: Uint8Array; notices: string[] }> {
    return this.productionPackage('overlayPackage', 'OBS and vMix', pack);
  }

  /** The same production as the website's SPX export: the templates, and an SPX project with its rundown. */
  spxPackage(pack: unknown): Promise<{ zip: Uint8Array; notices: string[] }> {
    return this.productionPackage('spxPackage', 'SPX', pack);
  }

  private async productionPackage(name: 'overlayPackage' | 'spxPackage', use: string, pack: unknown): Promise<{ zip: Uint8Array; notices: string[] }> {
    try {
      const { zipBase64, notices } = await this.call<{ zipBase64: string; notices: string[] }>(name, JSON.stringify(pack));
      return { zip: new Uint8Array(Buffer.from(zipBase64, 'base64')), notices };
    } catch (e) {
      if (e instanceof Error && e.message.includes(`has no function "${name}"`)) {
        throw new Error(`The NoaCG at ${this.origin} cannot write a folder for ${use} yet - point NOACG_URL at a newer deployment.`);
      }
      throw e;
    }
  }

  /** The graphics of a pack file, as Install would build them. */
  async packGraphics(pack: string): Promise<SpxTemplate[]> {
    try {
      return await this.call<SpxTemplate[]>('packGraphics', pack);
    } catch (e) {
      if (e instanceof Error && e.message.includes('has no function "packGraphics"')) throw new Error(`The NoaCG at ${this.origin} cannot read a .noacgpack.json here yet - point NOACG_URL at a newer deployment.`);
      throw e;
    }
  }

  packEntry(template: SpxTemplate, opts: { name?: string; layer?: number } = {}): Promise<Record<string, unknown>> {
    return this.call('packEntry', template, opts);
  }

  graphicDoc(template: SpxTemplate, opts: { name: string; folder?: string; origin?: { tool: string; version?: string } }): Promise<Record<string, unknown>> {
    return this.call('graphicDoc', template, opts);
  }

  /** Whether this deployment keeps a cue's duration (src/bridge/bridgeApi.ts `timesCues`). */
  timesCues(): Promise<boolean> {
    return this.page.evaluate(() => typeof (window as unknown as { noacgBridge: { timesCues?: unknown } }).noacgBridge.timesCues === 'function');
  }

  /** What each field of this graphic can follow of a Google Sheet, for the plan (src/control/deliveredSheets.ts). */
  sheetFields(template: SpxTemplate): Promise<Record<string, string[]>> {
    return this.call('sheetFields', template);
  }

  /** What this deployment's rundown takes beside graphics (src/bridge/bridgeApi.ts `rundownTakes`):
   *  nothing from one before it. */
  rundownTakes(): Promise<string[]> {
    return this.page.evaluate(() => (window as unknown as { noacgBridge: { rundownTakes?(): string[] } }).noacgBridge.rundownTakes?.() ?? []);
  }

  /** The sheet to fill this graphic from. */
  dataSheet(template: SpxTemplate): Promise<DataSheet> {
    return this.call<DataSheet>('dataSheet', template).catch((e) => this.noDataSheet(e));
  }

  /** What every field would take from a filled-in sheet. */
  async checkSheet(template: SpxTemplate, from: { link: string } | { bytes: Uint8Array; fileName: string; tab?: string }): Promise<CheckedSheet> {
    const sent = 'link' in from ? from : { base64: Buffer.from(from.bytes).toString('base64'), fileName: from.fileName, tab: from.tab };
    return this.whole(this.page.evaluate(
      async ({ template, sent }) => {
        const bridge = (window as unknown as { noacgBridge: { checkSheet?(t: unknown, from: unknown): Promise<unknown> } }).noacgBridge;
        if (!bridge.checkSheet) throw new Error('has no function "checkSheet"');
        return bridge.checkSheet(template, 'link' in sent ? sent : { bytes: Uint8Array.from(atob(sent.base64), (c) => c.charCodeAt(0)), fileName: sent.fileName, tab: sent.tab });
      },
      { template, sent },
    ).catch((e) => this.noDataSheet(e)) as Promise<CheckedSheet>);
  }

  private noDataSheet(e: unknown): never {
    if (e instanceof Error && e.message.includes('has no function')) throw new Error(`The NoaCG at ${this.origin} cannot make or check a sheet yet - point NOACG_URL at a newer deployment.`);
    throw e;
  }

  /** A spreadsheet's rows as this graphic's cues. A deployment from before the import says so. */
  async sheetCues(template: SpxTemplate, bytes: Uint8Array, fileName: string): Promise<SheetCues> {
    const read = await this.whole(this.page.evaluate(
      async ({ template, base64, fileName }) => {
        const bridge = (window as unknown as { noacgBridge: { sheetCues?(t: unknown, b: Uint8Array, n: string, o: { timed: boolean }): Promise<unknown> } }).noacgBridge;
        if (!bridge.sheetCues) return null;
        return bridge.sheetCues(template, Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)), fileName, { timed: true });
      },
      { template, base64: Buffer.from(bytes).toString('base64'), fileName },
    ).catch(refusePlainly));
    return (read as SheetCues | null) ?? { ok: false, error: `The NoaCG at ${this.origin} cannot read a spreadsheet here yet. Give the cues as JSON.` };
  }

  ografHost(opts: { packageBase: string; main: string; tag: string; width: number; height: number }): Promise<string> {
    return this.call('ografHost', opts);
  }

  hostTagFor(id: string, nonce: string): Promise<string> {
    return this.call('hostTagFor', id, nonce);
  }
}
