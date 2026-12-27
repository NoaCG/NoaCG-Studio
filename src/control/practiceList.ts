// THE LIST OF A PRACTICE (docs/work-specs/practice-run/spec.md Q11, Q15): what each press would have sent, and
// each refused press with its reason. A device cue's row is written from the message as it was sent; a row of
// the playout server from the request that reached the pretend Bridge, so it holds what the real one would
// have been asked. It never says that anything arrived. It lives with the page and is not saved.

import type { ControlRecord, OscDestination } from '../model/controlCue.ts';
import { readControl } from '../model/controlCue.ts';
import type { PlayoutItem, ShowCue } from '../model/shows';
import { ografPlaceName, ografPlaceOf } from '../model/ografItem.ts';
import { controlDetails } from './controlSend.ts';
import { ografCueIdentity } from './ografCues.ts';
import { clockText } from './oscMarks.ts';
import type { MediaPlayback, PlayoutAction, Slot, SlotData, Target } from './playoutProtocol';
import { vmixCueIdentity } from './serverState.ts';
import { storePart, type StorePart } from './storePart.ts';

/** What a row says of a cue nobody has tested or allowed yet. */
export const LOCKED_NOTE = 'Locked in the show';

export interface PracticeRow {
  n: number;
  at: number;
  /** The cues it took: one, or every clip of a run of clips. */
  cueIds: readonly string[];
  cue: string;
  to: string;
  what: string;
  /** Why it would not have been sent. */
  refused?: string;
  /** What to know about it: the lock, a length or a name nobody looked up. */
  notes: readonly string[];
  /** An HTTP request's host and method, for whoever may not read the rest: a path, a query or a body can hold a key. */
  brief?: { to: string; what: string };
}

/** The newest rows kept: a long show run through more than once. */
const MOST = 500;

export type NewRow = Omit<PracticeRow, 'n' | 'at'>;

export interface PracticeList {
  /** Oldest first. */
  rows: StorePart<readonly PracticeRow[]>;
  /** Every cue tried since the page opened, graphics included. */
  tried: StorePart<ReadonlySet<string>>;
  add: (row: NewRow) => void;
  /** These cues were taken, with nothing to list (a graphic plays in the page). */
  took: (cueIds: readonly string[]) => void;
  /** Runs one press on a cue. When it was refused before anything of it was listed, the refusal is. */
  pressed: <T extends { ok: boolean; note: string } | null>(cue: Pick<ShowCue, 'id' | 'label'>, to: string, run: () => Promise<T>, quiet?: (done: NonNullable<T>) => boolean) => Promise<T>;
}

export function createPracticeList(now: () => number = Date.now): PracticeList {
  const rows = storePart<readonly PracticeRow[]>([]);
  const tried = storePart<ReadonlySet<string>>(new Set());
  let n = 0;
  const took = (cueIds: readonly string[]) => tried.set((was) => (cueIds.every((id) => was.has(id)) ? was : new Set([...was, ...cueIds])));
  const add = (row: NewRow) => {
    rows.set((was) => [...was.slice(1 - MOST), { ...row, n: (n += 1), at: now() }]);
    took(row.cueIds);
  };
  return {
    rows, tried, add, took,
    pressed: async (cue, to, run, quiet) => {
      const before = n;
      const done = await run();
      if (done && !done.ok && !quiet?.(done) && !rows.get().some((r) => r.n > before && r.cueIds.includes(cue.id))) {
        add({ cueIds: [cue.id], cue: cue.label, to, what: '', refused: reasonOf(done.note), notes: [] });
      }
      return done;
    },
  };
}

/** This page's list. An ordinary page writes nothing to it. */
export const practiceList = createPracticeList();

/** A note's reason alone: "Take of Lights was not sent: no address." is "no address." */
const reasonOf = (note: string): string => note.replace(/^.*? was not sent: /, '');

const inNumbers = (host: string) => /^[\d.]+$/.test(host) || host.includes(':') || host.toLowerCase() === 'localhost';

