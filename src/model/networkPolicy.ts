// THE CONTENT-SECURITY-POLICY OF A FRAME WE CONFINE. Two frames run code we did not write: the host
// document of an imported OGraf package on the output stage (control/ografHost.ts), and the bench
// that checks what a community graphic asks for (validation/networkGuard.ts). Each says what it may
// load; what both refuse, and what may stand in the policy as a folder, is decided here, so a
// hardening fix reaches both. It lives in model/ because neither of the two may import the other.
//
// Pure, and no imports, so a node test loads it as it is.

/** What a confined frame may load beyond its own inline code: CSP sources per kind of file. */
export interface AllowedSources {
  script?: string[];
  style?: string[];
  img?: string[];
  font?: string[];
  media?: string[];
  /** Nothing named is `'none'`: the frame fetches nothing. */
  connect?: string[];
}

/**
 * Everything is refused but what `allowed` names. Inline script and style and eval stay allowed:
 * they are the frame's own code and fetch nothing. Workers are refused outright (`worker-src` would
 * otherwise fall back to `script-src`), and frames, manifests and prefetches by `default-src 'none'`.
 */
export function confinedNetworkPolicy(allowed: AllowedSources): string {
  const list = (name: string, always: string[], extra: string[] = []) =>
    `${name} ${[...always, ...extra].join(' ') || "'none'"}`;
  return [
    "default-src 'none'",
    list('script-src', ["'unsafe-inline'", "'unsafe-eval'"], allowed.script),
    list('style-src', ["'unsafe-inline'"], allowed.style),
    list('img-src', [], allowed.img),
    list('font-src', [], allowed.font),
    list('media-src', [], allowed.media),
    list('connect-src', [], allowed.connect),
    "worker-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
}

/**
 * A folder as a CSP source: an absolute http(s) URL ending in '/', which matches that path and
 * below, with nothing in it that could end the source expression or the directive early. Throws,
 * naming the URL as `what`, on one the policy cannot express: a query or a fragment is refused
 * rather than dropped, because the caller meant another address than the policy would allow.
 */
export function cspFolder(folder: string, what: string): string {
  const url = new URL(folder);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`${what} must be http(s): ${folder}`);
  if (url.search || url.hash) throw new Error(`${what} carries a query or fragment: ${folder}`);
  const href = `${url.origin}${url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`}`;
  if (/[\s;,'"]/.test(href)) throw new Error(`${what} is not a plain URL: ${folder}`);
  return href;
}
