// A LOOP THAT NEVER ENDS, STOPPED IN A PREVIEW (#5444). A preview frame shares Studio's process in
// Safari and Firefox, so a graphic's endless loop stopped every Studio page of that browser, and the
// next visit to Home, which draws the graphic again, stopped it again.
//
// `guardLoops` takes a composed document (./composeDocument.ts) and puts a check into every loop of
// the graphic's own scripts. The check adds up how long the current task has run without a break and
// throws once it is past the limit. Loops that end run as before.
//
// PREVIEWS ONLY. An output, an export and the published page run the graphic's code as it is: nothing
// there calls this.

import { parse, type Node } from 'acorn';
import { PREVIEW_STOPPED_TYPE } from './previewProtocol.ts';

/** How long one task of a graphic may loop, in milliseconds: far past what a slow computer needs to
 *  draw one. The same graphic's other documents get the shorter time once one was stopped. */
const LIMIT_MS = 3000;
const LIMIT_AGAIN_MS = 500;

/** Typed, because a graphic may hand a function's text to a worker, which has no check to call. */
const CHECK = `typeof __noacgLoop=='function'&&__noacgLoop()`;

/** The check itself, in front of the graphic's first script. `limit` is the first stop's; after it a
 *  loop gets 20 ms, and after another none, so that a loop run on every frame leaves the page free. */
function runtime(limit: number, token: string): string {
  return `<script id="spx-loop-guard">(function () {
  var clock = performance.now.bind(performance), later = window.setTimeout.bind(window), parentPage = parent;
  var channel = new MessageChannel(), post = channel.port2.postMessage.bind(channel.port2);
  var limit = ${limit}, stops = 0, running = false, calls = 0, skip = 0, spent = 0, last = 0;
  // A message or a timer arrives between two tasks, never inside one.
  var ended = function () { running = false; };
  channel.port1.onmessage = ended;
  Object.defineProperty(window, '__noacgLoop', { value: function () {
    if (!running) { running = true; calls = 0; skip = 0; spent = 0; last = clock(); post(0); later(ended, 0); }
    // A quick loop asks the clock every 32nd round, one with slow rounds at each.
    if (limit && ++calls & skip) return;
    var now = clock();
    skip = calls > 32 && now - last < 1 ? 31 : 0;
    // One look is never worth more than a second: a computer that slept did not loop.
    spent += Math.min(now - last, 1000);
    last = now;
    if (spent < limit) return;
    stops += 1;
    limit = stops > 1 ? 0 : 20;
    spent = 0;
    if (stops === 1) parentPage.postMessage({ type: '${PREVIEW_STOPPED_TYPE}', token: '${token}' }, '*');
    throw new Error('A loop in this graphic ran too long and was stopped in this preview.');
  } });
  document.currentScript.remove();
})();</script>`;
}

interface AnyNode extends Node {
  [key: string]: unknown;
}

/** The script with a check in every loop, or as it is when it has none or does not parse. No line
 *  moves, so an error still names the graphic's own line. */
