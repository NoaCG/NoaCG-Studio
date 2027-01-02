import { useEffect, useRef, useState } from 'react';
import SyncStatus from '../SyncStatus';
import { routeHash, type ProductionSub } from '../../app/router';
import { useDeferredEdits } from './useDeferredEdits';
import { sceneGraphicNames } from '../../model/obsScenes';
import { allOutTitle } from '../../control/allOut';
import type { Show, ShowCue } from '../../model/shows';
import type { ControlFollowStatus } from '../../control/hostedControl';
import {
  useCueShortcutSet,
  usePlayoutVerbKeys,
  useRundownEditKeys,
  type PlayoutVerb,
  type VerbPress,
  type RundownEditKey,
} from '../playoutKeys';
import { ProductionSetupMenu, VIEW_TARGET } from './ProductionSetupMenu';
import type { DashboardState } from './useDashboard';
import { PanelBoundary } from '../PanelBoundary';
import FirstTour from './FirstTour';
import type { TourFacts } from './tourNotes';
import RailResizer, { useRailWidth } from './RailResizer';
import StudioNav from '../StudioNav';
import { IconTv } from '../icons';
import { panelChip, panelTone, type PanelAnswerState } from '../control/PanelControl';
import { useTeamsUi } from '../teams/teamsUi';
import { useTeamsAvailable } from '../teams/useTeamsAvailable';
import { useTeamState } from '../teams/useTeamState';
import { editedWhen } from '../teams/teamLabels';
import { cloudFailureWords } from '../../backend/supabase';
import { dismissTeamNote, teamMemberName, teamNoteText } from '../../backend/teamProductions';
import { useNamedMembers } from '../teams/useNamedMembers';
import { dismissMergeNote, onMergeNotes } from '../../backend/syncController';

/** One empty rundown, so a production without cues hands the shortcut hook a stable list. */
const NO_CUES: readonly ShowCue[] = [];

/** The shell: header + the two-column body, plus the keyboard verbs. Split out so the page body
 *  above reads as the surface it is rather than as chrome wrapped around a surface. */
