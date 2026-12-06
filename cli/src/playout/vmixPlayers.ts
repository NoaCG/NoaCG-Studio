import { randomUUID } from 'node:crypto';
import type { ActResult, AdapterResult } from './adapters/casparcg.js';
import { MAX_VMIX_LEVEL_DB, type AgentError, type MediaPlayback, type PlayoutAction, type SlotState, type VmixInput, type VmixPlayer } from './protocol.js';
import { sameVmixPath, VMIX_PLAYERS, VMIX_PLAYER_TITLE, vmixMediaKind, vmixMediaName, VmixDeadline, VmixPublicationUncertain, withinVmixDeadline, type VmixMedia } from './vmixMedia.js';
import { vmixInputXPath, vmixOccurrenceXPath, type VmixSelection, type VmixVideoList, type VmixXml } from './vmixTcp.js';
import { VMIX_CLOCK_POLL_MS, VMIX_FRAME_MS, VMIX_RAMP_REPLACEMENT_MS, VMIX_SEEK_SETTLE_MS, VMIX_VOLUME_TOLERANCE, fadeFrame, faderVolume, gainSettings, trimSegment, vmixClipClock, volumeAt, type AlphaFade, type ClipSegment, type VmixClipClock } from './vmixClipTimer.js';

type Failure = { ok: false; error: AgentError };
type PlayerMatch = PlayerInput | (Failure & { foreign?: true }) | undefined;
export type VmixActResult = ActResult & { generation?: number; instance?: string };
/** The HTTP parser sets this only for the current guarded player verbs. */
export type VmixAction = PlayoutAction & { requireMeasuredPlayer?: true };
type Setup = Awaited<ReturnType<VmixMedia['setup']>>;

export type PlayerText = { value: string } | 'missing' | 'failed';
type TransitionStep = 'predecessor' | 'continuing' | 'selection' | 'empty';
export interface PlayerTransition {
  player: VmixPlayer;
  key: string;
  classify: (list: VmixVideoList | undefined) => TransitionStep | undefined;
  continuesSelection?: (selection: VmixSelection) => boolean;
  loop?: boolean;
}
export interface PlayerMixer {
  connectionId?: number;
  until: number;
  read: (until?: number, transition?: PlayerTransition) => Promise<AdapterResult<VmixXml>>;
  readText: (xpath: string, until?: number) => Promise<PlayerText>;
  send: (name: string, params: Record<string, string>) => Promise<AdapterResult<null>>;
}
interface Mixer extends PlayerMixer {
  before: VmixXml;
  session?: string;
}
type PlayerSend = (name: string, value?: string | number) => Promise<AdapterResult<null>>;
type ListRead = () => Promise<VmixVideoList | undefined>;
type PlaybackState = 'Paused' | 'Running' | 'Completed';
type Occurrence = { key: string; list: VmixVideoList; presentation?: PlayerPresentation; owner?: PlayerMemory; id?: string; lastMeasuredPositionMs?: number };
type MediaOccurrence = Occurrence & { root: string };
type OwnSeek = { positionMs?: number };
interface OccurrenceGuard {
  seek?: OwnSeek;
  states?: readonly PlaybackState[];
  segment?: ClipSegment;
  boundary?: number;
  muted?: boolean;
  position?: number;
  movedFrom?: { state: PlaybackState; position: number };
  fader?: number;
}
type PresentationPhase = OccurrenceGuard & { states: readonly [PlaybackState] };
type RevealWrites = { audio: boolean; alpha: boolean };
type PositionObservation = number | 'missing' | 'invalid';
type TimerTurn = (port: number, connectionId: number, deadline: number | undefined, run: (mixer: PlayerMixer) => Promise<void>) => Promise<boolean>;
interface PlayerInput {
  input: VmixInput;
  list: VmixVideoList;
}

interface TakeIdentity {
  id: string;
  cueId?: string;
  sourceName: string;
  file: string;
  root: string;
  key: string;
  list: VmixVideoList;
  lastMeasuredPositionMs?: number;
  timedConnectionId?: number;
  owner?: PlayerMemory;
  trim?: ClipSegment;
  end: NonNullable<MediaPlayback['end']>;
  fadeOut?: number;
  fader: number;
  presentation: PlayerPresentation;
  presented: boolean;
  armed: boolean;
}
interface ClipWork {
  generation: number;
  connectionId: number;
  root: string;
  cancel?: () => void;
  out?: { finish: (result: VmixActResult) => void; until: number; expiry?: ReturnType<typeof setTimeout> };
  boundaryAt?: number;
  pausedAtBoundary?: boolean;
  quieting?: boolean;
}
interface PlayerPresentation {
  player: VmixPlayer;
  alpha: number;
  ramp?: { target: number };
  fade?: AlphaFade & { kind: 'in' | 'end' | 'out'; clipAt?: number };
  cover?: { originalMute?: boolean; mute?: { connectionId: number; root: string; list: VmixVideoList }; zeroVolume?: true };
  stoppedExit?: { instance: string; connectionId: number; root: string; state: 'Paused' | 'Completed'; position: number };
}
interface PlayerMemory {
  generation: number;
  take?: TakeIdentity;
  work?: ClipWork;
  presentations: Map<string, PlayerPresentation>;
  created?: { key: string; attempt: string };
}

const failure = (code: AgentError['code'], detail: string): Failure => ({ ok: false, error: { hop: 'target', code, detail } });
const refused = (detail: string) => failure('refused', detail);
const uncertain = (what: string) => failure('uncertain', 'vMix accepted ' + what + ', but Bridge could not confirm the result. Check vMix before trying again.');
const unchanged = (raw: string): VmixActResult => ({ ok: true, raw, value: {} });
const selectedFile = (list: VmixVideoList) => list.items[list.selected - 1];
const otherPlayer = (player: VmixPlayer): VmixPlayer => player === 'clips' ? 'audio' : 'clips';
const savedKey = (setup: Setup, player: VmixPlayer) => setup.players[player]?.key.toLowerCase();
const aliasesPeer = (setup: Setup, player: VmixPlayer, key: string) => savedKey(setup, otherPlayer(player)) === key;
const reached = (list: VmixVideoList, boundary: number) =>
  list.positionMs >= boundary || (list.state === 'Completed' && list.durationMs === boundary);
const withinSegment = (position: number, segment: ClipSegment) => position >= segment.inMs && position < segment.outMs;
const inSegment = (list: VmixVideoList, segment: ClipSegment) => withinSegment(list.positionMs, segment);
const isPosition = (position: PositionObservation): position is number => typeof position === 'number';
const textValue = (text: PlayerText) => typeof text === 'object' ? text.value : undefined;
const hasTiming = (list: VmixVideoList, file = selectedFile(list)) => list.durationMs > 0 || (!!file && vmixMediaKind(file) === 'still');
const poll = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const POLL_MS = 125;
const VMIX_OUT_CONFIRMATION_MS = 500;

function readyForPlayback(player: VmixPlayer, list: VmixVideoList, mute?: boolean): boolean {
  return mute !== undefined ? list.muted === mute : player === 'clips' || list.muted === false;
}

function playerForMedia(name: string): VmixPlayer | undefined {
  const kind = vmixMediaKind(name);
  if (kind) return kind === 'audio' ? 'audio' : 'clips';
}

export function unsupportedPlayerAction(action: PlayoutAction, player: VmixPlayer): string | undefined {
  if (action.verb === 'update' || action.verb === 'next' || action.verb === 'sequence') return action.verb;
  if ('expectedOverlayInput' in action && action.expectedOverlayInput !== undefined) return 'an overlay expectation on a player';
  if ('item' in action && action.item && action.item.kind !== 'media') return action.item.kind;
  if (action.verb === 'take') {
    if (action.imageFit !== undefined) return 'image fit';
    if (action.data && Object.keys(action.data).length) return 'template data';
    const { playback } = action;
    if (playback?.gain !== undefined && playback.gain > 10 ** (MAX_VMIX_LEVEL_DB / 20)) return `a clip level above +${MAX_VMIX_LEVEL_DB} dB`;
    if (playback?.fadeOut !== undefined && playback.end !== 'clear') return 'a fade out without Clear';
    if (action.loop && playback?.end && playback.end !== 'loop') return 'conflicting endings';
  }
  if (action.verb === 'out' && action.fadeOut !== undefined && !action.expectedPlayerInstance) return 'a fade without a held player instance';
  if (action.verb === 'ending' && action.then !== undefined) return 'a sequence';
  if (action.verb === 'ending' && action.playback?.end === 'clear' && !action.expectedPlayerInstance) return 'Clear without a held player instance';
  if (action.verb === 'take' || action.verb === 'ending') {
    if (!vmixMediaName(action.item.name)) return 'a path outside the media folder';
    const kind = vmixMediaKind(action.item.name);
    if (kind === 'still' && (action.verb === 'ending' || action.playback?.trim || (action.playback?.end && action.playback.end !== 'hold'))) return 'a timed ending or trim on a still';
    const expectedPlayer = playerForMedia(action.item.name);
    if (!expectedPlayer) return 'this media type';
    if (player !== expectedPlayer) return 'this media type on ' + VMIX_PLAYER_TITLE[player];
  }
}

function readablePlayback(list: VmixVideoList): boolean {
  if (!['Running', 'Paused', 'Completed'].includes(list.state)) return false;
  return list.items.length
    ? list.selected >= 1 && list.selected <= list.items.length && list.positionMs <= list.durationMs
    : list.selected <= 1 && list.positionMs === 0 && list.durationMs === 0;
}

function observeUnmuted(presentation: PlayerPresentation | undefined, muted: boolean | undefined) {
  if (muted === false && presentation?.cover) delete presentation.cover.mute;
}

function playbackList(xml: VmixXml, key: string): VmixVideoList | undefined {
  const list = xml.lists.get(key);
  return list && readablePlayback(list) ? list : undefined;
}

function matchPlayer(xml: VmixXml, setup: Setup, player: VmixPlayer): PlayerMatch {
  const label = VMIX_PLAYER_TITLE[player];
  const saved = savedKey(setup, player);
  let input = xml.inputs.find(candidate => candidate.key === saved);
  if (!input) {
    const names = xml.inputs.filter(candidate => xml.shortTitles.get(candidate.key) === label);
    const displayConflict = xml.inputs.some(candidate => xml.shortTitles.get(candidate.key) !== label &&
      (candidate.title === label || candidate.title.startsWith(label + ' - ')));
    if (names.length > 1 || displayConflict) return refused('vMix did not identify one input as ' + label + '. Check the inputs in vMix.');
    [input] = names;
  }
  if (!input) return;
  if (aliasesPeer(setup, player, input.key)) return refused(label + ' does not identify its own vMix Video List.');
  if (input.type !== 'VideoList') return { ...refused(label + ' does not identify its own vMix Video List.'), foreign: true };
  const list = playbackList(xml, input.key);
  if (!list) {
    return refused('vMix did not report the list state for ' + label + '. Check the input in vMix.');
  }
  return { input, list };
}

function sameItems(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((file, i) => sameVmixPath(file, b[i]));
}

function sameSelection(a: VmixSelection, b: VmixSelection): boolean {
  return a.selected === b.selected && sameItems(a.items, b.items);
}

const rewound = (take: Occurrence, position: number, loop: boolean) =>
  !loop && take.lastMeasuredPositionMs !== undefined && position + 750 < take.lastMeasuredPositionMs;

function rememberPosition(take: Occurrence, position: number, loop: boolean): void {
  take.lastMeasuredPositionMs = loop ? position : Math.max(take.lastMeasuredPositionMs ?? 0, position);
}

function rememberSelection(take: TakeIdentity, list: VmixVideoList): void {
  take.list = list;
  if (list.durationMs > 0) rememberPosition(take, list.positionMs, list.loop);
}

function addedInput(known: ReadonlyMap<string, VmixInput>, xml: VmixXml): VmixInput | null | undefined {
  const added = xml.inputs.filter(input => !known.has(input.key));
  const old = xml.inputs.filter(input => known.has(input.key));
  if (added.length > 1 || old.length !== known.size || old.some(input => {
    const previous = known.get(input.key)!;
    return input.type !== previous.type || input.title !== previous.title;
  })) return null;
  return added[0];
}

