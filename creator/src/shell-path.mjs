// The folders where this person's own programs are. macOS and Linux start a program from the desktop with
// the system's folders alone, while Homebrew, npm and nvm add theirs in the settings of the shell. An agent
// from npm does not even start then, because it needs Node. So the person's own shell is asked, once.
import { execFile, spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const MARK = '--noacg-creator--';
const absolute = (list) => (list ?? '').split(path.delimiter).filter((folder) => path.isAbsolute(folder));

/** What a new terminal would have as its PATH, or null when the shell does not say.
 *  @param {string} shell the program, such as /bin/zsh */
export function askShell(shell, env = process.env, patience = 8000) {
  return new Promise((resolve) => {
    // Only PATH is read. As a session of its own, or an interactive shell would reach for a terminal.
    const child = spawn(shell, ['-ilc', `echo ${MARK}; /usr/bin/printenv PATH; echo ${MARK}`], { env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let said = '';
    const end = () => { clearTimeout(timer); resolve(said.split(MARK).length > 2 ? said.split(MARK)[1].trim() || null : null); };
    // The settings of a shell can start programs that stay. They end with it.
    const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it has just ended */ } child.stdout.destroy(); end(); }, patience);
    child.stdout.setEncoding('utf8').on('data', (text) => { said += text; if (said.split(MARK).length > 2) end(); });
    child.once('error', end);
    child.once('exit', () => setImmediate(end));
  });
}

/** The folders of a new terminal on Windows, as the settings of the person and of the computer have them now. A
 *  program that runs already keeps the ones that it started with. */
export async function askWindows(env = process.env, run = execFile) {
  const reg = path.win32.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  const read = (key) => new Promise((resolve) => {
    run(reg, ['query', key, '/v', 'Path'], { timeout: 8000, windowsHide: true }, (_error, stdout) => resolve(/^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/im.exec(stdout ?? '')?.[1] ?? ''));
  });
  const all = await Promise.all(['HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', 'HKCU\\Environment'].map(read));
  const known = new Map(Object.entries(env).map(([name, value]) => [name.toLowerCase(), value]));
  return all.join(';').split(';').map((folder) => folder.trim().replace(/%([^%]+)%/g, (whole, name) => known.get(name.toLowerCase()) ?? whole)).filter((folder) => path.win32.isAbsolute(folder));
}

/** Adds those folders to the PATH of this program, and so of every agent that it starts. */
export async function findPath(env = process.env, { platform = process.platform, shell = env.SHELL || os.userInfo().shell, ask = askShell, windows = askWindows } = {}) {
  if (platform === 'win32') {
    const name = Object.keys(env).find((one) => one.toLowerCase() === 'path') ?? 'Path';
    const have = (env[name] ?? '').split(';').filter(Boolean);
    const seen = new Set(have.map((folder) => folder.toLowerCase()));
    env[name] = [...have, ...(await windows(env)).filter((folder) => !seen.has(folder.toLowerCase()) && seen.add(folder.toLowerCase()))].join(';');
    return;
  }
  const known = path.isAbsolute(shell ?? '') ? await ask(shell, env) : null;
  const usual = platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : [];
  env.PATH = [...new Set([...absolute(known), ...absolute(env.PATH), ...usual])].join(path.delimiter);
}
