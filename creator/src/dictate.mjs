// Speech to text by the computer itself: it types what a person says where the cursor is. On Windows
// this is voice typing (the Windows key and H), on macOS its dictation. Creator hears nothing, keeps
// nothing and pays nothing. A second press ends it, as the keys do.
import { createRequire } from 'node:module';

const [WIN, H] = [0x5b, 0x48];
const UP = 2;
/** The size of Windows' INPUT record in a 64-bit program. */
export const RECORD = 40;

/** The Windows key and H, pressed and let go, as the records that Windows' SendInput takes. */
export function presses() {
  const keys = [[WIN, 0], [H, 0], [H, UP], [WIN, UP]];
  const records = Buffer.alloc(RECORD * keys.length);
  keys.forEach(([key, flags], i) => {
    records.writeUInt32LE(1, i * RECORD); // a key
    records.writeUInt16LE(key, i * RECORD + 8);
    records.writeUInt32LE(flags, i * RECORD + 12);
  });
  return records;
}

/** @param {{ sendActionToFirstResponder: (action: string) => void }} menu Electron's Menu */
export function dictation(menu, platform = process.platform, load = createRequire(import.meta.url)) {
  if (platform === 'darwin') return () => menu.sendActionToFirstResponder('startDictation:');
  if (platform !== 'win32') return null;
  return () => {
    const records = presses();
    const send = load('koffi').load('user32.dll').func('uint32_t __stdcall SendInput(uint32_t count, const void *records, int size)');
    if (send(records.length / RECORD, records, RECORD) !== records.length / RECORD) throw new Error('Windows did not start voice typing. Press the Windows key and H.');
  };
}
