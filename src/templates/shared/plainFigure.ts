// A typed figure in the notation parseFloat reads, for the boards that measure bars from what an
// operator types. Emitted into the graphic's own code.
//
// It reads a comma as noacgFigure does in importedDesign/behaviourRuntime.ts, and as
// src/control/adjustedValue.ts does for a score. The infographics have a Number style field
// instead (infographics/igNumbers.ts).

export const PLAIN_FIGURE_JS = `// plainFigure(): the figure as parseFloat reads it. One comma with one or two digits after it is a
// decimal comma ("45,5" -> 45.5, "1.250,50" -> 1250.50); any other comma groups thousands
// ("1,250" -> 1250).
function plainFigure(text) {
  var s = String(text);
  var at = s.search(/,\\d/);
  if (at !== -1 && at === s.lastIndexOf(',') && /^,\\d{1,2}(?!\\d)/.test(s.slice(at))) {
    return s.slice(0, at).replace(/\\./g, '') + '.' + s.slice(at + 1);
  }
  return s.replace(/,/g, '');
}`;
