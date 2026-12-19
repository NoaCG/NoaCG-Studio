import { isBackendConfigured } from './config';

const CONSENT = 'noacg.ad-measurement.v1';
const DAYS_30 = 30 * 24 * 60 * 60 * 1000;
const HOST = 'https://noacg.studio';

export function hostedAdMeasurement(): boolean {
  return typeof window !== 'undefined' && window.location.origin === HOST && isBackendConfigured();
}

function blocked(): boolean {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  const dnt = nav.doNotTrack ?? nav.msDoNotTrack ?? (window as { doNotTrack?: string }).doNotTrack;
  return nav.globalPrivacyControl === true || dnt === '1' || dnt === 'yes';
}

function preference(): string {
  try { return localStorage.getItem(CONSENT) ?? ''; } catch { return ''; }
}

function savePreference(value: string): void {
  try {
    if (value) localStorage.setItem(CONSENT, value);
    else localStorage.removeItem(CONSENT);
  } catch { /* No identifier is stored in this preference. */ }
}

function accepted(): boolean {
  return Number(preference()) > Date.now();
}

function adMeasurementAllowed(): boolean {
  return hostedAdMeasurement() && accepted() && !blocked();
}

async function request(action: string, token?: string | null, click?: { oppref: string; campaign?: string; ad?: string }): Promise<Response | null> {
  try {
    return await fetch('/api/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action, ...click }),
      keepalive: true,
      signal: AbortSignal.timeout(10_000),
    });
  } catch { return null; }
}

export async function withdrawAdMeasurement(token?: string | null): Promise<boolean> {
  if (!hostedAdMeasurement()) return false;
  savePreference('withdraw-pending');
  const result = await request('ad-withdraw', token);
  if (result?.headers.get('x-noacg-ad-consent') !== 'removed') return false;
  savePreference('');
  return true;
}

/** Call only after a deliberate sign-out. Stop using the browser's click immediately. */
export function clearAdSession(): void {
  if (!hostedAdMeasurement() || (!accepted() && preference() !== 'signout-pending')) return;
  savePreference('signout-pending');
  void request('ad-signout').then(result => {
    if (result?.headers.get('x-noacg-ad-consent') === 'removed' && preference() === 'signout-pending') savePreference('');
  });
}

/** The app supplies its verified-session token after sign-in or email confirmation. */
export async function measureRegistration(token: string | null): Promise<void> {
  if (!hostedAdMeasurement() || !token) return;
  if (preference() === 'signout-pending' && !blocked()) {
    clearAdSession();
  } else if (blocked()) {
    await withdrawAdMeasurement(token);
  } else if (preference() === 'withdraw-pending') {
    // Retry removal of this browser's consent without applying a previous user's choice to a new account.
    await withdrawAdMeasurement();
  } else if (adMeasurementAllowed()) {
    await request('ad-register', token);
  }
}

/** Remove the click parameter after its choice, without altering unrelated query parameters. */
function removeClick(url: URL): void {
  url.searchParams.delete('oppref');
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
}

/** A non-blocking, ad-specific choice. Public pages never load the authentication client. */
export function mountAdMeasurement(): void {
  if (!hostedAdMeasurement()) return;
  if (preference() === 'signout-pending') clearAdSession();
  const url = new URL(location.href);
  const values = url.searchParams.getAll('oppref');
  const click = values.length === 1 && values[0].trim() && values[0].length <= 1500 ? values[0] : null;
  if (blocked()) {
    if (accepted() || preference() === 'withdraw-pending') void withdrawAdMeasurement();
    if (values.length) removeClick(url);
    return;
  }
  if (!click) {
    if (values.length) removeClick(url);
    return;
  }
  const label = (name: string): string | undefined => {
    const values = url.searchParams.getAll(name);
    return values.length === 1 && /^[a-z0-9][a-z0-9_-]{0,62}$/.test(values[0]) ? values[0] : undefined;
  };
  const notice = document.createElement('aside');
  notice.className = 'ad-measurement-notice';
  notice.setAttribute('aria-label', 'Optional ad measurement');
  notice.innerHTML = `
    <div><strong>Allow ad measurement?</strong>
    <p>Share this ad's click reference and completed signup with OpenAI. NoaCG privately measures which ad leads to a first production within 14 days. Your choice is optional.</p>
    <a href="/privacy" target="_blank" rel="noreferrer">Privacy details</a></div>
    <div class="ad-measurement-actions">
      <button type="button" data-choice="decline">No thanks</button>
      <button type="button" data-choice="allow">Allow</button>
    </div>`;
  const decline = notice.querySelector<HTMLButtonElement>('[data-choice="decline"]')!;
  const allow = notice.querySelector<HTMLButtonElement>('[data-choice="allow"]')!;
  const reserve = () => document.documentElement.style.setProperty('--ad-consent-height', `${Math.ceil(notice.getBoundingClientRect().height)}px`);
  const resize = new ResizeObserver(reserve);
  function close(): void {
    removeClick(new URL(location.href));
    resize.disconnect();
    document.documentElement.style.removeProperty('--ad-consent-height');
    notice.remove();
  }
  decline.addEventListener('click', () => {
    if (accepted() || preference() === 'withdraw-pending') void withdrawAdMeasurement();
    close();
  });
  allow.addEventListener('click', async () => {
    allow.disabled = true;
    decline.disabled = true;
    // The preference contains only an expiry, and survives navigation during the request.
    // The server still needs its own valid consent record before claiming any registration.
    const choice = String(Date.now() + DAYS_30);
    savePreference(choice);
    const result = await request('ad-consent', null, { oppref: click, campaign: label('utm_campaign'), ad: label('utm_content') });
    if (result?.headers.get('x-noacg-ad-consent') !== 'accepted' && preference() === choice) savePreference('');
    close();
  });
  document.body.append(notice);
  reserve();
  resize.observe(notice);
}
