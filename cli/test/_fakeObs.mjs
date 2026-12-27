// A fake obs-websocket 5 server on 127.0.0.1, answering the way OBS 32.2.1 with obs-websocket 5.7.4
// did on 2026-10-02 (docs/research/obs-bridge-proof/live-2026-10-02.txt): Hello with a challenge,
// Identify, Identified, close 4009 on a wrong password, and the requests the OBS adapter sends over
// a small model of scenes, inputs and scene items. GetInputSettings returns only the settings that
// differ from the defaults; a name held by a scene answers 602.
//
// cli has no WebSocket server dependency, so the RFC 6455 framing is written out here: Node's
// client (undici) masks its frames and offers permessage-deflate, which this server declines.
//
// It records every request in order (`requests`) and every Identify (`identifies`). `hook(request)`
// may answer one itself: return 'drop' (close the socket without answering), 'silence' (never
// answer), or { code, comment } (a failed status).

import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const b64sha = (s) => createHash('sha256').update(s).digest('base64');

function frame(opcode, payload) {
  const len = payload.length;
  const head = len < 126 ? Buffer.from([0x80 | opcode, len]) : len < 65536 ? Buffer.from([0x80 | opcode, 126, len >> 8, len & 255]) : (() => {
    const b = Buffer.alloc(10);
    b[0] = 0x80 | opcode;
    b[1] = 127;
    b.writeBigUInt64BE(BigInt(len), 2);
    return b;
  })();
  return Buffer.concat([head, payload]);
}

/** One client connection: parses masked frames, sends text and close frames. */
class Peer {
  constructor(socket, onText, onClose) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.closed = false;
    socket.on('data', (d) => {
      this.buf = Buffer.concat([this.buf, d]);
      this.parse(onText);
    });
    socket.on('close', () => {
      this.closed = true;
      onClose();
    });
    socket.on('error', () => {});
  }

  parse(onText) {
    for (;;) {
      if (this.buf.length < 2) return;
      const opcode = this.buf[0] & 15;
      const masked = (this.buf[1] & 128) !== 0;
      let len = this.buf[1] & 127;
      let at = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        at = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        len = Number(this.buf.readBigUInt64BE(2));
        at = 10;
      }
      const maskAt = at;
      if (masked) at += 4;
      if (this.buf.length < at + len) return;
      const payload = Buffer.from(this.buf.subarray(at, at + len));
      if (masked) for (let i = 0; i < len; i++) payload[i] ^= this.buf[maskAt + (i % 4)];
      this.buf = this.buf.subarray(at + len);
      if (opcode === 1) onText(payload.toString('utf8'));
      else if (opcode === 8) this.close(1000);
      else if (opcode === 9) this.write(frame(10, payload));
    }
  }

  write(b) {
    if (!this.closed && !this.socket.destroyed) this.socket.write(b);
  }

  send(obj) {
    this.write(frame(1, Buffer.from(JSON.stringify(obj))));
  }

  close(code, reason = '') {
    if (this.closed) return;
    const r = Buffer.from(reason);
    const p = Buffer.alloc(2 + r.length);
    p.writeUInt16BE(code, 0);
    r.copy(p, 2);
    this.write(frame(8, p));
    this.closed = true;
    this.socket.end();
  }

  drop() {
    this.closed = true;
    this.socket.destroy();
  }
}

