// OUR SAMPLE NAME ON ITS WAY TO AIR (#5073). A name graphic taken without typing airs the name its design
// was made with. The rundown says so, and the first Take that viewers would see asks once, then does what
// the operator chose. The rules and the failure cases are in the issue.
//
// Only a text that is still the field's own default counts, so a guest who shares a name with one of our
// other designs is never asked about. Pure: scripts/sample-name.test.mjs runs it in Node.

import { SAMPLE_PEOPLE } from './samplePeople.ts';

const plain = (text: string) => text.trim().toLowerCase();
const PEOPLE = new Set(SAMPLE_PEOPLE.map(plain));

export const isSamplePerson = (text: string): boolean => PEOPLE.has(plain(text));

/** The first text of a graphic that would air as our own sample of a person's name, or null. `airs`: what a
 *  Take would air in a field, undefined for its default. `follows`: the fields that take their text from a
 *  source, which is the user's data whatever it says. */
export function sampleNameOf(
  fields: readonly { key: string; sample: unknown }[],
  airs: (key: string) => string | undefined,
  follows: (key: string) => boolean,
): string | null {
  for (const { key, sample } of fields) {
    if (typeof sample !== 'string' || !isSamplePerson(sample) || follows(key)) continue;
    const text = airs(key) ?? sample;
    if (plain(text) === plain(sample)) return text.trim();
  }
  return null;
}

export const sampleMark = (name: string) => `Still has our sample name, “${name}”`;
export const sampleQuestion = (name: string) => `“${name}” is our sample name. Take it anyway?`;
export const sampleAired = (name: string) => `On air with our sample name, “${name}”.`;

/** What a Take would put on air: a cue, a folder's cues together, or the next cue of One by one. */
export interface SampleTarget {
  /** `play`: by a shortcut, a pin or a card, which leaves the selection alone. `retake` and `update`: of a cue that is
   *  up, which only ./mixedRows.ts asks about. */
  kind: 'take' | 'play' | 'folder' | 'step' | 'retake' | 'update';
  /** The cue, or the folder. */
  id: string;
  /** Every cue the press would take. */
  cueIds: readonly string[];
}

/** The question that stands. */
export interface SampleAsk extends SampleTarget {
  /** The production it is about. */
  show: string;
  /** The cues with a sample name, each with the name as it was asked about. */
  named: readonly { cueId: string; name: string }[];
}

/** When the press being handled was made, by the clock of an event's `timeStamp`: a busy page can handle it late. */
export const pressMade = (): number => (globalThis as { event?: Event }).event?.timeStamp ?? performance.now();

/** A key's repeat never answers, nor does a press made before the question could be read. */
export const SAMPLE_ANSWER_MS = 700;

export const sameTake = (a: SampleTarget, b: SampleTarget) =>
  a.id === b.id && a.cueIds.length === b.cueIds.length && a.cueIds.every((id, i) => id === b.cueIds[i]);

/** The names of a question that still stand: what a Take would air of them now, nobody having said yes. */
export const sampleStands = (ask: SampleAsk, now: SampleAsk['named']): SampleAsk['named'] =>
  ask.named.filter((a) => now.some((n) => n.cueId === a.cueId && plain(n.name) === plain(a.name)));

/** Whether an Out ends the question: of its cue, its folder, or the graphic of a cue it named.
 *  `graphicOf` answers null for a cue that is gone. */
export const outEndsAsk = (ask: { id: string; named: readonly { cueId: string }[] }, of: { cueId?: string | null; folderId?: string | null; graphic?: string | null }, graphicOf: (cueId: string) => string | null): boolean =>
  (!!of.folderId && ask.id === of.folderId) || ask.named.some((n) => n.cueId === of.cueId || (!!of.graphic && graphicOf(n.cueId) === of.graphic));

