// A GRAPHIC WITHOUT A STATE MACHINE, DRAWN AT REST: every running animation that has an end goes to
// where it first stands, in the task that started it, so no frame of an entrance is drawn. Endless
// motion keeps running, and A WAIT STAYS ONE: a timer, a move over three seconds away, a parked exit,
// a timeline's own pause or long hold. Jumped too, a card that takes itself out would leave at once.
//
// The output's settled Take (preview/composeDocument.ts) and the OBS scene fallback file
// (export/targets/htmlOverlay.ts) both run it. ES5: CasparCG 2.3.x embeds Chromium 71.

/** `isTimer(kid)` and `settleMotion()`, for a script that has GSAP on `window`. */
export const SETTLE_MOTION_JS = `
  /* A machine's timer (gsap.delayedCall): a wait for the next cue, not motion. */
  function isTimer(kid) {
    var v = kid.vars || {};
    return kid.duration() === 0 && !!v.onComplete && v.onComplete === v.onReverseComplete;
  }
  /* A tween of nothing, over three seconds long: how a timeline is often held. */
  function isLongHold(kid) {
    if (!kid.targets || kid.duration() <= 3 || (kid.vars && kid.vars.onUpdate)) return false;
    return kid.targets().every(function (t) {
      if (!t || t.nodeType) return false;
      for (var key in t) if (key !== '_gsap') return false;
      return true;
    });
  }
  /* The moves of a timeline that have an end, in its own time: a timeline inside it part by part. */
  function movesOf(tl, from, speed, into) {
    tl.getChildren(false, true, true).forEach(function (part) {
      if (isLongHold(part)) return;
      var start = from + part.startTime() / speed;
      var total = part.totalDuration();
      var own = part.timeScale();
      if (part.getChildren && !part.paused() && own > 0 && part.repeat() === 0) movesOf(part, start, speed * own, into);
      else if (isFinite(total) && total < 1e9) into.push({ from: start, to: start + total / speed / Math.abs(own || 1), part: part });
    });
    return into;
  }
  /* Where a timeline first stands from here on: its next pause, a hold of over three seconds, or
     the end of its last move. */
  function restOf(tl) {
    var now = tl.time();
    var end = 0;
    var moves = movesOf(tl, 0, 1, []).sort(function (a, b) { return a.from - b.from; });
    for (var i = 0; i < moves.length; i++) {
      if (moves[i].from - end > 3 && now < moves[i].from) break;
      if (moves[i].part.data === 'isPause' && moves[i].part.parent === tl && moves[i].from > now + 0.001) return { at: moves[i].from, pause: true };
      end = Math.max(end, moves[i].to);
    }
    return { at: end, pause: false };
  }
  /* GSAP reports anything holding an endless child at its 1e10 s sentinel (settleGraphic.ts): such a
     timeline goes to the end of its finite motion and keeps playing its loops there. */
  function settleMotion() {
    var gsap = window.gsap;
    if (gsap && gsap.globalTimeline && gsap.globalTimeline.getChildren) {
      var kids = gsap.globalTimeline.getChildren(false, true, true);
      for (var i = 0; i < kids.length; i++) {
        var kid = kids[i];
        if (kid.paused() || isTimer(kid) || isLongHold(kid) || kid.startTime() - gsap.globalTimeline.time() > 3) continue;
        var total = kid.totalDuration();
        var rest = kid.getChildren && !(kid.repeat() > 0) ? restOf(kid) : { at: total, pause: false };
        if (rest.pause) kid.time(rest.at).pause();
        else if (isFinite(total) && total < 1e9 && rest.at + 0.01 >= kid.duration()) kid.totalProgress(1);
        else if (kid.getChildren && kid.time() < rest.at) kid.time(rest.at);
      }
    }
    if (document.getAnimations) {
      document.getAnimations().forEach(function (a) {
        var timing = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : { endTime: Infinity };
        if (isFinite(timing.endTime) && a.playState === 'running' && !(timing.delay - a.currentTime > 3000)) a.finish();
      });
    }
  }
`;
