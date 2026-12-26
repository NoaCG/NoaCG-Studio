// ONE OBS SCENE CUE'S SEND, AS PLAIN DATA (docs/work-specs/obs-scene-cues/spec.md; the Companion cue's
// ./companionSend.ts is the model).
//
// What a Take of an OBS scene cue sends, why it would not, the sentence the operator reads after, and
// what its row warns of before. The page carries it out through the paired NoaCG Bridge
// (control/playoutLink.ts `changeObsScene`), which looks at OBS first. Nothing here retries, and a
// warning never blocks a Take.

import type { ObsSceneControlV1 } from '../model/controlCue.ts';
import { controlReadOnly, readControl } from '../model/controlCue.ts';
import type { ShowCue } from '../model/shows';
import type { OscSendResult } from './playoutLink';
import type { ObsScenesWire, ObsSceneWire } from './playoutProtocol';
import type { OscSendDone } from './oscMarks.ts';

type Cue = Pick<ShowCue, 'id' | 'label' | 'source' | 'control'>;

/** The cue's scene change, or null when it is not an OBS scene cue this build reads. */
export function obsSceneControlOf(cue: Pick<ShowCue, 'source' | 'control'>): ObsSceneControlV1 | null {
  if (controlReadOnly(cue)) return null;
  const control = readControl(cue.control);
  return control?.kind === 'obs-scene' ? control : null;
}

/** Why this OBS scene cue cannot be taken now, or null. `paired`: this browser holds a Bridge pairing. */
export function obsSceneBlocker(cue: Pick<Cue, 'label' | 'source' | 'control'>, paired: boolean): string | null {
  if (!obsSceneControlOf(cue)?.scene) return `${cue.label} has no scene. Choose one.`;
  return paired ? null : 'Connect NoaCG Bridge in Playout settings to change scenes in OBS.';
}

/** The rundown row's dim summary: the scene, unless the cue has the same name, and the transition. */
export function obsSceneRowSummary(cue: Pick<ShowCue, 'label' | 'source' | 'control'>): string {
  const control = obsSceneControlOf(cue);
  if (!control?.scene) return 'OBS, no scene';
  return ['OBS', control.scene === cue.label ? '' : control.scene, control.transition].filter(Boolean).join('  ');
}

/** One Take of an OBS scene cue, carried out: one change under a fresh send id, sent once through
 *  `io.send` (the page's `changeObsScene`). It has no On Out. `label` names the press (Take, Send test). */
export async function obsSceneTake(
  cue: Cue,
  label: string,
  which: 'take' | 'out',
  io: { sendId: (cueId: string) => string; send: (request: ObsSceneWire) => Promise<OscSendResult> },
): Promise<OscSendDone> {
  const blocked = which === 'out' ? `${cue.label} has nothing to send on Out.` : obsSceneBlocker(cue, true);
  if (blocked) return { ok: false, note: `${label} was not sent: ${blocked}` };
  const { scene, transition } = obsSceneControlOf(cue)!;
  const outcome = await io.send({ sendId: io.sendId(cue.id), scene, ...(transition ? { transition } : {}) });
  if (outcome.state === 'sent') {
    const said = outcome.already ? `“${scene}” was already on program in OBS` : `OBS changed to “${scene}”`;
    return { ok: true, note: `✓ ${cue.label}: ${said}`, receipt: `${said}.` };
  }
  if (outcome.state === 'uncertain') return { ok: false, note: `${cue.label}: ${outcome.detail}`, uncertain: true };
  return { ok: false, note: `${cue.label} was not sent: ${outcome.detail}` };
}

/** What OBS had when last asked, or why it could not be asked; null before the first answer. */
export type ObsScenesLook = { found: ObsScenesWire } | { detail: string } | null;

export interface ObsSceneWarning {
  text: 'NO OBS' | 'NO SCENE' | 'NO TRANSITION';
  title: string;
}

/** What a cue's row warns of, from the last look at OBS, or null. */
export function obsSceneWarning(cue: Pick<ShowCue, 'source' | 'control'>, look: ObsScenesLook): ObsSceneWarning | null {
  const control = obsSceneControlOf(cue);
  if (!control?.scene || !look) return null;
  if ('detail' in look) return { text: 'NO OBS', title: look.detail };
  if (!look.found.scenes.includes(control.scene)) return { text: 'NO SCENE', title: `OBS has no scene “${control.scene}” now. A Take changes nothing.` };
  if (control.transition && !look.found.transitions.some((t) => t.name === control.transition)) return { text: 'NO TRANSITION', title: `OBS has no transition “${control.transition}” now. A Take changes nothing.` };
  return null;
}
