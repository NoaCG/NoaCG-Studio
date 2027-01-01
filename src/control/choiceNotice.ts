// SOMEBODY ELSE CHOSE ANOTHER ROW OVER WHAT WAS COUNTED OR TYPED HERE (#5372, rule M5). The choice stands, so the
// person who counted is told what is gone and which row it was for. Nothing is taken back or written.
//
// Pure: the page tells it what it writes and what it reads, and says the line.

import type { Show } from '../model/shows';
import { fieldKey, rowsChosen } from '../model/rowChoice.ts';

/** How long what was counted or typed here is worth a word. A choice can arrive a minute after it was made. */
export const OWN_EDIT_MS = 120_000;
/** More than this are counted, not listed. */
const NAMED = 2;

export function createChoiceNotice() {
  const own = new Map<string, { value: string; at: number }>();
  let last: Show | null = null;
  return {
    /** Counted or typed on this page. */
    wrote: (cueId: string, values: Readonly<Record<string, string>>, at = Date.now()) => {
      for (const [field, value] of Object.entries(values)) own.set(fieldKey({ cueId, field }), { value, at });
    },
    /** A row chosen on this page, or taken back: what was counted before it is over. */
    chose: (cueId: string, values: Readonly<Record<string, string>>) => {
      for (const field of Object.keys(values)) own.delete(fieldKey({ cueId, field }));
    },
    /** The production as the page has it now. The line to say, or null. `aired`: what a cue that is up was last sent. */
    read: (show: Show, aired: (cueId: string, field: string) => string | undefined, at = Date.now()): string | null => {
      const was = last;
      last = show;
      for (const [key, edit] of own) if (at - edit.at > OWN_EDIT_MS) own.delete(key);
      if (!was || was.id !== show.id || was.cues === show.cues || own.size === 0) return null;
      const text = (s: Show, cueId: string, field: string) => s.cues?.find((c) => c.id === cueId)?.values?.[field] ?? '';
      const isGone = ({ cueId, field }: { cueId: string; field: string }) => {
        const edit = own.get(fieldKey({ cueId, field }));
        return !!edit && text(was, cueId, field) === edit.value && text(show, cueId, field) !== edit.value && aired(cueId, field) !== edit.value;
      };
      // Every plus comes by here: the tables are only read once something is gone.
      if (![...own.keys()].some((key) => { const [cueId, field] = key.split('\n'); return isGone({ cueId, field }); })) return null;
      for (const { name, before, fields } of rowsChosen(was, show)) {
        const gone = fields.filter(isGone);
        if (gone.length === 0) continue;
        for (const f of gone) own.delete(fieldKey(f));
        const words = gone.slice(0, NAMED).map(({ cueId, field }) => {
          const cue = was.cues!.find((c) => c.id === cueId)!;
          const title = was.graphics.find((g) => g.id === cue.sourceId)?.template?.fields?.find((f) => f.field === field)?.title || field;
          return `${text(was, cueId, field) || 'empty'} for ${title} in ${cue.label}`;
        });
        const more = gone.length - words.length;
        return `${name || 'Another row'} was chosen on another computer. Your ${words.join(' and ')}${more > 0 ? ` and ${more} more` : ''} ${gone.length > 1 ? 'are' : 'is'} gone${before ? `, made for ${before}` : ''}.`;
      }
      return null;
    },
  };
}
