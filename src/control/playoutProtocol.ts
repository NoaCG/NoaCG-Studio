// The playout protocol: what the NoaCG page and NoaCG Bridge say to each other (docs/BRIDGE.md).
//
// This file is MIRRORED byte for byte at src/control/playoutProtocol.ts, and cli/test/playout.test.mjs
// refuses the two drifting apart. The vocabulary is deliberately not CasparCG's: the page speaks
// TARGET (which server), ITEM (what is in its library), SLOT (where on it) and VERB (what to do),
// and only the casparcg slot knows about channels and layers. An OGraf server brought its own
// target and slot additively; OBS and vMix add theirs the same way, without the page's model moving.

/** Bumped only when a route's MEANING changes. Additive fields never bump it. */
export const PLAYOUT_V = 2;

/** The adapters a Bridge may carry. `/health` says which ones this build has. */
export type AdapterId = 'casparcg' | 'ograf' | 'vmix' | 'obs';

/** Which CasparCG server: its AMCP host and port. */
export interface CasparTarget {
  adapter: 'casparcg';
  host: string;
  port: number;
}

/** Which OGraf server: the base URL of its Server API. `/ograf/v1` is appended unless the URL
 *  already ends in it, so `http://gfx:8080` and `http://gfx:8080/api/ograf/v1` both work. */
export interface OgrafTarget {
  adapter: 'ograf';
  baseUrl: string;
}

/** vMix on the Bridge's own computer, always at 127.0.0.1: its TCP API port, absent for the one
 *  the Bridge was started with (8099, vMix's own, unless `--vmix-port` named another). */
export interface VmixTarget {
  adapter: 'vmix';
  port?: number;
}

/** OBS on the Bridge's own computer, always at 127.0.0.1 over obs-websocket 5: its port, absent for
 *  the one in OBS's own settings, read again at every connect (docs/work-specs/bridge-obs-adapter). */
export interface ObsTarget {
  adapter: 'obs';
  port?: number;
}

/** Which playout system, and where. Named in every request: the Bridge stores no configuration. */
export type Target = CasparTarget | OgrafTarget | VmixTarget | ObsTarget;

/** Where on a CasparCG server: a channel and a layer. */
export interface CasparSlot {
  adapter: 'casparcg';
  channel: number;
  layer: number;
}

/** A renderer's own identifier for one of its render targets, shaped by the renderer's
 *  `renderTargetSchema`. The OGraf standard allows only a shallow object. */
export type RenderTargetId = Record<string, string | number | boolean>;

/** Where on an OGraf server: a renderer, and a render target inside it. The target is opaque -
 *  whatever the renderer's schema says, never a channel number. */
export interface OgrafSlot {
  adapter: 'ograf';
  rendererId: string;
  renderTarget: RenderTargetId;
}

/** Where in vMix: one of its overlay channels, from 1 to the `overlays` it reports. */
export type VmixPlayer = 'clips' | 'audio';

const VMIX_MEDIA_EXTENSIONS = {
  movie: ['.avi', '.m4v', '.mov', '.mp4', '.mpeg', '.mpg', '.mxf', '.qt', '.wmv'],
  still: ['.bmp', '.jpeg', '.jpg', '.png', '.tif', '.tiff'],
  audio: ['.mp3', '.wav'],
};
export type VmixMediaKind = keyof typeof VMIX_MEDIA_EXTENSIONS;

/** The files the Bridge can play in a vMix Video List. */
export function vmixMediaKind(name: string): VmixMediaKind | undefined {
  const parts = name.split(/[\\/]/);
  const leaf = parts[parts.length - 1];
  const dot = leaf.lastIndexOf('.');
  if (dot <= 0) return undefined;
  const extension = leaf.slice(dot).toLowerCase();
  return (Object.keys(VMIX_MEDIA_EXTENSIONS) as VmixMediaKind[])
    .find(kind => VMIX_MEDIA_EXTENSIONS[kind].includes(extension));
}

export interface VmixOverlaySlot {
  adapter: 'vmix';
  overlay: number;
}

export interface VmixPlayerSlot {
  adapter: 'vmix';
  player: VmixPlayer;
}

export type VmixSlot = VmixOverlaySlot | VmixPlayerSlot;

/** Where in OBS: a browser source (an OBS input) by name, in a scene by name. */
export interface ObsSlot {
  adapter: 'obs';
  scene: string;
  source: string;
}

export type Slot = CasparSlot | OgrafSlot | VmixSlot | ObsSlot;

/** What a library holds. `url` is a web page the target's browser engine loads - the NoaCG
 *  output URL is one - and is never listed, only taken. */
export type ItemKind = 'template' | 'media' | 'url';

export interface ItemRef {
  kind: ItemKind;
  name: string;
  /** The name a person sees for it, where the target shows one: a `url` taken on vMix is the input
   *  `NoaCG <label>`, the production's title. */
  label?: string;
}

/**
 * How a media file plays (docs/CLIP_PLAYBACK_PLAN.md §9): one descriptor for a take and for each
 * entry of a sequence. Every field is optional, and an action without one plays exactly as it did
 * before any of them existed. Times are SECONDS, never frames: the adapter converts them with the
 * channel's own rate. A Bridge refuses a field its adapter cannot honour, naming the hop, and never
 * drops one.
 */
export interface MediaPlayback {
  /** What the file does at its end: `clear` empties the layer (fading for `fadeOut`), `loop`
   *  repeats it until Out. Absent = it holds its last frame. Playing another file next is a
   *  `sequence`, never an ending. */
  end?: 'hold' | 'clear' | 'loop';
  /** A MIX into this file from whatever the layer showed before it. */
  fadeIn?: number;
  /** The fade to nothing when the file ends into nothing: `clear` at its end. Out carries its own. */
  fadeOut?: number;
  /** A linear gain on the file's own sound, from the cue's level (10^(dB/20)). Absent = 1. It goes
   *  out with the file, so it stays with the file when the server switches to it by itself. */
  gain?: number;
  /** The part of the file that plays, seconds into the file. */
  trim?: { in?: number; out?: number };
}

