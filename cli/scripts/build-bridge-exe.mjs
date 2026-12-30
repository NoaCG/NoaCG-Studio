// Build NoaCG-Bridge-<version>.exe: `noacg bridge` as one Windows executable with Node inside
// (on a Mac or on Linux: NoaCG-Bridge-<version>-<system>.zip or .tar.gz, with the program in it)
// (docs/BRIDGE.md §6). Run from cli/ after `npm run build`:
//
//   node scripts/build-bridge-exe.mjs            # dist-exe/NoaCG-Bridge-<version>.exe + .sha256
//   node scripts/build-bridge-exe.mjs --no-check # skip the start-and-ask-/health proof
//
// THE AUDIO READER. NOACG_FFMPEG_DIR (or --ffmpeg-dir <dir>) names the output of
// cli/ffmpeg/build.sh for the exe's platform. Its ffmpeg and ffprobe go into the exe as
// single-executable assets with a manifest of their checksums (src/playout/audio/tools.ts), and
// the proof below then also measures a generated tone. Without one the exe is built with no audio
// reader, which a release refuses (--require-ffmpeg).
//
// THE MIDI DRIVER. The prebuilt native file of `@julusian/midi` (MIT, with RtMidi inside) for the
// exe's platform goes in the same way, with both licences beside it (src/playout/midiWorker.ts).
// The proof below has the exe unpack it, load it and read this computer's MIDI outputs.
//
// HOW. Node's single executable application support (node --experimental-sea-config): esbuild
// bundles src/playoutEntry.ts and everything it reaches into ONE CommonJS file, Node turns that
// into a preparation blob, the running node.exe is copied, and postject injects the blob into
// the copy. The result starts like any exe and runs the bundle. Only the bridge entry is
// bundled, so playwright-core and the MCP SDK never enter the file.
//
// WHAT IS PROVEN before this script reports success: the exe is started on a free port with
// --no-open --quiet, GET /health answers as NoaCG Bridge with the Bridge version this
// package.json carries (`bridgeVersion`, its own line, not the CLI's `version`), and the process
// is stopped. A build that produces a file which does not start is
// refused here rather than discovered by the person who downloaded it.
//
// Not done here: code signing. The copied node.exe's own signature is invalidated by the
// injection, and SmartScreen shows "Windows protected your PC" for an unsigned download
// (More info -> Run anyway). Signing needs an identity the project has to buy.
//
// ON A MAC the copy cannot run with a broken signature, so Node's own is taken off before the
// injection and an ad hoc one, which names nobody, is put on after it. macOS still blocks a copy
// downloaded in a browser until the person allows it once (docs/BRIDGE.md §6).

import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const option = (name) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
// ONLY FOR THE TEST OF UPDATES (test/updates-exe.mjs): another version, another folder, and a file with the
// list of releases and the Sigstore of that test. A release job gives none of them.
const outDir = path.resolve(option('--out') ?? path.join(root, 'dist-exe'));
const testUpdates = option('--test-updates');
const testCode = option('--test-code');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = option('--version') ?? pkg.bridgeVersion;
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error(`cli/package.json has no bridgeVersion to build (got ${JSON.stringify(version)})`);
const midiPackage = path.dirname(require.resolve('@julusian/midi/package.json'));
const midiDriver = path.join(midiPackage, 'prebuilds', `midi-${process.platform}-${process.arch}`, 'node-napi-v7.node');
const check = !process.argv.includes('--no-check');
const ffmpegDir = option('--ffmpeg-dir') ?? process.env.NOACG_FFMPEG_DIR;
if (process.argv.includes('--require-ffmpeg') && !ffmpegDir) throw new Error('--require-ffmpeg: set NOACG_FFMPEG_DIR or --ffmpeg-dir to the output of cli/ffmpeg/build.sh');
const programSuffix = process.platform === 'win32' ? '.exe' : '';
// No version in the name on a Mac: Finder would read the end of "0.19.0" as a file extension and not
// know what opens it. Without one it opens the program in Terminal.
const exeName = { win32: `NoaCG-Bridge-${version}.exe`, darwin: 'NoaCG-Bridge' }[process.platform] ?? 'noacg-bridge';
const mac = process.platform === 'darwin';
// The oldest macOS that Node 24 runs on.
const MAC_MINIMUM = '13.5';
if (mac && process.arch !== 'arm64') throw new Error('Node makes no single-file program for Intel Macs: build on Apple silicon.');

