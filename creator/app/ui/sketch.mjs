// What is drawn on the canvas while an agent works: a pencil draft, building blocks or a wall of lights. It is
// decoration, and must never look like the graphic itself or like progress that nobody measured.
// Everything is in the units of a 1920 x 1080 picture. The window (building.mjs) tells it what the agent does.
const W = 1920, H = 1080, TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, p) => a + (b - a) * p;
const inOut = (p) => (p < .5 ? 4 * p * p * p : 1 - ((-2 * p + 2) ** 3) / 2);
const out = (p) => 1 - ((1 - p) ** 3);
const back = (p) => 1 + 2.2 * ((p - 1) ** 3) + 1.2 * ((p - 1) ** 2);
/** The same number for the same words. */
export const seedOf = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619); return h >>> 0; };
const random = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const COLORS = [['#ff7a59', '#ffd0a6'], ['#36c5b0', '#b9f0d8'], ['#f6a623', '#ffe3a1'], ['#5aa9ff', '#c4e0ff'], ['#e86bb4', '#ffc9e6'], ['#a5cf4c', '#e6f3b8'], ['#a98bff', '#dccfff']];

// ── What a request looks like, roughly. `k` box, text, dot or rule; `c` 0 plain, 1 color, 2 second color ──
const box = (x, y, w, h, c = 0) => ({ k: 'box', x, y, w, h, c });
const text = (x, y, w, h, c = 0) => ({ k: 'text', x, y, w, h, c });
const dot = (x, y, d, c = 1) => ({ k: 'dot', x, y, w: d, h: d, c });
const KINDS = {
  strap(r) {
    const w = 560 + r() * 380, h = 130 + r() * 60, x = [130, 130, W - 130 - w, (W - w) / 2][Math.floor(r() * 4)], y = 960 - h - r() * 70, way = Math.floor(r() * 4);
    if (way === 0) return [box(x, y, w, h), box(x, y, 16, h, 1), text(x + 46, y + h * .18, w * .6, h * .34), text(x + 46, y + h * .63, w * .44, h * .18, 2)];
    if (way === 1) return [box(x, y, w, h * .62), box(x, y + h * .62, w * .66, h * .4, 1), text(x + 34, y + h * .14, w * .62, h * .34), text(x + 34, y + h * .73, w * .42, h * .17)];
    if (way === 2) return [box(x + h / 2, y, w - h / 2, h), dot(x - 12, y - 12, h + 24), text(x + h + 40, y + h * .18, w * .52, h * .34), text(x + h + 40, y + h * .63, w * .36, h * .18, 2)];
    return [box(x, y + h * .56, w, 8, 1), text(x, y, w * .7, h * .42), text(x, y + h * .76, w * .46, h * .2, 2), box(x + w - 90, y - 4, 90, h * .46)];
  },
  score(r) {
    const way = Math.floor(r() * 3);
    if (way === 0) {
      const w = 430 + r() * 160, h = 74 + r() * 14, x = r() < .7 ? 110 : W - 110 - w, y = 90;
      return [0, 1].flatMap((i) => [box(x, y + i * (h + 6), w, h), box(x, y + i * (h + 6), 18, h, i + 1), text(x + 46, y + i * (h + 6) + h * .3, w * .4, h * .42), box(x + w - h, y + i * (h + 6), h, h, i ? 0 : 1)]).concat(box(x, y + 2 * (h + 6), w * .36, 46), text(x + 24, y + 2 * h + 26, w * .22, 22, 2));
    }
    const w = way === 1 ? 940 + r() * 160 : 1500, h = way === 1 ? 96 : 150, x = (W - w) / 2, y = way === 1 ? 70 : 850, s = h * 1.15;
    return [box(x, y, w / 2 - s, h), box(x + w / 2 + s, y, w / 2 - s, h), box(x + w / 2 - s, y, s, h, 1), box(x + w / 2, y, s, h, 2), text(x + 60, y + h * .3, w * .24, h * .42), text(x + w * .7, y + h * .3, w * .24, h * .42), box(x + w / 2 - s * .8, y + h + 6, s * 1.6, 48), text(x + w / 2 - s * .4, y + h + 18, s * .8, 24)];
  },
  table(r) {
    const rows = 5 + Math.floor(r() * 3), w = [760, 980, 1420][Math.floor(r() * 3)], x = w === 1420 ? 250 : r() < .5 ? 130 : W - 130 - w, h = 86, y = (H - (rows * (h + 6) + 130)) / 2;
    return [box(x, y, w, 116, 1), text(x + 40, y + 36, w * .46, 46)].concat(...Array.from({ length: rows }, (_, i) => { const t = y + 124 + i * (h + 6); return [box(x, t, w, h), dot(x + 26, t + 22, h - 44, i ? 0 : 1), text(x + 104, t + 28, w * (.24 + r() * .16), 30), text(x + w * .74, t + 28, 40, 30, 2), text(x + w * .88, t + 28, 50, 30)]; }));
  },
  title(r) {
    const left = r() < .5, w = 880 + r() * 320, x = left ? 170 : (W - w) / 2, d = 380 + r() * 320;
    return [dot(left ? W - d - 180 : (W - d) / 2, (H - d) / 2 - 20, d, 1), box(x, 390, w * .2, 10, 2), text(x, 440, w, 130), text(x, 610, w * .7, 60), box(x, 730, 320, 72), text(x + 40, 754, 220, 24)];
  },
  any(r) { return KINDS[['strap', 'score', 'table', 'title'][Math.floor(r() * 4)]](r); },
};
const WORDS = [['strap', /lower.?third|strap|name (tag|bar|graphic)|alatunniste|nimi/i], ['score', /score|tulos|match clock/i], ['table', /table|standing|leader.?board|ranking|taulukko/i], ['title', /title card|opening|holding screen/i]];
/** Which shape the words of a request ask for, 'any' when they do not say. */
export const kindOf = (request) => WORDS.find(([, sign]) => sign.test(request))?.[0] ?? 'any';

