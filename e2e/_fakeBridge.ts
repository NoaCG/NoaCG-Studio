import { type BrowserContext, type Page, type Route } from '@playwright/test';
import { PLAYOUT_V, VMIX_BROWSER_LOAD_PROBLEM, VMIX_OUTPUT_TOKEN_PREFIX, playedSeconds, type AgentError, type ItemRef, type ListItem, type MediaPlayback, type SequenceEntry, type SlotState, type VmixInfo, type VmixInput, type VmixPlayerSlot } from '../src/control/playoutProtocol';

// A FAKE NOACG BRIDGE AT THE NETWORK LAYER, for the playout specs that drive server clips
// (docs/CLIP_PLAYBACK_PLAN.md §10): `/health`, `/status`, `/list`, `/act` and `/state`, answered from
// a model of what the real Bridge's runner does - each file of a sequence after the one before it, a
// fade in starting that long before the end, and, for a sequence that loops, the first file again
// after the last - on a clock the test moves (`skew`). The runner itself is tested against a stateful
// fake CasparCG in cli/test/runner.test.mjs; this is only what a page can see of it.
//
// Its defaults are NoaCG Bridge 0.5.0 in front of CasparCG 2.5.0, which is what
// e2e/playout-sequence.spec.ts was written against. A spec names a newer Bridge (`features`), a
// server that can do less (`capabilities`), an action the server refuses (`refuse`), or one held in
// flight (`gate`).

export const BRIDGE = 'http://127.0.0.1:8899';
export const TOKEN = 'e2e-token';

export interface FakeVmixAction {
  verb: 'take' | 'out';
  slot: { adapter: 'vmix'; overlay: number };
  item: ItemRef;
  expectedOverlayInput?: string | null;
}

export interface FakeVmixRequest {
  target: { adapter: 'vmix' };
  action?: FakeVmixAction;
  outputUrl?: string;
}

interface FakeVmixMediaAction {
  verb: 'take' | 'sequence' | 'out' | 'out-player-instance' | 'pause' | 'resume' | 'out-player-held' | 'pause-player-held' | 'resume-player-held' | 'ending-player-held';
  slot: VmixPlayerSlot;
  item: ItemRef;
  /** A sequence's files, in the order they play. */
  entries?: SequenceEntry[];
  cueId?: string;
  loop?: boolean;
  playback?: MediaPlayback;
  fadeOut?: number;
  expectedPlayerInstance?: string;
}

interface FakeVmixMediaRequest {
  target: { adapter: 'vmix' };
  action?: FakeVmixMediaAction;
  kind?: string;
  path?: string;
  outputUrl?: never;
}

