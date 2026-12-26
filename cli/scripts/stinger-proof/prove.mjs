#!/usr/bin/env node
// Play a stinger in the real OBS or CasparCG on this Windows computer and read the recording frame
// by frame. The movie is one `noacg stinger` could have written, except that every frame carries its
// own number, so the recording says which frame was on screen when, and which picture was behind it.
//
//   node prove.mjs obs <obs folder> <work folder>
//   node prove.mjs caspar <server folder> <work folder>
//
// Needs `npm run build` in cli/, and ffmpeg on PATH for reading the recordings.
// Exit 1 when a cut was seen or a frame of the movie was missing.

import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { frameRate } from '../../dist/stinger/judge.js';
import { movie } from '../../dist/stinger/movie.js';

const [, , program, home, workArg] = process.argv;
const work = path.resolve(workArg);
fs.mkdirSync(work, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── The numbered movie and the two pictures it cuts between ──────────────────

const [W, H] = [1920, 1080];
const STRIP = 960;
const CELL = 160;

function png(pixel) {
  const rows = Buffer.alloc((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) rows.set(pixel(x, y), y * (W * 4 + 1) + 1 + x * 4);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0);
  head.writeUInt32BE(H, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Blue while it covers; a strip of cells along the bottom holds the frame number: cell 0 is
 *  always lit, cells 1 to 7 are its bits. The first frame and the last two are
 *  empty, as `noacg stinger` writes them. */
function numbered(count, cover) {
  return Array.from({ length: count }, (_, n) => png((x, y) => {
    if (n === 0 || n >= count - 2) return [0, 0, 0, 0];
    const covered = n >= cover[0] && n <= cover[1];
    if (y < STRIP) return covered ? [30, 30, 230, 255] : [0, 0, 0, 0];
    const cell = Math.floor(x / CELL);
    if (cell > 7) return covered ? [0, 0, 0, 255] : [0, 0, 0, 0];
    return cell === 0 || (n >> (cell - 1)) & 1 ? [255, 255, 255, 255] : [0, 0, 0, 255];
  }));
}

/** Which picture shows (A red, B green, # the cover) and the movie frame's number, per frame. */
function read(recording) {
  const [w, h] = [96, 54];
  const out = spawnSync('ffmpeg', ['-v', 'error', '-i', recording, '-vf', `scale=${w}:${h}:flags=neighbor,format=rgb24`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 30 });
  if (out.status !== 0) throw new Error(`ffmpeg could not read ${recording}: ${out.stderr}`);
  const size = w * h * 3;
  return Array.from({ length: Math.floor(out.stdout.length / size) }, (_, f) => {
    const at = (x, y) => [...out.stdout.subarray(f * size + (y * w + x) * 3, f * size + (y * w + x) * 3 + 3)];
    const [r, g, b] = at(48, 8);
    const cells = Array.from({ length: 8 }, (_, k) => at(k * 8 + 4, 51)).map((p) => (Math.min(...p) > 200 ? 1 : Math.max(...p) < 60 ? 0 : -1));
    const number = cells[0] === 1 && !cells.includes(-1) ? cells.slice(1).reduce((n, bit, k) => n + (bit << k), 0) : null;
    return { shows: b > 170 && r < 90 ? '#' : r > g + 40 ? 'A' : g > r + 40 ? 'B' : '?', number };
  });
}

/** Judge every transition of a recording that starts on A and then alternates. */
function judge(name, frames, expected, last) {
  const starts = frames.flatMap((f, i) => (f.number !== null && (i === 0 || frames[i - 1].number === null) ? [i] : []));
  let bad = starts.length === expected ? 0 : 1;
  console.log(`\n${name}: ${starts.length} transitions in ${frames.length} frames, ${expected} expected`);
  starts.forEach((from, n) => {
    let to = from;
    while (to + 1 < frames.length && frames[to + 1].number !== null) to++;
    const run = frames.slice(Math.max(0, from - 2), to + 3);
    const seen = run.map((f) => f.shows).join('').replace(/(.)\1*/g, (s) => `${s[0]}${s.length} `).trim();
    const [a, b] = n % 2 ? ['B', 'A'] : ['A', 'B'];
    const numbers = frames.slice(from, to + 1).map((f) => f.number);
    const missing = Array.from({ length: last }, (_, i) => i + 1).filter((i) => !numbers.includes(i));
    const held = numbers.filter((v, i) => i && v === numbers[i - 1]).length;
    const hidden = new RegExp(`^${a}\\d+ #\\d+ ${b}\\d+$`).test(seen);
    if (!hidden || missing.length) bad++;
    console.log(`  ${n + 1}: ${hidden ? 'cut hidden' : 'CUT SEEN'}  ${seen}  frames ${numbers[0]}-${numbers.at(-1)}${missing.length ? `  MISSING ${missing.join(',')}` : ''}${held ? `  ${held} shown twice` : ''}`);
  });
  return bad;
}

const redPicture = path.join(work, 'A.png');
const greenPicture = path.join(work, 'B.png');
fs.writeFileSync(redPicture, png(() => [200, 60, 50, 255]));
fs.writeFileSync(greenPicture, png(() => [40, 150, 50, 255]));

const RUNS = [
  { fps: 25, count: 47, cover: [11, 35], cut: 13 },
  { fps: 50, count: 92, cover: [21, 70], cut: 23 },
];
const TIMES = 6;
const movieOf = ({ fps, count, cover }) => movie(numbered(count, cover), { width: W, height: H }, frameRate(String(fps)), null);

// ── OBS ──────────────────────────────────────────────────────────────────────

async function obsCalls(password) {
  const hash = (s) => createHash('sha256').update(s).digest('base64');
  const socket = new WebSocket('ws://127.0.0.1:4455');
  const waiting = new Map();
  await new Promise((ok, no) => {
    socket.onerror = () => no(new Error('OBS does not answer'));
    socket.onmessage = (m) => {
      const { op, d } = JSON.parse(m.data);
      if (op === 0) socket.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, eventSubscriptions: 0, authentication: d.authentication && hash(hash(password + d.authentication.salt) + d.authentication.challenge) } }));
      if (op === 2) ok();
      if (op === 7) {
        const w = waiting.get(d.requestId);
        if (d.requestStatus.result) w.ok(d.responseData ?? {});
        else w.no(new Error(`${d.requestType}: ${d.requestStatus.code} ${d.requestStatus.comment ?? ''}`));
      }
    };
  });
  const call = (requestType, requestData = {}) => new Promise((ok, no) => {
    const requestId = randomUUID();
    waiting.set(requestId, { ok, no });
    socket.send(JSON.stringify({ op: 6, d: { requestType, requestId, requestData } }));
  });
  return { call, close: () => socket.close() };
}

