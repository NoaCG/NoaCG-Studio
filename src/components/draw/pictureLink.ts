// THE LINE BETWEEN THE DRAWING PAGE AND THE PICTURE WINDOW (docs/work-specs/draw-on-picture/spec.md
// R7 to R16), inside one browser, over a BroadcastChannel. Nothing here reaches a server.
//
// THE RULE IT KEEPS: a picture window changes on a Take or Marks off, and on nothing else. The one
// exception is a window that was itself reloaded: it is given back exactly what it held.

import type { Mark } from './marks';

/** What a picture window holds. `n` numbers the press that put it up, `at` is the time of its Take. */
export interface Picture { n: number; at: number; still: Blob; marks: Mark[]; shown: boolean }

/** What a picture window says about itself. `wants`: the picture it held before a reload. `visible`: the
 *  browser is painting it. `framed`: the picture it has painted a frame of, which a covered window never does. */
export interface WindowState { win: string; n: number | null; framed: number | null; wants: number | null; visible: boolean; full: boolean }

type ToWindow =
  | { t: 'ping' }
  | { t: 'take'; picture: Picture }
  | { t: 'bare'; n: number; of: number }
  | { t: 'give'; win: string; picture: Picture }
  | { t: 'copy'; win: string };
type FromWindow =
  | ({ t: 'here' } & WindowState)
  | { t: 'held'; win: string; picture: Picture }
  | { t: 'bye'; win: string };
export type LinkMessage = ToWindow | FromWindow;

export interface Channel {
  postMessage: (message: LinkMessage) => void;
  onmessage: ((event: { data: LinkMessage }) => void) | null;
  close: () => void;
}
export const CHANNEL = 'noacg-draw';
export const openChannel = (): Channel => new BroadcastChannel(CHANNEL) as unknown as Channel;

export interface PictureEnd { tell: () => void; holds: () => boolean; close: () => void }

/** The picture window's end. `paint` puts a picture up whole, or throws and leaves the old one. */
export function createPictureEnd(o: {
  channel: Channel;
  win: string;
  paint: (picture: Picture) => Promise<void>;
  look: () => { visible: boolean; full: boolean };
  /** Run once the browser has painted what is there now; never, in a window it does not paint. */
  framed: (run: () => void) => void;
  /** The number of the picture held, kept across this window's own reload. */
  memory: { read: () => number | null; write: (n: number) => void };
}): PictureEnd {
  let held: Picture | null = null;
  let framed: number | null = null;
  let wants = o.memory.read();
  let closed = false;
  let line = Promise.resolve();
  const tell = () => {
    if (!closed) o.channel.postMessage({ t: 'here', win: o.win, n: held?.n ?? null, framed, wants: held ? null : wants, ...o.look() });
  };
  const put = async (next: Picture) => {
    await o.paint(next);
    held = next;
    wants = null;
    o.memory.write(next.n);
  };
  const act = async (message: LinkMessage) => {
    if (closed) return;
    if (message.t === 'take') await put(message.picture);
    else if (message.t === 'bare' && held?.n === message.of) await put({ ...held, shown: false, n: message.n });
    else if (message.t === 'give' && message.win === o.win && !held && message.picture.n === wants) await put(message.picture);
    else if (message.t === 'copy' && message.win === o.win && held) return void o.channel.postMessage({ t: 'held', win: o.win, picture: held });
    else return;
    // Said at once, and again when a frame of it was painted: a covered window gets no frames.
    tell();
    const n = held?.n ?? null;
    o.framed(() => {
      if (held?.n !== n || framed === n) return;
      framed = n;
      tell();
    });
  };
  o.channel.onmessage = ({ data }) => {
    if (data.t === 'ping') return tell();
    // One at a time and in order, so a slow picture is never put up over a later one.
    line = line.then(() => act(data)).catch(() => undefined);
  };
  tell();
  return {
    tell,
    holds: () => held !== null,
    close: () => {
      if (closed) return;
      o.channel.postMessage({ t: 'bye', win: o.win });
      closed = true;
      o.channel.close();
    },
  };
}

/** What became of the last press, over every window that was open for it: `silent` when one did not
 *  answer, `covered` when it went up in one that nobody could see. */
export type PressState = 'none' | 'waiting' | 'up' | 'covered' | 'silent';
export interface DrawView { windows: WindowState[]; held: Picture | null; press: PressState }
export interface DrawEnd {
  view: () => DrawView;
  take: (still: Blob, marks: Mark[]) => void;
  marksOff: () => void;
  ping: () => void;
  close: () => void;
}

export const PING_MS = 1000;
export const ANSWER_MS = 2000;
/** A window that let this many pings pass unanswered is gone. */
const MISSED = 3;

