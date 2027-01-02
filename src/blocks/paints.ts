// THE COLORS A DRAWING IS PAINTED WITH, BY NAME (docs/work-specs/cue-colors/spec.md, phase 1, R1 to R9).
//
// An imported drawing writes its colors as `#E4002B`, so nothing outside it could change one. When such
// a graphic is composed or exported, each written color becomes `var(--paint-<color>, #E4002B)`: with
// nothing set it paints as written, and a production sets the variable on the document's root. The NAME IS
// THE COLOR, so nothing is numbered, stored or migrated. Its digits are written as letters (0 to 9 as g
// to p), because the runtime in packages already exported refuses an appearance whose names hold a digit.
//
// A text takes `--ink-<color>` instead, through one rule, so a white plate and white words on another
// plate are two colors to change. What a MASK shows must never follow a color, so masks, and the gradients
// they use, get every name set back to nothing.
//
// IT IS ALL OR NOTHING, and doubt means nothing: a declaration holding a `var()` no longer falls back to
// the one before it when a browser can't read it, so only values known whole are touched, and a stylesheet
// that can't be read with certainty leaves the graphic as it is.
//
// Pure, no DOM, and run on every document composed.

import { AS_DRAWN, DRAWN_RULE, PAINTS_NOTE, TEXT_RULE, colourLetters, readColour } from '../model/paintNames.ts';
import { SVG_TEXT_FIT_MARKER } from '../templates/shared/textFit.ts';
import { locateBehaviourData, parseBehaviourData } from './behaviourData.ts';

// ── Values ───────────────────────────────────────────────────────────────────

/** Split at the top level (never inside parentheses) on the characters `at`, the pieces trimmed, each with its offset. */
function pieces(value: string, at: RegExp): { text: string; from: number }[] {
  const out: { text: string; from: number }[] = [];
  let depth = 0;
  let from = 0;
  const push = (to: number) => {
    const raw = value.slice(from, to);
    const text = raw.trim();
    if (text || !at.source.includes('s')) out.push({ text, from: from + (raw.length - raw.trimStart().length) });
  };
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth === 0 && at.test(c)) {
      push(i);
      from = i + 1;
    }
  }
  push(value.length);
  return out;
}

