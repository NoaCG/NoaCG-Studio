// A NUMBER MOVED BY A PRESS: the one sum behind every "+1" and every − / + a control surface makes.
//
// The exported pages ship as self-contained files and carry this function's source
// (`ADJUSTED_VALUE_PAGE_JS`), so `adjustedValue` reads nothing outside its body and uses no syntax
// the build lowers into a shared helper (no `?.`, no `??`). The CLI holds a copy
// (cli/src/adjustedValue.ts). scripts/adjusted-value.test.mjs runs every one of them on one table.

/** The figure a value starts with, moved by `delta`: 2.5 and 1 make 3.5. A comma followed by one or
 *  two digits is a decimal comma; before three digits it may group thousands and ends the figure.
 *  The answer has a decimal point, the one mark a number box and a design's own sums read. The sum
 *  has no more decimals than its two parts, so 0.1 and 0.2 make 0.3. A figure written with two
 *  decimals keeps two (12.50 and 1 make 13.50, #5378); any other loses the zeros at its end, so half
 *  points 2.5 and 0.5 make 3. A value held as a number was not written, so it has none. Anything with no figure at its
 *  start counts from 0, so an empty score box moves to 1.
 *  `min` is where a press that lowers stops. It never raises a figure already below it. */
export function adjustedValue(current: string | number | null | undefined, delta: number, min?: number): string {
  const read = (value: string) => {
    const found = /^\s*([+-]?\d*)(?:\.(\d+)|,(\d{1,2})(?!\d))?(?:e([+-]?\d{1,2}))?/i.exec(value);
    const whole = (found && found[1]) || '';
    const part = (found && (found[2] || found[3])) || '';
    const power = Number((found && found[4]) || 0);
    const sized = /\d/.test(whole + part) ? (/\d/.test(whole) ? whole : whole + '0') + '.' + (part || '0') + 'e' + power : '0';
    return { figure: Number(sized), places: Math.max(0, part.length - power), two: part.length === 2 && !(found && found[4]) };
  };
  const from = read(current === null || current === undefined ? '' : String(current));
  const by = read(String(delta));
  const sum = Number((from.figure + delta).toFixed(Math.min(20, Math.max(from.places, by.places))));
  const figure = delta < 0 && typeof min === 'number' && from.figure + delta < min ? Math.min(from.figure, min) : sum;
  const shown = figure.toFixed(2);
  return typeof current === 'string' && from.two && Number(shown) === figure ? shown : String(figure);
}

/** A figure as a number box keeps it in text: inside the box's own limits, and with two decimals
 *  where it was written with two. */
export function figureWithin(text: string, min: number | null | undefined, max: number | null | undefined): string {
  let figure = Number(text);
  if (typeof min === 'number') figure = Math.max(min, figure);
  if (typeof max === 'number') figure = Math.min(max, figure);
  const shown = figure.toFixed(2);
  return /\.\d\d$/.test(text.trim()) && Number(shown) === figure ? shown : String(figure);
}

/** Both as a page's script declares them: the exported pages' copy. */
export const ADJUSTED_VALUE_PAGE_JS = `var adjustedValue = (${String(adjustedValue)});
var figureWithin = (${String(figureWithin)});`;
