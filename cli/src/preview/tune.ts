// The values a person tunes from the preview page, read from and written back to the package's
// own files (docs/work-specs/graphic-creator-in-claude-code/spec.md, decisions 7 to 9).
//
// Three things are tunable: the custom properties of the stylesheet's first `:root` block (the
// graphic's style contract), the `speed` number of its animation data, and the numbers that
// place the graphic's root (docs/work-specs/agent-live-preview/spec.md, D2). All are read here
// as text and written back as text, changing the bytes of one value and nothing else, so a tuned
// file differs from the agent's file by exactly what the person moved.
//
// This is a second reader of `:root`, next to the studio's `listCssVariables`
// (src/model/cssVars.ts), because `cli/` imports nothing from `src/`: its licence depends on that
// split (docs/AGENT_CLI.md, "The split is clean"). scripts/preview-tune-parity.test.mjs holds the
// two readers equal on the catalog's stylesheets. Pure: no I/O, so that test can bundle it.

/** One custom property of the first `:root` block, as written. */
export interface RootVar {
  /** Without the leading `--`, as the studio's reader names it. */
  name: string;
  value: string;
  /** The comment that follows the declaration on its line, if any: a scaffold writes one. */
  label: string;
  /** Where the value's own text sits in the stylesheet. */
  start: number;
  end: number;
  /**
   * The stylesheet declares this name somewhere else too: a second `:root`, a media query, a
   * rule of its own. Which one the graphic uses is the cascade's to say, so the page offers no
   * control for it and nothing writes it: a control would show a value the saved graphic may
   * not have.
   */
  again: boolean;
}

/**
 * The text with everything that is not code blanked to spaces of the same length, so every index
 * still means the same character: comments whole, and (with `strings`) the inside of each string.
 * A brace, a semicolon or `:root` inside a comment or a string is then not there to be found.
 * `script` is for JavaScript, where `//` starts a comment and a backtick a string.
 */
export function maskNonCode(text: string, script: boolean, strings: boolean): string {
  const out = text.split('');
  const blank = (from: number, to: number) => {
    for (let i = from; i < to; i++) if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const to = end < 0 ? text.length : end + 2;
      blank(i, to);
      i = to - 1;
    } else if (script && ch === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i);
      const to = end < 0 ? text.length : end;
      blank(i, to);
      i = to - 1;
    } else if (ch === '"' || ch === "'" || (script && ch === '`')) {
      let j = i + 1;
      for (; j < text.length && text[j] !== ch; j++) {
        if (text[j] === '\\') j++;
        // A string ends with its line at the latest (a template literal does not).
        else if (ch !== '`' && text[j] === '\n') break;
      }
      if (strings) blank(i + 1, Math.min(j, text.length));
      i = j;
    }
  }
  return out.join('');
}

/** The body of the first `:root { ... }` rule that is not inside another rule, as indexes. */
function rootBody(masked: string): { start: number; end: number } | null {
  const opens = /:root\s*\{/gi;
  for (let open = opens.exec(masked); open; open = opens.exec(masked)) {
    // `:root` as the whole selector and at the top level: not `.a:root`, not inside `@media`.
    if (open.index > 0 && !/[\s};]/.test(masked[open.index - 1])) continue;
    let outside = 0;
    for (let i = 0; i < open.index; i++) outside += masked[i] === '{' ? 1 : masked[i] === '}' ? -1 : 0;
    if (outside !== 0) continue;
    const start = open.index + open[0].length;
    let depth = 1;
    let i = start;
    for (; i < masked.length; i++) {
      if (masked[i] === '{') depth++;
      else if (masked[i] === '}' && --depth === 0) break;
    }
    return { start, end: i };
  }
  return null;
}

/** Every custom property declared in the first top-level `:root` rule, in source order. */
export function readRootVars(css: string): RootVar[] {
  const masked = maskNonCode(css, false, true);
  const body = rootBody(masked);
  if (!body) return [];
  const out: RootVar[] = [];
  const declaration = /--([\w-]+)(\s*:\s*)([^;}]+)/g;
  // How often each name is declared in the whole stylesheet, wherever that is.
  const declared = new Map<string, number>();
  for (const m of masked.matchAll(/(?<![\w-])--([\w-]+)\s*:/g)) declared.set(m[1], (declared.get(m[1]) ?? 0) + 1);
  declaration.lastIndex = body.start;
  for (let m = declaration.exec(masked); m && m.index < body.end; m = declaration.exec(masked)) {
    const valueStart = m.index + 2 + m[1].length + m[2].length;
    const value = m[3].trim();
    if (!value) continue;
    const start = valueStart + (m[3].length - m[3].trimStart().length);
    const lineEnd = css.indexOf('\n', start);
    const rest = css.slice(start + value.length, lineEnd < 0 ? css.length : lineEnd);
    const comment = /^\s*;?\s*\/\*\s*([\s\S]*?)\s*\*\//.exec(rest);
    out.push({ name: m[1], value: css.slice(start, start + value.length), label: comment ? comment[1].trim() : '', start, end: start + value.length, again: (declared.get(m[1]) ?? 0) > 1 });
  }
  return out;
}

