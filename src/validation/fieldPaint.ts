// Does a declared field reach the SCREEN?
//
// One definition, two consumers: `structuralIntentCheck` asks it of a routed harness result,
// and `runtimeBench` asks it of a NoaCG Lite generation (opt-in - see `fieldPaints`). It lived
// inside the first of those until 2026-08-08, when a Lite round produced a frame whose second
// field painted nothing at all: the panel reserved its space, `update()` with fresh data
// changed nothing, every rule code stayed silent, and the check that answers exactly this
// question could not run on that path (Lite never runs the intent stage, and the structural
// check needs an intent). Copying it would have been the second definition of a question that
// must have one answer, so it moved here instead.
//
// Browser-only: it drives a template running in a same-origin iframe and re-reads the frame.

import { parseAnimData } from '../blocks/animData';
import { detectPrefix } from '../model/structure';
import type { SpxTemplate } from '../model/types';
import { DATA_SOURCE_CLASS } from '../templates/shared/base';

/** The field types whose value becomes VISIBLE TEXT, so driving them can be observed on the
 *  screen. A `filelist` points at a picture that does not exist here, and a colour or a
 *  checkbox moves a style rather than a string - none of the three can be measured this way,
 *  so none is reported. Honest silence beats a finding the method cannot support. */
export const TEXT_FTYPES = new Set(['textfield', 'textarea', 'number', 'hidden']);

/**
 * A value the author declared input-only: one the runtime COMPUTES with or READS BACK, never
 * echoes. Two shapes qualify, and neither is "the element is hidden" on its own.
 *
 * A `hidden` FIELD carrying the class is the OGraf reported-field shape, and R4 states it in as
 * many words: *"A reported field is hidden and input-only, never a drawn element"*
 * (docs/OGRAF_STATE_IN_FIELDS.md §5). It exists so a data-only controller can reach a behaviour it
 * has no event channel for - the graphic's own `update()` reads it back and acts - so asking "is
 * this string on screen" of it is asking the wrong question of a field the contract requires to be
 * off screen. The proof case's votes board carries exactly one (`Shown`, written `votes`/`revealed`
 * by a host with no buttons), and every graphic the `noacg-graphic` skill teaches carries such a
 * holder, so the warning was the common case on the very shape the platform tells agents to
 * author. SPX also hides `hidden` from the operator's form (src/control/controlModel.ts), so the
 * type is already the author saying "this is not display copy".
 *
 * The NUMBER half, and why the exemption stayed narrow for the year before it:
 *
 * `class="noacg-data-source"` on the field's own element is the root `AGENTS.md` contract for a
 * holder SPX writes and a runtime reads without ever drawing it. On its own that says nothing
 * about whether the VALUE reaches the screen - a quiz board's audience percentages sit in exactly
 * such a holder and are painted verbatim as row chips - so the declaration alone must not silence
 * this check. Paired with `ftype: 'number'` it does say it, and the catalog agrees without an
 * exception: all 72 numeric holders it ships are a duration, a speed, a percentage, a 1-based
 * index or a goal ("Countdown (minutes)" x15, "Scroll speed (%)" x6, "Spotlit player"
 * x4). A runtime turns those into a DIFFERENT string, so the sentinel can never appear - `900001`
 * minutes paints "15000:00:58" - and no value of the field would make it appear either.
 *
 * That is the fault the 2026-09-06 Pro Harness round hit from the other side: every countdown it
 * generated was refused on `bench-field-unpainted` for markup the root contract prescribes
 * verbatim, and all 6 shipped `game-timer` designs plus 7 of the 12 `end-credits` designs fail the
 * same way (docs/AI_ATTEMPTS.md, the sixth fault). A numeric holder is not measurable by "is this
 * string on screen", and honest silence beats a finding the method cannot support - the same
 * reason `filelist`, `color` and `checkbox` are absent from TEXT_FTYPES above.
 *
 * It is asked at REPORT time, so a holder whose value IS painted still has to prove it: the quiz's
 * percentages pass on the sentinel exactly as before, and hiding the chips still raises the
 * finding. And the CLASS is what clears it in both shapes - a plain hidden field with no
 * declaration is an ordinary invisible field, which is the defect this whole check exists for.
 *
 * The THIRD shape is the text holder a countdown reads its start time from (shared/clock.ts
 * `clockTargetSeconds`, found by `startTimeField` below), for the numeric one's
 * reason. "19:30" is painted as the hours, minutes and seconds left until then, and the catalog default is EMPTY ("count the duration instead"), so no value of
 * it is ever on screen. It is a text field only because a time is not a number. All six
 * starting-soon designs with a start time were told it "reaches no pixels" (#929).
 *
 * A clock written by hand has the same holder without the catalog's function: "Ends at (HH:MM)"
 * is the shape the timer recipe teaches, and all three countdowns made from it were told the field
 * does nothing. It counts when the title or the default says it is a time AND the code names the
 * field; a time holder nothing reads is still reported.
 *
 * The FOURTH is the text holder that says whose row is lit on a standings board or a timing tower
 * (competition/results/shared.ts `litRow`): a name or a row number, read to find the row and never
 * drawn. It was a number until #4753, and quiet as one.
 */