/** The shortest a member of a sequence after the first may play, seconds: the Bridge queues each
 *  next file while the one before it plays, reading four times a second, so this is always in
 *  time. In a sequence that loops the first follows the last, so it counts for every member. The
 *  page offers Play next and the Bridge accepts a sequence by this one number. */
export const MIN_SEQUENCE_MEMBER_S = 2;

/** The most files one sequence plays: the Bridge refuses a longer one, and the page says so first. */
export const MAX_SEQUENCE_ENTRIES = 100;

/** How long a file plays from `start` to `end` in it, seconds: the end clamped to the file's
 *  length, never below nothing; unknown when neither an end nor the file's length is known. The one
 *  trim rule both sides count with - the Bridge's refusals, the page's Play next and TO STUDIO. */
export function playedSeconds(whole: number | undefined, start = 0, end?: number): number | undefined {
  const stop = end === undefined ? whole : whole === undefined ? end : Math.min(end, whole);
  return stop === undefined ? undefined : Math.max(0, stop - start);
}

/** One file of a sequence: what plays, how, the cue it came from, and what the server's own list
 *  says the file is. A still never ends, so it can never be one. */
export interface SequenceEntry {
  item: ItemRef;
  cueId?: string;
  playback?: MediaPlayback;
  /** The server's word for the file and its whole length in seconds, from its list. The Bridge
   *  refuses a member that could not be queued ahead in time (docs/CLIP_PLAYBACK_PLAN.md §6.10). */
  media: { kind: 'movie' | 'audio'; seconds: number };
}

/** A graphic's field values. An OGraf slot takes the JSON types the graphic's manifest declares
 *  (a list, a number, a switch) from a Bridge that lists the `ograf-types` feature; one without it
 *  turns them into text. Every other slot takes text, and the Bridge makes it so. */
export type SlotData = Record<string, unknown>;

/**
 * One operator verb. Each one is one command on the target, and the payload carries no page
 * state, so the same object can later travel as a row in the durable command log. A slot-only
 * verb may name the `item` the page believes is in the slot: `out` on a template plays its exit
 * through the CG layer, where `out` on a clip stops the video layer.
 */
export type PlayoutAction =
  /** `cueId` names the page's cue, which the Bridge keeps with what it started so a reading can
   *  match the slot back to its cue after a reload (docs/CLIP_PLAYBACK_PLAN.md §6.7). A Bridge
   *  from before it reads the action field by field and never sees it. `playback` is for media
   *  only; a Bridge that does not list the `playback` feature must never be sent one. */
  | { verb: 'take'; item: ItemRef; slot: Slot; data?: SlotData; loop?: boolean; cueId?: string; playback?: MediaPlayback; imageFit?: 'fit' | 'stretch'; expectedOverlayInput?: string | null }
  /** `expectedInstance`, on an OGraf slot: the take the page means, by its instance id. When the Bridge
   *  holds another there, nothing is sent. Update and Next need it to be held; Out does not, because
   *  after a Bridge restart it still has to reach the graphic. */
  | { verb: 'update'; slot: Slot; data: SlotData; expectedInstance?: string }
  | { verb: 'next' | 'pause' | 'resume'; slot: Slot; item?: ItemRef; expectedPlayerInstance?: string; expectedInstance?: string }
  /** `fadeOut` fades a clip to nothing. A vMix panel Out carries the displayed input key. On a CasparCG
   *  slot `expectedInstance` and `expectedCue` name the playback the page means, by its instance id and
   *  its cue: when the Bridge knows something else plays there, nothing is sent (`replaced`). Needs the
   *  `out-guard` feature: an older Bridge refuses `expectedInstance` there. */
  | { verb: 'out'; slot: Slot; item?: ItemRef; fadeOut?: number; expectedOverlayInput?: string; expectedPlayerInstance?: string; expectedInstance?: string; expectedCue?: string }
  /** Remove whatever is in the slot at once, with no exit: the All out an OGraf server offers. On
   *  vMix it names the output (`item`) and removes only that from its channel. */
  | { verb: 'clear'; slot: Slot; item?: ItemRef }
  /** Play the first entry now and each of the rest when the one before it ends, run by the Bridge
   *  (Play next and a Play-through folder, docs/CLIP_PLAYBACK_PLAN.md §6.10). Needs the `sequence`
   *  feature and capability. `loop` plays the first entry again after the last, until Out (Loop the
   *  folder): no entry then has an ending of its own, and it needs the `sequence-loop` feature too.
   *  A Bridge without that feature reads the action field by field and would drop `loop`, so the
   *  page never sends it one. */
  | { verb: 'sequence'; slot: Slot; entries: SequenceEntry[]; loop?: boolean }
  /** Change how the clip on air ends while it plays, without playing it again: the operator lets a
   *  clip loop until the host is ready, then moves on. `item` is the clip the page believes is on
   *  air; the Bridge refuses the change unless it started that clip there itself. `playback` is the
   *  new ending and the fade a Clear ends on (absent = hold its last frame); `then` instead plays
   *  these files after it, run as a sequence whose first entry is the clip already on air. Needs the
   *  `ending` feature: a Bridge without it refuses the verb. */
  | { verb: 'ending'; slot: Slot; item: ItemRef; playback?: Pick<MediaPlayback, 'end' | 'fadeOut'>; then?: SequenceEntry[]; expectedPlayerInstance?: string };

export type PlayoutVerb = PlayoutAction['verb'];

/** One entry of a target's library, as `/list` returns it. */
export interface ListItem {
  /** What a take names: a CasparCG path, or an OGraf graphic's id. */
  name: string;
  /** The name to show, when the target keeps one apart from `name` (an OGraf graphic's own). */
  label?: string;
  /** vMix library path relative to the configured media folder. */
  path?: string;
  /** The target's own word for it: `template`, `movie` / `still` / `audio` for media, or `graphic`. */
  kind: string;
  frames?: number;
  fps?: number;
  bytes?: number;
  /** `YYYYMMDDHHMMSS` as the target reports it, for cache keys and "changed" labels. */
  changed?: string;
}

