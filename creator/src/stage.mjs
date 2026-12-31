// The graphics of a project as the window shows them: `noacg preview`'s own server for each one, which
// follows every change of its files. The window frames them in place of the preview's page. A template that
// was made elsewhere has a server of Creator's own (src/serve.mjs).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readPreviewPackage, startPreview } from '@noacg/cli/dist/preview/server.js';
import { isSource } from './conversation.mjs';
import { aboutTemplate, addressOf, serveTemplate } from './serve.mjs';

/** The preview tells of a change within this time, or it missed it. */
const PATIENCE = 600;

export class Stage {
  #shown = new Map();
  /** By name: why a folder cannot be shown. */
  #failed = new Map();
  #turn = Promise.resolve();

  /**
   * @param {{ project: string, embedIn: string, state: string, onChange: () => void, onLost?: () => void }} options
   *   `embedIn` is the window's origin, `state` a folder for the servers' own notes,
   *   `onLost` asks for another `follow`
   */
  constructor({ project, embedIn, state, onChange, onLost = onChange }) {
    Object.assign(this, { project, embedIn, state, onChange, onLost });
  }

  /** What the window draws. `stamp` and `panelStamp` change when a frame has to load again, `changes`
   *  with every change that can be seen. */
  get graphics() {
    return [...this.#shown].map(([name, one]) => ({ name, ...one.about }));
  }

  /** The graphics that could not be shown at the last look. While an agent writes that can be for a moment. */
  get failed() { return [...this.#failed].map(([name, about]) => ({ name, ...about })); }

  /** Work on the files of a graphic whose picture shows the outcome already, so it does not load again for it:
   *  not when the preview tells of the change while the work still writes, and not after it. Work that gives `false` found
   *  that the picture does not show it, and then it does load again. */
  async shownAlready(name, work) {
    const one = this.#shown.get(name);
    if (!one) return work();
    const now = () => marks(path.join(this.project, name), one.known, one.note).graphic;
    // The change before this one can still wait to be told. The picture does not show that one.
    const behind = now() !== one.seen.graphic;
    one.waiting = true;
    try {
      const shows = await work() !== false;
      if (!behind && shows) one.seen.graphic = now();
      if (shows) one.about.changes += 1;
      this.onChange();
    } finally {
      one.waiting = false;
      // What was held back when the work failed is looked at now.
      if (this.#shown.get(name) === one) this.#lookLater(name, one);
    }
  }

  /** Follows the graphics that are in the project now. One that cannot be shown does not stop the others.
   *  @param {boolean} [writing] whether somebody still writes: then a change is looked at a moment later. Otherwise
   *    the pictures are told to load before this is through, however late the preview tells of the change
   *  @param {Record<string, { format: string, at: string, title: string }>} [elsewhere] those of them that were made elsewhere */
  follow(names, writing = false, elsewhere = {}) {
    const done = this.#turn.then(async () => {
      let changed = false;
      const failed = new Map();
      for (const [name, one] of this.#shown) {
        // A folder that was removed and made again is another one: the preview follows the old one.
        if (names.includes(name) && fromOf(one.note) === fromOf(elsewhere[name]) && same(one.folder, folderAt(path.join(this.project, name)))) { if (writing) this.#lookLater(name, one); else await this.#look(name, one); this.#name(one, elsewhere[name]); continue; }
        await this.#end(name, one);
        changed = true;
      }
      for (const name of names) {
        if (this.#shown.has(name)) continue;
        try { await this.#begin(name, elsewhere[name]); changed = true; } catch (error) { failed.set(name, { why: error.message, ...(elsewhere[name] && { elsewhere: true }) }); /* the next look tries again */ }
      }
      changed ||= JSON.stringify([...failed]) !== JSON.stringify([...this.#failed]);
      this.#failed = failed;
      this.#shown = new Map(names.filter((name) => this.#shown.has(name)).map((name) => [name, this.#shown.get(name)]));
      if (changed) this.onChange();
    });
    // What went wrong once does not stop the looks after it.
    this.#turn = done.catch(() => {});
    return done;
  }

  async close() {
    await this.#turn;
    for (const [name, one] of [...this.#shown]) await this.#end(name, one);
  }

  /** A template from elsewhere can get another name, or a field by hand, without a change of its files. */
  #name(one, note) {
    if (!note || (note.title === one.about.title && JSON.stringify(note.fields) === JSON.stringify(one.note.fields))) return;
    one.note = note;
    one.about.title = note.title;
    one.about.elsewhere = { ...one.about.elsewhere, fields: note.fields };
    this.onChange();
  }

  async #begin(name, note = null) {
    const dir = path.join(this.project, name);
    const folder = folderAt(dir);
    if (note) {
      const known = new Map();
      const about = await aboutTemplate(dir, note);
      const one = { folder, note, known, seen: marks(dir, known, note), stop: new AbortController() };
      one.preview = await serveTemplate({ dir, note, embedIn: this.embedIn, onChange: () => void this.#look(name, one) });
      const { origin, page } = one.preview;
      one.about = { ...this.#asTemplate(note, about), origin, address: `${origin}${page}`, missing: one.preview.missing, stamp: 0, panelStamp: 0, changes: 0 };
      this.#shown.set(name, one);
      return;
    }
    // Any free port: the window finds it, and nobody types this address. The preview also takes the one after it,
    // and Windows keeps some for itself. Then it starts again, with others.
    const begin = (tries) => startPreview({ dir, port: 0, idleMs: 2 ** 31 - 1, stateDir: this.state, embedIn: this.embedIn })
      .catch((error) => { if (error.code === 'EACCES' && tries > 1) return begin(tries - 1); throw error; });
    const preview = await begin(5);
    const { hostname, port } = new URL(preview.contentUrl);
    const known = new Map();
    const about = await this.#read(dir).catch(async (error) => { await preview.close(); throw error; });
    const origin = `http://${hostname}:${port}`;
    const one = { preview, folder, stop: new AbortController(), known, seen: marks(dir, known), about: { ...about, origin, address: `${origin}${addressOf(about.entry)}`, stamp: 0, panelStamp: 0, changes: 0 } };
    this.#shown.set(name, one);
    void this.#listen(name, one, dir);
    // A preview can end by itself, when its folder went away.
    void preview.closed.then(() => {
      if (this.#shown.get(name) !== one) return;
      this.#shown.delete(name);
      one.stop.abort();
      this.onLost();
    });
  }

  async #read(dir) {
    let found = await readPreviewPackage(dir);
    // A page that says no title goes by its folder's name. So does one that is only being written, and that one is
    // empty until it is whole: it would stand beside its own place in the show for a moment.
    if (found.name === path.basename(found.root)) {
      if (!fs.statSync(path.join(found.root, found.entry)).size) throw new Error(`"${found.entry}" is empty.`);
      found = await readPreviewPackage(dir);
    }
    const { entry, name: title, width, height } = found;
    return {
      title: words(title), width, height, entry,
      panel: fs.existsSync(path.join(dir, 'controlpanel.html')),
    };
  }

  #asTemplate({ format, top = '', out = [], zip, fields }, { title, width, height, manifest }) {
    return { title, width, height, entry: null, panel: false, elsewhere: { format, manifest, fields, out: out.map((name) => (name.startsWith(top) ? name.slice(top.length) : name)), came: Boolean(zip) } };
  }

  /** The preview tells its page of every change. Here the window is that page. */
  async #listen(name, one, dir) {
    try {
      const answer = await fetch(new URL('/events?page=creator', one.preview.url), { signal: one.stop.signal });
      let text = '';
      for await (const part of answer.body.pipeThrough(new TextDecoderStream())) {
        text += part;
        const whole = text.split('\n\n');
        text = whole.pop();
        for (const message of whole) {
          if (!message.startsWith('data: ')) continue;
          await this.#renew(one, dir);
        }
      }
    } catch { /* it ended, with its graphic or with the window */ }
  }

  /** A frame loads again only when its files are others than those it shows: on a slow computer the preview
   *  tells of a change after Creator saw it by itself, and that is not a second one. */
  async #renew(one, dir, now = marks(dir, one.known, one.note)) {
    if (one.waiting) now.graphic = one.seen.graphic;
    const [graphic, panel] = [now.graphic !== one.seen.graphic, now.panel !== one.seen.panel];
    one.seen = now;
    // Half written: what was known stays.
    const about = await (one.note ? aboutTemplate(dir, one.note).then((found) => this.#asTemplate(one.note, found)) : this.#read(dir)).catch(() => null);
    Object.assign(one.about, about, about?.entry && { address: `${one.about.origin}${addressOf(about.entry)}` }, {
      stamp: one.about.stamp + (graphic ? 1 : 0),
      panelStamp: one.about.panelStamp + (panel ? 1 : 0),
      changes: one.about.changes + (graphic ? 1 : 0),
    });
    this.onChange();
  }

  /** On Linux a file that was put in the place of another one can escape the preview's watcher. So
   *  whenever Creator knows that something changed, it also looks itself, a moment later. */
  #lookLater(name, one) {
    clearTimeout(one.look);
    one.look = setTimeout(() => this.#look(name, one), PATIENCE);
  }

  async #look(name, one) {
    if (this.#shown.get(name) !== one) return;
    const dir = path.join(this.project, name);
    const now = marks(dir, one.known, one.note);
    if (now.graphic !== one.seen.graphic || now.panel !== one.seen.panel) await this.#renew(one, dir, now);
  }

  async #end(name, { preview, stop, look }) {
    this.#shown.delete(name);
    clearTimeout(look);
    stop.abort();
    await preview.close();
  }
}

/** A title as it reads, not as it is written in a page. */
const SIGNS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };
const words = (title) => title.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d{1,6})|#x([0-9a-f]{1,5}));/gi, (all, name, ten, hex) => {
  if (name) return SIGNS[name.toLowerCase()];
  const code = ten ? Number(ten) : Number.parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
});

/** Windows refuses a look at what is just being removed: it is not there any more. */
const statOf = (at, options) => { try { return fs.statSync(at, { throwIfNoEntry: false, ...options }); } catch { return undefined; } };
const fromOf = (note) => (note ? `${note.format} ${note.at}` : undefined);
const folderAt = (dir) => statOf(dir, { bigint: true });
const same = (a, b) => Boolean(a && b) && a.ino === b.ino && a.dev === b.dev && a.birthtimeNs === b.birthtimeNs;

/** A file larger than this, such as a video, is another one when its time is another one. */
const READ = 8 * 1024 * 1024;

/** The files of a graphic as they are now: what a person edits, and the control panel. By what is in them,
 *  because the check of a graphic writes all of its files again as they were. No check writes into one from elsewhere.
 *  @param {Map<string, { stat: string, holds: string }>} known what was read before, by file
 *  @param {object} [note] of a template from elsewhere, where every file is somebody's own */
function marks(dir, known, note) {
  const mark = (name) => {
    const at = path.join(dir, name);
    const stat = statOf(at);
    if (!stat?.isFile()) return '';
    const now = `${stat.size} ${stat.mtimeMs}`;
    if (known.get(name)?.stat !== now) {
      let holds = now;
      // One that cannot be read now, or is written this moment, is read again at the next look.
      try { if (!note && stat.size <= READ) holds = createHash('sha1').update(fs.readFileSync(at)).digest('hex'); } catch { return `${name} ${now}`; }
      known.set(name, { stat: now, holds });
    }
    return `${name} ${known.get(name).holds}`;
  };
  let names = [];
  try { names = fs.readdirSync(dir, { recursive: true }); } catch { /* it is being removed */ }
  return { graphic: names.filter((name) => note || isSource(path.basename(name))).map(mark).join('\n'), panel: mark('controlpanel.html') };
}
