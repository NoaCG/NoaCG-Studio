// ANOTHER PAGE'S CORRECTION THAT THIS PAGE HAS HEARD ON AIR AND NOT YET READ AS A SAVE (#3990).
//
// A correction reaches the other pages twice: its Update on the live log at once, and its saved cue
// seconds later, when the correcting page's sync has run and announced it (./cueShare.ts). Between
// the two this page's cue still holds older text, and an Update, a Re-take or a Snap sends the cue's
// whole value set. So a field another page moved on air is HELD: they send it as it is on air
// (#3998). A field is any part of a cue this page can compare as text: its values, each of its typed
// OGraf values, its place and size as one, and its style (./graphicVerbs.ts names them).
//
// What is not another page's correction:
// - a field typed here and not sent yet: it is this page's own edit;
// - a value that was on air before the one this page shows, or that typing here replaced: another
//   page re-sent its older copy (a Re-take there, which waits for nothing), and this page's Update
//   puts the newer text back. Each field's values on air are remembered in order for that (`past`).
//   Another page's whole value set going back to such a value on purpose looks the same and is not
//   held either; a figure moved alone (`alone`: a ± press, a Goal) is always on purpose, and is;
// - a value that was on air already: it corrects nothing.
//
// A hold ends when this page's cue agrees with air (the save arrived), when somebody types in the
// field here, and when this page sends another value. Another cue on the layer has none; an Out
// leaves it standing, for the Take that puts the same cue back up. After
// `CORRECTION_KEPT_MS` it is `lapsed`: a save that never arrives must not hold this page's text back
// for good, so the Update sends this page's text, and says that it did.
//
// A ROW OF A TABLE CHOSEN AFTER THE COUNT (#5468). The other page counts, chooses the next row and sends nothing
// yet: its save brings that row here, and the count held until then was the old row's. So `rowCame` ends the holds
// on the fields of the row, and counts heard on air from then on hold none of them, until the row is on air or
// another is sent. They are kept aside, for the save that turns out to be a late one after all. A text
// says which row is on air. Where the texts agree, or there is none, a figure that was on air here before is a
// late save of a count, and any other one is the new row's.
//
// A COUNT THIS PAGE HEARD, THEN TYPED OR CHOSE OVER (#5305, whose rules these are). The other page's save of
// its count comes later than the count itself, and a save that meets the edit made here would bring the
// older figure back. `counted` tells the merge (model/teamShowMerge.ts) that the order is known.
//
// A COUNT MADE HERE ON A ROW THAT THE CUE DOES NOT HOLD YET (list-rules.md L12). Another page puts the next row on
// air, and a plus is pressed here before that row's save arrives. The count can't go into the cue, which is of the
// row before, and the save then brings the row without it. So the field stays held, with the count, and `due` gives
// the count back once, when the cue holds the texts that were on air at the press.
//
// Plain module with no imports, so scripts/air-corrections.test.mjs runs it in Node.

/** How long a correction heard on air stands over the older text on this page. The save it waits
 *  for normally follows within a few seconds. */
export const CORRECTION_KEPT_MS = 15_000;
/** How long, at most, another page's counting keeps what is held for the other graphics. */
export const COUNTING_KEEPS_MS = 5 * 60_000;

/** How long a heard count proves that it is older than an edit made here after it: this page may have
 *  missed what the other one did since. */
export const COUNT_PROOF_MS = 60_000;

/** Typing goes on as one edit while no pause in it is longer than this. */
export const TYPING_PAUSE_MS = 2_000;

/** The most edits remembered per field. */
const EDITS_MAX = 8;

/** The most values remembered per field. */
const PAST_MAX = 50;

/** A figure, as it is counted. */
export const NUMBER = /^-?\d+([.,]\d+)?$/;

type Values = Readonly<Record<string, string>>;

export interface AirCorrectionsIo {
  /** The cue on a graphic's layer, as this page's marker has it. */
  liveCue: (graphic: string) => string | null | undefined;
  /** What a graphic was last sent, one field. */
  aired: (graphic: string, key: string) => string | undefined;
  /** A cue's field on this page, typing included; undefined for a cue or field it does not hold. */
  shown: (cueId: string, key: string) => string | undefined;
  /** Its values as saved, typing left out. */
  saved: (cueId: string) => Values | undefined;
  now: () => number;
}

