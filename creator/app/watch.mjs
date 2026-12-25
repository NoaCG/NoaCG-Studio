// A graphic with an endless loop never answers again, and neither does anything that shares its process.
// Each graphic gets a process of its own, and one that is stuck is ended and taken out of the picture
// until its files change.

const EVERY = 2000;
/** Nobody waits longer for a picture, and a slow computer still answers in this time. */
const PATIENCE = 2500;
const TRIES = 4;

const later = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** The addresses of the graphics differ only in their port, which is not enough for a process of its own.
 *  This header asks for one. */
export function apart(session) {
  session.webRequest.onHeadersReceived({ urls: ['http://127.0.0.1/*'] }, ({ responseHeaders }, done) => done({ responseHeaders: { ...responseHeaders, 'Origin-Agent-Cluster': ['?1'] } }));
}

export class Watch {
  /** By address: how often it did not answer in a row. */
  #silent = new Map();
  /** By address: the state of its files when it was stuck. */
  #stuck = new Map();
  #closed = false;

  /** @param {{ frames: () => object[], graphics: () => object[], end?: (pid: number) => void, onChange: () => void }} options */
  constructor({ frames, graphics, end = (pid) => process.kill(pid), onChange }) {
    Object.assign(this, { frames, graphics, end, onChange });
  }

  stuck({ origin, stamp }) { return this.#stuck.get(origin) === stamp; }

  async run() {
    while (!this.#closed) {
      await later(EVERY);
      await this.look().catch(() => { /* the next look */ });
    }
  }

  close() { this.#closed = true; }

  async look() {
    const graphics = this.graphics();
    for (const map of [this.#silent, this.#stuck]) for (const origin of map.keys()) if (!graphics.some((one) => one.origin === origin)) map.delete(origin);
    await Promise.all(graphics.filter((one) => !this.stuck(one)).map(async (one) => {
      const { origin, stamp } = one;
      const own = this.frames().filter((frame) => frame.url.startsWith(`${origin}/`));
      // It counts once however many of its pages are silent, and one that answers clears it: they share a process.
      const answers = !own.length || await Promise.race([Promise.any(own.map((frame) => frame.executeJavaScript('true'))).catch(() => true), later(PATIENCE).then(() => false)]);
      if (answers) { this.#silent.delete(origin); return; }
      const times = (this.#silent.get(origin) ?? 0) + 1;
      this.#silent.set(origin, times);
      if (times < TRIES) return;
      this.#silent.delete(origin);
      this.#stuck.set(origin, stamp);
      try { this.end(own[0].osProcessId); } catch { /* it ended by itself */ }
      this.onChange();
    }));
  }
}
