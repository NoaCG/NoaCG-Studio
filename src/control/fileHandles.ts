// WHERE A LOCAL FILE SOURCE'S HANDLE LIVES (issue #2184): this browser's IndexedDB, keyed by the
// source (`fileHandleKey` in ./fileSource.ts). A FileSystemFileHandle can be stored there and nowhere else (it is not JSON), and it
// belongs to this browser on this computer, so it never travels with the production. Another
// computer opening the production finds no handle and says "Choose the file on this computer".
//
// Everything here fails soft: a browser that refuses IndexedDB still reads the file for as long as
// the page stays open (the handle is also kept in memory), and only a reload then asks for it again.

//
// A file NoaCG Bridge reads (./bridgeFile.ts) has no handle: what is kept is that this browser reads
// that source of that production through the Bridge. The link chosen last is the one in use.

import { bridgeFileHandle, type BridgeFileHandle } from './bridgeFile';
import { FILE_PICKER_TYPES, fileFormatOf, fileHandleKey, fileNameOf, type FileChoice, type FileFormat, type FileHandleLike } from './fileSource';
import { askDataFile, bridgeReadsFiles, isSafari } from './playoutLink';

/** Persisted name: never rename (src rule `model/never-rename-persisted-deployed-identifiers-storage`). */
const DB = 'spx-gfx-file-handles';
const STORE = 'handles';

const memory = new Map<string, FileHandleLike>();

/** A file source of a production, as much of it as its link needs. */
export interface LinkedFile {
  production: string;
  id: string;
  config: FileChoice;
}

// ── What is kept of the show's cues in a spreadsheet (./cueBookMemory.ts) ──

/** One record beside the handles, under a key no source has. */
export const keepNote = (key: string, note: unknown): Promise<boolean> => run('readwrite', (s) => s.put(note, key)).then(() => true, () => false);
/** Undefined when there is none, and when the browser cannot say. */
export const readNote = (key: string): Promise<unknown> => run('readonly', (s) => s.get(key)).catch(() => undefined);

/** Forget every record whose key begins so. */
export async function dropNotes(prefix: string): Promise<void> {
  for (const key of await run('readonly', (s) => s.getAllKeys()).catch(() => [])) {
    if (typeof key !== 'string' || !key.startsWith(prefix)) continue;
    memory.delete(key);
    await run('readwrite', (s) => s.delete(key)).catch(() => undefined);
  }
}

/** Under the production too, because the Bridge keeps a choice for each. An id has no colon. */
const bridgePrefix = (production: string) => `bridge:${production}:`;
/** A JSON file's, which an earlier page would read as a CSV: it does not look here. */
const jsonPrefix = (production: string) => `bridge-json:${production}:`;
const bridgeKey = (file: LinkedFile) => (file.config.format === 'json' ? jsonPrefix : bridgePrefix)(file.production) + file.id;
const isBridge = (handle: FileHandleLike): handle is BridgeFileHandle => 'bridge' in handle;

/** Whether this browser can link a local file (Chrome and Edge on a computer; not Firefox or Safari). */
export function canPickFiles(): boolean {
  return typeof window !== 'undefined' && typeof (window as { showOpenFilePicker?: unknown }).showOpenFilePicker === 'function';
}

/** Where a file on this computer can be linked when this browser cannot do it. NoaCG Bridge
 *  has a file window only on Windows, where there is no Safari, so Safari is told of another browser. */
export const whereFilesLink = (bridge: string): string => (isSafari() ? 'in Chrome or Edge' : `in Chrome or Edge, or ${bridge}`);

/** Whether it can save one and go on reading it. */
export const canSaveFiles = (): boolean => canPickFiles() && typeof (window as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB refused'));
  });
}

async function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = act(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB refused'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB refused'));
    });
  } finally {
    db.close();
  }
}

