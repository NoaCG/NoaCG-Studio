// The exporter's runtime: plays the timeline's marker segments. `loop` repeats until the next
// marker is asked for; every other segment plays once and holds on its last frame.
export class MarkerPlayer {
  constructor(timeline, onFrame) {
    this.timeline = timeline;
    this.onFrame = onFrame;
    this.timer = null;
    this.frame = 0;
  }

  segment(name) {
    return this.timeline.markers.find((m) => m.name === name);
  }

  /** Play one segment; `loop` keeps going. `skip` lands on its last frame at once. `then` runs
   *  once a segment that ends has ended. */
  play(name, skip, then) {
    this.halt();
    const seg = this.segment(name);
    const repeat = name === 'loop';
    if (skip) {
      this.set(repeat ? seg.from : seg.to);
      if (!repeat) return then && then();
    } else {
      this.set(seg.from);
    }
    this.timer = setInterval(() => {
      if (this.frame + 1 >= seg.to) {
        if (repeat) return this.set(seg.from, true);
        this.set(seg.to);
        this.halt();
        return then && then();
      }
      this.set(this.frame + 1);
    }, 1000 / this.timeline.fps);
  }

  set(frame, wrapped = false) {
    this.frame = frame;
    this.onFrame(frame, wrapped);
  }

  halt() {
    clearInterval(this.timer);
    this.timer = null;
  }

  get running() {
    return this.timer !== null;
  }
}
