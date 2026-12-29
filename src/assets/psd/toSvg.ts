// The layers of a Photoshop file (read.ts) as an SVG with the same names, order and groups, for the SVG
// importer (../svgImport.ts). Runs in the page, because text is measured here: Photoshop says where a
// text's letters are drawn, and an SVG wants the line they stand on.

import { SVG_PLACE_ATTR } from '../svgImport';
import { FONTS, type BundledFont } from '../../model/fonts';
import { covers, fades } from './effects';
import { plainName } from './limits';
import type { Box, PsdGradient, PsdLook, PsdMask, PsdNode, PsdOutline, PsdRead, PsdStroke, PsdText } from './types';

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
    // The layer itself, of which this can be a copy without its mask or effects.
    const kept = texts.find((n) => n.report === node.report)!;
    kept.drawn = { left: from, top: baseline - t.size, right: from + drawn, bottom: baseline + placed[placed.length - 1].y + t.size * 0.3 };
    const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = pen.measureText('x');
    const long = Math.max(...lines.map(({ line }) => width(line) + (t.tracking && line ? t.tracking : 0)));
    kept.lines = { left: t.x - (t.align === 'start' ? 0 : t.align === 'end' ? long : long / 2), top: baseline + first.y - up, right: t.x + (t.align === 'start' ? long : t.align === 'end' ? 0 : long / 2), bottom: baseline + placed[placed.length - 1].y + down };
    kept.ink = { font: pen.font, tracking: t.tracking, lines: placed.map((l) => { const wide = width(l.line); return { text: l.line, x: t.x - (t.align === 'start' ? 0 : t.align === 'end' ? wide : wide / 2), y: baseline + l.y }; }) };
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
  const outlines = (cuts: NonNullable<PsdOutline['cuts']>, out = '#000') => cuts.map((c) => `<path fill="${c.out ? out : '#fff'}"${c.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''} d="${c.d}"/>`).join('');
  // As wide as anything can travel.
  const everywhere = `x="${-read.width}" y="${-read.height}" width="${3 * read.width}" height="${3 * read.height}"`;
  /** One mask, and the attribute that puts it on. */
  const masked = async (mask: PsdMask): Promise<{ made: string; attr: string }> => {
    const id = `${cutName}${++cut}`;
    if (!('grey' in mask) && !mask.cuts && !mask.outside) return { made: `<clipPath id="${id}"><path${mask.rule === 'evenodd' ? ' clip-rule="evenodd"' : ''} d="${mask.d}"/></clipPath>\n`, attr: ` clip-path="url(#${id})"` };
    const grey = `rgb(${mask.outside},${mask.outside},${mask.outside})`;
    let inner = `<rect fill="${grey}" ${everywhere}/>`;
    if ('grey' in mask) {
      const { left, top, right, bottom } = mask.box;
      if (mask.grey) inner += `<image x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" href="${await dataUrl(mask.grey)}"/>`;
    } else inner += outlines(mask.cuts ?? [{ ...mask, out: false }], grey);
    return { made: `<mask id="${id}" maskUnits="userSpaceOnUse" ${everywhere}>${inner}</mask>\n`, attr: ` mask="url(#${id})"` };
  };
  /** A gradient, and the paint that uses it. Laid in the box of what it paints, it goes along when that grows. */
  const washed = ({ kind, from, to, stops, box }: PsdGradient, on: Box): { made: string; paint: string } => {
    const id = `${cutName}${++cut}`;
    const [w, h] = [on.right - on.left, on.bottom - on.top];
    const lie = [1 / w, 0, 0, 1 / h, (box.left - on.left) / w, (box.top - on.top) / h].map((v) => +v.toFixed(7)).join(' ');
    const at = kind === 'linear' ? `x1="${f(from[0])}" y1="${f(from[1])}" x2="${f(to[0])}" y2="${f(to[1])}"` : `cx="${f(from[0])}" cy="${f(from[1])}" r="${f(Math.hypot(to[0] - from[0], to[1] - from[1]))}"`;
    const inner = stops.map((s) => `<stop offset="${+s.at.toFixed(4)}" stop-color="${s.color}"${s.opacity < 1 ? ` stop-opacity="${+s.opacity.toFixed(3)}"` : ''}/>`).join('');
    return { made: `<${kind}Gradient id="${id}" gradientUnits="objectBoundingBox" gradientTransform="matrix(${lie})" ${at}>${inner}</${kind}Gradient>\n`, paint: `url(#${id})` };
  };
  /** Shadows alone, or with what casts them. */
  const shaded = (shadows: PsdLook['shadows'], whole: boolean): { made: string; attr: string } => {
    const id = `${cutName}${++cut}`;
    const steps = shadows.map((s, i) => `<feGaussianBlur in="SourceAlpha" stdDeviation="${f(s.blur)}"/><feOffset dx="${f(s.dx)}" dy="${f(s.dy)}" result="s${i}"/><feFlood flood-color="${s.color}" flood-opacity="${+s.opacity.toFixed(3)}"/><feComposite in2="s${i}" operator="in" result="c${i}"/>`).join('');
    const merge = [...shadows.map((_, i) => `c${i}`), ...(whole ? ['SourceGraphic'] : [])];
    return { made: `<filter id="${id}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB" ${everywhere}>${steps}<feMerge>${merge.map((m) => `<feMergeNode in="${m}"/>`).join('')}</feMerge></filter>\n`, attr: ` filter="url(#${id})"` };
  };
  /** A layer with its effects and with what is cut to it. */
  const dressed = async (base: PsdNode, others: PsdNode[], fixed?: string): Promise<string> => {
    // An address with % and two such signs is read as another one.
    const id = fixed ?? idOf(base.name.replace(/%(?=[0-9a-f]{2})/gi, ' '));
    const look = base.kind === 'text' || base.kind === 'shape' ? base.look : undefined;
    const line = base.kind === 'shape' && !base.cuts ? base.stroke : undefined;
    // Its own opacity is not that of what is cut to it.
    const faint = base.opacity < 1 ? ` opacity="${+base.opacity.toFixed(3)}"` : '';
    const own = await draw({ ...base, opacity: 1, look: undefined, ...(line ? { stroke: undefined } : {}), ...(base.kind === 'shape' && typeof base.fill !== 'string' ? { fill: '#000' } : {}) } as PsdNode, id);
    const again = (more = '') => `<use href="#${esc(id)}"${more}/>`;
    const solid = base.kind === 'text' || (base.kind === 'shape' && !base.cuts);
    const out: string[] = [];
    let way = '';
    /** What is let through where the layer is. */
    const inside = () => {
      if (!way) {
        way = `${cutName}${++cut}`;
        out.push(solid ? `<clipPath id="${way}">${again()}</clipPath>` : `<mask id="${way}" mask-type="alpha" maskUnits="userSpaceOnUse" ${everywhere}>${again()}</mask>`);
      }
      return `${solid ? 'clip-path' : 'mask'}="url(#${way})"`;
    };
    const holes = new Map<string, string>();
    /** What is let through where it is not, nor `beside` it; or where `what` is not. */
    const cutOut = (beside = 0, what = '') => {
      const key = `${beside}${what}`;
      if (!holes.has(key)) {
        const hole = `${cutName}${++cut}`;
        holes.set(key, hole);
        out.push(`<mask id="${hole}" maskUnits="userSpaceOnUse" ${everywhere}><rect fill="#fff" ${everywhere}/><g fill="#000"${beside ? lineOf({ color: '#000', width: beside * 2, join: 'round' }) : ''}>${what || again()}</g></mask>`);
      }
      return ` mask="url(#${holes.get(key)})"`;
    };
    /** The layer drawn once more with its own line, in the paint of the group round it. */
    const around = (l: PsdStroke, paint = '') => {
      const drawn = again(`${paint}${lineOf(l.side ? { ...l, width: l.width * 2 } : l)}`);
      if (!l.side) return drawn;
      if (l.side === 'inside') return `<g ${inside()}>${drawn}</g>`;
      return paint || fill === 'none' ? `<g${cutOut()}>${drawn}</g>` : drawn;
    };
    // What has no paint of its own takes that of its group, and can be drawn again in another one.
    const stands = !!line || !!look || (base.kind === 'shape' && typeof base.fill !== 'string');
    let fill = base.kind === 'shape' ? base.fill : base.kind === 'text' ? base.text.color : '';
    const box = base.kind === 'text' ? texts.find((n) => n.report === base.report)!.lines! : (base as { box: Box }).box;
    const painted = (paint: string | PsdGradient, opacity: number) => {
      const how = typeof paint === 'string' ? { made: '', paint } : washed(paint, box);
      if (how.made) out.push(how.made.trimEnd());
      return ` fill="${how.paint}"${opacity < 1 ? ` fill-opacity="${+opacity.toFixed(3)}"` : ''}`;
    };
    let paints = look?.paints ?? [], strength = look?.fill ?? 1;
    const after: string[] = [];
    if (look) {
      const closed = covers(look, fill);
      // Paint that another one covers is left out, so that it does not show round the edge.
      const top = others.length ? -1 : paints.map((p) => p.opacity === 1 && !fades(p.paint)).lastIndexOf(true);
      // The shadow is not seen through a line beside the layer either.
      const beside = Math.max(0, ...look.lines.map((l) => (l.side === 'outside' && l.opacity < 1 ? l.width : 0)));
      const casts = line && !(line.side === 'inside' && fill !== 'none') ? `<g fill="${fill === 'none' ? 'none' : '#000'}">${around({ ...line, color: '#000' })}</g>` : `<g fill="#000">${again()}</g>`;
      for (const under of [true, false]) {
        const shadows = look.shadows.filter((s) => s.under === under);
        if (!shadows.length) continue;
        const { made, attr } = shaded(shadows, false);
        // With a line of its own the layer is that line too, and without a fill the line alone.
        const hole = !under ? '' : line ? (look.fill < 1 ? cutOut(0, casts) : '') : !closed || beside ? cutOut(beside) : '';
        out.push(made.trimEnd(), `${hole ? `<g${hole}>` : ''}<g${attr}>${casts}</g>${hole ? '</g>' : ''}`);
      }
      const drawn = (l: PsdLook['lines'][number], width: number) => ` fill="none"${lineOf({ color: l.color, width, ...(l.opacity < 1 ? { opacity: l.opacity } : {}), join: 'round' })}`;
      for (const l of look.lines) {
        if (l.side === 'outside') { const hole = closed ? '' : cutOut(); out.push(`<g${hole}${drawn(l, l.width * 2)}>${again()}</g>`); }
      }
      if (top >= 0) { fill = paints[top].paint; if (!look.interior) strength = 1; paints = paints.slice(top + 1); }
      after.push(...look.lines.flatMap((l) => (l.side === 'outside' ? [] : [l.side === 'center' ? `<g${drawn(l, l.width)}>${again()}</g>` : `<g ${inside()}><g${drawn(l, l.width * 2)}>${again()}</g></g>`])));
    }
    // Its fill opacity counts for its own paint and line, and where the file says so for the colours over it and for what is cut to it.
    const whole = strength < 1 && ((look?.together && others.length > 0) || (look?.interior && paints.length > 0) || (!!line && !others.length));
    const first = [stands ? `<g${painted(fill, whole ? 1 : strength)}${faint}>${own.replace(/( id="[^"]*"[^>]*?) fill="[^"]*"/, '$1')}</g>` : faint ? `<g${faint}>${own}</g>` : own];
    const within: string[] = [];
    let layers = '';
    if (others.length) {
      const inner: string[] = [];
      for (const other of others) inner.push(await draw(other));
      layers = inner.join('\n');
      within.push(`<g ${inside()}>\n${layers}\n</g>`);
    }
    // Together they are as see-through as the base alone: laid over it they would be less so.
    if (others.length && base.kind === 'picture' && base.soft) {
      const full = `${cutName}${++cut}`;
      out.push(`<filter id="${full}" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feComponentTransfer><feFuncA type="linear" slope="255"/></feComponentTransfer></filter>`, `<g ${inside()}>\n<g filter="url(#${full})"${faint}>${own}</g>\n${layers}\n</g>`);
      return out.join('\n');
    }
    const over = paints.map(({ paint, opacity }) => `<g${painted(paint, opacity)}>${again()}</g>`);
    const faded = (parts: string[]) => [`<g opacity="${+strength.toFixed(3)}">`, ...parts, '</g>'];
    const edge = line ? around(line, ' fill="none"') : '';
    const rim = edge ? [faint ? `<g${faint}>${edge}</g>` : edge] : [];
    if (line && others.length && !look?.together && (strength < 1 || faint)) {
      // What is cut to it lies between its paint and its line, which are as see-through as one: the paint ends where the line begins.
      out.push(`<g${cutOut(0, around({ ...line, color: '#000' }, ' fill="none"'))}>`, ...first, '</g>', ...within, ...(strength < 1 ? faded(rim) : rim));
    } else if (!whole) out.push(...first, ...within, ...over, ...rim);
    else if (line || !look!.interior) out.push(...faded([...first, ...within, ...rim]), ...over);
    else if (look!.together || !others.length) out.push(...faded([...first, ...within, ...over]));
    else out.push(...faded([...first, ...over]), ...within);
    return [...out, ...after].join('\n');
  };
  const draw = async (node: PsdNode, fixed?: string): Promise<string> => {
    const [first, ...rest] = await Promise.all((node.masks ?? []).map(masked));
    if (first) {
      const drawn = await draw({ ...node, masks: undefined }, fixed);
      const put = `${first.made}${drawn.replace(/^(<\w+)/, (tag) => tag + first.attr)}`;
      return rest.reduce((all, m) => `${m.made}<g${m.attr}>\n${all}\n</g>`, put);
    }
    if (node.kind === 'group' && node.cut) return `<g${node.opacity < 1 ? ` opacity="${+node.opacity.toFixed(3)}"` : ''}${node.hidden ? ' display="none"' : ''}>\n${await dressed(node.children[0], node.children.slice(1))}\n</g>`;
    if (node.kind !== 'group' && (node.look || (node.kind === 'shape' && node.stroke?.side))) return `<g${node.opacity < 1 ? ` opacity="${+node.opacity.toFixed(3)}"` : ''}${node.hidden ? ' display="none"' : ''}>\n${await dressed({ ...node, opacity: 1, hidden: false }, [])}\n</g>`;
    const attrs = ` id="${esc(fixed ?? idOf(node.name))}"${node.opacity < 1 ? ` opacity="${+node.opacity.toFixed(3)}"` : ''}${node.hidden ? ' display="none"' : ''}`;
    if (node.kind === 'group') {
      const inner: string[] = [];
      for (const child of node.children) inner.push(await draw(child));
      const { made, attr } = node.look ? shaded(node.look.shadows, true) : { made: '', attr: '' };
      return `${made}<g${attrs}${attr}>\n${inner.join('\n')}\n</g>`;
    }
    if (node.kind === 'text') return text(node, attrs);
    if (node.kind === 'shape' && typeof node.fill !== 'string') {
      const { made, paint } = washed(node.fill, node.box);
      return `${made}${await draw({ ...node, fill: paint }, fixed)}`;
    }
    if (node.kind === 'shape' && node.cuts) {
      const { left, top, right, bottom } = node.box;
      const at = `x="${f(left)}" y="${f(top)}" width="${f(right - left)}" height="${f(bottom - top)}"`;
      const mask = `${cutName}${++cut}`;
      return `<mask id="${mask}" maskUnits="userSpaceOnUse" ${at}>${outlines(node.cuts)}</mask>\n<rect${attrs} fill="${node.fill}" mask="url(#${mask})" ${at}/>`;
    }
    if (node.kind === 'shape') return `<path${attrs} fill="${node.fill}"${node.rule === 'evenodd' ? ` fill-rule="evenodd"${fixed ? ' clip-rule="evenodd"' : ''}` : ''}${node.stroke ? lineOf(node.stroke) : ''} d="${node.d}"/>`;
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