export default function ProductionShell({
  show,
  status,
  data,
  liveLayers,
  follow,
  resolveWaiting,
  sub,
  onTab,
  onHome,
  onBack,
  onAllOut,
  allOutEnabled,
  allOutClearing = false,
  panel,
  onPanel,
  practice,
  panelDialog,
  onPlayoutSettings,
  onView,
  onKeys,
  tour,
  onNormalize,
  onLinks,
  onLook,
  onDashboard,
  onAgents,
  agentBar,
  views,
  onExport,
  onRename,
  onKey,
  onEditKey,
  dashboard,
  renders,
  bring,
  children,
}: {
  show: Show;
  /** The one playout status and its panel (home/PlayoutStatusControl.tsx), with its action slot. */
  status: React.ReactNode;
  /** The production's data sources at a glance, with their panel (home/SourcesLine DataIndicator). */
  data?: React.ReactNode;
  liveLayers: { layer: number }[];
  follow: ControlFollowStatus | null;
  /** The follow's resolve is failing and being retried - the server is not answering. */
  resolveWaiting?: boolean;
  sub: ProductionSub | null;
  /** Back to Playout IN THIS TAB. The workspaces are links now, never calls into here. */
  onTab: () => void;
  onHome: () => void;
  onBack: () => void;
  onAllOut: () => void;
  /** Whether anything is up to clear - the graphics on the log, or a server cue through the
   *  Bridge, which `liveLayers` does not count. */
  allOutEnabled?: boolean;
  /** An All out is on its way and not yet confirmed by the server's heads. */
  allOutClearing?: boolean;
  /** Whether this page answers a hardware panel (control/PanelControl.tsx), the door to its
   *  dialog, and the dialog while it is open. */
  panel: PanelAnswerState;
  /** Absent in a practice page, which no panel reaches. */
  onPanel?: () => void;
  /** The way into practice (home/PracticePage.tsx). Absent in a practice page. */
  practice?: { label: string; start: () => void };
  /** What the first-time tour needs to know (home/tourNotes.ts); absent where it has no place: a dock,
   *  the phone page, a practice. */
  tour?: Omit<TourFacts, 'onPlayout'>;
  panelDialog?: React.ReactNode;
  onPlayoutSettings?: () => void;
  /** Setup › View settings (home/ViewSettingsDialog.tsx). */
  onView: () => void;
  /** Setup › Keyboard shortcuts (home/KeysDialog.tsx). */
  onKeys?: () => void;
  /** Setup › Normalize audio (home/NormalizeAllDialog.tsx). */
  onNormalize?: () => void;
  onLinks?: () => void;
  /** Setup › Look (home/ProductionLook.tsx). */
  onLook?: () => void;
  /** Setup › Add a dashboard, or turn it off. */
  onDashboard?: (on: boolean) => void;
  /** Setup › Agents (home/AgentBar.tsx), for somebody signed in. */
  onAgents?: () => void;
  /** The line an agent asks and works on (home/AgentBar.tsx). */
  agentBar?: React.ReactNode;
  /** Which views the production uses, and how many audience submissions are waiting. */
  views: { data: boolean; audience: boolean; host: boolean; waiting: number };
  onExport: () => void;
  /** Rename the production. The page saves it; the header only edits the text. `closing` is a
   *  save made while the page goes away, which cannot wait for anything. */
  onRename?: (name: string, closing: boolean) => void;
  onKey: (key: PlayoutVerb, press?: VerbPress) => void;
  onEditKey: (key: RundownEditKey) => boolean;
  /** Rundown or pages of buttons (home/Dashboard.tsx). Absent: only the rundown. */
  dashboard?: DashboardState | null;
  /** The page's render count, for the spec that proves a clip's clock does not re-render it. */
  renders?: number;
  /** The sync chip's "Sign in and bring this production" (home/bringOnSignIn.ts), when offered. */
  bring?: () => Promise<void>;
  children: React.ReactNode;
}) {
  // Whether this production was empty when it opened (#2128): the account question belongs to the
  // opening, so emptying a production later never raises it over the work.
  const [opened, setOpened] = useState({ id: show.id, empty: show.graphics.length === 0 });
  if (opened.id !== show.id) setOpened({ id: show.id, empty: show.graphics.length === 0 });
  // The verb keys (docs/PLAYOUT_DASHBOARD.md §2) come from the SHARED keymap, so the hosted
  // control page cannot drift away from this one again — see components/playoutKeys.ts.
  //
  // ONLY WHILE PLAYOUT IS THE SURFACE ON SCREEN. This shell renders on Data and Messages too,
  // with the playout column hidden behind them, so bound-while-mounted meant SPACE ran Take
  // from a screen showing neither monitor. The hosted page has no workspaces and passes nothing.
  const shortcuts = useCueShortcutSet(show.cues ?? NO_CUES);
  usePlayoutVerbKeys(onKey, sub === null, shortcuts.bindings);
  useRundownEditKeys(onEditKey, sub === null, shortcuts.bindings);
  const teamsAvailable = useTeamsAvailable();
  const openShare = useTeamsUi((s) => s.openShare);
  const openTeam = useTeamsUi((s) => s.openTeam);
  const teamState = useTeamState();
  // A TEAM production says so in the header: its team's chip (the door to the team), who saved
  // it last, and whether this tab's own edit has reached the server yet (TEAMS_PLAN §6).
  const team = show.teamId ? teamState.teams.find((t) => t.id === show.teamId) ?? null : null;
  const head = teamState.heads[show.id];
  // This team's members by the username each chose, as Home names them (#3283); none off a team.
  const members = useNamedMembers(teamState.members.filter((m) => m.teamId === show.teamId));
  const saving = teamState.saving[show.id];
  const teamNote = teamNoteText(teamState.notes[show.id], members);
  // A personal production another device of this account saved meanwhile (backend/sync.ts, #2562).
  const [mergeNotes, setMergeNotes] = useState<Record<string, string>>({});
  useEffect(() => onMergeNotes(setMergeNotes), []);
  const note = teamNote ?? mergeNotes[show.id];
  const edited = team && head ? `edited by ${teamMemberName(team.id, head.updatedBy, members)}, ${editedWhen(head.updatedAt)}` : '';
  // THE RUNDOWN'S WIDTH (home/RailResizer): the grid's second column and the handle on its edge
  // both read `--pd-rail-w`, so the two can never disagree about where the divider is.
  const body = useRef<HTMLElement>(null);
  const rail = useRailWidth(body);
  // The views the switcher lists: the ones this production uses, and always the one on screen.
  const tabs = (['data', 'audience', 'host'] as const).filter((tab) => sub === tab || views[tab]);
  // The name box is one edit, saved when it is left, on Enter, or when the page goes away
  // (./useDeferredEdits). Escape puts the stored name back first, so the save finds nothing to do.
  const [renaming, setRenaming] = useState(false);
  const nameEdits = useDeferredEdits((_key, text, closing) => {
    const next = text.trim();
    if (next && next !== show.name) onRename?.(next, closing);
  }, { settle: false });
  const closeRename = () => {
    nameEdits.flush();
    setRenaming(false);
  };
  const [tourAsked, setTourAsked] = useState(0);
  const panelState = panelTone(panel);
  const chip = panelChip(panel);

  return (
    <div className="app playout-dashboard" data-testid="production-page" data-renders={renders}>
      <header className="pd-header">
        {/* THE STUDIO NAV (StudioNav): logo, Home, + New graphic, in the places every studio bar
            puts them (#765), so a hand that learned them on Home finds them here. The logo is the
            site root and Home always goes to the dashboard. + New graphic carries this production,
            so a graphic made from here joins the show you are standing in, and the width of the
            whole header lies between it and ■ All out: a hand reaching for the panic control must
            never land on navigation.
            BACK follows the nav: it returns to wherever you came from (the dashboard, the list,
            the graphic being made) and falls back to the list only when this page was opened
            cold. A labelled word, so it is never mistaken for Home (owner, 2026-09-23). */}
        <StudioNav
          homeTestid="production-home"
          onHome={onHome}
          newGraphic={{ productionId: show.id }}
        />
        <button className="pd-back" onClick={onBack} data-testid="production-back">
          ← Back
        </button>
        {/* The workspaces (docs/INTERACTIVE_PLAYOUT_PLAN.md D6): Playout is the operating
            surface, Data the production's own tables. One shared record underneath — a row
            typed on the Data tab is loadable into a cue the moment you switch back.

            THEY OPEN IN THEIR OWN BROWSER TAB, so Playout never leaves the screen. Owner,
            2026-08-21: "the buttons that we have and the side pages we have feel a bit
            dangerous to swap between. I think the playout should always be open." Data and
            Audience are AUTHORING surfaces, and authoring while the thing you are steering is
            off-screen is how a live mistake happens. (The Audience view is called Interaction now,
            docs/work-specs/interaction/spec.md; its route stays `audience`.)
            This needed the durable store's CROSS-TAB INVALIDATION first (model/durableStore.ts):
            two tabs on one production used to overwrite each other, so shipping this before that
            would have made the losing path the default rather than an unlucky one.
            They are real routes with real history, so these are real links - middle-click and
            Ctrl-click start working, which they never did as buttons. The one already open is a
            plain marker rather than a link to itself, and Playout stays a button because it
            returns IN THIS TAB, where the monitors already are.

            ONLY THE VIEWS THIS PRODUCTION USES (owner, 2026-10-03). A plain production has no
            switcher at all; Setup always lists Data and Interaction. The view you are standing
            on is always listed, so nothing disappears under the operator. Interaction carries the
            count of messages waiting in its inbox.

            THE TABS COME BEFORE THE NAME (#765): everything left of them has a fixed width (the
            nav, Back), so a long name, a name squeezed by a full header, or any status changing
            during a show never moves Playout from under an operator's hand. */}
        {tabs.length > 0 && (
          <nav className="pd-tabs" aria-label="Production workspaces">
            <button className={sub === null ? 'on' : undefined} onClick={onTab} data-testid="tab-playout">
              Playout
            </button>
            {tabs.map((tab) => {
              const label = tab === 'data' ? 'Data' : tab === 'host' ? 'Host' : 'Interaction';
              const count =
                tab === 'audience' && views.waiting > 0 ? (
                  <span className="pd-tab-count" title={`${views.waiting} waiting in the inbox`} data-testid="tab-audience-count">
                    {views.waiting > 99 ? '99+' : views.waiting}
                  </span>
                ) : null;
              return sub === tab ? (
                <span key={tab} className="on" aria-current="page" data-testid={`tab-${tab}`}>
                  {label}
                  {count}
                </span>
              ) : (
                <a
                  key={tab}
                  href={routeHash({ view: 'production', id: show.id, sub: tab })}
                  {...VIEW_TARGET}
                  data-testid={`tab-${tab}`}
                >
                  {label}
                  {count}
                </a>
              );
            })}
          </nav>
        )}
        {dashboard && (
          <div className="pd-views" role="group" aria-label="View">
            {(['rundown', 'dashboard'] as const).map((view) => (
              <button key={view} type="button" aria-pressed={view === dashboard.view} onClick={() => dashboard.change({ view })} data-testid={`view-${view}`}>
                {view === 'rundown' ? 'Rundown' : 'Dashboard'}
              </button>
            ))}
          </div>
        )}
        <h1 title={show.name}>
          <IconTv />{' '}
          {renaming ? (
            <input
              className="pd-name-input"
              autoFocus
              value={nameEdits.text('name', show.name)}
              onChange={(e) => nameEdits.type('name', e.target.value)}
              onBlur={closeRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') closeRename();
                if (e.key === 'Escape') { nameEdits.type('name', show.name); closeRename(); }
              }}
              aria-label="Production name"
              data-testid="production-name-input"
            />
          ) : onRename ? (
            <button
              className="pd-name pd-name-edit"
              onClick={() => setRenaming(true)}
              title="Rename this production"
              data-testid="production-name"
            >
              {show.name}
            </button>
          ) : (
            <span className="pd-name" data-testid="production-name">{show.name}</span>
          )}
        </h1>
        {/* THE ONE PLAYOUT STATUS, beside the production's name where its state has always been
            read (docs/work-specs/playout-workflow-simplification AC-1, AC-2): a colour and a
            short text, worst first, and a press opens the Playout panel. Its width is fixed, so a
            state that changes during a show never moves what is beside it, and the one action
            slot after it (Publish, Load or Publish changes) keeps its own width too. */}
        {status}
        {shortcuts.conflicts.length > 0 && <span role="status">Conflicting cue shortcuts disabled: {shortcuts.conflicts.join(', ')}</span>}
        <div className="spacer" />
        {/* THE LIVE STATUSES, then SETUP, then ■ All out (owner, 2026-10-03: "share, panel,
            export, at least could be under its own settings tab"). The header keeps what is
            pressed live, and the doors opened before a show live in the Setup menu
            (home/ProductionSetupMenu.tsx). What must be SEEN during a show shows here without
            opening anything: a team production's team and save state, and a panel this page
            answers. Each status sits LEFT of Setup and ■ All out because its width changes with
            its state and the cluster is right-aligned, so those two never move (owner,
            2026-10-01: operators build muscle memory).
            Team identity and its door live inside Setup, gated by useTeamsAvailable.
            The cloud chip stays visible: an operator must not miss a save that is late or failed. */}
        {/* NOT JOINED, AND ONLY THEN. A healthy production says nothing new here: the line
            appears when the log's channel has never joined, which is the state that used to
            be invisible. Commands do still arrive - the durable road polls every 30 s - so
            this says SLOW rather than broken, and it is deliberately not an error colour.
            Both sit right of the spacer with the other statuses that change width during a
            show, so they move neither the tabs nor Setup and ■ All out (#765). On a laptop the
            words end in an ellipsis before ■ All out is pushed off the screen; the tooltip says
            them whole. */}
        {/* THE SERVER IS NOT ANSWERING. The follow cannot start without the resolve, so this is
            said instead of nothing, and it goes away by itself when the server answers. */}
        {resolveWaiting ? (
          <span
            className="pd-mode pd-mode-idle pd-follow"
            data-testid="production-follow"
            title="The server is not answering. Retrying."
          >
            ○ server not answering, retrying
          </span>
        ) : follow && !follow.everJoined && (
          <span
            className="pd-mode pd-mode-idle pd-follow"
            data-testid="production-follow"
            title={`Live connection not joined (${follow.status || 'none'}). Commands arrive about every 30 s.`}
          >
            ○ not joined, polling
          </span>
        )}
        {/* One chip for both kinds of production (playout-workflow-simplification AC-12): a team
            production reads its own save, in the same words. */}
        {data}
        <SyncStatus
          team={show.teamId ? { productionId: show.id, name: team?.name, saving, note: teamNote, readError: teamState.loadError } : undefined}
          askOnOpen={opened.id === show.id && opened.empty && show.graphics.length === 0}
          bring={bring}
        />
        {/* WHO ANSWERS THE PANEL (panel lease L8), only with a panel paired or answering. Answering
            here, whether Companion is connected (panelChip: green only for "Companion connected"),
            and "Panel …" while taking it; both open its dialog as the Setup menu's item does. On
            another page, one quiet "Use panel here" that moves it, naming that page in its tooltip,
            so a laptop header keeps its room for the production's name. */}
        {panelState === 'held' ? (
          <button
            className="pd-panel-status pd-panel-status--held"
            onClick={panel.useHere}
            title={`${panel.holder} answers the Stream Deck panel. Press to answer it here.`}
            data-testid="panel-header-use-here"
          >
            Use panel here
          </button>
        ) : chip && (
          <button
            className={`pd-panel-status pd-panel-status--${chip.tone}`}
            onClick={onPanel}
            title={chip.title}
            data-testid="panel-header-status"
            data-state={panelState}
            data-health={chip.health}
          >
            {chip.words}
          </button>
        )}
        <ProductionSetupMenu
          showId={show.id}
          team={teamsAvailable && team ? { name: team.name, detail: `Shared with team “${team.name}”${edited ? ` · ${edited}` : ''}`, open: () => openTeam(team.id) } : undefined}
          onShare={teamsAvailable && !show.teamId ? () => openShare(show.id, show.name) : undefined}
          panel={panel}
          onPanel={onPanel}
          practice={practice}
          onPlayoutSettings={onPlayoutSettings}
          onView={onView}
          onKeys={sub === null ? onKeys : undefined}
          onNormalize={onNormalize}
          onLinks={onLinks}
          onLook={onLook}
          dashboard={!!show.dashboard}
          onDashboard={onDashboard}
          onAgents={onAgents}
          onExport={onExport}
          tour={tour && sub === null ? { blocked: tour.up ? 'When off air' : tour.unknown ? 'Checking what is on air' : null, start: () => setTourAsked((n) => n + 1) } : undefined}
        />
        {panelDialog}
        <button
          className="pd-allout"
          disabled={!(allOutEnabled ?? liveLayers.length > 0)}
          onClick={onAllOut}
          title={allOutTitle(sceneGraphicNames(show).size > 0)}
          data-testid="verb-out-all"
          data-clearing={allOutClearing ? 'true' : undefined}
        >
          {allOutClearing ? 'Clearing…' : '■ All out'}
        </button>
        {/* A teammate's save changed this production under the operator, or a save failed. Said
            once, in words, and dismissable - never silent (TEAMS_PLAN §3). It lies over the header, left
            of Setup and ■ All out: it comes while somebody presses, so it moves no button (#5380). */}
        {note && (
          <div className="pd-team-note pd-save-note" role="status" data-testid="production-team-note">
            <span title={cloudFailureWords(note)}>{cloudFailureWords(note)}</span>
            <button onClick={() => (teamNote ? dismissTeamNote(show.id) : dismissMergeNote(show.id))}>OK</button>
          </div>
        )}
      </header>
      {agentBar}
      {tour && (
        <PanelBoundary name="first-tour" silent resetKey={tourAsked}>
          <FirstTour asked={tourAsked} facts={{ ...tour, onPlayout: sub === null, cues: show.cues?.length ?? 0, team: !!show.teamId }} />
        </PanelBoundary>
      )}
      <main
        className="pd-body"
        data-view={dashboard?.view === 'dashboard' ? 'dashboard' : undefined}
        // Arrange and the cue's text stand over the rundown's column, so it is there while they are.
        data-folded={(dashboard?.view === 'dashboard' && dashboard.folded && !dashboard.side) || undefined}
        data-side={dashboard?.view === 'dashboard' && dashboard.side ? (dashboard.side === 'arrange-cue' ? 'cue' : dashboard.side) : undefined}
        ref={body} style={{ '--pd-rail-w': `${rail.width}px` } as React.CSSProperties}
      >
        {children}
        {/* Only beside the playout surface: Data and Audience take the whole body and have no
            rundown to resize. The phone hides it, where the rundown is a row of the one column. */}
        {sub === null && <RailResizer {...rail} />}
      </main>
    </div>
  );
}
