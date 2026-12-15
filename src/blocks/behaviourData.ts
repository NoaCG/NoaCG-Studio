// The BEHAVIOUR BINDING table, format version 1 (docs/SVG_BEHAVIOUR_PLAN.md §5).
//
// An imported graphic that carries behaviour carries two things beside its machine: ROLE STAMPS
// on the artwork's own nodes (`data-noacg-role="answer.selected/B"`), and this table, which says
// what each role means to the runtime - which field each role compiled to, what KIND each field
// is, and the PAINT RULES that decide when a drawn look shows, how a gauge is scaled and what a
// readout prints. The machine itself stays in NOACG_ANIM; this block never holds a state or an
// arrow. The one emitted paint runtime (templates/importedDesign/behaviourRuntime.ts) reads both.
//
// It lives in design-owned JS OUTSIDE the marked ANIMATION region, exactly like the growth table
// (NOACG_LAYOUT): the timeline rewrites that region and must never rewrite this. It is strict
// JSON inside the braces, so a hand edit in Advanced mode round-trips and the editor can read it
// back - `var NOACG_BEHAVIOUR = {...};` is the whole contract.
//
// VERSIONING follows docs/STATE_MACHINE_SCHEMA.md §5 to the letter: additive optional keys never
// bump `version`; a breaking change bumps it and migrates on read here; serialization always
// writes the current version; an unknown version parses to null and the template is read as
// hand-crafted behaviour (its own frozen runtime still runs it - nothing is lost, and nothing
// pretends to understand it).

/** The attribute a bound layer carries: one or more role TOKENS, space-separated, exactly like
 *  the growth stamp (`data-noacg-el`). A token is `role` for a graphic-level role or `role/KEY`
 *  for a row's. The runtime queries `[data-noacg-role~="token"]`, so a layer may play two roles
 *  without either stamp erasing the other. */
export const BEHAVIOUR_ROLE_ATTR = 'data-noacg-role';

export const BEHAVIOUR_VERSION = 1;

/** A role token: `question`, `answer/A`, `answer.selected/B`. Roles are lower-case words joined
 *  by dots; keys are the row's own key, upper-cased. */
export function roleToken(role: string, key?: string | null): string {
  return key ? `${role}/${key}` : role;
}

/**
 * When a drawn look shows. TWO SLOTS, EACH A LIST OF PICKS, one AND between them - and no
 * third slot into which a comparison could ever be typed (docs/SVG_BEHAVIOUR_PLAN.md §2d).
 *
 *  - `state`: any of these `group/state` pairs is the machine's current state.
 *  - `facts`: ALL of these `field:fact` tokens hold. A fact is a named truth the field's KIND
 *    exposes (`f6:picked`, `f3:is:closed`, `f1:warning`); a row-relative fact (`picked`,
 *    `unpicked`, `moved`, `leader`) is asked of the row the look belongs to.
 *
 * A condition with neither slot is always true.
 */
export interface BehaviourCondition {
  state?: string[];
  facts?: string[];
}

/** The values of a look rule's `enter`. */
export const LOOK_ENTERS = ['pop', 'pulse', 'flash', 'draw'] as const;
export type LookEnter = (typeof LOOK_ENTERS)[number];

/** Show a drawn look while its condition holds. Several rules may name the SAME look; it shows
 *  when any of them holds (that is how "the figures show with the result, or live when the
 *  production asked" is two rules rather than an OR the grammar does not have). */
export interface LookRule {
  look: string;
  /** The row set this look repeats over, when it is one look per row. */
  rows?: string;
  /** ONE row's look, when the rule is about that row alone - a top-ten entry that stays up from
   *  its own step on, which is a different state list per row and so a rule per row. A pick of a
   *  row, never a comparison; `rows` and `row` are not used together. ADDITIVE OPTIONAL. */
  row?: string;
  when?: BehaviourCondition;
  /** How the look arrives. `pop`: a small platform pop when the look is (re)painted on by a state
   *  entry - a flash, a winner mark; never on a data repaint, where a bar that overshoots reads as
   *  the wrong figure. `pulse`: a slow, steady pulse for as long as this rule holds, on any repaint
   *  (a clock tick lights a countdown's last stretch with neither a state nor a write). `flash`:
   *  one bounded flash when the look appears, then it rests. Both are GSAP, so an OGraf seek
   *  lands on the same frame, and reduced motion shows the look without either. `draw`: the
   *  look's strokes draw themselves in along their own direction when it appears on a press, and
   *  draw back out when it goes (a route's travelled track); any other look appearing in the same
   *  row waits for the draw to land. ADDITIVE: `pulse`, `flash` and `draw` are words a runtime
   *  must read (behaviourReads.ts). */
  enter?: LookEnter;
  /** The platform treatment painted when the look's layer is absent for that row - the moment
   *  ladder's rung 1 (docs/SVG_STATES_FROM_ARTWORK.md): `row-highlight`, `row-mark:correct`,
   *  `row-mark:wrong`, `badge:<word>`. Absent = nothing shows when undrawn. */
  default?: string;
  /** The FIELD role the default is drawn around (the row's own text, and the panel behind it
   *  where the fit ladder finds one); absent = the whole artwork. */
  anchor?: string;
}

