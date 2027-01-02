import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ifRoomHelps } from '../../../model/reserveWords';
import { createShowNamedChecked, deleteShow, duplicateShowChecked, loadAllShows, renameShowChecked, clearShowPublication, type Show } from '../../../model/shows';
import { forgetKeptAudience, noteProductionDeleted } from '../../../audience/localAudience';
import { isBackendConfigured } from '../../../backend/config';
import { destinationUrl } from '../../../model/outputSetup';
import { flushDurableStore, libraryInUse } from '../../../model/durableStore';
import { keptWrite } from '../../../model/keptWrite';
import { raiseStorageAlert } from '../../../store/storageAlert';
import { outputPageUrl } from '../../../control/hostedControl';
import { lastCommandAt, publishedRows, stopPublishing, unpublishForDelete, type PublishedRow } from '../../../control/publishedTidy';
import { isUnused, lastUse, lastUseText, type Agreed, type StopQuestion } from '../../../control/publishedUse';
import { installOverlap, installPack, parsePack } from '../../../packs/graphicsPack';
import { storeStarter } from '../../../packs/basicsFiles';
import { trackEvent } from '../../../backend/events';
import {
  listWaitingPackages,
  settleWaitingPackage,
  waitingPackageFate,
  waitingPackageText,
  type PackageFate,
  type WaitingPackage,
} from '../../../backend/agentPackages';
import { useRouter } from '../../../app/router';
import { useAuthState } from '../../auth/useAuthState';
import NearlyFull from '../../save/NearlyFull';
import SignInPrompt from '../../auth/SignInPrompt';
import { copyLink } from '../copyLink';
import { StopAnswer, STOP_STEPS } from '../StopPublishing';
import ProductionExportDialog from '../ProductionExportDialog';
import GraphicThumb from '../GraphicThumb';
import RowMenu from '../RowMenu';
import StarterButton from '../StarterButton';
import { useDeferredEdits } from '../useDeferredEdits';
import { useTeamsUi } from '../../teams/teamsUi';
import { useTeamsAvailable } from '../../teams/useTeamsAvailable';
import { useTeamState } from '../../teams/useTeamState';
import { useNamedMembers } from '../../teams/useNamedMembers';
import TeamChip from '../../teams/TeamChip';
import { NothingSharedYet } from './TeamsSection';
import JoinTeamCard from '../../teams/JoinTeamCard';
import { deleteTeamProduction, teamMemberName, type TeamProductionHead } from '../../../backend/teamProductions';
import type { Team, TeamMember } from '../../../backend/teams';
import { editedWhen, teamMeta } from '../../teams/teamLabels';
import { IconCopy, IconDownload, IconLink, IconPencil, IconStop, IconTrash, IconTv, IconUpload, IconUsers } from '../../icons';

/**
 * THE PRODUCTION'S SIZE, AND THE DOOR INTO IT (https://github.com/NoaCG/NoaCG-Studio/blob/01f6cfd26c21be5205177e7f2b540c7fb06f9bb4/docs/backlog/browse-a-productions-graphics.md).
 * The owner could not see which graphics belonged to which production without opening playout
 * and playing them out one at a time, so the size line opens the library narrowed to this one.
 *
 * The door counts the pool copies that still have a LIBRARY RECORD, because that is all the
 * library can list: a copy records the id of the graphic it was made from, and one whose
 * graphic has since been deleted is real on air and invisible there. When that number differs
 * from the production's size, the size stays plain and the browsable subset gets its own words
 * - a door must never promise a count the destination will not show. With nothing to open, or
 * no handler, both stay plain: a button that looks live and does nothing is worse than text.
 */
function ProductionStats({ show, onBrowse }: { show: Show; onBrowse?: (showId: string) => void }) {
  // De-duplicated, because two pool entries can descend from one library graphic.
  const linked = new Set(show.graphics.map((g) => g.graphicId).filter(Boolean)).size;
  const size = `${show.graphics.length} graphic${show.graphics.length === 1 ? '' : 's'}`;
  const door = (label: string) => (
    <button
      className="link-inline"
      onClick={() => onBrowse?.(show.id)}
      title="Browse this production's graphics in the library"
      data-testid="browse-production-graphics"
    >
      {label}
    </button>
  );
  const openable = !!onBrowse && linked > 0;
  return (
    <p className="prod-card-stats">
      {openable && linked === show.graphics.length ? door(size) : size}
      {openable && linked < show.graphics.length && <>{' · '}{door(`${linked} in your library`)}</>}
      {show.cues?.length ? ` · ${show.cues.length} cue${show.cues.length === 1 ? '' : 's'}` : ''}
    </p>
  );
}

/**
 * SHARED WITH MY TEAMS - one band per team this account is in, each headed by the team itself.
 *
 * The heading is the answer to "where is the team I was invited to": its chip, how many people are
 * in it and whether it is yours, and the door to its members and join code. A team with nothing
 * in it yet still gets its band, saying so with the how-to one press away - an empty list with no
 * heading is exactly the "joined, and nothing happened" state this exists to end. Every team production
 * is listed, in the dashboard too: the invitation is the news, and a cap would hide it.
 */
