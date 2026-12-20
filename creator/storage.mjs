// One immutable revision per explicit save. The exclusive link is the
// compare-and-swap, also across two Creator processes using the same folder.
import { mkdir, readFile, writeFile, link, unlink, readdir, lstat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const fileName = (rev) => String(rev).padStart(10, '0') + '.json';
export function storage(root) {
  async function folder(id, create = false) {
    if (typeof id !== 'string' || !uuid.test(id)) throw new RequestError('Invalid project ID.');
    const dir = path.join(root, id);
    if (create) await mkdir(dir, { recursive: true, mode: 0o700 });
    if (!(await lstat(dir)).isDirectory()) throw new RequestError('Project folder unavailable.');
    return dir;
  }
  async function revisions(id) {
    const dir = await folder(id);
    return (await readdir(dir))
      .filter((f) => /^\d{10}\.json$/.test(f))
      .sort()
      .reverse()
      .map((f) => Number(f.slice(0, 10)));
  }
  async function load(id, rev) {
    const dir = await folder(id);
    const r = rev ?? (await revisions(id))[0];
    if (!Number.isSafeInteger(r) || r <= 0) throw new RequestError('Project revision unavailable.', 404);
    const file = path.join(dir, fileName(r));
    if (!(await lstat(file)).isFile()) throw new RequestError('Invalid project file.');
    const p = JSON.parse(await readFile(file, 'utf8'));
    if (p.id !== id || p.rev !== r) throw new RequestError('Inconsistent project revision.');
    return p;
  }
  async function list() {
    await mkdir(root, { recursive: true, mode: 0o700 });
    const projects = [];
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !uuid.test(entry.name)) continue;
      try {
        const { id, title, rev, graphics, updated } = await load(entry.name);
        projects.push({ id, title, rev, count: graphics.length, updated });
      } catch {
        projects.push({ id: entry.name, title: 'Unreadable project', broken: true });
      }
    }
    return projects.sort((a, b) => (b.updated || 0) - (a.updated || 0));
  }
  async function save(p) {
    if (
      !Array.isArray(p?.graphics) ||
      p.graphics.length > 100 ||
      typeof p.title !== 'string' ||
      !p.title.trim() ||
      p.title.length > 100 ||
      !Number.isSafeInteger(p.rev) ||
      p.rev < 0
    )
      throw new RequestError('Check the title, revision and graphics in this project.');
    const ids = new Set();
    for (const g of p.graphics) {
      if (
        !uuid.test(g.id) ||
        ids.has(g.id) ||
        !g.template ||
        !Array.isArray(g.template.fields) ||
        typeof g.template.html !== 'string'
      )
        throw new RequestError('Invalid graphic.');
      ids.add(g.id);
    }
    const dir = await folder(p.id, true);
    const conflict = new RequestError(
      'A newer revision exists. Reopen this project before editing further.',
      409,
    );
    if (p.rev !== ((await revisions(p.id))[0] || 0)) throw conflict;
    const next = { ...p, rev: p.rev + 1, updated: Date.now() };
    const temp = path.join(dir, randomUUID() + '.writing');
    await writeFile(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600, flush: true });
    try {
      await link(temp, path.join(dir, fileName(next.rev)));
    } catch (e) {
      if (e.code === 'EEXIST') throw conflict;
      throw e;
    } finally {
      await unlink(temp).catch(() => {});
    }
    return next;
  }
  return { list, load, save };
}
