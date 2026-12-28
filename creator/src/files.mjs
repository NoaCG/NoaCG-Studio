// What is in the project, measured by this program and never taken from the agent.
import fs from 'node:fs';
import path from 'node:path';

/** Every file under a folder with its bytes. A link is its target's name, never followed. An agent
 *  may be writing at this moment, and Windows then refuses for a while, so it tries again. */
export function snapshot(root, tries = 5) {
  try {
    return read(root);
  } catch (error) {
    if (tries <= 1) throw error;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    return snapshot(root, tries - 1);
  }
}

function read(root) {
  const files = new Map();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, entry.name);
      const name = path.relative(root, at).split(path.sep).join('/');
      if (entry.isDirectory()) walk(at);
      else if (entry.isSymbolicLink()) files.set(name, Buffer.from(`link to ${fs.readlinkSync(at)}`));
      else if (entry.isFile()) files.set(name, fs.readFileSync(at));
    }
  };
  walk(root);
  return files;
}

export function compare(before, after) {
  return {
    added: [...after.keys()].filter((name) => !before.has(name)),
    removed: [...before.keys()].filter((name) => !after.has(name)),
    changed: [...after.keys()].filter((name) => before.has(name) && !before.get(name).equals(after.get(name))),
  };
}

const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The old text may stay in some places, a comment for example, so both are accepted there. */
function sameButLabel(before, after, from, to) {
  const pieces = before.split(new RegExp(literal(from), 'gi'));
  let at = 0;
  for (const [i, piece] of pieces.entries()) {
    if (!after.startsWith(piece, at)) return false;
    at += piece.length;
    if (i === pieces.length - 1) break;
    const label = [from, to].find((one) => after.slice(at, at + one.length).toLowerCase() === one.toLowerCase());
    if (!label) return false;
    at += label.length;
  }
  return at === after.length;
}

/** Whether the only difference is the label, in one or more of its places. */
export function onlyLabel(before, after, from, to) {
  const { added, removed, changed } = compare(before, after);
  const other = changed.filter((name) => !sameButLabel(before.get(name).toString('latin1'), after.get(name).toString('latin1'), from, to));
  return { ok: changed.length > 0 && !other.length && !added.length && !removed.length, added, removed, changed, other };
}
