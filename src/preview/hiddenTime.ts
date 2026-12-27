// TIME PASSES WHILE A PAGE IS HIDDEN (#4619).
//
// An OBS source whose scene is not shown, or a minimised window, is a page that says `hidden` and
// gets no animation frames. Commands still arrive and run there, but GSAP's clock stands still, so
// every entrance and exit waits at its first frame. At the return GSAP reads the gap as lag, moves
// on by 33 ms, and plays all of it ON AIR: graphics taken off minutes ago, one after another.
//
// So the clock is moved on by hand, by the real time that passed: before each command that arrives
// while the page is hidden, and once more in the page's own `visibilitychange`, which comes before
// its first new frame. Nothing is hidden, snapped or taken again. What ended has ended, a Take from
// just now is part way, and what is on air throughout stands where a visible page would have it.
//
// In STEPS, so what a move starts at its end (an exit, a card that clears itself) starts at its own
// time, and with `Date` reading each step's own time, because a countdown is started by a call on
// the timeline and counts from the clock on the wall. The exported pages' recovery replays the same
// way (control/localReceiver.ts `replayInTime`).
//
// ES5, for composeDocument's live-control script. `bringUp(to)` is the only way time is moved.

/** Steps near a command, and near now: what starts something else is settled at this grain. */
const FINE_MS = 50;
/** A one-shot sound later than this is not played: its picture is long over. */
const LATE_SOUND_MS = 1_500;
/** After this much work one catch-up no longer stops at each start and end, only at its own grain:
 *  an hour behind something that starts something else ten times a second must not hold the return. */
const EDGES_MS = 100;

export const HIDDEN_TIME_JS = `
  /* Hidden: the wall time this graphic's animations stand at, and GSAP's own clock when they did.
     Null while the page is shown. */
  var stoodAt = null;
  var stoodTick = 0;
  var stoodFor = 0; /* performance.now() then: it never goes back. */
  function pageHidden() { return document.visibilityState === 'hidden'; }
  function animations() {
    var g = window.gsap;
    return g && g.ticker && g.globalTimeline && typeof g.updateRoot === 'function' ? g : null;
  }
  /* GSAP adds the time since its last look to its own clock, all of it up to half a second and only
     33 ms of anything longer. It looks now, so its next frame adds nothing on top of what is moved
     here. It looks without drawing, and what it gained is taken off again: time moves only in
     bringUp's steps, or what falls due would run at the wrong time. */
  function gsapLooks(g) {
    var tick = g.ticker.time;
    g.ticker.remove(g.updateRoot);
    try { g.ticker.tick(); } catch (e) { console.error(e); } finally {
      var gained = g.ticker.time - tick;
      g.globalTimeline.startTime(g.globalTimeline.startTime() + gained);
      stoodTick += gained;
      g.ticker.add(g.updateRoot, false, true);
    }
  }
  function standHere(g) {
    stoodAt = Date.now();
    stoodTick = g ? g.ticker.time : 0;
    stoodFor = performance.now();
  }
  /* How long until something with an end starts or ends, in ms: what it starts then starts on time. */
  function nextEdge(g) {
    var next = Infinity;
    var now = g.globalTimeline.time();
    var kids = g.globalTimeline.getChildren(false, true, true);
    for (var i = 0; i < kids.length; i++) {
      var kid = kids[i];
      if (kid.paused()) continue;
      var due = kid.startTime() - now;
      if (due <= 0) {
        var total = kid.totalDuration();
        var speed = kid.timeScale();
        if (!isFinite(total) || total >= 1e9 || !speed) continue;
        due = (speed > 0 ? total - kid.totalTime() : kid.totalTime()) / Math.abs(speed);
      }
      if (due > 0 && due < next) next = due;
    }
    return next * 1000;
  }
  /* A one-shot sound whose moment is long past is not played; a loop still up is. */
  function withoutLateSounds(late, move) {
    var start = window.noacgSoundStart;
    if (typeof start !== 'function') return move();
    window.noacgSoundStart = function (sound) {
      if (late() && sound && sound.mode !== 'loop') return;
      return start.apply(this, arguments);
    };
    try { move(); } finally { window.noacgSoundStart = start; }
  }
  /* Move the animations on from where they stand to the wall time \`to\`. */
  function bringUp(to) {
    if (stoodAt === null) return;
    var g = animations();
    if (!g || still || g.globalTimeline.paused()) return standHere(g);
    gsapLooks(g);
    /* The computer's clock was set back meanwhile: what passed is measured by the other one. */
    var wall = Date.now();
    if (wall < stoodAt - 1000) stoodAt = wall - (performance.now() - stoodFor);
    /* What GSAP moved by itself meanwhile counts. */
    var at = stoodAt + (g.ticker.time - stoodTick) * 1000;
    stoodTick = g.ticker.time;
    stoodFor = performance.now();
    if (at >= to) { stoodAt = at; return; }
    var RealDate = window.Date;
    var real = RealDate.now();
    function Then() {
      if (!(this instanceof Then)) return new RealDate(at).toString();
      if (arguments.length === 0) return new RealDate(at);
      return new (Function.prototype.bind.apply(RealDate, [null].concat([].slice.call(arguments))))();
    }
    Then.now = function () { return at; };
    Then.parse = RealDate.parse;
    Then.UTC = RealDate.UTC;
    Then.prototype = RealDate.prototype;
    var from = at;
    var due = at;
    var began = performance.now();
    withoutLateSounds(function () { return real - due > ${LATE_SOUND_MS}; }, function () {
      window.Date = Then;
      try {
        while (at < to) {
          var rest = to - at;
          /* Fine right after a command and right before now, coarse between, and never past the next
             start or end, so a chain keeps its times wherever in the absence it runs. */
          var grain = Math.max(${FINE_MS}, Math.min((at - from) / 10, rest / 10));
          var edge = performance.now() - began < ${EDGES_MS} ? nextEdge(g) : Infinity;
          var step = Math.min(rest, Math.max(1, Math.min(grain, edge)));
          at += step;
          due = at;
          g.globalTimeline.startTime(g.globalTimeline.startTime() - step / 1000);
          /* A callback that throws costs its own animation, as it does on a frame, never the rest. */
          try { g.updateRoot(g.ticker.time); } catch (e) { console.error(e); }
        }
        /* A countdown reads the wall clock on a timer, which a hidden page runs rarely: it is drawn
           again here, so the first frame has the right time (templates/shared/clock.ts). */
        if (window.clockTimer && typeof window.tickClock === 'function') {
          if (window.clockDeadline > 0) due = Math.min(at, window.clockDeadline);
          window.tickClock();
        }
      } catch (e) {
        console.error(e);
      } finally { window.Date = RealDate; }
    });
    stoodAt = to;
    stoodTick = g.ticker.time;
  }
  function leave() {
    var g = animations();
    /* The page was shown until now, so this is a frame like any other. */
    if (g && !still) { try { g.ticker.tick(); } catch (e) { console.error(e); } }
    standHere(g);
  }
  /* Back: level with now. */
  function comeBack() {
    bringUp(Date.now());
    stoodAt = null;
  }
`;
