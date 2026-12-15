// READING THE PUBLISHED COPY OFF THE MAIN THREAD (live-publishing designs/G3.md section 5).
//
// An output that takes a new version reads the whole published copy, 6 to 20 MB. Parsing that on
// the page's main thread holds every command that arrives meanwhile. So a worker fetches and parses
// it, and hands the parsed payload back: the main thread receives a copy of the objects (no text to
// parse), and the stage, the swapper and the cues see exactly what they saw before.
//
// The worker is built from `readerMain` below as plain text (a Blob URL), so it needs no bundling
// and runs in Chromium 71 (CasparCG 2.3): ES2017, no imports. Anything that fails (no Worker, a
// refused Blob URL, an error in the worker, a failed read) answers undefined and the caller reads on
// its main thread as before.
//
// A read ends on silence, as the main thread's own client does (`answeredFetch`): no headers within
// the first-byte bound, or no body bytes for the silence bound. A body still arriving is never cut,
// so a large copy on a slow link is read once (#3551). An ask the page ends stops its fetch. A parts
// read the cloud went quiet on before answering anything is not asked again whole here: the main
// thread reads next (#3557).

import { NO_ANSWER_MS, RESOLVE_FIRST_BYTE_MS } from '../backend/supabase';

/**
 * The body of the worker. Two asks:
 *
 *   whole   fetch `control_output_resolve`, parse it, post back its `output` member (G3).
 *   parts   (live-publishing G4 section 5) fetch the head, then only the parts and images neither
 *           the worker nor the main thread holds, and post back the head and the specs the main
 *           thread lacks, images inline. It keeps only what the head it read and the one before
 *           name. A missing part or image reads the head once more; a second miss or no head answers
 *           `whole`, and the caller reads whole.
 *
 * A read that fails (two failed answers to one request, or a cloud that went quiet) posts `ok: false`,
 * with `quiet: true` when the cloud went quiet before answering any request of this read. One that
 * answered a moment ago and then went quiet is more likely a blip, and the caller still reads whole
 * here rather than parse megabytes on the page's main thread.
 *
 * One ask runs at a time: a new one, or `{ cancel: id }`, stops the one before and its fetch, and an
 * ask that was stopped writes nothing it would keep and posts no answer. While an ask runs it posts
 * `{ id, alive: true }` every second, whatever the network does, so the page can tell a slow read
 * (bounded here) from a dead worker.
 *
 * Plain ES2017 with no spread, rest or helpers: it runs from its own text in Chromium 71.
 */
