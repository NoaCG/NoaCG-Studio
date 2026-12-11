// Match-up card. SPX calls update(), play(), stop(), next().
// The 3D is CSS only: perspective on the planes, rotateY / rotateX / translateZ on the parts
// (written by GSAP from the keyframe data below). No canvas, no WebGL, no library but GSAP.

// Write one field value into its element as plain text (operator input never runs as HTML).
function setFieldValue(el, value) {
  el.textContent = value == null ? '' : String(value);
}

// update(data): SPX sends field values as JSON, e.g. {"f0":"HOME","f3":"WINS | 3 | 1"}.
// Each value is written into the element whose id matches the field (f0 -> id="f0"); the
// stats list and the badge word are then painted from their hidden sources. Nothing here
// touches the timeline, so an Update on air changes the text and never replays the entrance.
function update(data) {
  var fields = (typeof data === 'string') ? JSON.parse(data) : data;
  for (var key in fields) {
    var el = document.getElementById(key);
    if (el) setFieldValue(el, fields[key]);
  }
  matchupPaint();
}

// play(): take the graphic on air — run the entrance timeline.
function play() {
  gsap.killTweensOf('*');          // stop any animation that is still running
  matchupWarmEnd();
  matchupPaint();
  buildInTimeline();
}

// stop(): take the graphic off air — run the exit timeline.
function stop() {
  gsap.killTweensOf('*');
  buildOutTimeline();
}

// next(): SPX Continue. This graphic has one step, so there is nothing to advance to.
function next() {
  return (typeof revealNextStep === 'function') ? revealNextStep() : null;
}

// ---- The card's own painting (outside the ANIMATION region, so the timeline never rewrites it) ----

function matchupTrim(text) {
  return String(text == null ? '' : text).replace(/^\s+|\s+$/g, '');
}

// The Stats source (f3) as rows: one "Label | Home | Away" per line, blank lines skipped.
function matchupRows() {
  var source = document.getElementById('f3');
  var lines = (source ? source.textContent || '' : '').split(/\r?\n/);
  var rows = [];
  for (var i = 0; i < lines.length; i++) {
    if (!matchupTrim(lines[i])) continue;
    var parts = lines[i].split('|');
    rows.push({ label: matchupTrim(parts[0]), home: matchupTrim(parts[1]), away: matchupTrim(parts[2]) });
  }
  return rows;
}

function matchupSetText(root, selector, text) {
  var el = root.querySelector(selector);
  if (el && el.textContent !== text) el.textContent = text;
  return el;
}

// Does this line spill out of its mask, or take more rows than the design gives it?
function matchupSpills(el, maxLines) {
  var style = window.getComputedStyle(el);
  var row = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.1;
  return el.scrollWidth > el.clientWidth + 1 || el.offsetHeight > row * maxLines + 2;
}

// Hold a line inside its mask: start from the stylesheet's size and step down until it fits
// (never below the floor, where a long word is allowed to break instead).
function matchupFit(el, maxLines, floor) {
  if (!el || !el.parentNode) return;
  var box = el.parentNode;
  el.style.fontSize = '';
  el.classList.remove('matchup-tight');
  if (!box.clientWidth) return;                    // not laid out (a hidden tile)
  var size = parseFloat(window.getComputedStyle(el).fontSize);
  var guard = 0;
  while (guard++ < 40 && size > floor && matchupSpills(el, maxLines)) {
    size = Math.max(floor, size * 0.95);
    el.style.fontSize = size + 'px';
  }
  if (matchupSpills(el, maxLines)) el.classList.add('matchup-tight');
}

// Paint everything that is derived from the fields: the three stat tiles, the badge word,
// the empty round line, and the text fit. Safe to call any number of times.
function matchupPaint() {
  var rows = matchupRows();
  var shown = 0;
  for (var i = 0; i < 3; i++) {
    var tile = document.querySelector('.matchup-tile-' + (i + 1));
    if (!tile) continue;
    var row = rows[i];
    tile.classList.toggle('matchup-empty', !row);
    tile.classList.toggle('matchup-single', !!row && !row.away);   // "Label | value": one figure, centred
    if (row) {
      shown++;
      matchupSetText(tile, '.matchup-label', row.label);
      matchupSetText(tile, '.matchup-value-home .matchup-value', row.home);
      matchupSetText(tile, '.matchup-value-away .matchup-value', row.away);
    }
  }
  var rig = document.querySelector('.matchup-rig-stats');
  if (rig) rig.classList.toggle('matchup-empty', !shown);

  // The badge word comes from its hidden source (f4), so a broadcaster can say "V" or "@".
  var word = document.getElementById('f4');
  var badge = document.querySelector('.matchup-vs-word');
  if (badge) badge.textContent = matchupTrim(word ? word.textContent : '');
  var vs = document.querySelector('.matchup-vs');
  if (vs) vs.classList.toggle('matchup-empty', !(badge && badge.textContent));

  // An empty competition line takes its plate with it.
  var round = document.getElementById('f2');
  var plate = document.querySelector('.matchup-round');
  if (plate) plate.classList.toggle('matchup-empty', !(round && matchupTrim(round.textContent)));

  matchupFit(document.getElementById('f0'), 2, 40);
  matchupFit(document.getElementById('f1'), 2, 40);
  matchupFit(round, 1, 20);
  matchupFit(badge, 1, 24);
  var lines = document.querySelectorAll('.matchup-label, .matchup-value');
  for (var n = 0; n < lines.length; n++) {
    matchupFit(lines[n], 1, lines[n].className.indexOf('matchup-label') >= 0 ? 20 : 28);
  }
}

// Warm-up. A browser draws a surface for the first time only when it first shows: the gradients,
// the blurred shadows and the turned 3D faces each cost a slow frame the first time, and on a
// cold playout browser those slow frames would land inside the first Take. So once, at load, the
// whole card is held in a posed state at an opacity too low to see (css: .matchup-warm) for a
// few frames, then put back. A Take that arrives during it ends it at once.
var matchupWarmed = false;
function matchupWarm() {
  var root = document.querySelector('.matchup');
  if (matchupWarmed || !root || !window.requestAnimationFrame) return;
  matchupWarmed = true;
  root.classList.add('matchup-warm');
  var frames = 0;
  (function tick() {
    if (!root.classList.contains('matchup-warm')) return;   // a Take ended it
    if (++frames > 24) { root.classList.remove('matchup-warm'); return; }
    window.requestAnimationFrame(tick);
  })();
}
function matchupWarmEnd() {
  var root = document.querySelector('.matchup');
  matchupWarmed = true;
  if (root) root.classList.remove('matchup-warm');
}