export function fakeVmix(overlays: 1 | 4 | 8 = 8, library?: {
  folder: string;
  files: Record<string, Record<string, ListItem[]>>;
  /** The Bridge times clips: trim, fades, level and the ending, as a playing clip's too. */
  timed?: boolean;
  /** The Bridge plays a sequence on a vMix player, which no released one says yet. */
  sequences?: boolean;
}) {
  const media = library && {
    ...library, choice: null as string | null, paths: [] as string[], actions: [] as FakeVmixMediaRequest[],
    choices: 0, chooseError: undefined as AgentError | undefined,
  };
  const playerNames = ['clips', 'audio'] as const;
  type Player = VmixPlayerSlot['player'];
  const players: Record<Player, SlotState> = {
    clips: { player: 'clips', layer: 0, producer: 'empty', playerOccupied: false, generation: 0, paused: false, loop: false },
    audio: { player: 'audio', layer: 0, producer: 'empty', playerOccupied: false, generation: 0, paused: false, loop: false },
  };
  const playerClock: Partial<Record<Player, number>> = {};
  const info: VmixInfo = {
    version: overlays === 4 ? '28.0.0.42' : '29.0.0.49',
    edition: overlays === 1 ? 'Basic HD' : 'Trial', overlays, inputs: 0,
  };
  const held: Record<number, { input: VmixInput } | undefined> = {};
  const kept = new Map<string, VmixInput>();
  const actions: FakeVmixRequest[] = [];
  const routes: string[] = [];
  const state: { setup?: AgentError; refuseAction?: AgentError; actionReply?: unknown; stateReply?: unknown } = {};
  let generation = 0;
  let nextInput = 2;
  const observed = performance.now();
  const emptyPlayer = (player: Player): SlotState => ({ player, layer: 0, producer: 'empty', playerOccupied: false, generation, paused: false, loop: false });
  /** When a faded Out empties its player. */
  const fadesOutAt: Partial<Record<Player, number>> = {};
  /** The sequence a player runs, and which of its files is on air. */
  const runs: Partial<Record<Player, { entries: SequenceEntry[]; index: number; loop: boolean }>> = {};
  /** What a sequence still plays after the file on air, as the Bridge reads it. */
  const comingUp = (player: Player): Pick<SlotState, 'sequence'> => {
    const run = runs[player];
    if (!run) return {};
    const { entries, index, loop } = run;
    const next = loop ? [...entries.slice(index + 1), ...entries.slice(0, index)] : entries.slice(index + 1);
    return next.length ? { sequence: { next, ...(loop ? { loop: true } : {}) } } : {};
  };
  /** One file starts on its player: a Take's own, or the next of a sequence, which keeps the instance. */
  const start = (player: Player, { item, playback, cueId, loop }: Pick<FakeVmixMediaAction, 'item' | 'playback' | 'cueId' | 'loop'>, instance: string) => {
    const file = item.name;
    const slash = file.lastIndexOf('/');
    const entry = media?.files[media.folder]?.[slash < 0 ? '' : file.slice(0, slash)]?.find(listed => listed.name === file);
    const whole = entry?.frames && entry.fps ? entry.frames / entry.fps : 0;
    const trim = playback?.trim;
    delete fadesOutAt[player];
    players[player] = {
      player, layer: 0, producer: entry?.kind === 'still' ? 'still' : 'video', generation, paused: false, loop: !!loop,
      file, playerSource: file, position: 0, segment: { start: trim?.in ?? 0, length: playedSeconds(whole, trim?.in, trim?.out) ?? 0 }, cueId, instance,
    };
    playerClock[player] = performance.now();
  };
  /** The Bridge's own switch at the end of a sequence's file: no verb was sent, so no generation moves. */
  const playNext = (player: Player) => {
    const run = runs[player];
    const instance = players[player].instance;
    if (!run || !instance) throw new Error(`No sequence runs on ${player}.`);
    run.index = (run.index + 1) % run.entries.length;
    start(player, run.entries[run.index], instance);
  };
  const playerReading = (player: Player) => {
    if (performance.now() >= (fadesOutAt[player] ?? Infinity)) {
      delete fadesOutAt[player];
      generation += 1;
      players[player] = emptyPlayer(player);
    }
    const row = { ...players[player], ...comingUp(player) };
    const at = playerClock[player];
    if (row.paused || row.playerCompleted || row.position === undefined || !row.segment || at === undefined) return row;
    const elapsed = row.position + (performance.now() - at) / 1000;
    const { length } = row.segment;
    return { ...row, position: row.loop && length > 0 ? elapsed % length : Math.min(length, elapsed) };
  };
  const outputId = (value: string) => {
    const url = new URL(value);
    url.searchParams.delete('name');
    return url.href;
  };
  const removeInput = (url: string) => kept.delete(outputId(url));
  const reply = (path: string, body: FakeVmixRequest | FakeVmixMediaRequest) => {
    routes.push(path);
    const playerAction = body.action && 'player' in body.action.slot ? body.action as FakeVmixMediaAction : undefined;
    if (path === '/act') {
      if (playerAction) media?.actions.push(body as FakeVmixMediaRequest);
      else actions.push(body as FakeVmixRequest);
      if (state.refuseAction) return { ok: false, v: PLAYOUT_V, error: state.refuseAction };
    }
    if (media && path === '/studio') return { ok: true, v: PLAYOUT_V, mediaFolder: media.folder };
    if (media && path === '/vmix/choose-folder') {
      media.choices += 1;
      if (media.chooseError) return { ok: false, v: PLAYOUT_V, error: media.chooseError };
      if (media.choice === null) return { ok: true, v: PLAYOUT_V, mediaFolder: media.folder, cancelled: true };
      media.folder = media.choice;
      return { ok: true, v: PLAYOUT_V, mediaFolder: media.folder };
    }
    if (media && path === '/list') {
      const requested = (body as FakeVmixMediaRequest).path ?? '';
      media.paths.push(requested);
      const items = media.files[media.folder]?.[requested];
      if (requested && !items) {
        return { ok: false, v: PLAYOUT_V, error: { hop: 'target', code: 'refused', detail: 'The vMix media folder could not be listed.' } };
      }
      return { ok: true, v: PLAYOUT_V, items: items ?? [] };
    }
    if (state.setup) return { ok: false, v: PLAYOUT_V, error: state.setup };
    const inputKeys = new Set([...kept.values()].map(input => input.key));
    for (const row of Object.values(held)) if (row) inputKeys.add(row.input.key);
    const vmix = { ...info, inputs: Math.max(info.inputs, inputKeys.size) };
    if (path === '/status' || path === '/connect') return {
      ok: true, v: PLAYOUT_V, vmix, version: info.version, raw: 'VERSION OK', capabilities: ['state', ...(media?.timed ? ['end', 'fade', 'trim', 'level'] : []), ...(media?.sequences ? ['sequence'] : [])],
      ...(path === '/connect' ? { servers: [] } : {}),
    };
    const remembered = body.outputUrl === undefined ? undefined : kept.get(outputId(body.outputUrl));
    if (path === '/state') return state.stateReply === undefined ? {
      ok: true, v: PLAYOUT_V, session: 'test', observedAt: Math.round(performance.now() - observed), vmix, linked: [],
      ...(media && body.outputUrl === undefined ? { players: playerNames.map(playerReading) } : {}),
      ...(remembered ? { loadProblem: VMIX_BROWSER_LOAD_PROBLEM } : {}),
      overlays: Array.from({ length: info.overlays }, (_, index) => {
        const overlay = index + 1;
        return { overlay, input: held[overlay]?.input, ...(body.outputUrl === undefined ? {} : { ownsOutput: !!remembered && held[overlay]?.input.key === remembered.key }) };
      }),
    } : state.stateReply;
    if (path === '/act' && media && playerAction) {
      const player = playerAction.slot.player;
      const before = playerReading(player);
      const { verb } = playerAction;
      if ((verb === 'out-player-instance' || verb.endsWith('-player-held')) &&
        (!playerAction.expectedPlayerInstance || playerAction.expectedPlayerInstance !== before.instance)) {
        return { ok: false, v: PLAYOUT_V, error: { hop: 'target', code: 'refused', detail: 'The playback instance changed.' } };
      }
      generation += 1;
      // Every verb but Pause and Resume ends a sequence, as the Bridge's `endPlayNext` and Out do.
      if (!verb.startsWith('pause') && !verb.startsWith('resume')) delete runs[player];
      if (verb === 'take') {
        start(player, playerAction, `test.media-${generation}`);
      } else if (verb === 'sequence') {
        const entries = playerAction.entries ?? [];
        runs[player] = { entries, index: 0, loop: !!playerAction.loop };
        start(player, entries[0], `test.media-${generation}`);
      } else if (verb.startsWith('out') && playerAction.fadeOut) {
        players[player] = { ...before, generation, playerLeaving: true };
        fadesOutAt[player] = performance.now() + playerAction.fadeOut * 1000;
      } else if (verb.startsWith('out')) {
        players[player] = emptyPlayer(player);
      } else if (verb === 'ending-player-held') {
        players[player] = { ...before, generation, loop: playerAction.playback?.end === 'loop' };
      } else {
        players[player] = { ...before, generation, paused: verb.startsWith('pause') };
      }
      playerClock[player] = performance.now();
      return state.actionReply === undefined
        ? { ok: true, v: PLAYOUT_V, raw: 'FUNCTION OK', session: 'test', generation, ...(players[player].instance ? { instance: players[player].instance } : {}) }
        : state.actionReply;
    }
    if (path === '/act' && body.action && 'overlay' in body.action.slot) {
      const { slot: { overlay }, verb, item, expectedOverlayInput } = body.action as FakeVmixAction;
      const id = outputId(item.name);
      if (verb === 'take') {
        if (kept.has(id)) return { ok: false, v: PLAYOUT_V, error: { hop: 'target', code: 'refused', detail: VMIX_BROWSER_LOAD_PROBLEM } };
        if (expectedOverlayInput !== (held[overlay]?.input.key ?? null)) {
          return { ok: false, v: PLAYOUT_V, error: { hop: 'target', code: 'refused', detail: 'The overlay changed.' } };
        }
        const number = nextInput++;
        const key = '69c8c683-9d2b-4fd4-b4c8-' + number.toString(16).padStart(12, '0');
        const input = { key, number, title: `NoaCG ${item.label}`, type: 'Browser' };
        kept.set(id, input);
        held[overlay] = { input };
      } else {
        const input = held[overlay]?.input;
        if (expectedOverlayInput !== undefined && (expectedOverlayInput !== input?.key || kept.get(id)?.key !== input?.key)) {
          return { ok: false, v: PLAYOUT_V, error: { hop: 'target', code: 'refused', detail: 'The overlay changed.' } };
        }
        if (input && kept.get(id)?.key === input.key) delete held[overlay];
      }
      generation += 1;
      return state.actionReply === undefined
        ? { ok: true, v: PLAYOUT_V, raw: 'FUNCTION OK', session: 'test', generation } : state.actionReply;
    }
    return { ok: false, v: PLAYOUT_V, error: { hop: 'agent', code: 'unsupported', detail: 'Unsupported vMix test route.' } };
  };
  return { info, held, players, actions, routes, state, reply, removeInput, media, playNext };
}

