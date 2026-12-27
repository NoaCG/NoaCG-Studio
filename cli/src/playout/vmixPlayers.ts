// The two players of the vMix adapter: what a verb on a clip sends, and what this Bridge times itself. Nothing here
// may import Node: a practice page plays by this same file (docs/BRIDGE.md, "The files a practice page runs").

import type { VmixAction } from './action.js';
import type { ActResult, AdapterResult } from './adapters/casparcgLogic.js';
import { vmixMediaKind, type AgentError, type MediaPlayback, type PlayoutAction, type SequenceEntry, type SlotState, type VmixInput, type VmixPlayer } from './protocol.js';
import { VMIX_PLAYERS, VMIX_PLAYER_TITLE, vmixMediaName, VmixDeadline, VmixPublicationUncertain, withinVmixDeadline, type VmixMedia, type VmixPortSetup } from './vmixMediaRules.js';
import type { VmixVideoList, VmixXml } from './vmixState.js';
import { alphaAt, clipSegment, lengthNeeded, lengthProblem, vmixClock, vmixLevel, VMIX_FADE_STEP_MS, VMIX_FRAME_MS, VMIX_WATCH_MS, type AlphaRamp, type ClipLength, type VmixClock } from './vmixClipTimer.js';

type Failure = { ok: false; error: AgentError };
type PlayerMatch = PlayerInput | (Failure & { foreign?: true }) | undefined;
export type VmixActResult = ActResult & { generation?: number; instance?: string };

interface Mixer {
  before: VmixXml;
  until: number;
  session?: string;
  /** The first file's length, read off the file before the turn (`fileLength`). */
  lengthMs?: number;
  read: () => Promise<AdapterResult<VmixXml>>;
  send: (name: string, params: Record<string, string>) => Promise<AdapterResult<null>>;
}
/** What a timed step gets: the per-port turn's reads and functions, without a starting snapshot. */
export type VmixLink = Pick<Mixer, 'until' | 'read' | 'send'>;
/** Run one timed step inside the adapter's per-port turn. `false`: no connection now, nothing sent.
 *  `closed`: the adapter has stopped. */
export type VmixTurn = (port: number, run: (link: VmixLink) => Promise<void>) => Promise<boolean | 'closed'>;
interface PlayerInput {
  input: VmixInput;
  list: VmixVideoList;
}

/** An alpha fade under way. `unansweredSince`: when a fade in's steps stopped getting an answer. */
type Ramp = AlphaRamp & { clear?: true; unansweredSince?: number };

/** How a take plays beyond Play: run by this Bridge against vMix's reported position. */
interface Timing {
  inMs: number;
  /** The out point in the file, when trimmed. Absent: the file's own end. */
  outMs?: number;
  /** A trimmed take loops through the Bridge: vMix's own Loop would go back to the file's start. */
  trimmed: boolean;
  /** `next`: Play next selects the following file of the take's sequence here. */
  end: 'hold' | 'clear' | 'loop' | 'next';
  fadeOutMs?: number;
  /** Paused by this Bridge at its out point. */
  held?: true;
  /** The alpha this Bridge last set; on the audio player, how far a fade to a Clear has come. */
  alpha: number;
  /** The fader position this Bridge set for the take. Absent: the vMix operator's own, untouched. */
  fader?: number;
  /** Paused during its fade to the Clear at the end: Resume plays on from there, and the fade too. */
  fadePaused?: true;
  /** A running alpha fade; `clear` empties the player at its end. */
  ramp?: Ramp;
  /** An accepted Out is fading the file off, until the player is empty or the fade is given up. */
  leaving?: true;
  /** Each restart of a timed loop takes a new number; an older loop stops at its next step. */
  endWatch: number;
  rampWatch: number;
  /** When timed steps first found no connection to vMix, since the last that had one. */
  unreachableSince?: number;
}

/** Play next on a player: the files in order, the one on air, and whether the first follows the
 *  last. Run by this Bridge: at each file's out point it selects the next one (`playNext`). */
interface Sequence {
  entries: SequenceEntry[];
  index: number;
  loop: boolean;
  /** The length of the file after the one on air, read while that one plays (`fileLength`). */
  nextLengthMs?: number;
}

/** How far a Take got: its file sent to vMix, the player hidden and paused for it, its Play sent. */
interface Progress {
  added?: string;
  hidden: boolean;
  playing: boolean;
}

/** A Take that starts or continues a sequence; a switch keeps the sequence's instance. */
interface SequenceStart {
  sequence: Sequence;
  instance?: string;
}

interface TakeIdentity {
  id: string;
  /** Present while a file follows this one. The last file of a sequence that does not loop has
   *  none: it ends by its own ending. */
  sequence?: Sequence;
  /** A switch that failed after sending ListAdd may have left this file listed after the take's
   *  own, unconfirmed: a reading that shows it there, with the take's file still selected, is
   *  still this take. */
  mayFollow?: string;
  timing: Timing;
  cueId?: string;
  sourceName: string;
  file: string;
  key: string;
  list: VmixVideoList;
  lastMeasuredPositionMs?: number;
}
interface PlayerMemory {
  generation: number;
  /** The player's verbs not yet done, and how to cut short a Take's wait for its file. */
  line: number;
  hurry?: () => void;
  take?: TakeIdentity;
  created?: { key: string; attempt: string };
  /** This Bridge moved the player's volume or gain away from unity: the next Take resets it. Kept with
   *  the player's setup too; undefined until this Bridge process has read or set it. */
  levelTouched?: boolean;
}

const failure = (code: AgentError['code'], detail: string): Failure => ({ ok: false, error: { hop: 'target', code, detail } });
const refused = (detail: string) => failure('refused', detail);
const uncertain = (what: string) => failure('uncertain', 'vMix accepted ' + what + ', but Bridge could not confirm the result. Check vMix before trying again.');
const unchanged = (raw: string): VmixActResult => ({ ok: true, raw, value: {} });
const selectedFile = (list: VmixVideoList) => list.items[list.selected - 1];
const otherPlayer = (player: VmixPlayer): VmixPlayer => player === 'clips' ? 'audio' : 'clips';
const poll = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const POLL_MS = 125;
/** What a Take that waits for its file's length leaves of its deadline for vMix: this, or half of
 *  what was left when that is less. */
const VMIX_STEPS_MS = 2_000;
/** The longest a Take waits for that length once its file has opened, or another verb waits behind it. */
const LENGTH_READ_MS = 2_000;
/** The longest reading the length of a sequence's next file may take. */
const NEXT_LENGTH_READ_MS = 30_000;
/** How long a level may take to be noted on disk, and how long a verb waits for that. */
const LEVEL_NOTE_MS = 7_000;
const LEVEL_NOTE_WAIT_MS = 1_000;
/** How far the length vMix reports may be from the one read off the file, for a fade that fills it. */
const LENGTH_SLACK_MS = 100;
/** Timed steps that find no connection to vMix for this long stop. */
const VMIX_GIVE_UP_MS = 5_000;

function readyForPlayback(player: VmixPlayer, list: VmixVideoList): boolean {
  return player === 'clips' || list.muted === false;
}

function playerForMedia(name: string): VmixPlayer | undefined {
  const kind = vmixMediaKind(name);
  if (kind) return kind === 'audio' ? 'audio' : 'clips';
}

