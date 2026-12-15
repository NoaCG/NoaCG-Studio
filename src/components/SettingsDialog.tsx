import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useEscapeToClose } from './teams/useEscapeToClose';
import { loadAiSettings, saveAiSettings } from '../ai/settings';
import { loadPrefs, savePrefs } from '../model/prefs';
import { EXPORT_TARGETS } from '../export/registry';
import { signOut, updatePassword } from '../backend/auth';
import { listAgentKeys, revokeAgentKey, type AgentKeySummary } from '../backend/agentAccess';
import { listConnectors, revokeConnector, type ConnectorSummary } from '../backend/connectorAccess';
import { useModalGate } from './spaceKey';
import { useAuthState } from './auth/useAuthState';
import { useAuthUi } from './auth/authUi';
import { ACCOUNT_IS_FOR, NO_ACCOUNT_NEEDED } from './auth/accountCopy';
import AiProviderSettings from './AiProviderSettings';
import PlayoutSettingsPanel from './PlayoutSettingsPanel';
import DefaultOutputPreference from './DefaultOutputPreference';
import {
  ANALYTICS_CONSENT_EVENT,
  analyticsBlockedByBrowser,
  analyticsConsent,
  setAnalyticsConsent,
  type AnalyticsConsent,
} from '../backend/events';
import { readImprovementConsent, setImprovementConsent, type ImprovementConsent } from '../backend/improvementConsent';

interface Props {
  onClose: () => void;
}

/**
 * Account/app settings (reached from the topbar account menu). Preferences are stored in
 * this browser; provider keys are held only by the server. Style defaults live where the
 * work happens so this dialog stays small on purpose.
 *
 * SHAPE (re-design/handoff.md §6, screen 6a): a fixed 820x620 sheet — section nav on the
 * left, one scrolling column of sections on the right. The nav JUMPS rather than switches:
 * every section stays mounted, which is what keeps a preference reachable by search, by
 * keyboard, and by a spec, and what stops the dialog resizing as sections change.
 */

/** The sections, in the order they are stacked. `id` doubles as the scroll anchor. */
const SECTIONS = [
  { id: 'account', nav: 'Account', caption: 'Account' },
  { id: 'ai', nav: 'AI', caption: 'AI' },
  { id: 'privacy', nav: 'Privacy', caption: 'Privacy' },
  { id: 'playout', nav: 'Playout', caption: 'Playout' },
  { id: 'workflow', nav: 'Workflow', caption: 'Workflow defaults' },
  { id: 'brand', nav: 'Brand & style', caption: 'Brand & style defaults' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

/**
 * The Account section (docs/GOALS_ARCHIVE.md "Student release" step 9): email display, password
 * change, sign out — the essentials a student needs without leaving Settings. Renders NOTHING
 * offline (no backend, zero auth UI — e2e/auth.spec.ts pins the posture) and a sign-in door
 * when signed out. Password change needs only the live session (Supabase updateUser); the
 * forgotten-password path is the SignInDialog's reset link instead.
 */
function AccountSection({ onClose }: { onClose: () => void }) {
  const { backendConfigured, status, user } = useAuthState();
  const openSignIn = useAuthUi((s) => s.openSignIn);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  // Offline builds grow zero auth UI; while the stored session is still being read, showing
  // "Not signed in" would be a wrong claim, so the section waits.
  if (!backendConfigured || status === 'loading') return null;

  if (status === 'signed-out') {
    return (
      <div data-testid="settings-account">
        <p className="hint">Not signed in. {ACCOUNT_IS_FOR} {NO_ACCOUNT_NEEDED}</p>
        <button className="primary" onClick={() => { onClose(); openSignIn(); }}>Sign in</button>
      </div>
    );
  }

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setNote('The two passwords do not match.');
      return;
    }
    setBusy(true);
    setNote(null);
    const { error } = await updatePassword(password);
    setBusy(false);
    setNote(error ?? '✓ Password changed.');
    if (!error) {
      setPassword('');
      setConfirm('');
    }
  };

  const initials = (user?.email ?? '?').slice(0, 2).toUpperCase();

  return (
    <div data-testid="settings-account">
      <div className="settings-identity">
        <span className="settings-avatar" aria-hidden="true">{initials}</span>
        <strong data-testid="account-email">{user?.email ?? 'Signed in'}</strong>
      </div>
      <form onSubmit={(e) => void changePassword(e)}>
        <label className="sr-label" htmlFor="account-new-pass">Change password</label>
        {/* One row, three cells: the two fields share the space and Save never wraps under
            them (handoff §6 — an input+button pair nests its own grid). */}
        <div className="dlg-pair dlg-pair--wide">
          <input
            id="account-new-pass"
            type="password"
            autoComplete="new-password"
            placeholder="New password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={6}
            data-testid="account-password"
          />
          <input
            type="password"
            autoComplete="new-password"
            placeholder="Repeat it"
            aria-label="Repeat the new password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
            minLength={6}
            data-testid="account-password-confirm"
          />
          <button type="submit" disabled={busy || !password} data-testid="account-password-save">Save</button>
        </div>
      </form>
      {note && <p className={note.startsWith('✓') ? 'status-ok' : 'status-bad'} data-testid="account-note">{note}</p>}
      <AgentAccessSection />
    </div>
  );
}

