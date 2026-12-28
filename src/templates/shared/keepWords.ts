// KEEP A NAME'S WORDS WHOLE BY SIZE, where the design has no room to give the word (#3108).
//
// `keepWordsWholeCss(..., 'room')` (standard.ts) lets a name's column grow to its longest word.
// That is right where the layout can give the room (lt59, lt60) and wrong where it cannot: on a
// two-person strap the right-hand name then runs past the panel, and a centred scrim or a duel
// card has a fixed measure. There the honest lever is SIZE, the one the staged designs already
// pull (stageFit.ts): bring the name down, toward the same type floor, until every word sits on
// one row. "Konstantopoulo / s-" on air reads as a fault; a name two sizes smaller does not.
//
// Design-owned JS outside the marked ANIMATION region, like the other fit runtimes, so the
// timeline never rewrites it. It is for lines the stage fit does not own (a hugging design's
// name, or a line the design clamps itself): two engines sizing one line would undo each other.
// At a design's own sample no word breaks, so it changes nothing about the drawn frame.
import { lateFaceRefitJs } from './lateFace';

/**
 * The emitted runtime for the lines `selector` matches. ES5 and commented: it ships in the
 * operator's own template.js.
 */
export function keepWordsFitJs(selector: string): string {
  return `// Keep every word of a name on one row: shrink the line before a word breaks (#3108).
// A word may still break once the line is at the type floor; a name is never cut or hidden.
// The lines are kept in a shared list, as the stage fit keeps its panels: if two graphics'
// runtimes ever share one script, the copy declared last still fits both.
var KEEP_WORDS_LINES = (window.__noacgKeepWordsLines = window.__noacgKeepWordsLines || []);
if (KEEP_WORDS_LINES.indexOf(${JSON.stringify(selector)}) < 0) KEEP_WORDS_LINES.push(${JSON.stringify(selector)});
var KEEP_WORDS_MIN = 0.55;        // never below 55% of the size the design asks for…
var KEEP_WORDS_FLOOR_PX = 20;     // …nor below the 20px type floor (the stage fit's floor too)

// The widest word that the layout split over two rows, and the row it has to fit: both read
// from the screen rects, so an entrance that scales the line scales both sides of the ratio.
function keptWordOverflow(el) {
  var text = el.firstChild;
  if (!text || text.nodeType !== 3 || !document.createRange) return 0;
  // An inline line is as wide as its words, so its room is the box it sits in.
  var box = window.getComputedStyle(el).display === 'inline' ? el.parentNode : el;
  var cs = window.getComputedStyle(box);
  // The CONTENT box: a line that draws a bar or a rule in its own padding has less room than
  // its rect. Scaled like the rect, so a mid-entrance scale reads the same ratio.
  var rect = box.getBoundingClientRect();
  var scale = box.offsetWidth ? rect.width / box.offsetWidth : 1;
  var room = rect.width - scale * ((parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)
    + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0));
  if (!(room > 0)) return 0;                        // not laid out (hidden, or not yet in the DOM)
  var range = document.createRange();
  // A word runs to a space, a hyphen, a dash or a slash, where a line may break anyway (the
  // mark stays with the word it ends). CJK and Thai set no spaces between words and break
  // between characters legitimately, so they never count as one long word.
  var words = /[^\\s\\-\\u2010-\\u2015\\/\\u00ad\\u200b\\u0e00-\\u0e7f\\u3000-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff\\uff00-\\uffef]+[-\\u2010-\\u2015\\/]?/g;
  var worst = 0;
  var m;
  while ((m = words.exec(text.data))) {
    range.setStart(text, m.index);
    range.setEnd(text, m.index + m[0].length);
    var rects = range.getClientRects();
    var top = null, rows = 0, width = 0;
    for (var i = 0; i < rects.length; i++) {
      if (!rects[i].width) continue;
      if (top === null || Math.abs(rects[i].top - top) > rects[i].height / 2) rows++;
      top = rects[i].top;
      width += rects[i].width;
    }
    // A mark the design sets in front of the text (the @ of a handle) shares the first word's row.
    if (m.index === 0 && rows > 1 && drawnMark(el)) width += Math.max(0, rects[0].left - rect.left - scale * (parseFloat(cs.paddingLeft) || 0));
    if (rows > 1 && width / room > worst) worst = width / room;
  }
  // A line the design clamps to a number of rows drops the words that need one more, unseen.
  if (worst <= 1 && box === el && cs.webkitLineClamp !== 'none' && el.scrollHeight > el.clientHeight + parseFloat(cs.fontSize) / 2) return 1.08;
  return worst;
}

// Whether the line opens with a drawn mark that takes room in its row (a ::before in the flow).
function drawnMark(el) {
  var mark = window.getComputedStyle(el, '::before');
  return mark.content !== 'none' && mark.content !== 'normal' && mark.position === 'static';
}

function fitOneKeptLine(el) {
  el.style.fontSize = '';                       // back to the design size before measuring
  el.noacgKeptSize = '';
  var design = parseFloat(window.getComputedStyle(el).fontSize);
  if (!design) return;
  var floor = Math.max(design * KEEP_WORDS_MIN, Math.min(design, KEEP_WORDS_FLOOR_PX));
  for (var pass = 0; pass < 8; pass++) {
    var over = keptWordOverflow(el);
    if (over <= 1) break;                       // every word on one row
    var current = parseFloat(window.getComputedStyle(el).fontSize);
    // A hair under the ratio: tracking and hinting do not scale exactly with the size.
    var next = Math.max(floor, current * 0.99 / over);
    if (next >= current) break;
    el.style.fontSize = next + 'px';
    if (next === floor) break;                  // at the floor: as small as it may go
  }
  el.noacgKeptSize = el.style.fontSize;         // what this fit set, so a wipe can be told apart
}

// A reset or snap clears every inline style the graphic carries, the fitted size with it, and
// no text changes to say so. An entrance writes styles on the same lines every frame, so a
// style change refits only when the size this fit set is gone.
function keptWordsChanged(records) {
  for (var i = 0; i < records.length; i++) {
    var el = records[i].target;
    if (records[i].type !== 'attributes') return true;
    if (el.noacgKeptSize !== undefined && el.style.fontSize !== el.noacgKeptSize) return true;
  }
  return false;
}

var keptWordsWatch = null;
function fitKeptWords() {
  if (keptWordsWatch) keptWordsWatch.disconnect();
  var lines = document.querySelectorAll(KEEP_WORDS_LINES.join(', '));
  for (var i = 0; i < lines.length; i++) fitOneKeptLine(lines[i]);
  // Refit whenever a value lands in a line, whoever wrote it (update(), a playout's own writer),
  // or a reset wipes the size. Watching the line rather than hooking update() keeps update()
  // and the reset untouched.
  if (!keptWordsWatch && typeof MutationObserver === 'function') {
    keptWordsWatch = new MutationObserver(function (records) {
      if (keptWordsChanged(records)) fitKeptWords();
    });
  }
  if (keptWordsWatch) {
    for (var j = 0; j < lines.length; j++) {
      keptWordsWatch.observe(lines[j], { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['style'] });
    }
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', fitKeptWords);
} else {
  fitKeptWords();
}
// The design's face changes every word's width, so measure again once it is in.
if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
  document.fonts.ready.then(fitKeptWords);
}
${lateFaceRefitJs('fitKeptWords();')}`;
}