/** The host a device message goes to, when it has one. */
function hostOf(message: ControlRecord, destinations: readonly OscDestination[] | undefined): string {
  if (message.kind === 'osc') return destinations?.find((d) => d.id === message.destinationId)?.host.trim() ?? '';
  const address = message.kind === 'http' ? message.url.trim() : message.kind === 'companion' ? `http://${message.address.trim()}` : '';
  try { return address ? new URL(address).hostname : ''; } catch { return ''; }
}

/** One device message's row. `cue`: as it was sent, its message in the open. */
export function deviceRow(cue: ShowCue, which: 'take' | 'out', destinations: readonly OscDestination[] | undefined, locked: boolean, done: { ok: boolean; note: string }): NewRow {
  const message = readControl(cue.control);
  const details = message ? controlDetails(message, destinations).find((d) => (d.when === 'On Out') === (which === 'out')) : undefined;
  const host = message ? hostOf(message, destinations) : '';
  return {
    cueIds: [cue.id],
    cue: which === 'out' ? `${cue.label}, On Out` : cue.label,
    to: details?.to ?? '',
    what: details?.what ?? '',
    ...(message?.kind === 'http' ? { brief: { to: host || 'no address', what: message.method } } : {}),
    ...(done.ok ? {} : { refused: reasonOf(done.note) }),
    notes: [...(locked ? [LOCKED_NOTE] : []), ...(done.ok && host && !inNumbers(host) ? ['Name not looked up'] : [])],
  };
}

const seconds = (n: number) => `${Math.round(n * 100) / 100} s`;

/** How a file plays, in words: every setting the request carries. */
function playbackWords(p: MediaPlayback | undefined, loop?: boolean): string[] {
  const end = p?.end ?? (loop ? 'loop' : undefined);
  return [
    ...(p?.trim?.in !== undefined ? [`from ${seconds(p.trim.in)}`] : []),
    ...(p?.trim?.out !== undefined ? [`to ${seconds(p.trim.out)}`] : []),
    ...(p?.fadeIn ? [`fade in ${seconds(p.fadeIn)}`] : []),
    ...(p?.gain !== undefined && p.gain !== 1 ? [p.gain > 0 ? `level ${Math.round(200 * Math.log10(p.gain)) / 10} dB` : 'no sound'] : []),
    ...(end === 'loop' ? ['loops until Out'] : end === 'clear' ? [`clears at its end${p?.fadeOut ? `, fade out ${seconds(p.fadeOut)}` : ''}`] : end === 'hold' ? ['holds its last frame'] : []),
  ];
}

const dataWords = (data: SlotData | undefined) => Object.entries(data ?? {}).map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);

function actionWords(action: PlayoutAction): string {
  switch (action.verb) {
    case 'take':
      return [`Play ${action.item.name}`, ...playbackWords(action.playback, action.loop), ...(action.imageFit ? [action.imageFit === 'fit' ? 'fits the frame' : 'fills the frame'] : []), ...dataWords(action.data)].join(', ');
    case 'sequence':
      return [`Play ${action.entries.map((e) => [e.item.name, ...playbackWords(e.playback)].join(', ')).join(', then ')}`, ...(action.loop ? ['then from the start again, until Out'] : [])].join(', ');
    case 'ending':
      return action.then?.length ? `Then play ${action.then.map((e) => [e.item.name, ...playbackWords(e.playback)].join(', ')).join(', then ')}` : ['Change the ending', ...playbackWords(action.playback ?? { end: 'hold' })].join(': ');
    case 'update':
      return ['Update', ...dataWords(action.data)].join(', ');
    case 'out':
      return ['Take off', ...(action.fadeOut ? [`fade out ${seconds(action.fadeOut)}`] : [])].join(', ');
    case 'clear':
      return { casparcg: 'Clear the layer', vmix: 'Clear the player', obs: 'Stop and hide', ograf: 'Clear the place' }[action.slot.adapter];
    default:
      return { next: 'Next step', pause: 'Pause', resume: 'Resume' }[action.verb];
  }
}

