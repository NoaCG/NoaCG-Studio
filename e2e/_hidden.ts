/** A page that says it is hidden, for specs of what happens at its return (#4619): Playwright's own
 *  pages are never really hidden. */

/** In every document of the page, before its scripts: hidden, no animation frame runs and no timer
 *  fires sooner than a second. `__pass(ms)` moves the wall clock on, so minutes need no waiting. */
export const HIDEABLE = `(() => {
  let hidden = !!window.__startHidden, skew = 0, held = [];
  const now = Date.now.bind(Date), RealDate = Date;
  window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(now() + skew); } static now() { return now() + skew; } };
  const raf = window.requestAnimationFrame.bind(window), caf = window.cancelAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => { let id; const go = (t) => { if (hidden) held.push([id, cb]); else cb(t); }; id = raf(go); return id; };
  window.cancelAnimationFrame = (id) => { held = held.filter((h) => h[0] !== id); caf(id); };
  const st = window.setTimeout.bind(window), si = window.setInterval.bind(window);
  window.setTimeout = (fn, ms, ...rest) => st(fn, hidden ? Math.max(1000, Number(ms) || 0) : ms, ...rest);
  window.setInterval = (fn, ms, ...rest) => si(fn, hidden ? Math.max(1000, Number(ms) || 0) : ms, ...rest);
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => hidden });
  window.__pass = (ms) => { skew += ms; };
  window.__hide = (on, silent) => {
    hidden = on;
    if (!silent) document.dispatchEvent(new Event('visibilitychange'));
    if (!on) held.splice(0).forEach((h) => raf(h[1]));
  };
})();`;
