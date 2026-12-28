/**
 * HOW MUCH TEXT EACH FIELD TAKES, and what the design does as it gets longer: it widens, takes more
 * rows, sets the type smaller, or loses words. The bench's stress pass asks one long value of every
 * field at once and says whether the layout breaks; this asks each field by itself, at lengths that
 * climb, and says where.
 *
 * A panel of fixed width and one that follows its text are both good designs, so how the text is
 * taken is REPORTED, for whoever made the graphic to hold against what they meant. Only text that
 * is lost, or too small to read, at a length the field will really get is a warning.
 */
import type { SpxTemplate } from '../model/types';
import type { ValidationIssue } from './validateTemplate';
import { composeDocument } from '../preview/composeDocument';
import { benchValues } from './stressValues';
import { clipBoxFor } from './clipBox';
import { clipReaches, collectLeaves, dynamicsRoots, ellipsized, isExempt, isVisible, labelFor, numericLike, paintedAncestor } from './runtimeBench';

type Limit = 'cut' | 'shortened' | 'off screen' | 'past its panel' | 'too small' | 'on other text' | 'gone' | 'over its limit';

export interface TextRoom {
  field: string;
  title: string;
  /** Why the field was not measured; the rest then says nothing. */
  unmeasured?: string;
  /** The longest text, in characters, shown whole and readable. */
  holds: number;
  /** The first length tried that was lost, and what gave out there. Absent when nothing did. */
  losesAt?: number;
  limit?: Limit;
  /** What the design does with longer text, in the order it does it. */
  takes: ('wider panel' | 'wider' | 'more rows' | 'smaller')[];
  /** The type size drawn, and the smallest it was set at any length still held, in frame pixels. */
  drawnPx: number;
  smallestPx: number;
}

const LENGTHS = [4, 8, 12, 16, 20, 24, 32, 40, 52, 66, 84, 102, 120];
const MAX_FIELDS = 6;
/** Under this share of its drawn size, text that was set smaller no longer looks as designed: the
 *  share the imported artwork's own ladder reports at (templates/importedDesign/svg.ts). */
const LEAST_SHARE = 0.55;
/** How much of the animation passes in a millisecond of waiting. */
const PACE = 20 / 1000;
/** The steps, in seconds of the animation, that it moves in: a callback meets it where its author put it. */
const STEP_S = 0.1;
/** How long a line stands still on its way through a graphic that takes itself off air, to be at rest. */
const REST_S = 1;
/** How far into a graphic such a moment is looked for. */
const SEEK_S = 12;
/** Past this the fields measured so far are the answer: a slow graphic must not hold a validate. */
const BUDGET_MS = 12_000;

const NAMES = 'Aino Korhonen Lindqvist Eero Mäkinen Helmi Virtanen Saarinen Onni Laaksonen Sofia Heikkinen Väinö Rautio Elsa Niskanen Oliver Tuominen';
const WORDS = 'The harbour tunnel reopens on Monday after two years of repairs, and the first trains leave before sunrise with free tickets for everyone';

/** Ordinary words, `length` characters of them, in the case the field was drawn in. */
export function textOfLength(length: number, title: string, sample: string): string {
  const source = /\b(name|player|guest|speaker|presenter|host|team|club)\b/i.test(title) ? NAMES : WORDS;
  const text = source.slice(0, length).trimEnd();
  return sample && sample === sample.toUpperCase() && sample !== sample.toLowerCase() ? text.toUpperCase() : text;
}

/** The length a field will really get: its stress value's (a long real name for a name, twice the
 *  sample otherwise), never past 40 characters unless the sample itself is longer. */
function usualLength(template: SpxTemplate, field: string): number {
  const sample = (template.fields.find((f) => f.field === field)?.value ?? '').length;
  const stress = (benchValues(template, 'stress')[field] ?? '').length;
  // A tag, a code or a score is that short because the design says so.
  if (sample > 0 && sample <= 6 && stress <= sample * 2 + 1) return sample;
  return Math.min(stress, Math.max(sample, 40));
}