const NUM = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:e[+-]?\\d+)?';
const DIMENSION = `${NUM}(?:px|em|rem|%|vw|vh|vmin|vmax|pt|pc|cm|mm|in|ch|ex)`;
const LENGTH = new RegExp(`^(?:[+-]?0(?:\\.0+)?|${DIMENSION}|calc\\(\\s*${DIMENSION}(?:\\s+[+-]\\s+${DIMENSION})*\\s*\\))$`, 'i');
const ANGLE = new RegExp(`^${NUM}(?:deg|rad|turn|grad)$`, 'i');
const STANDING = /^(?:transparent|currentcolor)$/i;
const LINE_STYLE = /^(?:none|solid|dashed|dotted|double|groove|ridge|inset|outset)$/i;
const PLAIN_URL = /^url\(\s*(?:"[^"]*"|'[^']*'|[^"'()\s]*)\s*\)$/i;
const GRADIENT = /^(?:repeating-)?(linear|radial)-gradient\(([\s\S]*)\)$/i;
const SIDE = /^to (?:(?:left|right)(?: (?:top|bottom))?|(?:top|bottom)(?: (?:left|right))?)$/i;
const ACROSS = /^(?:left|right)$/i;
const DOWN = /^(?:top|bottom)$/i;

/** A length that may not be negative: a size. */
const isSize = (w: string) => LENGTH.test(w) && !/^-|calc/i.test(w);
/** One or two words that place something; the longer forms aren't known here. */
function isPosition(words: readonly string[]): boolean {
  const any = (w: string) => /^center$/i.test(w) || LENGTH.test(w);
  const [a, b] = words;
  if (words.length === 1) return any(a) || ACROSS.test(a) || DOWN.test(a);
  return words.length === 2 && (((any(a) || ACROSS.test(a)) && (any(b) || DOWN.test(b))) || (DOWN.test(a) && (/^center$/i.test(b) || ACROSS.test(b))) || (/^center$/i.test(a) && ACROSS.test(b)));
}

/** What may stand before a gradient's first color. */
function isGradientLine(kind: string, words: readonly string[]): boolean {
  if (kind === 'linear') return words.length === 1 ? ANGLE.test(words[0]) : SIDE.test(words.join(' '));
  const at = words.findIndex((w) => /^at$/i.test(w));
  const form = (at < 0 ? words : words.slice(0, at)).join(' ');
  if (at >= 0 && !isPosition(words.slice(at + 1))) return false;
  if (form === '') return at === 0;
  if (/^(?:circle|ellipse)?(?:(?:^| )(?:closest|farthest)-(?:side|corner))?$/i.test(form)) return true;
  const sizes = words.slice(/^(?:circle|ellipse)$/i.test(words[0]) ? 1 : 0, at < 0 ? undefined : at);
  if (!sizes.every(isSize)) return false;
  return sizes.length === 2 ? !/^circle/i.test(form) : sizes.length === 1 && !/^ellipse|%/i.test(form);
}

/** Where a value's colors stand, `[from, to]` in order, or null when any part of it isn't known. */
type Spans = [number, number][];

const isLiteral = (text: string) => readColour(text) !== null;
const spanOf = (p: { text: string; from: number }, base = 0): [number, number] => [base + p.from, base + p.from + p.text.length];

function gradientSpans(value: string): Spans | null {
  const [, kind, inner] = GRADIENT.exec(value) ?? [];
  if (inner === undefined) return null;
  const base = value.indexOf('(') + 1;
  const args = pieces(inner, /,/);
  const out: Spans = [];
  let stops = 0;
  let hinted = true; // a hint may not come first, last, or twice running
  for (const [n, arg] of args.entries()) {
    const words = pieces(arg.text, /\s/);
    if (words.length === 0) return null;
    const head = words[0];
    const colour = isLiteral(head.text);
    if (colour || STANDING.test(head.text)) {
      if (words.length > 3 || !words.slice(1).every((w) => LENGTH.test(w.text))) return null;
      if (colour) out.push(spanOf(head, base + arg.from));
      stops++;
      hinted = false;
    } else if (n === 0) {
      if (!isGradientLine(kind.toLowerCase(), words.map((w) => w.text))) return null;
    } else {
      if (hinted || n === args.length - 1 || words.length !== 1 || !LENGTH.test(head.text)) return null;
      hinted = true;
    }
  }
  return stops >= 2 ? out : null;
}

/** An image of a background: its colors, or null. */
const imageSpans = (text: string): Spans | null => (PLAIN_URL.test(text) ? [] : gradientSpans(text));

const BOX = /^(?:border|padding|content)-box$/i;
const REPEAT = /^(?:(?:repeat|no-repeat|space|round)(?: (?:repeat|no-repeat|space|round))?|repeat-[xy])$/i;

/** One layer of a background. Every part at most once, and the size only behind a slash behind the place. */
function layerSpans(layer: string, last: boolean): Spans | null {
  const halves = pieces(layer, /\//);
  if (halves.length > 2 || halves.some((h) => h.text === '')) return null;
  const out: Spans = [];
  const groups = { place: [] as string[], repeat: [] as string[] };
  const seen = { image: 0, colour: 0, attachment: 0, box: 0 };
  let before = '';
  for (const [half, { text, from }] of halves.entries()) {
    const words = pieces(text, /\s/);
    if (half === 1) {
      // The size: a word, or one or two lengths.
      if (before !== 'place') return null;
      if (/^(?:cover|contain)$/i.test(words[0].text)) words.shift();
      else {
        let n = 0;
        while (n < 2 && words.length > 0 && (/^auto$/i.test(words[0].text) || isSize(words[0].text))) {
          words.shift();
          n++;
        }
        if (n === 0) return null;
      }
      before = 'size';
    }
    for (const w of words) {
      let now: string;
      if (isLiteral(w.text) || STANDING.test(w.text)) {
        now = 'colour';
        if (!last || ++seen.colour > 1) return null;
        if (isLiteral(w.text)) out.push(spanOf(w, from));
      } else if (/^none$/i.test(w.text) || (w.text.includes('(') && !LENGTH.test(w.text))) {
        now = 'image';
        const found = /^none$/i.test(w.text) ? [] : imageSpans(w.text);
        if (!found || ++seen.image > 1) return null;
        out.push(...found.map(([a, b]): [number, number] => [a + from + w.from, b + from + w.from]));
      } else if (/^(?:scroll|fixed|local)$/i.test(w.text)) {
        now = 'attachment';
        if (++seen.attachment > 1) return null;
      } else if (BOX.test(w.text)) {
        now = 'box';
        if (++seen.box > 2) return null;
      } else {
        now = /repeat|^(?:space|round)$/i.test(w.text) ? 'repeat' : 'place';
        const group = groups[now as 'repeat' | 'place'];
        // Its words stand together.
        if (group.length > 0 && before !== now) return null;
        group.push(w.text);
      }
      before = now;
    }
  }
  if (groups.place.length > 0 && !isPosition(groups.place)) return null;
  if (groups.repeat.length > 0 && !REPEAT.test(groups.repeat.join(' '))) return null;
  return out;
}

function backgroundSpans(value: string, imagesOnly: boolean): Spans | null {
  const out: Spans = [];
  const layers = pieces(value, /,/);
  for (const [n, { text, from }] of layers.entries()) {
    const spans = text === '' ? null : imagesOnly ? (/^none$/i.test(text) ? [] : imageSpans(text)) : layerSpans(text, n === layers.length - 1);
    if (!spans) return null;
    out.push(...spans.map(([a, b]): [number, number] => [a + from, b + from]));
  }
  return out;
}

const ONE_COLOUR = /^(?:color|fill|stroke|stop-color|background-color|outline-color|border-(?:top|right|bottom|left)-color)$/;
const LINE = /^(?:outline|border(?:-(?:top|right|bottom|left))?)$/;

function spansIn(prop: string, value: string): Spans | null {
  if (ONE_COLOUR.test(prop)) return isLiteral(value) ? [[0, value.length]] : null;
  if (prop === 'background') return backgroundSpans(value, false);
  if (prop === 'background-image') return backgroundSpans(value, true);
  const words = LINE.test(prop) || prop === 'border-color' ? pieces(value, /\s/) : [];
  if (words.length === 0) return null;
  if (prop === 'border-color') {
    if (words.length > 4 || !words.every((w) => isLiteral(w.text) || STANDING.test(w.text))) return null;
    return words.filter((w) => isLiteral(w.text)).map((w) => spanOf(w));
  }
  const kinds = words.map((w) => (isLiteral(w.text) ? 'colour' : LINE_STYLE.test(w.text) || (prop === 'outline' ? /^auto$/i : /^hidden$/i).test(w.text) ? 'style' : /^(?:thin|medium|thick)$/i.test(w.text) || (LENGTH.test(w.text) && !/%|^-/.test(w.text)) ? 'width' : 'unknown'));
  if (kinds.includes('unknown') || new Set(kinds).size !== kinds.length) return null;
  return words.filter((_, i) => kinds[i] === 'colour').map((w) => spanOf(w));
}

/** The color names found, in the order a graphic first paints with them, without `paint-` or `ink-`. */
type Found = Set<string>;

/** A declaration's value with its colors named, or the same text. */
function paintValue(prop: string, value: string, found: Found): string {
  const parts = /^(\s*)([\s\S]*?)(\s*(?:!\s*important\s*)?)$/i.exec(value);
  if (!parts || !parts[2]) return value;
  const spans = spansIn(prop, parts[2]);
  if (!spans || spans.length === 0) return value;
  let out = '';
  let at = 0;
  for (const [from, to] of spans) {
    const written = parts[2].slice(from, to);
    const c = readColour(written)!;
    const letters = colourLetters(c);
    // Nothing to see, nothing to change.
    if (c.a === 0 || letters.length === 8 && letters.endsWith('gg')) continue;
    found.add(letters);
    out += `${parts[2].slice(at, from)}var(--${prop === 'color' ? 'ink' : 'paint'}-${letters}, ${written})`;
    at = to;
  }
  return parts[1] + out + parts[2].slice(at) + parts[3];
}

// ── Stylesheets ──────────────────────────────────────────────────────────────

/** Text that can't be read with certainty: the whole graphic stays as it is. */
class Unsure extends Error {}

/** The end of the comment, string, url or escape that starts at `i`, or `i` when none does. */
function skip(css: string, i: number): number {
  const c = css[i];
  const close = (end: number, by: number) => {
    if (end < 0) throw new Unsure('cut off');
    return end + by;
  };
  if (c === '\\') return Math.min(css.length, i + 2);
  if (c === '/' && css[i + 1] === '*') return close(css.indexOf('*/', i + 2), 2);
  if (c === '"' || c === "'") {
    for (let n = i + 1; n < css.length; n++) {
      if (css[n] === '\\') n++;
      else if (css[n] === c) return n + 1;
      else if (css[n] === '\n') break;
    }
    throw new Unsure('cut off');
  }
  if ((c === 'u' || c === 'U') && /^url\(\s*[^\s"']/i.test(css.slice(i, i + 40)) && !/[\w-]/.test(css[i - 1] ?? '')) return close(css.indexOf(')', i), 1);
  return i;
}

const uncommented = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');

/** A style rule as the mask search reads it: its selector and the ids its values point at. */
interface RuleRefs {
  selector: string;
  refs: string[];
  /** It gives a color that what stands inside takes over. */
  hands: boolean;
}

const URL_ID = /url\(\s*["']?#([^"')\s]+)["']?\s*\)/gi;
/** A named color in a property that is inherited, `fill=`, `fill:` and the like. */
const HANDS = /(?:^|[\s;{"'/])(fill|stroke|color)\s*[:=]\s*["']?\s*var\(--(?:paint|ink)-/i;
const refsIn = (text: string) => [...text.matchAll(URL_ID)].map((m) => m[1]);

function declarations(body: string, found: Found): string {
  let out = '';
  let from = 0;
  let depth = 0;
  const one = (to: number) => {
    const text = body.slice(from, to);
    let head = 0;
    while (/\s/.test(text[head] ?? '') || text.startsWith('/*', head)) head = text[head] === '/' ? skip(text, head) : head + 1;
    const m = /^([a-zA-Z-]+)\s*:/.exec(text.slice(head));
    const value = m ? text.slice(head + m[0].length) : '';
    out += m && !m[1].startsWith('--') && !value.includes('/*') ? text.slice(0, head) + m[0] + paintValue(m[1].toLowerCase(), value, found) : text;
  };
  for (let i = 0; i < body.length; ) {
    const next = skip(body, i);
    if (next !== i) {
      i = next;
      continue;
    }
    const c = body[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === '{' || c === '}') throw new Unsure('a rule in a rule');
    else if (c === ';' && depth === 0) {
      one(i);
      out += ';';
      from = i + 1;
    }
    if (depth < 0) throw new Unsure('unbalanced');
    i++;
  }
  if (depth !== 0) throw new Unsure('unbalanced');
  one(body.length);
  return out;
}

/** The index of the `}` that closes the block opened just before `i`. */
function blockEnd(css: string, i: number): number {
  let depth = 1;
  while (i < css.length) {
    const next = skip(css, i);
    if (next !== i) {
      i = next;
      continue;
    }
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return i;
    i++;
  }
  throw new Unsure('cut off');
}

const HOLDS_RULES = /^@(?:media|supports|layer|container|(?:-webkit-)?keyframes)\b/i;

function sheet(css: string, found: Found, rules: RuleRefs[]): string {
  let out = '';
  let from = 0;
  for (let i = 0; i < css.length; ) {
    const next = skip(css, i);
    if (next !== i) {
      i = next;
      continue;
    }
    const c = css[i];
    if (c === '}') throw new Unsure('unbalanced');
    if (c === ';') {
      // A statement (`@import …;`) ends here; before a style rule it is part of its selector.
      if (uncommented(css.slice(from, i)).trim().startsWith('@')) {
        out += css.slice(from, i + 1);
        from = i + 1;
      }
    } else if (c === '{') {
      const end = blockEnd(css, i + 1);
      const head = css.slice(from, i);
      const body = css.slice(i + 1, end);
      const selector = uncommented(head).trim();
      let inner = body;
      if (!selector.startsWith('@')) {
        inner = declarations(body, found);
        rules.push({ selector, refs: refsIn(body), hands: HANDS.test(inner) });
      } else if (HOLDS_RULES.test(selector)) inner = sheet(body, found, rules);
      out += `${head}{${inner}}`;
      from = end + 1;
      i = end;
    }
    i++;
  }
  // A rule written behind this would be read as part of it.
  if (uncommented(css.slice(from)).trim()) throw new Unsure('cut off');
  return out + css.slice(from);
}

// ── Markup ───────────────────────────────────────────────────────────────────

const PAINT_ATTRIBUTE = /^(?:fill|stroke|stop-color|color)$/;
const ATTRIBUTE = /([^\s=>"'/]+)(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)/g;
const VOID = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;

interface Node {
  name: string;
  /** Where its tag's name ends in the text written so far: where the mark goes. */
  at: number;
  parent: Node | null;
  id: string;
  classes: string[];
  refs: string[];
  hands: boolean;
}

/** A `style` attribute's text. An entity may be a quote or a semicolon, so one leaves it alone. */
function styleAttribute(text: string, found: Found): string {
  return text.includes('&') ? text : declarations(text, found);
}

function markup(html: string, found: Found, rules: RuleRefs[], scripts: string[], nodes: Node[]): string {
  let out = '';
  let parent = null as Node | null;
  let svg = 0;
  let i = 0;
  while (i < html.length) {
    const open = html.indexOf('<', i);
    if (open < 0) break;
    out += html.slice(i, open);
    const past = (mark: string) => {
      const end = html.indexOf(mark, open);
      if (end < 0) throw new Unsure('cut off');
      out += html.slice(open, end + mark.length);
      i = end + mark.length;
    };
    if (html.startsWith('<!--', open)) { past('-->'); continue; }
    if (html.startsWith('<![CDATA[', open)) { past(']]>'); continue; }
    const tag = /^<(\/?)([a-zA-Z][^\s/>]*)/.exec(html.slice(open, open + 120));
    if (!tag) { out += '<'; i = open + 1; continue; }
    let end = open + tag[0].length;
    for (let quote = ''; end < html.length && (quote || html[end] !== '>'); end++) {
      if (quote ? html[end] === quote : html[end] === '"' || html[end] === "'") quote = quote ? '' : html[end];
    }
    if (end >= html.length) throw new Unsure('cut off');
    const name = tag[2].toLowerCase();
    const rest = html.slice(open + tag[0].length, end);
    i = end + 1;
    if (tag[1]) {
      out += html.slice(open, i);
      if (name === 'svg') svg = Math.max(0, svg - 1);
      let up: Node | null = parent;
      while (up && up.name !== name) up = up.parent;
      if (up) parent = up.parent;
      continue;
    }
    const node: Node = { name, at: out.length + tag[0].length, parent, id: '', classes: [], refs: refsIn(rest), hands: false };
    nodes.push(node);
    const inSvg = svg > 0 || name === 'svg';
    const attributes = rest.replace(ATTRIBUTE, (whole: string, key: string, eq: string, raw: string) => {
      const quote = raw[0] === '"' || raw[0] === "'" ? raw[0] : '';
      const value = quote ? raw.slice(1, -1) : raw;
      const k = key.toLowerCase();
      if (k === 'id') node.id = value;
      else if (k === 'class') node.classes = value.split(/\s+/).filter(Boolean);
      else if ((k === 'href' || k === 'xlink:href') && value.startsWith('#')) node.refs.push(value.slice(1));
      // A named color holds spaces and a comma, which a value without quotes can't.
      const next = !quote ? value : k === 'style' ? styleAttribute(value, found) : inSvg && PAINT_ATTRIBUTE.test(k) ? paintValue(k, value, found) : value;
      return next === value ? whole : `${key}${eq}${quote}${next}${quote}`;
    });
    node.hands = HANDS.test(attributes);
    out += tag[0] + attributes + '>';
    const closed = rest.trimEnd().endsWith('/');
    if (name === 'svg' && !closed) svg++;
    if (name === 'style' || name === 'script') {
      if (closed && inSvg) continue;
      const stop = new RegExp(`</${name}\\s*>`, 'i').exec(html.slice(i));
      if (!stop) throw new Unsure('cut off');
      const text = html.slice(i, i + stop.index);
      if (name === 'script') scripts.push(text);
      const [, before, css, after] = /^(\s*<!\[CDATA\[)([\s\S]*)(\]\]>\s*)$/.exec(text) ?? ['', '', text, ''];
      out += name === 'style' ? before + sheet(css, found, rules) + after : text;
      i += stop.index;
      parent = node;
    } else if (!closed && !VOID.test(name)) parent = node;
  }
  return out + html.slice(i);
}

const KEEPS_ITS_COLOUR = /^(?:mask|clippath|filter)$/;
/** A selector that may be about any element as far as this reads: `*`, a pseudo-class, an attribute, an escape, or a step of `@keyframes`. */
const ABOUT_ANY = /[*:|[\\]|^(?:from|to|[\d.]+%)(?:\s*,\s*(?:from|to|[\d.]+%))*\s*$/i;
/** Whether a rule may be about an element, by its name, a class or its id: more than it must, on purpose. */
function mayMatch(selector: string, el: Node): boolean {
  const names = (selector.match(/[.#]?[^\s.#>+~,()]+/g) ?? []).map((name) => (/^[.#]/.test(name) ? name : name.toLowerCase()));
  return ABOUT_ANY.test(selector) || names.some((name) => name === el.name || name === `#${el.id}` || (name[0] === '.' && el.classes.includes(name.slice(1))));
}
const PAINT_SERVER = /^(?:lineargradient|radialgradient|pattern)$/;

/** Mark every mask, clip and filter, and every gradient or pattern one of them uses. */
function markMasks(html: string, nodes: readonly Node[], rules: readonly RuleRefs[]): string {
  const todo = nodes.filter((n) => KEEPS_ITS_COLOUR.test(n.name));
  if (todo.length === 0) return html;
  const withRefs = rules.filter((r) => r.refs.length > 0);
  const reached = new Set<Node>(todo);
  for (let n = todo.pop(); n; n = todo.pop()) {
    const top = n;
    for (const el of nodes) {
      let up: Node | null = el;
      while (up && up !== top) up = up.parent;
      if (!up) continue;
      const byRule = withRefs.filter((r) => mayMatch(r.selector, el));
      for (const id of [...el.refs, ...byRule.flatMap((r) => r.refs)]) {
        for (const target of nodes) {
          if (target.id !== id || reached.has(target)) continue;
          reached.add(target);
          todo.push(target);
        }
      }
    }
  }
  const hands = new Map<Node, boolean>();
  const handsDown = (n: Node | null): boolean => {
    if (!n) return false;
    if (!hands.has(n)) hands.set(n, n.hands || rules.some((r) => r.hands && mayMatch(r.selector, n)) || handsDown(n.parent));
    return hands.get(n)!;
  };
  let out = '';
  let at = 0;
  for (const n of nodes) {
    if (!reached.has(n) || !(KEEPS_ITS_COLOUR.test(n.name) || PAINT_SERVER.test(n.name))) continue;
    // It takes over the color of what it stands in, which no rule on it can set back to the one written. Only a
    // mask shows its colors: a clip is a shape, and a filter's own are never named.
    if (!/^(?:clippath|filter)$/.test(n.name) && handsDown(n.parent)) throw new Unsure('a mask in a color');
    out += `${html.slice(at, n.at)} ${AS_DRAWN}`;
    at = n.at;
  }
  return out + html.slice(at);
}

// ── A graphic ────────────────────────────────────────────────────────────────

const COLOUR_WORDS = '(?:fill|stroke|stop-color|color|style)';
/** A selector that tests what a color is written as. */
const SELECTS_BY_COLOUR = new RegExp(`\\[\\s*${COLOUR_WORDS}\\s*[~|^$*]?=`, 'i');
/** A script that reads a color as it is written, or animates one. */
const SCRIPT_READS = [
  new RegExp(`\\[\\s*\\\\?["']?${COLOUR_WORDS}\\s*[~|^$*]?=\\s*\\\\?["']?[^=\\s]`, 'i'),
  /\b(?:get|set|remove)Attribute(?:NS)?\((?:[^()]*,)?\s*["'](?:fill|stroke|stop-color|color)["']/i,
  /\.style\.(?:fill|stroke|stopColor|color|background(?:Color|Image)?|border\w*Color)\b/,
  /\.style\.(?:get|set|remove)Property(?:Value)?\(\s*["'](?:fill|stroke|stop-color|color|background(?:-color|-image)?)["']/,
  /\bgetAttribute(?:Node)?(?:NS)?\((?!\s*["'][^"']*["']\s*\))|\bgetAttribute\(\s*["']style["']\s*\)/i,
  /\.(?:cssText|outerHTML)\b(?!\s*=[^=])|\.attributes\b|\.style\s*\[|\.innerHTML\s*\.\s*(?:replace|match|indexOf|includes|split|search)\b/,
  /\battr["']?\s*:\s*\{[^{}]*\b(?:fill|stroke|stop-color|color|style)["']?\s*:/,
  /["']?\b(?:fill|stroke|stopColor|backgroundColor|color)\b["']?\s*:\s*(?:["'[{]|gsap\b|function\b)/,
];

/** NoaCG's own lines that do so, by their exact text, those of earlier builds included (their graphics are still used). The ink
 *  and ring lines act only in a graphic {@link remembersColour} holds; the others draw marks, a clock's warning and a
 *  QR code in colors of their own, and read none. */
const RUNTIME_LINES: readonly string[] = [
  "if (ring.arcs[i].getAttribute('stroke') !== ink) ring.arcs[i].setAttribute('stroke', ink);",
  "for (var i = 0; i < ring.arcs.length; i++) ring.arcs[i].setAttribute('stroke', inks[i] || noacgRingStep(ring.ink, i, shares.length));",
  "el.noacgDrawnFill = el.style.getPropertyValue('fill');",
  'el.style.fill = want;',
  'el.style.fill = noacgContrast(under, dark) >= noacgContrast(under, light) ? NOACG_INK_DARK : NOACG_INK_LIGHT;',
  'el.style.fill = el.noacgDrawnFill;',
  "rx: stroke * 1.5, fill: 'none', stroke: NOACG_DEFAULT_INK, 'stroke-width': stroke, 'stroke-opacity': 0.85,",
  "x: box.x, y: box.y, width: box.width, height: box.height, fill: 'none', stroke: colour, 'stroke-width': stroke, 'stroke-opacity': 0.9,",
  "g.appendChild(noacgSvgEl('path', { d: d, fill: 'none', stroke: colour, 'stroke-width': stroke * 1.3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));",
  "g.appendChild(noacgSvgEl('rect', { x: x, y: y, width: w, height: h, rx: h * 0.15, fill: '#0d1017', 'fill-opacity': 0.55, stroke: NOACG_DEFAULT_INK, 'stroke-width': Math.max(1.5, h * 0.06), 'stroke-opacity': 0.8 }));",
  "cx: ring.cx, cy: ring.cy, r: ring.r, fill: 'none', 'stroke-width': ring.width,",
  'if (el) el.style.color = debateClockColorFor(sides[i]);',
  "g.setAttribute('stroke', 'none');",
  "plate.setAttribute('fill', '#ffffff');",
  "modules.setAttribute('fill', '#000000');",
  // These read a transform, a size, a place or a style of their own writing, never a color out of one.
  "el.getAttribute('style');",
  'var was = svgFitPose[line.id].getAttribute(names[n]);',
  'return el.getAttribute(svgGrowAxis(rule, el).attr) != null;',
  'if (ax.sign !== dir) base[ax.origin] = el.getAttribute(ax.origin);',
  "if (!element.style || element.style[css] !== '' || (css === 'transform' && element.getAttribute && element.getAttribute('transform'))) return;",
  "if (!element.style || element.style[css] !== '') return;",
  'base[ax.attr] = el.getAttribute(ax.attr);',
  'var v = el.hasAttribute(name) ? parseFloat(el.getAttribute(name)) : NaN;',
  "var style = el.hasAttribute('transform') ? null : el.getAttribute('style');",
  'var raw = el.getAttribute(name);',
  'var own = element.__noacgInline, now = own && element.style.cssText;',
  'var num = function (name) { var v = parseFloat(shape.getAttribute(name)); return isNaN(v) ? 0 : v; };',
  'var before = noacgInlineNoted.map(function (element) { return element.style.cssText; });',
  "var base = mode === 'grow' ? svgGrowBase(rule, node, dir) : node.getAttribute('transform');",
  "var base = mode === 'grow' ? node.getAttribute(svgGrowBaseAttr(rule, node)) : node.getAttribute('transform');",
  "var base = mode === 'grow' ? node.getAttribute(svgGrowAttr(rule)) : node.getAttribute('transform');",
  'try { return shape[name].baseVal.value; } catch (e) { var v = parseFloat(shape.getAttribute(name)); return isNaN(v) ? 0 : v; }',
  'svgGrowElBy(rule, f.el, f.el.getAttribute(svgGrowBaseAttr(rule, f.el)), step);',
  'svgGrowElBy(rule, el, el.getAttribute(svgGrowBaseAttr(rule, el)), grant / svgUserScale(el));',
  'return function (el) { var v = parseFloat(el.style[prop]); return isNaN(v) ? null : v; };',
  "note.cssText = all[i].getAttribute('style');",
  'memory[token] = { attr: attr, drawn: el.getAttribute(attr), box: box, state: { share: 1 }, squeezed: false };',
  "is.kept[name] = el.getAttribute('data-stage-' + name);",
  'if (rest.drawn === null) rest.drawn = parseFloat(el.getAttribute(attr)) || 0;',
  "if (rest.drawn === null) rest.drawn = el.getAttribute(attr) || '0';",
  'if (element.style.cssText === before[i]) return;',
  'if (el.hasAttribute(name)) first.setAttribute(name, el.getAttribute(name));',
  'for (var side in across) rows[r].style[side] = across[side];',
  'for (var key in rowsFitted[i].was) rowsFitted[i].el.style[key] = rowsFitted[i].was[key];',
  'for (var key in pins) was[key] = el.style[key];',
  'for (key in pins) el.style[key] = pins[key];',
  "else part.el.style[part.kind] = value + '%';",
  'el.noacgGaugeShape = { attr: attr, drawn: el.getAttribute(attr), box: drawn, state: { share: 1 }, squeezed: false };',
  'el.noacgGaugeShape = { attr: attr, drawn: el.getAttribute(attr), box: box, state: { share: 1 }, squeezed: false };',
  'all[i].__noacgInline = note.cssText;',
  "['fontSize', 'maxWidth', 'height', 'whiteSpace', 'overflowWrap', 'textAlign', 'display'].forEach(function (set) { lines[l].style[set] = ''; });",
  'STAGE_PINS.forEach(function (name) { is.set[name] = el.style[name]; });',
  "STAGE_PINS.forEach(function (name) { el.style[name] = is ? is.set[name] : ''; });",
  'var src = el.getAttribute(attr);',
];
const RUNTIME = new Set(RUNTIME_LINES);

/** Why a graphic's colors stay as written, or null when they can be named. */
export type PaintsHeld = 'not a drawing' | 'remembers a color' | 'looks at a color' | 'unsure' | 'no colors';

interface Painted {
  html: string;
  css: string;
  held: PaintsHeld | null;
}

/** A drawing that keeps or copies a color it has read: a ring's arcs, a readout that changes its ink to stay
 *  readable over a lit look, and credit rolls (phase 4). More than it must, on purpose. */
function remembersColour(js: string): boolean {
  if (js.includes('function stopCreditsRoll')) return true;
  if (!/\bNOACG_BEHAVIOUR\s*=/.test(js)) return false;
  const data = locateBehaviourData(js) && parseBehaviourData(js);
  if (!data) return true;
  const has = (kind: string) => data.paint.some((rule) => kind in rule);
  return has('ring') || (has('write') && has('look'));
}

function looksAtColour(js: string): boolean {
  const own = js.split('\n').filter((line) => !RUNTIME.has(line.trim())).join('\n');
  return SCRIPT_READS.some((re) => re.test(own));
}

function paint(t: { html: string; css: string; js: string }): Painted {
  const as = (held: PaintsHeld): Painted => ({ html: t.html, css: t.css, held });
  if (!t.js.includes(SVG_TEXT_FIT_MARKER)) return as('not a drawing');
  if (remembersColour(t.js)) return as('remembers a color');
  const found: Found = new Set();
  const rules: RuleRefs[] = [];
  const scripts: string[] = [];
  const nodes: Node[] = [];
  let html: string;
  let css: string;
  try {
    css = sheet(t.css, found, rules);
    html = markMasks(markup(t.html, found, rules, scripts, nodes), nodes, rules);
  } catch (e) {
    if (e instanceof Unsure) return as('unsure');
    throw e;
  }
  if (found.size === 0) return as('no colors');
  if (rules.some((r) => SELECTS_BY_COLOUR.test(r.selector)) || [t.js, ...scripts].some(looksAtColour)) return as('looks at a color');
  const names = [...found];
  const text = names.map((n) => `--paint-${n}: var(--ink-${n});`).join(' ');
  const drawn = html.includes(AS_DRAWN) ? `${DRAWN_RULE} { ${names.map((n) => `--paint-${n}: initial; --ink-${n}: initial;`).join(' ')} }\n` : '';
  return { html, css: `${css}\n${PAINTS_NOTE}\n${TEXT_RULE} { ${text} }\n${drawn}`, held: null };
}

/** The last graphics read: a page composes the same few again and again. */
const KEPT = 24;
const kept: { html: string; css: string; js: string; out: Painted }[] = [];

function painted(t: { html: string; css: string; js: string }): Painted {
  const at = kept.findIndex((k) => k.html === t.html && k.css === t.css && k.js === t.js);
  if (at >= 0) return kept[at].out;
  const out = paint(t);
  kept.unshift({ html: t.html, css: t.css, js: t.js, out });
  kept.length = Math.min(kept.length, KEPT);
  return out;
}

/** The graphic with its drawn colors named, or the very same object when it is one that isn't touched. */
export function namePaints<T extends { html: string; css: string; js: string }>(template: T): T {
  const out = painted(template);
  return out.held ? template : { ...template, html: out.html, css: out.css };
}

/** Why {@link namePaints} leaves a graphic alone, or null. */
export const paintsHeld = (template: { html: string; css: string; js: string }): PaintsHeld | null => painted(template).held;

/** Whether a graphic's colors have been named: its documents then take a color without an `update()`
 *  (assets/colourUpdate.ts). */
export const hasNamedPaints = (template: { css: string }): boolean => template.css.includes(PAINTS_NOTE);

