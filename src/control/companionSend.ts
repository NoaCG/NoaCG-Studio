// ONE COMPANION CUE'S PRESS, AS PLAIN DATA (docs/work-specs/companion-cues/spec.md; the OSC cue's
// rules in ./oscSend.ts).
//
// What a Take of a Companion cue presses, why it would not, the sentence the operator reads after, and
// what its row warns of before. The page carries it out through the paired NoaCG Bridge
// (control/playoutLink.ts `pressCompanion`), which looks at the button first. Nothing here retries, and
// a warning never blocks a Take: the Bridge's look at the press decides.

import type { CompanionControlV1 } from '../model/controlCue.ts';
import { companionAddressProblem, controlReadOnly, readControl } from '../model/controlCue.ts';
import type { ShowCue } from '../model/shows';
import type { OscSendResult } from './playoutLink';
import type { CompanionLookWire, CompanionPlaceWire, CompanionPressWire } from './playoutProtocol';
import type { OscSendDone } from './oscMarks.ts';

type Cue = Pick<ShowCue, 'id' | 'label' | 'source' | 'control'>;

/** The cue's button, or null when it is not a Companion cue this build reads. */
export function companionControlOf(cue: Pick<ShowCue, 'source' | 'control'>): CompanionControlV1 | null {
  if (controlReadOnly(cue)) return null;
  const control = readControl(cue.control);
  return control?.kind === 'companion' ? control : null;
}

/** Why this Companion cue cannot be taken now, or null. `paired`: this browser holds a Bridge pairing. */
export function companionBlocker(cue: Pick<Cue, 'label' | 'source' | 'control'>, paired: boolean): string | null {
  const control = companionControlOf(cue);
  if (!control?.page) return `${cue.label} has no Companion button. Pick one.`;
  const problem = companionAddressProblem(control.address);
  if (problem) return `${cue.label}: ${problem}`;
  if (!paired) return 'Connect NoaCG Bridge in Playout settings to send Companion cues.';
  return null;
}

/** What a button is called in a sentence: its text, or its place when it has none. */
export const buttonName = (c: Pick<CompanionControlV1, 'name' | 'page' | 'row' | 'column'>): string => c.name || `button ${c.page}/${c.row}/${c.column}`;

/** The rundown row's dim summary for a Companion cue: `Layer on  2/0/3`, the place as Companion writes
 *  it. The button's text is left out when the cue has the same name. */
export function companionRowSummary(cue: Pick<ShowCue, 'label' | 'source' | 'control'>): string {
  const control = companionControlOf(cue);
  if (!control?.page) return 'Companion, no button';
  return [control.name === cue.label ? '' : control.name, `${control.page}/${control.row}/${control.column}`].filter(Boolean).join('  ');
}

/** One press of a Companion cue, carried out: one press under a fresh send id, sent once through
 *  `io.send` (the page's `pressCompanion`). It has no On Out. `label` names the press (Take, Send test). */
export async function companionTake(
  cue: Cue,
  label: string,
  which: 'take' | 'out',
  io: { sendId: (cueId: string) => string; send: (request: CompanionPressWire) => Promise<OscSendResult> },
): Promise<OscSendDone> {
  const blocked = which === 'out' ? `${cue.label} has no On Out button.` : companionBlocker(cue, true);
  if (blocked) return { ok: false, note: `${label} was not sent: ${blocked}` };
  const c = companionControlOf(cue)!;
  const outcome = await io.send({ sendId: io.sendId(cue.id), address: c.address.trim(), page: c.page, row: c.row, column: c.column, pageName: c.pageName, ...(c.anyName ? {} : { name: c.name }) });
  if (outcome.state === 'sent') return { ok: true, note: `✓ ${cue.label}: Companion pressed ${buttonName(c)}`, receipt: `Companion pressed ${buttonName(c)}. It does not say whether the device obeyed.` };
  if (outcome.state === 'uncertain') return { ok: false, note: `${cue.label}: ${outcome.detail}`, uncertain: true };
  return { ok: false, note: `${cue.label} was not sent: ${outcome.detail}` };
}

/** What Companion showed when last asked, by its address, with the buttons it was asked about, or why
 *  it could not be read. */
export type CompanionLooks = Readonly<Record<string, { found: CompanionLookWire; asked: readonly CompanionPlaceWire[] } | { detail: string }>>;

/** The buttons a rundown names, by Companion address: what the page asks about. */
export function companionPlaces(cues: readonly Pick<ShowCue, 'source' | 'control'>[]): Record<string, CompanionPlaceWire[]> {
  const places: Record<string, Map<string, CompanionPlaceWire>> = {};
  for (const cue of cues) {
    const c = companionControlOf(cue);
    if (!c?.page || companionAddressProblem(c.address)) continue;
    (places[c.address.trim()] ??= new Map()).set(`${c.page}/${c.row}/${c.column}`, { page: c.page, row: c.row, column: c.column });
  }
  return Object.fromEntries(Object.entries(places).map(([address, at]) => [address, [...at.values()]]));
}

export interface CompanionWarning {
  text: 'NO COMPANION' | 'NO BUTTON' | 'RENAMED' | 'DEVICE FAULT';
  title: string;
}

/** What a cue's row warns of, from the last look at Companion, or null. */
export function companionWarning(cue: Pick<ShowCue, 'source' | 'control'>, looks: CompanionLooks): CompanionWarning | null {
  const c = companionControlOf(cue);
  const look = c?.page ? looks[c.address.trim()] : undefined;
  if (!c || !look) return null;
  if ('detail' in look) return { text: 'NO COMPANION', title: look.detail };
  const here = (b: CompanionPlaceWire) => b.page === c.page && b.row === c.row && b.column === c.column;
  // A button picked since: the next look says.
  if (!look.asked.some(here)) return null;
  const page = look.found.pages.find((p) => p.page === c.page);
  const button = look.found.buttons.find(here);
  if (!page || !button) return { text: 'NO BUTTON', title: `Companion has no button at page ${c.page}, row ${c.row}, column ${c.column}. A Take presses nothing.` };
  if (page.name !== c.pageName) return { text: 'RENAMED', title: `Page ${c.page} in Companion is now “${page.name}”, not “${c.pageName}”. A Take presses nothing. Pick the button again.` };
  if (!c.anyName && button.text !== c.name) return { text: 'RENAMED', title: `The button is now “${button.text}”, not “${c.name}”. A Take presses nothing. Pick the button again.` };
  if (button.fault) return { text: 'DEVICE FAULT', title: 'Companion reports a fault with the device this button controls. Check it in Companion.' };
  return null;
}
