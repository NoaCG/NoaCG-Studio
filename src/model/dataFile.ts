// Which CSV files a template's fields follow, as its head says it: the reader is export/dataFile.ts.

import { matchesOf } from './regexMatches.js';
import type { SpxTemplate } from './types';

export interface DataFile {
  file: string;
  rows: string;
  header: string;
}

/** The files a template's html says its fields follow. */
export function dataFilesOf(html: string): DataFile[] {
  const found: DataFile[] = [];
  for (const { 0: tag, index } of matchesOf(html, /<meta\b[^>]*>/gi)) {
    if (html.lastIndexOf('<!--', index) > html.lastIndexOf('-->', index)) continue; // in a comment
    const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined)?.trim() ?? '';
    if (attr('name') === 'noacg-data-file') found.push({ file: attr('content').replace(/&amp;/g, '&'), rows: attr('data-rows'), header: attr('data-header') });
  }
  return found;
}

/** For a README that says no other files are needed: except these. */
export const exceptDataFiles = (html: string): string => {
  const names = dataFilesOf(html).map((f) => f.file);
  return names.length ? `, except ${names.join(' and ')} beside the HTML (see FIELDS.md)` : '';
};

/** What is wrong with them, a sentence each. */
export function dataFileProblems(template: Pick<SpxTemplate, 'html' | 'fields' | 'settings'>): string[] {
  const ids = new Set(template.fields.map((f) => f.field));
  const files = dataFilesOf(template.html);
  if (files.length && template.settings.dataformat === 'xml') return ['noacg-data-file: a template that reads its data as XML (dataformat "xml") cannot follow a file.'];
  return files.flatMap(({ file, rows, header }) => [
    ...(/^[\w-][\w.-]*\.csv$/i.test(file) ? [] : [`noacg-data-file: "${file}" must be a .csv file beside the graphic's html, its name in plain letters, digits, - and _ (every player finds that one).`]),
    ...(ids.has(rows) ? [] : [`noacg-data-file: data-rows="${rows}" names no field of the template.`]),
    ...(!header || (ids.has(header) && header !== rows) ? [] : [`noacg-data-file: data-header="${header}" must be another field of the template.`]),
  ]);
}
