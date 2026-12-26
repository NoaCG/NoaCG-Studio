// The page `noacg preview` serves: the graphic over a ground, and beside it two things to press.
// "Controls" is the package's own generated control panel, in a frame: it is the one NoaCG
// generated for this graphic, so what a person presses here is what an operator gets (an Update or
// a Next with nothing to do is dimmed here, and only here). "Tune" is
// this page's own: a control for each value the graphic's style contract declares, written
// straight back to the package's files (docs/work-specs/graphic-creator-in-claude-code/spec.md,
// decisions 6 to 9).
//
// The page cannot reach into either frame: they live on a second origin (./server.ts). It sizes
// them, paints the ground behind the graphic, reloads a frame when its files change, and sends
// the graphic a value while a control is being dragged (./frame.ts receives it). A reloaded
// graphic announces itself on the control channel and the panel replays the field values and the
// state it was in, so an edit shows without losing where the person was.
//
// Several graphics share one page: side by side, or on top of each other in the order they were
// given, back to front. The side shows one of them at a time. It is the same page and the same
// three jobs (play, tune, point); what goes together is for the person to see and the agent to
// change, so nothing here moves a graphic from one layer to another.

import { CHECKER, GROUND_PLATES } from '../screenshot.js';
import type { TuneControl } from './tune.js';

/** One graphic on the page. */
export interface PageGraphic {
  name: string;
  width: number;
  height: number;
  graphicUrl: string;
  /** Null when the package has no generated panel yet (it was never validated). */
  panelUrl: string | null;
  /** Sources edited after the last `noacg validate`: the panel is from that check. */
  edited: boolean;
  /** The origin its two frames are served from. */
  contentOrigin: string;
}

export interface PreviewPageConfig {
  graphics: PageGraphic[];
  /** Their numbers, back to front. */
  order: number[];
  /** What a write from this page has to present (./server.ts). */
  tuneToken: string;
  /** Which run of the server built this page. */
  run: number;
  /** The element selected before this load, and the graphic it is in, or null. */
  selected: { at: number; selector: string } | null;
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

interface ClientConfig extends PreviewPageConfig {
  grounds: Record<string, string>;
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
  const { graphics } = config;
  const several = graphics.length > 1;
  /** The first graphic's elements have the plain names; the others' end in their number. */
  const part = (name: string, at: number) => byId(at ? `${name}-${at}` : name);
  const frames = graphics.map((_, at) => part('graphic', at) as HTMLIFrameElement);
  const panelOf = (at: number) => part('panel', at) as HTMLIFrameElement | null;
  /** The graphic the side is about. */
  let now = config.selected?.at ?? 0;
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
  const toGraphic = (at: number, message: { vars?: Record<string, string>; place?: Array<{ selector: string; prop: string; value: string }>; speed?: number; scale?: number; select?: string | null; acted?: boolean }) => {
    // Not before the frame has said it is there: until then it holds an empty document of this
    // page's own origin, and the browser logs a refusal for every message meant for the graphic.
    if (framed.has(at)) frames[at].contentWindow?.postMessage({ noacgPreview: 1, ...message }, graphics[at].contentOrigin);
  };
  const framed = new Set<number>();
  const query = (at: number) => (several ? `?at=${at}` : '');
  /** This page's name for itself, so the server can tell two open pages apart. */
  const me = Math.random().toString(36).slice(2, 12);