export class Sketch {
  /** @param {{ look: 'draft'|'blocks'|'dots', kind: string, seed: number, still?: boolean }} o  `still` is reduced motion */
  constructor(canvas, o) {
    Object.assign(this, { canvas, c: canvas.getContext('2d'), look: o.look, kind: KINDS[o.kind] ? o.kind : 'any', still: o.still, r: random(o.seed), t: 0, phase: 'plan', alive: true, alpha: 1, gone: null, slots: [], ghosts: [], waves: [], next: 0, sel: null, pen: { x: W / 2, y: H / 2 }, guides: { x: [], y: [] }, revealing: null, scan: null, over: null });
    this.colors = COLORS[Math.floor(this.r() * COLORS.length)];
    this.wob = Array.from({ length: 97 }, () => this.r() * 2 - 1);
    this.size();
    this.plan();
  }
  get busy() { return Boolean(this.revealing || this.gone); }
  /** Whether nothing moves now, so that nobody has to ask for the next picture. */
  get rests() { return !this.alive || (this.hold && !this.busy && !this.dirty); }
  size() {
    const w = this.canvas.clientWidth || 640, dpr = Math.min(devicePixelRatio || 1, this.look === 'dots' ? 1.5 : 2);
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(w * dpr * H / W);
    this.px = W / w; this.k = this.canvas.width / W; this.small = w < 260; this.dirty = true;
    if (this.look === 'dots') {
      this.gap = this.small ? 60 : 24; this.cols = Math.floor(W / this.gap); this.rows = Math.floor(H / this.gap);
      const n = this.cols * this.rows; this.want = new Float32Array(n); this.was = new Float32Array(n); this.hue = new Uint8Array(n); this.when = new Float32Array(n);
      if (this.slots.length) this.fillDots(0, 0);
    }
  }
  idea() { return KINDS[this.kind](this.r); }

