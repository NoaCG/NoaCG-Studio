// Static prerender for the marketing surface (docs/PRERENDER.md), run after `vite build`: one page
// per catalog design under dist/templates/, the sitemap and robots.txt. What they say is
// scripts/catalog-pages.mjs; this only writes them.

import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hasPreview, loadCatalogEntries, robots, sitemap, writeTemplatePages } from './catalog-pages.mjs';

export * from './catalog-pages.mjs';

const distDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');

async function main() {
  const entries = await loadCatalogEntries();
  await writeTemplatePages(entries, path.join(distDir, 'templates'));
  const unpictured = entries.filter((e) => !hasPreview(e.variant)).map((e) => e.variant.id);
  if (unpictured.length) console.warn(`No preview image yet (node scripts/template-previews.mjs --missing): ${unpictured.join(', ')}`);
  await writeFile(path.join(distDir, 'sitemap.xml'), sitemap(entries), 'utf8');
  await writeFile(path.join(distDir, 'robots.txt'), robots(), 'utf8');
  console.log(`Prerendered ${entries.length} template pages + sitemap.xml + robots.txt`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
