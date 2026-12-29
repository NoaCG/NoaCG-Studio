import { useEffect } from 'react';
import { loadedToDraw } from '../../app/drawHash';
import { useRouter } from '../../app/router';
import { settleWork } from '../../store/settleWork';

/** Between the studio and draw on a picture (app/drawHash.ts): the route has changed, so any question about
 *  unsaved work is answered, and the page loads anew once the work is on disk. Work that could not be saved
 *  keeps this page, and lands on Home, where the failed save is announced. */
export default function OtherPageLoad() {
  useEffect(() => {
    let left = false;
    void settleWork().catch(() => false).then((saved) => {
      if (left) return;
      // Drawing holds no work of the studio, so nothing keeps that page.
      if (saved || loadedToDraw) window.location.reload();
      else useRouter.getState().replace({ view: 'home', section: null });
    });
    return () => { left = true; };
  }, []);
  return null;
}
