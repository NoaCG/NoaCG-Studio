import { useEffect } from 'react';
import { useRouter } from '../../app/router';
import { settleWork } from '../../app/settleWork';

/** Between the studio and draw on a picture (app/drawHash.ts): the route has changed, so any question about
 *  unsaved work is answered, and the page loads anew once the work is on disk. Work that could not be saved
 *  keeps this page, and lands on Home, where the failed save is announced. */
export default function OtherPageLoad() {
  useEffect(() => {
    let left = false;
    void settleWork().catch(() => false).then((saved) => {
      if (left) return;
      if (saved) window.location.reload();
      else useRouter.getState().replace({ view: 'home', section: null });
    });
    return () => { left = true; };
  }, []);
  return null;
}