// ── What a value is called on the Tune tab ──────────────────────────────────

/** The style contract's own variables: the comment a scaffold writes beside each (without what it
 *  has in brackets), and the name somebody who has never read a stylesheet knows it by.
 *  scripts/preview-tune-parity.test.mjs holds the comments to the studio's. */
export const PLAIN_NAMES: Record<string, { comment: string; name: string }> = {
  accent: { comment: 'the one accent color', name: 'Accent colour' },
  'text-color': { comment: 'primary text', name: 'Main text colour' },
  'text-dim': { comment: 'secondary text', name: 'Second text colour' },
  'panel-bg': { comment: 'the panel behind the text', name: 'Panel background' },
  'font-heading': { comment: "the graphic's typeface", name: 'Font' },
  scale: { comment: 'whole-graphic size multiplier', name: 'Size' },
  'type-scale': { comment: 'text-only size multiplier', name: 'Text size' },
  'panel-radius': { comment: 'panel corner radius', name: 'Rounded corners' },
  'panel-keyline': { comment: "the panel's inner edge", name: 'Panel edge' },
  'panel-shadow': { comment: "the panel's lift", name: 'Panel shadow' },
  'panel-blur': { comment: 'panel backdrop treatment', name: 'Blur behind the panel' },
  'font-label': { comment: 'the label/kicker typeface', name: 'Label font' },
  'font-numeric': { comment: 'the typeface live numbers are set in', name: 'Number font' },
  'label-tracking': { comment: 'label letter-spacing', name: 'Label letter spacing' },
  'display-tracking': { comment: 'heading letter-spacing', name: 'Heading letter spacing' },
  'display-weight': { comment: 'heading weight', name: 'Heading boldness' },
  'label-color': { comment: 'label colour', name: 'Label colour' },
  'accent-weight': { comment: 'thickness of the accent bar', name: 'Accent bar thickness' },
  'accent-glow': { comment: 'glow on accent elements only', name: 'Accent glow' },
  'accent-ink': { comment: 'text colour on an accent-filled chip', name: 'Text on the accent colour' },
};
const SHORT_WORDS: Record<string, string> = { bg: 'background', color: 'colour', txt: 'text', img: 'image', btn: 'button', num: 'number' };

/** The name a row shows. A comment somebody wrote for this graphic is theirs, less what it has in
 *  brackets; the scaffold's own comment, or none, gives the plain name. */
export function plainName({ name, value, label }: Pick<RootVar, 'name' | 'value' | 'label'>): string {
  const said = label.replace(/\s*\([^()]*\)/g, '').trim() || label;
  const known = Object.hasOwn(PLAIN_NAMES, name) ? PLAIN_NAMES[name] : undefined;
  if (known && (!said || said === known.comment)) return known.name;
  const words = name.split(/[-_]+/).filter(Boolean).map((w) => (Object.hasOwn(SHORT_WORDS, w) ? SHORT_WORDS[w] : w));
  // "Wire dim" says little; that it is a colour says what the picker beside it changes.
  if (parseColor(value) && !/^(colour|background)$/.test(words.at(-1) ?? '')) words.push('colour');
  const text = said || words.join(' ') || name;
  return text[0].toUpperCase() + text.slice(1);
}

// ── What control a value calls for ──────────────────────────────────────────

export interface ColorValue {
  r: number;
  g: number;
  b: number;
  /** 0 to 1. */
  a: number;
  /** How it was written, so a change reads like the rest of the stylesheet. */
  form: 'hex' | 'rgb';
}

