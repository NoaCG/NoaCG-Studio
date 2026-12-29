// The layers of a Photoshop file (read.ts) as an SVG with the same names, order and groups, for the SVG
// importer (../svgImport.ts). Runs in the page, because text is measured here: Photoshop says where a
// text's letters are drawn, and an SVG wants the line they stand on.

import { SVG_PLACE_ATTR } from '../svgImport';
import { FONTS, type BundledFont } from '../../model/fonts';
import { plainName } from './limits';
import type { PsdNode, PsdRead, PsdStroke, PsdText } from './types';

export interface PsdTypeface {
  /** Its name in the file, as `Inter-Bold`. */
  name: string;
  /** The family the SVG asks for. */
  family: string;
  weight: number;
  carried: boolean;
  /** The text layers set in it. */
  layers: string[];
}

export interface PsdSvg {
  svg: string;
  typefaces: PsdTypeface[];
}

const WEIGHTS: Array<[RegExp, number]> = [
  [/thin|hairline/i, 100], [/(extra|ultra)-?light/i, 200], [/light/i, 300], [/medium/i, 500], [/(semi|demi)-?bold|demi/i, 600],
  [/(extra|ultra)-?bold/i, 800], [/black|heavy/i, 900], [/bold/i, 700],
];
const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

/** What a typeface's name in the file says, and the face NoaCG carries for it. */
export function typefaceOf(postScript: string, bold: boolean): { family: string; weight: number; italic: boolean; bundled: BundledFont | null } {
  const [base, ...rest] = postScript.split('-');
  const style = rest.join('-');
  const named = WEIGHTS.find(([re]) => re.test(style))?.[1] ?? 400;
  const weight = bold ? Math.max(700, named) : named;
  const italic = /italic|oblique/i.test(style);
  const key = plain(base.replace(/(?:PS)?MT$|PS$/, ''));
  const bundled = FONTS.find((f) => plain(f.family) === key || plain(f.family) === key.replace(/(?:roman|variable|vf)$/, '')) ?? null;
  const family = bundled?.family ?? (base.replace(/(?:PS)?MT$|PS$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^\w .-]+/g, ' ').trim() || 'Arial');
  return { family, weight, italic, bundled };
}

