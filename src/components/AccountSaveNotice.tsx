import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isSigningOut } from '../backend/auth';
import { isBackendConfigured } from '../backend/config';
import { onSyncState, syncNow, type SyncPhase } from '../backend/syncController';
import { getTeamState, subscribeTeamState, refreshTeams } from '../backend/teamProductions';
import { canAuthorAccount, libraryInUse } from '../model/durableStore';
import { exportPendingTeamWork } from '../model/teamOutbox';
import { useAuthUi } from './auth/authUi';

/** Cloud saving is separate from the readiness of a running output. `signInOnly`: say it only when the
 *  account needs a new sign-in, not when a save has failed. */
export default function AccountSaveNotice({ signInOnly = false }: { signInOnly?: boolean }) {
  const [account, setAccount] = useState(() => ({ owner: libraryInUse(), paused: !canAuthorAccount(), failed: false }));
  const [teams, setTeams] = useState(getTeamState);
  const notice = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!isBackendConfigured()) return;
    let failedOwner: string | null = null;
    const update = (phase?: SyncPhase) => {
      const owner = libraryInUse();
      const paused = !canAuthorAccount();
      // A retry can still owe confirmation. The authoring gate closes on expiry and before
      // switching libraries. Reopening it must not replay the old session's last error.
      if (!owner || paused || phase === 'synced' || phase === 'offline') failedOwner = null;
      else if (phase === 'error') failedOwner = owner;
      setAccount({ owner, paused, failed: !!owner && owner === failedOwner });
    };
    const authoringChanged = () => update();
    const stopSync = onSyncState(({ phase }) => update(phase));
    window.addEventListener('noacg-account-authoring', authoringChanged);
    return () => {
      stopSync();
      window.removeEventListener('noacg-account-authoring', authoringChanged);
    };
  }, []);
  useEffect(() => subscribeTeamState(() => setTeams(getTeamState())), []);
  const { owner, paused } = account;
  const pending = Object.keys(teams.saving).length > 0;
  // Ordinary saving belongs in the header. Keep recovery visible only when action is needed.
  const failed = account.failed || Object.values(teams.saving).includes('failed') || !!teams.loadError;
  // A Sign out the user pressed pauses the account until the page reloads; that is no recovery.
  const visible = isBackendConfigured() && !!owner && !isSigningOut() && (paused || (failed && !signInOnly));
  // Reserve the actual wrapped height, including the bottom margins. The notice stays outside
  // the authoring gate, so recovery remains reachable, without covering a wizard or consent key.
  useLayoutEffect(() => {
    const element = notice.current;
    if (!visible || !element) return;
    const reserve = () => document.documentElement.style.setProperty('--account-notice-height', `${Math.ceil(element.getBoundingClientRect().height) + 16}px`);
    reserve();
    const observer = new ResizeObserver(reserve);
    observer.observe(element);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty('--account-notice-height');
    };
  }, [visible]);
  if (!visible) return null;
  const label = paused ? 'Account editing paused. Sign in again. Pending work is preserved on this device.'
    : 'Not saved to cloud. Pending work stays on this device.';
  const recover = () => {
    if (!owner) return;
    const url = URL.createObjectURL(new Blob([exportPendingTeamWork(owner) ?? '{}'], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'noacg-pending-team-work.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <aside ref={notice} className="account-save-notice" role="status" data-testid="account-save-notice">
    <span>{label}</span>
    {owner && <button onClick={() => paused ? useAuthUi.getState().openSignIn('Sign in to resume account editing.', 'resume') : void Promise.all([syncNow(), refreshTeams()])}>{paused ? 'Sign in' : 'Retry cloud save'}</button>}
    {owner && (pending || teams.loadError) && <button onClick={recover}>Export pending team work</button>}
  </aside>;
}
