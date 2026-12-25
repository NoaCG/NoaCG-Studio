// Speech to text by the computer itself: it types what a person says where the cursor is. On Windows
// this is voice typing (the Windows key and H), on macOS its dictation. Creator hears nothing, keeps
// nothing and pays nothing. A second press ends it, as the keys do.
import { createRequire } from 'node:module';
import os from 'node:os';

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

/** What Windows 10 can write down. Windows 11 knows many more, and says itself when one is missing. */
const WINDOWS_10 = /^(zh-(CN|Hans)|en|fr|de|it|pt-BR|es)\b/i;

/** Why Windows 10 would refuse, or null. Its own message does not say what to do.
 *  @param {string} language of the keyboard, such as "fi-FI" */
export function refused(language, release = os.release()) {
  if (!language || Number(release.split('.')[2]) >= 22_000 || WINDOWS_10.test(language)) return null;
  const name = new Intl.DisplayNames('en', { type: 'language' }).of(language.split('-')[0]);
  return `Windows 10 cannot write down ${name}. To dictate in English, change the keyboard to English with the Windows key and Space, and press the microphone again.`;
}

/** The language of the keyboard that this window uses now. */
function keyboard(load) {
  const koffi = load('koffi');
  const layout = koffi.load('user32.dll').func('uintptr_t __stdcall GetKeyboardLayout(uint32_t thread)')(0);
  const name = Buffer.alloc(170);
  const length = koffi.load('kernel32.dll').func('int __stdcall LCIDToLocaleName(uint32_t locale, void *name, int size, uint32_t flags)')(Number(BigInt(layout) & 0xffffn), name, 85, 0);
  return name.toString('utf16le', 0, Math.max(0, length - 1) * 2);
}

/** @param {{ sendActionToFirstResponder: (action: string) => void }} menu Electron's Menu */
export function dictation(menu, platform = process.platform, load = createRequire(import.meta.url), language = () => keyboard(load)) {
  if (platform === 'darwin') return () => menu.sendActionToFirstResponder('startDictation:');
  if (platform !== 'win32') return null;
  return () => {
    let why = null;
    // Not known: then Windows tells it itself.
    try { why = refused(language()); } catch { /* pressed anyway */ }
    if (why) throw new Error(why);
    const records = presses();
    const send = load('koffi').load('user32.dll').func('uint32_t __stdcall SendInput(uint32_t count, const void *records, int size)');
    if (send(records.length / RECORD, records, RECORD) !== records.length / RECORD) throw new Error('Windows did not start voice typing. Press the Windows key and H.');
  };
}