/** Which hop failed, and why, in words the page can show. */
export type AgentErrorCode =
  | 'no-media-scanner'
  | 'refused'
  | 'unreachable'
  | 'not-found'
  | 'unsupported'
  | 'usage'
  /** A named CasparCG Out: something else plays on the slot now, so nothing was sent. */
  | 'replaced'
  /** The command was sent and no clear answer came back: it may or may not have happened.
   *  Look at the output before repeating it - the Bridge never retries one by itself. */
  | 'uncertain';

export interface AgentError {
  /** `agent` is the Bridge itself refusing; `target` is the playout system behind it. */
  hop: 'agent' | 'target';
  code: AgentErrorCode;
  /** One sentence naming what happened. */
  detail: string;
  /** The target's own status line, when there was one. */
  raw?: string;
  /** Why a target on this computer could not be reached, for the one sentence the page shows:
   *  `not-running` is nothing listening on the port, `not-vmix` a port that does not greet the way
   *  vMix's TCP API does; the rest are OBS's (`ObsSetupState`). */
  setup?: 'not-vmix' | ObsSetupState;
  /** A failed vMix Load had already identified the new Browser input. */
  browserAdded?: true;
  /** A failed OGraf Take had already cleared the place: what was on it is gone. */
  cleared?: true;
  /** ... and had loaded its graphic, which did not play, or did not say so. */
  loaded?: true;
}

/** Why OBS on this computer could not be reached (docs/work-specs/bridge-obs-adapter, the setup
 *  table): no settings found, its WebSocket server off, OBS not running, something else on the port,
 *  the password in its settings refused (4009), an OBS older than 28 (4010), or the Bridge
 *  disconnected in OBS's session list (4011), which only `/connect` clears. */
export type ObsSetupState = 'not-found' | 'server-off' | 'not-running' | 'not-obs' | 'password' | 'old' | 'kicked';

/** What a Bridge understands beyond the routes every v2 Bridge answers. `/health` lists them; a
 *  Bridge that lists none is older than all of them. It says nothing about any server.
 *  `playback` is a take's `playback` and an out's `fadeOut`; `sequence` is the `sequence` verb, and
 *  `sequence-loop` a sequence's `loop`. `servers` is `/servers` and `/connect`: the CasparCG
 *  servers this Bridge remembers connecting to. `studio` is each remembered server's `studio` and
 *  `/studio`, which keeps it. `pair-link` is `/pair-link`: a fresh pairing code for another browser.
 *  `ending` is the `ending` verb: a clip's ending changed while it plays. `channels` is `/channels`:
 *  the channels a server reports it has. `gain-20` is a take's gain up to +20 dB. `media-folder` is
 *  `/media-folder`: the shared folder each remembered CasparCG server's files are read from.
 *  `audio` is `/audio/start`, `/audio/job` and `/audio/cancel`: the waveform and loudness jobs,
 *  listed only when this Bridge carries its audio reader. `osc` is `/osc`: one OSC message sent as
 *  one UDP datagram (docs/work-specs/osc-control-cues). `http` is `/http`: one HTTP request for an
 *  HTTP cue, under the OSC cue's destination rules (issue #3151). `midi` is `/midi` and `/midi/ports`:
 *  one message to a MIDI output of this computer, listed only when this Bridge carries its MIDI
 *  driver for this system. `companion` is `/companion/press`, `/companion/look` and
 *  `/companion/page`: Bitfocus Companion's buttons (docs/work-specs/companion-cues). `media-copy` is `/media/copy` and
 *  `/media/copy-job`: a server file copied to a CasparCG-safe name beside it in the linked folder.
 *  `ograf-cues` is what an OGraf cue needs (docs/work-specs/bridge-ograf-cues): `/graphic`, `/state`
 *  for an OGraf server's places, and a Bridge that knows its own graphic instance on each.
 *  `data-file` is `/data-file/choose`, `/read` and `/forget`: a file on the Bridge's computer that a
 *  production reads its data from, listed only where there is a window to choose it in.
 *  `obs-scenes` is `/obs/scenes` and `/obs/scene`: a scene change in OBS for a cue made for it
 *  (docs/work-specs/obs-scene-cues). `out-guard` is a CasparCG Out that names its playback
 *  (`expectedInstance`, `expectedCue`). `update` is `/update`: a newer version that this Bridge gets by
 *  itself and uses from its next start on (issue #5168), listed only by the program for Windows.
 *  `window` is `GET /window`: the small window that lets Safari reach the Bridge (issue #5250). */
export type BridgeFeature = 'state' | 'playback' | 'sequence' | 'sequence-loop' | 'servers' | 'studio' | 'pair-link' | 'ending' | 'channels' | 'image-fit' | 'vmix-output-key' | 'vmix-media' | 'vmix-player-out-guard' | 'vmix-player-transport-guard' | 'vmix-player-timed' | 'gain-20' | 'media-folder' | 'audio' | 'osc' | 'media-copy' | 'http' | 'midi' | 'companion' | 'ograf-types' | 'ograf-cues' | 'data-file' | 'obs-scenes' | 'out-guard' | 'update' | 'window';

/** The loudest gain a take's `playback.gain` may carry: +20 dB with the `gain-20` feature, +6 dB
 *  (2) before it. The page asks for `gain-20` before it sends anything above +6 dB. */
export const MAX_GAIN_20 = 10;
export const MAX_GAIN_6 = 2;

/** Prefix the paired token for keyed vMix verbs so a legacy Bridge refuses the request even if it
 * replaced the new Bridge after the browser's capability probe. The token itself is unchanged. */
export const VMIX_OUTPUT_TOKEN_PREFIX = 'vmix-output-key:';

/** What a TARGET can do, from its adapter and its version. `/status` lists them, because only
 *  a request that names a target can say. The page offers a control only when both lists say yes.
 *  `end` is a clip's Clear at its end, `fade` its fades, `trim` its start and end in the file,
 *  `level` its gain, and `sequence` playing one file after another. */
export type TargetCapability = 'state' | 'end' | 'fade' | 'trim' | 'level' | 'sequence' | 'image-fit';

/** What `GET /health` answers, to any origin and without a token. */
export interface HealthReply {
  ok: true;
  agent: 'noacg-bridge';
  v: number;
  version: string;
  adapters: AdapterId[];
  features?: BridgeFeature[];
}

