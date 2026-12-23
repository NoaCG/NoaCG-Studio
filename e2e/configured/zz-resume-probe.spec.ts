// Temporary probe for issue #3908, removed before landing: repeats Pause, leave, reload, Resume.
import { spawn } from 'node:child_process';
import { publishProduction } from '../_publish';
import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { clearPublishedShows, serviceRoleKey, signIn, SUPABASE_URL, wipeMyGraphics } from './_helpers';
import { openDataPanel } from '../_workspace';

test.use({ trace: 'retain-on-failure' });
const RATE = Number(process.env.PROBE_RATE ?? 1);

for (let round = 0; round < Number(process.env.PROBE_ROUNDS ?? 10); round++) test(`probe ${round}`, async ({ page }) => {
  test.setTimeout(240_000);
  const load = round % 2 ? [1, 2, 3].map(() => spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(), 200000); (function f() { const t = Date.now(); while (Date.now() - t < 50); setImmediate(f); })()'])) : [];
  try {
  const admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
  let csv = 'First line\n';
  await admin.from('system_settings').upsert({ key: 'data_tick_until', value: { until: new Date(Date.now() + 3600_000).toISOString() } });
  const sheet = `1Probe${Date.now()}`;
  await page.context().route(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[^/]+\/export/, (r) =>
    r.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: csv }));
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  await bootstrapGraphic(page, { name: 'News Strip' });
  const showId = await openProductionWithCurrent(page, `Probe ${Date.now()}`);
  const url = page.url();
  await publishProduction(page);
  await page.keyboard.press('Escape');
  await page.getByTestId('cue-connect').click();
  const review = page.getByTestId('cue-connect-menu');
  await review.getByTestId('cue-connect-link').fill(`https://docs.google.com/spreadsheets/d/${sheet}/edit#gid=0`);
  await review.getByTestId('cue-connect-read').click();
  await expect(review.getByTestId('cue-connect-row-f0')).toHaveAttribute('data-status', 'key');
  await review.getByTestId('cue-connect-confirm').click();
  const paused = async () => {
    const { data } = await admin.from('control_shows').select('sources').eq('id', showId).single();
    return ((data?.sources ?? []) as { paused?: boolean }[])[0]?.paused ?? null;
  };
  const source = async () => ((await admin.from('control_shows').select('sources').eq('id', showId).single()).data?.sources as { id: string }[] | null)?.[0]?.id;
  await expect.poll(source, { timeout: 15_000 }).toBeTruthy();
  const id = await source();

  let t0 = Date.now();
  let log: string[] = [];
  const at = () => Date.now() - t0;
  page.on('request', (r) => {
    if (!['PATCH', 'POST', 'DELETE'].includes(r.method()) || !/control_shows|\/documents/.test(r.url())) return;
    const body = r.postData() ?? '';
    log.push(`${at()} > ${r.method()} ${/documents/.test(r.url()) ? 'documents' : /is\.null/.test(r.url()) ? 'first-sources' : 'control_shows'} paused=${/"paused":\s*true/.test(body)}`);
  });
  page.on('response', async (r) => {
    if (r.request().method() === 'PATCH' && /control_shows/.test(r.url())) log.push(`${at()} < ${r.status()} ${(await r.text().catch(() => '?')).slice(0, 80)}`);
  });
  page.on('requestfailed', (r) => { if (/54\d21/.test(r.url())) log.push(`${at()} x ${r.method()} ${r.url().split('/v1/')[1]?.slice(0, 40)} ${r.failure()?.errorText}`); });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });
  const button = page.getByTestId(`source-line-${id}`).getByTestId('source-pause');
  const end = Date.now() + Number(process.env.PROBE_SECONDS ?? 120) * 1000;
  for (let i = 0; Date.now() < end; i++) {
    await openDataPanel(page);
    await expect(button).toHaveText('Pause', { timeout: 20_000 });
    await button.click();
    await expect.poll(paused, { timeout: 10_000, intervals: [20] }).toBe(true);
    await page.goto('about:blank');
    await admin.from('control_source_reads').update({ lease_until: new Date(Date.now() - 1000).toISOString() }).eq('show_id', showId);
    csv = `Line ${i}\n`;
    t0 = Date.now(); log = [];
    await page.goto(url);
    await openDataPanel(page);
    await expect(button).toHaveText('Resume', { timeout: 20_000 });
    await page.waitForTimeout(Math.random() < 0.5 ? 0 : Math.random() * 1500);
    await button.click();
    log.push(`${at()} RESUME pressed`);
    const ok = await expect.poll(paused, { timeout: 10_000 }).not.toBe(true).then(() => true, () => false);
    log.push(`${at()} row ${ok ? 'resumed' : 'STILL PAUSED'}; button now says ${await button.textContent().catch(() => '?')}`);
    console.log(ok ? `PROBE ${round}/${i} ok at ${at()}` : `PROBE ${round}/${i} LOST\n   ${log.join('\n   ')}`);
    expect(ok).toBe(true);
  }
  } finally {
    for (const child of load) child.kill();
  }
});
