// WHY A TAKE WOULD NOT GO: the refusal rules the production page asks before a Take, a direct
// trigger or a One-by-one step sends anything (docs/CLIP_PLAYBACK_PLAN.md §6.9).
//
// PLAIN FUNCTIONS OVER ONE RENDER'S FACTS, moved out of ProductionPage with their behaviour
// unchanged (production-page refactor, phase 5). The page builds a `TakeContext` each render from
// what it already holds - the rundown, the server's ownership, the studio's settings, what the
// Bridge can do, the CasparCG switch - and asks these. Where a slot is worked out from the
// settings, the page hands in `slots` (control/playoutLink.ts `itemSlot` and `folderSlot`), since
// the link reads storage and cannot be imported in Node. Runtime imports carry `.ts` so Node
// resolves them; everything else is a type.

import type { PlayoutItem, ShowCue, ShowFolder } from '../model/shows';
import type { PlayoutSettings } from './playoutLink';
import type { CasparSlot, Slot, VmixPlayerSlot } from './playoutProtocol';
import type { PlaybackAbility } from './cuePlayback';
import type { ServerOwnership } from './serverState';
import { folderMode } from '../model/showFolders.ts';
import { folderRun, sequenceMembers, takeBlocker, type ThroughRole } from './serverPlayout.ts';
import { airClash } from './serverState.ts';
import { outputSlotRefusal, slotAddress } from './playoutSlots.ts';
import { effectiveEnd } from './cuePlayback.ts';
import { casparRouted, isControlCue, isGraphicCue, isServerCue, OSC_NOT_YET } from '../model/controlCue.ts';
import { OBS_NOT_SET_UP } from './obsCues.ts';
import { answersForItself, ografDataRefusal, ografOffRefusal } from './ografCues.ts';
import { isOgrafCue } from '../model/ografItem.ts';
import { practised } from '../model/practicePage.ts';

/** Where an item, and a Play-through folder, play by the settings given (control/playoutLink.ts). */
export interface SlotRules {
  itemSlot: (settings: PlayoutSettings, item: PlayoutItem) => Slot;
  folderSlot: (settings: PlayoutSettings, folder: Pick<ShowFolder, 'id' | 'slot'>, rundown: { cues: readonly ShowCue[]; items: readonly PlayoutItem[] }) => CasparSlot | VmixPlayerSlot;
}

/** One render's facts, as the page holds them. */
export interface TakeContext {
  cues: readonly ShowCue[];
  items: readonly PlayoutItem[];
  folders: readonly ShowFolder[];
  /** Each folder's cues, as the rundown draws them (model/rundownRows.ts `members`). */
  members: ReadonlyMap<string, readonly ShowCue[]>;
  /** Every clip's place in its Play-through folder (./serverPlayout.ts `throughPlaces`). */
  places: ReadonlyMap<string, { folder: ShowFolder; role: ThroughRole }>;
  ownership: Pick<ServerOwnership, 'onAir' | 'sequences'>;
  settings: PlayoutSettings;
  /** What the Bridge and its server can do: null while it is still being asked. */
  ability: PlaybackAbility | null;
  /** The production's CasparCG switch. */
  casparOn: boolean;
  vmixOn?: boolean;
  /** The Bridge has answered, and not with ok. */
  bridgeDown: boolean;
  /** OBS is set up for this studio (a paired Bridge and an OBS scene): an OBS cue may go. Absent
   *  reads as set up, and the send itself says when it is not. */
  obsOn?: boolean;
  /** An OGraf server is set up (./ografCues.ts `ografSetUp`). Absent reads as set up, as above. */
  ografOn?: boolean;
  /** NoaCG Bridge itself answers, and `bridgeDown` is its server's trouble: an OBS or OGraf cue,
   *  which the Bridge sends elsewhere, is not held by it. */
  bridgeAnswers?: boolean;
  itemOf: (cue: ShowCue) => PlayoutItem | null;
  /** A graphic cue's pool graphic, null when the production no longer has it. `foreignRefusal`:
   *  why its stranger's OGraf package is not taken here (model/foreignPackage.ts
   *  `foreignTakeRefusal`), absent when it is. */
  graphicOf: (cue: ShowCue) => { name: string; layer: number; foreignRefusal?: string | null } | null;
  slots: SlotRules;
  /** Why a graphic cue's live candidate is not ready to Take, or null (control/selectionAir.ts
   *  `selectionTake`): read-only, unknown or not resolving now. Absent: no cue has one. */
  selectionBlocker?: (cue: ShowCue) => string | null;
  /** Why an OSC cue would not send now (control/oscSend.ts `oscBlocker`), or null. Absent: this
   *  page cannot send OSC, and an OSC cue is refused as such. */
  controlBlocker?: (cue: ShowCue) => string | null;
}

/** The first graphic cue of this cue, or of this folder's cues, that is not ready to Take: over a
 *  stranger's OGraf package this build cannot act on, or with a live candidate that is not ready; or
 *  an OGraf server's cue whose data does not fit its graphic. */
