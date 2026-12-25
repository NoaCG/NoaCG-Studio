// The coverage matrix: the frames a reviewer looks at before a graphic is handed in, from the
// package's own contract (its fields, events and steps) and a brief's stress values
// (docs/work-specs/noacg-harness/spec.md section 3.2). `noacg coverage` renders it; the plan
// below is pure, so what the matrix holds is tested without a browser (cli/test/coverage.test.mjs).
//
//   values   the sample values; text at the brief's long value or 1.7x its sample (a ticker
//            label stays at its configured value unless the brief replaces it); every
//            field but the first text empty, or the sole headline or story cleared when
//            that would repeat the sample; on a two-sided board the long values on one side
//            at a time; a list (a `lines` field) at the most items a brief allows, a decimal
//            leader first; the middle logo alone in a three-slot sponsor strip
//   grounds  the video plate and a light plate (and a busy plate when the brief's background is
//            `busy:`), so dark and bright backgrounds are both seen
//   states   off; the Take as a strip (0, 120, 300, 600 ms, settled, and 10 s later for a clock);
//            every declared event from the settled Take, as the same strip; every extra step
//            through Next; the long and the empty values at the end of the default path; an
//            update of the first text, and of each list and number at the end of that path (at most
//            MAX_UPDATES); Out from the Take and from the end of the path; a second
//            Take after that Out. Settled is 1.5 s or the end of the timeline the last press
//            started, whichever is later, and each press before the last waits for its own
//            timeline (screenshot.ts `settleAt`)
//   crops    every field element of the long-value frame at native pixels, because a full-HD
//            frame is read downscaled
//
// One render is one operator sequence in a page of its own (screenshot.ts `shootSequence`), and a
// strip is one render shot at several times, so the matrix costs a render per row, not per frame.

import type { ControlButton, SpxTemplate } from './bridgeClient.js';
import { safe, type FrameOp } from './screenshot.js';
import { editorialTable, headingControlProblem, standingsCases, tableNameCases } from './standings.js';

/** The strip's times after the op that starts it: the entrance or transition, then settled. */
export const STRIP_MS = [0, 120, 300, 600, 1500] as const;
/** The strip's settled moment: never earlier than this, and later when the timeline runs longer. */
export const SETTLED_MS = STRIP_MS[STRIP_MS.length - 1];
/** The frame after time has passed, for a graphic with a clock (and harmless for one without). */
export const LATER_MS = 10_000;
/** How much longer than its sample a text is in the long-value frames, when the brief names none. */
export const LONG_FACTOR = 1.7;
/** The shortest long label of a `Label | value` line (a poll option, a standings row). */
export const LONG_LABEL_MIN = 32;
/** The most items a list is shot with: a poll brief allows three to five options, and a list
 *  graphic that breaks at its largest count passes every smaller frame (#1251). */
export const MOST_ITEMS = 5;
/** The shares a full list's `Label | number` lines take, largest first: a decimal leader is the
 *  widest figure a vote shows (`33.33%` cut its LEADING chip to "LEADINC"). */
const MOST_SHARES = ['33.33', '25.5', '20.17', '12', '9'];
/** Next is walked at most this far: a 40-step quiz says nothing new at step 7. */
export const MAX_NEXT_STEPS = 5;
/** The most update strips: the first text, then each list and number in field order. A poll, a
 *  score or a ticker changes on air in those, and a board with ten scores says nothing new after
 *  the third (#3582). */
export const MAX_UPDATES = 4;

export type Ground = 'video' | 'light' | 'busy';

export interface CoverageRender {
  /** The file stem: `sample-video`, `take`, `event-goalhome`, `next-2`, `update`, `out`. */
  name: string;
  /** The value set the Take airs. */
  values: string;
  ground: Ground;
  /** What the render shows, in words a reviewer reads. */
  state: string;
  /** The ops after the Take. */
  ops: FrameOp[];
  /** When to shoot, after the last op. */
  offsets: number[];
  /** Field ids to crop at native pixels from the last frame. */
  crops?: string[];
  /** Expected category in a settled ticker frame. An empty string requires the slot to close. */
  tickerLabel?: string;
  /** Image fields of the standard sponsor row, in slot order. */
  sponsorStrip?: string[];
  /** Check team identities, original positions and statistics in this settled frame. */
  standings?: true | 'headings';
}