// First paint once the markup exists (this file loads in <head>), and again when the bundled
// font has arrived: the fit measures real glyph widths.
(function () {
  function boot() {
    matchupPaint();
    if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
      document.fonts.ready.then(function () { matchupPaint(); matchupWarm(); });
    } else matchupWarm();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

/* == ANIMATION (generated — the Animation panel rewrites this block) == */
// The graphic's animation as DATA. Steps play in order — the first on ▶ play(), each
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
// you: edit a number and press play.
var NOACG_ANIM = {
  "version": 2,
  "root": ".matchup",
  "speed": 1,
  "steps": [
    {
      "name": "Enter",
      "duration": 1.95,
      "ease": "power3.out",
      "layers": {
        ".matchup-plane-panels": {
          "opacity": [
            {
              "time": 0,
              "value": 0
            },
            {
              "time": 0.1,
              "value": 1,
              "ease": "none"
            }
          ]
        },
        ".matchup-panel-home": {
          "rotationY": [
            {
              "time": 0,
              "value": -64
            },
            {
              "time": 1.15,
              "value": 0,
              "ease": "power3.out"
            }
          ],
          "z": [
            {
              "time": 0,
              "value": -420
            },
            {
              "time": 1.15,
              "value": 0,
              "ease": "power3.out"
            }
          ],
          "x": [
            {
              "time": 0,
              "value": -180
            },
            {
              "time": 1.15,
              "value": 0,
              "ease": "power3.out"
            }
          ]
        },
        ".matchup-panel-home .matchup-shade": {
          "opacity": [
            {
              "time": 0,
              "value": 0.78
            },
            {
              "time": 0.9,
              "value": 0,
              "ease": "power2.out"
            }
          ]
        },
        ".matchup-panel-home .matchup-sheen": {
          "xPercent": [
            {
              "time": 0.3,
              "value": 0
            },
            {
              "time": 1.15,
              "value": 260,
              "ease": "power2.inOut"
            }
          ]
        },
        ".matchup-panel-home .matchup-cast": {
          "opacity": [
            {
              "time": 0.85,
              "value": 0
            },
            {
              "time": 1.25,
              "value": 1,
              "ease": "power2.out"
            }
          ]
        },
        ".matchup-panel-away": {
          "rotationY": [
            {
              "time": 0,
              "value": 64
            },
            {
              "time": 1.15,
              "value": 0,
              "ease": "power3.out"
            }
          ],
          "z": [
            {
              "time": 0,
              "value": -420
            },
            {
              "time": 1.15,
              "value": 0,
              "ease": "power3.out"
            }
          ],
          "x": [
            {
              "time": 0,
              "value": 180
            },
            {
              "time": 1.15,
              "value": 0,
              "ease": "power3.out"
            }
          ]
        },
        ".matchup-panel-away .matchup-shade": {
          "opacity": [
            {
              "time": 0,
              "value": 0.78
            },
            {
              "time": 0.9,
              "value": 0,
              "ease": "power2.out"
            }
          ]
        },
        ".matchup-panel-away .matchup-sheen": {
          "xPercent": [
            {
              "time": 0.3,
              "value": 0
            },
            {
              "time": 1.15,
              "value": -260,
              "ease": "power2.inOut"
            }
          ]
        },
        ".matchup-panel-away .matchup-cast": {
          "opacity": [
            {
              "time": 0.85,
              "value": 0
            },
            {
              "time": 1.25,
              "value": 1,
              "ease": "power2.out"
            }
          ]
        },
        ".matchup-round": {
          "opacity": [
            {
              "time": 0.18,
              "value": 0
            },
            {
              "time": 0.6,
              "value": 1,
              "ease": "power2.out"
            }
          ],
          "y": [
            {
              "time": 0.18,
              "value": -22
            },
            {
              "time": 0.68,
              "value": 0,
              "ease": "power3.out"
            }
          ]
        },
        ".matchup-vs": {
          "z": [
            {
              "time": 0.62,
              "value": 520
            },
            {
              "time": 1.2,
              "value": 0,
              "ease": "power3.out"
            }
          ],
          "opacity": [
            {
              "time": 0.62,
              "value": 0
            },
            {
              "time": 0.84,
              "value": 1,
              "ease": "none"
            }
          ]
        },
        ".matchup-tile-1": {
          "rotationX": [
            {
              "time": 0.9,
              "value": 86
            },
            {
              "time": 1.5,
              "value": 0,
              "ease": "back.out(1.0)"
            }
          ],
          "opacity": [
            {
              "time": 0.9,
              "value": 0
            },
            {
              "time": 1.04,
              "value": 1,
              "ease": "none"
            }
          ]
        },
        ".matchup-tile-1 .matchup-tile-shade": {
          "opacity": [
            {
              "time": 0.9,
              "value": 0.8
            },
            {
              "time": 1.4,
              "value": 0,
              "ease": "power2.out"
            }
          ]
        },
        ".matchup-tile-1 .matchup-glint": {
          "opacity": [
            {
              "time": 1.1,
              "value": 0
            },
            {
              "time": 1.32,
              "value": 1,
              "ease": "power2.out"
            },
            {
              "time": 1.7000000000000002,
              "value": 0.3,
              "ease": "power2.inOut"
            }
          ]
        },
        ".matchup-tile-2": {
          "rotationX": [
            {
              "time": 1.02,
              "value": 86
            },
            {
              "time": 1.62,
              "value": 0,
              "ease": "back.out(1.0)"
            }
          ],
          "opacity": [
            {
              "time": 1.02,
              "value": 0
            },
            {
              "time": 1.1600000000000001,
              "value": 1,
              "ease": "none"
            }
          ]
        },
        ".matchup-tile-2 .matchup-tile-shade": {
          "opacity": [
            {
              "time": 1.02,
              "value": 0.8
            },
            {
              "time": 1.52,
              "value": 0,
              "ease": "power2.out"
            }
          ]
        },
        ".matchup-tile-2 .matchup-glint": {
          "opacity": [
            {
              "time": 1.22,
              "value": 0
            },
            {
              "time": 1.44,
              "value": 1,
              "ease": "power2.out"
            },
            {
              "time": 1.82,
              "value": 0.3,
              "ease": "power2.inOut"
            }
          ]
        },
        ".matchup-tile-3": {
          "rotationX": [
            {
              "time": 1.14,
              "value": 86
            },
            {
              "time": 1.7399999999999998,
              "value": 0,
              "ease": "back.out(1.0)"
            }
          ],
          "opacity": [
            {
              "time": 1.14,
              "value": 0
            },
            {
              "time": 1.2799999999999998,
              "value": 1,
              "ease": "none"
            }
          ]
        },
        ".matchup-tile-3 .matchup-tile-shade": {
          "opacity": [
            {
              "time": 1.14,
              "value": 0.8
            },
            {
              "time": 1.64,
              "value": 0,
              "ease": "power2.out"
            }
          ]
        },
        ".matchup-tile-3 .matchup-glint": {
          "opacity": [
            {
              "time": 1.3399999999999999,
              "value": 0
            },
            {
              "time": 1.5599999999999998,
              "value": 1,
              "ease": "power2.out"
            },
            {
              "time": 1.94,
              "value": 0.3,
              "ease": "power2.inOut"
            }
          ]
        }
      }
    },
    {
      "name": "Out",
      "duration": 0.75,
      "ease": "power2.in",
      "layers": {
        ".matchup-tile-1": {
          "rotationX": [
            {
              "time": 0,
              "value": 0
            },
            {
              "time": 0.3,
              "value": 86,
              "ease": "power2.in"
            }
          ],
          "opacity": [
            {
              "time": 0.2,
              "value": 1
            },
            {
              "time": 0.3,
              "value": 0,
              "ease": "none"
            }
          ]
        },
        ".matchup-tile-1 .matchup-tile-shade": {
          "opacity": [
            {
              "time": 0,
              "value": 0
            },
            {
              "time": 0.3,
              "value": 0.8,
              "ease": "power2.in"
            }
          ]
        },
        ".matchup-tile-2": {
          "rotationX": [
            {
              "time": 0.06,
              "value": 0
            },
            {
              "time": 0.36,
              "value": 86,
              "ease": "power2.in"
            }
          ],
          "opacity": [
            {
              "time": 0.26,
              "value": 1
            },
            {
              "time": 0.36,
              "value": 0,
              "ease": "none"
            }
          ]
        },
        ".matchup-tile-2 .matchup-tile-shade": {
          "opacity": [
            {
              "time": 0.06,
              "value": 0
            },
            {
              "time": 0.36,
              "value": 0.8,
              "ease": "power2.in"
            }
          ]
        },
        ".matchup-tile-3": {
          "rotationX": [
            {
              "time": 0.12,
              "value": 0
            },
            {
              "time": 0.42,
              "value": 86,
              "ease": "power2.in"
            }
          ],
          "opacity": [
            {
              "time": 0.32,
              "value": 1
            },
            {
              "time": 0.42,
              "value": 0,
              "ease": "none"
            }
          ]
        },
        ".matchup-tile-3 .matchup-tile-shade": {
          "opacity": [
            {
              "time": 0.12,
              "value": 0
            },
            {
              "time": 0.42,
              "value": 0.8,
              "ease": "power2.in"
            }
          ]
        },
        ".matchup-vs": {
          "z": [
            {
              "time": 0,
              "value": 0
            },
            {
              "time": 0.26,
              "value": -150,
              "ease": "power2.in"
            }
          ],
          "opacity": [
            {
              "time": 0.08,
              "value": 1
            },
            {
              "time": 0.26,
              "value": 0,
              "ease": "none"
            }
          ]
        },
        ".matchup-round": {
          "opacity": [
            {
              "time": 0.1,
              "value": 1
            },
            {
              "time": 0.38,
              "value": 0,
              "ease": "power2.in"
            }
          ],
          "y": [
            {
              "time": 0.1,
              "value": 0
            },
            {
              "time": 0.38,
              "value": -22,
              "ease": "power2.in"
            }
          ]
        },
        ".matchup-panel-home": {
          "rotationY": [
            {
              "time": 0.14,
              "value": 0
            },
            {
              "time": 0.72,
              "value": -64,
              "ease": "power2.in"
            }
          ],
          "z": [
            {
              "time": 0.14,
              "value": 0
            },
            {
              "time": 0.72,
              "value": -420,
              "ease": "power2.in"
            }
          ],
          "x": [
            {
              "time": 0.14,
              "value": 0
            },
            {
              "time": 0.72,
              "value": -180,
              "ease": "power2.in"
            }
          ]
        },
        ".matchup-panel-home .matchup-shade": {
          "opacity": [
            {
              "time": 0.14,
              "value": 0
            },
            {
              "time": 0.72,
              "value": 0.78,
              "ease": "power2.in"
            }
          ]
        },
        ".matchup-panel-home .matchup-cast": {
          "opacity": [
            {
              "time": 0,
              "value": 1
            },
            {
              "time": 0.2,
              "value": 0,
              "ease": "none"
            }
          ]
        },
        ".matchup-panel-away": {
          "rotationY": [
            {
              "time": 0.14,
              "value": 0
            },
            {
              "time": 0.72,
              "value": 64,
              "ease": "power2.in"
            }
          ],
          "z": [
            {
              "time": 0.14,
              "value": 0
            },
            {
              "time": 0.72,
              "value": -420,
              "ease": "power2.in"
            }
          ],
          "x": [
            {
              "time": 0.14,
              "value": 0
            },
            {
              "time": 0.72,
              "value": 180,
              "ease": "power2.in"
            }
          ]
        },
        ".matchup-panel-away .matchup-shade": {
          "opacity": [
            {
              "time": 0.14,
              "value": 0
            },
            {
              "time": 0.72,
              "value": 0.78,
              "ease": "power2.in"
            }
          ]
        },
        ".matchup-panel-away .matchup-cast": {
          "opacity": [
            {
              "time": 0,
              "value": 1
            },
            {
              "time": 0.2,
              "value": 0,
              "ease": "none"
            }
          ]
        },
        ".matchup-plane-panels": {
          "opacity": [
            {
              "time": 0.5,
              "value": 1
            },
            {
              "time": 0.72,
              "value": 0,
              "ease": "none"
            }
          ]
        }
      }
    }
  ]
};

// ---- The interpreter (the same in every template — edit the DATA above instead) ----
// Steps play on the operator's cues: steps[0] on play(), each middle step on one next()
// press, the last step on stop(). Keyframe times sit on the step's local clock and are
// divided by the speed knob. A keyframe's ease is the ease INTO it (default: the step's).
// When the data carries a "machine", the same cues drive its default path, and the state
// engine below adds operator events (noacgDispatch), timers, and instant snap (noacgSnap).
// ---- Eases (shared with the editor, which samples, splits and reverses keys with this code) ----
// Capability: shared-ease-v2. noacgEase(text) returns the curve E(p) of an ease string, or null
// when the string is outside this grammar; the interpreter then hands the string to GSAP as it
// always did. A recognized ease reaches GSAP as this function, never as a string it could replace
// with its default.
//   none | linear, power0-4, quad, cubic, quart, quint, strong, sine, expo, circ, bounce, back(s)
//   or elastic(a, p), each with .in, .out or .inOut (bare means .out) | steps(n) | steps(n, true)
//   | cubic-bezier(x1, y1, x2, y2) with x1 and x2 in 0..1
//   | slice(ease, a, b): that ease between a and b, rescaled to run from 0 to 1
//   | hold: keep the departing key's value, then jump to the arriving key's (a Hold keyframe)
//   | jump: jump to the arriving key's value at once, then keep it (a Hold played backwards).
// Named curves repeat GSAP 3.15's formulas in its operation order, so they match it exactly.
var noacgEaseCache = {};
// GSAP rounds timeline times to 1e-7 s, so at a key's exact time the segment arriving there can
// read 0.9999987 rather than 1. A hold jumps in the last 1e-5 of its segment, which that rounding
// still reaches for any segment of 10 ms or more, and a jump mirrors it at the start.
var NOACG_EASE_EDGE = 1e-5;
var NOACG_EASE_POWER = { linear: 1, power0: 1, quad: 2, power1: 2, cubic: 3, power2: 3, quart: 4, power3: 4, quint: 5, power4: 5, strong: 5 };
var NOACG_EASE_SHAPED = { sine: 1, expo: 1, circ: 1, bounce: 1, back: 1, elastic: 1 };
var NOACG_EASE_TWO_PI = 2 * Math.PI;
function noacgEaseHas(map, name) { return Object.prototype.hasOwnProperty.call(map, name); }
function noacgEaseNumber(text) {
  return /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i.test(text) ? Number(text) : NaN;
}
// An argument list split on its top-level commas: a slice carries a whole ease inside it.
function noacgEaseArgs(text) {
  var parts = [], depth = 0, from = 0;
  for (var i = 0; i < text.length; i++) {
    var c = text.charAt(i);
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) { parts.push(text.slice(from, i)); from = i + 1; }
  }
  parts.push(text.slice(from));
  return parts;
}

// Describe an ease string, or return null. The text itself is never rewritten.
function noacgEaseParse(text) {
  if (typeof text !== 'string') return null;
  if (text === 'none') return { kind: 'none', text: text };
  var m = /^([a-z][a-z0-9]*(?:-[a-z]+)?)(?:\.(in|out|inOut))?(?:\((.*)\))?$/.exec(text);
  if (!m) return null;
  var name = m[1], side = m[2], called = m[3] !== undefined, args = called ? noacgEaseArgs(m[3]) : [], values = [], i;
  for (i = 0; i < args.length; i++) values.push(noacgEaseNumber(args[i]));
  if (noacgEaseHas(NOACG_EASE_POWER, name) || noacgEaseHas(NOACG_EASE_SHAPED, name)) {
    var most = name === 'back' ? 1 : name === 'elastic' ? 2 : 0;
    if (called && (args.length > most || values.some(function (v) { return !isFinite(v); }))) return null;
    return { kind: 'family', text: text, name: name, side: side || 'out', args: called ? values : [], argText: called ? '(' + m[3] + ')' : '' };
  }
  if ((name === 'hold' || name === 'jump') && !side && !called) return { kind: name, text: text };
  if (side || !called) return null;
  if (name === 'steps' && args.length <= 2) {
    var count = values[0];
    if (!(count >= 1 && count === Math.floor(count))) return null;
    if (args.length === 2 && args[1].replace(/^\s+|\s+$/g, '') !== 'true') return null;
    return { kind: 'steps', text: text, count: count, start: args.length === 2 };
  }
  if (name === 'cubic-bezier' && args.length === 4) {
    if (values.some(function (v) { return !isFinite(v); })) return null;
    // x1 and x2 inside 0..1 keep time monotonic, so every moment has one value.
    if (!(values[0] >= 0 && values[0] <= 1 && values[2] >= 0 && values[2] <= 1)) return null;
    return { kind: 'bezier', text: text, x1: values[0], y1: values[1], x2: values[2], y2: values[3] };
  }
  if (name === 'slice' && args.length === 3) {
    var base = noacgEaseParse(args[0]), from = values[1], to = values[2];
    // A slice rescales a moving part; a step, a hold or a jump has only flat parts and one instant.
    if (!base || base.kind === 'slice' || base.kind === 'steps' || base.kind === 'hold' || base.kind === 'jump' || !(from >= 0 && from < to && to <= 1)) return null;
    var curve = noacgEaseCurve(base), low = curve(from), high = curve(to);
    // Equal ends leave nothing to rescale: no slice can carry motion between them.
    if (!isFinite(low) || !isFinite(high) || low === high) return null;
    return { kind: 'slice', text: text, base: base, from: from, to: to };
  }
  return null;
}

function noacgEaseBounceOut(t) {
  if (t < 1 / 2.75) return 7.5625 * t * t;
  if (t < 0.7272727272727273) return 7.5625 * Math.pow(t - 1.5 / 2.75, 2) + 0.75;
  if (t < 0.9090909090909092) { var u = t - 2.25 / 2.75; return 7.5625 * u * u + 0.9375; }
  return 7.5625 * Math.pow(t - 2.625 / 2.75, 2) + 0.984375;
}
// CSS cubic-bezier: solve x(s) = p (Newton, then bisection), then read y(s).
function noacgEaseBezier(x1, y1, x2, y2) {
  function at(a, b, s) { return ((1 - 3 * b + 3 * a) * s + 3 * b - 6 * a) * s * s + 3 * a * s; }
  function slope(a, b, s) { return 3 * (1 - 3 * b + 3 * a) * s * s + 2 * (3 * b - 6 * a) * s + 3 * a; }
  return function (p) {
    if (p <= 0) return 0;
    if (p >= 1) return 1;
    var s = p, i, x, d;
    for (i = 0; i < 8; i++) {
      x = at(x1, x2, s) - p;
      if (Math.abs(x) < 1e-12) return at(y1, y2, s);
      d = slope(x1, x2, s);
      if (Math.abs(d) < 1e-9) break;
      s -= x / d;
      if (s < 0 || s > 1) break;
    }
    var low = 0, high = 1;
    for (s = p, i = 0; i < 100; i++) {
      x = at(x1, x2, s);
      if (Math.abs(x - p) < 1e-12) break;
      if (x < p) low = s; else high = s;
      s = (low + high) / 2;
    }
    return at(y1, y2, s);
  };
}

// The curve of a parsed ease. Named families follow GSAP: out(p) = 1 - in(1 - p) unless GSAP
// defines out directly (power, back, elastic, bounce), and inOut joins two halves at 0.5.
function noacgEaseCurve(e) {
  if (e.kind === 'none') return function (p) { return p; };
  if (e.kind === 'hold') return function (p) { return p >= 1 - NOACG_EASE_EDGE ? 1 : 0; };
  if (e.kind === 'jump') return function (p) { return p > NOACG_EASE_EDGE ? 1 : 0; };
  if (e.kind === 'bezier') return noacgEaseBezier(e.x1, e.y1, e.x2, e.y2);
  if (e.kind === 'steps') {
    var share = 1 / e.count, levels = e.count + (e.start ? 0 : 1), lift = e.start ? 1 : 0;
    return function (p) { var c = p > 0.99999999 ? 0.99999999 : p < 0 ? 0 : p; return ((levels * c | 0) + lift) * share; };
  }
  if (e.kind === 'slice') {
    var base = noacgEaseCurve(e.base), a = e.from, b = e.to, low = base(a), span = base(b) - low;
    return function (p) { return p === 0 ? 0 : p === 1 ? 1 : (base(a + (b - a) * p) - low) / span; };
  }
  var name = e.name, easeIn, easeOut, easeInOut;
  if (noacgEaseHas(NOACG_EASE_POWER, name)) {
    var r = NOACG_EASE_POWER[name];
    easeIn = r === 1 ? function (p) { return p; } : function (p) { return Math.pow(p, r); };
    easeOut = function (p) { return 1 - Math.pow(1 - p, r); };
    easeInOut = function (p) { return p < 0.5 ? Math.pow(2 * p, r) / 2 : 1 - Math.pow(2 * (1 - p), r) / 2; };
  } else if (name === 'back' || name === 'elastic') {
    if (name === 'back') {
      var s = e.args.length ? e.args[0] : 1.70158;
      easeOut = function (p) { if (!p) return 0; var u = p - 1; return u * u * ((s + 1) * u + s) + 1; };
    } else {
      var type = e.side === 'inOut' ? undefined : e.side, amplitude = e.args[0], period = e.args[1];
      var amp = amplitude >= 1 ? amplitude : 1;
      var per = (period || (type ? 0.3 : 0.45)) / (amplitude < 1 ? amplitude : 1);
      var shift = per / NOACG_EASE_TWO_PI * (Math.asin(1 / amp) || 0), w = NOACG_EASE_TWO_PI / per;
      easeOut = function (p) { return p === 1 ? 1 : amp * Math.pow(2, -10 * p) * Math.sin((p - shift) * w) + 1; };
    }
    easeIn = function (p) { return 1 - easeOut(1 - p); };
    easeInOut = function (p) { return p < 0.5 ? (1 - easeOut(1 - 2 * p)) / 2 : 0.5 + easeOut(2 * (p - 0.5)) / 2; };
  } else {
    if (name === 'bounce') {
      easeOut = noacgEaseBounceOut;
      easeIn = function (p) { return 1 - noacgEaseBounceOut(1 - p); };
    } else {
      easeIn = name === 'sine' ? function (p) { return p === 1 ? 1 : 1 - Math.cos(p * (NOACG_EASE_TWO_PI / 4)); }
        : name === 'expo' ? function (p) { return Math.pow(2, 10 * (p - 1)) * p + p * p * p * p * p * p * (1 - p); }
        : function (p) { return -(Math.sqrt(1 - p * p) - 1); };
      easeOut = function (p) { return 1 - easeIn(1 - p); };
    }
    easeInOut = function (p) { return p < 0.5 ? easeIn(p * 2) / 2 : 1 - easeIn((1 - p) * 2) / 2; };
  }
  return e.side === 'in' ? easeIn : e.side === 'inOut' ? easeInOut : easeOut;
}

// The curve for an ease string, parsed once per string.
function noacgEase(text) {
  var key = '~' + text;
  if (!noacgEaseHas(noacgEaseCache, key)) {
    var parsed = noacgEaseParse(text);
    noacgEaseCache[key] = parsed ? noacgEaseCurve(parsed) : null;
  }
  return noacgEaseCache[key];
}
// What the interpreter hands GSAP: the shared curve when recognized, else the string as before.
function noacgEaseOf(text) { return noacgEase(text) || text; }
// Capability: graphic-sound-v2
var noacgSoundContext = null;
var noacgSoundBuffers = {};
var noacgSoundPlaying = {};
var noacgSoundPreparing = null;
var noacgSoundError = null;
var noacgSoundQuiet = window.noacgSoundInitialQuiet === true;
var noacgSoundDisposed = false;
var noacgSoundSuppressShot = false;

function noacgSoundStats() {
  var paths = {}, count = 0, bytes = 0, prepared = 0;
  noacgSoundDescriptors().forEach(function (s) {
    if (!s.enabled || paths[s.asset]) return;
    paths[s.asset] = true; count++;
    var buffer = noacgSoundBuffers[s.asset];
    if (buffer) { prepared++; bytes += buffer.length * buffer.numberOfChannels * 4; }
  });
  return { n: prepared, of: count, bytes: bytes, error: noacgSoundStatus() };
}
function noacgSoundNotify() {
  if (window.noacgSoundReport) window.noacgSoundReport(noacgSoundStats());
}

function noacgSoundBinding(key) {
  if (typeof NOACG_PRODUCTION_SOUNDS === 'undefined' || noacgSoundConfigError) return null;
  var visual = NOACG_PRODUCTION_SOUNDS.visuals[typeof noacgSoundVisual === 'undefined' ? 'graphic' : noacgSoundVisual];
  return visual && visual.bindings[key];
}
function noacgSoundDescriptors() {
  var sounds = [];
  function step(s) { if (s && s.sound) sounds.push(s.sound); }
  if (typeof NOACG_ANIM !== 'undefined') NOACG_ANIM.steps.forEach(step);
  if (typeof NOACG_ANIM !== 'undefined' && NOACG_ANIM.machine) NOACG_ANIM.machine.groups.forEach(function (g) {
    g.states.forEach(function (s) { step(s.timeline); });
    g.transitions.forEach(function (t) { if (t.sound) sounds.push(t.sound); });
  });
  if (typeof NOACG_PRODUCTION_SOUNDS !== 'undefined') Object.keys(NOACG_PRODUCTION_SOUNDS.visuals).forEach(function (key) {
    var bindings = NOACG_PRODUCTION_SOUNDS.visuals[key].bindings;
    Object.keys(bindings).forEach(function (trigger) { sounds.push(bindings[trigger]); });
  });
  return sounds;
}
function noacgSoundAudible() {
  return !noacgSoundDisposed && !noacgSoundQuiet && window.noacgSoundMode !== 'silent';
}
function noacgSoundPrepare() {
  if (window.noacgSoundMode === 'silent') return Promise.resolve();
  if (noacgSoundContext && noacgSoundContext.state === 'suspended') {
    noacgSoundContext.resume().catch(function (e) { console.error(String(e.message || e)); });
  }
  if (noacgSoundPreparing) return noacgSoundPreparing;
  var sounds = noacgSoundDescriptors().filter(function (s) { return s.enabled; });
  if (!sounds.length) return Promise.resolve();
  try {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) throw new Error('This output has no Web Audio support.');
    if (!noacgSoundContext) noacgSoundContext = new Ctx();
    noacgSoundContext.onstatechange = function () {
      if (noacgSoundContext.state !== 'running') noacgSoundStopAll();
      else noacgSoundRestore();
      noacgSoundNotify();
    };
    var paths = {};
    sounds = sounds.filter(function (s) { if (paths[s.asset]) return false; paths[s.asset] = true; return true; });
    noacgSoundPreparing = sounds.reduce(function (chain, s) { return chain.then(function () {
      var url = window.noacgResolveSound ? window.noacgResolveSound(s.asset) : s.asset;
      if (noacgSoundBuffers[s.asset]) return Promise.resolve();
      var bytesReady = window.noacgLoadSound ? window.noacgLoadSound(s.asset) : fetch(url).then(function (r) {
        if (!r.ok) throw new Error('Could not load sound ' + s.id);
        return r.arrayBuffer();
      });
      return bytesReady.then(function (bytes) {
        return new Promise(function (resolve, reject) {
          noacgSoundContext.decodeAudioData(bytes, function (buffer) {
            if (buffer.length * buffer.numberOfChannels * 4 > 67108864) { reject(new Error('Decoded sound exceeds 64 MiB: ' + s.id)); return; }
            var size = buffer.length * buffer.numberOfChannels * 4;
            if (noacgSoundStats().bytes + size > 536870912) { reject(new Error('Prepared sounds exceed 512 MiB. Reduce the sounds in this production.')); return; }
            var retain = window.noacgSoundRetain ? window.noacgSoundRetain(s.asset,size) : Promise.resolve();
            retain.then(function () {
              if (!noacgSoundDisposed) noacgSoundBuffers[s.asset] = buffer;
              resolve();
            },reject);
          }, function () { reject(new Error('Could not decode sound ' + s.id)); });
        });
      });
    }); }, Promise.resolve()).then(function () { noacgSoundError = null; noacgSoundRestore(); noacgSoundNotify(); }, function (e) {
      noacgSoundPreparing = null; noacgSoundError = String(e.message || e); noacgSoundNotify(); throw e;
    });
  } catch (e) {
    noacgSoundError = String(e.message || e);
    noacgSoundNotify();
    return Promise.reject(e);
  }
  return noacgSoundPreparing;
}
function noacgSoundStatus() {
  if (window.noacgSoundMode === 'silent') return null;
  if (typeof noacgSoundConfigError !== 'undefined' && noacgSoundConfigError) return noacgSoundConfigError;
  if (noacgSoundError) return noacgSoundError;
  if (!noacgSoundDescriptors().some(function (s) { return s.enabled; })) return null;
  if (!noacgSoundContext) return 'Sounds have not been prepared.';
  if (noacgSoundDescriptors().some(function (s) { return s.enabled && !noacgSoundBuffers[s.asset]; })) return 'Sounds are still decoding.';
  if (window.noacgSoundMode !== 'silent' && noacgSoundContext.state !== 'running') return 'Output audio is blocked. Enable audio in the receiving browser and prepare again.';
  return null;
}
function noacgSoundCanExecute() {
  if (!noacgSoundAudible()) return true;
  var error = noacgSoundStatus();
  if (error) console.error(error);
  return true;
}
function noacgSoundStop(key) {
  var p = noacgSoundPlaying[key];
  if (!p) return;
  delete noacgSoundPlaying[key];
  if (noacgSoundContext.state !== 'running') {
    p.source.onended = null;
    try { p.source.stop(); } catch (e) {}
    p.source.disconnect(); p.gain.disconnect(); p.envelope.disconnect(); return;
  }
  var now = noacgSoundContext.currentTime;
  p.envelope.gain.cancelScheduledValues(now);
  p.envelope.gain.setValueAtTime(p.envelope.gain.value, now);
  p.envelope.gain.linearRampToValueAtTime(0, now + 0.05);
  try { p.source.stop(now + 0.05); } catch (e) {}
}
function noacgSoundStopAll() {
  Object.keys(noacgSoundPlaying).forEach(noacgSoundStop);
}
function noacgSoundLeave(group) {
  Object.keys(noacgSoundPlaying).forEach(function (key) {
    var p = noacgSoundPlaying[key];
    if (p.group === group && p.sound.mode === 'loop') noacgSoundStop(key);
  });
}
function noacgSoundStart(sound, group, restore) {
  if (!sound || !sound.enabled || !noacgSoundAudible()) return;
  if (typeof noacgSoundConfigError !== 'undefined' && noacgSoundConfigError) return;
  var key = group + ':' + sound.id, old = noacgSoundPlaying[key];
  if (restore && old && old.sound.mode === 'loop') return;
  noacgSoundStop(key);
  var buffer = noacgSoundBuffers[sound.asset];
  if (!buffer || !noacgSoundContext || noacgSoundContext.state !== 'running') {
    console.error(noacgSoundStatus() || ('Sound is not decoded: ' + sound.id)); return;
  }
  var source = noacgSoundContext.createBufferSource(), gain = noacgSoundContext.createGain(), envelope = noacgSoundContext.createGain();
  source.buffer = buffer; source.loop = sound.mode === 'loop';
  gain.gain.value = Math.pow(10, sound.levelDb / 20);
  envelope.gain.setValueAtTime(0, noacgSoundContext.currentTime);
  envelope.gain.linearRampToValueAtTime(1, noacgSoundContext.currentTime + 0.005);
  source.connect(gain); gain.connect(envelope); envelope.connect(noacgSoundContext.destination);
  var p = { source: source, gain: gain, envelope: envelope, sound: sound, group: group };
  noacgSoundPlaying[key] = p;
  source.onended = function () {
    if (noacgSoundPlaying[key] === p) delete noacgSoundPlaying[key];
    source.disconnect(); gain.disconnect(); envelope.disconnect();
  };
  source.start(0);
}
function noacgSoundExecute(sound, group, tl, edgeSound) {
  if (noacgSoundSuppressShot && (!sound || sound.mode !== 'loop')) return;
  if (!sound || !sound.enabled || !noacgSoundAudible()) return;
  if (!edgeSound && tl && tl.__noacgOutSoundAt > 0) {
    tl.call(function () { noacgSoundStart(sound, group); }, [], tl.__noacgOutSoundAt);
  } else noacgSoundStart(sound, group);
}
function noacgSoundRestore() {
  if (!noacgSoundAudible()) return;
  if (typeof noacgSoundQuiz === 'function' && noacgSoundQuiz()) {
    var quiz = noacgSoundQuiz(), current = noacgCurrent[noacgMachine.groups[0].id];
    noacgSoundPick = current === quiz.selectionState || current === 'locked' ? noacgSoundField(quiz.selected) : null;
  }
  if (typeof noacgSoundClockRestore === 'function') noacgSoundClockRestore();
  if (typeof noacgMachine === 'undefined') {
    var binding = noacgSoundBinding('in');
    if (typeof noacgSoundOnAir !== 'undefined' && noacgSoundOnAir && binding && binding.mode === 'loop') noacgSoundStart(binding,'visual',true);
    return;
  }
  noacgMachine.groups.forEach(function (group) {
    if (noacgCurrent[group.id] === group.initial) return;
    var step = noacgStepFor(group, noacgCurrent[group.id]);
    if (step && step.sound && step.sound.mode === 'loop') noacgSoundStart(step.sound, group.id, true);
  });
}
function noacgSoundSetQuiet(quiet) {
  if (noacgSoundQuiet === quiet) return;
  noacgSoundQuiet = quiet;
  if (quiet) noacgSoundStopAll();
  else noacgSoundRestore();
}
function noacgSoundDispose() {
  if (noacgSoundDisposed) return;
  noacgSoundDisposed = true;
  noacgSoundStopAll();
  if (typeof noacgCancelAllTimers !== 'undefined') noacgCancelAllTimers();
  if (typeof noacgQueue !== 'undefined') noacgQueue.length = 0;
  if (window.removeEventListener) {
    window.removeEventListener('pagehide', noacgSoundDispose);
    window.removeEventListener('unload', noacgSoundDispose);
  }
  if (noacgSoundContext) noacgSoundContext.close().catch(function () {});
}
if (window.addEventListener) {
  window.addEventListener('pagehide', noacgSoundDispose);
  window.addEventListener('unload', noacgSoundDispose);
}


