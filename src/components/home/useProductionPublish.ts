// PUBLISH, THE CASPARCG SLOT AND THE LINKS of the playout dashboard (home/ProductionPage.tsx):
// the state, the sign-in follow-through and the handlers behind the header's action slot, the
// Playout panel's Publish, Load, Unload and Replace, and Setup › Links… (parent spec
// docs/work-specs/production-page-refactor/spec.md, phase 4).
//
// Three parts, because the page returns early while its production is missing and a hook cannot
// be called after that return. `useProductionPublish` holds the state and the effect that finishes
// a Publish pressed while signed out; the page calls it where that effect always stood, so effects
// run in the order they did. `publishActions` and `publishFacts` are called by the page after the
// return on every render, so each handler and fact closes over that render's values exactly as the
// inline code did. The rehearsal the first publish clears stays the page's (`onFirstPublish`): the
// live map and PROGRAM are not this module's.

import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { saveAs } from 'file-saver';
import {
  loadShows,
  noteShowOutputOpened,
  productionPlayoutSystem,
  setShowAudienceSlugs,
  setShowHostedSlug,
  setShowOutputSlug,
  setShowOutputSetup,
  recordOwnReaderStops,
  type Show,
} from '../../model/shows';
import { commitDurableKey } from '../../model/durableStore';
import type { JsonObject } from '../../model/productionData';
import { keptWrite } from '../../model/keptWrite';
import { accountCasparDefault, casparDestinationId, destinationUrl, outputSetupForFirstPublish, readOutputSetup, wantsAccountOutputDefault } from '../../model/outputSetup';
import { readDefaultOutput } from '../../backend/auth';
import { afterPaint } from '../../app/afterPaint';
import {
  currentProductionPlayout,
  loadPlayoutSettings,
  playoutConfigured,
  putOutputOnAir,
  readState,
  channelTitle,
  slotAddress,
  slotOf,
  takeOutputOff,
  type PlayoutResult,
  type PlayoutSettings,
} from '../../control/playoutLink';
import { changeVmixOutput, type VmixOutputCommand, type VmixReplace } from '../../control/vmixSetup';
import { productionStage } from '../../model/foreignPackage';
import { outputEmbedFileName, outputEmbedHtml } from '../../export/outputEmbed';
import { loadGraphics, templateForSavedGraphic } from '../../model/library';
import type { SavedGraphic } from '../../model/packets';
import type { AssetFile } from '../../model/types';
import { lookFiles } from '../../control/productionLook';
import { hasLiveData } from '../../control/liveData';
import { claimJoinName, outputPageUrl, publishControlShow, PublishBehind, type CuePublished, type LiveCueMap, type PublishedCapabilities } from '../../control/hostedControl';
import { forgetPublication } from '../../control/publishParts';
import { fastEventGraphics } from '../../control/matchClockWire';
import type { ProductionDataSession } from '../../control/productionDataSession';
import { type CasparFacts } from './PlayoutPanel';
import { copyLink } from './copyLink';
import { flushTeamProduction, refreshTeams, teamSettleOwed } from '../../backend/teamProductions';
import { settleProductionForSend } from '../../backend/syncController';
import { catchUpRecord, confirmedRevision } from '../../backend/savedRevision';
import { type PayloadVersion } from '../../control/payloadVersion';
import { type HeldVersion } from '../../control/readiness';
import { slotHolds } from '../../control/prepareLive';
import { casparOutputTarget, type SlotReading, type StatusCheck } from '../../control/playoutStatus';
import type { AuthUiState } from '../auth/useAuthState';
import type { PrepareFlow } from '../control/PrepareForLive';
import type { useRundownHistory } from './useRundownHistory';
import { playoutTrouble } from '../../control/serverPlayout';

/**
 * What the account gate says, in the dialog's first line. Plain words about what the press does
 * and why it needs an account: publishing creates hosted rows (the output, presenter and audience
 * links) that must belong to someone who can take them down again. Everything else on this page
 * works without one, and the dialog's own second line says so.
 */
const PUBLISH_NEEDS_ACCOUNT =
  'Publishing a production puts it online, and that needs a free account. Sign in and it publishes straight away.';
const CLAIM_NEEDS_ACCOUNT =
  'Changing the audience link needs the account that published this production. Sign in first.';

/** The publish, slot and links state, and the sign-in follow-through of a Publish. */
/** What a copy button copied: a production link, or one OBS scene's link by its scene id. */
export type CopyKind = 'output' | 'join' | 'presenter' | 'dock' | 'multiview' | `scene:${string}`;

