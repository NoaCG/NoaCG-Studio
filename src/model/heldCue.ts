// LOCKED DEVICE CUES (docs/work-specs/agent-whole-show/spec.md L1-L6).
//
// A device cue that came with a delivery arrives locked: its message sits inside a `held` record that
// no sender can read (./controlCue.ts `readLocked`), so nothing it does can reach a desk or a mixer. A
// person opens the cue and presses Send test, or allows it in the list of locked cues, which shows every
// message whole. Once every message the cue has was sent as it stands, to the address it has now, or was
// allowed as it stands, the message takes the record's place and the cue is an ordinary one.
//
// Pure, so Node runs it (scripts/held-cue.test.mjs). NOT for the modules that send: they take a
// message from `readControl` alone.

import { oscOutMessage, readControl, readLocked, type ControlRecord, type HeldControlV1, type OscDestination } from './controlCue.ts';

export type ControlVerb = 'take' | 'out';

/** `message`, locked. */
export const holdControl = (message: ControlRecord): HeldControlV1 => ({ v: 1, kind: 'held', message });

/** The message of a control cue, locked or not, or null: what is shown and edited, never what is sent. */
export const shownControl = (raw: unknown): ControlRecord | null => readControl(raw) ?? readLocked(raw)?.message ?? null;

/** Why a locked cue is not sent. */
export const stillLocked = (label: string): string => `${label} is locked until you test it or allow it.`;

/** Why a cue that waits for its file is not taken. */
export const noFileYet = (label: string): string => `${label} has no file yet. Choose one.`;

/** A locked cue as its editor, its row and its test see it, with its message in the open; any other cue
 *  as it is. NEVER handed to a Take. */
export function openedCue<T extends { control?: unknown }>(cue: T): T {
  const held = readLocked(cue.control);
  return held ? { ...cue, control: held.message } : cue;
}

/** Where a message goes when the message itself does not say: an OSC destination's address now. */
export function testAddress(message: ControlRecord, destinations: readonly OscDestination[] | undefined): string | undefined {
  if (message.kind !== 'osc') return undefined;
  const d = destinations?.find((x) => x.id === message.destinationId);
  return d ? `${d.host.trim()}:${d.port}` : undefined;
}

/** The tests a cue with this message needs, in order. */
export const testsNeeded = (message: ControlRecord): ControlVerb[] => (oscOutMessage(message) ? ['take', 'out'] : ['take']);

/** A record as text whatever order its members are in: a team's database hands them back in its own. */
const plain = (value: unknown): string => JSON.stringify(value, (_key, v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);

/** The tests a locked cue still needs: one counts only when what was sent is what the cue holds now, and
 *  it went where the cue sends now. */
export function testsLeft(held: HeldControlV1, destinations: readonly OscDestination[] | undefined): ControlVerb[] {
  const message = plain(held.message);
  const to = testAddress(held.message, destinations);
  return testsNeeded(held.message).filter((which) => {
    const test = held.sent?.[which];
    return !test || plain(test.message) !== message || test.to !== to;
  });
}

/** What a locked cue's record becomes after `test` of it was sent: its message when that was the last
 *  test it needed, else the record with the test in it. Null when the cue is no longer what was tested. */
export function unlockedBy(held: HeldControlV1, which: ControlVerb, test: HeldTestSent, destinations: readonly OscDestination[] | undefined): ControlRecord | HeldControlV1 | null {
  const next: HeldControlV1 = { ...held, sent: { ...held.sent, [which]: { message: test.message, ...(test.to !== undefined ? { to: test.to } : {}) } } };
  const left = testsLeft(next, destinations);
  if (left.includes(which)) return null;
  return left.length ? next : held.message;
}

/** What a test sent, taken before it left. */
export interface HeldTestSent {
  message: ControlRecord;
  to?: string;
}

/** A locked cue as a person saw it in the list of locked cues: its message, and where it would go. */
export interface SeenCue extends HeldTestSent {
  cueId: string;
}

/** The locked cues of a rundown as they are now, for the list a person reads before allowing them. */
export function seenNow<T extends { id: string; control?: unknown }>(cues: readonly T[] | undefined, destinations: readonly OscDestination[] | undefined): (SeenCue & { cue: T; destinations: readonly OscDestination[] | undefined })[] {
  return (cues ?? []).flatMap((cue) => {
    const held = readLocked(cue.control);
    return held ? [{ cueId: cue.id, message: held.message, to: testAddress(held.message, destinations), cue, destinations }] : [];
  });
}

/** Whether two looks at a cue saw the same message, going to the same place. */
export const sameSeen = (a: HeldTestSent, b: HeldTestSent): boolean => plain(a.message) === plain(b.message) && a.to === b.to;

/** The message of a locked cue a person has allowed, or null when it is no longer what they saw. */
export const allowedBy = (raw: unknown, seen: HeldTestSent, destinations: readonly OscDestination[] | undefined): ControlRecord | null => {
  const held = readLocked(raw);
  return held && sameSeen({ message: held.message, to: testAddress(held.message, destinations) }, seen) ? held.message : null;
};
