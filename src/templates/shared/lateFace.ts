// THE LATE-FACE REFIT, for an emitted runtime that sizes text.
//
// A face is fetched only once some text needs it. A value written by update() into a line that
// was empty or hidden at load, or one whose letters live in a subset nothing on the page used
// yet (a latin-ext Ł, a Google font's cyrillic file), starts its face AFTER document.fonts.ready
// has resolved, so a runtime that measured once at ready keeps a size taken in the fallback
// (#3020, the placed-text fit's #775). Faces that land before ready are left to the ready pass.
//
// Unlike the placed-text fit's block (textFit.ts), the refit waits on ready again: it then runs
// once every face in flight is in, and after any runtime that chained itself onto ready when it
// saw a face loading (the poll's figure column), so it measures what that runtime laid out.
// The listener is added at once and only gated on ready, never added later: a renderer that
// disposes the graphic before ready (OGraf's scoped listeners) must still find it to remove.

/** The ES5 block that runs `call` (a statement list) whenever a face lands after the page settled. */
export function lateFaceRefitJs(call: string): string {
  return `(function () {
  if (!document.fonts || !document.fonts.ready || !document.fonts.ready.then || !document.fonts.addEventListener) return;
  var settled = false, queued = false;
  document.fonts.ready.then(function () { settled = true; });
  document.fonts.addEventListener('loadingdone', function () {
    if (!settled || queued) return;
    queued = true;                // several faces landing together refit once
    document.fonts.ready.then(function () { queued = false; ${call} });
  });
})();`;
}
