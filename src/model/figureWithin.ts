// Exported pages carry this source (control/adjustedValue.ts): it reads nothing outside its body.

/** A figure as a number box keeps it in text: inside the box's own limits, and with two decimals
 *  where it was written with two. */
export function figureWithin(text: string, min: number | null | undefined, max: number | null | undefined): string {
  let figure = Number(text);
  if (typeof min === 'number') figure = Math.max(min, figure);
  if (typeof max === 'number') figure = Math.min(max, figure);
  const shown = figure.toFixed(2);
  return /\.\d\d$/.test(text.trim()) && Number(shown) === figure ? shown : String(figure);
}
