import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs, type Stats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { VMIX_INPUT_KEY, vmixMediaKind, type ListItem, type VmixPlayer } from './protocol.js';
export { vmixMediaKind } from './protocol.js';

const run = promisify(execFile);
const WINDOWS = process.platform === 'win32';
const VIDEOS = path.join(homedir(), 'Videos');
export const VMIX_PLAYERS: readonly VmixPlayer[] = ['clips', 'audio'];
export const VMIX_PLAYER_TITLE: Record<VmixPlayer, string> = { clips: 'NoaCG Clips', audio: 'NoaCG Audio' };

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code;
const missing = (error: unknown) => errorCode(error) === 'ENOENT';
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

export class VmixMediaError extends Error {}
class VmixOutsideFolder extends VmixMediaError {}

export class VmixDeadline extends VmixMediaError {}
export class VmixPublicationUncertain extends VmixMediaError {}

const lookupTimeout = () => new VmixDeadline('Bridge could not finish checking the vMix media files within the action deadline.');
const writeTimeout = () => new VmixDeadline('Bridge could not publish the vMix setup within the request deadline.');
const publicationUncertain = () => new VmixPublicationUncertain('Bridge could not confirm the saved vMix setup. Wait for the save to finish, then check the setup before trying again.');

export async function withinVmixDeadline<T>(until: number, read: () => Promise<T>, expired: () => Error = lookupTimeout): Promise<T> {
  if (until === Infinity) return read();
  const remaining = until - Date.now();
  if (remaining <= 0) throw expired();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(expired()), remaining);
    });
    const result = await Promise.race([read(), timeout]);
    if (Date.now() >= until) throw expired();
    return result;
  } finally {
    clearTimeout(timer);
  }
}

const badPath = () => new VmixOutsideFolder('Use a path inside the vMix media folder.');
const unavailable = () => new VmixMediaError('NoaCG Bridge could not read or keep its vMix setup. Check vmix-setup.json.');

function safePart(part: string): boolean {
  return !!part && !/[<>:"\\|?*\p{Cc}\p{Cs}]/u.test(part) && !/[. ]$/.test(part) &&
    !/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\s*\.|$)/i.test(part);
}

export function vmixMediaName(name: string): boolean {
  return name.split('/').every(safePart);
}

export function sameVmixPath(a: string, b: string): boolean {
  return path.normalize(a) === path.normalize(b);
}

function relativeName(root: string, file: string): string | undefined {
  if (!path.isAbsolute(file)) return;
  const canonicalRoot = path.normalize(root);
  const prefix = canonicalRoot.endsWith(path.sep) ? canonicalRoot : canonicalRoot + path.sep;
  const canonicalFile = path.normalize(file);
  if (!canonicalFile.startsWith(prefix)) return;
  const name = canonicalFile.slice(prefix.length).split(path.sep).join('/');
  if (vmixMediaName(name)) return name;
}

interface VmixPlayerSetup {
  key: string;
  ready: boolean;
  /** This Bridge moved the player's volume or gain away from unity: the next Take resets it. */
  levelTouched?: true;
}
interface PortSetup {
  root?: string;
  players: Partial<Record<VmixPlayer, VmixPlayerSetup>>;
  adding: Partial<Record<VmixPlayer, true | string>>;
}
type Setup = Record<string, PortSetup>;

interface SetupPublication {
  port: number;
  /** `level`: only a note that a player's level was moved. No key or folder changes with it, so it
   *  leaves every reading sure. */
  scope: 'root' | 'level' | VmixPlayer;
  before: PortSetup;
  after: PortSetup;
  /** The whole setup being saved. */
  data: Setup;
}

function emptyPort(): PortSetup {
  return { players: {}, adding: {} };
}

