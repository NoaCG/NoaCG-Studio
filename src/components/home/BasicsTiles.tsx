import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BASICS, type BasicsTile } from '../../model/basics';
import { keepBasics } from '../../packs/basicsFiles';

/** What each graphic looks like on the picture: where it stands, its colour plate and its light one. */
const ART: Record<string, ReactNode> = {
  name: <><path className="pd-basics-accent" d="M3 9h13v4H3z" /><path className="pd-basics-panel" d="M3 13h18v2.5H3z" /></>,
  title: <><path className="pd-basics-accent" d="M3 6h22v5.5H3z" /><path className="pd-basics-panel" d="M3 11.5h15V15H3z" /></>,
  countdown: <><path className="pd-basics-accent" d="M20 2h9v3h-9z" /><path className="pd-basics-panel" d="M16 5h13v6H16z" /><path className="pd-basics-ink" d="M20 6.5v3M22.5 7v.6M22.5 8.6v.6M25 6.5v3" /></>,
  timer: <><path className="pd-basics-accent" d="M22 2h7v3h-7z" /><path className="pd-basics-panel" d="M16 5h13v6H16z" /><path className="pd-basics-ink" d="M19.5 6.5v3M22 7v.6M22 8.6v.6M24.5 6.5v3M26.6 6.5v3" /></>,
  text: <><path className="pd-basics-accent" d="M3 4h9v3H3z" /><path className="pd-basics-panel" d="M3 7h13v7H3z" /><path className="pd-basics-ink" d="M5 9.4h9M5 11.8h6" /></>,
  score: <><path className="pd-basics-panel" d="M3 2.5h8v4H3zM17 2.5h8v4h-8z" /><path className="pd-basics-accent" d="M11 2.5h6v4h-6z" /></>,
  corner: <><path className="pd-basics-panel" d="M17 2.5h8v3h-8z" /><path className="pd-basics-accent" d="M25 2.5h4v3h-4z" /></>,
  start: <><rect className="pd-basics-accent" width="32" height="18" rx="2" /><path className="pd-basics-panel" d="M3 6h15v2.5H3zM0 11.5h16V18H2a2 2 0 0 1-2-2z" /><path className="pd-basics-ink" d="M4 13v3.5M7 13.6v.6M7 15.4v.6M10 13v3.5M12.5 13v3.5" /></>,
  names: <><path className="pd-basics-accent" d="M3 9.5h10V13H3zM19 9.5h10V13H19z" /><path className="pd-basics-panel" d="M3 13h7v2.5H3zM22 13h7v2.5h-7z" /></>,
  topic: <><path className="pd-basics-panel" d="M3 7.5h7V10H3z" /><path className="pd-basics-accent" d="M3 10h20v5.5H3z" /></>,
  list: <><path className="pd-basics-accent" d="M17 2.5h7v3h-7z" /><path className="pd-basics-panel" d="M17 5.5h12v10H17z" /><path className="pd-basics-ink" d="M19 8h8M19 10.5h8M19 13h8" /></>,
  end: <><rect className="pd-basics-accent" width="32" height="18" rx="2" /><path className="pd-basics-panel" d="M3 4.5h12V7H3zM3 8h15v2.5H3zM0 13h19v5H2a2 2 0 0 1-2-2z" /></>,
  ticker: <><path className="pd-basics-accent" d="M0 13.5h8V17H2a2 2 0 0 1-2-2z" /><path className="pd-basics-panel" d="M8 13.5h24V15a2 2 0 0 1-2 2H8z" /><path className="pd-basics-ink" d="M10.5 15.2h7M20 15.2h8.5" /></>,
};

/** BASICS at the top of + Add: a press puts the graphic and a cue in the rundown. */
export default function BasicsTiles({ disabled, waiting, onPick }: {
  disabled: boolean;
  /** The tiles whose graphic is still on its way. */
  waiting: readonly string[];
  onPick: (tile: BasicsTile) => void;
}) {
  const [more, setMore] = useState(false);
  const firstMore = useRef<HTMLButtonElement>(null);
  // The button that was pressed is gone, so the keyboard goes on from the first of the new ones.
  useEffect(() => {
    if (more) firstMore.current?.focus();
  }, [more]);
  const openMore = () => {
    setMore(true);
    // Not called off with the menu: once asked for, they are kept for a press without a connection.
    keepBasics(true);
  };
  const tiles = BASICS.filter((tile) => more || !tile.more);
  const first = BASICS.find((tile) => tile.more);
  return (
    <div className="pd-basics" role="group" aria-label="Basics">
      {tiles.map((tile) => (
        <button ref={tile === first ? firstMore : undefined} key={tile.id} role="menuitem" disabled={disabled || waiting.includes(tile.id)} data-testid={`basics-${tile.id}`} onClick={() => onPick(tile)}>
          <svg viewBox="0 0 32 18" aria-hidden="true"><rect className="pd-basics-picture" width="32" height="18" rx="2" />{ART[tile.id]}</svg>
          {tile.name}
        </button>
      ))}
      {!more && <button role="menuitem" data-testid="basics-more" onClick={openMore}>More basics…</button>}
    </div>
  );
}
