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

/** A page whose process died stays in the list, and even its address cannot be asked for. */
export const living = (frame) => { try { return !frame.isDestroyed() && Boolean(frame.url); } catch { return false; } };

/** What a page answers, and null when it cannot. A page that loads again never answers what it was asked before, and one that
 *  comes back at the same address looks as if it never left: nobody waits longer than this for one. */
export const answerOf = (frame, code, patience = 10_000) => new Promise((done) => {
  if (!frame) return void done(null);
  const { url } = frame;
  const end = (answer) => { clearInterval(looking); clearTimeout(late); done(answer); };
  const late = setTimeout(() => end(null), patience);
  const looking = setInterval(() => { if (!living(frame) || frame.url !== url) end(null); }, 100);
  frame.executeJavaScript(code).then(end, () => end(null));
});

export class Watch {
  /** By address: how often it did not answer in a row. */
  #silent = new Map();
  /** By address: the state of its files when it was stuck. */
  #stuck = new Map();
  /** By page: the address of its graphic, because a dead one does not tell it any more. */
  #pages = new WeakMap();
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
    const frames = this.frames();
    for (const frame of frames) if (living(frame)) this.#pages.set(frame, URL.parse(frame.url)?.origin);
    for (const map of [this.#silent, this.#stuck]) for (const origin of map.keys()) if (!graphics.some((one) => one.origin === origin)) map.delete(origin);
    await Promise.all(graphics.filter((one) => !this.stuck(one)).map(async ({ origin, stamp }) => {
      const own = frames.filter((frame) => living(frame) && this.#pages.get(frame) === origin);
      const died = !own.length && frames.some((frame) => !living(frame) && this.#pages.get(frame) === origin);
      const answers = own.length
        // It counts once however many of its pages are silent, and one that answers clears it: they share a process.
        ? await Promise.race([Promise.any(own.map((frame) => frame.executeJavaScript('true'))).catch(() => true), later(PATIENCE).then(() => false)])
        : !died;
      if (answers) { this.#silent.delete(origin); return; }
      const times = (this.#silent.get(origin) ?? 0) + 1;
      this.#silent.set(origin, times);
      if (times < TRIES) return;
      this.#silent.delete(origin);
      this.#stuck.set(origin, stamp);
      try { if (own.length) this.end(own[0].osProcessId); } catch { /* it ended by itself */ }
      this.onChange();
    }));
  }
}
