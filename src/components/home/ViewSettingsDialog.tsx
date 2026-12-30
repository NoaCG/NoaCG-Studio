import { useRef } from 'react';
import { useModalGate } from '../spaceKey';

/** How the production page looks to the person at it, kept in this browser (model/prefs.ts) and never
 *  in the show. Setup › View settings. */
export default function ViewSettingsDialog({ picture, onPicture, onClose }: { picture: boolean; onPicture: (offer: boolean) => void; onClose: () => void }) {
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
        <label className="dlg-check">
          <input type="checkbox" checked={picture} autoFocus onChange={(event) => onPicture(event.target.checked)} />
          <span className="dlg-check-text"><span className="dlg-check-title">Edit on the graphic</span><span className="dlg-check-desc">A button above a graphic’s boxes opens the graphic to type on</span></span>
        </label>
      </div>
    </div>
  </div>;
}
