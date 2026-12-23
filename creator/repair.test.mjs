// The provider transport is a controlled fixture. The second test in author.test
// exercises the real MCP renderer and its CSS-only edit boundary.
import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { serve } from './server.mjs';
import { storage } from './storage.mjs';

test(
  'Repair a show as one proposal, keeping data, controls and saved revisions intact on stop and failure',
  { timeout: 120000 },
  async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'creator-review-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const { origin, server } = await serve({ dir });
    t.after(() => server.close());
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
    t.after(() => browser.close());
    const p = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    p.setDefaultTimeout(15000);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    const click = (name) => p.getByRole('button', { name, exact: true }).first().click();
    const repo = storage(dir);
    const calls = [];
    const pending = Promise.withResolvers();
    await p.route('**/providers', (route) =>
      route.fulfill({
        json: { agents: [{ id: 'codex', label: 'Codex', installed: true, status: 'ready' }] },
      }),
    );
    await p.route('**/author', async (route) => {
      const input = route.request().postDataJSON();
      calls.push(input);
      if (calls.length === 1) {
        await pending.promise;
        return route.abort().catch(() => {});
      }
      if (calls.length === 3) return route.fulfill({ status: 422, json: { error: 'No checked draft' } });
      return route.fulfill({
        json: {
          template: {
            ...input.template,
            js: 'unrelated',
            fields: [],
            css: input.template.css.replace('10px!important', '60px!important'),
          },
          message: 'Checked frames.',
        },
      });
    });
    await p.goto(origin);
    await click('Lower third');
    await click('Keep in draft');
    await expect(p.locator('.review')).toHaveCount(0);
    const id = (await repo.list())[0].id;
    const initial = await repo.load(id);
    const g = initial.graphics[0];
    g.template.css += '\n#f0{font-size:10px!important}';
    initial.graphics.push({
      ...g,
      id: crypto.randomUUID(),
      layer: 2,
      template: {
        ...g.template,
        name: 'Interview',
        settings: { ...g.template.settings, playlayer: '2', webplayout: '2' },
        html: g.template.html.replace(/("(?:playlayer|webplayout)": )"1"/g, '$1"2"'),
      },
    });
    initial.board = {
      version: 1,
      title: 'Studio guests',
      selector: 'Guest',
      selected: 'a',
      records: ['a', 'b', 'c', 'd', 'e'].map((id) => ({
        id,
        label: id,
        values: { person: 'Guest ' + id, private: 'excluded' },
      })),
      controls: initial.graphics.map((item, i) => ({
        graphic: item.template.name,
        group: 'On stage',
        label: 'Guest ' + i,
        fields: { f0: 'person' },
      })),
    };
    await repo.save(initial);
    const original = await repo.load(id);
    await p.reload();
    await click('Connect agent');
    await click('Allow draft tools');
    const start = async () => {
      await click('Studio pack');
      await click('Run Studio checks');
      await p.getByText('Review layouts with Codex').click({ timeout: 30000 });
      await expect(p.getByText(/first 4 of 5/)).toBeVisible();
      await click('Review and repair');
    };
    await start();
    await expect.poll(() => calls.length).toBe(1);
    await click('Stop');
    pending.resolve();
    await expect(p.getByRole('alert')).toContainText('Review stopped. No repairs were applied');
    expect(await repo.load(id)).toEqual(original);
    await start();
    await expect(p.getByRole('alert')).toContainText('No checked draft');
    expect(await repo.load(id)).toEqual(original);
    await start();
    await expect(p.locator('.review')).toContainText('Layout changes proposed for 2');
    expect(await repo.load(id)).toEqual(original);
    expect(calls.length).toBe(5);
    for (const body of calls) {
      expect(body.provider).toBe('codex');
      expect(body.reviewSamples).toEqual(['a', 'b', 'c', 'd'].map((id) => ({ f0: 'Guest ' + id })));
      expect(JSON.stringify(body)).not.toContain('excluded');
    }
    await click('Keep in draft');
    await expect(p.locator('.review')).toHaveCount(0);
    const accepted = await repo.load(id);
    expect(accepted.board).toEqual(original.board);
    expect(accepted.rev).toBe(original.rev + 1);
    for (const [i, item] of accepted.graphics.entries()) {
      const prior = original.graphics[i];
      expect(item).toEqual({
        ...prior,
        template: { ...prior.template, css: prior.template.css.replace('10px!important', '60px!important') },
      });
    }
    expect(errors).toEqual([]);
  },
);