/** The drawing page's end. `sends`: this page is the one of the browser that may send. */
export function createDrawEnd(o: {
  channel: Channel;
  sends: () => boolean;
  changed: () => void;
  now?: () => number;
  later?: (run: () => void, ms: number) => unknown;
}): DrawEnd {
  const now = o.now ?? Date.now;
  const later = o.later ?? ((run, ms) => setTimeout(run, ms));
  const windows = new Map<string, WindowState & { missed: number }>();
  /** What a window has said it holds, sent from here or copied from it. */
  let held: Picture | null = null;
  /** The last press: its picture, whether its time to answer is over, and what each window came to. */
  let press: { picture: Picture; late: boolean; lost: boolean; came: Map<string, 'waiting' | 'unpainted' | 'up'> } | null = null;
  let closed = false;

  // Above every number a window has said, so a page opened later never repeats one.
  const next = () => Math.max(now(), ...[press?.picture.n, held?.n, ...[...windows.values()].map((w) => w.n)].map((n) => (n ?? 0) + 1));
  const holding = () => (held && [...windows.values()].some((w) => w.n === held?.n) ? held : null);
  const pressState = (): PressState => {
    const came = [...(press?.came.values() ?? [])];
    if (!press) return 'none';
    // A window that went away without an answer took the press with it, unless another one has it.
    if (press.lost && held !== press.picture) return 'silent';
    if (!came.length) return 'none';
    if (came.includes('waiting')) return press.late ? 'silent' : 'waiting';
    if (!came.includes('unpainted')) return 'up';
    return press.late || [...windows.values()].some((w) => !w.visible) ? 'covered' : 'waiting';
  };

  const send = (picture: Picture, message: LinkMessage) => {
    const mine = { picture, late: false, lost: false, came: new Map([...windows.keys()].map((win) => [win, 'waiting' as const])) };
    press = mine;
    o.channel.postMessage(message);
    later(() => {
      mine.late = true;
      if (!closed && press === mine) o.changed();
    }, ANSWER_MS);
    o.changed();
  };

  const heard = (w: WindowState) => {
    windows.set(w.win, { ...w, missed: 0 });
    if (press && w.n === press.picture.n) {
      held = press.picture;
      // Painted once is up: covering the window afterwards takes nothing back.
      if (press.came.has(w.win) && press.came.get(w.win) !== 'up') press.came.set(w.win, w.framed === w.n ? 'up' : 'unpainted');
    }
    if (w.n !== null && !holding()) o.channel.postMessage({ t: 'copy', win: w.win });
    if (w.n === null && w.wants !== null && w.wants === held?.n && o.sends()) o.channel.postMessage({ t: 'give', win: w.win, picture: held });
  };
  const gone = (win: string) => {
    if (press?.came.get(win) === 'waiting') press.lost = true;
    press?.came.delete(win);
    return windows.delete(win);
  };

  o.channel.onmessage = ({ data }) => {
    if (closed) return;
    if (data.t === 'here') heard({ win: data.win, n: data.n, framed: data.framed, wants: data.wants, visible: data.visible, full: data.full });
    else if (data.t === 'held' && !holding()) held = data.picture;
    else if (data.t === 'bye') gone(data.win);
    else return;
    o.changed();
  };

  const ping = () => {
    if (closed) return;
    let left = false;
    for (const [win, w] of windows) {
      w.missed += 1;
      if (w.missed > MISSED) left = gone(win) || left;
    }
    o.channel.postMessage({ t: 'ping' });
    if (left) o.changed();
  };
  ping();

  return {
    view: () => ({ windows: [...windows.values()], held: holding(), press: pressState() }),
    take: (still, marks) => {
      if (!o.sends()) return;
      const picture = { n: next(), at: now(), still, marks, shown: true };
      send(picture, { t: 'take', picture });
    },
    marksOff: () => {
      const up = holding();
      if (!o.sends() || !up?.shown || pressState() === 'waiting') return;
      const picture = { ...up, n: next(), shown: false };
      send(picture, { t: 'bare', n: picture.n, of: up.n });
    },
    ping,
    close: () => {
      closed = true;
      o.channel.close();
    },
  };
}

/** What the drawing page says about its picture windows, most urgent first. `was`: one has answered
 *  since this page loaded; `opening`: a press of Open is still waiting for one, or got none. */
export function windowWords(view: DrawView, was: boolean, opening: 'no' | 'waiting' | 'failed'): string[] {
  const { windows, press } = view;
  if (!windows.length) {
    if (opening === 'failed') return ['No picture window opened. Allow pop-ups for this address.'];
    return opening === 'no' && was ? ['The picture window is closed.'] : [];
  }
  const words: string[] = [];
  const many = windows.length > 1;
  const one = many ? 'A picture window' : 'The picture window';
  if (press === 'silent') words.push(`${one} did not answer.`);
  if (press === 'covered') words.push(`${one} was covered. The mixer may still show the old picture.`);
  if (windows.some((w) => !w.visible)) words.push(many ? 'A picture window is covered. Leave a part of it showing, or close it.' : 'The picture window is covered. Leave a part of it showing.');
  else if (windows.some((w) => !w.full)) words.push('Not in full screen. Double-click the picture window, or crop it in your mixer.');
  if (many) words.push(`${windows.length} picture windows are open.`);
  return words;
}