export interface CoveragePlan {
  headingProblem?: string;
  /** The data each value set airs, by name. */
  valueSets: Record<string, Record<string, string>>;
  /** The value set the presses, steps, updates and Out are shot with. */
  worked: string;
  grounds: Ground[];
  renders: CoverageRender[];
  /** What the plan had to decide that a reader should know (an unmapped stress key, a picture). */
  notes: string[];
  /** Where each stress key's value went in the long frames, keyed as the stress gave it. */
  placement: Record<string, StressPlacement>;
  /** The fields a picture check loads its stand-ins in; none for a sponsor row, which has its own. */
  pictureKeys: string[];
}

/** Where a stress value went: the field id and the rule that put it there (`id`: the key is that
 *  field's id; `position`: an `fN` key, the Nth data field, hidden ones counted; `picture`: a
 *  test picture moved to the next free picture field; `logo`: the brief's logo), or no field and
 *  why (`unmapped`: no field of that id or position; `no image field`: a picture with no picture
 *  field free; `not a picture`: an image field's value or a logo that is not `bright:` or `dark:`). */
export type StressPlacement =
  | { to: string; by: 'id' | 'position' | 'picture' | 'logo' }
  | { to: null; by: 'unmapped' | 'no image field' | 'not a picture' };

export interface CoverageInput {
  type: SpxTemplate['type'];
  html: SpxTemplate['html'];
  fields: SpxTemplate['fields'];
  /** Every data field at its default (the bridge's `defaultData`). */
  defaults: Record<string, string>;
  buttons: ControlButton[];
  /** `inspect`'s step count: 1 for none, -1 for dynamic. */
  stepCount: number;
  /** A brief's stress values: field ids, or `f0`, `f1`... in field order; `logo`, `background`. */
  stress?: Record<string, string>;
  /** Values the graphic holds while it is worked (`--data`), over the sample: a winner left empty
   *  in the sample on purpose is there when Reveal is pressed (#769). */
  pressed?: Record<string, string>;
}

const TEXT = new Set(['textfield', 'textarea']);
const NUMBER = 'number';
const IMAGE = 'filelist';

/** A test picture for a brief's `bright:` or `dark:` logo: a crest on a transparent ground. */
const svgDataUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

export function fixtureLogo(polarity: 'bright' | 'dark'): string {
  const [fill, line] = polarity === 'bright' ? ['#ffffff', '#e4e4e4'] : ['#0b1f3a', '#141414'];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400"><path d="M200 20 L360 80 V200 C360 300 290 360 200 385 C110 360 40 300 40 200 V80 Z" fill="${fill}" stroke="${line}" stroke-width="14"/><circle cx="200" cy="190" r="70" fill="none" stroke="${line}" stroke-width="14"/></svg>`;
  return svgDataUri(svg);
}

/** A stand-in photo for an image field nobody filled: hills in haze under an evening sky, edge to
 *  edge. It has to read as a photograph: a flat figure in a light border read as a missing image,
 *  and reviewers failed graphics whose picture slot worked (#4077). The title inside the file says
 *  whose it is, and names the field it fills, so two slots never hold the same picture. */
