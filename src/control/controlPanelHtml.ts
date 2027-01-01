// Generate the standalone controlpanel.html bundled with an export: a self-contained
// operator page (inline CSS + JS, no dependencies) built from a graphic's fields and its
// state machine's control buttons. It drives the graphic over a BroadcastChannel — open the
// graphic's own .html and this page FROM THE SAME http(s) ORIGIN in the same browser and
// operate it live. BroadcastChannel is origin-scoped: two file:// pages never share one
// (each local file gets a private opaque origin), and a graphic inside vMix or CasparCG
// runs in a different browser engine entirely — the panel detects the silence (no state
// reply to its hello) and says so instead of pretending to be connected. OBS is the
// exception: a Custom Browser Dock showing this page from the browser source's http address
// shares the source's browser and pairs (docs/OBS_ON_A_REAL_HOST.md §5).
//
// Same engine as the in-app Control tab: the SAME field descriptors (model/fieldModel.ts)
// and the SAME event-button merge (blocks/animMachine.ts machineControls). It only renders
// them in vanilla JS instead of React, because the exported page ships with no dependencies
// — keep this renderer in step with components/fields/FieldControl.tsx and ControlPanel.tsx.
//
// The page is show-shaped (Phase 5): it renders ONE CARD PER GRAPHIC, each on its own
// channel with its own state chip, event buttons, fields and lifecycle row. A single
// graphic is just a show of one — renderControlPanelHtml wraps the same page builder.

import type { SpxField } from '../model/types';
import type { FieldDescriptor, ListReading } from '../model/fieldModel';
import {
  arrangeControls,
  continueEvents,
  controlChannelName,
  eventButtons,
  eventLegality,
  eventOpeners,
  type EventOpeners,
  fieldDescriptors,
  machineStateNames,
  withPressMins,
  OVERFLOW_FIELD_HINT,
  OVERFLOW_FIELD_MARK,
  OVERFLOW_NOTE_MANY,
  OVERFLOW_NOTE_ONE,
  type ArrangedControl,
  type ArrangedControls,
  type ArrangeRead,
  type ControlButton,
} from './controlModel';
import type { RemoteControlConfig } from './realtimeControl';
import { pickOptions, type PickGroup } from './liveControls';
import { clockSpecFromHtml, countdownTargetField, declaredClocksFromHtml, type ClockSpec } from './matchClockWire';
import { clockSettingFields } from './airState';
import { ADJUSTED_VALUE_PAGE_JS } from './adjustedValue';
import { NUMBER_COMMA_PAGE_JS } from './numberComma';
import { HELD_ENTER_PAGE_JS } from './heldEnter';
import { MATCH_CLOCK_PAGE_JS } from './matchClockPageJs';
import { machineToFollow, type FollowedMachine } from './machineFollow';
import { machineForPage, RELAY_FOLLOW_PAGE_JS } from './relayFollow';
import { isImageAsset } from '../assets/assetUtils';
import { listColumns, listShape } from './listTable';
import { linkedFields, withListShapes } from './listShapes';
import { orderRuleOf, type OrderRule } from './listOrder';
import { clearedCells, fieldTable, tableCells, type FieldTable } from './fieldTable';
import { FIELD_TABLE_PAGE_CSS, FIELD_TABLE_PAGE_JS } from './fieldTablePageJs';
import { NAME_BOX_PAGE_CSS, NAME_BOX_PAGE_JS } from './litNamesPageJs';

interface EmittedControl extends Omit<FieldDescriptor, 'list'> {
  value: string;
  /** A list box drawn as a table (`listTable.ts`): its columns, and whether it has a Clear all: not where
   *  a button sends the list as it stands. `order` is the rule its graphic declares for it (`listOrder.ts`). */
  list?: { columns: string[]; clears: boolean; order?: OrderRule; reading?: ListReading; headings?: string };
}

interface EmittedImage {
  value: string;
  label: string;
  src: string;
}

/** A saved data entry baked into the panel (model/library.ts ControlEntry, values only). */
interface EmittedEntry {
  id: string;
  label: string;
  values: Record<string, string>;
}

/** Everything the page needs to render and drive ONE graphic. Exported for the production
 *  CONTROLLER generator (productionControllerHtml.ts), which reuses the same emit so the
 *  two generated operator surfaces cannot disagree about a graphic's controls. */
export interface EmittedGraphic {
  name: string;
  channel: string;
  controls: EmittedControl[];
  events: ControlButton[];
  /** event -> group -> the states it fires from (the structural guard, precomputed). */
  legal: Record<string, Record<string, string[]>>;
  /** The press each refused button waits for (controlModel `eventOpeners`). */
  openers: EventOpeners;
  /** group -> state id -> the NAME the author gave it, so the chip never prints an id. */
  stateNames: Record<string, Record<string, string>>;
  images: EmittedImage[];
  /** Saved entries the operator switches between (docs/SAVED_CONTENT_MODEL.md §4). */
  entries: EmittedEntry[];
  /** {ref,key,topic} when this graphic has remote control enabled, else null. */
  remote: RemoteControlConfig | null;
  /** The MATCH CLOCK this graphic carries, read off its published markup at generation time
   *  (`matchClockWire.ts` clockSpecFromHtml), or null for the graphics that have none — which
   *  is most of them. The page needs it to stamp the clock's time origin itself; see the
   *  clock block in the emitted script. */
  clock: ClockSpec | null;
  /** Every other clock the graphic declares (#769). Absent for nearly all: most have none. */
  moreClocks?: ClockSpec[];
  /** The fields that set a clock (`airState.ts` clockSettingFields): an emptied box of one takes its old
   *  value back. Absent for a graphic with none. */
  setsClock?: string[];
  /** A countdown's start time: may be empty, but no more sent half typed than the fields above. */
  startTime?: string;
  /** How the PRODUCTION presents the events above, resolved at generation time.
   *
   *  ARRANGE is authored state that cannot change while the package is offline, so it is
   *  RESOLVED HERE rather than inlined as a second copy of the rule in vanilla JS. That is the
   *  opposite choice from `eventPayload`, and deliberately: a payload reads live field values at
   *  press time and so has to be a rule the page runs, while an arrangement is a fact known when
   *  the zip is written. One fewer restated rule is one fewer place for the surfaces to drift.
   *
   *  A graphic in a production with no profile still gets an arrangement — the generated one,
   *  which is what `arrangeControls(events, undefined)` returns — so the page has ONE code path
   *  and a profile-less package renders exactly the panel it always did. */
  arranged: EmittedArrangement;
  /** The state machine of a graphic with a clock, for telling which presses it refuses
   *  (`relayFollow.ts`). Absent for every other graphic, whose presses all count. */
  machine?: FollowedMachine;
  /** The rows and columns its boxes are drawn in, and what "Clear all" gives each cell
   *  (`fieldTable.ts`). Absent for a graphic whose field titles say no table. */
  table?: FieldTable & { cleared: Record<string, string> };
}

/** One control as the operator meets it on the exported page: which declaration to fire, and the
 *  word to print on it. The declaration itself stays in `events`, where the press rule reads it. */
export interface EmittedAction {
  event: string;
  label: string;
  /** A ONE-PRESS PICK (control/liveControls.ts `pickOptions`): drawn as one button per option.
   *  Absent for every other control, so a package with no pick group carries what it always did. */
  options?: PickGroup;
}

/** `arrangeControls`'s answer, flattened to what a dependency-free page can render directly. */
export interface EmittedArrangement {
  /** Above the fold, unsectioned. */
  pinned: EmittedAction[];
  /** [section name, its controls] in order, "Actions" for everything undeclared. */
  sections: [string, EmittedAction[]][];
  /** Hidden by the production — the page's collapsed "More". */
  more: EmittedAction[];
}

/** The template shape the panel needs (SpxTemplate satisfies it). */
export interface PanelTemplate {
  name: string;
  fields: SpxField[];
  js: string;
  /** Optional only so a hand-built fixture can omit it: a real template always has markup, and
   *  without it the panel simply finds no clock. */
  html?: string;
  assets: { path: string; data?: unknown }[];
}

/** A graphic's ⚡ controls as its production arranges them. `picks`: with the one-press pick groups, which
 *  the production controller draws. */
export function arrangementOf(template: PanelTemplate, arrange: Record<string, ArrangeRead> | undefined, picks?: boolean): ArrangedControls {
  const events = eventButtons(template.js);
  if (!picks) return arrangeControls(events, arrange);
  const descriptors = fieldDescriptors(template.fields);
  const path = continueEvents(template.js);
  return arrangeControls(events, arrange, (button) => pickOptions(button, descriptors, path, events));
}

/** That, carrying only what a dependency-free page needs: which event to fire and the word to print. The
 *  declarations stay in `events`, so nothing is duplicated twice over. */
function emitArrangement(arranged: ArrangedControls): EmittedArrangement {
  const flat = (controls: ArrangedControl[]): EmittedAction[] =>
    controls.map((c) => (c.options ? { event: c.button.event, label: c.label, options: c.options } : { event: c.button.event, label: c.label }));
  return {
    pinned: flat(arranged.pinned),
    sections: arranged.sections.map(([section, controls]) => [section, flat(controls)]),
    more: flat(arranged.more),
  };
}

/** The descriptors + their current values, serialized into the page's generic renderer. */
function emitControls(fields: SpxField[], events: ControlButton[], html: string, js: string): EmittedControl[] {
  const byId = new Map(fields.map((f) => [f.field, f]));
  return linkedFields(withListShapes(withPressMins(fieldDescriptors(fields), events), { html, js }), (key) => byId.get(key)?.value).map((descriptor) => {
    const { list: shape, ...d } = descriptor;
    // Under headings of its own a list is a table as soon as they name columns, so it is emitted as one without.
    const named = listColumns(descriptor);
    const columns = named ?? (shape?.headings ? [] : null);
    const { reading, headings } = listShape(descriptor) ?? (!named && columns ? shape : undefined) ?? {};
    const order = columns && orderRuleOf(html, d.key, columns);
    return {
      ...d,
      // The page reads its list itself, as it stands there.
      ...(d.names ? { names: { ...d.names, text: '' } } : {}),
      value: byId.get(d.key)?.value ?? '',
      ...(columns ? { list: { columns, clears: d.key in clearedCells([d], [d.key], events), ...(order ? { order } : {}), ...(reading ? { reading } : {}), ...(headings ? { headings } : {}) } } : {}),
    };
  });
}

