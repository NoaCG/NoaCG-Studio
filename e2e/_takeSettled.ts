// A press on Take made just after something else turned the button does nothing on purpose (#4835,
// src/control/takeTurned.ts): another screen, a graphic that clears itself, a source hidden in OBS, a
// refused Re-take. A walk that presses the moment it sees the turn is faster than any operator, so it
// waits here first. Never for a turn its own Take, Out or edit asked for: a wait there hides a fault.
import type { Page } from '@playwright/test';

/** Longer than TURN_HOLD_MS, on the real clock. */
export const takeSettled = (page: Page): Promise<void> => page.waitForTimeout(1000);
