// Keeps the person's API key out of the files that Claude's program writes. A command that was given the key can print it,
// and the program puts what was printed on the disk at once. So its own files are looked through while it works too.
import fs from 'node:fs';
import path from 'node:path';

const PART = 1024 * 1024;

/** The key as it can stand in a file, each with as many other letters. Windows' own shell writes two bytes for a letter. */
const formsOf = (secret) => ['utf8', 'utf16le'].map((kind) => [secret, '[your API key]'.padEnd(secret.length, '-').slice(0, secret.length)].map((text) => Buffer.from(text, kind)));

function* placesIn(bytes, key) {
  for (let at = bytes.indexOf(key); at !== -1; at = bytes.indexOf(key, at + key.length)) yield at;
}

/** Replaces the key in place: its program can be writing at the end of the same file. What changed meanwhile stays. */
function replace(file, spots) {
  const open = fs.openSync(file, 'r+');
  try {
    for (const [at, key, over] of spots) {
      const there = Buffer.alloc(key.length);
      fs.readSync(open, there, 0, there.length, at);
      if (there.equals(key)) fs.writeSync(open, over, 0, over.length, at);
    }
  } finally { fs.closeSync(open); }
}

/** One file, a part at each step. @returns {Generator<void, number>} how far it was read */
function* clean(file, forms, from = 0) {
  const both = Math.max(...forms.map(([key]) => key.length)) - 1; // the key can lie across two parts
  const part = Buffer.alloc(PART + both);
  const open = fs.openSync(file, 'r');
  try {
    for (let at = Math.max(0, from - both); ; at += PART) {
      const bytes = part.subarray(0, fs.readSync(open, part, 0, part.length, at));
      const spots = forms.flatMap(([key, over]) => [...placesIn(bytes, key)].map((place) => [at + place, key, over]));
      if (spots.length) replace(file, spots);
      if (bytes.length < part.length) return at + bytes.length;
      yield;
    }
  } finally { fs.closeSync(open); }
}

function filesIn(folder) {
  try {
    return fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => path.join(one.parentPath, one.name));
  } catch { return []; }
}

/** Takes the key out of every file there.
 *  @returns {string[]} the files that another program kept to itself */
export function wipeKey(folder, secret) {
  if (!secret) return [];
  const forms = formsOf(secret);
  return filesIn(folder).filter((file) => {
    try { for (const _ of clean(file, forms)); return false; } catch (error) { return error.code !== 'ENOENT'; }
  });
}

/** The same until it is done: Windows lets nobody change or delete some files while a program ends. Once at once, then
 *  each second for a minute. @param {string|null} [going] a folder that is to go as well */
export function wipeForGood(folder, secret, going = null, times = 60) {
  if (going) try { fs.rmSync(going, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the next time */ }
  const left = wipeKey(folder, secret).length > 0 || (going !== null && fs.existsSync(going));
  if (left && times > 0) setTimeout(() => wipeForGood(folder, secret, going, times - 1), 1000).unref();
}

/** Looks each second at what is new in the files there, and takes the key out.
 *  @returns {() => void} ends it */
export function guardKey(folders, secret, every = 1000) {
  const forms = formsOf(secret);
  const read = new Map(folders.flatMap(filesIn).map((file) => [file, fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0]));
  let over = false;
  const look = async () => {
    for (const file of over ? [] : folders.flatMap(filesIn)) {
      try {
        const { size } = fs.statSync(file);
        const before = read.get(file) ?? 0;
        if (size === before) continue;
        const work = clean(file, forms, size < before ? 0 : before);
        let step = work.next();
        // The window goes on between two parts.
        for (; !step.done && !over; step = work.next()) await new Promise(setImmediate);
        if (over) { work.return(); return; }
        read.set(file, step.value);
      } catch { /* gone, or the next time */ }
    }
    if (!over) setTimeout(look, every).unref();
  };
  setTimeout(look, every).unref();
  return () => { over = true; };
}