  // ── What Creator tells it ──
  /** plan, write or check. `over` are the parts of a graphic that stays visible: then it only draws around them. */
  to(phase, over) {
    if (over) { this.over = over; this.slots = over.map((one) => this.slot(one, one, 0)); }
    if (phase === this.phase && !over) return;
    const from = this.phase;
    this.phase = phase; this.dirty = true; this.pace = 0;
    if (phase === 'check') this.scan = this.t;
    if (this.over || this.revealing) return;
    if (phase === 'write' && from === 'plan') this.choose();
    if (phase === 'plan' && from !== 'plan' && this.look !== 'draft') this.next = this.t + 2;
  }
  /** One step of the agent has begun or ended. */
  pulse() {
    if (this.still) return;
    this.pace = this.t; // The blocks pick the next one at once.
    const s = this.slots[Math.floor(this.r() * this.slots.length)]?.to;
    this.waves.push({ x: s ? s.x + s.w / 2 : this.r() * W, y: s ? s.y + s.h / 2 : this.r() * H, t: this.t });
    if (this.waves.length > 4) this.waves.shift();
  }
  fade() { if (!this.gone) this.gone = { t: this.t, dur: this.still ? .2 : .6 }; this.dirty = true; }
  /** The parts of the real graphic. `show` is called when it should be there. */
  reveal(parts, show) {
    this.over = null;
    if (this.still) { show('fade'); return this.fade(); }
    this.ghosts = []; this.sel = null; this.scan = null;
    if (this.phase === 'plan' && this.look === 'draft') this.slots.length = Math.min(this.slots.length, 8);
    this.revealing = { t: this.t, show, parts, shown: false };
    this.morph(parts, .62, .12);
    if (this.look === 'draft') this.aim(parts);
    if (this.look === 'dots') { const b = bounds(parts); this.revealing.x = b.x + b.w / 2; this.revealing.y = b.y + b.h / 2; this.revealing.far = Math.max(...[[0, 0], [W, 0], [0, H], [W, H]].map(([x, y]) => Math.hypot(x - this.revealing.x, y - this.revealing.y))); }
  }

  /** The person wants less motion, or wants it again. One that turns into the graphic now shows it at once. */
  calm(on) {
    this.still = on; this.dirty = true;
    const rev = this.revealing;
    if (!on || !rev) return;
    this.revealing = null;
    if (!rev.shown) rev.show('fade');
    this.fade();
  }

  // ── Ideas ──
  slot(from, to, delay, dur = .7) { return { from: { ...from, a: from.a ?? 0 }, to: { a: 0, ...to }, t: this.t + delay, dur, seed: Math.floor(this.r() * 90) }; }
  now(s) {
    const p = clamp((this.t - s.t) / s.dur), e = (this.look === 'blocks' && !this.revealing ? back : inOut)(p);
    return { ...s.to, x: mix(s.from.x, s.to.x, e), y: mix(s.from.y, s.to.y, e), w: Math.max(0, mix(s.from.w, s.to.w, e)), h: Math.max(0, mix(s.from.h, s.to.h, e)), a: mix(s.from.a ?? 0, s.to.a ?? 0, e) };
  }
  morph(els, dur, spread) {
    const cur = this.slots.map((s) => this.now(s));
    const n = Math.max(1, els.length);
    // A box becomes a box and a text becomes a text.
    const take = (k) => { const i = cur.findIndex((one) => one.k === k); return i < 0 ? null : cur.splice(i, 1)[0]; };
    const next = els.map((to, i) => this.slot(take(to.k) ?? { ...to, x: to.x + to.w / 2, w: 0 }, to, spread * i / n, dur));
    for (const extra of cur) this.ghosts.push({ el: extra, t: this.t, seed: 3 });
    for (const s of next) s.drawn = -1;
    this.slots = next;
    if (this.look === 'dots') this.fillDots(this.r() * W, this.r() * H);
  }
  plan() {
    this.next = this.t + 7 + this.r() * 3;
    if (this.look === 'draft') {
      // Small thumbnails side by side, as on a designer's paper.
      this.leave();
      this.thumbs = [0, 1, 2].map((i) => {
        const els = this.idea(), x = 120 + i * 590, y = 330 + this.wob[i] * 60, k = 500 / W;
        return { els, small: [{ k: 'frame', x, y, w: 500, h: 281, c: 0 }, ...els.map((e) => ({ ...e, x: x + e.x * k, y: y + e.y * k, w: e.w * k, h: e.h * k }))] };
      });
      this.start(this.thumbs.flatMap((one) => one.small), 5);
    } else if (this.look === 'blocks') {
      // The pieces lie loose.
      const els = this.idea();
      while (els.length < 10) els.push(...this.idea());
      this.morph(els.map((e) => ({ ...e, x: 140 + this.r() * (W - 280 - Math.min(e.w, 700)), y: 120 + this.r() * (H - 300), w: Math.min(e.w, 700) * .8, h: Math.max(24, e.h * .8), a: (this.r() - .5) * .5 })), 1.3, .6);
      this.loose = true;
    } else { this.slots = this.idea().map((e) => this.slot(e, e, 0)); this.fillDots(this.r() * W, this.r() * H); }
  }
  /** One of the ideas becomes the large one. */
  choose() {
    this.next = this.t + this.gapTime();
    if (this.look === 'draft' && this.thumbs) {
      const pick = Math.floor(this.r() * 3), at = this.thumbs.slice(0, pick).reduce((n, one) => n + one.small.length, 0), { els } = this.thumbs[pick];
      const cur = this.slots.map((s) => this.now(s));
      cur.forEach((el, i) => { if (i <= at || i > at + els.length) this.ghosts.push({ el, t: this.t, seed: this.slots[i].seed }); });
      this.slots = els.map((to, i) => ({ ...this.slot(cur[at + 1 + i], to, 0, .9), drawn: -1 }));
      this.thumbs = null; this.colorAt = this.t + 1.2; this.aim(els);
    } else { this.loose = false; this.morph(this.idea(), .8, .7); }
  }
  gapTime() { return (this.quick ? 5.5 : 9) + this.r() * 4; }
  another() {
    this.next = this.t + this.gapTime();
    const els = this.idea();
    if (this.look === 'draft') { this.leave(); this.start(els, 3); this.aim(els); } else this.morph(els, .8, .6);
  }
  leave() { for (const s of this.slots) this.ghosts.push({ el: this.now(s), t: this.t, seed: s.seed }); this.slots = []; }
  start(els, total) {
    const step = Math.min(.34, total / els.length);
    this.slots = els.map((e, i) => ({ ...this.slot(e, e, 0), drawn: this.t + .3 + i * step, long: Math.max(.35, step * 1.6) }));
    this.colorAt = this.t + .3 + els.length * step + .3;
  }
  aim(els) {
    const b = bounds(els), first = els.find((e) => e.k === 'text') ?? els[0];
    const old = this.guides, at = (list, i, v) => ({ from: list[i] ? this.guideAt(list[i]) : W * this.r(), to: v, t: this.t + i * .06 });
    this.guides = { x: [b.x, b.x + b.w, first.x].map((v, i) => at(old.x, i, v)), y: [b.y, b.y + b.h, first.y + first.h].map((v, i) => at(old.y, i, v)) };
  }
  guideAt(g) { return mix(g.from, g.to, inOut(clamp((this.t - g.t) / .8))); }

