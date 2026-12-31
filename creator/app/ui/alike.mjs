// Colors that are nearly the same, such as the light and the dark green of one leaf, are one choice for a person.
// Compared and moved in OKLab, where equal steps look equal.
import { parseColor } from './tune.js';

const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const coded = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

function labOf(color) {
  const { r, g, b } = parseColor(color);
  const [x, y, z] = [r, g, b].map((one) => linear(one / 255));
  const l = Math.cbrt(0.4122214708 * x + 0.5363325363 * y + 0.0514459929 * z);
  const m = Math.cbrt(0.2119034982 * x + 0.6806995451 * y + 0.1073969566 * z);
  const s = Math.cbrt(0.0883024619 * x + 0.2817188376 * y + 0.6299787005 * z);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function rgbOf([light, a, b]) {
  const [l, m, s] = [light + 0.3963377774 * a + 0.2158037573 * b, light - 0.1055613458 * a - 0.0638541728 * b, light - 0.0894841775 * a - 1.291485548 * b].map((one) => one ** 3);
  const [r, g, blue] = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((one) => Math.round(Math.min(1, Math.max(0, coded(Math.max(0, one)))) * 255));
  return { r, g, b: blue };
}

const NEAR = 0.1;
/** Below this a color is a grey, a white or a black, and those are chosen for what they are on. */
const GREY = 0.04;
const gap = (a, b) => { const other = labOf(b); return Math.hypot(...labOf(a).map((value, i) => value - other[i])); };
const near = (a, b) => [a, b].every((one) => Math.hypot(...labOf(one).slice(1)) > GREY) && gap(a, b) < NEAR;
/** Words may never go the way of the ground that they stand on. */
const words = ({ name }) => /(^|-)(text|ink|label|title|font|on)(-|$)/.test(name);

/** Whether two colors of a graphic are one choice: they were made alike, and nobody set them apart since.
 *  @param {{ name: string, value: string, first: string }} a `first` is the color as it was made */
export const alike = (a, b) => words(a) === words(b) && near(a.first, b.first)
  // Moved together to a white or a grey they are still one.
  && (near(a.value, b.value) || (a.value !== a.first && b.value !== b.first && gap(a.value, b.value) < NEAR));

/** A color that goes along when the one beside it is changed, as `{ r, g, b }`. What set the two apart still does. */
export function moved(own, from, to) {
  const [mine, was, is] = [own, from, to].map(labOf);
  return own === from ? rgbOf(is) : rgbOf(is.map((value, i) => value + mine[i] - was[i]));
}
