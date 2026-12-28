// Pictures and fonts written INTO a template's code as base64 data URLs: what an imported .html or
// SVG carries instead of files. They are media, not code, so a graphic whose code is over the limit
// only because of them has them taken out as assets, where the media limit counts them and a
// publish stores each once (control/publishParts.ts).
//
// The document a renderer builds is unchanged: it puts every asset back where its path stands
// (assetUtils.ts inlineAssetRefs), and a split that would not come back byte for byte is not made.
// A graphic within the limit is returned as it is, so its published digest never moves.

import { RECORD_CODE_LIMITS } from '../model/graphicDoc';
import { matchesOf } from '../model/regexMatches';
import type { AssetFile, SpxTemplate } from '../model/types';
import { inlineAssetRefs, isDataUrl, uniqueAssetPath } from './assetUtils';

/** The most html, css and js one graphic may carry to a production, an export or a pack. */
export const MAX_CODE_BYTES = 512 * 1024;

/** The file extension of a picture or font type, by any of the names old tools still write. */
function extensionOf(mime: string): string | null {
  const type = mime.toLowerCase();
  const image = /^image\/(?:x-)?(png|jpe?g|gif|webp|svg|avif)(?:\+xml)?$/.exec(type)?.[1];
  if (image) return image === 'jpeg' ? 'jpg' : image;
  const font = /^(?:font\/|application\/(?:x-)?font-)(woff2?|ttf|truetype|sfnt|otf|opentype)$/.exec(type)?.[1];
  if (!font) return null;
  return font.startsWith('woff') ? font : /^o/.test(font) ? 'otf' : 'ttf';
}

/** A base64 data URL as `isDataUrl` reads one. Exporters wrap the payload, and an XML parse turns
 *  the line breaks into spaces. The match may run on into an unquoted attribute's neighbour, which
 *  is harmless: what is taken out is put back verbatim. */
const EMBEDDED = /data:([a-z0-9/+.-]+);base64,[A-Za-z0-9+/=]+(?:(?:\s|&#(?:10|13|xa|xd);)+[A-Za-z0-9+/=]+)*/gi;
const MIN_LENGTH = 1024;
/** Any long picture or font data URL, in a form that can be taken out or not. */
const ANY_MEDIA = /data:(?:image|font|application\/(?:x-)?font)[^,"'()<>]{0,100},[^"'()<>]{1024,}/gi;
/** Scripts stay as written: the page's readers parse the SPX definition out of the HTML. */
const SCRIPT = /(<script\b[\s\S]*?<\/script\b[^>]*>)/i;

const bytesOf = (text: string): number => (typeof text === 'string' ? new TextEncoder().encode(text).byteLength : 0);

export function codeBytesOf(template: Pick<SpxTemplate, 'html' | 'css' | 'js'>): number {
  return bytesOf(template.html) + bytesOf(template.css) + bytesOf(template.js);
}

/** `template` with its largest embedded pictures and fonts moved into its assets, as few as bring
 *  the code within the limit (all of them when none do). `takes` says which ones may move. */
export function liftEmbeddedMedia(template: SpxTemplate, takes: (url: string) => boolean = () => true): SpxTemplate {
  let codeBytes = codeBytesOf(template);
  if (codeBytes <= MAX_CODE_BYTES) return template;

  // Odd entries are the scripts.
  const html = template.html.split(SCRIPT);
  let css = template.css;
  const uses = new Map<string, { ext: string; count: number }>();
  for (const text of [...html.filter((_, i) => i % 2 === 0), css]) {
    for (const [url, mime] of matchesOf(text, EMBEDDED)) {
      const ext = extensionOf(mime);
      if (!ext || url.length < MIN_LENGTH || !isDataUrl(url)) continue;
      const seen = uses.get(url);
      if (seen) seen.count += 1;
      else uses.set(url, { ext, count: 1 });
    }
  }

  const assets: AssetFile[] = [...template.assets];
  const bySize = [...uses].sort(([a, x], [b, y]) => b.length * y.count - a.length * x.count);
  for (const [url, { ext, count }] of bySize) {
    if (codeBytes <= MAX_CODE_BYTES) break;
    if (!takes(url)) continue;
    // The extension is in the name too: `embedded.woff` would be read inside `embedded.woff2`.
    const path = uniqueAssetPath(`embedded-${ext}.${ext}`, assets);
    assets.push({ path, data: url });
    for (let i = 0; i < html.length; i += 2) html[i] = html[i].split(url).join(path);
    css = css.split(url).join(path);
    codeBytes -= (url.length - path.length) * count;
  }

  if (assets.length === template.assets.length) return template;
  const lifted = { ...template, html: html.join(''), css, assets };
  const comesBack = (['html', 'css'] as const).every(
    (pane) => inlineAssetRefs(lifted[pane], assets) === inlineAssetRefs(template[pane], template.assets),
  );
  return comesBack ? lifted : template;
}

/** A data URL that decodes and encodes back to the same text, as a stored file must: storage, a ZIP
 *  and the content names on the server all read the payload, where an exporter's line breaks and
 *  entities would damage it or give it another name. */
function isCanonicalDataUrl(url: string): boolean {
  const payload = /^data:[a-z0-9/+.-]+;base64,([A-Za-z0-9+/]+={0,2})$/.exec(url)?.[1];
  if (!payload) return false;
  try {
    return btoa(atob(payload)) === payload;
  } catch {
    return false;
  }
}

/** `template` as a saved record keeps it: as it is while a record takes its code, else lifted as a
 *  publish lifts it, but for the pictures that would not make a sound file. */
export function liftEmbeddedMediaToKeep(template: SpxTemplate): SpxTemplate {
  if (template.html.length <= RECORD_CODE_LIMITS.html && template.css.length <= RECORD_CODE_LIMITS.css) return template;
  return liftEmbeddedMedia(template, isCanonicalDataUrl);
}

/** The pictures and fonts still written into the code, in bytes: in a script, or in a form
 *  `liftEmbeddedMedia` does not take. */
export function embeddedMediaBytes(template: Pick<SpxTemplate, 'html' | 'css' | 'js'>): number {
  return [template.html, template.css, template.js]
    .flatMap((text) => (text ?? '').match(ANY_MEDIA) ?? [])
    .reduce((sum, url) => sum + url.length, 0);
}
