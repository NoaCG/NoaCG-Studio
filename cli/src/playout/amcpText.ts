// AMCP AS TEXT: the shapes ./amcp.ts sends and reads, with no socket. The CasparCG adapter's logic rests on
// this file alone, so a practice page can run it too (docs/BRIDGE.md, "The files a practice page runs").

import { UsageError } from '../usageError.js';
import type { AmcpReply, ServerChannel } from './protocol.js';

export type { AmcpReply } from './protocol.js';

export interface AmcpTarget {
  host: string;
  port: number;
  timeoutMs?: number;
}

/** A reply larger than this is refused rather than buffered: a thumbnail is about 160 KB, a
 *  whole media list a few hundred, so 8 MB is a wall nothing legitimate reaches. */
export const MAX_REPLY_BYTES = 8 * 1024 * 1024;

/** The wait for a command's answer. Long enough for a server busy loading a clip; short enough
 *  that an operator is told rather than left waiting. */
export const DEFAULT_TIMEOUT_MS = 4000;

/** "No answer" is its own class of failure, told apart from a dead socket by this type. A
 *  server whose media scanner is not running answers TLS and CLS with `501 TLS FAILED` only after
 *  its own HTTP timeout toward the scanner, about 5 s (measured on 2.5.0, 2026-09-22), so a list
 *  command waits longer than a cue does - see LIST_TIMEOUT_MS in the adapter. */
export class AmcpTimeout extends Error {
  /** The line was written to the server before the wait ran out, so it may still be run. A
   *  server that never connected cannot have run it. */
  readonly written: boolean;
  constructor(target: AmcpTarget, timeoutMs: number, written = false) {
    super(`No answer from ${target.host}:${target.port} within ${timeoutMs}ms.`);
    this.name = 'AmcpTimeout';
    this.written = written;
  }
}

export function parseAmcp(buffer: string): AmcpReply | null {
  const end = buffer.indexOf('\r\n');
  if (end < 0) return null;
  const status = buffer.slice(0, end);
  const code = Number.parseInt(status.trim().split(/\s+/)[0] ?? '', 10);
  if (!Number.isFinite(code)) return null;
  const rest = buffer.slice(end + 2);
  if (code === 200) {
    // Several lines, terminated by an empty one.
    const stop = rest.indexOf('\r\n\r\n');
    const single = rest.startsWith('\r\n') ? 0 : -1;
    if (single === 0) return { code, status, lines: [] };
    if (stop < 0) return null;
    return { code, status, lines: rest.slice(0, stop).split('\r\n').filter((l) => l !== '') };
  }
  if (code === 201 || code === 400) {
    // Exactly one line follows. 400 is the odd one: CasparCG echoes the command it refused,
    // but not every build does, so the caller's grace timer resolves it without the echo.
    const stop = rest.indexOf('\r\n');
    if (stop < 0) return null;
    return { code, status, lines: [rest.slice(0, stop)] };
  }
  return { code, status, lines: [] };
}

/** Sends one line and answers what came back: ./amcp.ts over a socket. */
export type AmcpSend = (target: AmcpTarget, command: string) => Promise<AmcpReply>;

// ---------------------------------------------------------------------------------------------
// Building command lines
// ---------------------------------------------------------------------------------------------

/**
 * A string argument, quoted the way CasparCG's tokenizer reads it (server
 * src/protocol/util/tokenize.cpp): inside double quotes exactly `\\`, `\"` and `\n` are escapes,
 * and a backslash before anything else is dropped. So every backslash, quote and line feed is
 * escaped, and a carriage return - which would end the COMMAND, not the argument - is refused:
 * that is command injection into a live channel and no escape exists for it.
 */
export function amcpQuote(value: string): string {
  if (value.includes('\r')) throw new UsageError('An AMCP argument may not contain a carriage return.');
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
}

/** `<channel>-<layer>` - CG addressing, and what PLAY/STOP take too. */
export function layerAddress(channel: number, layer: number): string {
  if (!Number.isInteger(channel) || channel < 1) throw new UsageError(`Channel must be a whole number from 1, got "${channel}".`);
  if (!Number.isInteger(layer) || layer < 0) throw new UsageError(`Layer must be a whole number from 0, got "${layer}".`);
  return `${channel}-${layer}`;
}

