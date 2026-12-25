// THE ONE PAINT RUNTIME for behaviour on imported artwork (docs/SVG_BEHAVIOUR_PLAN.md §6a).
//
// Emitted ES5, once, into every imported template that carries a NOACG_BEHAVIOUR table
// (blocks/behaviourData.ts), in design-owned JS outside the marked ANIMATION region - the same
// posture as the growth runtime and the shared clock engine. It does four things and nothing
// recipe-specific:
//
//   1. noacgRepaint() reads the machine's pointers and every field the table names, asks each
//      field's KIND for its facts and derivations, evaluates every paint rule, and applies the
//      result: looks by class, gauges by a scale measured at rest, readouts by text.
//   2. The FIELD-KIND LIBRARY - `row-pick`, `row-set`, `select`, `number`, `rank`, `counter`, `share`,
//      `list`, `puzzle`, `fraction`, `clock`, `vote-status` - each a small function from a holder's text
//      to facts and derived values. This is the one place a comparison lives, and it is not
//      authorable: a recipe names a fact, never a test.
//   3. Three DRIVERS, because five behaviours needed all three: a state entry (every recipe
//      state's timeline calls noacgRepaint), a data write (update() calls noacgRepaintData) and
//      the clock's own tick (clockPainted calls noacgRepaintTick).
//   4. Measurement AT REST for gauges - measure once, remember, never re-read a pose an earlier
//      pass moved (the lesson the vote board's bars and the growth runtime both paid for).
//   5. The DEFAULT TREATMENTS for undrawn moments (the ratified moment ladder's rung 1): one
//      neutral platform look per kind of moment, built on first need from the row's own
//      geometry, replaced per moment by the designer's layer wherever one is bound.
//   6. PLACES - rows that trade places (a standings table): each row's slot measured once at
//      rest, and a row's layers moved by the distance between its own slot and the one its
//      ranking gives it, by a transform ATTRIBUTE in front of whatever the designer wrote.
//
// A recipe adds no JS. If a new behaviour needs a line here, it is a missing field kind.
//
// CLASSES, NEVER INLINE STYLES, for a look: a snap clears inline styles but never classes, so a
// look painted inline would vanish on recovery while the machine still held it (the trap
// quiz/shared.ts documents, paid for once).

import { motionSpeedJs } from '../shared/base';
import { BEHAVIOUR_ROLE_ATTR, serializeBehaviourData, type BehaviourData } from '../../blocks/behaviourData';
import { BAR_GROW, BAR_STAGGER } from '../poll/pollMotion';
import { PREFIX } from './shared';
import { readsJs } from './behaviourReads';

/** The class every drawn LOOK carries - hidden, waiting for its rule. One pair for every recipe
 *  from now on; the per-behaviour pairs of the module era live only in files already exported. */
export const LOOK_CLASS = `${PREFIX}-look`;
/** Added beside LOOK_CLASS while the look is showing. */
export const LOOK_ON_CLASS = `${PREFIX}-on`;

/** The two rules that make a drawn layer a look. `inline` rather than `block`: these are SVG
 *  elements, and inline is the initial value SVG content is laid out with. */
export const lookCss = `/* ── Drawn looks (the behaviour) ──
   Each layer below is artwork the DESIGNER drew for one moment - a pick, a lock, a verdict, a
   flash, a badge. NoaCG only decides when each is visible, by the rules in NOACG_BEHAVIOUR in
   template.js; nothing here is redrawn or generated. Delete the first rule to see every look
   at once. */
.${LOOK_CLASS} {
  display: none;                   /* drawn, and waiting for its rule */
}
.${LOOK_CLASS}.${LOOK_ON_CLASS} {
  display: inline;                 /* SVG content lays out inline - never block */
  visibility: visible;             /* beats the exporter's own hiding class (two classes win) */
}`;

/** THE UPGRADE GATE for the table: true when the template carries this runtime. A table must
 *  never be written under a template that lacks it (the frozen-interpreter pairing rule,
 *  docs/STATE_MACHINE_SCHEMA.md §5); the validator refuses the pair. */
