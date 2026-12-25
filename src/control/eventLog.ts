// The OPERATOR ACTION LOG (docs/CLOUD_PLAYOUT.md §4b): the command log, read back in the words
// an operator would use.
//
// The log has always existed — it is what makes recovery possible (docs/CONTROL_LAYER.md) — and
// nothing ever showed it to the person driving the show. "Did that take actually go?" was a
// question the system could answer and did not.
//
// What it shows is COMMANDS: what somebody asked the production to do. The two meta rows are
// deliberately absent. `staged` is typing (debounced, one row per few keystrokes, per operator)
// and would drown everything else; `live` is the RENDERER reporting back, which is a different
// fact with its own surfaces — the live chips and the renderer-connected indicator. Mixing all
// three produced a feed nobody could read, which is the failure mode of most event logs.

import type { ControlEventRow } from './hostedControl';
import type { ControlButton } from '../blocks/animMachine';
import { END_WORDS, countText, readWireArm } from './cueAuto';
import { readVoteMark } from './voteMark';
import { ografStepWords, readOgrafStep } from './ografSteps';
import { cyrb53 } from './payloadVersion';

/** One readable line of the log. `at` is null when the row's time is genuinely unknown. */
export interface LogEntry {
  /** The log row id, or a negative counter for a rehearsal's own local entries. */
  id: number;
  at: string | null;
  graphic: string;
  /** `note` is the one kind no LOG ROW produces: it is the surface saying something the operator
   *  asked for did not happen. Those are not commands and were never written to the log, so the
   *  feed is the only place on the surface that can say them. */
  kind: 'take' | 'out' | 'update' | 'next' | 'play' | 'stop' | 'event' | 'snap' | 'note' | 'auto';
  text: string;
  /** A running vote's counts following on air (#3467): how many updates this one line stands for.
   *  Consecutive ones on a graphic fold into it (`appendLogEntries`), a vote on two graphics into a
   *  line each (#4093), so the operator's own presses
   *  stay readable; the command log the outputs read keeps every row. */
  votes?: number;
  /** The vote round the line's updates carry: another round's start a new line. */
  round?: string;
  /** The oldest log row id folded into the line: a vote row of its graphic and round between that
   *  and the line's own id is already in it, so one delivered again is not counted again. */
  from?: number;
  /** The press the row belongs to, and nothing for a row no press sent (a feed's). Empty for a page's
   *  own row, which carries no stamp and stands beside the rest of its press. */
  press?: string;
  /** The values the row put on its graphic, as fingerprints: an Update sends every value, and its
   *  line says how many of them were new. A picture's value can be megabytes, so not the values. */
  sent?: Readonly<Record<string, number>>;
  /** On a "Played in" line, the id of the Take's data row: the Take is this line's, not an Update. */
  took?: number;
}

/** The place and size of a graphic, beside its fields in `LogEntry.sent`. */
const PLACE = ' place';

function fingerprints(...values: (Record<string, unknown> | undefined)[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of values) for (const [key, value] of Object.entries(part ?? {})) out[key] = cyrb53(typeof value === 'string' ? value : JSON.stringify(value) ?? '');
  return out;
}

/** How many entries a page keeps. A 24/7 production would otherwise grow this without bound,
 *  and nobody scrolls past a few hundred lines of an operator log looking for anything. */
export const LOG_LIMIT = 200;

/**
 * Turn one log row into a readable line, or null when it is not an operator action.
 * `cueLabel` resolves a cue id to its name — the operator wrote that name, so it is what they
 * will look for; the raw id is meaningless to them and is never shown.
 *
 * `eventLabel` does the same for a ⚡ action: the wire carries the machine's event id (`judge`),
 * and the operator pressed a button called "Reveal correct". Printing the id told a student the
 * log was about something other than what they did. Without a label (a graphic this surface
 * cannot read, a control since removed) the id is still better than nothing, so it falls back.
 */
