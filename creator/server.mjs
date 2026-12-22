import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { transcribe } from './transcribe.mjs';
import { storage, RequestError } from './storage.mjs';
import { discover, runAgent } from './providers.mjs';
import { authorDraft } from './author.mjs';
import { requestFor, readPlan } from './guidance.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};
async function bodyOf(req) {
  if (req.headers['content-type'] !== 'application/json') throw new RequestError('JSON required', 415);
  let size = 0;
  const chunks = [];
  for await (const part of req) {
    size += part.length;
    if (size > 32 * 1024 * 1024) throw new RequestError('Project exceeds the 32 MB local file limit.', 413);
    chunks.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError('Invalid request.');
  }
}
export async function serve({
  dir = process.env.NOACG_CREATOR_HOME || path.join(homedir(), 'NoaCG Creator', 'Projects'),
  port = 0,
} = {}) {
  const store = storage(path.resolve(dir));
  const token = randomBytes(32).toString('hex');
  let progress = '';
  let busy = false,
    host,
    origin;
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      /^\/assets\/tourWorker-[\w-]+\.js$/.test(req.url)
        ? "default-src 'none'; connect-src https: http://127.0.0.1:* http://localhost:*"
        : "default-src 'self'; frame-ancestors 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; frame-src 'self' blob: data:; connect-src 'self' data: blob: https://docs.google.com https://*.googleusercontent.com; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data: blob:; base-uri 'none'; form-action 'none'; object-src 'none'",
    );
    function json(data, status = 200) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    }
    try {
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== origin))
        throw new RequestError('Local access only.', 403);
      const route = req.url;
      if (req.method === 'GET') {
        const relative = route === '/' ? 'index.html' : route === '/bridge' ? 'bridge.html' : route.slice(1);
        if (!/^([A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+$/.test(relative) || !mime[path.extname(relative)])
          throw new RequestError('Not found', 404);
        const file = await readFile(path.join(dist, relative));
        res.writeHead(200, { 'Content-Type': mime[path.extname(relative)] });
        res.end(relative === 'index.html' ? file.toString().replace('CREATOR_BOOT_TOKEN', token) : file);
        return;
      }
      if (req.method !== 'POST' || req.headers.origin !== origin || req.headers['x-creator'] !== token)
        throw new RequestError('Please reload Creator to reconnect.', 403);
      const input = await bodyOf(req);
      if (route === '/list') return json({ projects: await store.list(), dir: path.resolve(dir) });
      if (route === '/save') return json(await store.save(input));
      if (route === '/load') return json(await store.load(input.id, input.rev));
      if (route === '/providers')
        return json({ agents: await discover(), transcription: !!process.env.OPENAI_API_KEY?.trim() });
      if (route === '/transcribe') {
        const abort = new AbortController();
        res.on('close', () => {
          if (!res.writableEnded) abort.abort();
        });
        try {
          return json(await transcribe(input, abort.signal));
        } catch (e) {
          throw new RequestError(e.message, 422);
        }
      }
      if (route === '/verify-export') {
        const { verifyExport } = await import('./verify-export.mjs');
        return json(await verifyExport(input));
      }
      if (route === '/author-status') return json({ progress });
      if (route === '/author' || route === '/ask' || route === '/test-agent') {
        if (
          route === '/test-agent' &&
          (input.consent !== true || !['codex', 'claude', 'agy'].includes(input.provider))
        )
          throw new RequestError('Testing requires an account connection and explicit consent.');
        if (busy)
          throw new RequestError('An agent is already working. Wait or stop the current request.', 409);
        if (route === '/author' && input.provider !== 'codex')
          throw new RequestError('Source authoring requires Codex with ChatGPT sign-in.');
        if (!['codex', 'codex-api', 'claude', 'agy'].includes(input.provider))
          throw new RequestError('Choose an available agent first.');
        if (input.provider === 'codex-api' && input.allowApi !== true)
          throw new RequestError('Select API billing to continue.');
        const abort = new AbortController();
        res.on('close', () => {
          if (!res.writableEnded) abort.abort();
        });
        busy = true;
        try {
          if (route === '/test-agent') {
            const answer = await runAgent({
              id: input.provider,
              signal: abort.signal,
              prompt: 'Reply with exactly NOACG_READY and nothing else. Do not use any tools.',
            });
            if (answer !== 'NOACG_READY')
              throw new RequestError(
                'Received an unexpected reply. Try again or send a normal message to verify chat access.',
              );
            return json({ verified: true });
          }
          if (route === '/author') {
            const proposal = await authorDraft(input, origin, abort.signal, (step) => {
              progress = step;
            });
            return json(proposal);
          }
          const prompt = await requestFor(input);
          let usage;
          const text = await runAgent({
            id: input.provider,
            prompt,
            signal: abort.signal,
            onUsage: (data) => {
              usage = data;
            },
          });
          return json({ plan: readPlan(text), usage });
        } catch (e) {
          throw new RequestError(e.message || "The agent couldn't complete the request.", 422);
        } finally {
          progress = '';
          busy = false;
        }
      }
      throw new RequestError('Not found', 404);
    } catch (error) {
      if (res.destroyed) return;
      if (error instanceof RequestError) return json({ error: error.message }, error.status);
      if (error.code === 'ENOENT') return json({ error: 'Requested file not found.' }, 404);
      console.error('[Creator] local operation failed:', error.code || error.name);
      json(
        { error: 'Couldn’t read or save this project. Check the project folder and available space.' },
        500,
      );
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  host = '127.0.0.1:' + server.address().port;
  origin = 'http://' + host;
  return { server, origin };
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { origin } = await serve({ port: Number(process.env.CREATOR_PORT || 4388) });
  console.log('NoaCG Creator is ready at ' + origin + '\nKeep this window open. Press Ctrl+C to stop.');
  if (!process.argv.includes('--no-open')) {
    const win = process.platform === 'win32';
    const launch = spawn(
      win ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open',
      win ? ['url.dll,FileProtocolHandler', origin] : [origin],
      { stdio: 'ignore', windowsHide: true },
    );
    launch.on('error', () => console.log('Open the address above in your browser.'));
  }
}
