// ── Panel hug (SVG) ───────────────────────────────────────────────────────────
// The panel below grows with its text: a longer value widens it instead of shrinking the type,
// which is what a lower third wants (a board wants the opposite, and simply has no such
// function). Everything drawn PAST the panel's right edge travels with it, and the growth stops
// at the frame's safe margin - past that, the text fit shrinks whatever is still over.
// A row marked `hug` also closes the panel up around a SHORTER value, with the margin the design
// keeps beside its text; what is drawn right beside the panel comes with its edge.
// Remove this block and the graphic becomes a fixed one.
//
// One limit worth knowing: a follower travels by its transform ATTRIBUTE, and a CSS transform
// beats an attribute - so a layer the timeline animates in its own right (a per-layer stagger,
// say) stays where its animation puts it instead of travelling with the edge.
// Per rule, measured at rest and rebuilt on every pass: the element's drawn size, what travels
// with its edge, and the bound lines inside it. Indexed by the rule's position in the table.
var svgGrowRest = [];

/** The element a table row names, by the stamp it carries in the artwork. The stamp is a LIST -
 *  a panel that both widens and wraps is named by two rows - so the match is word-wise. */
function svgLayoutEl(token) {
  return document.querySelector('.__PREFIX__-art [__LAYOUT_EL_ATTR__~="' + token + '"]');
}

/** Screen px per unit of the space an element's own measurements are written in - the frame a
 *  drawn layer's transform lives in (svgFrameScale, which says why it is the basis vector's
 *  LENGTH), and for a PLACED line the painted-to-layout ratio, since that is the space its width
 *  and its slot are both measured in.
 *
 *  ASKED OF PANELS AND FOLLOWERS AS WELL AS LINES. Growth is decided in screen px and spent by
 *  writing a rect's width, a path's points or a follower's transform, all of which are user
 *  units - so this is the only conversion between the two, and svgFitPlaced has to answer
 *  correctly for a shape and not only for a line. */
function svgUserScale(el) {
  // Both defined in the fit block above.
  return svgFitPlaced(el) ? svgPlacedScale(el) : svgFrameScale(el);
}

/** THE ATTRIBUTES A RULE'S GROWTH WRITES, with the values they hold right now: sideways a
 *  rect's width, downwards its height - and its y as well when it grows UPWARD, because a
 *  rect extends from its own y. A panel drawn as a PATH (Illustrator's rounded rectangle) has
 *  no width to change, so the half of its points past the middle is shifted instead
 *  (svgShiftPathD), which keeps the corner radii exactly as drawn.
 *
 *  Read at rest it is the design, and svgGrowSet puts that back verbatim; read at apply time
 *  it is the design plus whatever an earlier rule of the same pass granted, which is what lets
 *  one panel carry both a widening row and a wrapping one. */
function svgGrowBase(rule, el, dir) {
  var base = {};
  var tag = (el.tagName || '').toLowerCase();
  if (tag === 'path') {
    base.d = el.getAttribute('d');
    return base;
  }
  if (tag === 'polygon') {
    base.points = el.getAttribute('points');
    return base;
  }
  var ax = svgGrowAxis(rule, el);
  base[ax.attr] = el.getAttribute(ax.attr);
  // A shape extends from its own origin, so growing towards the origin has to move it back by
  // the same amount - the rect's y when a panel gets taller upwards, its x when one gets wider
  // leftwards. Captured only in that case, so a graphic that grows the other way emits and
  // restores exactly the attributes it always did.
  if (ax.sign !== dir) base[ax.origin] = el.getAttribute(ax.origin);
  return base;
}

/** WHICH OF A SHAPE'S OWN AXES RUNS ALONG THE SCREEN AXIS THE RULE NAMES, and which way.
 *
 *  A rect has no width on the screen's axes - it has a width along ITS OWN x, and a transform
 *  decides where that points. Plates written as a portrait rect plus a rotation are what
 *  hand-drawn artwork looks like: the owner's quiz board writes all five of its plates that way,
 *  its question plate a 231x1233 rect turned -88.68 degrees to paint a 1238x259 band. Growing
 *  that plate's width attribute made the painted band 100 px TALLER for a rule that says "the
 *  panel gets wider" (measured 2026-09-03), because width ran down the band rather than across
 *  it.
 *
 *  So the attribute to grow is chosen by asking the element's own matrix which of its axes the
 *  rule's screen axis is: local +x lands on screen at (a, b), local +y at (c, d), and the axis
 *  with the larger component along the wanted direction is the one that runs that way. The sign
 *  says whether extending that attribute moves the far edge the way the rule wants to go, so a
 *  plate rotated the other way grows from its origin instead. Without a matrix it answers what
 *  it always answered. */
function svgGrowAxis(rule, el) {
  var want = rule.axis === 'y' ? 'y' : 'x';
  var fallback = want === 'y'
    ? { attr: 'height', origin: 'y', sign: 1 }
    : { attr: 'width', origin: 'x', sign: 1 };
  var m = el.getScreenCTM ? el.getScreenCTM() : null;
  if (!m) return fallback;
  var alongLocalX = want === 'y' ? m.b : m.a;
  var alongLocalY = want === 'y' ? m.d : m.c;
  if (Math.abs(alongLocalX) >= Math.abs(alongLocalY)) {
    return { attr: 'width', origin: 'x', sign: alongLocalX < 0 ? -1 : 1 };
  }
  return { attr: 'height', origin: 'y', sign: alongLocalY < 0 ? -1 : 1 };
}

/** Write a base back, attribute by attribute. A null value means the element never carried
 *  that attribute, so it is removed rather than written as "null". */
function svgGrowSet(el, base) {
  for (var k in base) {
    if (base[k] == null) el.removeAttribute(k);
    else el.setAttribute(k, base[k]);
  }
}

/** Grow one element by delta user units along "dir": a rect by arithmetic on its numbers (an
 *  upward grower moves its y as well, since a rect extends from there), a path or a polygon by
 *  shifting the points on the growing side of its own middle. */
function svgGrowElBy(rule, el, base, dir, delta) {
  // Which of the shape's OWN axes the rule's screen axis is, and which way along it: a plate
  // written as a portrait rect plus a rotation grows on the other one (svgGrowAxis).
  var ax = svgGrowAxis(rule, el);
  var tag = (el.tagName || '').toLowerCase();
  if (tag === 'path' || tag === 'polygon') {
    // A path and a polygon are both a list of points: one shifter each, one way to spend it.
    var attr = tag === 'path' ? 'd' : 'points';
    var shiftBy = tag === 'path' ? svgShiftPathD : svgShiftPoints;
    var bb = el.getBBox();
    var local = ax.attr === 'height' ? 'y' : 'x';
    var split = local === 'y' ? bb.y + bb.height / 2 : bb.x + bb.width / 2;
    // The shape's own points move along ITS axis, so the screen direction the rule wants is
    // spent through the sign that axis lands on. Growing from the MIDDLE is the same shift run
    // once each way for half the width: the split is the shape's own middle and a symmetric
    // shift never moves it, so the second pass still finds the same two halves.
    if (dir === 0) {
      var half = shiftBy(base[attr], local, split, 1, delta / 2);
      el.setAttribute(attr, shiftBy(half, local, split, -1, delta / 2));
      return;
    }
    el.setAttribute(attr, shiftBy(base[attr], local, split, dir * ax.sign, delta));
    return;
  }
  el.setAttribute(ax.attr, String((parseFloat(base[ax.attr]) || 0) + delta));
  // FROM THE MIDDLE: delta is the whole width gained, so the origin moves back by half of it
  // and the shape's own centre does not move. One way, the origin moves the whole way or not at
  // all, depending on which side the growth is spent on.
  var back = dir === 0 ? delta / 2 : ax.sign !== dir ? delta : 0;
  if (back) el.setAttribute(ax.origin, String((parseFloat(base[ax.origin]) || 0) - back));
}

/** WHICH WAY A RULE GROWS: +1 towards the frame's right or bottom, -1 towards its left or top,
 * and 0 for a panel that widens BOTH WAYS from its own middle.
 *
 * SIDEWAYS the text answers it. A START-ANCHORED line gains room only to its RIGHT - its room
 * was measured from where it was drawn out to the panel's far edge - so the panel widens
 * rightward whatever else is true of the composition, and every lower third is that case.
 *
 * A line the designer CENTRED (or set against the right) takes its room from the BOX INSTEAD,
 * so it gains from whichever edge moves - and then a panel that widens one way only would slide
 * out from under its own composition. It widens from its MIDDLE, which is the same rule the
 * text already keeps inside its box, one level up: a block drawn in the middle grows both ways.
 * The owner's quiz plate is drawn 212 px in from the left and 120 from the right, so mirroring
 * the left margin onto the right put the ceiling 92 px BEHIND the plate's own right edge and
 * "the panel gets wider" did nothing at any value (measured 2026-09-03). From the middle it
 * gains the nearer margin twice over, and the offset he drew survives.
 *
 * DOWNWARDS nothing ties it, so the panel grows AWAY FROM THE FRAME EDGE IT IS ANCHORED TO -
 * the nearer of the two. A lower third is drawn against the frame's BOTTOM (130px below it and
 * 760 above, on the shipped Illustrator sample), so it gets taller UPWARDS, into empty screen,
 * and the edge the designer composed against never moves.
 *
 * That was the whole reason "the text wraps onto more lines" did nothing on the archetypal
 * file (owner walk, 2026-08-29): growth was always downward and the cap mirrored the inset from
 * the frame's TOP, which put the ceiling 630px ABOVE the panel's own bottom edge. Every lower
 * third therefore measured ZERO room to grow, the wrap rung had nowhere to go, and the ladder
 * fell straight through to shrinking - the one rung the owner ruled must come last.
 */
function svgGrowDir(rule, el, frame) {
  var box = el.getBoundingClientRect();
  if (rule.axis !== 'y') {
    // ONE line that reads its room from the panel's far edge settles it: that line needs the far
    // edge to move, and nothing else about the composition can outvote it. align.width is set
    // exactly for the lines whose room is the box's own inside (measureSvgRoom), and a PENNED
    // line is bounded by a neighbour rather than by the panel, so it votes for neither.
    var lines = svgLinesInside(rule, el);
    // A line holding nothing has no place of its own to read, and still says which way it was set.
    if (!lines.length) lines = svgBlankLines(el);
    if (!lines.length) return 1;
    for (var i = 0; i < lines.length; i++) {
      var a = svgFitAlign[lines[i].id];
      var room = svgFitRoom[lines[i].id];
      if (!a || !(a.width > 0) || (room && room.penned)) return 1;
    }
    // AND THE MIDDLE ONLY WHERE THERE IS ROOM IN IT. Growing from the middle is bounded by the
    // NEARER margin, so a panel drawn hard against one frame edge has none at all - and a panel
    // that could have widened 400 px into the empty half of the screen would then do nothing,
    // which is the complaint this whole change answers, moved onto a different composition.
    // Where the composition can be kept it is kept; where it cannot, the panel grows the way
    // there is room to.
    var middle = svgGrowRoom(rule, el, frame, 0);
    var right = svgGrowRoom(rule, el, frame, 1);
    var left = svgGrowRoom(rule, el, frame, -1);
    if (middle >= Math.max(right, left)) return 0;
    return right >= left ? 1 : -1;
  }
  return frame.bottom - box.bottom < box.top - frame.top ? -1 : 1;
}

/** THE FURTHEST THE GROWING EDGE MAY REACH, in screen px on the frame's own axis.
 *
 * GROWTH IS SYMMETRICAL (owner, 2026-08-26): the margin the design keeps on the side the element
 * is ANCHORED to is mirrored onto the side it grows towards, so a banner drawn 150px in from the
 * left stops 150px short of the right and the graphic keeps the composition it was drawn with.
 * The rule's own safe margin is the floor, for a panel drawn hard against its edge. An inset is
 * never negative, so this can never permit growth past the frame - "we cannot have templates
 * outgrow the screen" is structural here rather than a number somebody has to keep right.
 */
function svgGrowCap(rule, el, frame, dir) {
  var box = el.getBoundingClientRect();
  if (rule.axis !== 'y') {
    var mirroredX = dir < 0 ? frame.right - box.right : box.left - frame.left;
    var marginX = svgCapMargin(rule, frame.width, mirroredX);
    return dir < 0 ? frame.left + marginX : frame.right - marginX;
  }
  var mirroredY = dir < 0 ? frame.bottom - box.bottom : box.top - frame.top;
  var marginY = svgCapMargin(rule, frame.height, mirroredY);
  return dir < 0 ? frame.top + marginY : frame.bottom - marginY;
}

