// WHAT STANDS BETWEEN A PAGE AND A PROGRAM ON THE SAME COMPUTER (docs/BRIDGE.md §1b): Local Network
// Access, a permission in Chrome, Edge and Firefox, and in Safari a wall with a small window in it
// (./bridgeWindow.ts).

export type PermissionState = 'granted' | 'prompt' | 'denied' | 'unknown';

/**
 * The permission's name, newest first. The Bridge is on LOOPBACK, and both Chrome (since it split
 * the gate in two) and Firefox (153+) call that half `loopback-network`; older Chromes know only
 * the single `local-network-access`. A name a browser does not know makes `query` throw, so each
 * is tried in turn.
 */
const PERMISSION_NAMES = ['loopback-network', 'local-network-access'] as const;

/** The browsers expose the gate as an ordinary permission, so a surface can say what stands in
 *  the way BEFORE making a call that would otherwise hang. A browser that knows none of the
 *  names answers 'unknown', which is the honest answer for it. */
export async function localNetworkPermission(): Promise<PermissionState> {
  const q = navigator.permissions as unknown as {
    query(d: { name: string }): Promise<{ state: PermissionState }>;
  } | undefined;
  for (const name of PERMISSION_NAMES) {
    try {
      const status = await q!.query({ name });
      return status.state;
    } catch {
      // Not a name this browser knows; try the next one.
    }
  }
  return 'unknown';
}

/** Firefox, by its user agent. Only used to word a sentence: Firefox names the prompt
 *  differently, and on a profile that forgets site settings it asks again per tab. */
export function isFirefox(userAgent = navigator.userAgent): boolean {
  return /\bFirefox\//.test(userAgent) && !/\bSeamonkey\//i.test(userAgent);
}

/** Safari, by its user agent: the one engine that refuses a secure page reaching loopback with
 *  no permission to grant. Every Chromium and Firefox UA also says "Safari", hence the rest. */
export function isSafari(userAgent = navigator.userAgent): boolean {
  return /\bSafari\//.test(userAgent) && !/\b(Chrome|Chromium|CriOS|Edg|EdgiOS|FxiOS|Firefox|OPR)\//.test(userAgent);
}

/**
 * A loopback or LAN hostname. Every branch is ANCHORED at both ends on purpose: a prefix match
 * would read `localhost.evil.example` and `10.0.0.1.evil.example` - both ordinary public names -
 * as local, and then quietly withhold the one diagnosis that would have explained the failure.
 */
function isPrivateHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1') return true;
  return (
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^169\.254\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

/**
 * Whether the permission can even be the problem here. Measured: a page already on a loopback
 * or LAN address reaches a loopback Bridge with nothing granted, so offering that diagnosis
 * there would be a lie. Only a PUBLIC origin (the hosted studio) is gated.
 */
export function localNetworkGateApplies(pageOrigin: string, bridgeUrl: string): boolean {
  try {
    const page = new URL(pageOrigin);
    const bridge = new URL(bridgeUrl);
    if (!isPrivateHostname(bridge.hostname)) return false; // the Bridge is not on a local address
    return !isPrivateHostname(page.hostname);
  } catch {
    return false;
  }
}
