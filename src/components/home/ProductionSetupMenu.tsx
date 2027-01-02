import { useState } from 'react';
import LibMenu from './LibMenu';
import { routeHash } from '../../app/router';
import { practised } from '../../model/practicePage';
import { IconDownload, IconLink, IconPlay, IconSliders, IconUsers } from '../icons';
import { panelTone, panelToneWords, type PanelAnswerState } from '../control/PanelControl';

/** Where a view opens: in a browser tab of its own, and in a practice in the practice itself, since a second
 *  tab would be another practice with a memory of its own. */
export const VIEW_TARGET = practised === null ? { target: '_blank', rel: 'noopener' } : {};

/**
 * THE SETUP MENU at the right of the production page's header (docs/PLAYOUT_DASHBOARD.md §2,
 * owner 2026-10-03: "share, panel, export, at least could be under its own settings tab"). A
 * menu, not a tab, so the monitors never leave the screen to reach it.
 *
 * It holds the doors an operator opens before a show and not during one: Share, the Stream Deck
 * panel, Playout settings, Export, and the two views, Data and Messages, listed here always so
 * their door never moves (the switcher lists them only once the production uses them). What is pressed
 * live stays in the header: ■ All out and the playout status. What must be SEEN live without
 * opening anything (a panel answering, a team production's save state) is a small status beside
 * this button, drawn by the page.
 *
 * Every item keeps the test id and the accessible name its header button had, so a door moved
 * here is still found by the same name.
 */
