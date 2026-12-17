import { useEffect, useRef, useState } from 'react';
import { trackEvent } from '../../../backend/events';
import type { Show } from '../../../model/shows';
import { installPack, parsePack } from '../../../packs/graphicsPack';
import WizardConfirm from '../WizardConfirm';

export const basketball = {
  name: 'Baseline Basketball',
  description: 'OBS scoreboard, lineups, halftime stats and final score.',
  keywords: 'scorebug clock school club starters lower third timeout sponsor player of the game',
};

// This production reuses the same four graphics across 11 cues. Creating one cue per
// design in the kit builder would discard that order, the folders and the live pins.
export default function ReadyProduction({ onInstalled }: { onInstalled: (show: Show) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const download = useRef<AbortController | null>(null);
  useEffect(() => () => download.current?.abort(), []);

  function cancel() {
    // Once saving has started, wait for the importer to finish the write.
    if (busy && !download.current) return;
    download.current?.abort();
    setBusy(false);
    setOpen(false);
  }

  async function create() {
    const request = new AbortController();
    download.current = request;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/packs/baseline-basketball.noacgpack.json', {
        signal: request.signal,
      });
      if (!response.ok) throw new Error('Could not download the kit. Check your connection and try again.');
      const result = parsePack(await response.text());
      if (request.signal.aborted) return;
      download.current = null;
      if (!result.pack) throw new Error(result.error ?? 'Could not read the basketball kit.');
      // First-party graphics remain editable. installPack confirms storage before returning.
      const show = await installPack(result.pack);
      trackEvent('activation', 'pack');
      onInstalled(show);
    } catch (reason) {
      if (request.signal.aborted) return;
      download.current = null;
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  }

  return (
    <div role="listitem">
      <button
        className="wz-kit-card"
        style={{ width: '100%', height: '100%' }}
        onClick={() => { setError(''); setOpen(true); }}
      >
        <img className="wz-kit-thumb wz-kit-cover" width="136" loading="lazy"
          src="/packs/baseline-basketball.webp" alt="" />
        <span className="wz-kit-card-text">
          <strong>{basketball.name}</strong>
          <span className="hint">{basketball.description}</span>
          <span className="wz-kit-count mono">Ready to run · 11 cues</span>
        </span>
      </button>
      {open && (
        <WizardConfirm
          title={basketball.name}
          testid="create-basketball"
          confirmLabel={busy ? 'Creating…' : 'Create production'}
          confirmDisabled={busy}
          onConfirm={() => void create()}
          cancelLabel="Back"
          onCancel={cancel}
        >
          <p>Create a new production with four editable graphics and 11 cues in game order.</p>
          <p>Opens in the original Baseline style at 1920 × 1080, 30 fps. Replace the sample teams and scores before going live.</p>
          {error && <p role="alert">{error}</p>}
        </WizardConfirm>
      )}
    </div>
  );
}
