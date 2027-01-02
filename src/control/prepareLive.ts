// PREPARE FOR LIVE (Phase 6 Step 3 landing b: docs/work-specs/playout-ready/spec.md AC-8 to AC-11;
// the design is docs/PLAYOUT_ISOLATION_RESEARCH.md §9.4).
//
// An optional button on the production page that gives the operator a named moment: checked, the
// show is ready. It publishes what changed (and says beforehand that unpublished changes will be
// included), asks every output to prepare that version (R3, R4), checks NoaCG Bridge and CasparCG
// when they are configured (read-only), and ends in a stamp both surfaces show. It never freezes
// editing, and nothing waits for it: READY is a status, never permission.
//
// This file holds the decisions, pure: when an output has finished preparing, what each checklist
// line says, the stamp and its words. The production page runs the flow
// (components/control/PrepareForLive.tsx); scripts/prepare-live.test.mjs runs this in Node.

import type { LiveEntry } from './livePath';
import type { PlayoutResult } from './playoutLink';
import type { SlotState } from './playoutProtocol';
import { NOT_ANSWERING_MS, clockWords, plural, type ExpectedOutput, type HeldVersion, type OutputLine, type ReadyStamp, type ReadyTone } from './readiness.ts';

/** What the production page asks the outputs to prepare, in its own Presence entry (R4). A fresh
 *  id per press, so pressing again runs everything again. */
export interface PrepRequest {
  id: string;
  n: number;
  h: string;
}

/** A prepare request off the wire, or undefined. */
export function readPrepRequest(value: unknown): PrepRequest | undefined {
  const p = value as Partial<PrepRequest> | null;
  if (!p || typeof p !== 'object' || typeof p.id !== 'string' || typeof p.n !== 'number' || typeof p.h !== 'string') return undefined;
  return { id: p.id.slice(0, 40), n: p.n, h: p.h.slice(0, 40) };
}

/** How long Prepare for Live waits for every output to settle before it stamps what it has. */
export const PREPARE_WAIT_MS = 60_000;

// ── THE COMMAND PATH PING (R9, AC-12; migration 0072) ──────────────────────────────────────────

/** How long an output has to answer a ping before its line says commands did not reach it. */
export const PING_WAIT_MS = 15_000;

/** An output's answer to a ping, in its Presence entry: the ping's id ('' until one arrives). An
 *  entry without it is an output loaded before the ping existed.
 *
 *  NO TIME IS SAID WITH IT. It used to carry the output's clock minus the server's, and a computer
 *  half a second off read "609 ms" for a row that took a tenth of that. No time an output can take
 *  by itself says how long a command was on its way, so there is none (#5183).
 *
 *  `late`: its catch-up read brought the ping more than PING_LATE_MS after it was sent, as it would
 *  bring a Take. The live channel can say it is joined and deliver nothing. */
export interface PingAck {
  id: string;
  late?: true;
}

/** Well clear of a refill that follows a hole at once, and far below the 30 s between two reads. */
export const PING_LATE_MS = 5_000;

/** A ping answer off the wire, or undefined. An older output's `ms` is left out. */
export function readPingAck(value: unknown): PingAck | undefined {
  const a = value as Partial<PingAck> | null;
  return a && typeof a === 'object' && typeof a.id === 'string' ? { id: a.id.slice(0, 40), ...(a.late === true ? { late: true as const } : {}) } : undefined;
}

/** The ping as the production page sent it. */
export interface PingSent {
  id: string;
  /** When the wait for the answer began, on this page's clock. */
  sentAt: number;
  state: 'sending' | 'sent' | 'unavailable' | 'failed';
  detail?: string;
}

/** Each output's newest entry, by id: a page that has just loaded again can be listed twice. */
export function newestOutputs(peers: readonly LiveEntry[]): Map<string, LiveEntry> {
  const newest = new Map<string, LiveEntry>();
  for (const p of peers) {
    const held = newest.get(p.id);
    if (p.kind === 'output' && (!held || p.at > held.at)) newest.set(p.id, p);
  }
  return newest;
}