export function hasBehaviourRuntime(js: string): boolean {
  return /function noacgRepaint\(/.test(js);
}

const DATA_HEADER = `// ── The behaviour binding, as DATA ──────────────────────────────────────────
// Which layer plays which ROLE is stamped on the artwork itself (data-noacg-role="…"); this
// table says what each role means: "fields" is the fN each role compiled to, "kinds" is what
// the runtime treats a field as (a row pick, a share of a vote, a clock), and "paint" is the
// rules - a LOOK shows while any of its rules holds (any of the listed states, and all of the
// listed field facts), a GAUGE is scaled by the value a field derives, a WRITE prints one, and
// a PLACE moves a row's layers into the slot another row was drawn in.
// Edit a rule and press Update. The runtime below reads this and nothing else.`;

/** The table, emitted. */
export function behaviourDataJs(data: BehaviourData): string {
  return `${DATA_HEADER}
var NOACG_BEHAVIOUR = ${serializeBehaviourData(data)};
`;
}

/** The clock kind's whole, the length its bar measures the time left against. With the clock
 *  aboard it is the engine's adjusted total, so +1 min / -1 min move the bar as they move the
 *  catalog clocks' (#3518); `clockSeconds()` stays the fallback for an engine that predates it.
 *  Without the clock the kind is never read, and the line keeps the bytes every saved import
 *  without a countdown was built with. */
function clockTotalJs(withClock: boolean): string {
  return withClock
    ? `function () { return typeof clockTotalSeconds === 'function' ? clockTotalSeconds() : typeof clockSeconds === 'function' ? clockSeconds() : 0; }`
    : `function () { return typeof clockSeconds === 'function' ? clockSeconds() : 0; }`;
}

/**
 * The runtime. `withClock` emits the clock's own paint hook, so a tick repaints; only a design
 * whose table names a clock kind asks for it (a second definition would shadow a catalog one).
 * `withGrowth` emits the second fit a growing design needs when its row plates come or go.
 */
export function behaviourRuntimeJs(withClock: boolean, withAwards = false, withShowing = false, withRing = false, withGrowth = false): string {
  return `
// ── The behaviour runtime ───────────────────────────────────────────────────
// Reads NOACG_BEHAVIOUR (above) and the machine's state, and paints YOUR drawings: a look is
// shown or hidden by class, a gauge is scaled from the length you drew it at, a readout is
// written. Nothing here is specific to a quiz, a score board or a vote - the table is.

// Every word of the table this runtime reads, so a later build can tell what a saved graphic
// understands before it lets a rule depend on it (importedDesign/behaviourReads.ts). Generated:
// edit the table above, never this line.
${readsJs(withClock, withRing)}

${motionSpeedJs}

// What the runtime remembers between repaints: measured gauge lengths (at rest, once), each
// number field's last value and which one rose most recently, where each row's slot was drawn
// (at rest, once) and every layer a place rule has moved. A path gauge keeps its drawn points
// on the element itself (noacgGaugeShape).
var noacgBehaviourMemory = { gauges: {}, numbers: {}, rose: {}, defaults: {}, slots: {}, places: [] };

// noacgRoleEls(role, key): every layer stamped with this role token.
function noacgRoleToken(role, key) {
  return key ? role + '/' + key : role;
}
function noacgRoleEls(role, key) {
  var token = noacgRoleToken(role, key).replace(/"/g, '');
  return document.querySelectorAll('[${BEHAVIOUR_ROLE_ATTR}~="' + token + '"]');
}

// noacgFieldText(id): a field's value as text. Through svgFitValue where the fit ladder is
// present, because a wrapped block holds its value one tspan per line.
function noacgFieldText(id) {
  var el = document.getElementById(id);
  if (!el) return '';
  var text = typeof svgFitValue === 'function' ? svgFitValue(el) : el.textContent;
  return String(text === null || text === undefined ? '' : text);
}

function noacgRowsOf(name) {
  return (NOACG_BEHAVIOUR.rows && NOACG_BEHAVIOUR.rows[name]) || [];
}

function noacgKindOf(fieldId) {
  return (NOACG_BEHAVIOUR.kinds && NOACG_BEHAVIOUR.kinds[fieldId]) || { kind: 'text' };
}

// noacgFieldFor(head, rowKey): the fN a token's head names - a field ROLE from the table's own
// map (this row's entry for a per-row role, which is how "this row's score" is said), or an fN
// written out. Null when the table knows no such role.
function noacgFieldFor(head, rowKey) {
  var mapped = NOACG_BEHAVIOUR.fields && NOACG_BEHAVIOUR.fields[head];
  if (typeof mapped === 'string') return mapped;
  if (mapped && typeof mapped === 'object') return rowKey && mapped[rowKey] ? mapped[rowKey] : null;
  return /^f\\d+$/.test(head) ? head : null;
}

// ── The field kinds ─────────────────────────────────────────────────────────
// Each kind answers two questions about one field: fact(name, rowKey) - does this named truth
// hold (for this row) - and derive(name, rowKey) - a value the field derives. The comparisons
// live here and nowhere else.

var noacgKinds = {};

// text: what the operator typed. "filled" holds while it has text other than spaces: a quiz row
// is in use while its answer does (svg-template-library TL5), so a board plays fewer answers.
noacgKinds.text = {
  fact: function (id, spec, name) {
    if (name === 'filled') return noacgFieldText(id).trim() !== '';
    return false;
  },
  derive: function (id, spec, name) { return name === 'text' ? noacgFieldText(id) : null; }
};

// lines: a box of lines read as one run (svg-template-library TL6, a crawl). "joined" is every
// non-empty line, trimmed and in order, with a spaced bullet between them: what a ticker or a
// credits crawl travels.
var NOACG_CRAWL_SEP = '\\u00a0\\u00a0\\u2022\\u00a0\\u00a0';
noacgKinds.lines = {
  fact: function () { return false; },
  derive: function (id, spec, name) {
    if (name === 'joined') {
      var lines = noacgFieldText(id).split('\\n'), out = [];
      for (var i = 0; i < lines.length; i++) if (lines[i].trim() !== '') out.push(lines[i].trim());
      return out.join(NOACG_CRAWL_SEP);
    }
    return name === 'text' ? noacgFieldText(id) : null;
  }
};

// select: a dropdown. The one fact is "is:<value>".
noacgKinds.select = {
  fact: function (id, spec, name) {
    if (name.indexOf('is:') !== 0) return false;
    return noacgFieldText(id).trim().toLowerCase() === name.slice(3).toLowerCase();
  },
  derive: noacgKinds.text.derive
};

// row-pick: a dropdown over a row set's keys. "picked" holds on the row the value names;
// "unpicked" on every OTHER row the value could have named - never on any row when nothing
// is picked, so an empty key reveals no verdict rather than marking every row wrong. "before"
// and "after" are the ORDER facts: this row comes before the picked one in row order (a guest
// who has already been on), or after it (one still to come). A start row (a choice that starts
// on an option, svg-template-library TL5) is what a value naming no row means: such a choice is
// never empty, even under a cue saved before it had a start. Where spec.inUse names a per-row role
// (a quiz drawing its answer rows, svg-template-library TL5), a row is IN USE while its field of
// that role holds text: a value naming a row not in use names nothing, and no fact holds on a row
// not in use, so neither a pick nor a verdict ever lights one.
function noacgRowInUse(spec, key) {
  if (!spec.inUse) return true;
  var field = noacgFieldFor(spec.inUse, key);
  return !!field && noacgFieldText(field).trim() !== '';
}
noacgKinds['row-pick'] = {
  fact: function (id, spec, name, rowKey) {
    var value = noacgFieldText(id).trim().toUpperCase();
    var keys = noacgRowsOf(spec.rows);
    if (spec.start && keys.indexOf(value) === -1) value = String(spec.start).toUpperCase();
    var named = value !== '' && keys.indexOf(value) !== -1 && noacgRowInUse(spec, value) && noacgRowInUse(spec, rowKey);
    if (name === 'picked') return named && value === rowKey;
    if (name === 'unpicked') return named && value !== rowKey;
    if (name === 'before') return named && keys.indexOf(rowKey) < keys.indexOf(value);
    if (name === 'after') return named && keys.indexOf(rowKey) > keys.indexOf(value);
    return false;
  },
  derive: noacgKinds.text.derive
};

// noacgDecimal(text, mark): the figure in a text with one such mark before a digit, after a digit or
// at the start, and one or two digits behind it: "2.5 pts.", "2,5", "1,250.50", ".5". NaN for anything
// else, so a mark before three digits still groups thousands. src/control/adjustedValue.ts reads a
// comma so too.
function noacgDecimal(text, mark) {
  var parts = String(text).split(mark === ',' ? /,(?=\\d)/ : /\\.(?=\\d)/);
  var part = parts.length === 2 && /(\\d|^\\s*[+-]?)$/.test(parts[0]) && /^\\d{1,2}(?!\\d)/.exec(parts[1]);
  return part ? parseFloat(parts[0].replace(/[^0-9-]/g, '') + '.' + part[0]) : NaN;
}
// noacgFigure(text): the figure in a list line, a standing or a progress readout: a point is
// always the decimal mark, a comma only where noacgDecimal takes it for one.
function noacgFigure(text) {
  var part = noacgDecimal(text, ',');
  return isNaN(part) ? parseFloat(String(text).replace(/[^0-9.\\-]/g, '')) : part;
}

// counter: a figure with a floor and a ceiling (a strike count, a page). Facts: "reached:N" once
// the figure is N or more - the third strike's X lights on the third press and stays lit -
// "is:N" at exactly N, "at-min" and "at-max" at the bounds, "zero" at 0. The bounds are what the
// machine greys the buttons by; here they only clamp what is painted, so a figure a controller
// wrote past the ceiling paints the ceiling rather than nothing.
noacgKinds.counter = {
  value: function (id, spec) {
    var n = noacgNumberOf(id);
    var min = spec.min !== undefined ? parseInt(spec.min, 10) : 0;
    var max = spec.max !== undefined ? parseInt(spec.max, 10) : NaN;
    if (!isNaN(min) && n < min) n = min;
    if (!isNaN(max) && n > max) n = max;
    return n;
  },
  fact: function (id, spec, name) {
    var n = this.value(id, spec);
    if (name.indexOf('reached:') === 0) return n >= parseInt(name.slice(8), 10);
    if (name.indexOf('is:') === 0) return n === parseInt(name.slice(3), 10);
    if (name === 'at-min') return spec.min !== undefined && n <= parseInt(spec.min, 10);
    if (name === 'at-max') return spec.max !== undefined && n >= parseInt(spec.max, 10);
    if (name === 'zero') return n === 0;
    return false;
  },
  derive: function (id, spec, name) {
    if (name === 'value') return this.value(id, spec);
    return name === 'text' ? String(this.value(id, spec)) : null;
  }
};

// list: one line per row, "Label | figure" or just the label (the share kind's wire without the
// arithmetic of shares). Derives each row's label, its figure and its line; the fact "listed"
// holds on a row the list has a line for. "total" adds up the figures of the rows whose
// companion field - the per-row role spec.when names, a survey's "revealed" switch - reads
// on, so a board's round total is the sum of what is showing and nothing the operator types.
//
// A list read AGAINST a figure (spec.of names its role: a milestone track's tiers against Current,
// svg-template-library TL5): "reached" holds on a listed row whose line has a readable figure that
// the figure has met, and "span" derives how far the figure has gone from the nearest earlier row
// with a readable figure (0 before the first) to this row's, 0..1, so segments drawn end to end
// run the line from node to node. A line with no readable figure is never reached and spans
// nothing. "amount" is what was typed after the bar sign, as typed ("$15,000").
function noacgListRows(id) {
  var out = [];
  var lines = noacgFieldText(id).split('\\n');
  for (var i = 0; i < lines.length; i++) {
    var raw = lines[i].trim();
    if (raw === '') continue;
    var at = raw.lastIndexOf('|');
    var label = at === -1 ? raw : raw.slice(0, at).trim();
    var figure = at === -1 ? NaN : noacgFigure(raw.slice(at + 1));
    out.push({ label: label, figure: isNaN(figure) ? 0 : figure, known: !isNaN(figure), amount: at === -1 ? '' : raw.slice(at + 1).trim(), line: raw });
  }
  return out;
}
function noacgListAgainst(spec) {
  var against = spec.of ? noacgFieldFor(spec.of, null) : null;
  return against ? noacgFigure(noacgFieldText(against)) : NaN;
}
function noacgListSpan(rows, at, value) {
  if (!rows[at] || !rows[at].known || isNaN(value)) return 0;
  var from = 0;
  for (var i = at - 1; i >= 0; i--) if (rows[i].known) { from = rows[i].figure; break; }
  var to = rows[at].figure;
  if (!(to > from)) return value >= to ? 1 : 0;
  var share = (value - from) / (to - from);
  return share < 0 ? 0 : share > 1 ? 1 : share;
}
noacgKinds.list = {
  fact: function (id, spec, name, rowKey) {
    var at = noacgRowsOf(spec.rows).indexOf(rowKey);
    if (name === 'listed') return at !== -1 && at < noacgListRows(id).length;
    var row = at === -1 ? null : noacgListRows(id)[at];
    if (name === 'reached') {
      var value = noacgListAgainst(spec);
      return !!row && row.known && !isNaN(value) && value >= row.figure;
    }
    // A row whose line has a label, or text after the bar sign: a readout of either shows only
    // then, since a readout with nothing to write would keep what it showed before.
    if (name === 'has-label') return !!row && row.label !== '';
    if (name === 'has-amount') return !!row && row.amount !== '';
    return false;
  },
  derive: function (id, spec, name, rowKey) {
    var rows = noacgListRows(id);
    var keys = noacgRowsOf(spec.rows);
    if (name === 'total') {
      var sum = 0;
      for (var i = 0; i < rows.length && i < keys.length; i++) {
        var gate = spec.when ? noacgFieldFor(spec.when, keys[i]) : null;
        if (!spec.when || (gate && noacgFieldText(gate).trim().toLowerCase() === 'on')) sum += rows[i].figure;
      }
      return String(parseFloat(sum.toFixed(6)));   // 10.1 and 20.2 are 30.3
    }
    var row = keys.indexOf(rowKey) === -1 ? null : rows[keys.indexOf(rowKey)];
    if (name === 'label') return row ? row.label : '';
    if (name === 'figure') return row ? String(row.figure) : '';
    if (name === 'amount') return row ? row.amount : '';
    if (name === 'line') return row ? row.line : '';
    if (name === 'span') return keys.indexOf(rowKey) === -1 ? 0 : noacgListSpan(rows, keys.indexOf(rowKey), noacgListAgainst(spec));
    return name === 'text' ? noacgFieldText(id) : null;
  },
  report: function (id, spec) {
    if (typeof svgFitOver === 'undefined') return;
    svgFitOver[id] = noacgListRows(id).length > noacgRowsOf(spec.rows).length;
  }
};

// row-set: a list whose LINES ARE ROW KEYS, in the order they were added (a bingo caller's
// called numbers, a checklist, the nominees revealed so far). Membership, not position: "listed"
// holds on a row whose key is on the list, "unlisted" on one whose key is not, and "last" on the
// row named by the newest line - the number just called. The two facts about the WHOLE list,
// asked without a row, are "any" (something has been called) and "none". Derives "count" (how
// many rows are listed), "last" (that key, or '') and "key" (the row's own key, for a numeral
// drawn per row). A line that names no row is ignored rather than counted.
function noacgRowSetKeys(id, spec) {
  var keys = noacgRowsOf(spec.rows);
  var out = [];
  var lines = noacgFieldText(id).split('\\n');
  for (var i = 0; i < lines.length; i++) {
    var key = lines[i].trim().toUpperCase();
    if (key !== '' && keys.indexOf(key) !== -1 && out.indexOf(key) === -1) out.push(key);
  }
  return out;
}
noacgKinds['row-set'] = {
  fact: function (id, spec, name, rowKey) {
    var listed = noacgRowSetKeys(id, spec);
    if (name === 'listed') return listed.indexOf(rowKey) !== -1;
    if (name === 'unlisted') return noacgRowsOf(spec.rows).indexOf(rowKey) !== -1 && listed.indexOf(rowKey) === -1;
    if (name === 'last') return listed.length > 0 && listed[listed.length - 1] === rowKey;
    if (name === 'any') return listed.length > 0;
    if (name === 'none') return listed.length === 0;
    return false;
  },
  derive: function (id, spec, name, rowKey) {
    var listed = noacgRowSetKeys(id, spec);
    if (name === 'count') return String(listed.length);
    if (name === 'last') return listed.length > 0 ? listed[listed.length - 1] : '';
    if (name === 'key') return rowKey || '';
    return name === 'text' ? noacgFieldText(id) : null;
  }
};

// word-counts: a word cloud's "word | count" lines, most first, one per slot (svg-template-library
// TL6). "listed" holds on a slot the list has a line for; derives each slot's "label" and its
// "weight", the square root of (count - least) / (most - least) read over the lines that fill a
// slot (1 when they are all equal; a line with no readable count counts 1), the built-in word
// cloud's scale. Lines past the last slot are left out without a report: staging writes up to
// thirty words whatever a design draws, as the built-in drops the least-sent that do not fit.
function noacgWordRows(id, spec) {
  var keys = noacgRowsOf(spec.rows), out = [];
  var lines = noacgFieldText(id).split('\\n');
  for (var i = 0; i < lines.length && out.length < keys.length; i++) {
    var raw = lines[i].trim();
    if (raw === '') continue;
    var at = raw.lastIndexOf('|');
    var count = at === -1 ? NaN : noacgFigure(raw.slice(at + 1));
    var label = at === -1 ? raw : raw.slice(0, at).trim();
    if (label === '') continue;                          // a count with no word is no word
    out.push({ label: label, count: count > 0 ? count : 1 });
  }
  return out;
}
noacgKinds['word-counts'] = {
  fact: function (id, spec, name, rowKey) {
    var at = noacgRowsOf(spec.rows).indexOf(rowKey);
    if (name === 'listed') return at !== -1 && at < noacgWordRows(id, spec).length;
    return false;
  },
  derive: function (id, spec, name, rowKey) {
    var rows = noacgWordRows(id, spec);
    var at = noacgRowsOf(spec.rows).indexOf(rowKey);
    var row = at === -1 ? null : rows[at];
    if (name === 'label') return row ? row.label : '';
    if (name === 'weight') {
      if (!row) return 0;
      var most = -Infinity, least = Infinity;
      for (var i = 0; i < rows.length; i++) { if (rows[i].count > most) most = rows[i].count; if (rows[i].count < least) least = rows[i].count; }
      return most === least ? 1 : Math.sqrt((row.count - least) / (most - least));
    }
    return name === 'text' ? noacgFieldText(id) : null;
  }
};

// speaking: one side's clock of a speaking timer (svg-template-library TL6), run by the built-in
// debate engine emitted beside this runtime (spec.side "a" or "b"). "expired" holds while that
// side has run out of time, as the engine says it; the engine repaints when that changes.
noacgKinds.speaking = {
  fact: function (id, spec, name) {
    if (name === 'expired') return typeof debateExpired !== 'undefined' && !!debateExpired[spec.side === 'b' ? 'b' : 'a'];
    return false;
  },
  derive: noacgKinds.text.derive
};

// puzzle: a phrase laid over tiles, one character per row in row order, with the letters the
// operator has revealed in a companion field (spec.revealed). Derives each tile's "letter";
// facts per tile: "used" where the phrase has a character other than a space, "shown" where that
// character is revealed (or is not a letter at all - punctuation is never hidden), "hidden" for
// a letter still to come.
noacgKinds.puzzle = {
  charAt: function (id, spec, rowKey) {
    var at = noacgRowsOf(spec.rows).indexOf(rowKey);
    var phrase = noacgFieldText(id).toUpperCase();
    return at === -1 || at >= phrase.length ? ' ' : phrase.charAt(at);
  },
  fact: function (id, spec, name, rowKey) {
    var ch = this.charAt(id, spec, rowKey);
    var used = ch !== ' ';
    if (name === 'used') return used;
    var letter = /[A-Z\\u00C0-\\u024F]/.test(ch);
    var revealed = spec.revealed ? noacgFieldText(spec.revealed).toUpperCase().indexOf(ch) !== -1 : false;
    if (name === 'shown') return used && (!letter || revealed);
    if (name === 'hidden') return used && letter && !revealed;
    return false;
  },
  derive: function (id, spec, name, rowKey) {
    if (name === 'letter') { var ch = this.charAt(id, spec, rowKey); return ch === ' ' ? '' : ch; }
    return name === 'text' ? noacgFieldText(id) : null;
  }
};

// number: a figure. "moved" holds on the field that ROSE most recently within its group (a
// score board's rows) - latched until another rises, so a repaint that changes nothing keeps the
// flash where it was; "zero" holds at 0.
function noacgNumberOf(id) {
  var text = noacgFieldText(id);
  var part = noacgDecimal(text, '.');
  if (isNaN(part)) part = noacgDecimal(text, ',');
  return isNaN(part) ? parseInt(text.replace(/[^0-9-]/g, ''), 10) || 0 : part;
}
noacgKinds.number = {
  fact: function (id, spec, name) {
    if (name === 'moved') return noacgBehaviourMemory.rose[spec.group || id] === id;
    if (name === 'zero') return noacgNumberOf(id) === 0;
    return false;
  },
  derive: function (id, spec, name) { return name === 'text' ? noacgFieldText(id) : name === 'value' ? noacgNumberOf(id) : null; }
};

// noacgRememberNumbers(): compare every number field against its last value and latch the one
// that rose, then remember them all. Runs at the START of every repaint, so a payload that rode
// an event has already landed when the flash rule asks which row it was.
function noacgRememberNumbers() {
  var kinds = NOACG_BEHAVIOUR.kinds || {};
  for (var id in kinds) {
    if (!Object.prototype.hasOwnProperty.call(kinds, id) || kinds[id].kind !== 'number') continue;
    var now = noacgNumberOf(id);
    var last = noacgBehaviourMemory.numbers[id];
    if (last !== undefined && now > last${withAwards ? ' && !noacgHasAwards()' : ''}) noacgBehaviourMemory.rose[kinds[id].group || id] = id;
    noacgBehaviourMemory.numbers[id] = now;
  }
}

// rank: one row's figure in a STANDINGS - the spec.role field of every row in the set spec.rows,
// best first: the HIGHEST figure, or the lowest when spec.order is "asc" (a time, a golf score).
// A tie keeps the rows in the order they were drawn, and a row with no figure sorts last, so the
// same figures always give the same table - in the editor, in an export and after a snap.
// Derives "slot" (the key of the row whose drawn slot this row now occupies - what a place rule
// moves it by), "place" (this row's own place) and "slot-place" (the place of whoever now sits in
// THIS row's slot - what a position number drawn in that slot says). Places share on a tie:
// 1, 2, 2, 4.
function noacgRankOrder(spec) {
  var keys = noacgRowsOf(spec.rows);
  var asc = spec.order === 'asc';
  var rows = [];
  for (var i = 0; i < keys.length; i++) {
    var id = noacgFieldFor(spec.role, keys[i]);
    var n = id ? noacgFigure(noacgFieldText(id)) : NaN;
    rows.push({ key: keys[i], at: i, value: n, none: isNaN(n) });
  }
  var sorted = rows.slice().sort(function (a, b) {
    if (a.none !== b.none) return a.none ? 1 : -1;
    if (!a.none && a.value !== b.value) return asc ? a.value - b.value : b.value - a.value;
    return a.at - b.at;
  });
  return { keys: keys, rows: rows, sorted: sorted, asc: asc };
}
function noacgRankPlace(order, row) {
  if (!row || row.none) return '';
  var better = 0;
  for (var i = 0; i < order.rows.length; i++) {
    var other = order.rows[i];
    if (!other.none && (order.asc ? other.value < row.value : other.value > row.value)) better++;
  }
  return String(better + 1);
}
noacgKinds.rank = {
  fact: function () { return false; },
  derive: function (id, spec, name, rowKey) {
    var order = noacgRankOrder(spec);
    var own = order.keys.indexOf(rowKey);
    if (name === 'slot') {
      for (var i = 0; i < order.sorted.length; i++) if (order.sorted[i].key === rowKey) return order.keys[i];
      return rowKey || '';
    }
    if (name === 'place') return own === -1 ? '' : noacgRankPlace(order, order.rows[own]);
    if (name === 'slot-place') return own === -1 ? '' : noacgRankPlace(order, order.sorted[own]);
    return name === 'text' ? noacgFieldText(id) : null;
  }
};

// noacgBlank: what a derivation answers for a readout that must read EMPTY, as opposed to ''
// (nothing to say, so the drawn word stays). Only the paint loop's write compares it.
var noacgBlank = { blank: true };

// share: a "Label | count" list, one line per row (the vote's wire). Facts: "leader" on the row
// with the most votes - never on a tie, because a projected winner picked from two equal rows is
// untrue - and "listed" on a row the list has a line for. Derives each row's label, its share of
// the whole (0..1) and that share as a percentage; and REPORTS a list longer than the rows the
// designer drew through the fit ladder's own too-long channel, so the operator hears about a
// round the board cannot hold before the take.
function noacgShareRows(id) {
  var out = [];
  var lines = noacgFieldText(id).split('\\n');
  for (var i = 0; i < lines.length; i++) {
    var raw = lines[i].trim();
    if (raw === '') continue;
    var at = raw.lastIndexOf('|');
    var label = at === -1 ? raw : raw.slice(0, at).trim();
    var count = at === -1 ? 0 : noacgFigure(raw.slice(at + 1));
    out.push({ label: label, count: isNaN(count) ? 0 : Math.max(0, count) });
  }
  return out;
}
function noacgShareLeader(rows) {
  var best = -1, at = -1, tied = false;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].count > best) { best = rows[i].count; at = i; tied = false; }
    else if (rows[i].count === best) tied = true;
  }
  return at === -1 || tied || best <= 0 ? -1 : at;
}
function noacgPercentText(percent) {
  var rounded = Math.round(percent * 10) / 10;
  return (rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)) + '%';
}
noacgKinds.share = {
  fact: function (id, spec, name, rowKey) {
    var rows = noacgShareRows(id);
    var keys = noacgRowsOf(spec.rows);
    var at = keys.indexOf(rowKey);
    if (name === 'listed') return at !== -1 && at < rows.length;
    if (name === 'leader') {
      var lead = noacgShareLeader(rows);
      // The winner may be a row this board never drew; there is no honest mark for that.
      return lead !== -1 && lead < keys.length && lead === at;
    }
    return false;
  },
  derive: function (id, spec, name, rowKey) {
    var rows = noacgShareRows(id);
    var keys = noacgRowsOf(spec.rows);
    var at = keys.indexOf(rowKey);
    var total = 0;
    for (var i = 0; i < rows.length; i++) total += rows[i].count;
    var row = at === -1 ? null : rows[at];
    var share = row && total > 0 ? row.count / total : 0;
    // A drawn row the round no longer lists is BLANKED, never left on its last round's word: a
    // results board must not name an option that is not in the round (#2702). An empty round
    // still says nothing, so the board the designer filled in stays as drawn.
    if (name === 'label') return row ? row.label : at !== -1 && rows.length > 0 ? noacgBlank : '';
    if (name === 'share') return share;
    if (name === 'percent') return noacgPercentText(share * 100);
    // The row's own count, as a figure (svg-template-library TL5, the owner's ruling A on #2678).
    // A drawn row the round does not list reads 0, as its share does, never the last round's.
    if (name === 'count') return row ? String(row.count) : '0';
    return null;
  },
  report: function (id, spec) {
    if (typeof svgFitOver === 'undefined') return;
    svgFitOver[id] = noacgShareRows(id).length > noacgRowsOf(spec.rows).length;
  }
};

// fraction: a figure against a TOTAL held in a companion field (a meter's current over its
// target). Derives "fraction" (0..1, clamped) and "percent" (as text); the facts are "full" at
// or past the target and "empty" at zero.
noacgKinds.fraction = {
  value: function (id, spec) {
    var current = noacgFigure(noacgFieldText(id));
    var total = spec.total ? noacgFigure(noacgFieldText(spec.total)) : NaN;
    if (!(total > 0) || isNaN(current)) return 0;
    var share = current / total;
    return share < 0 ? 0 : share > 1 ? 1 : share;
  },
  fact: function (id, spec, name) {
    var share = this.value(id, spec);
    if (name === 'full') return share >= 1;
    if (name === 'empty') return share <= 0;
    return false;
  },
  derive: function (id, spec, name) {
    if (name === 'fraction') return this.value(id, spec);
    if (name === 'percent') return noacgPercentText(this.value(id, spec) * 100);
    return name === 'text' ? noacgFieldText(id) : null;
  }
};

// vote-status: an "open" / "closed" token a controller writes (docs/OGRAF_STATE_IN_FIELDS.md).
// Empty means "not stated", and then - and only then - the human count line in the fallback
// field is read, so a board exported before the token existed still closes on the sentence it
// always closed on. A stated value that is neither token reads as CLOSED: a board wrongly
// inviting votes nobody counts is the worse failure.
noacgKinds['vote-status'] = {
  fact: function (id, spec, name) {
    var status = noacgFieldText(id).trim().toLowerCase();
    var closed = status !== '' ? status !== 'open' : /voting\\s+closed/i.test(spec.fallback ? noacgFieldText(spec.fallback) : '');
    if (name === 'closed') return closed;
    if (name === 'open') return !closed;
    return false;
  },
  derive: noacgKinds.text.derive
};

// clock: the shared countdown engine's own numbers (templates/shared/clock.ts). Facts: "warning"
// inside the threshold the warnAt field holds, "expired" at zero; derives "fraction", the share
// of the count still to run. Once it has run out it stays run out (owner ruling: at zero it holds
// at 0:00 until taken out): the shared runtime keeps 0:00 across an unrelated update, and only a
// NEW length un-finishes it.
noacgKinds.clock = {
  left: function () { return typeof clockSecondsLeft === 'number' ? clockSecondsLeft : 0; },
  total: ${clockTotalJs(withClock)},
  fact: function (id, spec, name) {
    var up = this.left() <= 0;
    if (name === 'expired') return up;
    if (name === 'warning') {
      var warn = spec.warnAt ? parseFloat(noacgFieldText(spec.warnAt)) : NaN;
      if (!(warn >= 0)) warn = 10;
      return !up && this.left() <= warn;
    }
    return false;
  },
  derive: function (id, spec, name) {
    if (name !== 'fraction') return null;
    var total = this.total();
    var share = total > 0 ? this.left() / total : 0;
    return share < 0 ? 0 : share > 1 ? 1 : share;
  },
  // noacgClockReset(): Reset. Stop the count and put it back to the length the operator asked
  // for, so the plate and the bar the last run left are repainted.
  reset: function () {
    if (typeof stopClock === 'function') stopClock();
    var root = document.querySelector('.${PREFIX}');
    if (root) root.classList.remove('${PREFIX}-done');
    if (typeof paintIdleClock === 'function') paintIdleClock();
  }
};
function noacgClockReset() { noacgKinds.clock.reset(); }

// ── The default treatments (docs/SVG_STATES_FROM_ARTWORK.md, ratified 2026-09-03) ────────────
// A moment the designer did not draw is painted by NoaCG rather than by nothing: one neutral
// platform look per KIND of moment, replaced per moment by the designer's own layer wherever
// one is bound. Built here, by the shipped runtime, on the first repaint that needs one - the
// geometry needs layout, which the assembler does not have, and the fit ladder already measures
// the same panels the same way. Deterministic on every road: the same code draws the same
// element in the editor, in an export and under SPX. Never brand-amber: it sits on THEIR artwork.

var NOACG_DEFAULT_INK = '#e9e7e1';
var NOACG_DEFAULT_YES = '#2f9e5b';
var NOACG_DEFAULT_NO = '#d64545';

function noacgArt() {
  return document.querySelector('.${PREFIX}-art');
}

// noacgArtBox(el): an element's box in the ARTWORK's own units, whatever transforms sit between
// it and the root - Illustrator writes a text's position as a matrix, so its own getBBox is
// near the origin and only the CTM says where it paints.
function noacgArtBox(el) {
  var art = noacgArt();
  var b;
  try { b = el.getBBox(); } catch (e) { return null; }
  if (!(b.width > 0) && !(b.height > 0)) return null;
  var rootCtm = art.getScreenCTM();
  var elCtm = el.getScreenCTM();
  if (!rootCtm || !elCtm) return { x: b.x, y: b.y, width: b.width, height: b.height };
  var m = rootCtm.inverse().multiply(elCtm);
  var corners = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]];
  var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (var i = 0; i < corners.length; i++) {
    var x = m.a * corners[i][0] + m.c * corners[i][1] + m.e;
    var y = m.b * corners[i][0] + m.d * corners[i][1] + m.f;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

// The box a default is drawn around: the PANEL behind the row's field where the fit ladder
// finds one (the same panel it fits the text into), else the text's own box, else the artwork.
function noacgAnchorBox(rule, rowKey) {
  var art = noacgArt();
  if (!art) return null;
  var anchorId = rule.anchor ? noacgFieldFor(rule.anchor, rowKey) : null;
  var anchor = anchorId ? document.getElementById(anchorId) : null;
  if (!anchor) {
    var vb = art.viewBox && art.viewBox.baseVal;
    return vb && vb.width > 0 ? { x: vb.x, y: vb.y, width: vb.width, height: vb.height, whole: true } : null;
  }
  // The fit's own panel search (svgFitPanel), else the one an older graphic carries.
  var panel = typeof svgFitPanel === 'function' ? svgFitPanel(anchor) : typeof svgFitContainer === 'function' ? svgFitContainer(anchor) : null;
  var box = panel ? noacgArtBox(panel) : null;
  if (!box) {
    var text = noacgArtBox(anchor);
    if (!text) return null;
    var pad = text.height * 0.35;
    box = { x: text.x - pad, y: text.y - pad, width: text.width + pad * 2, height: text.height + pad * 2 };
  }
  return box;
}

// Created in the artwork's own namespace, read off the artwork rather than written out: a
// template must be self-contained, and the export gate reads any http URL in its JS as a
// dependency on the network.
function noacgSvgEl(name, attrs) {
  var el = document.createElementNS(noacgArt().namespaceURI, name);
  for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) el.setAttribute(k, String(attrs[k]));
  return el;
}

// noacgDefaultEl(rule, rowKey): the platform's own layer for an undrawn moment, built once and
// kept. Stamped like a drawn look, so from here on the runtime cannot tell the two apart.
function noacgDefaultEl(rule, rowKey) {
  var token = noacgRoleToken(rule.look, rowKey);
  var memory = noacgBehaviourMemory.defaults;
  if (memory[token]) return memory[token];
  if (memory[token] === null) return null;             // asked before layout: ask again later
  var art = noacgArt();
  var box = noacgAnchorBox(rule, rowKey);
  if (!art || !box) { memory[token] = null; return null; }
  var kind = String(rule['default'] || '');
  var word = kind.indexOf(':') === -1 ? '' : kind.slice(kind.indexOf(':') + 1);
  kind = kind.indexOf(':') === -1 ? kind : kind.slice(0, kind.indexOf(':'));
  var g = noacgSvgEl('g', { 'data-noacg-default': token, 'class': '${LOOK_CLASS}' });
  g.setAttribute('${BEHAVIOUR_ROLE_ATTR}', token);
  var stroke = Math.max(2, Math.round(box.height * 0.06));
  if (kind === 'row-highlight') {
    g.appendChild(noacgSvgEl('rect', {
      x: box.x + stroke / 2, y: box.y + stroke / 2, width: box.width - stroke, height: box.height - stroke,
      rx: stroke * 1.5, fill: 'none', stroke: NOACG_DEFAULT_INK, 'stroke-width': stroke, 'stroke-opacity': 0.85,
    }));
  } else if (kind === 'row-mark') {
    // A tick or a cross at the row's end, drawn in the row's own height.
    var s = box.height * 0.5;
    var cx = box.x + box.width - s;
    var cy = box.y + box.height / 2;
    var colour = word === 'wrong' ? NOACG_DEFAULT_NO : NOACG_DEFAULT_YES;
    g.appendChild(noacgSvgEl('rect', {
      x: box.x, y: box.y, width: box.width, height: box.height, fill: 'none', stroke: colour, 'stroke-width': stroke, 'stroke-opacity': 0.9,
    }));
    var d = word === 'wrong'
      ? 'M' + (cx - s * 0.3) + ' ' + (cy - s * 0.3) + ' L' + (cx + s * 0.3) + ' ' + (cy + s * 0.3) + ' M' + (cx + s * 0.3) + ' ' + (cy - s * 0.3) + ' L' + (cx - s * 0.3) + ' ' + (cy + s * 0.3)
      : 'M' + (cx - s * 0.35) + ' ' + cy + ' L' + (cx - s * 0.1) + ' ' + (cy + s * 0.28) + ' L' + (cx + s * 0.38) + ' ' + (cy - s * 0.3);
    g.appendChild(noacgSvgEl('path', { d: d, fill: 'none', stroke: colour, 'stroke-width': stroke * 1.3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  } else if (kind === 'badge') {
    // A compact plate in the artwork's top-right corner, carrying the moment's word.
    var w = Math.max(120, box.width * 0.12);
    var h = Math.max(26, box.height * 0.05);
    var x = box.x + box.width - w - h;
    var y = box.y + h;
    g.appendChild(noacgSvgEl('rect', { x: x, y: y, width: w, height: h, rx: h * 0.15, fill: '#0d1017', 'fill-opacity': 0.55, stroke: NOACG_DEFAULT_INK, 'stroke-width': Math.max(1.5, h * 0.06), 'stroke-opacity': 0.8 }));
    var t = noacgSvgEl('text', { x: x + w / 2, y: y + h * 0.68, fill: NOACG_DEFAULT_INK, 'font-family': 'Inter, Arial, sans-serif', 'font-size': h * 0.48, 'letter-spacing': h * 0.08, 'text-anchor': 'middle' });
    t.textContent = (word || 'ON').toUpperCase();
    g.appendChild(t);
  } else {
    memory[token] = null;
    return null;
  }
  art.appendChild(g);
  memory[token] = g;
  return g;
}

// ── Conditions ──────────────────────────────────────────────────────────────

function noacgFactHolds(token, rowKey) {
  var at = token.indexOf(':');
  var id = noacgFieldFor(token.slice(0, at), rowKey);
  if (!id) return false;
  var name = token.slice(at + 1);
  var spec = noacgKindOf(id);
  var kind = noacgKinds[spec.kind];
  return kind ? !!kind.fact(id, spec, name, rowKey) : false;
}

function noacgDerive(token, rowKey) {
  var at = token.indexOf(':');
  var id = noacgFieldFor(token.slice(0, at), rowKey);
  if (!id) return null;
  var name = token.slice(at + 1);
  var spec = noacgKindOf(id);
  var kind = noacgKinds[spec.kind];
  return kind ? kind.derive(id, spec, name, rowKey) : null;
}

// noacgHolds(when, rowKey): the two-slot condition. Any of the states, and all of the facts.
function noacgHolds(when, rowKey) {
  if (!when) return true;
  if (when.state && when.state.length > 0) {
    var groups = typeof noacgMachineState === 'function' ? noacgMachineState().groups || {} : {};
    var any = false;
    for (var i = 0; i < when.state.length; i++) {
      var pair = when.state[i].split('/');
      if (groups[pair[0]] === pair[1]) { any = true; break; }
    }
    if (!any) return false;
  }
  var facts = when.facts || [];
  for (var j = 0; j < facts.length; j++) {
    if (!noacgFactHolds(facts[j], rowKey)) return false;
  }
  return true;
}

// ── Applying ────────────────────────────────────────────────────────────────

// noacgLookShow(el, on): one drawn look, visible or not. Classes only (see the header).
function noacgLookShow(el, on) {
  var was = el.classList.contains('${LOOK_ON_CLASS}');
  if (on) el.classList.add('${LOOK_ON_CLASS}');
  else el.classList.remove('${LOOK_ON_CLASS}');
  // A LOOK THAT HAS JUST APPEARED IS NEWLY MEASURABLE: until now it was display:none, so any
  // text bound inside it had no box and the fit ladder left it owed a measurement. Pay it now,
  // for this layer, not the whole document.
  if (on && !was && typeof svgFitDue === 'function' && svgFitDue(el) && typeof fitSvgText === 'function') fitSvgText();
  return on && !was;
}

// noacgPop(el): the small platform pop when a look lands on a state entry - a flash, a winner
// mark. The drawing is the designer's; the pop is ours.
function noacgPop(el) {
  if (typeof gsap === 'undefined') return;
  gsap.fromTo(el, { scale: 1.04 }, { scale: 1, duration: 0.3 / motionSpeed(), ease: 'back.out(2)' });
}

// noacgMove(el, move, appeared): a look's own motion while it shows (\`enter\` pulse or flash).
// A PULSE runs while its rule holds and stops, back to the drawn look, the moment it does not:
// one beat a second whatever the graphic's speed, because its rate is the safe one (never a
// strobe). A FLASH plays once, when the look appears, at the graphic's speed, and leaves the look
// at rest. GSAP rather than CSS, so a renderer that drives time (an OGraf seek) lands on the same
// frame; a reader who asked for reduced motion gets the look with neither.
// The preference is read through the graphic's own stylesheet, never the page's window: one
// media rule, added to this document's head on first need (under OGraf, the graphic's own shadow
// root), marks a look, and the look's computed style answers.
var noacgMotionSheet = null;
function noacgMotionReduced(el) {
  if (!noacgMotionSheet) {
    noacgMotionSheet = document.createElement('style');
    noacgMotionSheet.textContent = '@media (prefers-reduced-motion: reduce) { .${LOOK_CLASS} { --noacg-motion: reduce; } }';
    (document.head || document.documentElement).appendChild(noacgMotionSheet);
  }
  try { return getComputedStyle(el).getPropertyValue('--noacg-motion').trim() === 'reduce'; } catch (e) { return false; }
}
function noacgMove(el, move, appeared) {
  if (typeof gsap === 'undefined') return;
  var now = el.noacgMove || null;
  if (!now && !move) return;
  // Reduced motion is read on every repaint, so turning it on stops a pulse already running.
  var reduced = noacgMotionReduced(el);
  // A pulse someone else killed (a renderer's measuring pass kills every tween) starts again;
  // one still on the timeline runs on, paused host or not.
  if (now && !reduced && now.name === move && (move === 'pulse' ? gsap.getTweensOf(el).indexOf(now.tween) !== -1 : !appeared)) return;
  if (now) {
    now.tween.kill();
    gsap.set(el, { clearProps: now.name === 'flash' ? 'opacity,transform' : 'opacity' });
    // Clearing GSAP's transform takes the attribute with it: put back the position the markup
    // gave the look (Illustrator writes a text's place as its transform).
    if (now.drawn !== null && now.drawn !== undefined) el.setAttribute('transform', now.drawn);
    el.noacgMove = null;
  }
  if (!move || reduced) return;
  if (move === 'pulse') {
    el.noacgMove = { name: move, tween: gsap.fromTo(el, { opacity: 1 }, { opacity: 0.35, duration: 0.5, ease: 'sine.inOut', yoyo: true, repeat: -1 }) };
  } else if (move === 'flash' && appeared) {
    var speed = motionSpeed();
    el.noacgMove = {
      name: move,
      drawn: el.getAttribute('transform'),
      tween: gsap.timeline()
        .fromTo(el, { opacity: 0 }, { opacity: 1, duration: 0.12 / speed, ease: 'none' }, 0)
        .fromTo(el, { scale: 1.18, transformOrigin: '50% 50%' }, { scale: 1, duration: 0.6 / speed, ease: 'power3.out' }, 0)
    };
  }
}

// ── Draw (a route's travelled track) ─────────────────────────────────────────
// A look with \`enter: 'draw'\` draws its own strokes in, in the direction the designer drew
// them, when a press brings it on, and draws them back out before it hides when a press takes it
// off: the track from the last stop to the next. Its progress is one share, 0 to 1, tweened by
// GSAP (so an OGraf seek lands on the same frame) and painted as each stroke's dash offset. A
// look with no stroke to draw fades instead. Any other look that APPEARS in the same row while
// the draw is under way waits for it, then arrives (the stop fills in once the track reaches it).

// How long a whole draw takes at speed 1, in seconds.
var NOACG_DRAW_SECONDS = 0.9;

// noacgDrawParts(el): every stroked shape in the look, with its length, measured once while it
// shows. A shape with no stroke is left alone; none at all, and the look fades instead.
function noacgDrawParts(el) {
  if (el.noacgDrawParts) return el.noacgDrawParts;
  var tags = 'path,line,polyline,polygon,circle,ellipse,rect';
  var all = el.matches && el.matches(tags) ? [el] : [];
  var inner = el.querySelectorAll ? el.querySelectorAll(tags) : [];
  for (var i = 0; i < inner.length; i++) all.push(inner[i]);
  var parts = [];
  for (var j = 0; j < all.length; j++) {
    var stroke = '';
    try { stroke = getComputedStyle(all[j]).stroke; } catch (e) { stroke = ''; }
    if (!stroke || stroke === 'none') continue;
    var length = 0;
    try { length = all[j].getTotalLength(); } catch (e) { length = 0; }
    if (length > 0) parts.push({ el: all[j], length: length });
  }
  // Only a real measurement is kept: a look not yet laid out measures nothing.
  if (parts.length > 0) el.noacgDrawParts = parts;
  return parts;
}

// noacgDrawPaint(el): the look at its current share - a dash as long as each stroke, offset by
// what is not drawn yet. At a share of 1 the dash is taken off again, so a look at rest is
// exactly the drawing.
function noacgDrawPaint(el) {
  var share = el.noacgDraw.share;
  var parts = noacgDrawParts(el);
  if (parts.length === 0) {
    el.style.opacity = share >= 1 ? '' : String(share);
    return;
  }
  el.style.opacity = '';
  for (var i = 0; i < parts.length; i++) {
    var s = parts[i].el.style;
    if (share >= 1) { s.strokeDasharray = ''; s.strokeDashoffset = ''; continue; }
    s.strokeDasharray = parts[i].length + ' ' + parts[i].length;
    s.strokeDashoffset = String(parts[i].length * (1 - share));
  }
}

// noacgDrawRest(el, state, target): the look at an end, now - drawn in full while it shows and
// nothing of ours left on it when it hides (a hidden look measures nothing, so it is never
// painted part-way).
function noacgDrawRest(el, state, target) {
  state.share = 1;
  noacgDrawPaint(el);
  state.share = target;
  if (target === 0) noacgLookShow(el, false);
}

// A SNAP SETTLES A DRAW, it never replays one. The draw's tweens are on the drawing itself, so the
// snap's killTweensOf('*') interrupts them like any other; an interrupted draw lands at its end,
// and the snap's own repaint, which follows, sets every draw at once rather than drawing again.
var noacgDrawSnapped = false;

// noacgDrawLook(el, on, reason): show or hide a draw look. A press (a state or a data
// repaint) draws it; anything else - the clock's tick, a snap, reduced motion, no GSAP - sets it
// at once. Returns the time, in seconds from now, until the draw lands (0 when nothing draws).
function noacgDrawLook(el, on, reason) {
  var state = el.noacgDraw || (el.noacgDraw = { share: el.classList.contains('${LOOK_ON_CLASS}') ? 1 : 0, tween: null, target: 0 });
  var animate = !noacgDrawSnapped && (reason === 'state' || reason === 'data') && typeof gsap !== 'undefined' && !noacgMotionReduced(el);
  var target = on ? 1 : 0;
  if (on) noacgLookShow(el, true);
  if (state.tween && state.target === target) return on ? state.tween.duration() * (1 - state.tween.progress()) : 0;
  if (state.tween) {
    var turned = state.tween;
    state.tween = null;           // ours to stop: no snap is reported
    turned.kill();
  }
  if (state.share === target || !animate) {
    noacgDrawRest(el, state, target);
    return 0;
  }
  var from = state.share;
  var seconds = (NOACG_DRAW_SECONDS * Math.abs(target - from)) / motionSpeed();
  noacgDrawPaint(el);             // the dash, at where it is now
  var parts = noacgDrawParts(el);
  var vars = {
    duration: seconds,
    ease: on ? 'power1.inOut' : 'power1.in',
    onUpdate: function () { state.share = from + (target - from) * tween.ratio; },
    onComplete: function () {
      state.tween = null;
      noacgDrawRest(el, state, target);
    },
    onInterrupt: function () {
      if (state.tween !== tween) return;
      state.tween = null;
      noacgDrawSnapped = true;
      noacgDrawRest(el, state, target);
    }
  };
  if (parts.length > 0) vars.strokeDashoffset = function (i) { return parts[i].length * (1 - target); };
  else vars.opacity = target;
  var tween = gsap.to(parts.length > 0 ? parts.map(function (p) { return p.el; }) : el, vars);
  state.tween = tween;
  state.target = target;
  return on ? seconds : 0;
}

// noacgArrive(el, wait): a look that appeared in a row whose track is still drawing comes in
// when the track lands, with a pop from its own centre. Undone the moment the look goes again.
function noacgArrive(el, wait) {
  if (typeof gsap === 'undefined' || noacgMotionReduced(el)) return;
  var drawn = el.getAttribute('transform');
  el.noacgArrive = gsap.timeline({
    delay: wait,
    onComplete: function () { noacgArriveDone(el, drawn); }
  })
    .fromTo(el, { opacity: 0, scale: 0.6, transformOrigin: '50% 50%' }, { opacity: 1, scale: 1, duration: 0.35 / motionSpeed(), ease: 'back.out(2.5)', immediateRender: true }, 0);
  el.noacgArrive.drawn = drawn;
}
function noacgArriveDone(el, drawn) {
  if (!el.noacgArrive) return;
  el.noacgArrive.kill();
  el.noacgArrive = null;
  gsap.set(el, { clearProps: 'opacity,transform' });
  // Clearing GSAP's transform takes the attribute with it (as noacgMove says).
  if (drawn !== null && drawn !== undefined) el.setAttribute('transform', drawn);
}

// noacgGaugeDrawn(el): the layer as the designer drew it, in its own units: its box, and whether
// it STANDS UP (taller than wide), which makes its own length its height rather than its width.
// A rectangle is read from its own attributes, anything else from its box. Read at rest, once,
// and kept on the element itself, since one role may stamp several drawings and a column drained
// shorter than it is wide is still a column. Which END of that length it grows from is read from
// how it shows on screen (noacgGaugeEnd). Only a REAL measurement is kept: getBBox throws in some
// engines and answers zero in others while the element is unlaid-out, and keeping that would
// retire the gauge for the life of the page.
function noacgGaugeDrawn(el) {
  if (el.noacgGaugeDrawn) return noacgGaugeEnd(el, el.noacgGaugeDrawn);
  var box = null;
  try { box = el.getBBox(); } catch (e) { box = null; }
  var read = function (name, measured) {
    var v = el.hasAttribute(name) ? parseFloat(el.getAttribute(name)) : NaN;
    return isNaN(v) ? measured : v;
  };
  var width = read('width', box ? box.width : 0);
  var height = read('height', box ? box.height : 0);
  if (!(width > 0) && !(height > 0)) return null;
  // A stroked straight path has no thickness in its box, and that is still a real measurement:
  // kept like any other, since a share of zero collapses it to a point that measures nothing.
  el.noacgGaugeDrawn = {
    x: read('x', box ? box.x : 0), y: read('y', box ? box.y : 0), width: width, height: height,
    upright: height > width, far: height > width, seen: false,
  };
  return noacgGaugeEnd(el, el.noacgGaugeDrawn);
}

// noacgGaugeEnd(el, drawn): sets drawn.far, whether the gauge grows from the FAR end of its own
// length (its right, or its bottom) rather than the near one. A gauge grows from its START AS
// SEEN ON SCREEN: the left end of a bar that shows across, the bottom of one that shows upright
// (a layer turned exactly 45 degrees counts as across). So its own length is carried through
// every transform above it (getScreenCTM): a bar drawn tall and turned a quarter to lie flat grows
// from the end now on the left, a bar drawn across and turned upright from the end now at the
// bottom. A MIRROR ALONG ITS LENGTH is the designer's choice and is kept: a bar mirrored left to
// right grows from its own start, now on the right (and a group flipping in on its entrance
// changes nothing). A mirror across its length (a bar flipped top to bottom) changes no end.
// A matrix that flattens the layer (a group at scale 0 mid-entrance) says nothing: the layer's own
// transform answers for now, else the last answer stands, and the screen is read again next paint.
function noacgGaugeEnd(el, drawn) {
  if (drawn.seen) return drawn;
  var flat = function (mx) { return !mx || Math.abs(mx.a * mx.d - mx.b * mx.c) < 1e-9; };
  var m = null;
  try { m = el.getScreenCTM(); } catch (e) { m = null; }
  if (!flat(m)) drawn.seen = true;
  else {
    try { m = el.transform && el.transform.baseVal.consolidate(); } catch (e) { m = null; }
    m = m ? m.matrix : null;
    if (flat(m)) return drawn;
  }
  var v = drawn.upright ? { x: m.c, y: m.d } : { x: m.a, y: m.b };
  var far = Math.abs(v.x) >= Math.abs(v.y) ? v.x < 0 : v.y > 0;
  // A reflected layer is read as the mirror that needs the least turning: ALONG its length when
  // that length now runs back against the way it was drawn (leftward for a bar, upward for a
  // column), across it otherwise, which is only the screen rule's business. Its thickness is not
  // consulted, so a shear does not change the reading.
  var along = drawn.upright ? m.d < 0 : m.a < 0;
  drawn.far = m.a * m.d - m.b * m.c < 0 && along ? !far : far;
  return drawn;
}

// noacgGaugeFull(drawn, token): the drawn length, which is what 100% means: the width of a bar,
// the height of a column. Remembered per token, the first real measurement.
function noacgGaugeFull(drawn, token) {
  var memory = noacgBehaviourMemory.gauges;
  if (memory[token] > 0) return memory[token];
  var length = drawn ? (drawn.upright ? drawn.height : drawn.width) : 0;
  if (length > 0) memory[token] = length;
  return length > 0 ? length : 0;
}

// noacgGaugeShape(el, drawn): what a gauge drawn as a PATH or a POLYGON needs to be filled
// without squashing its ends, kept on the element itself beside its drawn box: its drawn points.
// Null for any other drawing, which is sized or scaled instead.
function noacgGaugeShape(el, drawn) {
  var tag = (el.tagName || '').toLowerCase();
  var attr = tag === 'path' ? 'd' : tag === 'polygon' ? 'points' : null;
  if (!attr || !drawn || typeof svgShiftPoints !== 'function') return null;
  if (el.noacgGaugeShape) return el.noacgGaugeShape;
  el.noacgGaugeShape = { attr: attr, drawn: el.getAttribute(attr), box: drawn, state: { share: 1 }, squeezed: false };
  return el.noacgGaugeShape;
}

// noacgGaugeFill(el, shape, share): a path gauge at a share. The half away from its start moves
// in, the way a path panel grows (SHAPE_SHIFT_JS), so the drawn rounded ends keep their shape. It
// stops where the two ends would meet, a length of its own thickness, and only below that is the
// little that is left scaled down to the share, toward its start.
function noacgGaugeFill(el, shape, share) {
  var box = shape.box;
  var up = box.upright;
  var want = (up ? box.height : box.width) * share;
  var length = Math.max(want, Math.min(box.width, box.height));
  var shift = shape.attr === 'd' ? svgShiftPathD : svgShiftPoints;
  // Growing from the far end moves the near half (the other way), from the near end the far half.
  el.setAttribute(shape.attr, up
    ? shift(shape.drawn, 'y', box.y + box.height / 2, box.far ? -1 : 1, length - box.height)
    : shift(shape.drawn, 'x', box.x + box.width / 2, box.far ? -1 : 1, length - box.width));
  var squeeze = length > 0 ? want / length : 0;
  // Scaled only while it is shorter than its own ends, and put back once, so a bar that never
  // gets that short is never given a transform at all.
  if (squeeze < 1) gsap.set(el, noacgGaugeScale(box, squeeze));
  else if (shape.squeezed) gsap.set(el, up ? { scaleY: 1 } : { scaleX: 1 });
  shape.squeezed = squeeze < 1;
}

// noacgGaugeScale(drawn, share): a gauge scaled along its own length about its start. The origin
// is given in the layer's own box (transformOrigin), never in the space above it (svgOrigin),
// where a layer with a transform of its own would put it somewhere else.
function noacgGaugeScale(drawn, share) {
  var end = drawn.far ? '100%' : '0%';
  return drawn.upright
    ? { scaleY: share, transformOrigin: '50% ' + end }
    : { scaleX: share, transformOrigin: end + ' 50%' };
}

// noacgGauge(el, token, share, motion): one gauge at one share, along its own length from its
// start (noacgGaugeEnd). A RECTANGLE'S WIDTH (a column's height) IS SET, NEVER ITS SCALE -
// scaling squashes a rounded cap - with its start held where it was drawn, and a rounded bar
// drawn as a path (which is how Illustrator writes one) has its other half moved instead
// (noacgGaugeFill). Anything else the designer drew is scaled about its start.
function noacgGauge(el, token, share, motion) {
  var drawn = noacgGaugeDrawn(el);
  var full = noacgGaugeFull(drawn, token);
  // Not measurable yet (unlaid-out): painted on a later repaint, never along a guessed axis.
  if (!drawn || !(full > 0) || typeof gsap === 'undefined') return;
  if (share < 0) share = 0;
  if (share > 1) share = 1;
  var shape = noacgGaugeShape(el, drawn);
  if (shape) {
    // The share itself is tweened, and every frame redraws the points from the drawn ones.
    gsap.killTweensOf(shape.state);
    var paint = function () { noacgGaugeFill(el, shape, shape.state.share); };
    if (!motion) { shape.state.share = share; return paint(); }
    gsap.to(shape.state, { share: share, duration: motion.duration, ease: motion.ease, delay: motion.delay || 0, onUpdate: paint });
    return;
  }
  var size = drawn.upright ? 'height' : 'width';
  var to;
  if (el.hasAttribute(size)) {
    to = { attr: {} };
    to.attr[size] = full * share;
    // Its start is written every time: from the far end the near edge moves with the size, so the
    // far one stays where it was drawn; from the near end it is the drawn one, even after a paint
    // that read the other end (noacgGaugeEnd).
    var near = drawn.upright ? drawn.y : drawn.x;
    var span = drawn.upright ? drawn.height : drawn.width;
    to.attr[drawn.upright ? 'y' : 'x'] = drawn.far ? near + span - full * share : near;
  } else to = noacgGaugeScale(drawn, share);
  if (!motion) return gsap.set(el, to);
  to.duration = motion.duration; to.ease = motion.ease; to.delay = motion.delay || 0;
  if (motion.overwrite) to.overwrite = true;
  gsap.to(el, to);
}

// How a gauge travels, by what drives it. A SHARE (a vote) grows on the vote board's numbers -
// ${BAR_GROW}s per bar, ${BAR_STAGGER}s between them, power3.out, never an overshoot - and only
// on a DATA repaint: the graphic arriving is not a change in the vote, and a bar that travelled
// on the entrance would open every vote collapsing from full. A CLOCK fraction drains linearly
// over the tick interval, whatever the motion knob says: it is a picture of the clock, not
// motion, and an eased or slowed drain would disagree with the digits beside it.
function noacgGaugeMotion(token, reason, row) {
  var id = noacgFieldFor(token.slice(0, token.indexOf(':')), null);
  var spec = id ? noacgKindOf(id) : { kind: 'text' };
  if (spec.kind === 'clock') return { duration: 0.25, ease: 'none', overwrite: true };
  if (reason !== 'data') return null;
  var speed = motionSpeed();
  return { duration: ${BAR_GROW} / speed, ease: 'power3.out', delay: (row * ${BAR_STAGGER}) / speed };
}
${withRing ? `
// ── Rings (a vote drawn as a pie or a donut, #2344) ─────────────────────────
// The designer draws ONE circle and names it: filled, it is a pie; no fill and a stroke, a donut.
// Every row's share is one arc of it, in row order, clockwise from the top, coloured like that
// row's drawn bar. The centre, the radius and the thickness are the drawing's own, read once at
// rest; the drawn ring stays underneath as the track, so an empty round shows it exactly as drawn.
// The arcs are circles of our own beside it, styled by ATTRIBUTE: a snap clears inline styles.

// noacgRingShape(el): the CIRCLE that is the ring - the stamped layer itself, or the one inside
// the group it names. Anything else is left as drawn: a donut drawn as a filled path with a hole
// has no thickness to read (a pie painted over it would fill the hole), and an ellipse's arcs
// would have to be squashed, which squashes their stroke off the drawn track.
function noacgRingShape(el) {
  if ((el.tagName || '').toLowerCase() === 'circle') return el;
  var inside = el.querySelectorAll ? el.querySelectorAll('circle') : [];
  return inside.length === 1 ? inside[0] : null;
}

// noacgRingPainted(colour, opacity): whether a fill or stroke shows at all.
function noacgRingPainted(v, opacity) {
  return !!v && v !== 'none' && v.indexOf('url(') === -1 && v !== 'transparent' && v !== 'rgba(0, 0, 0, 0)' && parseFloat(opacity) !== 0;
}

// noacgRingDrawn(el): the ring as drawn, kept on the element: its centre and radius, whether it
// is a donut, the radius and width the arcs are painted at, and its own colour. The geometry is
// the RENDERED one (a percentage resolves against the viewport, a CSS-set radius counts). Null
// until it can be measured (unlaid-out), and for a drawing that is neither filled nor stroked.
function noacgRingDrawn(el) {
  if (el.noacgRing) return el.noacgRing;
  var shape = noacgRingShape(el);
  if (!shape || !shape.parentNode) return null;
  var num = function (name) {
    try { return shape[name].baseVal.value; } catch (e) { var v = parseFloat(shape.getAttribute(name)); return isNaN(v) ? 0 : v; }
  };
  var radius = num('r');
  var style = window.getComputedStyle ? window.getComputedStyle(shape) : null;
  if (!(radius > 0) || !style || !style.fill) return null;
  var width = parseFloat(style.strokeWidth);
  // A fill that does not show (none, or at zero opacity, as some exporters write one) is a donut.
  var donut = !noacgRingPainted(style.fill, style.fillOpacity);
  if (donut && !(noacgRingPainted(style.stroke, style.strokeOpacity) && width > 0)) return null;
  el.noacgRing = {
    shape: shape, cx: num('cx'), cy: num('cy'),
    // A pie is one stroke as wide as the radius, centred on half of it.
    r: donut ? radius : radius / 2, width: donut ? width : radius,
    ink: donut ? style.stroke : style.fill,
    arcs: [], state: {},
  };
  return el.noacgRing;
}

// noacgRingInk(el): the colour a row's drawn layer is painted in: its fill, else its stroke. For a
// group, the LAST drawing inside it that shows one: what is drawn on top, so a bar drawn over its
// own track gives the bar's colour, not the track's. Null for a gradient or nothing painted. Read
// once and kept on the layer, like the ring's own drawing: a drawn colour does not change on air.
function noacgRingInk(el) {
  if (el.noacgRingInk !== undefined) return el.noacgRingInk;
  var shapes = el.matches && el.matches(NOACG_SHAPES) ? [el] : el.querySelectorAll ? el.querySelectorAll(NOACG_SHAPES) : [];
  el.noacgRingInk = null;
  for (var a = shapes.length - 1; a >= 0 && el.noacgRingInk === null; a--) {
    var style = window.getComputedStyle(shapes[a]);
    if (noacgRingPainted(style.fill, style.fillOpacity)) el.noacgRingInk = style.fill;
    else if (noacgRingPainted(style.stroke, style.strokeOpacity)) el.noacgRingInk = style.stroke;
  }
  return el.noacgRingInk;
}

// noacgRingStep(ink, at, of): a colour for a row that drew no bar, from the ring's own: stepped
// toward white on a dark ring, toward black on a light one, so every row differs from the track
// and from each other.
function noacgRingStep(ink, at, of) {
  var m = /rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)/.exec(ink || '');
  var c = m ? [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])] : [128, 128, 128];
  var to = (noacgLuminance(ink) || 0) < 0.18 ? 255 : 0;
  var t = ((at + 1) / (of + 1)) * 0.8;
  return 'rgb(' + Math.round(c[0] + (to - c[0]) * t) + ', ' + Math.round(c[1] + (to - c[1]) * t) + ', ' + Math.round(c[2] + (to - c[2]) * t) + ')';
}