/** Scale a layer the designer drew at its FULL extent by a 0..1 value a field derives. */
export interface GaugeRule {
  gauge: string;
  rows?: string;
  /** `field:derivation` - a value the field's kind derives (`f7:share`, `f1:fraction`). */
  from: string;
  /** Accepted by the shape gate for old tables, read by no runtime: the export gate warns that it is
   *  ignored (templates/importedDesign/behaviourReads.ts). */
  axis?: 'x' | 'y';
}

/** Write text a field derives into a layer the runtime owns. */
export interface WriteRule {
  write: string;
  rows?: string;
  /** `field:derivation` (`f7:label`, `f7:percent`, `f6:text`). */
  from: string;
  /** `field:derivation` giving a 0..1 weight: the readout is drawn at its drawn size times
   *  0.5 + 0.5 x weight, then no wider than its drawn sample (the word cloud's words,
   *  svg-template-library TL6). ADDITIVE OPTIONAL: a word a runtime must read. */
  size?: string;
}

/**
 * A text layer that TRAVELS (a ticker crawl, an end-credits crawl, svg-template-library TL6): the
 * runtime writes what `from` derives into the `crawl` layer, repeated
 * enough times to fill the window, copies before its start included, and moves it right to left
 * at a constant speed inside its window, looping without a seam. `speed` derives the operator's
 * percentage of the built-in marquee's pace; `window` names a drawn layer the text is clipped to.
 * ADDITIVE OPTIONAL: every key is a word a runtime must read (behaviourReads.ts).
 */
export interface CrawlRule {
  crawl: string;
  from: string;
  speed?: string;
  window?: string;
}

/**
 * Move a row's layers into the SLOT another row was drawn in - a standings table whose rows trade
 * places as the points change. The designer draws every row in its starting place; each row's
 * `anchor` layer, measured once at rest, says where that row's slot IS, and `from` derives the
 * key of the row whose slot this row now occupies (`points:slot`). Every layer playing the
 * `place` role for the row - a stamped layer, or the field the role compiled to - travels by the
 * distance between the two slots. ADDITIVE OPTIONAL: a table without one is unchanged.
 */
export interface PlaceRule {
  place: string;
  rows: string;
  /** `field:derivation` naming the row KEY whose drawn slot this row moves into. */
  from: string;
  /** The FIELD role whose drawn position marks each row's slot (the competitor's name). */
  anchor: string;
}

/**
 * Paint every row's share into ONE drawn circle (issue #2344): a filled circle is a pie, a
 * stroked one with no fill a donut. Each row's value is one arc, in row order, clockwise from the
 * top, on the circle's own centre, radius and thickness; `ink` names the per-row role whose drawn
 * colour each arc takes (the vote's bars). ADDITIVE OPTIONAL: `ring` and `ink` are words a runtime
 * must read (behaviourReads.ts).
 */
export interface RingRule {
  ring: string;
  rows: string;
  /** `field:derivation` - each row's 0..1 share (`f7:share`). */
  from: string;
  ink?: string;
}

export type PaintRule = LookRule | GaugeRule | WriteRule | PlaceRule | CrawlRule | RingRule;

/** What KIND a field is, to the runtime - the thing that owns every comparison. `kind` names one
 *  of the runtime's field kinds; the other keys are that kind's parameters (`rows` for a row
 *  pick, `warnAt` for a clock, `fallback` for a status token). All strings, so the table stays
 *  plain JSON. */
export interface FieldKindSpec {
  kind: string;
  [param: string]: string | undefined;
}