/**
 * "Agent access" - what may act on this account from outside the studio: the scoped keys a coding
 * agent's CLI holds (docs/AGENT_SAVE.md) and the chat clients connected by signing in
 * (docs/REMOTE_MCP_PLAN.md). Each row has a name, when it was made and last used, and the one
 * button that ends it. Nothing is created here; this list exists so the person can SEE what may
 * act for them and stop it. Signed-in only (the section it lives in renders nothing offline).
 */
function AgentAccessSection() {
  const [keys, setKeys] = useState<AgentKeySummary[] | null>(null);
  const [connectors, setConnectors] = useState<ConnectorSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const failed = (e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); };
    listAgentKeys()
      .then((list) => { if (live) setKeys(list); })
      .catch((e: unknown) => { if (live) setKeys([]); failed(e); });
    listConnectors()
      .then((list) => { if (live) setConnectors(list); })
      .catch((e: unknown) => { if (live) setConnectors([]); failed(e); });
    return () => { live = false; };
  }, []);

  const revoke = async (id: string, end: (id: string) => Promise<void>, drop: () => void) => {
    setBusyId(id);
    setError(null);
    try {
      await end(id);
      drop();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : 'never');
  const revokeButton = (id: string, onClick: () => void, testId: string) => (
    <button onClick={onClick} disabled={busyId === id} data-testid={testId}>
      {busyId === id ? 'Revoking…' : 'Revoke'}
    </button>
  );

  return (
    <div className="agent-keys" data-testid="agent-keys">
      <p className="dlg-caption">Agent access</p>
      <p className="hint">
        Keys a tool on your computer holds to save graphics into this library (<code>noacg login</code>),
        and apps you connected by signing in. None can control a production, use AI or delete anything.
      </p>
      {(keys === null || connectors === null) && <p className="hint">Loading…</p>}
      {keys && connectors && keys.length === 0 && connectors.length === 0 && (
        <p className="hint" data-testid="agent-keys-empty">No agent keys or connected apps. Run <code>noacg login</code> in a terminal to create a key.</p>
      )}
      {keys && connectors && keys.length + connectors.length > 0 && (
        <ul className="agent-keys-list">
          {connectors.map((c) => (
            <li key={c.id} className="agent-key-row" data-testid="connector-row">
              <span className="agent-key-name">{c.name || 'Connected app'}</span>
              <span className="hint agent-key-prefix">connected app</span>
              <span className="hint agent-key-meta">connected {when(c.createdAt)} · last used {when(c.lastUsedAt)}</span>
              {revokeButton(c.id, () => void revoke(c.id, revokeConnector, () => setConnectors((l) => (l ?? []).filter((x) => x.id !== c.id))), 'connector-revoke')}
            </li>
          ))}
          {keys.map((k) => (
            <li key={k.id} className="agent-key-row" data-testid="agent-key-row">
              <span className="agent-key-name">{k.name}</span>
              <code className="agent-key-prefix">{k.prefix}</code>
              <span className="hint agent-key-meta">created {when(k.createdAt)} · last used {when(k.lastUsedAt)}</span>
              {revokeButton(k.id, () => void revoke(k.id, revokeAgentKey, () => setKeys((l) => (l ?? []).filter((x) => x.id !== k.id))), 'agent-key-revoke')}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="status-bad" data-testid="agent-keys-error">{error}</p>}
    </div>
  );
}

/**
 * "Allow NoaCG to use my data to improve NoaCG" (#3436): an ACCOUNT setting, unlike analytics
 * above it, because an agent saves through the CLI and never through this browser. Off until the
 * person turns it on; every change is recorded on the server with its time (migration 0157).
 * Signed in only: signed out, offline or before the migration it renders nothing.
 */
function ImprovementConsentSetting() {
  const [consent, setConsent] = useState<ImprovementConsent | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    readImprovementConsent()
      .then((value) => { if (live) setConsent(value); })
      .catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, []);

  if (!consent) return error ? <p className="status-bad" data-testid="improve-error">{error}</p> : null;

  // The box follows the click at once and the state line says so only once the server has the
  // change; a refusal puts the box back.
  const change = async (allowed: boolean) => {
    const before = consent;
    setBusy(true);
    setError(null);
    setConsent({ ...before, allowed });
    try {
      setConsent(await setImprovementConsent(allowed));
    } catch (e) {
      setConsent(before);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <label className="dlg-check">
        <input
          type="checkbox"
          checked={consent.allowed}
          disabled={busy}
          onChange={(event) => void change(event.target.checked)}
          data-testid="improve-toggle"
        />
        <span className="dlg-check-text">
          <span className="dlg-check-title">Allow NoaCG to use my data to improve NoaCG</span>
          <span className="dlg-check-desc">
            When an AI agent saves a graphic for you, NoaCG keeps what you asked for with it, so
            people at NoaCG can review it and make agents better. Kept for 12 months.
          </span>
        </span>
      </label>
      <p className="dlg-hint" data-testid="improve-state">
        {busy
          ? 'Saving…'
          : consent.allowed && consent.changedAt
          ? `On since ${new Date(consent.changedAt).toLocaleDateString()}. Turn it off to stop and remove what was kept.`
          : 'Off. Nothing is kept.'}
      </p>
      {error && <p className="status-bad" data-testid="improve-error">{error}</p>}
    </>
  );
}

export default function SettingsDialog({ onClose }: Props) {
  useEscapeToClose(onClose);
  useModalGate();
  const pressedOnBackdrop = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const [ai, setAi] = useState(loadAiSettings);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [active, setActive] = useState<SectionId>('account');
  const [analytics, setAnalytics] = useState<AnalyticsConsent>(analyticsConsent);
  const { backendConfigured, status } = useAuthState();
  const signedIn = backendConfigured && status === 'signed-in';
  const browserBlocksAnalytics = analyticsBlockedByBrowser();

  useEffect(() => {
    const refresh = () => setAnalytics(analyticsConsent());
    window.addEventListener(ANALYTICS_CONSENT_EVENT, refresh);
    return () => window.removeEventListener(ANALYTICS_CONSENT_EVENT, refresh);
  }, []);

  const saveAi = (patch: Parameters<typeof saveAiSettings>[0]) => {
    saveAiSettings(patch);
    setAi(loadAiSettings());
  };
  const savePref = (patch: Parameters<typeof savePrefs>[0]) => {
    savePrefs(patch);
    setPrefs(loadPrefs());
  };

  // Which section the reader is in. Derived from the scroll position rather than from the
  // last nav click, so scrolling past a heading moves the mark the way the reader expects.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => {
      const line = el.scrollTop + el.offsetTop + 40;
      // Only sections that actually rendered are candidates — offline there is no Account
      // section, so falling back to SECTIONS[0] would mark a nav entry that is not there and
      // leave the real first entry unmarked.
      let current: SectionId | null = null;
      for (const section of SECTIONS) {
        const node = el.querySelector<HTMLElement>(`[data-section='${section.id}']`);
        if (!node) continue;
        if (current === null || node.offsetTop <= line) current = section.id;
      }
      if (current) setActive(current);
    };
    onScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  const jump = (id: SectionId) => {
    const el = scroller.current;
    const node = el?.querySelector<HTMLElement>(`[data-section='${id}']`);
    if (el && node) {
      el.scrollTo({ top: node.offsetTop - el.offsetTop, behavior: 'smooth' });
    }
    setActive(id);
  };

  // The Account section renders nothing offline, so its nav entry goes with it — a nav item
  // that jumps to an empty anchor is a broken control, not a disabled feature.
  const sections = SECTIONS.filter((s) =>
    !['account', 'privacy'].includes(s.id) || backendConfigured,
  );

  return (
    <div
      className="gallery-backdrop"
      onMouseDown={(event) => { pressedOnBackdrop.current = event.target === event.currentTarget; }}
      onClick={(event) => {
        if (event.target === event.currentTarget && pressedOnBackdrop.current) onClose();
        pressedOnBackdrop.current = false;
      }}
    >
      <div className="wz-modal settings-modal" role="dialog" aria-modal="true" aria-label="Settings" data-testid="settings">
        <div className="wz-header">
          <h2>Settings</h2>
          <p className="hint wz-header-sub">Device preferences stay in this browser. Your CasparCG default follows your account. Provider keys stay server-side.</p>
          <button className="gallery-close" onClick={onClose} title="Close">✕</button>
        </div>

        <div className="settings-body">
          <nav className="settings-nav" aria-label="Settings sections">
            {sections.map((section) => (
              <button
                key={section.id}
                className={active === section.id ? 'active' : ''}
                onClick={() => jump(section.id)}
                data-testid={`settings-nav-${section.id}`}
              >
                {section.nav}
              </button>
            ))}
            <div className="spacer" />
            {signedIn && (
              <button onClick={() => { void signOut(); onClose(); }} data-testid="account-sign-out">Sign out</button>
            )}
          </nav>

          <div className="settings-content" ref={scroller}>
            {backendConfigured && (
              <section data-section="account">
                <p className="dlg-caption">Account</p>
                <AccountSection onClose={onClose} />
              </section>
            )}

            <section data-section="ai">
              <p className="dlg-caption">AI</p>
              <AiProviderSettings settings={ai} onChange={saveAi} />
            </section>

            {backendConfigured && (
              <section data-section="privacy">
                <p className="dlg-caption">Privacy</p>
                <label className="dlg-check">
                  <input
                    type="checkbox"
                    checked={analytics === 'accepted' && !browserBlocksAnalytics}
                    disabled={browserBlocksAnalytics}
                    onChange={(event) => setAnalyticsConsent(event.target.checked)}
                    data-testid="analytics-toggle"
                  />
                  <span className="dlg-check-text">
                    <span className="dlg-check-title">Share product-improvement analytics</span>
                    <span className="dlg-check-desc">
                      Sends only visit, return, signup, creation, and export milestones with a
                      random browser identifier. No project content, prompts, advertising, campaign
                      parameters, or referring sites. Rows are removed after 90 days.
                    </span>
                  </span>
                </label>
                <p className="dlg-hint">
                  {browserBlocksAnalytics
                    ? 'Your browser privacy signal disables analytics.'
                    : analytics === 'accepted'
                      ? 'Allowed. Turn this off to stop collection and delete associated analytics rows.'
                      : 'Not allowed. No analytics identifier or milestones are stored by NoaCG.'}
                  {' '}<a href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>
                </p>
                {signedIn && <ImprovementConsentSetting />}
              </section>
            )}

            {/* Offline builds keep this: airing on a local CasparCG needs no account and no
                backend, so gating it on `backendConfigured` would remove a feature that works. */}
            <section data-section="playout">
              <p className="dlg-caption">Playout</p>
              <PlayoutSettingsPanel />
            </section>

            <section data-section="workflow">
              <p className="dlg-caption">Workflow defaults</p>
              <DefaultOutputPreference />
              {/* There is no Advanced mode switch here any more (owner, 2026-09-24). It was a
                  browser-local setting that reopened the old code editor, so on a shared
                  classroom computer one tick sent every later student there. */}
              <div className="dlg-rows">
                <div className="dlg-row">
                  <label htmlFor="set-export-target">Export target</label>
                  <select
                    id="set-export-target"
                    value={prefs.defaultExportTarget || EXPORT_TARGETS[0].id}
                    onChange={(event) => savePref({ defaultExportTarget: event.target.value })}
                  >
                    {EXPORT_TARGETS.map((target) => (
                      <option key={target.id} value={target.id}>{target.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="dlg-hint">
                <a
                  href="/app?diag=1"
                  target="_blank"
                  rel="noreferrer"
                  title="Shows what a school or corporate network blocks. Screenshot it when reporting a problem."
                  data-testid="settings-diag-link"
                >
                  Connection check
                </a>
              </p>
            </section>

            <section data-section="brand">
              <p className="dlg-caption">Brand &amp; style defaults</p>
              <p className="hint">
                Your visual defaults live where the work happens: the <strong>project brand</strong> is
                captured on every wizard Create (reapply it with the wizard&apos;s &quot;Use current
                project&apos;s colors &amp; typeface&quot; toggle), and named <strong>brand looks</strong> -
                palette + typeface, shareable as files - live under Home / Brand looks. Imported
                typefaces and logos travel inside each graphic and its export.
              </p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
