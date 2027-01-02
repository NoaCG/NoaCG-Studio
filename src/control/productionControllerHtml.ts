// The PRODUCTION CONTROLLER — the operator surface an exported local-control package opens
// (the launcher's landing page), driven through the local relay's ordered log
// (export/local-relay/, protocol v1).
//
// It renders THE PLAYOUT DASHBOARD: docs/PLAYOUT_DASHBOARD.md is the binding design, shared
// with the in-app production page and the hosted control page. The three used to be three
// different products - this one had the monitors and a blue accent, the hosted one had no
// monitors at all - and a student who learned one could not operate another. A change here
// that is not in that doc is a divergence.
//
// PREVIEW/PROGRAM: "→ Preview" takes the selected cue onto the PREVIEW stream - only this
// page's PVW monitor follows it, so the operator checks the graphic without airing anything.
// "⟳ TAKE" sends the same cue to the PROGRAM stream: the OBS/vMix sources (loaded with
// ?stream=program) and the PGM monitor follow that one. Same rows, one `stream` field apart.
//
// TWO SPACE MODES (owner, 2026-09-10; docs/PLAYOUT_DASHBOARD.md §2 "Two Space modes"). The
// checkbox in the verb bar picks them, per browser, from the same localStorage key the React
// surfaces use. 'take' (default): selecting a cue previews it, SPACE airs it, SPACE again takes
// it off. 'preview-then-take': selecting previews nothing; SPACE puts the selected cue on the
// PREVIEW stream, SPACE again airs it, and SPACE on a live cue takes it off and leaves it on
// PREVIEW. `spaceAction` below is a copy of the table in `components/playoutKeys.ts` - a change
// to one is a change to both, in the same commit.
//
// Self-contained vanilla JS (no dependencies - it ships in a zip), same voice as
// controlPanelHtml.ts, whose emitGraphic it reuses so the two generated surfaces cannot
// disagree about a graphic's controls.

import type { EmittedGraphic } from './controlPanelHtml';
import { RELAY_POLL_MS } from './localReceiver';
import type { AppliedAppearance } from './cueAdjust';
import {
  OVERFLOW_FIELD_HINT,
  OVERFLOW_FIELD_MARK,
  OVERFLOW_NOTE_MANY,
  OVERFLOW_NOTE_ONE,
} from './controlModel';
import { ADJUSTED_VALUE_PAGE_JS } from './adjustedValue';
import { NUMBER_COMMA_PAGE_JS } from './numberComma';
import { FIELD_TABLE_PAGE_CSS, FIELD_TABLE_PAGE_JS } from './fieldTablePageJs';
import { NAME_BOX_PAGE_CSS, NAME_BOX_PAGE_JS } from './litNamesPageJs';
import { MATCH_CLOCK_PAGE_JS } from './matchClockPageJs';
import { LIVE_PRESS_PAGE_JS } from './livePress';
import { RELAY_FOLLOW_PAGE_JS } from './relayFollow';
import { ACTION_BUTTONS_PAGE_JS } from './actionButtons';
import { CARD_WORDS_PAGE_JS } from './cardWords';
import { CONTROLLER_CARDS_CSS, CONTROLLER_CARDS_JS } from './controllerCardsPageJs';
import type { ControllerCard } from './liveCard';
import { TAKE_BOUNCE_MS, TAKE_BOUNCE_PAGE_JS } from './takeBounce';
import { ASK_HOLD_PAGE_JS } from './askHoldPage';
import { HELD_ENTER_PAGE_JS } from './heldEnter';
import { HOLD_MS } from './phonePresses';
import { TAKE_TURNED_PAGE_JS, TURN_TIMES } from './takeTurned';
import {
  CONTROLLER_SPACE_MODE_KEY,
  PREVIEW_EMPTY_LABEL,
  SPACE_FACES,
  SPACE_MODE_TITLE,
  spaceActionTable,
} from './spaceMode';

/** One cue as the controller ships it: prepared data for one graphic of the pool. */
export interface EmittedCue {
  id: string;
  label: string;
  graphic: string;
  values: Record<string, string>;
  note: string;
  /** The lists whose order is set by hand at export (`ShowCue.handOrdered`): what the checkbox starts from. */
  handOrdered?: string[];
  /** It goes on air only when it is pressed (`ShowCue.onlyPressed`): the arrows pass it by. */
  onlyPressed?: true;
  /** A Take of it is held for a second (`ShowCue.askFirst`). */
  askFirst?: true;
  /** Place and size (docs/work-specs/playout-adjustments/spec.md, phase 1b), resolved at export:
   *  what this cue's Take and ✎ Update carry on the relay. Absent for a graphic nobody adjusted,
   *  whose rows then carry none (rule 2). */
  appearance?: AppliedAppearance;
}

export interface ControllerPayload {
  show: string;
  /** Each with the PLAYOUT LAYER its production assigned (docs/PLAYOUT_DASHBOARD.md §5). */
  /** `replaces`: the graphics a Take of this one takes off its layer (./ografOutcome.ts
   *  `layerPeers`), absent for none. */
  /** `source`: what an OBS or vMix source loads, relative to the relay's address. Absent for an OBS
   *  scene's settled file, which is loaded from the disk. */
  graphics: (EmittedGraphic & { file: string; layer: number; replaces?: string[]; source?: string })[];
  cues: EmittedCue[];
  /** The production's PINNED graphics (docs/work-specs/pinned-live-controls/spec.md), in pin
   *  order, by the names in graphics: their live blocks stay above the editor whatever cue is
   *  selected. Absent = none is pinned. */
  pinned?: string[];
  /** Their live cards (../export/controllerCards.ts), in pin order. */
  cards?: ControllerCard[];
  /** The PIN STRIP (docs/work-specs/show-control-surfaces/spec.md AC-7): the pinned cues this
   *  controller airs, by cue id in pin order, each a chip with its own Play and Out. Absent = none. */
  pinCues?: string[];
  /** The pins it cannot honour (folders, live candidate cues, ...), named once under the strip. */
  pinsLeftOut?: PinLeftOut[];
  /** Some cue of the production is timed: the rundown says that this controller takes every cue
   *  by hand (docs/RUNDOWN_AUTOMATION_PLAN.md §2.8). Absent = none is. */
  timedCues?: boolean;
  /** The design canvas the monitors letterbox into (the first graphic's, typically 1920×1080). */
  width: number;
  height: number;
  /** The graphics do not share one size. */
  mixedSizes?: true;
}

/** A pin the exported controller cannot honour, named under its strip with the reason. */
export interface PinLeftOut {
  name: string;
  why: string;
}

/** The one line under the strip that names what was left out. */
export function pinsLeftOutLine(left: readonly PinLeftOut[]): string {
  return `Left out here: ${left.map((p) => `${p.name} (${p.why})`).join(', ')}.`;
}

/** The strip and its note, at the top of the control area; nothing at all with nothing pinned (D4). */
function pinStripHtml(payload: ControllerPayload): string {
  const strip = payload.pinCues?.length ? '<div class="pin-strip" id="pin-strip" data-testid="pin-strip"></div>' : '';
  const left = payload.pinsLeftOut?.length ? `<p class="pin-left-out" data-testid="pin-left-out">${escapeHtml(pinsLeftOutLine(payload.pinsLeftOut))}</p>` : '';
  return strip + left;
}

