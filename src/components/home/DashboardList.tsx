import { useEffect, useMemo, useRef, useState } from 'react';
import type { DashboardButton } from '../../model/dashboardPages';
import type { ListRow, ListState } from '../../control/listButton';
import type { QuickPresses } from '../../control/quickPress';
import type { BoardPresses } from './useBoardPresses';
import { ListSend } from './ListKey';

/**
 * THE ROWS OF A LIST, over the rundown's column (docs/work-specs/dashboard-pages/list-rules.md L5). A press of a row
 * chooses it for the list's cues and sends nothing. It stays open, so that the next choice is one press away.
 */
export default function DashboardList({ button, state, rows, live, marks, press, onChoose, onUndo, onClose }: {
  button: DashboardButton;
  state: ListState;
  rows: (find: string) => { rows: ListRow[]; more: number };
  /** What is up reaches an output: only then is it red. */
  live: boolean;
  marks: QuickPresses['marks'];
  /** The board's fingers, for *Update*. */
  press: Pick<BoardPresses, 'onPointerDown' | 'onKeyDown' | 'onClick'>;
  onChoose: (rowId: string) => void;
  onUndo: (() => void) | null;
  onClose: () => void;
}) {
  const [find, setFind] = useState('');
  const shown = rows(find);
  const box = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** A finger's keyboard would cover the list. */
  const touch = useMemo(() => window.matchMedia('(pointer: coarse)').matches, []);
  useEffect(() => {
    if (!touch) box.current?.focus();
    list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [touch]);
  // On the window: a row that was pressed keeps no focus, so that Space goes on being the show's.
  const panel = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const at = document.activeElement;
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      if (!at || at === document.body || panel.current?.contains(at)) close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <aside ref={panel} className="pd-side" aria-label={state.name} data-testid="dashboard-list-rows">
      <header className="pd-side-head">
        <h2>{state.name}{button.option ? ` ${button.option}` : ''}</h2>
        <button type="button" disabled={!onUndo} onClick={() => onUndo?.()} title="Put back what was chosen before" data-testid="dashboard-list-undo">Undo</button>
        <button type="button" onClick={onClose} aria-label="Close" data-testid="dashboard-list-close">✕</button>
      </header>
      <div className="pd-list-top" onPointerDown={press.onPointerDown} onKeyDown={press.onKeyDown} onClick={press.onClick}>
        <ListSend button={button} state={state} marks={marks} />
      </div>
      <input
        ref={box}
        className="pd-side-find"
        type="search"
        value={find}
        placeholder="Find"
        aria-label={`Find in ${state.name}`}
        onChange={(e) => setFind(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && shown.rows[0]) onChoose(shown.rows[0].id); }}
        data-testid="dashboard-list-find"
      />
      <div ref={list} className="pd-side-list pd-list-rows">
        {shown.rows.map((row) => {
          const up = state.air.has(row.id);
          const instead = state.air.get(row.id);
          return (
            <button key={row.id} type="button" className={up && live ? 'is-air' : undefined} aria-pressed={state.chosen.rows.has(row.id)} onClick={(e) => { onChoose(row.id); if (e.detail) e.currentTarget.blur(); }} data-testid="dashboard-list-row">
              <span><bdi>{row.name}</bdi>{row.more && <small>{row.more}</small>}</span>
              {up && <em title={instead}>{live ? 'On air' : 'Up'}{instead && `: ${instead}`}</em>}
            </button>
          );
        })}
        {shown.more > 0 && <p>{shown.more} more. Type to find.</p>}
        {shown.rows.length === 0 && <p>{find ? 'Nothing matches.' : 'No rows.'}</p>}
      </div>
    </aside>
  );
}