// ---------------------------------------------------------------------------------------------
// Reading replies
// ---------------------------------------------------------------------------------------------

/** `201 VERSION OK` + `2.5.0 69e8ad5 Stable`: the one data line is the version. */
export function parseVersion(reply: AmcpReply): string {
  return reply.lines[0]?.trim() ?? '';
}

/** Undo `amcpQuote` on a name the server quoted back to us. */
function unquote(token: string): string {
  const inner = token.startsWith('"') && token.endsWith('"') && token.length >= 2 ? token.slice(1, -1) : token;
  return inner.replace(/\\(["\\n])/g, (_, c: string) => (c === 'n' ? '\n' : c));
}

export interface TemplateEntry {
  name: string;
}

/**
 * `200 TLS OK` lines. Measured on 2.5.0 (2026-09-22): one bare id per line, upper-cased, the path
 * from the template root without its extension - `HOUSE_STRAP/HOUSE_STRAP`, `BK/SB01`. Older
 * builds quoted the name and appended a size and a timestamp; a quoted first token is honoured
 * and anything after it is ignored, so both shapes read.
 */
export function parseTls(lines: string[]): TemplateEntry[] {
  const out: TemplateEntry[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const quoted = /^"((?:[^"\\]|\\.)*)"/.exec(trimmed);
    const name = quoted ? unquote(quoted[0]) : trimmed.split(/\s+/)[0];
    if (name) out.push({ name });
  }
  return out;
}

export interface MediaEntry {
  name: string;
  /** `movie`, `still` or `audio`, as the scanner classifies it. */
  kind: string;
  bytes: number;
  /** `YYYYMMDDHHMMSS`. */
  changed: string;
  frames: number;
  /** Frames per second, 0 for a still. */
  fps: number;
}

/**
 * `200 CLS OK` lines, each `"NAME"  TYPE  bytes YYYYMMDDHHMMSS frames num/den` (two spaces after
 * the name and the type on 2.5.0; one is accepted). A still reports `0 0/1` on 2.5.0, and on
 * 2.3.2 `NaN 0/0` or `1 1/25` (measured 2026-09-22), so the frame count may be `NaN` and either
 * half of the fraction zero. A line that does not match is skipped rather than failing the whole
 * list: one odd file must not hide the library.
 *
 * THE FRACTION IS A TIME BASE, seconds per frame, not a rate. Measured 2026-09-23 on 2.5.0: a
 * 27.7-second clip lists `831 92291/2770000`, which is 1/30 of a second per frame. Read as a
 * rate it made that clip 0.033 fps and about seven hours long, so the rate is `den / num`.
 */
export function parseCls(lines: string[]): MediaEntry[] {
  const out: MediaEntry[] = [];
  const row = /^"((?:[^"\\]|\\.)*)"\s+(\S+)\s+(\d+)\s+(\d+)\s+(\d+|NaN)\s+(\d+)\/(\d+)\s*$/;
  for (const line of lines) {
    const m = row.exec(line.trim());
    if (!m) continue;
    const num = Number(m[6]);
    const den = Number(m[7]);
    out.push({
      name: unquote(`"${m[1]}"`),
      kind: m[2].toLowerCase(),
      bytes: Number(m[3]),
      changed: m[4],
      frames: m[5] === 'NaN' ? 0 : Number(m[5]),
      fps: den > 0 && num > 0 ? den / num : 0,
    });
  }
  return out;
}

/**
 * A bare `INFO`'s lines, one per channel: `1 1080i5000 PLAYING` (2.3, 2.5 and 2.0.7 alike: the
 * number, the video mode, the state). A line that does not start that way is skipped, as in
 * `parseCls`: a channel this cannot read must not hide the others.
 */
export function parseChannels(lines: string[]): ServerChannel[] {
  const out: ServerChannel[] = [];
  for (const line of lines) {
    const m = /^(\d+)\s+(\S+)/.exec(line.trim());
    if (m && Number(m[1]) >= 1) out.push({ channel: Number(m[1]), mode: m[2] });
  }
  return out;
}