export function unsupportedPlayerAction(action: PlayoutAction, player: VmixPlayer): string | undefined {
  if (action.verb === 'update' || action.verb === 'next') return action.verb;
  if ('expectedOverlayInput' in action && action.expectedOverlayInput !== undefined) return 'an overlay expectation on a player';
  if ('item' in action && action.item && action.item.kind !== 'media') return action.item.kind;
  if (action.verb === 'sequence') {
    // Every file is checked as its own Take would be, before anything is sent.
    for (const entry of action.entries) {
      if (entry.item.kind !== 'media') return entry.item.kind;
      if (vmixMediaKind(entry.item.name) === 'still') return 'a still in a sequence';
      const problem = unsupportedMedia(entry.item.name, entry.playback, player);
      if (problem) return problem;
    }
    return;
  }
  if (action.verb === 'take') {
    if (action.imageFit !== undefined) return 'image fit';
    if (action.data && Object.keys(action.data).length) return 'template data';
    if (action.loop && action.playback?.end && action.playback.end !== 'loop') return 'conflicting endings';
  }
  if (action.verb === 'ending' && action.then !== undefined) return 'a sequence';
  if (action.verb === 'take' || action.verb === 'ending') return unsupportedMedia(action.item.name, action.playback, player);
}

/** What a player cannot play of one file and its settings, by name. */
function unsupportedMedia(name: string, playback: MediaPlayback | undefined, player: VmixPlayer): string | undefined {
  const trim = playback?.trim;
  if (trim && trim.out !== undefined && trim.out <= (trim.in ?? 0)) return 'a trim out point at or before its in point';
  const length = trim?.out !== undefined ? trim.out - (trim.in ?? 0) : undefined;
  if (length !== undefined && (playback?.fadeIn ?? 0) > length) return 'a fade in longer than the trimmed clip';
  if (length !== undefined && (playback?.fadeOut ?? 0) > length) return 'a fade out longer than the trimmed clip';
  if (playback?.gain !== undefined && !vmixLevel(playback.gain)) return 'a level of ' + (20 * Math.log10(playback.gain)).toFixed(1) + ' dB';
  if (playback?.fadeOut !== undefined && playback.end !== 'clear') return 'a fade out without Clear at the end';
  if (!vmixMediaName(name)) return 'a path outside the media folder';
  const expectedPlayer = playerForMedia(name);
  if (!expectedPlayer) return 'this media type';
  if (player !== expectedPlayer) return 'this media type on ' + VMIX_PLAYER_TITLE[player];
  const p: MediaPlayback | undefined = playback;
  if (vmixMediaKind(name) === 'still' && (p?.end === 'clear' || p?.fadeOut !== undefined ||
      p?.trim !== undefined || p?.fadeIn !== undefined || p?.gain !== undefined)) {
    return 'trim, fades, level or Clear at the end on a still';
  }
}

/** One file of a sequence as the Take that plays it. */
function entryTake(player: VmixPlayer, entry: SequenceEntry): Extract<PlayoutAction, { verb: 'take' }> {
  return {
    verb: 'take', slot: { adapter: 'vmix', player }, item: entry.item,
    ...(entry.cueId ? { cueId: entry.cueId } : {}), ...(entry.playback ? { playback: entry.playback } : {}),
  };
}

const nextIndex = ({ entries, index }: Sequence) => index + 1 < entries.length ? index + 1 : 0;

/** The files still to play after the one on air, in the order they play from here. */
function comingUp({ entries, index, loop }: Sequence): NonNullable<SlotState['sequence']> {
  return loop ? { next: [...entries.slice(index + 1), ...entries.slice(0, index)], loop: true } : { next: entries.slice(index + 1) };
}

function readablePlayback(list: VmixVideoList): boolean {
  if (!['Running', 'Paused', 'Completed'].includes(list.state)) return false;
  return list.items.length
    ? list.selected >= 1 && list.selected <= list.items.length && list.positionMs <= list.durationMs
    : list.selected <= 1 && list.positionMs === 0 && list.durationMs === 0;
}

function playbackList(xml: VmixXml, key: string): VmixVideoList | undefined {
  const list = xml.lists.get(key);
  return list && readablePlayback(list) ? list : undefined;
}

function matchPlayer(xml: VmixXml, setup: VmixPortSetup, player: VmixPlayer): PlayerMatch {
  const label = VMIX_PLAYER_TITLE[player];
  const saved = setup.players[player]?.key.toLowerCase();
  const other = setup.players[otherPlayer(player)]?.key.toLowerCase();
  let input = xml.inputs.find(candidate => candidate.key === saved);
  if (!input) {
    const names = xml.inputs.filter(candidate => xml.shortTitles.get(candidate.key) === label);
    const displayConflict = xml.inputs.some(candidate => xml.shortTitles.get(candidate.key) !== label &&
      (candidate.title === label || candidate.title.startsWith(label + ' - ')));
    if (names.length > 1 || displayConflict) return refused('vMix did not identify one input as ' + label + '. Check the inputs in vMix.');
    [input] = names;
  }
  if (!input) return;
  if (input.key === other) return refused(label + ' does not identify its own vMix Video List.');
  if (input.type !== 'VideoList') return { ...refused(label + ' does not identify its own vMix Video List.'), foreign: true };
  const list = playbackList(xml, input.key);
  if (!list) {
    return refused('vMix did not report the list state for ' + label + '. Check the input in vMix.');
  }
  return { input, list };
}

