// Animation data: the runtime interpreter emitted into every data-driven template
// (docs/STATE_MACHINE_SCHEMA.md). It reads the NOACG_ANIM data literal and defines the
// SAME builder globals the whole platform already depends on (buildInTimeline /
// buildOutTimeline / revealNextStep), so the simulator, wizard thumbnails, control
// engine, and every export work unchanged. Plain commented ES5, no dependencies beyond
// the bundled GSAP, no eval — a professional can read it, or delete the whole region
// and write raw GSAP (the timeline UI then steps aside).

import { ANIMATION_MARK_CLOSE, ANIMATION_MARK_OPEN } from '../lowerThirds/animPresets';
import { ANIM_DECLARATION, animSounds, isAnimData, locateAnimData, serializeAnimData, spliceAnimData, type AnimData } from '../../blocks/animData';
import { SOUND_RUNTIME_V1_JS } from '../../assets/graphicSoundRuntimeV1';
import { EARLIER_SOUND_RUNTIMES_JS, SOUND_RUNTIME_JS } from '../../assets/graphicSoundRuntime';
import { ANIM_INTERPRETER_BEFORE_CARRIED_HASH, ANIM_INTERPRETER_BEFORE_RELOAD_MOTION_HASH, ANIM_INTERPRETER_BEFORE_RELOAD_MOTION_LOOPS_HASH, ANIM_INTERPRETER_BEFORE_DRAWN_TRANSFORM_HASH, ANIM_INTERPRETER_BEFORE_DRAWN_TRANSFORM_LOOPS_HASH, ANIM_INTERPRETER_BEFORE_EXIT_MOVES_HASH, ANIM_INTERPRETER_BEFORE_EXIT_MOVES_LOOPS_HASH, ANIM_INTERPRETER_BEFORE_EXIT_REST_HASH, ANIM_INTERPRETER_BEFORE_HOLD_HASH, ANIM_INTERPRETER_BEFORE_ONE_CUE_REENTRY_HASH, ANIM_INTERPRETER_BEFORE_ONE_KEY_HOLD_HASH, ANIM_INTERPRETER_BEFORE_OWN_INLINE_HASH, ANIM_INTERPRETER_BEFORE_OWN_INLINE_LOOPS_HASH, ANIM_INTERPRETER_BEFORE_PRESS_ENDS_HASH, ANIM_INTERPRETER_BEFORE_PRESS_ENDS_LOOPS_HASH, ANIM_INTERPRETER_BEFORE_SHARED_EASE_HASH, ANIM_INTERPRETER_BEFORE_SOUND_BFCACHE_HASH, ANIM_INTERPRETER_BEFORE_SOUND_BFCACHE_LOOPS_HASH, ANIM_INTERPRETER_BEFORE_SOUND_PAGEHIDE_HASH, ANIM_INTERPRETER_BEFORE_SOUND_PAGEHIDE_LOOPS_HASH, ANIM_INTERPRETER_BEFORE_STEP_OUT_HASH, ANIM_INTERPRETER_BEFORE_TAKE_ENDS_HASH, ANIM_INTERPRETER_BEFORE_TAKE_ENDS_LOOPS_HASH, ANIM_INTERPRETER_BEFORE_TAKE_REARM_HASH, ANIM_INTERPRETER_BEFORE_TAKE_REARM_LOOPS_HASH, ANIM_INTERPRETER_BEFORE_WHOLE_EASE_HASH, ANIM_INTERPRETER_PRE_OUT_JS } from './animRuntimeLegacy';
import { NOACG_EASE_JS, needsEaseRuntime, needsHoldRuntime } from './easeRuntime';
import { contentHash } from '../../model/contentHash';
import { usesAuthoredLoops } from '../../model/animLoopClock';
import { AUTHORED_LOOP_RUNTIME_JS } from './animLoopRuntime';
import { SVG_GROUP_PIVOT_SELECTOR, SVG_GROUP_PIVOT_UNITS, SVG_GROUP_TRACK_CSS } from '../../model/svgGroupTransform';

/** Stored ordinary pivot channels are distinct from historical raw CSS tracks. */
export const ORDINARY_ANCHOR_CHANNELS = { x: 'noacgAnchorX', y: 'noacgAnchorY' } as const;

