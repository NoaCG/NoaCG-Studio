// WHAT THE BRIDGE ACCEPTS AS AN ACTION: `/act`'s body read field by field, before anything is sent. Nothing
// here may import Node: a practice page refuses by this same file (docs/BRIDGE.md, "The files a practice page
// runs").

import {
  MAX_GAIN_20,
  MAX_SEQUENCE_ENTRIES,
  MAX_VMIX_OVERLAYS,
  MIN_SEQUENCE_MEMBER_S,
  playedSeconds,
  VMIX_INPUT_KEY,
  type CasparTarget,
  type ItemRef,
  type MediaPlayback,
  type PlayoutAction,
  type RenderTargetId,
  type SequenceEntry,
  type Slot,
  type SlotData,
} from './protocol.js';
import { UsageError } from '../usageError.js';

/** An action as read. The reader sets `requireMeasuredPlayer` only for the current guarded player verbs. */
export type VmixAction = PlayoutAction & { requireMeasuredPlayer?: true };

/** CasparCG's AMCP port since forever. */
export const DEFAULT_AMCP_PORT = 5250;

export function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function stringMap(v: unknown): Record<string, string> | undefined {
  if (!isRecord(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) out[k] = typeof val === 'string' ? val : String(val ?? '');
  return out;
}

/** A cue's values as its slot takes them: an OGraf graphic declares its types, so they pass as the
 *  JSON they came as, and data that is no object is refused rather than dropped; every other
 *  slot's are text. */
function readData(v: unknown, slot: Slot): SlotData | undefined {
  if (slot.adapter !== 'ograf') return stringMap(v);
  if (v !== undefined && !isRecord(v)) throw new UsageError('An ograf cue carries data as an object of field values.');
  return v;
}

/** A CasparCG target from a body. */
export function readCasparTarget(t: Record<string, unknown>): CasparTarget {
  const host = typeof t.host === 'string' && t.host.trim() ? t.host.trim() : '';
  if (!host) throw new UsageError('The target has no host.');
  const port = typeof t.port === 'number' && Number.isInteger(t.port) && t.port > 0 && t.port < 65536 ? t.port : DEFAULT_AMCP_PORT;
  return { adapter: 'casparcg', host, port };
}

/** The longest scene or source name an obs slot may carry. */
export const OBS_NAME_MAX = 256;

/** An OGraf render target identifier: the standard allows only a shallow object. */
function readRenderTarget(v: unknown): RenderTargetId {
  if (!isRecord(v)) throw new UsageError('An ograf slot needs a renderTarget object.');
  const out: RenderTargetId = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === 'string' || typeof val === 'boolean' || (typeof val === 'number' && Number.isFinite(val))) out[k] = val;
    else throw new UsageError(`A renderTarget holds only strings, numbers and booleans; "${k}" is not one.`);
  }
  return out;
}

export function readSlot(v: unknown): Slot {
  if (isRecord(v) && v.adapter === 'ograf') {
    const rendererId = typeof v.rendererId === 'string' ? v.rendererId.trim() : '';
    if (!rendererId) throw new UsageError('An ograf slot names its renderer.');
    return { adapter: 'ograf', rendererId, renderTarget: readRenderTarget(v.renderTarget) };
  }
  if (isRecord(v) && v.adapter === 'vmix') {
    if ('player' in v) {
      if ('overlay' in v || (v.player !== 'clips' && v.player !== 'audio')) throw new UsageError('A vMix slot names exactly one overlay or player.');
      return { adapter: 'vmix', player: v.player };
    }
    const overlay = v.overlay;
    if (typeof overlay !== 'number' || !Number.isInteger(overlay) || overlay < 1 || overlay > MAX_VMIX_OVERLAYS) throw new UsageError(`A vmix slot names an overlay channel from 1 to ${MAX_VMIX_OVERLAYS}.`);
    return { adapter: 'vmix', overlay };
  }
  if (isRecord(v) && v.adapter === 'obs') {
    // OBS names are the operator's, spaces and all: kept as given, never trimmed.
    const name = (x: unknown) => typeof x === 'string' && x.length > 0 && x.length <= OBS_NAME_MAX;
    if (!name(v.scene) || !name(v.source)) throw new UsageError(`An obs slot names a scene and a source, each up to ${OBS_NAME_MAX} characters.`);
    return { adapter: 'obs', scene: v.scene as string, source: v.source as string };
  }
  if (!isRecord(v) || v.adapter !== 'casparcg') throw new UsageError('The action has no casparcg, ograf, vmix or obs slot.');
  const channel = typeof v.channel === 'number' ? v.channel : NaN;
  const layer = typeof v.layer === 'number' ? v.layer : NaN;
  if (!Number.isInteger(channel) || !Number.isInteger(layer)) throw new UsageError('A slot needs a whole channel and layer.');
  return { adapter: 'casparcg', channel, layer };
}

