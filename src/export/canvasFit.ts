// A SINGLE FILE THAT FILLS WHATEVER PAGE IT IS OPENED IN. A design is drawn for one canvas; OBS gives a
// file dropped onto it a page the size of OBS's own canvas, so on a 1280 x 720 or 2560 x 1440 one
// the design was cropped, or sat small in a corner (#5072).

import { APPEARANCE_RUNTIME_JS } from '../control/appearanceRuntime';
import type { TargetScript } from './selfContained';
import type { SpxTemplate } from '../model/types';

/** The design's viewport units in its own canvas's pixels, for a page that holds `CANVAS`: the
 *  OGraf Graphic and the fit below both carry this text. */
export const CANVAS_UNITS_JS = `// A vw in the design is a hundredth of its own canvas. The browser reads it off the renderer's
// page, which on a render area of another size is another number. Strings, addresses, comments and
// escaped names are stepped over, and a class name that only ends like a length (.w-100vw) stays.
function canvasUnits(css) {
  const w = CANVAS.width, h = CANVAS.height;
  const base = { vw: w, vi: w, vh: h, vb: h, vmin: Math.min(w, h), vmax: Math.max(w, h) };
  const token = /\\/\\*[\\s\\S]*?\\*\\/|"(?:\\\\[\\s\\S]|[^"\\\\])*"|'(?:\\\\[\\s\\S]|[^'\\\\])*'|url\\(\\s*[^"'\\s][^)]*\\)|\\\\[\\s\\S]|(^|[\\s:(,+*/])([+-]?\\d*\\.?\\d+)[dsl]?(vw|vh|vi|vb|vmin|vmax)\\b/gi;
  return css.replace(token, (whole, lead, n, unit) => (unit ? lead + (Number(n) * base[unit.toLowerCase()]) / 100 + 'px' : whole));
}`;

/**
 * Shows the whole canvas scaled evenly and centred when the page is another size, through the same
 * runtime that places an adjusted graphic, so the design measures its text as at full size. On a
 * page of the canvas's own size it changes nothing.
 */
export function canvasFitScript({ resolution }: Pick<SpxTemplate, 'resolution'>): TargetScript {
  return {
    id: 'noacg-canvas-fit',
    js: `${APPEARANCE_RUNTIME_JS}
(function () {
  // The size this graphic is drawn for. OBS gives a dropped file the size of its own canvas.
  var CANVAS = ${JSON.stringify({ width: resolution.width, height: resolution.height })};
  ${CANVAS_UNITS_JS.replace(/\n(?=.)/g, '\n  ')}
  var real = ['innerWidth', 'innerHeight'].map(function (name, i) {
    var own = Object.getOwnPropertyDescriptor(window, name).get;
    // The design's own code reads its canvas here, whatever the page is.
    Object.defineProperty(window, name, { configurable: true, get: function () { return i ? CANVAS.height : CANVAS.width; } });
    return function () { return own.call(window); };
  });
  var fitted = false;
  function fit() {
    var width = real[0](), height = real[1]();
    if (!(width > 0 && height > 0)) return;
    if (width === CANVAS.width && height === CANVAS.height && !fitted) return;
    if (!fitted) {
      fitted = true;
      // Only what changes is written back: a sheet written again loads its fonts again.
      document.querySelectorAll('style').forEach(function (el) {
        var own = canvasUnits(el.textContent);
        if (own !== el.textContent) el.textContent = own;
      });
      document.querySelectorAll('[style]').forEach(function (el) {
        var had = el.getAttribute('style'), own = canvasUnits(had);
        if (own !== had) el.setAttribute('style', own);
      });
      document.documentElement.style.width = CANVAS.width + 'px';
      document.documentElement.style.height = CANVAS.height + 'px';
    }
    var s = Math.min(width / CANVAS.width, height / CANVAS.height);
    noacgApplyAppearance({ v: 1, frame: { dx: (width - CANVAS.width * s) / 2, dy: (height - CANVAS.height * s) / 2, s: s, ox: 0, oy: 0 } });
  }
  fit();
  window.addEventListener('resize', fit);
})();`,
  };
}
