// THE TEXT SPX HANDS A TEMPLATE, put back the way it was typed (issue #788).
//
// SPX 1.4.1 runs every value it plays through `cleanUpString` (utils/spx_server_functions.js): a
// line break becomes `<br>`, then & > < " ' \ become HTML entities. 1.2.1 aired the same
// `&lt;br&gt;`. SPX's own templates set values as HTML, so that renders. NoaCG templates set them
// as TEXT, so `Anna O'Brien & Sons` went on air as `Anna O&#039;Brien &amp; Sons` and a ticker's
// items were joined by a literal `&lt;br&gt;` (docs/SPX_ON_A_REAL_SERVER.md §11).
//
// The script wraps update() and decodes each string value once before the template sees it, so
// every reader of the payload gets the typed text: the field writer, and the runtimes that keep a
// copy (an infographic's count-up target, a scoreboard's changed-value test, the match clocks).
// It decodes every value in a template that has the contract's `setFieldValue` writer: the NoaCG
// contract writes field values as text and escapes anything it builds with innerHTML, so a decoded
// value still goes in as text. A blank starter saved with an innerHTML writer gets the contract's
// writer at export (model/fieldWriterUpgrade.ts), so it is decoded too. A template without that
// writer (an imported SPX template) sets values as HTML the way SPX expects, and its text values
// are left exactly as they were. A filelist value is decoded in every template: it is a file's path, never markup, and SPX
// escapes it all the same. The Picture graphic (templates/picture.ts) sets its path as the src
// attribute without that writer, so a picked `Q&A.jpg` arrived as `Q&amp;A.jpg` and the picture
// was blank on air (issue #888). The exporter names the filelist fields from the template's
// definition, so a Picture saved in a production, which keeps the runtime it was made with, is
// covered too.
//
// Decoding reverses SPX's escaping exactly once, so text that arrives through SPX comes out as
// typed, even text that itself looked like an entity. A value that did NOT come through SPX (the
// bundled control panel, a CasparCG client) is decoded too; only text typed as a literal entity or
// a literal <br> changes there, which is the price of one rule for every caller.
//
// NO FILE (issue #4904). SPX's file list has an entry "-" whose value is the word `none`, and every
// Save stores it, so a picture field nobody filled aired as a picture named "none": the browser's
// broken picture sign, or an empty logo plate. A CasparCG server driven by SPX gets the text
// `undefined` for the same field before its first Save. In a filelist field both words are handed
// over as the empty value, which is how NoaCG says "no picture". A template that compares a value
// with the word itself keeps it, as SPX's own templates do (`keepsNoFileWord`), unless it has the
// contract's writer. In a text field both stay words. A CasparCG client's XML passes this script
// untouched, so an SPX item set to `dataformat: "xml"` is not covered; our packages say json.
//
// AN EMPTIED FIELD (issue #4935). SPX leaves an empty value out of what it sends for a rundown item
// (`if (item.value)` in its /gc/playout), so the page kept the graphic's example text and aired it;
// on a CasparCG server the same field arrives as the text `undefined`. SPX adds the item's id,
// `epochID`, to the data of a rundown item it plays, so with that id present a field an operator
// can empty (`emptiableFields`) that is missing, or is `undefined`, is handed over empty.
// Without it the data is a partial update, or from another sender, and a field it does not name
// keeps what it shows. A colour, checkbox or fixed choice cannot be emptied in SPX, so it keeps its
// default. Only in a template with the contract's writer: an imported one keeps SPX's behaviour.
// SPX cannot tell an emptied field from one the graphic got after the item was made: both go empty.
//
// A FIGURE (issue #4945). SPX gets a number field as a text field, which keeps what is typed
// (spxFiles.ts), and the figure is read here as Studio's number boxes read it (control/numberText.ts):
// 52,3 is 52.3. A text that is no plain figure airs as typed: 1,234 can mean two figures, so it is
// turned into neither. Only the decimal comma of its single figure becomes a point (`52,3 pts`), for
// graphics that calculate take a comma for a thousand's mark. The graphic's example and the values a
// production's cues hold air as they stand until somebody types. Only on a page SPX has played an item
// on: SPX's Update sends no `epochID`, so one item is enough to know the page is SPX's. In every
// template: a figure holds no markup, and the text around one stays as SPX sent it.
//
// Every SPX-layout package carries it, and so does the CasparCG single file, whose guide says how
// to play it from SPX. It is always its own script tag at the end of the body, never part of the
// template's JS, so the import door strips it by its id and a re-exported graphic carries it once:
// a second copy would decode twice and turn a typed `&amp;` into `&`.
//
// The OGraf package gets the same treatment from SPX 1.4, which escapes an OGraf item's values
// the same way before handing them to load() and updateAction() (issue #1047). Its wrapper
// (targets/ograf.ts) embeds SPX_TYPED_JS below, the same rule, and applies it only when SPX's own
// `rundownData` came with load(), so another OGraf renderer's values are left as they were sent.
//
// ES5, for CasparCG 2.3.x's Chromium 71 (SPX can play a template there). Dependency-free, so
// scripts/spx-text.test.mjs runs it in Node.

