// AN AGENT'S PRESS IN A PRACTICE (docs/work-specs/practice-run/spec.md Q16 to Q18): every cue and every folder,
// by the page's own ways, and what the agent reads of it. Nothing leaves a practice page, which is why this
// is allowed at all: these ways exist only with the proof that the page's seal held (./practiceSeal.ts), and
// an ordinary page cannot make one. There an agent has graphics only (./agentOperate.ts).
//
// Pure: runtime imports carry `.ts` so Node resolves them (scripts/agent-practice.test.mjs).

import type { AgentPractice, AgentPress } from '../backend/agentPass';
import type { PlayoutItem, ShowCue, ShowFolder } from '../model/shows';
import type { FolderStep, StepMemory } from './folderStep';
import type { PracticeList, PracticeRow } from './practiceList';
import type { PracticeProof } from './practiceSeal';
import { LOCKED_NOTE } from './practiceList.ts';
import { contentHash } from '../model/contentHash.ts';
import { isControlCue, isGraphicCue } from '../model/controlCue.ts';
import { canonicalJson } from '../model/ografTyped.ts';
import type { JsonValue } from '../model/productionData';
import type { ShowOpen } from '../model/showOpen';
import { folderName } from '../model/rundownRows.ts';
import { asksFirst } from '../model/askFirst.ts';
import { AGENT_ASKS } from './askFirst.ts';
import { inOrder, ONLY_PRESSED_FOLDER } from '../model/onlyPressed.ts';
import { folderMode } from '../model/showFolders.ts';

type Done = { ok: boolean; note: string; uncertain?: true };

/** The page's own ways to its cues and folders. */
export interface PracticeWays {
  folders: readonly ShowFolder[];
  membersOf: (folder: ShowFolder) => readonly ShowCue[];
  itemOf: (cue: ShowCue) => PlayoutItem | null;
  /** On now, read at each call: a clip or a graphic. A device cue never is. */
  up: (cue: ShowCue) => boolean;
  stepOf: (folder: ShowFolder) => FolderStep;
  /** A Take or a step of it is still going. */
  busy: (folder: ShowFolder) => boolean;
  /** It still has On Out messages to send. */
  owes: (folder: ShowFolder) => boolean;
  take: (cue: ShowCue) => Promise<Done | null>;
  /** Null when it had nothing to take off or to send. */
  out: (cue: ShowCue) => Promise<Done | null>;
  server: (cue: ShowCue, verb: 'update' | 'next') => Promise<Done | null>;
  takeFolder: (folder: ShowFolder) => Promise<unknown>;
  stepFolder: (folder: ShowFolder) => Promise<void>;
  outFolder: (folder: ShowFolder) => Promise<unknown>;
  /** The cue a One by one folder took last. */
  stepAt: (folder: ShowFolder) => StepMemory;
  /** Why the folder's last Take did not take this cue. */
  missed: (cue: ShowCue) => string | undefined;
  /** The fields of a graphic cue whose text comes from elsewhere: the production's data, a live candidate, a vote. */
  fixed: (cue: ShowCue) => readonly string[];
  /** Lay values over a cue for the rest of the practice, as a press that changes a score does (./practiceLayer.ts). */
  give: (cueId: string, values: Record<string, string>) => void;
  /** The page's note line. */
  said: () => string;
  allOut: () => Promise<void>;
  /** Cues All out leaves up. */
  keeps: (cue: ShowCue) => boolean;
  list: Pick<PracticeList, 'rows' | 'tried'>;
  /** What a person still does before the show is ready (model/showOpen.ts). */
  open: () => ShowOpen;
}

export interface PracticeDoor extends PracticeWays { readonly proof: PracticeProof }

/** The ways of a page whose seal held; none on any other page. */
export const practiceDoor = (proof: PracticeProof | null, ways: () => PracticeWays): { practice?: PracticeDoor } =>
  proof ? { practice: { ...ways(), proof } } : {};

const hashed = (holds: unknown): string => contentHash(canonicalJson(JSON.parse(JSON.stringify(holds)) as JsonValue));

/** What a clip or a device cue would play or send, as one short word (./agentOperate.ts `cueRevision`). */
export function practiceRevision(cue: ShowCue, item: PlayoutItem | null): string {
  return hashed([cue.source ?? null, cue.sourceId, cue.values, cue.playback ?? null, cue.imageFit ?? null, cue.control ?? null, item && [item.adapter ?? null, item.kind, item.name, item.channel ?? null, item.layer]]);
}

/** A folder's: how it runs, and each of its cues as it is. */
export const folderRevision = (folder: ShowFolder, members: readonly { id: string; rev: string; delayMs?: number }[]): string =>
  hashed([folderMode(folder), folder.end ?? null, folder.slot ?? null, members.map((m) => [m.id, m.rev, m.delayMs ?? null])]);

/** The newest rows the agent reads. */
const ROWS = 50;
const ROW_BYTES = 40_000;
const MOST_OPEN = 100;

