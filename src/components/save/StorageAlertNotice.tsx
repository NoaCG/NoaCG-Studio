import { useLayoutEffect } from 'react';
import type { StorageAlert } from '../../store/storageAlert';
import { holdPlaceOf } from '../home/strayPress';

/** Give the notice below the height of what stands at the page's foot, Unlock on the phone page. */
export function pageFoot(foot: HTMLElement | null): (() => void) | undefined {
  if (!foot) return undefined;
  const root = document.documentElement.style;
  const observer = new ResizeObserver(() => root.setProperty('--foot-height', `${Math.ceil(foot.getBoundingClientRect().height)}px`));
  observer.observe(foot, { box: 'border-box' });
  return () => {
    observer.disconnect();
    root.removeProperty('--foot-height');
  };
}

/**
 * The narrow production page's TAKE bar follows the end of a short page, so the room for the notice,
 * which stands right before the bar, would push it down. The bar takes the free space below it as
 * padding instead (`--bar-rest`): its buttons stay where they are, and what is above scrolls clear.
 */
export function takeBar(bar: HTMLElement | null): (() => void) | undefined {
  if (!bar) return undefined;
  const root = document.documentElement.style;
  const room = bar.previousElementSibling as HTMLElement;
  const body = bar.closest<HTMLElement>('.pd-body')!;
  let rest = 0;
  let column: Element[] = [];
  const settle = () => {
    const height = bar.getBoundingClientRect().height;
    // The room is its own gap of 10 px, or nothing on a wide page, until a save has failed.
    const end = room.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop + 10 + height - rest;
    const next = room.offsetHeight > 10 ? Math.max(0, body.clientHeight - end) : 0;
    if (Math.abs(next - rest) >= 0.1) {
      rest = next;
      bar.style.setProperty('--bar-rest', `${rest}px`);
    }
    root.setProperty('--foot-height', `${Math.ceil(bar.getBoundingClientRect().height)}px`);
  };
  const sizes = new ResizeObserver(() => {
    watch(); // the wrappers stand down on a narrow page only
    settle();
  });
  // Every block of the column, also inside the wrappers that stand down (`display: contents`).
  const blocks = (parent: Element): Element[] =>
    [...parent.children].flatMap((el) => (getComputedStyle(el).display === 'contents' ? blocks(el) : [el]));
  const watch = () => {
    // Most pages never have a failed save, and there is nothing to follow then.
    const now = root.getPropertyValue('--alert-room') ? blocks(body) : [];
    if (now.length === column.length && now.every((el, i) => el === column[i])) return;
    sizes.disconnect();
    column = now;
    for (const el of new Set([body, room, bar, ...column])) sizes.observe(el);
  };
  const changes = new MutationObserver(watch);
  changes.observe(body, { childList: true, subtree: true });
  // The room itself is given on the root's style.
  changes.observe(document.documentElement, { attributeFilter: ['style'] });
  for (const el of [body, room, bar]) sizes.observe(el);
  watch();
  return () => {
    changes.disconnect();
    sizes.disconnect();
    bar.style.removeProperty('--bar-rest');
    root.removeProperty('--foot-height');
  };
}

/**
 * A failed save on a page that runs a show (#4923). It takes no focus and no keys, stands above the
 * page's foot, and what it lies over gets room at its end (`--alert-room`) to be scrolled clear. It
 * stays until Close is pressed. The room is one size and stays for good: a room that shrank would move
 * an Out under the finger in a list scrolled to its end.
 */
export default function StorageAlertNotice({ alert, title, more, onClose }: {
  alert: StorageAlert;
  title: string;
  more: number;
  onClose: () => void;
}) {
  // Its height at most (.storage-alert-notice) and 8 px on both sides.
  useLayoutEffect(() => document.documentElement.style.setProperty('--alert-room', '136px'), []);
  return (
    <aside className="storage-health-notice storage-alert-notice" role="alert" data-testid="storage-alert">
      <div>
        <strong>{title}{more > 0 && ` (and ${more} more)`}</strong>
        <p data-testid="storage-alert-action">{alert.action} did not complete.</p>
        <p className="status-bad" data-testid="storage-alert-error">{alert.error}</p>
        {(alert.background || alert.outcome) && <p>{alert.background ? 'What is on air stays. Your last change is not saved in this browser.' : alert.outcome}</p>}
      </div>
      <button
        onClick={(e) => {
          // A quick second press must not reach the Out that lay under this button, nor close the next
          // notice unread.
          holdPlaceOf(e.currentTarget, e.timeStamp, false);
          onClose();
        }}
        data-testid="storage-alert-close"
      >
        Close
      </button>
    </aside>
  );
}