export interface StatusReply {
  ok: true;
  /** The target's own version string. */
  version: string;
  raw: string;
  capabilities?: TargetCapability[];
  /** What a vMix target is, from its state XML. */
  vmix?: VmixInfo;
  /** What an OBS target is: its canvas, the scenes on program and preview, and every scene. */
  obs?: ObsInfo;
}

/** OBS as `/status` and `/connect` read it. `previewScene` is absent outside Studio Mode. */
export interface ObsInfo {
  canvas: { width: number; height: number };
  programScene: string;
  previewScene?: string;
  scenes: string[];
}

/** A vMix as `/status` and `/connect` read it. `overlays` is the number of overlay channels its UI
 *  offers (8 from vMix 29, 4 before, 1 on a Basic edition), never the XML's own `<overlay>` count;
 *  `inputs` the number of inputs it holds now. */
export interface VmixInfo {
  version: string;
  edition: string;
  overlays: number;
  inputs: number;
}

/** One vMix input, by the key that names it for good and the number that is only its position. */
export interface VmixInput {
  key: string;
  number: number;
  title: string;
  type: string;
}

/** vMix reports a four-part version in its state XML. */
export const VMIX_VERSION = /^\d+\.\d+\.\d+\.\d+$/;

/** vMix names inputs with GUIDs. */
export const VMIX_INPUT_KEY = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** One vMix overlay channel and the input on it, if any. */
export interface VmixOverlayState {
  overlay: number;
  input?: VmixInput;
  /**
   * Present when this reading named an output URL. True when the overlay holds the Browser
   * with the kept key. The current page of that Browser is unverified.
   */
  ownsOutput?: boolean;
}

/** The most overlay channels a vMix offers (vMix 29): a vmix slot's highest channel. */
export const MAX_VMIX_OVERLAYS = 8;

/** How many overlay channels this vMix's UI offers, the one place the rule lives: 8 from vMix 29,
 *  4 before it, and 1 on a Basic edition. The XML's own `<overlay>` count (16 on 29) is not it. Only
 *  vMix 29 Trial has been measured; the rest is vMix's published edition table. */
export function vmixOverlayCount(version: string, edition: string): number {
  if (/^basic/i.test(edition.trim())) return 1;
  return Number.parseInt(version, 10) >= 29 ? MAX_VMIX_OVERLAYS : 4;
}

export const VMIX_BROWSER_LOAD_PROBLEM = 'Bridge cannot verify the current vMix Browser page. Check it in vMix, unload it if needed, and remove it when safe before loading again.';

/** `POST /state` with a vMix `{ target }`: what each overlay channel holds, and for each production
 *  linked to this Bridge whether its output is on a channel and which of its cues are up. */
export interface VmixStateReply {
  ok: true;
  session: string;
  observedAt: number;
  /** Edition and channel count from the same XML as the overlay rows. */
  vmix: VmixInfo;
  overlays: VmixOverlayState[];
  players?: SlotState[];
  /** The scoped output cannot be loaded. A reported owned input can still be unloaded. */
  loadProblem?: string;
  linked: { id: string; output: { onOverlay?: number }; live: string[] }[];
}

/**
 * How a studio uses one CasparCG server (docs/work-specs/studio-day-playout D7): its channels as the
 * studio names them, where NoaCG's own output plays, and where new media starts. The page owns what
 * it means; the Bridge keeps it per server so every browser paired with it opens with the same setup.
 */
export interface StudioSetup {
  /** The server's channels, each with the studio's name for it (`Channel 2` until renamed). */
  channels: { channel: number; name: string }[];
  /** The NoaCG output's slot: the one slot no server item may take. */
  output: { channel: number; layer: number };
  /** The channel a new server video, still or audio file starts on. */
  newMedia: number;
}

/** The most channel rows a studio setup holds. */
export const MAX_STUDIO_CHANNELS = 99;
/** The longest name a channel row keeps, in characters. */
export const MAX_CHANNEL_NAME = 60;
/** The highest channel number, and the highest layer, a studio setup holds. */
export const MAX_STUDIO_CHANNEL = 999;
export const MAX_STUDIO_LAYER = 9999;

/** A CasparCG server a Bridge remembers connecting to: host and port, and with the `studio` feature
 *  the studio's setup for it once a page has kept one there. */
export interface RememberedServer {
  host: string;
  port: number;
  studio?: StudioSetup;
  /** With `media-folder`: the folder this computer reads the server's media files from, a network
   *  share such as `\\PLAYOUT\media` (docs/AUDIO_TIMELINE_LOUDNESS_PLAN.md §3.2). */
  mediaFolder?: string;
}

/** The longest media folder path a Bridge keeps. */
export const MAX_MEDIA_FOLDER = 400;

export function isRememberedServerAddress(v: unknown): v is RememberedServer {
  if (!v || typeof v !== 'object') return false;
  const { host, port } = v as Record<string, unknown>;
  return (
    typeof host === 'string' &&
    host.length > 0 &&
    host.length <= 253 &&
    !/\s/.test(host) &&
    typeof port === 'number' &&
    Number.isInteger(port) &&
    port > 0 &&
    port < 65536
  );
}

const wholeIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/**
 * A studio setup, or null when it is not one. Read the same way from the page and from the file, so
 * what the Bridge hands a page is always whole. What it MEANS (a duplicate row, New media on a channel
 * no row names) is the page's to judge; this only keeps the shape and the sizes bounded.
 */
export function readStudio(v: unknown): StudioSetup | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const { channels, output, newMedia } = v as Record<string, unknown>;
  if (!Array.isArray(channels) || channels.length === 0 || channels.length > MAX_STUDIO_CHANNELS) return null;
  const rows: StudioSetup['channels'] = [];
  for (const row of channels) {
    const { channel, name } = (row ?? {}) as Record<string, unknown>;
    if (!wholeIn(channel, 1, MAX_STUDIO_CHANNEL) || typeof name !== 'string' || name.length > MAX_CHANNEL_NAME) return null;
    rows.push({ channel, name });
  }
  const { channel, layer } = (output ?? {}) as Record<string, unknown>;
  if (!wholeIn(channel, 1, MAX_STUDIO_CHANNEL) || !wholeIn(layer, 0, MAX_STUDIO_LAYER) || !wholeIn(newMedia, 1, MAX_STUDIO_CHANNEL)) return null;
  return { channels: rows, output: { channel, layer }, newMedia };
}