/** Keep how this browser reads a source. False when only this page holds it (storage refused). */
export async function saveFileHandle(file: LinkedFile, handle: FileHandleLike): Promise<boolean> {
  const mine = bridgeKey(file);
  if (!isBridge(handle)) {
    // Not used from here on, whether or not the Bridge is there to be told.
    const noted = memory.delete(mine) || Boolean(await run('readonly', (s) => s.get(mine)).catch(() => undefined));
    if (noted) {
      await run('readwrite', (s) => s.put({ at: Date.now(), dropped: true }, mine)).catch(() => undefined);
      void forgetBridgeFile(file.production, file.id);
    }
  }
  const key = isBridge(handle) ? mine : fileHandleKey(file.id, file.config);
  memory.set(key, handle);
  try {
    await run('readwrite', (s) => s.put(isBridge(handle) ? { at: Date.now() } : handle, key));
    return true;
  } catch {
    return false;
  }
}

/** A source's handle in this browser, or null. */
export async function loadFileHandle(file: LinkedFile): Promise<FileHandleLike | null> {
  const key = fileHandleKey(file.id, file.config);
  const mine = bridgeKey(file);
  const held = memory.get(mine) ?? memory.get(key);
  if (held) return held;
  try {
    const through = (await run('readonly', (s) => s.get(mine))) as BridgeNote | undefined;
    if (through && !through.dropped) {
      const handle = bridgeFileHandle({ production: file.production, source: file.id }, fileNameOf(file.config), askDataFile);
      memory.set(mine, handle);
      return handle;
    }
    const handle = (await run('readonly', (s) => s.get(key))) as FileHandleLike | undefined;
    if (handle) memory.set(key, handle);
    return handle ?? null;
  } catch {
    return null;
  }
}

/** Have the Bridge forget a source's file, and this browser that it read it there. The note stays
 *  until the Bridge has answered, so a Bridge that is not running is asked again later. `chosen`: a
 *  file was chosen there and never connected, so there is no note of it. */
export async function forgetBridgeFile(production: string, source: string, chosen = false): Promise<void> {
  const keys = [bridgePrefix(production) + source, jsonPrefix(production) + source];
  let noted = false;
  for (const key of keys) noted = memory.delete(key) || Boolean(await run('readonly', (s) => s.get(key)).catch(() => undefined)) || noted;
  if (!noted && !chosen) return;
  if ('refused' in (await askDataFile('forget', { production, source }))) return;
  for (const key of keys) await run('readwrite', (s) => s.delete(key)).catch(() => undefined);
}

/** What is kept under a Bridge key. `dropped`: the browser reads the source itself now, and the Bridge is
 *  still to be told to forget its file. */
interface BridgeNote {
  at: number;
  dropped?: true;
}

/** A source just being connected is noted here a moment before the production holds it. */
const CONNECTING_MS = 60_000;

/** Forget the Bridge's files of a production's sources that are gone. `had`: the sources this page has
 *  seen in it, whose going is a disconnection however new they were; absent, the production itself is gone. */
export async function tidyBridgeFiles(production: string, sources: ReadonlySet<string>, had?: ReadonlySet<string>): Promise<void> {
  const prefixes = [bridgePrefix(production), jsonPrefix(production)];
  const keys = await run('readonly', (s) => s.getAllKeys()).catch(() => []);
  for (const key of keys) {
    if (typeof key !== 'string') continue;
    const prefix = prefixes.find((p) => key.startsWith(p));
    if (prefix === undefined) continue;
    const source = key.slice(prefix.length);
    const note = (await run('readonly', (s) => s.get(key)).catch(() => undefined)) as BridgeNote | undefined;
    if (!note || (sources.has(source) && !note.dropped)) continue;
    if (!had || note.dropped || had.has(source) || Date.now() - note.at > CONNECTING_MS) await forgetBridgeFile(production, source);
  }
}

export { bridgeReadsFiles };

const KINDS = FILE_PICKER_TYPES.flatMap((t) => Object.values(t.accept).flat().map((ext) => ext.slice(1)));

/** Have the Bridge open Windows' file window for one source, with `name` for a file of that name only.
 *  Null when the operator cancelled. `bridge: false` says the Bridge cannot do it now. */