const answerKey = (cueId: string, name: string) => JSON.stringify([cueId, plain(name)]);
/** What was said yes to. */
interface Answers {
  has: (cueId: string, name: string) => boolean;
  add: (cueId: string, name: string) => void;
}
function everyAnswer(): Answers {
  const yes = new Set<string>();
  return { has: (cueId, name) => yes.has(answerKey(cueId, name)), add: (cueId, name) => void yes.add(answerKey(cueId, name)) };
}

/** What the page hands to a press or an answer. */
export interface SampleGateIo {
  show: string;
  /** The question that stands, or null. */
  standing: SampleAsk | null;
  /** The cues of these that viewers would see with our sample name, and nobody said yes to yet. */
  named: (cueIds: readonly string[]) => SampleAsk['named'];
  set: (ask: SampleAsk | null) => void;
  /** Another question of the page gives way: one stands at a time. */
  alone: () => void;
}

/** What a yes would let go now. */
export interface SampleAnswer {
  /** What the note calls it. */
  what: string;
  /** The cues it would take: none once a step has nothing next. */
  takes: readonly string[];
  /** Why the page would refuse it, or null. */
  refused: string | null;
}

/** What the page remembers of its answers, and the question that stands. */
export function createSampleAsks(yes: Answers = everyAnswer()) {
  /** When the question that stands was drawn, by the clock of an event's `timeStamp`. */
  let drawnAt: number | null = null;
  const asks = {
    /** What the operator has not said yes to yet. */
    unanswered: (cueId: string, name: string | null) => name !== null && !yes.has(cueId, name),
    asking: () => { drawnAt = null; },
    drew: (at: number) => { drawnAt ??= at; },
    said: (ask: Pick<SampleAsk, 'named'>) => { for (const { cueId, name } of ask.named) yes.add(cueId, name); },
    /** What one press does: it goes, it asks, it answers the question that stands, or it is too early to. */
    judge: (ask: SampleAsk | null, press: SampleTarget, named: SampleAsk['named'], at = pressMade()): 'go' | 'ask' | 'yes' | 'wait' => {
      if (named.length === 0) return 'go';
      if (!ask || !sameTake(ask, press) || named.some((n) => !ask.named.some((a) => a.cueId === n.cueId && plain(a.name) === plain(n.name)))) return 'ask';
      return drawnAt !== null && at - drawnAt >= SAMPLE_ANSWER_MS ? 'yes' : 'wait';
    },
    ask: (io: SampleGateIo, target: SampleTarget, named: SampleAsk['named']) => {
      io.alone();
      asks.asking();
      io.set({ kind: target.kind, id: target.id, cueIds: target.cueIds, show: io.show, named });
    },
    /** Before a Take of the page's own operator leaves, and before anything marks it: `held` while it asks,
     *  `yes` when it is the second press, which answers. */
    press: (io: SampleGateIo, target: SampleTarget | null, at?: number): 'go' | 'held' | 'yes' => {
      if (!target) return 'go';
      const named = io.named(target.cueIds);
      const does = asks.judge(io.standing, target, named, at);
      if (does === 'ask') asks.ask(io, target, named);
      if (does === 'yes') {
        asks.said(io.standing!);
        io.set(null);
      }
      return does === 'ask' || does === 'wait' ? 'held' : does;
    },
    /** Yes to the question, judged as things stand now: whether the Take goes, or why not. It never takes
     *  what it was not asked about, nor anything off. A name that came since is asked about first. */
    answer: (io: SampleGateIo, now: SampleAnswer): { send: boolean; note: string | null } => {
      const ask = io.standing;
      if (!ask) return { send: false, note: null };
      io.set(null);
      if (!sameTake(ask, { ...ask, cueIds: now.takes })) return { send: false, note: `Take was not sent: ${now.what} has changed since the question. Press again to take it.` };
      if (now.refused) return { send: false, note: `Take was not sent: ${now.refused}` };
      asks.said(ask);
      const since = io.named(now.takes);
      if (since.length === 0) return { send: true, note: null };
      asks.ask(io, ask, since);
      return { send: false, note: null };
    },
  };
  return asks;
}
