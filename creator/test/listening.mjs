// Which programs of this computer wait for connections, and where. For the question whether an agent that Creator started
// can be reached from another computer.
import { execFile } from 'node:child_process';
import { descendants, programs } from '../src/programs.mjs';

const WINDOWS = process.platform === 'win32';
const run = (file, args) => new Promise((resolve) => { execFile(file, args, { windowsHide: true, timeout: 30_000, maxBuffer: 16e6 }, (_error, stdout) => resolve(stdout ?? '')); });
const lines = (text) => text.split(/\r?\n/).filter(Boolean);

/** Other programs on the network find a program by way of this port (mDNS). */
const FOUND_BY = 5353;

/** @returns {Promise<{ pid: number, at: string }[]>} `at` with the port, as "127.0.0.1:4096" */
async function places() {
  if (WINDOWS) {
    const say = (kind) => `${kind} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.OwningProcess) $($_.LocalAddress):$($_.LocalPort)" }`;
    const all = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `${say('Get-NetTCPConnection -State Listen')}; ${say(`Get-NetUDPEndpoint -LocalPort ${FOUND_BY}`)}`]);
    return lines(all).map((line) => /^(\d+) (\S+)$/.exec(line)).filter(Boolean).map(([, pid, at]) => ({ pid: Number(pid), at }));
  }
  if (process.platform === 'linux') {
    const all = await Promise.all([run('ss', ['-Hltnp']), run('ss', ['-Hlunp', `sport = :${FOUND_BY}`])]);
    return all.flatMap(lines).flatMap((line) => [...line.matchAll(/pid=(\d+)/g)].map(([, pid]) => ({ pid: Number(pid), at: line.split(/\s+/)[3] })));
  }
  const all = await Promise.all([run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn']), run('lsof', ['-nP', `-iUDP:${FOUND_BY}`, '-Fpn'])]);
  let pid = 0;
  return all.flatMap(lines).flatMap((line) => { if (line[0] === 'p') pid = Number(line.slice(1)); return line[0] === 'n' ? [{ pid, at: line.slice(1) }] : []; });
}

/** Every program with the one that started it, and on Windows when it began. */
async function parents() {
  if (WINDOWS) return await programs() ?? [];
  return lines(await run('ps', ['-A', '-o', 'pid=', '-o', 'ppid=', '-o', 'comm='])).map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map(([, pid, parent, name]) => ({ pid: Number(pid), parent: Number(parent), born: 0, name }));
}

/** Whether only this computer itself reaches it. */
export const onlyHere = (at) => /^(127\.\d+\.\d+\.\d+|\[?::1\]?|\[?::ffff:127\.\d+\.\d+\.\d+\]?|localhost)(%\w+)?:\d+$/.test(at);

/**
 * Looks again and again at what the programs listen on that this one started, and those with this name that somebody left
 * behind: a server can begin late, and go on without the one that began it.
 * @param {string} name in small letters
 * @returns {() => Promise<{ looks: number, itself: boolean, found: string[] }>} ends it. `itself` when it also saw a server of
 *  this very program, which tells that it can see one. `found` holds "name at place"
 */
export function watchListening(name) {
  const found = new Set();
  let [going, looks, itself] = [true, 0, false];
  const look = async () => {
    const [all, there] = [await parents(), await places()];
    // Windows keeps the number of a parent that has ended and gives it out again, so the times count too.
    const mine = new Set(descendants({ pid: process.pid, since: 0, ended: null }, all).map(({ pid }) => pid));
    looks += 1;
    for (const { pid, at } of there) {
      if (pid === process.pid) { itself = true; continue; }
      const called = all.find((one) => one.pid === pid)?.name ?? '?';
      if (mine.has(pid) || called.toLowerCase().includes(name)) found.add(`${called.split(/[\\/]/).at(-1)} at ${at}`);
    }
  };
  const all = (async () => { while (going) { await look(); await new Promise((resolve) => { setTimeout(resolve, 500); }); } })();
  return async () => { going = false; await all; return { looks, itself, found: [...found].sort() }; };
}
