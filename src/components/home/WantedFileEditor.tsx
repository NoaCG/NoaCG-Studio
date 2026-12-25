// THE EDITOR OF A CUE THAT WAITS FOR ITS FILE (docs/work-specs/agent-whole-show/spec.md C1, C2): a delivered
// show names the clip or sound it needs, and a person chooses which file of the playout server that is.
// The choice makes it an ordinary cue, and ./ServerCueEditor.tsx takes over.

import { readWanted } from '../../model/controlCue';
import { updateShowCueChecked, type Show, type ShowCue } from '../../model/shows';
import { useDeferredEdits } from './useDeferredEdits';

interface Props {
  show: Show;
  cue: ShowCue;
  cueNo: number;
  /** A playout server is set up whose files can be listed. */
  canChoose: boolean;
  /** Absent in a practice page, whose pretend server has only the files the show names. */
  onChoose?: () => void;
  /** The page's undoable rundown write (useRundownAuthoring `writeRundown`). */
  writeRundown: (write: () => { shows: Show[]; error: string | null }, label: string, failed?: string) => Promise<boolean>;
}

export default function WantedFileEditor({ show, cue, cueNo, canChoose, onChoose, writeRundown }: Props) {
  const edits = useDeferredEdits((_key, text) =>
    void writeRundown(() => updateShowCueChecked(show.id, cue.id, { label: text.trim() || cue.label }), 'Rename cue', 'The cue name was not saved'));
  const wanted = readWanted(cue.control);
  if (!wanted) return null;
  return (
    <div className="pd-editor" data-testid="wanted-file-editor">
      <div className="pd-editor-head">
        <span className="pd-editor-kicker">{wanted.file === 'sound' ? 'Audio' : 'Video'}{cueNo > 0 ? ` · ${cueNo}` : ''}</span>
        <input
          className="pd-cue-title"
          value={edits.text('label', cue.label)}
          onChange={(e) => edits.type('label', e.target.value)}
          onBlur={edits.flush}
          aria-label="Cue name"
          data-testid="cue-label"
        />
      </div>
      <p className="pd-unsent-note">Wanted: {wanted.name}</p>
      {onChoose && <div className="pd-osc-tests">
        <button type="button" data-testid="wanted-file-choose" disabled={!canChoose} onClick={() => { edits.flush(); onChoose(); }}>
          Choose file…
        </button>
        {!canChoose && <span className="hint">Connect CasparCG or vMix in the Playout panel first.</span>}
      </div>}
    </div>
  );
}