/** The optional cue-owned loop behavior is generated alongside the frozen legacy body. */
const interpreter = (loopCode: (text: string) => string) => `// ---- The interpreter (the same in every template — edit the DATA above instead) ----
// Steps play on the operator's cues: steps[0] on play(), each middle step on one next()
// press, the last step on stop(). Keyframe times sit on the step's local clock and are
// divided by the speed knob. A keyframe's ease is the ease INTO it (default: the step's).
// When the data carries a "machine", the same cues drive its default path, and the state
// engine below adds operator events (noacgDispatch), timers, and instant snap (noacgSnap).
${NOACG_EASE_JS}
${SOUND_RUNTIME_JS}${loopCode(AUTHORED_LOOP_RUNTIME_JS)}

// A dynamics builder takes the step's ease as a string (its API). It gets the shared curve only
// when GSAP cannot read a string the shared grammar recognizes, so nothing it builds defaults.
function noacgEaseForBuilder(text) {
  return typeof gsap.parseEase(text) === 'function' ? text : noacgEaseOf(text);
}

var noacgStepsPlayed = 0; // how many steps have run (play() = the first)
var noacgLiveTimeline = null;
var noacgOutTimeline = null;

// Capability: live-pose-out-v1. Capture before killing or applying any first key.
function noacgOutActive() { return !!noacgOutTimeline${loopCode(' || !!noacgStyledOut')}; }
function noacgRememberEntrance(tl) {
  if (noacgOutTimeline) noacgOutTimeline.kill();
  noacgOutTimeline = null;
  noacgLiveTimeline = tl;
  return tl;
}

// Capability: exit-rest-v1. What an exit writes where nothing inline was before is undone by the
// next entrance: a host that keeps the document loaded (CasparCG, SPX, OGraf) calls play() again
// after stop(), and a layer the Out faded that the entrance never animates (a results board's rows
// container) stayed faded on air (#1795). Only those properties go back; everything else inline
// (the entrance's own poses, a design's own layout) is left alone.
var noacgExitResidue = [];
var noacgTransformChannel = /^(x|y|z|xPercent|yPercent|scale|scaleX|scaleY|rotation|rotate|rotationX|rotationY|skewX|skewY)$/;
function noacgNoteExitWrite(element, prop) {
  noacgNoteWrites(element, [prop]);
  var css = noacgTransformChannel.test(prop) ? 'transform' : prop;
  // GSAP writes an SVG element's transform into its attribute, and clearing it would also take
  // the position its markup gave it: only an element with no transform there either is noted.
  if (!element.style || element.style[css] !== '' || (css === 'transform' && element.getAttribute && element.getAttribute('transform'))) return;
  noacgExitResidue.push({ element: element, css: css });
}
function noacgClearExitResidue() {
  var residue = noacgExitResidue;
  noacgExitResidue = [];
  for (var i = 0; i < residue.length; i++) gsap.set(residue[i].element, { clearProps: residue[i].css });
}

// Capability: exit-moves-v1. Every move is one transform, so where the entrance scales a piece and
// the exit slides it, the slide would stay under the next entrance (#4526). The moves the exit
// writes are noted at each Take, before the first pose, and go back once the graphic is off air.
// One that changed on air was moved by a step, a design's own code or update(), and is left alone.
// The notes stand until the graphic is off air: an entrance played on air finds pieces moved.
var noacgTakeMoves = [];
var noacgMovesNoted = false; // 'outside' after a reset on air, which leaves pieces outside the root as they stand
var noacgMovesBack = [];
function noacgMovesOf(prop) {
  if (!noacgTransformChannel.test(prop)) return [];
  return ((gsap.plugins.css && gsap.plugins.css.aliases[prop]) || prop).split(',');
}
// GSAP holds this transform: reading it again writes nothing into the document.
function noacgHoldsMove(element) {
  var cache = element._gsap;
  return !!cache && 'x' in cache && !cache.uncache;
}
function noacgMoveNow(element, move) {
  gsap.getProperty(element, move);
  return element._gsap[move]; // as GSAP keeps it, unit and all
}
function noacgSameMove(a, b) {
  var unit = function (value) { return String(value).replace(/^[-+.\\de]+/, '').replace(/^(px|deg)$/, ''); };
  return Math.abs(parseFloat(a) - parseFloat(b)) < 0.001 && unit(a) === unit(b);
}
function noacgMoveText(element) { return element.style.transform + '|' + element.getAttribute('transform'); }
// A transform attribute, or the CSS properties GSAP folds into its own transform.
function noacgPlacedApart(element) {
  var css = getComputedStyle(element);
  return !!element.getAttribute('transform') || ['translate', 'rotate', 'scale'].some(function (name) { return css[name] && css[name] !== 'none'; });
}
function noacgNoteTakeMoves() {
  var noted = noacgMovesNoted, root = document.querySelector(NOACG_ANIM.root);
  var onAir = function (element) { return noted === 'outside' ? !(root && root.contains(element)) : noted; };
  noacgTakeMoves = noacgTakeMoves.filter(function (element) {
    if (onAir(element)) return true;
    element.__noacgTakeMoves = element.__noacgOutMoves = undefined;
    return false;
  });
  var steps = NOACG_ANIM.steps, entered = [];
  noacgMovesNoted = true;
  if (steps.length < 2) return;
  noacgNoteAllDrawn();
  var each = function (step, run) {
    Object.keys(step.layers).forEach(function (selector) {
      var moves = [].concat.apply([], Object.keys(step.layers[selector]).map(noacgMovesOf));
      if (moves.length) document.querySelectorAll(selector).forEach(function (element) { run(element, moves); });
    });
  };
  each(steps[0], function (element) { entered.push(element); });
  var fresh = [];
  each(steps[steps.length - 1], function (element, moves) {
    // A marked group composes its transform in CSS.
    if (!element.getAttribute || element.hasAttribute('data-noacg-group') || element.hasAttribute('data-noacg-carrier')) return;
    var held = noacgHoldsMove(element);
    if (onAir(element) && fresh.indexOf(element) < 0) {
      if (held || element.__noacgTakeMoves || element.__noacgOutMoves) return;
      fresh.push(element);
    }
    if (noacgTakeMoves.indexOf(element) < 0) noacgTakeMoves.push(element);
    // GSAP's first look at a drawn SVG element writes an origin into it, so one that nothing has
    // moved yet is not looked at on air: with no transform its moves are known without that, and
    // else they are noted when a step first moves it.
    held = held || entered.indexOf(element) >= 0;
    if (!held && (noacgPlacedApart(element) || getComputedStyle(element).transform !== 'none')) {
      element.__noacgOutMoves = (element.__noacgOutMoves || []).concat(moves);
      return;
    }
    noacgNoteMoves(element, moves, held);
  });
}
function noacgNoteMoves(element, moves, held) {
  var note = element.__noacgTakeMoves || (element.__noacgTakeMoves = {});
  moves.forEach(function (move) { note[move] = held ? noacgMoveNow(element, move) : /^scale/.test(move) ? 1 : 0; });
}
// Called for each track of the exit before GSAP reads the element for it.
function noacgNoteMoveBack(element, prop) {
  var moves = noacgMovesOf(prop);
  if (!moves.length || !element.style || !element.getAttribute || (element.style.transform === '' && !noacgPlacedApart(element))) return;
  var back = element.__noacgMovesBack;
  if (!back) {
    back = element.__noacgMovesBack = { vars: {}, left: {}, text: null };
    noacgMovesBack.push(element);
    // Nothing has moved it on air: it stands as it was drawn, and goes back to exactly that.
    if (!noacgHoldsMove(element)) {
      back.drawn = { transform: element.getAttribute('transform'), inline: {} };
      ['transform', 'transform-origin', 'translate', 'rotate', 'scale'].forEach(function (name) { back.drawn.inline[name] = element.style.getPropertyValue(name); });
    }
  }
  if (back.drawn) return;
  moves.forEach(function (move) {
    var note = element.__noacgTakeMoves, now = noacgMoveNow(element, move);
    if (!(move in back.vars) && note && move in note && noacgSameMove(note[move], now)) back.vars[move] = now;
  });
}
// Puts back what lies within the root, or with no root everything, and returns those pieces. One
// that something else has moved since the exit wrote it stays as it is.
function noacgPutMovesBack(root) {
  var pieces = noacgMovesBack.filter(function (element) { return !root || root.contains(element); });
  noacgMovesBack = noacgMovesBack.filter(function (element) { return pieces.indexOf(element) < 0; });
  return pieces.map(function (element) {
    var back = element.__noacgMovesBack, drawn = back.drawn;
    element.__noacgMovesBack = undefined;
    if (back.text !== noacgMoveText(element)) return null;
    if (!drawn) gsap.set(element, back.vars);
    else {
      Object.keys(drawn.inline).forEach(function (name) { element.style.setProperty(name, drawn.inline[name]); });
      if (drawn.transform === null) element.removeAttribute('transform');
      else element.setAttribute('transform', drawn.transform);
      element.removeAttribute('data-svg-origin');
      element._gsap.uncache = 1; // GSAP reads it afresh
    }
    return { element: element, back: back };
  }).filter(Boolean);
}
// The end of the exit. Its timeline sets value to 1 there and then calls land(): within the root the
// moves go back once the exit has played out, so what is written off air wins. A seek with events
// suppressed shows the exit's own last frame, and one back over the end takes the moves out again.
function noacgLanding(root) {
  var ended = 0, pieces = null;
  return Object.defineProperty({ land: function () { if (ended && !pieces) pieces = noacgPutMovesBack(root); } }, 'value', {
    get: function () { return ended; },
    set: function (next) {
      if (next === ended) return;
      ended = next;
      noacgMovesNoted = !ended;
      if (ended || !pieces) return;
      pieces.forEach(function (piece) {
        piece.element.__noacgMovesBack = piece.back;
        noacgMovesBack.push(piece.element);
        gsap.set(piece.element, piece.back.left);
        piece.back.text = noacgMoveText(piece.element);
      });
      pieces = null;
    }
  });
}

// Exit motion uses object targets so an older stop() scaffold's killTweensOf('*')
// cannot destroy a repeated Out. The property setter also runs during silent seek.
function noacgExitProxy(element, prop, value) {
  noacgNoteExitWrite(element, prop);
  // What stands now is the exit's until its first move: an Out cut before that still goes back.
  var noted = element.__noacgMovesBack;
  if (noted && noted.text === null && noacgMovesOf(prop).length) noted.text = noacgMoveText(element);
  var proxy = {};
  Object.defineProperty(proxy, 'value', {
    get: function () { return value; },
    set: function (next) { value = next; var vars = {}; vars[prop] = next; gsap.set(element, vars);
      var back = element.__noacgMovesBack, moves = noacgMovesOf(prop);
      if (!back || !moves.length) return; // a fade that outlasts the move says nothing about who moved it last
      moves.forEach(function (move) { back.left[move] = noacgMoveNow(element, move); });
      back.text = noacgMoveText(element);
    }
  });
  return proxy;
}
function noacgExitVisible(element, selector) {
  for (var el = element; el; el = el.parentElement) {
    var style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none') return false;
  }
  for (var s = noacgStepsPlayed; s < NOACG_ANIM.steps.length - 1; s++) {
    if ((NOACG_ANIM.steps[s].reveals || []).indexOf(selector) >= 0) return false;
  }
  return true;
}
// An interrupted exit stretches its last ease over the whole way from the live pose. A slice is
// part of a curve rescaled to its own ends, so stretched that far it can swing well past both;
// the interruption plays the whole curve it was cut from instead.
function noacgWholeEase(text) {
  var parsed = noacgEaseParse(text);
  return parsed && parsed.kind === 'slice' ? parsed.base.text : text;
}
function noacgBuildExit(step, interrupted, silent, early) {
  noacgNoteAllDrawn();
  var speed = NOACG_ANIM.speed || 1;
  // Out's first "carried" seconds finish the motion of the cue before it, which Set Out cut
  // mid-motion; the exit proper starts after them. Out pressed at an earlier step never reached
  // that cue, so it skips them and the exit starts at the press.
  var skip = early ? step.carried || 0 : 0;
  var at = function (time) { return Math.max(0, time - skip); };
  var entries = [];
  Object.keys(step.layers).forEach(function (selector) {
    document.querySelectorAll(selector).forEach(function (element) {
      if (!noacgExitVisible(element, selector)) return;
      Object.keys(step.layers[selector]).forEach(function (prop) {
        var keys = step.layers[selector][prop];
        if (keys.length) noacgNoteMoveBack(element, prop);
        ${loopCode(`// Uniform scale can inherit just one axis from a preceding loop.
        if (keys.length && prop === 'scale' && noacgStillHoldsLoop(element, prop)) {
          ['scaleX', 'scaleY'].forEach(function (axis) {
            entries.push({ element: element, prop: axis, keys: keys, live: gsap.getProperty(element, axis) });
          });
          return;
        }
        `)}if (keys.length) entries.push({ element: element, prop: prop, keys: keys, live: gsap.getProperty(element, prop) });
      });
    });
  });
  if (noacgLiveTimeline) noacgLiveTimeline.kill();
  gsap.killTweensOf('*');
  var effects = Object.assign({}, step, { duration: at(step.duration), layers: {}, spans: undefined, hides: undefined, loops: undefined });
  if (silent) { effects.calls = []; effects.dynamics = []; }
  var tl = buildStepTimeline(effects);
  // Gate only already-visible layers. Object targets survive legacy repeated stop(). An
  // interrupted exit keeps each layer's visibility until it ends and then takes the Out's end
  // state, which also reaches a layer outside the root that the root's own hide cannot.
  Object.keys(step.spans || {}).forEach(function (selector) {
    document.querySelectorAll(selector).forEach(function (element) {
      if (!noacgExitVisible(element, selector)) return;
      var spans = step.spans[selector], times = [interrupted ? step.duration : 0];
      var proxy = noacgExitProxy(element, 'visibility', getComputedStyle(element).visibility);
      if (!interrupted) spans.forEach(function (span) { times.push(span.start, span.end); });
      times.sort(function (a, b) { return a - b; }).forEach(function (time) {
        tl.set(proxy, { value: noacgSpanVisible(spans, time, step.duration) ? 'visible' : 'hidden' }, at(time) / speed);
      });
    });
  });
  (step.hides || []).forEach(function (selector) {
    if (step.spans && step.spans[selector] !== undefined) return;
    document.querySelectorAll(selector).forEach(function (element) {
      tl.set(noacgExitProxy(element, 'opacity', gsap.getProperty(element, 'opacity')), { value: 0 }, at(step.duration) / speed);
    });
  });
  entries.forEach(function (entry) {
    var keys = entry.keys;
    var proxy = noacgExitProxy(entry.element, entry.prop, entry.live);
    var last = keys[keys.length - 1], first = 0;
    // Skipping carried time, the track's exit starts at its first key after it: the key that ends
    // the carried motion there only starts the exit when the exit moves on from it at once.
    if (skip) {
      while (first < keys.length - 1 && keys[first].time < skip) first++;
      if (keys[first].time === skip && first > 0 && first < keys.length - 1 && keys[first - 1].value !== keys[first].value && keys[first + 1].value === keys[first].value) first++;
    }
    if (interrupted && keys.length > 1 && last.time > keys[first].time) {
      var ease = noacgWholeEase(last.ease || step.ease), shape = noacgEaseParse(ease);
      // A final jump (a Hold played backwards) happens where its own segment starts, as it does
      // when Out is not interrupted; until then the live value holds.
      var from = at(shape && shape.kind === 'jump' ? keys[keys.length - 2].time : keys[first].time);
      tl.to(proxy, { value: last.value, duration: (at(last.time) - from) / speed, ease: noacgEaseOf(ease) }, from / speed);
    } else if (early) {
      // A one-key or zero-time track has no span to leave on. From an earlier step its value may be
      // a pose the viewer never saw, so it holds the live value and takes its own as the exit ends.
      // So does a track whose motion is all carried.
      tl.set(proxy, { value: last.value }, at(step.duration) / speed);
    } else {
      ${loopCode(`var held = noacgStillHoldsLoop(entry.element, entry.prop);
      if (held && keys.length === 1) tl.set(proxy, { value: keys[0].value }, at(step.duration) / speed);
      `)}tl.set(proxy, { value: ${loopCode('held ? entry.live : ')}keys[0].value }, 0);
      for (var k = 1; k < keys.length; k++) {
        tl.to(proxy, { value: keys[k].value, duration: (keys[k].time - keys[k - 1].time) / speed,
          ease: noacgEaseOf(keys[k].ease || step.ease) }, keys[k - 1].time / speed);
      }
    }
  });
  return tl;
}

// Visibility is independent of opacity. At an arriving hold keep the interval's
// endpoint; a new cue's timeline owns its departing zero. Disjoint sets seek both ways.
function noacgSpanVisible(spans, time, duration) {
  return spans.some(function (span) {
    return time >= span.start && (time < span.end || time === duration && span.end === duration);
  });
}

// Capability: take-rearm-v1. A Take starts from the graphic's rest, not from what a later step
// left (#3212): a layer a step after the entrance hid, moved or recoloured is put back where it
// was before that step first wrote it, and the entrance then plays over it. A reset puts it back
// too, so a layer outside the root that its clear does not reach keeps its note's answer. What a step's
// keyframes, hides and spans write is noted once, before its first write; where nothing was
// inline the stylesheet is the rest, so the Take clears the property, and otherwise it sets the
// value back. A step's calls and dynamics builders are the design's own and are not undone.
var noacgStepRest = [];
var noacgLaterStep = false;
function noacgNoteRest(element, channel) {
  var rest = element.__noacgRest;
  if (!rest) { rest = element.__noacgRest = { seen: {}, vars: {}, clear: {} }; noacgStepRest.push(element); }
  if (rest.seen[channel]) return;
  rest.seen[channel] = true;
  var transform = noacgTransformChannel.test(channel);
  if (transform && element.__noacgOutMoves && !noacgHoldsMove(element)) {
    noacgNoteMoves(element, element.__noacgOutMoves, true);
    element.__noacgOutMoves = undefined;
  }
  var css = transform ? 'transform' : channel.indexOf('--') === 0 ? channel : channel.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); });
  if (rest.clear[css]) return;
  // A channel the runtime defines on the element itself (an anchor pivot) reads its own value.
  if (channel in element && !(channel in element.style)) {
    var value = element[channel];
    if (typeof value === 'number' && isFinite(value)) rest.vars[channel] = value;
    return;
  }
  // An SVG element's transform lives in its attribute, which clearing would take: it gets its
  // value back instead (the reset keeps the drawn transform, drawn-transform-v1).
  // A CSS property keeps its inline text, unit and all (a 50% width is not 50px); a transform
  // channel is GSAP's own reading of it.
  var inline = element.style.getPropertyValue(css);
  if (inline === '' && !(transform && element.ownerSVGElement)) rest.clear[css] = true;
  else rest.vars[channel] = transform ? gsap.getProperty(element, channel) : inline;
}
function noacgNoteStepRest(step) {
  var note = function (selector, props) {
    document.querySelectorAll(selector).forEach(function (element) {
      if (!element.style) return;
      props.forEach(function (prop) {
        ((gsap.plugins.css && gsap.plugins.css.aliases[prop]) || prop).split(',').forEach(function (channel) { noacgNoteRest(element, channel); });
      });
    });
  };
  Object.keys(step.layers || {}).forEach(function (selector) { note(selector, Object.keys(step.layers[selector])); });
  (step.hides || []).forEach(function (selector) {
    if (!step.spans || step.spans[selector] === undefined) note(selector, ['opacity']);
  });
  Object.keys(step.spans || {}).forEach(function (selector) { note(selector, ['visibility']); });
}
// A step after the entrance (a Next, a machine state) is built through this, so it is noted. The
// note is taken inside buildStepTimeline, after a capability has renamed its channels.
function noacgBuildLaterStep(input) {
  noacgLaterStep = true;
  try { return buildStepTimeline(input); } finally { noacgLaterStep = false; }
}
// Called by a Take (play()) and by a reset, never by an arrow back to the first waypoint on air:
// that one re-enters a state, and the other groups keep what their states show.
function noacgRestoreRest() {
  var elements = noacgStepRest;
  noacgStepRest = [];
  for (var i = 0; i < elements.length; i++) {
    var rest = elements[i].__noacgRest;
    elements[i].__noacgRest = undefined;
    var clear = Object.keys(rest.clear);
    if (clear.length) gsap.set(elements[i], { clearProps: clear.join(',') });
    if (Object.keys(rest.vars).length) gsap.set(elements[i], rest.vars);
  }
}

// Build one step's GSAP timeline from its keyframe data. The first keyframe of a track
// is the starting state, applied instantly at the step start (it "holds backward" —
// the familiar keyframe convention); later keyframes tween from the previous one.
// Takes a step index — or a state's inline timeline object, which plays the same way.
function buildStepTimeline(index) {
  noacgNoteAllDrawn();
  var step = typeof index === 'number' ? NOACG_ANIM.steps[index] : index;
  var speed = NOACG_ANIM.speed || 1;
  if (noacgLaterStep) noacgNoteStepRest(step);
  var tl = gsap.timeline(${loopCode("step.loops ? { smoothChildTiming: true } : undefined")});
  Object.keys(step.spans || {}).forEach(function (selector) {
    var spans = step.spans[selector];
    var times = [0];
    spans.forEach(function (span) { times.push(span.start, span.end); });
    times.sort(function (a, b) { return a - b; }).forEach(function (time) {
      tl.set(selector, { visibility: noacgSpanVisible(spans, time, step.duration) ? 'visible' : 'hidden' }, time / speed);
    });
  });
  Object.keys(step.layers).forEach(function (selector) {
    var tracks = step.layers[selector];
    Object.keys(tracks).forEach(function (prop) {
      var kfs = tracks[prop];
      if (!kfs.length) return;
      var loop = step.loops && step.loops[selector] && step.loops[selector][prop];
      if (loop) {${loopCode(`
        if (loop.range) {
          noacgAddAuthoredLoop(tl, selector, prop, kfs, loop, step, speed);
          document.querySelectorAll(selector).forEach(function (element) { noacgNoteWrites(element, [prop]); });
          return;
        }`)}
        // A looping track plays in its own repeating sub-timeline (a breathing pulse, a
        // marquee-style cycle): the sub-timeline's length is the loop period, and it is
        // added to the step at the track's first keyframe time. repeat -1 = forever.
        var sub = gsap.timeline({
          repeat: loop.repeat,
          yoyo: !!loop.yoyo,
          repeatDelay: (loop.repeatDelay || 0) / speed
        });
        ${loopCode(`var loopWrites = noacgTrackModifiers(tl, prop, true, sub);
        `)}var s0 = {${loopCode(` modifiers: loopWrites `)}};
        s0[prop] = kfs[0].value;
        sub.set(selector, s0, 0);
        for (var j = 1; j < kfs.length; j++) {
          var lv = {${loopCode(` modifiers: loopWrites `)}};
          lv[prop] = kfs[j].value;
          lv.duration = (kfs[j].time - kfs[j - 1].time) / speed;
          lv.ease = noacgEaseOf(kfs[j].ease || step.ease);
          sub.to(selector, lv, (kfs[j - 1].time - kfs[0].time) / speed);
        }
        tl.add(sub, kfs[0].time / speed);${loopCode(`
        noacgOwnLoop(tl, sub, function () { sub.render(sub.totalTime(), true, true); });`)}
        return;
      }
${loopCode(`      var trackWrites = noacgTrackModifiers(tl, prop, false);
`)}      var start = {${loopCode(` modifiers: trackWrites `)}};
      start[prop] = kfs[0].value;
      tl.set(selector, start, 0);
      for (var i = 1; i < kfs.length; i++) {
        var vars = {${loopCode(` modifiers: trackWrites `)}};
        vars[prop] = kfs[i].value;
        vars.duration = (kfs[i].time - kfs[i - 1].time) / speed;
        vars.ease = noacgEaseOf(kfs[i].ease || step.ease);
        tl.to(selector, vars, kfs[i - 1].time / speed);
      }
    });
  });
  // Layers that LEAVE in this step: hide them at the step's end. Their keyframes above
  // animate the exit; this makes the departure definitive (the twin of reveals' pre-hide),
  // so a layer can leave before the final Out. The next Take re-arms it: the step noted the
  // layer's rest before hiding it (take-rearm-v1), and play() puts that rest back.
  (step.hides || []).forEach(function (selector) {
    if (step.spans && step.spans[selector] !== undefined) return;
    tl.set(selector, { opacity: 0${loopCode(`, modifiers: noacgTrackModifiers(tl, 'opacity', false)`)} }, step.duration / speed);${loopCode(`
    noacgRecordHide(tl, selector);`)}
  });
  // Step calls: named template functions fire at their moment on the step's clock (the
  // clock engine's startClock/stopClock — the timeline never owns that logic). Resolved by
  // name at fire time so hand edits and load order never matter; a missing function is a
  // silent no-op. Scrub/settle inherit GSAP's own callback suppression (progress(1, true)),
  // so a settled state never re-fires the clock.
  for (var c = 0; c < (step.calls || []).length; c++) {
    (function (name, at) {
      tl.call(function () {
        noacgRunCall(name);
      }, null, at / speed);
    })(step.calls[c].call, step.calls[c].time);
  }
  // Dynamic motion: a design-owned builder MEASURES the DOM and returns a GSAP
  // tween/timeline (a marquee's width-derived travel, a credits roll, one flip per item).
  // The keyframe data above cannot describe motion whose magnitude depends on the
  // operator's content, so it names a builder instead — the logic stays readable JS,
  // outside this region, where you can edit it. Resolved by name at build time (no eval);
  // a missing builder is a silent no-op.
  //
  // THE LEAD, and why a builder may want it (templates/infographics/igMotion.ts states the rule
  // in full under THE ZERO RULE). A dynamic's time is a HEAD START: the step reveals the graphic
  // at 0 and the measured motion begins a few tenths later, once the panel has settled. A
  // builder that only MOVES things is happy to be added at that offset. A builder that owns a
  // READOUT is not: the operator's data is written before the graphic is taken (SPX, CasparCG
  // and the playout dashboard all call update() and then play()), so a figure emptied to zero
  // when its own count begins is on screen showing the real number until then, and then snaps
  // back to zero to count up to it. So the head start is handed over as opts.lead as well, and
  // a builder that positions its own contents from it says so by marking the timeline it
  // returns - that one is added at 0, where its opening zero lands on the step's first frame.
  // Everything else is added exactly where it always was.
  for (var d = 0; d < (step.dynamics || []).length; d++) {
    (function (name, target, at) {
      var build = window[name];
      if (typeof build !== 'function') return;
      var lead = (at || 0) / speed;
      var segment = noacgNoteWhile(function () { return build(target, { speed: speed, ease: noacgEaseForBuilder(step.ease), lead: lead }); });
      if (segment) tl.add(segment, segment.noacgLeadApplied ? 0 : lead);
    })(step.dynamics[d].build, step.dynamics[d].target, step.dynamics[d].time);
  }
  // Pad to the step's full duration — settled air at the end is part of the step.
  // (A dynamic segment may run LONGER than this: its length is measured at play time, so
  // the step's authored duration is a floor, not a cap.)
  // With calls it is never nothing: painting the first frame of an empty timeline ends it, its calls unrun.
  tl.set({ noacgPad: 0 }, { noacgPad: 1 }, (step.duration || ((step.calls || []).length ? 0.001 : 0)) / speed);
  noacgNoteTweens(tl.getChildren(true, true, false));
  return tl;
}

// Layers revealed by a later step start hidden: pre-apply their reveal step's first
// keyframe values (their "from" state; plain opacity 0 when the step gives them no
// keyframes). Runs inside play()'s timeline, so every replay re-arms the reveals.
function noacgApplyReveals(tl) {
  var steps = NOACG_ANIM.steps;
  for (var s = 1; s < steps.length - 1; s++) {
    (steps[s].reveals || []).forEach(function (selector) {
      var tracks = steps[s].layers[selector];
      if (steps[0].spans && steps[0].spans[selector] !== undefined) return;
      var hidden = false;
      if (tracks) Object.keys(tracks).forEach(function (prop) {
        if (!tracks[prop].length) return;
        var vars = {};
        vars[prop] = tracks[prop][0].value;
        tl.set(selector, vars, 0);
        // transformOrigin is static pivot chrome, not entrance motion — it doesn't pre-hide.
        if (prop !== 'transformOrigin') hidden = true;
      });
      if (!hidden) tl.set(selector, { opacity: 0 }, 0);
    });
  }
}

// noacgPaintFirstFrame(tl): put the timeline's opening values in the DOM NOW, not on the next
// animation frame. Returns the timeline, so a builder can end on it.
//
// Every opening value this interpreter writes is a set() ON the timeline (buildStepTimeline
// above, the root reveal and the reveal pre-arm below), and a GSAP timeline renders nothing
// until the ticker next runs. The operator's cue - play(), next(), a dispatched event - is ONE
// synchronous task, so the browser paints once between that task ending and the first tick. What
// it paints is the graphic exactly as it already was.
//
// Off air that paints nothing, because the root sits at opacity 0. ON AIR it paints everything,
// and a graphic is on air for most of these cues: the studio canvas and the Rehearse panel both
// settle a graphic and then take it, a dashboard, SPX or CasparCG take of a graphic that is
// still up re-enters from a visible state, and EVERY next() and every event transition is by
// definition a cue on a graphic the viewer is already watching.
//
// Measured 2026-09-03 on a settled ig05 "Rising Total": play() returned with #f0 still reading
// its real 124,213 at opacity 1, and the entrance's zero landed 14 ms later. That is the owner's
// 2026-08-28 walk report exactly - the full figure on take, a snap to zero, then the count - and
// it is the frame the ZERO RULE (templates/infographics/igMotion.ts) cannot reach, because the
// zero rule moved the emptying onto the entrance's first frame and the first frame was itself a
// frame late. Eleven readouts across ten designs painted their settled figure that way.
//
// This writes precisely what the next tick would have written, with events suppressed, so timing
// and content are unchanged - only the moment the opening values reach the DOM moves, by one
// frame, onto the cue itself. Callbacks are NOT fired here (a step call at time 0 still runs on
// the first real tick, which is what keeps a clock engine's start unaffected).
function noacgPaintFirstFrame(tl) {
  if (tl) tl.render(0, true, true);
  return tl;
}

// The entrance recipe: step 0, the root reveal, and the reveal pre-arm — shared by play(),
// the machine's entrance, and snap's pose composition, so they can never drift apart.
function noacgEntranceTimeline() {
  noacgClearExitResidue();
  noacgPutMovesBack();
  try { noacgNoteTakeMoves(); } catch (e) { console.error(e); } // a note never keeps a Take off air
  var tl = buildStepTimeline(0);
  tl.set(NOACG_ANIM.root, { opacity: 1 }, 0); // reveal the (CSS-hidden) graphic
  noacgApplyReveals(tl);
  noacgNoteTweens(tl.getChildren(true, true, false)); // a layer a later step reveals, at its first pose
  return noacgRememberEntrance(noacgPaintFirstFrame(tl));
}

// The exit recipe — the Out step plus the off-air cleanup, shared the same way.
function noacgExitTimeline(interrupted, silent) {
  if (!silent && noacgOutTimeline) return noacgOutTimeline;
  var steps = NOACG_ANIM.steps;
  var step = steps.length > 1 ? steps[steps.length - 1] : { duration: 0, ease: 'none', layers: {} };
  if (interrupted === undefined) interrupted = !!noacgLiveTimeline && noacgLiveTimeline.time() < noacgLiveTimeline.duration();${loopCode(`
  interrupted = interrupted || noacgRunningLoop(noacgLiveTimeline) || noacgRunningGroupLoop();
  noacgRetireLoops(noacgLiveTimeline);
  noacgReleaseCueTracks(noacgLiveTimeline);
  noacgRetireGroupLoops();`)}
  // Out from an earlier step, with a Next cue not yet played, leaves from what is on screen as an
  // interrupted Out does: never through the last step's pose or motion the viewer has not seen.
  // A machine's states are an authored graph, not a linear reveal, so it keeps its own exit.
  var early = !NOACG_ANIM.machine && noacgStepsPlayed > 0 && noacgStepsPlayed < steps.length - 1;
  if (early) interrupted = true;
  var tl = noacgBuildExit(step, interrupted, silent, early);
  // Press-revealed layers OUTSIDE the root miss its hide — fade them with the exit
  // (unless the Out step animates them itself). Containment is checked live. The exit starts
  // after the motion Out carries, which Out pressed at an earlier step skips; motion carried
  // on such a layer is not the exit animating it.
  var root = document.querySelector(NOACG_ANIM.root), carried = step.carried || 0;
  tl.__noacgOutSoundAt = (early ? 0 : carried) / (NOACG_ANIM.speed || 1);
  var exits = function (selector) {
    var tracks = step.layers[selector] || {};
    return Object.keys(tracks).some(function (prop) { return tracks[prop].some(function (key) { return key.time > carried; }); });
  };
  for (var s = 1; s < steps.length - 1; s++) {
    (steps[s].reveals || []).forEach(function (selector) {
      var el = document.querySelector(selector);
      if (el && root && !root.contains(el) && !exits(selector)) {
        tl.to(noacgExitProxy(el, 'opacity', gsap.getProperty(el, 'opacity')), { value: 0, duration: Math.min(0.3, step.duration - carried) / (NOACG_ANIM.speed || 1) }, (early ? 0 : carried) / (NOACG_ANIM.speed || 1));
      }
    });
  }
  if (root) tl.set(noacgExitProxy(root, 'opacity', gsap.getProperty(root, 'opacity')), { value: 0 }); // fully hidden; ready to play again
  if (root && !silent) {
    var landing = noacgLanding(root);
    tl.set(landing, { value: 1 }).call(landing.land);
    tl.__noacgLand = landing.land;
  }
  if (!silent) noacgOutTimeline = tl;
  noacgPaintFirstFrame(tl);
  if (tl.__noacgLand && !tl.duration()) tl.__noacgLand(); // that paint was all of it, and ran no call
  return tl;
}

// buildInTimeline(): the entrance. Called by play(). With a machine, play() is the built-in
// reset-and-enter event; without one, the classic linear walk (byte-for-byte).
function buildInTimeline() {
  if (!noacgSoundCanExecute()) return null;
  noacgSoundStopAll();
  if (noacgOutTimeline) noacgOutTimeline.kill();
  noacgOutTimeline = null;
  ${loopCode(`noacgRetireLoops(noacgLiveTimeline);
  noacgClearLoopHolds();
  noacgClearStyledOut();
  `)}if (!NOACG_ANIM.machine) {
    // As noacgEndPresses does: a Next still running counts, and nothing of the cues before is left.
    var left = [];
    for (var cue = noacgLiveTimeline; cue; cue = cue.__noacgBefore) {
      if (cue.parent && cue.__noacgStep) left = noacgCallsLeft(cue.__noacgStep, cue.time()).concat(left); // no parent: a Stop or a snap ended it
      cue.kill();
    }
    noacgFireCalls({ calls: left });
  }
  noacgLiveTimeline = null;
  noacgPutMovesBack(); // Out came after the steps, so it is undone before them
  noacgRestoreRest();
  if (NOACG_ANIM.machine) return noacgMachinePlay();
  noacgStepsPlayed = 1;
  var tl = noacgEntranceTimeline();${loopCode(`
  noacgAdoptCueTracks(tl);`)}
  noacgTrackPath(); // pointer bookkeeping only — playback is untouched
  noacgSoundStart(NOACG_ANIM.steps[0].sound, noacgMachine.groups[0].id);
  return tl;
}

// revealNextStep(): one default-path advance per next() press; null when only Out remains, and
// once Out has started, until the next play(): a Next cue never plays on the way out.
function revealNextStep() {
  if (NOACG_ANIM.machine) return noacgMachineNext();
  if (noacgOutTimeline || noacgStepsPlayed >= NOACG_ANIM.steps.length - 1) return null;
  if (!noacgSoundCanExecute()) return null;
  // Paint the step's opening values on the press, not a frame after it: next() is pressed on a
  // graphic the viewer is already watching, so a frame of the previous step's end pose is the
  // most visible case of all (noacgPaintFirstFrame above).
  noacgSoundLeave(noacgMachine.groups[0].id);
  var step = NOACG_ANIM.steps[noacgStepsPlayed];${loopCode(`
  noacgRetireLoops(noacgLiveTimeline);`)}
  var tl = noacgPaintFirstFrame(noacgBuildLaterStep(noacgStepsPlayed++));${loopCode(`
  noacgAdoptCueTracks(tl);`)}
  noacgSoundStart(step.sound, noacgMachine.groups[0].id);
  tl.__noacgStep = step;
  tl.__noacgBefore = noacgLiveTimeline; // still running: a Next does not end the cue before it
  noacgLiveTimeline = tl;
  noacgTrackPath();
  return tl;
}

// buildOutTimeline(): the exit. Called by stop() — the built-in event that is legal from
// EVERY state (an operator can always take the graphic off air).
function buildOutTimeline() {
  if (noacgOutTimeline) return noacgOutTimeline;${loopCode(`
  if (noacgStyledOut) return noacgStyledOut;`)}
  if (NOACG_ANIM.machine) return noacgMachineStop();
  noacgSoundStopAll();
  var tl = noacgExitTimeline();
  noacgSoundExecute(NOACG_ANIM.steps[NOACG_ANIM.steps.length - 1].sound, noacgMachine.groups[0].id, tl);
  noacgResetPointers();
  return tl;
}

// ---- The state machine (docs/STATE_MACHINE_SCHEMA.md) ----
// States are what the graphic looks like (each one's content is a timeline); transitions are
// arrows fired by operator events or timers; parallel groups run independent small graphs.
// When NOACG_ANIM.machine is absent, the implicit ONE-GROUP linear machine is derived from
// the step chain (mirrors blocks/animMachine.ts deriveMachine — keep them in agreement) and
// playback still runs the classic statements above; the derived machine exists so
// noacgDispatch / noacgSnap / noacgMachineState answer for every template.
var noacgMachine = (function () {
  if (NOACG_ANIM.machine) return NOACG_ANIM.machine;
  function slug(name) {
    var s = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return s || 'state';
  }
  var used = { off: true };
  var states = [{ id: 'off', name: 'Off' }];
  var path = [];
  for (var i = 0; i < NOACG_ANIM.steps.length; i++) {
    var stepName = NOACG_ANIM.steps[i].name;
    var id = slug(stepName);
    for (var n = 2; used[id]; n++) id = slug(stepName) + '-' + n;
    used[id] = true;
    states.push({ id: id, name: stepName });
    path.push(id);
  }
  var transitions = [{ from: 'off', to: path[0], trigger: 'lifecycle', event: 'play' }];
  for (var j = 0; j + 2 < path.length; j++) {
    transitions.push({ from: path[j], to: path[j + 1], trigger: 'operator', event: 'next' });
  }
  if (path.length >= 2) {
    transitions.push({ from: path[path.length - 2], to: path[path.length - 1], trigger: 'lifecycle', event: 'stop' });
  }
  return { groups: [{ id: 'main', initial: 'off', defaultPath: path, states: states, transitions: transitions }] };
})();

var noacgCurrent = {};      // group id -> current state id (pointers move SYNCHRONOUSLY)
var noacgGroupTl = {};      // group id -> that group's running entry timeline
var noacgTimers = {};       // group id -> the armed gsap.delayedCall (timer transitions)
var noacgQueue = [];        // the serial event queue — one event at a time, FIFO
var noacgDraining = false;  // re-entrancy guard: a dispatch during a drain queues behind
(function () {
  for (var g = 0; g < noacgMachine.groups.length; g++) {
    noacgCurrent[noacgMachine.groups[g].id] = noacgMachine.groups[g].initial;
  }
})();

function noacgPathIndex(stateId) {
  var path = noacgMachine.groups[0].defaultPath || [];
  for (var i = 0; i < path.length; i++) if (path[i] === stateId) return i;
  return -1;
}

// Keep the main pointer in step with the classic walk (machine-less playback).
function noacgTrackPath() {
  var main = noacgMachine.groups[0];
  noacgCurrent[main.id] = noacgStepsPlayed > 0 ? main.defaultPath[noacgStepsPlayed - 1] : main.initial;
}

function noacgStateOf(group, id) {
  for (var i = 0; i < group.states.length; i++) if (group.states[i].id === id) return group.states[i];
  return null;
}

function noacgOperatorEdge(group, from, event) {
  for (var i = 0; i < group.transitions.length; i++) {
    var t = group.transitions[i];
    if (t.from === from && t.trigger === 'operator' && t.event === event) return t;
  }
  return null;
}

function noacgTimerEdge(group, from) {
  for (var i = 0; i < group.transitions.length; i++) {
    var t = group.transitions[i];
    if (t.from === from && t.trigger === 'timer') return t;
  }
  return null;
}

// The materialised entrance/exit edge ('play' or 'stop'), looked up POSITIONALLY at its one
// canonical seat — play: initial → the first waypoint; stop: between the last two waypoints.
// This is how the entrance and the exit carry a transition style; a lifecycle edge anywhere
// else never fires (the editor's validator says so out loud). next() never sees these: the
// walk fires OPERATOR arrows only, so stop's edge never makes another press legal.
function noacgLifecycleEdge(event) {
  var main = noacgMachine.groups[0];
  var path = main.defaultPath || [];
  if (path.length < 2) return null;
  var from = event === 'play' ? main.initial : path[path.length - 2];
  var to = event === 'play' ? path[0] : path[path.length - 1];
  for (var i = 0; i < main.transitions.length; i++) {
    var t = main.transitions[i];
    if (t.trigger === 'lifecycle' && t.event === event && t.from === from && t.to === to) return t;
  }
  return null;
}

function noacgCancelTimer(groupId) {
  if (noacgTimers[groupId]) { noacgTimers[groupId].kill(); noacgTimers[groupId] = null; }
}

function noacgCancelAllTimers() {
  for (var g = 0; g < noacgMachine.groups.length; g++) noacgCancelTimer(noacgMachine.groups[g].id);
}

function noacgResetPointers() {
  for (var g = 0; g < noacgMachine.groups.length; g++) {
    noacgCurrent[noacgMachine.groups[g].id] = noacgMachine.groups[g].initial;
  }
}

// The step a state's content comes from: a default-path state's positional step, an off-path
// state's inline timeline, or null for a pose-only state.
function noacgStepFor(group, stateId) {
  if (group === noacgMachine.groups[0]) {
    var idx = noacgPathIndex(stateId);
    if (idx >= 0) return NOACG_ANIM.steps[idx];
  }
  var state = noacgStateOf(group, stateId);
  return state && state.timeline ? state.timeline : null;
}

// The timeline ENTERING a state plays: a default-path state plays its positional step (the
// first through the entrance recipe, the last through the exit recipe), an off-path state
// its inline timeline, a pose-only state nothing (instant).
function noacgEnterTimeline(group, stateId) {
  if (group === noacgMachine.groups[0]) {
    var idx = noacgPathIndex(stateId);
    if (idx === 0) return noacgEntranceTimeline();
    if (idx > 0 && idx === (group.defaultPath || []).length - 1) return noacgExitTimeline();
  }
  var step = noacgStepFor(group, stateId);
  // Same reason as next(): an event transition is fired on a graphic that is already on air, so
  // the state's opening values have to land on the press rather than a frame later - a quiz sent
  // back from Revealed to Question would otherwise paint one more frame with the answer up.
  return step ? noacgPaintFirstFrame(noacgBuildLaterStep(step)) : null;
}

// Run a step's lifecycle calls once, immediately. Snap composes a pose with SUPPRESSED
// callbacks, which is what keeps clocks and loops idle along the route — but a state whose
// look is painted by a call (a quiz's lock dim) would then snap to an incomplete pose. So
// the TARGET state's own calls run once the pose is composed; the states merely passed
// THROUGH stay suppressed, so nothing replays a side effect on the way.
function noacgFireCalls(step) {
  var calls = (step && step.calls) || [];
  for (var i = 0; i < calls.length; i++) {
    // A call that fails never keeps a Take, a Stop or the calls after it from running.
    try { noacgRunCall(calls[i].call); } catch (e) { console.error(e); }
  }
}
// What a call that moves the data writes stands, as what update() writes does.
function noacgRunCall(name) {
  var fn = window[name];
  if (typeof fn !== 'function') return;
  if (noacgMovesData({ call: name })) fn();
  else noacgNoteWhile(fn);
}

// A call the design names as moving its data (the next item, the next question), not its look.
function noacgMovesData(c) {
  return typeof noacgDataCalls !== 'undefined' && noacgDataCalls.indexOf(c.call) >= 0;
}

// The calls of a step a timeline standing at this time has not run yet, in order. At 0 it has run
// none: its first frame was painted with callbacks suppressed.
function noacgCallsLeft(step, at) {
  return ((step && step.calls) || []).filter(function (c) {
    return at === 0 || c.time / (NOACG_ANIM.speed || 1) > at + 0.000001; // GSAP rounds a time to 1e-7
  }).sort(function (a, b) { return a.time - b.time; });
}

// Take and Stop end the presses still waiting. Their calls run first, so a press in the same moment
// (the next question, one more minute) still counts, and nothing of it lands on the graphic that
// comes in. A design that clears its marks in play() calls this before it. A change that has begun is
// finished by a Take; a Stop leaves it alone, since Out holds the picture it interrupts.
// What a styled change cut short wrote on the root is cleared by the next Take: a push would hold
// it off frame. A Stop leaves from it, as from any live pose.
var noacgStyleHeld = false;
function noacgEndPresses(taking) {
  var left = [];
  noacgMachine.groups.forEach(function (group, index) {
    var tl = noacgGroupTl[group.id];
    var from = noacgCurrent[group.id];
    if (!tl || (!taking && !tl.__noacgSwap && tl.time() > 0)) return;
    var styled = !!tl.__noacgSwap;
    var leaving = index === 0 && from === group.initial;
    var step = leaving ? NOACG_ANIM.steps[NOACG_ANIM.steps.length - 1] : noacgStepFor(group, from);
    var entering = index === 0 && noacgPathIndex(from) === 0;
    if (styled ? !tl.__noacgSwapped() : !leaving && !entering) left = left.concat(noacgCallsLeft(step, styled ? 0 : tl.time()));
    if (styled && tl.progress() < 1) noacgStyleHeld = true;
    if (leaving && !styled) return;
    ${loopCode(`noacgRetireLoops(tl);
    noacgReleaseCueTracks(tl);
    `)}tl.kill();
    delete noacgGroupTl[group.id]; // the others stay known, so Out can retire their loops
  });
  // For a Take they run with the machine where the Take puts it, so a call that asks whether its
  // state is still the one on air (a status bug's word) finds that it is not.
  var stood = noacgCurrent;
  if (taking) {
    noacgCurrent = {};
    noacgResetPointers();
    noacgCurrent[noacgMachine.groups[0].id] = (noacgMachine.groups[0].defaultPath || [])[0];
  }
  noacgFireCalls({ calls: left });
  noacgCurrent = stood;
  if (!taking || !noacgStyleHeld) return;
  noacgStyleHeld = false;
  gsap.set(NOACG_ANIM.root, { clearProps: 'opacity,transform,clipPath' });
}

// A timer transition arms when its state's entry timeline SETTLES (a tl.call at the authored
// end). gsap.delayedCall rides the GSAP clock, so time-scaling and callback suppression hold:
// a settled or scrubbed graphic (progress(1, true)) never arms a timer and never
// auto-advances under the operator.
function noacgArmTimer(group, stateId, tl) {
  var edge = noacgTimerEdge(group, stateId);
  if (!edge) return;
  var arm = function () {
    // A change a Stop left running ends after the next Take: the timer is not its any more.
    var now = noacgGroupTl[group.id];
    if (noacgCurrent[group.id] !== stateId || (tl && now && now !== tl)) return false;
    noacgCancelTimer(group.id);
    noacgTimers[group.id] = gsap.delayedCall(edge.after / (NOACG_ANIM.speed || 1), function () {
      noacgTimers[group.id] = null;
      noacgDispatch({ timerGroup: group.id, from: stateId });
    });${loopCode(`
    return true;`)}
  };
  if (tl) ${loopCode('noacgCallAtFiniteEnd(tl, arm)') || 'tl.call(arm, null, tl.duration())'};
  else arm();
}

// Payload fields ride an ACCEPTED event, written through the same helper update() uses —
// a bare update() still never causes a transition.
function noacgApplyPayload(payload) {
  for (var key in payload) {
    if (!Object.prototype.hasOwnProperty.call(payload, key)) continue;
    var el = document.getElementById(key);
    if (!el) continue;
    if (typeof setFieldValue === 'function') setFieldValue(el, payload[key]);
    else el.textContent = payload[key];
  }
}

// A STYLED transition (the arrow's own "style": fade, push-left/right/up/down,
// wipe-left/right): the arrow's animated change plays INSTEAD of the target state's entry
// timeline. Two phases on the root — the old pose leaves, the target pose is composed
// instantly (the snap recipe, suppressed callbacks), the new pose arrives — landing exactly
// where the entry timeline would have settled, so a styled entry and a snap agree on every
// pose. An unknown style returns null and the entry timeline plays: honest degradation.
function noacgStyleTimeline(group, edge${loopCode(', retainOut')}) {
  var style = edge.style;
  var root = document.querySelector(NOACG_ANIM.root);
  var known = { cut: 1, fade: 1, 'push-left': 1, 'push-right': 1, 'push-up': 1, 'push-down': 1, 'wipe-left': 1, 'wipe-right': 1 };
  if (!style || !root || !known[style]) return null;
  noacgNoteWrites(root, ['opacity', 'transform', 'clipPath']);
  var speed = NOACG_ANIM.speed || 1;
  var half = ((edge.duration || 0.6) / speed) / 2;
  var ease = noacgEaseOf(edge.ease || 'power2.inOut');
  var isPush = style.indexOf('push-') === 0;
  var axis = style === 'push-left' || style === 'push-right' ? 'xPercent' : 'yPercent';
  var sign = style === 'push-left' || style === 'push-up' ? -1 : 1;
  var pose = { v: 0 };
  var swapped = false;
  // The pose swap: compose the CURRENT pointers' pose from a clean slate — the SNAP recipe
  // (clear, then replay every group's canonical route with suppressed callbacks). Composing
  // only the target's entry timeline would be wrong twice over: a pose-only branch state
  // (the quiz's Selected) plays nothing, and the entrance's root reveal lives on the ROUTE,
  // not on the target. Idempotent and exposed on the timeline (__noacgSwap): an interrupting
  // event finishes this timeline with SUPPRESSED callbacks, which would skip a tl.call — so
  // the interrupter runs the swap by hand and the pointer's state is always the DOM's.
  var swap = function () {
    if (swapped) return;
    swapped = true;
    noacgResetGraphic();
    noacgStepsPlayed = 0;
    for (var g = 0; g < noacgMachine.groups.length; g++) {
      var gr = noacgMachine.groups[g];
      var target = noacgCurrent[gr.id];
      if (target === gr.initial) continue;
      var route = noacgCanonicalPath(gr, target);
      if (!route) continue;
      for (var s = 0; s < route.length; s++) {
        var enter = noacgEnterTimeline(gr, route[s]);
        if (enter) { enter.pause(0); ${loopCode('noacgSettleCue(enter)') || 'enter.progress(1, true)'};${loopCode(' noacgAdoptCueTracks(enter); noacgRetireLoops(enter);')} enter.kill(); }
        if (gr === noacgMachine.groups[0]) {
          var idx = noacgPathIndex(route[s]);
          if (idx >= 0) noacgStepsPlayed = idx + 1;
        }
      }
    }
    // The reset clears what the data wrote inline too (a team's colour, a fitted size). An empty
    // update writes it again, as a host follows its snaps with one.
    if (typeof update === 'function') try { update('{}'); } catch (e) { console.error(e); }
    ${loopCode(`noacgRepaintOtherLoops(group.id);
    `)}noacgFireCalls(noacgStepFor(group, edge.to));
  };
  var tl = gsap.timeline();
  // Settling a timeline (progress(1, true) — the editor's parked view, thumbnails, the
  // scrub chain) SUPPRESSES callbacks, which would skip the swap and leave the wrong pose.
  // So the styled timeline's own progress() runs the idempotent swap whenever it is seeked
  // to the end — every consumer of the settle recipe lands right with no caller changes.
  var finishAware = function (built) {
    var origProgress = built.progress;
    built.progress = function (v) {
      var r = origProgress.apply(this, arguments);
      if (typeof v === 'number' && v >= 1) swap();
      return r;
    };
    built.__noacgSwap = swap;
    built.__noacgSwapped = function () { return swapped; };
    return built;
  };
  // CUT: the broadcast hard cut — the pose swap alone, no tween on either side. A
  // zero-duration timeline whose one call runs the swap; duration/ease are ignored.
  if (style === 'cut') {
    tl.call(swap);
    return finishAware(tl);
  }${loopCode(`
  var styleTween = retainOut ? function (target, vars) {
    noacgStyledOutTween(tl, target, vars);
  } : tl.to.bind(tl);`)}
  // Phase 1: the old pose leaves.
  if (style === 'fade') {
    ${loopCode('styleTween') || 'tl.to'}(root, { opacity: 0, duration: half, ease: ease });
  } else if (isPush) {
    var outVars = { duration: half, ease: ease };
    outVars[axis] = sign * 120;
    ${loopCode('styleTween') || 'tl.to'}(root, outVars);
  } else {
    ${loopCode('styleTween') || 'tl.to'}(root, { clipPath: style === 'wipe-left' ? 'inset(0% 100% 0% 0%)' : 'inset(0% 0% 0% 100%)', duration: half, ease: ease });
  }
  // The swap, plus parking the root at the IN phase's starting offset (entering from the
  // side the old pose left toward — a continuous push, a continuous wipe).
  tl.call(function () {
    swap();
    if (style === 'fade') {
      pose.v = Number(gsap.getProperty(root, 'opacity'));
      gsap.set(root, { opacity: 0 });
    } else if (isPush) {
      pose.v = Number(gsap.getProperty(root, axis)) || 0;
      var park = {};
      park[axis] = pose.v - sign * 120;
      gsap.set(root, park);
    } else {
      gsap.set(root, { clipPath: style === 'wipe-left' ? 'inset(0% 0% 0% 100%)' : 'inset(0% 100% 0% 0%)' });
    }
  });
  // Phase 2: the new pose arrives, ending on the CAPTURED pose values (function-based ends
  // read them after the swap ran).
  if (style === 'fade') {
    ${loopCode('styleTween') || 'tl.to'}(root, { opacity: function () { return pose.v; }, duration: half, ease: ease });
  } else if (isPush) {
    var inVars = { duration: half, ease: ease };
    inVars[axis] = function () { return pose.v; };
    ${loopCode('styleTween') || 'tl.to'}(root, inVars);
  } else {
    ${loopCode('styleTween') || 'tl.to'}(root, {
      clipPath: 'inset(0% 0% 0% 0%)',
      duration: half,
      ease: ease,
      onComplete: function () { gsap.set(root, { clearProps: 'clipPath' }); }
    });
  }
  tl.set({}, {}, half * 2); // keeps the length when a Take kills the tweens, so it still reads as unfinished
  return finishAware(tl);
}

// Fire one transition: the pointer moves SYNCHRONOUSLY (an event arriving mid-animation
// evaluates against the NEW state), the previous group timeline finishes instantly with
// suppressed callbacks (nothing double-fires), the target state's timeline plays, and the
// target's entry timer arms. Entering the exit state takes the graphic off air.
function noacgFire(group, edge) {
  if (!noacgSoundCanExecute()) return null;
  var isOut = ${loopCode('noacgIsMainOut(group, edge.to)') || `group === noacgMachine.groups[0] && (group.defaultPath || []).length > 1 && edge.to === group.defaultPath[group.defaultPath.length - 1]`};
  if (isOut) noacgSoundStopAll();
  else noacgSoundLeave(group.id);
  noacgCancelTimer(group.id);
  var prev = noacgGroupTl[group.id];
${loopCode(`  // Out captures the live pose before completing or retiring any departing motion.
  if (isOut && noacgRunningGroupLoop()) prev = null;
