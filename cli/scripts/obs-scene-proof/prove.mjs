#!/usr/bin/env node
// Prove the OBS scene change cue on a real OBS (docs/work-specs/obs-scene-cues/spec.md AC-1, AC-2): start
// a portable OBS with two scenes and a stinger, start the built Bridge, change the scene through it, and
// read every frame of OBS's own recording.
//
//   node prove.mjs <portable OBS folder> <work folder>
//
// Windows, with `npm run build` done in cli/ and ffmpeg on PATH. Exit 1 when anything was not as it
// should be. OBS draws a small canvas, because the machine this runs on has no graphics card.

import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const [, , homeArg, workArg] = process.argv;
const home = path.resolve(homeArg);
const work = path.resolve(workArg);
fs.mkdirSync(work, { recursive: true });
const CHANGES = 10;
const FPS = 25;

let bad = 0;
const check = (what, ok, more = '') => {
  if (!ok) bad++;
  if (!ok || more) console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${more && `: ${more}`}`);
};

function ffmpeg(...args) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`);
  return r.stdout;
}

/** A red, B green, # the stinger's blue, per frame of the recording. */
function read(recording) {
  const out = ffmpeg('-i', recording, '-vf', 'scale=1:1,format=rgb24', '-f', 'rawvideo', '-');
  return Array.from({ length: out.length / 3 }, (_, i) => {
    const [r, g, b] = out.subarray(i * 3, i * 3 + 3);
    return b > r && b > g ? '#' : r > g ? 'A' : 'B';
  }).join('');
}

/** This OBS is only this run's and asks for no password. */
async function obsCalls() {
  const socket = new WebSocket('ws://127.0.0.1:4455');
  const waiting = new Map();
  await new Promise((ok, no) => {
    socket.onerror = () => no(new Error('OBS does not answer'));
    socket.onmessage = (m) => {
      const { op, d } = JSON.parse(m.data);
      if (op === 0) socket.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, eventSubscriptions: 0 } }));
      if (op === 2) ok();
      const answer = op === 7 && waiting.get(d.requestId);
      if (typeof answer === 'function') answer(d.requestStatus.result ? (d.responseData ?? {}) : Promise.reject(new Error(`${d.requestType}: ${d.requestStatus.code}`)));
    };
  });
  return {
    call: (requestType, requestData = {}) => new Promise((ok) => {
      const requestId = randomUUID();
      waiting.set(requestId, ok);
      socket.send(JSON.stringify({ op: 6, d: { requestType, requestId, requestData } }));
    }),
    close: () => socket.close(),
  };
}

async function until(what, ask) {
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    const got = await ask().catch(() => null);
    if (got) return got;
  }
  throw new Error(`${what} did not start`);
}

// ── OBS: two scenes, a two second stinger that covers from frame 5 to 45 ─────

const config = path.join(home, 'config', 'obs-studio');
const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(config, file)), { recursive: true });
  fs.writeFileSync(path.join(config, file), text);
};
const stinger = path.join(work, 'goal.mov');
ffmpeg('-f', 'lavfi', '-i', `color=c=blue:s=960x540:r=${FPS}:d=2,format=rgba,fade=in:0:5:alpha=1,fade=out:45:5:alpha=1`, '-c:v', 'png', stinger);
const scene = (name, colour, own) => {
  const picture = path.join(work, `${name}.png`);
  ffmpeg('-f', 'lavfi', '-i', `color=c=${colour}:s=960x540`, '-frames:v', '1', picture);
  const uuid = randomUUID();
  return [
    { id: 'image_source', versioned_id: 'image_source', name: `Picture ${name}`, uuid, settings: { file: picture }, enabled: true },
    { id: 'scene', versioned_id: 'scene', name, uuid: randomUUID(), private_settings: own ?? {}, settings: { id_counter: 1, custom_size: false, items: [{ name: `Picture ${name}`, source_uuid: uuid, visible: true, id: 1, align: 5, pos: { x: 0, y: 0 }, scale: { x: 1, y: 1 } }] } },
  ];
};
fs.writeFileSync(path.join(home, 'portable_mode.txt'), '');
write('global.ini', '[General]\nFirstRun=true\nEnableAutoUpdates=false\nInfoIncrement=99\n');
write('user.ini', '[General]\nFirstRun=true\nConfirmOnExit=false\n[Basic]\nProfile=proof\nProfileDir=proof\nSceneCollection=proof\nSceneCollectionFile=proof.json\nConfigOnNewProfile=false\n');
write('plugin_config/obs-websocket/config.json', JSON.stringify({ alerts_enabled: false, auth_required: false, first_load: false, server_enabled: true, server_port: 4455 }));
write('basic/profiles/proof/basic.ini', `[General]\nName=proof\n[Output]\nMode=Simple\n[SimpleOutput]\nFilePath=${work.replaceAll('\\', '/')}\nRecFormat2=mkv\nRecQuality=Small\nRecEncoder=x264\n[Video]\nBaseCX=960\nBaseCY=540\nOutputCX=960\nOutputCY=540\nFPSType=2\nFPSNum=${FPS}\nFPSDen=1\n`);
write('basic/scenes/proof.json', JSON.stringify({
  name: 'proof', sources: [...scene('A', 'red', { transition: 'Removed', transition_duration: 300 }), ...scene('B', 'green')], scene_order: [{ name: 'A' }, { name: 'B' }],
  current_scene: 'A', current_program_scene: 'A', current_transition: 'Cut',
  transitions: [{ name: 'Goal', id: 'obs_stinger_transition', settings: { path: stinger, tp_type: 1, transition_point: 25 } }],
}));

