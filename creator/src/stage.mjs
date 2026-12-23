// The graphics of a project as the window shows them: `noacg preview`'s own server for each one, which
// follows every change of its files. The window frames them in place of the preview's page.
import fs from 'node:fs';
import path from 'node:path';
import { readPreviewPackage, startPreview } from '@noacg/cli/dist/preview/server.js';

export class Stage {
  #shown = new Map();
  #turn = Promise.resolve();

  /**
   * @param {{ project: string, embedIn: string, state: string, onChange: () => void, onLost?: () => void }} options
   *   `embedIn` is the window's origin, `state` a folder for the servers' own notes,
   *   `onLost` asks for another `follow`
   */
  constructor({ project, embedIn, state, onChange, onLost = onChange }) {
    Object.assign(this, { project, embedIn, state, onChange, onLost });
  }

  /** What the window draws. `stamp` and `panelStamp` change when a frame has to load again. */
  get graphics() {
    return [...this.#shown].map(([name, one]) => ({ name, ...one.about }));
  }

  /** Follows the graphics that are in the project now. One that cannot be shown does not stop the others. */
  follow(names) {
    this.#turn = this.#turn.then(async () => {
      let changed = false;
      for (const [name, one] of this.#shown) {
        // A folder that was removed and made again is another one: the preview follows the old one.
        if (names.includes(name) && same(one.folder, folderAt(path.join(this.project, name)))) continue;
        await this.#end(name, one);
        changed = true;
      }
      for (const name of names) {
        if (this.#shown.has(name)) continue;
        try { await this.#begin(name); changed = true; } catch { /* half written by an agent: the next look tries again */ }
      }
      this.#shown = new Map(names.filter((name) => this.#shown.has(name)).map((name) => [name, this.#shown.get(name)]));
      if (changed) this.onChange();
    });
    return this.#turn;
  }

  async close() {
    await this.#turn;
    for (const [name, one] of [...this.#shown]) await this.#end(name, one);
  }

  async #begin(name) {
    const dir = path.join(this.project, name);
    const folder = folderAt(dir);
    // Any free port: the window finds it, and nobody types this address.
    const preview = await startPreview({ dir, port: 0, idleMs: 2 ** 31 - 1, stateDir: this.state, embedIn: this.embedIn });
    const { hostname, port } = new URL(preview.contentUrl);
    const one = { preview, folder, stop: new AbortController(), about: { ...await this.#read(dir), origin: `http://${hostname}:${port}`, stamp: 0, panelStamp: 0 } };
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
    const { entry, name: title, width, height } = await readPreviewPackage(dir);
    return {
      title, width, height, entry,
      panel: fs.existsSync(path.join(dir, 'controlpanel.html')),
    };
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
          const change = JSON.parse(message.slice(6));
          // Half written: what was known stays.
          Object.assign(one.about, await this.#read(dir).catch(() => null), {
            stamp: one.about.stamp + (change.graphic || change.page ? 1 : 0),
            panelStamp: one.about.panelStamp + (change.panel ? 1 : 0),
          });
          this.onChange();
        }
      }
    } catch { /* it ended, with its graphic or with the window */ }
  }

  async #end(name, { preview, stop }) {
    this.#shown.delete(name);
    stop.abort();
    await preview.close();
  }
}

const folderAt = (dir) => fs.statSync(dir, { throwIfNoEntry: false, bigint: true });
const same = (a, b) => Boolean(a && b) && a.ino === b.ino && a.dev === b.dev && a.birthtimeNs === b.birthtimeNs;
