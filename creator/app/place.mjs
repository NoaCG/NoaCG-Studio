// Where the window was, how large, and how large everything in it is, for the next start.
import fs from 'node:fs';
import path from 'node:path';

export const LEAST = { width: 960, height: 620 };
const USUAL = { width: 1440, height: 900 };
const SIZES = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
/** So much of the window's upper edge has to be on a screen, or nobody could take hold of it. */
const HOLD = 120;

/** @param {object|null} kept
 *  @param {{ x: number, y: number, width: number, height: number }[]} screens without the bars of the system */
export function fitting(kept, screens) {
  const whole = kept && ['x', 'y', 'width', 'height'].every((one) => Number.isInteger(kept[one]));
  const zoom = SIZES.includes(kept?.zoom) ? kept.zoom : 1;
  if (!whole) return { bounds: USUAL, maximized: false, zoom };
  const { x, y } = kept;
  const there = screens.find((one) => Math.min(x + Math.max(kept.width, LEAST.width), one.x + one.width) - Math.max(x, one.x) >= HOLD && y >= one.y - 10 && y <= one.y + one.height - 40);
  // A window from a larger screen would have its buttons outside this one.
  const [width, height] = ['width', 'height'].map((one) => Math.max(LEAST[one], Math.min(kept[one], (there ?? screens[0])[one])));
  return { bounds: { width, height, ...(there && { x, y }) }, maximized: kept.maximized === true, zoom };
}

export const readPlace = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

/** What a press of Ctrl or Cmd with this key does to the size of everything: 1 larger, -1 smaller, 0 as usual. */
export function sizeKey({ type, key, control, meta, alt }, mac = process.platform === 'darwin') {
  if (type !== 'keyDown' || alt || !(mac ? meta : control)) return null;
  return { '+': 1, '=': 1, '-': -1, _: -1, 0: 0 }[key] ?? null;
}
/** The page needs so much room, or its buttons lie outside the window. */
const ROOM = { width: 900, height: 520 };
/** The size that a person chose, or the largest below it that this window has room for. */
export const roomFor = (zoom, { width, height }) => SIZES.findLast((one) => one <= Math.min(zoom, Math.max(1, Math.min(width / ROOM.width, height / ROOM.height))));
export const nextSize = (zoom, step) => (step ? SIZES[Math.min(SIZES.length - 1, Math.max(0, SIZES.indexOf(zoom) + step))] : 1);

/** Follows the window, and writes it down a moment after it was moved. */
export class Place {
  #late = null;

  constructor({ file, window, zoom }) {
    Object.assign(this, { file, window, zoom });
    window.on('resize', () => this.show());
    for (const what of ['resize', 'move', 'maximize', 'unmaximize']) window.on(what, () => { clearTimeout(this.#late); this.#late = setTimeout(() => this.keep(), 500); });
  }

  size(step) {
    this.zoom = nextSize(this.#shown(), step);
    this.show();
    this.keep();
  }

  /** A page that has loaded again begins with the usual size, and a smaller window can have less room. */
  show() { this.window.webContents.setZoomFactor(this.#shown()); }

  #shown() {
    const [width, height] = this.window.getContentSize();
    return roomFor(this.zoom, { width, height });
  }

  keep() {
    clearTimeout(this.#late);
    if (this.window.isDestroyed()) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify({ ...this.window.getNormalBounds(), maximized: this.window.isMaximized(), zoom: this.zoom }));
    } catch { /* the next start has the usual size */ }
  }
}