// noacgRingDraw(ring): every arc at the shares in ring.state. One dash per arc, as long as its
// share of the circumference, starting where the rows before it end; a share of zero paints nothing.
// Measured on the exact circumference, which is what a circle's dashes are laid along (its
// flattened getTotalLength() is shorter, and dashes measured on it stop short of where they meet).
function noacgRingDraw(ring) {
  var around = 2 * Math.PI * ring.r;
  var start = 0;
  for (var i = 0; i < ring.arcs.length; i++) {
    var share = ring.state['s' + i] || 0;
    if (start + share > 1) share = Math.max(0, 1 - start);
    ring.arcs[i].setAttribute('stroke-dasharray', (around * share).toFixed(3) + ' ' + around.toFixed(3));
    ring.arcs[i].setAttribute('stroke-dashoffset', (-around * start).toFixed(3));
    start += share;
  }
}

// noacgRing(el, shares, inks, motion): one ring at one set of shares. The arcs are built once per
// row count, right after the drawing, inside its own parent, so every transform above it applies;
// its own transform is written in front of the turn that puts the start at the top.
function noacgRing(el, shares, inks, motion) {
  var ring = noacgRingDrawn(el);
  if (!ring || typeof gsap === 'undefined') return;
  if (ring.arcs.length !== shares.length) {
    for (var o = 0; o < ring.arcs.length; o++) if (ring.arcs[o].parentNode) ring.arcs[o].parentNode.removeChild(ring.arcs[o]);
    ring.arcs = [];
    ring.state = {};
    // The circle's own placement as it RESOLVES - its transform attribute or a CSS transform in its
    // class, with that transform's origin - read as the matrix from its parent to it, so the
    // arcs (its siblings) sit exactly on it; then the quarter turn that starts them at the top.
    var own = ring.shape.getAttribute('transform');
    try {
      var m = ring.shape.parentNode.getScreenCTM().inverse().multiply(ring.shape.getScreenCTM());
      own = 'matrix(' + [m.a, m.b, m.c, m.d, m.e, m.f].join(' ') + ')';
    } catch (e) { /* unlaid-out: the attribute alone */ }
    var turn = 'rotate(-90 ' + ring.cx + ' ' + ring.cy + ')';
    var after = ring.shape.nextSibling;
    for (var n = 0; n < shares.length; n++) {
      var arc = noacgSvgEl('circle', {
        // Butt ends always: a round or square end inherited from the drawing's group would carry
        // each arc past its share and paint a dot for an option with none.
        cx: ring.cx, cy: ring.cy, r: ring.r, fill: 'none', 'stroke-width': ring.width, 'stroke-linecap': 'butt',
        transform: (own ? own + ' ' : '') + turn, 'data-noacg-ring': n + 1, 'aria-hidden': 'true',
      });
      ring.shape.parentNode.insertBefore(arc, after);
      ring.arcs.push(arc);
      ring.state['s' + n] = 0;
    }
    // Built empty: every arc dashed to nothing until a share arrives.
    noacgRingDraw(ring);
  }
  var to = {};
  var moved = false;
  for (var i = 0; i < ring.arcs.length; i++) {
    var ink = inks[i] || noacgRingStep(ring.ink, i, shares.length);
    if (ring.arcs[i].getAttribute('stroke') !== ink) ring.arcs[i].setAttribute('stroke', ink);
    to['s' + i] = shares[i];
    if (ring.state['s' + i] !== shares[i]) moved = true;
  }
  // The same shares again (a state entry, a tick, a repeated round): nothing to move or draw.
  if (!moved && !gsap.isTweening(ring.state)) return;
  gsap.killTweensOf(ring.state);
  if (!motion) { for (var s = 0; s < shares.length; s++) ring.state['s' + s] = shares[s]; return noacgRingDraw(ring); }
  // ONE tween for the whole ring, never staggered by row: the arcs always add up, so no gap or
  // overlap opens while they move.
  to.duration = motion.duration; to.ease = motion.ease;
  to.onUpdate = function () { noacgRingDraw(ring); };
  gsap.to(ring.state, to);
}

