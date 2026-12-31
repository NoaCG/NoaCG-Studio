import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { bridgeWindowAt, bridgeWindowNeeded, mayNeedBridgeWindow, watchBridgeWindow, type OpenedWindow } from '../control/bridgeWindow';

/** Why a press gave no window, and what helps. */
export const windowRefusal = (opened: Exclude<OpenedWindow, 'ready'>): string => (opened === 'blocked'
  ? `Safari blocked the small window. Allow pop-ups for ${window.location.host} in Safari's settings, Websites, then try again.`
  : 'NoaCG Bridge did not answer in its small window. Start the current NoaCG Bridge on this computer, then try again.');

/**
 * THE BUTTON THAT OPENS SAFARI'S WAY TO NOACG BRIDGE (issue #5250, ../control/bridgeWindow.ts), where the
 * page needs that window and has none. Every other browser, and a page with the window open, shows nothing.
 */
export default function BridgeWindow({ address, className }: { address: string; className: string }) {
  const state = useSyncExternalStore(
    useCallback((changed) => watchBridgeWindow(address, changed), [address]),
    () => (mayNeedBridgeWindow(address) ? bridgeWindowAt(address).state() : 'ready'),
  );
  const [needed, setNeeded] = useState(false);
  const [opened, setOpened] = useState<OpenedWindow | 'opening' | null>(null);
  useEffect(() => {
    let alive = true;
    void bridgeWindowNeeded(address).then((is) => { if (alive) setNeeded(is); });
    return () => { alive = false; };
  }, [address]);
  // One that is being found again after a reload needs no press.
  if (!needed || state === 'ready' || (state === 'connecting' && opened !== 'opening')) return null;
  return (
    <div className={className} role="status" data-testid="bridge-window">
      <span className="status-bad">{opened === 'blocked' || opened === 'silent' ? windowRefusal(opened) : 'Safari needs the small NoaCG Bridge window.'}</span>{' '}
      <button
        type="button"
        className="bridge-copy-btn"
        disabled={opened === 'opening'}
        onClick={() => {
          setOpened('opening');
          void bridgeWindowAt(address).open().then(setOpened);
        }}
        data-testid="bridge-window-open"
      >
        Open window
      </button>
    </div>
  );
}
