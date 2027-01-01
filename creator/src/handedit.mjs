// Edits by hand: the text of an element, its typeface, size and color, and a graphic's name, written into the graphic's own
// files. Everything else in a file stays as it is, to the letter.
import fs from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'parse5';
import { writeWhole } from './history.mjs';

const STYLE = path.join('css', 'template.css');
const BEGIN = '/* Set by hand in NoaCG Creator. */';
const END = '/* End of what was set by hand. */';
const RULE = /^(.+?) \{ ([\w-]+): (.+); \}$/gm;

const attribute = (node, name) => node.attrs?.find((one) => one.name === name)?.value ?? '';
const elements = (node) => (node.childNodes ?? []).filter((child) => child.tagName);

/** A name as the browser escapes it: `\31 st` for `1st`. */
const NAME = String.raw`(?:\\[0-9a-f]{1,6} ?|\\.|[\w-]|[^\x00-\x7f])+`;
const STEP = new RegExp(String.raw`^(?:#(${NAME})|([a-z][\w-]*)((?:\.${NAME})*)(?::nth-of-type\((\d+)\))?)$`, 'i');

/** Finds the element of a selector as the preview writes them: `#f0`, or steps from an id or the body
 *  like `div.box > span.name:nth-of-type(2)`. Null when it does not name exactly one element. */
export function find(document, selector) {
  let found = null;
  for (const step of selector.split(' > ')) {
    const parts = STEP.exec(step);
    if (!parts) return null;
    const plain = (text) => text.replace(/\\(?:([0-9a-f]{1,6}) ?|(.))/gi, (_, code, sign) => (code ? String.fromCodePoint(Number.parseInt(code, 16)) : sign));
    const [, id, tag, classes, nth] = parts;
    if (id !== undefined || (!found && tag === 'body')) {
      if (found) return null;
      const all = [];
      const walk = (node) => { for (const child of elements(node)) { if (id !== undefined ? attribute(child, 'id') === plain(id) : child.tagName === 'body') all.push(child); walk(child); } };
      walk(document);
      if (all.length !== 1) return null;
      [found] = all;
      continue;
    }
    if (!found) return null;
    const alike = elements(found).filter((child) => child.tagName.toLowerCase() === tag.toLowerCase());
    const wanted = (classes.match(/\.(?:\\[0-9a-f]{1,6} ?|\\.|[^.\\])+/gi) ?? []).map((name) => plain(name.slice(1)));
    const next = nth ? alike[nth - 1] : alike.length === 1 ? alike[0] : null;
    if (!next || !wanted.every((name) => attribute(next, 'class').split(/\s+/).includes(name))) return null;
    found = next;
  }
  return found;
}

/** A file as text. One in an old encoding is refused: writing it back would spoil its other letters. */
async function read(file) {
  const bytes = await fs.readFile(file);
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { throw new Error('This graphic is saved in an old text format. Ask the agent to change it to UTF-8 first.'); }
}

const LIST = /(SPXGCTemplateDefinition\s*=\s*)(\{[\s\S]*?\})(\s*;?\s*<\/script>)/;

const escaped = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** @returns {string|null} the page with the new text, or null when that text is made by a script or holds more than text */
export function withText(html, selector, text) {
  const element = find(parse(html, { sourceCodeLocationInfo: true }), selector);
  const place = element?.sourceCodeLocation;
  if (!place?.startTag || !place.endTag || element.childNodes.some((child) => child.nodeName !== '#text')) return null;
  const next = html.slice(0, place.startTag.endOffset) + escaped(text) + html.slice(place.endTag.startOffset);
  const id = attribute(element, 'id');
  return id ? withDefault(next, id, text) : next;
}

