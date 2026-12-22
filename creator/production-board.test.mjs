import test from 'node:test';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';
import offline from '../playwright.config.ts';
import { readPlan, requestFor } from './guidance.mjs';
import { readFile } from 'node:fs/promises';

test('Creator passes through the canonical dashboard guide only on request', async () => {
  const guide = await readFile(
    new URL('../cli/skill/noacg-graphic/references/production-board.md', import.meta.url),
    'utf8',
  );
  const ask = (designBoard) => requestFor({ brief: 'Prepare a talk', context: { designBoard } });
  expect(await ask(true)).toContain(guide);
  expect(await ask(false)).not.toContain(guide);
});

test(
  'one proposal or standalone board operates the same two independent cues in Studio',
  { timeout: 100000 },
  async (t) => {
    const { url, env } = offline.webServer[0];
    Object.assign(process.env, env);
    const studio = await createServer({
      logLevel: 'error',
      server: {
        host: '127.0.0.1',
        port: Number(new URL(url).port),
        open: false,
        strictPort: true,
      },
    });
    t.after(() => studio.close());
    await studio.listen();
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM || undefined,
    });
    t.after(() => browser.close());
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await p.route('**/*', (r) => (new URL(r.request().url()).origin === url ? r.continue() : r.abort()));
    await p.goto(url + '/app#/home/productions');
    const card = p.getByTestId('import-pack-card');
    await card.waitFor({ timeout: 40000 });
    const proposal = readPlan(
      JSON.stringify({
        message: 'Venue plan',
        changes: ['Bio', 'Name'].map((name, i) => ({
          create: 'custom',
          name,
          layer: i + 1,
          fields: [{ label: 'Speaker' }, { label: 'Tag', value: 'Festival' }],
          css: '.graphic-box{background:#123}',
        })),
        board: {
          version: 1,
          title: 'Venue',
          selector: 'Stage',
          selected: 'a',
          records: [
            { id: 'a', label: 'Main', values: { speaker: 'Jo' } },
            { id: 'b', label: 'Side', values: { speaker: 'Kim' } },
          ],
          controls: ['Bio', 'Name'].map((graphic) => ({
            graphic,
            label: graphic,
            group: 'Talent',
            fields: { f0: 'speaker' },
          })),
          map: {
            width: 20,
            height: 10,
            regions: [
              { id: 'a', path: 'M0 0H10V10H0Z', x: 5, y: 5, short: 'A' },
              { id: 'b', path: 'M10 0H20V10H10Z', x: 15, y: 5, short: 'B' },
            ],
          },
        },
      }),
    );
    const pack = await p.evaluate(async ({ changes, board }) => {
      const { makeDraft, newProject } = await import('/creator/changes.js');
      const { buildPack } = await import('/creator/delivery.ts');
      const blank = newProject('Venue');
      const { project } = await makeDraft(blank, changes, { board });
      const original = await makeDraft(blank, changes);
      const fromFile = await makeDraft(original.project, [], { board });
      if (JSON.stringify(fromFile.project.board) !== JSON.stringify(project.board))
        throw Error('Import changed a mapping');
      for (const action of [
        () => makeDraft(blank, [{ ...changes[0], css: 'body{background:url(https://example.org)}' }]),
        () => makeDraft(blank, [{ ...changes[0], css: '</style><script>' }]),
        () =>
          makeDraft(blank, changes, {
            board: {
              ...board,
              map: {
                ...board.map,
                regions: board.map.regions.map((r) => ({
                  ...r,
                  path: 'M0 0 H10 Z',
                })),
              },
            },
          }),
        () =>
          makeDraft(blank, changes, {
            board: {
              ...board,
              map: {
                ...board.map,
                regions: board.map.regions.map((r) => ({
                  ...r,
                  path: 'M0 0 H20 V10 H0 Z',
                })),
              },
            },
          }),
        () => buildPack({ ...project, graphics: project.graphics.slice(1) }),
      ]) {
        let rejected = false;
        try {
          await action();
        } catch {
          rejected = true;
        }
        if (!rejected) throw Error('Accepted invalid input ' + action);
      }
      return buildPack(project);
    }, proposal);
    await card.getByTestId('import-pack-file').setInputFiles({
      name: 'venue.noacgpack.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(pack)),
    });
    const board = p.getByRole('region', { name: 'Venue', exact: true });
    const click = (name) => board.getByRole('button', { name, exact: true }).click({ timeout: 10000 });
    const air = (name, f) =>
      p.frameLocator('[data-testid="program-stage"] iframe[title="' + name + '"]').locator('#' + f);
    for (const name of ['Bio', 'Name']) {
      await click('Take ' + name);
      await expect(air(name, 'f0')).toHaveText('Jo');
    }
    await click('Map · Side');
    await expect(board).toContainText('Update all (2)');
    for (const name of ['Bio', 'Name']) await expect(air(name, 'f0')).toHaveText('Jo');
    await click('Update all (2)');
    for (const name of ['Bio', 'Name']) {
      await expect(air(name, 'f0')).toHaveText('Kim');
      await expect(air(name, 'f1')).toHaveText('Festival');
      await click('Out ' + name);
    }
  },
);
