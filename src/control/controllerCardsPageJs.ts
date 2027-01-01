// THE LIVE CARDS' PAGE SCRIPT (#4685): what the exported controller (./productionControllerHtml.ts) says is up,
// and the cards and chips it draws from that. The cards' make-up is worked out at export
// (../export/controllerCards.ts), in the look of the production page's own card (components/home/LiveCard.tsx).
//
// It draws and nothing else: ⚡, ±, Play and Out run the functions the controller already has, and every greying
// is asked again at the press. e2e/exported-live-card.spec.ts and e2e/production-controls.spec.ts press the page.

import { PLAY_UP, TAKE_STILL_OUT } from './cardWords';

/** The page's colours under the names live-card.css reads, and the base looks that sheet leans on. It stands
 *  before the sheet, whose own rules win. */
export const CONTROLLER_CARDS_CSS = `
  .live-stack.pd-card-stack { --border:var(--line); --bg-2:var(--panel); --accent:var(--amber); --danger:var(--air); margin:0; gap:8px; }
  .pd-card button { font:inherit; color:var(--text); background:var(--panel-2); border:1px solid var(--line); border-radius:6px; cursor:pointer; }
  .pd-card button:disabled { cursor:default; }
  /* Greyed by the machine alone: it only looks it, and still presses. */
  .pd-card.pd-card button[aria-disabled="true"] { color:var(--quiet); background:none; border-color:var(--border); }
  .pd-card.pd-card .pd-card-raises .pd-action[aria-disabled="true"]:not(:disabled) { color:var(--quiet); background:none; border-color:var(--border); }
  .pd-pick { display:inline-flex; align-items:center; gap:4px; flex-wrap:wrap; min-width:0; }
  .pd-pick-label { font-size:12px; color:var(--quiet); margin-right:2px; white-space:nowrap; }
  .pd-card .pd-pick-option { min-width:2.6em; }
  .pd-card .pd-action.active { border-color:var(--amber); color:var(--amber); }
  .pd-actions-more { display:flex; align-items:center; gap:8px; }
  .pd-actions-more > summary { cursor:pointer; white-space:nowrap; font-size:11.5px; color:var(--quiet); padding:3px 0; }
  @container (max-width: 560px) { .pd-card .pd-card-teams.columns > .pd-card-headings { display:none; } }
  @media (max-width: 900px) { .live-stack.pd-card-stack { margin:8px 0; } }
`;

/** The page script: what is up, and the cards and chips drawn from it. It reads the controller's own state
 *  and functions (pgmLive, rule, airBase, fireEvent, bumpLive, takeTo, outRows, send). */
