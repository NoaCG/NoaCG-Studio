// A FOREIGN OGraf package on the output stage: a stranger's executable Web Component, played
// behind the isolation boundary of docs/OGRAF_ECOSYSTEM.md §3.
//
//   - ONE FRAME PER GRAPHIC, `sandbox="allow-scripts"` and never `allow-same-origin`: the frame's
//     origin is opaque, so it reads no cookie, no storage and no DOM of the app or of its parent.
//   - THE HOST DOCUMENT IS THE ADAPTER (`ografHostDocument` with `sandbox`): it alone imports the
//     package, registers the element and calls the lifecycle. It is loaded from a blob URL, not
//     `srcdoc`, because a srcdoc document's base URL is its PARENT'S URL, and the output page's
//     URL carries the production's output capability. `referrerpolicy="no-referrer"` keeps the
//     same URL out of `document.referrer`.
//   - THE NETWORK POLICY rides in that document (`ografNetworkPolicy`): every load and fetch is
//     confined to the package's base URL, so neither the internet nor `../` is reachable.
//   - THE BRIDGE IS ONE MessagePort, handed to the host document on the frame's first load, before
//     any package code has run. Only the calls `ografCallFor` maps a ControlMessage to travel on
//     it, and a reply is believed only for a call still waiting, reduced to the ReturnPayload's
//     three fields. The port reaches that document alone: a sibling frame cannot speak on it, and
//     a frame that navigates itself away leaves it behind, so nothing more reaches the frame.
//
// The package itself is served by whoever owns it (a library entry, later) from a dedicated scope;
// §3 lists what that server owes.

import { hostTagFor, ografHostDocument, OGRAF_CALL_TIMEOUT_MS, OGRAF_PORT_TYPE, type OgrafCall } from '../control/ografHost';
import type { ControlMessage } from '../control/controlModel';
import type { AppearanceFrame } from '../control/cueAdjust';
import { ografCallFor } from '../control/ografContract';
import { ografOk, ografStepAfter, ografStepFor, type OgrafStepAt, type OgrafStepOp } from '../control/ografSteps';
import type { Resolution } from '../model/types';
import { statedSize } from '../model/foreignPackage';

/** One foreign package placed on a layer of the stage. */
export interface ForeignOgrafSpec {
  key: string;
  /** The operator's layer number, as for a NoaCG graphic. */
  layer: number;
  /** Absolute http(s) URL the package is served from (see §3 for what that scope owes). */
  packageBase: string;
  /** The package's `.ograf.json`, already read. Only `id` and `main` are consulted here. */
  manifest: unknown;
  /** The data `load()` starts from (typed values stay typed). */
  data?: Record<string, unknown>;
  /** The canvas the library entry records for the package (its template's resolution), the one
   *  the operator's adjustments are measured in. Absent, the manifest's stated size. */
  canvas?: Resolution;
}

/** What a Graphic answered, as far as the page will believe it. */
export interface OgrafReturn {
  call: OgrafCall;
  statusCode: number;
  statusMessage?: string;
  currentStep?: number;
}

/**
 * WHAT ONE CALL CAME TO, AS FAR AS IT IS KNOWN (E2.2, AC-3). Only `done` is a success: a 2xx the
 * Graphic itself answered for this instance. `rejected` is its own refusal (4xx/5xx), `timeout`
 * no answer in time (the host's 504, or the page's own deadline when the frame answers nothing),
 * `gone` the instance was replaced or removed while the call was out, so whatever it does now is
 * not this instance's, and `refused` a step this page judged out of range and never sent.
 */
export type OgrafAnswer =
  | { status: 'done'; statusCode: number; statusMessage?: string; currentStep?: number }
  | { status: 'rejected'; statusCode: number; statusMessage?: string }
  /** `unanswered`: this page's own deadline passed with no reply at all (the frame's document or
   *  bridge is gone). Without it, the host answered for a Graphic slower than its window (504), or
   *  the oldest of too many calls waiting was given up, and the frame may well be alive. */
  | { status: 'timeout'; statusMessage?: string; unanswered?: true }
  | { status: 'gone' }
  | { status: 'refused'; reason: string };

