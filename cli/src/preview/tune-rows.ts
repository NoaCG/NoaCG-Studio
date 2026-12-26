// The rows of the Tune tab: a control for each value a graphic lets a person change (./tuning.ts
// `readTune`), and the rules for keeping them true while somebody is using them. The preview page
// (./page.ts) and the Creator window draw the same rows with this; what is around them (Play, Undo,
// the styles, how a value is read and kept) is each host's own.
//
// `tuneRows` runs in a page and is also sent there as its own source text, so it uses nothing from
// outside its arguments.

import { EASES, MOTIONS, type MotionPart, type Phase } from './motion.js';
import type { TuneState } from './tuning.js';

/** A value ahead of the file, for the graphic's frame (./frame.ts receives it). */
export interface ShowMessage {
  vars?: Record<string, string>;
  place?: Array<{ selector: string; prop: string; value: string }>;
  speed?: number;
}

/** What the lists offer, for a host to hand over as `lists`. */
export const TUNE_LISTS = {
  motions: MOTIONS.map((m) => ({ id: m.id, name: m.name, needs: m.needs as string, out: Boolean(m.out) })),
  eases: EASES.map(({ id, name }) => ({ id, name })),
};

/** Every call names the graphic it is about by its number: 0 for a host that shows one. */
export interface TuneRowsHost {
  /** The element the rows go in. */
  rows: HTMLElement;
  lists: typeof TUNE_LISTS;
  /** The values as the files hold them now, or null when they cannot be read. */
  read(at: number): Promise<TuneState | null>;
  /** Keep a change (./tuning.ts `applyTune` takes the body). False: refused, or failed. */
  keep(body: Record<string, unknown>, at: number): Promise<boolean>;
  /** Show a value in the playing graphic before it is kept. */
  show(message: ShowMessage, at: number): void;
  /** What the graphic's frame last said it is made of (`parts` beside `seen`), or nothing yet. */
  parts(at: number): MotionPart[];
  /** An animation was kept: load the graphic again, then play that half of it. */
  replay(phase: Phase, at: number): void;
}

export interface TuneRows {
  /** Read the values again. `push` also shows them in the graphic: for a change made elsewhere
   *  that did not reload it. Waits while a control is held or a change is on its way. */
  refresh(push: boolean, at?: number): Promise<void>;
  /** The graphic the rows are about. */
  pick(at: number): void;
  /** Run a change of the host's own (an undo) in turn with the rows'. */
  inTurn(work: () => Promise<boolean>, at?: number): Promise<boolean>;
}

