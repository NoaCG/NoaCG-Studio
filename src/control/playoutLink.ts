// NoaCG Bridge, browser half - docs/BRIDGE.md.
//
// A page cannot open a raw TCP socket, so it cannot speak AMCP; the socket lives in NoaCG Bridge
// (the NoaCG Bridge download; `noacg bridge` in the CLI package is the same program) on the
// operator's own machine, and this file talks to it over loopback HTTP in the playout
// protocol (playoutProtocol.ts). Everything here is one studio-wide setting plus one honest
// answer about which hop is broken - the surfaces that use it never say "failed".
//
// THE HOPS, and why they are told apart (measured 2026-08-24, Chromium 149):
//   permission  Local Network Access gates a PUBLIC page reaching 127.0.0.1 - Chrome and Edge,
//               and Firefox since 153 ("wants to access other apps and services on this
//               device"). It is a user permission, not the old Access-Control-Allow-Private-
//               Network header, which no longer helps at all. While it is unanswered the request HANGS rather
//               than failing, which is why every call here carries a timeout and why a timeout
//               means "answer the prompt", never "unreachable".
//   bridge      No Bridge on that address, or one started for another deployment.
//   outdated    A Bridge too old to speak this protocol.
//   token       A Bridge, refusing this token.
//   server      A Bridge, and the playout server behind it did not answer or refused.
//   scanner     The server answered, but its media scanner is not running, so it cannot list.
//
// NoaCG OWNS THE CONFIGURATION: the Bridge address and token and the playout server live here,
// device-level, and the Bridge is named its target on every call. What the Bridge keeps is its own
// token and, since 0.7.0, the servers this page CONNECTED to (`connectServer`), which it only ever
// reads back (`rememberedServers`): a browser that forgets its storage gets the server back. Since
// 0.8.0 it also keeps the studio's setup for each of those servers (`syncStudio`, ./studioSetup.ts),
// so another browser or account paired with it opens with the same channels; the copy here is what
// every surface reads, and the only one with an older Bridge.

import { pageName, practised } from '../model/practicePage';
import { noteBridge } from './clientSeen';
import type { CueBridge, MidiOutputs } from './bridgeLook';
import { pretendBridge, PRETEND_ADDRESS, PRETEND_TOKEN } from './pretendBridge';
import type { ObsSceneAnswer } from './obsTally';
import type { OgrafPlaceRow, OgrafReading } from './ografTally';
import type { OgrafAction } from './ografVerbs';
import { OGRAF_NO_PLACE, wholeOgrafSlot } from './ografCues';
import { ografAddress, ografAddresses } from './ografSetup';
import { isOgrafItem, ografManifestRefusal, ografPlaceOf, type OgrafItemData } from '../model/ografItem';
import { sentNow, type Sent } from './answerOrder';
import { counted, noteSendStarted } from './sendsInFlight';
import { loadShows, productionPlayoutSystem, MAX_PLAYOUT_CHANNEL, MIN_PLAYOUT_CHANNEL, PLAYOUT_CLIP_LAYER, type PlayoutItem, type ShowCue, type ShowFolder } from '../model/shows';
import { throughPlayer } from '../model/showFolders';
import type { BridgeOffer } from './bridgeOffer';
import { DEFAULT_STUDIO, defaultChannelName, sameServer, sameStudio, studioFields, studioOf, studioStep } from './studioSetup';
import {
  MAX_VMIX_OVERLAYS,
  PLAYOUT_V,
  VMIX_INPUT_KEY,
  VMIX_OUTPUT_TOKEN_PREFIX,
  VMIX_VERSION,
  isRememberedServerAddress,
  readStudio,
  vmixMediaKind,
  vmixOverlayCount,
  type AdapterId,
  type AgentError,
  type AudioJobReply,
  type MediaCopyReply,
  type MediaCopyRequest,
  type AudioJobRequest,
  type AudioMeasure,
  type AudioWaveform,
  type BridgeFeature,
  type BridgePayloadField,
  type MediaFolderCheck,
  type ItemKind,
  type CasparSlot,
  type CasparTarget,
  type ListItem,
  type CompanionLookWire,
  type CompanionPageWire,
  type CompanionPlaceWire,
  type CompanionPressWire,
  type MidiRequestWire,
  type OscRequestWire,
  type HttpRequestWire,
  type PlayoutAction,
  type PlayoutRenderer,
  type RememberedServer,
  type ServerChannel,
  type DataFileStamp,
  type SlotState,
  type StudioSetup,
  type StateReply,
  type TargetCapability,
  type VmixInfo,
  type VmixInput,
  type VmixOverlayState,
  type VmixPlayer,
  type VmixPlayerSlot,
  type VmixStateReply,
  type ObsInfo,
  type ObsScenesWire,
  type ObsSceneWire,
  type ObsSetupState,
  type ObsSlot,
  type ObsSlotState,
  type ObsStateReply,
  type OgrafSlot,
  type BridgeUpdateWire,
  type BridgeUpdateRequest,
} from './playoutProtocol';

import { vmixPairing, vmixPlayerReadContract, type VmixPlayerReadContract } from './playoutStatus';

export { vmixPairing } from './playoutStatus';

const STORE_KEY = 'spx-gfx-caspar';
const STORE_V = 1;

/** The oldest Bridge this page can drive. `/health` below this is "update NoaCG Bridge". */
export const MIN_PLAYOUT_V = PLAYOUT_V;

/** How long to wait on the Bridge. Generous on purpose: with the Local Network Access prompt
 *  up, the browser holds the request open until the person answers it. */
const BRIDGE_TIMEOUT_MS = 6000;
/** A cue travels one hop further, to a machine that may be asleep. */
const ACT_TIMEOUT_MS = 9000;
/** A list waits past the server's own scanner timeout (about 5 s on 2.5.0) so a missing scanner
 *  is reported as itself rather than as silence. */
const LIST_TIMEOUT_MS = 16000;
/** A state reading: INFO answers in about 2 ms on the real 2.5.0 (measured 2026-09-28), so this is
 *  generous, and short enough that a stalled Bridge shows as `estimated` within the clock's 3 s.
 *  The Bridge gives up on the server sooner (STATE_TIMEOUT_MS in cli/src/playout/adapters/casparcg.ts),
 *  so the next reading never starts while the last one still holds a connection to the server. */
const STATE_TIMEOUT_MS = 1500;

export interface PlayoutSettings {
  /** Where NoaCG Bridge is listening. Loopback, on the operator's own machine. The stored key
   *  keeps its first name so a browser paired before the rename stays paired. */
  agentUrl: string;
  /** The Bridge's token. Held in this browser only, like every other preference. */
  agentToken: string;
  /** The playout server itself - may be any machine on the studio LAN. */
  host: string;
  amcpPort: number;
  /** The NOACG OUTPUT's channel (Settings: "NoaCG output"): where the production's output URL goes
   *  on air, and where a server template, and any item saved without a channel, plays unless its
   *  cue says otherwise. The stored name is from when this was called the graphics channel. */
  channel: number;
  /** The output URL's layer on that channel: the one slot no server item may take. */
  layer: number;
  /** The channels this studio uses, each with the operator's word for it (`Channel 1` until
   *  somebody renames it `Graphics`, `Inserts` or whatever it carries). A cue picks its channel from this list rather than typing a number. ADDITIVE:
   *  a record saved before it existed reads as one row, the graphics channel. Always holds the
   *  graphics channel after load. */
  channels: PlayoutChannel[];
  /** Where a NEW server video, still or audio file starts (Settings: "New media"). The output's
   *  channel until the studio names another one. */
  clipChannel: number;
  /** The server whose setup (the four fields above) was changed here and not yet confirmed by NoaCG
   *  Bridge: it was not running, or not yet the one with the `studio` feature. The next sync gives
   *  the change to the Bridge rather than taking the Bridge's older copy (D17). */
  studioPending?: { host: string; port: number };
  /** The device's vMix output overlay. Absent uses the highest channel this vMix offers. */
  vmix?: { overlay?: number };
  /** OBS on the Bridge's computer (docs/work-specs/bridge-obs-adapter): the scene the production
   *  output goes to, and the browser source's name when it is not `NoaCG <output slug>`. Absent =
   *  OBS is not set up. Pairing saves it with OBS's program scene once OBS answers. */
  obs?: { scene: string; source?: string };
  /** "OBS via Bridge" is switched off in the Playout panel: the production output's OBS row is neither drawn
   *  nor read. Kept beside `obs`, whose scene the rundown's cues still need, and which others replace whole. */
  obsOutputOff?: boolean;
  /** The studio's OGraf server (docs/work-specs/bridge-ograf-cues D2): the address of its Server API,
   *  and the renderer a new graphic starts on. This browser only, never published. Absent = none. */
  ograf?: { baseUrl: string; rendererId?: string };
}

/** One CasparCG channel as the studio names it. */
export interface PlayoutChannel {
  channel: number;
  name: string;
}

export const PLAYOUT_DEFAULTS: PlayoutSettings = {
  agentUrl: 'http://127.0.0.1:8899',
  agentToken: '',
  host: '127.0.0.1',
  amcpPort: 5250,
  // One channel, the output on 1-20, new media on 1 (./studioSetup.ts says why each).
  ...studioFields(DEFAULT_STUDIO),
};

// `defaultChannelName` lives in ./studioSetup.ts, beside the default setup that names its channel
// with it; it is re-exported here for the callers of this module.
export { defaultChannelName };

/** A channel number as stored, or null when it is not one. */
function channelNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n >= MIN_PLAYOUT_CHANNEL && n <= MAX_PLAYOUT_CHANNEL ? n : null;
}

/**
 * The settings with the channel list made whole: every row a valid number and a string name,
 * the graphics channel always among them (a record from before the list existed becomes that
 * one row), and the clip default pointing at a named channel. A duplicate row is KEPT, because
 * the Settings table is edited keystroke by keystroke and a half-typed "2" must not delete the
 * row it collides with; the table flags it instead.
 */
function normalized(s: PlayoutSettings): PlayoutSettings {
  const channel = channelNumber(s.channel) ?? PLAYOUT_DEFAULTS.channel;
  const rows = (Array.isArray(s.channels) ? s.channels : [])
    .map((row) => ({ channel: channelNumber(row?.channel), name: typeof row?.name === 'string' ? row.name : '' }))
    .filter((row): row is PlayoutChannel => row.channel !== null);
  const channels = rows.some((row) => row.channel === channel) ? rows : [{ channel, name: defaultChannelName(channel) }, ...rows];
  const clip = channelNumber(s.clipChannel);
  const clipChannel = clip !== null && channels.some((row) => row.channel === clip) ? clip : channel;
  const overlay = s.vmix?.overlay;
  const vmix = typeof overlay === 'number' && Number.isInteger(overlay) && overlay >= 1 && overlay <= MAX_VMIX_OVERLAYS
    ? { overlay }
    : undefined;
  const obs = s.obs && obsName(s.obs.scene)
    ? { scene: s.obs.scene, ...(obsName(s.obs.source) ? { source: s.obs.source.trim() } : {}) }
    : undefined;
  const address = typeof s.ograf?.baseUrl === 'string' ? s.ograf.baseUrl.trim() : '';
  const renderer = typeof s.ograf?.rendererId === 'string' ? s.ograf.rendererId.trim() : '';
  const ograf = address ? { baseUrl: address, ...(renderer ? { rendererId: renderer } : {}) } : undefined;
  return { ...s, channel, channels, clipChannel, ...(s.vmix !== undefined ? { vmix } : {}), ...(s.obs !== undefined ? { obs } : {}), ...(s.ograf !== undefined ? { ograf } : {}) };
}

/** The longest scene or source name the Bridge takes (OBS_NAME_MAX in cli/src/playout/action.ts). */
export const OBS_NAME_MAX = 256;

function obsName(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= OBS_NAME_MAX;
}

interface StoredSettings extends Partial<PlayoutSettings> {
  v?: number;
}

/**
 * App-wide and persisted, NOT per production: a studio has one playout server, and retyping it
 * per show is exactly the friction this removes. Device-level like every other entry in
 * model/prefs.ts - it names hardware on this desk, and the token is a local credential that
 * has no business syncing to other machines.
 */
export function loadPlayoutSettings(): PlayoutSettings {
  try {
    const kept = readPlayoutSettings(localStorage.getItem(STORE_KEY));
    // A practice page works on the studio's channels with a pretend pairing. The real token goes no
    // further than this line, and nothing waits for the real Bridge. Where a system is not set up, the
    // pretend one stands at the usual address, so its cues can be practised at home.
    return practised === null ? kept : { ...kept, host: kept.host.trim() || PLAYOUT_DEFAULTS.host, obs: kept.obs ?? { scene: 'Practice' }, ograf: kept.ograf ?? { baseUrl: 'http://127.0.0.1:8080' }, agentUrl: PRETEND_ADDRESS, agentToken: PRETEND_TOKEN, studioPending: undefined };
  } catch {
    return { ...PLAYOUT_DEFAULTS };
  }
}

function readPlayoutSettings(stored: string | null): PlayoutSettings {
  try {
    const { v, ...raw } = JSON.parse(stored ?? '{}') as StoredSettings;
    // An unknown FUTURE version degrades honestly rather than being half-read: fall back to
    // the defaults and leave the stored row alone, so an older build never eats newer data.
    if (typeof v === 'number' && v > STORE_V) return { ...PLAYOUT_DEFAULTS };
    // A v1 record from before the channel list has none: `normalized` builds it from the one
    // channel the record does carry, so an existing studio reads exactly as it did.
    return normalized({ ...PLAYOUT_DEFAULTS, ...raw, ...(raw.channels ? {} : { channels: [] }) });
  } catch {
    return { ...PLAYOUT_DEFAULTS };
  }
}

/** A change made here. A change to the studio setup is marked for NoaCG Bridge (`studioPending`), so
 *  the next `syncStudio` gives it to the Bridge instead of taking the Bridge's older copy. */
export function savePlayoutSettings(patch: Partial<PlayoutSettings>): void {
  const was = loadPlayoutSettings();
  const next = { ...was, ...patch };
  const studioChanged = !sameStudio(studioOf(was), studioOf(normalized(next)));
  writeSettings(studioChanged ? { ...next, studioPending: { host: next.host.trim(), port: next.amcpPort } } : next, was);
}

const playoutPairingListeners = new Set<() => void>();
let pairingRevision = 0;

export const playoutPairingRevision = () => pairingRevision;

function pairingChanged(): void {
  pairingRevision += 1;
  mediaFolderRevision += 1;
  currentVmixMediaPairings.clear();
  for (const listener of playoutPairingListeners) listener();
}

// A storage event identifies a transition even if the browser has already switched back.
function pairingStorageChanged({ storageArea, key, oldValue, newValue }: StorageEvent): void {
  if (storageArea !== localStorage || (key !== STORE_KEY && key !== null)) return;
  if (key === null || vmixPairing(readPlayoutSettings(oldValue)) !== vmixPairing(readPlayoutSettings(newValue))) pairingChanged();
}

export function watchPlayoutPairing(onChange: () => void): () => void {
  if (!playoutPairingListeners.size) window.addEventListener('storage', pairingStorageChanged);
  playoutPairingListeners.add(onChange);
  return () => {
    playoutPairingListeners.delete(onChange);
    if (!playoutPairingListeners.size) window.removeEventListener('storage', pairingStorageChanged);
  };
}

function writeSettings(settings: PlayoutSettings, previous: PlayoutSettings): void {
  // The studio's record, with its pairing: a practice never changes it.
  if (practised !== null) return;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ ...settings, v: STORE_V }));
  } catch {
    // Same reasoning as model/prefs.ts: a preference is a convenience, and throwing from a
    // render-adjacent path costs the whole app.
    return;
  }
  if (vmixPairing(previous) !== vmixPairing(settings)) pairingChanged();
}

/** Enough filled in to be worth trying at all. */
export function playoutConfigured(s: PlayoutSettings): boolean {
  return Boolean(s.agentUrl.trim() && s.agentToken.trim() && s.host.trim());
}

/** The settings as the protocol names them: which server, and where on it. */
export function targetOf(s: PlayoutSettings): CasparTarget {
  return { adapter: 'casparcg', host: s.host.trim(), port: s.amcpPort };
}

export function slotOf(s: PlayoutSettings, layer = s.layer, channel = s.channel): CasparSlot {
  return { adapter: 'casparcg', channel, layer };
}

/** The channel a new server item is cued on: media to the New media channel, a template to the
 *  NoaCG output's channel, the way a CasparCG client's rundown defaults its own items. */
export function defaultChannelFor(s: PlayoutSettings, kind: ItemKind): number {
  return kind === 'media' ? s.clipChannel : s.channel;
}

/** The channel an item plays on: its own when it carries one, else the graphics channel - which
 *  is how every item saved before cues had a channel keeps playing where it always did. */
export function channelOf(s: PlayoutSettings, item: { channel?: number }): number {
  return channelNumber(item.channel) ?? s.channel;
}

/** Where a Play-through folder plays its clips (docs/CLIP_PLAYBACK_PLAN.md §7; owner, 2026-09-28): the
 *  folder's own slot, and for a part it leaves unset the clip default - layer 10 on the studio's
 *  clip channel - never its first clip's own slot. A folder of vMix clips plays on their player. */
export function folderSlot(s: PlayoutSettings, folder: Pick<ShowFolder, 'id' | 'slot'>, rundown: { cues: readonly ShowCue[]; items: readonly PlayoutItem[] }): CasparSlot | VmixPlayerSlot {
  const player = throughPlayer(rundown.cues.filter((c) => c.folderId === folder.id), rundown.items);
  if (player) return { adapter: 'vmix', player };
  return slotOf(s, folder.slot?.layer ?? PLAYOUT_CLIP_LAYER, channelNumber(folder.slot?.channel) ?? s.clipChannel);
}

/** Where an item plays, as the protocol names it. */
export function itemSlot(s: PlayoutSettings, item: Pick<PlayoutItem, 'adapter' | 'channel' | 'layer' | 'mediaKind' | 'obs' | 'ograf'>): CasparSlot | VmixPlayerSlot | ObsSlot | OgrafSlot {
  if (item.adapter === 'vmix') return { adapter: 'vmix', player: item.mediaKind === 'audio' ? 'audio' : 'clips' };
  if (item.adapter === 'obs') return { adapter: 'obs', scene: item.obs?.scene ?? '', source: item.obs?.source ?? '' };
  // One with no whole place names none, and nothing is sent to it (./ografCues.ts `wholeOgrafSlot`).
  if (isOgrafItem(item)) return { adapter: 'ograf', ...(ografPlaceOf(item) ?? { rendererId: '', renderTarget: {} }) };
  return slotOf(s, item.layer, channelOf(s, item));
}

/** The studio's word for a channel (`Inserts`), or '' for one it has not named - a production
 *  made in another studio, or a row removed since. The first row wins on a duplicate number. */