export function ProductionSetupMenu({
  showId,
  onShare,
  team,
  panel,
  onPanel,
  practice,
  onLinks,
  onLook,
  dashboard,
  onDashboard,
  onAgents,
  onPlayoutSettings,
  onView,
  onKeys,
  onNormalize,
  onExport,
  tour,
}: {
  showId: string;
  /** The team door for a personal production, signed in; absent offline and on a team's. */
  onShare?: () => void;
  team?: { name: string; detail?: string; open: () => void };
  panel: PanelAnswerState;
  onPanel?: () => void;
  practice?: { label: string; start: () => void };
  /** The presenter and audience links (home/ProductionLinks.tsx). Absent in a build
   *  that cannot publish, where there are no links to show. */
  onLinks?: () => void;
  /** The production look (home/ProductionLook.tsx), a panel beside the rundown. */
  onLook?: () => void;
  /** Whether the production has the dashboard, and adding it or turning it off for everybody who works on it.
   *  `onDashboard` is absent where the production cannot be edited. */
  dashboard: boolean;
  onDashboard?: (on: boolean) => void;
  /** What agents have pressed in this production (home/AgentBar.tsx). Absent signed out. */
  onAgents?: () => void;
  /** Absent while no playout system is on (#2302). */
  onPlayoutSettings?: () => void;
  /** How this page looks here (home/ViewSettingsDialog.tsx). */
  onView: () => void;
  /** Every key of this page (home/KeysDialog.tsx). Absent where no keys are. */
  onKeys?: () => void;
  /** Normalize every clip and audio cue to the production's loudness target
   *  (home/NormalizeAllDialog.tsx). Absent while CasparCG is off for the production. */
  onNormalize?: () => void;
  onExport: () => void;
  /** The first-time tour again (home/FirstTour.tsx), and why not now. */
  tour?: { blocked: string | null; start: () => void };
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const pick = (run: () => void) => () => {
    close();
    run();
  };
  const tone = panelTone(panel);
  const words = panelToneWords(tone, panel.holder);
  const view = (sub: 'data' | 'audience' | 'host', label: string, testId: string, title: string) => (
    // A real link into the view's own browser tab, as the switcher's are: Playout stays on screen
    // here, and middle-click works.
    <a
      role="menuitem"
      href={routeHash({ view: 'production', id: showId, sub })}
      {...VIEW_TARGET}
      title={title}
      onClick={close}
      data-testid={testId}
    >
      {label}
    </a>
  );
  return (
    <span className="lib-menu-host pd-setup-host">
      <button
        className="pd-setup"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        data-testid="production-setup"
      >
        <span className="pd-setup-label">Setup</span> <span className="pd-setup-caret" aria-hidden="true">▾</span>
      </button>
      <LibMenu open={open} onClose={close} testid="production-setup-menu" className="pd-setup-menu">
        {team && <button role="menuitem" onClick={pick(team.open)} title={team.detail} aria-label={`Team ${team.name}`} data-testid="production-team"><IconUsers /> {team.name}<span className="pd-setup-note">Team</span></button>}
        {onShare && (
          <button
            role="menuitem"
            onClick={pick(onShare)}
            title="Share with a team"
            aria-label="Share"
            data-testid="share-with-team"
          >
            <IconUsers /> Share…
          </button>
        )}
        {onLinks && (
          <button role="menuitem" onClick={pick(onLinks)} data-testid="setup-links">
            <IconLink /> Links…
          </button>
        )}
        {practice && (
          <button role="menuitem" onClick={pick(practice.start)} data-testid="setup-practice">
            <IconPlay /> {practice.label}
          </button>
        )}
        {onPanel && <button
          role="menuitem"
          className={`pd-target-${tone}`}
          onClick={pick(onPanel)}
          aria-label={`Hardware panels (${words})`}
          data-testid="panel-open"
          data-state={tone}
        >
          <span className="pd-target-dot" aria-hidden="true" />
          Stream Deck panel…
          <span className="pd-setup-note">{words}</span>
        </button>}
        {onAgents && (
          <button role="menuitem" onClick={pick(onAgents)} data-testid="setup-agents">
            <IconSliders /> Agents…
          </button>
        )}
        {onLook && (
          <button role="menuitem" onClick={pick(onLook)} data-testid="setup-look">
            <IconSliders /> Look…
          </button>
        )}
        {onPlayoutSettings && (
          <button
            role="menuitem"
            onClick={pick(onPlayoutSettings)}
            data-testid="setup-playout-settings"
          >
            <IconSliders /> Playout settings…
          </button>
        )}
        {onDashboard && (
          <button
            role="menuitem"
            onClick={pick(() => onDashboard(!dashboard))}
            title="Pages of buttons to run the show from, beside the rundown"
            data-testid="setup-dashboard"
          >
            <IconSliders /> {dashboard ? 'Turn off the dashboard' : 'Add a dashboard'}
          </button>
        )}
        <button role="menuitem" onClick={pick(onView)} data-testid="setup-view">
          <IconSliders /> View settings…
        </button>
        {onKeys && (
          <button role="menuitem" onClick={pick(onKeys)} data-testid="setup-keys">
            <IconSliders /> Keyboard shortcuts…
          </button>
        )}
        {onNormalize && (
          <button role="menuitem" onClick={pick(onNormalize)} data-testid="setup-normalize">
            <IconSliders /> Normalize audio…
          </button>
        )}
        <button
          role="menuitem"
          onClick={pick(onExport)}
          aria-label="Export…"
          data-testid="export-production"
        >
          <IconDownload /> Export…
        </button>
        <div className="pd-setup-sep" role="separator" />
        {view('data', 'Data…', 'setup-data', 'Tables and live values your graphics can read')}
        {view('audience', 'Interaction…', 'setup-audience', 'Questions, phones, chat and pasted messages')}
        {view('host', 'Host…', 'setup-host', 'What the presenter\'s tablet shows, and a note to the host')}
        {tour && (
          <button role="menuitem" onClick={pick(tour.start)} disabled={!!tour.blocked} data-testid="setup-tour">
            <IconPlay /> Show me around{tour.blocked && <span className="pd-setup-note">{tour.blocked}</span>}
          </button>
        )}
      </LibMenu>
    </span>
  );
}
