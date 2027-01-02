// The LOCAL RELAY receiver: a marked, commented, DELETABLE block appended to an exported
// overlay graphic so a control panel can drive it THROUGH the bundled localhost relay
// (export/local-relay/). BroadcastChannel cannot cross into OBS/vMix's separate browser
// engine and never works over file:// — the relay's ordered log is the local counterpart of
// the hosted control log, same command vocabulary, polled over same-origin fetch.
//
// Inert everywhere the relay is not: over file://, or when the files are served by a plain
// static server (/relay/ping missing), the block probes once and goes quiet.

import { COLOUR_UPDATE_JS } from '../assets/colourUpdate.ts';
import { SETTLE_PRESS_JS } from '../assets/settlePress.ts';
import { COLOUR_VAR } from '../model/paintNames.ts';
import { APPEARANCE_REFIT_JS, APPEARANCE_RUNTIME_JS } from './appearanceRuntime.ts';

const OPEN = '/* == LOCAL RELAY (NoaCG) — edit or delete this whole block == */';
const CLOSE = '/* == END LOCAL RELAY == */';

/** How often an exported page reads the relay's log: the longest wait a press can meet there.
 *  Set from scripts/press-to-picture-bench.mjs with 26 pages open (#3073). The reads are short and
 *  not held open until a row lands: a browser gives one address six connections, and a controller's
 *  monitors and the browser sources would hold them all, a press's own send included. */
export const RELAY_POLL_MS = 100;

/** The same while the page is hidden, from a worker's timer. */
const HIDDEN_POLL_MS = 250;

/** An event older than this when it is read is over (output/lateness.ts, #5017). */
const OVER_MS = 5_000;
/** Rows read this soon after the log was last read to its end came straight away: they show the
 *  delay. After a longer gap they only waited for the connection. */
const FRESH_MS = 2_000;

export function hasLocalReceiver(js: string): boolean {
  return js.includes(OPEN);
}

/** A string as a JS literal that is safe inside an inline <script> (no `</script>` in a name). */
export function scriptLiteral(value: string): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/** The relay's command path, as text: `function apply(m)` taking one message of the shared
 *  update/play/stop/next/event/snap vocabulary. The relay block and the OBS event block
 *  (control/obsEventReceiver.ts) apply a message the same way. With `looks`, an update's appearance
 *  is applied too, through helpers the relay block defines around it, and with `colours` as well an
 *  update that changes nothing but a color leaves the graphic's update() alone. */
export function applyMessageJs(looks: boolean, colours = false): string {
  return `  ${SETTLE_PRESS_JS}
  function apply(m) {
    if (!m) return;
    if (m.t === 'update' && m.settle) settlePress();
    if (m.t === 'play' && typeof play === 'function') play();
    else if (m.t === 'stop' && typeof stop === 'function') {
      var priorQuiet = typeof noacgSoundQuiet !== 'undefined' && noacgSoundQuiet;
      if (m.sound === false && typeof noacgSoundSetQuiet === 'function') noacgSoundSetQuiet(true);
      stop();
      if (m.sound === false && typeof noacgSoundSetQuiet === 'function') noacgSoundSetQuiet(priorQuiet);
    }
    else if (m.t === 'next' && typeof next === 'function') next();
    else if (m.t === 'update' && typeof update === 'function') ${looks ? `{
      var typeBefore = typeHere();${colours ? '\n      var lookBefore = lookHere();' : ''}
      noacgApplyAppearance(m.appearance);
      given(m.data);
      ${colours ? 'if (m.settle || !onlyColours(lookBefore, lookHere()) || !colourUpdate.nothingNew(m.data || {})) ' : ''}update(JSON.stringify(m.data || {}));
      if (typeHere() !== typeBefore) refit();
    }` : 'update(JSON.stringify(m.data || {}));'}
    else if (m.t === 'event' && typeof noacgDispatch === 'function') ${looks ? '{ keepPayloads(); noacgDispatch(m.event, m.payload); }' : 'noacgDispatch(m.event, m.payload);'}
    else if (m.t === 'snap' && typeof noacgSnap === 'function') noacgSnap(m.snap || null, { awards: m.awards, lit: m.lit });
  }`;
}

/** The raw JS block — what the single-file composer appends as an extra body script.
 *  `appearance`: the production holds place and size, so the block applies the appearance a
 *  relay row carries and restores it (docs/work-specs/playout-adjustments/spec.md, phase 1b).
 *  Off, the block carries none of that code and an appearance on a row is ignored (the rollback
 *  rule). `colours`: the package's drawn colors are named (blocks/paints.ts). */