export interface ForeignOgrafLayer {
  /** This mount's own id, unique per instance: written on its frame as `data-instance`, so a
   *  replacement is a different instance and nothing it says is mistaken for the one it replaced. */
  instance: string;
  /** Its frame, which the stage places and sizes like a NoaCG graphic's (playout adjustments
   *  AC-10): the transform is on the element NoaCG owns, never inside the package's document. */
  frame: HTMLIFrameElement;
  /** How the frame is fitted to the stage (`foreignFit`), or null when it is built at stage size. */
  fit: ForeignFit | null;
  /** Called with every settled answer, after `position()` has taken it in. `newest`: no later Take,
   *  step or Out was sent before it settled, so a play or stop answer still says where it is. */
  onAnswer(cb: (call: OgrafCall, answer: OgrafAnswer, newest: boolean) => void): void;
  /** Route one ControlMessage. Anything with no OGraf meaning (`snap`, `hello`) is dropped. */
  /** `skip`: an action lands at once (`skipAnimation`), as when it replays out of sight. */
  send(msg: ControlMessage, skip?: boolean): void;
  /** The same, answered: what the Graphic said to this call, or null for a message with no OGraf
   *  meaning, which is sent nowhere. */
  call(msg: ControlMessage): Promise<OgrafAnswer> | null;
  /** One step (ografSteps.ts), judged against the declared count and the last answer first. */
  step(op: OgrafStepOp): Promise<OgrafAnswer>;
  /** Where the Graphic is by its answers, and the count its manifest declares. */
  position(): { at: OgrafStepAt; declared: unknown };
  /** Take the Graphic off air or back, from inside its document (see `offair` in ografHost.ts). */
  setOffAir(off: boolean): void;
  /** Every reply in arrival order, the most recent RETURNS_KEPT only. */
  returns: readonly OgrafReturn[];
  /** Resolves once every call sent so far has settled (answered, timed out or gone): a boot's
   *  catch-up waits on it before it comes back on air (output/catchUp.ts). */
  settled(): Promise<void>;
  /** Resolves once the host document has loaded and been handed the port, with `load()` and
   *  every call sent so far waiting on it (or the layer was destroyed first). */
  loaded: Promise<void>;
  /** Remove this instance: every call still out reads `gone`, and the frame, out of sight and off
   *  the layer at once, goes on the Graphic's `dispose()` answer or after a short deadline. */
  destroy(): void;
}

/** Options a harness may set; production uses the defaults. */
export interface ForeignOgrafOptions {
  /** The host's 504 deadline per call (ografHost.ts OGRAF_CALL_TIMEOUT_MS). */
  callTimeoutMs?: number;
  /** How long a removed instance's `dispose()` may take before its frame goes anyway. */
  disposeTimeoutMs?: number;
}

/** Past the host's own deadline by this much, the page stops waiting for a frame that answers
 *  nothing at all (one that navigated away, or whose bridge died). */
const ANSWER_GRACE_MS = 2_000;
/** How long a removed Graphic's `dispose()` is waited for (OGraf: the renderer SHOULD wait for it).
 *  Short, because the frame is already off air and nothing else waits on it. */
const DISPOSE_TIMEOUT_MS = 2_000;
const RETURNS_KEPT = 50;
/** Calls a frame has not answered yet. A Graphic that never resolves cannot grow this forever. */
const PENDING_KEPT = 64;
const MESSAGE_MAX = 200;

/** A reply reduced to what a ReturnPayload may say. A malformed status is a failure, not a 200. */
function believe(call: OgrafCall, payload: unknown): OgrafReturn {
  const p = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<string, unknown>;
  const code = p.statusCode;
  const out: OgrafReturn = {
    call,
    statusCode: typeof code === 'number' && Number.isInteger(code) && code >= 100 && code <= 599 ? code : 500,
  };
  if (typeof p.statusMessage === 'string' && p.statusMessage) out.statusMessage = p.statusMessage.slice(0, MESSAGE_MAX);
  if (typeof p.currentStep === 'number' && Number.isInteger(p.currentStep) && p.currentStep >= 0) out.currentStep = p.currentStep;
  return out;
}

/** A believed reply as the operator may be told it: only a 2xx is done, and a 504 is a timeout. */
function answerOf(r: OgrafReturn): OgrafAnswer {
  const said = r.statusMessage ? { statusMessage: r.statusMessage } : {};
  if (ografOk(r.statusCode)) return { status: 'done', statusCode: r.statusCode, ...said, ...(r.currentStep !== undefined ? { currentStep: r.currentStep } : {}) };
  if (r.statusCode === 504) return { status: 'timeout', ...said };
  return { status: 'rejected', statusCode: r.statusCode, ...said };
}

