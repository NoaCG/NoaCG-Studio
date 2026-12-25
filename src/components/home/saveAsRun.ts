// The Activity panel's "Save as CSV" (control/asRun.ts, #975).

import { saveAs } from 'file-saver';
import type { Show } from '../../model/shows';
import { AS_RUN_HEADER, asRunLines, asRunTime, type AsRunNames } from '../../control/asRun';
import { readAsRunRows } from '../../control/asRunRead';
import { plainCell, serializeCsv } from '../../model/csv';

export async function saveAsRun(show: Show, names: AsRunNames): Promise<void> {
  const lines = asRunLines(await readAsRunRows(show.id), names);
  // The mark in front is what makes Excel read the letters as UTF-8.
  const text = `\ufeff${serializeCsv(AS_RUN_HEADER, lines.map((line) => line.map(plainCell)))}`;
  const day = asRunTime(new Date().toISOString()).slice(0, 10);
  saveAs(new Blob([text], { type: 'text/csv;charset=utf-8' }), `${show.name || 'production'} on air ${day}.csv`);
}
