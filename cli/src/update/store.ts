// The versions that a Bridge got by itself, and what is remembered about them. They have a folder of their own: beside
// it lie the audio reader and the MIDI driver of the running Bridge, which no clean-up may touch.
//
// AN OLDER BRIDGE READS WHAT A NEWER ONE WROTE. The file that the operator opened stays the same for years, and it
// chooses at every start what runs. So the names and meanings here are a promise: add fields, never change one.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { toolsHome } from '../playout/audio/tools.js';
import { sumOf, sumsOfOurs } from './ours.js';
import { after, fileOf, PROOF } from './releases.js';

export interface Kept {
  version: string;
  /** The version of the file that the operator opened when this one was got. Somebody who opens an older file on
   *  purpose gets that one. */
  opened: string;
  /** It has listened at least once. */
  worked?: boolean;
}
export interface State {
  /** The switch "Update Bridge automatically". */
  auto: boolean;
  /** The newest one that the person accepted, used from the next start on. */
  next?: Kept;
  /** The one before it, which worked. */
  good?: Kept;
  /** Versions that did not start or that crashed. Pressing Update tries one again. */
  bad: string[];
  withdrawn: string[];
}

const texts = (list: unknown) => (Array.isArray(list) ? list.filter((one) => typeof one === 'string') : []);
const kept = (one: unknown) => (typeof (one as Kept)?.version === 'string' && typeof (one as Kept).opened === 'string' ? (one as Kept) : undefined);

/** A virus scanner can hold a new file for a moment, and Windows then refuses. */
export async function move(from: string, to: string): Promise<void> {
  for (let left = 20; ; left -= 1) {
    try { return await fs.rename(from, to); } catch (error) {
      if (!left || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await wait(250);
    }
  }
}

export class Store {
  constructor(readonly folder: string = toolsHome(process.env, process.platform, 'update'), readonly ours: typeof sumsOfOurs = sumsOfOurs) {}

  /** One change after the other. */
  private last: Promise<unknown> = Promise.resolve();

  private get file() { return path.join(this.folder, 'state.json'); }
  exe(version: string) { return path.join(this.folder, fileOf(version)); }

  async read(): Promise<State> {
    const said = await fs.readFile(this.file, 'utf8').then((text) => JSON.parse(text) as Record<string, unknown>).catch(() => null);
    return { ...said, auto: said?.auto === true, next: kept(said?.next), good: kept(said?.good), bad: texts(said?.bad), withdrawn: texts(said?.withdrawn) };
  }

  /** Written beside, then renamed: two Bridges can run at once, and neither ever reads half a file. */
  change(how: (state: State) => Partial<State>): Promise<State> {
    const done = this.last.then(() => this.write(how));
    this.last = done.catch(() => undefined);
    return done;
  }

  private async write(how: (state: State) => Partial<State>): Promise<State> {
    const now = await this.read();
    const state = { ...now, ...how(now) };
    await fs.mkdir(this.folder, { recursive: true });
    const beside = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(beside, JSON.stringify(state));
    await move(beside, this.file);
    return state;
  }

  /** From the next start on this version runs, and the one that it replaces stays for when it does not. */
  accept(version: string, opened: string): Promise<State> {
    return this.change(({ next, good, bad }) => ({
      next: { version, opened },
      good: next?.worked && next.version !== version && !bad.includes(next.version) ? next : good,
      bad: bad.filter((one) => one !== version),
    }));
  }

  worked(version: string) { return this.change(({ next }) => (next?.version === version ? { next: { ...next, worked: true } } : {})); }
  failed(version: string) { return this.change(({ bad }) => ({ bad: [...bad.filter((one) => one !== version), version].slice(-20) })); }

  /** Its file is gone or damaged, so it is offered again. */
  lost(version: string) { return this.change(({ next }) => (next?.version === version ? { next: undefined } : {})); }

  /** Whether this version is what the opened file starts next time, as far as a quick look can tell. */
  async waits(state: State, version: string, opened: string): Promise<boolean> {
    return choose(state, opened)[0] === version && (await Promise.all(['', PROOF].map((end) => fs.access(this.exe(version) + end).then(() => true, () => false)))).every(Boolean);
  }

  /** Whether the file of this version is there and ours. */
  async proven(version: string): Promise<boolean> {
    try {
      const file = this.exe(version);
      return this.ours(await fs.readFile(file + PROOF, 'utf8'), fileOf(version)).includes(await sumOf(file));
    } catch {
      return false;
    }
  }

  /** Removes what nobody needs any more, and nothing outside this folder. A file in use stays until the next time. */
  async tidy(running: string): Promise<void> {
    const { next, good } = await this.read();
    const keep = new Set([running, next?.version, good?.version].flatMap((version) => (version ? [fileOf(version), fileOf(version) + PROOF] : [])));
    for (const name of await fs.readdir(this.folder).catch(() => [])) if (!keep.has(name) && !name.startsWith('state.json')) await fs.rm(path.join(this.folder, name), { force: true }).catch(() => undefined);
  }
}

/** Which versions the opened file starts instead of itself, the first one that works. */
export function choose({ next, good, bad, withdrawn }: State, own: string): string[] {
  const list = [next, good].filter((one): one is Kept => !!one && after(one.version, own) && !after(one.opened, own) && !bad.includes(one.version) && !withdrawn.includes(one.version));
  return [...new Set(list.map(({ version }) => version))];
}