const selectionRefusal = (target: ShowCue | ShowFolder, ctx: TakeContext): string | null => {
  const cues = 'sourceId' in target ? [target] : (ctx.members.get(target.id) ?? []);
  for (const cue of cues) {
    const why = isGraphicCue(cue)
      ? ctx.graphicOf(cue)?.foreignRefusal || (ctx.selectionBlocker?.(cue) ?? null)
      : isOgrafCue(cue) && !serverCueAdapterMismatch(cue, ctx) ? ografDataRefusal(cue, ctx.itemOf(cue)) : null;
    if (why) return 'sourceId' in target ? why : `${cue.label}: ${why}`;
  }
  return null;
};

/** Where a server item plays on its own by the render's settings, `2-10`. */
const addressOf = (ctx: TakeContext) => (i: PlayoutItem) => slotAddress(ctx.slots.itemSlot(ctx.settings, i));

/** Whether an item plays on a system a practice page does not pretend yet: all but CasparCG
 *  (docs/work-specs/practice-run/spec.md, step 4). */
export const notInPractice = (item: Pick<PlayoutItem, 'adapter'> | null | undefined): boolean => !!item?.adapter && item.adapter !== 'casparcg';

/** Why a server cue's adapter is unavailable in this production. The Take button, editor,
 *  One-by-one step and dispatcher all use this reason.
 *  An All-together folder still takes its other cues and marks such a member NOT TAKEN.
 *  `obsOn`: OBS is set up (a paired Bridge and Settings > Playout's OBS scene). `ografOn`: so is an
 *  OGraf server. */
export function serverCueOffRefusal(cue: ShowCue, casparOn: boolean, vmixOn = false, item?: PlayoutItem | null, obsOn = true, ografOn = true): string | null {
  if (!isServerCue(cue)) return null;
  if (practised !== null && notInPractice(item)) return 'This cue is not in practice yet.';
  // Never CasparCG's, whatever this production uses and whatever became of its item.
  if (isOgrafCue(cue)) return ografOffRefusal(item, ografOn);
  // An OBS cue plays beside either server: only OBS being set up decides it.
  if (item?.adapter === 'obs') return obsOn ? null : OBS_NOT_SET_UP;
  if (item?.adapter === 'vmix') {
    return vmixOn ? null : casparOn ? 'This cue plays on vMix. This production uses CasparCG.' : 'Choose vMix in the Playout panel to take this cue.';
  }
  return casparOn ? null : vmixOn ? 'This cue plays on CasparCG. This production uses vMix.' : 'CasparCG is off for this production.';
}

/** Adapter mismatches in a mixed rundown. A CasparCG-only rundown keeps its existing folder rules. */
export function serverCueAdapterMismatch(cue: ShowCue, ctx: Pick<TakeContext, 'itemOf' | 'casparOn' | 'vmixOn' | 'obsOn' | 'ografOn'>): string | null {
  const item = ctx.itemOf(cue);
  return ctx.vmixOn || isOgrafCue(cue) || (!!item && !casparRouted(item)) ? serverCueOffRefusal(cue, ctx.casparOn, ctx.vmixOn, item, ctx.obsOn, ctx.ografOn) : null;
}

/**
 * WHERE A TAKE OF THIS CUE - OR THIS FOLDER - LANDS on the server: one plan per slot it plays on,
 * with the cues that will hold it. A Play-through folder plays on its own slot; another folder's
 * server cues each on their own; a cue on its Play-through folder's slot when it is in one, else on
 * its own. The cues are worked out only when asked, since only the air-clash check needs them.
 */
export const takePlans = (target: ShowCue | ShowFolder, ctx: TakeContext): { slot: string; cueIds: () => readonly string[]; folderId?: string }[] => {
  const { cues, items: playoutItems, folders, places } = ctx;
  const addressOfItem = addressOf(ctx);
  const folderSlotOf = (folder: ShowFolder) => slotAddress(ctx.slots.folderSlot(ctx.settings, folder, ctx));
  if (!('sourceId' in target)) {
    const members = ctx.members.get(target.id) ?? [];
    if (folderMode(target) === 'through') return [{ slot: folderSlotOf(target), cueIds: () => members.map((c) => c.id), folderId: target.id }];
    return members.flatMap((c) => {
      const item = ctx.itemOf(c);
      return item && !serverCueAdapterMismatch(c, ctx) ? [{ slot: addressOfItem(item), cueIds: () => [c.id] }] : [];
    });
  }
  const item = ctx.itemOf(target);
  if (!item) return [];
  const through = places.get(target.id)?.folder;
  if (through) {
    return [
      {
        slot: folderSlotOf(through),
        cueIds: () => {
          const run = folderRun(through, cues, playoutItems, target.id);
          return run.ok ? run.run.members.map((m) => m.cue.id) : [target.id];
        },
        folderId: through.id,
      },
    ];
  }
  return [
    {
      slot: addressOfItem(item),
      cueIds: () => {
        const chain = item.kind === 'media' && effectiveEnd(target, item) === 'next' ? sequenceMembers(cues, playoutItems, target.id, addressOfItem, folders) : null;
        return chain?.ok ? chain.members.map((m) => m.cue.id) : [target.id];
      },
    },
  ];
};

