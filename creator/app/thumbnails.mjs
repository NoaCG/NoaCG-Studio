// The small pictures above the large one: each graphic is played once out of sight, at its own size.
import { BrowserWindow, session } from 'electron';
import { firstPlay, only } from './frames.mjs';
import { LISTENS } from '../src/serve.mjs';

const WIDTH = 300; // twice what the page shows, for sharp screens
const QUIET = 700; // files often change several at a time
const TYPED = 2000; // somebody who types goes on
const SETTLED = 2500; // after this the graphic has come in
const STUCK = 45_000; // a graphic whose code never ends gives no picture

export class Thumbnails {
  #kept = new Map();
  #window = null;
  #busy = false;
  #closed = false;

  /** @param {(width: number, height: number) => BrowserWindow} window opens one out of sight
   *  @param {(page: object, graphic: object) => Promise<unknown>} play plays one that was made elsewhere
   *  @param {(graphic: object) => Record<string, object>} typed what the person typed below a graphic, by its field
   *  @param {(graphic: object) => Promise<Record<string, unknown>|null>} words the values that it shows with that, or null for those in its files */
  constructor(onChange, window, { play, typed, words }) { Object.assign(this, { onChange, window, play, typed, words }); }

  /** The newest picture of each graphic, as an address for an image. */
  of(graphic) { return this.#kept.get(graphic.origin)?.picture ?? null; }

  /** Takes what is new or changed, one at a time. */
  follow(graphics) {
    for (const origin of this.#kept.keys()) if (!graphics.some((one) => one.origin === origin)) this.#kept.delete(origin);
    for (const graphic of graphics) {
      const { origin, changes } = graphic;
      const typed = JSON.stringify(this.typed(graphic));
      const kept = this.#kept.get(origin);
      if (kept?.changes === changes && kept.typed === typed) continue;
      this.#kept.set(origin, { changes, typed, picture: kept?.picture ?? null, due: Date.now() + (kept?.changes === changes ? TYPED : QUIET), graphic });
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
    while (!this.#closed && (next = [...this.#kept].filter(([, one]) => one.due).sort(([, a], [, b]) => a.due - b.due)[0])) {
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
    else await webContents.executeJavaScript(firstPlay(await this.words(graphic)));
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
  only(own, origins);
  own.setSpellCheckerEnabled(false);
  own.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  own.setPermissionCheckHandler(() => false);
  own.on('will-download', (event) => event.preventDefault());
}

const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
