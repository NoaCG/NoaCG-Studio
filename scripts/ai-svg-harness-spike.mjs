// SPIKE: make a prepared model-made SVG behave like a broadcast graphic, then check it.
//
// Not product code and not called by anything; it only calls what the studio already ships.
//
//   node scripts/ai-svg-harness-spike.mjs prepared.svg out-dir [--base http://localhost:5174]
//
// 1. Fit: where the studio's own rule finds a lower-third panel, the empty stretch is taken out of
//    the drawing, down to a short value, and the import's growth rule (with its cut line) widens
//    it again with the text. So the panel hugs a short value and grows to the safe margin before
//    any type shrinks. Everything else keeps the box it was drawn with.
// 2. Check: short, normal, long and very long values are played in the exported file and measured
//    in pixels. Weak text colour is corrected; a value that would get too small becomes a stated
//    limit in the field's name; the rest is refused with a reason.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { chromium } from 'playwright';

const [input, outDir, ...rest] = process.argv.slice(2);
const base = rest.includes('--base') ? rest[rest.indexOf('--base') + 1] : 'http://localhost:5174';
const name = basename(input, '.svg');
mkdirSync(outDir, { recursive: true });

/** The share of the artwork's width the runtime repeats at a cut line (svgGrowth.js svgCutApply). */
const STRIP = 0.04;

/** In the page: take the empty stretch out of a prepared drawing. Every change is one map of x,
 *  so slants, curves, pictures and type keep their shape; only level edges get shorter. */