import { numberText } from '../control/numberText.ts';
import type { SpxField, SpxTemplate } from '../model/types';

export const SPX_TEXT_SCRIPT_ID = 'noacg-spx-text';

/** The rule, as one ES5 declaration of the only name it adds: `spxTyped(fields, asText, files, keepsWord, emptiable, numbers)`
 *  returns a copy of `fields` with SPX's escaping undone once in every string value when `asText`
 *  (the template writes values as text), and in the `files` (filelist field ids) always. SPX's words
 *  for "no file" become empty in the `files`, unless the template reads the word itself
 *  (`keepsWord`) and is not `asText`. In an `asText` template, data from an SPX rundown item also
 *  names the `emptiable` fields SPX left out, as empty. In data from SPX, `numbers` (`numberFields`)
 *  has the fields to read as figures; without it none is. */
export const SPX_TYPED_JS = `var spxTyped = (function () {
  var CHARS = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#039;': "'", '&#92;': '\\\\' };
  function asTyped(value) {
    if (typeof value !== 'string') return value;
    return value
      .replace(/&(?:amp|lt|gt|quot|#039|#92);/g, function (entity) { return CHARS[entity]; })
      .replace(/<br>/g, '\\n');
  }
  var plainNumber = ${String(numberText)};
  function figure(value, kept) {
    if (typeof value !== 'string' || kept.indexOf(asTyped(value)) !== -1) return value;
    var plain = plainNumber(value);
    if (plain !== null) return plain;
    var figures = value.match(/\\d(?:[.,]?\\d|[ \\u00a0\\u202f]\\d{3}(?!\\d))*/g);
    if (!figures || figures.length !== 1 || !/,\\d+$/.test(figures[0])) return value;
    plain = plainNumber(figures[0]);
    return plain !== null && plain.indexOf('.') !== -1 ? value.replace(figures[0], plain) : value;
  }
  return function (fields, asText, files, keepsWord, emptiable, numbers) {
    var typed = {}, fromItem = asText && !!fields.epochID;
    for (var key in fields) {
      if (!Object.prototype.hasOwnProperty.call(fields, key)) continue;
      var value = fields[key], file = files.indexOf(key) !== -1;
      if (file && (asText || !keepsWord) && (value === 'none' || value === 'undefined')) typed[key] = '';
      else if (!fromItem || value !== 'undefined') typed[key] = asText || file ? asTyped(value) : value;
      if (numbers && typed[key] && Object.prototype.hasOwnProperty.call(numbers, key)) typed[key] = figure(typed[key], numbers[key]);
    }
    for (var i = 0; fromItem && i < emptiable.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(typed, emptiable[i])) typed[emptiable[i]] = '';
    }
    return typed;
  };
})();`;

/** Asking an element how it looks: `img.style.display === 'none'`, either way round. */
const LOOK = String.raw`(?:\.(?:display|visibility|transform)\b|\[\s*['"](?:display|visibility|transform)['"]\s*\]|getPropertyValue\([^)]*\))`;
const LOOK_READ = new RegExp(String.raw`${LOOK}\s*[=!]==?\s*(['"])none\1|(['"])none\2\s*[=!]==?\s*[\w$.()]*${LOOK}`, 'g');