// A dynamics builder takes the step's ease as a string (its API). It gets the shared curve only
// when GSAP cannot read a string the shared grammar recognizes, so nothing it builds defaults.
function noacgEaseForBuilder(text) {
  return typeof gsap.parseEase(text) === 'function' ? text : noacgEaseOf(text);
}

var noacgStepsPlayed = 0; // how many steps have run (play() = the first)
var noacgLiveTimeline = null;
var noacgOutTimeline = null;

// Capability: live-pose-out-v1. Capture before killing or applying any first key.
function noacgOutActive() { return !!noacgOutTimeline; }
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

// Exit motion uses object targets so an older stop() scaffold's killTweensOf('*')
// cannot destroy a repeated Out. The property setter also runs during silent seek.
function noacgExitProxy(element, prop, value) {
  noacgNoteExitWrite(element, prop);
  var proxy = {};
  Object.defineProperty(proxy, 'value', {
    get: function () { return value; },
    set: function (next) { value = next; var vars = {}; vars[prop] = next; gsap.set(element, vars); }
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
        if (keys.length) entries.push({ element: element, prop: prop, keys: keys, live: gsap.getProperty(element, prop) });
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
      tl.set(proxy, { value: keys[0].value }, 0);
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
  var tl = gsap.timeline();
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
      if (loop) {
        // A looping track plays in its own repeating sub-timeline (a breathing pulse, a
        // marquee-style cycle): the sub-timeline's length is the loop period, and it is
        // added to the step at the track's first keyframe time. repeat -1 = forever.
        var sub = gsap.timeline({
          repeat: loop.repeat,
          yoyo: !!loop.yoyo,
          repeatDelay: (loop.repeatDelay || 0) / speed
        });
        var s0 = {};
        s0[prop] = kfs[0].value;
        sub.set(selector, s0, 0);
        for (var j = 1; j < kfs.length; j++) {
          var lv = {};
          lv[prop] = kfs[j].value;
          lv.duration = (kfs[j].time - kfs[j - 1].time) / speed;
          lv.ease = noacgEaseOf(kfs[j].ease || step.ease);
          sub.to(selector, lv, (kfs[j - 1].time - kfs[0].time) / speed);
        }
        tl.add(sub, kfs[0].time / speed);
        return;
      }
      var start = {};
      start[prop] = kfs[0].value;
      tl.set(selector, start, 0);
      for (var i = 1; i < kfs.length; i++) {
        var vars = {};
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
    tl.set(selector, { opacity: 0 }, step.duration / speed);
  });
  // Step calls: named template functions fire at their moment on the step's clock (the
  // clock engine's startClock/stopClock — the timeline never owns that logic). Resolved by
  // name at fire time so hand edits and load order never matter; a missing function is a
  // silent no-op. Scrub/settle inherit GSAP's own callback suppression (progress(1, true)),
  // so a settled state never re-fires the clock.
  for (var c = 0; c < (step.calls || []).length; c++) {
    (function (name, at) {
      tl.call(function () {
        var fn = window[name];
        if (typeof fn === 'function') fn();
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
      var segment = build(target, { speed: speed, ease: noacgEaseForBuilder(step.ease), lead: lead });
      if (segment) tl.add(segment, segment.noacgLeadApplied ? 0 : lead);
    })(step.dynamics[d].build, step.dynamics[d].target, step.dynamics[d].time);
  }
  // Pad to the step's full duration — settled air at the end is part of the step.
  // (A dynamic segment may run LONGER than this: its length is measured at play time, so
  // the step's authored duration is a floor, not a cap.)
  tl.set({ noacgPad: 0 }, { noacgPad: 1 }, step.duration / speed);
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
  var tl = buildStepTimeline(0);
  tl.set(NOACG_ANIM.root, { opacity: 1 }, 0); // reveal the (CSS-hidden) graphic
  noacgApplyReveals(tl);
  return noacgRememberEntrance(noacgPaintFirstFrame(tl));
}

// The exit recipe — the Out step plus the off-air cleanup, shared the same way.
function noacgExitTimeline(interrupted, silent) {
  if (!silent && noacgOutTimeline) return noacgOutTimeline;
  var steps = NOACG_ANIM.steps;
  var step = steps.length > 1 ? steps[steps.length - 1] : { duration: 0, ease: 'none', layers: {} };
  if (interrupted === undefined) interrupted = !!noacgLiveTimeline && noacgLiveTimeline.time() < noacgLiveTimeline.duration();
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
  if (!silent) noacgOutTimeline = tl;
  return noacgPaintFirstFrame(tl);
}

// buildInTimeline(): the entrance. Called by play(). With a machine, play() is the built-in
// reset-and-enter event; without one, the classic linear walk (byte-for-byte).
function buildInTimeline() {
  if (!noacgSoundCanExecute()) return null;
  noacgSoundStopAll();
  if (noacgOutTimeline) noacgOutTimeline.kill();
  noacgOutTimeline = null;
  noacgLiveTimeline = null;
  noacgRestoreRest();
  if (NOACG_ANIM.machine) return noacgMachinePlay();
  noacgStepsPlayed = 1;
  var tl = noacgEntranceTimeline();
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
  var step = NOACG_ANIM.steps[noacgStepsPlayed];
  var tl = noacgPaintFirstFrame(noacgBuildLaterStep(noacgStepsPlayed++));
  noacgSoundStart(step.sound, noacgMachine.groups[0].id);
  noacgLiveTimeline = tl;
  noacgTrackPath();
  return tl;
}

// buildOutTimeline(): the exit. Called by stop() — the built-in event that is legal from
// EVERY state (an operator can always take the graphic off air).
function buildOutTimeline() {
  if (noacgOutTimeline) return noacgOutTimeline;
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
    var fn = window[calls[i].call];
    if (typeof fn === 'function') fn();
  }
}

// A timer transition arms when its state's entry timeline SETTLES (a tl.call at the authored
// end). gsap.delayedCall rides the GSAP clock, so time-scaling and callback suppression hold:
// a settled or scrubbed graphic (progress(1, true)) never arms a timer and never
// auto-advances under the operator.
function noacgArmTimer(group, stateId, tl) {
  var edge = noacgTimerEdge(group, stateId);
  if (!edge) return;
  var arm = function () {
    noacgCancelTimer(group.id);
    noacgTimers[group.id] = gsap.delayedCall(edge.after / (NOACG_ANIM.speed || 1), function () {
      noacgTimers[group.id] = null;
      noacgDispatch({ timerGroup: group.id, from: stateId });
    });
  };
  if (tl) tl.call(arm, null, tl.duration());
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
function noacgStyleTimeline(group, edge) {
  var style = edge.style;
  var root = document.querySelector(NOACG_ANIM.root);
  var known = { cut: 1, fade: 1, 'push-left': 1, 'push-right': 1, 'push-up': 1, 'push-down': 1, 'wipe-left': 1, 'wipe-right': 1 };
  if (!style || !root || !known[style]) return null;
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
        if (enter) { enter.pause(0); enter.progress(1, true); enter.kill(); }
        if (gr === noacgMachine.groups[0]) {
          var idx = noacgPathIndex(route[s]);
          if (idx >= 0) noacgStepsPlayed = idx + 1;
        }
      }
    }
    noacgFireCalls(noacgStepFor(group, edge.to));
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
    return built;
  };
  // CUT: the broadcast hard cut — the pose swap alone, no tween on either side. A
  // zero-duration timeline whose one call runs the swap; duration/ease are ignored.
  if (style === 'cut') {
    tl.call(swap);
    return finishAware(tl);
  }
  // Phase 1: the old pose leaves.
  if (style === 'fade') {
    tl.to(root, { opacity: 0, duration: half, ease: ease });
  } else if (isPush) {
    var outVars = { duration: half, ease: ease };
    outVars[axis] = sign * 120;
    tl.to(root, outVars);
  } else {
    tl.to(root, { clipPath: style === 'wipe-left' ? 'inset(0% 100% 0% 0%)' : 'inset(0% 0% 0% 100%)', duration: half, ease: ease });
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
    tl.to(root, { opacity: function () { return pose.v; }, duration: half, ease: ease });
  } else if (isPush) {
    var inVars = { duration: half, ease: ease };
    inVars[axis] = function () { return pose.v; };
    tl.to(root, inVars);
  } else {
    tl.to(root, {
      clipPath: 'inset(0% 0% 0% 0%)',
      duration: half,
      ease: ease,
      onComplete: function () { gsap.set(root, { clearProps: 'clipPath' }); }
    });
  }
  return finishAware(tl);
}