export function fixturePhoto(key = '', width = 1000, height = 1000): string {
  const x = (share: number) => Math.round(width * share);
  const y = (share: number) => Math.round(height * share);
  const ridge = (base: number, seed: number) => {
    const at = (i: number) => (Math.sin(i * 2.1 + seed) + Math.sin(i * 0.9 + seed * 3)) * 0.035;
    const curve = Array.from({ length: 12 }, (_, i) => `S${x((i - 0.5) / 11)} ${y(base + at(i) * 0.9)} ${x(i / 11)} ${y(base + at(i))}`).join('');
    return `M${x(-0.1)} ${height}V${y(base)}${curve}H${x(1.1)}V${height}Z`;
  };
  const noise = (across: number, down: number, seed: number) =>
    `<feTurbulence type="fractalNoise" baseFrequency="${(across / width).toFixed(5)} ${(down / height).toFixed(5)}" numOctaves="5" seed="${seed}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><title>noacg coverage test photo ${safe(key, '')}</title><defs>`
    + '<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4f79a8"/><stop offset=".45" stop-color="#c9b8ae"/><stop offset=".62" stop-color="#f4cf9c"/></linearGradient>'
    + '<linearGradient id="field" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5c6b45"/><stop offset="1" stop-color="#2c3a24"/></linearGradient>'
    + '<radialGradient id="sun"><stop offset="0" stop-color="#fffbe6"/><stop offset=".12" stop-color="#ffeebc"/><stop offset="1" stop-color="#ffd890" stop-opacity="0"/></radialGradient>'
    + `<filter id="clouds" x="0" y="0" width="1" height="1">${noise(3, 11, 4)}<feColorMatrix values="0 0 0 0 1 0 0 0 0 .95 0 0 0 0 .9 1.9 0 0 0 -.8"/></filter>`
    + `<filter id="trees">${noise(14, 14, 7)}<feDisplacementMap in="SourceGraphic" scale="${y(0.09)}" xChannelSelector="R" yChannelSelector="G"/><feGaussianBlur stdDeviation="${(Math.max(width, height) / 700).toFixed(2)}"/></filter>`
    + `<filter id="grass" x="0" y="0" width="1" height="1">${noise(40, 60, 9)}<feColorMatrix values="0 0 0 0 .08 0 0 0 0 .1 0 0 0 0 .04 1.6 0 0 0 -.55"/><feComposite in2="SourceGraphic" operator="in"/><feMerge><feMergeNode in="SourceGraphic"/><feMergeNode/></feMerge></filter></defs>`
    + `<rect width="${width}" height="${height}" fill="url(#sky)"/><rect width="${width}" height="${y(0.6)}" filter="url(#clouds)" opacity=".75"/><circle cx="${x(0.64)}" cy="${y(0.5)}" r="${Math.round(Math.min(width, height) * 0.42)}" fill="url(#sun)"/>`
    + `<g filter="url(#trees)"><path d="${ridge(0.58, 1)}" fill="#c3aca4"/><path d="${ridge(0.64, 4)}" fill="#93908f"/><path d="${ridge(0.7, 2.4)}" fill="#5f6a62"/></g><path d="${ridge(0.8, 5.2)}" fill="url(#field)" filter="url(#grass)"/></svg>`;
  return svgDataUri(svg);
}

/** The shapes a real picture arrives in: a film still or a press photo, and a phone portrait. */
export const PICTURE_SHAPES = [
  { name: 'wide', words: '16:9', width: 1600, height: 900 },
  { name: 'tall', words: 'tall 9:16', width: 900, height: 1600 },
] as const;

/** A filelist field that holds a picture: no extension named, or an image one. A filelist can
 *  also list video or audio, which a picture would break rather than fill. */
const PICTURE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif']);
/** Plain splitting, no regex alternation over the whole list: a nested repeat there backtracks
 *  exponentially on a long list that ends in a non-picture extension. */
function holdsPictures(extension: string | undefined): boolean {
  return (extension ?? '')
    .toLowerCase()
    .split(/[\s,|]+/)
    .filter(Boolean)
    .every((ext) => PICTURE_EXTENSIONS.has(ext.replace(/^\./, '')));
}

const LETTER = /\p{L}/u;
/** At least two words, so a name or a title and not a code. */
const isWords = (cell: string) => cell.split(/\s+/).filter((word) => LETTER.test(word)).length > 1;

/** `value` grown to `factor` times its length, and to at least `min` characters, by repeating its
 *  words and closing on its own last word. A value that just stopped ("...a question for the") read
 *  as cut off in a frame that showed all of it, so reviewers failed graphics that held every word. */
