import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/index.css';
import { trackPageVisit } from './backend/events';
import { getAccessToken, subscribeAuth } from './backend/auth';
import { mountAdMeasurement, measureRegistration, hostedAdMeasurement } from './backend/adMeasurement';
import './landing/adMeasurement.css';
import { hydrateDurableStore, settleLibrary } from './model/durableStore';
import { installDeploySkewRecovery } from './app/deploySkew';
import { LIVE_BUILD } from './control/livePath';
import { installE2eModules } from './app/e2eModules';
import { settleWork } from './store/settleWork';
import { installTabSuggest } from './components/tabSuggest';
import { readTypedCommas } from './control/numberComma';
import { numberText } from './control/numberText';
import { leavingPractice, practised } from './model/practicePage';

// Boot stages for app.html's watchdog (its inline script owns the values): 'html' is set
// inline before this module loads, 'js' proves the entry chunk executed, 'mounted' proves
// React rendered. A restricted network that blocks a chunk strands the stage below
// 'mounted', and the watchdog then paints a plain-HTML diagnosis instead of a white screen.
declare global {
  interface Window {
    __noacgBootStage?: 'html' | 'js' | 'mounted';
  }
}
window.__noacgBootStage = 'js';
// Before any await: a spec may reach for the app's modules as soon as the page has loaded.
installE2eModules();
// Tab types a box's suggestion in (components/tabSuggest.ts).
installTabSuggest();
// A comma typed in a number box is a decimal point, whatever the browser's language (control/numberComma.ts).
readTypedCommas(document, numberText);

// /app?diag=1 is the CONNECTION CHECK, rendered entirely by app.html's inline script so it
// works even when every JS chunk is blocked. The app must stand down on that URL - booting
// React would paint the studio over the report.
const diagMode = new URLSearchParams(window.location.search).has('diag');
/** Another document takes this one's place: the check above, or an address that cannot be practised. */
const standsDown = diagMode || leavingPractice;

// One report per page load, before React mounts so a slow first render cannot cost the
// datapoint. Inert without a backend and inert for a visitor who opted out or sends DNT.
if (!standsDown) {
  trackPageVisit();
  if (hostedAdMeasurement()) mountAdMeasurement();
}

// A page left open across a deploy asks for code files the new deploy no longer has: reload it at
// a safe moment (app/deploySkew.ts, issue #758).
if (!standsDown) installDeploySkewRecovery(LIVE_BUILD, settleWork);

// The saved documents live in IndexedDB behind a synchronous mirror (model/durableStore.ts).
// Loading that mirror is the one asynchronous step in the boot, and it MUST finish before the
// app is imported: module scope reads the autosaved project as it loads (store/templateStore.ts
// computes the initial template and Reset baseline from it), so importing App first would give
// a returning user a blank studio and then autosave over their work. Hence the dynamic import -
// a static one is hoisted above this await and would run at exactly the wrong moment.
// hydrateDurableStore cannot hang (it degrades to localStorage on a timeout), so the one await
// that can still fail here is the App chunk itself - a blocked or filtered network - and that
// failure must end as a readable screen, never a white page.
async function boot(): Promise<void> {
  // A practice page draws nothing before the browser has shown that it refuses every way to
  // equipment (control/practiceSeal.ts).
  if (practised !== null) {
    const [{ provePractice }, { openPracticeStudio }] = await Promise.all([import('./control/practiceSeal'), import('./control/practiceStudio')]);
    if (!(await provePractice())) return renderNoPractice();
    openPracticeStudio();
  }
  await hydrateDurableStore();
  // Followed before the first sync pass: its tombstone purge announces the productions whose
  // delete became final once, and what this browser kept for their audience goes with them.
  const [{ startAutoSync }, { followProductionsGone }, { loadedToDraw }] = await Promise.all([import('./backend/syncController'), import('./audience/localAudience'), import('./app/drawHash')]);
  followProductionsGone();
  // The library reloads every page it is open in when the account changes; a picture on its way to a mixer
  // must not go with it (docs/work-specs/draw-on-picture/spec.md R8).
  if (!loadedToDraw) startAutoSync();
  if (hostedAdMeasurement()) {
    subscribeAuth((state) => {
      if (state.status === 'signed-in') void getAccessToken().then(measureRegistration).catch(() => undefined);
    });
  }
  const { default: App } = await import('./App');
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
  window.__noacgBootStage = 'mounted';
  // Not awaited: the app is open, and a failure here leaves the library as it is.
  void settleStorage().catch(() => undefined);
}

/** Take in what an older build stored, then keep the library in the form it should have. A production's own
 *  pages can have a graphic on air, so that changes on Home only. */
async function settleStorage(): Promise<void> {
  const [{ makeConflictCopy }, { followLibraryForm }, { useRouter }] = await Promise.all([import('./backend/sync'), import('./backend/libraryForm'), import('./app/router')]);
  await settleLibrary((body) => makeConflictCopy({ kind: 'graphic', id: '', updatedAt: '', deleted: false, body }).body as Record<string, unknown>);
  if (practised !== null) return;
  const follow = () => void followLibraryForm(() => useRouter.getState().route.view === 'home');
  follow();
  useRouter.subscribe(follow);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) follow(); });
}

/** Plain-DOM boot failure screen: no React, no classes from blocked stylesheets. */
function renderBootFailure(error: unknown): void {
  const root = document.getElementById('root');
  if (!root) return;
  const message = error instanceof Error ? error.message : String(error);
  root.innerHTML = `
    <div style="max-width:560px;margin:18vh auto 0;padding:0 24px;font:14px/1.6 system-ui,sans-serif;color:#e8eaf0">
      <h1 style="font-size:19px;margin:0 0 10px">NoaCG Studio could not finish loading</h1>
      <p style="margin:0 0 8px;color:#aab0bf">Part of the app failed to load - on a managed or
      filtered network this usually means a proxy blocked one of the app's own files.</p>
      <p style="margin:0 0 18px;color:#aab0bf">Nothing is wrong with your saved work.</p>
      <p style="margin:0 0 18px">
        <button onclick="location.reload()" style="padding:8px 14px;margin-right:12px;cursor:pointer">Try again</button>
        <a href="/app?diag=1" style="color:#f0b429">Run the connection check</a>
      </p>
      <p style="margin:0;font-size:12px;color:#6b7180">${message.replace(/</g, '&lt;')}</p>
    </div>`;
}

/** The start check failed: no production, and the way back to the ordinary page. */
function renderNoPractice(): void {
  const root = document.getElementById('root');
  if (!root) return;
  root.innerHTML = `
    <div data-testid="practice-refused" style="max-width:560px;margin:18vh auto 0;padding:0 24px;font:14px/1.6 system-ui,sans-serif;color:#e8eaf0">
      <h1 style="font-size:19px;margin:0 0 10px">Practice could not open</h1>
      <p style="margin:0 0 18px;color:#aab0bf">This browser did not show that it keeps practice away from your equipment.
      Try again, or use another browser.</p>
      <p style="margin:0"><button onclick="location.reload()" style="padding:8px 14px;margin-right:12px;cursor:pointer">Try again</button>
      <a href="${window.location.pathname}${window.location.hash.replace(/"/g, '%22')}" style="color:#f0b429">Open the production</a></p>
    </div>`;
}

if (!standsDown) boot().catch(renderBootFailure);
