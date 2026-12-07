// Stop a job and EVERYTHING it started, including processes that left its process group.
//
// The job queue spawns each job detached, so the job leads its own process group, and killing
// that group used to be the whole story. It is not: Playwright starts its `webServer` command
// detached too, so the e2e dev server (`sh -c npm run dev` -> vite) leads a group of its own.
// Killing the job's group with SIGKILL gave Playwright no chance to stop it, and the server was
// reparented to init still holding its port (#3045). Later runs on that port reused it and tested
// whatever source it had loaded first.
//
// So the job's group is FROZEN first (SIGSTOP, so nothing in it can start a new group while we
// look), the tree is read (after a kill the children are reparented and the link is gone), and
// every group seen on a process in the tree is killed, then every pid. Every such group was made
// by a process of the tree: a group can only be joined inside its session, and the job and each
// detached descendant start sessions of their own, so no group outside the job is reached.
import { spawnSync } from 'node:child_process';

/** `ps` rows as `{ pid, ppid, pgid, startedAt }`, or none when the table cannot be read. */
export function processTable() {
  const res = spawnSync('ps', ['-A', '-o', 'pid=,ppid=,pgid=,etimes='], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  if (res.status !== 0 || !res.stdout) return [];
  const now = Date.now();
  return res.stdout.split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter(([pid, ppid, pgid, etimes]) => pid > 0 && Number.isInteger(ppid) && pgid > 0 && Number.isInteger(etimes))
    .map(([pid, ppid, pgid, etimes]) => ({ pid, ppid, pgid, startedAt: now - etimes * 1000 }));
}

/**
 * What to signal to stop `root` and everything below it: the process groups seen in the tree
 * (the root's own first), then every pid in it, children before parents.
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
  const groups = [root, ...new Set(tree.map((p) => p.pgid).filter((g) => g !== root))];
  return { groups, pids: [...tree.map((p) => p.pid).reverse(), root] };
}

/** A job's start is recorded just after its shell starts; this covers that gap and `etimes` grain, either way. */
const START_SLACK_MS = 5_000;

/**
 * SIGKILL `pid`'s whole tree. Never throws: a process already gone is the outcome wanted.
 *
 * `startedAt`, when given, is when the job was recorded as started, just after its shell was
 * spawned. A process at `pid` that started at any other time is not the job: the job died and its
 * pid went to another program (newer), or the record is not this process's at all (older). Either
 * way it is left alone.
 */
export function killTree(pid, { startedAt, platform = process.platform, table = processTable, kill = process.kill.bind(process), warn = console.error } = {}) {
  if (platform === 'win32') {
    // `taskkill /T` walks the tree by parent, which is all Windows has.
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  const signal = (target, name) => { try { kill(target, name); } catch { /* already gone */ } };
  let rows = table();
  const root = rows.find((r) => r.pid === pid);
  if (root && startedAt && Math.abs(root.startedAt - startedAt) > START_SLACK_MS) {
    warn(`  pid ${pid} did not start with its job - the pid was reused, so it is left alone`);
    return;
  }
  signal(-pid, 'SIGSTOP');
  if (rows.length) rows = table();
  else warn(`  could not read the process table - killing only process group ${pid}`);
  const { groups, pids } = killTargets(pid, rows);
  for (const group of groups) signal(-group, 'SIGKILL');
  for (const each of pids) signal(each, 'SIGKILL');
}