export function describeLogRow(
  row: ControlEventRow,
  cueLabel: (cueId: string) => string | null,
  eventLabel?: (graphic: string, event: string) => string | null,
): LogEntry | null {
  const msg = row.msg;
  const { snd, src } = msg as { snd?: { i?: unknown; at?: unknown }; src?: unknown };
  const base = { id: row.id, at: row.created_at ?? null, graphic: row.graphic, ...(snd ? { press: `${snd.i}|${snd.at}` } : src ? {} : { press: '' }) };
  switch (msg.t) {
    case 'cue':
      // A TIMED CUE'S ARM CHANGING (migration 0075): the row keeps the lane's cue, so it must not
      // read as a take. The on-air anchor is a fact, not an action, and stays out of the feed.
      if (msg.arm) {
        const ends = msg.then ? END_WORDS[msg.then] : 'end';
        const ms = readWireArm(msg.auto)?.ms;
        const at = ms !== undefined ? ` at ${countText(ms)}` : '';
        switch (msg.arm) {
          case 'hold':
            return { ...base, kind: 'auto', text: `Held${at}` };
          case 'resume':
            return { ...base, kind: 'auto', text: `Resumed${at}` };
          case 'cancel':
            return { ...base, kind: 'auto', text: 'Manual: the timed end is off for this airing' };
          case 'fire':
            return { ...base, kind: 'auto', text: `Auto ${ends} sent` };
          case 'late':
            return { ...base, kind: 'auto', text: `Auto ${ends} missed` };
          default:
            return null;
        }
      }
      return msg.cue
        ? { ...base, kind: 'take', text: `Took “${cueLabel(msg.cue) ?? 'a cue'}”` }
        : { ...base, kind: 'out', text: 'Out' };
    case 'update': {
      const vote = readVoteMark(msg.vote);
      const sent = fingerprints(msg.data, msg.typed?.values, msg.appearance && { [PLACE]: msg.appearance });
      if (vote) return { ...base, kind: 'update', text: voteText(1), votes: 1, round: vote.round, sent };
      // How many of them were new is known beside the lines before it (`appendLogEntries`).
      return { ...base, kind: 'update', text: updateText(sent, {}), sent };
    }
    case 'play':
      return { ...base, kind: 'play', text: 'Played in' };
    case 'stop':
      return { ...base, kind: 'stop', text: 'Played out' };
    case 'next':
      return { ...base, kind: 'next', text: 'Next step' };
    case 'step': {
      const op = readOgrafStep(msg.step);
      return op && { ...base, kind: 'next', text: ografStepWords(op) };
    }
    case 'event':
      return { ...base, kind: 'event', text: `Pressed “${eventLabel?.(row.graphic, msg.event) ?? msg.event}”`, sent: fingerprints(msg.payload) };
    case 'snap':
      return { ...base, kind: 'snap', text: 'Snapped to a state (recovery)' };
    default:
      // 'staged', 'live', 'hello', and anything a future version adds. Unknown rows are DROPPED
      // rather than printed raw: a log that prints JSON at an operator has stopped being a log.
      return null;
  }
}

/**
 * The name a ⚡ press goes by in the log: the label on the button the operator pressed. Two
 * buttons of one graphic can share a label - a panel of scores has a "+1" per panelist - so a
 * shared label carries its section too ("Panelist 2 · +1"), or two different presses would read
 * as the same one. Null when the graphic declares no such event.
 */
export function eventLogLabel(buttons: ControlButton[], event: string): string | null {
  const button = buttons.find((b) => b.event === event);
  if (!button) return null;
  const shared = buttons.some((b) => b !== button && b.label === button.label);
  return shared && button.section ? `${button.section} · ${button.label}` : button.label;
}

/** Newest first, capped, and idempotent on row id — a re-delivered row (the tail refill after a
 *  socket gap replays what the socket already brought) must not appear twice. */
/** A NOTE for the activity feed: something the operator asked for that did not happen. It is no
 *  log row, so it takes the page's own negative id. */
export function noteEntry(id: number, text: string): LogEntry {
  return { id, at: new Date().toISOString(), graphic: '', kind: 'note', text };
}

/** A timed cue's own line (docs/RUNDOWN_AUTOMATION_PLAN.md §2.1): its end action sent or missed, a
 *  hold, a resume, Manual. Said by the surface that saw it, like a note, but it is an action. */
export function autoEntry(id: number, graphic: string, text: string): LogEntry {
  return { id, at: new Date().toISOString(), graphic, kind: 'auto', text };
}

const voteText = (n: number) => (n === 1 ? 'Updated the vote counts' : `Updated the vote counts ${n} times`);

/** What an Update changed: the fields whose value differs from `before`, what the graphic was last
 *  sent. Nothing is claimed when that is not known, past the one field a stepper sends. */
