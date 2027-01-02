// One page of an Illustrator or PDF file as a drawing with live texts, shapes and named layers. Runs in a closed
// window of its own (../pages.mjs), because the file can come from anybody. What cannot be said as text or shape is
// cut out as a picture of just that part. Anything that is not understood ends it: then the file goes the plain way.

/** More than this is no graphic, or nobody could work with it. */
export const MOST = { pages: 50, side: 4096, ops: 20_000, parts: 4_000, pictures: 60, picture: 4096 * 4096, canvas: 4096 * 4096 * 4 };
/** Clearly another colour, in one channel of 255; of the whole page, and of one small place of it. */
const [CLEARLY, WHOLE, PLACE, TILE] = [48, 0.01, 0.3, 32];
/** In the size of the letters: what still belongs to the same line, what is a space, and the distance of two lines. */
const [JOINS, SPACE, LEADING] = [0.6, 0.18, 1.6];

export class Unfit extends Error {}
const no = (why) => { throw new Unfit(why); };

const n2 = (v) => String(+v.toFixed(2));
/** In a space of its own, where one can be as wide as the whole page. */
const n6 = (v) => String(+v.toPrecision(6));
const XML = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (text) => text.replace(/[&<>"]/g, (c) => XML[c]);
const mul = (m, [a, b, c, d, e, f]) => [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]];
const at = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const sizeOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
const around = (points) => points.reduce(([l, t, r, b], [x, y]) => [Math.min(l, x), Math.min(t, y), Math.max(r, x), Math.max(b, y)], [Infinity, Infinity, -Infinity, -Infinity]);
const meet = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
const empty = ([l, t, r, b]) => !(r > l && b > t);
const holds = (a, b, slack = 0.6) => b[0] >= a[0] - slack && b[1] >= a[1] - slack && b[2] <= a[2] + slack && b[3] <= a[3] + slack;
const boxed = (m, [l, t, r, b]) => around([[l, t], [r, t], [l, b], [r, b]].map(([x, y]) => at(m, x, y)));

/** A path in the pixels of the drawing. @returns {{ d: string, box: number[], rect: number[]|null, round: number }} */
function pathOf(data, m) {
  const steps = [];
  for (let i = 0; i < data.length;) {
    const op = data[i++];
    const many = [1, 1, 3, 2, 0][op];
    if (many === undefined) no('path');
    const to = [];
    for (let k = 0; k < many; k += 1, i += 2) to.push(at(m, data[i], data[i + 1]));
    steps.push([op, to]);
  }
  const points = steps.flatMap(([, to]) => to);
  if (points.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) no('path');
  const box = points.length ? around(points) : [0, 0, 0, 0];
  const d = steps.map(([op, to]) => 'MLCQZ'[op] + to.flat().map(n2).join(' ')).join('');
  return { d, box, ...rectOf(steps, box) };
}

/** Whether a path is a rectangle, with round corners or not: one of those can grow with its text. */
function rectOf(steps, [l, t, r, b]) {
  const near = (one, other) => Math.abs(one - other) < 0.05;
  const plain = { rect: null, round: 0 };
  const drawn = steps.filter(([op]) => op !== 4);
  if (drawn[0]?.[0] !== 0 || drawn.slice(1).some(([op]) => op === 0 || op === 3)) return plain;
  const ends = drawn.map(([, to]) => to.at(-1));
  if (!near(ends[0][0], ends.at(-1)[0]) || !near(ends[0][1], ends.at(-1)[1])) { if (!steps.some(([op]) => op === 4) && drawn.length !== 4) return plain; ends.push(ends[0]); drawn.push([1, [ends[0]]]); }
  const curves = drawn.filter(([op]) => op === 2);
  if (!curves.length) {
    if (ends.length !== 5 || ends.some(([x, y]) => !(near(x, l) || near(x, r)) || !(near(y, t) || near(y, b)))) return plain;
    for (let i = 1; i < 5; i += 1) if (near(ends[i][0], ends[i - 1][0]) === near(ends[i][1], ends[i - 1][1])) return plain;
    return { rect: [l, t, r, b], round: 0 };
  }
  if (curves.length !== 4) return plain;
  const radii = [];
  for (let i = 1; i < drawn.length; i += 1) {
    const [x0, y0] = ends[i - 1];
    const [x1, y1] = ends[i];
    if (drawn[i][0] === 1) { if (!near(x0, x1) && !near(y0, y1)) return plain; continue; }
    const [rx, ry] = [Math.abs(x1 - x0), Math.abs(y1 - y0)];
    const [cx, cy] = [near(x0, l) || near(x1, l) ? l : r, near(y0, t) || near(y1, t) ? t : b];
    // Both handles lie on the way to the corner, as those of a quarter of a circle do.
    const [[ax, ay], [bx, by]] = drawn[i][1];
    if (Math.abs(rx - ry) > 0.1 || [[ax, ay, x0, y0], [bx, by, x1, y1]].some(([x, y, fromX, fromY]) => Math.abs(Math.hypot(x - fromX, y - fromY) / rx - 0.552) > 0.03 || Math.hypot(cx - x, cy - y) > rx * 0.48)) return plain;
    radii.push(rx);
  }
  return Math.max(...radii) - Math.min(...radii) < 0.1 ? { rect: [l, t, r, b], round: radii[0] } : plain;
}

/** Everything that the page paints, in its order. */
function read(OPS, { fnArray, argsArray }, { page, layersOf, objects, view, box: sheet }) {
  const PAINTS = new Set([OPS.shadingFill, OPS.rawFillPath, OPS.showText, OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectGroup, OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintInlineImageXObjectGroup, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat, OPS.paintSolidColorImageMask]);
  const CALM = new Set([OPS.dependency, OPS.setRenderingIntent, OPS.setFlatness, OPS.beginText, OPS.markPoint, OPS.markPointProps, OPS.beginCompat, OPS.endCompat, OPS.setStrokeColorSpace, OPS.setFillColorSpace]);
  let now = {
    m: view, base: view, fill: '#000000', stroke: '#000000', fillAlpha: 1, strokeAlpha: 1, width: 1, cap: 0, join: 0, miter: 10, dash: [[], 0], blend: 'source-over',
    clips: [], room: sheet, mask: null, font: null, size: 0, chars: 0, words: 0, wide: 1, leading: 0, rise: 0, mode: 0, tm: [1, 0, 0, 1, 0, 0], x: 0, y: 0, lineX: 0, lineY: 0, cut: false,
  };
  const saved = [];
  const marks = [];
  let nest = [];
  const groups = [];
  let waiting = null; // the rule of a clip that the next path makes
  let nextMask = null;
  let masking = 0;
  let block = 0;
  let chain = 0;
  let linked = false;
  const out = [];
  const allPaints = [];
  const maskPaints = [];
  const keep = () => saved.push({ ...now });
  const back = () => { if (saved.length) now = saved.pop(); };
  const cutTo = (shape, rule) => {
    now.clips = [...now.clips, { ...shape, rule }];
    now.room = meet(now.room, shape.box);
  };
  const shown = () => marks.every((one) => one.shown);
  const put = (one) => {
    allPaints.push(one.op);
    if (masking) { maskPaints.push(one.op); return void masking.ops.push(one.op); }
    if (!shown()) return;
    const box = meet(one.box, now.room);
    // A line that runs out of the page or its cut is one all the same.
    const on = one.kind === 'text' && !empty(one.box) && out.at(-1)?.chain === one.chain;
    if ((empty(box) && !on) || (one.kind !== 'picture' && one.fillless)) return;
    const plain = now.blend === 'source-over';
    out.push({ ops: [one.op], nest: [...nest], clips: now.clips, room: now.room, blend: plain ? null : now.blend, mask: now.mask, ...one, seen: box });
    if (out.length > MOST.parts) no('parts');
  };
  const paint = (colour, m) => (typeof colour === 'string' || colour === null ? colour : gradientOf(colour, m));
  const gradientOf = ({ ir, matrix }, m) => {
    if (!Array.isArray(ir) || ir[0] !== 'RadialAxial') return undefined;
    const [, kind, bbox, stops, p0, p1, r0, r1] = ir;
    if (bbox || (kind === 'radial' && !(Math.hypot(p0[0] - p1[0], p0[1] - p1[1]) + Math.min(r0, r1) <= Math.max(r0, r1)))) return undefined;
    return { kind, stops, p0, p1, r0, r1, m: matrix ? mul(m, matrix) : m };
  };

  // Letters that the file draws in colours of its own, or as photos.
  const COLOURS = new Set([...PAINTS, OPS.setFillRGBColor, OPS.setStrokeRGBColor, OPS.setFillColorN, OPS.setStrokeColorN].filter((one) => one !== OPS.paintImageMaskXObject && one !== OPS.showText && one !== OPS.paintSolidColorImageMask));
  const known = new Map();
  const coloured = (font) => {
    if (!known.has(font)) known.set(font, [...font.charProcOperatorList?.values() ?? []].some((one) => one.fnArray.some((each) => COLOURS.has(each))));
    return known.get(font);
  };

  for (let i = 0; i < fnArray.length; i += 1) {
    const [fn, args] = [fnArray[i], argsArray[i]];
    if (fn === OPS.beginText) { block += 1; now.tm = [1, 0, 0, 1, 0, 0]; now.x = now.y = now.lineX = now.lineY = 0; linked = false; }
    if (CALM.has(fn)) continue;
    switch (fn) {
      case OPS.save: keep(); break;
      case OPS.restore: back(); break;
      case OPS.transform: now.m = mul(now.m, args); break;
      case OPS.setLineWidth: now.width = args[0]; break;
      case OPS.setLineCap: now.cap = args[0]; break;
      case OPS.setLineJoin: now.join = args[0]; break;
      case OPS.setMiterLimit: now.miter = args[0]; break;
      case OPS.setDash: now.dash = args; break;
      case OPS.setFillRGBColor: now.fill = args[0]; break;
      case OPS.setStrokeRGBColor: now.stroke = args[0]; break;
      case OPS.setFillTransparent: now.fill = null; break;
      case OPS.setStrokeTransparent: now.stroke = null; break;
      case OPS.setFillColorN: case OPS.setStrokeColorN:
        now[fn === OPS.setFillColorN ? 'fill' : 'stroke'] = args[0] === 'Shading' ? { ir: objects(args[1]), matrix: args[2] } : { ir: null };
        break;
      case OPS.setGState:
        for (const [key, value] of args[0]) {
          if (key === 'LW') now.width = value;
          else if (key === 'LC') now.cap = value;
          else if (key === 'LJ') now.join = value;
          else if (key === 'ML') now.miter = value;
          else if (key === 'D') now.dash = value;
          else if (key === 'CA') now.strokeAlpha = value;
          else if (key === 'ca') now.fillAlpha = value;
          else if (key === 'BM') now.blend = value;
          else if (key === 'Font') { now.font = objects(value[0]); now.size = value[1]; }
          else if (key === 'SMask') { now.mask = value ? [...now.outer ?? [], ...nextMask?.ops ?? no('mask')] : now.outer ?? null; nextMask = null; }
          else if (key === 'TR' && value) no('transfer');
        }
        break;
      case OPS.clip: waiting = 'nonzero'; break;
      case OPS.eoClip: waiting = 'evenodd'; break;
      case OPS.constructPath: {
        const [how, [data]] = args;
        const shape = pathOf(data ?? [], now.m);
        const fills = [OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(how);
        const lines = [OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(how);
        if (fills || lines) {
          // Left out of a picture of the rest, it would leave out the cut too.
          if (waiting) no('paint and cut in one');
          const [fill, stroke] = [fills ? paint(now.fill, now.base) : null, lines ? paint(now.stroke, now.base) : null];
          const scale = sizeOf(now.m);
          const [sx, sy] = [Math.hypot(now.m[0], now.m[1]), Math.hypot(now.m[2], now.m[3])];
          const width = now.width * scale || 1;
          const rough = fill === undefined || stroke === undefined || (lines && Math.abs(sx - sy) > 0.02 * Math.max(sx, sy));
          const pad = lines ? width / 2 + (now.join === 0 ? width : 0) : 0;
          const [l, t, r, b] = shape.box;
          if (shape.d) put({
            kind: rough ? 'picture' : 'shape', op: i, ...shape, box: [l - pad, t - pad, r + pad, b + pad], fillless: fill === null && stroke === null,
            rule: [OPS.eoFill, OPS.eoFillStroke, OPS.closeEOFillStroke].includes(how) ? 'evenodd' : 'nonzero', closes: [OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(how),
            fill, stroke, fillAlpha: now.fillAlpha, strokeAlpha: now.strokeAlpha, line: { width, cap: now.cap, join: now.join, miter: now.miter, dash: now.dash[0].map((one) => one * scale), offset: now.dash[1] * scale },
          });
        } else if (how !== OPS.endPath) no('path');
        if (waiting) { cutTo(shape, waiting); waiting = null; }
        break;
      }
      case OPS.shadingFill: {
        const fill = gradientOf({ ir: objects(args[0]) }, now.m);
        const last = now.clips.at(-1);
        if (fill && last) put({ kind: 'shape', op: i, d: last.d, box: last.box, rect: last.rect, round: last.round, rule: last.rule, fill, stroke: null, fillAlpha: now.fillAlpha, clips: now.clips.slice(0, -1) });
        else if (fill) put({ kind: 'shape', op: i, d: '', box: sheet, rect: sheet, round: 0, rule: 'nonzero', fill, stroke: null, fillAlpha: now.fillAlpha });
        else put({ kind: 'picture', op: i, box: now.room });
        break;
      }
      case OPS.paintFormXObjectBegin: {
        keep();
        if (args[0]) now.m = mul(now.m, args[0]);
        now.base = now.m;
        if (args[1]) { const [l, t, r, b] = args[1]; cutTo(pathOf([0, l, t, 1, r, t, 1, r, b, 1, l, b, 4], now.m), 'nonzero'); }
        break;
      }
      case OPS.paintFormXObjectEnd: back(); break;
      case OPS.beginGroup: {
        const [group] = args;
        keep();
        const one = { masks: Boolean(group.smask), outer: masking };
        groups.push(one);
        if (group.smask) {
          if (group.smask.transferMap) no('transfer');
          masking = { ops: masking ? masking.ops : [] };
        } else if (group.knockout) no('knockout');
        else if (!masking && (now.fillAlpha < 1 || now.blend !== 'source-over')) {
          one.node = { opacity: now.fillAlpha, blend: now.blend === 'source-over' ? null : now.blend };
          nest = [...nest, one.node];
        }
        if (group.matrix) now.m = mul(now.m, group.matrix);
        if (group.bbox) { const [l, t, r, b] = group.bbox; cutTo(pathOf([0, l, t, 1, r, t, 1, r, b, 1, l, b, 4], now.m), 'nonzero'); }
        Object.assign(now, { outer: now.mask, fillAlpha: 1, strokeAlpha: 1, blend: 'source-over' });
        break;
      }
      case OPS.endGroup: {
        const one = groups.pop();
        if (!one) no('group');
        back();
        if (one.masks) { nextMask = masking; masking = one.outer; }
        if (one.node) nest = nest.filter((each) => each !== one.node);
        break;
      }
      case OPS.beginMarkedContent: marks.push({ shown: true }); break;
      case OPS.beginMarkedContentProps: {
        const one = { shown: true };
        marks.push(one);
        if (args[0] !== 'OC') break;
        const layer = layersOf(args[1]);
        one.shown = layer.shown;
        if (layer.name) nest = [...nest, one.node = { name: layer.name }];
        break;
      }
      case OPS.endMarkedContent: { const one = marks.pop(); if (one?.node) nest = nest.filter((each) => each !== one.node); break; }

      case OPS.setFont: now.font = objects(args[0]); now.size = args[1]; break;
      case OPS.setCharSpacing: now.chars = args[0]; break;
      case OPS.setWordSpacing: now.words = args[0]; break;
      case OPS.setHScale: now.wide = args[0] / 100; break;
      case OPS.setLeading: now.leading = -args[0]; break;
      case OPS.setTextRise: now.rise = args[0]; break;
      case OPS.setTextRenderingMode: now.mode = args[0]; break;
      case OPS.setTextMatrix: now.tm = args[0]; now.x = now.y = now.lineX = now.lineY = 0; linked = false; break;
      case OPS.moveText: case OPS.setLeadingMoveText: case OPS.nextLine: {
        const [x, y] = fn === OPS.nextLine ? [0, now.leading] : args;
        if (fn === OPS.setLeadingMoveText) now.leading = y;
        now.x = now.lineX += x; now.y = now.lineY += y; linked = false;
        break;
      }
      case OPS.endText: break;
      case OPS.showText: {
        if (!linked) chain += 1;
        linked = true;
        const piece = written(now, args[0]);
        if (now.font.isType3Font && coloured(now.font)) piece.rough = true;
        // Letters as a hole for what comes next cannot be said as text.
        if (now.mode >= 4) no('text as a cut');
        if (piece.advance) now.x += piece.advance;
        if (!piece.text && !piece.rough) break;
        // Invisible text lies over a scanned page, and only for searching.
        if (now.mode === 3) break;
        const fill = [0, 2].includes(now.mode) ? paint(now.fill, now.base) : null;
        const stroke = [1, 2].includes(now.mode) ? paint(now.stroke, now.base) : null;
        const rough = piece.rough || fill === undefined || stroke === undefined;
        put({ kind: rough ? 'picture' : 'text', op: i, chain, block, ...piece, words: piece.text, fill, stroke, fillAlpha: now.fillAlpha, strokeAlpha: now.strokeAlpha, fillless: fill === null && stroke === null, line: { width: now.width * sizeOf(now.m) || 1, cap: now.cap, join: now.join, miter: now.miter, dash: [], offset: 0 } });
        break;
      }
      default: {
        if (!PAINTS.has(fn)) no(`operator ${fn}`);
        // What the reader could not open is missing in its own picture too, so nobody would see it.
        const named = typeof args[0] === 'string' ? args[0] : typeof args[0]?.data === 'string' ? args[0].data : null;
        if (named && !objects(named)) no('picture');
        const unit = [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintSolidColorImageMask].includes(fn);
        put({ kind: 'picture', image: unit && fn !== OPS.paintImageMaskXObject && fn !== OPS.paintSolidColorImageMask, op: i, box: unit ? boxed(now.m, [0, 0, 1, 1]) : now.room });
      }
    }
  }
  return { out, allPaints, maskPaints };
}

/** The letters of one piece of text, and where they stand. */
function written(now, glyphs) {
  const { font, size, tm, m } = now;
  if (!font) no('font');
  const unit = size * (font.fontMatrix?.[0] ?? 0.001);
  const direction = size < 0 ? -1 : 1;
  const wide = now.wide * direction;
  let x = 0;
  const letters = [];
  // A font can also be drawn by the file itself. Its letters count when they have names and an ordinary size.
  let bad = font.vertical || font.isInvalidPDFjsFont || (font.isType3Font && !(font.name && Math.abs(Math.abs(font.fontMatrix?.[0] ?? 0) * 1000 - 1) < 0.6 && font.fontMatrix[1] === 0));
  let codes = 0;
  const blanks = new Map();
  let start = null;
  let first = null;
  let last = 0;
  for (const glyph of glyphs) {
    if (typeof glyph === 'number') {
      x -= glyph * Math.abs(size) / 1000;
      if (letters.length) letters.at(-1).gap -= glyph / 1000;
      continue;
    }
    start ??= x;
    const letter = glyph.unicode ?? '';
    if (!letter || /[\p{Cc}\p{Co}\p{Cn}\p{Cs}\uFFFD]/u.test(letter)) bad = true;
    if (letter.length === 1 && letter.charCodeAt(0) === glyph.originalCharCode) codes += 1;
    if (!letter.trim() && (font.composite || ![32, 160].includes(glyph.originalCharCode))) blanks.set(letter, (blanks.get(letter) ?? new Set()).add(glyph.originalCharCode));
    // Two letters in one, and a space that holds its words together.
    letters.push({ text: /^[\uFB00-\uFB06\u00A0]$/.test(letter) ? letter.normalize('NFKC') : letter, gap: now.chars / Math.abs(size || 1) });
    if (letter.trim()) first ??= x;
    x += Math.abs(unit) * glyph.width + ((glyph.isSpace ? now.words : 0) + now.chars) * direction;
    if (letter.trim()) last = x;
  }
  // Without a table of its letters such a font gives only its own numbers for them.
  if (font.composite && codes && codes === glyphs.filter((one) => typeof one !== 'number').length) bad = true;
  // A font has one code for a space. More that say they are one are letters without their names.
  if ([...blanks.values()].some((codes) => codes.size > 1)) bad = true;
  const advance = x * wide;
  const place = mul(mul(m, tm), [1, 0, 0, 1, now.x, now.y + now.rise]);
  const upright = mul(place, [wide, 0, 0, direction, 0, 0]);
  const [x0, y0] = at(upright, start ?? 0, 0);
  const [x1, y1] = at(upright, last || x, 0);
  // From its first letter to its last one, without the spaces round them.
  const reach = first === null ? null : [at(upright, first, 0), at(upright, last, 0)];
  const tall = Math.hypot(upright[2], upright[3]) * Math.abs(size);
  const long = Math.hypot(upright[0], upright[1]) * Math.abs(size);
  const turn = Math.atan2(upright[1], upright[0]);
  // Leaning, mirrored or stretched letters are not those of the typeface.
  const square = Math.abs(upright[0] * upright[2] + upright[1] * upright[3]) < 0.01 * Math.hypot(upright[0], upright[1]) * Math.hypot(upright[2], upright[3]);
  const mirrored = upright[0] * upright[3] - upright[1] * upright[2] > 0;
  const rough = bad || !square || mirrored || Math.abs(long / tall - 1) > 0.02;
  const box = boxed(upright, [0, -0.3 * Math.abs(size), x, Math.abs(size)]);
  const apart = Math.abs(now.words) > 0.08 * Math.abs(size) && glyphs.some((one) => one.isSpace);
  return { apart, text: letters.map((one) => one.text).join(''), letters, rough, advance, x0, y0, x1, y1, reach, chars: now.chars / Math.abs(size || 1), turn, size: tall, font, box };
}

/** What a cut takes away of a text: its letters from their foot to their top, and below it where one of them goes there. */
function cuts(one) {
  const [up, down] = [/\p{Lu}\p{M}/u.test(one.text.normalize('NFD')) ? 0.9 : 0.7, /[gjpqyQ,;()]/.test(one.text) ? 0.2 : 0];
  const [c, s] = [Math.cos(one.turn) * one.size, Math.sin(one.turn) * one.size];
  return needed(one.clips, around([[one.x0, one.y0], [one.x1, one.y1]].flatMap(([x, y]) => [[x + s * up, y - c * up], [x - s * down, y + c * down]])));
}
const needed = (clips, body) => clips.filter((clip) => !(clip.rect && !clip.round && holds(clip.rect, body)) && !(clip.rect && clip.round && holds(clip.rect.map((v, i) => v + (i < 2 ? 1 : -1) * clip.round * 0.3), body)));

/** What two pieces have to share, so that they can be one text: one of them gives the look of all. */
const look = ({ fill, stroke, fillAlpha, strokeAlpha, line, blend }) => JSON.stringify([fill, fillAlpha, stroke, stroke && [strokeAlpha, line], blend]);
/** Without the sign of a part of a typeface: a browser spreads the letters of one over several. */
const typeName = (font) => String(font.name ?? '').replace(/^[A-Z]{6}\+/, '');
const keyOf = (clips) => JSON.stringify(clips.map(({ d, rule }) => [d, rule]));
const cutAlike = (a, b) => keyOf(a.within) === keyOf(b.within) || keyOf(a.clips) === keyOf(b.clips);
/** Of two in the same cut, what either of them needs of it. */
const both = (a, b) => (keyOf(a.within) === keyOf(b.within) ? { clips: a.within.filter((clip, i) => a.clips.includes(clip) || b.clips.includes(b.within[i])) } : { within: a.clips });
const alike = (a, b) => a.kind === 'text' && b?.kind === 'text' && (a.font === b.font || (!['', 'Type3'].includes(typeName(a.font)) && typeName(a.font) === typeName(b.font))) && Math.abs(a.size - b.size) < 0.01 * a.size && Math.abs(a.turn - b.turn) < 0.001 && look(a) === look(b) && cutAlike(a, b) && a.nest.length === b.nest.length && a.nest.every((one, i) => one === b.nest[i]);

/** Pieces of one line, and lines of one text, as the person typed them. */
function texts(all) {
  const out = [];
  for (const one of all) {
    const before = out.at(-1);
    if (one.kind !== 'text') { out.push(one); continue; }
    if (alike(one, before)) {
      const [c, s] = [Math.cos(one.turn), Math.sin(one.turn)];
      const [along, off] = [(one.x0 - before.x1) * c + (one.y0 - before.y1) * s, (one.y0 - before.y1) * c - (one.x0 - before.x1) * s];
      if (Math.abs(off) < 0.03 * one.size && along > -0.25 * one.size && along < JOINS * one.size) {
        // Where a piece ends, the distance that the file sets between all letters is already behind its last one.
        before.letters.at(-1).gap = along / one.size + before.chars;
        before.letters.push(...one.letters);
        Object.assign(before, both(before, one), { apart: before.apart || one.apart, x1: one.x1, y1: one.y1, chars: one.chars, reach: before.reach && one.reach ? [before.reach[0], one.reach[1]] : before.reach ?? one.reach, ops: [...before.ops, ...one.ops], box: around([before.box.slice(0, 2), before.box.slice(2), one.box.slice(0, 2), one.box.slice(2)]) });
        continue;
      }
    }
    out.push({ ...one, letters: one.letters.map((letter) => ({ ...letter })) });
  }
  for (const one of out) if (one.kind === 'text') {
    // What lies between most letters is how wide the text is set. Some programs write no space, only a larger distance.
    const gaps = one.letters.slice(0, -1).map(({ gap }) => gap).sort((a, b) => a - b);
    const usual = gaps[gaps.length >> 1] ?? 0;
    one.spacing = usual * one.size;
    if (one.reach) [[one.x0, one.y0], [one.x1, one.y1]] = one.reach;
    one.text = one.letters.map(({ text, gap }, i, all) => (i < all.length - 1 && gap - usual > SPACE && text.trim() && all[i + 1].text.trim() ? `${text} ` : text)).join('').trim();
    // A drawing shows several spaces as one.
    if (/\s{2}/.test(one.text)) Object.assign(one, { text: one.text.replace(/\s{2,}/g, ' '), apart: true });
  }
  return out.filter((one) => one.kind !== 'text' || one.text.trim());
}

/** Whether a text stands in the middle or at the right of what is round it, so that another one does too. */
function anchors(all) {
  const lines = all.filter(({ kind, turn }) => kind === 'text' && Math.abs(turn) < 0.001);
  const long = (one) => one.x1 - one.x0;
  for (const one of lines) {
    const others = lines.filter((other) => other !== one && Math.abs(long(other) - long(one)) > 0.1 * one.size);
    const near = (a, b) => Math.abs(a - b) < 0.02 * one.size + 0.4;
    const left = others.some((other) => near(other.x0, one.x0));
    const middle = (other) => near(other.x0 + other.x1, one.x0 + one.x1);
    const home = all.filter(({ kind, seen, fill }) => kind === 'shape' && fill && holds(seen, [one.x0, one.y0 - 0.5 * one.size, one.x1, one.y0], 0)).sort((a, b) => (a.seen[2] - a.seen[0]) * (a.seen[3] - a.seen[1]) - (b.seen[2] - b.seen[0]) * (b.seen[3] - b.seen[1]))[0]?.seen;
    const off = home && Math.abs(home[0] + home[2] - one.x0 - one.x1) / 2;
    if (home && !left && off < Math.max(1.5, 0.06 * one.size) && home[0] + 0.15 * (home[2] - home[0]) < one.x0) one.anchor = 'middle';
    else if (!left && others.some(middle)) one.anchor = 'middle';
    else if (!left && others.some((other) => near(other.x1, one.x1))) one.anchor = 'end';
  }
}

/** Lines that were typed as one text. */
function paragraphs(all) {
  const out = [];
  for (const one of all) {
    const first = out.at(-1);
    const before = first?.lines?.at(-1) ?? first;
    if (alike(one, first) && one.block === first.block && !one.turn && !first.turn && (Math.abs(one.spacing - first.spacing) < 0.02 * one.size || (Math.min(one.letters.length, first.letters.length) < 6 && Math.abs(one.spacing - first.spacing) < 0.15 * one.size))) {
      const down = one.y0 - before.y0;
      const step = first.lines ? first.lines[1].y0 - first.lines[0].y0 : down;
      const same = (a, b) => Math.abs(a - b) < 0.05 * one.size + 0.5;
      const how = same(one.x0, before.x0) ? 'start' : same(one.x0 + one.x1, before.x0 + before.x1) ? 'middle' : same(one.x1, before.x1) ? 'end' : null;
      if (how && (!first.lines || first.how === how) && down > 0.7 * one.size && down < LEADING * one.size && Math.abs(down - step) < 0.1 * one.size) {
        first.lines ??= [{ ...first }];
        first.lines.push(one);
        Object.assign(first, both(first, one), { apart: first.apart || one.apart }, one.letters.length > first.letters.length && { spacing: one.spacing }, { how, anchor: how, ops: [...first.ops, ...one.ops], box: around([first.box.slice(0, 2), first.box.slice(2), one.box.slice(0, 2), one.box.slice(2)]) });
        continue;
      }
    }
    out.push(one);
  }
  return out;
}

const sheetOf = (width, height) => {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  return canvas.getContext('2d', { willReadFrequently: true });
};
const blobOf = (canvas, type, quality) => new Promise((done, failed) => canvas.toBlob((blob) => (blob ? done(blob) : failed(new Unfit('picture'))), type, quality));
const addressOf = async (blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return `data:${blob.type};base64,${btoa(text)}`;
};

/** Pixels that are clearly another colour there, and nowhere near it within a pixel; of the page and of the worst place. */
function apart(one, other, width, height) {
  const off = (a, p, b, q) => Math.abs(a[p] - b[q]) > CLEARLY || Math.abs(a[p + 1] - b[q + 1]) > CLEARLY || Math.abs(a[p + 2] - b[q + 2]) > CLEARLY;
  const alone = (a, b, x, y) => {
    for (let Y = Math.max(0, y - 1); Y <= Math.min(height - 1, y + 1); Y += 1) for (let X = Math.max(0, x - 1); X <= Math.min(width - 1, x + 1); X += 1) if (!off(a, (y * width + x) * 4, b, (Y * width + X) * 4)) return false;
    return true;
  };
  const across = Math.ceil(width / TILE);
  const tiles = new Uint32Array(across * Math.ceil(height / TILE));
  let sum = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = (y * width + x) * 4;
    if (!off(one, p, other, p) || !(alone(one, other, x, y) || alone(other, one, x, y))) continue;
    sum += 1;
    tiles[Math.floor(y / TILE) * across + Math.floor(x / TILE)] += 1;
  }
  return { whole: sum / (width * height), place: Math.max(...tiles) / TILE ** 2 };
}

/** Whether the page has its letters where the texts of the drawing do not stand, or none where one stands. */
function astray(lines, ink, width, height) {
  const covered = new Uint8Array(width * height);
  const on = (i) => ink[i * 4 + 3] > 8;
  for (const { box, size, clips } of lines) {
    const pad = 0.25 * size;
    const [l, t, r, b] = [Math.max(0, Math.floor(box[0] - pad)), Math.max(0, Math.floor(box[1] - pad)), Math.min(width, Math.ceil(box[2] + pad)), Math.min(height, Math.ceil(box[3] + pad))];
    let any = false;
    for (let y = t; y < b; y += 1) for (let i = y * width + l; i < y * width + r; i += 1) { covered[i] = 1; any ||= on(i); }
    if (!any && !clips.length && !empty(meet(box, [0, 0, width, height]))) return true;
  }
  let [all, outside] = [0, 0];
  for (let i = 0; i < covered.length; i += 1) if (on(i)) { all += 1; if (!covered[i]) outside += 1; }
  return outside > 0.05 * all;
}

/** The names of the pages, for choosing one. */
export async function pagesOf(pdf) {
  if (!pdf.numPages) no('pages');
  if (pdf.numPages > MOST.pages) no('pages');
  const labels = await pdf.getPageLabels().catch(() => null);
  return Array.from({ length: pdf.numPages }, (_, i) => (labels?.[i] && labels[i] !== String(i + 1) ? `Page ${i + 1}, ${labels[i]}` : `Page ${i + 1}`));
}

/** @returns {Promise<{ svg: string, picture: Blob, report: object }>} the faces of `svg` are only numbers, those of `report.faces` */
export async function layersOf(lib, pdf, number, { paper }) {
  const { OPS } = lib;
  const page = await pdf.getPage(number);
  const first = page.getViewport({ scale: 1 });
  if (!(first.width >= 1 && first.height >= 1 && first.width < 1e5 && first.height < 1e5)) no('page');
  // Programs for drawing make one point of one pixel. A browser makes 72 points of 96 pixels.
  const full = Math.abs(first.width / first.height / (16 / 9) - 1) < 0.005;
  const scale = Math.min(full ? 1920 / first.width : paper ? 96 / 72 : 1, MOST.side / Math.max(first.width, first.height));
  const view = page.getViewport({ scale });
  const [width, height] = [Math.max(1, Math.round(view.width)), Math.max(1, Math.round(view.height))];
  const layers = await pdf.getOptionalContentConfig();
  const draw = async (wanted, annotationMode = lib.AnnotationMode.DISABLE) => {
    const pen = sheetOf(width, height);
    await page.render({ canvas: pen.canvas, canvasContext: pen, viewport: view, background: 'rgba(0,0,0,0)', annotationMode, optionalContentConfigPromise: Promise.resolve(layers), ...(wanted && { operationsFilter: wanted }) }).promise;
    return pen;
  };
  let whole = await draw();
  // Exactly the list that it draws by: the one for reading is numbered in another way.
  const [{ operatorList: list }] = page._intentStates.values();
  if (!list?.lastChunk || list.fnArray.length > MOST.ops) no('operators');
  const objects = (id) => { const from = id.startsWith('g_') ? page.commonObjs : page.objs; return from.has(id) ? from.get(id) : null; };
  // PDF.js turns a gradient that begins at 0, 0 the wrong way where its box is not square. From anywhere else it is right.
  const turned = new Set(list.argsArray.filter((args) => args?.[0] === 'Shading').map((args) => objects(args[1])).filter((ir) => ir?.[1] === 'axial' && ir[4][0] === 0 && ir[4][1] === 0));
  for (const ir of turned) ir[4] = [1e-7 * (ir[5][0] || ir[5][1]), 0];
  if (turned.size) whole = await draw();
  // Stamps, notes and filled fields lie over the page, and the drawing has none of them.
  if ((await page.getAnnotations()).some(({ subtype }) => subtype !== 'Link' && subtype !== 'Popup')) {
    const [bare, noted] = [whole, await draw(null, lib.AnnotationMode.ENABLE)].map((pen) => new Uint32Array(pen.getImageData(0, 0, width, height).data.buffer));
    if (bare.some((value, i) => value !== noted[i])) no('notes on the page');
  }
  const nameOf = (id) => layers.getGroup(id)?.name;
  const hidden = new Set();
  const { out, allPaints, maskPaints } = read(OPS, list, {
    objects, view: view.transform, box: [0, 0, width, height],
    layersOf: (one) => {
      const shown = layers.isVisible(one);
      const name = one?.type === 'OCG' ? nameOf(one.id) : undefined;
      if (!shown) hidden.add(name || 'Some parts');
      return { shown, name };
    },
  });
  for (const [, group] of layers) if (!group.visible && group.name) hidden.add(group.name);

  // Where one piece of a line is a picture, all of it is: each stands where the one before it ends.
  const rough = new Set(out.filter(({ kind, chain }) => chain && kind === 'picture').map(({ chain }) => chain));
  const masked = (one) => one.mask || rough.has(one.chain) || (one.kind === 'text' && Math.abs(one.turn) > 0.001 && one.clips.length > 0);
  let all = out.map((one) => (one.kind === 'text' ? { ...one, within: one.clips, clips: cuts(one) } : one.chain ? { ...one, text: true } : one)).map((one) => (masked(one) && one.kind !== 'picture' ? { ...one, kind: 'picture' } : one)).map((one) => (one.kind === 'picture' ? { ...one, nest: one.nest.filter(({ name }) => name) } : one));
  all = texts(all);
  anchors(all);
  all = paragraphs(all);
  // Neighbours that are only a picture are one picture, but a photo stays by itself.
  all = all.reduce((kept, one) => {
    const before = kept.at(-1);
    if (one.kind === 'picture' && before?.kind === 'picture' && !one.image && !before.image && !one.blend && !before.blend && one.nest.length === before.nest.length && one.nest.every((each, i) => each === before.nest[i])) {
      Object.assign(before, { ops: [...before.ops, ...one.ops], mask: [...before.mask ?? [], ...one.mask ?? []], text: before.text || one.text, words: [before.words, one.words].filter(Boolean).join(' ') });
    } else kept.push({ ...one });
    return kept;
  }, []);
  if (!all.length) no('nothing on the page');
  const cutOuts = all.filter(({ kind }) => kind === 'picture');
  if (cutOuts.length > MOST.pictures) no('pictures');

  const paints = new Set(allPaints);
  // Whatever was left out on the way has to be something that nobody sees.
  const drawn = new Set([...maskPaints, ...all.flatMap(({ ops, mask }) => [...ops, ...mask ?? []])]);
  const left = new Set(allPaints.filter((i) => !drawn.has(i)));
  // Thicker than the faint line where a shape ends at its cut.
  const seen = (pen) => { const { data } = pen.getImageData(0, 0, width, height); const on = (i) => data[i * 4 + 3] > 8; for (let y = 1; y < height; y += 1) for (let x = 1, i = y * width + 1; x < width; x += 1, i += 1) if (on(i) && on(i - 1) && on(i - width) && on(i - width - 1)) return true; return false; };
  if (left.size && seen(await draw((i) => left.has(i) || !paints.has(i)))) no('something left out');
  const defs = [];
  const ids = new Map();
  const made = (text, kind) => {
    if (!ids.has(text)) { const id = `noacg-${kind}-${ids.size + 1}`; ids.set(text, id); defs.push(text.replace('ID', id)); }
    return `url(#${ids.get(text)})`;
  };
  const inkOf = (fill) => {
    if (typeof fill === 'string') return fill;
    const { kind, stops, p0, p1, r0, r1, m } = fill;
    const colours = (from) => from.map(([where, colour]) => {
      const [, rgb, alpha] = /^(#[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(colour) ?? (/^(transparent|rgba\(0, ?0, ?0, ?0\))$/.test(colour) ? [0, '#000000', '00'] : no('colour'));
      return `<stop offset="${+where.toFixed(4)}" stop-color="${rgb}"${alpha ? ` stop-opacity="${+(parseInt(alpha, 16) / 255).toFixed(3)}"` : ''}/>`;
    }).join('');
    const lie = `gradientUnits="userSpaceOnUse" gradientTransform="matrix(${m.map(n6).join(' ')})"`;
    if (kind === 'axial') return made(`<linearGradient id="ID" ${lie} x1="${n6(p0[0])}" y1="${n6(p0[1])}" x2="${n6(p1[0])}" y2="${n6(p1[1])}">${colours(stops)}</linearGradient>`, 'colour');
    const [from, to, small, large, run] = r1 >= r0 ? [p0, p1, r0, r1, stops] : [p1, p0, r1, r0, stops.map(([where, colour]) => [1 - where, colour]).reverse()];
    return made(`<radialGradient id="ID" ${lie} cx="${n6(to[0])}" cy="${n6(to[1])}" r="${n6(large)}" fx="${n6(from[0])}" fy="${n6(from[1])}"${small ? ` fr="${n6(small)}"` : ''}>${colours(run)}</radialGradient>`, 'colour');
  };
  const clipOf = (one) => {
    const clips = one.kind === 'text' ? one.clips : needed(one.clips, meet(one.box, [0, 0, width, height]));
    return clips.reduce((before, { d, rule }) => made(`<clipPath id="ID" clipPathUnits="userSpaceOnUse"${before ? ` clip-path="${before}"` : ''}><path${rule === 'evenodd' ? ' clip-rule="evenodd"' : ''} d="${d}"/></clipPath>`, 'cut'), '');
  };
  const blend = (how) => (how ? ` style="mix-blend-mode:${/^[a-z-]{3,20}$/.test(how) ? how : no('blend')}"` : '');
  const few = (key, value) => (value < 1 ? ` ${key}="${+value.toFixed(3)}"` : '');
  const inks = (one) => `fill="${one.fill ? inkOf(one.fill) : 'none'}"${one.fill ? few('fill-opacity', one.fillAlpha) : ''}${one.stroke ? ` stroke="${inkOf(one.stroke)}" stroke-width="${n2(one.line.width)}"${few('stroke-opacity', one.strokeAlpha)}${one.line.cap ? ` stroke-linecap="${['butt', 'round', 'square'][one.line.cap]}"` : ''}${one.line.join ? ` stroke-linejoin="${['miter', 'round', 'bevel'][one.line.join]}"` : one.line.miter !== 4 ? ` stroke-miterlimit="${n2(Math.max(1, one.line.miter))}"` : ''}${one.line.dash.some((v) => v > 0) ? ` stroke-dasharray="${one.line.dash.map(n2).join(' ')}"${one.line.offset ? ` stroke-dashoffset="${n2(one.line.offset)}"` : ''}` : ''}` : ''}`;
  const faces = [];
  const faceOf = (font) => {
    const name = typeName(font);
    const at = faces.findIndex((one) => one.name === name);
    return at >= 0 ? at : faces.push({ name, bold: Boolean(font.bold || font.black), italic: Boolean(font.italic), missing: Boolean(font.missingFile), drawn: Boolean(font.isType3Font), texts: [] }) - 1;
  };
  const say = async (one) => {
    const clip = clipOf(one);
    const attrs = `${clip ? ` clip-path="${clip}"` : ''}${blend(one.blend)}`;
    if (one.kind === 'shape') {
      const [l, t, r, b] = one.rect ?? [];
      const rest = `${inks(one)}${attrs}`;
      return one.rect ? `<rect x="${n2(l)}" y="${n2(t)}" width="${n2(r - l)}" height="${n2(b - t)}"${one.round ? ` rx="${n2(one.round)}"` : ''} ${rest}/>` : `<path ${rest}${one.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''} d="${one.d}${one.closes ? 'Z' : ''}"/>`;
    }
    if (one.kind === 'text') {
      const face = faceOf(one.font);
      const lines = one.lines ?? [one];
      faces[face].texts.push(lines.map(({ text }) => text.trim()).join(' '));
      const where = (line) => (one.anchor === 'middle' ? (line.x0 + line.x1) / 2 : one.anchor === 'end' ? line.x1 : line.x0);
      const turned = Math.abs(one.turn) > 0.001 ? ` transform="rotate(${+(one.turn * 180 / Math.PI).toFixed(3)} ${n2(one.x0)} ${n2(one.y0)})"` : '';
      const style = `font-family="face ${face}" font-size="${n2(one.size)}"${Math.abs(one.spacing) > 0.004 * one.size ? ` letter-spacing="${n2(one.spacing)}px"` : ''} ${inks(one)} text-anchor="${one.anchor ?? 'start'}" data-noacg-place="${lines.length > 2 ? 'top' : 'drawn'}"${turned}${attrs}`;
      if (lines.length === 1) return `<text ID ${style} x="${n2(where(one))}" y="${n2(one.y0)}">${esc(one.text.trim())}</text>`;
      // The file does not say whether a line was typed or ran out of room. Each stays one, so that it looks as drawn.
      return `<text ID ${style}>${lines.map((line, i) => `<tspan${i ? ' data-noacg-line="break"' : ''} x="${n2(where(line))}" y="${n2(line.y0)}">${esc(line.text.trim())}</tspan>`).join('')}</text>`;
    }
    const mine = new Set([...one.ops, ...one.mask ?? []]);
    const pen = await draw((i) => !paints.has(i) || mine.has(i));
    const { data } = pen.getImageData(0, 0, width, height);
    let [l, t, r, b] = [width, height, 0, 0];
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]) { l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1); }
    if (r <= l) return '';
    const own = sheetOf(r - l, b - t);
    own.drawImage(pen.canvas, -l, -t);
    let blob = await blobOf(own.canvas, 'image/png');
    if (blob.size > 300_000) { const smaller = await blobOf(own.canvas, 'image/webp', 0.92); if (smaller.size < blob.size) blob = smaller; }
    return `<image x="${l}" y="${t}" width="${r - l}" height="${b - t}"${blend(one.blend)} href="${await addressOf(blob)}"/>`;
  };
  const used = new Map();
  const idOf = (name) => {
    const plain = name.replace(/[\p{Cc}\p{Cf}\p{Cs}\uFFFE\uFFFF]+/gu, ' ').trim().slice(0, 80) || 'Layer';
    for (let n = 1; ; n += 1) { const id = n === 1 ? plain : `${plain} ${n}`; if (!used.has(id)) { used.set(id, 1); return id; } }
  };
  const compose = async (live) => {
    used.clear();
    const body = [];
    let open = [];
    for (const one of all) {
      if (!live && one.kind === 'text') continue;
      let same = 0;
      while (same < open.length && open[same] === one.nest[same]) same += 1;
      for (; open.length > same; open.pop()) body.push('</g>');
      for (const node of one.nest.slice(same)) { body.push(node.name ? `<g id="${esc(idOf(node.name))}">` : `<g${few('opacity', node.opacity)}${blend(node.blend)}>`); open.push(node); }
      one.said ??= await say(one);
      // Named by its words, as Photoshop names a text.
      body.push(one.kind === 'text' ? one.said.replace('<text ID', () => `<text id="${esc(idOf((one.lines ?? [one]).map(({ text }) => text.trim()).join(' ').slice(0, 40)))}"`) : one.said);
    }
    for (; open.length; open.pop()) body.push('</g>');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">\n${defs.length ? `<defs>\n${defs.join('\n')}\n</defs>\n` : ''}${body.filter(Boolean).join('\n')}\n</svg>\n`;
  };
  const svg = await compose(true);

  // The same drawing without its texts has to look like the page without them.
  const live = new Set(all.filter(({ kind }) => kind === 'text').flatMap(({ ops }) => ops));
  const wanted = live.size ? await draw((i) => !live.has(i)) : whole;
  const image = new Image();
  image.src = URL.createObjectURL(new Blob([await compose(false)], { type: 'image/svg+xml' }));
  await image.decode().catch(() => no('drawing'));
  const share = { whole: 0, place: 0 };
  for (const ground of ['#000', '#fff']) {
    const [a, b] = [wanted.canvas, image].map((from) => { const pen = sheetOf(width, height); pen.fillStyle = ground; pen.fillRect(0, 0, width, height); pen.drawImage(from, 0, 0, width, height); return pen.getImageData(0, 0, width, height).data; });
    const one = apart(a, b, width, height);
    share.whole = Math.max(share.whole, one.whole);
    share.place = Math.max(share.place, one.place);
  }
  URL.revokeObjectURL(image.src);
  if (share.whole > WHOLE || share.place > PLACE) throw Object.assign(new Unfit('looks different'), { share, svg, wanted: wanted.canvas });

  if (live.size && astray(all.filter(({ kind }) => kind === 'text'), (await draw((i) => live.has(i) || !paints.has(i))).getImageData(0, 0, width, height).data, width, height)) no('texts elsewhere');

  const { data } = whole.getImageData(0, 0, width, height);
  let opaque = true;
  for (let i = 3; opaque && i < data.length; i += 4) opaque = data[i] === 255;
  return {
    svg, picture: await blobOf(whole.canvas, 'image/png'),
    report: {
      width, height, pictureOpaque: opaque, share, hidden: [...hidden], apart: all.filter((one) => one.kind === 'text' && one.apart).map(({ text }) => text.trim()),
      texts: all.filter(({ kind }) => kind === 'text').map((one) => (one.lines ?? [one]).map(({ text }) => text.trim()).join('\n')),
      pictures: cutOuts.filter(({ said }) => said).map(({ image: photo, text, words = '' }) => ({ photo: Boolean(photo), text: Boolean(text), words: words.trim() })),
      shapes: all.filter(({ kind }) => kind === 'shape').length, faces,
    },
  };
}
