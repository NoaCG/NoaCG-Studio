import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTemplateStore } from '../../store/templateStore';
import { getSyncState, onSyncState } from '../../backend/syncController';
import { loadShows } from '../../model/shows';
import { firstNote, placeCard, tourEnds, tourStarts, TOUR_KEY, TOUR_STEPS, type Box, type TourFacts, type TourNote } from './firstTour';
import './FirstTour.css';

// Unreadable storage is "seen": the tour could not remember that it was.
const readNote = (): string | null => {
  try { return localStorage.getItem(TOUR_KEY); } catch { return 'done'; }
};
const writeNote = (note: TourNote) => {
  try { localStorage.setItem(TOUR_KEY, note); } catch { /* readNote answers for it */ }
};

/** Notes once whether this browser's person starts from nothing (App, at every start). */
export function useFirstNote(): void {
  useEffect(() => {
    const look = () => {
      const note = firstNote({ note: readNote(), productions: loadShows().length, arriving: !!getSyncState().firstPass });
      if (note) writeNote(note);
    };
    look();
    return onSyncState(look);
  }, []);
}

const seen = (el: Element | null): el is HTMLElement => {
  const r = el?.getBoundingClientRect();
  return !!r && r.width > 0 && r.height > 0;
};
const targetOf = (step: number): HTMLElement | null =>
  TOUR_STEPS[step].targets.map((t) => document.querySelector(t)).find(seen) ?? null;
/** The next step whose target is on this screen (a phone hides Setup), or -1. */
const stepFrom = (from: number, by: 1 | -1): number => {
  for (let i = from; i >= 0 && i < TOUR_STEPS.length; i += by) if (targetOf(i)) return i;
  return -1;
};
const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
};
/** What the card never lies over. */
const KEEP_CLEAR = '[data-testid="production-verbs"], [data-testid="verb-out-all"]';

/** The tour's state for the production page: whether it is open, and Setup's way to open it again. */
export function useFirstTour(facts: TourFacts & { cues: number; team: boolean }): { open: boolean; start: () => void; end: () => void } {
  const [open, setOpen] = useState(false);
  const end = useCallback(() => { writeNote('done'); setOpen(false); }, []);
  const ends = tourEnds(facts);
  const starts = !open && facts.cues > 0 && readNote() === 'new'
    && tourStarts({ ...facts, note: 'new', productions: loadShows().length, arriving: !!getSyncState().firstPass });
  useEffect(() => { if (starts) setOpen(true); }, [starts]);
  useEffect(() => { if (open && ends) end(); }, [open, ends, end]);
  return { open: open && !ends, start: useCallback(() => setOpen(true), []), end };
}

/** One step at a time: a ring around the real control and a small card beside it. Nothing is dimmed or
 *  blocked, the page works as before, and the ring lets every press through. */
export default function FirstTour({ onEnd }: { onEnd: () => void }) {
  const [step, setStep] = useState(() => stepFrom(0, 1));
  const [at, setAt] = useState<{ ring: Box; card: { left: number; top: number } } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const go = useRef<HTMLButtonElement>(null);
  const modal = useTemplateStore((s) => s.modalCount > 0);
  const last = stepFrom(step + 1, 1) < 0;
  const shown = TOUR_STEPS.map((_, i) => i).filter((i) => targetOf(i));

  useLayoutEffect(() => {
    if (step < 0) return onEnd();
    let frame = 0;
    // Every frame, because the page moves under it: a scroll, a resize, a panel that opens.
    const follow = () => {
      const target = targetOf(step);
      const c = card.current?.getBoundingClientRect();
      if (target && c) {
        const ring = boxOf(target);
        const clear = [...document.querySelectorAll(KEEP_CLEAR)].filter(seen).map(boxOf);
        const place = placeCard(ring, c, { width: document.documentElement.clientWidth, height: window.innerHeight }, clear);
        const next = place && { ring, card: place };
        setAt((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      } else setAt(null);
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [step, onEnd]);

  // The keyboard starts on Next, unless somebody is already in a control of the page.
  const drawn = at !== null && !modal;
  useEffect(() => {
    const el = document.activeElement;
    if (drawn && (!el || el === document.body || card.current?.contains(el))) go.current?.focus({ preventScroll: true });
  }, [drawn, step]);

  if (step < 0 || modal) return null;
  const { title, text, id } = TOUR_STEPS[step];
  return createPortal(
    <>
      {at && <div className="first-tour-ring" style={{ left: at.ring.left - 4, top: at.ring.top - 4, width: at.ring.right - at.ring.left + 8, height: at.ring.bottom - at.ring.top + 8 }} />}
      <div
        ref={card}
        className="first-tour"
        role="dialog"
        aria-labelledby="first-tour-title"
        aria-describedby="first-tour-text"
        data-testid="first-tour"
        data-step={id}
        style={at ? { left: at.card.left, top: at.card.top } : { left: 0, top: 0, visibility: 'hidden' }}
        // Space is Take on this page: a key pressed in the card stays in the card.
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onEnd();
        }}
      >
        <div className="first-tour-head">
          <strong id="first-tour-title">{title}</strong>
          <span aria-label={`Step ${shown.indexOf(step) + 1} of ${shown.length}`}>{shown.indexOf(step) + 1}/{shown.length}</span>
        </div>
        <p id="first-tour-text">{text}</p>
        <div className="first-tour-foot">
          {!last && <button type="button" className="first-tour-skip" onClick={onEnd} data-testid="first-tour-skip">Skip</button>}
          <div className="spacer" />
          {stepFrom(step - 1, -1) >= 0 && <button type="button" onClick={() => setStep(stepFrom(step - 1, -1))} data-testid="first-tour-back">Back</button>}
          <button ref={go} type="button" className="primary" onClick={() => (last ? onEnd() : setStep(stepFrom(step + 1, 1)))} data-testid="first-tour-next">{last ? 'Done' : 'Next'}</button>
        </div>
      </div>
    </>,
    document.body,
  );
}
