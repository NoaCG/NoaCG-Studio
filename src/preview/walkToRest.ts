// A GRAPHIC THAT CAN ONLY PLAY IS MEASURED AT REST (#4818).
//
// A design with a house entrance builder is measured parked at the end of its entrance. Any other
// settles by its own play(), so a measuring frame read it while its words were still moving, found no
// box for them, and the cue's own place was ignored. Here the frame moves such a graphic on to the
// end of its entrance first. Nobody sees a measuring frame, so its time can be moved: only a `settle`
// that says `rest` does it (previewProtocol.ts), and only measureDocument.ts sends that.
//
// On the way it reads the graphic at every quarter of a second. Two readings that agree are a STILL
// PHASE. The words count where they end up. A still phase that paints from edge to edge counts to the
// end: a goal that first fills the width of the picture is a full-width graphic, though it ends as a strap.
// A graphic that clears itself is measured as it stood last.
//
// The animations are moved, endless ones too (a crawl enters the picture on its way), not the clock:
// `Date` tells the real time throughout. What runs on timers or animation frames is not moved, and the caller's two readings in real time still guard it.
//
// ES5, for composeDocument's live-control script, which gives it `measureBox`, `motionRunning` and
// `animations`. `answerBox(id, played)` posts a reading; `walkToRest(done)` moves the graphic on.

/** Between two readings, in the graphic's time: the caller's gap between its own (QUALIFY_GAP_MS). */
const READ_MS = 250;
/** One move of the animations, so what a move starts at its end starts on time. */
const STEP_MS = 50;
/** The entrance is over once nothing with an end has run for this long, in the graphic's time: a crawl
 *  then has entered the picture, and a second part that waits on a call has started. */
const QUIET_MS = 1_000;
/** The longest entrance waited for, in the graphic's time. */
const REST_CAP_MS = 5_000;

export const WALK_TO_REST_JS = `
  /* What every later reading answers: the last still phase of a graphic with nothing left to see. */
  var stoodBox = null;
  /* What the still phases that reach from edge to edge painted (control/cueAdjust.ts spansFrame). */
  var stoodPaint = null;
  function nearBox(a, b) {
    return !!a && !!b && Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.w - b.w) <= 1 && Math.abs(a.h - b.h) <= 1;
  }
  function joinBox(a, b) {
    if (!a || !b) return a || b;
    var x = Math.min(a.x, b.x);
    var y = Math.min(a.y, b.y);
    return { x: x, y: y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
  }
  /* Every answer carries a full-width phase, or the caller's second reading would drop it. */
  function answerBox(id, played) {
    var m = stoodBox || measureBox(window);
    if (!m) return;
    m.id = id;
    m.played = played;
    var all = joinBox(m.paint, stoodPaint);
    /* A phase that reached further was no picture of this size: the graphic is as wide as that one. */
    if (!nearBox(all, m.paint)) delete m.pictures;
    m.paint = all;
    try { parent.postMessage(m, '*'); } catch (e) {}
  }
  /* What the graphic runs on GSAP's ticker (a crawl), which only a real frame calls. */
  var tickers = [];
  function noteTickers() {
    var g = animations();
    if (!g || g.ticker.add.noted) return;
    var add = g.ticker.add;
    var remove = g.ticker.remove;
    g.ticker.add = function (cb, once) {
      /* GSAP takes a listener off before it adds it, so it is noted after. */
      var added = add.apply(this, arguments);
      if (!once && cb !== g.updateRoot && tickers.indexOf(cb) < 0) tickers.push(cb);
      return added;
    };
    g.ticker.add.noted = true;
    g.ticker.remove = function (cb) {
      tickers = tickers.filter(function (t) { return t !== cb; });
      return remove.apply(this, arguments);
    };
  }
  function moveOn(ms) {
    var g = animations();
    if (g && !g.globalTimeline.paused()) {
      /* Before GSAP's own step, which draws what they set. */
      tickers.slice().forEach(function (tick) { try { tick(g.ticker.time, ms, g.ticker.frame); } catch (e) { console.error(e); } });
      g.globalTimeline.startTime(g.globalTimeline.startTime() - ms / 1000);
      /* A callback that throws costs its own animation, as it does on a frame. */
      try { g.updateRoot(g.ticker.time); } catch (e) { console.error(e); }
    }
    if (!document.getAnimations) return;
    document.getAnimations().forEach(function (a) {
      try {
        if (a.playState === 'running') a.currentTime = (Number(a.currentTime) || 0) + ms * (a.playbackRate || 1);
      } catch (e) {}
    });
  }
  /* In tasks of one reading each, so an output that shares the thread keeps drawing: over a message
     channel, which a hidden page does not slow down as it does a timer. */
  function walkToRest(done) {
    var spent = 0;
    var ran = 0;
    var last = null;
    var words = null;
    var shape = null;
    var channel = new MessageChannel();
    channel.port1.onmessage = function () {
      for (var i = 0; i < ${READ_MS / STEP_MS}; i++) moveOn(${STEP_MS});
      spent += ${READ_MS};
      var m = measureBox(window);
      if (last && m) {
        var info = nearBox(last.info, m.info);
        var paint = nearBox(last.paint, m.paint);
        if (paint && m.paint.x <= 1 && m.paint.x + m.paint.w >= window.innerWidth - 1) stoodPaint = joinBox(stoodPaint, m.paint);
        if (info || paint) {
          var still = { type: m.type, x: m.x, y: m.y, w: m.w, h: m.h, info: info ? m.info : null, paint: paint ? m.paint : null, minText: m.minText };
          if (m.pictures) still.pictures = true;
          if (info) words = still;
          else shape = still;
        }
      }
      last = m;
      var running = motionRunning();
      if (running) ran = spent;
      if (spent < ${REST_CAP_MS} && spent - ran < ${QUIET_MS}) return channel.port2.postMessage(0);
      channel.port1.close();
      if (running || !m || (!m.info && !m.paint)) stoodBox = words || shape;
      done();
    };
    channel.port2.postMessage(0);
  }
`;
