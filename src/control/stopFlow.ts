/**
 * STOP PUBLISHING, step by step (#5041, docs/CLOUD_PLAYOUT.md "Publication lifecycle"). It asks first,
 * always, and then does what the person chose: the graphics are taken off air, an open output gets the
 * time to run that, and the publication goes. Nothing on air refuses it, and every end is said.
 *
 * The words are publishedUse.ts; the server is `StopIo` (publishedTidy.ts), so every order of events is
 * proven in Node (scripts/stop-flow.test.mjs).
 */
import { BURST_WINDOW_MS } from './allOut.ts';
import { oidOf, withOid } from './commandRoads.ts';
import { clearAllCueBatches } from './cueItems.ts';
import { ALL_FOLDERS, newEnds, withEnds } from './folderEnds.ts';
import type { ControlSendItem } from './hostedControl';
import { airFrom, confirmOuts, covers, outputOpen, stopQuestion, stuckQuestion, unconfirmedNote, type Agreed, type StopFacts, type StopQuestion } from './publishedUse.ts';

/** What a press came to: `stopped`, with a note where no output confirmed; failed with why; or the
 *  question, which every first press gets. */
export type StopOutcome = { kind: 'stopped'; note?: string } | { kind: 'failed'; message: string } | ({ kind: 'ask' } & StopQuestion);

export type StopStep = 'off' | 'waiting' | 'stopping';

export interface StopIo {
  /** `control_show_resolve` and the server's clock, or null when the server did not answer. */
  read: () => Promise<{ answer: unknown; serverNow: number | null } | null>;
  /** One batch of Outs, `press` its number: the server applies each number once, and none below the
   *  newest it applied, and none on another log than `epoch`. `landed` with the log and its number after
   *  it, `again` worth trying, `never` not, `other` when it was published again. */
  send: (items: ControlSendItem[], press: number, epoch: string | null, giveUpMs: number) => Promise<{ kind: 'landed'; seq: number; epoch: string | null } | { kind: 'again' | 'never' | 'other' }>;
  /** The log after a number, or null when the read failed. */
  tail: (after: number, epoch: string | null) => Promise<{ reset?: boolean; rows: readonly { seq: number; graphic: string; msg: unknown }[] } | null>;
  /** `control_show_stop` (migration 0207): its answer, `absent` on a server without it, null with no answer. */
  stop: (force: boolean) => Promise<{ outcome?: string; on?: string[] } | 'absent' | null>;
  /** The publication as it stands: its last report, `gone`, `other` when published again, or null unread. */
  row: () => Promise<{ outputSeenAt: string | null } | 'gone' | 'other' | null>;
  /** Delete the row unless an output reported since. Only for a server without 0207. */
  remove: (outputSeenAt: string | null) => Promise<'gone' | 'failed' | 'unread' | 'reported' | 'kept'>;
  now: () => number;
  pause: (ms: number) => Promise<void>;
}

const UNREACHED = 'Could not reach the server. Try again.';
const AGAIN = 'It was published again just now, so nothing was stopped. Try again.';
export const NOT_THE_OWNER = 'Only the team owner can stop publishing this production.';
/** How often graphics are taken off on one yes: the first time, and once more if they come back on. */
const OFF_ROUNDS = 2;
/** How often a stop that waited for a Take, a report or a publish is tried. */
const STOP_TRIES = 6;
/** How long the Outs are tried. */
export const OUTS_MS = 10_000;
/** An open output gets at least this long for its Out, and at most the time in which one whose live
 *  connection is blocked has read the log by itself (every 30 s). */
export const RAN_MIN_MS = 3_000;
export const RAN_MAX_MS = 35_000;

const failed = (message: string): StopOutcome => ({ kind: 'failed', message });
const asks = (question: StopQuestion): StopOutcome => ({ kind: 'ask', ...question });

interface Read { facts: StopFacts; epoch: string | null; seq: number }