function declaredInputOnly(doc: Document, js: string, startTime: string | null, field: SpxTemplate['fields'][number]): boolean {
  if (!doc.getElementById(field.field)?.classList.contains(DATA_SOURCE_CLASS)) return false;
  if (field.ftype === 'number' || field.ftype === 'hidden' || field.field === startTime || field.field === litRowField(js)) return true;
  // Comments do not read a field: every scaffold's own names "f1" in one.
  const code = js.replace(/^\s*\/\/.*$/gm, '');
  return (TIME_TITLE.test(field.title ?? '') || TIME_VALUE.test(String(field.value ?? ''))) && new RegExp(`['"#]${field.field}['"]`).test(code);
}

/** A time as an operator types it: `7:05`, `19.30`, `1:30:00`. */
const TIME_VALUE = /^\s*\d{1,2}([:.][0-5]\d){1,2}\s*$/;
/** A title that spells the time's format: `HH:MM`, `TT:MM`, `mm:ss`. */
const TIME_TITLE = /\b(hh?|tt?|mm?)[:.](mm|ss)\b/i;

/**
 * The start-time field a countdown reads (shared/clock.ts `clockTargetSeconds`), from the code it
 * emits. The same reading as src/control/liveDock.ts `startTimeField`, which validation may not
 * import (.dependency-cruiser.cjs); a change to what clock.ts emits changes both.
 */
