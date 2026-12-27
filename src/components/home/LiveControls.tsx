import { useRef, type ComponentProps } from 'react';
import CueActions from './CueActions';
import type { CardPlay } from '../../control/pinChips';
import LiveCard, { type LiveCardFacts } from './LiveCard';

/** One block of the LIVE region: a graphic's ⚡ actions and ± numbers, its pin, and whether it is
 *  the selected cue's graphic. */
export interface LiveBlockView {
  graphic: string;
  pinned: boolean;
  selected: boolean;
  /** The cue live on its layer, or null off air. */
  cue: string | null;
  /** A pinned block's own Out (show-control-surfaces AC-3): takes this graphic off, whatever is selected. */
  out?: { live: boolean; press: () => void };
  actions: Omit<ComponentProps<typeof CueActions>, 'pin' | 'heading'>;
  /** Drawn as one compact card (home/LiveCard.tsx), on trial. */
  card?: LiveCardFacts;
  /** The card's own Plays (control/pinChips.ts), and their press. */
  plays?: { list: readonly CardPlay[]; press: (cueId: string) => void };
}

/**
 * THE LIVE REGION (docs/work-specs/pinned-live-controls/spec.md): one block per pinned graphic, in
 * pin order, then the selected cue's graphic (control/liveControls.ts `liveBlocks`). Props only:
 * every block's values and presses are the page's, built for that block's graphic. With nothing
 * pinned it is today's one block, unwrapped, with the pin on its head.
 */
export default function LiveControls({ blocks, onPin, readOnly }: { blocks: LiveBlockView[]; onPin: (graphic: string, pinned: boolean) => void; readOnly: boolean }) {
  /** How many times the stack has rendered, published as `data-renders`: typing in PREP must not
   *  render it (e2e/playout-air-contract.spec.ts). */
  const renders = useRef(0);
  renders.current += 1;
  const pin = (b: LiveBlockView) => ({ pinned: b.pinned, disabled: readOnly, toggle: () => onPin(b.graphic, !b.pinned) });
  if (blocks.some((b) => b.card)) {
    return (
      <div className={`pd-card-stack${blocks.some((b) => b.pinned) ? '' : ' below'}`} data-testid="live-stack" data-renders={renders.current}>
        {blocks.map((b) =>
          b.card ? (
            <LiveCard key={b.graphic} block={b} card={b.card} pin={pin(b)} />
          ) : (
            <CueActions key={b.graphic} {...b.actions} pin={pin(b)} heading={{ graphic: b.graphic, cue: b.cue, out: b.out }} />
          ),
        )}
      </div>
    );
  }
  if (!blocks.some((b) => b.pinned)) {
    const only = blocks[0];
    return only ? <CueActions {...only.actions} pin={pin(only)} /> : null;
  }
  return (
    <div className="pd-live-stack" data-testid="live-stack" data-renders={renders.current}>
      {blocks.map((b) => (
        <div
          key={b.graphic}
          className={`pd-live-block${b.selected ? ' selected' : ''}${b.pinned ? ' pinned' : ''}`}
          data-testid="live-block"
          data-graphic={b.graphic}
          data-selected={b.selected || undefined}
        >
          <CueActions {...b.actions} pin={pin(b)} heading={{ graphic: b.graphic, cue: b.cue, out: b.out }} />
        </div>
      ))}
    </div>
  );
}
