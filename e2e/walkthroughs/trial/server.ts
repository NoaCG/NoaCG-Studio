// THE TRIAL'S OWN SERVER: the built app, the request page, and a stand-in NoaCG Bridge
// (e2e/_fakeBridge.ts) on this computer only. No clip, sound or light message leaves it.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream, existsSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page, Route } from '@playwright/test';
import { fakeBridge } from '../../_fakeBridge';
import { SERVER } from '../_server';

const APP = 4599;
const BRIDGE_PORT = 4598;
const here = fileURLToPath(new URL('.', import.meta.url));
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const read = (req: IncomingMessage) => new Promise<string>((done) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => done(s)); });

let bridge: (route: Route) => unknown = () => {};
const fresh = () => fakeBridge({ route: async (_: unknown, handler: (route: Route) => unknown) => { bridge = handler; } } as unknown as Pick<Page, 'route'>, SERVER as never);

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  if (req.method === 'POST') {
    // Only the request page may ask for these; another site's page cannot send this header.
    if (req.headers['x-trial'] !== '1') return void res.writeHead(403).end();
    const body = await read(req);
    if (path === '/trial/reset') await fresh();
    if (path === '/trial/result') writeFileSync(join(here, 'result.txt'), body);
    return void res.writeHead(204).end();
  }
  let file = path === '/' ? join(here, 'guide.html') : path === '/trial/show.json' ? join(here, 'show.json') : normalize(join(here, 'app', path));
  if (!existsSync(file) && existsSync(`${file}.html`)) file += '.html';
  if (!file.startsWith(here) || !existsSync(file) || !statSync(file).isFile()) return void res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
  createReadStream(file).pipe(res);
}).listen(APP, '127.0.0.1', () => console.log(`The trial is ready: http://127.0.0.1:${APP}\nClose this window to end it.`));

createServer(async (req: IncomingMessage, res: ServerResponse) => {
  if (req.method === 'OPTIONS') {
    return void res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Private-Network': 'true' }).end();
  }
  const body = await read(req);
  await bridge({
    request: () => ({ url: () => `http://127.0.0.1:${BRIDGE_PORT}${req.url}`, postData: () => body, headers: () => req.headers }),
    fulfill: async (r: { status: number; headers: Record<string, string>; body?: string }) => { res.writeHead(r.status, r.headers).end(r.body); },
    abort: async () => { res.destroy(); },
  } as unknown as Route);
}).listen(BRIDGE_PORT, '127.0.0.1');
await fresh();