// noacgRingPaint(rule, reason): a ring rule, from the data: every row's share, and the colour of
// the row's own drawn layer (rule.ink, the vote's bar). It moves on a DATA repaint, like the bars.
function noacgRingPaint(rule, reason) {
  var rings = noacgRoleEls(rule.ring, null);
  if (rings.length === 0) return;
  var keys = noacgRowsOf(rule.rows);
  var shares = [];
  var inks = [];
  for (var k = 0; k < keys.length; k++) {
    var value = noacgDerive(rule.from, keys[k]);
    shares.push(typeof value === 'number' && value > 0 ? Math.min(value, 1) : 0);
    var drawn = rule.ink ? noacgRoleEls(rule.ink, keys[k]) : [];
    inks.push(drawn.length > 0 ? noacgRingInk(drawn[0]) : null);
  }
  var motion = reason === 'data' ? { duration: ${BAR_GROW} / motionSpeed(), ease: 'power3.out' } : null;
  for (var g = 0; g < rings.length; g++) noacgRing(rings[g], shares, inks, motion);
}
` : ''}
// ── Places (rows that trade places) ──────────────────────────────────────────
// A standings table is drawn with every row in its starting place, and the rows move rather than
// swap their words: the operator's own box for a competitor stays that competitor's box, so the
// name and the points travel together into the slot the ranking gives them.

// noacgSlotPoint(el): where a slot IS, in the artwork's own units. A text's INSERTION point - the
// x/y it is set from, through every transform above it - because that does not move with how long
// the value is, so a centred name and a long one mark the same slot; anything else, its box's
// top-left corner.
function noacgSlotPoint(el) {
  var art = noacgArt();
  if (!art || !el || !el.getScreenCTM) return null;
  if ((el.tagName || '').toLowerCase() !== 'text') {
    var box = noacgArtBox(el);
    return box ? { x: box.x, y: box.y } : null;
  }
  var rootCtm = art.getScreenCTM();
  var elCtm = el.getScreenCTM();
  if (!rootCtm || !elCtm) return null;
  var m = rootCtm.inverse().multiply(elCtm);
  var x = parseFloat(el.getAttribute('x')) || 0;   // a list ("540 560") counts from its first
  var y = parseFloat(el.getAttribute('y')) || 0;
  return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
}

// noacgRoleLayers(role, key): what plays a role for one row - the layers stamped with it, and the
// field the role compiled to when it is a field role (the competitor's name, the points).
function noacgRoleLayers(role, key) {
  var out = [];
  var stamped = noacgRoleEls(role, key);
  for (var i = 0; i < stamped.length; i++) out.push(stamped[i]);
  var id = noacgFieldFor(role, key);
  var field = id ? document.getElementById(id) : null;
  if (field && out.indexOf(field) === -1) out.push(field);
  return out;
}

// noacgSlots(anchor, keys): every row's slot, measured AT REST, once. Only a full set is
// remembered - a row that could not be measured yet (not laid out) is asked again next time - and
// once remembered it is never re-read, because by then the rows may already stand somewhere else.
function noacgSlots(anchor, keys) {
  var memory = noacgBehaviourMemory.slots;
  if (memory[anchor]) return memory[anchor];
  var slots = {};
  for (var i = 0; i < keys.length; i++) {
    var point = noacgSlotPoint(noacgRoleLayers(anchor, keys[i])[0]);
    if (!point) return null;
    slots[keys[i]] = point;
  }
  memory[anchor] = slots;
  return slots;
}

// noacgPlaceOf(el): the runtime's record of one moved layer, made the first time it is asked -
// the transform the designer wrote (kept, and written back after ours) and how far it has moved.
function noacgPlaceOf(el) {
  var places = noacgBehaviourMemory.places;
  for (var i = 0; i < places.length; i++) if (places[i].el === el) return places[i];
  var made = { el: el, base: el.getAttribute('transform'), dx: 0, dy: 0 };
  places.push(made);
  return made;
}

// noacgPlaceWrite(item): put one layer where its dx/dy (artwork units) say. The distance is turned
// into the units of the layer's own parent, since a group between it and the artwork may be scaled
// or turned, and written as a translate IN FRONT of the designer's own transform - the way the
// growth runtime moves a follower - so nothing they wrote is lost.
function noacgPlaceWrite(item) {
  var art = noacgArt();
  var parent = item.el.parentNode;
  var x = item.dx, y = item.dy;
  if (art && parent && parent.getScreenCTM && art.getScreenCTM()) {
    var m = art.getScreenCTM().inverse().multiply(parent.getScreenCTM());
    var det = m.a * m.d - m.b * m.c;
    if (det) {
      x = (m.d * item.dx - m.c * item.dy) / det;
      y = (m.a * item.dy - m.b * item.dx) / det;
    }
  }
  if (Math.abs(x) < 0.01 && Math.abs(y) < 0.01) {
    if (item.base === null) item.el.removeAttribute('transform');
    else item.el.setAttribute('transform', item.base);
    return;
  }
  item.el.setAttribute('transform', 'translate(' + x.toFixed(2) + ',' + y.toFixed(2) + ')' + (item.base ? ' ' + item.base : ''));
}

// noacgPlaceAll(rules, reason): every place rule, applied. A DATA repaint glides the rows to their
// new slots, so the audience sees who overtook whom; a state entry, a tick and a snap recovery
// put them there at once - the graphic arriving is not a change in the standings.
function noacgPlaceAll(rules, reason) {
  var moves = [];
  for (var r = 0; r < rules.length; r++) {
    var rule = rules[r];
    if (!rule.place) continue;
    var keys = noacgRowsOf(rule.rows);
    var slots = noacgSlots(rule.anchor, keys);
    if (!slots) continue;
    for (var k = 0; k < keys.length; k++) {
      var to = noacgDerive(rule.from, keys[k]);
      if (!slots[to]) to = keys[k];
      var dx = slots[to].x - slots[keys[k]].x;
      var dy = slots[to].y - slots[keys[k]].y;
      var els = noacgRoleLayers(rule.place, keys[k]);
      for (var e = 0; e < els.length; e++) moves.push({ el: els[e], dx: dx, dy: dy });
    }
  }
  for (var i = 0; i < moves.length; i++) {
    // ONE MOVE PER DRAWING: a name inside a row's plate already travels with the plate, and
    // moving it as well would carry it twice as far.
    var inside = false;
    for (var j = 0; j < moves.length; j++) {
      if (moves[j].el !== moves[i].el && moves[j].el.contains(moves[i].el)) { inside = true; break; }
    }
    if (inside) continue;
    var item = noacgPlaceOf(moves[i].el);
    if (typeof gsap !== 'undefined') gsap.killTweensOf(item);
    if (reason === 'data' && typeof gsap !== 'undefined' && (item.dx !== moves[i].dx || item.dy !== moves[i].dy)) {
      gsap.to(item, {
        dx: moves[i].dx,
        dy: moves[i].dy,
        duration: 0.6 / motionSpeed(),
        ease: 'power2.inOut',
        onUpdate: noacgPlaceWrite,
        onUpdateParams: [item]
      });
    } else {
      item.dx = moves[i].dx;
      item.dy = moves[i].dy;
      noacgPlaceWrite(item);
    }
  }
}

// noacgRepaintWith(reason): the whole graphic, from the table. ONE function for every driver,
// so a state entry, a data write, a tick and a snap recovery cannot describe the same board
// four different ways - they differ only in what travels.
function noacgRepaintWith(reason) {
  if (typeof NOACG_BEHAVIOUR === 'undefined') return;
  noacgRememberNumbers();
  var kinds = NOACG_BEHAVIOUR.kinds || {};
  for (var kid in kinds) {
    if (Object.prototype.hasOwnProperty.call(kinds, kid) && noacgKinds[kinds[kid].kind] && noacgKinds[kinds[kid].kind].report) {
      noacgKinds[kinds[kid].kind].report(kid, kinds[kid]);
    }
  }
  var rules = NOACG_BEHAVIOUR.paint || [];
  // Looks first: any rule naming a token turns it on; a token no rule holds for goes off.
  var lit = {}, pops = {}, seen = {}, defaults = {}, moves = {}, draws = {};
  var plates = {};                // row key ('' for none) -> its lit looks, for the readout inks
  var r, rule, keys, k;
  for (r = 0; r < rules.length; r++) {
    rule = rules[r];
    if (!rule.look) continue;
    keys = rule.row ? [rule.row] : rule.rows ? noacgRowsOf(rule.rows) : [null];
    for (k = 0; k < keys.length; k++) {
      var token = noacgRoleToken(rule.look, keys[k]);
      seen[token] = true;
      if (rule['default'] && !defaults[token]) defaults[token] = { rule: rule, key: keys[k] };
      if (noacgHolds(rule.when, keys[k])) {
        lit[token] = true;
        if (rule.enter === 'pop' && reason === 'state'${withAwards ? ' && noacgPopEntered(rule)' : ''}) pops[token] = true;
        // A pulse or a flash follows the rule on EVERY repaint: the clock's tick is what lights
        // a countdown's last stretch and its zero.
        if (rule.enter === 'pulse' || rule.enter === 'flash') moves[token] = rule.enter;
      }
      // A draw look is drawn whether or not this rule holds: going off, it draws back out.
      if (rule.enter === 'draw') draws[token] = true;
    }
  }
  // Draws first, so a look appearing in the same row knows how long to wait for its track.
  var waits = {};                 // row key -> seconds until that row's draw lands
  for (var dt in draws) {
    if (!Object.prototype.hasOwnProperty.call(draws, dt)) continue;
    var dslash = dt.indexOf('/');
    var drawEls = noacgRoleEls(dslash === -1 ? dt : dt.slice(0, dslash), dslash === -1 ? null : dt.slice(dslash + 1));
    var drawRow = dslash === -1 ? '' : dt.slice(dslash + 1);
    for (var de = 0; de < drawEls.length; de++) {
      var wait = noacgDrawLook(drawEls[de], !!lit[dt], reason);
      if (wait > (waits[drawRow] || 0)) waits[drawRow] = wait;
      if (lit[dt]) (plates[drawRow] = plates[drawRow] || []).push(drawEls[de]);
    }
  }
  noacgDrawSnapped = false;
${withGrowth ? `  noacgFitPlates(seen, lit, draws);
` : ''}${withAwards ? `  // The entries this repaint answered are spent: the next state repaint pops only for its own.
  if (reason === 'state') noacgEntered = {};
