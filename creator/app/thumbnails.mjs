// The small pictures above the large one: each graphic is played once out of sight, at its own size.
import { BrowserWindow, session } from 'electron';
import { firstPlay, mayAsk } from './frames.mjs';
import { LISTENS } from '../src/serve.mjs';

const WIDTH = 300; // twice what the page shows, for sharp screens
const QUIET = 700; // files often change several at a time
const SETTLED = 2500; // after this the graphic has come in
const STUCK = 45_000; // a graphic whose code never ends gives no picture

export class Thumbnails {
  #kept = new Map();
  #window = null;
  #busy = false;
  #closed = false;

  /** @param {(width: number, height: number) => BrowserWindow} window opens one out of sight
   *  @param {(page: object, graphic: object) => Promise<unknown>} play plays one that was made elsewhere */
  constructor(onChange, window, play) { Object.assign(this, { onChange, window, play }); }

  /** The newest picture of each graphic, as an address for an image. */
  of(graphic) { return this.#kept.get(graphic.origin)?.picture ?? null; }

  /** Takes what is new or changed, one at a time. */
  follow(graphics) {
    for (const origin of this.#kept.keys()) if (!graphics.some((one) => one.origin === origin)) this.#kept.delete(origin);
    for (const graphic of graphics) {
      const { origin, changes: stamp } = graphic;
      const kept = this.#kept.get(origin);
      if (kept?.stamp === stamp) continue;
      this.#kept.set(origin, { stamp, picture: kept?.picture ?? null, due: Date.now() + QUIET, graphic });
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
      const told = await Promise.race([taken, later(STUCK).then(() => undefined)]);
      const { picture, blank = true } = told ?? {};
      // An empty picture, or none, can be the window's fault. The graphic gets one more turn, after the others.
      const again = told !== undefined && blank && !one.again && this.#kept.get(origin) === one;
      if ((told === undefined || again) && !this.#closed) {
        // Its process answers nobody any more, so the next graphic gets a new one.
        this.#window?.webContents.forcefullyCrashRenderer();
        this.#window?.destroy();
        this.#window = null;
      }
      if (again) {
        this.#kept.delete(origin);
        this.#kept.set(origin, Object.assign(one, { again, due: Date.now() }));
        continue;
      }
      // Changed or gone in the meantime: its turn comes again, or not at all.
      if (picture && this.#kept.get(origin) === one) { one.picture = picture; this.onChange(); }
    }
    this.#busy = false;
  }

  async #take({ graphic }) {
    const { address, width, height, elsewhere } = graphic;
    this.#window ??= this.window(width, height);
    const { webContents } = this.#window;
    this.#window.setContentSize(width, height);
    await this.#window.loadURL(address);
    if (elsewhere) await this.play(webContents, graphic);
    else await webContents.executeJavaScript(firstPlay());
    // Some come in later than others, and a busy computer is slower.
    for (let left = 3; ; left -= 1) {
      await later(SETTLED);
      const picture = (await webContents.capturePage()).resize({ width: WIDTH, quality: 'best' });
      const blank = !picture.toBitmap().some((byte) => byte > 0);
      if (!left || !blank) return picture.isEmpty() ? null : { picture: picture.toDataURL(), blank };
    }
  }

}

/** Windows that nobody sees, for the pictures. They keep nothing.
 *  @param {() => string[]} origins as for `closed`
 *  @returns {(width: number, height: number) => BrowserWindow} */
export function outOfSight(origins, own = session.fromPartition('creator-thumbnails')) {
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

/** The same for the window that looks for the fields of a page. Nothing that a page stores there reaches another
 *  one, and its requests say where they come from.
 *  @returns {(width: number, height: number) => Promise<BrowserWindow>} */
export function listener(origins) {
  const own = session.fromPartition('creator-listening');
  const open = outOfSight(origins, own);
  own.webRequest.onBeforeSendHeaders(({ requestHeaders }, done) => done({ requestHeaders: { ...requestHeaders, [LISTENS]: '1' } }));
  return async (...size) => { await own.clearStorageData(); return open(...size); };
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
