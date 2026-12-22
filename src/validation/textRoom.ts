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

export interface TextRoom {
  field: string;
  title: string;
  /** The longest text, in characters, shown whole and readable. `most` when nothing broke. */
  holds: number;
  most?: true;
  /** The first length tried that was lost, and what gave out there. */
  losesAt?: number;
  limit?: 'cut' | 'off screen' | 'too small' | 'on other text';
  /** What the design does with longer text, in the order it does it. */
  takes: ('wider' | 'more rows' | 'smaller')[];
  /** The type size drawn, and the smallest it was set at any length still held, in frame pixels. */
  drawnPx: number;
  smallestPx: number;
}

const MOST = 120;
const LENGTHS = [4, 8, 12, 16, 20, 24, 32, 40, 52, 66, 84, 102, MOST];
const MAX_FIELDS = 6;
/** Under this share of its drawn size, text that was set smaller no longer looks as designed: the
 *  share the imported artwork's own ladder reports at (templates/importedDesign/svg.ts). */
const LEAST_SHARE = 0.55;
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

interface Seen {
  px: number;
  rows: number;
  width: number;
  bad?: TextRoom['limit'];
}

type Ink = { left: number; right: number; top: number; bottom: number };

/** The painted lines of an element's own text. */
function inkOf(el: Element): DOMRect[] {
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  return [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
}

const around = (rects: DOMRect[]): Ink => ({
  left: Math.min(...rects.map((r) => r.left)),
  right: Math.max(...rects.map((r) => r.right)),
  top: Math.min(...rects.map((r) => r.top)),
  bottom: Math.max(...rects.map((r) => r.bottom)),
});

/** One field's text as it stands, or null where it is not drawn as text. */
function look(win: Window, field: string, others: string[], frame: { width: number; height: number }): Seen | null {
  const el = win.document.getElementById(field);
  if (!el) return null;
  const rects = inkOf(el);
  if (rects.length === 0) return null;
  const ink = around(rects);
  const cs = win.getComputedStyle(el);
  const matrix = el instanceof (win as unknown as typeof globalThis).SVGGraphicsElement ? el.getScreenCTM() : null;
  const own = el as HTMLElement;
  const scale = matrix ? Math.hypot(matrix.c, matrix.d) : own.offsetHeight ? own.getBoundingClientRect().height / own.offsetHeight : 1;
  const px = parseFloat(cs.fontSize) * scale;
  const rows = new Set(rects.map((r) => Math.round((r.top + r.bottom) / px))).size;
  const seen: Seen = { px, rows, width: ink.right - ink.left };
  // A line's box is taller than its letters, so height gets a slack that width does not need.
  const slack = px * 0.35;
  for (let n: Element | null = el; n && n !== win.document.body; n = n.parentElement) {
    const c = win.getComputedStyle(n);
    const box = n.getBoundingClientRect();
    const cutAcross = c.overflowX !== 'visible' && (ink.right > box.right + 2 || ink.left < box.left - 2);
    const cutDown = c.overflowY !== 'visible' && (ink.bottom > box.bottom + slack || ink.top < box.top - slack);
    if (cutAcross || cutDown) return { ...seen, bad: 'cut' };
  }
  if (ink.left < -1 || ink.top < -slack || ink.right > frame.width + 1 || ink.bottom > frame.height + slack) return { ...seen, bad: 'off screen' };
  for (const id of others) {
    const other = win.document.getElementById(id);
    if (!other || other.contains(el) || el.contains(other)) continue;
    for (const o of inkOf(other)) {
      const across = Math.min(ink.right, o.right) - Math.max(ink.left, o.left);
      const down = Math.min(ink.bottom, o.bottom) - Math.max(ink.top, o.top);
      if (across > 2 && down > Math.min(px, o.height) * 0.4) return { ...seen, bad: 'on other text' };
    }
  }
  return seen;
}

/**
 * Measure every ordinary text field of a template. Needs a laid-out document; returns nothing
 * without one. The caller has already decided the template may run.
 */
export async function measureTextRoom(template: SpxTemplate, floorPx: number): Promise<TextRoom[]> {
  if (typeof document === 'undefined') return [];
  const fields = template.fields.filter((f) => f.ftype === 'textfield').slice(0, MAX_FIELDS);
  if (fields.length === 0) return [];
  const { width, height } = template.resolution;
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:${height}px;border:0;visibility:visible;`;
  const loaded = new Promise<void>((resolve) => (iframe.onload = () => resolve()));
  iframe.srcdoc = composeDocument(template);
  document.body.appendChild(iframe);
  try {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    // A picture or font that never answers holds the load event, not the text.
    await Promise.race([loaded, wait(5000)]);
    const win = iframe.contentWindow as (Window & { play?: () => void; update?: (data: string) => void; gsap?: { globalTimeline?: { timeScale(n: number): void } }; noacgTextOverflow?: () => string[] }) | null;
    if (!win?.update || !win.play) return [];
    await Promise.race([win.document.fonts.ready, wait(1500)]);
    win.gsap?.globalTimeline?.timeScale(20);
    const base = benchValues(template, 'default');
    const show = async (data: Record<string, string>) => {
      win.update!(JSON.stringify(data));
      await wait(40);
    };
    await show(base);
    win.play();
    await wait(300);
    const ids = fields.map((f) => f.field);
    const out: TextRoom[] = [];
    const until = Date.now() + BUDGET_MS;
    for (const f of fields) {
      if (Date.now() > until) break;
      const others = ids.filter((id) => id !== f.field);
      const drawn = look(win, f.field, others, { width, height });
      // Not drawn as text, or a design that already stands on its own neighbour: nothing to climb.
      if (!drawn || drawn.bad) continue;
      const room: TextRoom = { field: f.field, title: f.title || f.field, holds: (f.value ?? '').length, takes: [], drawnPx: Math.round(drawn.px), smallestPx: Math.round(drawn.px) };
      let before = drawn;
      for (const length of LENGTHS.filter((n) => n > room.holds)) {
        const text = textOfLength(length, f.title ?? '', f.value ?? '');
        await show({ ...base, [f.field]: text });
        const now = look(win, f.field, others, { width, height });
        if (!now) break;
        const shrunk = now.px < drawn.px * 0.98;
        const small = shrunk && (now.px < Math.min(floorPx, drawn.px) || now.px < drawn.px * LEAST_SHARE);
        const lost = now.bad ?? (win.noacgTextOverflow?.().includes(f.field) ? 'cut' : small ? 'too small' : undefined);
        if (lost) {
          room.limit = lost;
          room.losesAt = text.length;
          break;
        }
        const took = (what: TextRoom['takes'][number]) => {
          if (!room.takes.includes(what)) room.takes.push(what);
        };
        if (now.width > before.width + 2 && now.rows === before.rows) took('wider');
        if (now.rows > before.rows) took('more rows');
        if (shrunk) took('smaller');
        room.smallestPx = Math.min(room.smallestPx, Math.round(now.px));
        room.holds = text.length;
        before = now;
      }
      if (!room.limit) room.most = true;
      out.push(room);
      await show(base);
    }
    return out;
  } finally {
    iframe.remove();
  }
}

const WHY: Record<NonNullable<TextRoom['limit']>, string> = {
  cut: 'is cut off',
  'off screen': 'runs off the screen',
  'too small': 'is set too small to read',
  'on other text': 'runs into other text',
};
const HOW: Record<TextRoom['takes'][number], string> = { wider: 'gets wider', 'more rows': 'takes more rows', smaller: 'gets smaller' };

/** The report line for a field: "Name: up to about 40 characters; gets wider, then takes more rows". */
export function textRoomLine(r: TextRoom): string {
  const how = r.takes.map((t) => HOW[t]).join(', then ') || 'stays as drawn';
  const size = r.smallestPx < r.drawnPx ? ` (${r.drawnPx} px down to ${r.smallestPx} px)` : ` (${r.drawnPx} px)`;
  return `${r.title}: ${r.most ? `${r.holds} characters or more` : `up to about ${r.holds} characters`}; longer text ${how}${size}${r.limit ? `; past that it ${WHY[r.limit]}` : ''}`;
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

/** The fields that lose text at a length they will really get. */
export function textRoomWarnings(template: SpxTemplate, rooms: TextRoom[]): ValidationIssue[] {
  return rooms.flatMap((r) => {
    const usual = usualLength(template, r.field);
    if (!r.limit || r.losesAt! > usual) return [];
    return [{
      rule: 'text-room',
      message: `"${r.title}" holds about ${r.holds} characters; longer text ${WHY[r.limit]}, and an operator may type about ${usual}. Give it more room, let it wrap, draw it larger, or say the limit in the field's title.`,
    }];
  });
}
