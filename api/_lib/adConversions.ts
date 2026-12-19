import { createHash, randomBytes } from 'node:crypto';
import { supabaseSecretKey } from './jobStore.js';
import { supabaseEnv, verifyUser } from './auth.js';
import { bearerToken } from './http.js';
import { checkEventsRateLimit } from './rateLimit.js';

const COOKIE = '__Host-noacg_ad';
const HOST = 'https://noacg.studio';
const COOKIE_AGE = 30 * 24 * 60 * 60;
const TOKEN_RE = /^[a-f0-9]{64}$/;
const ACTIONS = ['ad-consent', 'ad-register', 'ad-withdraw', 'ad-signout'] as const;

type Action = (typeof ACTIONS)[number];
interface AdRequest { action: Action; oppref?: unknown; campaign?: unknown; ad?: unknown }
interface Registration { event_id: string; oppref: string; registered_at: string }

export function adRequest(input: unknown): AdRequest | null {
  if (!input || typeof input !== 'object') return null;
  const body = input as Partial<AdRequest>;
  return ACTIONS.some((action) => action === body.action) ? body as AdRequest : null;
}

function campaignLabel(value: unknown): string | null {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,62}$/.test(value) ? value : null;
}

function hash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function cookieToken(req: Request): string | null {
  const token = (req.headers.get('cookie') ?? '').split(';').map(v => v.trim())
    .find(v => v.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  return token && TOKEN_RE.test(token) ? token : null;
}

function response(token?: string): Response {
  const headers = new Headers({ 'cache-control': 'no-store' });
  if (token !== undefined) {
    headers.set('set-cookie', `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${token ? COOKIE_AGE : 0}`);
    headers.set('x-noacg-ad-consent', token ? 'accepted' : 'removed');
  }
  return new Response(null, { status: 204, headers });
}

export function registrationPayload(row: Registration, validateOnly = false) {
  return {
    validate_only: validateOnly,
    events: [{
      id: row.event_id,
      type: 'registration_completed',
      timestamp_ms: Date.parse(row.registered_at),
      oppref: row.oppref,
      source_url: `${HOST}/app`,
      action_source: 'web',
      opt_out: true,
      data: { type: 'customer_action' },
    }],
  };
}

// Keep the exact opaque click reference only after the visitor has explicitly consented.
export async function handleAdRequest(req: Request, body: AdRequest): Promise<Response> {
  if (req.headers.get('origin') !== HOST || new URL(req.url).origin !== HOST) return response();
  const token = cookieToken(req);
  const blocked = req.headers.get('sec-gpc') === '1' || req.headers.get('dnt') === '1';
  const removing = body.action === 'ad-withdraw' || body.action === 'ad-signout' || blocked;
  if (!removing && checkEventsRateLimit(req)) return response();
  const env = supabaseEnv();
  const secret = supabaseSecretKey();
  const pixel = process.env.OPENAI_ADS_PIXEL_ID?.trim();
  const key = process.env.OPENAI_ADS_CONVERSION_KEY?.trim();
  if (!env || !secret || (!removing && (!pixel || !key))) return response();

  try {
    const { createClient } = await import('@supabase/supabase-js');
    const db = createClient(env.url, secret, { auth: { persistSession: false } });
    const tokenHash = token ? hash(token) : null;
    if (removing) {
      if (body.action !== 'ad-signout' || blocked) {
        const bearer = bearerToken(req);
        const user = await verifyUser(bearer);
        if (bearer && !user) return response();
        if (tokenHash) {
          const { error } = await db.from('ad_click_conversions').delete().eq('token_hash', tokenHash);
          if (error) return response();
        }
        if (user) {
          const { error } = await db.from('ad_click_conversions').delete().eq('user_id', user.userId);
          if (error) return response();
        }
      } else if (tokenHash) {
        const { error } = await db.from('ad_click_conversions').update({ oppref: null }).eq('token_hash', tokenHash);
        if (error) return response();
      }
      return response('');
    }
    if (body.action === 'ad-consent') {
      const click = body.oppref;
      if (typeof click !== 'string' || !click.trim() || click.length > 1500 || Array.from(click).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return response();
      const minted = randomBytes(32).toString('hex');
      const { error } = await db.from('ad_click_conversions').insert({
        token_hash: hash(minted), oppref: click,
        campaign_label: campaignLabel(body.campaign), ad_label: campaignLabel(body.ad),
      }, { defaultToNull: false });
      if (error) return response();
      if (tokenHash) await db.from('ad_click_conversions').update({ oppref: null }).eq('token_hash', tokenHash);
      return response(minted);
    }
    if (!tokenHash || !pixel || !key) return response();
    const user = await verifyUser(bearerToken(req));
    if (!user) return response();
    const { data, error } = await db.rpc('ad_claim_registration', { p_token_hash: tokenHash, p_user_id: user.userId });
    const row = !error && Array.isArray(data) ? data[0] as Registration | undefined : undefined;
    if (!row) return response();
    const delivery = await fetch(`https://bzr.openai.com/v1/events?pid=${encodeURIComponent(pixel)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(registrationPayload(row)),
      signal: AbortSignal.timeout(8_000),
    });
    if (delivery.ok) {
      await db.from('ad_click_conversions').update({ registration_sent_at: new Date().toISOString(), oppref: null })
        .eq('token_hash', tokenHash).eq('event_id', row.event_id);
    }
    return response();
  } catch {
    // Measurement is optional. Do not log the click ID, vendor response, token or account.
    return response();
  }
}