`)}  if (prev) {
    ${loopCode(`noacgRetireLoops(prev);
    `)}if (prev.progress() < 1) ${loopCode('noacgSettleCue(prev)') || 'prev.progress(1, true)'};
    if (prev.__noacgSwap) prev.__noacgSwap(); // a suppressed finish skipped the pose swap${loopCode(`
    noacgReleaseCueTracks(prev);`)}
    prev.kill();
    noacgGroupTl[group.id] = null;
  }
  noacgCurrent[group.id] = edge.to;
  var main = noacgMachine.groups[0];
  if (group === main) {
    var idx = noacgPathIndex(edge.to);
    if (idx >= 0) noacgStepsPlayed = idx + 1;
  }
  ${loopCode(`var styled = noacgStyleTimeline(group, edge, isOut);
  if (isOut && styled) {
    noacgRetireGroupLoops();
    noacgStyledOut = styled;
  }
  var tl = styled || noacgEnterTimeline(group, edge.to);
  if (!isOut) noacgAdoptCueTracks(tl);`) || 'var tl = noacgStyleTimeline(group, edge) || noacgEnterTimeline(group, edge.to);'}
  ${loopCode(`if (isOut && noacgGroupTl[group.id]) noacgGroupTl[group.id].kill();
  `)}var soundStep = noacgStepFor(group, edge.to);
  noacgSoundExecute(edge.sound || (soundStep && soundStep.sound), group.id, tl, !!edge.sound);
  if (tl) noacgGroupTl[group.id] = tl;
  if (isOut) {${loopCode(`
    noacgRetireGroupLoops();`)}
    // The exit was reached (an authored next-drives-out arrow): off air, like stop().
    noacgCancelAllTimers();
    noacgResetPointers();
  } else {
    noacgArmTimer(group, edge.to, tl);
  }
  return tl;
}

// next() under a machine: the default-path walk. On-path it enters the next waypoint
// (whatever event name the authored arrow carries); the arrow INTO the exit is an authored
// opt-in (without one, next() no-ops when only Out remains — the classic contract). Off-path
// it fires an authored 'next' rejoin arrow if the author drew one; otherwise a deterministic
// no-op.
function noacgProcessNext() {
  var main = noacgMachine.groups[0];
  var path = main.defaultPath || [];
  var cur = noacgCurrent[main.id];
  var i = noacgPathIndex(cur);
  if (i < 0 && cur === main.initial && path.length > 0) {
    // Off air: next() does nothing — play() is how the graphic enters.
    return null;
  }
  if (i >= 0) {
    if (i + 1 >= path.length) return null;
    var target = path[i + 1];
    var authored = null;
    for (var k = 0; k < main.transitions.length; k++) {
      var t = main.transitions[k];
      if (t.from === cur && t.to === target && t.trigger === 'operator') { authored = t; break; }
    }
    if (i + 1 === path.length - 1 && !authored) return null;
    return noacgFire(main, authored || { from: cur, to: target, trigger: 'operator' });
  }
  var rejoin = noacgOperatorEdge(main, cur, 'next');
  return rejoin ? noacgFire(main, rejoin) : null;
}

// Process one queued entry. Timer firings re-check their arming state — the graphic may have
// moved while they sat in the queue — so a stale timer is dropped, never misfired.
function noacgProcessOne(e) {
  if (e.timerGroup) {
    for (var g = 0; g < noacgMachine.groups.length; g++) {
      var tg = noacgMachine.groups[g];
      if (tg.id !== e.timerGroup) continue;
      if (noacgCurrent[tg.id] !== e.from) return null;
      var timerEdge = noacgTimerEdge(tg, e.from);
      return timerEdge ? noacgFire(tg, timerEdge) : null;
    }
    return null;
  }
  if (e.pathStep) return noacgProcessNext();
  if (!NOACG_ANIM.machine) {
    // Machine-less templates keep the classic playback exactly; 'next' is their one event.
    return e.event === 'next' ? revealNextStep() : null;
  }
  // Structural guarding: only groups whose CURRENT state has an arrow for this event fire —
  // several may (parallel groups), none means the event is illegal right now and is dropped.
  var firing = [];
  for (var g2 = 0; g2 < noacgMachine.groups.length; g2++) {
    var group = noacgMachine.groups[g2];
    var edge = noacgOperatorEdge(group, noacgCurrent[group.id], e.event);
    if (edge) firing.push({ group: group, edge: edge });
  }
  if (firing.length === 0) return null;
  if (!noacgSoundCanExecute()) return null;
  if (e.payload) noacgApplyPayload(e.payload);
  var last = null;
  for (var f = 0; f < firing.length; f++) {
    var tl = noacgFire(firing[f].group, firing[f].edge);
    if (tl) last = tl;${loopCode(`
    // The main Out resets every group. The same event cannot re-enter one.
    if (noacgIsMainOut(firing[f].group, firing[f].edge.to)) break;`)}
  }
  return last;
}

// noacgDispatch(event, payload?): send one operator event through the SERIAL queue. Events
// resolve one at a time in arrival order — near-simultaneous events and multi-part updates
// land deterministically and atomically. The optional payload is a flat {field: value} map
// applied only when the event is accepted. Returns the last timeline the event started
// (null when guarded out or queued behind a running drain).
function noacgDispatch(event, payload) {
  noacgQueue.push(typeof event === 'string' ? { event: event, payload: payload } : event);
  if (noacgDraining) return null;
  noacgDraining = true;
  var last = null;
  while (noacgQueue.length > 0) {
    var tl = noacgProcessOne(noacgQueue.shift());
    if (tl) last = tl;
  }
  noacgDraining = false;
  return last;
}

// play() under a machine: the built-in reset-and-enter — every group to its initial state,
// the queue cleared, the entrance played, the first waypoint's timer armed. A STYLE on the
// materialised play edge (cut/fade/push/wipe) plays the styled change instead of the
// entrance timeline, landing on the same settled pose (the swap composes the pointers'
// pose, set below before the timeline runs).
function noacgMachinePlay() {${loopCode(`
  noacgRetireGroupLoops();`)}
  noacgCancelAllTimers();
  noacgQueue.length = 0;
  noacgEndPresses(true);
  noacgResetPointers();
  noacgStepsPlayed = 1;
  var main = noacgMachine.groups[0];
  noacgCurrent[main.id] = (main.defaultPath || [])[0];
  var edge = noacgLifecycleEdge('play');
  var tl = (edge && edge.style !== undefined ? noacgStyleTimeline(main, edge) : null) || noacgEntranceTimeline();
  noacgSoundStart((edge && edge.sound) || NOACG_ANIM.steps[0].sound, main.id);
  noacgGroupTl[main.id] = tl;${loopCode(`
  noacgAdoptCueTracks(tl);`)}
  noacgArmTimer(main, noacgCurrent[main.id], tl);
  return tl;
}

function noacgMachineNext() {
  return noacgDispatch({ pathStep: true });
}

// stop() under a machine: the built-in out — legal from every state, cancels timers, flushes
// the queue, plays the exit, and rests every group at its initial state. A STYLE on the
// materialised stop edge plays the styled change instead of the Out timeline, from WHEREVER
// the graphic is: the pointers rest first, so the swap composes the off pose — and the Out
// step's lifecycle calls still run once at the swap (a clock's stopClock must not be skipped
// just because the exit was styled).
function noacgMachineStop() {
  noacgSoundStopAll();
  noacgCancelAllTimers();
  noacgQueue.length = 0;
  if (noacgCurrent[noacgMachine.groups[0].id] !== noacgMachine.groups[0].initial) noacgEndPresses();
  var edge = noacgLifecycleEdge('stop');
  var styled = edge && edge.style !== undefined ? noacgStyleTimeline(noacgMachine.groups[0], edge${loopCode(', true')}) : null;
  ${loopCode(`if (styled) {
    noacgRetireLoops(noacgLiveTimeline);
    noacgRetireGroupLoops();
    noacgStyledOut = styled;
  }
  `)}var tl = styled || noacgExitTimeline();
  noacgSoundExecute((edge && edge.sound) || NOACG_ANIM.steps[NOACG_ANIM.steps.length - 1].sound, noacgMachine.groups[0].id, tl, !!(edge && edge.sound));
  var before = noacgGroupTl[noacgMachine.groups[0].id];
  if (styled && before && before.__noacgSwap && before !== styled) before.kill(); // this one swaps for it
  noacgGroupTl = {};
  if (styled) noacgGroupTl[noacgMachine.groups[0].id] = styled; // a snap or a press finishes its swap
  noacgResetPointers();
  return tl;
}

// The canonical route to a state: for a main-group waypoint, the default-path prefix; else
// BFS shortest path from the group's initial over authored operator/timer arrows
// (data-condition never fires) plus the walk's own edges, ties resolved by declaration
// order. Mirrors blocks/animMachine.ts canonicalPath — keep them in agreement.
function noacgCanonicalPath(group, targetId) {
  if (targetId === group.initial) return [];
  var isMain = group === noacgMachine.groups[0];
  var path = group.defaultPath || [];
  if (isMain) {
    var pi = noacgPathIndex(targetId);
    if (pi >= 0) return path.slice(0, pi + 1);
  }
  var edges = [];
  if (isMain && path.length > 0) {
    edges.push({ from: group.initial, to: path[0] });
    for (var w = 0; w + 1 < path.length; w++) edges.push({ from: path[w], to: path[w + 1] });
  }
  for (var i = 0; i < group.transitions.length; i++) {
    if (group.transitions[i].trigger !== 'data-condition') edges.push(group.transitions[i]);
  }
  var cameFrom = {};
  var seen = {};
  seen[group.initial] = true;
  var queue = [group.initial];
  while (queue.length > 0) {
    var at = queue.shift();
    for (var e = 0; e < edges.length; e++) {
      var edge = edges[e];
      if (edge.from !== at || seen[edge.to]) continue;
      seen[edge.to] = true;
      cameFrom[edge.to] = at;
      if (edge.to === targetId) {
        var route = [];
        var id = targetId;
        while (id !== group.initial) { route.unshift(id); id = cameFrom[id]; }
        return route;
      }
      queue.push(edge.to);
    }
  }
  return null;
}

// Capability: drawn-transform-v1. GSAP moves an SVG element by writing its transform ATTRIBUTE,
// the one its markup places it with, and clearing the element takes the attribute too: a group
// drawn at translate(400 200) fell back to the artwork's corner the second time its graphic was
// reset. So the attribute is noted whenever GSAP is not holding it, before each cue is built and
// at a reset, and the reset puts the note back: the drawn transform where a cue moved the
// element, and the attribute as it stands where none did, since a design's own code may place a
// layer through it too.
function noacgNoteDrawn(element) {
  // Inside an <svg>: the elements GSAP moves through the attribute. The outermost <svg> it moves
  // through CSS, as it does HTML.
  if (!element.ownerSVGElement) return false;
  // GSAP's own record: it has read or written this transform since the element was last cleared.
  var cache = element._gsap;
  if (!cache || !('x' in cache) || cache.uncache) element.__noacgDrawn = element.getAttribute('transform');
  return true;
}
function noacgNoteAllDrawn() {
  noacgNoteAllInline();
  var all = document.querySelectorAll(NOACG_ANIM.root + ' svg *');
  for (var i = 0; i < all.length; i++) noacgNoteDrawn(all[i]);
}
function noacgClear(element) {
  noacgNoteAllInline();
  var svg = noacgNoteDrawn(element);
  var own = element.__noacgInline, now = own && element.style.cssText;
  gsap.set(element, { clearProps: 'all' });
  // Unnoted, GSAP moved it before any cue was built: the clear is all there is to put back.
  if (svg && element.__noacgDrawn !== undefined) {
    if (element.__noacgDrawn === null) element.removeAttribute('transform');
    else element.setAttribute('transform', element.__noacgDrawn);
    // The clear ends with GSAP reading the transform again, which leaves its own zero origin
    // inline, over the origin a stylesheet gives the element.
    element.style.removeProperty('transform-origin');
    element.removeAttribute('data-svg-origin');
  }
  if (own) noacgPutInlineBack(element, own, now);
}

// Capability: own-inline-v1. A design may place its parts with style attributes, and clearing an
// element takes those too: every such part fell into the corner when an output came back after a
// reload (#4457). So what stands inline before the first cue is noted once, and a reset puts those
// properties back, and only those: one a cue writes (its keyframes, builders and calls) as it was
// noted, any other as it stands now, since update() may have written it since. What shows or hides a
// part is cleared when no cue is known to have changed it, which leaves it to the stylesheet: a part
// update() showed is not hidden again, and an answer a cue's timer showed does not stay up.
var noacgInlineNoted = null; // the elements with a note
var noacgAnimated = /^(opacity|visibility|transform|transform-origin|translate|rotate|scale|clip-path|filter)$/;
function noacgNoteAllInline() {
  if (noacgInlineNoted) return;
  noacgInlineNoted = [];
  var all = document.querySelectorAll('[style]');
  for (var i = 0; i < all.length; i++) {
    var note = document.createElement('i').style;
    note.cssText = all[i].getAttribute('style');
    // GSAP has already moved it: what it writes is not the design's place for the element.
    if (all[i]._gsap) noacgInlineNames(note).forEach(function (name) { if (noacgAnimated.test(name)) note.removeProperty(name); });
    if (!note.length) continue;
    all[i].__noacgInline = note.cssText;
    noacgInlineNoted.push(all[i]);
  }
}
function noacgInlineNames(style) {
  var names = [];
  for (var i = 0; i < style.length; i++) names.push(style[i]);
  return names;
}
// The inline names a property or GSAP channel writes. Asked for as "inherit", any property is valid
// and a shorthand names its longhands.
var noacgWritesOf = {};
function noacgWrittenNames(prop) {
  if (noacgWritesOf[prop]) return noacgWritesOf[prop];
  if (noacgTransformChannel.test(prop)) return noacgWritesOf[prop] = ['transform', 'translate', 'rotate', 'scale'];
  if (prop === 'autoAlpha' || prop === 'alpha') return noacgWritesOf[prop] = ['opacity', 'visibility'];
  var probe = document.createElement('i').style;
  probe.setProperty(prop.indexOf('--') === 0 ? prop : prop.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); }), 'inherit');
  return noacgWritesOf[prop] = noacgInlineNames(probe);
}
function noacgNoteWrites(element, props) {
  if (!element.__noacgInline) return;
  var wrote = element.__noacgWrote || (element.__noacgWrote = {});
  props.forEach(function (prop) { noacgWrittenNames(prop).forEach(function (name) { wrote[name] = true; }); });
}
function noacgNoteTweens(tweens) {
  tweens.forEach(function (tween) {
    if (!tween.targets) return; // a timeline
    tween.targets().forEach(function (target) {
      if (!target || !target.__noacgInline) return;
      noacgNoteWrites(target, Object.keys(tween.vars));
      [].concat(tween.vars.keyframes || []).forEach(function (key) {
        noacgNoteWrites(target, Object.keys(key));
        // Keyframes by percentage name their properties one level down.
        Object.keys(key).forEach(function (at) { if (/%$/.test(at)) noacgNoteWrites(target, Object.keys(key[at])); });
      });
    });
  });
}
// Run a builder or a state's call, and note what it writes itself and what the motion it starts will
// write: an answer a call showed is hidden again when the graphic goes back.
function noacgNoteWhile(run) {
  noacgNoteAllInline();
  if (!noacgInlineNoted.length) return run();
  var before = noacgInlineNoted.map(function (element) { return element.style.cssText; });
  // A tween already running may be update()'s own.
  gsap.getTweensOf(noacgInlineNoted).forEach(function (tween) { tween.__noacgKnown = true; });
  try { return run(); } finally {
    noacgInlineNoted.forEach(function (element, i) {
      if (element.style.cssText === before[i]) return;
      var was = document.createElement('i').style, now = element.style;
      was.cssText = before[i];
      noacgNoteWrites(element, noacgInlineNames(was).concat(noacgInlineNames(now)).filter(function (name) { return was.getPropertyValue(name) !== now.getPropertyValue(name); }));
    });
    noacgNoteTweens(gsap.getTweensOf(noacgInlineNoted).filter(function (tween) { return !tween.__noacgKnown; }));
  }
}
function noacgPutInlineBack(element, own, now) {
  var style = element.style, stood = document.createElement('i').style, wrote = element.__noacgWrote || {};
  stood.cssText = now;
  style.cssText = own;
  noacgInlineNames(style).forEach(function (name) {
    var value = stood.getPropertyValue(name);
    // A shorthand holding a var() reads empty on both sides, and stays as noted.
    if (wrote[name] || value === style.getPropertyValue(name)) return;
    if (value && !/^(display|visibility|opacity)$/.test(name)) style.setProperty(name, value, stood.getPropertyPriority(name));
    else style.removeProperty(name);
  });
}

// Return the graphic to its rest: clear every inline style but the ones it was placed with.
// Self-contained (no editor needed), so snap works identically in exports.
function noacgResetGraphic() {${loopCode(`
  noacgClearLoopHolds();`)}
  noacgRestoreRest(); // layers outside the root, which the clear below does not reach
  if (noacgMovesNoted) noacgMovesNoted = 'outside'; // the root is at rest: the next entrance notes it afresh
  if (noacgOutTimeline) noacgOutTimeline.kill();
  noacgOutTimeline = null;
  noacgLiveTimeline = null;
  var root = document.querySelector(NOACG_ANIM.root);
  if (root) {
    noacgClear(root);
    var all = root.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) noacgClear(all[i]);
  }
  // clearProps wipes INLINE styles, and one of them is not the animation's to wipe: an image
  // field with no picture is hidden inline (setFieldValue removes the src and sets
  // display:none), so clearing it turns an empty field into a 52px broken-image box on air.
  // Re-hide every srcless field image — the data layer's truth, restated after the reset.
  var imgs = document.querySelectorAll('img[id]');
  for (var m = 0; m < imgs.length; m++) {
    if (!imgs[m].getAttribute('src')) imgs[m].style.display = 'none';
  }
  // Press-revealed layers can sit OUTSIDE the root — clear them too.
  for (var s = 1; s < NOACG_ANIM.steps.length - 1; s++) {
    var reveals = NOACG_ANIM.steps[s].reveals || [];
    for (var r = 0; r < reveals.length; r++) {
      var el = document.querySelector(reveals[r]);
      if (el) noacgClear(el);
    }
  }
}

// noacgSnap(assignments, opts?): enter states INSTANTLY — no animation replay. assignments
// is a {groupId: stateId} map; groups not named keep their current state; null means every
// group to its initial — the VISUAL half of reset (data reset stays update()'s job, the two
// are never conflated). The pose is composed by replaying each group's canonical path with
// suppressed callbacks, so clocks, loops and timers stay silent during composition. Entry
// timers then arm by default (recovery: a snapped-into ticker resumes cycling); pass
// { timers: false } to park the graphic (the editor's preview does).
function noacgSnap(assignments, opts) {${loopCode(`
  noacgClearStyledOut();`)}
  opts = opts || {};
  var want = {};
  var g, group;
  for (g = 0; g < noacgMachine.groups.length; g++) {
    group = noacgMachine.groups[g];
    var target = assignments === null || assignments === undefined
      ? group.initial
      : (assignments[group.id] !== undefined ? assignments[group.id] : noacgCurrent[group.id]);
    if (!noacgStateOf(group, target)) target = group.initial;
    want[group.id] = target;
  }
  Object.keys(noacgSoundPlaying).forEach(function (key) {
    var p = noacgSoundPlaying[key];
    if (p.sound.mode !== 'loop' || opts.timers === false || noacgCurrent[p.group] !== want[p.group]) noacgSoundStop(key);
  });
  noacgCancelAllTimers();
  noacgQueue.length = 0;
  // How far the endless motion is in the groups the snap leaves in their state.
  var reached = {};
  noacgMachine.groups.forEach(function (group) {
    var from = noacgCurrent[group.id];
    var tl = noacgGroupTl[group.id];
    if (!tl && group === noacgMachine.groups[0] && (!NOACG_ANIM.machine || noacgPathIndex(from) === 0)) tl = noacgLiveTimeline;
    if (tl && !tl.__noacgSwap && want[group.id] === from) reached[group.id] = tl.time();
  });
  ${loopCode(`noacgRetireLoops(noacgLiveTimeline);
  noacgRetireGroupLoops();
  `)}gsap.killTweensOf('*');
  // A state's calls run on the frame after its press and later, on the press's own timeline, so one
  // left alone lands after the snap: a celebration on a board already taken Back. The snap runs its
  // target states' calls itself, except in a group at its initial state: a press there (a point, one
  // more minute) still counts, so its timeline is left to run. A styled change there (an exit) has
  // lost its tweens, so its swap runs now, with its calls: later it would park the graphic off frame.
  // A change that has begun is finished first, as a second press does: a ticker halfway through one
  // would otherwise make it again.
  noacgMachine.groups.forEach(function (group) {
    var tl = noacgGroupTl[group.id];
    var from = noacgCurrent[group.id];
    if (!tl) return;
    if (want[group.id] === group.initial && from === group.initial) {
      if (!tl.__noacgSwap) return;
      tl.__noacgSwap();
    }
    var at = tl.time();
    if (from !== group.initial && !(tl.__noacgSwap && tl.__noacgSwapped())) {
      if (tl.__noacgSwap) at = 0; // a styled change runs its calls at its swap
      var step = noacgStepFor(group, from);
      var left = noacgCallsLeft(step, at);
      // Of a press that has not begun, only what moves the data, and only where the snap stays put.
      if (at === 0) left = want[group.id] === from ? left.filter(noacgMovesData) : [];
      noacgFireCalls({ calls: left });
    }
    tl.kill();
  });
  // An exit cut short still runs what it had left, a clock's stop.
  if (noacgOutTimeline && want[noacgMachine.groups[0].id] === noacgMachine.groups[0].initial) {
    noacgFireCalls({ calls: noacgCallsLeft(NOACG_ANIM.steps[NOACG_ANIM.steps.length - 1], noacgOutTimeline.time()) });
  }
  if (noacgLiveTimeline) noacgLiveTimeline.kill(); // without a machine no group holds it
  noacgGroupTl = {};
  noacgResetGraphic();
  noacgStepsPlayed = 0;
  var stood = Object.assign({}, noacgCurrent);
  noacgResetPointers();
  for (g = 0; g < noacgMachine.groups.length; g++) {
    group = noacgMachine.groups[g];
    if (want[group.id] === group.initial) continue;
    var route = noacgCanonicalPath(group, want[group.id]);
    if (!route) continue; // unreachable — the group rests at its initial state
    for (var s = 0; s < route.length; s++) {
      var tl = noacgEnterTimeline(group, route[s]);
      if (tl && opts.timers !== false && s === route.length - 1 && tl.duration() >= 1e9) {
        // On air a ticker crawls and a holding screen breathes, after an instant Take or update and
        // after an output that reloaded: the state stands at the end of what ends, and its endless
        // loops go on from where they were, or from their start.
        tl.pause(0).time(tl.getChildren(false).reduce(function (end, child) {
          return child.totalDuration() < 1e9 ? Math.max(end, child.endTime(true)) : end;
        }, reached[group.id] || 0) + 0.001, true).play(); // past a call at that very moment: it runs below
        if (NOACG_ANIM.machine) noacgGroupTl[group.id] = tl;
        else noacgLiveTimeline = tl;${loopCode(`
        noacgAdoptCueTracks(tl);`)}
      } else if (tl) { tl.pause(0); ${loopCode('noacgSettleCue(tl)') || 'tl.progress(1, true)'};${loopCode(' noacgAdoptCueTracks(tl); noacgRetireLoops(tl);')} if (tl.__noacgLand) tl.__noacgLand(); tl.kill(); }
      noacgCurrent[group.id] = route[s];
      if (group === noacgMachine.groups[0]) {
        var idx = noacgPathIndex(route[s]);
        if (idx >= 0) noacgStepsPlayed = idx + 1;
      }
    }
    // The target state's own effects. In the state it already stands in, not those that move the
    // data: a ticker would go to its next item with every instant update.
    var own = noacgStepFor(group, want[group.id]);
    noacgFireCalls(stood[group.id] === want[group.id] ? { calls: noacgCallsLeft(own, 0).filter(function (c) { return !noacgMovesData(c); }) } : own);
    if (opts.timers !== false) noacgArmTimer(group, want[group.id], null);
  }
  if (opts.timers !== false) noacgSoundRestore();
  return noacgMachineState();
}

// A copy of the machine's pointers — for tests, the editor's state chip, and recovery.
function noacgMachineState() {
  var out = { groups: {} };
  for (var g = 0; g < noacgMachine.groups.length; g++) {
    var id = noacgMachine.groups[g].id;
    out.groups[id] = noacgCurrent[id];
  }
  return out;
}
// Decode ahead of readiness; errors are retained for warm/load and never cause a cue-time fetch.
noacgSoundPrepare().catch(function (e) { console.error(String(e.message || e)); });
`;

