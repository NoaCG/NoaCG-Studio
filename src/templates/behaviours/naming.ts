// LAYER NAMES AS THE SHORTCUT (docs/SVG_BEHAVIOUR_PLAN.md §3b, §7b).
//
// A designer who names layers the plain way opens the mapping step with the binding filled in.
// Naming is never the door - every role is a picker - so this module only PROPOSES, and it
// proposes from ONE tokenizer and ONE scorer over every recipe's role words (words.json), where
// before it each behaviour carried its own regexes and an order-sensitive dispatcher decided
// which one spoke first. Two filed defects came out of that (docs/backlog/): a heading called
// "Options" read as option S, and "Answer 1" always read as a quiz because the quiz was asked
// first. Both fall out of the rules below.
//
// THE TOKENIZER. A name is words separated by spaces, underscores or dashes. A ROW KEY is a token
// that is a single letter or a whole number, and a name has a key only when exactly one token is
// one: `Answer A`, `A selected`, `Team 1 Score`, `Score 10`. The rest is the HEAD, which a per-row
// role's words are matched against. `Options` has no key token, so it is not row S; `Score 10`
// is row 10, never row 1. A role without rows is matched against the whole name.
//
// THE LOOSE READING (docs/SVG_IMPORT_PLAN.md §2a). A name that reads as NOTHING in a recipe as
// written gets one more try, spelled out: `AnswerA`, `Score1`, `FullTime`, `Answer.A` and
// `Answer (A)` are read as `Answer A`, `Score 1`, `Full Time`. Only a name the strict reading
// leaves unread is retried, and only against the same recipe's roles, so a name that reads today
// reads exactly as it did (scripts/layer-name-readings.test.mjs pins every one). A glued name the
// case cannot split (`ANSWERA`, `answera`) stays unread: it is a word as far as anyone can tell.
//
// THE SCORER. Every recipe is scored against the same inventory. A recipe is ELIGIBLE when it has
// DISTINCTIVE evidence - a role words.json marks as evidence of THIS behaviour rather than any
// (a bar for the vote, a numeric figure for the score, a drawn moment for the quiz or the
// countdown) - on at least the recipe's minimum row count where the role repeats. Among the
// eligible, the most distinctive evidence wins, then the most roles matched, then declaration
// order. A file that satisfies no recipe proposes nothing, which stays the common case.
//
// `scripts/behaviour-docs.mjs` carries a plain-JS twin of `rowTokenOf` so the docs' example names
// can be checked against the same words without a TypeScript runtime; keep the two in step.

// The tokenizer's two rules live with the reader, which uses them to keep a row group's text its
// own name (svgImport.ts, candidateName); written once, so the two readings cannot drift.
import { extraPrefixOf, KEY_TOKEN, TOKEN_GAP, type ExtraPrefix, type SvgImportResult } from '../../assets/svgImport';
import type { BehaviourRecipe, RecipeRole } from './recipe';
import { BEHAVIOUR_RECIPES } from './registry';

/** A layer name split into its row KEY and the HEAD the role words are matched against. */
export function rowTokenOf(label: string): { key: string | null; head: string } {
  const tokens = label.trim().split(TOKEN_GAP).filter(Boolean);
  const keys = tokens.filter((t) => KEY_TOKEN.test(t));
  if (keys.length !== 1) return { key: null, head: label.trim() };
  const key = keys[0].toUpperCase();
  return { key, head: tokens.filter((t) => t !== keys[0]).join(' ') };
}

/** The same name for another row: `Answer A` with key `C` is `Answer C`. A name with no key
 *  token (or several) is returned as it is. Lives beside the tokenizer so the two cannot drift. */
export function withRowKey(label: string, key: string): string {
  if (rowTokenOf(label).key === null) return label;
  return label
    .trim()
    .split(TOKEN_GAP)
    .filter(Boolean)
    .map((t) => (KEY_TOKEN.test(t) ? key : t))
    .join(' ');
}

/** Does this name play this role, as written? Returns the row key for a per-row role, `''` for a
 *  role without rows, null for no match. `weak` marks a match that binds the role but is not
 *  evidence. This is the reading the docs teach and scripts/behaviour-docs.mjs checks the taught
 *  names against; a caller reading somebody's file passes the name through `readableName` first. */
export function matchRole(role: RecipeRole, label: string): { key: string; weak: boolean } | null {
  const { key, head } = rowTokenOf(label);
  if (role.perRow) {
    if (key === null) return null;
    if (role.words.test(head)) return { key, weak: false };
    if (role.weak?.test(head)) return { key, weak: true };
    return null;
  }
  if (role.words.test(label)) return { key: '', weak: false };
  if (role.weak?.test(label)) return { key: '', weak: true };
  return null;
}

