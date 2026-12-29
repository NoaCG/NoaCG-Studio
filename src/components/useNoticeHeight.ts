import { useLayoutEffect, type RefObject } from 'react';

/** Reserve the height of a notice at the window's foot, margins included, in a custom property on the
 *  document. `--notice-height` (styles/base.css) adds them up. The pages that run a show leave that
 *  room: the production and phone pages end above it, Operate and the dock can be scrolled clear of it. */
export function useNoticeHeight(notice: RefObject<HTMLElement | null>, property: '--account-notice-height' | '--storage-notice-height', margins: number, visible: boolean): void {
  useLayoutEffect(() => {
    const element = notice.current;
    if (!visible || !element) return;
    const reserve = () => document.documentElement.style.setProperty(property, `${Math.ceil(element.getBoundingClientRect().height) + margins}px`);
    reserve();
    const observer = new ResizeObserver(reserve);
    observer.observe(element);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty(property);
    };
  }, [notice, property, margins, visible]);
}
