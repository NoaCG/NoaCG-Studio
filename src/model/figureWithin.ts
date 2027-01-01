// Exported pages carry this source (control/adjustedValue.ts): it reads nothing outside its body.

/** A figure as a number box keeps it in text: inside the box's own limits, and with two decimals
 *  where it was written with two. `typed` is one a person typed in a field that airs (#5426): inside
 *  the limits it keeps every decimal ("20.0", "58.320"), and a field drawn as a time its first zero
 *  ("09.05"). `counted` fields keep two: a design's own sums read a point before three as thousands. */
export function figureWithin(text: string, min: number | null | undefined, max: number | null | undefined, typed?: { counted?: boolean; time?: boolean }): string {
  const from = Number(text);
  let figure = from;
  if (typeof min === 'number') figure = Math.max(min, figure);
  if (typeof max === 'number') figure = Math.min(max, figure);
  const written = /^[+-]?(\d*)\.(\d+)$/.exec(text.trim());
  if (typed && written && figure === from && !(typed.counted && written[2].length > 2)) {
    if (typed.time && /^0\d\.[0-5]\d$/.test(text.trim())) return text.trim();
    return (figure < 0 ? '-' : '') + (written[1].replace(/^0+(?=\d)/, '') || '0') + '.' + written[2];
  }
  const shown = figure.toFixed(2);
  return /\.\d\d$/.test(text.trim()) && Number(shown) === figure ? shown : String(figure);
}
