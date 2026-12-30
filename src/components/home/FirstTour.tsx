import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTemplateStore } from '../../store/templateStore';
import { getSyncState, onSyncState } from '../../backend/syncController';
import { loadShows } from '../../model/shows';
import { holdPlaceOf } from './strayPress';
import { firstNote, placeCard, tourNow, tourStarts, TOUR_KEY, TOUR_STEPS, type Box, type TourFacts, type TourNote } from './tourNotes';
import './FirstTour.css';

// Unreadable storage is "seen": the tour could not remember that it was.
const readNote = (): string | null => {
  try { return localStorage.getItem(TOUR_KEY); } catch { return 'done'; }
};
/** Whether it is remembered: what cannot be must not open by itself. */
const writeNote = (note: TourNote): boolean => {
  try { localStorage.setItem(TOUR_KEY, note); return true; } catch { return false; }
};

/** Notes once whether this browser's person starts from nothing (App, at every start). A test run writes
 *  no note unless its spec asks: every test is a first visit, and the card would stand in the way. */
export function useFirstNote(): void {
  useEffect(() => {
    if (typeof __NOACG_TEST_RUN__ === 'boolean' && __NOACG_TEST_RUN__ && !localStorage.getItem(`${TOUR_KEY}-in-tests`)) return;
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
/** What the card never lies over: every control that sends to air, and the page's alerts. */
const KEEP_CLEAR = '[data-testid="production-verbs"], [data-testid="verb-out-all"], [data-sends-first], [data-board-button], [role="alert"]';

/** The tour, for the production page: it decides by itself whether it is open. `asked` counts the presses
 *  of Setup, Show me around. */
export default function FirstTour({ facts, asked }: { facts: TourFacts & { cues: number; team: boolean }; asked: number }) {
  const [open, setOpen] = useState(false);
  const [answered, setAnswered] = useState(0);
  const now = tourNow(facts);
  const ends = now === 'end';
  const note = open || ends || facts.reaches ? null : readNote();
  // Counting the library copies it, so only for somebody new.
  const starts = note === 'new' && tourStarts({ ...facts, note, productions: loadShows().length, arriving: !!getSyncState().firstPass });
  // Remembered as it opens, so it opens by itself once.
  useEffect(() => { if (starts && writeNote('done')) setOpen(true); }, [starts]);
  useEffect(() => { if (open && ends) setOpen(false); }, [open, ends]);
  if (asked !== answered) {
    setAnswered(asked);
    setOpen(!ends);
  }
  const modal = useTemplateStore((s) => s.modalCount > 0);
  if (!open || ends) return null;
  return <TourCard key={asked} hidden={modal || now === 'hide'} reaches={facts.reaches} onEnd={() => setOpen(false)} />;
}

/** One step at a time: a ring around the real control and a small card beside it. Nothing is dimmed or
 *  blocked, the page works as before, and the ring lets every press through. */
function TourCard({ hidden, reaches, onEnd }: { hidden: boolean; reaches: boolean; onEnd: () => void }) {
  const [{ step, by }, setAt] = useState<{ step: number; by: 1 | -1 }>(() => ({ step: stepFrom(0, 1), by: 1 }));
  const [place, setPlace] = useState<{ ring: Box; card: { left: number; top: number } } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const ended = useRef(onEnd);
  useEffect(() => { ended.current = onEnd; });
  const shown = TOUR_STEPS.map((_, i) => i).filter((i) => targetOf(i));

  useLayoutEffect(() => {
    if (hidden) return;
    if (step < 0) return ended.current();
    let frame = 0;
    let fresh = true;
    // Every frame, because the page moves under it: a scroll, a resize, a panel that opens.
    const follow = () => {
      const target = targetOf(step);
      const box = card.current?.getBoundingClientRect();
      const ring = target && boxOf(target);
      const clear = [...document.querySelectorAll(KEEP_CLEAR)].filter(seen).map(boxOf);
      const view = { width: document.documentElement.clientWidth, height: window.innerHeight };
      const away = !ring || ring.bottom <= 0 || ring.top >= view.height;
      const at = ring && box && !(fresh && away) && placeCard(ring, box, view, clear);
      // A step with no place, or out of sight, when it is reached is passed over, and so is one whose control
      // leaves the page (a narrower window hides Setup); before the first, back again.
      if (!at && (fresh || !target)) {
        const on = stepFrom(step + by, by);
        return setAt(on < 0 && by < 0 ? { step: stepFrom(step + 1, 1), by: 1 } : { step: on, by });
      }
      fresh = false;
      const next = at ? { ring: ring!, card: at } : null;
      setPlace((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [step, by, hidden]);

  // Once a Take reaches others, Space must be Take: the card gives the keyboard back.
  useEffect(() => {
    const el = document.activeElement;
    if (reaches && el instanceof HTMLElement && card.current?.contains(el)) el.blur();
  }, [reaches]);

  if (step < 0 || hidden) return null;
  const go = (dir: 1 | -1) => {
    const to = stepFrom(step + dir, dir);
    // Nothing may move under a pointer on its way to Take once a Take reaches others.
    if (to >= 0 && !reaches) targetOf(to)?.scrollIntoView({ block: 'nearest' });
    setAt({ step: to, by: dir });
  };
  // A press that takes its own button away leaves the focus on the page, where one more quick Space is Take.
  const press = (act: () => void) => (e: React.MouseEvent<HTMLElement>) => {
    holdPlaceOf(e.currentTarget, e.timeStamp, e.detail === 0);
    act();
  };
  const last = stepFrom(step + 1, 1) < 0;
  const { title, text, id } = TOUR_STEPS[step];
  return createPortal(
    <>
      {place && <div className="first-tour-ring" style={{ left: place.ring.left - 4, top: place.ring.top - 4, width: place.ring.right - place.ring.left + 8, height: place.ring.bottom - place.ring.top + 8 }} />}
      <div
        ref={card}
        className="first-tour"
        role="region"
        aria-label="Tour"
        data-testid="first-tour"
        data-step={id}
        style={place ? { left: place.card.left, top: place.card.top } : { left: 0, top: 0, visibility: 'hidden' }}
        // A press here leaves the keyboard where it was, on the page: Space is Take there.
        onMouseDown={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          // For somebody who tabs into it. Every other key is the page's.
          if (e.key === ' ' || e.key === 'Enter' || e.key === 'Escape') e.stopPropagation();
          if (e.key === 'Escape') onEnd();
        }}
      >
        <div aria-live="polite">
          <div className="first-tour-head">
            <strong>{title}</strong>
            <span aria-label={`Step ${shown.indexOf(step) + 1} of ${shown.length}`}>{shown.indexOf(step) + 1}/{shown.length}</span>
          </div>
          <p>{text}</p>
        </div>
        <div className="first-tour-foot">
          {!last && <button type="button" className="first-tour-skip" onClick={press(onEnd)} data-testid="first-tour-skip">Skip</button>}
          {stepFrom(step - 1, -1) >= 0 && <button type="button" onClick={press(() => go(-1))} data-testid="first-tour-back">Back</button>}
          <button type="button" className="primary" onClick={press(() => (last ? onEnd() : go(1)))} data-testid="first-tour-next">{last ? 'Done' : 'Next'}</button>
        </div>
      </div>
    </>,
    document.body,
  );
}