function step(name, fn) {
  process.stdout.write(`[bridge-exe] ${name}\n`);
  return fn();
}

function run(cmd, args, opts = {}) {
  // No shell: `process.execPath` lives under "Program Files", and a shell would split it at
  // the space. Every command here is an absolute path to an executable or a script file.
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: root, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} exited ${r.status}`);
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

// 1. One CommonJS file. `process.env.NOACG_BRIDGE_VERSION` is baked in because the bundle has
//    no package.json beside it to read its version from (src/config.ts reads this first).
const bundle = path.join(outDir, 'bridge.cjs');
step('bundle src/playoutEntry.ts with esbuild', () => {
  const esbuild = require('esbuild');
  esbuild.buildSync({
    entryPoints: [path.join(root, 'src', 'playoutEntry.ts')],
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    outfile: bundle,
    // Always set: an environment variable must not be able to give a released Bridge another list.
    define: { 'process.env.NOACG_BRIDGE_VERSION': JSON.stringify(version), 'process.env.NOACG_BRIDGE_TEST_UPDATES': JSON.stringify(testUpdates ? readFileSync(testUpdates, 'utf8') : '') },
    banner: { js: `// NoaCG Bridge ${version} - built from the @noacg/cli package. Source: https://github.com/NoaCG/NoaCG-Studio/tree/main/cli${testCode ? `\n${testCode}` : ''}` },
    logLevel: 'warning',
  });
});

// 2. The preparation blob.
const seaConfig = path.join(outDir, 'sea-config.json');
const blob = path.join(outDir, 'bridge.blob');
const midiLicense = path.join(outDir, 'midi-LICENSE.txt');
step('write the single-executable blob', () => {
  const assets = {};
  if (ffmpegDir) {
    const files = {};
    for (const name of ['ffmpeg', 'ffprobe']) {
      const file = path.resolve(ffmpegDir, name + programSuffix);
      if (!existsSync(file)) throw new Error(`${file} is missing: build it with cli/ffmpeg/build.sh`);
      assets[`ffmpeg/${name}`] = file;
      files[name] = createHash('sha256').update(readFileSync(file)).digest('hex');
    }
    const built = readFileSync(path.resolve(ffmpegDir, 'BUILD.txt'), 'utf8');
    const manifest = path.join(outDir, 'ffmpeg-manifest.json');
    writeFileSync(manifest, JSON.stringify({ version: /^FFmpeg (\S+)/.exec(built)?.[1] ?? 'unknown', files }));
    assets['ffmpeg/manifest.json'] = manifest;
  }
  assets['midi/midi.node'] = midiDriver;
  const rtmidi = /Copyright \(c\) [\d-]+ Gary P\. Scavone[\s\S]*?(?=\*\/)/.exec(readFileSync(path.join(midiPackage, 'vendor', 'rtmidi', 'RtMidi.h'), 'utf8'))?.[0];
  if (!rtmidi) throw new Error('RtMidi.h no longer opens with its licence: the exe must carry it');
  assets['midi/LICENSE.txt'] = midiLicense;
  writeFileSync(midiLicense, `@julusian/midi\n\n${readFileSync(path.join(midiPackage, 'LICENSE'), 'utf8').trim()}\n\nRtMidi\n\n${rtmidi.replace(/^ {4}/gm, '').trim()}\n`);
  writeFileSync(
    seaConfig,
    JSON.stringify({ main: bundle, output: blob, disableExperimentalSEAWarning: true, assets }, null, 2),
  );
  run(process.execPath, ['--experimental-sea-config', seaConfig]);
});

