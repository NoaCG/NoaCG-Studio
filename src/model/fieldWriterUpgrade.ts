/**
 * The guarded field writer for graphics saved before it (issue #3285).
 *
 * A graphic's JavaScript is stored in the graphic, so one made before the picture guard
 * (`pictureAddress`, graphicSourceContract.ts) keeps the writer it was made with: an unguarded
 * `setFieldValue` that sets any field value as a picture's address, or an `update()` that writes
 * each value with `innerHTML` (the blank starter, and every generated runtime before July 2026).
 * Both let a value from a feed run as script on air.
 *
 * `upgradeFieldWriter` swaps each of those EXACT texts for the current guarded writer. They are
 * fixed strings the product (or the agent contract's example) emitted, so the swap is exact: a
 * writer someone edited by even one character is left as they wrote it, and so is code that
 * declares a writer or guard of its own anywhere else. It runs wherever a
 * graphic is composed, saved or exported (`prepareOutRuntime`), so the stored code and every
 * export target carry the guarded writer, and it is idempotent: current code passes unchanged.
 */
import { fieldWriterJs, pictureAddressJs } from './graphicSourceContract';

/** The unguarded setFieldValue texts graphics were saved with, oldest first. */
const OLD_WRITERS = [
  // Generated runtimes, July to August 2026: an <img> took any value as its address.
  `// Write one field value into its element. Text fields get plain
// text (operator input never runs as HTML); an <img id="fN"> gets the value as its image path.
function setFieldValue(el, value) {
  if (el.tagName === 'IMG') {
    if (value) { el.src = value; el.style.display = ''; }
    else { el.removeAttribute('src'); el.style.display = 'none'; }  // empty = show the design's placeholder
    // The img's parent gets .has-image so the CSS can hide a placeholder mark, resize, etc.
    if (el.parentNode && el.parentNode.classList) el.parentNode.classList.toggle('has-image', !!value);
  } else {
    el.textContent = value;
  }
}`,
  // Generated runtimes from August 2026 until the guard (8 December): the same, plus SVG picture slots.
  `// Write one field value into its element. Text fields get plain
// text (operator input never runs as HTML); an <img id="fN"> gets the value as its image path.
function setFieldValue(el, value) {
  if (el.tagName === 'IMG') {
    if (value) { el.src = value; el.style.display = ''; }
    else { el.removeAttribute('src'); el.style.display = 'none'; }  // empty = show the design's placeholder
    // The img's parent gets .has-image so the CSS can hide a placeholder mark, resize, etc.
    if (el.parentNode && el.parentNode.classList) el.parentNode.classList.toggle('has-image', !!value);
  } else if (el.tagName === 'image') {
    // An SVG picture slot (an imported design's own <image> layer): swap its href. Empty
    // restores the picture the designer drew, so an untouched field changes nothing.
    if (!el.hasAttribute('data-orig-href')) el.setAttribute('data-orig-href', el.getAttribute('href') || '');
    el.setAttribute('href', value || el.getAttribute('data-orig-href'));
  } else {
    el.textContent = value;
  }
}`,
  // The agent contract's example before the guard (cli/skill/noacg-graphic/references/contract.md),
  // which agents copied verbatim into the graphics they wrote.
  `function setFieldValue(el, value) {
  if (el.tagName === 'IMG') { el.src = value || ''; el.style.display = value ? '' : 'none'; return; }
  el.textContent = value == null ? '' : String(value);
}`,
];

/** The update() loop that wrote each field with innerHTML, and the same loop through the writer. */
const UPDATE_HEAD = `function update(data) {
  var fields = (typeof data === 'string') ? JSON.parse(data) : data;
  for (var key in fields) {
    var el = document.getElementById(key);
    if (el) `;
const OLD_HTML_UPDATE = `${UPDATE_HEAD}el.innerHTML = fields[key];
  }`;
const WRITER_UPDATE = `${UPDATE_HEAD}setFieldValue(el, fields[key]);
  }`;

/** A declaration of either name, or an assignment to it: code that has its own writer or guard. */
const OWN_WRITER = /\b(?:function|var|let|const|class)\s+(?:setFieldValue|pictureAddress)\b|\b(?:setFieldValue|pictureAddress)\s*=(?!=)/;

/** Every old text the swap replaces. */
const OLD_TEXTS = [...OLD_WRITERS, OLD_HTML_UPDATE];

/** `js` with every exact old field writer swapped for the guarded one; `js` itself when none. */
export function upgradeFieldWriter(js: string): string {
  // Every old text names the writer or writes innerHTML; most code is done after these two scans.
  if (!js.includes('function setFieldValue(') && !js.includes('el.innerHTML = fields[key];')) return js;
  // A file saved on Windows is matched with Unix line breaks and handed back with its own.
  const windows = js.includes('\r\n');
  const unix = windows ? js.replace(/\r\n/g, '\n') : js;
  const upgraded = swapWriters(unix);
  if (upgraded === unix) return js;
  return windows ? upgraded.replace(/\n/g, '\r\n') : upgraded;
}

/** Whether every place `text` occurs is whole lines at the left margin, not part of a statement
 *  or a scope the author wrote around it. */
function standsAlone(js: string, text: string): boolean {
  for (let at = js.indexOf(text); at !== -1; at = js.indexOf(text, at + text.length)) {
    const end = at + text.length;
    if ((at > 0 && js[at - 1] !== '\n') || (end < js.length && js[end] !== '\n')) return false;
  }
  return true;
}

/** The start of the comment lines right above the line at `at`, so they stay with their code. */
function commentStart(js: string, at: number): number {
  while (at > 0) {
    const above = js.lastIndexOf('\n', at - 2) + 1;
    if (!js.slice(above, at - 1).startsWith('//')) break;
    at = above;
  }
  return at;
}

function swapWriters(js: string): string {
  if (!OLD_TEXTS.some((text) => js.includes(text)) || !OLD_TEXTS.every((text) => standsAlone(js, text))) return js;
  // Code that declares a writer or a guard of its own anywhere else is someone's own work: a
  // second declaration could break it, or the swapped loop could call their writer. Left alone.
  if (OWN_WRITER.test(OLD_TEXTS.reduce((rest, text) => rest.split(text).join(''), js))) return js;
  let out = js;
  for (const text of OLD_WRITERS) out = out.split(text).join(fieldWriterJs);
  if (out.includes(OLD_HTML_UPDATE)) {
    // The writer goes above the first loop that now calls it and that loop's comment, unless an
    // old writer was swapped in already.
    const at = commentStart(out, out.indexOf(OLD_HTML_UPDATE));
    const writer = out.includes(fieldWriterJs) ? '' : `${fieldWriterJs}\n\n`;
    out = out.slice(0, at) + writer + out.slice(at).split(OLD_HTML_UPDATE).join(WRITER_UPDATE);
  }
  // The guard ships once, in front of the first writer.
  const at = out.indexOf(fieldWriterJs);
  return out.slice(0, at) + `${pictureAddressJs}\n\n` + out.slice(at);
}