export async function pickBridgeFile(
  production: string, source: string, o: { name?: string; leave?: AbortSignal } = {},
): Promise<{ handle: FileHandleLike; format: FileFormat } | { error: string; bridge?: false } | null> {
  const ref = { production, source };
  const answer = await askDataFile('choose', ref, { kinds: KINDS, ...(o.name === undefined ? {} : { name: o.name }) }, o.leave);
  if (o.leave?.aborted) return null;
  if ('refused' in answer) return { error: answer.refused.error, bridge: false };
  const { cancelled, problem, file } = answer.body;
  if (cancelled) return null;
  if (problem) return { error: problem.detail.replace(/\.$/, ''), ...(problem.code === 'no-window' ? { bridge: false as const } : {}) };
  const format = file && fileFormatOf(file.name);
  if (!format) return { error: 'NoaCG Bridge gave no file' };
  return { handle: bridgeFileHandle(ref, file.name, askDataFile), format };
}

/** Open Chrome's picker for one file. Null when the operator cancelled. `held`: the picker gave no file.
 *  Windows' file window, which a page cannot change, refuses a workbook that is open in Excel (measured in
 *  docs/work-specs/file-and-excel-sources/evidence/onedrive-latency.md). Once linked, the same file can be
 *  open there. */
export async function pickFile(): Promise<{ handle: FileHandleLike; format: FileFormat } | { error: string; held?: true } | null> {
  const picker = (window as unknown as { showOpenFilePicker: (o: unknown) => Promise<FileHandleLike[]> }).showOpenFilePicker;
  let handles: FileHandleLike[];
  try {
    handles = await picker({ multiple: false, excludeAcceptAllOption: false, types: FILE_PICKER_TYPES });
  } catch (error) {
    if ((error as { name?: string })?.name === 'AbortError') return null;
    return { error: 'The file could not be opened', held: true };
  }
  const handle = handles[0];
  if (!handle) return null;
  const format = fileFormatOf(handle.name);
  if (!format) return { error: `${handle.name} is not an Excel, CSV, text or JSON file` };
  return { handle, format };
}

/** A file this browser has linked, with what it holds once that is read. */
interface LinkedCopy {
  handle: FileHandleLike;
  bytes?: ArrayBuffer;
}

/** Fill `into` with every file this browser has linked, a source's or not, and then with what they hold, each as it comes. */
async function linkedCopies(into: LinkedCopy[]): Promise<void> {
  const stored = await run('readonly', (s) => s.getAll()).catch(() => []);
  into.push(...[...memory.values(), ...stored]
    .filter((h): h is FileHandleLike => typeof (h as FileHandleLike | undefined)?.getFile === 'function' && !isBridge(h as FileHandleLike))
    .map((handle) => ({ handle })));
  await Promise.all(into.map(async (copy) => {
    if ((await copy.handle.queryPermission?.({ mode: 'read' })) !== 'prompt') copy.bytes = await (await copy.handle.getFile()).arrayBuffer();
  }).map((read) => read.catch(() => undefined)));
}

/** A file name after a production that no file in `used` (lower case) has. */
function freeFileName(name: string, used: ReadonlySet<string>): string {
  // eslint-disable-next-line no-control-regex
  const stem = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80) || 'NoaCG';
  for (let n = 1; ; n += 1) {
    const file = `${stem}${n === 1 ? '' : ` ${n}`}.xlsx`;
    if (!used.has(file.toLowerCase())) return file;
  }
}

interface NewFileHandle extends FileHandleLike {
  createWritable: () => Promise<{ write: (data: ArrayBuffer | Uint8Array) => Promise<void>; close: () => Promise<void>; abort?: () => Promise<void> }>;
  isSameEntry?: (other: unknown) => Promise<boolean>;
}

async function writeWhole(handle: NewFileHandle, bytes: ArrayBuffer | Uint8Array): Promise<void> {
  const to = await handle.createWritable();
  try {
    await to.write(bytes);
    await to.close();
  } catch (error) {
    await to.abort?.().catch(() => undefined);
    throw error;
  }
}

