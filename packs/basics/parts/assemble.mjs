// Writes the graphics of Basics: one look, one set of shared styles and code. Creator's Basics came
// first and takes this set over later.
import '../../../scripts/lib/tsResolve.mjs';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { GRAPHICS } from './graphics.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../../..');
const { emitAnimRegion } = await import('../../../src/templates/shared/animRuntime.ts');
const { clockRuntimeJs } = await import('../../../src/templates/shared/clock.ts');
const { matchClockJs } = await import('../../../src/templates/shared/matchClock.ts');
const { ESCAPE_HTML_JS } = await import('../../../src/templates/shared/base.ts');
const { CREDITS_PARSER_JS } = await import('../../../src/templates/endCredits/shared.ts');
const { creditsMotionJs } = await import('../../../src/templates/endCredits/creditsMotion.ts');
const read = (name) => readFileSync(join(here, name), 'utf8').trimEnd();
const escape = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

export const LOOKS = [
  { name: 'Blue', accent: '#123c9c', panel: '#ffffff', ink: '#141a2c', face: ['Archivo', 'archivo', '400 900'] },
  { name: 'Black and white', accent: '#17181c', panel: '#ffffff', ink: '#17181c', face: ['Archivo', 'archivo', '400 900'] },
  { name: 'NoaCG orange', accent: '#f6a623', panel: '#ffffff', ink: '#17181c', face: ['Archivo', 'archivo', '400 900'] },
  { name: 'Green', accent: '#0c5a49', panel: '#ffffff', ink: '#13201c', face: ['Archivo', 'archivo', '400 900'] },
  { name: 'Red', accent: '#c7331e', panel: '#fff6ee', ink: '#1c1512', face: ['Outfit', 'outfit', '400 900'] },
  { name: 'Yellow on dark', accent: '#ffd21f', panel: '#17181c', ink: '#ffffff', face: ['Saira', 'saira', '400 900'] },
];
const LATIN_EXT = 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF';
// Cyrillic and Greek letters come from Inter, whichever typeface the look has.
// All files of one typeface name the same weights: a face with other weights hides the rest.
const FILES = (look) => [[look.face[1], ''], [`${look.face[1]}-latin-ext`, LATIN_EXT], ['inter-cyrillic-wght-normal', 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116'], ['inter-greek-wght-normal', 'U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF']];
export const fontFile = (name) => [join(here, 'fonts', `${name}.woff2`), join(repo, 'public/fonts', `${name}.woff2`)].find(existsSync);

const RUNTIME = {
  countdown: (root) => (root === 'countdown' ? clockRuntimeJs(root, 'f1', 'f2') : clockRuntimeJs(root, 'f2')),
  timer: () => matchClockJs('timer'),
  credits: () => [ESCAPE_HTML_JS, CREDITS_PARSER_JS, creditsMotionJs('f3')].join('\n\n'),
};

export function graphic(one, look = LOOKS[0]) {
  const root = one.root ?? one.id;
  // The field that says what stands behind the words: the credits' place says it too.
  const back = one.fields.findIndex((field) => /^Behind the /.test(field.title));
  const fields = one.fields.map((field, i) => ({ field: `f${i}`, ...field }));
  const definition = { description: one.description, playserver: 'OVERLAY', playchannel: '1', playlayer: String(one.layer), webplayout: String(one.layer), out: 'manual', steps: '1', dataformat: 'json', uicolor: '7', DataFields: fields };
  const page = read(`${one.id}.html`).replace(/\n<\/div>$/, back < 0 || one.place === `f${back}` ? '$&' : `\n  <div id="f${back}" class="noacg-data-source">{f${back}}</div>$&`).replace(/\{f(\d)\}/g, (_, n) => escape(fields[n].value)).replace(`class="${one.id}"`, `class="${one.id}"${one.place ? ` data-place="${fields[one.place.slice(1)].value.toLowerCase()}"` : ''}`);
  const style = `${read('shared.css').replace(/\.G\b/g, `.${root}`)}\n${read(`${one.id}.css`)}`
    .replace(/\bS\((\d+)\)/g, 'calc($1px * var(--scale))').replace(/\bT\((\d+)\)/g, 'calc($1px * var(--scale) * var(--type-scale))');
  const [family, , weights] = look.face;
  const css = `/* ${one.name}, from NoaCG's Basics. Edit freely: this file is yours. */
/* ── The look: three colors and a typeface. ── */
:root {
  --accent: ${look.accent};           /* your color */
  --panel-bg: ${look.panel};         /* the second plate */
  --text-color: ${look.ink};       /* letters on the second plate */
  --text-dim: var(--text-color);  /* smaller letters: the same, unless you choose another */
  --font-heading: "${family}", Arial, sans-serif;  /* the typeface */
  --font-numeric: var(--font-heading);  /* numbers that change */
  --scale: 1;                  /* size of the graphic */
  --type-scale: 1;             /* size of the text */
}
${FILES(look).map(([file, range]) => `@font-face { font-family: "${family}"; src: url("fonts/${file}.woff2") format("woff2"); font-weight: ${weights}; font-display: swap;${range ? ` unicode-range: ${range};` : ''} }`).join('\n')}
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { width: 1920px; height: 1080px; overflow: hidden; background: transparent; font-family: var(--font-heading); }
${style}
`;
  const step = (name, ease, [duration, layers, call], dynamics) => ({ name, duration, ease, ...(call && { calls: [call] }), layers, ...(dynamics && { dynamics }) });
  const region = emitAnimRegion({ version: 2, root: `.${root}`, speed: 1, steps: [step('Enter', 'power3.out', one.in, one.dynamics), step('Out', 'power3.in', one.out)], ...(one.machine && { machine: one.machine }) });
  // What the shared code calls: before and after it fits the words.
  const own = existsSync(join(here, `${one.id}.js`)) ? read(`${one.id}.js`) + (one.tall ? read('stay.js') : '') : '';
  let player = read('player.js');
  if (one.id === 'credits') player = player.replace('  basicsDress();\n  buildInTimeline();', '  creditsMotionLive = null;\n  basicsDress();\n  creditsDraw(true);\n  buildInTimeline();').replace("  gsap.killTweensOf('*');\n  buildOutTimeline();", "  gsap.killTweensOf('*');\n  creditsMotionLive = null;\n  buildOutTimeline();");
  if (one.id === 'ticker') player = player.replace('  basicsDress();\n  buildInTimeline();', '  basicsDress();\n  basicsTickerStart();\n  buildInTimeline();');
  if (one.id === 'timer') player = player.replace("  basicsDress();\n}\n\n// play()", "  if (fields.f1 != null) matchClockUpdate('f1', fields.f1);\n  basicsDress();\n}\n\n// play()");
  const dress = read('shared.js')
    .replace('  basicsInk();\n', `  var root = document.querySelector(BASICS_ROOT);\n${one.place ? `  root.setAttribute('data-place', basicsText('${one.place}').toLowerCase());\n` : ''}${back < 0 ? '' : `  var back = basicsText('f${back}').toLowerCase();\n  root.classList.toggle('is-bare', back === 'a soft shadow' || back === 'nothing');\n  root.classList.toggle('is-shaded', back === 'a soft shadow');\n`}  basicsInk();\n  if (typeof basicsBefore === 'function') basicsBefore(root);\n`)
    .replace('basicsFit(lines[i]);\n}', "basicsFit(lines[i]);\n  if (typeof basicsAfter === 'function') basicsAfter(root);\n}");
  const js = [`// ${one.name}, from NoaCG's Basics. SPX calls update(), play(), stop(), next().`, RUNTIME[one.runtime]?.(root), player, read('common.js'), own, `var BASICS_ROOT = '.${root}';\n${dress}`, region].filter(Boolean).join('\n\n') + '\n';
  return { definition, page, css, js, fonts: FILES(look).map(([file]) => file) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const one of GRAPHICS) {
    const made = graphic(one);
    const dir = join(here, '..', one.id);
    mkdirSync(join(dir, 'fonts'), { recursive: true });
    writeFileSync(join(dir, 'template.html'), `<script>\n  window.SPXGCTemplateDefinition = ${JSON.stringify(made.definition, null, 2).replace(/</g, '\\u003c').replace(/\n/g, '\n  ')};\n</script>\n\n${made.page}\n`);
    writeFileSync(join(dir, 'style.css'), made.css);
    writeFileSync(join(dir, 'logic.js'), made.js);
    for (const file of made.fonts) copyFileSync(fontFile(file), join(dir, 'fonts', `${file}.woff2`));
  }
  console.log(`basics: ${GRAPHICS.length} graphics written`);
}