function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** `cardCss`: styles/live-card.css as text, handed in by the export, for a page with cards. */
export function renderProductionControllerHtml(payload: ControllerPayload, cardCss = ''): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(payload.show)} · production controller</title>
<style>
  /* The dashboard's own tokens (docs/PLAYOUT_DASHBOARD.md). One accent: amber is preview and
     brand, RED means on air and nothing else may claim it. This page used to carry a blue
     accent and the system font, which made the downloaded package look like a different
     product from the app that generated it. */
  :root {
    --bg:#0b0c0f; --panel:#14161c; --panel-2:#1a1d25; --line:#272b35;
    --text:#e9ecf1; --dim:#8a91a0; --amber:#f6a623; --air:#ef4444; --ok:#4ade80;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  * { box-sizing: border-box; }
  /* A FIXED SHELL WITH ONE SCROLLER (docs/PLAYOUT_DASHBOARD.md 2). The document never scrolls:
     the header, the stage head and the rundown are fixed, and the CONTROL AREA under the
     monitors - the editor and the activity feed - is the only scroll container. The page used
     to scroll as a whole with those three held on it by position:sticky, and anything that
     moved the document moved them too (a trackpad's overscroll bounce most visibly, the owner's
     report of 2026-09-22). Every block inside the control area is still content-sized, so a
     graphic with many fields makes that area longer rather than growing a scrollbar inside the
     editor, which was the 2026-08-19 complaint. */
  html, body { height:100%; }
  /* The shell IS the viewport: a body column of header + the grid under it, and overflow:clip
     rather than overflow:hidden, because a hidden box is still a scroll container that a focus
     change can scroll by script, which would move everything in it. */
  body { margin:0; overflow:clip; display:flex; flex-direction:column;
    background:var(--bg); color:var(--text);
    font:14px/1.5 -apple-system, "Segoe UI", system-ui, sans-serif; }
  /* NO SCROLLBAR CHROME, anywhere (§3), except the control area, which took over the page's
     job and keeps a thin bar as the one sign that there is more below. A horizontal scrollbar
     here is a layout bug. */
  .cues, .editor, .feed { scrollbar-width:none; }
  .cues::-webkit-scrollbar, .editor::-webkit-scrollbar, .feed::-webkit-scrollbar { width:0; height:0; }
  .controls { scrollbar-width:thin; scrollbar-color:var(--line) transparent; }

  /* Nothing scrolls under it, so it needs no sticky: All out is one reach away because the
     header never moves. */
  header { display:flex; align-items:center; gap:10px; height:50px; padding:0 14px; flex:none;
    border-bottom:1px solid var(--line); background:var(--panel); }
  /* A long show name gives way: All out never leaves the window. */
  header h1 { font-size:14px; margin:0; font-weight:600; white-space:nowrap; min-width:0; overflow:hidden; text-overflow:ellipsis; }
  header h1 span { color:var(--dim); font-weight:400; }
  .mode { font-size:11px; font-weight:700; letter-spacing:.1em; padding:3px 10px; border-radius:99px;
    color:var(--dim); border:1px solid var(--line); white-space:nowrap; flex:none; }
  .mode.on { color:var(--ok); background:rgba(74,222,128,.1); border-color:rgba(74,222,128,.4); }
  .mode.down { color:#fff; background:var(--air); border-color:var(--air); }
  .clock { font-size:12px; color:var(--dim); font-variant-numeric:tabular-nums; }
  header .spacer { flex:1; }
  header a { flex:none; white-space:nowrap; color:var(--dim); font-size:12px; text-decoration:none; border-bottom:1px solid var(--line); }
  header a:hover { color:var(--text); }
  /* All out sits apart from the verbs: it is the panic control, and a hand reaching for TAKE
     must never land on it. */
  .allout { font:inherit; font-size:13px; font-weight:600; color:var(--air); background:transparent;
    border:1px solid rgba(239,68,68,.55); border-radius:7px; padding:7px 13px; cursor:pointer; white-space:nowrap; flex:none; }
  .allout:disabled { color:var(--dim); border-color:var(--line); cursor:default; }

  /* The grid under the header takes exactly what is left. minmax(0,1fr) on the row is what
     lets a column be SMALLER than its content, so the overflow lands in the control area
     rather than on the page. */
  main { flex:1 1 auto; min-height:0; display:grid;
    grid-template-columns: minmax(0,1fr) 380px; grid-template-rows: minmax(0,1fr); }
  /* The divider is drawn by the STAGE column, which now runs exactly the body's height.
     overflow:auto is the LAST RESORT for a window too short to hold the stage head at all
     (below the supported minimum): the column scrolls rather than clipping TAKE and Out out of
     reach. At every supported size the control area absorbs everything and this never scrolls. */
  .stage { min-width:0; min-height:0; display:flex; flex-direction:column;
    border-right:1px solid var(--line); overflow:auto; overscroll-behavior:contain; }
  /* THE CONTROL AREA: the one scroller. Its own gutters, so the bar sits on the column's edge. */
  .controls { flex:1 1 auto; min-height:200px; overflow-y:auto; overscroll-behavior:contain;
    display:flex; flex-direction:column; gap:10px; padding:0 14px 12px; }
  /* A fixed column the body's height, with the forty-cue rundown scrolling inside it. */
  .rail { display:flex; flex-direction:column; min-height:0; }

  /* THE STAGE HEAD: the monitors AND the verbs that act on them, as one FIXED block outside the
     scroller - what must never leave the screen stays put, and the verb bar carries TAKE and Out.
     It used to scroll away under the monitors, which the owner called out on 2026-08-21
     ("a bit scary that you scroll the monitors on top of the take buttons").
     At and above the minimum supported window (1366px) the bar moves into the empty column
     beside PROGRAM: it spends width that was doing nothing and hands the monitors back the
     height it was using, which is the same read's 1080p complaint. Below it, the bar returns
     underneath. docs/PLAYOUT_DASHBOARD.md §2; the parity contract is CONTROL_PANEL_PARITY.md. */
  .stagehead { display:flex; flex-direction:column; gap:10px; flex:none;
    padding:12px 14px 10px; }
  @media (min-width:1366px) {
    /* STRETCH, not \`end\`: the monitors set the row height and the verb column takes exactly it,
       so the buttons share that height instead of each claiming 44px and making the stage head
       taller than the monitors it exists to hold. */
    /* THE VERBS HAVE A FLOOR AND THE MONITORS GIVE WAY TO IT, as on the production page
       (playout-dashboard.css): the monitors grow with the window's height, and in a tall one they
       left the buttons a sliver (#4159). 221px is what a 1366x768 window gives them. */
    .stagehead { display:grid; grid-template-columns:minmax(0,auto) minmax(221px,1fr); align-items:stretch; gap:14px; }
    /* TWO ACROSS, not a single stack: six verbs in one column are taller than the monitors at
       1536x814, and the stack would then set the stage head's height instead of the picture. */
    .stagehead .verbs { display:grid; grid-template-columns:repeat(2,minmax(0,1fr));
      align-content:stretch; gap:6px; max-width:300px; }
    /* TAKE spans the pair on the first row: the loudest control on the surface, and the only
       red one - auto-placement would drop it wherever its DOM position landed. */
    .stagehead .verbs .take { grid-area:1 / 1 / 2 / 3; }
    .stagehead .verbs button { min-height:40px; justify-content:center; gap:6px; }
    .stagehead .onair-line { grid-column:1 / -1; margin-top:2px;
      text-align:center; }
  }

  /* Monitors: PREVIEW beside PROGRAM, equal, CAPPED and FIXED (through the stage head above) -
     you see what is out all the time, and the options below get the rest of the page. The cap is
     a track WIDTH because each screen takes its height from its width through aspect-ratio; the
     number below is this production's own ratio, capped at 16/9 so neither screen exceeds the
     budget. The height is the same clamp the React surfaces use: a flat 26vh was tuned on a
     1536x814 window and left a 1080p one with the monitors too small under a page of nothing. */
  .monitors { display:grid; justify-content:start; gap:12px; flex:none;
    grid-template-columns: repeat(2, minmax(0, calc(clamp(170px, calc(26vh + (100vh - 768px) * 0.28), 38vh) * ${Math.min(payload.width / payload.height, 16 / 9).toFixed(4)}))); }
  .monitor { display:flex; flex-direction:column; min-width:0; }
  .monitor h2 { margin:0 0 5px; font-size:10.5px; letter-spacing:.16em; font-weight:700;
    display:flex; align-items:center; gap:7px; min-width:0; white-space:nowrap; }
  .monitor .dot { width:7px; height:7px; border-radius:50%; flex:none; }
  .monitor .what { font-weight:400; letter-spacing:0; font-size:12px; color:var(--dim);
    overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
  .monitor .lay { margin-left:auto; font-size:10px; color:var(--dim); font-family:var(--mono); line-height:1; flex:none; }
  .mon-pvw h2 { color:var(--amber); } .mon-pvw .dot { background:var(--amber); }
  .mon-pgm h2 { color:var(--air); } .mon-pgm .dot { background:var(--air); }
  .screen { position:relative; width:100%; aspect-ratio:${payload.width} / ${payload.height};
    overflow:hidden; border-radius:7px;
    background-color:#101318;
    background-image: linear-gradient(45deg,#171b21 25%,transparent 25%), linear-gradient(-45deg,#171b21 25%,transparent 25%),
      linear-gradient(45deg,transparent 75%,#171b21 75%), linear-gradient(-45deg,transparent 75%,#171b21 75%);
    background-size:18px 18px; background-position:0 0,0 9px,9px -9px,-9px 0; }
  .mon-pvw .screen { box-shadow: inset 0 0 0 2px rgba(246,166,35,.7); }
  .mon-pgm .screen { box-shadow: inset 0 0 0 2px rgba(239,68,68,.8); }
  .screen iframe { position:absolute; top:0; left:0; width:${payload.width}px; height:${payload.height}px; border:0;
    transform-origin: top left; pointer-events:none; background:transparent; }

  /* The verbs, with the keys that fire them. */
  .verbs { display:flex; flex-wrap:wrap; gap:8px; align-items:center; flex:none; }
  .verbs button { min-height:44px; padding:0 16px; font:inherit; font-size:14px; color:var(--text);
    background:var(--panel-2); border:1px solid var(--line); border-radius:7px; cursor:pointer;
    display:inline-flex; align-items:center; gap:8px; white-space:nowrap; }
  .verbs button:hover:not(:disabled) { border-color:var(--dim); }
  .verbs button:disabled { opacity:.4; cursor:default; }
  .verbs kbd { font-family:var(--mono); font-size:10px; letter-spacing:.06em; padding:2px 5px;
    border-radius:4px; background:rgba(255,255,255,.07); border:1px solid var(--line); color:var(--dim); }
  .verbs .pvw { border-color:rgba(246,166,35,.55); color:#f8c675; }
  .verbs .take { background:var(--air); border-color:var(--air); color:#fff; font-weight:700; padding:0 24px;
    /* The width of its widest face, so TAKE turning into TAKE OFF never moves Out or Next. */
    min-width:14.5em; justify-content:center; }
  .verbs .take:hover:not(:disabled) { background:#f05a5a; }
  .verbs .take kbd { background:rgba(0,0,0,.22); border-color:rgba(255,255,255,.25); color:#fff; }
  /* The toggle's OFF half: not the take red, because red means "this puts something on air". */
  .verbs .take.live { background:#2a2a30; border-color:rgba(255,255,255,.32); color:#f4f4f5; }
  .verbs .take.live:hover:not(:disabled) { background:#35353d; }
  /* The toggle's PREVIEW face ('preview-then-take' mode, on a cue not yet on PREVIEW): amber,
     the preview colour, never red - this press airs nothing. */
  .verbs .take.preview { background:rgba(246,166,35,.12); border-color:rgba(246,166,35,.75); color:#f8c675; }
  .verbs .take.preview:hover:not(:disabled) { background:rgba(246,166,35,.2); }
  .verbs .take.preview kbd { background:rgba(0,0,0,.22); border-color:rgba(246,166,35,.45); color:#f8c675; }
  /* One line however much is up, cut at its end: a second one would push the cards down under a press. */
  .onair-line { flex:1 1 9em; min-width:0; overflow:hidden; text-overflow:ellipsis; text-align:right; font-size:12px; color:var(--dim); white-space:nowrap; }
  .onair-line b { color:var(--air); font-weight:600; }
  /* The SPACE-mode checkbox, beside the key it changes; the on-air line's size and colour. */
  .space-mode { display:inline-flex; align-items:center; gap:6px; font-size:12px; color:var(--dim);
    white-space:nowrap; cursor:pointer; user-select:none; }
  /* Its own size: Safari gives a tick box the whole width that the boxes below ask for. */
  .space-mode input { width:auto; flex:none; margin:0; accent-color:#f6a623; }

  /* The cue editor. */
  /* Content-sized, never a scroller: this is the pane the owner reported. */
  .editor { flex:none; background:var(--panel);
    border:1px solid var(--line); border-radius:9px; padding:10px 13px; }
  .editor.live { border-color:rgba(239,68,68,.75); box-shadow: inset 0 0 0 1px rgba(239,68,68,.4); }
  .editor.pvw { border-color:rgba(246,166,35,.6); }
  .ed-head { display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:9px; }
  .ed-kicker { font-family:var(--mono); font-size:10.5px; letter-spacing:.14em; color:var(--amber); white-space:nowrap; }
  .editor.live .ed-kicker { color:var(--air); }
  .ed-name { min-width:0; overflow-wrap:anywhere; font-size:14px; font-weight:600; }
  .ed-fate { font-size:12px; color:var(--dim); }
  /* TOO LONG TO FIT. Red, not the amber beside it: an unsent change is a step still to take,
     this is the picture already being wrong. */
  .ed-over { font-size:12px; font-weight:700; color:#e06c75; }
  /* The box mark drops the label row's uppercase tracking on purpose: read in the same
     letterforms as the field NAME it sits beside, a warning looks like part of the name. */
  .field > label .over-mark { color:#e06c75; font-weight:700; font-size:11px; text-transform:none; letter-spacing:0; }
  .field-over input, .field-over textarea, .field-over select { border-color:#e06c75; }
  .fields { display:grid; grid-template-columns:repeat(auto-fit, minmax(210px,1fr)); gap:8px 14px; }
  .field label { display:block; font-size:10px; letter-spacing:.1em; text-transform:uppercase;
    color:var(--dim); margin-bottom:3px; }
  input, textarea, select { width:100%; font:inherit; font-size:13px; color:var(--text); background:var(--bg);
    border:1px solid var(--line); border-radius:6px; padding:7px 9px; }
  /* Safari takes no padding on a list, so its height is said. */
  .fields > .field > select { height:34px; }
  textarea { min-height:70px; resize:vertical; }
  .numrow { display:flex; gap:4px; }
  .numrow input { flex:1 1 auto; min-width:0; }
  .numrow .step { font:inherit; font-size:14px; color:var(--text); background:var(--panel-2);
    border:1px solid var(--line); border-radius:6px; width:34px; flex:0 0 auto; cursor:pointer; }
  /* Greyed, never removed - the same rule the verbs follow: a control that appeared the
     moment a cue went live would shove the field beside it sideways at the worst possible
     time. */
  .numrow .step:disabled { opacity:.4; cursor:default; }
${FIELD_TABLE_PAGE_CSS}${NAME_BOX_PAGE_CSS}  /* What the pair DOES, said where the pair is (§7c's "act on air", as the production page's
     block kicker says it). Red, because that is the word for air on this page. */
  .field .airmark { color:var(--air); font-weight:700; letter-spacing:.06em; margin-left:6px; }
  .seg { display:inline-flex; }
  .seg button { font:inherit; font-size:12.5px; color:var(--text); background:var(--bg);
    border:1px solid var(--line); border-right-width:0; border-radius:0; min-width:36px;
    padding:6px 11px; cursor:pointer; }
  .seg button:first-child { border-radius:6px 0 0 6px; }
  .seg button:last-child { border-radius:0 6px 6px 0; border-right-width:1px; }
  .seg button.on { background:var(--amber); border-color:var(--amber); color:#14161a; font-weight:600; }
  .events { margin-top:10px; }
  .events h4 { margin:8px 0 4px; font-size:10.5px; letter-spacing:.12em; text-transform:uppercase;
    color:var(--dim); font-weight:700; }
  .events h4:first-child { margin-top:0; }
  .events-row { display:flex; flex-wrap:wrap; gap:6px; }
  .events button { font:inherit; font-size:12.5px; color:var(--text); background:var(--panel-2);
    border:1px solid var(--line); border-radius:6px; padding:6px 11px; cursor:pointer; }
  /* PINNED: the production's own handful, above the fold. The hairline under it IS the fold -
     everything below is the full generated panel, in its sections. No second accent and no
     bigger button: amber is preview and brand, red is air, and a pinned control is neither. */
  .events-pinned { padding-bottom:8px; margin-bottom:2px; border-bottom:1px solid var(--line); }
  /* HIDDEN: one collapsed line, worn like the activity feed's so it reads as a drawer rather
     than as a control. */
  .events-more { margin-top:8px; }
  .events-more summary { cursor:pointer; font-size:11.5px; color:var(--dim); padding:3px 0; }
  .events-more .events-row { margin-top:4px; }

  /* THE PIN STRIP (show-control-surfaces AC-7), the studio's chips: the state in words, the name and the
     cue's own Play and Out. On air reads red like a rundown row. */
  /* A cue that asks first (./askHoldPage.ts): its buttons say Hold and fill while held; a short press has a line. */
  .ask-first { display:flex; align-items:center; gap:8px; flex:none; position:sticky; top:0; z-index:2; padding:8px 10px;
    background:var(--panel-2); border:1px solid var(--line); border-radius:6px; }
  .ask-first[hidden] { display:none; }
  .ask-first span { flex:1; }
  [data-asks]::before { content:'Hold: '; }
  [data-asks] { touch-action:none; user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; }
  [data-asks][data-holding] { background-image:linear-gradient(rgba(255,255,255,.3),rgba(255,255,255,.3)); background-repeat:no-repeat; animation:ask-hold ${HOLD_MS}ms linear both; }
  @keyframes ask-hold { from { background-size:0 100%; } to { background-size:100% 100%; } }
  .pin-strip { display:flex; flex-wrap:wrap; gap:6px; flex:none; }
  .pin-chip { display:inline-flex; align-items:center; gap:6px; padding:3px 4px 3px 9px; max-width:100%; min-width:0;
    border:1px solid var(--line); border-radius:8px; background:var(--panel); }
  .pin-chip.live { border-color:rgba(239,68,68,.85); background:rgba(239,68,68,.09); }
  .pin-state { display:flex; align-items:center; justify-content:center; width:58px; height:20px; flex:none; font-size:11px;
    font-weight:600; color:#a3acba; border:1px solid var(--line); border-radius:5px; white-space:nowrap; }
  .pin-chip.live .pin-state { background:#d2363b; border-color:#d2363b; color:#fff; }
  /* Out of hearing it is what was last heard, which is no sure thing: the same red, not filled. */
  .pin-chip.live.unheard .pin-state { background:none; color:var(--text); }
  .pin-name { font-size:12.5px; font-weight:600; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .pin-chip button { font:inherit; font-size:11.5px; line-height:1.2; padding:3px 9px; color:var(--text);
    background:var(--panel-2); border:1px solid var(--line); border-radius:6px; cursor:pointer; }
  .pin-chip button:disabled { opacity:.4; cursor:default; }
  .pin-left-out { margin:0; font-size:12px; color:var(--dim); flex:none; }
  .pin-strip + .pin-left-out { margin-top:-4px; }

  /* PINNED LIVE CONTROLS: one card per pinned graphic above the editor, each acting on the cue on its
     own layer, in the production page's own look (styles/live-card.css). */
  .live-stack { display:flex; flex-direction:column; gap:8px; flex:none; }
  .live-stack:empty { display:none; }
${payload.cards?.length ? CONTROLLER_CARDS_CSS + cardCss.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*\n/g, '\n') : ''}
  .events button:disabled { opacity:.4; cursor:default; }
  .events button[aria-disabled="true"] { opacity:.4; }
  /* A ONE-PRESS PICK: the control's word, then one button per option; the option the layer was
     last sent reads active. */
  .pick { display:inline-flex; align-items:center; gap:4px; flex-wrap:wrap; }
  .pick-label { font-size:12px; color:var(--dim); margin-right:2px; }
  .events button.pick-option { min-width:2.6em; }
  .events button.pick-option.active { border-color:var(--amber); color:var(--amber); }

  /* Activity: one collapsed line. */
  .feed { flex:none; overflow-wrap:anywhere; font-size:12.5px; color:var(--dim); padding-bottom:12px; }
  .feed summary { cursor:pointer; padding:2px 0; }
  .feed div { padding:1px 0; }
  .feed p { margin:4px 0; }
  .feed .address { display:flex; align-items:center; gap:8px; padding:3px 0; }
  .address span { flex:0 1 auto; color:var(--text); }
  .address code { flex:0 1 auto; min-width:0; font-family:var(--mono); font-size:11.5px; user-select:all; -webkit-user-select:all; }
  .address button { font:inherit; font-size:11.5px; padding:2px 9px; flex:none; color:var(--text); background:var(--panel-2);
    border:1px solid var(--line); border-radius:6px; cursor:pointer; }
  .feed .t { font-family:var(--mono); font-size:11px; color:#5c6371; margin-right:8px; }

  /* The cue rail. */
  .rail-head { display:flex; align-items:center; gap:8px; padding:11px 14px 7px; flex:none; }
  .rail-head h2 { font-size:13px; margin:0; }
  .rail-head .n { font-size:11px; color:var(--dim); }
  .timed-note { flex:none; margin:0; padding:6px 14px 10px; font-size:11.5px; color:var(--dim); }
  .cues { flex:1 1 0; min-height:0; overflow:auto; padding:0 12px 10px;
    display:flex; flex-direction:column; gap:5px; }
  .cue { display:flex; align-items:center; gap:8px; padding:8px 9px; border:1px solid var(--line);
    border-radius:8px; background:var(--panel); cursor:pointer; min-width:0; }
  .cue.selected { border-color:#3b4252; }
  .cue.on-air { border-color:rgba(239,68,68,.85); background:rgba(239,68,68,.09); }
  .cue.on-pvw { border-color:rgba(246,166,35,.7); background:rgba(246,166,35,.07); }
  .cue .no { flex:none; min-width:14px; text-align:right; font-size:11px; color:var(--dim);
    font-variant-numeric:tabular-nums; }
  .cue.on-air .no { color:var(--air); }
  .cue .body { flex:1 1 auto; min-width:0; display:flex; flex-direction:column; gap:1px; }
  .cue .nm { font-size:13.5px; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .cue .sub { font-size:11.5px; color:var(--dim); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .tag { font-size:9.5px; font-weight:700; letter-spacing:.08em; flex:none; padding:2px 6px; border-radius:4px; }
  .tag.air { color:#fff; background:var(--air); }
  .tag.pv { color:#1a1205; background:var(--amber); }

  /* A shared layer is ordinary, so its number is only underlined; the tooltip names who shares it
     (docs/PLAYOUT_DASHBOARD.md §5). */
  .cue .lay.shared { text-decoration:underline dotted; text-underline-offset:2px; }

  .nolisten { display:none; margin:10px 14px 0; padding:10px 14px; border:1px solid #8a4a2a;
    border-radius:8px; background:#2d1c12; color:#f0c9a8; font-size:12px; }

  /* Phone (§3): one column, monitors still side by side, verbs pinned to the bottom. */
  /* THE PHONE STACKS AND SCROLLS AS ONE COLUMN, deliberately: at this width there is no room
     to hold the monitors still beside a scrolling control area, so main is the one scroller
     and the verbs are pinned to the bottom of the screen. */
  @media (max-width: 900px) {
    main { display:flex; flex-direction:column; overflow:auto; overscroll-behavior:contain; }
    /* Its own height, or a tall card or editor runs on underneath the rundown. */
    .stage { border-right:none; overflow:visible; flex:none; }
    .stagehead, .controls { display:contents; }
    .monitors { padding:0; }
    .rail { border-top:1px solid var(--line); }
    .cues { max-height:46vh; flex:none; }
    header { height:46px; padding:0 10px; }
    .clock, header a { display:none; }
    .monitor h2 { font-size:9px; letter-spacing:.1em; }
    .monitor .what { display:none; }
    .verbs { position:sticky; bottom:0; z-index:5; background:var(--bg); border-top:1px solid var(--line);
      padding:8px 0 calc(8px + env(safe-area-inset-bottom,0px));
      /* Fixed shares: what TAKE says never moves the buttons beside it. */
      display:grid; grid-template-columns:1.7fr 1.35fr 1fr 1fr auto; }
    .verbs button, .verbs .take { justify-content:center; min-width:0; min-height:52px; padding:0 4px; }
    .verbs kbd, .verbs .pvw, .verbs #v-update, .onair-line { display:none; }
    .pin-chip button { min-height:40px; }
  }
  @media (max-width: 480px) {
    .verbs { grid-template-columns:1.7fr 1.35fr 1fr 1fr; }
    .space-mode { grid-column:1 / -1; }
  }
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(payload.show)} <span>· controller</span></h1>
  <span class="mode" id="mode">○ CONNECTING</span>
  <span class="clock mono" id="clock">00:00:00</span>
  <span class="spacer"></span>
  <a href="show_controlpanel.html" title="The per-graphic panel: every field and event button of every graphic">per-graphic panel →</a>
  <button class="allout" id="v-allout" disabled title="Play every layer off and clear the frame">■ All out</button>
</header>
<div class="nolisten" id="nolisten">
  <strong>The relay is not answering.</strong> Start this page through the bundled launcher
  ("Start controller.cmd" / "start-controller.command"). It serves the package and relays
  commands to the graphics. Opened from disk or a plain web server, the verbs have no wire.
</div>
<main>
  <section class="stage">
    <div class="stagehead">
    <div class="monitors">
      <div class="monitor mon-pvw">
        <h2><span class="dot"></span>PREVIEW <span class="what" id="pvw-label"></span></h2>
        <div class="screen" id="stage-pvw"></div>
      </div>
      <div class="monitor mon-pgm">
        <h2><span class="dot"></span>PROGRAM · ON AIR <span class="what" id="pgm-label"></span>
          <span class="lay" id="pgm-layer"></span></h2>
        <div class="screen" id="stage-pgm"></div>
      </div>
    </div>

    <div class="verbs">
      <button class="pvw" id="v-preview" title="Show the selected cue on PREVIEW. Nothing airs.">→ Preview <kbd>V</kbd></button>
      <button class="take" id="v-take" title="Air the previewed cue">⟳ TAKE <kbd>SPACE</kbd></button>
      <button id="v-retake" disabled title="Re-take: play this cue's entrance again from the start">⟳ Re-take <kbd>R</kbd></button>
      <button id="v-update" title="Push the edited values to air without re-animating">✎ Update <kbd>U</kbd></button>
      <button id="v-next" title="Advance the on-air graphic one step">» Next <kbd>N</kbd></button>
      <button id="v-out" title="Play the selected cue's layer off air">■ Out <kbd>0</kbd></button>
      <span class="onair-line" id="live-line"></span>
      <label class="space-mode" title="${escapeHtml(SPACE_MODE_TITLE)}"><input type="checkbox" id="space-mode"> <kbd>SPACE</kbd> previews first</label>
    </div>
    </div>

    <!-- THE CONTROL AREA: the one scroller on the page, the same shape the in-app dashboard
         and the hosted page carry (docs/CONTROL_PANEL_PARITY.md). -->
    <div class="controls">
    <div class="ask-first" id="ask-first" role="alert" data-testid="first-ask" hidden></div>
    ${pinStripHtml(payload)}
    <div class="live-stack pd-card-stack" id="live-stack"></div>
    <div class="editor" id="editor" style="display:none">
      <div class="ed-head">
        <span class="ed-kicker" id="ed-kicker"></span>
        <span class="ed-name" id="ed-name"></span>
        <span class="ed-fate" id="ed-fate"></span>
        <span class="ed-over" id="ed-over" style="display:none"></span>
      </div>
      <div class="fields" id="editor-fields"></div>
      <div class="events" id="editor-events"></div>
    </div>

    <details class="feed">
      <summary>Activity <span id="feed-last"></span></summary>
      <div id="feed"></div>
    </details>
    <details class="feed" id="addresses" data-testid="addresses" hidden>
      <summary>Addresses for OBS and vMix</summary>
      <p>One browser source per graphic, ${payload.mixedSizes ? 'each at its own size' : `${payload.width} × ${payload.height}`}.${payload.graphics.some((g) => !g.source) ? ' GETTING-ON-AIR.md has the files for OBS scenes.' : ''}</p>
      <div id="address-list"></div>
    </details>
    </div>
  </section>

  <aside class="rail">
    <div class="rail-head">
      <h2>Cue rundown</h2><span class="n">${payload.cues.length}</span>
    </div>
    <div class="cues" id="cues"></div>
    ${payload.timedCues ? '<p class="timed-note">Timed cues end by hand here: their countdowns run on the production page.</p>' : ''}
  </aside>
</main>
<script>
var PAYLOAD = ${jsonForScript(payload)};
var W = ${payload.width}, H = ${payload.height};

// ── Relay wire (protocol v1). The controller is relay-only: no relay, no verbs. ──
var relayOk = false;
var cursor = 0;
// A PRESS DURING THE BOOT READ WAITS FOR IT (#2074). Booted at the log's head, the page reads the
// whole log to learn what is on air, with which values, and where each imported clock stands
// (readBoot). A press made before that read
// is done would work from the design's starting clock, so it is held, in order, with its own
// instant, and sent as soon as the read is done, or after 5 s if a read hangs. A live press is held
// whole (pressGate) and works out its figures at its turn, so each counts from the one before it.
var bootOver = false;
var bootRead = false;
var heldPresses = [];
function finishBootRead() {
  if (bootOver) return;
  bootOver = true;
  // One at a time, each in a task of its own: a live press let go runs before the next one, and a
  // press made meanwhile goes behind them all.
  var next = function () {
    var go = heldPresses.shift();
    if (!go) { bootRead = true; cardsMoved(); return; }
    go();
    setTimeout(next, 0);
  };
  next();
}
// What a live press waits for before anything else: its place among the presses held.
function pressGate() {
  return bootRead ? Promise.resolve() : new Promise(function (resolve) { heldPresses.push(resolve); });
}
// A row that carries a cue's whole value set is built again when it goes, so a send held for the
// boot read carries what the presses held before it moved.
// take: it is a Take's, which can start a clock over (newRun); an Update never does.
function cueRow(cue, stream, take) {
  return { graphic: cue.graphic, stream: stream, cue: cue, take: take };
}
// ── A PRESS ON TAKE JUST AFTER SOMETHING ELSE TURNED IT DOES NOTHING (#4915): the production page's own
// rule (control/takeTurned.ts) and its double click (control/takeBounce.ts), carried as their source.
// The button is told once per read of the log, never per row: this page's own Take and Out answered in
// one read are one change. ──
${TAKE_TURNED_PAGE_JS}
${TAKE_BOUNCE_PAGE_JS}
// Enter held on a button is one press (#4988).
${HELD_ENTER_PAGE_JS}
${ASK_HOLD_PAGE_JS}
var pageNow = function () { return performance.now(); };
var turned = takeTurned(pageNow, ${jsonForScript(TURN_TIMES)});
var bounce = takeBounce(pageNow, ${TAKE_BOUNCE_MS});
var readingRows = false;
function takeDrawn() {
  if (readingRows) return;
  var sel = cueById(selectedId);
  turned.drew(sel ? sel.id : null, sel && pgmLive[sel.graphic] === sel.id ? 'on' : 'off');
}
// What this page sends to the selected cue's graphic leads the button there. A Clear or Next counts when
// it ends the cue, as the graphic on PROGRAM stands.
function noteOwn(items) {
  var sel = cueById(selectedId);
  if (!sel) return;
  items.forEach(function (it) {
    var m = it.msg;
    if (it.stream === 'preview' || it.graphic !== sel.graphic || !m) return;
    if (m.t === 'cue') turned.asked(m.cue === sel.id ? 'on' : 'off');
    if ((m.t !== 'event' && m.t !== 'next') || m.refused || pgmLive[sel.graphic] !== sel.id) return;
    try {
      var w = stageFrames.program[it.graphic].contentWindow;
      var main = w.noacgMachine.groups[0];
      if (endsCard(main, w.noacgMachineState().groups[main.id], m.t === 'event' ? m.event : null)) turned.ended();
    } catch (e) { /* no machine to ask: nothing is claimed */ }
  });
}
// EVERY SEND GOES AT ONCE, whatever is still out: a Take, an Out, All out and ✎ Update never wait
// for a press. A live press (pressLive) and » Next wait for them. The promise ends with the relay's
// answer, or when the send's window ends without one, and so lets the next press go (of a send held
// for the boot read it says nothing).
// press.cue: the cue the press was made for, which its rows name (named).
// press.then(ok, stamp): the relay's own answer to the POST, with the press number the send took. It
// is not cut off by the send's window: a late success still keeps a press's figures in the cue.
// press.unheard(): the window ended with no answer. A send with a press is at its turn (inTurn), past
// the boot read's hold, so it goes at once.
// more(): rows known only once the boot read is over, for a send held until then; they go ahead of it.
// said: what the press did, for the Activity line, and once more if it did not reach the relay.
function send(items, said, at, press, more) {
  if (!relayOk) {
    if (said) feed('Nothing sent, no relay: ' + said);
    return Promise.resolve();
  }
  if (said) feed(said);
  if (at === undefined) at = Date.now();
  var cues = noteCues(items);
  cardsMoved();
  var graphics = [];
  items.forEach(function (it) { if (it.stream !== 'preview' && graphics.indexOf(it.graphic) === -1) graphics.push(it.graphic); });
  // Out for the presses after it from here on: one still held is behind the presses held before it.
  var go = function () {
    if (more) {
      var ahead = more();
      // One a later press of this page already names stays named by that press.
      cues = cues.concat(noteCues(ahead.filter(function (it) { return rule.cueDue(it.graphic) === undefined; })));
      items = ahead.concat(items);
    }
    noteOwn(items);
    return rule.behind(graphics, new Promise(function (done) { post(items, said, at, cues, press, done); }));
  };
  if (bootRead || press) return go();
  heldPresses.push(go);
  return Promise.resolve();
}
// graphic -> its rows on their way to the relay with no answer yet, past a send's window too: until
// they are in the log it does not say where the graphic stands.
var sendsOut = {};
function post(items, said, at, cues, press, done) {
  // A program row of a cue's whole value set carries that cue's presses still out: once accepted,
  // the cue keeps them too, so air and the cue agree whichever answer comes first.
  var carried = [];
  var wholes = [];
  items = items.map(function (it) {
    if (!it.cue) return it;
    var msg = cueUpdate(it.cue);
    if (it.stream === 'program') {
      carried.push({ cue: it.cue, out: pressedOut(it.cue) });
      var whole = { seq: ++wholeSeq, data: msg.data, draft: Object.assign({}, drafts[it.cue.id]), wrote: Object.assign({}, pressWrote[it.cue.id]) };
      wholes.push({ cue: it.cue.id, sent: whole });
      wholeSent[it.cue.id] = (wholeSent[it.cue.id] || []).slice(-9).concat([whole]);
    }
    return { graphic: it.graphic, stream: it.stream, msg: msg, take: it.take };
  });
  var clocked = withClocks(items, at);
  items = named(clocked.items, press && press.cue);
  var noted = noteSent(items);
  cardsMoved();
  // A send that never reached the relay holds nothing: its figures stop being the base, unless a
  // newer send has held the field since, and an imported clock it moved goes back to what the
  // relay's log confirmed (clockFollower). One with no answer in its window counts as that too.
  var answered = false;
  var answer = function (ok) {
    if (answered) return;
    answered = true;
    settleSent(noted, cues, ok);
    cardsMoved();
    if (ok) return;
    noteUnanswered(items);
    // Never "not sent": a relay can take a press and stop before it answers.
    if (said) feed('NOT CONFIRMED, check the output: ' + said);
    clocked.failed();
    wholes.forEach(function (w) { wholeSent[w.cue] = wholeSent[w.cue].filter(function (r) { return r !== w.sent; }); });
  };
  var reply = function (ok) {
    // An answer after the window holds nothing: there the log says when the typing is on air.
    if (ok && !answered) wholes.forEach(function (w) { sentTyped(w.cue, w.sent.data); });
    answer(ok);
    if (ok) carried.forEach(function (c) { keepPressed(c.cue, c.out.figures, noted.stamp, c.out.was); });
    if (press && press.then) press.then(ok, noted.stamp);
    airMoved = true;
    cardsMoved();
    done();
  };
  // No answer in the window: the press waiting behind this send goes first, counting from its
  // figures (two goals are two points, whichever of them the relay has), and then it holds nothing.
  setTimeout(function () {
    if (answered) return;
    done();
    setTimeout(function () {
      answer(false);
      if (press && press.unheard) press.unheard();
      cardsMoved();
      // The log may have shown it all the same.
      followEvery();
    }, 0);
  }, SENT_HOLD_MS);
  items.forEach(function (it) { sendsOut[it.graphic] = (sendsOut[it.graphic] || 0) + 1; });
  var back = function () { items.forEach(function (it) { sendsOut[it.graphic]--; }); };
  fetch('/relay/send', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: items }) }).then(function (r) { back(); reply(r.ok); }, function () { setTimeout(back, RELAY_READ_CAP_MS); reply(false); });
}

// EVERY PROGRAM ROW WITH FIGURES NAMES ITS CUE (#4267): a ±, a ⚡ and a clock's rows as a whole value
// set does (cueUpdate), so a page that reads one after another window's Take knows it was not sent for
// the cue on the layer now. cue: the press's; a Take's or an Update's is the one its own row names.
// Beside it the row says what the cue was prepared with, for each field it sends another value of, so a
// page opened from a corrected package tells its own values from the older ones (noteLast).
function named(items, cue) {
  var of = {};
  items.forEach(function (it) { if (it.stream !== 'preview' && it.msg.t === 'update' && it.msg.cue) of[it.graphic] = it.msg.cue; });
  return items.map(function (it) {
    var whose = it.msg.cue || of[it.graphic] || cue;
    var data = it.stream === 'preview' ? null : programData(it.msg);
    if (!whose || !data) return it;
    var from = {};
    for (var k in data) {
      var was = markOf(whose, k, String(data[k]));
      if (was !== String(data[k])) from[k] = was;
    }
    return { graphic: it.graphic, stream: it.stream, msg: Object.assign({}, it.msg, { cue: whose, prepared: from }) };
  });
}

${MATCH_CLOCK_PAGE_JS}
${RELAY_FOLLOW_PAGE_JS}
// WHICH PRESSES A GRAPHIC WITH A CLOCK REFUSES (#4570): one it refused must move nothing here, or its
// 45:00 goes on air with the next Stop. Judged from the log, never from the PROGRAM monitor, which lags.
var refusals = relayFollowers(PAYLOAD.graphics);
${ADJUSTED_VALUE_PAGE_JS}
${NUMBER_COMMA_PAGE_JS}
${FIELD_TABLE_PAGE_JS}${NAME_BOX_PAGE_JS}

// A graphic's clock on this field, the native one or a declared one (#769), whose box shows the plain
// time of the value it holds.
function clockOn(g, field) {
  return !!(g && g.clock && g.clock.field === field) || clocksInFields(g).some(function (clock) { return clock.field === field; });
}

// AN IMPORTED CLOCK ON THE WIRE (#1887), per stream and graphic: where it stands (clockFollower,
// the shared block above), its value carrying its length and what the cue last sent, so a cue
// keeps the plain time it was typed with and the graphic is sent what the wire holds, as the
// hosted renderer does. Every batch passes through withClocks on its way out, which folds each
// Update into it (clockAfterUpdate) and writes the clock's row around each row that moves it
// (clockRowStep): the origin BEFORE a start or a duration's Take, the banked time AFTER a hold, a
// reset, an Out or a running correction. The stamp is this page's press: it is the only sender
// the relay has. On the program stream the page also follows other pages' clock rows
// (followClock), from the whole log at boot, and a send the relay refuses never becomes the clock.
// A native clock and a declared one are followed on program the same way, a field each, so a time
// typed while one runs is stamped on its way out (fieldClocked, #4406). Their cue holds the wire's
// value as air was last sent it for that cue. A Take or an Update sends the time in it, the one its
// box shows, folded into where the clock stands now: the cue's copy may be older than another cue's
// Stop.
var clocks = {};
function clockOf(key) { return clocks[key] || (clocks[key] = clockFollower(undefined)); }
// Per program graphic: the id of the newest log row the clock was read from, raised to the log's
// head when this page moves the clock itself, so an older row (a late page of the boot read) is
// never taken for a newer one.
var clockRowAt = {};
function fieldKey(graphic, field) { return 'program|' + graphic + '|' + field; }
// Where a cue's value for a clock stands: the clock itself when it is on that time, else the time. One
// that starts over with another cue (newRun) and stands at another's end is on the cue's own time.
function fieldClockAt(cue, field, value, at) {
  var held = clockOf(fieldKey(cue.graphic, field)).held;
  var own = value == null ? null : ownClockTime(cue, field, value, at);
  return own !== null ? own : clockResent(held, clockPlain(value)) ? held : value;
}
// Never for the cue on air: its clock is the one everybody sees.
function ownClockTime(cue, field, value, at) {
  if (bootLog || pgmLive[cue.graphic] === cue.id) return null;
  var fields = clocksInFields(graphicByName(cue.graphic));
  var clock = fields.filter(function (c) { return c.field === field; })[0];
  return clockOwnTime(clock, fields, function (f) { return clockOf(fieldKey(cue.graphic, f)).held; }, clockPlain(value), clockRun(cue.id), at);
}
// The same for a ⚡ press, which on such a clock names the cue whose time it counts from.
function pressClockAt(cue, clock, value, at) {
  var stands = fieldClockAt(cue, clock.field, value, at);
  if (!clock.newRun || bootLog || stands == null || clockSlots(stands) || clockOrigin(stands) !== null) return stands;
  var time = clockPlain(stands) || clock.resetTo;
  return clockSlotValue(time, '', clock.resetTo, time, clockRun(cue.id));
}
// A plain time the graphic reads as a resend (matchClockUpdate) moves nothing.
function clockResent(held, value) {
  return !!clockSlots(held) && value.indexOf('@') === -1 && clockPlain(held) === clockPlain(value);
}
function fieldClocked(it, at, fails) {
  var fields = clocksInFields(graphicByName(it.graphic));
  if (fields.length === 0 || !programData(it.msg)) return [it];
  var cue = it.msg.t === 'update' && it.msg.cue ? cueById(it.msg.cue) : null;
  var row = it.msg;
  if (cue) {
    // A cue's whole value set (cueUpdate) says each clock's time; a clock verb's own row is the wire's.
    row = Object.assign({}, it.msg, { data: Object.assign({}, it.msg.data) });
    fields.forEach(function (clock) {
      var value = row.data[clock.field];
      if (value !== undefined) row.data[clock.field] = it.stream === 'preview' ? fieldClockAt(cue, clock.field, clockPlain(value), at) : clockPlain(value);
    });
  }
  if (it.stream === 'preview') {
    var shown = [{ graphic: it.graphic, stream: it.stream, msg: row }];
    // A held time runs on in a graphic whose clock runs, and nothing else stops the one on PREVIEW.
    var native = fields.filter(function (clock) { return !clock.on; })[0];
    if (cue && native && row.data[native.field] !== undefined && ownClockTime(cue, native.field, row.data[native.field], at) !== null) {
      shown.unshift({ graphic: it.graphic, stream: it.stream, msg: { t: 'event', event: CLOCK_NATIVE_EVENTS.stop } });
    }
    return shown;
  }
  fields.forEach(function (clock) { clockOf(fieldKey(it.graphic, clock.field)).settle(null); });
  var wire = function (field) { return clockOf(fieldKey(it.graphic, field)).held; };
  // While the log is still being read, whose clock it is is not known: the Take goes as an Update does.
  var step = row.t !== 'update' ? { rows: [row], values: {}, stopped: {} }
    : clockVerbRows(fields, row, wire, at, wire, it.take && cue && !bootLog ? clockRun(cue.id) : undefined);
  var rows = step.rows;
  // A clock the match clock's own end held goes into the cue on air at once, unless a time was typed
  // there: the next Update would send the cue's older time, which reads as a correction (#4535).
  var airCue = cueById(pgmLive[it.graphic]);
  for (var still in step.stopped) {
    if (!airCue || step.values[still] !== step.stopped[still] || (typedHere[airCue.id] || {})[still]) continue;
    (drafts[airCue.id] || (drafts[airCue.id] = {}))[still] = step.stopped[still];
    (pressWrote[airCue.id] || (pressWrote[airCue.id] = {}))[still] = step.stopped[still];
    var shown = {};
    shown[still] = step.stopped[still];
    if (editorCueId === airCue.id) repaintFields(airCue, shown);
  }
  return rows.map(function (msg) {
    var data = programData(msg);
    fields.forEach(function (clock) {
      if (!data || data[clock.field] === undefined) return;
      var value = String(data[clock.field]);
      var key = fieldKey(it.graphic, clock.field);
      if (clockResent(clockOf(key).held, value)) return;
      clockOf(key).held = value;
      clockRowAt[key] = Math.max(clockRowAt[key] || 0, cursor);
      fails.push(clockOf(key).sent(value));
    });
    return { graphic: it.graphic, stream: it.stream, msg: msg };
  });
}
function withClocks(sent, at) {
  var out = [];
  var fails = [];
  var items = [];
  sent.forEach(function (it) { items = items.concat(fieldClocked(it, at, fails)); });
  items.forEach(function (it) {
    var g = graphicByName(it.graphic);
    var clock = g && g.clock;
    if (!clock || !clock.events || it.msg.refused) { out.push(it); return; }
    var key = (it.stream || 'program') + '|' + it.graphic;
    var program = key.indexOf('program|') === 0;
    var f = clockOf(key);
    if (program) f.settle(null);
    // A duration never taken holds its start time off air until its first Take (#2117).
    f.held = clockHeldBefore(clock, f.held, !!(program ? pgmLive : pvwLive)[it.graphic]);
    var set = function (value) {
      f.held = value;
      if (!program) return;
      clockRowAt[key] = Math.max(clockRowAt[key] || 0, cursor);
      fails.push(f.sent(value));
    };
    var msg = it.msg;
    if (msg.t === 'update' && msg.data && msg.data[clock.field] !== undefined) {
      set(clockAfterUpdate(f.held, msg.data[clock.field], clock.stopsAt));
      var data = {};
      for (var dk in msg.data) data[dk] = msg.data[dk];
      data[clock.field] = f.held;
      var folded = {};
      for (var mk in msg) folded[mk] = msg[mk];
      folded.data = data;
      msg = folded;
      it = { graphic: it.graphic, stream: it.stream, msg: msg };
    }
    var effect = clockRowStep(clock, msg, f.held, at);
    if (!effect) { out.push(it); return; }
    set(effect.value);
    var cd = {};
    cd[clock.field] = effect.value;
    var clockRow = { graphic: it.graphic, stream: it.stream, msg: { t: 'update', data: cd } };
    if (effect.when === 'before') out.push(clockRow);
    out.push(it);
    if (effect.press) out.push({ graphic: it.graphic, stream: it.stream, msg: { t: 'event', event: effect.press } });
    if (effect.when === 'after') out.push(clockRow);
  });
  return { items: out, failed: function () { fails.forEach(function (fail) { fail(); }); } };
}
function followClock(row) {
  var m = row.msg || {};
  var g = graphicByName(row.graphic);
  var data = programData(m);
  if (!g || row.stream === 'preview' || !data) return;
  // An imported clock is moved by its own rows alone, a native one by a time an event carries as well.
  var follow = function (clock, key) {
    var value = data[clock.field];
    if (value === undefined || row.id <= (clockRowAt[key] || 0)) return;
    value = String(value);
    if (clock.events ? !clockSlots(value) : clockResent(clockOf(key).held, value)) return;
    clockRowAt[key] = row.id;
    clockOf(key).row(value);
  };
  if (g.clock && g.clock.events) follow(g.clock, 'program|' + row.graphic);
  clocksInFields(g).forEach(function (clock) { follow(clock, fieldKey(row.graphic, clock.field)); });
}

// ── Monitors: every pool graphic stacked by its LAYER number, per stream. The iframes are
// ordinary package graphics addressed with ?stream=, so what PREVIEW shows is the real
// runtime, not a simulation. ──
// Each stream's frames by graphic name, so the overflow poll below can ask the running graphic
// what did not fit. They are ordinary same-origin pages served by the relay beside this one.
var stageFrames = { preview: {}, program: {} };
function buildStage(hostId, stream) {
  var host = document.getElementById(hostId);
  PAYLOAD.graphics.forEach(function (g) {
    var f = document.createElement('iframe');
    f.src = g.file + '?stream=' + stream;
    f.title = g.name;
    f.tabIndex = -1; // Tab into a frame would take the playout keys along
    f.style.zIndex = String(g.layer);
    host.appendChild(f);
    if (stageFrames[stream]) stageFrames[stream][g.name] = f;
  });
  function fit() {
    var scale = host.clientWidth / W;
    var frames = host.querySelectorAll('iframe');
    for (var i = 0; i < frames.length; i++) frames[i].style.transform = 'scale(' + scale + ')';
  }
  fit();
  window.addEventListener('resize', fit);
}
buildStage('stage-pvw', 'preview');
buildStage('stage-pgm', 'program');

// ── WHERE OBS AND VMIX LOAD EACH GRAPHIC (#5467): the addresses GETTING-ON-AIR.md lists, on the port
// this page itself came from. Opened from the disk there is no such address. ──
(function () {
  if (location.protocol.indexOf('http') !== 0) return;
  var list = document.getElementById('address-list');
  PAYLOAD.graphics.forEach(function (g) {
    if (!g.source) return;
    var row = document.createElement('div');
    row.className = 'address';
    var name = document.createElement('span');
    name.textContent = g.name;
    var code = document.createElement('code');
    code.textContent = location.origin + '/' + g.source;
    var copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy';
    copy.setAttribute('aria-label', 'Copy the address of ' + g.name);
    copy.addEventListener('click', function () {
      // Refused, or a browser without it: the address is marked, for the person's own copy.
      var mark = function () { getSelection().selectAllChildren(code); };
      if (!navigator.clipboard) return mark();
      navigator.clipboard.writeText(code.textContent).then(function () {
        copy.textContent = 'Copied';
        setTimeout(function () { copy.textContent = 'Copy'; }, 2000);
      }, mark);
    });
    row.append(name, code, copy);
    list.appendChild(row);
    document.getElementById('addresses').hidden = false;
  });
})();

// ── TOO LONG TO FIT (owner ruling 2026-08-23, docs/SVG_IMPORT_PLAN.md §3) ────────────────────
// A graphic whose fit ladder ran out of room — panel filled, wrapped into the height the design
// has, shrunk to the readability floor — names the fields it could not hold through
// noacgTextOverflow(). The copy is never cut and the artwork is never reshaped to hide it, so
// the only thing left is to SAY SO, on the surface where the value is typed
// (docs/CONTROL_PANEL_PARITY.md §4: this page, the in-app cockpit and the hosted page together).
//
// Asked of the monitors directly rather than reported over the relay: these frames are ordinary
// same-origin pages this page built, the relay log is a COMMAND log with no report direction,
// and a warning is worth exactly one function call a second. Opened over file://, where the
// frames are opaque and the relay is absent, the read throws and the page carries on with no
// warning — which is where it stood before.
var overflowBy = { preview: {}, program: {} };
function readOverflow() {
  var moved = false;
  for (var stream in stageFrames) {
    for (var name in stageFrames[stream]) {
      var next = [];
      try {
        var w = stageFrames[stream][name].contentWindow;
        if (w && typeof w.noacgTextOverflow === 'function') next = w.noacgTextOverflow() || [];
      } catch (e) { next = []; }
      var prev = overflowBy[stream][name] || [];
      if (prev.join(',') !== next.join(',')) { overflowBy[stream][name] = next; moved = true; }
    }
  }
  if (moved) paintOverflow();
}
setInterval(readOverflow, 1000);

// ── WHERE EACH LIVE GRAPHIC STANDS (#1727), asked of the PROGRAM monitor the same way: it runs the
// relay's log as the output does. A ⚡ button the machine would ignore there reads grey and still
// presses (paintGrey): the monitor lags a press by a poll, and NoaCG Bridge can move the output
// off this log, so only the graphic on air knows, and its own guard drops what it ignores.
// Nothing reads grey while the monitor has not answered or not taken the cue in yet (still off),
// nor by a group that a TIMER moves: the log holds no timer, and a monitor in a hidden tab or
// loaded mid-show runs its own late. ──
// graphic -> group -> its state on PROGRAM ('' for a timed group), or null while not known
var airStates = {};
function groupsOnAir(groups) {
  if (groups.main !== undefined) return groups.main !== 'off';
  for (var id in groups) if (groups[id] !== 'off') return true;
  return false;
}
// A GRAPHIC THAT TOOK ITSELF OFF (control/selfClear.ts, #4163): a match event card leaves by its own
// timer and the log holds no row for it, so its cue would stay ON AIR and the next Take be an Out.
// The relay carries no report from the output, so PROGRAM says it: up since the newest Take or Out
// here, then off. One that comes up again (a Take PROGRAM had not run yet) is put back. Only a graphic
// with a drawn arrow to its exit; a hidden tab runs its timers late, so the mark goes late, never early.
var seenUp = {};       // graphic -> PROGRAM showed it since its newest cue row
var clearedLive = {};  // graphic -> the cue it took off itself, until its next cue row
function clearsItself(machine) {
  var main = machine && machine.groups && machine.groups[0];
  if (!main) return null;
  var exit = main.defaultPath ? main.defaultPath[main.defaultPath.length - 1] : undefined;
  return main.transitions.some(function (t) {
    return t.trigger !== 'lifecycle' && t.from !== main.initial && (t.to === main.initial || t.to === exit);
  }) ? main : null;
}
function noteSelfClear(name, machine, groups) {
  var main = clearsItself(machine);
  if (!main || !groups || groups[main.id] === undefined) return false;
  if (groups[main.id] !== main.initial) {
    seenUp[name] = true;
    if (!clearedLive[name]) return false;
    pgmLive[name] = clearedLive[name];
    delete clearedLive[name];
    return true;
  }
  if (!seenUp[name]) return false;
  // Played by the per-graphic panel, with no cue row: only the cards say it is up.
  var played = bare[name] === 'play';
  if (played) delete bare[name];
  if (!pgmLive[name]) return played;
  clearedLive[name] = pgmLive[name];
  delete pgmLive[name];
  return true;
}
function readAirStates() {
  var moved = false;
  var cleared = false;
  for (var name in stageFrames.program) {
    var groups = null;
    try {
      var w = stageFrames.program[name].contentWindow;
      var state = w && typeof w.noacgMachineState === 'function' ? w.noacgMachineState() : null;
      if (state && noteSelfClear(name, w.noacgMachine, state.groups)) cleared = true;
      if (state && state.groups && groupsOnAir(state.groups)) {
        groups = state.groups;
        w.noacgMachine.groups.forEach(function (group) {
          if (group.transitions.some(function (t) { return t.trigger === 'timer'; })) groups[group.id] = '';
        });
      }
    } catch (e) { groups = null; }
    if (JSON.stringify(groups) !== JSON.stringify(airStates[name] || null)) { airStates[name] = groups; moved = true; }
  }
  if (cleared) paint();
  else if (moved) paintStack();
}
setInterval(readAirStates, 100);
// controlModel.ts isEventLegal, restated: some group stands where an arrow carries the event.
function legalNow(g, event) {
  var groups = airStates[g.name];
  if (!groups) return true;
  var from = has(g.legal, event) ? g.legal[event] : {};
  for (var id in from) if (groups[id] === '' || from[id].indexOf(groups[id]) !== -1) return true;
  return false;
}

// The word on the button a refused one waits for (controlModel.ts openerOf, restated), as drawn here.
function waitsFor(g, event) {
  var groups = airStates[g.name] || {};
  var ways = has(g.openers, event) ? g.openers[event] : {};
  var first = null;
  for (var id in ways) {
    var way = ways[id][groups[id]];
    if (way && first && way !== first) return undefined;
    first = way || first;
  }
  var a = g.arranged;
  var word;
  if (first) a.sections.reduce(function (all, s) { return all.concat(s[1]); }, a.pinned.concat(a.more)).forEach(function (c) { if (c.event === first) word = c.label; });
  return word;
}

// ── State: selection, drafts, and the per-stream tally (graphic -> cue id). ──
var selectedId = PAYLOAD.cues.length ? (PAYLOAD.cues.filter(function (c) { return !c.onlyPressed; })[0] || PAYLOAD.cues[0]).id : null;
var drafts = {};   // cueId -> edited values overlay
// A live press's moved figures ride on the cue's values while its send is out (rule.ride), so a
// Take, an Update or a clock verb made meanwhile counts them, and only an accepted press writes
// them into the draft. A field typed since the press is the operator's, and wins.
// cueId -> field -> the figure a live press last wrote into the draft.
var pressWrote = {};
// cueId -> field -> true: typed here and not sent yet. Every other field of a cue on air follows
// what air is sent, by any page (followAir).
var typedHere = {};
function sentTyped(id, data) {
  for (var k in typedHere[id] || {}) if (String((drafts[id] || {})[k]) === data[k]) delete typedHere[id][k];
  keepTyped(id);
}
// WHAT WAS TYPED OUTLIVES THE PAGE (#4341): names typed before the show survive a reload and a
// restart of the launcher. This browser keeps each value typed here, per package folder (the
// relay's word for it), as { value, from, olds, log, row, unsent }:
//   from       the prepared value it stood for: a new export that prepares the field differently wins;
//   log, row   what it was typed after (log 0: before anything was sent): another value sent for the
//              cue since then wins (judgeTyped);
//   olds       what the cue held until then, which another page may send once more with the rest of it.
// Only words are carried into a new show: a number, the clock, a choice and whatever a button of the
// graphic moves are the STATE of the show they were typed in (#4158).
var byHand = {};       // cueId -> field -> the entry of the value typed here
var typedStore = null; // the key, once the relay has named its folder
function isShowState(g, c) {
  return c.kind === 'number' || (c.options || []).length > 0 || clockOn(g, c.key) || g.events.some(function (e) {
    return [e.adjust, e.set, e.add, e.remove].some(function (moves) { return !!moves && has(moves, c.key); });
  });
}
// A value as it is typed: a clock's is the time in it.
function typedWord(id, key, value) {
  var cue = cueById(id);
  return cue && clockOn(graphicByName(cue.graphic), key) ? clockPlain(plainValue(cue.graphic, key, value)) : value;
}
function readTyped() {
  try { return JSON.parse(localStorage.getItem(typedStore) || '{}') || {}; } catch (e) { return {}; }
}
function noteTyped(cue, key, value, before) {
  var mine = byHand[cue.id] || (byHand[cue.id] = {});
  var was = mine[key];
  var olds = was && (typedHere[cue.id] || {})[key] ? was.olds.slice(0, 1) : [before];
  // A send of this page that the log has not shown yet is older than what is typed after it.
  (wholeSent[cue.id] || []).slice(-3).forEach(function (w) { if (has(w.data, key)) olds.push(String(w.data[key])); });
  // What another page put on air while this was being typed is older than the typing too.
  var onAir = sentTo(cue.graphic, cue.id);
  if (pgmLive[cue.graphic] === cue.id && has(onAir, key)) olds.push(typedWord(cue.id, key, onAir[key]));
  mine[key] = { value: String(value), from: preparedValue(cue, key), olds: olds, log: logId, row: cursor, unsent: true };
}
// Another controller window writes here too, so the store is read again each time, and an entry
// that is no longer this page's is left as it is: only the field typed just now replaces one (true:
// every field typed here).
function keepTyped(id, typedNow) {
  if (!typedStore || !byHand[id]) return;
  var all = readTyped();
  var before = JSON.stringify(all);
  var kept = all[id] || (all[id] = {});
  for (var k in byHand[id]) {
    var mine = byHand[id][k];
    if (typedNow !== true && k !== typedNow && !(kept[k] && kept[k].value === mine.value)) { delete byHand[id][k]; continue; }
    if (typedWord(id, k, String((drafts[id] || {})[k])) !== mine.value) { delete byHand[id][k]; delete kept[k]; continue; }
    mine.unsent = !!(typedHere[id] || {})[k];
    kept[k] = mine;
  }
  var after = JSON.stringify(all);
  if (after === before) return;
  try { localStorage.setItem(typedStore, after); } catch (e) { /* full, or refused: it lasts as long as the page */ }
}
// The first row names the log of a show that had none; a new show's log is never put on older values.
function nameLog(log) {
  var first = !logId;
  logId = log;
  typedBack.forEach(function (t) { t.after = 0; });   // another log counts from its own first row
  if (!first) return;
  for (var id in byHand) {
    for (var k in byHand[id]) if (!byHand[id][k].log) byHand[id][k].log = log;
    keepTyped(id);
  }
}
var typedBack = [];   // the restored values, judged against the log from then on
function restoreTyped(folder) {
  typedStore = 'noacg.controller.typed.' + (folder || '');
  var all = readTyped();
  PAYLOAD.cues.forEach(function (cue) {
    // Typed before the relay answered: after everything it has.
    for (var early in byHand[cue.id] || {}) { byHand[cue.id][early].log = logId; byHand[cue.id][early].row = cursor; }
    keepTyped(cue.id, true);
    var g = graphicByName(cue.graphic);
    var back = {};
    (g ? g.controls : []).forEach(function (c) {
      var was = has(all, cue.id) && all[cue.id][c.key];
      if (!was || typeof was.value !== 'string' || was.from !== preparedValue(cue, c.key)) return;
      if (has(drafts[cue.id] || {}, c.key)) return;   // typed again already
      if (was.log && was.log !== logId && isShowState(g, c)) return;
      if (!offered(g, c.key, was.value)) return;
      back[c.key] = was.value;
      (drafts[cue.id] || (drafts[cue.id] = {}))[c.key] = was.value;
      (byHand[cue.id] || (byHand[cue.id] = {}))[c.key] = was;
      if (was.unsent) (typedHere[cue.id] || (typedHere[cue.id] = {}))[c.key] = true;
      typedBack.push({ cue: cue, key: c.key, entry: was, after: was.log === logId ? was.row : 0, met: false, gone: false });
      if (!was.log) { was.log = logId; was.row = 0; }
    });
    keepTyped(cue.id);
    if (editorCueId === cue.id) repaintFields(cue, back);
  });
}
// One program row, folded in already: does air now hold another value for a restored field? One of
// its old values sent again with the rest of a cue is not another, until the typed one has aired.
function judgeTyped(air, row) {
  var data = row.stream === 'preview' ? null : programData(row.msg || {});
  if (!data) return;
  var id = row.msg.cue || air.pgm[row.graphic];
  typedBack.forEach(function (t) {
    if (t.cue.id !== id || t.cue.graphic !== row.graphic || row.id <= t.after || !has(data, t.key)) return;
    var value = typedWord(t.cue.id, t.key, String(data[t.key]));
    if (value === t.entry.value) { t.met = true; t.gone = false; }
    else if (t.met || t.entry.olds.indexOf(value) === -1) t.gone = true;
  });
}
function dropReplaced() {
  typedBack = typedBack.filter(function (t) {
    var id = t.cue.id;
    var draft = drafts[id] || {};
    var now = (byHand[id] || {})[t.key];
    // Typed or pressed again here since. No entry at all: another window has typed over it.
    if (String(draft[t.key]) !== t.entry.value || (now && now !== t.entry)) return false;
    if (!t.gone) return true;
    delete draft[t.key];
    if (typedHere[id]) delete typedHere[id][t.key];
    keepTyped(id);
    var back = {};
    back[t.key] = true;
    if (editorCueId === id) repaintFields(t.cue, back);
    return false;
  });
}
// cueId -> this page's Takes and ✎ Updates of the cue to program, oldest first, less those that
// failed: each its number, the values it sent, and the draft and the press-written figures as they
// were then. A press that waited past one reads it.
var wholeSent = {};
var wholeSeq = 0;
function wholeSince(cue, seq) {
  var last = (wholeSent[cue.id] || []).slice(-1)[0];
  return last && last.seq > seq ? last : null;
}
function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function untyped(cue, was, key) {
  var now = (drafts[cue.id] || {})[key];
  return now === was[key] || now === (pressWrote[cue.id] || {})[key];
}
function pressedOut(cue) {
  return rule.riding(cue.id, function (was, key) { return untyped(cue, was, key); });
}
var pvwLive = {};  // graphic -> cueId on the preview stream
var pgmLive = {};  // graphic -> cueId on the program stream
var started = Date.now();
// THE SPACE MODE, per browser (docs/PLAYOUT_DASHBOARD.md §2f). This page runs on the relay's
// origin, so it keeps its own store; the key, the decision and the words all come from
// control/spaceMode.ts at generation time, so nothing here can drift from the React surfaces.
var SPACE_MODE_KEY = ${jsonForScript(CONTROLLER_SPACE_MODE_KEY)};
function readSpaceMode() {
  try { return localStorage.getItem(SPACE_MODE_KEY) === 'preview-then-take' ? 'preview-then-take' : 'take'; }
  catch (e) { return 'take'; }
}
var spaceMode = readSpaceMode();
// The TAKE button's three faces; only the classes are this page's own.
var FACES = ${jsonForScript(SPACE_FACES)};
// THE DECISION ITSELF, as the table of its outcomes computed from the shared function at
// generation time (control/spaceMode.ts spaceActionTable): per mode, the four states in the
// order off+fresh, off+previewed, live+fresh, live+previewed.
var SPACE_TABLE = ${jsonForScript(spaceActionTable())};
function spaceAction(mode, sel) { return SPACE_TABLE[mode][(sel.live ? 2 : 0) + (sel.previewed ? 1 : 0)]; }
// "ON PREVIEW" IS ONE CUE, held here the moment it is sent - never read back off the 400 ms
// log poll, because the owner's gesture is two presses in a row and a decision that waited
// for the poll previewed twice and aired nothing. The PREVIEW STREAM's per-graphic tally
// (pvwLive) stays what the log says; this is only what SPACE decides against.
var stagedId = null;
function cueById(id) { for (var i = 0; i < PAYLOAD.cues.length; i++) if (PAYLOAD.cues[i].id === id) return PAYLOAD.cues[i]; return null; }
function graphicByName(name) { for (var i = 0; i < PAYLOAD.graphics.length; i++) if (PAYLOAD.graphics[i].name === name) return PAYLOAD.graphics[i]; return null; }
function cueValues(cue) {
  var out = {};
  var g = graphicByName(cue.graphic);
  if (g) g.controls.forEach(function (c) { out[c.key] = String(c.value || ''); });
  for (var k in cue.values) out[k] = String(cue.values[k]);
  var d = drafts[cue.id] || {};
  for (var k2 in d) out[k2] = String(d[k2]);
  var pressed = pressedOut(cue).figures;
  for (var k3 in pressed) out[k3] = pressed[k3];
  return out;
}
// The cue's whole value set, and its place and size when the production holds any: what a Take,
// ✎ Update and a PREVIEW refresh send. The ± road and a clock row send data alone, which keeps
// the applied appearance (rule 1). It names its cue: a Take's values go before its cue row, and a
// page that has read only these must not take them for the cue still on the layer (followAir).
function cueUpdate(cue) {
  var msg = { t: 'update', cue: cue.id, data: cueValues(cue) };
  if (cue.appearance) msg.appearance = cue.appearance;
  return msg;
}
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
// A value going into a quoted ATTRIBUTE inside innerHTML needs the quote escaped as well —
// esc() is for text nodes, and a graphic named 6" Rule would end the attribute early.
function escAttr(s) { return esc(s).replace(/"/g, '&quot;'); }

function feed(text) {
  var el = document.getElementById('feed');
  var row = document.createElement('div');
  var t = new Date().toLocaleTimeString();
  row.innerHTML = '<span class="t">' + t + '</span>' + esc(text);
  el.insertBefore(row, el.firstChild);
  while (el.children.length > 80) el.removeChild(el.lastChild);
  document.getElementById('feed-last').textContent = ' · ' + t + '  ' + text;
}

// ── THE LIVE-PRESS RULE (control/livePress.ts, the production page's own copy, carried here as its
// source): a card's press acts only on the cue on its graphic's layer, and a moved figure
// counts from what this page sent while that send is out or until the log shows it back, else
// from what the log shows air was last sent. A value typed into the editor and not yet aired is
// never that base. This page's rows carry no id, so its own are known by their figures. ──
${LIVE_PRESS_PAGE_JS}
${ACTION_BUTTONS_PAGE_JS}
var airedVals = {};  // graphic -> field -> value, from the program rows of the log
// graphic -> cue -> field -> the value last sent for that cue while it is on the layer or going there.
// Air shows whatever was sent last, also for a cue another window had just replaced (#4267): that never
// becomes the value of the cue there now. A row that names no cue is the layer's cue's.
var sentFor = {};
// What the log says of the streams, as one record: the two tallies, air's values, each cue's and bare.
// bare: a graphic's program play or stop with no cue row after it, as the per-graphic panel sends one.
var bare = Object.create(null);
var air = { pgm: pgmLive, pvw: pvwLive, aired: airedVals, sent: sentFor, bare: bare };
// One log row into such a record: the live one, or the one the boot read builds (readBoot).
function foldAir(into, row) {
  var m = row.msg || {};
  var preview = row.stream === 'preview';
  if (m.t === 'cue') {
    var map = preview ? into.pvw : into.pgm;
    if (m.cue) map[row.graphic] = m.cue;
    else delete map[row.graphic];
  }
  // The per-graphic panel plays and stops with no cue row. For the record a boot read builds, a
  // graphic stopped and not played since is off air, whatever cue it last had.
  if (into.stopped) {
    var key = (preview ? 'pvw|' : 'pgm|') + row.graphic;
    if (m.t === 'stop') into.stopped[key] = true;
    else if (m.t === 'play' || m.t === 'cue') delete into.stopped[key];
  }
  if (preview) return;
  if (m.t === 'cue') delete into.bare[row.graphic];
  else if (m.t === 'play' || m.t === 'stop') into.bare[row.graphic] = m.t;
  if (m.t === 'stop') into.aired[row.graphic] = {};
  if (m.t === 'stop' || m.t === 'cue') {
    var on = m.t === 'cue' && m.cue;
    into.sent[row.graphic] = {};
    // Its Take's row: what air holds is this cue's.
    if (on) into.sent[row.graphic][on] = Object.assign({}, into.aired[row.graphic]);
  }
  var data = programData(m);
  if (!data) return;
  var aired = into.aired[row.graphic] || (into.aired[row.graphic] = {});
  var whose = m.cue || into.pgm[row.graphic];
  var byCue = into.sent[row.graphic] || (into.sent[row.graphic] = {});
  var sent = whose ? byCue[whose] || (byCue[whose] = {}) : {};
  for (var k in data) aired[k] = sent[k] = String(data[k]);
  // A row that names no cue is the layer's cue's, unless the per-graphic panel plays or stopped it since.
  if (into.last && whose && (m.cue || !into.bare[row.graphic])) noteLast(into.last, row.graphic, whose, m, data);
}
// cue -> field -> the value last sent for the cue, on air or not (#5015), and what the cue was prepared
// with then: undefined when no row says. A row that says nothing goes by the row before it.
function noteLast(last, graphic, id, m, data) {
  var cue = cueById(id);
  if (!cue || cue.graphic !== graphic) return;
  var of = last[id] || (last[id] = {});
  for (var k in data) {
    var value = String(data[k]);
    // A clock held at the match clock's end is still the cue's it belongs to (newRun).
    if ((clockSlots(value) || {}).run && clockSlots(value).run !== id && clockOn(graphicByName(graphic), k)) continue;
    of[k] = { value: value, prepared: !m.prepared ? (of[k] || {}).prepared : has(m.prepared, k) ? m.prepared[k] : value };
  }
}
function sentTo(g, id) { return (sentFor[g] || {})[id] || {}; }
var SENT_HOLD_MS = 7000; // a send's whole window and an attempt's time, as graphicVerbs.ts waits
// The cue the layer holds, or will once this page's own Take or Out there is back; null for none.
function layerCue(g) {
  var due = rule.cueDue(g);
  return due !== undefined ? due : pgmLive[g] || null;
}
// The cue the layer holds, null for none; false while this page's own Take or Out there is still out.
function holding(g) {
  var at = pgmLive[g] || null;
  return layerCue(g) === at ? at : false;
}
var rule = createLivePress({
  air: function (g) { return { aired: airedVals[g] || {}, cue: pgmLive[g] || null }; },
  holding: holding,
  setTimeout: function (run, ms) { return setTimeout(run, ms); },
  clearTimeout: function (t) { clearTimeout(t); },
  waitMs: SENT_HOLD_MS,
  byValue: true
});
// A press marked refused gives none: its graphic kept what it had.
function programData(m) { return m.t === 'update' ? m.data : m.t === 'event' && !m.refused ? m.payload : null; }
// This page's own Takes and Outs in a send, out from the press (one held for the boot read too).
function noteCues(items) {
  return items.filter(function (it) { return it.stream !== 'preview' && it.msg && it.msg.t === 'cue'; })
    .map(function (it) { return rule.cueSent(it.graphic, it.msg.cue || null); });
}
// Into the ledger, one entry per program row that gives figures, as the log shows them back one row
// at a time: a clock's two rows in one send hold different times. Its stops are noted to settle with
// the answer. The send's own press number is its first row's; stamp is its last. Each entry keeps the
// cue it was sent for: the one its row names, else the layer's.
function noteSent(items) {
  var stamp = rule.stamp();
  var entries = [];
  var stops = [];
  var cues = {};
  items.forEach(function (it) {
    if (it.stream === 'preview' || !it.msg) return;
    if (it.msg.t === 'stop') stops.push({ graphic: it.graphic, stamp: entries.length ? stamp + 1 : stamp });
    var data = programData(it.msg);
    if (!data) return;
    var f = {};
    for (var k in data) f[k] = String(data[k]);
    if (entries.length) stamp = rule.stamp();
    if (it.msg.cue) cues[it.graphic] = it.msg.cue;
    var entry = rule.book(it.graphic, stamp, f);
    entry.cue = cues[it.graphic] || layerCue(it.graphic);
    entries.push({ graphic: it.graphic, entry: entry });
  });
  return { stamp: stamp, entries: entries, stops: stops };
}
// A send that failed holds nothing: the newest send still out (if any) is the held figure again.
// A cue row that never reached the relay names nothing; one that did counts until the log shows it.
function settleSent(noted, cues, ok) {
  noted.entries.forEach(function (n) { rule.settle(n.graphic, n.entry, ok); });
  if (ok) noted.stops.forEach(function (s) { rule.stopped(s.graphic, s.stamp); });
  cues.forEach(function (drop) { if (ok) setTimeout(function () { drop(); cardsMoved(); }, SENT_HOLD_MS); else drop(); });
}
// A row from the log: what a program row takes past is the rule's, then the record moves.
function noteRow(row) {
  var commit = row.stream !== 'preview' && row.msg ? rule.hear([{ graphic: row.graphic, msg: row.msg }]) : null;
  foldAir(air, row);
  if (commit) commit();
}
// A program cue row from the log: this page's own Take or Out there, and every older one, is back.
function noteCue(row) {
  var cue = row.msg.cue || null;
  rule.heardCue(row.graphic, cue);
  rule.cueBack(row.graphic, cue);
}
// A cue's values as prepared, without the editor's unsent typing.
function preparedValue(cue, key) {
  if (Object.prototype.hasOwnProperty.call(cue.values, key)) return String(cue.values[key]);
  var g = graphicByName(cue.graphic);
  var found;
  (g ? g.controls : []).forEach(function (c) { if (c.key === key) found = String(c.value || ''); });
  return found;
}
// The same as a row carries it: null for a field the cue does not have.
function preparedWord(cue, key) {
  var value = preparedValue(cue, key);
  return value === undefined ? null : value;
}
// cue -> field -> a value on air when this page opened that the package before this one prepared
// differently ({ value, prepared }). Sent again as it is, it is still that package's.
var olderMarks = {};
function markOf(id, key, value) {
  var cue = cueById(id);
  var older = (olderMarks[id] || {})[key];
  return older && older.value === plainValue(cue.graphic, key, value) ? older.prepared : preparedWord(cue, key);
}
// What a press on the cue on air counts from: what this page sent for it while that counts, else what
// air was last sent for it, by any page.
function airBase(cue, key) {
  var sent = sentTo(cue.graphic, cue.id);
  return rule.base(cue.graphic, key, has(sent, key) ? sent[key] : preparedValue(cue, key), cue.id);
}
// ── PRESSES ON ONE GRAPHIC GO OUT IN ORDER (#1727): run() goes once the relay has answered the press
// before it and this page's own sends there (one pressed while it waited too) and, while taking()
// says so, once this page's own Takes and Outs there are back in the log. It waits a send's window
// (SENT_HOLD_MS) at the most, counted from the end of the boot read for a press held for that. ──
// look(): the read a ⚡ press needs just before it goes (refusals); run() is told whether it came in
// time with nothing of this page's sent since.
function inTurn(g, taking, run, look) {
  var gate = pressGate();
  var until = null;
  gate.then(function () { until = Date.now() + SENT_HOLD_MS; });
  // A wait the operator can notice is said, so a press is not made twice.
  var slow = setTimeout(function () { feed('Waiting for the relay: a press on ' + g); }, 400);
  var looked = false;
  var known = false;
  var turn = function () {
    var waits = rule.outs(g);
    if (rule.cueDue(g) !== undefined && taking()) waits.push(rule.cuesBack(g));
    var left = until - Date.now();
    if (!waits.length && left > 0 && look && !looked) {
      looked = true;
      return look().then(function (ok) { known = ok; return turn(); });
    }
    if (!waits.length || left <= 0) { clearTimeout(slow); return run(known && !waits.length); }
    looked = known = false;
    var timer;
    return Promise.race([Promise.all(waits), new Promise(function (end) { timer = setTimeout(end, left); })])
      .then(function () { clearTimeout(timer); return turn(); });
  };
  rule.after(g, [], gate, turn);
}
// ── ONE LIVE PRESS (livePress.ts), from a card or the editor: a ⚡ or a ± acts only on the
// cue on its graphic's layer, in its turn (inTurn). It is asked for its cue again then: an Out, or
// another cue there meanwhile, ends it. So does a correction of a figure it moves, typed and sent
// (✎ Update, Take) while it waited: the correction stands. build(at, baseOf, values) works out the
// send at its turn, counting each moved figure from baseOf (airBase), and answers
// { items, moved, said }; values are the cue's, a field typed since the press as this page last sent
// it since, else as it was at the press. An editor ⚡ on a cue while its
// graphic's layer holds no cue (offAir: an imported clock's Reset keeps its drawn time off air,
// #2117) is no live press: it counts from the cue's own values, and only before the cue's
// Take goes. The moved figures ride on the cue's values while the send is out and are written into
// the draft only when the relay takes it: a failed send leaves nothing behind. A field typed since
// the press keeps what was typed. ──
function pressLive(g, cue, build, offAir, look) {
  var at = Date.now();
  var atPress = JSON.parse(JSON.stringify(drafts[cue.id] || {}));
  var valuesAtPress = cueValues(cue);
  var due = rule.cueDue(g.name);
  var taking = due === cue.id;
  var live = pgmLive[g.name] === cue.id || taking;
  // Pressed before the boot read said what is on air: asked again at its turn.
  var early = !bootRead;
  if (!live && !(offAir && !pgmLive[g.name] && due === undefined)) { feed('Nothing sent: ' + cue.label + ' is not on air.'); return; }
  if (!relayOk) return;
  var wholeAtPress = wholeSeq;
  // This page's own Out, or its Take of another cue, is on its way there.
  if (live && layerCue(g.name) !== cue.id) { feedChanged(g.name); return; }
  var still = rule.claim(g.name, cue.id);
  // Pressed after this page's own Take, or with the layer unsettled at its turn: its rows first, as
  // the Out before a Take clears what a figure counts from.
  var unsettled = function () { return live && (taking || holding(g.name) === false); };
  inTurn(g.name, unsettled, function (known) {
    if (early && pgmLive[g.name] === cue.id) live = true;
    // This page's Take or ✎ Update of the cue sent since the press, if any.
    var since = wholeSince(cue, wholeAtPress);
    if (!still() || (live ? holding(g.name) !== cue.id : !!pgmLive[g.name] || since)) { feedChanged(g.name); return Promise.resolve(); }
    var values = cueValues(cue);
    for (var k in valuesAtPress) if (!untyped(cue, atPress, k)) values[k] = (since ? since.data : valuesAtPress)[k];
    var made = build(at, live ? function (key) { return airBase(cue, key); } : function (key) { return values[key]; }, values, known);
    // A clock's own field is worked out from the values above, so a corrected time runs on.
    for (var m in made.moved) {
      if (!since || clockOn(g, m)) continue;
      if (since.draft[m] === atPress[m] || since.draft[m] === since.wrote[m]) continue;
      feed('Nothing sent: ' + cue.label + ' was corrected after the press.');
      return Promise.resolve();
    }
    // The press number its send takes, which it takes at once.
    var off = rule.ride(cue.id, { graphic: g.name, moved: made.moved, was: atPress, stamp: rule.nextStamp() });
    if (editorCueId === cue.id) repaintFields(cue, made.moved);
    // Out of the cue's values once answered, or once its window ends with no answer, as the
    // ledger lets it go then; a success that comes later still keeps its figures (keepPressed).
    var settle = function () {
      off();
      if (editorCueId === cue.id) repaintFields(cue, made.moved);
    };
    return send(made.items, made.said, at, {
      cue: cue.id,
      then: function (ok, stamp) {
        if (ok) keepPressed(cue, made.moved, stamp, atPress);
        settle();
      },
      unheard: settle
    });
  }, look);
}
function feedChanged(graphic) { feed('Nothing sent: the cue on ' + graphic + ' changed.'); }
// An accepted send's pressed figures into the cue's draft: those no send pressed after it replaced,
// each unless the field was typed since (it no longer holds what it held at the press, nor what a
// press last wrote there).
function keepPressed(cue, pressed, stamp, was) {
  var figures = rule.unreplaced(cue.graphic, pressed, stamp, cue.id);
  var wrote = pressWrote[cue.id] || (pressWrote[cue.id] = {});
  for (var k in figures) {
    if (!has(figures, k) || !untyped(cue, was, k)) continue;
    (drafts[cue.id] || (drafts[cue.id] = {}))[k] = figures[k];
    wrote[k] = figures[k];
    if (undoClears[cue.id]) delete undoClears[cue.id][k];
    if (typedHere[cue.id]) delete typedHere[cue.id][k];
  }
  keepTyped(cue.id);
  if (editorCueId === cue.id) repaintFields(cue, figures);
}
function repaintFields(cue, figures) {
  var values = cueValues(cue);
  for (var k in figures) if (has(figures, k) && repaint[k]) repaint[k](values[k]);
  repaintNames(cue, figures);
}
// The boxes that name a row of a changed list: a number there can mean another name now.
function repaintNames(cue, changed) {
  var g = graphicByName(cue.graphic);
  (g ? g.controls : []).forEach(function (c) { if (c.names && has(changed, c.names.list) && repaint[c.key]) repaint[c.key](); });
}

// ── ONE ⚡ PRESS, from the editor or a card: the event on the cue's graphic, on program.
// The SAME rule as controlModel.ts eventPayload (this page ships without it): payload fields ride
// at the cue's current value; adjust fields (a goal's +1) ride moved by their delta, counted from
// airBase (adjustedValue, carried above); set fields (a score
// board's "New game") ride at the figure the control declares; add fields (a puzzle's "Reveal
// letter") ride with the source field's value appended as a line unless it is already one, and
// remove fields with the last such line taken out - an empty source, or a line the list does not
// hold, leaves the list off the wire. Every moved field is kept in the cue once the relay takes the
// press, which is what ⟳ TAKE re-sends (pressLive). offAir: the editor's own, on a cue not on air. ──
function fireEvent(g, cue, e, offAir) {
  pressLive(g, cue, function (at, baseOf, values, known) {
    var payload = null;
    var moved = {};
    (e.payload || []).forEach(function (key) {
      var v = values[key];
      if (v !== undefined) { payload = payload || {}; payload[key] = v; }
    });
    var move = function (key, value) {
      payload = payload || {};
      payload[key] = value;
      moved[key] = value;
    };
    var adjust = e.adjust || {};
    for (var ak in adjust) {
      if (!has(adjust, ak)) continue;
      move(ak, adjustedValue(baseOf(ak), adjust[ak], (e.min || {})[ak]));
    }
    var setTo = e.set || {};
    for (var sk in setTo) {
      if (!has(setTo, sk)) continue;
      move(sk, setTo[sk]);
    }
    // The list's non-empty lines, trimmed - controlModel.ts listLines, restated.
    var listLines = function (value) {
      var out = [];
      String(value == null ? '' : value).split('\\n').forEach(function (line) { var l = line.trim(); if (l) out.push(l); });
      return out;
    };
    var addTo = e.add || {};
    for (var lk in addTo) {
      if (!has(addTo, lk)) continue;
      var addSource = values[addTo[lk]];
      var addLine = String(addSource == null ? '' : addSource).trim();
      if (!addLine) continue;
      var added = listLines(baseOf(lk));
      if (added.indexOf(addLine) === -1) added.push(addLine);
      move(lk, added.join('\\n'));
    }
    var removeFrom = e.remove || {};
    for (var rk in removeFrom) {
      if (!has(removeFrom, rk)) continue;
      var removeSource = values[removeFrom[rk]];
      var removeLine = String(removeSource == null ? '' : removeSource).trim();
      var kept = listLines(baseOf(rk));
      var where = removeLine ? kept.lastIndexOf(removeLine) : -1;
      if (where === -1) continue;
      kept.splice(where, 1);
      move(rk, kept.join('\\n'));
    }
    // A press its graphic refuses still goes out, marked: an output NoaCG Bridge has moved off the log
    // may take it. Nothing of it is kept, and an Interval a scorebug from before #3196 drops still
    // stops its clock.
    var refusal = known && refusals.refusal(g.name, { t: 'event', event: e.event }, Date.now());
    var marked = refusal && { graphic: cue.graphic, stream: 'program', msg: { t: 'event', event: e.event, refused: true } };
    if (marked && payload) marked.msg.payload = payload;
    if (refusal) moved = {};
    if (refusal && !refusal.press) {
      var first = waitsFor(g, e.event);
      return { items: [marked], moved: moved, said: e.label + ' changed nothing on ' + cue.graphic + (first ? '. Press ' + first + ' first.' : '.') };
    }
    var eventRow = refusal ? { graphic: cue.graphic, stream: 'program', msg: { t: 'event', event: refusal.press } } : { graphic: cue.graphic, stream: 'program', msg: payload ? { t: 'event', event: e.event, payload: payload } : { t: 'event', event: e.event } };
    // A CLOCK VERB writes the clock's own value around its event row, in one batch so the
    // relay's order is the order the renderer applies (clockVerbRows, the wire's decision), counted from the cue's values with this
    // page's presses still out. The value is kept in the cue like a moved field, which is what
    // puts it on every later ⟳ TAKE and ✎ Update: a stamped value is idempotent, so re-sending it a
    // minute later still resolves to the right second, where a plain snapshot dragged a running
    // clock back to it on every score bump. An imported clock is folded on the way out (withClocks).
    var fields = clocksInFields(g);
    var wire = function (field) { return clockOf(fieldKey(cue.graphic, field)).held; };
    var clockIn = function (field) { return fields.filter(function (c) { return c.field === field; })[0]; };
    var step = clockVerbRows(fields, eventRow.msg, function (field) { return pressClockAt(cue, clockIn(field), values[field], at); }, at, wire);
    // Held by the match clock's own end under a time typed here and not sent, or under this cue's own
    // time where the clock was another cue's: that stays in the cue.
    for (var cf in step.values) {
      if (step.values[cf] === step.stopped[cf] && ((typedHere[cue.id] || {})[cf] || ownClockTime(cue, cf, '', at) !== null)) continue;
      moved[cf] = step.values[cf];
    }
    var items = step.rows.map(function (msg) { return msg === eventRow.msg ? eventRow : { graphic: cue.graphic, stream: 'program', msg: msg }; });
    if (marked) items.unshift(marked);
    return { items: items, moved: moved, said: '⚡ ' + e.label + ': ' + cue.graphic };
  }, offAir, refusals.follows(g.name) ? function () {
    return refusals.look().then(function (ok) { return ok && !sendsOut[g.name]; });
  } : undefined);
}
// A ± press on a number field: that field alone, a partial straight to program, counted from airBase.
function bumpLive(g, cue, c, dir) {
  pressLive(g, cue, function (at, baseOf) {
    var s = c.step != null ? c.step : 1;
    var next = adjustedValue(baseOf(c.key), dir * s, c.pressMin);
    var data = {};
    data[c.key] = next;
    return { items: [{ graphic: g.name, stream: 'program', msg: { t: 'update', data: data } }], moved: data, said: '± ' + c.label + ': ' + next + ' · ' + g.name };
  });
}

// WHAT A ⚡ CONTROL SAYS AND WHETHER IT PRESSES, worked out by the production page's own module
// (control/actionButtons.ts, carried above as actionButtons): the hover, the greying, the pick's
// options and the option that reads active. This page owes it only what it knows. Every press acts on
// the cue on air. The cue passed is the editor's, whose press also goes with nothing on its layer
// (#2117), where no machine state greys it; a card passes none.
function buttonContext(g, cue) {
  var on = pgmLive[g.name] || null;
  var labels = {};
  g.controls.forEach(function (c) { labels[c.key] = c.label; });
  var air = cueById(on);
  return {
    live: !!on,
    offAir: !!cue && !on,
    legal: function (event) { return !on || legalNow(g, event); },
    first: function (event) { return waitsFor(g, event); },
    labelOf: function (key) { return has(labels, key) ? labels[key] : undefined; },
    aired: on ? (airedVals[g.name] || {}) : null,
    airLabel: air ? air.label : undefined
  };
}
// A greyed ⚡ control. With no cue here to act on it is disabled; greyed by the machine alone it only
// looks it, because a live press is never blocked on a guess about where air stands.
function paintGrey(b, grey, ctx) {
  b.disabled = grey && !ctx.live && !ctx.offAir;
  if (grey && !b.disabled) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
}
// The editor's drawn ⚡ controls' repaints, rebuilt with its cue.
var buttonPaints = [];

// One graphic's ⚡ controls as the baked arrangement places them: pinned above the fold, the
// sections, and the hidden ones behind one drawer. A ONE-PRESS PICK is its word and one button
// per option. By SCAN rather than by a map keyed on the event: an event id is the author's own
// word, and a graphic with a control called 'constructor' would answer a function from a map.
function arrangedInto(host, g, press, context, paints) {
  var arranged = g && g.arranged ? g.arranged : { pinned: [], sections: [], more: [] };
  var declaredFor = function (event) {
    var found = null;
    (g ? g.events : []).forEach(function (e) { if (e.event === event) found = e; });
    return found;
  };
  var eventRow = function (actions, section) {
    var row = document.createElement('div');
    row.className = 'events-row';
    actions.forEach(function (a) {
      var e = declaredFor(a.event);
      if (!e) return;
      var control = { button: e, label: a.label, named: false, options: a.options };
      var modelNow = function () { return actionButtons.buttonFor(control, section, context()); };
      if (a.options) {
        var group = document.createElement('span');
        group.className = 'pick';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', a.label);
        var word = document.createElement('span');
        word.className = 'pick-label';
        word.textContent = a.label;
        group.appendChild(word);
        var options = [];
        a.options.options.forEach(function (o, i) {
          var b = document.createElement('button');
          b.className = 'pick-option';
          b.textContent = o.label;
          b.setAttribute('data-graphic', g.name);
          b.setAttribute('data-field', a.options.field);
          b.setAttribute('data-value', o.value);
          b.onclick = function () { press(modelNow().options[i].button); };
          group.appendChild(b);
          options.push(b);
        });
        paints.push(function () {
          var m = modelNow();
          options.forEach(function (b, i) {
            var o = m.options[i];
            b.className = 'pick-option' + (o.active ? ' active' : '');
            b.setAttribute('aria-pressed', o.active ? 'true' : 'false');
            paintGrey(b, o.disabled, context());
            b.title = o.title;
          });
        });
        row.appendChild(group);
        return;
      }
      var btn = document.createElement('button');
      btn.textContent = '⚡ ' + a.label;
      btn.onclick = function () { if (!modelNow().showing) press(e); };
      paints.push(function () {
        var m = modelNow();
        paintGrey(btn, m.disabled, context());
        btn.title = m.title;
      });
      row.appendChild(btn);
    });
    return row;
  };
// PINNED, above the fold and above the section headings - the handful this show presses.
  if (arranged.pinned.length > 0) {
    var pinnedRow = eventRow(arranged.pinned);
    pinnedRow.className = 'events-row events-pinned';
    host.appendChild(pinnedRow);
  }
  arranged.sections.forEach(function (section) {
    // The heading drawn over a row names its buttons in their hover, as on the production page.
    var heading = arranged.sections.length > 1 || section[0] !== 'Actions' ? section[0] : undefined;
    if (heading !== undefined) {
      var head = document.createElement('h4');
      head.textContent = heading;
      host.appendChild(head);
    }
    host.appendChild(eventRow(section[1], heading));
  });
  // HIDDEN, behind one disclosure: the production said "not in my way", which is not "gone" -
  // the machine still accepts these, and this page is the fallback a show drops to when the
  // network dies, so a tucked-away control must still be one click from the operator.
  if (arranged.more.length > 0) {
    var more = document.createElement('details');
    more.className = 'events-more';
    var summary = document.createElement('summary');
    summary.textContent = 'More (' + arranged.more.length + ')';
    more.appendChild(summary);
    more.appendChild(eventRow(arranged.more));
    host.appendChild(more);
  }
}

// The graphics whose ⚡ controls stand on a card, and so not in the editor.
var PINNED = PAYLOAD.pinned || [];
${CARD_WORDS_PAGE_JS}
${CONTROLLER_CARDS_JS}
// The cards and chips again, once for whatever moved: also what brings no log row (a send that left, was
// answered, failed or ran out of time; the relay going or coming back). Theirs alone: the rundown, the editor
// and the hold on TAKE (takeDrawn) keep their own paint. One card that fails never stops the page.
var relayGone = false;   // the first ping failed: no relay was found
var cardsDue = false;
function cardsMoved() {
  if (cardsDue) return;
  cardsDue = true;
  setTimeout(function () { cardsDue = false; paintCards(); paintPins(); }, 0);
}
function paintCards() {
  cards.forEach(function (card) {
    try { card.paint(); } catch (e) { console.error(e); }
  });
}
// Every ⚡ control on the page, the cards' and the editor's.
function paintStack() { paintCards(); paintButtons(); }
// The editor's, from what the layers hold now.
function paintButtons() {
  buttonPaints.forEach(function (repaint) { repaint(); });
}

// ── THE PIN STRIP (show-control-surfaces AC-7), built once (the pins are fixed at export) and
// painted like the cards. A cue whose Play is on a card has no chip. A chip presses its own cue: Play is the cue's Take to program (a cue
// already on air takes again, as a cue shortcut does), Out is its graphic's Out while the cue is up.
// Neither moves the selection or stages anything on PREVIEW. ──
var pinChips = [];
function buildPins() {
  var host = document.getElementById('pin-strip');
  if (!host) return;
  (PAYLOAD.pinCues || []).forEach(function (id) {
    var cue = cueById(id);
    if (!cue) return;
    var chip = document.createElement('div');
    chip.className = 'pin-chip';
    chip.setAttribute('data-testid', 'pin-chip');
    chip.setAttribute('data-kind', 'cue');
    chip.setAttribute('data-id', cue.id);
    var state = document.createElement('span');
    state.className = 'pin-state';
    state.setAttribute('data-testid', 'pin-state');
    var nm = document.createElement('span');
    nm.className = 'pin-name';
    nm.textContent = cue.label;
    var play = document.createElement('button');
    play.type = 'button';
    play.textContent = 'Play';
    play.setAttribute('data-testid', 'pin-play');
    marksTake(play, cue);
    play.onclick = function () { takeTo('program', cue, '⟳ Play now: '); };
    var out = document.createElement('button');
    out.type = 'button';
    out.textContent = 'Out';
    out.setAttribute('data-testid', 'pin-out');
    out.onclick = function () { if (pgmLive[cue.graphic] === cue.id) outCue('program', cue); };
    chip.appendChild(state);
    chip.appendChild(nm);
    chip.appendChild(play);
    chip.appendChild(out);
    host.appendChild(chip);
    pinChips.push({ cue: cue, el: chip, state: state, out: out });
  });
}
function paintPins() {
  pinChips.forEach(function (p) {
    var live = pgmLive[p.cue.graphic] === p.cue.id;
    var words = chipWords(p.cue);
    var up = live && isUp(p.cue.graphic);
    p.el.className = 'pin-chip' + (up ? ' live' : '') + (relayDown ? ' unheard' : '');
    if (up) p.el.setAttribute('data-live', 'true');
    else p.el.removeAttribute('data-live');
    say(p.state, words[1]);
    p.state.title = words[0];
    p.out.disabled = !live;
  });
}

// ── The verbs: each is ONE batch of protocol rows; the 'cue' meta row is what carries the
// tally to every follower (receivers ignore it — same shape as the hosted log). ──
// A pin chip passes its own cue (program only) and its feed word; every other caller takes the
// selection.
function outRows(names, stream) {
  var rows = [];
  names.forEach(function (g) {
    rows.push({ graphic: g, stream: stream, msg: { t: 'stop' } }, { graphic: g, stream: stream, msg: { t: 'cue', cue: null } });
  });
  return rows;
}
// ── A CUE THAT ASKS FIRST goes when its press was held for a second, or on Take in the line. ──
function marksTake(button, cue) {
  if (cue) button.setAttribute('data-takes', cue.id);
  else button.removeAttribute('data-takes');
  if (cue && cue.askFirst) button.setAttribute('data-asks', '');
  else button.removeAttribute('data-asks');
}
var askLine = document.getElementById('ask-first');
function clearAsk() { askLine.hidden = true; askLine.textContent = ''; }
var holds = pageHold({
  page: window,
  doc: document,
  now: pageNow,
  ms: ${HOLD_MS},
  stateOf: function (id) {
    var cue = cueById(id);
    return cue && cue.askFirst ? JSON.stringify([pgmLive[cue.graphic] === id, drafts[id] || {}]) : null;
  },
  line: function (id, yes) {
    clearAsk();
    var words = document.createElement('span');
    words.textContent = 'Hold for one second to take “' + cueById(id).label + '”.';
    askLine.appendChild(words);
    [['Take', function () { clearAsk(); yes(); }, 'first-yes'], ['Not now', clearAsk, 'first-no']].forEach(function (b) {
      var el = document.createElement('button');
      el.type = 'button';
      el.textContent = b[0];
      el.setAttribute('data-testid', b[2]);
      // The second half of a double click on what stood here is no answer.
      el.onclick = function (e) { if (e.detail < 2) b[1](); };
      askLine.appendChild(el);
    });
    askLine.hidden = false;
  },
  clear: clearAsk,
  changed: function () { feed('Nothing was sent: it changed while you held.'); },
});
function takeTo(stream, pinned, word) {
  var cue = pinned || cueById(selectedId);
  if (!cue) return;
  if (stream !== 'preview') {
    if (!holds.goes(cue.id, function () { takeTo(stream, pinned, word); })) return;
    clearAsk();
  }
  var items = [];
  if (stream === 'preview') {
    // ONE cue on PREVIEW, held synchronously (see stagedId). In 'preview-then-take' mode
    // staging REPLACES what was there, as it does on the React monitors: the other graphics
    // leave the preview stream so the stream shows the one cue the label names. In 'take'
    // mode the stream keeps its accumulating behaviour, which SPACE never consults.
    stagedId = cue.id;
    if (spaceMode === 'preview-then-take') {
      for (var other in pvwLive) if (other !== cue.graphic) {
        items.push({ graphic: other, stream: 'preview', msg: { t: 'stop' } });
        items.push({ graphic: other, stream: 'preview', msg: { t: 'cue', cue: null } });
      }
    }
  }
  // A layer holds one graphic: what else is up on this one goes off with the Take, by its own Out.
  // Before the boot read says what is up, only this page's own presses are known here; the rest go
  // as the send is released.
  var mates = stream === 'preview' && spaceMode === 'preview-then-take' ? [] : replacedBy(graphicByName(cue.graphic));
  var off = mates.filter(function (g) { return stream === 'preview' ? pvwLive[g] : layerCue(g); });
  items = items.concat(outRows(off, stream));
  var more = bootRead || !mates.length ? undefined : function () {
    return outRows(mates.filter(function (g) { return off.indexOf(g) === -1 && (stream === 'preview' ? pvwLive : pgmLive)[g]; }), stream);
  };
  items.push(
    cueRow(cue, stream, true),
    { graphic: cue.graphic, stream: stream, msg: { t: 'play' } },
    { graphic: cue.graphic, stream: stream, msg: { t: 'cue', cue: cue.id } },
  );
  send(items, (word || (stream === 'preview' ? '→ Preview: ' : '⟳ Take: ')) + cue.label + ' · ' + cue.graphic, undefined, undefined, more);
}
function updateLive() {
  var cue = cueById(selectedId);
  if (!cue || pgmLive[cue.graphic] !== cue.id) return;
  send([cueRow(cue, 'program')], '✎ Update: ' + cue.label);
}
function nextLive() {
  var cue = cueById(selectedId);
  if (!cue) return;
  if (!relayOk) return;
  // In its turn, as a live press goes. A Take or an Out here while it waits, or another cue there
  // from another page, ends it: it was a step of the showing before.
  var still = rule.claim(cue.graphic, false);
  // Pressed before the boot read said what is on air, it knows no other cue to compare with.
  var early = !bootRead;
  var acts = layerCue(cue.graphic);
  inTurn(cue.graphic, function () { return false; }, function () {
    if (!still() || (!early && layerCue(cue.graphic) !== acts)) { feedChanged(cue.graphic); return Promise.resolve(); }
    return send([{ graphic: cue.graphic, stream: 'program', msg: { t: 'next' } }], '» Next: ' + cue.graphic, undefined, { cue: acts });
  });
}
function outCue(stream, pinned) {
  var cue = pinned || cueById(selectedId);
  if (!cue) return;
  holds.end();
  send([
    { graphic: cue.graphic, stream: stream, msg: { t: 'stop' } },
    { graphic: cue.graphic, stream: stream, msg: { t: 'cue', cue: null } },
  ], '■ Out: ' + cue.graphic);
}
function allOut() {
  // Every graphic, not only what this page knows is live: an overlay left open since an earlier
  // show keeps a picture no log names (#4158).
  holds.end();
  var items = [];
  PAYLOAD.graphics.forEach(function (g) {
    items.push({ graphic: g.name, stream: 'program', msg: { t: 'stop', sound: false } });
    items.push({ graphic: g.name, stream: 'program', msg: { t: 'cue', cue: null } });
  });
  send(items, '■ All out');
}
// THE TOGGLE. One control puts the selected cue on air and takes it off again - the SPX
// gesture - and the button says which of the two it is about to do. Re-take (replaying a live
// cue's entrance) is a separate control with its own key, never this one wearing a second
// meaning while a cue happens to be live.
// e: the click or the key. Only a click bounces, and only while the layer holds the cue or this page's
// own Take of it is still out.
function toggleProgram(e) {
  var cue = cueById(selectedId);
  if (!cue) return;
  if (e.type === 'click' && layerCue(cue.graphic) === cue.id && bounce.justTook(cue.id)) return;
  var stale = turned.held(cue.id, e.timeStamp);
  if (stale) { feed(turnedNote(cue.label, stale)); return; }
  var next = spaceAction(spaceMode, { live: pgmLive[cue.graphic] === cue.id, previewed: stagedId === cue.id });
  if (next === 'take-off') {
    outCue('program');
    // The mixer cut: what leaves PROGRAM lands on PREVIEW. Already there in 'take' mode, where
    // selecting previewed it, and often in the other; only a cue the cursor came back to needs
    // the row.
    if (stagedId !== cue.id) takeTo('preview');
  } else if (next === 'preview') takeTo('preview');
  else { bounce.took(cue.id); takeTo('program'); }
}
function retake() {
  var cue = cueById(selectedId);
  if (cue && pgmLive[cue.graphic] === cue.id) takeTo('program');
}
// Walk the rundown from the keyboard: selecting is the same act as clicking a row, so it goes
// to PREVIEW in 'take' mode and is a cursor move in the other; nothing airs either way. With
// the toggle above, a whole production can be run from the keys alone - which is also what
// makes a Stream Deck (a keyboard emulator) work here.
function selectCue(id) {
  selectedId = id;
  if (spaceMode === 'take') takeTo('preview');
  paint();
}
function stepSelection(by) {
  var cues = PAYLOAD.cues.filter(function (c) { return !c.onlyPressed || c.id === selectedId; });
  if (!cues.length) return;
  var at = -1;
  for (var i = 0; i < cues.length; i++) if (cues[i].id === selectedId) at = i;
  var next = at < 0 ? (by > 0 ? 0 : cues.length - 1) : Math.min(cues.length - 1, Math.max(0, at + by));
  selectCue(cues[next].id);
  var el = document.getElementById('cue-' + selectedId);
  if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
}
document.getElementById('v-preview').onclick = function () { takeTo('preview'); };
document.getElementById('v-take').onclick = toggleProgram;
document.getElementById('v-retake').onclick = retake;
document.getElementById('v-update').onclick = updateLive;
document.getElementById('v-next').onclick = nextLive;
document.getElementById('v-out').onclick = function () { outCue('program'); };
document.getElementById('v-allout').onclick = allOut;
document.getElementById('space-mode').onchange = function (e) {
  spaceMode = e.target.checked ? 'preview-then-take' : 'take';
  try { localStorage.setItem(SPACE_MODE_KEY, spaceMode); } catch (err) { /* the choice lasts this session */ }
  // Switching keeps the picture still, as on the React pages: into 'preview-then-take' the
  // selection goes on PREVIEW if it is not there yet (a fresh page never previewed its first
  // cue), so the next SPACE airs it on every surface alike rather than previewing here alone.
  if (spaceMode === 'preview-then-take' && selectedId && stagedId !== selectedId) takeTo('preview');
  paint();
};

// The verb KEYS (docs/PLAYOUT_DASHBOARD.md §2). Never while typing — the fields live on this
// same surface, and a space inside a name must stay a space.
document.addEventListener('keydown', function (e) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  var el = e.target;
  var tag = el && el.tagName;
  // A checkbox, radio or button is an INPUT nobody types into, and it keeps focus after a click:
  // the SPACE after ticking one must still be the verb (the same rule as components/playoutKeys.ts).
  var typedInput = tag === 'INPUT' && el.type !== 'checkbox' && el.type !== 'radio' && el.type !== 'button';
  if (el && (el.isContentEditable || typedInput || tag === 'TEXTAREA' || tag === 'SELECT')) return;
  var key = String(e.key).toLowerCase();
  // V previews, not P: P is pause on the production page and the hosted page (components/
  // playoutKeys.ts), and one key must mean one verb on every surface. This page has no clips, so
  // P is simply unbound here.
  var run = { v: function () { takeTo('preview'); }, ' ': toggleProgram, r: retake,
    u: updateLive, n: nextLive, '0': function () { outCue('program'); },
    arrowup: function () { stepSelection(-1); }, arrowdown: function () { stepSelection(1); } }[key];
  if (!run) return;
  e.preventDefault();
  // One press per key held down, as on the production page: a held SPACE would take and stop over and over.
  if (e.repeat && key.indexOf('arrow') !== 0) return;
  run(e);
});

// ── The log follow: the tally comes from the LOG (never assumed locally), so a second
// controller window agrees with this one. ──
function applyRow(row) {
  var m = row.msg || {};
  if (bootLog) bootLog.live.push(row);
  airMoved = true;
  // The last this row leaves of the cue on the layer: an Out clears its values, a Take replaces them.
  if (row.stream !== 'preview' && (m.t === 'stop' || (m.t === 'update' && m.cue && m.cue !== pgmLive[row.graphic]))) followAir(row.graphic);
  noteRow(row);
  if (!bootLog && typedBack.length) { judgeTyped({ pgm: pgmLive }, row); dropReplaced(); }
  followClock(row);
  // Played again: it has to be seen up again before it can have taken itself off.
  if (m.t === 'play' && row.stream !== 'preview') delete seenUp[row.graphic];
  if (m.t !== 'cue') {
    if (m.t === 'update' || m.t === 'event') paintButtons();
    cardsMoved();
    return;
  }
  if (row.stream !== 'preview') {
    delete seenUp[row.graphic];
    delete clearedLive[row.graphic];
    noteCue(row);
  }
  paint();
}

// ── WHAT IS ON AIR WHEN THIS PAGE OPENS. A reload, or a second window, in the middle of a show
// finds the graphics on air: the outputs follow the log, not this page. So the page reads the whole
// log once and stands where one open all along would: the cue on each layer, the values last sent for
// each cue, on air or off, and each imported clock. The poll follows from the head meanwhile, so a slow read holds no
// live row back; the rows it brought are folded in after the ones read here. A read that failed is
// not a short log: it goes on from where it stopped until it has reached the head. ──
var bootLog = { at: 0, air: { pgm: {}, pvw: {}, aired: {}, sent: {}, bare: Object.create(null), stopped: {}, last: {} }, live: [] };
function readBoot(after, head) {
  relayLogWalk(after, function (row) {
    followClock(row);
    bootLog.at = row.id;
    foldAir(bootLog.air, row);
    judgeTyped(bootLog.air, row);
  }, function (at) {
    if (at < head) { setTimeout(function () { readBoot(at, head); }, 1000); return; }
    recoverAir();
    finishBootRead();
  });
}
function recoverAir() {
  var boot = bootLog;
  bootLog = null;
  boot.live.forEach(function (row) {
    if (row.id <= boot.at) return;
    foldAir(boot.air, row);
    judgeTyped(boot.air, row);
  });
  rule.own(PAYLOAD.graphics.map(function (g) { return g.name; }), function () {
    for (var part in air) {
      for (var old in air[part]) delete air[part][old];
      // The log outlives an export: a graphic this package no longer has is on no output of it.
      for (var name in boot.air[part]) {
        if (graphicByName(name) && !has(boot.air.stopped, part + '|' + name)) air[part][name] = boot.air[part][name];
      }
    }
  });
  dropReplaced();
  followEvery();
  PAYLOAD.cues.forEach(function (cue) {
    var last = boot.air.last[cue.id] || {};
    if (pgmLive[cue.graphic] !== cue.id) { giveBack(cue, last); return; }
    var older = olderMarks[cue.id] = {};
    for (var k in last) {
      if (last[k].prepared === undefined || last[k].prepared === preparedWord(cue, k)) continue;
      older[k] = { value: plainValue(cue.graphic, k, last[k].value), prepared: last[k].prepared };
    }
  });
  paint();
}
// A CUE OFF AIR WHEN THE PAGE OPENS GOES ON FROM WHAT WAS LAST SENT FOR IT (#5015): an Out and a reload
// are no new show, which starts with an empty log. What was typed here stays, and so does a prepared
// value the package has changed since: a corrected package unpacked over the old one keeps its log.
function giveBack(cue, last) {
  var g = graphicByName(cue.graphic);
  var draft = drafts[cue.id] || (drafts[cue.id] = {});
  var wrote = pressWrote[cue.id] || (pressWrote[cue.id] = {});
  var back = {};
  for (var k in last) {
    if (has(draft, k) || last[k].prepared !== preparedWord(cue, k) || ownInstant(g, k)) continue;
    var value = plainValue(cue.graphic, k, last[k].value);
    if (offered(g, k, value)) back[k] = draft[k] = wrote[k] = value;
  }
  if (editorCueId === cue.id) repaintFields(cue, back);
}
// A choice the package no longer has is not brought back.
function offered(g, key, value) {
  return !(g ? g.controls : []).some(function (c) {
    return c.key === key && (c.options || []).length > 0 && !c.options.some(function (o) { return (o.value !== undefined ? o.value : o) === value; });
  });
}
// A countdown to a fixed instant is never followed.
function ownInstant(g, key) {
  var clock = (g || {}).clock;
  return !!(clock && clock.events && clock.fixedInstant && key === clock.field);
}
// THE CUE ON AIR FOLLOWS AIR (#4153, #4169): what air holds goes into the cue, whichever page sent
// it, so this page's next Take or ✎ Update sends that and never an older copy. A field typed here
// and not sent yet stays as typed. What this page has sent for the cue counts before the log shows it
// back (rule.base); what it sent for another cue there never does, and neither does its own older
// press that reached the log after its newer send of the field (rule.overtaken). Nor does what another
// window sent for another cue, before it had read the Take here (sentFor, #4267). An imported clock's
// field is the time the cue last sent: the wire holds the rest (withClocks). A cue off air keeps the
// values it has: on a page just opened what was last sent for it (giveBack) and what was typed in this
// browser (restoreTyped).
var airMoved = false;   // a row was heard or a send answered since the cues last followed
function followEvery() {
  if (bootLog) return;
  airMoved = false;
  for (var g in pgmLive) followAir(g);
}
// A value as a cue holds it: an imported clock's is the time the cue last sent.
function plainValue(g, k, value) {
  var clock = (graphicByName(g) || {}).clock;
  if (!clock || !clock.events || k !== clock.field) return value;
  var slots = clockSlots(value);
  return slots ? slots.sent : clockPlain(value);
}
function followAir(g) {
  var cue = cueById(pgmLive[g]);
  if (bootLog || !cue) return;
  var plain = function (k, value) { return plainValue(g, k, value); };
  var aired = sentTo(g, cue.id);
  var draft = drafts[cue.id] || (drafts[cue.id] = {});
  var wrote = pressWrote[cue.id] || (pressWrote[cue.id] = {});
  var typed = typedHere[cue.id] || {};
  var values = cueValues(cue);
  var kept = {};
  for (var k in aired) {
    if (ownInstant(graphicByName(g), k)) continue;
    var value = plain(k, rule.base(g, k, aired[k], cue.id));
    // What was typed is on air, and nothing of this page's is still out to replace it.
    if (typed[k] && String(draft[k]) === typedWord(cue.id, k, value) && value === plain(k, aired[k])) delete typed[k];
    if (typed[k] || value === values[k] || rule.overtaken(g, k)) continue;
    kept[k] = draft[k] = wrote[k] = value;
  }
  keepTyped(cue.id);
  if (editorCueId === cue.id) repaintFields(cue, kept);
}
// One read at a time: a slow answer beside a second read would apply the same rows twice. A read
// with no answer after 5 s is given up, and an answer that still comes is not used.
var reading = null;
// Which log the cursor counts in: the relay's "log". When it changes (a new show, #4158), the
// cursor starts again. What is live here stays so: an overlay left open keeps its picture too.
var logId = 0;
// ── THE RELAY STOPPING MID-SHOW (#4155). The header says so once reads fail and none has been
// answered for RELAY_DOWN_MS, or one hangs, and says SHOW again at the first answer. ──
var RELAY_DOWN_MS = 1500;
var heardAt = Date.now();
var relayDown = false;
function noteRelay(answered) {
  if (answered) heardAt = Date.now();
  else if (Date.now() - heardAt < RELAY_DOWN_MS) return;
  if (relayDown === !answered) return;
  relayDown = !answered;
  paintMode();
  cardsMoved();
  feed(relayDown ? 'The relay is not answering' : 'The relay is answering again');
}
function paintMode() {
  var mode = document.getElementById('mode');
  mode.textContent = relayDown ? '○ RELAY NOT ANSWERING' : '● SHOW';
  mode.className = relayDown ? 'mode down' : 'mode on';
  mode.title = relayDown ? 'Presses may not reach air. If the relay window is closed, start the launcher again.' : '';
}
function poll() {
  // A clock send not back within its window stops counting (clockFollower).
  for (var ck in clocks) clocks[ck].settle(null);
  if (reading && Date.now() - reading.at < 5000) return;
  if (reading) noteRelay(false);
  var read = reading = { at: Date.now() };
  fetch('/relay/log?after=' + cursor)
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      if (reading !== read) return;
      reading = null;
      noteRelay(!!(data && data.rows));
      if (!data || !data.rows) return;
      noteHeard(read.at);
      var log = data.log || 0;
      var changed = (logId && log !== logId) || data.head < cursor;
      if (log !== logId) nameLog(log);
      // Which clock row was followed last is counted in the old log's ids too.
      if (changed) {
        cursor = 0;
        clockRowAt = {};
        // Nor does a native or declared clock of the old show stand in the new one.
        for (var fk in clocks) if (fk.split('|').length > 2) delete clocks[fk];
        return;
      }
      readingRows = true;
      try { for (var i = 0; i < data.rows.length; i++) { cursor = data.rows[i].id; applyRow(data.rows[i]); } }
      finally { readingRows = false; }
      takeDrawn();
      if (airMoved) followEvery();
    })
    .catch(function () {
      if (reading !== read) return;
      reading = null;
      noteRelay(false);
    });
}

// ── Painting: rundown, tallies, the editor for the selected cue. ──

// The graphics a Take of one takes off its layer: worked out by the export, since two graphics of
// different OBS scenes share a number and stay up together.
function replacedBy(g) { return (g && g.replaces) || []; }
// Which OTHER graphics sit on one graphic's layer: the row's number says so quietly.
function layerSharedWith(g) {
  if (!g) return [];
  return PAYLOAD.graphics.filter(function (o) { return o.name !== g.name && o.layer === g.layer; })
    .map(function (o) { return o.name; });
}

function paint() {
  var host = document.getElementById('cues');
  host.innerHTML = '';
  PAYLOAD.cues.forEach(function (cue, i) {
    var g = graphicByName(cue.graphic);
    var onAir = pgmLive[cue.graphic] === cue.id;
    var onPvw = pvwLive[cue.graphic] === cue.id;
    var sharing = layerSharedWith(g);
    var lay = g
      ? '<span class="lay' + (sharing.length ? ' shared' : '') + '" title="' +
        (sharing.length
          ? 'Shares layer ' + g.layer + ' with ' + escAttr(sharing.join(', ')) + '. ' + (replacedBy(g).length ? 'A Take of it takes ' + escAttr(replacedBy(g).join(', ')) + ' off air.' : 'They stay on air together, one over the other.')
          : escAttr(g.name) + ' airs on layer ' + g.layer) +
        '">L' + g.layer + '</span> · '
      : '';
    var el = document.createElement('div');
    // The id is what the arrow keys scroll into view — a rundown longer than its box would
    // otherwise move the selection somewhere the operator cannot see.
    el.id = 'cue-' + cue.id;
    el.className = 'cue' + (cue.id === selectedId ? ' selected' : '') + (onAir ? ' on-air' : onPvw ? ' on-pvw' : '');
    el.innerHTML =
      '<span class="no">' + (onAir ? '●' : (i + 1)) + '</span>' +
      '<span class="body"><span class="nm">' + esc(cue.label) + '</span>' +
      '<span class="sub">' + lay + esc(cue.note || cue.graphic) + '</span></span>' +
      (onAir ? '<span class="tag air">ON AIR</span>' : onPvw ? '<span class="tag pv">PVW</span>' : '');
    el.onclick = function () { selectCue(cue.id); };
    host.appendChild(el);
  });

  var pvwNames = [], pgmNames = [], pgmLayer = null;
  for (var a in pvwLive) { var c1 = cueById(pvwLive[a]); pvwNames.push(c1 ? c1.label : a); }
  for (var b in pgmLive) {
    var c2 = cueById(pgmLive[b]); pgmNames.push(c2 ? c2.label : b);
    var gg = graphicByName(b); if (gg && (pgmLayer === null || gg.layer > pgmLayer)) pgmLayer = gg.layer;
  }
  var sel = cueById(selectedId);
  // With nothing on the PREVIEW stream, 'take' mode names the selection (it is on its way
  // there); the other mode says the truth, because nothing is.
  document.getElementById('pvw-label').textContent = pvwNames.length
    ? pvwNames.join(' · ')
    : (spaceMode === 'preview-then-take' ? ${jsonForScript(PREVIEW_EMPTY_LABEL)} : (sel ? sel.label : ''));
  // Nothing is claimed about air until the log has been read.
  document.getElementById('pgm-label').textContent = pgmNames.length ? pgmNames.join(' · ') : bootLog ? '' : 'nothing on air';
  document.getElementById('pgm-layer').textContent = pgmLayer === null ? '' : 'L' + pgmLayer;
  document.getElementById('live-line').innerHTML = pgmNames.length
    ? 'on air: <b>● ' + esc(pgmNames.join(' · ')) + '</b>'
    : bootLog ? '' : '○ nothing on air';
  document.getElementById('live-line').title = pgmNames.join(' · ');
  document.getElementById('v-allout').disabled = !relayOk;
  // The toggle's faces, painted from the same decision the key runs.
  var selLive = !!(sel && pgmLive[sel.graphic] === sel.id);
  var next = spaceAction(spaceMode, { live: selLive, previewed: !!(sel && stagedId === sel.id) });
  var take = document.getElementById('v-take');
  take.innerHTML = esc(FACES[next].text) + ' <kbd>SPACE</kbd>';
  take.className = next === 'take-off' ? 'take live' : next === 'preview' ? 'take preview' : 'take';
  take.title = FACES[next].title;
  take.disabled = !sel;
  marksTake(take, next === 'take' ? sel : null);
  document.getElementById('space-mode').checked = spaceMode === 'preview-then-take';
  // Greyed, never removed: a verb that appeared would shove the ones after it sideways at the
  // moment a cue goes live.
  document.getElementById('v-retake').disabled = !selLive;
  marksTake(document.getElementById('v-retake'), sel);
  document.getElementById('v-update').disabled = !(sel && pgmLive[sel.graphic] === sel.id);
  document.getElementById('v-next').disabled = !(sel && pgmLive[sel.graphic]);
  document.getElementById('v-out').disabled = !(sel && pgmLive[sel.graphic]);

  paintEditor();
  paintStack();
  paintPins();
  takeDrawn();
}

// Which cue the FIELDS were built for. paint() runs on every log poll that brings a tally, and rebuilding
// the inputs each time replaces the element the operator is typing into: a poll landing between
// two keystrokes threw the half-typed value away and restored the cue's stored text. Only a
// change of SELECTED CUE needs new inputs; a tally change needs the header and nothing else.
var editorCueId = null;
// The −/+ pairs of the fields currently built, so the tally poll can grey them without
// rebuilding the inputs (which is what would eat a half-typed value).
var stepButtons = [];
// Every field's REPAINTER by key, for the same reason again: an ⚡ event that MOVES a field - a
// scoreboard's goal adjusting that side's score, a survey's reveal setting a row's switch, a
// puzzle's Reveal letter adding a line to the revealed list - repaints the new value into the
// box rather than rebuilding the editor around it.
var repaint = {};
var followers = {};      // the lists whose columns another field names, by that field (headedBox)
// Every field's box and its hidden TOO LONG mark, for the same reason once more: the warning
// arrives from a poll, and rebuilding a box to show it would take the focus out of the input
// the operator is typing into at exactly the moment they need to shorten it.
var overBoxes = {};

/** WHICH VALUES DO NOT FIT, for the cue the editor is pointed at — the monitor showing it is
 *  the one that knows: PROGRAM while the cue is on air, PREVIEW while it is staged. */
function paintOverflow() {
  var note = document.getElementById('ed-over');
  if (!note) return;
  var cue = cueById(editorCueId);
  var g = cue ? graphicByName(cue.graphic) : null;
  var onAir = cue && pgmLive[cue.graphic] === cue.id;
  var reported = (cue ? (overflowBy[onAir ? 'program' : 'preview'][cue.graphic] || []) : []);
  var labels = {};
  (g ? g.controls : []).forEach(function (c) { labels[c.key] = c.label; });
  var shown = [];
  for (var i = 0; i < reported.length; i++) {
    if (labels[reported[i]] !== undefined && shown.indexOf(reported[i]) === -1) shown.push(reported[i]);
  }
  note.textContent = shown.length === 1
    ? '\\u26A0 ' + labels[shown[0]] + ' ' + ${jsonForScript(OVERFLOW_NOTE_ONE)}
    : '\\u26A0 ' + shown.length + ' ' + ${jsonForScript(OVERFLOW_NOTE_MANY)};
  note.style.display = shown.length ? 'inline' : 'none';
  for (var key in overBoxes) {
    var bad = shown.indexOf(key) !== -1;
    overBoxes[key].box.className = bad ? 'field field-over' : 'field';
    overBoxes[key].mark.style.display = bad ? 'inline' : 'none';
  }
}

// THE ± LIVE NUMBERS AFFORDANCE (docs/PLAYOUT_DASHBOARD.md §7c): the pair acts on air, so it
// enables only while the edited cue is the one on air.
function paintSteppers(onAir) {
  for (var i = 0; i < stepButtons.length; i++) {
    var sb = stepButtons[i];
    sb.el.disabled = !onAir;
    sb.el.title = onAir
      ? 'Changes "' + sb.label + '" on air immediately'
      : 'This cue is not on air. Take it first.';
  }
}

// An edit of a list takes the box that names a row of it along (litNames.ts).
function withNames(cue, values) {
  var g = graphicByName(cue.graphic), out = Object.assign({}, values), held = cueValues(cue);
  var text = function (value) { return String(value === undefined || value === null ? '' : value); };
  (g ? g.controls : []).forEach(function (c) {
    if (!c.names || !has(values, c.names.list) || has(values, c.key)) return;
    var next = litBoxes.follow(cue.id + ':' + c.key, text(held[c.names.list]), text(values[c.names.list]), text(held[c.key]), c.names.reading, pgmLive[cue.graphic] === cue.id);
    if (next !== text(held[c.key])) out[c.key] = next;
  });
  return out;
}
// What is typed into a cue's boxes, or emptied by Clear all: staged, on every value it holds at once.
function stageValues(cue, values) {
  if (!drafts[cue.id]) drafts[cue.id] = {};
  values = withNames(cue, values);
  for (var key in values) {
    noteTyped(cue, key, values[key], cueValues(cue)[key]);
    if (undoClears[cue.id] && !listOf(cue, key)) delete undoClears[cue.id][key];
    drafts[cue.id][key] = values[key];
    (typedHere[cue.id] || (typedHere[cue.id] = {}))[key] = true;
    keepTyped(cue.id, key);
  }
  if (editorCueId === cue.id) repaintNames(cue, values);
  // Live-edit the PREVIEW: editing refreshes the PVW monitor without touching air. A cue
  // that is on both streams (the usual case after a Take) shows the staged version on PVW
  // and the aired one on PGM — which is what makes the pair worth having.
  if (pvwLive[cue.graphic] === cue.id) send([cueRow(cue, 'preview')]);
}
// A BOX THAT SETS A CLOCK takes its old value back when it is emptied (#4579): the cue holds what it
// held before this edit, and goes on following air where that was not typed. True for such a field.
// An edit begins at the first letter, and again once what was typed here is sent.
function setsClock(g, key) { return !!g && (g.setsClock || []).indexOf(key) !== -1; }
function clockBox(cue, g, key, input, stage) {
  if (!setsClock(g, key)) return false;
  var before = null;
  var marked = function () { return !!(typedHere[cue.id] || {})[key]; };
  input.oninput = function () {
    input.removeAttribute('data-value');
    var draft = drafts[cue.id] || (drafts[cue.id] = {});
    if (before && before.staged && !marked()) before = null;
    if (!before) before = { drafted: has(draft, key), value: draft[key], typed: marked(), entry: (byHand[cue.id] || {})[key], staged: false };
    if (!noClockValue(input.value)) { before.staged = true; stage(input.value); return; }
    if (before.typed) { if (before.staged) stage(before.value); return; }
    if (!before.staged) { before = null; return; }
    if (before.drafted) draft[key] = before.value; else delete draft[key];
    delete typedHere[cue.id][key];
    keepTyped(cue.id, key);
    if (before.entry) { byHand[cue.id][key] = before.entry; keepTyped(cue.id, key); }
    before = null;
    followAir(cue.graphic);
    if (pvwLive[cue.graphic] === cue.id) send([cueRow(cue, 'preview')]);
  };
  input.onchange = input.onblur = function () {
    if (onlyWindowLeft(input)) return;
    input.removeAttribute('data-value');
    before = null;
    var held = cueValues(cue)[key];
    if (noClockValue(input.value)) input.value = clockOn(g, key) ? clockPlain(held) : held;
  };
  return true;
}
// CLEAR ALL empties the table of the cue in the editor, as if each cell were typed empty: it airs on
// ⟳ TAKE or ✎ Update and never by itself. Undo brings back every cell nobody has written in since.
var undoClears = {};   // cueId -> field -> what Clear all took away
// A field drawn as a list table: one box for many cells, so what is typed in it leaves its Undo.
function listOf(cue, key) {
  var g = graphicByName(cue.graphic);
  return (g ? g.controls : []).filter(function (c) { return c.key === key && c.list; })[0] || null;
}
function clearTable(cue, empty) {
  var values = cueValues(cue);
  var was = Object.assign({}, undoClears[cue.id]), now = {}, any = false;
  for (var key in empty) {
    var value = values[key] !== undefined ? String(values[key]) : '';
    if (value === empty[key]) continue;
    var c = listOf(cue, key);
    was[key] = c && was[key] !== undefined ? takenList(c, was[key], value) : value;
    now[key] = empty[key];
    any = true;
  }
  if (!any) return;
  stageValues(cue, now);
  undoClears[cue.id] = was;
  editorCueId = null;
  paintEditor();
}
// The press that brings an emptied table back, or null while nothing in it is to come back.
function undoOf(cue, empty) {
  // Read again at the press: typing and buttons write without painting the editor again.
  var back = function () {
    var values = cueValues(cue), was = undoClears[cue.id] || {}, out = {};
    for (var key in empty) {
      if (was[key] === undefined) continue;
      var c = listOf(cue, key);
      if (c) out[key] = restoredList(c, was[key], values[key]);
      else if (String(values[key]) === empty[key]) out[key] = was[key];
    }
    return out;
  };
  if (Object.keys(back()).length === 0) return null;
  return function () {
    var now = back();
    stageValues(cue, now);
    for (var key in now) delete undoClears[cue.id][key];
    editorCueId = null;
    paintEditor();
  };
}

function paintEditor() {
  var wrap = document.getElementById('editor');
  var cue = cueById(selectedId);
  if (!cue) { wrap.style.display = 'none'; editorCueId = null; return; }
  wrap.style.display = 'block';
  var g = graphicByName(cue.graphic);
  var onAir = pgmLive[cue.graphic] === cue.id;
  var onPvw = pvwLive[cue.graphic] === cue.id;
  // The number fields an ⚡ event carries as PAYLOAD (docs/PLAYOUT_DASHBOARD.md §7c): those get
  // no live bump. They are set by their own action, and a second road to them would air a value
  // without the state that gives it meaning — so their steppers stage like any other edit.
  var payloadKeys = {};
  (g ? g.events : []).forEach(function (e) {
    (e.payload || []).forEach(function (k) { payloadKeys[k] = true; });
  });
  var hasBump = (g ? g.controls : []).some(function (c) { return c.kind === 'number' && !payloadKeys[c.key]; });
  wrap.className = 'editor' + (onAir ? ' live' : onPvw ? ' pvw' : '');
  document.getElementById('ed-kicker').textContent = onAir ? 'EDITING ON-AIR CUE' : 'EDITING PREVIEW CUE';
  document.getElementById('ed-name').textContent = cue.label;
  // What the operator's next keystroke will DO — and the one exception to it, said out loud on
  // the graphics that have one: a −/+ press changes the figure on air by itself, which is also
  // why it has nothing to do until the cue is taken.
  document.getElementById('ed-fate').textContent = onAir
    ? (hasBump ? 'changes push live on ✎ Update · − / + act on air' : 'changes push live on ✎ Update')
    : (hasBump ? 'changes air on ⟳ TAKE · − / + act on air, so they wait for it' : 'changes air on ⟳ TAKE');

  // The pair GREYS off air, on the tally this page reads from the log — so a take made on
  // another device enables it here too. Called before the early return below, because a tally
  // change needs exactly this and nothing else.
  paintSteppers(onAir);

  // Same cue as last time: the header above is the whole update. Leave the inputs alone.
  if (editorCueId === cue.id) { paintOverflow(); return; }
  editorCueId = cue.id;

  var fields = document.getElementById('editor-fields');
  fields.innerHTML = '';
  stepButtons = [];
  repaint = {};
  followers = {};
  overBoxes = {};
  var values = cueValues(cue);
  (g ? g.controls : []).forEach(function (c) {
    var box = document.createElement('div');
    box.className = 'field';
    var label = document.createElement('label');
    // The field's ID rides with its name here too, so this page and FIELDS.md agree.
    label.textContent = c.key.toUpperCase() + ' · ' + c.label;
    // …plus the TOO LONG mark, hidden until the graphic reports this value as unfittable. One
    // line at the top of a long field list does not say which box to shorten.
    var overMark = document.createElement('b');
    overMark.className = 'over-mark';
    overMark.title = ${jsonForScript(OVERFLOW_FIELD_HINT)};
    overMark.textContent = ' \\u26A0 ' + ${jsonForScript(OVERFLOW_FIELD_MARK)};
    overMark.style.display = 'none';
    label.appendChild(overMark);
    overBoxes[c.key] = { box: box, mark: overMark };
    box.appendChild(label);
    // Editing a field STAGES it. Off air it airs on ⟳ TAKE, on air on ✎ Update — which is what
    // the header above has always promised, and what the other two operator surfaces do. This
    // page used to push the whole value set on every keystroke of a live cue, so a name being
    // typed reached air letter by letter.
    var stage = function (val) {
      var one = {};
      one[c.key] = val;
      stageValues(cue, one);
    };
    var input;
    var drawTable = function () {
      var text = cueValues(cue)[c.key] !== undefined ? String(cueValues(cue)[c.key]) : '';
      var list = listTable({
        columns: c.list.columns, reading: c.list.reading, text: text, order: c.list.order, orderKey: cue.id + ':' + c.key, byHand: (cue.handOrdered || []).indexOf(c.key) >= 0, changed: stage,
        clear: c.list.clears && function () { clearTable(cue, emptiedList(c, cueValues(cue)[c.key])); }, undo: undoOf(cue, emptiedList(c, text))
      });
      repaint[c.key] = function (value) { list.paint(String(value)); };
      return list.element;
    };
    if (c.list && c.list.headings) {
      var headed = headedBox(c, function () { return cueValues(cue)[c.list.headings]; }, function () {
        if (c.list.columns.length > 0) return drawTable();
        var plain = document.createElement('textarea');
        plain.oninput = function () { stage(plain.value); };
        repaint[c.key] = function (value) { plain.value = value === undefined ? '' : value; };
        repaint[c.key](cueValues(cue)[c.key]);
        return plain;
      });
      followers[c.list.headings] = headed.follow;
      box.appendChild(headed.element);
      fields.appendChild(box);
      return;
    }
    if (c.list) {
      box.appendChild(drawTable());
      fields.appendChild(box);
      return;
    }
    if (c.names) {
      var textNow = function (key) { var now = cueValues(cue)[key]; return String(now === undefined || now === null ? '' : now); };
      var names = nameBox(c, cue.id + ':' + c.key, function () { return textNow(c.names.list); }, function () { return textNow(c.key); }, stage);
      repaint[c.key] = names.paint;
      box.appendChild(names.element);
      fields.appendChild(box);
      return;
    }
    if (c.kind === 'lines') { input = document.createElement('textarea'); }
    else if (c.kind === 'select') {
      var opts = c.options || [];
      // The in-app control's rule, kept in step: a SHORT constrained choice (a quiz's A/B/C/D)
      // renders as segmented buttons; longer lists keep the dropdown.
      var segmented = opts.length > 0 && opts.length <= 5 && opts.every(function (o) {
        return String(o.label !== undefined ? o.label : o).length <= 4;
      });
      if (segmented) {
        var seg = document.createElement('div');
        seg.className = 'seg';
        var current = values[c.key] !== undefined ? values[c.key] : '';
        opts.forEach(function (o) {
          var val = o.value !== undefined ? o.value : o;
          var b = document.createElement('button');
          b.type = 'button';
          b.textContent = o.label !== undefined ? o.label : o;
          if (val === current) b.className = 'on';
          b.onclick = function () {
            for (var n = seg.firstChild; n; n = n.nextSibling) n.className = '';
            b.className = 'on';
            stage(val);
          };
          seg.appendChild(b);
        });
        // A set on this choice (a survey's Reveal 3 writing "on") lights the segment it named.
        repaint[c.key] = function (value) {
          var n = seg.firstChild;
          opts.forEach(function (o) { if (n) { n.className = (o.value !== undefined ? o.value : o) === value ? 'on' : ''; n = n.nextSibling; } });
        };
        box.appendChild(seg);
        fields.appendChild(box);
        return;
      }
      input = document.createElement('select');
      opts.forEach(function (o) {
        var opt = document.createElement('option');
        opt.value = o.value !== undefined ? o.value : o;
        opt.textContent = o.label !== undefined ? o.label : o;
        input.appendChild(opt);
      });
    } else if (c.kind === 'number') {
      // The −/+ steppers the other two renderers carry (one-control doctrine): a score is
      // bumped far more often than typed. There is ONE pair per number field and it means ONE
      // thing — §7c's ± LIVE NUMBERS bump, a partial straight to program — so it enables only
      // while the edited cue is the one on air and greys otherwise, exactly as the two React
      // surfaces do. It used to stage silently off air instead, which is a second meaning with
      // no feedback at all: the figure moved on screen and nothing said it had not aired.
      // A field an ⚡ event carries as PAYLOAD is the exclusion (§7c): its pair never airs
      // anything, so it stages at all times and is never greyed — greying it would strand the
      // only stepper the field has.
      var bumpsAir = !payloadKeys[c.key];
      if (bumpsAir) {
        var mark = document.createElement('b');
        mark.className = 'airmark';
        mark.textContent = 'act on air';
        label.appendChild(mark);
      }
      input = document.createElement('input');
      input.type = 'number';
      input.value = values[c.key] !== undefined ? values[c.key] : '';
      if (!clockBox(cue, g, c.key, input, stage)) input.oninput = function () { stage(input.value); };
      // A figure that arrives while the box stands empty is what a refused one goes back to (control/numberComma.ts).
      repaint[c.key] = function (value) { if (!setsClock(g, c.key) || !emptiedByHand(input)) input.value = value; else input.setAttribute('data-value', value); };
      var numRow = document.createElement('div');
      numRow.className = 'numrow';
      var makeStep = function (dir, label) {
        var sb = document.createElement('button');
        sb.type = 'button';
        sb.className = 'step';
        sb.textContent = label;
        sb.title = 'Stages this number: it is set on air by its own ⚡ action';
        sb.onclick = function () {
          // THE ONE DATA WRITE THAT AIRS IMMEDIATELY (docs/PLAYOUT_DASHBOARD.md §7c): a −/+ press
          // on a number field of the ON-AIR cue, through the live-press rule (bumpLive). PARTIAL on
          // purpose — only that key travels, because ✎ Update sends the cue's whole value set and
          // riding it would publish every other staged edit too: a score bump must never air a
          // half-typed name. The greying above is the affordance; the rule is the same fact
          // enforced, so a press that beats the poll cannot air on a cue that is no longer live.
          if (bumpsAir) { bumpLive(g, cue, c, dir); return; }
          var s = c.step != null ? c.step : 1;
          var next = adjustedValue(cueValues(cue)[c.key], dir * s, c.pressMin);
          input.value = next;
          stage(next);
        };
        // The bumping pair's enabled state and words are painted from the tally, every poll.
        if (bumpsAir) stepButtons.push({ el: sb, label: c.label });
        else sb.setAttribute('data-held-runs', '');
        return sb;
      };
      numRow.appendChild(makeStep(-1, '−'));
      numRow.appendChild(input);
      numRow.appendChild(makeStep(1, '+'));
      box.appendChild(numRow);
      fields.appendChild(box);
      return;
    } else {
      input = document.createElement('input');
      input.type = 'text';
    }
    // THE CLOCK FIELD HOLDS THE WIRE VALUE, which while the clock runs carries its origin stamp
    // ("45:00@1755600000000"). An operator reads and types the time alone, so the box shows the
    // plain half; typing replaces the whole value, which is right — a typed time is a
    // correction, and a correction has no origin but the moment it lands.
    var raw = values[c.key] !== undefined ? values[c.key] : '';
    var isClock = clockOn(g, c.key);
    if (isClock) raw = clockPlain(raw);
    input.value = raw;
    if (!clockBox(cue, g, c.key, input, stage)) input.oninput = function () { stage(input.value); };
    // A text box, a line list or a dropdown an ⚡ event moves (a set, an add, a remove) is
    // repainted like a number; the clock box shows the plain time of the value it is given.
    repaint[c.key] = isClock ? function (value) { if (!emptiedByHand(input)) input.value = clockPlain(value); } : function (value) { input.value = value; };
    box.appendChild(input);
    tellFollower(box, c.key, repaint, followers);
    fields.appendChild(box);
  });
  if (g && g.table) tabulateFields(fields, g.controls, g.table, function (key) { return overBoxes[key] && overBoxes[key].box; },
    function () { clearTable(cue, g.table.cleared); }, undoOf(cue, g.table.cleared));
  // The pairs just built have never seen the tally: paint them before they are looked at. The
  // boxes have never seen the overflow report either, for the same reason.
  paintSteppers(onAir);
  paintOverflow();

  // The graphic's OPERATOR EVENTS (its state machine's buttons) — the capability module the
  // machine declares; a graphic with none shows none. Interactive graphics (polls, Q&A, chat)
  // add their operator actions in this same region (docs/PLAYOUT_DASHBOARD.md §8).
  //
  // ORDER, SECTION, WORD, PINNED AND HIDDEN all come from \`g.arranged\`, which the generator
  // resolved with the one \`arrangeControls\` the two React surfaces call
  // (docs/CONTROL_PANEL_ANY_GRAPHIC.md §6e: ARRANGE renders on all three deployments). It is
  // read here rather than recomputed because an arrangement is AUTHORED state, fixed when the
  // zip was written - unlike the payload rule below, which reads live values at press time and
  // therefore has to be restated in this page's own JS. A production with no profile gets the
  // author's own grouping and empty pinned/hidden lists, so this is also the panel a
  // profile-less package always had. (No backticks in this file's emitted script - it IS a
  // template literal, and one would end the string mid-page.)
  var events = document.getElementById('editor-events');
  events.innerHTML = '';
  buttonPaints = [];
  // A PINNED graphic's controls are on its card in the stack above, so nothing is drawn twice.
  if (PINNED.indexOf(cue.graphic) === -1) {
    // As on the production page, a press acts on the cue on the graphic's layer, whichever cue is
    // selected (docs/PLAYOUT_DASHBOARD.md §7b); with none there it is the selected cue's own.
    arrangedInto(events, g, function (e) {
      var on = cueById(layerCue(g.name)) || cue;
      fireEvent(g, on, e, on === cue);
    }, function () { return buttonContext(g, cue); }, buttonPaints);
  }
}

function tick() {
  var s = Math.floor((Date.now() - started) / 1000);
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  document.getElementById('clock').textContent =
    pad(Math.floor(s / 3600)) + ':' + pad(Math.floor((s % 3600) / 60)) + ':' + pad(s % 60);
}
setInterval(tick, 1000);

// ── Boot: relay first (the controller is nothing without it), then follow the log. ──
fetch('/relay/ping')
  .then(function (r) { return r.ok ? r.json() : null; })
  .then(function (d) {
    if (!d || !d.ok) throw new Error('no relay');
    relayOk = true;
    cursor = d.head || 0;
    logId = d.log || 0;
    restoreTyped(d.folder);
    paint();
    readBoot(0, cursor);
    refusals.start();
    setTimeout(finishBootRead, 5000);
    paintMode();
    setInterval(poll, ${RELAY_POLL_MS});
  })
  .catch(function () {
    relayGone = !relayOk;
    cardsMoved();
    document.getElementById('mode').textContent = '○ NO RELAY';
    document.getElementById('nolisten').style.display = 'block';
  });
buildStack();
buildPins();
paint();
</script>
</body>
</html>`;
}
