// WHAT A DEVICE'S BUTTON SAYS UNDER ITS NAME (docs/work-specs/dashboard-pages/companion-rules.md B4): the warning its cue's row
// in the rundown has (./companionSend.ts, ./obsSceneSend.ts), in the board's words, or what Companion has on the
// button now. Pure: runs in Node (scripts/companion-pick.test.mjs).

import type { ShowCue } from '../model/shows';
import { companionControlOf, companionWarning, type CompanionLooks } from './companionSend.ts';
import type { DeviceFacts } from './buttonPress';
import { obsSceneWarning } from './obsSceneSend.ts';

/** `NO COMPANION` in a row's tag is `No Companion` on a button. */
const wordOf = (tag: string) => tag.charAt(0) + tag.slice(1).toLowerCase().replace('companion', 'Companion').replace(/\bobs\b/, 'OBS');

export function deviceSays(cue: Pick<ShowCue, 'label' | 'source' | 'control'>, looks: CompanionLooks, obs: Parameters<typeof obsSceneWarning>[1]): Pick<DeviceFacts, 'warns' | 'shows' | 'alters'> {
  const warning = companionWarning(cue, looks) ?? obsSceneWarning(cue, obs);
  if (warning) return { warns: { word: wordOf(warning.text), title: warning.title, ...(warning.text === 'DEVICE FAULT' ? { goes: true as const } : {}) } };
  const c = companionControlOf(cue);
  const look = c?.page ? looks[c.address.trim()] : undefined;
  const now = look && 'found' in look ? look.found.buttons.find((b) => b.page === c!.page && b.row === c!.row && b.column === c!.column)?.text : undefined;
  return now && now !== cue.label.trim() ? { shows: now, ...(c!.anyName ? { alters: true as const } : {}) } : {};
}
