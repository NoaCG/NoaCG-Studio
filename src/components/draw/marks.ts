// THE MARKS OF A DRAWN PICTURE (docs/work-specs/draw-on-picture/spec.md R5): what a hand's stroke
// becomes, and the one description of its lines that the page (SVG) and the picture window (canvas)
// both draw, so what is seen while drawing is what goes up.
//
// Every length is on a picture 1920 wide, whatever the still's own size.

export type Point = [number, number];

interface Ink { color: string }
export interface Ring extends Ink { kind: 'ring'; x: number; y: number; rx: number; ry: number }
export interface Arrow extends Ink { kind: 'arrow'; x1: number; y1: number; cx: number; cy: number; x2: number; y2: number; head: boolean }
export interface Free extends Ink { kind: 'free'; points: Point[] }
export type Mark = Ring | Arrow | Free;
export type Tool = 'ring' | 'arrow' | 'free' | 'tidy';

export const WIDTH = 1920;
export const COLORS = [['Yellow', '#ffe23d'], ['White', '#ffffff'], ['Red', '#ff4336'], ['Blue', '#35c8ff']] as const;

const MIN_RING = 24;
/** An arrowhead drawn by its own stroke belongs to the arrow before it only this soon after. */
export const HEAD_JOIN_MS = 2500;

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const strokeLength = (p: Point[]) => p.reduce((n, q, i) => (i ? n + dist(q, p[i - 1]) : 0), 0);

/** Points at an even spacing along the stroke. */
export function even(p: Point[], step: number): Point[] {
  const out: Point[] = [p[0]];
  let left = step;
  for (let i = 1; i < p.length; i += 1) {
    let a = p[i - 1];
    let d = dist(a, p[i]);
    while (d >= left) {
      a = [a[0] + ((p[i][0] - a[0]) * left) / d, a[1] + ((p[i][1] - a[1]) * left) / d];
      out.push(a);
      d = dist(a, p[i]);
      left = step;
    }
    left -= d;
  }
  if (dist(out[out.length - 1], p[p.length - 1]) > step / 3) out.push(p[p.length - 1]);
  return out;
}

function box(p: Point[]) {
  const x = p.map((q) => q[0]);
  const y = p.map((q) => q[1]);
  return { l: Math.min(...x), r: Math.max(...x), t: Math.min(...y), b: Math.max(...y) };
}

/** How far the stroke goes round a middle, in turns. */
function turns(p: Point[], cx: number, cy: number): number {
  let a = 0;
  for (let i = 1; i < p.length; i += 1) {
    const d = Math.atan2(p[i][1] - cy, p[i][0] - cx) - Math.atan2(p[i - 1][1] - cy, p[i - 1][0] - cx);
    a += d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
  }
  return Math.abs(a) / (2 * Math.PI);
}

/** The stroke without the shake of a hand, for measuring its length. */
function calm(p: Point[]): Point[] {
  if (p.length < 6) return p;
  const mid = p.slice(3, -3).map((_, i): Point => {
    const c = p.slice(i, i + 7);
    return [c.reduce((n, q) => n + q[0], 0) / 7, c.reduce((n, q) => n + q[1], 0) / 7];
  });
  return [p[0], ...mid, p[p.length - 1]];
}

/** The one smooth bend that lies closest to the stroke; a shaky but straight one becomes straight. */
function bend(p: Point[]): Omit<Arrow, 'kind' | 'head' | 'color'> {
  const a = p[0];
  const z = p[p.length - 1];
  const q = even(p, Math.max(1, strokeLength(p) / 40));
  let n = 0;
  let x = 0;
  let y = 0;
  q.forEach((c, i) => {
    const t = q.length > 1 ? i / (q.length - 1) : 0;
    const u = 2 * t * (1 - t);
    n += u * u;
    x += u * (c[0] - (1 - t) ** 2 * a[0] - t * t * z[0]);
    y += u * (c[1] - (1 - t) ** 2 * a[1] - t * t * z[1]);
  });
  let cx = n ? x / n : (a[0] + z[0]) / 2;
  let cy = n ? y / n : (a[1] + z[1]) / 2;
  const d = dist(a, z) || 1;
  const off = Math.abs((z[0] - a[0]) * (a[1] - cy) - (a[0] - cx) * (z[1] - a[1])) / d;
  if (off < 0.05 * d) {
    cx = (a[0] + z[0]) / 2;
    cy = (a[1] + z[1]) / 2;
  }
  return { x1: a[0], y1: a[1], cx, cy, x2: z[0], y2: z[1] };
}