const XML: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (text: string) => text.replace(/[&<>"]/g, (c) => XML[c]);
const f = (v: number) => String(+v.toFixed(2));

const dataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

async function load(font: BundledFont): Promise<void> {
  const face = new FontFace(font.family, `url(/fonts/${font.file})`, { weight: `${font.weights[0]} ${font.weights[1]}` });
  document.fonts.add(await face.load());
}

const lineOf = ({ color, width, opacity, dash, offset, cap = 'butt', join = 'miter' }: PsdStroke) => ` stroke="${color}" stroke-width="${f(width)}"${opacity === undefined ? '' : ` stroke-opacity="${+opacity.toFixed(3)}"`}${dash ? ` stroke-dasharray="${dash.map(f).join(' ')}"${offset ? ` stroke-dashoffset="${f(offset)}"` : ''}` : ''}${cap === 'butt' ? '' : ` stroke-linecap="${cap}"`}${join === 'miter' ? '' : ` stroke-linejoin="${join}"`}`;

export async function psdToSvg(read: PsdRead): Promise<PsdSvg> {
  const pen = document.createElement('canvas').getContext('2d')!;
  const used = new Map<string, number>();
  const typefaces = new Map<string, PsdTypeface>();

  const idOf = (name: string) => {
    // eslint-disable-next-line no-control-regex
    const base = name.replace(/[\u0000-\u001f\u007f\ufffe\uffff]/g, ' ').trim().slice(0, 80) || 'Layer';
    let n = (used.get(base) ?? 0) + 1;
    while (n > 1 && used.has(`${base} ${n}`)) n += 1;
    used.set(base, n);
    if (n === 1) return base;
    used.set(`${base} ${n}`, 1);
    return `${base} ${n}`;
  };

  const texts: Array<Extract<PsdNode, { kind: 'text' }>> = [];
  const collect = (list: PsdNode[]) => { for (const n of list) if (n.kind === 'group') collect(n.children); else if (n.kind === 'text') texts.push(n); };
  collect(read.nodes);
  const faces = new Set(texts.flatMap((n) => typefaceOf(n.text.font, n.text.bold).bundled ?? []));
  await Promise.all([...faces].map((face) => load(face).catch(() => undefined)));

  const text = (node: Extract<PsdNode, { kind: 'text' }>, attrs: string): string => {
    const t: PsdText = node.text;
    const notes = read.report[node.report].notes;
    const face = typefaceOf(t.font, t.bold);
    const weight = face.bundled ? Math.min(face.bundled.weights[1], Math.max(face.bundled.weights[0], face.weight)) : face.weight;
    if (weight !== face.weight) notes.push(`drawn in ${face.family} ${weight}, because NoaCG has no ${face.weight}`);
    const seen = typefaces.get(t.font) ?? { name: t.font, family: face.family, weight, carried: !!face.bundled, layers: [] };
    seen.layers.push(node.name);
    typefaces.set(t.font, seen);

    const italic = t.italic || face.italic;
    pen.font = `${italic ? 'italic ' : ''}${weight} ${t.size}px "${face.family}", Arial, sans-serif`;
    const width = (s: string) => pen.measureText(s).width + t.tracking * Math.max(0, s.length - 1);
    // A box breaks its lines by itself, and the file does not say where.
    const lines = t.lines.flatMap(({ text: line, gap, leading }) => {
      if (!t.width || width(line) <= t.width + 1) return [{ line, gap, leading, typed: true }];
      const out: string[] = [];
      for (const word of line.split(' ')) {
        const longer = out.length ? `${out[out.length - 1]} ${word}` : word;
        if (out.length && width(longer) > t.width) out.push(word);
        else out[Math.max(0, out.length - 1)] = longer;
      }
      return out.map((l, i) => ({ line: l, gap: i ? 0 : gap, leading, typed: !i }));
    });
    let y = 0;
    const placed = lines.map(({ line, gap, leading, typed }, i) => ({ line, typed, y: (y += i ? leading + gap : 0) }));
    const first = placed.find((l) => l.line.trim()) ?? placed[0];
    const baseline = t.baseline ?? node.box.top + pen.measureText(first.line).actualBoundingBoxAscent - first.y;
    const drawn = Math.max(...lines.map(({ line }) => { const m = pen.measureText(line.trim()); return m.actualBoundingBoxLeft + m.actualBoundingBoxRight + t.tracking * Math.max(0, line.trim().length - 1); }));
    const from = t.x - (t.align === 'start' ? 0 : t.align === 'end' ? drawn : drawn / 2);
    node.drawn = { left: from, top: baseline - t.size, right: from + drawn, bottom: baseline + placed[placed.length - 1].y + t.size * 0.3 };
    const stored = node.box.right - node.box.left;
    if (face.bundled && stored > 0 && Math.abs(drawn / stored - 1) > 0.04) notes.push(`${Math.round(Math.abs(drawn / stored - 1) * 100)}% ${drawn > stored ? 'wider' : 'narrower'} than in Photoshop`);
    if (!face.bundled) notes.push(`drawn in a stand-in for ${plainName(t.font)}, which NoaCG does not carry`);
    const style = `font-family="${face.bundled ? esc(face.family) : `'${face.family}', Arial, sans-serif`}" font-size="${f(t.size)}" font-weight="${weight}"${italic ? ' font-style="italic"' : ''}${t.tracking ? ` letter-spacing="${f(t.tracking)}px"` : ''}${t.underline ? ' text-decoration="underline"' : ''} fill="${t.color}" text-anchor="${t.align}" ${SVG_PLACE_ATTR}="${lines.filter((l) => l.typed && l.line.trim()).length > 2 ? 'top' : 'drawn'}"${lines.some(({ line }) => /^\s|\s\s/.test(line)) ? ' xml:space="preserve"' : ''}`;
    if (placed.length === 1) return `<text${attrs} ${style} x="${f(t.x)}" y="${f(baseline)}">${esc(first.line)}</text>`;
    // A typed Return stays one; where a box broke the line the graphic may break it elsewhere.
    const drawnLines = placed.filter((l) => l.line.trim());
    const steps = drawnLines.slice(1).map((l, i) => l.y - drawnLines[i].y);
    if (steps.some((s) => Math.abs(s - steps[0]) > t.size * 0.1)) notes.push('its lines stand at even distances once the text is set');
    return `<text${attrs} ${style}>${drawnLines.map((l, i) => `<tspan${i && l.typed ? ' data-noacg-line="break"' : ''} x="${f(t.x)}" y="${f(baseline + l.y)}">${esc(l.line)}</tspan>`).join('')}</text>`;
  };

  // No layer has a name that begins like the name of a mask.
  const names = (list: PsdNode[]): string[] => list.flatMap((n) => [n.name.trim(), ...(n.kind === 'group' ? names(n.children) : [])]);
  let cutName = 'cut-';
  while (names(read.nodes).some((name) => name.startsWith(cutName))) cutName += '-';
  let cut = 0;
  const draw = async (node: PsdNode): Promise<string> => {
    const attrs = ` id="${esc(idOf(node.name))}"${node.opacity < 1 ? ` opacity="${+node.opacity.toFixed(3)}"` : ''}${node.hidden ? ' display="none"' : ''}`;
    if (node.kind === 'group') {
      const inner: string[] = [];
      for (const child of node.children) inner.push(await draw(child));
      return `<g${attrs}>\n${inner.join('\n')}\n</g>`;
    }
    if (node.kind === 'text') return text(node, attrs);
    if (node.kind === 'shape' && node.cuts) {
      const { left, top, right, bottom } = node.box;
      const at = `x="${f(left)}" y="${f(top)}" width="${f(right - left)}" height="${f(bottom - top)}"`;
      const mask = `${cutName}${++cut}`;
      const outlines = node.cuts.map((c) => `<path fill="${c.out ? '#000' : '#fff'}"${c.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''} d="${c.d}"/>`).join('');
      return `<mask id="${mask}" maskUnits="userSpaceOnUse" ${at}>${outlines}</mask>\n<rect${attrs} fill="${node.fill}" mask="url(#${mask})" ${at}/>`;
    }
    if (node.kind === 'shape') return `<path${attrs} fill="${node.fill}"${node.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''}${node.stroke ? lineOf(node.stroke) : ''} d="${node.d}"/>`;
    const { left, top, right, bottom } = node.box;
    return `<image${attrs} x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" href="${await dataUrl(node.blob)}"/>`;
  };

  const body: string[] = [];
  for (const node of read.nodes) body.push(await draw(node));
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${read.width} ${read.height}" width="${read.width}" height="${read.height}">\n${body.join('\n')}\n</svg>\n`,
    typefaces: [...typefaces.values()],
  };
}
