// THE SMALL WINDOW THAT LETS SAFARI REACH NOACG BRIDGE, the page's half (issue #5250, docs/BRIDGE.md
// §1e). Safari lets no secure page reach a program on the same computer, but a window opened from the
// Bridge's own address may talk to the page that opened it. The page hands each request to that window
// over a channel of their own; the window sends it and hands the answer back. The window's half is
// cli/src/playout/pageWindow.ts.
//
// Nothing goes late and nothing is sent twice: the window must start a request within START_MS of the
// asking or drop it. A request that cannot be shown to have stayed here is never called "not sent".

import { practised } from '../model/practicePage';
import { isSafari, localNetworkGateApplies, localNetworkPermission } from './localNetwork';

/** The number both halves name; another number does not talk. */
const TALK = { noacg: 'bridge-window', v: 1 } as const;
/** The window starts a request within this long of its asking, or never. */
const START_MS = 1000;
/** No word of a start by now: the window is gone or stuck, and what became of the request is not known. */
const HEARD_MS = START_MS + 250;
/** The window greets once a second, so one still there after a reload is heard well within this. */
const FIND_MS = 2500;
/** How long a window just opened may take to answer. */
const OPEN_MS = 5000;
/** A greeting may have left the window just before our channel reached it. */
const SETTLE_MS = 500;
const REMEMBER = 'noacg-bridge-window';

/** The request never left this page. */
export class WindowNotSent extends Error {}
/** The request was handed over and nothing says what became of it. */
export class WindowSilent extends Error {
  /** The window did its part: it started the request, and the Bridge gave no answer in the page's time. */
  readonly started: boolean;
  constructor(message: string, started = false) {
    super(message);
    this.started = started;
  }
}

/** `none`: no window. `connecting`: one was just opened, or was there before a reload. */
export type BridgeWindowState = 'none' | 'connecting' | 'ready';
export type OpenedWindow = 'ready' | 'blocked' | 'silent';

/** The browser's part, so a test can stand in for it. */
export interface BridgeWindowIo {
  open: (url: string) => Window | null;
  /** Every message this page receives. */
  listen: (hear: (event: MessageEvent) => void) => void;
  /** Whether this tab had the window before a reload. */
  remembered: () => boolean;
  remember: (had: boolean) => void;
}

interface Waiting {
  started: boolean;
  start: () => void;
  answer: (response: Response) => void;
  fail: (error: Error) => void;
}

interface Answer {
  ready?: true;
  id?: string;
  started?: true;
  unsent?: true;
  failed?: string;
  status?: number;
  bytes?: ArrayBuffer;
}