function readSetup(text: string): Setup {
  const data: unknown = JSON.parse(text);
  if (!isRecord(data) || data.v !== 1 || !isRecord(data.ports)) throw unavailable();
  for (const port of Object.values(data.ports)) {
    if (!isRecord(port) || (port.root !== undefined && (typeof port.root !== 'string' || !path.isAbsolute(port.root))) ||
        !isRecord(port.players) || !isRecord(port.adding)) throw unavailable();
    const keys = new Set<string>();
    for (const [player, saved] of Object.entries(port.players)) {
      if ((player !== 'clips' && player !== 'audio') || !isRecord(saved) || typeof saved.key !== 'string' ||
          !VMIX_INPUT_KEY.test(saved.key) || typeof saved.ready !== 'boolean' || keys.has(saved.key.toLowerCase())) throw unavailable();
      keys.add(saved.key.toLowerCase());
    }
    for (const [player, pending] of Object.entries(port.adding)) {
      if ((player !== 'clips' && player !== 'audio') ||
          (pending !== true && (typeof pending !== 'string' || !VMIX_INPUT_KEY.test(pending)))) throw unavailable();
    }
  }
  return data.ports as Setup;
}

async function powershell(script: string, initial?: string, signal?: AbortSignal): Promise<string> {
  const executable = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await run(executable, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command',
    "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); " + script,
  ], {
    windowsHide: true,
    signal,
    timeout: initial === undefined ? 5000 : 0,
    env: { ...process.env, NOACG_VMX_PICKER_INITIAL: initial },
    maxBuffer: 65536,
  });
  return stdout.trimEnd();
}

async function windowsVideos(): Promise<string> {
  if (!WINDOWS) return VIDEOS;
  const folder = await powershell('[Environment]::GetFolderPath([Environment+SpecialFolder]::MyVideos, [Environment+SpecialFolderOption]::DoNotVerify)');
  return folder || VIDEOS;
}

async function windowsFolderPicker(initial: string, signal?: AbortSignal): Promise<string | undefined> {
  if (!WINDOWS) throw new VmixMediaError('Choose the media folder on the Windows computer running vMix.');
  const answer = await powershell([
    'Add-Type -AssemblyName System.Windows.Forms',
    '$owner = [Windows.Forms.Form]::new()',
    '$owner.TopMost = $true',
    "$owner.Text = 'NoaCG Bridge media folder'",
    "$owner.StartPosition = 'CenterScreen'",
    "$owner.FormBorderStyle = 'FixedDialog'",
    '$owner.ClientSize = [System.Drawing.Size]::new(300, 48)',
    '$picker = [Windows.Forms.FolderBrowserDialog]::new()',
    "$picker.Description = 'Choose the NoaCG vMix media folder'",
    '$picker.SelectedPath = $env:NOACG_VMX_PICKER_INITIAL',
    'try { $owner.Show(); $owner.Activate(); if ($picker.ShowDialog($owner) -eq [Windows.Forms.DialogResult]::OK) { ConvertTo-Json -Compress -InputObject $picker.SelectedPath } }',
    'finally { $picker.Dispose(); $owner.Dispose() }',
  ].join('\n'), initial, signal);
  return answer ? JSON.parse(answer) as string : undefined;
}

async function resolveChild(root: string, name: string, allowMissingLeaf = false): Promise<{ file: string; stat?: Stats }> {
  if (!vmixMediaName(name)) throw badPath();
  const parts = name.split('/');
  let parent = root;
  for (const [index, part] of parts.entries()) {
    const child = path.join(parent, part);
    const leaf = index === parts.length - 1;
    try {
      await fs.lstat(child);
    } catch (error) {
      if (allowMissingLeaf && leaf && missing(error)) return { file: child };
      throw error;
    }
    const file = await fs.realpath(child);
    if (!relativeName(root, file)) throw badPath();
    const stat = await fs.stat(file);
    if (leaf) return { file, stat };
    if (!stat.isDirectory()) throw badPath();
    parent = file;
  }
  throw badPath();
}