/** Whether the template's own code reads SPX's word `none`: it compares a value with it, has a case
 *  for it or hands it to a call, as SPX's INFO_LEFT.html does. The animation region is NoaCG's own
 *  code, and asking whether an element is hidden is not reading a value. A template that hides the
 *  comparison (a constant, a regular expression) is not seen, and gets the empty value. */
export function keepsNoFileWord({ html, js }: Pick<SpxTemplate, 'html' | 'js'>): boolean {
  const own = `${html}\n${js}`
    .replace(/\/\* == ANIMATION[\s\S]*?== END ANIMATION == \*\//g, '')
    .replace(LOOK_READ, '');
  return /(?:[=!]=|\bcase|[([])\s*(['"`])none\1|(['"`])none\2\s*[=!]=/.test(own);
}

/** The ids of the fields an operator can empty in SPX: text, numbers, files, and a dropdown that
 *  offers an empty choice. */
export function emptiableFields(fields: SpxField[]): string[] {
  return fields
    .filter((f) => ['textfield', 'textarea', 'number', 'filelist'].includes(f.ftype) || (f.ftype === 'dropdown' && f.items?.some((i) => i.value === '')))
    .map((f) => f.field);
}

/** The number fields, each with the values that air as they stand though they are no plain figure:
 *  the graphic's example and what a production's cues hold (`values`). */
export function numberFields(fields: SpxField[], values: Record<string, string>[] = []): Record<string, string[]> {
  return Object.fromEntries(
    fields
      .filter((f) => f.ftype === 'number')
      .map((f) => [f.field, [...new Set([f.value, ...values.map((v) => v[f.field])])].filter((v) => typeof v === 'string' && numberText(v) !== v)]),
  );
}

/** The runtime, as the body of a classic script. `fileFields` are the ids of the template's
 *  filelist fields, whose paths are decoded whatever writer the template has. `keepsWord` is
 *  `keepsNoFileWord`, `emptiable` is `emptiableFields`, `numbers` is `numberFields`. */
export function spxTextJs(fileFields: string[] = [], keepsWord = false, emptiable: string[] = [], numbers: Record<string, string[]> = {}): string {
  // JSON inside a script element: no field id may close the tag.
  const list = (ids: unknown) => JSON.stringify(ids).replace(/</g, '\\u003c');
  return `/* SPX sends field values HTML-escaped, with a line break as <br>: hand them over as typed. */
(function () {
  var update = window.update;
  var asText = typeof window.setFieldValue === 'function';
  var FILES = ${list(fileFields)};
  if (typeof update !== 'function' || (!asText && !FILES.length && ${!Object.keys(numbers).length})) return;
${SPX_TYPED_JS.replace(/^/gm, '  ')}
  var spx = false;
  window.update = function (data) {
    var fields = data;
    if (typeof data === 'string') {
      try { fields = JSON.parse(data); } catch (e) { return update.apply(this, arguments); }
    }
    if (!fields || typeof fields !== 'object') return update.apply(this, arguments);
    spx = spx || !!fields.epochID;
    var typed = spxTyped(fields, asText, FILES, ${keepsWord}, ${list(emptiable)}, spx && ${list(numbers)});
    return update.call(this, typeof data === 'string' ? JSON.stringify(typed) : typed);
  };
})();`;
}

/** The runtime for a template without filelist fields. */
export const SPX_TEXT_JS = spxTextJs();

/** The script tag a package appends to the end of the template's body, after the template's JS. */
export function spxTextScript(template: Pick<SpxTemplate, 'fields' | 'html' | 'js'>, values?: Record<string, string>[]): string {
  const files = template.fields.filter((f) => f.ftype === 'filelist').map((f) => f.field);
  return `<script id="${SPX_TEXT_SCRIPT_ID}">\n${spxTextJs(files, keepsNoFileWord(template), emptiableFields(template.fields), numberFields(template.fields, values))}\n</script>`;
}
