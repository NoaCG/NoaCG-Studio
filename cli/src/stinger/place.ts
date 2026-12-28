// The stinger that is there already can be in use. So a new one is written whole beside it, where a
// full disk touches nothing, and only then takes its place.
//
// Every step is synchronous, so that Ctrl-C waits for the end instead of leaving half of each. The
// two names a file has on the way lie in its own folder, which can be on another disk than the one above it.

import fs from 'node:fs';
import path from 'node:path';

export interface Arriving {
  to: string;
  /** Writes it to the name it is given. */
  put: (file: string) => void;
}

const [NEW, OLD] = ['.noacg-new', '.noacg-old'];
/** What a computer that went off on the way left behind: the name it had, and which of the two it is. */
export const LEFT_BEHIND = /^(.*)\.noacg-(new|old)$/;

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
  // Through a link, to the file that the mixer reads.
  const real = (file: string) => (fs.existsSync(file) ? fs.realpathSync(file) : path.join(realFolder(path.dirname(file)), path.basename(file)));
  const all = arriving.map(({ to, put }) => ({ to: real(to), put }));
  const names = [...new Set([...leaving.map(real), ...all.map(({ to }) => to)])];
  // The computer went off between the two moves: those are the earlier stinger.
  for (const file of names) if (fs.existsSync(file + OLD)) move(file + OLD, file);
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
    for (const { to } of all) remove(to + NEW);
    if (stuck.length) throw new Error(`The stinger ${place} could not be replaced: ${why}. These earlier files could not go back to their names. Take "${OLD}" off them: ${stuck.map(({ to }) => to).join(', ')}`);
    if (!earlier.length) throw new Error(`The stinger ${place} is not written: ${why}.`);
    throw new Error(`The earlier stinger ${place} is as it was, and the new one is not written: ${why}.${open ? ' Close it in the mixer, or take the stinger out there, and try again. Or give the new one another name.' : ''}`);
  }
  for (const file of earlier) remove(file + OLD);
}

const realFolder = (folder: string) => (fs.existsSync(folder) ? fs.realpathSync(folder) : folder);

/** A virus scanner opens a new file for a moment, which Windows refuses in the same words as a mixer. */
function move(from: string, to: string): void {
  for (let tries = 1; ; tries++) {
    try {
      return fs.renameSync(from, to);
    } catch (e) {
      if (tries === 6 || !OPEN.includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
}

/** One that Windows still holds stays under the name it has on the way, and the next stinger removes it. */
export function remove(file: string): void {
  try {
    fs.rmSync(file, { force: true });
  } catch {
    // As said above.
  }
}
