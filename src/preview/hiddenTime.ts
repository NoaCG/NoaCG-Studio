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
// ES5, for composeDocument's live-control script. `bringUp(to)` is the only way time is moved, and
// `inItsTime(run)` is how a command that waited runs: `Date` and the sounds at the graphic's time.
//
// A LATE COMMAND (`runLate`) was sent before the page came back and is read from the log only now,
// so everything else is level already. It runs at the time it was sent, and only what it starts is
// moved on to now: a roll or a card's own exit under way keeps its place.

/** Steps near a command, and near now: what starts something else is settled at this grain. */
const FINE_MS = 50;
/** A one-shot sound later than this is not played: its picture is long over. */
const LATE_SOUND_MS = 1_500;
/** After this much work one catch-up no longer stops at each start and end, only at its own grain:
 *  an hour behind something that starts something else ten times a second must not hold the return. */
const EDGES_MS = 200;

export const HIDDEN_TIME_JS = `
  /* Hidden: the wall time this graphic's animations stand at, and GSAP's own clock when they did.
     Null while the page is shown. */
  var stoodAt = null;
  var stoodTick = 0;
  var stoodFor = 0; /* performance.now() then: it never goes back. */
  var moving = false;
  /* While late commands run: the animations that are level already, which keep their place, each
     with how it stands ({ kid, as }). One that something resumed, restarted or turned round is no
     longer level: it goes on from there. */
  var level = null;
  /* When a sound asked for now was due, where that is not the graphic's own time (a countdown). */
  var soundDue = 0;
  var clockNow = Date.now;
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
    stoodAt = clockNow();
    stoodTick = g ? g.ticker.time : 0;
    stoodFor = performance.now();
  }
  /* How long until anything in here starts or ends, a call and the finite part of an endless timeline
     too, in seconds of its parent: what it starts then starts on time. What repeats for ever is left
     out: it starts nothing. */
  function nextEdge(parent, depth) {
    var next = Infinity;
    var now = parent.time();
    var kids = parent.getChildren(false, true, true);
    for (var i = 0; i < kids.length; i++) {
      var kid = kids[i];
      if (level && level.some(function (l) { return l.kid === kid; })) continue;
      var speed = kid.timeScale();
      if (kid.paused() || !speed) continue;
      var due = kid.startTime() - now;
      if (due > 0) { if (due < next) next = due; continue; }
      var total = kid.totalDuration();
      if (isFinite(total) && total < 1e9) {
        due = (speed > 0 ? total - kid.totalTime() : kid.totalTime()) / Math.abs(speed);
        if (due <= 0) continue;
        if (due < next) next = due;
      }
      if (speed > 0 && kid.getChildren && kid.repeat() >= 0 && depth < 4) {
        due = nextEdge(kid, depth + 1) / speed;
        if (due < next) next = due;
      }
    }
    return next;
  }
  /* Run something at the graphic's own time while it is behind: \`Date\` reads that time, and a
     one-shot sound whose moment is long past is not played. A loop still up is. */
  function inItsTime(run) {
    if (stoodAt === null || moving) return run();
    var RealDate = window.Date;
    var start = window.noacgSoundStart;
    /* A graphic that keeps this \`Date\` for later reads the real time once it is level again. */
    function then() { return stoodAt === null ? clockNow() : stoodAt; }
    function Then() {
      if (!(this instanceof Then)) return new RealDate(then()).toString();
      if (arguments.length === 0) return new RealDate(then());
      return new (Function.prototype.bind.apply(RealDate, [null].concat([].slice.call(arguments))))();
    }
    Then.now = then;
    Then.parse = RealDate.parse;
    Then.UTC = RealDate.UTC;
    Then.prototype = RealDate.prototype;
    if (typeof start === 'function') window.noacgSoundStart = function (sound) {
      if (sound && sound.mode !== 'loop' && clockNow() - (soundDue || stoodAt) > ${LATE_SOUND_MS}) return;
      return start.apply(this, arguments);
    };
    moving = true;
    window.Date = Then;
    try { return run(); } finally {
      window.Date = RealDate;
      if (typeof start === 'function') window.noacgSoundStart = start;
      moving = false;
    }
  }
  /* Move the animations on from where they stand to the wall time \`to\`. */
  function bringUp(to) {
    if (stoodAt === null) return;
    followDispatch();
    var g = animations();
    if (!g || still || g.globalTimeline.paused()) return standHere(g);
    gsapLooks(g);
    /* The computer's clock was set back meanwhile: what passed is measured by the other one. */
    var wall = clockNow();
    if (wall < stoodAt - 1000) stoodAt = wall - (performance.now() - stoodFor);
    if (to > wall) to = wall;
    /* What GSAP moved by itself meanwhile counts. */
    stoodAt += (g.ticker.time - stoodTick) * 1000;
    stoodTick = g.ticker.time;
    stoodFor = performance.now() - (wall - Math.max(stoodAt, to));
    if (stoodAt >= to) return;
    var from = stoodAt;
    var began = performance.now();
    inItsTime(function () {
      while (stoodAt < to) {
        var rest = to - stoodAt;
        /* Fine right after a command and right before now, coarse between, and never past the next
           start or end, so a chain keeps its times wherever in the absence it runs. */
        var grain = Math.max(${FINE_MS}, Math.min((stoodAt - from) / 10, rest / 10));
        var edge = performance.now() - began < ${EDGES_MS} ? nextEdge(g.globalTimeline, 0) * 1000 : Infinity;
        var step = Math.min(rest, Math.max(1, Math.min(grain, edge)));
        stoodAt += step;
        g.globalTimeline.startTime(g.globalTimeline.startTime() - step / 1000);
        stillLevel();
        if (level) level.forEach(function (l) { l.kid.startTime(l.kid.startTime() + step / 1000); l.as = standsAs(l.kid); });
        /* A callback that throws costs its own animation, as it does on a frame, never the rest. */
        try { g.updateRoot(g.ticker.time); } catch (e) { console.error(e); }
      }
      stillLevel();
      /* A clock reads the wall clock on a timer, which a hidden page runs rarely, and a late command
         drew it at its own time: it is drawn again here, so the first frame has the right time
         (templates/shared/clock.ts and matchClock.ts, templates/scoreboards/debateFloor.ts). */
      if (window.matchClockTimer && typeof window.matchClockAt === 'number' && typeof window.tickMatchClock === 'function') { try { window.tickMatchClock(); } catch (e) { console.error(e); } }
      if (window.debateActive && window.debateTimer && typeof window.debateTick === 'function') { try { window.debateTick(); } catch (e) { console.error(e); } }
      if (!window.clockTimer || typeof window.tickClock !== 'function') return;
      soundDue = window.clockDeadline > 0 ? Math.min(stoodAt, window.clockDeadline) : 0;
      try { window.tickClock(); } catch (e) { console.error(e); }
      soundDue = 0;
    });
    stoodTick = g.ticker.time;
  }
  /* What a graphic's own timer sends its machine while hidden (a sponsor bug that follows the wall
     clock) starts now, not where the animations stood. */
  var machineDispatch = null;
  function followDispatch() {
    var dispatch = window.noacgDispatch;
    if (typeof dispatch !== 'function' || machineDispatch) return;
    machineDispatch = dispatch;
    window.noacgDispatch = function () {
      if (!moving) bringUp(clockNow());
      return dispatch.apply(this, arguments);
    };
  }
  /* Run the items ({ at }, oldest first), each at the time it was sent, in this one task. Answers what
     is left when one of them has to wait after all (stops). */
  function runLate(items, run, stops) {
    var shown = stoodAt === null;
    if (shown) leave();
    var g = animations();
    var now = stoodAt;
    items = items.slice();
    var taken = false;
    if (items.length && items[0].at < now) {
      level = [];
      keepLevel(g);
      stoodAt = items[0].at;
    }
    try {
      while (items.length && !stops()) {
        var item = items.shift();
        if (level && item.at >= now) { bringUp(now); level = null; }
        bringUp(item.at);
        var had = level && item.cmd.cmd === 'update' && !taken ? g && g.globalTimeline.getChildren(false, true, true) : null;
        inItsTime(function () { run(item); });
        taken = taken || item.cmd.cmd === 'play';
        /* New values on a graphic that was up already: a loop built again for them (a crawl) goes on
           from where it was. A number that rolls to its value has ended. */
        if (had) keepLevel(g, had);
      }
      bringUp(now);
    } finally {
      level = null;
      if (shown) comeBack();
    }
    return items;
  }
  function keepLevel(g, had) {
    if (!level || !g) return;
    stillLevel();
    g.globalTimeline.getChildren(false, true, true).forEach(function (kid) {
      if (had && (had.indexOf(kid) >= 0 || kid.repeat() >= 0)) return;
      if (!level.some(function (l) { return l.kid === kid; })) level.push({ kid: kid, as: standsAs(kid) });
    });
  }
  function stillLevel() {
    if (level) level = level.filter(function (l) { return l.kid.parent && standsAs(l.kid) === l.as; });
  }
  function standsAs(kid) { return [kid.startTime(), kid.timeScale(), kid.paused()].join(); }
  function leave() {
    var g = animations();
    /* The page was shown until now, so this is a frame like any other. */
    if (g && !still) { try { g.ticker.tick(); } catch (e) { console.error(e); } }
    standHere(g);
    followDispatch();
  }
  /* Back: level with now. */
  function comeBack() {
    bringUp(clockNow());
    stoodAt = null;
    if (machineDispatch) { window.noacgDispatch = machineDispatch; machineDispatch = null; }
  }
`;
