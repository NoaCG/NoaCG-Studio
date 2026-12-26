// The OBS adapter: NoaCG graphics in OBS over obs-websocket 5 on this computer
// (docs/work-specs/bridge-obs-adapter/spec.md, "The verbs, as obs-websocket requests"). The connection and the
// reading of a source's page are handed in: ./obs.ts brings OBS's own, and a practice page a pretend OBS
// (docs/BRIDGE.md, "The files a practice page runs"). So nothing here may import Node.
//
// Two kinds of slot, told apart by the source's own page, never by its name: a page that carries
// the `noacg-graphic` meta is a NoaCG graphic (a template slot), driven by obs-browser's
// `emit_event` with one `noacg` envelope; any other page (the production output) is a url slot,
// put on air by showing its browser source and taken off by hiding it.
//
// `changeScene` alone changes the program scene, for a cue made for it (docs/work-specs/obs-scene-cues).
// No verb does. What nothing here sends: the preview scene, OBS's selected transition, a scene
// collection, profile, output or obs-websocket settings request, a remove, or obs-browser's
// `refreshnocache`. Put on air never reloads a page already on its URL.

import type { AgentError, ItemRef, ListItem, ObsInfo, ObsScenesWire, ObsSlot, ObsTarget, PlayoutAction, Slot, SlotData } from '../protocol.js';
import type { ActResult, AdapterResult, ObsSceneReading, ObsSourceReading, PlayoutAdapter } from './casparcgLogic.js';

/** What a connection to OBS throws: the answer the page gets. */
export class ObsFailure extends Error {
  readonly error: AgentError;
  constructor(error: AgentError) {
    super(error.detail);
    this.error = error;
  }
}

/** One obs-websocket answer: `code` 100 is success, 600 ResourceNotFound, 602 InvalidResourceType,
 *  207 NotReady. */
export interface ObsReply {
  ok: boolean;
  code: number;
  comment?: string;
  data: Record<string, unknown>;
}

/** What OBS said about itself in its Hello. */
export interface ObsHello {
  obsWebSocketVersion?: string;
  obsStudioVersion?: string;
}

/** A connection to one OBS (../obsSocket.ts). */
export interface ObsLine {
  /** Counts opened sessions, so what is cached "for the session" can tell a new one. */
  readonly opened: number;
  connect(): Promise<ObsHello>;
  hello(): Promise<ObsHello>;
  request(type: string, data: Record<string, unknown> | undefined, mutates: boolean, timeoutMs?: number): Promise<ObsReply>;
  /** The transition of a scene change that OBS started and has not finished, by name, or null. */
  transitioning(): string | null;
  close(): void;
}

/** The protocol's actions with an OBS slot in place of the others. */
export type ObsAction = PlayoutAction extends infer A ? (A extends { slot: Slot } ? Omit<A, 'slot'> & { slot: ObsSlot } : never) : never;

export interface ObsAdapter extends PlayoutAdapter<ObsTarget> {
  readonly id: 'obs';
  capabilities(): { lists: ['template']; thumbnails: false; verbs: ['take', 'update', 'next', 'out', 'clear']; target: ['state'] };
  status(target: ObsTarget): Promise<AdapterResult<{ version: string; obs: ObsInfo }>>;
  /** The page's Connect / Try again: clears a 4011 latch and reconnects, then reports status. */
  connect(target: ObsTarget): Promise<AdapterResult<{ version: string; obs: ObsInfo }>>;
  act(target: ObsTarget, action: PlayoutAction): Promise<ActResult>;
  scene(target: ObsTarget, scene: string): Promise<AdapterResult<ObsSceneReading>>;
  /** The scenes and transitions OBS has now. */
  scenes(target: ObsTarget): Promise<AdapterResult<ObsScenesWire>>;
  /** Change the program scene once, with a transition OBS already has, or as set in OBS without one.
   *  `already`: the scene was on program, so nothing was sent. */
  changeScene(target: ObsTarget, scene: string, transition?: string): Promise<AdapterResult<{ already?: true }>>;
  close(): void;
}

/** Reads a page's head for its marker: a local file OBS names, or an address on this computer. */
export type PageReader = (where: string, isLocalFile: boolean, timeoutMs: number) => Promise<string | null>;

/** 3 s per request, 7 s per verb, 10 s for `/list`, 1 s per page read, 1 s between opens. */
export type ObsTimings = { requestMs: number; verbMs: number; listMs: number; pageMs: number; reopenGapMs: number };

export interface ObsParts {
  /** The connection to the OBS a target names: made once per target. */
  line: (target: ObsTarget, timings: ObsTimings) => ObsLine;
  readPage: PageReader;
  now?: () => number;
  timings?: Partial<ObsTimings>;
}

/** How long a scene change may wait for the one before it, take, and take to put the scene's own
 *  transition back. The page waits 7 s, so none is made after it gave up. */