` : ''}  for (var t in seen) {
    if (!Object.prototype.hasOwnProperty.call(seen, t)) continue;
    var slash = t.indexOf('/');
    var els = noacgRoleEls(slash === -1 ? t : t.slice(0, slash), slash === -1 ? null : t.slice(slash + 1));
    // Drew nothing for this moment: NoaCG's own look stands in, built once (the ladder's rung 1).
    if (els.length === 0 && defaults[t]) {
      var made = noacgDefaultEl(defaults[t].rule, defaults[t].key);
      els = made ? [made] : els;
    }
    var plateRow = slash === -1 ? '' : t.slice(slash + 1);
    if (draws[t]) continue;
    for (var e = 0; e < els.length; e++) {
      var appeared = noacgLookShow(els[e], !!lit[t]);
      if (!lit[t] && els[e].noacgArrive) noacgArriveDone(els[e], els[e].noacgArrive.drawn);
      // Appearing while its row's track still draws: it arrives when the track lands instead.
      if (appeared && waits[plateRow] > 0) noacgArrive(els[e], waits[plateRow]);
      else if (lit[t] && pops[t] && !els[e].noacgArrive) noacgPop(els[e]);
      noacgMove(els[e], lit[t] ? moves[t] : undefined, appeared);
      if (lit[t]) (plates[plateRow] = plates[plateRow] || []).push(els[e]);
    }
  }
  // Gauges and readouts: from the data, every time.
  for (r = 0; r < rules.length; r++) {
    rule = rules[r];
${withRing ? `    // A ring: every row's share as one arc of the drawn circle (noacgRingPaint).
    if (rule.ring) { noacgRingPaint(rule, reason); continue; }