  // Each graphic keeps its authored pixel size and is scaled as one picture, so a 1920 frame in a
  // narrow pane is the same layout an output shows, only smaller. Changing the view only moves the
  // frames: taking one out of the page would load it again and lose what is on air.
  let stacked = several && remember('noacg-preview-view') === 'layers';
  const scales = graphics.map(() => 1);
  /** The graphics' numbers, back to front. */
  let order = config.order;
  const fit = () => {
    const pad = 16;
    const caption = several && !stacked ? 24 : 0;
    const width = Math.max(...graphics.map((g) => g.width));
    const height = Math.max(...graphics.map((g) => g.height));
    const count = stacked ? 1 : graphics.length;
    let best = { scale: 0, columns: 1 };
    for (let columns = 1; columns <= count; columns++) {
      const lines = Math.ceil(count / columns);
      const scale = Math.min((stage.clientWidth - pad * (columns + 1)) / columns / width, ((stage.clientHeight - pad * (lines + 1)) / lines - caption) / height);
      if (scale > best.scale) best = { scale, columns };
    }
    const scale = Math.max(0.05, best.scale);
    const lines = Math.ceil(count / best.columns);
    const cell = { x: width * scale + pad, y: height * scale + caption + pad };
    const left = (stage.clientWidth - cell.x * best.columns + pad) / 2;
    const top = (stage.clientHeight - cell.y * lines + pad) / 2;
    graphics.forEach((g, at) => {
      scales[at] = Math.min((width * scale) / g.width, (height * scale) / g.height);
      const place = stacked ? 0 : order.indexOf(at);
      const [w, h] = [Math.round(g.width * scales[at]), Math.round(g.height * scales[at])];
      const holder = part('holder', at);
      holder.style.width = `${w}px`;
      holder.style.height = `${h}px`;
      holder.style.left = `${Math.round(left + (place % best.columns) * cell.x + (width * scale - w) / 2)}px`;
      holder.style.top = `${Math.round(top + Math.floor(place / best.columns) * cell.y + (height * scale - h) / 2)}px`;
      const canvas = part('canvas', at);
      canvas.style.width = `${g.width}px`;
      canvas.style.height = `${g.height}px`;
      canvas.style.transform = `scale(${scales[at]})`;
      toGraphic(at, { scale: scales[at] });
    });
  };
  new ResizeObserver(fit).observe(stage);
  fit();

  const swatches = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-ground]'));
  const paint = (id: string) => {
    const known = config.grounds[id] ? id : 'checker';
    graphics.forEach((_, at) => (part('ground', at).style.background = config.grounds[known]));
    for (const button of swatches) button.setAttribute('aria-pressed', String(button.dataset.ground === known));
    remember('noacg-preview-ground', known);
  };
  for (const button of swatches) {
    (button.firstElementChild as HTMLElement).style.background = config.grounds[button.dataset.ground ?? ''];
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
  const send = (at: number, path: string, body: unknown): Promise<boolean> => {
    sending++;
    const mine = line.then(async () => {
      const res = await fetch(path + query(at), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-noacg-tune-token': config.tuneToken },
        body: JSON.stringify(body),
      }).catch(() => null);
      // Refused or failed: back to what the file really holds, in the rows and in the graphic.
      if (!res || !res.ok) behind.add(at);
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
      if (box.value === '' || !Number.isFinite(v)) return void refresh(now, true);
      range.value = String(v);
      live(v);
      keep(v);
    });
    return el('div', { className: 'ctl' }, [range, box, el('span', { className: 'unit' }, [unit])]);
  };

