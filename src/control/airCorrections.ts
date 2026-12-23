// ANOTHER PAGE'S CORRECTION THAT THIS PAGE HAS HEARD ON AIR AND NOT YET READ AS A SAVE (#3990).
//
// A correction reaches the other pages twice: its Update on the live log at once, and its saved cue
// seconds later, when the correcting page's sync has run and announced it (./cueShare.ts). Between
// the two this page's cue still holds older text, and an Update sends the cue's whole value set. So
// a field another page moved on air is HELD: an Update sends it as it is on air.
//
// What is not another page's correction:
// - a field typed here and not sent yet: it is this page's own edit;
// - a value that was on air before the one this page shows, or that typing here replaced: another
//   page re-sent its older copy (a Re-take there, which waits for nothing), and this page's Update
//   puts the newer text back. Each field's values on air are remembered in order for that (`past`).
//   Another page going back to such a value on purpose looks the same and is not held either;
// - a value that was on air already: it corrects nothing.
//
// A hold ends when this page's cue agrees with air (the save arrived), when somebody types in the
// field here, and when this page sends another value. Another cue on the layer has none. After
// `CORRECTION_KEPT_MS` it is `lapsed`: a save that never arrives must not hold this page's text back
// for good, so the Update sends this page's text, and says that it did.
//
// Plain module with no imports, so scripts/air-corrections.test.mjs runs it in Node.

/** How long a correction heard on air stands over the older text on this page. The save it waits
 *  for normally follows within a few seconds. */
export const CORRECTION_KEPT_MS = 15_000;

/** The most values remembered per field. */
const PAST_MAX = 50;

type Values = Readonly<Record<string, string>>;

export interface AirCorrectionsIo {
  /** The cue on a graphic's layer, as this page's marker has it. */
  liveCue: (graphic: string) => string | null | undefined;
  /** What a graphic was last sent. */
  aired: (graphic: string) => Values | undefined;
  /** A cue's values on this page, typing included; undefined for a cue it does not hold. */
  values: (cueId: string) => Values | undefined;
  /** Its values as saved, typing left out. */
  saved: (cueId: string) => Values | undefined;
  now: () => number;
}

export interface AirCorrections {
  /** Another page's figures for the cue on a graphic, before this page applies them. */
  heard: (graphic: string, figures: Values) => void;
  /** This page sends figures for `cueId`, before it applies them. `moved`: the ones a press moved.
   *  Returns what to call if they did not reach the output: its text is unsent again. */
  sent: (graphic: string, cueId: string, figures: Values, moved?: Values) => () => void;
  /** The draft as it stands now. */
  typing: (draft: { cueId: string; values: Values } | null) => void;
  /** This page's cues moved: a hold whose save arrived ends. */
  read: () => void;
  /** The held fields of `cueId`: those an Update sends as they are on air, with what is there, and
   *  whether a hold lapsed that it therefore replaces. */
  held: (graphic: string, cueId: string) => { kept: Record<string, string>; lapsed: boolean };
}