export function readerMain(): void {
  const scope = self as unknown as { onmessage: ((e: { data: unknown }) => void) | null; postMessage: (m: unknown) => void };
  type Ask = { id: number; url: string; key: string; slug: string; mode?: string; hold?: string[]; firstByteMs: number; silenceMs: number; stop: AbortController; heard?: boolean };
  type Asset = { path: string; h?: string; data?: string };
  type Body = { assets?: Asset[] };
  type Ref = { key: string; p: string };
  const parts: { [d: string]: Body } = {};
  const images: { [h: string]: string } = {};
  let lastRefs: string[] = [];
  let current: Ask | null = null;

  /** One request, given up on silence. Fails with `quiet` set when the cloud went quiet. */
  function once(ask: Ask, fn: string, args: object): Promise<unknown> {
    const limit = new AbortController();
    let quiet = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        quiet = true;
        limit.abort();
      }, ms);
    };
    const stop = () => limit.abort();
    ask.stop.signal.addEventListener('abort', stop);
    const settle = () => {
      clearTimeout(timer);
      ask.stop.signal.removeEventListener('abort', stop);
    };
    wait(ask.firstByteMs);
    return fetch(ask.url + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: { apikey: ask.key, authorization: 'Bearer ' + ask.key, 'content-type': 'application/json' },
      body: JSON.stringify(args),
      cache: 'no-store',
      signal: limit.signal,
    })
      .then((r) => {
        if (!r.ok) return Promise.reject(new Error('HTTP ' + r.status));
        const body = r.body;
        // An engine that cannot read the body as it arrives keeps the limit on the first byte only.
        if (!body || typeof body.getReader !== 'function' || typeof TextDecoder !== 'function') {
          clearTimeout(timer);
          return r.json();
        }
        wait(ask.silenceMs);
        const reader = body.getReader();
        limit.signal.addEventListener('abort', () => reader.cancel().catch(() => undefined));
        const decoder = new TextDecoder();
        let text = '';
        const pump = (): Promise<unknown> =>
          reader.read().then((step) => {
            if (limit.signal.aborted) throw new Error('aborted');
            if (step.done) return JSON.parse(text + decoder.decode());
            wait(ask.silenceMs);
            text += decoder.decode(step.value, { stream: true });
            return pump();
          });
        return pump();
      })
      .then(
        (value) => {
          settle();
          return value;
        },
        (err) => {
          settle();
          const failed = new Error(quiet ? 'The cloud did not answer.' : String((err && err.message) || err)) as Error & { quiet?: boolean };
          failed.quiet = quiet;
          throw failed;
        },
      );
  }

  function call(ask: Ask, fn: string, args: object): Promise<unknown> {
    // Two failed answers to one request: the caller reads whole. A cloud that went quiet is not asked
    // again here, as the main thread's client does not retry one: the caller's own reads follow.
    return once(ask, fn, args)
      .catch((err: Error & { quiet?: boolean }) => {
        if (err.quiet || ask.stop.signal.aborted) throw err;
        return once(ask, fn, args);
      })
      .then((value) => {
        // An ask that was stopped writes nothing: what it read is dropped here, before its caller runs.
        if (ask.stop.signal.aborted) throw new Error('ended');
        ask.heard = true;
        return value;
      });
  }

  function readWhole(ask: Ask): Promise<unknown> {
    return call(ask, 'control_output_resolve', { p_output_slug: ask.slug }).then((row) => (row && typeof row === 'object' ? (row as { output?: unknown }).output : null));
  }

  async function readParts(ask: Ask): Promise<{ whole: true } | { head: Record<string, unknown> | null; specs: { [d: string]: unknown } }> {
    const hold: { [d: string]: true } = {};
    (ask.hold || []).forEach((d) => (hold[d] = true));
    for (let round = 0; round < 2; round += 1) {
      const row = (await call(ask, 'control_output_head', { p_output_slug: ask.slug })) as { head?: Record<string, unknown> | null } | null;
      if (!row) return { head: null, specs: {} };
      const head = row.head;
      if (!head || typeof head !== 'object') return { whole: true };
      const refs = (Array.isArray(head.graphics) ? head.graphics : []) as Ref[];
      // Parts neither side holds, twenty to an answer.
      const need = refs.map((r) => r.p).filter((d) => !hold[d] && !parts[d]);
      let missing = false;
      for (let i = 0; i < need.length && !missing; i += 20) {
        const batch = need.slice(i, i + 20);
        const got = ((await call(ask, 'control_output_parts', { p_output_slug: ask.slug, p_digests: batch })) || {}) as { [d: string]: Body };
        batch.forEach((d) => {
          if (got[d] && typeof got[d] === 'object') parts[d] = got[d];
          else missing = true;
        });
      }
      // Images the parts to compose name and the worker does not hold, as many answers as it takes.
      const compose = refs.map((r) => r.p).filter((d) => !hold[d]);
      const want: string[] = [];
      compose.forEach((d) => {
        const body = parts[d];
        ((body && body.assets) || []).forEach((a) => {
          if (a.h && images[a.h] === undefined && want.indexOf(a.h) < 0) want.push(a.h);
        });
      });
      let asking = want;
      while (!missing && asking.length > 0) {
        const got = ((await call(ask, 'control_output_assets', { p_output_slug: ask.slug, p_hashes: asking })) || {}) as { assets?: { [h: string]: string }; more?: string[] };
        const answered = got.assets || {};
        const more = Array.isArray(got.more) ? got.more : [];
        asking.forEach((h) => {
          if (typeof answered[h] === 'string') images[h] = answered[h];
          else if (more.indexOf(h) < 0) missing = true;
        });
        if (more.length >= asking.length) missing = true; // nothing answered: never loop
        asking = more;
      }
      if (missing) continue;
      if (ask.stop.signal.aborted) throw new Error('ended');
      const specs: { [d: string]: unknown } = {};
      compose.forEach((d) => {
        const body = parts[d];
        const assets = (body.assets || []).map((a) => {
          if (!a.h) return a;
          const out: Asset = Object.assign({}, a);
          delete out.h;
          out.data = images[a.h];
          return out;
        });
        specs[d] = Object.assign({}, body, { assets: assets });
      });
      // Keep only what this head and the one before name.
      const keep: { [d: string]: true } = {};
      refs.forEach((r) => (keep[r.p] = true));
      lastRefs.forEach((d) => (keep[d] = true));
      lastRefs = refs.map((r) => r.p);
      const keepImages: { [h: string]: true } = {};
      Object.keys(parts).forEach((d) => {
        if (!keep[d]) delete parts[d];
        else ((parts[d].assets || []) as Asset[]).forEach((a) => a.h && (keepImages[a.h] = true));
      });
      Object.keys(images).forEach((h) => {
        if (!keepImages[h]) delete images[h];
      });
      return { head: head, specs: specs };
    }
    return { whole: true };
  }

  scope.onmessage = (e) => {
    const data = e.data as Ask | { cancel: number };
    if ('cancel' in data) {
      if (current && current.id === data.cancel) current.stop.abort();
      return;
    }
    const ask = data;
    if (current) current.stop.abort();
    ask.stop = new AbortController();
    current = ask;
    const beat = setInterval(() => scope.postMessage({ id: ask.id, alive: true }), 1000);
    ask.stop.signal.addEventListener('abort', () => clearInterval(beat));
    const answer = (m: object) => {
      clearInterval(beat);
      if (current === ask) current = null;
      if (!ask.stop.signal.aborted) scope.postMessage(m);
    };
    const fail = (err: Error & { quiet?: boolean }) => answer({ id: ask.id, ok: false, quiet: err && err.quiet === true && !ask.heard, error: String((err && err.message) || err) });
    if (ask.mode === 'parts') {
      readParts(ask).then((got) => answer(Object.assign({ id: ask.id, ok: true, parts: true }, got)), fail);
      return;
    }
    readWhole(ask).then((output) => answer({ id: ask.id, ok: true, output: output }), fail);
  };
}

