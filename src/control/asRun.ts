// THE AS-RUN LIST (#975): what was sent to air, and when, as rows of a table, read back from the
// production's command log. It says what was SENT to the outputs, never that a screen showed it.
//
// The rows come in the order the log numbers them (`seq`, migration 0071), which is the order the
// outputs run them, never by row id: a feed's row waiting behind a Take can hold the lower id.
//
// - One press is one line. Its rows share the sender's stamp (./livePath.ts `withSender`) and the
//   graphic: a Take is its data, its entrance and its marker (./cueItems.ts). Rows with no stamp fold
//   only while they stand beside each other.
// - The server may answer a Take with a correcting update of its own, right behind the data it
//   corrects (migration 0125): its values are the ones that stayed on air, so they replace the sent.
// - An update sent while the graphic is known to be off is left out: a feed writes on whether the
//   graphic is up or not. Before the log's first Take or Out of a graphic that is not known, and the
//   update stays. A graphic that takes itself off says so nowhere here, so its updates are marked.
// - An Out names the cue it took off: the last one taken on the graphic. With no Take of it in the
//   list, or a second Out, there is none to name.
// - The source is the door the row came through. An operator page sends presses, timed ends, vote
//   counts and what its own readers read, and the log does not tell them apart, so neither does this.
//
// Pure and `.ts` imports only: scripts/as-run.test.mjs drives it. It reads and writes nothing.

import type { ControlEventRow } from './hostedControl';
import { readEnds } from './folderEnds.ts';
import { END_WORDS, readWireArm } from './cueAuto.ts';
import { ografStepWords, readOgrafStep } from './ografSteps.ts';
import { readVoteMark } from './voteMark.ts';

/** What the names in the list are read from: the production as it is now. */
export interface AsRunNames {
  cue: (cueId: string) => string | null;
  layer: (graphic: string) => number | null;
  field: (graphic: string, field: string) => string | null;
  event: (graphic: string, event: string) => string | null;
  selfClearing: (graphic: string) => boolean;
}

export const AS_RUN_HEADER = ['Time', 'Action', 'Graphic', 'Layer', 'Cue', 'Values', 'Source'];

/** The rows that are no command: renderer reports, typing, pings. The read leaves them out. */
export const AS_RUN_SKIPS = ['live', 'staged', 'ping'] as const;

/** A correction is written in the statement of the row it corrects. */
const CORRECTION_MS = 50;

interface Line {
  at: string | undefined;
  graphic: string;
  /** The press: the sender's stamp, or null for a row without one. */
  press: string | null;
  action: string;
  cue: string;
  values: Record<string, string>;
  note: string;
  source: string;
  /** Sent while the graphic was known to be off, and nothing in the press has brought it on. */
  off: boolean;
  /** The round, when the line is only a poll's running count, written about once a second while
   *  people vote: the last of a round is listed. */
  count: string | null;
}

const two = (n: number) => String(n).padStart(2, '0');