async function readAir(io: StopIo): Promise<Read | null> {
  const got = await io.read();
  if (!got) return null;
  const { output_seen_at: seen, epoch, seq } = (got.answer ?? {}) as { output_seen_at?: string | null; epoch?: string | null; seq?: number };
  return { facts: { outputSeenAt: seen ?? null, air: airFrom(got.answer), serverNow: got.serverNow }, epoch: epoch ?? null, seq: seq ?? 0 };
}

/** `agreed` is what the person said yes to; a graphic it did not name is put to them first. `before` ends
 *  what the page may still send. */
export async function runStop(io: StopIo, { agreed, before, onStep }: { agreed: Agreed | null; before?: () => void; onStep?: (step: StopStep) => void }): Promise<StopOutcome> {
  let at = await readAir(io);
  if (!at) return failed(UNREACHED);
  if (!agreed || !covers(agreed, at.facts.air)) return asks(stopQuestion(at.facts, io.now()));

  before?.();
  const force = !!agreed.force;
  const unconfirmed = new Set<string>();
  const stopped = (): StopOutcome => ({ kind: 'stopped', ...(unconfirmed.size ? { note: unconfirmedNote([...unconfirmed]) } : {}) });
  let off = false;
  /** Rises over every batch of this yes: a number used twice would be answered and not applied. */
  let press = 0;
  for (let round = 0; ; round += 1) {
    const { air } = at.facts;
    const up = [...(air?.on ?? []), ...(air?.maybe ?? [])];
    if (up.length && !force) {
      if (round >= OFF_ROUNDS) return asks(stuckQuestion(up, agreed, true));
      // The log just read is this publication's only while the row is: the Outs name that log, so that
      // none reaches a later publication, which has the same address.
      const row = await io.row();
      if (row === null) return failed(UNREACHED);
      if (row === 'other') return failed(AGAIN);
      if (row === 'gone') return stopped();
      onStep?.('off');
      const sent = await sendOuts(io, up, at.epoch, () => (press += 1));
      if (sent === 'other') return failed(AGAIN);
      if (!sent) {
        // Somebody else may have stopped it, or published it again, while they were tried.
        const now = await io.row();
        return now === 'gone' ? stopped() : now === 'other' ? failed(AGAIN) : asks(stuckQuestion(up, agreed, false));
      }
      off = true;
      if (outputOpen(at.facts) !== false) {
        onStep?.('waiting');
        const left = await outsRan(io, at, sent);
        for (const name of up) unconfirmed[left.includes(name) ? 'add' : 'delete'](name);
      }
    }
    onStep?.('stopping');
    const ended = await endPublication(io, force);
    switch (ended.kind) {
      case 'stopped': case 'gone': return stopped();
      case 'denied': return failed(NOT_THE_OWNER);
      case 'other': return failed(AGAIN);
      case 'failed': return failed(`Could not stop publishing.${off ? ' Its graphics are off air, and it is still published.' : ''} Try again.`);
      case 'unread': return failed(`The server did not answer, so it is not known whether publishing stopped.${off ? ' Its graphics are off air.' : ''} Try again.`);
    }
    // On air again, or taken since the read: what the yes covers goes off, anything else is asked.
    at = (await readAir(io)) ?? at;
    at.facts.air = { on: [...new Set([...ended.on, ...(at.facts.air?.on ?? [])])].sort(), maybe: [], reportedOff: [] };
    if (!covers(agreed, at.facts.air)) return asks(stopQuestion(at.facts, io.now()));
  }
}

type Ended = { kind: 'stopped' | 'gone' | 'denied' | 'other' | 'failed' | 'unread' } | { kind: 'on'; on: string[] };

/** End the publication unless a graphic is on air. The server answers and deletes in one step (0207). */
async function endPublication(io: StopIo, force: boolean): Promise<Ended> {
  for (let tried = 1; ; tried += 1) {
    const said = await io.stop(force);
    if (said === 'absent') return endWithout0207(io, force);
    switch (said?.outcome) {
      case 'on': return { kind: 'on', on: said.on ?? [] };
      case 'stopped': case 'gone': case 'denied': case 'other': return { kind: said.outcome };
    }
    // The answer can be lost after the stop went through.
    const row = await io.row();
    if (row === 'gone') return { kind: 'stopped' };
    if (row === 'other') return { kind: 'other' };
    if (tried === STOP_TRIES) return { kind: row ? 'failed' : 'unread' };
    await io.pause(300 * tried);
  }
}