export function longer(value: string, factor = LONG_FACTOR, min = 0): string {
  if (value.includes('\n')) return value.split('\n').map((line) => longer(line, factor)).join('\n');
  // A `Label | value` line grows its label, to at least a label an operator might really type: a
  // runtime reads the cells after the first as numbers or codes, a long number column shows no
  // long label, and a one-word sample (`Yes`) grown 1.7 times still fits any row (#1246). A later
  // cell of several words is a title or a name and grows too; a line that opens with a time or a
  // number keeps it and grows what it stands before (#769).
  const cells = value.split('|');
  if (cells.length > 1 && cells[0].trim()) {
    const label = [LETTER.test(cells[0]) ? 0 : -1, cells.findIndex(isWords), cells.findIndex((c) => LETTER.test(c)), 0].find((i) => i >= 0);
    return cells
      .map((c, i) => (i === label ? longer(c, factor, LONG_LABEL_MIN) : i > 0 && isWords(c) ? longer(c, factor) : c.trim()))
      .join(' | ')
      .trimEnd();
  }
  const text = value.trim();
  if (!text) return 'A long value that fills the line';
  const target = Math.max(Math.ceil(text.length * factor), min);
  const words = text.split(/\s+/);
  let out = text;
  const last = words[words.length - 1];
  for (let i = 0; out.length + last.length + 1 < target; i++) out += ` ${words[i % words.length]}`;
  return out.endsWith(last) && out.length >= target ? out : `${out} ${last}`;
}

/** A list `value` filled to `items` lines, or null when it is no list (one line) or already
 *  has that many. The sample's own lines repeat in order; a `Label | number` line takes the
 *  next of the descending shares, so the first line leads with a decimal. Lines with more cells
 *  (a standings row) keep theirs. */
export function fullest(value: string, items = MOST_ITEMS): string | null {
  const lines = value.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2 || lines.length >= items) return null;
  return Array.from({ length: items }, (_, i) => {
    const line = lines[i % lines.length];
    const cells = line.split('|').map((c) => c.trim());
    const share = /^-?\d+(?:[.,]\d+)?(%?)$/.exec(cells[1] ?? '');
    return cells.length === 2 && cells[0] && share && MOST_SHARES[i] ? `${cells[0]} | ${MOST_SHARES[i]}${share[1]}` : line;
  }).join('\n');
}

/** A live change of a field's value: a number one up (a goal, a vote), a list's numbers one line
 *  down so every bar moves and the lead changes, and a list with no numbers at its long lines. */
export function updated(value: string, ftype: string, long: string): string {
  if (ftype === NUMBER) {
    const n = Number(value.trim().replace(',', '.'));
    return value.trim() && Number.isFinite(n) ? String(Math.round((n + 1) * 100) / 100) : '1';
  }
  const lines = value.split('\n');
  const cells = lines.map((line) => line.split('|'));
  const at = cells.flatMap((c, i) => (c.length >= 2 && /^\s*-?\d+(?:[.,]\d+)?%?\s*$/.test(c[1]) ? [i] : []));
  if (at.length >= 2) {
    const moved = cells.map((c) => [...c]);
    at.forEach((line, k) => { moved[line][1] = ` ${cells[at[(k + at.length - 1) % at.length]][1].trim()}${cells[line].length > 2 ? ' ' : ''}`; });
    const out = moved.map((c) => c.join('|')).join('\n');
    if (out !== value) return out;
  }
  return long;
}

/** The two sides of a two-sided board: text fields whose titles differ only by a side word
 *  (home/away, left/right, red/blue, 1/2, A/B). Null when the graphic has no such pair. */
export function sidesOf(fields: SpxTemplate['fields']): [string[], string[]] | null {
  const PAIRS: Array<[string, string]> = [['home', 'away'], ['left', 'right'], ['red', 'blue'], ['1', '2'], ['a', 'b']];
  const texts = fields.filter((f) => TEXT.has(f.ftype) || f.ftype === 'number');
  for (const [one, two] of PAIRS) {
    const sideOf = (title: string, word: string) => {
      const tokens = title.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      return tokens.includes(word) ? tokens.filter((t) => t !== word).join(' ') : null;
    };
    const left: string[] = [];
    const right: string[] = [];
    for (const f of texts) {
      const restOne = sideOf(f.title ?? '', one);
      if (restOne === null) continue;
      const partner = texts.find((g) => g !== f && sideOf(g.title ?? '', two) === restOne);
      if (!partner) continue;
      left.push(f.field);
      right.push(partner.field);
    }
    if (left.length) return [left, right];
  }
  return null;
}