/** The data block's header comment — emitted above the literal (JSON carries no comments,
 *  so the explanation lives here, where hand edits preserve it). */
export const ANIM_INTERPRETER_JS = interpreter(() => '');
const authoredLoopInterpreter = interpreter(text => text);

const DATA_HEADER = `// The graphic's animation as DATA. Steps play in order — the first on ▶ play(), each
// middle step on one » next() press (SPX Continue), the last on ■ stop(). Each layer's
// properties are keyframe lists on the step's local clock: { "time", "value", "ease" }.
// "reveals" names the layers that first become visible in that step; "hides" names the
// layers that leave in it; "calls" fires named template functions (a clock engine's
// startClock/stopClock) at their moment on the step's clock; "loops" makes a layer's track
// repeat (repeat -1 = forever, yoyo = breathe back and forth); "dynamics" adds MEASURED
// motion — a named builder function (defined below, outside this block) reads the DOM and
// returns the tween, which is how a marquee travels exactly one track-width no matter how
// much text the operator types. An optional "machine" adds a STATE GRAPH over the steps:
// parallel groups of states (each state's content is a timeline — the steps are the default
// path's, in order), transitions fired by operator events (noacgDispatch) or timers, and
// instant snap to any state (noacgSnap). Without it the steps ARE the machine: a linear
// walk driven by play/next/stop. The timeline UI reads and writes this block — and so can
// you: edit a number and press play.`;