function startTimeField(js: string): string | null {
  return /function clockTargetSeconds\(\)\s*\{\s*var text = clockFieldText\('([A-Za-z0-9_-]+)'\)/.exec(js)?.[1] ?? null;
}

/** The field that says whose row is lit, from the code the standings and timing towers emit. */
function litRowField(js: string): string | null {
  return /function litRow\(\) \{[\s\S]*?getElementById\('(f\d+)'\)/.exec(js)?.[1] ?? null;
}

/** A cell a runtime reads as a figure: one `parseFloat` takes ("42", "-3.5", "12 %", "1,234"). */
const NUMERIC_CELL = /^[-+]?(\d|\.\d)/;

/** The number such a cell gets instead: eight digits starting with 7, unique per field, line and
 *  cell, so it is never part of another field's (a number field's is 9000NN). */
const numericCell = (i: number, li: number, ci: number): string =>
  `7${String(i % 100).padStart(2, '0')}${String(li % 1000).padStart(3, '0')}${String(ci % 100).padStart(2, '0')}`;

/** A value that will be ACCEPTED for the field's type and is unmistakable on screen. */
export function sentinelFor(field: SpxTemplate['fields'][number], i: number): string {
  const tag = `ZQ${i}X`;
  if (field.ftype === 'number') return String(900000 + i);
  const value = String(field.value ?? '');
  // A multi-line source (a rows/lines field) keeps its line and column COUNT, so the runtime
  // rebuilds the same shape and every cell carries its own sentinel.
  //
  // A cell whose default is a NUMBER gets a number of its own: an infographic skips a
  // "Label | value" row whose value does not parse (infographics/dataRuntimes.ts), so a tag in
  // every cell drew no row at all and its labels never showed (#929).
  if (value.includes('\n') || value.includes('|')) {
    return value
      .split('\n')
      .map((line, li) =>
        line
          .split('|')
          .map((cell, ci) => (NUMERIC_CELL.test(cell.trim()) ? numericCell(i, li, ci) : `${tag}_${li}_${ci}`))
          .join(' | '),
      )
      .join('\n');
  }
  return tag;
}

/**
 * The value a MATCH CLOCK's field is driven with: a time, because that is what the clock reads.
 *
 * The scoreboard's clock element IS its field - `id="fN"` on the design's `.<prefix>-clock`
 * (shared/matchClock.ts) - so an operator can correct a drifting clock by typing into it. The
 * runtime parses what arrives and repaints the element in its own minutes:seconds, so a tag
 * like `ZQ5X` parses as 0:00 and never reaches the screen. Every board with a clock was told
 * its clock "reaches no pixels": the eleven catalog match boards measured on 2026-10-10, and the
 * hockey scorebug an agent built in docs/research/plugin-graphics-quality-2026-10-02 (brief 2).
 *
 * Silencing the field would have been the blanket answer. A time the clock can parse comes back
 * verbatim instead (unpadded minutes, two-digit seconds - `formatMatchClock`), so driving one
 * keeps this a measurement: a design that draws its clock nowhere still fails it. The minutes
 * stay under an hour, where the clock never switches format, and differ per field index.
 */
export function clockSentinelFor(i: number): string {
  return `${41 + (i % 18)}:${String(13 + (i % 46)).padStart(2, '0')}`;
}

/** Whether this field is driven with a time: its default is one (a debate clock's correction field
 *  parses what is typed, like the match clock), or its element is the design's match clock (the
 *  `.<prefix>-clock` it drives). */
function isClockField(doc: Document, field: SpxTemplate['fields'][number], prefix: string | null): boolean {
  if (/^\s*\d{1,2}:[0-5]\d\s*$/.test(String(field.value ?? ''))) return true;
  return !!prefix && !!doc.getElementById(field.field)?.classList.contains(`${prefix}-clock`);
}

/**
 * Whether the painted text carries the sentinel.
 *
 * One cell is enough for a list: the field reached the screen, and how many rows the runtime
 * chose to draw is a different question. A figure is looked for as a whole number with its
 * thousands grouping taken out, because a counter paints 900005 as "900,005" (#929).
 */
function shows(sentinel: string, painted: string): boolean {
  const parts = sentinel.split(/[\s|\n]+/).filter(Boolean);
  const figure = /^\d+$/;
  if (parts.some((part) => !figure.test(part) && painted.includes(part))) return true;
  // Grouping marks only - never a plain space, which is what visibleText puts between elements,
  // so "900" in one chip and "004" in the next never read as 900004.
  const figures = figuresOf(painted);
  return parts.some((part) => figure.test(part) && figures.has(part));
}

/**
 * Every string the frame can show, skipping only what is `display: none` or
 * `visibility: hidden`.
 *
 * OPACITY is deliberately not consulted. A region the state machine reveals in a later step is
 * transparent during the entrance and is perfectly reachable - the bracket's champion is
 * exactly that, and treating it as unreachable was this check's first false positive. The
 * defect being hunted has a different signature: the value exists NOWHERE but the hidden
 * holder, or nowhere at all. An element left at opacity 0 forever is a real fault, but it is
 * the entrance's, and `stripHidingDeclarations` and the runtime bench already own it.
 *
 * `within` keeps only the text inside that element (still skipping what is hidden around it).
 */
export function visibleText(doc: Document, win: Window, within?: Element | null): string {
  let out = '';
  walkVisible(doc, win, (el) => {
    if (within && !within.contains(el)) return;
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === 3 && node.textContent?.trim()) out += ` ${node.textContent.trim()}`;
    }
  });
  return out;
}

