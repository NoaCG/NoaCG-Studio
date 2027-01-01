import { useRef, useState } from 'react';
import { durableStoreHealth } from '../model/durableStore';
import { useNoticeHeight } from './useNoticeHeight';

/** Safari, and every browser on an iPhone or iPad: a page kept for the Back button can hold the
 *  database until the browser is quit (#5377). Chromium names its frozen version, 537.36. */
const HELD_BY_ANOTHER_PAGE = /AppleWebKit\/(?!537\.36)/.test(navigator.userAgent);

/**
 * The boot-health notice for a browser where the durable store could not run on IndexedDB
 * (model/durableStore.ts). Degrading was always silent; on locked-down machines (enterprise
 * site-data policies - the class of network a broadcaster demo failed on) that silence read as
 * "my work vanished". Two honest messages, one per failure shape:
 *
 *  - 'timeout' (a wedged backend): saved documents EXIST in IndexedDB and could not be
 *    loaded, and this session's work lands in localStorage a healthy boot will ignore -
 *    so the user must export anything they want to keep.
 *  - everything else: the browser never offered IndexedDB, so localStorage IS the store,
 *    ceiling and all - saves work until a big graphic does not fit.
 *
 * And one for a database that works but holds a record that does not read (model/recordStore.ts).
 *
 * Health is fixed at boot (the hydration latch), so one read at first render is exact -
 * no subscription needed. Dismissal is session state; the condition returns next load.
 */
export default function StorageHealthNotice() {
  const [dismissed, setDismissed] = useState(false);
  const { degraded, unreadable } = durableStoreHealth();
  const visible = (!!degraded || !!unreadable) && !dismissed;
  const notice = useRef<HTMLElement>(null);
  useNoticeHeight(notice, '--storage-notice-height', 28, visible);
  if (!visible) return null;
  const wedged = degraded === 'timeout';
  return (
    <aside
      ref={notice}
      className="storage-health-notice"
      role="status"
      aria-label="Browser storage warning"
      data-testid="storage-health-notice"
      data-reason={degraded ?? 'unreadable'}
    >
      <div>
        <strong>{!degraded ? 'Some saved work could not be read' : wedged ? 'Saved work could not be loaded' : 'Browser storage is limited here'}</strong>
        <p>
          {!degraded
            ? `${unreadable === 1 ? 'One saved item is' : `${unreadable} saved items are`} not shown. Nothing was deleted, and everything else works as usual.`
            : wedged
            ? `Browser storage did not respond, so saved graphics are not shown - they are untouched, not lost. Anything you make now may not be here after a reload: export what you want to keep.${HELD_BY_ANOTHER_PAGE ? ' Then quit this browser and open it again (on iPhone or iPad, swipe it away first).' : ''}`
            : 'This browser blocks its main storage, so saving falls back to a small reserve (about 5 MB). Large graphics may not fit - export what you want to keep.'}
        </p>
        <a href="/app?diag=1" target="_blank" rel="noreferrer">
          Run the connection check
        </a>
      </div>
      <div className="storage-health-notice-actions">
        <button onClick={() => setDismissed(true)}>Dismiss</button>
      </div>
    </aside>
  );
}