export interface AirCorrections {
  /** Another page's figures for a cue on a graphic, before this page applies them. The cue is the
   *  one on air, or the one a Take in the same commands puts there. `alone`: the figures that were
   *  moved by themselves, not sent with the cue's whole value set. `counted`: those of them that one
   *  plus, minus or action of another page counted; null for a command this page sent itself. */
  heard: (graphic: string, cueId: string, figures: Values, alone?: readonly string[], counted?: readonly string[] | null) => void;
  /** This page sends figures for `cueId`, before it applies them. `moved`: the ones a press moved.
   *  Returns what to call if they did not reach the output: its text is unsent again. */
  sent: (graphic: string, cueId: string, figures: Values, moved?: Values) => () => void;
  /** The draft as it stands now. */
  typing: (draft: { cueId: string; values: Values } | null) => void;
  /** Fields changed on this page other than by typing in the draft (place and size, a typed form,
   *  Undo): this page's own until it sends them. `waits`: by a count that waits for an Update, which a count on
   *  air goes past. */
  edited: (cueId: string, keys: readonly string[], waits?: boolean) => void;
  /** Somebody types these values into a cue on this page, told before its draft has them. What is carried into
   *  the draft, a teammate's save or a press of this page, is not typed. */
  typedIn: (cueId: string, values: Values) => void;
  /** A row of values chosen for a cue on this page. It is one edit, also of a field that it left as it was,
   *  until it is taken back. */
  chosen: (cueId: string, values: Values) => void;
  /** Which text of a cue's field stands where `theirs`, a saved value that replaced `base`, is a count of
   *  another page that this page heard, after `base`. 'ours': it was typed or chosen here after that count,
   *  and nothing of another page was heard for the field since. 'theirs': nobody edited the field here
   *  lately. Null: it is no such count, or the edit here is not known to be the newer. */
  counted: (cueId: string, key: string, base: string, ours: string, theirs: string) => 'ours' | 'theirs' | null;
  /** The fields of a cue that a save, or a press here, filled from another row of a table. */
  rowCame: (graphic: string, cueId: string, keys: readonly string[]) => void;
  /** This page's cues moved: a hold whose save arrived ends, and the saved text a cue had before is
   *  older than what it has now. */
  read: (cues?: readonly { id: string; values: Values }[]) => void;
  /** Which of two values that replaced `base` in a cue's field is the newer: the one a press moved
   *  the figure to last. Null unless presses alone (a ± press, a Goal) put both on air, one after the
   *  other and after `base`, and the figure still stands there: any other text is somebody's words. */
  newer: (graphic: string, cueId: string, key: string, base: string, ours: string, theirs: string) => 'ours' | 'theirs' | null;
  /** The held fields of `cueId`: those a press sends as they are on air, with what is there, and
   *  whether a hold lapsed that it therefore replaces. `keys`: all of them whose text here is still
   *  the older copy, a lapsed one too. */
  held: (graphic: string, cueId: string) => { kept: Record<string, string>; lapsed: boolean; keys: string[] };
  /** Figures that a press of this page put on air and that are known to be there. */
  landed: (graphic: string, cueId: string, figures: Values) => void;
  /** The counts a cue has missed and can take now. `staged`: the fields that hold another row than the one on air. */
  due: (graphic: string, cueId: string, staged: readonly string[]) => Record<string, string>;
  /** Whether a count made here on the row on air is still missing in the cue's field. */
  missed: (cueId: string, key: string) => boolean;
  /** Whether what the cue holds was on air before, as far as this page knows: it may be an older copy. */
  wasOnAir: (cueId: string, key: string) => boolean;
  /** The figure on air, or last there, where only counts tell it from what the cue holds: null where they don't. */
  countedOn: (graphic: string, cueId: string, key: string) => string | null;
  /** What a cue's field last had on air, as far as this page knows: also while its graphic is off. */
  lastAired: (cueId: string, key: string) => string | undefined;
}

