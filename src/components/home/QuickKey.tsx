import { useSyncExternalStore, type CSSProperties } from 'react';
import type { DashboardButton, DashboardColor } from '../../model/dashboardPages';
import { BUTTON_COLORS } from '../../control/buttonPress';
import { cardWords } from '../../control/cardWords';
import { quickWords, type QuickState } from '../../control/quickButton';
import type { QuickMark, QuickPresses } from '../../control/quickPress';
import { stepOfButton } from '../../control/quickControls';

/** The two halves of a figure on the board: what a finger went down on (home/useBoardPresses.ts). */
export const halfOf = (id: string, half: -1 | 1) => `${id}:${half < 0 ? '-' : '+'}`;

/**
 * ONE CONTROL OF A GRAPHIC ON A PAGE OF BUTTONS (docs/work-specs/dashboard-pages/quick-rules.md Q1 to Q4): a figure
 * between its minus and plus, or one button. It keeps its size whatever it says, and is never disabled: a press
 * that can do nothing says why. In Arrange both are one button to choose.
 *
 * It reads its own mark, so a press redraws this button and not the board.
 */
export default function QuickKey({ button, size, state, mark: at, color, marks, chosen, onChoose }: {
  button: DashboardButton;
  size: 'S' | 'N' | 'L';
  state: QuickState;
  /** Where its marks are, and what a press of it is about now: an older one's mark is not of this. */
  mark: { key: string; about: string | null };
  color: DashboardColor | null;
  marks: QuickPresses['marks'];
  chosen: boolean;
  /** In Arrange a press chooses, and sends nothing. */
  onChoose: (() => void) | null;
}) {
  const kept: QuickMark | undefined = useSyncExternalStore(marks.subscribe, () => marks.get()[at.key]);
  const mark = kept && !onChoose && kept.about === at.about ? kept : null;
  const { figure, name, graphic } = state;
  const { word, value } = quickWords(state, mark?.state ?? null);
  const refused = !onChoose && !!state.refused;
  const why = mark?.note ?? state.refused ?? undefined;
  const { waits } = state;
  const whole = [name || word, graphic].filter(Boolean).join(', ');
  const className = `pd-key pd-quick pd-key-${size} is-${state.kind}${state.on ? ' is-on' : ''}${chosen ? ' chosen' : ''}${mark?.state === 'said' ? ' said' : ''}${refused ? ' refused' : ''}${word === 'Off air' ? ' is-idle' : ''}${waits && (waits.to !== null || waits.unsure) ? ' waits' : ''}`;
  const style = color && state.kind !== 'gone' ? ({ '--pd-own': BUTTON_COLORS[color] } as CSSProperties) : undefined;
  const middle = (
    <span className="pd-quick-says">
      <span>{name || word}</span>
      {figure && (waits?.to != null
        ? <b className={cardWords.figureClass(figure.declared, `${value} → ${waits.to}`)}>{value} <em>→ {waits.to}</em></b>
        : <b className={cardWords.figureClass(figure.declared, value)}>{value}</b>)}
      {waits
        ? <small className="pd-figure-foot">{name && word && <i>{word}</i>}<b className="pd-goes pvw" aria-hidden="true">→ PVW</b></small>
        : name && word && <i>{word}</i>}
    </span>
  );
  if (figure && !onChoose) {
    const by = stepOfButton(button.by);
    const half = (to: -1 | 1) => (
      <button type="button" data-board-button={halfOf(button.id, to)} aria-label={`${whole} ${to < 0 ? '−' : '+'}${by}${waits ? ', Preview' : ''}`} title={why ?? whole} data-testid={to < 0 ? 'dashboard-minus' : 'dashboard-plus'}>
        {to < 0 ? '−' : '+'}{by > 1 ? by : ''}
      </button>
    );
    return (
      <span className={className} style={style} role="group" aria-label={`${whole}, ${value}${waits?.to != null ? `, ${waits.to} waits for Update` : ''}${word ? `, ${word}` : ''}`} title={why ?? whole} data-mark={mark?.state} data-testid="dashboard-figure">
        {half(-1)}
        {middle}
        {half(1)}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={className}
      style={style}
      data-board-button={button.id}
      data-mark={mark?.state}
      data-testid="dashboard-control"
      aria-pressed={onChoose ? chosen : state.on || undefined}
      aria-label={[whole, name && word].filter(Boolean).join(', ')}
      title={why ?? whole}
      onClick={onChoose ? (e) => { e.stopPropagation(); onChoose(); } : undefined}
    >
      {middle}
    </button>
  );
}
