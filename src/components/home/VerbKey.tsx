import { useSyncExternalStore, type CSSProperties } from 'react';
import type { BoardVerbState } from '../../control/boardVerbs';
import { BUTTON_COLORS } from '../../control/buttonPress';
import type { QuickPresses } from '../../control/quickPress';
import type { DashboardButton, DashboardColor } from '../../model/dashboardPages';

/** The word of a press that is out, or came to nothing. */
const WORDS = { sending: 'Sending', unknown: 'No reply', said: 'Not sent' } as const;

/**
 * TAKE, OUT OR ANOTHER VERB ON A PAGE OF BUTTONS (docs/work-specs/dashboard-pages/preview-rules.md V), with what it is
 * about under it. It is never disabled: a press that can do nothing says why. It reads its own mark, as a quick button does.
 */
export default function VerbKey({ button, size, state, takes, asks, color, marks, chosen, onChoose }: {
  button: DashboardButton;
  size: 'S' | 'N' | 'L';
  state: BoardVerbState;
  /** The cue that a press takes. */
  takes: string | null;
  /** That cue asks first: it is held for a second. */
  asks: boolean;
  color: DashboardColor | null;
  marks: QuickPresses['marks'];
  chosen: boolean;
  /** In Arrange a press chooses, and sends nothing. */
  onChoose: (() => void) | null;
}) {
  const kept = useSyncExternalStore(marks.subscribe, () => marks.get()[`verb ${button.target}`]);
  const mark = kept && !onChoose && kept.about === state.about ? kept : null;
  const { text, name } = state;
  const refused = !onChoose && !!state.refused;
  const word = mark ? WORDS[mark.state] : name;
  return (
    <button
      type="button"
      className={`pd-key pd-key-${size} pd-verb-key is-${button.target}${chosen ? ' chosen' : ''}${mark?.state === 'said' ? ' said' : ''}${refused ? ' refused' : ''}`}
      style={color ? ({ '--pd-own': BUTTON_COLORS[color] } as CSSProperties) : undefined}
      data-board-button={button.id}
      data-verb={button.target}
      data-takes={takes ?? undefined}
      data-mark={mark?.state}
      data-testid="dashboard-verb"
      aria-pressed={onChoose ? chosen : undefined}
      aria-label={[`${asks ? 'Hold: ' : ''}${text}`, name, mark && word].filter(Boolean).join(', ')}
      title={mark?.note ?? state.refused ?? undefined}
      onClick={onChoose ? (e) => { e.stopPropagation(); onChoose(); } : undefined}
    >
      <span>{text}</span>
      {word && <i>{word}</i>}
    </button>
  );
}
