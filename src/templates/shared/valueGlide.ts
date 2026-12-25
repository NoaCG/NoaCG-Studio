// THE VALUE GLIDE: a data board already on air moves to its new values on Update (issue #973).
//
// A live count, vote or total changes while the viewer is looking at it, and the change is the
// story: the bars run from the old length to the new one, the figures count from the old number to
// the new one, and rows that changed order travel to their new place. The rules, one by one:
// docs/DATA_BOARD_GLIDE.md.
//
// THE ONE THING THAT KEEPS A WRONG NUMBER OFF AIR: the glide only DRAWS. update() writes the new
// values into the document first (fields, data-target, data-value, the rebuilt rows), exactly as it
// did before the glide existed. The glide then draws the way there and ends by writing those same
// values. Nothing reads a figure back from a drawn frame except the next glide's starting point.
//
// It is one tween over a plain object, outside the ANIMATION region and outside the entrance and
// exit timelines, so an Out never cuts it short and the machine never waits for it.

/** What a board family tells the glide about its markup. Selectors, all optional but `root`. */
export interface GlideBoard {
  /** The graphic's root: the glide runs only while it is visible. */
  root: string;
  /** One row of the board, and the element inside it that names it. */
  row: string;
  name: string;
  /** Bars and lines drawn by a percent width; markers placed by a percent left; an SVG ring. */
  fills: string;
  markers?: string;
  ring?: string;
  /** Figures that count. Captions and years are left out on purpose. */
  figures: string;
  /** Elements the entrance fades in, so an Update meanwhile carries on from the drawn opacity. */
  fades?: string;
  /** Figures printed as typed, where a year must not count its way to another year. */
  typed?: string;
  /** A board whose colours go by row order (a donut and its legend): a new order changes at once. */
  ordered?: string;
  /** JS expression: may this board glide now? */
  when?: string;
  /** JS expression: does the board print figures the Finnish/Swedish way? */
  nordic?: string;
}

/** How long a glide takes at speed 1, and the longest it may take at a slow speed. */
export const GLIDE_SECONDS = 0.8;
export const GLIDE_MAX_SECONDS = 1.1;

/** Does this template's code glide on Update? A graphic saved before the glide existed does not. */
export const usesValueGlide = (js: string): boolean => js.includes('var glideSeconds = ');

