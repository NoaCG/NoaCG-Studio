/** A number moved by a press, as the studio moves it: a copy of `adjustedValue` in
 *  src/control/adjustedValue.ts, held to it by scripts/adjusted-value.test.mjs. */
export function adjustedValue(current: string | number | null | undefined, delta: number, min?: number): string {
  const read = (value: string) => {
    const found = /^\s*([+-]?\d*)(?:\.(\d+)|,(\d{1,2})(?!\d))?(?:e([+-]?\d{1,2}))?/i.exec(value);
    const whole = (found && found[1]) || '';
    const part = (found && (found[2] || found[3])) || '';
    const power = Number((found && found[4]) || 0);
    const sized = /\d/.test(whole + part) ? (/\d/.test(whole) ? whole : whole + '0') + '.' + (part || '0') + 'e' + power : '0';
    return { figure: Number(sized), places: Math.max(0, part.length - power) };
  };
  const from = read(current === null || current === undefined ? '' : String(current));
  const by = read(String(delta));
  if (delta < 0 && typeof min === 'number' && from.figure + delta < min) return String(Math.min(from.figure, min));
  return String(Number((from.figure + delta).toFixed(Math.min(20, Math.max(from.places, by.places)))));
}
