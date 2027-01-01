// The programs that an agent started, and their end. An agent is a chain of programs, and one in the
// middle can end first: what it started then goes on without it. So they are looked up by their numbers
// and the time they began, never by name, and the person hears of one that does not end.
import { execFile } from 'node:child_process';
import path from 'node:path';

const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const run = (file, args) => new Promise((resolve) => { execFile(file, args, { windowsHide: true, timeout: 20_000, maxBuffer: 16e6 }, (error, stdout) => resolve(error ? null : stdout)); });

const POWERSHELL = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const EACH = 'Get-CimInstance Win32_Process | Where-Object CreationDate | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $([long]($_.CreationDate.ToUniversalTime() - [datetime]\'1970-01-01\').TotalMilliseconds) $($_.Name)" }';

/** Every program on this computer: its number, the one that started it, and what tells it from a later one
 *  with the same number. On Linux and macOS `parent` is the group. Null when the system does not say.
 *  @returns {Promise<{ pid: number, parent: number, born: number, name: string }[] | null>} */
export async function programs() {
  if (process.platform === 'win32') {
    const said = await run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', EACH]);
    return said && said.split(/\r?\n/).map((line) => /^(\d+) (\d+) (\d+) (.*)$/.exec(line)).filter(Boolean).map(([, pid, parent, born, name]) => ({ pid: Number(pid), parent: Number(parent), born: Number(born), name }));
  }
  const said = await run('ps', ['-A', '-o', 'pid=', '-o', 'pgid=', '-o', 'stat=', '-o', 'comm=']);
  return said && said.split('\n').map((line) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line)).filter((found) => found && !found[3].startsWith('Z')).map(([, pid, parent, , name]) => ({ pid: Number(pid), parent: Number(parent), born: 0, name: path.basename(name) }));
}

/** What belongs to one program among all of them.
 *  @param {{ pid: number, since: number, ended: number|null }} root `since` and `ended` in milliseconds
 *  @param {{ pid: number, parent: number, born: number, name: string }[]} all */
export function family({ pid, since, ended }, all) {
  if (process.platform !== 'win32') {
    const group = all.filter(({ parent }) => parent === pid);
    // Its number belongs to somebody else by now.
    return ended !== null && group.some((one) => one.pid === pid) ? [] : group;
  }
  return descendants({ pid, since, ended }, all);
}

/** The same for Windows, where each program only knows the number of the one that started it. */
export function descendants({ pid, since, ended }, all) {
  const root = ended === null ? all.find((one) => one.pid === pid && one.born >= since - 2000) : undefined;
  const found = root ? [root] : [];
  // A number is used again after a while: nothing starts before the one that started it.
  const add = (parent, from, to) => {
    for (const one of all) if (one.parent === parent && one.pid !== parent && one.born >= from && one.born <= to && !found.includes(one)) { found.push(one); add(one.pid, one.born, Infinity); }
  };
  add(pid, root?.born ?? since - 2000, ended === null ? Infinity : ended + 1000);
  return found;
}

/**
 * Ends a program and everything it started.
 * @param {{ pid: number, since: number, ended: number|null }} root read again each time: it can end meanwhile
 * @param {{ pid: number, born: number, name: string }[]} known what it had started before
 * @returns {Promise<string[]>} the names of those that still run
 */
export async function endAll(root, known = []) {
  const windows = process.platform === 'win32';
  const stop = async (pids) => {
    if (windows) await run('taskkill', ['/T', '/F', ...pids.flatMap((pid) => ['/pid', String(pid)])]);
    else try { process.kill(-root.pid, 'SIGKILL'); } catch { /* gone already */ }
  };
  if (root.ended === null) await stop([root.pid]);
  const mine = [...known];
  let silent = false;
  let left = [];
  for (let tries = 0; tries < 6; tries += 1) {
    if (tries) await later(tries * 200);
    const all = await programs();
    // A busy computer did not say in time. It is asked once more, because what goes on now would never end.
    if (!all && !silent) { silent = true; continue; }
    if (!all) return [];
    for (const one of family(root, all)) if (!mine.some(({ pid, born }) => pid === one.pid && born === one.born)) mine.push(one);
    left = windows ? all.filter((one) => mine.some(({ pid, born }) => pid === one.pid && born === one.born)) : family(root, all);
    if (!left.length) return [];
    await stop(left.map(({ pid }) => pid));
  }
  return [...new Set(left.map(({ name }) => name))];
}
