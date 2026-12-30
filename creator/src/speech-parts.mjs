// What dictation on this computer needs: a speech engine and its model, about half a gigabyte. A person gets them by
// one press of their own. Each file has the checksum that speech.json names, or it is not used.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

/** Windows, macOS and Linux all bring a `tar`. Git for Windows brings another one, which reads C: as a computer. */
export const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

/** So long nothing may come before the connection counts as lost. */
const STALL = 30_000;
/** What stays free on the disk besides. */
const SPARE = 200 * 2 ** 20;

export class SpeechParts {
  #getting = null;
  #stop = null;
  #folder;
  #list;
  #fetch;
  #free;
  #stall;
  #pause;
  /** @param {{ folder: string, list: object, fetch?: typeof fetch, platform?: string, free?: (folder: string) => number, stall?: number, pause?: number }} parts
   *  `folder` is only for this: what is not of this version goes. `list` is speech.json */
  constructor({ folder, list, fetch: ask = fetch, platform = `${process.platform}-${process.arch}`, free = freeIn, stall = STALL, pause = 2000 }) {
    this.#folder = folder;
    this.#list = { ...list, engine: list.engine[platform] };
    this.#fetch = ask;
    this.#free = free;
    this.#stall = stall;
    this.#pause = pause;
  }

  /** Whether there is one for this kind of computer. */
  get can() { return Boolean(this.#list.engine && this.#list.model.from); }
  get #whole() { return path.join(this.#folder, this.#list.version); }
  get #scratch() { return `${this.#whole}.new`; }
  get has() { return this.can && fs.existsSync(this.#whole); }
  get model() { return path.join(this.#whole, 'model'); }
  get engine() { return path.join(this.#whole, 'engine'); }
  get getting() { return Boolean(this.#getting); }
  /** The bytes that come over the internet. */
  get size() { return this.#list.engine.packed + this.#list.model.files.reduce((sum, one) => sum + one.packed, 0); }

  /** Downloads what is missing. Two presses are one.
   *  @param {(done: number) => void} [tell] how many bytes are here */
  get(tell = () => {}) {
    if (this.has) return Promise.resolve();
    this.#getting ??= this.#get(tell).finally(() => { this.#getting = null; this.#stop = null; });
    return this.#getting;
  }

  /** Ends a download. What came stays, and the next one goes on from there. */
  stop() { this.#stop?.abort(); }

  /** Takes everything off this computer. */
  async remove() {
    this.stop();
    await this.#getting?.catch(() => {});
    await fs.promises.rm(this.#folder, { recursive: true, force: true, maxRetries: 5 });
  }

  /** The engine is a program, so nothing else may lie where it is loaded from, and it is looked at before each start. */
  async checkEngine() {
    const there = await fs.promises.readdir(this.engine).catch(() => []);
    const known = this.#list.engine.files;
    const right = there.length === Object.keys(known).length && (await Promise.all(there.map(async (name) => known[name] && await sumOf(path.join(this.engine, name)) === known[name]))).every(Boolean);
    if (right) return;
    // The model is large, and stays.
    await fs.promises.rm(this.engine, { recursive: true, force: true, maxRetries: 5 });
    await fs.promises.rename(this.#whole, this.#scratch);
    throw new Error('The speech engine on this computer is not the one that Creator downloaded, so it was not started. Press the microphone to download it again.');
  }

  async #get(tell) {
    const { signal } = this.#stop = new AbortController();
    const { model, engine } = this.#list;
    for (const other of await fs.promises.readdir(this.#folder).catch(() => [])) if (![this.#whole, this.#scratch].includes(path.join(this.#folder, other))) await fs.promises.rm(path.join(this.#folder, other), { recursive: true, force: true });
    await fs.promises.mkdir(path.join(this.#scratch, 'model'), { recursive: true });
    const jobs = [...model.files.map((one) => ({ ...one, url: model.from + one.name + '.gz', at: path.join(this.#scratch, 'model', one.name) })), { ...engine, at: path.join(this.#scratch, 'engine') }];
    const left = jobs.filter(({ at }) => !fs.existsSync(at));
    const needs = left.reduce((sum, one) => sum + one.bytes + one.packed - sizeOf(`${one.at}.part`), SPARE);
    const free = this.#free(this.#scratch);
    if (free < needs) throw new Error(`Dictation needs ${gb(needs)} on the disk, and ${gb(free)} is free. Make room and press the microphone again.`);
    let done = jobs.filter((one) => !left.includes(one)).reduce((sum, one) => sum + one.packed, 0);
    for (const one of left) {
      await this.#fetchOne(one, signal, (here) => tell(done + here));
      await this.#unpack(one);
      done += one.packed;
      tell(done);
    }
    signal.throwIfAborted();
    // Whole or not at all: it has its name only when everything is there.
    await fs.promises.rename(this.#scratch, this.#whole);
  }

  /** One file to the disk, from where it stopped the last time. */
  async #fetchOne({ url, at, packed, sum }, signal, tell) {
    const part = `${at}.part`;
    for (let lost = 0; sizeOf(part) < packed;) {
      const from = sizeOf(part);
      try {
        const quiet = new AbortController();
        let timer = setTimeout(() => quiet.abort(), this.#stall);
        try {
          const answer = await this.#fetch(url, { credentials: 'omit', signal: AbortSignal.any([signal, quiet.signal]), headers: from ? { range: `bytes=${from}-` } : {} });
          if (!answer.ok) throw new Error(`it answered ${answer.status}`);
          // Without a part of it the whole file comes again.
          let here = answer.status === 206 ? from : 0;
          // The sign-in page of a hotel, for example, must not take the place of what came already.
          const more = answer.headers.get('content-length');
          if (more && here + Number(more) !== packed) {
            await answer.body?.cancel();
            throw new Error('something else came in its place');
          }
          const count = new Transform({ transform: (bytes, _kind, next) => {
            clearTimeout(timer);
            timer = setTimeout(() => quiet.abort(), this.#stall);
            here += bytes.length;
            if (here > packed) return next(new Error('more came than belongs to it'));
            tell(here);
            next(null, bytes);
          } });
          await pipeline(Readable.fromWeb(answer.body), count, fs.createWriteStream(part, { flags: here ? 'a' : 'w' }));
          // Ended in peace, and too short: no part of the file, but something in its place.
          if (sizeOf(part) < packed) {
            await fs.promises.rm(part);
            throw new Error('something else came in its place');
          }
        } finally { clearTimeout(timer); }
      } catch (error) {
        signal.throwIfAborted();
        if (error.code === 'ENOSPC') throw new Error('The disk is full. Make room and press the microphone again. What came already is kept.');
        // As long as something came the connection is only bad.
        lost = sizeOf(part) > from ? 0 : lost + 1;
        if (lost > 3) throw new Error(`The download stopped. Check your internet connection and press the microphone again: it goes on where it was. (${error.message})`);
        await new Promise((resolve) => { setTimeout(resolve, this.#pause); });
        signal.throwIfAborted();
      }
    }
    if (await sumOf(part) === sum) return;
    await fs.promises.rm(part, { force: true });
    throw new Error('A file for dictation that arrived is not the one Creator was tested with, so it was not used. Press the microphone to try again.');
  }

  async #unpack({ at, files }) {
    const part = `${at}.part`;
    const scratch = `${at}.open`;
    await fs.promises.rm(scratch, { recursive: true, force: true });
    if (files) {
      await fs.promises.mkdir(scratch);
      await new Promise((resolve, reject) => {
        const child = spawn(TAR, ['-xzf', part, '--strip-components=1', '-C', scratch], { windowsHide: true, stdio: 'ignore' });
        child.once('error', reject);
        child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`The speech engine could not be unpacked. (tar ended with ${code})`))));
      });
      for (const name of await fs.promises.readdir(scratch)) if (!files[name]) await fs.promises.rm(path.join(scratch, name), { recursive: true });
    } else await pipeline(fs.createReadStream(part), createGunzip(), fs.createWriteStream(scratch));
    await fs.promises.rename(scratch, at);
    await fs.promises.rm(part);
  }
}

const sizeOf = (file) => fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
const gb = (bytes) => `${(bytes / 1e9).toFixed(1)} GB`;
function freeIn(folder) { const { bavail, bsize } = fs.statfsSync(folder); return bavail * bsize; }
export async function sumOf(file) {
  const sum = createHash('sha256');
  await pipeline(fs.createReadStream(file), sum);
  return sum.digest('hex');
}
