/**
 * The stress values: the one recipe for "what a long value does to this design". The runtime
 * bench's stress pass (`bench-stress`, runtimeBench.ts) and the stress frame (`noacg screenshot
 * --state stress`, bridgeApi.ts) both take their data from here, so the frame an agent looks at is
 * the frame the gate judged (issue #3086: the bench gave a 60-character name to the FIRST text
 * field whatever its title, the frame only to fields titled as a name, so a scorebug whose first
 * field was a three-letter tag failed validate while its frame looked clean).
 *
 * Pure data, no DOM: `scripts/stress-values.test.mjs` runs it under Node.
 */
import type { SpxTemplate } from '../model/types';

/** Every data field at its definition default - the settle recipe the thumbnails use. */
export function defaultData(template: SpxTemplate): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of template.fields) {
    if (f.ftype === 'button' || f.ftype === 'instruction' || f.ftype === 'caption' || f.ftype === 'divider' || f.ftype === 'spacer') continue;
    out[f.field] = String(f.value ?? '');
  }
  return out;
}

/** The longest a doubled line is allowed to be. */
const STRESS_TEXT_CAP = 96;

/** A doubled value, cut to the cap at a WORD, never inside one. The frame is read by whoever
 *  judges the design - a person or an agent - and "Olympic Gam" at the end of a question reads
 *  as the DESIGN truncating text, which sends them looking for a clipping fault that is not
 *  there. One unbroken word longer than the cap is kept whole: it is the stress. */
function stressText(value: string): string {
  const doubled = `${value} ${value}`;
  if (doubled.length <= STRESS_TEXT_CAP) return doubled;
  const cut = doubled.lastIndexOf(' ', STRESS_TEXT_CAP);
  return cut > 0 ? doubled.slice(0, cut) : doubled;
}

/** Long, real names for a name-shaped field. Doubling a short default stresses nothing: "ALEX
 *  ALEX" is nine characters, so a design that breaks at thirty passed its own stress frame (issue
 *  #769). A person's and a team's name, each with a hyphen or an umlaut, as real ones have. The
 *  person's carries one long unbreakable word ("Konstantopoulos-Vandermeulen"): it is what a
 *  reveal mask or a capped panel that cannot wrap cuts (#928). */
const LONG_TEAM = 'Borussia Mönchengladbach';
const LONG_PERSON = 'Alexandra Konstantopoulos-Vandermeulen';
const TEAM_TITLE = /\b(team|club|home|away)\b/i;
const NAME_TITLE = /\b(name|player|guest|speaker|presenter|host|contestant|athlete|driver|reporter|winner)\b/i;
/** A title that names something ABOUT a team or a person, not its name: a "Team tag" chip holds
 *  three letters and a "Host role" holds a role, so a long name there would charge the design
 *  for a value that cannot occur. */