/** What each output said when a ping went out: which load of the page it was, and its last answer. */
export type AnswersAtSend = ReadonlyMap<string, { load?: string; ack?: string }>;

export function answersAtSend(peers: readonly LiveEntry[]): AnswersAtSend {
  return new Map([...newestOutputs(peers)].map(([id, p]) => [id, { load: p.ready?.b, ack: p.ack?.id }]));
}

/**
 * IS THIS OUTPUT'S ANSWER TO THE PING LOST (#5183)? The ping goes out before the output has the new
 * version, so an output that loads again for it drops its answer with the page that gave it, and an
 * output holds one answer only, so another page's ping can replace it. Both show in its entry. An
 * output that merely has not answered yet shows neither, and is waited for.
 */
export function answerLost(entry: LiveEntry, ping: string, before: AnswersAtSend): boolean {
  if (!entry.ack || entry.ack.id === ping) return false;
  const then = before.get(entry.id);
  return !then || then.load !== entry.ready?.b || then.ack !== entry.ack.id;
}

/** Has this output finished with the ping: answered, or past the wait, or there is no ping. The
 *  wait runs even while the send has not answered: a request that hangs must not keep the run
 *  open. */
export function pingSettled(entry: LiveEntry | undefined, ping: PingSent | null, now: number): boolean {
  if (!ping || ping.state === 'unavailable' || ping.state === 'failed') return true;
  if (!entry || !entry.ack) return true;
  if (entry.ack && entry.ack.id === ping.id) return true;
  return now - ping.sentAt >= PING_WAIT_MS;
}

/**
 * WHERE A RUN'S PING STANDS (#5183), read at every render of the run. The ping goes out with the
 * request, so the wait for its answer begins only once the outputs have settled (or the wait for that
 * is over), or at a later send: a long preparation never reads as commands that did not arrive.
 */
export function pingStep(run: {
  outputs: ReadonlyMap<string, LiveEntry>;
  sent: PingSent | null;
  /** What the outputs said at the last send, and whether that was the second one. */
  pinged: { before: AnswersAtSend; again: boolean } | null;
  /** When the outputs had first settled, or the wait for that was over; null while one is not
   *  settled NOW. An output that loads again late in a run must hold the version before it is asked
   *  again, or the ping lands in the history its boot reads; and a run that has ended asks nothing. */
  settledAt: number | null;
  now: number;
}): {
  /** The ping with its wait as it runs: what every line is worded from. */
  ping: PingSent | null;
  done: boolean;
  /** An output lost its answer: send once more, never a third time. */
  resend: boolean;
} {
  const { outputs, sent, pinged, settledAt, now } = run;
  if (!sent) return { ping: null, done: false, resend: false };
  const ping = { ...sent, sentAt: settledAt === null ? now : Math.max(sent.sentAt, settledAt) };
  const entries = [...outputs.values()];
  const resend = settledAt !== null && sent.state === 'sent' && !!pinged && !pinged.again && entries.some((p) => answerLost(p, sent.id, pinged.before));
  return { ping, resend, done: !resend && entries.every((p) => pingSettled(p, ping, now)) };
}

/**
 * THE COMMAND PATH, ON EACH OUTPUT'S OWN LINE (AC-12):
 * "Desk A: Ready for playout · commands reach it", amber "· commands reach it late" for one that
 * answered from its 30 s read, amber "· commands did not reach it in 15 s"
 * for one that has not answered in PING_WAIT_MS, and a note for one loaded before the ping existed.
 * An output that has gone is already "not answering"; its line is left as it is. A server without
 * the ping, or a ping that could not be sent, is one line of its own after the outputs.
 */
