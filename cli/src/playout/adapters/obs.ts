// The OBS adapter: NoaCG graphics in OBS over obs-websocket 5 on this computer
// (docs/work-specs/bridge-obs-adapter/spec.md, "The verbs, as obs-websocket requests").
//
// Two kinds of slot, told apart by the source's own page, never by its name: a page that carries
// the `noacg-graphic` meta is a NoaCG graphic (a template slot), driven by obs-browser's
// `emit_event` with one `noacg` envelope; any other page (the production output) is a url slot,
// put on air by showing its browser source and taken off by hiding it.
//
// What it never sends: anything that changes the program or preview scene, a transition, a scene
// collection, profile, output or obs-websocket settings request, a remove, or obs-browser's
// `refreshnocache`. The operator cuts scenes, and Put on air never reloads a page already on its URL.
//
// Not wired into the Bridge's HTTP server yet: the OBS target and slot join the protocol (and its
// mirror in the page) in the next slice, which is why the types live here for now.

import { openSync, readSync, closeSync } from 'node:fs';
import type { ItemRef, ListItem, PlayoutAction, Slot } from '../protocol.js';
import { ObsConnection, ObsFailure, type ObsError, type ObsReply } from '../obsSocket.js';
import { obsConfigDirs, readObsSettings, type ObsSettingsRead } from '../obsSettings.js';

/** OBS on this computer. `port` overrides the one in OBS's settings. */
export interface ObsTarget {
  adapter: 'obs';
  port?: number;
}

/** A browser source (an OBS input) by name, in a scene by name. */
export interface ObsSlot {
  adapter: 'obs';
  scene: string;
  source: string;
}

/** The protocol's actions with an OBS slot in place of the others. */
export type ObsAction = PlayoutAction extends infer A ? (A extends { slot: Slot } ? Omit<A, 'slot'> & { slot: ObsSlot } : never) : never;

export interface ObsInfo {
  canvas: { width: number; height: number };
  programScene: string;
  previewScene?: string;
  scenes: string[];
}

export interface ObsSlotState {
  source: string;
  shown: boolean;
  producer: 'html' | 'empty';
  /** The source's `url`, or its `local_file` when `is_local_file` is set. */
  page: string;
}

/** `/state` for one scene. The generation, instance and cue per slot come from the Bridge's slot
 *  memory (slots.ts) when the adapter is wired into the server; they are not the adapter's. */
export interface ObsStateReply {
  ok: true;
  scene: string;
  /** Changes when the Bridge opened a new session with OBS: a reading from another session is not
   *  comparable with this one. */
  session: number;
  observedAt: number;
  onProgram: boolean;
  onPreview: boolean;
  slots: ObsSlotState[];
}

export type ObsResult<T> = { ok: true; value: T; raw: string } | { ok: false; error: ObsError };

export interface ObsAdapter {
  readonly id: 'obs';
  capabilities(): { lists: ['template']; thumbnails: false; verbs: ['take', 'update', 'next', 'out', 'clear']; target: ['state'] };
  status(target: ObsTarget): Promise<ObsResult<{ version: string; obs: ObsInfo }>>;
  /** The page's Connect / Try again: clears a 4011 latch and reconnects, then reports status. */
  connect(target: ObsTarget): Promise<ObsResult<{ version: string; obs: ObsInfo }>>;
  list(target: ObsTarget, kind: string): Promise<ObsResult<ListItem[]>>;
  act(target: ObsTarget, action: ObsAction): Promise<ObsResult<Record<string, never>>>;
  state(target: ObsTarget, scene: string): Promise<ObsResult<ObsStateReply>>;
  close(): void;
}

/** Reads a page's head for its marker: a local file OBS names, or an address on this computer. */
export type PageReader = (where: string, isLocalFile: boolean, timeoutMs: number) => Promise<string | null>;

export interface ObsAdapterOptions {
  /** `--obs-config`: a portable OBS's config folder. */
  configDir?: string;
  /** For tests: settings without a config folder. */
  readSettings?: () => ObsSettingsRead;
  readPage?: PageReader;
  now?: () => number;
  /** 3 s per request, 7 s per verb, 10 s for `/list`, 1 s per page read, 1 s between opens. */
  timings?: Partial<{ requestMs: number; verbMs: number; listMs: number; pageMs: number; reopenGapMs: number }>;
}

