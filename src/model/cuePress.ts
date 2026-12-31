// A PRESS BY THIS PAGE THAT WROTE VALUES INTO A CUE (#4592): a goal, a plus or minus, a Reset. It is no
// edit, so it is no step of the rundown's history (./rundownHistory.ts). The history takes the value into
// every rundown it keeps, so Undo and Redo go on being checked exactly and never move the value back.
// Typing in the same cue takes it too, since a draft holds the whole text of its cue.

import type { CueFields } from './cueDraftCommit';
import type { RundownSlice } from './rundownHistory';
import type { ShowCue } from './shows';

export interface CuePress {
  cueId: string;
  values: Record<string, string>;
  /** What the store held in those fields just before. */
  was: Record<string, string | undefined>;
  /** What is typed in those fields gives way too: a row chosen on the dashboard (list-rules.md L2). */
  over?: true;
}

const holds = (values: Readonly<Record<string, string>>, press: CuePress) =>
  Object.entries(press.values).every(([key, value]) => values[key] === value);

const pressedCues = (cues: readonly ShowCue[], press: CuePress): ShowCue[] =>
  cues.map(cue => (cue.id === press.cueId ? { ...cue, values: { ...cue.values, ...press.values } } : cue));

/** `record` with the pressed values where it holds that cue, sharing everything else; itself when it
 *  holds them already. */
export function pressed<T extends { cues?: ShowCue[] }>(record: T, press: CuePress): T {
  const cue = record.cues?.find(candidate => candidate.id === press.cueId);
  return !cue || holds(cue.values, press) ? record : { ...record, cues: pressedCues(record.cues!, press) };
}

/** `pressed` for one press over many rundowns: two that were one stay one. */
export function pressing(press: CuePress): (slice: RundownSlice) => RundownSlice {
  const known = new Map<RundownSlice, RundownSlice>();
  return slice => {
    let next = known.get(slice);
    if (!next) known.set(slice, next = pressed(slice, press));
    return next;
  };
}

/** A text the store holds, with the pressed values. */
export const pressedText = (text: CueFields, press: CuePress): CueFields => ({ ...text, values: { ...text.values, ...press.values } });

/** A text being typed: a field typed otherwise than the store held it keeps what was typed, unless the press is over it. */
export const typedUnderPress = (text: CueFields, press: CuePress): CueFields => ({
  ...text,
  values: { ...text.values, ...Object.fromEntries(Object.entries(press.values).filter(([key]) => press.over || text.values[key] === press.was[key])) },
});
