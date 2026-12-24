import { useCallback, useEffect, useState } from 'react';
import { readGraphicShare, shareGraphic, SHARE_NOTE_MAX, unshareGraphic } from '../../backend/graphicShare';
import { useModalGate } from '../spaceKey';
import { useEscapeToClose } from '../teams/useEscapeToClose';

/**
 * SHARE ONE GRAPHIC WITH NOACG (#3436 AC-6): says what is copied, who sees it and for how long before
 * anything is sent, and is also where sharing stops. The state is read when the dialog opens, so the
 * library asks nothing for a graphic nobody is sharing.
 */
export default function ShareWithNoacgDialog({ graphic, onClose }: { graphic: { id: string; name: string }; onClose: () => void }) {
  useModalGate();
  /** undefined while it is being read; null when it is not shared. */
  const [sharedAt, setSharedAt] = useState<string | null | undefined>(undefined);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeToClose(useCallback(() => { if (!busy) onClose(); }, [busy, onClose]));

  const attempt = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    try {
      setSharedAt(await work());
    } catch (e) {
      // An answer lost on the way back may have done its work: show what the server holds.
      const now = await readGraphicShare(graphic.id).catch(() => sharedAt);
      if ((now ?? null) === (sharedAt ?? null)) setError(e instanceof Error ? e.message : String(e));
      else setSharedAt(now);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    let live = true;
    readGraphicShare(graphic.id)
      .then((at) => { if (live) setSharedAt(at); })
      .catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [graphic.id]);

  return (
    <div className="gallery-backdrop" onClick={(e) => { e.stopPropagation(); if (!busy) onClose(); }}>
      <div
        className="wz-modal save-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Share with NoaCG"
        onClick={(e) => e.stopPropagation()}
        data-testid="share-noacg"
      >
        <div className="wz-header">
          <h2>Share with NoaCG</h2>
          <button className="gallery-close" onClick={onClose} disabled={busy} title="Close" autoFocus>✕</button>
        </div>
        <div className="prod-export-body">
          {sharedAt ? (
            <p data-testid="share-noacg-state">
              “{graphic.name}” has been shared since {new Date(sharedAt).toLocaleDateString()}. Stop sharing to delete NoaCG’s copy.
            </p>
          ) : (
            <>
              <p>
                NoaCG gets a copy of “{graphic.name}” with its texts and images. Only people at NoaCG who
                review graphics see it. It is deleted after 12 months, or when you stop sharing or delete the graphic.
              </p>
              <div className="dlg-row">
                <label htmlFor="share-noacg-note">Note</label>
                <textarea
                  id="share-noacg-note"
                  rows={3}
                  value={note}
                  maxLength={SHARE_NOTE_MAX}
                  placeholder="Optional"
                  disabled={busy}
                  onChange={(e) => setNote(e.target.value)}
                  data-testid="share-noacg-note"
                />
              </div>
            </>
          )}
          {error && <p className="status-bad" role="alert" data-testid="share-noacg-error">{error}</p>}
        </div>
        <div className="dlg-foot">
          <button onClick={onClose} disabled={busy}>{sharedAt ? 'Close' : 'Cancel'}</button>
          {sharedAt ? (
            <button key="stop" disabled={busy} onClick={() => void attempt(async () => { await unshareGraphic(graphic.id); return null; })} data-testid="share-noacg-stop">
              {busy ? 'Stopping…' : 'Stop sharing'}
            </button>
          ) : (
            <button key="send" className="primary" disabled={busy || sharedAt === undefined} onClick={() => void attempt(() => shareGraphic(graphic.id, note.trim()))} data-testid="share-noacg-send">
              {busy ? 'Sharing…' : 'Share'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
