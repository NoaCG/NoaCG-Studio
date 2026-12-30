// The bench browser: one headless Chromium per process, and the CONTAINED context the bridge
// page and every screenshot page run in.
//
// The bridge's validator EXECUTES the agent's template (the runtime bench mounts it in an iframe
// it reads directly), so the execution environment is the boundary. The recipe, in order
// (docs/AGENT_CLI.md "Containment"): a fresh, non-persistent context that holds no session and no
// key; a request allowlist - the app origin's GET requests outside /api/, plus whatever the caller
// mounts itself (a package under /__noacg-package/) - and everything else aborted; every
// WebSocket closed; service workers blocked; no downloads, no permissions, no CSP bypass; popups
// closed on arrival; an outer timeout that hard-closes the context when a template spins. The
// browser itself has network limits too (`LIMITS`, `onlyTo`).
//
// Residual, stated rather than hidden: a template can still burn CPU inside its budget, and GPU
// exhaustion is not bounded here.

// TYPE-ONLY, deliberately. Evaluating `playwright-core` costs 69 MB of RSS (measured 2026-09-02,
// https://github.com/NoaCG/NoaCG-Studio/blob/4e81a1225298f48fd6a80d45d83e3f9f64e26536/docs/backlog/cli-mcp-startup-weight.md), and this module is reached at STARTUP by `mcp.ts` and
// `index.ts` for `closeBrowser` alone. A value import here made every MCP session - including
// every session that never opens a browser - pay for Chromium's driver before serving a request.
// Types are erased at compile time; the module itself is loaded in `launchBrowser`, where it is
// used. Do not "tidy" this back into a static import.
import { connect, isIP } from 'node:net';
import { connect as connectTls } from 'node:tls';
import type { Browser, BrowserContext, LaunchOptions, Page, Request } from 'playwright-core';
import { browserExecutable } from './config.js';
import type { KeptPage } from './keptPage.js';

let browser: Browser | null = null;
let launching: Promise<Browser> | null = null;
let launchedWith = '';

/** The browser's own network limits, the same as those of NoaCG Creator's window. Of a switch given twice the
 *  browser reads the last, so Playwright's values stand in ours. One of them has two names among versions. */
const LIMITS = [
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--enable-features=CDPScreenshotNewSurface,NoStatePrefetchHoldback',
  '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4,dnsPrefetchingEnabled=false',
];

/** Launch (once) the Chromium the CLI drives: NOACG_BROWSER, else the system Chrome/Edge, else
 *  a Playwright-installed Chromium. Calls that come while it starts wait for the same one: a second
 *  would be out of reach of `closeBrowser`. */
export async function launchBrowser(limits = START_MS): Promise<Browser> {
  return browser ?? (launching ??= launch(limits).finally(() => { launching = null; }));
}

/** So long a browser may take until it answers, and so long when it is started once more. The slowest very first
 *  start on ten fresh Windows computers took at most 16 s. */
const START_MS = { first: 30_000, again: 60_000 };

/** A browser that is on this computer and did not start: installing one would not help. */
export class BrowserDidNotStart extends Error {
  readonly said: string;
  /** What helps, when `what` is to be done again. */
  readonly way: (what: string) => string;
  constructor(label: string, details: string, silent = false) {
    const said = `${label} is installed but could not start here. ${silent ? 'It started and did not answer.' : 'A sandbox around the agent usually does this.'}`;
    super(`${said} ${silent ? 'Close other programs or restart the computer, then try again.' : "Run the command outside it, with the user's permission."}\n${details}`);
    this.said = said;
    this.way = (what) => (silent ? `Close other programs or restart the computer, then run ${what} again.` : `Ask the user to let \`noacg ${what}\` run outside it, then run ${what} again.`);
  }
}

/** Playwright's ways to say that a browser is not on this computer. */
const NOT_FOUND = /is not found at|Executable doesn't exist|is not supported on/;