function rememberSelection(take: TakeIdentity, list: VmixVideoList): void {
  take.list = list;
  if (list.durationMs > 0) take.lastMeasuredPositionMs = list.positionMs;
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

export function createVmixPlayers(media: VmixMedia, options: {
  turn?: VmixTurn; clock?: VmixClock; log?: (line: string) => void;
  clipLength?: ClipLength;
} = {}) {
  const sameVmixPath = media.samePath;
  function sameItems(a: readonly string[], b: readonly string[]): boolean {
    return a.length === b.length && a.every((file, i) => sameVmixPath(file, b[i]));
  }

  function sameSelection(a: VmixVideoList, b: VmixVideoList): boolean {
    return a.selected === b.selected && sameItems(a.items, b.items);
  }

  const memories = new Map<string, PlayerMemory>();
  const clock = options.clock ?? vmixClock;
  const log = options.log ?? (() => {});
  /** Timed steps running now (not waiting on the clock), for `settled`. */
  const running = new Set<Promise<void>>();
  /** The last level note, while it is being saved. */
  let noting: Promise<void> | undefined;

  function memory(port: number, player: VmixPlayer): PlayerMemory {
    const id = port + '/' + player;
    let saved = memories.get(id);
    if (!saved) {
      saved = { generation: 0, line: 0 };
      memories.set(id, saved);
    }
    return saved;
  }

  /** Note that the player's level is away from unity, or back at it. Saved beside the player's own
   *  functions: a slow disk holds back no fade. */
  function noteLevel(port: number, player: VmixPlayer, touched: boolean): void {
    memory(port, player).levelTouched = touched;
    const saving = media.keepLevelTouched(port, player, touched, Date.now() + LEVEL_NOTE_MS).catch(error =>
      log(VMIX_PLAYER_TITLE[player] + ': its level could not be noted. ' + (error instanceof Error ? error.message : String(error))));
    noting = saving;
    running.add(saving);
    void saving.finally(() => {
      running.delete(saving);
      if (noting === saving) noting = undefined;
    });
  }

  /** Read the setup after any level note, so the read does not get in the way of its save. A disk
   *  slower than the wait holds nothing back: the note leaves the player's keys as they were. */
  async function readSetup<T>(until: number, read: () => Promise<T>): Promise<T> {
    if (noting) await Promise.race([noting, poll(LEVEL_NOTE_WAIT_MS)]);
    return withinVmixDeadline(until, read);
  }

  /** Put a verb in its player's line, and stop a Take already there from waiting long for its file:
   *  an Out pressed behind it must not stand still. Call the answer once the verb is done. */
  function joinLine(port: number, player: VmixPlayer): () => void {
    const saved = memory(port, player);
    saved.line += 1;
    saved.hurry?.();
    return () => { saved.line -= 1; };
  }

  /**
   * The length of the file a verb starts, where its settings need one: read off the file, without
   * touching vMix. Called outside the port's turn, so the clip on air keeps its out point and fades
   * meanwhile. Undefined: not needed, or no sure length in time, and vMix's own decides after
   * selecting. Refused when the disk has delivered nothing of the file in time: vMix could not have
   * played it either, and selecting it would have stopped the clip on air.
   */
  async function fileLength(port: number, player: VmixPlayer, action: VmixAction, until: number): Promise<number | Failure | undefined> {
    const first = action.verb === 'take' ? action : action.verb === 'sequence' ? action.entries[0] : undefined;
    if (!first) return;
    const saved = memory(port, player);
    let answered = false;
    let end = until - Math.min(VMIX_STEPS_MS, (until - Date.now()) / 2);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expire = () => {};
    const expired = new Promise<'expired'>(resolve => { expire = () => resolve('expired'); });
    const endBy = (at: number) => {
      end = Math.min(end, at);
      clearTimeout(timer);
      timer = setTimeout(expire, Math.max(0, end - Date.now()));
    };
    const soon = () => endBy(Date.now() + LENGTH_READ_MS);
    const reading = new AbortController();
    saved.hurry = soon;
    if (saved.line > 1) soon();
    else endBy(end);
    try {
      const length = await Promise.race([expired, readLength(port, first, reading.signal, () => {
        if (reading.signal.aborted) return;
        answered = true;
        soon();
      })]);
      if (length !== 'expired') return length;
      if (!answered) return refused(first.item.name + ' took too long to open, so nothing was sent to vMix. Its disk or network share may have been asleep: try again.');
    } finally {
      clearTimeout(timer);
      delete saved.hurry;
      reading.abort();
    }
  }

  /** Undefined where the settings fit any file, and for a file without a sure length. */
  async function readLength(
    port: number, { item, playback }: Pick<SequenceEntry, 'item' | 'playback'>, signal: AbortSignal, answered = () => {},
  ): Promise<number | undefined> {
    const enoughMs = lengthNeeded(playback);
    if (!enoughMs) return;
    try {
      return await options.clipLength?.(await media.file(port, item.name), { enoughMs, answered, signal });
    } catch {
      return;
    }
  }

  function reconcile(port: number, player: VmixPlayer, current: PlayerInput | undefined): PlayerMemory {
    const saved = memory(port, player);
    const take = saved.take;
    if (!take) return saved;
    if (take.mayFollow && current?.input.key === take.key && current.list.selected === take.list.selected &&
        sameItems(current.list.items, [...take.list.items, take.mayFollow])) {
      take.list = { ...take.list, items: current.list.items };
    }
    delete take.mayFollow;
    if (!current || current.input.key !== take.key || !sameSelection(current.list, take.list) ||
        (!current.list.loop && current.list.durationMs > 0 && take.lastMeasuredPositionMs !== undefined &&
          current.list.positionMs + 750 < take.lastMeasuredPositionMs)) {
      delete saved.take;
    } else {
      rememberSelection(take, current.list);
    }
    return saved;
  }

  function reconcileObserved(port: number, player: VmixPlayer, candidate: PlayerMatch): PlayerMemory | undefined {
    if (candidate && 'error' in candidate) {
      return candidate.foreign ? reconcile(port, player, undefined) : undefined;
    }
    return reconcile(port, player, candidate);
  }

  // ── Timed playback: the out point, the Clear at the end, the fades ─────────────────────────
  // Each step runs in the adapter's per-port turn, and first checks that the player still holds the
  // take it was started for: an Out, a new Take (even of the same file) or a restart of the step
  // replaces that take or its number, and the step then sends nothing. A function without a usable
  // answer ends the step for good and is never sent again. The one exception is the alpha of a fade
  // in (rampStep): giving up there would leave a playing clip see-through on air.

  function schedule(delayMs: number, step: () => Promise<void>): void {
    const run = () => {
      const work = step().catch(error => log('a timed vMix step failed: ' + (error instanceof Error ? error.message : String(error))));
      running.add(work);
      void work.finally(() => running.delete(work));
    };
    if (delayMs <= 0) run();
    else void clock.wait(delayMs).then(run);
  }

  const holds = (port: number, player: VmixPlayer, take: TakeIdentity) => memory(port, player).take === take;

  function needsEndWatch(timing: Timing): boolean {
    return timing.end === 'clear' || timing.end === 'next' || (timing.outMs !== undefined && timing.end === 'hold') || (timing.end === 'loop' && timing.trimmed);
  }

  /** Play next ends on this take: it ends by Hold from here, at its out point when it has one. A
   *  switch already planned finds no sequence and sends nothing. */
  function endSequence(take: TakeIdentity): void {
    if (!take.sequence) return;
    delete take.sequence;
    if (take.timing.end !== 'next') return;
    take.timing.end = 'hold';
    if (!needsEndWatch(take.timing)) take.timing.endWatch += 1;
  }

  function watchEnd(port: number, player: VmixPlayer, take: TakeIdentity): void {
    const token = ++take.timing.endWatch;
    if (options.turn && needsEndWatch(take.timing)) schedule(0, () => endStep(port, player, take, token));
  }

  function ramp(port: number, player: VmixPlayer, take: TakeIdentity, next: Ramp): void {
    take.timing.ramp = next;
    const token = ++take.timing.rampWatch;
    if (options.turn) schedule(0, () => rampStep(port, player, take, token));
  }

  /** End both timed loops of a take: their next step sends nothing. */
  function cancelTiming(timing: Timing): void {
    timing.endWatch += 1;
    timing.rampWatch += 1;
    delete timing.ramp;
    delete timing.leaving;
  }

  function stopped(player: VmixPlayer, take: TakeIdentity, detail: string): void {
    cancelTiming(take.timing);
    endSequence(take);
    log(VMIX_PLAYER_TITLE[player] + ': ' + detail + ' Bridge stopped timing ' + take.sourceName + '.');
  }

  /** No connection to vMix for a timed step: after a few seconds of that, timing stops for good. */
  function unreachable(player: VmixPlayer, take: TakeIdentity): boolean {
    const since = take.timing.unreachableSince ??= clock.now();
    if (clock.now() - since < VMIX_GIVE_UP_MS) return false;
    stopped(player, take, 'vMix could not be reached for ' + VMIX_GIVE_UP_MS / 1000 + ' seconds.');
    return true;
  }

  /** Pause and empty the player, as Out does, at the end of a take that clears. */
  async function clearAtEnd(port: number, player: VmixPlayer, take: TakeIdentity, link: VmixLink): Promise<void> {
    for (const name of ['Pause', 'ListRemoveAll']) {
      const sent = await link.send(name, { Input: take.key });
      if (!sent.ok) return stopped(player, take, sent.error.detail);
    }
    const empty = await observe(port, player, link, take.key, list => list.items.length === 0, false);
    if (!empty || 'error' in empty) return stopped(player, take, 'vMix did not confirm the player empty at the end.');
    const saved = memory(port, player);
    delete saved.take;
    saved.generation += 1;
    // Back to vMix's unity for the next Take, so a restarted Bridge does not inherit a faded player.
    if (saved.levelTouched) {
      for (const [name, value] of [['SetVolume', '100'], ['SetGain', '0']]) {
        const sent = await link.send(name, { Input: take.key, Value: value });
        if (!sent.ok) return log(VMIX_PLAYER_TITLE[player] + ': ' + sent.error.detail);
      }
      noteLevel(port, player, false);
    }
  }

  /** Start the fade to nothing that ends in a Clear: the volume natively, the picture in steps. */
  async function fadeToClear(port: number, player: VmixPlayer, take: TakeIdentity, link: VmixLink, durationMs: number): Promise<AdapterResult<null>> {
    const { timing } = take;
    timing.endWatch += 1;
    noteLevel(port, player, true);
    if (timing.fadePaused && timing.fader !== undefined) {
      // vMix's own sound fade ran on during the pause: back to where the picture is. A level this
      // Bridge did not set is not known, so that sound stays faded rather than come back too loud.
      const back = await link.send('SetVolume', { Input: take.key, Value: String(Math.round(timing.fader * timing.alpha / 255)) });
      if (!back.ok) return back;
    }
    delete timing.fadePaused;
    const sent = await link.send('SetVolumeFade', { Input: take.key, Value: '0,' + Math.round(durationMs) });
    if (!sent.ok) return sent;
    ramp(port, player, take, { from: take.timing.alpha, to: 0, at: clock.now(), durationMs, clear: true });
    return sent;
  }

  /** Read vMix and reconcile the take's own input, by key: gone, no longer a Video List or another
   *  selection ends the take (`holds` turns false). `unread`: no usable reading, nothing changed. */
  async function observeTake(port: number, player: VmixPlayer, take: TakeIdentity, link: VmixLink): Promise<'unread' | undefined> {
    const reading = await link.read();
    if (!reading.ok) return 'unread';
    const input = reading.value.inputs.find(candidate => candidate.key === take.key);
    const observed = input?.type === 'VideoList' ? playbackList(reading.value, take.key) : undefined;
    if (input?.type === 'VideoList' && !observed) return 'unread';
    reconcile(port, player, input && observed ? { input, list: observed } : undefined);
  }

  async function endStep(port: number, player: VmixPlayer, take: TakeIdentity, token: number): Promise<void> {
    const current = () => holds(port, player, take) && take.timing.endWatch === token;
    if (!current()) return;
    let next: number | undefined;
    const ran = await options.turn!(port, async link => {
      if (!current()) return;
      const held = await observeTake(port, player, take, link);
      // Nothing was sent: read again at the next step.
      if (held === 'unread') {
        next = VMIX_WATCH_MS;
        return;
      }
      if (!current()) return;
      const list = take.list;
      const timing = take.timing;
      const outAt = timing.outMs ?? list.durationMs;
      if (list.state === 'Paused') {
        next = VMIX_WATCH_MS;
        return;
      }
      const position = list.positionMs;
      // Play next from a file's own end waits for vMix to report it Completed, on its last frame.
      const fileEnd = timing.end === 'next' && timing.outMs === undefined;
      const atEnd = list.state === 'Completed' || (!fileEnd && position >= outAt - VMIX_FRAME_MS);
      const fadeFrom = timing.end === 'clear' && timing.fadeOutMs ? outAt - timing.fadeOutMs : undefined;
      if (fadeFrom !== undefined && !atEnd && position >= fadeFrom - VMIX_FRAME_MS) {
        const faded = await fadeToClear(port, player, take, link, outAt - position);
        if (!faded.ok) stopped(player, take, faded.error.detail);
        return;
      }
      if (atEnd) {
        if (timing.end === 'next') {
          // Nothing past a trimmed out point airs while the next file is set up.
          if (list.state === 'Running') {
            const paused = await link.send('Pause', { Input: take.key });
            if (!paused.ok) return stopped(player, take, 'Play next stopped before the next file. ' + paused.error.detail);
            const after = await observe(port, player, link, take.key, l => sameSelection(l, list) && l.state === 'Paused', false);
            if (!after || 'error' in after) return stopped(player, take, 'vMix did not confirm the clip paused at its out point.');
            rememberSelection(take, after);
            timing.held = true;
          }
          return playNext(port, player, take, link);
        }
        if (timing.end === 'clear') return clearAtEnd(port, player, take, link);
        if (timing.end === 'hold') {
          if (list.state === 'Completed') return;
          const paused = await link.send('Pause', { Input: take.key });
          if (!paused.ok) return stopped(player, take, paused.error.detail);
          const after = await observe(port, player, link, take.key, l => sameSelection(l, list) && l.state === 'Paused', false);
          if (!after || 'error' in after) return stopped(player, take, 'vMix did not confirm the clip paused at its out point.');
          rememberSelection(take, after);
          timing.held = true;
          return;
        }
        // A trimmed loop goes back to its in point. vMix plays on from there, or after the file's own
        // end has to be told to play again.
        const rewound = await link.send('SetPosition', { Input: take.key, Value: String(timing.inMs) });
        if (!rewound.ok) return stopped(player, take, rewound.error.detail);
        if (list.state === 'Completed') {
          const played = await link.send('Play', { Input: take.key });
          if (!played.ok) return stopped(player, take, played.error.detail);
        }
        // Moved back from where it was read, to the in point or past it: a later reading past the out
        // point again is the next step's.
        const after = await observe(port, player, link, take.key, l => sameSelection(l, list) && l.state === 'Running' &&
          l.positionMs >= timing.inMs - VMIX_FRAME_MS && l.positionMs < position, false);
        if (!after || 'error' in after) return stopped(player, take, 'vMix did not confirm the loop back to the in point.');
        take.list = after;
        take.lastMeasuredPositionMs = after.positionMs;
        next = 0;
        return;
      }
      next = Math.max(VMIX_FRAME_MS / 2, Math.min(VMIX_WATCH_MS, (fadeFrom ?? outAt) - position - (fileEnd ? 0 : VMIX_FRAME_MS)));
    });
    if (ran === 'closed' || (!ran && unreachable(player, take))) return;
    if (!ran) next = VMIX_WATCH_MS;
    else take.timing.unreachableSince = undefined;
    if (next !== undefined) schedule(next, () => endStep(port, player, take, token));
  }

  /**
   * Play next: the take on air is at its out point (paused there) or its file's end, and the next
   * file of its sequence plays as a Take of its own would, inside this step's turn. The sequence
   * keeps its instance; the generation does not move, as no verb was sent. Any failure stops the
   * sequence for good and is logged: nothing is sent again, and the file that ended stays this
   * Bridge's, held where it ended.
   */
  async function playNext(port: number, player: VmixPlayer, take: TakeIdentity, link: VmixLink): Promise<void> {
    const sequence = take.sequence;
    if (!sequence) return;
    const index = nextIndex(sequence);
    const entry = sequence.entries[index];
    const title = VMIX_PLAYER_TITLE[player];
    const saved = memory(port, player);
    const progress: Progress = { hidden: false, playing: false };
    const action = entryTake(player, entry);
    let result: VmixActResult;
    try {
      const before = await link.read();
      if (!before.ok) throw new Error(before.error.detail);
      const [setup, alternate] = await readSetup(link.until, () => media.playerSetups(port, player, false));
      if (alternate) throw new Error('Bridge was saving the vMix player setup.');
      const current = matchPlayer(before.value, setup, player);
      // The operator may have selected another file in vMix since the step read it: that ends the
      // take, and the sequence with it.
      if (current && !('error' in current) && current.input.key === take.key) reconcile(port, player, current);
      if (!current || 'error' in current || current.input.key !== take.key || !holds(port, player, take)) {
        throw new Error(title + ' no longer holds ' + take.sourceName + '.');
      }
      result = await takeSteps(port, player, current, setup, { ...link, before: before.value, lengthMs: sequence.nextLengthMs }, action, saved, progress,
        { sequence: { entries: sequence.entries, loop: sequence.loop, index }, instance: take.id });
    } catch (error) {
      result = failure('uncertain', error instanceof Error ? error.message : String(error));
    }
    const now = saved.take;
    // A verb that arrived while the switch ran ended Play next on the take it found (`endPlayNext`,
    // outside this turn): the file the switch started ends by its own ending, and nothing follows it.
    if (!take.sequence && now && now !== take) endSequence(now);
    if (result.ok) return log(title + ': Play next played ' + entry.item.name + '.');
    if (now && now !== take) {
      // The next file was seen playing: it is this Bridge's take, and holds at its end.
      endSequence(now);
      return log(title + ': Play next stopped after ' + entry.item.name + ' started. ' + result.error.detail);
    }
    if (progress.playing) {
      // Play was sent and not confirmed: the file that ended is no longer what vMix plays.
      return stopped(player, take, 'Play next stopped while ' + entry.item.name + ' was starting. ' + result.error.detail);
    }
    endSequence(take);
    if (progress.added) take.mayFollow = progress.added;
    // vMix may now list the next file after the one that ended. While that one stays selected, it is
    // still this Bridge's take, held where it ended, and shown again if the step hid it.
    let shown = !progress.hidden || player !== 'clips';
    try {
      // Read by key: still this take (the next file listed after it at most), or no longer.
      if (await observeTake(port, player, take, link) !== 'unread' && holds(port, player, take) && !shown) {
        const unhidden = await link.send('SetAlpha', { Input: take.key, Value: '255' });
        if (unhidden.ok) take.timing.alpha = 255;
        shown = unhidden.ok;
      }
    } catch {
      // No reading: the next state reading decides whether the take is still this Bridge's.
    }
    stopped(player, take, 'Play next stopped before ' + entry.item.name + '. ' + result.error.detail + (shown ? '' : ' ' + title + ' is paused and hidden.'));
  }

  async function rampStep(port: number, player: VmixPlayer, take: TakeIdentity, token: number): Promise<void> {
    if (!holds(port, player, take) || take.timing.rampWatch !== token) return;
    let next: number | undefined;
    const ran = await options.turn!(port, async link => {
      const current = () => holds(port, player, take) && take.timing.rampWatch === token && !!take.timing.ramp;
      if (!current()) return;
      // The operator may have selected another file in vMix: a fade or a Clear never touches it.
      if (await observeTake(port, player, take, link) === 'unread') {
        next = VMIX_FADE_STEP_MS;
        return;
      }
      const fade = take.timing.ramp;
      if (!current() || !fade) return;
      // Pause holds the fade of a Clear at the end with its clip; a faded Out goes on.
      if (fade.clear && !take.timing.leaving && take.list.state === 'Paused') {
        delete take.timing.ramp;
        take.timing.fadePaused = true;
        return watchEnd(port, player, take);
      }
      const now = clock.now();
      const alpha = alphaAt(fade, now);
      // The audio player has no picture: its fade is the volume alone.
      if (player === 'audio') take.timing.alpha = alpha;
      else if (alpha !== take.timing.alpha) {
        const sent = await link.send('SetAlpha', { Input: take.key, Value: String(alpha) });
        if (!sent.ok) {
          fade.unansweredSince ??= now;
          if (fade.clear || sent.error.code === 'refused' || now - fade.unansweredSince >= VMIX_GIVE_UP_MS) {
            return stopped(player, take, sent.error.detail);
          }
          // An alpha is absolute, so the next step's is right whether or not this one arrived.
          next = VMIX_FADE_STEP_MS;
          return;
        }
        delete fade.unansweredSince;
        take.timing.alpha = alpha;
      }
      const left = fade.at + fade.durationMs - now;
      if (left > 0) {
        // The audio player's fade is vMix's own volume fade: only a Pause and its end to watch for.
        next = Math.min(player === 'clips' ? VMIX_FADE_STEP_MS : VMIX_WATCH_MS, left);
        return;
      }
      delete take.timing.ramp;
      if (fade.clear) await clearAtEnd(port, player, take, link);
    });
    if (ran === 'closed' || (!ran && unreachable(player, take))) return;
    if (!ran) next = VMIX_FADE_STEP_MS;
    else take.timing.unreachableSince = undefined;
    if (next !== undefined) schedule(next, () => rampStep(port, player, take, token));
  }

  /** Resolves once no timed step is mid-way: for a Bridge that stops, and for tests. */
  async function settled(): Promise<void> {
    while (running.size) await Promise.allSettled([...running]);
  }

  async function playbackProblem(port: number, player: VmixPlayer, list: VmixVideoList, until: number): Promise<Failure | undefined> {
    // Auto Play Next is not observable. A list can reach predecessors as well as successors.
    for (const file of new Set(list.items)) {
      const relative = await withinVmixDeadline(until, () => media.relativeFile(port, file));
      if (!relative || playerForMedia(relative) !== player) {
        return refused('A file on ' + VMIX_PLAYER_TITLE[player] + ' is unavailable in its media folder. Use Clear or Out before playing another file.');
      }
    }
  }

  async function observe(
    port: number, player: VmixPlayer, mixer: VmixLink, key: string,
    accept: (list: VmixVideoList) => boolean, checkFiles = true,
    stillOwned?: (xml: VmixXml) => boolean,
  ): Promise<VmixVideoList | Failure | undefined> {
    while (Date.now() < mixer.until) {
      const current = await mixer.read();
      if (!current.ok || (stillOwned && !stillOwned(current.value))) return;
      const list = current.value.lists.get(key);
      if (list) {
        if (!readablePlayback(list)) return;
        if (checkFiles) {
          try {
            const problem = await playbackProblem(port, player, list, mixer.until);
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

  /** Where a clip is, in seconds: inside its trimmed part when this Bridge trimmed it. */
  function played(list: VmixVideoList, timing: Timing | undefined): Pick<SlotState, 'position' | 'segment'> {
    const inMs = timing?.inMs ?? 0;
    const lengthMs = Math.max(0, (timing?.outMs ?? list.durationMs) - inMs);
    const positionMs = Math.max(0, list.positionMs - inMs);
    return {
      // The Bridge stops a trimmed clip a frame or two past its out point.
      position: (timing?.trimmed ? Math.min(lengthMs, positionMs) : positionMs) / 1000,
      segment: { start: inMs / 1000, length: lengthMs / 1000 },
    };
  }

  async function states(port: number, xml: VmixXml, until: number): Promise<SlotState[]> {
    const setup = await readSetup(until, () => media.setup(port));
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
      const source = take && file && selected && sameVmixPath(take.file, selected)
        ? await withinVmixDeadline(until, () => media.playerSourceFile(port, take.sourceName))
        : undefined;
      const playerSource = source && selected && sameVmixPath(source, selected) ? take?.sourceName : undefined;
      return { player, match, current, list, selected, file, playerSource };
    }));
    return readings.map(({ player, match, current, list, selected, file, playerSource }) => {
      const saved = reconcile(port, player, current);
      // A take this Bridge times counts its own part of the file.
      const owned = saved.take && playerSource ? saved.take : undefined;
      // Paused by this Bridge at its out point: the clip has ended, nobody paused it.
      const ended = list?.state === 'Completed' || (list?.state === 'Paused' && !!owned?.timing.held);
      const producer: SlotState['producer'] = selected ? (file ? (vmixMediaKind(file) === 'still' ? 'still' : 'video') : 'other') : match ? (current ? 'empty' : 'other') : 'empty';
      return {
        player, layer: 0, producer, generation: saved.generation,
        ...(producer === 'other' || producer === 'empty' ? { playerOccupied: producer === 'other' } : {}),
        paused: !!file && list?.state === 'Paused' && !ended,
        loop: !!file && ((list?.loop ?? false) || (!!owned && owned.timing.end === 'loop')),
        ...(file && list ? {
          file, ...played(list, owned?.timing),
          ...(ended ? { playerCompleted: true as const } : {}),
          ...(owned?.timing.leaving ? { playerLeaving: true as const } : {}),
          ...(saved.take && playerSource ? { playerSource, instance: saved.take.id, ...(saved.take.cueId ? { cueId: saved.take.cueId } : {}) } : {}),
          ...(owned?.sequence ? { sequence: comingUp(owned.sequence) } : {}),
        } : {}),
      };
    });
  }

  async function readyPlayer(
    port: number, player: VmixPlayer, current: PlayerInput | undefined, setup: VmixPortSetup, mixer: Mixer, saved: PlayerMemory,
  ): Promise<{ key: string; list: VmixVideoList } | Failure> {
    const title = VMIX_PLAYER_TITLE[player];
    let input = current?.input;
    const kept = setup.players[player];
    const reuse = current && kept?.key.toLowerCase() === current.input.key && kept.ready;
    if (!input) {
      if (setup.adding[player]) return refused('Bridge could not identify a previous ' + title + ' creation. Check the Video Lists in vMix and name the intended input ' + title + ' before trying again.');
      const attempt = crypto.randomUUID();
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
    if (!reuse) {
      await media.keepPlayer(port, player, key, false, mixer.until);
      delete saved.created;
      const before = await mixer.read();
      const list = before.ok && playbackList(before.value, key);
      if (!list) return uncertain('identifying ' + title + ' for setup');
      const problem = await playbackProblem(port, player, list, mixer.until);
      if (problem) return problem;
      for (const [name, value] of [
        ['SetInputName', title], ['AutoPlayOff'], ['AutoPauseOff'], ['AutoRestartOff'], ['AutoPlayNextOff'],
        ...(player === 'audio' ? [['AudioAutoOff'], ['AudioOn']] : []),
      ]) {
        const result = await mixer.send(name, { Input: key, ...(value !== undefined ? { Value: value } : {}) });
        if (!result.ok) return result;
      }
      const confirmed = await mixer.read();
      const prepared = confirmed.ok && playbackList(confirmed.value, key);
      if (!confirmed.ok || confirmed.value.shortTitles.get(key) !== title || !prepared ||
          !readyForPlayback(player, prepared)) return uncertain('preparing ' + title);
      const preparedProblem = await playbackProblem(port, player, prepared, mixer.until);
      if (preparedProblem) return preparedProblem;
      await media.keepPlayer(port, player, key, true, mixer.until);
    }

    const fresh = await mixer.read();
    const latest = fresh.ok && playbackList(fresh.value, key);
    if (!latest) return reuse ? refused('vMix could not confirm the selected Video List. Check it before taking the cue.') : uncertain('preparing ' + title);
    const problem = await playbackProblem(port, player, latest, mixer.until);
    if (problem) return problem;
    if (!readyForPlayback(player, latest)) {
      return reuse ? refused('vMix has not confirmed NoaCG Audio unmuted. Check its audio in vMix before taking the cue.') : uncertain('preparing ' + title);
    }
    return { key, list: latest };
  }

  /** A Take that hid and paused the player and then failed before Play says so. */
  async function take(
    port: number, player: VmixPlayer, current: PlayerInput | undefined, setup: VmixPortSetup, mixer: Mixer,
    action: Extract<PlayoutAction, { verb: 'take' }>, saved: PlayerMemory, run?: SequenceStart,
  ): Promise<VmixActResult> {
    const progress: Progress = { hidden: false, playing: false };
    const result = await takeSteps(port, player, current, setup, mixer, action, saved, progress, run);
    if (result.ok || !progress.hidden || progress.playing) return result;
    const title = VMIX_PLAYER_TITLE[player];
    return { ...result, error: { ...result.error, detail: result.error.detail + ' ' + title + ' is paused' + (player === 'clips' ? ' and hidden' : '') + '.' } };
  }

  async function takeSteps(
    port: number, player: VmixPlayer, current: PlayerInput | undefined, setup: VmixPortSetup, mixer: Mixer,
    action: Extract<PlayoutAction, { verb: 'take' }>, saved: PlayerMemory, progress: Progress,
    run?: SequenceStart,
  ): Promise<VmixActResult> {
    const initialPath = await withinVmixDeadline(mixer.until, () => media.file(port, action.item.name));
    // Settings that do not fit the file are refused here, while the clip on air plays on: vMix
    // reports a length only for the selected file.
    const misfit = mixer.lengthMs !== undefined ? lengthProblem(action.item.name, action.playback, mixer.lengthMs, LENGTH_SLACK_MS) : undefined;
    if (misfit) return refused(misfit + ' Nothing changed in vMix.');
    const prepared = await readyPlayer(port, player, current, setup, mixer, saved);
    if ('error' in prepared) return prepared;
    const { key, list: preparedList } = prepared;
    const title = VMIX_PLAYER_TITLE[player];
    const playback = action.playback;
    const trim = playback?.trim;
    const sequence = run?.sequence;
    // A file with another after it ends by Play next, never its own ending.
    const goesOn = !!sequence && (sequence.loop || sequence.index < sequence.entries.length - 1);
    const end = goesOn ? 'next' : action.loop === true || playback?.end === 'loop' ? 'loop' : playback?.end ?? 'hold';
    const trimmed = (trim?.in ?? 0) > 0 || trim?.out !== undefined;
    // vMix's own Loop goes back to the file's start, so a trimmed loop is run by this Bridge.
    const loop = end === 'loop' && !trimmed;
    const fadeInMs = Math.round((playback?.fadeIn ?? 0) * 1000);
    const timed = trimmed || fadeInMs > 0 || end === 'clear' || end === 'next';
    // Hidden and paused before the selection, so no frame before the in point and no frame of a
    // fade in reaches vMix's output. The audio player has no picture: paused is silent.
    const hidden = (trim?.in ?? 0) > 0 || fadeInMs > 0;
    const level = vmixLevel(playback?.gain)!;
    const levelMoves = level.fader !== 100 || level.gainDb !== 0 || fadeInMs > 0;
    const sendLevel = playback?.gain !== undefined || levelMoves || (saved.levelTouched ?? setup.players[player]?.levelTouched === true);
    // Noted before the first function: a Take that fails half-way, or a Bridge that stops, still
    // leaves the next Take to reset the level.
    if (levelMoves) noteLevel(port, player, true);
    const send = (name: string, value?: string) => mixer.send(name, { Input: key, ...(value !== undefined ? { Value: value } : {}) });
    const autoNext = await send('AutoPlayNextOff');
    if (!autoNext.ok) return autoNext;

    const snapshot = await mixer.read();
    const before = snapshot.ok && playbackList(snapshot.value, key);
    if (!before) return uncertain('setting up the Take');
    const currentProblem = await playbackProblem(port, player, before, mixer.until);
    if (currentProblem) return currentProblem;
    if (!readyForPlayback(player, before) || !sameSelection(preparedList, before)) {
      return uncertain('setting up the Take');
    }
    const file = await withinVmixDeadline(mixer.until, () => media.file(port, action.item.name));
    if (!sameVmixPath(initialPath, file)) return refused('The vMix media path changed during Take. Check the folder and try again.');
    const appended = [...before.items, file];
    progress.added = file;
    const added = await send('ListAdd', file);
    if (!added.ok) return added;
    const currentIndex = before.items.length ? before.selected : 1;
    const addedList = await observe(port, player, mixer, key, list => list.selected === currentIndex && sameItems(list.items, appended));
    if (addedList && 'error' in addedList) return addedList;
    if (!addedList || !readyForPlayback(player, addedList)) return uncertain('adding the file');

    // vMix acknowledges Loop on an empty list without applying it.
    const ending = await send(loop ? 'LoopOn' : 'LoopOff');
    if (!ending.ok) return ending;
    // The current clip is hidden and paused from here: a dip, not a mix, since one Video List shows
    // one file. Every failure from here until Play says so (take).
    progress.hidden = hidden;
    const alpha = await send('SetAlpha', hidden && player === 'clips' ? '0' : '255');
    if (!alpha.ok) return alpha;
    if (hidden) {
      const paused = await send('Pause');
      if (!paused.ok) return paused;
    }
    const sameAppend = (list: VmixVideoList) => sameSelection(list, addedList) && readyForPlayback(player, list);
    // Stop polling if the occurrence changes while vMix applies the setting.
    const configured = await observe(port, player, mixer, key, list => !sameAppend(list) || list.loop === loop);
    if (configured && 'error' in configured) return configured;
    if (!configured || !sameAppend(configured) || configured.loop !== loop) return uncertain('setting the Take loop');

    const index = appended.length;
    const selected = (list: VmixVideoList) => list.selected === index && list.loop === loop && sameItems(list.items, appended);
    const selection = await send('SelectIndex', String(index));
    if (!selection.ok) return selection;
    const selectedList = await observe(port, player, mixer, key, list => selected(list) &&
      (!timed || list.durationMs > 0) && (!hidden || list.state === 'Paused'));
    if (selectedList && 'error' in selectedList) return selectedList;
    if (!selectedList || !readyForPlayback(player, selectedList)) return uncertain('selecting the requested file');
    const leftOn = ' The file is selected on ' + title + '.';
    const problem = timed ? lengthProblem(action.item.name, playback, selectedList.durationMs, LENGTH_SLACK_MS) : undefined;
    if (problem) return refused(problem + leftOn);
    const segment = clipSegment(timed ? trim : undefined, selectedList.durationMs) ?? { inMs: 0, outMs: selectedList.durationMs };
    if (segment.inMs > 0) {
      const seek = await send('SetPosition', String(segment.inMs));
      if (!seek.ok) return seek;
      const seeked = await observe(port, player, mixer, key, list => selected(list) && list.state === 'Paused' &&
        Math.abs(list.positionMs - segment.inMs) <= VMIX_FRAME_MS);
      if (seeked && 'error' in seeked) return seeked;
      if (!seeked) return uncertain('moving to the in point');
    }
    if (sendLevel) {
      // A fade in starts silent and rises to the level once vMix is seen playing.
      for (const [name, value] of [['SetVolume', fadeInMs > 0 ? 0 : level.fader], ['SetGain', level.gainDb]] as const) {
        const sent = await send(name, String(value));
        if (!sent.ok) return sent;
      }
      if (!levelMoves) noteLevel(port, player, false);
    }
    if (hidden && fadeInMs === 0 && player === 'clips') {
      const shown = await send('SetAlpha', '255');
      if (!shown.ok) return shown;
    }

    const play = await send('Play');
    if (!play.ok) return play;
    progress.playing = true;
    const playing = await observe(port, player, mixer, key, list => selected(list) && list.state === 'Running');
    if (playing && 'error' in playing) return playing;
    if (!playing || !readyForPlayback(player, playing)) return uncertain('playing the file');
    const instance = run?.instance ?? (mixer.session ? mixer.session + '.' : '') + crypto.randomUUID();
    const timing: Timing = {
      inMs: segment.inMs, trimmed, end, alpha: fadeInMs > 0 && player === 'clips' ? 0 : 255, ...(sendLevel ? { fader: level.fader } : {}), endWatch: 0, rampWatch: 0,
      ...(trim?.out !== undefined ? { outMs: segment.outMs } : {}),
      ...(playback?.fadeOut !== undefined ? { fadeOutMs: Math.round(playback.fadeOut * 1000) } : {}),
    };
    const started: TakeIdentity = { id: instance, cueId: action.cueId, sourceName: action.item.name, file, key, list: playing, timing, ...(goesOn ? { sequence } : {}) };
    rememberSelection(started, playing);
    saved.take = started;
    watchEnd(port, player, started);
    if (goesOn && sequence) {
      void readLength(port, sequence.entries[nextIndex(sequence)], AbortSignal.timeout(NEXT_LENGTH_READ_MS)).then(ms => { sequence.nextLengthMs = ms; });
    }
    if (fadeInMs > 0) {
      if (player === 'clips') ramp(port, player, started, { from: 0, to: 255, at: clock.now(), durationMs: fadeInMs });
      const rising = await send('SetVolumeFade', level.fader + ',' + fadeInMs);
      if (!rising.ok) return { ...rising, error: { ...rising.error, detail: 'vMix was observed playing the requested file before its sound faded in. ' + rising.error.detail } };
    }

    // Remove only confirmed prefix entries. Retained entries from a partial Take stay in vMix.
    const partial = (result: Failure): Failure => ({ ...result, error: {
      ...result.error,
      detail: 'vMix was observed playing the requested file before the earlier items were removed. ' + result.error.detail,
    } });
    for (let remove = 1; remove < index; remove += 1) {
      const result = await send('ListRemove', '1');
      if (!result.ok) return partial(result);
      const expected = appended.slice(remove);
      const after = await observe(port, player, mixer, key, list => list.selected === index - remove && list.loop === loop &&
        (list.state === 'Running' || (list.state === 'Completed' && list.durationMs > 0 && list.positionMs >= list.durationMs)) &&
        sameItems(list.items, expected));
      if (after && 'error' in after) return partial(after);
      if (!after) return uncertain('removing earlier items after the requested file was seen playing');
      // Prefix removal can be observed even if the same selected input lost audio readiness.
      rememberSelection(started, after);
      if (!readyForPlayback(player, after)) return uncertain('removing earlier items after the requested file was seen playing');
    }
    return { ...unchanged('vMix confirmed the selected file playing.'), generation: saved.generation, instance };
  }

  async function act(port: number, player: VmixPlayer, action: VmixAction, mixer: Mixer): Promise<VmixActResult> {
    if (/^basic(?:\s*hd)?$/i.test(mixer.before.edition)) return refused('vMix ' + mixer.before.edition + ' does not offer Video List.');
    const empty = action.verb === 'out' || action.verb === 'clear';
    /** A Take, or a sequence whose first file plays as one. */
    const starting = action.verb === 'take' || action.verb === 'sequence';
    const recovery = empty || action.verb === 'pause';
    const [setup, alternate] = await readSetup(mixer.until, () => media.playerSetups(port, player, recovery));
    const expectedInstance = 'expectedPlayerInstance' in action ? action.expectedPlayerInstance : undefined;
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
    const ownedIn = (xml: VmixXml) => {
      const candidate = match(xml);
      const saved = reconcileObserved(port, player, candidate);
      if (candidate && !('error' in candidate) && saved?.take?.id === expectedInstance) return candidate;
    };
    const canConfirmTiming = (list: VmixVideoList) => {
      const file = selectedFile(list);
      return !action.requireMeasuredPlayer || list.durationMs > 0 || (!!file && vmixMediaKind(file) === 'still');
    };
    const rereadOwned = async () => {
      const latest = await mixer.read();
      const candidate = latest.ok && ownedIn(latest.value);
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
    if (!current && !alternate && starting && created && setup.adding[player] === created.attempt) {
      const input = mixer.before.inputs.find(candidate => candidate.key === created.key);
      const list = playbackList(mixer.before, created.key);
      if (input && list && input.key !== setup.players[otherPlayer(player)]?.key.toLowerCase()) current = { input, list };
    }
    const saved = reconcile(port, player, current);
    if (expectedInstance !== undefined) {
      if (saved.take?.id !== expectedInstance) return changed();
      const confirmed = await rereadOwned();
      if ('error' in confirmed) return confirmed;
      current = confirmed;
    }
    if (!current && !starting && !empty) return refused(VMIX_PLAYER_TITLE[player] + ' has no selected file.');
    const selected = current && selectedFile(current.list);
    if (current && (starting || action.verb === 'resume' || action.verb === 'ending')) {
      const problem = await playbackProblem(port, player, current.list, mixer.until);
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
    }
    if (!empty && !starting && !selected) return refused(VMIX_PLAYER_TITLE[player] + ' has no selected file.');
    if (action.verb === 'resume' && current && !readyForPlayback(player, current.list)) {
      return refused('vMix has not confirmed NoaCG Audio unmuted. Check its audio in vMix before resuming the cue.');
    }

    const title = VMIX_PLAYER_TITLE[player];
    const timing = saved.take?.timing;
    if ((action.verb === 'resume' || action.verb === 'ending') && timing?.held) {
      return refused(title + ' is held at the out point of ' + saved.take!.sourceName + '. Take the cue again to play it.');
    }
    if (action.verb === 'ending' && current?.list.state === 'Completed') return refused(title + ' has played ' + saved.take!.sourceName + ' to its end. Take the cue again to play it.');
    if (action.verb === 'ending' && (timing?.ramp?.clear || timing?.fadePaused)) return refused(title + ' is already fading out.');
    const fadeOutMs = action.verb === 'out' ? Math.round((action.fadeOut ?? 0) * 1000) : 0;
    if (fadeOutMs > 0 && current?.list.items.length && !saved.take) {
      return refused(title + ' holds a file this Bridge did not start, so it cannot fade it out.');
    }
    // Out and Clear end whatever this Bridge was timing before anything is sent.
    if (empty && timing) cancelTiming(timing);
    if (empty && saved.take) endSequence(saved.take);

    saved.generation += 1;
    if (fadeOutMs > 0 && saved.take && current) {
      const faded = await fadeToClear(port, player, saved.take, mixer, fadeOutMs);
      if (!faded.ok) return faded;
      saved.take.timing.leaving = true;
      return { ...unchanged('vMix is fading ' + title + ' out. Bridge empties it at the end of the fade.'), generation: saved.generation, instance: saved.take.id };
    }
    if (action.verb === 'take') return take(port, player, current, setup, mixer, action, saved);
    if (action.verb === 'sequence') {
      return take(port, player, current, setup, mixer, entryTake(player, action.entries[0]), saved,
        { sequence: { entries: action.entries, index: 0, loop: action.loop === true } });
    }
    if (!current) return { ...unchanged(VMIX_PLAYER_TITLE[player] + ' is empty.'), generation: saved.generation };

    const { key } = current.input;
    const expectedList = current.list;
    // A trimmed take loops through this Bridge, never vMix's own Loop.
    const loop = action.verb === 'ending' && action.playback?.end === 'loop' && !timing?.trimmed;
    const verb = action.verb === 'ending' ? (loop ? 'LoopOn' : 'LoopOff') : action.verb === 'resume' ? 'Play' : 'Pause';
    const result = await mixer.send(verb, { Input: key });
    if (!result.ok) return result;
    if (empty) {
      if (expectedInstance !== undefined) {
        let confirmed = false;
        try {
          confirmed = !('error' in await rereadOwned());
        } catch {
          // Pause may already have succeeded. Leave the list alone without a fresh observation.
        }
        if (!confirmed) return uncertain('pausing the player before clearing it');
      }
      const removed = await mixer.send('ListRemoveAll', { Input: key });
      if (!removed.ok) return removed;
    }
    const after = await observe(port, player, mixer, key, list => {
      if (empty) return list.items.length === 0;
      if (!sameSelection(list, expectedList)) return false;
      if (action.verb === 'ending') return list.loop === loop;
      return list.state === (action.verb === 'resume' ? 'Running' : 'Paused');
    }, !recovery, !empty && expectedInstance !== undefined ? confirmOwned : undefined);
    if (after && 'error' in after) return after;
    if (!after || (action.verb === 'resume' && !readyForPlayback(player, after))) {
      return uncertain(empty ? 'emptying the player' : verb);
    }
    if (empty) delete saved.take;
    else if (saved.take) rememberSelection(saved.take, after);
    // The fade goes on at once, not at the next reading.
    if (action.verb === 'resume' && saved.take?.timing.fadePaused) watchEnd(port, player, saved.take);
    if (action.verb === 'ending' && saved.take) {
      const changed = saved.take.timing;
      changed.end = action.playback?.end ?? 'hold';
      if (action.playback?.fadeOut !== undefined) changed.fadeOutMs = Math.round(action.playback.fadeOut * 1000);
      else delete changed.fadeOutMs;
      watchEnd(port, player, saved.take);
    }
    return { ...unchanged(empty ? 'vMix confirmed the player is empty.' : result.raw), generation: saved.generation, instance: saved.take?.id };
  }

  /** A Take, a sequence or a changed ending on a player ends its Play next before anything else,
   *  even when the verb is then refused: no file of the old sequence plays after it. */
  function endPlayNext(port: number, player: VmixPlayer): void {
    const take = memory(port, player).take;
    if (take) endSequence(take);
  }

  return { act, states, settled, endPlayNext, joinLine, fileLength };
}