export function createVmixMedia(options: {
  file?: string;
  ownershipProblem?: () => string | undefined;
  defaultFolder?: () => Promise<string>;
  picker?: (initial: string, signal?: AbortSignal) => Promise<string | undefined>;
} = {}) {
  const { file, ownershipProblem } = options;
  let memory: Setup = {};
  let writes: Promise<unknown> = Promise.resolve();
  let publishing: SetupPublication | undefined;
  let closed = false;
  let picking = false;
  let pickerController: AbortController | undefined;
  let defaultFolder: Promise<string> | undefined;

  async function setups(): Promise<Setup> {
    if (!file) return memory;
    if (publishing?.scope === 'level') return publishing.data;
    try {
      return readSetup(await fs.readFile(file, 'utf8'));
    } catch (error) {
      if (missing(error)) return {};
      throw unavailable();
    }
  }

  /** The save under way that leaves this port's folder or player keys unsure. */
  const unsure = (port: number) => publishing?.port === port && publishing.scope !== 'level' ? publishing : undefined;

  async function setup(port: number): Promise<PortSetup> {
    if (unsure(port)) throw publicationUncertain();
    const current = (await setups())[port] ?? emptyPort();
    if (unsure(port)) throw publicationUncertain();
    return current;
  }

  function update(
    port: number, scope: SetupPublication['scope'], until: number, change: (previous: PortSetup) => PortSetup,
    signal?: AbortSignal,
  ): Promise<void> {
    let submitted = false;
    let expired = false;
    function check() {
      if (signal?.aborted) throw new VmixMediaError('The media folder picker was closed with Bridge.');
      if (closed) throw new VmixMediaError('Bridge closed before saving the vMix setup.');
      if (expired || Date.now() >= until) throw writeTimeout();
      const problem = ownershipProblem?.();
      if (problem) throw new VmixMediaError(problem);
    }
    // The writer tail includes any outstanding filesystem work even when its caller has timed out.
    const done = writes.then(async () => {
      check();
      const data = await setups();
      check();
      const before = data[port] ?? emptyPort();
      const after = change(before);
      if (after === before) return;
      const next = { ...data, [port]: after };
      if (!file) {
        memory = next;
        return;
      }
      const temp = file + '.' + randomUUID() + '.tmp';
      try {
        await fs.writeFile(temp, JSON.stringify({ v: 1, ports: next }) + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o600 });
        check();
        publishing = { port, scope, before, after, data: next };
        submitted = true;
        try {
          await fs.rename(temp, file);
        } catch (error) {
          submitted = false;
          throw error;
        } finally {
          publishing = undefined;
        }
      } catch (error) {
        await fs.rm(temp, { force: true }).catch(() => undefined);
        if (error instanceof VmixMediaError) throw error;
        throw unavailable();
      }
    });
    writes = done.catch(() => undefined);
    return withinVmixDeadline(until, () => done, () => {
      expired = true;
      return submitted ? publicationUncertain() : writeTimeout();
    });
  }

  const configuredFolder = () => defaultFolder ??= (options.defaultFolder ?? windowsVideos)().then(async dir => {
    if (!path.isAbsolute(dir)) throw badPath();
    return fs.realpath(dir).catch(error => {
      if (missing(error)) return dir;
      throw error;
    });
  }).catch(error => {
    defaultFolder = undefined;
    throw error;
  });

  async function folder(port: number): Promise<string> {
    const pendingRoot = () => publishing?.port === port && publishing.scope === 'root';
    if (pendingRoot()) throw publicationUncertain();
    const current = (await setups())[port]?.root;
    if (pendingRoot()) throw publicationUncertain();
    return current ?? configuredFolder();
  }

  async function root(port: number): Promise<string> {
    const dir = await folder(port);
    const canonical = await fs.realpath(dir);
    if (!sameVmixPath(dir, canonical) || !(await fs.stat(canonical)).isDirectory()) throw badPath();
    return canonical;
  }

  return {
    setup,
    folder,
    async playerSetups(port: number, player: VmixPlayer, recovery: boolean): Promise<readonly [PortSetup, PortSetup?]> {
      const pending = unsure(port);
      if (pending) {
        if (!recovery && (pending.scope === 'root' || pending.scope === player)) throw publicationUncertain();
        // An unrelated player may share an ownership check against the changed GUID.
        return [pending.before, pending.after];
      }
      return [await setup(port)];
    },
    close() {
      closed = true;
      pickerController?.abort();
    },

    markAdding(port: number, player: VmixPlayer, attempt: string, adding: boolean, until: number) {
      return update(port, player, until, previous => {
        const pending = { ...previous.adding };
        if (adding) {
          if (pending[player]) throw new VmixMediaError('A vMix player creation is already recorded. Check the input in vMix.');
          pending[player] = attempt;
        } else {
          if (pending[player] !== attempt) return previous;
          delete pending[player];
        }
        return { ...previous, adding: pending };
      });
    },

    keepPlayer(port: number, player: VmixPlayer, key: string, ready: boolean, until = Infinity) {
      return update(port, player, until, previous => {
        const adding = { ...previous.adding };
        delete adding[player];
        const kept = previous.players[player];
        const levelTouched = kept?.key === key && kept.levelTouched;
        return { ...previous, adding, players: { ...previous.players, [player]: { key, ready, ...(levelTouched ? { levelTouched } : {}) } } };
      });
    },

    /** Kept on disk, so a restarted Bridge still knows to reset the level. */
    keepLevelTouched(port: number, player: VmixPlayer, touched: boolean, until: number) {
      return update(port, 'level', until, previous => {
        const kept = previous.players[player];
        if (!kept || !!kept.levelTouched === touched) return previous;
        const { key, ready } = kept;
        return { ...previous, players: { ...previous.players, [player]: { key, ready, ...(touched ? { levelTouched: true as const } : {}) } } };
      });
    },

    async chooseFolder(
      port: number, publish: (save: (until: number) => Promise<string>) => Promise<string> = save => save(Infinity),
    ): Promise<{ mediaFolder: string; cancelled?: true }> {
      const problem = ownershipProblem?.();
      if (problem) throw new VmixMediaError(problem);
      if (picking) throw new VmixMediaError('The vMix media folder picker is already open.');
      picking = true;
      const controller = new AbortController();
      pickerController = controller;
      try {
        const current = await folder(port);
        const chosen = await (options.picker ?? windowsFolderPicker)(current, controller.signal);
        if (controller.signal.aborted) throw new VmixMediaError('The media folder picker was closed with Bridge.');
        if (chosen === undefined) return { mediaFolder: current, cancelled: true };
        if (!path.isAbsolute(chosen)) throw badPath();
        const canonical = await fs.realpath(chosen);
        if (!(await fs.stat(canonical)).isDirectory()) throw badPath();
        // The modal and path checks finish before this picker joins the port turn.
        const mediaFolder = await publish(async until => {
          await update(port, 'root', until, previous => ({ ...previous, root: canonical }), controller.signal);
          return canonical;
        });
        return { mediaFolder };
      } catch (error) {
        if (error instanceof VmixMediaError) throw error;
        throw new VmixMediaError('NoaCG Bridge could not open the folder picker or use the folder it selected.');
      } finally {
        picking = false;
        pickerController = undefined;
      }
    },

    async file(port: number, name: string): Promise<string> {
      try {
        const { file: resolved, stat } = await resolveChild(await root(port), name, true);
        if (stat && (!stat.isFile() || vmixMediaKind(resolved) !== vmixMediaKind(name))) throw badPath();
        return resolved;
      } catch (error) {
        if (error instanceof VmixMediaError) throw error;
        throw badPath();
      }
    },

    async relativeFile(port: number, file: string, strict = false): Promise<string | undefined> {
      const currentRoot = strict ? await root(port) : undefined;
      try {
        const dir = currentRoot ?? await root(port);
        if (!path.isAbsolute(file) || file.split(/[\\/]/).some(part => part === '.' || part === '..')) return;
        // Windows folds case in relative(). Treat that only as a candidate. Verify the root
        // from the actual reported path before resolving the candidate under our canonical root.
        const name = path.relative(dir, file).split(path.sep).join('/');
        if (!vmixMediaName(name)) return;
        let rawRoot = path.normalize(file);
        const levels = name.split('/').length;
        for (let level = 0; level < levels; level += 1) rawRoot = path.dirname(rawRoot);
        if (!sameVmixPath(dir, await fs.realpath(rawRoot))) return;
        const resolved = await resolveChild(dir, name);
        if (resolved.stat?.isFile()) return relativeName(dir, resolved.file);
      } catch (error) {
        // A player snapshot distinguishes a foreign or missing selection from I/O failure.
        if (strict && !(error instanceof VmixOutsideFolder) && !missing(error)) throw error;
      }
    },

    async playerSourceFile(port: number, name: string): Promise<string | undefined> {
      const dir = await root(port);
      try {
        const { file, stat } = await resolveChild(dir, name);
        return stat?.isFile() ? file : undefined;
      } catch (error) {
        if (!(error instanceof VmixOutsideFolder) && !missing(error)) throw error;
      }
    },

    async list(port: number, name = ''): Promise<ListItem[]> {
      if (name && !vmixMediaName(name)) throw badPath();
      let dir: string;
      try {
        dir = await root(port);
      } catch (error) {
        if (name === '' && missing(error)) return [];
        if (error instanceof VmixPublicationUncertain) throw error;
        throw badPath();
      }
      const browse = name === '' ? { file: dir } : await resolveChild(dir, name);
      if (browse.stat && !browse.stat.isDirectory()) throw badPath();
      let names: string[];
      try {
        names = await fs.readdir(browse.file);
      } catch {
        throw badPath();
      }
      const items: ListItem[] = [];
      for (const label of names.sort((a, b) => a.localeCompare(b))) {
        if (!safePart(label)) continue;
        const relative = name ? name + '/' + label : label;
        let child;
        try {
          child = await resolveChild(dir, relative);
        } catch {
          // A link outside the root or an entry removed during a list does not belong in the reply.
          continue;
        }
        const kind = child.stat?.isDirectory() ? 'folder' : child.stat?.isFile() ? vmixMediaKind(label) : undefined;
        if (!kind || (kind !== 'folder' && vmixMediaKind(child.file) !== kind)) continue;
        const time = kind === 'folder' ? undefined : await headerTime(child.file, child.stat!.size);
        items.push({ name: relative, path: relative, label, kind, ...time });
      }
      return items;
    },
  };
}