const CHANNEL = '(-?\\d*\\.?\\d+%?)';
const RGB_COMMAS = new RegExp(`^\\s*${CHANNEL}\\s*,\\s*${CHANNEL}\\s*,\\s*${CHANNEL}\\s*(?:,\\s*${CHANNEL}\\s*)?$`);
const RGB_SPACES = new RegExp(`^\\s*${CHANNEL}\\s+${CHANNEL}\\s+${CHANNEL}\\s*(?:/\\s*${CHANNEL}\\s*)?$`);

/** A colour with its alpha, or null. Anchored: a shadow list is not a colour. */
export function parseColor(value: string): ColorValue | null {
  const v = value.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(v);
  if (hex) {
    const d = hex[1];
    const short = d.length <= 4;
    const pair = (i: number) => (short ? parseInt(d[i] + d[i], 16) : parseInt(d.slice(i * 2, i * 2 + 2), 16));
    return { r: pair(0), g: pair(1), b: pair(2), a: d.length === 4 || d.length === 8 ? pair(3) / 255 : 1, form: 'hex' };
  }
  const fn = /^rgba?\(([^()]*)\)$/i.exec(v);
  if (!fn) return null;
  // The comma syntax or the space syntax, since either may be hand-typed, and nothing looser:
  // what this reads as a colour is also what a write may put in the file.
  const written = RGB_COMMAS.exec(fn[1]) ?? RGB_SPACES.exec(fn[1]);
  if (!written) return null;
  const parts = written.slice(1).filter((p) => p !== undefined);
  const channel = (s: string) => Math.round(s.endsWith('%') ? (parseFloat(s) * 255) / 100 : parseFloat(s));
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
  return { r: channel(parts[0]), g: channel(parts[1]), b: channel(parts[2]), a: alpha, form: 'rgb' };
}

/** A colour in its own idiom: an opaque hex stays hex, a translucent one is `rgba()`, as the
 *  catalog writes it and as the studio's own writer does (src/model/cssVars.ts formatCssColor). */
export function formatColor(c: ColorValue): string {
  const byte = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const a = Math.max(0, Math.min(1, c.a));
  if (a >= 1) {
    if (c.form === 'rgb') return `rgb(${byte(c.r)}, ${byte(c.g)}, ${byte(c.b)})`;
    return `#${[c.r, c.g, c.b].map((n) => byte(n).toString(16).padStart(2, '0')).join('')}`;
  }
  return `rgba(${byte(c.r)}, ${byte(c.g)}, ${byte(c.b)}, ${+a.toFixed(3)})`;
}

const UNITS = ['px', 'em', 'rem', '%', 'vh', 'vw', 'deg', 'ms', 's'] as const;
const NUMBER = new RegExp(`^(-?\\d*\\.?\\d+)(${UNITS.join('|')})?$`);

export interface NumberValue {
  value: number;
  unit: string;
}

/** A plain number, or one length, angle or time. `calc(...)` and lists are not: they stay text. */
export function parseNumber(value: string): NumberValue | null {
  const m = NUMBER.exec(value.trim());
  return m ? { value: parseFloat(m[1]), unit: m[2] ?? '' } : null;
}

/** Where a slider for this number starts and ends. The number box beside it takes any value. */
export function sliderRange(n: NumberValue): { min: number; max: number; step: number } {
  const v = Math.abs(n.value);
  const up = (floor: number, factor: number) => Math.max(floor, Math.ceil(v * factor));
  // A small fraction (a letter-spacing of -0.02em, a grain of 0.035) gets a slider of its own
  // size. The usual one would pass it in two steps and could not hold its third decimal.
  const fraction = (usual: { max: number; step: number }): { max: number; step: number } => {
    if (v === 0 || v >= 0.1) return usual;
    const size = Math.max(0.001, 10 ** Math.floor(Math.log10(v)));
    return { max: +(size * 20).toPrecision(1), step: +(size / 10).toPrecision(1) };
  };
  const range = ((): { max: number; step: number } => {
    switch (n.unit) {
      case 'px': return { max: up(100, 3), step: 1 };
      case '%': return { max: up(100, 2), step: 1 };
      case 'vh':
      case 'vw': return { max: up(100, 2), step: 0.5 };
      case 'deg': return { max: up(180, 2), step: 1 };
      case 'ms': return { max: up(2000, 3), step: 10 };
      case 's': return fraction({ max: up(2, 3), step: 0.01 });
      case 'em':
      case 'rem': return fraction({ max: up(4, 3), step: 0.01 });
      default: return Number.isInteger(n.value) && v > 10 ? { max: up(100, 2), step: 1 } : fraction({ max: up(2, 2), step: 0.01 });
    }
  })();
  // A value below zero, or an angle, may go either way; everything else starts at nothing.
  return { min: n.value < 0 || n.unit === 'deg' ? -range.max : 0, ...range };
}

