// OPENS THE PRETEND STUDIO OF A PRACTICE PAGE (docs/work-specs/practice-run/spec.md Q14): the equipment behind the
// pretend Bridge, holding what the production being practised names. src/main.tsx loads this module in a practice page
// only, so an ordinary page never carries it.

import { practised } from '../model/practicePage.ts';
import { loadShows } from '../model/shows.ts';
import { equipPretendBridge } from './pretendBridge.ts';
import { cueToSend } from './practiceCues.ts';
import { pretendStudio } from './pretendStudio.ts';

export function openPracticeStudio(): void {
  if (practised === null) return;
  const studio = pretendStudio({
    show: () => {
      const show = loadShows().find((s) => s.id === practised);
      return show && { cues: show.cues?.map((cue) => cueToSend(cue)), playoutItems: show.playoutItems };
    },
  });
  studio.runner.start();
  equipPretendBridge(studio.ask);
}
