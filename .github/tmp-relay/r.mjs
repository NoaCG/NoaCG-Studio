import { spawn } from 'node:child_process'; import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'; import http from 'node:http'; import { tmpdir } from 'node:os'; import path from 'node:path';
const [shell, PORT, N] = [process.argv[2], +process.argv[3], +process.argv[4]];
const dir = mkdtempSync(path.join(tmpdir(), 'rr-')); cpSync('src/export/local-relay/relay.ps1', path.join(dir, 'relay.ps1'));
const portFile = path.join(dir, 'relay-port.txt');
const ping = (p, ms) => new Promise((r) => { const q = http.get({ host: 'localhost', port: p, path: '/relay/ping', agent: false, timeout: ms }, (x) => { let b = ''; x.on('data', (d) => (b += d)).on('end', () => r({ s: x.statusCode, ok: b.includes('"ok"') })); }); q.on('timeout', () => { r({ hang: 1 }); q.destroy(); }).on('error', (e) => r({ e: e.code })); });
const sum = { starts: 0, answered: 0, startsWithHang: 0, moved: 0, noAnswer: 0 }; const codes = {};
for (let i = 0; i < N; i++) {
  if (i % 2) rmSync(portFile, { force: true });
  const pr = spawn(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'relay.ps1'), '-Port', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let said = ''; pr.stdout.on('data', (d) => (said += d)); pr.stderr.on('data', (d) => (said += d));
  const end = Date.now() + 20000; let up = false, hung = 0; const all = [];
  while (Date.now() < end && !up) {
    for (let k = 0; k < 3; k++) all.push(ping(PORT, 8000).then((x) => { if (x.hang) hung++; if (x.ok) up = true; const c = x.e ?? x.s ?? 'hang'; codes[c] = (codes[c] ?? 0) + 1; }));
    await new Promise((r) => setTimeout(r, 3));
  }
  await Promise.all(all);
  let port; try { port = readFileSync(portFile, 'utf8'); } catch {}
  sum.starts++; if (up) sum.answered++; else sum.noAnswer++; if (hung) sum.startsWithHang++; if (port !== String(PORT)) sum.moved++;
  if (!up || hung || port !== String(PORT)) console.log('START', i, { up, hung, port }, said);
  const gone = new Promise((r) => pr.on('exit', r)); pr.kill(); await gone;
}
console.log(shell, JSON.stringify(sum), JSON.stringify(codes)); process.exit(0);
