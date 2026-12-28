import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePageTitle } from '../../app/pageTitle';
import { claimAndApply, clockSpecsFrom, reportedPoses, restoreProgram, type ClockSpecs } from '../../control/airState';
import { selfClearing } from '../../control/controlModel';
import { appendLogEntries } from '../../control/eventLog';
import { createCueArmWire } from '../../control/cueArmWire';
import { CUE_ARM_RPC } from '../../control/cueArmRpc';
import {
  bootClockReplay,
  bootMonitorReplay,
  controlOutputSeenAt,
  controlPingSeq,
  controlShowBySlug,
  followControlLog,
  hostedControlHistory,
  hostedControlTail,
  untilAnswered,
  type ControlSendItem,
  type OutputPayload,
} from '../../control/hostedControl';
import { multiviewCards, poseClock } from '../../control/multiview';
import { notReadyWords, sceneReadyViews } from '../../control/sceneReady';
import { EMPTY_WATCH, sceneRows, watchScenes, type SceneWatch } from '../../control/obsSceneRows';
import { createPlayoutSession, type AirPart } from '../../control/playoutSession';
import { outputsPresent, type SelfClearSpecs } from '../../control/selfClear';
import { startSessionWire, type SessionWireIo, type SessionWirePage } from '../../control/sessionWire';
import { productionWhenSynced } from '../../backend/graphicWhenSynced';
import { loadShows, type Show } from '../../model/shows';
import { dataChangeCount } from '../../model/dataChanges';
import { teamShowsStatus } from '../../model/teamShows';
import SignInPrompt from '../auth/SignInPrompt';
import { useAuthState } from '../auth/useAuthState';
import { publishedLogos } from '../../control/productionLook';
import BrandLogo from '../BrandLogo';
import { useLivePresence } from '../control/OutputHealth';
import Multiview, { type MultiviewHandle } from './Multiview';
import { useClientReport } from './useClientReport';
import { usePublishedMoved } from './usePublishedMoved';
import { useStorePart } from './useStorePart';

/**
 * THE MULTIVIEW TAB, `#/multiview/<id>` (docs/work-specs/obs-scene-operations/spec.md AC-6): the
 * playout page's scene cards on a screen of their own, for a director or a second monitor. It is a
 * WATCHER. It follows air on the same wire as the playout page (control/sessionWire.ts, watch only:
 * no hand-over ping, no timed cue armed), hears the live topic without saying anything on it (no
 * operator entry, no output announcement), sends no command, publishes nothing, claims no panel or
 * Companion lease and answers no playout key. What it does tell the server is which build it is
 * (useClientReport), which no page or output reads. It draws the PUBLISHED production, the one the scene
 * links build, so it can never show a graphic no link will.
 */
const WATCH_IO: SessionWireIo = {
  controlShowBySlug,
  untilAnswered,
  bootClockReplay,
  bootMonitorReplay,
  hostedControlTail,
  hostedControlHistory,
  followControlLog,
  controlOutputSeenAt,
  // Never called on a watch-only wire (scripts/session-wire.test.mjs "A WATCHER").
  controlPingSeq,
  createCueArmWire,
  appendLog: appendLogEntries,
  armRpc: CUE_ARM_RPC,
  setInterval: (run, ms) => setInterval(run, ms),
  clearInterval: (timer) => clearInterval(timer as ReturnType<typeof setInterval>),
  setTimeout: (run, ms) => setTimeout(run, ms),
};

const nothing = () => {};

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="app home-page mv-page" data-testid="multiview-page">
      <header className="topbar">
        <a className="brand brand-home" href="/" title="NoaCG Studio front page">
          <BrandLogo size={24} />
        </a>
        <span className="tpl-name" data-testid="multiview-page-title">{title}</span>
      </header>
      <main className="home-content mv-page-body">{children}</main>
    </div>
  );
}

