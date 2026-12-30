// Design-owned runtimes for the two corner-bug designs that DO something beyond sitting
// still: the live-status swap and the sponsor rotation.
//
// Both are emitted OUTSIDE the marked ANIMATION region (StandardDesign.runtimeExtraJs), the
// same doctrine as bug02's clock and the category motion runtimes: a preset swap in the
// Motion panel rewrites the region and can never touch this code, and it survives the data
// conversion and every export untouched.
//
// The state machine reaches them by NAME — a step/branch `call` is a bare identifier the
// interpreter fires through window[name] (blocks/animData.ts), never eval'd code. So the
// function names below are the contract the types in templates/types/identityBugs.ts declare.

import { motionSpeedJs } from '../shared/base';

/**
 * The live-status runtime. The machine calls one of the three entry points; Replay and
 * Standby each read their own operator-editable label field and paint it into the visible status
 * element, Live puts the operator's Status word back; each then re-tags the root so the CSS can
 * recolour the bug.
 *
 * The label ids are passed in because a design's field numbering depends on how many text
 * lines the wizard emitted — the same reason every logo slot computes its own `fN`.
 *
 * A TAKE STARTS LIVE, WITH THE OPERATOR'S OWN STATUS WORD (#3275). The visible element is also
 * the operator's Status field, and the entrance is the live state, so a Take (and a snap, which
 * poses from rest) first puts back what a mode painted: the Status word it covered and the
 * untagged root. The
 * interpreter puts back what keyframes change but never a call's effects, and a call on the
 * entrance step would be dropped by the next category preset swap, so the runtime wraps the two
 * entry points every output reaches a Take and a snap through.
 *
 * The Status word is RECORDED where it is written, in update(), never inferred from the text on
 * screen, which may be a mode's. An update while a mode is
 * showing keeps that mode's word on screen, repainted, so an edited Replay word airs at once and
 * an SPX Update that resends every field does not put the Status word under the Replay look.
 */
export function liveStatusJs(ids: { status: string; replay: string; standby: string }): string {
  return `// ── Live status ─────────────────────────────────────────────────────────────
// Three words, one element. The operator's Live / Replay / Standby buttons dispatch the
// machine events; the machine calls one of these, which shows that mode's word in the visible
// status element and re-tags the graphic so the CSS can recolour it. Live is the Status field
// itself; Replay and Standby each have a field of their own.
var bugStatusSources = { replay: '${ids.replay}', standby: '${ids.standby}' };
var bugStatusMode = null;   // the mode whose word is on screen; null while the Status word is
var bugStatusTyped = '';    // the operator's Status word, kept while a mode's word covers it

function bugStatusPaint() {
  var out = document.getElementById('${ids.status}');
  var source = document.getElementById(bugStatusSources[bugStatusMode]);
  if (out) out.textContent = source ? source.textContent : bugStatusTyped;   // the word the operator typed for this mode
}

function setBugStatus(mode) {
  var out = document.getElementById('${ids.status}');
  if (!out) return;
  // A state's call fires mid-beat, so a Take, a snap or another mode can come first. The machine's
  // pointer is already where the operator went: a call for a mode it has left paints nothing.
  if (typeof noacgCurrent !== 'undefined' && typeof noacgMachine !== 'undefined'
    && noacgCurrent[noacgMachine.groups[0].id] !== mode) return;
  if (bugStatusMode === null) bugStatusTyped = out.textContent;  // at rest the element shows Status
  bugStatusMode = bugStatusSources[mode] ? mode : null;   // live shows the Status word
  bugStatusPaint();
  var root = document.querySelector('.corner-bug');
  if (!root) return;
  root.classList.remove('is-live', 'is-replay', 'is-standby');
  root.classList.add('is-' + mode);       // the CSS colours the dot and the chip from this
}

function bugStatusLive() { setBugStatus('live'); }
function bugStatusReplay() { setBugStatus('replay'); }
function bugStatusStandby() { setBugStatus('standby'); }

// Back to rest: the Status word a mode covered and the untagged root, which the CSS draws as live.
function bugStatusRest() {
  var out = document.getElementById('${ids.status}');
  if (out && bugStatusMode !== null) out.textContent = bugStatusTyped;
  bugStatusMode = null;
  var root = document.querySelector('.corner-bug');
  if (root) root.classList.remove('is-live', 'is-replay', 'is-standby');
}

// Every Take runs buildInTimeline (play() and each export's wrapper call it), every recovery or
// preview pose runs noacgSnap, and every field write runs update(). All three are hoisted
// declarations of this same script.
(function () {
  if (typeof buildInTimeline === 'function') {
    var take = buildInTimeline;
    buildInTimeline = function () {
      // Only a Take that will run: a refused one (a sound error) leaves the air as it is.
      if (typeof noacgSoundCanExecute !== 'function' || noacgSoundCanExecute()) bugStatusRest();
      return take.apply(this, arguments);
    };
  }
  if (typeof noacgSnap === 'function') {
    var snap = noacgSnap;
    noacgSnap = function () { bugStatusRest(); return snap.apply(this, arguments); };
  }
  if (typeof update === 'function') {
    var write = update;
    update = function (data) {
      var result = write.apply(this, arguments);
      var fields = typeof data === 'string' ? JSON.parse(data) : data;
      var out = document.getElementById('${ids.status}');
      if (bugStatusMode !== null && out) {
        // update() just wrote the operator's Status here, if it sent one: keep it, then put the
        // mode's word (perhaps just edited too) back on screen.
        if (fields && fields['${ids.status}'] !== undefined) bugStatusTyped = out.textContent;
        bugStatusPaint();
      }
      return result;
    };
  }
}());`;
}