export function localReceiverJs(graphicName: string, opts: { appearance?: boolean; colours?: boolean } = {}): string {
  const looks = opts.appearance === true;
  const colours = looks && opts.colours === true;
  return `${OPEN}
// Drive this graphic through the package's LOCAL RELAY (start it with the bundled launcher;
// see GETTING-ON-AIR.md). The relay keeps an ordered command log; this block polls it and
// applies rows addressed to this graphic — the same update/play/stop/next/event/snap
// vocabulary every NoaCG control surface speaks. Delete the whole block to opt out.
(function () {
  var GRAPHIC = ${scriptLiteral(graphicName)};
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return; // file:// — no relay
  // Which stream this instance follows: /graphic.html?stream=preview renders the PREVIEW
  // feed; the default is the program feed that goes to air.
  var STREAM = 'program';
  try {
    var q = new URLSearchParams(location.search).get('stream');
    if (q) STREAM = q;
  } catch (e) { /* very old engine — program feed */ }
  if (STREAM === 'preview') window.noacgSoundMode = 'silent';

  // ── ONE PICTURE WITH THE OBS EVENT BLOCK (issue #3054) ────────────────────────────────────
  // NoaCG Bridge can drive this same page through the OBS event block further down. The relay's
  // recovery replays older values, so while this block starts and recovers the Bridge's messages
  // wait here, and run in order once the replay is in: they land on the recovered picture.
  //   - The gate opens when there is no relay here, when the replay is in or nothing is on air,
  //     and GATE_MAX_MS after the first ping went out whatever happens, so a slow or absent relay
  //     never holds the Bridge for long. A failed ping keeps it shut: one lost request is not a
  //     missing relay. (Before the ping, the OBS block is itself still waiting on the same sounds.)
  //   - A Bridge message that ran during a recovery because the ceiling opened the gate (RAN) runs
  //     again after the replay, so the replay never ends on top of it.
  //   - A Bridge message that ran before the relay first answered (EARLY): the relay was out of
  //     reach and the Bridge's picture is newer than its log, so the recovery replays nothing, and
  //     fields only the relay wrote stay at what the page shows.
  // Relay rows that arrive while the log is read are part of the replay, so they land before
  // Bridge messages held in the same window: the order is kept across that window, not inside it.
  var GATE_MAX_MS = 4000;
  var gate = { open: false, held: [], ran: null, early: false, answered: false, timer: null };
  // Runs the graphic's own code: what throws there costs itself, never what comes after it (#4647).
  function attempt(run) {
    try { run(); return true; } catch (e) { console.error(e); return false; }
  }
  function openGate() {
    clearTimeout(gate.timer);
    if (gate.open) return;
    gate.open = true;
    var held = gate.held;
    gate.held = [];
    for (var i = 0; i < held.length; i++) attempt(held[i]);
  }
  window.noacgRelay = {
    // true: held, and fn runs when the gate opens; false: the caller runs it now.
    wait: function (fn) {
      if (!gate.open) { gate.held.push(fn); return true; }
      if (gate.ran) gate.ran.push(fn);
      return false;
    },
    // A Bridge message about to be applied: what it writes is part of the picture a refit sends.
    took: function (m) {
      if (!gate.answered) gate.early = true;${looks ? `
      if (m && m.t === 'update') given(m.data);
      else if (m && m.t === 'event') keepPayloads();` : ''}
    }
  };
${looks ? `
  // PLACE AND SIZE: an update carrying an appearance puts it on this document's root and replaces
  // the one applied (a baked default included); an update without one keeps it. LOOK is the last
  // one applied, kept with the baseline so a reload puts it back before anything paints.
  ${APPEARANCE_RUNTIME_JS}
  var look = null;
  ${APPEARANCE_REFIT_JS}${colours ? `
  // COLORS ALONE: the root's look in two halves, what can move or measure something and what only paints.
  ${COLOUR_UPDATE_JS}
  function lookHere() {
    var root = document.documentElement;
    var other = [root.style.transform, root.style.transformOrigin, typeHere()];
    var paint = [];
    (root.__noacgVars || []).slice().sort().forEach(function (name) {
      (${COLOUR_VAR}.test(name) ? paint : other).push(name + ':' + root.style.getPropertyValue('--' + name));
    });
    return { other: other.join('|'), paint: paint.join('|') };
  }
  function onlyColours(before, now) { return before.other === now.other && before.paint !== now.paint; }` : ''}
  function lookOf(m) {
    return m && m.t === 'update' && noacgApplyAppearance.readable(m.appearance) ? m.appearance : undefined;
  }
` : ''}
${applyMessageJs(looks, colours)}

  var cursor = null;
  var polling = false;

  // ── THE RECOVERY BASELINE: what this graphic has already taken in ─────────────────────────
  // MERGED is every value ever written to this graphic, in order, and AIRFROM is the log row
  // of the play the CURRENT airing started with (0 when it is off air). Both are maintained live
  // and persisted, which is what lets the boot read start part-way down the log instead of at
  // its first row — see BOOT RECOVERY below.
  // AIRDATA is MERGED as it stood at that play: what the graphic went on air with.
  // LOGID is which log the rows came from (the relay's "log": its first row's time, 0 while it is
  // empty). A new export or a new show starts another log, and its row numbers mean other rows.
  var merged = {};
  var airFrom = 0;
  var airData = {};
  var logId = 0;
  function copy(values) {
    var out = {}, key;
    for (key in values) out[key] = values[key];
    return out;
  }
  // A press the page that sent it knew this graphic would refuse is marked (control/relayFollow.ts,
  // #4570). Live, the graphic itself says: NoaCG Bridge may have moved it since (TOOK, asked before
  // the row is applied). Read back after a reload, a marked row is skipped altogether.
  function isMine(row) { return row.graphic === GRAPHIC && (row.stream || 'program') === STREAM; }
  function refusedRow(row) { return !!(row.msg && row.msg.refused); }
  function wouldTake(event) {
    if (typeof noacgMachine === 'undefined' || typeof noacgCurrent === 'undefined') return false;
    return noacgMachine.groups.some(function (group) {
      return group.transitions.some(function (t) { return t.trigger === 'operator' && t.event === event && t.from === noacgCurrent[group.id]; });
    });
  }
  function track(row, took) {
    var m = row.msg || {}, key;${looks ? `
    if (lookOf(m)) look = m.appearance;` : ''}
    if (m.t === 'update' && m.data) { for (key in m.data) merged[key] = m.data[key]; }
    else if (m.t === 'event' && m.payload && (!m.refused || took)) { for (key in m.payload) merged[key] = m.payload[key]; }
    if (m.t === 'play') { airFrom = row.id; airData = copy(merged); }
    else if (m.t === 'stop') airFrom = 0;     // taken off air: the next airing starts its own
  }

  var following = null;
  function follow() {
    if (following) return;
    following = setInterval(poll, ${RELAY_POLL_MS});
    if (window.noacgHiddenPage && pageHidden()) pollWhileHidden();
  }

  // ── ROWS READ AFTER THEIR TIME (issue #4619) ──────────────────────────────────────────────
  // While the page is hidden its polls run rarely, so rows sent meanwhile can come only once it is
  // shown again. The hidden-page block runs each at the time it was sent, all in one go: an old
  // Stop is gone at once, an old Play stands finished, and nothing of the absence is animated.
  //   - LATE is a row sent before the page was shown again, until one read that began after that
  //     has been taken in. A row read while the page is hidden runs at its own time too.
  //   - That time is the relay's, set right by the smallest delay the last polls showed (the relay
  //     may run on another computer), and never before the last read began.
  //   - A page that was SHOWN all along and could not reach the relay reads old rows too (#5017). A
  //     goal more than ${OVER_MS / 1000} s old is over: it and what came before it, with the values that follow it,
  //     run at their own times, and what comes after animates now. A missed Play or Stop without
  //     one animates as it always did.
  // A row without a time (an older relay) runs as it comes, and so does every row without that block.
  var returnedAt = null;
  var levelAt = 0;
  var delays = [];
  var askAgain = false;
  function pageHidden() { return document.visibilityState === 'hidden'; }
  function sent(row) { return Math.min(Date.now(), Math.max(levelAt, row.at + (delays.length ? Math.min.apply(null, delays) : 0))); }
  function sentAt(row) {
    if (!row.at || !(pageHidden() || returnedAt !== null)) return null;
    var at = sent(row);
    return pageHidden() || at < returnedAt ? at : null;
  }
  // How many of these items (all of this graphic) run at their own time because of an event that is over.
  function overUpTo(items, now) {
    function over(item) {
      return item.cmd.cmd === 'event' && item.at === null && item.row.at && !refusedRow(item.row) && now - sent(item.row) > ${OVER_MS};
    }
    var n = items.length;
    while (n && !over(items[n - 1])) n--;
    if (!n) return 0;
    while (n < items.length && items[n].cmd.cmd === 'update') n++;
    // Off air before and after: it is not drawn, so its Stop keeps its time too.
    for (var i = items.length - 1; i >= 0 && !window.noacgHiddenPage.up(); i--) {
      if (items[i].cmd.cmd === 'stop') return items.length;
      if (items[i].cmd.cmd === 'play' || items[i].cmd.cmd === 'snap') break;
    }
    return n;
  }
  function takeIn(rows) {
    var page = window.noacgHiddenPage;
    var now = Date.now();
    var items = [];
    var late = false;
    function run(row) {
      cursor = row.id; // advance past every row — foreign rows must not be refetched
      if (!isMine(row)) return;
      track(row, refusedRow(row) && wouldTake(row.msg.event));
      apply(row.msg);
    }
    for (var i = 0; i < rows.length; i++) {
      var delay = now - rows[i].at;
      // Shown and level all along, every poll brings fresh rows; else only one from the future says anything.
      if (rows[i].at && ((!pageHidden() && returnedAt === null && now - levelAt < ${FRESH_MS}) || delay < Math.min.apply(null, delays.concat(0)))) {
        delays.push(delay);
        if (delays.length > 20) delays.shift();
      }
    }
    for (i = 0; i < rows.length; i++) {
      if (!isMine(rows[i])) continue;
      items.push({ at: page ? sentAt(rows[i]) : null, cmd: { cmd: (rows[i].msg || {}).t }, row: rows[i] });
    }
    var over = page ? overUpTo(items, now) : 0;
    items.forEach(function (item, n) {
      if (item.at === null && n < over && item.row.at) item.at = sent(item.row);
      if (item.at !== null) late = true; else item.at = now;
    });
    if (!late) { for (i = 0; i < rows.length; i++) run(rows[i]); return; }
    // One that throws (a value the template cannot take) costs itself, never the Stop behind it.
    page.late(items, function (item) { try { run(item.row); } catch (e) { console.error(e); } });
    cursor = rows[rows.length - 1].id;
  }
  if (window.noacgHiddenPage) document.addEventListener('visibilitychange', function () {
    if (pageHidden()) { if (following) pollWhileHidden(); return; }
    returnedAt = Date.now();
    if (revealing && Date.now() >= revealAt) reveal();   // its timer runs rarely on a hidden page
    if (polling) askAgain = true; else poll();
  });
  // The page's own timers run once a minute when it has been hidden for a while, a worker's do not:
  // so what is read at the return is about as old as one poll.
  var worker = null;
  function pollWhileHidden() {
    if (worker) return;
    try {
      var url = URL.createObjectURL(new Blob(['setInterval(function () { postMessage(0); }, ${HIDDEN_POLL_MS});'], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.onmessage = function () { if (pageHidden()) poll(); };
    } catch (e) { /* no worker here: the page's own timer goes on */ }
  }

  function poll() {
    if (polling || cursor === null) return;
    polling = true;
    askAgain = false;
    var began = Date.now();
    fetch('/relay/log?after=' + cursor)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        polling = false;
        if (!data || !data.rows) return;
        var log = data.log || 0;
        if ((logId && log !== logId) || data.head < cursor) {
          // Another log since the last read (a new show, or a new export at this address), so this
          // cursor means nothing in it. Recover from it like a fresh page. What this page shows
          // stays until that log plays or stops it: nothing leaves the air because a relay started.
          logId = log;
          cursor = null;
          gate.early = false;
          delays = [];   // that relay's clock
          recoverFrom(null, data.head || 0, 0);
          return;
        }
        logId = log;
        if (data.rows.length) {
          takeIn(data.rows);
          saveBaseline();
        }
        if (cursor >= (data.head || 0)) {
          levelAt = began;
          if (returnedAt !== null && began >= returnedAt) returnedAt = null;
        }
        if (askAgain) poll();
      })
      .catch(function () { polling = false; });
  }

  // ── BOOT RECOVERY (docs/CLOUD_PLAYOUT.md's recovery discipline, local half) ───────────────
  // A browser source that reloads mid-show used to boot at the log HEAD and come back BLANK:
  // off air, every field at the design's own defaults, until an operator happened to press
  // something. Measured on an exported package: a board aired at 89-84 with the clock at 9:55
  // came back invisible, reading 88 and 10:00, with nine rows sitting unread in the log.
  //
  // The log IS the history, so recovery needs no report channel and no new protocol — it needs
  // a BOUNDED replay. Three things bound it, and all three matter:
  //
  //   - it starts at the LAST "play" for this graphic and stream, so what is re-run is the
  //     current airing rather than the whole show. A graphic never played, or stopped since,
  //     is supposed to be blank and is left alone;
  //   - it runs OFF AIR. Replayed commands are ordinary commands and they animate, so a
  //     visible replay would put the outage's history on screen — recovery is never watchable.
  //     The page hides itself, replays, lets the motion settle, and comes back;
  //   - it reads the log ONCE, so every fetch on the way in is retried rather than believed.
  //     A failed read is not a short log and a silent relay is not a missing one — see the
  //     retry discipline below, which is what stops one lost request costing a whole show.
  //
  // The opacity goes on documentElement deliberately: the runtime's own entrance reset clears
  // inline styles across the GRAPHIC's root subtree, which would strip a hide set inside it.
  var SETTLE_MS = 1200;         // an entrance plus an exit; overshooting only costs blank frames
  var revealing = null;
  var revealAt = 0;
  var rootOpacity = null;       // the root's own opacity while a recovery hides it
  var MAX_PAGES = 40;           // the tail RPC answers 500 rows at a time — the same ceiling
                                // the hosted renderer's catch-up walk uses

  // ── WHERE THE READ STARTS (the local half's answer to the hosted plane's report baseline) ──
  // The replay above is bounded by the last play; the READ under it was not. It began at row 0
  // every time, and the relay's log is a file that is appended to for as long as shows follow
  // within two hours of each other (relay.py NEW_SHOW_HOURS) — up to 20,000 rows fetched 500
  // at a time before the graphic may paint. The hosted plane never pays that: a renderer starts
  // from its own last REPORT and reads only what came after it.
  //
  // There is no report channel here, so this block keeps its own baseline instead, in
  // localStorage on the relay's origin — which is exactly the thing that survives the outage
  // being recovered from, a browser source reloading. It records what has been merged, how far,
  // and which row the current airing began at, and the boot read then starts AT that play.
  //
  // It is a CACHE OF THE LOG and never a substitute for it: whatever it says, every row after
  // the bound is still read and replayed, so a stale baseline costs nothing and a missing one
  // costs only the old full walk. It is versioned because it is persisted (the repo's rule for
  // every stored format): an unknown version is ignored rather than guessed at. So is a baseline
  // whose cursor sits ahead of the relay's head — the log it describes has been reset, and the
  // rows it counted on are gone — and one taken from another log (LOGID), whatever its numbers say.
  var BASE_V = 1;
  var BASE_KEY = 'noacg.relay.baseline.' + GRAPHIC + '.' + STREAM;
  function readBaseline(head) {
    try {
      var raw = localStorage.getItem(BASE_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s || s.v !== BASE_V) return null;                              // another build wrote it
      if ((s.log || 0) !== logId) return null;                            // another log's rows
      if (typeof s.cursor !== 'number' || s.cursor > head) return null;   // the log was reset
      if (typeof s.from !== 'number' || s.from > s.cursor) return null;   // not a shape we wrote
      return { cursor: s.cursor, from: s.from, data: s.data || {}, start: s.start || null${looks ? ', look: s.look || null' : ''} };
    } catch (e) { return null; }   // no storage, or unreadable — the full walk still recovers
  }
  var baseTimer = null;
  function saveBaseline() {
    clearTimeout(baseTimer);
    baseTimer = setTimeout(function () {
      try {
        localStorage.setItem(BASE_KEY, JSON.stringify({ v: BASE_V, log: logId, cursor: cursor, from: airFrom, data: merged, start: airData${looks ? ', look: look' : ''} }));
      } catch (e) { /* quota or a blocked store — recovery falls back to the full walk */ }
    }, 500);
  }

  // EVERY FETCH ON THE BOOT PATH RETRIES, because each one is the only chance it gets. A read
  // that failed used to be handed on as a SHORT LOG, and a short log says exactly what an empty
  // one says: this graphic never aired. Measured by dropping a single request at the reload —
  // a board live at 89 came back at 88 and off air, and stayed there through eight seconds of a
  // perfectly healthy relay. So a failure is now reported AS a failure (the ok flag below) and
  // the caller retries, rather than drawing a conclusion out of half a log.
  var BACKOFF_MS = 400, BACKOFF_MAX = 5000;
  function backoff(tries) { return Math.min(BACKOFF_MAX, BACKOFF_MS * (tries + 1)); }

  function readLog(after, acc, pages, tries, done) {
    // Only a failed READ is read again: what the caller does with the log is not part of it.
    function end(ok) { attempt(function () { done(acc, ok); }); }
    if (pages >= MAX_PAGES) { end(true); return; }
    function again() {
      if (tries >= 5) { end(false); return; }
      setTimeout(function () { readLog(after, acc, pages, tries + 1, done); }, backoff(tries));
    }
    fetch('/relay/log?after=' + after)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !data.rows) { again(); return; }   // answered, but not with a log
        for (var i = 0; i < data.rows.length; i++) acc.push(data.rows[i]);
        if (data.rows.length < 500) end(true);
        else readLog(acc[acc.length - 1].id, acc, pages + 1, 0, done);
      })
      .catch(again);
  }

  /** The row a baseline says the current airing began at, as this log actually has it. */
  function isAiringStart(row, id) {
    return !!row && row.id === id && row.graphic === GRAPHIC && (row.stream || 'program') === STREAM
      && !!row.msg && row.msg.t === 'play';
  }

  // ── A COUNTDOWN, A LIT ROW AND A RISEN SCORE ARE REPLAYED IN THEIR OWN TIME (#4156, #5172, #5175) ──
  // startClock() counts from the moment it runs, so a replay that runs everything now gives the
  // countdown its full length back. So for a graphic with a countdown (templates/shared/clock.ts)
  // the clock is set back to the play's own time and moved on from row to row up to now: Date for
  // the count, and GSAP's timeline, because the count is started, held and resumed by calls on it.
  // All of it runs inside one task, and Date is back before anything else on the page can read it.
  // So is a row lit by number (litRow, templates/competition/results/shared.ts): the number means the
  // list that stood there at the press, and the light has to be on before the next list comes.
  // And so is an imported score board none of whose buttons adds to a figure: it lights the figure
  // that rose last (noacgRememberNumbers, templates/importedDesign/behaviourRuntime.ts), so each has
  // to rise again in its turn. A table of an odd shape counts as none: this must not throw.
  // Every other graphic replays as it always has, and so does a log whose rows carry no time.
  function lightsWhatRose() {
    try {
      if (typeof noacgHasAwards === 'function' && noacgHasAwards()) return false;
      var kinds = typeof NOACG_BEHAVIOUR === 'undefined' ? null : NOACG_BEHAVIOUR.kinds;
      for (var id in kinds) if (kinds[id] && kinds[id].kind === 'number') return true;
    } catch (e) {}
    return false;
  }
  function runsInTime() {
    return ((typeof startClock === 'function' && typeof tickClock === 'function') || typeof litRow === 'function' || lightsWhatRose())
      && typeof gsap !== 'undefined' && !!gsap.globalTimeline && typeof gsap.updateRoot === 'function';
  }
  function replayInTime(rows, begin, each) {
    var RealDate = Date;
    var now = RealDate.now();
    var at = Math.min(rows[0].at, now);
    var pressed = at;
    function Then() {
      if (arguments.length === 0) return new RealDate(at);
      return new (Function.prototype.bind.apply(RealDate, [null].concat([].slice.call(arguments))))();
    }
    Then.now = function () { return at; };
    Then.parse = RealDate.parse;
    Then.UTC = RealDate.UTC;
    Then.prototype = RealDate.prototype;
    // In steps, so a call part-way into an entrance runs at about its own moment. They grow with
    // the time since the last press: nearly everything happens right after one.
    function moveTo(time) {
      while (at < time) {
        var step = Math.min(time - at, Math.max(50, (at - pressed) / 10));
        at += step;
        gsap.globalTimeline.startTime(gsap.globalTimeline.startTime() - step / 1000);
        try { gsap.updateRoot(gsap.ticker.time); } catch (e) { console.error(e); }
      }
      if (typeof clockTimer !== 'undefined' && clockTimer) attempt(tickClock);   // it may have run out by now
    }
    window.Date = Then;
    try {
      if (!begin()) return;
      for (var i = 0; i < rows.length; i++) {
        moveTo(Math.min(rows[i].at || at, now));
        each(rows[i]);
        if (rows[i].msg && rows[i].msg.t !== 'update') pressed = at;
      }
      moveTo(now);
    } finally { window.Date = RealDate; }
  }

  // ── A VALUE THE TEMPLATE CANNOT TAKE (#4647) ──────────────────────────────────────────────
  // The replay writes many values in one update(). One that throws there would cost every field
  // written after it, and the design's own sample text would go on air. So then, and only then,
  // the values are taken in the order they were sent, and GOOD is what the graphic has taken:
  // each try is all of GOOD with what comes next, never one field alone, because a template may
  // need them all, and never an older value after a newer one.
  function dataOf(row) {
    var m = row.msg || {};
    return m.t === 'update' ? m.data : m.t === 'event' && !m.refused ? m.payload : null;
  }
  function join(good, rows) {
    var out = copy(good), i, key, data;
    for (i = 0; i < rows.length; i++) { data = dataOf(rows[i]); for (key in data) out[key] = data[key]; }
    return out;
  }
  // In a search no clock is started: a running match clock's "@<time>" is written without the time,
  // for a held value after a running one is read as a correction, and the clock would go on.
  var searching = false;
  function takes(values) {
    if (typeof update !== 'function') return true;
    try {
      update(JSON.stringify(values, function (key, v) { return searching && typeof v === 'string' ? v.replace(/^([\\d:.]+@)\\d+/, '$1') : v; }));
      return true;
    } catch (e) { return false; }
  }
  function takeKeys(good, data) {
    for (var key in data) {
      var one = copy(good);
      one[key] = data[key];
      if (takes(one)) good = one;
    }
    return good;
  }
  // The file's own values first, so a field that never had one it can take does not cost the
  // others: only for fields on the log, unless the template takes nothing but all of them. The newest of every field last, outside the time limit: nothing older may stay.
  var TAKE_MS = 2000;           // the longest search, on a page that is not shown yet
  function takeRows(rows) {
    var good = {}, until = Date.now() + TAKE_MS, own = {}, sent = {}, newest = join({}, rows);
    function take(some) {
      if (some.length === 0 || Date.now() > until) return;
      var all = join(good, some), half = some.length >> 1;
      if (takes(all)) good = all;
      else if (half === 0) good = takeKeys(good, dataOf(some[0]));
      else { take(some.slice(0, half)); take(some.slice(half)); }
    }
    searching = true;
    try {
      ((window.SPXGCTemplateDefinition || {}).DataFields || []).forEach(function (f) { if (f.field && f.value != null) own[f.field] = String(f.value); });
      for (var key in own) if (key in newest) sent[key] = own[key];
      if (takes(sent)) good = sent;
      else if (takes(own)) good = own;
      take(rows.filter(dataOf));
      good = takeKeys(good, newest);
    } finally { searching = false; }
    return good;
  }

  function recover(head, tries) { recoverFrom(readBaseline(head), head, tries); }

  function recoverFrom(base, head, tries) {
    // WHERE TO START READING. With a baseline: at the play the current airing began with — its
    // own row has to come back, hence the -1 — or at the cursor when nothing was on air, since
    // then there is no airing to reconstruct and only later rows can matter. With no baseline:
    // row 0, the whole log, which is a first boot on this machine and has no cheaper answer.
    var since = base ? (base.from > 0 ? base.from - 1 : base.cursor) : 0;
    readLog(since, [], 0, 0, function (all, ok) {
      if (!ok) {
        // The log IS the history, so a read that never answered must not be read as "nothing
        // ever aired" — that answer puts a live graphic back blank, which is the outage this
        // whole block exists to prevent. Try the read again; following from the head is the
        // last resort, taken only once retrying is hopeless.
        if (tries < 5) { setTimeout(function () { recoverFrom(base, head, tries + 1); }, backoff(tries)); return; }
        cursor = head; gate.ran = null; openGate(); follow(); return;
      }
      // THE BASELINE HAS TO DESCRIBE THIS LOG, and row numbers alone do not say that. LOGID does,
      // except for a log begun before rows carried a time: a relay whose relay-log.jsonl was
      // deleted starts counting from 1 again, and once the new show passes the old cursor the
      // numbers look perfectly plausible while meaning different rows.
      // The read began one row BEFORE the airing's play precisely so that row comes back and can
      // be checked: if it is not that play, this baseline belongs to a log that no longer exists,
      // and the honest answer is the full walk rather than a replay of somebody else's show.
      if (base && base.from > 0 && !isAiringStart(all[0], base.from)) { recoverFrom(null, head, 0); return; }
      var mine = [];
      for (var i = 0; i < all.length; i++) {
        var r = all[i];
        if (isMine(r)) mine.push(r);
      }
      // THE DATA HALF: every value ever written to this graphic, merged in order - not merely
      // those up to the play. Two things depend on the whole set:
      //
      //   - a bump sent after the take is a PARTIAL update carrying one field, so the score is
      //     only in the later rows (measured: recovering from the pre-play values alone brought
      //     the board back at 88 when it had aired at 89);
      //   - the clock's value carries its origin stamp, written when the clock started, which
      //     is after the play. Merging in order means the newest write wins, and the operator
      //     surfaces stage the stamped value into the cue, so a later Take carries it too
      //     (control/matchClockWire.ts clockValueAfterUpdate) rather than reverting it.
      //
      // "Ever" is why the baseline carries the merged values with it rather than only a row
      // number: the rows before the bound are not read again, so a field set once at the top of
      // the show and never rewritten lives on in MERGED alone, and TRACK continues that merge
      // over the rows just read, and it maintains the airing marker in the same pass — where
      // the current airing begins, and whether it is still on at all.
      var k, key;
      merged = {};
      if (base) { for (key in base.data) merged[key] = base.data[key]; }
      airFrom = base ? base.from : 0;${looks ? `
      look = base ? base.look : null;` : ''}
      for (k = 0; k < mine.length; k++) track(mine[k], false);
      if (base && base.start && airFrom === base.from) airData = base.start;${looks ? `
      // The last place and size applied, on air or not, an identity included (it took a baked
      // default off); a graphic the relay never placed keeps whatever its file baked.
      var bootType = typeHere();
      if (look) attempt(function () { noacgApplyAppearance(look); });` : ''}
      if (airFrom === 0) {          // never played, or stopped since: blank is the right picture
        // A page already running when another log began may still show its old picture: that stays,
        // under whatever the new log has said to it so far.
        if (following) {
          var off = mine.some(function (row) { return row.msg && row.msg.t === 'stop'; });
          if (off && typeof update === 'function') attempt(function () { update(JSON.stringify(merged)); });
          if (off) attempt(function () { apply({ t: 'stop' }); });
          else mine.forEach(function (row) { if (!refusedRow(row)) attempt(function () { apply(row.msg); }); });
        }
        cursor = head;
        saveBaseline();
        gate.ran = null;
        openGate();
        follow();
        return;
      }
      if (gate.early) {
        // The Bridge drove this page before the relay answered: its picture is newer than this
        // log, so nothing is replayed over it. Rows after the head arrive through the poll.${looks ? `
        if (typeHere() !== bootType) refit();` : ''}
        cursor = head;
        saveBaseline();
        openGate();
        follow();
        return;
      }

      var root = document.documentElement;
      if (rootOpacity === null) rootOpacity = root.style.opacity;
      root.style.opacity = '0';
      if (typeof noacgSoundSetQuiet === 'function') attempt(function () { noacgSoundSetQuiet(true); });
      var airing = [];
      for (k = 0; k < mine.length; k++) { if (mine[k].id >= airFrom && !refusedRow(mine[k])) airing.push(mine[k]); }
      var timed = runsInTime() && !!airing[0].at;
      var good = timed ? airData : merged;
      var threw = false;
      // What the graphic starts from, then its rows. False when it cannot take the first: then
      // nothing else has run, unless GOOD is all it could take.
      function replay(whatever) {
        var took = false;
        function begin() {
          var none = whatever && Object.keys(good).length === 0;
          took = none || typeof update !== 'function' || attempt(function () { update(JSON.stringify(good)); });
          return took || whatever;
        }
        function each(row) {
          if (attempt(function () { apply(row.msg); })) { if (threw || timed) good = join(good, [row]); }
          else { threw = true; good = takeKeys(good, dataOf(row)); }
        }
        function run() {
          if (timed) replayInTime(airing, begin, each);
          else if (begin()) airing.forEach(each);
        }
        // On a hidden page the graphic is brought to now first, and stands at now after it: the
        // replay moves the time itself.
        attempt(function () {
          if (window.noacgHiddenPage) window.noacgHiddenPage.recover(run);
          else run();
        });
        return took;
      }
      if (replay()) { show(); return; }
      threw = true;
      good = airData;
      if (!timed && replay()) { show(); return; }
      // It cannot take what it went on air with, so that is taken in the order it was sent. A
      // baseline holds only the values, not their order: then the whole log is read, once.
      var asked = false;
      function from(rows) {
        if (asked) return;
        asked = true;
        attempt(function () { good = takeRows(rows); });
        replay(true);
        show();
      }
      function before(rows) { return rows.filter(function (r) { return isMine(r) && r.id < airFrom; }); }
      if (!base) { from(before(all)); return; }
      function without() { from([{ msg: { t: 'update', data: airData } }]); }
      setTimeout(without, GATE_MAX_MS);
      readLog(0, [], 0, 0, function (whole, ok) { if (ok) from(before(whole)); else without(); });

      function show() {
        // …and the data again, because a "snap" in the replay resets the graphic first and clears
        // the inline styles the DATA layer owns (an empty image field hides itself with one).
        var values = threw ? good : merged;
        if (typeof update === 'function' && !(threw && Object.keys(good).length === 0)) attempt(function () { update(JSON.stringify(values)); });${looks ? `
        attempt(function () {
          if (threw) shown = {};
          given(values);
          // A restored look in another face than the file loaded with: refit once it is in.
          if (typeHere() !== bootType) refit();
        });` : ''}

        // Follow live from the last row the REPLAY actually covered, never from the head the ping
        // answered: that head is older by everything that arrived while the log was being read,
        // and re-delivering those rows would run the play a second time, on air, as a re-entrance.
        cursor = all.length > 0 ? all[all.length - 1].id : head;
        saveBaseline();
        // The Bridge's messages now, before the relay's live rows: those that already ran during the
        // recovery again, then those held. They run hidden and quiet like the replay, and show at
        // the reveal.
        var again = gate.ran || [];
        gate.ran = null;
        gate.held = again.concat(gate.held);
        gate.open = false;
        openGate();
        follow();
        clearTimeout(revealing);
        revealAt = Date.now() + SETTLE_MS;
        revealing = setTimeout(reveal, SETTLE_MS);
      }
    });
  }

  function reveal() {
    clearTimeout(revealing);
    revealing = null;
    document.documentElement.style.opacity = rootOpacity;
    rootOpacity = null;
    if (typeof noacgSoundSetQuiet === 'function') noacgSoundSetQuiet(false);
  }

  // The probe tells apart the two things that used to look identical here. An ANSWER that is
  // not a relay's (the 404 plain static hosting gives) means there is no relay on this origin
  // and never will be: stay quiet, which is this block's inert contract. NO ANSWER means nobody
  // was listening YET — a browser source opened before the launcher was double-clicked, which
  // is the order a student does it in. That one used to sit dead for the whole show; it now
  // keeps knocking, one request every few seconds, and joins the moment the relay answers.
  function probe(tries) {
    if (tries === 0) gate.timer = setTimeout(openGate, GATE_MAX_MS);
    fetch('/relay/ping')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.ok) { openGate(); return; } // plain static hosting — stay quiet
        gate.answered = true;
        logId = d.log || 0;
        if (!gate.early) gate.ran = [];
        recover(d.head || 0, 0);
      })
      .catch(function () { setTimeout(function () { probe(tries + 1); }, backoff(tries)); });
  }
  // On either outcome: a sound that will not load (the runtime logs why) must not leave the page
  // deaf to the relay for the whole show (#3068). probe() opens the gate itself.
  function start() { probe(0); }
  if (typeof noacgSoundPrepare === 'function') noacgSoundPrepare().then(start, start);
  else probe(0);
})();
${CLOSE}`;
}

/** The same block wrapped as a <script> tag, for callers injecting into finished HTML. */
export function localReceiverScript(graphicName: string): string {
  return `<script>\n${localReceiverJs(graphicName)}\n</script>`;
}
