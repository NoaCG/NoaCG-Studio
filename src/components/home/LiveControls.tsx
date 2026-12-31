import { useRef, type Dispatch, type SetStateAction } from 'react';
import type { ArrangedControls, ControlButton } from '../../control/controlModel';
import type { CardPlay } from '../../control/pinChips';
import type { FieldDescriptor } from '../../model/fieldModel';
import type { ArrangeEntry, ShowProfile } from '../../model/profile';
import type { actionButtonFor } from './CueActions';
import LiveCard, { type LiveCardFacts } from './LiveCard';
import type { OgrafStepsView } from './OgrafSteps';

/** One graphic's ⚡ actions and ± numbers, worked out by the page, whose verbs every press runs. */
export interface LiveActions {
  events: ControlButton[];
  arranging: boolean;
  stateLabel: string | null;
  selectedLayerLive: boolean;
  /** Where ⟲ Reset snaps the live graphic (controlModel `resetTarget`): its first step, on air. */
  resetTo: Record<string, string> | null;
  snap: (assignments: Record<string, string> | null) => Promise<void>;
  readOnlyProfile: boolean;
  setArrangingFor: Dispatch<SetStateAction<string | null>>;
  selectedGraphic: string;
  renderProfile: ShowProfile | null;
  writeArrange: (graphic: string, entries: Record<string, ArrangeEntry>) => void;
  clearAllArrangements: () => void;
  arranged: ArrangedControls;
  actionButton: ReturnType<typeof actionButtonFor>;
  liveNumberFields: FieldDescriptor[];
  editingIsLive: boolean;
  bumpLive: (fieldKey: string, delta: number) => Promise<unknown>;
  /** An imported OGraf package's steps, when it has any to go to. */
  steps?: OgrafStepsView | null;
}

/** One block of the LIVE region: a graphic's ⚡ actions and ± numbers, its pin, and whether it is
 *  the selected cue's graphic. */
export interface LiveBlockView {
  graphic: string;
  pinned: boolean;
  selected: boolean;
  /** A pinned block's own Out (show-control-surfaces AC-3): takes this graphic off, whatever is selected. */
  out?: { live: boolean; press: () => void };
  actions: LiveActions;
  card: LiveCardFacts;
  /** Its controls onto the dashboard, where the production has one and none of them is there yet. */
  onBoard?: () => void;
  /** The card's own Plays (control/pinChips.ts), and their press. */
  plays?: { list: readonly CardPlay[]; press: (cueId: string) => void };
}

/**
 * THE LIVE REGION (docs/work-specs/pinned-live-controls/spec.md): one card per pinned graphic, in
 * pin order, then the selected cue's graphic (control/liveControls.ts `liveBlocks`). Props only:
 * every card's values and presses are the page's, built for that card's graphic.
 */
export default function LiveControls({ blocks, onPin, readOnly }: { blocks: LiveBlockView[]; onPin: (graphic: string, pinned: boolean) => void; readOnly: boolean }) {
  /** How many times the stack has rendered, published as `data-renders`: typing in PREP must not
   *  render it (e2e/playout-air-contract.spec.ts). */
  const renders = useRef(0);
  renders.current += 1;
  return (
    <div className={`pd-card-stack${blocks.some((b) => b.pinned) ? '' : ' below'}`} data-testid="live-stack" data-renders={renders.current}>
      {blocks.map((b) => (
        <LiveCard key={b.graphic} block={b} card={b.card} pin={{ pinned: b.pinned, disabled: readOnly, toggle: () => onPin(b.graphic, !b.pinned) }} />
      ))}
    </div>
  );
}