export function channelName(s: PlayoutSettings, channel: number): string {
  return s.channels.find((row) => row.channel === channel)?.name.trim() ?? '';
}

/** `2 · Inserts` - a channel as the operator reads it, or the bare number when it has no name.
 *  A row still wearing its starting name reads `Channel 2`, not `2 · Channel 2`. */
export function channelLabel(s: PlayoutSettings, channel: number): string {
  const name = channelName(s, channel);
  if (name === defaultChannelName(channel)) return name;
  return name ? `${channel} · ${name}` : String(channel);
}

/** `channel 2 (Inserts)` - the same, as it reads inside a sentence. */
export function channelTitle(s: PlayoutSettings, channel: number): string {
  const name = channelName(s, channel);
  return name && name !== defaultChannelName(channel) ? `channel ${channel} (${name})` : `channel ${channel}`;
}

// `slotAddress` (`1-20`) lives in ./playoutSlots.ts with `compareSlots`, where rules that must run
// without a browser can import them; it is re-exported here for the callers of this module.
export { slotAddress, outputSlotRefusal } from './playoutSlots';

// ---------------------------------------------------------------------------------------------
// Local Network Access
// ---------------------------------------------------------------------------------------------

export type PermissionState = 'granted' | 'prompt' | 'denied' | 'unknown';

/**
 * The permission's name, newest first. The Bridge is on LOOPBACK, and both Chrome (since it split
 * the gate in two) and Firefox (153+) call that half `loopback-network`; older Chromes know only
 * the single `local-network-access`. A name a browser does not know makes `query` throw, so each
 * is tried in turn.
 */
const PERMISSION_NAMES = ['loopback-network', 'local-network-access'] as const;

/** The browsers expose the gate as an ordinary permission, so a surface can say what stands in
 *  the way BEFORE making a call that would otherwise hang. A browser that knows none of the
 *  names answers 'unknown', which is the honest answer for it. */
export async function localNetworkPermission(): Promise<PermissionState> {
  const q = navigator.permissions as unknown as {
    query(d: { name: string }): Promise<{ state: PermissionState }>;
  } | undefined;
  for (const name of PERMISSION_NAMES) {
    try {
      const status = await q!.query({ name });
      return status.state;
    } catch {
      // Not a name this browser knows; try the next one.
    }
  }
  return 'unknown';
}

/** Firefox, by its user agent. Only used to word a sentence: Firefox names the prompt
 *  differently, and on a profile that forgets site settings it asks again per tab. */
export function isFirefox(userAgent = navigator.userAgent): boolean {
  return /\bFirefox\//.test(userAgent) && !/\bSeamonkey\//i.test(userAgent);
}

/** Safari, by its user agent: the one engine that refuses a secure page reaching loopback with
 *  no permission to grant. Every Chromium and Firefox UA also says "Safari", hence the rest. */
export function isSafari(userAgent = navigator.userAgent): boolean {
  return /\bSafari\//.test(userAgent) && !/\b(Chrome|Chromium|CriOS|Edg|EdgiOS|FxiOS|Firefox|OPR)\//.test(userAgent);
}

/**
 * A loopback or LAN hostname. Every branch is ANCHORED at both ends on purpose: a prefix match
 * would read `localhost.evil.example` and `10.0.0.1.evil.example` - both ordinary public names -
 * as local, and then quietly withhold the one diagnosis that would have explained the failure.
 */
function isPrivateHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1') return true;
  return (
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^169\.254\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

/**
 * Whether the permission can even be the problem here. Measured: a page already on a loopback
 * or LAN address reaches a loopback Bridge with nothing granted, so offering that diagnosis
 * there would be a lie. Only a PUBLIC origin (the hosted studio) is gated.
 */
export function localNetworkGateApplies(pageOrigin: string, bridgeUrl: string): boolean {
  try {
    const page = new URL(pageOrigin);
    const bridge = new URL(bridgeUrl);
    if (!isPrivateHostname(bridge.hostname)) return false; // the Bridge is not on a local address
    return !isPrivateHostname(page.hostname);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// Talking to the Bridge
// ---------------------------------------------------------------------------------------------

export type PlayoutState = 'ok' | 'config' | 'permission' | 'bridge' | 'outdated' | 'token' | 'server' | 'scanner';

export interface PlayoutResult {
  state: PlayoutState;
  /** One sentence naming the hop and what to do - never a bare "failed". */
  detail: string;
  /** The server's own version string, when it answered. */
  version?: string;
  /** The server's own status line, when there was one. */
  raw?: string;
  /** What the Bridge understands beyond the routes every v2 Bridge answers (`/health`). */
  features?: BridgeFeature[];
  /** What the target can do (`/status`). */
  capabilities?: TargetCapability[];
  /** An accepted action's slot generation, the Bridge session that counted it, and a take's
   *  instance (docs/CLIP_PLAYBACK_PLAN.md §6.7). */
  generation?: number;
  session?: string;
  instance?: string;
  /** An accepted action that did not all go through: one sentence (plan §9, `ActReply.warning`). */
  warning?: string;
  /** A dispatched vMix player action may have changed the player's selection. */
  playerUncertain?: true;
  /** vMix may have carried out the action: its answer never came, or did not say. */
  unknownAction?: true;
  /** The action was sent and no answer came back, so it may still happen: look at the output
   *  before sending it again (`AgentError` code `uncertain`). */
  uncertain?: true;
  /** A named CasparCG Out was not sent: something else plays on the slot now. */
  replaced?: true;
  /** When a CasparCG or OBS action left this page, for the order of late answers (./answerOrder.ts). */
  sent?: Sent;
  /** What an OGraf server's answer says besides (`actOgraf`). */
  ograf?: OgrafAnswer;
}

/** An OGraf action's own facts: where the graphic is now, or how far a failed Take came. */
export interface OgrafAnswer {
  /** Its step, from 0; absent when the server names none. */
  step?: number;
  /** It has played past its last step. */
  ended?: true;
  /** The failed Take had already cleared the place, and had loaded its graphic there. */
  cleared?: true;
  loaded?: true;
  /** The Take failed at the clear, with no clear answer: its graphic was never sent, and what was there
   *  may be gone. */
  unloaded?: true;
  /** The graphic, or its renderer, is not there. */
  notFound?: true;
}

/** Whether the page may ask this Bridge what the server holds: the Bridge reads state, and the
 *  server it was last asked about can be read (plan §6.9 - both have to say yes). */
export function stateReadable(status: PlayoutResult | null): boolean {
  return status?.state === 'ok' && !!status.features?.includes('state') && !!status.capabilities?.includes('state');
}

interface BridgeReply {
  ok?: boolean;
  servers?: RememberedServer[];
  /** A pairing code from `/pair-link`. */
  code?: string;
  v?: number;
  agent?: string;
  version?: string;
  adapters?: AdapterId[];
  features?: BridgeFeature[];
  capabilities?: TargetCapability[];
  error?: AgentError;
  items?: ListItem[];
  png?: string;
  raw?: string;
  token?: string;
  generation?: number;
  instance?: string;
  warning?: string;
  channel?: number;
  session?: string;
  link?: string;
  observedAt?: number;
  slots?: SlotState[];
  channels?: ServerChannel[];
  vmix?: VmixInfo;
  obs?: ObsInfo;
  scene?: string;
  onProgram?: boolean;
  onPreview?: boolean;
  linked?: VmixStateReply['linked'];
  overlays?: VmixOverlayState[];
  players?: SlotState[];
  loadProblem?: string;
  mediaFolder?: string;
  cancelled?: true;
  /** `/midi/ports`: the MIDI outputs of the Bridge's computer. */
  ports?: string[];
  /** `/companion/look` and `/companion/page`. */
  look?: CompanionLookWire;
  companionPage?: CompanionPageWire;
  /** `/obs/scenes`. */
  obsScenes?: ObsScenesWire;
  /** `/update`. */
  update?: BridgeUpdateWire;
  /** `/companion/press`: where the press went; `/osc`: where the datagram went (and its size); `/midi`: which output took the message; `/http`: where the request went and the
   *  device's status. `repeat`: this answer repeats an earlier send. */
  sent?: { to: string; bytes?: number; status?: number; already?: true };
  repeat?: true;
  /** An OGraf server's graphic (`/graphic`), places (`/state`) and step (`/act`). */
  manifest?: unknown;
  places?: unknown;
  step?: number;
  ended?: boolean;
  check?: MediaFolderCheck;
  id?: string;
  state?: AudioJobReply['state'];
  progress?: number;
  fileKey?: string;
  measure?: AudioMeasure;
  waveform?: AudioWaveform;
  /** A copy's problem codes include every audio job's, and more (`MediaCopyProblem`). */
  problem?: { code: string; detail: string };
  copied?: string;
  listed?: boolean;
  /** `/data-file/choose` and `/read`: the chosen file, and its bytes in base64 when they changed. */
  file?: DataFileStamp;
  bytes?: string;
}

// A field added to a Bridge route must be classified here. Unknown additions stay compatible.
const bridgePayloadFields = {
  adapters: true, agent: true, cancelled: true, capabilities: true, channel: true, channels: true, code: true,
  command: true, expiresIn: true, features: true, generation: true, instance: true, items: true,
  lines: true, link: true, linked: true, loadProblem: true, mediaFolder: true, observedAt: true, overlays: true, players: true,
  png: true, ports: true, raw: true, renderers: true, repeat: true, sent: true, servers: true, session: true, slots: true, status: true,
  token: true, version: true, vmix: true, warning: true,
  check: true, id: true, state: true, progress: true, fileKey: true, measure: true, waveform: true, problem: true,
  copied: true, listed: true, file: true, bytes: true,
  obs: true, scene: true, onProgram: true, onPreview: true,
  manifest: true, places: true, step: true, ended: true,
  look: true, companionPage: true, obsScenes: true, update: true,
} satisfies Record<BridgePayloadField, true>;
const knownPayloadFields = Object.keys(bridgePayloadFields) as BridgePayloadField[];

function hasOnlyPayloadFields(body: BridgeReply, allowed: readonly BridgePayloadField[] = []): boolean {
  return knownPayloadFields.every(field => !Object.prototype.hasOwnProperty.call(body, field) || allowed.includes(field));
}

type Call =
  | { http: number; body: BridgeReply; bodyKind: 'empty' | 'null' | 'object' | 'invalid' }
  | { timedOut: true }
  | { networkError: string };

/** JSON.parse checks the grammar but discards earlier copies of a repeated member.
 * Walk the original tokens, keeping a separate name set for each open object. */
function hasUniqueJsonMembers(text: string): boolean {
  const scopes: Set<string>[] = [];
  let stringStart = 0;
  let stringEnd = 0;
  for (let index = 0; index < text.length; index += 1) {
    switch (text[index]) {
      case '{': scopes.push(new Set()); break;
      case '}': scopes.pop(); break;
      case '"':
        stringStart = index;
        while (text[++index] !== '"') {
          if (text[index] === '\\') index += 1;
        }
        stringEnd = index;
        break;
      case ':': {
        // Outside a string, a colon can only follow an object member name.
        const quoted = text.slice(stringStart, stringEnd + 1);
        const name = quoted.includes('\\') ? JSON.parse(quoted) as string : quoted.slice(1, -1);
        const scope = scopes[scopes.length - 1];
        if (scope.has(name)) return false;
        scope.add(name);
        break;
      }
    }
  }
  return true;
}

/** THE ONE DOOR TO THE BRIDGE, and so to equipment, chosen once as the page loads: an ordinary page's
 *  is `fetch` itself, looked up at the call; a practice page's is the pretend Bridge
 *  (docs/work-specs/practice-run/spec.md Q2). */
const bridgeDoor: (url: string, init: RequestInit) => Promise<Response> = practised === null ? (url, init) => fetch(url, init) : (url, init) => pretendBridge(url, init);

async function callBridge(
  bridgeUrl: string,
  path: string,
  body: Record<string, unknown> | null,
  timeoutMs: number | undefined,
  token?: string,
  replyMode?: 'vmix' | 'obs',
  leave?: AbortSignal,
): Promise<Call> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  leave?.addEventListener('abort', cancel, { once: true });
  if (leave?.aborted) cancel();
  const timer = timeoutMs === undefined ? undefined : setTimeout(() => controller.abort(), timeoutMs);
  try {
    // A POST carries a JSON content type (and usually an Authorization header), and either
    // alone forces a CORS preflight - which is the point. The Bridge refuses the preflight for
    // any origin it does not know, so a stray tab never gets to send the command at all. The
    // GET (/health) is deliberately plain and unauthenticated: it is the presence probe, and it
    // is answered for every origin so that "not running" is never said about a Bridge that is
    // running for another deployment.
    const headers: Record<string, string> = body ? { 'content-type': 'application/json' } : {};
    if (token) headers.authorization = `Bearer ${token}`;
    const response = await bridgeDoor(`${bridgeUrl.replace(/\/+$/, '')}${path}`, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      // Never send cookies to a local process; the token is the whole credential.
      credentials: 'omit',
      cache: 'no-store',
    });
    const http = response.status;
    try {
      const bytes = await response.arrayBuffer();
      if (!bytes.byteLength) return { http, body: {}, bodyKind: 'empty' };
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        if (replyMode) return { http, body: {}, bodyKind: 'invalid' };
        // Keep the old permissive decode for CasparCG.
        return { http, body: JSON.parse(new TextDecoder().decode(bytes)) as BridgeReply, bodyKind: 'invalid' };
      }
      const parsed: unknown = JSON.parse(text);
      if (replyMode && !hasUniqueJsonMembers(text)) return { http, body: {}, bodyKind: 'invalid' };
      const bodyKind = parsed === null ? 'null' : typeof parsed === 'object' && !Array.isArray(parsed) ? 'object' : 'invalid';
      if (path === '/health' && bodyKind === 'object') {
        const { agent, version } = parsed as BridgeReply;
        // `noacg-caspar` is the Bridge's first name; it sends no version.
        if ((agent === 'noacg-bridge' || agent === 'noacg-caspar') && practised === null) noteBridge(bridgeUrl, version);
      }
      return { http, body: parsed as BridgeReply, bodyKind };
    } catch {
      return { http, body: {}, bodyKind: 'invalid' };
    }
  } catch (e) {
    if (controller.signal.aborted) return { timedOut: true };
    return { networkError: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
    leave?.removeEventListener('abort', cancel);
  }
}

/** What a page says when there is no Bridge - written once, used everywhere. */
function noBridge(reason: string): PlayoutResult {
  return { state: 'bridge', detail: `${reason} Start NoaCG Bridge on this machine (double-click the NoaCG Bridge file you downloaded; the Downloads page and Playout settings both link it), then try again.` };
}

/**
 * The presence half: is a Bridge on that address, is it new enough, and if not, is it the
 * permission prompt standing in the way? Null means "a current Bridge answered".
 */
export async function reachBridge(bridgeUrl: string): Promise<PlayoutResult | null> {
  return (await probeBridge(bridgeUrl)).unreachable;
}

/** Per Bridge address, what its last `/health` answer said it understands, while that answer was a
 *  current Bridge's (in memory, this page load only). A server action to an address here does not
 *  ask `/health` first (live-publishing W1); its failure asks again (`through`). */
const currentBridges = new Map<string, BridgeFeature[]>();
export type { VmixPlayerReadContract };

interface VmixMediaEvidence {
  requested: number;
  latest?: { request: number; health: VmixHealth };
  playerReading?: { contract: VmixPlayerReadContract };
}
const currentVmixMediaPairings = new Map<string, VmixMediaEvidence>();

/** Forget every Bridge heard: the next server action to any address asks `/health` first. */
export function forgetBridges(): void {
  currentBridges.clear();
  currentVmixMediaPairings.clear();
}

/** `reachBridge`, and what a current Bridge said it understands for CasparCG. `slowIsKnown`: no answer
 *  in time does not forget the Bridge, so a look at a slow one never makes the next Take ask first. */
async function probeBridge(bridgeUrl: string, slowIsKnown = false): Promise<{
  unreachable: PlayoutResult | null; features: BridgeFeature[];
}> {
  const probed = await probeHealth(bridgeUrl);
  if (!probed.unreachable) currentBridges.set(bridgeUrl, probed.features);
  else if (!slowIsKnown || !probed.timedOut) currentBridges.delete(bridgeUrl);
  return probed;
}

async function probeHealth(bridgeUrl: string, timeoutMs = BRIDGE_TIMEOUT_MS): Promise<{
  unreachable: PlayoutResult | null; features: BridgeFeature[]; timedOut?: boolean;
  /** Nothing listens on that address: no connection, and no permission in the way. */
  absent?: boolean;
}> {
  const health = await callBridge(bridgeUrl, '/health', null, timeoutMs);
  if ('http' in health) {
    const { agent, v, features, version } = health.body ?? {};
    if (agent === 'noacg-bridge' && typeof v === 'number' && v >= MIN_PLAYOUT_V) {
      return { unreachable: null, features: Array.isArray(features) ? features : [] };
    }
    if (agent === 'noacg-bridge' || agent === 'noacg-caspar') {
      return { unreachable: outdatedBridge(bridgeUrl, version), features: [] };
    }
    return { unreachable: { state: 'bridge', detail: `Something is listening on ${bridgeUrl}, but it is not NoaCG Bridge.` }, features: [] };
  }
  const unreachable = await unreachableBridge(bridgeUrl, health);
  // A request held up by the permission prompt says nothing of a slow Bridge.
  const asked = unreachable.state !== 'permission';
  return { unreachable, features: [], timedOut: asked && 'timedOut' in health, absent: asked && 'networkError' in health };
}

function outdatedBridge(bridgeUrl: string, version?: string): PlayoutResult {
  return {
    state: 'outdated',
    detail: `The NoaCG Bridge on ${bridgeUrl} is too old for this page${version ? ` (version ${version})` : ''}. Download the current NoaCG Bridge from the Downloads page, start it, then try again.`,
  };
}

/** Why no Bridge answered: the permission prompt, a browser that forbids it, or nothing there. */
async function unreachableBridge(bridgeUrl: string, health: Call): Promise<PlayoutResult> {
  const gated = localNetworkGateApplies(window.location.origin, bridgeUrl);
  const permission = gated ? await localNetworkPermission() : 'granted';
  // Three different situations, and only one of them has a prompt to answer. Telling a Safari
  // user to look for a permission bubble that browser never shows would send them hunting for
  // a control that does not exist - and telling a Firefox user without the gate (before 153)
  // that the browser refuses would hide the real answer, that the Bridge is not running.
  if (gated && (permission === 'denied' || permission === 'prompt')) {
    return { state: 'permission', detail: permissionSentence(permission) };
  }
  if (gated && permission === 'unknown' && isSafari()) {
    return {
      state: 'permission',
      detail:
        'Safari does not let a secure page reach a program on your own computer, and offers no permission to grant. Use Chrome, Edge or Firefox here, or air the production from a terminal with `noacg caspar play`.',
    };
  }
  // Past the permission check, so a hang here is the Bridge's silence and not a waiting prompt.
  if ('timedOut' in health) return noBridge(`No answer from ${bridgeUrl}.`);
  return noBridge(`Could not reach ${bridgeUrl}.`);
}

/** What to do about the permission, in the words the browser's own prompt uses. */
function permissionSentence(permission: 'denied' | 'prompt'): string {
  const host = window.location.host;
  if (permission === 'denied') {
    return isFirefox()
      ? `Firefox is blocking ${host} from reaching NoaCG Bridge. Click the icon left of the address, clear the blocked "access other apps and services on this device" permission, then try again and choose Allow.`
      : `Your browser is blocking ${host} from reaching NoaCG Bridge. Allow "local network access" for ${host} in the site settings (the icon left of the address), then try again.`;
  }
  return isFirefox()
    ? `Firefox is asking whether ${host} may "access other apps and services on this device" - that is NoaCG Bridge. Answer Allow at the top of the window, then try again.`
    : 'Your browser is asking whether this site may reach your local network - that is NoaCG Bridge. Answer the prompt at the top of the window, then try again.';
}

/** `refused`: the Bridge's own code for a request it did not send on. */
type PlayoutReply = { result: PlayoutResult; body?: BridgeReply; refused?: string };

/** A Bridge reply, whichever hop it names, as one sentence with a state. */
function readReply(settings: PlayoutSettings, call: Call, at = `${settings.host}:${settings.amcpPort}`): PlayoutReply {
  if ('timedOut' in call) {
    return { result: { state: 'server', detail: `${at} did not answer in time.` } };
  }
  if ('networkError' in call) {
    return { result: { state: 'bridge', detail: `NoaCG Bridge stopped answering: ${call.networkError}` } };
  }
  const { http, body } = call;
  if (http === 401) return { result: { state: 'token', detail: 'NoaCG Bridge is running but rejected this token. Pair this browser again from the link the Bridge prints.' } };
  if (http === 403) {
    return {
      result: {
        state: 'bridge',
        detail: `NoaCG Bridge refused this site. Restart NoaCG Bridge with \`--origin ${window.location.origin}\`.`,
      },
    };
  }
  if (body.ok) {
    return {
      result: {
        state: 'ok',
        detail: 'Connected.',
        version: body.version,
        raw: body.raw,
        ...(Array.isArray(body.capabilities) ? { capabilities: body.capabilities } : {}),
        ...(typeof body.generation === 'number' ? { generation: body.generation } : {}),
        ...(typeof body.session === 'string' ? { session: body.session } : {}),
        ...(typeof body.instance === 'string' ? { instance: body.instance } : {}),
        ...(typeof body.warning === 'string' ? { warning: body.warning } : {}),
      },
      body,
    };
  }
  const error = body.error;
  if (!error) return { result: { state: 'bridge', detail: `NoaCG Bridge answered ${http} with no reason.` } };
  if (error.setup) return { result: { state: 'server', detail: error.detail }, body };
  if (error.code === 'no-media-scanner') return { result: { state: 'scanner', detail: error.detail, raw: error.raw }, body };
  if (error.code === 'replaced') return { result: { state: 'server', detail: error.detail, replaced: true } };
  if (error.hop === 'agent') {
    // A refusal by the Bridge itself of something this page composed is a defect on this side,
    // and the sentence says whose it is rather than blaming the server.
    return { result: { state: 'bridge', detail: `NoaCG Bridge refused the request: ${error.detail}` }, refused: error.code };
  }
  // The target hop: two very different failures wear one state here, and the operator's next
  // move differs. A status line (`raw`) means the server answered and refused (wrong layer,
  // missing file), while none means nothing on that address answered at all. The Bridge wrote
  // the sentence for each, with the address in it.
  return { result: { state: 'server', detail: error.detail, raw: error.raw, ...(error.code === 'uncertain' ? { uncertain: true as const } : {}) }, body };
}

type PlayoutRoute = '/status' | '/connect' | '/list' | '/thumbnail' | '/act' | '/media-folder' | '/audio/start' | '/audio/job' | '/audio/cancel' | '/media/copy' | '/media/copy-job';
type RequestFields = Record<string, unknown>;
type VerifyBeforeAct = () => boolean | Promise<boolean>;

/** One request through the Bridge with every hop told apart. A deferred action can
 *  return null if it is superseded before the first mutating request. */
function through(settings: PlayoutSettings, path: PlayoutRoute, extra: RequestFields, hop?: 'act' | 'list', verify?: undefined, atOnce?: boolean): Promise<PlayoutReply>;
function through(settings: PlayoutSettings, path: '/act', extra: (features: readonly BridgeFeature[]) => RequestFields | null, hop?: 'act', verify?: VerifyBeforeAct): Promise<PlayoutReply | null>;
async function through(
  settings: PlayoutSettings,
  path: PlayoutRoute,
  extra: RequestFields | ((features: readonly BridgeFeature[]) => RequestFields | null),
  hop: 'act' | 'list' = 'act',
  verify?: VerifyBeforeAct,
  atOnce = false,
): Promise<PlayoutReply | null> {
  // A server action counts as a send while on the wire, so an automatic publish waits for it
  // (sendsInFlight.ts); the Bridge's reads do not.
  if (path !== '/act') return throughBridge(settings, path, extra, hop, verify);
  const answered = noteSendStarted();
  try {
    return await throughBridge(settings, path, extra, hop, verify, atOnce);
  } finally {
    answered();
  }
}
async function throughBridge(
  settings: PlayoutSettings,
  path: PlayoutRoute,
  extra: RequestFields | ((features: readonly BridgeFeature[]) => RequestFields | null),
  hop: 'act' | 'list',
  verify?: VerifyBeforeAct,
  atOnce = false,
): Promise<PlayoutReply | null> {
  if (!playoutConfigured(settings)) {
    return { result: { state: 'config', detail: 'Pair NoaCG Bridge and fill in the playout server first (Playout settings).' } };
  }
  // A SERVER ACTION NEVER WAITS ON A HEALTH REQUEST (live-publishing W1): to a Bridge this page
  // load already heard answer as current, `/act` goes at once, and only a failure to reach it asks
  // `/health` why (the permission prompt, an older Bridge, nothing there). Anything else, and an
  // address never heard, asks first, as before.
  const known = path === '/act' ? currentBridges.get(settings.agentUrl) ?? (atOnce ? [] : undefined) : undefined;
  const { unreachable, features } = known ? { unreachable: null, features: known } : await probeBridge(settings.agentUrl);
  if (verify && !unreachable) {
    const allowed = verify();
    if (!(typeof allowed === 'boolean' ? allowed : await allowed)) return null;
  }
  const fields = typeof extra === 'function' ? extra(features) : extra;
  if (fields === null) return null;
  if (unreachable) return { result: unreachable };
  const call = await callBridge(
    settings.agentUrl,
    // A Bridge from before 0.7.0 has no `/connect`: the same round trip without the memory.
    path === '/connect' && !features.includes('servers') ? '/status' : path,
    { target: targetOf(settings), ...fields },
    hop === 'list' ? LIST_TIMEOUT_MS : ACT_TIMEOUT_MS,
    settings.agentToken,
  );
  // The Bridge had the action and did not answer within the page's wait: it is still working on
  // it, so it may happen yet. Said so, as the Bridge says it of a server that did not answer.
  if (path === '/act' && 'timedOut' in call) {
    // Unless it no longer answers at all, which is said as before.
    const now = known ? await probeBridge(settings.agentUrl) : null;
    if (now?.unreachable) return { result: now.unreachable };
    return { result: { state: 'server', detail: 'NoaCG Bridge did not answer in time. It may still happen: check the output before you send it again.', uncertain: true } };
  }
  if (known && !('http' in call)) {
    // Not reached: say why in the words the health request has, as when it went first.
    const now = await probeBridge(settings.agentUrl);
    if (now.unreachable) return { result: now.unreachable };
  }
  const reply = readReply(settings, call);
  return reply.result.state === 'ok' ? { ...reply, result: { ...reply.result, features } } : reply;
}

/**
 * ONE READING OF A CHANNEL (docs/CLIP_PLAYBACK_PLAN.md §6.7): what each of its layers holds, with
 * the Bridge's generation and instance on every slot. Straight to `/state`, without the `/health`
 * probe every other request makes first: this one runs twice a second, and the status poll already
 * says whether the Bridge is there.
 */
export async function readState(settings: PlayoutSettings, channel: number): Promise<{ result: PlayoutResult; reply?: StateReply }> {
  if (!playoutConfigured(settings)) {
    return { result: { state: 'config', detail: 'Pair NoaCG Bridge and fill in the playout server first (Playout settings).' } };
  }
  const call = await callBridge(settings.agentUrl, '/state', { target: targetOf(settings), channel }, STATE_TIMEOUT_MS, settings.agentToken);
  const { result, body } = readReply(settings, call);
  if (result.state !== 'ok' || !body || !Array.isArray(body.slots) || typeof body.session !== 'string') return { result };
  return {
    result,
    reply: { ok: true, channel: body.channel ?? channel, session: body.session, ...(typeof body.link === 'string' ? { link: body.link } : {}), observedAt: body.observedAt ?? 0, slots: body.slots },
  };
}

/**
 * THE CHANNELS THE SERVER HAS (a bare INFO, through a Bridge with the `channels` feature), so
 * Playout settings offers them instead of asking the studio to type them. Undefined whenever the
 * server cannot say - an older Bridge, no server, a reply it could not read - and the settings then
 * work exactly as before, from the channels the studio named. It touches no layer.
 */
export async function serverChannels(settings: PlayoutSettings): Promise<ServerChannel[] | undefined> {
  if (!playoutConfigured(settings)) return undefined;
  const asked = await askBridge(settings, 'channels', '/channels', { target: targetOf(settings) });
  const channels = 'body' in asked ? asked.body.channels : undefined;
  return Array.isArray(channels) && channels.length ? channels : undefined;
}

/** The Test connection button: a real AMCP VERSION, round-tripped. Remembers nothing. */
export async function testConnection(settings: PlayoutSettings): Promise<PlayoutResult> {
  return (await through(settings, '/status', {})).result;
}

/**
 * CONNECT (owner decisions 2026-09-30, docs/work-specs/bridge-casparcg-connect/spec.md): the same
 * VERSION round trip as Test connection, and on success NoaCG Bridge remembers the server as the
 * studio's last one. A Bridge from before 0.7.0 has nothing to remember it in, so there it is
 * exactly Test connection. Either way it sends VERSION and nothing else, which is what lets the
 * pairing page do it by itself: connecting never touches a layer.
 */
export async function connectServer(settings: PlayoutSettings): Promise<{ result: PlayoutResult; servers?: RememberedServer[]; studio?: StudioSync }> {
  const { result, body } = await through(settings, '/connect', {});
  if (result.state !== 'ok') return { result };
  // Connected: this is the studio's server now, in this browser too.
  savePlayoutSettings({ host: settings.host.trim(), amcpPort: settings.amcpPort });
  const servers = Array.isArray(body?.servers) ? body.servers : undefined;
  if (!servers || !result.features?.includes('studio')) return { result, servers };
  // And its setup: the Bridge's, or this browser's given to it (D17, D18).
  const studio = await oneAtATime(() => syncWith(loadPlayoutSettings(), servers));
  return { result, servers: studio.servers, studio };
}

/** The servers NoaCG Bridge remembers this page connecting to, most recent first. Empty when the
 *  Bridge remembers none, is older than 0.7.0 or does not answer: the caller then offers what this
 *  browser holds, which is all it ever had before. */
export async function rememberedServers(settings: PlayoutSettings): Promise<RememberedServer[]> {
  const memory = await bridgeMemory(settings);
  return memory && 'servers' in memory ? (memory.servers ?? []) : [];
}

/**
 * ONE OF THE BRIDGE'S OWN ROUTES, which name no server (`/servers`, `/studio`, `/pair-link`), or
 * `/channels`, a reading that touches no layer: what it answered, or why not in the words every other
 * route uses - a rejected token, a refused site, no
 * answer - never a bare "did not answer". `ownRoute` is the call alone, for a Bridge already probed.
 */
async function ownRoute(settings: PlayoutSettings, path: '/servers' | '/studio' | '/pair-link' | '/channels', body: Record<string, unknown>): Promise<{ body: BridgeReply } | { failed: PlayoutResult }> {
  // Past `/health`, so no permission prompt can be holding it open: a file read, answered at once.
  const call = await callBridge(settings.agentUrl, path, body, STATE_TIMEOUT_MS, settings.agentToken);
  if (!('http' in call)) {
    return { failed: { state: 'bridge', detail: 'timedOut' in call ? `NoaCG Bridge did not answer on ${settings.agentUrl}.` : `NoaCG Bridge stopped answering: ${call.networkError}` } };
  }
  const reply = readReply(settings, call);
  return reply.result.state === 'ok' && reply.body ? { body: reply.body } : { failed: reply.result };
}

/** `ownRoute`, asked only of a paired Bridge that lists `feature`; `missing` from an older one. */
async function askBridge(
  settings: PlayoutSettings,
  feature: BridgeFeature,
  path: '/servers' | '/pair-link' | '/channels',
  body: Record<string, unknown> = {},
): Promise<{ body: BridgeReply; features: BridgeFeature[] } | { failed: PlayoutResult } | { missing: true }> {
  const { unreachable, features } = await probeBridge(settings.agentUrl);
  if (unreachable) return { failed: unreachable };
  if (!features.includes(feature)) return { missing: true };
  const asked = await ownRoute(settings, path, body);
  return 'body' in asked ? { body: asked.body, features } : asked;
}

/** A data-file route's answer, or why the Bridge gave none, in a source line's own two parts. */
export type DataFileAnswer = { body: Pick<BridgeReply, 'file' | 'bytes' | 'cancelled' | 'problem'> } | { refused: { error: string; fix: string } };

/** Longer than the Bridge's own four seconds for a disk that does not answer. */
const DATA_FILE_TIMEOUT_MS = 6000;

/** Whether this browser's Bridge can open a file window and read what is chosen there. Asked only
 *  of a paired one, so nobody else meets the browser's local network prompt. */
export async function bridgeReadsFiles(): Promise<boolean> {
  const settings = loadPlayoutSettings();
  return bridgePaired(settings) && (await probeBridge(settings.agentUrl)).features.includes('data-file');
}

/** One of the Bridge's data-file routes (docs/BRIDGE.md, "A production's data file"). The file
 *  window stays open for as long as the person takes; `leave` closes it. */
export async function askDataFile(
  route: 'choose' | 'read' | 'forget', ref: { production: string; source: string }, extra: Record<string, unknown> = {}, leave?: AbortSignal,
): Promise<DataFileAnswer> {
  if (practised !== null) return { refused: { error: 'practice does not read files on this computer', fix: 'The last values stay.' } };
  const settings = loadPlayoutSettings();
  if (!bridgePaired(settings)) return { refused: { error: 'NoaCG Bridge is not connected in this browser', fix: 'Connect it in Playout settings to go on reading the file.' } };
  const call = await callBridge(settings.agentUrl, `/data-file/${route}`, { ...ref, ...extra }, route === 'choose' ? undefined : DATA_FILE_TIMEOUT_MS, settings.agentToken, undefined, leave);
  if (!('http' in call)) {
    // A Bridge that refuses this site looks to the page like none at all: its presence tells them apart.
    const { unreachable } = await probeBridge(settings.agentUrl);
    if (unreachable?.state === 'permission') return { refused: { error: 'the browser does not let NoaCG reach NoaCG Bridge', fix: unreachable.detail } };
    if (unreachable) return { refused: { error: 'NoaCG Bridge is not running', fix: 'Start NoaCG Bridge to go on reading it.' } };
    if ('timedOut' in call) return { refused: { error: 'NoaCG Bridge did not answer in time', fix: 'Reading carries on by itself.' } };
    return { refused: { error: 'NoaCG Bridge does not allow this site', fix: `Restart NoaCG Bridge with --origin ${window.location.origin}.` } };
  }
  const { http, body } = call;
  if (body.ok) return { body };
  if (http === 401) return { refused: { error: 'NoaCG Bridge does not know this browser', fix: 'Pair it again from the link in the Bridge’s window.' } };
  if (http === 400 || http === 404) return { refused: { error: 'this NoaCG Bridge cannot read files', fix: 'Download the current NoaCG Bridge.' } };
  return { refused: { error: 'NoaCG Bridge refused to read the file', fix: body.error?.detail ?? 'Start NoaCG Bridge again.' } };
}

/** What a paired Bridge remembers (null when this browser is not paired): its servers (null from a
 *  Bridge older than 0.7.0, which keeps none) and whether it keeps setups, or why it did not say. */
async function bridgeMemory(
  settings: PlayoutSettings,
): Promise<{ failed: PlayoutResult } | { servers: RememberedServer[] | null; studio: boolean } | null> {
  if (!settings.agentUrl.trim() || !settings.agentToken.trim()) return null;
  const asked = await askBridge(settings, 'servers', '/servers');
  if ('missing' in asked) return { servers: null, studio: false };
  if ('failed' in asked) return asked;
  return { servers: Array.isArray(asked.body.servers) ? asked.body.servers : [], studio: asked.features.includes('studio') };
}

/**
 * Where the studio setup in use is kept, after a sync - one line under it in Playout settings:
 *   bridge       NoaCG Bridge keeps it for the server in use, for every browser paired with it
 *   ready        the Bridge keeps none for this server yet and this is the untouched default: the
 *                first change made here is kept there
 *   unconnected  the Bridge keeps setups, but has not connected to this server: Connect, and it does
 *   browser      this browser only: no Bridge paired, or one from before 0.8.0
 *   away         the Bridge does not answer, or refuses this browser (`reason`), so this is the
 *                browser's copy
 *   waiting      changed here while the Bridge did not answer; it gets the change when it does
 */
export type StudioKeeper = 'bridge' | 'ready' | 'unconnected' | 'browser' | 'away' | 'waiting';

export interface StudioSync {
  keeper: StudioKeeper;
  /** The browser's setup changed: it took the Bridge's. A surface showing it reads it again. */
  changed: boolean;
  /** The Bridge's list as it stands after the sync, when it answered. */
  servers?: RememberedServer[];
  /** Why the Bridge was not asked, when it did not answer or refused (`away` and `waiting`). */
  reason?: PlayoutState;
}

/**
 * BRING THE BROWSER'S SETUP AND NOACG BRIDGE'S TOGETHER for the server in use (D17, D18): a production
 * page and Playout settings call it when they open, Playout settings again after each change, and a
 * Connect does it itself. A change made here that the Bridge has not confirmed goes to the Bridge;
 * otherwise the Bridge's copy is the setup; a server it keeps none for takes this browser's, unless
 * that is the untouched default. With no Bridge, or one from before 0.8.0, the browser's copy stands.
 * It never contacts a server: `/servers` and `/studio` are the Bridge's own file.
 */
export function syncStudio(): Promise<StudioSync> {
  return oneAtATime(async () => {
    const settings = loadPlayoutSettings();
    const memory = await bridgeMemory(settings);
    if (!memory) return { keeper: 'browser', changed: false };
    if ('failed' in memory) return { keeper: pendingServer(settings) ? 'waiting' : 'away', changed: false, reason: memory.failed.state };
    if (!memory.studio || !memory.servers) return { keeper: 'browser', changed: false, servers: memory.servers ?? undefined };
    return syncWith(settings, memory.servers);
  });
}

/** ONE SYNC AT A TIME. A production page, Playout settings' timer, its close and a Connect can each
 *  start one, and two in flight could give the Bridge an older setup after a newer one. */
let syncing: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const run = syncing.then(work, work);
  syncing = run.catch(() => undefined);
  return run;
}

