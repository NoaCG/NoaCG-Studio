import type { CSSProperties } from 'react';
import type { GraphicBox, GraphicFraming } from '../../preview/frameGraphic';

/** The part of a graphic its picture shows: null for all of it, 'nothing' where none of its values was
 *  found. */
export type PictureView = GraphicBox | null | 'nothing';

export const NOTHING = 'Nothing on the graphic to type on here. Use the boxes below.';
export const SILENT_WORDS = 'The picture is not answering. Change the values below.';

interface Size {
  width: number;
  height: number;
}

/** How large a graphic is drawn at most, as a share of its size on a screen of 1080 lines: a small one is
 *  read and typed on well, and takes no more of the page than that. */
const LARGEST = 0.6;
const largest = (canvas: Size) => (LARGEST * 1080) / Math.min(canvas.width, canvas.height);

/** The size of the picture's place, as its style: around the graphic's own part, never higher than the
 *  whole canvas would be. The width it may take is the stylesheet's (`.pic-editor`). */
export function placeStyle(view: PictureView | undefined, canvas: Size): CSSProperties {
  if (view === 'nothing') return {}; // one line high, by the stylesheet
  const whole = canvas.width / canvas.height;
  if (!view) return { aspectRatio: whole, maxHeight: 560 };
  // A small one keeps room to type in beside it.
  const wide = Math.max(view.w * largest(canvas), 280);
  const shape = wide / (view.h * largest(canvas));
  return { aspectRatio: shape, maxHeight: 560, '--own': `${wide}px`, '--share': Math.min(1, shape / whole) } as CSSProperties;
}

/** The graphic in its place. The part to show has its margin already, so it fills the place made for it. */
export function framePicture(box: GraphicBox | null, canvas: Size, place: Size): GraphicFraming {
  const { x, y, w, h } = box ?? { x: 0, y: 0, w: canvas.width, h: canvas.height };
  const fit = Math.min(place.width / w, place.height / h);
  return { scale: box ? Math.min(fit, largest(canvas)) : fit, tx: canvas.width / 2 - (x + w / 2), ty: canvas.height / 2 - (y + h / 2) };
}

/** The part to show when the graphic has grown past it, as with a longer name: null while it has not. */
export function grown(box: GraphicBox | null, now: GraphicBox): GraphicBox | null {
  if (!box) return null;
  const x = Math.min(box.x, now.x);
  const y = Math.min(box.y, now.y);
  const w = Math.max(box.x + box.w, now.x + now.w) - x;
  const h = Math.max(box.y + box.h, now.y + now.h) - y;
  return w - box.w < 1 && h - box.h < 1 ? null : { x, y, w, h };
}
