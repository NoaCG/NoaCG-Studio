// The two parts of Claude that are Anthropic's own and not free software: its Agent SDK, and Claude Code itself. They do
// not come with Creator: a person gets them from the place where Anthropic publishes them, once, by a press of their own.
// They are always the versions that package-lock.json names, with the same checksums.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { patiently } from './history.mjs';
import { TAR } from './speech-parts.mjs';

const NAME = '@anthropic-ai/claude-agent-sdk';
const require = createRequire(import.meta.url);
const root = path.join(import.meta.dirname, '..');
const PROGRAM = `${NAME}-${process.platform}-${process.arch}`;
let rows = null;
/** The row of package-lock.json, or undefined: Claude Code does not exist for every kind of computer. */
const row = (name) => (rows ??= JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')).packages)[`node_modules/${name}`];

/** Where the parts are kept. Creator's own folder, because its program folder is replaced by an update. */
let parts = null;
export function keepPartsIn(folder) { parts = folder; }
const base = () => parts && path.join(parts, `claude-agent-sdk-${row(NAME).version}`);
const inside = (folder, name) => path.join(folder, 'node_modules', ...name.split('/'));
const there = (name) => Boolean(parts) && fs.existsSync(path.join(inside(base(), name), 'package.json'));
const program = (folder) => path.join(folder, process.platform === 'win32' ? 'claude.exe' : 'claude');

/** On a developer's computer npm installed it. */
const installed = (name) => { try { return path.dirname(require.resolve(`${name}/package.json`)); } catch { return null; } };
const sdk = () => { try { require.resolve(NAME); return true; } catch { return false; } };

/** Whether Anthropic makes Claude Code for this computer. */
export const canGetPart = () => Boolean(row(PROGRAM));
export const hasPart = () => (sdk() || there(NAME)) && Boolean(partProgram());
export const partVersion = () => row(NAME).version;
/** Claude Code itself, the copy that belongs to the SDK. */
export function partProgram() {
  const folder = there(PROGRAM) ? inside(base(), PROGRAM) : installed(PROGRAM);
  return folder && fs.existsSync(program(folder)) ? program(folder) : null;
}

/** What Node needs so that the adapter finds the SDK where it is. */
export const partArgs = () => (sdk() || !hasPart() ? [] : ['--import', new URL('part-hook.mjs', import.meta.url).href]);
export const partEnv = () => (sdk() || !hasPart() ? {} : { NOACG_CREATOR_PART: path.join(base(), 'from.mjs') });

function unpack(packed, folder) {
  return new Promise((resolve, reject) => {
    const child = spawn(TAR, ['-xz', '--strip-components=1', '-f', '-'], { cwd: folder, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`tar ended with ${code}`))));
    child.stdin.on('error', () => { /* its exit says why */ });
    fs.createReadStream(packed).on('error', reject).pipe(child.stdin);
  });
}

let getting = null;
/** Gets the parts, unless they are there. Two presses are one.
 *  @param {{ fetch?: typeof fetch, onProgress?: (part: number) => void }} [options] `part` goes from 0 to 1 */
export function getPart({ fetch: ask = fetch, onProgress } = {}) {
  getting ??= (hasPart() ? Promise.resolve() : fetchParts(base(), [NAME, PROGRAM].map((name) => ({ name, ...row(name) })), ask, onProgress)).finally(() => { getting = null; });
  return getting;
}

/** One file to the disk, with its checksum on the way. */
async function download({ resolved, integrity }, file, ask, onBytes) {
  const sum = createHash('sha512');
  const to = fs.createWriteStream(file, { flags: 'wx' });
  // A full disk can say so at any moment.
  let broke = null;
  to.on('error', (error) => { broke = error; });
  try {
    const stop = new AbortController();
    // Not a limit for all of it, which depends on the connection: only for one that has gone quiet.
    let quiet = setTimeout(() => stop.abort(new Error('nothing came for a minute')), 60_000);
    try {
      const answer = await ask(resolved, { credentials: 'omit', redirect: 'error', signal: stop.signal });
      if (!answer.ok) throw new Error(`it answered ${answer.status}`);
      const size = Number(answer.headers.get('content-length')) || 0;
      for await (const bytes of answer.body) {
        quiet.refresh();
        sum.update(bytes);
        onBytes(bytes.length, size);
        if (broke) throw broke;
        if (!to.write(bytes)) await once(to, 'drain');
      }
    } finally { clearTimeout(quiet); }
  } catch (error) {
    if (['ENOSPC', 'EDQUOT', 'EACCES', 'EPERM'].includes(error.code)) throw error;
    throw new Error(`Claude could not be downloaded from registry.npmjs.org. Check your internet connection and try again. (${error.message})`);
  } finally { await new Promise((resolve) => { if (broke) resolve(); to.once('close', resolve); to.end(); }); }
  if (broke) throw broke;
  if (`sha512-${sum.digest('base64')}` !== integrity) throw new Error('What arrived is not the version of Claude that Creator was tested with, so it was not used. Try again.');
}

/** Downloads the parts, checks them and puts them in their place.
 *  @param {string} folder where they go. Others beside it are of earlier versions, and go
 *  @param {{ name: string, resolved: string, integrity: string }[]} all their rows of package-lock.json */
export async function fetchParts(folder, all, ask, onProgress = () => {}) {
  if (all.some(({ integrity }) => !integrity)) throw new Error('Anthropic does not make Claude Code for this kind of computer.');
  const place = path.dirname(folder);
  fs.mkdirSync(place, { recursive: true });
  // What a try left behind that was cut off.
  for (const other of fs.readdirSync(place)) if (other.startsWith('new-')) fs.rmSync(path.join(place, other), { recursive: true, force: true });
  const scratch = fs.mkdtempSync(path.join(place, 'new-'));
  try {
    for (const [i, one] of all.entries()) {
      const packed = path.join(scratch, 'packed.tgz');
      let got = 0;
      // The last one is nearly all of it.
      await download(one, packed, ask, (bytes, size) => { got += bytes; if (i === all.length - 1 && size) onProgress(got / size); });
      fs.mkdirSync(inside(scratch, one.name), { recursive: true });
      try { await unpack(packed, inside(scratch, one.name)); } catch (error) { throw new Error(`Claude could not be unpacked. (${error.message})`); }
      fs.rmSync(packed);
    }
    // Whole or not at all: it has its name only when everything is there.
    fs.rmSync(folder, { recursive: true, force: true });
    await patiently(() => fs.promises.rename(scratch, folder));
  } catch (error) {
    fs.rmSync(scratch, { recursive: true, force: true });
    throw error;
  }
  // One that still runs stays until the next time.
  try { for (const other of fs.readdirSync(place)) if (other !== path.basename(folder)) fs.rmSync(path.join(place, other), { recursive: true, force: true }); } catch { /* only its room is lost */ }
}
