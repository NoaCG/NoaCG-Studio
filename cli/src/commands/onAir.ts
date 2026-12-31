// How a person takes a production the agent saved to air (#3161). `save --production` ends with
// these steps, in the terminal, in `--json` and in the MCP tool, so nobody has to find Publish, the
// output and Take alone. They name the player when the user said which one it is (`--player`), and
// every route otherwise. The agent never runs them: publishing and taking stay the operator's.

import { UsageError } from '../output.js';

export const PLAYERS = ['obs', 'vmix', 'browser', 'casparcg'] as const;
export type Player = (typeof PLAYERS)[number];

export interface OnAirSteps {
  /** The player the steps are for; absent when it was not said and the steps name every route. */
  player?: Player;
  steps: string[];
}

/** The player a `--player` value names, or a usage problem. */
export function parsePlayer(value: string, flag = '--player'): Player {
  const player = value.trim().toLowerCase();
  if ((PLAYERS as readonly string[]).includes(player)) return player as Player;
  throw new UsageError(`${flag} is one of ${PLAYERS.join(', ')}.`);
}

const COPY = 'open the playout status in the production\'s header and copy the Browser source link';

/** The output step for one player, or every route when the player is not known. */
function outputStep(player?: Player): string {
  switch (player) {
    case 'obs':
      return `For OBS: ${COPY}, then add a Browser source with that link in your scene.`;
    case 'vmix':
      return `For vMix: ${COPY}, then add a Web Browser input with that link and put it on an overlay.`;
    case 'browser':
      return `For a browser: ${COPY}, then open that link in the browser window you show.`;
    case 'casparcg':
      return 'For CasparCG: start NoaCG Bridge (`noacg bridge`, or the NoaCG Bridge app), then open the playout status in the production\'s header, switch on CasparCG under NoaCG Bridge, press Pair if it asks, set your server in Playout settings, and press Load on CasparCG in the header.';
    default:
      return `Add the output for your player: for OBS, vMix or a browser, ${COPY} and use it as a Browser source in OBS, a Web Browser input in vMix or a page in a browser; for CasparCG, start NoaCG Bridge (\`noacg bridge\`), switch on CasparCG under NoaCG Bridge in the same panel, and press Load on CasparCG in the header.`;
  }
}

/** The steps from a saved production to a graphic on air, in order. */
export function onAirSteps(player?: Player): OnAirSteps {
  return {
    ...(player ? { player } : {}),
    steps: ['Open the production link.', 'Press Publish.', outputStep(player), 'Press Take on a cue.'],
  };
}

/** The steps as a person reads them. */
export function describeOnAir(next: OnAirSteps): string[] {
  return ['To go on air:', ...next.steps.map((step, i) => `${i + 1}. ${step}`)];
}