export function withPing(checks: readonly CheckLine[], peers: readonly LiveEntry[], ping: PingSent | null, now: number): CheckLine[] {
  if (!ping) return checks.slice();
  if (ping.state === 'unavailable') {
    return checks.concat({
      key: 'ping',
      tone: 'idle',
      note: true,
      label: 'The command path check is not on this server yet',
      advice: 'It arrives with a database update (0072). Take and every other verb work as before.',
    });
  }
  if (ping.state === 'failed') {
    return checks.concat({ key: 'ping', tone: 'warn', label: 'Could not send the command path check', advice: ping.detail ?? 'Press Check now again.' });
  }
  return checks.map((check): CheckLine => {
    if (check.key.indexOf('output-') !== 0) return check;
    const id = check.key.slice('output-'.length);
    const entry = peers.filter((p) => p.kind === 'output' && p.id === id).sort((a, b) => b.at - a.at)[0];
    if (!entry) return check;
    if (!entry.ack) {
      return {
        ...check,
        label: `${check.label} · cannot answer the command path check`,
        advice: check.advice ?? 'It was loaded before the check existed. Reload it when nothing is on air to include it.',
      };
    }
    // It answered, but by its 30 s read, or it is off the live channel: a Take comes as late.
    const late = entry.ack.id === ping.id && (entry.ack.late === true || entry.log === false);
    if (entry.ack.id === ping.id && !late) {
      return { ...check, label: `${check.label} · commands reach it` };
    }
    if (late || now - ping.sentAt >= PING_WAIT_MS) {
      return {
        ...check,
        tone: check.tone === 'bad' ? 'bad' : 'warn',
        label: `${check.label} · ${late ? 'commands reach it late' : `commands did not reach it in ${PING_WAIT_MS / 1000} s`}`,
        advice: (check.tone === 'ok' ? undefined : check.advice) ?? 'It may be reading commands only every 30 s. Reload it, or check its network.',
      };
    }
    return { ...check, tone: check.tone === 'ok' ? 'running' : check.tone, label: `${check.label} · checking the command path` };
  });
}

/** One line of the checklist. `note` lines inform and are not counted in the stamp. */
export interface CheckLine {
  key: string;
  tone: ReadyTone | 'running';
  label: string;
  advice?: string;
  note?: true;
}

/**
 * HAS THIS OUTPUT FINISHED PREPARING `target` FOR REQUEST `request`? Ready on it; or, answering
 * this very request, a change failed or everything prepared but something is on air (both final:
 * the line says what to do); or it was loaded before READY (it cannot say more); or it is gone past
 * the not-answering threshold. An output that has just left is not finished: preparing reloads it,
 * and it comes back. The last run's answer never counts: the same version pressed again after an
 * Out must wait for the reload that answer did not make (seen on four real hosts).
 */
export function outputSettled(entry: LiveEntry | undefined, target: HeldVersion, goneFor: number | null, request?: string): boolean {
  if (!entry) return goneFor !== null && goneFor >= NOT_ANSWERING_MS;
  const ready = entry.ready;
  if (!ready) return true;
  const chg = ready.chg;
  const answersThis = !!chg && (request === undefined || chg.id === request);
  if (chg && answersThis && chg.v.h === target.h && (chg.s === 'failed' || chg.s === 'waiting')) return true;
  // Matching assets stay ready, but an active check must remain announced until the output
  // adopts its cue metadata. Otherwise the request can vanish before Presence delivers it.
  return !!ready.v && ready.v.h === target.h && (request === undefined || ready.v.n >= target.n) && ready.n >= ready.of && !(chg && chg.s === 'preparing');
}

/** Every output Prepare for Live waits for: the expected ones and any other present, by id. */
export function preparedOutputs(peers: readonly LiveEntry[], expected: readonly ExpectedOutput[]): string[] {
  const ids = expected.map((e) => e.id);
  for (const p of peers) if (p.kind === 'output' && ids.indexOf(p.id) < 0) ids.push(p.id);
  return ids;
}

/**
 * THE OUTPUT LINES OF THE CHECKLIST, from READY's own lines (readiness.ts `describeReadiness`): a
 * settled output keeps its tone and words; one still preparing is `running`, or amber once the
 * wait is over. No output at all is a warning of its own: a show cannot be ready for no screen.
 */
