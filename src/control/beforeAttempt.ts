// ASKED BEFORE EVERY ATTEMPT OF A PRESS LEAVES THIS PAGE (docs/work-specs/phone-page/spec.md D10).
// A phone's browser can stop a page for minutes and then run its timers in any order, so a resend that
// was due before the page slept could leave before the timer that ends it. The phone page looks at the
// clock here and ends what is too old; the sender then reads its own stop signal, as it always does.
// Every other page sets nothing, and nothing changes for it.

let look: (() => void) | null = null;

/** Look before each attempt. Returns what stops looking. */
export function onBeforeAttempt(run: () => void): () => void {
  look = run;
  return () => {
    if (look === run) look = null;
  };
}

export const beforeAttempt = (): void => look?.();
