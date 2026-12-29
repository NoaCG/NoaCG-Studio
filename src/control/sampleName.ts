// OUR SAMPLE NAME ON ITS WAY TO AIR (#5073). A name graphic taken without typing airs the name its design
// was made with. The rundown says so, and the first Take that viewers would see asks once, then does what
// the operator chose. The rules and the failure cases are in the issue.
//
// Only a text that is still the field's own default counts, so a guest who shares a name with one of our
// other designs is never asked about. Pure: scripts/sample-name.test.mjs runs it in Node.

import { SAMPLE_PEOPLE } from './samplePeople.ts';

const plain = (text: string) => text.trim().toLocaleLowerCase('en');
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
  /** `play`: by a shortcut, a pin or a card, which leaves the selection alone. */
  kind: 'take' | 'play' | 'folder' | 'step';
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
export const outEndsAsk = (ask: SampleAsk, of: { cueId?: string | null; folderId?: string | null; graphic?: string | null }, graphicOf: (cueId: string) => string | null): boolean =>
  (!!of.folderId && ask.id === of.folderId) || ask.named.some((n) => n.cueId === of.cueId || (!!of.graphic && graphicOf(n.cueId) === of.graphic));

const answerKey = (cueId: string, name: string) => JSON.stringify([cueId, plain(name)]);

/** What the page remembers of its answers, and the question that stands. */
export function createSampleAsks() {
  const yes = new Set<string>();
  /** When the question that stands was drawn, by the clock of an event's `timeStamp`. */
  let drawnAt: number | null = null;
  return {
    /** What the operator has not said yes to yet. */
    unanswered: (cueId: string, name: string | null) => name !== null && !yes.has(answerKey(cueId, name)),
    asking: () => { drawnAt = null; },
    drew: (at: number) => { drawnAt ??= at; },
    said: (ask: Pick<SampleAsk, 'named'>) => { for (const { cueId, name } of ask.named) yes.add(answerKey(cueId, name)); },
    /** What one press does: it goes, it asks, it answers the question that stands, or it is too early to. */
    judge: (ask: SampleAsk | null, press: SampleTarget, named: SampleAsk['named'], at = pressMade()): 'go' | 'ask' | 'yes' | 'wait' => {
      if (named.length === 0) return 'go';
      if (!ask || !sameTake(ask, press) || named.some((n) => !ask.named.some((a) => a.cueId === n.cueId && plain(a.name) === plain(n.name)))) return 'ask';
      return drawnAt !== null && at - drawnAt >= SAMPLE_ANSWER_MS ? 'yes' : 'wait';
    },
  };
}
