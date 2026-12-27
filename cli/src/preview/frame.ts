// The few lines the preview adds to the graphic's page, and to its control panel, as it SERVES
// them. The files on disk are never touched, and nothing here reaches a saved or exported graphic.
//
// The preview page and the graphic are two origins on purpose (./server.ts), so the page cannot
// reach into the frame. These lines are the graphic's side of the conversation:
//
//   - a value arrives while a person drags a control, and is applied to the playing graphic
//     (the file is written when the control is let go);
//   - a click selects the element under it, drawn with an outline, so the person can say
//     "make this bolder" and the agent can read what "this" is (`noacg preview status`);
//   - what the graphic shows is reported: the selection, each field's value, on air or not, and
//     the pieces an In or Out animation can move (./motion.ts).
//
// It reads the graphic and never changes it: the outline is two boxes of its own laid over the
// page, and no function of the graphic is wrapped or replaced.
//
// The panel's side is smaller (`panelClient`): it lets the page press the panel's own Play and
// Stop, and shows as idle the two buttons that have nothing to do in a preview.

/** What a click selected, as the agent reads it. */
export interface Selected {
  /** A CSS selector that finds the element in the graphic's page. */
  selector: string;
  tag: string;
  /** The text it shows, shortened. */
  text: string;
  /** The operator field it shows, when it is one (the element whose id is the field's). */
  field: { id: string; title: string } | null;
  /** Its opening tag as the page holds it, to find it in the source. */
  html: string;
  /** Where it is, in the graphic's own pixels. */
  box: { x: number; y: number; width: number; height: number };
}

/** What the graphic shows right now. */
export interface Live {
  /** Null when the graphic has no NoaCG state machine to ask. */
  onAir: boolean | null;
  /** State group to the state it is in. */
  state: Record<string, string> | null;
  /** Field id to the value its element shows; null for a field with no element. */
  fields: Record<string, string | null> | null;
}

export interface Seen {
  selected: Selected | null;
  live: Live;
}