function hug({ markup, panelMarker, marker, strip }) {
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:0;top:0;width:1920px;visibility:hidden';
  host.innerHTML = markup;
  document.body.append(host);
  try {
    const svg = host.querySelector('svg');
    const frame = svg.getBoundingClientRect();
    const k = 1920 / frame.width;
    const boxOf = (el) => { const r = el.getBoundingClientRect(); return { l: (r.left - frame.left) * k, r: (r.right - frame.left) * k, t: (r.top - frame.top) * k, b: (r.bottom - frame.top) * k }; };
    const panel = svg.querySelector(`[${marker}="${panelMarker}"]`);
    const pb = boxOf(panel);
    if (svg.querySelector('clipPath, mask, pattern')) return { why: 'it is drawn with masks' };
    const centred = Math.abs(pb.l - (1920 - pb.r)) <= 1920 * 0.05;
    if (!centred && pb.l > 1920 - pb.r) return { why: 'it stands against the right side, and a cut only widens rightwards' };
    const texts = [...svg.querySelectorAll('text')].filter((t) => !/^static:/.test(t.getAttribute('data-name') ?? t.id));
    const inside = texts.filter((t) => { const b = boxOf(t); return b.l >= pb.l && b.l < pb.r && (b.t + b.b) / 2 > pb.t && (b.t + b.b) / 2 < pb.b; });
    if (inside.some((t) => getComputedStyle(t).textAnchor !== 'start')) return { why: 'its text is centred in the panel' };

    // Every shape as points in the drawing's own 1920 frame, or null for one kept whole.
    const shapes = [...svg.querySelectorAll('rect, line, polygon, polyline, path, circle, ellipse, image, use, text')].filter((e) => !e.closest('defs'));
    const items = shapes.map((el) => {
      const m = el.getScreenCTM();
      const straight = Math.abs(m.b) < 1e-6 && Math.abs(m.c) < 1e-6 && m.a > 0;
      const X = (x) => (m.a * x + m.e - frame.left) * k;
      const inv = (x) => (x / k + frame.left - m.e) / m.a;
      const num = (a) => parseFloat(el.getAttribute(a)) || 0;
      const tag = el.localName;
      if (straight && tag === 'text') return { el, text: true, at: X(num('x')), put: (f) => el.setAttribute('x', inv(f(X(num('x')))).toFixed(2)) };
      if (straight && tag === 'rect') {
        const [a, b, rx] = [X(num('x')), X(num('x') + num('width')), Math.abs(X(num('rx') || num('ry')) - X(0))];
        return { el, solid: [[a, a + rx], [b - rx, b]], put: (f) => { el.setAttribute('x', inv(f(a)).toFixed(2)); el.setAttribute('width', (inv(f(b)) - inv(f(a))).toFixed(2)); } };
      }
      if (straight && tag === 'line') {
        const [a, b] = [X(num('x1')), X(num('x2'))];
        return { el, solid: Math.abs(num('y1') - num('y2')) > 0.5 ? [[a, b]] : [[a, a], [b, b]], put: (f) => { el.setAttribute('x1', inv(f(a)).toFixed(2)); el.setAttribute('x2', inv(f(b)).toFixed(2)); } };
      }
      const pts = straight && (tag === 'polygon' || tag === 'polyline')
        ? (el.getAttribute('points').match(/-?[\d.]+(?:e-?\d+)?/gi) ?? []).map(Number)
        : null;
      if (pts) {
        const solid = [];
        for (let i = 0; i < pts.length; i += 2) {
          const j = (i + 2) % pts.length;
          solid.push([X(pts[i]), X(pts[i])]);
          if (Math.abs(pts[i + 1] - pts[j + 1]) > 0.5 && (j || tag === 'polygon')) solid.push([X(pts[i]), X(pts[j])]);
        }
        return { el, solid, put: (f) => el.setAttribute('points', pts.map((v, i) => (i % 2 ? v : inv(f(X(v))).toFixed(2))).join(' ')) };
      }
      const b = boxOf(el);
      return { el, solid: [[b.l, b.r]], whole: true, put: (f) => {
        const d = f((b.l + b.r) / 2) - (b.l + b.r) / 2;
        if (!d) return;
        const pm = el.parentNode.getScreenCTM();
        el.setAttribute('transform', `translate(${(d / k / pm.a).toFixed(2)} 0) ${el.getAttribute('transform') ?? ''}`.trim());
      } };
    });

    // The empty stretches right of where the text starts: no corner, slant, curve or picture in them.
    const from = Math.max(...inside.map((t) => boxOf(t).l));
    const solids = items.filter((i) => !i.text).flatMap((i) => i.solid).map(([a, b]) => [Math.min(a, b) - 3, Math.max(a, b) + 3]);
    for (const t of svg.querySelectorAll('text')) if (!inside.includes(t)) { const b = boxOf(t); solids.push([b.l - 3, b.r + 3]); }
    solids.sort((a, b) => a[0] - b[0]);
    const gaps = [];
    let at = from;
    for (const [a, b] of [...solids, [pb.r, pb.r]]) {
      if (a > at && at < pb.r) gaps.push([at, Math.min(a, pb.r)]);
      at = Math.max(at, b);
    }
    const need = strip * 1920 + 4;
    const wide = pb.r - pb.l;
    const plates = items.filter((i) => !i.text && !i.whole && i.el.localName !== 'line' && i.el.localName !== 'polyline').map((i) => ({ ...boxOf(i.el), item: i }));
    const area = (p) => (p.r - p.l) * (p.b - p.t);
    // The word's own plate: one the brief named after it, else the panel. A sheen is neither.
    const plateOf = (t) => {
      const b = boxOf(t);
      const mid = (b.t + b.b) / 2;
      return plates.filter((p) => / box$/.test(p.item.el.id || p.item.el.getAttribute('data-name') || '') && p.l <= b.l && p.r > b.l && p.t < mid && p.b > mid).sort((p, q) => area(p) - area(q))[0]
        ?? plates.find((p) => p.item.el === panel);
    };
    // Where each word must stop: its plate's end (the near end of a slant), or an ornament on its rows.
    const lines = inside.map((t) => {
      const b = boxOf(t);
      const plate = plateOf(t);
      const end = Math.min(...plate.item.solid.filter(([x, y]) => Math.max(x, y) > plate.r - 1).flat());
      const inWay = items.filter((i) => !i.text && i !== plate.item).map((i) => boxOf(i.el))
        .filter((o) => o.l > b.l + 4 && o.r - o.l < wide * 0.2 && o.t < b.b - 6 && o.b > b.t + 6 && o.l < end).map((o) => o.l - 8);
      const size = parseFloat(getComputedStyle(t).fontSize) * Math.hypot(t.getScreenCTM().a, t.getScreenCTM().b) * k;
      const pad = Math.min(b.l - plate.l, size * 0.6);
      return { t, b, plate, size, pad, end: Math.min(end, ...inWay) };
    });
    // A plate that ends well before the panel is a chip of its own: it grows with its own word.
    const chips = [...new Set(lines.filter((l) => l.plate.item.el !== panel && l.plate.r - l.plate.l < wide * 0.7).map((l) => l.plate))];
    // Widen the rest after the chips and before anything the words would meet, where the fewest short
    // ornaments are crossed: the runtime repeats a strip there, and a short ribbon repeats visibly.
    const crossed = (g) => items.filter((i) => !i.text && !i.whole).filter((i) => { const b = boxOf(i.el); return b.l < g[0] && b.r > g[1] && b.r - b.l < wide * 0.8; }).length;
    const lo = Math.max(from, ...chips.map((c) => c.r)), hi = Math.min(...lines.filter((l) => !chips.includes(l.plate)).map((l) => l.end));
    const cutGap = gaps.filter((g) => g[1] - g[0] >= 8 && g[0] >= lo - 1 && g[1] <= hi + 12).sort((a, b) => crossed(a) - crossed(b) || (b[1] - b[0]) - (a[1] - a[0]))[0];
    if (!cutGap) return { why: 'no clear stretch to widen it at' };
    // How much may go: until the tightest line has room for a short value.
    const spare = Math.min(...lines.map((l) => l.end - l.pad - l.b.l - 3 * l.size));
    let left = Math.max(0, spare);
    const taken = [];
    for (const g of [...gaps].reverse()) {
      const most = g[1] - g[0] - (g === cutGap ? need : 0);
      if (most < 0 && g === cutGap) { taken.push([g[1], most]); continue; }
      const d = Math.min(left, Math.max(0, most));
      if (d > 0) { taken.push([g[0], d]); left -= d; }
    }
    const map = (x) => taken.reduce((v, [a, d]) => v - (d < 0 ? (x >= a ? d : 0) : Math.min(d, Math.max(0, x - a))), x);
    const total = taken.reduce((s, t) => s + t[1], 0);
    // A centred composition stays centred.
    const f = (x) => map(x) + (centred ? total / 2 : 0);
    for (const l of lines) l.box = [f(l.b.l) - l.pad, f(l.end)];
    // A chip starts at a short value too; its own rule widens it again.
    for (const c of chips) {
      const l = lines.find((x) => x.plate === c);
      const d = Math.max(0, l.end - l.pad - l.b.l - 4.5 * l.size), mid = (c.l + c.r) / 2;
      const was = c.item.put;
      c.item.put = (g) => was((x) => g(x) - (x > mid ? Math.min(d, x - mid) : 0));
    }
    const across = items.filter((i) => !i.text && i.el !== panel && boxOf(i.el).l < cutGap[0] && boxOf(i.el).r > cutGap[1]);
    for (const i of items) i.put(f);
    // The runtime fills the gap with copies of the strip left of the cut line. A colour blend is laid
    // level there and held flat across that strip, so the copies meet without a seam.
    const cutAt = f(cutGap[1]) - 1;
    for (const i of across) for (const a of ['fill', 'stroke']) {
      const id = /url\(["']?#([^"')]+)/.exec(i.el.getAttribute(a) ?? '')?.[1];
      const blend = id && svg.querySelector(`linearGradient[id="${id}"]`);
      const pos = (n, d) => { const v = blend.getAttribute(n) ?? d; return /%/.test(v) ? parseFloat(v) / 100 : parseFloat(v); };
      if (!blend || blend.getAttribute('gradientUnits') === 'userSpaceOnUse' || blend.hasAttribute('gradientTransform')) continue;
      const [x1, x2] = [pos('x1', '0%'), pos('x2', '100%')];
      if (Math.abs(x2 - x1) < 0.05) continue;
      const b = boxOf(i.el);
      const share = (x) => Math.min(1, Math.max(0, ((x - b.l) / (b.r - b.l) - x1) / (x2 - x1)));
      const [p, q] = [share(cutAt - need), share(cutAt + 2)].sort((m, n) => m - n), mid = (p + q) / 2;
      const flat = blend.cloneNode(true);
      flat.id = `${id}-flat-${items.indexOf(i)}`;
      flat.setAttribute('y1', '0%'); flat.setAttribute('y2', '0%');
      const stops = [...flat.querySelectorAll('stop')].map((e) => ({ e, o: /%/.test(e.getAttribute('offset')) ? parseFloat(e.getAttribute('offset')) / 100 : parseFloat(e.getAttribute('offset')) || 0 }));
      const css = (e) => { const c = getComputedStyle(e), v = c.stopColor.match(/[\d.]+/g).map(Number); return [v[0], v[1], v[2], (v[3] ?? 1) * parseFloat(c.stopOpacity)]; };
      const src = [...blend.querySelectorAll('stop')].map(css);
      const j = stops.findIndex((s) => s.o >= mid), hi = j < 0 ? stops.length - 1 : j, lo = Math.max(0, hi - 1);
      const w = stops[hi].o === stops[lo].o ? 0 : Math.min(1, (mid - stops[lo].o) / (stops[hi].o - stops[lo].o));
      const c = src[lo].map((v, n) => v + (src[hi][n] - v) * w);
      for (const s of stops) s.e.setAttribute('offset', String(+(s.o <= mid ? (mid ? (s.o / mid) * p : 0) : q + ((s.o - mid) / (1 - mid)) * (1 - q)).toFixed(4)));
      const after = stops.find((s) => s.o > mid)?.e ?? null;
      for (const o of [p, q]) {
        const e = document.createElementNS(svg.namespaceURI, 'stop');
        e.setAttribute('offset', o.toFixed(4)); e.setAttribute('stop-color', `rgb(${c.slice(0, 3).map(Math.round).join(',')})`); e.setAttribute('stop-opacity', c[3].toFixed(3));
        flat.insertBefore(e, after);
      }
      blend.after(flat);
      i.el.setAttribute(a, `url(#${flat.id})`);
    }
    // The room of a word that shares the panel, as an unpainted plate the runtime measures it in:
    // it ends at the slant or the ornament, and keeps the word's own small margin, not the portrait's.
    for (const l of lines) {
      if (chips.includes(l.plate)) continue;
      const room = document.createElementNS(svg.namespaceURI, 'rect');
      for (const [a, v] of Object.entries({ x: l.box[0], y: l.b.t - 1, width: l.box[1] - l.box[0], height: l.b.b - l.b.t + 2, 'fill-opacity': 0, 'data-room': 1 })) room.setAttribute(a, String(+(+v).toFixed(2)));
      svg.append(room);
    }
    return { markup: svg.outerHTML, cut: (f(cutGap[1]) - 1) / 1920, removed: Math.round(total), centred, chips: chips.map((c) => c.item.el.getAttribute(marker)).filter(Boolean) };
  } finally {
    host.remove();
  }
}

/** In the page: for a graphic that keeps its box, the room each word really has. An unpainted plate
 *  from the word to whatever is drawn beside it on its rows, never past its own plate, so the fit
 *  neither runs into a neighbour nor gives up because of a small ornament. */
function rooms({ markup, marker, ids }) {
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:0;top:0;width:1920px;visibility:hidden';
  host.innerHTML = markup;
  document.body.append(host);
  try {
    const svg = host.querySelector('svg');
    const frame = svg.getBoundingClientRect(), k = 1920 / frame.width;
    const boxOf = (el) => { const r = el.getBoundingClientRect(); return { l: (r.left - frame.left) * k, r: (r.right - frame.left) * k, t: (r.top - frame.top) * k, b: (r.bottom - frame.top) * k }; };
    // Where a shape's side really is on some rows: a slant is read at its near end.
    const sides = (el, t, b) => {
      const box = boxOf(el);
      if (el.localName !== 'polygon') return box;
      const m = el.getScreenCTM(), n = (el.getAttribute('points').match(/-?[\d.]+/g) ?? []).map(Number);
      const pts = [];
      for (let i = 0; i < n.length; i += 2) pts.push([(m.a * n[i] + m.c * n[i + 1] + m.e - frame.left) * k, (m.b * n[i] + m.d * n[i + 1] + m.f - frame.top) * k]);
      const at = (y) => { const xs = []; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; if ((p[1] <= y) !== (q[1] <= y)) xs.push(p[0] + ((y - p[1]) / (q[1] - p[1])) * (q[0] - p[0])); }); return xs; };
      const xs = [t, (t + b) / 2, b].map(at).filter((x) => x.length);
      if (!xs.length) return box;
      const ls = xs.map((x) => Math.min(...x)), rs = xs.map((x) => Math.max(...x));
      return { ...box, l: Math.min(...ls), r: Math.max(...rs), inL: Math.max(...ls), inR: Math.min(...rs) };
    };
    const drawn = [...svg.querySelectorAll('rect, polygon, path, circle, ellipse, image, text')].filter((e) => !e.closest('defs'));
    const out = [];
    for (const id of ids) {
      const el = svg.querySelector(`[${marker}="${id}"]`);
      if (!el || el.localName !== 'text') continue;
      const size = parseFloat(getComputedStyle(el).fontSize) * Math.hypot(el.getScreenCTM().a, el.getScreenCTM().b) * k;
      const w = boxOf(el), mid = (w.t + w.b) / 2, cx = (w.l + w.r) / 2;
      // A figure is given its whole box, as the fit does; words keep a margin.
      const figure = /^[\d.,:%\s-]+$/.test(el.textContent);
      const [t, b] = [mid - size * 0.35, mid + size * 0.35];
      let lo = 1920 * 0.04, hi = 1920 * 0.96, rows = null;
      for (const o of drawn) {
        if (o === el) continue;
        const q = sides(o, t, b);
        if (q.b < t + 2 || q.t > b - 2 || q.r - q.l < 1) continue;
        const gap = size * (figure ? 0.06 : 0.25);
        if (q.l < cx && q.r > cx) { if (o.localName !== 'text' && q.t <= t && q.b >= b && (q.inL ?? q.l) <= w.l + 2 && (q.inR ?? q.r) >= w.r - 2) { if (q.b - q.t < size * 2.2 && (!rows || q.b - q.t < rows.b - rows.t)) rows = q; lo = Math.max(lo, (q.inL ?? q.l) + gap); hi = Math.min(hi, (q.inR ?? q.r) - gap); } }
        else if (q.l >= cx) hi = Math.min(hi, q.l - gap);
        else lo = Math.max(lo, q.r + gap);
      }
      // The gap the designer drew is good enough, unless the word nearly touches its neighbour.
      if (lo > w.l && lo - size * 0.17 <= w.l) lo = w.l;
      if (hi < w.r && hi + size * 0.17 >= w.r) hi = w.r;
      const anchor = getComputedStyle(el).textAnchor;
      // The margins the fit keeps inside a box: the line's own on one side, half its type when centred.
      const pad = size * 0.1;
      const keep = figure ? 0 : size / 2;
      const half = Math.min(cx - lo, hi - cx);
      const [l, r] = anchor === 'middle' ? [cx - half - keep, cx + half + keep] : anchor === 'end' ? [lo - pad, w.r + pad] : [w.l - pad, hi + pad];
      if (r - l > size * 0.6) out.push({ x: l, y: rows?.t ?? w.t - 1, width: r - l, height: rows ? rows.b - rows.t : w.b - w.t + 2, 'fill-opacity': 0, 'data-room': 1, id });
    }
    // The room is measured now, so what is drawn near a word is painted by reference: the fit reads
    // drawn shapes as neighbours, and would count the same ornament a second time.
    const defs = svg.querySelector('defs') ?? svg.insertBefore(document.createElementNS(svg.namespaceURI, 'defs'), svg.firstChild);
    drawn.filter((o) => !['text', 'image'].includes(o.localName)).forEach((o, n) => {
      const q = boxOf(o);
      if (!out.some((a) => q.l < a.x + a.width && q.r > a.x && q.t < a.y + a.height && q.b > a.y)) return;
      if (!o.id) o.id = `drawn-${n}`;
      const use = document.createElementNS(svg.namespaceURI, 'use');
      use.setAttribute('href', `#${o.id}`);
      o.replaceWith(use);
      defs.append(o);
    });
    for (const a of out) {
      const rect = document.createElementNS(svg.namespaceURI, 'rect');
      for (const [n, v] of Object.entries(a)) if (n !== 'id') rect.setAttribute(n, String(+(+v).toFixed(2)));
      rect.setAttribute(marker, `room-${a.id}`);
      svg.append(rect);
    }
    return { markup: svg.outerHTML, held: out.map((a) => a.id) };
  } finally {
    host.remove();
  }
}

