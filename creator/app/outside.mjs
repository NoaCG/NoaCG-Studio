// Plays the graphics that were made elsewhere, in their frame on the picture, and tries them out of sight. The
// calls come from here, never from the page of the window, and nobody waits long for an answer.
import fs from 'node:fs/promises';
import path from 'node:path';
import { hear, listens } from '../src/listen.mjs';
import { fits, hears, line as oneLine, ografControls, pageControls, presses, reads, saidOf, says, spxControls, valuesFor } from '../src/plays.mjs';

const PATIENCE = 3000;
const LOADING = 15_000;
const HEARING = 4000;
const SETTLED = 2500; // after this the graphic has come in
const LONGEST = 45_000; // for all of a try. A page can end its answers at any moment of it
const LATER = 1500; // a font or a picture can be missed a moment after the press
/** The names of the buttons, as the keys of the window have them. */
const BUTTONS = { Play: 'play', Update: 'update', Next: 'next', Stop: 'stop' };
export const STUCK = 'It stopped answering, for example because its code never comes to an end.';
/** Behind the picture that an agent gets: neither white nor black type gets lost on it. */
const GROUND = 'html { background: #4b5563 !important; }';

const later = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const bad = (...output) => ({ ok: false, output: output.join('\n'), picture: null });
const within = (ms, work) => Promise.race([work, later(ms)]);
/** Runs code in the page of a graphic. @returns {Promise<unknown>} undefined when it did not answer, null when that failed */
const ask = (page, code) => within(PATIENCE, (async () => await page.executeJavaScript(code) ?? null)().catch(() => null));

/** Closes a window that nobody sees. One whose page never answers does not end by a kind word. */
async function away(window) {
  if (window.isDestroyed()) return;
  if (await within(PATIENCE, window.webContents.executeJavaScript('1').catch(() => 1)) === undefined) window.webContents.forcefullyCrashRenderer();
  window.destroy();
}

export class Templates {
  /** By the address of its server: what is known of each, and what the person typed. */
  #all = new Map();
  /** By the same address: the last try, for as long as the files stay. */
  #tries = new Map();
  #turn = Promise.resolve();
  #here = [];
  #marks = 0;

  /** By the same address: what was heard in a page that does not say which fields it has. */
  #heard = new Map();
  #listening = Promise.resolve();

  /** @param {{ frame: (name: string) => object|undefined, window: () => object, ear: () => Promise<object>, folder: string, onChange: () => void }} options
   *   `window` opens one out of sight, `ear` one that is only listened to, `folder` is where a picture for an agent lies */
  constructor(options) { Object.assign(this, options); }