/** The same name spelled out: joined words split where the case or a figure changes (`AnswerA`,
 *  `Score1`, `Team1Score`, `FullTime`), and dots, hashes, brackets and long dashes read as spaces
 *  (`Answer.A`, `Score #1`, `Answer (A)`). A figure followed by a lower-case letter is left alone,
 *  so `1st` never becomes row 1. Colons and slashes are kept: they belong to the prefixes. */
function spelledOut(label: string): string {
  return label
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .replace(/(\p{L})(\d)/gu, '$1 $2')
    .replace(/(\d)(\p{Lu})/gu, '$1 $2')
    .replace(/[\s_.#()[\]\u2013\u2014-]+/g, ' ')
    .trim();
}

/** The spelling a recipe reads a name in: as written when ANY of its roles reads it so, else
 *  spelled out. The check is on the NAME, over every role whatever its pool, on purpose: a name
 *  then has one reading however it was drawn, and the cost is a name like `VotesBar1` (the total,
 *  as written) never being retried as a bar - a missed read, never a wrong one. Worked out once
 *  per layer by a caller that reads many roles (`proposeBinding`, `proposeFill`). */
export function readableName(label: string, roles: readonly RecipeRole[]): string {
  return roles.some((r) => !r.countdown && matchRole(r, label)) ? label : spelledOut(label);
}

/** A binding proposed from names alone: candidate ids by role, per row where the role repeats. */
export interface ProposedBinding {
  recipe: string;
  /** Row keys in row order (letters alphabetically, numbers numerically). */
  rows: string[];
  fields: Record<string, string | Record<string, string>>;
  layers: Record<string, string | Record<string, string>>;
  /** How much of THIS behaviour's own evidence the names carry, and how many roles matched. */
  distinctive: number;
  matched: number;
}

interface Layer {
  id: string;
  label: string;
  /** A group's name before it was numbered apart from its own text (svgImport `ownName`). */
  ownName?: string;
  pool: 'text' | 'drawn';
  numeric: boolean;
  clock: boolean;
  /** A named circle (svgImport `rounds`): offered to the vote's ring alone. */
  round?: boolean;
  /** A drawn shape (svgImport `shapes`): never a ring, which only a circle can be. */
  shape?: boolean;
}

function inventory(svg: SvgImportResult): Layer[] {
  return [
    ...svg.candidates.map((c) => ({ id: c.id, label: c.label, pool: 'text' as const, numeric: c.numeric, clock: c.clock })),
    ...svg.groups.map((g) => ({ id: g.id, label: g.label, ownName: g.ownName, pool: 'drawn' as const, numeric: false, clock: false })),
    ...svg.shapes.map((s) => ({ id: s.id, label: s.label, pool: 'drawn' as const, numeric: false, clock: false, shape: true })),
    ...(svg.rounds ?? []).map((s) => ({ id: s.id, label: s.label, pool: 'drawn' as const, numeric: false, clock: false, round: true })),
  ];
}

function sortKeys(keys: Iterable<string>): string[] {
  return [...new Set(keys)].sort((a, b) => {
    const na = /^\d+$/.test(a);
    const nb = /^\d+$/.test(b);
    if (na && nb) return Number(a) - Number(b);
    if (na !== nb) return na ? 1 : -1;
    return a.localeCompare(b);
  });
}

/**
 * A group read by the name the designer gave it, where numbering it apart from its own text made
 * that name unreadable: `Answer row C` holding its letter as live text is labelled `Answer row C 2`,
 * and only its plate would be bound, leaving the letter on air (#4152).
 *
 * Only for a drawing the runtime SHOWS AND HIDES per row, which has to take everything in it. A
 * gauge would stretch the text inside it, and a plate that travels with its competitor would carry
 * off a place number that belongs to the slot. And not where a text role reads the same name: the
 * group `Goal 1` around a team's figure is that figure's wrapper, not its flash.
 */
function matchOwnName(role: RecipeRole, ownName: string, roles: readonly RecipeRole[]): ReturnType<typeof matchRole> {
  if (role.pool === 'text' || !role.perRow || !role.paint?.includes('look') || role.paint.includes('gauge')) return null;
  const name = readableName(ownName, roles);
  const namesText = roles.some((r) => (r.kind === 'field' || r.pool === 'text') && !r.countdown && matchRole(r, name));
  return namesText ? null : matchRole(role, name);
}

/**
 * Propose a binding for ONE recipe, or null when the names carry no distinctive evidence of it.
 *
 * ONE LAYER, ONE JOB: a name matching several roles takes the LAST one in declaration order, so a
 * recipe declares its roles from the general to the specific (`Team 1 Score` is a score, not a
 * team). A role is filled from its own pool only - a text layer never becomes a drawn moment, and
 * a group never becomes a field. A per-row role's key has to be one of the recipe's rows, which
 * are the keys its ROW role matched: a stray `Winner 9` on a three-option board binds nothing.
 */
export function proposeBinding(svg: SvgImportResult, recipe: BehaviourRecipe): ProposedBinding | null {
  const layers = inventory(svg);
  // `rank` settles two layers with one job: the layer read by its label first, then a group read by
  // its own name, then a bare shape - which is usually the plate inside that group.
  const roleOf = new Map<string, { role: RecipeRole; key: string; weak: boolean; rank: number }>();
  const names = new Map(layers.map((l) => [l.id, readableName(l.label, recipe.roles)]));
  for (const role of recipe.roles) {
    if (role.countdown) continue; // bound by the row's kind, never by a name
    for (const layer of layers) {
      const pool = role.kind === 'field' ? 'text' : role.pool ?? 'drawn';
      if (layer.pool !== pool) continue;
      if (role.numeric && !layer.numeric) continue;
      // A circle is offered as a ring only, and a ring is a circle or the group around one: the
      // proposal binds what the Ring picker lists and the runtime paints.
      if (role.id === 'ring' ? layer.shape : layer.round) continue;
      const match = matchRole(role, names.get(layer.id)!);
      if (match) roleOf.set(layer.id, { role, ...match, rank: layer.shape || layer.round ? 2 : 0 });
    }
  }
  for (const layer of layers) {
    if (!layer.ownName || roleOf.has(layer.id)) continue;
    for (const role of recipe.roles) {
      const match = matchOwnName(role, layer.ownName, recipe.roles);
      if (match) roleOf.set(layer.id, { role, ...match, rank: 1 });
    }
  }
  // The rows are the keys the ROW role matched, capped at the recipe's maximum in row order.
  let rows: string[] = [];
  if (recipe.rows) {
    const keys = [...roleOf.values()].filter((m) => m.role.id === recipe.rows!.role).map((m) => m.key);
    rows = sortKeys(keys).slice(0, recipe.rows.max);
  }
  const fields: ProposedBinding['fields'] = {};
  const bound: ProposedBinding['layers'] = {};
  let distinctive = 0;
  let matched = 0;
  const strong = new Map<string, Set<string>>();
  for (const [id, m] of [...roleOf].sort(([, a], [, b]) => a.rank - b.rank)) {
    const target = m.role.kind === 'field' ? fields : bound;
    if (m.role.perRow) {
      if (!rows.includes(m.key)) continue;
      const byKey = (target[m.role.id] as Record<string, string> | undefined) ?? {};
      if (byKey[m.key]) continue; // the first layer with this key, by rank, keeps it
      byKey[m.key] = id;
      target[m.role.id] = byKey;
    } else {
      if (target[m.role.id]) continue;
      target[m.role.id] = id;
    }
    matched++;
    if (!m.weak && m.role.distinctive) {
      const seen = strong.get(m.role.id) ?? new Set<string>();
      seen.add(m.key);
      strong.set(m.role.id, seen);
    }
  }
  // The clock is the one field bound by KIND: exactly one clock-shaped layer, as armTimerClock
  // arms it. Evidence for the countdown comes from its drawn moments, never from the clock alone
  // (a scorebug draws a match clock and is not a countdown).
  const clockRole = recipe.roles.find((r) => r.countdown);
  if (clockRole) {
    const clocks = svg.candidates.filter((c) => c.clock);
    if (clocks.length !== 1) return null;
    fields[clockRole.id] = clocks[0].id;
    matched++;
  }
  for (const [roleId, keys] of strong) {
    const role = recipe.roles.find((r) => r.id === roleId)!;
    if (role.perRow ? keys.size >= (recipe.rows?.min ?? 1) : keys.size > 0) distinctive += keys.size;
  }
  if (distinctive === 0) return null;
  if (recipe.rows && rows.length < recipe.rows.min) return null;
  return { recipe: recipe.id, rows, fields, layers: bound, distinctive, matched };
}

/** The best proposal over every recipe, or null - the common case, and the default. */
export function bestProposal(svg: SvgImportResult): ProposedBinding | null {
  let best: ProposedBinding | null = null;
  for (const recipe of BEHAVIOUR_RECIPES) {
    // An instanced recipe is proposed from its PREFIX (`proposeExtras`), never from evidence.
    if (recipe.instanced) continue;
    const proposal = proposeBinding(svg, recipe);
    if (!proposal) continue;
    if (!best || proposal.distinctive > best.distinctive || (proposal.distinctive === best.distinctive && proposal.matched > best.matched)) {
      best = proposal;
    }
  }
  return best;
}

// The two prefixes are read by the SVG reader, which keeps such a layer's name to the layer itself.
export { extraPrefixOf, type ExtraPrefix } from '../../assets/svgImport';

/** The switches and choices the layer names declare outright - every group whose name carries
 *  a prefix, hidden or not (a choice's one visible option is where it starts). Never required: the mapping step offers the same two answers on every
 *  hidden layer that no recipe claimed. */
export function proposeExtras(svg: SvgImportResult): { candidateId: string; prefix: ExtraPrefix }[] {
  return svg.groups.flatMap((g) => {
    const prefix = extraPrefixOf(g.label);
    return prefix ? [{ candidateId: g.id, prefix }] : [];
  });
}