/** One channel a server reports having: its number and its video mode in the server's own words
 *  (`1080i5000`). */
export interface ServerChannel {
  channel: number;
  mode: string;
}

/** What `POST /channels` answers, given `{ target }`: the server's channels, read off a bare `INFO`
 *  (CasparCG). Nothing is sent to a layer. */
export interface ChannelsReply {
  ok: true;
  channels: ServerChannel[];
}

/** What `POST /servers` answers: the servers this Bridge connected to, most recent first. */
export interface ServersReply {
  ok: true;
  servers: RememberedServer[];
}

/** What `POST /connect` answers: `/status`, and the list with this server now first. */
export interface ConnectReply extends StatusReply {
  servers: RememberedServer[];
}

/** What `POST /studio` answers, given `{ target, studio }` for a server in the list: the list, with
 *  that server's setup replaced. It contacts no server. */
export interface StudioReply {
  ok: true;
  servers: RememberedServer[];
}

/**
 * Whether this computer can read a server's files through its linked media folder. `linked`: the
 * folder holds the server's files. `not-linked`: no folder is set. `access-denied`: Windows refused
 * this user (sign in to the share). `offline`: the folder cannot be reached. `not-this-server`: the
 * folder answers but holds none of the files the server lists, or different copies of them.
 * `unchecked`: the folder can be read, but the server did not list its files to compare.
 */
export type MediaFolderState = 'linked' | 'not-linked' | 'access-denied' | 'offline' | 'not-this-server' | 'unchecked';

export interface MediaFolderCheck {
  state: MediaFolderState;
  folder?: string;
  /** One sentence for the operator. */
  detail: string;
}

/** What `POST /media-folder` answers, given `{ target }` to check the folder kept for that server,
 *  or `{ target, folder }` to keep a new one first (`folder: null` forgets it). */
export interface MediaFolderReply {
  ok: true;
  servers: RememberedServer[];
  check: MediaFolderCheck;
}

/** What an audio job reads: the waveform of the whole file, or the loudness of the part that airs. */
export type AudioJobKind = 'waveform' | 'measure';

/** An audio job, as `/audio/start` asks for it: a media file from the server's list, by name. */
export interface AudioJobRequest {
  kind: AudioJobKind;
  name: string;
  /** For `measure`: the part that airs, seconds into the file. Absent ends are the file's own. */
  trimIn?: number;
  trimOut?: number;
  /** For `waveform`: how many columns, 100 to 4000. */
  bins?: number;
}

/** Why an audio job could not read the file, in words the page shows beside it. The media folder
 *  states, then the file's own: `missing` (no file of that name), `ambiguous` (more than one),
 *  `differs` (a file of that name, but not the size the server lists), `changed` (it changed while
 *  it was read), `unreadable` (the reader could not decode it), `no-reader` (this Bridge has none). */
export type AudioJobProblem = Exclude<MediaFolderState, 'linked'> | 'missing' | 'ambiguous' | 'differs' | 'changed' | 'unreadable' | 'no-reader';

/** The loudness of the part that airs, on a stereo programme (channels 1 and 2 of every track
 *  merged, as CasparCG plays it). */
export type AudioMeasure =
  | { kind: 'measured'; integrated: number; truePeak: number; seconds: number; layout: 'stereo' }
  | { kind: 'silent'; seconds: number }
  | { kind: 'too-short'; seconds: number }
  | { kind: 'no-audio' };

/** Per column, the lowest and highest sample across every channel, -1 to 1. */
export interface AudioWaveform {
  seconds: number;
  min: number[];
  max: number[];
  silentFile?: true;
}

/** What `/audio/start`, `/audio/job` and `/audio/cancel` answer: the job as it stands. `fileKey` is
 *  the file's size and date as the server lists them (`bytes:changed`), for the page's cache. */
export interface AudioJobReply {
  ok: true;
  id: string;
  state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  /** 0 to 1 while running. */
  progress: number;
  fileKey?: string;
  measure?: AudioMeasure;
  waveform?: AudioWaveform;
  problem?: { code: AudioJobProblem; detail: string };
}

/** A server file to copy to a CasparCG-safe name (`media-copy`): `name` as the server lists it,
 *  `to` the new file name in the same folder, without its extension (the file keeps its own). */
export interface MediaCopyRequest {
  name: string;
  to: string;
}

/** Why a copy did not happen or did not finish, beyond the reasons a file cannot be read:
 *  `exists` (a file of that name is already beside it), `unsafe-name` (`to` is not a safe name),
 *  `outside` (the folder leads out of the share), `write-denied` (the share refused the write),
 *  `no-space` (the disk is full), `failed` (anything else; the detail says what). */
export type MediaCopyProblem = AudioJobProblem | 'exists' | 'unsafe-name' | 'outside' | 'write-denied' | 'no-space' | 'failed';

/** What `/media/copy` and `/media/copy-job` answer: the copy as it stands. Once `done`, `copied`
 *  is the new file's name as the server lists it, and `listed` whether the server listed it within
 *  a few seconds of the copy (its media scanner may still be catching up). */
export interface MediaCopyReply {
  ok: true;
  id: string;
  state: 'running' | 'done' | 'failed';
  /** 0 to 1. */
  progress: number;
  copied?: string;
  listed?: boolean;
  problem?: { code: MediaCopyProblem; detail: string };
}

export interface VmixStudioReply {
  ok: true;
  mediaFolder: string;
}

export interface VmixChooseFolderReply extends VmixStudioReply {
  cancelled?: true;
}

/** What `POST /pair-link` answers: a fresh one-time pairing code, good for `expiresIn` seconds. The
 *  page puts it in a link for another browser, on its own origin and this Bridge's port. */
export interface PairLinkReply {
  ok: true;
  code: string;
  expiresIn: number;
}