// 3. A copy of this node, with the blob injected.
const exe = path.join(outDir, exeName);
step(`copy ${path.basename(process.execPath)} and inject the blob`, () => {
  copyFileSync(process.execPath, exe);
  if (mac) run('/usr/bin/codesign', ['--remove-signature', exe]);
  const postject = require.resolve('postject/dist/cli.js');
  run(process.execPath, [
    postject,
    exe,
    'NODE_SEA_BLOB',
    blob,
    '--sentinel-fuse',
    'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
    ...(mac ? ['--macho-segment-name', 'NODE_SEA'] : []),
  ]);
  if (mac) {
    run('/usr/bin/codesign', ['--sign', '-', '--identifier', 'studio.noacg.bridge', exe]);
    run('/usr/bin/codesign', ['--verify', '--strict', exe]);
  }
});

if (mac) {
  step(`check that everything in it runs on macOS ${MAC_MINIMUM}`, () => {
    for (const file of [exe, midiDriver, ...(ffmpegDir ? ['ffmpeg', 'ffprobe'].map((name) => path.resolve(ffmpegDir, name)) : [])]) {
      const told = spawnSync('/usr/bin/xcrun', ['vtool', '-arch', 'arm64', '-show-build', file], { encoding: 'utf8' });
      const minimum = /^\s*(?:minos|version) (\d+(?:\.\d+)*)/m.exec(told.stdout ?? '')?.[1];
      if (!minimum) throw new Error(`${file} does not say which macOS it needs${told.stderr ? `: ${told.stderr}` : ''}`);
      if (minimum.localeCompare(MAC_MINIMUM, 'en', { numeric: true }) > 0) throw new Error(`${file} needs macOS ${minimum}`);
      process.stdout.write(`[bridge-exe] ${path.basename(file)}: macOS ${minimum} or later\n`);
    }
  });
}

// 4. What is downloaded, and its checksum beside it for the download page. On Windows that is the exe
//    itself; a browser drops a bare file's permission to run, so elsewhere it is an archive, which keeps it.
const system = `${mac ? 'macos' : process.platform}-${process.arch}`;
const downloadName = process.platform === 'win32' ? exeName : `NoaCG-Bridge-${version}-${system}.${mac ? 'zip' : 'tar.gz'}`;
const download = path.join(outDir, downloadName);
if (mac) run('/usr/bin/ditto', ['-c', '-k', '--norsrc', exe, download]);
else if (download !== exe) run('tar', ['-czf', download, '-C', outDir, exeName]);
const sha = createHash('sha256').update(readFileSync(download)).digest('hex');
writeFileSync(`${download}.sha256`, `${sha}  ${downloadName}\n`);