/**
 * The sponsor rotation blends the outgoing and incoming slots on the machine timeline.
 * `sponsorShowNext` commits the selection halfway through, including on an instant snap.
 *
 * EMPTY SLOTS ARE SKIPPED. A sponsor bug is usually filled in one at a time, and rotating
 * onto an unfilled slot would blank the strip for a beat. Until any file is picked, the
 * rotation runs over all slots so the design still demonstrates itself in the editor.
 *
 * THE CYCLE IS THE WALL CLOCK (docs/work-specs/obs-scenes/spec.md, OS4 R1-R6). Cycle k of the
 * machine's own length (hold plus crossfade, at the motion speed) shows slot k, so every copy of
 * the graphic shows the same partner at the same moment, however late it was loaded. The machine
 * is unchanged: while its rotation timer is ARMED (on air, entrance done, not held, not parked)
 * the runtime owns the timing - it swaps that timer for its own wait and, at a cycle boundary,
 * makes the timer's own transition, so the crossfade's midpoint lands on the boundary. A Take or
 * a reload keeps its logo until the next boundary (no extra change); a page throttled while
 * hidden rejoins on its first read.
 */
export const SPONSOR_ROTATION_JS = `// ── Sponsor rotation ────────────────────────────────────────────────────────
${motionSpeedJs}

// The slots that actually carry a logo, in document order. setFieldValue puts .has-image on
// a slot the moment the operator picks a file, so this list is always current — no state to
// keep in step, and an empty slot is never rotated onto.
function sponsorSlots() {
  var all = document.querySelectorAll('.corner-bug-media');
  var filled = [];
  for (var i = 0; i < all.length; i++) {
    if (all[i].classList.contains('has-image')) filled.push(all[i]);
  }
  // Nothing picked yet (a fresh project): rotate the placeholders so the graphic still reads.
  return filled.length > 0 ? filled : Array.prototype.slice.call(all);
}

var sponsorIndex = 0;              // which slot is on screen
var sponsorCycle = null;           // the wall-clock cycle the live rotation is in
var sponsorPending = false;        // a crossfade has started and not reached its midpoint
var sponsorBeatFor = null;         // the cycle a crossfade the runtime started is bringing in

// Select one slot. During a blend the timeline briefly draws both partners.
function sponsorShow(index) {
  var slots = sponsorSlots();
  if (slots.length === 0) return;
  sponsorIndex = ((index % slots.length) + slots.length) % slots.length;
  var all = document.querySelectorAll('.corner-bug-media');
  for (var i = 0; i < all.length; i++) all[i].classList.remove('is-showing');
  slots[sponsorIndex].classList.add('is-showing');
}

// The cycle's length and the crossfade's midpoint, in ms: the machine's own hold (its rotating
// state's timer) plus its crossfade, at the motion speed, read from the machine so an edited hold
// is the cycle every copy agrees on. 6 s + 0.5 s when there is no machine to read.
var sponsorTimingCache = null;     // the machine and its speed never change in a page: read once
function sponsorTiming() {
  if (sponsorTimingCache) return sponsorTimingCache;
  var hold = 6, beat = 0.5;
  try {
    var group = noacgMachine.groups[0];
    for (var i = 0; i < group.states.length; i++) {
      if (group.states[i].id === 'advance' && group.states[i].timeline) beat = group.states[i].timeline.duration;
    }
    for (var j = 0; j < group.transitions.length; j++) {
      var t = group.transitions[j];
      if (t.from === 'advance' && t.trigger === 'timer') hold = t.after;
    }
  } catch (e) {}
  var speed = motionSpeed();
  sponsorTimingCache = { period: Math.max(0.5, hold + beat) * 1000 / speed, mid: beat * 500 / speed };
  return sponsorTimingCache;
}

// A timed crossfade shows the wall clock's partner, or a later one if it stalled across boundaries
// (drawing stopped in a hidden page while reads went on). Any other crossfade (Next sponsor,
// Resume, a snap into it) advances one, as it always did, and the next boundary rejoins the wall.
function sponsorNextIndex() {
  return sponsorBeatFor === null ? sponsorIndex + 1
    : Math.max(sponsorBeatFor, Math.floor(Date.now() / sponsorTiming().period));
}

// A change of partner is under way: the rotation's own, or Next sponsor pressed while held.
function sponsorChanging() {
  var state = noacgCurrent[noacgMachine.groups[0].id];
  return state === 'advance' || state === 'held-next';
}

// The calls that move the rotation. A snap onto the state it already stands in does not repeat them.
var noacgDataCalls = ['sponsorBlend', 'sponsorShowNext'];
function sponsorShowNext() {
  // Out can cancel the logo tweens just before the midpoint call falls due.
  if (sponsorChanging()) sponsorCommit();
}

function sponsorCommit() {
  sponsorPending = false;
  sponsorShow(sponsorNextIndex());
  sponsorBeatFor = null;
}

// A press or Hold can interrupt a crossfade before its midpoint, and an interrupted one never
// reaches its sponsorShowNext(). Whatever interrupts it finishes it first: two quick presses move
// two partners, and Hold keeps the partner that was coming in.
function sponsorFinishChange() { if (sponsorPending) sponsorCommit(); }

// The beat has a fixed length. Put both fades on its clock so Hold settles them together.
// An instant snap has no running beat and only needs the selection at the midpoint.
function sponsorBlend() {
  sponsorFinishChange();
  sponsorPending = true;
  var group = noacgMachine.groups[0].id;
  var beat = noacgGroupTl[group];
  if (!beat || !sponsorChanging()) return;
  var stage = document.querySelector('.corner-bug-stage');
  if (!stage || getComputedStyle(stage).getPropertyValue('--sponsor-change').trim() === 'cut') return;
  var slots = sponsorSlots();
  var current = stage.querySelector('.is-showing');
  var next = slots[sponsorNextIndex() % slots.length];
  if (!current || !next || current === next) return;
  beat.fromTo([current, next], {
    display: 'block', opacity: function (i) { return 1 - i; }
  }, {
    opacity: function (i) { return i; },
    duration: beat.duration(), ease: 'sine.inOut',
    clearProps: 'display,opacity'
  }, 0);
}

// Out holds the exact mix it interrupted. On the next Take, return to one filled slot.
(function () {
  var take = buildInTimeline;
  buildInTimeline = function () {
    sponsorBeatFor = null;
    sponsorPending = false;
    gsap.set('.corner-bug-stage .corner-bug-media', { clearProps: 'display,opacity' });
    var selected = sponsorSlots().indexOf(document.querySelector('.corner-bug-media.is-showing'));
    sponsorShow(Math.max(0, selected));
    return take.apply(this, arguments);
  };
}());

// Five times a second. Only while the rotation's group has
// a timer armed - on air, entrance done, not held, not parked - and then the wall clock owns the
// beat: the machine's own timer (armed at whatever phase the Take had) is swapped for a wait that
// only this read ends, and a new cycle at the next crossfade's midpoint fires the timer's
// transition now. A late or throttled timer therefore never sets the beat.
function sponsorFollowWallClock() {
  if (typeof noacgTimers === 'undefined' || typeof noacgMachine === 'undefined' || typeof noacgDispatch !== 'function') return;
  var group = noacgMachine.groups[0];
  if (!group) return;
  var armed = noacgTimers[group.id];
  if (!armed) {
    if (noacgCurrent[group.id] !== 'advance') sponsorBeatFor = null;   // no crossfade of ours in flight
    return;
  }
  var timing = sponsorTiming();
  var cycle = Math.floor((Date.now() + timing.mid) / timing.period);
  if (!armed.noacgSponsorWait) {
    // Joining (a Take's entrance ended, a snap, a crossfade ended): this cycle is the one on screen.
    // The stand-in never fires by itself; anything that cancels timers (a transition, Hold, Out, a
    // snap) kills it like the timer it replaces, which is what ends "live".
    armed.kill();
    noacgTimers[group.id] = { noacgSponsorWait: true, kill: function () {} };
    // The cycle ON SCREEN, not the one the next crossfade would open: a join in the last moment
    // before a boundary must still fire that boundary's change.
    sponsorCycle = Math.floor(Date.now() / timing.period);
    return;
  }
  if (cycle === sponsorCycle) return;
  sponsorCycle = cycle;
  var slots = sponsorSlots();
  // Compared by element, not index: a logo picked on air reorders the filled slots.
  if (slots.length === 0 || slots[((cycle % slots.length) + slots.length) % slots.length].classList.contains('is-showing')) return;
  armed.kill();
  noacgTimers[group.id] = null;
  sponsorBeatFor = cycle;
  if (!noacgDispatch({ timerGroup: group.id, from: noacgCurrent[group.id] })) sponsorBeatFor = null;
}

// Show the first sponsor as soon as the DOM exists (template.js loads in <head> in exports).
function startSponsorRotation() {
  sponsorShow(0);
  // No document listener: in an OGraf renderer the document is the host page's. A page that was
  // hidden runs this read again within 200 ms of running at all.
  setInterval(sponsorFollowWallClock, 200);
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startSponsorRotation);
} else {
  startSponsorRotation();          // DOM already parsed (e.g. an inline preview build)
}`;