export function createBridgeWindow(address: string, io: BridgeWindowIo) {
  const origin = new URL(address).origin;
  let win: Window | null = null;
  let port: MessagePort | null = null;
  let connectedAt = 0;
  let state: BridgeWindowState = 'none';
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  let watch: ReturnType<typeof setInterval> | undefined;
  let asked = 0;
  // Its own for each page load, so no answer to an older page's request can fit one of these.
  const session = Math.random().toString(36).slice(2);
  const waiting = new Map<string, Waiting>();
  const listeners = new Set<() => void>();

  const become = (next: BridgeWindowState, ms = 0) => {
    clearTimeout(giveUp);
    if (next === 'connecting') giveUp = setTimeout(() => become('none'), ms);
    if (next === state) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };

  /** The channel is gone: nothing says what became of what was handed over. */
  const cut = () => {
    port?.close();
    port = null;
    clearInterval(watch);
    for (const request of [...waiting.values()]) request.fail(new WindowSilent('The NoaCG Bridge window went away.'));
    waiting.clear();
  };

  const lose = () => {
    cut();
    win = null;
    io.remember(false);
    become('none');
  };

  const hear = (answer: Answer) => {
    const request = answer.id === undefined ? undefined : waiting.get(answer.id);
    if (!request) return;
    if (answer.started) return request.start();
    waiting.delete(answer.id!);
    if (answer.unsent) request.fail(new WindowNotSent('The NoaCG Bridge window was too slow, so nothing was sent.'));
    else if (typeof answer.status === 'number') request.answer(new Response(answer.status === 204 ? null : answer.bytes, { status: answer.status }));
    else request.fail(new TypeError(answer.failed ?? 'Load failed'));
  };

  /** Hand the window our end of a channel, addressed to the Bridge's own origin and no other. */
  const connect = () => {
    cut();
    const channel = new MessageChannel();
    port = channel.port1;
    connectedAt = Date.now();
    channel.port1.onmessage = ({ data }: MessageEvent<Answer>) => {
      if (port !== channel.port1 || !data) return;
      if (!data.ready) return hear(data);
      io.remember(true);
      watch = setInterval(() => {
        if (win?.closed) lose();
      }, 500);
      become('ready');
    };
    win!.postMessage(TALK, origin, [channel.port2]);
  };

  io.listen((event) => {
    const greeting = event.data as { noacg?: unknown; v?: unknown; page?: unknown } | null;
    if (event.origin !== origin || !event.source || greeting?.noacg !== TALK.noacg || greeting.v !== TALK.v) return;
    if (win && !win.closed && event.source !== win) {
      // One left from before a reload, when a press was quicker than its greeting. It greets only the page
      // that opened it, so nobody else uses it.
      (event.source as Window).close();
      return;
    }
    // Connected, unless the window says that it has no page: it was reloaded.
    if (event.source === win && port && (greeting.page === true || Date.now() - connectedAt < SETTLE_MS)) return;
    win = event.source as Window;
    connect();
  });
  if (io.remembered()) become('connecting', FIND_MS);

  const live = () => {
    if (win?.closed) lose();
    return state === 'ready' ? port : null;
  };

  /** The channel, waiting for one that is on its way no longer than `ms`. */
  const channel = (ms: number, signal?: AbortSignal | null) => new Promise<MessagePort | null>((resolve) => {
    const now = live();
    if (now || state === 'none') return resolve(now);
    const settle = () => {
      if (state === 'connecting' && !signal?.aborted) return;
      done();
    };
    const done = () => {
      clearTimeout(timer);
      listeners.delete(settle);
      signal?.removeEventListener('abort', settle);
      resolve(live());
    };
    const timer = setTimeout(done, ms);
    listeners.add(settle);
    signal?.addEventListener('abort', settle);
  });

  return {
    state: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** Open the window. Called in the press itself, or the browser blocks it. A window held before,
     *  which may be stuck or on another page, is closed. */
    open: (): Promise<OpenedWindow> => {
      const before = win;
      cut();
      before?.close();
      win = io.open(`${origin}/window`);
      if (!win) {
        lose();
        return Promise.resolve('blocked');
      }
      const opened = win;
      become('connecting', OPEN_MS);
      return new Promise((resolve) => {
        const settle = () => {
          if (win === opened && state === 'connecting') return;
          listeners.delete(settle);
          if (win === opened && state === 'ready') return resolve('ready');
          // Nothing of ours answered there, so it is of no use to anybody.
          if (win === opened) lose();
          opened.close();
          resolve('silent');
        };
        listeners.add(settle);
      });
    },

    /** `fetch`, through the window. */
    request: async (url: string, init: RequestInit): Promise<Response> => {
      const by = Date.now() + START_MS;
      const { signal } = init;
      const through = await channel(START_MS, signal);
      if (!through) throw new WindowNotSent('The NoaCG Bridge window is not open.');
      if (signal?.aborted) throw new WindowNotSent('Given up before it was sent.');
      const headers = init.headers as Record<string, string>;
      const id = `${session}.${(asked += 1)}`;
      return new Promise<Response>((resolve, reject) => {
        const end = () => {
          clearTimeout(unheard);
          signal?.removeEventListener('abort', leave);
        };
        const request: Waiting = {
          started: false,
          start: () => {
            request.started = true;
            clearTimeout(unheard);
          },
          answer: (response) => {
            end();
            resolve(response);
          },
          fail: (error) => {
            end();
            reject(error);
          },
        };
        // The page gives up, and so does the window. It may have gone all the same.
        const leave = () => {
          waiting.delete(id);
          through.postMessage({ abort: id });
          request.fail(new WindowSilent('No answer in time.', request.started));
        };
        const unheard = setTimeout(() => {
          leave();
          // A window that starts nothing is no connection: its next greeting makes a new one.
          if (port !== through) return;
          cut();
          become('connecting', FIND_MS);
        }, Math.max(0, by - START_MS + HEARD_MS - Date.now()));
        signal?.addEventListener('abort', leave);
        waiting.set(id, request);
        through.postMessage({ id, route: new URL(url).pathname, body: init.body ?? undefined, auth: headers.authorization, by });
      });
    },
  };
}
export type BridgeWindow = ReturnType<typeof createBridgeWindow>;

