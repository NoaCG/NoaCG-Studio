// Prove "Copy as" on real Windows shares: start a built Bridge, link a CasparCG server's media folder
// through a share, copy a file to its safe name, and look at the folder behind the share.
//
//   node scripts/media-share-proof/prove.mjs <Bridge program> [its arguments]
//
// .github/workflows/media-share-proof.yml makes the shares and the two Windows users, and signs in to
// each server name as one of them. CasparCG is a stand-in that lists what is in the folder.

import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { promises as fs, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fakeCaspar } from '../../test/_fakeCaspar.mjs';

if (process.platform !== 'win32') throw new Error('Run this on Windows.');
const [program, ...programArgs] = process.argv.slice(2);
if (!program) throw new Error('Name the Bridge to start.');
const NTFS = process.env.PROOF_NTFS;
const EXFAT = process.env.PROOF_EXFAT;
if (!NTFS || !EXFAT) throw new Error('PROOF_NTFS and PROOF_EXFAT name the folders behind the shares.');

const PART = '.noacg-copy-MAL_REPLAY.noacg-part';
const CLIP = 'mål replay ÅÄÖ.mov';
const say = (line) => process.stdout.write(`[media-share-proof] ${line}\n`);
const failures = [];
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures.push(what);
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}${ok ? '' : `, expected ${JSON.stringify(want)}`}`);
};
const sha = async (file) => createHash('sha256').update(await fs.readFile(file)).digest('hex').slice(0, 16);

/** A CasparCG that lists the media in `root`, read from its own disk, as the real one names it. */
async function casparOver(root) {
  const list = async (dir, prefix = '') => {
    const rows = [];
    for (const d of await fs.readdir(dir, { withFileTypes: true })) {
      if (d.isDirectory()) rows.push(...(await list(path.join(dir, d.name), `${prefix}${d.name}/`)));
      else if (d.name.endsWith('.mov')) rows.push(`"${(prefix + d.name.slice(0, -4)).toUpperCase()}"  MOVIE  ${(await fs.stat(path.join(dir, d.name))).size} 20261225120000 250 1/25`);
    }
    return rows;
  };
  return fakeCaspar((line, socket) => {
    if (line.startsWith('VERSION')) return '201 VERSION OK\r\n2.5.0.0 abc Stable\r\n';
    if (!line.startsWith('CLS')) return '400 ERROR\r\n';
    void list(root).then((rows) => socket.write(`200 CLS OK\r\n${rows.join('\r\n')}\r\n\r\n`));
    return undefined;
  });
}

/** A Bridge of its own: its settings and files go in `home`, never among this computer's. */
async function bridge(home) {
  const port = 48000 + Math.floor(Math.random() * 1000);
  const token = randomUUID();
  const child = spawn(program, [...programArgs, '--no-open', '--quiet', '--port', String(port), '--token', token], { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, APPDATA: home, LOCALAPPDATA: home } });
  const ask = async (route, body) => (await fetch(`http://127.0.0.1:${port}${route}`, body && { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  let health = null;
  for (let i = 0; i < 60 && !health; i++) {
    await wait(250);
    health = await ask('/health').catch(() => null);
  }
  if (!health) throw new Error('the Bridge never answered /health');
  const stop = async () => {
    const ended = new Promise((r) => child.once('exit', r));
    child.kill();
    await ended;
  };
  return { ask, health, stop };
}

/** The Windows user who owns `file`: who really wrote it. */
const owner = (file) => new Promise((resolve, reject) => {
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-Acl -LiteralPath $env:PROOF_FILE).Owner'], { env: { ...process.env, PROOF_FILE: file }, stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.on('error', reject);
  child.on('close', (code) => (code ? reject(new Error(`Get-Acl ended with ${code}`)) : resolve(out.trim().split('\\').at(-1))));
});

/** Whether the share itself can link files, which decides how the Bridge names a finished copy. */
async function canLink(share) {
  const [a, b] = ['link-a.tmp', 'link-b.tmp'].map((n) => path.join(share, n));
  await fs.writeFile(a, 'x');
  try {
    await fs.link(a, b);
    await fs.unlink(b);
    return 'yes';
  } catch (e) {
    return e.code;
  } finally {
    await fs.unlink(a);
  }
}