export function outputChecks(lines: readonly OutputLine[], settled: ReadonlySet<string>, timedOut: boolean): CheckLine[] {
  if (lines.length === 0) {
    return [
      {
        key: 'outputs-none',
        tone: 'warn',
        label: 'No output is connected to this production',
        advice: 'Load the output URL in your browser source, or Load it on CasparCG, then press Check now.',
      },
    ];
  }
  return lines.map((line): CheckLine => {
    if (settled.has(line.id)) return { key: `output-${line.id}`, tone: line.tone, label: `${line.name}: ${line.state}`, advice: line.detail[0], ...(line.retired ? { note: true as const } : {}) };
    return timedOut
      ? { key: `output-${line.id}`, tone: 'warn', label: `${line.name}: still preparing after ${PREPARE_WAIT_MS / 1000} s`, advice: 'It may be slow or stuck. Reload it, then press Check readiness again.' }
      : { key: `output-${line.id}`, tone: 'running', label: `${line.name}: ${line.state}` };
  });
}

/** The stamp for a finished checklist. `idle` lines (an output that cannot say, one that just left)
 *  count as warnings; `note` lines do not count. */
export function stampOf(lines: readonly CheckLine[], target: HeldVersion, now: number): ReadyStamp {
  const counted = lines.filter((l) => !l.note);
  const outputs = counted.filter((l) => l.key.indexOf('output-') === 0);
  return {
    at: now,
    v: { n: target.n, h: target.h },
    outputs: outputs.length,
    ready: outputs.filter((l) => l.tone === 'ok').length,
    warnings: counted.filter((l) => l.tone === 'warn' || l.tone === 'idle' || l.tone === 'running').length,
    problems: counted.filter((l) => l.tone === 'bad').length,
  };
}

/**
 * THE STAMP IN WORDS, the plan's: "Ready for Live, checked 14:02 (v12)". It keeps its honesty
 * after a change: "Checked 14:02 on v12, 1 change since", counting the publishes since and any
 * edit not published yet. With warnings or problems it counts them instead of claiming ready.
 */
/**
 * EACH OUTPUT'S COMMAND PATH from a check's lines (`withPing`), in the short words the Playout
 * panel's output rows have room for (docs/work-specs/playout-workflow-simplification D5):
 * "Commands reach it", "Commands late", "Checking…", "Cannot check". Keyed by output id.
 */
export function commandPathsOf(lines: readonly CheckLine[]): Record<string, { text: string; tone: ReadyTone }> {
  const paths: Record<string, { text: string; tone: ReadyTone }> = {};
  for (const line of lines) {
    if (line.key.indexOf('output-') !== 0) continue;
    const m = / · (commands reach it|commands reach it late|commands did not reach it in \d+ s|checking the command path|cannot answer the command path check)$/.exec(line.label);
    if (!m) continue;
    const text = m[1] === 'commands reach it'
      ? 'Commands reach it'
      : m[1].startsWith('commands')
        ? 'Commands late'
        : m[1].startsWith('checking')
          ? 'Checking…'
          : 'Cannot check';
    paths[line.key.slice('output-'.length)] = { text, tone: text === 'Commands late' ? 'warn' : line.tone === 'running' ? 'idle' : line.tone };
  }
  return paths;
}

export function stampWords(stamp: ReadyStamp, published: HeldVersion | null, unpublished: boolean): string {
  const at = clockWords(stamp.at);
  const since = (published && published.h !== stamp.v.h ? Math.max(1, published.n - stamp.v.n) : 0) + (unpublished ? 1 : 0);
  if (since > 0) return `Checked ${at}. Changes since this check.`;
  if (stamp.problems > 0) return `Not ready, checked ${at}: ${plural(stamp.problems, 'problem')}`;
  if (stamp.warnings > 0) return `Checked ${at}: ${plural(stamp.warnings, 'warning')}`;
  return `Ready for Live, checked ${at}`;
}

