// A SPREADSHEET PROGRAM AS SMALL AS THE LIVE FILE NEEDS (src/control/liveBook.ts): opens an .xlsx, types in
// its cells, works out every formula and saves it, so a test sees what a graphic would be given. It knows the
// functions those formulas use and refuses any other. A cell that is locked cannot be typed in.
//
// Text is compared and looked up without regard to capitals, and MATCH reads * ? ~ as signs, as in Excel.

import JSZip from 'jszip';

const NA = Symbol('#N/A');
class Failed extends Error {}
const fail = (why) => { throw new Failed(why); };

const plain = (xml) => xml.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/_x([0-9a-fA-F]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const escaped = (text) => text.replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const text = (v) => (v === null ? '' : typeof v === 'boolean' ? String(v).toUpperCase() : String(v));
const alike = (a, b) => text(a).toLowerCase() === text(b).toLowerCase();
/** MATCH's own signs as a regular expression. */
const pattern = (key) => new RegExp(`^${[...key.matchAll(/~([~*?])|([*?])|([^])/gu)].map(([, literal, sign, other]) => (sign ? (sign === '*' ? '[^]*' : '[^]') : (literal ?? other).replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&'))).join('')}$`, 'iu');

/** The tokens of a formula. */
const tokens = (formula) => [...formula.matchAll(/"((?:[^"]|"")*)"|'((?:[^']|'')*)'!|(\$?[A-Z]+\$?\d+)(?![A-Z(])|([A-Z]+)\(|(\d+(?:\.\d+)?)|(<>|[&=>(),:])|(.)/g)].map((m) =>
  m[1] !== undefined ? { string: m[1].replace(/""/g, '"') }
    : m[2] !== undefined ? { tab: m[2].replace(/''/g, "'") }
      : m[3] ? { ref: m[3].replace(/\$/g, '') } : m[4] ? { call: m[4] } : m[5] ? { number: Number(m[5]) } : m[6] ? { sign: m[6] } : fail(`cannot read ${m[7]} in ${formula}`));

/** A formula as a function of a tab's name: nothing is worked out before it is asked for, as IF needs. */
function parsed(formula, cellAt) {
  const all = tokens(formula);
  let at = 0;
  const sign = (s) => all[at]?.sign === s && ((at += 1), true);
  const need = (s) => sign(s) || fail(`${s} missing in ${formula}`);
  const comparison = () => {
    const a = joined();
    if (sign('>')) { const b = joined(); return (tab) => a(tab) > b(tab); }
    for (const s of ['=', '<>']) if (sign(s)) { const b = joined(); return (tab) => alike(a(tab), b(tab)) === (s === '='); }
    return a;
  };
  const joined = () => {
    const parts = [one()];
    while (sign('&')) parts.push(one());
    return parts.length === 1 ? parts[0] : (tab) => {
      const whole = parts.map((p) => text(p(tab))).join('');
      return whole.length > 32_767 ? fail('#VALUE!') : whole;
    };
  };
  const range = (own) => {
    const from = all[at++].ref ?? fail(`a cell is missing in ${formula}`);
    const to = sign(':') ? all[at++].ref : null;
    if (to === null) return (tab) => cellAt(own ?? tab, from);
    const [, c1, r1] = /^([A-Z]+)(\d+)$/.exec(from);
    const [, c2, r2] = /^([A-Z]+)(\d+)$/.exec(to);
    if (c1 !== c2) fail('one column only');
    const cells = Array.from({ length: r2 - r1 + 1 }, (_, i) => `${c1}${Number(r1) + i}`);
    return Object.assign(() => fail('a range is no value'), { cells: (tab) => cells.map((c) => () => cellAt(own ?? tab, c)) });
  };
  const one = () => {
    const t = all[at];
    if (t === undefined) fail(`${formula} ends early`);
    if (t.string !== undefined) { at += 1; return () => t.string; }
    if (t.number !== undefined) { at += 1; return () => t.number; }
    if (t.tab !== undefined) { at += 1; return range(t.tab); }
    if (t.ref !== undefined) return range(null);
    if (sign('(')) { const inner = comparison(); need(')'); return inner; }
    if (!t.call) fail(`cannot read ${formula}`);
    at += 1;
    const args = [];
    if (!sign(')')) { do args.push(comparison()); while (sign(',')); need(')'); }
    const known = {
      IF: (tab) => (args[0](tab) ? args[1](tab) : args[2](tab)),
      AND: (tab) => args.map((a) => a(tab)).every(Boolean),
      OR: (tab) => args.map((a) => a(tab)).some(Boolean),
      NA: () => fail('#N/A'),
      ISERROR: (tab) => { try { args[0](tab); return false; } catch (e) { if (e instanceof Failed && e.message.startsWith('#')) return true; throw e; } },
      CHAR: (tab) => String.fromCharCode(args[0](tab)),
      SUBSTITUTE: (tab) => text(args[0](tab)).replaceAll(args[1](tab), () => args[2](tab)),
      MAX: (tab) => Math.max(0, ...args[0].cells(tab).map((c) => c()).filter((v) => typeof v === 'number')),
      INDEX: (tab) => (args[0].cells(tab)[args[1](tab) - 1] ?? (() => fail('#REF!')))(),
      MATCH: (tab) => {
        const key = pattern(args[0](tab));
        const found = args[1].cells(tab).findIndex((c) => key.test(text(c())));
        return found < 0 ? fail('#N/A') : found + 1;
      },
    }[t.call];
    return known ?? fail(`no ${t.call} here`);
  };
  const whole = comparison();
  if (at !== all.length) fail(`more than one value in ${formula}`);
  return whole;
}

