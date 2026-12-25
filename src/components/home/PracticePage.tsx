import { useEffect, useState, type ReactNode } from 'react';
import { endPractice } from '../../app/router';
import { listText, practiceList } from '../../control/practiceList';
import { clockText } from '../../control/oscMarks';
import { isServerCue } from '../../model/controlCue';
import { practisesCopy } from '../../model/practicePage';
import { openParts, showOpen } from '../../model/showOpen';
import { loadShows, type Show, type ShowCue } from '../../model/shows';
import { useStorePart } from './useStorePart';

/**
 * THE PRODUCTION PAGE WHILE IT PRACTISES (docs/work-specs/practice-run/spec.md). A published production
 * cannot be practised, so its page is not drawn at all here, whether it was published before the
 * practice opened or while it ran (Q4): no module below ever gets a published production's name.
 */

const isPublished = (id: string): boolean => {
  const show = loadShows().find((s) => s.id === id);
  return !!(show?.hostedSlug || show?.outputSlug);
};

export default function PracticePage({ id, children }: { id: string; children: ReactNode }) {
  // Once ended it stays ended: taking the show off again does not bring a practice back.
  const [ended, setEnded] = useState(() => isPublished(id));
  useEffect(() => {
    const read = () => setEnded((was) => was || isPublished(id));
    read();
    window.addEventListener('spx-data-changed', read);
    return () => window.removeEventListener('spx-data-changed', read);
  }, [id]);
  if (!ended) return <>{children}</>;
  return (
    <div className="app home-page" data-testid="practice-ended">
      <main className="home-content" style={{ padding: 24 }}>
        <p>This production was published. Practice has ended.</p>
        <div className="row">
          <button className="primary" onClick={endPractice} data-testid="practice-open">Open the production</button>
        </div>
      </main>
    </div>
  );
}

/** Across the whole page, so nobody takes a practice for the show (Q10). */
export function PracticeBand({ onEnd }: { onEnd: () => void }) {
  return (
    <div className="pd-practice" role="status" data-testid="practice-band">
      <strong>PRACTICE</strong>
      <span>Nothing reaches your equipment.</span>
      {practisesCopy && <span data-testid="practice-copied">This is a copy: what you change here stays in it.</span>}
      <div className="spacer" />
      <button onClick={onEnd} data-testid="practice-end">End practice</button>
    </div>
  );
}

const MOST_NAMES = 12;
const names = (cues: readonly ShowCue[]): string =>
  cues.slice(0, MOST_NAMES).map((c) => c.label).join(', ') + (cues.length > MOST_NAMES ? ` and ${cues.length - MOST_NAMES} more` : '');

/** WHAT WOULD HAVE BEEN SENT (Q11), newest first, and above it what is still open and what nobody has tried. */
export function PracticeList({ show, notYet }: {
  show: Show;
  /** Whether a cue plays on a system practice does not pretend yet. */
  notYet: (cue: ShowCue) => boolean;
}) {
  const rows = useStorePart(practiceList.rows);
  const tried = useStorePart(practiceList.tried);
  const [copied, setCopied] = useState(false);
  const cues = show.cues ?? [];
  const open = showOpen(cues, show.oscDestinations);
  const later = cues.filter((c) => isServerCue(c) && notYet(c));
  const untried = cues.filter((c) => !tried.has(c.id) && !later.includes(c));
  const facts = [
    { key: 'not-ready', text: [...(open.locked.length ? [`${open.locked.length} locked ${open.locked.length === 1 ? 'cue' : 'cues'}`] : []), ...openParts(open).map((p) => p.text)].join(' · ') },
    { key: 'untried', text: untried.length ? `Not tried yet: ${names(untried)}` : '' },
    { key: 'later', text: later.length ? `Not in practice yet: ${names(later)}` : '' },
  ].filter((f) => f.text);
  return (
    <section className="pd-practice-list" aria-label="What would have been sent" data-testid="practice-list">
      <header>
        <strong>What would have been sent</strong>
        <div className="spacer" />
        <button className="small" disabled={!rows.length} onClick={() => void navigator.clipboard.writeText(listText(rows)).then(() => setCopied(true), () => setCopied(false))} onBlur={() => setCopied(false)} data-testid="practice-copy">
          {copied ? 'Copied' : 'Copy'}
        </button>
      </header>
      {facts.map((f) => <p key={f.key} className="status-warn" data-testid={`practice-${f.key}`}>{f.text}</p>)}
      <ol>
        {[...rows].reverse().map((r) => (
          <li key={r.n} data-testid="practice-row">
            <time>{clockText(r.at)}</time>
            <strong>{r.cue}</strong>
            <span>{r.to}</span>
            <code>{r.what}</code>
            {(r.refused || r.notes.length > 0) && <span className="status-warn">{[...(r.refused ? [`Refused: ${r.refused}`] : []), ...r.notes].join(' · ')}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}
