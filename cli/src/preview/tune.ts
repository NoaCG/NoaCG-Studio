// The values a person tunes from the preview page, read from and written back to the package's
// own files (docs/work-specs/graphic-creator-in-claude-code/spec.md, decisions 7 to 9).
//
// Two things are tunable: the custom properties of the stylesheet's first `:root` block (the
// graphic's style contract), and the `speed` number of its animation data. Both are read here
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
}

/** Comments blanked to spaces of the same length, so every index still means the same byte. */
function maskComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => ' '.repeat(comment.length));
}

/** The body of the first `:root { ... }` rule, as indexes into the stylesheet. */
function rootBody(masked: string): { start: number; end: number } | null {
  const open = /(^|[}\s])\s*:root\s*\{/i.exec(masked);
  if (!open) return null;
  const start = open.index + open[0].length;
  let depth = 1;
  let i = start;
  for (; i < masked.length; i++) {
    if (masked[i] === '{') depth++;
    else if (masked[i] === '}' && --depth === 0) break;
  }
  return { start, end: i };
}

/** Every custom property declared in the first `:root` rule, in source order. */
export function readRootVars(css: string): RootVar[] {
  const masked = maskComments(css);
  const body = rootBody(masked);
  if (!body) return [];
  const out: RootVar[] = [];
  const declaration = /--([\w-]+)(\s*:\s*)([^;}]+)/g;
  declaration.lastIndex = body.start;
  for (let m = declaration.exec(masked); m && m.index < body.end; m = declaration.exec(masked)) {
    const valueStart = m.index + 2 + m[1].length + m[2].length;
    const value = m[3].trim();
    if (!value) continue;
    const start = valueStart + (m[3].length - m[3].trimStart().length);
    const lineEnd = css.indexOf('\n', start);
    const rest = css.slice(start + value.length, lineEnd < 0 ? css.length : lineEnd);
    const comment = /^\s*;?\s*\/\*\s*([\s\S]*?)\s*\*\//.exec(rest);
    out.push({ name: m[1], value: css.slice(start, start + value.length), label: comment ? comment[1].trim() : '', start, end: start + value.length });
  }
  return out;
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
  // Both the comma syntax and the space syntax, since either may be hand-typed.
  const parts = fn[1].split(/[,/]/).flatMap((p) => p.trim().split(/\s+/)).filter(Boolean);
  if (parts.length < 3 || parts.length > 4 || parts.some((p) => !/^-?\d*\.?\d+%?$/.test(p))) return null;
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
  const range = ((): { max: number; step: number } => {
    switch (n.unit) {
      case 'px': return { max: up(100, 3), step: 1 };
      case '%': return { max: up(100, 2), step: 1 };
      case 'vh':
      case 'vw': return { max: up(100, 2), step: 0.5 };
      case 'deg': return { max: up(180, 2), step: 1 };
      case 'ms': return { max: up(2000, 3), step: 10 };
      case 's': return { max: up(2, 3), step: 0.01 };
      case 'em':
      case 'rem': return { max: up(4, 3), step: 0.01 };
      default: return Number.isInteger(n.value) && v > 10 ? { max: up(100, 2), step: 1 } : { max: up(2, 2), step: 0.01 };
    }
  })();
  // A value below zero, or an angle, may go either way; everything else starts at nothing.
  return { min: n.value < 0 || n.unit === 'deg' ? -range.max : 0, ...range };
}

export type TuneControl =
  | { kind: 'color'; hex: string; alpha: number; form: 'hex' | 'rgb' }
  | { kind: 'number'; value: number; unit: string; min: number; max: number; step: number }
  | { kind: 'text' };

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
 * is not declared there or the value is not one that may replace it. Every other byte is kept.
 */
export function writeRootVar(css: string, name: string, value: string): { css: string; from: string } | null {
  const found = readRootVars(css).find((v) => v.name === name);
  const next = value.trim();
  if (!found || !replaceable(found.value, next)) return null;
  return { css: css.slice(0, found.start) + next + css.slice(found.end), from: found.value };
}

// ── Motion speed ─────────────────────────────────────────────────────────────

/** Where the top-level `speed` number of `var NOACG_ANIM = { ... }` sits, or null. */
function speedSpan(js: string): { start: number; end: number } | null {
  const open = /\bvar\s+NOACG_ANIM\s*=\s*\{/.exec(js);
  if (!open) return null;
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
      const key = /^(?:"speed"|'speed'|speed)\s*:\s*(-?\d*\.?\d+)/.exec(js.slice(i, i + 40));
      const before = i === 0 ? '' : js[i - 1];
      if (key && !/[\w$"']/.test(before)) return { start: i + key[0].length - key[1].length, end: i + key[0].length };
      if (ch === '"' || ch === "'") quote = ch;
    } else if (ch === '"' || ch === "'") quote = ch;
  }
  return null;
}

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
