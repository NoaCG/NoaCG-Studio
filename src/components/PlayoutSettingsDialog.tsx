import { useRef } from 'react';
import PlayoutSettingsPanel, { usePlayoutPairing, VmixSettings } from './PlayoutSettingsPanel';
import OgrafSettings from './OgrafSettings';
import type { Show } from '../model/shows';
import { bridgePaired, type PlayoutResult } from '../control/playoutLink';
import { useModalGate } from './spaceKey';
import ObsScenesSettings from './home/ObsScenesSettings';
import type { CopyKind } from './home/useProductionPublish';

/** The setup of the playout systems switched on for this production: CasparCG, vMix, an
 *  OGraf server, OBS scenes.
 *  Offered only while one is on; the rundown's colours live on the rundown itself (#2302). The
 *  browser source and the switches live in the Playout panel, so nothing here repeats them. */
export default function PlayoutSettingsDialog({
  onClose, show, casparOn, vmixOn, ografShown, ografHeld, outputUrl, canPutOutputOnAir, onOutputOnAir, obsScenes,
}: {
  onClose: () => void;
  show: Show;
  casparOn: boolean;
  vmixOn: boolean;
  /** An OGraf server is set up, or the rundown has a cue for one. */
  ografShown: boolean;
  /** Why this production keeps the server where it is now, or null. */
  ografHeld: () => string | null;
  canPutOutputOnAir: () => boolean;
  outputUrl: string | null;
  onOutputOnAir?: (result: PlayoutResult, target: string) => void;
  /** The OBS scenes section (obs-scenes OS3 M7), while the production's switch is on. */
  obsScenes?: { outputUrl: string | null; wholeUrl: string | null; copied: string | null; onCopy: (kind: CopyKind, text: string) => void; onTemplate: () => void } | null;
}) {
  useModalGate();
  const pressedOnBackdrop = useRef(false);
  const vmixScope = usePlayoutPairing();
  const needsPairing = (vmixOn || ografShown) && !bridgePaired(vmixScope.settings);
  return <div className="gallery-backdrop"
    onMouseDown={event => { pressedOnBackdrop.current = event.target === event.currentTarget; }}
    onClick={event => {
      if (event.target === event.currentTarget && pressedOnBackdrop.current) onClose();
      pressedOnBackdrop.current = false;
    }}>
    <div className="wz-modal settings-modal playout-settings-modal" role="dialog" aria-modal="true"
      aria-label="Playout settings" data-testid="playout-settings"
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="wz-header">
        <h2>Playout settings</h2>
        <button className="gallery-close" onClick={onClose} title="Close" data-testid="playout-settings-close">✕</button>
      </div>
      <div className="settings-content">
        {(casparOn || needsPairing) && <section>
          <p className="dlg-caption">{casparOn ? 'CasparCG through NoaCG Bridge' : 'NoaCG Bridge'}</p>
          <PlayoutSettingsPanel outputUrl={casparOn ? outputUrl : undefined} canPutOutputOnAir={canPutOutputOnAir} onOutputOnAir={onOutputOnAir} ografHeld={ografHeld} />
        </section>}
        {vmixOn && !needsPairing && <VmixSettings {...vmixScope} />}
        {ografShown && !casparOn && !needsPairing && <OgrafSettings {...vmixScope} held={ografHeld} wanted />}
        {show.obsScenes && obsScenes && <ObsScenesSettings show={show} {...obsScenes} />}
      </div>
    </div>
  </div>;
}