function readItem(v: unknown): ItemRef {
  if (!isRecord(v)) throw new UsageError('The action has no item.');
  const kind = v.kind;
  if (kind !== 'template' && kind !== 'media' && kind !== 'url') throw new UsageError(`Unknown item kind "${String(kind)}".`);
  const name = typeof v.name === 'string' ? v.name : '';
  if (!name.trim()) throw new UsageError('The item has no name.');
  if (v.label !== undefined && typeof v.label !== 'string') throw new UsageError("An item's label is text.");
  const label = typeof v.label === 'string' && v.label.trim() ? v.label.trim().slice(0, 200) : undefined;
  return { kind, name, ...(label ? { label } : {}) };
}

/** The longest fade a clip takes, seconds. The page offers any length up to it. */
const MAX_FADE_S = 10;
/** The loudest gain: +20 dB is 10 (`gain-20`), so a level the page allows always fits. */
const MAX_GAIN = MAX_GAIN_20;

const PLAYBACK_KEYS = new Set(['end', 'fadeIn', 'fadeOut', 'gain', 'trim']);

/** A number of seconds in (0, MAX_FADE_S], or a refusal naming the field. */
function readFade(v: unknown, name: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > MAX_FADE_S) {
    throw new UsageError(`${name} is a number of seconds above 0 and at most ${MAX_FADE_S}.`);
  }
  return v;
}

/**
 * A clip's playback (docs/CLIP_PLAYBACK_PLAN.md §9), validated field by field. A field this Bridge
 * does not know is REFUSED, never dropped: a take without it would air something other than what
 * the cue says (§6.9).
 */
function readPlayback(v: unknown): MediaPlayback | undefined {
  if (v === undefined) return undefined;
  if (!isRecord(v)) throw new UsageError('A playback is an object.');
  for (const key of Object.keys(v)) {
    if (!PLAYBACK_KEYS.has(key)) throw new UsageError(`This Bridge does not know the playback field "${key}", so it refuses the action rather than play it without. Update NoaCG Bridge.`);
  }
  const out: MediaPlayback = {};
  if (v.end !== undefined) {
    if (v.end !== 'hold' && v.end !== 'clear' && v.end !== 'loop') throw new UsageError(`A clip ends by hold, clear or loop, not "${String(v.end)}".`);
    out.end = v.end;
  }
  if (v.fadeIn !== undefined) out.fadeIn = readFade(v.fadeIn, 'fadeIn');
  if (v.fadeOut !== undefined) out.fadeOut = readFade(v.fadeOut, 'fadeOut');
  if (v.gain !== undefined) {
    if (typeof v.gain !== 'number' || !Number.isFinite(v.gain) || v.gain < 0 || v.gain > MAX_GAIN) throw new UsageError(`gain is a linear number from 0 to ${MAX_GAIN}.`);
    out.gain = v.gain;
  }
  if (v.trim !== undefined) {
    const t = v.trim;
    if (!isRecord(t) || Object.keys(t).some((k) => k !== 'in' && k !== 'out')) throw new UsageError('A trim is { in, out } in seconds.');
    const point = (p: unknown, name: string) => {
      if (p === undefined) return undefined;
      if (typeof p !== 'number' || !Number.isFinite(p) || p < 0) throw new UsageError(`trim.${name} is a number of seconds from 0.`);
      return p;
    };
    const tin = point(t.in, 'in');
    const tout = point(t.out, 'out');
    if (tin === undefined && tout === undefined) throw new UsageError('A trim names where the clip starts, ends, or both.');
    if (tin !== undefined && tout !== undefined && tout <= tin) throw new UsageError('A trim ends after it starts.');
    if (tout === 0) throw new UsageError('A trim ends after the start of the file.');
    out.trim = { ...(tin !== undefined ? { in: tin } : {}), ...(tout !== undefined ? { out: tout } : {}) };
  }
  return out;
}

