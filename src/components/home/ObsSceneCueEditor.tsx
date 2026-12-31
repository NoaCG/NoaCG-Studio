// THE OBS SCENE CUE EDITOR (docs/work-specs/obs-scene-cues/spec.md): the cue's name, the scene, the
// transition and Send test. Props in, writes through model/shows.ts; what a Take sends is decided in
// control/obsSceneSend.ts, never here. The MIDI cue's editor (./MidiCueEditor.tsx) is the model.

import { useEffect, type MutableRefObject } from 'react';
import type { ObsSceneControlV1 } from '../../model/controlCue';
import { setCueControl, updateShowCueChecked, type Show, type ShowCue } from '../../model/shows';
import { obsSceneControlOf, type ObsScenesLook } from '../../control/obsSceneSend';
import { useDeferredEdits } from './useDeferredEdits';
import InfoTip from './InfoTip';
import { practised } from '../../model/practicePage';

interface Props {
  show: Show;
  cue: ShowCue;
  cueNo: number;
  /** Why Take would not send now (control/obsSceneSend.ts `obsSceneBlocker`), or null. */
  takeBlocked: string | null;
  /** Unpublished: graphics play on this page only, while OBS changes its scene for real. */
  rehearsing: boolean;
  /** What OBS has (./useObsScenes.ts), and the way to ask again now. */
  look: ObsScenesLook;
  paired: boolean;
  onRefresh: () => void;
  /** Change the scene once (the page's `controlSend`). Absent in a practice page, where a pretend
   *  answer would prove nothing. */
  onSendTest?: (cue: ShowCue) => void;
  /** The page's undoable rundown write (useRundownAuthoring `writeRundown`). */
  writeRundown: (write: () => { shows: Show[]; error: string | null }, label: string, failed?: string) => Promise<boolean>;
  /** Filled by this editor: the cue as it stands on screen, unsaved typing included, and the flush
   *  that saves it, so a hardware Take sends what the operator sees. */
  pendingRef: MutableRefObject<((cueId: string) => { cue: ShowCue; flush: () => void } | null) | null>;
}

const NEW_LABEL = 'OBS scene change';

export default function ObsSceneCueEditor({ show, cue, cueNo, takeBlocked, rehearsing, look, paired, onRefresh, onSendTest, writeRundown, pendingRef }: Props) {
  const control = obsSceneControlOf(cue);
  const edits = useDeferredEdits((_, text) => void writeRundown(() => updateShowCueChecked(show.id, cue.id, { label: text.trim() || NEW_LABEL }), 'Rename cue', 'The cue name was not saved'));
  const onScreen = control ? { ...cue, label: edits.text('label', cue.label).trim() || cue.label } : null;
  const { flush } = edits;
  useEffect(() => {
    pendingRef.current = (cueId) => (onScreen && cueId === onScreen.id ? { cue: onScreen, flush } : null);
  });
  useEffect(() => () => {
    pendingRef.current = null;
  }, [pendingRef]);

  if (!control) return null;

  const found = look && 'found' in look ? look.found : null;
  const write = (change: Partial<Pick<ObsSceneControlV1, 'scene' | 'transition'>>) => void writeRundown(() => {
    let before = '';
    const written = setCueControl<ObsSceneControlV1>(show.id, cue.id, (c) => { before = c.scene; return { ...c, ...change }; }, 'obs-scene');
    // A cue nobody has named takes the scene's name, and follows it when another scene is chosen.
    const label = written.shows.find((s) => s.id === show.id)?.cues?.find((c) => c.id === cue.id)?.label;
    return written.error || !change.scene || (label !== NEW_LABEL && label !== before) ? written : updateShowCueChecked(show.id, cue.id, { label: change.scene });
  }, 'Edit OBS scene change', 'The OBS scene change was not saved');
  const status = !paired ? 'Connect NoaCG Bridge in Playout settings to change scenes in OBS.' : look === null ? 'Reading OBS…' : 'detail' in look ? look.detail : 'OBS ready';
  /** A name the cue holds and OBS does not list stays in the list, and says so once OBS has answered. */
  const missing = (name: string, listed: readonly string[]) => name && !listed.includes(name) && <option value={name}>{name}{found ? ' (not found)' : ''}</option>;

  return (
    <div className="pd-editor" data-testid="obs-scene-cue-editor">
      <div className="pd-editor-head">
        <span className="pd-editor-kicker">OBS scene{cueNo > 0 ? ` · ${cueNo}` : ''}</span>
        <InfoTip label="How an OBS scene change works" testid="obs-scene-help">
          <span className="pd-osc-help">
            <strong>Take</strong> changes the scene on program in OBS, on the computer NoaCG Bridge runs on. Preview does not show it.
            <br /><strong>Transition</strong>: one you have added in OBS. For a stinger, set its file and cut point there first. OBS keeps its own transition for the changes you make in OBS.
            <br />While OBS is still changing scenes, a Take is refused.
          </span>
        </InfoTip>
        <input
          className="pd-cue-title"
          value={edits.text('label', cue.label)}
          onChange={(e) => edits.type('label', e.target.value)}
          onBlur={edits.flush}
          aria-label="Cue name"
          data-testid="cue-label"
        />
        <span className={found ? 'muted pd-editor-fate' : 'pd-editor-fate pd-unsent-note'} data-testid="obs-scene-status">{status}</span>
      </div>
      {rehearsing && practised === null && <p className="hint" data-testid="obs-scene-rehearsal">Graphics play on this page until you publish. An OBS scene change happens in OBS now.</p>}
      {takeBlocked && <p className="pd-unsent-note pd-take-blocked" data-testid="obs-scene-take-blocked">{takeBlocked}</p>}

      <div className="pd-band-fields" data-testid="obs-scene-fields">
        <label className="pd-field">
          <span>Scene</span>
          <span className="pd-midi-port">
            <select value={control.scene} data-testid="obs-scene-scene" onChange={(e) => write({ scene: e.target.value })}>
              {!control.scene && <option value="">Choose a scene</option>}
              {(found?.scenes ?? []).map((name) => <option key={name} value={name}>{name}</option>)}
              {missing(control.scene, found?.scenes ?? [])}
            </select>
            <button type="button" data-testid="obs-scene-refresh" onClick={onRefresh}>Refresh</button>
          </span>
        </label>
        <label className="pd-field">
          <span>Transition</span>
          <select value={control.transition} data-testid="obs-scene-transition" onChange={(e) => write({ transition: e.target.value })}>
            <option value="">As set in OBS</option>
            {(found?.transitions ?? []).map((t) => <option key={t.name} value={t.name}>{t.name}{t.stinger ? ' (stinger)' : ''}</option>)}
            {missing(control.transition, (found?.transitions ?? []).map((t) => t.name))}
          </select>
        </label>
      </div>

      {onSendTest && <div className="pd-osc-tests">
        <button type="button" data-testid="obs-scene-send-test" data-takes={cue.id} disabled={!!takeBlocked} onClick={() => { edits.flush(); onSendTest(cue); }}>
          Send test
        </button>
      </div>}
    </div>
  );
}