/** `settings` is what the browser held when the sync started. Every write re-reads the browser first,
 *  because the operator may have changed the setup while the Bridge was being asked: a change made in
 *  that moment is never written over, and its mark stays until the Bridge has that change too. */
async function syncWith(settings: PlayoutSettings, list: RememberedServer[]): Promise<StudioSync> {
  let servers = list;
  const inUse = { host: settings.host.trim(), port: settings.amcpPort };
  const sent = studioOf(settings);
  const pending = pendingServer(settings);
  // A change made for ANOTHER server (the address was edited since) goes to that server first, or is
  // dropped when the Bridge never connected to it: it has nowhere to keep it.
  if (pending && !sameServer(pending, inUse)) {
    if (servers.some((s) => sameServer(s, pending))) servers = (await keepStudio(settings, pending)) ?? servers;
    settlePending(sent);
  }
  const pendingHere = !!pending && sameServer(pending, inUse);
  const entry = servers.find((s) => sameServer(s, inUse));
  const step = studioStep(sent, entry, pendingHere);
  if (step.kind === 'pull') {
    const now = loadPlayoutSettings();
    // Changed here while the Bridge was asked: decide again from what the browser holds now.
    if (pendingServer(now) || !sameStudio(studioOf(now), sent)) return syncWith(now, servers);
    writeSettings({ ...now, ...studioFields(step.studio) }, now);
    return { keeper: 'bridge', changed: true, servers };
  }
  if (step.kind === 'push') {
    const kept = await keepStudio(settings, inUse);
    if (!kept) return { keeper: 'waiting', changed: false, servers };
    servers = kept;
  }
  if (!entry) return { keeper: 'unconnected', changed: false, servers };
  // Kept, or the same on both sides: nothing waits any more, unless a newer change came meanwhile.
  if (pendingHere) settlePending(sent);
  return { keeper: step.kind === 'push' || entry.studio ? 'bridge' : 'ready', changed: false, servers };
}

/** The change the Bridge was given (`sent`) has landed: drop the mark, unless the browser has changed
 *  the setup again since, in which case that change still waits for its own turn. */
function settlePending(sent: StudioSetup): void {
  const now = loadPlayoutSettings();
  if (now.studioPending && sameStudio(studioOf(now), sent)) writeSettings({ ...now, studioPending: undefined }, now);
}

/** The server a change waits for, when one does and the record says a server. */
function pendingServer(s: PlayoutSettings): { host: string; port: number } | null {
  const p = s.studioPending;
  return p && typeof p.host === 'string' && p.host.trim() && typeof p.port === 'number' ? p : null;
}

/** Give the Bridge this browser's setup for `server`. The Bridge's new list, or null when it did not
 *  take it (it stopped answering, or refused). */
async function keepStudio(settings: PlayoutSettings, server: { host: string; port: number }): Promise<RememberedServer[] | null> {
  const kept = await ownRoute(settings, '/studio', { target: { adapter: 'casparcg', host: server.host, port: server.port }, studio: studioOf(settings) });
  return 'body' in kept && Array.isArray(kept.body.servers) ? kept.body.servers : null;
}

/**
 * A PAIRING LINK FOR ANOTHER BROWSER (D19): NoaCG Bridge opens one more one-time code, good for two
 * minutes, and the link is this page's own, the shape `parseBridgePair` reads. Otherwise why there is
 * none: a Bridge older than 0.8.0 cannot make one, so the page says to start it again for a fresh link.
 */
export async function pairingLinkForAnotherBrowser(settings: PlayoutSettings): Promise<string | { unavailable: string }> {
  const asked = await askBridge(settings, 'pair-link', '/pair-link');
  if ('missing' in asked) return { unavailable: 'This NoaCG Bridge cannot make another link. Start it again and copy the link it opens into the other browser.' };
  if ('failed' in asked) return { unavailable: asked.failed.detail };
  // try/catch, not URL.canParse (Chrome 120): CasparCG 2.3's Chromium 71 loads this module (#2603).
  let port: number;
  try { port = Number(new URL(settings.agentUrl).port); } catch { port = 0; }
  if (typeof asked.body.code !== 'string' || !port) return { unavailable: `NoaCG Bridge on ${settings.agentUrl} made no link.` };
  return bridgePairLink(window.location.origin, port, asked.body.code);
}

/** A server as a person writes it: the host alone on CasparCG's own port, host:port otherwise. */
export function serverAddress(server: RememberedServer): string {
  return server.port === PLAYOUT_DEFAULTS.amcpPort ? server.host : `${server.host}:${server.port}`;
}

/** The server's library of one kind. `items` is present only on `ok`. */
export async function listLibrary(settings: PlayoutSettings, kind: ItemKind): Promise<{ result: PlayoutResult; items?: ListItem[] }> {
  const { result, body } = await through(settings, '/list', { kind }, 'list');
  return { result, items: result.state === 'ok' ? (body?.items ?? []) : undefined };
}

/** A media file's thumbnail as a data URL, or null when the server has none to give. */
export async function libraryThumbnail(settings: PlayoutSettings, name: string): Promise<string | null> {
  const { result, body } = await through(settings, '/thumbnail', { name }, 'list');
  return result.state === 'ok' && body?.png ? `data:image/png;base64,${body.png}` : null;
}

/**
 * THE SERVER'S SHARED MEDIA FOLDER (docs/AUDIO_TIMELINE_LOUDNESS_PLAN.md §3.2): kept by NoaCG Bridge
 * per server, so every browser paired with it reads the same folder. With `folder`, keep that one
 * first (null forgets it); either way the reply says whether this computer can read the server's
 * files there. A Bridge without the `media-folder` feature says so.
 */
export async function serverMediaFolder(settings: PlayoutSettings, folder?: string | null): Promise<{ result: PlayoutResult; check?: MediaFolderCheck }> {
  const lacks = await bridgeLacks(settings, 'media-folder', 'This NoaCG Bridge cannot read the server\'s files yet. Download the current NoaCG Bridge.');
  if (lacks) return { result: lacks };
  const { result, body } = await through(settings, '/media-folder', folder === undefined ? {} : { folder }, 'list');
  if (result.state !== 'ok') return { result };
  if (!body?.check) return { result: { state: 'bridge', detail: 'NoaCG Bridge gave no media folder check.' } };
  return { result, check: body.check };
}

/** Why a paired Bridge cannot answer a route of `feature`, asked before the route is: an older
 *  Bridge would refuse it in words about the request rather than about itself. Null when it can,
 *  or when it is not reachable (the route then says why, as every other does). */
async function bridgeLacks(settings: PlayoutSettings, feature: BridgeFeature, detail: string): Promise<PlayoutResult | null> {
  if (!playoutConfigured(settings)) return null;
  const { unreachable, features } = await probeBridge(settings.agentUrl);
  return unreachable || features.includes(feature) ? null : { state: 'bridge', detail };
}

/** An audio job as it stands, or why it could not be asked. */
export type AudioJobAnswer = { result: PlayoutResult; job?: AudioJobReply };

const audioJobOf = (reply: PlayoutReply): AudioJobAnswer => {
  const b = reply.body;
  if (reply.result.state !== 'ok') return { result: reply.result };
  if (!b || typeof b.id !== 'string' || typeof b.state !== 'string') return { result: { state: 'bridge', detail: 'NoaCG Bridge gave an audio job no id.' } };
  return {
    result: reply.result,
    job: { ok: true, id: b.id, state: b.state, progress: typeof b.progress === 'number' ? b.progress : 0, ...(b.fileKey ? { fileKey: b.fileKey } : {}), ...(b.measure ? { measure: b.measure } : {}), ...(b.waveform ? { waveform: b.waveform } : {}), ...(b.problem ? { problem: b.problem as AudioJobReply['problem'] } : {}) },
  };
};

/** Start a waveform or loudness job on a server file (`audio` feature). */
export async function startAudioJob(settings: PlayoutSettings, job: AudioJobRequest): Promise<AudioJobAnswer> {
  const lacks = await bridgeLacks(settings, 'audio', 'This NoaCG Bridge carries no audio reader. Download the current NoaCG Bridge for Windows.');
  if (lacks) return { result: lacks };
  return audioJobOf(await through(settings, '/audio/start', { job }, 'list'));
}

/** How a job stands, or its result once done. */
export async function readAudioJob(settings: PlayoutSettings, id: string): Promise<AudioJobAnswer> {
  return audioJobOf(await through(settings, '/audio/job', { id }, 'list'));
}

export async function cancelAudioJob(settings: PlayoutSettings, id: string): Promise<AudioJobAnswer> {
  return audioJobOf(await through(settings, '/audio/cancel', { id }, 'list'));
}

/** Whether the paired Bridge can copy a server file to a safe name (`media-copy`). */
export async function mediaCopyAvailable(settings: PlayoutSettings): Promise<boolean> {
  if (!playoutConfigured(settings)) return false;
  const { unreachable, features } = await probeBridge(settings.agentUrl);
  return !unreachable && features.includes('media-copy');
}

/** A copy as it stands, or why it could not be asked. */
export type MediaCopyAnswer = { result: PlayoutResult; copy?: MediaCopyReply };

const mediaCopyOf = (reply: PlayoutReply): MediaCopyAnswer => {
  const b = reply.body;
  if (reply.result.state !== 'ok') return { result: reply.result };
  if (!b || typeof b.id !== 'string' || (b.state !== 'running' && b.state !== 'done' && b.state !== 'failed')) return { result: { state: 'bridge', detail: 'NoaCG Bridge gave a copy no id.' } };
  return {
    result: reply.result,
    copy: { ok: true, id: b.id, state: b.state, progress: typeof b.progress === 'number' ? b.progress : 0, ...(typeof b.copied === 'string' ? { copied: b.copied } : {}), ...(typeof b.listed === 'boolean' ? { listed: b.listed } : {}), ...(b.problem ? { problem: b.problem as MediaCopyReply['problem'] } : {}) },
  };
};

/** Copy server file `name` to `to` beside it, through the linked media folder (issue #2798). */
export async function startMediaCopy(settings: PlayoutSettings, copy: MediaCopyRequest): Promise<MediaCopyAnswer> {
  return mediaCopyOf(await through(settings, '/media/copy', { copy }, 'list'));
}

export async function readMediaCopy(settings: PlayoutSettings, id: string): Promise<MediaCopyAnswer> {
  return mediaCopyOf(await through(settings, '/media/copy-job', { id }, 'list'));
}

/** One verb on the server. The action carries no page state, so it is exactly what a log row
 *  would carry later. An accepted one carries the slot's generation, and a take its instance. */
export function act(settings: PlayoutSettings, action: PlayoutAction): Promise<PlayoutResult>;
export function act(settings: PlayoutSettings, action: PlayoutAction, canSend: () => boolean, verify?: VerifyBeforeAct): Promise<PlayoutResult | null>;
export async function act(settings: PlayoutSettings, action: PlayoutAction, canSend?: () => boolean, verify?: VerifyBeforeAct): Promise<PlayoutResult | null> {
  // This road names the CasparCG server as its target: a graphic on an OGraf server never takes it.
  if (action.slot.adapter === 'ograf') return { state: 'config', detail: 'This cue plays on an OGraf server.' };
  let named = false;
  let left: Sent | undefined;
  const send = (nameless: boolean) => through(settings, '/act', (features) => {
    if (canSend && !canSend()) return null;
    const sent = nameless || !features.includes('out-guard') ? unnamedOut(action) : action;
    named = sent.verb === 'out' && !!(sent.expectedInstance ?? sent.expectedCue);
    left = sentNow(casparAt(settings));
    return { action: sent };
  }, 'act', verify);
  let reply = await send(false);
  // An older Bridge, started since this page asked what the Bridge there can do, refuses the names.
  if (named && action.slot.adapter === 'casparcg' && reply?.refused === 'usage') {
    currentBridges.delete(settings.agentUrl);
    reply = await send(true);
  }
  return reply ? { ...reply.result, ...(left ? { sent: left } : {}) } : null;
}

/** One CasparCG server behind one Bridge: the Bridge counts its generations for each apart. */
const casparAt = (settings: PlayoutSettings) => JSON.stringify([settings.agentUrl, targetOf(settings)]);

/** A CasparCG Out without the names of the playback it means, as a Bridge without `out-guard` takes it. */
function unnamedOut(action: PlayoutAction): PlayoutAction {
  if (action.verb !== 'out' || action.slot.adapter !== 'casparcg') return action;
  const { expectedInstance: _instance, expectedCue: _cue, ...plain } = action;
  return plain;
}

/** The same, on its way before this returns, also to a Bridge not heard yet: All out's cut of a Take
 *  still out must reach the slot's queue ahead of whatever is taken there next (issue #4694). */
export async function actAtOnce(settings: PlayoutSettings, action: PlayoutAction): Promise<PlayoutResult> {
  const sent = sentNow(casparAt(settings));
  return { ...(await through(settings, '/act', { action }, 'act', undefined, true)).result, sent };
}

/** How long the page waits for `/osc`. The Bridge itself sends within 500 ms or refuses unsent;
 *  past this the page cannot know, and says so rather than guess. */
export const OSC_TIMEOUT_MS = 2000;

/** What one OSC send came to (docs/work-specs/osc-control-cues/spec.md D7, D9). `sent` means the
 *  datagram left the Bridge's computer, never that a device acted on it; `uncertain` that the page
 *  stopped waiting after the request may have reached the Bridge. Nothing here ever resends. */
export type OscSendResult =
  | { state: 'sent'; to: string; repeat: boolean; already?: true }
  | { state: 'refused' | 'uncertain' | 'no-bridge'; detail: string };

/** Why a Bridge without this kind of cue cannot send it. MIDI is also missing where a current
 *  Bridge has no MIDI driver for its system, so it does not say "too old". */
type CueSendKind = 'osc' | 'http' | 'midi' | 'companion' | 'obs-scenes';
const sendName = (kind: CueSendKind) => (kind === 'companion' ? 'Companion' : kind === 'obs-scenes' ? 'OBS scene change' : kind.toUpperCase());
const cannotSend = (kind: CueSendKind) =>
  `This NoaCG Bridge ${kind === 'midi' ? 'cannot send MIDI' : `is too old to send ${sendName(kind)}`} cues. Download the current NoaCG Bridge.`;

/** Whether the paired Bridge can send a control cue of this kind now, for its editor's status line
 *  (./bridgeLook.ts) and before a reading. An unpaired
 *  browser asks nothing of any local address (docs/work-specs/osc-control-cues/spec.md D5). */
export async function oscBridgeState(settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>, kind: CueSendKind = 'osc'): Promise<CueBridge> {
  if (!bridgePaired(settings)) return { ready: false, detail: `Connect NoaCG Bridge in Playout settings to send ${sendName(kind)} cues.` };
  const probed = await probeBridge(settings.agentUrl, true);
  if (probed.unreachable) return { ready: false, detail: probed.unreachable.detail, ...(probed.unreachable.state === 'permission' ? { permission: true } : {}) };
  if (!probed.features.includes(kind)) return { ready: false, detail: cannotSend(kind) };
  return { ready: true, detail: 'NoaCG Bridge ready' };
}

/**
 * ONE OSC MESSAGE THROUGH THE PAIRED BRIDGE. Needs a paired browser and nothing else: no playout
 * server, no CasparCG, no vMix, so a browser-only production can fire a lighting desk. The Bridge
 * must say it understands `osc` on `/health`; an older one is named as too old, and nothing is sent.
 */
export async function sendOsc(settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>, request: OscRequestWire): Promise<OscSendResult> {
  if (!bridgePaired(settings)) return { state: 'no-bridge', detail: 'Connect NoaCG Bridge in Playout settings to send OSC cues.' };
  const answered = noteSendStarted();
  try {
    const known = currentBridges.get(settings.agentUrl);
    const probed = known ? { unreachable: null, features: known } : await probeBridge(settings.agentUrl);
    if (probed.unreachable) return { state: 'no-bridge', detail: probed.unreachable.detail };
    if (!probed.features.includes('osc')) return { state: 'no-bridge', detail: 'This NoaCG Bridge is too old to send OSC cues. Download the current NoaCG Bridge.' };
    const call = await callBridge(settings.agentUrl, '/osc', { ...request }, OSC_TIMEOUT_MS, settings.agentToken);
    // Once the request has left, only an answer the Bridge actually gave can say "not sent": a lost
    // connection, a timeout or an unreadable reply may follow a datagram that already went out.
    const uncertain = { state: 'uncertain', detail: 'Send uncertain. Check the desk.' } as const;
    if ('timedOut' in call || 'networkError' in call) {
      // The next send asks /health again first, so a Bridge that went away is named then.
      currentBridges.delete(settings.agentUrl);
      return uncertain;
    }
    if (call.http === 401) return { state: 'no-bridge', detail: 'NoaCG Bridge is running but rejected this token. Pair this browser again.' };
    const body = call.body;
    if (call.bodyKind !== 'object') return uncertain;
    if (body.ok === true && body.sent && typeof body.sent.to === 'string') return { state: 'sent', to: body.sent.to, repeat: body.repeat === true };
    const detail = body.error?.detail;
    if (body.ok === false && typeof detail === 'string' && detail) return { state: 'refused', detail };
    return uncertain;
  } finally {
    answered();
  }
}

/** How long the page waits for `/http`. The Bridge answers within about 3.5 s (its lookup and the
 *  device's answer); past this the page cannot know, and says so. */
export const HTTP_CUE_TIMEOUT_MS = 6000;

/** What one HTTP cue send came to (issue #3151). `sent`: the device answered 2xx. `answered`: it
 *  received the request and answered something else, so it was sent and it failed. `uncertain`:
 *  the request may have reached the device and no answer came. Nothing here ever resends. */
export type HttpSendResult =
  | { state: 'sent'; to: string; status: number; repeat: boolean }
  | { state: 'answered' | 'refused' | 'uncertain' | 'no-bridge'; detail: string };

/**
 * ONE HTTP REQUEST THROUGH THE PAIRED BRIDGE, the way `sendOsc` sends one OSC message: the browser
 * talks only to the paired Bridge on this computer, and the Bridge sends to the device, so no CORS
 * or mixed-content rule of the device matters and the page reaches no new address.
 */
