import { useEffect, useState } from 'react';
import { useIsMobile } from '../useIsMobile';

// A touch screen with no hover is a phone or a tablet whatever its width: a phone held sideways
// is wider than the phone breakpoint, and it is the same device that gave up on the moving
// preview (#3159).
const TOUCH_ONLY = '(hover: none) and (pointer: coarse)';

/** Whether the wizard's preview should be still (WizardPreview's `still`): a phone-width
 *  viewport, or any touch-only device. */
export function useStillPreview(): boolean {
  const narrow = useIsMobile();
  const [touchOnly, setTouchOnly] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.(TOUCH_ONLY).matches,
  );
  useEffect(() => {
    const mq = window.matchMedia?.(TOUCH_ONLY);
    if (!mq) return;
    const update = () => setTouchOnly(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return narrow || touchOnly;
}