/** One browser source in an OBS scene, as `/state` reads it. `page` is the source's `url`, or its
 *  `local_file` when it shows a local file. The generation, instance and cue are the Bridge's own, as
 *  on every other slot: the instance holds while the source is shown with the page it was taken with. */
export interface ObsSlotState {
  source: string;
  shown: boolean;
  producer: 'html' | 'empty';
  page: string;
  generation: number;
  instance?: string;
  cueId?: string;
}

/** `POST /state` with an OBS `{ target, scene }`: each browser source in the scene, and whether the
 *  scene is on program or preview. `session` is this Bridge process, as on every reading; `link` is
 *  the Bridge's obs-websocket session, which changes whenever that session is opened again, so a
 *  reading from another link is not comparable with this one. */
export interface ObsStateReply {
  ok: true;
  scene: string;
  session: string;
  link: string;
  observedAt: number;
  onProgram: boolean;
  onPreview: boolean;
  slots: ObsSlotState[];
}

/**
 * What one slot holds, as the Bridge read it off the server (`POST /state`,
 * docs/CLIP_PLAYBACK_PLAN.md §6.7). Times are seconds. A clip's `segment` is the part of the file
 * that plays - its start in the file and its length - and `position` is how far into the SEGMENT
 * it is, so a trimmed clip counts down its own length, never the file's.
 */
export interface SlotState {
  player?: VmixPlayer;
  /** The picked vMix name, confirmed to still resolve to the held file. */
  playerSource?: string;
  /** A current Bridge confirmed a foreign occupant (true) or an empty player (false). */
  playerOccupied?: boolean;
  /** vMix reported the selected file as Completed. The position and Loop setting remain native. */
  playerCompleted?: true;
  /** A faded Out is taking the file off: it is off air as far as any cue goes, unless the fade is
   *  given up and a later reading no longer says so. */
  playerLeaving?: true;
  /** The slot's layer; the channel is the request's. */
  layer: number;
  /** `empty` after a STOP, `colour` after `PLAY … EMPTY`; nothing is on air in either. */
  producer: 'video' | 'still' | 'colour' | 'html' | 'empty' | 'other';
  /** A clip's or audio file's name as it was played; a still's or a page's path. */
  file?: string;
  segment?: { start: number; length: number };
  position?: number;
  paused: boolean;
  loop: boolean;
  /** While a MIX into this clip is running, how far it has got, 0 to 1. */
  transition?: { progress: number };
  /** The file waiting behind it (`LOADBG`), and whether it plays by itself at the end (`AUTO`). */
  queued?: { file: string; auto: boolean };
  /** What this Bridge started here and still sees playing: its id, and the cue the page named. */
  instance?: string;
  cueId?: string;
  /** This Bridge's take on the slot is not on the layer yet: the server answers a PLAY before the
   *  clip is there, and for a moment the layer still shows what it held before (nothing, or the
   *  previous clip). The rest of the reading is that previous content, not the take's. */
  arriving?: boolean;
  /** A sequence this Bridge runs on the slot: the entries still to play after the one on air, in
   *  order. The slot's `cueId` is the entry on air. `loop`: it starts over after its last entry until
   *  Out, and `next` is then every other entry in the order they play from here. It is never the
   *  server's own LOOP on one file, which is `loop` above. */
  sequence?: { next: SequenceEntry[]; loop?: boolean };
  /** The slot's action counter as of this reading. Every Take, Out, Clear, Pause and Resume moves
   *  it first. */
  generation: number;
}

/** `POST /state` with `{ target, channel }`: every layer the channel holds, and every layer this
 *  Bridge acted on there even when the server no longer reports it. */
export interface StateReply {
  ok: true;
  channel: number;
  /** This Bridge process. Every instance id starts with it, so an instance from before a restart
   *  can be told from one somebody else started. */
  session: string;
  /** CasparCG: the Bridge's connection to the server (issue #2252), which changes whenever that
   *  connection is lost. The same link as a reading that found the output there means nothing
   *  restarted between them; a Bridge from before it says nothing. */
  link?: string;
  /** The Bridge's own monotonic clock at the reading, ms. */
  observedAt: number;
  slots: SlotState[];
}

/** One graphic instance a place on an OGraf server holds. `graphic` is its graphic's id. */
export interface OgrafLoaded {
  graphicInstanceId: string;
  graphic?: string;
}

/**
 * What one place on an OGraf server holds (`POST /state`). The API reports what is LOADED there, not
 * what shows: a graphic taken off can stay loaded. What this Bridge did with the instance it loaded
 * is beside it, only while that instance is still there.
 */
export interface OgrafPlaceState {
  slot: OgrafSlot;
  /** False when the place could not be read: `error` says why, and `graphics` is absent. A server
   *  that knows no such renderer or place now reads as empty, which is no proof that a graphic is off
   *  air: a renderer page that lost its connection still shows it. */
  read: boolean;
  error?: AgentError;
  graphics?: OgrafLoaded[];
  /** The place's action counter as of this reading. Every Take, Next, Out and Clear moves it first. */
  generation: number;
  /** This Bridge's own take there: its id, its graphic's id, and the cue the page named. */
  instance?: string;
  graphic?: string;
  cueId?: string;
  /** The step it is on, from 0, when the graphic said. */
  step?: number;
  /** Next was accepted on its last step, so it has taken itself off. */
  ended?: true;
  /** This Bridge's Out was accepted. */
  stopped?: true;
  /** It is loaded, and whether it is on air is not known: its play failed, or a play or an Out got no
   *  clear answer. */
  unconfirmed?: true;
}

/** `POST /state` with an OGraf `{ target, slots }`: each place asked for, and every other place where
 *  this Bridge still holds a take on that server. */
export interface OgrafStateReply {
  ok: true;
  session: string;
  observedAt: number;
  places: OgrafPlaceState[];
}

/** The most places one OGraf `/state` names; a page with more asks again. */
export const MAX_OGRAF_PLACES = 50;

/** `POST /graphic` with an OGraf `{ target, name }`: the graphic's own manifest, as the server sent it. */
export interface GraphicReply {
  ok: true;
  manifest: Record<string, unknown>;
}

