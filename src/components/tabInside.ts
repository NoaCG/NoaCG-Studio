/** Tab goes round inside `panel` and never to the page behind it. Every stop is moved here, since Safari skips buttons. */
export function tabInside(e: Pick<KeyboardEvent, 'shiftKey' | 'preventDefault'>, panel: HTMLElement | null): void {
  const stops = [...(panel?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]') ?? [])];
  if (!stops.length) return;
  e.preventDefault();
  const at = stops.indexOf(document.activeElement as HTMLElement);
  stops[e.shiftKey ? (at > 0 ? at : stops.length) - 1 : (at + 1) % stops.length].focus();
}