async function launch(limits: typeof START_MS): Promise<Browser> {
  // The one place Playwright is genuinely needed, so the one place it is loaded.
  const { chromium } = await import('playwright-core');
  const exe = browserExecutable();
  const attempts: Array<{ label: string; opts: LaunchOptions }> = exe
    ? [{ label: `NOACG_BROWSER (${exe})`, opts: { executablePath: exe } }]
    : [
        { label: 'Google Chrome', opts: { channel: 'chrome' } },
        { label: 'Microsoft Edge', opts: { channel: 'msedge' } },
        { label: 'Chromium (Playwright)', opts: {} },
      ];
  const errors: Array<{ label: string; said: string; silent: boolean }> = [];
  // Playwright ends a browser that is over its time, and none but the one it started itself. It first asks
  // for up to half a minute, and a process that ends before that kills it (`browserLeft`).
  const start = (opts: LaunchOptions, timeout: number) => chromium.launch({ headless: true, args: LIMITS, ...opts, timeout });
  const silent = (e: unknown) => {
    const was = e instanceof Error && e.name === 'TimeoutError';
    left ||= was;
    return was;
  };
  let again = false;
  for (const attempt of attempts) {
    try {
      browser = await start(attempt.opts, limits.first).catch((e) => {
        // Once in all: who waits for this must not wait twice for every browser on the computer.
        if (!silent(e) || again) throw e;
        again = true;
        process.stderr.write(`Browser: ${attempt.label} did not answer within ${limits.first / 1000} s, so it is started once more\n`);
        return start(attempt.opts, limits.again);
      });
      launchedWith = attempt.label;
      return browser;
    } catch (e) {
      errors.push({ label: attempt.label, said: e instanceof Error ? e.message.split('\n')[0] : String(e), silent: silent(e) });
    }
  }
  throw noBrowser(errors, !!exe);
}

/** Why no browser started. `named`: NOACG_BROWSER, which may name a file that is no browser, so only
 *  the known ones and one that ran without a word count as installed. Pure. */
export function noBrowser(errors: ReadonlyArray<{ label: string; said: string; silent?: boolean }>, named: boolean): Error {
  const details = errors.map((e) => `  - ${e.label}: ${e.said}`).join('\n');
  const installed = errors.find((e) => e.silent || (!named && !NOT_FOUND.test(e.said)));
  if (installed) return new BrowserDidNotStart(installed.label, details, installed.silent);
  return new Error(
    'No Chromium found to run the bench in. Install Google Chrome or Microsoft Edge, run ' +
      `\`npx playwright install chromium\`, or point NOACG_BROWSER at a Chromium executable.\n${details}`,
  );
}

/** What `launchBrowser` picked, for `noacg doctor`. */
export function browserLabel(): string {
  return launchedWith;
}

/** So long the browser may take to end. The work is done by then, and a report is already out. */
const CLOSE_MS = 5_000;
let left = false;

/** Ends the browser. A program that it started (an updater, say) can outlive it and keep its output open,
 *  and Playwright waits for that to close, without an end when the program left the browser's group. */
export async function closeBrowser(): Promise<void> {
  const b = browser ?? (await launching?.catch(() => null));
  browser = null;
  if (b && !(await soon(b.close()))) left = true;
}

/** Whether a browser did not end in its time. It then keeps this process alive, so whoever is done says
 *  `process.exit`, at which Playwright kills it and removes its profile. */
export const browserLeft = (): boolean => left;

