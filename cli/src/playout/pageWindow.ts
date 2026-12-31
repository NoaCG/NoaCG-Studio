// THE SMALL WINDOW FOR SAFARI (issue #5250, docs/BRIDGE.md §1e). Safari lets no secure page reach a
// program on the same computer. A window opened from the Bridge's own address may talk to the page
// that opened it, so the page hands its requests to this window and the window sends them on.
//
// It is a pipe and nothing else: it holds no token, keeps nothing, and answers only a page whose origin,
// as the browser says it, is exactly one this Bridge was started for. The Bridge checks that origin
// again on every request (`X-NoaCG-Page`, ./server.ts). The page's half is src/control/bridgeWindow.ts.

import { createHash } from 'node:crypto';

/** What the window greets with and the page answers with. A page and a window that name another
 *  number do not talk. */
export const WINDOW_TALK_V = 1;

// Safari slows a minimised window's timers to one in 40 seconds, but neither its messages nor a
// worker's timer (measured in 27.2), so the once-a-second greeting is timed from a worker.
const SCRIPT = `(() => {
  const TALK = { noacg: 'bridge-window', v: ${WINDOW_TALK_V} };
  const origins = JSON.parse(document.body.dataset.origins);
  const say = (text) => { document.getElementById('say').textContent = text; };
  if (!window.opener) { say('NoaCG opens this window when it needs it. You can close it.'); return; }
  let page = null;
  const letGo = () => {
    if (!page) return;
    for (const request of page.open.values()) request.abort();
    page.port.close();
    page = null;
  };
  const run = async (mine, ask) => {
    if (!ask || page !== mine) return;
    if (ask.abort !== undefined) { mine.open.get(ask.abort)?.abort(); return; }
    const { id, route, body, auth, by } = ask;
    const answer = (what, moved) => { if (page === mine) mine.port.postMessage({ id, ...what }, moved || []); };
    const plain = typeof route === 'string' && /^\\/[a-z]+(?:[-\\/][a-z]+)*$/.test(route);
    if (!plain || (body === undefined) !== (route === '/health') || !(Date.now() <= by)) { answer({ unsent: true }); return; }
    const request = new AbortController();
    mine.open.set(id, request);
    answer({ started: true });
    try {
      const headers = { 'x-noacg-page': mine.origin };
      if (body !== undefined) headers['content-type'] = 'application/json';
      if (auth) headers.authorization = auth;
      const reply = await fetch(route, {
        method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : String(body),
        signal: request.signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
      });
      const bytes = await reply.arrayBuffer();
      answer({ status: reply.status, bytes }, [bytes]);
    } catch (e) {
      answer({ failed: String((e && e.message) || e) });
    } finally {
      mine.open.delete(id);
    }
  };
  addEventListener('message', (event) => {
    const port = event.ports[0];
    if (!port || !window.opener || event.source !== window.opener || !origins.includes(event.origin)) return;
    if (!event.data || event.data.noacg !== TALK.noacg) return;
    if (event.data.v !== TALK.v) { port.postMessage({ other: TALK.v }); return; }
    letGo();
    const mine = { port, origin: event.origin, open: new Map() };
    page = mine;
    port.onmessage = (message) => void run(mine, message.data);
    port.postMessage({ ready: true });
    say('Connected to ' + new URL(event.origin).host + '. Leave this window open. You can minimise it.');
  });
  // Going away: what is running says nothing more, so the page never takes it for an answer.
  addEventListener('pagehide', letGo);
  let alone = 0;
  const clock = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 1000)'], { type: 'text/javascript' })));
  const greet = () => {
    if (!window.opener || window.opener.closed) {
      alone += 1;
      if (alone >= 3) window.close();
      return;
    }
    alone = 0;
    for (const origin of origins) window.opener.postMessage({ ...TALK, page: page !== null }, origin);
  };
  clock.onmessage = greet;
  greet();
})();`;

const STYLE = `body{margin:0;padding:20px;background:#15171c;color:#e8eaf0;font:15px/1.45 -apple-system,system-ui,sans-serif}
h1{margin:0 0 8px;font-size:16px}p{margin:0 0 8px}`;

const hash = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

/** No `Cross-Origin-Opener-Policy`, which would part the window from its page, and no
 *  `Referrer-Policy: no-referrer`, which can empty the `Origin` of the window's own requests. */
export const WINDOW_HEADERS: Readonly<Record<string, string>> = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': `default-src 'none'; script-src ${hash(SCRIPT)}; style-src ${hash(STYLE)}; connect-src 'self'; worker-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

const inAttribute = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The window's page, for the origins this Bridge was started for. */
export function windowPage(origins: readonly string[]): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>NoaCG Bridge</title><style>${STYLE}</style></head>
<body data-origins="${inAttribute(JSON.stringify(origins))}">
<h1>NoaCG Bridge</h1>
<p id="say" role="status">Connecting to the NoaCG page…</p>
<p>Click the NoaCG page to go on there.</p>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
