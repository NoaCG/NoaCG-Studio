// WHAT KIND OF GRAPHIC THIS IS, READ FROM WHAT IT SAYS AND HOW IT IS LAID OUT.
//
// The drop reads a type from the LAYER NAMES (templates/behaviours/naming.ts), which is exact where
// a designer named them and silent everywhere else: a scoreboard whose layers are called "Text 1"
// to "Text 4" opened as an ordinary lower third. This reads the drawing instead - two figures
// each beside a name are a score, a question over equal boxes is a quiz - and hands back the
// same binding the names would have, so the pickers open filled.
//
// NAMES WIN. It is asked only where they proposed nothing complete, and once per artwork: whatever
// the author says afterwards stands.
//
// SURE, OR AN OFFER. Only a drawing that can hardly be anything else is `sure` and applied; the
// rest are offered by name, one press each. A wrong type puts wrong buttons on the operator's
// page, which costs more than one question.
//
// Pure over measured layers, no DOM and no model call; `readStageType` (stageMeasure.ts) measures.

import type { SvgBehaviourDraft } from './draft';
import type { FillBox } from './fieldAutoMap';

export interface ReadText {
  id: string;
  text: string;
  /** The painted type size, in the same units as the boxes. */
  size: number;
  box: FillBox;
}

export interface ReadShape {
  id: string;
  box: FillBox;
}

export interface TypeReading {
  /** The recipe's id (templates/behaviours/registry.ts). */
  recipe: string;
  /** Hardly anything else: applied. Otherwise offered. */
  sure: boolean;
  behaviour: SvgBehaviourDraft;
}

const w = (b: FillBox) => b.right - b.left;
const h = (b: FillBox) => b.bottom - b.top;
const cx = (b: FillBox) => (b.left + b.right) / 2;
const cy = (b: FillBox) => (b.top + b.bottom) / 2;
const close = (a: number, b: number, share: number) => Math.abs(a - b) <= Math.max(a, b) * share;
/** Two lines on one row: their heights overlap by more than half of the smaller. */
const sameRow = (a: FillBox, b: FillBox) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(h(a), h(b)) * 0.5;