/** Waits for something to close, and says whether it did in time. */
async function soon(closing: Promise<void>): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), CLOSE_MS)));
  try {
    return await Promise.race([closing.then(() => true, () => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Where the pages of one session come from. Every context of the session shares it, so all of them
 *  read one version of the page and know when it broke off. */
export interface Site {
  origin: string;
  /** Answers every request to `origin` in place of the network. */
  kept?: KeptPage;
  /** The first request to `origin` that did not get through, once there was one. */
  broke?: string;
  /** Whether this computer reaches `origin` without a proxy. Asked once. */
  direct?: Promise<boolean>;
  /** Another limit than SILENT_MS, for a test. */
  silentMs?: number;
}

/** So long the site may give no sign of life while a part of its page is outstanding. It is as long as
 *  opening the page may take (bridgeClient.ts). */
const SILENT_MS = 30_000;

/** The site could not be reached, or stopped answering while its page was in use. */
export class SiteUnreachable extends Error {}

export interface BenchContext {
  context: BrowserContext;
  /** Open a page the CLI OWNS (not closed as a popup). */
  newPage(): Promise<Page>;
  /** Admit one more URL pattern (a package the CLI mounts itself). */
  allow(pattern: RegExp): void;
  /** Throws once a part of the site's page did not get through: what the page says then is no verdict. */
  unbroken(): void;
  /** Waits for the parts of the site's page that are on their way now: until then there is no verdict either. */
  arrived(): Promise<void>;
  close(): Promise<void>;
}

/** So long the site may take to answer whether it is reached without a proxy. */
const DIRECT_MS = 3_000;

/** Does a connection of this computer's own reach the site? Not on a network that lets everything through
 *  a proxy of its own only, and there the browser has to keep the proxy it finds in the system. */
function reachesDirectly(origin: string): Promise<boolean> {
  const { protocol, hostname, port } = new URL(origin);
  const host = hostname.replace(/^\[|\]$/g, '');
  const secure = protocol === 'https:';
  return new Promise((resolve) => {
    const socket = secure ? connectTls({ host, port: Number(port) || 443, ...(isIP(host) ? {} : { servername: host }) }) : connect({ host, port: Number(port) || 80 });
    const said = (reached: boolean) => {
      socket.destroy();
      resolve(reached);
    };
    socket.setTimeout(DIRECT_MS, () => said(false));
    socket.once(secure ? 'secureConnect' : 'connect', () => said(true));
    socket.on('error', () => said(false));
  });
}

/** The proxy of a contained context, so that it connects to the site alone: everything else goes to an address
 *  that nobody answers, other ports of this computer included. A kept page asks nothing of the network. */
async function onlyTo(site: Site): Promise<{ server: string; bypass: string } | undefined> {
  const nowhere = { server: 'http://127.0.0.1:9', bypass: '<-loopback>' };
  if (site.kept) return nowhere;
  if (!(await (site.direct ??= reachesDirectly(site.origin)))) return undefined;
  const { protocol, hostname, port } = new URL(site.origin);
  return { ...nowhere, bypass: `<-loopback>,${hostname}:${port || (protocol === 'https:' ? 443 : 80)}` };
}

/**
 * A contained context for `from`, an origin or the session's Site. `extraAllow` patterns are tested
 * against the full URL and admit requests the origin rule would refuse (the CLI's own package mount,
 * for instance).
 */
export async function newBenchContext(b: Browser, from: string | Site, extraAllow: RegExp[] = [], scale = 1): Promise<BenchContext> {
  const site: Site = typeof from === 'string' ? { origin: from } : from;
  const origin = new URL(site.origin).origin;
  const allowed: RegExp[] = [...extraAllow];
  const proxy = await onlyTo(site);
  const context = await b.newContext({
    ...(proxy && { proxy }),
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: scale,
    serviceWorkers: 'block',
    acceptDownloads: false,
    permissions: [],
    bypassCSP: false,
    javaScriptEnabled: true,
  });
  // No graphic talks to another computer here, and a verdict is the same on every network.
  await context.addInitScript(() => ['RTCPeerConnection', 'webkitRTCPeerConnection'].forEach((name) => Reflect.deleteProperty(globalThis, name)));
  // On a network that swallows requests nothing fails: a part of the page just never comes, and whoever
  // waits for it waits without an end. A slow site is not silent, and neither is one that a graphic asks
  // for more than it can answer at once: every answer, and every piece of one, starts the time anew.
  const outstanding = new Set<Request>();
  const limit = () => site.silentMs ?? SILENT_MS;
  let quiet: NodeJS.Timeout | undefined;
  let signs = 0;
  let closed = false;
  // A frame that is gone takes its requests along, not always with a word.
  const waited = () => {
    for (const request of outstanding) if (request.frame().isDetached() || request.frame().page().isClosed()) outstanding.delete(request);
    return outstanding.size > 0;
  };
  const listen = () => {
    clearTimeout(quiet);
    quiet = outstanding.size && !closed ? setTimeout(() => void silent(), limit()) : undefined;
  };
  const heard = (request: Request, done = true) => {
    if (!outstanding.has(request)) return;
    signs += 1;
    if (done) outstanding.delete(request);
    listen();
  };
  // A large part on a slow line can take longer than the limit, and only the bytes say that it is coming.
  const hearBytes = async (page: Page) => {
    const session = await context.newCDPSession(page);
    const ofSite = new Set<string>();
    session.on('Network.requestWillBeSent', ({ requestId, request }) => {
      if (request.url.startsWith(`${origin}/`)) ofSite.add(requestId);
    });
    session.on('Network.dataReceived', ({ requestId }) => {
      if (!ofSite.has(requestId)) return;
      signs += 1;
      if (outstanding.size) listen();
    });
    await session.send('Network.enable');
  };
  const silent = async () => {
    const before = signs;
    if (!waited()) return listen();
    const [request] = outstanding;
    // A graphic that blocks its page keeps the answers from being heard too, and that is no silence of the
    // site: then this waits as well, and the time limit of the check says what is wrong.
    const listening = await request.frame().page().evaluate(() => true).catch(() => false);
    // What it held back is heard within this moment.
    await new Promise((next) => setTimeout(next, 1000));
    if (closed || !listening || signs !== before || !outstanding.has(request)) return listen();
    site.broke ??= `${request.url()}: no answer for ${Math.round(limit() / 1000)} s`;
    await context.close().catch(() => undefined);
  };
  await context.route('**/*', (route) => {
    const request = route.request();
    let url: URL;
    try {
      url = new URL(request.url());
    } catch {
      return route.abort('blockedbyclient');
    }
    const sameOrigin = url.origin === origin && request.method() === 'GET' && !url.pathname.startsWith('/api/');
    const mounted = allowed.some((re) => re.test(url.href));
    if (!sameOrigin && !mounted) return route.abort('blockedbyclient');
    if (!site.kept) {
      // The page itself has the time limit of whoever opens it.
      if (!mounted && !request.isNavigationRequest()) {
        outstanding.add(request);
        if (!quiet) listen();
      }
      return route.continue();
    }
    const file = site.kept.files.get(url.pathname);
    return route.fulfill(file ? { status: 200, headers: file.headers, body: file.body } : { status: 404, body: '' });
  });
  // A part of the page that is lost on the way (a font, code it loads later) leaves no trace in a
  // verdict: the graphic is judged, or written, without it. What was cancelled or refused here is no
  // such loss, nor what a graphic asks for too often at once, and a 404 says something about the graphic.
  const lost = (url: string, why: string) => {
    if (!site.kept && url.startsWith(`${origin}/`)) site.broke ??= `${url}: ${why}`;
  };
  context.on('requestfailed', (request) => {
    heard(request);
    const why = request.failure()?.errorText ?? '';
    if (!/ERR_(ABORTED|BLOCKED_BY_|FAILED|INSUFFICIENT_RESOURCES)|^csp$/.test(why)) lost(request.url(), why);
  });
  context.on('requestfinished', (request) => heard(request));
  context.on('response', (response) => {
    // A video is read as it plays, so its request can stay open.
    heard(response.request(), response.request().resourceType() === 'media');
    const status = response.status();
    if (status === 403 || status === 429 || status >= 500) lost(response.url(), `HTTP ${status}`);
  });
  await context.routeWebSocket(/.*/, (ws) => ws.close());
  const own = new Set<Page>();
  context.on('page', (page) => {
    // A popup the template opened - not one of ours. Close it.
    setTimeout(() => {
      if (!own.has(page)) page.close().catch(() => undefined);
    }, 0);
  });
  return {
    context,
    async newPage() {
      const page = await context.newPage();
      own.add(page);
      if (!site.kept) await hearBytes(page);
      return page;
    },
    allow(pattern) {
      allowed.push(pattern);
    },
    unbroken() {
      if (site.broke) throw new SiteUnreachable(`No NoaCG bridge at ${site.origin}/bridge any more: it could not be reached while it was in use (${site.broke}). Nothing was judged, so run it again.`);
    },
    async arrived() {
      const now = [...outstanding];
      for (const end = Date.now() + limit() * 2; !site.broke && !closed && Date.now() < end && waited() && now.some((request) => outstanding.has(request)); ) await new Promise((next) => setTimeout(next, 50));
    },
    async close() {
      closed = true;
      clearTimeout(quiet);
      await soon(context.close());
    },
  };
}

/** Race a promise against a hard deadline; on expiry, run `onExpire` (close the context) and
 *  reject with a readable message naming what was waited for. */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string, onExpire?: () => Promise<void> | void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Said before the clean-up: closing the page fails the waiting call with "Target page, context
      // or browser has been closed", and that used to be all anyone read.
      reject(new Error(`${label} did not finish within ${Math.round(ms / 1000)} s - the template may be blocking its main thread (a busy wait at load, or a value that makes it draw too much).`));
      void Promise.resolve(onExpire?.()).catch(() => {});
    }, ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer)) as Promise<T>;
}
