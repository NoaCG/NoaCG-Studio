/** A number moved by a press, as the studio moves it: a copy of `adjustedValue` in
 *  src/control/adjustedValue.ts, held to it by scripts/adjusted-value.test.mjs. */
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
