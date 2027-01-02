// An Illustrator or PDF file as layers. app/pages.mjs reads its page in a closed window, and what comes back is looked
// at here like a stranger's: only shapes, texts and pictures get into the project. It then lies there as the layers of
// a Photoshop file do. A page that cannot be read well goes the plain way: the agent looks at it and makes it anew.
import fs from 'node:fs/promises';
import { SaxesParser } from 'saxes';
import { FONTS } from './shared/studio.mjs';

export const isIllustrator = (name) => /\.ai$/i.test(name);
export const isPage = (name) => /\.(ai|pdf)$/i.test(name);

/** Whether there is a PDF in the file at all. */
export async function holdsPage(file) {
  const handle = await fs.open(file);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(1024), 0, 1024, 0);
    return buffer.subarray(0, bytesRead).includes('%PDF-');
  } finally { await handle.close(); }
}

/** In bytes. */
export const LARGEST = { file: 100e6, drawing: 12e6, picture: 30e6, report: 1e6, pages: 1e5, failed: 1e4 };

/** Why there are no layers. `password` and `damaged` mean that nobody can read the file. */
export class Unread extends Error { constructor(why) { super(why); this.why = why; } }

const NUMBER = '-?\\d+(?:\\.\\d+)?(?:e-?\\d+)?';
const number = new RegExp(`^${NUMBER}$`);
const numbers = new RegExp(`^${NUMBER}(?: ${NUMBER})*$`);
const colour = /^(#[0-9a-f]{6}|none|url\(#noacg-colour-\d+\))$/i;
const name = /^[^\p{Cc}]{1,90}$/u;
const own = /^noacg-(colour|cut)-\d+$/;
const word = /^[a-z-]{1,20}$/i;
const PAINT = { fill: colour, 'fill-opacity': number, stroke: colour, 'stroke-width': number, 'stroke-opacity': number, 'stroke-linecap': word, 'stroke-linejoin': word, 'stroke-miterlimit': number, 'stroke-dasharray': numbers, 'stroke-dashoffset': number, 'clip-path': /^url\(#noacg-cut-\d+\)$/, style: /^mix-blend-mode:[a-z-]{3,20}$/ };
const PATH = /^[MLCQZ\d .-]*$/;
const TURN = new RegExp(`^rotate\\(${NUMBER} ${NUMBER} ${NUMBER}\\)$`);
const SPREAD = { id: own, gradientUnits: word, gradientTransform: new RegExp(`^matrix\\(${NUMBER}(?: ${NUMBER}){5}\\)$`) };
const KNOWN = {
  svg: { xmlns: /^http:\/\/www\.w3\.org\/2000\/svg$/, viewBox: numbers, width: number, height: number },
  defs: {},
  g: { id: name, opacity: number, style: PAINT.style },
  rect: { x: number, y: number, width: number, height: number, rx: number, ...PAINT },
  path: { d: PATH, 'fill-rule': word, 'clip-rule': word, ...PAINT },
  text: { id: name, 'font-family': /^face \d+$/, 'font-size': number, 'letter-spacing': new RegExp(`^${NUMBER}px$`), 'text-anchor': /^(start|middle|end)$/, 'data-noacg-place': /^(drawn|top)$/, transform: TURN, x: number, y: number, ...PAINT },
  tspan: { x: number, y: number, 'data-noacg-line': /^break$/ },
  image: { x: number, y: number, width: number, height: number, style: PAINT.style, href: picture },
  clipPath: { id: own, clipPathUnits: word, 'clip-path': PAINT['clip-path'] },
  linearGradient: { ...SPREAD, x1: number, y1: number, x2: number, y2: number },
  radialGradient: { ...SPREAD, cx: number, cy: number, r: number, fx: number, fy: number, fr: number },
  stop: { offset: number, 'stop-color': /^#[0-9a-f]{6}$/i, 'stop-opacity': number },
};
const MOST = 4096;

/** The size of a PNG or WebP by its first bytes, or null. */
function sizeOf(head) {
  if (head.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && head.toString('latin1', 12, 16) === 'IHDR') return [head.readUInt32BE(16), head.readUInt32BE(20)];
  if (head.toString('latin1', 0, 4) !== 'RIFF' || head.toString('latin1', 8, 12) !== 'WEBP') return null;
  const kind = head.toString('latin1', 12, 16);
  if (kind === 'VP8X') return [head.readUIntLE(24, 3) + 1, head.readUIntLE(27, 3) + 1];
  if (kind === 'VP8 ') return [head.readUInt16LE(26) & 0x3fff, head.readUInt16LE(28) & 0x3fff];
  if (kind === 'VP8L') { const bits = head.readUInt32LE(21); return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]; }
  return null;
}
const fits = (head) => head.length >= 32 && Boolean(sizeOf(head)?.every((side) => side >= 1 && side <= MOST));
function picture(address) {
  const [start] = /^data:image\/(?:png|webp);base64,/.exec(address) ?? [];
  return Boolean(start) && /^[a-z\d+/]*={0,2}$/i.test(address.slice(start.length)) && fits(Buffer.from(address.slice(start.length, start.length + 64), 'base64'));
}

/** Stops at anything in a drawing that the reader does not make. */
function look(svg) {
  const parser = new SaxesParser();
  const no = (what) => { throw new Unread(`drawing: ${what}`); };
  const open = [];
  parser.on('error', () => no('xml'));
  for (const kind of ['doctype', 'processinginstruction', 'cdata', 'comment', 'xmldecl']) parser.on(kind, () => no(kind));
  parser.on('opentag', ({ name: tag, attributes }) => {
    if (!Object.hasOwn(KNOWN, tag) || (tag === 'svg') !== (open.length === 0) || open.length > 60) no('element');
    for (const [key, value] of Object.entries(attributes)) {
      const fine = Object.hasOwn(KNOWN[tag], key) ? KNOWN[tag][key] : null;
      if (!fine || !(typeof fine === 'function' ? fine(value) : fine.test(value))) no(`${tag} ${key}`);
    }
    open.push(tag);
  });
  parser.on('closetag', () => open.pop());
  parser.on('text', (text) => { if (text.trim() && !['text', 'tspan'].includes(open.at(-1))) no('text'); });
  parser.write(svg).close();
}

const WEIGHTS = [[/thin|hairline/i, 100], [/(extra|ultra)-?light/i, 200], [/light/i, 300], [/medium/i, 500], [/(semi|demi)-?bold|demi/i, 600], [/(extra|ultra)-?bold/i, 800], [/black|heavy/i, 900], [/bold/i, 700]];
const plain = (text) => text.toLowerCase().replace(/[^a-z\d]/g, '');
const STYLE = /(?:thin|hairline|(?:extra|ultra)?light|regular|medium|(?:semi|demi|extra|ultra)?bold|black|heavy|italic|oblique)+$/i;

/** What a typeface's name in the file says, and the face that NoaCG has for it. Unlike in a Photoshop file the name can
 *  end in the style without a hyphen, and the file can say by itself that the letters are bold. */
export function faceOf({ name: called, bold, italic, drawn }) {
  const [base, ...rest] = called.replace(/,/g, '-').split('-');
  const bare = base.replace(/(?:PS)?MT$|PS$/, '');
  const stem = bare.replace(STYLE, '') || bare;
  const style = rest.join('-') || bare.slice(stem.length);
  const named = WEIGHTS.find(([one]) => one.test(style))?.[1];
  const find = (key) => FONTS.find((one) => plain(one.family) === key || plain(one.family) === key.replace(/(?:roman|variable|vf)$/, ''));
  const has = find(plain(bare)) ?? find(plain(stem));
  // A font that the file draws by itself has the name of its thinnest form, whatever it looks like.
  const wanted = drawn ? 400 : named ?? (bold ? 700 : 400);
  const family = has?.family ?? (stem.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^\w .-]+/g, ' ').trim().slice(0, 60) || 'Arial');
  return { family, weight: has ? Math.min(has.weights[1], Math.max(has.weights[0], wanted)) : wanted, wanted, italic: italic || /italic|oblique/i.test(style), carried: Boolean(has), unsure: Boolean(drawn) };
}

const words = (text, most = 200) => String(text ?? '').replace(/[\p{Cc}\p{Cf}\p{Co}\u2028\u2029]+/gu, ' ').trim().slice(0, most);
const all = (list, most = 400) => (Array.isArray(list) ? list.slice(0, most) : []);

/** What goes into the project, of what the closed window gave.
 *  @param {{ drawing: string, picture: Buffer, report: string }} got
 *  @param {{ label: string, page: string|null }} of
 *  @returns {{ drawing: string, picture: Buffer, report: object }} the report is made like that of a Photoshop file */
export function checked(got, { label, page }) {
  if (!fits(got.picture.subarray(0, 64))) throw new Unread('picture');
  look(got.drawing);
  const said = JSON.parse(got.report);
  if (said.texts?.length > 400) throw new Unread('unfit: texts');
  const texts = all(said.texts).map((one) => words(one, 500));
  const faces = all(said.faces, 100).map((one) => ({ name: words(one?.name, 80), texts: all(one?.texts).map((text) => words(text, 80)), missing: one?.missing === true, ...faceOf({ name: words(one?.name, 80), bold: one?.bold === true, italic: one?.italic === true, drawn: one?.drawn === true }) }));
  const drawing = got.drawing.replace(/ font-family="face (\d+)"/g, (_, at) => {
    const face = faces[at];
    if (!face) throw new Unread('face');
    return ` font-family="${face.carried ? face.family : `&quot;${face.family}&quot;, Arial, sans-serif`}" font-weight="${face.weight}"${face.italic ? ' font-style="italic"' : ''}`;
  });
  const pictures = all(said.pictures, 60).map((one) => ({ photo: one?.photo === true, words: words(one?.words, 120) || (one?.text === true ? 'Some words' : '') }));
  const notes = [
    ...pictures.filter((one) => one.words).map((one) => ({ name: one.words, path: [], state: 'picture', notes: ['these words are a picture, so nobody can type them'] })),
    ...all(said.hidden, 60).map((one) => ({ name: words(one, 80), path: [], state: 'not kept', notes: ['this layer is hidden in the file'] })),
    ...(said.hidden?.length > 60 ? [{ name: `${said.hidden.length - 60} more layers`, path: [], state: 'not kept', notes: ['these layers are hidden in the file'] }] : []),
    ...all(said.apart, 60).map((one) => ({ name: words(one, 80), path: [], state: 'editable', notes: ['its words stand at another distance in the file'] })),
    ...faces.filter((one) => one.carried && one.weight !== one.wanted).map((one) => ({ name: one.name, path: [], state: 'editable', notes: [`drawn in ${one.family} ${one.weight}, because NoaCG has no ${one.wanted}`] })),
  ];
  return {
    drawing, picture: got.picture,
    report: {
      source: isIllustrator(label) ? 'Illustrator' : 'PDF', ...(page && { page: words(page, 80) }), width: Number(said.width), height: Number(said.height), pictureOpaque: said.pictureOpaque === true,
      texts, pictures: pictures.length, layers: notes, comparison: { result: 'shapes agree', share: Number(said.share?.whole) || 0 },
      typefaces: faces.map(({ name: called, family, weight, carried, unsure, texts: layers }) => ({ name: called, family, weight, carried, ...(unsure && { unsure }), layers })),
    },
  };
}

/** An Illustrator file that was saved for Illustrator only has a page that says so. */
export const hasNothing = ({ texts }) => texts.some((one) => /saved without PDF Content/i.test(one)) || (texts.length > 0 && /without PDF Content/i.test(texts.join(' ')));