/** In the page: build the graphic from the studio's own import, with the harness's answers added. */
async function build({ source, title, ink, limits, strip, fit }) {
  const [{ importSvgMarkup, SVG_CANDIDATE_ATTR }, { svgDefaultImport }, { proposeBannerGrowth }, { IMPORTED_SVG }, { composeCasparHtml }, { stressData }, { validate }, { replaceDefinitionInHtml }] = await Promise.all([
    import('/src/assets/svgImport.ts'), import('/src/components/wizard/import/svgDefault.ts'), import('/src/components/wizard/import/stageMeasure.ts'),
    import('/src/templates/importedDesign/svg.ts'), import('/src/export/targets/casparcg.ts'), import('/src/validation/stressValues.ts'), import('/src/bridge/bridgeApi.ts'),
    import('/src/model/spxDefinition.ts'),
  ]);
  const imported = importSvgMarkup(source);
  const { design } = await svgDefaultImport(imported, { width: 1920, height: 1080 }, { fill: true });
  let fitted = { why: 'no lower-third panel found' };
  const samples = design.fields.map((f) => f.sample);
  if (fit) {
    const stage = document.createElement('div');
    stage.style.cssText = 'position:absolute;left:0;top:0;width:1920px';
    stage.innerHTML = design.markup;
    document.body.append(stage);
    await document.fonts.ready;
    const panelMarker = proposeBannerGrowth(stage, imported, design.fields.map((f) => f.candidateId));
    stage.remove();
    if (panelMarker) {
      const hugged = window.__hug({ markup: design.markup, panelMarker, marker: SVG_CANDIDATE_ATTR, strip });
      fitted = hugged;
      if (hugged.markup) {
        design.markup = hugged.markup;
        // A chip's row names a follower that does not exist, so nothing but the chip moves with it.
        design.growth = [...hugged.chips.map((candidateId) => ({ candidateId, axis: 'x', cap: 0.04, followers: [{ candidateId: 'none', mode: 'move' }] })), { candidateId: panelMarker, axis: 'x', cut: hugged.cut }];
      }
      delete fitted.markup;
    }
    if (!design.growth) {
      const held = window.__rooms({ markup: design.markup, marker: SVG_CANDIDATE_ATTR, ids: design.fields.map((f) => f.candidateId) });
      design.markup = held.markup;
      for (const f of design.fields) if (held.held.includes(f.candidateId)) { f.box = `room-${f.candidateId}`; f.oneLine = true; }
    }
    // The drawing's own text is what the runtime takes as the least a line may need, so it is a
    // short one; the sample stays the field's value.
    const doc = new DOMParser().parseFromString(design.markup, 'text/html');
    for (const f of design.fields) {
      f.sample = [...f.sample].slice(0, /^\d/.test(f.sample) ? 1 : 2).join('');
      const t = doc.querySelector(`[${SVG_CANDIDATE_ATTR}="${f.candidateId}"]`);
      if (t) t.textContent = f.sample;
    }
    design.markup = doc.body.innerHTML;
  }
  const template = IMPORTED_SVG.create({ designSvg: design });
  template.name = title;
  template.fields.forEach((f, i) => { if (samples[i] != null) f.value = samples[i]; });
  const first = JSON.stringify(Object.fromEntries(template.fields.map((f, i) => [f.field, samples[i] ?? f.value ?? ''])));
  // The colours the check corrected, and the sample as the value on screen before the first update.
  template.css += Object.entries(ink).map(([id, c]) => `\n#${id}, #${id} tspan { fill: ${c} !important; }  /* corrected: the drawn colour was too weak */`).join('');
  template.js += `\n// The sample values, until the first update.\nwindow.addEventListener('load', function () { update(${JSON.stringify(first)}); });\n`;
  for (const f of template.fields) if (limits[f.field]) f.title = `${f.title} (up to ${limits[f.field]} characters)`;
  // The definition in the file must say the same, or a re-import and SPX offer the short text.
  template.html = replaceDefinitionInHtml(template.html, template.settings, template.fields);
  const verdict = await validate(template, {}).catch((e) => ({ error: e.message }));
  return { html: await composeCasparHtml(template), fitted, fields: template.fields.map((f, i) => ({ id: f.field, title: f.title, value: samples[i] ?? '' })), stress: stressData(template), findings: verdict };
}

