// A fake vMix TCP API on 127.0.0.1, answering the way vMix 29.0.0.49 did on 2026-10-12
// (cli/src/playout/vmixTcp.ts has the measured shapes): the `VERSION OK` greeting, `XML <bytes>` and
// its body, `FUNCTION OK Completed` for EVERY function (even unknown ones), the `ACTS OK` lines of
// a subscription, and the overlay rules measured there - `OverlayInput<N>Out` and `Off` ignore an
// `Input=` and take whatever the channel holds.
//
// It records every line it is sent and every function, decoded, so a test can say exactly what
// reached vMix. `hook(line, socket)` may answer a line itself (return true): a dropped connection,
// a refusal or silence.
//
// A Browser it adds opens its address the way vMix's browser engine does: one GET to 127.0.0.1 on
// the address's port, with the address's Host, never following the redirect. `navigate: false`
// leaves it unopened, a function opens it instead, and `navigateDelayMs` opens it late. Port 8899,
// the Bridge's default, is never opened over HTTP: that may be a real Bridge on this computer.
//
// Timed playback, for the clip settings (cli/src/playout/vmixClipTimer.ts). With `now` (a clock in
// ms) a Running list's position moves with that clock, stops at the file's end as Completed, or
// wraps when Loop is on. The functions, from vMix's shortcut function reference
// (https://www.vmix.com/help29/ShortcutFunctionReference.html): `SetPosition` "Set Position of
// selected Input according to Value in Milliseconds"; `SetVolume` "Volume 0-100"; `SetVolumeFade`
// "Set volume gradually over x milliseconds", Value "Volume 0-100,Milliseconds"; `SetGain` "Gain dB
// 0-24"; `SetAlpha` "0 is transparent, 255 is opaque". `alphas` keeps every alpha set, in order,
// with the clock's time. What is NOT known without a real vMix, and is assumed here: a seek lands
// exactly, SelectIndex keeps a paused list paused, and SetVolume during a volume fade replaces it.
//
// Play next (a sequence, vmixPlayers.ts `playNext`) uses only the functions above, plus `ListAdd`
// "Add item to List input" and `SelectIndex` "Select item in List or Photos input by Index" from
// the same reference. Assumed here, to be checked on a real vMix: SelectIndex on a Completed or
// Running list selects the new file at its start and leaves the state as it was (Completed until
// Play, Running plays on), and a Completed list shows the last frame of its file until then.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { createServer } from 'node:net';

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export async function startFakeVmix(options = {}) {
  const version = options.version ?? '29.0.0.49';
  const edition = options.edition ?? 'Trial';
  /** Inputs in order (a number is a position); overlays hold KEYS, rendered as numbers. */
  const makeInput = (i) => ({ key: randomUUID(), ...(i.type === 'VideoList' ? { list: [], selectedIndex: 1, state: 'Completed', position: 0, duration: 0, loop: false, autoPlay: true, autoPause: true, autoRestart: true, autoPlayNext: true, audioAuto: true, muted: true, alpha: 255, volume: 100, gain: 0, alphas: [], clockAt: options.now?.() } : {}), ...i });
  const inputs = (options.inputs ?? []).map(makeInput);
  const overlays = new Map();
  const lines = [];
  const functions = [];
  const sockets = new Set();
  let connections = 0;
  let subscribers = new Set();
  const timers = new Set();
  const later = (ms, run) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      run();
    }, ms);
    timers.add(timer);
  };

  function navigate(address) {
    if (options.navigate === false) return;
    const url = new URL(address);
    const open = () => {
      if (typeof options.navigate === 'function') return void Promise.resolve(options.navigate(url)).catch(() => {});
      if (url.port === '8899') return;
      const req = request({ host: '127.0.0.1', port: url.port || 80, path: url.pathname + url.search, agent: false, headers: { host: url.host } }, res => res.resume());
      req.on('error', () => {});
      req.end();
    };
    if (options.navigateDelayMs) later(options.navigateDelayMs, open);
    else open();
  }

  /** A file's length in ms: by full path in `files`, by file name in `durations`, else 4 s. */
  const durationOf = (file) => options.files?.[file] ?? options.durations?.[path.basename(file)] ?? 4000;

  /** Move a list on to the clock's time. */
  function tick(input) {
    if (!input.list || !options.now) return;
    const now = options.now();
    const since = now - (input.clockAt ?? now);
    input.clockAt = now;
    if (input.state === 'Running' && input.duration > 0 && since > 0) {
      input.position += since;
      if (input.position >= input.duration) {
        if (input.loop) input.position %= input.duration;
        else {
          input.position = input.duration;
          input.state = 'Completed';
        }
      }
    }
    const ramp = input.volumeRamp;
    if (ramp) {
      const progress = ramp.duration > 0 ? Math.min(1, (now - ramp.at) / ramp.duration) : 1;
      input.volume = ramp.from + (ramp.to - ramp.from) * progress;
      if (progress === 1) delete input.volumeRamp;
    }
  }
  const tickAll = () => inputs.forEach(tick);

  const numberOf = (key) => inputs.findIndex((i) => i.key === key) + 1;
  const xml = () =>
    `<vmix><version>${version}</version><edition>${esc(edition)}</edition><inputs>${inputs
      .map((i, n) => {
        const selected = i.list?.[i.selectedIndex - 1];
        const title = i.type === 'VideoList' && selected ? i.title + ' - ' + path.basename(selected) : i.title;
        const list = i.list ? '<list>' + i.list.map((file, index) => '<item' + (index === i.selectedIndex - 1 ? ' selected="true"' : '') + '>' + esc(file) + '</item>').join('') + '</list>' : '';
        return '<input key="' + i.key + '" number="' + (n + 1) + '" type="' + i.type + '" title="' + esc(title) + '" shortTitle="' + esc(i.title) + '" state="' + (i.state ?? 'Paused') + '" position="' + (i.position ?? 0) + '" duration="' + (i.duration ?? 0) + '" muted="' + (i.muted ? 'True' : 'False') + '" loop="' + (i.loop ? 'True' : 'False') + '"' + (i.list ? ' selectedIndex="' + i.selectedIndex + '"' : '') + '>' + list + esc(i.title) + '</input>';
      })
      .join('')}</inputs><overlays>${Array.from({ length: 16 }, (_, c) => {
      const key = overlays.get(c + 1);
      return key ? `<overlay number="${c + 1}">${numberOf(key)}</overlay>` : `<overlay number="${c + 1}" />`;
    }).join('')}</overlays><preview>1</preview><active>1</active><fadeToBlack>False</fadeToBlack></vmix>\r\n`;

  const acts = (text) => {
    for (const s of subscribers) s.write(`ACTS OK ${text}\r\n`);
  };

  /** One function, as vMix 29 treats it. Returns nothing: vMix answers OK regardless. */
  function apply(name, params) {
    const key = params.Input;
    let m;
    if (name === 'AddInput') {
      const [type, rest] = params.Value.split(/\|(.*)/s);
      const input = makeInput({ type, title: type === 'Browser' ? 'Browser ' + new URL(rest).hostname : type === 'VideoList' ? 'List' : rest.split(/[\\/]/).pop(), url: rest });
      const add = () => {
        if (options.replaceStartupBlanks && type === 'VideoList' && inputs.length === 2 && inputs.every(old => old.type === 'Blank')) {
          inputs.splice(0, 2, input, makeInput({ type: 'Blank', title: 'Blank' }));
        } else inputs.push(input);
        if (type === 'Browser') navigate(rest);
      };
      if (options.addDelayMs) later(options.addDelayMs, add);
      else add();
    } else if (inputs.find(i => i.key === key)?.list && name !== 'SetInputName' && name !== 'RemoveInput') {
      const input = inputs.find(i => i.key === key);
      tick(input);
      if (options.ignore?.includes(name)) return;
      const value = Number(params.Value);
      if (name === 'ListAdd') {
        if (!existsSync(params.Value) && !Object.hasOwn(options.files ?? {}, params.Value)) return 'File Not Found: ' + params.Value;
        input.list.push(params.Value);
        if (input.list.length === 1) {
          input.selectedIndex = 1;
          input.state = 'Paused';
          input.position = 0;
          input.duration = durationOf(params.Value);
        }
      } else if (name === 'SelectIndex') {
        const choose = () => {
          input.selectedIndex = value;
          input.position = 0;
          input.duration = durationOf(input.list[value - 1]);
        };
        if (options.selectDelayMs) setTimeout(choose, options.selectDelayMs);
        else choose();
      } else if (name === 'Play') {
        input.state = 'Running';
      } else if (name === 'Pause') input.state = 'Paused';
      else if (name === 'LoopOn' || name === 'LoopOff') {
        // The native mixer ACKs Loop on an empty list without changing it.
        if (!input.list.length) return;
        const setLoop = () => { input.loop = name === 'LoopOn'; };
        if (options.loopDelayMs) setTimeout(setLoop, options.loopDelayMs);
        else setLoop();
      }
      else if (name === 'ListRemove') {
        input.list.splice(value - 1, 1);
        if (value < input.selectedIndex) input.selectedIndex -= 1;
      } else if (name === 'ListRemoveAll') {
        input.list = [];
        input.selectedIndex = 0;
        input.state = 'Completed';
        input.position = 0;
        input.duration = 0;
      } else if (name === 'SetAlpha') {
        input.alpha = value;
        input.alphas.push({ at: options.now?.(), alpha: value });
      } else if (name === 'SetPosition') {
        if (input.list.length) {
          input.position = Math.min(value, input.duration);
          if (input.state === 'Completed' && input.position < input.duration) input.state = 'Paused';
        }
      } else if (name === 'SetVolume') {
        delete input.volumeRamp;
        input.volume = value;
      } else if (name === 'SetVolumeFade') {
        const [to, duration] = params.Value.split(',').map(Number);
        input.volumeRamp = { at: options.now?.() ?? 0, from: input.volume, to, duration };
      } else if (name === 'SetGain') input.gain = value;
      else {
        const flags = { AutoPlayOff: ['autoPlay', false], AutoPauseOff: ['autoPause', false], AutoRestartOff: ['autoRestart', false], AutoPlayNextOff: ['autoPlayNext', false], AudioAutoOff: ['audioAuto', false], AudioOn: ['muted', false] };
        const setting = flags[name];
        if (setting) input[setting[0]] = setting[1];
      }
    } else if (name === 'SetInputName') {
      const input = inputs.find((i) => i.key === key);
      if (input) input.title = params.Value;
    } else if (name === 'RemoveInput') {
      const n = numberOf(key);
      if (n) inputs.splice(n - 1, 1);
    } else if ((m = /^OverlayInput(\d+)In$/.exec(name))) {
      const channel = Number(m[1]);
      if (!numberOf(key)) return;
      const old = overlays.get(channel);
      if (old === key) return;
      if (old) acts(`Overlay${channel} ${numberOf(old)} 0`);
      overlays.set(channel, key);
      acts(`Overlay${channel} ${numberOf(key)} 1`);
    } else if ((m = /^OverlayInput(\d+)(Out|Off)$/.exec(name))) {
      // `Input=` is ignored: the channel's content goes, whatever it is (measured).
      const channel = Number(m[1]);
      const old = overlays.get(channel);
      if (!old) return;
      const finish = () => {
        if (overlays.get(channel) !== old) return;
        overlays.delete(channel);
        acts(`Overlay${channel} ${numberOf(old)} 0`);
      };
      if (m[2] === 'Out' && options.outDelayMs) setTimeout(finish, options.outDelayMs);
      else finish();
    } else if (name === 'OverlayInputAllOff') {
      for (const [channel, old] of [...overlays]) {
        overlays.delete(channel);
        acts(`Overlay${channel} ${numberOf(old)} 0`);
      }
    }
  }

  const server = createServer((sock) => {
    connections += 1;
    sockets.add(sock);
    sock.on('close', () => {
      sockets.delete(sock);
      subscribers.delete(sock);
    });
    sock.on('error', () => {});
    if (options.greeting !== null) sock.write(`${options.greeting ?? `VERSION OK ${version}`}\r\n`);
    if (options.actsAlways) subscribers.add(sock);
    let buf = '';
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      for (let i = buf.indexOf('\r\n'); i >= 0; i = buf.indexOf('\r\n')) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        lines.push(line);
        if (options.hook?.(line, sock)) continue;
        if (line === 'XML') {
          tickAll();
          const body = options.transformXml ? options.transformXml(xml()) : xml();
          const send = () => sock.write(`XML ${Buffer.byteLength(body, 'utf8')}\r\n${body}`);
          if (options.xmlDelayMs) setTimeout(send, options.xmlDelayMs);
          else send();
        } else if (line === 'SUBSCRIBE ACTS') {
          subscribers.add(sock);
          sock.write('SUBSCRIBE OK ACTS Subscribed\r\n');
        } else if (line.startsWith('FUNCTION ')) {
          const [, name, query = ''] = /^FUNCTION (\S+)(?: (.*))?$/.exec(line);
          const params = Object.fromEntries(query ? query.split('&').map((p) => p.split(/=(.*)/s)).map(([k, v = '']) => [k, decodeURIComponent(v)]) : []);
          functions.push({ name, params });
          const problem = apply(name, params);
          if (options.afterFunction?.(name, params, sock)) continue;
          sock.write(problem ? 'FUNCTION ER ' + problem + '\r\n' : 'FUNCTION OK Completed\r\n');
        } else sock.write(`${line.split(' ')[0]} ER Unknown Command\r\n`);
      }
    });
  });
  await new Promise((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const port = server.address().port;

  return {
    port,
    inputs,
    overlays,
    lines,
    functions,
    get connections() {
      return connections;
    },
    /** An input already in vMix, the way the operator made it. */
    add(type, title) {
      const input = makeInput({ type, title });
      inputs.push(input);
      return input;
    },
    onChannel(channel) {
      const key = overlays.get(channel);
      return key ? inputs.find((i) => i.key === key) : undefined;
    },
    /** vMix closing: every connection ends and nothing listens. */
    async stop() {
      for (const timer of timers) clearTimeout(timer);
      for (const s of sockets) s.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
