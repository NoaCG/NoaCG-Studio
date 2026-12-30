// Creator on Windows replaces itself with a newer version when the person presses Update, or by itself when that is
// turned on in the settings. While it runs it only fetches the installer and checks that it is ours (ours.mjs). The
// installer starts when the person closes Creator, and it changes nothing until the new version lies there whole and
// has shown that it starts (scripts/installer.nsi).
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { compare, filesOf, PROOF, releasesOf, setupOf } from './newer.mjs';
import { mustBeOurs, sumOf } from './ours.mjs';

/** After so many tries that did not lead to the new version, the person gets the link instead. */
const TRIES = 3;
/** Far above any installer of ours, so that a wrong file cannot fill the disk. */
const MOST = 1024 ** 3;

export class Updates {
  /** What stands in the notice: `newer` a version, `withdrawn` whether this one was. `step`: 'link' to get it by hand,
   *  'offered' to fetch it by a press, 'fetching', or 'ready' to install at the end. */
  release = { newer: null, withdrawn: false, step: 'link' };
  /** Off until the person turns it on in the settings. */
  #auto = false;
  /** The person asked for this version, whatever the switch says. */
  #asked = false;
  /** Where the newer version comes from. */
  #files = null;
  #work = Promise.resolve();
  #stop = new AbortController();

  /**
   * @param {object} options
   * @param {string} options.version the one that runs
   * @param {string} options.folder Creator's own, for the installer
   * @param {boolean} options.able whether this copy is one that the installer for Windows made
   * @param {(file: string, args: string[]) => Promise<void>} [options.launch]
   */
  constructor({ version, folder, able, fetch, onChange, launch = start, ours = mustBeOurs }) {
    Object.assign(this, { version, folder, able, fetch, onChange, launch, ours });
  }

  /** At the start. */
  async look(auto) {
    this.#auto = auto;
    const list = await releasesOf(this.fetch);
    if (!list) return;
    const { newer, withdrawn } = this.#compare(list);
    this.#files = newer && this.able ? filesOf(newer, list) : null;
    if (this.able) await this.#tidy(this.#files && newer);
    this.#set({ newer, withdrawn, step: this.#files && await this.#tried(newer) < TRIES ? 'offered' : 'link' });
    if (this.#auto) await this.get(false);
  }

  /** The switch in the settings. */
  async setAuto(auto) {
    this.#auto = auto;
    if (auto) await this.get(false);
    else if (!this.#asked && this.release.step === 'ready') this.#set({ step: 'offered' });
  }

  /** Fetches the newer version and checks it. */
  async get(asked = true) {
    this.#asked ||= asked;
    if (this.release.step !== 'offered') return;
    const { newer } = this.release;
    this.#set({ step: 'fetching' });
    const got = await (this.#work = this.#fetch(newer).then(() => true, () => false));
    // Turned off meanwhile: the file stays for a press.
    this.#set({ step: !got ? 'link' : this.#auto || this.#asked ? 'ready' : 'offered' });
  }

  /** Whether the version can be installed right now. One that was withdrawn since is deleted. */
  async stillGood() {
    const { newer, step } = this.release;
    if (step !== 'ready') return false;
    const list = await releasesOf(this.fetch);
    if (!list) return false;
    if (filesOf(newer, list)) return true;
    await this.#tidy(null);
    this.#set({ ...this.#compare(list), step: 'link' });
    return false;
  }

  /** When everything else has ended. Creator has to end right after it: the installer waits for that.
   *  @param {{ again: boolean, wanted?: () => boolean }} how again: open Creator afterwards; wanted: asked last of all
   *  @returns {Promise<boolean>} whether the installer runs */
  async install({ again, wanted = () => true }) {
    if (this.release.step === 'fetching') { this.#stop.abort(); await this.#work; }
    if (!await this.stillGood()) return false;
    const { newer } = this.release;
    const setup = path.join(this.folder, setupOf(newer));
    try { await this.#check(newer); } catch { await this.#tidy(null); return false; }
    if (!wanted()) return false;
    // Before it starts: whatever goes wrong then, there is no fourth time.
    await fs.writeFile(path.join(this.folder, 'tries.json'), JSON.stringify({ version: newer, count: await this.#tried(newer) + 1 }));
    return this.launch(setup, ['/S', '/UPDATE', ...(again ? ['/RUN'] : [])]).then(() => true, () => false);
  }

  /** Only the installer for Windows makes a copy that is able, so a test of that can run anywhere. */
  #compare(list) { return compare(this.version, list, this.able ? { platform: 'win32' } : {}); }

  #set(change) { this.release = { ...this.release, ...change }; this.onChange(); }

  /** How often this version was tried. The installer leaves the file "busy" when Creator was open again, which is
   *  nobody's fault and does not count. */
  async #tried(version) {
    const file = path.join(this.folder, 'tries.json');
    const said = await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => null);
    if (said?.version !== version || !Number.isInteger(said.count)) return 0;
    const busy = path.join(this.folder, 'busy');
    if (!await fs.access(busy).then(() => true, () => false)) return said.count;
    await fs.writeFile(file, JSON.stringify({ version, count: said.count - 1 }));
    await fs.rm(busy, { force: true });
    return said.count - 1;
  }

  /** Keeps the installer of one version or of none. One that still runs stays until the next start. */
  async #tidy(version) {
    const keep = ['tries.json', 'busy', ...(version ? [setupOf(version), setupOf(version) + PROOF] : [])];
    for (const name of await fs.readdir(this.folder).catch(() => [])) if (!keep.includes(name)) await fs.rm(path.join(this.folder, name), { recursive: true, force: true }).catch(() => {});
  }

  async #check(version) {
    const name = setupOf(version);
    const file = path.join(this.folder, name);
    this.ours(await fs.readFile(file + PROOF, 'utf8'), { name, sha256: await sumOf(file) });
  }

  async #fetch(version) {
    // From an earlier start.
    if (await this.#check(version).then(() => true, () => false)) return;
    const { name, from, size, proof } = this.#files;
    const file = path.join(this.folder, name);
    const ask = async (url) => {
      const answer = await this.fetch(url, { credentials: 'omit', signal: this.#stop.signal });
      if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
      return answer;
    };
    if (!(size > 0 && size < MOST)) throw new Error('Not the size of an installer');
    await fs.mkdir(this.folder, { recursive: true });
    try {
      await fs.writeFile(file + PROOF, await (await ask(proof)).text());
      let had = 0;
      await pipeline(Readable.fromWeb((await ask(from)).body), async function* counted(parts) {
        for await (const part of parts) { had += part.length; if (had > size) throw new Error('More than was announced'); yield part; }
      }, createWriteStream(`${file}.part`), { signal: this.#stop.signal });
      await fs.rename(`${file}.part`, file);
      await this.#check(version);
    } catch (error) {
      await this.#tidy(null);
      throw error;
    }
  }
}

/** On its own, so that it goes on when Creator has ended. */
function start(file, args) {
  return new Promise((resolve, reject) => {
    // Not in the folder of the program, which could not be moved then.
    const child = spawn(file, args, { cwd: path.dirname(file), detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