export type VmixMedia = ReturnType<typeof createVmixMedia>;
type MediaTime = Pick<ListItem, 'frames' | 'fps'>;
const MAX_HEADERS = 2048;

async function readAt(file: FileHandle, at: number, length: number): Promise<Buffer | undefined> {
  const data = Buffer.alloc(length);
  const { bytesRead } = await file.read(data, 0, length, at);
  if (bytesRead === length) return data;
}

async function wavTime(file: FileHandle, size: number): Promise<MediaTime | undefined> {
  const header = await readAt(file, 0, 12);
  if (header?.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WAVE') return;
  const end = header.readUInt32LE(4) + 8;
  if (end > size) return;
  let byteRate: number | undefined;
  let dataSize: number | undefined;
  for (let at = 12, count = 0; at + 8 <= end && count < MAX_HEADERS; count += 1) {
    const chunk = await readAt(file, at, 8);
    if (!chunk) return;
    const kind = chunk.toString('ascii', 0, 4);
    const length = chunk.readUInt32LE(4);
    const body = at + 8;
    if (body + length > end) return;
    if (kind === 'fmt ' && length >= 16) byteRate = (await readAt(file, body, 16))?.readUInt32LE(8);
    if (kind === 'data') dataSize = length;
    if (byteRate && dataSize !== undefined) return { frames: dataSize, fps: byteRate };
    at = body + length + length % 2;
  }
}

async function movieTime(file: FileHandle, size: number): Promise<MediaTime | undefined> {
  let at = 0;
  let end = size;
  let inMovie = false;
  let time: MediaTime | undefined;
  for (let count = 0; at + 8 <= end && count < MAX_HEADERS; count += 1) {
    const box = await readAt(file, at, 8);
    if (!box) return time;
    const kind = box.toString('ascii', 4, 8);
    let length = box.readUInt32BE();
    let header = 8;
    if (length === 1) {
      const extended = await readAt(file, at + header, 8);
      if (!extended) return time;
      length = Number(extended.readBigUInt64BE());
      header = 16;
    } else if (length === 0) length = end - at;
    if (!Number.isSafeInteger(length) || length < header || length > end - at) return time;
    if (kind === 'moov' && !inMovie) {
      inMovie = true;
      end = at + length;
      at += header;
    } else if (kind === 'mvhd' && inMovie) {
      if (length - header < 20) return;
      const body = await readAt(file, at + header, Math.min(length - header, 32));
      if (!body || (body[0] !== 0 && body[0] !== 1)) return;
      const long = body[0] === 1;
      if (long && body.length < 32) return;
      const fps = body.readUInt32BE(long ? 20 : 12);
      const frames = long ? Number(body.readBigUInt64BE(24)) : body.readUInt32BE(16);
      // These two fields carry a time base. The movie header does not contain a frame rate.
      if (fps && frames !== 0xffffffff && Number.isSafeInteger(frames)) time = { frames, fps };
      else return;
      at += length;
    } else if (kind === 'mvex' && inMovie) {
      // A fragmented movie: the header above may cover only its first fragment. The whole length,
      // where the file has it, is in the first box in here.
      const extended = await readAt(file, at + header, Math.min(length - header, 20));
      if (!time || !extended || extended.length < 16 || extended.toString('ascii', 4, 8) !== 'mehd') return;
      if (extended[8] === 1 && extended.length < 20) return;
      const frames = extended[8] === 1 ? Number(extended.readBigUInt64BE(12)) : extended.readUInt32BE(12);
      return frames && Number.isSafeInteger(frames) ? { frames, fps: time.fps } : undefined;
    } else at += length;
  }
  return time;
}

const ASF_HEADER = Buffer.from('3026b2758e66cf11a6d900aa0062ce6c', 'hex');
const ASF_FILE_PROPERTIES = Buffer.from('a1dcab8c47a9cf118ee400c00c205365', 'hex');

/** A WMV's play time, from the File Properties Object of its ASF header. */
async function asfTime(file: FileHandle, size: number): Promise<MediaTime | undefined> {
  const header = await readAt(file, 0, 30);
  if (!header || !header.subarray(0, 16).equals(ASF_HEADER)) return;
  const end = Math.min(size, Number(header.readBigUInt64LE(16)));
  for (let at = 30, count = 0; at + 24 <= end && count < MAX_HEADERS; count += 1) {
    const object = await readAt(file, at, 24);
    if (!object) return;
    const length = Number(object.readBigUInt64LE(16));
    if (!Number.isSafeInteger(length) || length < 24 || length > end - at) return;
    if (object.subarray(0, 16).equals(ASF_FILE_PROPERTIES)) {
      const body = length >= 104 ? await readAt(file, at, 104) : undefined;
      // A broadcast file was never closed, so its times are not valid.
      if (!body || body.readUInt32LE(88) & 1) return;
      // In units of 100 ns, and with the player's buffering time (ms) included.
      const frames = Math.round(Number(body.readBigUInt64LE(64)) / 10_000) - Number(body.readBigUInt64LE(80));
      return Number.isSafeInteger(frames) && frames > 0 ? { frames, fps: 1000 } : undefined;
    }
    at += length;
  }
}

/** A file's length from its own header, or nothing where the header does not say. */
export async function headerTime(name: string, size: number): Promise<MediaTime | undefined> {
  const ext = path.extname(name).toLowerCase();
  const read = ext === '.wav' ? wavTime : ext === '.wmv' ? asfTime : ['.mov', '.mp4', '.m4v', '.qt'].includes(ext) ? movieTime : undefined;
  if (!read) return;
  try {
    const file = await fs.open(name, 'r');
    try {
      return await read(file, size);
    } finally {
      await file.close();
    }
  } catch {
    // An unreadable or incomplete header does not keep the file out of the browser.
  }
}
