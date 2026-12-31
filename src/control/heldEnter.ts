// ENTER HELD ON A BUTTON IS ONE PRESS (#4988). A browser clicks a focused button again at every repeat
// of a held Enter, so TAKE took the graphic off and on, » Next ran on and a goal counted again. A repeat
// is cancelled here, for every button of the page; each press the browser reports as new still counts,
// however soon it comes. It only cancels, so every other listener still sees the key.
// A control that acts on Enter without being a button drops its own repeats (home/OgrafSteps.tsx).
//
// The production page installs it; the exported controller and control panel carry its source
// (`HELD_ENTER_PAGE_JS`), so it reads nothing outside its own body and uses no syntax the build lowers
// into a helper, as ./takeTurned.ts does.
// Runs in Node (scripts/held-enter.test.mjs).

/** Installs the rule on a page's window. Returns its removal. */
export function dropHeldEnter(page: Pick<Window, 'addEventListener' | 'removeEventListener'>): () => void {
  const onKey = (e: KeyboardEvent) => {
    const at = e.target as Element | null;
    if (e.repeat && e.key === 'Enter' && at && at.closest && at.closest('button')) e.preventDefault();
  };
  page.addEventListener('keydown', onKey, true);
  return () => page.removeEventListener('keydown', onKey, true);
}

/** The rule as a page's script installs it: the exported pages' copy. */
export const HELD_ENTER_PAGE_JS = `(${String(dropHeldEnter)})(window);`;
