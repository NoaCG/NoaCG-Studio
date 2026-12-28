import { said } from '../../control/practiceWords';
import type { PinChip, PinState } from '../../control/pinChips';

/**
 * THE PIN STRIP (docs/work-specs/show-control-surfaces/spec.md AC-1, AC-2): one compact chip per
 * pinned cue or folder, in pin order, each with its own Play and Out. Props only: which presses a
 * chip offers is control/pinChips.ts, and what a press does is the page's (the rundown's own paths),
 * so no chip ever moves the selection or touches the cue being prepared. With nothing pinned the
 * page draws no strip at all (D4).
 */
export default function PinStrip({
  chips,
  onPlay,
  onOut,
  onUnpin,
  stateOf,
  warnings,
}: {
  chips: readonly PinChip[];
  onPlay: (chip: PinChip) => void;
  onOut: (chip: PinChip) => void;
  /** Only a gone chip offers it here: a live target is unpinned from its own row's menu. */
  onUnpin: (chip: PinChip) => void;
  /** Given, a chip says its state in words where the dot was (#4685, on trial). */
  stateOf?: (chip: PinChip) => PinState | null;
  /** What a cue would go on air without (#4831), by the cue's id. Its Play stays offered. */
  warnings: Readonly<Record<string, string>>;
}) {
  if (chips.length === 0) return null;
  return (
    <div className="pd-pin-strip" data-testid="pin-strip">
      {chips.map((c) => {
        const state = stateOf?.(c);
        return (
        <div
          key={`${c.kind}:${c.id}`}
          className={`pd-pin-chip${c.live ? ' live' : ''}${c.gone ? ' gone' : ''}${state ? ` is-${state.kind}` : ''}`}
          data-testid="pin-chip"
          data-kind={c.kind}
          data-id={c.id}
          data-live={c.live || undefined}
          title={c.gone ?? undefined}
        >
          {stateOf ? (
            state && (
              <span className="pd-pin-state" role="img" aria-label={said(state.words)} title={said(state.words)} data-testid="pin-state">
                {said(state.short)}
              </span>
            )
          ) : (
            <span className="pd-pin-dot" role="img" aria-label={c.live ? said('On air') : 'Off air'} />
          )}
          <span className="pd-pin-name">{c.name}</span>
          {c.kind === 'cue' && warnings[c.id] && (
            <span className="status-warn" role="img" aria-label={warnings[c.id]} title={warnings[c.id]} data-testid="pin-empty">
              ⚠
            </span>
          )}
          {c.gone ? (
            <>
              {/* Greyed, never redirected (D3): Play is drawn and sends nothing. */}
              <button type="button" className="pd-pin-play" disabled data-testid="pin-play">
                Play
              </button>
              <button type="button" className="pd-pin-unpin" onClick={() => onUnpin(c)} aria-label={`Unpin ${c.kind}`} title={`Unpin ${c.kind}`} data-testid="pin-unpin">
                ✕
              </button>
            </>
          ) : (
            <>
              {c.play && (
                <button type="button" className="pd-pin-play" disabled={!!c.refused} title={c.refused ? said(c.refused, [c.name]) : undefined} onClick={() => onPlay(c)} data-testid="pin-play" data-sends-first>
                  Play
                </button>
              )}
              {c.out && (
                <button type="button" className="pd-pin-out" disabled={!c.outReady} onClick={() => onOut(c)} data-testid="pin-out" data-sends-first>
                  Out
                </button>
              )}
            </>
          )}
        </div>
        );
      })}
    </div>
  );
}
