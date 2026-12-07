// THE LATE-FACE REFIT, for an emitted runtime that sizes text.
//
// A face is fetched only once some text needs it. A value written by update() into a line that
// was empty or hidden at load, or one whose letters live in a subset nothing on the page used
// yet (a latin-ext Ł, a Google font's cyrillic file), starts its face AFTER document.fonts.ready
// has resolved, so a runtime that measured once at ready keeps a size taken in the fallback
// (#3020, the placed-text fit's #775). Listening from ready on leaves the faces that load with the
// page to the ready pass. The refit waits on ready again, so it runs once every face in flight is
// in, and after any runtime that already chained itself onto ready when it saw a face loading.
// Same shape as the placed-text fit's own block (textFit.ts) and the SVG ladder (svgFitBoot.js).

/** The ES5 block that runs `call` (a statement list) whenever a face lands after the page settled. */
export function lateFaceRefitJs(call: string): string {
  return `if (document.fonts && document.fonts.ready && document.fonts.ready.then && document.fonts.addEventListener) {
  document.fonts.ready.then(function () {
    document.fonts.addEventListener('loadingdone', function () {
      document.fonts.ready.then(function () { ${call} });
    });
  });
}`;
}
