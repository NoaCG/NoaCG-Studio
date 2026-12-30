// THE CELLS OF A SPREADSHEET THAT A PERSON FILLS IN FOR SEVERAL GRAPHICS: how a field's value is written in
// one and read back. For the cues of a production (./cueBook.ts) and for the graphics of a project in NoaCG
// Creator (creator/src/showbook.mjs).

import type { FieldDescriptor } from '../model/fieldModel';
import { eventButtons } from './controlModel';
import { cellValue } from './cueSheet';
import { norm } from './quizSheet';

/** The cue's own name among a row's words; no field has an empty id. */
export const NAME = '';

/** A text as it comes back from a cell. */
export function asCell(text: string): string {
  const kept = text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    // Half an emoji has no form in a file.
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
  return kept.trim() === '' ? '' : kept;
}

/** A value as its cell shows it: a menu's label where only one choice has it, a switch as yes or no. */
export function wordOf(d: FieldDescriptor, value: string): string {
  if (d.kind === 'toggle') return value === '1' || value === 'true' ? 'yes' : value === '0' || value === 'false' || value === '' ? 'no' : asCell(value);
  if (d.kind === 'select') {
    const option = d.options?.find((o) => o.value === value);
    const label = option ? asCell(option.label) : '';
    if (label && d.options!.every((o) => o === option || (norm(o.label) !== norm(label) && norm(o.value) !== norm(label)))) return label;
  }
  return asCell(value);
}

/** A cell as its field holds it. Undefined leaves what the cue has: an empty choice, colour, switch or name.
 *  Null is a value the field cannot hold. */
export function valueOf(d: FieldDescriptor, word: string): string | null | undefined {
  if (d.key === NAME) return word.replace(/\s*\n\s*/g, ' ').trim() || undefined;
  if (d.kind === 'toggle' && /^(yes|no)$/i.test(word.trim())) return /^y/i.test(word.trim()) ? '1' : '0';
  return cellValue(d, d.kind === 'text' || d.kind === 'lines' ? word : word.trim(), []);
}

/** Whether two cells say the same to their field ("yes" and TRUE, a menu's label and its value). */
export function same(d: FieldDescriptor, a: string, b: string): boolean {
  if (a === b) return true;
  const value = valueOf(d, a);
  return value !== null && value !== undefined && value === valueOf(d, b);
}

/** Names that are one each, whatever their capitals: "Name 1", "Name 2" for two of a kind. */
export function oneEach(names: readonly string[], taken: readonly string[], cut: (name: string, end: string) => string): string[] {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  const often = (name: string) => names.filter((n) => n.toLowerCase() === name.toLowerCase()).length > 1 || used.has(name.toLowerCase());
  const plain = names.map((name) => !often(name));
  names.forEach((name, i) => plain[i] && used.add(name.toLowerCase()));
  return names.map((name, i) => {
    if (plain[i]) return name;
    for (let n = 1; ; n += 1) {
      const numbered = cut(name, ` ${n}`);
      if (used.has(numbered.toLowerCase())) continue;
      used.add(numbered.toLowerCase());
      return numbered;
    }
  });
}

/** Names for tabs, by Excel's rules: 31 characters, none of []:*?/\, and no apostrophe at an end.
 *  @param taken names that other tabs have */
export function tabNamesOf(names: readonly string[], taken: readonly string[]): string[] {
  const clean = names.map((name) => asCell(asCell(name).replace(/[[\]:*?/\\]+/g, ' ').replace(/\s+/g, ' ').replace(/^[' ]+|[' ]+$/g, '').slice(0, 31)).replace(/[' ]+$/, '') || 'Graphic');
  return oneEach(clean, taken, (name, end) => name.slice(0, 31 - end.length).trimEnd() + end);
}

/** The fields a graphic's own buttons change: the score, a clock, a penalty. Not a countdown's length:
 *  it is written before the show, and +1 min only keeps it true (`countLength`). */
export function pressedFields(js: string): Set<string> {
  return new Set(eventButtons(js).flatMap((b) => [b.adjust, b.set, b.add, b.remove].flatMap((moved) => Object.keys(moved ?? {}).filter((key) => key !== b.countLength))));
}