/** Visit every element that is not `display: none` or `visibility: hidden`, nor inside one. */
function walkVisible(doc: Document, win: Window, visit: (el: Element, cs: CSSStyleDeclaration) => void): void {
  const walk = (el: Element) => {
    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    visit(el, cs);
    for (const child of Array.from(el.children)) walk(child);
  };
  if (doc.body) walk(doc.body);
}

interface Driven {
  field: SpxTemplate['fields'][number];
  sentinel: string;
}

interface UpdateGlobal {
  update?: (data: string) => void;
}

/** The machine engine's own globals (src/templates/shared/animRuntime.ts). Absent on a saved
 *  template whose FROZEN interpreter predates it, which is why every use is guarded. */
interface MachineGlobals {
  noacgSnap?: (assignments: Record<string, string> | null, opts?: { timers?: boolean }) => void;
  noacgMachineState?: () => { groups: Record<string, string> };
}

/**
 * How many extra states one measurement may enter.
 *
 * A bound is required - this walks a graph an author controls - but it must never be the thing
 * that decides the answer, so it sits far above anything the catalog ships: the largest machine
 * here is the quiz board's eight states, and the busiest parallel type reaches nine across three
 * groups. `e2e/lite-field-paint.spec.ts` measures the real maximum against this number, so the
 * cap cannot quietly start truncating as types are added.
 */
export const MAX_WALKED_STATES = 32;

/** How long the one-field-at-a-time proof may run (see its loop): a few states' worth, inside the
 *  bench's 15 s for the whole run. */
const SOLO_BUDGET_MS = 4_000;

/**
 * Which declared fields never reach the screen.
 *
 * The technique is scripts/field-coverage.mjs's, asked in the opposite direction: instead of
 * "which visible string can no operator reach", this asks "which field reaches no visible
 * string". It exists because presence in the DOM is not reachability - the 2026-08-01 pass
 * shipped 88 fields that were structurally impossible to draw (hidden holders no runtime read,
 * a list runtime whose container was never emitted) and every gate reported the parts present,
 * including the structural check's own parts check (PASS-2026-08-01.md cause 4).
 *
 * Reading the markup for `id="fN"` would not answer it: a standings row, a ticker item and a
 * credits line are all BUILT by a runtime from ONE field, so the id is legitimately absent.
 * Driving the field and re-reading the screen is the only question that survives that.
 *
 * IT ASKS THE WHOLE MACHINE, NOT ONE STATE. Until 2026-08-09 it read the frame once, at the
 * settled default path, which is only the whole answer for a graphic that has no states. A field
 * a later operator event reveals - a quiz's audience percentages, painted only on entry to its
 * `audience` branch, three events past settled - reached no pixels at that moment and would have
 * been reported unreachable, failing a correct graphic. That was the standing blocker on running
 * this check for any interactive category (docs/CONTROL_PANEL_PARITY.md §6).
 *
 * So after the settled reading it SNAPS through the machine's other states and unions what each
 * one shows. Three properties make that both correct and cheap:
 *
 * - `noacgSnap` enters any state directly, by replaying its canonical path with callbacks
 *   suppressed - no need to find an event sequence that reaches it, and a state no walk can
 *   reach by pressing buttons is still measured.
 * - The path's callbacks are suppressed and only the target state's own calls fire, so a state
 *   whose look is drawn from data (the quiz's marks, the poll's winner) may paint nothing from
 *   the snap alone. The frame is read once after the snap (a call that copies a field shows it
 *   there) and once more after the data is re-driven - which is exactly the recovery sequence's
 *   own trailing `update()`, not a special case.
 * - It stops as soon as every field has been seen somewhere, so a correct graphic pays for one
 *   or two extra states rather than for its whole graph.
 *
 * Only an EXPLICIT machine is walked. A derived one's states ARE the default path, which the
 * caller already walked before calling this, so a single-step lower third costs nothing new.
 *
 * A field none of that showed is then driven ALONE, the others at their defaults, and is
 * reported only when that shows nothing either (the end of the function says why).
 *
 * It REPLACES the frame's data with sentinels or defaults. A caller that measures anything else
 * afterwards has to restore the values it wants - `runtimeBench` does; the structural check runs it last.
 * The MACHINE is put back where it was found, so a caller that walked to a pose before calling
 * this still measures that pose afterwards.
 */
