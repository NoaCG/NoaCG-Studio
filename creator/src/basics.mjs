// Basics, the plain set that anybody can start from: names, a topic, a list, a corner mark, a title and two
// full screens. It lies in Creator itself, so it is there without the internet. Three colors and one
// typeface stand at the top of every graphic under the same names, so one choice reaches all of them.
import fs from 'node:fs';
import { GRAPHICS, SHOW } from './basics/graphics.mjs';

const text = (name) => fs.readFileSync(new URL(`./basics/${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n').trimEnd();

/** Those of NoaCG's typefaces that suit a line of text, by the name of their file on noacg.studio, and their weights. */
const TYPEFACES = {
  'Archivo': ['archivo', '400 900'], 'Big Shoulders': ['big-shoulders', '400 900'], 'DM Sans': ['dm-sans', '400 900'], 'IBM Plex Sans': ['ibm-plex-sans', '100 700'],
  'Inter': ['inter', '400 800'], 'Libre Franklin': ['libre-franklin', '400 800'], 'Manrope': ['manrope', '400 800'], 'Oswald': ['oswald', '400 700'], 'Outfit': ['outfit', '400 900'],
  'Playfair Display': ['playfair-display', '400 900'], 'Saira': ['saira', '400 900'], 'Sora': ['sora', '400 800'], 'Source Serif 4': ['source-serif-4', '400 700'], 'Space Grotesk': ['space-grotesk', '400 700'],
};
const LOOKS = [
  { name: 'Green', accent: '#0c5a49', panel: '#ffffff', ink: '#13201c', typeface: 'Archivo' },
  { name: 'Red', accent: '#e5432d', panel: '#fff6ee', ink: '#1c1512', typeface: 'Outfit' },
  { name: 'Yellow on dark', accent: '#ffd21f', panel: '#17181c', ink: '#ffffff', typeface: 'Saira' },
];
const LATIN_EXT = 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF';

const rootOf = ({ id, root = id }) => root;
const escaped = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
/** The page's own part. In the styles S() is a size that follows the graphic, and T() one of letters. */
const bodyOf = (one) => text(`${one.id}.html`).replace(/\{f(\d)\}/g, (_, n) => escaped(one.fields[n].value));
const stylesOf = (one) => `${text('shared.css').replaceAll('.G-', `.${rootOf(one)}-`)}\n${text(`${one.id}.css`)}`
  .replace(/\bS\((\d+)\)/g, 'calc($1px * var(--scale))').replace(/\bT\((\d+)\)/g, 'calc($1px * var(--scale) * var(--type-scale))');

function css(one, { accent, panel, ink, typeface }) {
  const [file, weights] = TYPEFACES[typeface];
  const face = (name, more = '') => `@font-face {\n  font-family: "${typeface}";\n  src: url("fonts/${name}.woff2") format("woff2");\n  font-weight: ${weights};\n  font-display: swap;${more}\n}`;
  return `/* ${one.name}, from NoaCG's Basics. Edit freely: this file is yours. */

/* ── The look: three colors and a typeface. ── */
:root {
  --accent: ${accent};           /* your color */
  --panel-bg: ${panel};         /* the second plate */
  --text-color: ${ink};       /* letters on the second plate */
  --text-dim: var(--text-color);  /* smaller letters: the same, unless you choose another */
  --font-heading: "${typeface}", Arial, sans-serif;  /* the typeface */
  --font-numeric: var(--font-heading);  /* numbers that change */
  --scale: 1;                  /* size of the graphic */
  --type-scale: 1;             /* size of the text */
}

${face(file)}
${face(`${file}-latin-ext`, `\n  unicode-range: ${LATIN_EXT};`)}

/* A transparent canvas: the graphic lies over the picture. */
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body {
  width: 1920px;
  height: 1080px;
  overflow: hidden;
  background: transparent;
  font-family: var(--font-heading);
}

/* ── Design ── */
${stylesOf(one)}
`;
}

function js(one) {
  const step = (name, ease, [duration, layers], call) => ({ name, duration, ease, ...(call && { calls: [call] }), layers });
  const [starts, stops] = one.clock ?? [];
  const animation = {
    version: 2, root: `.${rootOf(one)}`, speed: 1,
    steps: [step('Enter', 'power3.out', one.in, one.clock && { time: starts, call: 'startClock' }), step('Out', 'power3.in', one.out, one.clock && { time: stops, call: 'stopClock' })],
    ...(one.clock && { machine: JSON.parse(text('clock.json')) }),
  };
  return [
    `// ${one.name}, from NoaCG's Basics. SPX calls update(), play(), stop(), next().`,
    ...(one.clock ? [text('../shared/clock.js')] : []),
    text('player.js'),
    `var BASICS_ROOT = '.${rootOf(one)}';\n${text('shared.js')}`,
    ...(['list', 'names'].includes(one.id) ? [text(`${one.id}.js`)] : []),
    text('../shared/animation.js').replace('/* ANIMATION DATA */', () => `var NOACG_ANIM = ${JSON.stringify(animation, null, 2)};`),
  ].join('\n\n') + '\n';
}