export type TuneControl =
  | { kind: 'color'; hex: string; alpha: number; form: 'hex' | 'rgb' }
  | { kind: 'number'; value: number; unit: string; min: number; max: number; step: number }
  | { kind: 'text' };

/** The control a variable gets: none when the stylesheet declares its name more than once. */
export function controlOf(v: RootVar): TuneControl {
  return v.again ? { kind: 'text' } : controlFor(v.value);
}

/** The control a value calls for: a colour, a number, or text only the agent changes. */
export function controlFor(value: string): TuneControl {
  const color = parseColor(value);
  if (color) return { kind: 'color', hex: formatColor({ ...color, a: 1, form: 'hex' }), alpha: color.a, form: color.form };
  const number = parseNumber(value);
  if (number) return { kind: 'number', ...number, ...sliderRange(number) };
  return { kind: 'text' };
}

/**
 * May `next` replace `previous`? Only a value of the same kind: a colour for a colour, and for a
 * number the same unit. Text is never written from the page. This is the whole grammar a write
 * is held to, so nothing typed into the page can add a declaration, a rule or a comment.
 */
export function replaceable(previous: string, next: string): boolean {
  if (next.length > 64 || /[;{}<>\\\n\r]|\/\*/.test(next)) return false;
  const was = controlFor(previous);
  if (was.kind === 'color') return parseColor(next) !== null;
  if (was.kind === 'number') {
    const now = parseNumber(next);
    return now !== null && now.unit === was.unit && Number.isFinite(now.value);
  }
  return false;
}

/**
 * The stylesheet with one existing `:root` variable's value replaced, or null when the variable
 * is not declared there, is declared somewhere else as well, or the value is not one that may
 * replace it. Every other byte is kept.
 */
export function writeRootVar(css: string, name: string, value: string): { css: string; from: string } | null {
  const found = readRootVars(css).find((v) => v.name === name);
  const next = value.trim();
  if (!found || found.again || !replaceable(found.value, next)) return null;
  return { css: css.slice(0, found.start) + next + css.slice(found.end), from: found.value };
}

// ── Motion speed ─────────────────────────────────────────────────────────────

/**
 * Where the value of a top-level key of `var NOACG_ANIM = { ... }` sits, or null. `value` is the
 * pattern of the value itself, one capture group, read at the key's colon.
 */