/** A field's text is also its value in the list of fields, which every control panel starts from. */
export function withDefault(html, field, text) {
  const list = LIST.exec(html);
  if (!list) return html;
  let fields;
  try { fields = JSON.parse(list[2]).DataFields ?? []; } catch { return null; }
  const at = fields.findIndex((one) => one.field === field);
  if (at < 0) return html;
  // Only the one value is written, so the rest of the list keeps its form.
  let seen = -1;
  const names = /"field"\s*:\s*"(?:\\.|[^"\\])*"/g;
  let name;
  while ((name = names.exec(list[2]))) { seen += 1; if (seen === at) break; }
  if (!name) return null;
  const open = list[2].lastIndexOf('{', name.index);
  const value = /("value"\s*:\s*)("(?:\\.|[^"\\])*"|[^,}\s]+)/g;
  value.lastIndex = open;
  const old = value.exec(list[2]);
  if (!old) return null;
  // `<` could end the script.
  const quoted = JSON.stringify(text).replace(/</g, '\\u003c');
  const next = list[2].slice(0, old.index) + old[1] + quoted + list[2].slice(old.index + old[0].length);
  const check = JSON.parse(next).DataFields;
  if (check[at].value !== text || check.some((one, i) => i !== at && JSON.stringify(one) !== JSON.stringify(fields[i]))) return null;
  return html.slice(0, list.index) + list[1] + next + html.slice(list.index + list[1].length + list[2].length);
}

/** Sets one property for one element, in a part of the stylesheet that only Creator writes. */
export function withStyle(css, selector, property, value) {
  if (/[{};]|\*\/|\/\*/.test(selector + property + value)) throw new Error('This cannot be written into a stylesheet');
  const from = css.indexOf(BEGIN);
  const to = css.indexOf(END, from);
  const rules = new Map();
  if (from >= 0 && to >= 0) for (const [, of, name, is] of css.slice(from, to).matchAll(RULE)) rules.set(`${of}\n${name}`, is);
  rules.set(`${selector}\n${property}`, value);
  const part = [BEGIN, ...[...rules].map(([key, is]) => { const [of, name] = key.split('\n'); return `${of} { ${name}: ${is}; }`; }), END].join('\n');
  return from >= 0 && to >= 0 ? css.slice(0, from) + part + css.slice(to + END.length) : `${css.replace(/\s*$/, '')}\n\n${part}\n`;
}

/** What `withStyle` wrote for an element, or null. */
export function styleOf(css, selector, property) {
  const from = css.indexOf(BEGIN);
  if (from < 0) return null;
  for (const [, of, name, is] of css.slice(from, css.indexOf(END, from)).matchAll(RULE)) if (of === selector && name === property) return is;
  return null;
}

