// WHAT A PRACTICE PAGE CALLS THINGS (docs/work-specs/practice-run/spec.md Q10): nothing it plays is on air and
// nothing it takes was sent, so its monitors, rows, folder states and notes never say so. They pass their
// finished words through `said`, which on an ordinary page is the words as they are.
//
// A note also carries names, which are the user's words: a cue called "Sent off" keeps its name.

import { practised } from '../model/practicePage.ts';

const WORDS: readonly [RegExp, string][] = [
  [/\bON AIR\b/g, 'PLAYING'],
  [/\bOn air\b/g, 'Up'],
  [/\bon air\b/g, 'up'],
  [/\bNOT SENT\b/g, 'REFUSED'],
  [/\b(?:was|were) not sent\b/g, 'would not be sent'],
  [/\bSENDING\b/g, 'TRYING'],
  [/\bSending\b/g, 'Trying'],
  // A row has no room for the time beside the longer word; the list and the tooltip have it.
  [/\bSENT\b( \d\d:\d\d:\d\d)?/g, 'TRIED'],
  [/\bSent\b/g, 'Tried'],
  [/\bsent to\b/g, 'tried on'],
  [/(?<!not be )\bsent\b/g, 'tried'],
  // Nothing answered and nothing was pressed.
  [/(\S+) answered 200\b/g, 'tried on $1'],
  [/\bCompanion pressed\b/g, 'Companion would press'],
  [/\bOBS changed to\b/g, 'OBS would change to'],
  [/ It does not say whether the device obeyed\./g, ''],
];

const reworded = (text: string): string => WORDS.reduce((said, [from, to]) => said.replace(from, to), text);

/** `names`: the user's own in the text, which stay as they are. */
export function practiceWords(text: string, names: readonly string[] = []): string {
  const own = [...new Set(names)].filter((name) => name && reworded(name) !== name && text.includes(name)).sort((a, b) => b.length - a.length);
  if (!own.length) return reworded(text);
  const [name] = own;
  return text.split(name).map((part) => practiceWords(part, own.slice(1))).join(name);
}

/** The words as this page says them. */
export const said: (text: string, names?: readonly string[]) => string = practised === null ? (text) => text : practiceWords;