  const colorControl = (at: number, name: string, c: { hex: string; alpha: number; form: 'hex' | 'rgb' }) => {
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
      toGraphic(at, { vars: { [name]: value() } });
    };
    const keep = () => void send(at, '/tune', { name, value: value() });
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
  /** Graphics whose rows or picture may be older than their files. */
  const behind = new Set<number>();
  const busy = () => held || sending > 0;
  const catchUp = () => {
    if (!behind.size || typing || busy()) return;
    const late = [...behind];
    behind.clear();
    for (const at of late) void refresh(at, true);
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
  const render = (at: number, state: TuneState) => {
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.key;
    // Where the graphic sits comes first: the change a person reaches for most.
    const made: Node[] = state.place.map((p) => {
      const move = (n: number) => [{ selector: p.selector, prop: p.prop, value: `${p.prefix}${trim(n)}${p.suffix}` }];
      return row(PLACE_LABEL[p.from === 'centre' ? p.axis : p.prop] ?? p.prop, p.prop, numberControl(`@${p.axis}`, p, 'px', (n) => toGraphic(at, { place: move(n) }), (n) => void send(at, '/tune', { axis: p.axis, value: trim(n) })));
    });
    made.push(...state.vars.map((v) => {
      const name = `--${v.name}`;
      const label = v.label ? v.label[0].toUpperCase() + v.label.slice(1) : '';
      if (v.control.kind === 'color') return row(label, name, colorControl(at, v.name, v.control));
      if (v.control.kind === 'number') {
        const unit = v.control.unit;
        const text = (n: number) => `${trim(n)}${unit}`;
        return row(label, name, numberControl(v.name, v.control, unit, (n) => toGraphic(at, { vars: { [v.name]: text(n) } }), (n) => void send(at, '/tune', { name: v.name, value: text(n) })));
      }
      // Anything else is the agent's to change: shown, so the person can name it.
      return row(label, name, el('div', { className: 'ctl text', title: v.note ?? '' }, [v.value]));
    }));
    if (state.speed) made.push(row('Motion speed', '', numberControl('@speed', state.speed, '×', (n) => toGraphic(at, { speed: n }), (n) => void send(at, '/tune', { speed: n }))));
    if (made.length === 0) made.push(el('p', { className: 'empty' }, ['No style values in css/template.css yet.']));
    rows.replaceChildren(...made);
    const again = focused ? rows.querySelector<HTMLInputElement>(`[data-key="${focused}"]`) : null;
    again?.focus();
    // Selected, so what is typed next replaces the number instead of joining it.
    if (again?.type === 'number') again.select();
  };

  /** Read the values again. `push` also sends them to the graphic: after a change made elsewhere
   *  that did not reload it (another window's slider, an undo). */
  const refresh = async (at: number, push: boolean) => {
    if (busy()) return void behind.add(at);
    const res = await fetch(`/tune${query(at)}`).catch(() => null);
    if (!res || !res.ok) return;
    const state = (await res.json()) as TuneState;
    if (busy()) return void behind.add(at);
    if (at === now) undo.disabled = state.undo === 0;
    if (push) toGraphic(at, { vars: Object.fromEntries(state.vars.filter((v) => v.control.kind !== 'text').map((v) => [v.name, v.value])), place: state.place.map((p) => ({ selector: p.selector, prop: p.prop, value: `${p.prefix}${p.value}${p.suffix}` })), ...(state.speed ? { speed: state.speed.value } : {}) });
    if (at !== now) return;
    if (typing) return void behind.add(at);
    render(at, state);
  };
  undo.addEventListener('click', () => void send(now, '/tune/undo', {}));
  void refresh(now, false);

  // ── Play beside the values, so a changed one is seen in motion without leaving Tune ──
  // The page presses the panel's own button (./frame.ts panelClient): the panel then remembers
  // that the graphic is on air, and puts it back there after a reload.
  const presses = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-press]'));
  /** Graphics whose panel is there and has a Play and a Stop. */
  const playable = new Set<number>();
  /** Has the graphic's Next anywhere to go? As its frame last said. */
  const nexts = graphics.map(() => true);
  const toPanel = (at: number, message: { press?: string; next?: boolean }) => {
    if (panelled.has(at)) panelOf(at)?.contentWindow?.postMessage({ noacgPreview: 1, ...message }, graphics[at].contentOrigin);
  };
  /** Panels that have said they are there: before that a message is a refusal in the console. */
  const panelled = new Set<number>();
  const showPresses = () => {
    for (const button of presses) button.disabled = !playable.has(now);
  };
  for (const button of presses) button.addEventListener('click', () => toPanel(now, { press: button.dataset.press }));

