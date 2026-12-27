// One kept obs-websocket 5 session per OBS on this computer
// (docs/work-specs/bridge-obs-adapter/spec.md, "Session, failure and reconnect").
//
// Why kept: every obs-websocket connection writes two lines in OBS's log, so a connection per
// command would write thousands an hour under the page's /state polling. The session is opened by
// the first request that needs it and reopened by the next request after it is lost, at most once
// a second. There is no timer of its own: the Bridge contacts OBS only when the page asks.
//
// Nothing airs by itself. A reconnect sends the handshake and nothing else, and a request is never
// sent twice: a mutating request whose answer never came is `uncertain`, a read is `unreachable`.
// After 4011 (someone disconnected the Bridge in OBS's session list) nothing reconnects until
// `connect()`, as the protocol requires.
//
// The password comes from OBS's config at every open and is used for the handshake only. No error
// this file builds carries it or the authentication string derived from it.

import { createHash } from 'node:crypto';
import { connect as tcpConnect } from 'node:net';
import type { AgentError, ObsSetupState } from './protocol.js';
import { ObsFailure, type ObsHello, type ObsLine, type ObsReply } from './adapters/obsLogic.js';
import { DEFAULT_OBS_PORT, type ObsSettingsRead } from './obsSettings.js';

export interface ObsConnectionOptions {
  /** Read at every open: a port or password changed in OBS is followed. */
  readSettings: () => ObsSettingsRead;
  /** The target's `port`, which overrides the config's. */
  port?: number;
  now?: () => number;
  /** 3 s by the spec; tests pass less. */
  requestTimeoutMs?: number;
  /** The gap between two opens: at most one a second by the spec. */
  reopenGapMs?: number;
}

/** General (1) for `ExitStarted`, Config (2) for the scene collection switch, Transitions (16) for a
 *  scene change that is still running. */
const EVENT_SUBSCRIPTIONS = 1 | 2 | 16;
/** After this long a transition counts as over: OBS can tell of a start and never of its end. */
export const TRANSITION_AT_MOST_MS = 20_000;

const CLOSE_STATES: Record<number, ObsSetupState> = { 4009: 'password', 4010: 'old', 4011: 'kicked' };

const b64sha = (s: string) => createHash('sha256').update(s).digest('base64');
/** base64(sha256(base64(sha256(password + salt)) + challenge)), obs-websocket's protocol.md. */
export function obsAuthentication(password: string, salt: string, challenge: string): string {
  return b64sha(b64sha(password + salt) + challenge);
}

/** The sentence the page shows for each setup state (the spec's table). */
export function setupSentence(state: ObsSetupState, port: number): string {
  switch (state) {
    case 'not-found':
      return 'No OBS settings were found for this user on this computer (or they could not be read). Is OBS installed here? A portable OBS: start the Bridge with --obs-config.';
    case 'server-off':
      return "OBS's WebSocket server is off. In OBS, open Tools > WebSocket Server Settings, tick Enable WebSocket server, press OK.";
    case 'not-running':
      return `OBS is not answering on port ${port}. Start OBS. (If OBS was started with --websocket_port, that port is not in its settings.)`;
    case 'not-obs':
      return `Something on port ${port} is not OBS's WebSocket server (obs-websocket 4, or another program).`;
    case 'password':
      return 'OBS refused the password in its own settings. If OBS was started with --websocket_password, start it without.';
    case 'old':
      return 'This OBS is too old for NoaCG. OBS 28 or later is needed.';
    case 'kicked':
      return "Someone disconnected NoaCG Bridge in OBS's session list. Press Connect to reconnect.";
  }
}

const setupError = (setup: ObsSetupState, port: number): AgentError => ({ hop: 'target', code: setup === 'kicked' ? 'refused' : 'unreachable', detail: setupSentence(setup, port), setup });

interface Pending {
  type: string;
  mutates: boolean;
  resolve: (r: ObsReply) => void;
  reject: (e: ObsFailure) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface Session {
  ws: WebSocket;
  port: number;
  hello: ObsHello;
  pending: Map<string, Pending>;
  /** The transition OBS said it started and has not said it ended. */
  transition?: { name: string; at: number };
}

export class ObsConnection implements ObsLine {
  private session: Session | null = null;
  private opening: Promise<Session> | null = null;
  private kicked = false;
  private lastOpenAt = -Infinity;
  private lastOpenError: AgentError | null = null;
  private nextId = 1;
  /** Bumped by `close()` and `connect()`, so an open still in flight when they ran is discarded. */
  private epoch = 0;
  /** Counts opened sessions, so what is cached "for the session" can tell a new one. */
  opened = 0;
  private readonly now: () => number;
  private readonly requestTimeoutMs: number;
  private readonly reopenGapMs: number;

  constructor(private readonly options: ObsConnectionOptions) {
    this.now = options.now ?? Date.now;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 3_000;
    this.reopenGapMs = options.reopenGapMs ?? 1_000;
  }

