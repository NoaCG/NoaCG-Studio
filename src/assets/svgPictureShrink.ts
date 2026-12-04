// SMALLER PICTURES INSIDE AN IMPORTED SVG (issue #2732).
//
// An Illustrator export embeds its placed pictures as base64 PNGs in the markup. The owner's
// 1920x1080 ticket weighed 3.5 MB, 3.3 MB of it two RGBA PNGs. That markup is inlined into the
// template HTML, so it is not an asset the cloud sync moves to storage (backend/assets.ts moves
// `template.assets` only): every byte rides in the saved record, the preview, the publish and
// every export, and the agent save door refuses a body over 4 MB (api/_lib/me/graphics.ts).
//
// So the import re-encodes each LARGE embedded PNG or JPEG as lossy WebP with alpha at quality
// 0.85: about ten times smaller on the owner's file, and the same to the eye. This departs from
// docs/SVG_IMPORT_PLAN.md §1 ("the SVG is inlined verbatim") in one place only: the bytes of a
// picture's data URL. The rules keep the departure safe:
//
//   * Only a picture over PICTURE_THRESHOLD_BYTES is touched. A small icon is not worth a lossy pass.
//   * Pixel size never changes, and nothing but the href's value is edited (a string edit on the
//     serialized markup, so attributes, ids and candidate markers stay byte for byte).
//   * The re-encode is kept ONLY if the browser really wrote WebP and it is smaller. Otherwise the
//     original stays.
//   * Every playout target renders the graphic in Chromium (CasparCG's CEF, SPX, OBS and vMix
//     browser sources, OGraf renderers, our /output page), which has decoded WebP inside SVG
//     <image> for a decade.

import { importSvgMarkup, type SvgImportResult } from './svgImport';

/** A picture below this many bytes is left as drawn. */
export const PICTURE_THRESHOLD_BYTES = 100 * 1024;

/** WebP quality: the "no visible difference" line the issue measured (996x598 RGBA: 1.6 MB to 155 KB). */
const WEBP_QUALITY = 0.85;

export interface PictureShrinkNote {
  count: number;
  fromBytes: number;
  toBytes: number;
}

/** An embedded PNG or JPEG in an href. Whitespace is allowed in the payload: some exporters wrap
 *  the base64, and the XML parser turns those line breaks into spaces. */
const EMBEDDED = /(\s(?:xlink:)?href=")data:image\/(png|jpeg);base64,([A-Za-z0-9+/=\s]+)"/g;

const base64Bytes = (b64: string): number => Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);

function decode(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function toWebp(mime: string, b64: string): Promise<string | null> {
  const img = await decode(`data:image/${mime};base64,${b64}`);
  if (!img || !img.naturalWidth || !img.naturalHeight) return null;
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);
  try {
    const out = canvas.toDataURL('image/webp', WEBP_QUALITY);
    // A browser without a WebP encoder answers with a PNG: that is not the re-encode we asked for.
    return out.startsWith('data:image/webp;base64,') ? out.slice('data:image/webp;base64,'.length) : null;
  } catch {
    return null;
  }
}

/** Re-encode the large embedded pictures of already sanitized SVG markup. `note` is null when
 *  nothing was made smaller. */
export async function shrinkSvgPictures(markup: string): Promise<{ markup: string; note: PictureShrinkNote | null }> {
  const found = Array.from(markup.matchAll(EMBEDDED));
  const done = new Map<string, string>();
  let count = 0, fromBytes = 0, toBytes = 0;
  for (const m of found) {
    const [whole, , mime] = m;
    const b64 = m[3].replace(/\s+/g, '');
    if (done.has(whole) || base64Bytes(b64) < PICTURE_THRESHOLD_BYTES) continue;
    const webp = await toWebp(mime, b64);
    if (!webp || webp.length >= b64.length) continue;
    done.set(whole, `${m[1]}data:image/webp;base64,${webp}"`);
    count += 1;
    fromBytes += base64Bytes(b64);
    toBytes += base64Bytes(webp);
  }
  if (!count) return { markup, note: null };
  return { markup: markup.replace(EMBEDDED, (whole) => done.get(whole) ?? whole), note: { count, fromBytes, toBytes } };
}

const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

/** The one line the drop shows: "Pictures made smaller: 3.3 MB → 340 KB". */
export function describePictureShrink(note: PictureShrinkNote): string {
  return `Picture${note.count === 1 ? '' : 's'} made smaller: ${size(note.fromBytes)} → ${size(note.toBytes)}`;
}

/** The SVG import with the pictures made smaller, as the studio drop takes it. The CLI scaffold
 *  (bridge/bridgeApi.ts) runs the same two steps and puts the line in its notes instead. */
export async function importSvgWithSmallerPictures(source: string): Promise<SvgImportResult> {
  const imported = importSvgMarkup(source);
  const { markup, note } = await shrinkSvgPictures(imported.markup);
  return note ? { ...imported, markup, notices: [...imported.notices, describePictureShrink(note)] } : imported;
}