let worker: Worker | null = null;
let broken = false;
let next = 1;
/** Each pending ask: its answer handler (the worker's answer, ok or not, or undefined when the ask
 *  ended or the worker did not answer), and what a sign of life from the worker does to it. */
const waiting = new Map<number, { done: (answer: WorkerAnswer | undefined) => void; alive: () => void }>();

interface WorkerAnswer {
  id: number;
  ok: boolean;
  /** A failed read the cloud answered nothing of, for silence (#3557). */
  quiet?: boolean;
  alive?: true;
  output?: unknown;
  parts?: true;
  whole?: true;
  head?: Record<string, unknown> | null;
  specs?: Record<string, unknown>;
}

/** A worker that failed is never asked again: every read waiting on it, and the next, go to the
 *  main thread at once. */
function retire(): void {
  broken = true;
  if (worker) worker.terminate();
  worker = null;
  const ended = Array.from(waiting.values());
  waiting.clear();
  ended.forEach((p) => p.done(undefined));
}

function start(): Worker | null {
  if (worker || broken) return worker;
  try {
    const url = URL.createObjectURL(new Blob(['(' + readerMain.toString() + ')()'], { type: 'text/javascript' }));
    worker = new Worker(url);
    worker.onmessage = (e: MessageEvent) => {
      const answer = e.data as WorkerAnswer;
      const pending = waiting.get(answer.id);
      if (!pending) return;
      if (answer.alive) return pending.alive();
      waiting.delete(answer.id);
      pending.done(answer);
    };
    worker.onerror = retire;
  } catch {
    broken = true;
    worker = null;
  }
  return worker;
}

/** The worker's limits are the main thread's client's own for the resolve (`answeredFetch`): the
 *  same wait for the first byte (#1063) and for each silence in the body. */
const LIMITS = { firstByteMs: RESOLVE_FIRST_BYTE_MS, silenceMs: NO_ANSWER_MS };
/** A worker that misses this many of its one-second beats is dead or hung, whatever the network
 *  does: its own limits bound the read. Wide, so a page busy with a heavy Take does not end it. */
const DEAD_WORKER_MS = 15_000;

