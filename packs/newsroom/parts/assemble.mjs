// Writes the graphics of the News Desk set: each one's template.html, style.css and logic.js from its
// own part plus what the set shares. Run: node packs/newsroom/parts/assemble.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { LOOK, graphics } from './graphics.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, name), 'utf8').replace(/\r\n?/g, '\n');
const own = (name) => (existsSync(join(here, name)) ? read(name) : '');
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

// The animation block is NoaCG's own, so that Tune, the timeline and every playout program know it.
async function animationRegion() {
  const bundle = await rolldown({ input: join(here, '../../../src/templates/shared/animRuntime.ts'), logLevel: 'silent', platform: 'node' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  const made = await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);
  return made.emitAnimRegion;
}

const LATIN_EXT = 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF';
const face = ({ family, file, weights }, range) => `@font-face {
  font-family: "${family}";
  src: url("fonts/${file}.woff2") format("woff2");
  font-weight: ${weights};
  font-display: swap;${range ? `\n  unicode-range: ${range};` : ''}
}\n`;
const faces = (one) => face(one) + face({ ...one, file: `${one.file}-latin-ext` }, LATIN_EXT);

/** The look of the set, the same in every graphic. Creator shows each comment as the name of the value. */
export const lookCss = (look) => `/* ── The look ── */
:root {
  --accent: ${look.accent};  /* your colour */
  --alert: ${look.alert};  /* breaking news */
  --panel-bg: ${look.panel};  /* the sheet */
  --text-color: ${look.text};  /* words on the sheet */
  --text-dim: ${look.dim};  /* smaller words on the sheet */
  --font-heading: "${look.heading.family}", ${look.heading.fallback};  /* the typeface */
  --font-numeric: "${look.numeric.family}", ${look.numeric.fallback};  /* labels and numbers */
  --scale: 1;  /* size of the graphic */
  --type-scale: 1;  /* size of the words */
}

${faces(look.heading)}${look.numeric.file === look.heading.file ? '' : faces(look.numeric)}`;

export async function assemble(target, look = LOOK) {
  const emitAnimRegion = await animationRegion();
  const common = read('common.css');
  for (const g of graphics) {
    const dir = join(target, g.slug);
    mkdirSync(dir, { recursive: true });
    const fields = g.fields.map((one, i) => ({ field: `f${i}`, ...one }));
    const definition = {
      description: g.description, playserver: 'OVERLAY', playchannel: '1', playlayer: String(g.layer), webplayout: String(g.layer),
      out: 'manual', steps: '1', dataformat: 'json', uicolor: '3', DataFields: fields,
    };
    const body = read(`${g.slug}.html`).trimEnd().replace(/\{f(\d+)\}/g, (_, i) => escape(fields[i].value));
    writeFileSync(join(dir, 'template.html'), `<script>\n  window.SPXGCTemplateDefinition = ${JSON.stringify(definition, null, 2).replace(/</g, '\\u003c').replace(/\n/g, '\n  ')};\n</script>\n\n${body}\n`);
    // S(n) is a length that follows the size of the graphic, Z(n) a size of type.
    const css = (common + read(`${g.slug}.css`)).replace(/S\((-?\d+)\)/g, 'calc($1px * var(--scale))').replace(/Z\((\d+)\)/g, 'calc($1px * var(--scale) * var(--type-scale))');
    writeFileSync(join(dir, 'style.css'), `/* ${g.name}, from NoaCG's News Desk set. Edit freely: this file is yours. */\n\n${lookCss(look)}${css}`);
    const ease = { enter: 'power3.out', leave: 'power2.in' };
    const step = (name, at) => ({ name, ease: ease[at], ...g[at] });
    const region = emitAnimRegion({ version: 2, root: `.${g.slug}`, speed: 1, steps: [step('In', 'enter'), step('Out', 'leave')] });
    const parts = [read('common.js'), g.fields.some((one) => one.title.startsWith('Clock')) && read('clock.js'), g.slug === 'map' && read('map-data.js'), own(`${g.slug}.js`)];
    writeFileSync(join(dir, 'logic.js'), `${parts.filter(Boolean).join('\n')}\nvar DESK_ROOT = '.${g.slug}';\n${read('start.js')}\n${region}\n\n${read('end.js')}`);
  }
  console.log(`newsroom: ${graphics.length} graphics written`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await assemble(join(here, '..'));
