// WHAT ONE STORED VALUE CAN HOLD (#5493). Chromium refuses a value over 133,169,152 bytes, and a list
// stored as one text is one value. Nothing can be saved to it from then on, so a refusal for that reason
// says what is full, and a list says it beforehand. A library stored by record has no such list.

const MOST_BYTES = 133_169_152;
/** The refusal counts the key and the wrapping too: 40 bytes, measured. */
const WRAPPING = 1024;
const NEARLY = 0.8;

/** A text as the browser stores it: two bytes a character once one is outside Latin-1. */
function bytesFrom(text: string, least: number): boolean {
  if (text.length >= least) return true;
  return text.length * 2 >= least && /[\u0100-\uffff]/.test(text);
}

/** Was `text` refused for its size? Chromium's name for it, `UnknownError`, is its name for other faults too. */
export const refusedForSize = (error: unknown, text: unknown): boolean =>
  (error as { name?: unknown } | null)?.name === 'UnknownError' && typeof text === 'string' && bytesFrom(text, MOST_BYTES - WRAPPING);

const chromium = typeof navigator !== 'undefined' && /AppleWebKit\/537\.36/.test(navigator.userAgent ?? '');
/** Only where the limit is known. Reads the text, so once for each text and not at every render. */
export const nearlyFull = (text: unknown): boolean => chromium && typeof text === 'string' && bytesFrom(text, MOST_BYTES * NEARLY);

const LISTS: Record<string, { many: string; one: string; section: string }> = {
  'spx-gfx-shows': { many: 'productions', one: 'one of your own productions', section: 'productions' },
  'spx-gfx-graphics': { many: 'graphics', one: 'a graphic', section: 'graphics' },
  'spx-gfx-video-saved': { many: 'videos', one: 'a video', section: 'videos' },
};
const SLOT = 'spx-gfx-project';
const SLOT_FULL = 'The open graphics are too large for this browser to keep. They are still open here. Export or save them before you leave.';
const listFull = ({ many, one }: { many: string; one: string }) =>
  `This browser can't hold more ${many}. This change was not saved, everything before it was. Save ${one} as a file, then delete it, and make the change again.`;

/** What a save refused for its size says, or null for a document that has no words of its own. */
export const tooLargeWords = (key: string): string | null => (key === SLOT ? SLOT_FULL : LISTS[key] ? listFull(LISTS[key]) : null);

/** The list a refusal is about: null for the open graphics, undefined where size was not the reason. */
export function fullList(message: string): { section: string; many: string } | null | undefined {
  return message === SLOT_FULL ? null : Object.values(LISTS).find((list) => listFull(list) === message);
}

export const nearlyFullWords = (key: string): string => (key === SLOT
  ? 'The open graphics nearly fill what this browser can keep. Save or export the ones you need.'
  : `This browser is nearly full of ${LISTS[key].many}. Save ${LISTS[key].one} you don't need as a file, then delete it.`);

/** The same refusal met by sync, where nobody made a change just now. What was on its way here is in the
 *  account; an edit made here that could not be settled first is not. Null where size was not the reason. */
export function syncFullWords(op: 'push' | 'pull' | 'conflict-copy', message: string): string | null {
  const list = fullList(message);
  if (list === undefined) return null;
  const many = list?.many ?? 'open graphics';
  return op === 'pull' ? `Some ${many} in your account don't fit in this browser. They are safe in your account.`
    : `Some changes made here are not in your account yet, because this browser can't hold more ${many}.`;
}