const SCENE_WAIT_MS = 1_000;
const SCENE_BUDGET_MS = 3_500;
const PUT_BACK_BUDGET_MS = 1_500;

/** The one event name a NoaCG page listens for. */
export const OBS_EVENT_NAME = 'noacg';
export const PAGE_HEAD_BYTES = 64 * 1024;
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

/** The verbs OBS takes; pause, resume, sequence and ending are refused. */
type ObsSlotAction = Extract<ObsAction, { verb: 'take' | 'update' | 'next' | 'out' | 'clear' }>;
const isSlotVerb = (a: ObsAction): a is ObsSlotAction => a.verb === 'take' || a.verb === 'update' || a.verb === 'next' || a.verb === 'out' || a.verb === 'clear';

const fail = (error: AgentError): { ok: false; error: AgentError } => ({ ok: false, error });
const unsupported = (verb: string) => fail({ hop: 'agent', code: 'unsupported', detail: `OBS does not take ${verb}.` });

/** A verb's run: one budget for all its requests, and whether anything that changes OBS was sent. */
class Run {
  private readonly deadline: number;
  mutated = false;
  private readonly connection: ObsLine;
  private readonly now: () => number;
  constructor(connection: ObsLine, now: () => number, budgetMs: number) {
    this.connection = connection;
    this.now = now;
    this.deadline = now() + budgetMs;
  }

