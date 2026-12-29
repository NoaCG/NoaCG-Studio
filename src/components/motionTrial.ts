// SEE A MOTION BEFORE CHOOSING IT (#5115). Pointing at a motion card plays that motion on the
// graphic, over the preview that is already on screen (MotionTrialFrame.tsx).
//
// A TRIAL ONLY SHOWS. It is a second, sandboxed document laid over the preview: the graphic, the
// draft, the library and the preview underneath are never touched, so ending a trial is only
// taking that document away.
//
// Three ways in, one per kind of reader:
//   - a mouse or pen that rests on a card, and keyboard focus that arrives on one. Neither asks
//     for motion, so with the system's reduced motion setting on they show nothing;
//   - a finger held on a card, for as long as it is held. Holding IS the request, so it works with
//     that setting on, and the tap that would have followed does not choose the card.
import { useEffect, useMemo, useRef, useState, type FocusEvent, type MouseEvent, type PointerEvent } from 'react';
import { create } from 'zustand';
import type { SpxTemplate } from '../model/types';
import type { AnimPhase } from '../blocks/presetRegistry';

export interface MotionTrial {
  /** The graphic the trial was made from. A host draws the trial only while it still shows this
   *  very template, so any change of the graphic ends it. */
  of: SpxTemplate;
  /** The same graphic with the motion pointed at. */
  template: SpxTemplate;
  /** What to play: the entrance, the exit, or the one and then the other. */
  phase: AnimPhase;
}

/** The wizard's trial. The Animation step sets it and WizardPreview draws it; they are siblings,
 *  and the shell between them has nothing to say about it. */
export const useWizardTrial = create<{ trial: MotionTrial | null }>(() => ({ trial: null }));

/** Long enough that sweeping across the cards starts nothing, short enough to feel immediate. */
const REST_MS = 180;
const HOLD_MS = 350;

const matches = (query: string) => typeof window !== 'undefined' && window.matchMedia(query).matches;
const reducedMotion = () => matches('(prefers-reduced-motion: reduce)');

/**
 * Where the last click landed. A choice can shift the cards, and the browser then says a mouse that
 * never moved has entered another one: that is nobody pointing at anything. Until the mouse has
 * really left this spot, no card counts as pointed at.
 */
let clickedAt: { x: number; y: number } | null = null;
const stillAtClick = (ev: PointerEvent) => {
  if (clickedAt && Math.hypot(ev.clientX - clickedAt.x, ev.clientY - clickedAt.y) > 2) clickedAt = null;
  return clickedAt !== null;
};

/** How this reader gets a trial, for the one line that says so. */
export function useTrialWay(): 'point' | 'hold' | 'click' {
  const [way] = useState<'point' | 'hold' | 'click'>(() =>
    matches('(hover: none) and (pointer: coarse)') ? 'hold' : reducedMotion() ? 'click' : 'point',
  );
  return way;
}

/** The handlers for a set of motion cards: `card(start)` is spread on each button. */
export function useTrialCards(end: () => void) {
  const timer = useRef<number | null>(null);
  const endRef = useRef(end);
  endRef.current = end;
  /** A finger is down on a card, and whether it has been there long enough to be a hold. */
  const touch = useRef<'down' | 'held' | null>(null);

  /** The card the mouse is on, so moving about inside it starts nothing again. */
  const over = useRef<EventTarget | null>(null);

  const cards = useMemo(() => {
    const stop = () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
      endRef.current();
    };
    const startAfter = (ms: number, start: () => void) => {
      stop();
      timer.current = window.setTimeout(() => {
        timer.current = null;
        start();
      }, ms);
    };
    const point = (ev: PointerEvent, start: () => void) => {
      if (ev.pointerType === 'touch' || reducedMotion() || over.current === ev.currentTarget || stillAtClick(ev)) return;
      over.current = ev.currentTarget;
      startAfter(REST_MS, start);
    };
    const card = (start: () => void) => ({
      onPointerEnter: (ev: PointerEvent) => point(ev, start),
      onPointerMove: (ev: PointerEvent) => point(ev, start),
      onPointerLeave: () => {
        over.current = null;
        stop();
      },
      onFocus: (ev: FocusEvent<HTMLElement>) => {
        // Only focus the reader can see: a click focuses its button too, and has chosen already.
        if (ev.currentTarget.matches(':focus-visible') && !reducedMotion()) startAfter(REST_MS, start);
      },
      onBlur: stop,
      onPointerDown: (ev: PointerEvent) => {
        touch.current = null;
        if (ev.pointerType !== 'touch') return;
        touch.current = 'down';
        startAfter(HOLD_MS, () => {
          touch.current = 'held';
          start();
        });
      },
      onPointerUp: (ev: PointerEvent) => {
        if (ev.pointerType === 'touch') stop();
      },
      // The finger turned out to be scrolling the page.
      onPointerCancel: () => {
        touch.current = null;
        stop();
      },
      // The menu a long press opens would end the hold.
      onContextMenu: (ev: MouseEvent) => {
        if (touch.current) ev.preventDefault();
      },
      onClickCapture: (ev: MouseEvent) => {
        // The end of a hold is not a choice. A key press (detail 0) always is one.
        if (ev.detail !== 0) {
          clickedAt = { x: ev.clientX, y: ev.clientY };
          // Chosen: this card starts again only once the mouse has left it and come back.
          over.current = ev.currentTarget;
        }
        const wasHeld = touch.current === 'held' && ev.detail !== 0;
        touch.current = null;
        stop();
        if (wasHeld) {
          ev.preventDefault();
          ev.stopPropagation();
        }
      },
    });
    return { card, stop };
  }, []);

  useEffect(() => cards.stop, [cards]);
  return cards.card;
}