const isQuestion = (t: ReadText) => /[?？؟]["”»)\s]*$/u.test(t.text);
const isPercent = (t: ReadText) => /^\d{1,3}(?:[.,]\d+)?\s*%$/.test(t.text);
// A leading zero is a list's numeral ("01"), never a score.
const isFigure = (t: ReadText) => /^(?:0|[1-9]\d{0,2})$/.test(t.text);
const isWords = (t: ReadText) => /\p{L}{2}/u.test(t.text);

/** The mapping step's dropdown value for a reading: the draft kinds carry their own names there. */
export const typeChoice = (b: SvgBehaviourDraft): string => (b.kind === 'recipe' ? b.recipe : b.kind);

/** The layers grouped by painted size, the largest first. */
function bySize<T extends ReadText>(layers: T[], share = 0.08): T[][] {
  const groups: T[][] = [];
  for (const l of [...layers].sort((a, b) => b.size - a.size)) {
    const g = groups.find((other) => close(other[0].size, l.size, share));
    if (g) g.push(l);
    else groups.push([l]);
  }
  return groups;
}

/** Rows top to bottom, each left to right: the order a reader takes a board in. */
function readingOrder<T extends { box: FillBox }>(layers: T[]): T[] {
  const rows: T[][] = [];
  for (const l of [...layers].sort((a, b) => a.box.top - b.box.top)) {
    const row = rows.find((r) => sameRow(r[0].box, l.box));
    if (row) row.push(l);
    else rows.push([l]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.box.left - b.box.left));
}

const holds = (plate: FillBox, line: FillBox) =>
  plate.left <= line.left && plate.right >= line.right && plate.top <= cy(line) && plate.bottom >= cy(line);

/** The smallest shape drawn under a line. */
const plateOf = (line: ReadText, shapes: ReadShape[]) =>
  shapes.filter((s) => holds(s.box, line.box)).sort((a, b) => w(a.box) * h(a.box) - w(b.box) * h(b.box))[0];

function readVote(texts: ReadText[], shapes: ReadShape[]): TypeReading | null {
  const question = texts.find(isQuestion);
  const shares = texts.filter(isPercent);
  // A board may draw its shares as bare figures, which a question over them still explains.
  const figures = readingOrder(shares.length > 0 || !question ? shares : texts.filter(isFigure));
  if (figures.length < 2 || figures.length > 8) return null;
  const words = texts.filter((t) => isWords(t) && !isQuestion(t));
  const rows = figures.map((value) => {
    // Paired in order along the row, never by distance: a share at the end of its box sits nearer
    // the next option's words than its own.
    const labels = words.filter((t) => sameRow(t.box, value.box)).sort((a, b) => cx(a.box) - cx(b.box));
    const beside = figures.filter((f) => sameRow(f.box, value.box));
    const label = labels.length === beside.length ? labels[beside.indexOf(value)] : undefined;
    return { label: label?.id ?? '', value: value.id, bar: '', winner: '' };
  });
  if (rows.some((r) => !r.label)) return null;
  return {
    recipe: 'vote',
    // Shares with no question over them may be a chart, and bare figures anything.
    sure: !!question && shares.length > 0 && shapes.length > 0,
    behaviour: { kind: 'poll', question: question?.id ?? '', rows, total: '', badge: '' },
  };
}

function readQuiz(texts: ReadText[], shapes: ReadShape[]): TypeReading | null {
  const questions = texts.filter(isQuestion);
  if (questions.length !== 1) return null;
  const question = questions[0];
  // A year is an answer as good as a word; shorter figures are counts or prices.
  const below = texts.filter(
    (t) => t !== question && (isWords(t) || /^\d{4}$/.test(t.text)) && cy(t.box) > cy(question.box) && t.size <= question.size * 1.2,
  );
  const answers = bySize(below)
    .filter((g) => g.length >= 2 && g.length <= 8)
    .sort((a, b) => b.length - a.length)[0];
  if (!answers) return null;
  const ordered = readingOrder(answers);
  const plates = ordered.map((a) => plateOf(a, shapes));
  // Every answer on a box of its own, the boxes one size, and no such box holding a line that is
  // no answer here: that is a board of choices, all of them found.
  const alike = (s: ReadShape) => close(w(s.box), w(plates[0]!.box), 0.1) && close(h(s.box), h(plates[0]!.box), 0.1);
  const boxed =
    plates.every((p) => !!p && !holds(p.box, question.box)) &&
    new Set(plates.map((p) => p!.id)).size === plates.length &&
    plates.every((p) => alike(p!)) &&
    !shapes.some((s) => alike(s) && texts.some((t) => holds(s.box, t.box)) && !ordered.some((a) => holds(s.box, a.box)));
  return {
    recipe: 'quiz',
    // Figures among the choices are counts or prices, so it may be a vote.
    sure: boxed && ordered.length <= 6 && !texts.some(isFigure),
    behaviour: {
      kind: 'quiz',
      question: question.id,
      answers: ordered.map((a) => a.id),
      rows: ordered.map(() => ({ selected: '', correct: '', wrong: '' })),
      locked: '',
    },
  };
}

function readScore(texts: ReadText[], shapes: ReadShape[]): TypeReading | null {
  if (texts.some(isQuestion) || texts.some(isPercent)) return null;
  const words = bySize(texts.filter(isWords));
  for (const group of bySize(texts.filter(isFigure))) {
    if (group.length < 2 || group.length > 8) continue;
    const figures = readingOrder(group);
    const inRow = figures.every((f) => sameRow(f.box, figures[0].box));
    const inColumn = figures.every((f) => Math.abs(cx(f.box) - cx(figures[0].box)) <= Math.max(w(f.box), w(figures[0].box)));
    if (!inRow && !inColumn) continue;
    // One name per figure, the names one size: beside it, straight above or below it, or on the
    // same box where each side has a box of its own. Paired in order along the board, never by
    // distance: a figure often sits nearer the other side's name.
    const along = (b: FillBox) => (inRow ? cx(b) : cy(b));
    const own = figures.map((f) => plateOf(f, shapes)?.id);
    const sides = own.every(Boolean) && new Set(own).size === own.length;
    const together = (n: ReadText, f: ReadText) => sides && plateOf(n, shapes)?.id === plateOf(f, shapes)?.id;
    for (const group of words) {
      const names = group
        .filter((n) => figures.some((f) => sameRow(n.box, f.box) || (n.box.left < f.box.right && n.box.right > f.box.left) || together(n, f)))
        .sort((x, y) => along(x.box) - along(y.box));
      if (names.length !== figures.length) continue;
      const rows = [...figures].sort((x, y) => along(x.box) - along(y.box)).map((f, i) => ({ f, name: names[i] }));
      const before = (r: (typeof rows)[number]) => cx(r.f.box) < cx(r.name.box);
      // 1, 2, 3 ahead of the lines they count is a numbered list.
      if (rows.every((r, i) => Number(r.f.text) === i + 1) && (rows.length > 2 || rows.every(before))) continue;
      const [one, two] = rows;
      return {
        recipe: 'score',
        // Two sides facing each other, or a box a side, are a match. The same two pairs in one
        // direction may be shirt numbers, dates or prices, and three or more a table or a chart.
        sure: rows.length === 2 && inRow && (sides || before(one) !== before(two)),
        behaviour: { kind: 'score', rows: rows.map((r) => ({ name: r.name.id, score: r.f.id, flash: '' })), final: '' },
      };
    }
  }
  return null;
}

/** Roles and names set in two styles down a column, most of the names a person's. */
function readCredits(texts: ReadText[], frame: { width: number; height: number }): TypeReading | null {
  if (texts.length < 5 || texts.some((t) => isQuestion(t) || !isWords(t))) return null;
  const people = texts.filter((t) => /^\p{Lu}[\p{L}.'’-]+(?:\s\p{Lu}[\p{L}.'’-]*)+$/u.test(t.text));
  const others = texts.length - people.length;
  const top = Math.min(...texts.map((t) => t.box.top));
  const bottom = Math.max(...texts.map((t) => t.box.bottom));
  if (people.length < 3 || others < 2 || bottom - top < frame.height * 0.4) return null;
  return { recipe: 'credits', sure: false, behaviour: { kind: 'recipe', recipe: 'credits', layers: {}, options: {} } };
}

