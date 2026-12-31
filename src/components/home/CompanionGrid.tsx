import type { CompanionButtonWire, CompanionPageWire } from '../../control/playoutProtocol';

/** One page of Companion's buttons, as they stand there, and the way to the ones beside it. A press chooses a button
 *  and never presses it in Companion. */
export default function CompanionGrid({ shown, page, picked, onPage, onPick }: {
  /** The page that is asked for; `page` is null until it was read. */
  shown: number;
  page: CompanionPageWire | null;
  picked: (b: CompanionButtonWire) => boolean;
  onPage: (page: number) => void;
  onPick: (b: CompanionButtonWire, pageName: string) => void;
}) {
  return (
    <>
      <div className="pd-companion-pages" data-held-runs="">
        <button type="button" aria-label="Previous page" disabled={shown <= 1} onClick={() => onPage(shown - 1)} data-testid="companion-previous">‹</button>
        <span data-testid="companion-page">{shown}{page ? ` · ${page.name}` : ''}</span>
        <button type="button" aria-label="Next page" disabled={!page || page.last} onClick={() => onPage(shown + 1)} data-testid="companion-next">›</button>
      </div>
      {page && (
        <div className="pd-companion-grid" role="group" aria-label={`Buttons on page ${page.name}`} style={{ gridTemplateColumns: `repeat(${page.columns}, minmax(0, 72px))` }} data-testid="companion-grid">
          {Array.from({ length: page.rows * page.columns }, (_, i) => {
            const row = Math.floor(i / page.columns);
            const column = i % page.columns;
            const b = page.buttons.find((x) => x.row === row && x.column === column);
            if (!b) return <span key={i} className="pd-companion-empty" />;
            const name = b.text || `Button without text, row ${row}, column ${column}`;
            return (
              <button key={i} type="button" className="pd-companion-button" aria-pressed={picked(b)} aria-label={name} title={name} onClick={() => onPick(b, page.name)} data-testid={`companion-button-${row}-${column}`}>
                {b.image ? <img src={b.image} alt="" draggable={false} /> : <span>{b.text || '·'}</span>}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