export function tuneRows({ rows, lists, read, keep, show: tell, parts, replay }: TuneRowsHost): TuneRows {
  let now = 0;
  const show = (at: number, message: ShowMessage) => tell(message, at);
  // Changes leave one at a time and in order: a key held down on a slider is one per step.
  let sending = 0;
  let line: Promise<unknown> = Promise.resolve();
  const inTurn = (work: () => Promise<boolean>, at = now): Promise<boolean> => {
    sending++;
    const mine = line.then(async () => {
      const kept = await work().catch(() => false);
      // Refused or failed: back to what the file really holds, in the rows and in the graphic.
      if (!kept) behind.add(at);
      return kept;
    });
    line = mine.finally(() => {
      sending--;
      catchUp();
    });
    return mine;
  };
  const save = (at: number, body: Record<string, unknown>) => inTurn(() => keep(body, at), at);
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
      show(at, { vars: { [name]: value() } });
    };
    const keep = () => void save(at, { name, value: value() });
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
    for (const at of late) void refresh(true, at);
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

  // ── In and Out: an animation from the list, and its ease ──
  const select = (key: string, label: string, options: Array<{ id: string; name: string }>, value: string | null, pick: (id: string) => void) => {
    const box = el('select', {}, [
      ...(value === null ? [el('option', { value: '', textContent: 'Custom' })] : []),
      ...options.map((o) => el('option', { value: o.id, textContent: o.name })),
    ]);
    box.dataset.key = key;
    box.setAttribute('aria-label', label);
    box.value = value ?? '';
    box.addEventListener('change', () => box.value && pick(box.value));
    return box;
  };
  const pickMotion = (at: number, phase: Phase, choice: { motion?: string; ease?: string }) => {
    void save(at, { phase, ...choice, ...(choice.motion ? { parts: parts(at) } : {}) }).then((kept) => kept && replay(phase, at));
  };
  const motionRows = (at: number, state: TuneState): Node[] => {
    const pieces = parts(at);
    // Every piece has to be able to show it, or half of the graphic would move and half not.
    const units = pieces.filter((p) => p.unit && p.opacity > 0 && !p.shared && !p.built);
    const can = (needs: string) => needs === 'none' || (needs === 'text' ? pieces.some((p) => p.text > 0 && p.clip) : units.every((p) => p[needs as 'move' | 'clip' | 'blur']));
    const made: Node[] = [];
    for (const phase of ['in', 'out'] as const) {
      const is = state.motion[phase];
      if (!is || !units.length) continue;
      const word = phase === 'in' ? 'In' : 'Out';
      const motions = lists.motions.filter((m) => (phase === 'in' || m.out) && (can(m.needs) || m.id === is.motion));
      const boxes: Node[] = [select(`@${phase}:motion`, `${word} animation`, motions, is.motion, (motion) => pickMotion(at, phase, { motion }))];
      if (is.eases.length) boxes.push(select(`@${phase}:ease`, `${word} ease`, lists.eases.filter((e) => is.eases.includes(e.id)), is.ease, (ease) => pickMotion(at, phase, { ease })));
      made.push(row(`${word} animation`, '', el('div', { className: 'ctl' }, boxes)));
    }
    return made;
  };

  /** A position row says which way its number moves the graphic. */
  const PLACE_LABEL: Record<string, string> = { left: 'From the left edge', right: 'From the right edge', top: 'From the top edge', bottom: 'From the bottom edge', x: 'Right of centre', y: 'Below the middle' };
  const render = (at: number, state: TuneState) => {
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.key;
    // Where the graphic sits comes first: the change a person reaches for most.
    const made: Node[] = state.place.map((p) => {
      const move = (n: number) => [{ selector: p.selector, prop: p.prop, value: `${p.prefix}${trim(n)}${p.suffix}` }];
      return row(PLACE_LABEL[p.from === 'centre' ? p.axis : p.prop] ?? p.prop, p.prop, numberControl(`@${p.axis}`, p, 'px', (n) => show(at, { place: move(n) }), (n) => void save(at, { axis: p.axis, value: trim(n) })));
    });
    // How it comes and goes, together: the two animations and the speed of both.
    const speed = state.speed ? [row('Motion speed', '', numberControl('@speed', state.speed, '×', (n) => show(at, { speed: n }), (n) => void save(at, { speed: n })))] : [];
    const motions = motionRows(at, state);
    if (motions.length) made.push(...motions, ...speed, el('p', { className: 'more' }, ['Want another animation? Ask in the chat.']));
    made.push(...state.vars.map((v) => {
      const name = `--${v.name}`;
      const label = v.label ? v.label[0].toUpperCase() + v.label.slice(1) : '';
      if (v.control.kind === 'color') return row(label, name, colorControl(at, v.name, v.control));
      if (v.control.kind === 'number') {
        const unit = v.control.unit;
        const text = (n: number) => `${trim(n)}${unit}`;
        return row(label, name, numberControl(v.name, v.control, unit, (n) => show(at, { vars: { [v.name]: text(n) } }), (n) => void save(at, { name: v.name, value: text(n) })));
      }
      // Anything else is the agent's to change: shown, so the person can name it.
      return row(label, name, el('div', { className: 'ctl text', title: v.note ?? '' }, [v.value]));
    }));
    if (!motions.length) made.push(...speed);
    if (made.length === 0) made.push(el('p', { className: 'empty' }, ['No style values in css/template.css yet.']));
    rows.replaceChildren(...made);
    const again = focused ? rows.querySelector<HTMLInputElement>(`[data-key="${focused}"]`) : null;
    again?.focus();
    // Selected, so what is typed next replaces the number instead of joining it.
    if (again?.type === 'number') again.select();
  };

  // One read of a graphic at a time: two answers in the wrong order would leave the older on show.
  const reading = new Set<number>();
  const again = new Map<number, boolean>();
  const refresh = async (push: boolean, at = now): Promise<void> => {
    if (busy()) return void behind.add(at);
    if (reading.has(at)) return void again.set(at, push || again.get(at) === true);
    reading.add(at);
    const state = await read(at).catch(() => null);
    reading.delete(at);
    const asked = again.get(at);
    again.delete(at);
    // Asked again meanwhile: this answer may be from before what the asker saw.
    if (asked !== undefined) return refresh(push || asked, at);
    if (!state) return;
    if (busy()) return void behind.add(at);
    if (push) show(at, { vars: Object.fromEntries(state.vars.filter((v) => v.control.kind !== 'text').map((v) => [v.name, v.value])), place: state.place.map((p) => ({ selector: p.selector, prop: p.prop, value: `${p.prefix}${p.value}${p.suffix}` })), ...(state.speed ? { speed: state.speed.value } : {}) });
    if (at !== now) return;
    if (typing) return void behind.add(at);
    render(at, state);
  };
  return {
    refresh,
    inTurn,
    pick(at) {
      now = at;
      rows.replaceChildren();
    },
  };
}
