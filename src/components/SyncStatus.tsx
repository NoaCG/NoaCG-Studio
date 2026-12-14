import { useCallback, useEffect, useRef, useState } from 'react';
import { isBackendConfigured } from '../backend/config';
import { getSyncState, onSyncState, startAutoSync, syncNow, type SyncState } from '../backend/syncController';
import { flushTeamProduction, refreshTeams } from '../backend/teamProductions';
import { canAuthorAccount, libraryInUse } from '../model/durableStore';
import { useAuthUi } from './auth/authUi';
import { useAuthState } from './auth/useAuthState';
import { NOT_SYNCED_AFTER_MS, readSync, type TeamSave } from './syncReading';
import { useAccountAuthoring } from './AccountAuthoringGate';
import LibMenu from './home/LibMenu';
import { ASKED_KEY, asksSignInAtOpen } from './home/signInAtOpen';

const isOffline = () => typeof navigator !== 'undefined' && !navigator.onLine;

/**
 * The cloud-sync chip in every top bar (Home, the editor, the video shell, a production's header).
 * Renders nothing in an offline build. When a backend is configured it starts auto-sync and shows
 * one word with a dot: Synced (green), Syncing (grey, quiet), Not synced (amber: a save older than
 * a minute, a failed write or an expired session), Local (a device-only workspace). Its width is
 * fixed, so a change of word never moves the header. A press opens the details with the one action
 * that helps, which amber never disables. A team production passes `team` and reads its own save
 * the same way (playout-workflow-simplification AC-12). A save failure also raises
 * AccountSaveNotice, so the chip is never the only place a failure shows. The details also say
 * where the work went and whose it is (#2129): the editor and the production header carry no
 * account control, so this panel is where an operator on another machine checks both. The words
 * live in syncReading.ts. `askOnOpen` (an empty personal production) lets the panel open by
 * itself once on this device for a signed-out visitor (home/signInAtOpen.ts, #2128).
 */
