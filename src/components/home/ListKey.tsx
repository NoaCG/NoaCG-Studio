import { useSyncExternalStore, type CSSProperties } from 'react';
import { pointKey, type DashboardButton, type DashboardColor } from '../../model/dashboardPages';
import { BUTTON_COLORS } from '../../control/buttonPress';
import type { ListState } from '../../control/listButton';
import type { QuickPresses } from '../../control/quickPress';

/** A list's *Update* on the board: what a finger went down on (home/useBoardPresses.ts). */
export const sendOf = (id: string) => `${id}:send`;

/**
 * ONE LIST ON A PAGE OF BUTTONS (docs/work-specs/dashboard-pages/list-rules.md L3): its name and the chosen row,
 * which opens the rows, and *Update*, which sends the choice to its graphics on air. Both parts keep their size.
 */
export default function ListKey({ button, size, state, color, marks, open, onOpen, chosen, onChoose }: {
  button: DashboardButton;
  size: 'S' | 'N' | 'L';
  state: ListState;
  color: DashboardColor | null;
  marks: QuickPresses['marks'];
  /** Its rows are shown now. */
  open: boolean;
  /** At the press's own time. */
  onOpen: (at: number) => void;
  chosen: boolean;
  /** In Arrange a press chooses, and sends nothing. */
  onChoose: (() => void) | null;
}) {
  const className = `pd-key pd-quick pd-list pd-key-${size}${state.gone ? ' is-gone' : ''}${chosen ? ' chosen' : ''}`;
  const style = color && !state.gone ? ({ '--pd-own': BUTTON_COLORS[color] } as CSSProperties) : undefined;
  const whole = [state.name, state.chosen.name, state.chosen.word].filter(Boolean).join(', ');
  const middle = (
    <span className="pd-quick-says">
      <span>{state.name}{button.option ? ` ${button.option}` : ''}</span>
      {state.chosen.name && <b>{state.chosen.name}</b>}
      {state.chosen.word && <i>{state.chosen.word}</i>}
    </span>
  );
  if (onChoose) {
    return (
      <button type="button" className={className} style={style} data-board-button={button.id} aria-pressed={chosen} aria-label={whole} onClick={(e) => { e.stopPropagation(); onChoose(); }} data-testid="dashboard-list">
        {middle}
      </button>
    );
  }
  return (
    <span className={className} style={style} role="group" aria-label={whole} data-testid="dashboard-list">
      <button type="button" className="pd-list-open" data-held-runs="" aria-expanded={open} aria-label={`${whole}. Choose`} title={whole} onClick={(e) => onOpen(e.timeStamp)} data-testid="dashboard-list-open">{middle}</button>
      <ListSend button={button} state={state} marks={marks} />
    </span>
  );
}

/** *Update*, on the button and at the top of its rows: one control, so both show the same mark. */
export function ListSend({ button, state, marks }: { button: DashboardButton; state: ListState; marks: QuickPresses['marks'] }) {
  const key = pointKey(button);
  const mark = useSyncExternalStore(marks.subscribe, () => marks.get()[key]);
  const says = mark?.state === 'sending' ? '…' : mark?.asks ? 'Press again' : mark?.state === 'said' ? 'Not sent' : mark?.state === 'unknown' ? 'No answer' : null;
  const count = state.count === null ? '–' : state.waits.length;
  const word = state.one ? 'Update' : 'Update all';
  return (
    <button
      type="button"
      className={`pd-list-send${state.refused ? ' refused' : ''}${mark?.asks ? ' asks' : ''}`}
      data-board-button={sendOf(button.id)}
      data-mark={mark?.state}
      aria-label={`${state.name}: ${word}, ${state.count === null ? 'cannot see what is on air' : `${state.count} waiting`}${says ? `, ${says}` : ''}`}
      title={mark?.note ?? state.refused ?? word}
      data-testid="dashboard-list-update"
    >
      <span>{word}</span>
      <b>{says ?? count}</b>
    </button>
  );
}