/** Values for one field: short, normal, long (the bench's own stress) and very long. */
function values(field, stress) {
  const v = field.value;
  const clock = /^\d+:\d\d$/.test(v), figure = /^\d+$/.test(v);
  if (clock) return ['5:00', v, '108:24', '108:24'];
  if (figure) return ['1', v, '88', stress ?? '188'];
  const title = field.title;
  const short = /name/i.test(title) ? 'Li Wu' : /handle/i.test(title) ? '@li' : /role/i.test(title) ? 'Host' : v.split(/\s+/)[0].slice(0, 6);
  const long = stress ?? `${v} ${v}`;
  const very = /name/i.test(title) ? 'Alexandra Konstantopoulos-Vandermeulen and Maximilian von Hohenberg' : /handle/i.test(title) ? '@alexandra.konstantopoulos.vandermeulen.official' : `${long} ${v}`;
  return [short, v, long, very];
}

/** In the played page: every live line's painted size and box. */
function readLines(ids) {
  const art = document.querySelector('svg');
  return ids.map((id) => {
    const el = document.getElementById(id);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const m = el.getScreenCTM ? el.getScreenCTM() : { a: 1, b: 0 };
    const spans = [...el.querySelectorAll('tspan')];
    const size = Math.min(...[el, ...spans].filter((e) => !spans.length || e !== el).map((e) => parseFloat(getComputedStyle(e).fontSize)));
    // The plate the runtime measured this line in, with the part a cut line slid to the right.
    const plate = typeof svgFitPanelOf === 'object' ? svgFitPanelOf[id] : null; // eslint-disable-line no-undef
    let on = null;
    if (plate?.hasAttribute('data-room')) {
      // The harness's own unpainted room: what the runtime measured there, plus what it grew.
      const room = svgFitRoom[id], k = Math.hypot(m.a, m.b); // eslint-disable-line no-undef
      on = room ? [r.left, r.left + (room.width + (svgFitExtra[id] || 0)) * k + 1] : null; // eslint-disable-line no-undef
    } else if (plate) {
      const p = plate.getBoundingClientRect();
      const slid = plate.parentNode.getAttribute('data-noacg-cut') === 'left' ? plate.parentNode.parentNode.querySelectorAll('[data-noacg-cut="right"]') : [];
      const right = [...slid].filter((g) => g.getAttribute('display') !== 'none' && g.firstElementChild?.getAttribute('href') === `#${plate.id}`).map((g) => g.getBoundingClientRect().right);
      on = [p.left, Math.max(p.right, ...right)];
    }
    return { id, on, plate: plate && `${plate.tagName}#${plate.id}`, box: [r.left, r.top, r.right, r.bottom], size: size * Math.hypot(m.a, m.b), weight: +cs.fontWeight || 400, fill: cs.fill, shown: el.textContent.trim(), art: !!art };
  });
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const studio = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await studio.goto(`${base}/bridge`);
  await studio.evaluate(`window.__hug = ${hug.toString()}; window.__rooms = ${rooms.toString()}`);
  const stage = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const pixels = await browser.newPage();
  const { typeFloorFor, contrastFloor } = await studio.evaluate(async () => {
    const m = await import('/src/model/designRules.ts');
    return { typeFloorFor: m.typeFloorFor('lower-third'), contrastFloor: [[20, 400], [36, 400], [48, 700], [28, 700]].map(([s, w]) => [s, w, m.contrastFloor(s, w, 1920, 1080)]) };
  });
  const floorFor = (size, weight) => studio.evaluate(async ([s, w]) => (await import('/src/model/designRules.ts')).contrastFloor(s, w, 1920, 1080), [size, weight]);
  void contrastFloor;

  /** What stands behind each line: the picture without text, over white and over black video. */
  const measure = async (file, data, onAir = false) => {
    if (!onAir) {
      await stage.goto(`file://${file}`);
      await stage.evaluate(() => document.fonts.ready);
    }
    await stage.evaluate(([d, on]) => { window.update(JSON.stringify(d)); if (!on) window.play(); }, [data, onAir]);
    await stage.waitForTimeout(onAir ? 120 : 1600);
    const lines = (await stage.evaluate(readLines, Object.keys(data))).filter(Boolean);
    const overflow = await stage.evaluate(() => (typeof window.noacgTextOverflow === 'function' ? window.noacgTextOverflow() : []));
    const shot = await stage.screenshot({ omitBackground: true });
    const style = await stage.addStyleTag({ content: 'svg text{visibility:hidden!important}' });
    const bare = await stage.screenshot({ omitBackground: true });
    await style.evaluate((n) => n.remove());
    const seen = await pixels.evaluate(async ({ url, lines }) => {
      const img = new Image(); img.src = url; await img.decode();
      const c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, img.width, img.height).data;
      const lum = (r, gg, b) => { const f = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r) + 0.7152 * f(gg) + 0.0722 * f(b); };
      const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      let ink = [1e9, 1e9, 0, 0];
      for (let y = 0; y < img.height; y += 2) for (let x = 0; x < img.width; x += 2) if (px[(y * img.width + x) * 4 + 3] > 128) ink = [Math.min(ink[0], x), Math.min(ink[1], y), Math.max(ink[2], x), Math.max(ink[3], y)];
      return { ink, lines: lines.map((l) => {
        const col = (l.fill.match(/[\d.]+/g) ?? [255, 255, 255]).map(Number);
        const own = lum(col[0], col[1], col[2]);
        // The band the letters stand in, not the whole line box.
        const h = l.box[3] - l.box[1];
        const [x0, x1, y0, y1] = [Math.max(0, l.box[0]), Math.min(img.width - 1, l.box[2]), Math.max(0, l.box[1] + h * 0.2), Math.min(img.height - 1, l.box[3] - h * 0.22)].map(Math.round);
        const worst = { own: [], white: [], black: [] };
        let bare = 0, n = 0;
        for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
          const i = (y * img.width + x) * 4, a = px[i + 3] / 255;
          n++; if (a < 0.5) bare++;
          for (const v of [0, 255]) {
            const b = lum(px[i] * a + v * (1 - a), px[i + 1] * a + v * (1 - a), px[i + 2] * a + v * (1 - a));
            worst.own.push(ratio(own, b)); worst.white.push(ratio(1, b)); worst.black.push(ratio(lum(16, 18, 24), b));
          }
        }
        const low = (a) => a.sort((p, q) => p - q)[Math.floor(a.length * 0.03)] ?? 21;
        return { contrast: low(worst.own), white: low(worst.white), dark: low(worst.black), bare: n ? bare / n : 0 };
      }) };
    }, { url: `data:image/png;base64,${bare.toString('base64')}`, lines });
    return { lines: lines.map((l, i) => ({ ...l, ...seen.lines[i] })), ink: seen.ink, overflow, shot };
  };

  /** The faults in one measured pose, as sentences a person can act on. */
  const faults = async (m, title) => {
    const out = [];
    for (const l of m.lines) {
      if (!l.shown) continue;
      const t = title[l.id];
      if (l.size < typeFloorFor - 0.5) out.push({ kind: 'size', id: l.id, say: `${t} shrinks to ${Math.round(l.size)} px; the smallest readable size is ${typeFloorFor}` });
      if (l.on && (l.box[2] > l.on[1] + 1 || l.box[0] < l.on[0] - l.size / 2)) out.push({ kind: 'overflow', id: l.id, say: `${t} runs past the end of its plate` });
      else if (l.bare > 0.02) out.push({ kind: 'overflow', id: l.id, say: `${t} runs off its panel` });
      else {
        const floor = await floorFor(l.size, l.weight);
        if (l.contrast < floor) out.push({ kind: 'contrast', id: l.id, say: `${t} has contrast ${l.contrast.toFixed(1)}; it needs ${floor}`, white: l.white, dark: l.dark, floor });
      }
      if (l.box[0] < 1920 * 0.04 - 2 || l.box[2] > 1920 * 0.96 + 2 || l.box[1] < 1080 * 0.04 - 2 || l.box[3] > 1080 * 0.96 + 2) out.push({ kind: 'safe', id: l.id, say: `${t} leaves the safe area` });
      for (const o of m.lines) {
        if (o.id <= l.id || !o.shown) continue;
        const w = Math.min(l.box[2], o.box[2]) - Math.max(l.box[0], o.box[0]);
        const h = Math.min(l.box[3], o.box[3]) - Math.max(l.box[1], o.box[1]);
        if (w > 4 && h > Math.min(l.box[3] - l.box[1], o.box[3] - o.box[1]) * 0.35) out.push({ kind: 'overlap', id: l.id, say: `${t} overlaps ${title[o.id]}` });
      }
    }
    for (const id of m.overflow) if (!out.some((f) => f.id === (id.id ?? id))) out.push({ kind: 'overflow', id: id.id ?? id, say: `${title[id.id ?? id] ?? id} does not fit` });
    return out;
  };

  const source = readFileSync(input, 'utf8');
  const file = join(outDir, `${name}.html`);
  const ink = {}, limits = {}, corrected = [], refuse = [];
  const make = async () => { const b = await studio.evaluate(build, { source, title: name, ink, limits, strip: STRIP, fit: !rest.includes('--no-fit') }); writeFileSync(file, b.html); return b; };
  let b = await make();
  const title = Object.fromEntries(b.fields.map((f) => [f.id, f.title]));
  const set = Object.fromEntries(b.fields.map((f) => [f.id, values(f, b.stress[f.id])]));
  const pose = (i) => Object.fromEntries(b.fields.map((f) => [f.id, set[f.id][i]]));

  // As drawn. A weak colour is repaired once; anything else wrong with the sample itself refuses it.
  let normal = await measure(file, pose(1));
  let bad = await faults(normal, title);
  for (const f of bad.filter((x) => x.kind === 'contrast')) {
    const to = f.white >= f.dark ? '#ffffff' : '#101218';
    if (Math.max(f.white, f.dark) >= f.floor) { ink[f.id] = to; corrected.push(`${f.say}: colour changed to ${to}`); }
  }
  if (Object.keys(ink).length) { b = await make(); normal = await measure(file, pose(1)); bad = await faults(normal, title); }
  refuse.push(...bad.map((f) => `as drawn: ${f.say}`));

  // One field at a time, so a fault names the field that caused it. A too-long value gets a limit.
  if (!refuse.length) for (const f of b.fields) {
    const with1 = (v) => ({ ...pose(1), [f.id]: v });
    const ok = async (v) => (await faults(await measure(file, with1(v), true), title)).filter((x) => x.kind !== 'contrast');
    const very = set[f.id][3];
    const wrong = await ok(very);
    if (!wrong.length) continue;
    let lo = 0, hi = very.length;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if ((await ok(very.slice(0, mid).trim())).length) hi = mid; else lo = mid; }
    if (lo < Math.max(1, set[f.id][1].length)) refuse.push(`${wrong[0].say}, even at the length it was drawn with`);
    else { limits[f.id] = lo; corrected.push(`${f.title}: when very long, ${wrong[0].say}. The field now says "up to ${lo} characters"`); }
  }
  if (Object.keys(limits).length) b = await make();
  const cut = (id, v) => (limits[id] && v.length > limits[id] ? v.slice(0, limits[id]).trim() : v);
  const poses = {};
  for (const [i, n] of ['short', 'normal', 'long', 'very-long'].entries()) {
    const data = Object.fromEntries(Object.entries(pose(i)).map(([id, v]) => [id, cut(id, v)]));
    const m = await measure(file, data);
    writeFileSync(join(outDir, `${name}-${n}.png`), m.shot);
    const f = await faults(m, title);
    refuse.push(...f.map((x) => `${n}: ${x.say}`));
    poses[n] = { width: Math.round(m.ink[2] - m.ink[0]), spare: Object.fromEntries(m.lines.filter((l) => l.on).map((l) => [title[l.id], Math.round(l.on[1] - l.box[2])])), sizes: Object.fromEntries(m.lines.map((l) => [title[l.id], Math.round(l.size)])), contrast: Object.fromEntries(m.lines.map((l) => [title[l.id], +l.contrast.toFixed(1)])) };
  }
  const report = { name, verdict: refuse.length ? 'refused' : corrected.length ? 'passed after corrections' : 'passed', refuse: [...new Set(refuse)], corrected, fit: b.fitted, poses, studio: (b.findings.findings ?? b.findings.issues ?? []).filter?.((x) => x.severity === 'error').map((x) => x.message ?? x.rule) ?? b.findings.error };
  writeFileSync(join(outDir, `${name}.json`), JSON.stringify(report, null, 1));
  console.log(JSON.stringify(report));
  process.exitCode = refuse.length ? 1 : 0;
} finally {
  await browser.close();
}
