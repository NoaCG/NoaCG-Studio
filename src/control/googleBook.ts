// A WORKBOOK ON ITS WAY TO GOOGLE (docs/work-specs/type-on-graphic/spec.md, part 5): a kit's words for Google
// Sheets in place of those for Excel, and which cells are typed in, as Google drops a workbook's locks.
// ./googleSheet.ts sends it.

import { attrs, columnOf, openXlsx, xmlText } from './fileSource';
import { xml } from './xlsxFile';

/** What a kit's first tab says for a file, and what it says in a Sheet. */
const WORDS: [RegExp, string][] = [
  [/^Save the file after each change\.[^]*/, 'What you type goes to the graphics at once, also to one that is on air. A cell counts when you leave it.'],
  [/^Connect it in NoaCG$/, 'In Google Sheets'],
  [/^In Chrome or Edge, press "Make my sheet"[^]*/, 'This Sheet is connected to NoaCG already. Anyone who has its link can read all of it.'],
  [/^Excel, without it: [^]*/, 'To take out a row of a list, empty its cells. Do not insert or delete rows, and do not rename or delete a tab.'],
  [/^Google Sheets: upload [^]*/, 'While something in the Sheet is not right, a graphic keeps what it had. A value you emptied may wait until it is put right too.'],
  [/^Then press "Fill more graphics"[^]*/, ''],
  [/ Save before you type /, ' Then type '],
  [/\bthis (same )?file\b/g, 'this $1Sheet'],
];

/** A kit's workbook with words for Google Sheets. */
export async function forGoogle(bytes: Uint8Array): Promise<Uint8Array> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(bytes);
  const shared = await zip.file('xl/sharedStrings.xml')!.async('string');
  zip.file('xl/sharedStrings.xml', shared.replace(/(<t\b[^>]*>)([^<]+)(<\/t>)/g, (all, open: string, said: string, end: string) => {
    const text = xmlText(said);
    const now = WORDS.reduce((words, [was, is]) => words.replace(was, is), text);
    return now === text ? all : open + xml(now) + end;
  }));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** A block of cells as Google counts them: from 0, the end not in it. */
export interface CellRange {
  startRowIndex: number;
  endRowIndex: number;
  startColumnIndex: number;
  endColumnIndex: number;
}

/** The cells to type in on each tab that has locks: those without one. */
export async function typedCells(bytes: Uint8Array): Promise<Map<string, CellRange[]>> {
  const book = await openXlsx(bytes);
  const out = new Map<string, CellRange[]>();
  if (!('zip' in book)) return out;
  const styles = /<cellXfs\b[^>]*>([^]*?)<\/cellXfs>/.exec((await book.zip.file('xl/styles.xml')?.async('string')) ?? '')?.[1] ?? '';
  const open = [...styles.matchAll(/<xf\b(?:[^>]*\/>|[^]*?<\/xf>)/g)].map((m) => /<protection\b[^>]*\blocked="(?:0|false)"/.test(m[0]));
  for (const { name, rel } of book.listed) {
    const sheet = (await book.zip.file(`xl/${rel?.Target?.replace(/^\.\//, '')}`)?.async('string')) ?? '';
    if (!/<sheetProtection\b/.test(sheet)) continue;
    const ranges: CellRange[] = [];
    for (const row of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([^]*?)<\/row>)/g)) {
      const at = Number(attrs(row[1]).r) - 1;
      const runs: CellRange[] = [];
      for (const c of (row[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>)/g)) {
        const cell = attrs(c[1]);
        const col = columnOf(cell.r ?? '');
        if (col === null || !open[Number(cell.s ?? 0)]) continue;
        const last = runs[runs.length - 1];
        if (last && last.endColumnIndex === col) last.endColumnIndex = col + 1;
        else runs.push({ startRowIndex: at, endRowIndex: at + 1, startColumnIndex: col, endColumnIndex: col + 1 });
      }
      for (const run of runs) {
        const above = ranges.find((r) => r.endRowIndex === at && r.startColumnIndex === run.startColumnIndex && r.endColumnIndex === run.endColumnIndex);
        if (above) above.endRowIndex = at + 1;
        else ranges.push(run);
      }
    }
    out.set(name, ranges);
  }
  return out;
}
