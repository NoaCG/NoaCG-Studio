import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { landAmong, landButton, type Landing, type Placed } from '../../model/dashboardDrag';

/** A mouse this far from where it went down drags. */
const MOUSE_PX = 6;
/** A finger held this long drags; one that moves this far before that scrolls. */
const HOLD_MS = 250;
const FINGER_PX = 8;
/** How long over ‹ or › until the page turns. */
const TURN_MS = 600;
/** This near an edge the page scrolls, by this much a frame. */
const EDGE_PX = 36;
const SCROLL_PX = 8;
/** The browser's click at the end of a drag comes within this. */
const OWN_CLICK_MS = 400;

/** What can be dragged. */
const DRAGS = '[data-board-button], [data-group-name]';
const FINGER_ENDS = ['touchend', 'touchcancel'] as const;
const letGo = (el: HTMLElement) => { if (document.activeElement === el) el.blur(); };

export interface Dragged { kind: 'button' | 'group'; id: string }
/** `group`: the one a button lands in. */
export type DropPlace = Pick<Landing, 'before'> & { group?: string };

interface Io {
  on: boolean;
  turn: (by: -1 | 1) => void;
  drop: (what: Dragged, to: DropPlace) => void;
}

/**
 * DRAGGING IN ARRANGE (docs/work-specs/dashboard-pages/drag-rules.md): the pointer from its down to its up,
 * and what is drawn meanwhile. Nothing is drawn by React while it moves, so a drag never redraws the board.
 * It ends in one `drop`, or in nothing.
 */
export function useBoardDrag(io: Io): {
  surface: RefObject<HTMLDivElement | null>;
  line: RefObject<HTMLDivElement | null>;
  name: RefObject<HTMLDivElement | null>;
  onPointerDown: (e: ReactPointerEvent) => void;
} {
  const surface = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const name = useRef<HTMLDivElement>(null);
  const page = useRef(io);
  page.current = io;
  const [drag] = useState(() => createDrag({ surface, line, name }, page));
  useEffect(() => drag.listen(), [drag]);
  useLayoutEffect(() => { if (!io.on) drag.cancel(); }, [drag, io.on]);
  return { surface, line, name, onPointerDown: drag.down };
}

type Parts = Record<'surface' | 'line' | 'name', RefObject<HTMLDivElement | null>>;

