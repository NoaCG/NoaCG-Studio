// WHETHER THE BACKEND CAN BE REACHED AT ALL, whatever state it is in (#4830,
// docs/work-specs/live-publishing/evidence/fix-4830.md L3). The health address does not use the
// database, and `no-cors` lets a gateway's error page without CORS headers count: any response
// means the connection works. Only silence, no network, or a page that forbids being read from another
// site (Cross-Origin-Resource-Policy, which a browser reports like silence) is a no.

import { loadBackendConfig } from './config';

export async function backendReachable(withinMs: number): Promise<boolean> {
  const { url } = loadBackendConfig();
  if (!url) return true; // Nothing to ask: decides nothing.
  const cut = new AbortController();
  const timer = setTimeout(() => cut.abort(), withinMs);
  try {
    await fetch(`${url.replace(/\/+$/, '')}/auth/v1/health`, { mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: cut.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