/** The brief's stress values keyed by this package's field ids. A brief keys them `f0`, `f1`...
 *  in its type's field order; a package that names its fields so takes them by id, any other by
 *  position among its data fields. A value that describes a test picture (`bright:`, `dark:`) is
 *  never a text: when its place is not a picture field, it goes to the next free one in field
 *  order, or is left out (`homeless`) when none is free (#1435). `imageKeys`: the fields that
 *  hold pictures. A text that happens to start `Dark:` is read as a picture too. */
export function mapStress(stress: Record<string, string>, dataKeys: string[], imageKeys: string[] = []): { values: Record<string, string>; unmapped: string[]; homeless: string[]; placement: Record<string, StressPlacement> } {
  const values: Record<string, string> = {};
  const unmapped: string[] = [];
  const moving: string[] = [];
  const placement: Record<string, StressPlacement> = {};
  for (const [key, value] of Object.entries(stress)) {
    if (key === 'logo' || key === 'background') continue;
    const m = /^f(\d+)$/.exec(key);
    const byId = dataKeys.includes(key);
    const target = byId ? key : m ? dataKeys[Number(m[1])] : undefined;
    if (!target) {
      unmapped.push(key);
      placement[key] = { to: null, by: 'unmapped' };
    } else if (isPicture(value) && !imageKeys.includes(target)) moving.push(key);
    else {
      values[target] = value;
      placement[key] = { to: target, by: byId ? 'id' : 'position' };
    }
  }
  const homeless: string[] = [];
  const free = imageKeys.filter((k) => values[k] === undefined);
  const position = (key: string) => { const i = dataKeys.indexOf(key); return i >= 0 ? i : Number(/^f(\d+)$/.exec(key)?.[1] ?? 0); };
  for (const key of moving.sort((a, b) => position(a) - position(b))) {
    const to = free.shift();
    if (to) {
      values[to] = stress[key];
      placement[key] = { to, by: 'picture' };
    } else {
      homeless.push(key);
      placement[key] = { to: null, by: 'no image field' };
    }
  }
  return { values, unmapped, homeless, placement };
}

const isPicture = (value: string) => /^(bright|dark)\s*:/i.test(value.trim());

/** A stress value for an image field that describes a test picture becomes that picture. */
function picture(value: string): string | null {
  const m = /^(bright|dark)\s*:/i.exec(value.trim());
  return m ? fixtureLogo(m[1].toLowerCase() as 'bright' | 'dark') : null;
}

/** Compare only the visible label slots. Stories may contain the same words as the label. */
export function tickerLabelProblem(expected: string, slots: string[]): string | null {
  const normal = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase();
  if (!normal(expected)) return slots.length ? 'Hide the ticker label block when the label is empty.' : null;
  return slots.length === 1 && normal(slots[0]) === normal(expected)
    ? null
    : 'Show the configured ticker label exactly once in its label block.';
}