type Shown = { id: string; cues?: readonly Pick<ShowCue, 'id' | 'label' | 'sourceId'>[]; playoutItems?: readonly PlayoutItem[] };

/** Where a request goes, in words. */
function placeWords(target: Target, slot: Slot, show: Shown | undefined): string {
  if (slot.adapter === 'casparcg') return `CasparCG ${target.adapter === 'casparcg' ? target.host : ''}, channel ${slot.channel}, layer ${slot.layer}`;
  if (slot.adapter === 'vmix') return 'player' in slot ? `vMix, NoaCG ${slot.player === 'clips' ? 'Clips' : 'Audio'}` : `vMix, overlay ${slot.overlay}`;
  if (slot.adapter === 'obs') return `OBS, scene ${slot.scene}, source ${slot.source}`;
  const same = JSON.stringify([slot.rendererId, slot.renderTarget]);
  const item = show?.playoutItems?.find((i) => { const at = ografPlaceOf(i); return at && JSON.stringify([at.rendererId, at.renderTarget]) === same; });
  return `OGraf server ${target.adapter === 'ograf' ? target.baseUrl : ''}, ${ografPlaceName(item) || slot.rendererId}`;
}

/** Writes the rows of the playout systems' requests: it remembers which cue holds a place, since an Out
 *  names the place only. */
export function serverRows(): (target: Target, action: PlayoutAction, show: Shown | undefined, refused?: string) => NewRow {
  const holds = new Map<string, readonly string[]>();
  return (target, action, show, refused) => {
    // vMix and an OGraf server are sent a cue's id with its production's and its item's.
    const idOf = (named: string) => show?.cues?.find((c) => named === vmixCueIdentity(show.id, c.id, c.sourceId) || named === ografCueIdentity(show.id, c.id, c.sourceId))?.id ?? named;
    const place = JSON.stringify(action.slot);
    const entries = action.verb === 'sequence' ? action.entries : action.verb === 'ending' ? (action.then ?? []) : [];
    const named = (action.verb === 'take' ? (action.cueId ? [action.cueId] : []) : entries.flatMap((e) => e.cueId ?? [])).map(idOf);
    const playing = holds.get(place) ?? [];
    // An ending set to play more adds its cues to what the layer runs through.
    const cueIds = !named.length ? playing : action.verb === 'ending' ? [...new Set([...playing, ...named])] : named;
    if (!refused) {
      if (named.length) holds.set(place, cueIds);
      else if (action.verb === 'out' || action.verb === 'clear') holds.delete(place);
    }
    const files = action.verb === 'take' ? (action.item.kind === 'media' ? [action.item.name] : []) : entries.map((e) => e.item.name);
    const unknown = files.filter((name) => {
      const item = show?.playoutItems?.find((i) => i.kind === 'media' && i.name === name);
      return item?.mediaKind !== 'still' && !(item?.frames && item.fps);
    });
    return {
      cueIds,
      cue: (action.verb === 'ending' ? playing : cueIds).map((id) => show?.cues?.find((c) => c.id === id)?.label ?? '').filter(Boolean).join(', '),
      to: placeWords(target, action.slot, show),
      what: actionWords(action),
      ...(refused ? { refused } : {}),
      notes: refused || !unknown.length ? [] : [`${unknown.length < files.length ? `${unknown.join(', ')}: l` : 'L'}ength not known, 10 s here`],
    };
  };
}

/** The list as text to paste, newest first as it is drawn, a tab between its columns. */
export const listText = (rows: readonly PracticeRow[]): string =>
  [...rows].reverse().map((r) => [clockText(r.at), r.cue, r.to, r.what, ...(r.refused ? [`Refused: ${r.refused}`] : []), ...r.notes].map((part) => part.replace(/\s+/g, ' ').trim()).join('\t')).join('\n');
