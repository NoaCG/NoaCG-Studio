import { useEffect, useState, type ReactNode } from 'react';
import { afterPaint } from '../../app/afterPaint';
import { useRouter } from '../../app/router';
import { productionName } from '../../model/shows';
import { IconTv } from '../icons';
import StudioNav from '../StudioNav';

/**
 * A PRODUCTION OPENED BY A PRESS SHOWS ITS BAR AT ONCE (docs/PLAYOUT_DASHBOARD.md §1b). Building the whole page
 * takes longer than a press may, so the bar with the name and the ways out is drawn first and the page right
 * after it. The bar says nothing about air, and nothing on it can send.
 */
export default function OpenedProduction({ id, frameFirst, children }: {
  id: string;
  /** Opened inside the app. A page load draws the production whole. */
  frameFirst: boolean;
  children: ReactNode;
}) {
  const [due, setDue] = useState(!frameFirst);
  useEffect(() => (due ? undefined : afterPaint(() => setDue(true))), [due]);
  return due ? children : <Frame id={id} />;
}

/** The left end of the page's own header (ProductionShell.tsx), so the ways out stay where they are when the page
 *  comes. */
function Frame({ id }: { id: string }) {
  const navigate = useRouter((s) => s.navigate);
  const goBack = useRouter((s) => s.goBack);
  const [name] = useState(() => productionName(id));
  return (
    <div className="app playout-dashboard" aria-busy data-testid="production-frame">
      <header className="pd-header">
        <StudioNav homeTestid="production-home" onHome={() => navigate({ view: 'home', section: null })} newGraphic={{ productionId: id }} />
        <button className="pd-back" onClick={() => goBack({ view: 'home', section: 'productions' })} data-testid="production-back">
          ← Back
        </button>
        <h1 title={name}><IconTv /> <span className="pd-name">{name ?? 'Opening production…'}</span></h1>
        <div className="spacer" />
      </header>
    </div>
  );
}