/** The canvas is a quarter of full HD, because the computer this runs on has no graphics card; the
 *  movie stays full HD. */
async function obs() {
  const config = path.join(home, 'config', 'obs-studio');
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(config, file)), { recursive: true });
    fs.writeFileSync(path.join(config, file), text);
  };
  const password = randomUUID();
  const scene = (name, picture) => {
    const uuid = randomUUID();
    return [
      { id: 'image_source', versioned_id: 'image_source', name: `Picture ${name}`, uuid, settings: { file: picture }, enabled: true },
      { id: 'scene', versioned_id: 'scene', name, uuid: randomUUID(), settings: { id_counter: 1, custom_size: false, items: [{ name: `Picture ${name}`, source_uuid: uuid, visible: true, id: 1, align: 5, pos: { x: 0, y: 0 }, scale: { x: 0.5, y: 0.5 } }] } },
    ];
  };
  fs.writeFileSync(path.join(home, 'portable_mode.txt'), '');
  write('global.ini', '[General]\nFirstRun=true\nEnableAutoUpdates=false\nInfoIncrement=99\n');
  write('plugin_config/obs-websocket/config.json', JSON.stringify({ alerts_enabled: false, auth_required: true, first_load: false, server_enabled: true, server_password: password, server_port: 4455 }));
  let bad = 0;
  for (const run of RUNS) {
    const file = path.join(work, `numbered ${run.fps}.mov`);
    fs.writeFileSync(file, movieOf(run));
    write('user.ini', '[General]\nFirstRun=true\nConfirmOnExit=false\n[Basic]\nProfile=proof\nProfileDir=proof\nSceneCollection=proof\nSceneCollectionFile=proof.json\nConfigOnNewProfile=false\n');
    write('basic/profiles/proof/basic.ini', `[General]\nName=proof\n[Output]\nMode=Simple\n[SimpleOutput]\nFilePath=${work.replaceAll('\\', '/')}\nRecFormat2=mkv\nRecQuality=Small\nRecEncoder=x264\n[Video]\nBaseCX=960\nBaseCY=540\nOutputCX=960\nOutputCY=540\nFPSType=2\nFPSNum=${run.fps}\nFPSDen=1\n`);
    write('basic/scenes/proof.json', JSON.stringify({
      name: 'proof', sources: [...scene('A', redPicture), ...scene('B', greenPicture)], scene_order: [{ name: 'A' }, { name: 'B' }],
      current_scene: 'A', current_program_scene: 'A', current_transition: 'Stinger',
      transitions: [{ name: 'Stinger', id: 'obs_stinger_transition', settings: { path: file, tp_type: 1, transition_point: run.cut } }],
    }));
    const bin = path.join(home, 'bin', '64bit');
    const child = spawn(path.join(bin, 'obs64.exe'), ['--portable', '--multi', '--disable-updater', '--disable-shutdown-check', '--disable-missing-files-check'], { cwd: bin, stdio: 'ignore' });
    try {
      let o = null;
      for (let i = 0; i < 60 && !o; i++) {
        await sleep(1000);
        o = await obsCalls(password).catch(() => null);
      }
      if (!o) throw new Error('OBS did not start');
      await sleep(4000);
      if (!bad) console.log(`OBS ${(await o.call('GetVersion')).obsVersion} at ${run.fps} frames, stinger: ${JSON.stringify((await o.call('GetCurrentSceneTransition')).transitionSettings)}`);
      await o.call('SetCurrentProgramScene', { sceneName: 'A' });
      await sleep(4000);
      await o.call('StartRecord');
      await sleep(2000);
      for (let i = 0; i < TIMES; i++) {
        await o.call('SetCurrentProgramScene', { sceneName: i % 2 ? 'A' : 'B' });
        await sleep(4000);
      }
      const stats = await o.call('GetStats');
      const { outputPath } = await o.call('StopRecord');
      await sleep(3000);
      o.close();
      console.log(`OBS itself skipped ${stats.renderSkippedFrames} of ${stats.renderTotalFrames} frames drawing and ${stats.outputSkippedFrames} of ${stats.outputTotalFrames} recording, at ${Math.round(stats.cpuUsage)}% processor use`);
      bad += judge(`OBS ${run.fps}`, read(outputPath), TIMES, run.count - 3);
    } finally {
      child.kill();
      await sleep(3000);
      const logs = path.join(config, 'logs');
      if (fs.existsSync(logs)) fs.cpSync(logs, path.join(work, `obs-logs-${run.fps}`), { recursive: true });
    }
  }
  return bad;
}