function TeamBands({
  teams,
  members,
  loaded,
  loadError,
  productions,
  userId,
  renderCard,
  onOpenTeam,
}: {
  teams: Team[];
  members: TeamMember[];
  loaded: boolean;
  loadError: string | null;
  productions: Show[];
  userId: string | undefined;
  renderCard: (show: Show) => ReactNode;
  onOpenTeam: (teamId: string) => void;
}) {
  return (
    <section className="team-bands" data-testid="team-productions">
      <h3 className="prod-band-head">
        Shared with my teams <span className="prod-band-count">{productions.length}</span>
      </h3>
      {!loaded && <p className="hint">Loading your teams…</p>}
      {/* A failed refresh keeps what is on screen, and says so, rather than emptying the band. */}
      {loadError && (
        <p className="status-bad" data-testid="team-productions-error">
          Your teams could not be refreshed ({loadError}). What is shown may be out of date.
        </p>
      )}
      {teams.map((team) => {
        const held = productions.filter((p) => p.teamId === team.id);
        return (
          <div className="team-band" key={team.id} data-testid={`team-band-${team.id}`}>
            <div className="team-band-head">
              <TeamChip name={team.name} />
              <span className="team-band-meta">{teamMeta(team, members, userId)}</span>
              <div className="spacer" />
              <button
                className="team-band-open"
                onClick={() => onOpenTeam(team.id)}
                title="See who is in the team, and the join code to invite someone"
                data-testid="team-band-open"
              >
                <IconUsers />
                Members &amp; join code
              </button>
            </div>
            {held.length > 0 ? (
              <div className="prod-grid">{held.map(renderCard)}</div>
            ) : (
              <NothingSharedYet testid="team-band-empty" />
            )}
          </div>
        );
      })}
    </section>
  );
}

/**
 * The Productions section — Home's LEAD (docs/GOALS_ARCHIVE.md "Student release" step 8): a production
 * is the unit that airs, so the dashboard door and the output URL are the two things one click
 * away. Everything about one production (graphics, cues, publish, operating) lives on its own
 * page at #/production/<id>.
 */
