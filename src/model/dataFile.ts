// Which CSV files a template's fields follow, as its head says it: the reader is export/dataFile.ts.

import type { SpxTemplate } from './types';

export interface DataFile {
  file: string;
  rows: string;
  header: string;
}

/** The files a template's html says its fields follow. */
export function dataFilesOf(html: string): DataFile[] {
  const found: DataFile[] = [];
  for (const [tag] of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<meta\b[^>]*>/gi)) {
    const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined)?.trim() ?? '';
    if (attr('name') === 'noacg-data-file') found.push({ file: attr('content').replace(/&amp;/g, '&'), rows: attr('data-rows'), header: attr('data-header') });
  }
  return found;
}

/** What is wrong with them, a sentence each. */
export function dataFileProblems(template: Pick<SpxTemplate, 'html' | 'fields'>): string[] {
  const ids = new Set(template.fields.map((f) => f.field));
  return dataFilesOf(template.html).flatMap(({ file, rows, header }) => [
    ...(/^[^/\\:?#]+\.csv$/i.test(file) ? [] : [`noacg-data-file: "${file}" must be the name of a .csv file beside the graphic's html.`]),
    ...(ids.has(rows) ? [] : [`noacg-data-file: data-rows="${rows}" names no field of the template.`]),
    ...(!header || ids.has(header) ? [] : [`noacg-data-file: data-header="${header}" names no field of the template.`]),
  ]);
}