  // ── Every frame ──
  step(dt) {
    if (!this.alive) return false;
    const holds = this.hold && !this.busy;
    if (holds && !this.dirty) return false;
    if (!holds) this.t += dt;
    if (this.still && !this.gone) { // Reduced motion: a finished drawing that stands, and another one now and then.
      if (!this.over && this.t >= this.next && this.phase !== 'check') { if (this.phase === 'plan') { this.plan(); } else { this.leave(); this.another(); } this.dirty = true; this.next = this.t + 14; for (const s of this.slots) { s.t = s.drawn = -9; } this.colorAt = -9; this.guides = { x: [], y: [] }; this.ghosts = []; this.stillAt = this.t; }
      const fresh = this.t - (this.stillAt ?? 0) < .7;
      if (!fresh && !this.dirty) return false;
    }
    this.dirty = false;
    if (!holds && !this.still && !this.busy && !this.over && this.t > this.next && this.phase !== 'check') { if (this.phase === 'plan') this.plan(); else this.another(); }
    if (this.gone) { this.alpha = 1 - clamp((this.t - this.gone.t) / this.gone.dur); if (this.alpha <= 0) { this.alive = false; this.clear(); this.onGone?.(); return true; } }
    this.clear();
    const { c } = this;
    c.save(); c.scale(this.k, this.k);
    c.globalAlpha = this.a = this.alpha * (this.hold ? .55 : 1) * (this.still ? out(clamp((this.t - (this.stillAt ?? 0)) / .7)) : 1);
    this.ghosts = this.ghosts.filter((g) => this.t - g.t < 1.1);
    this.waves = this.waves.filter((w) => this.t - w.t < 2.6);
    this[this.look]();
    c.restore();
    return true;
  }
  clear() { this.c.setTransform(1, 0, 0, 1, 0, 0); this.c.clearRect(0, 0, this.canvas.width, this.canvas.height); }
  end() { this.revealing = null; this.alive = false; this.clear(); this.onGone?.(); }
  line(x1, y1, x2, y2) { this.c.beginPath(); this.c.moveTo(x1, y1); this.c.lineTo(x2, y2); this.c.stroke(); }
  /** How far the slow light of the check is, from 0 to 1. */
  scanAt() { return this.scan === null || this.still ? null : ((this.t - this.scan) % 3.4) / 2.6; }

