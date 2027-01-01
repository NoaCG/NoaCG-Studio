// Pictures by name in a page that has no images/ folder beside it: the srcdoc preview and output,
// and every single-file export.
//
// A field for a picture holds a PATH ("images/economy.webp"), and so does each cue of the rundown.
// Inlining turns the paths that stand in the markup into data: URLs, but a path that arrives at
// runtime, with Take or Update, names a file that is not there: on air, a broken picture.

import { isDataUrl, isImageAsset } from './assetUtils';
import type { AssetFile } from '../model/types';

/** A script that swaps a known path for the picture's own bytes the moment it is written into an
 *  <img> (src) or an SVG picture slot (<image>, href). Empty when there is nothing to swap.
 *  `readable` leaves the map on `window.noacgPictures`, for the preview document's own scripts. */
export function namedPicturesTag(id: string, assets: AssetFile[], readable = false): string {
  const map = Object.fromEntries(assets.filter((a) => isDataUrl(a.data)).map((a) => [a.path, a.data as string]));
  if (!Object.keys(map).length) return '';
  // The tag is put into the page as markup. "$" is written as an escape so that no replacement reads it as a pattern.
  const json = JSON.stringify(map).replace(/</g, '\\u003c').replace(/\$/g, '\\u0024');
  return `<script id="${id}">
(function () {
  var MAP = ${json};
${readable ? '  window.noacgPictures = MAP;\n' : ''}  function fix(el) {
    var attr = el.tagName === 'IMG' ? 'src' : 'href';
    var src = el.getAttribute(attr);
    if (!src) return;
    var clean = src.replace(/^\\.\\//, '');
    if (MAP[clean]) el.setAttribute(attr, MAP[clean]);
  }
  function isPic(el) { return el.tagName === 'IMG' || el.tagName === 'image'; }
  new MutationObserver(function (muts) {
    muts.forEach(function (m) {
      if (m.type === 'attributes' && isPic(m.target)) fix(m.target);
      if (m.addedNodes) m.addedNodes.forEach(function (n) {
        if (n.tagName && isPic(n)) fix(n);
        else if (n.querySelectorAll) n.querySelectorAll('img, image').forEach(fix);
      });
    });
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'href'] });
})();
</script>\n`;
}

/** The pictures that such a script carries, for the import of a single file: nothing else in that file
 *  holds the ones that are not on show. A file from anywhere can say it is one, so only pictures count. */
export function namedPicturesIn(script: string): AssetFile[] {
  const json = /^\s*var MAP = (\{.*\});$/m.exec(script)?.[1];
  if (!json) return [];
  try {
    return Object.entries(JSON.parse(json) as Record<string, unknown>).flatMap(([path, data]) =>
      typeof data === 'string' && /^images\/(?!.*\.\.)/.test(path) && isImageAsset(path) && /^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/]+=*$/.test(data) ? [{ path, data }] : []);
  } catch {
    return [];
  }
}