/** Settings for a paired Bridge and a studio with two channels, clips on channel 2. */
export async function seedSettings(page: Page): Promise<void> {
  await page.addInitScript(
    ([bridge, token]) => {
      // Init scripts also run in sandboxed graphic frames; only the app owns these settings.
      if (window.top !== window) return;
      localStorage.setItem(
        'spx-gfx-caspar',
        JSON.stringify({
          agentUrl: bridge,
          agentToken: token,
          host: '127.0.0.1',
          amcpPort: 5250,
          channel: 1,
          layer: 20,
          v: 1,
          channels: [
            { channel: 1, name: 'Graphics' },
            { channel: 2, name: 'Inserts' },
          ],
          clipChannel: 2,
        }),
      );
    },
    [BRIDGE, TOKEN] as const,
  );
}

interface Entry {
  file: string;
  cueId?: string;
  length: number;
  fadeIn: number;
  raw: unknown;
}

/** What the Bridge runs on one slot: the files, when the first started, and a pause. */
interface Run {
  entries: Entry[];
  startedAt: number;
  pausedAt?: number;
  instance?: string;
  /** A sequence that starts over after its last file (Loop the folder). */
  loop?: boolean;
  /** One file the server itself LOOPs (a take's `loop`). */
  serverLoop?: boolean;
  /** A web page on the slot (a take of a URL: NoaCG's output put on air), which never ends. */
  html?: boolean;
}

