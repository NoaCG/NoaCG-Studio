import { useEffect, useState } from 'react';
import { MOBILE_MAX_WIDTH } from '../useIsMobile';

// A phone-width viewport, or a touch screen with no hover whatever its width: a phone held
// sideways is wider than the phone breakpoint, and it is the same device that gave up on the
// moving preview (#3159). One media query list, so one subscription.
const STILL_QUERY = `(max-width: ${MOBILE_MAX_WIDTH}px), (hover: none) and (pointer: coarse)`;

/** Whether the wizard's preview should be still (WizardPreview's `still`). */
export function useStillPreview(): boolean {
  const [still, setStill] = useState(() => typeof window !== 'undefined' && window.matchMedia(STILL_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(STILL_QUERY);
    const update = () => setStill(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return still;
}
