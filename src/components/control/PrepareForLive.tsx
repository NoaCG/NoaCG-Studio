// THE READINESS RUN behind Publish, Publish changes and Check now on the production page (Phase 6
// Step 3 landing b: docs/work-specs/playout-ready/spec.md AC-8 to AC-11; since
// playout-workflow-simplification it has no section of its own - its result reads in the panel's
// output rows). The decisions are control/prepareLive.ts; `usePrepareForLive` runs the flow:
// publish what changed, ask the outputs to prepare, check the Bridge and CasparCG, ping the command
// path, and stamp the result. The flow lives in the page, not the panel: the panel closes on any
// click outside it (a Take, say), and a run goes on to its stamp while it is shut.
//
// Optional, and never a gate: editing goes on during and after it, every verb works while it runs,
// and the button is only ever busy with its own run.

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  PREPARE_WAIT_MS,
  answerLost,
  answersAtSend,
  bridgeChecks,
  finishedBridgeChecks,
  newestOutputs,
  outputChecks,
  outputSettled,
  pingSettled,
  preparedOutputs,
  requestId,
  stampOf,
  withPing,
  type AnswersAtSend,
  type BridgeFacts,
  type CheckLine,
  type PingSent,
  type PrepRequest,
} from '../../control/prepareLive';
import type { PingAnswer } from '../../control/hostedControl';
import { describeReadiness, type ExpectedOutput, type HeldVersion, type OutputLine, type ReadyStamp } from '../../control/readiness';
import type { LivePresenceView } from './OutputHealth';

type Phase = 'idle' | 'publishing' | 'preparing' | 'done';


/** A run as the panel shows it. */
export interface PrepareFlow {
  phase: Phase;
  /** The checklist while running and after, or null before the first run. */
  shown: CheckLine[] | null;
  /** Publish what changed, then check. `publish: false` is Check now: it checks the version
   *  already published and never publishes (playout-workflow-simplification D5). */
  run: (opts?: { publish?: boolean }) => Promise<void>;
}