/** A sequence entry as the page sends it, in a `sequence` and in an ending's `then`. */
type WireEntry = { item: { name: string }; cueId?: string; playback?: { fadeIn?: number; trim?: { in?: number; out?: number } }; media: { seconds: number } };

const entryOf = (e: WireEntry): Entry => ({
  file: e.item.name,
  cueId: e.cueId,
  // The part of the file the entry plays, by the one trim rule the page and the Bridge count with.
  length: playedSeconds(e.media.seconds, e.playback?.trim?.in, e.playback?.trim?.out) ?? e.media.seconds,
  fadeIn: e.playback?.fadeIn ?? 0,
  raw: e,
});

export type FakeAction = { verb: string; slot: { channel: number; layer: number }; [k: string]: unknown };

export interface Fake {
  vmix?: ReturnType<typeof fakeVmix>;
  /** No Bridge is listening, while its configured settings stay in the browser. */
  missing: boolean;
  session: string;
  generation: Record<string, number>;
  runs: Record<string, Run | undefined>;
  /** Moves the fake's clock ahead of the wall's, as a clip playing on would. */
  skew: number;
  actions: FakeAction[];
  /** How many times the page has read `/state`. */
  stateCalls: number;
  /** Hold a captured state reply in flight to reproduce an output action overtaking it. */
  stateGate: () => Promise<void> | void;
  /** What the server's list (`CLS`) answers. */
  list: { name: string; kind: string; frames?: number; fps?: number }[];
  /** What `/health` lists. 0.5.0's by default; 0.6.0 adds `sequence-loop`. */
  features: string[];
  /** Every `/osc` request the page made, in order (docs/work-specs/osc-control-cues). Answered as
   *  sent; a repeated send id answers `repeat` as the real Bridge does. */
  osc: { sendId: string; host: string; port: number; address: string; args: { type: string; value: string }[] }[];
  /** Every `/http` request the page made, in order (issue #3151): the HTTP cue's method, URL and
   *  body exactly as the Bridge would send them. A repeated send id answers `repeat`. */
  http: { sendId: string; method: string; url: string; body?: string }[];
  /** The device's status for an `/http` request: 200 by default. Any other status is answered as
   *  the real Bridge answers a device's error: hop `target`, the status line as `raw`. */
  httpStatus: (request: { method: string; url: string }) => number;
  /** Every `/companion/press` request the page made, in order (issue #4218), and how often it looked.
   *  `companionPages` is what Companion shows; the press is refused as the Bridge refuses it when the
   *  button is not there or not called what the cue says. */
  companion: { sendId: string; address: string; page: number; row: number; column: number; pageName: string; name?: string }[];
  companionLooks: number;
  /** Every `/obs/scene` request the page made, in order, how often it asked for OBS's scenes, and
   *  what OBS has; null when OBS does not answer. */
  obsScene: { sendId: string; scene: string; transition?: string }[];
  obsLooks: number;
  obsHas: { program: string; scenes: string[]; transitions: { name: string; stinger?: true }[] } | null;
  /** The address of every page the picker read. */
  companionPagesFrom: string[];
  companionPages: { page: number; name: string; buttons: { row: number; column: number; text: string; fault?: true; image?: string }[] }[];
  /** Every `/midi` request the page made, in order (issue #3151). Answered as sent. */
  midi: { sendId: string; port: string; message: Record<string, unknown> }[];
  /** The MIDI outputs `/midi/ports` answers, and how often it was asked. */
  midiPorts: string[];
  midiPortsAsked: number;
  version: string;
  /** What `/status` lists for the server. */
  capabilities: string[];
  /** A plain take's length by file, seconds; 10 when not named. */
  lengths: Record<string, number>;
  /** The server refuses this action: its sentence, else null. Checked once the action is recorded. */
  refuse: (action: FakeAction) => string | null;
  /** What `refuse` says is no refusal: the server did not answer in time and may still do it. */
  unanswered: boolean;
  /** Awaited before the action is answered, so a spec can hold one in flight. */
  gate: (action: FakeAction) => Promise<void> | void;
  /** Holds an accepted action's answer: it has run, and so may the ones after it. */
  answer: (action: FakeAction) => Promise<void> | void;
  /** The server refuses `INFO` for the channel, as for a channel it does not have. */
  refuseState: boolean;
  /** Puts a web page on a slot (`1-20`) as another operator would, or clears it. */
  showPage: (addr: string, url: string | null) => void;
  /** The Bridge restarts: a new session that remembers nothing it started, while the server plays on
   *  what it already had - the file on air, and the one queued behind it - and then holds. */
  restart: () => void;
}