const NOT_A_NAME = /\b(tag|code|abbr\w*|short|role|colou?r|logo|crest|show|service)\b|[(:|]/i;

/** The long real name a title asks for, or null when it names no person or team. A table's field is
 *  titled "row: column", with a remark in brackets at the end or none ("Final, upper: name (winner of
 *  semi-final 1)"), split as `readTitle` in control/fieldTable.ts does: the column alone says what the
 *  value is, so the row and the remark never exclude it (#4584). */
function longNameFor(title: string): string | null {
  const said = title.trim().replace(/\s+\([^()]*\)$/, '');
  const at = said.lastIndexOf(': ');
  const [row, column] = at > 0 ? [said.slice(0, at), said.slice(at + 2).trim()] : ['', title];
  if (NOT_A_NAME.test(column)) return null;
  // "Home: name" is a team's name, "Home, player 1: name" and "Place 1: name" a person's.
  if (TEAM_TITLE.test(column) || (/^name$/i.test(column) && TEAM_TITLE.test(row) && !NAME_TITLE.test(row))) return LONG_TEAM;
  return NAME_TITLE.test(column) ? LONG_PERSON : null;
}

/** A text field's stress value: its own words twice, or, for a name-shaped field whose doubled
 *  default is empty or still shorter than a long real name, that name in the default's case. */
function stressTextField(title: string, value: string): string {
  const doubled = value ? stressText(value) : 'Stress value stress value';
  const long = longNameFor(title);
  // An empty name field gets the name, not the generic placeholder.
  if (!long || (value && doubled.length >= long.length)) return doubled;
  return value && value === value.toUpperCase() && value !== value.toLowerCase() ? long.toUpperCase() : long;
}

/**
 * The stress value for a NUMBER field: one more digit than the design was authored around,
 * never fewer than three, written as a 1 followed by 8s ("188", "1888888").
 *
 * A number widens by digit COUNT, so the default has to be REPLACED, not doubled - doubling "0"
 * gives "0 0", which is a wider string but not a wider NUMBER, and it is not what breaks a
 * scorebug. Once a score stopped being a textfield a doubling stress quietly stopped widening it
 * at all, and the gate got GREENER while covering less.
 *
 * The three-digit floor is the scoreboard calibration, kept exactly: a score's default is "0",
 * and three digits is an ordinary basketball score and about as far as any sport's headline
 * figure goes. Four was tried there and rejected - it makes sb10's doubled club name clip,
 * while no match produces a four-digit score, so the gate would have charged every design
 * width for a value that cannot occur.
 *
 * A FIXED three digits is only right for a field whose default carries no magnitude. A
 * fundraiser's total is authored at "124213" and a milestone figure at "18400"; stressing
 * those to "188" would test a value three digits NARROWER than the design already shows. One
 * extra digit is the honest ceiling for a figure like that - the campaign that passes ten times
 * its sample - and it lands back on "188" for every field whose default is a single digit.
 */
function stressNumber(value: string): string {
  const digits = (value.match(/\d/g) ?? []).length;
  return widest(Math.max(3, digits + 1));
}

/** A number `digits` long, written as a 1 followed by 8s: wide glyphs, and never a round figure
 *  a design could special-case. */
const widest = (digits: number) => '1'.padEnd(digits, '8');

/** A list cell that is a number ("42", "4.5", "1,250,000", "42%", "$5", "5 €", "3.5 km"): sign or
 *  currency, digits (grouped in thousands with one separator throughout, so "1,250.500" keeps
 *  ".500" as its decimals), decimals, unit or currency. An ordinal ("1st", "2nd") is a word,
 *  not a figure with a unit: "18st" is nothing an operator types. */
const CELL_NUMBER = /^([-+\u2212]?[$€£¥]?)(\d{1,3}([,.\u00a0 ])\d{3}(?:\3\d{3})*(?!\d)|\d+)((?:[.,]\d+)?)((?:\s?(?:%|‰|°[CF]?|[$€£¥]|(?!(?:st|nd|rd|th)$)\p{L}{1,12}\.?))?)$/u;

/** A list cell's number one digit wider, in its own format: the same sign, currency, grouping,
 *  decimals and unit, so it is the graphic's number formatting that gets stressed ("42%" to
 *  "188%", "4.5" to "18.8", "1,250" to "18,888"). Doubled as text ("42 42") it was never a wider
 *  number at all. No three-digit floor: that is the scoreboard calibration for a number FIELD; a
 *  list's count or share gets the one digit the issue asks for. Null when the cell is not a
 *  number. */
function widenCellNumber(cell: string): string | null {
  const m = CELL_NUMBER.exec(cell.trim());
  if (!m) return null;
  const [, sign, whole, group, decimals, unit] = m;
  let digits = widest(whole.replace(/\D/g, '').length + 1);
  if (group) digits = digits.replace(/\B(?=(\d{3})+$)/g, group);
  return `${sign}${digits}${decimals.replace(/\d/g, '8')}${unit}`;
}

/** Line-based data (credits, tickers, quiz options, schedules): every line twice as long, so a
 *  row that cannot wrap or grow shows it. An empty one gets three lines of its own. Only a line's
 *  last cell doubles: its "# " heading marker, or what comes before its last "|" or tab (a credit's
 *  role, a schedule's time, a ticker's kicker), stays once. Doubled whole, that markup showed in
 *  the frame as text ("WITH THANKS TO # WITH THANKS TO", "Jane Producer | Jane"), which reads as
 *  the design printing its own markup. A last cell that is a number gets a digit more instead
 *  ("Popcorn | 42" to "Popcorn | 188"), and an empty last cell ("Popcorn |", an option with no
 *  value yet) doubles the cell before it (issue #3581). */
function stressLines(value: string): string {
  if (!value) return 'Stress line one\nStress line two\nStress line three';
  return value.replace(/\r\n?/g, '\n').split('\n').map(stressLine).join('\n');
}

/** Where a line's trailing run of whitespace and "|" starts. A scan, not a regex: `\t` is both
 *  whitespace and markup, so a pattern for "markup and spaces at the end" backtracks
 *  exponentially on a run of tabs, and a run that does not reach the end is retried from every
 *  start. */
function trailingRunStart(line: string): number {
  let i = line.length;
  while (i > 0 && (line[i - 1] === '|' || /\s/.test(line[i - 1]))) i--;
  return i;
}

/** A line's markup before its last cell: a "# " heading marker, or everything up to its last
 *  "|" or tab and the space after it. */
function leadOf(line: string): string {
  if (line.startsWith('#')) return /^#\s*/.exec(line)![0];
  let end = Math.max(line.lastIndexOf('|'), line.lastIndexOf('\t')) + 1;
  if (end === 0) return '';
  while (end < line.length && /\s/.test(line[end])) end++;
  return line.slice(0, end);
}

function stressLine(line: string): string {
  if (!line.trim()) return line;
  // Markup with nothing after it ("Popcorn |", an option with no value yet): stress what comes
  // before it and keep the markup once. A line of markup alone stays as it is.
  const run = line.slice(trailingRunStart(line));
  if (/[|\t]/.test(run)) {
    const body = line.slice(0, -run.length);
    return body.replace(/^#\s*/, '').trim() ? `${stressLine(body)}${run}` : line;
  }
  const lead = leadOf(line);
  const cell = line.slice(lead.length);
  if (!cell.trim()) return line;
  const wider = /[|\t]/.test(lead) ? widenCellNumber(cell) : null;
  return wider === null ? `${lead}${cell} ${cell}` : `${lead}${wider}`;
}

/** The stress data: every text doubled (a name field at least a long real name), every number
 *  widened, every list at its longest option - what `bench-stress` measures and what the stress
 *  frame shows. */
export function stressData(template: SpxTemplate): Record<string, string> {
  const out = defaultData(template);
  for (const f of template.fields) {
    if (!(f.field in out)) continue;
    const v = out[f.field];
    if (f.ftype === 'textfield') out[f.field] = stressTextField(f.title, v);
    else if (f.ftype === 'textarea') out[f.field] = stressLines(v);
    else if (f.ftype === 'number') out[f.field] = stressNumber(v);
    // The longest option, and among equals the LAST: a list of same-length options is usually a
    // count or a letter ("Answers shown" 2|3|4), and its first entry is the emptiest frame the
    // graphic has - the quiz board was stressed with two of its four answer rows hidden.
    else if (f.ftype === 'dropdown' && f.items?.length) out[f.field] = f.items.reduce((a, b) => (b.value.length >= a.length ? b.value : a), f.items[0].value);
  }
  return out;
}

const cellsOf = (line: string) => line.split(/([|\t])/);
const isName = (cell: string) =>
  (cell.match(/\p{L}/gu) ?? []).length >= 4 && !/[\d#/\\]|\.\p{L}{2,4}$/u.test(cell) && (/\s/.test(cell) || !/^(?:\p{Ll}|\p{Lu}\P{Ll}*$)/u.test(cell));

/**
 * The lists again with the cells BEFORE each line's last one grown, or null when there is none to
 * grow (#769). `stressLines` keeps them once, so a long name in front of a number was never tried.
 * The bench judges this beside the stress data; the stress picture stays as it is.
 *
 * Only a name or a title: four letters or more, no digit, colour or file in it, no single word all
 * in one case, and no other line that repeats it. The others are what a runtime reads ("win",
 * "12:30", "LIVE", "crest.png"), and doubled they are values that cannot occur. The numbers stay at
 * their samples: one can choose which row is drawn.
 */
export function leadStressData(template: SpxTemplate): Record<string, string> | null {
  const out = stressData(template);
  let grown = false;
  for (const f of template.fields) {
    if (f.ftype === 'number') out[f.field] = String(f.value ?? '');
    if (f.ftype !== 'textarea' || !f.value) continue;
    const lines = String(f.value).replace(/\r\n?/g, '\n').split('\n');
    const seen = new Map<string, number>();
    for (const line of lines) for (const c of new Set(cellsOf(line).map((x) => x.trim()))) seen.set(c, (seen.get(c) ?? 0) + 1);
    const long = lines.map((line) => {
      if (line.startsWith('#')) return line;
      const cells = cellsOf(line);
      return cells.map((cell, i) => {
        const word = cell.trim();
        if (i === cells.length - 1 || !isName(word) || seen.get(word) !== 1) return cell;
        grown = true;
        return cell.replace(word, () => stressText(word));
      }).join('');
    });
    out[f.field] = long.join('\n');
  }
  return grown ? out : null;
}

/** The bench's update() payload for one of its passes: `marker` (a value the bench can find on
 *  screen), `default` (the definition's values) or `stress` (exactly the stress frame's data). */
export function benchValues(template: SpxTemplate, mode: 'marker' | 'default' | 'stress'): Record<string, string> {
  if (mode === 'stress') return stressData(template);
  const values: Record<string, string> = {};
  for (const f of template.fields) {
    values[f.field] = mode === 'marker' && (f.ftype === 'textfield' || f.ftype === 'textarea') ? `Bench ${f.field} marker` : (f.value ?? '');
  }
  return values;
}