export function animKeySpan(source: string, key: string, value: string): { start: number; end: number } | null {
  // Comments out of the way first: the contract tells an agent to explain the data above it, and
  // that explanation may well quote the block's own opening.
  const js = maskNonCode(source, true, false);
  const open = /\bvar\s+NOACG_ANIM\s*=\s*\{/.exec(js);
  if (!open) return null;
  // Sticky: tried at one index without copying the text after it.
  const at = new RegExp(`(?:"${key}"|'${key}'|${key})\\s*:\\s*${value}`, 'y');
  let depth = 1;
  let quote = '';
  for (let i = open.index + open[0].length; i < js.length && depth > 0; i++) {
    const ch = js[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') depth--;
    else if (depth === 1) {
      // A key at the top level only: a step may carry a `speed` of its own one day.
      at.lastIndex = i;
      const found = at.exec(js);
      const before = i === 0 ? '' : js[i - 1];
      if (found && !/[\w$"']/.test(before)) return { start: i + found[0].length - found[1].length, end: i + found[0].length };
      if (ch === '"' || ch === "'") quote = ch;
    } else if (ch === '"' || ch === "'") quote = ch;
  }
  return null;
}

/** Where the top-level `speed` number of the animation data sits, or null. */
const speedSpan = (source: string) => animKeySpan(source, 'speed', '(-?\\d*\\.?\\d+)');

export const SPEED_RANGE = { min: 0.25, max: 3, step: 0.05 };

/** The animation data's speed multiplier, or null when the script has no such data. */
export function readSpeed(js: string): number | null {
  const span = speedSpan(js);
  return span ? parseFloat(js.slice(span.start, span.end)) : null;
}

/** The script with its speed replaced, or null. Held to a range a timeline survives. */
export function writeSpeed(js: string, speed: number): { js: string; from: number } | null {
  const span = speedSpan(js);
  if (!span || !Number.isFinite(speed) || speed < 0.05 || speed > 10) return null;
  return { js: js.slice(0, span.start) + String(+speed.toFixed(3)) + js.slice(span.end), from: parseFloat(js.slice(span.start, span.end)) };
}

// ── Position ─────────────────────────────────────────────────────────────────
//
// Where the graphic sits on the frame (docs/work-specs/agent-live-preview/spec.md, D2). A
// scaffold places its root element with the declarations the studio's anchor zones write
// (src/templates/shared/base.ts `zoneDecls`): per axis one inset from an edge (`left: 120px`,
// `bottom: 119px`) or an offset from the centre (`left: calc(50% + 0px)`). The preview reads and
// writes the number in that one declaration, nothing else, so the graphic's default position
// stays in the one place it lives, and no variable is added beside it.

/** The animation data's root selector, when it is one plain class or id. */
export function readRootSelector(js: string): string | null {
  const span = animKeySpan(js, 'root', '("[^"\\n]*"|\'[^\'\\n]*\')');
  if (!span) return null;
  const selector = js.slice(span.start + 1, span.end - 1).trim();
  return /^[.#][A-Za-z_][\w-]*$/.test(selector) ? selector : null;
}

/** One axis of the root rule's placement, as written. */
export interface Placement {
  axis: 'x' | 'y';
  /** The declaration: `left`, `right`, `top` or `bottom`. */
  prop: 'left' | 'right' | 'top' | 'bottom';
  /** From an edge, or from the centre of the frame. */
  from: 'edge' | 'centre';
  /** The number, in px. */
  value: number;
  /** The declaration's value is `${prefix}${number}${suffix}`. */
  prefix: string;
  suffix: string;
  /** Where the number's own text sits in the stylesheet. */
  start: number;
  end: number;
}

const SIDES = ['left', 'right', 'top', 'bottom'] as const;
const PX = '(-?\\d*\\.?\\d+)px';
const EDGE = new RegExp(`^${PX}$`);
const CENTRE = new RegExp(`^(calc\\(\\s*50%\\s*\\+\\s*)${PX}(\\s*\\))$`);

/** Every top-level and nested rule of a masked stylesheet: its selector text and body indexes. */
function rules(masked: string): Array<{ selector: string; depth: number; start: number; end: number }> {
  const out: Array<{ selector: string; depth: number; start: number; end: number }> = [];
  const stack: Array<{ selector: string; start: number }> = [];
  let from = 0;
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '{') {
      stack.push({ selector: masked.slice(from, i).trim(), start: i + 1 });
      from = i + 1;
    } else if (ch === '}') {
      const open = stack.pop();
      if (open) out.push({ selector: open.selector, depth: stack.length, start: open.start, end: i });
      from = i + 1;
    } else if (ch === ';') from = i + 1;
  }
  return out.sort((a, b) => a.start - b.start);
}

/** The declarations directly in a rule's body (not in a rule nested inside it). */
function declarations(masked: string, start: number, end: number): Array<{ prop: string; start: number; end: number }> {
  const out: Array<{ prop: string; start: number; end: number }> = [];
  let depth = 0;
  let from = start;
  for (let i = start; i <= end; i++) {
    const ch = i === end ? ';' : masked[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      from = i + 1;
    } else if (ch === ';' && depth === 0) {
      const text = masked.slice(from, i);
      const colon = text.indexOf(':');
      if (colon > 0) {
        const prop = text.slice(0, colon).trim().toLowerCase();
        const raw = text.slice(colon + 1);
        const lead = raw.length - raw.trimStart().length;
        const value = raw.trim();
        if (/^[a-z-]+$/.test(prop) && value) out.push({ prop, start: from + colon + 1 + lead, end: from + colon + 1 + lead + value.length });
      }
      from = i + 1;
    }
  }
  return out;
}

/**
 * The root rule's placement, one entry per axis that has a control, in the order x, y. None
 * when the stylesheet has no top-level rule for exactly the root selector, when another rule
 * for the root element also places it (which one wins is the cascade's to say), when the root
 * fills the frame (`inset`, or the frame's own width and height), or for an axis written any
 * other way than `zoneDecls` writes it.
 */
export function readPlacement(css: string, selector: string, frame: { width: number; height: number }): Placement[] {
  const masked = maskNonCode(css, false, true);
  const all = rules(masked);
  const root = all.find((r) => r.depth === 0 && r.selector === selector);
  if (!root) return [];
  const own = declarations(masked, root.start, root.end);
  // A rule is for the root element when the root is in the last compound of one of its
  // selectors (`.lt.is-wide`, `body[data-state] .lt`, not `.lt .tag` or `.lt::before`), or when
  // it is nested inside the root rule itself (`&.is-wide`).
  const token = new RegExp(`${selector.replace('.', '\\.')}(?![\\w-])`);
  const forRoot = (r: { selector: string; start: number; end: number }) =>
    (r.start > root.start && r.end <= root.end) ||
    r.selector.split(',').some((part) => {
      // The root named inside a functional selector (`:is(.lt)`, `:where(...)`) may match the
      // root element itself; which part it lands on is not worked out here, so it counts.
      if ([...part.matchAll(/\(([^)]*)\)/g)].some((m) => token.test(m[1]))) return true;
      // Brackets and parentheses emptied first: a space inside one is not a combinator.
      const last = part.replace(/\[[^\]]*\]/g, '[]').replace(/\([^)]*\)/g, '()').trim().split(/\s*[\s>+~]\s*/).pop() ?? '';
      return token.test(last) && !last.includes('::') && !/:(before|after)\b/.test(last);
    });
  const places = (r: { start: number; end: number }) => declarations(masked, r.start, r.end).some((d) => d.prop === 'inset' || (SIDES as readonly string[]).includes(d.prop));
  if (all.some((r) => r !== root && forRoot(r) && places(r))) return [];
  if (own.some((d) => d.prop === 'inset')) return [];
  const value = (prop: string) => {
    const found = own.filter((d) => d.prop === prop);
    return found.length === 1 ? css.slice(found[0].start, found[0].end).trim() : null;
  };
  const fills = (prop: 'width' | 'height') => [`${frame[prop]}px`, '100%', prop === 'width' ? '100vw' : '100vh'].includes(value(prop) ?? '');
  if (fills('width') && fills('height')) return [];
  const out: Placement[] = [];
  for (const [axis, pair] of [['x', ['left', 'right']], ['y', ['top', 'bottom']]] as const) {
    const found = own.filter((d) => d.prop === pair[0] || d.prop === pair[1]);
    // Each side at most once, and exactly one of the two in use.
    if (new Set(found.map((d) => d.prop)).size !== found.length) continue;
    const used = found.filter((d) => css.slice(d.start, d.end).trim() !== 'auto');
    if (used.length !== 1) continue;
    const d = used[0];
    const text = css.slice(d.start, d.end);
    const edge = EDGE.exec(text);
    const centre = d.prop === pair[0] ? CENTRE.exec(text) : null;
    if (edge) {
      out.push({ axis, prop: d.prop as Placement['prop'], from: 'edge', value: parseFloat(edge[1]), prefix: '', suffix: 'px', start: d.start, end: d.start + edge[1].length });
    } else if (centre) {
      const start = d.start + centre[1].length;
      out.push({ axis, prop: d.prop as Placement['prop'], from: 'centre', value: parseFloat(centre[2]), prefix: centre[1], suffix: `px${centre[3]}`, start, end: start + centre[2].length });
    }
  }
  return out;
}