function updateText(sent: Readonly<Record<string, number>>, before: Readonly<Record<string, number>>): string {
  const keys = Object.keys(sent);
  const fields = keys.filter((key) => key !== PLACE);
  if (fields.length !== 1 && fields.some((key) => before[key] === undefined)) return 'Updated';
  const n = fields.filter((key) => sent[key] !== before[key]).length;
  if (n > 0) return n === 1 ? 'Updated 1 field' : `Updated ${n} fields`;
  return keys.some((key) => sent[key] !== before[key]) ? 'Updated the place and size' : 'Updated, nothing changed';
}

/** What `graphic` was last sent, from the lines older than `e`. */
function sentBefore(list: LogEntry[], e: LogEntry): Record<string, number> {
  const older = list.filter((line) => line.sent && line.graphic === e.graphic && !(e.id > 0 && line.id > e.id));
  return Object.assign({}, ...older.reverse().map((line) => line.sent));
}

/** Whether an update line and a "Played in" line are one Take's. Rows without a stamp are a Take's
 *  only side by side. */
const oneTake = (a: LogEntry, b: LogEntry, beside: boolean) =>
  a.kind !== b.kind && !a.votes && !b.votes && a.press !== undefined && a.press === b.press && a.graphic === b.graphic && (a.press !== '' || beside);

/** Whether `e` is a vote row already folded into `line`. */
const foldedInto = (line: LogEntry, e: LogEntry) =>
  !!line.votes && line.from !== undefined && line.graphic === e.graphic && line.round === e.round && e.id >= line.from && e.id <= line.id;

/** Newest first, capped, and idempotent on row id. A vote's follow update right after another of
 *  the same round on the same graphic folds into that line, which takes the newer row's id and
 *  time and the top; only that round's updates of other graphics may stand between. A row older than the line (a refill after a gap) is a line of its own, as any late row
 *  is, so it never folds across a press between.
 *
 *  A Take's data row takes no line: the Take sends it, and nobody pressed Update. */
export function appendLogEntries(current: LogEntry[], incoming: LogEntry[]): LogEntry[] {
  if (incoming.length === 0) return current;
  const seen = new Set(current.flatMap((e) => (e.took === undefined ? [e.id] : [e.id, e.took])));
  const fresh = incoming.filter((e) => !seen.has(e.id) && !(e.votes && e.id > 0 && current.some((line) => foldedInto(line, e))));
  if (fresh.length === 0) return current;
  let list = current;
  for (let e of fresh) {
    if (e.kind === 'update' || e.kind === 'play') {
      const pair = list.find((line, i) => (line.kind === 'update' || line.kind === 'play') && line.took === undefined && oneTake(line, e, i === 0 && e.kind === 'play'));
      if (pair && e.kind === 'update') {
        list = list.map((line) => (line === pair ? { ...line, sent: e.sent, took: e.id } : line));
        continue;
      }
      if (pair) {
        list = list.filter((line) => line !== pair);
        e = { ...e, sent: pair.sent, took: pair.id };
      } else if (e.kind === 'update' && !e.votes && e.sent) e = { ...e, text: updateText(e.sent, sentBefore(list, e)) };
    }
    const head = list[0];
    // A page's own lines (negative ids, the newest lowest) come in order; log rows by id.
    const newer = !!head && (e.id < 0 ? head.id < 0 : head.id > 0 && e.id > head.id);
    const at = e.votes && newer ? list.findIndex((line) => !line.votes || line.round !== e.round || line.graphic === e.graphic) : -1;
    const line = list[at];
    if (e.votes && line?.votes && line.round === e.round) {
      const votes = line.votes + e.votes;
      list = [{ ...e, text: voteText(votes), votes, from: line.from, sent: { ...line.sent, ...e.sent } }, ...list.filter((l) => l !== line)];
    } else list = [e.votes ? { ...e, from: e.id } : e, ...list];
  }
  return list.slice(0, LOG_LIMIT);
}

/** The clock an operator reads: local wall time, seconds included, because the question is
 *  always "was that the take I just did or the one before it?". Undated rows say so. */
export function logTime(at: string | null): string {
  if (!at) return '—';
  const d = new Date(at);
  return Number.isNaN(d.getTime())
    ? '—'
    : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}