/**
 * Ask the worker: its answer (`ok: false` for a failed read), or undefined when it could not answer.
 * One ask at a time: one still waiting is ended, and the worker stops its fetch. Each read the worker
 * answered is counted on `window.__noacgWorkerReads`, so a check can tell an answer from the main-thread fallback (G3 R12).
 */
function ask(message: Record<string, unknown>): Promise<WorkerAnswer | undefined> {
  const w = start();
  if (!w) return Promise.resolve(undefined);
  const before = Array.from(waiting.entries());
  waiting.clear();
  before.forEach(([id, p]) => {
    w.postMessage({ cancel: id });
    p.done(undefined);
  });
  const id = next++;
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = () => {
      clearTimeout(timer);
      timer = setTimeout(retire, DEAD_WORKER_MS);
    };
    waiting.set(id, {
      alive: watch,
      done: (answer) => {
        clearTimeout(timer);
        if (answer && answer.ok) {
          const counted = window as unknown as { __noacgWorkerReads?: number };
          counted.__noacgWorkerReads = (counted.__noacgWorkerReads || 0) + 1;
        }
        resolve(answer);
      },
    });
    watch();
    w.postMessage(Object.assign({ id: id }, LIMITS, message));
  });
}

/**
 * The published `output` of the production behind `slug`, parsed off the main thread. Undefined:
 * the worker could not answer (read on the main thread instead); null: no such production.
 */
export function readPublishedOffThread(url: string, key: string, slug: string): Promise<unknown | null | undefined> {
  return ask({ url: url, key: key, slug: slug }).then((answer) => (answer && answer.ok ? answer.output : undefined));
}

/** The graphic specs this page holds, by part digest: those of the version it holds and of the one
 *  it is taking (G4 section 5, "What it keeps"). */
let heldSpecs = new Map<string, unknown>();

/**
 * The published `output` read in parts (live-publishing G4 section 5): the head, and only the specs
 * this page does not hold, put together with those it does. Answers the payload, null for no such
 * production, `whole` when it must be read whole (no current head, parts or images missing twice),
 * `quiet` when the cloud went quiet, or undefined when the worker could not answer otherwise.
 */
export function readPublishedInParts(url: string, key: string, slug: string): Promise<unknown | null | 'whole' | 'quiet' | undefined> {
  return ask({ url: url, key: key, slug: slug, mode: 'parts', hold: Array.from(heldSpecs.keys()) }).then((answer) => {
    if (!answer) return undefined;
    if (!answer.ok) return answer.quiet ? 'quiet' : undefined;
    if (answer.whole) return 'whole';
    const head = answer.head;
    if (!head) return null;
    const refs = (Array.isArray(head.graphics) ? head.graphics : []) as { p?: unknown }[];
    const specs = answer.specs || {};
    const graphics: unknown[] = [];
    const kept = new Map<string, unknown>();
    for (const ref of refs) {
      const d = typeof ref.p === 'string' ? ref.p : '';
      const spec = specs[d] !== undefined ? specs[d] : heldSpecs.get(d);
      if (spec === undefined) return 'whole';
      graphics.push(spec);
      kept.set(d, spec);
    }
    // What the version taken before names stays until the next read, so the version held and the
    // one being taken are both whole; nothing older is kept.
    const before = heldSpecs;
    heldSpecs = kept;
    lastRead.forEach((d) => {
      if (!heldSpecs.has(d) && before.has(d)) heldSpecs.set(d, before.get(d));
    });
    lastRead = refs.flatMap((r) => (typeof r.p === 'string' ? [r.p] : []));
    return Object.assign({}, head, { graphics: graphics });
  });
}
let lastRead: string[] = [];

/**
 * The published `output` read through the worker: in parts first when `parts`, else, or when the
 * parts read answers `whole` or fails, whole. Null: no such production. Undefined: read on the main
 * thread instead, at once when the parts read found the cloud quiet, so a cloud that connects but
 * sends nothing costs one first-byte bound before that read, not two (#3557).
 */
export async function readPublishedViaWorker(url: string, key: string, slug: string, parts: boolean): Promise<unknown | null | undefined> {
  const inParts = parts ? await readPublishedInParts(url, key, slug) : 'whole';
  if (inParts === 'quiet') return undefined;
  if (inParts !== 'whole' && inParts !== undefined) return inParts;
  return readPublishedOffThread(url, key, slug);
}
