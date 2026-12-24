// GROW, THEN WRAP, THEN SHRINK: how the lt73-lt78 designs take a long name.
//
// The category's usual wrap cap is 42% of the frame, drawn for a strap of ordinary size. These
// designs grow sideways as far as the horizontal safe area instead, then wrap, and only then come
// down in size. Two things follow that CSS alone cannot do, and this runtime does both:
//
//  - A wrapped line is as wide as the ROOM it had, not as wide as its rows, so a panel hugging it
//    would carry a long empty tail. The line is narrowed to its widest row.
//  - The size comes down when a line needs more rows than the design gives it, or when a word
//    would break, and stops at the same floors as the other fits (55% of the design size, 20 px).
//
// Design-owned JS outside the marked ANIMATION region, like keepWords.ts, and instead of it: a
// design uses one or the other, never both, because two fits on one line undo each other. A line
// that sits on one row at its design size is left untouched.

import type { ResolvedOptions } from '../../model/wizard';
import { lateFaceRefitJs } from '../shared/lateFace';

/** The widest a growing design may be: the frame less the zone's inset (6.25%) on both sides. */
export const growCap = (o: ResolvedOptions): number => Math.round(o.resolution.width * 0.875);

/** The CSS half: the root and its box may use the whole safe width. */
export function growCapCss(o: ResolvedOptions): string {
  const cap = growCap(o);
  return `/* A long name grows sideways to the safe area before it wraps. */
.lower-third {
  width: max-content;              /* as wide as the words, from any anchor */
  max-width: ${cap}px;               /* the safe area */
}
.lower-third-box {
  max-width: ${cap}px;               /* the same limit, in place of the shorter strap cap */
}`;
}

export interface GrowLine {
  /** The line's element. */
  selector: string;
  /** Rows it may take before its size comes down. */
  rows: number;
}

export interface GrowFitOptions {
  /** Name of a global function to run before measuring (it may rebuild a line's inside). */
  before?: string;
  /** Name of a global function that answers "is this line still too big?" instead of row counting. */
  tooBig?: string;
}

/** The emitted ES5 runtime. Lines are fitted in the order given. */
export function growFitJs(lines: GrowLine[], opts: GrowFitOptions = {}): string {
  const list = lines.map((l) => `[${JSON.stringify(l.selector)}, ${l.rows}]`).join(', ');
  return `// Long text: the line grows to the safe area, wraps, and only then comes down in size.
var GROW_LINES = [${list}];  // each line, and the rows it may take
var GROW_MIN = 0.55;              // never below 55% of the design's size...
var GROW_FLOOR_PX = 20;           // ...nor below 20px

// True when a word is split over two rows. Words end at a space, hyphen, dash or slash; scripts
// that set no spaces (CJK, Thai) break between characters, so they never count.
function growWordBroken(el) {
  var text = el.firstChild;
  if (!text || text.nodeType !== 3) return false;
  var range = document.createRange();
  var words = /[^\\s\\-\\u2010-\\u2015\\/\\u00ad\\u200b\\u0e00-\\u0e7f\\u3000-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff\\uff00-\\uffef]+/g;
  var m;
  while ((m = words.exec(text.data))) {
    range.setStart(text, m.index);
    range.setEnd(text, m.index + m[0].length);
    var rects = range.getClientRects();
    for (var i = 1; i < rects.length; i++) {
      if (Math.abs(rects[i].top - rects[0].top) > rects[0].height / 2) return true;
    }
  }
  return false;
}

function growRows(el) {
  return Math.round(el.offsetHeight / parseFloat(window.getComputedStyle(el).lineHeight)) || 1;
}

function growTooBig(el, rows) {
  return growRows(el) > rows || growWordBroken(el);
}

function growFitLine(el, rows) {
  el.style.fontSize = '';                       // the design's own size and width first
  el.style.width = '';
  el.noacgGrown = null;
  if (!el.offsetHeight) return;                 // empty or not shown: nothing to fit
  var size = parseFloat(window.getComputedStyle(el).fontSize);
  var floor = Math.max(size * GROW_MIN, Math.min(size, GROW_FLOOR_PX));
  while (size > floor && ${opts.tooBig ?? 'growTooBig'}(el, rows)) {
    size = Math.max(floor, size * 0.96);
    el.style.fontSize = size + 'px';
  }
  var used = growRows(el);
  if (used > 1 && el.firstChild && el.firstChild.nodeType === 3) {
    // Close the panel up to the widest row. Read from the screen, so undo any entrance scale.
    var range = document.createRange();
    range.selectNodeContents(el);
    var rects = range.getClientRects();
    var left = Infinity, right = -Infinity;
    for (var i = 0; i < rects.length; i++) {
      left = Math.min(left, rects[i].left);
      right = Math.max(right, rects[i].right);
    }
    var scale = el.getBoundingClientRect().width / el.offsetWidth || 1;
    el.style.width = Math.ceil((right - left) / scale) + 1 + 'px';
    if (growRows(el) !== used) el.style.width = '';  // it re-wrapped: keep the wider line
  }
  el.noacgGrown = [el.style.fontSize, el.style.width];
}

// A reset clears inline styles, the fitted ones with them. The entrance writes styles on these
// lines every frame, so a style change refits only when what this fit set is gone.
function growChanged(records) {
  for (var i = 0; i < records.length; i++) {
    if (records[i].type !== 'attributes') return true;
    var el = records[i].target, set = el.noacgGrown;
    if (set && (el.style.fontSize !== set[0] || el.style.width !== set[1])) return true;
  }
  return false;
}

var growWatch = null;
function growFit() {
  if (growWatch) growWatch.disconnect();${opts.before ? `\n  ${opts.before}();` : ''}
  var i, el, els = [];
  for (i = 0; i < GROW_LINES.length; i++) {
    el = document.querySelector(GROW_LINES[i][0]);
    if (!el) continue;
    growFitLine(el, GROW_LINES[i][1]);
    els.push(el);
  }
  if (!growWatch && typeof MutationObserver === 'function') {
    growWatch = new MutationObserver(function (records) { if (growChanged(records)) growFit(); });
  }
  for (i = 0; growWatch && i < els.length; i++) {
    growWatch.observe(els[i], { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['style'] });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', growFit);
} else {
  growFit();
}
// The typeface changes every width, so measure again once it is in.
if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
  document.fonts.ready.then(growFit);
}
${lateFaceRefitJs('growFit();')}`;
}