// 5. Prove it starts and answers as itself.
if (check) {
  await step('start the exe, ask /health and read the MIDI outputs', async () => {
    const port = 48000 + Math.floor(Math.random() * 1000);
    const token = randomUUID();
    // A fresh cache folder, so the proof unpacks the MIDI driver as a first use would.
    const home = path.join(outDir, 'midi-home');
    const child = spawn(exe, ['--no-open', '--quiet', '--port', String(port), '--token', token], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LOCALAPPDATA: home, XDG_CACHE_HOME: home } });
    let stderr = '';
    child.stderr.on('data', (c) => (stderr += c.toString()));
    try {
      let health = null;
      for (let i = 0; i < 40 && !health; i++) {
        await new Promise((r) => setTimeout(r, 250));
        try {
          const res = await fetch(`http://127.0.0.1:${port}/health`);
          health = await res.json();
        } catch {
          // Not up yet.
        }
      }
      if (!health) throw new Error(`the exe never answered /health on ${port}${stderr ? `\n${stderr}` : ''}`);
      if (health.agent !== 'noacg-bridge' || health.version !== version) {
        throw new Error(`/health answered ${JSON.stringify(health)}, expected agent noacg-bridge version ${version}`);
      }
      process.stdout.write(`[bridge-exe] /health: ${JSON.stringify(health)}\n`);
      if (!health.features?.includes('midi')) throw new Error('the exe does not offer MIDI');
      const ask = async (route, body) => (await fetch(`http://127.0.0.1:${port}${route}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
      const midi = await ask('/midi/ports', {});
      process.stdout.write(`[bridge-exe] /midi/ports: ${JSON.stringify(midi)}\n`);
      // A Linux machine without a sound system loads the driver and is then told by it that there is none.
      const noSoundSystem = process.platform === 'linux' && /Failed to initialise RtMidi/.test(midi.error?.detail ?? '');
      if (!Array.isArray(midi.ports) && !noSoundSystem) throw new Error('the exe could not load its MIDI driver');
      // Told, not required: a build machine's only output is a software synth with no sound card.
      if (midi.ports?.length) process.stdout.write(`[bridge-exe] /midi: ${JSON.stringify(await ask('/midi', { sendId: 'proof', port: midi.ports[0], message: { type: 'note-off', channel: 1, data1: 60, data2: 0 } }))}\n`);
    } finally {
      const ended = new Promise((r) => child.once('exit', r));
      child.kill();
      await ended;
      // Windows holds a loaded library until the MIDI process, which ends with the Bridge, is gone.
      rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    }
  });
  if (ffmpegDir) {
    step('measure a tone with the embedded audio reader', () => {
      // A stereo 997 Hz tone at -23 dBFS reads -23.0 LUFS (EBU Tech 3341, case 1).
      const rate = 48000;
      const frames = rate * 2;
      const data = Buffer.alloc(frames * 8);
      for (let i = 0; i < frames; i++) {
        const v = 10 ** (-23 / 20) * Math.sin((2 * Math.PI * 997 * i) / rate);
        data.writeFloatLE(v, i * 8);
        data.writeFloatLE(v, i * 8 + 4);
      }
      const head = Buffer.alloc(44);
      head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8);
      head.writeUInt32LE(16, 16); head.writeUInt16LE(3, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(rate, 24);
      head.writeUInt32LE(rate * 8, 28); head.writeUInt16LE(8, 32); head.writeUInt16LE(32, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
      const tone = path.join(outDir, 'tone-23.wav');
      writeFileSync(tone, Buffer.concat([head, data]));
      // A fresh cache folder, so the proof unpacks the programs as a first start would.
      const home = path.join(outDir, 'tools-home');
      const r = spawnSync(exe, ['--measure', tone], { encoding: 'utf8', env: { ...process.env, LOCALAPPDATA: home, XDG_CACHE_HOME: home, NOACG_FFMPEG_DIR: '' } });
      rmSync(tone, { force: true });
      rmSync(home, { recursive: true, force: true });
      const read = /^(-?[\d.]+) LUFS integrated, (-?[\d.]+) dBTP true peak/.exec(r.stdout ?? '');
      const near = (got, want, within) => got !== undefined && Math.abs(Number(got) - want) <= within;
      if (r.status !== 0 || !read || !near(read[1], -23, 0.1) || !near(read[2], -23, 0.2)) throw new Error(`--measure answered ${JSON.stringify(r.stdout || r.stderr)}, expected -23.0 LUFS (± 0.1) and -23.0 dBTP (± 0.2)`);
      process.stdout.write(`[bridge-exe] --measure: ${r.stdout}`);
    });
  }
}

for (const f of [bundle, blob, seaConfig, midiLicense, path.join(outDir, 'ffmpeg-manifest.json')]) if (existsSync(f)) rmSync(f);
const mb = (readFileSync(download).length / 1024 / 1024).toFixed(1);
process.stdout.write(`[bridge-exe] ${path.relative(root, download)} (${mb} MB, sha256 ${sha.slice(0, 12)}…) - NoaCG Bridge ${version}\n`);