/** vMix 29's two startup positions can contain native Blank placeholders that rekey on AddInput. */
function replacedBlank(before: VmixXml, xml: VmixXml, known: ReadonlyMap<string, VmixInput>): VmixInput | null | undefined {
  if (before.inputs.length !== 2 || xml.inputs.length !== 2 || before.version !== xml.version || before.edition !== xml.edition) return null;
  let candidate: VmixInput | undefined;
  for (const old of before.inputs) {
    if (old.number > 2) return null;
    const next = xml.inputs.find(input => input.number === old.number);
    if (!next) return null;
    if (!before.blanks.has(old.key)) {
      if (next.key !== old.key || next.type !== old.type || next.title !== old.title) return null;
      continue;
    }
    if (xml.blanks.has(next.key)) continue;
    const list = playbackList(xml, next.key);
    if (candidate || known.has(next.key) || next.title !== 'List' || xml.shortTitles.get(next.key) !== 'List' ||
        !list || list.items.length || list.state !== 'Completed' || list.selected !== 1 || list.positionMs || list.durationMs) return null;
    candidate = next;
  }
  return candidate;
}

async function newList(mixer: Mixer): Promise<VmixInput | undefined> {
  const known = new Map(mixer.before.inputs.map(input => [input.key, input]));
  const until = Math.min(mixer.until - 500, Date.now() + 2250);
  let candidate: VmixInput | undefined;
  // AddInput returns no key. Require a unique, unchanged empty candidate in consecutive snapshots.
  while (Date.now() < until) {
    const reading = await mixer.read();
    if (!reading.ok) return;
    const xml = reading.value;
    const ordinary = addedInput(known, xml);
    const input = ordinary === null ? replacedBlank(mixer.before, xml, known) : ordinary;
    if (input === null) return;
    if (input) {
      const list = playbackList(xml, input.key);
      if (!list || list.items.length) return;
      if (candidate) {
        if (candidate.key === input.key && candidate.number === input.number && candidate.title === input.title) return input;
        return;
      }
      candidate = input;
    } else if (candidate) return;
    await poll(POLL_MS);
  }
}

