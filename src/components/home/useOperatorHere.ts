// WHETHER THE OPERATOR IS AT A PANEL (docs/work-specs/obs-scene-operations/spec.md AC-3, #3365):
// the pointer is over it, or a control in it has keyboard focus while this window has the focus.
// A list that follows OBS holds still while this is true (control/liveDock.ts `holdOrder`), so a
// cut never moves the button under the pointer or folds away the focused one. A control focused by
// a mouse click does not count: it keeps the focus after the pointer leaves, and the list would then
// hold until the next click elsewhere. The dock uses it; phase 2's multiview can too.

import { useEffect, useState, type RefObject } from 'react';

export function useOperatorHere(ref: RefObject<HTMLElement | null>): boolean {
  const [here, setHere] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let pointer = el.matches(':hover');
    const judge = () => {
      const a = document.activeElement;
      const keyed = !!a && a !== el && el.contains(a) && a.matches(':focus-visible') && document.hasFocus();
      setHere(pointer || keyed);
    };
    const enter = () => {
      pointer = true;
      judge();
    };
    const leave = () => {
      pointer = false;
      judge();
    };
    // The focus has moved on only once `focusout` is over.
    const later = () => setTimeout(judge);
    el.addEventListener('pointerenter', enter);
    el.addEventListener('pointerleave', leave);
    document.addEventListener('focusin', judge);
    document.addEventListener('focusout', later);
    window.addEventListener('focus', judge);
    window.addEventListener('blur', judge);
    judge();
    return () => {
      el.removeEventListener('pointerenter', enter);
      el.removeEventListener('pointerleave', leave);
      document.removeEventListener('focusin', judge);
      document.removeEventListener('focusout', later);
      window.removeEventListener('focus', judge);
      window.removeEventListener('blur', judge);
    };
  }, [ref]);
  return here;
}
