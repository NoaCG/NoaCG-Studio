// The small pictures above the large one: each graphic is played once out of sight, at its own size.
import { BrowserWindow, session } from 'electron';
import { firstPlay } from './frames.mjs';
import { playOnce } from './outside.mjs';

const WIDTH = 300; // twice what the page shows, for sharp screens
const QUIET = 700; // files often change several at a time
const SETTLED = 2500; // after this the graphic has come in
const STUCK = 45_000; // a graphic whose code never ends gives no picture

export class Thumbnails {
  #kept = new Map();
  #window = null;
  #busy = false;
  #closed = false;

  /** @param {(width: number, height: number) => BrowserWindow} window opens one out of sight */
  constructor(onChange, window) { Object.assign(this, { onChange, window }); }

  /** The newest picture of each graphic, as an address for an image. */
  of(graphic) { return this.#kept.get(graphic.origin)?.picture ?? null; }

  /** Takes what is new or changed, one at a time. */
  follow(graphics) {
    for (const origin of this.#kept.keys()) if (!graphics.some((one) => one.origin === origin)) this.#kept.delete(origin);
    for (const { origin, address: url, changes: stamp, width, height, elsewhere } of graphics) {
      const kept = this.#kept.get(origin);
      if (kept?.stamp === stamp) continue;
      this.#kept.set(origin, { stamp, picture: kept?.picture ?? null, due: Date.now() + QUIET, url, width, height, elsewhere });
    }
    void this.#work();
  }

  close() {
    this.#closed = true;
    this.#window?.destroy();
  }

  async #work() {
    if (this.#busy) return;
    this.#busy = true;
    let next;
    while (!this.#closed && (next = [...this.#kept].find(([, one]) => one.due))) {
      const [origin, one] = next;
      const wait = one.due - Date.now();
      if (wait > 0) { await later(wait); continue; }
      one.due = null;
      const taken = this.#take(one).catch(() => null);
      const picture = await Promise.race([taken, later(STUCK).then(() => undefined)]);
      if (picture === undefined && !this.#closed) {
        // Its process answers nobody any more, so the next graphic gets a new one.
        this.#window?.webContents.forcefullyCrashRenderer();
        this.#window?.destroy();
        this.#window = null;
      }
      // Changed or gone in the meantime: its turn comes again, or not at all.
      if (picture && this.#kept.get(origin) === one) { one.picture = picture; this.onChange(); }
    }
    this.#busy = false;
  }

  async #take({ url, width, height, elsewhere }) {
    this.#window ??= this.window(width, height);
    const { webContents } = this.#window;
    this.#window.setContentSize(width, height);
    await this.#window.loadURL(url);
    if (elsewhere) await playOnce(webContents, { elsewhere });
    else await webContents.executeJavaScript(firstPlay());
    // Some come in later than others, and a busy computer is slower.
    for (let left = 3; ; left -= 1) {
      await later(SETTLED);
      const picture = (await webContents.capturePage()).resize({ width: WIDTH, quality: 'best' });
      if (!left || picture.toBitmap().some((byte) => byte > 0)) return picture.isEmpty() ? null : picture.toDataURL();
    }
  }

}

/** Windows that nobody sees, for the pictures. They keep nothing.
 *  @param {() => string[]} origins as for `closed`
 *  @returns {(width: number, height: number) => BrowserWindow} */
export function outOfSight(origins) {
  const own = session.fromPartition('creator-thumbnails');
  closed(own, origins);
  return (width, height) => {
    const window = new BrowserWindow({
      show: false, width, height, useContentSize: true, transparent: true, frame: false, enableLargerThanScreen: true,
      webPreferences: { session: own, offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, disableDialogs: true, backgroundThrottling: false },
    });
    window.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    window.webContents.setAudioMuted(true);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    return window;
  };
}

const originOf = (url) => URL.parse(url)?.origin.replace(/^ws:/, 'http:');

/** Whether a page may ask for this: Creator's own for what its policy lets through, and a graphic only for what
 *  its own address has. Other programs on this computer listen at addresses of the same kind. */
function mayAsk({ url, resourceType, frame }, origins) {
  if (!/^(http|ws)s?:/.test(url) || resourceType === 'mainFrame') return true;
  const to = originOf(url);
  let from;
  try {
    let one = resourceType === 'subFrame' ? frame.parent : frame;
    // An empty frame in a graphic has no address of its own, and it asks for that graphic.
    while (one.parent && !/^https?:/.test(one.url)) one = one.parent;
    from = one.url;
  } catch { /* A frame on its way out has no address any more. It is told apart below. */ }
  return from && /^https?:/.test(from) ? to === originOf(from) : origins().includes(to);
}

/** A graphic gets no camera, no notifications and no downloads, and nothing fetches dictionaries.
 *  @param {() => string[]} origins the addresses of the graphics */
export function closed(own, origins) {
  own.webRequest.onBeforeRequest((details, done) => done({ cancel: !mayAsk(details, origins) }));
  own.setSpellCheckerEnabled(false);
  own.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  own.setPermissionCheckHandler(() => false);
  own.on('will-download', (event) => event.preventDefault());
  // Its pages come from this computer. A call between browsers (WebRTC) is not held back by the policy
  // of a page: with this and the window's own setting it finds no way out.
  void own.setProxy({ proxyRules: 'http://127.0.0.1:9', proxyBypassRules: '127.0.0.1' });
}

const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