/** One renderer an OGraf server offers, with the targets it reports and the schema a render
 *  target identifier must follow. */
export interface PlayoutRenderer {
  id: string;
  name: string;
  description?: string;
  /** The renderer's GDD object schema for `OgrafSlot.renderTarget`, as the server sent it. */
  renderTargetSchema?: Record<string, unknown>;
  /** The render targets it offers, idle ones included, each with its own label. */
  targets?: { renderTarget: RenderTargetId; name: string; description?: string }[];
  /** Whether the renderer answered for itself. One that did not has neither schema nor targets here. */
  answered?: boolean;
}

export interface ListReply {
  ok: true;
  items: ListItem[];
  /** Where the items can play, from a target that has renderers (OGraf). */
  renderers?: PlayoutRenderer[];
}

export interface ThumbnailReply {
  ok: true;
  /** Base64 PNG, as CasparCG returns it. */
  png: string;
}

export interface ActReply {
  ok: true;
  raw: string;
  /** The slot's generation after this action: a reading older than it is from before it. */
  generation?: number;
  /** The Bridge process that counted it. A restarted Bridge counts from zero again, so a
   *  generation only compares with readings from the same session. */
  session?: string;
  /** A take's instance id, which the slot's readings carry for as long as it plays. */
  instance?: string;
  /** The action happened, and a later part of it did not: a clip on air whose Clear at the end the
   *  server refused, say. One sentence for the operator. */
  warning?: string;
  /** OGraf: the step a Take or Next left the graphic on, when it said, and whether Next took it past
   *  its last (`OgrafPlaceState`). */
  step?: number;
  ended?: true;
}

export interface ErrorReply {
  ok: false;
  error: AgentError;
  /** A failed `/act` on an OGraf place: the place's generation after it, the Bridge process that
   *  counted it, and the instance a Take loaded and could not play. */
  generation?: number;
  session?: string;
  instance?: string;
}

/** What `POST /pair` answers after exchanging a valid one-time pairing code. */
interface PairReply {
  ok: true;
  token: string;
}

/** The status and data lines from an AMCP command. */
export interface AmcpReply {
  code: number;
  status: string;
  lines: string[];
}

/** The terminal's `POST /amcp` route carries the command and AMCP response on any AMCP status. */
interface TerminalAmcpReply extends AmcpReply {
  ok: boolean;
  command: string;
}

/** One OSC argument as the page sends it: a string, an int32 or a float32, its value as typed. */
export interface OscArgWire {
  type: 's' | 'i' | 'f';
  value: string;
}

/** What `POST /osc` takes: one message for one destination, under the press's own send id. */
export interface OscRequestWire {
  sendId: string;
  host: string;
  port: number;
  address: string;
  args: OscArgWire[];
}

/** What `POST /osc` answers when the datagram left this computer: the numeric address it went to
 *  and its size. UDP has no receipt, so this is never proof a device acted on it. `repeat` says a
 *  request with this send id was answered before and nothing was sent again. */
interface OscReply {
  ok: true;
  sent: { to: string; bytes: number };
  repeat?: true;
}

/** What `POST /http` takes: one HTTP request for an HTTP cue, under the press's own send id. No
 *  body on GET. */
export interface HttpRequestWire {
  sendId: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  body?: string;
}

/** What `POST /http` answers when the device answered 2xx: the numeric address the request went to
 *  and the status. Any other status is an error with hop `target` and the status line as `raw`. */
interface HttpReply {
  ok: true;
  sent: { to: string; status: number };
  repeat?: true;
}

/** What `POST /midi` takes: one message for one MIDI output of the Bridge's computer, named as
 *  `/midi/ports` names it, under the press's own send id. `show` is a MIDI Show Control message
 *  (a SysEx); every other type is a channel message with its data bytes as numbers 0 to 127. */
export type MidiMessageWire =
  | { type: 'note-on' | 'note-off' | 'control'; channel: number; data1: number; data2: number }
  | { type: 'program'; channel: number; data1: number }
  | { type: 'show'; device: number; format: MidiShowFormat; command: MidiShowCommand; cue: string; list: string };
/** What kind of equipment a MIDI Show Control message is for: lighting, sound, or all of them. */
export type MidiShowFormat = 'lighting' | 'sound' | 'all';
export type MidiShowCommand = 'go' | 'stop' | 'resume';
export interface MidiRequestWire {
  sendId: string;
  port: string;
  message: MidiMessageWire;
}

/** What `POST /midi` answers when the MIDI driver took the message. MIDI has no receipt, so this is
 *  never proof a device acted on it. */
interface MidiReply {
  ok: true;
  sent: { to: string; bytes: number };
  repeat?: true;
}

/** What `POST /update` takes: only to look, to get the version that is offered, or to set the switch. */
export type BridgeUpdateRequest = { do: 'look' } | { do: 'get' } | { do: 'auto'; on: boolean };
/** What this Bridge knows about a newer version. */
export interface BridgeUpdateWire {
  /** The version of the file that the operator opened. Another one runs when it started an update. */
  opened: string;
  /** The one that runs. */
  version: string;
  newer: string | null;
  /** The one that runs was withdrawn because of a fault. */
  withdrawn: boolean;
  /** `link`: it has to be downloaded by hand. `ready`: it is used from the next start on. */
  step: 'link' | 'offered' | 'fetching' | 'ready';
  percent?: number;
  /** The switch "Update Bridge automatically". */
  auto: boolean;
}

/** `POST /midi/ports`: the MIDI outputs of the Bridge's computer now, by name. */
interface MidiPortsReply {
  ok: true;
  ports: string[];
}

/** A place on one of Companion's pages: the page from 1, the row and column from 0. */
export interface CompanionPlaceWire {
  page: number;
  row: number;
  column: number;
}

/** What `POST /companion/press` takes: one button of the Companion at `address` (its HTTP address,
 *  `192.168.1.20:8000`), pressed once under the press's own send id. The Bridge first reads what is at
 *  that place, and presses nothing unless a button is there, on a page called `pageName`, with the text
 *  `name`. Without `name` any text will do. */