/**
 * HOW A PACKAGE FILLS ITS LAYER (#791). A stranger's Graphic is laid out on the canvas its
 * manifest states (`renderRequirements`), and it cannot be asked to lay itself out again. So its
 * frame is built at THAT size, the size the Graphic is told in `renderCharacteristics`, and is
 * scaled uniformly and centred onto the stage: a 1920x1080 package fills a 1280x720 output, as
 * the output stage itself fills its window. A NoaCG graphic is composed for the production and
 * never needs this. No stated size, or the stage's own, is no fit at all (`null`).
 */
export interface ForeignFit {
  /** The canvas the frame is built at. */
  width: number;
  height: number;
  /** Uniform scale onto the stage, and the offsets that centre it there (stage pixels). */
  k: number;
  x: number;
  y: number;
  /** Canvas pixels per pixel of the entry's recorded canvas, per axis, in which the adjust tools
   *  give the pivot: 1 unless an entry imported before its size was recorded carries the default,
   *  whose shape can differ from the package's. */
  px: number;
  py: number;
}

export function foreignFit(manifest: unknown, stage: Resolution, canvas?: Resolution): ForeignFit | null {
  // The picture follows the size the package states. The adjust tools measure in the entry's
  // recorded canvas, which an entry imported before the size was recorded has as the default.
  const size = statedSize(manifest);
  if (!size || (size.width === stage.width && size.height === stage.height)) return null;
  const k = Math.min(stage.width / size.width, stage.height / size.height);
  return { ...size, k, x: (stage.width - size.width * k) / 2, y: (stage.height - size.height * k) / 2, px: canvas ? size.width / canvas.width : 1, py: canvas ? size.height / canvas.height : 1 };
}

/** The frame transform of a fitted package with the operator's place and size over it
 *  (control/cueAdjust.ts `frameCss`: `translate(dx,dy) scale(s)` about the pivot ox,oy, given in
 *  the package's own canvas). The fit is applied first; the pivot is carried through it, so the
 *  adjustment scales about the same point of the picture as on an unfitted frame. Origin `0 0`. */
export function fittedTransform(fit: ForeignFit, frame?: AppearanceFrame | null): string {
  const base = `translate(${fit.x}px, ${fit.y}px) scale(${fit.k})`;
  if (!frame) return base;
  const ox = fit.x + fit.k * fit.px * frame.ox;
  const oy = fit.y + fit.k * fit.py * frame.oy;
  return `translate(${ox}px, ${oy}px) translate(${frame.dx}px, ${frame.dy}px) scale(${frame.s}) translate(${-ox}px, ${-oy}px) ${base}`;
}

/** Build one foreign Graphic's frame into `parent` (the stage): at the production resolution, or
 *  at the canvas its manifest states and fitted onto the stage (`foreignFit`).
 *  Throws, before touching the page, on a package base the network policy cannot express. */