/**
 * WHY A TAKE OF THIS CUE - OR THIS FOLDER - WOULD NOT GO, or null (plan §6.9): a setting nobody here
 * can honour is never dropped on the way to air, a Play next whose clips cannot be found is never
 * taken as a Hold, a folder answers by how it plays, and a file this page already has up on another
 * slot is never taken onto a second. FIRST of all, nothing is taken onto the NoaCG output's own slot,
 * which would replace the output and every graphic on it - so that is the reason the operator reads.
 */
export const takeBlockerFor = (target: ShowCue | ShowFolder | null, ctx: TakeContext): string | null => {
  if (!target) return null;
  if ('sourceId' in target && isControlCue(target)) return ctx.controlBlocker ? ctx.controlBlocker(target) : OSC_NOT_YET(target.label);
  const off = 'sourceId' in target ? serverCueOffRefusal(target, ctx.casparOn, ctx.vmixOn, ctx.itemOf(target), ctx.obsOn, ctx.ografOn) : null;
  if (off) return off;
  if (!('sourceId' in target) && folderMode(target) === 'through') {
    for (const cue of ctx.members.get(target.id) ?? []) {
      const reason = serverCueAdapterMismatch(cue, ctx);
      if (reason) return `${cue.label}: ${reason}`;
    }
  }
  const candidate = selectionRefusal(target, ctx);
  if (candidate) return candidate;
  const plans = takePlans(target, ctx);
  for (const plan of plans) {
    const onOutput = outputSlotRefusal(plan.slot, ctx.settings);
    if (onOutput) return onOutput;
  }
  const addressOfItem = addressOf(ctx);
  const blocked = takeBlocker(target, ctx.cues, ctx.items, addressOfItem, ctx.ability, ctx.folders, ctx.graphicOf, cue => serverCueAdapterMismatch(cue, ctx), ctx.controlBlocker);
  if (blocked) return blocked;
  const throughFolderIdOf = (cueId: string) => ctx.places.get(cueId)?.folder.id;
  for (const plan of plans) {
    const why = airClash({ slot: plan.slot, cueIds: plan.cueIds(), folderId: plan.folderId }, ctx.ownership, ctx.cues, throughFolderIdOf);
    if (why) return why;
  }
  return null;
};

/** Direct cues use their own route and end action, independently of their folder or neighbours.
 *  The output slot is judged by `settings` as they stand at the press, which the page reads then. */
export const directBlocker = (cue: ShowCue, ctx: TakeContext, settings: PlayoutSettings): string | null => {
  if (isControlCue(cue)) return ctx.controlBlocker ? ctx.controlBlocker(cue) : OSC_NOT_YET(cue.label);
  if (isGraphicCue(cue)) return !ctx.graphicOf(cue)?.name ? `${cue.label} has no graphic.` : selectionRefusal(cue, ctx);
  const item = ctx.itemOf(cue);
  const off = serverCueOffRefusal(cue, ctx.casparOn, ctx.vmixOn, item, ctx.obsOn, ctx.ografOn);
  if (off) return off;
  if (!item) return `${cue.label} has no media file.`;
  const data = ografDataRefusal(cue, item);
  if (data) return data;
  const addressOfItem = addressOf(ctx);
  return outputSlotRefusal(slotAddress(ctx.slots.itemSlot(settings, item)), settings) ?? takeBlocker(cue, [cue], ctx.items, addressOfItem, ctx.ability, [], ctx.graphicOf);
};

/** Why a step's next cue cannot be taken, or null: its file or graphic gone, NoaCG Bridge not there
 *  for a server cue, or its own Take check. Asked before anything of the step is sent, so a press
 *  that cannot take its cue takes nothing else off either. */
export const stepBlocker = (next: ShowCue, ctx: TakeContext): string | null =>
  isControlCue(next)
    ? (ctx.controlBlocker ? ctx.controlBlocker(next) : OSC_NOT_YET(next.label))
    : isServerCue(next)
    ? !ctx.itemOf(next)
      ? `${next.label} plays a file this production no longer lists.`
      // The Bridge status is the CasparCG or vMix server's: an OBS or OGraf cue's send says its own trouble.
      : serverCueAdapterMismatch(next, ctx) ?? (ctx.bridgeDown && !(ctx.bridgeAnswers && answersForItself(next, ctx.itemOf))
        ? `${next.label} plays on the playout server, and NoaCG Bridge is not connected.`
        : takeBlockerFor(next, ctx))
    : !ctx.graphicOf(next)?.name
      ? `${next.label} points at a graphic this production no longer has.`
      : takeBlockerFor(next, ctx);