/** The declaration's value as written, with the number `n` (the one it holds by default). */
export const placementValue = (p: Placement, n: number = p.value): string => `${p.prefix}${n}${p.suffix}`;

/** Where a position slider starts and ends: an inset across the frame, an offset either way from
 *  its centre, and always wide enough for the value it holds. */
export function placementRange(p: Placement, frame: { width: number; height: number }): { min: number; max: number; step: number } {
  const size = p.axis === 'x' ? frame.width : frame.height;
  const [min, max] = p.from === 'centre' ? [-Math.round(size / 2), Math.round(size / 2)] : [0, size];
  return { min: Math.min(min, Math.floor(p.value)), max: Math.max(max, Math.ceil(p.value)), step: 1 };
}

/** The stylesheet with one axis of the root's placement moved to `value` px, every other byte
 *  kept, with that axis before and after; or null when it has no control or the number is not one. */
export function writePlacement(css: string, selector: string, frame: { width: number; height: number }, axis: 'x' | 'y', value: number): { css: string; from: Placement; to: Placement } | null {
  const found = readPlacement(css, selector, frame).find((p) => p.axis === axis);
  if (!found || typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 100000) return null;
  const text = String(Math.round(value * 10) / 10);
  return { css: css.slice(0, found.start) + text + css.slice(found.end), from: found, to: { ...found, value: Number(text), end: found.start + text.length } };
}