/** On one page, or on a whole browser context so its tabs share one Bridge and one server. */
export async function fakeBridge(page: Pick<Page, 'route'> | BrowserContext, init: Partial<Omit<Fake, 'restart' | 'showPage'>> = {}): Promise<Fake> {
  let count = 0;
  /** The last command of each slot. */
  const turns: Record<string, Promise<void>> = {};
  const now = () => Date.now() + fake.skew;
  const fake: Fake = {
    missing: false,
    session: 'b5',
    generation: {},
    runs: {},
    skew: 0,
    actions: [],
    stateCalls: 0,
    stateGate: () => {},
    list: [],
    features: ['state', 'playback', 'sequence'],
    osc: [],
    http: [],
    httpStatus: () => 200,
    companion: [],
    companionLooks: 0,
    obsScene: [],
    obsLooks: 0,
    obsHas: null,
    companionPagesFrom: [],
    companionPages: [],
    midi: [],
    midiPorts: [],
    midiPortsAsked: 0,
    version: init.vmix ? '0.11.0' : '0.5.0',
    capabilities: ['state', 'end', 'fade', 'trim', 'level', 'sequence'],
    lengths: {},
    refuse: () => null,
    unanswered: false,
    gate: () => {},
    answer: () => {},
    refuseState: false,
    ...init,
    showPage: (addr, url) => {
      fake.runs[addr] = url ? { entries: [{ file: url, length: 0, fadeIn: 0, raw: null }], startedAt: now(), html: true } : undefined;
    },
    restart: () => {
      fake.session = `${fake.session}r`;
      for (const run of Object.values(fake.runs)) {
        if (!run) continue;
        const { k } = where(run, ((run.pausedAt ?? now()) - run.startedAt) / 1000);
        const queued = run.entries[k + 1] ?? (run.loop ? run.entries[0] : undefined);
        run.entries = [...run.entries.slice(0, k + 1), ...(queued ? [queued] : [])];
        delete run.instance;
        delete run.loop;
      }
    },
  };
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
  const json = (route: Route, body: unknown) => route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  /** Which entry is on air after `t` seconds, and how far into it: each starts its fade in before the
   *  one before it ends; the last holds at its end, or in a loop the first comes round again. */
  function where(run: Run, t: number) {
    const n = run.entries.length;
    if (run.serverLoop) return { k: 0, position: t % run.entries[0].length };
    let start = 0;
    let k = 0;
    for (let step = 1; ; step++) {
      const i = step % n;
      if (i === 0 && !run.loop) break;
      if (step >= n && !run.loop) break;
      const next = start + run.entries[k].length - run.entries[i].fadeIn;
      if (t < next) break;
      start = next;
      k = i;
    }
    return { k, position: Math.min(run.entries[k].length, t - start) };
  }
  await page.route(`${BRIDGE}/**`, async (route) => {
    if (fake.missing) {
      await route.abort('connectionrefused');
      return;
    }
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/health') {
      return json(route, {
        ok: true, agent: 'noacg-bridge', v: 2, version: fake.version,
        adapters: fake.vmix ? ['casparcg', 'vmix'] : ['casparcg'],
        features: fake.vmix ? [...fake.features, 'vmix-output-key', ...(fake.vmix.media ? ['vmix-media', 'vmix-player-out-guard', 'vmix-player-transport-guard'] : []), ...(fake.vmix.media?.timed ? ['vmix-player-timed'] : [])] : fake.features,
      });
    }
    const body = JSON.parse(req.postData() || '{}') as { channel?: number; kind?: string; action?: FakeAction; target?: { adapter: string } };
    if (fake.vmix && body.target?.adapter === 'vmix') {
      const token = path === '/act' && !(body.action?.slot && 'player' in body.action.slot) ? VMIX_OUTPUT_TOKEN_PREFIX + TOKEN : TOKEN;
      if (req.headers().authorization !== `Bearer ${token}`) return route.fulfill({ status: 401, headers: cors });
      return json(route, fake.vmix.reply(path, body as unknown as FakeVmixRequest | FakeVmixMediaRequest));
    }
    if (path === '/osc') {
      const request = body as unknown as Fake['osc'][number];
      const repeat = fake.osc.some((o) => o.sendId === request.sendId);
      fake.osc.push(request);
      return json(route, { ok: true, v: 2, sent: { to: `${request.host}:${request.port}`, bytes: 32 }, ...(repeat ? { repeat: true } : {}) });
    }
    if (path === '/http') {
      const request = body as unknown as Fake['http'][number];
      const repeat = fake.http.some((o) => o.sendId === request.sendId);
      fake.http.push(request);
      const status = fake.httpStatus(request);
      const to = `${new URL(request.url).hostname}:${new URL(request.url).port || 80}`;
      if (status >= 200 && status < 300) return json(route, { ok: true, v: 2, sent: { to, status }, ...(repeat ? { repeat: true } : {}) });
      return json(route, { ok: false, v: 2, error: { hop: 'target', code: 'refused', detail: `${to} answered ${status}.`, raw: String(status) }, ...(repeat ? { repeat: true } : {}) });
    }
    if (path.startsWith('/companion/')) {
      if (path === '/companion/page') fake.companionPagesFrom.push(String(body.address));
      const refuse = (detail: string, code = 'refused') => json(route, { ok: false, v: 2, error: { hop: 'agent', code, detail } });
      if (!fake.companionPages.length) return refuse('Companion at 127.0.0.1:8000 does not answer.', 'unreachable');
      const at = (p: { page: number; row: number; column: number }) => fake.companionPages.find((x) => x.page === p.page)?.buttons.find((b) => b.row === p.row && b.column === p.column);
      if (path === '/companion/look') {
        fake.companionLooks += 1;
        const places = body.places as { page: number; row: number; column: number }[];
        return json(route, { ok: true, v: 2, look: { buttons: places.flatMap((p) => (at(p) ? [{ ...p, ...at(p) }] : [])), pages: fake.companionPages.map(({ page, name }) => ({ page, name })) } });
      }
      const shown = fake.companionPages.find((x) => x.page === body.page);
      if (!shown) return refuse(`Companion has no page ${String(body.page)}.`);
      if (path === '/companion/page') {
        const buttons = shown.buttons.map((b) => ({ page: shown.page, ...b }));
        return json(route, { ok: true, v: 2, companionPage: { page: shown.page, name: shown.name, last: !fake.companionPages.some((x) => x.page === shown.page + 1), rows: 4, columns: 8, buttons, pictures: buttons.some((b) => b.image) ? 'shown' : 'setting' } });
      }
      const request = body as unknown as Fake['companion'][number];
      const button = at(request);
      if (!button || shown.name !== request.pageName || (request.name !== undefined && request.name !== button.text)) return refuse(`The button at page ${request.page}, row ${request.row}, column ${request.column} in Companion is now “${button?.text ?? ''}”, not “${request.name ?? ''}”. Nothing was pressed.`);
      fake.companion.push(request);
      return json(route, { ok: true, v: 2, sent: { to: request.address } });
    }
    if (path === '/obs/scenes' || path === '/obs/scene') {
      if (path === '/obs/scenes') fake.obsLooks += 1;
      const refuse = (detail: string, code: string) => json(route, { ok: false, v: 2, error: { hop: 'target', code, detail } });
      if (!fake.obsHas) return refuse('OBS is not answering on port 4455. Start OBS.', 'unreachable');
      if (path === '/obs/scenes') return json(route, { ok: true, v: 2, obsScenes: fake.obsHas });
      const { sendId, scene, transition } = body as unknown as Fake['obsScene'][number];
      if (!fake.obsHas.scenes.includes(scene)) return refuse(`OBS has no scene "${scene}".`, 'not-found');
      fake.obsScene.push({ sendId, scene, ...(transition ? { transition } : {}) });
      return json(route, { ok: true, v: 2, sent: { to: scene } });
    }
    if (path === '/midi/ports') {
      fake.midiPortsAsked += 1;
      return json(route, { ok: true, v: 2, ports: fake.midiPorts });
    }
    if (path === '/midi') {
      const request = body as unknown as Fake['midi'][number];
      const repeat = fake.midi.some((o) => o.sendId === request.sendId);
      fake.midi.push(request);
      if (!fake.midiPorts.includes(request.port)) return json(route, { ok: false, v: 2, error: { hop: 'agent', code: 'refused', detail: `This computer has no MIDI output named ${request.port}. It has none now.` } });
      return json(route, { ok: true, v: 2, sent: { to: request.port, bytes: 3 }, ...(repeat ? { repeat: true } : {}) });
    }
    if (path === '/status') {
      return json(route, { ok: true, v: 2, version: '2.5.0 69e8ad5 Stable', raw: '201 VERSION OK', capabilities: fake.capabilities });
    }
    if (path === '/list') return json(route, { ok: true, v: 2, items: body.kind === 'media' ? fake.list : [] });
    if (path === '/state') {
      fake.stateCalls += 1;
      if (fake.refuseState) {
        return json(route, { ok: false, v: 2, error: { hop: 'target', code: 'refused', detail: 'CasparCG refused the command: 401 INFO ERROR. Check the channel and layer.', raw: '401 INFO ERROR' } });
      }
      const channel = body.channel ?? 1;
      const slots = Object.entries(fake.runs)
        .filter(([addr]) => addr.startsWith(`${channel}-`))
        .map(([addr, run]) => {
          const common = { layer: Number(addr.split('-')[1]), generation: fake.generation[addr] ?? 0 };
          if (!run) return { ...common, producer: 'empty', paused: false, loop: false };
          if (run.html) return { ...common, producer: 'html', file: run.entries[0].file, paused: false, loop: false };
          const t = ((run.pausedAt ?? now()) - run.startedAt) / 1000;
          const { k, position } = where(run, t);
          const on = run.entries[k];
          // What is still to play after the one on air: the rest, and in a loop the first ones again.
          const rest = run.loop ? [...run.entries.slice(k + 1), ...run.entries.slice(0, k)] : run.entries.slice(k + 1);
          return {
            ...common,
            producer: 'video',
            file: on.file,
            segment: { start: 0, length: on.length },
            position,
            paused: run.pausedAt !== undefined,
            loop: !!run.serverLoop,
            ...(run.instance ? { instance: run.instance } : {}),
            ...(run.instance && on.cueId ? { cueId: on.cueId } : {}),
            ...(rest.length ? { queued: { file: rest[0].file, auto: true } } : {}),
            ...(run.instance && rest.length ? { sequence: { next: rest.map((e) => e.raw), ...(run.loop ? { loop: true } : {}) } } : {}),
          };
        });
      await fake.stateGate();
      return json(route, { ok: true, v: 2, channel, session: fake.session, observedAt: Date.now(), slots });
    }
    if (path === '/act') {
      const a = body.action!;
      fake.actions.push(a);
      const addr = `${a.slot.channel}-${a.slot.layer}`;
      // One slot's commands run in the order they came, as in the real Bridge (cli/src/playout/slots.ts
      // `serial`): one held at the gate holds what came after it for that slot.
      const before = turns[addr];
      const turn = Promise.withResolvers<void>();
      turns[addr] = turn.promise;
      await before;
      // The real Bridge moves the generation before it sends, whether or not the server takes it.
      if (a.verb !== 'update' && a.verb !== 'next') fake.generation[addr] = (fake.generation[addr] ?? 0) + 1;
      await fake.gate(a);
      // Nothing below waits, so the next command starts once this one is done.
      turn.resolve();
      const refused = fake.refuse(a);
      // The real Bridge hands on CasparCG's status line with its sentence, as `raw`.
      const raw = /\b\d{3} [A-Z]+(?: [A-Z]+)*/.exec(refused ?? '')?.[0];
      if (refused) return json(route, { ok: false, v: 2, error: { hop: 'target', code: fake.unanswered ? 'uncertain' : 'refused', detail: refused, ...(raw ? { raw } : {}) } });
      if (a.verb === 'pause' || a.verb === 'resume') {
        const run = fake.runs[addr];
        if (run && a.verb === 'pause' && run.pausedAt === undefined) run.pausedAt = now();
        if (run && a.verb === 'resume' && run.pausedAt !== undefined) {
          run.startedAt += now() - run.pausedAt;
          run.pausedAt = undefined;
        }
      }
      let instance: string | undefined;
      if (a.verb === 'take' || a.verb === 'sequence') {
        instance = `${fake.session}.${++count}`;
        const entries: Entry[] =
          a.verb === 'sequence'
            ? (a.entries as WireEntry[]).map(entryOf)
            : [{ file: (a.item as { name: string }).name, cueId: a.cueId as string | undefined, length: fake.lengths[(a.item as { name: string }).name] ?? 10, fadeIn: 0, raw: null }];
        fake.runs[addr] = {
          entries,
          startedAt: now(),
          instance,
          ...(a.verb === 'sequence' && a.loop === true ? { loop: true } : {}),
          ...(a.verb === 'take' && a.loop === true ? { serverLoop: true } : {}),
          ...(a.verb === 'take' && (a.item as { kind?: string }).kind === 'url' ? { html: true } : {}),
        };
      }
      if (a.verb === 'ending') {
        // The clip on air goes on where it is and ends the new way (cli/src/playout/slots.ts): its
        // loop on or off, and what follows it `then`, or nothing.
        const run = fake.runs[addr];
        if (run) {
          const { k, position } = where(run, ((run.pausedAt ?? now()) - run.startedAt) / 1000);
          const on = run.entries[k];
          run.entries = [on, ...((a.then as WireEntry[] | undefined) ?? []).map(entryOf)];
          run.startedAt = (run.pausedAt ?? now()) - position * 1000;
          run.serverLoop = (a.playback as { end?: string } | undefined)?.end === 'loop' || undefined;
          delete run.loop;
        }
      }
      if (a.verb === 'out' || a.verb === 'clear') fake.runs[addr] = undefined;
      const generation = fake.generation[addr];
      await fake.answer(a);
      return json(route, { ok: true, v: 2, raw: '202 OK', generation, session: fake.session, ...(instance ? { instance } : {}) });
    }
    return json(route, { ok: true, v: 2, items: [] });
  });
  // On a context, every tab also keeps a route of its own that only passes requests on, so a tab
  // never drops its last route while one of its requests is in flight. When it does, Playwright
  // sends that request to the network itself while the context's handler still answers it, and the
  // answer throws "Route is already handled!" (issue #3574, a spec's `page.unroute` mid-test).
  if ('newPage' in page) {
    const passOn = (tab: Page) => tab.route(`${BRIDGE}/**`, (route) => route.fallback()).catch(() => {});
    page.on('page', passOn);
    await Promise.all(page.pages().map(passOn));
  }
  return fake;
}
