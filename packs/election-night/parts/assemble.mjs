// Writes Election Night's graphics: each one's template.html, style.css and logic.js from its own part
// plus what the set shares. Run: node packs/election-night/parts/assemble.mjs
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { graphics, kinds } from './graphics.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => (existsSync(join(here, name)) ? readFileSync(join(here, name), 'utf8') : '');
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
// The look: the same names and values in every graphic. Creator shows each comment as the label.
export const LOOK = { accent: '#252a6a', panel: '#ffffff', text: '#14162b', font: 'Manrope', file: 'manrope', weight: '200 800' };
const EXTENDED = 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF';
const face = (look, file, range = '') => `@font-face { font-family: "${look.font}"; src: url("fonts/${file}.woff2") format("woff2"); font-weight: ${look.weight}; font-display: swap;${range} }\n`;
const top = (g, look) => `/* ${g.name}, from NoaCG's Election Night. Edit freely: this file is yours. */

/* ── The look: three colours and a typeface. ── */
:root {
  --accent: ${look.accent};           /* your colour */
  --panel-bg: ${look.panel};         /* the second plate */
  --text-color: ${look.text};       /* letters on the second plate */
  --text-dim: var(--text-color);  /* smaller letters: the same, unless you choose another */
  --font-heading: "${look.font}", Arial, sans-serif;  /* the typeface */
  --font-numeric: var(--font-heading);  /* numbers that change */
  --scale: 1;                  /* size of the graphic */
  --type-scale: 1;             /* size of the text */
}

${face(look, look.file)}${face(look, `${look.file}-latin-ext`, ` unicode-range: ${EXTENDED};`)}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: 1920px; height: 1080px; overflow: hidden; background: transparent; }

`;
const sizes = (css) => css.replace(/\bS\((-?\d+)\)/g, 'calc($1px * var(--scale))').replace(/\bZ\((\d+)\)/g, 'calc($1px * var(--scale) * var(--type-scale))');
const definition = (g, fields) => ({
  description: g.description, playserver: 'OVERLAY', playchannel: '1', playlayer: String(g.layer), webplayout: String(g.layer),
  out: 'manual', steps: '1', dataformat: 'json', uicolor: '3', DataFields: fields,
});

// The fields that numbers are read from.
const NUMBERS = ['counted', 'parties', 'seats', 'together', 'candidates', 'votes', 'turnout', 'last'];

/** One graphic in one look: its page, styles and code. */
export function compose(g, look = LOOK) {
  const id = Object.fromEntries(g.fields.map(([key], i) => [key, `f${i}`]));
  const own = (text) => text.replaceAll('@root', g.slug).replaceAll('@-', `${g.slug}-`);
  const code = `${g.full ? read('full.js') : ''}${read(`${g.slug}.js`)}`;
  const fields = g.fields.map(([, title, kind, value], i) => ({
    field: `f${i}`, ftype: kinds[kind] ? 'dropdown' : kind, title, value,
    ...(kinds[kind] ? { items: kinds[kind].map((one) => ({ text: one, value: one })) } : {}), ...(kind === 'filelist' ? { assetfolder: './images/', extension: '' } : {}),
  }));
  let page = g.full ? read('full.html') : read(`${g.slug}.html`);
  page = page.replace('<!--since-->', g.since ? '<div class="@-plate"><div class="@-mask"><span id="{since}" class="@-since" data-rows="3" data-high="110" data-wide>{since}</span></div></div>' : '')
    .replace('<div class="@-chart"></div>', `<div class="@-chart"></div>${g.main ?? ''}`)
    .replace('{cross}', '<svg class="@-cross" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="43"/><path d="M33 33L67 67M67 33L33 67"/></svg>');
  for (const [key, , , value] of g.fields) page = page.replaceAll(`"{${key}}"`, `"${id[key]}"`).replaceAll(`{${key}}`, () => escape(value));
  // A field that has no words of its own on the page is only read.
  const unseen = fields.filter(({ field }) => !page.includes(`id="${field}"`)).map(({ field, value }) => `  <div id="${field}" class="noacg-data-source">${escape(value)}</div>\n`).join('');
  const html = `<script>\n  window.SPXGCTemplateDefinition = ${JSON.stringify(definition(g, fields), null, 2).replace(/</g, '\\u003c').replace(/\n/g, '\n  ')};\n</script>\n\n<div class="@root">\n${page}${unseen}</div>\n`;

  const layers = ([duration, moves], name, ease) => ({ name, duration, ease, ...(g.clock ? { calls: [{ time: name === 'Out' ? 0 : 0.8, call: name === 'Out' ? 'stopClock' : 'startClock' }] } : {}), layers: Object.fromEntries(Object.entries(moves).map(([at, one]) => [at.replace(/\{(\w+)\}/, (_, key) => id[key]), one])) });
  const anim = { version: 2, root: '.@root', speed: 1, steps: [layers(g.in, 'Enter', 'power3.out'), layers(g.out, 'Out', 'power3.in')], ...(g.clock ? { machine: JSON.parse(read('machine.json')) } : {}) };
  const [head, interpreter] = read('runtime.js').split('/*INTERPRETER*/\n');
  const names = Object.fromEntries(g.fields.map(([key], i) => [key, `f${i}`]));
  const js = `// ${g.name}, from NoaCG's Election Night. The playout program calls update(), play(), stop() and next().
var ROOT = '.@root';
var FIELD = ${JSON.stringify(names)};   // what each field is called below
var SAMPLE = ${JSON.stringify(Object.fromEntries(g.fields.filter(([key]) => NUMBERS.includes(key)).map(([key, , , value]) => [key, value])))};   // the example's own numbers

${head}// update(data): the values by field, {"f0":"...","f1":"..."}.
function update(data) {
  var fields = (typeof data === 'string') ? JSON.parse(data) : data;
  for (var key in fields) {
    var el = document.getElementById(key);
    if (el) setFieldValue(el, fields[key]);
  }${g.clock ? '\n  clockDataUpdated();' : ''}
  electionDress(true);
}

// play(): take the graphic on air. stop(): take it off.
function play() {
  gsap.killTweensOf('*');
  electionDress(false);
  buildInTimeline();
}
function stop() {
  gsap.killTweensOf('*');
  buildOutTimeline();
}
function next() { return (typeof revealNextStep === 'function') ? revealNextStep() : null; }

/* == ANIMATION (generated — the Animation panel rewrites this block) == */
// The movement as data: a step for the way in and one for the way out. Times are in seconds.
var NOACG_ANIM = ${JSON.stringify(anim, null, 2)};

${interpreter}/* == END ANIMATION == */

${code}
${g.clock ? `${read('clock.js')}\n` : ''}${read('shared.js')}`;
  return { html: own(html), css: own(top(g, look) + sizes(`${read('shared.css')}${g.full ? read('full.css') : ''}${read(`${g.slug}.css`)}`)), js: own(js) };
}

/** Writes them as the pack's folders under `into`. */
export function write(into, look = LOOK, fonts = join(here, 'fonts')) {
  for (const g of graphics) {
    const out = join(into, g.slug);
    mkdirSync(join(out, 'fonts'), { recursive: true });
    const { html, css, js } = compose(g, look);
    writeFileSync(join(out, 'template.html'), html);
    writeFileSync(join(out, 'style.css'), css);
    writeFileSync(join(out, 'logic.js'), js);
    for (const one of [look.file, `${look.file}-latin-ext`]) cpSync(join(fonts, `${one}.woff2`), join(out, 'fonts', `${one}.woff2`));
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  write(join(here, '..'));
  console.log(`election-night: ${graphics.length} graphics written`);
}