/**
 * The first line of a scaffold `stop()` that keeps its own `activeTl` and kills it before asking
 * for the exit (the infographic and competition scaffolds). Once Out has started, `activeTl` IS
 * the running exit and `buildOutTimeline()` hands that same timeline back, so a repeated Stop
 * killed the exit and froze the graphic half-way out, on air (issue #759). The interpreter's
 * `noacgOutActive()` says an exit is under way, and `buildOutTimeline()` then returns it (an exit
 * a timer started too, which `activeTl` never saw). A hand-written GSAP region has no interpreter
 * and keeps the old kill-and-rebuild, which leaves from the live pose.
 */
export const STOP_AGAIN_GUARD_JS = "if (typeof noacgOutActive === 'function' && noacgOutActive()) return (activeTl = buildOutTimeline());";

// Keep the element as GSAP's target for cancellation and live Out capture. The local
// accessor interpolates numeric units without changing the renderer's plugin registry.
const LOCAL_PIVOT_TRACK_JS = `var noacgLocalPivotProperty = (function () {
  var source, reserved, next = 0, accessors = new Map();
  return function (element, css, units) {
    if (source !== NOACG_ANIM) {
      accessors.forEach(function (properties, target) {
        Object.keys(properties).forEach(function (axis) { delete target[properties[axis]]; });
      });
      accessors.clear();
      source = NOACG_ANIM;
      reserved = Object.create(null);
      source.steps.forEach(function (step) {
        [step.layers, step.loops || {}].forEach(function (layers) {
          Object.keys(layers).forEach(function (selector) {
            Object.keys(layers[selector]).forEach(function (key) { reserved[key] = true; });
          });
        });
      });
    }
    var properties = accessors.get(element);
    if (!properties) { properties = Object.create(null); accessors.set(element, properties); }
    if (properties[css]) return properties[css];
    var name;
    do { name = '__noacgPivot_' + next++; }
    while (reserved[name] || name in element || name in element.style || name in gsap.plugins);
    Object.defineProperty(element, name, {
      configurable: true,
      get: function () { return parseFloat(getComputedStyle(element).getPropertyValue(css)) * units; },
      set: function (value) { element.style.setProperty(css, (value / units) + 'px'); }
    });
    return properties[css] = name;
  };
})();
function noacgMapPivotStep(step, mapFor) {
  var layers = step.layers, loops = step.loops;
  function mapKeys(tracks, convert) {
    var mapped = Object.create(null);
    Object.keys(tracks).forEach(function (key) { mapped[convert(key)] = tracks[key]; });
    return mapped;
  }
  Object.keys(step.layers).forEach(function (selector) {
    var convert = mapFor(selector, step.layers[selector]);
    if (!convert) return;
    if (layers === step.layers) layers = Object.assign({}, layers);
    layers[selector] = mapKeys(step.layers[selector], convert);
    if (step.loops && step.loops[selector]) {
      if (loops === step.loops) loops = Object.assign({}, loops);
      loops[selector] = mapKeys(step.loops[selector], convert);
    }
  });
  return layers === step.layers ? step : Object.assign({}, step, { layers: layers, loops: loops });
}`;

