import { useEffect, useState, type ReactNode } from 'react';
import { endPractice } from '../../app/router';
import { loadShows } from '../../model/shows';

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
export function PracticeBand() {
  return (
    <div className="pd-practice" role="status" data-testid="practice-band">
      <strong>PRACTICE</strong>
      <span>Nothing reaches your equipment.</span>
      <div className="spacer" />
      <button onClick={endPractice} data-testid="practice-end">End practice</button>
    </div>
  );
}