/** THE MARGIN THE GROWING EDGE KEEPS, in screen px: the author's own cap where the table carries
 *  one, else the design's mirrored margin.
 *
 *  A CAP REPLACES THE MIRRORED MARGIN RATHER THAN TIGHTENING IT, so it moves the limit either
 *  way: a smaller number than the design drew grants the element MORE room, which is the point -
 *  a plate drawn hard under something has almost no mirrored margin, and the reader dragging the
 *  line down is how it gets any. The one thing a cap cannot do is loosen the SAFE margin, so a
 *  declared cap can no more reach the screen's edge than a derived one can
 *  (docs/TEXT_BOX_BINDING.md, rung 4).
 *
 *  The span is the frame on this rule's axis, and the mirrored margin is the one the design left
 *  on the side the element is anchored to. A panel growing from its MIDDLE mirrors nothing -
 *  both its sides are the same side - and passes zero, which leaves the safe margin standing
 *  exactly as it did before caps existed. */
function svgCapMargin(rule, span, mirrored) {
  return Math.max(rule.cap != null ? span * rule.cap : mirrored, span * rule.safe);
}

/** EVERYTHING THAT MOVES WHEN THIS PANEL GROWS, as one screen rectangle: the panel and every
 *  layer that travels with it. The room measurement is taken from THIS box rather than from the
 *  panel's own edge, because the margin the cap keeps has to be kept by whatever ends up nearest
 *  the frame - and on a board where four answer plates are declared followers of the question,
 *  that is an answer plate, not the question.
 *
 *  MEASURED 2026-09-08 on the owner's quiz board: the question's plate had 384px of room to its
 *  own mirrored margin and 49px to the margin its lowest follower would have to keep. The offer
 *  read the first number, so the fit wrapped into 384px of height the apply could only deliver
 *  by pushing the bottom answer 48px off the board.
 *
 *  The followers are read once at rest (svgRestOneRule), so this is arithmetic on the same
 *  settled list the apply moves - never a second opinion about who travels. */
