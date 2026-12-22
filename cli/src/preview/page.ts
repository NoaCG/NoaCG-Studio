// The page `noacg preview` serves: the graphic over a ground, and beside it two things to press.
// "Controls" is the package's own generated control panel, in a frame: it is the one NoaCG
// generated for this graphic, so what a person presses here is what an operator gets. "Tune" is
// this page's own: a control for each value the graphic's style contract declares, written
// straight back to the package's files (docs/work-specs/graphic-creator-in-claude-code/spec.md,
// decisions 6 to 9).
//
// The page cannot reach into either frame: they live on a second origin (./server.ts). It sizes
// them, paints the ground behind the graphic, reloads a frame when its files change, and sends
// the graphic a value while a control is being dragged (./frame.ts receives it). A reloaded
// graphic announces itself on the control channel and the panel replays the field values and the
// state it was in, so an edit shows without losing where the person was.

import { CHECKER, GROUND_PLATES } from '../screenshot.js';
import type { TuneControl } from './tune.js';

export interface PreviewPageConfig {
  name: string;
  width: number;
  height: number;
  graphicUrl: string;
  /** Null when the package has no generated panel yet (it was never validated). */
  panelUrl: string | null;
  /** Sources edited after the last `noacg validate`: the panel is from that check. */
  edited: boolean;
  /** The origin the two frames are served from. */
  contentOrigin: string;
  /** What a write from this page has to present (./server.ts). */
  tuneToken: string;
  /** The selector of the element selected before this load, or null. */
  selected: string | null;
}

/** The grounds a graphic is looked at over, the same ones `noacg screenshot --background` paints. */
const GROUNDS: Array<{ id: string; label: string; css: string }> = [
  { id: 'checker', label: 'Transparent', css: CHECKER },
  { id: 'video', label: 'Video', css: GROUND_PLATES.video },
  { id: 'light', label: 'Bright video', css: GROUND_PLATES.light },
  { id: 'black', label: 'Black', css: '#000' },
];

/** What a framed package may do that a browser denies a frame from another origin by default. A
 *  package exported before #2854 also releases its sound on `unload` (current ones use `pagehide`
 *  only), and a graphic with sound plays it on the Take. Without this the console fills with
 *  refusals that read like faults in the graphic. */
export const FRAME_FEATURES = ['unload', 'autoplay'] as const;
/** A package's frame runs its scripts and keeps its own origin (the panel and the graphic talk over
 *  a channel of that origin). Everything else a frame can do to the window around it stays off:
 *  it cannot open a window, send the page somewhere else, or put up a dialog. */
const FRAME_ALLOW = `sandbox="allow-scripts allow-same-origin" allow="${FRAME_FEATURES.join('; ')}"`;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

interface ClientConfig {
  width: number;
  height: number;
  grounds: Record<string, string>;
  contentOrigin: string;
  tuneToken: string;
  selected: string | null;
}

/** What `GET /tune` answers (./server.ts tuneState). Declared here because the page reads it. */
export interface TuneState {
  /** `note` says why a value has no control, when the reason is not its kind. */
  vars: Array<{ name: string; value: string; label: string; control: TuneControl; note?: string }>;
  speed: { value: number; min: number; max: number; step: number } | null;
  /** Where the graphic sits: one entry per axis its root rule places it on (./tune.ts readPlacement).
   *  The declaration is `${prop}: ${prefix}${value}${suffix}` in the rule for `selector`. */
  place: Array<{ axis: 'x' | 'y'; prop: string; from: 'edge' | 'centre'; selector: string; value: number; prefix: string; suffix: string; min: number; max: number; step: number }>;
  /** How many changes Undo can still step back through. */
  undo: number;
}

/**
 * Runs in the page. It is written here as a function and sent as its own source text, so it is
 * type-checked with the rest of the CLI; it therefore uses nothing from outside its own body.
 */