` : ''}    if (!rule.gauge && !rule.write) continue;
    keys = rule.row ? [rule.row] : rule.rows ? noacgRowsOf(rule.rows) : [null];
    for (k = 0; k < keys.length; k++) {
      var targets = noacgRoleEls(rule.gauge || rule.write, keys[k]);
      if (targets.length === 0) continue;
      var value = noacgDerive(rule.from, keys[k]);
      for (var g = 0; g < targets.length; g++) {
        if (rule.gauge) noacgGauge(targets[g], noacgRoleToken(rule.gauge, keys[k]), typeof value === 'number' ? value : 0, noacgGaugeMotion(rule.from, reason, k));
        else {
          // A readout with nothing to say is left as drawn - an empty round must not blank a
          // board the designer filled in.
          if (value === noacgBlank) noacgReadoutWrite(targets[g], '');
          else if (value !== null && value !== undefined && value !== '') noacgReadoutWrite(targets[g], String(value));
          if (rule.size) noacgReadoutSize(targets[g], noacgDerive(rule.size, keys[k]), rule);
          noacgReadoutInk(targets[g], plates[keys[k] === null ? '' : String(keys[k])] || []);
        }
      }
    }
  }
  // Places last: the readouts above are already written, and a row moves as a whole.
  noacgPlaceAll(rules, reason);
  noacgCrawlAll(rules);
}

// noacgAfterFonts(fn): while a face is still loading, run fn once the fonts settle (once per fn)
// and answer true, so a measurement taken now is used and not kept; false when nothing is loading.
var noacgFontsWaiting = null;
function noacgAfterFonts(fn) {
  if (!document.fonts || document.fonts.status !== 'loading') return false;
  if (!noacgFontsWaiting) {
    noacgFontsWaiting = [];
    document.fonts.ready.then(function () {
      var waiting = noacgFontsWaiting;
      noacgFontsWaiting = null;
      for (var i = 0; i < waiting.length; i++) waiting[i]();
    });
  }
  if (noacgFontsWaiting.indexOf(fn) === -1) noacgFontsWaiting.push(fn);
  return true;
}

// ── A readout sized by a weight (a word cloud's words, svg-template-library TL6) ─────────────
// The size is an inline font-size, written fresh from the data on every repaint (a look is a class,
// so a snap cannot drop it; a size is data, and the snap's own repaint writes it again).
// Drawn at its drawn size times 0.5 + 0.5 x weight, written fresh on every repaint from the size
// measured at rest, then made smaller until it is no wider than its drawn sample at the drawn
// size, never below 0.3 of it; a word that still does not fit is reported too long on the field
// it came from, through the fit ladder's own channel.
function noacgReadoutSize(el, weight, rule) {
  var measured = null;
  if (el.noacgSize === undefined) {
    // Measured off the DRAWN sample at its drawn size, never off a word already written into it.
    var now = [], i;
    for (i = 0; i < el.childNodes.length; i++) now.push(el.childNodes[i]);
    if (el.noacgDrawn) {
      while (el.firstChild) el.removeChild(el.firstChild);
      for (i = 0; i < el.noacgDrawn.nodes.length; i++) el.appendChild(el.noacgDrawn.nodes[i].cloneNode(true));
    }
    el.style.fontSize = '';
    var size = parseFloat(getComputedStyle(el).fontSize);
    var room;
    try { room = el.getBBox().width; } catch (e) { room = 0; }
    if (el.noacgDrawn) {
      while (el.firstChild) el.removeChild(el.firstChild);
      for (i = 0; i < now.length; i++) el.appendChild(now[i]);
    }
    if (!(size > 0) || !(room > 0)) return;            // not laid out yet: asked again next repaint
    measured = { size: size, room: room };
    // Measured in a face still loading: used now, measured again once the fonts settle.
    if (!noacgAfterFonts(noacgRepaintData)) el.noacgSize = measured;
  }
  var drawn = el.noacgSize || measured;
  var w = typeof weight === 'number' && weight >= 0 ? Math.min(1, weight) : 1;
  var at = drawn.size * (0.5 + 0.5 * w);
  el.style.fontSize = at + 'px';
  var wide;
  try { wide = el.getBBox().width; } catch (e) { wide = 0; }
  el.noacgSizeOver = false;
  if (wide > drawn.room) {
    var fitted = at * (drawn.room / wide);
    if (fitted < drawn.size * 0.3) { fitted = drawn.size * 0.3; el.noacgSizeOver = true; }
    el.style.fontSize = fitted + 'px';
  }
  // Too long is said on the field the words come from, if any of its words does not fit.
  var id = noacgFieldFor(String(rule.from).split(':')[0], null);
  if (id && typeof svgFitOver !== 'undefined') {
    // Every slot's layers: the role is stamped per row (word/1, word/2), never bare.
    var keys = rule.rows ? noacgRowsOf(rule.rows) : [null], any = false;
    for (var k = 0; k < keys.length; k++) {
      var all = noacgRoleEls(rule.write, keys[k]);
      for (var j = 0; j < all.length; j++) if (all[j].noacgSizeOver && all[j].classList.contains('${LOOK_ON_CLASS}')) any = true;
    }
    svgFitOver[id] = any;
  }
}

// ── Crawls (a ticker crawl, an end-credits crawl, svg-template-library TL6) ──────────────────
// The crawl layer prints the run, repeated to fill its window, copies before the start included,
// and travels right to left at a constant speed: 140 artwork units a second for a frame 1920
// wide (the built-in marquee's pace), times the motion
// speed, times the operator's percentage clamped to 10..400. It moves inside a group, clipped to
// its window (a drawn window layer, else the panel the fit finds, else the frame), measured once
// at rest. A changed run keeps moving from where it is; a changed percentage only re-times it;
// the take starts it again from where it was drawn. It is the content, so reduced motion keeps it.
var noacgCrawls = [];
function noacgCrawlPct(rule) {
  var raw = rule.speed ? noacgFigure(noacgDerive(rule.speed, null) || '') : NaN;
  if (!(raw > 0)) raw = 100;
  return Math.max(10, Math.min(400, raw)) / 100;
}
// noacgCrawlAtRest(item): nothing above the window or the text is tweening, so their boxes are the
// drawn ones: an entrance that moves the layers apart would otherwise fix the clip off its plate.
function noacgCrawlAtRest(item) {
  if (typeof gsap === 'undefined' || typeof gsap.isTweening !== 'function') return true;
  var art = noacgArt(), from = [item.outer.parentNode, item.win || item.panel];
  for (var i = 0; i < from.length; i++) {
    for (var n = from[i]; n && n !== art && n.nodeType === 1; n = n.parentNode) if (gsap.isTweening(n)) return false;
  }
  return true;
}
// noacgCrawlWindow(item): the window in the parent's own units (the clip and the move live there):
// the drawn window layer, else the panel the fit finds for the text, else the artwork's frame. Its
// own corners are mapped straight into the parent's frame, never through a box in the artwork's
// units: a window turned with its text would otherwise clip to a rectangle larger than the plate.
function noacgCrawlWindow(item) {
  var art = noacgArt(), parent = item.outer.parentNode;
  if (!art || !parent || !parent.getScreenCTM || !art.getScreenCTM() || !parent.getScreenCTM()) return false;
  var inParent = parent.getScreenCTM().inverse();
  var src = item.win || item.panel, box = null, m = null;
  if (src) {
    try { box = src.getBBox(); } catch (e) { box = null; }
    var srcCtm = src.getScreenCTM && src.getScreenCTM();
    if (box && box.width > 0 && box.height > 0 && srcCtm) m = inParent.multiply(srcCtm); else box = null;
  }
  if (!box) {
    var vb = art.viewBox && art.viewBox.baseVal;
    box = vb && vb.width > 0 ? { x: vb.x, y: vb.y, width: vb.width, height: vb.height } : { x: 0, y: 0, width: art.width.baseVal.value, height: art.height.baseVal.value };
    m = inParent.multiply(art.getScreenCTM());
  }
  if (!(box.width > 0) || !(box.height > 0)) return false;
  var xs = [], ys = [], points = [], corners = [[box.x, box.y], [box.x + box.width, box.y], [box.x + box.width, box.y + box.height], [box.x, box.y + box.height]];
  for (var c = 0; c < 4; c++) {
    xs.push(m.a * corners[c][0] + m.c * corners[c][1] + m.e);
    ys.push(m.b * corners[c][0] + m.d * corners[c][1] + m.f);
    points.push(xs[c] + ',' + ys[c]);
  }
  item.rect.setAttribute('points', points.join(' '));
  item.poly = [[xs[0], ys[0]], [xs[1], ys[1]], [xs[2], ys[2]], [xs[3], ys[3]]];
  // Artwork units to the parent's: the scale alone, whatever turn sits between them.
  var toParent = inParent.multiply(art.getScreenCTM());
  item.perUnit = Math.sqrt(toParent.a * toParent.a + toParent.b * toParent.b);
  item.winW = Math.max.apply(null, xs) - Math.min.apply(null, xs);
  item.frameW = art.viewBox && art.viewBox.baseVal && art.viewBox.baseVal.width > 0 ? art.viewBox.baseVal.width : art.width.baseVal.value || 1920;
  return true;
}
function noacgCrawlOf(el, rule) {
  for (var i = 0; i < noacgCrawls.length; i++) if (noacgCrawls[i].el === el) return noacgCrawls[i];
  var art = noacgArt(), parent = el.parentNode;
  if (!art || !parent) return null;
  var win = rule.window ? noacgRoleEls(rule.window)[0] || null : null;
  var panel = !win && typeof svgFitPanel === 'function' ? svgFitPanel(el) : null;
  // Where the run starts: the drawn left edge, whatever anchor the file states.
  var own;
  try { own = el.getBBox(); } catch (e) { return null; }
  if (!(own.width > 0)) return null;                  // not laid out yet: asked again next repaint
  var defs = art.querySelector('defs') || art.insertBefore(noacgSvgEl('defs', {}), art.firstChild);
  var clipId = 'noacg-crawl-' + noacgCrawls.length;
  var clip = noacgSvgEl('clipPath', { id: clipId, clipPathUnits: 'userSpaceOnUse' });
  var rect = noacgSvgEl('polygon', {});
  clip.appendChild(rect);
  defs.appendChild(clip);
  var outer = noacgSvgEl('g', { 'clip-path': 'url(#' + clipId + ')' });
  var move = noacgSvgEl('g', {});
  parent.insertBefore(outer, el);
  outer.appendChild(move);
  move.appendChild(el);
  var first = el.firstElementChild;
  var made = {
    el: el, outer: outer, move: move, pos: { x: 0 }, dir: { x: 1, y: 0 }, poly: null, rect: rect, win: win, panel: panel, tween: null, text: null, built: 1, restart: false,
    perUnit: 1, winW: 0, frameW: 1920, rested: false,
    drawn: { nodes: [], anchor: el.getAttribute('text-anchor'), x: el.getAttribute('x'), y: el.getAttribute('y') },
    start: { x: own.x, y: el.getAttribute('y') !== null ? el.getAttribute('y') : first && first.getAttribute('y') !== null ? first.getAttribute('y') : '0' }
  };
  for (var n = 0; n < el.childNodes.length; n++) made.drawn.nodes.push(el.childNodes[n].cloneNode(true));
  // From here on the fit leaves the layer alone (svgFitNodes), and what it had set comes off.
  el.noacgCrawl = true;
  if (typeof svgUnsqueeze === 'function') {
    svgSetSize(el, '');
    svgUnsqueeze(el);
    delete svgFitOver[el.id];
  }
  noacgCrawlWindow(made);
  made.rested = noacgCrawlAtRest(made);
  noacgCrawls.push(made);
  return made;
}
function noacgCrawlRest(item) {
  if (item.tween) item.tween.kill();
  item.tween = null;
  item.pos.x = 0;
  if (typeof gsap !== 'undefined') gsap.set(item.move, { x: 0, y: 0 });
  var el = item.el, d = item.drawn;
  while (el.firstChild) el.removeChild(el.firstChild);
  for (var i = 0; i < d.nodes.length; i++) el.appendChild(d.nodes[i].cloneNode(true));
  var attrs = { 'text-anchor': d.anchor, x: d.x, y: d.y };
  for (var k in attrs) if (attrs[k] === null) el.removeAttribute(k); else el.setAttribute(k, attrs[k]);
}
// noacgCrawlRun(item, text, rule): the run, laid out so its loop has no seam. Copies are laid
// BEFORE the drawn start back to the window's leading edge, and enough after it to cover the window
// past one run's travel, so the frame at the end of a run is the frame at its start, whatever the
// run's length, the window's, and where in the window the text was drawn.
function noacgCrawlRun(item, text, rule) {
  var el = item.el;
  var once = text + NOACG_CRAWL_SEP;
  el.setAttribute('text-anchor', 'start');
  el.setAttribute('x', item.start.x);
  el.setAttribute('y', item.start.y);
  // One run's length, measured as advance: two copies less one. A position of a character would
  // be wrong for a right-to-left line, whose first character stands at its right.
  var step;
  try {
    el.textContent = once;
    var single = el.getComputedTextLength();
    el.textContent = once + once;
    step = el.getComputedTextLength() - single;
  } catch (e) { step = 0; }
  var parent = item.outer.parentNode;
  // The run travels along the text's own baseline, in the move group's units: a text drawn turned
  // (Illustrator writes the turn on the text itself) repeats along that line, not along x.
  var rel = el.getCTM && parent.getCTM && el.getCTM() && parent.getCTM() ? parent.getCTM().inverse().multiply(el.getCTM()) : null;
  var scale = rel ? Math.sqrt(rel.a * rel.a + rel.b * rel.b) : 1;
  if (!(scale > 0)) scale = 1;
  item.dir = rel ? { x: rel.a / scale, y: rel.b / scale } : { x: 1, y: 0 };
  var dist = step * scale;                               // one run, in the move group's own units
  if (!(dist > 0) || typeof gsap === 'undefined') {
    // Not laid out: no run of the old text keeps moving over this one (asked again next repaint).
    if (item.tween) item.tween.kill();
    item.tween = null;
    return;
  }
  // Copies before the start: at least one, and enough to reach the window's leading edge from
  // where the text was drawn, so a short run drawn well inside its window leaves no gap at the
  // wrap. Measured at the run's zero offset, whatever offset it has now (a new list resumes from
  // it): the move group's frame at zero offset IS the parent's, the window's frame (item.poly), so
  // the start is mapped through the text's own transform alone, which carries no offset.
  // Copies after it reach the window's far edge along the same line, plus one run's travel: the
  // window's length along the baseline, not its width across the frame, which a steep turn shortens.
  var before = 1, tail = item.winW;
  if (item.poly && item.move.getCTM && item.move.getCTM()) {
    var local = item.move.getCTM().inverse().multiply(el.getCTM());
    var sy = parseFloat(item.start.y) || 0;
    var sx = local.a * item.start.x + local.c * sy + local.e, syM = local.b * item.start.x + local.d * sy + local.f;
    var lead = Infinity, far = -Infinity;
    for (var q = 0; q < item.poly.length; q++) {
      var along = item.poly[q][0] * item.dir.x + item.poly[q][1] * item.dir.y;
      lead = Math.min(lead, along);
      far = Math.max(far, along);
    }
    var startAlong = sx * item.dir.x + syM * item.dir.y;
    if (startAlong - lead > 0) before = Math.max(1, Math.ceil((startAlong - lead) / dist));
    tail = far - startAlong;
  }
  var copies = before + 2 + Math.ceil(Math.max(0, tail) / dist);
  var all = '';
  for (var c = 0; c < copies; c++) all += once;
  el.textContent = all;
  item.run = all;
  // The run's left edge goes where the copies before the start begin, as the drawn text's left
  // edge (item.start.x) was measured: by its box, whatever anchor the text computes to (a
  // stylesheet's text-anchor, Inkscape's inline one made a class at import, outranks the
  // attribute set above) and whichever way its letters run.
  var head = item.start.x - before * step;
  el.setAttribute('x', head);
  var at;
  try { at = el.getBBox().x; } catch (e) { at = head; }
  if (Math.abs(at - head) > 0.01) el.setAttribute('x', head + (head - at));
  var perSecond = 140 * (item.frameW / 1920) * item.perUnit;
  var from = item.tween && !item.restart ? -item.pos.x : 0;
  if (item.tween) item.tween.kill();
  item.built = motionSpeed() * noacgCrawlPct(rule);
  // An object target, as the exit's own motion: the stop and the exit kill every tween of the
  // page's elements (killTweensOf('*')), and the crawl keeps moving under the exit (K6).
  item.tween = gsap.fromTo(item.pos, { x: 0 }, {
    x: -dist, duration: dist / (perSecond * item.built), ease: 'none', repeat: -1,
    onUpdate: function () {
      gsap.set(item.move, { x: item.pos.x * item.dir.x, y: item.pos.x * item.dir.y });
      // Measured again once the layers have come to rest, the first time they do, and the copies
      // laid again for that window, from where the run is (out of this tween's own update).
      if (item.rested || !noacgCrawlAtRest(item)) return;
      item.rested = true;
      noacgCrawlWindow(item);
      setTimeout(function () { item.text = null; noacgRepaintData(); }, 0);
    }
  });
  item.tween.progress(((from % dist) + dist) % dist / dist);
  item.restart = false;
  // Measured in a face still loading: run again, from where it is, once the fonts settle.
  noacgAfterFonts(noacgCrawlRefit);
}
function noacgCrawlRefit() {
  for (var i = 0; i < noacgCrawls.length; i++) {
    noacgCrawls[i].text = null;
    if (noacgCrawlAtRest(noacgCrawls[i])) noacgCrawlWindow(noacgCrawls[i]);
  }
  noacgRepaintData();
}
function noacgCrawlAll(rules) {
  for (var r = 0; r < rules.length; r++) {
    var rule = rules[r];
    if (!rule.crawl) continue;
    var els = noacgRoleEls(rule.crawl);
    var text = noacgDerive(rule.from, null);
    text = text === null || text === undefined ? '' : String(text);
    for (var e = 0; e < els.length; e++) {
      var item = noacgCrawlOf(els[e], rule);
      if (!item) continue;
      if (text === '') {
        if (item.text !== '') noacgCrawlRest(item);
        item.text = '';
        continue;
      }
      var killed = item.tween && typeof gsap !== 'undefined' && gsap.getTweensOf(item.pos).indexOf(item.tween) === -1;
      // An update that sends the same words writes them over the run: it is laid again.
      if (item.text !== text || item.restart || !item.tween || killed || item.el.textContent !== item.run) {
        noacgCrawlRun(item, text, rule);
        item.text = text;
      } else if (item.tween) {
        var now = motionSpeed() * noacgCrawlPct(rule);
        // Always against the speed it was built at, so going back to that speed goes back to 1.
        if (item.tween.timeScale() !== now / item.built) item.tween.timeScale(now / item.built);
      }
    }
  }
}
// noacgCrawlOwed(): a run was asked for while the graphic was hidden, and waits to be laid.
function noacgCrawlOwed() {
  for (var i = 0; i < noacgCrawls.length; i++) if (noacgCrawls[i].text && !noacgCrawls[i].tween) return true;
  return false;
}
// noacgCrawlRestart(): the take - every crawl starts its run again from where it was drawn.
function noacgCrawlRestart() {
  for (var i = 0; i < noacgCrawls.length; i++) noacgCrawls[i].restart = true;
}

// ── A readout keeps the alignment it was drawn with (#2691) ──────────────────────────
// Illustrator writes no text-anchor: a figure set right against its track arrives as point text
// at its measured left edge, so a written value longer than the sample grew rightwards past the
// track. A readout is not a fitted field, so svgAlignOf never sees it; the same reading is made
// here, once, off the DRAWN sample in the box the fit would choose (svgFitPanel, svgLocalBox,
// SVG_ALIGN_TOL), and a line drawn centred or against the right is anchored where it was drawn.
// Nothing moves: the anchor is the drawn centre or the drawn right edge, never the box's own.
// A line the file anchors already, or one drawn against the left, is written exactly as before.

// noacgDrawnAnchor(el): { h, x } for a readout drawn centred or right in its box, null for one
// that fills rightwards or whose file states its anchor, undefined while it cannot be measured
// (a look not yet showing). Asked with the drawn sample and the drawn attributes in place.
function noacgDrawnAnchor(el) {
  if (typeof svgFitPanel !== 'function' || typeof svgLocalBox !== 'function') return null;
  // A STATED anchor, start included, is the file's answer, as svgAlignOf believes it.
  if (/^(start|middle|end)$/.test(el.getAttribute('text-anchor') || '')) return null;
  var computed = getComputedStyle(el).textAnchor;
  if (computed === 'middle' || computed === 'end') return null;
  var own;
  try { own = el.getBBox(); } catch (e) { return undefined; }
  if (!(own.width > 0) || !(own.height > 0)) return undefined;
  var panel = svgFitPanel(el);
  var box = panel ? svgLocalBox(panel, el) : null;
  if (!box) return null;
  var tol = typeof SVG_ALIGN_TOL === 'number' ? SVG_ALIGN_TOL : 0.05;
  var cx = own.x + own.width / 2;
  if (Math.abs(cx - box.cx) <= (box.right - box.left) * tol) return { h: 'middle', x: cx };
  return cx > box.cx ? { h: 'end', x: own.x + own.width } : null;
}

// noacgReadoutWrite(el, text): write a readout's value, anchored as it was drawn. The drawn
// sample and attributes are kept, so a readout first written while hidden, or while its face was
// still loading, is measured again off the drawing rather than off whatever it says now.
function noacgReadoutWrite(el, text) {
  if (!/^text$/i.test(el.tagName || '')) { el.textContent = text; return; }
  var i;
  if (el.noacgDrawn === undefined) {
    el.noacgDrawn = { nodes: [], anchor: el.getAttribute('text-anchor'), x: el.getAttribute('x') };
    for (i = 0; i < el.childNodes.length; i++) el.noacgDrawn.nodes.push(el.childNodes[i].cloneNode(true));
  }
  if (el.noacgAnchor === undefined) {
    var d = el.noacgDrawn;
    while (el.firstChild) el.removeChild(el.firstChild);
    for (i = 0; i < d.nodes.length; i++) el.appendChild(d.nodes[i].cloneNode(true));
    if (d.anchor === null) el.removeAttribute('text-anchor'); else el.setAttribute('text-anchor', d.anchor);
    if (d.x === null) el.removeAttribute('x'); else el.setAttribute('x', d.x);
    // At its drawn size: a word cloud sizes its words inline, and the anchor is the drawing's.
    var sized = el.style.fontSize;
    el.style.fontSize = '';
    var a0 = noacgDrawnAnchor(el);
    el.style.fontSize = sized;
    // MEASURED IN A FACE THAT HAS NOT LANDED is used for this write and not kept: the fallback
    // face has other widths, so the anchor is taken again off the drawing once fonts settle.
    if (a0 !== undefined && document.fonts && document.fonts.status === 'loading') noacgReadoutLater(el);
    else el.noacgAnchor = a0;
    el.noacgAnchorNow = a0;
  }
  var a = el.noacgAnchor !== undefined ? el.noacgAnchor : el.noacgAnchorNow;
  if (a) {
    if (el.getAttribute('text-anchor') !== a.h) el.setAttribute('text-anchor', a.h);
    var x = a.x.toFixed(2);
    if (el.getAttribute('x') !== x) el.setAttribute('x', x);
  }
  el.textContent = text;
}

// noacgReadoutLater(el): once the fonts settle, write the readout's current value again, so it is
// anchored off the drawing in the face it will be seen in.
var noacgReadoutsWaiting = null;
function noacgReadoutLater(el) {
  if (!noacgReadoutsWaiting) {
    noacgReadoutsWaiting = [];
    document.fonts.ready.then(function () {
      var waiting = noacgReadoutsWaiting;
      noacgReadoutsWaiting = null;
      for (var i = 0; i < waiting.length; i++) {
        if (waiting[i].noacgAnchor === undefined) noacgReadoutWrite(waiting[i], waiting[i].textContent);
      }
    });
  }
  if (noacgReadoutsWaiting.indexOf(el) === -1) noacgReadoutsWaiting.push(el);
}

// ── A readout stays legible on a look lit under it ──────────────────────────────────
// A bingo tile lights an amber plate under a numeral drawn white for the dark board, and white on
// amber is the one pairing there a room cannot read (#784). So a readout the board writes takes a
// dark or a light ink wherever a lit look of its own row sits under it and its drawn ink falls
// below 3:1 against that plate, and gets its drawn ink back the moment the plate goes. Only a
// solid fill is read; a gradient or a picture is left as the designer drew it.

// noacgLuminance(color): the relative luminance of "#rrggbb" or a computed "rgb(...)", or null
// for anything that is not a mostly opaque solid colour.
function noacgLuminance(color) {
  var hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color || '');
  var m = /rgba?\\(([^)]+)\\)/.exec(color || '');
  var p = hex ? [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)] : m ? m[1].split(',') : null;
  if (!p || (p.length > 3 && parseFloat(p[3]) < 0.5)) return null;
  var lin = function (v) {
    v = parseFloat(v) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(p[0]) + 0.7152 * lin(p[1]) + 0.0722 * lin(p[2]);
}

function noacgContrast(a, b) {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// The two inks a readout may take: the dark NoaCG's own looks are drawn on, and its default ink.
var NOACG_INK_DARK = '#0d1017';
var NOACG_INK_DARK_L = noacgLuminance(NOACG_INK_DARK);
var NOACG_INK_LIGHT_L = noacgLuminance(NOACG_DEFAULT_INK);

// noacgPlateUnder(look, x, y): the luminance of the solid fill a look paints at a screen point -
// the topmost of its shapes there, itself included. A group's own fill is only what its children
// inherit, never paint, so a group is not read; a shadow drawn under the plate is not the plate.
var NOACG_SHAPES = 'rect, path, polygon, circle, ellipse';
function noacgPlateUnder(look, x, y) {
  var shapes = [].slice.call(look.querySelectorAll(NOACG_SHAPES));
  if (look.matches && look.matches(NOACG_SHAPES)) shapes.unshift(look);
  for (var i = shapes.length - 1; i >= 0; i--) {
    var b = shapes[i].getBoundingClientRect();
    if (x < b.left || x > b.right || y < b.top || y > b.bottom) continue;
    var s = getComputedStyle(shapes[i]);
    if (s.display === 'none' || parseFloat(s.fillOpacity) < 0.5) continue;
    var l = noacgLuminance(s.fill);
    if (l !== null) return l;
  }
  return null;
}

// noacgReadoutInk(el, plates): the ink a readout should wear over the lit looks of its row, set
// only when it differs from what it wears now. The drawn ink is read once, the first time a look
// is lit in its row, so a readout with nothing ever lit under it costs nothing.
function noacgReadoutInk(el, plates) {
  if (el.noacgDrawnFill === undefined) {
    if (!plates.length) return;
    el.noacgDrawnFill = el.style.getPropertyValue('fill');
    el.noacgDrawnInk = noacgLuminance(getComputedStyle(el).fill);
  }
  var want = el.noacgDrawnFill;
  if (plates.length && el.noacgDrawnInk !== null) {
    var box = el.getBoundingClientRect();
    var cx = box.left + box.width / 2;
    var cy = box.top + box.height / 2;
    for (var i = 0; i < plates.length; i++) {
      if (plates[i].contains(el)) continue;      // a look that IS the readout's own drawing
      var under = noacgPlateUnder(plates[i], cx, cy);
      if (under === null || noacgContrast(el.noacgDrawnInk, under) >= 3) continue;
      want = noacgContrast(under, NOACG_INK_DARK_L) >= noacgContrast(under, NOACG_INK_LIGHT_L) ? NOACG_INK_DARK : NOACG_DEFAULT_INK;
      break;
    }
  }
  if (el.noacgInk !== want) {
    el.noacgInk = want;
    el.style.fill = want;
  }
}

${withGrowth ? `// noacgFitPlates(seen, lit, draws): a row's own plate (data-noacg-at-rest) comes or goes with this
// repaint, and update() fitted the text before it: a plate that is off measures nothing, so it did
// not grow for its text, or grew into the place of one about to show, until the next update (#4193).
// So the text is measured and fitted again with every look as it will stand, BEFORE any is shown:
// an entrance scales a look as it appears, and a scaled plate measures wrong. The other looks are
// in it because one with text of its own would ask for a fit of its own, before the plates are on.
function noacgFitPlates(seen, lit, draws) {
  var turned = [], plates = false;
  for (var t in seen) {
    if (!Object.prototype.hasOwnProperty.call(seen, t) || draws[t]) continue;
    var slash = t.indexOf('/');
    var els = noacgRoleEls(slash === -1 ? t : t.slice(0, slash), slash === -1 ? null : t.slice(slash + 1));
    for (var i = 0; i < els.length; i++) {
      if (els[i].classList.contains('${LOOK_ON_CLASS}') === !!lit[t] || turned.indexOf(els[i]) !== -1) continue;
      turned.push(els[i]);
      if (els[i].hasAttribute('data-noacg-at-rest')) plates = true;
    }
  }
  if (!plates || typeof growSvgLayout !== 'function' || typeof refitSvgText !== 'function') return;
  for (var on = 0; on < turned.length; on++) turned[on].classList.toggle('${LOOK_ON_CLASS}');
  refitSvgText();
  for (var off = 0; off < turned.length; off++) turned[off].classList.toggle('${LOOK_ON_CLASS}');
}