export default function MultiviewPage({ id }: { id: string }) {
  const { needsSignIn, backendConfigured, status: authStatus } = useAuthState();
  const [readAt] = useState(dataChangeCount);
  const [shows, setShows] = useState<Show[]>(() => loadShows());
  useEffect(() => {
    const changed = () => setShows(loadShows());
    window.addEventListener('spx-data-changed', changed);
    if (dataChangeCount() !== readAt) changed(); // saved by the page left as this one opened (#4609)
    return () => window.removeEventListener('spx-data-changed', changed);
  }, [readAt]);
  const show = shows.find((s) => s.id === id) ?? null;
  usePageTitle(`${show?.name || 'Production'} multiview`);
  const [lookup, setLookup] = useState<'looking' | 'unknown' | 'needs-sign-in'>(() => (backendConfigured ? 'looking' : 'unknown'));
  const hasShow = !!show;
  useEffect(() => {
    if (hasShow || !backendConfigured) return;
    setLookup('looking');
    let live = true;
    void productionWhenSynced(id).then((found) => {
      if (!live) return;
      if (found.status === 'found') setShows(loadShows());
      else setLookup(found.status);
    });
    return () => {
      live = false;
    };
  }, [id, hasShow, backendConfigured, authStatus]);

  const slug = show?.hostedSlug ?? null;
  const session = useMemo(() => createPlayoutSession(id), [id]);
  // Disposed a moment after the last unmount: StrictMode's remount, which runs the cleanup at once,
  // cancels it and keeps the session alive.
  const ending = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (ending.current) clearTimeout(ending.current);
    return () => {
      ending.current = setTimeout(() => session.dispose());
    };
  }, [session]);
  const air = useStorePart(session.air);
  const [output, setOutput] = useState<OutputPayload | null>(null);
  const [resolved, setResolved] = useState(false);
  const [following, setFollowing] = useState(false);
  const machineStates = useRef<Record<string, { groups?: Record<string, string> } | null>>({});
  /** A card rebuilt after a command it never drew does not snap to the pose from before it. */
  const [poses] = useState(poseClock);
  const notePose = (graphic: string, state: { groups?: Record<string, string> } | null, answer = false) => {
    machineStates.current[graphic] = state;
    poses.reported(graphic, answer);
  };
  const view = useRef<MultiviewHandle>(null);
  const specs = useRef<ClockSpecs>(clockSpecsFrom([]));
  const clearing = useRef<SelfClearSpecs>(new Map());

  const fold = useCallback(
    (run: (air: AirPart, specs: ClockSpecs, now: number) => { air: AirPart; out: ControlSendItem[] }, to?: (out: ControlSendItem[]) => void) => {
      let out: ControlSendItem[] = [];
      session.apply((parts) => {
        const r = run(parts.air, specs.current, Date.now());
        out = r.out;
        return { ...parts, air: r.air };
      });
      if (to) {
        to(out);
        return { missed: [], out };
      }
      // The graphics no card's stage took (`deliverItems`).
      return { missed: view.current?.apply(out) ?? [], out };
    },
    [session],
  );
  /** Until the wire has recovered what is on air, a new card waits: the recovery rebuilds every
   *  card drawn by then, once, and a card drawn after it rebuilds itself. */
  const recovered = useRef(false);
  /** A card's stage is new: its own on-air graphics are rebuilt into it, settled. */
  const restoreCard = useCallback(
    (cardId: string, graphics: string[]) => {
      if (!recovered.current) return;
      const live = session.air.get().liveCue;
      const only = Object.fromEntries(graphics.filter((g) => !!live[g]).map((g) => [g, live[g]]));
      if (Object.keys(only).length === 0) return;
      fold(
        (a, s, now) => restoreProgram(a, poses.fresh(machineStates.current), s, now, only, poses.steps()),
        (out) => view.current?.applyTo(cardId, out),
      );
    },
    [fold, session, poses],
  );

  /** The published output the cards draw, with the clocks its graphics run. */
  const draw = (next: OutputPayload | null) => {
    specs.current = clockSpecsFrom((next?.graphics ?? []).map((g) => ({ key: g.key, html: g.html, js: g.js })));
    clearing.current = selfClearing(next?.graphics ?? []);
    session.apply((parts) => ({ ...parts, air: { ...parts.air, logos: publishedLogos(parts.air.logos, (next?.graphics ?? []).flatMap((g) => g.assets)) } }));
    setOutput(next);
  };
  /** A logo the newest version no longer carries, still worn by a graphic taken before it (#4824). */
  const earlierLogo = useCallback((src: string) => session.air.get().logos?.get(src) ?? null, [session]);
  const page = useRef<SessionWirePage | null>(null);
  page.current = {
    // Each request asks what is on air (`poseClock`): the first, and the one after each failure.
    resolveWaiting: (waiting) => {
      if (waiting) poses.asked();
    },
    starting: poses.asked,
    resolved: (r) => {
      draw(r.output);
      setResolved(true);
    },
    // No published production by this link (unpublished since this browser last synced): say so
    // rather than reading for good.
    unresolved: () => {
      setOutput(null);
      setResolved(true);
    },
    recovered: (r) => {
      for (const [graphic, report] of Object.entries(r.live)) {
        if (report && typeof report === 'object' && 'state' in report) notePose(graphic, (report.state as { groups?: Record<string, string> } | null) ?? null, true);
      }
      // Every card drawn by now is rebuilt from it, once, through the cards that draw each graphic.
      recovered.current = true;
      fold((a, sp, now) => restoreProgram(a, poses.fresh(reportedPoses(r.live)), sp, now, undefined, poses.steps()));
    },
    cues: () => show?.cues ?? [],
    clocks: () => specs.current,
    selfClearing: () => clearing.current,
    armWire: nothing,
    armsServer: nothing,
    fire: nothing,
    note: nothing,
    follow: (s) => setFollowing(s.status === 'SUBSCRIBED'),
    commandStatus: nothing,
    hear: (items) => {
      const { missed, out } = fold((a, s, now) => claimAndApply(a, items, session.applied, s, now));
      poses.missed(missed, out);
    },
    machineState: (graphic, state) => notePose(graphic, (state as { groups?: Record<string, string> } | null) ?? null),
    refreshData: nothing,
    describe: () => null,
    seenAt: nothing,
    tick: nothing,
  };
  const allowed = !!show && !needsSignIn;
  useEffect(() => {
    if (!slug || !backendConfigured || !allowed) return;
    return startSessionWire(session, WATCH_IO, { slug, showId: id, page: () => page.current!, watchOnly: true });
  }, [session, slug, backendConfigured, allowed, id]);
  useClientReport(slug && backendConfigured && allowed ? slug : null, 'multiview');

  // The live topic, heard and never spoken on: where OBS has each scene's link.
  const presence = useLivePresence(slug && backendConfigured && allowed ? id : null, 'production', { log: null, cmd: null }, true);
  const [watch, setWatch] = useState<SceneWatch>(EMPTY_WATCH);
  const joined = presence.status === 'joined' && presence.showId === id;
  // The rows' clock: a link gone for a while reads as gone without a new Presence event.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!joined) return;
    const at = Date.now();
    setNow(at);
    setWatch((w) => watchScenes(w, presence.peers, at));
    session.apply((parts) => ({ ...parts, air: outputsPresent(parts.air, presence.peers.map((p) => p.id)) }));
  }, [joined, presence.peers, session]);

  // A publish after the resolve (a press, an automatic one or a graphic added by itself, #3389)
  // reaches the tab when the topic says the stored version moved: the published output is read
  // again, once for each version said, and the cards draw it. A failed read is asked again a few
  // seconds later. A read: the tab still writes nothing.
  const viewing = useRef(id);
  viewing.current = id;
  usePublishedMoved({
    id,
    topic: presence,
    held: output?.ver ?? null,
    active: !!slug && !!output && joined,
    read: async () => {
      const answer = await controlShowBySlug(slug!);
      const next = answer.ok ? answer.value?.output : null;
      if (!next || viewing.current !== id) return false;
      draw(next);
      return true;
    },
  });

  const scenes = useMemo(() => output?.scenes ?? [], [output]);
  const publishedScenes = useMemo(() => (output?.ver ? { v: output.ver, list: scenes } : null), [output, scenes]);
  const rows = sceneRows({ scenes, peers: presence.peers, presence: joined ? 'joined' : presence.status, watch, expected: [], published: output?.ver ?? null, publishedScenes, now }).rows;
  const cards = multiviewCards({
    scenes,
    published: output ? scenes : null,
    productionPublished: true,
    pool: (output?.graphics ?? []).map((g) => g.key),
    onAir: air.liveCue,
    rows,
    server: (output?.playoutCues ?? []).length > 0,
    // Not ready from the published roles (obs-scene-operations AC-8): the tab reads no saved record.
    notReady: notReadyWords(sceneReadyViews({ scenes, published: scenes, productionPublished: true, positions: new Map(), air, layerOf: (g) => output?.graphics.find((x) => x.key === g)?.layer ?? null })),
  });

  if (needsSignIn) {
    return (
      <Shell title="Multiview">
        <SignInPrompt feature="Sign in to watch this production" reason="The multiview shows a published production you can open. Sign in and it opens here." />
      </Shell>
    );
  }
  if (!show) {
    const opening = lookup === 'looking' || teamShowsStatus() === 'loading' || (lookup === 'needs-sign-in' && authStatus === 'loading');
    return (
      <Shell title="Multiview">
        {opening ? (
          <p className="hint" data-testid="multiview-loading">Looking for this production in your account…</p>
        ) : lookup === 'needs-sign-in' ? (
          <SignInPrompt feature="Sign in to watch this production" reason="The multiview shows a published production you can open. Sign in and it opens here." />
        ) : (
          <p className="hint" data-testid="multiview-refused">You cannot open this production.</p>
        )}
      </Shell>
    );
  }
  if (!slug || !backendConfigured) {
    return (
      <Shell title={show.name}>
        <p className="hint" data-testid="multiview-refused">Publish this production to watch it here.</p>
      </Shell>
    );
  }
  return (
    <Shell title={`${show.name} · Multiview`}>
      {!resolved ? (
        <p className="hint" data-testid="multiview-loading">Reading what is on air…</p>
      ) : !output ? (
        <p className="hint" data-testid="multiview-refused">This production has no published output yet.</p>
      ) : (
        <Multiview
          ref={view}
          cards={cards}
          payload={output}
          stage={output.resolution}
          faceAsset={earlierLogo}
          // The log's channel is not joined: what arrives comes by the slower poll, so the cards are
          // dimmed as PROGRAM's frame is when its picture may be behind.
          stale={!following}
          onCardReady={restoreCard}
          // Each card's renderer says where its graphics stand, so a card scrolled back into view
          // snaps to that pose rather than replaying an entrance (AC-5), as on the playout page.
          onState={(graphic, state) => notePose(graphic, state ?? null)}
        />
      )}
    </Shell>
  );
}