/** What a publish of these graphics pins, from the library as it is now: the graphics whose events
 *  need the server's timestamp (a clock, so they leave the fast road) and those whose payload still
 *  reads a Sheet in its own code. Every publish recomputes both, a press's and an automatic one. */
export function publishedFacts(graphics: readonly SavedGraphic[]): { fast: Set<string>; readers: Set<string> } {
  const pinned = loadGraphics();
  return {
    fast: fastEventGraphics(graphics.map((g) => ({ key: g.name, ...templateForSavedGraphic(g, pinned) }))),
    readers: new Set(graphics.filter((g) => hasLiveData(templateForSavedGraphic(g, pinned).js)).map((g) => g.name)),
  };
}

/** Write a publication's addresses into the production's record: a publish's own answer, or what the
 *  server already held (home/useHeldPublication.ts). The audience capabilities are minted by the
 *  database and read back, never chosen here. A server without migration 0035 hands back nulls, which
 *  clears them: the production simply has no join link, and nothing else about publishing changes. */
export function recordPublication(showId: string, published: Pick<PublishedCapabilities, 'slug' | 'outputSlug' | 'joinSlug' | 'presenterSlug' | 'record'>): Show[] {
  setShowHostedSlug(showId, published.slug);
  setShowAudienceSlugs(showId, { joinSlug: published.joinSlug, presenterSlug: published.presenterSlug });
  return setShowOutputSlug(showId, published.outputSlug ?? undefined, published.record);
}

export function useProductionPublish({ authStatus, signInOpen, panelOpen = false }: { authStatus: AuthUiState['status']; signInOpen: boolean; panelOpen?: boolean }) {
  /** The Playout panel under the playout status (home/PlayoutStatusControl.tsx): opened by a press,
   *  by itself right after a publish, where the next step is, and by a link that leads to it. */
  const [statusOpen, setStatusOpen] = useState(panelOpen);
  /** Setup › Links… (home/ProductionLinks.tsx). */
  const [linksOpen, setLinksOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  /** A publish has been pressed and is not done: the status reads "Publishing…". */
  const [publishing, setPublishing] = useState(false);
  const [copied, setCopied] = useState<CopyKind | null>(null);
  /** The readable audience name being typed, and what the database said about the last claim. */
  const [nameDraft, setNameDraft] = useState('');
  const [nameNote, setNameNote] = useState<string | null>(null);
  /** The names this page gave up by claiming another, by production, until their cues are moved
   *  (ProductionAudienceWorkspace's offer, #2320). Held here so a trip to Playout keeps it. */
  const [renamedFrom, setRenamedFrom] = useState<{ showId: string; slugs: string[] } | null>(null);
  /** Publish found another production on the slot: Load waits for "Replace". */
  const [replaceAsk, setReplaceAsk] = useState(false);
  const [vmixReplace, setVmixReplace] = useState<VmixReplace>();
  const vmixNoteRef = useRef<string | null>(null);
  /** A Load or Unload is on its way to the Bridge: a second press waits for it. */
  const [slotBusy, setSlotBusy] = useState(false);
  const slotBusyRef = useRef(false);
  /**
   * Publish was pressed while signed out, and the sign-in dialog is up because of it.
   * Signing in from that dialog finishes what the press asked for, so the reader does not have to
   * find the button a second time; closing the dialog without signing in forgets the press, so a
   * sign-in much later (from the topbar, say) never puts a production online by surprise. If the
   * two auth updates ever arrive in separate renders, the press is forgotten and the button is
   * simply pressed again - the safe direction to fail in.
   */
  const publishAfterSignIn = useRef(false);
  const publishRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    if (!publishAfterSignIn.current) return;
    if (authStatus === 'signed-in') {
      publishAfterSignIn.current = false;
      void publishRef.current();
    } else if (!signInOpen) {
      publishAfterSignIn.current = false;
    }
  }, [authStatus, signInOpen]);
  return {
    statusOpen, setStatusOpen, linksOpen, setLinksOpen, busy, setBusy, publishing, setPublishing, copied, setCopied,
    nameDraft, setNameDraft, nameNote, setNameNote, renamedFrom, setRenamedFrom, replaceAsk, setReplaceAsk, vmixReplace, setVmixReplace, slotBusy, setSlotBusy, slotBusyRef,
    publishAfterSignIn, publishRef, vmixNoteRef,
  };
}

export type ProductionPublishState = ReturnType<typeof useProductionPublish>;

