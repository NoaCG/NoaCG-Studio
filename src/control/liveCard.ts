// THE LIVE CARD'S LAYOUT (#4685): how one graphic's live controls stand on one compact card, a team's
// buttons and figures beside the team's name. Plain data in, plain data out (scripts/live-card.test.mjs);
// the card draws it (components/home/LiveCard.tsx), and every press stays today's.
//
// Teams are read from what the graphic DECLARES, never guessed: a button whose label names a field
// ("Goal {f0|1}") belongs to that field's team, and field titles already read as a table
// (./fieldTable.ts) or as sides (./cueFieldGroups.ts) say which fields go together. A press that
// touches two teams stays in its section, and unless every team has enough to be a row, nothing is
// grouped: a button beside the wrong team is worse than none beside its team.

import type { FieldDescriptor } from '../model/fieldModel';
import type { ArrangedControl, ArrangedControls } from './controlModel';
import { labelFields } from '../blocks/controlLabels.ts';
import { movedKeys } from './controlModel.ts';
import { groupCueFields } from './cueFieldGroups.ts';
import { fieldTable } from './fieldTable.ts';

/** One control as the card draws it: `words` is its label without the team's name. */
export interface CardControl {
  control: ArrangedControl;
  words: string;
  /** It raises its team's figure (a Goal, a +2): the press the row is for, drawn brighter than the ±. */
  raises?: boolean;
}

/** A section's controls; `caption` is null where its buttons already say it ("Goals" over "Goal"). */
export interface CardSection {
  section: string;
  caption: string | null;
  controls: CardControl[];
}

export interface CardNumber {
  field: FieldDescriptor;
  /** Which figure it is, where the team has several; null for its only one. */
  words: string | null;
}

export interface CardTeam {
  key: string;
  /** The field that holds the team's name. */
  nameField: string;
  /** What the declaration calls the team, for an empty name and to tell two equal names apart. */
  title: string;
  numbers: CardNumber[];
  sections: CardSection[];
}

export interface CardLayout {
  /** Lifted to the top by the production's arrangement. */
  lifted: ArrangedControl[];
  sections: CardSection[];
  teams: CardTeam[];
  /** The headings over the teams' figures and button groups, where every team has the same ones in the
   *  same order: they are then columns, each named once. Null where the teams differ. */
  columns: (string | null)[] | null;
  /** Figures that belong to no team. */
  numbers: CardNumber[];
  /** Hidden behind More by the arrangement. */
  more: ArrangedControl[];
}

interface Band {
  key: string;
  title: string;
  keys: string[];
  nameField: string | null;
  /** The figure's word within the band. */
  wordOf: (key: string) => string;
}

const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The bands the field titles declare: a table's rows, else the sides. */
function titledBands(fields: readonly FieldDescriptor[]): Band[] {
  const labelOf = new Map(fields.map((f) => [f.key, f.label]));
  const kindOf = new Map(fields.map((f) => [f.key, f.kind]));
  const firstText = (keys: readonly string[]) => keys.find((k) => kindOf.get(k) === 'text') ?? null;
  const table = fieldTable(fields);
  if (table) {
    return table.rows.map((row, i) => {
      const keys = row.cells.filter((c) => c !== null);
      return {
        key: `row-${i}`,
        title: row.section ? `${row.section}, ${row.title}` : row.title,
        keys,
        nameField: firstText(keys),
        wordOf: (key) => table.columns[row.cells.indexOf(key)] ?? labelOf.get(key) ?? key,
      };
    });
  }
  return groupCueFields([...fields])
    .filter((g) => g.side)
    .map((g) => {
      const name = firstText(g.keys);
      return {
        key: g.id,
        title: (name && labelOf.get(name)) || `${g.side}`,
        keys: g.keys,
        nameField: name,
        wordOf: (key) => tidy((labelOf.get(key) ?? key).replace(new RegExp(`\\b${g.side}\\b`), ' ')),
      };
    });
}

/** The one field a control's declared label names, with the label's other words, or null. A pick, a
 *  label naming several fields, a figure ("Undo {score}") or nothing but the name is not a team's button. */