/** The one event name a NoaCG page listens for. */
export const OBS_EVENT_NAME = 'noacg';
const PAGE_HEAD_BYTES = 64 * 1024;
const MARKER = /<meta\s+name=["']noacg-graphic["']\s+content=(?:"([^"]*)"|'([^']*)')/i;
const ENTITIES: Record<string, string> = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>' };

/** The graphic a page names, read from its head only: a self-contained export inlines its scripts
 *  and fonts after the meta. The value's five HTML entities are decoded. */
export function graphicMarker(html: string | null): string | null {
  if (!html) return null;
  const end = html.search(/<\/head>/i);
  const m = MARKER.exec(end >= 0 ? html.slice(0, end) : html.slice(0, PAGE_HEAD_BYTES));
  return m ? (m[1] ?? m[2]).replace(/&(amp|quot|#39|lt|gt);/g, (e) => ENTITIES[e]) : null;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** At most 64 KB of a local file OBS names, or of a page on this computer; nothing else is read. */
export const readPageHead: PageReader = async (where, isLocalFile, timeoutMs) => {
  try {
    if (isLocalFile) {
      const fd = openSync(where, 'r');
      try {
        const buf = Buffer.alloc(PAGE_HEAD_BYTES);
        const n = readSync(fd, buf, 0, PAGE_HEAD_BYTES, 0);
        return buf.subarray(0, n).toString('utf8');
      } finally {
        closeSync(fd);
      }
    }
    const u = new URL(where);
    if (!(u.protocol === 'http:' || u.protocol === 'https:') || !LOOPBACK.has(u.hostname)) return null;
    const r = await fetch(u, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    if (!r.ok || !r.body) return null;
    // Stop at 64 KB or at </head>: a self-contained export is megabytes of inlined fonts after it.
    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (text.length < PAGE_HEAD_BYTES && !/<\/head>/i.test(text)) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    await reader.cancel().catch(() => {});
    return text.slice(0, PAGE_HEAD_BYTES);
  } catch {
    return null;
  }
};

/** The verbs OBS takes; pause, resume, sequence and ending are refused. */
type ObsSlotAction = Extract<ObsAction, { verb: 'take' | 'update' | 'next' | 'out' | 'clear' }>;
const isSlotVerb = (a: ObsAction): a is ObsSlotAction => a.verb === 'take' || a.verb === 'update' || a.verb === 'next' || a.verb === 'out' || a.verb === 'clear';

const fail = (error: ObsError): { ok: false; error: ObsError } => ({ ok: false, error });
const unsupported = (verb: string) => fail({ hop: 'agent', code: 'unsupported', detail: `OBS does not take ${verb}.` });

/** A verb's run: one budget for all its requests, and whether anything that changes OBS was sent. */
class Run {
  private readonly deadline: number;
  mutated = false;
  constructor(
    private readonly connection: ObsConnection,
    private readonly now: () => number,
    budgetMs: number,
  ) {
    this.deadline = now() + budgetMs;
  }

  async send(type: string, data?: Record<string, unknown>, mutates = false): Promise<ObsReply> {
    const left = this.deadline - this.now();
    if (left <= 0) {
      throw new ObsFailure(
        this.mutated
          ? { hop: 'target', code: 'uncertain', detail: 'OBS took too long; part of this was done. Look at OBS before repeating it.' }
          : { hop: 'target', code: 'unreachable', detail: 'OBS took too long to answer.' },
      );
    }
    if (mutates) this.mutated = true;
    const reply = await this.connection.request(type, data, mutates, left);
    if (reply.code === 207) throw new ObsFailure({ hop: 'target', code: 'refused', detail: 'OBS is switching scene collections. Try again when it has finished.', raw: rawOf(reply) });
    return reply;
  }

  /** A request that must succeed. 600 is `notFound`; anything else is refused in our own words, by
   *  the code only, with OBS's comment kept in `raw`. */
  async must(type: string, data: Record<string, unknown> | undefined, mutates: boolean, notFound?: string): Promise<Record<string, unknown>> {
    const reply = await this.send(type, data, mutates);
    if (reply.ok) return reply.data;
    if (reply.code === 600 && notFound) throw new ObsFailure({ hop: 'target', code: 'not-found', detail: notFound, raw: rawOf(reply) });
    throw new ObsFailure({ hop: 'target', code: 'refused', detail: `OBS refused ${type}.`, raw: rawOf(reply) });
  }
}

const rawOf = (r: ObsReply) => `${r.code}${r.comment ? ` ${r.comment}` : ''}`;
const asString = (v: unknown) => (typeof v === 'string' ? v : '');
const asRecord = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const asArray = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).map(asRecord) : []);

/** `page` follows `is_local_file`, never whether a `local_file` is present: OBS keeps the old path
 *  after a source is switched to a URL (measured, 32.2.1). */
function pageOfSettings(s: Record<string, unknown>): { page: string; isLocalFile: boolean } {
  const isLocalFile = s.is_local_file === true;
  return { page: asString(isLocalFile ? s.local_file : s.url), isLocalFile };
}

export function createObsAdapter(options: ObsAdapterOptions = {}): ObsAdapter {
  const now = options.now ?? Date.now;
  const t = { requestMs: 3_000, verbMs: 7_000, listMs: 10_000, pageMs: 1_000, reopenGapMs: 1_000, ...options.timings };
  const readSettings = options.readSettings ?? (() => readObsSettings(obsConfigDirs(options.configDir)));
  const readPage = options.readPage ?? readPageHead;
  const connections = new Map<string, ObsConnection>();
  /** The marker per page address, for the session it was read in. */
  const markers = new Map<string, { session: number; graphic: string | null }>();

  const connectionFor = (target: ObsTarget): ObsConnection => {
    const key = target.port === undefined ? 'config' : String(target.port);
    let c = connections.get(key);
    if (!c) {
      c = new ObsConnection({ readSettings, port: target.port, now, requestTimeoutMs: t.requestMs, reopenGapMs: t.reopenGapMs });
      connections.set(key, c);
    }
    return c;
  };

  async function guard<T>(work: () => Promise<ObsResult<T>>): Promise<ObsResult<T>> {
    try {
      return await work();
    } catch (e) {
      if (e instanceof ObsFailure) return fail(e.error);
      return fail({ hop: 'agent', code: 'refused', detail: 'The Bridge failed while talking to OBS.' });
    }
  }

  async function readStatus(connection: ObsConnection, run: Run) {
    const hello = await connection.hello();
    const v = await run.must('GetVersion', undefined, false);
    const video = await run.must('GetVideoSettings', undefined, false);
    const scenes = await run.must('GetSceneList', undefined, false);
    const obsVersion = asString(v.obsVersion) || hello.obsStudioVersion || '';
    const preview = asString(scenes.currentPreviewSceneName);
    const obs: ObsInfo = {
      canvas: { width: Number(video.baseWidth) || 0, height: Number(video.baseHeight) || 0 },
      programScene: asString(scenes.currentProgramSceneName),
      ...(preview ? { previewScene: preview } : {}),
      scenes: asArray(scenes.scenes).map((s) => asString(s.sceneName)),
    };
    return { ok: true as const, value: { version: obsVersion, obs }, raw: `OBS ${obsVersion}, obs-websocket ${asString(v.obsWebSocketVersion) || hello.obsWebSocketVersion || '?'}` };
  }

  /** Every slot verb starts here: a scene that is not there is not-found, and nothing more is sent. */
  async function requireScene(run: Run, scene: string): Promise<Record<string, unknown>> {
    const list = await run.must('GetSceneList', undefined, false);
    if (!asArray(list.scenes).some((s) => s.sceneName === scene)) throw new ObsFailure({ hop: 'target', code: 'not-found', detail: `OBS has no scene "${scene}".` });
    return list;
  }

  async function itemOf(run: Run, scene: string, source: string): Promise<number | null> {
    const r = await run.send('GetSceneItemId', { sceneName: scene, sourceName: source });
    if (r.ok) return Number(r.data.sceneItemId);
    if (r.code === 600) return null;
    throw new ObsFailure({ hop: 'target', code: 'refused', detail: 'OBS refused GetSceneItemId.', raw: rawOf(r) });
  }

  const show = (run: Run, scene: string, id: number, enabled: boolean) => run.must('SetSceneItemEnabled', { sceneName: scene, sceneItemId: id, sceneItemEnabled: enabled }, true);

  /** The page a source shows and the graphic it names, or null for a source that is not a browser
   *  source (or not there). */
  async function pageOf(connection: ObsConnection, run: Run, source: string): Promise<{ page: string; graphic: string | null } | null> {
    const r = await run.send('GetInputSettings', { inputName: source });
    // Only "no such input" (600, or 602 for a scene's name) means there is nothing to drive. Any
    // other refusal is a failure: a Take off must never be reported done when OBS did not answer.
    if (!r.ok && r.code !== 600 && r.code !== 602) throw new ObsFailure({ hop: 'target', code: 'refused', detail: 'OBS refused GetInputSettings.', raw: rawOf(r) });
    if (!r.ok || r.data.inputKind !== 'browser_source') return null;
    const { page, isLocalFile } = pageOfSettings(asRecord(r.data.inputSettings));
    const cached = markers.get(page);
    if (cached && cached.session === connection.opened) return { page, graphic: cached.graphic };
    const html = page ? await readPage(page, isLocalFile, t.pageMs) : null;
    const graphic = graphicMarker(html);
    // Only a page that was read is remembered: a slow or failed read is tried again next time,
    // never taken as "not a graphic" for the whole session.
    if (html !== null) markers.set(page, { session: connection.opened, graphic });
    return { page, graphic };
  }

  /** One obs-browser `emit_event`: every browser source hears it, and each page keeps only its own
   *  graphic's. */
  const emit = (run: Run, graphic: string, msgs: unknown[]) =>
    run.must('CallVendorRequest', { vendorName: 'obs-browser', requestType: 'emit_event', requestData: { event_name: OBS_EVENT_NAME, event_data: { v: 1, graphic, msgs } } }, true);

  /** Put on air: the page as a browser source named `source` in `scene`, shown, at the canvas size.
   *  Creates what is missing and changes the URL only when it differs, so a page already on that
   *  URL is never reloaded. */
  async function takeUrl(run: Run, slot: ObsSlot, url: string): Promise<string> {
    await requireScene(run, slot.scene);
    const video = await run.must('GetVideoSettings', undefined, false);
    const width = Number(video.baseWidth);
    const height = Number(video.baseHeight);
    const existing = await run.send('GetInputSettings', { inputName: slot.source });
    if (existing.code === 602) throw new ObsFailure({ hop: 'target', code: 'refused', detail: `"${slot.source}" is the name of a scene in OBS, not of a source.`, raw: rawOf(existing) });
    if (!existing.ok) {
      if (existing.code !== 600) throw new ObsFailure({ hop: 'target', code: 'refused', detail: 'OBS refused GetInputSettings.', raw: rawOf(existing) });
      await run.must(
        'CreateInput',
        { sceneName: slot.scene, inputName: slot.source, inputKind: 'browser_source', inputSettings: { url, width, height, shutdown: false, restart_when_active: false }, sceneItemEnabled: true },
        true,
      );
      return 'created';
    }
    if (existing.data.inputKind !== 'browser_source') {
      throw new ObsFailure({ hop: 'target', code: 'refused', detail: `OBS already has a source named "${slot.source}" that is not a browser source.` });
    }
    const settings = asRecord(existing.data.inputSettings);
    const changed = settings.is_local_file === true || settings.url !== url;
    if (changed) await run.must('SetInputSettings', { inputName: slot.source, inputSettings: { is_local_file: false, url, width, height } }, true);
    const id = await itemOf(run, slot.scene, slot.source);
    if (id === null) await run.must('CreateSceneItem', { sceneName: slot.scene, sourceName: slot.source, sceneItemEnabled: true }, true);
    else await show(run, slot.scene, id, true);
    return changed ? 'shown, new address' : 'shown';
  }

  /** Take a template: its data and play in one event, then show the item if it was hidden. Emitting
   *  first means a page that comes on program is already under the operator's command. */
  async function takeTemplate(run: Run, slot: ObsSlot, graphic: string, data: Record<string, string> | undefined): Promise<string> {
    await requireScene(run, slot.scene);
    const id = await itemOf(run, slot.scene, slot.source);
    if (id === null) throw new ObsFailure({ hop: 'target', code: 'not-found', detail: `OBS has no source "${slot.source}" in the scene "${slot.scene}".` });
    const enabled = await run.must('GetSceneItemEnabled', { sceneName: slot.scene, sceneItemId: id }, false);
    await emit(run, graphic, [{ t: 'update', data: data ?? {} }, { t: 'play' }]);
    if (enabled.sceneItemEnabled !== true) await show(run, slot.scene, id, true);
    return 'taken';
  }

  /** update, next, out and clear, with or without an item: the source's own page says which slot it
   *  is. A bare `out` on a NoaCG graphic plays its exit rather than hiding it. */
  async function slotVerb(connection: ObsConnection, run: Run, verb: 'update' | 'next' | 'out' | 'clear', slot: ObsSlot, data?: Record<string, string>): Promise<string> {
    await requireScene(run, slot.scene);
    const p = await pageOf(connection, run, slot.source);
    const hide = async () => {
      const id = await itemOf(run, slot.scene, slot.source);
      if (id === null) return 'already off';
      await show(run, slot.scene, id, false);
      return 'hidden';
    };
    if (!p?.graphic) {
      if (verb === 'out' || verb === 'clear') return p ? hide() : 'already off';
      if (!p) throw new ObsFailure({ hop: 'target', code: 'not-found', detail: `OBS has no browser source "${slot.source}".` });
      throw new ObsFailure({ hop: 'agent', code: 'unsupported', detail: `"${slot.source}" shows a page, not a NoaCG graphic: it takes only Put on air and Take off.` });
    }
    const msgs = verb === 'update' ? [{ t: 'update', data: data ?? {} }] : verb === 'next' ? [{ t: 'next' }] : [{ t: 'stop' }];
    await emit(run, p.graphic, msgs);
    return verb === 'clear' ? `stopped, ${await hide()}` : 'sent';
  }

  return {
    id: 'obs',
    capabilities: () => ({ lists: ['template'], thumbnails: false, verbs: ['take', 'update', 'next', 'out', 'clear'], target: ['state'] }),

    status: (target) =>
      guard(async () => {
        const connection = connectionFor(target);
        return readStatus(connection, new Run(connection, now, t.verbMs));
      }),

    connect: (target) =>
      guard(async () => {
        const connection = connectionFor(target);
        await connection.connect();
        return readStatus(connection, new Run(connection, now, t.verbMs));
      }),

    list: (target, kind) => {
      if (kind !== 'template') return Promise.resolve(unsupported(`a ${kind} list`));
      return guard(async () => {
        const connection = connectionFor(target);
        const run = new Run(connection, now, t.listMs);
        const inputs = asArray((await run.must('GetInputList', { inputKind: 'browser_source' }, false)).inputs);
        const found: ListItem[] = [];
        for (const input of inputs) {
          const name = asString(input.inputName);
          const p = await pageOf(connection, run, name);
          if (p?.graphic) found.push({ name: p.graphic, label: name, kind: 'template' });
        }
        return { ok: true, value: found, raw: `${found.length} of ${inputs.length} browser sources` };
      });
    },

    act: (target, action) => {
      // Refused before anything is sent.
      if (!isSlotVerb(action)) return Promise.resolve(unsupported(action.verb));
      if (action.verb === 'take') {
        const item: ItemRef | undefined = action.item;
        if (!item || typeof item.name !== 'string' || !item.name) return Promise.resolve(fail({ hop: 'agent', code: 'usage', detail: 'A take names an item.' }));
        if (item.kind !== 'url' && item.kind !== 'template') return Promise.resolve(unsupported(`a ${item.kind} item`));
      }
      const slot = action.slot;
      if (!slot || typeof slot.scene !== 'string' || !slot.scene || typeof slot.source !== 'string' || !slot.source) {
        return Promise.resolve(fail({ hop: 'agent', code: 'usage', detail: 'An OBS slot names a scene and a source.' }));
      }
      return guard(async () => {
        const connection = connectionFor(target);
        const run = new Run(connection, now, t.verbMs);
        let raw: string;
        if (action.verb === 'take') raw = action.item.kind === 'url' ? await takeUrl(run, slot, action.item.name) : await takeTemplate(run, slot, action.item.name, action.data);
        else raw = await slotVerb(connection, run, action.verb, slot, action.verb === 'update' ? action.data : undefined);
        return { ok: true, value: {}, raw };
      });
    },

    state: (target, scene) =>
      guard(async () => {
        const connection = connectionFor(target);
        const run = new Run(connection, now, t.verbMs);
        const list = await requireScene(run, scene);
        const items = asArray((await run.must('GetSceneItemList', { sceneName: scene }, false, `OBS has no scene "${scene}".`)).sceneItems);
        const slots: ObsSlotState[] = [];
        for (const item of items.filter((i) => i.inputKind === 'browser_source')) {
          const source = asString(item.sourceName);
          const settings = asRecord((await run.must('GetInputSettings', { inputName: source }, false, `OBS has no source "${source}".`)).inputSettings);
          const shown = item.sceneItemEnabled === true;
          slots.push({ source, shown, producer: shown ? 'html' : 'empty', page: pageOfSettings(settings).page });
        }
        return {
          ok: true,
          value: { ok: true, scene, session: connection.opened, observedAt: now(), onProgram: list.currentProgramSceneName === scene, onPreview: list.currentPreviewSceneName === scene, slots },
          raw: `${slots.length} browser sources`,
        };
      }),

    close: () => {
      for (const c of connections.values()) c.close();
      connections.clear();
    },
  };
}
