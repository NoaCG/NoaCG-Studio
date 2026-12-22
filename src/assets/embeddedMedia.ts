// Pictures and fonts written INTO a template's code as base64 data URLs: what an imported .html or
// SVG carries instead of files. They are media, not code, so a graphic whose code is over the limit
// only because of them has them taken out as assets, where the media limit counts them and a
// publish stores each once (control/publishParts.ts).
//
// The document a renderer builds is unchanged: it puts every asset back where its path stands
// (assetUtils.ts inlineAssetRefs), and a split that would not come back byte for byte is not made.
// A graphic within the limit is returned as it is, so its published digest never moves.

import type { AssetFile, SpxTemplate } from '../model/types';
import { inlineAssetRefs, uniqueAssetPath } from './assetUtils';

/** The most html, css and js one graphic may carry to a production, an export or a pack. */
export const MAX_CODE_BYTES = 512 * 1024;

const EXTENSION: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/svg+xml': 'svg', 'image/avif': 'avif',
  'font/woff': 'woff', 'font/woff2': 'woff2', 'font/ttf': 'ttf', 'font/otf': 'otf',
};

/** A base64 picture or font of a kilobyte or more, its lines possibly wrapped. */
const EMBEDDED = /data:((?:image|font)\/[a-z0-9+.-]+)(?:;[a-z0-9=-]+)*;base64,[A-Za-z0-9+/=]+(?:[\r\n]\s*[A-Za-z0-9+/=]+)*/g;
const MIN_LENGTH = 1024;
/** Scripts stay as written: the page's readers parse the SPX definition out of the HTML. */
const SCRIPT = /(<script\b[\s\S]*?<\/script>)/i;

const bytesOf = (text: string): number => (typeof text === 'string' ? new TextEncoder().encode(text).byteLength : 0);

export function codeBytesOf(template: Pick<SpxTemplate, 'html' | 'css' | 'js'>): number {
  return bytesOf(template.html) + bytesOf(template.css) + bytesOf(template.js);
}

/** `template` with its largest embedded pictures and fonts moved into its assets, as few as bring
 *  the code within the limit (all of them when none do). */
export function liftEmbeddedMedia(template: SpxTemplate): SpxTemplate {
  let codeBytes = codeBytesOf(template);
  if (codeBytes <= MAX_CODE_BYTES) return template;

  // Odd entries are the scripts.
  const html = template.html.split(SCRIPT);
  let css = template.css;
  const uses = new Map<string, { mime: string; count: number }>();
  for (const text of [...html.filter((_, i) => i % 2 === 0), css]) {
    for (const [url, mime] of text.matchAll(EMBEDDED)) {
      if (url.length < MIN_LENGTH || !EXTENSION[mime]) continue;
      const seen = uses.get(url);
      if (seen) seen.count += 1;
      else uses.set(url, { mime, count: 1 });
    }
  }

  const assets: AssetFile[] = [...template.assets];
  const bySize = [...uses].sort(([a, x], [b, y]) => b.length * y.count - a.length * x.count);
  for (const [url, { mime, count }] of bySize) {
    if (codeBytes <= MAX_CODE_BYTES) break;
    const path = uniqueAssetPath(`embedded.${EXTENSION[mime]}`, assets);
    assets.push({ path, data: url });
    for (let i = 0; i < html.length; i += 2) html[i] = html[i].split(url).join(path);
    css = css.split(url).join(path);
    codeBytes -= (url.length - path.length) * count;
  }

  const lifted = { ...template, html: html.join(''), css, assets };
  const added = assets.slice(template.assets.length);
  const comesBack = inlineAssetRefs(lifted.html, added) === template.html && inlineAssetRefs(lifted.css, added) === template.css;
  return comesBack ? lifted : template;
}