function createDrag(parts: Parts, io: { current: Io }) {
  let now: {
    what: Dragged;
    el: HTMLElement;
    pointer: number;
    finger: boolean;
    from: { x: number; y: number };
    at: { x: number; y: number };
    /** `down`: not a drag yet. `over`: ended, with the pointer still down. */
    phase: 'down' | 'drag' | 'over';
    moved: boolean;
  } | null = null;
  let hold = 0;
  let frame = 0;
  let turning: { by: -1 | 1; timer: number } | null = null;
  let endedAt = -Infinity;

  const placed = (el: Element, id: string): Placed => ({ id, box: el.getBoundingClientRect() });
  const landing = (): (Landing & { group?: string }) | null => {
    const board = parts.surface.current;
    if (!now || !board) return null;
    const { at, what } = now;
    const view = board.getBoundingClientRect();
    if (at.x < view.left || at.x > view.right || at.y < view.top || at.y > view.bottom) return null;
    const groups = [...board.querySelectorAll<HTMLElement>('[data-group]')].map((g) => ({
      ...placed(g, g.dataset.group!),
      buttons: what.kind === 'button' ? [...g.querySelectorAll<HTMLElement>('[data-board-button]')].map((b) => placed(b, b.dataset.boardButton!)) : [],
    }));
    return what.kind === 'button' ? landButton(at, groups, what.id) : landAmong(at, groups, what.id);
  };

  const stopTurning = () => {
    if (turning) window.clearTimeout(turning.timer);
    turning = null;
  };
  /** Over an arrow of the strip, the page turns after a while, and again. */
  const overArrow = (by: -1 | 1 | null) => {
    if (by === (turning?.by ?? null)) return;
    stopTurning();
    if (!by) return;
    const again = () => {
      turning = { by, timer: window.setTimeout(() => { io.current.turn(by); again(); }, TURN_MS) };
    };
    again();
  };

  const show = () => {
    const [bar, label] = [parts.line.current, parts.name.current];
    if (now?.phase !== 'drag' || !bar || !label) return;
    const { at, what, finger } = now;
    // Drawn anew when its page was turned away and back.
    parts.surface.current?.querySelector(`[${what.kind === 'button' ? 'data-board-button' : 'data-group'}="${CSS.escape(what.id)}"]`)?.setAttribute('data-dragged', '');
    label.style.transform = `translate(${at.x + 12}px, ${at.y + (finger ? -52 : 14)}px)`;
    const arrow = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>('[data-turns]');
    overArrow(arrow ? (Number(arrow.dataset.turns) as -1 | 1) : null);
    const to = now.moved ? landing() : null;
    bar.hidden = !to;
    if (to) {
      bar.style.transform = `translate(${to.line.x}px, ${to.line.top}px)`;
      bar.style.height = `${to.line.bottom - to.line.top}px`;
    }
  };
  /** Every frame, for the scroll at an edge and for what others change under the pointer. */
  const tick = () => {
    const board = parts.surface.current;
    if (now?.phase !== 'drag') return;
    if (board && now.moved) {
      const view = board.getBoundingClientRect();
      const { x, y } = now.at;
      if (x >= view.left && x <= view.right && y >= view.top && y <= view.bottom) {
        board.scrollTop += y < view.top + EDGE_PX ? -SCROLL_PX : y > view.bottom - EDGE_PX ? SCROLL_PX : 0;
      }
    }
    show();
    frame = requestAnimationFrame(tick);
  };
  const lift = () => {
    const label = parts.name.current;
    if (!now || !label) return;
    now.phase = 'drag';
    letGo(now.el);
    label.textContent = (now.el.querySelector('span') ?? now.el).textContent;
    label.hidden = false;
    document.body.classList.add('pd-dragging');
    tick();
  };
  /** Take away what a drag draws. */
  const clear = () => {
    window.clearTimeout(hold);
    cancelAnimationFrame(frame);
    stopTurning();
    for (const part of [parts.line.current, parts.name.current]) if (part) part.hidden = true;
    document.body.classList.remove('pd-dragging');
    for (const el of document.querySelectorAll('[data-dragged]')) el.removeAttribute('data-dragged');
  };
  /** Nothing moves; the pointer that is still down is nobody's until it is up. */
  const cancel = () => {
    clear();
    if (now) now.phase = 'over';
  };
  const end = () => {
    clear();
    now?.el.removeEventListener('touchmove', still);
    for (const type of FINGER_ENDS) now?.el.removeEventListener(type, end);
    now = null;
  };
  /** A finger that drags does not scroll. On the element too: it still hears its finger once its page is turned away. */
  const still = (e: TouchEvent) => { if (now?.phase === 'drag' && e.cancelable) e.preventDefault(); };

  const down = (e: ReactPointerEvent) => {
    // A second finger has ended the drag of the first (`fresh`), and starts none.
    if (e.button !== 0 || !e.isPrimary || !io.current.on) return;
    const el = (e.target as Element).closest<HTMLElement>(DRAGS);
    if (!el) return;
    end();
    const { boardButton, groupName } = el.dataset;
    const at = { x: e.clientX, y: e.clientY };
    const finger = e.pointerType !== 'mouse';
    now = { what: boardButton ? { kind: 'button', id: boardButton } : { kind: 'group', id: groupName! }, el, pointer: e.pointerId, finger, from: at, at, phase: 'down', moved: false };
    if (!finger) return;
    el.addEventListener('touchmove', still, { passive: false });
    // After the pointer's own end, which is the one that counts, where the browser still tells it.
    for (const type of FINGER_ENDS) el.addEventListener(type, end);
    hold = window.setTimeout(lift, HOLD_MS);
  };
  const move = (e: PointerEvent) => {
    if (!now || e.pointerId !== now.pointer) return;
    // Its up was not heard, or another button of the mouse is still down: its click may come yet.
    if (!now.finger && !(e.buttons & 1)) {
      if (now.phase !== 'down') endedAt = performance.now();
      return end();
    }
    if (now.phase === 'over') return;
    now.at = { x: e.clientX, y: e.clientY };
    const far = Math.hypot(now.at.x - now.from.x, now.at.y - now.from.y);
    if (now.phase === 'down') {
      if (now.finger ? far > FINGER_PX : far > MOUSE_PX) {
        if (now.finger) return end();
        now.moved = true;
        lift();
      }
    } else if (far > MOUSE_PX) now.moved = true;
  };
  const up = (e: PointerEvent) => {
    if (!now || e.pointerId !== now.pointer) return;
    const { phase, moved, el, what } = now;
    // Space is TAKE's again; a button reached by Tab keeps it.
    window.setTimeout(() => letGo(el));
    if (phase === 'down') return end();
    if (phase === 'drag') now.at = { x: e.clientX, y: e.clientY };
    const to = phase === 'drag' && moved ? landing() : null;
    end();
    // Held and let go: a press, which chooses.
    if (phase === 'drag' && !moved) el.click();
    endedAt = performance.now();
    if (to) io.current.drop(what, { before: to.before, group: to.group });
  };
  const lost = (e: PointerEvent) => { if (now && e.pointerId === now.pointer) end(); };
  /** The next press, wherever it is, has a click of its own, and ends a drag that is still on. */
  const fresh = (e: PointerEvent) => {
    endedAt = -Infinity;
    if (e.pointerId === now?.pointer) end();
    else if (now) cancel();
  };
  const click = (e: MouseEvent) => {
    // A finger's press gives the focus only now, after its up. A key's own click has no count.
    const pressed = (e.target as Element).closest<HTMLElement>(DRAGS);
    if (pressed && io.current.on && e.detail > 0) letGo(pressed);
    if (performance.now() - endedAt > OWN_CLICK_MS) return;
    // A drag starts on the board, so its click lands there or on what holds the board: never on TAKE or All out.
    const [board, on] = [parts.surface.current, e.target as Node];
    if (!board || !(board.contains(on) || on.contains(board))) return;
    endedAt = -Infinity;
    // Arrange may have ended under the finger: Space must not press what was held.
    if (pressed) letGo(pressed);
    e.preventDefault();
    e.stopPropagation();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || now?.phase !== 'drag') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    cancel();
  };
  const menu = (e: MouseEvent) => { if (now?.finger) e.preventDefault(); };
  /** The window's own, not that of something in it, which is heard here too. */
  const away = (e: FocusEvent) => { if (e.target === window) cancel(); };
  const hidden = () => { if (document.visibilityState === 'hidden') cancel(); };

  return {
    down,
    cancel,
    listen: () => {
      const board = parts.surface.current;
      board?.addEventListener('touchmove', still, { passive: false });
      const heard: [EventTarget, string, (e: never) => void][] = [
        [window, 'pointerdown', fresh], [window, 'pointermove', move], [window, 'pointerup', up], [window, 'pointercancel', lost], [window, 'click', click],
        [window, 'keydown', key], [window, 'contextmenu', menu], [window, 'blur', away], [document, 'visibilitychange', hidden],
      ];
      for (const [on, type, run] of heard) on.addEventListener(type, run as EventListener, true);
      return () => {
        board?.removeEventListener('touchmove', still);
        for (const [on, type, run] of heard) on.removeEventListener(type, run as EventListener, true);
        end();
      };
    },
  };
}