/** One line on a shallow band the width of the frame, and little else: a board may have such a
 *  band as its heading. */
function readCrawl(texts: ReadText[], shapes: ReadShape[], frame: { width: number; height: number }): TypeReading | null {
  const band = shapes.find((s) => w(s.box) >= frame.width * 0.9 && h(s.box) <= frame.height * 0.16);
  if (!band || texts.length > 4) return null;
  const words = texts.filter((t) => isWords(t) && holds(band.box, { ...t.box, left: cx(t.box), right: cx(t.box) }));
  const line = [...words].sort((a, b) => w(b.box) - w(a.box))[0];
  if (!line) return null;
  return { recipe: 'crawl', sure: false, behaviour: { kind: 'recipe', recipe: 'crawl', layers: { crawl: line.id }, options: {} } };
}

/** What the drawing reads as, a `sure` reading first. `frame` is the
 *  artboard, in the boxes' own units. */
export function readGraphicType(
  texts: ReadText[],
  shapes: ReadShape[],
  frame: { width: number; height: number },
): TypeReading[] {
  // The frame's own background says nothing about what is on it.
  const drawn = shapes.filter((s) => w(s.box) < frame.width * 0.98 || h(s.box) < frame.height * 0.9);
  const found = [
    readVote(texts, drawn),
    readQuiz(texts, drawn),
    readScore(texts, drawn),
    readCredits(texts, frame),
    readCrawl(texts, drawn, frame),
  ].filter((r): r is TypeReading => !!r);
  return [...found.filter((r) => r.sure).slice(0, 1), ...found.filter((r) => !r.sure)];
}

/**
 * A binding the layer names left incomplete, its empty boxes filled from a reading of the same type.
 * Null where the two disagree on any box: the names are never overruled, and which of the two is
 * right is the author's to say.
 */
export function fillFromReading(named: SvgBehaviourDraft, read: SvgBehaviourDraft): SvgBehaviourDraft | null {
  let agree = true;
  const merge = (a: unknown, b: unknown): unknown => {
    if (a === undefined || a === '') return b;
    if (b === undefined || b === '') return a;
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) agree = false;
      return a.map((v, i) => merge(v, b[i]));
    }
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      return Object.fromEntries(Object.keys({ ...b, ...a }).map((k) => [k, merge((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])]));
    }
    if (a !== b) agree = false;
    return a;
  };
  const filled = merge(named, read) as SvgBehaviourDraft;
  return agree ? filled : null;
}
