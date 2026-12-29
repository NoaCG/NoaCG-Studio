// The small pictures of Basics. The page draws them itself, from the graphics' own page and styles, so that
// they are there at once and follow every color and typeface that the person tries.
import { make } from './dom.mjs';

const sheet = (css) => { const one = new CSSStyleSheet(); one.replaceSync(css); return one; };
const FRAME = sheet(`
  :host { all: initial; display: block; width: 100%; aspect-ratio: 16 / 9; container-type: inline-size; overflow: hidden; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  .whole { position: relative; width: 1920px; height: 1080px; transform-origin: 0 0; transform: scale(calc(100cqw / 1920px)); font-family: var(--font-heading); }
`);
// Off air a graphic is not seen.
const ON_AIR = sheet('.whole > * { opacity: 1; }');
const styles = new Map();

const light = (hex) => [1, 3, 5].reduce((sum, at, i) => {
  const part = parseInt(hex.slice(at, at + 2), 16) / 255;
  return sum + [0.2126, 0.7152, 0.0722][i] * (part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
}, 0);
const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
/** The letters on the person's color, by the rule of the graphics themselves (src/basics/shared.js). */
const lettersOn = ({ accent, panel, ink }) => (contrast(accent, panel) >= Math.min(3.4, contrast(accent, ink)) ? panel : ink);

/** @param {{ design: string, drawing: { body: string, css: string } }} one of the graphics
 *  @param {string} ground what lies behind it */
export function picture({ design, drawing }, ground) {
  const element = make('span', { class: 'drawn', ariaHidden: 'true' });
  element.style.background = ground;
  const shadow = element.attachShadow({ mode: 'open' });
  if (!styles.has(design)) styles.set(design, sheet(drawing.css));
  shadow.adoptedStyleSheets = [FRAME, styles.get(design), ON_AIR];
  // The only page text that is read here: it is Creator's own, and comes with it.
  shadow.append(make('div', { class: 'whole' }, ...new DOMParser().parseFromString(drawing.body, 'text/html').body.children));
  return element;
}

/** @param {{ accent: string, panel: string, ink: string, typeface: string }} look for all pictures inside `within` */
export function dress(within, look) {
  for (const [name, value] of Object.entries({ '--accent': look.accent, '--panel-bg': look.panel, '--text-color': look.ink, '--on-accent': lettersOn(look), '--font-heading': `"${look.typeface}", Arial, sans-serif`, '--font-numeric': 'var(--font-heading)', '--scale': '1', '--type-scale': '1' })) within.style.setProperty(name, value);
}

const loaded = new Set();
/** @param {(name: string, ...args: unknown[]) => Promise<Uint8Array|null>} act
 *  @param {{ name: string, file: string, weights: string }} typeface */
export async function load(act, { name, file, weights }) {
  if (loaded.has(name)) return;
  loaded.add(name);
  const bytes = await act('letters', file);
  // Until it can be had the pictures stand in Arial, and the next look asks again.
  if (!bytes) return void loaded.delete(name);
  const face = await new FontFace(name, bytes, { weight: weights }).load().catch(() => loaded.delete(name) && null);
  if (face) document.fonts.add(face);
}
