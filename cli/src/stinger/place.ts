// The stinger that is there already can be in use. So a new one is written whole beside it, where a
// full disk touches nothing, and only then takes its place.
//
// Every step is synchronous, so that Ctrl-C waits for the end instead of leaving half of each. The
// two names a file has on the way lie in its own folder, which can be on another disk than the one above it.
// If the computer goes off on the way, those names tell how far it came: the last file to lose
// `.noacg-new` ends the exchange, and from there on `.noacg-old` is only waste.

import fs from 'node:fs';
import path from 'node:path';

export interface Arriving {
  to: string;
  /** Writes it to the name it is given. */
  put: (file: string) => void;
}

const [NEW, OLD] = ['.noacg-new', '.noacg-old'];

const OPEN = ['EBUSY', 'EPERM', 'EACCES'];
const STOPS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

/** Puts all of `arriving` in place of `leaving` and of what has their names, or changes nothing. */
export function replaceFiles(arriving: Arriving[], leaving: string[], place: string): void {
  // With somebody listening, a stop is heard after this function and does not end the program in it.
  const listen = () => undefined;
  for (const stop of STOPS) process.on(stop, listen);
  try {
    exchange(arriving, leaving, place);
  } finally {
    for (const stop of STOPS) process.off(stop, listen);
  }
}

function exchange(arriving: Arriving[], leaving: string[], place: string): void {
  const all = arriving.map(({ to, put }) => ({ to: real(to), put }));
  const names = namesFor([...leaving, ...arriving.map(({ to }) => to)], place);
  remove(names.flatMap((file) => [file + OLD, file + NEW]));
  const earlier = names.filter((file) => fs.existsSync(file));
  const folder = earlier.find((file) => fs.statSync(file).isDirectory());
  if (folder) throw new Error(`${folder} is a folder, and the stinger needs that name. Give it another one.`);
  const moved: { from: string; to: string }[] = [];
  let at = '';
  let writing = false;
  try {
    for (at of earlier) fs.accessSync(at, fs.constants.W_OK);
    for (const { to, put } of all) {
      writing = true;
      put(to + NEW);
      flush(to + NEW);
      writing = false;
      at = to;
      if (earlier.includes(to)) fs.chmodSync(to + NEW, fs.statSync(to).mode);
    }
    const moves = [...earlier.map((file) => ({ from: file, to: file + OLD })), ...all.map(({ to }) => ({ from: to + NEW, to }))];
    for (const one of moves) {
      at = one.from.endsWith(NEW) ? one.to : one.from;
      move(one.from, one.to);
      moved.push(one);
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? '';
    const open = OPEN.includes(code) && !writing;
    const why = writing && OPEN.includes(code) ? `no new file can be made in its folder (${code})` : open ? `${path.basename(at)} is open in another program, or may not be changed (${code})` : e instanceof Error ? e.message : String(e);
    // Each by itself: one that cannot go back holds up no other.
    const stuck = moved.reverse().filter(({ from, to }) => {
      try {
        move(to, from);
        return false;
      } catch {
        return to.endsWith(OLD);
      }
    });
    // The new ones stay then, as the sign that this did not come to its end.
    if (stuck.length) throw new Error(`The stinger ${place} could not be replaced: ${why}. These earlier files could not go back to their names. Take "${OLD}" off them: ${stuck.map(({ to }) => to).join(', ')}`);
    remove(all.map(({ to }) => to + NEW));
    if (!earlier.length) throw new Error(`The stinger ${place} is not written: ${why}.`);
    throw new Error(`The earlier stinger ${place} is as it was, and the new one is not written: ${why}.${open ? ' Close it in the mixer, or take the stinger out there, and try again. Or give the new one another name.' : ''}`);
  }
  remove(earlier.map((file) => file + OLD));
}

/** The names of the stinger's files, whichever of the other two they lie under. Refuses when an earlier
 *  run was cut off while they changed places: which ones to keep, only the person can say. */
export function namesFor(files: string[], place: string): string[] {
  const names = files.map((file) => {
    const name = [NEW, OLD].reduce((one, end) => (one.endsWith(end) ? one.slice(0, -end.length) : one), file);
    const to = real(name);
    if (fs.lstatSync(name, { throwIfNoEntry: false })?.isSymbolicLink() && !fs.existsSync(path.dirname(to))) throw new Error(`${name} is a link to ${to}, and that folder is not there.`);
    return to;
  });
  const old = names.find((file) => fs.existsSync(file + OLD));
  // With none under its own name, the ones of before are all there is.
  if (old && (names.some((file) => fs.existsSync(file + NEW)) || !names.some((file) => fs.existsSync(file)))) {
    throw new Error(`An earlier run was cut off, so ${place} is in parts of two stingers. The names that end in "${OLD}", such as ${old + OLD}, are of the one before. Move what you want to keep to another folder, delete the rest, and try again. Or give the new one another name.`);
  }
  return [...new Set(names)];
}

/** Through links, to the file that the mixer reads, also when that is not there. */
function real(file: string): string {
  try {
    return fs.realpathSync(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || path.dirname(file) === file) return file;
    const folder = real(path.dirname(file));
    const link = fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ? fs.readlinkSync(file) : null;
    return link ? real(path.resolve(folder, link)) : path.join(folder, path.basename(file));
  }
}

/** Onto the disk before the names change, or a power cut leaves a whole name on half a file. */
function flush(file: string): void {
  const open = fs.openSync(file, 'r+');
  try {
    fs.fsyncSync(open);
  } catch (e) {
    // Some network disks have no such thing. Anything else is a disk that did not take it.
    if (!['EINVAL', 'ENOTSUP', 'ENOSYS'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
  } finally {
    fs.closeSync(open);
  }
}

/** A virus scanner opens a new file for a moment, which Windows refuses in the same words as a mixer. */
const TRIES = 6;
const rest = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);

function move(from: string, to: string): void {
  for (let tries = 1; ; tries++) {
    try {
      return fs.renameSync(from, to);
    } catch (e) {
      if (tries === TRIES || !OPEN.includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      rest();
    }
  }
}

/** What cannot be removed is no fault of the stinger's, which stands. The next one removes it. */
function remove(files: string[]): void {
  let left = files;
  for (let tries = 1; ; tries++) {
    left = left.filter((file) => {
      try {
        fs.rmSync(file, { force: true });
        return false;
      } catch {
        return true;
      }
    });
    if (!left.length || tries === TRIES) return;
    rest();
  }
}