export function emitGraphic(
  template: PanelTemplate,
  remote: RemoteControlConfig | null,
  opts?: {
    inlineAssets?: boolean;
    entries?: EmittedEntry[];
    /** The PRODUCTION's arrangement for this graphic (`controlModel.arrangeFor`). Omitted by the
     *  single-graphic panel, which belongs to a library graphic rather than to a show — a
     *  downloaded graphic carries its contract and nothing of the production that used it
     *  (docs/CONTROL_PANEL_ANY_GRAPHIC.md §6f). */
    arrange?: Record<string, ArrangeRead>;
    /** Bake the one-press pick groups into `arranged` (the production controller draws them). */
    pick?: boolean;
  },
): EmittedGraphic {
  const events = eventButtons(template.js);
  const images = template.assets
    .filter((a) => isImageAsset(a.path))
    .map((a) => {
      const dataUrl = typeof a.data === 'string' && a.data.startsWith('data:') ? a.data : null;
      return {
        value: opts?.inlineAssets && dataUrl ? dataUrl : a.path,
        label: a.path,
        // The thumbnail prefers the embedded bytes wherever we have them: it then renders in
        // the panel even when the panel is opened on its own, away from the package.
        src: dataUrl ?? a.path,
      };
    });
  const moreClocks = declaredClocksFromHtml(template.html ?? '');
  const controls = emitControls(template.fields, events, template.html ?? '', template.js);
  const table = fieldTable(controls);
  const clock = clockSpecFromHtml(template.html ?? '', template.js);
  // Which presses it refuses (#4570): only a clock turns a refused one into a wrong time on air.
  const machine = clock || moreClocks.length > 0 ? machineForPage(machineToFollow(template.js)) : null;
  const setsClock = clockSettingFields(template.html ?? '', template.js);
  const startTime = countdownTargetField(template.js);
  return {
    name: template.name,
    channel: controlChannelName(template.name),
    controls,
    ...(table ? { table: { ...table, cleared: clearedCells(controls, tableCells(table), events, setsClock) } } : {}),
    events,
    legal: eventLegality(template.js),
    openers: eventOpeners(template.js),
    // The arrangement, resolved: the page renders from this and never re-derives it.
    arranged: emitArrangement(arrangementOf(template, opts?.arrange, opts?.pick)),
    // The state NAMES, baked in: this page ships without React and cannot call
    // `formatMachineState`, but it must not print raw ids either — a student operating an
    // exported package has never seen "sealed". Resolved here, at generation time.
    stateNames: machineStateNames(template.js),
    // The clock, read off the markup rather than declared: the same reader the hosted renderer
    // uses, run once here so the page ships with the answer instead of a DOM parse.
    clock,
    ...(moreClocks.length > 0 ? { moreClocks } : {}),
    ...(setsClock.length > 0 ? { setsClock } : {}),
    ...(startTime ? { startTime } : {}),
    ...(machine ? { machine } : {}),
    images,
    entries: (opts?.entries ?? []).map((e) => ({ id: e.id, label: e.label, values: e.values })),
    remote,
  };
}

/** Safe to drop inside a <script> as a JS string/JSON literal (guards `</script>`). */
function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/** Safe to drop into element text or a <title>. The panel's title is the graphic (or show) NAME,
 *  which for an imported community template is author-controlled — and this page carries the
 *  Supabase key and the hosted-control slug, so an unescaped name here is a real injection. Every
 *  other value on the page already rides through jsonForScript into the <script>; the title is the
 *  one thing written as markup, so it is the one thing that needs this. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * `inlineAssets` is the packaging shape, not a preference. Beside a FOLDER package the panel
 * and the graphic both sit next to a real images/ folder, so a relative path is the right
 * value to send — it is also what an SPX operator expects a filelist field to hold. Beside a
 * SINGLE-FILE export there is no folder: a relative path paints nothing in the panel and,
 * worse, blanks a correctly-inlined image on the graphic the moment it is sent. There the
 * data: URL is the only value that resolves at both ends.
 */
export function renderControlPanelHtml(
  template: PanelTemplate,
  remote?: RemoteControlConfig | null,
  opts?: { inlineAssets?: boolean; entries?: EmittedEntry[] },
): string {
  return renderPanelPage(template.name, [emitGraphic(template, remote ?? null, opts)]);
}

/** One graphic in a show's aggregated panel: its template plus the saved entries resolved for
 *  it (out of the library, at export time — export/showExport.ts). */
export interface ShowPanelGraphic {
  template: PanelTemplate;
  entries?: EmittedEntry[];
}

/**
 * A SHOW's aggregated control page: one card per graphic, rundown order, each driving its
 * own channel. In a show package every graphic sits in its own folder, so image fields send
 * folder-relative paths prefixed with the graphic's folder — handled by the caller passing
 * per-graphic asset paths as they are (the operator runs each graphic from its folder). Each
 * graphic carries its own saved entries, so the aggregated page has the same entry switcher
 * per card as the standalone panel does (docs/SAVED_CONTENT_MODEL.md §4).
 */
export function renderShowControlPanelHtml(
  showName: string,
  graphics: ShowPanelGraphic[],
  opts?: { inlineAssets?: boolean },
): string {
  return renderPanelPage(
    showName,
    graphics.map((g) => emitGraphic(g.template, null, { ...opts, entries: g.entries })),
  );
}

function renderPanelPage(title: string, graphics: EmittedGraphic[]): string {
  const anyRemote = graphics.some((g) => g.remote);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)} · control panel</title>
