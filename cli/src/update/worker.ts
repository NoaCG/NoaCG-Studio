// THE UPDATE PROCESS: fetches a newer Bridge and looks whether it is ours and starts on this computer. A process of its
// own at low priority, as the MIDI driver has one, so that nothing here can hold up the process that drives a show.
import { spawn } from 'node:child_process';
import { createWriteStream, promises as fs } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { fileOf, PROOF, type UpdateFiles } from './releases.js';
import { move, type Store } from './store.js';
import { TEST } from './test.js';

/** About eight megabits: small beside a studio's video, and about two minutes for the file. */
const PER_SECOND = 1024 * 1024;
/** A download that brings nothing for so long is given up. */
const QUIET = 60_000;
/** Far above any Bridge, so that a wrong file cannot fill the disk. */
const MOST = 1024 ** 3;
/** The opened Bridge's yes to `--update-check <version>`. Not 0, which an early end would give too. */
export const YES = 10;

export interface Job {
  files: UpdateFiles;
  /** The version that asks. */
  running: string;
  opened: { version: string; file: string };
}
export type FromWorker = { t: 'percent'; done: number } | { t: 'ready' } | { t: 'failed'; why: string };

interface How { perSecond?: number; quiet?: number; ends?: typeof ends }

/** Whether a program ends with this code within two minutes. The first start of a file can be slow. */
function ends(file: string, args: string[], code: number): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { stdio: 'ignore', windowsHide: true, timeout: 120_000 });
    child.once('error', () => resolve(false));
    child.once('exit', (its) => resolve(its === code));
  });
}

/** Fetches a version, unless it is there, and has it used from the next start on. Throws when it cannot be used. */
export async function getUpdate(store: Store, { files, running, opened }: Job, percent: (done: number) => void, how: How = {}): Promise<void> {
  const { version } = files;
  await store.tidy(running);
  if (!await store.proven(version)) await download(store, files, percent, how);
  const check = how.ends ?? ends;
  // The opened file decides at every start, with the keys that came with it.
  if (!await check(opened.file, ['--update-check', version], YES)) throw new Error('The Bridge that was opened does not accept it');
  // A computer that blocks unknown programs shows it now, and not before a show.
  if (!await check(store.exe(version), ['--help'], 0)) throw new Error('It does not start on this computer');
  await store.accept(version, opened.version);
}

async function download(store: Store, { version, from, size, proof }: UpdateFiles, percent: (done: number) => void, { perSecond = TEST?.perSecond ?? PER_SECOND, quiet = QUIET }: How): Promise<void> {
  if (!(size > 0 && size < MOST)) throw new Error('Not the size of a Bridge');
  const file = store.exe(version);
  const silence = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const heard = () => { clearTimeout(timer); timer = setTimeout(() => silence.abort(), quiet); };
  const ask = async (url: string) => {
    heard();
    const answer = await fetch(url, { signal: silence.signal });
    if (!answer.ok || !answer.body) throw new Error(`GitHub answered ${answer.status}`);
    return answer;
  };
  await fs.mkdir(store.folder, { recursive: true });
  try {
    const text = await (await ask(proof)).text();
    if (!store.ours(text, fileOf(version)).length) throw new Error('The proof is for another file');
    await fs.writeFile(file + PROOF, text);
    const body = (await ask(from)).body!;
    let free = 0;
    let had = 0;
    let told = -1;
    await pipeline(Readable.fromWeb(body as import('node:stream/web').ReadableStream), async function* held(parts: AsyncIterable<Buffer>) {
      for await (const part of parts) {
        had += part.length;
        if (had > size) throw new Error('More than was announced');
        // Each part waits for the one before it. Only a quarter of a second is caught up on, as Windows wakes a little late.
        const early = free - Date.now();
        if (early > 0) await wait(early);
        free = Math.max(free, Date.now() - 250) + (part.length / perSecond) * 1000;
        heard();
        const done = Math.floor((had / size) * 100);
        if (done !== told) percent(told = done);
        yield part;
      }
    }, createWriteStream(`${file}.part`, { mode: 0o755 }), { signal: silence.signal });
    await move(`${file}.part`, file);
    if (!await store.proven(version)) throw new Error('It is not the file that NoaCG made');
  } catch (error) {
    for (const end of ['', PROOF, '.part']) await fs.rm(file + end, { force: true }).catch(() => undefined);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** One at a time on this computer. Windows forgets the name when the process ends. */
const alone = () => new Promise<boolean>((resolve) => {
  if (process.platform !== 'win32') return resolve(true);
  const lock = createServer().once('error', () => resolve(false)).listen(`\\\\.\\pipe\\noacg-bridge-update-${os.userInfo().username}`, () => resolve(true));
  lock.unref();
});

/** The process itself: one job over the channel, one answer. It ends with the Bridge that started it. */
export async function runUpdateWorker(store: Store): Promise<void> {
  process.on('SIGINT', () => undefined);
  process.on('disconnect', () => process.exit());
  try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* then at the usual one */ }
  const say = (what: FromWorker) => new Promise<void>((resolve) => { process.send?.(what, () => resolve()); });
  const job = await new Promise<Job>((resolve) => { process.once('message', (said) => resolve(said as Job)); });
  try {
    if (!await alone()) throw new Error('Another NoaCG Bridge on this computer is getting it');
    await getUpdate(store, job, (done) => void say({ t: 'percent', done }));
    await say({ t: 'ready' });
  } catch (error) {
    await say({ t: 'failed', why: error instanceof Error ? error.message : String(error) });
  }
  process.exit();
}