function svgMovingBox(rest, box) {
  var out = { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
  var list = ((rest && rest.followers) || []).concat((rest && rest.cuts) || []);
  for (var i = 0; i < list.length; i++) {
    var r = svgDrawnRect(list[i].el, true);
    if (!(r.width > 0) || !(r.height > 0)) continue;
    if (r.left < out.left) out.left = r.left;
    if (r.right > out.right) out.right = r.right;
    if (r.top < out.top) out.top = r.top;
    if (r.bottom > out.bottom) out.bottom = r.bottom;
  }
  return out;
}

/** How much room the cap still leaves this element, in screen px - never negative.
 *
 *  For a panel widening from its MIDDLE this is the TOTAL width it may gain, half spent on each
 *  side, and the bound is the NEARER of its two margins so the offset the designer drew survives
 *  the growth instead of being flattened onto the frame's centre.
 *
 *  The resting reading is optional for one caller only: svgGrowDir asks this while it is still
 *  DECIDING which way the panel grows, which is what settles who the followers are. Every caller
 *  that grows - or offers height to the fit - passes it, so the offer and the apply read one law
 *  rather than two. They read it at different moments on purpose: the offer at rest, before any
 *  rule has grown (growSvgLayout), and the apply live, so a rule running after another has moved
 *  these layers sees where they now are. */
function svgGrowRoom(rule, el, frame, dir, rest) {
  // A CUT rule measured its room once, at rest, off the whole artwork it moves (svgCutRoom).
  if (rest && rest.cutRoom != null) return rest.cutRoom;
  return Math.min(svgFrameRoom(rule, el, frame, dir, rest), rest ? rest.slopeGap : svgSlopeGap(rule, el, dir, null, frame));
}

/** The same room read off the frame alone: the cap, and nothing drawn in the way. */
function svgFrameRoom(rule, el, frame, dir, rest) {
  var box = svgMovingBox(rest, el.getBoundingClientRect());
  if (dir === 0) {
    var nearer = Math.min(box.left - frame.left, frame.right - box.right);
    return Math.max(0, 2 * (nearer - svgCapMargin(rule, frame.width, 0)));
  }
  var cap = svgGrowCap(rule, el, frame, dir);
  var edge = rule.axis === 'y'
    ? (dir < 0 ? box.top : box.bottom)
    : (dir < 0 ? box.left : box.right);
  return Math.max(0, (cap - edge) * dir);
}

/** HOW FAR A PANEL ON A SLOPE MAY GROW BEFORE IT MEETS WHAT DOES NOT TRAVEL WITH IT (#3812), in
 *  screen px. Nothing drawn in a rotated space follows a growing edge (svgCollectFollowers), so a
 *  tilted scoreboard grew down behind the strip drawn under it and carried its team names onto the
 *  strip's text. The gap is read in the panel's own frame, on the axis that grows, to whatever is
 *  drawn past the growing edge and across from it. `rest.followers` do travel. A panel that a
 *  second rule widens is across from everything its widest pose is (svgRestSlopes
 *  reads that rule first). A panel in a space that is not rotated is not asked. */
function svgSlopeGap(rule, el, dir, rest, frame) {
  var space = el.parentNode && el.parentNode.getScreenCTM ? el.parentNode.getScreenCTM() : null;
  if (!space || Math.abs(space.b) <= Math.abs(space.a) * 0.001) return Infinity;
  if (dir === 0) return 2 * Math.min(svgSlopeGap(rule, el, 1, rest, frame), svgSlopeGap(rule, el, -1, rest, frame));
  var ax = svgGrowAxis(rule, el);
  var y = ax.attr === 'height';
  var on = dir * ax.sign;
  var own = el.getBBox();
  var lo = y ? own.x : own.y;
  var hi = lo + (y ? own.width : own.height);
  var edge = y ? (on > 0 ? own.y + own.height : own.y) : (on > 0 ? own.x + own.width : own.x);
  var m = el.getScreenCTM();
  var alongX = Math.sqrt(m.a * m.a + m.b * m.b);
  var alongY = Math.sqrt(m.c * m.c + m.d * m.d);
  for (var k = 0; rule.axis === 'y' && k < NOACG_LAYOUT.rules.length; k++) {
    var wide = NOACG_LAYOUT.rules[k];
    if (wide.axis === 'y' || svgLayoutEl(wide.el) !== el || !svgGrowRest[k]) continue;
    var far = svgGrowRoom(wide, el, frame, svgGrowRest[k].dir, svgGrowRest[k]) / (y ? alongX : alongY);
    var way = svgGrowRest[k].dir * svgGrowAxis(wide, el).sign;
    if (way >= 0) hi += way ? far : far / 2;
    if (way <= 0) lo -= way ? far : far / 2;
  }
  var gap = Infinity;
  var art = document.querySelector('.__PREFIX__-art');
  var others = art.querySelectorAll('text, image, ' + SVG_DRAWN_RECT + ', path, polygon, ellipse, circle');
  for (var i = 0; i < others.length; i++) {
    var o = others[i];
    if (o === el || svgTravelsWith(rest, o)) continue;
    var b = svgSlopeBox(o, el, rule.axis === 'y');
    if (!b) continue;
    if ((y ? b.right : b.bottom) < lo + 1 || (y ? b.left : b.top) > hi - 1) continue;
    var past = y ? (on > 0 ? b.top - edge : edge - b.bottom) : (on > 0 ? b.left - edge : edge - b.right);
    if (past > -1 && past < gap) gap = Math.max(0, past);
  }
  return gap * (y ? alongY : alongX);
}

/** Is this layer one of the rule's followers, or drawn inside one? */
function svgTravelsWith(rest, o) {
  for (var i = 0; rest && i < rest.followers.length; i++) if (rest.followers[i].el.contains(o)) return true;
  return false;
}

/** One drawn thing's box in the panel's frame. A BOUND line answers by its anchor, never by the
 *  value it holds now: at its drawn width for a panel growing towards its end (svgDrawnRect says
 *  why), and across the whole room it may fill (`filled`) for one growing towards its side. */
function svgSlopeBox(o, el, filled) {
  var room = svgFitRoom[o.id];
  var w = svgFitWidths[o.id];
  var shown = svgTurnedLocal(o, el);
  if (!shown || w == null || !svgFitAlign[o.id] || svgFitPlaced(o)) return shown;
  if (filled && room) w = Math.max(w, room.width);
  var ob = o.getBBox();
  var h = svgFitAlign[o.id].band ? svgFitAlign[o.id].h : getComputedStyle(o).textAnchor;
  var x = h === 'middle' ? ob.x + (ob.width - w) / 2 : h === 'end' ? ob.x + ob.width - w : ob.x;
  return svgMapRect(el.getScreenCTM().inverse().multiply(o.getScreenCTM()), x, ob.y, w, ob.height, null);
}

/** Put the artwork back exactly as drawn, so every measurement starts from the design. The
 *  resting value is the set of base ATTRIBUTES the growth writes - a rect's width figure, a
 *  path's drawn data, an upward grower's y as well - so every kind restores verbatim. The
 *  bound LINES restore too: a wrapped block was lifted (or pushed) to keep the stack against
 *  the edge the panel is anchored to, and that travel is undone here like any other. */
function svgLayoutRest() {
  svgGrowPushes = [];
  svgGrowTravel = [];
  svgGrowStretch = [];
  for (var i = 0; i < NOACG_LAYOUT.rules.length; i++) {
    var rule = NOACG_LAYOUT.rules[i];
    var rest = svgGrowRest[i];
    var el = svgLayoutEl(rule.el);
    if (!el) continue;
    if (!rest) { rest = svgGrowRest[i] = { base: null, dir: 1, followers: [], cuts: [], texts: [], textBase: [] }; }
    if (rest.base === null) rest.base = svgGrowBase(rule, el, rest.dir);
    svgGrowSet(el, rest.base);
    for (var j = 0; j < rest.followers.length; j++) {
      var f = rest.followers[j];
      if (f.mode === 'grow') svgGrowSet(f.el, f.base);
      else if (f.base === null) f.el.removeAttribute('transform');
      else f.el.setAttribute('transform', f.base);
    }
    for (var c = 0; c < (rest.cuts || []).length; c++) svgCutRest(rest.cuts[c]);
    for (var t = 0; t < rest.textBase.length; t++) {
      var tb = rest.textBase[t];
      if (tb.base === null) tb.el.removeAttribute('transform');
      else tb.el.setAttribute('transform', tb.base);
    }
  }
  svgFitExtra = {};
  svgFitShift = {};
  // AND EVERY LINE BACK ON ITS RESTING ANCHOR, at the drawn size and on one line, holding the
  // value it has now. The next pass reads which lines a panel holds off where each one stands
  // (svgLinesInside), and the last pass left its own answer on the node: an anchor moved by the
  // panel's growth, a size, a squeeze, a wrap. A line that pass had carried past its panel's
  // edge then read as outside it, and the same value grew the panel on one update and not on
  // the next (#1143). A placed line has no anchor or wrap of its own, only a size and a squeeze. A line that is not
  // laid out is left as it is: no panel can count it, and the fit would skip it, owed, leaving it
  // flattened.
  var lines = svgFitNodes();
  for (var k = 0; k < lines.length; k++) {
    var line = lines[k];
    if (!svgFitRoom[line.id] || !svgFitLaidOut(line)) continue;
    svgSetSize(line, '');
    svgUnsqueeze(line);
    if (svgFitPlaced(line)) continue;
    if (svgWrappedBlock(line)) line.textContent = svgFitValue(line);
    svgApplyAnchor(line, svgFitRoom[line.id]);
  }
}

/** WHERE A BOUND LINE STANDS SIDEWAYS, in screen px, whatever value it holds now. At rest a line
 *  is on its anchor at the drawn size but carries the CURRENT value, so its rectangle runs as far
 *  as the value does: an end-anchored label beside a panel, holding a long value, reached back
 *  across the panel's edge and stopped counting as past it, so the panel grew under it (#3666).
 *
 *  Two readings, from the same anchor. DRAWN is the text the designer drew, which is what decides
 *  which side of an edge the line is on. PAINTED is the most the fit will paint there - the value
 *  as it stands, never wider than the room measured for it - which is what the cap has to keep
 *  inside the frame once the line travels (svgMovingBox). Anything that is not a bound <text>
 *  with an alignment, a placed line, a hidden one and a tilted one answer their own rectangle. */
function svgDrawnRect(el, painted) {
  var r = el.getBoundingClientRect();
  var out = { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  var id = el.id;
  if ((el.tagName || '').toLowerCase() !== 'text' || !svgFitAlign[id] || svgFitWidths[id] == null) return out;
  // A hidden line (a state not entered) has no box to place, and a tilted one has no sideways
  // width that its drawn length gives: both answer what is on screen.
  if (!(r.width > 0) || !(r.height > 0) || svgFitPlaced(el)) return out;
  var m = el.getScreenCTM ? el.getScreenCTM() : null;
  if (m && (Math.abs(m.b) > 1e-6 || Math.abs(m.c) > 1e-6)) return out;
  // The widths are in the line's OWN units, so its own transform scales them too: the parent's
  // scale alone (svgUserScale) read a line drawn at scale(2) as half its width. Unrotated, as
  // checked above, so the scale is the matrix's own.
  var scale = m && m.a ? Math.abs(m.a) : svgUserScale(el);
  var w = svgFitWidths[id] * scale;
  // The most the fit paints: the value, never wider than its room and any panel's grant to it
  // (a grant is in the parent's units, svgFitExtra).
  if (painted) {
    w = svgFitRoom[id]
      ? Math.min(r.width, svgFitRoom[id].width * scale + (svgFitExtra[id] || 0) * svgUserScale(el))
      : r.width;
  }
  var h = svgFitAlign[id].h;
  // A line measured in no box keeps the default alignment, so the anchor the file STATES is read.
  if (!svgFitAlign[id].band) h = getComputedStyle(el).textAnchor || 'start';
  out.left = h === 'middle' ? (r.left + r.right - w) / 2 : h === 'end' ? r.right - w : r.left;
  out.right = out.left + w;
  out.width = w;
  return out;
}

// WHAT TRAVELS, when the table does not say. A shape drawn entirely past the growing edge has
// to move with it or the gap the designer left would close. A GROUP that straddles the edge is
// looked inside instead of moved whole - half of it belongs on each side. A straddling SHAPE is
// left alone: it is either the growing element itself or something drawn across the boundary,
// and moving it would tear the artwork. A rotated or skewed space is skipped for the same
// reason.
//
// This is a fair guess SIDEWAYS and a poor one DOWNWARDS: below a panel sit things that should
// move, things that should stretch, and things pinned to the frame that must stay, and no
// measurement separates them (plan §6c). So a rule that means it lists its followers, and this
// is only what an unlisted one falls back to.
function svgCollectFollowers(node, grower, edge, axis, dir, out) {
  var kids = node.children;
  for (var i = 0; i < kids.length; i++) {
    var el = kids[i];
    if (el === grower) continue;
    // A GROUP HOLDING THE PANEL straddles its edge by definition, so it is looked inside like any
    // other straddler. Figma wraps the whole frame in one clip group, and skipping it left a panel
    // with nothing to travel: the plate grew under the headline drawn beside it (#3666).
    if (el.contains && el.contains(grower)) {
      if (el.children && el.children.length) svgCollectFollowers(el, grower, edge, axis, dir, out);
      continue;
    }
    var box = el.getBoundingClientRect ? svgDrawnRect(el, false) : null;
    if (!box || (box.width === 0 && box.height === 0)) continue;
    // "Past the growing edge" reads from the edge OUTWARDS, so it flips with the direction: a
    // panel growing up pushes what is drawn ABOVE it, exactly as one growing down pushes what
    // is below.
    var lo = axis === 'y' ? box.top : box.left;
    var hi = axis === 'y' ? box.bottom : box.right;
    var beyond = dir < 0 ? hi <= edge + 0.5 : lo >= edge - 0.5;
    var straddles = dir < 0 ? lo < edge - 0.5 : hi > edge + 0.5;
    if (beyond) {
      var ctm = el.parentNode.getScreenCTM ? el.parentNode.getScreenCTM() : null;
      if (ctm && (ctm.b || ctm.c)) continue;    // rotated/skewed: not ours to move
      out.push({ el: el, base: el.getAttribute('transform'), mode: 'move' });
    } else if (straddles && el.children && el.children.length) {
      svgCollectFollowers(el, grower, edge, axis, dir, out);
    }
  }
}

/** FURNITURE THAT SPANS THE PANEL on the growing axis - an accent rail down a banner's edge, a
 *  tint band behind it - drawn to the panel's own two edges. It is neither past the growing
 *  edge (so it never travels) nor the panel itself, and left alone it simply stops covering the
 *  part the panel gained: the shipped lower third's amber rail is drawn 760-950 exactly like
 *  its plate, so a plate that grew upward showed 67px of un-railed edge. A shape that spans the
 *  panel GROWS with it instead. Only a shape, and only one that really reaches both edges. */
function svgCollectSpanners(art, rule, grower, panel, dir, out) {
  var shapes = art.querySelectorAll(SVG_DRAWN_RECT + ', path, polygon, ellipse, circle');
  var axis = rule.axis === 'y' ? 'y' : 'x';
  var tol = Math.max(2, (axis === 'y' ? panel.height : panel.width) * 0.02);
  for (var i = 0; i < shapes.length; i++) {
    var el = shapes[i];
    if (el === grower || el.contains(grower) || grower.contains(el)) continue;
    var r = el.getBoundingClientRect();
    if (!(r.width > 0) || !(r.height > 0)) continue;
    if (r.width * r.height >= panel.width * panel.height) continue;   // that IS the panel
    if (axis === 'y') {
      if (Math.abs(r.top - panel.top) > tol || Math.abs(r.bottom - panel.bottom) > tol) continue;
      if (r.right < panel.left + 1 || r.left > panel.right - 1) continue;
    } else {
      if (Math.abs(r.left - panel.left) > tol || Math.abs(r.right - panel.right) > tol) continue;
      if (r.bottom < panel.top + 1 || r.top > panel.bottom - 1) continue;
    }
    // ONLY WHAT CAN ACTUALLY BE STRETCHED. A circle or an ellipse spans a panel as readily as a
    // rail does and carries none of the attributes growing writes, so collecting one bought a
    // follower that could not do the thing it was collected for. A polygon grows by its points.
    if (!svgCanGrow(rule, el)) continue;
    // ALREADY SPOKEN FOR - by identity, and by CONTAINMENT either way. A group the author
    // declared travels whole, so a rail inside it would otherwise be granted the group's
    // translate AND a stretch of its own, landing a full grant from the design at the wrong
    // size. svgCollectFollowers descends into a straddling group for the same reason.
    var listed = false;
    for (var j = 0; j < out.length; j++) {
      var o = out[j].el;
      if (o === el || (o.contains && (o.contains(el) || el.contains(o)))) listed = true;
    }
    if (!listed) out.push({ el: el, base: svgGrowBase(rule, el, dir), mode: 'grow' });
  }
}

/** The followers of one rule: the DECLARED list when there is one, else the derivation. */
function svgFollowersOf(rule, el, edge, dir) {
  var axis = rule.axis === 'y' ? 'y' : 'x';
  var out = [];
  if (rule.followers && rule.followers.length) {
    for (var i = 0; i < rule.followers.length; i++) {
      var node = svgLayoutEl(rule.followers[i].el);
      if (!node) continue;
      // A DECLARED 'grow' IS DEMOTED HERE, not at apply time, because the two modes keep
      // different KINDS of resting pose: growing remembers an attribute map, travelling
      // remembers the transform string. Demoted later, the layer travelled with the attribute
      // map as its base and svgTravel wrote 'translate(...) [object Object]' - which Blink
      // discards whole, taking the transform the designer wrote with it, and svgLayoutRest then
      // restored the size it never changed rather than the transform it destroyed. Deciding the
      // mode before the pose is captured is what keeps "a layer that cannot grow travels
      // instead" (svgCanGrow) true rather than merely intended.
      var mode = rule.followers[i].mode === 'grow' && svgCanGrow(rule, node) ? 'grow' : 'move';
      var base = mode === 'grow' ? svgGrowBase(rule, node, dir) : node.getAttribute('transform');
      out.push({ el: node, base: base, mode: mode });
    }
    return out;
  }
  var art = document.querySelector('.__PREFIX__-art');
  if (art) svgCollectFollowers(art, el, edge, axis, dir, out);
  return out;
}

/** WHERE A LINE IS ANCHORED SIDEWAYS, in screen px - the one point on it a longer value cannot
 *  move. A start-anchored line keeps its left edge and grows right; an end-anchored one keeps
 *  its right; a CENTRED one keeps only its middle and grows both ways. The alignment is the one
 *  the design was read for (svgAlignOf), so this asks the artwork rather than guessing. */
function svgAnchorX(el, r) {
  var align = svgFitAlign[el.id];
  var h = align && align.h;
  if (h === 'middle') return (r.left + r.right) / 2;
  if (h === 'end') return r.right;
  return r.left;
}

/** THE FOLLOWERS OF A PANEL THAT WIDENS FROM ITS MIDDLE, each tagged with the side it travels
 *  on. A one-way rule has one moving edge and therefore one set; this has two, and a layer drawn
 *  past the left edge has to travel LEFT while one past the right travels right, or half the
 *  artwork closes in on the panel it was drawn beside. */
function svgSidedFollowers(rule, panel, box) {
  var out = [];
  var sides = [{ edge: box.right, side: 1 }, { edge: box.left, side: -1 }];
  var declared = rule.followers && rule.followers.length;
  for (var s = 0; s < sides.length; s++) {
    var got = svgFollowersOf(rule, panel, sides[s].edge, sides[s].side);
    for (var i = 0; i < got.length; i++) {
      var f = got[i];
      var listed = false;
      for (var j = 0; j < out.length; j++) if (out[j].el === f.el) listed = true;
      if (listed) continue;
      if (!declared) f.side = sides[s].side;
      else {
        // A declared list comes back whole for EITHER edge, so its side is read off the artwork:
        // which half of the panel the layer was drawn past.
        var mid = svgDrawnRect(f.el, false);
        f.side = (mid.left + mid.right) / 2 < (box.left + box.right) / 2 ? -1 : 1;
      }
      // THE RESTING POSE IS CAPTURED FOR THE RULE'S OWN DIRECTION, never the side it was found
      // on. A stretching follower is grown by svgApplyGrowth with dir 0, which writes its origin
      // back as well as its size - so a base captured for a one-way direction is missing the one
      // attribute the restore then needs, and the layer walks half a grant further from the
      // design on every pass. svgLayoutRest may only ever put the artwork back exactly as drawn.
      if (f.mode === 'grow') f.base = svgGrowBase(rule, f.el, 0);
      out.push(f);
    }
  }
  return out;
}

/** IS THIS LINE IN A BOX OF ITS OWN THAT THIS GROWTH LEAVES AS DRAWN (#3812)? A word on a chip
 *  drawn inside a wide card sits on the card's rows too, but its room is the chip's, and the card
 *  widening gives the chip nothing. Counted among the card's lines, it was handed the card's
 *  growth, ran out of its chip and painted over the headline beside it. A box reaching both of
 *  the panel's edges on the growing axis is the panel's own furniture and grows with it
 *  (svgCollectSpanners), as does one the author listed to grow, so a line there still counts.
 *  A cut line widens whatever it crosses, so it is not asked. */
function svgBoxedApart(rule, el, line) {
  var own = svgFitPanelOf[line.id];
  if (!own || own === el || rule.cut != null) return false;
  for (var i = 0; rule.followers && i < rule.followers.length; i++) {
    if (rule.followers[i].mode === 'grow' && svgLayoutEl(rule.followers[i].el) === own) return false;
  }
  var p = el.getBoundingClientRect();
  var r = own.getBoundingClientRect();
  var y = rule.axis === 'y';
  var tol = Math.max(2, (y ? p.height : p.width) * 0.02);
  return y ? r.top > p.top + tol || r.bottom < p.bottom - tol : r.left > p.left + tol || r.right < p.right - tol;
}

/** Which bound lines live inside the growing element: the ones ANCHORED inside it, on its own
 *  rows. They are what drives the growth - the copy the element has to hold.
 *
 *  ANCHORED, not "starting inside it" (owner walk, 2026-09-03). A line's left edge is only
 *  fixed while the line is anchored to it. His question is centred in its plate, so a long
 *  value grows the block both ways, its left edge leaves the plate, and the line dropped out of
 *  its own panel's list at exactly the value that needed the panel's room - so the wrap rung
 *  lost its height and the answer depended on which value had been typed before. "Sometimes it
 *  gets smaller; sometimes it works and goes to the next line" was that, and nothing else. */
function svgLinesInside(rule, el) {
  var level = el.getBoundingClientRect();
  var nodes = svgFitNodes();
  var out = [];
  var drawnBox = el.hasAttribute('data-noacg-area');
  for (var i = 0; i < nodes.length; i++) {
    // A line the author SET in a box is that box's and no other's; a drawn box holds only the
    // lines it was set for.
    var set = svgSaidBox(nodes[i].id);
    if (set) {
      if (set === el) out.push(nodes[i]);
      continue;
    }
    if (drawnBox || svgBoxedApart(rule, el, nodes[i])) continue;
    var r = nodes[i].getBoundingClientRect();
    var box = level;
    // On the panel's own slope both are read in the line's frame: the screen box of a long value on
    // a tilted panel is mostly slope, and the panel lost the very line that had to grow it.
    // A line with no box of its own (cleared) has none to read there.
    var own = svgTilted(nodes[i]) && svgSameSlope(el, nodes[i]) ? svgTurnedLocal(nodes[i], nodes[i]) : null;
    if (own) {
      r = own;
      box = svgLocalBox(el, nodes[i]);
    }
    // ON the panel's rows the way the fit's sitting-on test reads it (svgSitsOnOf): at least half
    // the line's height inside them, so a line that only grazes a panel is not its text.
    var sameRows = Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top) >= r.height / 2;
    var x = svgAnchorX(nodes[i], r);
    // The tolerance is on BOTH edges. It used to be on the left alone, which was invisible while
    // the x being tested was a line's left edge - that can never sit on the panel's right edge -
    // and became a hole the moment it became the line's ANCHOR: an end-anchored line is anchored
    // exactly at its plate's right edge, so a rounding tick dropped it out of its own panel's
    // list and the panel then never grew for the copy it holds.
    // A line starting a little LEFT of its panel still sits on it, within half its own height:
    // the fit's loose panel test (svgFitContainer) and the mapping step's `lineSitsIn` say so too.
    if (sameRows && x >= box.left - Math.max(1, r.height / 2) && x < box.right + 1) out.push(nodes[i]);
  }
  return out;
}

/** These lines from the top one down. On a slope they share, along that slope: a long title's screen
 *  box reaches over a short label above it, and read as the first line it pushed the label down
 *  into itself. */
function svgTopFirst(lines) {
  var first = lines[0];
  var sloped = !!first && svgTilted(first);
  for (var i = 1; sloped && i < lines.length; i++) sloped = svgSameSlope(lines[i], first);
  var at = lines.map(function (line) {
    return { line: line, top: sloped ? svgLocalBox(line, first).top : line.getBoundingClientRect().top };
  });
  at.sort(function (a, b) { return a.top - b.top; });
  return at.map(function (one) { return one.line; });
}

// WHAT HAS GROWN THIS PASS, and by how much: what a layer drawn past more than one panel needs to
// know (svgPushed).
var svgGrowPushes = [];
// What each layer has travelled this pass, by reason, so one move never writes over another (svgTravel).
var svgGrowTravel = [];
// How much each shape shared by plates that fit their text has been stretched this pass (svgStretchShared).
var svgGrowStretch = [];

// THE PLATFORM'S OWN BADGE for a moment the design did not draw (behaviourRuntime.ts noacgDefaultEl,
// "Locked in") is pinned to the artwork's corner: no growth moves it and it bounds none. Read as a
// layer of the design, it stood past a plate's edge at the frame's margin and left the plate no room,
// so a grown answer shrank back while the badge showed (#4254). So it is off while the layout is
// read and grown. A default drawn on a ROW is named with its row's key ("answer.correct/A") and
// stays: it travels with that row.
function growSvgLayout() {
  var badges = [].slice.call(document.querySelectorAll('.__PREFIX__-art .__PREFIX__-on[data-noacg-default]:not([data-noacg-default*="/"])'));
  badges.forEach(function (badge) { badge.classList.remove('__PREFIX__-on'); });
  svgGrowDesign();
  badges.forEach(function (badge) { badge.classList.add('__PREFIX__-on'); });
}
function svgGrowDesign() {
  svgLayoutRest();
  // WHO TRAVELS, AND WHICH LINES ARE INSIDE - read for EVERY rule while the artwork is still at
  // rest, before any of them has moved. A panel that both widens and wraps carries TWO rows on
  // one element, and a follower whose transform were captured after the first row had already
  // translated it would record that translation as its resting pose - so the artwork would never
  // come back to the design, which is the one thing this may not do.
  for (var i = 0; i < NOACG_LAYOUT.rules.length; i++) svgRestOneRule(NOACG_LAYOUT.rules[i], i);
  svgRestSlopes('x');
  svgRestSlopes('y');
  // THE HEIGHT ON OFFER IS READ AT REST, BEFORE ANY RULE HAS GROWN - which is what its own
  // doctrine says it is (svgOfferHeights: "measured on the artwork at rest"). Read after the
  // sideways rules had run, a panel carrying BOTH rows offered a ceiling measured against
  // itself already widened, so the wrap rung's room moved with the value that was in the node.
  // Small on a straight panel and not on a tilted one, and either way it is the one thing this
  // module may not do.
  svgOfferHeights();
  // WHAT CLOSES UP GOES FIRST, so a plate beside a short one widens into the room that leaves.
  var needs = NOACG_LAYOUT.rules.map(svgGrowNeed);
  for (var r = 0; r < needs.length; r++) if (needs[r] < 0) growOneRule(NOACG_LAYOUT.rules[r], r, needs[r]);
  for (var w = 0; w < needs.length; w++) if (needs[w] !== null && needs[w] >= 0) growOneRule(NOACG_LAYOUT.rules[w], w, needs[w]);
}

/** What stops each panel on a slope, read once at rest so the offer and the apply spend the same
 *  gap: the widening rules first, because a panel's height is asked across its widest. */
function svgRestSlopes(axis) {
  var art = document.querySelector('.__PREFIX__-art');
  for (var i = 0; art && i < NOACG_LAYOUT.rules.length; i++) {
    var rule = NOACG_LAYOUT.rules[i];
    var el = svgLayoutEl(rule.el);
    var rest = svgGrowRest[i];
    if (!el || !rest || (rule.axis === 'y') !== (axis === 'y')) continue;
    rest.slopeGap = svgSlopeGap(rule, el, rest.dir, rest, art.getBoundingClientRect());
  }
}

/** One rule's resting reading: the layers that travel with its edge, and the bound lines inside
 *  it. Split out of growOneRule so it can run for every rule BEFORE any of them grows. */
function svgRestOneRule(rule, index) {
  var panel = svgLayoutEl(rule.el);
  var rest = svgGrowRest[index];
  if (!panel || !rest) return;
  var art0 = document.querySelector('.__PREFIX__-art');
  var box = panel.getBoundingClientRect();
  // The edge each side of the panel is drawn at (svgPushed), left and top read outwards as negative.
  rest.edges = rule.axis === 'y' ? { '1': box.bottom, '-1': -box.top } : { '1': box.right, '-1': -box.left };
  rest.cuts = [];
  // A CUT LINE answers who travels by itself: everything right of it, and what is drawn across it
  // is split there. It always widens rightwards, from the line.
  rest.cutRoom = null;
  var cutX = svgCutX(rule);
  if (cutX != null && art0) {
    rest.cutX = cutX;
    rest.edges = { '1': cutX, '-1': -cutX };
    rest.texts = svgLinesInside(rule, panel);
    rest.textBase = [];
    for (var ct = 0; ct < rest.texts.length; ct++) {
      rest.textBase.push({ el: rest.texts[ct], base: rest.texts[ct].getAttribute('transform') });
    }
    var found = [];
    // The panel is the box's own, like its lines: it widens by itself and is never split.
    svgCutCollect(svgArtRoot(art0), cutX, rest.texts.concat([panel]), found);
    // WHICH WAY: a composition drawn CENTRED in the frame stays centred - both halves move apart
    // from the line - and one drawn against a side keeps that side and widens away from it.
    var frame0 = art0.getBoundingClientRect();
    // The way it grows is read off what was DRAWN, so a value cannot turn it; the room off what
    // will be PAINTED, so a bound line that travels is kept inside the margin (svgDrawnRect).
    var ext = { left: box.left, right: box.right };
    var drawn = { left: box.left, right: box.right };
    for (var ce = 0; ce < found.length; ce++) {
      var er = svgDrawnRect(found[ce].el, true);
      var ed = svgDrawnRect(found[ce].el, false);
      if (er.left < ext.left) ext.left = er.left;
      if (er.right > ext.right) ext.right = er.right;
      if (ed.left < drawn.left) drawn.left = ed.left;
      if (ed.right > drawn.right) drawn.right = ed.right;
    }
    var gapL = ext.left - frame0.left;
    var gapR = frame0.right - ext.right;
    var safe = frame0.width * rule.safe;
    rest.dir = Math.abs((drawn.left - frame0.left) - (frame0.right - drawn.right)) <= frame0.width * 0.05 ? 0 : 1;
    rest.cutRoom = rest.dir === 0
      ? Math.max(0, 2 * (Math.min(gapL, gapR) - safe))
      : Math.max(0, gapR - Math.max(gapL, safe));
    rest.base = svgGrowBase(rule, panel, rest.dir);
    rest.followers = [];
    for (var cf = 0; cf < found.length; cf++) {
      var u = found[cf];
      if (u.mode === 'cut') rest.cuts.push(u);
      else if (u.side > 0 || rest.dir === 0) rest.followers.push(u);
    }
    return;
  }
  // WHICH WAY, decided once on the artwork AT REST and remembered. Read again after a pass had
  // already moved the panel, the answer could flip mid-fit and the layout would never come back
  // to the design.
  rest.dir = art0 ? svgGrowDir(rule, panel, art0.getBoundingClientRect()) : 1;
  rest.base = svgGrowBase(rule, panel, rest.dir);
  if (rest.dir === 0) {
    // BOTH EDGES MOVE, so both sides have followers, and each one travels with the edge it sits
    // past. A DECLARED list is still the author's answer and is read once - each entry takes
    // the side of the panel it was drawn on.
    rest.followers = svgSidedFollowers(rule, panel, box);
  } else {
    var edge = rule.axis === 'y'
      ? (rest.dir < 0 ? box.top : box.bottom)
      : (rest.dir < 0 ? box.left : box.right);
    rest.followers = svgFollowersOf(rule, panel, edge, rest.dir);
  }
  // FURNITURE THAT SPANS THE PANEL STRETCHES, declared list or not - the same rule the end caps
  // below have, for the same reason. A rail drawn down the plate's own two edges is the panel's
  // furniture, not a layer an author decides about: a plate that grew and left a strip its rail
  // does not cover is simply wrong, whichever way the reader answered a different question.
  // This used to run only while the rule carried NO declared list, so touching any follower row -
  // dropping a strap, adding a layer - silently stopped the shipped lower third's amber rail
  // growing with its plate. A DECLARED entry still wins: svgCollectSpanners skips an element the
  // set already lists, so a layer the author named travels the way they said.
  if (art0) svgCollectSpanners(art0, rule, panel, box, rest.dir, rest.followers);
  // END CAPS RIDE THE MOVING EDGE, always - declared list or not. A cap is the panel's own
  // furniture (svgIsEndCap: a narrow shape hugging the far edge), so it is not a follower an
  // author decides about: a grown panel with its end-cap left behind mid-artwork is simply
  // wrong, and the room measurement already promises the cap stays on the edge the text is
  // kept off of.
  if (art0) {
    var axis = rule.axis === 'y' ? 'y' : 'x';
    var caps = art0.querySelectorAll(SVG_DRAWN_RECT + ', path, polygon, ellipse, circle, image');
    for (var c = 0; c < caps.length; c++) {
      var el = caps[c];
      if (el === panel || el.contains(panel) || panel.contains(el)) continue;
      var r = el.getBoundingClientRect();
      if (!(r.width > 0) || !(r.height > 0)) continue;
      if (r.width * r.height >= box.width * box.height) continue;
      // Its edge is only the panel's where it stands on the panel's rows, or its columns downwards:
      // a box drawn above a card and lined up with its right edge is not the card's furniture.
      if (axis === 'y' ? r.right < box.left - 1 || r.left > box.right + 1 : r.bottom < box.top - 1 || r.top > box.bottom + 1) continue;
      // BOTH EDGES MOVE on a panel widening from its middle, so the furniture closing EITHER end
      // is its own - asked one side at a time, because svgIsEndCap answers about one edge and a
      // rule with no direction would otherwise only ever collect the right-hand cap and leave
      // the left one standing mid-artwork.
      var capSide = 0;
      if (rest.dir !== 0) capSide = svgIsEndCap(el, r, box, axis, rest.dir) ? rest.dir : 0;
      else if (svgIsEndCap(el, r, box, axis, 1)) capSide = 1;
      else if (svgIsEndCap(el, r, box, axis, -1)) capSide = -1;
      if (!capSide) continue;
      // By CONTAINMENT as well: a group already travelling carries the cap inside it, and a cap
      // collected again would be moved twice (svgCollectSpanners asks the same).
      var listed = false;
      for (var j = 0; j < rest.followers.length; j++) {
        var o = rest.followers[j].el;
        if (o === el || (o.contains && (o.contains(el) || el.contains(o)))) listed = true;
      }
      if (!listed) {
        rest.followers.push({ el: el, base: el.getAttribute('transform'), mode: 'move', side: capSide });
      }
    }
  }
  // A WORD ON A CHIP THAT TRAVELS goes with it: it is no line of the panel's (svgBoxedApart).
  var words = svgFitNodes();
  for (var w = 0; w < words.length; w++) {
    var chip = svgFitPanelOf[words[w].id];
    if (!chip || !svgBoxedApart(rule, panel, words[w]) || !svgInsidePanel(chip.getBoundingClientRect(), box)) continue;
    for (var g = 0; g < rest.followers.length; g++) {
      var on = rest.followers[g];
      if (on.mode !== 'move' || on.el !== chip || svgTravelsWith(rest, words[w])) continue;
      rest.followers.push({ el: words[w], base: words[w].getAttribute('transform'), mode: 'move', side: on.side });
    }
  }
  // The bound lines inside, TOP FIRST - the order the stack is walked in when a wrapped block
  // has to be kept against the edge the panel is anchored to (growSvgHeights).
  rest.texts = svgTopFirst(svgLinesInside(rule, panel));
  rest.textBase = [];
  for (var t = 0; t < rest.texts.length; t++) {
    rest.textBase.push({ el: rest.texts[t], base: rest.texts[t].getAttribute('transform') });
  }
  if (rule.axis !== 'y') { if (rule.hug) svgRestHug(rule, panel, rest, box); return; }
  // A LINE ON A TILE THAT RUNS THE PANEL'S WHOLE HEIGHT is beside the panel's own stack, not in it
  // (#3812), so the lines of each tile are a stack of their own.
  rest.stackBox = [];
  for (var b = 0; b < rest.texts.length; b++) {
    rest.stackBox.push(svgBoxedApart({ axis: 'x' }, panel, rest.texts[b]) ? svgFitPanelOf[rest.texts[b].id] : panel);
  }
  svgRestChips(rule, panel, rest);
}

/** WHAT A PANEL THAT CLOSES UP MAY DO, read once at rest: which layers its edge carries, and how
 *  far that edge may come in.
 *
 *  Every plate of a stack fits its own text, so an edge carries only what is drawn BESIDE it: on the
 *  panel's rows, or on the rows of a layer that travels (a tab beside a tall logo plate). A plate in
 *  the row below keeps its place. Growing, all of those make way. Closing up, only the ones no
 *  further off than the panel is tall come in with it (`beside`): a clock in the far corner stays.
 *  A list the author declared travels whole. */
function svgRestHug(rule, panel, rest, box) {
  var declared = rule.followers && rule.followers.length;
  var on = { '1': [box], '-1': [box] };
  var edge = { '1': box.right, '-1': box.left };
  var left = rest.followers.map(function (f) {
    return { f: f, r: svgDrawnRect(f.el, false), side: rest.dir || f.side || 1 };
  });
  rest.followers = [];
  for (var again = true; again;) {
    again = false;
    for (var i = 0; i < left.length; i++) {
      var c = left[i];
      if (c.f.mode === 'grow' || declared || svgOnRowsOf(c.r, on[c.side], c.side)) {
        // Taken in the order drawn outwards or not, a near one is asked again below.
        rest.followers.push(c.f);
        on[c.side].push(c.r);
        c.f.box = c.r;
        left.splice(i--, 1);
        again = true;
      }
    }
  }
  for (again = true; again;) {
    again = false;
    for (var j = 0; j < rest.followers.length; j++) {
      var f = rest.followers[j];
      if (f.beside || f.mode === 'grow') continue;
      var side = rest.dir || f.side || 1;
      if (!declared && (side > 0 ? f.box.left - edge[side] : edge[side] - f.box.right) > box.height) continue;
      f.beside = again = true;
      edge[side] = side > 0 ? Math.max(edge[side], f.box.right) : Math.min(edge[side], f.box.left);
    }
  }
  svgCollectEdging(rule, panel, rest, box);
  rest.hugRoom = svgHugRoom(rule, panel, rest, box);
}

/** How near a shape above or below a panel still belongs to it, in screen px. */
var SVG_EDGING = 3;

/** A LINE DRAWN ALONG THE PANEL'S TOP OR BOTTOM, touching it from the outside and as wide as it, is
 *  the panel's own as much as a rail inside it is (svgCollectSpanners): it is made longer and shorter
 *  with it. A plate of its own is not, however thin. */
function svgCollectEdging(rule, panel, rest, box) {
  var shapes = document.querySelectorAll('.__PREFIX__-art ' + SVG_DRAWN_RECT + ', .__PREFIX__-art path, .__PREFIX__-art polygon');
  for (var i = 0; i < shapes.length; i++) {
    var el = shapes[i];
    if (el === panel || !svgCanGrow(rule, el) || svgTravelsWith(rest, el) || svgHugsItself(el)) continue;
    var r = el.getBoundingClientRect();
    if (!(r.height > 0) || r.height > box.height / 4 || !svgTouches(r, box)) continue;
    if (Math.abs(r.left - box.left) > 2 || Math.abs(r.right - box.right) > 2) continue;
    rest.followers.push({ el: el, base: svgGrowBase(rule, el, rest.dir), mode: 'grow' });
  }
}

/** Is this box just above or just below the panel, on its columns? */
function svgTouches(r, box) {
  if (r.right < box.left + 1 || r.left > box.right - 1) return false;
  return (r.bottom <= box.top + 1 && r.bottom >= box.top - SVG_EDGING) || (r.top >= box.bottom - 1 && r.top <= box.bottom + SVG_EDGING);
}

/** Does this box share a row with one of `list` that starts nearer the panel? */
function svgOnRowsOf(r, list, side) {
  for (var i = 0; i < list.length; i++) {
    var b = list[i];
    if (r.top < b.bottom - 1 && r.bottom > b.top + 1 && (side > 0 ? r.left >= b.left - 1 : r.right <= b.right + 1)) return true;
  }
  return false;
}

/** Is the panel shown through a mask, or a clip that ends where it does? Its edge is then the
 *  mask's, and closing up would cut a soft or a rounded end off square. */
function svgShownThrough(panel, box) {
  for (var a = panel; a && a.getAttribute && !a.classList.contains('__PREFIX__-art'); a = a.parentNode) {
    if (a.getAttribute('mask') || (a.style && a.style.mask)) return true;
    var clip = svgClipRect(a);
    if (clip && (clip.right < box.right + 2 || clip.left > box.left - 2)) return true;
  }
  return false;
}

/** Does this line sit on a panel that fits its own text, or is this that panel? Its rule moves it. */
function svgHugsItself(o) {
  for (var i = 0; i < NOACG_LAYOUT.rules.length; i++) {
    if (!NOACG_LAYOUT.rules[i].hug) continue;
    var el = svgLayoutEl(NOACG_LAYOUT.rules[i].el);
    if (el && (el === o || svgFitPanelOf[o.id] === el)) return true;
  }
  return false;
}

/** ARE THIS PANEL AND WHAT IT IS PART OF DRAWN NEARER THE SIDE ITS EDGE MOVES ON than the other (an ident in the
 *  top right corner)? Its mirrored margin (svgGrowCap) leaves it no room to widen that way, and closing up
 *  would take it off that side, so it keeps its width (#3987). Asked of the whole composition, everything
 *  drawn within a twentieth of the frame of the panel or of each other, so the plates of one row or
 *  stack answer alike and a rail or a logo before them counts. A bar as wide as the frame joins nothing.
 *  The author's own cap replaces the mirrored margin, and this with it. */
function svgLeansOut(rule, dir, box) {
  if (!dir || rule.cap != null) return false;
  var art = document.querySelector('.__PREFIX__-art');
  var frame = art.getBoundingClientRect();
  var leans = function (b) { return (b.left - frame.left - (frame.right - b.right)) * dir > frame.width * 0.02; };
  if (!leans(box)) return false;
  var near = frame.width * 0.05;
  var all = { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
  var left = [];
  var drawn = art.querySelectorAll('text, image, use, path, polygon, polyline, line, ellipse, circle, ' + SVG_DRAWN_RECT);
  for (var i = 0; i < drawn.length; i++) {
    if (svgFitWidths[drawn[i].id] != null) continue;   // a line the operator fills: its shape speaks
    var r = drawn[i].getBoundingClientRect();
    if ((r.width > 0 || r.height > 0) && r.width < frame.width * 0.94) left.push(r);
  }
  for (var again = true; again;) {
    again = false;
    for (var j = left.length - 1; j >= 0; j--) {
      var o = left[j];
      if (o.left > all.right + near || o.right < all.left - near || o.top > all.bottom + near || o.bottom < all.top - near) continue;
      all.left = Math.min(all.left, o.left);
      all.right = Math.max(all.right, o.right);
      all.top = Math.min(all.top, o.top);
      all.bottom = Math.max(all.bottom, o.bottom);
      left.splice(j, 1);
      again = true;
    }
  }
  return leans(all);
}

/** How far the panel's edge may come in, in screen px: never past anything else drawn in it (an icon,
 *  words that are not a field), never to a panel narrower than 1.6 of its height, never so far that
 *  what comes with the edge meets something that stays, and not at all for a cut, a turned or a
 *  masked panel, one a picture or a line is drawn right across, or one whose points have no straight
 *  run to give up. */
function svgHugRoom(rule, panel, rest, box) {
  var m = panel.getScreenCTM ? panel.getScreenCTM() : null;
  if (!m || rule.cut != null || Math.abs(m.b) > Math.abs(m.a) * 0.001 || !(m.a > 0) || svgShownThrough(panel, box) || svgLeansOut(rule, rest.dir, box)) return 0;
  var most = Math.min(box.width - 1.6 * box.height, svgStraightRun(panel) * m.a);
  // What is made shorter with the panel has a straight run of its own to give, or none.
  for (var s = 0; s < rest.followers.length; s++) {
    if (rest.followers[s].mode === 'grow') most = Math.min(most, svgStraightRun(rest.followers[s].el) * svgUserScale(rest.followers[s].el));
  }
  var fromRight = Infinity;
  var fromLeft = Infinity;
  var drawn = document.querySelectorAll('.__PREFIX__-art text, .__PREFIX__-art image, .__PREFIX__-art use, .__PREFIX__-art ' +
    SVG_DRAWN_RECT + ', .__PREFIX__-art path, .__PREFIX__-art polygon, .__PREFIX__-art polyline, .__PREFIX__-art line, .__PREFIX__-art ellipse, .__PREFIX__-art circle');
  for (var i = 0; i < drawn.length; i++) {
    var o = drawn[i];
    if (o === panel || rest.texts.indexOf(o) >= 0 || svgTravelsWith(rest, o)) continue;
    var r = svgDrawnRect(o, true);
    if (!(r.width > 0 || r.height > 0)) continue;
    for (var f = 0; !svgHugsItself(o) && f < rest.followers.length; f++) {
      var g = rest.followers[f];
      if (!g.beside || r.bottom < g.box.top + 1 || r.top > g.box.bottom - 1) continue;
      var out = (rest.dir || g.side || 1) > 0;
      var gap = out ? g.box.left - r.right : r.left - g.box.right;
      if (gap < -1) continue;
      gap = Math.max(0, gap - Math.max(0, out ? g.box.left - box.right : box.left - g.box.right));
      if (out) fromRight = Math.min(fromRight, gap);
      else fromLeft = Math.min(fromLeft, gap);
    }
    // A tab standing on the panel's edge holds it as an icon on the panel does. Words do not: the box
    // of a line above reaches further than its letters.
    var tab = svgTouches(r, box) && !svgHugsItself(o) && (o.tagName || '').toLowerCase() !== 'text';
    if (!tab && (r.bottom < box.top + 1 || r.top > box.bottom - 1)) continue;
    if (r.right < box.left + 1 || r.left > box.right - 1) continue;
    if (r.left <= box.left + 1 && r.right >= box.right - 1) {
      // Wider than the panel it is a backplate, or a band across. From edge to edge it is the panel's
      // own, and one that cannot be made narrower (a picture, a rule) keeps the panel as drawn.
      if (r.left >= box.left - 2 && r.right <= box.right + 2) return 0;
      continue;
    }
    // It keeps the margin it was drawn with on its other side, up to half the panel's height.
    fromRight = Math.min(fromRight, box.right - r.right - Math.max(0, Math.min(r.left - box.left, box.height / 2)));
    fromLeft = Math.min(fromLeft, r.left - box.left - Math.max(0, Math.min(box.right - r.right, box.height / 2)));
  }
  var free = rest.dir === 0 ? 2 * Math.min(fromRight, fromLeft) : rest.dir < 0 ? fromLeft : fromRight;
  return Math.max(0, Math.min(most, free));
}

/** The straight run across a drawn shape's middle, in its own units: what it can lose before the
 *  points of one end meet the other's. A rect is all run. */
function svgStraightRun(el) {
  var tag = (el.tagName || '').toLowerCase();
  if (tag !== 'path' && tag !== 'polygon') return Infinity;
  var bb = el.getBBox();
  var mid = bb.x + bb.width / 2;
  // The path rewritten with nothing moved: every point absolute, an arc's radii and flags dropped.
  var points = tag === 'polygon' ? el.getAttribute('points')
    : svgShiftPathD(el.getAttribute('d'), 'x', mid, 1, 0).replace(/A(?:[^,]*,){5}/g, 'L');
  // A smooth curve bends by a point the path does not write: across the middle there is no run.
  var segments = tag === 'path' ? points.match(/[A-Z][^A-Z]*/gi) || [] : [];
  for (var s = 0, at = mid; s < segments.length; s++) {
    var ends = segments[s].match(/-?\d+\.\d+/g);
    if (!ends) continue;
    var to = parseFloat(ends[ends.length - 2]);
    if (/^[ST]/.test(segments[s]) && at > mid !== to > mid) return 0;
    at = to;
  }
  var nums = String(points).match(/-?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?/gi) || [];
  var near = bb.x;
  var far = bb.x + bb.width;
  for (var i = 0; i + 1 < nums.length; i += 2) {
    var x = parseFloat(nums[i]);
    if (x > mid) far = Math.min(far, x);
    else near = Math.max(near, x);
  }
  return Math.max(0, far - near);
}

/** THE CHIPS IN A STACK'S WAY (#3812): a word on a small box of its own, drawn over or under the
 *  panel's lines, takes no height itself but has to make way for theirs, box and word together. A
 *  chip beside the lines stands clear of the run they fill and stays as drawn. */
function svgRestChips(rule, panel, rest) {
  rest.chips = [];
  var p = panel.getBoundingClientRect();
  var nodes = svgFitNodes();
  for (var i = 0; i < nodes.length; i++) {
    var line = nodes[i];
    var box = svgFitPanelOf[line.id];
    if (rest.texts.indexOf(line) >= 0 || svgSaidBox(line.id) || !svgBoxedApart(rule, panel, line)) continue;
    if (svgTravelsWith(rest, line) || svgTravelsWith(rest, box)) continue;
    var r = box.getBoundingClientRect();
    if (!svgInsidePanel(r, p)) continue;
    var under = [];
    for (var t = 0; t < rest.texts.length; t++) {
      var run = svgLineRun(rest.texts[t]);
      var ahead = rest.dir < 0 ? r.bottom <= run.top + 1 : r.top >= run.bottom - 1;
      if (ahead && r.right > run.left + 1 && r.left < run.right - 1) under.push(t);
    }
    if (!under.length) continue;
    // Everything drawn on the chip goes with it: its word, an icon, an outline.
    var on = [box].concat([].slice.call(document.querySelectorAll('.__PREFIX__-art *')).filter(function (o) {
      return o !== box && svgDrawnOn(o, line, r);
    }));
    for (var k = 0; k < on.length; k++) {
      var known = false;
      for (var c = 0; c < rest.chips.length; c++) if (rest.chips[c].el.contains(on[k])) known = true;
      if (known) continue;
      var base = on[k].getAttribute('transform');
      rest.chips.push({ el: on[k], base: base, past: under });
      rest.textBase.push({ el: on[k], base: base });      // put back with the lines (svgLayoutRest)
    }
  }
}

/** Is this a drawn layer standing wholly on the chip with screen box `r`? The chip's own `line` is,
 *  whatever value it holds. */
function svgDrawnOn(o, line, r) {
  if (o === line) return true;
  if (!o.matches('text, image, use, ' + SVG_DRAWN_RECT + ', path, polygon, ellipse, circle, line, polyline')) return false;
  var b = o.getBoundingClientRect();
  return (b.width > 0 || b.height > 0) && svgInsidePanel(b, r);
}

/** The screen box a line may fill sideways: its drawn anchor and rows, as wide as its room. */
function svgLineRun(line) {
  var r = svgDrawnRect(line, false);
  var room = svgFitRoom[line.id];
  var w = Math.max(r.width, room ? room.width * svgUserScale(line) : 0);
  var h = svgFitAlign[line.id] && svgFitAlign[line.id].h;
  var left = h === 'middle' ? (r.left + r.right - w) / 2 : h === 'end' ? r.right - w : r.left;
  return { left: left, right: left + w, top: r.top, bottom: r.bottom };
}

/** Does this line read down or up the screen (a strip label)? Its length then runs along the panel's
 *  height, so widening the panel gives it none. */
function svgRunsUpright(el) {
  var m = el.getScreenCTM ? el.getScreenCTM() : null;
  return !!m && Math.abs(m.b) > Math.abs(m.a);
}

/** What one sideways rule's text asks of its panel, in screen px: null where it asks nothing. */
function svgGrowNeed(rule, index) {
  var panel = svgLayoutEl(rule.el);
  var rest = svgGrowRest[index];
  // A DOWNWARD rule grows AFTER the fit, from the height the settled block actually needed
  // (growSvgHeights). All this pass owes it is who travels and which lines are inside.
  if (!panel || !rest || rule.axis === 'y') return null;
  var svgPanelTexts = rest.texts;

  // THE DEFICIT: how far past the ROOM THE PANEL ALREADY OFFERS the widest line now runs, in
  // screen px. Measured against the room and not against the drawn text, or a banner would
  // start growing at the 403rd pixel of a name drawn 402px wide inside 1040px of panel - which
  // is the growth being spent before any of the design's own space is.
  //
  // A panel that HUGS starts from nothing instead, so the widest line may answer with room to spare;
  // a line that has no say in the width (the skips below) keeps the panel at least as drawn.
  var need = rule.hug ? -Infinity : 0;
  for (var i = 0; i < svgPanelTexts.length; i++) {
    var el = svgPanelTexts[i];
    if (svgFitWidths[el.id] == null) measureSvgBudgets();
    if (svgFitRoom[el.id] == null) measureSvgRoom();
    // A LINE WITH NO ROOM RECORDED IS ONE NOBODY COULD MEASURE - it is inside a state that has
    // not fired, or in a document that is not on screen (svgFitLaidOut). It asks the panel for
    // nothing: whatever it needs cannot be known yet, and it will be measured, and the panel
    // grown, on the pass that can see it.
    if (svgFitRoom[el.id] == null) { need = Math.max(need, 0); continue; }
    // A PENNED line is bounded by whatever is drawn beside it, not by the panel, so widening
    // the panel gives it nothing and it may not ask for any. Its own room already stops it
    // short of its neighbour; the fit answers the rest. The one exception is an end-anchored
    // line penned on its left alone (room.widens): the panel grows rightwards for a penned line
    // (svgGrowDir), its anchor travels with that edge, and the neighbour stays.
    if (svgFitRoom[el.id].penned && !svgFitRoom[el.id].widens) { need = Math.max(need, 0); continue; }
    // Nor does a wider panel give a line that runs down or up the screen any length.
    if (svgRunsUpright(el)) { need = Math.max(need, 0); continue; }
    // EVERY TRACE OF THE LAST PASS COMES OFF FIRST, or the measurement compounds - the same rule
    // measureSvgBudgets keeps. A line left squeezed from a floored value answers
    // getComputedTextLength with the TEXTLENGTH it was given, so a short value arriving after a
    // long one measured as long as the long one and the panel never came back to the design.
    svgSetSize(el, '');                         // at the drawn size - the panel gives the room
    svgUnsqueeze(el);
    // …and as ONE line: a block still painted as wrapped tspans from a previous pass measures
    // its widest line, which understates what the panel actually has to hold. The fit below
    // repaints it either way.
    // An operator's own breaks are lines of their own (svgHardLines), so the panel has to hold
    // the widest of them, never all of them end to end.
    var whole = svgFitValue(el);
    var hard = svgHardLines(el, whole);
    var widest = 0;
    for (var h = 0; h < hard.length; h++) {
      if (el.textContent !== hard[h]) el.textContent = hard[h];
      widest = Math.max(widest, svgTextWidth(el));
    }
    if (el.textContent !== whole) el.textContent = whole;
    var over = (widest - svgFitRoom[el.id].width) * svgUserScale(el);
    if (over > need) need = over;
  }
  if (!rule.hug) return need > 0 ? need : null;
  // No line spoke. A panel whose words are all blank closes as far as it may, so clearing a field
  // never opens its plate; any other keeps the width it was drawn at.
  if (need === -Infinity) return svgBlankLines(panel).length ? -rest.hugRoom - 1 : 0;
  return need;
}

/** The lines measured in this panel at rest that hold nothing now. */
function svgBlankLines(panel) {
  return svgFitNodes().filter(function (line) {
    return svgFitPanelOf[line.id] === panel && !svgFitValue(line).trim();
  });
}

function growOneRule(rule, index, need) {
  var panel = svgLayoutEl(rule.el);
  var art = document.querySelector('.__PREFIX__-art');
  if (!art) return;
  var rest = svgGrowRest[index];
  var svgPanelTexts = rest.texts;

  // THE CAP: GROWTH IS SYMMETRICAL, and nothing may outgrow the screen (owner, 2026-08-26).
  // The margin the designer left on the side the panel is ANCHORED to is mirrored onto the side
  // it grows towards - a banner drawn 150px in from the left stops 150px short of the right - so
  // the graphic keeps the composition it was drawn with instead of running out to a flat 4%.
  // The table's own safe margin is the floor for a panel drawn hard against its edge. An inset is
  // never negative, so this can never permit growth past the frame; anything the cap withholds
  // is what fitSvgText() answers by shrinking.
  var frame = art.getBoundingClientRect();
  var grant = Math.min(need, svgGrowRoom(rule, panel, frame, rest.dir, rest));
  // CLOSING UP is the same step backwards, a pixel short so the text it is measured by never wraps.
  if (need < 0) grant = Math.min(0, Math.max(need + 1, -rest.hugRoom));
  if (!grant && !rule.hug) return;

  svgApplyGrowth(rule, panel, rest, grant);
  for (var k = 0; k < svgPanelTexts.length; k++) {
    // The skips of the measuring loop above, for the same reasons: a line nobody could measure
    // is not given a share of the grant, and a penned or an upright one never asked for any.
    if (svgFitRoom[svgPanelTexts[k].id] == null) continue;
    if (svgFitRoom[svgPanelTexts[k].id].penned && !svgFitRoom[svgPanelTexts[k].id].widens) continue;
    if (svgRunsUpright(svgPanelTexts[k])) continue;
    var scale = svgUserScale(svgPanelTexts[k]);
    svgFitExtra[svgPanelTexts[k].id] = grant / scale;
    // AND HOW FAR THIS LINE'S OWN ANCHOR TRAVELLED, which is not the same distance for every
    // line in the panel. A panel that grew ONE way moved its centre by half the grant and its
    // growing edge by all of it; one that grew from its middle moved its centre not at all and
    // each edge by half. So a line anchored to the box's MIDDLE follows the centre and a line
    // anchored to its right edge follows that edge - and asked as one number, an end-anchored
    // line was handed the whole grant of budget and half a grant of movement, which walks the
    // text past the margin its room was measured to keep.
    // One expression for all nine cases, because there is one law: the box's MIDDLE travels by
    // half the grant in the direction of growth, its RIGHT EDGE is always half a grant further
    // right than the middle, and its LEFT EDGE half a grant further left. So a middle-anchored
    // line follows the first term and an edge-anchored one adds its edge's - including for a
    // panel growing from its middle, where the centre stays put and each edge moves half. A
    // start line only has an anchor to shift when the author sent it to the box's left inside
    // edge (svgAlignOf); the derived road leaves its x to the file.
    // A figure turned to fill rightwards (svgFigureTurn) stays where it was drawn, too.
    var own = svgFitAlign[svgPanelTexts[k].id] || {};
    if (own.away && own.h === 'start') continue;
    var anchored = own.h;
    svgFitShift[svgPanelTexts[k].id] =
      ((rest.dir * grant) / 2 + (anchored === 'end' ? grant / 2 : anchored === 'start' ? -grant / 2 : 0)) / scale;
  }
}

/** Grow one element by `grant` screen px along its axis, and take its followers with it.
 *  The base is the CURRENT attribute, not the resting one: every pass rests the whole layout
 *  first, so at apply time "current" is the design plus whatever an EARLIER rule of this same
 *  pass already granted - which is exactly what lets the wider-then-wrap combination name one
 *  PATH with two rows. Both of a path's rows rewrite the same `d`, so applying from rest
 *  would let the second row erase the first row's growth (a rect never had the problem - its
 *  two rows touch width and height). */
/** CAN THIS LAYER ACTUALLY BE MADE BIGGER?
 *
 *  Growing writes one attribute - a rect's width or height, a panel path's own points. A GROUP
 *  or a TEXT layer carries neither, so the write lands on an attribute those elements have no
 *  meaning for and the layer sits exactly where it was drawn. That is not a theoretical case: a
 *  text layer is added as a follower automatically, its dropdown offers "Grows by the same
 *  amount" like every other row, and choosing it silently turned the following OFF. The owner
 *  met it on his quiz board - "the text gets misaligned... the text didn't follow the box"
 *  (2026-09-05).
 *
 *  So a layer that cannot grow TRAVELS instead, which is the nearest honest thing and what the
 *  row did before the mode was changed. The wizard has stopped offering the option on rows where
 *  it cannot work; this is what protects the templates that were saved while it did. */
function svgCanGrow(rule, el) {
  var tag = (el.tagName || '').toLowerCase();
  if (tag === 'path') return el.getAttribute('d') != null;
  if (tag === 'polygon') return el.getAttribute('points') != null;
  return el.getAttribute(svgGrowAxis(rule, el).attr) != null;
}

function svgApplyGrowth(rule, el, rest, grant) {
  var dir = rest.dir == null ? 1 : rest.dir;
  if (grant) svgGrowElBy(rule, el, svgGrowBase(rule, el, dir), dir, grant / svgUserScale(el));
  // A panel widening from its MIDDLE spends half the grant on each side, so a layer drawn past one
  // edge travels by half, on ITS OWN side - never on the rule's, which is zero here and would leave
  // every follower standing where the panel used to end.
  svgGrowPushes.push({ el: el, rest: rest, dir: dir, axis: rule.axis === 'y' ? 'y' : 'x', step: dir === 0 ? grant / 2 : grant });
  for (var c = 0; c < (rest.cuts || []).length; c++) svgCutApply(rest.cuts[c], rest.cutX, grant, dir);
  // A CUT WIDENING FROM ITS MIDDLE moves the left half too, so the box's own lines go with the
  // edge they fill from: a line set from the left travels left by half, one set from the right
  // travels right. A line whose anchor the fit already places (svgApplyAnchor) is left to it.
  if (rest.cuts && rest.cutX != null && dir === 0) {
    for (var t = 0; t < rest.texts.length; t++) {
      var line = rest.texts[t];
      var a = svgFitAlign[line.id];
      if (!a || a.anchor != null || a.h === 'middle') continue;
      var base = null;
      for (var b = 0; b < rest.textBase.length; b++) if (rest.textBase[b].el === line) base = rest.textBase[b].base;
      svgTravel(line, 'x', ((a.h === 'end' ? 1 : -1) * grant) / 2 / svgUserScale(line), base);
    }
  }
  for (var j = 0; j < rest.followers.length; j++) {
    var f = rest.followers[j];
    if (f.mode === 'grow' && rule.hug && rule.axis !== 'y') { svgStretchShared(rule, f, dir, grant); continue; }
    if (!grant && f.mode === 'grow') continue;
    // A layer that STRETCHES with the panel takes the whole grant whichever way it grew - it is the
    // same shape change the panel made.
    if (f.mode === 'grow' && svgCanGrow(rule, f.el)) {
      // A background band behind a growing block, or a rail drawn down its edge, STRETCHES by
      // the same amount instead of sliding out from under it - the WHOLE grant, because that is
      // the shape change the panel itself just made, middle-growing or not.
      svgGrowElBy(rule, f.el, svgGrowBase(rule, f.el, dir), dir, grant / svgUserScale(f.el));
    } else {
      var side = dir === 0 ? f.side || 1 : dir;
      var axis = rule.axis === 'y' ? 'y' : 'x';
      svgTravel(f.el, axis, (side * svgPushed(f.el, axis, side, 0)) / svgUserScale(f.el), f.base);
    }
  }
}

/** A SHAPE MADE LONGER AND SHORTER WITH PLATES THAT FIT THEIR TEXT ends where the widest of them does: a
 *  line drawn between a name plate and a role plate belongs to both. */
function svgStretchShared(rule, f, dir, grant) {
  var seen = svgGrowStretch.filter(function (g) { return g.el === f.el; })[0];
  if (seen && seen.grant >= grant) return;
  if (!seen) svgGrowStretch.push(seen = { el: f.el });
  seen.grant = grant;
  svgGrowSet(f.el, f.base);
  if (grant) svgGrowElBy(rule, f.el, svgGrowBase(rule, f.el, dir), dir, grant / svgUserScale(f.el));
}

/** HOW FAR OUT EVERYTHING THAT GREW THIS PASS HAS PUSHED A LAYER, in screen px. Past one panel that
 *  is what the panel gained. Past two in a row (a kicker, a title, then a logo) it is both, and past
 *  two in a stack it is as far as the one now reaching furthest, from the one that did as drawn. */
function svgPushed(el, axis, side, depth) {
  var by = [];
  var moves = false;
  var near = false;
  var far = -Infinity;
  for (var i = 0; i < svgGrowPushes.length; i++) {
    var p = svgGrowPushes[i];
    if (p.axis !== axis || p.el === el || depth > NOACG_LAYOUT.rules.length) continue;
    for (var j = 0; j < p.rest.followers.length; j++) {
      var f = p.rest.followers[j];
      if (!f.el.contains(el) || f.mode === 'grow') continue;
      if ((p.dir === 0 ? f.side || 1 : p.dir) !== side) continue;
      // A panel too far off to bring the layer in with it still stands in its way (svgRestHug).
      if (p.step >= 0 || f.beside) moves = true;
      if (f.beside) near = true;
      by.push(p);
      far = Math.max(far, p.rest.edges[side]);
      break;
    }
  }
  var most = -Infinity;
  for (var k = 0; k < by.length; k++) {
    most = Math.max(most, by[k].step + svgPushed(by[k].el, axis, side, depth + 1) - (far - by[k].rest.edges[side]));
  }
  // Nothing brings a layer in that no panel near it carries: it is only ever pushed on.
  return !moves ? 0 : near ? most : Math.max(0, most);
}

// ── THE CUT LINE ──────────────────────────────────────────────────────────────
// For artwork that cannot travel as separate layers - a ticket whose paper and stub are ONE
// picture. A rule with `cut` splits the artwork at that line: what is drawn wholly right of it
// travels, what is drawn across it is shown in two clipped halves with the right half sliding,
// and the gap between them is filled with copies of the strip just left of the line, every
// other copy mirrored so each seam meets its own pixels. Nothing is stretched, so ornaments,
// corners and type keep their shape. Text is never cut: a line across the cut stays put, and a
// group holding text is looked inside. The split is built once and left in place; at rest the
// halves come off and the artwork is exactly as drawn.

/** The cut line in screen px, or null for a rule without one. `cut` is a fraction of the
 *  artwork's width, so the editor, an export and a playout page land it on the same pixel. */
function svgCutX(rule) {
  if (rule.cut == null || rule.axis === 'y') return null;
  var root = svgArtRoot(document.querySelector('.__PREFIX__-art'));
  var m = root && root.getScreenCTM ? root.getScreenCTM() : null;
  if (!m) return null;
  var w = svgCutArtWidth(root);
  if (!(w > 0)) return null;
  var vb = root.viewBox && root.viewBox.baseVal;
  var x0 = vb && vb.width > 0 ? vb.x : 0;
  return m.a * (x0 + rule.cut * w) + m.e;
}

/** The artwork's width in its own user units: its viewBox, else its declared width. */
function svgCutArtWidth(root) {
  var vb = root.viewBox && root.viewBox.baseVal;
  if (vb && vb.width > 0) return vb.width;
  return root.width && root.width.baseVal ? root.width.baseVal.value : 0;
}

/** What the cut moves, read at rest: layers wholly right of the line travel right (side 1), those
 *  wholly left of it travel left when both halves move apart (side -1), and layers drawn across it
 *  are split ('cut'). The box itself and its own lines (`mine`) are never collected, and text is
 *  never cut. */
function svgCutCollect(node, cutX, mine, out) {
  var kids = node.children;
  for (var i = 0; i < kids.length; i++) {
    var el = kids[i];
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'defs' || tag === 'style' || tag === 'title' || tag === 'desc' || tag === 'metadata') continue;
    if (el.hasAttribute('data-noacg-area')) continue;
    // A layer an earlier pass already split stands inside its left half: the same split again,
    // never a second one. The copies and the fill are ours and are never collected.
    var made = el.getAttribute('data-noacg-cut');
    if (made === 'left' && el.firstElementChild && el.firstElementChild.__noacgCut) {
      out.push(el.firstElementChild.__noacgCut);
      continue;
    }
    if (made != null) continue;
    var ownLine = false;
    var holdsOwn = false;
    for (var j = 0; j < mine.length; j++) {
      if (mine[j] === el) ownLine = true;
      else if (el.contains(mine[j])) holdsOwn = true;
    }
    if (ownLine) continue;
    var r = svgDrawnRect(el, false);
    if (!(r.width > 0) && !(r.height > 0)) continue;
    var ctm = el.parentNode && el.parentNode.getScreenCTM ? el.parentNode.getScreenCTM() : null;
    if (ctm && (ctm.b || ctm.c)) continue;      // rotated/skewed: not ours to move or cut
    var text = tag === 'text' || tag === 'tspan' || !!el.querySelector('text');
    if (r.right <= cutX + 0.5 && !holdsOwn) {
      out.push({ el: el, base: el.getAttribute('transform'), mode: 'move', side: -1 });
    } else if (r.left >= cutX - 0.5 && !holdsOwn) {
      out.push({ el: el, base: el.getAttribute('transform'), mode: 'move', side: 1 });
    } else if (holdsOwn || text) {
      if (tag !== 'text' && el.children && el.children.length) svgCutCollect(el, cutX, mine, out);
    } else {
      // Kept on the layer, so the next pass finds the split this one builds.
      if (!el.__noacgCut) el.__noacgCut = { el: el, mode: 'cut' };
      out.push(el.__noacgCut);
    }
  }
}

var svgCutCount = 0;

/** A new SVG element, in the artwork's own namespace - read off the artwork, because a graphic's
 *  code may name no outside address (the export gate refuses one). */
function svgCutNode(tag, attrs) {
  var root = svgArtRoot(document.querySelector('.__PREFIX__-art'));
  var n = document.createElementNS(root.namespaceURI, tag);
  for (var k in attrs) n.setAttribute(k, attrs[k]);
  return n;
}

/** A copy of a layer by reference. */
function svgCutUse(id) {
  return svgCutNode('use', { href: '#' + id });
}

/** Split one layer at the line, once: the layer itself inside a left half, a copy of it in a
 *  sliding right half, and a fill group between them. The clips are in the parent's space. */
function svgCutBuild(u) {
  if (u.left) return;
  var el = u.el;
  if (!el.id) el.id = 'noacg-cut-' + svgCutCount++;
  var root = svgArtRoot(document.querySelector('.__PREFIX__-art'));
  var defs = root.querySelector('defs[data-noacg-cut]');
  if (!defs) {
    defs = svgCutNode('defs', { 'data-noacg-cut': '' });
    root.insertBefore(defs, root.firstChild);
  }
  var n = svgCutCount++;
  var clip = function (name) {
    var cp = svgCutNode('clipPath', { id: 'noacg-cut-' + name + '-' + n, clipPathUnits: 'userSpaceOnUse' });
    var rect = svgCutNode('rect', { x: '0', y: '-100000', width: '0', height: '200000' });
    cp.appendChild(rect);
    defs.appendChild(cp);
    return { id: cp.id, rect: rect };
  };
  u.clipLeft = clip('l');
  u.clipRight = clip('r');
  u.clipFill = clip('f');
  u.clipStrip = clip('s');
  u.left = svgCutNode('g', { 'data-noacg-cut': 'left' });
  u.fill = svgCutNode('g', { 'data-noacg-cut': 'fill', 'clip-path': 'url(#' + u.clipFill.id + ')', display: 'none' });
  u.right = svgCutNode('g', { 'data-noacg-cut': 'right', 'clip-path': 'url(#' + u.clipRight.id + ')', display: 'none' });
  u.right.appendChild(svgCutUse(el.id));
  el.parentNode.insertBefore(u.left, el);
  u.left.appendChild(el);
  u.left.parentNode.insertBefore(u.fill, u.left.nextSibling);
  u.left.parentNode.insertBefore(u.right, u.fill.nextSibling);
  u.copies = [];
}

/** Back to the artwork as drawn: no clip on the layer, no copies showing. */
function svgCutRest(u) {
  if (!u.left) return;
  u.left.removeAttribute('clip-path');
  u.left.removeAttribute('transform');
  u.fill.setAttribute('display', 'none');
  u.right.setAttribute('display', 'none');
  u.right.removeAttribute('transform');
}

/** Spend `grant` screen px at the cut: the halves move apart by it - the right one alone, or each
 *  by half where the composition widens from its middle (dir 0) - and the strip copies fill. */
function svgCutApply(u, cutX, grant, dir) {
  if (!(grant > 0)) return;
  svgCutBuild(u);
  var m = u.left.getScreenCTM ? u.left.getScreenCTM() : null;
  if (!m || !m.a) return;
  var root = svgArtRoot(document.querySelector('.__PREFIX__-art'));
  var rm = root.getScreenCTM();
  // Everything below in the PARENT's user units: the line, the grant, and a strip 4% of the
  // artwork wide - a fixed share of the design, so every page that plays it fills it alike.
  var xc = (cutX - m.e) / m.a;
  var g = grant / m.a;
  var s = (rm.a * svgCutArtWidth(root) * 0.04) / m.a;
  var seam = 0.5 / m.a;
  var o = dir === 0 ? -g / 2 : 0;
  u.clipLeft.rect.setAttribute('x', String(xc - 1e5));
  u.clipLeft.rect.setAttribute('width', String(1e5 + seam));
  u.clipRight.rect.setAttribute('x', String(xc));
  u.clipRight.rect.setAttribute('width', '100000');
  u.clipFill.rect.setAttribute('x', String(xc + o - seam));
  u.clipFill.rect.setAttribute('width', String(g + 2 * seam));
  u.clipStrip.rect.setAttribute('x', String(xc - s));
  u.clipStrip.rect.setAttribute('width', String(s));
  var need = Math.ceil(g / s);
  while (u.copies.length < need) {
    var copy = svgCutUse(u.el.id);
    copy.setAttribute('clip-path', 'url(#' + u.clipStrip.id + ')');
    u.fill.appendChild(copy);
    u.copies.push(copy);
  }
  for (var k = 1; k <= u.copies.length; k++) {
    var c = u.copies[k - 1];
    if (k > need) {
      c.setAttribute('display', 'none');
      continue;
    }
    c.removeAttribute('display');
    // Odd copies mirrored about the strip, so the first meets the line with the line's own pixels.
    c.setAttribute('transform', k % 2 === 1
      ? 'matrix(-1 0 0 1 ' + (2 * xc + o + (k - 1) * s).toFixed(3) + ' 0)'
      : 'translate(' + (o + k * s).toFixed(3) + ' 0)');
  }
  u.left.setAttribute('clip-path', 'url(#' + u.clipLeft.id + ')');
  if (o) u.left.setAttribute('transform', 'translate(' + o.toFixed(3) + ' 0)');
  else u.left.removeAttribute('transform');
  u.fill.removeAttribute('display');
  u.right.removeAttribute('display');
  u.right.setAttribute('transform', 'translate(' + (o + g).toFixed(3) + ' 0)');
}

/** Move one layer along an axis by its transform ATTRIBUTE, keeping whatever transform the
 *  designer wrote on it. The one limit worth knowing is the same one a follower has: a CSS
 *  transform beats an attribute, so a layer the timeline animates in its own right stays where
 *  its animation puts it. */
function svgTravel(el, way, step, base) {
  var at = null;
  for (var i = 0; i < svgGrowTravel.length; i++) if (svgGrowTravel[i].el === el) at = svgGrowTravel[i];
  if (!at) {
    if (!step) return;
    svgGrowTravel.push(at = { el: el, x: 0, y: 0, stack: 0 });
  }
  at[way] = step;
  // The transform is written in the frame the layer is DRAWN in, and a group turned on its side
  // has its own x down the screen (#778). So the step goes along whichever of that frame's axes
  // runs the wanted way, as the panel's growth does (svgGrowAxis). Asked of both axes at once: one
  // alone, in a group stretched one way or skewed, reads as a turn that is not there.
  var m = el.parentNode && el.parentNode.getScreenCTM ? el.parentNode.getScreenCTM() : null;
  var side = m && Math.abs(m.a * m.d) < Math.abs(m.b * m.c);
  var right = m && (side ? m.c : m.a) < 0 ? -at.x : at.x;
  var down = m && (side ? m.b : m.d) < 0 ? -(at.y + at.stack) : at.y + at.stack;
  var move = [side ? down : right, side ? right : down].map(function (n) { return n ? n.toFixed(2) : '0'; }).join(',');
  // A BOUND LINE TRAVELS TOO, and the fit leaves a style attribute on it that the rest keeps
  // (svgSetSize), so a transform the rest took off would come back AFTER it on the next pass and
  // before it on the first: the same value serialized two ways. The transform goes back in
  // front of the style, where the first pass wrote it.
  var style = el.hasAttribute('transform') ? null : el.getAttribute('style');
  if (style != null) el.removeAttribute('style');
  el.setAttribute('transform', 'translate(' + move + ')' + (base ? ' ' + base : ''));
  if (style != null) el.setAttribute('style', style);
}

// ── GROWING DOWNWARDS ─────────────────────────────────────────────────────────
// Wrap and grow are circular: how many lines a value takes depends on the type size, how much
// height is available depends on the growth, and the growth depends on the line count. Iterating
// that would settle differently in the editor, in an exported package and under SPX, which is
// the one thing this may not do.
//
// So it is not iterated. The ceiling a block may fill is the MOST the rule could ever give,
// measured on the artwork at rest (svgOfferHeights, before the fit); the fit wraps and shrinks
// inside that fixed ceiling exactly as it always did; and then the panel is grown by what the
// SETTLED block actually needed. One measure, one fit, one apply - the same answer every time,
// in any order, and running it twice changes nothing because every pass starts from rest.
function svgOfferHeights() {
  svgFitExtraH = {};
  var art = document.querySelector('.__PREFIX__-art');
  if (!art) return;
  var frame = art.getBoundingClientRect();
  for (var r = 0; r < NOACG_LAYOUT.rules.length; r++) {
    var rule = NOACG_LAYOUT.rules[r];
    if (rule.axis !== 'y') continue;
    var el = svgLayoutEl(rule.el);
    var rest = svgGrowRest[r];
    if (!el || !rest) continue;
    var most = svgGrowRoom(rule, el, frame, rest.dir, rest);
    var texts = rest.texts.length ? rest.texts : svgLinesInside(rule, el);
    // THE PANEL'S GROWTH IS ONE POT, AND THE BLOCKS INSIDE IT SHARE. Offered whole to each of
    // them, two wrapping blocks in one panel can between them wrap into twice the height the
    // panel will ever have - and the apply can then only pay each of them half of what it
    // spent, which is the second line of a name printing over the role under it. The pot is
    // split evenly because nothing at this point knows who will need it: the offer is read
    // BEFORE the fit, deliberately (one measure, one fit, one apply), so a share by need would
    // be a measurement of an answer that does not exist yet. One block in a panel - every board
    // and every lower third in the corpus - is the whole pot, exactly as before.
    //
    // A PLACED line is not a sharer and is offered nothing: its room is a slot with no height
    // (measureSvgRoom), it is one line filled and then shrunk, and it can neither claim the
    // growth (svgBlockExtras) nor wrap into it.
    var sharers = 0;
    // A TURNED line is not one either (svgTurned): its block grows across the panel, which the
    // panel's 'y' growth does not move, so it wraps into its own room alone.
    for (var i = 0; i < texts.length; i++) if (!svgFitPlaced(texts[i]) && !svgTurned(texts[i])) sharers++;
    var each = sharers > 0 ? most / sharers : 0;
    for (var j = 0; j < texts.length; j++) {
      svgFitExtraH[texts[j].id] = svgFitPlaced(texts[j]) || svgTurned(texts[j]) ? 0 : each / svgUserScale(texts[j]);
    }
  }
}

/** HOW MUCH EXTRA HEIGHT EACH LINE OF A PANEL TOOK, top line first, in screen px: how much
 *  TALLER the settled block is than the room the design gave it. Measured in the artwork's own
 *  units through getBBox, which ignores transforms - so an entrance in flight cannot change it.
 *
 *  IT IS A HEIGHT, NOT A FLOOR CROSSING, and that distinction is the whole of the defect this
 *  replaced (docs/backlog, 2026-09-05: "the panel gets taller" never grew the panel). The old
 *  reading asked how far the block ran past its room's top plus its room's height, which is
 *  where the room ends only for a block composed against the TOP of its box. A block the designer CENTRED grows
 *  both ways from its middle (svgRecentre), so on the owner's quiz board a question wrapped to
 *  342 units inside 216 units of room stood 63 units above the plate and 13 units short of that
 *  floor - and reported that it needed nothing. Measured as a height the same block asks for the
 *  126 units it is actually over by, whichever edge it is composed against.
 *
 *  A PLACED line asks for nothing: its room is a slot with no height at all (measureSvgRoom), it
 *  never wraps, and the ladder answers it by shrinking. */
function svgBlockExtras(rest) {
  var out = [];
  for (var i = 0; i < rest.texts.length; i++) {
    var t = rest.texts[i];
    var room = svgFitRoom[t.id];
    if (!room || !t.getBBox || svgFitPlaced(t) || svgTurned(t)) { out.push(0); continue; }
    out.push(Math.max(0, (t.getBBox().height - room.height) * svgUserScale(t)));
  }
  return out;
}

/** HOW MUCH OF ITS OWN EXTRA HEIGHT A BLOCK TRAVELS BY, as a fraction, when the panel grows.
 *
 *  One law, read off where the block is composed in its box. The panel grows on one edge, so the
 *  room's TOP edge, its MIDDLE and its BOTTOM edge each move by a different share of what was
 *  granted: growing downwards the top edge does not move, the middle moves half and the bottom
 *  moves all of it. A block stays where it was composed by travelling with the edge it is
 *  composed against - so a top line stays put, a centred one takes half, a bottom one takes all.
 *  Growing upwards is the same sentence upside down.
 *
 *  Before this the answer was the TOP one on both directions, which is right for every stacked
 *  block the runtime had ever actually grown and wrong for a centred one: it would have left the
 *  owner's question standing where it was while the plate grew away underneath it. */
function svgGrowShare(room, dir) {
  // A block HELD under another line of its stack is composed downward, as a top one is (#3641).
  var v = room && room.align && !room.held ? room.align.v : 'top';
  if (v === 'middle') return 0.5;
  if (dir < 0) return v === 'top' ? 1 : 0;
  return v === 'top' ? 0 : 1;
}

function growSvgHeights() {
  var art = document.querySelector('.__PREFIX__-art');
  if (!art) return;
  var frame = art.getBoundingClientRect();
  for (var r = 0; r < NOACG_LAYOUT.rules.length; r++) {
    var rule = NOACG_LAYOUT.rules[r];
    if (rule.axis !== 'y') continue;
    var el = svgLayoutEl(rule.el);
    var rest = svgGrowRest[r];
    if (!el || !rest) continue;
    var extras = svgBlockExtras(rest);
    // Each stack asks for all its lines took, and the panel has to hold the tallest of them: what a
    // tile's word took may not push the lines beside it apart (svgRestOneRule).
    var stacks = [];
    var stackOf = [];
    var tallest = 0;
    for (var e = 0; e < extras.length; e++) {
      var stack = null;
      for (var s = 0; s < stacks.length; s++) if (stacks[s].box === rest.stackBox[e]) stack = stacks[s];
      if (!stack) stacks.push(stack = { box: rest.stackBox[e], total: 0, running: 0, first: rest.texts[e] });
      stack.total += extras[e];
      tallest = Math.max(tallest, stack.total);
      stackOf.push(stack);
    }
    var most = svgGrowRoom(rule, el, frame, rest.dir, rest);
    var grant = Math.min(tallest, most);
    if (!(grant > 0)) continue;

    // THE STACK STAYS AGAINST THE EDGE THE PANEL IS ANCHORED TO. A wrapped block grows
    // DOWNWARDS from its own first baseline - that is how SVG text is drawn - so every line
    // has to travel by exactly the extra height taken on the side the panel is NOT growing
    // towards, or the second line of a name would print through the role under it.
    //
    // Growing UP (the lower third: bottom edge composed against the frame): a line rises by the
    // extra its own block took plus everything BELOW it, so the lowest line never moves and the
    // panel's drawn bottom padding survives untouched.
    // Growing DOWN (a board hung from the top): a line descends by the extra taken ABOVE it, so
    // the top line never moves. Either way the drawn gaps between the lines are exactly kept.
    // Both sentences are the TOP-composed case of one law (svgGrowShare): a block travels with
    // the edge of its own box it is composed against, and a CENTRED block therefore takes half.
    //
    // AND EVERY BLOCK TRAVELS BY A SHARE OF WHAT WAS ACTUALLY GRANTED, never by what it asked
    // for. Where the cap could only pay part of the bill each block gets the same fraction of
    // its own extra, so the stack keeps its shape inside a panel that grew less than it needed
    // and the ladder's shrink answers the rest - the alternative moved the first block by the
    // whole grant and stood the ones under it on top of each other.
    // What is left of the grant moves a stack that took less of it all together, by where its first
    // line is composed. `reach` is how far each line's far edge went, which a chip past it goes too.
    var reach = [];
    for (var k = 0; k < rest.texts.length; k++) {
      var idx = rest.dir < 0 ? rest.texts.length - 1 - k : k;
      var line = rest.texts[idx];
      var own = stackOf[idx];
      var share = own.total > 0 ? Math.min(1, grant / own.total) : 0;
      var took = extras[idx] * share;
      var left = svgGrowShare(svgFitRoom[own.first.id], rest.dir) * (grant - own.total * share);
      var travel = own.running + left + svgGrowShare(svgFitRoom[line.id], rest.dir) * took;
      if (!svgFitPlaced(line) && travel > 0) {
        svgTravel(line, 'stack', (rest.dir * travel) / svgUserScale(line), rest.textBase[idx].base);
      }
      own.running += took;
      reach[idx] = own.running + left;
    }
    for (var c = 0; c < rest.chips.length; c++) {
      var way = 0;
      for (var u = 0; u < rest.chips[c].past.length; u++) way = Math.max(way, reach[rest.chips[c].past[u]]);
      if (way > 0) svgTravel(rest.chips[c].el, 'stack', (rest.dir * way) / svgUserScale(rest.chips[c].el), rest.chips[c].base);
    }
    svgApplyGrowth(rule, el, rest, grant);
  }
}