export default function ProductionsSection({
  productions,
  newName,
  onNewName,
  onOpen,
  onBrowseGraphics,
  onChanged,
  limit,
  heading = true,
  focusPackage,
}: {
  productions: Show[];
  /** The new production's typed name. Home holds it, because Home takes this section down and puts
   *  another up: between the dashboard and Productions, and while a library arrives (#4985). */
  newName: string;
  onNewName: (name: string) => void;
  onOpen: (p: Show) => void;
  onBrowseGraphics?: (showId: string) => void;
  onChanged: () => void;
  /** Dashboard mode shows the top few; the full section shows everything. */
  limit?: number;
  heading?: boolean;
  /** The waiting package a link named (`#/home/productions/<id>`, docs/AGENT_SAVE.md §9): selected
   *  while it waits, and what became of it once it does not. */
  focusPackage?: string;
}) {
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  // The team doors (docs/TEAMS_PLAN.md §6): the card menu's Share and the Join a team card.
  // `useTeamsAvailable` is false offline AND signed out, so this section grows neither in those
  // builds - no Share action, Join card or word "team". The generic menu still offers Duplicate.
  const teamsAvailable = useTeamsAvailable();
  const openShare = useTeamsUi((s) => s.openShare);
  const openTeam = useTeamsUi((s) => s.openTeam);
  const teamState = useTeamState();
  const members = useNamedMembers(teamState.members, { everyRefresh: true });
  // A delete asks the server first, so it can be refused after the confirm: the reason lands on the
  // card that asked.
  const [deleteErrors, setDeleteErrors] = useState<Record<string, string>>({});
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  // The card whose name is being edited. Its text is one edit, saved when the box is left, on
  // Enter, or when Home goes away (../useDeferredEdits); Escape puts the stored name back first.
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameError, setRenameError] = useState<{ id: string; message: string } | null>(null);
  const [exportShow, setExportShow] = useState<Show | null>(null);
  // The pack door's state: which file is installing, and the outcome line.
  const [packBusy, setPackBusy] = useState<string | null>(null);
  const [packNote, setPackNote] = useState<string | null>(null);
  const packInput = useRef<HTMLInputElement>(null);
  // WAITING PACKAGES (docs/AGENT_SAVE.md §7): what a coding agent sent with `noacg pack --save`,
  // listed here with Install until the user installs or dismisses it. Signed-in and backed only -
  // an offline build asks nothing and grows no row. `waitingConfirm` is the one package whose
  // Dismiss is asking "sure?", the same two-step the production Delete uses.
  // A failed LOAD is its own state with Retry: "nothing is waiting" and "we could not ask" must
  // never look alike, and the last list stays on screen meanwhile.
  const { backendConfigured, signedIn, needsSignIn, user } = useAuthState();
  const [waiting, setWaiting] = useState<WaitingPackage[]>([]);
  const [waitingError, setWaitingError] = useState<string | null>(null);
  const reloadWaiting = useRef<() => void>(() => undefined);
  const [waitingNote, setWaitingNote] = useState<string | null>(null);
  const [waitingConfirm, setWaitingConfirm] = useState<string | null>(null);
  /** A waiting package whose Install would repeat an earlier delivery, held for the user's choice:
   *  the production it already became, or the graphics a library copy of the same name may be. */
  const [waitingRepeat, setWaitingRepeat] = useState<{ id: string; text: string; production: Show | null; unidentified: string[] } | null>(null);
  // The linked package: its row when it waits, else what its receipt says became of it.
  const focusWaits = !!focusPackage && waiting.some((p) => p.id === focusPackage);
  const focusRow = useRef<HTMLDivElement | null>(null);
  const [fate, setFate] = useState<{ id: string; fate?: PackageFate; error?: string } | null>(null);
  const [fateAttempt, setFateAttempt] = useState(0);
  // Whether the list has answered once this session: the receipt is asked after that, and not
  // again on every refresh the tab's visibility triggers.
  const [listAnswered, setListAnswered] = useState(false);
  const reloadedFor = useRef<string | null>(null);
  // MINE AND THE TEAM'S, NEVER INTERLEAVED (TEAMS_PLAN §6, mockup `teams-home.html`). A production
  // somebody shared with you through a team must be findable at a glance, and one mixed into your
  // own list by date is not - so team productions get their own band per team, after yours.
  const personal = productions.filter((p) => !p.teamId);
  const teamProductions = productions.filter((p) => p.teamId);
  // The bands exist once there is a team to show - never for a user in no team, whose only sight
  // of the word is the signed-in "Join a team" card (docs/TEAMS_PLAN.md §6, stage 4b).
  const showTeams = teamsAvailable && (teamState.teams.length > 0 || teamProductions.length > 0);
  const shown = limit ? personal.slice(0, limit) : personal;
  // Open the record this call MADE, never "the last one in the list": team productions are listed
  // after your own, so the last one is somebody's team production the moment you are in a team.
  // A write that did not land opens nothing (the app-level storage alert says why).
  const [duplicateError, setDuplicateError] = useState<string | null>(null);

  // PUBLISHED PRODUCTIONS TIDY (#2304, docs/CLOUD_PLAYOUT.md "Publication lifecycle"). The server
  // says which productions are published and when each output last reported; the newest operator
  // command comes from each one's log. Null until it answers, offline or signed out: the card then
  // reads the local record. Nothing here takes anything down by itself.
  const [published, setPublished] = useState<Map<string, PublishedRow> | null>(null);
  // When the server answered: the clock the last-use words and the mark are judged against.
  const [readAt, setReadAt] = useState(0);
  const [commands, setCommands] = useState<Record<string, string | null>>({});
  const [stopError, setStopError] = useState<{ id: string; message: string } | null>(null);
  /** The one production being asked about or stopped: no other can be until it ends. */
  const [stopping, setStopping] = useState<string | null>(null);
  /** What the press found, put to the person before anything stops (#5041). */
  const [stopAsk, setStopAsk] = useState<({ id: string } & StopQuestion) | null>(null);
  const [stopStep, setStopStep] = useState<string | null>(null);
  const publishedKey = productions.filter((p) => p.hostedSlug).map((p) => p.id).sort().join(',');
  const productionKey = productions.map((p) => p.id).sort().join(',');
  useEffect(() => {
    if (!backendConfigured || !user?.id) { setPublished(null); return; }
    let live = true;
    void (async () => {
      const rows = await publishedRows(productionKey ? productionKey.split(',') : []);
      if (!live) return;
      setPublished(rows);
      setReadAt(Date.now());
      if (!rows) return;
      const ids = [...rows.keys()];
      const found = await Promise.all(ids.map(async (id) => [id, await lastCommandAt(id)] as const));
      if (live) setCommands(Object.fromEntries(found));
    })();
    return () => { live = false; };
  }, [backendConfigured, user?.id, productionKey, publishedKey]);
  const isPublished = (r: Show) => (published ? published.has(r.id) : !!r.hostedSlug);
  const stopPublishingPress = (r: Show, agreed: Agreed | null = null) => {
    setStopError(null);
    // A yes keeps its question on screen, with what the stop is doing on its button.
    if (!agreed) setStopAsk(null);
    setStopStep(agreed ? 'Checking…' : null);
    setStopping(r.id);
    void (async () => {
      const outcome = await stopPublishing(r.id, { agreed, slug: r.hostedSlug, onStep: (at) => setStopStep(STOP_STEPS[at]) })
        .catch(() => ({ kind: 'failed' as const, message: 'Could not reach the server. Try again.' }));
      setStopStep(null);
      if (outcome.kind !== 'ask') setStopAsk(null);
      if (outcome.kind !== 'stopped') {
        setStopping(null);
        if (outcome.kind === 'ask') setStopAsk({ id: r.id, ...outcome });
        else setStopError({ id: r.id, message: outcome.message });
        return;
      }
      // The links stay on the server (migration 0040); this record stops claiming a publication.
      const { kept } = keptWrite(() => ({ shows: clearShowPublication(r.id), error: null }));
      setPublished((m) => { if (!m) return m; const next = new Map(m); next.delete(r.id); return next; });
      const failure = await kept;
      setStopping(null);
      const said = failure ?? outcome.note;
      if (said) setStopError({ id: r.id, message: said });
      onChanged();
    })();
  };

  /** Deletes on their way: each one's trash button waits, so a second press cannot start another. */
  const [deleting, setDeleting] = useState<ReadonlySet<string>>(new Set());
  // A DELETED PRODUCTION STOPS BEING PUBLISHED (docs/CLOUD_PLAYOUT.md, "Publication lifecycle"): five
  // of nineteen publications were of deleted productions, measured 2026-09-23. The publication goes
  // first, and the delete is refused while an output is open (#4405).
  const deletePress = (r: Show) => {
    const refuse = (message: string | null) => setDeleteErrors(({ [r.id]: _old, ...rest }) => (message ? { ...rest, [r.id]: message } : rest));
    setConfirmDelete(null);
    refuse(null);
    setDeleting((ids) => new Set(ids).add(r.id));
    const unpublish = () => unpublishForDelete(r.id, { published: isPublished(r) || !!r.hostedSlug, team: !!r.teamId });
    void (async () => {
      try {
        // A team production is deleted on the server - both planes, the team owner's call
        // (backend/teamProductions.ts) - never by a local tombstone.
        const error = r.teamId ? (await deleteTeamProduction(r, unpublish)).error : await unpublish();
        if (error) refuse(error);
        else if (!r.teamId) deletePersonal(r);
      } catch {
        refuse('Could not reach the server. Try again.');
      }
      setDeleting((ids) => { const left = new Set(ids); left.delete(r.id); return left; });
      onChanged();
    })();
  };
  const deletePersonal = (r: Show) => {
    deleteShow(r.id);
    // What this browser kept for its audience goes when the delete is final: now where
    // nothing syncs (no backend, or the signed-out workspace, which never syncs), else
    // when the tombstone is purged (audience/localAudience.ts). Only once the tombstone
    // has landed: a refused write rolls the production back, and this cannot be undone.
    // The flush claims no failure, so the storage dialog still reports one.
    void flushDurableStore().then(() => {
      const tombstone = loadAllShows().find((s) => s.id === r.id && s.deleted);
      if (!tombstone) return;
      // NoaCG Bridge need not keep the files this production read.
      void import('../../../control/fileHandles').then((f) => f.tidyBridgeFiles(r.id, new Set())).catch(() => undefined);
      void import('../../../control/cueBookMemory').then((m) => m.forgetBook(r.id)).catch(() => undefined);
      if (!isBackendConfigured() || libraryInUse() === null) return forgetKeptAudience([r.id]);
      noteProductionDeleted(r.id, tombstone.updatedAt);
    }).catch(() => undefined);
  };

  const creating = useRef(false);
  const create = async () => {
    if (creating.current) return;
    creating.current = true;
    const { show, kept } = keptWrite(() => createShowNamedChecked(newName));
    const error = await kept;
    creating.current = false;
    onChanged();
    if (error) {
      raiseStorageAlert({
        action: `Creating the production “${show.name}”`,
        error,
        outcome: `Nothing was added.${ifRoomHelps(' Free some room, then press Create again.')}`,
      });
      return;
    }
    onNewName('');
    onOpen(show);
  };

  /** The name as it is typed by the time the graphics are here; null once this section is gone. */
  const nameNow = useRef<string | null>(newName);
  useEffect(() => {
    nameNow.current = newName;
    return () => { nameNow.current = null; };
  }, [newName]);
  /** The starter show: the typed name, or one of its own. */
  const createStarter = async (starter: Parameters<typeof storeStarter>[1]): Promise<string | null> => {
    if (nameNow.current === null) return null;
    try {
      const show = await storeStarter(nameNow.current.trim() || 'My show', starter);
      trackEvent('activation', 'pack');
      onChanged();
      onNewName('');
      onOpen(show);
      return null;
    } catch (reason) {
      return reason instanceof Error ? reason.message : String(reason);
    }
  };

  // Load the waiting list when a session appears, and again whenever the tab comes back into
  // view: the usual moment is "the agent says it sent the package, I switch to the studio".
  useEffect(() => {
    if (!backendConfigured || !signedIn) {
      setWaiting([]);
      setWaitingError(null);
      setListAnswered(false);
      return;
    }
    let stale = false;
    const load = () => {
      setWaitingError(null);
      listWaitingPackages().then(
        (list) => {
          if (stale) return;
          setWaiting(list);
          setListAnswered(true);
        },
        (e: unknown) => {
          if (!stale) setWaitingError(e instanceof Error ? e.message : String(e));
        },
      );
    };
    reloadWaiting.current = load;
    load();
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stale = true;
      reloadWaiting.current = () => undefined;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [backendConfigured, signedIn]);

  // A link to a waiting package lands ON it: scrolled to, selected and focused.
  useEffect(() => {
    if (!focusWaits) return;
    focusRow.current?.scrollIntoView({ block: 'center' });
    focusRow.current?.focus({ preventScroll: true });
  }, [focusWaits]);

  // A linked package that is not waiting: ask its receipt, once the list has answered.
  useEffect(() => {
    if (!focusPackage || focusWaits || !signedIn || !backendConfigured) {
      setFate(null);
      return;
    }
    if (!listAnswered) return;
    let stale = false;
    waitingPackageFate(focusPackage).then(
      (f) => {
        if (stale) return;
        setFate({ id: focusPackage, fate: f });
        // Sent after the list was read: read it again (once) rather than say it is gone.
        if (f.state === 'pending_install' && reloadedFor.current !== focusPackage) {
          reloadedFor.current = focusPackage;
          reloadWaiting.current();
        }
      },
      (e: unknown) => {
        if (!stale) setFate({ id: focusPackage, error: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      stale = true;
    };
  }, [focusPackage, focusWaits, listAnswered, signedIn, backendConfigured, fateAttempt]);

  /**
   * Parse, validate and install one pack's text; land on the new production's page. A failure
   * is shown through `report`. `beforeOpen` runs once the production exists and before the page
   * changes - the waiting row's clean-up.
   */
  const importPackText = async (
    label: string,
    text: string,
    report: (message: string | null) => void = setPackNote,
    beforeOpen?: (show: Show) => Promise<void>,
    /** The tool that sent a waiting package: what its graphics' records name when the package
     *  carries no origin, so a later Install of the same graphics can say they may be there. */
    sentBy?: string,
  ) => {
    setPackBusy(label);
    report(null);
    try {
      const { pack, error } = parsePack(text);
      if (!pack) throw new Error(error ?? 'That file is not a NoaCG graphics pack.');
      if (sentBy) for (const g of pack.graphics) g.origin ??= { tool: sentBy };
      const show = await installPack(pack);
      trackEvent('activation', 'pack');
      await beforeOpen?.(show);
      onChanged();
      onOpen(show);
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
    } finally {
      setPackBusy(null);
    }
  };

  /** Install a waiting package: the same parse → validate → install as a file, then the row goes.
   *  `anyway` is the user's answer to the repeat warning; without it, an Install that would repeat
   *  an earlier delivery stops and says so first (graphicsPack.ts `installOverlap`). */
  const installWaiting = async (p: WaitingPackage, anyway?: string) => {
    // Busy from the first click, not from when the text arrives - a second click during the
    // fetch would otherwise install the package twice.
    setPackBusy(p.id);
    setWaitingRepeat(null);
    let text: string;
    try {
      text = anyway ?? (await waitingPackageText(p.id));
    } catch (error) {
      setWaitingNote(error instanceof Error ? error.message : String(error));
      setPackBusy(null);
      return;
    }
    if (anyway === undefined) {
      const { pack } = parsePack(text);
      const repeat = pack ? installOverlap(pack) : null;
      if (repeat && (repeat.production || repeat.unidentified.length)) {
        setWaitingRepeat({ id: p.id, text, ...repeat });
        setPackBusy(null);
        return;
      }
    }
    await importPackText(p.id, text, setWaitingNote, async (show) => {
      // The production exists now; settling records it on the package's receipt, so its link
      // answers "installed" from here on. A failed settle leaves the row and says so - never
      // worth failing an install that already happened.
      const { error } = await settleWaitingPackage(p.id, show.id);
      if (error) setWaitingNote(`Installed, but the package could not be marked installed (${error}).`);
      else setWaiting((list) => list.filter((w) => w.id !== p.id));
    }, p.tool);
  };

  const dismissWaiting = async (p: WaitingPackage) => {
    setWaitingConfirm(null);
    const { error } = await settleWaitingPackage(p.id, null);
    if (error) setWaitingNote(error);
    else setWaiting((list) => list.filter((w) => w.id !== p.id));
  };

  /** Open the production an installed package became: the local record when this browser has it,
   *  else its page, which fetches it. */
  const openProductionById = (id: string) => {
    const show = productions.find((p) => p.id === id);
    if (show) onOpen(show);
    else useRouter.getState().navigate({ view: 'production', id });
  };

  /** What became of a linked package that is not waiting. */
  const fateNote = (() => {
    if (!fate || fate.id !== focusPackage) return null;
    if (fate.error) {
      return (
        <p className="status-bad">
          This package could not be checked ({fate.error}).{' '}
          <button className="link-inline" onClick={() => setFateAttempt((n) => n + 1)} data-testid="waiting-package-fate-retry">
            Retry
          </button>
        </p>
      );
    }
    switch (fate.fate?.state) {
      case 'installed': {
        const productionId = fate.fate.productionId;
        return (
          <p>
            This package is installed.{' '}
            {productionId && (
              <button className="link-inline" onClick={() => openProductionById(productionId)} data-testid="waiting-package-open-production">
                Open its production
              </button>
            )}
          </p>
        );
      }
      case 'dismissed':
        return <p>This package was dismissed without installing.</p>;
      case 'missing':
        return <p>This package is no longer waiting.</p>;
      case 'not_found':
        return <p>This package is not in the account you are signed in to{user?.email ? ` (${user.email})` : ''}.</p>;
      default:
        return null;
    }
  })();

  const importPackFile = async (file: File | undefined) => {
    if (!file) return;
    await importPackText(file.name, await file.text());
  };

  const nameEdits = useDeferredEdits((id, text, closing) => {
    const next = text.trim();
    const stored = productions.find((p) => p.id === id);
    if (!stored || !next || next === stored.name) return;
    // Closing, nothing here is left to say a refusal: the app's own notice says it.
    if (closing) return void renameShowChecked(id, next);
    const { kept } = keptWrite(() => renameShowChecked(id, next));
    void (async () => {
      const failure = await kept;
      if (failure) setRenameError({ id, message: failure });
      onChanged();
    })();
  }, { settle: false, teamKey: (id) => !!productions.find((p) => p.id === id)?.teamId });
  const closeRename = () => {
    nameEdits.flush();
    setRenaming(null);
  };

  /**
   * One production's card. A TEAM production (`teamId`) is the same card with three differences:
   * it wears the team's chip and "edited by", its overflow menu opens the team rather than the
   * share door, and only the team's owner is offered Delete (migration 0054, ruling 3) - a member
   * who pressed it would be refused by the database, which is a worse way to find out.
   */
  const productionCard = (r: Show) => {
    const team = r.teamId ? teamState.teams.find((t) => t.id === r.teamId) ?? null : null;
    const head: TeamProductionHead | undefined = teamState.heads[r.id];
    const canDelete = !r.teamId || (team !== null && team.ownerId === user?.id);
    const live = isPublished(r);
    const row = published?.get(r.id);
    const last = row ? lastUse({ outputSeenAt: row.outputSeenAt, lastCommandAt: commands[r.id], publishedAt: row.publishedAt ?? r.publishedAt }) : null;
    const useText = lastUseText(last, readAt);
    return (
    <div
      className={`prod-card${live ? ' live' : ''}${team ? ' team' : ''}`}
      key={r.id}
      data-testid={`production-row-${r.id}`}
      data-team={team?.id}
    >
      <div className="prod-card-head">
        {/* The NAME is the card's own door — reaching for "Open production" for every
            open was an acceptance-round papercut. */}
        {renaming === r.id ? (
          <input
            autoFocus
            value={nameEdits.text(r.id, r.name)}
            onChange={(e) => nameEdits.type(r.id, e.target.value)}
            onBlur={closeRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') closeRename();
              if (e.key === 'Escape') { nameEdits.type(r.id, r.name); closeRename(); }
            }}
            aria-label="Production name"
            data-testid="rename-production-input"
          />
        ) : (
          <button
            className="lib-name-link"
            onClick={() => onOpen(r)}
            title={`Open "${r.name}"`}
            data-testid="open-production-name"
          >
            <strong>{r.name}</strong>
          </button>
        )}
        <span className={`prod-badge${live ? ' live' : ''}`} data-testid="production-badge">
          {live ? 'Published' : 'Not published'}
        </span>
        <div className="spacer" />
        {!canDelete ? null : confirmDelete === r.id ? (
          <button
            className="destructive"
            onClick={() => deletePress(r)}
            title={
              team
                ? 'Delete this production for everyone in the team. Its links stop working if it is published.'
                : live
                ? 'Delete this production. It is published, so its output and people links stop working. Its graphics stay saved wherever else they live.'
                : 'Delete this production (its graphics stay saved wherever else they live)'
            }
            data-testid="production-delete-confirm"
          >
            {team ? 'Delete for the team?' : live ? 'Delete and unpublish?' : 'Delete?'}
          </button>
        ) : (
          <button onClick={() => setConfirmDelete(r.id)} disabled={deleting.has(r.id)} title="Delete this production" aria-label={`Delete ${r.name}`}>
            <IconTrash />
          </button>
        )}
        {/* The overflow menu exists only when it has something in it. Delete stays a
            visible button: it is this card's oldest action and moving it would relocate a
            control people already know for the sake of tidiness. */}
          <RowMenu
            label={`More actions for ${r.name}`}
            items={[
              { label: 'Rename', icon: <IconPencil />, testid: 'rename-production', onClick: () => { setRenameError(null); setRenaming(r.id); } },
              // STOP PUBLISHING (#2304): one press; the links come back on the next publish. Offered
              // where Delete is, once the server says the production is published.
              ...(row && canDelete && !stopping ? [{ label: 'Stop publishing', icon: <IconStop />, testid: 'stop-publishing', onClick: () => stopPublishingPress(r) }] : []),
              { label: 'Duplicate production', icon: <IconCopy />, testid: 'duplicate-production', onClick: () => { void (async () => {
                const result = keptWrite(() => duplicateShowChecked(r.id));
                const failure = await result.kept;
                if (failure || !result.show) { setDuplicateError(failure ?? 'Duplication failed.'); return; }
                onChanged();
                onOpen(result.show);
              })(); } },
              ...(teamsAvailable ? [team
                ? {
                    label: 'Team members & join code…',
                    icon: <IconUsers />,
                    onClick: () => openTeam(team.id),
                    testid: 'open-team',
                  }
                : {
                    label: 'Share with a team…',
                    icon: <IconUsers />,
                    onClick: () => openShare(r.id, r.name),
                    testid: 'share-with-team',
                  }] : []),
            ]}
          />
      </div>

      {/* WHOSE IT IS AND WHO TOUCHED IT LAST (TEAMS_PLAN §6): the team's chip and "edited
          by" from the server row, so a shared production never passes for one of yours. */}
      {team && (
        <p className="prod-card-team" data-testid="team-production-meta">
          <TeamChip name={team.name} />
          {head && (
            <span>
              edited by {teamMemberName(team.id, head.updatedBy, members)}, {editedWhen(head.updatedAt)}
            </span>
          )}
        </p>
      )}
      {deleteErrors[r.id] && <p className="status-bad" role="alert" data-testid="production-delete-error">{deleteErrors[r.id]}</p>}
      {renameError?.id === r.id && <p className="status-bad" role="alert">{renameError.message}</p>}

      <ProductionStats show={r} onBrowse={onBrowseGraphics} />
      {live && useText && (
        <p className={`prod-card-use${isUnused(last, readAt) ? ' unused' : ''}`} data-testid="production-last-use">
          {useText}
        </p>
      )}
      {stopError?.id === r.id && <p className="status-bad" role="alert" data-testid="stop-publishing-error">{stopError.message}</p>}
      {stopAsk?.id === r.id && (
        <div className="prod-card-stop" role="alert" data-testid="stop-publishing-ask">
          <p>{stopAsk.message}</p>
          <StopAnswer ask={stopAsk} step={stopStep} onYes={() => stopPublishingPress(r, stopAsk.agree)} onKeep={() => setStopAsk(null)} testid="stop-publishing" />
        </div>
      )}

      {/* What is actually in it. Four is the strip's width, and the remainder is
          counted rather than dropped silently. */}
      {r.graphics.length > 0 && (
        <div className="prod-card-strip">
          {r.graphics.slice(0, 4).map((g) => (
            <GraphicThumb key={g.id} template={g.template} revision={`${g.id}:${g.savedAt}`} label={g.name} />
          ))}
          {r.graphics.length > 4 && (
            <span className="prod-card-more">+{r.graphics.length - 4}</span>
          )}
        </div>
      )}

      <div className="prod-card-actions">
        <button className="primary" onClick={() => onOpen(r)} data-testid="open-production">
          Open production
        </button>
        {r.outputSlug && (
          <button
            onClick={() => {
              void copyLink(destinationUrl(outputPageUrl(r.outputSlug!), r.outputSetup?.destinations.find(d => d.profile !== 'casparcg')?.id ?? r.outputSetup?.destinations[0]?.id)!).then((ok) => {
                if (!ok) return;
                setCopiedLink(r.id);
                setTimeout(() => setCopiedLink((c) => (c === r.id ? null : c)), 2000);
              });
            }}
            title="Copy the browser-output URL (the one your playout client loads)"
            data-testid="copy-production-output"
          >
            {copiedLink === r.id ? 'Link copied' : <><IconLink /> Output URL</>}
          </button>
        )}
        <button
          onClick={() => setExportShow(r)}
          disabled={r.graphics.length === 0}
          title="Export every graphic of this production: OGraf, CasparCG, SPX, OBS/vMix overlay, H2R, LiveOS"
          aria-label={`Export ${r.name}`}
          data-testid="export-production-row"
        >
          <IconDownload />
        </button>
      </div>
    </div>
    );
  };

  return (
    <>
      {duplicateError && <p className="status-bad" role="alert">{duplicateError}</p>}
      {heading && <h2><IconTv size={18} /> Productions</h2>}
      <NearlyFull of="spx-gfx-shows" />
      {/* A package link while signed out: the package is in an account, so sign in, in place. */}
      {focusPackage && needsSignIn && (
        <SignInPrompt feature="Sign in to see this package" reason="It is waiting in the account your agent saved it to." />
      )}
      {waitingError !== null && (
        <div className="pack-waiting" role="alert" data-testid="waiting-packages-error">
          <p className="status-bad">Waiting packages could not be loaded ({waitingError}).</p>
          <div>
            <button onClick={() => reloadWaiting.current()} data-testid="waiting-packages-retry">Retry</button>
          </div>
        </div>
      )}
      {fateNote && (
        <div className="pack-waiting" role="status" data-testid="waiting-package-fate" data-state={fate?.fate?.state ?? 'error'}>
          {fateNote}
        </div>
      )}
      {/* Packages a coding agent or a connected app sent - one row each, Install turns it into a production and
          opens its rundown. Shown on the Home dashboard too: arriving is news. */}
      {waiting.length > 0 && (
        <div className="pack-waiting" data-testid="waiting-packages">
          <strong>Waiting to install</strong>
          {waiting.map((p) => (
            <div
              className={`pack-waiting-row${p.id === focusPackage ? ' selected' : ''}`}
              key={p.id}
              data-testid={`waiting-package-${p.id}`}
              aria-current={p.id === focusPackage ? 'true' : undefined}
              tabIndex={p.id === focusPackage ? -1 : undefined}
              ref={p.id === focusPackage ? focusRow : undefined}
            >
              <div className="lib-info">
                <strong>{p.name}</strong>
                <span className="muted">
                  {p.graphicCount} graphic{p.graphicCount === 1 ? '' : 's'} ·{' '}
                  {/* A chat client's connector is a "connected app", as Settings lists it. */}
                  {p.tool === 'noacg-connector' ? 'sent from a connected app' : 'sent from your coding agent'} ·{' '}
                  {new Date(p.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                </span>
                {p.description && <span className="muted">{p.description}</span>}
                {waitingRepeat?.id === p.id && (
                  <span className="status-warn" role="status" data-testid="waiting-package-repeat">
                    {waitingRepeat.production ? (
                      <>
                        Already delivered as “{waitingRepeat.production.name}”.{' '}
                        <button className="link-inline" onClick={() => onOpen(waitingRepeat.production!)} data-testid="waiting-package-repeat-open">
                          Open it
                        </button>
                        , or install a second production.
                      </>
                    ) : (
                      <>
                        {waitingRepeat.unidentified.map((n) => `“${n}”`).join(', ')} may already be in your library.
                        Installing adds {waitingRepeat.unidentified.length === 1 ? 'another copy' : 'another copy of each'}.
                      </>
                    )}
                  </span>
                )}
              </div>
              {waitingRepeat?.id === p.id ? (
                <>
                  <button disabled={packBusy !== null} onClick={() => setWaitingRepeat(null)} data-testid="install-waiting-package-cancel">
                    Cancel
                  </button>
                  <button
                    className="primary"
                    disabled={packBusy !== null}
                    onClick={() => void installWaiting(p, waitingRepeat.text)}
                    data-testid="install-waiting-package-anyway"
                  >
                    Install anyway
                  </button>
                </>
              ) : (
                <button
                  className="primary"
                  disabled={packBusy !== null}
                  onClick={() => void installWaiting(p)}
                  data-testid="install-waiting-package"
                >
                  {packBusy === p.id ? 'Installing…' : 'Install'}
                </button>
              )}
              {waitingConfirm === p.id ? (
                <button
                  className="destructive"
                  onClick={() => void dismissWaiting(p)}
                  title="Remove this package without installing it"
                  data-testid="dismiss-waiting-package-confirm"
                >
                  Dismiss?
                </button>
              ) : (
                <button
                  disabled={packBusy !== null}
                  onClick={() => setWaitingConfirm(p.id)}
                  title="Dismiss this package"
                  aria-label={`Dismiss ${p.name}`}
                  data-testid="dismiss-waiting-package"
                >
                  <IconTrash />
                </button>
              )}
            </div>
          ))}
          {waitingNote && <p className="status-bad">{waitingNote}</p>}
        </div>
      )}
      {/* The band heading appears only beside a team band: a user in no team keeps the one list
          they always had, with no word added to it. */}
      {showTeams && (
        <h3 className="prod-band-head" data-testid="my-productions-head">
          My productions <span className="prod-band-count">{personal.length}</span>
        </h3>
      )}
      {personal.length === 0 && (
        <p className="hint" data-testid="no-productions">
          {showTeams ? 'None of your own yet.' : 'No productions yet.'}
        </p>
      )}
      {/* CARDS, not rows (re-design/handoff.md §5a). A production is the unit that airs — it
          has a state, a size, and a set of graphics — and a one-line row could show none of
          that. The card leads with its name and whether it is published, then what is in it,
          then a strip of the graphics themselves, then the ways to open and take it away. */}
      <div className="prod-grid">
        {shown.map(productionCard)}
        {/* The way to make one, as the grid's last card — the reference's dashed slot. A
            create row above the list read as a stray form; here it is one of the choices. */}
        <div className="prod-card prod-card-new">
          <strong>New production</strong>
          <div className="spacer" />
          <input
            value={newName}
            placeholder="Production name…"
            onChange={(e) => onNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && newName.trim()) void create(); }}
            data-testid="new-production-name"
          />
          <button
            className="primary"
            disabled={!newName.trim()}
            onClick={() => void create()}
            data-testid="new-production"
          >
            ＋ Create
          </button>
          <StarterButton testid="new-starter" onReady={createStarter} />
        </div>
        {/* THE JOIN DOOR, beside the make-one slot and in the dashboard too: the person holding a
            join code is usually a brand-new account with nothing else on this page. Signed in
            only - offline and signed out it does not exist (components/teams/JoinTeamCard.tsx). */}
        {teamsAvailable && <JoinTeamCard />}
        {/* The pack door — where a finished multi-graphic package made OUTSIDE the studio
            arrives: `noacg pack` (the CLI's production file) or a production exported as a
            graphics pack. It installs as a ready production (src/packs/graphicsPack.ts).
            NoaCG's own templates never list here - everything the studio provides comes
            through the template wizard. Dashboard mode hides it; the full section is where a
            production is set up. */}
        {!limit && (
          <div className="prod-card prod-card-new prod-card-import" data-testid="import-pack-card">
            <strong>Import a package</strong>
            <input
              ref={packInput}
              type="file"
              accept=".json"
              style={{ display: 'none' }}
              onChange={(e) => { void importPackFile(e.target.files?.[0]); e.target.value = ''; }}
              data-testid="import-pack-file"
            />
            <button
              disabled={packBusy !== null}
              onClick={() => packInput.current?.click()}
              title="Import a .noacgpack.json made with the NoaCG CLI or exported from a production. It installs as a production, ready to operate."
            >
              <IconUpload /> Import a package file…
            </button>
            <p className="hint" data-testid="import-pack-adjust">Cue adjustments are not in a package.</p>
            {packNote && <p className="status-bad">{packNote}</p>}
          </div>
        )}
      </div>
      {showTeams && (
        <TeamBands
          teams={teamState.teams}
          members={teamState.members}
          loaded={teamState.loaded}
          loadError={teamState.loadError}
          productions={teamProductions}
          userId={user?.id}
          renderCard={productionCard}
          onOpenTeam={openTeam}
        />
      )}
      {exportShow && <ProductionExportDialog show={exportShow} onClose={() => setExportShow(null)} />}
    </>
  );
}