/** "Tidy my drawing": a circle, an arrow drawn in one stroke, or the line as it was drawn. */
export function readStroke(raw: Point[], color: string): Mark {
  const L = strokeLength(raw);
  const p = even(raw, Math.max(2, L / 64));
  const b = box(p);
  const w = b.r - b.l;
  const h = b.b - b.t;
  const cx = (b.l + b.r) / 2;
  const cy = (b.t + b.b) / 2;
  if (Math.min(w, h) > 0.25 * Math.max(w, h) && turns(p, cx, cy) > 0.72 && L < 4.6 * (w + h)) {
    let rx = Math.max(w / 2, MIN_RING);
    let ry = Math.max(h / 2, MIN_RING);
    if (Math.max(rx, ry) / Math.min(rx, ry) < 1.28) rx = ry = (rx + ry) / 2; // nearly round becomes round
    return { kind: 'ring', x: cx, y: cy, rx, ry, color };
  }
  // An arrow in one stroke: the end turns back to draw the head. The hand may reach the tip twice
  // while drawing it, so the first time ends the shaft.
  const away = p.map((q) => dist(q, p[0]));
  const top = Math.max(...away);
  let far = away.findIndex((d) => d > top - Math.max(30, 0.1 * top));
  while (far < p.length - 1 && Math.max(...away.slice(far + 1, far + 4)) > away[far]) far += 1;
  const shaft = p.slice(0, far + 1);
  const end = p[far];
  const reach = dist(p[0], end);
  if (reach > 0.8 * strokeLength(calm(shaft)) && p.slice(far).every((q) => dist(q, end) < Math.max(0.5 * reach, 90))) {
    return { kind: 'arrow', ...bend(shaft), head: true, color };
  }
  return { kind: 'free', points: even(raw, 16), color };
}

/** A short stroke at either end of the arrow just drawn is its head. */
function joinHead(m: Arrow, raw: Point[]): Arrow | null {
  const p = even(raw, 6);
  const b = box(p);
  const size = dist([m.x1, m.y1], [m.x2, m.y2]);
  if (Math.hypot(b.r - b.l, b.b - b.t) > Math.max(0.5 * size, 90) || strokeLength(p) > 0.8 * size + 60) return null;
  const near = (e: Point) => Math.min(...p.map((q) => dist(q, e)));
  const atTip = near([m.x2, m.y2]);
  const atTail = near([m.x1, m.y1]);
  if (Math.min(atTip, atTail) > Math.max(0.12 * size, 60)) return null;
  const o: Arrow = atTail < atTip * 0.6 ? { ...m, x1: m.x2, y1: m.y2, x2: m.x1, y2: m.y1 } : { ...m };
  const a = Math.atan2(o.y2 - o.cy, o.x2 - o.cx);
  const along = Math.max(...p.map((q) => (q[0] - o.x2) * Math.cos(a) + (q[1] - o.y2) * Math.sin(a)));
  const go = Math.max(0, Math.min(along, 90));
  o.cx += (Math.cos(a) * go) / 2;
  o.cy += (Math.sin(a) * go) / 2;
  o.x2 += Math.cos(a) * go;
  o.y2 += Math.sin(a) * go;
  return { ...o, head: true };
}

/** The marks with this stroke added. `soon`: it followed the last one within HEAD_JOIN_MS. */
export function addStroke(marks: Mark[], raw: Point[], tool: Tool, color: string, soon: boolean): Mark[] {
  const a = raw[0];
  const z = raw[raw.length - 1];
  if (tool === 'ring') {
    const r = Math.max(MIN_RING, dist(a, z));
    return [...marks, { kind: 'ring', x: a[0], y: a[1], rx: r, ry: r, color }];
  }
  if (tool === 'arrow') {
    return [...marks, { kind: 'arrow', x1: a[0], y1: a[1], cx: (a[0] + z[0]) / 2, cy: (a[1] + z[1]) / 2, x2: z[0], y2: z[1], head: true, color }];
  }
  if (tool === 'free') return [...marks, { kind: 'free', points: even(raw, 16), color }];
  const m = readStroke(raw, color);
  const last = marks[marks.length - 1];
  if (soon && m.kind !== 'ring' && last?.kind === 'arrow') {
    const joined = joinHead(last, raw);
    if (joined) return [...marks.slice(0, -1), joined];
  }
  return [...marks, m];
}

/** The mark moved by a drag of its whole. */
export function moved(m: Mark, dx: number, dy: number): Mark {
  if (m.kind === 'ring') return { ...m, x: m.x + dx, y: m.y + dy };
  if (m.kind === 'free') return { ...m, points: m.points.map((p): Point => [p[0] + dx, p[1] + dy]) };
  return { ...m, x1: m.x1 + dx, y1: m.y1 + dy, cx: m.cx + dx, cy: m.cy + dy, x2: m.x2 + dx, y2: m.y2 + dy };
}

export type Grip = 'width' | 'height' | 'tail' | 'tip' | 'bend';

/** The points of a chosen mark that a drag changes. */
export function grips(m: Mark): { grip: Grip; at: Point }[] {
  if (m.kind === 'ring') return [{ grip: 'width', at: [m.x + m.rx, m.y] }, { grip: 'height', at: [m.x, m.y + m.ry] }];
  if (m.kind === 'free') return [];
  return [
    { grip: 'tail', at: [m.x1, m.y1] },
    { grip: 'tip', at: [m.x2, m.y2] },
    { grip: 'bend', at: [(m.x1 + 2 * m.cx + m.x2) / 4, (m.y1 + 2 * m.cy + m.y2) / 4] },
  ];
}