// Under this exact opt-in body the stored private channels belong to ordinary pivots.
const ANCHOR_REPLAY_JS = `// Capability: owned-anchor-replay-v1.
(function (stepTimeline, exitTimeline, applyReveals, enter) {
  var axes = Object.assign(Object.create(null), ${JSON.stringify({ [ORDINARY_ANCHOR_CHANNELS.x]: '--base-anchor-x', [ORDINARY_ANCHOR_CHANNELS.y]: '--base-anchor-y' })});
  function owner(selector) {
    var targets = document.querySelectorAll(selector);
    return targets.length === 1 && !targets[0].hasAttribute('data-noacg-group') ? targets[0] : null;
  }
  function adapt(step) {
    return noacgMapPivotStep(step, function (selector, tracks) {
      if (!Object.keys(axes).some(function (key) { return tracks[key] && tracks[key].length; })) return null;
      var element = owner(selector);
      return element && function (key) { return axes[key] ? noacgLocalPivotProperty(element, axes[key], 1) : key; };
    });
  }
  buildStepTimeline = function (input) { return stepTimeline(adapt(typeof input === 'number' ? NOACG_ANIM.steps[input] : input)); };
  noacgBuildExit = function (step, interrupted, silent, early) { return exitTimeline(adapt(step), interrupted, silent, early); };
  noacgApplyReveals = function (timeline) {
    applyReveals({ set: function (selector, vars, at) {
      var property = Object.keys(vars)[0], element = axes[property] && owner(selector);
      if (!element) { timeline.set(selector, vars, at); return; }
      var mapped = {};
      mapped[noacgLocalPivotProperty(element, axes[property], 1)] = vars[property];
      timeline.set(selector, mapped, at);
    } });
  };
  var source, tracks;
  noacgEntranceTimeline = function () {
    if (source !== NOACG_ANIM) {
      source = NOACG_ANIM;
      tracks = Object.create(null);
      source.steps.forEach(function (step) {
        Object.keys(step.layers).forEach(function (selector) {
          var layer = step.layers[selector];
          Object.keys(axes).forEach(function (name) {
            if (layer[name] && layer[name].length) {
              if (!tracks[selector]) tracks[selector] = {};
              tracks[selector][axes[name]] = true;
            }
          });
        });
      });
    }
    Object.keys(tracks).forEach(function (selector) {
      var element = owner(selector);
      if (element) Object.keys(tracks[selector]).forEach(function (property) { element.style.removeProperty(property); });
    });
    return enter();
  };
})(buildStepTimeline, noacgBuildExit, noacgApplyReveals, noacgEntranceTimeline);`;