// ── CasparCG ─────────────────────────────────────────────────────────────────

function amcp(command) {
  return new Promise((ok, no) => {
    const s = net.connect(5250, '127.0.0.1', () => s.write(`${command}\r\n`));
    let answer = '';
    s.setTimeout(15000, () => s.destroy(new Error(`no answer to ${command}`)));
    s.on('error', no);
    s.on('data', (d) => {
      answer += d;
      if (!answer.includes('\r\n')) return;
      s.destroy();
      if (/^20[0-2]/.test(answer)) ok(answer.trim());
      else no(new Error(`${command} -> ${answer.trim()}`));
    });
  });
}

async function caspar() {
  const media = path.join(work, 'media');
  fs.mkdirSync(media, { recursive: true });
  for (const [from, to] of [[redPicture, 'A.png'], [greenPicture, 'B.png']]) fs.copyFileSync(from, path.join(media, to));
  let bad = 0;
  for (const run of RUNS) {
    fs.writeFileSync(path.join(media, `numbered${run.fps}.mov`), movieOf(run));
    const config = path.join(work, 'casparcg.config');
    fs.writeFileSync(config, `<?xml version="1.0" encoding="utf-8"?><configuration><paths><media-path>${media}/</media-path><log-path>${work}/log/</log-path><data-path>${work}/data/</data-path><template-path>${work}/template/</template-path></paths><channels><channel><video-mode>1080p${run.fps}00</video-mode><consumers></consumers></channel></channels><controllers><tcp><port>5250</port><protocol>AMCP</protocol></tcp></controllers></configuration>`);
    const child = spawn(path.join(home, 'casparcg.exe'), [config], { cwd: home, stdio: ['pipe', 'ignore', 'ignore'] });
    try {
      let version = null;
      for (let i = 0; i < 60 && !version; i++) {
        await sleep(1000);
        version = await amcp('VERSION').catch(() => null);
      }
      if (!version) throw new Error('CasparCG did not start');
      console.log(`CasparCG ${version.replace(/\s+/g, ' ')} at ${run.fps} frames`);
      await amcp('PLAY 1-10 "A"');
      await sleep(2000);
      const recording = `recording${run.fps}.mov`;
      await amcp(`ADD 1 FILE ${recording} -codec:v libx264 -preset:v ultrafast -crf:v 14 -codec:a pcm_s16le`);
      await sleep(1000);
      for (let i = 0; i < TIMES; i++) {
        await amcp(`LOADBG 1-10 "${i % 2 ? 'A' : 'B'}" STING empty ${run.cut} "numbered${run.fps}"`);
        // This machine once took three seconds to open the file, and the cut then showed.
        await sleep(6000);
        await amcp('PLAY 1-10');
        await sleep(4000);
      }
      await amcp(`REMOVE 1 FILE ${recording}`);
      await sleep(3000);
      bad += judge(`CasparCG ${run.fps}`, read(path.join(media, recording)), TIMES, run.count - 3);
    } finally {
      child.kill();
      await sleep(3000);
    }
  }
  return bad;
}

const bad = await { obs, caspar }[program]();
console.log(bad ? `\n${bad} went wrong` : '\nEvery cut was hidden and every frame shown.');
process.exit(bad ? 1 : 0);