  // ── What the person clicked in the graphic, and what the graphic shows ──
  // The frame says; this page shows the selection by name and passes all of it to the server,
  // where `noacg preview status` reads it.
  const chip = byId('selected') as HTMLButtonElement;
  let selected = config.selected;
  const showSelected = (s: { tag: string; text: string; field: { title: string } | null } | null) => {
    chip.hidden = !s;
    byId('point').hidden = Boolean(s);
    if (s) byId('selected-name').textContent = s.field?.title || s.text.slice(0, 40) || s.tag;
  };
  /** Draw the one selection where it is, and nowhere else. */
  const drawSelected = (except?: number) => graphics.forEach((_, at) => at !== except && toGraphic(at, { select: selected?.at === at ? selected.selector : null }));
  window.addEventListener('message', (event) => {
    const from = graphics.findIndex((g, i) => event.origin === g.contentOrigin && panelOf(i)?.contentWindow === event.source);
    const said = event.data as { noacgPreview?: number; panel?: boolean } | null;
    if (from < 0 || !said || said.noacgPreview !== 1) return;
    panelled.add(from);
    if (said.panel) playable.add(from);
    else playable.delete(from);
    showPresses();
    toPanel(from, { next: nexts[from] });
  });
  window.addEventListener('message', (event) => {
    const at = frames.findIndex((frame) => frame.contentWindow === event.source);
    if (at < 0 || event.origin !== graphics[at].contentOrigin) return;
    const message = event.data as { noacgPreview?: number; ready?: boolean; acted?: boolean; clicked?: boolean; next?: boolean; seen?: { selected: { selector: string; tag: string; text: string; field: { title: string } | null } | null } } | null;
    if (!message || message.noacgPreview !== 1) return;
    // A graphic that just loaded: hand it the size it is shown at and the selection to draw.
    if (message.ready) {
      framed.add(at);
      toGraphic(at, { scale: scales[at], select: selected?.at === at ? selected.selector : null });
    }
    if (typeof message.next === 'boolean' && message.next !== nexts[at]) {
      nexts[at] = message.next;
      toPanel(at, { next: message.next });
    }
    if (message.seen) {
      // `acted`: the person clicked in this graphic, or the selected element is gone from it.
      const acted = message.acted === true;
      const said = message.seen.selected;
      if (acted) {
        const elsewhere = selected && selected.at !== at;
        selected = said ? { at, selector: said.selector } : null;
        if (elsewhere) drawSelected(at);
      }
      // Only a real click: an edit that removes the selected element must not turn the side away
      // from the graphic somebody is working on.
      if (message.clicked) pick(at);
      // The other graphics say what they show too, and hold no selection.
      if (acted || !selected || selected.at === at) showSelected(said);
      void fetch(`/seen${query(at)}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-noacg-tune-token': config.tuneToken }, body: JSON.stringify({ ...message.seen, acted, page: me }) }).catch(() => null);
    }
  });
  chip.addEventListener('click', () => selected && toGraphic(selected.at, { select: null, acted: true }));

  // ── Several graphics: which one the side is about, and how they are laid out ──
  const edited = byId('edited');
  const picks = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-pick]'));
  const mark = () => {
    edited.hidden = !graphics[now].edited;
    showPresses();
    graphics.forEach((_, at) => {
      part('panes', at).hidden = at !== now;
      part('holder', at).classList.toggle('now', several && at === now);
    });
    for (const button of picks) button.setAttribute('aria-pressed', String(Number(button.dataset.pick) === now));
  };
  const pick = (at: number) => {
    if (at === now) return;
    now = at;
    rows.replaceChildren();
    mark();
    void refresh(at, false);
  };
  for (const button of picks) button.addEventListener('click', () => pick(Number(button.dataset.pick)));
  mark();
  const views = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-view]'));
  const view = (id: string) => {
    stacked = id === 'layers';
    // On top of each other only the picked one takes a click: a frame is a whole rectangle, and the
    // front one would otherwise keep every click from those behind it.
    stage.classList.toggle('stacked', stacked);
    for (const button of views) button.setAttribute('aria-pressed', String((button.dataset.view === 'layers') === stacked));
    remember('noacg-preview-view', stacked ? 'layers' : 'side');
    fit();
  };
  for (const button of views) button.addEventListener('click', () => view(button.dataset.view ?? 'side'));
  if (several) view(stacked ? 'layers' : 'side');
  /** Back to front, by position alone: moving a frame in the page would load it again. */
  const stack = () => {
    order.forEach((at, place) => {
      const holder = part('holder', at);
      holder.style.zIndex = String(place);
      holder.classList.toggle('back', place === 0);
      for (const button of picks) if (Number(button.dataset.pick) === at) button.parentElement?.append(button);
    });
    fit();
  };
  if (several) stack();
  /** A graphic whose size, name, file or panel changed, put in place without touching the others. */
  const replace = (at: number, is: (typeof graphics)[number]) => {
    const was = graphics[at];
    graphics[at] = is;
    for (const label of Array.from(document.querySelectorAll(`[data-name="${at}"]`))) label.textContent = is.name;
    if (is.graphicUrl !== was.graphicUrl) frames[at].src = is.graphicUrl;
    if (is.panelUrl && !was.panelUrl) {
      const made = frames[at].cloneNode() as HTMLIFrameElement;
      Object.assign(made, { id: at ? `panel-${at}` : 'panel', title: 'Controls', src: is.panelUrl });
      part('panes', at).replaceChildren(made);
    }
    fit();
  };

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
    if (wasLost) return location.reload();
    // Started again so quickly that nothing was missed, by a server that knows nothing of this page.
    void fetch('/hello')
      .then((res) => res.json())
      .then((is: { pid: number }) => is.pid !== config.run && location.reload())
      .catch(() => undefined);
  };
  events.onerror = () => {
    clearTimeout(lostTimer);
    lostTimer = window.setTimeout(() => {
      wasLost = true;
      lost.hidden = false;
    }, 3000);
  };
  events.onmessage = (message) => {
    const change = JSON.parse(String(message.data)) as { graphic: boolean; panel: boolean; edited: boolean; page: boolean; tuned: boolean; at?: number; is?: (typeof graphics)[number] };
    const at = change.at ?? 0;
    const panel = panelOf(at);
    if (change.is) replace(at, change.is);
    // A new size, name or file for the graphic, or the first panel a validate writes, changes the
    // page's own layout. The panel keeps its values and state across the reload (it stores them).
    else if (change.page || (change.panel && !panel)) return location.reload();
    graphics[at].edited = change.edited;
    mark();
    if (change.graphic) reload(frames[at]);
    if (change.panel) reload(panel);
    // An edit may have added, removed or changed a value; a tuned one is already in the file.
    if (change.graphic || change.tuned) void refresh(at, change.tuned);
  };
  events.addEventListener('order', (message) => {
    order = JSON.parse(String((message as MessageEvent).data)) as number[];
    stack();
  });
  // Another page of this preview selected something, or cleared it: there is one selection.
  events.addEventListener('selected', (message) => {
    const said = JSON.parse(String((message as MessageEvent).data)) as { selector: string | null; at?: number };
    selected = said.selector === null ? null : { at: said.at ?? 0, selector: said.selector };
    drawSelected();
  });
}

export function previewPage(config: PreviewPageConfig): string {
  const { graphics } = config;
  const several = graphics.length > 1;
  const client: ClientConfig = { ...config, grounds: Object.fromEntries(GROUNDS.map((g) => [g.id, g.css])) };
  const data = JSON.stringify(client).replace(/</g, '\\u003c');
  const title = several ? `${graphics.length} graphics` : escapeHtml(graphics[0].name);
  /** An element's name in the page: plain for the first graphic, with its number for the others. */
  const id = (name: string, at: number) => `id="${name}${at ? `-${at}` : ''}"`;
  const holders = graphics
    .map(
      (g, at) =>
        `<div ${id('holder', at)} class="holder"><div ${id('canvas', at)} class="canvas"><div ${id('ground', at)} class="ground"></div><iframe ${id('graphic', at)} title="Graphic" ${FRAME_ALLOW} src="${escapeHtml(g.graphicUrl)}"></iframe></div>${several ? `<span class="caption" data-name="${at}">${escapeHtml(g.name)}</span>` : ''}</div>`,
    )
    .join('\n    ');
  const panels = graphics
    .map(
      (g, at) =>
        `<div ${id('panes', at)} class="pane"${at ? ' hidden' : ''}>${
          g.panelUrl ? `<iframe ${id('panel', at)} title="Controls" ${FRAME_ALLOW} src="${escapeHtml(g.panelUrl)}"></iframe>` : `<p class="empty">Run <code>noacg validate</code> on this folder to get its controls.</p>`
        }</div>`,
    )
    .join('');
  const picks = several ? `<div class="picks" role="group" aria-label="Graphic">${graphics.map((g, at) => `<button type="button" data-pick="${at}" data-name="${at}" aria-pressed="false">${escapeHtml(g.name)}</button>`).join('')}</div>` : '';
  const views = several ? `<div class="views" role="group" aria-label="View"><button type="button" data-view="side" aria-pressed="true">Side by side</button><button type="button" data-view="layers" aria-pressed="false">Layers</button></div>` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · preview</title>
<style>
  /* The control panel's own palette (src/control/controlPanelHtml.ts), so the two read as one page.
     No color-scheme here: a frame whose scheme differs from its page is given an opaque backdrop,
     and the graphic has to stay see-through over the ground. */
  :root { --bg:#10141b; --deep:#0a0d12; --raised:#1a212c; --line:#2a3444; --text:#e8ecf2; --dim:#8b95a5; --accent:#3aa0ff; --w:${graphics[0].width}; --h:${graphics[0].height}; }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.4 system-ui, sans-serif; display: flex; flex-direction: column; }
  header { flex: none; height: 44px; padding: 0 14px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--line); }
  h1 { margin: 0; font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 0 1 auto; }
  #edited { flex: none; font-size: 12px; color: #e8b34a; white-space: nowrap; }
  /* Under the graphic: what is behind it, and what a click in it is for. */
  .strip { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 8px 14px; border-top: 1px solid var(--line); }
  .pointing { flex: 1 1 260px; min-width: 0; min-height: 28px; display: flex; align-items: center; }
  #point { display: flex; align-items: center; gap: 8px; font-size: 13px; }
  #point svg { flex: none; color: var(--accent); }
  #selected { flex: 0 1 auto; min-width: 0; height: 28px; padding: 0 12px; border: 1px solid var(--accent); border-radius: 14px; background: none; color: var(--text); font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #selected b { font-weight: 600; }
  #selected:hover { background: var(--raised); }
  .grounds { flex: 0 1 auto; display: flex; flex-wrap: wrap; gap: 6px; }
  .grounds button { height: 32px; padding: 0 10px 0 4px; display: flex; align-items: center; gap: 7px; border: 1px solid var(--line); border-radius: 6px; background: var(--raised); color: var(--text); font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap; }
  .grounds span { width: 32px; height: 22px; border-radius: 3px; background-size: cover; box-shadow: inset 0 0 0 1px rgba(255,255,255,.18); }
  .grounds button[data-ground="checker"] span { background-size: 11px 11px !important; }
  .grounds button:hover { border-color: var(--dim); }
  .grounds button[aria-pressed="true"] { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  #layout { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  /* Narrow (a side pane): the graphic on top at the height its shape needs, the rest under it. */
  #look { flex: none; display: flex; flex-direction: column; }
  #stage { flex: none; height: min(58vh, calc((100vw - 32px) * var(--h) / var(--w) + 32px)); background: var(--deep); position: relative; overflow: hidden; }
  #stage.several { height: 58vh; }
  .holder { position: absolute; outline: 1px solid var(--line); }
  .holder.now { outline-color: var(--accent); }
  .canvas { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
  .ground, .canvas iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
  .caption { position: absolute; left: 0; right: 0; top: calc(100% + 4px); font-size: 12px; color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .holder.now .caption { color: var(--text); }
  .stacked .caption, .stacked .holder:not(.back) .ground { display: none; }
  .stacked .holder { outline: none; }
  .stacked .holder:not(.now) { pointer-events: none; }
  .views { flex: none; display: flex; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; }
  .views button, .picks button { height: 26px; padding: 0 10px; border: 0; background: none; color: var(--dim); font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap; }
  .views button:hover, .picks button:hover { color: var(--text); }
  .views button[aria-pressed="true"], .picks button[aria-pressed="true"] { background: var(--raised); color: var(--text); }
  .picks { flex: none; max-height: 40%; overflow-y: auto; display: flex; flex-wrap: wrap; gap: 4px; padding: 8px 10px; border-bottom: 1px solid var(--line); }
  .picks button { border-radius: 6px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
  #side { flex: 1; min-height: 240px; border-top: 1px solid var(--line); display: flex; flex-direction: column; }
  .tabs { flex: none; margin: 8px 10px; padding: 3px; display: flex; gap: 3px; border: 1px solid var(--line); border-radius: 9px; background: var(--deep); }
  .tabs button { flex: 1; height: 34px; display: flex; align-items: center; justify-content: center; gap: 8px; border: 0; border-radius: 6px; background: none; color: var(--text); font: inherit; font-weight: 600; cursor: pointer; }
  .tabs button:hover { background: var(--bg); }
  .tabs button[aria-selected="true"] { background: var(--line); box-shadow: inset 0 -2px 0 var(--accent); }
  .pane { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .pane > iframe { flex: 1; width: 100%; border: 0; background: var(--bg); }
  #tune { overflow-y: auto; }
  .bar { position: sticky; top: 0; z-index: 1; flex: none; padding: 2px 10px 8px; display: flex; gap: 8px; background: var(--bg); border-bottom: 1px solid var(--line); }
  .bar button { height: 36px; padding: 0 14px; border: 1px solid var(--line); border-radius: 6px; background: var(--raised); color: var(--text); font: inherit; cursor: pointer; }
  .bar button:hover:not(:disabled) { border-color: var(--dim); }
  .bar button:disabled { opacity: .4; cursor: default; }
  .bar [data-press="play"] { flex: 1; border-color: var(--accent); background: var(--accent); color: #06131f; font-weight: 700; }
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
  @media (max-width: 480px) {
    .grounds { gap: 4px; }
    .grounds button { padding: 0 6px 0 3px; gap: 5px; }
    .grounds span { width: 22px; }
  }
  @media (min-width: 1200px) {
    #layout { flex-direction: row; }
    #look { flex: 1; min-width: 0; }
    #stage, #stage.several { flex: 1; min-height: 0; height: auto; }
    #side { flex: none; width: 520px; border-top: 0; border-left: 1px solid var(--line); }
  }
</style>
</head>
<body>
<header>
  <h1>${title}</h1>${views}
  <span id="edited"${graphics[0].edited ? '' : ' hidden'}>Edited since last check</span>
</header>
<div id="layout">
  <div id="look">
  <section id="stage"${several ? ' class="several"' : ''} aria-label="${several ? 'Graphics' : 'Graphic'}">
    ${holders}
  </section>
  <div class="strip">
    <div class="pointing">
      <span id="point"><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3 1.5 13.5 7.6 8.9 8.9 6.7 13.6z"/></svg>Click a part, then say in the chat what to change</span>
      <button type="button" id="selected" title="Clear the selection" hidden>Selected: <b id="selected-name"></b> <span aria-hidden="true">×</span></button>
    </div>
    <div class="grounds" role="group" aria-label="Background">
      ${GROUNDS.map((g) => `<button type="button" data-ground="${g.id}" aria-pressed="false"><span></span>${g.label}</button>`).join('\n      ')}
    </div>
  </div>
  </div>
  <aside id="side">${picks}
    <div class="tabs" role="tablist">
      <button type="button" role="tab" data-tab="controls" aria-controls="controls" aria-selected="true">Controls</button>
      <button type="button" role="tab" data-tab="tune" aria-controls="tune" aria-selected="false"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M1.5 5h7M13 5h1.5M1.5 11H3M7.5 11h7"/><circle cx="10.7" cy="5" r="1.9"/><circle cx="5.2" cy="11" r="1.9"/></svg>Tune</button>
    </div>
    <div id="controls" class="pane" role="tabpanel">${panels}</div>
    <div id="tune" class="pane" role="tabpanel" hidden>
      <div class="bar">
        <button type="button" data-press="play" disabled>▶ Play</button>
        <button type="button" data-press="stop" disabled>■ Stop</button>
        <button type="button" id="undo" disabled>Undo</button>
      </div>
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
