import type { CSSProperties } from 'react';
import type { GraphicBox } from '../../preview/frameGraphic';

/** The part of a graphic its picture shows: null for all of it, 'nothing' where none of its values was
 *  found. */
export type PictureView = GraphicBox | null | 'nothing';

/** The size of the picture's place, as its style. */
export const placeStyle = (view: PictureView | undefined, canvas: { width: number; height: number }): CSSProperties =>
  view === 'nothing' ? { height: 0 } : { aspectRatio: Math.max(view ? view.w / view.h : 0, canvas.width / canvas.height), minHeight: 120, maxHeight: 560 };