export function createAirCorrections(io: AirCorrectionsIo): AirCorrections {
  /** Per graphic: the cue, and each held field with when its correction was heard. */
  const holds = new Map<string, { cue: string; fields: Map<string, number> }>();
  /** Per cue and field, the values it had on air, oldest first. */
  const past = new Map<string, string[]>();
  /** Per cue and field, the text typed here and not sent since. */
  const typed = new Map<string, string>();
  /** The cue fields whose last send from here did not land. This page's own record of air holds it
   *  all the same, since a press is applied here first. */
  const notLanded = new Set<string>();
  /** Per cue and field, the saved texts typing here replaced: they may never have been on air. */
  const replaced = new Map<string, Set<string>>();
  let draft: { cueId: string; values: Values } | null = null;
  const at = (cueId: string, key: string) => `${cueId}:${key}`;

  /** The values a field had on air, the one there now included when this cue put it there. */
  const pastOf = (graphic: string, cueId: string, key: string) => {
    const known = past.get(at(cueId, key));
    if (known) return known;
    const now = io.liveCue(graphic) === cueId ? io.aired(graphic)?.[key] : undefined;
    const list = now === undefined ? [] : [now];
    past.set(at(cueId, key), list);
    return list;
  };
  const add = (list: string[], value: string) => {
    if (list[list.length - 1] !== value) list.push(value);
    if (list.length > PAST_MAX) list.shift();
  };

  /** The holds on a graphic, without the ones that ended. */
  const standing = (graphic: string) => {
    const hold = holds.get(graphic);
    if (!hold) return null;
    const values = io.liveCue(graphic) === hold.cue ? io.values(hold.cue) : undefined;
    const aired = io.aired(graphic);
    for (const key of [...hold.fields.keys()]) if (!values || !aired || aired[key] === undefined || values[key] === aired[key]) hold.fields.delete(key);
    if (hold.fields.size > 0) return hold;
    holds.delete(graphic);
    return null;
  };

  return {
    heard: (graphic, figures) => {
      const cue = io.liveCue(graphic);
      const values = cue ? io.values(cue) : undefined;
      if (!cue || !values) return;
      const hold = standing(graphic) ?? { cue, fields: new Map<string, number>() };
      const aired = io.aired(graphic) ?? {};
      for (const [key, raw] of Object.entries(figures)) {
        const figure = String(raw);
        const shown = values[key];
        if (shown === undefined) continue;
        const list = pastOf(graphic, cue, key);
        if (figure === aired[key] && figure !== shown) continue;
        const unsent = typed.get(at(cue, key)) === shown && (aired[key] !== shown || notLanded.has(at(cue, key)));
        const older = figure !== shown && (list.includes(figure) ? list.lastIndexOf(shown) > list.lastIndexOf(figure) : !!replaced.get(at(cue, key))?.has(figure));
        if (older) {
          hold.fields.delete(key);
          continue;
        }
        add(list, figure);
        if (!unsent || figure === shown) {
          typed.delete(at(cue, key));
          notLanded.delete(at(cue, key));
        }
        if (unsent || figure === shown) hold.fields.delete(key);
        else hold.fields.set(key, io.now());
      }
      if (hold.fields.size > 0) holds.set(graphic, hold);
      else holds.delete(graphic);
    },
    sent: (graphic, cueId, figures, moved = {}) => {
      const aired = (io.liveCue(graphic) === cueId ? io.aired(graphic) : undefined) ?? {};
      const hold = standing(graphic);
      const undo: (() => void)[] = [];
      for (const [key, raw] of Object.entries(figures)) {
        const figure = String(raw);
        const field = at(cueId, key);
        const heldAt = hold?.cue === cueId ? hold.fields.get(key) : undefined;
        const list = pastOf(graphic, cueId, key);
        // Over a correction still held, only what was typed or moved is newer: the rest is this
        // page's older copy (a Re-take).
        const own = key in moved || typed.get(field) === figure || (heldAt === undefined && figure !== aired[key]);
        if (own || !list.includes(figure)) add(list, figure);
        typed.delete(field);
        notLanded.delete(field);
        if (figure === aired[key]) continue;
        hold?.fields.delete(key);
        undo.push(() => {
          if (own) {
            if (!typed.has(field)) typed.set(field, figure);
            notLanded.add(field);
            const now = holds.get(graphic);
            if (now?.cue === cueId) now.fields.delete(key);
          } else if (heldAt !== undefined && !typed.has(field)) {
            const now = holds.get(graphic) ?? { cue: cueId, fields: new Map<string, number>() };
            if (now.cue === cueId && !now.fields.has(key)) holds.set(graphic, { ...now, fields: now.fields.set(key, heldAt) });
          }
        });
      }
      return () => undo.forEach((run) => run());
    },
    typing: (next) => {
      const was = draft;
      draft = next;
      if (!next) return;
      const saved = io.saved(next.cueId) ?? {};
      const before = was?.cueId === next.cueId ? was.values : saved;
      for (const [key, value] of Object.entries(next.values)) {
        // A draft moved to a save that arrived under it was not typed.
        if (value === before[key] || (value === saved[key] && !typed.has(at(next.cueId, key)))) continue;
        typed.set(at(next.cueId, key), value);
        const under = saved[key];
        if (under !== undefined && under !== value) replaced.set(at(next.cueId, key), (replaced.get(at(next.cueId, key)) ?? new Set<string>()).add(under));
        for (const hold of holds.values()) if (hold.cue === next.cueId) hold.fields.delete(key);
      }
    },
    read: () => {
      for (const graphic of [...holds.keys()]) standing(graphic);
    },
    held: (graphic, cueId) => {
      const hold = standing(graphic);
      const kept: Record<string, string> = {};
      let lapsed = false;
      if (hold?.cue !== cueId) return { kept, lapsed };
      const aired = io.aired(graphic) ?? {};
      for (const [key, heardAt] of hold.fields) {
        if (io.now() - heardAt >= CORRECTION_KEPT_MS) lapsed = true;
        else kept[key] = aired[key];
      }
      return { kept, lapsed };
    },
  };
}
