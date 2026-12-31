import { useEffect, useState } from 'react';
import { bridgeUpdate, loadPlayoutSettings, playoutPairingRevision } from '../control/playoutLink';
import type { BridgeUpdateWire, BridgeUpdateRequest } from '../control/playoutProtocol';
import { DOWNLOADS_BRIDGE_URL } from '../downloads/links';

/** How often the line is read again: while the new version comes, and otherwise. */
const COMING_MS = 1000;
const IDLE_MS = 20_000;

/**
 * A NEWER NOACG BRIDGE (issue #5168). The Bridge gets it at a press, or by itself when the switch is on, and uses it
 * from its next start on: one that runs never changes. Nothing is shown for a Bridge that cannot do that.
 * `quiet`: only a newer version, as after pairing. The switch stands in the settings.
 */
export default function BridgeUpdate({ quiet = false }: { quiet?: boolean }) {
  const [update, setUpdate] = useState<BridgeUpdateWire | null>(null);
  const revision = playoutPairingRevision();
  const coming = update?.step === 'fetching';
  useEffect(() => {
    let alive = true;
    const read = () => void bridgeUpdate(loadPlayoutSettings()).then((now) => { if (alive) setUpdate(now); });
    read();
    const timer = setInterval(read, coming ? COMING_MS : IDLE_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [coming, revision]);
  if (!update || (quiet && !update.newer && !update.withdrawn)) return null;
  const say = (request: BridgeUpdateRequest) => void bridgeUpdate(loadPlayoutSettings(), request).then((now) => { if (now) setUpdate(now); });
  const { newer, step, withdrawn, version, opened } = update;
  return (
    <div className="bridge-copy">
      {(newer || withdrawn) && (
        <p className={withdrawn ? 'status-bad' : 'hint'} role="status" data-testid="bridge-update" data-step={step}>
          {withdrawn && `NoaCG Bridge ${version} was withdrawn because of a fault. `}
          {withdrawn && !newer && opened !== version && 'Start NoaCG Bridge again to use the version before it.'}
          {newer && step === 'fetching' && `Getting NoaCG Bridge ${newer}… ${update.percent ?? 0} %`}
          {newer && step === 'ready' && `NoaCG Bridge ${newer} is ready. It is used the next time you start NoaCG Bridge.`}
          {newer && (step === 'offered' || step === 'link') && `NoaCG Bridge ${newer} is out. `}
          {newer && step === 'offered' && (
            <button type="button" className="bridge-copy-btn" onClick={() => say({ do: 'get' })} data-testid="bridge-update-get">
              Update
            </button>
          )}
          {(newer ? step === 'link' : opened === version) && (
            <a href={DOWNLOADS_BRIDGE_URL} target="_blank" rel="noopener">
              Download
            </a>
          )}
          {newer && (
            <>
              {' '}
              <a href="/changelog#bridge" target="_blank" rel="noopener">
                What’s new
              </a>
            </>
          )}
        </p>
      )}
      {!quiet && (
        <label className="dlg-check" title="A version is taken once it has been public for three days, and used from the next start on.">
          <input type="checkbox" checked={update.auto} onChange={(e) => say({ do: 'auto', on: e.target.checked })} data-testid="bridge-update-auto" /> Update NoaCG Bridge automatically
        </label>
      )}
    </div>
  );
}