const browserIo: BridgeWindowIo = {
  // Never `noopener`, which would part the two.
  open: (url) => window.open(url, '', 'popup,width=420,height=200'),
  listen: (hear) => window.addEventListener('message', hear),
  remembered: () => {
    try { return sessionStorage.getItem(REMEMBER) === '1'; } catch { return false; }
  },
  remember: (had) => {
    try {
      if (had) sessionStorage.setItem(REMEMBER, '1');
      else sessionStorage.removeItem(REMEMBER);
    } catch { /* A browser without storage opens the window again after a reload. */ }
  },
};

/** One for each Bridge address this page has used: usually one. */
const windows = new Map<string, BridgeWindow>();
const anyWindow = new Set<() => void>();
/** Run `changed` when any of them opens or goes: the page may be paired to another address meanwhile. */
export function watchBridgeWindows(changed: () => void): () => void {
  anyWindow.add(changed);
  return () => {
    anyWindow.delete(changed);
  };
}
export function bridgeWindowAt(address: string): BridgeWindow {
  const { origin } = new URL(address);
  let held = windows.get(origin);
  if (!held) {
    windows.set(origin, (held = createBridgeWindow(origin, browserIo)));
    held.subscribe(() => {
      for (const listener of [...anyWindow]) listener();
    });
  }
  return held;
}

/** Whether Safari knows a permission that lets the page in without a window; undefined until asked. */
let permitted: boolean | undefined;

/** Whether this can be a page that needs the window: a public https page in Safari. Known at once, so
 *  any other browser's request goes exactly as it always did. Never a practice page, which reaches no Bridge. */
export function mayNeedBridgeWindow(address: string): boolean {
  return practised === null && isSafari() && window.location.protocol === 'https:' && localNetworkGateApplies(window.location.origin, address);
}

/** Whether it does: a Safari that learns the permission needs none. */
export async function bridgeWindowNeeded(address: string): Promise<boolean> {
  if (!mayNeedBridgeWindow(address)) return false;
  permitted ??= (await localNetworkPermission()) !== 'unknown';
  return !permitted;
}

/** What stands in the way of a page that needs the window, or null while it is open and answers. */
export function windowProblem(address: string): string | null {
  const state = bridgeWindowAt(address).state();
  if (state === 'ready') return null;
  return state === 'connecting' ? 'Connecting to the NoaCG Bridge window…' : 'Safari needs the small NoaCG Bridge window. Open it in Playout settings and leave it open.';
}

/** This page needs the window and has none, so it reaches no Bridge. */
export function bridgeWindowMissing(address: string): boolean {
  return !permitted && mayNeedBridgeWindow(address) && bridgeWindowAt(address).state() !== 'ready';
}

/** Run `changed` when the window of a page that needs one opens or goes. */
export function watchBridgeWindow(address: string, changed: () => void): () => void {
  return mayNeedBridgeWindow(address) ? bridgeWindowAt(address).subscribe(changed) : () => {};
}