` : ''}// noacgRepaint(): a STATE was entered - named by every recipe state's timeline. Snap replays
// states with callbacks suppressed and then runs the target's own calls, so this is also what
// puts the drawings back after a recovery.
function noacgRepaint() { noacgRepaintWith('state'); }
// noacgRepaintData(): update() wrote fields. A vote landing moves the bars without any
// transition firing; a live edit never erases a look the machine still holds.
function noacgRepaintData() { noacgRepaintWith('data'); }
// noacgRepaintTick(): the clock's own beat, with neither a state nor a write.
function noacgRepaintTick() { noacgRepaintWith('tick'); }${withClock ? `
// clockPainted(): the shared clock runtime's paint hook (templates/shared/clock.ts) - the idle
// preview, every tick, a pause, a resume and an Update all pass through it, so everything the
// count drives is decided on one beat.
function clockPainted() { noacgRepaintTick(); }` : ''}${withAwards ? `

// ── Awards (a board whose figures a press adds to) ──────────────────────────
// WHO SCORED IS SAID BY THE PRESS, never guessed from a figure that rose: a figure typed up to
// correct it is data, and data never moves a moment (docs/work-specs/jev-svg-import, row 12). The
// machine's own controls say it - a control that adds to a number field awards that field's row -
// so a +1 whose figure arrives later from shared production data names its team at the press.
// And a moment pops when its OWN group is entered: a second +1 (shown to shown) replays it, a
// clock's Start, Full time or a snap does not.
var noacgEntered = {};      // group id -> entered by a transition since the last state repaint
var noacgAwardMap = null;   // event -> the number field it adds to
function noacgAwards() {
  if (noacgAwardMap) return noacgAwardMap;
  // Read once the animation data exists; asked earlier, it answers none and asks again later.
  if (typeof NOACG_ANIM === 'undefined') return {};
  noacgAwardMap = {};
  var kinds = NOACG_BEHAVIOUR.kinds || {};
  var controls = (NOACG_ANIM.machine && NOACG_ANIM.machine.controls) || [];
  for (var i = 0; i < controls.length; i++) {
    var adjust = controls[i].adjust || {};
    for (var key in adjust) {
      if (Object.prototype.hasOwnProperty.call(adjust, key) && adjust[key] > 0 && kinds[key] && kinds[key].kind === 'number') {
        noacgAwardMap[controls[i].event] = key;
      }
    }
  }
  return noacgAwardMap;
}
function noacgHasAwards() {
  var awards = noacgAwards();
  for (var e in awards) if (Object.prototype.hasOwnProperty.call(awards, e)) return true;
  return false;
}
// noacgPopEntered(rule): a rule that names states pops only when one of their groups was entered.
function noacgPopEntered(rule) {
  var states = (rule.when && rule.when.state) || [];
  if (states.length === 0) return true;
  if (!noacgEntered) return false;
  for (var i = 0; i < states.length; i++) if (noacgEntered[String(states[i]).split('/')[0]]) return true;
  return false;
}
// Every transition passes through the interpreter's noacgFire: noted (and an award latched)
// before it runs, because the entered state's own repaint may run inside it.
if (typeof noacgFire === 'function') {
  var noacgFireUnwatched = noacgFire;
  noacgFire = function (group, edge) {
    if (group && edge) {
      noacgEntered[group.id] = true;
      var awarded = edge.event ? noacgAwards()[edge.event] : undefined;
      if (awarded) {
        var spec = (NOACG_BEHAVIOUR.kinds || {})[awarded];
        noacgBehaviourMemory.rose[(spec && spec.group) || awarded] = awarded;
      }
    }
    return noacgFireUnwatched.apply(this, arguments);
  };
}
// The latch is part of the board's state, so an output rebuilt from its report lights the same
// team (#1908): the machine-state answer carries it as \`awards\` (figure group -> the field that
// scored), beside \`groups\` and never inside it, because every surface reads a \`groups\` value as
// a state. A snap handed it back (\`opts.awards\`) replaces this page's latch with it before the
// pose is composed, and a snap without it keeps the latch this page holds.
if (typeof noacgMachineState === 'function') {
  var noacgMachineStateBare = noacgMachineState;
  noacgMachineState = function () {
    var out = noacgMachineStateBare.apply(this, arguments);
    var rose = noacgBehaviourMemory.rose, awards = null;
    for (var g in rose) if (Object.prototype.hasOwnProperty.call(rose, g)) (awards = awards || {})[g] = rose[g];
    if (out && awards) out.awards = awards;
    return out;
  };
}
if (typeof noacgSnap === 'function') {
  var noacgSnapBare = noacgSnap;
  noacgSnap = function (assignments, opts) {
    var given = opts && opts.awards, kinds = NOACG_BEHAVIOUR.kinds || {};
    if (given && typeof given === 'object') {
      noacgBehaviourMemory.rose = {};
      for (var g in given) {
        if (!Object.prototype.hasOwnProperty.call(given, g)) continue;
        var spec = Object.prototype.hasOwnProperty.call(kinds, given[g]) ? kinds[given[g]] : null;
        if (spec && spec.kind === 'number' && (spec.group || given[g]) === g) noacgBehaviourMemory.rose[g] = given[g];
      }
    }
    return noacgSnapBare.apply(this, arguments);
  };
}` : ''}${withShowing ? `

