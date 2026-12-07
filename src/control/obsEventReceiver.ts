// The OBS EVENT receiver: a marked, commented, DELETABLE block appended to an exported overlay
// graphic so NoaCG Bridge's OBS adapter can drive it (docs/work-specs/bridge-obs-adapter/spec.md,
// "The page side: the `noacg` event"). The Bridge sends obs-websocket's CallVendorRequest to
// obs-browser's `emit_event`, and obs-browser dispatches it to every browser source page as a DOM
// CustomEvent named `noacg` with the envelope in `detail`:
//
//   { v: 1, graphic: '<graphic name>', stream?: 'program' | 'preview', msgs: [ … ] }
//
// `msgs` are the relay's own vocabulary, applied in order through the relay's command path
// (control/localReceiver.ts applyMessageJs). Every source hears every event, so the block keeps
// only those for its own graphic name and stream.
//
// Unlike the relay it works over file:// too: a Local file browser source is OBS's common case.
// Outside OBS nothing dispatches the event, so the block is inert there.

import { applyMessageJs, scriptLiteral } from './localReceiver.ts';

const OPEN = '/* == OBS EVENT (NoaCG) — edit or delete this whole block == */';
const CLOSE = '/* == END OBS EVENT == */';

/** The DOM event name, the Bridge's `OBS_EVENT_NAME` (cli/src/playout/adapters/obs.ts). */
export const OBS_EVENT_NAME = 'noacg';

export function obsEventReceiverJs(graphicName: string): string {
  return `${OPEN}
// Drive this graphic from NoaCG Bridge inside OBS (or from Companion's OBS "Send Vendor
// Request": vendor obs-browser, request emit_event, event_name "${OBS_EVENT_NAME}"). The event's
// data is { v: 1, graphic, stream, msgs }; this block applies msgs for this graphic and stream,
// in order: update/play/stop/next/event/snap. Delete the whole block to opt out.
(function () {
  var GRAPHIC = ${scriptLiteral(graphicName)};
  var STREAM = 'program';
  try {
    var q = new URLSearchParams(location.search).get('stream');
    if (q) STREAM = q;
  } catch (e) { /* very old engine — program feed */ }
  // A preview instance never sounds: its sounds would reach OBS's mix (the relay block does the
  // same, but only over http).
  if (STREAM === 'preview') window.noacgSoundMode = 'silent';
${applyMessageJs(false)}

  // A clear stops the graphic and hides the source at once, and a hidden page may not animate,
  // so its exit can be left part-way. A play after a stop first finishes whatever is still running
  // (an endless loop, which GSAP reports as 1e10 s, has no end and play() rebuilds it), so the
  // next entrance starts from rest rather than on top of a frozen exit.
  var stopped = false;
  function finishRunning() {
    if (!window.gsap) return;
    var running = window.gsap.globalTimeline.getChildren(false, true, true);
    for (var i = 0; i < running.length; i++) {
      var end = running[i].totalDuration();
      if (end < 1e9) running[i].totalTime(end);
    }
  }
  // One message that throws (a template's update() on a value it cannot take) must not drop the
  // rest of the envelope: a take's play still runs.
  //
  // On a page the local relay drives too, its block (control/localReceiver.ts) holds a message
  // while it recovers, so its replay never goes over a take, and records what each one writes, so
  // both drivers keep one picture of the graphic (issue #3054).
  function run(m) {
    var relay = window.noacgRelay;
    if (relay && relay.wait(function () { run(m); })) return;
    try {
      if (m && m.t === 'play' && stopped) finishRunning();
      if (m && (m.t === 'play' || m.t === 'stop')) stopped = m.t === 'stop';
      if (relay) relay.took(m);
      apply(m);
    } catch (err) {
      console.error('NoaCG OBS event: ' + String((err && err.message) || err));
    }
  }

  // Commands that arrive while the page is still starting are held until the autoplay above has
  // drawn its baked values (fonts and sounds ready), so a take is never overwritten by them. Its
  // play then goes through the autoplay's hand-over, so OBS's own cuts stop moving the graphic.
  var held = [];
  var ready = false;
  function begin() {
    if (ready) return;
    ready = true;
    for (var i = 0; i < held.length; i++) run(held[i]);
    held = null;
  }
  window.addEventListener(${scriptLiteral(OBS_EVENT_NAME)}, function (e) {
    var d = e && e.detail;
    if (!d || d.v !== 1 || d.graphic !== GRAPHIC || (d.stream || 'program') !== STREAM) return;
    if (!d.msgs || typeof d.msgs.length !== 'number') return;
    for (var i = 0; i < d.msgs.length; i++) {
      if (ready) run(d.msgs[i]);
      else held.push(d.msgs[i]);
    }
  });
  function started() {
    var fonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    var sounds = typeof noacgSoundPrepare === 'function' ? noacgSoundPrepare() : Promise.resolve();
    Promise.all([fonts, sounds]).then(begin, begin);
  }
  if (document.readyState === 'complete') started();
  else window.addEventListener('load', started);
})();
${CLOSE}`;
}
