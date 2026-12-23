// Shared HTTP plumbing for the render API. Handlers are standard fetch-style
// (Request -> Response), so the same modules run on Vercel and under the Vite dev
// middleware (scripts/renderDevPlugin.mjs). Files under api/_lib are not routed.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { RenderApiError } from '../../src/render/types.js';

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export function apiError(
  code: RenderApiError['error']['code'],
  message: string,
  status: number,
  extra: Partial<RenderApiError['error']> = {},
  headers: Record<string, string> = {},
): Response {
  return json({ error: { code, message, ...extra } } satisfies RenderApiError, status, headers);
}

export function methodGuard(req: Request, method: string): Response | null {
  return req.method === method ? null : apiError('invalid', `${req.method} not allowed`, 405);
}

/** The raw body, refused (`code: 'too_large'`) as soon as it is over `maxBytes`. */
export async function readBody(req: Request, maxBytes: number): Promise<Uint8Array> {
  const tooLarge = (): Error =>
    Object.assign(new Error(`request body exceeds ${Math.round(maxBytes / 1e6)} MB`), { code: 'too_large' });
  const declaredLength = Number(req.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) throw tooLarge();

  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export async function readJson<T>(req: Request, maxBytes: number): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await readBody(req, maxBytes))) as T;
}

export function bearerToken(req: Request): string | null {
  const h = req.headers.get('authorization') ?? '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1].trim() : null;
}

// ── Secrets ───────────────────────────────────────────────────────────────────

export function newSecret(): string {
  return randomBytes(32).toString('hex');
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Constant-time compare of a presented secret against a stored sha256 hash. */
export function secretMatches(presented: string | null, storedHash: string): boolean {
  if (!presented) return false;
  const a = Buffer.from(sha256(presented), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Salted hash of the caller's IP — the anonymous quota principal. Never store raw IPs. */
export function ipHash(req: Request): string {
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    req.headers.get('x-real-ip') ||
    'local';
  return sha256(ip + (process.env.IP_HASH_SALT ?? 'noacg-dev-salt'));
}