// ── Showing (the option a choice's field shows, #2849) ──────────────────────
// A choice's buttons all stay pressable (each option re-enterable from itself), because data
// can show an option the machine is not on: data never moves the machine. So the machine's
// pointer cannot say which button is on air; the FIELD can. The machine-state answer carries
// \`showing\`, the events of the buttons whose option the field shows now, beside \`groups\` and
// never inside it. A button counts when the machine keeps it pressable on its own option (a
// self-arrow) and it sets one row-pick field to a row that field shows. Read only.
function noacgShowing() {
  if (typeof NOACG_ANIM === 'undefined' || !NOACG_ANIM.machine) return null;
  var machine = NOACG_ANIM.machine, kinds = NOACG_BEHAVIOUR.kinds || {}, again = {}, out = null;
  var groups = machine.groups || [], controls = machine.controls || [];
  for (var g = 0; g < groups.length; g++) {
    var moves = groups[g].transitions || [];
    for (var t = 0; t < moves.length; t++) if (moves[t].event && moves[t].from === moves[t].to) again[moves[t].event] = true;
  }
  for (var i = 0; i < controls.length; i++) {
    var c = controls[i], set = c.set || {}, keys = [];
    if (!c.event || again[c.event] !== true) continue;
    for (var k in set) if (Object.prototype.hasOwnProperty.call(set, k)) keys.push(k);
    if (keys.length !== 1 || !Object.prototype.hasOwnProperty.call(kinds, keys[0])) continue;
    var spec = kinds[keys[0]];
    if (!spec || spec.kind !== 'row-pick') continue;
    var rows = noacgRowsOf(spec.rows), want = String(set[keys[0]]).toUpperCase(), row = null;
    for (var r = 0; r < rows.length; r++) if (String(rows[r]).toUpperCase() === want) row = rows[r];
    if (row !== null && noacgKinds['row-pick'].fact(keys[0], spec, 'picked', row)) (out = out || []).push(c.event);
  }
  return out;
}
if (typeof noacgMachineState === 'function') {
  var noacgMachineStateUnshown = noacgMachineState;
  noacgMachineState = function () {
    var out = noacgMachineStateUnshown.apply(this, arguments);
    var showing = out ? noacgShowing() : null;
    if (showing) out.showing = showing;
    return out;
  };
}` : ''}
`;
}
