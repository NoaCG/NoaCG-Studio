// OBS CUES (docs/work-specs/bridge-obs-adapter/spec.md, Setup step 5): a NoaCG graphic already in
// OBS as a browser source, picked From OBS... and cued in the rundown. Its verbs go through the same
// server verb as a CasparCG template's (./serverVerbs.ts `runAndRecord`), to the OBS target and the
// item's own slot (scene, source). This file holds the two checks the page makes at the press; it
// runs in Node, with no browser.

import type { PlayoutItem, ShowCue } from '../model/shows';
import type { PlayoutSettings } from './playoutLink';
import { isServerCue } from '../model/controlCue.ts';

/** What an OBS cue's Take says while OBS is not set up. */
export const OBS_NOT_SET_UP = 'Set up OBS in Settings > Playout to take this cue.';

/** OBS is set up: a paired Bridge and Settings > Playout's OBS scene. */
export function obsSetUp(settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken' | 'obs'>): boolean {
  return Boolean(settings.agentUrl.trim() && settings.agentToken.trim()) && !!settings.obs;
}

/** Why this verb of an OBS cue may not be sent now, or null. `outputSource` is the production
 *  output's browser source in OBS (playoutLink.ts `obsSourceName`), or null when the production has
 *  no output yet. Only a Take needs OBS set up in Settings: an Out, or an All out, still goes to
 *  the source the cue was taken on, so a graphic on air never stays there for want of a setting. */
export function obsCueRefusal(
  verb: string,
  item: Pick<PlayoutItem, 'adapter' | 'obs'>,
  obs: { scene: string } | undefined,
  outputSource: string | null,
  paired: boolean,
): string | null {
  if (item.adapter !== 'obs') return null;
  if (!item.obs?.scene || !item.obs.source) return 'This cue has no OBS source. Add it again From OBS...';
  if (!paired) return 'Pair NoaCG Bridge first (Playout settings).';
  if (!obs && verb === 'take') return OBS_NOT_SET_UP;
  // Out on a source that shows a page rather than a graphic hides it: never the production output.
  if (obs && outputSource && item.obs.scene === obs.scene && item.obs.source === outputSource) {
    return `"${outputSource}" is the production output in OBS. Use Put on air and Take off for it.`;
  }
  return null;
}

/** The cue's item as saved now still names what was pressed: the same graphic in the same scene
 *  and source, so a send never goes to a source the rundown has since moved away from. */
export function sameObsItem(saved: PlayoutItem | undefined, pressed: PlayoutItem): boolean {
  return !!saved && saved.adapter === 'obs' && saved.id === pressed.id && saved.name === pressed.name &&
    saved.obs?.scene === pressed.obs?.scene && saved.obs?.source === pressed.obs?.source;
}

/** Whether an OBS cue's verb may still go: from a page that is still the operator's, or as part of
 *  an All out accepted before the page went away, which finishes (the Home contract). Either way,
 *  only to the source the saved cue still names. */
export function obsCueMaySend({ pageAlive, acceptedAllOut, saved, pressed }: {
  pageAlive: boolean;
  acceptedAllOut: boolean;
  saved: PlayoutItem | undefined;
  pressed: PlayoutItem;
}): boolean {
  return (pageAlive || acceptedAllOut) && sameObsItem(saved, pressed);
}

/** A server cue that plays on an OBS source. */
export function playsOnObs(cue: ShowCue, itemOf: (cue: ShowCue) => Pick<PlayoutItem, 'adapter'> | null | undefined): boolean {
  return isServerCue(cue) && itemOf(cue)?.adapter === 'obs';
}

/** Every server cue of a selection plays on OBS, and there is one: the CasparCG or vMix server's
 *  status says nothing about whether it can go. OBS answers for itself when it is sent. */
export function obsOnly(cues: readonly ShowCue[], itemOf: (cue: ShowCue) => Pick<PlayoutItem, 'adapter'> | null | undefined): boolean {
  const server = cues.filter(c => isServerCue(c));
  return server.length > 0 && server.every(c => playsOnObs(c, itemOf));
}
