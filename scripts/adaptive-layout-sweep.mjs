// Report-only calibration of Studio's adaptive layout findings across every shipped variant.
// Run from the repo root via npm run queue -- "node scripts/adaptive-layout-sweep.mjs output.json" --cost 1
import { writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import offline from '../playwright.config.ts';

const [, , destination, ...ids] = process.argv;
if (!destination) throw Error('Provide an output JSON path, then optionally a list of variant IDs.');
const { url, env } = offline.webServer[0];
Object.assign(process.env, env);
const server = await createServer({
  logLevel: 'error',
  server: { host: '127.0.0.1', port: Number(new URL(url).port), strictPort: true, open: false, hmr: false },
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === url ? r.continue() : r.abort()));
  await page.goto(url + '/app');
  const catalogue = await page.evaluate(async () => {
    const { CATALOG } = await import('/src/templates/catalog.ts');
    return Object.entries(CATALOG).flatMap(([category, variants]) =>
      variants.map(({ id }) => ({ id, category })),
    );
  });
  const targets = catalogue.filter((t) => !ids.length || ids.includes(t.id));
  if (!targets.length || ids.some((id) => !targets.some((t) => t.id === id)))
    throw Error('Empty catalog or unknown variant ID.');
  const measured = [];
  const batchSize = 10;
  console.log('Measuring ' + targets.length + ' catalog variants');
  for (let i = 0; i < targets.length; i += batchSize) {
    const rows = await page.evaluate(
      async (batch) => {
        const { CATALOG } = await import('/src/templates/catalog.ts');
        const { benchTemplateRuntime } = await import('/src/validation/runtimeBench.ts');
        const { typeFloorFor } = await import('/src/validation/typeFloor.ts');
        return Promise.all(
          batch.map(async ({ id, category }) => {
            const template = CATALOG[category].find((v) => v.id === id).create({});
            const result = await benchTemplateRuntime(template, {
              typeFloorPx: typeFloorFor(template.type === 'bug' ? 'corner-bug' : template.type),
              fieldPaints: true,
              timeoutMs: 30000,
            });
            const findings = result.warnings.filter((item) =>
              ['bench-text-compression', 'bench-effective-size', 'bench-anchor-shift'].includes(item.rule),
            );
            const otherErrors = result.errors.map((e) => e.rule);
            const incomplete = [...result.errors, ...result.warnings].filter((e) =>
              ['bench-skipped', 'bench-timeout', 'bench-runtime'].includes(e.rule),
            );
            return { id, category, findings, otherErrors, incomplete };
          }),
        );
      },
      targets.slice(i, i + batchSize),
    );
    measured.push(...rows);
    if (i % 50 === 0 || measured.length === targets.length)
      console.log(
        measured.length +
          ' measured, ' +
          measured.filter((r) => r.findings.length).length +
          ' with fit warnings',
      );
  }
  await writeFile(destination, JSON.stringify(measured, null, 2) + '\n');
  if (measured.some((r) => r.incomplete.length))
    throw Error('Some runtime checks were incomplete. Inspect the JSON report.');
} finally {
  await browser?.close();
  await server.close();
}
