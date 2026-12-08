import { emitCatalog, hash } from './catalog-emit.mjs';
import { readFileSync } from 'node:fs';
const base = JSON.parse(readFileSync('e2e/catalog-baseline.json', 'utf8')).variants;
const ren = { cr01: ['Classic Roll', 'Classic Roll Credits'], cr02: ['Column Roll', 'Column Roll Credits'], cr11: ['Roll of Remembrance', 'Remembrance Credits'], cr13: ['Programme Roll', 'Programme Roll Credits'] };
const emitted = await emitCatalog({ only: Object.keys(ren) });
for (const e of emitted) {
  const [a, b] = ren[e.id];
  const back = (s) => s.split(b).join(a);
  console.log(e.id, e.name, e.templateName, ['html', 'css', 'js'].map((k) => `${k}:${hash(e[k]) === base[e.id][k] ? 'same' : 'moved'}/${hash(back(e[k])) === base[e.id][k] ? 'name-only' : 'MORE'}`).join(' '));
}