export async function unreachableFields(
  doc: Document,
  win: Window & UpdateGlobal & MachineGlobals,
  template: SpxTemplate,
  settleMs: number,
): Promise<string[]> {
  const prefix = detectPrefix(template.html);
  const driven: Driven[] = template.fields
    .map((f, i) => ({ field: f, sentinel: isClockField(doc, f, prefix) ? clockSentinelFor(i) : sentinelFor(f, i) }))
    .filter((d) => TEXT_FTYPES.has(d.field.ftype));
  if (!driven.length) return [];

  const payload = Object.fromEntries(driven.map((d) => [d.field.field, d.sentinel]));
  /** Write the values (the sentinels by default) and let the frame settle. False = the template
   *  threw, so stop. */
  const drive = async (values: Record<string, string> = payload): Promise<boolean> => {
    try {
      win.update?.(JSON.stringify(values));
    } catch {
      return false; // a template that throws on update is the runtime bench's finding, not ours
    }
    await new Promise<void>((r) => setTimeout(r, settleMs)); // a rebuild runtime may re-fit
    return true;
  };

  if (!(await drive())) return [];
  let missing = driven.filter((d) => !shows(d.sentinel, visibleText(doc, win)));

  const machine = missing.length > 0 ? parseAnimData(template.js)?.machine : null;
  const snap = win.noacgSnap;
  const readState = win.noacgMachineState;
  // An interpreter that cannot say where it is, is one we must not move: without a pointer to
  // put back, the walk would leave the caller measuring a pose it never asked for.
  let restore: Record<string, string> | null = null;
  const targets: Array<Record<string, string>> = [];
  if (machine && typeof snap === 'function' && typeof readState === 'function') {
    try {
      restore = readState().groups;
    } catch {
      restore = null;
    }
    // Skip each group's INITIAL state (a group resting there is what the settled reading
    // already showed) and whatever is on screen right now, for the same reason.
    for (const group of restore ? machine.groups : []) {
      for (const state of group.states) {
        if (state.id === group.initial || restore?.[group.id] === state.id) continue;
        targets.push({ [group.id]: state.id });
      }
    }
  }
  /** Enter a state, parked. False = it snaps to nothing, and the others still answer. */
  const enter = (assignments: Record<string, string>): boolean => {
    try {
      // timers: false - a measurement must never arm a clock that then advances the graphic
      // under the next reading (the editor's parked preview passes the same).
      snap!(assignments, { timers: false });
      return true;
    } catch {
      return false;
    }
  };

  for (const target of targets.slice(0, MAX_WALKED_STATES)) {
    if (missing.length === 0) break;
    if (!enter(target)) continue;
    // Read the state BEFORE the data goes back in, too. The snap fires the target state's own
    // calls, and a call that COPIES one field into another element is how a live bug shows its
    // Replay word (cornerBug/bugRuntimes.ts): the re-drive then wrote the status element's own
    // sentinel over the word it had just shown (#929).
    const snapped = visibleText(doc, win);
    missing = missing.filter((d) => !shows(d.sentinel, snapped));
    if (missing.length === 0) break;
    if (!(await drive())) break;
    const painted = visibleText(doc, win);
    missing = missing.filter((d) => !shows(d.sentinel, painted));
  }

  const startTime = startTimeField(template.js ?? '');
  missing = missing.filter((d) => !declaredInputOnly(doc, template.js ?? '', startTime, d.field));

  // THE MISSING FIELDS ALONE, every field already seen back at its default, in the pose the
  // caller handed over and then in each state. The drive above changes every field at once, and
  // some fields only show beside another field's data: a matchup's short name is drawn next to
  // the maps that side took, which a tag in every map's status cell never names; a bracket's
  // "round being played" marks the column whose name it matches, once the round is live (#929).
  const defaults = Object.fromEntries(driven.map((d) => [d.field.field, String(d.field.value ?? '')]));
  /** The values with these fields at their sentinels and every other field at its default. */
  const probing = (fields: Driven[]) => ({ ...defaults, ...Object.fromEntries(fields.map((d) => [d.field.field, d.sentinel])) });
  // Bounded in TIME as well as in states: the bench gives the whole run 15 s, and a timeout
  // would replace this precise finding with a vague one. A field the budget did not reach stays
  // reported, which is the safe side - it is the walk's ordinary answer.
  const deadline = Date.now() + SOLO_BUDGET_MS;
  /** What the frame paints, as the second proof reads it: its marks and its words, kept apart so
   *  a clock ticking in the words cannot spoil a reading of the marks, or the other way round. */
  const frame = () => ({ marks: visibleMarks(doc, win), words: visibleText(doc, win) });
  const poses: Array<Record<string, string> | null> = [restore, ...targets.slice(0, MAX_WALKED_STATES)];
  try {
    for (const pose of poses) {
      if (missing.length === 0 || Date.now() > deadline) break;
      // The defaults go in BEFORE the state is entered as well: a state's own call reads the data
      // that is there when it fires, and a bracket's "Round live" marks no column at all when the
      // round names are sentinels.
      win.update?.(JSON.stringify(defaults));
      if (pose && !enter(pose)) continue;
      // A template that throws on update is the runtime bench's finding; what is left stays
      // reported (and the throw lands in the catch below).
      if (!(await drive(defaults))) break;
      const d1 = frame();
      if (!(await drive(probing(missing)))) break;
      const painted = visibleText(doc, win);
      missing = missing.filter((d) => !shows(d.sentinel, painted));
      // A NUMBER the design range-checks never paints the six-digit sentinel: a judge's score
      // that shows a dash for anything that is not a plausible score, so an unscored judge never
      // airs as 0 (#3211). Such a field is driven with two small values near its default instead,
      // and counts only when each one is on screen with it and gone with the other. A field with
      // an element of its own must show them THERE: a hidden holder a runtime turns into other
      // figures (a timer's minutes) is cleared by its declaration alone, as before.
      for (const d of missing.filter((m) => m.field.ftype === 'number')) {
        if (Date.now() > deadline) break;
        const own = doc.getElementById(d.field.field);
        if (await paintsPlausibleNumber(d, defaults, drive, () => visibleText(doc, win, own))) missing = missing.filter((m) => m !== d);
      }
      // The second proof: the field is DRAWN or REFORMATTED rather than written verbatim - a
      // cursor's colour, a QR code's path, a count of `1096` painted as "1 096 votes", a clock's
      // `180` painted as "3:00" (#1244). No sentinel can survive a runtime that turns the value
      // into a different string, so the field is driven with a `lookalike` of its own value
      // instead, and what counts is that the frame's marks or its words follow that value. A field
      // with an empty default cannot give it: that would only ask whether the field is empty,
      // which a divider that appears for any value answers without drawing it.
      const drawable = missing.filter((d) => defaults[d.field.field].trim());
      if (!drawable.length) continue;
      // The words count only in a frame whose words hold still at the defaults: a running clock or
      // a ticker changes them by itself, and would spend the budget on every pose proving nothing.
      if (!(await drive(defaults))) break;
      const steadyWords = frame().words === d1.words;
      if (!(await drive(probing(missing)))) break;
      const moved = frame();
      if (moved.marks === d1.marks && (!steadyWords || moved.words === d1.words)) continue;
      // Something moved. It counts only if both readings of each value agree - a frame that
      // changes on every update, or by itself, proves nothing - and only for the field that moved
      // it, so each is asked alone (the common case is one).
      for (const d of drawable) {
        if (Date.now() > deadline) break;
        const probe = { ...defaults, [d.field.field]: lookalike(defaults[d.field.field]) };
        const readings: Array<ReturnType<typeof frame>> = [];
        for (const values of [probe, probe, defaults]) {
          if (!(await drive(values))) break;
          readings.push(frame());
        }
        const [p1, p2, d2] = readings;
        const follows = (k: 'marks' | 'words') => p1[k] === p2[k] && d2[k] === d1[k] && p1[k] !== d1[k];
        if (readings.length === 3 && (follows('marks') || (steadyWords && follows('words')))) missing = missing.filter((m) => m !== d);
      }
    }
  } catch {
    /* an update that throws ends the proof; what is still missing is reported */
  } finally {
    if (restore) enter(restore); // put back if we can; the caller's own restore covers the data half
  }

  return missing
    .map((d) => `${d.field.title || d.field.field} (${d.field.field})`);
}