  // ── 1. The draft ──
  draft() {
    const { c, px, t } = this, rev = this.revealing, since = rev ? t - rev.t : 0;
    const strong = rev ? 1 - clamp((since - .85) / .55) : 1;
    if (rev && since > .72 && !rev.shown) { rev.shown = true; rev.show('play'); }
    if (rev && since > 1.45) return this.end();
    c.lineCap = 'round'; c.lineJoin = 'round';
    // Guide lines from edge to edge.
    c.strokeStyle = '#9fc4ff'; c.lineWidth = px;
    const away = rev ? inOut(clamp((since - .7) / .6)) : 0;
    for (const [list, tall] of [[this.guides.x, true], [this.guides.y, false]]) for (const g of list) {
      const v = this.guideAt(g), L = tall ? H : W, a = L * .5 * away;
      c.globalAlpha = this.a * (this.over ? .3 : .26) * strong;
      const seg = (p, q) => (tall ? this.line(v, p, v, q) : this.line(p, v, q, v));
      if (away) { seg(0, L / 2 - a); seg(L / 2 + a, L); } else seg(0, L);
    }
    for (const g of this.ghosts) { c.globalAlpha = this.a * .35 * (1 - (t - g.t) / 1.1); this.pencil(g.el, 1, g.seed, 0); }
    let head = null;
    if (!this.over) this.slots.forEach((s) => {
      const p = s.drawn < 0 ? 1 : clamp((t - s.drawn) / s.long);
      if (!p) return;
      const e = this.now(s);
      c.globalAlpha = this.a * strong * (e.k === 'frame' ? .4 : .9);
      const at = this.pencil(e, inOut(p), s.seed, clamp((t - (this.colorAt ?? 0) - s.seed / 200) / .8), rev);
      if (p < 1) head = at;
    });
    const scan = this.scanAt(), els = this.slots.map((s) => this.now(s));
    if (scan !== null && els.length && !rev) {
      // Each part is measured in turn.
      const turn = Math.floor((t - this.scan) / .85), e = els[(turn * 3) % els.length], p = out(clamp(((t - this.scan) % .85) / .4));
      c.strokeStyle = c.fillStyle = '#f6a623'; c.globalAlpha = this.a * .9; c.lineWidth = 1.5 * px;
      const y = e.y - 16 * px, x2 = e.x + e.w * p; this.line(e.x, y, x2, y); this.line(e.x, y - 5 * px, e.x, y + 5 * px); this.line(x2, y - 5 * px, x2, y + 5 * px);
      const x = e.x - 16 * px, y2 = e.y + e.h * p; this.line(x, e.y, x, y2); this.line(x - 5 * px, e.y, x + 5 * px, e.y); this.line(x - 5 * px, y2, x + 5 * px, y2);
      c.setLineDash([8 * px, 8 * px]); c.globalAlpha = this.a * .3; c.strokeStyle = '#e8edf2'; c.strokeRect(W * .05, H * .05, W * .9, H * .9); c.setLineDash([]);
      head = { x: x2, y };
    }
    if (rev || this.small) return;
    // The pen, with its long cross.
    const f = head ?? { x: W / 2 + Math.sin(t * .5 + this.wob[1] * 3) * W * .34, y: H / 2 + Math.sin(t * .37 + this.wob[2] * 3) * H * .32 };
    if (!this.hold) { const q = head ? .35 : .06; this.pen.x = mix(this.pen.x, f.x, q); this.pen.y = mix(this.pen.y, f.y, q); }
    if (this.still) return;
    c.strokeStyle = '#f6a623'; c.lineWidth = px; c.globalAlpha = this.a * .2; this.line(this.pen.x, 0, this.pen.x, H); this.line(0, this.pen.y, W, this.pen.y);
    c.globalAlpha = this.a; c.fillStyle = '#f6a623'; c.beginPath(); c.arc(this.pen.x, this.pen.y, 3.2 * px, 0, TAU); c.fill();
    for (const w of this.waves) { const p = (t - w.t) / 1; if (p < 1) { c.globalAlpha = this.a * (1 - p); c.beginPath(); c.arc(this.pen.x, this.pen.y, (4 + 18 * out(p)) * px, 0, TAU); c.stroke(); } }
  }
  /** One part, drawn by hand up to `p`. Gives where the pen is. */
  pencil(e, p, seed, color, flash) {
    const { c, px, wob } = this, w = (i) => wob[(seed + i) % 97] * 1.8 * px;
    const paint = e.c ? this.colors[e.c - 1] : null;
    c.strokeStyle = flash ? '#fff' : '#d6e2f2'; c.lineWidth = (e.k === 'frame' ? 1 : 1.7) * px;
    if (e.k === 'dot') {
      const r = e.w / 2, x = e.x + r, y = e.y + r, a = -1.2 + p * (TAU + .35);
      c.beginPath(); c.ellipse(x, y, r, Math.max(0, r + w(1)), 0, -1.2, a); c.stroke();
      if (paint && color > 0) this.hatch(e, paint, color, () => c.ellipse(x, y, r, r, 0, 0, TAU));
      return { x: x + r * Math.cos(a), y: y + r * Math.sin(a) };
    }
    if (e.k === 'text') {
      // Handwriting without letters, so that nobody tries to read it.
      const step = Math.max(7 * px, e.h * .3), n = Math.max(3, Math.round(e.w / step)), to = n * p, mid = e.y + e.h / 2;
      if (paint) c.strokeStyle = flash ? '#fff' : paint;
      c.beginPath(); let x = e.x, y = mid, up = true;
      const step1 = e.w / n;
      for (let i = 0; i <= to; i += 1) {
        const [ox, oy] = [x, y];
        x = e.x + step1 * i; y = mid + (i % 2 ? -1 : 1) * e.h * (.16 + .3 * Math.abs(wob[(seed + i * 5) % 97]));
        if (i && wob[(seed + i * 11) % 97] > .8) { up = true; continue; }
        // Round turns that lean and loop a little, as in joined writing.
        if (up) c.moveTo(x, y); else c.bezierCurveTo(ox + step1 * .75, oy, x - step1 * .15, y, x, y);
        up = false;
      }
      c.stroke(); return { x, y };
    }
    // Four strokes that run a little past the corners.
    const over = e.k === 'frame' ? 0 : 7 * px, all = [[e.x - over, e.y + w(1), e.x + e.w + over, e.y + w(2)], [e.x + e.w + w(3), e.y - over, e.x + e.w + w(4), e.y + e.h + over], [e.x + e.w + over, e.y + e.h + w(5), e.x - over, e.y + e.h + w(6)], [e.x + w(7), e.y + e.h + over, e.x + w(8), e.y - over]];
    let at = { x: e.x, y: e.y };
    all.forEach(([a, b, x, y], i) => { const q = clamp(p * 4 - i); if (!q) return; at = { x: mix(a, x, q), y: mix(b, y, q) }; this.line(a, b, at.x, at.y); });
    if (paint && color > 0) this.hatch(e, paint, color, () => c.rect(e.x, e.y, e.w, e.h));
    return at;
  }
  hatch(e, paint, p, shape) {
    const { c, px } = this, gap = 7 * px, all = e.w + e.h, a = c.globalAlpha;
    c.save(); c.beginPath(); shape(); c.clip(); c.globalAlpha = a * .22 * p; c.fillStyle = paint; c.fillRect(e.x, e.y, e.w, e.h);
    c.globalAlpha = a * .85; c.strokeStyle = paint; c.lineWidth = 1.8 * px; c.beginPath();
    for (let d = gap; d < all * p; d += gap) { c.moveTo(e.x + d, e.y); c.lineTo(e.x + d - e.h, e.y + e.h); }
    c.stroke(); c.restore();
  }