const bin = path.join(home, 'bin', '64bit');
const obs = spawn(path.join(bin, 'obs64.exe'), ['--portable', '--multi', '--disable-updater', '--disable-shutdown-check', '--disable-missing-files-check'], { cwd: bin, stdio: 'ignore' });
const token = randomUUID();
const at = 'http://127.0.0.1:48321';
const bridge = spawn(process.execPath, [fileURLToPath(new URL('../../dist/index.js', import.meta.url)), 'bridge', '--no-open', '--quiet', '--port', '48321', '--token', token, '--obs-config', config], { stdio: ['ignore', 'inherit', 'inherit'] });

try {
  const o = await until('OBS', obsCalls);
  const health = await until('NoaCG Bridge', async () => (await fetch(`${at}/health`)).json());
  check('the Bridge offers scene changes', health.features.includes('obs-scenes'));
  await sleep(4000);
  const ask = async (route, body) => (await fetch(at + route, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ target: { adapter: 'obs' }, ...body }) })).json();
  const change = async (to, transition) => {
    const from = performance.now();
    const r = await ask('/obs/scene', { sendId: randomUUID(), scene: to, ...(transition ? { transition } : {}) });
    return { ...r, ms: Math.round(performance.now() - from) };
  };
  console.log(`OBS ${(await o.call('GetVersion')).obsVersion}: ${JSON.stringify((await ask('/obs/scenes', {})).obsScenes)}`);

  // A's own transition is one that is no longer in OBS. After the first change to A it has none.
  check('OBS kept the name of a removed transition', (await o.call('GetSceneSceneTransitionOverride', { sceneName: 'A' })).transitionName === 'Removed', 'Removed');
  for (const studio of [false, true]) {
    const mode = studio ? 'Studio Mode' : 'normal mode';
    await o.call('SetStudioModeEnabled', { studioModeEnabled: studio });
    await sleep(1000);
    await o.call('SetCurrentProgramScene', { sceneName: 'A' });
    // B has a transition of its own, which must be there afterwards.
    await o.call('SetSceneSceneTransitionOverride', { sceneName: 'B', transitionName: 'Fade', transitionDuration: 700 });
    await sleep(3000);
    await o.call('StartRecord');
    await sleep(2000);
    const took = [];
    for (let i = 0; i < CHANGES; i++) {
      const to = i % 2 ? 'A' : 'B';
      const r = await change(to, 'Goal');
      took.push(r.ms);
      check(`${mode}, change ${i + 1}`, r.ok === true, r.ok ? '' : JSON.stringify(r));
      if (i % 3 === 0) {
        await sleep(400);
        const early = await change(to === 'A' ? 'B' : 'A', 'Goal');
        check(`${mode}, a press during change ${i + 1} is refused`, early.error?.code === 'refused', early.error?.code === 'refused' ? '' : JSON.stringify(early));
      }
      await sleep(4000);
      const own = await o.call('GetSceneSceneTransitionOverride', { sceneName: to });
      check(`${mode}, the scene's own transition after change ${i + 1}`, to === 'B' ? own.transitionName === 'Fade' && own.transitionDuration === 700 : own.transitionName === null, '');
      check(`${mode}, the scene on program after change ${i + 1}`, (await o.call('GetCurrentProgramScene')).currentProgramSceneName === to);
      check(`${mode}, OBS's own transition after change ${i + 1}`, (await o.call('GetCurrentSceneTransition')).transitionName === 'Cut');
    }
    const same = await change('A', 'Goal');
    check(`${mode}, the scene already on program`, same.sent?.already === true);
    check(`${mode}, a missing scene`, (await change('Gone', 'Goal')).error?.code === 'not-found');
    check(`${mode}, a missing transition`, (await change('B', 'Gone')).error?.code === 'not-found');
    await o.call('SetSceneSceneTransitionOverride', { sceneName: 'B', transitionName: null, transitionDuration: null });
    // A change made in OBS is a plain cut, as before.
    await o.call('SetCurrentProgramScene', { sceneName: 'B' });
    await sleep(1500);
    const { outputPath } = await o.call('StopRecord');
    await sleep(3000);

    const runs = read(outputPath).match(/(.)\1*/g) ?? [];
    console.log(`${mode}: ${runs.map((r) => `${r[0]}${r.length}`).join(' ')}; the Bridge answered in ${took.join(', ')} ms`);
    const want = [...Array.from({ length: CHANGES }, (_, i) => `${i % 2 ? 'B' : 'A'}#`), 'AB'].join('');
    check(`${mode}, the recording: every stinger, no other picture, then a cut`, runs.map((r) => r[0]).join('') === want);
    // It covers 40 of its 50 frames, and a fade of it counts from half way.
    check(`${mode}, every stinger was played whole`, runs.filter((r) => r[0] === '#').every((r) => r.length >= 38 && r.length <= 50));
  }
  o.close();
} finally {
  bridge.kill();
  obs.kill();
  await sleep(2000);
  const logs = path.join(config, 'logs');
  if (fs.existsSync(logs)) fs.cpSync(logs, path.join(work, 'obs-logs'), { recursive: true });
}
console.log(bad ? `\n${bad} went wrong` : `\nAll ${2 * CHANGES} changes were right.`);
process.exit(bad ? 1 : 0);
