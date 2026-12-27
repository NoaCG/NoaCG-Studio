// WHERE A GRAPHIC DRAWS EACH VALUE, found without a mark in the graphic: every value is sent as a word
// of its own, the document looks where that word turned up, and the real values go back before the
// browser paints. Only a copy of the graphic made for editing carries this, never an output.
//
// The document is somebody else's code in a sandboxed frame: what it answers is numbers and text, and
// the page that asked decides which value stands where.

export const PLACES_TYPE = 'noacg-value-places';

/** One value to find: its field, and its row and column in a list. */
export interface ValueCell {
  field: string;
  row: number;
  col: number;
  value: string;
  inList?: true;
}

/** One look for the words, in data that has them in place of the values. `null`: not in this data. */
export interface PlacesProbe {
  data: string;
  words: (string | null)[];
}

/** What the page sends. With `probes`, the document first looks for each word: in the first data, which
 *  has them all, then for those it missed in one with their own field's words alone, as a list may be
 *  drawn by what another field says (a table's headings decide its columns). */
export interface PlacesAsk {
  type: typeof PLACES_TYPE;
  ask: number;
  data: string;
  probes?: PlacesProbe[];
  /** The value that stands at each place now, in the order of the words. */
  values: string[];
  /** Also say what the graphic paints. */
  frame: boolean;
}

/** Where a value is drawn, in the graphic's own pixels. */
export interface ValuePlace {
  x: number;
  y: number;
  w: number;
  h: number;
  size: number;
  align: string;
  /** The text there holds the value; for an empty value, nothing or a dash stands there. */
  holds: boolean;
  /** And nothing but the value. */
  whole: boolean;
}

export interface PlacesAnswer {
  type: typeof PLACES_TYPE;
  ask: number;
  places: (ValuePlace | null)[];
  /** Around everything the graphic paints, a backdrop left out; null when it paints nothing else, undefined when not asked for. */
  painted?: { x: number; y: number; w: number; h: number } | null;
  /** A word still stands where a value should: the graphic has not drawn the values again. */
  leftover: boolean;
}

/** A word like the value it stands for, so a graphic that reads a number or a time reads one. No number
 *  among the values is a word: its own place would be read as another value's. */
export function probeWords(values: readonly string[]): string[] {
  let small = 11;
  let large = 211;
  let letters = 0;
  const taken = new Set(values.join(' ').match(/\d+/g));
  const nextLarge = () => {
    do large += 3;
    while (taken.has(String(large)));
    return String(large);
  };
  const number = (value: number) => {
    while (taken.has(String(small))) small += 1;
    return value < 100 && small < 99 ? String(small++) : nextLarge();
  };
  return values.map((value) => {
    const text = value.trim();
    if (/^\d+$/.test(text)) return number(Number(text));
    if (/^[\d.,\s+%-]+$/.test(text) && /\d/.test(text)) return nextLarge();
    const n = letters++;
    return `Q${String.fromCharCode(97 + (n % 26), 97 + (Math.floor(n / 26) % 26))}x`;
  });
}