  // ── 2. The blocks ──
  blocks() {
    const { c, px, t } = this, rev = this.revealing, since = rev ? t - rev.t : 0;
    if (rev && since > .95 && !rev.shown) { rev.shown = true; rev.show('under'); }
    if (rev && since > 2) return this.end();
    // Somebody tries things: one block after the other is picked, moved, made wider or colored.
    if (!rev && !this.hold && !this.still && t > (this.pace ?? 0) && this.phase !== 'check' && this.slots.length) {
      this.pace = t + 1 + this.r() * .7;
      const i = Math.floor(this.r() * this.slots.length), s = this.slots[i], cur = this.now(s), to = { ...s.to };
      this.sel = { i, t };
      if (!this.over) {
        const way = this.r();
        if (this.loose) { to.x = clamp(to.x + (this.r() - .5) * 500, 100, W - 100 - to.w); to.y = clamp(to.y + (this.r() - .5) * 340, 80, H - 80 - to.h); to.a = (this.r() - .5) * .5; } else if (way < .4) to.w *= .75 + this.r() * .4; else if (way < .7) to.x += (this.r() - .5) * 90; else if (to.k !== 'text') to.c = (to.c + 1) % 3; else to.w *= .8 + this.r() * .3;
        to.from = cur.c;
        this.slots[i] = { from: cur, to, t: t + .22, dur: .55, seed: s.seed };
      }
    }
    for (const g of this.ghosts) { const p = (t - g.t) / 1.1; c.globalAlpha = this.a * (1 - p) ** 2; this.block({ ...g.el, y: g.el.y + 60 * p * p }); }
    const scan = this.scanAt(), els = this.slots.map((s) => this.now(s));
    if (!this.over) els.forEach((e, i) => {
      if (rev) {
        // The blocks cover the parts of the graphic, then open to the side.
        const solid = clamp((since - .6) / .25), open = inOut(clamp((since - 1.05 - i * .5 / els.length) / .42));
        c.globalAlpha = this.a; this.block({ ...e, x: e.x + e.w * open, w: e.w * (1 - open) }, solid); return;
      }
      const float = this.loose && !this.hold && !this.still ? Math.sin(t * .9 + this.slots[i].seed) * 9 : 0;
      c.globalAlpha = this.a * clamp((t - this.slots[i].t + .3) / .3);
      this.block({ ...e, y: e.y + float });
    });
    if (rev) return;
    if (scan !== null) {
      const x = -200 + scan * (W + 400), g = c.createLinearGradient(x - 260, 0, x, 0);
      g.addColorStop(0, '#f6a62300'); g.addColorStop(1, '#f6a62338'); c.globalAlpha = this.a * (this.over ? .6 : 1); c.fillStyle = g; c.fillRect(x - 260, 0, 260, H);
      c.strokeStyle = '#f6a623'; c.lineWidth = 1.5 * px; this.line(x, 0, x, H);
      for (const e of els) { const d = x - e.x - e.w; if (d > 0 && d < 420) { c.globalAlpha = this.a * (1 - d / 420); c.strokeRect(e.x, e.y, e.w, e.h); } }
    } else if (this.sel && !this.still && !this.small && els[this.sel.i]) {
      const e = els[this.sel.i], p = out(clamp((t - this.sel.t) / .2)), m = mix(18, 5, p) * px, k = 6 * px;
      c.save(); this.turn(e); c.globalAlpha = this.a * p * (this.over ? .7 : 1); c.strokeStyle = '#f6a623'; c.fillStyle = '#0d0f13'; c.lineWidth = 1.5 * px;
      const [x, y, w, h] = [e.x - m, e.y - m, e.w + 2 * m, e.h + 2 * m]; c.strokeRect(x, y, w, h);
      for (const [a, b] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) { c.fillRect(a - k / 2, b - k / 2, k, k); c.strokeRect(a - k / 2, b - k / 2, k, k); }
      c.restore();
    }
  }
  turn(e) { if (e.a) { const x = e.x + e.w / 2, y = e.y + e.h / 2; this.c.translate(x, y); this.c.rotate(e.a); this.c.translate(-x, -y); } }
  block(e, solid = 0) {
    const { c, px } = this, a = c.globalAlpha, r = Math.min(e.k === 'dot' ? e.w / 2 : 5 * px, e.w / 2, e.h / 2) * (e.k === 'dot' ? 1 : 1 - solid);
    if (e.w < 1) return;
    const paint = e.c ? this.colors[e.c - 1] : e.k === 'text' ? '#e8edf2' : solid ? '#50658a' : '#8fa6c4';
    c.save(); this.turn(e);
    if (e.k !== 'text') { c.globalAlpha = a * .22; c.fillStyle = '#05070a'; c.beginPath(); c.roundRect(e.x + 5 * px, e.y + 6 * px, e.w, e.h, r); c.fill(); }
    c.globalAlpha = a * mix(e.k === 'text' ? .62 : e.c ? .8 : .3, 1, solid); c.fillStyle = paint; c.beginPath(); c.roundRect(e.x, e.y, e.w, e.h, r); c.fill();
    if (e.k !== 'text') { c.globalAlpha = a * .5; c.strokeStyle = '#dbe6f5'; c.lineWidth = px; c.stroke(); }
    c.restore();
  }

