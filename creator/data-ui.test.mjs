import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { serve } from './server.mjs';
import { storage } from './storage.mjs';

test(
  'Creator stages a keyed correction, preserves a manual field and rebuilds a Studio path',
  { timeout: 60000 },
  async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'creator-mapping-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const { server, origin } = await serve({ dir });
    t.after(() => server.close());
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
    t.after(() => browser.close());
    const p = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    p.setDefaultTimeout(7500);
    const errors = [];
    p.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    const field = (name) => p.getByLabel(name, { exact: true });
    const click = (name) => p.getByRole('button', { name, exact: true }).first().click();
    const repo = storage(dir);
    const saved = async () => repo.load((await repo.list())[0].id);
    const importJson = async (rows, reload = false) => {
      const chooser = p.waitForEvent('filechooser');
      await click(reload ? 'Reload file' : 'Import CSV / Excel / JSON');
      await (
        await chooser
      ).setFiles({
        name: 'guests.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(rows)),
      });
    };
    async function connect() {
      await click('Add');
      await click('Connect data');
    }
    async function save() {
      await click('Save data');
      await expect(p.locator('dialog')).toHaveCount(0);
    }
    const first = { ID: 'a', Name: 'Pat', Title: 'Reporter' };
    const guest = { ID: 'b', Name: 'Lee', Title: 'Producer' };
    await p.goto(origin);
    await click('Lower third');
    await click('Keep in draft');
    await expect(p.locator('.review')).toHaveCount(0);
    await connect();
    await importJson([first, guest]);
    await field('Match rows on refresh').selectOption({ label: 'By ID' });
    await field('Use row 2').check();
    await save();
    const before = await saved();
    await p.reload();
    await connect();
    await importJson([first, first], true);
    await expect(p.getByRole('alert')).toContainText('unique');
    await expect(field('Use row 2')).toBeChecked();
    await importJson([{ ...guest, Name: 'Taylor', Title: 'Anchor' }, first], true);
    await expect(field('Use row 1')).toBeChecked();
    await p.getByText('Review 2 field changes').click();
    await expect(p.locator('.cd-review')).toContainText('Lee → Taylor');
    expect((await saved()).rev).toBe(before.rev);
    await p.locator('.cd-review .cd-row').filter({ hasText: 'Producer → Anchor' }).getByRole('button').click();
    await save();
    const accepted = await saved();
    expect(accepted.tables[0].selected).toBe(before.tables[0].selected);
    expect(accepted.tables[0].links).toHaveLength(1);
    expect(accepted.graphics[0].template.fields.slice(0, 2).map((f) => f.value)).toEqual(['Taylor', 'Producer']);
    await connect();
    await importJson({ guest: { title: 'Correspondent', private: 'excluded' } });
    await field('Column for Title').selectOption({ label: 'guest.title' });
    await save();
    await p.reload();
    await click('Studio pack');
    const pending = p.waitForEvent('download');
    await click('Download Studio pack');
    const stream = await (await pending).createReadStream();
    let raw = '';
    stream.setEncoding('utf8');
    for await (const chunk of stream) raw += chunk;
    const pack = JSON.parse(raw);
    expect(pack.data.guest).toEqual({ title: 'Correspondent' });
    expect(Object.values(pack.bindings)[0].f1).toBe('guest.title');
    expect(raw).not.toContain('excluded');
    expect(errors).toEqual([]);
  },
);
