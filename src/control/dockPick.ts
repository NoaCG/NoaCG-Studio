// THE PERMANENT DOCK LINK (docs/work-specs/obs-scene-operations/spec.md AC-9, ruling R2): bare
// `#/dock` opens the production this browser profile picked for the signed-in account. This module
// holds the rules and nothing of the browser: where a pick is kept and how it is read back, what a
// pick resolves to against the account's published productions, why a switch is refused, and what
// the switch asks. scripts/dock-pick.test.mjs runs it in Node.
//
// The pick lives on the device, per account. What is on air stays in the command log, and the
// session's `air` part stays the one owner of live state: nothing here reads or writes air.

import { oneEntryPerOutput } from './readiness';
import type { LiveEntry } from './livePath';

/** The pick's storage key: the account's own (model/accountScope.ts `accountKey` names it
 *  `spx-gfx-dock-pick@<account>`), so another account on this profile never reads or writes it. */
export const DOCK_PICK_KEY = 'spx-gfx-dock-pick';

/** The production the dock opens, as it was when it was picked. */
export interface DockPick {
  /** The account that picked it. A record naming another account is not this account's pick. */
  account: string;
  id: string;
  /** Its name when picked, to name it once it is gone. */
  name: string;
  /** Its team when picked, or null for the account's own: a team pick no longer listed whose team
   *  this account has left was lost to revoked access. */
  teamId: string | null;
}

/** A production the dock can open: one of the account's published productions, own or team. */
export interface DockChoice {
  id: string;
  name: string;
  teamId: string | null;
}

/** The stored text of a pick. */
export function writeDockPick(pick: DockPick): string {
  return JSON.stringify({ v: 1, account: pick.account, id: pick.id, name: pick.name, teamId: pick.teamId });
}

/**
 * The pick stored for `account`, or null. Text that is not a pick, or a pick another account made,
 * reads as no pick: the list is shown, and nothing opens that this account did not choose.
 */
export function readDockPick(text: string | null, account: string): DockPick | null {
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const r = raw as Partial<DockPick> | null;
  if (!r || typeof r !== 'object' || r.account !== account || typeof r.id !== 'string' || !r.id) return null;
  return {
    account,
    id: r.id.slice(0, 200),
    name: typeof r.name === 'string' ? r.name.slice(0, 200) : '',
    teamId: typeof r.teamId === 'string' && r.teamId ? r.teamId : null,
  };
}

/** What a pick comes to (AC-9). */
export type DockResolution =
  /** No pick: the list is shown. */
  | { kind: 'none' }
  /** The account's published productions or its teams are still being read. */
  | { kind: 'reading' }
  /** The picked production is published and this account can open it. */
  | { kind: 'open'; id: string }
  /** The pick cannot be opened: the list is shown with this line. Nothing is sent. */
  | { kind: 'gone'; why: 'deleted' | 'unpublished' | 'revoked' | 'unavailable' | 'not-here'; name: string };

/**
 * What a pick resolves to. `listed` is the account's published productions (null while it is read),
 * `teams` the teams this account is in (null while they are read, 'unread' when they could not be),
 * and `held` whether this account's library holds the production's record. `missing` is a production
 * the dock tried to open and whose record was not there, though the server lists it (#4774): most
 * often it was published a moment ago in another browser, and its record is still on its way. It may
 * also be one deleted elsewhere that the server has not swept yet, so its line claims neither.
 */
export function resolveDockPick(f: {
  pick: DockPick | null;
  listed: readonly DockChoice[] | null;
  teams: ReadonlySet<string> | null | 'unread';
  held: (id: string) => boolean;
  missing?: string | null;
}): DockResolution {
  const { pick } = f;
  if (!pick) return { kind: 'none' };
  if (f.listed === null) return { kind: 'reading' };
  const name = pick.name || 'The production';
  if (f.listed.some((c) => c.id === pick.id)) return f.missing === pick.id ? { kind: 'gone', why: 'not-here', name } : { kind: 'open', id: pick.id };
  if (pick.teamId) {
    if (f.teams === null) return { kind: 'reading' };
    // Teams that could not be read cannot say whether access was revoked or the production deleted.
    if (f.teams === 'unread') return { kind: 'gone', why: 'unavailable', name };
    if (!f.teams.has(pick.teamId)) return { kind: 'gone', why: 'revoked', name };
  }
  return { kind: 'gone', why: f.held(pick.id) ? 'unpublished' : 'deleted', name };
}

