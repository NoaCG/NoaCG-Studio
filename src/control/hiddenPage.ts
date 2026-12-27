// The HIDDEN PAGE block of an exported graphic (#4619): the same clock the output page's graphics
// carry (preview/hiddenTime.ts, one source). A browser source whose scene is not shown gets no
// animation frames, so what is played or taken off meanwhile would play its entrance or exit on air
// when the scene comes back. With it, the graphic stands at the present at the first new frame.
//
// It goes right after the template's own script, so everything that calls or wraps update(), play(),
// stop(), next() and noacgSnap() later (the relay, NoaCG Bridge, the panel, SPX, the autoplay) goes
// through it. noacgDispatch() is followed by the clock itself, while the page is hidden.

import { HIDDEN_TIME_JS } from '../preview/hiddenTime.ts';

const OPEN = '/* == HIDDEN PAGE (NoaCG) — edit or delete this whole block == */';
const CLOSE = '/* == END HIDDEN PAGE == */';

export const HIDDEN_PAGE_ID = 'noacg-hidden-page';

export const HIDDEN_PAGE_JS = `${OPEN}
// OBS stops drawing a source that is not shown, and its animations stand still. This block moves
// them on by the time that passed, so a graphic taken off meanwhile is gone when the source is
// shown again, and one taken meanwhile is up. While the page is shown it does nothing.
(function () {
  if (!('visibilityState' in document)) return;
  var still = false;
${HIDDEN_TIME_JS}
  function guard(name) {
    var fn = window[name];
    if (typeof fn !== 'function') return;
    window[name] = function () {
      if (stoodAt !== null && !moving) { try { bringUp(clockNow()); } catch (e) { console.error(e); } }
      return fn.apply(this, arguments);
    };
  }
  ['update', 'play', 'stop', 'next', 'noacgSnap'].forEach(guard);
  // For the local relay's block: commands read from its log after their time, and its recovery,
  // which moves the time of its own replay.
  window.noacgHiddenPage = {
    late: function (items, run) { runLate(items, run, function () { return false; }); },
    recover: function (run) {
      if (stoodAt === null) return run();
      bringUp(clockNow());
      moving = true;
      try { run(); } finally { moving = false; standHere(animations()); }
    }
  };
  document.addEventListener('visibilitychange', function () {
    if (!pageHidden()) comeBack();
    else if (stoodAt === null) leave();
  });
  if (pageHidden()) leave();
})();
${CLOSE}`;