function namedTeam(control: ArrangedControl, isName: (key: string) => boolean): { field: string; words: string } | null {
  const declared = control.button.labelTemplate;
  if (!declared || control.options) return null;
  const named = labelFields(declared);
  if (named.length !== 1 || !isName(named[0].key)) return null;
  const words = tidy(declared.replace(/\{[^{}]*\}/, ' '));
  return words ? { field: named[0].key, words } : null;
}

/** Whether a section's own buttons already say its name: "Goals" over "Goal", "Clock" over "Start clock". */
const says = (section: string, words: readonly string[]): boolean => {
  const stem = section.toLowerCase().replace(/s$/, '');
  return words.some((w) => w.toLowerCase().includes(stem));
};

function sectioned(entries: readonly { section: string; control: CardControl }[], alone: boolean): CardSection[] {
  const out: CardSection[] = [];
  for (const { section, control } of entries) {
    const at = out.find((s) => s.section === section);
    if (at) at.controls.push(control);
    else out.push({ section, caption: null, controls: [control] });
  }
  for (const s of out) s.caption = (alone && s.section === 'Actions') || says(s.section, s.controls.map((c) => c.words)) ? null : s.section;
  return out;
}

/** The teams' shared headings, or null where two teams' rows are not made alike. */
function teamColumns(teams: readonly CardTeam[]): (string | null)[] | null {
  const made = (t: CardTeam) => JSON.stringify([t.numbers.map((n) => n.words), t.sections.map((s) => [s.section, s.caption, s.controls.length])]);
  if (!teams.every((t) => made(t) === made(teams[0]))) return null;
  return [...teams[0].numbers.map((n) => n.words), ...teams[0].sections.map((s) => s.caption)];
}

export function liveCardLayout(arranged: ArrangedControls, numbers: readonly FieldDescriptor[], fields: readonly FieldDescriptor[]): CardLayout {
  const labelOf = new Map(fields.map((f) => [f.key, f.label]));
  const isName = (key: string) => fields.some((f) => f.key === key && f.kind === 'text');
  const whole = (control: ArrangedControl): CardControl => ({ control, words: control.label });
  const entries = arranged.sections.flatMap(([section, controls]) => controls.map((control) => ({ section, control })));
  const flat: CardLayout = {
    lifted: arranged.pinned,
    sections: sectioned(entries.map((e) => ({ section: e.section, control: whole(e.control) })), arranged.sections.length === 1),
    teams: [],
    columns: null,
    numbers: numbers.map((field) => ({ field, words: field.label })),
    more: arranged.more,
  };

  const bands = titledBands(fields);
  const bandOf = new Map(bands.flatMap((b) => b.keys.map((k) => [k, b] as const)));
  // A label may name a team the titles do not band: its team is that field and what its buttons move.
  const everyControl = [...entries.map((e) => e.control), ...arranged.pinned, ...arranged.more];
  const claims = new Map<string, Set<Band>>();
  const namedBy = new Map<Band, string>();
  for (const control of everyControl) {
    const named = namedTeam(control, isName);
    if (!named) continue;
    let band = bandOf.get(named.field);
    if (!band) {
      band = { key: `field-${named.field}`, title: labelOf.get(named.field)!, keys: [named.field], nameField: named.field, wordOf: (k) => labelOf.get(k) ?? k };
      bands.push(band);
      bandOf.set(named.field, band);
    }
    // Two names in one band (a match's home and away) are two teams in one row: nothing is grouped.
    if ((namedBy.get(band) ?? named.field) !== named.field) return flat;
    namedBy.set(band, named.field);
    band.nameField = named.field;
    for (const key of movedKeys(control.button)) if (!bandOf.has(key)) claims.set(key, (claims.get(key) ?? new Set()).add(band));
  }
  /** Fields that are a team's only because its button moves them: a figure of these says what it is. */
  const joined = new Set<string>();
  for (const [key, by] of claims) {
    if (by.size !== 1) continue;
    const [band] = by;
    band.keys.push(key);
    bandOf.set(key, band);
    joined.add(key);
  }

  /** The one team a control is about, by its label and by what it moves. */
  const teamOf = (control: ArrangedControl): { band: Band; words: string } | null => {
    if (control.options) return null;
    const named = namedTeam(control, isName);
    // Two names in one label are two teams, and a figure's is none.
    if (!named && labelFields(control.button.labelTemplate ?? '').length > 0) return null;
    const moved = movedKeys(control.button);
    const touched = new Set(moved.map((k) => bandOf.get(k)));
    if (named) touched.add(bandOf.get(named.field));
    if (touched.size !== 1) return null;
    const [band] = touched;
    if (!band) return null;
    // A word the production chose stands whole.
    return { band, words: named && control.named ? named.words : control.label };
  };

  const own = entries.map((e) => ({ ...e, team: teamOf(e.control) }));
  const teams = bands.flatMap((band): CardTeam[] => {
    const controls = own.filter((e) => e.team?.band === band);
    const figures = numbers.filter((n) => bandOf.get(n.key) === band);
    if (controls.length + figures.length === 0) return [];
    return [{
      key: band.key,
      // With no button to say it, a row of several texts and figures has no one name: a match, not a team.
      nameField: namedBy.has(band) || figures.length < 2 || band.keys.filter(isName).length < 2 ? (band.nameField ?? '') : '',
      title: band.title,
      numbers: figures.map((field) => ({ field, words: joined.has(field.key) ? field.label : figures.length > 1 ? band.wordOf(field.key) : null })),
      sections: sectioned(controls.map((e) => ({ section: e.section, control: { control: e.control, words: e.team!.words, raises: figures.some((f) => (e.control.button.adjust?.[f.key] ?? 0) > 0) } })), arranged.sections.length === 1),
    }];
  });
  const enough = (t: CardTeam) => !!t.nameField && (t.numbers.length > 0 || t.sections.reduce((n, s) => n + s.controls.length, 0) >= 2);
  if (teams.length < 2 || !teams.every(enough)) return flat;
  return {
    ...flat,
    sections: sectioned(own.filter((e) => !e.team).map((e) => ({ section: e.section, control: whole(e.control) })), arranged.sections.length === 1),
    teams,
    columns: teamColumns(teams),
    numbers: numbers.filter((n) => !bandOf.has(n.key)).map((field) => ({ field, words: field.label })),
  };
}

