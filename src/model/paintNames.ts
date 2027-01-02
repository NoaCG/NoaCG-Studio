// THE NAMES OF DRAWN COLORS, and the colors themselves, read and written (docs/work-specs/cue-colors/spec.md,
// phase 1, R6 to R9). The name of a drawn color IS the color: `--paint-okggil` for #E4002B on a shape,
// `--ink-…` on a text. Nothing is numbered, stored or migrated. The digits 0 to 9 are written as the
// letters g to p, because the runtime in packages already exported refuses an appearance whose names
// hold a digit. blocks/paints.ts puts the names into a graphic; here they come off again.
//
// Pure, no imports: Node tests load it as it is.

const NAME = /^(?:paint|ink)-(?:[a-p]{6}|[a-p]{8})$/;

/** A variable that holds one drawn color. */
export const isPaintVar = (name: string): boolean => NAME.test(name);

/** The name of a style variable that changes color and nothing else: the four roles of our own designs, and
 *  a drawn color. Type, sizes and the rest can move a text; these never do. */
export const COLOUR_VAR = /^(?:accent|text-color|text-dim|panel-bg|(?:paint|ink)-(?:[a-p]{6}|[a-p]{8}))$/;
export const isColourVar = (name: string): boolean => COLOUR_VAR.test(name);

export interface Rgba {
  r: number;
  g: number;
  b: number;
  /** 0 to 1. */
  a: number;
}

/** Every CSS color name, each with its value. */
const NAMED = (() => {
  const words = (
    'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc ' +
    'bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a ' +
    'burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed ' +
    'cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b ' +
    'darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b ' +
    'darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a ' +
    'darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 ' +
    'darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff ' +
    'firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff ' +
    'gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 ' +
    'hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa ' +
    'lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 ' +
    'lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 ' +
    'lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 ' +
    'lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 ' +
    'magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 ' +
    'mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a ' +
    'mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 ' +
    'moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 ' +
    'orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee ' +
    'palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd ' +
    'powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 ' +
    'saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d ' +
    'silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa ' +
    'springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 ' +
    'violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32'
  ).split(' ');
  const out = new Map<string, string>();
  for (let i = 0; i + 1 < words.length; i += 2) out.set(words[i], words[i + 1]);
  return out;
})();

const NUM = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:e[+-]?\\d+)?';
const ALPHA = `${NUM}%?`;
const fn = (name: string, one: string, two = one) => [
  new RegExp(`^${name}a?\\(\\s*(${one})\\s*,\\s*(${two})\\s*,\\s*(${two})\\s*(?:,\\s*(${ALPHA})\\s*)?\\)$`, 'i'),
  new RegExp(`^${name}a?\\(\\s*(${one})\\s+(${two})\\s+(${two})\\s*(?:/\\s*(${ALPHA})\\s*)?\\)$`, 'i'),
];
const RGB = [...fn('rgb', NUM), ...fn('rgb', `${NUM}%`)];
const HSL = fn('hsl', `${NUM}(?:deg)?`, `${NUM}%`);

const clamp = (n: number, hi: number) => Math.min(hi, Math.max(0, n));

/** A written color, read as strictly as a browser reads it, or null. Hex, rgb(), hsl() and the CSS names;
 *  a newer form is no color here, since CasparCG 2.3's Chromium 71 can't paint it. */
export function readColour(written: string): Rgba | null {
  const v = written.trim();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(v)?.[1] ?? NAMED.get(v.toLowerCase());
  if (hex) {
    const d = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    const at = (i: number) => parseInt(d.slice(i, i + 2), 16);
    return { r: at(0), g: at(2), b: at(4), a: d.length === 8 ? at(6) / 255 : 1 };
  }
  const alpha = (s: string | undefined) => (s === undefined ? 1 : clamp(s.endsWith('%') ? parseFloat(s) / 100 : parseFloat(s), 1));
  for (const re of RGB) {
    const m = re.exec(v);
    if (!m) continue;
    const [r, g, b] = [m[1], m[2], m[3]].map((s) => Math.round(clamp(s.endsWith('%') ? parseFloat(s) * 2.55 : parseFloat(s), 255)));
    return { r, g, b, a: alpha(m[4]) };
  }
  for (const re of HSL) {
    const m = re.exec(v);
    if (!m) continue;
    const h = (((parseFloat(m[1]) % 360) + 360) % 360) / 30;
    const s = clamp(parseFloat(m[2]), 100) / 100;
    const l = clamp(parseFloat(m[3]), 100) / 100;
    const channel = (n: number) => {
      const k = (n + h) % 12;
      return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
    };
    return { r: channel(0), g: channel(8), b: channel(4), a: alpha(m[4]) };
  }
  return null;
}

const byte = (n: number) => n.toString(16).padStart(2, '0');

/** A color in a form every engine reads: hex, or comma rgba() when it is see-through. Null for no color. */
export function plainColour(written: string): string | null {
  const c = readColour(written);
  if (!c) return null;
  return c.a >= 1 ? `#${byte(c.r)}${byte(c.g)}${byte(c.b)}` : `rgba(${c.r}, ${c.g}, ${c.b}, ${+c.a.toFixed(3)})`;
}

/** The letters a color is named by: six, or eight when it is see-through. */
export function colourLetters(c: Rgba): string {
  const hex = byte(c.r) + byte(c.g) + byte(c.b) + (c.a >= 1 ? '' : byte(Math.round(c.a * 255)));
  return hex.replace(/\d/g, (d) => 'ghijklmnop'[Number(d)]);
}

// ── What blocks/paints.ts adds to a graphic, and taking it off ──────────────

export const PAINTS_NOTE = '/* The drawing\'s own colors, each with a name a production can set: --ink- for texts, --paint- for the rest. */';
export const TEXT_RULE = 'text, tspan, textPath';
/** On a mask, and on a gradient one uses: what is in it paints as written. */
export const AS_DRAWN = 'data-noacg-as-drawn';
export const DRAWN_RULE = `[${AS_DRAWN}], [${AS_DRAWN}] *`;

const ONE_RULE = (selector: string, body: string) => new RegExp(`${selector}\\s*\\{(?:\\s*${body}\\s*;?)+\\s*\\}\\n?`, 'g');
const LETTERS = '(?:[a-p]{8}|[a-p]{6})';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const RULES = [
  ONE_RULE(esc(TEXT_RULE), `--paint-${LETTERS}:\\s*var\\(--ink-${LETTERS}\\)`),
  ONE_RULE(esc(DRAWN_RULE), `--(?:paint|ink)-${LETTERS}:\\s*initial`),
];
const WRAPPED = new RegExp(`var\\(--(?:paint|ink)-${LETTERS},\\s?((?:[^()]|\\([^()]*\\))*)\\)`, 'g');
const MARK = new RegExp(` ${AS_DRAWN}(?:="")?(?=[\\s/>])`, 'g');

/** What blocks/paints.ts `namePaints` added, taken off again: an exported package that comes back in. */
export function unnamePaints(text: string): string {
  if (!/--(?:paint|ink)-[a-p]{6}|data-noacg-as-drawn/.test(text)) return text;
  let out = text.split(`\n${PAINTS_NOTE}\n`).join('').split(PAINTS_NOTE).join('');
  for (const rule of RULES) out = out.replace(rule, '');
  return out.replace(WRAPPED, '$1').replace(MARK, '');
}
