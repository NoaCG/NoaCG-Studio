// THE PICTURE TYPED ON, in a place of its own: code that is gone after a deploy, or a fault while it
// draws, costs the picture alone, and the boxes below it go on (docs/work-specs/type-on-graphic/spec.md).
//
// The place is there from the start and keeps its height, so that no box moves under a press, and the
// picture is loaded once its cue has been open for a moment: rows chosen quickly load nothing.

import { Component, lazy, Suspense, useEffect, useRef, useState, type ComponentProps } from 'react';
import { pictureTrial } from '../../model/pictureTrial';
import { NOTHING, placeStyle, SILENT_WORDS, type PictureView } from './picturePlace';

const PictureEditor = lazy(() => import('./PictureEditor'));

/** Kept for the page, by graphic, so that it opens again at the size it first had, whatever its texts have
 *  grown to since; one whose design has changed is measured anew. That nothing was found is by cue and its
 *  values, as others may be drawn. */
const sizes = new Map<string, { view: PictureView; html: string; css: string }>();
const nothing = new Map<string, string>();

const sizeOf = (graphic: string, { html, css }: Props['template']) => {
  const kept = sizes.get(graphic);
  return kept && kept.html === html && kept.css === css ? kept.view : undefined;
};

type Props = Omit<ComponentProps<typeof PictureEditor>, 'view' | 'none' | 'onView'> & { graphic: string; cue: string; stopped: boolean };

const drawnBy = ({ template, values }: Props) => JSON.stringify([values, template.html, template.css]);
const viewOf = (props: Props): PictureView | undefined => (nothing.get(props.cue) === drawnBy(props) ? 'nothing' : sizeOf(props.graphic, props.template));

/** `seen`: how the place stands, and `onSeen` how it stands from now on, for whatever takes the picture's turn in it. */
function AfterAMoment({ seen, onSeen, ...own }: Props & { seen: PictureView | undefined; onSeen: (view: PictureView) => void }) {
  const { graphic, cue, ...props } = own;
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(seen);
  const stand = (next: PictureView) => {
    setView(next);
    onSeen(next);
  };
  /** None of its values was found: the place keeps its height and says so. */
  const [none, setNone] = useState(view === 'nothing');
  /** What the picture turned out to be is known: from then on its place stays as it is. */
  const known = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => setOpen(true), 500);
    return () => clearTimeout(timer);
  }, []);
  const place = <EmptyPlace view={view} template={props.template} words={none ? NOTHING : undefined} />;
  return open ? (
    <Suspense fallback={place}>
      <PictureEditor {...props} view={view} none={none} onView={(next, still) => {
        const first = !known.current;
        known.current = true;
        if (next === 'nothing') {
          if (!first) return;
          nothing.set(cue, drawnBy(own));
          stand(view ?? null);
          setNone(true);
          return;
        }
        const { html, css } = props.template;
        if (sizeOf(graphic, props.template) === undefined) sizes.set(graphic, { view: next, html, css });
        nothing.delete(cue);
        if (view === 'nothing') return; // one line high until its cue is opened again
        if (first && view === undefined) stand(still ? null : next);
        setNone(false);
      }} />
    </Suspense>
  ) : place;
}

const EmptyPlace = ({ view, template, words }: { view?: PictureView; template: Props['template']; words?: string }) => (
  <div className="pic-editor" style={placeStyle(view, template.resolution)}>{words && <p role="status">{words}</p>}</div>
);

export class PictureSlot extends Component<Props, { failed: boolean }> {
  state = { failed: false };
  seen = viewOf(this.props);
  /** It stopped answering, here or before the fields were folded: nothing is loaded here any more. */
  silent = this.props.stopped;
  /** Nothing of the picture stands here, no box that has the focus either. */
  emptied = this.props.stopped;

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error): void {
    console.error('[picture editor] stopped:', error);
  }

  render() {
    if (!pictureTrial) return null;
    const { fields, template, onSilent } = this.props;
    // Every value got a source while the cue was open: its place stays, so nothing moves under a press.
    const words = this.state.failed ? 'The picture could not be shown. Change the values below.'
      : fields.length > 0 ? null : this.silent ? SILENT_WORDS : NOTHING;
    if (words) {
      this.emptied = true;
      return <EmptyPlace view={this.seen} template={template} words={words} />;
    }
    if (this.silent && this.emptied) return <EmptyPlace view={this.seen} template={template} words={SILENT_WORDS} />;
    return <AfterAMoment {...this.props} seen={this.seen} onSeen={(view) => { this.seen = view; }} onSilent={() => {
      this.silent = true;
      onSilent();
    }} />;
  }
}