<style>
  :root { --bg:#10141b; --panel:#171d26; --line:#2a3444; --text:#e8ecf2; --dim:#8b95a5; --accent:#3aa0ff; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:15px/1.5 system-ui, sans-serif; }
  header { padding:14px 18px; border-bottom:1px solid var(--line); display:flex; align-items:center; gap:12px; position:sticky; top:0; background:var(--bg); z-index:2; }
  header h1 { font-size:16px; margin:0; }
  header .live { margin-left:auto; }
  header .status { font-size:12px; color:var(--dim); }
  main { max-width:680px; margin:0 auto; padding:18px; display:flex; flex-direction:column; gap:16px; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:14px 16px; }
  /* The red on-air tally (broadcast convention): the WHOLE card marks a graphic that is up. */
  .card.on-air { border-color:#ef4444; box-shadow: inset 0 0 0 1px #ef4444; }
  .card > h2 { font-size:14px; margin:0 0 4px; display:flex; align-items:center; gap:10px; }
  .state-chip { font-size:12px; font-weight:400; color:var(--accent); border:1px solid var(--line); border-radius:999px; padding:1px 10px; display:none; }
  .card.on-air .state-chip { color:#fff; background:#ef4444; border-color:#ef4444; font-weight:700; }
  .staged-chip { font-size:12px; font-weight:400; color:#e8b34a; display:none; }
  .row { display:flex; gap:8px; align-items:center; }
  .field { padding:10px 0; border-bottom:1px solid var(--line); }
  .field:last-child { border-bottom:none; }
  .field > label { display:block; font-size:12px; text-transform:uppercase; letter-spacing:.5px; color:var(--dim); margin-bottom:6px; }
  /* TOO LONG TO FIT: the value cannot be shown whole, so the box says so and the panel repeats
     it once at the top. Red — this is the picture being wrong, not a step left to take. */
  .over-note { margin:6px 0 0; font-size:12px; font-weight:700; color:#e06c75; }
  /* The box mark drops the label row's uppercase tracking on purpose: read in the same
     letterforms as the field NAME it sits beside, a warning looks like part of the name. */
  .field > label .over-mark { color:#e06c75; font-weight:700; font-size:11px; text-transform:none; letter-spacing:0; }
  .field-over input, .field-over textarea, .field-over select { border-color:#e06c75; }
  input, textarea, select, button { font:inherit; color:var(--text); background:var(--bg); border:1px solid var(--line); border-radius:6px; padding:8px 10px; }
  input, textarea, select { width:100%; }
  textarea { min-height:96px; resize:vertical; }
  button { cursor:pointer; background:#243044; }
  button:hover { border-color:var(--accent); }
  .seg { display:inline-flex; }
  .seg button { border-radius:0; border-right-width:0; min-width:36px; }
  .seg button:first-child { border-radius:6px 0 0 6px; }
  .seg button:last-child { border-radius:0 6px 6px 0; border-right-width:1px; }
  .seg button.on { background:var(--accent); border-color:var(--accent); color:#0d1117; font-weight:600; }
  .step { width:44px; flex:0 0 auto; font-weight:700; }
  .num-input { text-align:center; }
  /* The bump size, captioned - uncaptioned it reads as a second value box beside the score. */
  .stepsize { display:flex; align-items:center; gap:5px; flex:0 0 auto; }
  .stepsize span { font-size:10px; letter-spacing:.06em; text-transform:uppercase; color:#8b93a1; }
  .stepsize input { width:48px; text-align:center; }
  .events h3 { font-size:11px; text-transform:uppercase; letter-spacing:.5px; color:var(--dim); margin:10px 0 6px; font-weight:600; }
  .events .btns { display:flex; flex-wrap:wrap; gap:8px; }
  .events button { min-width:96px; }
  .events button:disabled { opacity:.4; cursor:default; }
  .events button:disabled:hover { border-color:var(--line); }
  .events button.destructive { border-color:#8a4a2a; background:#2d1c12; }
  .events button.destructive:hover { border-color:#e0763a; }
  /* A choice's option on air (#2849): marked, and still looks pressable. */
  .events button.active { border-color:var(--accent); color:var(--accent); }
  /* The cue row is pressed live, in a hurry, sometimes on a tablet beside the vision desk:
     every button is a comfortable target (44px, the standard touch minimum). */
  .actions { display:flex; gap:8px; padding-top:12px; }
  .actions button { min-height:44px; padding:10px 16px; }
  .actions .primary { background:var(--accent); color:#06131f; border-color:var(--accent); font-weight:700; flex:1; }
  .live { display:flex; align-items:center; gap:6px; font-size:12px; color:var(--dim); }
  .thumb { width:40px; height:40px; object-fit:contain; background:var(--bg); border:1px solid var(--line); border-radius:6px; }
  .nolisten { display:none; max-width:680px; margin:14px auto 0; padding:12px 16px; border:1px solid #8a4a2a; border-radius:10px; background:#2d1c12; color:#f0c9a8; font-size:13px; line-height:1.5; }
  .nolisten strong { color:#f5d8bd; }
${FIELD_TABLE_PAGE_CSS}${NAME_BOX_PAGE_CSS}</style>
</head>
<body>
<header>
  <h1>${escapeHtml(title)}</h1>
  <span class="status" id="status">connecting…</span>
  <label class="live"><input type="checkbox" id="live" checked style="width:auto" /> live</label>
</header>
<div class="nolisten" id="nolisten">
  <strong>No graphic is answering.</strong> This panel reaches a graphic over a same-origin
  browser channel: open the graphic's .html and this page from the <strong>same web address</strong>
  (http:// or https://) in the <strong>same browser</strong>, for example SPX's template server or
  any local web server. Files opened straight from disk (file://) cannot connect.
  <strong>In OBS</strong>, open this panel as a dock (<strong>Docks → Custom Browser Docks</strong>)
  from the same http address as the browser source, and it drives the graphic there.
  A graphic inside vMix or CasparCG runs its own browser, so use that host's controls.
  See GETTING-ON-AIR.md in this package.
</div>
<main id="cards"></main>
<script>
var GRAPHICS = ${jsonForScript(graphics)};  // one card per graphic: fields, event buttons, legality, channel
// Enter held on a button is one press (#4988).
${HELD_ENTER_PAGE_JS}
// Honesty about connectivity: a BroadcastChannel EXISTING proves nothing — over file:// the
// pages sit in private origins and every post lands nowhere. The only proof of a listener is
// a state reply to our hello, so until one arrives the footer says "waiting" and after a
// grace period the banner above explains what is wrong (unless a remote transport is
// configured, whose sends are legitimately blind).
var answeredAny = false;
function noteAnswer() {
  answeredAny = true;
  document.getElementById('nolisten').style.display = 'none';
  paintStatus();
}
// Transport 3: the LOCAL RELAY — the bundled localhost service (see GETTING-ON-AIR.md).
// When this panel is served by it, every command ALSO posts into the relay's ordered log,
// which is the only route into a graphic loaded by OBS/vMix's separate browser engine.
// Send-only and best-effort: the BroadcastChannel replies still carry the state feedback
// for same-origin tabs; a relay-driven OBS source cannot answer, so relay presence also
// stands the no-listener banner down.
var relayOk = false;
// What each card starts once the relay answers (an imported clock's follow).
var relayReady = [];
if (location.protocol === 'http:' || location.protocol === 'https:') {
  fetch('/relay/ping')
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (d && d.ok) {
        relayOk = true;
        document.getElementById('nolisten').style.display = 'none';
        paintStatus();
        relayReady.forEach(function (start) { start(); });
      }
    })
    .catch(function () { /* not relay-hosted */ });
}
// ONE PRESS IS ONE REQUEST (#2107). A press can put several rows on the relay (an imported
// duration's Take is the Update, the clock row with its origin, and the play), and the relay
// serves requests on threads, so rows sent as separate requests can land in its log in any order.
// While a press runs (relayPress), sendRelay gathers its rows and the press sends them as one
// { items: [...] } batch, which the relay logs in order, as the production controller does.
// failed(), when given, is told of a send the relay did not take (an imported clock's follow).
var relayBatch = null;
// The longest a press waits for a page's boot read of the relay log (#2074) before it goes anyway.
var RELAY_BOOT_READ_CAP_MS = 5000;
function relayPress(run) {
  if (relayBatch) { run(); return; }
  relayBatch = { items: [], fails: [] };
  try { run(); } finally {
    var batch = relayBatch;
    relayBatch = null;
    relayPost(batch.items, batch.fails);
  }
}
function sendRelay(graphic, msg, failed) {
  if (!relayOk) return;
  if (!relayBatch) { relayPost([{ graphic: graphic, msg: msg }], failed ? [failed] : []); return; }
  relayBatch.items.push({ graphic: graphic, msg: msg });
  if (failed) relayBatch.fails.push(failed);
}
function relayPost(items, fails) {
  if (items.length === 0) return;
  var refused = function () { fails.forEach(function (fail) { fail(); }); };
  // What a press waits for before it reads the log (relayAnswered): one card's items at a time.
  var graphic = items[0].graphic;
  var sent = fetch('/relay/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: items }),
  }).then(function (r) { if (!r.ok) refused(); return r.ok; }, function () { refused(); return false; }); // the BroadcastChannel path still works
  var out = relayOut[graphic] || (relayOut[graphic] = []);
  out.push(sent);
  sent.then(function () { out.splice(out.indexOf(sent), 1); });
}
var relayOut = {};
// relayAnswered(): true once the relay has taken every send of this page for the graphic still out.
function relayAnswered(graphic) {
  return Promise.all(relayOut[graphic] || []).then(function (all) { return all.every(function (ok) { return ok; }); });
}

${MATCH_CLOCK_PAGE_JS}
${RELAY_FOLLOW_PAGE_JS}
var refusals = relayFollowers(GRAPHICS);
relayReady.push(refusals.start);
${ADJUSTED_VALUE_PAGE_JS}
${NUMBER_COMMA_PAGE_JS}
${FIELD_TABLE_PAGE_JS}${NAME_BOX_PAGE_JS}

function el(tag, attrs, kids) {
  var e = document.createElement(tag);
  for (var k in (attrs || {})) { if (k === 'class') e.className = attrs[k]; else e.setAttribute(k, attrs[k]); }
  (kids || []).forEach(function (c) { e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
  return e;
}

function live() { return document.getElementById('live').checked; }

function clamp(c, n) {
  if (c.min != null) n = Math.max(c.min, n);
  if (c.max != null) n = Math.min(c.max, n);
  return n;
}

// One card per graphic, each with its OWN channel, state and controls — a show drives its
// graphics independently (the bug stays up while the lower third changes hands).
var connected = 0;
GRAPHICS.forEach(function (g) {
  // ── The EVENT LOG (Phase 5): every command this panel sends, timestamped, in
  // localStorage per channel. It is what makes refresh survivable in both directions:
  // a reloaded PANEL seeds its fields and state chip from the log instead of the
  // definition defaults, and a reloaded GRAPHIC announces itself ('graphic-online') and
  // is rebuilt from it — the latest data first, then a snap to the last known state
  // (reset is two operations, and recovery is both). The log keeps a capped history of
  // sent commands (transition history; later undo) plus the merged latest data and the
  // last state the graphic reported.
  var logKey = 'noacg-log-' + g.channel;
  var log = null;
  try { log = JSON.parse(localStorage.getItem(logKey) || 'null'); } catch (e) { /* fresh */ }
  if (!log || log.v !== 1) log = { v: 1, seq: 0, sent: [], data: null, state: null };
  function persistLog() { try { localStorage.setItem(logKey, JSON.stringify(log)); } catch (e) { /* full — the show goes on un-logged */ } }
  function record(msg) {
    log.seq++;
    log.sent.push({ seq: log.seq, at: new Date().toISOString(), msg: msg });
    if (log.sent.length > 200) log.sent.splice(0, log.sent.length - 200);
    if (msg.t === 'update') log.data = Object.assign({}, log.data || {}, msg.data);
    // An accepted event applies its payload through the same field path as an update, so
    // the log's "latest data" must carry it or recovery would rebuild pre-event values.
    // One this page knew the graphic would drop is marked (sendEvent) and left out.
    if (msg.t === 'event' && msg.payload && !msg.refused) log.data = Object.assign({}, log.data || {}, msg.payload);
    persistLog();
  }

  // State: current value per field — the definition defaults, overlaid with the log's
  // latest sent data so a reloaded panel resumes where the operator left off.
  var state = {};
  g.controls.forEach(function (c) { state[c.key] = c.value; });
  if (log.data) { for (var k in log.data) { if (state[k] !== undefined) state[k] = log.data[k]; } }

  // Transport 1: BroadcastChannel to a graphic on the SAME machine.
  var ch = (typeof BroadcastChannel !== 'undefined') ? new BroadcastChannel(g.channel) : null;
  if (ch) connected++;

  // Transport 2 (optional): Supabase Realtime — drive a graphic on ANY device. Send-only,
  // via the stateless REST broadcast endpoint (no socket/join needed for a sender). Public
  // channel + publishable key; the TOPIC is a shared secret.
  function sendRemote(msg) {
    if (!g.remote) return;
    fetch('https://' + g.remote.ref + '.supabase.co/realtime/v1/api/broadcast', {
      method: 'POST',
      headers: { apikey: g.remote.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ topic: g.remote.topic, event: 'control', payload: msg, private: false }] })
    }).catch(function () { /* offline / blocked — the local BroadcastChannel path still works */ });
  }

  function post(msg, failed) {
    if (ch) ch.postMessage(msg);
    sendRemote(msg);
    if (msg.t !== 'hello') { sendRelay(g.name, msg, failed); record(msg); awaitAnswer(); }
  }
  // The snap back to a reported state. Beside its pose ride a score board's scoring team (awards,
  // #1908) and whom a lit row's number found (lit, #4760): without them the reloaded graphic asks
  // again and lights another one (#5161). Only a plain object, as outputRecovery.ts reportedSnap.
  function snapBack(reported) {
    var msg = { t: 'snap', snap: reported.groups };
    ['awards', 'lit'].forEach(function (key) {
      var value = reported[key];
      if (value && typeof value === 'object' && !Array.isArray(value)) msg[key] = value;
    });
    return msg;
  }
  // PREPARED vs PUBLISHED: with Live off, edits stay in this panel (staged — the badge
  // says so) and go on air only on an explicit ✎ Update / ▶ Play. Nothing airs merely
  // because it was typed.
  var lastSent = {};
  for (var sk in state) lastSent[sk] = state[sk];
  var stagedChip = null;
  function paintStaged() {
    if (!stagedChip) return;
    var dirty = false;
    for (var dk in state) { if (state[dk] !== lastSent[dk]) { dirty = true; break; } }
    stagedChip.style.display = dirty && (!sendsAsTyped() || Object.keys(waiting).length > 0) ? 'inline' : 'none';
  }
  // CLEAR ALL EMPTIES THE TABLE HERE AND NEVER ON AIR. An Update carries every value, so with Live
  // on the next letter typed would send the emptied table with it: until the operator presses
  // ✎ Update or ▶ Play, nothing goes as it is typed (held). cleared keeps what each emptied cell
  // held until something is written in it: Undo brings that back, and an ⚡ press that counts from
  // such a cell counts from what air was sent (baseOf).
  var held = false;
  var cleared = {};
  // Lists whose box holds rows that a button's press left staged: until they are sent, a button works from air.
  var unsent = {};
  function sendsAsTyped() { return live() && !held; }
  // What stands in the boxes and was not sent. Only read, and only by a page around this one: NoaCG Creator
  // takes it along when the graphic goes to a production.
  g.typedNow = function () {
    var typed = {};
    for (var k in state) if (state[k] !== lastSent[k]) typed[k] = state[k];
    return typed;
  };
  // A ROW OF A RANKING GOES OUT WHEN IT IS LEFT, not letter by letter: a 12 typed as 1 and 2 would throw a
  // team to the bottom and back on air. waiting names the lists with such a row. The log keeps them apart
  // from the data it replays to a graphic, so a reload brings them back staged (below).
  var waiting = {};
  function keepWaiting() {
    var any = Object.keys(waiting).length > 0;
    if (!any && !log.typed) return;
    log.typed = {};
    for (var k in waiting) log.typed[k] = state[k];
    if (!any) delete log.typed;
    persistLog();
  }
  function rowLeft(field) { if (waiting[field] && sendsAsTyped()) press(sendTyped); }
  // SO DOES A BOX THAT SETS A CLOCK (#4579), when it is left or on Enter: a length of 10 typed over with 15
  // would be 1 on its way and end the count on air. What is typed in another box meanwhile goes without
  // it (withheld). Emptied, it is no value: the state keeps what the box held before this edit
  // (beforeEdit), or, where that was sent, what was sent last, and the box shows it again when left.
  var SETS_CLOCK = g.setsClock || [];
  var withheld = {};
  var beforeEdit = {};
  function clockBox(key, input, shown) {
    var empties = SETS_CLOCK.indexOf(key) !== -1;
    if (!empties && key !== g.startTime) return false;
    input.oninput = function () {
      if (beforeEdit[key] === undefined) beforeEdit[key] = state[key] === lastSent[key] ? null : state[key];
      if (!empties || !noClockValue(input.value)) { onChange(key, input.value, true); return; }
      state[key] = beforeEdit[key] === null ? lastSent[key] : beforeEdit[key];
      if (beforeEdit[key] === null) { delete waiting[key]; delete typedAt[key]; }
      keepWaiting();
      paintStaged();
    };
    input.onchange = input.onblur = function () {
      if (onlyWindowLeft(input)) return;
      delete beforeEdit[key];
      if (empties && noClockValue(input.value)) input.value = shown(state[key]);
      if (!waiting[key] || !sendsAsTyped()) return;
      delete waiting[key];
      press(sendTyped);
    };
    // No change is reported for a value that was there when another window came in front.
    input.onkeydown = function (e) { if (e.key === 'Enter') input.onchange(); };
    return true;
  }
  // A list is one box for many cells: what was typed in it since stays when Undo brings back the rest.
  var lists = {};
  g.controls.forEach(function (c) { if (c.list) lists[c.key] = c; });
  // As after Clear all, nothing goes out as it is typed until the operator has seen it and pressed Update.
  for (var tk in log.typed || {}) if (lists[tk] && log.typed[tk] !== state[tk]) { state[tk] = log.typed[tk]; waiting[tk] = true; held = true; }
  // A clock's half typed time does not come back, so it does not stay in the log either: NoaCG Creator reads it there.
  keepWaiting();
  function clearTable(empty) {
    if (holds(function () { clearTable(empty); })) return;
    var any = false;
    for (var k in empty) {
      if (state[k] === empty[k]) continue;
      cleared[k] = cleared[k] === undefined ? state[k] : lists[k] ? takenList(lists[k], cleared[k], state[k]) : cleared[k];
      setText(k, empty[k]);
      any = true;
    }
    if (!any) return;
    held = true;
    for (var w in empty) delete waiting[w];
    keepWaiting();
    rebuildFields();
    paintStaged();
  }
  // The press that brings an emptied table back, or null while nothing in it is to come back.
  function undoOf(empty) {
    for (var k in empty) if (cleared[k] !== undefined) return function () { undoTable(empty); };
    return null;
  }
  function undoTable(empty) {
    if (holds(function () { undoTable(empty); })) return;
    for (var k in empty) if (cleared[k] !== undefined) { setText(k, lists[k] ? restoredList(lists[k], cleared[k], state[k]) : cleared[k]); delete cleared[k]; }
    held = false;
    for (var h in state) if (state[h] !== lastSent[h]) held = true;
    keepWaiting();
    rebuildFields();
    paintStaged();
  }
  function baseOf(key) { return cleared[key] !== undefined || unsent[key] ? lastSent[key] : state[key]; }
  // What is sent as it is typed, unless a Clear all ahead of it has emptied a table by its turn.
  function sendTyped() {
    if (held) return;
    for (var k in waiting) if (SETS_CLOCK.indexOf(k) !== -1 || k === g.startTime) withheld[k] = true;
    try { sendUpdate(); } finally { withheld = {}; }
  }
  function sendUpdate() {
    // A COPY, not the live state object. log.sent keeps the message it was handed, so sending
    // the state object itself put a live reference into the transition history: a later edit rewrote
    // what the log said had already been sent, and persistLog wrote the rewrite to disk.
    var snapshot = {};
    for (var k in state) snapshot[k] = withheld[k] ? lastSent[k] : state[k];
    waiting = Object.assign({}, withheld);
    keepWaiting();
    sendClocked({ t: 'update', data: snapshot });
    for (var uk in state) if (!withheld[uk]) { lastSent[uk] = state[uk]; delete beforeEdit[uk]; }
    unsent = {};
    held = false;
    paintStaged();
  }
  // An edit of a list takes the box that names a row of it along (litNames.ts).
  function setText(field, value) {
    var was = state[field];
    state[field] = value;
    g.controls.forEach(function (c) {
      if (!c.names || c.names.list !== field) return;
      state[c.key] = litBoxes.follow(g.channel + ':' + c.key, String(was || ''), String(value || ''), String(state[c.key] || ''), c.names.reading, onAirHere());
      if (repaint[c.key]) repaint[c.key]();
    });
  }
  function onChange(field, value, waits) {
    if (ranOut(field, Date.now()) !== null) typedAfterEnd[field] = lastSent[field];
    setText(field, value);
    if (turns.length > 0 && !inTurn) typedAt[field] = ++typing;
    if (!lists[field]) delete cleared[field];
    if (sendsAsTyped() && !waits) { press(sendTyped); return; }
    if (waits && live()) waiting[field] = true;
    if (waiting[field]) keepWaiting();
    paintStaged();
  }
  // Per-field repainters for a value the PANEL moved itself (an event's adjust) - registered by
  // the controls that can show one; a field with none simply keeps its box.
  var repaint = {};

  // ── The clock verbs. CLOCK is this graphic's clock spec, or null for the graphics that carry
  // no clock — which is most of them. The arithmetic and the decision are the shared block above
  // (control/matchClockPageJs.ts); what follows is where this page keeps the clock and sends it.
  var CLOCK = g.clock || null;
  // The clocks whose wire value lives in the field itself: a native one and every declared one (#769).
  var FIELD_CLOCKS = clocksInFields(g);
  var clockInput = null;               // the operator's correction box, so a banked time repaints
  var clockBoxes = {};                 // the same boxes of FIELD_CLOCKS, by field
  // AN IMPORTED CLOCK'S VALUE ON THE WIRE, as last sent (#1887). Its value carries its length and
  // what the cue last sent, so the field the operator types stays the plain time and this is what
  // the graphic is sent, as the hosted renderer sends it. Back from the log on a reload, where the
  // box is given the time the cue last sent. A native clock keeps its value in the field itself.
  // ON A LOCAL RELAY, ANOTHER PAGE MAY MOVE THE CLOCK (the production controller, another panel),
  // so the card follows the clock rows of the relay's log, the whole log at boot and then as it
  // grows (clockFollower, the shared block above): a Pause pressed here then banks the time the
  // clock really stands at, and a send the relay refuses never becomes the clock.
  var clock = clockFollower(CLOCK && CLOCK.events && log.data ? log.data[CLOCK.field] : undefined);
  var clockRead = clockSlots(clock.held);
  if (clockRead) { state[CLOCK.field] = clockRead.sent; lastSent[CLOCK.field] = clockRead.sent; }
  // A clock value this card puts on the relay; answers what to call if the relay refuses it.
  function noteClockSent(value) {
    return relayOk && clockSlots(value) ? clock.sent(value) : undefined;
  }
  function followRelayClock(row) {
    var m = row.msg || {};
    if (row.graphic !== g.name || (row.stream && row.stream !== 'program')) return;
    if (m.t !== 'update' || !m.data || m.data[CLOCK.field] === undefined || !clockSlots(m.data[CLOCK.field])) return;
    clock.row(m.data[CLOCK.field]);
    followClockBox();
  }
  // THE TIME BOX FOLLOWS THE SHARED CLOCK (#2110). What the clock last sent becomes what this card
  // last sent, so a later ✎ Update (a score's, say) resends that time and moves nothing, instead of
  // reading the box's older time as a correction and putting it back on air. A time the operator
  // has typed and not yet sent stays in the box, staged.
  function followClockBox() {
    var read = clockSlots(clock.held);
    if (!read || read.sent === lastSent[CLOCK.field]) return;
    var staged = state[CLOCK.field] !== lastSent[CLOCK.field];
    lastSent[CLOCK.field] = read.sent;
    if (!staged) {
      state[CLOCK.field] = read.sent;
      if (clockInput && !emptiedByHand(clockInput)) clockInput.value = read.sent;
    }
    paintStaged();
  }
  // A PRESS DURING THE BOOT READ WAITS FOR IT, as on the production controller (#2074): until the
  // card has read the whole relay log it does not know where the clock stands, and a press would
  // work from the design's start time over a clock another page is running. The press runs at
  // once, so its messages carry the values of that moment, but they are held (collecting) and
  // sent through the clock, in order, as soon as the read is done (sendClocked).
  var booting = false;
  var collecting = null;
  var waitingPresses = [];
  function press(run) { if (!holds(run)) pressNow(run); }
  function pressNow(run) {
    if (!booting) { relayPress(run); return; }
    collecting = [];
    try { run(); } finally {
      waitingPresses.push(collecting);
      collecting = null;
    }
  }
  // A ⚡ PRESS READS THE RELAY'S LOG FIRST (#4570). A graphic with a clock refuses a press its machine
  // has no arrow for, and one it refused must move nothing here: its 45:00 went on air with the next
  // Stop. Over the relay the graphic cannot answer, so the page follows it from the log (refusals, the
  // shared block above), read to its head once the relay has this page's own sends. Meanwhile the
  // presses after it wait their turn, each with what the boxes held when it was made; an Out does not
  // (releaseTurns). With no relay, a log that cannot be read in time or any doubt, the press counts.
  var turns = [];
  var inTurn = false;
  var pressedAt = 0;                   // the instant of the press whose turn it is
  var typedAt = {};                    // field -> which change of a box, counted while presses wait
  var typing = 0;
  function holds(run) {
    if (inTurn || turns.length === 0) return false;
    addTurn(run, false);
    return true;
  }
  function addTurn(run, reads) {
    turns.push({ run: run, reads: reads, at: Date.now(), typing: typing, boxes: Object.assign({}, state), waits: Object.assign({}, waiting) });
  }
  function pressEvent(e) {
    if (!relayOk || !refusals.follows(g.name)) { sendEvent(e, false); return; }
    addTurn(function (known) { sendEvent(e, known); }, true);
    if (turns.length === 1) nextTurn();
  }
  function nextTurn() {
    var turn = turns[0];
    if (!turn) return;
    var go = function (known) {
      if (turns[0] !== turn) return;   // an Out has sent it already
      clearTimeout(late);
      turns.shift();
      runTurn(turn, known);
      nextTurn();
    };
    var late;
    if (!turn.reads) { go(false); return; }
    late = setTimeout(function () { go(false); }, RELAY_READ_CAP_MS);
    relayAnswered(g.name).then(function (ok) { return ok && refusals.look(); }).then(go, function () { go(false); });
  }
  function runTurn(turn, known) {
    // What was typed after the press stays typed, and staged.
    var typed = {};
    var waits = Object.assign({}, waiting);
    var edits = Object.assign({}, beforeEdit);
    var aired = Object.assign({}, lastSent);
    var was = {};
    for (var k in state) {
      if (typedAt[k] > turn.typing) {
        typed[k] = state[k];
        state[k] = turn.boxes[k];
        // A value left before this turn was made is sent with it, also while the next one is typed.
        if (turn.waits[k]) waiting[k] = true; else delete waiting[k];
      }
      was[k] = state[k];
    }
    inTurn = true;
    pressedAt = turn.at;
    try { turn.run(known); } finally {
      inTurn = false;
      pressedAt = 0;
      // A figure it moved is what the presses after it count from.
      turns.forEach(function (after) {
        for (var m in state) if (state[m] !== was[m] && after.boxes[m] === was[m]) after.boxes[m] = state[m];
      });
      for (var t in typed) {
        state[t] = typed[t];
        // Still being typed: it goes when its box is left, and what it held before is as it was, or
        // what this turn has sent.
        if (waits[t]) waiting[t] = true; else delete waiting[t];
        if (edits[t] !== undefined) beforeEdit[t] = lastSent[t] === aired[t] ? edits[t] : null;
        if (repaint[t]) repaint[t]();
        var box = clockBoxes[t] || (CLOCK && t === CLOCK.field ? clockInput : null);
        if (box && !emptiedByHand(box)) box.value = clockPlain(typed[t]);
      }
      keepWaiting();
      paintStaged();
    }
  }
  // An Out goes at once, with the presses made before it, in one request.
  function releaseTurns(run) {
    relayPress(function () {
      while (turns.length > 0) runTurn(turns.shift(), false);
      pressNow(run);
    });
  }
  if (CLOCK && CLOCK.events) relayReady.push(function () {
    var cursor = 0;
    var walking = true;
    var walked = function (at) { cursor = at; walking = false; followClockBox(); };
    booting = true;
    // Held presses go once the read is done, or after RELAY_BOOT_READ_CAP_MS if a read hangs.
    var sendHeld = function () {
      if (!booting) return;
      booting = false;
      var presses = waitingPresses;
      waitingPresses = [];
      presses.forEach(function (held) {
        relayPress(function () {
          held.forEach(function (h) {
            var read = h.untouched ? clockSlots(clock.held) : null;
            if (read) h.msg.data[CLOCK.field] = read.sent;
            sendClocked(h.msg, h.at);
          });
        });
      });
    };
    relayLogWalk(0, followRelayClock, function (at) { walked(at); sendHeld(); });
    setTimeout(sendHeld, RELAY_BOOT_READ_CAP_MS);
    setInterval(function () {
      clock.settle(null);
      followClockBox();
      if (walking) return;
      walking = true;
      relayLogWalk(cursor, followRelayClock, walked);
    }, 1000);
  });
  // Send one command with the clock's value written around it, in the order and by the decision
  // of the wire (clockAfterUpdate and clockRowStep, the shared block above, pinned to
  // matchClockWire.ts): the origin BEFORE a start or a duration's Take, so the runtime adopts it
  // instead of minting one; the banked time AFTER a hold, a reset, an Out or a running correction.
  // Reset banks what the RUNTIME returns to, never what the element happens to read.
  // "at" is the press's own instant; a press held during the boot read keeps the one it was made at.
  function sendClocked(msg, at) {
    // Held during the boot read. A clock time the operator did not touch is the box's boot value,
    // not a correction: it takes the clock's own last-sent time once the read has found it.
    if (collecting) {
      var untouched = !!(CLOCK && CLOCK.events && msg.t === 'update' && msg.data && msg.data[CLOCK.field] !== undefined && msg.data[CLOCK.field] === lastSent[CLOCK.field]);
      collecting.push({ msg: msg, untouched: untouched, at: pressedAt || Date.now() });
      return;
    }
    if (at === undefined) at = pressedAt || Date.now();
    if (!CLOCK || !CLOCK.events) { sendRow(msg, at); return; }
    // A send of this card's that never came back stops counting before the clock is read.
    clock.settle(null);
    // A duration never taken holds its start time off air until its first Take (#2117).
    clock.held = clockHeldBefore(CLOCK, clock.held, onAirHere());
    if (msg.t === 'update' && msg.data && msg.data[CLOCK.field] !== undefined) {
      clock.held = clockAfterUpdate(clock.held, msg.data[CLOCK.field], CLOCK.stopsAt);
      msg.data[CLOCK.field] = clock.held;
      var failed = noteClockSent(clock.held);
    }
    var effect = clockRowStep(CLOCK, msg, clock.held, at);
    if (effect && effect.when === 'before') applyClock(effect.value);
    sendRow(msg, at, failed);
    if (effect && effect.press) post({ t: 'event', event: effect.press });
    if (effect && effect.when === 'after') applyClock(effect.value);
  }
  // Bank the clock's new value onto the wire, which is what puts it in the log this panel replays
  // when a rebooted graphic announces itself. That replay IS the recovery. An imported clock's field
  // keeps the plain time, since its Update is folded into what is held.
  function applyClock(value) {
    var data = {};
    data[CLOCK.field] = value;
    clock.held = value;
    post({ t: 'update', data: data }, noteClockSent(value));
  }
  // Send one command with what it does to FIELD_CLOCKS. Their values also go into the field state, so
  // every later ✎ Update re-sends them (a STAMPED value is idempotent, where a raw counter snapshot
  // pulled the clock backwards on every score bump).
  // An Update's typed time is judged against the value last sent, which still says when it ran.
  function sendRow(msg, at, failed) {
    msg = clocksTypedAfterEnd(FIELD_CLOCKS, msg, function (field) { return lastSent[field]; }, at, function (field) { return typedAfterEnd[field] === lastSent[field]; });
    var stands = msg.t === 'update' ? lastSent : state;
    var step = clockVerbRows(FIELD_CLOCKS, msg, function (field) { return stands[field]; }, at, function (field) { return lastSent[field]; });
    step.rows.forEach(function (row) { post(row, row === step.row ? failed : undefined); });
    for (var field in step.values) {
      // Held by the match clock's own end (#4535) under a time typed here and not sent: that stays staged.
      // An Update sends what is typed, so it leaves nothing staged.
      if ((msg.t === 'update' ? waiting[field] : step.values[field] === step.stopped[field]) && state[field] !== lastSent[field]) { lastSent[field] = step.values[field]; paintStaged(); continue; }
      state[field] = step.values[field];
      lastSent[field] = state[field];     // it just aired: not staged
      delete beforeEdit[field];
      delete waiting[field];
      // Never under the hands of an operator typing with Live on.
      var timeBox = clockBoxes[field];
      if (timeBox && !emptiedByHand(timeBox) && !(msg.t === 'update' && timeBox === document.activeElement)) timeBox.value = clockPlain(state[field]);
      paintStaged();
    }
    keepWaiting();
  }

  // By field, the value last sent that a time was typed over once its clock had ended (#4952). A saved
  // entry's time, or one typed before the end, is not in here: equal to the time last sent it is a resend.
  var typedAfterEnd = {};
  // When the clock in this field ended by itself, or null (clockRanOut, the shared block above).
  function ranOut(field, at) {
    var clock = FIELD_CLOCKS.filter(function (c) { return c.field === field; })[0];
    return clock ? clockRanOut(clock, FIELD_CLOCKS, function (f) { return lastSent[f]; }, at) : null;
  }
  // A CLOCK THAT ENDED BY ITSELF SHOWS WHERE IT STANDS (#4952), 0:00 or its stop time: no press says so.
  // Only the box is written. What the next press or Update sends stays the value on the wire.
  if (FIELD_CLOCKS.some(clockEndsItself)) setInterval(function () {
    var now = Date.now();
    FIELD_CLOCKS.forEach(function (clock) {
      var box = clockBoxes[clock.field];
      if (!box || box === document.activeElement || state[clock.field] !== lastSent[clock.field] || ranOut(clock.field, now) === null) return;
      box.value = clockValueAt(lastSent[clock.field], clock.countsDown, now, clock.stopsAt);
    });
  }, 500);

  // The lists whose columns another field names, by that field (headedBox).
  var followers = {};
  function buildControl(c) {
    // The box carries its key and a hidden TOO LONG mark, painted by paintOverflow() below —
    // rebuilding a control to show a warning would take the focus out of the box being typed
    // into, which is the one place an operator is looking when it appears.
    var overMark = el('b', { class: 'over-mark', title: ${jsonForScript(OVERFLOW_FIELD_HINT)} }, [
      ' \\u26A0 ' + ${jsonForScript(OVERFLOW_FIELD_MARK)},
    ]);
    overMark.style.display = 'none';
    var wrap = el('div', { class: 'field', 'data-key': c.key }, [el('label', {}, [c.label, overMark])]);
    var v = state[c.key];
    if (c.kind === 'number') {
      var input = el('input', { type: 'number', class: 'num-input' });
      // No value is an empty box, as the graphic shows it: a 0 here would be one nobody set.
      var shown = function (value) { return value == null ? '' : value; };
      input.value = shown(v);
      if (!clockBox(c.key, input, shown)) input.oninput = function () { onChange(c.key, input.value); };
      // An ⚡ event that ADJUSTS this figure (a goal's +1) writes the state and asks the box to
      // repaint - the box is the operator's only view of the number the press just aired.
      repaint[c.key] = function () { input.value = shown(state[c.key]); };
      var minus = el('button', { class: 'step', 'data-held-runs': '' }, ['−']);
      var plus = el('button', { class: 'step', 'data-held-runs': '' }, ['+']);
      // A declared step fixes the increment; a field that declares none (every SPX number
      // field) lets the operator pick the bump size — the same rule the in-app control uses.
      var stepBox = el('input', { type: 'number', title: 'How much + and - change the value' });
      stepBox.value = String(c.step != null ? c.step : 1);
      var stepWrap = el('label', { class: 'stepsize' }, [el('span', {}, ['step']), stepBox]);
      // Counted from what the presses before it leave, so it takes its turn after them.
      function bump(dir) {
        if (holds(function () { bump(dir); })) return;
        var s = c.step != null ? c.step : (parseFloat(stepBox.value) || 1);
        // 12.50 stays two decimals, at the field's own limit too.
        var next = adjustedValue(state[c.key], dir * s, c.pressMin);
        var kept = clamp(c, Number(next));
        input.value = kept === Number(next) ? next : /\\.\\d\\d$/.test(next) && Number(kept.toFixed(2)) === kept ? kept.toFixed(2) : String(kept);
        delete waiting[c.key];
        keepWaiting();
        onChange(c.key, input.value);
      }
      minus.onclick = function () { bump(-1); };
      plus.onclick = function () { bump(1); };
      var kids = [minus, input, plus];
      if (c.step == null) kids.push(stepWrap);
      wrap.appendChild(el('div', { class: 'row' }, kids));
    } else if (c.kind === 'lines') {
      var drawLines = function () {
        if (c.list && c.list.columns.length > 0) {
          var list = listTable({
            columns: c.list.columns, reading: c.list.reading, text: state[c.key] || '', order: c.list.order, orderKey: g.channel + ':' + c.key,
            changed: function (text, waits) { onChange(c.key, text, waits); },
            left: function () { rowLeft(c.key); },
            clear: c.list.clears && function () { clearTable(emptiedList(c, state[c.key])); }, undo: undoOf(emptiedList(c, state[c.key]))
          });
          repaint[c.key] = function () { list.paint(state[c.key] || ''); };
          return list.element;
        }
        var ta = el('textarea', { placeholder: 'one entry per line' });
        ta.value = state[c.key] || '';
        ta.oninput = function () { onChange(c.key, ta.value); };
        // An ⚡ event that ADDS a line to this list (a puzzle's Reveal letter) or takes one back
        // writes the state and asks the box to repaint, exactly as a number's adjust does.
        repaint[c.key] = function () { ta.value = state[c.key] || ''; };
        return ta;
      };
      if (c.list && c.list.headings) {
        var headed = headedBox(c, function () { return state[c.list.headings]; }, drawLines);
        followers[c.list.headings] = headed.follow;
        wrap.appendChild(headed.element);
      } else wrap.appendChild(drawLines());
    } else if (c.kind === 'select') {
      var opts = c.options || [];
      // The in-app control's rule, kept in step: a SHORT constrained choice (a quiz's A/B/C/D)
      // renders as segmented buttons; longer lists keep the dropdown.
      var segmented = opts.length > 0 && opts.length <= 5 && opts.every(function (o) { return String(o.label).length <= 4; });
      if (segmented) {
        var seg = el('div', { class: 'seg' });
        opts.forEach(function (o) {
          var b = el('button', { type: 'button' }, [o.label]);
          if (o.value === v) b.className = 'on';
          b.onclick = function () {
            for (var n = seg.firstChild; n; n = n.nextSibling) n.className = '';
            b.className = 'on';
            onChange(c.key, o.value);
          };
          seg.appendChild(b);
        });
        // A set on a select (a survey's Reveal 3 writing "on") lands in the state; the lit
        // segment has to follow, or the panel shows a row still hidden while air shows it.
        repaint[c.key] = function () {
          for (var n = seg.firstChild, i = 0; n; n = n.nextSibling, i++) n.className = opts[i] && opts[i].value === state[c.key] ? 'on' : '';
        };
        wrap.appendChild(seg);
      } else {
        var sel = el('select');
        opts.forEach(function (o) { var opt = el('option', { value: o.value }, [o.label]); if (o.value === v) opt.selected = true; sel.appendChild(opt); });
        sel.onchange = function () { onChange(c.key, sel.value); };
        repaint[c.key] = function () { sel.value = state[c.key] || ''; };
        wrap.appendChild(sel);
      }
    } else if (c.kind === 'toggle') {
      var cb = el('input', { type: 'checkbox', style: 'width:auto' });
      cb.checked = (v === '1' || v === 'true');
      cb.onchange = function () { onChange(c.key, cb.checked ? '1' : '0'); };
      wrap.appendChild(el('label', { class: 'row' }, [cb, 'enabled']));
    } else if (c.kind === 'color') {
      var col = el('input', { type: 'color', style: 'width:44px;flex:0 0 auto' });
      col.value = /^#/.test(v) ? v : '#000000';
      var txt = el('input', { type: 'text' }); txt.value = v || '';
      col.oninput = function () { txt.value = col.value; onChange(c.key, col.value); };
      txt.oninput = function () { onChange(c.key, txt.value); };
      wrap.appendChild(el('div', { class: 'row' }, [col, txt]));
    } else if (c.kind === 'image') {
      // Each entry is { value, label, src }: the LABEL is always the readable asset path, the
      // SRC is what this panel paints its thumbnail with, and the VALUE is what gets sent to
      // the graphic. They differ beside a single-file export, which has no images/ folder for
      // a relative path to resolve against — there the value and the src are the data: URL.
      var isel = el('select', { class: 'grow' });
      isel.appendChild(el('option', { value: '' }, ['None']));
      var byValue = {};
      g.images.forEach(function (a) {
        byValue[a.value] = a.src;
        var opt = el('option', { value: a.value }, [a.label]);
        if (a.value === v || a.label === v) opt.selected = true;
        isel.appendChild(opt);
      });
      var img = el('img', { class: 'thumb', alt: '' });
      function paint(val) { if (val) img.setAttribute('src', byValue[val] || val); else img.removeAttribute('src'); }
      paint(isel.value || v);
      isel.onchange = function () { paint(isel.value); onChange(c.key, isel.value); };
      wrap.appendChild(el('div', { class: 'row' }, [isel, img]));
    } else if (c.names) {
      var names = nameBox(c, g.channel + ':' + c.key, function () { return String(state[c.names.list] || ''); }, function () { return String(state[c.key] || ''); }, function (value) { onChange(c.key, value); }, holds);
      repaint[c.key] = names.paint;
      wrap.appendChild(names.element);
    } else {
      var t = el('input', { type: 'text' });
      // THE CLOCK FIELD HOLDS THE WIRE VALUE, which while the clock runs carries its origin
      // stamp ("45:00@1755600000000"). An operator reads and types the time alone, so the box
      // shows the plain half; typing into it replaces the whole value, which is exactly right —
      // a typed time is a correction, and a correction has no origin but the moment it lands.
      var isClock = !!CLOCK && c.key === CLOCK.field;
      t.value = isClock ? clockPlain(v) : (v || '');
      if (isClock) clockInput = t;
      if (FIELD_CLOCKS.some(function (other) { return other.field === c.key; })) {
        isClock = true;
        clockBoxes[c.key] = t;
        t.value = clockPlain(v);
      }
      if (!clockBox(c.key, t, clockPlain)) t.oninput = function () { onChange(c.key, t.value); };
      // A set that clears a text box (a puzzle's New puzzle emptying the guess) repaints it
      // too; the clock box is repainted by its own verbs and keeps its plain-time reading.
      if (!isClock) repaint[c.key] = function () { t.value = state[c.key] || ''; };
      wrap.appendChild(t);
      tellFollower(wrap, c.key, repaint, followers);
    }
    return wrap;
  }

  // ── The card ──
  var chip = el('span', { class: 'state-chip', title: "The graphic's current machine state" });
  stagedChip = el('span', { class: 'staged-chip', title: 'Edits staged in this panel. They are not on air until ✎ Update or ▶ Play.' }, ['● staged']);
  var card = el('div', { class: 'card' }, [el('h2', {}, [g.name, chip, stagedChip])]);

  // Machine event buttons, grouped by section. A button carries its payload fields' CURRENT
  // values, applied only if the machine accepts the event (the atomic multi-part change).
  // While we know the graphic's state (it answers on the channel), a button the machine
  // would drop is greyed; before the first answer everything is enabled and the structural
  // guard decides.
  var machineState = log.state; // last known — honest until the live graphic answers hello
  var eventBtns = [];
  // A choice's option ON AIR (#2849, controlModel.ts isShowing): its buttons all stay pressable,
  // so the graphic's answer names the ones its field shows (\`showing\`). Marked, and a press on
  // one sends nothing. Never off air, and never between a send and the answer after it: the
  // answer lags the send, and a stale mark must not swallow a press. Read only.
  // The graphic answers only when its state changes, so the wait also ends after 1.5 s.
  var unanswered = true;
  var answered = false;                // a graphic here has answered since the last send
  var answerWait = null;
  function awaitAnswer() {
    unanswered = true;
    answered = false;
    clearTimeout(answerWait);
    answerWait = setTimeout(function () { unanswered = false; paintMarks(); }, 1500);
    paintMarks();
  }
  function showingNow(ev) {
    if (unanswered || !machineState || !machineState.groups || !groupsOnAir(machineState.groups) || !legalNow(ev)) return false;
    return Object.prototype.toString.call(machineState.showing) === '[object Array]' && machineState.showing.indexOf(ev) !== -1;
  }
  function paintMarks() {
    eventBtns.forEach(function (entry) {
      var on = showingNow(entry.event);
      entry.btn.className = (entry.destructive ? 'destructive' : '') + (on ? ' active' : '');
      if (on) entry.btn.setAttribute('aria-pressed', 'true'); else entry.btn.removeAttribute('aria-pressed');
      entry.btn.title = on ? entry.label + ' is on air now' : '';
    });
  }
  // A state without .groups is a template's own hand-written noacgMachineState() - treat it
  // as "not answered yet" everywhere below rather than crashing the whole panel on it.
  function legalNow(ev) {
    if (!machineState || !machineState.groups) return true;
    var perGroup = g.legal[ev];
    if (!perGroup) return false;
    for (var gid in perGroup) {
      if (perGroup[gid].indexOf(machineState.groups[gid]) !== -1) return true;
    }
    return false;
  }
  function paintState() {
    if (machineState && machineState.groups) {
      // The author's NAMES, not the runtime's ids — the same line the app's chip shows.
      // g.stateNames is baked in at export (controlModel.ts machineStateNames); an id it does
      // not know falls back to itself, which is what a hand-edited machine gets.
      // Names only, never the group ids, however many groups run (see formatMachineState).
      var parts = [];
      for (var gid in machineState.groups) {
        var sid = machineState.groups[gid];
        // A one-state group is always in it and says nothing (formatMachineState).
        if (g.stateNames && g.stateNames[gid] && Object.keys(g.stateNames[gid]).length === 1) continue;
        parts.push((g.stateNames && g.stateNames[gid] && g.stateNames[gid][sid]) || sid);
      }
      chip.textContent = parts.join(' · ');
      chip.style.display = 'inline-block';
      // The red tally: 'main' is the lifecycle group on every template (a parallel group's
      // own state — an alert level, a language — says nothing about being on air).
      card.className = groupsOnAir(machineState.groups) ? 'card on-air' : 'card';
    }
    eventBtns.forEach(function (entry) { entry.btn.disabled = !legalNow(entry.event); });
    paintMarks();
  }
  function groupsOnAir(groups) {
    if (groups.main !== undefined) return groups.main !== 'off';
    for (var og in groups) { if (groups[og] !== 'off') return true; }
    return false;
  }
  // Whether the graphic is on air, as this card knows it: the state the graphic last reported,
  // else this card's own last ▶ Play or ■ Stop (a relay-driven graphic cannot answer).
  function onAirHere() {
    if (machineState && machineState.groups) return groupsOnAir(machineState.groups);
    for (var i = log.sent.length - 1; i >= 0; i--) {
      var t = log.sent[i].msg && log.sent[i].msg.t;
      if (t === 'play') return true;
      if (t === 'stop') return false;
    }
    return false;
  }
  // known: the relay's log has just been read, so a press the graphic refuses can be told (pressEvent).
  function sendEvent(e, known) {
    // The SAME rule as controlModel.ts eventPayload (this page ships without it): payload
    // fields ride at their current value; adjust fields (a goal's +1) ride moved by their
    // delta, counted from the current value (adjustedValue, carried above); set fields (a score
    // board's "New game") ride at the figure the control declares; add fields (a puzzle's "Reveal letter") ride with the source box's value appended as a line
    // unless it is already one, and remove fields with the last such line taken out - an empty
    // source, or a line the list does not hold, leaves the list off the wire. The new value is
    // written into the panel's own state + box - the press aired it, so it is what the next
    // press counts from and what every later ✎ Update re-sends.
    // It still goes out, marked: an output NoaCG Bridge has moved off the log may take it. Nothing of
    // it is kept here. A graphic in this browser that answers and takes it knows better.
    var refusal = known && !booting && !(answered && machineState && machineState.groups && legalNow(e.event))
      ? refusals.refusal(g.name, { t: 'event', event: e.event }, Date.now()) : null;
    var payload = null;
    (e.payload || []).forEach(function (key) {
      if (state[key] !== undefined) { payload = payload || {}; payload[key] = state[key]; }
    });
    // One writer for every road, so a new member of the family cannot arrive and forget to
    // repaint the box - which is the only half an operator can see.
    function stage(key, value) {
      payload = payload || {};
      payload[key] = value;
      if (refusal) return;
      // Rows typed in an emptied list and not sent yet stay in its box, staged.
      if (unsent[key] || (lists[key] && cleared[key] !== undefined && takenList(lists[key], cleared[key], state[key]) === state[key])) {
        var aired = String(lastSent[key]).split('\\n');
        // The rule writes the places, so a row air has under another place is not a typed one.
        var rule = lists[key].list.order;
        var bare = function (line) { return rule ? ordering.unplaced(line, lists[key].list.columns, rule) : line; };
        aired = aired.map(bare);
        var typed = String(state[key]).split('\\n').filter(function (line) { return aired.indexOf(bare(line)) === -1; });
        state[key] = typed.length > 0 ? restoredList(lists[key], value, typed.join('\\n')) : value;
        unsent[key] = state[key] !== value;
      } else state[key] = value;
      delete cleared[key];
      delete beforeEdit[key];
      if (repaint[key]) repaint[key]();
    }
    var adjust = e.adjust || {};
    for (var ak in adjust) {
      if (!Object.prototype.hasOwnProperty.call(adjust, ak)) continue;
      // On air a countdown's length counts from what was sent: its press is one minute of that count,
      // and a length typed and not sent is not part of it.
      var from = e.countLength === ak && onAirHere() ? lastSent[ak] : baseOf(ak);
      stage(ak, adjustedValue(from, adjust[ak], (e.min || {})[ak]));
    }
    var setTo = e.set || {};
    for (var sk in setTo) {
      if (!Object.prototype.hasOwnProperty.call(setTo, sk)) continue;
      stage(sk, setTo[sk]);
    }
    // The list's non-empty lines, trimmed - controlModel.ts listLines, restated.
    function listLines(value) {
      var out = [];
      String(value == null ? '' : value).split('\\n').forEach(function (line) { var l = line.trim(); if (l) out.push(l); });
      return out;
    }
    var addTo = e.add || {};
    for (var lk in addTo) {
      if (!Object.prototype.hasOwnProperty.call(addTo, lk)) continue;
      var addLine = String(state[addTo[lk]] == null ? '' : state[addTo[lk]]).trim();
      if (!addLine) continue;
      var added = listLines(baseOf(lk));
      if (added.indexOf(addLine) === -1) added.push(addLine);
      stage(lk, added.join('\\n'));
    }
    var removeFrom = e.remove || {};
    for (var rk in removeFrom) {
      if (!Object.prototype.hasOwnProperty.call(removeFrom, rk)) continue;
      var removeLine = String(state[removeFrom[rk]] == null ? '' : state[removeFrom[rk]]).trim();
      var kept = listLines(baseOf(rk));
      var at = removeLine ? kept.lastIndexOf(removeLine) : -1;
      if (at === -1) continue;
      kept.splice(at, 1);
      stage(rk, kept.join('\\n'));
    }
    if (refusal) {
      press(function () {
        post(payload ? { t: 'event', event: e.event, payload: payload, refused: true } : { t: 'event', event: e.event, refused: true });
        // An Interval a scorebug from before #3196 drops still stops its clock.
        if (refusal.press) sendClocked({ t: 'event', event: refusal.press });
      });
      return;
    }
    // A clock verb writes the clock's own value around the event (sendClocked).
    press(function () { sendClocked(payload ? { t: 'event', event: e.event, payload: payload } : { t: 'event', event: e.event }); });
    // The payload just aired those fields — they are no longer merely staged.
    if (payload) {
      for (var pk in payload) { lastSent[pk] = payload[pk]; if (!unsent[pk]) delete waiting[pk]; }
      keepWaiting();
      paintStaged();
    }
  }
  if (g.events.length > 0) {
    // ORDER, SECTION AND WORD come from the baked arrangement (controlModel arrangeControls, run
    // at generation time) rather than from a bucketing loop of this page's own - one rule, every
    // surface. A library graphic belongs to no production and so carries no profile, so here the
    // arrangement is always the author's own grouping and its pinned and hidden lists are empty.
    // "Actions" is the undeclared-section name on EVERY other surface; this page said "Events",
    // so the same graphic's same buttons sat under two different headings depending on which
    // panel an operator had open.
    var evHost = el('div', { class: 'events' });
    // By SCAN rather than by a map keyed on the name: an event id is the author's own word, and
    // a graphic with a control called 'constructor' would answer a function from an object map.
    var declaredFor = function (event) {
      var found = null;
      g.events.forEach(function (e) { if (e.event === event) found = e; });
      return found;
    };
    var eventRow = function (actions) {
      var row = el('div', { class: 'btns' });
      actions.forEach(function (a) {
        var e = declaredFor(a.event);
        if (!e) return;
        var btn = el('button', e.destructive ? { class: 'destructive' } : {}, ['⚡ ' + a.label]);
        btn.onclick = function () { if (!showingNow(e.event)) pressEvent(e); };
        row.appendChild(btn);
        // Every button goes on the legality list, whichever of the three lists it was drawn
        // from - a pinned or hidden control that stopped greying would be the profile changing
        // behaviour, which is the one thing it may never do.
        eventBtns.push({ event: e.event, btn: btn, label: a.label, destructive: !!e.destructive });
      });
      return row;
    };
    if (g.arranged.pinned.length > 0) evHost.appendChild(eventRow(g.arranged.pinned));
    g.arranged.sections.forEach(function (entry) {
      evHost.appendChild(el('div', {}, [el('h3', {}, [entry[0]]), eventRow(entry[1])]));
    });
    if (g.arranged.more.length > 0) {
      var more = el('details', {}, [el('summary', {}, ['More (' + g.arranged.more.length + ')'])]);
      more.appendChild(eventRow(g.arranged.more));
      evHost.appendChild(more);
    }
    card.appendChild(evHost);
  }

  // ── Saved ENTRIES: named data rows baked into the panel. Selecting one loads its values
  // into the fields (staged under the same Live rule as typing); ▶ plays the graphic with
  // it — the lower-third rundown flow: pick "Anna · Presenter", play, pick the next, play.
  var fieldHost = el('div', {});
  function boxOf(key) {
    var boxes = fieldHost.querySelectorAll('.field');
    for (var i = 0; i < boxes.length; i++) if (boxes[i].getAttribute('data-key') === key) return boxes[i];
    return null;
  }
  function rebuildFields() {
    while (fieldHost.firstChild) fieldHost.removeChild(fieldHost.firstChild);
    g.controls.forEach(function (c) { fieldHost.appendChild(buildControl(c)); });
    if (g.table) tabulateFields(fieldHost, g.controls, g.table, boxOf, function () { clearTable(g.table.cleared); }, undoOf(g.table.cleared));
    if (g.controls.length === 0) fieldHost.appendChild(el('p', {}, ['This graphic has no editable fields.']));
    // Loading an entry rebuilds every box, so the marks have to be put back — otherwise a
    // too-long entry loads looking clean until the graphic answers again a second later.
    paintOverflow();
  }
  if (g.entries.length > 0) {
    var entrySel = el('select', {});
    g.entries.forEach(function (en, i) { entrySel.appendChild(el('option', { value: String(i) }, [en.label])); });
    // The entry picked at the press, whatever is picked by its turn.
    function pressEntry(play) {
      var en = g.entries[parseInt(entrySel.value, 10)];
      if (en || play) press(function () { if (en) applyEntry(en, play); if (play) sendClocked({ t: 'play' }); });
    }
    function applyEntry(en, send) {
      for (var ek in en.values) { if (state[ek] !== undefined) { state[ek] = en.values[ek]; delete cleared[ek]; delete unsent[ek]; delete waiting[ek]; delete typedAfterEnd[ek]; delete beforeEdit[ek]; } }
      keepWaiting();
      rebuildFields();
      if (send || sendsAsTyped()) sendUpdate(); else paintStaged();
    }
    var entryPlay = el('button', { class: 'primary', title: 'Play the graphic with this entry' }, ['▶ Play entry']);
    entryPlay.onclick = function () { pressEntry(true); };
    var entryLoad = el('button', { title: 'Load this entry into the fields (airs on ✎ Update or ▶ Play unless live)' }, ['Load']);
    entryLoad.onclick = function () { pressEntry(false); };
    entrySel.onchange = entryLoad.onclick;
    var entriesWrap = el('div', { class: 'events' }, [el('h3', {}, ['Entries'])]);
    entriesWrap.appendChild(el('div', { class: 'row' }, [entrySel, entryLoad, entryPlay]));
    card.appendChild(entriesWrap);
  }
  // ── TOO LONG TO FIT (owner ruling 2026-08-23, docs/SVG_IMPORT_PLAN.md §3) ──────────────────
  // The graphic reports which values it could not make fit even at its readability floor
  // (noacgTextOverflow(), riding the same answer as the machine state). It is said here, on the
  // panel where the value is typed, because the alternative is finding out on air: the copy is
  // never cut and the artwork is never reshaped to hide it. Same warning, same words, as every
  // other operator surface (docs/CONTROL_PANEL_PARITY.md §4).
  var overflow = [];
  var overNote = el('p', { class: 'over-note' });
  overNote.style.display = 'none';
  card.appendChild(overNote);
  function paintOverflow() {
    var labels = {};
    g.controls.forEach(function (c) { labels[c.key] = c.label; });
    // A field this panel draws no box for cannot be shortened here, so warning about it would
    // only puzzle the operator.
    var shown = [];
    for (var i = 0; i < overflow.length; i++) {
      if (labels[overflow[i]] !== undefined && shown.indexOf(overflow[i]) === -1) shown.push(overflow[i]);
    }
    overNote.textContent = shown.length === 1
      ? '\\u26A0 ' + labels[shown[0]] + ' ' + ${jsonForScript(OVERFLOW_NOTE_ONE)}
      : '\\u26A0 ' + shown.length + ' ' + ${jsonForScript(OVERFLOW_NOTE_MANY)};
    overNote.style.display = shown.length ? 'block' : 'none';
    var boxes = fieldHost.querySelectorAll('.field');
    for (var b = 0; b < boxes.length; b++) {
      var key = boxes[b].getAttribute('data-key');
      var bad = !!key && shown.indexOf(key) !== -1;
      boxes[b].className = bad ? 'field field-over' : 'field';
      var mark = boxes[b].querySelector('.over-mark');
      if (mark) mark.style.display = bad ? 'inline' : 'none';
    }
  }
  rebuildFields();
  card.appendChild(fieldHost);

  var play = el('button', { class: 'primary' }, ['▶ Play']);
  var stop = el('button', {}, ['■ Stop']);
  // ✎ UPDATE, in the glossary's word (docs/CONTROL_LAYER.md "The operator verbs"): it pushes the
  // staged values to the live graphic without re-animating it. It was labelled "⟳ Take", the
  // glossary's word for values PLUS the entrance, which is ▶ Play on this panel.
  var upd = el('button', { title: 'Push the edited values to the live graphic without re-animating it' }, ['✎ Update']);
  var next = el('button', {}, ['» Next']);
  play.onclick = function () { press(function () { sendUpdate(); sendClocked({ t: 'play' }); }); };
  stop.onclick = function () { releaseTurns(function () { sendClocked({ t: 'stop' }); }); };
  upd.onclick = function () { press(sendUpdate); };
  next.onclick = function () { press(function () { sendClocked({ t: 'next' }); }); };
  card.appendChild(el('div', { class: 'actions' }, [play, stop, upd, next]));

  document.getElementById('cards').appendChild(card);
  paintState();
  paintStaged();

  if (ch) ch.onmessage = function (ev) {
    var m = ev.data || {};
    // The graphic answers every message (and 'hello') with its machine state — and, in the same
    // row, the values it could not make fit. A graphic that answers only one of the two still
    // answers: "over" rides alongside "state", never inside it.
    if (m.t === 'state') {
      if (m.over !== undefined) { overflow = m.over || []; paintOverflow(); }
      if (m.state) { machineState = m.state; log.state = m.state; unanswered = false; answered = true; persistLog(); paintState(); }
      if (m.state || m.over !== undefined) noteAnswer();
    }
    // A rebooted graphic (browser-source refresh, crash) announces itself: rebuild it from
    // the log — the latest data first (the data half of reset), then snap to the last known
    // state (the visual half; timers arm, recovery semantics), with the scoring team and the lit
    // competitor it reported. First boot has nothing logged and replays nothing.
    else if (m.t === 'graphic-online') relayPress(function () {
      if (log.data) post({ t: 'update', data: log.data });
      if (log.state && log.state.groups) post(snapBack(log.state));
      // Snap resets the graphic before composing the pose, clearing every inline style —
      // including the data layer's own (an image field with no picture hides itself inline).
      if (log.state && log.data) post({ t: 'update', data: log.data });
    });
  };
  if (ch) post({ t: 'hello' });
});

function paintStatus() {
  var elStatus = document.getElementById('status');
  if (relayOk) { elStatus.textContent = answeredAny ? 'local relay + graphic' : 'local relay connected'; return; }
  if (${jsonForScript(anyRemote)}) { elStatus.textContent = 'remote + local'; return; }
  if (connected === 0) { elStatus.textContent = 'BroadcastChannel unsupported'; return; }
  if (!answeredAny) { elStatus.textContent = 'waiting for a graphic…'; return; }
  elStatus.textContent = GRAPHICS.length === 1 ? 'connected: ' + GRAPHICS[0].channel : 'graphic connected';
}
paintStatus();
// Give a same-origin graphic a moment to answer the hello; silence after that means the
// pairing cannot work from where these files were opened — say so. (Relay hosting stands
// the banner down: its sends are legitimately one-way into OBS/vMix.)
setTimeout(function () {
  if (!answeredAny && !relayOk && !${jsonForScript(anyRemote)}) document.getElementById('nolisten').style.display = 'block';
}, 2500);
</script>
</body>
</html>`;
}
