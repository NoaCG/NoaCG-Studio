import { accentColor } from '../../model/outputSetup';
import { setCueAccentColor, setGraphicColor, setRundownColor, type Show, type ShowCue } from '../../model/shows';
import { useDeferredEdits } from './useDeferredEdits';

/** An edit made at the press, and a step of Undo where it can be (useRundownAuthoring.ts `writeNow`). */
export type WriteNow = (mutation: () => { shows: Show[]; error: string | null }, label: string, failed: string, undoable?: boolean) => Promise<boolean>;

/** One colour of the rundown (#2302): a swatch that writes once per settled edit, and Reset while
 *  this level has its own colour. `fallback` is what the level below would show. */
function ColorRow({ label, aria, testid, resetLabel, own, fallback, write, onPreview }: {
  label: string;
  aria: string;
  testid: string;
  resetLabel: string;
  own: string | undefined;
  fallback: string;
  /** `closing`: the box goes away with the edit in it. */
  write: (color: string | null, closing: boolean) => void;
  onPreview?: (color: string) => void;
}) {
  const edits = useDeferredEdits((_key, value, closing) => write(value, closing));
  const key = 'color';
  return <div className="pd-cue-highlight-control" data-testid={testid}>
    <label>{label} <input type="color" aria-label={aria} value={edits.text(key, own ?? fallback)} onChange={e => { edits.type(key, e.target.value); onPreview?.(e.target.value); }} onBlur={edits.flush} /></label>
    <button disabled={!own && !edits.dirty(key)} onClick={() => { edits.flush(); write(null, false); }}>{resetLabel}</button>
  </div>;
}

/** The cue's own colour: the override for the one special cue, and a step of Undo. */
export function CueAccentControl({ show, cue, setShows, writeNow, fallback, onPreview }: { show: Show; cue: ShowCue; setShows: (s: Show[]) => void; writeNow: WriteNow; fallback: string; onPreview: (color: string | null) => void }) {
  const write = (color: string | null, closing: boolean) => {
    const set = () => {
      const result = setCueAccentColor(show.id, cue.id, color);
      // Once the page has the stored colour, never before: the row would blink its old one.
      queueMicrotask(() => onPreview(null));
      return result;
    };
    // As a folder's rename: teardown cannot await the history queue.
    if (closing) setShows(set().shows);
    else void writeNow(set, 'Cue color', 'The color was not saved').then(saved => { if (!saved) onPreview(null); });
  };
  return <ColorRow key={`${show.id}:${cue.id}`} label="Color for this cue" aria="Cue highlight color" testid="cue-highlight" resetLabel="Reset to default"
    own={accentColor(cue.accentColor)} fallback={fallback} onPreview={onPreview} write={write} />;
}

/** Every cue of one graphic (or server item), unless a cue sets its own. */
export function GraphicColorControl({ show, sourceId, name, setShows, fallback }: { show: Show; sourceId: string; name: string; setShows: (s: Show[]) => void; fallback: string }) {
  return <ColorRow key={`${show.id}:${sourceId}`} label={`Colour for all ${name} cues`} aria={`Colour for all ${name} cues`} testid="graphic-color" resetLabel="Reset"
    own={accentColor(show.graphicColors?.[sourceId])} fallback={fallback}
    write={color => setShows(setGraphicColor(show.id, sourceId, color))} />;
}

/** A route's colour (`rundownColors`, `output` or `channel:<n>`), from its chip in the legend. */
export function RouteColorControl({ show, route, name, setShows, fallback }: { show: Show; route: string; name: string; setShows: (s: Show[]) => void; fallback: string }) {
  const label = name.charAt(0).toUpperCase() + name.slice(1);
  return <ColorRow key={`${show.id}:${route}`} label={label} aria={`${label} color`} testid="route-color" resetLabel="Reset"
    own={accentColor(show.rundownColors?.[route])} fallback={fallback}
    write={color => setShows(setRundownColor(show.id, route, color))} />;
}
