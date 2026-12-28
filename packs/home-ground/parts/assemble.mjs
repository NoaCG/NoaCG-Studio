// Writes Home Ground's graphics: each one's template.html, style.css and logic.js from its own part
// plus what the set shares. Run: node packs/home-ground/parts/assemble.mjs
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COLOURS, KITS, graphics } from './graphics.mjs';
import { bugs } from './scorebug.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, name), 'utf8');
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const items = (list) => ['', ...list].map((c) => ({ text: c || '-', value: c }));
const lists = { colour: items(COLOURS), kit: items(KITS) };
const declared = (more) => (!more ? '' : more.warnEmpty ? ` data-warn-empty="${more.warnEmpty}"` : ` data-order='${JSON.stringify(more)}'`);
const shared = `${read('../../duel-cup/parts/read.js')}\n${read('common.js')}`;

for (const g of [...graphics, ...bugs]) {
  const part = g.part ?? g.slug;
  const out = join(here, '..', g.slug);
  mkdirSync(out, { recursive: true });
  const fields = g.fields.map(([title, kind, value], i) => ({
    field: `f${g.ids?.[i] ?? i}`, ftype: lists[kind] ? 'dropdown' : kind, title, value, ...(lists[kind] ? { items: lists[kind] } : {}),
  }));
  const definition = {
    description: g.description, playserver: 'OVERLAY', playchannel: '1', playlayer: String(g.layer), webplayout: String(g.layer),
    out: 'manual', steps: String(g.steps ?? 1), dataformat: 'json', uicolor: '3', DataFields: fields,
  };
  const holders = fields.map((f, i) => `  <div id="${f.field}" ${g.clocks?.[f.field] ?? 'class="holder"'}${declared(g.fields[i][3])}>${escape(f.value)}</div>`).join('\n');
  writeFileSync(join(out, 'template.html'), `<script>\n  window.SPXGCTemplateDefinition = ${JSON.stringify(definition, null, 2).replace(/\n/g, '\n  ')};\n</script>\n\n<div id="root"${g.root ? ` ${g.root}` : ''}>\n${holders}\n${read(`${part}.html`).trimEnd()}\n</div>\n`);
  writeFileSync(join(out, 'style.css'), `${read('common.css')}\n${read(`${part}.css`)}`);
  // The bug's buttons are found on the page by name, so its code is not wrapped in a function.
  writeFileSync(join(out, 'logic.js'), g.whole ? `var LOGOS = -1;\n${shared}\n${read(`${part}.js`)}\n${g.js}` : `(function () {\n  var LOGOS = -1;\n${shared}\n${read(`${part}.js`)}})();\n`);
  cpSync(join(here, 'fonts'), join(out, 'fonts'), { recursive: true, filter: (f) => !f.endsWith('.txt') });
}
console.log(`home-ground: ${graphics.length + bugs.length} graphics written`);