/** Reading the linked files must not use up the click that opens the save window. */
const COPIES_MS = 1_500;
/** Whether a picked file may be one that feeds a production: it has the name of one, and nothing shows that they are
 *  two. `isSameEntry` compares places only, so a file that was moved, or reached another way, counts as another one
 *  there. The browser has emptied the picked file, so the one that feeds must still be there with something in it. */
async function maybeFed(handle: NewFileHandle, fed: readonly LinkedFile[]): Promise<boolean> {
  const named = fed.filter((f) => fileNameOf(f.config).toLowerCase() === handle.name.toLowerCase());
  const other = await Promise.all(named.map(async (f) => {
    const own = await loadFileHandle(f);
    if (!own || isBridge(own) || (await handle.isSameEntry?.(own)) !== false || (await own.queryPermission?.({ mode: 'read' })) === 'prompt') return false;
    return (await own.getFile()).size > 0;
  }).map((look) => Promise.race([look, new Promise<false>((resolve) => setTimeout(() => resolve(false), COPIES_MS))]).catch(() => false)));
  return other.includes(false);
}

const MAYBE_EMPTY = 'If you picked a file that was there already, it may now be empty.';

/**
 * Save a new workbook where the operator chooses, by a name after `production`. The browser empties a file
 * that is picked again before the page sees which one it is, so a file that is linked here is never written over:
 * it gets back what it held, where that is known. Nor is one with the name of a file that feeds a production
 * (`fed`), unless this browser reads that file and sees that it is another one. A name in `avoid` (lower
 * case) is only not offered.
 */
export async function saveNewWorkbook(bytes: Uint8Array, production: string, fed: readonly LinkedFile[], avoid: readonly string[] = []): Promise<{ handle: FileHandleLike } | { error: string }> {
  const picker = (window as unknown as { showSaveFilePicker: (o: unknown) => Promise<NewFileHandle> }).showSaveFilePicker;
  const copies: LinkedCopy[] = [];
  await Promise.race([linkedCopies(copies), new Promise<void>((resolve) => setTimeout(resolve, COPIES_MS))]);
  // A read that ends later may find the file already emptied, so only what is here now is given back.
  const held = new Map(copies.flatMap((c) => (c.bytes?.byteLength ? [[c.handle, c.bytes] as const] : [])));
  const suggestedName = freeFileName(production, new Set([...fed.map((f) => fileNameOf(f.config).toLowerCase()), ...avoid, ...copies.map((c) => c.handle.name.toLowerCase())]));
  let handle: NewFileHandle;
  try {
    handle = await picker({ suggestedName, excludeAcceptAllOption: true, types: [{ description: 'Excel workbook', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }] });
  } catch (error) {
    if ((error as { name?: string })?.name === 'AbortError') return { error: 'Nothing was saved or connected.' };
    return { error: 'The save window did not open. Press again.' };
  }
  const same = await Promise.all(copies.map(async (c) => Boolean(await handle.isSameEntry?.(c.handle).catch(() => false))));
  const found = copies.filter((_, i) => same[i]);
  const content = found.map((c) => held.get(c.handle)).find(Boolean);
  const linked = found.length > 0 || (await maybeFed(handle, fed));
  if (linked || !/\.xlsx$/i.test(handle.name)) {
    const why = linked ? `${handle.name} is linked to NoaCG already. Choose another name.` : 'Give the file a name that ends in .xlsx.';
    const back = content ? await writeWhole(handle, content).then(() => true, () => false) : false;
    return { error: back ? why : `${why} ${MAYBE_EMPTY}` };
  }
  try {
    await writeWhole(handle, bytes);
  } catch {
    return { error: `${handle.name} could not be saved. ${MAYBE_EMPTY}` };
  }
  return { handle };
}

/** Ask Chrome for permission to read the file again (needs the operator's click). */
export async function allowFile(file: LinkedFile): Promise<boolean> {
  const handle = await loadFileHandle(file);
  if (!handle?.requestPermission) return Boolean(handle);
  return (await handle.requestPermission({ mode: 'read' }).catch(() => 'denied')) === 'granted';
}