/** The page's cue id, kept with the instance and handed back on readings. Opaque here, and bounded,
 *  since it is echoed to every page that reads the slot - a sequence entry's as much as a take's. */
function readCueId(v: unknown): { cueId?: string } {
  const cueId = typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : undefined;
  return cueId ? { cueId } : {};
}

/** A playback as an action carries it: an empty one is no playback at all. */
function playbackField(p: MediaPlayback | undefined): { playback?: MediaPlayback } {
  return p && Object.keys(p).length ? { playback: p } : {};
}

/** One entry of a sequence, and the refusals that keep a sequence one that can run (§6.10). In a
 *  sequence that `loop`s the first entry follows the last, so no entry is last and none is first. */
function readEntry(v: unknown, index: number, count: number, loop: boolean): SequenceEntry {
  const n = `Entry ${index + 1}`;
  if (!isRecord(v)) throw new UsageError(`${n} of the sequence is not an object.`);
  const item = readItem(v.item);
  if (item.kind !== 'media') throw new UsageError(`${n} is a ${item.kind}; a sequence plays clips and audio files.`);
  const media = v.media;
  if (!isRecord(media)) throw new UsageError(`${n} does not say what kind of file it is, so it cannot join a sequence.`);
  if (media.kind === 'still') throw new UsageError(`${n} is a still, which never ends, so nothing after it could play.`);
  if (media.kind !== 'movie' && media.kind !== 'audio') throw new UsageError(`${n} is of kind "${String(media.kind)}"; a sequence plays movies and audio files.`);
  const seconds = media.seconds;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) throw new UsageError(`${n} has no known length, so it cannot join a sequence.`);
  const playback = readPlayback(v.playback);
  const last = index === count - 1 && !loop;
  if (!last && playback?.end !== undefined && playback.end !== 'hold') {
    throw new UsageError(
      loop
        ? `${n} ends by "${playback.end}", but in a sequence that loops no entry has an ending of its own: the next file, or the first again, plays after it.`
        : `${n} ends by "${playback.end}", but only the last entry has an ending of its own: the next file plays after it.`,
    );
  }
  const length = playedSeconds(seconds, playback?.trim?.in, playback?.trim?.out) ?? 0;
  if (!(length > 0) || (playback?.trim?.in ?? 0) >= seconds) throw new UsageError(`${n}'s trim lies outside its ${seconds} s file.`);
  // The first entry is taken with the second queued behind it at once; every later one must last
  // long enough for the runner to queue the one after it in time - and in a loop so must the first,
  // which then follows the last.
  if ((index > 0 || loop) && length < MIN_SEQUENCE_MEMBER_S) {
    throw new UsageError(
      `${n} plays ${Math.round(length * 100) / 100} s; ${loop ? 'every clip in a sequence that loops' : 'a clip in a sequence after the first'} plays at least ${MIN_SEQUENCE_MEMBER_S} s.`,
    );
  }
  return { item, ...readCueId(v.cueId), ...playbackField(playback), media: { kind: media.kind, seconds } };
}

/** An action from a body, validated field by field: what goes to a live channel is never
 *  forwarded on trust. */
