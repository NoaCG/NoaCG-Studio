// A WHOLE NUMBER TEXT, read the same way everywhere: a cell of a Sheet (contentFormats.ts, #4311) and
// a figure pasted into a number box (numberComma.ts, #4944) or typed in SPX (export/spxText.ts, #4945). The exported pages carry this source, so
// it reads nothing outside its body and uses no syntax the build lowers into a shared helper.

/**
 * A number text as a plain number ("39.4"), or null when it is none. A spreadsheet exports a number
 * the way it shows it, in its own language and with its percent sign. A lone comma before exactly
 * three digits ("1,234") is a thousand in English and a decimal in Finnish, so it is refused.
 */
export function numberText(raw: string): string | null {
  // ES5, for the script an SPX package carries (export/spxText.ts): a page of its own runs this source.
  /* eslint-disable no-var */
  // How a number is written, each with the mark that groups its thousands.
  var forms: [RegExp, RegExp | null][] = [
    [/^\d+(?:\.\d+)?$/, null], // 39.4
    [/^(?![1-9]\d{0,2},\d{3}$)\d+,\d+$/, null], // 39,4
    [/^[1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?$/, /[ \u00a0\u202f]/g], // 1 234,5
    [/^[1-9]\d{0,2}(?:(?:,\d{3})+\.\d+|(?:,\d{3}){2,})$/, /,/g], // 1,234.5
    [/^[1-9]\d{0,2}(?:(?:\.\d{3})+,\d+|(?:\.\d{3}){2,})$/, /\./g], // 1.234,5
  ];
  var text = raw.trim();
  if (isFinite(Number(text))) return text;
  var minus = /^[-\u2212]/.test(text);
  var digits = text.replace(/^[-+\u2212]/, '').replace(/%$/, '').trim();
  for (var i = 0; i < forms.length; i++) {
    var marks = forms[i][1];
    if (!forms[i][0].test(digits)) continue;
    var plain = (marks ? digits.replace(marks, '') : digits).replace(',', '.');
    return minus ? '-' + plain : plain;
  }
  return null;
  /* eslint-enable no-var */
}