function previewClient(config: ClientConfig): void {
  const byId = (id: string) => document.getElementById(id) as HTMLElement;
  const stage = byId('stage');
  const holder = byId('holder');
  const canvas = byId('canvas');
  const ground = byId('ground');
  const graphic = byId('graphic') as HTMLIFrameElement;
  const panel = document.getElementById('panel') as HTMLIFrameElement | null;
  const remember = (key: string, value?: string): string | null => {
    try {
      if (value === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, value);
    } catch {
      // Storage refused: the choice lasts for this visit.
    }
    return null;
  };

  /** To the graphic's frame (./frame.ts): a value ahead of the file while a control is held, the
   *  size the frame is shown at, the selection to draw. */
  const toGraphic = (message: { vars?: Record<string, string>; place?: Array<{ selector: string; prop: string; value: string }>; speed?: number; scale?: number; select?: string | null; acted?: boolean }) => {
    // Not before the frame has said it is there: until then it holds an empty document of this
    // page's own origin, and the browser logs a refusal for every message meant for the graphic.
    if (framed) graphic.contentWindow?.postMessage({ noacgPreview: 1, ...message }, config.contentOrigin);
  };
  let framed = false;
  /** This page's name for itself, so the server can tell two open pages apart. */
  const me = Math.random().toString(36).slice(2, 12);

  // The graphic keeps its authored pixel size and is scaled as one picture, so a 1920 frame in a
  // narrow pane is the same layout an output shows, only smaller.
  let scale = 1;
  const fit = () => {
    const pad = 16;
    scale = Math.max(0.05, Math.min((stage.clientWidth - pad * 2) / config.width, (stage.clientHeight - pad * 2) / config.height));
    toGraphic({ scale });
    canvas.style.transform = `scale(${scale})`;
    holder.style.width = `${Math.round(config.width * scale)}px`;
    holder.style.height = `${Math.round(config.height * scale)}px`;
  };
  new ResizeObserver(fit).observe(stage);
  fit();

  const swatches = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-ground]'));
  const paint = (id: string) => {
    const known = config.grounds[id] ? id : 'checker';
    ground.style.background = config.grounds[known];
    for (const button of swatches) button.setAttribute('aria-pressed', String(button.dataset.ground === known));
    remember('noacg-preview-ground', known);
  };
  for (const button of swatches) {
    button.style.background = config.grounds[button.dataset.ground ?? ''];
    button.addEventListener('click', () => paint(button.dataset.ground ?? 'checker'));
  }
  paint(remember('noacg-preview-ground') ?? 'checker');

  // ── Controls and Tune share the side: one is shown at a time ──
  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-tab]'));
  const show = (id: string) => {
    const known = id === 'tune' ? 'tune' : 'controls';
    for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.tab === known));
    byId('controls').hidden = known !== 'controls';
    byId('tune').hidden = known !== 'tune';
    byId('undo').hidden = known !== 'tune';
    remember('noacg-preview-tab', known);
  };
  for (const tab of tabs) tab.addEventListener('click', () => show(tab.dataset.tab ?? 'controls'));
  show(remember('noacg-preview-tab') ?? 'controls');

  // ── Tune ──
  const rows = byId('tune-rows');
  const undo = byId('undo') as HTMLButtonElement;
  // Writes leave one at a time and in order: a key held down on a slider is a write per step.
  let sending = 0;
  let line: Promise<unknown> = Promise.resolve();
  const send = (path: string, body: unknown): Promise<boolean> => {
    sending++;
    const mine = line.then(async () => {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-noacg-tune-token': config.tuneToken },
        body: JSON.stringify(body),
      }).catch(() => null);
      // Refused or failed: back to what the file really holds, in the rows and in the graphic.
      if (!res || !res.ok) behind = true;
      return Boolean(res && res.ok);
    });
    line = mine.finally(() => {
      sending--;
      catchUp();
    });
    return mine;
  };
  /** Float noise off, and nothing a person typed: 1.125 stays 1.125. */
  const trim = (n: number) => +n.toFixed(4);
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, children: Array<Node | string> = []): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    Object.assign(node, props);
    node.append(...children);
    return node;
  };

  /** A slider with the number box beside it. `live` runs while it moves, `keep` when it is let go. */
  const numberControl = (key: string, n: { value: number; min: number; max: number; step: number }, unit: string, live: (v: number) => void, keep: (v: number) => void) => {
    const range = el('input', { type: 'range', min: String(n.min), max: String(n.max), step: String(n.step), value: String(n.value) });
    const box = el('input', { type: 'number', step: String(n.step), value: String(n.value) });
    range.dataset.key = `${key}:range`;
    box.dataset.key = `${key}:box`;
    range.setAttribute('aria-label', key);
    box.setAttribute('aria-label', `${key} value`);
    range.addEventListener('input', () => {
      box.value = String(trim(Number(range.value)));
      live(Number(range.value));
    });
    range.addEventListener('change', () => keep(Number(range.value)));
    box.addEventListener('change', () => {
      const v = Number(box.value);
      if (box.value === '' || !Number.isFinite(v)) return void refresh(true);
      range.value = String(v);
      live(v);
      keep(v);
    });
    return el('div', { className: 'ctl' }, [range, box, el('span', { className: 'unit' }, [unit])]);
  };

  const colorControl = (name: string, c: { hex: string; alpha: number; form: 'hex' | 'rgb' }) => {
    const swatch = el('input', { type: 'color', value: c.hex });
    swatch.dataset.key = `${name}:color`;
    swatch.setAttribute('aria-label', name);
    const readout = el('span', { className: 'unit' });
    let alpha = c.alpha;
    // Written back in the form it came in: an opaque hex stays hex, a see-through one is rgba().
    const value = () => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(swatch.value.slice(i, i + 2), 16));
      if (alpha < 1) return `rgba(${r}, ${g}, ${b}, ${+alpha.toFixed(3)})`;
      return c.form === 'rgb' ? `rgb(${r}, ${g}, ${b})` : swatch.value;
    };
    // Shown short, as a person says it: the colour and how solid it is.
    const say = () => (readout.textContent = alpha < 1 ? `${swatch.value} ${Math.round(alpha * 100)}%` : swatch.value);
    const live = () => {
      say();
      toGraphic({ vars: { [name]: value() } });
    };
    const keep = () => void send('/tune', { name, value: value() });
    swatch.addEventListener('input', live);
    swatch.addEventListener('change', keep);
    say();
    const parts: Node[] = [swatch];
    // A colour written with an alpha keeps a control for it; a plain hex has none to lose.
    if (c.alpha < 1 || c.form === 'rgb') {
      const opacity = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(c.alpha), title: 'Opacity' });
      opacity.dataset.key = `${name}:alpha`;
      opacity.setAttribute('aria-label', `${name} opacity`);
      opacity.addEventListener('input', () => {
        alpha = Number(opacity.value);
        live();
      });
      opacity.addEventListener('change', keep);
      parts.push(opacity);
    }
    parts.push(readout);
    return el('div', { className: 'ctl' }, parts);
  };

  const row = (label: string, name: string, control: Node) =>
    el('div', { className: 'row' }, [el('div', { className: 'what' }, [el('span', { title: label || name }, [label || name]), ...(label && name ? [el('code', {}, [name])] : [])]), control]);

  // Rows are never rebuilt under a finger or while a write is still on its way: that would drop
  // the drag, or put a slider back a step under a key that is held down. Nor under a number box in
  // use: the browser would write a half-typed number, and the caret would be lost. They catch up after.
  let held = false;
  let typing = false;
  let behind = false;
  const busy = () => held || sending > 0;
  const catchUp = () => {
    if (!behind || typing || busy()) return;
    behind = false;
    void refresh(true);
  };
  const lift = () => {
    held = false;
    catchUp();
  };
  rows.addEventListener('pointerdown', () => (held = true));
  window.addEventListener('pointerup', lift);
  window.addEventListener('pointercancel', lift);
  // From the box taking the focus until its value is sent (`change`, after the box's own handler)
  // or it is left. Another window coming to the front also says `focusout`, with the box still active.
  const typed = () => {
    typing = false;
    catchUp();
  };
  rows.addEventListener('focusin', (event) => (typing = (event.target as HTMLInputElement).type === 'number'));
  rows.addEventListener('input', (event) => (typing = (event.target as HTMLInputElement).type === 'number'));
  rows.addEventListener('change', typed);
  rows.addEventListener('focusout', (event) => {
    if (event.target !== document.activeElement) typed();
  });

  /** A position row says which way its number moves the graphic. */
  const PLACE_LABEL: Record<string, string> = { left: 'From the left edge', right: 'From the right edge', top: 'From the top edge', bottom: 'From the bottom edge', x: 'Right of centre', y: 'Below the middle' };
  const render = (state: TuneState) => {
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.key;
    // Where the graphic sits comes first: the change a person reaches for most.
    const made: Node[] = state.place.map((p) => {
      const at = (n: number) => [{ selector: p.selector, prop: p.prop, value: `${p.prefix}${trim(n)}${p.suffix}` }];
      return row(PLACE_LABEL[p.from === 'centre' ? p.axis : p.prop] ?? p.prop, p.prop, numberControl(`@${p.axis}`, p, 'px', (n) => toGraphic({ place: at(n) }), (n) => void send('/tune', { axis: p.axis, value: trim(n) })));
    });
    made.push(...state.vars.map((v) => {
      const name = `--${v.name}`;
      const label = v.label ? v.label[0].toUpperCase() + v.label.slice(1) : '';
      if (v.control.kind === 'color') return row(label, name, colorControl(v.name, v.control));
      if (v.control.kind === 'number') {
        const unit = v.control.unit;
        const text = (n: number) => `${trim(n)}${unit}`;
        return row(label, name, numberControl(v.name, v.control, unit, (n) => toGraphic({ vars: { [v.name]: text(n) } }), (n) => void send('/tune', { name: v.name, value: text(n) })));
      }
      // Anything else is the agent's to change: shown, so the person can name it.
      return row(label, name, el('div', { className: 'ctl text', title: v.note ?? '' }, [v.value]));
    }));
    if (state.speed) made.push(row('Motion speed', '', numberControl('@speed', state.speed, '×', (n) => toGraphic({ speed: n }), (n) => void send('/tune', { speed: n }))));
    if (made.length === 0) made.push(el('p', { className: 'empty' }, ['No style values in css/template.css yet.']));
    rows.replaceChildren(...made);
    const again = focused ? rows.querySelector<HTMLInputElement>(`[data-key="${focused}"]`) : null;
    again?.focus();
    // Selected, so what is typed next replaces the number instead of joining it.
    if (again?.type === 'number') again.select();
  };

  /** Read the values again. `push` also sends them to the graphic: after a change made elsewhere
   *  that did not reload it (another window's slider, an undo). */
  const refresh = async (push: boolean) => {
    if (busy()) return void (behind = true);
    const res = await fetch('/tune').catch(() => null);
    if (!res || !res.ok) return;
    const state = (await res.json()) as TuneState;
    if (busy()) return void (behind = true);
    undo.disabled = state.undo === 0;
    if (push) toGraphic({ vars: Object.fromEntries(state.vars.filter((v) => v.control.kind !== 'text').map((v) => [v.name, v.value])), place: state.place.map((p) => ({ selector: p.selector, prop: p.prop, value: `${p.prefix}${p.value}${p.suffix}` })), ...(state.speed ? { speed: state.speed.value } : {}) });
    if (typing) return void (behind = true);
    render(state);
  };
  undo.addEventListener('click', () => void send('/tune/undo', {}));
  void refresh(false);

  // ── What the person clicked in the graphic, and what the graphic shows ──
  // The frame says; this page shows the selection by name and passes all of it to the server,
  // where `noacg preview status` reads it.
  const chip = byId('selected') as HTMLButtonElement;
  let selected = config.selected;
  const showSelected = (s: { tag: string; text: string; field: { title: string } | null } | null) => {
    chip.hidden = !s;
    if (s) byId('selected-name').textContent = s.field?.title || s.text.slice(0, 40) || s.tag;
  };
  window.addEventListener('message', (event) => {
    if (event.origin !== config.contentOrigin || event.source !== graphic.contentWindow) return;
    const message = event.data as { noacgPreview?: number; ready?: boolean; acted?: boolean; seen?: { selected: { selector: string; tag: string; text: string; field: { title: string } | null } | null } } | null;
    if (!message || message.noacgPreview !== 1) return;
    // A graphic that just loaded: hand it the size it is shown at and the selection to draw.
    if (message.ready) {
      framed = true;
      toGraphic({ scale, select: selected });
    }
    if (message.seen) {
      // `acted`: the person clicked in this page, or the selected element is gone from it.
      const acted = message.acted === true;
      if (acted || message.seen.selected) selected = message.seen.selected?.selector ?? null;
      showSelected(message.seen.selected);
      void fetch('/seen', { method: 'POST', headers: { 'content-type': 'application/json', 'x-noacg-tune-token': config.tuneToken }, body: JSON.stringify({ ...message.seen, acted, page: me }) }).catch(() => null);
    }
  });
  chip.addEventListener('click', () => toGraphic({ select: null, acted: true }));

  const edited = byId('edited');
  const lost = byId('lost');
  // Setting a frame's address to itself loads it again; the server sends nothing cacheable.
  const reload = (frame: HTMLIFrameElement | null) => {
    if (frame) frame.src = String(frame.getAttribute('src'));
  };

  let lostTimer = 0;
  let wasLost = false;
  const events = new EventSource(`/events?page=${me}`);
  events.onopen = () => {
    clearTimeout(lostTimer);
    lost.hidden = true;
    // Back after the server was restarted: everything on screen is from before.
    if (wasLost) location.reload();
  };
  events.onerror = () => {
    clearTimeout(lostTimer);
    lostTimer = window.setTimeout(() => {
      wasLost = true;
      lost.hidden = false;
    }, 3000);
  };
  events.onmessage = (message) => {
    const change = JSON.parse(String(message.data)) as { graphic: boolean; panel: boolean; edited: boolean; page: boolean; tuned: boolean };
    edited.hidden = !change.edited;
    // A new size, name or file for the graphic, or the first panel a validate writes, changes the
    // page's own layout. The panel keeps its values and state across the reload (it stores them).
    if (change.page || (change.panel && !panel)) return location.reload();
    if (change.graphic) reload(graphic);
    if (change.panel) reload(panel);
    // An edit may have added, removed or changed a value; a tuned one is already in the file.
    if (change.graphic || change.tuned) void refresh(change.tuned);
  };
  // Another page of this preview selected something, or cleared it: there is one selection.
  events.addEventListener('selected', (message) => {
    selected = (JSON.parse(String((message as MessageEvent).data)) as { selector: string | null }).selector;
    toGraphic({ select: selected });
  });
}

