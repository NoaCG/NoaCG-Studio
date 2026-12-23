// ANOTHER PAGE'S CORRECTION THAT THIS PAGE HAS HEARD ON AIR AND NOT YET READ AS A SAVE (#3990).
//
// A correction reaches the other pages twice: its Update on the live log at once, and its saved cue
// seconds later, when the correcting page's sync has run and announced it (./cueShare.ts). Between
// the two this page's cue still holds the older text, and an Update sends the cue's whole value set.
//
// So for each field another page moved on air, this module remembers the text this page's cue held
// then. While the cue still holds it, the field is not this page's edit to send and an Update sends
// what is on air. It is this page's again once its cue holds anything else (the save arrived, or
// somebody typed here), once another cue is on the layer, or after `CORRECTION_KEPT_MS`: a save that
// never arrives must not hold this page's text back for good.
//
// Never remembered: a field with something unsent here when the correction came (this page's own
// edit stands), and a running vote's counts (./resultFollow.ts), which are nobody's text.
//
// Plain module with no imports, so scripts/air-corrections.test.mjs runs it in Node.

/** How long a correction heard on air stands over the older text on this page. The save it waits
 *  for normally follows within a few seconds. */
export const CORRECTION_KEPT_MS = 15_000;

type Values = Readonly<Record<string, string>>;

export interface AirCorrectionsIo {
  /** The cue on a graphic's layer, as this page's marker has it. */
  liveCue: (graphic: string) => string | null | undefined;
  /** What a graphic was last sent. */
  aired: (graphic: string) => Values | undefined;
  /** A cue's values on this page, typing included; undefined for a cue it does not hold. */
  values: (cueId: string) => Values | undefined;
  /** Its saved values as this page has them: once they moved, the save has arrived, whatever is
   *  typed over it. */
  saved: (cueId: string) => Values | undefined;
  now: () => number;
}

export interface AirCorrections {
  /** Another page's command that carries figures, before this page applies it. */
  heard: (graphic: string, figures: Values) => void;
  /** This page's typing moved: a field it changed is this page's again. */
  typed: () => void;
  /** The fields of `cueId` an Update sends as they are on air, with what is there. */
  kept: (graphic: string, cueId: string) => Record<string, string>;
}

export function createAirCorrections(io: AirCorrectionsIo): AirCorrections {
  /** Per graphic: the cue, and per corrected field the text this page's cue held and when. */
  const heardOn = new Map<string, { cue: string; fields: Map<string, { held: string; at: number }> }>();

  /** The corrections still standing on a graphic; drops the ones that ended. */
  const standing = (graphic: string) => {
    const entry = heardOn.get(graphic);
    if (!entry) return null;
    const values = io.liveCue(graphic) === entry.cue ? io.values(entry.cue) : undefined;
    const saved = io.saved(entry.cue);
    for (const [key, { held, at }] of entry.fields) {
      if (values?.[key] !== held || (saved?.[key] ?? held) !== held || io.now() - at >= CORRECTION_KEPT_MS) entry.fields.delete(key);
    }
    if (entry.fields.size > 0) return entry;
    heardOn.delete(graphic);
    return null;
  };

  return {
    heard: (graphic, figures) => {
      const cue = io.liveCue(graphic);
      const values = cue ? io.values(cue) : undefined;
      if (!cue || !values) return;
      const entry = standing(graphic) ?? { cue, fields: new Map<string, { held: string; at: number }>() };
      const aired = io.aired(graphic) ?? {};
      for (const [key, figure] of Object.entries(figures)) {
        const held = values[key];
        // Corrected again before the first correction's save arrived: the wait starts again.
        const nothingUnsent = entry.fields.has(key) || aired[key] === held;
        if (held !== undefined && nothingUnsent && String(figure) !== held) entry.fields.set(key, { held, at: io.now() });
      }
      if (entry.fields.size > 0) heardOn.set(graphic, entry);
    },
    typed: () => {
      for (const graphic of [...heardOn.keys()]) standing(graphic);
    },
    kept: (graphic, cueId) => {
      const entry = standing(graphic);
      if (entry?.cue !== cueId) return {};
      const aired = io.aired(graphic) ?? {};
      return Object.fromEntries([...entry.fields].flatMap(([key, { held }]) => (aired[key] !== undefined && aired[key] !== held ? [[key, aired[key]]] : [])));
    },
  };
}