  /** The page's Connect / Try again: clears the 4011 latch and opens a fresh session now. */
  async connect(): Promise<ObsHello> {
    this.kicked = false;
    this.lastOpenAt = -Infinity;
    this.lastOpenError = null;
    this.epoch++;
    this.opening = null;
    this.drop();
    return (await this.ensure()).hello;
  }

  /** The Hello of the open session, opening one if none is. */
  async hello(): Promise<ObsHello> {
    return (await this.ensure()).hello;
  }

  transitioning(): string | null {
    const running = this.session?.transition;
    return running && this.now() - running.at < TRANSITION_AT_MOST_MS ? running.name : null;
  }

  /** One request. `mutates` says what a lost answer means: `uncertain` (it may have happened) or
   *  `unreachable` (a read). `timeoutMs` is what is left of the verb's budget. Never resent. */
  async request(type: string, data: Record<string, unknown> | undefined, mutates: boolean, timeoutMs = this.requestTimeoutMs): Promise<ObsReply> {
    const session = await this.ensure();
    const requestId = String(this.nextId++);
    return new Promise<ObsReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        session.pending.delete(requestId);
        reject(new ObsFailure(lostAnswer(type, mutates, 'no answer came in time')));
      }, Math.max(1, Math.min(timeoutMs, this.requestTimeoutMs)));
      session.pending.set(requestId, { type, mutates, resolve, reject, timer });
      try {
        session.ws.send(JSON.stringify({ op: 6, d: { requestType: type, requestId, ...(data ? { requestData: data } : {}) } }));
      } catch {
        clearTimeout(timer);
        session.pending.delete(requestId);
        reject(new ObsFailure(lostAnswer(type, mutates, 'the connection to OBS dropped')));
      }
    });
  }

  /** Close the session, for a Bridge that stops. */
  close(): void {
    this.epoch++;
    this.opening = null;
    this.drop();
  }

  private drop(why = 'the connection to OBS was closed'): void {
    const s = this.session;
    this.session = null;
    if (s) {
      this.failPending(s, why);
      closeQuietly(s.ws);
    }
  }

  private failPending(s: Session, why: string, setup?: ObsSetupState): void {
    for (const p of s.pending.values()) {
      clearTimeout(p.timer);
      const error = lostAnswer(p.type, p.mutates, why);
      p.reject(new ObsFailure(setup ? { ...error, setup } : error));
    }
    s.pending.clear();
  }

  private async ensure(): Promise<Session> {
    if (this.kicked) throw new ObsFailure(setupError('kicked', this.options.port ?? DEFAULT_OBS_PORT));
    if (this.session) return this.session;
    if (this.opening) return this.opening;
    if (this.now() - this.lastOpenAt < this.reopenGapMs) {
      throw new ObsFailure(this.lastOpenError ?? { hop: 'target', code: 'unreachable', detail: 'The connection to OBS was just lost. Try again in a moment.' });
    }
    this.lastOpenAt = this.now();
    const epoch = this.epoch;
    const opening = this.open(epoch).then(
      (s) => {
        if (this.opening === opening) this.opening = null;
        this.lastOpenError = null;
        return s;
      },
      (e: unknown) => {
        if (this.opening === opening) this.opening = null;
        const error = e instanceof ObsFailure ? e.error : { hop: 'target' as const, code: 'unreachable' as const, detail: 'OBS could not be reached.' };
        this.lastOpenError = error;
        if (error.setup === 'kicked') this.kicked = true;
        throw new ObsFailure(error);
      },
    );
    this.opening = opening;
    return opening;
  }

  /** Try the socket first; the settings only explain a failure, so an OBS started with
   *  `--websocket_port` given as the target's port still connects. */
  private async open(epoch: number): Promise<Session> {
    const read = this.options.readSettings();
    const settings = read.found ? read.settings : null;
    const port = this.options.port ?? settings?.port ?? DEFAULT_OBS_PORT;
    const WS = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
    if (!WS) throw new ObsFailure({ hop: 'agent', code: 'unsupported', detail: 'This Bridge runs on a Node without WebSocket. Node 22 or later is needed for OBS.' });

    const explain = async (): Promise<ObsSetupState> => {
      if (await listening(port)) return 'not-obs';
      if (!settings) return 'not-found';
      return settings.enabled ? 'not-running' : 'server-off';
    };

    const result = await new Promise<OpenOutcome>((resolve) => {
      let ws: WebSocket;
      try {
        ws = new WS(`ws://127.0.0.1:${port}`, 'obswebsocket.json');
      } catch {
        resolve({ unknown: true });
        return;
      }
      let settled = false;
      /** Set by Hello; the handshake is past its first step once it is. */
      let hello: ObsHello | undefined;
      const onMessage = (m: MessageEvent) => {
        const msg = parseFrame(m);
        if (!msg) {
          finish({ setup: 'not-obs' });
        } else if (msg.op === 0 && !hello) {
          const d = msg.d;
          hello = { obsWebSocketVersion: str(d.obsWebSocketVersion), obsStudioVersion: str(d.obsStudioVersion) };
          const identify: Record<string, unknown> = { rpcVersion: 1, eventSubscriptions: EVENT_SUBSCRIPTIONS };
          const auth = d.authentication as { salt?: string; challenge?: string } | undefined;
          if (auth && typeof auth.salt === 'string' && typeof auth.challenge === 'string') {
            identify.authentication = obsAuthentication(settings?.password ?? '', auth.salt, auth.challenge);
          }
          ws.send(JSON.stringify({ op: 1, d: identify }));
        } else if (msg.op === 2 && hello) {
          finish({ session: { ws, port, hello, pending: new Map() } });
        }
      };
      const finish = (r: OpenOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        // The handshake's listener holds the settings (the password): it goes with the handshake.
        ws.removeEventListener('message', onMessage);
        if (!('session' in r)) closeQuietly(ws);
        resolve(r);
      };
      const timer = setTimeout(() => finish({ setup: 'not-obs' }), this.requestTimeoutMs);
      // A refused port fires `error` and no `close` in Node's WebSocket: the settings explain it.
      ws.addEventListener('error', () => {
        if (!hello) finish({ unknown: true });
      });
      ws.addEventListener('close', (c) => {
        const state = CLOSE_STATES[c.code];
        if (state) finish({ setup: state });
        else finish(hello ? { setup: 'not-obs' } : { unknown: true });
      });
      ws.addEventListener('message', onMessage);
    });

    if ('session' in result) {
      if (epoch !== this.epoch) {
        // Closed (or reconnected) while this handshake ran: never attach a session nobody holds.
        result.session.ws.close(1000);
        throw new ObsFailure({ hop: 'target', code: 'unreachable', detail: 'The connection to OBS was closed while it was opening.' });
      }
      this.attach(result.session);
      return result.session;
    }
    // A wrong password without any settings means there were none to read it from.
    const setup = 'setup' in result ? (result.setup === 'password' && !settings ? 'not-found' : result.setup) : await explain();
    throw new ObsFailure(setupError(setup, port));
  }

  private attach(s: Session): void {
    this.session = s;
    this.opened++;
    s.ws.addEventListener('message', (m) => {
      const msg = parseFrame(m);
      if (!msg) return;
      const d = msg.d;
      if (msg.op === 7) {
        const p = s.pending.get(String(d.requestId));
        if (!p) return;
        s.pending.delete(String(d.requestId));
        clearTimeout(p.timer);
        const st = (d.requestStatus ?? {}) as { result?: boolean; code?: number; comment?: string };
        p.resolve({ ok: st.result === true, code: typeof st.code === 'number' ? st.code : 0, ...(st.comment ? { comment: st.comment } : {}), data: (d.responseData as Record<string, unknown>) ?? {} });
      } else if (msg.op === 5 && d.eventType === 'ExitStarted' && this.session === s) {
        // OBS is closing: the session ends, and the next request finds it gone.
        this.drop('OBS is closing');
      } else if (msg.op === 5 && d.eventType === 'SceneTransitionStarted') {
        s.transition = { name: str((d.eventData as Record<string, unknown> | undefined)?.transitionName) ?? '', at: this.now() };
      } else if (msg.op === 5 && d.eventType === 'SceneTransitionEnded') {
        s.transition = undefined;
      }
    });
    s.ws.addEventListener('close', (c) => {
      if (this.session === s) this.session = null;
      const state = CLOSE_STATES[c.code];
      if (state === 'kicked') this.kicked = true;
      this.failPending(s, state === 'kicked' ? 'OBS disconnected the Bridge' : 'the connection to OBS dropped', state);
    });
  }
}

function lostAnswer(type: string, mutates: boolean, why: string): AgentError {
  return mutates
    ? { hop: 'target', code: 'uncertain', detail: `${type} was sent to OBS and ${why}: it may or may not have happened. Look at OBS before repeating it.` }
    : { hop: 'target', code: 'unreachable', detail: `OBS did not answer ${type}: ${why}.` };
}

type OpenOutcome = { session: Session } | { setup: ObsSetupState } | { unknown: true };

/** One obs-websocket message, or null for one that is not JSON. */
function parseFrame(m: MessageEvent): { op?: number; d: Record<string, unknown> } | null {
  try {
    const msg = JSON.parse(String(m.data)) as { op?: number; d?: Record<string, unknown> };
    return { op: msg.op, d: msg.d ?? {} };
  } catch {
    return null;
  }
}

function closeQuietly(ws: WebSocket): void {
  try {
    ws.close(1000);
  } catch {
    // already closing
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = tcpConnect({ host: '127.0.0.1', port });
    const done = (r: boolean) => {
      sock.destroy();
      resolve(r);
    };
    sock.setTimeout(1000, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}