/** What Prepare for Live found about the Bridge and the selected playout system (read-only). */
export interface BridgeFacts {
  adapter?: 'vmix';
  /** A vMix result only applies to the pairing and media folder this read began with. */
  current?: () => boolean;
  /** The studio has a Bridge and a server set up (playoutLink.ts `playoutConfigured`). */
  configured: boolean;
  /** Server cues require Bridge even if it has not been configured yet. */
  required?: boolean;
  /** Browser graphics with server media do not expect the NoaCG graphics slot. */
  outputExpected?: boolean;
  /** Explicit managed destination: a browser mirror cannot substitute for its server slot. */
  outputRequired?: boolean;
  /** Native cues whose shared file definition is missing cannot be verified. */
  missingItems?: boolean;
  /** A real VERSION round trip through the Bridge (`testConnection`). */
  status: PlayoutResult | null;
  /** The output slot as the server holds it, or undefined when it could not be read. */
  slot?: SlotState | null;
  outputSlug: string | null;
  channel: number;
  layer: number;
  /** The server clips and templates the rundown cues. */
  items: { kind: 'template' | 'media'; name: string }[];
  /** The server's library by kind; null when it could not be listed. */
  media?: string[] | null;
  templates?: string[] | null;
  /** Why a library could not be listed, in the Bridge's words (a CasparCG without its media
   *  scanner answers CLS with 501). */
  listProblem?: string;
}

/**
 * What the NoaCG output's slot on the server holds, for this production: its own output (`ours`),
 * another production's output (`other`), or anything else, nothing included (`empty`). The one
 * reading Prepare for Live and the production page's status both use.
 */