export function valueGlideJs(b: GlideBoard): string {
  return `// ---- The value glide: an Update on air moves to the new values ----
// update() calls glideRead() before it writes and glideTo() after. The new values are in the
// document from then on; the glide draws the way there and ends by writing exactly them.
var glideSeconds = ${GLIDE_SECONDS};            // how long the change takes at speed 1
var glideNow = null;               // the glide on screen, if one is running
var glideEntrance = null;          // the counts and growth of an entrance still playing

// glideNumber(): the one number in a figure's text and what stands around it, or null when the
// text holds none or several ("2 / 4", "21:30"), or a name with a number in it ("Q1", "COP30").
// Finnish and Swedish boards still read "1,234" as a whole number, as the bars beside it do: only a
// comma that cannot group thousands is a decimal.
function glideNumber(text) {
  var nordic = ${b.nordic ?? 'false'};
  var found = String(text).match(nordic
    ? /[-+]?(?:[1-9]\\d{0,2}(?:,\\d{3})+(?![\\d,])(?:\\.\\d+)?|\\d+(?:[ \\u00a0\\u202f]\\d{3}(?!\\d))*(?:[.,]\\d+)?)/g
    : /[-+]?\\d+(?:[, \\u00a0\\u202f]\\d{3}(?!\\d))*(?:\\.\\d+)?/g);
  if (!found || found.length !== 1) return null;
  var run = found[0], at = String(text).indexOf(run);
  if (/[A-Za-z\\u00c0-\\u1fff]/.test(text.charAt(at - 1))) return null;
  var group = /\\d([, \\u00a0\\u202f])\\d{3}/.exec(run);
  // In Finnish style a comma that does not group whole threes is the decimal one.
  if (group && nordic && group[1] === ',' && !/^[-+]?[1-9]\\d{0,2}(?:,\\d{3})+(?:\\.\\d+)?$/.test(run)) group = null;
  var plain = group ? run.split(group[1]).join('') : run;
  var decimal = /[.,](\\d+)$/.exec(plain);
  return {
    value: parseFloat(plain.replace(',', '.')),
    before: text.slice(0, at), after: text.slice(at + run.length),
    group: group ? group[1] : '',
    decimals: decimal ? decimal[1].length : 0,
    mark: decimal ? decimal[0].charAt(0) : '',
    plus: run.charAt(0) === '+'
  };
}

// glideFigure(): one frame of a figure on its way, in the notation of the text it lands on.
function glideFigure(from, to, value) {
  var text = Math.abs(value).toFixed(Math.max(from.decimals, to.decimals));
  var group = to.group || from.group;
  var parts = text.split('.');
  if (group) parts[0] = parts[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g, group);
  var zero = parseFloat(text) === 0;
  var sign = value < 0 && !zero ? '-' : (to.plus || from.plus) ? '+' : '';
  return to.before + sign + parts.join(to.mark || from.mark || '.') + to.after;
}

// glideParts(): everything inside one row (or on the board itself) that can move, by a key that is
// the same before and after the rows are built again.
function glideParts(scope, inRow, landed) {
  var out = {};
  function add(kind, selector, read) {
    if (!selector) return;
    var list = scope.querySelectorAll(selector);
    for (var i = 0, n = 0; i < list.length; i++) {
      if (!inRow && list[i].closest('${b.row}')) continue;       // a row's own part, read with its row
      if (list[i].classList.contains('noacg-data-source')) continue;
      var value = read(list[i]);
      if (value !== null) out[kind + n] = { kind: kind, el: list[i], value: value, number: kind === 'text' ? glideNumber(value) : null };
      n++;
    }
  }
  function percent(prop) {
    return function (el) { var v = parseFloat(el.style[prop]); return isNaN(v) ? null : v; };
  }
  add('width', '${b.fills}', percent('width'));
  add('left', '${b.markers ?? ''}', percent('left'));
  add('ring', '${b.ring ?? ''}', function (el) {
    if (!landed) return parseFloat(getComputedStyle(el).strokeDashoffset);
    // A ring with no percent of its own is drawn to the figure in its middle.
    var own = el.getAttribute('data-value');
    var share = own !== null ? parseFloat(own) : (infographicStat(document.getElementById('f0')) || { value: 0 }).value;
    return 100 - Math.max(0, Math.min(100, share || 0));
  });
  add('text', '${b.figures}', function (el) { return glideText(el, landed); });
  add('fade', '${b.fades ?? ''}', function (el) { return parseFloat(getComputedStyle(el).opacity); });
  return out;
}

// glideText(): a figure as drawn, or (landed) as it will read: data-target is the untouched copy.
function glideText(el, landed) {
  var kept = landed ? el.getAttribute('data-target') : null;
  return kept === null ? el.textContent : kept;
}

// glideRead(): the board as it is drawn (or, landed, as its new values say). Offsets, not screen
// boxes: they ignore the panel's own scale while it arrives.
function glideRead(landed) {
  var root = document.querySelector('${b.root}');
  if (!root) return null;
  var rows = [], seen = {}, list = document.querySelectorAll('${b.row}');
  for (var i = 0; i < list.length; i++) {
    var label = list[i].querySelector('${b.name}');
    if (!label) continue;
    var name = label.textContent.trim();
    seen[name] = (seen[name] || 0) + 1;
    rows.push({
      name: name + '|' + seen[name], el: list[i],
      x: list[i].offsetLeft + (landed ? 0 : Number(gsap.getProperty(list[i], 'x')) || 0),
      y: list[i].offsetTop + (landed ? 0 : Number(gsap.getProperty(list[i], 'y')) || 0),
      fade: landed ? 1 : parseFloat(getComputedStyle(list[i]).opacity),
      parts: glideParts(list[i], true, landed)
    });
  }
  return { rows: rows, parts: glideParts(root, false, landed) };
}

// glideShown(): is the board on air? A board that is off, leaving, or on a hidden page takes its
// new values at once. An OGraf package's rendered frames run on their own clock, hidden or not.
// An entrance that has just begun is on air too, though its first frame is still clear.
function glideShown(entering) {
  var root = document.querySelector('${b.root}');
  if (!root || !entering && !(parseFloat(getComputedStyle(root).opacity) > 0)) return false;
  if (typeof noacgOutActive === 'function' && noacgOutActive()) return false;
  if (document.hidden && !window.__noacgRender) return false;
  return ${b.when ?? 'true'};
}

// glideOwnsEntrance(): the measured part of the entrance (or of a result step) reports itself here,
// so an Update meanwhile can take over from what is drawn. A new entrance ends any glide first.
function glideOwnsEntrance(anim, lead) {
  glideEntrance = anim ? { anim: anim, lead: lead || 0 } : null;
  return anim;
}

// glideTakeEntrance(): stop the entrance's counts and growth, and say how long they still had: the
// wait before they would have started, and the time they would have taken. Only what the glide draws
// from here on is stopped, and what the rebuild has just replaced: a part of the entrance that moves
// anything else (a forecast's day cards) runs to its own end.
function glideTakeEntrance(board) {
  var own = glideEntrance;
  glideEntrance = null;
  if (!own || !own.anim.parent || own.anim.parent === gsap.globalTimeline && own.anim.progress() === 1) return null;
  var played = own.anim.parent.time() - own.anim.startTime();
  var left = own.anim.duration() - played;
  if (left <= 0) return null;
  var drawn = [];
  board.rows.map(function (row) { drawn.push(row.el); return row.parts; }).concat([board.parts]).forEach(function (parts) {
    Object.keys(parts).forEach(function (key) { drawn.push(parts[key].el); });
  });
  var tweens = own.anim.getChildren ? own.anim.getChildren(true, true, false) : [own.anim];
  // The entrance also empties these parts in one stroke on its first frame, and GSAP draws that
  // stroke once more on the next: after an Update it would empty the new values.
  var whole = own.anim;
  while (whole.parent && whole.parent !== gsap.globalTimeline) whole = whole.parent;
  if (whole !== own.anim) {
    tweens = tweens.concat(whole.getChildren(true, true, false).filter(function (tween) {
      return tweens.indexOf(tween) < 0 && tween.duration() === 0 && tween.startTime() === 0;
    }));
  }
  tweens.forEach(function (tween) {
    var stop = tween.targets().filter(function (el) { return !el.nodeType || !el.isConnected || drawn.indexOf(el) >= 0; });
    if (stop.length === tween.targets().length) tween.kill();
    else if (stop.length) tween.kill(stop);
  });
  var wait = Math.max(0, own.lead - played);
  return { wait: wait, time: left - wait };
}

// glideTo(): the new values are written; move there from what was drawn.
function glideTo(before) {
  var running = glideNow;
  var after = glideRead(true);
  if (!before || !after) return;
  var entrance = glideTakeEntrance(after);
${b.ordered ? `  // Colours follow the row order here, so a new order would swap them under a moving row.
  var order = function (board) { return board.rows.map(function (row) { return row.name; }).join('\\n'); };
  if (document.querySelector('${b.ordered}') && order(before) !== order(after)) { glideDrop(); if (entrance) glideWrite(after); return; }
` : ''}  if (!glideShown(entrance)) {                                 // off air, leaving or hidden: no motion,
    glideDrop();                                               // and nothing left half way
    if (running || entrance) glideWrite(after);
    else if (after.parts.ring0) glideSet(after.parts.ring0, after.parts.ring0.value);  // no rebuild draws the ring
    return;
  }
  var goal = glideGoal(after);
  if (running && running.goal === goal) {                      // the same values again: the glide on
    glideBind(running, after);                                 // screen keeps its clock and takes the
    glideDraw(running);                                        // rebuilt rows
    return;
  }
  var items = glideItems(before, after);
  glideDrop();
  if (!items.length) return;
  var speed = motionSpeed();
  var glide = { goal: goal, items: items, at: 0, tween: null };
  glideNow = glide;
  glideDraw(glide);                                            // hold what was drawn until the first frame
  glide.tween = gsap.to(glide, {
    at: 1,
    delay: entrance ? entrance.wait : 0,
    duration: Math.max(Math.min(${GLIDE_MAX_SECONDS}, glideSeconds / speed), entrance ? entrance.time : 0),
    ease: 'power3.out',                                        // no overshoot: never past either figure
    onUpdate: function () { if (glideNow === glide) glideDraw(glide); },
    onComplete: function () { if (glideNow === glide) glideLand(); },
    onInterrupt: function () { if (glideNow === glide) glideLand(); }  // killed from outside: land
  });
}

// glideSet(): draw one part - a figure, a ring, an opacity, or a width or place in percent.
function glideSet(part, value) {
  if (part.kind === 'text') part.el.textContent = value;
  else if (part.kind === 'ring') part.el.style.strokeDashoffset = value;
  else if (part.kind === 'fade') part.el.style.opacity = value;
  else part.el.style[part.kind] = value + '%';
}

// glideWrite(): put the new values on parts the rebuild left as they were drawn.
function glideWrite(board) {
  board.rows.map(function (row) {
    gsap.set(row.el, { x: 0, y: 0, opacity: 1 });
    return row.parts;
  }).concat([board.parts]).forEach(function (parts) {
    Object.keys(parts).forEach(function (key) {
      if (parts[key].kind !== 'fade') glideSet(parts[key], parts[key].value);
      else if (${b.when ?? 'true'}) glideSet(parts[key], 1);
    });
  });
}

// glideGoal(): the values a board is on its way to, as one string to compare.
function glideGoal(board) {
  function parts(p) { return Object.keys(p).map(function (key) { return p[key].kind === 'fade' ? '' : key + '=' + p[key].value; }).join(';'); }
  return board.rows.map(function (row) { return row.name + ':' + parts(row.parts); }).join('\\n') + '\\n' + parts(board.parts);
}

// glideItems(): every part whose drawn value is not its new one. Rows are matched by name; a row
// whose name is new in the place of one whose name is gone is that row, renamed.
function glideItems(before, after) {
  var items = [], old = {}, now = {};
  before.rows.forEach(function (row) { old[row.name] = row; });
  after.rows.forEach(function (row) { now[row.name] = row; });
  function compare(prefix, was, is, fresh) {
    Object.keys(is).forEach(function (key) {
      var part = is[key], from = was[key] ? was[key].value : !fresh ? part.value : part.kind === 'width' ? 0 : part.kind === 'text' ? '0' : part.value;
      var item = { key: prefix + key, kind: part.kind, el: part.el, from: from, to: part.value };
      if (part.kind === 'text') {
        if (from === part.value) return;
        item.toNumber = part.number;
        item.fromNumber = was[key] ? was[key].number : item.toNumber && { value: 0, before: item.toNumber.before, after: item.toNumber.after, group: '', decimals: 0, mark: '', plus: false };
        // Other words, or no single number: the new text stands at once.
        if (!item.toNumber || !item.fromNumber || item.fromNumber.before.trim() !== item.toNumber.before.trim() ||
            item.fromNumber.after.trim() !== item.toNumber.after.trim()) item.fromNumber = null;${b.typed ? `
        // A figure printed as typed may be a year, and a year does not count its way to another.
        else if (part.el.matches('${b.typed}') && /^(19|20)\\d\\d$/.test(from.trim()) && /^(19|20)\\d\\d$/.test(part.value.trim())) item.fromNumber = null;` : ''}
      } else if (Math.abs(from - part.value) < 0.005) return;
      items.push(item);
    });
  }
  after.rows.forEach(function (row, i) {
    var was = old[row.name] || (before.rows[i] && !now[before.rows[i].name] ? before.rows[i] : null);
    var from = was || { x: row.x, y: row.y, fade: 0, parts: {} };
    if (Math.abs(from.x - row.x) >= 1 || Math.abs(from.y - row.y) >= 1 || from.fade < 1) {
      items.push({ key: row.name + '/row', kind: 'row', el: row.el, x: from.x - row.x, y: from.y - row.y, fade: from.fade });
    }
    compare(row.name + '/', from.parts, row.parts, !was);
  });
  compare('/', before.parts, after.parts, false);
  return items;
}

// glideBind(): the rows were built again while the glide runs; its items take the new elements.
function glideBind(glide, after) {
  var at = {};
  after.rows.forEach(function (row) {
    at[row.name + '/row'] = row.el;
    Object.keys(row.parts).forEach(function (key) { at[row.name + '/' + key] = row.parts[key].el; });
  });
  Object.keys(after.parts).forEach(function (key) { at['/' + key] = after.parts[key].el; });
  glide.items.forEach(function (item) { item.el = at[item.key] || item.el; });
}

// glideDraw(): one frame. At the end it writes exactly the new values.
function glideDraw(glide) {
  var at = glide.at, end = at >= 1;
  glide.items.forEach(function (item) {
    if (item.kind === 'text') {
      glideSet(item, end || !item.fromNumber ? item.to
        : glideFigure(item.fromNumber, item.toNumber, item.fromNumber.value + (item.toNumber.value - item.fromNumber.value) * at));
    } else if (item.kind === 'row') {
      gsap.set(item.el, { x: end ? 0 : item.x * (1 - at), y: end ? 0 : item.y * (1 - at), opacity: end ? 1 : item.fade + (1 - item.fade) * at });
    } else {
      glideSet(item, end ? item.to : item.from + (item.to - item.from) * at);
    }
  });
}

// glideLand(): the glide ends on its new values, now. glideDrop(): it ends without drawing, for an
// Update that has just written newer ones.
function glideLand() {
  var glide = glideNow;
  if (!glide) return;
  glide.at = 1;
  glideDraw(glide);
  glideDrop();
}
function glideDrop() {
  var glide = glideNow;
  glideNow = null;
  if (glide && glide.tween) glide.tween.kill();
}
// A snap puts the graphic back to its first look before it composes the state it wants: the glide
// ends first, so it never draws over that.
if (typeof noacgResetGraphic === 'function') {
  var glideResetBase = noacgResetGraphic;
  noacgResetGraphic = function () { glideLand(); return glideResetBase.apply(this, arguments); };
}`;
}
