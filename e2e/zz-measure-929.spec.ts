import { test } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';
const OUT = '/tmp/claude-0/s/945355618703/scratchpad/m';
const CHUNKS = 24;
test.setTimeout(10 * 60_000);
for (let c = 0; c < CHUNKS; c++) {
  test(`chunk-${String(c).padStart(2, '0')}`, async ({ page }) => {
    await page.goto('/app');
    const out = await page.evaluate(async ({ c, n }) => {
      const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
      const bench = await __noacgImport('/src/validation/runtimeBench.ts');
      const all: Array<[string, any]> = [];
      for (const [cat, list] of Object.entries(CATALOG)) for (const v of (list as any[]) ?? []) all.push([cat, v]);
      const rows: string[] = [`#total ${all.length}`];
      for (let i = c; i < all.length; i += n) {
        const [cat, v] = all[i];
        let t;
        try { t = v.create({}); } catch (e) { rows.push(`${cat}\t${v.id}\tCREATE-FAIL ${e}`); continue; }
        try {
          const r = await bench.benchTemplateRuntime(t, { fieldPaints: true, houseContract: true, timeoutMs: 20000 });
          const hits = [...r.errors, ...r.warnings].filter((f: any) => f.rule === 'bench-field-unpainted' || f.rule === 'bench-timeout');
          rows.push(hits.length ? hits.map((w: any) => `${cat}\t${v.id}\t${w.rule} ${w.message}`).join('\n') : `${cat}\t${v.id}\tOK`);
        } catch (e) { rows.push(`${cat}\t${v.id}\tBENCH-FAIL ${e}`); }
      }
      return rows;
    }, { c, n: CHUNKS });
    mkdirSync(OUT, { recursive: true });
    writeFileSync(`${OUT}/chunk-${c}.tsv`, out.join('\n') + '\n');
  });
}
