// A CUE'S DURATION AND THE DEPLOYMENT IT GOES TO (docs/AGENT_SAVE.md §11, Timing).

import type { BridgeClient } from './bridgeClient.js';
import type { RundownCue } from './rundown.js';

/** Why these cues cannot go to this deployment, or null: one from before durations would drop them and
 *  leave each graphic on air. */
export async function durationProblem(cues: readonly RundownCue[] | undefined, bridge: BridgeClient): Promise<string | null> {
  if (!cues?.some((c) => c.duration !== undefined) || (await bridge.timesCues())) return null;
  return 'the rundown sets a duration, which this NoaCG cannot keep yet. Leave durations out, and set the timing in the studio.';
}