/** Open a workbook, type `{ 'Tab!B4': 'text' }`, and save it. */
export async function typeAndSave(bytes, typed = {}) {
  const zip = await JSZip.loadAsync(bytes);
  const part = (path) => zip.file(path).async('string');
  const book = await part('xl/workbook.xml');
  const shared = [...(await part('xl/sharedStrings.xml')).matchAll(/<si><t[^>]*>([^]*?)<\/t><\/si>/g)].map((m) => plain(m[1]));
  const locks = [.../<cellXfs[^]*<\/cellXfs>/.exec(await part('xl/styles.xml'))[0].matchAll(/<xf [^>]*?(?:\/>|>([^]*?)<\/xf>)/g)].map((m) => !m[1]?.includes('locked="0"'));
  const tabs = new Map([...book.matchAll(/<sheet name="([^"]*)"/g)].map((m, i) => [plain(m[1]), `xl/worksheets/sheet${i + 1}.xml`]));
  const cells = new Map();
  const xml = new Map();
  for (const [tab, path] of tabs) {
    xml.set(tab, await part(path));
    for (const m of xml.get(tab).matchAll(/<c r="([A-Z]+\d+)" s="(\d+)"([^>]*?)(?:\/>|>([^]*?)<\/c>)/g)) {
      const formula = /<f>([^]*?)<\/f>/.exec(m[4] ?? '')?.[1];
      const v = /<v>([^]*?)<\/v>/.exec(m[4] ?? '')?.[1];
      if (formula && plain(formula).length > 8_192) fail(`${tab}!${m[1]} is longer than Excel takes`);
      cells.set(`${tab}!${m[1]}`, { locked: locks[m[2]], ...(formula ? { formula: plain(formula) } : { value: v === undefined ? null : m[3].includes('t="s"') ? shared[v] : Number(v) }) });
    }
  }
  for (const [name, value] of Object.entries(typed)) {
    const cell = cells.get(name) ?? fail(`there is no cell ${name}`);
    if (cell.locked) fail(`${name} is locked`);
    cell.value = value;
  }
  const busy = new Set();
  const cellAt = (tab, name) => {
    const at = `${tab}!${name}`;
    const cell = cells.get(at);
    if (!cell) return tabs.has(tab) ? null : fail('#REF!');
    if (cell.formula === undefined) return cell.value === NA ? fail('#N/A') : cell.value;
    if (busy.has(at)) fail(`${at} goes in a circle`);
    if (!('result' in cell)) {
      busy.add(at);
      try { cell.result = parsed(cell.formula, cellAt)(tab); } catch (e) { if (!(e instanceof Failed) || !e.message.startsWith('#')) throw e; cell.error = e.message; cell.result = null; }
      busy.delete(at);
    }
    return cell.error ? fail(cell.error) : cell.result;
  };
  for (const [tab, path] of tabs) {
    zip.file(path, xml.get(tab).replace(/<c r="([A-Z]+\d+)" s="(\d+)"[^>]*?(?:\/>|>[^]*?<\/c>)/g, (_, name, style) => {
      const cell = cells.get(`${tab}!${name}`);
      const open = `<c r="${name}" s="${style}"`;
      if (cell.formula === undefined) return cell.value === null || cell.value === '' ? `${open}/>` : cell.value === NA ? `${open} t="e"><v>#N/A</v></c>` : `${open} t="inlineStr"><is><t xml:space="preserve">${escaped(String(cell.value))}</t></is></c>`;
      const formula = `<f>${escaped(cell.formula)}</f>`;
      try {
        const v = cellAt(tab, name);
        return typeof v === 'number' ? `${open}>${formula}<v>${v}</v></c>` : `${open} t="str">${formula}<v>${escaped(text(v))}</v></c>`;
      } catch (e) {
        if (!cell.error) throw e;
        return `${open} t="e">${formula}<v>${cell.error}</v></c>`;
      }
    }));
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** What a broken formula of the person's own leaves in a cell. */
export const BROKEN = NA;