/**
 * Whether a record that was not there when the dock opened it is a deleted one, to be left out of
 * the list: it was open here and went away, or this library knows it as deleted. A production moved
 * to a team leaves that mark in the personal library too, so with a team the mark says nothing.
 */
export function dockRecordDeleted(f: { wasHeld: boolean; teamId: string | null; marked: boolean }): boolean {
  return f.wasHeld || (f.marked && !f.teamId);
}

/** The line naming a pick that cannot be opened. */
export function goneWords(gone: Extract<DockResolution, { kind: 'gone' }>): string {
  const { name, why } = gone;
  switch (why) {
    case 'deleted':
      return `${name} was deleted.`;
    case 'unpublished':
      return `${name} is not published.`;
    case 'not-here':
      return `${name} is published, but its rundown has not reached this browser yet. If it was published just now, pick it again in a moment.`;
    case 'revoked':
      return `${name} is no longer shared with you: you are not in its team.`;
    default:
      return `${name} is not available to this account.`;
  }
}

/** Why the list holds only published productions (AC-9). */
export const LIST_LINE = 'Only published productions are listed. A production that is not published cannot be controlled from OBS.';

/** What the dock says when no link of its production reports (AC-9): nothing about what OBS shows. */
export const NO_LINKS = 'No links reporting for this production';

/** One output link of the production, as Presence reports it. */
export interface ReportingLink {
  name: string;
  /** Where OBS has it. Only a scene link reports this; any other link's position is unknown. */
  position: 'program' | 'preview' | 'hidden' | 'unknown';
}

/** The production's links reporting now, one per output, from its Presence entries. A scene link is
 *  named by its scene; a link with no scene report (the whole production, another system) by its own
 *  name, at an unknown position. */
export function reportingLinks(peers: readonly LiveEntry[], sceneName: (id: string) => string | undefined): ReportingLink[] {
  return oneEntryPerOutput(peers).map((p) =>
    p.scene
      ? { name: sceneName(p.scene.id) ?? p.name ?? 'A scene link', position: p.scene.obs ?? 'unknown' }
      : { name: p.name || 'The output link', position: 'unknown' },
  );
}

/** What a switch is judged on (R2), read at the press and again at the confirm. */
export interface SwitchFacts {
  /** A command of this page is being sent, has not been confirmed, or is owed a resend. */
  sending: boolean;
  /** What is on air has been read since this page loaded or last reconnected (always true for a
   *  production that is not published: its air is this page's own). */
  airRead: boolean;
  /** Presence is joined, so the links below are what reports now. Unpublished: true. */
  linksRead: boolean;
  links: readonly ReportingLink[];
  /** The account's published productions, as last read, no longer hold this one (deleted or swept
   *  while the dock was open). Nothing can be sent through it, so its air and links need no reading
   *  to leave it. Absent or false while it is listed or the list was not read. */
  unlisted?: boolean;
}

/**
 * Why the dock may not switch away from its production now, or null (R2): a send pending or not
 * confirmed, air not read since load or reconnect, or a link reporting Program or an unknown
 * position. A link that reports Preview or hidden does not block, and neither does a link that is
 * not reporting at all. A production no longer published can always be left once nothing is pending.
 */
export function switchRefusal(f: SwitchFacts): string | null {
  if (f.sending) return 'A command is still being sent or is not confirmed. Wait for it, or press Stop sending.';
  if (f.unlisted) return null;
  if (!f.airRead) return 'What is on air has not been read since the dock opened or reconnected. Wait a moment.';
  if (!f.linksRead) return 'The links cannot be heard right now, so where OBS has them is not known.';
  const program = f.links.find((l) => l.position === 'program');
  if (program) return `${program.name} is on Program in OBS.`;
  const unknown = f.links.find((l) => l.position === 'unknown');
  if (unknown) return `${unknown.name} reports no OBS position, so it may be on Program.`;
  return null;
}

/** The one question a switch asks (R2): both productions, and how many graphics stay on in the one
 *  being left. */
export function switchQuestion(from: string, to: string, stayOn: number): string {
  const stay = stayOn === 0 ? 'Nothing is on air in it.' : stayOn === 1 ? '1 graphic stays on in it.' : `${stayOn} graphics stay on in it.`;
  return `Leave ${from} and open ${to}? ${stay} Nothing is sent to either.`;
}

/** Whether a dock press is still being sent or is not confirmed (control/dockPress.ts marks). */
export function pressesUnsettled(marks: Iterable<{ phase: string }>): boolean {
  for (const m of marks) if (m.phase === 'sending' || m.phase === 'unconfirmed') return true;
  return false;
}