/** One row, without what may hold a key: an HTTP request's path, query and body. */
const rowTold = (r: PracticeRow, short: (text: string) => string) => ({
  n: r.n,
  at: new Date(r.at).toISOString(),
  cue: short(r.cue),
  to: short(r.brief?.to ?? r.to),
  what: short(r.brief?.what ?? r.what),
  ...(r.refused ? { refused: short(r.refused) } : {}),
  ...(r.notes.length ? { notes: r.notes.map(short) } : {}),
});

/** What is still open, a line each, by name: the agent is asked what is not ready. */
const openWords = (open: ShowOpen, labelOf: (cueId: string) => string): string[] => [
  ...open.locked.map((id) => `${labelOf(id)} is locked until a person tests or allows it`),
  ...open.files.map((id) => `${labelOf(id)} has no file`),
  ...open.devices.map((d) => `${d.name} has no address`),
  ...open.outputs.map((id) => `${labelOf(id)} has no MIDI output`),
];

export function practiceState(ways: PracticeWays, cues: readonly ShowCue[], revOf: (cue: ShowCue) => string, short: (text: string) => string): AgentPractice {
  const encoder = new TextEncoder();
  let left = ROW_BYTES;
  const tried = ways.list.tried.get();
  // The newest first while there is room, then in the order they came.
  const rows = [...ways.list.rows.get()].slice(-ROWS).reverse().map((r) => rowTold(r, short))
    .filter((r) => (left -= encoder.encode(JSON.stringify(r)).length) >= 0).reverse();
  return {
    folders: ways.folders.flatMap((folder) => {
      const members = ways.membersOf(folder);
      if (!members.length) return [];
      const step = folderMode(folder) === 'manual' ? ways.stepOf(folder) : null;
      return [{
        id: folder.id,
        label: folderName(folder),
        mode: folderMode(folder),
        rev: folderRevision(folder, members.map((c) => ({ id: c.id, rev: revOf(c), delayMs: c.delayMs }))),
        cues: members.map((c) => c.id),
        ...(members.some(ways.up) ? { on: true as const } : {}),
        ...(step?.kind === 'take' ? { next: step.cueId } : {}),
      }];
    }),
    rows,
    open: openWords(ways.open(), (id) => cues.find((c) => c.id === id)?.label ?? 'A cue').slice(0, MOST_OPEN).map(short),
    untried: cues.filter((c) => !tried.has(c.id)).map((c) => c.id),
    values: true,
  };
}

export type PracticeAnswer = { outcome: 'ran' | 'refused' | 'failed' | 'unknown'; note: string };
const refused = (note: string): PracticeAnswer => ({ outcome: 'refused', note });
const answered = (done: Done | null): PracticeAnswer =>
  !done ? refused('Its file is no longer in the production.')
    : done.ok ? { outcome: 'ran', note: done.note.replace(/^✓ /, '') }
      : { outcome: done.uncertain ? 'unknown' : 'failed', note: done.note };

const CHANGED = 'It was edited since you read it. Read it again.';

/** A press on a clip, an item of a playout system or a device cue. */
export async function practiseCue(ways: PracticeWays, press: AgentPress, cue: ShowCue, rev: string): Promise<PracticeAnswer> {
  const { verb } = press;
  const device = isControlCue(cue);
  const on = ways.up(cue);
  if (verb === 'take' && on) return refused('It is already on. Use retake to play it again.');
  if (device && verb !== 'take' && verb !== 'out') return refused('A device cue has only take and out.');
  if (!device && verb !== 'take' && !on) return refused('It is not on.');
  if ((verb === 'update' || verb === 'next') && ways.itemOf(cue)?.kind !== 'template') return refused('A clip has no such press. Use take, retake and out.');
  if (verb !== 'out' && verb !== 'next' && press.rev !== rev) return refused(CHANGED);
  switch (verb) {
    case 'take':
    case 'retake': {
      const since = newest(ways);
      return withLocked(ways, since, answered(await ways.take(cue)));
    }
    case 'update':
    case 'next':
      return answered(await ways.server(cue, verb));
    case 'out': {
      const since = newest(ways);
      const done = await ways.out(cue);
      if (!done && device) return refused('It has nothing to send on Out now.');
      const said = device ? refusals(ways, since, (r) => r.cueIds.includes(cue.id)) : [];
      return said.length ? { outcome: 'failed', note: said.join(' ') } : answered(done);
    }
    default:
      return refused('This page does not know that press.');
  }
}

/** What the presses' own rows say was refused since row `n`. */
const refusals = (ways: PracticeWays, n: number, of: (r: PracticeRow) => boolean) =>
  ways.list.rows.get().filter((r) => r.n > n && r.refused && of(r)).map((r) => (r.cue ? `${r.cue}: ${r.refused}` : r.refused!));

