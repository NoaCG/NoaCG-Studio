import { pageFoot } from '../save/StorageAlertNotice';
import { Fragment, useCallback, useRef, type ReactNode } from 'react';
import BrandLogo from '../BrandLogo';
import HoldButton from './HoldButton';
import LiveCard from './LiveCard';
import type { LiveBlockView } from './LiveControls';
import { PINS } from '../../control/phonePage';
import './Phone.css';

/** One pinned cue without a card, or a graphic that is up and was not pinned. */
export interface PhoneRow {
  id: string;
  name: string;
  live: boolean;
  /** Its Play: greyed when it cannot go, or the words that stand in its place. Null for a row with Out only. */
  play: { off: boolean; elsewhere?: string } | null;
  outOff: boolean;
  /** A press of it is on its way, or was not confirmed. */
  says: string | null;
}

const noPin = { pinned: true, disabled: true, toggle: () => {} };

/**
 * THE PHONE PAGE, `#/phone/<id>` (docs/work-specs/phone-page/spec.md): the production page drawn for a
 * phone, with what was pinned on the computer, or one page of the dashboard, and nothing else. Props only, as ./Operate.tsx: the page
 * hands it what it shows and its own verbs. Nothing moves with the air: a row keeps its place, and Play
 * and Out are two buttons that stay where they are.
 */
export default function Phone({ name, page, pages, onPage, instead, locked, onUnlock, onLock, unlockOff, cards, rows, more, also, airWords, onPlay, onOut, onAllOut, allOutOff, clearing, line, question, waiting }: {
  name: string;
  /** The dashboard page that is drawn, or `PINS`, and those that can be. */
  page: string;
  pages: readonly { id: string; name: string }[];
  onPage: (page: string) => void;
  /** Said in place of everything, while the page can run nothing. */
  instead: string | null;
  locked: boolean;
  onUnlock: () => void;
  onLock: () => void;
  unlockOff: boolean;
  cards: readonly LiveBlockView[];
  rows: readonly PhoneRow[];
  /** Something else is pinned, which only the computer runs. */
  more: boolean;
  also: readonly PhoneRow[];
  airWords: { on: string; off: string };
  onPlay: (id: string) => void;
  onOut: (id: string) => void;
  onAllOut: () => void;
  allOutOff: boolean;
  clearing: boolean;
  /** The question before a Take airs our sample name, in the place of the note (SampleNameQuestion.tsx). */
  question?: ReactNode;
  /** The graphics that keep their old values for a broken cell, above the note (PhoneWaiting.tsx). */
  waiting?: ReactNode;
  line: { text: string; tone: 'ok' | 'warn' | 'bad' } | null;
}) {
  const row = (r: PhoneRow, press: (id: string) => void): ReactNode => (
    <div key={r.id} className={`phone-row${r.live ? ' live' : ''}`} data-testid="phone-row" data-on={r.live || undefined}>
      <span className="phone-row-name">{r.name}</span>
      <span className="phone-row-state" data-testid="phone-row-state">{r.says ?? (r.live ? airWords.on : airWords.off)}</span>
      {r.play && (r.play.elsewhere ? (
        <span className="phone-elsewhere">{r.play.elsewhere}</span>
      ) : (
        <button type="button" disabled={r.play.off} onClick={() => onPlay(r.id)} data-takes={r.id} data-testid="phone-play">Play</button>
      ))}
      <button type="button" disabled={r.outOff} onClick={() => press(r.id)} data-testid="phone-out">Out</button>
    </div>
  );
  /** What waits stands over the end of the rows, which keep room below them for the tallest it has been: neither
   *  its coming nor its going moves one. */
  /** The buttons that fingers went down on. A touch that lifts over another one, since a row moved, clicks that one: it is no press. */
  const down = useRef(new Set<Element | null>());
  const buttonAt = (at: EventTarget) => (at as Element).closest('button');
  const body = useRef<HTMLElement>(null);
  const above = useCallback((el: HTMLElement | null) => {
    if (!el) return undefined;
    let tallest = 0;
    const observer = new ResizeObserver(() => {
      tallest = Math.max(tallest, el.offsetHeight);
      body.current?.style.setProperty('--above-room', `${tallest}px`);
      // A notice at the foot stands above this too.
      document.documentElement.style.setProperty('--above-foot', `${el.offsetHeight}px`);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty('--above-foot');
    };
  }, []);
  return (
    <div
      className="phone"
      data-testid="phone-page"
      data-locked={locked || undefined}
      onPointerDownCapture={(e) => {
        if (e.isPrimary) down.current.clear();
        down.current.add(buttonAt(e.target));
      }}
      onClickCapture={(e) => {
        // `detail` 0: a key's click, or a screen reader's.
        const button = buttonAt(e.target);
        if (button && e.detail !== 0 && !down.current.has(button)) e.stopPropagation();
      }}
    >
      <header className="phone-head">
        <BrandLogo size={22} />
        {instead || pages.length === 0 ? <strong title={name}>{name}</strong> : (
          <select value={page} onChange={(e) => { onPage(e.target.value); body.current?.scrollTo(0, 0); }} aria-label={`${name}, what to show`} data-testid="phone-page-pick">
            <option value={PINS}>Pinned</option>
            {pages.map((p) => <option key={p.id} value={p.id}>{p.name || 'Untitled page'}</option>)}
          </select>
        )}
        {!instead && !locked && <button type="button" onClick={onLock} data-testid="phone-lock">Lock</button>}
        {!instead && <HoldButton key={page} className="phone-allout" label={clearing ? 'Clearing…' : 'All out'} prefix={clearing ? '' : undefined} disabled={allOutOff} onHold={onAllOut} testId="verb-out-all" />}
      </header>
      <main className="phone-body" ref={body}>
        {instead ? (
          <p className="phone-instead" data-testid="phone-instead">{instead}</p>
        ) : (
          // Another page is other buttons: a hold on one of these ends.
          <Fragment key={page}>
            {cards.length > 0 && (
              <div className="pd-card-stack">
                {cards.map((b) => b.card && <LiveCard key={b.graphic} block={b} card={b.card} pin={noPin} />)}
              </div>
            )}
            {rows.map((r) => row(r, onOut))}
            {cards.length === 0 && rows.length === 0 && !more && <p className="phone-instead" data-testid="phone-nothing">{page === PINS ? 'Pin buttons on the computer to see them here.' : 'What was on this page was removed.'}</p>}
            {more && <p className="phone-more">More on the computer.</p>}
            {also.length > 0 && <h2>Also on air</h2>}
            {also.map((r) => row(r, onOut))}
          </Fragment>
        )}
      </main>
      {!instead && (
        <footer className="phone-foot" ref={pageFoot}>
          <div className="phone-above" ref={above}>{waiting}</div>
          {question}
          {(!question || (line && line.tone !== 'ok')) && <p className={`status-${line?.tone ?? 'ok'}`} role="status" data-testid="phone-line">{line?.text}</p>}
          {locked && <HoldButton className="primary phone-unlock" prefix="Hold to " label="unlock" disabled={unlockOff} onHold={onUnlock} testId="phone-unlock" />}
        </footer>
      )}
    </div>
  );
}