export interface CompanionPressWire extends CompanionPlaceWire {
  sendId: string;
  address: string;
  pageName: string;
  name?: string;
}

/** What `POST /companion/press` answers when Companion pressed the button. Companion does not say
 *  whether a device obeyed. */
interface CompanionPressReply {
  ok: true;
  sent: { to: string };
  repeat?: true;
}

/** A button in Companion now. `text` is the text as drawn, `fault` says Companion reports that a
 *  device this button uses is not working (Companion 5), and `image` is a data URL. */
export interface CompanionButtonWire extends CompanionPlaceWire {
  text: string;
  fault?: true;
  image?: string;
}

/** What is at the places asked about: a place or page that is missing here is not in Companion. */
export interface CompanionLookWire {
  buttons: CompanionButtonWire[];
  pages: { page: number; name: string }[];
}

/** One page of Companion for a picker. `pictures` says whether the buttons carry their picture, or why
 *  not: the setting is off, Companion is older than 4.3, or it did not answer for them. */
export interface CompanionPageWire {
  page: number;
  name: string;
  /** There is no page after this one. */
  last: boolean;
  rows: number;
  columns: number;
  buttons: CompanionButtonWire[];
  pictures: 'shown' | 'setting' | 'old' | 'none';
}

/** `POST /companion/look`: takes `{ address, places }`. */
interface CompanionLookReply {
  ok: true;
  look: CompanionLookWire;
}

/** `POST /companion/page`: takes `{ address, page }`. */
interface CompanionPageReply {
  ok: true;
  companionPage: CompanionPageWire;
}

/** The scenes and transitions in OBS now, in the order OBS lists them. */
export interface ObsScenesWire {
  /** The scene on program. */
  program: string;
  scenes: string[];
  transitions: { name: string; stinger?: true }[];
}

/** `POST /obs/scenes`: takes `{ target }`. */
interface ObsScenesReply {
  ok: true;
  obsScenes: ObsScenesWire;
}

/** What `POST /obs/scene` takes beside its OBS `target`: one change of the program scene under the
 *  press's own send id, with a transition OBS already has. Without `transition`, as set in OBS. */
export interface ObsSceneWire {
  sendId: string;
  scene: string;
  transition?: string;
}

/** What `POST /obs/scene` answers when OBS took the change. `already`: the scene was on program, so
 *  nothing was sent. */
interface ObsSceneReply {
  ok: true;
  sent: { to: string; already?: true };
  repeat?: true;
}

/** Which production source a file belongs to. A copied production keeps its source ids, so the
 *  production is part of it. */
export interface DataFileRef {
  production: string;
  source: string;
}

/** A chosen file as the page sees it. Its folder is never sent. `modified` is in ms. */
export interface DataFileStamp {
  name: string;
  size: number;
  modified: number;
}

/** Why the Bridge answered no file. `not-chosen`: nobody chose one for this source on this computer.
 *  `kind`: a file the window does not offer. `other-name`: chosen for a source whose file has another
 *  name, so the earlier choice stands. `busy`: a file window is already open, or the file is being
 *  written or held by another program. `slow`: the disk or the network share did not answer.
 *  `no-window`: Windows could not open the file window. */
export type DataFileProblem = 'not-chosen' | 'missing' | 'kind' | 'other-name' | 'too-large' | 'busy' | 'slow' | 'unreadable' | 'no-window';

/** `POST /data-file/choose`: `{ production, source, name?, kinds? }`. Opens the file window on the
 *  Bridge's computer. With `name`, only a file of that name is taken. */
interface DataFileChooseReply {
  ok: true;
  file?: DataFileStamp;
  /** The person closed the window. The earlier choice stands. */
  cancelled?: true;
  problem?: { code: DataFileProblem; detail: string };
}

/** `POST /data-file/read`: `{ production, source, size?, modified? }`, the last two from the page's
 *  last reading. `bytes` is base64, absent when nothing changed since. */
interface DataFileReadReply {
  ok: true;
  file?: DataFileStamp;
  bytes?: string;
  problem?: { code: DataFileProblem; detail: string };
}

/** `POST /data-file/forget`: `{ production, source }`. */
interface DataFileForgetReply {
  ok: true;
}

interface BridgeRepliesByRoute {
  '/health': HealthReply;
  '/status': StatusReply;
  '/connect': ConnectReply;
  '/state': StateReply | VmixStateReply | ObsStateReply | OgrafStateReply;
  '/act': ActReply;
  '/channels': ChannelsReply;
  '/servers': ServersReply;
  '/studio': StudioReply | VmixStudioReply;
  '/vmix/choose-folder': VmixChooseFolderReply;
  '/pair': PairReply;
  '/pair-link': PairLinkReply;
  '/list': ListReply;
  '/graphic': GraphicReply;
  '/thumbnail': ThumbnailReply;
  '/amcp': TerminalAmcpReply;
  '/osc': OscReply;
  '/http': HttpReply;
  '/midi': MidiReply;
  '/midi/ports': MidiPortsReply;
  '/update': { ok: true; update: BridgeUpdateWire };
  '/companion/press': CompanionPressReply;
  '/companion/look': CompanionLookReply;
  '/companion/page': CompanionPageReply;
  '/obs/scenes': ObsScenesReply;
  '/obs/scene': ObsSceneReply;
  '/media-folder': MediaFolderReply;
  '/audio/start': AudioJobReply;
  '/audio/job': AudioJobReply;
  '/audio/cancel': AudioJobReply;
  '/media/copy': MediaCopyReply;
  '/media/copy-job': MediaCopyReply;
  '/data-file/choose': DataFileChooseReply;
  '/data-file/read': DataFileReadReply;
  '/data-file/forget': DataFileForgetReply;
}

/** Every JSON envelope the current Bridge sends, before the browser validates it. */
export type BridgeWireReply<Route extends keyof BridgeRepliesByRoute = keyof BridgeRepliesByRoute> =
  { v: number } & (BridgeRepliesByRoute[Route] | ErrorReply);

type ReplyFields<Reply> = Reply extends unknown ? keyof Reply : never;
export type BridgePayloadField = Exclude<ReplyFields<BridgeWireReply>, 'ok' | 'v' | 'error'>;