// Fire one transition: the pointer moves SYNCHRONOUSLY (an event arriving mid-animation
// evaluates against the NEW state), the previous group timeline finishes instantly with
// suppressed callbacks (nothing double-fires), the target state's timeline plays, and the
// target's entry timer arms. Entering the exit state takes the graphic off air.
function noacgFire(group, edge) {
  if (!noacgSoundCanExecute()) return null;
  var isOut = group === noacgMachine.groups[0] && edge.to === (group.defaultPath || []).slice(-1)[0];
  if (isOut) noacgSoundStopAll();
  else noacgSoundLeave(group.id);
  noacgCancelTimer(group.id);
  var prev = noacgGroupTl[group.id];
  if (prev) {
    if (prev.progress() < 1) prev.progress(1, true);
    if (prev.__noacgSwap) prev.__noacgSwap(); // a suppressed finish skipped the pose swap
    prev.kill();
    noacgGroupTl[group.id] = null;
  }
  noacgCurrent[group.id] = edge.to;
  var main = noacgMachine.groups[0];
  if (group === main) {
    var idx = noacgPathIndex(edge.to);
    if (idx >= 0) noacgStepsPlayed = idx + 1;
  }
  var tl = noacgStyleTimeline(group, edge) || noacgEnterTimeline(group, edge.to);
  var soundStep = noacgStepFor(group, edge.to);
  noacgSoundExecute(edge.sound || (soundStep && soundStep.sound), group.id, tl, !!edge.sound);
  if (tl) noacgGroupTl[group.id] = tl;
  var path = main.defaultPath || [];
  if (group === main && edge.to === path[path.length - 1]) {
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
    if (tl) last = tl;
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
function noacgMachinePlay() {
  noacgCancelAllTimers();
  noacgQueue.length = 0;
  noacgGroupTl = {};
  noacgResetPointers();
  noacgStepsPlayed = 1;
  var main = noacgMachine.groups[0];
  noacgCurrent[main.id] = (main.defaultPath || [])[0];
  var edge = noacgLifecycleEdge('play');
  var tl = (edge && edge.style !== undefined ? noacgStyleTimeline(main, edge) : null) || noacgEntranceTimeline();
  noacgSoundStart((edge && edge.sound) || NOACG_ANIM.steps[0].sound, main.id);
  noacgGroupTl[main.id] = tl;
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
  var edge = noacgLifecycleEdge('stop');
  var styled = edge && edge.style !== undefined ? noacgStyleTimeline(noacgMachine.groups[0], edge) : null;
  var tl = styled || noacgExitTimeline();
  noacgSoundExecute((edge && edge.sound) || NOACG_ANIM.steps[NOACG_ANIM.steps.length - 1].sound, noacgMachine.groups[0].id, tl, !!(edge && edge.sound));
  noacgGroupTl = {};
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
  var all = document.querySelectorAll(NOACG_ANIM.root + ' svg *');
  for (var i = 0; i < all.length; i++) noacgNoteDrawn(all[i]);
}
function noacgClear(element) {
  var svg = noacgNoteDrawn(element);
  gsap.set(element, { clearProps: 'all' });
  // Unnoted, GSAP moved it before any cue was built: the clear is all there is to put back.
  if (!svg || element.__noacgDrawn === undefined) return;
  if (element.__noacgDrawn === null) element.removeAttribute('transform');
  else element.setAttribute('transform', element.__noacgDrawn);
  // The clear ends with GSAP reading the transform again, which leaves its own zero origin
  // inline, over the origin a stylesheet gives the element.
  element.style.removeProperty('transform-origin');
  element.removeAttribute('data-svg-origin');
}

// Return the graphic to its CSS rest: clear every inline style the animations wrote.
// Self-contained (no editor needed), so snap works identically in exports.
function noacgResetGraphic() {
  noacgRestoreRest(); // layers outside the root, which the clear below does not reach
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
function noacgSnap(assignments, opts) {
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
  gsap.killTweensOf('*');
  noacgGroupTl = {};
  noacgResetGraphic();
  noacgStepsPlayed = 0;
  noacgResetPointers();
  for (g = 0; g < noacgMachine.groups.length; g++) {
    group = noacgMachine.groups[g];
    if (want[group.id] === group.initial) continue;
    var route = noacgCanonicalPath(group, want[group.id]);
    if (!route) continue; // unreachable — the group rests at its initial state
    for (var s = 0; s < route.length; s++) {
      var tl = noacgEnterTimeline(group, route[s]);
      if (tl) { tl.pause(0); tl.progress(1, true); tl.kill(); }
      noacgCurrent[group.id] = route[s];
      if (group === noacgMachine.groups[0]) {
        var idx = noacgPathIndex(route[s]);
        if (idx >= 0) noacgStepsPlayed = idx + 1;
      }
    }
    noacgFireCalls(noacgStepFor(group, want[group.id])); // the target state's own effects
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

/* == END ANIMATION == */