export const CONTROLLER_CARDS_JS = `
// ── WHAT IS UP, FOR THE CARDS AND THE CHIPS. The tally (pgmLive) moves with cue rows alone; the per-graphic
// panel plays and stops with none. bare holds such a row until the graphic's next cue row (foldAir): a stop
// means off air, a play on air, with the cue last named if none has cleared it since. ──
function isUp(g) { return bare[g] ? bare[g] === 'play' : !!pgmLive[g]; }
// The cue it is up with, where this package knows it: what a ⚡ or a ± acts on.
function upCue(g) { return isUp(g) ? cueById(pgmLive[g]) : null; }
// This page's own Take of the graphic, still out: its cue's id.
function takeOut(g) { var due = rule.cueDue(g); return typeof due === 'string' ? due : null; }
// graphic -> when a Take of it failed or ran out of time, until a read of the log begun later is answered
// with nothing of this page's still on its way there.
var unanswered = Object.create(null);
function noteUnanswered(items) {
  items.forEach(function (it) {
    if (it.stream !== 'preview' && it.msg && it.msg.t === 'cue' && it.msg.cue) unanswered[it.graphic] = Date.now();
  });
}
function noteHeard(asked) {
  for (var g in unanswered) if (asked > unanswered[g] && !sendsOut[g]) { delete unanswered[g]; cardsMoved(); }
}
// In words, the first that holds. "Off air" only when the page knows it.
function airWords(g) {
  if (relayGone) return ['No relay', 'No relay'];
  if (isUp(g)) return relayDown ? ['Last heard on air', 'On air?'] : ['On air', 'On air'];
  if (takeOut(g)) return ['Sending', 'Sending'];
  if (unanswered[g]) return ['Not answered yet', 'No reply'];
  if (bootLog) return ['Checking what is on air', 'Checking'];
  return relayDown ? ['Last heard off air', 'Off air?'] : ['Off air', 'Off air'];
}
// The same for a pinned cue's chip: its graphic may be up with another cue, or with one nobody named.
function chipWords(cue) {
  var g = cue.graphic;
  if (!isUp(g) || relayGone || pgmLive[g] === cue.id) return airWords(g);
  if (!pgmLive[g]) return ['Its graphic is on air. Which cue is not known.', 'On air?'];
  if (takeOut(g) === cue.id) return ['Sending', 'Sending'];
  return relayDown ? ['Last heard off air', 'Off air?'] : ['Off air', 'Off air'];
}
// Why a cue's Play would not go now: asked when it is drawn, and again at the press.
function playHeld(cue) {
  if (!relayOk) return 'No relay: nothing can be sent.';
  if (!bootRead) return 'Checking what is on air.';
  if (takeOut(cue.graphic)) return ${JSON.stringify(TAKE_STILL_OUT)};
  return isUp(cue.graphic) && layerCue(cue.graphic) === cue.id ? ${JSON.stringify(PLAY_UP)} : null;
}
// Out is greyed only when the page knows that nothing is up.
function outHeld(g) {
  if (!relayOk) return true;
  return !isUp(g) && !takeOut(g) && !unanswered[g] && !bootLog && !relayDown;
}

// ── THE LIVE CARDS (export/controllerCards.ts): one per pinned graphic with something to press, built once
// from the layout the export worked out and painted from the state above. ──
var cards = [];
function make(tag, className, text) {
  var el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}
function say(el, text) { if (el.textContent !== text) el.textContent = text; }
function buildCard(card) {
  var g = graphicByName(card.graphic);
  if (!g) return null;
  var paints = [];
  // The values, names and their parts of this paint.
  var now = {};
  var fieldOf = {};
  g.controls.forEach(function (c) { fieldOf['f:' + c.key] = c; });

  var button = function (control, heading) {
    var e = g.events.filter(function (it) { return it.event === control.event; })[0];
    if (!e) return null;
    var asked = { button: e, label: control.label, named: !!control.named, options: control.options };
    var context = function () {
      var ctx = buttonContext(g, null);
      ctx.live = !!upCue(g.name);
      if (!ctx.live) ctx.aired = null;
      return ctx;
    };
    var press = function (what) {
      var cue = upCue(g.name);
      if (cue) fireEvent(g, cue, what);
    };
    var paint = function (b, m) {
      paintGrey(b, m.disabled, { live: !!upCue(g.name) });
      b.title = isUp(g.name) && !upCue(g.name) ? OTHER_CUE : m.title;
    };
    if (control.options) {
      var group = make('span', 'pd-pick');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', control.label);
      group.appendChild(make('span', 'pd-pick-label', control.label));
      var options = control.options.options.map(function (o, i) {
        var b = make('button', '', o.label);
        b.type = 'button';
        b.setAttribute('data-testid', 'cue-pick-' + control.event + '-' + o.value);
        b.onclick = function () { press(actionButtons.buttonFor(asked, heading, context()).options[i].button); };
        group.appendChild(b);
        return b;
      });
      paints.push(function () {
        var m = actionButtons.buttonFor(asked, heading, context());
        options.forEach(function (b, i) {
          b.className = 'pd-action pd-pick-option' + (m.options[i].active ? ' active' : '');
          b.setAttribute('aria-pressed', m.options[i].active ? 'true' : 'false');
          paint(b, m.options[i]);
        });
      });
      return group;
    }
    var b = make('button', 'pd-action' + (e.destructive ? ' destructive' : '') + (control.named ? ' named' : ''), control.words);
    b.type = 'button';
    if (control.words !== control.label) b.setAttribute('aria-label', control.label);
    b.setAttribute('data-testid', 'cue-action-' + control.event);
    b.onclick = function () { press(e); };
    paints.push(function () { paint(b, actionButtons.buttonFor(asked, heading, context())); });
    if (!control.raises) return b;
    var raised = make('span', 'pd-card-raises');
    raised.appendChild(b);
    return raised;
  };
  var into = function (host, controls, heading) {
    controls.forEach(function (c) { var el = button(c, heading); if (el) host.appendChild(el); });
    return host;
  };
  var section = function (s) {
    var el = make('span', 'pd-card-section' + (s.controls.some(function (c) { return c.options; }) ? ' picks' : ''));
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', s.section);
    if (s.caption) el.appendChild(make('span', 'pd-card-caption', s.caption));
    el.appendChild(into(make('span', 'pd-card-buttons'), s.controls, s.heading));
    return el;
  };
  var figure = function (n, team) {
    var c = fieldOf['f:' + n.key];
    var el = make('span', 'pd-card-figure');
    el.setAttribute('data-testid', 'live-number-' + n.key);
    if (n.words) el.appendChild(make('span', 'pd-card-caption', n.words));
    var value = make('span');
    value.setAttribute('data-testid', 'live-value-' + n.key);
    var step = function (dir) {
      var b = make('button', 'pd-card-step', dir > 0 ? '+' : '\\u2212');
      b.type = 'button';
      b.setAttribute('data-testid', 'live-number-' + n.key + (dir > 0 ? '-up' : '-down'));
      b.onclick = function () { var cue = upCue(g.name); if (cue) bumpLive(g, cue, c, dir); };
      paints.push(function () {
        var name = (team === undefined ? '' : now.names[team] + ', ') + c.label;
        b.disabled = !upCue(g.name);
        b.title = !b.disabled ? name : isUp(g.name) ? OTHER_CUE : 'The graphic is not on air. Take the cue first.';
        b.setAttribute('aria-label', name + (dir > 0 ? ' +1' : ' \\u22121'));
      });
      return b;
    };
    el.appendChild(step(-1));
    el.appendChild(value);
    el.appendChild(step(1));
    paints.push(function () {
      var text = cardWords.figure(n.key, now.values);
      value.className = 'pd-card-value' + cardWords.figureClass(String(c.defaultValue === undefined ? '' : c.defaultValue), text);
      value.title = text;
      say(value, text);
    });
    return el;
  };

  var root = make('section');
  root.setAttribute('aria-label', g.name);
  root.setAttribute('data-testid', 'live-block');
  root.setAttribute('data-graphic', g.name);
  var row = make('div', 'pd-card-row');
  var main = make('div', 'pd-card-main');
  var name = make('span', 'pd-live-name', g.name);
  name.title = g.name;
  name.setAttribute('data-testid', 'live-block-name');
  main.appendChild(name);
  var cueEl = make('span', 'pd-card-cue');
  if (card.namesCue) main.appendChild(cueEl);
  var state = make('span', 'pd-card-state');
  state.setAttribute('data-testid', 'live-card-state');
  main.appendChild(state);
  card.plays.forEach(function (p) {
    var cue = cueById(p.cue);
    if (!cue) return;
    var b = make('button', 'pd-card-play', 'Play');
    b.type = 'button';
    if (p.name) { b.appendChild(document.createTextNode(' ')); b.appendChild(make('span', '', p.name)); }
    b.setAttribute('data-testid', 'live-block-play');
    b.setAttribute('data-cue', cue.id);
    marksTake(b, cue);
    b.onclick = function () { if (!playHeld(cue)) takeTo('program', cue, '\\u27F3 Play now: '); };
    paints.push(function () { var why = playHeld(cue); b.disabled = !!why; b.title = why || p.name || ''; });
    main.appendChild(b);
  });
  if (card.noPlay) main.appendChild(make('span', 'pd-card-caption', 'No cue to play here'));
  var out = make('button', 'pd-card-out', 'Out');
  out.type = 'button';
  out.setAttribute('data-testid', 'live-block-out');
  // Whatever of the graphic is up, and with no cue known too.
  out.onclick = function () { holds.end(); if (!outHeld(g.name)) send(outRows([g.name], 'program'), '\\u25A0 Out: ' + g.name); };
  paints.push(function () { out.disabled = outHeld(g.name); out.title = out.disabled ? g.name + ' is not on air' : 'Take ' + g.name + ' off air'; });
  main.appendChild(out);
  row.appendChild(main);

  var body = make('div', 'pd-card-body');
  if (card.teams.length) {
    var teams = make('div', 'pd-card-teams' + (card.cells ? ' cells' : card.columns ? ' columns' : ''));
    if (card.columns) {
      teams.style.gridTemplateColumns = 'var(--name) repeat(' + card.columns.length + ', max-content)';
      if (card.bare < card.columns.length) {
        var heads = make('div', 'pd-card-headings');
        var gap = make('span');
        gap.style.gridColumn = 'span ' + (card.bare + 1);
        heads.appendChild(gap);
        card.columns.slice(card.bare).forEach(function (c) {
          var h = make('span', 'pd-card-caption', c || '');
          h.setAttribute('aria-hidden', 'true');
          heads.appendChild(h);
        });
        teams.appendChild(heads);
      }
    }
    card.teams.forEach(function (t, i) {
      var line = make('div', 'pd-card-team');
      line.setAttribute('role', 'group');
      line.setAttribute('data-testid', 'live-card-team');
      var who = make('bdi', 'pd-card-team-name');
      var start = make('span');
      var end = make('span', 'end');
      who.appendChild(start);
      who.appendChild(end);
      line.appendChild(who);
      paints.push(function () {
        line.setAttribute('aria-label', now.names[i]);
        who.title = now.names[i];
        say(start, now.parts[i].start);
        say(end, now.parts[i].end);
        end.style.display = now.parts[i].end ? '' : 'none';
      });
      t.numbers.forEach(function (n) { line.appendChild(figure(n, i)); });
      t.sections.forEach(function (s) { line.appendChild(section(s)); });
      teams.appendChild(line);
    });
    body.appendChild(teams);
  }
  if (card.lifted.length + card.sections.length + card.numbers.length + card.more.length) {
    var rest = make('div', 'pd-card-rest' + (card.beside ? ' beside' : ''));
    if (card.lifted.length) {
      var lifted = make('span', 'pd-card-section');
      lifted.setAttribute('data-testid', 'cue-actions-pinned');
      lifted.appendChild(into(make('span', 'pd-card-buttons'), card.lifted));
      rest.appendChild(lifted);
    }
    card.sections.forEach(function (s) { rest.appendChild(section(s)); });
    card.numbers.forEach(function (n) { rest.appendChild(figure(n)); });
    // Hidden by the production, never gone: this page is what a show falls back to.
    if (card.more.length) {
      var more = make('details', 'pd-actions-more');
      more.setAttribute('data-testid', 'cue-actions-more');
      more.appendChild(make('summary', '', 'More (' + card.more.length + ')'));
      more.appendChild(into(make('div', 'pd-card-section'), card.more));
      rest.appendChild(more);
    }
    body.appendChild(rest);
  }
  row.appendChild(body);
  root.appendChild(row);

  // What the names and figures are read from: on air what the next press counts from, off air what a Take of
  // the one cue that is meant would send, and nothing while neither is known.
  var values = function () {
    var up = isUp(g.name);
    var cue = up ? upCue(g.name) : bootLog ? null : cueById(card.meant);
    if (!cue && !up) return null;
    var staged = up ? null : cueValues(cue);
    var last = airedVals[g.name] || {};
    var out = {};
    card.reads.forEach(function (key) {
      var value = staged ? staged[key] : cue ? airBase(cue, key) : has(last, key) ? last[key] : undefined;
      if (value === undefined || value === null) return;
      out[key] = clockOn(g, key) ? clockPlain(plainValue(g.name, key, String(value))) : String(value);
    });
    return out;
  };
  return { el: root, paint: function () {
    now.values = values();
    now.names = cardWords.teamNames(card.teams, now.values);
    now.parts = cardWords.nameParts(now.names);
    var up = isUp(g.name);
    var sel = cueById(selectedId);
    var said = airWords(g.name)[0];
    root.className = 'pd-card ' + card.shape + (card.many ? ' many' : '') + (up ? ' live' : '') + (relayDown || relayGone ? ' unheard' : '') + (sel && sel.graphic === g.name ? ' selected' : '');
    say(state, said);
    state.title = said;
    var shown = up ? upCue(g.name) : cueById(card.meant);
    say(cueEl, shown ? shown.label : '');
    cueEl.title = cueEl.textContent;
    paints.forEach(function (paint) { paint(); });
  } };
}
var OTHER_CUE = 'This page does not know which cue is on air.';
function buildStack() {
  var host = document.getElementById('live-stack');
  (PAYLOAD.cards || []).forEach(function (card) {
    var reads = card.numbers.map(function (n) { return n.key; });
    card.teams.forEach(function (t) { reads.push(t.nameField); t.numbers.forEach(function (n) { reads.push(n.key); }); });
    card.reads = reads;
    // One card that fails never stops the page.
    try {
      var made = buildCard(card);
      if (!made) return;
      host.appendChild(made.el);
      cards.push(made);
    } catch (e) { console.error(e); }
  });
}
`;
