// Exported pages carry this source (control/adjustedValue.ts): it reads nothing outside its body.

/** A figure as a number box keeps it in text: inside the box's own limits, with every decimal it was
 *  written with ("20.0", "58.320", #5426), and a time's first zero ("09.05"). One that a limit moved was not written: of its decimals
 *  only two are kept, as a press keeps them. */
export function figureWithin(text: string, min: number | null | undefined, max: number | null | undefined): string {
  const typed = Number(text);
  let figure = typed;
  if (typeof min === 'number') figure = Math.max(min, figure);
  if (typeof max === 'number') figure = Math.min(max, figure);
  const written = /^[+-]?(\d*)\.(\d+)$/.exec(text.trim());
  if (!written) return String(figure);
  if (figure === typed && /^0\d\.[0-5]\d$/.test(text.trim())) return text.trim();
  if (figure === typed) return (figure < 0 ? '-' : '') + (written[1].replace(/^0+(?=\d)/, '') || '0') + '.' + written[2];
  const two = figure.toFixed(2);
  return written[2].length === 2 && Number(two) === figure ? two : String(figure);
}