function html(one) {
  const definition = {
    description: one.description, playserver: 'OVERLAY', playchannel: '1', playlayer: String(one.layer), webplayout: String(one.layer), out: 'manual', steps: '1', dataformat: 'json', uicolor: '7',
    DataFields: one.fields.map((field, i) => ({ field: `f${i}`, ...field })),
  };
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${one.name}</title>

  <!-- GSAP animation library (bundled locally: no internet needed at playout). -->
  <script src="js/gsap.min.js"></script>

  <!-- Template styles and logic. -->
  <link rel="stylesheet" href="css/template.css" />
  <script src="js/template.js"></script>

  <!-- SPX template definition: the data fields shown to the operator. -->
  <script id="spx-template-definition" type="text/javascript">
window.SPXGCTemplateDefinition = ${JSON.stringify(definition, null, 2).replaceAll('<', '\\u003c')};
</script>
</head>
<body>
${bodyOf(one)}
</body>
</html>
`;
}

/** As the window draws it before anything is made: the page and the styles, with what the script would add. */
const drawing = (one) => ({
  body: one.id !== 'list' ? bodyOf(one) : bodyOf(one).replace('<div id="list-rows"></div>', () => `<div id="list-rows">${one.fields[1].value.split('\n').map((line) => line.split(' | ').map(escaped))
    .map(([time, words]) => `<div class="list-row"><span class="list-time">${time}</span><span>${words}</span></div>`).join('')}</div>`),
  css: stylesOf(one),
});

/** The set as the list of templates shows it. */
export const BASICS = {
  id: 'basics', name: 'Basics', description: 'Eight plain graphics for any show. Type your names and pick your color.',
  looks: LOOKS, typefaces: Object.entries(TYPEFACES).map(([name, [file, weights]]) => ({ name, file, weights })),
  show: SHOW,
  graphics: GRAPHICS.map((one) => ({ type: one.type, design: `basics/${one.id}`, name: one.name, starter: true, drawing: drawing(one) })),
};

/** @param {string[]} designs which of them
 *  @param {{ accent?: string, panel?: string, ink?: string, typeface?: string }} [look] */
export function basics(designs, look = {}) {
  const wanted = { ...LOOKS[0], ...Object.fromEntries(Object.entries(look).filter(([, value]) => value !== undefined)) };
  if (!['accent', 'panel', 'ink'].every((name) => /^#[0-9a-f]{6}$/i.test(wanted[name])) || !Object.hasOwn(TYPEFACES, wanted.typeface)) throw new Error('Basics cannot take this color or typeface.');
  return GRAPHICS.filter(({ id }) => designs.includes(`basics/${id}`)).map((one) => ({ name: one.name, type: one.type, html: html(one), css: css(one, wanted), js: js(one) }));
}