/** What the handlers read from the page: this render's values, and the page's own verbs. */
interface PublishActionsIo {
  show: Show;
  /** Signed out over a production with work: sign in and bring it into the account, then publish
   *  there (home/bringOnSignIn.ts). Absent where the bring is not offered. */
  bring?: (andPublish: boolean) => Promise<void>;
  setShows: (shows: Show[]) => void;
  setNote: Dispatch<SetStateAction<string | null>>;
  backendConfigured: boolean;
  authStatus: AuthUiState['status'];
  needsSignIn: boolean;
  openSignIn: (reason?: string) => void;
  user: AuthUiState['user'];
  outputUrl: string | null;
  browserOutputUrl: string | null;
  hostedSlug: string | null;
  slotReadable: boolean;
  outputSlot: SlotReading | undefined;
  pageCanDispatch: () => boolean;
  canSendCaspar: () => boolean;
  casparAllowed: () => boolean;
  onAirChanged: (what: 'air' | 'stop', result: PlayoutResult, target: string) => void;
  flushDraft: () => Promise<unknown>;
  history: Pick<ReturnType<typeof useRundownHistory>, 'closeGroup'>;
  legacyCasparActivity: boolean;
  accountCaspar: boolean | null | undefined;
  publishedReaders: ReadonlySet<string>;
  setPublishedReaders: (readers: ReadonlySet<string>) => void;
  setPublishedStamp: (stamp: PayloadVersion) => void;
  fastEventGraphicsRef: MutableRefObject<Set<string>>;
  liveCueRef: { readonly current: LiveCueMap };
  /** The first publish found graphics taken in rehearsal: the page takes them out of PROGRAM. */
  onFirstPublish: (rehearsed: string[]) => void;
  /** Before anything is sent: an agent's rehearsal ends here (home/AgentBar.tsx). */
  beforePublish: () => Promise<void>;
  /** The first publish started the server's shared data: the page's data session starts from it. */
  onDataStarted: ProductionDataSession['startedWith'];
  /** The shared data the page shows now, which a first publish starts the server from; undefined
   *  while a published tree is unread. */
  shownData: () => JsonObject | undefined;
  /** A publish landed: the page takes the graphics it put in an OBS scene (obs-scenes #2489). */
  onPublished: (published: PublishedCapabilities & { lookFiles: AssetFile[] }) => void;
  prepareFlow: Pick<PrepareFlow, 'run'>;
  /** Each cue's appearance and adjust records for the published payload, measured for the
   *  production as it will be published (playout adjustments): what the hosted page's Take
   *  carries and its Adjust block edits. */
  appearanceFor?: (show: Show) => Promise<CuePublished | undefined>;
}

