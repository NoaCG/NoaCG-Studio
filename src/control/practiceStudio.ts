// OPENS THE PRETEND STUDIO OF A PRACTICE PAGE (docs/work-specs/practice-run/spec.md Q14): the equipment behind the
// pretend Bridge, holding what the production being practised names. src/main.tsx loads this module in a practice page
// only, so an ordinary page never carries it.

import { practised } from '../model/practicePage.ts';
import { loadShows } from '../model/shows.ts';
import { equipPretendBridge } from './pretendBridge.ts';
import { cueToSend } from './practiceCues.ts';
import type { PlayoutAction } from './playoutProtocol';
import { practiceList, serverRows } from './practiceList.ts';
import { pretendStudio } from './pretendStudio.ts';

export function openPracticeStudio(): void {
  if (practised === null) return;
  const stored = () => loadShows().find((s) => s.id === practised);
  const studio = pretendStudio({
    show: () => {
      const show = stored();
      return show && { cues: show.cues?.map((cue) => cueToSend(cue)), playoutItems: show.playoutItems };
    },
  });
  studio.runner.start();
  const rowOf = serverRows();
  equipPretendBridge(async (route, body) => {
    const answered = await studio.ask(route, body);
    if (route === '/act' && body) {
      const { target, action } = body as { target?: { host?: string }; action: PlayoutAction };
      const { reply } = answered;
      const row = rowOf(target?.host ?? '', action, stored(), 'error' in reply ? reply.error.detail : undefined);
      if (row) practiceList.add(row);
    }
    return answered;
  });
}
