// What a running Bridge knows about a newer version. It never changes, ends or restarts itself: a newer version is
// used from the next time that somebody opens Bridge (./launch.ts).
import { spawn, type ChildProcess } from 'node:child_process';
import type { BridgeUpdateWire } from '../playout/protocol.js';
import { read, releases, type GitHubRelease, type Newest } from './releases.js';
import type { Store } from './store.js';
import type { FromWorker, Job } from './worker.js';

const DAY = 24 * 60 * 60 * 1000;
/** The switch takes a version only when it has been public for so long. A bad one is withdrawn by then. */
const SETTLED = 3 * DAY;

interface How {
  version: string;
  opened: { version: string; file: string };
  store: Store;
  log: (line: string) => void;
  list?: (stop: AbortSignal) => Promise<GitHubRelease[] | null>;
  worker?: () => ChildProcess;
}

export class Updates {
  private newest: Newest | null = null;
  private now: Pick<BridgeUpdateWire, 'step' | 'percent'> = { step: 'link' };
  private withdrawn = false;
  private child: ChildProcess | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly stop = new AbortController();
  private told = '';

  constructor(private readonly how: How) {}

  /** After the Bridge listens, and once a day. */
  start(): void {
    void this.how.store.worked(this.how.version).catch(() => undefined);
    // Whatever GitHub answers, a Bridge that runs goes on.
    const look = () => void this.look().catch(() => undefined);
    look();
    this.timer = setInterval(look, DAY);
    this.timer.unref();
  }

  close(): void {
    this.stop.abort();
    if (this.timer) clearInterval(this.timer);
    this.child?.kill();
    this.child = null;
  }

  async view(): Promise<BridgeUpdateWire> {
    const { auto } = await this.how.store.read();
    return { version: this.how.version, opened: this.how.opened.version, newer: this.newest?.version ?? null, withdrawn: this.withdrawn, auto, ...this.now };
  }

  async look(): Promise<void> {
    if (this.child) return;
    const { version, store, log } = this.how;
    const list = await (this.how.list ?? releases)(this.stop.signal);
    if (!list || this.child || this.stop.signal.aborted) return;
    const { newest, withdrawn, known } = read(list, version);
    // GitHub's list ends somewhere: what is no longer in it stays withdrawn.
    const state = await store.change((was) => ({ withdrawn: [...was.withdrawn.filter((one) => !known.includes(one)), ...withdrawn] })).catch(() => store.read());
    if (this.stop.signal.aborted) return;
    this.newest = newest;
    this.withdrawn = withdrawn.includes(version) || state.withdrawn.includes(version);
    if (this.withdrawn) log(`this version, ${version}, was withdrawn because of a fault`);
    if (!newest) return void (this.now = { step: 'link' });
    const waits = await store.waits(state, newest.version, this.how.opened.version);
    this.now = { step: waits ? 'ready' : newest.files ? 'offered' : 'link' };
    if (this.told !== newest.version) log(`version ${newest.version} is out${waits ? ' and is used from the next start on' : '. Get it in NoaCG, in the Playout settings'}`);
    this.told = newest.version;
    if (state.auto) this.byItself(state.bad);
  }

  private byItself(bad: string[]): void {
    if (this.newest && this.now.step === 'offered' && !bad.includes(this.newest.version) && Date.now() - this.newest.published >= SETTLED) this.get();
  }

  async setAuto(auto: boolean): Promise<void> {
    const { bad } = await this.how.store.change(() => ({ auto }));
    if (auto) this.byItself(bad);
  }

  /** Gets the version that is offered. Goes on after the answer to the page. */
  get(): void {
    const { files, version = '' } = this.newest ?? {};
    if (!files || this.now.step !== 'offered' || this.stop.signal.aborted) return;
    const { log, opened, version: running } = this.how;
    this.now = { step: 'fetching', percent: 0 };
    let child: ChildProcess;
    const end = (step: 'ready' | 'link', line: string) => {
      if (this.child !== child) return;
      this.child = null;
      this.now = { step };
      log(line);
    };
    try {
      child = (this.how.worker ?? (() => spawn(process.execPath, ['--update-worker'], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true })))();
    } catch (error) {
      this.now = { step: 'link' };
      return log(`version ${version} could not be got: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.child = child;
    let came = false;
    child.on('message', (said: FromWorker) => {
      if (this.child !== child) return;
      if (said.t === 'percent') this.now = { step: 'fetching', percent: said.done };
      else if (said.t === 'ready') {
        came = true;
        // Written here, where the switch is written too: two processes would lose each other's change.
        void this.how.store.accept(version, opened.version).then(() => end('ready', `version ${version} is used from the next start on`), (error: Error) => end('link', `version ${version} could not be kept: ${error.message}`));
      }
      else end('link', `version ${version} could not be got: ${said.why}`);
    });
    child.once('error', (error) => end('link', `version ${version} could not be got: ${error.message}`));
    child.once('exit', () => setImmediate(() => { if (!came) end('link', `version ${version} could not be got`); }));
    child.send({ files, running, opened } satisfies Job, () => undefined);
  }
}
