// Writes Full Court's graphics: each one's template.html, style.css and logic.js from its own part
// plus what the set shares. Run: node packs/full-court/parts/assemble.mjs
import '../../../scripts/lib/tsResolve.mjs';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { graphics } from './graphics.mjs';
import { motions } from './motion.mjs';
import { half } from './court.mjs';

const { emitAnimRegion } = await import('../../../src/templates/shared/animRuntime.ts');
const { matchClockJs } = await import('../../../src/templates/shared/matchClock.ts');

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => (existsSync(join(here, name)) ? readFileSync(join(here, name), 'utf8').trimEnd() : '');
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
// The style contract: S(n) is a length and Z(n) a text size, so that Size and Text size reach all of them.
const sized = (css) => css.replace(/S\((-?[\d.]+)\)/g, 'calc($1px * var(--scale))').replace(/Z\(([\d.]+)\)/g, 'calc($1px * var(--scale) * var(--type-scale))');

for (const g of graphics) {
  const out = join(here, '..', g.slug);
  mkdirSync(out, { recursive: true });
  const fields = g.fields.map(([title, ftype, value], i) => ({
    field: `f${i}`, ftype, title, value, ...(ftype === 'dropdown' ? { items: ['1', '2'].map((n) => ({ text: `Team ${n}`, value: n })) } : {}), ...(ftype === 'filelist' ? { assetfolder: './images/', extension: '' } : {}),
  }));
  const definition = {
    description: g.description, playserver: 'OVERLAY', playchannel: '1', playlayer: String(g.layer), webplayout: String(g.layer),
    out: 'manual', steps: '1', dataformat: 'json', uicolor: '3', DataFields: fields,
  };
  const markup = read(`${g.slug}.html`)
    .replace(/\{f(\d+)\}/g, (_, i) => escape(fields[i].value))
    .replace(/\{(left|right)-court\}/g, (_, side) => half(side, g.prefix));
  // A field that no element shows by itself is read by the code from a holder.
  const holders = fields.filter(({ field }) => !markup.includes(`id="${field}"`)).map((f, at) => {
    const i = Number(f.field.slice(1));
    return `  <div id="${f.field}" class="${g.clock?.[f.field] ?? 'noacg-data-source'}"${g.data?.[f.field] ?? ''}${g.fields[i][3] ? ` data-order='${JSON.stringify(g.fields[i][3])}'` : ''}>${escape(f.value)}</div>`;
  }).join('\n');
  writeFileSync(join(out, 'template.html'), `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${g.name}</title>
  <script src="js/gsap.min.js"></script>
  <link rel="stylesheet" href="css/template.css" />
  <script src="js/template.js"></script>
  <script id="spx-template-definition">
window.SPXGCTemplateDefinition = ${JSON.stringify(definition, null, 2)};
  </script>
</head>
<body>
<div class="${g.prefix}">
  <i class="${g.prefix}-ink1"></i><i class="${g.prefix}-ink2"></i>
${markup}
${holders}
</div>
</body>
</html>
`);
  writeFileSync(join(out, 'style.css'), `/* ${g.name}, from NoaCG's Full Court. Edit freely: this file is yours. */\n\n${sized(`${read('common.css')}\n${read(`${g.slug}.css`)}`).replaceAll('.P-', `.${g.prefix}-`).replaceAll('.P ', `.${g.prefix} `)}\n`);
  writeFileSync(join(out, 'logic.js'), [
    `// ${g.name}, from NoaCG's Full Court. SPX calls update(), play(), stop() and next().\nvar ROOT = '.${g.prefix}';`,
    read('common.js'), g.clock ? matchClockJs(g.prefix) : '', read(`${g.slug}.js`), read('start.js'),
    emitAnimRegion({ version: 2, root: `.${g.prefix}`, speed: 1, ...motions[g.slug] }),
  ].filter(Boolean).join('\n\n') + '\n');
}
console.log(`full-court: ${graphics.length} graphics written`);