/** The typefaces that a stylesheet brings along. */
export const typefacesIn = (css) => [...new Set([...css.matchAll(/@font-face\s*\{[^}]*?font-family:\s*["']?([^"';}]+)/g)].map(([, name]) => name.trim()))];

/** The value that each field of the graphic starts with, by the field's name. */
export async function valuesOf(folder, entry) {
  const html = await read(path.join(folder, entry));
  return Object.fromEntries(fieldsOf(html).map(({ field, value }) => [field, value]));
}

/** The list of fields of a page, as NoaCG writes it. */
export function fieldsOf(html) {
  try { return JSON.parse(LIST.exec(html)[2]).DataFields ?? []; } catch { return []; }
}

/** Whether a page has such a list with a mistake in it. NoaCG would write an empty one over it. */
export function hasBrokenList(html) {
  if (!/SPXGCTemplateDefinition\s*=\s*\{/.test(html)) return false;
  try { JSON.parse(LIST.exec(html)[2]); return false; } catch { return true; }
}

/** The fields of a graphic, or null when its page does not hold them in a form that Creator reads. */
export async function fieldsIn(folder) {
  const pages = (await fs.readdir(folder)).filter((name) => /\.html$/i.test(name) && name !== 'controlpanel.html');
  for (const page of pages) {
    try { return JSON.parse(LIST.exec(await read(path.join(folder, page)))[2]).DataFields ?? []; } catch { /* another page, or none */ }
  }
  return null;
}

/** Gives fields the values that they start with, and shows them in the page where it shows the field
 *  as plain text. @returns {Promise<boolean>} whether anything changed */
export async function setValues(folder, entry, values) {
  const file = path.join(folder, entry);
  const before = await read(file);
  let html = before;
  for (const [field, value] of Object.entries(values)) {
    if (fieldsOf(html).find((one) => one.field === field)?.value === value) continue;
    const next = withText(html, `#${field}`, value) ?? withDefault(html, field, value);
    if (next === null) throw new Error('The fields of this graphic are not written in a form that Creator knows. Ask the agent to change it.');
    html = next;
  }
  if (html !== before) await writeWhole(file, html);
  return html !== before;
}

/** Size, typeface and color of an element where they were set by hand. */
export async function styleSet(folder, selector) {
  const css = await read(path.join(folder, STYLE)).catch(() => '');
  const size = /^calc\((\d+)px/.exec(styleOf(css, selector, 'font-size') ?? '')?.[1];
  const typeface = /^"([^"]+)"/.exec(styleOf(css, selector, 'font-family') ?? '')?.[1];
  const color = /^#[0-9a-f]{6}$/i.exec(styleOf(css, selector, 'color') ?? '')?.[0];
  return { ...(size && { size: Number(size) }), ...(typeface && { typeface }), ...(color && { color }) };
}

export async function textOf(folder, entry, selector) {
  const html = await read(path.join(folder, entry));
  const element = find(parse(html, { sourceCodeLocationInfo: true }), selector);
  const text = element?.childNodes.map((child) => child.value ?? '').join('').replace(/\s+/g, ' ').trim();
  return withText(html, selector, text ?? '') === null ? null : text;
}

export async function setText(folder, entry, selector, text) {
  const file = path.join(folder, entry);
  const next = withText(await read(file), selector, text);
  if (next === null) throw new Error('This text is not in one place in the graphic. Ask the agent to change it.');
  await writeWhole(file, next);
}

const styled = async (folder, change) => {
  const file = path.join(folder, STYLE);
  const css = await read(file).catch((error) => { throw error.code === 'ENOENT' ? new Error('This graphic has no stylesheet that Creator knows. Ask the agent to change it.') : error; });
  await writeWhole(file, change(css));
};

/** Sees to it that a graphic has this typeface.
 *  @param {(family: string, folder: string) => Promise<void>} add brings a typeface with its licence into the graphic */
export async function bringTypeface(folder, family, add) {
  if (!/^[\p{L}\p{N} -]+$/u.test(family)) throw new Error('This is not the name of a typeface');
  const css = await read(path.join(folder, STYLE)).catch(() => '');
  if (!typefacesIn(css).includes(family)) await add(family, folder);
}

export async function setTypeface(folder, selector, family, add) {
  await bringTypeface(folder, family, add);
  await styled(folder, (now) => withStyle(now, selector, 'font-family', `"${family}", Arial, sans-serif`));
}

/** @param {number} pixels at the graphic's own size, before its size settings */
export async function setSize(folder, selector, pixels) {
  if (!(pixels >= 8 && pixels <= 800)) throw new Error('This size is out of range');
  await styled(folder, (css) => withStyle(css, selector, 'font-size', `calc(${Math.round(pixels)}px * var(--scale, 1) * var(--type-scale, 1))`));
}

/** @param {string} color like #ff8800 */
export async function setColor(folder, selector, color) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('This is not a color');
  await styled(folder, (css) => withStyle(css, selector, 'color', color.toLowerCase()));
}

/** The page's title is the graphic's name. `noacg validate` names the generated files after it. */
export async function setName(folder, entry, name) {
  const file = path.join(folder, entry);
  await writeWhole(file, withName(await read(file), name));
}

/** Whether a page has this name already. */
export const isNamed = (html, name) => /<title>([^<]*)<\/title>/i.exec(html)?.[1].trim() === escaped(name);

/** The page with another name. */
export function withName(html, name) {
  const title = /(<title>)[^<]*(<\/title>)/i.exec(html);
  if (!title) throw new Error('This graphic has no name in its page. Ask the agent to change it.');
  const next = html.slice(0, title.index) + title[1] + escaped(name) + title[2] + html.slice(title.index + title[0].length);
  // The name that SPX shows. It is the first one in its list, before the fields.
  return next.replace(LIST, (all, before, list, after) => {
    const renamed = list.replace(/^(\{\s*"description"\s*:\s*)"(?:\\.|[^"\\])*"/, (_, start) => start + JSON.stringify(name).replace(/</g, '\\u003c'));
    return before + renamed + after;
  });
}