  /** Out of time: the next request would not be sent. */
  get spent(): boolean {
    return this.deadline <= this.now();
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

export function obsAdapterOver({ line, readPage, now = Date.now, timings }: ObsParts): ObsAdapter {
  const t: ObsTimings = { requestMs: 3_000, verbMs: 7_000, listMs: 10_000, pageMs: 1_000, reopenGapMs: 1_000, ...timings };
  const connections = new Map<string, ObsLine>();
  /** The marker per page address, for the session it was read in. */
  const markers = new Map<string, { session: number; graphic: string | null }>();

  const connectionFor = (target: ObsTarget): ObsLine => {
    const key = target.port === undefined ? 'config' : String(target.port);
    let c = connections.get(key);
    if (!c) {
      c = line(target, t);
      connections.set(key, c);
    }
    return c;
  };

  async function guard<T>(work: () => Promise<AdapterResult<T>>): Promise<AdapterResult<T>> {
    try {
      return await work();
    } catch (e) {
      if (e instanceof ObsFailure) return fail(e.error);
      return fail({ hop: 'agent', code: 'refused', detail: 'The Bridge failed while talking to OBS.' });
    }
  }

  async function readStatus(connection: ObsLine, run: Run) {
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
  async function pageOf(connection: ObsLine, run: Run, source: string): Promise<{ page: string; graphic: string | null } | null> {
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
  async function takeTemplate(run: Run, slot: ObsSlot, graphic: string, data: SlotData | undefined): Promise<string> {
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
  async function slotVerb(connection: ObsLine, run: Run, verb: 'update' | 'next' | 'out' | 'clear', slot: ObsSlot, data?: SlotData): Promise<string> {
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

  /** One scene change at a time: the next one must see the transition of the one before. */
  let changing: Promise<unknown> = Promise.resolve();

  async function runSceneChange(connection: ObsLine, scene: string, transition: string | undefined): Promise<AdapterResult<{ already?: true }>> {
    const run = new Run(connection, now, SCENE_BUDGET_MS);
    const read = (type: string, data?: Record<string, unknown>) => run.must(type, data, false);
    // One after another: OBS holds back some of several answers for 40 ms, and a stinger is pressed on the beat.
    const list = await requireScene(run, scene);
    const known = transition ? asArray((await read('GetSceneTransitionList')).transitions).map((x) => x.transitionName) : [];
    if (transition && !known.includes(transition)) {
      throw new ObsFailure({ hop: 'target', code: 'not-found', detail: `OBS has no transition "${transition}".` });
    }
    if (list.currentProgramSceneName === scene) return { ok: true, value: { already: true }, raw: 'already on program' };
    const own = transition ? await read('GetSceneSceneTransitionOverride', { sceneName: scene }) : null;
    // The cursor last, so that a transition that starts during these reads is seen.
    const selected = await read('GetCurrentSceneTransition');
    const { transitionCursor } = await read('GetCurrentSceneTransitionCursor');
    // Changing the scene while a transition runs leaves OBS reporting one scene and showing the other.
    // OBS's cursor follows its selected transition only, and the start of one can come without its end.
    const running = connection.transitioning();
    if ((typeof transitionCursor === 'number' && transitionCursor < 1) || (running !== null && running !== selected.transitionName)) {
      throw new ObsFailure({ hop: 'target', code: 'refused', detail: 'OBS is still changing scenes. Nothing was changed.' });
    }

    const change = () => run.must('SetCurrentProgramScene', { sceneName: scene }, true);
    if (!own || own.transitionName === transition) {
      await change();
      return { ok: true, value: {}, raw: 'changed' };
    }

    // The scene's own transition is the cue's for this one change, then what it was. OBS keeps the name
    // of a transition somebody removed, plays its selected one, and does not take the old name back.
    const before = known.includes(own.transitionName) ? own.transitionName : null;
    const wear = (on: Run, transitionName: unknown, transitionDuration: unknown) =>
      on.must('SetSceneSceneTransitionOverride', { sceneName: scene, transitionName: transitionName ?? null, transitionDuration: transitionDuration ?? null }, true);
    let failure: AgentError | null = null;
    let reached = false;
    try {
      await wear(run, transition, selected.transitionDuration);
      reached = !run.spent;
      await change();
    } catch (e) {
      if (!(e instanceof ObsFailure)) throw e;
      failure = reached ? e.error : { ...e.error, code: 'refused', detail: 'OBS did not take the transition. The scene was not changed.' };
    }
    try {
      await wear(new Run(connection, now, PUT_BACK_BUDGET_MS), before, own.transitionDuration);
    } catch (e) {
      if (!(e instanceof ObsFailure)) throw e;
      const stayed = `"${scene}" may still have "${transition}" as its own transition in OBS. Before, it had ${before ? `"${asString(before)}"` : 'none'}.`;
      failure = failure ? { ...failure, detail: `${failure.detail} ${stayed}` } : { hop: 'target', code: 'uncertain', detail: `The scene was changed. ${stayed}` };
    }
    return failure ? fail(failure) : { ok: true, value: {}, raw: `changed with ${transition}` };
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

    act: (target, played) => {
      // Refused before anything is sent: an action for another kind of slot, and the verbs OBS does not take.
      if (played.slot?.adapter !== 'obs') return Promise.resolve(fail({ hop: 'agent', code: 'usage', detail: 'An OBS target takes an OBS slot.' }));
      const action = played as ObsAction;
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

    thumbnail: () => Promise.resolve(unsupported('thumbnails')),

    scene: (target, scene) =>
      guard(async () => {
        const connection = connectionFor(target);
        const run = new Run(connection, now, t.verbMs);
        const list = await requireScene(run, scene);
        const items = asArray((await run.must('GetSceneItemList', { sceneName: scene }, false, `OBS has no scene "${scene}".`)).sceneItems);
        // Polled twice a second: every source's settings asked at once, answered by request id.
        const sources = items.filter((i) => i.inputKind === 'browser_source');
        const reads = await Promise.all(sources.map((item) => run.send('GetInputSettings', { inputName: asString(item.sourceName) })));
        const slots: ObsSourceReading[] = [];
        sources.forEach((item, i) => {
          const read = reads[i];
          // A source removed between the two reads is gone from the scene, not a failed reading.
          if (!read.ok && read.code === 600) return;
          if (!read.ok) throw new ObsFailure({ hop: 'target', code: 'refused', detail: 'OBS refused GetInputSettings.', raw: rawOf(read) });
          const shown = item.sceneItemEnabled === true;
          slots.push({ source: asString(item.sourceName), shown, producer: shown ? 'html' : 'empty', page: pageOfSettings(asRecord(read.data.inputSettings)).page });
        });
        return {
          ok: true,
          value: { scene, link: connection.opened, onProgram: list.currentProgramSceneName === scene, onPreview: list.currentPreviewSceneName === scene, slots },
          raw: `${slots.length} browser sources`,
        };
      }),

    scenes: (target) =>
      guard(async () => {
        const run = new Run(connectionFor(target), now, t.verbMs);
        const list = await run.must('GetSceneList', undefined, false);
        const { transitions } = await run.must('GetSceneTransitionList', undefined, false);
        const scenes = asArray(list.scenes).map((s) => asString(s.sceneName));
        return {
          ok: true,
          value: {
            program: asString(list.currentProgramSceneName),
            // OBS answers from the bottom of its own list.
            scenes: scenes.reverse(),
            transitions: asArray(transitions).map((x) => ({ name: asString(x.transitionName), ...(x.transitionKind === 'obs_stinger_transition' ? { stinger: true as const } : {}) })),
          },
          raw: `${scenes.length} scenes`,
        };
      }),

    changeScene: (target, scene, transition) => {
      const asked = now();
      const change = changing.then(() =>
        now() - asked > SCENE_WAIT_MS
          ? fail({ hop: 'target', code: 'refused', detail: 'OBS is still changing scenes. Nothing was changed.' })
          : guard(() => runSceneChange(connectionFor(target), scene, transition)));
      changing = change;
      return change;
    },

    close: () => {
      for (const c of connections.values()) c.close();
      connections.clear();
    },
  };
}