export function previewPage(config: PreviewPageConfig): string {
  const grounds = Object.fromEntries(GROUNDS.map((g) => [g.id, g.css]));
  const client: ClientConfig = { width: config.width, height: config.height, grounds, contentOrigin: config.contentOrigin, tuneToken: config.tuneToken, selected: config.selected };
  const data = JSON.stringify(client).replace(/</g, '\\u003c');
  const name = escapeHtml(config.name);
  const controls = config.panelUrl
    ? `<iframe id="panel" title="Controls" ${FRAME_ALLOW} src="${escapeHtml(config.panelUrl)}"></iframe>`
    : `<p class="empty">Run <code>noacg validate</code> on this folder to get its controls.</p>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name} · preview</title>
<style>
  /* The control panel's own palette (src/control/controlPanelHtml.ts), so the two read as one page.
     No color-scheme here: a frame whose scheme differs from its page is given an opaque backdrop,
     and the graphic has to stay see-through over the ground. */
  :root { --bg:#10141b; --deep:#0a0d12; --raised:#1a212c; --line:#2a3444; --text:#e8ecf2; --dim:#8b95a5; --accent:#3aa0ff; --w:${config.width}; --h:${config.height}; }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.4 system-ui, sans-serif; display: flex; flex-direction: column; }
  header { flex: none; height: 44px; padding: 0 14px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--line); }
  h1 { margin: 0; font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 0 1 auto; }
  #edited { flex: none; font-size: 12px; color: #e8b34a; white-space: nowrap; }
  #selected { flex: 0 1 auto; min-width: 0; height: 26px; padding: 0 10px; border: 1px solid var(--accent); border-radius: 13px; background: none; color: var(--text); font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #selected b { font-weight: 600; }
  #selected:hover { background: var(--raised); }
  .grounds { margin-left: auto; flex: none; display: flex; gap: 6px; }
  .grounds button { width: 22px; height: 22px; padding: 0; border: 1px solid var(--line); border-radius: 5px; cursor: pointer; background-size: cover; }
  .grounds button[data-ground="checker"] { background-size: 11px 11px !important; }
  .grounds button:hover { border-color: var(--dim); }
  .grounds button[aria-pressed="true"] { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  #layout { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  /* Narrow (a side pane): the graphic on top at the height its shape needs, the rest under it. */
  #stage { flex: none; height: min(58vh, calc((100vw - 32px) * var(--h) / var(--w) + 32px)); background: var(--deep); display: flex; align-items: center; justify-content: center; overflow: hidden; }
  #holder { position: relative; flex: none; outline: 1px solid var(--line); }
  #canvas { position: absolute; left: 0; top: 0; width: calc(var(--w) * 1px); height: calc(var(--h) * 1px); transform-origin: 0 0; }
  #ground, #graphic { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
  #side { flex: 1; min-height: 240px; border-top: 1px solid var(--line); display: flex; flex-direction: column; }
  .tabs { flex: none; height: 38px; padding: 0 10px; display: flex; align-items: center; gap: 4px; border-bottom: 1px solid var(--line); }
  .tabs button { height: 26px; padding: 0 12px; border: 0; border-radius: 6px; background: none; color: var(--dim); font: inherit; font-size: 13px; cursor: pointer; }
  .tabs button:hover { color: var(--text); }
  .tabs button[aria-selected="true"] { background: var(--raised); color: var(--text); }
  .pane { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  #panel { flex: 1; width: 100%; border: 0; background: var(--bg); }
  #tune { overflow-y: auto; }
  .tabs #undo { margin-left: auto; border: 1px solid var(--line); color: var(--text); }
  .tabs #undo:hover:not(:disabled) { border-color: var(--dim); }
  .tabs #undo:disabled { color: var(--dim); opacity: 0.5; cursor: default; }
  #tune-rows { padding: 6px 14px 16px; }
  .row { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 12px; align-items: center; min-height: 44px; padding: 6px 0; border-bottom: 1px solid var(--raised); }
  .what { min-width: 0; display: flex; flex-direction: column; }
  .what span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .what code { font-size: 11px; color: var(--dim); }
  .ctl { min-width: 0; display: flex; align-items: center; gap: 8px; }
  .ctl input[type="range"] { flex: 1; min-width: 60px; accent-color: var(--accent); }
  .ctl input[type="number"] { flex: none; width: 68px; height: 28px; padding: 0 6px; border: 1px solid var(--line); border-radius: 6px; background: var(--deep); color: var(--text); font: 13px ui-monospace, Consolas, monospace; }
  .ctl input[type="color"] { flex: none; width: 36px; height: 28px; padding: 0; border: 1px solid var(--line); border-radius: 6px; background: none; cursor: pointer; }
  .unit { flex: none; min-width: 18px; font: 12px ui-monospace, Consolas, monospace; color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ctl.text { font: 12px ui-monospace, Consolas, monospace; color: var(--dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; }
  .empty { margin: auto; padding: 24px; color: var(--dim); text-align: center; }
  code { font: 13px ui-monospace, Consolas, monospace; color: var(--text); }
  #lost { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); padding: 8px 14px; border-radius: 8px; background: #3a1d22; border: 1px solid #ef4444; font-size: 13px; white-space: nowrap; }
  [hidden] { display: none !important; }
  @media (min-width: 1200px) {
    #layout { flex-direction: row; }
    #stage { flex: 1; min-width: 0; height: auto; }
    #side { flex: none; width: 520px; border-top: 0; border-left: 1px solid var(--line); }
  }
</style>
</head>
<body>
<header>
  <h1>${name}</h1>
  <span id="edited"${config.edited ? '' : ' hidden'}>Edited since last check</span>
  <button type="button" id="selected" title="Clear the selection" hidden>Selected: <b id="selected-name"></b> <span aria-hidden="true">×</span></button>
  <div class="grounds" role="group" aria-label="Background">
    ${GROUNDS.map((g) => `<button type="button" data-ground="${g.id}" title="${g.label}" aria-label="${g.label}" aria-pressed="false"></button>`).join('\n    ')}
  </div>
</header>
<div id="layout">
  <section id="stage" aria-label="Graphic">
    <div id="holder"><div id="canvas"><div id="ground"></div><iframe id="graphic" title="Graphic" ${FRAME_ALLOW} src="${escapeHtml(config.graphicUrl)}"></iframe></div></div>
  </section>
  <aside id="side">
    <div class="tabs" role="tablist">
      <button type="button" role="tab" data-tab="controls" aria-controls="controls" aria-selected="true">Controls</button>
      <button type="button" role="tab" data-tab="tune" aria-controls="tune" aria-selected="false">Tune</button>
      <button type="button" id="undo" disabled hidden>Undo</button>
    </div>
    <div id="controls" class="pane" role="tabpanel">${controls}</div>
    <div id="tune" class="pane" role="tabpanel" hidden>
      <div id="tune-rows"></div>
    </div>
  </aside>
</div>
<div id="lost" role="status" hidden>Preview stopped. Run <code>noacg preview</code> again.</div>
<script>(${previewClient.toString()})(${data});</script>
</body>
</html>
`;
}