export function slotHolds(slot: SlotState | null, outputSlug: string | null): 'ours' | 'other' | 'empty' {
  const file = slot?.producer === 'html' ? (slot.file ?? '') : '';
  // The slug must END where the parameter does: `production=ab12` inside `production=ab12x9` is
  // another production.
  const param = outputSlug ? `production=${encodeURIComponent(outputSlug)}` : '';
  const at = param ? file.indexOf(param) : -1;
  if (at >= 0 && /^(?:$|[&#])/.test(file.slice(at + param.length))) return 'ours';
  return file.indexOf('/output?production=') >= 0 ? 'other' : 'empty';
}

/** "NoaCG Bridge and CasparCG answer (CasparCG 2.5.0)": the Bridge line, in Prepare for Live's
 *  checklist and the production page's status alike. */
export function bridgeAnswersLabel(version?: string, adapter?: 'vmix'): string {
  const name = adapter === 'vmix' ? 'vMix' : 'CasparCG';
  return `NoaCG Bridge and ${name} answer${version ? ` (${name} ${version.split(' ')[0]})` : ''}`;
}

/** A fresh prepare request id: twelve lowercase alphanumerics. */
export function requestId(): string {
  let id = '';
  while (id.length < 12) id += Math.random().toString(36).slice(2);
  return id.slice(0, 12);
}

/** What starts the id of the production page's hand-over ping (control/sessionWire.ts, #1797). */
const HANDOVER_PING = 'handover';

/** The id of a hand-over ping: a ping no Prepare for Live is waiting on. */
export function handoverPingId(): string {
  return HANDOVER_PING + requestId();
}

/** Does an output answer this ping in its Presence entry? Not a hand-over's: it only moves the
 *  log's number, and its answer would replace one a Prepare for Live press is waiting for. */
export function answersPing(id: string): boolean {
  return !id.startsWith(HANDOVER_PING);
}

function unverifiedVmixFiles(advice: string): CheckLine {
  return { key: 'bridge-vmix-files', tone: 'bad', label: 'vMix media check incomplete', advice };
}

/** Output preparation may finish while the media request is still pending or refused. */
export function finishedBridgeChecks(facts: BridgeFacts | null | undefined, vmixFilesRequired: boolean): CheckLine[] {
  if (vmixFilesRequired && facts?.adapter !== 'vmix') {
    return [unverifiedVmixFiles('No vMix media reading was available. Check Readiness again.')];
  }
  return facts ? bridgeChecks(facts) : [];
}

/** Checklist for the active playout system. Only managed CasparCG outputs check a layer. */
export function bridgeChecks(f: BridgeFacts): CheckLine[] {
  if (f.current && !f.current()) {
    return [unverifiedVmixFiles('The vMix connection, media folder or rundown files changed. Check Readiness again.')];
  }
  if (!f.configured && !f.required) return [];
  const where = `${f.channel}-${f.layer}`;
  const vmix = f.adapter === 'vmix';
  const status = f.status;
  const connected = status?.state === 'ok';
  const lines: CheckLine[] = [connected
    ? { key: 'bridge', tone: 'ok', label: bridgeAnswersLabel(status?.version, f.adapter) }
    : {
        key: 'bridge',
        tone: 'bad',
        label: vmix && status?.state === 'outdated' ? 'vMix media is unavailable' : `NoaCG Bridge or ${vmix ? 'vMix' : 'CasparCG'} is not answering`,
        advice: status?.detail ?? 'Start NoaCG Bridge on this computer.',
      }];
  if (!connected && !(vmix && status?.features?.includes('vmix-media') && status.state === 'server')) return lines;
  if (f.missingItems) lines.push({ key: 'bridge-files', tone: 'bad', label: 'A server cue has no file definition', advice: 'Repair or remove that cue before using the rundown.' });
  if (f.outputExpected !== false && f.slot !== undefined) {
    const holds = slotHolds(f.slot, f.outputSlug);
    if (holds === 'ours') lines.push({ key: 'bridge-layer', tone: 'ok', label: `Layer ${where} holds this production's output` });
    else if (holds === 'other') {
      lines.push({
        key: 'bridge-layer',
        tone: 'bad',
        label: `Layer ${where} holds another production's output`,
        advice: 'Press Load in Playout settings to show this production, or check which production this layer should show.',
      });
    } else {
      lines.push({
        key: 'bridge-layer',
        tone: f.outputRequired ? 'warn' : 'idle',
        note: f.outputRequired ? undefined : true,
        label: `Layer ${where} does not show this production's output`,
        advice: f.outputRequired ? 'Press Load in Playout settings to load the managed CasparCG destination.' : 'If the output should run on CasparCG, press Load in Playout settings. If it runs in OBS or vMix, there is nothing to do.',
      });
    }
  }
  if (f.outputRequired && f.slot === undefined) lines.push({ key: 'bridge-layer', tone: 'warn', label: `Cannot confirm managed CasparCG output on ${where}`, advice: 'Check the configured server and channel under Setup.' });
  for (const kind of ['media', 'template'] as const) {
    const cued = f.items.filter((i) => i.kind === kind);
    if (cued.length === 0) continue;
    const words = kind === 'media' ? 'clip' : 'template';
    const listed = kind === 'media' ? f.media : f.templates;
    if (!listed) {
      lines.push({ key: `bridge-${kind}`, tone: 'warn', label: `Could not list the server's ${words}s`, advice: f.listProblem ?? 'Check the server in Playout settings.' });
      continue;
    }
    const fileKey = (name: string) => vmix ? name : name.toLowerCase();
    const have = new Set(listed.map(fileKey));
    const names = cued.map((i) => i.name).filter((n, at, all) => all.indexOf(n) === at);
    const missing = names.filter((n) => !have.has(fileKey(n)));
    lines.push(
      missing.length > 0
        ? {
            key: `bridge-${kind}`,
            tone: 'bad',
            label: `${plural(missing.length, words)} the rundown cues ${missing.length === 1 ? 'is' : 'are'} not on the server: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ` and ${missing.length - 4} more` : ''}`,
            advice: vmix ? "Put them in the vMix media folder, or change the cues." : kind === 'media' ? "Copy them into CasparCG's media folder, or change the cues." : "Copy them into CasparCG's template folder, or change the cues.",
          }
        : { key: `bridge-${kind}`, tone: 'ok', label: `Every ${words} the rundown cues is on the server (${names.length})` },
    );
  }
  return lines;
}