export async function sendHttp(settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>, request: HttpRequestWire): Promise<HttpSendResult> {
  if (!bridgePaired(settings)) return { state: 'no-bridge', detail: 'Connect NoaCG Bridge in Playout settings to send HTTP cues.' };
  const answered = noteSendStarted();
  try {
    const known = currentBridges.get(settings.agentUrl);
    const probed = known ? { unreachable: null, features: known } : await probeBridge(settings.agentUrl);
    if (probed.unreachable) return { state: 'no-bridge', detail: probed.unreachable.detail };
    if (!probed.features.includes('http')) return { state: 'no-bridge', detail: 'This NoaCG Bridge is too old to send HTTP cues. Download the current NoaCG Bridge.' };
    const call = await callBridge(settings.agentUrl, '/http', { ...request }, HTTP_CUE_TIMEOUT_MS, settings.agentToken);
    const uncertain = { state: 'uncertain', detail: 'Send uncertain. Check the device.' } as const;
    if ('timedOut' in call || 'networkError' in call) {
      currentBridges.delete(settings.agentUrl);
      return uncertain;
    }
    if (call.http === 401) return { state: 'no-bridge', detail: 'NoaCG Bridge is running but rejected this token. Pair this browser again.' };
    const body = call.body;
    if (call.bodyKind !== 'object') return uncertain;
    if (body.ok === true && body.sent && typeof body.sent.to === 'string' && typeof body.sent.status === 'number') return { state: 'sent', to: body.sent.to, status: body.sent.status, repeat: body.repeat === true };
    const error = body.error;
    const detail = error?.detail;
    if (body.ok === false && typeof detail === 'string' && detail) {
      if (error.code === 'uncertain') return { state: 'uncertain', detail };
      return { state: error.hop === 'target' && error.code === 'refused' && error.raw ? 'answered' : 'refused', detail };
    }
    return uncertain;
  } finally {
    answered();
  }
}

/** How long the page waits for `/midi`. The Bridge answers within 4 s even when it has to start its
 *  MIDI process first (cli/src/playout/midi.ts). */
export const MIDI_CUE_TIMEOUT_MS = 6000;

/** ONE MIDI MESSAGE THROUGH THE PAIRED BRIDGE, the way `sendOsc` sends one OSC message. `sent`: the
 *  MIDI driver took it. Nothing here ever resends. */
export const sendMidi = (settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>, request: MidiRequestWire): Promise<OscSendResult> =>
  sendCue(settings, 'midi', '/midi', { ...request }, MIDI_CUE_TIMEOUT_MS);

/** How long the page waits for `/companion/press`. The Bridge answers within about 4 s: its look at the
 *  button, then the press. */
export const COMPANION_PRESS_TIMEOUT_MS = 6000;

/** ONE COMPANION BUTTON THROUGH THE PAIRED BRIDGE. `sent`: Companion pressed it. */
export const pressCompanion = (settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>, request: CompanionPressWire): Promise<OscSendResult> =>
  sendCue(settings, 'companion', '/companion/press', { ...request }, COMPANION_PRESS_TIMEOUT_MS);

async function sendCue(settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>, kind: CueSendKind, route: string, request: Record<string, unknown>, timeoutMs: number): Promise<OscSendResult> {
  if (!bridgePaired(settings)) return { state: 'no-bridge', detail: `Connect NoaCG Bridge in Playout settings to send ${sendName(kind)} cues.` };
  const answered = noteSendStarted();
  try {
    const known = currentBridges.get(settings.agentUrl);
    const probed = known ? { unreachable: null, features: known } : await probeBridge(settings.agentUrl);
    if (probed.unreachable) return { state: 'no-bridge', detail: probed.unreachable.detail };
    if (!probed.features.includes(kind)) return { state: 'no-bridge', detail: cannotSend(kind) };
    const call = await callBridge(settings.agentUrl, route, request, timeoutMs, settings.agentToken);
    const uncertain = { state: 'uncertain', detail: 'Send uncertain. Check the device.' } as const;
    if ('timedOut' in call || 'networkError' in call) {
      currentBridges.delete(settings.agentUrl);
      return uncertain;
    }
    if (call.http === 401) return { state: 'no-bridge', detail: 'NoaCG Bridge is running but rejected this token. Pair this browser again.' };
    const body = call.body;
    if (call.bodyKind !== 'object') return uncertain;
    if (body.ok === true && body.sent && typeof body.sent.to === 'string') return { state: 'sent', to: body.sent.to, repeat: body.repeat === true, ...(body.sent.already ? { already: true } : {}) };
    const detail = body.error?.detail;
    if (body.ok === false && typeof detail === 'string' && detail) return { state: body.error?.code === 'uncertain' ? 'uncertain' : 'refused', detail };
    return uncertain;
  } finally {
    answered();
  }
}

/** OBS on the Bridge's computer: the Bridge finds its port itself. */
const obsTarget = { adapter: 'obs' } as const;

/** How long the page waits for `/obs/scene`. The Bridge gives up within 6 s (cli/src/playout/adapters/obsLogic.ts). */
export const OBS_SCENE_TIMEOUT_MS = 7000;

/** ONE SCENE CHANGE IN OBS THROUGH THE PAIRED BRIDGE, for a cue made for it. `sent`: OBS took it. */
export const changeObsScene = (settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>, request: ObsSceneWire): Promise<OscSendResult> =>
  sendCue(settings, 'obs-scenes', '/obs/scene', { target: obsTarget, ...request }, OBS_SCENE_TIMEOUT_MS);

/** The scenes and transitions OBS has now, or why they cannot be read. */
export async function readObsScenes(settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>): Promise<{ found: ObsScenesWire } | { detail: string }> {
  const bridge = await oscBridgeState(settings, 'obs-scenes');
  if (!bridge.ready) return { detail: bridge.detail };
  const call = await callBridge(settings.agentUrl, '/obs/scenes', { target: obsTarget }, OBS_SCENE_TIMEOUT_MS, settings.agentToken);
  if ('http' in call) {
    if (call.http === 401) return { detail: 'NoaCG Bridge is running but rejected this token. Pair this browser again.' };
    const found = call.bodyKind === 'object' && call.body.ok === true ? call.body.obsScenes : undefined;
    if (found && Array.isArray(found.scenes) && Array.isArray(found.transitions)) return { found };
    if (call.body?.error?.detail) return { detail: call.body.error.detail };
  }
  return { detail: 'OBS could not be read.' };
}

/** The MIDI outputs of the Bridge's computer, or why they cannot be read. Asking also starts the
 *  Bridge's MIDI process, so a later Take does not wait for it. */
export async function readMidiPorts(settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>): Promise<MidiOutputs> {
  const bridge = await oscBridgeState(settings, 'midi');
  return bridge.ready ? listMidiPorts(settings) : { detail: bridge.detail };
}

/** `readMidiPorts` of a Bridge that just said it can send MIDI. */
export async function listMidiPorts(settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>): Promise<MidiOutputs> {
  const call = await callBridge(settings.agentUrl, '/midi/ports', {}, MIDI_CUE_TIMEOUT_MS, settings.agentToken);
  if ('http' in call) {
    if (call.http === 401) return { detail: 'NoaCG Bridge is running but rejected this token. Pair this browser again.' };
    const ports: unknown = call.body?.ports;
    if (Array.isArray(ports)) return { ports: ports.filter((p) => typeof p === 'string') };
    if (call.body?.error?.detail) return { detail: call.body.error.detail };
  }
  return { detail: 'The MIDI outputs could not be read.' };
}

/** What Companion shows, asked through the paired Bridge: one page for the picker, or what is at the
 *  places the rundown's cues name. `detail` is why it could not be read. */
async function askCompanion<T>(settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>, route: string, request: Record<string, unknown>, read: (body: BridgeReply) => T | undefined): Promise<{ found: T } | { detail: string }> {
  const bridge = await oscBridgeState(settings, 'companion');
  if (!bridge.ready) return { detail: bridge.detail };
  const call = await callBridge(settings.agentUrl, route, request, COMPANION_PRESS_TIMEOUT_MS, settings.agentToken);
  if ('http' in call) {
    if (call.http === 401) return { detail: 'NoaCG Bridge is running but rejected this token. Pair this browser again.' };
    const found = call.bodyKind === 'object' && call.body.ok === true ? read(call.body) : undefined;
    if (found) return { found };
    if (call.body?.error?.detail) return { detail: call.body.error.detail };
  }
  return { detail: 'Companion could not be read.' };
}
export const readCompanionPage = (settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>, address: string, page: number) =>
  askCompanion(settings, '/companion/page', { address, page }, (body) => body.companionPage);
export const lookAtCompanion = (settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>, address: string, places: CompanionPlaceWire[]) =>
  askCompanion(settings, '/companion/look', { address, places }, (body) => body.look);

/** Only an accepted All out can finish a native cut after the production closes. In that case
 *  check the original slot against live Bridge state before it can be stopped. */
export function finishCasparAllOut(
  settings: PlayoutSettings, action: PlayoutAction, casparAllowed: () => boolean, mounted: () => boolean,
  matches: (slot: SlotState) => boolean,
): Promise<PlayoutResult | null> {
  const { slot } = action;
  if (action.verb !== 'out' || slot.adapter !== 'casparcg') return Promise.resolve(null);
  let verified = false;
  return act(settings, action, () => casparAllowed() && (mounted() || verified), () => {
    if (!casparAllowed()) return false;
    if (mounted()) return true;
    return readState(settings, slot.channel).then(({ reply }) => {
      verified = reply?.slots.some(current => current.layer === slot.layer && !current.arriving && matches(current)) ?? false;
      return verified;
    });
  });
}

/**
 * The whole live link for NoaCG's own graphics: one take of the production's output URL onto
 * the configured slot. Every cue, take, update and recovery after this flows through the
 * durable command log the /output page already follows - there is deliberately no per-take CG
 * traffic for NoaCG graphics (docs/BRIDGE.md §2).
 *
 * THE OUTPUT URL IS THE ONE THIS PAGE'S ORIGIN SERVES, and on 2026-09-10 that turned out to
 * matter more than it reads. Pressed on a dev server the command carries `http://localhost:<port>/
 * output?…` - a Vite bundle of untranspiled ES modules, which the CEF in CasparCG 2.3.x (measured
 * Chromium 71) cannot parse. AMCP still answers `202`, this function still returns `ok`, and the
 * channel stays black: the one command succeeded, so nothing downstream can tell. The built
 * bundle is `es2017` with the shims in output.html and airs on the same server. There is no fix
 * to make here - a page cannot know how its own URL renders elsewhere - so the note is the
 * mechanism: air a production from the deployment, not from a dev server.
 */
export function putOutputOnAir(settings: PlayoutSettings, outputUrl: string): Promise<PlayoutResult>;
export function putOutputOnAir(settings: PlayoutSettings, outputUrl: () => string | null): Promise<PlayoutResult | null>;
export async function putOutputOnAir(settings: PlayoutSettings, outputUrl: string | (() => string | null)): Promise<PlayoutResult | null> {
  const slot = slotOf(settings);
  const take = (url: string): PlayoutAction => ({
    verb: 'take', item: { kind: 'url', name: namedOutputUrl(url, `CasparCG ${slot.channel}-${slot.layer}`) }, slot,
  });
  if (typeof outputUrl === 'string') return act(settings, take(outputUrl));
  const reply = await through(settings, '/act', () => {
    const url = outputUrl();
    return url === null ? null : { action: take(url) };
  });
  return reply?.result ?? null;
}

/**
 * THE OUTPUT URL WITH A NAME ON IT (READY, docs/work-specs/playout-ready/spec.md R5): the output
 * announces `&name=` as what the operator calls it, so the layer the Bridge put on air reads
 * "CasparCG 1-20 not answering (40 s)" rather than an engine string, and a layer played again takes
 * its own place back. The output ignores the parameter for everything else.
 */
export function namedOutputUrl(outputUrl: string, name: string): string {
  return `${outputUrl}${outputUrl.includes('?') ? '&' : '?'}name=${encodeURIComponent(name)}`;
}

/** Out on the output layer is a video-layer STOP, so no item is named: the Bridge refuses an
 *  item without a name, and a real 2.5.0 walk on 2026-09-22 caught exactly that being sent. */
export function takeOutputOff(settings: PlayoutSettings): Promise<PlayoutResult>;
export function takeOutputOff(settings: PlayoutSettings, canSend: () => boolean, verify?: VerifyBeforeAct): Promise<PlayoutResult | null>;
export function takeOutputOff(settings: PlayoutSettings, canSend?: () => boolean, verify?: VerifyBeforeAct): Promise<PlayoutResult | null> {
  const action: PlayoutAction = { verb: 'out', slot: slotOf(settings) };
  return canSend ? act(settings, action, canSend, verify) : act(settings, action);
}

// ---------------------------------------------------------------------------------------------
// vMix output
// ---------------------------------------------------------------------------------------------

const vmixTarget = { adapter: 'vmix' } as const;

/** Read the saved choice at the point where a production may send to an adapter. */
export function currentProductionPlayout(
  showId: string, legacyCasparActivity: boolean, accountCaspar: boolean | null, adapter: 'casparcg' | 'vmix',
) {
  const show = loadShows().find(item => item.id === showId);
  return show && productionPlayoutSystem(show, legacyCasparActivity, accountCaspar) === adapter ? show : null;
}

export function bridgePaired(settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>): boolean {
  return Boolean(settings.agentUrl.trim() && settings.agentToken.trim());
}

export interface VmixConnection {
  /** Undefined when this request could not establish the pairing's advertised capabilities. */
  supported?: boolean;
  keyed: boolean;
  media?: boolean;
  result?: PlayoutResult;
  info?: VmixInfo;
  /** Why vMix could not be reached, when the Bridge named it. */
  setup?: AgentError['setup'];
}

const vmixCapabilityProblem: PlayoutResult = { state: 'bridge', detail: 'NoaCG Bridge did not return a valid playout capability response. Try again.' };
const nonblank = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

type VmixHealth =
  | { kind: 'current'; adapters: AdapterId[]; features: BridgeFeature[] }
  | { kind: 'legacy' | 'failed'; result: PlayoutResult };

async function probeVmix(bridgeUrl: string): Promise<VmixHealth> {
  const call = await callBridge(bridgeUrl, '/health', null, BRIDGE_TIMEOUT_MS, undefined, 'vmix');
  if (!('http' in call)) return { kind: 'failed', result: await unreachableBridge(bridgeUrl, call) };
  if (call.http === 200 && call.bodyKind === 'object') {
    const { body } = call;
    const { ok, v, agent, error, version, adapters, features } = body;
    if (ok === true && error === undefined) {
      // The v1 Caspar agent sent only the discriminator. Other known fields cannot belong to it.
      if (v === 1 && agent === 'noacg-caspar' && hasOnlyPayloadFields(body, ['agent'])) {
        return { kind: 'legacy', result: outdatedBridge(bridgeUrl) };
      }
      if (v === PLAYOUT_V && agent === 'noacg-bridge' && nonblank(version) &&
        hasOnlyPayloadFields(body, ['agent', 'version', 'adapters', 'features']) &&
        Array.isArray(adapters) && adapters.every(adapter => typeof adapter === 'string') &&
        (features === undefined || (Array.isArray(features) && features.every(feature => typeof feature === 'string'))) &&
        (adapters.includes('vmix') || !features?.some(feature => feature === 'vmix-output-key' || feature === 'vmix-media' || feature === 'vmix-player-out-guard' || feature === 'vmix-player-transport-guard' || feature === 'vmix-player-timed'))) {
        return { kind: 'current', adapters, features: features ?? [] };
      }
    }
  }
  return { kind: 'failed', result: vmixCapabilityProblem };
}

interface VmixHealthObservation {
  pairing: string;
  evidence: VmixMediaEvidence;
  request: number;
}

/** Only a strict health reply from a current pairing can establish its media capability. */
async function probeVmixMediaPairing(settings: PlayoutSettings): Promise<VmixHealthObservation> {
  const pairing = vmixPairing(settings);
  const evidence: VmixMediaEvidence = currentVmixMediaPairings.get(pairing) ?? { requested: 0 };
  currentVmixMediaPairings.set(pairing, evidence);
  const request = ++evidence.requested;
  const health = await probeVmix(settings.agentUrl);
  if (currentVmixMediaPairings.get(pairing) === evidence && request > (evidence.latest?.request ?? 0)) {
    evidence.latest = { request, health };
    const contract = health.kind === 'current' && health.adapters.includes('vmix') && health.features.includes('vmix-media')
      ? vmixPlayerReadContract(health.features)
      : undefined;
    if (evidence.playerReading?.contract !== contract) evidence.playerReading = contract ? { contract } : undefined;
  }
  return { pairing, evidence, request };
}

/** A status read can follow newer evidence from its pairing. A send requires its own
 *  observation, and neither can cross a retired entry even if the same pairing returns. */
function currentVmixHealth(observation: VmixHealthObservation, readOnly = false): VmixHealth {
  const { pairing, evidence, request } = observation;
  const latest = evidence.latest;
  if (currentVmixMediaPairings.get(pairing) === evidence && latest && (readOnly || latest.request === request)) {
    return latest.health;
  }
  return { kind: 'failed', result: vmixCapabilityProblem };
}