export function readAction(body: Record<string, unknown>): VmixAction {
  const a = body.action;
  if (!isRecord(a)) throw new UsageError('The request has no action.');
  const slot = readSlot(a.slot);
  const expected = a.expectedOverlayInput;
  if (expected !== undefined && (slot.adapter !== 'vmix' || !('overlay' in slot) || (a.verb !== 'take' && a.verb !== 'out') ||
    (expected !== null && (typeof expected !== 'string' || !VMIX_INPUT_KEY.test(expected))) ||
    (expected === null && a.verb !== 'take'))) {
    throw new UsageError('A vMix take or out can name the current input by key. Only take can expect an empty overlay.');
  }
  const expectedPlayer = a.expectedPlayerInstance;
  const guardedPlayer = a.verb === 'out-player-instance' || a.verb === 'out-player-held' ||
    a.verb === 'pause-player-held' || a.verb === 'resume-player-held' || a.verb === 'ending-player-held';
  if ((guardedPlayer || expectedPlayer !== undefined) && (!guardedPlayer || slot.adapter !== 'vmix' || !('player' in slot) ||
    typeof expectedPlayer !== 'string' || !/^[a-z0-9._-]{1,128}$/i.test(expectedPlayer))) {
    throw new UsageError('A guarded vMix player action requires its expected playback instance.');
  }
  const means = a.expectedInstance;
  const casparOut = slot.adapter === 'casparcg' && a.verb === 'out';
  if (means !== undefined && !casparOut && (slot.adapter !== 'ograf' || (a.verb !== 'update' && a.verb !== 'next' && a.verb !== 'out'))) {
    throw new UsageError('Only an update, next or out on an ograf slot, or an out on a casparcg slot, names the instance it expects.');
  }
  if (means !== undefined && (typeof means !== 'string' || !/^[a-z0-9._-]{1,128}$/i.test(means))) throw new UsageError('An expected instance is an instance id.');
  if (a.expectedCue !== undefined && !casparOut) throw new UsageError('Only an out on a casparcg slot names the cue it expects.');
  const expectedInstance = typeof means === 'string' ? { expectedInstance: means } : {};
  if (a.imageFit !== undefined && (a.verb !== 'take' || (a.imageFit !== 'fit' && a.imageFit !== 'stretch') || slot.adapter !== 'casparcg')) throw new UsageError('imageFit is Fit or Stretch on a CasparCG media Take.');
  // A field on the wrong verb is refused rather than dropped: a level on an update would otherwise
  // look applied and change nothing (docs/CLIP_PLAYBACK_PLAN.md §6.6, a level applies at the next Take).
  if (a.playback !== undefined && a.verb !== 'take' && a.verb !== 'ending' && a.verb !== 'ending-player-held') throw new UsageError(`A ${String(a.verb)} carries no playback: a clip's ending, fades, level and trim go with its Take.`);
  if (a.fadeOut !== undefined && a.verb !== 'out' && a.verb !== 'out-player-held') throw new UsageError(`A ${String(a.verb)} carries no fadeOut: only Out fades a clip away.`);
  // A take's `loop` is the server's own LOOP on one file; only a sequence's plays its files again.
  if (a.loop !== undefined && a.loop !== false && a.verb !== 'take' && a.verb !== 'sequence') throw new UsageError(`A ${String(a.verb)} carries no loop.`);
  switch (a.verb) {
    case 'take': {
      const item = readItem(a.item);
      if (a.imageFit !== undefined && item.kind !== 'media') throw new UsageError('Only a still media file carries imageFit.');
      const playback = readPlayback(a.playback);
      if (playback && item.kind !== 'media') throw new UsageError(`Only a clip carries playback; this is a ${item.kind}.`);
      if (a.imageFit === 'fit' && (a.loop === true || playback?.trim || (playback?.end && playback.end !== 'hold') || playback?.fadeOut !== undefined)) throw new UsageError('Picture Fit requires a still without a loop, trim or automatic ending. It holds until Out.');
      if (a.loop === true && playback?.end !== undefined && playback.end !== 'loop') throw new UsageError(`A clip cannot both loop and ${playback.end} at its end.`);
      return {
        verb: 'take',
        item,
        slot,
        data: readData(a.data, slot),
        loop: a.loop === true,
        ...readCueId(a.cueId),
        ...playbackField(playback),
        ...(expected !== undefined ? { expectedOverlayInput: expected } : {}),
        ...(a.imageFit === 'fit' || a.imageFit === 'stretch' ? { imageFit: a.imageFit } : {}),
      };
    }
    case 'update': {
      const data = readData(a.data, slot);
      if (!data) throw new UsageError('An update carries data.');
      return { verb: 'update', slot, data, ...expectedInstance };
    }
    case 'out-player-instance':
    case 'out-player-held':
    case 'out': {
      const item = isRecord(a.item) ? readItem(a.item) : undefined;
      return {
        verb: 'out', slot, item, ...(a.fadeOut !== undefined ? { fadeOut: readFade(a.fadeOut, 'fadeOut') } : {}),
        ...(typeof expected === 'string' ? { expectedOverlayInput: expected } : {}),
        ...(typeof expectedPlayer === 'string' ? { expectedPlayerInstance: expectedPlayer } : {}),
        ...(a.verb === 'out-player-held' ? { requireMeasuredPlayer: true } : {}),
        ...expectedInstance,
        ...(a.expectedCue !== undefined ? { expectedCue: readCueId(a.expectedCue).cueId } : {}),
      };
    }
    case 'pause-player-held':
    case 'resume-player-held':
      return {
        verb: a.verb === 'pause-player-held' ? 'pause' : 'resume', slot,
        item: isRecord(a.item) ? readItem(a.item) : undefined,
        expectedPlayerInstance: expectedPlayer as string, requireMeasuredPlayer: true,
      };
    case 'next':
    case 'pause':
    case 'resume':
      return { verb: a.verb, slot, item: isRecord(a.item) ? readItem(a.item) : undefined, ...expectedInstance };
    case 'clear':
      return { verb: 'clear', slot, ...(isRecord(a.item) ? { item: readItem(a.item) } : {}) };
    case 'sequence': {
      const entries = a.entries;
      if (!Array.isArray(entries) || entries.length < 2) throw new UsageError('A sequence plays at least two files.');
      if (entries.length > MAX_SEQUENCE_ENTRIES) throw new UsageError(`A sequence plays at most ${MAX_SEQUENCE_ENTRIES} files.`);
      if (a.loop !== undefined && typeof a.loop !== 'boolean') throw new UsageError('A sequence\'s loop is true or false.');
      const loop = a.loop === true;
      return { verb: 'sequence', slot, entries: entries.map((e, i) => readEntry(e, i, entries.length, loop)), ...(loop ? { loop: true } : {}) };
    }
    case 'ending-player-held':
    case 'ending': {
      const item = readItem(a.item);
      if (item.kind !== 'media') throw new UsageError(`Only a clip has an ending; this is a ${item.kind}.`);
      const playback = readPlayback(a.playback);
      if (playback && Object.keys(playback).some((k) => k !== 'end' && k !== 'fadeOut')) {
        throw new UsageError('A changed ending carries only the end and the fade out it clears on: fades in, level and trim apply at the next Take.');
      }
      if (playback?.fadeOut !== undefined && playback.end !== 'clear') throw new UsageError('A fade out goes with a Clear at the end.');
      const guard = a.verb === 'ending-player-held' ? { expectedPlayerInstance: expectedPlayer as string, requireMeasuredPlayer: true as const } : {};
      if (a.then === undefined) return { verb: 'ending', slot, item, ...playbackField(playback), ...guard };
      if (playback) throw new UsageError('A clip that plays the next file has no ending of its own: send the playback or the files after it, not both.');
      const then = a.then;
      if (!Array.isArray(then) || then.length < 1) throw new UsageError('Then plays at least one file after the clip on air.');
      if (then.length + 1 > MAX_SEQUENCE_ENTRIES) throw new UsageError(`A sequence plays at most ${MAX_SEQUENCE_ENTRIES} files.`);
      // Numbered as the sequence they make, the clip on air first.
      return { verb: 'ending', slot, item, then: then.map((e, i) => readEntry(e, i + 1, then.length + 1, false)), ...guard };
    }
    default:
      throw new UsageError(`Unknown verb "${String(a.verb)}".`);
  }
}