// A marked group composes its transform in CSS. Translate its authored channels once, then
// let the same step and exit builders provide holds, ease, visibility and interruption.
const SVG_GROUP_RUNTIME_JS = `// Capability: svg-group-fixed-frame-v1.
function noacgHasSvgGroupPivot(element) {
  return element && element.localName === 'g' && element.namespaceURI === 'http://www.w3.org/2000/svg'
    && (element.hasAttribute('data-noacg-group') || element.hasAttribute('data-noacg-carrier'))
    && element.matches('${SVG_GROUP_PIVOT_SELECTOR}');
}
function noacgSvgGroup(selector) {
  if (!/^#[a-zA-Z_][\\w-]*$/.test(selector)) return null;
  var matches = document.querySelectorAll(selector);
  var element = matches.length === 1 && matches[0];
  return noacgHasSvgGroupPivot(element) && selector === '#' + element.id ? element : null;
}
function noacgSvgGroupDisplay(selector, hidden) {
  var element = noacgSvgGroup(selector);
  if (!element || (NOACG_ANIM.steps[0].spans || {})[selector] !== undefined) return null;
  return { display: hidden ? 'none' : 'inline' };
}
(function (stepTimeline, exitTimeline, applyReveals, enter, reset) {
  var channels = Object.assign(Object.create(null), ${JSON.stringify(SVG_GROUP_TRACK_CSS)});
  var axes = Object.assign(Object.create(null), { '--base-anchor-x': true, '--base-anchor-y': true });
  var runtimeProperties = Object.keys(channels).map(function (key) { return channels[key]; }).concat(Object.keys(axes), 'display');
  function adapt(step) {
    return noacgMapPivotStep(step, function (selector) {
      var element = noacgSvgGroup(selector);
      return element && function (key) {
        return axes[key] ? noacgLocalPivotProperty(element, key, ${SVG_GROUP_PIVOT_UNITS}) : channels[key] || key;
      };
    });
  }
  buildStepTimeline = function (input) {
    var step = typeof input === 'number' ? NOACG_ANIM.steps[input] : input;
    var timeline = stepTimeline(adapt(step));
    (step.reveals || []).forEach(function (selector) {
      var display = noacgSvgGroupDisplay(selector, false);
      if (display) timeline.set(selector, display, 0);
    });
    return timeline;
  };
  noacgBuildExit = function (step, interrupted, silent, early) {
    return exitTimeline(adapt(step), interrupted, silent, early);
  };
  noacgApplyReveals = function (timeline) {
    var hidden = Object.create(null);
    applyReveals({ set: function (selector, vars, at) {
      var display = noacgSvgGroupDisplay(selector, true);
      if (!display) timeline.set(selector, vars, at);
      else if (!hidden[selector]) {
        hidden[selector] = true;
        timeline.set(selector, display, at);
      }
    } });
  };
  function resetGroups() {
    document.querySelectorAll('g${SVG_GROUP_PIVOT_SELECTOR}').forEach(function (element) {
      if (!noacgSvgGroup('#' + element.id)) return;
      runtimeProperties.forEach(function (property) { element.style.removeProperty(property); });
      // GSAP's clearProps reparses SVG transforms and inserts a zero inline origin.
      // A canonical group always gets its base origin from its own CSS instead.
      element.style.removeProperty('transform-origin');
      element.removeAttribute('data-svg-origin');
    });
  }
  noacgEntranceTimeline = function () {
    resetGroups();
    return enter();
  };
  noacgResetGraphic = function () {
    reset();
    resetGroups();
  };
})(buildStepTimeline, noacgBuildExit, noacgApplyReveals, noacgEntranceTimeline, noacgResetGraphic);`;

/** Emit the full marked ANIMATION region for a data-driven template. */
export function emitAnimRegion(data: AnimData): string {
  return `${ANIMATION_MARK_OPEN}
${DATA_HEADER}
${ANIM_DECLARATION} = ${serializeAnimData(data)};

${usesAuthoredLoops(data) ? authoredLoopInterpreter : ANIM_INTERPRETER_JS}
${ANIMATION_MARK_CLOSE}`;
}

/** THE UPGRADE GATE: true when a template's frozen interpreter carries the state-machine
 *  engine. spliceAnimData replaces only the data literal — a saved template keeps whatever
 *  interpreter it was emitted with — so machine-bearing data must NEVER be spliced under an
 *  older interpreter that can't run it. A machine writer checks this first and re-emits the
 *  whole region (replaceRegionWithAnimData) when it is false. */
export function hasMachineRuntime(js: string): boolean {
  return /function noacgDispatch/.test(js);
}

/** Same pairing idea for TRANSITION STYLES: a `style` on an arrow needs the interpreter
 *  that consumes it (noacgStyleTimeline) — under an older one it would parse and silently
 *  never play. */
export function hasTransitionStyleRuntime(js: string): boolean {
  return /function noacgStyleTimeline/.test(js);
}

/** The 'cut' style landed after the first style runtime: a frozen interpreter with styles
 *  but no cut would silently play the entry timeline instead, so a cut-bearing write must
 *  re-emit the region. The emitted `known` map is the marker. */
export function hasCutStyleRuntime(js: string): boolean {
  return hasTransitionStyleRuntime(js) && /\bcut: 1\b/.test(js);
}

/** The materialised entrance/exit edges landed after the first style runtime: a styled
 *  lifecycle edge needs the interpreter whose play()/stop() consult it (noacgLifecycleEdge) —
 *  under an older one the style would parse and silently never play. */
