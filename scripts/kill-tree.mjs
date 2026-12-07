// Stop a job and EVERYTHING it started, including processes that left its process group.
//
// The job queue spawns each job detached, so the job leads its own process group, and killing
// that group used to be the whole story. It is not: Playwright starts its `webServer` command
// detached too, so the e2e dev server (`sh -c npm run dev` -> vite) leads a group of its own.
// Killing the job's group with SIGKILL gave Playwright no chance to stop it, and the server was
// reparented to init still holding its port (#3045). Later runs on that port reused it and tested
// whatever source it had loaded first.
//
// So the tree is read BEFORE anything is killed (after, the children have been reparented and the
// link to the job is gone), and every group led by a process in that tree is killed, then every
// pid in it. A descendant cannot join a group outside the tree: the job is started with `setsid`
// (Node's `detached`), and a process can only join a group in its own session.
import { spawnSync } from 'node:child_process';

/** `ps` rows as `{ pid, ppid, pgid }`, or none when the table cannot be read. */
export function processTable() {
  const res = spawnSync('ps', ['-A', '-o', 'pid=,ppid=,pgid='], { encoding: 'utf8', windowsHide: true });
  if (res.status !== 0 || !res.stdout) return [];
  return res.stdout.split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter(([pid, ppid, pgid]) => pid > 0 && Number.isInteger(ppid) && pgid > 0)
    .map(([pid, ppid, pgid]) => ({ pid, ppid, pgid }));
}

/**
 * What to signal to stop `root` and everything below it: the process groups led from inside the
 * tree (the root's own first), then every pid in it, children before parents.
 */
export function killTargets(root, table) {
  const children = new Map();
  for (const row of table) {
    if (!children.has(row.ppid)) children.set(row.ppid, []);
    children.get(row.ppid).push(row);
  }
  const tree = [];
  const seen = new Set([root]);
  const queue = [root];
  while (queue.length) {
    for (const child of children.get(queue.shift()) ?? []) {
      if (seen.has(child.pid)) continue;
      seen.add(child.pid);
      tree.push(child);
      queue.push(child.pid);
    }
  }
  const groups = [root, ...new Set(tree.map((p) => p.pgid).filter((g) => g !== root && seen.has(g)))];
  return { groups, pids: [...tree.map((p) => p.pid).reverse(), root] };
}

/** SIGKILL `pid`'s whole tree. Never throws: a process already gone is the outcome wanted. */
export function killTree(pid, { platform = process.platform, table = processTable, kill = process.kill.bind(process) } = {}) {
  if (platform === 'win32') {
    // `taskkill /T` walks the tree by parent, which is all Windows has.
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  const { groups, pids } = killTargets(pid, table());
  const signal = (target) => { try { kill(target, 'SIGKILL'); } catch { /* already gone */ } };
  for (const group of groups) signal(-group);
  for (const each of pids) signal(each);
}
