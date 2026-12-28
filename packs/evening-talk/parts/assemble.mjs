// Writes Evening Talk's graphics: each one's template.html, style.css and logic.js from its own part
// plus what the set shares. Run: node packs/evening-talk/parts/assemble.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { graphics } from './graphics.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, name), 'utf8').replace(/\r\n?/g, '\n');
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const step = (name, [duration, layers], ease) => ({ name, duration, ease, layers });

for (const g of graphics) {
  const out = join(here, '..', g.slug);
  mkdirSync(out, { recursive: true });
  const fields = g.fields.map(([title, ftype, value], i) => ({ field: `f${i}`, ftype, title, value, ...(ftype === 'filelist' && { assetfolder: './images/', extension: '' }) }));
  const definition = {
    description: g.description, playserver: 'OVERLAY', playchannel: '1', playlayer: String(g.layer), webplayout: String(g.layer),
    out: 'manual', steps: '1', dataformat: 'json', uicolor: '3', DataFields: fields,
  };
  const body = read(`${g.slug}.html`).replace(/\{f(\d)\}/g, (_, n) => escape(fields[n].value)).trimEnd();
  writeFileSync(join(out, 'template.html'), `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${g.name}</title>
  <script src="js/gsap.min.js"></script>
  <link rel="stylesheet" href="css/template.css" />
  <script src="js/template.js"></script>
  <script id="spx-template-definition" type="text/javascript">
window.SPXGCTemplateDefinition = ${JSON.stringify(definition, null, 2).replace(/</g, '\\u003c')};
</script>
</head>
<body>
${body}
</body>
</html>
`);
  // In the shared styles "P-" is the graphic's own name. S() is a size of the graphic, Z() one of its text.
  const css = `${read('common.css').replace(/\.P-/g, `.${g.slug}-`)}${read(`${g.slug}.css`)}`
    .replace(/P-cover/g, `${g.slug}-cover`)
    .replace(/\bS\((-?\d+)\)/g, 'calc($1px * var(--scale))').replace(/\bZ\((\d+)\)/g, 'calc($1px * var(--scale) * var(--type-scale))');
  writeFileSync(join(out, 'style.css'), css);
  const animation = { version: 2, root: `.${g.slug}`, speed: 1, steps: [step('Enter', g.in, 'power3.out'), step('Out', g.out, 'power3.in')] };
  const own = existsSync(join(here, `${g.slug}.js`)) ? read(`${g.slug}.js`) : '';
  const js = read('runtime.js').replace('GRAPHIC_NAME', () => g.name)
    .replace('SET_CODE', () => `var SET_ROOT = '${g.slug}';\n${own}${read('common.js')}`)
    .replace('= ANIMATION;', () => `= ${JSON.stringify(animation, null, 2)};`);
  writeFileSync(join(out, 'logic.js'), js);
}
console.log(`evening-talk: ${graphics.length} graphics written`);