export function createAirCorrections(io: AirCorrectionsIo): AirCorrections {
  /** Per graphic: the cue, and each held field with when its correction was heard, its value, and the text
   *  that the cue had then. */
  type Held = { at: number; value: string; over: string; since: number };
  type Hold = { cue: string; fields: Map<string, Held> };
  const holds = new Map<string, Hold>();
  /** Per cue and field, the values it had on air, oldest first. */
  const past = new Map<string, string[]>();
  /** Per cue and field, the text typed here and not sent since; null for an edit whose value is
   *  whatever the cue shows (`edited`), made at `editedAt`. */
  const typed = new Map<string, string | null>();
  const editedAt = new Map<string, number>();
  /** Those that nothing but a waiting count edited. */
  const onlyWaits = new Set<string>();
  /** The cue fields whose last send from here did not land. This page's own record of air holds it
   *  all the same, since a press is applied here first. */
  const notLanded = new Set<string>();
  /** Per cue and field, the saved texts typing here replaced: they may never have been on air. */
  const replaced = new Map<string, Set<string>>();
  /** Per cue and field, the saved texts a later save replaced, and each cue's values as last read.
   *  They judge a Take of a cue that was off air: no value on air says which text is older. */
  const outdated = new Map<string, Set<string>>();
  const seen = new Map<string, Values>();
  let draft: { cueId: string; values: Values } | null = null;
  const at = (cueId: string, key: string) => `${cueId}:${key}`;

  // What `counted` is judged by. Kept through a send and an Out, which say nothing about which is newer.
  let moment = 0;
  /** Per cue and field, the values this page met, oldest first: on air, and in a save it had not met on air. */
  type Met = { value: string; count: boolean; when: number };
  const met = new Map<string, Met[]>();
  const meet = (field: string, value: string, count = false) => {
    const list = met.get(field) ?? [];
    list.push({ value, count, when: io.now() });
    if (list.length > PAST_MAX) list.shift();
    met.set(field, list);
  };
  const lastMet = (field: string, value: string) => (met.get(field) ?? []).map((m) => m.value).lastIndexOf(value);
  /** Per cue and field, the moment another page was last heard. */
  const heardAt = new Map<string, number>();
  /** Per cue and field, the edits made here: when each began, every text it had, and the fields of the row it came
   *  with. `gone`: that row was taken back. */
  type Edit = { began: number; texts: Set<string>; last: string; when: number; open: boolean; row?: string[]; gone?: true };
  const edits = new Map<string, Edit[]>();
  const editBegins = (field: string, text: string, row?: string[]) => {
    const list = edits.get(field) ?? [];
    list.push({ began: moment, texts: new Set([text]), last: text, when: io.now(), open: !row, row });
    if (list.length > EDITS_MAX) list.shift();
    edits.set(field, list);
  };

  /** A row is an edit while the cue holds it, or what was edited over it since: no Undo of it has to be told. */
  const rowsTakenBack = (cueId: string) => {
    const holds = (key: string, since: number) => {
      const shown = io.shown(cueId, key);
      return shown !== undefined && !!edits.get(at(cueId, key))?.some((edit) => !edit.gone && edit.began >= since && edit.texts.has(shown));
    };
    for (const [field, list] of edits) if (field.startsWith(at(cueId, ''))) {
      for (const edit of list) if (edit.row && !edit.row.every((key) => holds(key, edit.began))) edit.gone = true;
    }
  };

  /** Per cue, each row that is newer than what is on air: its fields, the texts that told it from the row on air,
   *  and what was heard for its fields since. */
  type Ahead = { keys: readonly string[]; texts: readonly string[]; aside: ReadonlyMap<string, Held> };
  const rowsAhead = new Map<string, readonly Ahead[]>();
  const aheadOf = (cueId: string, key: string) => !!rowsAhead.get(cueId)?.some(({ keys }) => keys.includes(key));
  const setAhead = (cueId: string, rows: readonly Ahead[]) => void (rows.length > 0 ? rowsAhead.set(cueId, rows) : rowsAhead.delete(cueId));
  const number = (text: unknown = '') => NUMBER.test(String(text).trim());
  /** The texts in which a cue and its graphic differ. */
  const textsApart = (graphic: string, cueId: string, keys: readonly string[]) => keys.filter((key) => {
    const [shown, aired] = [io.shown(cueId, key) ?? '', onAir(graphic, cueId, key)];
    return shown !== aired && !number(shown) && !number(aired);
  });
  /** With these figures on air a row is no longer ahead: it is there, or another one is. */
  const rowIsOver = (graphic: string, cueId: string, { keys, texts }: Ahead, figures: Values, counted: readonly string[]): boolean => {
    const shown = (key: string) => io.shown(cueId, key) ?? '';
    const aired = (key: string) => onAir(graphic, cueId, key);
    // Also where this page never heard it go, as without a connection.
    if ((texts.length > 0 ? texts : keys).every((key) => shown(key) === aired(key))) return true;
    const changed = keys.filter((key) => key in figures && String(figures[key]) !== aired(key));
    const names = textsApart(graphic, cueId, keys);
    if (names.length > 0) return names.some((key) => changed.includes(key));
    // No text says it. The last figure of the row, sent by itself, looks like a count, which starts from what is on air.
    const last = (key: string) => keys.every((other) => other === key || shown(other) === aired(other));
    const far = (key: string, from = '') => Math.abs(parseFloat(String(figures[key]).replace(',', '.')) - parseFloat(from.replace(',', '.')));
    return changed.some((key) => !counted.includes(key) || (last(key) && far(key, shown(key)) < far(key, aired(key))));
  };
  const rowsOver = (graphic: string, cueId: string, figures: Values, counted: readonly string[]) =>
    setAhead(cueId, (rowsAhead.get(cueId) ?? []).filter((row) => !rowIsOver(graphic, cueId, row, figures, counted)));

  /** Per cue and field, the last count made here while the cue was behind: the texts on air that the cue did not hold,
   *  and every figure the field had on air since that row came. `undone`: no answer says that it is there. */
  type Count = { figure: string; landed: boolean; undone: boolean; texts: Values; run: ReadonlySet<string> };
  const counts = new Map<string, Count>();
  /** Per cue and field, the figures on air since something other than a count changed it, in order, and the send that
   *  began it: `beat` counts the sends, here and heard. */
  type Run = { graphic: string; from: number; figures: readonly { value: string; when: number; at: number; here: boolean }[] };
  const runs = new Map<string, Run>();
  const runOf = (field: string) => (runs.get(field)?.figures ?? []).map(({ value }) => value);
  let beat = 0;
  /** Per cue and field, the send after which the cue got the value it holds. */
  const gotAt = new Map<string, number>();
  /** Per cue and field, the last send of another page that left on air what the cue holds: it is no older than that. */
  const agreedAt = new Map<string, number>();
  /** Per cue and field, a figure that the cue got as a late save, with no count of this page after it: when it was
   *  counted, and the newest count then. */
  const lates = new Map<string, { value: string; of: number; newest: number }>();
  const lateFor = (graphic: string, cueId: string) => (io.liveCue(graphic) === cueId ? COUNT_PROOF_MS : CORRECTION_KEPT_MS);
  /** The cue's figure was put there by somebody: no count tells it from what is on air any more. */
  const putThere = (cueId: string, key: string) => {
    const field = at(cueId, key);
    runs.delete(field);
    lates.delete(field);
    counts.delete(field);
    for (const hold of holds.values()) if (hold.cue === cueId) hold.fields.delete(key);
  };
  /** Another page's save of its next count follows a late one within seconds. Where none came, and nothing was counted
   *  since, the figure was put there. */
  const lateOver = (cueId: string, key: string) => {
    const field = at(cueId, key), late = lates.get(field), run = runs.get(field);
    if (!late || !run || io.shown(cueId, key) !== late.value || run.figures.slice(-1)[0]?.at !== late.newest) return;
    if (io.now() - late.of >= lateFor(run.graphic, cueId)) putThere(cueId, key);
  };
  /** Per cue and field, what was last sent of it, an older copy too. */
  const lasts = new Map<string, string>();
  const lastSent = (field: string) => lasts.get(field) ?? past.get(field)?.slice(-1)[0];
  const runOn = (graphic: string, field: string, figure: string, aired: string | undefined, counted: boolean, here: boolean) => {
    // The same figure taken on air again goes on with its counts.
    const was = runs.get(field), last = aired ?? lastSent(field), when = io.now();
    const goesOn = figure === last || (counted && number(figure));
    const before = goesOn ? was ?? { graphic, from: 0, figures: aired === undefined ? [] : [{ value: aired, when, at: beat - 1, here }] } : { graphic, from: beat, figures: [] };
    const made = { value: figure, when, at: beat, here };
    const run: Run = before.figures[before.figures.length - 1]?.value === figure ? before : { ...before, figures: [...before.figures, made] };
    runs.set(field, run);
    lasts.set(field, figure);
    /** It never reached the output. */
    return () => {
      const now = runs.get(field);
      if (now && now !== run) return void runs.set(field, { ...now, figures: now.figures.filter((one) => one !== made) });
      if (was) runs.set(field, was);
      else runs.delete(field);
      if (last !== undefined) lasts.set(field, last);
    };
  };
  const lapsed = ({ at: heardAt }: Held) => io.now() - heardAt >= CORRECTION_KEPT_MS;
  /** A count is held with the rest of its graphic, which lasts as long: no half of a row is left. */
  const holdCount = ({ cue, fields }: Hold, key: string, value: string) => {
    const since = Math.min(io.now(), ...[...fields.values()].map((field) => field.since));
    const until = io.now() - since < COUNTING_KEEPS_MS ? io.now() : Math.min(...[...fields.values()].map((field) => field.at));
    for (const field of fields.values()) field.at = until;
    fields.set(key, { at: until, value, over: io.shown(cue, key) ?? '', since });
  };
  /** The texts another page put on air that the cue does not hold. */
  const textsBehind = (graphic: string, hold: Hold | null): Values =>
    Object.fromEntries([...(hold?.fields.keys() ?? [])].flatMap((key) => {
      const value = heldValue(graphic, hold!, key) ?? '';
      return key.startsWith('#') || !value.trim() || number(value) ? [] : [[key, value]];
    }));

  const into = (texts: Map<string, Set<string>>, field: string, text: string) => void texts.set(field, (texts.get(field) ?? new Set<string>()).add(text));
  /** What a cue's field has on air: undefined while another cue, or none, is on the graphic. */
  const onAir = (graphic: string, cueId: string, key: string) => (io.liveCue(graphic) === cueId ? io.aired(graphic, key) : undefined);
  /** The same, or while the graphic is off what it had last. */
  const lastOn = (graphic: string, cueId: string, key: string) => (io.liveCue(graphic) ? onAir(graphic, cueId, key) : lastSent(at(cueId, key)));
  /** A held field's value: as on air, or while the graphic is off as it was heard. */
  const heldValue = (graphic: string, hold: Hold, key: string) => (io.liveCue(graphic) ? onAir(graphic, hold.cue, key) : hold.fields.get(key)?.value);

  /** The values a field had on air, the one there now included when this cue put it there. */
  const pastOf = (graphic: string, cueId: string, key: string) => {
    const known = past.get(at(cueId, key));
    if (known) return known;
    const now = onAir(graphic, cueId, key);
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
    for (const key of [...hold.fields.keys()]) {
      const shown = io.shown(hold.cue, key);
      const value = heldValue(graphic, hold, key);
      // A count that equals the old row's figure by chance is not in the new row's.
      const count = counts.get(at(hold.cue, key));
      const waits = !!count && count.figure === value && !lapsed(hold.fields.get(key)!);
      if (shown === undefined || value === undefined || (shown === value && !waits)) hold.fields.delete(key);
    }
    if (hold.fields.size > 0) return hold;
    holds.delete(graphic);
    return null;
  };

  return {
    heard: (graphic, cue, figures, alone = [], counted = []) => {
      beat += 1;
      const stands = standing(graphic);
      const hold: Hold = stands?.cue === cue ? stands : { cue, fields: new Map() };
      // That page saves once its counting pauses, and everything held here can be waiting for that one save.
      if (counted?.length) for (const [name, { fields }] of holds) {
        // All of one graphic together, so that no half of a row is left.
        const since = Math.min(...[...fields.values()].map((field) => field.since));
        if (name === graphic || io.now() - since < COUNTING_KEEPS_MS) for (const field of fields.values()) if (io.now() - field.at < CORRECTION_KEPT_MS) field.at = io.now();
      }
      rowsOver(graphic, cue, figures, counted ?? []);
      for (const [key, raw] of Object.entries(figures)) {
        const figure = String(raw);
        const shown = io.shown(cue, key);
        if (shown === undefined) continue;
        const field = at(cue, key);
        if (counts.get(field)?.figure !== figure) counts.delete(field);
        if (counted) heardAt.set(field, (moment += 1));
        meet(field, figure, !!counted?.includes(key));
        const aired = onAir(graphic, cue, key);
        const list = pastOf(graphic, cue, key);
        runOn(graphic, field, figure, aired, (counted ?? alone).includes(key), false);
        if (figure === shown) agreedAt.set(field, beat);
        if (figure === aired && figure !== shown) continue;
        const mine = typed.get(field);
        // A Take of a cue that was off air: what was prepared here, and has had the time to reach
        // the other page, may be what that page corrected.
        const fresh = aired === undefined;
        const reached = mine === null ? io.now() - (editedAt.get(field) ?? 0) >= CORRECTION_KEPT_MS : mine === io.saved(cue)?.[key];
        const prepared = fresh && reached && !notLanded.has(field);
        const ahead = aheadOf(cue, key);
        const unsent = ahead || mine !== undefined && !prepared && (mine === null || mine === shown) && (aired !== shown || notLanded.has(field));
        const listed = list.includes(figure);
        const older = !alone.includes(key) && figure !== shown && ((listed && list.lastIndexOf(shown) > list.lastIndexOf(figure))
          || ((!listed || fresh) && !!replaced.get(field)?.has(figure))
          || (fresh && !!outdated.get(field)?.has(figure)));
        if (older) {
          hold.fields.delete(key);
          continue;
        }
        add(list, figure);
        if (!unsent || figure === shown) {
          typed.delete(field);
          notLanded.delete(field);
        }
        if (unsent || figure === shown) hold.fields.delete(key);
        else hold.fields.set(key, { at: io.now(), value: figure, over: shown, since: io.now() });
        if (ahead) setAhead(cue, rowsAhead.get(cue)!.map((row) => (row.keys.includes(key) ? { ...row, aside: new Map(row.aside).set(key, { at: io.now(), value: figure, over: shown, since: io.now() }) } : row)));
      }
      if (hold.fields.size > 0) holds.set(graphic, hold);
      else holds.delete(graphic);
    },
    sent: (graphic, cueId, figures, moved = {}) => {
      beat += 1;
      const hold = standing(graphic);
      const undo: (() => void)[] = [];
      // Another cue goes on the layer: what the last one was corrected to is over. Not given back if
      // that Take is refused: air's record on this page then still shows the other cue's values.
      if (hold && hold.cue !== cueId) holds.delete(graphic);
      // A hold that lapsed is over, so a count renews none: half of the row would stay.
      const keeps = hold?.cue === cueId && ![...hold.fields.values()].some(lapsed);
      const texts = hold?.cue === cueId ? textsBehind(graphic, hold) : {};
      const ahead = rowsAhead.get(cueId);
      rowsOver(graphic, cueId, figures, Object.keys(moved));
      if (ahead && ahead.length !== rowsAhead.get(cueId)?.length) undo.push(() => setAhead(cueId, ahead));
      for (const [key, raw] of Object.entries(figures)) {
        const figure = String(raw);
        const field = at(cueId, key);
        const held = hold?.cue === cueId ? hold.fields.get(key) : undefined;
        const aired = held ? heldValue(graphic, hold!, key) : onAir(graphic, cueId, key);
        const list = pastOf(graphic, cueId, key);
        const mine = typed.get(field);
        // Over a correction still held, only what was typed or moved is newer: the rest is this
        // page's older copy, sent once the hold lapsed.
        const own = key in moved || mine === null || mine === figure || (!held && figure !== aired);
        const taken = runOn(graphic, field, figure, aired, key in moved, true);
        if (own || !list.includes(figure)) add(list, figure);
        meet(field, figure);
        // A chosen row leaves its mark on a figure that was on air already: that one waits for no send.
        const unsent = mine !== undefined && !(mine === null && onlyWaits.has(field)) && !list.includes(io.shown(cueId, key) ?? '');
        if (key in moved && !unsent && !aheadOf(cueId, key) && Object.keys(texts).length > 0) {
          const made: Count = { figure, landed: false, undone: false, texts, run: new Set(runOf(field)) };
          counts.set(field, made);
          typed.delete(field);
          notLanded.delete(field);
          const before = held && { ...held };
          if (keeps) holdCount(hold!, key, figure);
          else hold!.fields.delete(key);
          undo.push(() => {
            made.undone = true;
            taken();
            const now = holds.get(graphic);
            if (counts.get(field) !== made || now?.cue !== cueId) return;
            if (before) now.fields.set(key, before);
            else now.fields.delete(key);
          });
          continue;
        }
        if (counts.get(field)?.figure !== figure) counts.delete(field);
        // A figure counted on from what was typed or chosen here is as new as that.
        for (const edit of edits.get(field) ?? []) {
          if (figure === edit.last) edit.open = false;
          else if (key in moved && aired !== undefined && edit.texts.has(aired)) edit.texts.add(figure);
        }
        typed.delete(field);
        notLanded.delete(field);
        if (figure === aired) continue;
        if (held) hold!.fields.delete(key);
        undo.push(() => {
          // A figure that never reached the output says nothing about which press was later.
          taken();
          if (own) {
            if (!typed.has(field)) typed.set(field, figure);
            notLanded.add(field);
            const now = holds.get(graphic);
            if (now?.cue === cueId) now.fields.delete(key);
          } else if (held && !typed.has(field)) {
            const now: Hold = holds.get(graphic) ?? { cue: cueId, fields: new Map() };
            if (now.cue === cueId && !now.fields.has(key)) holds.set(graphic, { ...now, fields: now.fields.set(key, held) });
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
        counts.delete(at(next.cueId, key));
        const under = saved[key];
        if (under !== undefined && under !== value) into(replaced, at(next.cueId, key), under);
        for (const hold of holds.values()) if (hold.cue === next.cueId) hold.fields.delete(key);
      }
    },
    edited: (cueId, keys, waits = false) => {
      for (const key of keys) {
        if (!waits) onlyWaits.delete(at(cueId, key));
        else if (!typed.has(at(cueId, key))) onlyWaits.add(at(cueId, key));
        typed.set(at(cueId, key), null);
        editedAt.set(at(cueId, key), io.now());
        counts.delete(at(cueId, key));
        for (const hold of holds.values()) if (hold.cue === cueId) hold.fields.delete(key);
      }
    },
    typedIn: (cueId, values) => {
      rowsTakenBack(cueId);
      for (const [key, text] of Object.entries(values)) {
        const field = at(cueId, key), before = io.shown(cueId, key);
        if (text === before) continue;
        const list = edits.get(field) ?? [];
        const edit = list[list.length - 1];
        if (edit?.open && edit.last === before && io.now() - edit.when <= TYPING_PAUSE_MS) {
          edit.texts.add(text);
          if (edit.texts.size > PAST_MAX) edit.texts.delete([...edit.texts][0]);
          edit.last = text;
          edit.when = io.now();
        } else {
          moment += 1;
          editBegins(field, text);
        }
      }
    },
    chosen: (cueId, values) => {
      moment += 1;
      for (const [key, text] of Object.entries(values)) editBegins(at(cueId, key), text, Object.keys(values));
    },
    rowCame: (graphic, cueId, keys) => {
      const rows = rowsAhead.get(cueId) ?? [];
      const before = rows.filter((row) => row.keys.some((key) => keys.includes(key)));
      const aside = new Map(before.flatMap((row) => [...row.aside]));
      const live = io.liveCue(graphic);
      const airs = (key: string) => (live && live !== cueId ? undefined : io.aired(graphic, key));
      const hold = holds.get(graphic);
      const late = (key: string) => {
        const [shown, aired] = [io.shown(cueId, key) ?? '', airs(key)];
        if (shown === aired) return true;
        if (aired === undefined || !past.get(at(cueId, key))?.includes(shown)) return false;
        // A text that was on air before is an older one only where a newer one was heard since.
        return NUMBER.test(shown.trim()) || (hold?.cue === cueId && hold.fields.has(key));
      };
      const others = rows.filter((row) => !before.includes(row));
      if (!keys.every(late)) {
        setAhead(cueId, [...others, { keys, texts: textsApart(graphic, cueId, keys), aside }]);
        if (hold?.cue === cueId) for (const key of keys) hold.fields.delete(key);
        return;
      }
      setAhead(cueId, others);
      // The row was on air already, so what was counted there since is newer than this save.
      if (aside.size > 0 && (!hold || hold.cue === cueId)) holds.set(graphic, { cue: cueId, fields: new Map([...(hold?.fields ?? []), ...aside]) });
      standing(graphic);
    },
    read: (cues = []) => {
      for (const { id, values } of cues) {
        const was = seen.get(id);
        if (was === values) continue;
        seen.set(id, values);
        rowsTakenBack(id);
        for (const [key, text] of Object.entries(was ?? {})) if (values[key] !== text) into(outdated, at(id, key), text);
        // The save of an older count can arrive after newer ones were heard: a value met already is only
        // newer where the cue held one met later.
        const words = Object.keys(values).filter((key) => !number(values[key]) && past.has(at(id, key)));
        // The row on air came into the cue, and no name put right: that send changed more than one of its fields.
        const turned = words.filter((key) => was && was[key] !== values[key]);
        const began = (key: string) => runs.get(at(id, key))?.from;
        const rowOnAir = turned.length > 0 && turned.every((key) => values[key] === lastSent(at(id, key)))
          && turned.some((key) => Object.keys(values).some((other) => other !== key && began(other) === began(key)));
        // Two texts or more that were never on air: this is the next row, whatever its figures are.
        const next = turned.filter((key) => !past.get(at(id, key))!.includes(values[key])).length > 1;
        if (was) for (const [key, text] of Object.entries(values)) {
          const field = at(id, key), known = lastMet(field, text);
          if (was[key] !== text && (known < 0 || known < lastMet(field, was[key]))) meet(field, text);
          const run = runs.get(field), figures = runOf(field);
          const held = figures.indexOf(was[key]), back = figures.lastIndexOf(text);
          const had = !rowOnAir && text !== was[key] && held >= 0 && Math.max(gotAt.get(field) ?? 0, agreedAt.get(field) ?? 0) >= (run?.from ?? 0);
          // The cue had a later figure of this run, so the older one is somebody's edit and no missed count. Not where
          // it was counted down to after the cue got that, a moment ago: that is a late save. Off air it can be a count
          // made for the next Take, so the moment is shorter there.
          const late = !!run && back > held && run.figures[back].at > (gotAt.get(field) ?? 0) && io.now() - run.figures[back].when < lateFor(run.graphic, id);
          if (text !== was[key]) {
            gotAt.set(field, beat);
            lates.delete(field);
          }
          if (had && late && back < figures.lastIndexOf(was[key]) && !next && !run.figures.slice(back).some(({ here }) => here)) lates.set(field, { value: text, of: run.figures[back].when, newest: run.figures[run.figures.length - 1].at });
          if (!next && (!had || late || (back >= 0 && back > figures.lastIndexOf(was[key])))) continue;
          runs.delete(field);
          if (turned.length > 0 && !next) continue;
          putThere(id, key);
        }
      }
      for (const graphic of [...holds.keys()]) standing(graphic);
    },
    newer: (graphic, cueId, key, base, ours, theirs) => {
      const field = at(cueId, key);
      const run = runOf(field);
      if (run.length === 0 || ours === theirs || typed.has(field) || notLanded.has(field) || run[run.length - 1] !== (onAir(graphic, cueId, key) ?? lastSent(field))) return null;
      const [before, mine, other] = [base, ours, theirs].map((value) => run.lastIndexOf(value));
      // One of the two is as it was: ours is the newer where presses made it, also where they came back to it.
      if (base === ours) return other >= 0 && mine > other ? 'ours' : null;
      if (base === theirs) return mine > before ? 'ours' : null;
      // Counted away from the base and back to it since: an older figure from between is a late save of that.
      const between = Math.min(mine, other), figures = runs.get(field)!.figures;
      const late = between > run.indexOf(base) && between < before && Math.max(mine, other) > before && io.now() - figures[between].when < COUNT_PROOF_MS;
      return between <= before && !late ? null : mine > other ? 'ours' : 'theirs';
    },
    counted: (cueId, key, base, ours, theirs) => {
      rowsTakenBack(cueId);
      const field = at(cueId, key);
      const list = met.get(field) ?? [];
      const count = list.map((m) => (m.count ? m.value : null)).lastIndexOf(theirs);
      if (count < 0 || count <= lastMet(field, base) || io.now() - list[count].when >= COUNT_PROOF_MS) return null;
      const made = edits.get(field) ?? [], newest = made[made.length - 1];
      // Ours as it was before is an edit only where that is what was typed or chosen last, and no Undo.
      const stand = made.filter((edit) => !edit.gone);
      const mine = ours === base ? stand.slice(-1).filter((edit) => edit.last === ours) : stand.filter((edit) => edit.texts.has(ours));
      if (mine.some((edit) => edit.began > (heardAt.get(field) ?? 0))) return 'ours';
      return ours === base && !(newest && io.now() - newest.when < COUNT_PROOF_MS) ? 'theirs' : null;
    },
    held: (graphic, cueId) => {
      const hold = standing(graphic);
      const kept: Record<string, string> = {};
      let lapsed = false;
      if (hold?.cue !== cueId) return { kept, lapsed, keys: [] };
      for (const [key, { at: heardAt }] of hold.fields) {
        const value = heldValue(graphic, hold, key);
        if (io.now() - heardAt >= CORRECTION_KEPT_MS) lapsed = true;
        else if (value !== undefined) kept[key] = value;
      }
      return { kept, lapsed, keys: [...hold.fields].flatMap(([key, { over }]) => (io.shown(cueId, key) === over ? [key] : [])) };
    },
    landed: (graphic, cueId, figures) => {
      for (const [key, figure] of Object.entries(figures)) {
        const count = counts.get(at(cueId, key));
        if (count?.figure !== figure) continue;
        const hold = holds.get(graphic);
        if (count.undone && hold?.cue === cueId && ![...hold.fields.values()].some(lapsed)) holdCount(hold, key, figure);
        Object.assign(count, { landed: true, undone: false });
      }
    },
    due: (graphic, cueId, staged) => {
      const write: Record<string, string> = {};
      const saved = io.saved(cueId);
      for (const [field, count] of [...counts]) {
        const key = field.slice(at(cueId, '').length);
        if (!field.startsWith(at(cueId, '')) || !saved || !count.landed) continue;
        const airs = (name: string) => lastOn(graphic, cueId, name);
        if (airs(key) !== count.figure) counts.delete(field);
        // Every text that the cue did not hold then, or what it was put right to on air since.
        else if (!staged.includes(key) && Object.entries(count.texts).every(([name, text]) => saved[name] === text || saved[name] === airs(name))) {
          const has = saved[key];
          if (has !== count.figure && count.run.has(has)) write[key] = count.figure;
          else {
            counts.delete(field);
            // No figure of this row on air, so somebody put it in the cue since.
            if (has !== count.figure && holds.get(graphic)?.cue === cueId) holds.get(graphic)!.fields.delete(key);
          }
        }
      }
      return write;
    },
    missed: (cueId, key) => counts.has(at(cueId, key)),
    wasOnAir: (cueId, key) => !!past.get(at(cueId, key))?.includes(io.shown(cueId, key) ?? ''),
    countedOn: (graphic, cueId, key) => {
      lateOver(cueId, key);
      const field = at(cueId, key), run = runOf(field), shown = io.shown(cueId, key), mine = typed.get(field);
      // While another cue is up too: that one says nothing of this.
      const aired = onAir(graphic, cueId, key) ?? lastSent(field);
      return shown !== undefined && aired !== undefined && shown !== aired && run.includes(shown) && run.includes(aired) && mine !== null && mine !== shown && !aheadOf(cueId, key) ? aired : null;
    },
    lastAired: (cueId, key) => lastSent(at(cueId, key)),
  };
}