  // ── 3. The light wall ──
  fillDots(x, y) {
    const { cols, rows, gap } = this;
    for (let i = 0; i < this.want.length; i += 1) this.was[i] = this.level(i);
    this.want.fill(0);
    if (this.phase !== 'plan' || this.revealing) for (const { to: e, seed } of this.slots) {
      for (let v = Math.max(0, Math.floor(e.y / gap)); v < rows && v * gap < e.y + e.h; v += 1) for (let u = Math.max(0, Math.floor(e.x / gap)); u < cols && u * gap < e.x + e.w; u += 1) {
        const [cx, cy] = [(u + .5) * gap, (v + .5) * gap], i = v * cols + u;
        if (e.k === 'dot' && Math.hypot(cx - e.x - e.w / 2, cy - e.y - e.h / 2) > e.w / 2) continue;
        if (e.k === 'text' && this.wob[(seed + u * 7) % 97] > .72) continue;
        this.want[i] = e.k === 'text' ? 1 : e.c ? .85 : .42; this.hue[i] = e.c;
      }
    }
    for (let i = 0; i < this.want.length; i += 1) this.when[i] = this.t + Math.hypot((i % cols) * gap - x, Math.floor(i / cols) * gap - y) / 1900;
  }
  level(i) { return mix(this.was[i], this.want[i], clamp((this.t - this.when[i]) / .5)); }
  dots() {
    const { c, cols, rows, gap, t } = this, rev = this.revealing, since = rev ? t - rev.t : 0;
    const ring = rev ? inOut(clamp((since - .55) / 1.1)) * (rev.far + 200) : 0;
    // The graphic is seen inside of the ring, so it hears how far that is.
    if (rev && since > .5) { rev.shown = true; rev.show('ring', { x: rev.x, y: rev.y, r: Math.max(1, ring) }); }
    if (rev && since > 1.75) return this.end();
    const scan = this.scanAt(), sx = scan === null ? -9999 : -100 + scan * (W + 300), calm = this.phase === 'plan' ? 1 : .4;
    const keep = this.over ? grow(bounds(this.over), 40) : null;
    const LEVELS = 7, paths = Array.from({ length: 4 * LEVELS }, () => null), [a, b] = [this.wob[3] * 4, this.wob[4] * 4];
    for (let v = 0; v < rows; v += 1) {
      const y = (v + .5) * gap, sy = Math.sin(y * .0052 - t * .5 + a);
      for (let u = 0; u < cols; u += 1) {
        const i = v * cols + u, x = (u + .5) * gap;
        if (keep && x > keep.x && x < keep.x + keep.w && y > keep.y && y < keep.y + keep.h) continue;
        // A slow swell under everything.
        const swell = (Math.sin(x * .0041 + t * .7 + b) + sy + Math.sin((x + y * 1.4) * .0033 - t * .43)) / 3;
        let l = .07 + Math.max(0, swell) * .5 * calm, hue = 0;
        const own = this.level(i);
        if (own > .02 && !this.over) { l = Math.max(l, own * (.88 + .12 * Math.sin(t * 2 + x * .01 + y * .013))); hue = this.hue[i]; } else if (swell > .52 && calm === 1) hue = 1;
        for (const w of this.waves) { const age = t - w.t, d = Math.abs(Math.hypot(x - w.x, y - w.y) - age * 760); if (d < 70) l += (1 - d / 70) * .5 * (1 - age / 2.6); }
        const ds = sx - x; if (ds > 0 && ds < 260) { l += (1 - ds / 260) * .5; if (ds < 50) hue = 3; }
        if (rev && since > .5) { const d = Math.hypot(x - rev.x, y - rev.y) - ring; if (d < 0) continue; if (d < 150) { l += (1 - d / 150) * .9; hue = hue || 1; } }
        const q = Math.min(LEVELS - 1, Math.floor(clamp(l) * LEVELS)), at = hue * LEVELS + q, r = gap * (.09 + .27 * (q + 1) / LEVELS);
        const p = paths[at] ??= new Path2D(); p.moveTo(x + r, y); p.arc(x, y, r, 0, TAU);
      }
    }
    const paint = ['#c9d8ee', ...this.colors, '#f6a623'];
    paths.forEach((p, i) => { if (!p) return; const q = i % LEVELS; c.globalAlpha = this.a * (this.over ? .55 : 1) * (.16 + .84 * ((q + 1) / LEVELS) ** 1.1); c.fillStyle = paint[Math.floor(i / LEVELS)]; c.fill(p); });
  }
}
const bounds = (els) => { const x = Math.min(...els.map((e) => e.x)), y = Math.min(...els.map((e) => e.y)); return { x, y, w: Math.max(...els.map((e) => e.x + e.w)) - x, h: Math.max(...els.map((e) => e.y + e.h)) - y }; };
const grow = (b, m) => ({ x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m });
