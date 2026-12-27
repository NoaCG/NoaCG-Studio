// THE PICTURE TYPED ON, in a place of its own: code that is gone after a deploy, or a fault while it
// draws, costs the picture alone, and the boxes below it go on (docs/work-specs/type-on-graphic/spec.md).
//
// The place is there from the start and keeps its height, so that no box moves under a press, and the
// picture is loaded once its cue has been open for a moment: rows chosen quickly load nothing.

import { Component, lazy, Suspense, useEffect, useRef, useState, type ComponentProps, type CSSProperties } from 'react';
import { pictureTrial, showPicture } from '../../model/pictureTrial';
import type { GraphicBox } from '../../preview/frameGraphic';

const PictureEditor = lazy(() => import('./PictureEditor'));

/** The part of a graphic its picture shows: null for all of it, 'nothing' where none of its values was
 *  found. Kept for the page, by graphic, so that it opens again at the height it had; that nothing was
 *  found is by cue, as another cue may have values to show. */
export type PictureView = GraphicBox | null | 'nothing';
const views = new Map<string, PictureView>();

/** The size of the picture's place, as its style. */
export const placeStyle = (view: PictureView | undefined, canvas: { width: number; height: number }): CSSProperties =>
  view === 'nothing' ? { height: 0 } : { aspectRatio: Math.max(view ? view.w / view.h : 0, canvas.width / canvas.height), minHeight: 120, maxHeight: 560 };

type Props = Omit<ComponentProps<typeof PictureEditor>, 'view' | 'onView' | 'onSilent'> & { graphic: string; cue: string };

function AfterAMoment({ graphic, cue, ...props }: Props) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => views.get(cue) ?? views.get(graphic));
  /** What the picture turned out to be is known: from then on its place stays as it is. */
  const known = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => setOpen(true), 500);
    return () => clearTimeout(timer);
  }, []);
  const place = <EmptyPlace view={view} template={props.template} />;
  return open ? (
    <Suspense fallback={place}>
      <PictureEditor {...props} view={view} onSilent={() => showPicture(graphic, false)} onView={(next, still) => {
        if (next !== 'nothing') {
          views.set(graphic, next);
          views.delete(cue);
        } else if (!known.current) views.set(cue, next);
        if (!known.current && (view === undefined || next === 'nothing')) setView(still ? view ?? null : next);
        known.current = true;
      }} />
    </Suspense>
  ) : place;
}

const EmptyPlace = ({ view, template, words }: { view?: PictureView; template: Props['template']; words?: string }) => (
  <div className="pic-editor" hidden={view === 'nothing'} style={placeStyle(view, template.resolution)}>{words && <p role="status">{words}</p>}</div>
);

export class PictureSlot extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error): void {
    console.error('[picture editor] stopped:', error);
  }

  render() {
    if (!pictureTrial || this.props.fields.length === 0) return null;
    return this.state.failed ? <EmptyPlace view={views.get(this.props.graphic)} template={this.props.template} words="The picture could not be shown. Change the values below." /> : <AfterAMoment {...this.props} />;
  }
}