const sentence = (note: string) => (!note || /[.!?]$/.test(note) ? note : `${note}.`);
/** A practice tries a locked cue; the show itself refuses it, and a together folder that holds it as a whole. */
const withLocked = (ways: PracticeWays, n: number, answer: PracticeAnswer): PracticeAnswer => {
  const names = [...new Set(ways.list.rows.get().filter((r) => r.n > n && r.notes.includes(LOCKED_NOTE)).map((r) => r.cue))];
  return answer.outcome === 'ran' && names.length ? { ...answer, note: `${sentence(answer.note)} Outside a practice this press is refused until a person tests or allows ${names.join(' and ')}.`.trim() } : answer;
};

const newest = (ways: PracticeWays) => ways.list.rows.get().slice(-1)[0]?.n ?? 0;

/** A press on a folder: take starts it, next is one press on a One-by-one folder, out takes it off. */
export async function practiseFolder(ways: PracticeWays, press: AgentPress, folder: ShowFolder, rev: string): Promise<PracticeAnswer> {
  const { verb } = press;
  const members = ways.membersOf(folder);
  if (!members.length) return refused('It has no cues.');
  if (verb !== 'out' && !inOrder(members).length) return refused(ONLY_PRESSED_FOLDER);
  const step = folderMode(folder) === 'manual' ? ways.stepOf(folder) : null;
  const on = members.some(ways.up);
  if (verb !== 'out' && ways.busy(folder)) return refused('Its last press is still running.');
  if (verb === 'take' && (step ? step.kind !== 'take' : inOrder(members).some(ways.up))) return refused(step ? 'It is at its last cue. Use next or out.' : 'It is already on. Use out first.');
  if (verb === 'next' && !step) return refused('It runs by itself once taken. Only a One by one folder has next.');
  if (verb === 'next' && step?.kind === 'none') return refused('Everything in it is on. Use out.');
  if (verb === 'out' && !on && !ways.busy(folder) && !ways.owes(folder)) return refused('It is not on.');
  if (verb !== 'take' && verb !== 'next' && verb !== 'out') return refused('A folder has take, next and out.');
  const takes = step?.kind === 'take' ? members.filter((c) => c.id === step.cueId) : step ? [] : inOrder(members);
  if (verb !== 'out' && takes.some(asksFirst)) return refused(AGENT_ASKS);
  if (verb !== 'out' && press.rev !== rev) return refused(CHANGED);
  const since = newest(ways);
  await (verb === 'out' ? ways.outFolder(folder) : step ? ways.stepFolder(folder) : ways.takeFolder(folder));
  const ids = new Set(members.map((c) => c.id));
  const said = refusals(ways, since, (r) => r.cueIds.some((id) => ids.has(id)) || r.cue === folderName(folder));
  if (verb === 'out') {
    const left = members.filter(ways.up).map((c) => c.label);
    return left.length || said.length ? { outcome: 'failed', note: [...said, ...(left.length ? [`Still on: ${left.join(', ')}`] : [])].join(' ') } : { outcome: 'ran', note: '' };
  }
  if (!step) {
    // A graphic that was not taken leaves no row; the folder keeps why. A Take refused whole tried none.
    const rows = ways.list.rows.get().filter((r) => r.n > since);
    if (rows.some((r) => r.refused && !r.cueIds.length)) return refused(said.join(' '));
    const told = new Set(rows.filter((r) => r.refused).flatMap((r) => r.cueIds));
    said.push(...members.filter((c) => !told.has(c.id)).flatMap((c) => ways.missed(c) ?? []));
    if (!said.length) return withLocked(ways, since, { outcome: 'ran', note: '' });
  }
  if (said.length) return { outcome: members.some(ways.up) || ways.list.rows.get().some((r) => r.n > since && !r.refused) ? 'failed' : 'refused', note: said.join(' ') };
  // Nor does a step's: where the folder stands says whether it took the cue.
  const next = step?.kind === 'take' ? members.find((c) => c.id === step.cueId) : undefined;
  if (next ? ways.stepAt(folder) === next.id && (!isGraphicCue(next) || ways.up(next)) : !ways.stepAt(folder)) {
    return withLocked(ways, since, { outcome: 'ran', note: next ? `It took ${next.label}.` : 'It is back at its first cue.' });
  }
  // The page draws its note a moment after the press.
  await new Promise((resolve) => setTimeout(resolve, 100));
  return { outcome: 'failed', note: ways.said() || 'It did not go on to its next cue.' };
}

/** The page's own All out: clips, folders and what devices are owed too. */
export async function practiseAllOut(ways: PracticeWays, cues: readonly ShowCue[]): Promise<PracticeAnswer> {
  const since = newest(ways);
  await ways.allOut();
  const still = () => cues.filter((c) => ways.up(c) && !ways.keeps(c)).map((c) => c.label);
  // An OGraf server's places are cleared beside the rest, and All out does not wait for them.
  for (let tries = 20; still().length && tries; tries -= 1) await new Promise((resolve) => setTimeout(resolve, 100));
  const said = refusals(ways, since, () => true);
  const left = still();
  if (left.length) said.push(`Still on: ${left.join(', ')}`);
  return said.length ? { outcome: 'failed', note: said.join(' ') } : { outcome: 'ran', note: '' };
}