export async function startFakeObs(options = {}) {
  const password = options.password ?? null;
  const video = options.video ?? { baseWidth: 1920, baseHeight: 1080 };
  const scenes = (options.scenes ?? [{ name: 'Scene', items: [] }]).map((s) => ({ name: s.name, items: s.items.map((i) => ({ ...i })) }));
  const inputs = new Map(Object.entries(options.inputs ?? {}).map(([name, i]) => [name, { kind: i.kind ?? 'browser_source', settings: { ...(i.settings ?? {}) } }]));
  let program = options.program ?? scenes[0].name;
  let preview = options.preview ?? scenes[0].name;
  let nextItemId = 1 + Math.max(0, ...scenes.flatMap((s) => s.items.map((i) => i.id ?? 0)));
  for (const s of scenes) for (const i of s.items) i.id ??= nextItemId++;
  // Transitions by name, the one selected in OBS, and each scene's own. A scene change says it started
  // and, after `transitionMs`, that it ended, as OBS 32.2.2 does.
  const transitions = options.transitions ?? [{ name: 'Cut', kind: 'cut_transition' }, { name: 'Fade', kind: 'fade_transition' }, { name: 'Goal', kind: 'obs_stinger_transition' }];
  const own = new Map(Object.entries(options.own ?? {}));
  const look = { selected: options.selected ?? 'Cut', duration: options.duration ?? null, cursor: 1, transitionMs: options.transitionMs ?? 0 };
  /** Each scene change: the scene, and the transition it was made with. */
  const changes = [];
  const say = (eventType, eventData) => {
    for (const p of peers) p.send({ op: 5, d: { eventType, eventIntent: 16, eventData } });
  };
  const requests = [];
  const identifies = [];
  const peers = new Set();
  let connections = 0;
  const state = { hook: options.hook ?? null, noHello: false, closeOnIdentify: null };

  const sceneOf = (name) => scenes.find((s) => s.name === name);
  const ok = (data) => ({ code: 100, data });
  const err = (code, comment) => ({ code, comment });

  function answer(type, d) {
    switch (type) {
      case 'GetVersion':
        return ok({ obsVersion: '32.2.1', obsWebSocketVersion: '5.7.4', rpcVersion: 1, platform: 'windows', availableRequests: [] });
      case 'GetVideoSettings':
        return ok({ ...video, outputWidth: video.baseWidth, outputHeight: video.baseHeight, fpsNumerator: 60, fpsDenominator: 1 });
      case 'GetSceneList':
        return ok({ currentProgramSceneName: program, currentPreviewSceneName: preview, scenes: scenes.map((s, i) => ({ sceneName: s.name, sceneIndex: scenes.length - 1 - i })) });
      case 'SetCurrentProgramScene': {
        if (!sceneOf(d.sceneName)) return err(600, 'No source.');
        const transitionName = own.get(d.sceneName)?.transitionName ?? look.selected;
        program = d.sceneName;
        changes.push({ scene: d.sceneName, transition: transitionName, duration: own.get(d.sceneName)?.transitionDuration ?? look.duration });
        say('SceneTransitionStarted', { transitionName });
        setTimeout(() => say('SceneTransitionEnded', { transitionName }), look.transitionMs);
        return ok(undefined);
      }
      case 'GetSceneTransitionList':
        return ok({ currentSceneTransitionName: look.selected, transitions: transitions.map((t) => ({ transitionName: t.name, transitionKind: t.kind })) });
      case 'GetCurrentSceneTransition':
        return ok({ transitionName: look.selected, transitionDuration: look.duration });
      case 'GetCurrentSceneTransitionCursor':
        return ok({ transitionCursor: look.cursor });
      case 'GetSceneSceneTransitionOverride':
        return ok(own.get(d.sceneName) ?? { transitionName: null, transitionDuration: null });
      case 'SetSceneSceneTransitionOverride': {
        if (d.transitionName !== null && !transitions.some((t) => t.name === d.transitionName)) return err(600, 'No scene transition was found by that name.');
        if (d.transitionName === null) own.delete(d.sceneName);
        else own.set(d.sceneName, { transitionName: d.transitionName, transitionDuration: d.transitionDuration });
        return ok(undefined);
      }
      case 'GetInputSettings': {
        if (sceneOf(d.inputName)) return err(602, 'The specified source is not an input.');
        const input = inputs.get(d.inputName);
        if (!input) return err(600, `No source was found by the name of \`${d.inputName}\`.`);
        return ok({ inputKind: input.kind, inputSettings: { ...input.settings } });
      }
      case 'GetInputList':
        return ok({ inputs: [...inputs].filter(([, i]) => !d?.inputKind || i.kind === d.inputKind).map(([inputName, i]) => ({ inputName, inputKind: i.kind })) });
      case 'CreateInput': {
        const scene = sceneOf(d.sceneName);
        if (!scene) return err(600, 'No scene.');
        if (inputs.has(d.inputName) || sceneOf(d.inputName)) return err(601, 'A source already exists by that input name.');
        // Only what differs from the defaults is kept, as OBS answers it later.
        const settings = Object.fromEntries(Object.entries(d.inputSettings ?? {}).filter(([k, v]) => !((k === 'shutdown' || k === 'restart_when_active' || k === 'is_local_file') && v === false)));
        inputs.set(d.inputName, { kind: d.inputKind, settings });
        const id = nextItemId++;
        scene.items.push({ id, source: d.inputName, enabled: d.sceneItemEnabled !== false });
        return ok({ inputUuid: randomBytes(8).toString('hex'), sceneItemId: id });
      }
      case 'SetInputSettings': {
        const input = inputs.get(d.inputName);
        if (!input) return err(600, 'No source.');
        Object.assign(input.settings, d.inputSettings);
        return ok(undefined);
      }
      case 'GetSceneItemId': {
        const scene = sceneOf(d.sceneName);
        const item = scene?.items.find((i) => i.source === d.sourceName);
        if (!item) return err(600, 'No scene items were found in the specified scene by that name or offset.');
        return ok({ sceneItemId: item.id });
      }
      case 'CreateSceneItem': {
        const scene = sceneOf(d.sceneName);
        if (!scene || !inputs.has(d.sourceName)) return err(600, 'No source.');
        const id = nextItemId++;
        scene.items.push({ id, source: d.sourceName, enabled: d.sceneItemEnabled !== false });
        return ok({ sceneItemId: id });
      }
      case 'GetSceneItemEnabled':
      case 'SetSceneItemEnabled': {
        const item = sceneOf(d.sceneName)?.items.find((i) => i.id === d.sceneItemId);
        if (!item) return err(600, 'No scene item.');
        if (type === 'SetSceneItemEnabled') {
          item.enabled = d.sceneItemEnabled;
          return ok(undefined);
        }
        return ok({ sceneItemEnabled: item.enabled });
      }
      case 'GetSceneItemList': {
        const scene = sceneOf(d.sceneName);
        if (!scene) return err(600, 'No scene.');
        return ok({ sceneItems: scene.items.map((i) => ({ sceneItemId: i.id, sourceName: i.source, inputKind: inputs.get(i.source)?.kind ?? null, sceneItemEnabled: i.enabled })) });
      }
      case 'CallVendorRequest':
        if (d.vendorName !== 'obs-browser' || d.requestType !== 'emit_event') return err(604, 'No vendor.');
        return ok({ vendorName: d.vendorName, requestType: d.requestType, responseData: {} });
      default:
        return err(204, `Your request type is not valid: ${type}`);
    }
  }

  const server = createServer((_req, res) => {
    res.writeHead(426);
    res.end();
  });
  server.on('upgrade', (req, socket) => {
    connections++;
    const key = req.headers['sec-websocket-key'];
    const accept = createHash('sha1').update(key + GUID).digest('base64');
    const protocol = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((s) => s.trim()).includes('obswebsocket.json') ? 'Sec-WebSocket-Protocol: obswebsocket.json\r\n' : '';
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n${protocol}\r\n`);
    const salt = randomBytes(16).toString('base64');
    const challenge = randomBytes(16).toString('base64');
    let identified = false;
    const peer = new Peer(
      socket,
      (text) => {
        const msg = JSON.parse(text);
        if (msg.op === 1 && !identified) {
          identifies.push(msg.d);
          if (state.closeOnIdentify) {
            peer.close(state.closeOnIdentify, '');
            return;
          }
          if (password !== null && msg.d.authentication !== b64sha(b64sha(password + salt) + challenge)) {
            peer.close(4009, 'Authentication failed.');
            return;
          }
          identified = true;
          peer.send({ op: 2, d: { negotiatedRpcVersion: 1 } });
        } else if (msg.op === 6 && identified) {
          const { requestType, requestId, requestData } = msg.d;
          requests.push({ type: requestType, data: requestData });
          const hooked = state.hook?.({ type: requestType, data: requestData });
          if (hooked === 'drop') return peer.drop();
          if (hooked === 'silence') return;
          const r = hooked && typeof hooked === 'object' ? hooked : answer(requestType, requestData ?? {});
          peer.send({ op: 7, d: { requestType, requestId, requestStatus: { result: r.code === 100, code: r.code, ...(r.comment ? { comment: r.comment } : {}) }, ...(r.data ? { responseData: r.data } : {}) } });
        }
      },
      () => peers.delete(peer),
    );
    peers.add(peer);
    if (!state.noHello) peer.send({ op: 0, d: { obsStudioVersion: '32.2.1', obsWebSocketVersion: '5.7.4', rpcVersion: 1, ...(password !== null ? { authentication: { challenge, salt } } : {}) } });
  });
  await new Promise((r) => server.listen(options.port ?? 0, '127.0.0.1', r));
  const port = server.address().port;

  return {
    port,
    requests,
    identifies,
    get connections() {
      return connections;
    },
    get openPeers() {
      return peers.size;
    },
    scenes,
    inputs,
    transitions,
    own,
    look,
    changes,
    say,
    get program() {
      return program;
    },
    get preview() {
      return preview;
    },
    setHook(hook) {
      state.hook = hook;
    },
    /** Accept the upgrade and never say Hello: not OBS's WebSocket server. */
    silenceHello(on = true) {
      state.noHello = on;
    },
    /** Close every handshake with this code (4010: an RPC version OBS does not support). */
    closeOnIdentify(code) {
      state.closeOnIdentify = code;
    },
    /** What OBS does when someone presses Disconnect in its session list. */
    kick() {
      for (const p of peers) p.close(4011, 'You have been disconnected by the server.');
    },
    /** Only the ExitStarted event: the Bridge must end the session itself. */
    exitStarted() {
      for (const p of peers) p.send({ op: 5, d: { eventType: 'ExitStarted', eventIntent: 1 } });
    },
    /** OBS closing: ExitStarted, then the connection goes. */
    exit() {
      for (const p of peers) {
        p.send({ op: 5, d: { eventType: 'ExitStarted', eventIntent: 1 } });
        p.close(1001);
      }
    },
    close: () =>
      new Promise((r) => {
        for (const p of peers) p.drop();
        server.close(() => r());
      }),
  };
}
