/**
 * The doors' production writes (shell/doors.ts), one at a time, and whether storage kept the last
 * one (model/keptWrite.ts).
 */
import { addReadyGraphicToShow } from '../../../control/productionAdmission';
import { keptWrites } from '../../../model/keptWrite';
import { createShowNamedChecked } from '../../../model/shows';

const { write, commit } = keptWrites();

export const productionWrites = {
  createShowNamedChecked: (name: string) => write(() => createShowNamedChecked(name)),
  addGraphicToShow: (...added: Parameters<typeof addReadyGraphicToShow>) => write(() => addReadyGraphicToShow(...added)),
  commitProductionWrite: commit,
};