export function createVmixPlayers(media: VmixMedia, timerTurn: TimerTurn, clock: VmixClipClock = vmixClipClock) {
  const memories = new Map<string, PlayerMemory>();

  function memory(port: number, player: VmixPlayer): PlayerMemory {
    const id = port + '/' + player;
    let saved = memories.get(id);
    if (!saved) {
      saved = { generation: 0, presentations: new Map() };
      memories.set(id, saved);
    }
    return saved;
  }

  function presentationFor(saved: PlayerMemory, player: VmixPlayer, key: string): PlayerPresentation {
    let presentation = saved.presentations.get(key);
    if (!presentation) {
      presentation = { player, alpha: 255 };
      saved.presentations.set(key, presentation);
    }
    return presentation;
  }

  function reconcile(port: number, player: VmixPlayer, current: PlayerInput | undefined): PlayerMemory {
    const saved = memory(port, player);
    for (const [key, presentation] of saved.presentations) {
      if (key !== current?.input.key && presentation.cover?.mute) delete presentation.cover.mute;
    }
    const take = saved.take;
    if (!take) return saved;
    if (!current || current.input.key !== take.key || !sameSelection(current.list, take.list)) retireTake(saved, take);
    return saved;
  }

  function reconcileObserved(port: number, player: VmixPlayer, candidate: PlayerMatch): PlayerMemory | undefined {
    if (candidate && 'error' in candidate) {
      return candidate.foreign ? reconcile(port, player, undefined) : undefined;
    }
    return reconcile(port, player, candidate);
  }

  async function playbackProblem(port: number, player: VmixPlayer, key: string, list: VmixVideoList, until: number): Promise<Failure | undefined> {
    // Auto Play Next is not observable. A list can reach predecessors as well as successors.
    for (const file of new Set(list.items)) {
      const relative = await withinVmixDeadline(until, () => media.relativeFile(port, file));
      if (!relative || playerForMedia(relative) !== player) {
        const cover = memory(port, player).presentations.get(key)?.cover;
        if (cover) delete cover.mute;
        return refused('A file on ' + VMIX_PLAYER_TITLE[player] + ' is unavailable in its media folder. Use Clear or Out before playing another file.');
      }
    }
  }

  async function observe(
    port: number, player: VmixPlayer, mixer: Mixer, key: string,
    accept: (list: VmixVideoList) => boolean,
    { checkFiles = true, stillOwned, transition, witness }: {
      checkFiles?: boolean; stillOwned?: (xml: VmixXml) => boolean; transition?: PlayerTransition;
      witness?: (list: VmixVideoList) => boolean;
    } = {},
  ): Promise<VmixVideoList | Failure | undefined> {
    while (Date.now() < mixer.until) {
      const current = await mixer.read(undefined, transition);
      if (!current.ok) return;
      const list = playbackList(current.value, key);
      if (stillOwned && !stillOwned(current.value)) return;
      if (!list && current.value.lists.has(key)) return;
      if (list) {
        if (witness && !witness(list)) return;
        if (checkFiles) {
          try {
            const problem = await playbackProblem(port, player, key, list, mixer.until);
            if (problem) return problem;
          } catch (error) {
            if (error instanceof VmixDeadline) return;
            throw error;
          }
        }
        if (accept(list)) return list;
      }
      if (Date.now() + POLL_MS >= mixer.until) return;
      await poll(POLL_MS);
    }
  }


  function stopWork(saved: PlayerMemory, result: VmixActResult = uncertain('finishing the timed player action')): void {
    const work = saved.work;
    if (!work) return;
    delete saved.work;
    work.cancel?.();
    if (work.out?.expiry) clearTimeout(work.out.expiry);
    work.out?.finish(result);
  }

  function disarmWork(saved: PlayerMemory) {
    if (saved.take) saved.take.armed = false;
    stopWork(saved);
  }

  function disarmOccurrence({ owner, id }: Occurrence): void {
    if (owner && id !== undefined && owner.take?.id === id) disarmWork(owner);
  }

  function retireTake(saved: PlayerMemory, take: TakeIdentity) {
    if (saved.take !== take) return;
    const { presentation } = take;
    const cover = presentation.cover;
    if (cover?.mute && sameSelection(cover.mute.list, take.list)) delete cover.mute;
    if (presentation.stoppedExit?.instance === take.id) delete presentation.stoppedExit;
    delete saved.take;
    stopWork(saved);
  }

  function forgetMovedStop(take: TakeIdentity, position: number, states?: readonly string[]): boolean {
    const frozen = take.presentation.stoppedExit;
    if (!frozen || (frozen.position === position && (!states || states.includes(frozen.state)))) return false;
    delete take.presentation.stoppedExit;
    return true;
  }

  function confirmContinuity(occurrence: Occurrence, position: number, guard: OccurrenceGuard, duration = occurrence.list.durationMs): boolean {
    const { owner } = occurrence;
    const take = owner?.take;
    if (owner && (!take || take.id !== occurrence.id || !sameSelection(take.list, occurrence.list) ||
        take.list.durationMs !== occurrence.list.durationMs || take.list.loop !== occurrence.list.loop)) return false;
    if (guard.seek) {
      return confirmSeekPosition(guard.seek, position);
    }
    // A selected successor can have a measured clock before it is published as the live Take.
    const tracked = take ?? (occurrence.id === undefined ? undefined : occurrence);
    if (tracked && duration > 0) {
      if (rewound(tracked, position, occurrence.list.loop)) {
        if (owner && take) retireTake(owner, take);
        return false;
      }
      rememberPosition(tracked, position, occurrence.list.loop);
    }
    if (owner && take && forgetMovedStop(take, position, guard.states)) {
      disarmWork(owner);
      return false;
    }
    return true;
  }

  function supersedeWork(saved: PlayerMemory) {
    saved.generation += 1;
    disarmWork(saved);
  }

  function keyed(mixer: PlayerMixer, key: string): PlayerSend {
    return (name, value) => mixer.send(name, { Input: key, ...(value === undefined ? {} : { Value: String(value) }) });
  }

  async function ramp(presentation: PlayerPresentation, send: PlayerSend, target: number, durationMs: number) {
    // A lost reply still leaves a native ramp possible on this GUID.
    const prior = presentation.ramp;
    presentation.ramp = { target };
    const minimum = prior ? VMIX_RAMP_REPLACEMENT_MS : 1;
    const result = await send('SetVolumeFade', String(target) + ',' + Math.max(minimum, Math.round(durationMs)));
    if (!result.ok && result.error.code !== 'uncertain') presentation.ramp = prior;
    return result;
  }

  async function putVolume(presentation: PlayerPresentation, send: PlayerSend, target: number, read: ListRead, until: number, confirm = false) {
    const supersedes = !!presentation.ramp;
    const result = supersedes ? await ramp(presentation, send, target, VMIX_RAMP_REPLACEMENT_MS) : await send('SetVolume', target);
    if (!result.ok || (!confirm && !supersedes)) return result;
    const settleAt = Date.now() + (supersedes ? 2 * VMIX_RAMP_REPLACEMENT_MS : 0);
    while (Date.now() < until) {
      const current = await read();
      if (!current) break;
      if (Date.now() >= settleAt && volumeAt(current.volume, target)) {
        delete presentation.ramp;
        return result;
      }
      if (Date.now() + VMIX_FRAME_MS >= until) break;
      await poll(VMIX_FRAME_MS);
    }
    return uncertain('settling the player volume');
  }

  function occurrencePath({ key, list }: Occurrence, guard: OccurrenceGuard = {}): string {
    const { states, segment, boundary, muted, position, movedFrom, fader } = guard;
    const state = states ? '[' + states.map(value => "@state='" + value + "'").join(' or ') + ']' : '';
    const range = segment ? '[@position >= ' + segment.inMs + ' and @position < ' + segment.outMs + ']' : '';
    const endpoint = boundary === undefined ? '' :
      '[@position >= ' + boundary + " or (@state='Completed' and @duration=" + boundary + ')]';
    const stoppedAt = position === undefined ? '' : '[@position=' + position + ']';
    const moved = movedFrom ? `[not(@state='${movedFrom.state}' and @position=${movedFrom.position})]` : '';
    let level = '';
    if (fader === 0) {
      level = '[@volume and number(@volume)=0]';
    } else if (fader !== undefined) {
      const value = faderVolume(fader);
      const min = Math.max(0, value - VMIX_VOLUME_TOLERANCE).toFixed(8);
      const max = Math.min(100, value + VMIX_VOLUME_TOLERANCE).toFixed(8);
      level = '[@volume and number(@volume) >= ' + min + ' and number(@volume) <= ' + max + ']';
    }
    return vmixOccurrenceXPath(key, list, muted) + state + range + endpoint + stoppedAt + moved + level;
  }

  function guardFor(take: TakeIdentity): OccurrenceGuard {
    return {
      muted: take.presentation.cover?.originalMute !== undefined ? true : take.presentation.player === 'audio' ? false : undefined,
      fader: take.presentation.cover?.zeroVolume ? 0 : undefined,
    };
  }

  function parsePosition(raw: PlayerText, duration: number): PositionObservation {
    if (raw === 'missing') return 'missing';
    const text = textValue(raw);
    if (text === undefined || !/^(?:0|[1-9]\d*)$/.test(text)) return 'invalid';
    const position = Number(text);
    return Number.isSafeInteger(position) && position <= duration ? position : 'invalid';
  }

  async function readPosition(mixer: PlayerMixer, occurrence: Occurrence, guard: OccurrenceGuard, until = mixer.until): Promise<PositionObservation> {
    if (Date.now() >= until) return 'invalid';
    const raw = await mixer.readText(occurrencePath(occurrence, guard) + '/@position', until);
    if (Date.now() >= until) return 'invalid';
    if (typeof raw !== 'string') observeUnmuted(occurrence.presentation, guard.muted);
    return parsePosition(raw, occurrence.list.durationMs);
  }

  async function samplePosition(mixer: PlayerMixer, occurrence: Occurrence, guard: OccurrenceGuard, until = mixer.until): Promise<PositionObservation> {
    const position = await readPosition(mixer, occurrence, guard, until);
    if (position === 'missing') return position;
    if (isPosition(position) && confirmContinuity(occurrence, position, guard) &&
        (!guard.segment || withinSegment(position, guard.segment)) &&
        (guard.position === undefined || position === guard.position)) return position;
    disarmOccurrence(occurrence);
    return 'invalid';
  }

  async function observePosition(mixer: PlayerMixer, occurrence: Occurrence, guard: OccurrenceGuard, sample = samplePosition): Promise<PositionObservation> {
    const limit = Math.min(mixer.until, Date.now() + 450);
    while (Date.now() < limit) {
      const position = await sample(mixer, occurrence, guard, limit);
      if (position !== 'missing') return position;
      await poll(VMIX_FRAME_MS);
    }
    return 'missing';
  }

  function ownsMute(mixer: PlayerMixer, presentation: PlayerPresentation | undefined, occurrence: MediaOccurrence): boolean {
    const cover = presentation?.cover;
    if (!cover?.mute) return false;
    const mute = cover.mute;
    if (mute.connectionId === mixer.connectionId && sameVmixPath(mute.root, occurrence.root) &&
        sameSelection(mute.list, occurrence.list)) return true;
    delete cover.mute;
    return false;
  }

  function carryMute(mixer: PlayerMixer, presentation: PlayerPresentation, occurrence: MediaOccurrence, next: VmixVideoList) {
    const cover = presentation.cover;
    if (cover?.mute && next.muted === true && ownsMute(mixer, presentation, occurrence)) cover.mute.list = next;
  }

  function confirmSeekPosition(seek: OwnSeek, position: number): boolean {
    const previous = seek.positionMs;
    if (previous === undefined) return true;
    if (position + 750 < previous) return false;
    seek.positionMs = Math.max(previous, position);
    return true;
  }

  function witnessSnapshot(port: number, connectionId: number | undefined, xml: VmixXml, pending?: PlayerTransition): boolean {
    let admitted = !pending;
    for (const player of VMIX_PLAYERS) {
      const saved = memories.get(port + '/' + player);
      if (!saved) continue;
      let step: TransitionStep | undefined;
      for (const [key, presentation] of saved.presentations) {
        const list = playbackList(xml, key);
        observeUnmuted(presentation, xml.selections.get(key)?.muted);
        const cover = presentation.cover;
        if (cover?.mute && cover.mute.connectionId !== connectionId) delete cover.mute;
        const ownTransition = pending?.key === key && pending.player === player;
        if (ownTransition) {
          step = pending.classify(list);
          admitted = step !== undefined;
        }
        if (!(ownTransition && step) && cover?.mute && (!list || !sameSelection(cover.mute.list, list))) {
          delete cover.mute;
        }
      }
      const { work, take } = saved;
      if (!take) continue;
      const list = playbackList(xml, take.key);
      const selection = xml.selections.get(take.key);
      const stillList = xml.inputs.some(input => input.key === take.key && input.type === 'VideoList');
      const timed = take.timedConnectionId !== undefined;
      const pendingHere = pending?.key === take.key && pending.player === player ? pending : undefined;
      const own = step && pendingHere;
      if (own && (step === 'selection' || step === 'empty')) {
        retireTake(saved, take);
        continue;
      }
      const wasLooping = take.list.loop;
      // An unready snapshot can still prove a different nonempty selection.
      // An empty list carrying live timing can be a transient incomplete read.
      // An acknowledged append or prefix removal can explain its own continuing selection.
      const foreign = selection && (selection.items.length > 0 || list !== undefined) &&
        !own && (list || !pendingHere?.continuesSelection?.(selection)) &&
        (!sameItems(take.list.items, selection.items) || (selection.selected > 0 && take.list.selected !== selection.selected));
      const lost = !stillList || (timed && take.timedConnectionId !== connectionId) ||
        foreign ||
        (list?.durationMs && timed && (list.durationMs !== take.list.durationMs ||
          (list.loop !== wasLooping && list.loop !== own?.loop))) ||
        (list?.durationMs && rewound(take, list.positionMs, wasLooping));
      if (lost) {
        if (own) {
          admitted = false;
          if (take.presentation.cover) delete take.presentation.cover.mute;
        }
        retireTake(saved, take);
        continue;
      }
      const requiredMute = guardFor(take).muted;
      if (list?.durationMs) rememberPosition(take, list.positionMs, wasLooping);
      const movedStop = list?.durationMs && forgetMovedStop(take, list.positionMs, [list.state]);
      if (!list || !hasTiming(list, take.file) || movedStop ||
          (work && requiredMute !== undefined && list.muted !== requiredMute)) {
        disarmWork(saved);
        if (own && movedStop) admitted = false;
        continue;
      }
      if (own || (!take.presentation.cover && (!take.trim || list.positionMs >= take.trim.inMs))) {
        take.list = list;
      }
    }
    return admitted;
  }

  function transition(
    mixer: PlayerMixer, presentation: PlayerPresentation, previous: MediaOccurrence,
    { successor, continuesSelection, after = 'continuing', loop, preserveV5Partial = false, allowUnknownTiming = false }: {
      successor?: (list: VmixVideoList) => boolean;
      continuesSelection?: (selection: VmixSelection) => boolean;
      after?: Exclude<TransitionStep, 'predecessor'>;
      loop?: boolean;
      preserveV5Partial?: boolean;
      allowUnknownTiming?: boolean;
    } = {},
  ): PlayerTransition {
    let advanced = false;
    return {
      player: presentation.player,
      key: previous.key,
      loop,
      continuesSelection,
      classify(list) {
        if (list) {
          const retainsTiming = previous.list.durationMs === 0 || list.durationMs === previous.list.durationMs ||
            (allowUnknownTiming && list.durationMs === 0);
          const next = (successor?.(list) ?? false) && (after !== 'continuing' || retainsTiming);
          const route = preserveV5Partial || (after === 'empty' && next) || readyForPlayback(
            presentation.player, list, presentation.cover?.originalMute === undefined ? undefined : true,
          );
          if (route && next) {
            if (!advanced) carryMute(mixer, presentation, previous, list);
            advanced = true;
            return after;
          }
          if (route && !advanced && retainsTiming && sameSelection(list, previous.list) && list.loop === previous.list.loop) {
            return 'predecessor';
          }
        }
        if (presentation.cover) delete presentation.cover.mute;
        return undefined;
      },
    };
  }

  async function readMute(mixer: PlayerMixer, presentation: PlayerPresentation, occurrence: Occurrence, phase: OccurrenceGuard, until = mixer.until) {
    const native = textValue(await mixer.readText(occurrencePath(occurrence, phase) + '/@muted', until))?.toLowerCase();
    if (native !== 'true' && native !== 'false') return;
    const muted = native === 'true';
    observeUnmuted(presentation, muted);
    return muted;
  }

  async function muteCover(
    mixer: PlayerMixer, presentation: PlayerPresentation, send: PlayerSend, occurrence: MediaOccurrence, phase: OccurrenceGuard = {},
  ) {
    const expected = occurrence.list.muted;
    const owned = ownsMute(mixer, presentation, occurrence);
    if (expected === undefined || (presentation.player === 'audio' && expected && !owned)) return false;
    const actual = await readMute(mixer, presentation, occurrence, phase);
    if (actual !== expected || !isPosition(await samplePosition(mixer, occurrence, { ...phase, muted: expected }))) return false;
    const cover = presentation.cover ??= {};
    if (!owned) delete cover.mute;
    cover.originalMute = expected && !owned;
    const matte = await send('SetAlpha', 0);
    if (!matte.ok) return false;
    presentation.alpha = 0;
    if (!expected) {
      if (!isPosition(await samplePosition(mixer, occurrence, { ...phase, muted: false })) ||
          !(await send('AudioOff')).ok) return false;
    }
    if (!isPosition(await observePosition(mixer, occurrence, { ...phase, muted: true }))) return false;
    if (!expected && mixer.connectionId !== undefined) {
      cover.mute = { connectionId: mixer.connectionId, root: occurrence.root, list: occurrence.list };
    }
    return true;
  }

  async function openMute(presentation: PlayerPresentation, send: PlayerSend) {
    const result = await send('AudioOn');
    if (presentation.cover && (result.ok || result.error.code === 'uncertain')) delete presentation.cover.mute;
    return result.ok;
  }

  async function recloseRejectedReveal(
    mixer: PlayerMixer, take: TakeIdentity, send: PlayerSend, phase: PresentationPhase,
    opened: RevealWrites,
  ) {
    const { trim } = take;
    const movedFrom = phase.position === undefined ? undefined : { state: phase.states[0], position: phase.position };
    if (!movedFrom && (!trim || (!opened.audio && !opened.alpha))) return;
    // A held endpoint can legitimately be at or beyond trim out. Exclude that exact phase.
    const witness = { states: ['Running', 'Paused', 'Completed'] as const, movedFrom };
    const position = await readPosition(mixer, take, witness);
    if (!isPosition(position)) return;
    if (movedFrom) delete take.presentation.stoppedExit;
    const cover = take.presentation.cover;
    let closedAudio = false;
    try {
      if (!trim) return;
      const inTrim = withinSegment(position, trim);
      const pausedAtMovedFrame = inTrim && movedFrom?.state === 'Paused'
        ? { states: ['Paused'] as const, movedFrom, segment: trim, position }
        : undefined;
      if (inTrim && !pausedAtMovedFrame) return;
      if (opened.alpha) {
        if (pausedAtMovedFrame && await readPosition(mixer, take, pausedAtMovedFrame) !== position) return;
        if (!(await send('SetAlpha', 0)).ok) return;
        take.presentation.alpha = 0;
      }
      if (opened.audio && cover && mixer.connectionId !== undefined) {
        const unmuted = await readPosition(mixer, take, { ...(pausedAtMovedFrame ?? witness), muted: false });
        const canRemute = pausedAtMovedFrame ? unmuted === position : isPosition(unmuted) && !withinSegment(unmuted, trim);
        if (canRemute) closedAudio = (await send('AudioOff')).ok;
      }
    } finally {
      // Record a conclusive native rewind after reversing the writes it made unsafe.
      const owner = take.owner;
      const rewoundSinceSeek = phase.seek?.positionMs !== undefined && position + 750 < phase.seek.positionMs;
      if (owner?.take === take && (phase.seek ? rewoundSinceSeek : rewound(take, position, take.list.loop))) retireTake(owner, take);
    }
    if (closedAudio && cover && mixer.connectionId !== undefined &&
        isPosition(await observePosition(mixer, take, { states: witness.states, muted: true }, readPosition))) {
      cover.mute = { connectionId: mixer.connectionId, root: take.root, list: take.list };
    }
  }

  async function verifyReveal(mixer: PlayerMixer, take: TakeIdentity, send: PlayerSend, phase: PresentationPhase, opened: RevealWrites) {
    const position = await readPosition(mixer, take, phase);
    if (isPosition(position) && (!phase.segment || withinSegment(position, phase.segment)) &&
        (phase.position === undefined || position === phase.position) && confirmContinuity(take, position, phase)) return position;
    await recloseRejectedReveal(mixer, take, send, phase, opened);
    disarmOccurrence(take);
  }

  function presentationPhase(take: TakeIdentity, list: VmixVideoList): PresentationPhase | undefined {
    if (!hasTiming(list, take.file) || (take.trim && list.positionMs < take.trim.inMs)) return;
    if (list.state === 'Running') return { states: ['Running'], segment: take.trim };
    if (list.state === 'Paused' || list.state === 'Completed') {
      return { states: [list.state], position: list.positionMs };
    }
  }

  async function confirmSelectionPublication(
    mixer: PlayerMixer, take: TakeIdentity, states: readonly PlaybackState[], acknowledgedAt: number,
  ): Promise<PositionObservation> {
    const guard = { ...guardFor(take), states };
    const limit = Math.min(mixer.until, acknowledgedAt + 450);
    let checkFullAt = Date.now() + VMIX_CLOCK_POLL_MS;
    while (Date.now() < limit) {
      const next = await samplePosition(mixer, take, guard, limit);
      if (next !== 'missing') return next;
      const structure = await samplePosition(mixer, take, {}, limit);
      if (structure === 'invalid') return structure;
      if (isPosition(structure)) {
        // The structure became visible. Its current phase, routing or fader must also agree.
        const same = await samplePosition(mixer, take, guard, limit);
        if (same !== 'missing') return same;
        await readMute(mixer, take.presentation, take, {}, limit);
        return 'invalid';
      }
      // An acknowledged, fully verified own list write can leave the compact view behind.
      if (Date.now() >= checkFullAt) {
        const snapshot = await mixer.read(limit);
        const list = snapshot.ok && playbackList(snapshot.value, take.key);
        if (Date.now() >= limit || !list || !sameSelection(take.list, list) || list.loop !== take.list.loop ||
            list.durationMs !== take.list.durationMs || !states.some(state => state === list.state) ||
            (guard.muted !== undefined && list.muted !== guard.muted) ||
            (guard.fader !== undefined && !volumeAt(list.volume, guard.fader)) ||
            !confirmContinuity(take, list.positionMs, guard)) return 'invalid';
        checkFullAt = Date.now() + VMIX_CLOCK_POLL_MS;
      }
      await poll(VMIX_FRAME_MS);
    }
    return 'missing';
  }

  async function stoppedSeek(mixer: PlayerMixer, take: TakeIdentity, segment: ClipSegment, send: PlayerSend): Promise<OwnSeek | Failure> {
    let at = segment.inMs;
    let progress: OwnSeek | undefined;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const before = await reader(mixer, take, { phase: { seek: progress } })();
      if (!before || before.state === 'Running' || before.durationMs < segment.outMs) return uncertain('confirming the paused trim');
      const seek = await send('SetPosition', at);
      if (!seek.ok) return seek;
      progress = {};
      const read = reader(mixer, take, { phase: { states: ['Paused', 'Completed'], seek: progress } });
      const limit = Math.min(mixer.until, Date.now() + 450);
      let stableAt = Date.now();
      let previous: number | undefined;
      let settled: VmixVideoList | undefined;
      while (Date.now() < limit) {
        const row = await read();
        if (!row || row.state === 'Running' || row.durationMs !== before.durationMs) return uncertain('reading the paused seek');
        if (row.positionMs !== previous) {
          stableAt = Date.now();
          previous = row.positionMs;
        }
        if (Date.now() - stableAt >= VMIX_SEEK_SETTLE_MS) {
          settled = row;
          break;
        }
        await poll(VMIX_FRAME_MS);
      }
      if (settled && settled.positionMs >= segment.inMs && settled.positionMs < segment.outMs &&
          settled.positionMs <= at + VMIX_FRAME_MS) return { positionMs: settled.positionMs };
      if (!settled || settled.positionMs >= segment.inMs || segment.inMs - settled.positionMs > VMIX_FRAME_MS) break;
      at = segment.inMs + VMIX_FRAME_MS;
      if (at >= segment.outMs) break;
    }
    return uncertain('seeking to the in point while the player is stopped');
  }

  function reader(
    mixer: PlayerMixer, take: TakeIdentity,
    { phase = {}, allowUnknownDuration = false }: { phase?: OccurrenceGuard; allowUnknownDuration?: boolean } = {},
  ): ListRead {
    if (!allowUnknownDuration && !hasTiming(take.list, take.file)) return async () => undefined;
    const guard = { ...guardFor(take), ...phase };
    const path = occurrencePath(take, guard);
    const undecided = (): undefined => { disarmOccurrence(take); };
    return async () => {
      const measured = textValue(await mixer.readText(path + '/@volume'));
      if (measured !== undefined) observeUnmuted(take.presentation, guard.muted);
      if (measured === undefined || !/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(measured)) return undecided();
      const volume = Number(measured);
      if (volume > 100) return undecided();
      let state = textValue(await mixer.readText(path + '/@state'));
      if ((state !== 'Paused' && state !== 'Running' && state !== 'Completed') ||
          (guard.states && !guard.states.includes(state))) return undecided();
      // The last scalar binds the position to the still-current state and exact occurrence.
      let positionMs = await samplePosition(mixer, take, { ...guard, states: [state] });
      if (positionMs === 'missing' && state === 'Running' && (!guard.states || guard.states.includes('Completed'))) {
        // Natural completion may happen across the two reads. Require fresh exact evidence of it.
        state = 'Completed';
        positionMs = await samplePosition(mixer, take, { ...guard, states: ['Completed'] });
      }
      if (!isPosition(positionMs)) return undecided();
      return { ...take.list, state, positionMs, volume, ...(guard.muted === undefined ? {} : { muted: guard.muted }) };
    };
  }

  async function observeStopped(read: ListRead, until: number): Promise<VmixVideoList | undefined> {
    const limit = Math.min(until, Date.now() + 450);
    while (Date.now() < limit) {
      const stopped = await read();
      if (!stopped || stopped.state !== 'Running') return stopped;
      await poll(VMIX_FRAME_MS);
    }
  }

  async function pauseAt(row: VmixVideoList, read: ListRead, send: PlayerSend, until: number, boundary = 0) {
    if (!reached(row, boundary)) return;
    if (row.state !== 'Running') return row;
    const result = await send('Pause');
    if (!result.ok) return;
    const stopped = await observeStopped(read, until);
    if (stopped && reached(stopped, boundary)) return stopped;
  }

  const emptyInput = (key: string) => vmixInputXPath(key) +
    "[@type='VideoList'][count(list)=1][count(list/*)=0][@duration='0'][@selectedIndex='0' or @selectedIndex='1']";

  async function confirmEmpty(mixer: PlayerMixer, key: string, mute?: boolean): Promise<boolean> {
    const path = emptyInput(key) +
      (mute === undefined ? '' : "[translate(@muted,'TRUEFALS','truefals')='" + mute + "']") + '/@position';
    const limit = Math.min(mixer.until, Date.now() + 450);
    while (Date.now() < limit) {
      const position = parsePosition(await mixer.readText(path), 0);
      if (position === 0) return true;
      if (position !== 'missing') return false;
      await poll(VMIX_FRAME_MS);
    }
    return false;
  }

  async function restoreEmptyMute(mixer: PlayerMixer, occurrence: MediaOccurrence, presentation: PlayerPresentation, send: PlayerSend) {
    const cover = presentation.cover;
    if (cover?.originalMute !== false) return true;
    const muted = textValue(await mixer.readText(emptyInput(occurrence.key) + '[@position=0]/@muted'))?.toLowerCase();
    if (muted === 'false') {
      observeUnmuted(presentation, false);
      return true;
    }
    if (muted !== 'true') return false;
    if (!ownsMute(mixer, presentation, occurrence)) return true;
    return await openMute(presentation, send) && await confirmEmpty(mixer, occurrence.key, false);
  }

  function attachWork(port: number, player: VmixPlayer, saved: PlayerMemory, take: TakeIdentity, mixer: PlayerMixer, root: string, work: Omit<ClipWork, 'root' | 'generation' | 'connectionId'> = {}) {
    if (mixer.connectionId === undefined || saved.take !== take || !take.presented || !hasTiming(take.list, take.file)) return;
    take.timedConnectionId = mixer.connectionId;
    const current: ClipWork = { ...work, root, generation: saved.generation, connectionId: mixer.connectionId };
    saved.work = current;
    queueWork(port, player, saved, take, current, 0);
    return current;
  }

  function queueWork(port: number, player: VmixPlayer, saved: PlayerMemory, take: TakeIdentity, work: ClipWork, delayMs: number) {
    const current = () => saved.work === work && saved.take === take && work.generation === saved.generation;
    const disarm = () => { if (current()) disarmWork(saved); };
    work.cancel = clock.schedule(Math.max(1, Math.ceil(delayMs)), () => {
      if (!current()) return;
      void timerTurn(port, work.connectionId, work.out?.until, async mixer => {
        if (!current()) return;
        const [setup, alternate] = await withinVmixDeadline(mixer.until, () => media.playerSetups(port, player, false));
        const root = await withinVmixDeadline(mixer.until, () => media.folder(port));
        const hasScope = (candidate: Setup) => candidate.players[player]?.ready && savedKey(candidate, player) === take.key &&
          !aliasesPeer(candidate, player, take.key) && sameVmixPath(candidate.root ?? root, work.root);
        if (!current() || !sameVmixPath(root, work.root) || !hasScope(setup) || (alternate && !hasScope(alternate)) ||
            await playbackProblem(port, player, take.key, take.list, mixer.until)) return disarm();
        const next = await tick(mixer, saved, take, work, current);
        if (!current()) return;
        if (next === undefined) return disarm();
        if (next !== null) queueWork(port, player, saved, take, work, next);
      }).then(ran => { if (!ran) disarm(); }, disarm);
    });
  }

  async function tick(mixer: PlayerMixer, saved: PlayerMemory, take: TakeIdentity, work: ClipWork, current: () => boolean): Promise<number | null | undefined> {
    const { presentation } = take;
    const read = reader(mixer, take);
    const write = keyed(mixer, take.key);
    const send: PlayerSend = async (name, value) => current()
      ? write(name, value)
      : refused('The vMix playback changed before the timed action.');
    let row = await read();
    if (!row || (presentation.cover && work.boundaryAt === undefined) || (take.trim && row.positionMs < take.trim.inMs)) return;
    if (!presentation.cover) rememberSelection(take, row);
    const now = clock.now();
    const remaining = (take.trim?.outMs ?? row.durationMs) - row.positionMs;
    const trimReached = !!take.trim && reached(row, take.trim.outMs);
    const isTrimBoundary = take.armed && trimReached;
    const autoClear = take.armed && take.end === 'clear';
    const completed = row.state === 'Completed';
    if (take.armed && take.trim && completed && !isTrimBoundary) return;
    const clearDue = autoClear && (take.trim ? isTrimBoundary : completed);
    const outDue = work.out !== undefined && presentation.fade !== undefined && now >= presentation.fade.at + presentation.fade.duration;
    if (work.boundaryAt !== undefined || clearDue || outDue) {
      return endClear(mixer, saved, take, work, row, send, now);
    }
    if (row.state === 'Paused' && !work.out && !work.pausedAtBoundary) return;
    if (trimReached && (work.out || (take.armed && take.end === 'hold')) && !work.pausedAtBoundary) {
      const stopped = await pauseAt(row, read, send, mixer.until, take.trim!.outMs);
      if (!stopped) return;
      row = stopped;
      rememberSelection(take, stopped);
      work.pausedAtBoundary = true;
      take.armed = false;
    }
    if (isTrimBoundary && take.end === 'loop') {
      const continued = await restartLoop(mixer, take, row, send);
      return continued ? 1 : undefined;
    }
    if (autoClear && row.state === 'Running' && !work.out && presentation.fade?.kind !== 'end' && take.fadeOut !== undefined &&
        remaining > 0 && remaining <= take.fadeOut &&
        (!presentation.ramp || remaining >= VMIX_RAMP_REPLACEMENT_MS)) {
      const result = await ramp(presentation, send, 0, remaining);
      if (!result.ok) return;
      presentation.fade = { kind: 'end', from: presentation.alpha, to: 0, at: now, duration: remaining, clipAt: row.positionMs };
    }
    const fade = presentation.fade;
    let nextFrame: number | undefined;
    if (fade) {
      const frameAt = fade.clipAt === undefined ? now : fade.at + row.positionMs - fade.clipAt;
      const frame = fadeFrame(fade, frameAt);
      if (frame.alpha !== presentation.alpha) {
        const opening = take.trim && fade.kind === 'in' && presentation.alpha === 0 && frame.alpha > 0;
        const phase = opening ? presentationPhase(take, row) : undefined;
        const openingGuard = phase && { ...phase, muted: row.muted };
        if (opening && (!openingGuard || row.muted === undefined || !isPosition(await samplePosition(mixer, take, openingGuard)))) return;
        const result = await send('SetAlpha', frame.alpha);
        if (!result.ok) return;
        presentation.alpha = frame.alpha;
        if (openingGuard && await verifyReveal(mixer, take, send, openingGuard, { audio: false, alpha: true }) === undefined) return;
      }
      if (frame.nextAt !== undefined) {
        nextFrame = frame.nextAt - frameAt;
      } else if (fade.kind === 'in') {
        if (volumeAt(row.volume, take.fader)) {
          delete presentation.ramp;
          delete presentation.fade;
        } else if (now - fade.at - fade.duration < 500) {
          nextFrame = VMIX_FRAME_MS;
        } else {
          return;
        }
      }
    }
    const requestedFade = autoClear && !work.out && presentation.fade?.kind !== 'end' ? take.fadeOut ?? 0 : 0;
    const nextBoundary = remaining > requestedFade ? remaining - requestedFade : remaining;
    const waitsForTrim = !!take.trim && !work.pausedAtBoundary && (take.armed || !!work.out);
    const eventIn = waitsForTrim || autoClear ? (nextBoundary > 0 ? nextBoundary : VMIX_FRAME_MS) : undefined;
    if (nextFrame === undefined && eventIn === undefined) {
      stopWork(saved);
      return null;
    }
    return Math.min(nextFrame ?? Infinity, eventIn === undefined ? Infinity : Math.min(eventIn, VMIX_CLOCK_POLL_MS));
  }

  async function endClear(mixer: PlayerMixer, saved: PlayerMemory, take: TakeIdentity, work: ClipWork, row: VmixVideoList, send: PlayerSend, now: number): Promise<number | null | undefined> {
    const { presentation } = take;
    const needsSilence = !!work.out || take.fadeOut !== undefined || !!presentation.ramp;
    const boundary = work.out ? 0 : take.trim?.outMs ?? 0;
    const atEnd = (current: VmixVideoList) => reached(current, boundary) &&
      (!!work.out || !!take.trim || current.state === 'Completed');
    if (!atEnd(row)) return;
    work.boundaryAt ??= now;
    if (needsSilence) presentation.cover ??= {};
    const read = reader(mixer, take);
    if (presentation.alpha !== 0 && needsSilence) {
      if (!(await send('SetAlpha', 0)).ok) return;
      presentation.alpha = 0;
      const observed = await read();
      if (!observed || !atEnd(observed)) return;
      row = observed;
    }
    const stopped = await pauseAt(row, read, send, mixer.until, boundary);
    if (!stopped || !atEnd(stopped) || (stopped.state !== 'Paused' && stopped.state !== 'Completed')) return;
    if (needsSilence) {
      const priorStop = presentation.stoppedExit;
      if (priorStop && (priorStop.state !== stopped.state || priorStop.position !== stopped.positionMs)) return;
      presentation.stoppedExit ??= {
        instance: take.id, connectionId: work.connectionId, root: work.root,
        state: stopped.state, position: stopped.positionMs,
      };
    }
    if (needsSilence && (stopped.volume !== 0 || (presentation.ramp && presentation.ramp.target !== 0))) {
      if (now - work.boundaryAt >= VMIX_OUT_CONFIRMATION_MS) return;
      if (!work.quieting && (!presentation.ramp || presentation.ramp.target !== 0)) {
        const result = await ramp(presentation, send, 0, VMIX_RAMP_REPLACEMENT_MS);
        if (!result.ok) return;
        work.quieting = true;
      }
      return VMIX_FRAME_MS;
    }
    // One sample must still demonstrate every destructive precondition, including hard zero.
    const position = await samplePosition(mixer, take, {
      ...guardFor(take), states: [stopped.state], position: stopped.positionMs,
      boundary, fader: needsSilence ? 0 : undefined,
    });
    if (!isPosition(position) ||
        !(await send('ListRemoveAll')).ok || !(await confirmEmpty(mixer, take.key))) return;
    if (!await restoreEmptyMute(mixer, take, presentation, send)) return;
    delete presentation.ramp;
    delete presentation.fade;
    delete presentation.cover;
    delete presentation.stoppedExit;
    delete saved.take;
    stopWork(saved, { ...unchanged('vMix confirmed the player is empty.'), generation: saved.generation });
    return null;
  }

  async function startCovered(mixer: PlayerMixer, take: TakeIdentity, send: PlayerSend, restart = false): Promise<{ list: VmixVideoList; seek?: OwnSeek } | Failure> {
    let seek: OwnSeek | undefined;
    if (take.trim && restart) {
      const positioned = await stoppedSeek(mixer, take, take.trim, send);
      if ('error' in positioned) return positioned;
      seek = positioned;
    }
    const read = reader(mixer, take, { phase: { seek } });
    if (take.trim) {
      const position = seek?.positionMs;
      const stopped = await read();
      if (!stopped || stopped.state === 'Running' || !inSegment(stopped, take.trim) ||
          (position !== undefined && stopped.positionMs !== position)) return uncertain('confirming the stopped trim before Play');
    }
    const play = await send('Play');
    if (!play.ok) return play;
    // The acknowledged own Play leaves the frozen phase. It still needs fresh in-range proof.
    delete take.presentation.stoppedExit;
    const limit = Math.min(mixer.until, Date.now() + 500);
    while (Date.now() < limit) {
      const running = await read();
      if (!running) break;
      if (running.state === 'Running' && (!take.trim || inSegment(running, take.trim)) &&
          (seek?.positionMs === undefined || running.positionMs >= seek.positionMs)) return { list: running, seek };
      await poll(VMIX_FRAME_MS);
    }
    return uncertain('confirming the covered file playing in range');
  }

  async function revealCovered(
    mixer: PlayerMixer, take: TakeIdentity, send: PlayerSend, alpha: number,
    phase: PresentationPhase = { states: ['Running'], segment: take.trim },
    fadeIn?: number,
  ): Promise<VmixVideoList | Failure | undefined> {
    const { presentation } = take;
    const original = presentation.cover?.originalMute;
    if (original === undefined || (presentation.player === 'audio' && original)) return;
    const guard = { ...phase, muted: original };
    const opened = { audio: false, alpha: false };
    const currentMute = await readMute(mixer, presentation, take, phase);
    if (currentMute === undefined || (original && !currentMute)) return;
    // A trimmed entrance must start from the confirmed mute before it raises the fader.
    if (fadeIn !== undefined && take.trim && !currentMute) return;
    if (!original && currentMute) {
      if (!ownsMute(mixer, presentation, take) || !isPosition(await samplePosition(mixer, take, { ...phase, muted: true })) ||
          !await openMute(presentation, send)) return;
      opened.audio = true;
      const position = await observePosition(mixer, take, { muted: false }, readPosition);
      if (!isPosition(position) || (phase.segment && !withinSegment(position, phase.segment))) {
        await recloseRejectedReveal(mixer, take, send, phase, opened);
        disarmOccurrence(take);
        return;
      }
    }
    let position = await verifyReveal(mixer, take, send, guard, opened);
    if (position === undefined) return;
    if (presentation.alpha !== alpha) {
      if (!(await send('SetAlpha', alpha)).ok) return;
      presentation.alpha = alpha;
      opened.alpha = alpha > 0;
      position = await verifyReveal(mixer, take, send, guard, opened);
      if (position === undefined) return;
    }
    if (fadeIn !== undefined) {
      const at = clock.now();
      const fading = await ramp(presentation, send, take.fader, fadeIn);
      if (!fading.ok) return fading;
      if (take.trim) {
        position = await verifyReveal(mixer, take, send, { ...guard, fader: undefined }, opened);
        if (position === undefined) return;
      }
      presentation.fade = { kind: 'in', from: 0, to: 255, at, duration: Math.max(1, fadeIn) };
    }
    const revealed = {
      ...take.list, state: phase.states[0], positionMs: position, muted: guard.muted,
      volume: phase.fader === 0 ? 0 : undefined,
    };
    delete presentation.cover;
    if (phase.seek?.positionMs !== undefined) take.lastMeasuredPositionMs = phase.seek.positionMs;
    rememberSelection(take, revealed);
    return revealed;
  }

  async function settleCoveredLevel(
    mixer: PlayerMixer, take: TakeIdentity, send: PlayerSend, phase: OccurrenceGuard,
  ): Promise<Failure | undefined> {
    const { presentation } = take;
    if (presentation.cover?.originalMute === undefined && !await muteCover(mixer, presentation, send, take, phase)) {
      return uncertain('covering the surviving cue');
    }
    const read = reader(mixer, take, { phase });
    const current = await read();
    if (!current || (presentation.cover?.originalMute === false && !ownsMute(mixer, presentation, take))) {
      return uncertain('settling the surviving cue');
    }
    if (presentation.ramp || !volumeAt(current.volume, take.fader)) {
      const restored = await putVolume(presentation, send, take.fader, read, mixer.until, true);
      if (!restored.ok) return restored;
    }
  }

  async function restorePresentation(
    mixer: PlayerMixer, take: TakeIdentity, send: PlayerSend, phase: PresentationPhase,
  ): Promise<VmixVideoList | Failure> {
    const problem = await settleCoveredLevel(mixer, take, send, phase);
    if (problem) return problem;
    const revealed = await revealCovered(mixer, take, send, 255, { ...phase, fader: take.fader });
    if (!revealed) return uncertain('revealing the surviving cue');
    if ('error' in revealed) return revealed;
    delete take.presentation.fade;
    delete take.presentation.stoppedExit;
    return revealed;
  }

  async function restartLoop(mixer: PlayerMixer, take: TakeIdentity, row: VmixVideoList, send: PlayerSend) {
    const phase: OccurrenceGuard = { states: ['Running', 'Completed'], boundary: take.trim!.outMs };
    if (!await muteCover(mixer, take.presentation, send, { ...take, list: row }, phase)) return false;
    const read = reader(mixer, take);
    const atBoundary = await read();
    if (!atBoundary || !await pauseAt(atBoundary, read, send, mixer.until, take.trim!.outMs)) return false;
    const playing = await startCovered(mixer, take, send, true);
    if ('error' in playing) return false;
    const fade = take.presentation.fade;
    const frame = fade && fadeFrame(fade, clock.now());
    const fader = fade?.kind === 'in' && frame?.nextAt !== undefined ? undefined : take.fader;
    const revealed = await revealCovered(mixer, take, send, frame?.alpha ?? 255, {
      states: ['Running'], segment: take.trim, seek: playing.seek, fader,
    });
    return !!revealed && !('error' in revealed);
  }

  async function states(port: number, xml: VmixXml, until: number): Promise<SlotState[]> {
    const setup = await withinVmixDeadline(until, () => media.setup(port));
    const matches = VMIX_PLAYERS.map(player => ({ player, match: matchPlayer(xml, setup, player) }));
    if (matches.some(({ match }) => match && 'error' in match && !match.foreign)) {
      throw new Error('vMix did not identify both player selections.');
    }
    const readings = await Promise.all(matches.map(async ({ player, match }) => {
      const current = match && !('error' in match) ? match : undefined;
      const list = current?.list;
      const selected = list && selectedFile(list);
      const relative = selected ? await withinVmixDeadline(until, () => media.relativeFile(port, selected, true)) : undefined;
      const file = relative && playerForMedia(relative) === player ? relative : undefined;
      const take = memory(port, player).take;
      const source = take?.presented && file && selected && sameVmixPath(take.file, selected)
        ? await withinVmixDeadline(until, () => media.playerSourceFile(port, take.sourceName))
        : undefined;
      const playerSource = source && selected && sameVmixPath(source, selected) ? take?.sourceName : undefined;
      return { player, match, current, list, selected, file, playerSource };
    }));
    return readings.map(({ player, match, current, list, selected, file, playerSource }) => {
      const saved = reconcile(port, player, current);
      const attested = playerSource ? saved.take : undefined;
      const covered = current && saved.presentations.get(current.input.key)?.cover;
      const provisional = !saved.take?.presented && (covered || saved.take);
      const trim = list?.durationMs && attested?.trim;
      const start = trim ? trim.inMs : 0;
      const duration = trim ? trim.outMs - trim.inMs : list?.durationMs ?? 0;
      const producer: SlotState['producer'] = selected ? (file && !provisional ? (vmixMediaKind(file) === 'still' ? 'still' : 'video') : 'other') : match ? (current ? 'empty' : 'other') : 'empty';
      return {
        player, layer: 0, producer, generation: saved.generation,
        ...(producer === 'other' || producer === 'empty' ? { playerOccupied: producer === 'other' } : {}),
        paused: !provisional && !!file && list?.state === 'Paused',
        loop: !provisional && !!file && (attested?.trim && attested.armed ? attested.end === 'loop' : list?.loop ?? false),
        ...(file && list && !provisional ? {
          file, position: Math.max(0, Math.min(list.positionMs - start, duration)) / 1000,
          segment: { start: start / 1000, length: duration / 1000 },
          ...(list.state === 'Completed' ? { playerCompleted: true as const } : {}),
          ...(saved.take && playerSource ? { playerSource, instance: saved.take.id, ...(saved.take.cueId ? { cueId: saved.take.cueId } : {}) } : {}),
        } : {}),
      };
    });
  }

  async function readyPlayer(
    port: number, player: VmixPlayer, current: PlayerInput | undefined, setup: Setup, mixer: Mixer, saved: PlayerMemory, root: string,
  ): Promise<{ key: string; list: VmixVideoList } | Failure> {
    const title = VMIX_PLAYER_TITLE[player];
    let input = current?.input;
    const kept = setup.players[player];
    const reuse = current && kept?.key.toLowerCase() === current.input.key && kept.ready;
    if (!input) {
      if (setup.adding[player]) return refused('Bridge could not identify a previous ' + title + ' creation. Check the Video Lists in vMix and name the intended input ' + title + ' before trying again.');
      const attempt = randomUUID();
      await media.markAdding(port, player, attempt, true, mixer.until);
      const result = await mixer.send('AddInput', { Value: 'VideoList|' });
      if (!result.ok) {
        if (result.error.code === 'refused' || result.error.code === 'unreachable') {
          try {
            await media.markAdding(port, player, attempt, false, mixer.until);
          } catch {
            return { ...result, error: { ...result.error, detail: result.error.detail + ' Bridge could not clear the saved creation marker. Check vmix-setup.json.' } };
          }
        }
        return result;
      }
      input = await newList(mixer);
      if (!input) return uncertain('adding ' + title);
      saved.created = { key: input.key, attempt };
    }
    const key = input.key;
    const presentation = saved.presentations.get(key);
    const audioReady = (list: VmixVideoList) =>
      readyForPlayback(player, list) || (list.muted === true && ownsMute(mixer, presentation, { key, root, list }));
    if (!reuse) {
      await media.keepPlayer(port, player, key, false, mixer.until);
      delete saved.created;
      const before = await mixer.read();
      const list = before.ok && playbackList(before.value, key);
      if (!list) return uncertain('identifying ' + title + ' for setup');
      const problem = await playbackProblem(port, player, key, list, mixer.until);
      if (problem) return problem;
      for (const [name, value] of [
        ['SetInputName', title], ['AutoPlayOff'], ['AutoPauseOff'], ['AutoRestartOff'], ['AutoPlayNextOff'],
        ...(player === 'audio' ? [['AudioAutoOff'], ...(presentation?.cover ? [] : [['AudioOn']])] : []),
      ]) {
        const result = await mixer.send(name, { Input: key, ...(value !== undefined ? { Value: value } : {}) });
        if (!result.ok) return result;
      }
      const confirmed = await mixer.read();
      const prepared = confirmed.ok && playbackList(confirmed.value, key);
      if (!confirmed.ok || confirmed.value.shortTitles.get(key) !== title || !prepared ||
          !audioReady(prepared)) return uncertain('preparing ' + title);
      const preparedProblem = await playbackProblem(port, player, key, prepared, mixer.until);
      if (preparedProblem) return preparedProblem;
      await media.keepPlayer(port, player, key, true, mixer.until);
    }

    const fresh = await mixer.read();
    const latest = fresh.ok && playbackList(fresh.value, key);
    if (!latest) return reuse ? refused('vMix could not confirm the selected Video List. Check it before taking the cue.') : uncertain('preparing ' + title);
    const problem = await playbackProblem(port, player, key, latest, mixer.until);
    if (problem) return problem;
    if (!audioReady(latest)) {
      return reuse ? refused('vMix has not confirmed NoaCG Audio unmuted. Check its audio in vMix before taking the cue.') : uncertain('preparing ' + title);
    }
    return { key, list: latest };
  }


  function stageRead(port: number, player: VmixPlayer, mixer: Mixer, key: string, selected: (list: VmixVideoList) => boolean, mute?: boolean): ListRead {
    return async () => {
      const raw = await mixer.read();
      const list = raw.ok && playbackList(raw.value, key);
      if (!list || !selected(list) || !readyForPlayback(player, list, mute) ||
          await playbackProblem(port, player, key, list, mixer.until)) return;
      return list;
    };
  }

  async function takeCue(port: number, player: VmixPlayer, current: PlayerInput | undefined, setup: Setup, mixer: Mixer, action: Extract<PlayoutAction, { verb: 'take' }>, saved: PlayerMemory): Promise<VmixActResult> {
    const initialPath = await withinVmixDeadline(mixer.until, () => media.file(port, action.item.name));
    const root = setup.root ?? await withinVmixDeadline(mixer.until, () => media.folder(port));
    const prepared = await readyPlayer(port, player, current, setup, mixer, saved, root);
    if ('error' in prepared) return prepared;
    const { key, list: preparedList } = prepared;
    const playback = action.playback;
    const trimmed = playback?.trim !== undefined;
    const end = playback?.end ?? (action.loop ? 'loop' : 'hold');
    const loop = !trimmed && end === 'loop';
    const fadeIn = playback?.fadeIn === undefined ? undefined : Math.round(playback.fadeIn * 1000);
    const fadeOut = playback?.fadeOut === undefined ? undefined : Math.round(playback.fadeOut * 1000);
    const { fader, db } = gainSettings(playback?.gain);
    const timed = trimmed || fadeIn !== undefined || end === 'clear';
    const send = keyed(mixer, key);
    const snapshot = await mixer.read();
    const presentation = presentationFor(saved, player, key);
    const observed = snapshot.ok && playbackList(snapshot.value, key);
    if (!observed) return uncertain('setting up the Take');
    const currentProblem = await playbackProblem(port, player, key, observed, mixer.until);
    if (currentProblem) return currentProblem;
    const occurrence = { ...(saved.take?.key === key ? saved.take : undefined), key, root, list: observed, presentation };
    const repairingMute = observed.muted === true && ownsMute(mixer, presentation, occurrence);
    if ((!readyForPlayback(player, observed) && !repairingMute) || !sameSelection(preparedList, observed)) {
      return uncertain('setting up the Take');
    }
    const file = await withinVmixDeadline(mixer.until, () => media.file(port, action.item.name));
    if (!sameVmixPath(initialPath, file)) return refused('The vMix media path changed during Take. Check the folder and try again.');
    const coverMute = () => presentation.cover?.originalMute === undefined ? undefined : true;
    const generation = saved.generation;
    const stillCurrent = (take: TakeIdentity) => saved.generation === generation && (!take.owner || saved.take === take);
    // Keep the file checks upstream of this native-only witness. It also accepts legacy 0/0.
    const readStage = async (expected: VmixVideoList, { muted = coverMute(), fader, states, take }: OccurrenceGuard & { take?: TakeIdentity } = {}) => {
      const raw = await mixer.read();
      const list = raw.ok && playbackList(raw.value, key);
      if (!list || !sameSelection(expected, list) || list.loop !== expected.loop || (timed && list.durationMs !== expected.durationMs) ||
          !readyForPlayback(player, list, muted) || (states && !states.some(state => state === list.state)) ||
          (fader !== undefined && !volumeAt(list.volume, fader))) return;
      if (take && (!stillCurrent(take) || (timed && !hasTiming(list, take.file)) ||
          !confirmContinuity(take, list.positionMs, { states }, list.durationMs))) return;
      return list;
    };
    const before = await readStage(observed, { muted: observed.muted });
    if (!before) return uncertain('confirming the player before setting up the Take');
    const autoNext = await send('AutoPlayNextOff');
    if (!autoNext.ok) return autoNext;
    delete presentation.stoppedExit;
    const timedCover = trimmed || fadeIn !== undefined || !!presentation.cover || !!presentation.ramp ||
      !!presentation.fade || presentation.alpha !== 255;
    const v6Take = timed || playback?.gain !== undefined;
    const hidden = timedCover || (v6Take && before.items.length > 0 && saved.take?.key !== key);
    if (hidden && !await muteCover(mixer, presentation, send, { ...occurrence, list: before })) {
      return uncertain('covering the player before selection');
    }
    const audibleWhenReady = (list: VmixVideoList) => readyForPlayback(player, list, coverMute());
    const handoff = (from: VmixVideoList, options?: Parameters<typeof transition>[3]) =>
      timed || hidden ? transition(mixer, presentation, { ...occurrence, list: from }, options) : undefined;
    const stoppedStates = ['Paused', 'Completed'] as const;
    let predecessor = before;
    if (trimmed) {
      if (!await readStage(before)) return uncertain('confirming the player before Pause');
      const pause = await send('Pause');
      if (!pause.ok) return pause;
      const stopped = await observe(port, player, mixer, key, list => sameSelection(before, list) && list.state !== 'Running',
        { transition: handoff(before) });
      if (stopped && 'error' in stopped) return stopped;
      if (!stopped) return uncertain('pausing the list before a trimmed Take');
      predecessor = stopped;
    }
    const appended = [...before.items, file];
    if (!await readStage(predecessor, { states: trimmed ? stoppedStates : undefined })) {
      return uncertain('confirming the player before adding the file');
    }
    const added = await send('ListAdd', file);
    if (!added.ok) return added;
    const currentIndex = before.items.length ? before.selected : 1;
    const appendedInOrder = (list: VmixSelection) => list.selected === currentIndex && sameItems(list.items, appended);
    const addedList = await observe(port, player, mixer, key, appendedInOrder,
      { transition: handoff(before, {
        successor: list => list.loop === before.loop && appendedInOrder(list),
        continuesSelection: before.items.length ? appendedInOrder : undefined,
        after: before.items.length ? 'continuing' : 'selection',
      }) });
    if (addedList && 'error' in addedList) return addedList;
    if (!addedList || !audibleWhenReady(addedList)) return uncertain('adding the file');

    // vMix acknowledges Loop on an empty list without applying it.
    if (!await readStage(addedList)) return uncertain('confirming the player before setting its loop');
    const ending = await send(loop ? 'LoopOn' : 'LoopOff');
    if (!ending.ok) return ending;
    const sameAppend = (list: VmixVideoList) => sameSelection(list, addedList) && audibleWhenReady(list);
    // Stop polling if the occurrence changes while vMix applies the setting.
    const readyForSelect = (list: VmixVideoList) => sameAppend(list) && list.loop === loop && (!trimmed || list.state !== 'Running');
    const configured = await observe(port, player, mixer, key, list => !sameAppend(list) || readyForSelect(list),
      { transition: handoff(addedList, { successor: readyForSelect, loop }) });
    if (configured && 'error' in configured) return configured;
    if (!configured || !readyForSelect(configured)) return uncertain('setting the Take loop');
    const beforeSelect = stageRead(port, player, mixer, key, readyForSelect, coverMute());
    if (hidden) {
      if (presentation.alpha !== 0 || !await readStage(configured, { muted: true })) {
        return uncertain('confirming cover before settling the player level');
      }
      const volume = await putVolume(presentation, send, 0, beforeSelect, mixer.until, true);
      if (!volume.ok) return volume;
      if (presentation.cover) presentation.cover.zeroVolume = true;
    } else {
      if (!await readStage(configured)) return uncertain('confirming the player before setting alpha');
      const alpha = await send('SetAlpha', 255);
      if (!alpha.ok) return alpha;
      presentation.alpha = 255;
    }
    if (!await beforeSelect()) return uncertain('confirming the list before selection');

    const index = appended.length;
    const selected = (list: VmixVideoList) => list.selected === index && list.loop === loop && sameItems(list.items, appended);
    const coveredStage = hidden ? { muted: true, fader: 0 } : {};
    if (!await readStage(configured, { ...coveredStage, states: trimmed ? stoppedStates : undefined })) {
      return uncertain('confirming the player before selecting the file');
    }
    const selection = await send('SelectIndex', String(index));
    if (!selection.ok) return selection;
    const selectedAt = Date.now();
    const instance = (mixer.session ? mixer.session + '.' : '') + randomUUID();
    const successor: Occurrence = { key, list: configured, id: instance, presentation };
    const selectedList = await observe(port, player, mixer, key,
      list => selected(list) && (!trimmed || list.state !== 'Running') && (!timed || hasTiming(list, file)),
      {
        transition: handoff(configured, { successor: selected, after: 'selection' }),
        witness(list) {
          if (!selected(list)) return true;
          successor.list = list;
          return confirmContinuity(successor, list.positionMs, {});
        },
      });
    if (selectedList && 'error' in selectedList) return selectedList;
    if (!selectedList || !audibleWhenReady(selectedList)) return uncertain('selecting the requested file');
    const trim = playback?.trim && trimSegment(playback.trim, selectedList.durationMs);
    if (trimmed && !trim) return refused('The requested trim does not fit the measured vMix file length.');
    const started: TakeIdentity = {
      id: instance, cueId: action.cueId, sourceName: action.item.name, file, key, root, list: selectedList,
      trim, end, fadeOut, fader, presentation, presented: !hidden, armed: false,
      lastMeasuredPositionMs: successor.lastMeasuredPositionMs,
      timedConnectionId: timed ? mixer.connectionId : undefined,
    };
    if (timed || hidden) {
      const states = trimmed ? stoppedStates : ['Running', ...stoppedStates] as const;
      const position = await confirmSelectionPublication(mixer, started, states, selectedAt);
      if (!isPosition(position)) return uncertain('confirming the selected file before setting its level');
    }
    if (!hidden) {
      if (!await readStage(selectedList, { take: started })) return uncertain('confirming the selected file before setting its fader');
      const volume = await send('SetVolume', fader);
      if (!volume.ok) return volume;
    }
    const levelStage = { ...(hidden ? coveredStage : { fader: v6Take ? fader : undefined }), take: started };
    if (!await readStage(selectedList, levelStage)) return uncertain('confirming the selected file before setting its gain');
    const gain = await send('SetGain', db);
    if (!gain.ok) return gain;
    let playing: VmixVideoList | Failure | undefined;
    const playedStates = ['Running', 'Completed'] as const;
    if (trim) {
      const running = await startCovered(mixer, started, send, true);
      if ('error' in running) return running;
      playing = running.list;
      // The confirmed own seek and in-range Play start a new measured checkpoint.
      if (running.seek) started.lastMeasuredPositionMs = playing.positionMs;
    } else {
      const ready = hidden
        ? presentation.alpha === 0 && isPosition(await samplePosition(mixer, started, {
          ...coveredStage, states: ['Running', ...stoppedStates],
        }))
        : await readStage(selectedList, levelStage);
      if (!ready) return uncertain('confirming the selected file before Play');
      const play = await send('Play');
      if (!play.ok) return play;
      playing = await observe(port, player, mixer, key,
        list => selected(list) && list.state === 'Running' && (!timed || hasTiming(list, file)),
        {
          transition: handoff(selectedList, { successor: selected, allowUnknownTiming: !timed }),
          witness: list => !selected(list) || confirmContinuity(started, list.positionMs, {}, list.durationMs),
        });
      if (playing && !('error' in playing)) {
        playing = await readStage(playing, { ...levelStage, states: playedStates });
      }
    }
    if (playing && 'error' in playing) return playing;
    if (!playing || !audibleWhenReady(playing)) return uncertain('playing the file');
    rememberSelection(started, playing);
    started.owner = saved;
    saved.take = started;
    delete presentation.fade;

    // Remove only confirmed prefix entries. Retained entries from a partial Take stay in vMix.
    const partial = (result: Failure): Failure => ({ ...result, error: {
      ...result.error,
      detail: 'vMix was observed playing the requested file before the earlier items were removed. ' + result.error.detail,
    } });
    let removedAt: number | undefined;
    for (let remove = 1; remove < index; remove += 1) {
      if (!await readStage(started.list, { ...coveredStage, states: playedStates, take: started })) {
        return partial(uncertain('confirming the selected file before removing earlier items'));
      }
      const result = await send('ListRemove', '1');
      if (!result.ok) return partial(result);
      removedAt = Date.now();
      const expected = appended.slice(remove);
      const suffixSelection = (list: VmixSelection) => list.selected === index - remove && sameItems(list.items, expected);
      const suffix = (list: VmixVideoList) => list.loop === loop && suffixSelection(list);
      const prefixTransition = transition(mixer, presentation, started, {
        successor: suffix, continuesSelection: suffixSelection, preserveV5Partial: !timed && !hidden,
      });
      const after = await observe(port, player, mixer, key, list => suffix(list) &&
        (list.state === 'Running' || (list.state === 'Completed' && list.durationMs > 0 && list.positionMs >= list.durationMs)),
        { transition: prefixTransition });
      if (after && 'error' in after) return partial(after);
      if (!after || !stillCurrent(started)) return partial(uncertain('confirming the selected file after removing earlier items'));
      // Prefix removal can be observed even if the same selected input lost audio readiness.
      if (presentation.cover) started.list = after;
      else rememberSelection(started, after);
      if (!audibleWhenReady(after)) return uncertain('removing earlier items after the requested file was seen playing');
    }
    if ((timed || hidden) && (removedAt !== undefined || !trim)) {
      const position = await confirmSelectionPublication(mixer, started, playedStates, removedAt ?? selectedAt);
      if (!isPosition(position) || trim && !withinSegment(position, trim)) {
        return partial(uncertain('confirming the timed file after removing its earlier items'));
      }
    } else if (removedAt !== undefined && !await readStage(started.list, { states: playedStates, take: started })) {
      return partial(uncertain('confirming the selected file after removing earlier items'));
    }
    if (hidden && fadeIn === undefined) {
      const phase: PresentationPhase = { states: ['Running'], segment: trim };
      if (!isPosition(await samplePosition(mixer, started, { ...guardFor(started), ...phase }))) {
        return uncertain('confirming the covered file before restoring its level');
      }
      const readInRange = reader(mixer, started, { phase: { ...phase, fader: undefined }, allowUnknownDuration: !timed });
      const restore = await putVolume(presentation, send, fader, readInRange, mixer.until, true);
      if (!restore.ok) return restore;
      const revealed = await revealCovered(mixer, started, send, 255, { ...phase, fader });
      if (!revealed) return uncertain('revealing the selected file');
      if ('error' in revealed) return revealed;
      started.presented = true;
    }

    if (fadeIn !== undefined) {
      const current = await stageRead(port, player, mixer, key, list => sameSelection(started.list, list), coverMute())();
      if (!current || !hasTiming(current, file) || (current.state !== 'Running' && vmixMediaKind(file) !== 'still') ||
          (trim && !inSegment(current, trim))) {
        return uncertain('starting the cue fade');
      }
      const faded = await revealCovered(mixer, started, send, 0, { states: ['Running'], segment: trim, fader: 0 }, fadeIn);
      if (!faded) return uncertain('starting the cue fade');
      if ('error' in faded) return faded;
      started.presented = true;
    }
    if (!stillCurrent(started)) return partial(uncertain('confirming the Take is still current'));
    started.armed = timed && hasTiming(started.list, file);
    if (presentation.fade || trim || end === 'clear') attachWork(port, player, saved, started, mixer, root);
    return { ...unchanged('vMix confirmed the selected file playing.'), generation: saved.generation, instance };
  }

  async function act(port: number, player: VmixPlayer, action: VmixAction, mixer: Mixer): Promise<VmixActResult | { settled: Promise<VmixActResult> }> {
    if (/^basic(?:\s*hd)?$/i.test(mixer.before.edition)) return refused('vMix ' + mixer.before.edition + ' does not offer Video List.');
    const empty = action.verb === 'out' || action.verb === 'clear';
    const fadedOut = action.verb === 'out' && action.fadeOut !== undefined;
    const recovery = (empty && !fadedOut) || action.verb === 'pause';
    const [setup, alternate] = await withinVmixDeadline(mixer.until, () => media.playerSetups(port, player, recovery));
    const expectedInstance = 'expectedPlayerInstance' in action ? action.expectedPlayerInstance : undefined;
    let guardedInstance = expectedInstance;
    const match = (xml: VmixXml) => {
      const current = matchPlayer(xml, setup, player);
      if (alternate) {
        const other = matchPlayer(xml, alternate, player);
        if ((current && 'error' in current) || (other && 'error' in other) || current?.input.key !== other?.input.key) {
          throw new VmixPublicationUncertain('Bridge could not confirm the same vMix player while saving setup. Wait for the save to finish before trying again.');
        }
      }
      return current;
    };
    const changed = () => refused(VMIX_PLAYER_TITLE[player] + ' no longer holds the playback instance this action expected.');
    const ownedIn = (xml: VmixXml, instance = guardedInstance) => {
      const candidate = match(xml);
      const saved = reconcileObserved(port, player, candidate);
      if (instance && candidate && !('error' in candidate) && saved?.take?.presented && saved.take.id === instance) return candidate;
    };
    const canConfirmTiming = (list: VmixVideoList) => {
      const timedEnding = action.verb === 'ending' && expectedInstance !== undefined;
      return (!action.requireMeasuredPlayer && !fadedOut && !timedEnding && guardedInstance === expectedInstance) || hasTiming(list);
    };
    const rereadOwned = async (instance = guardedInstance) => {
      const latest = await mixer.read();
      const candidate = latest.ok && ownedIn(latest.value, instance);
      if (!candidate) return changed();
      return canConfirmTiming(candidate.list) ? candidate
        : refused('vMix did not confirm playback timing on ' + VMIX_PLAYER_TITLE[player] + '. Wait for the player to report it.');
    };
    const confirmOwned = (xml: VmixXml) => {
      try {
        const candidate = ownedIn(xml);
        return !!candidate && canConfirmTiming(candidate.list);
      } catch {
        // A function was already sent. An unreadable handover cannot confirm it.
        return false;
      }
    };
    let current = match(mixer.before);
    if (current && 'error' in current) {
      reconcileObserved(port, player, current);
      return current;
    }
    const created = memory(port, player).created;
    if (!current && !alternate && action.verb === 'take' && created && setup.adding[player] === created.attempt) {
      const input = mixer.before.inputs.find(candidate => candidate.key === created.key);
      const list = playbackList(mixer.before, created.key);
      if (input && list && !aliasesPeer(setup, player, input.key)) current = { input, list };
    }
    const saved = reconcile(port, player, current);
    if (expectedInstance !== undefined) {
      if (!saved.take?.presented || saved.take.id !== expectedInstance) return changed();
      const confirmed = await rereadOwned();
      if ('error' in confirmed) return confirmed;
      current = confirmed;
    }
    if (!current && action.verb !== 'take' && !empty) return refused(VMIX_PLAYER_TITLE[player] + ' has no selected file.');
    const selected = current && selectedFile(current.list);
    if (current && (action.verb === 'take' || action.verb === 'resume' || action.verb === 'ending' || fadedOut)) {
      const problem = await playbackProblem(port, player, current.input.key, current.list, mixer.until);
      if (problem) return problem;
      if (expectedInstance !== undefined) {
        const confirmed = await rereadOwned();
        if ('error' in confirmed) return confirmed;
        current = confirmed;
      }
    }
    if (action.verb === 'ending') {
      const expected = await withinVmixDeadline(mixer.until, () => media.file(port, action.item.name));
      if (!saved.take || !selected || !sameVmixPath(selected, expected)) return refused('That file is no longer the clip this Bridge started. Take the cue again.');
      if (expectedInstance === undefined && (saved.take.trim || saved.take.end === 'clear' || saved.work)) {
        return refused('A timed vMix ending requires its current playback instance.');
      }
      if (expectedInstance !== undefined) {
        const confirmed = await rereadOwned();
        if ('error' in confirmed) return confirmed;
        current = confirmed;
      }
    }
    if (!empty && action.verb !== 'take' && !selected) return refused(VMIX_PLAYER_TITLE[player] + ' has no selected file.');
    const presentation = current && saved.presentations.get(current.input.key);
    const stoppedExit = presentation?.stoppedExit;
    const transport = action.verb === 'pause' || action.verb === 'resume';
    const active = saved.take;
    if (current && active && (transport || action.verb === 'ending') &&
        (active.trim || presentation?.cover || presentation?.ramp || presentation?.fade)) {
      active.root = setup.root ?? await withinVmixDeadline(mixer.until, () => media.folder(port));
      ownsMute(mixer, presentation, { ...active, list: current.list });
    }
    const exiting = !!presentation && (!!stoppedExit || (presentation.fade ? presentation.fade.kind !== 'in' : presentation.ramp?.target === 0));
    const legacyExit = expectedInstance === undefined && transport && exiting;
    const canTransfer = !!presentation?.cover && !!stoppedExit && (transport || action.verb === 'ending');
    const coverProblem = () => refused('The vMix player is covered after an unconfirmed timed action. Take the cue again or clear the player.');
    if (presentation?.cover && !canTransfer && (action.verb === 'resume' || action.verb === 'ending' || fadedOut || (exiting && transport))) {
      return coverProblem();
    }
    let transferred: PresentationPhase | undefined;
    if (legacyExit || canTransfer) {
      guardedInstance ??= active?.id;
      if (!active || !guardedInstance) return refused('Bridge could not confirm the vMix cue whose fade would change.');
      const owned = await rereadOwned();
      if ('error' in owned) return owned;
      let phase = presentationPhase(active, owned.list);
      if (canTransfer) {
        const root = setup.root ?? await withinVmixDeadline(mixer.until, () => media.folder(port));
        if (!phase || stoppedExit.instance !== active.id || stoppedExit.connectionId !== mixer.connectionId || !sameVmixPath(stoppedExit.root, root) ||
            stoppedExit.state !== owned.list.state || stoppedExit.position !== owned.list.positionMs) return coverProblem();
        phase = { states: [stoppedExit.state], position: stoppedExit.position };
        transferred = phase;
      }
      if (!phase || !isPosition(await samplePosition(mixer, active, { ...guardFor(active), ...phase }))) {
        // A missed transfer predicate leaves an accepted Out under its own guarded checks.
        if (!saved.work?.out) disarmOccurrence(active);
        return refused('Bridge could not confirm the current playback phase of the vMix cue whose fade would change.');
      }
      current = owned;
    }
    if (action.verb === 'resume' && current && !readyForPlayback(player, current.list)) {
      const cover = presentation?.cover;
      if (!transferred || !saved.take || cover?.originalMute !== false || current.list.muted !== true ||
          !ownsMute(mixer, presentation, { ...saved.take, list: current.list })) {
        return refused('vMix has not confirmed NoaCG Audio unmuted. Check its audio in vMix before resuming the cue.');
      }
    }
    const trim = saved.take?.trim;
    if (action.verb === 'resume' && trim && (!current || !hasTiming(current.list) || !inSegment(current.list, trim))) {
      return refused('The vMix player is outside its measured trim. Take the cue again to play it.');
    }
    if (action.verb === 'out' && action.fadeOut !== undefined) {
      const take = saved.take;
      if (!current || !take || expectedInstance !== take.id) return changed();
      const duration = Math.max(take.presentation.ramp ? VMIX_RAMP_REPLACEMENT_MS : 1, Math.round(action.fadeOut * 1000));
      const fits = () => Date.now() + duration + VMIX_OUT_CONFIRMATION_MS < mixer.until;
      const tooLong = () => refused('The faded Out cannot finish within the vMix request deadline.');
      if (!fits()) return tooLong();
      const root = setup.root ?? await withinVmixDeadline(mixer.until, () => media.folder(port));
      const owned = await rereadOwned();
      if ('error' in owned) return owned;
      const phase = presentationPhase(take, owned.list);
      if (!phase || !isPosition(await samplePosition(mixer, take, { ...guardFor(take), ...phase }))) {
        if (!saved.work?.out) disarmOccurrence(take);
        return refused('vMix did not confirm the current playback phase for a faded Out.');
      }
      if (!fits()) return tooLong();
      supersedeWork(saved);
      const at = clock.now();
      const result = await ramp(take.presentation, keyed(mixer, take.key), 0, duration);
      if (!result.ok) return result;
      let finish!: (result: VmixActResult) => void;
      const settled = new Promise<VmixActResult>(resolve => { finish = resolve; });
      take.presentation.fade = { kind: 'out', from: take.presentation.alpha, to: 0, at, duration };
      const out: NonNullable<ClipWork['out']> = { finish, until: mixer.until };
      const work = attachWork(port, player, saved, take, mixer, root, {
        out, pausedAtBoundary: owned.list.state === 'Paused',
      });
      if (!work) return uncertain('starting the Out fade');
      out.expiry = setTimeout(() => {
        if (saved.work === work) stopWork(saved, uncertain('finishing the Out fade within the request deadline'));
      }, Math.max(0, mixer.until - Date.now()));
      out.expiry.unref();
      return { settled };
    }
    supersedeWork(saved);
    if (action.verb === 'take') return takeCue(port, player, current, setup, mixer, action, saved);
    if (!current) return { ...unchanged(VMIX_PLAYER_TITLE[player] + ' is empty.'), generation: saved.generation };

    const { key } = current.input;
    const expectedList = current.list;
    const take = saved.take;
    const generation = saved.generation;
    const endingOrResume = action.verb === 'ending' || action.verb === 'resume';
    const send = keyed(mixer, key);
    const nextEnd = action.verb === 'ending' ? action.playback?.end ?? 'hold' : undefined;
    const loop = nextEnd === 'loop' && !take?.trim;
    const verb = action.verb === 'ending' ? (loop ? 'LoopOn' : 'LoopOff') : action.verb === 'resume' ? 'Play' : 'Pause';
    let after: VmixVideoList | Failure | undefined;
    let emptyMuteSource: MediaOccurrence | undefined;
    let restoredPresentation: Pick<OccurrenceGuard, 'fader' | 'muted'> | undefined;
    let raw: string;
    if (action.verb === 'pause' && transferred) {
      after = expectedList;
      raw = 'vMix confirmed the selected file stopped.';
    } else if (action.verb === 'resume' && take && (take.trim || exiting)) {
      const observed = await reader(mixer, take, { phase: transferred })();
      if (!observed || (take.trim && !inSegment(observed, take.trim))) return uncertain('confirming the held file before resuming');
      const entrance = !exiting && take.presentation.fade?.kind === 'in' ? take.presentation.fade : undefined;
      const running: PresentationPhase = { states: ['Running'], segment: take.trim };
      if (observed.state === 'Running') {
        after = observed;
      } else {
        const frozen = transferred ?? presentationPhase(take, observed);
        if (!frozen || !await muteCover(mixer, take.presentation, send, { ...take, list: observed }, frozen)) return uncertain('covering the resumed clip');
        if (exiting) {
          const problem = await settleCoveredLevel(mixer, take, send, frozen);
          if (problem) return problem;
        }
        const playing = await startCovered(mixer, take, send);
        if ('error' in playing) return playing;
        if (entrance || exiting) {
          const frame = entrance && fadeFrame(entrance, clock.now());
          const fader = frame?.nextAt === undefined ? take.fader : undefined;
          const revealed = await revealCovered(mixer, take, send, frame?.alpha ?? 255, { ...running, fader });
          if (!revealed) return uncertain('revealing the resumed clip');
          if ('error' in revealed) return revealed;
          if (exiting) {
            delete take.presentation.fade;
            delete take.presentation.stoppedExit;
          }
          restoredPresentation = { fader, muted: revealed.muted };
          after = revealed;
        } else {
          const revealed = await restorePresentation(mixer, take, send, running);
          if ('error' in revealed) return revealed;
          restoredPresentation = { fader: take.fader, muted: revealed.muted };
          after = revealed;
        }
      }
      raw = 'vMix confirmed the selected file playing.';
    } else {
      const result = await send(verb);
      if (!result.ok) return result;
      raw = result.raw;
      if (empty) {
        if (presentation?.cover?.mute) {
          const root = setup.root ?? await withinVmixDeadline(mixer.until, () => media.folder(port));
          const source = { ...(take?.key === key ? take : undefined), key, root, list: expectedList };
          if (ownsMute(mixer, presentation, source) &&
              isPosition(await samplePosition(mixer, source, { states: ['Paused', 'Completed'], muted: true }))) {
            emptyMuteSource = source;
          }
        }
        if (expectedInstance !== undefined) {
          // The optional mute probe proves routing only. Recheck the selected clip after it.
          try {
            const confirmed = await rereadOwned();
            if ('error' in confirmed || confirmed.input.key !== key || confirmed.list.state === 'Running' ||
                !sameSelection(confirmed.list, expectedList) || saved.take !== take || take?.id !== expectedInstance) {
              return uncertain('checking the paused player before clearing it');
            }
            if (confirmed.list.muted !== true || !presentation?.cover?.mute) emptyMuteSource = undefined;
          } catch {
            return uncertain('checking the paused player before clearing it');
          }
        }
        const removed = await mixer.send('ListRemoveAll', { Input: key });
        if (!removed.ok) return removed;
      }
      const emptySuccessor = (list: VmixVideoList) => list.items.length === 0;
      const emptyTransition = emptyMuteSource && presentation
        ? transition(mixer, presentation, emptyMuteSource, { successor: emptySuccessor, after: 'empty' })
        : undefined;
      const requiredMute = take && guardFor(take).muted;
      const endingTransition: PlayerTransition | undefined = action.verb === 'ending' && guardedInstance ? {
        player, key, loop,
        classify(list) {
          if (!list || !sameSelection(list, expectedList) || list.durationMs !== expectedList.durationMs ||
              (requiredMute !== undefined && list.muted !== requiredMute)) return undefined;
          if (list.loop === loop) return 'continuing';
          if (list.loop === expectedList.loop) return 'predecessor';
        },
      } : undefined;
      after = await observe(port, player, mixer, key, list => {
        if (empty) return emptySuccessor(list);
        if (!sameSelection(list, expectedList)) return false;
        if (action.verb === 'ending') return list.loop === loop;
        return list.state === (action.verb === 'resume' ? 'Running' : 'Paused');
      }, {
        checkFiles: !recovery, transition: emptyTransition ?? endingTransition,
        stillOwned: !empty && guardedInstance !== undefined
          ? xml => confirmOwned(xml) && (!transferred || presentation?.stoppedExit === stoppedExit)
          : undefined,
      });
    }
    const unconfirmed = () => uncertain('confirming the current player after ' + verb);
    if (after && 'error' in after) return endingOrResume ? unconfirmed() : after;
    if (!after || (action.verb === 'resume' && !readyForPlayback(player, after))) {
      return uncertain(empty ? 'emptying the player' : verb);
    }
    // Resolve media scope before the native witness used for publication or covered restoration.
    let publicationRoot: string | undefined;
    const confirmPublication = async (expected: VmixVideoList, active: TakeIdentity) => {
      try {
        const fresh = await rereadOwned(active.id);
        if ('error' in fresh || fresh.input.key !== key || saved.take !== active || saved.generation !== generation) return;
        const list = fresh.list;
        const measured = guardedInstance !== undefined || active.timedConnectionId !== undefined;
        const passiveEnding = !measured && action.verb === 'ending';
        const muted = restoredPresentation?.muted ?? (passiveEnding ? expected.muted : guardFor(active).muted);
        const fader = restoredPresentation?.fader ?? guardFor(active).fader;
        const naturallyCompleted = action.verb === 'ending' && expected.state === 'Running' && !expected.loop &&
          list.state === 'Completed' && list.durationMs > 0 && list.positionMs === list.durationMs;
        if (!sameSelection(list, expected) || list.loop !== expected.loop ||
            (measured && (!hasTiming(list, active.file) || list.durationMs !== expected.durationMs)) ||
            (list.state !== expected.state && !naturallyCompleted) ||
            (expected.state !== 'Running' && list.positionMs !== expected.positionMs) ||
            (muted !== undefined && list.muted !== muted) || (fader !== undefined && !volumeAt(list.volume, fader)) ||
            (action.verb === 'resume' && (list.state !== 'Running' || (active.trim && !inSegment(list, active.trim))))) return;
        return list;
      } catch {
        return;
      }
    };
    if (endingOrResume && take) {
      try {
        publicationRoot = setup.root ?? await withinVmixDeadline(mixer.until, () => media.folder(port));
      } catch {
        return unconfirmed();
      }
      const proved = await confirmPublication(after, take);
      if (!proved || !sameVmixPath(publicationRoot, take.root)) return unconfirmed();
      after = proved;
    }
    if (empty) {
      delete saved.take;
      if (presentation) {
        if (emptyMuteSource && presentation.cover?.mute &&
            (!await confirmEmpty(mixer, key) || !await restoreEmptyMute(mixer, { ...emptyMuteSource, list: after }, presentation, send))) {
          return uncertain('restoring the emptied player audio');
        }
        delete presentation.cover;
        delete presentation.fade;
        delete presentation.stoppedExit;
        // A native ramp can continue on an empty input. A later Take must supersede it under cover.
      }
    } else if (take && saved.take === take) {
      const { presentation } = take;
      if (!presentation.cover) rememberSelection(take, after);
      else if (transferred) take.list = after;
      const entrance = !transferred && presentation.fade?.kind === 'in';
      if (guardedInstance && (!presentation.cover || transferred) && !entrance &&
          (presentation.alpha !== 255 || presentation.ramp || presentation.stoppedExit)) {
        const phase = transferred ?? presentationPhase(take, after);
        if (!phase) return uncertain('confirming the surviving cue');
        const revealed = await restorePresentation(mixer, take, send, phase);
        if ('error' in revealed) return revealed;
        after = revealed;
        if (endingOrResume) {
          restoredPresentation = { fader: take.fader, muted: revealed.muted };
          const proved = await confirmPublication(after, take);
          if (!proved) return unconfirmed();
          after = proved;
        }
      }
      if (nextEnd !== undefined && action.verb === 'ending') {
        take.end = nextEnd;
        take.fadeOut = action.playback?.fadeOut === undefined ? undefined : Math.round(action.playback.fadeOut * 1000);
      }
      if ((guardedInstance || trim && action.verb === 'resume') && (action.verb === 'resume' || nextEnd !== undefined)) {
        take.armed = after.state === 'Running' || (after.state === 'Completed' && nextEnd === 'clear');
      }
      const keepEntrance = !presentation.cover && entrance;
      if (!presentation.cover && (keepEntrance || take.armed && (take.trim || take.end === 'clear'))) {
        const root = publicationRoot ?? setup.root ?? await withinVmixDeadline(mixer.until, () => media.folder(port));
        attachWork(port, player, saved, take, mixer, root, { pausedAtBoundary: after.state === 'Paused' });
      }
    }
    return { ...unchanged(empty ? 'vMix confirmed the player is empty.' : raw), generation: saved.generation, instance: saved.take?.presented ? saved.take.id : undefined };
  }

  return {
    act, states, witnessSnapshot,
    unreadableSnapshot(port: number) {
      for (const player of VMIX_PLAYERS) {
        const saved = memories.get(port + '/' + player);
        if (saved) disarmWork(saved);
      }
    },
    folderChanged(port: number, root: string) {
      for (const player of VMIX_PLAYERS) {
        const saved = memories.get(port + '/' + player);
        for (const presentation of saved?.presentations.values() ?? []) {
          const cover = presentation.cover;
          if (cover?.mute && !sameVmixPath(cover.mute.root, root)) delete cover.mute;
        }
        if (saved?.work && !sameVmixPath(saved.work.root, root)) disarmWork(saved);
      }
    },
    close() {
      for (const saved of memories.values()) stopWork(saved);
    },
  };
}
