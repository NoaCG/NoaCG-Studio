// FIELDS A GRAPHIC MAKES NO SENSE WITHOUT: which it is about to go on air with empty (#4831).
//
// Most empty fields are meant to be (a goal without an assist), and only whoever makes the graphic
// knows which are not. So the graphic says it on the elements of its fields:
// `data-warn-empty="names"`. Where every field with that word is empty, the production page says "No
// names filled in" before the cue is played. It only warns: the cue still plays, as it is.

import { elementsOf } from './listOrder.ts';

/** What to say of a graphic whose fields read as `valueOf` gives them, or null when nothing is missing. */
export function emptySaid(html: string, valueOf: (key: string) => string): string | null {
  if (!html.includes('data-warn-empty')) return null;
  const filled = new Map<string, boolean>();
  for (const { id, 'data-warn-empty': word } of elementsOf(html)) {
    if (id && word?.trim()) filled.set(word.trim(), !!filled.get(word.trim()) || valueOf(id).trim() !== '');
  }
  const missing = [...filled].filter(([, any]) => !any).map(([word]) => word);
  return missing.length > 0 ? `No ${missing.join(' or ')} filled in` : null;
}