export function coveragePlan(input: CoverageInput): CoveragePlan {
  const notes: string[] = [];
  const dataKeys = Object.keys(input.defaults);
  const byKey = new Map(input.fields.map((f) => [f.field, f]));
  // The ticker contract (src/templates/tickers/shared.ts) assigns f0 to the
  // story list and f1 to its category. Titles and sample text are editable.
  const stories = input.type === 'ticker' && byKey.get('f0')?.ftype === 'textarea';
  const ticker = stories && byKey.get('f1')?.ftype === 'textfield';
  const fixedTicker = stories && byKey.get('f1')?.ftype === 'hidden' && /\bticker-(?:label|masthead)\b/.test(input.html);
  const textKeys = dataKeys.filter((k) => TEXT.has(byKey.get(k)?.ftype ?? ''));
  const imageKeys = dataKeys.filter((k) => byKey.get(k)?.ftype === IMAGE);
  // A sponsor rotation has the same fields but a stage instead of a row.
  const sponsors = input.type === 'bug' && imageKeys.length === 3 && /\bcorner-bug-row\b/.test(input.html)
    ? input.fields.filter((f) => imageKeys.includes(f.field) && holdsPictures(f.extension)).map((f) => f.field)
    : [];
  const sponsorStrip = sponsors.length === 3;
  const { values: stress, unmapped, homeless, placement } = mapStress(input.stress ?? {}, dataKeys, imageKeys.filter((k) => holdsPictures(byKey.get(k)?.extension)));
  if (unmapped.length) notes.push(`stress keys with no field here: ${unmapped.join(', ')}`);
  if (homeless.length) notes.push(`stress pictures with no image field free to show them, left out of every text field: ${homeless.join(', ')}`);

  const sample = { ...input.defaults };
  const long = { ...sample };
  for (const key of dataKeys) {
    const kind = byKey.get(key)?.ftype ?? '';
    const given = stress[key];
    if (kind === IMAGE) {
      const pic = given ? picture(given) : null;
      if (pic) long[key] = pic;
      else if (given) {
        for (const [k, p] of Object.entries(placement)) if (p.to === key) placement[k] = { to: null, by: 'not a picture' };
        notes.push(`${key}: "${given.slice(0, 40)}" is not a bright: or dark: picture, so the sample image stays`);
      }
    } else if (given !== undefined) long[key] = given;
    else if (TEXT.has(kind) && !(ticker && key === 'f1')) long[key] = longer(sample[key] ?? '');
  }
  // A brief's `logo` is the operator's logo for a type with no image field of its own; a package
  // that has one shows it there, in the first image field the brief gave no picture of its own.
  const logo = input.stress?.logo ? picture(input.stress.logo) : null;
  const logoKey = imageKeys.find((k) => stress[k] === undefined && holdsPictures(byKey.get(k)?.extension));
  if (input.stress?.logo) {
    if (logo && logoKey) {
      long[logoKey] = logo;
      placement.logo = { to: logoKey, by: 'logo' };
    } else {
      placement.logo = { to: null, by: logo ? 'no image field' : 'not a picture' };
      notes.push(`the brief's logo (${input.stress.logo.slice(0, 40)}) is not drawn: ${!logo ? 'it is not a bright: or dark: picture' : 'this package has no image field free to show it'}`);
    }
  }
  // An image field nobody filled (a guest photo, a sponsor logo) would be empty in every frame,
  // so the look with a picture was never shown (issue #769, the lower-third trial). The long set
  // shows a stand-in photo there, or numbered marks to distinguish the sponsors.
  const stoodIn: string[] = [];
  for (const key of imageKeys) {
    if (sponsorStrip) {
      if (!long[key]?.trim()) long[key] = svgDataUri(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="white"/><text x="100" y="80" text-anchor="middle" font-size="80">${sponsors.indexOf(key) + 1}</text></svg>`);
    } else if (!long[key] && stress[key] === undefined && holdsPictures(byKey.get(key)?.extension)) {
      long[key] = fixturePhoto(key);
      stoodIn.push(byKey.get(key)?.title || key);
    }
  }
  if (stoodIn.length) notes.push(`the landscape photo in ${stoodIn.join(', ')} is coverage's own test picture, shown in the long frames because the field is empty`);
  // A number nobody has entered (a judge who has not scored) is empty too: a design that must
  // not air it as 0 is shown doing so (#3213).
  const numberKeys = dataKeys.filter((k) => byKey.get(k)?.ftype === NUMBER);
  const empty = { ...sample };
  const first = ticker ? 'f0' : textKeys[0];
  for (const key of [...textKeys, ...numberKeys, ...imageKeys]) if (key !== first) empty[key] = '';
  // With only a headline or story and fixed wording, the empty shot would repeat the sample.
  if ((input.type === 'blank' || stories) && textKeys.length === 1 && dataKeys.every((k) => empty[k] === sample[k])) {
    empty[first] = '';
  }
  const valueSets: Record<string, Record<string, string>> = { sample, long, empty };
  // Rosters and timing towers also use results-board, but have no standings columns.
  const standings = input.type === 'results-board' && byKey.get('f2')?.ftype === 'textarea' &&
    byKey.has('f3') && input.html.includes('results-board-columns') && input.html.includes('results-board-rows');
  let headingProblem: string | null = null;
  if (standings) {
    if (byKey.get('f3')?.ftype !== 'hidden') headingProblem = headingControlProblem(sample.f3, stress.f3);
    empty.f2 = '';
    Object.assign(valueSets, standingsCases(sample));
    notes.push('The standings cases change the teams and columns only. The sample title and subtitle may refer to a different competition or round.');
    if (sample.f2?.trim()) valueSets.editorial = editorialTable(sample);
  } else if (textKeys.length === 1 && byKey.get(first)?.ftype === 'textarea' && !ticker &&
      sample[first].includes('\n') && sample[first].includes('|')) {
    // When the only text is a table, keeping the first text just repeats the sample.
    empty[first] = '';
    if (input.type === 'blank') Object.assign(valueSets, tableNameCases(sample, first));
  }
  if (sponsorStrip) {
    // A middle logo exposes empty space left on either side. Keep the heading.
    const [left, middle, right] = sponsors;
    valueSets['one-sponsor'] = { ...sample, [left]: '', [middle]: sample[middle]?.trim() || long[middle], [right]: '' };
  }
  // A list at its most items: the sample's own lines, so this frame shows the count and nothing
  // else the long frame already shows.
  const most = { ...sample };
  const listKeys: string[] = [];
  for (const key of dataKeys) {
    if (byKey.get(key)?.ftype !== 'textarea') continue;
    const full = fullest(sample[key] ?? '');
    if (full) { most[key] = full; listKeys.push(key); }
  }
  if (listKeys.length) valueSets.most = most;
  const sides = sidesOf(input.fields.filter((f) => dataKeys.includes(f.field)));
  if (sides) {
    sides.forEach((side, i) => {
      const set = { ...sample };
      for (const key of side) set[key] = long[key];
      valueSets[`long-side-${i + 1}`] = set;
    });
  }

  const grounds: Ground[] = ['video', 'light'];
  if (/^busy\s*:/i.test(input.stress?.background ?? '')) grounds.push('busy');

  const settled = (values: string) => ({
    values, offsets: [SETTLED_MS],
    // A fixed category can leave with the last story. An editable category still gets its own clear test.
    ...(ticker || (fixedTicker && valueSets[values].f0?.trim()) ? { tickerLabel: valueSets[values].f1 ?? '' } : {}),
    ...(sponsorStrip ? { sponsorStrip: sponsors } : {}),
    ...(standings && (values === 'empty' || values.startsWith('standings-')) ? { standings: true as const }
      : standings && ['sample', 'editorial', 'long'].includes(values) ? { standings: 'headings' as const } : {}),
  });
  const strip = [...STRIP_MS];
  const renders: CoverageRender[] = [];
  for (const values of Object.keys(valueSets)) {
    for (const ground of grounds) {
      renders.push({
        name: `${values}-${ground}`,
        ...settled(values),
        ground,
        // The first text stays, so the frame says which: read as "empty values", a full list looked wrong.
        state: values === 'empty' && empty[first] ? `on air, settled, every value but ${byKey.get(first)?.title || first} taken out` : 'on air, settled',
        ops: [],
        ...(values === 'long' && ground === 'video' ? { crops: [...textKeys, ...imageKeys] } : {}),
        ...(values === 'most' && ground === 'video' ? { crops: listKeys } : {}),
      });
    }
  }
  renders.push({ name: 'take', values: 'sample', ground: 'video', state: 'the Take', ops: [], offsets: [...strip, LATER_MS] });
  // After the Take the graphic is worked with the values an operator would have filled in.
  if (input.pressed) valueSets.pressed = { ...sample, ...input.pressed };
  const worked = input.pressed ? 'pressed' : 'sample';
  const longAt = (key: string) =>
    input.pressed?.[key] !== undefined && stress[key] === undefined && TEXT.has(byKey.get(key)?.ftype ?? '') ? longer(input.pressed[key]) : long[key];
  for (const button of input.buttons) {
    renders.push({ name: `event-${safe(button.event, 'x')}`, values: worked, ground: 'video', state: `${button.label || button.event} after the Take`, ops: [{ kind: 'event', event: button.event }], offsets: [...strip, LATER_MS] });
  }
  const steps = input.stepCount === -1 ? 3 : Math.min(Math.max(input.stepCount, 1), MAX_NEXT_STEPS + 1);
  for (let k = 1; k < steps; k++) {
    renders.push({ name: `next-${k + 1}`, values: worked, ground: 'video', state: `step ${k + 1} through Next`, ops: Array.from({ length: k }, () => ({ kind: 'next' }) as FrameOp), offsets: strip });
  }
  // The end of the default path: a reveal graphic shows its values only there, so the long and
  // the empty values are shot there too, and Out and a second Take start from it (#3213).
  const path: FrameOp[] = Array.from({ length: steps - 1 }, () => ({ kind: 'next' }) as FrameOp);
  const end = `step ${steps}${steps > 1 ? ', the end of the path through Next' : ''}`;
  if (steps > 1) {
    renders.push({ name: 'long-end', ...settled('long'), ground: 'video', state: `long values at ${end}, settled`, ops: path, crops: [...textKeys, ...numberKeys, ...imageKeys] });
    renders.push({ name: 'empty-end', ...settled('empty'), ground: 'video', state: `empty values at ${end}, settled`, ops: path });
    if (standings) {
      for (const values of ['long', 'empty']) {
        renders.push({ name: `${values}-end-light`, ...settled(values), ground: 'light', state: `${values} values at ${end}, settled`, ops: path });
      }
    }
  }
  if (first) renders.push({ name: 'update', values: worked, ground: 'video', state: `an Update of ${byKey.get(first)?.title || first} to its long value`, ops: [{ kind: 'set', key: first, value: longAt(first) }], offsets: strip });
  // The values that change on air in a poll, a score or a ticker: each list and number, updated
  // at the end of the path, where a reveal graphic shows them (#3582).
  // A first text that is a list of numbers (a poll result's options) is in it too: its update
  // above only grows the labels.
  const live = dataKeys
    .filter((k) => byKey.get(k)?.ftype === NUMBER || (byKey.get(k)?.ftype === 'textarea' && (valueSets[worked][k] ?? '').trim().includes('\n')))
    .map((key) => ({ key, title: byKey.get(key)?.title || key, value: updated(valueSets[worked][key] ?? '', byKey.get(key)?.ftype ?? '', longAt(key) ?? '') }))
    .filter(({ key, value }) => key !== first || value !== longAt(key));
  const room = MAX_UPDATES - (first ? 1 : 0);
  for (const { key, value, title } of live.slice(0, room)) {
    renders.push({ name: `update-${safe(key, 'x')}`, values: worked, ground: 'video', state: `an Update of ${title}${steps > 1 ? ` at ${end}` : ''}`, ops: [...path, { kind: 'set', key, value }], offsets: strip });
  }
  if (live.length > room) notes.push(`no update shot of ${live.slice(room).map((u) => u.title).join(', ')}: coverage updates at most ${MAX_UPDATES} fields`);
  renders.push({ name: 'out', values: worked, ground: 'video', state: 'Out', ops: [{ kind: 'out' }], offsets: strip });
  if (steps > 1) renders.push({ name: 'out-end', values: worked, ground: 'video', state: `Out from ${end}`, ops: [...path, { kind: 'out' }], offsets: strip });
  renders.push({ name: 'take-2', values: worked, ground: 'video', state: `a second Take, after Out from ${end}`, ops: [...path, { kind: 'out' }, { kind: 'take' }], offsets: strip });
  const pictureKeys = sponsorStrip ? [] : imageKeys.filter((k) => holdsPictures(byKey.get(k)?.extension));
  return { valueSets, worked, grounds, renders, notes, placement, pictureKeys, ...(headingProblem ? { headingProblem } : {}) };
}

/** Whether a render settles in a state no other frame shows: after an action, a step, the
 *  update or a second Take. A strip keeps that last moment as a full frame beside it; the first
 *  Take settles in the sample frame and Out in nothing. */
export function settlesOwnState(render: Pick<CoverageRender, 'ops'>): boolean {
  return render.ops.length > 0 && render.ops[render.ops.length - 1].kind !== 'out';
}

/** The file name of a render's timeline drawn as one picture. */
export function stripFile(render: CoverageRender, ext: string): string {
  return `${render.name}-strip.${ext}`;
}

/** The file name of one frame of a render. */
export function frameFile(render: CoverageRender, atMs: number, ext: string): string {
  return render.offsets.length > 1 ? `${render.name}-${String(atMs).padStart(5, '0')}ms.${ext}` : `${render.name}.${ext}`;
}
