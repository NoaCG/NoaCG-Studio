// A WHOLE NUMBER TEXT, read the same way everywhere: a cell of a Sheet (contentFormats.ts, #4311) and
// a figure pasted into a number box (numberComma.ts, #4944). The exported pages carry this source, so
// it reads nothing outside its body and uses no syntax the build lowers into a shared helper.

/**
 * A number text as a plain number ("39.4"), or null when it is none. A spreadsheet exports a number
 * the way it shows it, in its own language and with its percent sign. A lone comma before exactly
 * three digits ("1,234") is a thousand in English and a decimal in Finnish, so it is refused.
 */
export function numberText(raw: string): string | null {
  // How a number is written, each with the mark that groups its thousands.
  const forms: [RegExp, RegExp | null][] = [
    [/^\d+(?:\.\d+)?$/, null], // 39.4
    [/^(?![1-9]\d{0,2},\d{3}$)\d+,\d+$/, null], // 39,4
    [/^[1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?$/, /[ \u00a0\u202f]/g], // 1 234,5
    [/^[1-9]\d{0,2}(?:(?:,\d{3})+\.\d+|(?:,\d{3}){2,})$/, /,/g], // 1,234.5
    [/^[1-9]\d{0,2}(?:(?:\.\d{3})+,\d+|(?:\.\d{3}){2,})$/, /\./g], // 1.234,5
  ];
  const text = raw.trim();
  if (Number.isFinite(Number(text))) return text;
  const minus = /^[-\u2212]/.test(text);
  const digits = text.slice(/^[-+\u2212]/.test(text) ? 1 : 0, text.endsWith('%') ? -1 : undefined).trim();
  const form = forms.find((f) => f[0].test(digits));
  if (!form) return null;
  const plain = (form[1] ? digits.replace(form[1], '') : digits).replace(',', '.');
  return minus ? '-' + plain : plain;
}