export function mountForeignOgraf(parent: HTMLElement, spec: ForeignOgrafSpec, resolution: Resolution, options: ForeignOgrafOptions = {}): ForeignOgrafLayer {
  const manifest = (typeof spec.manifest === 'object' && spec.manifest !== null ? spec.manifest : {}) as Record<string, unknown>;
  const main = typeof manifest.main === 'string' && manifest.main ? manifest.main : 'graphic.mjs';
  const id = typeof manifest.id === 'string' ? manifest.id : spec.key;
  const fit = foreignFit(manifest, resolution, spec.canvas);
  const canvas = fit ? { width: fit.width, height: fit.height } : { width: resolution.width, height: resolution.height };
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('');
  const html = ografHostDocument({
    packageBase: spec.packageBase,
    main,
    tag: hostTagFor(id, suffix),
    width: canvas.width,
    height: canvas.height,
    sandbox: true,
    callTimeoutMs: options.callTimeoutMs,
  });
  const deadline = (options.callTimeoutMs ?? OGRAF_CALL_TIMEOUT_MS) + ANSWER_GRACE_MS;
  const src = URL.createObjectURL(new Blob([html], { type: 'text/html' }));

  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('title', spec.key);
  frame.dataset.layer = String(spec.layer);
  frame.dataset.ograf = 'foreign';
  frame.dataset.instance = suffix;
  frame.style.cssText = [
    'position:absolute',
    'left:0',
    'top:0',
    `width:${canvas.width}px`,
    `height:${canvas.height}px`,
    // Fitted from the first frame, so a mount nobody paints (a harness, a boot) still fills its layer.
    ...(fit ? [`transform:${fittedTransform(fit)}`, 'transform-origin:0 0'] : []),
    `z-index:${spec.layer}`,
    'border:0',
    'background:transparent',
    // Hidden until loaded, for the same white-canvas reason as a NoaCG layer (stage.ts).
    'visibility:hidden',
  ].join(';');

  const channel = new MessageChannel();
  const returns: OgrafReturn[] = [];
  /** Each call still out: what it was, and how to settle its answer once (the reply, the page's
   *  deadline, or the instance going, whichever is first). */
  const pending = new Map<number, { call: OgrafCall; walk: number; before: OgrafStepAt; settle: (answer: OgrafAnswer) => void }>();
  let nextId = 1;
  let gone = false;
  /** Where the Graphic is, by its answers to `playAction` (ografSteps.ts). Calls can now answer out
   *  of order, so only the answer to the newest play or stop moves it (`walk`). */
  let at: OgrafStepAt = null;
  let walk = 0;
  /** An Out went and the Graphic did not refuse it: until its next Take, a step would show it again. */
  let wentOut = false;
  /** `load()`'s answer, however it came: every later call's deadline starts from it. */
  let loadAnswered: Promise<unknown> = Promise.resolve();
  const answerCbs: ((call: OgrafCall, answer: OgrafAnswer, newest: boolean) => void)[] = [];
  /** Every call not settled yet; each settles by its deadline at the latest. */
  const outstanding = new Set<Promise<OgrafAnswer>>();
  // Posted at once: a port holds what it is sent until the far end starts listening, so nothing
  // waits on the frame's load here, and `load()` is the first call the Graphic sees.
  const post = (call: OgrafCall, args: unknown[]): Promise<OgrafAnswer> => {
    if (gone) return Promise.resolve({ status: 'gone' });
    const callId = nextId++;
    // A Take restarts the walk, an Out ends it and a step moves it: until this call's answer,
    // where it is is not known, and only the newest such call's answer says (`walk`). A refusal
    // moved nothing, so its answer puts back where it was before (`before`).
    const before = at;
    if (call === 'play' || call === 'stop') {
      walk += 1;
      at = null;
      wentOut = call === 'stop';
    }
    const answered = new Promise<OgrafAnswer>((resolve) => {
      if (call === 'offair') return resolve({ status: 'done', statusCode: 200 });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (answer: OgrafAnswer) => {
        if (!pending.has(callId)) return;
        pending.delete(callId);
        clearTimeout(timer);
        resolve(answer);
      };
      pending.set(callId, { call, walk, before, settle });
      // The host starts a call's own deadline only once load() has answered, so this page's
      // fallback does the same: a slow load never eats into the answer window of the calls behind it.
      const arm = () => {
        if (pending.has(callId)) timer = setTimeout(() => settle({ status: 'timeout', statusMessage: 'the graphic answered nothing', unanswered: true }), deadline);
      };
      if (call === 'mount') arm();
      else void loadAnswered.then(arm);
    });
    // A Graphic that never answers cannot grow the book forever: the oldest call is given up.
    if (pending.size > PENDING_KEPT) pending.get(pending.keys().next().value as number)?.settle({ status: 'timeout', statusMessage: 'too many calls unanswered' });
    outstanding.add(answered);
    void answered.then(() => outstanding.delete(answered));
    channel.port1.postMessage({ id: callId, call, args });
    const sentAt = walk;
    if (call !== 'offair') void answered.then((answer) => { for (const cb of answerCbs) cb(call, answer, sentAt === walk); });
    return answered;
  };
  loadAnswered = post('mount', [spec.data ?? {}, { resolution: canvas }]);

  channel.port1.onmessage = (ev: MessageEvent) => {
    const data = ev.data as { id?: unknown; payload?: unknown } | null;
    if (!data || typeof data.id !== 'number') return;
    const out = pending.get(data.id);
    if (!out) return;
    const told = believe(out.call, data.payload);
    returns.push(told);
    if (returns.length > RETURNS_KEPT) returns.splice(0, returns.length - RETURNS_KEPT);
    if (out.walk === walk) {
      if (out.call === 'play') at = ografStepAfter(out.before, told);
      // A stop that went ends the walk; one the Graphic refused moved nothing, as a refused step.
      else if (out.call === 'stop') {
        at = ografOk(told.statusCode) ? null : ografStepAfter(out.before, told);
        wentOut = ografOk(told.statusCode);
      }
    }
    out.settle(answerOf(told));
  };
  /** Every call still out, settled as gone: its instance is no longer the one on the layer. */
  const leave = () => {
    gone = true;
    for (const out of [...pending.values()]) out.settle({ status: 'gone' });
  };
  const step = (op: OgrafStepOp): Promise<OgrafAnswer> => {
    const judged = wentOut ? { ok: false as const, refusal: 'It is off; Take it first.' } : ografStepFor(op, { declared: manifest.stepCount, at });
    if (judged.ok) return post('play', [judged.params]);
    const answer: OgrafAnswer = { status: 'refused', reason: judged.refusal };
    // Said like any answer, and after the caller's own bookkeeping, as a posted call's is.
    return Promise.resolve(answer).then(() => {
      if (!gone) for (const cb of answerCbs) cb('play', answer, false);
      return answer;
    });
  };
  const call = (msg: ControlMessage, skip = false): Promise<OgrafAnswer> | null => {
    const mapped = ografCallFor(msg);
    if (!mapped) return null;
    // A step the operator pressed is judged first: one out of range never reaches the Graphic. One
    // forward is » Next with its animation skipped, so it goes as `next` does, never waiting to be judged.
    if (msg.t === 'step' && (msg.step.delta !== 1 || wentOut)) return step(skip ? { ...msg.step, skipAnimation: true } : msg.step);
    if (skip && (mapped.call === 'play' || mapped.call === 'stop')) return post(mapped.call, [{ ...mapped.args[0], skipAnimation: true }]);
    if (skip) return post(mapped.call, [...mapped.args, { skipAnimation: true }]);
    return post(mapped.call, mapped.args);
  };

  /** The host document has been handed the port, so a call can reach the Graphic. */
  let bridged = false;
  let resolveLoaded: () => void = () => {};
  const loaded = new Promise<void>((resolve) => {
    resolveLoaded = resolve;
  });
  frame.addEventListener(
    'load',
    () => {
      URL.revokeObjectURL(src);
      frame.style.visibility = 'visible';
      // The host document, and nothing else yet: the package is imported only by `mount`.
      frame.contentWindow?.postMessage({ type: OGRAF_PORT_TYPE }, '*', [channel.port2]);
      bridged = true;
      resolveLoaded();
    },
    { once: true },
  );
  frame.src = src;
  parent.appendChild(frame);

  return {
    instance: suffix,
    frame,
    fit,
    onAnswer: (cb) => void answerCbs.push(cb),
    send: (msg, skip) => void call(msg, skip),
    call,
    step,
    position: () => ({ at, declared: manifest.stepCount }),
    settled: () => Promise.all([...outstanding]).then(() => undefined),
    setOffAir: (off) => void post('offair', [off]),
    returns,
    loaded,
    destroy: () => {
      if (gone) return;
      leave();
      URL.revokeObjectURL(src);
      resolveLoaded();
      const end = () => {
        channel.port1.close();
        frame.remove();
      };
      // Never loaded, the package was never imported: there is nothing to dispose.
      if (!bridged) return end();
      // REMOVE (OGraf's renderer contract): the Graphic's dispose() is called and its answer waited
      // for, up to a short deadline. The frame leaves the layer at once: off air from inside its
      // document and out of sight, and no longer named as the layer's, so a re-cue's new instance
      // mounts beside it without waiting and nothing reads the old one as the layer's.
      frame.removeAttribute('title');
      delete frame.dataset.layer;
      frame.dataset.ograf = 'disposing';
      frame.setAttribute('aria-hidden', 'true');
      frame.style.opacity = '0';
      frame.style.pointerEvents = 'none';
      const id = nextId++;
      const timer = setTimeout(end, options.disposeTimeoutMs ?? DISPOSE_TIMEOUT_MS);
      channel.port1.onmessage = (ev: MessageEvent) => {
        if ((ev.data as { id?: unknown } | null)?.id !== id) return;
        clearTimeout(timer);
        end();
      };
      channel.port1.postMessage({ id: 0, call: 'offair', args: [true] });
      channel.port1.postMessage({ id, call: 'dispose', args: [] });
    },
  };
}
