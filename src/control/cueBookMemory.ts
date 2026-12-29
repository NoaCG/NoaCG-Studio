// WHAT THIS BROWSER KEEPS OF THE SHOW'S CUES IN A SPREADSHEET (./cueBook.ts): the file's handle, as a linked
// file's is kept, and the words of each cue at the last read. In this browser's IndexedDB beside the handles
// and never in the production: another computer has read nothing, so nothing is ticked for it there.

import type { BookMemory } from './cueBook';
import { dropNotes, keepNote, loadFileHandle, readNote, saveFileHandle, type LinkedFile } from './fileHandles';
import type { FileHandleLike } from './fileSource';

/** Persisted names: never rename (src rule `model/never-rename-persisted-deployed-identifiers-storage`). */
const handleId = (production: string) => `cues-in-a-spreadsheet:${production}`;
const namesKey = (production: string) => `cue-files:${production}`;
const wordsKey = (production: string, file: string) => `cue-words:${production}:${file}`;

const linked = (production: string): LinkedFile => ({ production, id: handleId(production), config: { name: '', format: 'xlsx' } });

/** The remembered file as one that must not be written over. */
export const bookFed = (production: string, name: string): LinkedFile => ({ ...linked(production), config: { name, format: 'xlsx' } });
export const loadBookHandle = (production: string): Promise<FileHandleLike | null> => loadFileHandle(linked(production));
export const saveBookHandle = (production: string, handle: FileHandleLike): Promise<boolean> => saveFileHandle(linked(production), handle);

/** Null when this browser has read nothing of the file. */
export async function loadBookMemory(production: string, file: string): Promise<BookMemory | null> {
  const kept = (await readNote(wordsKey(production, file))) as Partial<BookMemory> | undefined;
  return kept?.words && kept.read ? { ...(kept.made ? { made: true } : {}), words: kept.words, read: kept.read } : null;
}
export const saveBookMemory = (production: string, file: string, memory: BookMemory): Promise<boolean> => keepNote(wordsKey(production, file), memory);

/** The names of the files made here, so that the name of an earlier one, which may hold somebody's words, is
 *  never offered again. */
export const loadBookNames = async (production: string): Promise<string[]> => ((await readNote(namesKey(production))) as string[] | undefined) ?? [];
export const saveBookName = async (production: string, name: string): Promise<boolean> => keepNote(namesKey(production), [...new Set([...(await loadBookNames(production)), name.toLowerCase()])]);

/** The production is gone from this browser. */
export async function forgetBook(production: string): Promise<void> {
  await dropNotes(handleId(production));
  await dropNotes(namesKey(production));
  await dropNotes(`cue-words:${production}:`);
}
