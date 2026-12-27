// Writes both cup sets: each graphic's template.html, style.css and logic.js from its own
// part plus what its set shares, so a race mark or colour is changed in one place.
// Run: node packs/duel-cup/parts/assemble.mjs
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withLogos } from './graphics.mjs';

const packs = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const races = ['', 'Terran', 'Zerg', 'Protoss', 'Random'].map((r) => ({ text: r || '-', value: r }));

function assemble(set, list, scripts) {
  const here = join(packs, set, 'parts');
  const read = (name) => readFileSync(join(here, name), 'utf8');
  const shared = ['../../duel-cup/parts/read.js', ...scripts].map(read).join('\n');
  for (const g of list) {
    const out = join(packs, set, g.slug);
    mkdirSync(out, { recursive: true });
    const fields = g.fields.map(([title, ftype, value], i) => ({
      field: `f${i}`, ftype: ftype === 'race' ? 'dropdown' : ftype, title, value, ...(ftype === 'race' ? { items: races } : ftype === 'filelist' ? { assetfolder: './images/', extension: '' } : {}),
    }));
    const definition = {
      description: g.description, playserver: 'OVERLAY', playchannel: '1', playlayer: String(g.layer), webplayout: String(g.layer),
      out: 'manual', steps: String(g.steps ?? 1), dataformat: 'json', uicolor: '3', DataFields: fields,
    };
    const holders = fields.map((f) => `  <div id="${f.field}" class="holder">${escape(f.value)}</div>`).join('\n');
    writeFileSync(join(out, 'template.html'), `<script>\n  window.SPXGCTemplateDefinition = ${JSON.stringify(definition, null, 2).replace(/\n/g, '\n  ')};\n</script>\n\n<div id="root">\n${holders}\n${read(`${g.slug}.html`).trimEnd()}\n</div>\n`);
    writeFileSync(join(out, 'style.css'), `${read('common.css')}\n${read(`${g.slug}.css`)}`);
    writeFileSync(join(out, 'logic.js'), `(function () {\n  var LOGOS = ${fields.findIndex((f) => f.ftype === 'filelist')};\n${shared}\n${read(`${g.slug}.js`)}})();\n`);
    if (existsSync(join(here, 'fonts'))) cpSync(join(here, 'fonts'), join(out, 'fonts'), { recursive: true, filter: (f) => !f.endsWith('.txt') });
  }
  console.log(`${set}: ${list.length} graphics written`);
}
assemble('duel-cup', withLogos(['match', 'bracket', 'groups']), ['common.js']);
assemble('toon-cup', withLogos(['opening', 'match', 'bracket', 'groups']), ['cast.js', 'common.js']);