/** Link `share` as the folder of a server playing from `root`, and copy the clip. */
async function copyThrough(ask, share, root) {
  const dir = path.join(root, 'Kväll');
  const caspar = await casparOver(root);
  const target = { adapter: 'casparcg', host: '127.0.0.1', port: caspar.port };
  const seen = new Set();
  let looking = true;
  const watch = (async () => {
    while (looking) {
      for (const n of await fs.readdir(dir)) seen.add(n);
      await wait(2);
    }
  })();
  try {
    await ask('/connect', { target });
    const linked = await ask('/media-folder', { target, folder: share });
    let reply = await ask('/media/copy', { target, copy: { name: `Kväll/${CLIP.slice(0, -4)}`.toUpperCase(), to: 'MAL_REPLAY' } });
    for (let i = 0; i < 600 && reply.state === 'running'; i++) {
      await wait(100);
      reply = await ask('/media/copy-job', { target, id: reply.id });
    }
    return { folder: linked.check?.state ?? linked, reply, seen };
  } finally {
    looking = false;
    await watch;
    await caspar.close();
  }
}

/** A fresh media folder with one clip; what is inside it is as it was before Copy as. */
async function fresh(root) {
  const dir = path.join(root, 'Kväll');
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir);
  const clip = path.join(dir, CLIP);
  await fs.writeFile(clip, randomBytes(48 * 1024 * 1024));
  return { dir, clip, before: [await sha(clip), (await fs.stat(clip)).mtimeMs] };
}

const home = mkdtempSync(path.join(os.tmpdir(), 'noacg-share-proof-'));
const b = await bridge(home);
try {
  say(`NoaCG Bridge ${b.health.version}, ${os.version()} ${os.release()}`);

  // A user who may change the share.
  for (const [what, share, root, links] of [
    ['share address', '\\\\127.0.0.1\\noacg-media', NTFS, true],
    ['drive letter', 'P:\\', NTFS, true],
    ['share of a disk without links', '\\\\127.0.0.1\\noacg-exfat', EXFAT, false],
  ]) {
    say(`--- ${what}: ${share}`);
    const { dir, clip, before } = await fresh(root);
    const link = await canLink(share);
    say(`     hard links on it: ${link}`);
    check(`${what}: hard links work`, link === 'yes', links);
    const { folder, reply, seen } = await copyThrough(b.ask, share, root);
    check(`${what}: the folder is linked`, folder, 'linked');
    check(`${what}: the copy is done and the server lists it`, [reply.state, reply.listed, reply.copied, reply.problem], ['done', true, 'KVÄLL/MAL_REPLAY', undefined]);
    check(`${what}: it was written under the part name first`, seen.has(PART), true);
    check(`${what}: only the original and the copy are there`, (await fs.readdir(dir)).sort(), ['MAL_REPLAY.mov', CLIP]);
    check(`${what}: the original is unchanged`, [await sha(clip), (await fs.stat(clip)).mtimeMs], before);
    const copy = path.join(dir, 'MAL_REPLAY.mov');
    check(`${what}: the copy is the same`, await sha(copy).catch((e) => e.code), before[0]);
    // exFAT keeps no owners.
    if (root === NTFS) check(`${what}: the signed-in user wrote it`, await owner(copy), 'noacg-writer');
  }

  // A user who may only read: refused by the folder's own permissions, and by the share's.
  for (const [what, share] of [
    ['read-only user', '\\\\localhost\\noacg-media'],
    ['read-only share', '\\\\127.0.0.1\\noacg-media-read'],
  ]) {
    say(`--- ${what}: ${share}`);
    const { dir, clip, before } = await fresh(NTFS);
    const { folder, reply, seen } = await copyThrough(b.ask, share, NTFS);
    check(`${what}: the folder can still be linked`, folder, 'linked');
    check(`${what}: the copy is refused`, [reply.state, reply.problem?.code], ['failed', 'write-denied']);
    check(`${what}: the operator reads`, reply.problem?.detail, `Windows refused this user writing to ${share}\\Kväll. Sign in to the share as a user who may change it, then try again.`);
    check(`${what}: nothing else was ever there`, [...seen], [CLIP]);
    check(`${what}: only the original is there`, await fs.readdir(dir), [CLIP]);
    check(`${what}: the original is unchanged`, [await sha(clip), (await fs.stat(clip)).mtimeMs], before);
  }
} finally {
  await b.stop();
  rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
say(failures.length ? `${failures.length} failed: ${failures.join('; ')}` : 'all passed');
process.exit(failures.length ? 1 : 0);