/** What each team is called now: its name as the graphic has it, its declared title where there is
 *  none, and both where two teams read the same. */
export function cardTeamNames(teams: readonly Pick<CardTeam, 'nameField' | 'title'>[], values: Readonly<Record<string, string>> | null): string[] {
  const own = teams.map((t) => tidy(String((values && Object.prototype.hasOwnProperty.call(values, t.nameField) ? values[t.nameField] : '') ?? '')));
  return teams.map((t, i) => {
    if (!own[i]) return t.title;
    return own.some((n, j) => j !== i && n.toLowerCase() === own[i].toLowerCase()) ? `${t.title}: ${own[i]}` : own[i];
  });
}

/** Each name in two parts where another begins alike ("Northview Basketball Blue" beside "… Gold"): cut
 *  short, the first part gives way and the part that tells them apart stays, from its word's start where
 *  it has one ("Harbour-Red"). `end` is empty otherwise. */
export function cardNameParts(names: readonly string[]): { start: string; end: string }[] {
  const lower = names.map((n) => n.toLowerCase());
  return names.map((name, i) => {
    let alike = 0;
    lower.forEach((other, j) => {
      let n = 0;
      while (j !== i && other !== lower[i] && n < name.length && other[n] === lower[i][n]) n++;
      alike = Math.max(alike, n);
    });
    if (alike < 4) return { start: name, end: '' };
    let cut = alike;
    while (cut > 0 && name[cut] !== ' ' && !/\p{P}/u.test(name[cut - 1])) cut--;
    // One long word: cut where they differ, never inside a character.
    if (cut === 0) for (cut = alike; cut > 0 && /[\p{M}\uDC00-\uDFFF]/u.test(name[cut] ?? ''); ) cut--;
    return cut > 0 ? { start: name.slice(0, cut), end: name.slice(cut) } : { start: name, end: '' };
  });
}

/** A figure as the card shows it: a dash where the page has none to show. */
export function cardFigure(field: string, values: Readonly<Record<string, string>> | null): string {
  if (!values || !Object.prototype.hasOwnProperty.call(values, field)) return '\u2013';
  return String(values[field] ?? '').trim() || '\u2013';
}
