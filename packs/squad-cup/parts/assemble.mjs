// Writes Squad Cup's graphics: each one's template.html, style.css and logic.js from its own part
// plus what the set shares. Run: node packs/squad-cup/parts/assemble.mjs
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COLOURS, graphics } from './graphics.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, name), 'utf8');
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const items = ['', ...COLOURS].map((c) => ({ text: c || '-', value: c }));
const shared = `${read('../../duel-cup/parts/read.js')}\n${read('common.js')}`;

for (const g of graphics) {
  const out = join(here, '..', g.slug);
  mkdirSync(out, { recursive: true });
  const fields = g.fields.map(([title, kind, value], i) => ({
    field: `f${i}`, ftype: kind === 'colour' ? 'dropdown' : kind, title, value, ...(kind === 'colour' ? { items } : {}),
  }));
  const definition = {
    description: g.description, playserver: 'OVERLAY', playchannel: '1', playlayer: String(g.layer), webplayout: String(g.layer),
    out: 'manual', steps: String(g.steps ?? 1), dataformat: 'json', uicolor: '3', DataFields: fields,
  };
  const holders = fields.map((f) => `  <div id="${f.field}" class="holder">${escape(f.value)}</div>`).join('\n');
  writeFileSync(join(out, 'template.html'), `<script>\n  window.SPXGCTemplateDefinition = ${JSON.stringify(definition, null, 2).replace(/\n/g, '\n  ')};\n</script>\n\n<div id="root">\n${holders}\n${read(`${g.slug}.html`).trimEnd()}\n</div>\n`);
  writeFileSync(join(out, 'style.css'), `${read('common.css')}\n${read(`${g.slug}.css`)}`);
  writeFileSync(join(out, 'logic.js'), `(function () {\n  var LOGOS = -1;\n${shared}\n${read(`${g.slug}.js`)}})();\n`);
  cpSync(join(here, 'fonts'), join(out, 'fonts'), { recursive: true, filter: (f) => !f.endsWith('.txt') });
}
console.log(`squad-cup: ${graphics.length} graphics written`);
