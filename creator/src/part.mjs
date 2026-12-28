// The one part of the connection to Claude Code that is Anthropic's own and not free software. It does
// not come with Creator: a person gets it from the place where Anthropic publishes it, once, by a press
// of their own. It is always the version that package-lock.json names, with the same checksum.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const NAME = '@anthropic-ai/claude-agent-sdk';
const require = createRequire(import.meta.url);
const root = path.join(import.meta.dirname, '..');
const known = () => JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')).packages[`node_modules/${NAME}`];

/** Where the parts are kept. Creator's own folder, because its program folder is replaced by an update. */
let parts = null;
export function keepPartsIn(folder) { parts = folder; }
const base = () => parts && path.join(parts, `claude-agent-sdk-${known().version}`);
const inside = (folder) => path.join(folder, 'node_modules', ...NAME.split('/'));

/** On a developer's computer npm installed it. */
const installed = () => { try { require.resolve(NAME); return true; } catch { return false; } };
export const hasPart = () => installed() || Boolean(parts) && fs.existsSync(path.join(inside(base()), 'package.json'));

/** What Node needs so that the adapter finds the part where it is. */
export const partArgs = () => (installed() || !hasPart() ? [] : ['--import', new URL('part-hook.mjs', import.meta.url).href]);
export const partEnv = () => (installed() || !hasPart() ? {} : { NOACG_CREATOR_PART: path.join(base(), 'from.mjs') });

/** Windows, macOS and Linux all bring a `tar`. Git for Windows brings another one, which reads C: as a computer. */
export const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
function unpack(packed, folder) {
  return new Promise((resolve, reject) => {
    const child = spawn(TAR, ['-xz', '--strip-components=1', '-f', '-'], { cwd: folder, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`tar ended with ${code}`))));
    child.stdin.on('error', () => { /* its exit says why */ });
    child.stdin.end(packed);
  });
}

let getting = null;
/** Gets the part, unless it is there. Two presses are one. */
export function getPart({ fetch: ask = fetch } = {}) {
  getting ??= (hasPart() ? Promise.resolve() : fetchPart(base(), known(), ask)).finally(() => { getting = null; });
  return getting;
}

/** Downloads the part, checks it and puts it in its place.
 *  @param {string} folder where it goes. Others beside it are of earlier versions, and go
 *  @param {{ resolved: string, integrity: string }} one its row of package-lock.json */
export async function fetchPart(folder, { resolved, integrity }, ask) {
  let packed;
  try {
    const answer = await ask(resolved, { credentials: 'omit', signal: AbortSignal.timeout(120_000) });
    if (!answer.ok) throw new Error(`it answered ${answer.status}`);
    packed = Buffer.from(await answer.arrayBuffer());
  } catch (error) {
    throw new Error(`The part for Claude Code could not be downloaded from registry.npmjs.org. Check your internet connection and try again. (${error.message})`);
  }
  if (`sha512-${createHash('sha512').update(packed).digest('base64')}` !== integrity) throw new Error('The part for Claude Code that arrived is not the one Creator was tested with, so it was not used. Try again.');
  const all = path.dirname(folder);
  fs.mkdirSync(all, { recursive: true });
  const scratch = fs.mkdtempSync(path.join(all, 'new-'));
  try {
    fs.mkdirSync(inside(scratch), { recursive: true });
    await unpack(packed, inside(scratch));
    // Whole or not at all: it has its name only when everything is there.
    fs.rmSync(folder, { recursive: true, force: true });
    fs.renameSync(scratch, folder);
  } catch (error) {
    fs.rmSync(scratch, { recursive: true, force: true });
    throw new Error(`The part for Claude Code could not be unpacked. (${error.message})`);
  }
  for (const other of fs.readdirSync(all)) if (other !== path.basename(folder)) fs.rmSync(path.join(all, other), { recursive: true, force: true });
}
