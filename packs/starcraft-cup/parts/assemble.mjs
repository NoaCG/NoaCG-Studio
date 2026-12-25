// Writes each graphic's template.html, style.css and logic.js from its own part here plus what the
// whole set shares (common.css, common.js), so a race mark or colour is changed in one place.
// Run: node packs/starcraft-cup/parts/assemble.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { graphics } from './graphics.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, name), 'utf8');
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const races = ['', 'Terran', 'Zerg', 'Protoss', 'Random'].map((r) => ({ text: r || '-', value: r }));

for (const g of graphics) {
  const out = join(here, '..', g.slug);
  mkdirSync(out, { recursive: true });
  const fields = g.fields.map(([title, ftype, value], i) => ({
    field: `f${i}`, ftype: ftype === 'race' ? 'dropdown' : ftype, title, value, ...(ftype === 'race' ? { items: races } : {}),
  }));
  const definition = {
    description: g.description, playserver: 'OVERLAY', playchannel: '1', playlayer: String(g.layer), webplayout: String(g.layer),
    out: 'manual', steps: String(g.steps ?? 1), dataformat: 'json', uicolor: '3', DataFields: fields,
  };
  const holders = fields.map((f) => `  <div id="${f.field}" class="holder">${escape(f.value)}</div>`).join('\n');
  writeFileSync(join(out, 'template.html'), `<script>\n  window.SPXGCTemplateDefinition = ${JSON.stringify(definition, null, 2).replace(/\n/g, '\n  ')};\n</script>\n\n<div id="root">\n${holders}\n${read(`${g.slug}.html`).trimEnd()}\n</div>\n`);
  writeFileSync(join(out, 'style.css'), `${read('common.css')}\n${read(`${g.slug}.css`)}`);
  writeFileSync(join(out, 'logic.js'), `(function () {\n${read('common.js')}\n${read(`${g.slug}.js`)}})();\n`);
}
console.log(`starcraft-cup: ${graphics.length} graphics written`);