export interface BehaviourData {
  version: 1;
  /** The recipe declaration that wrote this table, or "custom" once an editor has moved it
   *  past any recipe. The wizard reopens a binding from this; the runtime never reads it. */
  recipe: string;
  /** Every recipe compiled into this table when there is more than one - a full recipe beside
   *  any number of instanced switches and choices (`switch:Sponsor`). ADDITIVE OPTIONAL. */
  parts?: string[];
  /** The recipe's structural options as chosen (a checkbox each on the mapping step). */
  options?: Record<string, string | number | boolean>;
  /** Row sets: the row role -> its keys in row order (`answer: ["A","B","C"]`). */
  rows?: Record<string, string[]>;
  /** Field roles -> the `fN` they compiled to; a per-row role maps key -> `fN`. */
  fields?: Record<string, string | Record<string, string>>;
  /** `fN` -> what kind of field it is, where it is more than plain text. */
  kinds?: Record<string, FieldKindSpec>;
  paint: PaintRule[];
}

const DECL = 'var NOACG_BEHAVIOUR = ';

/** Locate the `var NOACG_BEHAVIOUR = {...};` literal in the JS: the index range of the object
 *  text (braces inclusive), or null. Brace matching respects JSON strings, exactly as
 *  animData.ts does for its own literal. */
export function locateBehaviourData(js: string): { start: number; end: number } | null {
  const at = js.indexOf(DECL);
  if (at === -1) return null;
  const start = js.indexOf('{', at + DECL.length);
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  for (let i = start; i < js.length; i++) {
    const c = js[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return { start, end: i + 1 };
    }
  }
  return null;
}

/** The parse's verdict, for the validator: absent, readable, or present-but-wrong. */
export type BehaviourDataFault = 'absent' | 'ok' | 'unreadable' | 'off-shape' | 'unknown-version';

export function behaviourDataFault(js: string): BehaviourDataFault {
  const loc = locateBehaviourData(js);
  if (!loc) return 'absent';
  let raw: unknown;
  try {
    raw = JSON.parse(js.slice(loc.start, loc.end));
  } catch {
    return 'unreadable';
  }
  const version = (raw as { version?: unknown }).version;
  if (version !== BEHAVIOUR_VERSION) return 'unknown-version';
  return isBehaviourData(raw) ? 'ok' : 'off-shape';
}

/** Parse the table out of template.js, or null when absent, unreadable, off-shape or of a
 *  version this build does not speak. A normalizing parse: a future version-1 migration lands
 *  here, the same commit as the bump. */
export function parseBehaviourData(js: string): BehaviourData | null {
  const loc = locateBehaviourData(js);
  if (!loc) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(js.slice(loc.start, loc.end));
  } catch {
    return null;
  }
  return isBehaviourData(raw) ? raw : null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');
const ROLE_RE = /^[a-z][a-z0-9.-]*$/;
/** A `field:fact` or `field:derivation` token. The head is a FIELD ROLE (`selectedAnswer`,
 *  `score` - resolved through `fields`, per row for a per-row role) or a bare `fN`. */
