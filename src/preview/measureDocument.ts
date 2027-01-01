// MEASURE A GRAPHIC IN A FRAME OF ITS OWN (docs/work-specs/playout-adjustments/spec.md, "What is
// measured, honestly"): a composed document at its own resolution, settled with the values and
// measured twice 250 ms apart and once between (./settleGraphic.ts `measureGraphic`, qualified by
// control/cueAdjust.ts `MEASURE_QUALIFY`), a graphic that can only play at the end of its entrance
// (./walkToRest.ts). Two callers: the production page's background measurer
// (components/home/measureCue.ts) and an output resolving a Take's preset against its own box
// (output/placeOnOutput.ts, live-publishing W1).
//
// The frame is sandboxed like every preview surface and scaled to a speck in a corner: IN THE
// VIEWPORT, never outside it or hidden, since Chromium throttles a cross-origin frame that does not
// intersect the viewport, and a design that comes to rest on its own clock would then never settle.
// On an output, whose window is the picture, `invisible` also gives it no opacity.

import { postPreviewCmd, PREVIEW_BOX_TYPE, PREVIEW_RESTYLED_TYPE, PREVIEW_STOPPED_TYPE } from './previewProtocol.ts';

let serial = 0;

/** How two answers qualify into one measurement (control/cueAdjust.ts `readMeasurement`,
 *  `qualifyStep`, `QUALIFY_GAP_MS`), handed in by the caller: preview/ does not import control/. */
export interface Qualify<M> {
  read: (msg: unknown) => M | null;
  step: (first: M | null, m: M, tries: number) => { done: M | null } | { giveUp: true } | { again: M; tries: number };
  /** The same for a graphic that settled by playing, where the caller can wait longer for it. */
  played?: Qualify<M>['step'];
  /** What of an answer still counts after one more between it and the next. */
  hold: (first: M, middle: M) => M;
  gapMs: number;
  /** When the one between is asked, in the gap: it adds no wait. */
  middleMs: number;
}

export interface MeasureDocument {
  /** The composed document (preview/composeDocument.ts with `liveControl`). */
  srcdoc: string;
  size: { width: number; height: number };
  values: Record<string, string>;
  /** The type and colour to draw in first (previewProtocol.ts `style`), or none. */
  style: { vars: Record<string, string> | null; faces: string; logo?: { field: string; data: string } } | null;
  /** How long the whole measurement may take before it answers null. */
  capMs: number;
  /** Paint nothing, even a speck, and start no media (an output's window is the picture). */
  invisible?: boolean;
  /** A loop of the graphic was stopped (./guardLoops.ts), so there is no answer. */
  onStopped?: () => void;
}

export function measureDocument<M>(job: MeasureDocument, qualify: Qualify<M>): Promise<M | null> {
  return new Promise((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.tabIndex = -1;
    // On an output the frame sits beside the picture and its sound: a design's own media must not
    // start there (the stage's own frames are the only ones that air sound).
    if (job.invisible) iframe.setAttribute('allow', "autoplay 'none'");
    iframe.style.cssText = [
      'position:fixed',
      'left:0',
      'top:0',
      `width:${job.size.width}px`,
      `height:${job.size.height}px`,
      'transform:scale(0.001)',
      'transform-origin:0 0',
      'z-index:-1',
      'border:0',
      'pointer-events:none',
      ...(job.invisible ? ['opacity:0'] : []),
    ].join(';');
    let first: M | null = null;
    let tries = 0;
    let ask = qualify.step;
    /** What an impatient caller would have taken by now: the answer when the cap comes first. */
    let sofar: M | null = null;
    let asked = -1;
    let between = -1;
    let timers: ReturnType<typeof setTimeout>[] = [];
    const done = (m: M | null) => {
      clearTimeout(cap);
      timers.forEach(clearTimeout);
      window.removeEventListener('message', onMessage);
      iframe.remove();
      resolve(m);
    };
    const cap = setTimeout(() => done(sofar), job.capMs);
    const settle = () => {
      asked = ++serial;
      postPreviewCmd(iframe.contentWindow, { cmd: 'settle', data: JSON.stringify(job.values), id: asked, rest: true });
    };
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== iframe.contentWindow) return;
      const msg = ev.data as { type?: string; id?: number; played?: boolean } | undefined;
      // Stopped halfway (./guardLoops.ts): what it drew is not its box.
      if (msg && msg.type === PREVIEW_STOPPED_TYPE) {
        job.onStopped?.();
        return done(null);
      }
      if (msg && msg.type === PREVIEW_RESTYLED_TYPE && asked < 0) return settle();
      if (!msg || msg.type !== PREVIEW_BOX_TYPE) return;
      if (msg.id === between) {
        // It only takes away from the first answer. The document answers in order, so it comes before
        // the next one or not at all (nothing to measure), and then the two decide.
        const middle = qualify.read(msg);
        if (first && middle) first = qualify.hold(first, middle);
        return;
      }
      if (msg.id !== asked) return;
      const m = qualify.read(msg);
      if (!m) return done(null);
      if (msg.played && qualify.played) ask = qualify.played;
      const quick = qualify.step(first, m, 0);
      if ('done' in quick) sofar = quick.done;
      const step = ask(first, m, tries);
      if ('done' in step) return done(step.done);
      if ('giveUp' in step) return done(null);
      first = step.again;
      tries = step.tries;
      const measure = () => {
        postPreviewCmd(iframe.contentWindow, { cmd: 'measure', id: ++serial });
        return serial;
      };
      timers = [setTimeout(() => (between = measure()), qualify.middleMs), setTimeout(() => (asked = measure()), qualify.gapMs)];
    };
    window.addEventListener('message', onMessage);
    iframe.addEventListener('load', () => {
      // The style first, and the settle only once the document says its faces are in: its own
      // queue lets a settle through after 400 ms, and a box measured in the fallback face would be
      // stored as this style's.
      if (!job.style) return settle();
      postPreviewCmd(iframe.contentWindow, { ...job.style, cmd: 'style' });
    });
    iframe.srcdoc = job.srcdoc;
    document.body.appendChild(iframe);
  });
}
