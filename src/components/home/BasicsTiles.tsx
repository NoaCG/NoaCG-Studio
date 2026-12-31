import type { ReactNode } from 'react';
import { BASICS, type BasicsTile } from '../../model/basics';

/** What each graphic looks like on the picture: where it stands, its colour plate and its light one. */
const ART: Record<string, ReactNode> = {
  name: <><path className="pd-basics-accent" d="M3 9h13v4H3z" /><path className="pd-basics-panel" d="M3 13h18v2.5H3z" /></>,
  countdown: <><path className="pd-basics-accent" d="M20 2h9v3h-9z" /><path className="pd-basics-panel" d="M16 5h13v6H16z" /><path className="pd-basics-ink" d="M20 6.5v3M22.5 7v.6M22.5 8.6v.6M25 6.5v3" /></>,
};

/** BASICS at the top of + Add: a press puts the graphic and a cue in the rundown. */
export default function BasicsTiles({ disabled, waiting, onPick }: {
  disabled: boolean;
  /** The tiles whose graphic is still on its way. */
  waiting: readonly string[];
  onPick: (tile: BasicsTile) => void;
}) {
  return (
    <div className="pd-basics" role="group" aria-label="Basics">
      {BASICS.map((tile) => (
        <button key={tile.id} role="menuitem" disabled={disabled || waiting.includes(tile.id)} data-testid={`basics-${tile.id}`} onClick={() => onPick(tile)}>
          <svg viewBox="0 0 32 18" aria-hidden="true"><rect className="pd-basics-picture" width="32" height="18" rx="2" />{ART[tile.id]}</svg>
          {tile.name}
        </button>
      ))}
    </div>
  );
}