/** "2026-12-24 22:41:03 +02:00": this computer's time, with its offset. */
export function asRunTime(at: string | undefined): string {
  const d = new Date(at ?? NaN);
  if (Number.isNaN(d.getTime())) return '';
  const offset = -d.getTimezoneOffset();
  const of = `${offset < 0 ? '-' : '+'}${two(Math.floor(Math.abs(offset) / 60))}:${two(Math.abs(offset) % 60)}`;
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())} ${of}`;
}

const SOURCE: Record<string, string> = { api: 'Data feed', sheet: 'Sheet or feed read by NoaCG', follow: 'Shared data', operator: 'Operator page' };

const textOf = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value) ?? '');

const pressOf = (msg: unknown, graphic: string): string | null => {
  const { snd } = msg as { snd?: { i?: unknown; at?: unknown } };
  return snd && typeof snd === 'object' ? `${snd.i}|${snd.at}|${graphic}` : null;
};

/** The list, oldest first, from rows in `seq` order. */
export function asRunLines(rows: readonly ControlEventRow[], names: AsRunNames): string[][] {
  const lines: Line[] = [];
  /** The open line of each press on each graphic. */
  const presses = new Map<string, Line>();
  const onAir = new Map<string, boolean>();
  /** The cue last taken on each graphic, until its Out. */
  const taken = new Map<string, string>();
  const takeOff = (graphic: string): string => {
    const cue = taken.get(graphic);
    taken.delete(graphic);
    return cue ?? '';
  };
  let last: { row: ControlEventRow; line: Line } | null = null;

  for (const row of rows) {
    const { graphic, msg } = row;
    if ((AS_RUN_SKIPS as readonly string[]).includes(msg.t)) continue;
    // An ending press also takes off what a folder could still send (./folderEnds.ts): no line for a
    // graphic that was off.
    if (readEnds(msg)?.idle && !onAir.get(graphic) && !presses.has(pressOf(msg, graphic) ?? '')) continue;
    const src = (msg as { src?: unknown }).src;
    const press = pressOf(msg, graphic);

    // The server's correction of the update right before it.
    if (last && msg.t === 'update' && src === 'operator' && !press && last.row.graphic === graphic && last.row.msg.t === 'update' && last.line.press) {
      const sent = last.row.msg.data ?? {};
      const near = Math.abs(Date.parse(row.created_at ?? '') - Date.parse(last.row.created_at ?? '')) <= CORRECTION_MS;
      if (near && Object.keys(msg.data ?? {}).every((key) => key in sent)) {
        Object.assign(last.line.values, msg.data);
        continue;
      }
    }

    const beside: Line | null = !press && !src && last && !last.line.press && last.line.graphic === graphic && folds(last.row.msg.t, msg) ? last.line : null;
    const open: Line | null = press ? presses.get(press) ?? null : beside;
    const line: Line = open ?? {
      at: row.created_at, graphic, press, action: '', cue: '', values: {}, note: '',
      source: typeof src === 'string' ? SOURCE[src] ?? '' : press ? SOURCE.operator : '',
      off: onAir.get(graphic) === false,
      count: null,
    };
    const round = msg.t === 'update' ? readVoteMark(msg.vote)?.round : undefined;
    line.count = round && (!open || open.count) ? `${graphic}|${round}` : null;

    switch (msg.t) {
      case 'cue': {
        if (msg.arm) {
          // A timed cue's end: the Out or Take it sends is a line of its own. Hold, Resume and the
          // rest change only when it comes.
          if (msg.arm !== 'fire') continue;
          line.action = 'Timed end';
          line.cue = msg.cue ? names.cue(msg.cue) ?? '' : '';
          line.note = END_WORDS[msg.then ?? readWireArm(msg.auto)?.then ?? 'out'];
          break;
        }
        onAir.set(graphic, !!msg.cue);
        line.action = msg.cue ? 'Take' : 'Out';
        line.cue = msg.cue ? names.cue(msg.cue) ?? '' : line.cue || takeOff(graphic);
        if (msg.cue) taken.set(graphic, line.cue);
        line.off = false;
        break;
      }
      case 'play':
        onAir.set(graphic, true);
        if (line.action !== 'Take') line.action = 'Play in';
        line.off = false;
        break;
      case 'stop':
        // Kept even when the graphic was off already: an Out is what the operator asked for.
        onAir.set(graphic, false);
        line.action = 'Out';
        line.cue ||= takeOff(graphic);
        line.off = false;
        break;
      case 'update':
        if (!line.action) line.action = 'Update';
        Object.assign(line.values, msg.data);
        for (const [key, value] of Object.entries(msg.typed?.values ?? {})) line.values[key] = textOf(value);
        if (Object.keys(line.values).length === 0 && msg.appearance) line.note = 'place and size';
        break;
      case 'next':
        line.action = 'Next';
        break;
      case 'step': {
        const op = readOgrafStep(msg.step);
        line.action = 'Next';
        line.note = op ? ografStepWords(op) : '';
        break;
      }
      case 'event':
        line.action = 'Button';
        line.note = names.event(graphic, msg.event) ?? msg.event;
        // The figures the press put on air ("+1" sends the new score with it).
        Object.assign(line.values, msg.payload);
        if (msg.typed?.args !== undefined) line.values.data = textOf(msg.typed.args);
        break;
      case 'snap':
        line.action = 'Set to a state';
        break;
      default:
        // A command a later version added.
        continue;
    }
    if (!open) {
      lines.push(line);
      if (press) presses.set(press, line);
    }
    last = { row, line };
  }

  const lastCount = new Map(lines.map((line) => [line.count, line]));
  return lines.filter((line) => !(line.off && line.action === 'Update') && (!line.count || lastCount.get(line.count) === line)).map((line) => {
    const values = Object.entries(line.values).map(([field, value]) => `${names.field(line.graphic, field) ?? field}: ${value}`);
    const unsure = names.selfClearing(line.graphic) && line.action !== 'Take' && line.action !== 'Out' && line.action !== 'Play in';
    return [
      asRunTime(line.at),
      unsure ? `${line.action} (may be off air)` : line.action,
      line.graphic,
      String(names.layer(line.graphic) ?? ''),
      line.cue,
      [line.note, ...values].filter(Boolean).join('; '),
      line.source,
    ];
  });
}

/** Whether an unstamped row belongs to the press of the unstamped row before it. */
function folds(before: string, msg: ControlEventRow['msg']): boolean {
  if (msg.t === 'play') return before === 'update';
  if (msg.t !== 'cue' || msg.arm) return false;
  return msg.cue ? before === 'play' : before === 'stop';
}