/** The publish, slot and links handlers, built on every render after the page's early return. */
export function publishActions(state: ProductionPublishState, io: PublishActionsIo) {
  const { setBusy, setPublishing, setCopied, nameDraft, setNameDraft, setNameNote, setRenamedFrom, setReplaceAsk, setVmixReplace, setStatusOpen, setSlotBusy, slotBusyRef, publishAfterSignIn, publishRef, vmixNoteRef } = state;
  const {
    show, setShows, setNote, backendConfigured, authStatus, needsSignIn, openSignIn, user, outputUrl, browserOutputUrl, bring,
    hostedSlug, slotReadable, outputSlot, onAirChanged, flushDraft, history, legacyCasparActivity, accountCaspar, publishedReaders,
    setPublishedReaders, setPublishedStamp, fastEventGraphicsRef, liveCueRef, onFirstPublish, onDataStarted, onPublished, prepareFlow,
  } = io;
  /**
   * THE ACCOUNT GATE for the three verbs here that write hosted rows: publish, unpublish and
   * claiming the audience name. Row-level security only lets an account touch its own
   * `control_shows` row, and a signed-out write is not refused - it matches no row and reports
   * success. So without this, a signed-out Unpublish said "unpublished" while the output kept
   * running, and a claim said the new name was live when nothing had changed. Returns true when
   * the verb must stop. Offline (no backend) it never blocks: those verbs answer for themselves
   * there, and an offline build must grow no auth UI.
   */
  const accountBlocks = (reason: string): boolean => {
    if (!backendConfigured) return false;
    if (authStatus === 'loading') {
      setNote('Still checking your account. Try that again in a moment.');
      return true;
    }
    if (needsSignIn) {
      openSignIn(reason);
      return true;
    }
    return false;
  };

  /**
   * Claim the readable audience name. The database owns every rule (0035's shape constraint,
   * reserved list and unique index), so this only asks and reports - and on success it adopts
   * the name locally, because `joinUrl` is built from the stored slug and would otherwise keep
   * showing the old one until a republish. The name given up is remembered for the offer to move
   * the cues that still carry it (`renamedFrom`).
   */
  const claimName = async () => {
    if (accountBlocks(CLAIM_NEEDS_ACCOUNT)) return;
    setBusy(true);
    try {
      const failure = await claimJoinName(show.id, nameDraft);
      if (failure) {
        setNameNote(failure);
        return;
      }
      const claimed = nameDraft.trim();
      const from = show.joinSlug;
      if (from && from !== claimed) {
        setRenamedFrom((prev) => ({ showId: show.id, slugs: [...new Set([...(prev?.showId === show.id ? prev.slugs : []), from])] }));
      }
      setShows(setShowAudienceSlugs(show.id, { joinSlug: claimed, presenterSlug: show.presenterSlug }));
      setNameDraft('');
      setNameNote(`✓ The audience link is now /j/${claimed}`);
    } catch (e) {
      setNameNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /**
   * The OUTPUT EMBED (export/outputEmbed.ts) - the output URL packaged as a template FILE.
   * It lives beside the URL rather than in the production's export dialog because it is not a
   * package of the graphics at all: it is the same live output the URL addresses, in the one
   * shape a host that lists template files (SPX, and CasparCG's own template folder) can load.
   * The resolution is the stage's, derived exactly as `buildOutputPayload` derives it, so the
   * size the file quotes to the operator is the size the renderer actually paints.
   */
  const downloadEmbed = () => {
    if (!outputUrl) return;
    const library = loadGraphics();
    const resolution = productionStage(show.graphics.map((g) => templateForSavedGraphic(g, library)));
    const html = outputEmbedHtml({ production: show.name, outputUrl: browserOutputUrl ?? outputUrl, resolution });
    saveAs(new Blob([html], { type: 'text/html' }), outputEmbedFileName(show.name));
    // The file IS the output URL, so downloading it sets an output up exactly as copying the
    // link does - and the header's heartbeat starts answering for both.
    setShows(noteShowOutputOpened(show.id));
    setNote('✓ Template file downloaded');
  };

  const copy = (kind: CopyKind, text: string) => {
    void copyLink(text).then((ok) => {
      if (!ok) return;
      // Taking the output URL is what turns "is the output connected?" into a question worth
      // asking on this header - see the heartbeat readout in ProductionShell.
      if (kind === 'output' || kind.startsWith('scene:')) setShows(noteShowOutputOpened(show.id));
      setCopied(kind);
      setTimeout(() => setCopied((c) => (c === kind ? null : c)), 2000);
    });
  };

  /**
   * LOAD THIS PRODUCTION ON ITS CASPARCG SLOT through the Bridge: what Publish does by itself with
   * CasparCG switched on, and the panel's Load. The slot is read first, and another production on
   * it is replaced only after "Replace" (`replace`). A failure names the step in the note.
   */
  const slotAction = async (work: () => Promise<void>): Promise<void> => {
    if (slotBusyRef.current) return;
    slotBusyRef.current = true;
    setSlotBusy(true);
    try {
      await work();
    } finally {
      slotBusyRef.current = false;
      setSlotBusy(false);
    }
  };
  const currentCaspar = () => io.pageCanDispatch()
    ? currentProductionPlayout(show.id, legacyCasparActivity, accountCaspar ?? null, 'casparcg') : null;
  /** The load itself, tagged with the production's CasparCG destination, and what it changed. */
  const sendLoad = async (settings: PlayoutSettings, url: string): Promise<PlayoutResult | null> => {
    if (!currentCaspar()) return null;
    const result = await putOutputOnAir(settings, () => {
      const saved = currentCaspar();
      if (!saved) return null;
      const setup = readOutputSetup(saved.outputSetup);
      return destinationUrl(url, casparDestinationId(setup) ?? 'casparcg') ?? url;
    });
    if (result) onAirChanged('air', result, casparOutputTarget(settings));
    return result;
  };
  const loadOnSlot = (url: string, replace = false): Promise<void> => slotAction(async () => {
    const settings = loadPlayoutSettings();
    const where = slotAddress(slotOf(settings));
    if (!playoutConfigured(settings)) {
      setNote(`Pair NoaCG Bridge to load the output on ${where}.`);
      return;
    }
    const reading = replace ? null : await readState(settings, settings.channel);
    // The operator's saved choice can change while the Bridge is reading the slot.
    if (!currentCaspar()) {
      setReplaceAsk(false);
      return;
    }
    if (reading) {
      // A Bridge that reads slots but could not read this one cannot say whether another
      // production is there, so nothing is replaced on a guess.
      if (!reading.reply && slotReadable) {
        setNote(`Load on CasparCG was not sent: cannot read ${where}. ${reading.result.detail}`.trim());
        return;
      }
      const slug = new URL(url).searchParams.get('production');
      const holds = reading.reply ? slotHolds(reading.reply.slots.filter((s) => s.layer === settings.layer)[0] ?? null, slug) : null;
      if (holds === 'other') {
        setReplaceAsk(true);
        setStatusOpen(true);
        return;
      }
    }
    setReplaceAsk(false);
    const result = await sendLoad(settings, url);
    if (result && result.state !== 'ok') setNote(`Load on CasparCG failed: ${playoutTrouble(result, slotOf(settings), { kind: 'output' })}`);
  });
  /** LOAD THE LOST OUTPUT AGAIN (control/bridgeWatch.ts decides when, issue #1657): the load alone,
   *  under Load's own guard, so it never goes beside the operator's Load or Unload. No note: the
   *  watch shows the outcome. The Bridge's answer, or null when nothing was sent. */
  const reloadOnSlot = async (url: string): Promise<PlayoutResult | null> => {
    let result: PlayoutResult | null = null;
    await slotAction(async () => {
      const settings = loadPlayoutSettings();
      if (playoutConfigured(settings)) result = await sendLoad(settings, url);
    });
    return result;
  };
  /** Take this production's renderer off its CasparCG slot through the Bridge: where, and the note
   *  a failure leaves. */
  const takeOffSlot = async (
    settings = loadPlayoutSettings(), canSend = io.canSendCaspar, verify?: () => Promise<boolean>,
  ): Promise<{ where: string; failed: string | null } | null> => {
    if (!canSend()) return null;
    const where = slotAddress(slotOf(settings));
    const result = await takeOutputOff(settings, canSend, verify);
    if (!result) return null;
    if (io.pageCanDispatch()) onAirChanged('stop', result, casparOutputTarget(settings));
    return { where, failed: result.state === 'ok' ? null : `Unload from ${where} failed: ${playoutTrouble(result, slotOf(settings), { kind: 'output' })}` };
  };
  const unloadFromSlot = (): Promise<void> => slotAction(async () => {
    const result = await takeOffSlot();
    if (result?.failed) setNote(result.failed);
  });
  /** THE OFFLINE CLEAR (docs/work-specs/offline-clear/spec.md): All out did not clear NoaCG
   *  graphics through the cloud, so this production's renderer comes off its CasparCG slot through
   *  the Bridge, which needs no cloud. A renderer loaded again boots into what the cloud still says
   *  is on air, which is why the note asks for All out before Load. Answers `base` with that said,
   *  or `base` alone when the slot does not hold this production's renderer. */
  const clearThroughBridge = async (base: string): Promise<string> => {
    const slug = show.outputSlug;
    if (!slug || outputSlot?.holds !== 'ours' || !io.canSendCaspar()) return base;
    const settings = loadPlayoutSettings();
    let said = '';
    await slotAction(async () => {
      // The fallback was accepted on the open page. It can finish after navigation, only on
      // the original slot and after the Bridge confirms this production still holds it.
      const result = await takeOffSlot(settings, io.casparAllowed, async () => {
        if (!io.casparAllowed()) return false;
        const { reply } = await readState(settings, settings.channel);
        const current = reply?.slots.find(slot => slot.layer === settings.layer);
        return !!current && !current.arriving && slotHolds(current, slug) === 'ours';
      });
      if (!result) return;
      said = result.failed ?? `Unloaded NoaCG graphics from ${result.where}. When the connection is back, press All out before Load.`;
    });
    return said ? `${base.replace(/\.?$/, '.')} ${said}` : base;
  };

  const vmixVerb = (command: VmixOutputCommand, url: string, automatic = false) => slotAction(async () => {
    setVmixReplace(undefined);
    const outcome = await changeVmixOutput(command, () => {
      if (!io.pageCanDispatch()) return null;
      const saved = currentProductionPlayout(show.id, legacyCasparActivity, accountCaspar ?? null, 'vmix');
      if (!saved?.outputSlug || outputPageUrl(saved.outputSlug) !== url || (automatic && !readOutputSetup(saved.outputSetup)?.vmix)) return null;
      return { settings: loadPlayoutSettings(), url, title: saved.name };
    }, () => {
      if (!io.pageCanDispatch()) return null;
      const slug = loadShows().find(item => item.id === show.id)?.outputSlug;
      return slug ? { settings: loadPlayoutSettings(), url: outputPageUrl(slug) } : null;
    });
    if (!io.pageCanDispatch()) return;
    if (outcome.replace) {
      setVmixReplace(outcome.replace);
      setStatusOpen(true);
    }
    if (outcome.message) {
      vmixNoteRef.current = outcome.message;
      setNote(outcome.message);
    } else if (outcome.completed) {
      const previous = vmixNoteRef.current;
      vmixNoteRef.current = null;
      if (previous) setNote(note => note === previous ? null : note);
    }
  });

  /** Publish; the version it wrote, null when it did not (the note says why), or 'sign-in' when the
   *  press opened the sign-in dialog instead. The readiness flow owns preparation and reports the
   *  result in the status panel. */
  const publishNow = async (): Promise<HeldVersion | 'sign-in' | null> => {
    // Signing in reloads onto the account's library, which does not hold this production: the bring
    // moves it there first, and the moved production publishes when it opens. The in-page
    // follow-through below would publish here, in the library the reload is leaving.
    if (bring && needsSignIn && backendConfigured) {
      await bring(true);
      return 'sign-in';
    }
    if (accountBlocks(PUBLISH_NEEDS_ACCOUNT)) {
      // Only a real sign-in prompt is worth finishing; the "still checking" answer is not one.
      if (!needsSignIn) return null;
      publishAfterSignIn.current = true;
      return 'sign-in';
    }
    setBusy(true);
    setPublishing(true);
    try {
      // The press is answered on screen before the work, which holds the page while it compares and
      // builds the package (docs/PLAYOUT_DASHBOARD.md §1b). The production is read after the wait,
      // so an edit made in it goes out too.
      await new Promise<void>((drawn) => { afterPaint(drawn); });
      await io.beforePublish();
      await flushDraft(); await history.closeGroup();
      let current = loadShows().find((s) => s.id === show.id);
      let defaultCaspar = accountCaspar ?? null;
      // An unconfigured new production settles its outputs on Publish. Leave legacy records
      // without setup alone, and re-read after an account lookup in case the choice changed.
      if (wantsAccountOutputDefault(current?.outputSetup) && accountCaspar === undefined && user?.id) {
        const preference = await readDefaultOutput(user.id);
        defaultCaspar = accountCasparDefault(preference.setup);
        current = loadShows().find((s) => s.id === show.id);
      }
      const setup = current && outputSetupForFirstPublish(
        current.outputSetup, productionPlayoutSystem(current, legacyCasparActivity, defaultCaspar),
      );
      if (setup) {
        const result = keptWrite(() => setShowOutputSetup(show.id, setup));
        setShows(result.shows);
        const failure = await result.kept;
        if (failure) throw new Error(failure);
        current = loadShows().find(s => s.id === show.id);
      }
      // Started before this press: then this is a re-publish, and open outputs are asked to prepare.
      const wasStarted = !!current?.hostedSlug;
      // Another page may have stopped publishing (#5031): this press makes a new publication, and what
      // this page kept of the old one would read as a publish that the stop overtook.
      if (!wasStarted) forgetPublication(show.id);
      // THE PUBLISH GUARD (docs/work-specs/publish-guard/spec.md): a team production is pulled to
      // its latest record, the stopped Sheet readers are recorded and saved, and the payload is
      // built from that record's copies, never the library (live-publishing G1 section 1). A
      // published version ahead of it (a teammate who published in between) is pulled in once more.
      const publishLatest = async () => {
        for (let attempt = 0; ; attempt += 1) {
          const team = !!loadShows().find((s) => s.id === show.id)?.teamId;
          if (team) await refreshTeams();
          // The payload's readers as this page saw them: one this publish drops is recorded (C6).
          const refreshed = recordOwnReaderStops(show.id, publishedReaders);
          setShows(refreshed.shows);
          if (refreshed.error) throw new Error(refreshed.error);
          // A team save that fails does not stop the publish (G2): an older design is still refused.
          // It does stop it while a settle is still owed, so a pulled design never publishes.
          if (team) {
            const flushError = await flushTeamProduction(show.id);
            if (flushError && teamSettleOwed(show.id)) throw new Error(flushError);
          } else {
            // Every edit of the production still on its way, not only the one above.
            const failure = await commitDurableKey('spx-gfx-shows');
            if (failure) throw new Error(failure);
            // A personal production is settled against the cloud's record first, so a design an
            // older page pulled from the library never publishes (live-publishing G1 section 3).
            // A team one was settled by its save just above.
            const unsettled = await settleProductionForSend(show.id);
            if (unsettled) throw new Error(unsettled);
          }
          const latest = loadShows().find((s) => s.id === show.id);
          if (!latest) return null;
          try {
            // The saved revision this record is, when the server can say (designs/G3.md section 2). A
            // save still on its way is pushed now; a newer save on the server is brought in. When the
            // revision cannot be read (an instance without 0117, or a read that failed), the publish
            // goes out unversioned, as before this phase. With automatic updates on, the guard refuses
            // that one with its old-page words ("Reload this page to edit") and nothing stored changes;
            // the next press, once the revision reads, publishes versioned.
            let record = latest;
            let confirmed = await confirmedRevision(record).catch(() => null);
            if (confirmed && 'wait' in confirmed) {
              await catchUpRecord(record.teamId);
              const again = loadShows().find((s) => s.id === show.id);
              if (!again) return null;
              record = again;
              confirmed = await confirmedRevision(record).catch(() => null);
              if (confirmed && 'wait' in confirmed) throw new Error('Your latest change is still saving. Publish again in a moment.');
            }
            const rev = confirmed && 'rev' in confirmed ? confirmed.rev : undefined;
            const answer = await publishControlShow(record, await io.appearanceFor?.(record), rev, io.shownData, attempt > 0);
            // Of the record published, not the one that stands by now: a logo chosen meanwhile is not out.
            return answer && { ...answer, lookFiles: lookFiles(record) };
          } catch (e) {
            if (!(e instanceof PublishBehind) || attempt > 0) throw e;
          }
        }
      };
      const published = current ? await publishLatest() : null;
      if (published) {
        // Before the page hears the slug, which is what enters the published mode.
        if (published.startedData) onDataStarted(published.slug, published.startedData);
        setShows(recordPublication(show.id, published));
        if (published.version) setPublishedStamp(published.version);
        // A REPUBLISH PINS A NEW PAYLOAD, and the follow effect does not run again for it (the
        // slug is deliberately the same one). A graphic that has just gained a clock would
        // otherwise keep its events on the fast road for the rest of the session, so the answer
        // is recomputed here from the library this publish pinned.
        fastEventGraphicsRef.current = publishedFacts(current?.graphics ?? []).fast;
        // What this publish carried, read from the record as it now stands (a retry may have taken a
        // teammate's change in): the graphics whose payload still reads a Sheet in its own code.
        setPublishedReaders(publishedFacts(loadShows().find((s) => s.id === show.id)?.graphics ?? []).readers);
        // REHEARSAL ENDS AT THE FIRST PUBLISH (AC-7): what a Take put up before it played on this
        // page only, so it leaves PROGRAM rather than be mistaken for air.
        if (!wasStarted) {
          const rehearsed = Object.keys(liveCueRef.current).filter((g) => liveCueRef.current[g]);
          if (rehearsed.length) {
            onFirstPublish(rehearsed);
          }
        }
        // Before the slot load below, so a Take or Out pressed while it loads is seen as the
        // operator's and keeps that graphic's scene join from being sent over it (obs-scenes #2489).
        onPublished(published);
        // PUBLISH LOADS THE CASPARCG SLOT (AC-5): the first publish with CasparCG switched on puts
        // this production's renderer on its slot, the step that used to be its own Put on air. It
        // asks before replacing another production, and a failure names the step.
        if (!wasStarted && published.outputSlug) {
          const latest = loadShows().find(s => s.id === show.id);
          if (latest && productionPlayoutSystem(latest, legacyCasparActivity, defaultCaspar) === 'casparcg') {
            await loadOnSlot(outputPageUrl(published.outputSlug));
          } else if (readOutputSetup(latest?.outputSetup)?.vmix) {
            await vmixVerb({ verb: 'take' }, outputPageUrl(published.outputSlug), true);
          }
        }
        return published.version ? { n: published.version.n, h: published.version.h } : null;
      }
      setNote('Publishing needs the cloud backend, and this build runs offline.');
      return null;
    } catch (e) {
      setNote(`Publish failed: ${(e as Error).message}`);
      return null;
    } finally {
      setBusy(false);
      setPublishing(false);
    }
  };
  // The FIRST publish opens the panel: the operator's next step is the browser source URL it now
  // holds. Publish changes and Check now leave the panel as it was.
  const publish = async () => {
    if (!hostedSlug) setStatusOpen(true);
    await prepareFlow.run();
  };
  // What the sign-in follow-through presses (`useProductionPublish`).
  publishRef.current = publish;
  return { claimName, downloadEmbed, copy, loadOnSlot, reloadOnSlot, unloadFromSlot, clearThroughBridge, vmixVerb, publishNow, publish };
}

/** The header's one action and the Playout panel's CasparCG facts, from this render's values. */
export function publishFacts(state: ProductionPublishState, io: {
  started: boolean;
  casparOn: boolean;
  playoutIsConfigured: boolean;
  bridgeOk: boolean;
  outputSlot: SlotReading | undefined;
  cues: readonly unknown[];
  backendConfigured: boolean;
  needsSignIn: boolean;
  outputUrl: string | null;
  requiresPreparation: boolean;
  authoringAllowed: boolean;
  playoutStatus: { checks: StatusCheck[] };
  playoutSettings: PlayoutSettings;
  casparOutputMemory: string | undefined;
  casparTarget: string;
  flowBusy: boolean;
  publish: () => Promise<void>;
  loadOnSlot: (url: string, replace?: boolean) => Promise<void>;
}) {
  const {
    started, casparOn, playoutIsConfigured, bridgeOk, outputSlot, cues, backendConfigured, needsSignIn,
    outputUrl, requiresPreparation, authoringAllowed, playoutStatus, playoutSettings, casparOutputMemory, casparTarget,
    flowBusy, publish, loadOnSlot,
  } = io;
  const { replaceAsk, busy, slotBusy } = state;
  /** The CasparCG slot is this page's to show and act on: published, switched on, and the Bridge
   *  paired and answering. The header's Load and the panel's slot row read the same gate. */
  const slotInPlay = started && casparOn && playoutIsConfigured && bridgeOk;
  /** Where the output plays, for a tooltip: the main path names CasparCG, not a channel and
   *  layer (#2125). Those are a Playout settings detail, defaulted to 1-20. */
  const slotTitle = `On ${channelTitle(playoutSettings, playoutSettings.channel)}, layer ${playoutSettings.layer}`;
  /** THE ONE ACTION SLOT (D1): Publish before the first publish, then whichever is due first -
   *  loading this production on its CasparCG slot, then publishing changes that renderers draw. The
   *  panel lists every due action. */
  const loadDue = slotInPlay && !!outputSlot && outputSlot.holds !== 'ours' && outputSlot.holds !== 'unreadable' && outputSlot.holds !== 'failed' && !replaceAsk;
  const headerAction: { label: string; testId: string; run: () => void; primary?: boolean; title?: string; unavailable?: boolean } | null = !started
    ? {
        label: 'Publish',
        testId: 'production-publish',
        run: () => void publish(),
        primary: cues.length > 0,
        title: !backendConfigured ? 'Publishing needs the cloud backend, and this build runs offline' : needsSignIn ? 'Needs a free account.' : undefined,
        unavailable: !backendConfigured,
      }
    : loadDue
      ? { label: 'Load on CasparCG', testId: 'caspar-load', run: () => outputUrl && void loadOnSlot(outputUrl), title: slotTitle }
      : requiresPreparation
        ? { label: 'Publish changes', testId: 'production-publish-changes', run: () => void publish() }
        : null;
  const bridgeCheckLine = playoutStatus.checks.find((c) => c.key === 'bridge');
  const slotCheckLine = playoutStatus.checks.find((c) => c.key === 'slot');
  // A Bridge before `state` cannot read the slot: the page says what it last sent there, and offers
  // both Load and Unload, since it cannot tell which is due.
  const slotLoadedHere = casparOutputMemory === casparTarget;
  const casparFacts: CasparFacts = {
    on: casparOn,
    locked: !authoringAllowed,
    unpaired: casparOn && !playoutIsConfigured,
    bridge: bridgeCheckLine
      ? {
          tone: bridgeCheckLine.tone,
          text: bridgeCheckLine.tone === 'ok' ? 'Bridge connected' : bridgeCheckLine.label,
          detail: bridgeCheckLine.tone === 'bad' || bridgeCheckLine.tone === 'warn' ? bridgeCheckLine.advice : undefined,
          host: bridgeCheckLine.tone === 'ok' ? playoutSettings.host : undefined,
        }
      : null,
    slot: slotInPlay
      ? {
          where: slotTitle,
          tone: slotCheckLine?.tone ?? 'idle',
          text: !outputSlot
            ? 'Checking…'
            : {
                ours: slotCheckLine?.tone === 'ok' ? 'Loaded' : 'Loading…',
                other: 'Another production',
                failed: 'Cannot read',
                unreadable: slotLoadedHere ? 'Loaded' : 'Unknown',
                // A lost output loading again by itself (control/bridgeWatch.ts, #1657).
                empty: slotCheckLine?.tone === 'warn' ? 'Reloading…' : 'Empty',
              }[outputSlot.holds],
          detail: outputSlot?.holds === 'empty' && slotCheckLine?.tone === 'bad' ? slotCheckLine.advice : undefined,
          canLoad: !!outputSlot && outputSlot.holds !== 'ours' && !replaceAsk,
          canUnload: outputSlot?.holds === 'ours' || outputSlot?.holds === 'unreadable',
        }
      : null,
    replaceAsk,
    busy: busy || flowBusy || slotBusy,
  };
  return { headerAction, casparFacts };
}
