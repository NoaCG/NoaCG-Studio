import { useCallback, useEffect, useRef, useState } from 'react';
import { keyerLabel, setupOf, type AtemSetup } from '../control/atemKey';
import { bridgePaired, connectAtem, loadPlayoutSettings, savePlayoutSettings, vmixPairing, type AtemConnection, type PlayoutSettings } from '../control/playoutLink';

/** The studio's ATEM (docs/work-specs/bridge-atem-key): its address, and which downstream key carries
 *  NoaCG. Kept app-wide in this browser. Nothing shows for a Bridge without the ATEM adapter, unless a
 *  mixer is already saved: then it can still be removed. Everything here only reads the mixer. */
export default function AtemSettings({ settings, revision }: { settings: PlayoutSettings; revision: number }) {
  if (!bridgePaired(settings)) return null;
  return <AtemForPairing key={JSON.stringify([revision, vmixPairing(settings)])} />;
}

function AtemForPairing() {
  const [saved, setSaved] = useState(() => loadPlayoutSettings().atem);
  const [address, setAddress] = useState(saved?.host ?? '');
  const [connection, setConnection] = useState<AtemConnection>();
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const save = useCallback((atem: AtemSetup | undefined) => {
    savePlayoutSettings({ atem });
    setSaved(atem);
  }, []);
  const ask = useCallback(async (host: string | undefined, keep: boolean) => {
    const asked = loadPlayoutSettings();
    const current = ++request.current;
    setBusy(true);
    try {
      const reply = await connectAtem(asked, host);
      // A reply for a pairing changed meanwhile, or overtaken by a newer press, is dropped.
      if (request.current !== current || vmixPairing(asked) !== vmixPairing(loadPlayoutSettings())) return;
      setConnection(reply);
      // Another address is another mixer: its key is chosen again.
      if (keep && host && reply.info && loadPlayoutSettings().atem?.host !== host) save({ host });
    } finally {
      if (request.current === current) setBusy(false);
    }
  }, [save]);
  useEffect(() => {
    void ask(loadPlayoutSettings().atem?.host, false);
    return () => { request.current += 1; };
  }, [ask]);
  if (!connection || (!connection.supported && !saved)) return null;
  const { info, result } = connection;
  const typed = address.trim();
  const chosen = saved?.dsk;
  const now = chosen && info?.keyers.find(k => k.keyer === chosen.keyer);
  // The saved choice stands only for the mixer and the inputs it was made on.
  const same = !!now && info?.model === chosen.model && now.fill.id === chosen.fill && now.key.id === chosen.key;
  return (
    <section aria-label="ATEM" data-testid="settings-atem">
      <p className="dlg-caption">ATEM</p>
      {(result || !connection.supported) && (
        <p className={info ? 'status-ok' : 'status-bad'} data-testid="settings-atem-connection">
          {info ? info.model : result?.detail ?? 'This NoaCG Bridge was started without the ATEM.'}
        </p>
      )}
      <div className="dlg-rows">
        <label className="dlg-row">
          <span>Address</span>
          <input value={address} placeholder="192.168.10.240" spellCheck={false} onChange={event => setAddress(event.target.value)} data-testid="settings-atem-address" />
        </label>
        {info && saved && (
          <label className="dlg-row">
            <span>Graphics key</span>
            <select
              value={same ? chosen.keyer : ''}
              onChange={event => {
                const picked = info.keyers.find(k => k.keyer === Number(event.target.value));
                if (picked) save(setupOf(saved.host, info, picked));
              }}
              data-testid="settings-atem-key"
            >
              <option value="" disabled>Choose…</option>
              {info.keyers.map(k => <option key={k.keyer} value={k.keyer}>{keyerLabel(k)}</option>)}
            </select>
          </label>
        )}
      </div>
      <div className="playout-actions">
        <button type="button" disabled={busy || !typed} onClick={() => void ask(typed, true)} data-testid="settings-atem-connect">
          {busy ? 'Connecting…' : 'Connect'}
        </button>
        {saved && (
          <button
            type="button"
            onClick={() => {
              save(undefined);
              setAddress('');
              void ask(undefined, false);
            }}
            data-testid="settings-atem-remove"
          >
            Remove
          </button>
        )}
      </div>
    </section>
  );
}