/** A server without 0207: what is on air is read, and then the row goes with the heartbeat it was read
 *  with. A Take in the moment between the two is not seen. */
async function endWithout0207(io: StopIo, force: boolean): Promise<Ended> {
  for (let tried = 1; ; tried += 1) {
    const row = await io.row();
    if (row === null) return { kind: 'unread' };
    if (typeof row === 'string') return { kind: row };
    if (!force) {
      const got = await io.read();
      if (!got) return { kind: 'unread' };
      const on = airFrom(got.answer)?.on ?? [];
      if (on.length) return { kind: 'on', on };
    }
    const gone = await io.remove(row.outputSeenAt);
    if (gone !== 'reported') return { kind: gone === 'kept' ? 'denied' : gone };
    if (tried === STOP_TRIES) return { kind: 'failed' };
  }
}

/** Each graphic's Out: a number at or past its own in the log, which log, and the ids of its rows. */
interface Sent { outs: Map<string, number>; epoch: string | null; oids: Set<string> }

/** The Outs of `names` as All out sends them, in batches. They are
 *  tried until they land or the time is up, and never after it. Null when they did not all land. */
async function sendOuts(io: StopIo, names: readonly string[], log: string | null, number: () => number): Promise<Sent | 'other' | null> {
  let epoch: string | null = null;
  const oids = new Set<string>();
  const outs = new Map<string, number>();
  const pressed = io.now();
  // Other pages end their folders on it too, as on an All out (folderEnds.ts).
  const batches = withEnds(clearAllCueBatches([...names]), newEnds(ALL_FOLDERS));
  // The server takes 100 rows of Outs in 5 s, whoever sends them (migration 0205), and 50 before it.
  const until = pressed + OUTS_MS + Math.floor(names.length / 20) * BURST_WINDOW_MS;
  for (const batch of batches) {
    const press = number();
    const items = batch.map(({ graphic, msg }) => ({ graphic, msg: withOid(msg) }));
    for (const { msg } of items) oids.add(msg.oid);
    for (;;) {
      const left = until - io.now();
      if (left <= 0) return null;
      const said = await io.send(items, press, log, Math.min(left, 4_000));
      if (said.kind === 'other') return 'other';
      if (said.kind === 'never') return null;
      if (said.kind === 'landed') {
        for (const { graphic } of batch) outs.set(graphic, said.seq);
        epoch = said.epoch;
        break;
      }
      await io.pause(500);
    }
  }
  return { outs, epoch, oids };
}

/** Wait until an output has run each Out. With several open the first answers for all: the publication's
 *  record holds one last report, not who is open. Answers those that none confirmed in time. */
async function outsRan(io: StopIo, at: Read, { outs, epoch, oids }: Sent): Promise<string[]> {
  const started = io.now();
  const left = new Map(outs);
  let cursor = at.epoch === epoch ? at.seq : 0;
  await io.pause(RAN_MIN_MS);
  for (;;) {
    const tail = await io.tail(cursor, epoch);
    // Published again or gone: no output will say more of these.
    if (tail?.reset) return [];
    // The answer to a batch sent twice counts later rows too: its own rows have the exact number.
    const own = new Map<string, number>();
    for (const { seq, graphic, msg } of tail?.rows ?? []) if (oids.has(oidOf(msg) ?? '')) own.set(graphic, seq);
    for (const [graphic, seq] of own) if (left.has(graphic)) left.set(graphic, seq);
    confirmOuts(left, tail?.rows ?? [], epoch);
    for (const row of tail?.rows ?? []) cursor = Math.max(cursor, row.seq);
    if (!left.size || io.now() - started >= RAN_MAX_MS) return [...left.keys()];
    await io.pause(1_000);
  }
}