export function usePrepareForLive({
  showId,
  presence,
  expected,
  published,
  unpublishedChanges,
  recheckChanges,
  publish,
  onPrep,
  onStamp,
  bridge,
  vmix = false,
  requiresVmixFiles,
  ping,
}: {
  /** The production: another one starts from nothing. */
  showId: string | null;
  presence: LivePresenceView;
  expected: ExpectedOutput[];
  /** The version the server holds, as this page knows it (null: never published with a stamp). */
  published: HeldVersion | null;
  /** The production was edited since its last publish. */
  unpublishedChanges: boolean;
  /** Asked at the press when `unpublishedChanges` is false: has anything changed since the publish,
   *  right now? It catches a library edit made a moment before, which the page's own reading has not
   *  caught up with yet (components/home/usePublishDrift.ts). */
  recheckChanges: () => Promise<boolean>;
  /** Publish now; the version written, null when it did not publish (the reason is on the page), or
   *  'sign-in' when it only asked for a sign-in: nothing was tried, so nothing failed. */
  publish: () => Promise<HeldVersion | 'sign-in' | null>;
  /** Put a prepare request in this page's Presence entry, or take out the one with id `endOf`: a
   *  publish may have put a newer request there since, and that one stays. */
  onPrep: (prep: PrepRequest | null, endOf?: string) => void;
  onStamp: (stamp: ReadyStamp) => void;
  /** Gather what the Bridge and the current playout system say (read-only). */
  bridge: () => Promise<BridgeFacts>;
  vmix?: boolean;
  requiresVmixFiles?: () => boolean;
  /** Send one ping through the command path (migration 0072). */
  ping: (id: string) => Promise<PingAnswer>;
  /** Additive destination diagnostics, read at completion so one mirror cannot imply both are ready. */
}): PrepareFlow {
  const [phase, setPhase] = useState<Phase>('idle');
  const [publishLine, setPublishLine] = useState<CheckLine | null>(null);
  // null while the Bridge is still being asked, undefined when no reading was available.
  const [bridgeFacts, setBridgeFacts] = useState<BridgeFacts | null | undefined>(null);
  const bridgeLines = useMemo(() => bridgeFacts === null ? null : bridgeFacts ? bridgeChecks(bridgeFacts) : [], [bridgeFacts]);
  const [target, setTarget] = useState<HeldVersion | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const [request, setRequest] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [finalLines, setFinalLines] = useState<CheckLine[] | null>(null);
  const [pingSent, setPingSent] = useState<PingSent | null>(null);
  /** When every output had first settled in this run, or the wait for that was over. */
  const [settledAt, setSettledAt] = useState<number | null>(null);
  /** What the outputs said when this run's ping went out, and whether it went out twice. */
  const pinged = useRef<{ before: AnswersAtSend; again: boolean } | null>(null);
  const busyRun = useRef(false);
  const runScope = useRef<{ vmixFilesRequired: boolean } | null>(null);
  const currentShow = useRef(showId);
  currentShow.current = showId;
  useEffect(() => {
    busyRun.current = false;
    runScope.current = null;
    setPhase('idle');
    setFinalLines(null);
    setTarget(null);
    setRequest(null);
    setPingSent(null);
    setSettledAt(null);
    pinged.current = null;
  }, [showId]);

  // The outputs' lines as READY words them, for the version being prepared.
  const readiness = describeReadiness({
    presence: presence.status,
    peers: presence.peers,
    expected,
    published: target ?? published,
    fallback: { tone: 'idle', label: '', short: '', why: '', outputs: 0, source: 'none', show: false },
    now,
  });
  const lines: OutputLine[] = readiness.outputs;

  // While preparing: a clock for the wait, and the question every tick asks - has every output
  // settled on the target, or is the wait over?
  useEffect(() => {
    if (phase !== 'preparing') return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [phase]);

  const outputs = newestOutputs(presence.peers);
  const waitingFor = phase === 'preparing' && target ? preparedOutputs(presence.peers, expected) : [];
  const settled = new Set<string>();
  for (const id of waitingFor) {
    const entry = outputs.get(id);
    const gone = entry ? null : Math.max(0, now - (expected.filter((e) => e.id === id)[0]?.seen || startedAt));
    if (target && outputSettled(entry, target, gone, request ?? undefined)) settled.add(id);
  }
  const timedOut = phase === 'preparing' && now - startedAt >= PREPARE_WAIT_MS;
  // Every output settled on the target, or the wait is over; and the Bridge answered too.
  const outputsSettled = phase === 'preparing' && !!target && (waitingFor.every((id) => settled.has(id)) || timedOut);
  const outputsDone = outputsSettled && (bridgeLines !== null || timedOut);
  useEffect(() => {
    if (outputsSettled) setSettledAt((at) => at ?? Date.now());
  }, [outputsSettled]);
  // THE PING goes out with the request, and starts the preparation where it arrives (output/main.ts
  // `prepareForCheck`): an output says "ready" and its answer in one Presence call, where a ping sent
  // after "ready" waited out the 10 s between two (#5183). Every output present answers, or its
  // PING_WAIT_MS runs out: from the last send or from the outputs having settled, the later one, so
  // a long preparation never reads as commands that did not arrive.
  const pingWait: PingSent | null = pingSent && { ...pingSent, sentAt: settledAt === null ? now : Math.max(pingSent.sentAt, settledAt) };
  const pingDone = !!pingWait && [...outputs.values()].every((p) => pingSettled(p, pingWait, now));
  // Sent once more for an answer an output lost, by loading again or to another page's ping.
  const pingLost = outputsSettled && pingSent?.state === 'sent' && !!pinged.current && !pinged.current.again
    && [...outputs.values()].some((p) => answerLost(p, pingSent.id, pinged.current!.before));

  // THE END OF A RUN, once. What it stamps is read as it stands at that render.
  const finished = outputsDone && pingDone && !pingLost;
  const peers = presence.peers;
  const latest = useRef({ publishLine, lines, settled, timedOut, bridgeFacts, peers, target, onPrep, onStamp, now, request, pingWait, ping });
  latest.current = { publishLine, lines, settled, timedOut, bridgeFacts, peers, target, onPrep, onStamp, now, request, pingWait, ping };
  const sendPing = (id: string) => {
    const at = latest.current;
    pinged.current = { before: answersAtSend(at.peers), again: pinged.current !== null };
    setPingSent({ id, sentAt: at.now, state: 'sending' });
    const answered = (next: PingSent) => setPingSent((cur) => (cur && cur.id === id ? next : cur));
    at.ping(id).then(
      (answer) =>
        answered(
          answer.ok
            ? { id, sentAt: Date.now(), state: 'sent' }
            : { id, sentAt: Date.now(), state: answer.unavailable ? 'unavailable' : 'failed', detail: answer.detail },
        ),
      () => answered({ id, sentAt: Date.now(), state: 'failed' }),
    );
  };
  // Sent from the render that shows the run preparing: a first publish has just given the page the
  // address a ping needs.
  useEffect(() => {
    if (phase === 'preparing' && request && !pinged.current) sendPing(request);
  }, [phase, request]);
  useEffect(() => {
    if (pingLost && request) sendPing(request);
  }, [pingLost, request]);
  useEffect(() => {
    if (!finished) return;
    const at = latest.current;
    const run = runScope.current;
    if (!at.target || !run) return;
    runScope.current = null;
    const done = [
      ...(at.publishLine ? [at.publishLine] : []),
      ...withPing(outputChecks(at.lines, at.settled, at.timedOut), at.peers, at.pingWait, at.now),
      ...finishedBridgeChecks(at.bridgeFacts, run.vmixFilesRequired),
    ];
    setFinalLines(done);
    setPhase('done');
    busyRun.current = false;
    at.onPrep(null, at.request ?? undefined);
    at.onStamp(stampOf(done, at.target, at.now));
  }, [finished]);

  const run = async ({ publish: mayPublish = true }: { publish?: boolean } = {}) => {
    if (busyRun.current) return;
    busyRun.current = true;
    const scope = { vmixFilesRequired: requiresVmixFiles?.() ?? false };
    runScope.current = scope;
    const stillCurrent = () => currentShow.current === showId && runScope.current === scope;
    setPhase('publishing');
    setFinalLines(null);
    setBridgeFacts(null);
    setPublishLine(null);
    setPingSent(null);
    setSettledAt(null);
    pinged.current = null;
    const factsPending = bridge().catch(() => null);
    let version = published;
    try {
      const changed = mayPublish && (unpublishedChanges || (await recheckChanges()));
      if (!stillCurrent()) return;
      if (mayPublish && (changed || !published)) {
        const written = await publish();
        if (!stillCurrent()) return;
        // The dialog says why it asks, and signing in there publishes. Closed, the production stands
        // as it did before the press.
        if (written === 'sign-in') { busyRun.current = false; runScope.current = null; setPhase('idle'); return; }
        if (!written) {
          const failed: CheckLine = { key: 'publish', tone: 'bad', label: 'The production did not publish', advice: 'The note under the monitors says why. Nothing was sent to the outputs.' };
          const facts = await factsPending;
          if (!stillCurrent()) return;
          setPublishLine(failed);
          setFinalLines([failed, ...finishedBridgeChecks(facts, scope.vmixFilesRequired)]);
          runScope.current = null;
          setPhase('done');
          busyRun.current = false;
          return;
        }
        version = written;
        setPublishLine({ key: 'publish', tone: 'ok', label: 'Published your changes' });
      } else if (mayPublish) {
        setPublishLine({ key: 'publish', tone: 'ok', label: 'No unpublished changes' });
      }
      if (!version) { busyRun.current = false; runScope.current = null; setPhase('idle'); return; }
      setTarget(version);
      setStartedAt(Date.now());
      setNow(Date.now());
      const prep = { id: requestId(), n: version.n, h: version.h };
      setRequest(prep.id);
      onPrep(prep);
      setPhase('preparing');
      const facts = await factsPending;
      if (!stillCurrent()) return;
      setBridgeFacts(facts ?? undefined);
    } catch (e) {
      if (!stillCurrent()) return;
      busyRun.current = false;
      runScope.current = null;
      const failed: CheckLine = { key: 'publish', tone: 'bad', label: 'Readiness check failed', advice: e instanceof Error ? e.message : String(e) };
      setPublishLine(failed);
      setFinalLines([failed]);
      setPhase('done');
    }
  };

  const shown: CheckLine[] | null =
    phase === 'done'
      ? finalLines
      : phase === 'preparing'
        ? [
            ...(publishLine ? [publishLine] : []),
            ...withPing(outputChecks(lines, settled, false), peers, pingSent, now),
            ...(bridgeLines ?? [{ key: 'bridge', tone: 'running', label: vmix ? 'Checking NoaCG Bridge and vMix' : 'Checking NoaCG Bridge and CasparCG' } as CheckLine]),
          ]
        : phase === 'publishing'
          ? [{ key: 'publish', tone: 'running', label: 'Publishing your changes' }]
          : null;

  return { phase, shown, run };
}