const whole = (value: unknown, min: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min;

function validVmixInfo(info: VmixInfo | undefined): info is VmixInfo {
  return !!info && typeof info.version === 'string' && VMIX_VERSION.test(info.version) &&
    nonblank(info.edition) && info.overlays === vmixOverlayCount(info.version, info.edition) && whole(info.inputs, 0);
}

function validConnectServers(servers: RememberedServer[] | undefined): boolean {
  return Array.isArray(servers) && servers.every(server => isRememberedServerAddress(server) &&
    (server.studio === undefined || readStudio(server.studio) !== null));
}

function validVmixLinks(linked: VmixStateReply['linked'] | undefined, count: number): boolean {
  return Array.isArray(linked) && linked.every(row => row && nonblank(row.id) &&
    row.output && typeof row.output === 'object' && !Array.isArray(row.output) &&
    (row.output.onOverlay === undefined || (whole(row.output.onOverlay, 1) && row.output.onOverlay <= count)) &&
    Array.isArray(row.live) && row.live.every(nonblank));
}

function validVmixError(route: VmixRoute, http: number, error: AgentError | undefined, loading: boolean, player: boolean): error is AgentError {
  if (!error || typeof error !== 'object' || Array.isArray(error) || !nonblank(error.detail) ||
    (error.raw !== undefined && (error.hop !== 'target' || typeof error.raw !== 'string')) ||
    (error.setup !== undefined && (error.hop !== 'target' || error.code !== 'unreachable' ||
      (error.setup !== 'not-running' && error.setup !== 'not-vmix')))) return false;
  if (error.browserAdded !== undefined && !(error.browserAdded === true && route === '/act' && loading &&
    http === 200 && error.hop === 'target' && error.setup === undefined)) return false;

  if (http === 401 || http === 403) return error.hop === 'agent' && error.code === 'refused';
  if (http === 400) return error.hop === 'agent' && error.code === 'usage';
  if (route === '/studio' || route === '/vmix/choose-folder') {
    return http === 200 && error.hop === 'agent' && ['refused', 'uncertain', 'unreachable'].includes(error.code);
  }
  if (http === 502) return error.hop === 'target' && error.code === 'unreachable';
  if (http !== 200) return false;

  if (error.hop === 'target') {
    return error.code === 'refused' || error.code === 'unreachable' || (route === '/act' && error.code === 'uncertain');
  }
  return error.hop === 'agent' &&
    ((error.code === 'usage' && (route === '/state' || route === '/act')) ||
      (error.code === 'unsupported' && (route === '/act' || route === '/list')) ||
      (error.code === 'uncertain' && route === '/list') ||
      (player && route === '/act' && (error.code === 'uncertain' || error.code === 'unreachable')));
}

function vmixOverlayRows(overlays: VmixOverlayState[] | undefined, info: VmixInfo, loadProblem?: string, playerState = false) {
  const count = info.overlays;
  if (!Array.isArray(overlays) || overlays.length !== count) return;
  const diagnostic = overlays.every(row => row?.ownsOutput === undefined) && nonblank(loadProblem);
  const channels = new Set<number>();
  const inputs = new Map<string, { input: VmixInput; ownsOutput?: boolean }>();
  const positions = new Map<number, string>();
  let ownedKey: string | undefined;
  const rows: VmixOverlayState[] = [];
  for (const row of overlays) {
    if (!row || !whole(row.overlay, 1) || row.overlay > count || channels.has(row.overlay) ||
      (playerState ? row.ownsOutput !== undefined : !diagnostic && typeof row.ownsOutput !== 'boolean')) return;
    channels.add(row.overlay);
    const input = row.input;
    if (input === undefined) {
      if (row.ownsOutput) return;
      rows.push(row);
      continue;
    }
    if (!input || typeof input.key !== 'string' || !VMIX_INPUT_KEY.test(input.key) ||
      !whole(input.number, 1) || typeof input.title !== 'string' || !nonblank(input.type) ||
      (row.ownsOutput && input.type !== 'Browser')) return;
    const key = input.key.toLowerCase();
    const prior = inputs.get(key);
    const position = positions.get(input.number);
    if ((prior && (prior.input.number !== input.number || prior.input.title !== input.title ||
      prior.input.type !== input.type || prior.ownsOutput !== row.ownsOutput)) ||
      (position && position !== key)) return;
    if (row.ownsOutput) {
      if (ownedKey && ownedKey !== key) return;
      ownedKey = key;
    }
    inputs.set(key, { input, ownsOutput: row.ownsOutput });
    positions.set(input.number, key);
    rows.push({ ...row, input: { ...input, key } });
  }
  if (inputs.size > info.inputs) return;
  return { overlays: diagnostic ? undefined : rows, loadProblem };
}

const vmixReplyFields = {
  '/status': ['version', 'raw', 'capabilities', 'vmix'],
  '/connect': ['version', 'raw', 'capabilities', 'vmix', 'servers'],
  '/state': ['vmix', 'session', 'observedAt', 'linked', 'overlays', 'players', 'loadProblem'],
  '/act': ['raw', 'generation', 'session', 'warning', 'instance'],
  '/list': ['items'],
  '/studio': ['mediaFolder'],
  '/vmix/choose-folder': ['mediaFolder', 'cancelled'],
} as const satisfies Record<string, readonly BridgePayloadField[]>;

type VmixRoute = keyof typeof vmixReplyFields;
type VmixActionResult = PlayoutResult & { browserAdded?: true };

/** vMix output controls depend on an observed result, so validate this adapter's wire replies. */
function readVmixReply(
  settings: PlayoutSettings, call: Call, route: VmixRoute, loading = false, player = false,
): PlayoutReply & { result: VmixActionResult; folderUncertain?: true } {
  const choosingFolder = route === '/vmix/choose-folder';
  const unknownAction = player
    ? 'The vMix action result is unknown. Check the player before trying again.'
    : 'The vMix action result is unknown. Check the overlay before trying again.';
  if (!('http' in call)) {
    const { result } = readReply(settings, call, 'vMix');
    if (route === '/act') return { result: { ...result, detail: `${result.detail} ${unknownAction}`, unknownAction: true } };
    return choosingFolder ? { result, folderUncertain: true } : { result };
  }
  const { http, body, bodyKind } = call;
  if ((http === 401 || http === 403) && (bodyKind === 'empty' || bodyKind === 'null')) {
    return readReply(settings, call, 'vMix');
  }
  const current = bodyKind === 'object' && body.v === PLAYOUT_V;
  if (current && body.ok === false && hasOnlyPayloadFields(body) && validVmixError(route, http, body.error, loading && !player, player)) {
    const reply = readReply(settings, call, 'vMix');
    if (route !== '/act') {
      return choosingFolder && body.error.code === 'uncertain' ? { ...reply, folderUncertain: true } : reply;
    }
    const result: VmixActionResult = { ...reply.result };
    if (http === 502 || body.error.code === 'uncertain' ||
      (player && body.error.hop === 'agent' && body.error.code === 'unreachable')) result.unknownAction = true;
    if (body.error.browserAdded) result.browserAdded = true;
    return { ...reply, result };
  }
  if (current && http === 200 && body.ok === true && body.error === undefined &&
    hasOnlyPayloadFields(body, vmixReplyFields[route])) {
    if (route === '/act') {
      if (nonblank(body.raw) && whole(body.generation, 0) && nonblank(body.session) &&
        (body.warning === undefined || typeof body.warning === 'string') &&
        (body.instance === undefined || (nonblank(body.instance) && (!player || body.instance.startsWith(body.session + '.')))) &&
        (!player || !loading || body.instance !== undefined)) return readReply(settings, call, 'vMix');
    } else if (route === '/list') {
      if (Array.isArray(body.items)) return readReply(settings, call, 'vMix');
    } else if (route === '/studio' || route === '/vmix/choose-folder') {
      if (nonblank(body.mediaFolder) && (body.cancelled === undefined || body.cancelled === true)) return readReply(settings, call, 'vMix');
    } else if (route === '/state') {
      if (validVmixInfo(body.vmix) && nonblank(body.session) && whole(body.observedAt, 0) &&
        validVmixLinks(body.linked, body.vmix.overlays) && (body.loadProblem === undefined || nonblank(body.loadProblem))) {
        const rows = vmixOverlayRows(body.overlays, body.vmix, body.loadProblem, player);
        if (rows) return readReply(settings, { ...call, body: { ...body, ...rows } }, 'vMix');
      }
    } else if (validVmixInfo(body.vmix) && body.version === body.vmix.version && nonblank(body.raw) &&
      Array.isArray(body.capabilities) && body.capabilities.every(capability => typeof capability === 'string') &&
      (route !== '/connect' || validConnectServers(body.servers))) {
      return readReply(settings, call, 'vMix');
    }
  }
  if (route === '/act') return { result: { state: 'bridge', detail: unknownAction, unknownAction: true } };
  return {
    result: { state: 'bridge', detail: 'NoaCG Bridge did not return a valid vMix reading. Try again.' },
    ...(choosingFolder ? { folderUncertain: true } : {}),
  };
}

export async function testVmix(settings: PlayoutSettings, reconnect = false): Promise<VmixConnection> {
  if (!bridgePaired(settings)) return { supported: false, keyed: false };
  const observation = await probeVmixMediaPairing(settings);
  let health = currentVmixHealth(observation, !reconnect);
  if (health.kind === 'current' && health.adapters.includes('vmix')) {
    const route = reconnect ? '/connect' : '/status';
    const call = await callBridge(settings.agentUrl, route, { target: vmixTarget }, ACT_TIMEOUT_MS, settings.agentToken, 'vmix');
    health = currentVmixHealth(observation, !reconnect);
    if (health.kind === 'current' && health.adapters.includes('vmix')) {
      const { features } = health;
      const { result, body } = readVmixReply(settings, call, route);
      return {
        supported: true, keyed: features.includes('vmix-output-key'), media: features.includes('vmix-media'),
        result: { ...result, features }, info: result.state === 'ok' ? body?.vmix : undefined, setup: body?.error?.setup,
      };
    }
  }
  return health.kind === 'current' ? { supported: false, keyed: false }
    : { ...(health.kind === 'legacy' ? { supported: false } : {}), keyed: false, result: health.result };
}

export async function readVmixOverlays(settings: PlayoutSettings, outputUrl: string): Promise<{
  result: PlayoutResult; info?: VmixInfo; overlays?: VmixOverlayState[]; loadProblem?: string;
}> {
  const call = await callBridge(
    settings.agentUrl, '/state', { target: vmixTarget, outputUrl }, ACT_TIMEOUT_MS, settings.agentToken, 'vmix',
  );
  const { result, body } = readVmixReply(settings, call, '/state');
  if (result.state !== 'ok') return { result };
  return { result, info: body?.vmix, overlays: body?.overlays, loadProblem: body?.loadProblem };
}

function vmixRelativeFile(value: unknown): value is string {
  return typeof value === 'string' && value.split('/').every(part => !!part && !/[<>:"\\|?*\p{Cc}\p{Cs}]/u.test(part) && !/[. ]$/.test(part));
}

const vmixIdentityPart = /^[a-z0-9._-]{1,128}$/i;
const vmixInstance = (value: unknown, session: string): value is string =>
  typeof value === 'string' && vmixIdentityPart.test(value) && value.startsWith(session + '.') && value.length > session.length + 1;

/** The files a sequence plays after the one on air: each a clip or audio file of this player, with
 *  the length the clock counts. */
function validVmixSequence(sequence: SlotState['sequence'] | null, player: VmixPlayer): boolean {
  if (!sequence || (sequence.loop !== undefined && sequence.loop !== true) || !Array.isArray(sequence.next)) return false;
  return sequence.next.length > 0 && sequence.next.every(entry => {
    if (!entry || entry.item?.kind !== 'media' || !vmixRelativeFile(entry.item.name)) return false;
    const kind = vmixMediaKind(entry.item.name);
    return !!kind && kind !== 'still' && (kind === 'audio') === (player === 'audio') &&
      (entry.cueId === undefined || (nonblank(entry.cueId) && entry.cueId.length <= 200)) &&
      Number.isFinite(entry.media?.seconds) && entry.media.seconds > 0;
  });
}

function validVmixPlayerReading(row: SlotState, session: string, contract: VmixPlayerReadContract): boolean {
  if (!row || (row.player !== 'clips' && row.player !== 'audio') || row.layer !== 0 ||
    !whole(row.generation, 0) || typeof row.paused !== 'boolean' || typeof row.loop !== 'boolean' ||
    row.arriving !== undefined || row.queued !== undefined || row.transition !== undefined) return false;
  if (row.playerCompleted !== undefined && (row.playerCompleted !== true || row.paused)) return false;
  if (row.playerLeaving !== undefined && (row.playerLeaving !== true || contract !== 'timed' || row.instance === undefined)) return false;
  if (row.producer === 'empty' || row.producer === 'other') {
    const occupied = row.producer === 'other';
    const confirmed = row.playerOccupied === occupied && !row.paused && !row.loop;
    return (confirmed || (contract === 'staged' && row.playerOccupied === undefined)) &&
      row.file === undefined && row.segment === undefined && row.position === undefined &&
      row.instance === undefined && row.cueId === undefined && row.playerSource === undefined && row.playerCompleted === undefined && row.sequence === undefined;
  }
  if (row.playerOccupied !== undefined || !vmixRelativeFile(row.file)) return false;
  const kind = vmixMediaKind(row.file);
  if (!kind || row.producer !== (kind === 'still' ? 'still' : 'video') ||
    row.player !== (kind === 'audio' ? 'audio' : 'clips') ||
    !row.segment || !Number.isFinite(row.segment.start) || row.segment.start < 0 || !Number.isFinite(row.segment.length) || row.segment.length < 0 ||
    row.position === undefined || !Number.isFinite(row.position) || row.position < 0 || row.position > row.segment.length) return false;
  // Only a take this Bridge trimmed starts inside its file.
  if (row.segment.start > 0 && (contract !== 'timed' || kind === 'still' || row.instance === undefined)) return false;
  if (row.instance === undefined) return row.cueId === undefined && row.playerSource === undefined && row.sequence === undefined;
  if (row.sequence !== undefined && (contract !== 'timed' || !validVmixSequence(row.sequence, row.player))) return false;
  return row.generation > 0 && vmixInstance(row.instance, session) &&
    (row.cueId === undefined || (nonblank(row.cueId) && row.cueId.length <= 200)) &&
    (row.playerSource === undefined ? contract === 'staged' : vmixRelativeFile(row.playerSource) && vmixMediaKind(row.playerSource) === kind);
}

export type VmixPlayerReading = Pick<VmixStateReply, 'session' | 'observedAt'> & {
  players: SlotState[];
  current: () => boolean;
};

/** The paired player's /state has no output URL or overlay ownership. */
export async function readVmixPlayers(
  settings: PlayoutSettings, contract: VmixPlayerReadContract,
): Promise<{ result: PlayoutResult; reply?: VmixPlayerReading }> {
  const pairing = vmixPairing(settings);
  const evidence = currentVmixMediaPairings.get(pairing);
  const lease = evidence?.playerReading;
  const current = () => lease?.contract === contract && currentVmixMediaPairings.get(pairing) === evidence
    && evidence?.playerReading === lease;
  if (!current()) return { result: vmixCapabilityProblem };
  const call = await callBridge(settings.agentUrl, '/state', { target: vmixTarget }, STATE_TIMEOUT_MS, settings.agentToken, 'vmix');
  if (!current()) return { result: vmixCapabilityProblem };
  const { result, body } = readVmixReply(settings, call, '/state', false, true);
  if (result.state !== 'ok' || !body) return { result };
  const { players, session, observedAt } = body;
  if (!Array.isArray(players) || players.length !== 2 || !session || observedAt === undefined ||
    !vmixIdentityPart.test(session) || body.loadProblem !== undefined ||
    !players.every(row => validVmixPlayerReading(row, session, contract)) || players[0].player === players[1].player ||
    (players[0].instance !== undefined && players[0].instance === players[1].instance)) {
    return { result: { state: 'bridge', detail: 'NoaCG Bridge did not return a valid vMix player reading. Try again.' } };
  }
  // Older media builds used "other" for unreadable inputs and could echo a leftover input
  // setting on a conclusively empty list. Neither setting means anything about playback.
  const readings = players.filter(row => row.producer !== 'other' || row.playerOccupied)
    .map(row => row.producer === 'empty' && (row.paused || row.loop) ? { ...row, paused: false, loop: false } : row);
  return { result, reply: { session, observedAt, players: readings, current } };
}

export async function actVmix(
  settings: PlayoutSettings, currentAction: () => PlayoutAction | null,
): Promise<VmixActionResult | null> {
  const health = await probeVmix(settings.agentUrl);
  const action = currentAction();
  if (!action) return null;
  if (health.kind !== 'current') return health.result;
  if (!health.adapters.includes('vmix') || !health.features.includes('vmix-output-key')) {
    return { state: 'outdated', detail: 'Update NoaCG Bridge to load or unload an output in vMix.' };
  }
  const loading = action.verb === 'take';
  const call = await callBridge(
    settings.agentUrl, '/act', { target: vmixTarget, action }, ACT_TIMEOUT_MS, VMIX_OUTPUT_TOKEN_PREFIX + settings.agentToken, 'vmix',
  );
  return readVmixReply(settings, call, '/act', loading).result;
}

const VMIX_MEDIA_FOLDER_CHANGED = 'noacg-vmix-media-folder';
const mediaFolderListeners = new Set<() => void>();
let mediaFolderChannel: BroadcastChannel | undefined;
let mediaFolderRevision = 0;

export const vmixMediaFolderRevision = () => mediaFolderRevision;

function signalVmixMediaFolderChange(): void {
  mediaFolderRevision += 1;
  for (const listener of mediaFolderListeners) listener();
}

function mediaBridgeUrl(settings: Pick<PlayoutSettings, 'agentUrl'>): string {
  return settings.agentUrl.replace(/\/+$/, '');
}

export function watchVmixMediaFolder(onChange: () => void): () => void {
  mediaFolderListeners.add(onChange);
  if (!mediaFolderChannel && typeof BroadcastChannel === 'function') {
    mediaFolderChannel = new BroadcastChannel(pageName(VMIX_MEDIA_FOLDER_CHANGED));
    mediaFolderChannel.onmessage = ({ data }) => {
      if (data === mediaBridgeUrl(loadPlayoutSettings())) {
        signalVmixMediaFolderChange();
      }
    };
  }
  return () => {
    mediaFolderListeners.delete(onChange);
    if (!mediaFolderListeners.size) {
      mediaFolderChannel?.close();
      mediaFolderChannel = undefined;
    }
  };
}

function announceVmixMediaFolder(settings: PlayoutSettings): void {
  if (mediaBridgeUrl(settings) === mediaBridgeUrl(loadPlayoutSettings())) signalVmixMediaFolderChange();
  if (typeof BroadcastChannel !== 'function') return;
  const channel = mediaFolderChannel ?? new BroadcastChannel(pageName(VMIX_MEDIA_FOLDER_CHANGED));
  channel.postMessage(mediaBridgeUrl(settings));
  if (channel !== mediaFolderChannel) channel.close();
}

/** The media capability belongs to the paired Bridge. Listing and folder setup need no mixer. */
async function vmixMediaRoute(settings: PlayoutSettings, route: '/list' | '/studio' | '/vmix/choose-folder', fields: RequestFields = {}) {
  const call = await callBridge(settings.agentUrl, route, { target: vmixTarget, ...fields },
    route === '/vmix/choose-folder' ? undefined : LIST_TIMEOUT_MS, settings.agentToken, 'vmix');
  return readVmixReply(settings, call, route);
}

export async function listVmixMedia(settings: PlayoutSettings, path = ''): Promise<{ result: PlayoutResult; items?: ListItem[] }> {
  const { result, body } = await vmixMediaRoute(settings, '/list', { kind: 'media', ...(path ? { path } : {}) });
  if (!body?.items || result.state !== 'ok') return { result };
  const prefix = path ? path + '/' : '';
  const valid = body.items.every(item => {
    if (!item || typeof item.name !== 'string' || !item.name.startsWith(prefix)) return false;
    const leaf = item.name.slice(prefix.length);
    return !!leaf && leaf !== '.' && leaf !== '..' && !/[/\\:*?"<>|]/.test(leaf) &&
      ['folder', 'movie', 'still', 'audio'].includes(item.kind) &&
      (item.frames === undefined && item.fps === undefined || whole(item.frames, 0) && whole(item.fps, 1));
  });
  return valid ? { result, items: body.items } : { result: { state: 'bridge', detail: 'NoaCG Bridge did not return a valid vMix media list. Try again.' } };
}

export async function vmixMediaFolder(settings: PlayoutSettings, choose = false): Promise<{
  result: PlayoutResult; folder?: string; cancelled?: true;
}> {
  if (choose && vmixPairing(settings) !== vmixPairing(loadPlayoutSettings())) {
    return { result: { state: 'config', detail: 'The Bridge pairing changed. Choose the folder again in Playout Settings.' } };
  }
  const { result, body, folderUncertain } = await vmixMediaRoute(settings, choose ? '/vmix/choose-folder' : '/studio');
  const folderMayHaveChanged = choose && (folderUncertain || (result.state === 'ok' && !body?.cancelled));
  if (typeof window !== 'undefined' && folderMayHaveChanged) announceVmixMediaFolder(settings);
  if (result.state !== 'ok') return { result };
  return { result, folder: body?.mediaFolder, cancelled: body?.cancelled };
}

/** A Take, or a sequence whose first file plays as one: its reply names the new playback. */
const startsPlayback = (action: PlayoutAction) => action.verb === 'take' || action.verb === 'sequence';

function validVmixTransportSuccess(result: PlayoutResult, action: PlayoutAction): boolean {
  const { session, generation, instance } = result;
  if (!session || !vmixIdentityPart.test(session) || !whole(generation, 1)) return false;
  if (startsPlayback(action)) return vmixInstance(instance, session);
  const expected = 'expectedPlayerInstance' in action ? action.expectedPlayerInstance : undefined;
  // A faded Out answers as the fade starts, while its clip still plays.
  const fading = action.verb === 'out' && action.fadeOut !== undefined && instance === expected;
  return vmixInstance(expected, session) && (action.verb === 'out' ? instance === undefined || fading : instance === expected);
}

/** A player uses the paired token and rechecks dispatch after any capability probe. */
export async function actVmixMedia(
  settings: PlayoutSettings, action: PlayoutAction, canSend: () => boolean, guardedTransport = false,
): Promise<PlayoutResult | null> {
  if (!canSend()) return null;
  const pairing = vmixPairing(settings);
  const previous = currentVmixMediaPairings.get(pairing)?.latest?.health;
  const known = previous?.kind === 'current' && previous.features.includes('vmix-media');
  if (!known) {
    const observation = await probeVmixMediaPairing(settings);
    if (!canSend()) return null;
    const health = currentVmixHealth(observation);
    if (health.kind !== 'current') return health.result;
    if (!health.features.includes('vmix-media')) {
      return { state: 'outdated', detail: 'Update NoaCG Bridge to play vMix media.' };
    }
  }
  if (action.slot.adapter !== 'vmix' || !('player' in action.slot)) {
    return { state: 'config', detail: 'This cue has no vMix player.' };
  }
  const evidence = currentVmixMediaPairings.get(pairing);
  const health = evidence?.latest?.health;
  if (health?.kind !== 'current' || !health.features.includes('vmix-media')) return vmixCapabilityProblem;
  const guarded = 'expectedPlayerInstance' in action && action.expectedPlayerInstance !== undefined;
  const transport = guardedTransport && (action.verb === 'out' || action.verb === 'pause' || action.verb === 'resume');
  if (transport && !guarded) return { state: 'config', detail: 'This cue has no confirmed vMix playback instance.' };
  const guardedOut = guarded && action.verb === 'out' && !transport;
  const timed = vmixPlayerReadContract(health.features) === 'timed';
  const ending = action.verb === 'ending';
  if (ending && !guarded) return { state: 'config', detail: 'This cue has no confirmed vMix playback instance.' };
  if (ending && !timed) return { state: 'outdated', detail: 'Update NoaCG Bridge to change how a playing vMix clip ends.' };
  if ((transport && !health.features.includes('vmix-player-transport-guard')) ||
    (guardedOut && !health.features.includes('vmix-player-out-guard'))) {
    return { state: 'outdated', detail: 'Update NoaCG Bridge to safely control the vMix player.' };
  }
  if (!canSend()) return null;
  // A Bridge that lost this capability since health rejects the distinct wire verb outright.
  // One that cannot fade a player gets the cut: an Out always takes the clip off.
  const sent = action.verb === 'out' && !(timed && transport) ? { ...action, fadeOut: undefined } : action;
  const request = transport || ending ? { ...sent, verb: action.verb + '-player-held' }
    : guardedOut ? { ...sent, verb: 'out-player-instance' } : sent;
  const call = await counted(() => callBridge(
    settings.agentUrl, '/act', { target: vmixTarget, action: request }, ACT_TIMEOUT_MS, settings.agentToken, 'vmix',
  ));
  const { result: reply } = readVmixReply(settings, call, '/act', startsPlayback(action), true);
  const inconsistent = (transport || ending || (guardedTransport && startsPlayback(action)))
    && reply.state === 'ok' && !validVmixTransportSuccess(reply, action);
  const result: VmixActionResult = inconsistent
    ? { state: 'bridge', detail: 'The vMix action result is unknown. Check the player before trying again.', unknownAction: true }
    : reply;
  // vMix can refuse cleanup after the requested clip has started. A failed dispatched action
  // cannot authorize transport on the previous cue without a fresh accepted Take.
  // A refused ending leaves the same clip playing, whatever the reason.
  const refusedBeforeDispatch = 'http' in call && (ending || call.http === 401 || call.http === 403) && !result.unknownAction && !result.uncertain;
  if (result.state !== 'ok' && !refusedBeforeDispatch) {
    if (currentVmixMediaPairings.get(pairing) === evidence) currentVmixMediaPairings.delete(pairing);
    if (known && !('http' in call) && canSend()) {
      const diagnosis = await probeVmix(settings.agentUrl);
      if (diagnosis.kind !== 'current') {
        return { ...result, ...diagnosis.result, detail: `${diagnosis.result.detail} ${result.detail}`, playerUncertain: true };
      }
    }
    return { ...result, playerUncertain: true };
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// OBS on this computer (docs/work-specs/bridge-obs-adapter)
// ---------------------------------------------------------------------------------------------
//
// OBS needs no host, port or password here: the Bridge reads them from OBS's own settings. The page
// asks only whether OBS answers (/status, or /connect on a press, which also clears the Bridge's
// "kicked" latch), what a scene holds (/state), and sends Put on air and Take off (/act). Nothing
// here sends an /act by itself, and an /act with no clear answer is never sent again.

export interface ObsConnection {
  /** The paired Bridge has the OBS adapter. False: nothing about OBS is offered. */
  supported: boolean;
  result?: PlayoutResult;
  info?: ObsInfo;
  /** Why OBS could not be reached, when the Bridge named it (the spec's setup table). */
  setup?: ObsSetupState;
}

/** One browser source of the configured scene, as the production panel shows it. */
export interface ObsSceneReading {
  onProgram: boolean;
  slot?: ObsSlotState;
}

/** One reading for the production output's OBS row (./obsOutput.ts). */
export interface ObsOutputReply {
  result: PlayoutResult;
  reading?: ObsSceneReading;
  /** NoaCG Bridge is not running. */
  noBridge?: true;
}

const OBS_SETUP_STATES: readonly ObsSetupState[] = ['not-found', 'server-off', 'not-running', 'not-obs', 'password', 'old', 'kicked'];

const obsReplyFields = {
  '/status': ['version', 'raw', 'capabilities', 'obs'],
  '/connect': ['version', 'raw', 'capabilities', 'obs', 'servers'],
  '/state': ['scene', 'session', 'link', 'observedAt', 'onProgram', 'onPreview', 'slots'],
  '/act': ['raw', 'generation', 'session', 'instance', 'warning'],
} satisfies Record<string, BridgePayloadField[]>;
type ObsRoute = keyof typeof obsReplyFields;

function validObsInfo(info: ObsInfo | undefined): info is ObsInfo {
  return !!info && typeof info === 'object' && !!info.canvas && whole(info.canvas.width, 1) && whole(info.canvas.height, 1) &&
    obsName(info.programScene) && (info.previewScene === undefined || obsName(info.previewScene)) &&
    Array.isArray(info.scenes) && info.scenes.every(obsName) && info.scenes.includes(info.programScene);
}

function validObsSlot(row: ObsSlotState): boolean {
  return !!row && typeof row === 'object' && obsName(row.source) && typeof row.shown === 'boolean' &&
    (row.producer === 'html' || row.producer === 'empty') && typeof row.page === 'string' && whole(row.generation, 0) &&
    (row.instance === undefined || nonblank(row.instance)) && (row.cueId === undefined || nonblank(row.cueId));
}

/** An OBS reply, checked field by field: only a whole, expected reply says Connected or On air. */
function readObsReply(settings: PlayoutSettings, call: Call, route: ObsRoute): PlayoutReply & { setup?: ObsSetupState; missing?: true } {
  if (!('http' in call)) {
    const { result } = readReply(settings, call, 'NoaCG Bridge');
    if (route !== '/act') return { result };
    return { result: { state: 'bridge', detail: 'NoaCG Bridge did not answer in time. Look at OBS before trying again.', uncertain: true } };
  }
  const { http, body, bodyKind } = call;
  if (http === 401 || http === 403) return readReply(settings, call);
  if (bodyKind === 'object' && body.v === PLAYOUT_V && body.ok === false && hasOnlyPayloadFields(body) && body.error &&
    (body.error.hop === 'agent' || body.error.hop === 'target') && nonblank(body.error.detail) &&
    (body.error.setup === undefined || OBS_SETUP_STATES.includes(body.error.setup as ObsSetupState))) {
    const reply = readReply(settings, call);
    if (body.error.setup) return { ...reply, setup: body.error.setup as ObsSetupState };
    // The scene (or, for a verb, the source) is not in OBS.
    return body.error.hop === 'target' && body.error.code === 'not-found' ? { ...reply, missing: true } : reply;
  }
  if (bodyKind === 'object' && body.v === PLAYOUT_V && http === 200 && body.ok === true && body.error === undefined &&
    hasOnlyPayloadFields(body, obsReplyFields[route])) {
    if (route === '/act') {
      if (nonblank(body.raw) && whole(body.generation, 0) && nonblank(body.session)) return readReply(settings, call);
    } else if (route === '/state') {
      const slots = body.slots as unknown as ObsSlotState[] | undefined;
      if (obsName(body.scene) && nonblank(body.session) && typeof body.onProgram === 'boolean' && typeof body.onPreview === 'boolean' &&
        Array.isArray(slots) && slots.every(validObsSlot)) return readReply(settings, call);
    } else if (validObsInfo(body.obs) && nonblank(body.version) && nonblank(body.raw) &&
      (route !== '/connect' || body.servers === undefined || validConnectServers(body.servers))) {
      return readReply(settings, call);
    }
  }
  if (route === '/act') return { result: { state: 'bridge', detail: 'NoaCG Bridge gave no clear answer. Look at OBS before trying again.', uncertain: true } };
  return { result: { state: 'bridge', detail: 'NoaCG Bridge did not return a valid OBS reading. Try again.' } };
}

/** What the paired Bridge can do, as it says on `/health`; null when it did not say. */
export async function bridgeOffer(settings: PlayoutSettings): Promise<BridgeOffer | null> {
  if (!bridgePaired(settings)) return null;
  const call = await callBridge(settings.agentUrl, '/health', null, BRIDGE_TIMEOUT_MS);
  if (!('http' in call) || call.bodyKind !== 'object') return null;
  const { agent, v, adapters, features } = call.body;
  if (agent !== 'noacg-bridge' || typeof v !== 'number' || v < MIN_PLAYOUT_V) return null;
  return { adapters: Array.isArray(adapters) ? adapters : [], features: Array.isArray(features) ? features : [] };
}

/** A newer version of the paired Bridge (issue #5168): what it knows, its Update button and its switch. Null when it
 *  cannot get one by itself, or does not answer. */
export async function bridgeUpdate(settings: PlayoutSettings, request: BridgeUpdateRequest = { do: 'look' }): Promise<BridgeUpdateWire | null> {
  if (!(await bridgeOffer(settings))?.features.includes('update')) return null;
  const call = await callBridge(settings.agentUrl, '/update', { ...request }, BRIDGE_TIMEOUT_MS, settings.agentToken);
  return 'http' in call && call.bodyKind === 'object' && call.body.ok === true ? (call.body.update ?? null) : null;
}

/** Whether this paired Bridge has the OBS adapter (`/health` lists it). */
async function obsHealth(bridgeUrl: string): Promise<{ obs: boolean } | { result: PlayoutResult }> {
  const call = await callBridge(bridgeUrl, '/health', null, BRIDGE_TIMEOUT_MS, undefined, 'obs');
  if ('http' in call && call.bodyKind === 'object') {
    const { agent, v, adapters } = call.body;
    if (agent === 'noacg-bridge' && typeof v === 'number' && v >= MIN_PLAYOUT_V) {
      return { obs: Array.isArray(adapters) && adapters.includes('obs') };
    }
  }
  const { unreachable } = await probeHealth(bridgeUrl);
  return { result: unreachable ?? { state: 'bridge', detail: 'NoaCG Bridge did not answer. Try again.' } };
}

/** Is OBS there? `/status`, or `/connect` on a press (Connect, Try again), which also clears the
 *  Bridge's 4011 latch. Connecting is obs-websocket's handshake and three reads: nothing airs. */
export async function connectObs(settings: PlayoutSettings, press = false): Promise<ObsConnection> {
  if (!bridgePaired(settings)) return { supported: false };
  const health = await obsHealth(settings.agentUrl);
  if ('result' in health) return { supported: false, result: health.result };
  if (!health.obs) return { supported: false };
  const route = press ? '/connect' : '/status';
  const call = await callBridge(settings.agentUrl, route, { target: obsTarget }, ACT_TIMEOUT_MS, settings.agentToken, 'obs');
  const { result, body, setup } = readObsReply(settings, call, route);
  return { supported: true, result, ...(result.state === 'ok' && body?.obs ? { info: body.obs } : {}), ...(setup ? { setup } : {}) };
}

/** OBS answered for this pairing: keep it as a playout target with its program scene, unless the
 *  studio already chose one. A reply for a pairing that has since changed saves nothing. */
export function rememberObs(asked: PlayoutSettings, info: ObsInfo): void {
  const now = loadPlayoutSettings();
  // A saved target is the operator's: a scene OBS no longer lists (renamed, deleted, another scene
  // collection) is reported where it is shown and never replaced here, so Put on air never goes
  // to a scene nobody chose.
  if (vmixPairing(now) !== vmixPairing(asked) || now.obs) return;
  savePlayoutSettings({ obs: { scene: info.programScene } });
}

/** A paired Bridge without the OBS adapter: an OBS set up for an earlier pairing is not this one's. */
export function forgetObs(asked: PlayoutSettings): void {
  const now = loadPlayoutSettings();
  if (vmixPairing(now) === vmixPairing(asked) && now.obs) savePlayoutSettings({ obs: undefined });
}

/** The production's browser source in OBS: the studio's name for it, else `NoaCG <output slug>`. */
export function obsSourceName(settings: PlayoutSettings, outputSlug: string): string {
  return settings.obs?.source ?? `NoaCG ${outputSlug}`.slice(0, OBS_NAME_MAX);
}

/** One OBS scene as the Bridge reads it (`/state`), or why it could not be read. */
async function readObsState(settings: PlayoutSettings, scene: string): Promise<{ result: PlayoutResult; reply?: ObsStateReply; gone?: boolean; noConnection: boolean }> {
  const call = await callBridge(settings.agentUrl, '/state', { target: obsTarget, scene }, STATE_TIMEOUT_MS * 2, settings.agentToken, 'obs');
  const { result, body, setup, missing } = readObsReply(settings, call, '/state');
  return { result, ...(result.state === 'ok' && body ? { reply: body as unknown as ObsStateReply } : {}), gone: missing || setup === 'not-running', noConnection: 'networkError' in call };
}

/** What the configured scene holds, and where `source` is in it. With no connection, `/health` tells a
 *  Bridge that is not running (`noBridge`) from one that refuses this site, which looks the same here. One
 *  that connects and says nothing is not asked again: the row says so at once. */
export async function readObsScene(settings: PlayoutSettings, scene: string, source: string): Promise<ObsOutputReply> {
  const { result, reply, noConnection } = await readObsState(settings, scene);
  if (noConnection) {
    const { unreachable, absent } = await probeHealth(settings.agentUrl, STATE_TIMEOUT_MS * 2);
    if (absent) return { result, noBridge: true };
    return { result: unreachable?.state === 'permission' ? unreachable : result };
  }
  return { result, ...(reply ? { reading: { onProgram: reply.onProgram, slot: reply.slots.find(row => row.source === source) } } : {}) };
}

/** One scene for the rundown's OBS cues (./obsTally.ts): its reading, or that OBS is closed or
 *  has no such scene. Any other failure says nothing about what OBS shows. */
export async function readObsCues(settings: PlayoutSettings, scene: string): Promise<{ result: PlayoutResult; reply?: ObsSceneAnswer }> {
  const { result, reply, gone } = await readObsState(settings, scene);
  if (reply) return reply.scene === scene ? { result, reply } : { result };
  return { result, ...(gone ? { reply: { scene, gone: true as const } } : {}) };
}

/** Put on air (a take of the output URL) or Take off (an out), once. */
export async function actObs(settings: PlayoutSettings, slot: ObsSlot, verb: 'take' | 'out', url: string): Promise<PlayoutResult> {
  const action = verb === 'take' ? { verb, slot, item: { kind: 'url', name: url } } : { verb, slot };
  const answered = noteSendStarted();
  try {
    const call = await callBridge(settings.agentUrl, '/act', { target: obsTarget, action }, ACT_TIMEOUT_MS, settings.agentToken, 'obs');
    return readObsReply(settings, call, '/act').result;
  } finally {
    answered();
  }
}

/** The browser half of control/obsOutput.ts's `io`: this Bridge, this pairing, the page's clock. */
export function obsOutputIo(settings: PlayoutSettings) {
  return {
    read: (scene: string, source: string) => readObsScene(settings, scene, source),
    now: () => Date.now(),
    act: (slot: ObsSlot, verb: 'take' | 'out', url: string) => actObs(settings, slot, verb, url),
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  };
}

/** One NoaCG graphic already in OBS (From OBS... in the item picker): the graphic's own name,
 *  which a take sends, and the browser source that shows it in the studio's OBS scene. */
export interface ObsGraphic {
  graphic: string;
  source: string;
  /** The scene the source was found in. */
  scene: string;
}

/** The NoaCG graphics in the studio's OBS scene: `/list` (every browser source whose page names a
 *  graphic) kept to the sources `/state` finds in that scene, so a cue is never added for a source
 *  its scene does not hold. The output's own page names no graphic, so it is never listed. */
export async function listObsGraphics(settings: PlayoutSettings): Promise<{ result: PlayoutResult; graphics?: ObsGraphic[] }> {
  const scene = settings.obs?.scene;
  if (!bridgePaired(settings) || !scene) return { result: { state: 'config', detail: 'Set up OBS in Settings > Playout first.' } };
  // Neither read needs the other: both go at once.
  const [call, { result, reply }] = await Promise.all([
    callBridge(settings.agentUrl, '/list', { target: obsTarget, kind: 'template' }, LIST_TIMEOUT_MS, settings.agentToken, 'obs'),
    readObsState(settings, scene),
  ]);
  const listed = readObsList(settings, call);
  if (!listed.items) return { result: listed.result };
  if (!reply) return { result };
  const sources = new Set(reply.slots.map(row => row.source));
  return { result, graphics: listed.items.filter(item => sources.has(item.source)).map(item => ({ ...item, scene })) };
}

/** A `/list` reply for OBS, checked item by item. Kept apart from `readObsReply`, which Put on air
 *  and Take off read. */
function readObsList(settings: PlayoutSettings, call: Call): { result: PlayoutResult; items?: Omit<ObsGraphic, 'scene'>[] } {
  if (!('http' in call) || call.bodyKind !== 'object' || call.body.ok !== true) {
    const { result } = readReply(settings, call, 'NoaCG Bridge');
    return { result: result.state === 'ok' ? { state: 'bridge', detail: 'NoaCG Bridge did not return a valid OBS list. Try again.' } : result };
  }
  const items = call.body.items as unknown;
  if (call.http !== 200 || call.body.v !== PLAYOUT_V || !Array.isArray(items) ||
    !items.every(row => !!row && typeof row === 'object' && obsName(row.name) && obsName(row.label) && row.kind === 'template')) {
    return { result: { state: 'bridge', detail: 'NoaCG Bridge did not return a valid OBS list. Try again.' } };
  }
  return { result: readReply(settings, call).result, items: (items as ListItem[]).map(row => ({ graphic: row.name, source: row.label! })) };
}

/** One verb of an OBS cue (take, update, next, out) on its slot, sent once when `canSend` still
 *  holds; null when it no longer does. An answer that is not clear is never sent again. */
export async function actObsCue(settings: PlayoutSettings, action: PlayoutAction, canSend: () => boolean): Promise<PlayoutResult | null> {
  if (action.slot.adapter !== 'obs') return { state: 'config', detail: 'This cue has no OBS source.' };
  if (!bridgePaired(settings)) return { state: 'config', detail: 'Pair NoaCG Bridge first (Playout settings).' };
  if (!canSend()) return null;
  const answered = noteSendStarted();
  const sent = sentNow(JSON.stringify([settings.agentUrl, obsTarget]));
  try {
    const call = await callBridge(settings.agentUrl, '/act', { target: obsTarget, action }, ACT_TIMEOUT_MS, settings.agentToken, 'obs');
    // No answer may mean it is still working on it, unless the Bridge no longer answers at all:
    // then it is said as not reached, as a CasparCG action is (`throughBridge`).
    if (!('http' in call)) {
      const { unreachable } = await probeHealth(settings.agentUrl);
      if (unreachable) return { ...unreachable, sent };
    }
    return { ...readObsReply(settings, call, '/act').result, sent };
  } finally {
    answered();
  }
}

// ---------------------------------------------------------------------------------------------
// A graphic on the studio's OGraf server (docs/work-specs/bridge-ograf-cues)
// ---------------------------------------------------------------------------------------------

/** What a Bridge that plays OGraf cues lists on `/health`. */
const OGRAF_CUES = 'ograf-cues';
/** A reading: the Bridge gives up on each place after 1.5 s and asks several at once. */
const OGRAF_STATE_TIMEOUT_MS = 4000;

const ografTarget = (baseUrl: string) => ({ adapter: 'ograf', baseUrl }) as const;
const ografUnclear = (detail = 'NoaCG Bridge gave no clear answer. Look at the output before trying again.'): PlayoutResult => ({ state: 'bridge', detail, uncertain: true });
const stepOf = (value: unknown): { step?: number } => (whole(value, 0) ? { step: value } : {});

/** ONE ACTION ON AN OGRAF PLACE, sent once. The Bridge's `/health` is asked first, so a Bridge that is
 *  not there is said as that and a lost answer afterwards is never read as "not sent". Take, Update
 *  and Next need a Bridge that knows OGraf cues; an Out or a clear goes to any. `stopped` is asked last,
 *  right before it goes. */
export async function actOgraf(settings: PlayoutSettings, server: string, action: OgrafAction, stopped: () => string | null = () => null): Promise<PlayoutResult> {
  if (!bridgePaired(settings)) return { state: 'config', detail: 'Pair NoaCG Bridge first (Playout settings).' };
  if (action.slot.adapter !== 'ograf' || !wholeOgrafSlot(action.slot)) return { state: 'config', detail: OGRAF_NO_PLACE };
  const answered = noteSendStarted();
  try {
    const { unreachable, features } = await probeBridge(settings.agentUrl);
    if (unreachable) return unreachable;
    if (action.verb !== 'out' && action.verb !== 'clear' && !(features as string[]).includes(OGRAF_CUES)) {
      return { state: 'outdated', detail: 'Update NoaCG Bridge to play graphics on an OGraf server.' };
    }
    const why = stopped();
    if (why) return { state: 'config', detail: why };
    const call = await callBridge(settings.agentUrl, '/act', { target: ografTarget(server), action }, ACT_TIMEOUT_MS, settings.agentToken);
    if (!('http' in call)) return ografUnclear('NoaCG Bridge did not answer in time. Look at the output before trying again.');
    if (call.http === 401 || call.http === 403) return readReply(settings, call).result;
    if (call.bodyKind !== 'object') return ografUnclear();
    const { body } = call;
    if (body.ok === true) return { ...readReply(settings, call).result, ograf: { ...stepOf(body.step), ...(body.ended === true ? { ended: true as const } : {}) } };
    const error = body.error as (AgentError & { cleared?: unknown; loaded?: unknown }) | undefined;
    if (body.ok !== false || !error || typeof error.detail !== 'string') return ografUnclear();
    return {
      ...readReply(settings, call).result,
      ...(error.code === 'uncertain' ? { uncertain: true as const } : {}),
      ...(typeof body.session === 'string' ? { session: body.session } : {}),
      ...(typeof body.instance === 'string' ? { instance: body.instance } : {}),
      ograf: {
        ...(error.cleared === true ? { cleared: true as const } : {}),
        ...(error.loaded === true ? { loaded: true as const } : {}),
        // The Bridge says `cleared` of every failure after the clear, and stops at the first.
        ...(action.verb === 'take' && error.hop === 'target' && error.code === 'uncertain' && error.cleared !== true ? { unloaded: true as const } : {}),
        ...(error.hop === 'target' && error.code === 'not-found' ? { notFound: true as const } : {}),
      },
    };
  } finally {
    answered();
  }
}

const isRenderTarget = (value: unknown): value is OgrafSlot['renderTarget'] => !!value && typeof value === 'object' && !Array.isArray(value);

/** One row of an OGraf `/state`, or null when it is not one. */
function readOgrafRow(value: unknown): OgrafPlaceRow | null {
  const row = (value ?? {}) as Record<string, unknown>;
  const slot = row.slot as OgrafSlot | undefined;
  if (!slot || slot.adapter !== 'ograf' || !nonblank(slot.rendererId) || !isRenderTarget(slot.renderTarget) || typeof row.read !== 'boolean') return null;
  if (row.read && row.graphics !== undefined && !Array.isArray(row.graphics)) return null;
  return {
    slot,
    read: row.read,
    // A place that could not be read still says what this Bridge took there.
    ...(row.read ? { graphics: ((row.graphics ?? []) as unknown[]).map((g) => {
      const { graphic, graphicInstanceId } = (g ?? {}) as { graphic?: unknown; graphicInstanceId?: unknown };
      return { ...(nonblank(graphic) ? { graphic } : {}), ...(nonblank(graphicInstanceId) ? { graphicInstanceId } : {}) };
    }) } : {}),
    ...(nonblank(row.instance) ? { instance: row.instance } : {}),
    ...(nonblank(row.graphic) ? { graphic: row.graphic } : {}),
    ...(nonblank(row.cueId) ? { cueId: row.cueId } : {}),
    ...stepOf(row.step),
    ...(row.ended === true ? { ended: true } : {}),
    ...(row.stopped === true ? { stopped: true } : {}),
    ...(row.unconfirmed === true ? { unconfirmed: true } : {}),
  };
}

/** What these places hold. Every way it can fail comes back as null places, and the page then keeps
 *  what it knew. It sends nothing to a renderer. */
export async function readOgrafPlaces(settings: PlayoutSettings, server: string, slots: readonly OgrafSlot[]): Promise<{ result: PlayoutResult; reply: OgrafReading }> {
  const failed = (result: PlayoutResult) => ({ result, reply: { server, slots, places: null } });
  if (!bridgePaired(settings)) return failed({ state: 'config', detail: 'Pair NoaCG Bridge first (Playout settings).' });
  const call = await callBridge(settings.agentUrl, '/state', { target: ografTarget(server), slots }, OGRAF_STATE_TIMEOUT_MS, settings.agentToken);
  const { result, body } = readReply(settings, call, server);
  const rows = result.state === 'ok' && nonblank(body?.session) && Array.isArray(body?.places) ? body.places.map(readOgrafRow) : null;
  if (!rows) return failed(result.state === 'ok' ? { state: 'bridge', detail: 'NoaCG Bridge did not return a valid OGraf reading.' } : result);
  return { result, reply: { server, slots, session: body!.session, places: rows.filter((row): row is OgrafPlaceRow => !!row) } };
}

const OGRAF_CONNECT_FIRST: PlayoutResult = { state: 'config', detail: 'Connect an OGraf server in Settings > Playout first.' };

/** Why the paired Bridge cannot be asked about an OGraf server, or null: it is not there, or it is from
 *  before OGraf cues (`outdated`). */
export async function ografBridgeProblem(settings: PlayoutSettings): Promise<PlayoutResult | null> {
  if (!bridgePaired(settings)) return { state: 'config', detail: 'Pair NoaCG Bridge first (Playout settings).' };
  const { unreachable, features } = await probeBridge(settings.agentUrl);
  if (unreachable) return unreachable;
  return (features as string[]).includes(OGRAF_CUES) ? null : { state: 'outdated', detail: 'Update NoaCG Bridge to use this server.' };
}

/** What an OGraf server holds: its graphics, and the renderers they can play on (absent when those could
 *  not be read). */
export interface OgrafLibrary {
  graphics: { id: string; name: string }[];
  renderers?: PlayoutRenderer[];
}

/** An OGraf server that answered: where, and what it calls itself. */
export interface OgrafServer extends OgrafLibrary {
  baseUrl: string;
  name: string;
}

async function readOgrafLibrary(settings: PlayoutSettings, server: string): Promise<{ result: PlayoutResult; library?: OgrafLibrary }> {
  const call = await callBridge(settings.agentUrl, '/list', { target: ografTarget(server), kind: 'template' }, LIST_TIMEOUT_MS, settings.agentToken);
  const { result, body } = readReply(settings, call, server);
  if (result.state !== 'ok') return { result };
  const renderers = (body as { renderers?: unknown } | undefined)?.renderers;
  return {
    result,
    library: {
      graphics: (body?.items ?? []).flatMap((item) => (nonblank(item?.name) ? [{ id: item.name, name: item.label?.trim() || item.name }] : [])),
      ...(Array.isArray(renderers) ? { renderers: (renderers as PlayoutRenderer[]).filter((r) => nonblank(r?.id)) } : {}),
    },
  };
}

/** The graphics on the studio's OGraf server and where they can play (From OGraf server..., Plays on). */
export async function listOgraf(settings: PlayoutSettings): Promise<{ result: PlayoutResult; library?: OgrafLibrary }> {
  const server = settings.ograf?.baseUrl;
  if (!server) return { result: OGRAF_CONNECT_FIRST };
  const problem = await ografBridgeProblem(settings);
  return problem ? { result: problem } : readOgrafLibrary(settings, server);
}

/** IS AN OGRAF SERVER THERE? Reads only, and saves nothing: the caller keeps the address that answered.
 *  With no API at the address it is asked once more under `/api` (./ografSetup.ts). */
export async function connectOgraf(settings: PlayoutSettings, typed: string): Promise<{ result: PlayoutResult; server?: OgrafServer }> {
  const address = ografAddress(typed);
  if (!address) return { result: { state: 'config', detail: 'Give the server’s address, e.g. 192.168.1.20:8080.' } };
  const problem = await ografBridgeProblem(settings);
  if (problem) return { result: problem };
  for (const baseUrl of ografAddresses(address)) {
    const call = await callBridge(settings.agentUrl, '/status', { target: ografTarget(baseUrl) }, ACT_TIMEOUT_MS, settings.agentToken);
    const { result, body } = readReply(settings, call, baseUrl);
    if (result.state === 'ok') {
      const { result: read, library } = await readOgrafLibrary(settings, baseUrl);
      return library ? { result, server: { baseUrl, name: result.version ?? baseUrl, ...library } } : { result: read };
    }
    // Something answered there that is not the Server API: a 404, or a reply that is not one of its own.
    const error = body?.error;
    const noApi = error?.hop === 'target' && (error.code === 'not-found' || (error.code === 'refused' && !error.raw));
    if (!noApi) return { result };
  }
  return { result: { state: 'server', detail: `There is no OGraf server at ${address}.` } };
}

/** Why the studio's OGraf server may not change or be removed as NoaCG Bridge knows it, or null: a
 *  graphic it took there is still up. This is what a page with no production open can ask; one that has
 *  a production open asks what it holds too (./ografCues.ts `ografServerRefusal`). A place that could not
 *  be read counts while its server answers: Out still reaches it. A server that does not answer holds
 *  nothing back, or one that broke down could never be replaced. */
export async function ografServerHeld(settings: PlayoutSettings, library?: OgrafLibrary): Promise<string | null> {
  const server = settings.ograf?.baseUrl;
  if (!server || !bridgePaired(settings)) return null;
  const { reply } = await readOgrafPlaces(settings, server, []);
  const up = reply.places?.filter((row) => row.instance && !row.stopped && !row.ended).sort((a, b) => Number(b.read) - Number(a.read))[0];
  if (!up) return null;
  if (!up.read) {
    const call = await callBridge(settings.agentUrl, '/status', { target: ografTarget(server) }, ACT_TIMEOUT_MS, settings.agentToken);
    if (readReply(settings, call, server).result.state !== 'ok') return null;
  }
  return `Take ${library?.graphics.find((g) => g.id === up.graphic)?.name ?? up.graphic ?? 'the graphic'} off first.`;
}

/** One graphic's manifest as the server holds it, for a new cue and for Update fields. */
export async function readOgrafGraphic(settings: PlayoutSettings, name: string): Promise<{ result: PlayoutResult; manifest?: OgrafItemData['manifest'] }> {
  const server = settings.ograf?.baseUrl;
  if (!bridgePaired(settings) || !server) return { result: OGRAF_CONNECT_FIRST };
  const problem = await ografBridgeProblem(settings);
  if (problem) return { result: problem };
  const call = await callBridge(settings.agentUrl, '/graphic', { target: ografTarget(server), name }, LIST_TIMEOUT_MS, settings.agentToken);
  const { result, body } = readReply(settings, call, server);
  if (result.state !== 'ok') return { result };
  const refusal = ografManifestRefusal(body?.manifest);
  return refusal ? { result: { state: 'server', detail: refusal } } : { result, manifest: body!.manifest as OgrafItemData['manifest'] };
}

// ---------------------------------------------------------------------------------------------
// Pairing
// ---------------------------------------------------------------------------------------------

/** The pairing link on `origin`: what NoaCG Bridge prints and opens (`pairingUrl` in its command),
 *  what a paired page hands another browser, and what `parseBridgePair` reads. */
export function bridgePairLink(origin: string, port: number, code: string): string {
  return `${origin}/app?bridge=${port}&code=${encodeURIComponent(code)}`;
}

/** `/app?bridge=<port>&code=<code>` - the link NoaCG Bridge prints and opens. */
export function isBridgePairUrl(params: URLSearchParams): boolean {
  return params.has('bridge');
}

export interface BridgePairRequest {
  port: number;
  code: string;
}

/** Parse the pairing query. Null = malformed; the page says so rather than guessing a port. */
export function parseBridgePair(params: URLSearchParams): BridgePairRequest | null {
  const port = Number(params.get('bridge'));
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
  const code = params.get('code') ?? '';
  if (!/^[0-9a-f]{16,64}$/.test(code)) return null;
  return { port, code };
}

/** Exchange the one-time code for the token and remember both. The Bridge is always on
 *  loopback - the port is the only variable, and it was checked. */
export async function pairBridge(request: BridgePairRequest): Promise<PlayoutResult> {
  const bridgeUrl = `http://127.0.0.1:${request.port}`;
  const unreachable = await reachBridge(bridgeUrl);
  if (unreachable) return unreachable;
  const call = await callBridge(bridgeUrl, '/pair', { code: request.code }, BRIDGE_TIMEOUT_MS);
  if ('timedOut' in call) return { state: 'bridge', detail: `${bridgeUrl} did not answer the pairing request in time.` };
  if ('networkError' in call) return { state: 'bridge', detail: `NoaCG Bridge stopped answering: ${call.networkError}` };
  if (call.http === 403) return { state: 'bridge', detail: `NoaCG Bridge refused this site. Restart NoaCG Bridge with \`--origin ${window.location.origin}\`.` };
  if (!call.body.ok || !call.body.token) {
    return { state: 'token', detail: call.body.error?.detail ?? 'That pairing link has been used or is more than two minutes old. Get a new one: press Enter in the NoaCG Bridge window, or start NoaCG Bridge again.' };
  }
  savePlayoutSettings({ agentUrl: bridgeUrl, agentToken: call.body.token });
  return { state: 'ok', detail: `Paired with NoaCG Bridge on ${bridgeUrl}.` };
}

// ---------------------------------------------------------------------------------------------
// Connection state, polled
// ---------------------------------------------------------------------------------------------

/**
 * Whether the configured server answers, re-asked every few seconds while a surface shows it.
 * Polling, on purpose: it is one loopback request, and the value has exactly the shape a pushed
 * one would carry, so a push channel later changes this function and nothing that reads it.
 * The unsubscribe returned stops the timer; a call in flight when it fires is dropped.
 */
export function subscribeTargetStatus(
  settings: PlayoutSettings,
  onStatus: (result: PlayoutResult) => void,
  intervalMs = 3000,
  adapter: 'casparcg' | 'vmix' = 'casparcg',
): () => void {
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    const result = adapter === 'vmix'
      ? (await testVmix(settings)).result ?? { state: 'outdated' as const, detail: 'Update NoaCG Bridge to play vMix media.' }
      : await testConnection(settings);
    if (!alive) return;
    onStatus(result);
    timer = setTimeout(() => void tick(), intervalMs);
  };
  void tick();
  return () => {
    alive = false;
    if (timer) clearTimeout(timer);
  };
}