const TOKEN_RE = /^[A-Za-z][A-Za-z0-9.-]*:[a-z][a-z0-9-]*(?::[^:]*)?$/;
const STATE_RE = /^[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/;

function isCondition(v: unknown): v is BehaviourCondition {
  if (!isRecord(v)) return false;
  if (v.state !== undefined && !(isStringList(v.state) && v.state.every((s) => STATE_RE.test(s)))) return false;
  if (v.facts !== undefined && !(isStringList(v.facts) && v.facts.every((s) => TOKEN_RE.test(s)))) return false;
  return true;
}

function isRule(v: unknown): v is PaintRule {
  if (!isRecord(v)) return false;
  if (v.rows !== undefined && typeof v.rows !== 'string') return false;
  if (typeof v.look === 'string') {
    if (!ROLE_RE.test(v.look)) return false;
    if (v.row !== undefined && (typeof v.row !== 'string' || v.rows !== undefined)) return false;
    if (v.when !== undefined && !isCondition(v.when)) return false;
    if (v.enter !== undefined && !(LOOK_ENTERS as readonly unknown[]).includes(v.enter)) return false;
    if (v.default !== undefined && typeof v.default !== 'string') return false;
    if (v.anchor !== undefined && typeof v.anchor !== 'string') return false;
    return true;
  }
  if (typeof v.place === 'string') {
    if (!ROLE_RE.test(v.place) || typeof v.rows !== 'string') return false;
    if (typeof v.anchor !== 'string' || !ROLE_RE.test(v.anchor)) return false;
    return typeof v.from === 'string' && TOKEN_RE.test(v.from);
  }
  if (typeof v.ring === 'string') {
    if (!ROLE_RE.test(v.ring) || typeof v.rows !== 'string' || typeof v.from !== 'string' || !TOKEN_RE.test(v.from)) return false;
    return v.ink === undefined || (typeof v.ink === 'string' && ROLE_RE.test(v.ink));
  }
  if (typeof v.crawl === 'string') {
    if (!ROLE_RE.test(v.crawl) || typeof v.from !== 'string' || !TOKEN_RE.test(v.from)) return false;
    if (v.speed !== undefined && (typeof v.speed !== 'string' || !TOKEN_RE.test(v.speed))) return false;
    return v.window === undefined || (typeof v.window === 'string' && ROLE_RE.test(v.window));
  }
  const target = typeof v.gauge === 'string' ? v.gauge : typeof v.write === 'string' ? v.write : null;
  if (target === null || !ROLE_RE.test(target)) return false;
  if (typeof v.from !== 'string' || !TOKEN_RE.test(v.from)) return false;
  if (v.axis !== undefined && v.axis !== 'x' && v.axis !== 'y') return false;
  if (v.size !== undefined && (typeof v.size !== 'string' || !TOKEN_RE.test(v.size))) return false;
  return true;
}

/** The shape gate: strict about what it checks, silent about keys it does not know (additive
 *  optional fields are the doctrine). */
export function isBehaviourData(raw: unknown): raw is BehaviourData {
  if (!isRecord(raw)) return false;
  if (raw.version !== BEHAVIOUR_VERSION) return false;
  if (typeof raw.recipe !== 'string') return false;
  if (raw.options !== undefined && !isRecord(raw.options)) return false;
  if (raw.rows !== undefined) {
    if (!isRecord(raw.rows)) return false;
    for (const keys of Object.values(raw.rows)) if (!isStringList(keys)) return false;
  }
  if (raw.fields !== undefined) {
    if (!isRecord(raw.fields)) return false;
    for (const value of Object.values(raw.fields)) {
      if (typeof value === 'string') continue;
      if (!isRecord(value) || !Object.values(value).every((id) => typeof id === 'string')) return false;
    }
  }
  if (raw.kinds !== undefined) {
    if (!isRecord(raw.kinds)) return false;
    for (const spec of Object.values(raw.kinds)) {
      if (!isRecord(spec) || typeof spec.kind !== 'string') return false;
    }
  }
  if (!Array.isArray(raw.paint) || !raw.paint.every(isRule)) return false;
  return true;
}

/** The canonical text of the table: two-space JSON, keys in declaration order. Small enough
 *  that plain JSON is the readable form. */
export function serializeBehaviourData(data: BehaviourData): string {
  return JSON.stringify({ ...data, version: BEHAVIOUR_VERSION }, null, 2);
}

/** Every `group/state` a table's rules name - what the validator checks against the machine. */
export function behaviourStatesNamed(data: BehaviourData): string[] {
  const out = new Set<string>();
  for (const rule of data.paint) {
    if ('look' in rule) for (const s of rule.when?.state ?? []) out.add(s);
  }
  return [...out];
}

/** The `fN` ids a token head resolves to: the field map's entry for a role (every row's id for
 *  a per-row role), or the head itself when it is already an id. Empty = an unknown role. */
export function resolveTokenHead(data: BehaviourData, head: string): string[] {
  const mapped = data.fields?.[head];
  if (typeof mapped === 'string') return [mapped];
  if (mapped && typeof mapped === 'object') return Object.values(mapped);
  return /^f\d+$/.test(head) ? [head] : [];
}

/** Every field a table names - the `fN` ids in the field map and the kinds, and the heads of
 *  every token - for the validator: `ids` must all exist, `unresolved` heads name no field. */
export function behaviourFieldsNamed(data: BehaviourData): { ids: string[]; unresolved: string[] } {
  const ids = new Set<string>();
  const unresolved = new Set<string>();
  const fromToken = (token: string) => {
    const head = token.split(':')[0];
    const resolved = resolveTokenHead(data, head);
    if (resolved.length === 0) unresolved.add(head);
    for (const id of resolved) ids.add(id);
  };
  for (const rule of data.paint) {
    if ('look' in rule) for (const f of rule.when?.facts ?? []) fromToken(f);
    else fromToken(rule.from);
    // A place rule's anchor is a bare field role - a head without a fact.
    if ('place' in rule) fromToken(`${rule.anchor}:anchor`);
    if ('crawl' in rule && rule.speed) fromToken(rule.speed);
    if ('write' in rule && rule.size) fromToken(rule.size);
  }
  for (const value of Object.values(data.fields ?? {})) {
    if (typeof value === 'string') ids.add(value);
    else for (const id of Object.values(value)) ids.add(id);
  }
  for (const id of Object.keys(data.kinds ?? {})) ids.add(id);
  return { ids: [...ids], unresolved: [...unresolved] };
}
