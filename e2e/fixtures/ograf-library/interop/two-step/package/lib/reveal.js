// The pack's shared helper: a reveal that lasts `ms`, or lands at once when asked to skip.
export function reveal(el, on, ms, skip) {
  el.getAnimations().forEach((a) => a.cancel());
  const to = on ? '1' : '0';
  if (skip) {
    el.style.opacity = to;
    return;
  }
  el.animate([{ opacity: el.style.opacity || '0' }, { opacity: to }], { duration: ms, fill: 'forwards' });
  el.style.opacity = to;
}