/** Figures as `shows` reads them: whole numbers, thousands grouping taken out. */
function figuresOf(painted: string): Set<string> {
  return new Set(painted.replace(/(\d)[,.\u00a0\u202f'’](?=\d{3}(?!\d))/g, '$1').match(/\d+/g));
}

/**
 * Whether a number field paints a value in its plausible range: two whole numbers next to its
 * default, below it first and above it only when fewer than two below are free, neither already
 * on screen at the defaults. Each must be on screen
 * when it is driven and absent when the other is, every other field at its default, so a frame
 * that does not change with the field proves nothing.
 */
async function paintsPlausibleNumber(
  d: Driven,
  defaults: Record<string, string>,
  drive: (values: Record<string, string>) => Promise<boolean>,
  read: () => string,
): Promise<boolean> {
  // As numbers, so a design that pads its score ("07", "06:00") still shows 7 and 6.
  const numbers = (painted: string) => new Set([...figuresOf(painted)].map((f) => String(Number(f))));
  if (!(await drive(defaults))) return false;
  const atDefaults = numbers(read());
  const parsed = Math.round(Number.parseFloat(defaults[d.field.field] ?? ''));
  const base = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  // Below the default first, so a design capped at its default (99 in 0 to 99) accepts both.
  const steps = Array.from({ length: 9 }, (_, k) => k + 1);
  const near = [...steps.map((k) => base - k), ...steps.map((k) => base + k)];
  const [a, b] = near.filter((n) => n >= 0 && !atDefaults.has(String(n))).slice(0, 2).map(String);
  if (a === undefined || b === undefined) return false;
  const seen: Array<Set<string>> = [];
  for (const value of [a, b]) {
    if (!(await drive({ ...defaults, [d.field.field]: value }))) return false;
    seen.push(numbers(read()));
  }
  return seen[0].has(a) && !seen[0].has(b) && seen[1].has(b) && !seen[1].has(a);
}

/** The painted properties the mark proof compares: colour, weight and size. Not opacity or
 *  transform, which a breathing loop or a marquee moves on its own. */
const MARK_PROPERTIES = [
  'color', 'background-color', 'background-image', 'border-top-color', 'border-left-color',
  'box-shadow', 'outline-color', 'font-weight', 'width', 'height', 'fill', 'stroke',
] as const;

/**
 * The marks the frame draws, as one comparable string: every visible element's painted colour,
 * weight and size, and an SVG shape's geometry. What is PAINTED, never the class or an attribute
 * an update writes: a class with no rule behind it, a `data-*` or an `aria-label` changes nothing
 * anybody sees. Not its text: `visibleText` reads that, and the proof joins the two.
 */
function visibleMarks(doc: Document, win: Window): string {
  const out: string[] = [];
  walkVisible(doc, win, (el, cs) => {
    const shape = ['d', 'points'].map((a) => el.getAttribute(a) ?? '').join(' ');
    out.push(`${el.tagName} ${MARK_PROPERTIES.map((p) => cs.getPropertyValue(p)).join(';')} ${shape}`);
  });
  return out.join('\n');
}

/**
 * The value the mark proof drives a field with: its default with every letter and digit
 * changed, so it is the SAME LENGTH and shape. A look a runtime sets from a value's length (a
 * fit or a long-text class) then stays put, and only what the value itself draws can move.
 */
function lookalike(value: string): string {
  return value.replace(/[A-Za-z]/g, (c) => (c.toUpperCase() === 'Q' ? 'Z' : 'Q')).replace(/\d/g, (c) => (c === '7' ? '3' : '7'));
}
