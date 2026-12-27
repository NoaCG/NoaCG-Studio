import { useRef } from 'react';
import type { PictureMode } from '../../model/prefs';
import { useModalGate } from '../spaceKey';

const CHOICES: { mode: PictureMode; name: string; when?: string }[] = [
  { mode: 'auto', name: 'Auto', when: 'For graphics with five fields or more, or a table' },
  { mode: 'on', name: 'On' },
  { mode: 'off', name: 'Off' },
];

/** How the production page looks to the person at it, kept in this browser (model/prefs.ts) and never
 *  in the show. Setup › View settings. */
export default function ViewSettingsDialog({ picture, onPicture, onClose }: { picture: PictureMode; onPicture: (mode: PictureMode) => void; onClose: () => void }) {
  useModalGate();
  const pressedOnBackdrop = useRef(false);
  return <div className="gallery-backdrop"
    onMouseDown={(event) => { pressedOnBackdrop.current = event.target === event.currentTarget; }}
    onClick={(event) => {
      if (event.target === event.currentTarget && pressedOnBackdrop.current) onClose();
      pressedOnBackdrop.current = false;
    }}>
    <div className="wz-modal settings-modal playout-settings-modal" role="dialog" aria-modal="true" aria-label="View settings" data-testid="view-settings"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="wz-header">
        <h2>View settings</h2>
        <button className="gallery-close" onClick={onClose} title="Close" data-testid="view-settings-close">✕</button>
      </div>
      <div className="settings-content">
        <section role="radiogroup" aria-label="Picture of the graphic, to type on">
          <p className="dlg-caption">Picture of the graphic, to type on</p>
          {CHOICES.map(({ mode, name, when }) => (
            <label key={mode} className="dlg-check">
              <input type="radio" name="view-picture" checked={picture === mode} autoFocus={picture === mode} onChange={() => onPicture(mode)} />
              <span className="dlg-check-text"><span className="dlg-check-title">{name}</span>{when && <span className="dlg-check-desc">{when}</span>}</span>
            </label>
          ))}
        </section>
      </div>
    </div>
  </div>;
}
