// The file that the operator opened starts the newer version that it got, in the same window, and waits for its end.
// Its own file is never changed, so whatever is wrong with a newer one, the opened one still runs.
//
// WHAT THE TWO SAY TO EACH OTHER is a promise for years: any later Bridge is started by an opened one of today. The
// flag HANDOVER, and over Node's own channel between a program and the one that it starts:
//   started one   { t: 'ready' }                      it can start, and has not taken the port yet
//                 { t: 'cannot', usage: boolean }     it can not; `usage`: because of an option
//   opened one    { t: 'go', version, file }          take the port. From here on the opened one never ends it
//   started one   { t: 'stopping' }                   it ends on purpose, which is no fault of the version
import { spawn, type ChildProcess } from 'node:child_process';
import type { Out } from '../output.js';
import { choose, type Store } from './store.js';

export const HANDOVER = '--handover';
/** How long a version may take until it can start, in seconds. Counted one by one, so that a computer that slept
 *  meanwhile does not count. A scanner can hold the first start of a file for a while. */
const PATIENCE = 30;
/** Ctrl+C, a closed window or the end of Windows ended it, as Windows writes them. */
const FROM_OUTSIDE = [0xc000013a, 0x40010004];

export type FromStarted = { t: 'ready' } | { t: 'cannot'; usage: boolean } | { t: 'stopping' };
export type FromOpened = { t: 'go'; version: string; file: string };

interface How {
  store: Store;
  /** The version of this file. */
  own: string;
  out: Out;
  start?: (file: string) => ChildProcess;
  patience?: number;
}

/** The exit code of the version that ran instead, or null when this file has to run itself. */
export async function runNewer({ store, own, out, start = (file) => spawn(file, [...process.argv.slice(2), HANDOVER], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'] }), patience = PATIENCE }: How): Promise<number | null> {
  let stopped = false;
  // The started one gets the same Ctrl+C and answers it. Closing the window ends both.
  const stop = () => { stopped = true; };
  process.on('SIGINT', stop);
  try {
    for (const version of choose(await store.read(), own)) {
      const proven = await store.proven(version);
      if (stopped) return 0;
      if (!proven) { await store.lost(version).catch(() => undefined); continue; }
      const ended = await run(() => start(store.exe(version)), { version: own, file: process.execPath }, patience);
      if (ended.kind === 'stopped') return 0;
      if (ended.kind === 'usage') return null;
      const crashed = ended.kind === 'ran' && !ended.purpose && ended.code !== 0 && !FROM_OUTSIDE.includes(ended.code);
      if (!stopped && (crashed || ended.kind === 'failed')) await store.failed(version).catch(() => undefined);
      if (ended.kind === 'ran') return ended.code;
      if (stopped) return 0;
      out.log(`[bridge] version ${version} did not start, so it is not used`);
    }
    return stopped ? 0 : null;
  } finally {
    process.off('SIGINT', stop);
  }
}

type Ended = { kind: 'failed' | 'usage' | 'stopped' } | { kind: 'ran'; code: number; purpose: boolean };

function run(start: () => ChildProcess, opened: { version: string; file: string }, patience: number): Promise<Ended> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = start();
    } catch {
      return resolve({ kind: 'failed' });
    }
    let went = false;
    let usage = false;
    let purpose = false;
    let left = patience;
    // Until it took the port nobody uses it, so it can be ended. Its end is waited for: the port has to be free.
    const clock = setInterval(() => { if ((left -= 1) <= 0) { clearInterval(clock); child.kill('SIGKILL'); } }, 1000);
    child.on('message', (said: FromStarted) => {
      if (said.t === 'ready' && !went) {
        went = true;
        clearInterval(clock);
        child.send({ t: 'go', ...opened } satisfies FromOpened, () => undefined);
      } else if (said.t === 'cannot') usage = said.usage;
      else if (said.t === 'stopping') purpose = true;
    });
    // It could not be started at all, as when a scanner took the file.
    child.once('error', () => { if (child.pid === undefined) { clearInterval(clock); resolve({ kind: 'failed' }); } });
    child.once('exit', (code) => {
      clearInterval(clock);
      // Its last message can still be on the way.
      setImmediate(() => resolve(went ? { kind: 'ran', code: code ?? 1, purpose } : { kind: usage ? 'usage' : FROM_OUTSIDE.includes(code ?? 1) ? 'stopped' : 'failed' }));
    });
  });
}

/** The other side: this process was started by an opened Bridge. */
export class Handover {
  private went = false;
  private readonly opened: Promise<FromOpened>;

  constructor(private readonly channel: Pick<NodeJS.Process, 'send' | 'on' | 'channel' | 'exit'> = process) {
    this.opened = new Promise((resolve) => { channel.on('message', (said) => { if ((said as FromOpened).t === 'go') resolve(said as FromOpened); }); });
  }

  private say(what: FromStarted): Promise<void> {
    return new Promise((resolve) => { if (!this.channel.send?.(what, () => resolve())) setTimeout(resolve, 1000).unref(); });
  }

  /** Everything is prepared. Ends when the opened one said go. */
  async ready(): Promise<{ version: string; file: string }> {
    void this.say({ t: 'ready' });
    const { version, file } = await this.opened;
    this.went = true;
    // From here on the server holds this process, not the opened one.
    this.channel.channel?.unref?.();
    return { version, file };
  }

  stopping(): void { void this.say({ t: 'stopping' }); }

  /** It cannot start: the opened one is told instead of the person. False when it has started already. */
  async cannot(usage: boolean): Promise<boolean> {
    if (this.went) return false;
    await this.say({ t: 'cannot', usage });
    return true;
  }
}