export function guardScript(js: string, module = false): string {
  if (!/\b(?:for|while)\b/.test(js)) return js;
  let root: Node;
  try {
    root = parse(js, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script' });
  } catch {
    return js;
  }
  const inserts: { at: number; text: string; order: number }[] = [];
  const insert = (at: number, text: string) => inserts.push({ at, text, order: inserts.length });
  const stack: AnyNode[] = [root as AnyNode];
  while (stack.length) {
    const node = stack.pop()!;
    if (node.type === 'WhileStatement' || node.type === 'DoWhileStatement') {
      insert((node.test as Node).start, `${CHECK},`);
    } else if (node.type === 'ForStatement') {
      const test = node.test as Node | null;
      if (test) insert(test.start, `${CHECK},`);
      else {
        const open = past(js, '(', node.start + 'for'.length);
        const at = past(js, ';', (node.init as Node | null)?.end ?? open);
        if (!open || !at) return js;
        insert(at, `${CHECK},true`);
      }
    } else if (node.type === 'ForOfStatement' || node.type === 'ForInStatement') {
      const body = node.body as Node;
      if (body.type === 'BlockStatement') insert(body.start + 1, `${CHECK};`);
      else {
        insert(body.start, `{${CHECK};`);
        insert(body.end, '}');
      }
    }
    for (const key in node) {
      const value = node[key];
      if (Array.isArray(value)) for (const item of value) { if (isNode(item)) stack.push(item); }
      else if (isNode(value)) stack.push(value);
    }
  }
  if (inserts.length === 0) return js;
  // At one place, what closes an inner body comes before what closes the one around it.
  inserts.sort((a, b) => a.at - b.at || a.order - b.order);
  let out = '';
  let from = 0;
  for (const { at, text } of inserts) {
    out += js.slice(from, at) + text;
    from = at;
  }
  return out + js.slice(from);
}

const isNode = (value: unknown): value is AnyNode => typeof value === 'object' && value !== null && typeof (value as Node).type === 'string';

/** Past the `mark` that comes next from `at`, over the spaces, comments and closing brackets that may
 *  stand before it; 0 where something else does. */
function past(js: string, mark: '(' | ';', at: number): number {
  const gap = new RegExp(`(?:[\\s)]|/\\*[\\s\\S]*?\\*/|//[^\\n\\r\\u2028\\u2029]*)*\\${mark}`, 'y');
  gap.lastIndex = at;
  gap.exec(js);
  return gap.lastIndex;
}

/** The last scripts guarded: PREVIEW, PROGRAM, the multiview and the measuring frames share one. */
const kept = new Map<string, string>();
const KEEP = 40;

function guarded(js: string, module: boolean): string {
  const key = `${module ? 'm' : 's'}${js}`;
  const found = kept.get(key) ?? guardScript(js, module);
  kept.delete(key);
  kept.set(key, found);
  if (kept.size > KEEP) kept.delete(kept.keys().next().value!);
  return found;
}

/** One secret per graphic's scripts, for as long as the page is open: a document can only speak for
 *  its own graphic. */
const tokens = new Map<string, string>();
/** The graphics stopped since the page opened. Nothing is stored: a new visit draws them as any. */
const stopped = new Set<string>();

if (typeof window !== 'undefined') {
  window.addEventListener('message', (ev: MessageEvent) => {
    const token = stoppedToken(ev.data);
    if (token && [...tokens.values()].includes(token)) stopped.add(token);
  });
}

const stoppedToken = (msg: unknown): string | null => {
  const m = msg as { type?: unknown; token?: unknown } | null | undefined;
  return m && typeof m === 'object' && m.type === PREVIEW_STOPPED_TYPE && typeof m.token === 'string' ? m.token : null;
};

/** A document says that a loop of its graphic was stopped. With `guardedDoc`, only that document's
 *  graphic counts: a frame that went on to another may still deliver the last one's word. */
export function saysStopped(msg: unknown, guardedDoc?: string): boolean {
  const token = stoppedToken(msg);
  return token !== null && (guardedDoc === undefined || tokenOf(guardedDoc) === token);
}

/** Every script, past what only holds text: a script in a comment or a template does not run. */
const SCRIPTS = /<!--[\s\S]*?-->|<(style|template|noscript|textarea|title)\b[^>]*>[\s\S]*?<\/\1\s*>|(<script\b([^>]*)>)([\s\S]*?)(<\/script\s*>)/gi;

/** The graphic's own scripts that run in the page: not composeDocument's, a file's, or data. */
function authorScript(attributes: string): 'script' | 'module' | null {
  const id = /\bid\s*=\s*["']?([^"'\s>]+)/i.exec(attributes)?.[1] ?? '';
  if (/^spx-/.test(id) && id !== 'spx-template-js') return null;
  if (/(?:^|\s)src\s*=/i.test(attributes)) return null;
  const type = /(?:^|\s)type\s*=\s*["']?([^"'\s>]*)/i.exec(attributes)?.[1].toLowerCase() ?? '';
  if (type === 'module') return 'module';
  return type === '' || /^(?:text|application)\/(?:x-)?(?:java|ecma)script$/.test(type) ? 'script' : null;
}

/** The composed document with its graphic's loops guarded; the same string when it has none. `whole`:
 *  the whole time, also when the graphic was stopped before: what it draws decides a place on air. */
export function guardLoops(srcdoc: string, whole = false): string {
  let scripts = '';
  let first = -1;
  const out = srcdoc.replace(SCRIPTS, (whole: string, _text: string | undefined, open: string | undefined, attributes: string, js: string, close: string, at: number) => {
    if (!open) return whole;
    const kind = authorScript(attributes);
    if (!kind) return whole;
    const safe = guarded(js, kind === 'module');
    if (safe === js) return whole;
    // Nothing before the first guarded script changes, so its place in the new text is the same.
    if (first < 0) first = at;
    scripts += js;
    return `${open}${safe}${close}`;
  });
  if (first < 0) return srcdoc;
  let token = tokens.get(scripts);
  if (!token) {
    token = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    tokens.set(scripts, token);
  }
  return `${out.slice(0, first)}${runtime(stopped.has(token) && !whole ? LIMIT_AGAIN_MS : LIMIT_MS, token)}${out.slice(first)}`;
}

const tokenOf = (guardedDoc: string): string | null => /<script id="spx-loop-guard">[\s\S]*?token: '([a-z0-9]+)'/.exec(guardedDoc)?.[1] ?? null;

/** The graphics stopped in a measuring frame: measuring one again would only hold the page again. One
 *  that was stopped elsewhere, as by playing, is measured as ever. */
const stoppedMeasuring = new Set<string>();

export function noteStoppedMeasuring(guardedDoc: string): void {
  const token = tokenOf(guardedDoc);
  if (token) stoppedMeasuring.add(token);
}

export function wasStoppedMeasuring(guardedDoc: string): boolean {
  const token = tokenOf(guardedDoc);
  return token !== null && stoppedMeasuring.has(token);
}

/** "Try again": the graphic's next document gets the whole time, and it is measured again. */
export function forgetStopped(guardedDoc: string): void {
  const token = tokenOf(guardedDoc);
  if (!token) return;
  stopped.delete(token);
  stoppedMeasuring.delete(token);
}