/** The script of the edited copy. Plain and self-contained, as it runs beside the graphic's own code. */
const PLACES_JS = `
(function () {
  // By value: the element that draws it, where that stood while it held the word, and for elements that
  // draw several ("66-41") the values in the order they stand there.
  var paths = [], spots = [], shared = [], words = [], texts = new Map();
  // By number: the elements that read as it with the graphic's own values, "1" beside "8:00" being an 18.
  var before = [];
  function squeezed(text) { return String(text || '').toLowerCase().replace(/\\s+/g, ''); }
  function holds(text, word) {
    var all = squeezed(text), one = squeezed(word);
    if (!/^[\\d]+$/.test(one)) return all.indexOf(one) >= 0;
    return new RegExp('(^|\\\\D)' + one + '(\\\\D|$)').test(String(text)) || all === one;
  }
  function pathOf(e) { var p = []; while (e && e !== document.body) { p.unshift([].indexOf.call(e.parentNode.children, e)); e = e.parentNode; } return p; }
  function at(path) { var e = document.body; for (var i = 0; e && i < path.length; i += 1) e = e.children[path[i]]; return e; }
  function seen(e) { return !e.checkVisibility || e.checkVisibility({ opacityProperty: true, visibilityProperty: true }); }
  function painted() {
    var W = innerWidth, H = innerHeight, l = W, t = H, r = 0, b = 0;
    [].forEach.call(document.body.querySelectorAll('*'), function (e) {
      var look = getComputedStyle(e), box = e.getBoundingClientRect();
      var ink = /^(img|image|video|canvas|path|rect|circle|ellipse|polygon|use|text)$/i.test(e.tagName) || look.backgroundImage !== 'none' || !/^(transparent|rgba\\(.*, 0\\))$/.test(look.backgroundColor)
        || [].some.call(e.childNodes, function (n) { return n.nodeType === 3 && n.data.trim(); });
      if (!ink || box.width < 1 || box.height < 1 || box.width * box.height > W * H * 0.8 || !seen(e)) return;
      l = Math.min(l, box.left); t = Math.min(t, box.top); r = Math.max(r, box.right); b = Math.max(b, box.bottom);
    });
    return r > l && b > t ? { x: l, y: t, w: r - l, h: b - t } : null;
  }
  var unseen = /^(SCRIPT|STYLE|TITLE|TEMPLATE)$/i;
  // Each element's text is read once in a look, not once for every word, and the document's own scripts
  // never. A style inside a drawing is read: its "11px" says that the drawing around it does not hold an 11.
  function textOf(e) {
    var text = texts.get(e);
    if (text === undefined) texts.set(e, text = e.parentNode === document.body && unseen.test(e.tagName) ? '' : squeezed(e.textContent));
    return text;
  }
  function known(e) { return pathOf(e).join('.') + ' ' + e.textContent; }
  /** The largest element that draws the word, but for the ones in 'old', which read as it anyway. */
  function find(word, old, all) {
    var best = null, size = 0, one = squeezed(word);
    (function walk(e) {
      var inside = false, below = false;
      // Numbers of neighbours run together in the text of what is around them, so only the last look is exact.
      for (var i = 0; i < e.children.length; i += 1) if (textOf(e.children[i]).indexOf(one) >= 0) {
        inside = walk(e.children[i]) || inside;
        below = below || holds(e.children[i].textContent, word);
      }
      // What only a hidden part holds, as a list's source, is not drawn by what is around it.
      if (inside || below) return inside;
      if (e === document.body || unseen.test(e.tagName) || !holds(e.textContent, word)) return false;
      var box = e.getBoundingClientRect();
      if (box.width < 1 || box.height < 1 || !seen(e)) return false;
      if (all) all.push(known(e));
      if (old && old.indexOf(known(e)) >= 0) return true;
      if (box.width * box.height > size) { best = e; size = box.width * box.height; }
      return true;
    }(document.body));
    return best;
  }
  function leftover(values) {
    var all = squeezed(document.body.innerText);
    if (words.some(function (word) { return /^q/i.test(word) && all.indexOf(squeezed(word)) >= 0; })) return true;
    return paths.some(function (path, i) {
      var e = path && at(path), word = words[i];
      return !!e && squeezed(word) !== squeezed(values[i]) && seen(e) && holds(e.textContent, word) && !holds(e.textContent, values[i]);
    });
  }
  function placeOf(e, box, held, whole) {
    var look = getComputedStyle(e);
    return { x: box.left, y: box.top, w: box.width, h: box.height, size: parseFloat(look.fontSize) || 0, align: look.textAlign, holds: held, whole: !!whole };
  }
  function look(probe) {
    var missed = probe.words.map(function (word, i) { return word && !paths[i] ? word : null; });
    if (!missed.some(Boolean)) return;
    try { window.update && window.update(probe.data); } catch (e) {}
    texts.clear();
    missed.forEach(function (word, i) {
      var e = word && find(word, before[i]);
      if (!e) { paths[i] = paths[i] || null; return; }
      paths[i] = pathOf(e);
      spots[i] = placeOf(e, e.getBoundingClientRect(), true);
      spots[i].at = squeezed(e.textContent).indexOf(squeezed(word));
    });
  }
  function share() {
    var by = {};
    paths.forEach(function (path, i) { if (path) (by[path.join('.')] = by[path.join('.')] || []).push(i); });
    shared = [];
    Object.keys(by).forEach(function (where) {
      if (by[where].length > 1) shared.push(by[where].sort(function (a, b) { return spots[a].at - spots[b].at; }));
    });
  }
  function places(values) {
    // A graphic may hide or drop what has no text: an empty value keeps the spot its word had.
    var all = paths.map(function (path, i) {
      var e = path && at(path), box = e && seen(e) && e.getBoundingClientRect();
      if (box && box.width >= 1 && box.height >= 1) return placeOf(e, box, values[i] === '' ? /^[-\u2013\u2014]?$/.test(squeezed(e.textContent)) : holds(e.textContent, values[i]), squeezed(e.textContent) === squeezed(values[i]));
      return path && values[i] === '' ? spots[i] : null;
    });
    shared.forEach(function (these) {
      var e = at(paths[these[0]]), node = e && e.firstChild, from = 0;
      these.forEach(function (i) {
        var start = node && node.nodeType === 3 && values[i] ? node.data.toLowerCase().indexOf(values[i].toLowerCase(), from) : -1;
        if (start < 0 || !all[i]) { all[i] = null; return; }
        var part = document.createRange();
        from = start + values[i].length;
        part.setStart(node, start); part.setEnd(node, from);
        all[i] = placeOf(e, part.getBoundingClientRect(), true);
      });
    });
    return all;
  }
  // The copy stands still, its videos and sounds too, also one that starts later.
  function quiet(e) { if (e && e.pause && !e.paused) e.pause(); }
  document.addEventListener('playing', function (ev) { quiet(ev.target); }, true);
  [].forEach.call(document.querySelectorAll('video, audio'), function (e) { if (e.readyState > 1) quiet(e); });
  window.addEventListener('message', function (ev) {
    var msg = ev.data;
    if (ev.source !== window.parent || !msg || msg.type !== '${PLACES_TYPE}') return;
    if (msg.probes) {
      paths = []; spots = []; words = msg.probes[0].words;
      try { window.update && window.update(msg.data); } catch (e) {}
      texts.clear();
      before = words.map(function (word) { var all = []; if (/^\\d/.test(word)) find(word, null, all); return all; });
      msg.probes.forEach(look);
      share();
      try { window.update && window.update(msg.data); } catch (e) {}
    }
    parent.postMessage({ type: '${PLACES_TYPE}', ask: msg.ask, places: places(msg.values), painted: msg.frame ? painted() : undefined, leftover: leftover(msg.values) }, '*');
  });
}());`;

/** `document`, as composed for a preview, able to say where its values are. */
export const withPlaces = (document: string): string => `${document}\n<script>${PLACES_JS}</script>`;