export function hasLifecycleStyleRuntime(js: string): boolean {
  return /function noacgLifecycleEdge/.test(js);
}

/** Does any arrow carry a transition style (the reserved fields, now consumed)? */
export function dataUsesTransitionStyles(data: AnimData): boolean {
  return (data.machine?.groups ?? []).some((g) => g.transitions.some((t) => t.style !== undefined));
}

/** Does a LIFECYCLE edge carry a style (the newest pairing check — see above)? */
export function dataUsesLifecycleStyle(data: AnimData): boolean {
  return (data.machine?.groups ?? []).some((g) =>
    g.transitions.some((t) => t.trigger === 'lifecycle' && t.style !== undefined),
  );
}

/** Does any arrow carry the 'cut' style specifically (the newer pairing check)? */
export function dataUsesCutStyle(data: AnimData): boolean {
  return (data.machine?.groups ?? []).some((g) => g.transitions.some((t) => t.style === 'cut'));
}

/** True when the interpreter carries the shared ease runtime (G01, templates/shared/easeRuntime.ts). */
export function hasEaseRuntime(js: string): boolean {
  return /function noacgEase\(/.test(js);
}

/** True when the interpreter's ease grammar plays hold and jump (shared-ease-v2, R1.2a.2). */
export function hasHoldRuntime(js: string): boolean {
  return js.includes('Capability: shared-ease-v2.');
}

/** True when any ease in the data passes `needs`. */
function dataUses(data: AnimData, needs: (text: string) => boolean): boolean {
  const visit = (value: unknown): boolean => Array.isArray(value) ? value.some(visit)
    : !!value && typeof value === 'object' && Object.entries(value).some(([key, item]) =>
      key === 'ease' && typeof item === 'string' ? needs(item) : visit(item));
  return visit(data);
}
/** True when any ease in the data is a form only the shared ease runtime plays (cubic-bezier,
 *  slice, hold, jump): under an older interpreter GSAP would silently replace it with its default. */
export const dataUsesExactEase = (data: AnimData) => dataUses(data, needsEaseRuntime);
/** True when any ease in the data is hold or jump, which the G01 and R1.2a.1 grammars lack. */
export const dataUsesHoldEase = (data: AnimData) => dataUses(data, needsHoldRuntime);

/**
 * THE machine-safe write — what every editing surface should use.
 *
 * `spliceAnimData` replaces only the object literal, so a saved template keeps whatever
 * interpreter it was emitted with. That is fine until the data grows a MACHINE: machine-bearing
 * data under a pre-machine interpreter would parse and then do nothing. When that pairing would
 * break, re-emit the whole region instead (the same move the `hides` early-exit makes) — and
 * identically when the data grows a transition STYLE the frozen interpreter cannot play.
 */
export function writeAnimData(js: string, data: AnimData): string | null {
  if (usesAuthoredLoops(data)) return writeOutData(js, data);
  if (animSounds(data).length && !/\/\/ Capability: graphic-sound-v[12]/.test(js)) return writeOutData(js, data);
  if ((data.steps.some(step => step.spans || step.carried) || dataUsesExactEase(data)) &&
      !js.replace(/\r\n/g, '\n').includes(ANIM_INTERPRETER_JS.replace(/\r\n/g, '\n')) &&
      !hasLoopRuntime(js)) {
    return writeOutData(js, data);
  }
  if (data.machine && !hasMachineRuntime(js)) return replaceRegionWithAnimData(js, data);
  if (dataUsesTransitionStyles(data) && !hasTransitionStyleRuntime(js)) return replaceRegionWithAnimData(js, data);
  if (dataUsesCutStyle(data) && !hasCutStyleRuntime(js)) return replaceRegionWithAnimData(js, data);
  if (dataUsesLifecycleStyle(data) && !hasLifecycleStyleRuntime(js)) return replaceRegionWithAnimData(js, data);
  return spliceAnimData(js, data);
}

function interpreterBody(js: string): string | null {
  const text = js.replace(/\r\n/g, '\n');
  const location = locateAnimData(text), start = text.indexOf(ANIMATION_MARK_OPEN), end = text.indexOf(ANIMATION_MARK_CLOSE);
  if (!location || start < 0 || end < location.end) return null;
  const prefix = text.slice(start, location.start).trim();
  if (prefix !== `${ANIMATION_MARK_OPEN}\n${DATA_HEADER}\n${ANIM_DECLARATION} =`.replace(/\r\n/g, '\n')) return null;
  return text.slice(location.end, end).replace(/^;\s*/, '').trim();
}

const normalizeBody = (body: string) => body.replace(/\r\n/g, '\n').trim();
const currentInterpreter = normalizeBody(ANIM_INTERPRETER_JS);
const loopInterpreter = normalizeBody(authoredLoopInterpreter);
const anchorCapability = LOCAL_PIVOT_TRACK_JS + '\n\n' + ANCHOR_REPLAY_JS;
const svgGroupCapability = LOCAL_PIVOT_TRACK_JS + '\n\n' + SVG_GROUP_RUNTIME_JS;
const suffixes = [
  { text: '', anchor: false, group: false },
  { text: '\n\n' + anchorCapability, anchor: true, group: false },
  { text: '\n\n' + svgGroupCapability, anchor: false, group: true },
  { text: '\n\n' + anchorCapability + '\n\n' + SVG_GROUP_RUNTIME_JS, anchor: true, group: true },
  { text: '\n\n' + svgGroupCapability + '\n\n' + ANCHOR_REPLAY_JS, anchor: true, group: true },
];
const interpreters = [currentInterpreter, loopInterpreter].flatMap(base =>
  suffixes.map(suffix => ({ ...suffix, body: base + suffix.text, loops: base === loopInterpreter })));

/** Earlier bodies that took the same capabilities the current one does: before a reset kept drawn
 *  SVG transforms, before a Take put back what a later step left (#3212), and so on; each hash's
 *  comment in animRuntimeLegacy.ts says what changed after it. */
const EARLIER_BODIES: Record<string, boolean> = {
  [ANIM_INTERPRETER_BEFORE_DRAWN_TRANSFORM_HASH]: false,
  [ANIM_INTERPRETER_BEFORE_DRAWN_TRANSFORM_LOOPS_HASH]: true,
  [ANIM_INTERPRETER_BEFORE_TAKE_REARM_HASH]: false,
  [ANIM_INTERPRETER_BEFORE_TAKE_REARM_LOOPS_HASH]: true,
  [ANIM_INTERPRETER_BEFORE_SOUND_PAGEHIDE_HASH]: false,
  [ANIM_INTERPRETER_BEFORE_SOUND_PAGEHIDE_LOOPS_HASH]: true,
  [ANIM_INTERPRETER_BEFORE_SOUND_BFCACHE_HASH]: false,
  [ANIM_INTERPRETER_BEFORE_SOUND_BFCACHE_LOOPS_HASH]: true,
  [ANIM_INTERPRETER_BEFORE_ONE_CUE_REENTRY_HASH]: false,
  [ANIM_INTERPRETER_BEFORE_PRESS_ENDS_HASH]: false,
  [ANIM_INTERPRETER_BEFORE_PRESS_ENDS_LOOPS_HASH]: true,
  [ANIM_INTERPRETER_BEFORE_TAKE_ENDS_HASH]: false,
  [ANIM_INTERPRETER_BEFORE_TAKE_ENDS_LOOPS_HASH]: true,
  [ANIM_INTERPRETER_BEFORE_RELOAD_MOTION_HASH]: false,
  [ANIM_INTERPRETER_BEFORE_RELOAD_MOTION_LOOPS_HASH]: true,
  [ANIM_INTERPRETER_BEFORE_OWN_INLINE_HASH]: false,
  [ANIM_INTERPRETER_BEFORE_OWN_INLINE_LOOPS_HASH]: true,
  [ANIM_INTERPRETER_BEFORE_EXIT_MOVES_HASH]: false,
  [ANIM_INTERPRETER_BEFORE_EXIT_MOVES_LOOPS_HASH]: true,
};

/** A recorded body may already carry the current sound runtime: preview and export swap an earlier
 *  one in before the interpreter is recognized (upgradeSoundRuntime). Hash it as it was recorded. */
function recordedHashes(body: string): string[] {
  if (!body.includes(SOUND_RUNTIME_JS)) return [contentHash(body)];
  return [body, ...EARLIER_SOUND_RUNTIMES_JS.map(earlier => body.replace(SOUND_RUNTIME_JS, () => earlier))].map(contentHash);
}

/** An earlier body, with whichever capabilities it had taken. It is owned as the current body is,
 *  and preview, save and export bring it up to date. */
function earlierBody(body: string) {
  for (const suffix of suffixes) {
    if (!body.endsWith(suffix.text)) continue;
    const hash = recordedHashes(body.slice(0, body.length - suffix.text.length)).find(hash => hash in EARLIER_BODIES);
    if (hash) return { ...suffix, loops: EARLIER_BODIES[hash] };
  }
  return undefined;
}

function ownedInterpreter(js: string) {
  const body = interpreterBody(js);
  if (body === null) return undefined;
  return interpreters.find(variant => variant.body === body) ?? earlierBody(body);
}

/** The same source with another interpreter body, in the source's own line endings. */
function withInterpreterBody(js: string, body: string): string {
  const literal = locateAnimData(js)!;
  const close = js.indexOf(ANIMATION_MARK_CLOSE, literal.end);
  const region = js.slice(literal.end, close);
  const start = region.search(/[^;\s]/);
  const end = region.trimEnd().length;
  const line = region.includes('\r\n') ? '\r\n' : '\n';
  return js.slice(0, literal.end + start) + body.replace(/\n/g, line) + js.slice(literal.end + end);
}

export function hasSvgGroupRuntime(js: string): boolean {
  return js.includes('// Capability: svg-group-fixed-frame-v1.') && !!ownedInterpreter(js)?.group;
}

export function hasLoopRuntime(js: string): boolean {
  return js.includes('// Capability: authored-cue-loops-v1.') && !!ownedInterpreter(js)?.loops;
}

function appendCapability(js: string, capability: string) {
  const at = js.indexOf(ANIMATION_MARK_CLOSE), line = js.includes('\r\n') ? '\r\n' : '\n';
  return js.slice(0, at).trimEnd() + ('\n\n' + capability + '\n').replace(/\n/g, line) + js.slice(at);
}

/** Group creation adds only its capability, leaving ordinary raw CSS tracks as authored. */
export function withSvgGroupRuntime(js: string): string | null {
  const known = ownedInterpreter(js);
  return !known ? null : known.group ? js : appendCapability(js, known.anchor ? SVG_GROUP_RUNTIME_JS : svgGroupCapability);
}

export function hasAnchorRuntime(js: string): boolean {
  return js.includes('// Capability: owned-anchor-replay-v1.') && !!ownedInterpreter(js)?.anchor;
}

/** Only an explicit ordinary anchor edit may install the replay capability. */
export function withAnchorRuntime(js: string): string | null {
  const known = ownedInterpreter(js);
  return !known ? null : known.anchor ? js : appendCapability(js, known.group ? ANCHOR_REPLAY_JS : anchorCapability);
}

/** Only the exact shared interpreter and its generated anchor extension can take a new anchor track. */
export function canWriteAnchorData(js: string): boolean {
  return !!ownedInterpreter(js);
}

/** Exact known bodies only: a capability comment alone cannot authorize replacement. */
export function writeOutData(js: string, data: AnimData): string | null {
  const loops = usesAuthoredLoops(data);
  if (loops && !isAnimData(data)) return null;
  const body = interpreterBody(js);
  if (body === null) return null;
  const known = interpreters.find(variant => variant.body === body);
  if (known) {
    if (!loops || known.loops) return spliceAnimData(js, data);
    return spliceAnimData(withInterpreterBody(js, loopInterpreter + known.text), data);
  }
  const earlier = earlierBody(body);
  if (earlier) return spliceAnimData(withInterpreterBody(js, (loops || earlier.loops ? loopInterpreter : currentInterpreter) + earlier.text), data);
  const hashes = recordedHashes(body);
  if (body === ANIM_INTERPRETER_JS.replace(SOUND_RUNTIME_JS, SOUND_RUNTIME_V1_JS).replace(/\r\n/g, '\n').trim()) return replaceRegionWithAnimData(js, data);
  const beforeSpans = ANIM_INTERPRETER_PRE_OUT_JS
    .replace(/\/\/ Visibility is independent of opacity\.[\s\S]*?\n}\n\n/, '')
    .replace(/ {2}Object\.keys\(step\.spans \|\| \{\}\)\.forEach[\s\S]*?\n {2}}\);\n/, '')
    .replace(/^ +if \(step(?:s\[0\])?\.spans[^\n]+\n/gm, '');
  if (![ANIM_INTERPRETER_PRE_OUT_JS, beforeSpans].some(known => body === known.replace(/\r\n/g, '\n').trim()) &&
      !['f4463f758f4e2', ANIM_INTERPRETER_BEFORE_SHARED_EASE_HASH, ANIM_INTERPRETER_BEFORE_WHOLE_EASE_HASH, ANIM_INTERPRETER_BEFORE_HOLD_HASH, ANIM_INTERPRETER_BEFORE_STEP_OUT_HASH, ANIM_INTERPRETER_BEFORE_ONE_KEY_HOLD_HASH, ANIM_INTERPRETER_BEFORE_CARRIED_HASH, ANIM_INTERPRETER_BEFORE_EXIT_REST_HASH].some(known => hashes.includes(known))) return null;
  return replaceRegionWithAnimData(js, data);
}

/** Swap a template's marked region for the data-driven emit (the converter's writer). */
export function replaceRegionWithAnimData(js: string, data: AnimData): string | null {
  const start = js.indexOf(ANIMATION_MARK_OPEN);
  const end = js.indexOf(ANIMATION_MARK_CLOSE);
  if (start === -1 || end === -1) return null;
  return js.slice(0, start) + emitAnimRegion(data) + js.slice(end + ANIMATION_MARK_CLOSE.length);
}