/** Runs in the graphic's frame. Sent as its own source text, so it uses nothing from outside. */
function frameClient(pageOrigin: string): void {
  interface AnimStep { layers?: Record<string, unknown>; dynamics?: Array<{ target?: string }>; reveals?: string[]; hides?: string[] }
  interface Runtime {
    NOACG_ANIM?: { speed?: number; root?: string; steps?: AnimStep[]; machine?: { groups?: Array<{ states?: Array<{ timeline?: AnimStep }> }> } };
    next?: unknown;
    SPXGCTemplateDefinition?: { steps?: string | number; DataFields?: Array<{ field?: string; title?: string }> };
    noacgMachineState?: () => { groups?: Record<string, string> };
    noacgMachine?: { groups?: Array<{ id: string; initial: string; defaultPath?: string[]; transitions?: Array<{ from: string; to: string; trigger: string; event?: string }> }> };
  }
  const runtime = window as unknown as Runtime;
  const root = document.documentElement;
  const toPage = (message: object) => window.parent.postMessage({ noacgPreview: 1, ...message }, pageOrigin);

  // ── The outline: two boxes of the preview's own, over the page and out of its way ──
  const overlay = (): HTMLElement => {
    const box = document.createElement('div');
    box.setAttribute('data-noacg-preview', '');
    box.style.cssText = 'position:fixed;display:none;pointer-events:none;box-sizing:border-box;margin:0;padding:0;border:0;background:none;z-index:2147483647';
    root.appendChild(box);
    return box;
  };
  const selectedBox = overlay();
  const hoverBox = overlay();
  let selected: Element | null = null;
  let hovered: Element | null = null;
  /** How much smaller than its own pixels the page shows the graphic: a line stays a line. */
  let scale = 1;
  const place = (box: HTMLElement, el: Element | null, style: (px: number) => string) => {
    if (!el || !el.isConnected) return void (box.style.display = 'none');
    const r = el.getBoundingClientRect();
    const px = Math.max(2, Math.round(2 / scale));
    box.style.display = 'block';
    box.style.left = `${r.left}px`;
    box.style.top = `${r.top}px`;
    box.style.width = `${r.width}px`;
    box.style.height = `${r.height}px`;
    box.style.outline = style(px);
    return px;
  };
  /** On air or not, as the graphic's own machine says; null when it has none, or it threw. */
  const machine = (): { state: Record<string, string> | null; onAir: boolean | null } => {
    try {
      const state = typeof runtime.noacgMachineState === 'function' ? (runtime.noacgMachineState().groups ?? null) : null;
      // The first group is the graphic's lifecycle; off air is the state it starts in.
      const main = runtime.noacgMachine?.groups?.[0];
      return { state, onAir: state && main ? state[main.id] !== main.initial : null };
    } catch {
      return { state: null, onAir: null };
    }
  };
  const canBeSeen = (el: Element | null) => el?.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true;
  const draw = () => {
    // Off air the picture is empty, though its elements are still there. The selection stays, and
    // its line comes back with the next Play.
    const up = machine().onAir !== false;
    // A dark ring outside the line, so it reads over a bright ground as over a dark one.
    const px = place(selectedBox, up ? selected : null, (n) => `${n}px solid #3aa0ff`);
    selectedBox.style.boxShadow = px ? `0 0 0 ${px * 2}px rgba(0,0,0,.5)` : 'none';
    place(hoverBox, up && hovered !== selected && canBeSeen(hovered) ? hovered : null, (n) => `${n}px dashed rgba(58,160,255,.85)`);
  };

  // ── What an element is, in words an agent can find it by ──
  const fieldTitles = (): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const f of runtime.SPXGCTemplateDefinition?.DataFields ?? []) if (f && typeof f.field === 'string') out[f.field] = String(f.title ?? f.field);
    return out;
  };
  const selectorOf = (el: Element): string => {
    const parts: string[] = [];
    for (let node: Element | null = el; node && node !== root; node = node.parentElement) {
      const here: Element = node;
      if (here.id && document.querySelectorAll(`#${CSS.escape(here.id)}`).length === 1) {
        parts.unshift(`#${CSS.escape(here.id)}`);
        break;
      }
      if (here === document.body) {
        parts.unshift('body');
        break;
      }
      const tag = here.tagName.toLowerCase();
      const classes = Array.from(here.classList).slice(0, 2).map((c) => `.${CSS.escape(c)}`).join('');
      const alike = Array.from(here.parentElement?.children ?? []).filter((c) => c.tagName === here.tagName);
      parts.unshift(`${tag}${classes}${alike.length > 1 ? `:nth-of-type(${alike.indexOf(here) + 1})` : ''}`);
    }
    return parts.join(' > ');
  };
  const describe = (el: Element) => {
    const titles = fieldTitles();
    let field: { id: string; title: string } | null = null;
    for (let node: Element | null = el; node && !field; node = node.parentElement) if (node.id && titles[node.id] !== undefined) field = { id: node.id, title: titles[node.id] };
    const r = el.getBoundingClientRect();
    const outer = el.outerHTML;
    return {
      selector: selectorOf(el),
      tag: el.tagName.toLowerCase(),
      text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 160),
      field,
      html: outer.slice(0, outer.indexOf('>') + 1).slice(0, 240),
      box: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
    };
  };
  /** What a field's element shows: a picture's address (an imported SVG keeps its picture slots
   *  as <image> layers, set through href), or the text. */
  const shownBy = (el: Element): string =>
    (el instanceof HTMLImageElement ? el.getAttribute('src') : el instanceof SVGImageElement ? (el.getAttribute('href') ?? el.getAttribute('xlink:href')) : el.textContent) ?? '';
  const live = () => {
    const { state, onAir } = machine();
    const fields: Record<string, string | null> = {};
    for (const id of Object.keys(fieldTitles())) {
      const el = document.getElementById(id);
      fields[id] = !el ? null : shownBy(el).trim().slice(0, 300);
    }
    return { onAir, state, fields };
  };

  /** Has Next anywhere to go? "No" only when the graphic's own machine answers it: `next()` does
   *  nothing but walk the default path, which holds one step and the exit, and no arrow of the
   *  graphic's leaves on a Next. Anything this cannot read keeps its Next. */
  const hasNext = (): boolean => {
    const main = runtime.noacgMachine?.groups?.[0];
    const path = main?.defaultPath;
    if (!main || !path || path.length > 2 || Number(runtime.SPXGCTemplateDefinition?.steps) > 1) return true;
    if (!/^function next\(\)\s*\{\s*return \(typeof revealNextStep === 'function'\) \? revealNextStep\(\) : null;\s*\}$/.test(String(runtime.next))) return true;
    return (main.transitions ?? []).some((t) => t.trigger === 'operator' && (t.event === 'next' || (t.from === path[0] && t.to === path[1])));
  };

  // ── The pieces an In or Out animation moves (./motion.ts MotionPart) ──
  interface Part { selector: string; unit: boolean; text: number; opacity: number; move: boolean; clip: boolean; blur: boolean; also?: string[]; shared?: boolean; built?: boolean; later?: string[]; paints?: boolean }
  const pieces = new Map<string, Part>();
  const findPieces = () => {
    const all = (selector: string): Element[] => {
      try {
        return Array.from(document.querySelectorAll(selector));
      } catch {
        return []; // Not a selector this page can read.
      }
    };
    const rootSelector = runtime.NOACG_ANIM?.root ?? '';
    const top = rootSelector ? all(rootSelector)[0] : undefined;
    const steps = runtime.NOACG_ANIM?.steps ?? [];
    if (!top || !steps.length) return;
    const drawn = (el: Element) => !/^(script|style|template|link|meta|noscript|textarea|input|select)$/i.test(el.tagName) && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const covered = new Map<Element, Part>();
    const fields = new Set(Object.keys(fieldTitles()).map((id) => `#${CSS.escape(id)}`));
    const states = (runtime.NOACG_ANIM?.machine?.groups ?? []).flatMap((g) => (g.states ?? []).flatMap((s) => s.timeline ?? []));
    // What a builder of the graphic's own measures and moves is the builder's.
    const built = new Set([...steps, ...states].flatMap((s) => (s.dynamics ?? []).flatMap((d) => (d.target ? all(d.target) : []))));
    /** A mark drawn around an element, by its own box: how far it lies outside. */
    const marks = (el: Element): Array<{ left: number; top: number; right: number; bottom: number }> => {
      const box = el.getBoundingClientRect();
      if (getComputedStyle(el).position === 'static') return [];
      return ['::before', '::after'].flatMap((pseudo) => {
        const s = getComputedStyle(el, pseudo);
        if (s.content === 'none' || s.content === 'normal' || s.position !== 'absolute') return [];
        const [left, top, width, height] = [s.left, s.top, s.width, s.height].map((v) => parseFloat(v) || 0);
        return [{ left: box.left + left, top: box.top + top, right: box.left + left + width, bottom: box.top + top + height }];
      });
    };
    /** Does anything in it stick out further than a wipe leaves open (./motion.ts SHOWN)? */
    const sticksOut = (el: Element): boolean => {
      const box = el.getBoundingClientRect();
      const beyond = (r: { left: number; top: number; right: number; bottom: number }) =>
        r.right > r.left && r.bottom > r.top && (r.left < box.left - box.width * 0.15 || r.right > box.right + box.width * 0.15 || r.top < box.top - box.height * 0.5 || r.bottom > box.bottom + box.height * 0.5);
      const out = (node: Element): boolean =>
        marks(node).some(beyond) ||
        Array.from(node.children).some((child) => {
          if (drawn(child) && beyond(child.getBoundingClientRect())) return true;
          const s = getComputedStyle(child);
          return s.overflowX === 'visible' && s.clipPath === 'none' && out(child);
        });
      return getComputedStyle(el).overflowX === 'visible' && out(el);
    };
    const paints = (el: Element): boolean =>
      ['', '::before', '::after'].some((pseudo) => {
        const s = getComputedStyle(el, pseudo || null);
        if (pseudo) return s.content !== 'none' && s.content !== 'normal';
        const seen = (color: string) => color !== 'transparent' && !/^rgba\(.*, 0\)$|\/ 0\)$/.test(color);
        return seen(s.backgroundColor) || s.backgroundImage !== 'none' || s.boxShadow !== 'none' || (parseFloat(s.borderTopWidth) + parseFloat(s.borderRightWidth) + parseFloat(s.borderBottomWidth) + parseFloat(s.borderLeftWidth) > 0);
      }) || Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').trim() !== '');
    /** `named`: the data moves it, so it is told of even while it is not drawn (a part shown only
     *  in overtime). Then it is known by its opacity alone: it can fade, and holds nothing else back. */
    const add = (selector: string, elements: Element[], named = false) => {
      const seen = elements.every(drawn);
      if (!elements.length || (!seen && !named) || !elements.every((el) => el !== top && top.contains(el))) return;
      const free = (test: (style: CSSStyleDeclaration, el: Element) => boolean) => elements.every((el) => test(getComputedStyle(el), el));
      const others = new Set(elements.flatMap((el) => covered.get(el) ?? []));
      if (others.size) {
        // A second name for the same element, or for some of several: only the data's names count.
        const [first] = others;
        const same = others.size === 1 && elements.length === all(first.selector).length && elements.every((el) => covered.has(el));
        // An operator's text keeps its id beside the name the data has for it: its length is read by it.
        if (same && (named || fields.has(selector))) (first.also ??= []).push(selector);
        else if (named) {
          const rest = elements.filter((el) => !covered.has(el));
          const part: Part = { selector, unit: rest.some((el) => el.parentElement === top && drawn(el)), text: 0, opacity: 1, move: false, clip: false, blur: false, shared: true };
          others.forEach((other) => (other.shared = true));
          pieces.set(selector, part);
          rest.forEach((el) => covered.set(el, part));
        }
        return;
      }
      const none = (value: string | undefined) => !value || value === 'none';
      const part: Part = {
        selector,
        unit: seen && elements.every((el) => el.parentElement === top),
        text: 0,
        opacity: Math.min(...elements.map((el) => Number(getComputedStyle(el).opacity))),
        // A transform of the stylesheet's own would be lost under a move, and an inline box has none.
        move: seen && free((s, el) => !built.has(el) && none(s.transform) && none(s.translate) && none(s.scale) && none(s.rotate) && s.display !== 'inline'),
        clip: seen && free((s, el) => !built.has(el) && !sticksOut(el) && none(s.clipPath) && s.display !== 'inline' && !(el instanceof SVGElement && el.ownerSVGElement)),
        blur: seen && free((s, el) => !built.has(el) && none(s.filter)),
        ...(elements.some((el) => built.has(el)) ? { built: true } : {}),
      };
      pieces.set(selector, part);
      elements.forEach((el) => covered.set(el, part));
    };
    const told = new Set<string>([rootSelector]);
    // Named as the graphic's own data names them, then the pieces and texts it does not name.
    for (const step of [steps[0], steps[steps.length - 1]]) for (const selector of Object.keys(step.layers ?? {})) if (!pieces.has(selector) && !told.has(selector)) {
      told.add(selector);
      add(selector, all(selector), true);
    }
    Array.from(top.children).forEach((el, i) => {
      const only = [...(el.id ? [`#${CSS.escape(el.id)}`] : []), ...Array.from(el.classList).map((c) => `.${CSS.escape(c)}`)].find((s) => all(s).length === 1);
      add(only ?? `${rootSelector} > :nth-child(${i + 1})`, [el]);
    });
    for (const field of fields) add(field, all(field));
    // What the cues and states between them call these parts, when it is by another name.
    for (const step of [...steps.slice(1, -1), ...states]) {
      for (const selector of [...Object.keys(step.layers ?? {}), ...(step.reveals ?? []), ...(step.hides ?? [])]) {
        for (const part of new Set(all(selector).flatMap((el) => covered.get(el) ?? []))) {
          if (part.selector !== selector && !part.also?.includes(selector) && !part.later?.includes(selector)) (part.later ??= []).push(selector);
        }
      }
    }
    // The root is moved by nothing here, but its own motion may be taken off it.
    const style = getComputedStyle(top);
    const still = (value: string | undefined) => !value || value === 'none';
    pieces.set(rootSelector, { selector: rootSelector, unit: false, text: 0, opacity: 1, move: !built.has(top) && [style.transform, style.translate, style.scale, style.rotate].every(still), clip: !built.has(top) && still(style.clipPath), blur: !built.has(top) && still(style.filter), paints: paints(top) });
  };
  // Read once, as the page stands before anything has played: later the motion's own inline
  // styles are in the way. An edit loads the page again.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => {
    findPieces();
    report(); // The page may have asked while there was nothing to find yet.
  });
  else findPieces();
  const motionParts = (): Part[] => {
    const titles = fieldTitles();
    return [...pieces.values()].map((p) => {
      const id = [p.selector, ...(p.also ?? [])].map((s) => /^#([\w-]+)$/.exec(s)?.[1]).find((s) => s && titles[s] !== undefined);
      return id ? { ...p, text: (document.getElementById(id)?.textContent ?? '').trim().length } : p;
    });
  };

  // ── Telling the page: at once on a click, and whenever what is shown changes ──
  // Nothing is said until the page has answered the first hello: it holds the selection made
  // before this reload, and saying "nothing selected" first would lose it.
  let paired = false;
  let last = '';
  /** The next report follows something the person did here (a click, or the element they had
   *  selected going away). Only such a report changes the preview's one selection; the others
   *  say how things look, and a second page of the same preview must not undo a click with them. */
  let acted = false;
  const report = (clicked = false) => {
    if (!paired) return;
    if (selected && !selected.isConnected) {
      selected = null;
      acted = true;
    }
    const seen = { selected: selected ? describe(selected) : null, live: live() };
    const parts = motionParts();
    const key = JSON.stringify([seen, parts]);
    if (key === last && !acted) return;
    last = key;
    toPage({ seen, acted, clicked, next: hasNext(), parts });
    acted = false;
  };

  document.addEventListener(
    'click',
    (event) => {
      const el = event.target instanceof Element ? event.target : null;
      // Empty ground, or the same element again, clears it. Off air there is nothing to point at.
      if (machine().onAir !== false) selected = !el || el === root || el === document.body || el === selected ? null : el;
      acted = true;
      draw();
      report(true);
    },
    true,
  );
  document.addEventListener('mousemove', (event) => {
    const el = event.target instanceof Element && event.target !== root && event.target !== document.body ? event.target : null;
    if (el === hovered) return;
    hovered = el;
    draw();
  });
  root.addEventListener('mouseleave', () => {
    hovered = null;
    draw();
  });
  // A timer, not animation frames: an element moves through its entrance, and a pane that is
  // not in front may be given no frames at all.
  setInterval(() => {
    // Said again until the page answers: its script may have started after this one.
    if (!paired) toPage({ ready: true });
    draw();
    report();
  }, 250);

  const placed = new Map<string, string>();
  const placing = document.createElement('style');
  window.addEventListener('message', (event) => {
    // Only the page that frames this, never another window or the graphic's own scripts.
    if (event.origin !== pageOrigin || event.source !== window.parent) return;
    const message = event.data as { noacgPreview?: number; vars?: Record<string, string>; place?: Array<{ selector: string; prop: string; value: string }>; speed?: number; scale?: number; select?: string | null; acted?: boolean } | null;
    if (!message || message.noacgPreview !== 1) return;
    for (const [name, value] of Object.entries(message.vars ?? {})) root.style.setProperty(`--${name}`, String(value));
    for (const p of message.place ?? []) {
      if (/^[.#][\w-]+$/.test(p.selector) && /^(left|right|top|bottom)$/.test(p.prop) && /^[\w%.+\-() ]+$/.test(p.value)) placed.set(`${p.selector} ${p.prop}`, `${p.selector} { ${p.prop}: ${p.value}; }`);
    }
    if (message.place) {
      // A stylesheet of the preview's own after the graphic's, not an inline style: a Take resets
      // the root's inline styles (the runtime's clearProps), and this must outlast it. A reload
      // drops it, by which time the file holds the value.
      if (!placing.isConnected) document.head.append(placing);
      placing.textContent = [...placed.values()].join('\n');
    }
    // The runtime reads the speed each time it builds a timeline, so the next Take uses it.
    if (typeof message.speed === 'number' && runtime.NOACG_ANIM) runtime.NOACG_ANIM.speed = message.speed;
    if (typeof message.scale === 'number' && message.scale > 0) scale = message.scale;
    if ('select' in message) {
      try {
        selected = message.select ? document.querySelector(message.select) : null;
      } catch {
        selected = null; // Not a selector this page can read.
      }
      // Cleared from the page's own chip, or an element an edit has since removed.
      if (message.acted || (message.select && !selected)) acted = true;
      paired = true;
    }
    draw();
    report();
  });
  toPage({ ready: true });
}

/** Runs in the control panel's frame. Sent as its own source text, like the one above. */
function panelClient(pageOrigin: string): void {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('.actions button'));
  const named = (word: string) => buttons.find((b) => (b.textContent ?? '').trim().endsWith(word));
  const [play, stop, update, next] = ['Play', 'Stop', 'Update', 'Next'].map(named);
  const live = document.getElementById('live') as HTMLInputElement | null;
  const staged = document.querySelector<HTMLElement>('.staged-chip');
  let hasNext = true;
  /** Nothing is changed until the page says something: another host of this frame may not want it. */
  let paired = false;
  const idle = (button: HTMLButtonElement | undefined, why: string) => {
    if (!button) return;
    if (button.dataset.title === undefined) button.dataset.title = button.title;
    button.style.opacity = why ? '.4' : '';
    button.title = why || button.dataset.title;
  };
  const paint = () => {
    if (!paired) return;
    // With live on, a value goes to the graphic as it is typed, except while the panel says some
    // are staged. Shown as idle and still pressable: a press only sends the same values again.
    if (live && staged) idle(update, live.checked && staged.style.display === 'none' ? 'Live is on: values are sent as you type' : '');
    idle(next, hasNext ? '' : 'This graphic has one step');
    if (next) next.disabled = !hasNext;
  };
  live?.addEventListener('change', paint);
  if (staged) new MutationObserver(paint).observe(staged, { attributes: true, attributeFilter: ['style'] });
  window.addEventListener('message', (event) => {
    if (event.origin !== pageOrigin || event.source !== window.parent) return;
    const message = event.data as { noacgPreview?: number; press?: string; next?: boolean } | null;
    if (!message || message.noacgPreview !== 1) return;
    // The panel's own button, so what it remembers of the graphic is what happened.
    if (message.press === 'play') play?.click();
    if (message.press === 'stop') stop?.click();
    if (typeof message.next === 'boolean') {
      paired = true;
      hasNext = message.next;
    }
    paint();
  });
  // Said a few times until the page answers: its script may have started after this one. Not for
  // ever: another host of this frame may never answer.
  let tries = 20;
  const hello = () => {
    if (paired || tries-- <= 0) return clearInterval(again);
    window.parent.postMessage({ noacgPreview: 1, panel: Boolean(play && stop) }, pageOrigin);
  };
  const again = setInterval(hello, 250);
  hello();
}

/** The graphic's HTML with the preview's script added at its end. */
export const withFrameClient = (html: string, pageOrigin: string): string => withScript(html, frameClient, pageOrigin);

/** The generated control panel's HTML with the preview's script added at its end. */
export const withPanelClient = (html: string, pageOrigin: string): string => withScript(html, panelClient, pageOrigin);

function withScript(html: string, client: (pageOrigin: string) => void, pageOrigin: string): string {
  const script = `<script>(${client.toString()})(${JSON.stringify(pageOrigin)});</script>`;
  const end = html.toLowerCase().lastIndexOf('</body>');
  return end < 0 ? `${html}\n${script}\n` : `${html.slice(0, end)}${script}\n${html.slice(end)}`;
}