interface Seen {
  px: number;
  rows: number;
  width: number;
  /** The edges of its ink, on the frame. */
  at: number[];
  /** The width of the panel painted behind it, where there is one. */
  panel: number | null;
  bad?: Limit;
  /** The other lines it stands on. */
  on: string[];
}

/** The painted lines of an element's own text. */
function inkOf(el: Element): DOMRect[] {
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  return [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
}

interface Motion { paused(): boolean; pause(): void; resume(): void }
type Gsap = {
  globalTimeline?: { timeScale(n: number): void; getChildren?(nested: boolean, tweens: boolean, timelines: boolean): Motion[] };
  ticker?: { time: number; remove(callback: unknown): void };
  updateRoot?(time: number): void;
};

/**
 * The graphic's own clock, moved by hand. Left to run, it goes on while a length is measured, and a
 * card that leaves the air by itself is gone sooner or later depending on how busy the computer is.
 */
class Clock {
  private time: number | null = null;
  private held: Motion[] = [];
  constructor(private readonly gsap: Gsap | undefined) {
    if (gsap?.updateRoot && gsap.ticker && gsap.globalTimeline?.getChildren) {
      gsap.ticker.remove(gsap.updateRoot);
      this.time = gsap.ticker.time;
    } else gsap?.globalTimeline?.timeScale(PACE * 1000); // an older GSAP: it runs, only faster
  }
  get byHand(): boolean {
    return this.time !== null;
  }
  /** Moves the animation on. */
  advance(seconds: number): void {
    if (this.time === null) return;
    for (let left = seconds; left > 0.001; left -= STEP_S) this.gsap!.updateRoot!((this.time += Math.min(STEP_S, left)));
  }
  /** Everything under way stands still, a card's timer with it. What starts after this runs. */
  hold(): void {
    if (this.time === null) return;
    for (const one of this.gsap!.globalTimeline!.getChildren!(false, true, true)) {
      if (one.paused()) continue;
      one.pause();
      this.held.push(one);
    }
  }
  release(): void {
    for (const one of this.held.splice(0)) one.resume();
  }
}

/** How much an element's own lengths are scaled down its column: a rotation or skew leaves it. */
function scaleOf(el: Element, win: Window): number {
  const svg = el instanceof (win as unknown as typeof globalThis).SVGGraphicsElement ? el.getScreenCTM() : null;
  if (svg) return Math.hypot(svg.c, svg.d);
  let m = new DOMMatrix();
  for (let n: Element | null = el; n; n = n.parentElement) {
    const t = win.getComputedStyle(n).transform;
    if (t && t !== 'none') m = new DOMMatrix(t).multiply(m);
  }
  return Math.hypot(m.c, m.d);
}

/** One field's text as it stands, or null where the viewer sees none of it. */
function look(win: Window, field: string, moving: Element[], frame: { width: number; height: number }): Seen | null {
  const el = win.document.getElementById(field);
  if (!el || !isVisible(el, win)) return null;
  const rects = inkOf(el);
  if (rects.length === 0) return null;
  const cs = win.getComputedStyle(el);
  const px = parseFloat(cs.fontSize) * scaleOf(el, win);
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  // A tracked line's last letter carries its spacing as empty advance.
  const right = Math.max(...rects.map((r) => r.right)) - Math.max(0, parseFloat(cs.letterSpacing) || 0);
  const bottom = Math.max(...rects.map((r) => r.bottom));
  const ink = new DOMRect(left, top, right - left, bottom - top);
  const rows = new Set(rects.map((r) => Math.round((r.top + r.bottom) / px))).size;
  const surface = paintedAncestor(el, win);
  const panel = surface?.getBoundingClientRect() ?? null;
  const seen: Seen = { px, rows, width: ink.width, at: [left, top, right, bottom], panel: panel && panel.width, on: [] };
  // A line's box is taller than its letters, so height gets a slack that width does not need.
  const slack = px * 0.35;
  const across = (box: DOMRect) => ink.left < box.left - 2 || ink.right > box.right + 2;
  const down = (box: DOMRect) => ink.top < box.top - slack || ink.bottom > box.bottom + slack;
  for (let n: Element | null = el; n && n !== win.document.body; n = n.parentElement) {
    const c = win.getComputedStyle(n);
    const clip = clipBoxFor(n, c, ink);
    const box = n.getBoundingClientRect();
    const hides = ((c.overflowX !== 'visible' && across(box)) || (c.overflowY !== 'visible' && down(box))) && clipReaches(n, el, win);
    if (hides || (clip && (across(clip) || down(clip)))) return { ...seen, bad: ellipsized(el, n, win) ? 'shortened' : 'cut' };
  }
  if (ink.left < -1 || ink.right > frame.width + 1 || ink.top < -slack || ink.bottom > frame.height + slack) return { ...seen, bad: 'off screen' };
  for (const other of collectLeaves(win)) {
    if (other.contains(el) || el.contains(other) || isExempt(other, moving)) continue;
    // The same words twice are a glow or a wipe over its base line.
    if (other.textContent?.trim() === el.textContent?.trim()) continue;
    const boxes = inkOf(other);
    const hit = (boxes.length ? boxes : [other.getBoundingClientRect()]).some(
      (o) => Math.min(ink.right, o.right) - Math.max(ink.left, o.left) > 2 && Math.min(ink.bottom, o.bottom) - Math.max(ink.top, o.top) > Math.min(px, o.height) * 0.4,
    );
    if (hit) seen.on.push(labelFor(other));
  }
  return panel && (across(panel) || down(panel)) ? { ...seen, bad: 'past its panel' } : seen;
}

/**
 * Measure every ordinary text field of a template, each at the first step that shows it. Needs a
 * laid-out document; returns nothing without one. The caller has already decided the template may
 * run. `floorPx` is the type floor on a frame 1080 high.
 */
export async function measureTextRoom(template: SpxTemplate, floorPx: number): Promise<TextRoom[]> {
  if (typeof document === 'undefined') return [];
  const texts = template.fields.filter((f) => f.ftype === 'textfield');
  if (texts.length === 0) return [];
  const { width, height } = template.resolution;
  const floor = (floorPx * Math.min(width, height)) / 1080;
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:${height}px;border:0;visibility:visible;`;
  const loaded = new Promise<void>((resolve) => (iframe.onload = () => resolve()));
  iframe.srcdoc = composeDocument(template);
  document.body.appendChild(iframe);
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  try {
    // A picture or font that never answers holds the load event, not the text.
    await Promise.race([loaded, wait(5000)]);
    const win = iframe.contentWindow as (Window & { play?: () => void; next?: () => void; update?: (data: string) => void; gsap?: Gsap; noacgTextOverflow?: () => string[]; SVG_FIT_SMALLEST?: number; NOACG_LAYOUT?: { lines?: { el: string; max?: number }[] } }) | null;
    if (!win?.update || !win.play) return [];
    await Promise.race([win.document.fonts.ready, wait(1500)]);
    const clock = new Clock(win.gsap);
    /** Waits, and moves the animation on by what passes in that time. */
    const pass = async (ms: number) => {
      await wait(ms);
      clock.advance(ms * PACE);
    };
    const moving = dynamicsRoots(template, win);
    const steps = Math.max(1, parseInt(template.settings?.steps ?? '', 10) || 1);
    const until = Date.now() + BUDGET_MS;
    const see = (field: string) => look(win, field, moving, { width, height });
    /** Everything on the way to its place arrives: CSS motion at once, a GSAP tween as it runs. */
    const settle = async (field: string) => {
      const at = () => {
        const r = win.document.getElementById(field)?.getBoundingClientRect();
        return r ? `${r.left} ${r.top} ${r.width} ${r.height}` : '';
      };
      await pass(40);
      for (let was = '', i = 0; i < 8; i++) {
        for (const a of win.document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
        const now = at();
        if (now === was) return;
        was = now;
        await pass(20);
      }
    };
    // A field with no text of its own is held against a short one.
    const base = benchValues(template, 'default');
    for (const f of texts) if (!f.value) base[f.field] = textOfLength(LENGTHS[0], f.title ?? '', '');
    const send = (data: Record<string, string>) => win.update!(JSON.stringify(data));
    /** Send a value, and let only what it starts move. */
    const show = async (data: Record<string, string>, field: string) => {
      clock.hold();
      send(data);
      await settle(field);
    };
    const enter = async (step: number, field: string) => {
      clock.release();
      win.play!();
      await pass(300);
      for (let i = 0; i < step && Date.now() < until; i++) {
        win.next?.();
        await pass(80);
      }
      await settle(field);
      if (!see(field)) await rest(step, field);
    };
    /** Take it once more, up to the first moment the line stands still: by the end of `enter` a card
     *  that leaves the air by itself is gone, and a notice shows its other language. */
    const rest = async (step: number, field: string) => {
      if (!clock.byHand) return;
      clock.release();
      win.play!();
      for (let i = 0; i < step && Date.now() < until; i++) {
        await pass(80);
        win.next?.();
      }
      let was: Seen | null = null;
      for (let still = 0, i = 0; still < REST_S && i < SEEK_S / STEP_S; i++) {
        clock.advance(STEP_S);
        const now = see(field);
        still = now && was && now.at.every((edge, n) => Math.abs(edge - was!.at[n]) < 0.5) ? still + STEP_S : 0;
        was = now;
      }
    };

    const measure = async (f: (typeof texts)[number], step: number, drawn: Seen): Promise<TextRoom> => {
      const title = f.title || f.field;
      const room: TextRoom = { field: f.field, title, holds: base[f.field].length, takes: [], drawnPx: Math.round(drawn.px), smallestPx: Math.round(drawn.px) };
      // A line drawn overhanging its panel is a look, so the panel is no limit for it.
      const overhangs = drawn.bad === 'past its panel';
      if (drawn.bad && !overhangs) return { ...room, unmeasured: `its own text already ${WHY[drawn.bad]}` };
      const read = (now: Seen | null, length: number): Limit | undefined => {
        if (!now) return 'gone';
        if (now.bad && !(overhangs && now.bad === 'past its panel')) return now.bad;
        const shrunk = now.px < drawn.px * 0.98;
        const max = win.NOACG_LAYOUT?.lines?.find((l) => l.el === f.field)?.max;
        const small = shrunk && (now.px < Math.min(floor, drawn.px) || now.px < drawn.px * LEAST_SHARE);
        // An imported drawing reports small type and a value over the author's own limit as well as
        // text that did not fit, so those are named first.
        if (win.noacgTextOverflow?.().includes(f.field)) {
          if (small || (shrunk && now.px < (win.SVG_FIT_SMALLEST ?? 0))) return 'too small';
          return max && length > max ? 'over its limit' : 'cut';
        }
        if (now.on.some((o) => !drawn.on.includes(o))) return 'on other text';
        return small ? 'too small' : undefined;
      };
      let before = drawn;
      const lengths = [...new Set([...LENGTHS, usualLength(template, f.field)])].sort((a, b) => a - b);
      for (const length of lengths.filter((n) => n > room.holds)) {
        if (Date.now() > until) break;
        const text = textOfLength(length, f.title ?? '', f.value ?? '');
        const data = { ...base, [f.field]: text };
        await show(data, f.field);
        let now = see(f.field);
        let lost = read(now, text.length);
        if (lost) {
          // Asked again from a fresh Take: the graphic may have left the air by itself.
          await enter(step, f.field);
          await show(data, f.field);
          now = see(f.field);
          lost = read(now, text.length);
        }
        if (!now || lost) return { ...room, limit: lost, losesAt: text.length };
        const took = (what: TextRoom['takes'][number]) => {
          if (!room.takes.includes(what)) room.takes.push(what);
        };
        if (now.panel && before.panel && now.panel > before.panel + 2) took('wider panel');
        else if (now.width > before.width + 2 && now.rows === before.rows) took('wider');
        if (now.rows > before.rows) took('more rows');
        if (now.px < drawn.px * 0.98) took('smaller');
        room.smallestPx = Math.min(room.smallestPx, Math.round(now.px));
        room.holds = text.length;
        before = now;
      }
      return room;
    };

    const out = new Map<string, TextRoom>();
    const skip = (f: (typeof texts)[number], unmeasured: string) =>
      out.set(f.field, { field: f.field, title: f.title || f.field, unmeasured, holds: 0, takes: [], drawnPx: 0, smallestPx: 0 });
    let left = texts.filter((f) => {
      const el = win.document.getElementById(f.field);
      if (el && isExempt(el, moving)) skip(f, 'it moves by design');
      else if (numericLike(f.value ?? '')) skip(f, 'a figure or a time keeps its length');
      return !out.has(f.field);
    });
    for (const f of left.slice(MAX_FIELDS)) skip(f, `only the first ${MAX_FIELDS} text fields are`);
    left = left.slice(0, MAX_FIELDS);
    send(base);
    for (let step = 0; step < steps && left.length > 0 && Date.now() < until; step++) {
      await enter(step, left[0].field);
      for (const f of left) {
        if (Date.now() > until) break;
        if (!see(f.field)) await rest(step, f.field);
        const drawn = see(f.field);
        // Behind its mask is where a line waits for the step that brings it in.
        const waits = !drawn || (drawn.bad && drawn.bad !== 'past its panel' && step < steps - 1);
        if (waits) continue;
        try {
          out.set(f.field, await measure(f, step, drawn));
        } catch {
          skip(f, 'the graphic does not take ordinary words in it');
        }
        await show(base, f.field);
      }
      left = left.filter((f) => !out.has(f.field));
    }
    for (const f of left) skip(f, Date.now() > until ? 'the graphic took too long' : 'it is not shown as text');
    return texts.map((f) => out.get(f.field)!);
  } finally {
    iframe.remove();
  }
}

const WHY: Record<Limit, string> = {
  cut: 'is cut off',
  shortened: 'is shortened with an ellipsis',
  'off screen': 'runs off the screen',
  'past its panel': 'runs past its panel',
  'too small': 'is set too small to read',
  'on other text': 'runs into other content',
  gone: 'is not shown',
  'over its limit': 'goes over its character limit',
};
const HOW: Record<TextRoom['takes'][number], string> = { 'wider panel': 'widens the panel', wider: 'takes more of its line', 'more rows': 'takes more rows', smaller: 'gets smaller' };

/** The report line for a field: "Name: up to about 40 characters; longer text takes more of its line; past that
 *  it is cut off". A field that lost nothing says that 120 was only the longest tried: "longer text
 *  takes more rows" there read as a promise about text nobody had measured. */
export function textRoomLine(r: TextRoom): string {
  if (r.unmeasured) return `${r.title}: not measured, ${r.unmeasured}`;
  const how = r.takes.map((t) => HOW[t]).join(', then ') || 'stays as drawn';
  const size = r.smallestPx < r.drawnPx ? ` (${r.drawnPx} px down to ${r.smallestPx} px)` : ` (${r.drawnPx} px)`;
  if (!r.limit) return `${r.title}: at least ${r.holds} characters, the longest measured; on the way there it ${how}${size}`;
  return `${r.title}: up to about ${r.holds} characters; longer text ${how}${size}; past that it ${WHY[r.limit]}`;
}

/** The fields that lose text at a length they will really get. An ellipsis is a cut the design
 *  chose and shows, so it is only reported. */
export function textRoomWarnings(template: SpxTemplate, rooms: TextRoom[]): ValidationIssue[] {
  return rooms.flatMap((r) => {
    const usual = usualLength(template, r.field);
    if (!r.limit || r.limit === 'shortened' || r.losesAt! > usual) return [];
    return [{
      rule: 'text-room',
      message: `"${r.title}" holds about ${r.holds} characters; longer text ${WHY[r.limit]}, and an operator may type about ${usual}. Give it more room, let it wrap, draw it larger, or say the limit in the field's title.`,
    }];
  });
}