/** The mark with one grip dragged by (dx, dy). */
export function pulled(m: Mark, grip: Grip, dx: number, dy: number): Mark {
  if (m.kind === 'ring') {
    return grip === 'width' ? { ...m, rx: Math.max(MIN_RING, Math.abs(m.rx + dx)) } : { ...m, ry: Math.max(MIN_RING, Math.abs(m.ry + dy)) };
  }
  if (m.kind === 'free') return m;
  if (grip === 'bend') return { ...m, cx: m.cx + 2 * dx, cy: m.cy + 2 * dy };
  const half = { cx: m.cx + dx / 2, cy: m.cy + dy / 2 };
  return grip === 'tail' ? { ...m, ...half, x1: m.x1 + dx, y1: m.y1 + dy } : { ...m, ...half, x2: m.x2 + dx, y2: m.y2 + dy };
}

/** Points along the mark's line, for finding the mark under a press. */
function along(m: Mark): Point[] {
  if (m.kind === 'free') return m.points;
  return Array.from({ length: 41 }, (_, i): Point => {
    const t = i / 40;
    if (m.kind === 'ring') return [m.x + m.rx * Math.cos(t * 2 * Math.PI), m.y + m.ry * Math.sin(t * 2 * Math.PI)];
    const u = 1 - t;
    return [u * u * m.x1 + 2 * u * t * m.cx + t * t * m.x2, u * u * m.y1 + 2 * u * t * m.cy + t * t * m.y2];
  });
}

/** Which mark is under `q`, or -1. Inside a ring counts, but a line nearby wins. */
export function markAt(marks: Mark[], q: Point, reach: number): number {
  let best = -1;
  let nearest = reach;
  marks.forEach((m, i) => {
    let d = Math.min(...along(m).map((p) => dist(p, q)));
    if (m.kind === 'ring' && Math.hypot((q[0] - m.x) / m.rx, (q[1] - m.y) / m.ry) < 1) d = Math.min(d, reach / 2);
    if (d < nearest) {
      nearest = d;
      best = i;
    }
  });
  return best;
}

/** One line of a mark: an SVG path with a stroke, or a filled shape when `fill` is set. */
export interface Line { d: string; color: string; width: number; fill?: boolean; round?: boolean }

const EDGE = '#08140a99';
const n1 = (n: number) => Math.round(n * 10) / 10;

function freePath(p: Point[]): string {
  const at = (q: Point) => `${n1(q[0])} ${n1(q[1])}`;
  if (p.length < 3) return `M${p.map(at).join('L')}`;
  let d = `M${at(p[0])}`;
  for (let i = 1; i < p.length - 1; i += 1) d += `Q${at(p[i])} ${at([(p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2])}`;
  return `${d}L${at(p[p.length - 1])}`;
}

/** The mark as lines, first to last. A dark edge keeps it readable on any picture. */
export function markLines(m: Mark): Line[] {
  const edged = (d: string, width: number, edge: number, round = false): Line[] => [
    { d, color: EDGE, width: width + edge, round },
    { d, color: m.color, width, round },
  ];
  if (m.kind === 'ring') {
    const arc = `A${n1(m.rx)} ${n1(m.ry)} 0 1 1`;
    return edged(`M${n1(m.x)} ${n1(m.y - m.ry)}${arc} ${n1(m.x)} ${n1(m.y + m.ry)}${arc} ${n1(m.x)} ${n1(m.y - m.ry)}Z`, 10, 5);
  }
  if (m.kind === 'free') return edged(freePath(m.points), 11, 5, true);
  const a = Math.atan2(m.y2 - m.cy, m.x2 - m.cx);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const back = m.head ? 36 : 0;
  const shaft = edged(`M${n1(m.x1)} ${n1(m.y1)}Q${n1(m.cx)} ${n1(m.cy)} ${n1(m.x2 - cos * back)} ${n1(m.y2 - sin * back)}`, 15, 6);
  if (!m.head) return shaft;
  const corner = (x: number, y: number) => `${n1(m.x2 + x * cos - y * sin)} ${n1(m.y2 + x * sin + y * cos)}`;
  const d = `M${corner(-52, -29)}L${corner(8, 0)}L${corner(-52, 29)}Z`;
  return [...shaft, { d, color: EDGE, width: 4 }, { d, color: m.color, width: 0, fill: true }];
}

/** Draw the marks on a canvas `scale` times as large as the 1920 picture. */
export function paintMarks(ctx: CanvasRenderingContext2D, marks: Mark[], scale: number): void {
  ctx.save();
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  for (const line of marks.flatMap(markLines)) {
    const path = new Path2D(line.d);
    if (line.fill) {
      ctx.fillStyle = line.color;
      ctx.fill(path);
    } else {
      ctx.lineCap = line.round ? 'round' : 'butt';
      ctx.strokeStyle = line.color;
      ctx.lineWidth = line.width;
      ctx.stroke(path);
    }
  }
  ctx.restore();
}