  follow(graphics) {
    this.#here = graphics;
    for (const [origin, { leaving }] of this.#all) if (!graphics.some((one) => one.origin === origin)) clearTimeout(leaving);
    for (const { origin, elsewhere } of graphics) {
      const one = this.#all.get(origin);
      const fields = elsewhere?.fields;
      if (elsewhere?.format !== 'html' || !one?.controls || JSON.stringify(one.fields) === JSON.stringify(fields)) continue;
      // The person named a field, or took one away.
      one.fields = fields;
      void this.#heard.get(origin)?.done.then((said) => { one.controls = pageControls(said, fields); this.onChange(); }).catch(() => {});
    }
    for (const all of [this.#all, this.#tries, this.#heard]) for (const origin of all.keys()) if (!graphics.some((one) => one.origin === origin)) all.delete(origin);
  }

  /** The controls of a graphic, or null when its page did not answer. Throws when it is the computer's fault. */
  async #controlsOf(page, { origin, changes, address, width, height, elsewhere: { format, manifest, fields } }) {
    if (format === 'ograf') return ografControls(manifest);
    if (format === 'html') {
      if (this.#heard.get(origin)?.changes !== changes) {
        // A computer that was busy for once is no fault of the page.
        const done = this.#listening.then(async () => await this.#listen(address, width, height) ?? await this.#listen(address, width, height));
        const one = { changes, done };
        this.#listening = done.catch(() => { if (this.#heard.get(origin) === one) this.#heard.delete(origin); });
        this.#heard.set(origin, one);
      }
      return pageControls(await this.#heard.get(origin).done, fields);
    }
    const said = await ask(page, reads());
    return said === undefined ? null : spxControls(said);
  }

  /** Each attempt has a page that has just loaded, in a window of its own. */
  #listen(address, width, height) {
    return hear(async (...how) => {
      const window = await this.ear(width, height);
      try {
        if (!await within(LOADING, window.loadURL(address).then(() => true, () => false))) return null;
        return await within(HEARING, window.webContents.executeJavaScript(listens(...how)).catch(() => null)) ?? null;
      } finally { await away(window); }
    }, fits);
  }

  /** Plays one once, for its small picture. */
  async playOnce(page, graphic) {
    const controls = await this.#controlsOf(page, graphic);
    if (controls) await ask(page, presses('play', valuesFor(graphic.elsewhere, controls, {})));
  }

  /** What the page of the window shows, all of it plain. */
  of({ origin, changes, elsewhere: { format, came, out }, missing }) {
    const { controls = null, typed = {}, on = false, asked = [], faults = [] } = this.#all.get(origin) ?? {};
    const tried = this.#tries.get(origin);
    const gone = missing().map((address) => { try { return oneLine(decodeURIComponent(address).replace(/^\/+/, '')); } catch { return address; } });
    return {
      format, came, typed, asked, faults,
      controls: controls && Object.fromEntries(Object.entries(controls).filter(([name]) => !['starts', 'schema'].includes(name))),
      // One without steps goes away by itself.
      on: on && controls?.steps !== 0,
      left: gone.filter((name) => out.includes(name)), missing: gone.filter((name) => !out.includes(name)),
      // It was tried without what the person typed since.
      empty: tried?.changes === changes && tried.empty === true && !Object.keys(typed).length,
    };
  }

  #about(origin) {
    if (!this.#all.has(origin)) this.#all.set(origin, { controls: null, typed: {}, on: true, asked: [], faults: [] });
    return this.#all.get(origin);
  }

  /** The frame of a graphic has loaded, for the first time or because its files changed. What was on comes back. */
  async loaded(graphic) {
    const { name, origin, elsewhere } = graphic;
    const frame = this.frame(name);
    if (!frame) return;
    const mark = this.#marks += 1;
    const begun = await ask(frame, `document.readyState === 'complete' && !globalThis.creatorBegun && (globalThis.creatorBegun = ${mark})`);
    if (begun !== mark && begun !== undefined) return;
    let controls = begun === undefined ? null : await this.#controlsOf(frame, graphic).catch(() => null);
    if (controls && elsewhere.format === 'html') {
      // Listening takes a while, and the page can have loaded again since. Without an answer it is only busy.
      const still = await ask(frame, `globalThis.creatorBegun === ${mark}`);
      if (still === undefined) controls = null;
      else if (still !== true) return;
    }
    if (!controls) {
      // A page that was busy for once is asked again, as long as it is there. One that has loaded since has a mark of its own.
      await later(LATER);
      await ask(frame, `globalThis.creatorBegun === ${mark} && (globalThis.creatorBegun = 0)`);
      const now = this.#here.find((one) => one.origin === origin);
      if (now) await this.loaded(now);
      return;
    }
    const one = this.#about(origin);
    Object.assign(one, { controls, format: elsewhere.format, fields: elsewhere.fields });
    void this.#follow(frame, one, mark).catch(() => { /* it is gone */ });
    if (one.on) await this.#press(frame, one, 'play', valuesFor(elsewhere, controls, one.typed));
    else await this.#hear(frame, one);
  }

  /** @param {string} button as in BUTTONS, or 'action' with the key of one of the graphic's own */
  async press({ name, origin, elsewhere }, button, key) {
    const one = this.#about(origin);
    const frame = this.frame(name);
    if (!frame || !one.controls) return;
    const what = Object.hasOwn(BUTTONS, button) ? BUTTONS[button] : one.controls.actions.some((own) => own.key === key) ? 'action' : null;
    if (!what) return;
    await this.#press(frame, one, what, valuesFor(elsewhere, one.controls, one.typed), key);
  }

  /** Keeps what the person typed, until the next press sends it. The window hears of it, because it draws the
   *  fields again when the person comes back to this graphic. */
  type({ origin }, key, value) {
    const one = this.#about(origin);
    if (one.controls?.fields.some((field) => field.key === key)) { one.typed = { ...one.typed, [key]: value }; this.onChange(); }
  }

  async #press(frame, one, what, values, key) {
    // Continue after the last step takes it off: a server of SPX stops it, and an OGraf graphic goes to its end.
    const last = what === 'next' && one.on && one.controls.steps > 1 && one.step >= one.controls.steps;
    if (last && one.format === 'spx') what = 'stop';
    if (what === 'next') one.step += 1;
    if (what === 'play') one.step = 1;
    if (last) one.on = false;
    if (what === 'play' || what === 'stop') {
      one.on = what === 'play';
      clearTimeout(one.leaving);
    }
    const told = await ask(frame, presses(what, values, key));
    // A server takes it off by itself after the time that its definition says, and so does this one. A page that loads
    // again before it plays has not begun that time.
    if (what === 'play' && told === true && one.on && one.controls.leaves) {
      clearTimeout(one.leaving);
      one.leaving = setTimeout(() => { void this.#press(frame, one, 'stop', {}).catch(() => { /* it is gone */ }); }, one.controls.leaves);
    }
    await this.#hear(frame, one);
    void later(LATER).then(() => this.#hear(frame, one)).catch(() => { /* it is gone */ });
  }

  /** Hears of every later fault too: an animation can break at its end, and a picture can be missed then. */
  async #follow(frame, one, mark) {
    for (let seen = 0; ;) {
      seen = await frame.executeJavaScript(hears(mark, seen));
      if (!Number.isInteger(seen)) return;
      await this.#hear(frame, one);
      await later(500);
    }
  }

  async #hear(frame, one) {
    const said = await ask(frame, says());
    // Its page can be gone, or load again. Then the next one tells.
    if (said) Object.assign(one, saidOf(said));
    this.onChange();
  }

  /** Whether a graphic loads and plays, seen out of sight. The same files are tried once.
   *  @returns {Promise<{ ok: boolean, output: string, picture: Buffer|null }>} */
  tryOut(graphic) {
    const was = this.#tries.get(graphic.origin);
    if (was?.changes === graphic.changes) return was.done;
    const one = { changes: graphic.changes, empty: false, done: null };
    one.done = this.#turn.then(() => this.#try(graphic, one));
    this.#turn = one.done.catch(() => {});
    // A fault of the computer is not one of the graphic, and the next look tries again.
    one.done.catch(() => { if (this.#tries.get(graphic.origin) === one) this.#tries.delete(graphic.origin); });
    this.#tries.set(graphic.origin, one);
    return one.done;
  }

  async #try(graphic, one) {
    // Others can be before it, and that is no time of its own.
    if (graphic.elsewhere.format === 'html') await this.#controlsOf(null, graphic);
    const window = this.window(graphic.width, graphic.height);
    try {
      return await within(LONGEST, this.#play(window, graphic, one)) ?? bad(STUCK);
    } finally { await away(window); }
  }

  async #play(window, graphic, one) {
    const { address, width, elsewhere } = graphic;
    const { webContents: page } = window;
    const loaded = await within(LOADING, window.loadURL(address).then(() => true, () => false));
    if (loaded === undefined) return bad(STUCK);
    if (!loaded) return bad('Its page cannot be loaded.');
    const controls = await this.#controlsOf(page, graphic);
    if (!controls) return bad(STUCK);
    if (controls.wrong) return bad(`${controls.wrong}.`);
    if (await ask(page, presses('play', valuesFor(elsewhere, controls, {}))) === undefined) return bad(STUCK);
    // Some come in later than others, and a busy computer is slower.
    let empty = true;
    for (let left = 4; empty && left; left -= 1) {
      await later(SETTLED);
      const plain = await within(PATIENCE, page.capturePage());
      empty = Boolean(plain) && !plain.isEmpty() && !plain.toBitmap().some((byte) => byte > 0);
    }
    one.empty = empty;
    const said = await ask(page, says());
    if (said === undefined) return bad(STUCK);
    const { faults } = saidOf(said);
    if (await within(PATIENCE, page.insertCSS(GROUND)) === undefined) return bad(STUCK);
    await later(150);
    const picture = await within(PATIENCE, page.capturePage());
    // On a busy computer a picture can take longer than an answer.
    if (!picture && await ask(page, '1') === undefined) return bad(STUCK);
    this.onChange();
    return { ok: !faults.length, output: faults.map((text) => `Its page reports: “${text}”`).join('\n'), picture: picture && !picture.isEmpty() ? picture.resize({ width: Math.min(1280, width) }).toPNG() : null };
  }

  /** How it looks now, for an agent that cannot look by itself.
   *  @returns {Promise<{ bytes: Buffer, file: string }|null>} */
  async picture(graphic) {
    const { picture } = await this.tryOut(graphic);
    if (!picture) return null;
    const file = path.join(this.folder, `picture-${new URL(graphic.origin).port}.png`);
    await fs.mkdir(this.folder, { recursive: true });
    await fs.writeFile(file, picture);
    return { bytes: picture, file };
  }
}
