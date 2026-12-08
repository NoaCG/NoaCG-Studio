// A small Bodymovin player standing in for the vendored player such packages carry: text layers
// (ty 5) with animated opacity, played between comp markers. Enough of the format for this
// fixture and nothing more.
const lerp = (keys, frame) => {
  if (!Array.isArray(keys)) return keys;
  let prev = keys[0];
  for (const k of keys) {
    if (k.t > frame) {
      const span = k.t - prev.t || 1;
      return prev.s[0] + ((k.s[0] - prev.s[0]) * (frame - prev.t)) / span;
    }
    prev = k;
  }
  return prev.s[0];
};

export class MiniLottie {
  constructor(svg, data, onFrame) {
    this.svg = svg;
    this.data = data;
    this.onFrame = onFrame;
    this.timer = null;
    this.nodes = data.layers.filter((l) => l.ty === 5).map((layer) => {
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      const [x, y] = layer.ks.p.k;
      text.setAttribute('x', String(x));
      text.setAttribute('y', String(y));
      text.setAttribute('fill', '#fff');
      text.setAttribute('font-size', String(layer.t.d.k[0].s.s));
      svg.appendChild(text);
      return { layer, text };
    });
    this.goTo(data.ip);
  }

  /** Replace the text of the layer with this name, as such exporters replace sourceData. */
  setText(name, value) {
    for (const n of this.nodes) if (n.layer.nm === name) n.layer.t.d.k[0].s.t = value;
    this.goTo(this.frame);
  }

  marker(name) {
    return this.data.markers.find((m) => m.cm === name);
  }

  goTo(frame) {
    this.frame = frame;
    for (const { layer, text } of this.nodes) {
      text.textContent = layer.t.d.k[0].s.t;
      text.setAttribute('opacity', String(lerp(layer.ks.o.k, frame) / 100));
    }
    this.onFrame(frame);
  }

  playSegment(name, skip) {
    clearInterval(this.timer);
    const m = this.marker(name);
    const end = m.tm + m.dr;
    if (skip) return this.goTo(end);
    this.goTo(m.tm);
    this.timer = setInterval(() => {
      if (this.frame >= end) return clearInterval(this.timer);
      this.goTo(this.frame + 1);
    }, 1000 / this.data.fr);
  }

  destroy() {
    clearInterval(this.timer);
    this.svg.textContent = '';
  }
}
