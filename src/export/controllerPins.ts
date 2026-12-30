// THE EXPORTED CONTROLLER'S PIN STRIP (docs/work-specs/show-control-surfaces/spec.md AC-7): which of
// a production's pinned cues and folders the exported controller can draw as chips, and which it
// leaves out and names once under the strip. Plain data in, plain data out, so
// scripts/controller-pins.test.mjs runs it in Node.
//
// The controller airs only the cues the export emitted (showExport.ts: a graphic cue of the pool
// with prepared values), so a chip is drawn only for those, in pin order, and not for one whose Play is on
// its graphic's live card (./controllerCards.ts, #4685). Everything else pinned is
// left out by name with its reason, never redirected to something else (D3): a folder does not
// travel, a live candidate cue's Take would send its prepared values (E7.1), and the rest cannot
// air there either. A pin whose target is gone has nothing to name and is dropped.

import { layerPeers } from '../control/ografOutcome.ts';
import { scenesOfGraphics } from '../control/sceneLayers.ts';
import { pinnedItemsOf } from '../model/profile.ts';
import { cueKind } from '../model/controlCue.ts';
import type { ShowCue, ShowFolder } from '../model/shows';
import type { PinLeftOut } from '../control/productionControllerHtml';

export interface ControllerPins {
  /** The emitted cue ids the strip draws, in pin order. Absent = none. */
  pinCues?: string[];
  /** The pins the controller cannot honour, in pin order. Absent = none. */
  pinsLeftOut?: PinLeftOut[];
}

/** Why a pinned cue the export did not emit is left out of the controller. */
function whyLeftOut(cue: ShowCue): string {
  const kind = cueKind(cue);
  if (kind === 'server') return 'server cue';
  if (kind === 'control') return 'control cue';
  if (cue.selection !== undefined) return 'live candidate';
  if (cue.typed !== undefined) return 'typed data';
  return 'graphic missing';
}

export function controllerPins(
  profile: unknown,
  cues: readonly ShowCue[],
  folders: readonly ShowFolder[],
  emitted: ReadonlySet<string>,
  onCard: ReadonlySet<string> = new Set(),
): ControllerPins {
  const pinCues: string[] = [];
  const pinsLeftOut: PinLeftOut[] = [];
  for (const pin of pinnedItemsOf(profile)) {
    if (pin.kind === 'folder') {
      const folder = folders.find((f) => f.id === pin.id);
      if (folder) pinsLeftOut.push({ name: folder.name, why: 'folder' });
      continue;
    }
    if (emitted.has(pin.id)) {
      if (!onCard.has(pin.id)) pinCues.push(pin.id);
      continue;
    }
    const cue = cues.find((c) => c.id === pin.id);
    if (cue) pinsLeftOut.push({ name: cue.label || 'Untitled cue', why: whyLeftOut(cue) });
  }
  return { ...(pinCues.length ? { pinCues } : {}), ...(pinsLeftOut.length ? { pinsLeftOut } : {}) };
}

/** What a Take of each graphic replaces on its layer in the exported controller, by the names that
 *  controller knows (`name`): the scenes name a graphic by its place in the production (`pool`). */
export function controllerReplaces(graphics: readonly { name: string; pool: string; layer: number }[], scenes: readonly { id: string; graphics: readonly string[] }[]): string[][] {
  const of = scenesOfGraphics(scenes);
  const layered = graphics.map((g) => ({ name: g.pool, layer: g.layer, foreign: false }));
  const named = new Map(graphics.map((g) => [g.pool, g.name]));
  return graphics.map((g) => layerPeers(layered, g.pool, [(pool) => of.get(pool) ?? []]).map((pool) => named.get(pool)!));
}