export default function SyncStatus({ team, askOnOpen = false, bring }: {
  team?: TeamSave;
  askOnOpen?: boolean;
  /** "Sign in and bring this production" in place of a plain Sign in (home/bringOnSignIn.ts, #2948):
   *  given by a signed-out production that holds work. */
  bring?: () => Promise<void>;
} = {}) {
  const [state, setState] = useState(getSyncState);
  const { user, status: authStatus } = useAuthState();
  const authoring = useAccountAuthoring();
  const personalLibrary = !team && !!libraryInUse();
  // The library can reopen before the new pass supersedes the expired session's phase.
  const resumed = personalLibrary && authoring && state.phase === 'offline';
  const displayed: SyncState = resumed
    ? { phase: 'syncing', firstPass: true, unconfirmedSince: state.unconfirmedSince }
    : state;
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [teamSince, setTeamSince] = useState<number | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  /** The bring is preparing the production before the sign-in opens. */
  const [bringBusy, setBringBusy] = useState(false);

  useEffect(() => {
    if (!isBackendConfigured()) return;
    startAutoSync();
    return onSyncState(setState);
  }, []);
  // A team save's age runs from the first change no save has confirmed, so a retry after a failure
  // does not go back to quiet for another minute.
  const teamSaving = team?.saving;
  useEffect(() => {
    setTeamSince((since) => (teamSaving ? since ?? Date.now() : null));
  }, [teamSaving]);
  // Wake once, at the minute mark, while something is in flight: the word changes then by itself.
  const waiting = (team && isOffline()) || displayed.phase === 'pending' || displayed.phase === 'syncing';
  const since = team && teamSaving === 'pending'
    ? teamSince
    : waiting ? displayed.unconfirmedSince ?? null : null;
  useEffect(() => {
    if (since === null) return;
    const wait = since + NOT_SYNCED_AFTER_MS - Date.now();
    if (wait <= 0) return setNow(Date.now());
    const timer = window.setTimeout(() => setNow(Date.now()), wait + 50);
    return () => window.clearTimeout(timer);
  }, [since]);

  // `now` moves at the minute mark (the effect above), which is the only moment the word can change
  // with no new state behind it.
  const context = { now, offline: isOffline(), library: libraryInUse(), user };
  const { tone, summary, detail, action, account } = team
    ? readSync(state, context, { save: team, since: teamSince })
    : readSync(displayed, context);

  const deviceOnly = tone === 'local' && action === 'sign-in';
  const personal = !team;
  useEffect(() => {
    if (!isBackendConfigured()) return;
    let asked = true;
    try { asked = localStorage.getItem(ASKED_KEY) !== null; } catch { /* unreadable: never ask */ }
    if (!asksSignInAtOpen({ authStatus, deviceOnly, emptyPersonal: askOnOpen && personal, offline: isOffline(), asked })) return;
    try { localStorage.setItem(ASKED_KEY, '1'); } catch { return; }
    setOpen(true);
  }, [askOnOpen, personal, authStatus, deviceOnly]);

  // Unconfigured builds stay offline. Configured anonymous work is explicitly local.
  if (!isBackendConfigured()) return null;
  // The chip's one word: the summary, except a device-only workspace, which says Local.
  const word = tone === 'local' ? 'Local' : summary;
  const act = () => {
    if (action === 'sync' && !team && libraryInUse() && !canAuthorAccount()) return;
    // The bring prepares the production first: the panel stays, its button busy, until the sign-in opens.
    if (action === 'sign-in' && bring) {
      setBringBusy(true);
      void bring().finally(() => { setBringBusy(false); close(); });
      return;
    }
    setOpen(false);
    if (action === 'resume') useAuthUi.getState().openSignIn('Sign in to resume account editing. Pending work is preserved.', 'resume');
    else if (action === 'sign-in') useAuthUi.getState().openSignIn();
    else {
      // The panel holding the focused button is about to unmount: hand focus back to the trigger.
      trigger.current?.focus();
      if (team) void flushTeamProduction(team.productionId).then(() => refreshTeams());
      else void syncNow();
    }
  };
  const busy = team ? teamSaving === 'pending' : state.phase === 'syncing';
  const retryUnavailable = action === 'sync' && personalLibrary && !authoring;

  return (
    <div className="lib-menu-host" onKeyDown={(event) => {
      // LibMenu closes on the document. Claim its Escape before the editor can pause playback.
      if (open && event.key === 'Escape' && !document.querySelector('[aria-modal="true"]')) {
        event.preventDefault();
        trigger.current?.focus();
      }
    }}>
      <button
        ref={trigger}
        className={`sync-status sync-${team ? (tone === 'ok' ? 'synced' : teamSaving ?? 'failed') : displayed.phase}`}
        data-tone={tone}
        aria-label={`Sync: ${summary}`}
        aria-expanded={open}
        title={account ? `${detail}
${account}` : detail}
        onClick={() => setOpen((o) => !o)}
        data-testid="sync-status"
      >
        <span className="sync-dot" data-tone={tone} aria-hidden="true" />
        {word}
      </button>
      <LibMenu open={open} onClose={close} className="sync-panel" role="group" testid="sync-panel">
        <strong className="sync-panel-summary">
          <span className="sync-dot" data-tone={tone} aria-hidden="true" />
          {summary}
        </strong>
        <p className="hint" data-testid="sync-detail">{detail}</p>
        {account && <p className="hint sync-panel-account" data-testid="sync-account">{account}</p>}
        <button className="sync-panel-action" onClick={act} disabled={retryUnavailable || bringBusy || (busy && tone !== 'warn')} data-testid="sync-action">
          {action === 'sync' ? 'Sync now' : bring && action === 'sign-in' ? 'Sign in and bring this production' : 'Sign in'}
        </button>
      </LibMenu>
    </div>
  );
}
