// covers: src/export/**, src/control/**, src/assets/hiddenTime.ts
// covers: src/components/{ExportSurface.tsx,PlayoutCompatibility.tsx}
// covers: src/components/{ExportWindow,ExportSurface}.tsx
// focus

import { test, expect, type Route, type Page, type BrowserContext } from '@playwright/test';
import { bootstrapGraphic, openExportWindow, zipExportButton } from './_create';
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { relayServe, routeOrigin } from './_relay';
import { HIDEABLE } from './_hidden';
import { awaitDurableReady } from './_durable';
import { frameCss, type AppliedAppearance } from '../src/control/cueAdjust';
import { installDoor } from './_door';
import { holdKeyRepeats } from './_keys';
import { takeSettled } from './_takeSettled';
import { SHOT_FIELD, boardWithShotClock } from './_shotClock';

// This file serves documents the app does not boot; they need the door too (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

// The LOCAL-CONTROL door (offline local control, no command line): the overlay package
// bundles a localhost relay (two stdlib implementations of protocol v1) + double-click
// launchers, the panel gains a relay SEND transport, and every overlay graphic carries a
// relay RECEIVER that polls the ordered log. The server implementations are conformance-
// tested for real in scripts/local-relay.test.mjs (npm run test:local-relay); THIS spec
// drives both browser ends against an in-spec implementation of the same protocol, so the
// panel's sends and the graphic's receiver are pinned to v1 without spawning a server.

test('the overlay package ships the local-control bundle, and panel drives graphic through the relay protocol', async ({ page, context }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await openExportWindow(page);
  await page.locator('.issue', { hasText: 'HTML overlay (OBS / vMix)' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    (await zipExportButton(page)).click(),
  ]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);

  // macOS and Linux start a launcher only with its execute permission (#4160).
  for (const launcher of ['start-controller.command', 'start-controller.sh']) {
    expect(Number(zip.file(`hairline/${launcher}`)!.unixPermissions) & 0o111, launcher).toBe(0o111);
  }
  // The bundle: relay implementations, launchers per OS, the manifest.
  for (const wanted of ['relay.ps1', 'relay.py', 'Start controller.cmd', 'start-controller.command', 'start-controller.sh', 'payload.json']) {
    expect(names, wanted).toContain(`hairline/${wanted}`);
  }
  const payload = JSON.parse(await zip.file('hairline/payload.json')!.async('string'));
  expect(payload.v).toBe(1);
  expect(payload.graphics[0].file).toBe('hairline.html');

  const graphicHtml = await zip.file('hairline/hairline.html')!.async('string');
  const panelHtml = await zip.file('hairline/controlpanel.html')!.async('string');
  expect(graphicHtml).toContain('== LOCAL RELAY');
  expect(panelHtml).toContain('/relay/ping');

  // ── Drive both ends against an in-spec relay (protocol v1, same shapes the conformance
  //    harness pins on the real servers). ──
  const rows: { id: number; graphic: string; stream: string; msg: unknown }[] = [];
  let head = 0;
  const files = new Map<string, string>([
    ['hairline.html', graphicHtml],
    ['controlpanel.html', panelHtml],
  ]);
  const serve = (route: Route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/relay/ping') {
      return route.fulfill({ json: { ok: true, v: 1, head } });
    }
    if (url.pathname === '/relay/head') return route.fulfill({ json: { head } });
    if (url.pathname === '/relay/log') {
      const after = Number(url.searchParams.get('after') ?? '0');
      return route.fulfill({ json: { rows: rows.filter((r) => r.id > after).slice(0, 500), head } });
    }
    if (url.pathname === '/relay/send') {
      const body = route.request().postDataJSON() as { graphic?: string; stream?: string; msg?: unknown; items?: { graphic: string; stream?: string; msg: unknown }[] };
      const items = body.items ?? [body as { graphic: string; stream?: string; msg: unknown }];
      for (const item of items) rows.push({ id: ++head, graphic: String(item.graphic), stream: item.stream || 'program', msg: item.msg });
      return route.fulfill({ json: { head } });
    }
    const file = files.get(url.pathname.replace(/^\//, ''));
    if (file == null) return route.fulfill({ status: 404, body: 'nf' });
    return route.fulfill({ status: 200, contentType: 'text/html', body: file });
  };

  // The "OBS side": the graphic on the relay origin. Its autoplay runs on load; take it off
  // air first so the relay-driven play is unambiguous.
  const graphic = await context.newPage();
  await graphic.route('http://relay-host.local/**', serve);
  await graphic.goto('http://relay-host.local/hairline.html', { waitUntil: 'load' });
  await graphic.evaluate(() => (window as unknown as { stop(): void }).stop());
  await expect
    .poll(async () => graphic.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('0');

  // The operator side: the panel in "another browser" — a page with NO BroadcastChannel
  // reach (different Playwright context) so only the relay can carry the commands.
  const other = await context.browser()!.newContext();
  await installDoor(other);
  const panel = await other.newPage();
  await panel.route('http://relay-host.local/**', serve);
  await panel.goto('http://relay-host.local/controlpanel.html', { waitUntil: 'load' });
  await expect(panel.locator('#status')).toContainText('local relay', { timeout: 6000 });
  // Relay hosting stands the no-listener banner down (its sends are one-way into OBS).
  await panel.waitForTimeout(2800);
  await expect(panel.locator('#nolisten')).toBeHidden();

  await panel.locator('.field', { hasText: 'Name' }).locator('input[type="text"]').first().fill('Via Relay');
  await panel.getByRole('button', { name: '▶ Play' }).click();

  // The graphic's receiver polls the log and applies update + play.
  await expect(graphic.locator('#f0')).toHaveText('Via Relay', { timeout: 6000 });
  await expect
    .poll(async () => graphic.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('1');

  await panel.close();
  await other.close();
  await graphic.close();
});

test('the production controller: preview shows the cue without airing it, Take airs it, tallies follow the log', async ({ page, context }) => {
  // The exported LOCAL-CONTROL production package's operator surface (the page the launcher
  // opens): cue rundown + verbs + PREVIEW/PROGRAM monitors, everything through relay v1.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const downloading = page.waitForEvent('download');
  await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { downloadShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const tpl = variantsFor('lower-third')[0].create({});
    const { doc } = createGraphic(tpl, { name: 'Anchor Strap' });
    const show = shows.createShowNamed('Controller Show');
    shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
    const fresh0 = shows.loadShows().find((s) => s.id === show.id)!;
    // Two cues on the one graphic: Anna, then Ben (the classic lower-third rundown).
    const cue1 = fresh0.cues![0];
    shows.updateShowCue(show.id, cue1.id, { label: 'Anna', values: { f0: 'Anna Andersson' } });
    shows.addShowCue(show.id, fresh0.graphics[0].id, { label: 'Ben', values: { f0: 'Ben Bergman' } });
    const fresh = shows.loadShows().find((s) => s.id === show.id)!;
    await downloadShowZipFor(fresh, 'html-overlay');
  });

  const zip = await JSZip.loadAsync(readFileSync(await (await downloading).path()));
  // Every launcher in it can be started, each graphic's own included (#4160).
  const launchers = Object.values(zip.files).filter((f) => /\.(cmd|command|sh)$/.test(f.name));
  // One "Start controller" for the production; the graphic's own says that it is for that alone.
  expect(launchers.map((f) => f.name.replace(/^controller_show\//, '').replace(/^[^/]+\//, 'graphic/')).sort()).toEqual([
    'Start controller.cmd', 'graphic/Start only this graphic.cmd', 'graphic/start-only-this-graphic.command',
    'graphic/start-only-this-graphic.sh', 'start-controller.command', 'start-controller.sh',
  ]);
  const inner = Object.keys(zip.files).find((n) => n.endsWith('/Start only this graphic.cmd'))!;
  const innerGuide = await zip.file(inner.replace(/[^/]+$/, 'GETTING-ON-AIR.md'))!.async('string');
  expect(innerGuide).toContain('double-click **"Start only this graphic.cmd"**');
  expect(innerGuide).not.toMatch(/Start controller|start-controller/);
  for (const launcher of launchers.filter((f) => !f.name.endsWith('.cmd'))) expect(Number(launcher.unixPermissions) & 0o111, launcher.name).toBe(0o111);
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir && /\.(html|json|md)$/.test(n)) {
      files.set(n.replace(/^controller_show\//, ''), await zip.file(n)!.async('string'));
    }
  }
  expect([...files.keys()]).toContain('controller.html');
  const manifest = JSON.parse(files.get('payload.json')!) as { graphics: { file: string; source: string }[] };
  const graphicFile = manifest.graphics[0].file;
  expect([...files.keys()]).toContain(graphicFile);

  const { serve } = relayServe(files);
  const origin = 'http://ctl-host.local';

  // The "OBS side": the graphic addressed as a PROGRAM stream source — managed, so it must
  // NOT autoplay; it waits for the log.
  const air = await context.newPage();
  await routeOrigin(air, origin, serve);
  // The address is the one the package's own guide gives (#4154).
  const { source } = manifest.graphics[0];
  expect(source).toBe(`${graphicFile}?stream=program`);
  expect(files.get('GETTING-ON-AIR.md')).toContain(`http://localhost:8787/${source}`);
  expect(files.get('README.md')).toContain('?stream=program');
  // No text in the package, the graphic's own folder included, gives one that airs it by itself.
  for (const [name, text] of files) {
    if (name.endsWith('payload.json')) for (const g of (JSON.parse(text) as typeof manifest).graphics) expect(g.source, name).toMatch(/\?stream=program$/);
    if (!name.endsWith('.md')) continue;
    for (const [url] of text.matchAll(/(?:http:\/\/localhost|file:\/\/\/)\S*\.html[^\s`]*/g)) expect(url, name).toMatch(/\?stream=program$|controlpanel\.html$/);
    expect(text, name).not.toContain('Tick **Local file**');
  }
  await air.goto(`${origin}/${source}`, { waitUntil: 'load' });
  await air.waitForTimeout(600);
  expect(await air.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity)).toBe('0');

  // The controller.
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');
  await expect(ctl.locator('.cue')).toHaveCount(2);

  // → Preview: the PVW monitor's copy plays with Anna; AIR stays dark.
  await ctl.locator('.cue', { hasText: 'Anna' }).click();
  await ctl.locator('#v-preview').click();
  const pvwFrame = ctl.frameLocator('#stage-pvw iframe');
  await expect(pvwFrame.locator('#f0')).toHaveText('Anna Andersson', { timeout: 6000 });
  await expect
    .poll(async () => pvwFrame.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('1');
  await expect(ctl.locator('.cue', { hasText: 'Anna' })).toHaveClass(/on-pvw/);
  expect(await air.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity)).toBe('0');

  // ⟳ Take: the program source plays with Anna; the cue wears the red tally; the PGM
  // monitor mirrors air.
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f0')).toHaveText('Anna Andersson', { timeout: 6000 });
  await expect
    .poll(async () => air.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('1');
  await expect(ctl.locator('.cue', { hasText: 'Anna' })).toHaveClass(/on-air/);
  const pgmFrame = ctl.frameLocator('#stage-pgm iframe');
  await expect(pgmFrame.locator('#f0')).toHaveText('Anna Andersson', { timeout: 6000 });

  // Taking Ben on the same graphic REPLACES the layer (same instance, new data).
  await ctl.locator('.cue', { hasText: 'Ben' }).click();
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f0')).toHaveText('Ben Bergman', { timeout: 6000 });
  await expect(ctl.locator('.cue', { hasText: 'Ben' })).toHaveClass(/on-air/);

  // The dashboard's shared vocabulary reached the exported page too
  // (docs/PLAYOUT_DASHBOARD.md §5): every cue row states the LAYER its graphic airs on, and the
  // rundown is the only list — there is no separate layer panel on any of the three surfaces.
  await expect(ctl.locator('.cue').first().locator('.sub')).toContainText(/^L\d+ · /);
  await expect(ctl.locator('.cue').first().locator('.lay')).toHaveText(/^L\d+$/);
  // Distinct layers here, so no row wears the shared mark — and the rail's foot, which used to
  // hold the layer panel, is gone entirely.
  await expect(ctl.locator('.cue .lay.shared')).toHaveCount(0);
  await expect(ctl.locator('.rail-foot')).toHaveCount(0);

  // SPACE is Take here as well — and never while a field has focus, which is the guard that
  // matters: the cue's fields are on this same surface.
  //
  // The guard is checked by what the SPACE DID, not by what did not change: "the other cue is
  // still on air" passes on its first poll, before a broken guard's take could possibly have
  // landed, so it proves nothing (it passed with the guard deleted). A space that reaches the
  // input cannot race — a broken guard calls preventDefault and the character never arrives.
  await ctl.locator('.cue', { hasText: 'Anna' }).click();
  const field = ctl.locator('.field input').first();
  await field.click();
  await field.fill('Anna');
  await ctl.keyboard.press('Space');
  await ctl.keyboard.type('A');
  await expect(field).toHaveValue('Anna A');

  // Focus off the fields: now SPACE takes the selected cue.
  await ctl.locator('.verbs').click({ position: { x: 5, y: 5 } });
  await ctl.keyboard.press('Space');
  await expect(ctl.locator('.cue', { hasText: 'Anna' })).toHaveClass(/on-air/);

  // ■■ All out clears air.
  await ctl.locator('#v-allout').click();
  await expect
    .poll(async () => air.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity), { timeout: 6000 })
    .toBe('0');
  await expect(ctl.locator('#live-line')).toContainText('nothing on air');

  await ctl.close();
  await air.close();
});

test('the production controller: a layer holds one graphic, so a Take replaces the one that is up there (#4554)', async ({ page, context }) => {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const downloading = page.waitForEvent('download');
  await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { downloadShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const show = shows.createShowNamed('Layer Show');
    for (const [name, layer] of [['Goal', 14], ['Penalty', 14], ['Clock', 12]] as const) {
      const tpl = variantsFor('lower-third')[0].create({});
      shows.addGraphicToShow(show.id, tpl, { graphicId: createGraphic(tpl, { name }).doc!.id });
      const pool = shows.loadShows().find((s) => s.id === show.id)!;
      const g = pool.graphics.at(-1)!;
      shows.setShowGraphicLayer(show.id, g.id, layer);
      shows.updateShowCue(show.id, pool.cues!.find((c) => c.sourceId === g.id)!.id, { label: name, values: { f0: name } });
    }
    await downloadShowZipFor(shows.loadShows().find((s) => s.id === show.id)!, 'html-overlay');
  });
  const zip = await JSZip.loadAsync(readFileSync(await (await downloading).path()));
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  const { serve } = relayServe(files);
  const origin = 'http://ctl-layer.local';
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  const row = (label: string) => ctl.locator('.cue', { hasText: label });
  await expect(row('Goal').locator('.lay')).toHaveClass(/shared/);
  await expect(row('Goal').locator('.lay')).toHaveAttribute('title', /A Take of it takes House Strap 2 off air/);
  const take = async (label: string) => {
    await row(label).click();
    await ctl.locator('#v-take').click();
    await expect(row(label)).toHaveClass(/on-air/);
  };
  await take('Clock');
  await take('Goal');
  await take('Penalty');
  await expect(row('Goal')).not.toHaveClass(/on-air/);
  await expect(row('Clock')).toHaveClass(/on-air/);
  // PREVIEW is the picture the Take leaves: the staged graphic replaces its layer mate there too.
  await row('Goal').click();
  await ctl.locator('#v-preview').click();
  await expect(ctl.locator('#pvw-label')).toHaveText('Clock · Goal');
  await row('Penalty').click();
  await ctl.locator('#v-preview').click();
  await expect(ctl.locator('#pvw-label')).toHaveText('Clock · Penalty');
  // Two Takes before the relay has shown the first back: the later one stands alone. The layer starts
  // empty, because the button takes a cue that is still marked on air off instead.
  await ctl.waitForTimeout(500); // sooner it would be the second click of a double click
  await ctl.locator('#v-take').click();
  await expect(row('Penalty')).not.toHaveClass(/on-air/);
  await row('Goal').click();
  await ctl.evaluate(() => {
    document.getElementById('v-take')!.click();
    ([...document.querySelectorAll('.cue')].find((el) => el.textContent!.includes('Penalty')) as HTMLElement).click();
    document.getElementById('v-take')!.click();
  });
  await expect(row('Penalty')).toHaveClass(/on-air/);
  await expect(row('Goal')).not.toHaveClass(/on-air/);
  // Taken before the reloaded page has read what is on air: what the log says is up goes off too.
  await ctl.reload({ waitUntil: 'commit' });
  await ctl.waitForFunction(() => document.querySelectorAll('.cue').length === 3);
  await take('Goal');
  await expect(row('Penalty')).not.toHaveClass(/on-air/);
  await expect(row('Clock')).toHaveClass(/on-air/);
  await ctl.close();
});

// A PRESS ON A TAKE BUTTON THAT CHANGED UNDER IT, on the exported controller (#4915): the rule the
// production page keeps (src/control/takeTurned.ts), carried here as its source.
test('the exported controller: a press just after something else turned TAKE does nothing and says so, and a double click is one Take', async ({ page, context }) => {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const downloading = page.waitForEvent('download');
  await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { downloadShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const show = shows.createShowNamed('Late Show');
    const tpl = variantsFor('lower-third')[0].create({});
    shows.addGraphicToShow(show.id, tpl, { graphicId: createGraphic(tpl, { name: 'Guest' }).doc!.id });
    const cue = shows.loadShows().find((s) => s.id === show.id)!.cues![0];
    shows.updateShowCue(show.id, cue.id, { label: 'Guest', values: { f0: 'Guest' } });
    await downloadShowZipFor(shows.loadShows().find((s) => s.id === show.id)!, 'html-overlay');
  });
  const zip = await JSZip.loadAsync(readFileSync(await (await downloading).path()));
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  const { serve, rows } = relayServe(files);
  const origin = 'http://ctl-late.local';
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#live-line')).toContainText('nothing on air');
  const take = ctl.locator('#v-take');
  const last = ctl.locator('#feed-last');
  await ctl.locator('.cue', { hasText: 'Guest' }).click();
  await expect(ctl.locator('#pvw-label')).toHaveText('Guest');
  const cueRow = rows.find((r) => (r.msg as { t: string; cue?: string }).t === 'cue' && (r.msg as { cue?: string }).cue)!;
  const graphic = cueRow.graphic;
  const cue = (cueRow.msg as { cue: string }).cue;
  /** Another window's rows, straight into the relay's log. */
  const elsewhere = (...msgs: unknown[]) => {
    for (const msg of msgs) rows.push({ id: rows[rows.length - 1].id + 1, at: Date.now(), graphic, stream: 'program', msg });
  };
  const program = () => rows.filter((r) => r.stream === 'program').length;
  /** Click, or press SPACE, `ms` after the button's words change to `words`. */
  const pressAfterTurn = (words: string, key = false, ms = 40) => ctl.evaluate(({ words, key, ms }) => new Promise<void>((done) => {
    const button = document.getElementById('v-take')!;
    const press = () => setTimeout(() => {
      if (key) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      else button.click();
      done();
    }, ms);
    const watch = new MutationObserver(() => { if (button.textContent!.includes(words)) { watch.disconnect(); press(); } });
    watch.observe(button, { childList: true, subtree: true, characterData: true });
  }), { words, key, ms });

  // Another window takes the cue; this page's click, meant as Take, comes just after.
  let pressed = pressAfterTurn('TAKE OFF');
  elsewhere({ t: 'play' }, { t: 'cue', cue });
  await pressed;
  await ctl.waitForTimeout(400);
  expect(program(), 'the late click sent nothing').toBe(2);
  await expect(last).toContainText('Guest had just gone on air');
  // Another window takes it off; this page's SPACE, meant as Take off, must not put it back.
  pressed = pressAfterTurn('⟳ TAKE', true);
  elsewhere({ t: 'stop' }, { t: 'cue', cue: null });
  await pressed;
  await ctl.waitForTimeout(400);
  expect(program(), 'the late SPACE sent nothing').toBe(4);
  await expect(last).toContainText('changed back to Take');

  // Pressed again, it goes. This page's own Take never holds the Take off after it.
  await ctl.waitForTimeout(700);
  await take.click();
  await expect(take).toContainText('TAKE OFF');
  await ctl.waitForTimeout(400);
  await take.click();
  await expect(take).not.toContainText('TAKE OFF');
  // Nor does its own Out hold the next Take.
  await take.click();
  await expect(take).toContainText('TAKE OFF');

  // Out is never held, whatever turned the button.
  await ctl.keyboard.press('0');
  await expect(take).not.toContainText('TAKE OFF');
  await ctl.waitForTimeout(800);
  elsewhere({ t: 'play' }, { t: 'cue', cue });
  await expect(take).toContainText('TAKE OFF');
  await ctl.locator('#v-out').click();
  await expect(take).not.toContainText('TAKE OFF');

  // A double click on Take whose second click comes after the relay has answered the first.
  await ctl.waitForTimeout(800);
  const before = program();
  pressed = pressAfterTurn('TAKE OFF', false, 0);
  await take.click();
  await pressed;
  await ctl.waitForTimeout(500);
  await expect(take).toContainText('TAKE OFF');
  expect(rows.filter((r) => r.stream === 'program').slice(before).map((r) => (r.msg as { t: string }).t)).not.toContain('stop');

  // Take, Out and Take again, faster than a double click: the button says Take, so the click takes.
  await ctl.locator('#v-out').click();
  await expect(take).not.toContainText('TAKE OFF');
  let read = () => {};
  const unread = new Promise<void>((resolve) => { read = resolve; });
  const logged = (url: URL) => url.origin === origin && url.pathname === '/relay/log';
  await ctl.route(logged, async (route) => { await unread; return serve(route); });
  await ctl.waitForTimeout(500);
  const quick = program();
  await ctl.evaluate(() => {
    document.getElementById('v-take')!.click();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '0', bubbles: true }));
    document.getElementById('v-take')!.click();
  });
  await expect.poll(() => rows.filter((r) => r.stream === 'program').slice(quick).map((r) => (r.msg as { t: string }).t).filter((t) => t === 'play' || t === 'stop')).toEqual(['play', 'stop', 'play']);
  // The three come back in one read, which is one change, and this page's own: Take off goes.
  read();
  await expect(take).toContainText('TAKE OFF');
  await ctl.unroute(logged);
  await ctl.waitForTimeout(500);
  await take.click();
  await expect(take).not.toContainText('TAKE OFF');
  await take.click();
  await expect(take).toContainText('TAKE OFF');

  // SPACE held down on the focused button is one press: one Take off, and no Take after it.
  await expect(take).toBeFocused();
  await ctl.waitForTimeout(500);
  const took = program();
  await ctl.keyboard.down(' ');
  await holdKeyRepeats(ctl, 8);
  await ctl.keyboard.up(' ');
  await ctl.waitForTimeout(300);
  expect(rows.filter((r) => r.stream === 'program').slice(took).map((r) => (r.msg as { t: string }).t)).toEqual(['stop', 'cue']);
  await take.click();
  await expect(take).toContainText('TAKE OFF');

  // So is Enter (#4988), which the browser turns into a click per repeat. Each new press of it counts.
  await expect(take).toBeFocused();
  for (const sent of ['stop', 'play', 'stop', 'play']) {
    await ctl.waitForTimeout(500);
    const pressed = program();
    await ctl.keyboard.down('Enter');
    await expect(take).toContainText(sent === 'play' ? 'TAKE OFF' : '⟳ TAKE');
    // Past the double click's 0.4 s, then an odd number of repeats.
    await ctl.waitForTimeout(500);
    for (let n = 0; n < 3; n++) await ctl.keyboard.down('Enter');
    await ctl.keyboard.up('Enter');
    await ctl.waitForTimeout(300);
    expect(rows.filter((r) => r.stream === 'program').slice(pressed).map((r) => (r.msg as { t: string }).t).filter((t) => t === 'play' || t === 'stop'), 'one hold, one press').toEqual([sent]);
  }

  // A graphic that clears itself on PROGRAM turns the button too. This page's own Next that ends it does
  // not hold the next Take, though it goes off long after the press.
  type Frame = Window & { noacgMachine: { groups: { id: string; initial: string; defaultPath: string[]; transitions: object[] }[] }; noacgMachineState: () => object };
  type Page = { stageFrames: { program: Record<string, HTMLIFrameElement> }; up: boolean };
  const machineUp = (up: boolean) => ctl.evaluate((up) => { (window as unknown as Page).up = up; }, up);
  await ctl.evaluate((name) => {
    const page = window as unknown as Page;
    const frame = page.stageFrames.program[name].contentWindow as Frame;
    const main = frame.noacgMachine.groups[0];
    const [last, exit] = main.defaultPath.slice(-2);
    main.transitions.push({ trigger: 'operator', from: last, to: exit, event: 'clear' });
    page.up = true;
    frame.noacgMachineState = () => ({ groups: { [main.id]: page.up ? last : main.initial } });
  }, graphic);
  await ctl.waitForTimeout(1500);
  pressed = pressAfterTurn('⟳ TAKE', true);
  const cleared = program();
  await machineUp(false);
  await pressed;
  await ctl.waitForTimeout(300);
  expect(program(), 'SPACE as it cleared itself sent nothing').toBe(cleared);
  await expect(last).toContainText('changed back to Take');
  await ctl.waitForTimeout(700);
  await take.click();
  await expect(take).toContainText('TAKE OFF');
  await machineUp(true);
  await ctl.waitForTimeout(500);
  await ctl.locator('#v-next').click();
  await ctl.waitForTimeout(1500);
  const ended = program();
  pressed = pressAfterTurn('⟳ TAKE', true);
  await machineUp(false);
  await pressed;
  await expect.poll(program, { message: 'the Take after its own Next goes' }).toBeGreaterThan(ended);
  await expect(take).toContainText('TAKE OFF');
  await ctl.close();
});

test('the exported controller holds a cue that asks first: TAKE, SPACE and Re-take want a second, or Take in the line, and Out never waits', async ({ page, context }) => {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const downloading = page.waitForEvent('download');
  await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { downloadShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const show = shows.createShowNamed('Late Show');
    const tpl = variantsFor('lower-third')[0].create({});
    shows.addGraphicToShow(show.id, tpl, { graphicId: createGraphic(tpl, { name: 'Guest' }).doc!.id });
    const cue = shows.loadShows().find((s) => s.id === show.id)!.cues![0];
    shows.updateShowCue(show.id, cue.id, { label: 'Guest', values: { f0: 'Guest' } });
    shows.writeShowChange(show.id, (s) => ({ ...s, cues: s.cues!.map((c) => ({ ...c, askFirst: true as const })) }));
    await downloadShowZipFor(shows.loadShows().find((s) => s.id === show.id)!, 'html-overlay');
  });
  const zip = await JSZip.loadAsync(readFileSync(await (await downloading).path()));
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  const { serve, rows } = relayServe(files);
  const origin = 'http://ctl-asks.local';
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#live-line')).toContainText('nothing on air');
  await ctl.locator('.cue', { hasText: 'Guest' }).click();
  await expect(ctl.locator('#pvw-label')).toHaveText('Guest');
  const take = ctl.locator('#v-take');
  const line = ctl.locator('#ask-first');
  const plays = () => rows.filter((r) => r.stream === 'program' && (r.msg as { t: string }).t === 'play').length;
  const press = async (at: typeof take, ms: number) => {
    await at.hover();
    await ctl.mouse.down();
    await ctl.waitForTimeout(ms);
    await ctl.mouse.up();
  };
  const strike = async (key: string, ms: number) => {
    await ctl.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await ctl.keyboard.down(key);
    await ctl.waitForTimeout(ms);
    await ctl.keyboard.up(key);
  };
  await expect(take).toHaveAccessibleName(/^Hold/);
  for (const [way, run] of [['TAKE', (ms: number) => press(take, ms)], ['SPACE', (ms: number) => strike(' ', ms)]] as const) {
    await test.step(way, async () => {
      const before = plays();
      await run(150);
      await expect(line).toContainText('Hold for one second');
      await ctl.waitForTimeout(300);
      expect(plays(), 'a short press sends nothing').toBe(before);
      await run(1_250);
      await expect(take).toContainText('TAKE OFF');
      await ctl.waitForTimeout(500);
      expect(plays()).toBe(before + 1);
      await expect(take, 'the release is no press').toContainText('TAKE OFF');
      await expect(line).toBeHidden();
      await take.click();
      await expect(take, 'Out never waits').not.toContainText('TAKE OFF');
      await ctl.waitForTimeout(700);
    });
  }
  // A click with no finger or key gets the line, and its Take needs no second press.
  await take.evaluate((el: HTMLElement) => el.click());
  await expect(line).toBeVisible();
  await line.getByRole('button', { name: 'Take', exact: true }).click();
  await expect(take).toContainText('TAKE OFF');
  await ctl.waitForTimeout(500);
  const up = plays();
  await press(ctl.locator('#v-retake'), 150);
  await expect(line).toBeVisible();
  expect(plays()).toBe(up);
  await press(ctl.locator('#v-retake'), 1_250);
  await expect.poll(plays).toBe(up + 1);
  // An Out ends the question that stands.
  await press(ctl.locator('#v-retake'), 150);
  await expect(line).toBeVisible();
  await ctl.locator('#v-out').click();
  await expect(line).toBeHidden();
  await ctl.close();
});

// ── PLACE AND SIZE over the relay (docs/work-specs/playout-adjustments/spec.md, phase 1b) ──
// The overlay a package ships for an adjusted graphic shows its default from load (the bake); the
// controller's Take and ✎ Update carry the cue's own place and size on the row, which REPLACES the
// bake (rule 3); a data-only row keeps it (rule 1); a reload puts back the last one applied, an
// identity included, never the bake under it (rule 4); a graphic nobody adjusted ignores an
// appearance a row carries (the rollback rule). Read as the transform on the page's root, which is
// where the runtime puts it (control/appearanceRuntime.ts); what it paints is
// playout-adjust-documents.spec.ts.
test('an adjusted production over the relay: the bake, the Take\'s place and size, a reload, an identity, and a graphic that ignores it', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  // The seed below writes through the model's mutators: the store must have hydrated first.
  await awaitDurableReady(page);
  const built = await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { measureExportAppearances } = await __noacgImport('/src/components/home/exportAppearances.ts');
    const [first, second] = variantsFor('lower-third');
    const placed = { ...first.create({}), name: 'Placed Strap' };
    const plain = { ...second.create({}), name: 'Plain Strap' };
    const show = shows.createShowNamed('Placed Relay');
    for (const tpl of [placed, plain]) {
      const { doc } = createGraphic(tpl, { name: tpl.name });
      shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
    }
    const pool = shows.loadShows().find((s) => s.id === show.id)!;
    const strap = pool.graphics[0];
    const anna = pool.cues!.find((c) => c.sourceId === strap.id)!;
    shows.updateShowCue(show.id, anna.id, { label: 'Anna', values: { f0: 'Anna Andersson' } });
    shows.addShowCue(show.id, strap.id, { label: 'Ben', values: { f0: 'Ben Bergman' } });
    // The graphic's default: 40 px left. Ben's own: up 30 and 90 % (a size, so it is measured).
    shows.setGraphicAdjust(show.id, strap.id, { x: -40 });
    const ben = shows.loadShows().find((s) => s.id === show.id)!.cues!.find((c) => c.label === 'Ben')!;
    shows.setCueAdjust(show.id, ben.id, { y: -30, scale: 0.9 });
    const fresh = shows.loadShows().find((s) => s.id === show.id)!;
    const appearances = await measureExportAppearances(fresh, 'html-overlay');
    const zip = await buildShowZipFor(fresh, 'html-overlay', { appearances });
    return { b64: await zip.generateAsync({ type: 'base64' }), graphic: appearances!.graphics[strap.id], anna: appearances!.cues[anna.id], ben: appearances!.cues[ben.id] };
  });
  // The default bakes; Anna inherits it; Ben's exception is his own.
  expect(built.graphic.frame).toMatchObject({ dx: -40, dy: 0, s: 1 });
  expect(built.anna).toEqual(built.graphic);
  expect(built.ben.frame).toMatchObject({ dx: -40, dy: -30, s: 0.9 });

  const zip = await JSZip.loadAsync(built.b64, { base64: true });
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  }
  const manifest = JSON.parse(files.get('payload.json')!) as { graphics: { name: string; file: string }[] };
  const fileOf = (name: string) => manifest.graphics.find((g) => g.name === name)!.file;
  expect(files.get(fileOf('Plain Strap'))).not.toContain('noacgApplyAppearance');
  const { serve, rows } = relayServe(files);
  const origin = 'http://relay-placed.local';
  const transformOf = (p: Page) => p.evaluate(() => document.documentElement.style.transform);
  const css = (a: AppliedAppearance) => frameCss(a).transform;

  const air = await context.newPage();
  await routeOrigin(air, origin, serve);
  await air.goto(`${origin}/${fileOf('Placed Strap')}?stream=program`, { waitUntil: 'load' });
  // Before any Take, the file shows its default.
  expect(await transformOf(air)).toBe(css(built.graphic));
  const plainAir = await context.newPage();
  await routeOrigin(plainAir, origin, serve);
  await plainAir.goto(`${origin}/${fileOf('Plain Strap')}?stream=program`, { waitUntil: 'load' });

  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');

  // Take Ben: his row carries his place and size, which replaces the bake.
  await ctl.locator('.cue', { hasText: 'Ben' }).click();
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f0')).toHaveText('Ben Bergman', { timeout: 6000 });
  await expect.poll(() => transformOf(air)).toBe(css(built.ben));
  const update = rows.filter((r) => r.stream === 'program' && (r.msg as { t: string }).t === 'update').pop()!;
  expect((update.msg as { appearance?: unknown }).appearance).toEqual(built.ben);
  // The Plain Strap's cue carries none (rule 2: a graphic nobody adjusted sends no field).
  await ctl.locator('.cue', { hasText: 'Plain Strap' }).click();
  await ctl.locator('#v-take').click();
  await expect.poll(() => rows.filter((r) => r.graphic === 'Plain Strap' && (r.msg as { t: string }).t === 'update').length).toBeGreaterThan(0);
  expect(rows.filter((r) => r.graphic === 'Plain Strap').every((r) => !('appearance' in (r.msg as object)))).toBe(true);

  // Rule 1: a data-only row (the ± road's shape) keeps what is applied.
  const send = (graphic: string, msg: unknown) =>
    ctl.evaluate(async ({ graphic, msg }) => { await fetch('/relay/send', { method: 'POST', body: JSON.stringify({ graphic, stream: 'program', msg }) }); }, { graphic, msg });
  await send('Placed Strap', { t: 'update', data: { f1: 'Guest' } });
  await expect(air.locator('#f1')).toHaveText('Guest', { timeout: 6000 });
  expect(await transformOf(air)).toBe(css(built.ben));

  // A row that changes the face refits once the face is in: the template's fits measured the old
  // one, so the same values go to update() a second time. A colour alone moves no text: once.
  await air.evaluate(() => {
    const w = window as unknown as { update: (d: string) => void; __updates: number };
    const own = w.update;
    w.__updates = 0;
    w.update = (d: string) => { w.__updates += 1; own(d); };
  });
  const updates = () => air.evaluate(() => (window as unknown as { __updates: number }).__updates);
  const heading = '"Bebas Neue", "Arial Narrow", sans-serif';
  await send('Placed Strap', { t: 'update', data: { f1: 'Guest' }, appearance: { ...built.ben, vars: { accent: '#ff7a00' } } });
  await expect.poll(() => air.evaluate(() => document.documentElement.style.getPropertyValue('--accent'))).toBe('#ff7a00');
  await air.waitForTimeout(800);
  expect(await updates(), 'a colour: one update').toBe(1);
  await send('Placed Strap', { t: 'update', data: { f1: 'Guest' }, appearance: { ...built.ben, vars: { accent: '#ff7a00', 'font-heading': heading } } });
  await expect.poll(updates, { timeout: 6000, message: 'a face: the update, then the refit once it loaded' }).toBe(3);
  await air.waitForTimeout(800);
  expect(await updates(), 'and no more').toBe(3);
  // The refit sends the values on air, never the row that asked: a value that arrives in the same
  // poll as a face change is still on air once the face is in.
  await ctl.evaluate(async ({ heading, ben }) => {
    const post = (msg: unknown) => fetch('/relay/send', { method: 'POST', body: JSON.stringify({ graphic: 'Placed Strap', stream: 'program', msg }) });
    await post({ t: 'update', data: { f1: 'Guest' }, appearance: { ...ben, vars: { 'font-heading': heading.replace('Bebas Neue', 'Oswald') } } });
    await post({ t: 'update', data: { f1: 'Later' } });
  }, { heading, ben: built.ben });
  await expect(air.locator('#f1')).toHaveText('Later', { timeout: 6000 });
  await air.waitForTimeout(1200);
  await expect(air.locator('#f1'), 'the refit did not put the older value back').toHaveText('Later');
  // Nor an event's payload the template refused: the refit sends what the template took. The
  // template's own dispatch is stood in for here, taking 'ok' and refusing 'no' as a transition
  // or sound guard does.
  const f0 = await air.locator('#f0').textContent();
  await air.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__dispatch = w.noacgDispatch;
    w.noacgDispatch = (event: string, payload: Record<string, string>) => {
      if (event === 'ok') (w.noacgApplyPayload as (p: Record<string, string>) => void)(payload);
    };
  });
  await ctl.evaluate(async ({ heading, ben }) => {
    const post = (msg: unknown) => fetch('/relay/send', { method: 'POST', body: JSON.stringify({ graphic: 'Placed Strap', stream: 'program', msg }) });
    await post({ t: 'update', data: { f1: 'Later' }, appearance: { ...ben, vars: { 'font-heading': heading.replace('Bebas Neue', 'Anton') } } });
    await post({ t: 'event', event: 'no', payload: { f1: 'Refused' } });
    await post({ t: 'event', event: 'ok', payload: { f0: 'Accepted' } });
  }, { heading, ben: built.ben });
  await expect(air.locator('#f0')).toHaveText('Accepted', { timeout: 6000 });
  await expect.poll(() => air.evaluate(() => document.documentElement.style.getPropertyValue('--font-heading'))).toContain('Anton');
  await air.waitForTimeout(1200);
  await expect(air.locator('#f1'), 'a refused payload never airs through the refit').toHaveText('Later');
  await expect(air.locator('#f0'), 'an accepted one stays').toHaveText('Accepted');
  await air.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.noacgDispatch = w.__dispatch;
  });
  await send('Placed Strap', { t: 'update', data: { f0: f0 ?? '' } });
  await expect(air.locator('#f0')).toHaveText(f0 ?? '', { timeout: 6000 });
  // Back to the design's face for the steps below.
  await send('Placed Strap', { t: 'update', data: { f1: 'Guest' }, appearance: built.ben });
  await expect.poll(() => air.evaluate(() => document.documentElement.style.getPropertyValue('--font-heading'))).toBe('');
  // The comparison is with the face APPLIED, a bake's included, never only the rows seen: a face
  // the file put on itself, then a row back to the design's own, refits too.
  await air.evaluate((heading) => {
    (window as unknown as { noacgApplyAppearance: (a: unknown) => boolean }).noacgApplyAppearance({ v: 1, vars: { 'font-heading': heading } });
  }, heading);
  const beforeDesigned = await updates();
  await send('Placed Strap', { t: 'update', data: { f1: 'Guest' }, appearance: built.ben });
  await expect.poll(updates, { timeout: 6000, message: 'back to the design: the update, then the refit' }).toBe(beforeDesigned + 2);

  // Rule 4: a reload puts back the last one applied, read off the log, then off the baseline.
  for (let i = 0; i < 2; i++) {
    await air.reload({ waitUntil: 'load' });
    await expect(air.locator('#f0')).toHaveText('Ben Bergman', { timeout: 15_000 });
    await expect.poll(() => transformOf(air), { timeout: 15_000 }).toBe(css(built.ben));
  }

  // An identity takes the bake off too, and a reload keeps it off rather than restoring the bake.
  await send('Placed Strap', { t: 'update', data: {}, appearance: { v: 1 } });
  await expect.poll(() => transformOf(air)).toBe('');
  await air.reload({ waitUntil: 'load' });
  await expect(air.locator('#f0')).toHaveText('Ben Bergman', { timeout: 15_000 });
  await expect.poll(() => air.evaluate(() => getComputedStyle(document.documentElement).opacity), { timeout: 15_000 }).toBe('1');
  expect(await transformOf(air)).toBe('');
  // A version this build does not know is ignored; the data beside it still lands.
  await send('Placed Strap', { t: 'update', data: { f1: 'Later' }, appearance: { v: 2, frame: { dx: 5, dy: 5, s: 2, ox: 0, oy: 0 } } });
  await expect(air.locator('#f1')).toHaveText('Later', { timeout: 6000 });
  expect(await transformOf(air)).toBe('');

  // The rollback rule: a graphic exported without place and size takes the data and ignores the rest.
  await send('Plain Strap', { t: 'update', data: { f0: 'Still plain' }, appearance: built.ben });
  await expect(plainAir.locator('#f0')).toHaveText('Still plain', { timeout: 6000 });
  expect(await transformOf(plainAir)).toBe('');

  await ctl.close();
  await plainAir.close();
  await air.close();
});

test('a relay refit after a Bridge update sends the Bridge\'s value, not the relay\'s older one (#3054)', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  await awaitDurableReady(page);
  const built = await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { measureExportAppearances } = await __noacgImport('/src/components/home/exportAppearances.ts');
    const tpl = { ...variantsFor('lower-third')[0].create({}), name: 'Bridged Strap' };
    const show = shows.createShowNamed('Bridged Relay');
    const { doc } = createGraphic(tpl, { name: tpl.name });
    shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
    const strap = shows.loadShows().find((s) => s.id === show.id)!.graphics[0];
    shows.setGraphicAdjust(show.id, strap.id, { x: -40 });
    const fresh = shows.loadShows().find((s) => s.id === show.id)!;
    const appearances = await measureExportAppearances(fresh, 'html-overlay');
    const zip = await buildShowZipFor(fresh, 'html-overlay', { appearances });
    return { b64: await zip.generateAsync({ type: 'base64' }), look: appearances!.graphics[strap.id] };
  });
  const zip = await JSZip.loadAsync(built.b64, { base64: true });
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  }
  const manifest = JSON.parse(files.get('payload.json')!) as { graphics: { name: string; file: string }[] };
  const { serve } = relayServe(files);
  const origin = 'http://relay-bridge-refit.local';
  const air = await context.newPage();
  await routeOrigin(air, origin, serve);
  await air.goto(`${origin}/${manifest.graphics[0].file}?stream=program`, { waitUntil: 'load' });
  await pageStarted(air);
  const send = (msg: unknown) =>
    air.evaluate(async (msg) => { await fetch('/relay/send', { method: 'POST', body: JSON.stringify({ graphic: 'Bridged Strap', stream: 'program', msg }) }); }, msg);

  // The relay takes it; then the Bridge writes a newer value to the same field.
  await send({ t: 'update', data: { f1: 'From relay' }, appearance: built.look });
  await send({ t: 'play' });
  await expect(air.locator('#f1')).toHaveText('From relay', { timeout: 10_000 });
  await bridge(air, { v: 1, graphic: 'Bridged Strap', msgs: [{ t: 'update', data: { f1: 'From OBS' } }] });
  await expect(air.locator('#f1')).toHaveText('From OBS');

  // A relay row that changes the face and writes no f1: the refit sends what is on air.
  await air.evaluate(() => {
    const w = window as unknown as { update: (d: string) => void; __sent: Record<string, string>[] };
    const own = w.update;
    w.__sent = [];
    w.update = (d: string) => { w.__sent.push(JSON.parse(d)); own(d); };
  });
  const sent = () => air.evaluate(() => (window as unknown as { __sent: Record<string, string>[] }).__sent);
  await send({ t: 'update', data: {}, appearance: { ...built.look, vars: { 'font-heading': '"Bebas Neue", "Arial Narrow", sans-serif' } } });
  await expect.poll(() => sent().then((s) => s.length), { timeout: 10_000, message: 'the update, then the refit once the face is in' }).toBe(2);
  const refit = (await sent())[1];
  expect(refit.f1, 'the refit carries the Bridge\'s value').toBe('From OBS');
  await expect(air.locator('#f1')).toHaveText('From OBS');
  await air.close();
});

// ── BOOT RECOVERY over the relay (docs/CLOUD_PLAYOUT.md's recovery discipline, local half) ──
// A browser source reloads: OBS restarts, a machine wakes, someone refreshes the wrong window.
// The graphic used to boot at the log HEAD and come back BLANK - off air, every field at the
// design's own defaults - and stay that way until an operator happened to press something.
// Measured before the fix on this exact walk: a board aired at 89 with its clock at 9:55 came
// back invisible, reading 88 and 10:00, with nine rows sitting unread in the log.
//
// The log IS the history, so the fix is a BOUNDED replay rather than a new report channel:
// start at the last `play` for this graphic and stream, run it off air, settle, come back.

/**
 * A relay that can be made to LOSE a request, so a spec can drop one on purpose. `drop` is
 * asked for every request the source makes and answers with the path to fail, which is the
 * one thing a busy machine and a relay that has not started yet do to a fetch.
 */
function dropping(serve: (r: Route) => unknown, drop: () => string | null) {
  return (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    return path === drop() ? route.abort('failed') : serve(route);
  };
}

/** Build the Cup Tie package once and serve it over an in-spec relay. */
async function cupTiePackage(page: Page, context: BrowserContext, origin: string, drop?: () => string | null) {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const b64 = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const tpl = variantById('sb09')!.create({});      // House Match Board: 88-84, clock from 10:00
    const { doc } = createGraphic(tpl, { name: 'House Match Board' });
    const show = shows.createShowNamed('Cup Tie');
    shows.addGraphicToShow(show.id, tpl, { graphicId: doc!.id });
    const fresh0 = shows.loadShows().find((s) => s.id === show.id)!;
    shows.updateShowCue(show.id, fresh0.cues![0].id, { label: 'Kick-off' });
    const fresh = shows.loadShows().find((s) => s.id === show.id)!;
    return (await buildShowZipFor(fresh, 'html-overlay')).generateAsync({ type: 'base64' });
  });
  const zip = await JSZip.loadAsync(b64, { base64: true });
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  }
  const manifest = JSON.parse(files.get('payload.json')!) as { graphics: { file: string }[] };
  const { serve, rows } = relayServe(files);
  const air = await context.newPage();
  await routeOrigin(air, origin, drop ? dropping(serve, drop) : serve);
  await air.goto(`${origin}/${manifest.graphics[0].file}?stream=program`, { waitUntil: 'load' });
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');
  return { air, ctl, rows, files, serve };
}

/** What the reloaded source is showing: whether it is on air, and the two live values. */
const airState = (air: Page) =>
  air.evaluate(() => ({
    opacity: getComputedStyle(document.documentElement).opacity,
    score: document.querySelector('#f1')?.textContent ?? null,
    clock: document.querySelector('#f5')?.textContent ?? null,
  }));

test('a relay browser source reloaded mid-show comes back on air, with the score and the real match time', async ({ page, context }) => {
  test.setTimeout(180_000);
  const { air, ctl } = await cupTiePackage(page, context, 'http://relay-recover.local');

  // A show happens: the board airs, a goal is bumped on air, the clock starts.
  await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f5')).toHaveText('10:00', { timeout: 10_000 });
  await ctl.locator('.field', { hasText: /^F1 · / }).locator('button.step', { hasText: '+' }).click();
  await expect(air.locator('#f1')).toHaveText('89', { timeout: 10_000 });
  await ctl.locator('#editor-events').getByRole('button', { name: '⚡ Start clock' }).click();
  await expect(air.locator('#f5')).toHaveText('9:55', { timeout: 20_000 });

  // THE RELOAD - and nothing else. No operator touches anything after this point.
  const at = Date.now();
  await air.reload({ waitUntil: 'load' });
  // The receiver HIDES the page only once its relay fetch has answered, so right after `load`
  // the root still reads opacity 1 over the design's own defaults (88, 10:00) - a poll on the
  // opacity alone passed at once and read the pre-replay picture whenever the fetch was slower
  // than the first sample (measured under a busy machine). Wait for the RECOVERED value, which
  // is the thing under test, then for the page to be back on air.
  await expect
    .poll(() => airState(air).then((s) => s.score), { timeout: 15_000, message: 'the goal must survive the reload' })
    .toBe('89');
  await expect.poll(() => airState(air).then((s) => s.opacity), { timeout: 15_000 }).toBe('1');
  const back = await airState(air);

  expect(back.score, 'the goal must survive the reload').toBe('89');
  // The clock kept running: it reads later than it did before the reload, by about the wall
  // time that passed. Asserting a fixed string here would be asserting the clock had STOPPED.
  const elapsed = (Date.now() - at) / 1000;
  const behind = (t: string) => 10 * 60 - ((parseInt(t.split(':')[0], 10) || 0) * 60 + (parseInt(t.split(':')[1], 10) || 0));
  expect(behind(back.clock!)).toBeGreaterThanOrEqual(5);          // never back at the 10:00 seed
  expect(behind(back.clock!)).toBeLessThanOrEqual(5 + elapsed + 2);

  await ctl.close();
  await air.close();
});

/** A page on a production of countdowns, opened on a log written by hand. */
async function countdownPackage(page: Page, context: BrowserContext, origin: string) {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const b64 = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const show = shows.createShowNamed('Countdowns');
    for (const [id, name] of [['gt01', 'Clean Clock'], ['ss04', 'House Hold']]) {
      const tpl = variantById(id)!.create({});
      shows.addGraphicToShow(show.id, tpl, { graphicId: createGraphic(tpl, { name }).doc!.id });
    }
    return (await buildShowZipFor(shows.loadShows().find((s) => s.id === show.id)!, 'html-overlay')).generateAsync({ type: 'base64' });
  });
  const zip = await JSZip.loadAsync(b64, { base64: true });
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  }
  const manifest = JSON.parse(files.get('payload.json')!) as { graphics: { name: string; file: string }[] };
  const { serve, rows } = relayServe(files);
  const open = async (graphic: string) => {
    const air = await context.newPage();
    await routeOrigin(air, origin, serve);
    await air.goto(`${origin}/${manifest.graphics.find((g) => g.name === graphic)!.file}?stream=program`, { waitUntil: 'load' });
    return air;
  };
  return { open, rows };
}

test('a countdown on air comes back at the time it has reached, not at its full length (#4156)', async ({ page, context }) => {
  test.setTimeout(120_000);
  const { open, rows } = await countdownPackage(page, context, 'http://relay-countdown.local');

  /** The log of one airing, each row sent so many seconds ago, and what a page opened on it reads. */
  const reads = async (graphic: string, clock: string, sent: [number, unknown][]) => {
    const began = Date.now();
    rows.length = 0;
    // An earlier row by another graphic, so the airing is not the start of the log.
    rows.push({ id: 1, at: began - 9e6, graphic: 'Other', stream: 'program', msg: { t: 'play' } });
    for (const [ago, msg] of sent) rows.push({ id: rows.length + 1, at: began - ago * 1000, graphic, stream: 'program', msg });
    const air = await open(graphic);
    await expect.poll(() => air.evaluate(() => document.documentElement.style.opacity), { timeout: 15_000 }).toBe('0');
    await expect.poll(() => air.evaluate(() => document.documentElement.style.opacity), { timeout: 15_000 }).not.toBe('0');
    const seconds = () => air.evaluate((c) => {
      const [m, s] = document.querySelector(c)!.textContent!.split(':').map(Number);
      return m * 60 + s;
    }, clock);
    const left = await seconds();
    const since = (Date.now() - began) / 1000;
    expect(await air.evaluate(() => Math.abs(Date.now() - performance.timeOrigin - performance.now()) < 5000), 'the page has the real time back').toBe(true);
    await air.waitForTimeout(1500);
    const later = await seconds();
    await air.close();
    return { left, since, counting: later < left };
  };
  const GT = '.game-timer-clock';
  const update = (data: Record<string, string>) => ({ t: 'update', data });
  const play = { t: 'play' };
  const press = (event: string) => ({ t: 'event', event });
  /** Running, with so many seconds left at the moment the page was opened. */
  const running = (got: Awaited<ReturnType<typeof reads>>, left: number, what: string) => {
    expect(got.counting, `${what}: still counting`).toBe(true);
    expect(got.left, what).toBeLessThanOrEqual(left + 1);
    expect(got.left, what).toBeGreaterThanOrEqual(left - got.since - 1);
  };

  running(await reads('Clean Clock', GT, [[71, update({ f1: '3' })], [70, play]]), 110, 'a 3 minute count taken 70 s ago');
  // The holding screen starts its count part-way into its entrance.
  running(await reads('House Hold', '.starting-soon-clock', [[71, update({ f2: '5' })], [70, play]]), 231, 'a holding screen');
  running(await reads('Clean Clock', GT, [[201, update({ f1: '4' })], [200, play], [180, press('pause')], [60, press('resume')]]), 160, 'held for two minutes');
  running(await reads('Clean Clock', GT, [[101, update({ f1: '3' })], [100, play], [40, press('addMinute')], [20, update({ f0: 'New label' })]]), 140, 'a minute added');
  running(await reads('Clean Clock', GT, [[101, update({ f1: '3' })], [100, play], [40, { ...press('addMinute'), payload: { f1: '4' } }], [20, update({ f0: 'New label', f1: '4' })]]), 140, 'a minute added, its new length with it');
  running(await reads('Clean Clock', GT, [[101, update({ f1: '3' })], [100, play], [40, update({ f1: '4' })]]), 140, 'a new length on air');
  // Ran out before the minute was added, so it counts from the press.
  running(await reads('Clean Clock', GT, [[301, update({ f1: '1' })], [300, play], [20, press('addMinute')]]), 40, 'a minute added after it ran out');

  const held = await reads('Clean Clock', GT, [[201, update({ f1: '3' })], [200, play], [170, press('pause')]]);
  expect(held.counting).toBe(false);
  expect(held.left, 'a held count stays where it was held').toBeGreaterThanOrEqual(149);
  expect(held.left).toBeLessThanOrEqual(151);
  const over = await reads('Clean Clock', GT, [[601, update({ f1: '3' })], [600, play]]);
  expect(over, 'a count that ran out holds 0:00').toMatchObject({ left: 0, counting: false });
});

test('a countdown reloaded twice keeps its time, read from the page\'s own note (#4156)', async ({ page, context }) => {
  const { open, rows } = await countdownPackage(page, context, 'http://relay-countdown-note.local');
  const now = Date.now();
  rows.push(
    { id: 1, at: now - 400_000, graphic: 'Clean Clock', stream: 'program', msg: { t: 'update', data: { f1: '1' } } },
    { id: 2, at: now - 300_000, graphic: 'Clean Clock', stream: 'program', msg: { t: 'play' } },
    // It ran out at 1:00, and the length typed after that is shown, not counted.
    { id: 3, at: now - 100_000, graphic: 'Clean Clock', stream: 'program', msg: { t: 'update', data: { f1: '7' } } },
  );
  const air = await open('Clean Clock');
  for (let boot = 0; boot < 3; boot += 1) {
    if (boot > 0) await air.reload({ waitUntil: 'load' });
    await expect.poll(() => air.evaluate(() => document.documentElement.style.opacity), { timeout: 15_000 }).toBe('0');
    await expect(air.locator('.game-timer-clock')).toHaveText('7:00', { timeout: 15_000 });
    await expect
      .poll(() => air.evaluate(() => JSON.parse(localStorage.getItem('noacg.relay.baseline.Clean Clock.program') ?? '{}')), { timeout: 15_000 })
      .toMatchObject({ v: 1, from: 2, start: { f1: '1' }, data: { f1: '7' }, log: now - 400_000 });
  }
  await air.close();
});

test('a reloaded browser source reads the log from where it left off, not from row 0', async ({ page, context }) => {
  test.setTimeout(180_000);
  // THE REPLAY was bounded by the last play; the READ under it was not. Recovery fetched the log
  // from ROW 0 every time - and relay-log.jsonl is appended to and never rotated, so row 0 is not
  // this show, it is every show this package has ever run, up to 20,000 rows at 500 a fetch
  // before the graphic may paint. The hosted plane never pays that: a renderer starts from its
  // own last report. The local half now keeps the same kind of baseline itself, on the relay's
  // origin, and reads from the play it names.
  const origin = 'http://relay-bound.local';
  const { air, ctl, rows } = await cupTiePackage(page, context, origin);

  await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f5')).toHaveText('10:00', { timeout: 10_000 });
  await ctl.locator('.field', { hasText: /^F1 · / }).locator('button.step', { hasText: '+' }).click();
  await expect(air.locator('#f1')).toHaveText('89', { timeout: 10_000 });

  // The baseline is written on a debounce after the rows land, and it is a PERSISTED format, so
  // its shape is pinned here rather than only implied by the behaviour below.
  const readBaseline = () =>
    air.evaluate(() => localStorage.getItem('noacg.relay.baseline.House Match Board.program'));
  // Wait for the baseline to have CAUGHT UP WITH THE BUMP, not merely to exist. It is written on
  // a debounce and the boot itself writes one, so "the key is there" is true well before the goal
  // is in it - which is a 88-vs-89 flake that passed on this laptop and failed in CI.
  await expect
    .poll(async () => JSON.parse((await readBaseline()) ?? '{}').data?.f1 ?? null, {
      timeout: 15_000,
      message: 'the bumped score must reach the merged half of the baseline',
    })
    .toBe('89');
  const baseline = JSON.parse((await readBaseline())!) as {
    v: number;
    from: number;
    cursor: number;
    data: Record<string, string>;
  };
  expect(baseline.v).toBe(1);

  // Which row the airing began at - the log itself, read the way the receiver reads it.
  const play = rows.filter((r) => r.graphic === 'House Match Board' && r.stream === 'program' && (r.msg as { t: string }).t === 'play').pop();
  expect(play, 'the take must have put a play row on the wire').toBeTruthy();
  expect(baseline.from).toBe(play!.id);

  // Watch what the reloaded source actually asks for. A route added later wins, and falls back
  // to the relay underneath it, so this observes without replacing anything.
  //
  // ONLY THE RELOADED DOCUMENT'S READS COUNT, and telling them apart is the whole difficulty: the
  // page still on screen is a live receiver polling ten times a second with its OWN cursor, so a poll
  // that slipped between this route and the navigation used to be recorded as if it were the boot
  // read - measured at 7 where the boot asks for 4, which is exactly what reddened CI on
  // 2026-08-25 and then passed on a re-run of the same commit. Waiting it out cannot fix it; the
  // window never closes, it only narrows. The receiver's own boot ORDER separates them with no
  // timing left to lose: /relay/ping is sent once, by probe(), at the top of a fresh document and
  // never again, so the first ping this route sees IS the reload, and every log read after it
  // belongs to the new document.
  const reads: number[] = [];
  let rebooted = false;
  await air.route(`${origin}/relay/*`, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/relay/ping') rebooted = true;
    else if (rebooted && url.pathname === '/relay/log') reads.push(Number(url.searchParams.get('after') ?? '0'));
    return route.fallback();
  });
  // Let the LIVE page poll through the recorder before the reload, so the separation above is
  // exercised rather than merely written down: without it this spec passes even with the filter
  // deleted, and the flake it was written for comes straight back.
  await air.waitForTimeout(600);

  await air.reload({ waitUntil: 'load' });
  await expect
    .poll(() => airState(air).then((s) => s.score), { timeout: 20_000, message: 'the bound must not cost the recovery' })
    .toBe('89');
  await expect.poll(() => airState(air).then((s) => s.opacity), { timeout: 15_000 }).toBe('1');

  // THE BOUND: the boot read starts one row before the play, so the airing comes back in full
  // and nothing older than it is fetched at all. Row 0 - the old behaviour - would be a 0 here.
  expect(reads.length, 'the reloaded source must have read the log').toBeGreaterThan(0);
  expect(reads[0]).toBe(play!.id - 1);

  await ctl.close();
  await air.close();
});

test('a baseline that describes a log which no longer exists is thrown away, not trusted', async ({ page, context }) => {
  test.setTimeout(180_000);
  // THE BOUND IS A CACHE, and a cache needs to know when it is stale. Row numbers alone cannot
  // say: a relay whose relay-log.jsonl was deleted starts counting from 1 again, and once the
  // new show passes the old cursor the saved numbers look perfectly plausible while meaning
  // different rows. So the read starts one row BEFORE the airing's play precisely so that row
  // comes back and can be checked - and when it is not that play, the baseline is dropped and
  // the old full walk runs.
  const origin = 'http://relay-reset.local';
  const { air, ctl, rows } = await cupTiePackage(page, context, origin);

  await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f5')).toHaveText('10:00', { timeout: 10_000 });

  // Wait for the baseline to name the AIRING, not merely to exist: the boot writes one of its own
  // with nothing on air, and reading `from` out of that one measures the wrong moment.
  const key = 'noacg.relay.baseline.House Match Board.program';
  const read = () => air.evaluate((k) => localStorage.getItem(k), key);
  await expect
    .poll(async () => (JSON.parse((await read()) ?? '{}').from as number | undefined) ?? 0, { timeout: 15_000 })
    .toBeGreaterThan(0);
  const from = JSON.parse((await read())!).from as number;
  // The whole point of the test is that a DIFFERENT row sits at that number in the new log.
  expect(from, 'the airing must not begin at the very first row').toBeGreaterThan(1);

  // The log is replaced: same relay, same head, brand-new numbering. This graphic aired at row
  // 1 in it and its score is 3 - and row `from` now belongs to somebody else entirely. It answers
  // the old log's id, so only the row itself can give the note away.
  const fresh: typeof rows = [
    { id: 1, at: rows[0].at, graphic: 'House Match Board', stream: 'program', msg: { t: 'play' } },
    { id: 2, graphic: 'House Match Board', stream: 'program', msg: { t: 'update', data: { f1: '3' } } },
  ];
  for (let id = 3; id <= Math.max(from + 1, rows.length); id += 1) {
    fresh.push({ id, graphic: 'Other Board', stream: 'program', msg: { t: 'update', data: { f0: 'x' } } });
  }
  rows.length = 0;
  rows.push(...fresh);

  await air.reload({ waitUntil: 'load' });

  // The full walk finds the play at row 1 and the score after it, so the board comes back ON AIR
  // reading 3. Trusting the stale baseline would start at row `from`, find no play at all, and
  // leave a live board dark while its fields quietly updated underneath.
  await expect(air.locator('.scoreboard')).toHaveCSS('opacity', '1', { timeout: 20_000 });
  await expect(air.locator('#f1')).toHaveText('3', { timeout: 10_000 });

  await ctl.close();
  await air.close();
});

test('a note taken off air in another log does not hide what is on air in this one (#4157)', async ({ page, context }) => {
  test.setTimeout(120_000);
  const { air, ctl, rows } = await cupTiePackage(page, context, 'http://relay-newlog.local');
  const board = air.locator('.scoreboard');

  // Aired and taken off, so the page's note says "row N, off air".
  await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  await ctl.locator('#v-take').click();
  await expect(board).toHaveCSS('opacity', '1', { timeout: 10_000 });
  // The board can be drawn before the controller reads its own Take back; a press before that Takes again.
  await expect(ctl.locator('#v-take')).toContainText('TAKE OFF', { timeout: 10_000 });
  await ctl.waitForTimeout(500); // sooner it would be the second click of a double click
  await ctl.locator('#v-take').click();
  await expect(board).toHaveCSS('opacity', '0', { timeout: 10_000 });
  const note = () => air.evaluate(() => JSON.parse(localStorage.getItem('noacg.relay.baseline.House Match Board.program') ?? '{}') as { cursor: number; from: number });
  await expect.poll(async () => (await note()).cursor, { timeout: 15_000 }).toBe(rows[rows.length - 1].id);
  const { cursor, from } = await note();
  expect(from).toBe(0);
  await ctl.close();

  // A new export at the same address: its log starts from 1 and has already passed that row.
  const at = Date.now();
  const next: typeof rows = [
    { id: 1, at, graphic: 'House Match Board', stream: 'program', msg: { t: 'update', data: { f1: '3' } } },
    { id: 2, at, graphic: 'House Match Board', stream: 'program', msg: { t: 'play' } },
  ];
  for (let id = 3; id <= cursor + 5; id += 1) next.push({ id, at, graphic: 'Other Board', stream: 'program', msg: { t: 'play' } });

  // The page left open notices the other log by itself...
  rows.splice(0, rows.length, ...next);
  await expect(board).toHaveCSS('opacity', '1', { timeout: 15_000 });
  await expect(air.locator('#f1')).toHaveText('3');
  // ...and so does one loaded with the old note still in the browser.
  await air.evaluate((n) => localStorage.setItem('noacg.relay.baseline.House Match Board.program', JSON.stringify(n)), { v: 1, cursor, from: 0, data: { f1: '88' } });
  await air.goto(air.url().replace('?', '?again&'), { waitUntil: 'load' });
  await expect(board).toHaveCSS('opacity', '1', { timeout: 15_000 });
  await expect(air.locator('#f1')).toHaveText('3');

  // A NEW SHOW (#4158) empties the log. A page left open keeps its picture until a press changes
  // it, so a relay started again late in a show takes nothing off the air...
  rows.length = 0;
  await air.waitForTimeout(1500);
  await expect(board).toHaveCSS('opacity', '1');
  expect(await air.evaluate(() => document.documentElement.style.opacity)).not.toBe('0');
  // ...it follows the new log from its first row...
  rows.push({ id: 1, at: Date.now(), graphic: 'House Match Board', stream: 'program', msg: { t: 'stop' } });
  await expect(board).toHaveCSS('opacity', '0', { timeout: 10_000 });

  // The same when the page first sees the new log with that press already in it.
  await expect.poll(async () => (await note()).cursor, { timeout: 15_000 }).toBe(1);
  rows.push({ id: 2, at: Date.now(), graphic: 'House Match Board', stream: 'program', msg: { t: 'play' } });
  await expect(board).toHaveCSS('opacity', '1', { timeout: 10_000 });
  rows.splice(0, rows.length, { id: 1, at: Date.now() + 5, graphic: 'House Match Board', stream: 'program', msg: { t: 'update', data: { f1: '7' } } });
  await expect(air.locator('#f1')).toHaveText('7', { timeout: 10_000 });
  await expect(board).toHaveCSS('opacity', '1');
  rows.splice(0, rows.length, { id: 1, at: Date.now() + 10, graphic: 'House Match Board', stream: 'program', msg: { t: 'stop' } });
  await expect(board).toHaveCSS('opacity', '0', { timeout: 10_000 });
  // ...and a page loaded afresh on an empty log shows nothing.
  rows.length = 0;
  await air.reload({ waitUntil: 'load' });
  await air.waitForTimeout(2500);
  await expect(board).toHaveCSS('opacity', '0');
  await air.close();
});

test('a controller left open across a new show still takes and takes off, and a fresh one can clear a picture left up (#4158)', async ({ page, context }) => {
  test.setTimeout(120_000);
  const { air, ctl, rows } = await cupTiePackage(page, context, 'http://relay-newshow.local');
  const board = air.locator('.scoreboard');
  const take = ctl.locator('#v-take');
  await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  await take.click();
  await expect(board).toHaveCSS('opacity', '1', { timeout: 10_000 });
  await expect(take).toContainText('TAKE OFF', { timeout: 10_000 });

  // The relay starts a new show: an empty log. Both pages stay open, and so does the picture.
  // A clock row followed in the old log does not outrank the new log's rows, whose ids start at 1.
  type Marks = { clockRowAt: Record<string, number> };
  await ctl.evaluate(() => { (window as unknown as Marks).clockRowAt['program|Clock'] = 100; });
  rows.length = 0;
  await expect.poll(() => ctl.evaluate(() => (window as unknown as Marks).clockRowAt), { timeout: 10_000 }).toEqual({});
  await ctl.waitForTimeout(1000);
  await expect(board).toHaveCSS('opacity', '1');
  await expect(take).toContainText('TAKE OFF');
  await take.click();
  await expect(board).toHaveCSS('opacity', '0', { timeout: 10_000 });
  await expect(take).not.toContainText('TAKE OFF', { timeout: 10_000 });
  await take.click();
  await expect(board).toHaveCSS('opacity', '1', { timeout: 10_000 });
  await expect(take).toContainText('TAKE OFF', { timeout: 10_000 });

  // Another new show, and a controller that starts with it knows of nothing on air.
  rows.length = 0;
  await ctl.reload({ waitUntil: 'load' });
  await expect(ctl.locator('#live-line')).toContainText('nothing on air', { timeout: 10_000 });
  await expect(board).toHaveCSS('opacity', '1');
  await ctl.locator('#v-allout').click();
  await expect(board).toHaveCSS('opacity', '0', { timeout: 10_000 });
  await ctl.close();
  await air.close();
});

test('what was typed in the exported controller survives a reload, figures only within their show', async ({ page, context }) => {
  test.setTimeout(120_000);
  const { air, ctl, rows, serve } = await cupTiePackage(page, context, 'http://relay-typed.local');
  const field = (label: string) => ctl.locator('.field', { hasText: label }).locator('input');
  const open = async () => {
    await ctl.reload({ waitUntil: 'load' });
    await expect(ctl.locator('#mode')).toHaveText('● SHOW', { timeout: 10_000 });
    await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  };
  await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  const prepared = { score: await field('F1 ·').inputValue(), other: await field('F3 ·').inputValue() };

  // Typed before anything was on air, and the page reloaded: the names and the score are there.
  await field('F0 ·').fill('ASHBY');
  await field('F1 ·').fill('7');
  await open();
  await expect(field('F0 ·')).toHaveValue('ASHBY');
  await expect(field('F1 ·')).toHaveValue('7');
  await expect(field('F3 ·')).toHaveValue(prepared.other);

  // They air. A name typed over the one on air and not sent yet stays typed after a reload, while
  // a goal pressed since is what the page shows, never the older typed figure.
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f0')).toHaveText('ASHBY', { timeout: 10_000 });
  await expect(air.locator('#f1')).toHaveText('7');
  await ctl.locator('.field', { hasText: /^F1 · / }).locator('button.step', { hasText: '+' }).click();
  await expect(air.locator('#f1')).toHaveText('8', { timeout: 10_000 });
  await field('F0 ·').fill('ASHTON');
  await open();
  await expect(field('F1 ·')).toHaveValue('8', { timeout: 10_000 });
  await expect(field('F0 ·')).toHaveValue('ASHTON');
  await expect(air.locator('#f0')).toHaveText('ASHBY');
  await ctl.locator('#v-update').click();
  await expect(air.locator('#f0')).toHaveText('ASHTON', { timeout: 10_000 });
  await field('F3 ·').fill('5');
  await field('F0 ·').fill('ASHMORE');

  // A SECOND WINDOW: what it types over a name, and what it puts on air over a figure, is what
  // stays, also when this page types in another field or is opened again.
  const second = await context.newPage();
  await routeOrigin(second, 'http://relay-typed.local', serve);
  await second.goto(ctl.url(), { waitUntil: 'load' });
  await expect(second.locator('#mode')).toHaveText('● SHOW', { timeout: 10_000 });
  await second.locator('.cue', { hasText: 'Kick-off' }).click();
  const theirs = (label: string) => second.locator('.field', { hasText: label }).locator('input');
  await expect(theirs('F3 ·')).toHaveValue('5');
  await expect(theirs('F0 ·')).toHaveValue('ASHMORE');
  // An Update in one window reaches a name the other had only read back from the browser.
  await field('F0 ·').fill('ASHWELL');
  await ctl.locator('#v-update').click();
  await expect(theirs('F0 ·')).toHaveValue('ASHWELL', { timeout: 10_000 });
  // A name finished here after the other window aired one stays, also when that one is sent again
  // with the rest of the cue.
  await field('F0 ·').fill('ASH');
  await theirs('F0 ·').fill('BETA');
  await second.locator('#v-update').click();
  await expect(air.locator('#f0')).toHaveText('BETA', { timeout: 10_000 });
  await ctl.waitForTimeout(1000);
  await field('F0 ·').fill('ASHLEY');
  await theirs('F2 ·').fill('MARSDEN');
  await second.locator('#v-update').click();
  await expect(air.locator('#f2')).toHaveText('MARSDEN', { timeout: 10_000 });
  await open();
  await ctl.waitForTimeout(1000);
  await expect(field('F0 ·')).toHaveValue('ASHLEY');
  await field('F0 ·').fill('ASHDOWN');
  await theirs('F0 ·').fill('ASHFORD');
  await field('F2 ·').fill('MARSTON');
  await ctl.goto('about:blank');
  await second.locator('.field', { hasText: /^F3 · / }).locator('button.step', { hasText: '+' }).click();
  await expect(air.locator('#f3')).toHaveText('6', { timeout: 10_000 });
  await second.locator('#v-take').click();
  await expect(second.locator('#v-take')).not.toContainText('TAKE OFF', { timeout: 10_000 });
  await second.close();
  await ctl.goBack({ waitUntil: 'load' });
  await open();
  await expect(field('F0 ·')).toHaveValue('ASHFORD');
  await expect(field('F2 ·')).toHaveValue('MARSTON');
  // The other window's goal is what was last sent, though the board is off air (#5015).
  await expect(field('F3 ·')).toHaveValue('6');

  // A new show (#4158), with the page left open over it: opened again it has the names, and the
  // figures are the prepared ones.
  await field('F1 ·').fill('9');
  rows.length = 0;
  await ctl.waitForTimeout(1500);
  await open();
  await expect(field('F0 ·')).toHaveValue('ASHFORD');
  await expect(field('F1 ·')).toHaveValue(prepared.score);
  await expect(field('F3 ·')).toHaveValue(prepared.other);
  await ctl.close();
  await air.close();
});

test('one lost relay request at boot does not cost the airing', async ({ page, context }) => {
  test.setTimeout(180_000);
  // RECOVERY READS THE LOG ONCE, so every fetch on the way in is the only chance it gets - and
  // both of them used to treat a failure as an ANSWER. A log read that never returned was handed
  // on as a short log, and a short log says exactly what an empty one says: this graphic never
  // aired, leave it blank. A ping that never returned was read as "no relay on this origin",
  // which is the 404 a plain static host gives, and the block went quiet for good.
  //
  // Neither is exotic. A busy machine loses a fetch; a student's OBS scene loads its browser
  // source before they double-click the relay launcher, so the FIRST ping is answered by
  // nobody. Measured against the old code, one dropped request either way brought a board that
  // was live at 89 back at 88 and off air - and it stayed there through eight seconds of a
  // relay that was by then perfectly healthy. The test is that walk, twice, one request dropped.
  let lose: string | null = null;
  const { air, ctl } = await cupTiePackage(page, context, 'http://relay-lossy.local', () => lose);

  await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f5')).toHaveText('10:00', { timeout: 10_000 });
  await ctl.locator('.field', { hasText: /^F1 · / }).locator('button.step', { hasText: '+' }).click();
  await expect(air.locator('#f1')).toHaveText('89', { timeout: 10_000 });

  // THE LOG READ IS LOST. The relay answers the probe, then fails the read the recovery
  // depends on - and is healthy again a second and a half later, which the retry must find.
  lose = '/relay/log';
  await air.reload({ waitUntil: 'load' });
  await page.waitForTimeout(1_500);
  lose = null;
  await expect
    .poll(() => airState(air).then((s) => s.score), { timeout: 20_000, message: 'a lost log read must not lose the airing' })
    .toBe('89');
  await expect.poll(() => airState(air).then((s) => s.opacity), { timeout: 15_000 }).toBe('1');

  // THE PROBE IS LOST - the relay is not answering at all when the source loads, the way it is
  // not answering before the launcher has been double-clicked. The source must join late, not
  // give up: nothing else will ever tell it the relay arrived.
  lose = '/relay/ping';
  await air.reload({ waitUntil: 'load' });
  await page.waitForTimeout(1_500);
  lose = null;
  await expect
    .poll(() => airState(air).then((s) => s.score), { timeout: 20_000, message: 'a source that loaded before the relay answered must still join' })
    .toBe('89');
  await expect.poll(() => airState(air).then((s) => s.opacity), { timeout: 15_000 }).toBe('1');

  await ctl.close();
  await air.close();
});

test('relay recovery is never watchable, and a graphic that was never on air stays off', async ({ page, context }) => {
  test.setTimeout(180_000);
  const { air, ctl } = await cupTiePackage(page, context, 'http://relay-quiet.local');

  // NOTHING has aired yet. A reload here must recover NOTHING - a graphic that was never
  // played is supposed to be blank, and replaying a show nobody started is worse than blank.
  await air.reload({ waitUntil: 'load' });
  await page.waitForTimeout(3_000);
  expect((await airState(air)).opacity).toBe('1');       // not left hidden by a replay that never ran
  await expect(air.locator('.scoreboard')).toHaveCSS('opacity', '0');

  // Now air it, then take it OFF air, then reload: still blank, because that is the picture
  // the log describes. Recovery restores what was on, never what once was.
  await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f5')).toHaveText('10:00', { timeout: 10_000 });
  // The take button IS the off switch once its cue is live - the controller relabels it.
  await expect(ctl.locator('#v-take')).toContainText('TAKE OFF', { timeout: 10_000 });
  await ctl.waitForTimeout(500); // sooner it would be the second click of a double click
  await ctl.locator('#v-take').click();
  await expect(air.locator('.scoreboard')).toHaveCSS('opacity', '0', { timeout: 10_000 });

  await air.reload({ waitUntil: 'load' });
  await page.waitForTimeout(3_000);
  await expect(air.locator('.scoreboard')).toHaveCSS('opacity', '0');
  expect((await airState(air)).opacity).toBe('1');

  await ctl.close();
  await air.close();
});

// ── ONE PICTURE WITH NoaCG BRIDGE (issue #3054) ──────────────────────────────────────────────
// An OBS browser source on the relay's address carries both drivers: the relay block and the OBS
// event block the Bridge speaks to. The relay's recovery and its refit used to put the relay's
// older values back over a Bridge take. Each test below failed on main before the fix.

type BridgeEnvelope = { v: 1; graphic: string; stream?: string; msgs: unknown[] };
/** What obs-browser does with the Bridge's emit_event: a `noacg` CustomEvent on window. */
const bridge = (view: Page, detail: BridgeEnvelope) =>
  view.evaluate((d) => window.dispatchEvent(new CustomEvent('noacg', { detail: d })), detail);
/** The OBS event block applies once fonts and sounds are ready; wait for that start-up. */
const pageStarted = (view: Page) =>
  view.evaluate(async () => {
    await document.fonts.ready;
    const prepare = (window as unknown as { noacgSoundPrepare?: () => Promise<unknown> }).noacgSoundPrepare;
    if (typeof prepare === 'function') await prepare().catch(() => undefined);
  });

test('a Bridge take that lands while the relay is recovering stays on air after the recovery (#3054)', async ({ page, context }) => {
  test.setTimeout(120_000);
  const origin = 'http://relay-bridge.local';
  const { air, ctl } = await cupTiePackage(page, context, origin);
  await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f5')).toHaveText('10:00', { timeout: 10_000 });
  await ctl.locator('.field', { hasText: /^F1 · / }).locator('button.step', { hasText: '+' }).click();
  await expect(air.locator('#f1')).toHaveText('89', { timeout: 10_000 });
  const graphic = await air.evaluate(() => document.querySelector('meta[name="noacg-graphic"]')?.getAttribute('content') ?? '');
  expect(graphic).not.toBe('');

  // Park the NEW document's log read: the boundary is its ping, which a fresh document sends first.
  let pinged = false;
  const parked: Route[] = [];
  await air.route(`${origin}/relay/ping`, (route) => { pinged = true; return route.fallback(); });
  await air.route(`${origin}/relay/log**`, (route) => (pinged ? void parked.push(route) : route.fallback()));
  await air.waitForTimeout(500);
  await air.reload({ waitUntil: 'load' });
  await expect.poll(() => parked.length, { timeout: 10_000, message: 'the recovery is reading the log' }).toBeGreaterThan(0);
  await pageStarted(air);

  // The Bridge takes the board with a new score while the relay is still reading its log.
  await bridge(air, { v: 1, graphic, msgs: [{ t: 'update', data: { f1: '50' } }, { t: 'play' }] });
  await air.unroute(`${origin}/relay/log**`);
  for (const route of parked.splice(0)) await route.fallback();

  // The recovery runs (hidden), and the picture it comes back with is the Bridge's.
  await expect.poll(() => airState(air).then((s) => s.opacity), { timeout: 10_000, message: 'the recovery ran' }).toBe('0');
  await expect.poll(() => airState(air), { timeout: 15_000 }).toMatchObject({ opacity: '1', score: '50' });
  await air.waitForTimeout(1500);
  expect((await airState(air)).score, 'the replay did not put the older score back').toBe('50');

  // A relay row after it is newer again, and lands.
  await ctl.evaluate(async (graphic) => {
    await fetch('/relay/send', { method: 'POST', body: JSON.stringify({ graphic, stream: 'program', msg: { t: 'update', data: { f1: '51' } } }) });
  }, graphic);
  await expect(air.locator('#f1')).toHaveText('51', { timeout: 6000 });
  await ctl.close();
  await air.close();
});

/** Air the Cup Tie board at 89 over the relay, then hold the reloaded source's pings until released. */
async function airedThenPingsHeld(page: Page, context: BrowserContext, origin: string) {
  const { air, ctl } = await cupTiePackage(page, context, origin);
  await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f5')).toHaveText('10:00', { timeout: 10_000 });
  await ctl.locator('.field', { hasText: /^F1 · / }).locator('button.step', { hasText: '+' }).click();
  await expect(air.locator('#f1')).toHaveText('89', { timeout: 10_000 });
  const graphic = await air.evaluate(() => document.querySelector('meta[name="noacg-graphic"]')?.getAttribute('content') ?? '');
  let failing = true;
  let failed = 0;
  let answered = 0;
  await air.route(`${origin}/relay/ping`, (route) => (failing ? (failed++, route.abort('failed')) : (answered++, route.fallback())));
  await air.reload({ waitUntil: 'load' });
  await expect.poll(() => failed, { message: 'the reloaded source pinged' }).toBeGreaterThan(0);
  await pageStarted(air);
  return { air, ctl, graphic, answer: () => { failing = false; }, answered: () => answered };
}

test('one lost ping at reload does not hand the page to the Bridge: the recovery still runs, under the Bridge\'s value (#3054)', async ({ page, context }) => {
  test.setTimeout(120_000);
  const { air, ctl, graphic, answer } = await airedThenPingsHeld(page, context, 'http://relay-bridge-blip.local');
  // During the probe's backoff, well inside the gate's ceiling.
  await bridge(air, { v: 1, graphic, msgs: [{ t: 'update', data: { f1: '60' } }] });
  await air.waitForTimeout(300);
  expect(await air.locator('#f1').textContent(), 'held while the relay is unanswered').not.toBe('60');
  answer();
  await expect.poll(() => airState(air).then((s) => s.opacity), { timeout: 10_000, message: 'the recovery ran' }).toBe('0');
  await expect.poll(() => airState(air), { timeout: 15_000 }).toMatchObject({ opacity: '1', score: '60' });
  await air.waitForTimeout(1500);
  expect((await airState(air)).score).toBe('60');
  await ctl.close();
  await air.close();
});

test('a relay that answers only after the Bridge has driven the page does not replay over it (#3054)', async ({ page, context }) => {
  test.setTimeout(120_000);
  const { air, ctl, graphic, answer, answered } = await airedThenPingsHeld(page, context, 'http://relay-bridge-late.local');
  // Past the gate's ceiling with no relay answering: the Bridge drives the page at once.
  await air.waitForTimeout(4500);
  await bridge(air, { v: 1, graphic, msgs: [{ t: 'update', data: { f1: '70' } }, { t: 'play' }] });
  await expect(air.locator('#f1')).toHaveText('70', { timeout: 2000 });
  answer();
  await expect.poll(answered, { timeout: 15_000, message: 'the relay answered' }).toBeGreaterThan(0);
  // The relay joins; it never hides the page to replay its older airing over the Bridge's.
  const seen: string[] = [];
  for (let i = 0; i < 25; i++) {
    const s = await airState(air);
    seen.push(`${s.opacity}/${s.score}`);
    await air.waitForTimeout(100);
  }
  expect(seen.every((x) => x === '1/70'), seen.join(' ')).toBe(true);
  // And it follows live from there.
  await ctl.evaluate(async (graphic) => {
    await fetch('/relay/send', { method: 'POST', body: JSON.stringify({ graphic, stream: 'program', msg: { t: 'update', data: { f1: '71' } } }) });
  }, graphic);
  await expect(air.locator('#f1')).toHaveText('71', { timeout: 10_000 });
  await ctl.close();
  await air.close();
});

test('a Bridge take on plain static hosting applies at once, and with no relay answering within the gate\'s ceiling (#3054)', async ({ page, context }) => {
  test.setTimeout(120_000);
  const { air, ctl, files } = await cupTiePackage(page, context, 'http://relay-bridge-none.local');
  const graphic = await air.evaluate(() => document.querySelector('meta[name="noacg-graphic"]')?.getAttribute('content') ?? '');
  const file = new URL(air.url()).pathname.replace(/^\//, '');
  await ctl.close();
  await air.close();
  for (const [origin, relay] of [['http://static-only.local', 404], ['http://relay-silent.local', 0]] as const) {
    const view = await context.newPage();
    await view.route(`${origin}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith('/relay/')) return relay ? route.fulfill({ status: relay, body: 'nf' }) : route.abort('failed');
      return route.fulfill({ status: 200, contentType: 'text/html', body: files.get(decodeURIComponent(path.replace(/^\//, '')))! });
    });
    await view.goto(`${origin}/${file}?stream=program`, { waitUntil: 'load' });
    await pageStarted(view);
    await view.waitForTimeout(300);
    await bridge(view, { v: 1, graphic, msgs: [{ t: 'update', data: { f1: '42' } }, { t: 'play' }] });
    // Static hosting answers "no relay" at once; a silent relay is waited for up to 4 s.
    await expect(view.locator('#f1'), `${origin}: the Bridge is not held for long`).toHaveText('42', { timeout: relay ? 2000 : 6000 });
    await view.close();
  }
});

test('a scorebug over the relay: the stepper bumps the score on air, and the clock verbs run it', async ({ page, context }) => {
  test.setTimeout(180_000);
  // THE OFFLINE HALF of Phase 4's end-to-end proof. Everything above drives a lower third,
  // whose whole behaviour is "show these words" - a scoreboard is the first exported graphic
  // that has to keep RUNNING after the take, so this covers the two things that make it one:
  // a score bumped from the controller's stepper, and the clock verbs actually starting and
  // holding a clock inside the aired overlay. No Supabase, no hosted log - the bundled local
  // relay, which is what a student running the exported package on one machine actually uses.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const b64 = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    // sb05 - the house scorebug: counts UP from 0:00, so a running clock is visibly moving
    // rather than merely being reported as running.
    const tpl = variantById('sb05').create({});
    const { doc } = createGraphic(tpl, { name: 'House Scorebug' });
    const show = shows.createShowNamed('Match Night');
    shows.addGraphicToShow(show.id, tpl, { graphicId: doc.id });
    const fresh0 = shows.loadShows().find((s) => s.id === show.id);
    shows.updateShowCue(show.id, fresh0.cues[0].id, {
      label: 'Kick off',
      values: { f0: 'ASHTON', f1: '0', f2: 'MARSKE', f3: '0', f4: '1H' },
    });
    const fresh = shows.loadShows().find((s) => s.id === show.id);
    const zip = await buildShowZipFor(fresh, 'html-overlay');
    return zip.generateAsync({ type: 'base64' });
  });

  const zip = await JSZip.loadAsync(b64, { base64: true });
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    // Strip whatever folder the production's own name produced, rather than one hard-coded
    // slug - the package is named after the show.
    if (!zip.files[n].dir && /\.(html|json)$/.test(n)) {
      files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
    }
  }
  const manifest = JSON.parse(files.get('payload.json')!) as { graphics: { file: string }[] };
  const graphicFile = manifest.graphics[0].file;

  const { serve } = relayServe(files);
  const origin = 'http://sport-host.local';

  // The OBS side: the overlay addressed as the program source. Managed, so it waits.
  const air = await context.newPage();
  await routeOrigin(air, origin, serve);
  await air.goto(`${origin}/${graphicFile}?stream=program`, { waitUntil: 'load' });

  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await ctl.locator('.cue', { hasText: 'Kick off' }).click();
  // Off air the −/+ pair is greyed (docs/PLAYOUT_DASHBOARD.md §7c): it acts on air, so before
  // the take there is nothing for it to act on, and it says so rather than staging in silence.
  await expect(ctl.locator('.field', { hasText: 'Score A' }).locator('button.step').first()).toBeDisabled();
  await ctl.locator('#v-take').click();
  await expect(air.locator('#f0')).toHaveText('ASHTON', { timeout: 10_000 });
  await expect.poll(async () => air.locator('.scoreboard').evaluate((el) => getComputedStyle(el).opacity)).toBe('1');

  // The bump below ACTS ON AIR, so the precondition has to be stated rather than assumed: the
  // controller learns what is live from the LOG, on its own poll, and a press that lands before
  // that row arrives stages instead of airing - which looks exactly like a broken bump.
  await expect(ctl.locator('.cue', { hasText: 'Kick off' })).toHaveClass(/on-air/, { timeout: 10_000 });

  // THE SCORE, bumped rather than typed. The exported controller renders the number field as
  // −/value/+ (it is a third renderer and deliberately has no operator step-size box, unlike
  // the two React surfaces), so locate the row by its label and press +.
  const scoreRow = ctl.locator('.field', { hasText: 'Score A' });
  const plus = scoreRow.locator('button.step', { hasText: '+' });
  await plus.click();
  // A goal on the LIVE cue airs on the press: this is the ± LIVE NUMBERS bump
  // (docs/PLAYOUT_DASHBOARD.md §7c), the one data write that does not wait for a verb, and it
  // travels as a partial carrying that field alone. The cue keeps the new value in step, so a
  // later ⟳ Take or ✎ Update cannot regress the score. The payload SHAPE is pinned in
  // production-controls.spec.ts; here the point is that the aired board really moved.
  await expect(scoreRow.locator('input[type="number"]')).toHaveValue('1');
  await expect(air.locator('#f1')).toHaveText('1', { timeout: 10_000 });
  await plus.click();
  await expect(air.locator('#f1')).toHaveText('2', { timeout: 10_000 });
  // ✎ Update pushes the whole cue to the live graphic without re-animating the board - the
  // deliberate other half, and it agrees with the bumps rather than undoing them.
  await ctl.locator('#v-update').click();
  await expect(air.locator('#f1')).toHaveText('2', { timeout: 10_000 });

  // THE CLOCK. Its whole point is that it keeps moving with nobody touching it, so the only
  // honest assertion is two reads separated by real seconds - a single frame proves nothing.
  const clockNow = () => air.locator('.scoreboard-clock').textContent();
  await ctl.locator('#editor-events').getByRole('button', { name: '⚡ Start clock' }).click();
  const started = await clockNow();
  await expect.poll(async () => (await clockNow()) !== started, { timeout: 15_000 }).toBe(true);

  // Held is the other half, and the one an operator notices when it is wrong: after Stop the
  // value must be the SAME across two reads several seconds apart.
  await ctl.locator('#editor-events').getByRole('button', { name: '⚡ Stop clock' }).click();
  await air.waitForTimeout(1200);            // let any in-flight tick land before sampling
  const held = await clockNow();
  await air.waitForTimeout(2500);
  expect(await clockNow()).toBe(held);

  // Reset returns to the design's own period start, which is what makes a second half one
  // press - and it is 0:00 here because this design counts up from there.
  await ctl.locator('#editor-events').getByRole('button', { name: '⚡ Reset clock' }).click();
  await expect.poll(async () => clockNow(), { timeout: 10_000 }).toBe('0:00');
  // The score is DATA and no clock verb touches it: it survived all three.
  await expect(air.locator('#f1')).toHaveText('2');

  await ctl.close();
  await air.close();
});

// ── THE CONTROLLER OPENED MID-SHOW (#4153) ──
// A reload, or a second window, stands where a page open since the start would: what is on each
// layer, and the values air was last sent.
test('a controller reloaded mid-show knows what is on air, takes the figures on air again, keeps a second window in step, and All out clears it all (#4153, #4169)', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await page.keyboard.press('Escape');
  await awaitDurableReady(page);
  const b64 = await page.evaluate(async () => {
    const { variantById, variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const show = shows.createShowNamed('Reload Night');
    for (const [name, tpl] of [['Bug', variantById('sb05')!.create({})], ['Strap', variantsFor('lower-third')[0].create({})]] as const) {
      const { doc } = createGraphic(tpl, { name });
      shows.addGraphicToShow(show.id, { ...tpl, name }, { graphicId: doc!.id });
    }
    const pool = shows.loadShows().find((s) => s.id === show.id)!;
    const cueOf = (name: string) => pool.cues!.find((c) => c.sourceId === pool.graphics.find((g) => g.name === name)!.id)!;
    shows.updateShowCue(show.id, cueOf('Bug').id, { label: 'Kick off', values: { f0: 'ASHTON', f1: '88', f2: 'MARSKE', f3: '84' } });
    shows.updateShowCue(show.id, cueOf('Strap').id, { label: 'Anna', values: { f0: 'Anna Andersson' } });
    shows.addShowCue(show.id, pool.graphics.find((g) => g.name === 'Strap')!.id, { label: 'Ben', values: { f0: 'Ben Bergman' } });
    const fresh = shows.loadShows().find((s) => s.id === show.id)!;
    return (await buildShowZipFor(fresh, 'html-overlay')).generateAsync({ type: 'base64' });
  });
  const zip = await JSZip.loadAsync(b64, { base64: true });
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir && /\.(html|json)$/.test(n)) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  }
  const manifest = JSON.parse(files.get('payload.json')!) as { graphics: { name: string; file: string }[] };
  const { serve, rows } = relayServe(files);
  const origin = 'http://reload-host.local';
  const open = async (path: string) => {
    const p = await context.newPage();
    await routeOrigin(p, origin, serve);
    await p.goto(`${origin}/${path}`, { waitUntil: 'load' });
    return p;
  };
  const outputs = await Promise.all(manifest.graphics.map((g) => open(`${g.file}?stream=program`)));
  const bug = outputs[manifest.graphics.findIndex((g) => g.name === 'Bug')];
  const strap = outputs[manifest.graphics.findIndex((g) => g.name === 'Strap')];
  const shown = (p: Page, sel: string) => p.locator(sel).first().evaluate((el) => getComputedStyle(el).opacity);
  type Msg = { t: string; data?: Record<string, string> };
  const program = (from: number, graphic: string) => rows.slice(from).filter((r) => r.stream === 'program' && r.graphic === graphic).map((r) => r.msg as Msg);
  const cueRow = (p: Page, name: string) => p.locator('.cue', { hasText: name });

  // An earlier cue on the strap, taken off; then the show: Ben, the board, a goal, its clock running.
  const ctl = await open('controller.html');
  await expect(ctl.locator('#live-line')).toHaveText('○ nothing on air');
  // Each graphic's own address for OBS, as the guide lists it (#5467).
  await ctl.getByTestId('addresses').locator('summary').click();
  await expect(ctl.getByTestId('addresses').locator('code')).toHaveText(manifest.graphics.map((g) => `${origin}/${g.file}?stream=program`));
  await ctl.getByTestId('addresses').getByRole('button').first().click();
  await expect.poll(() => ctl.evaluate(() => String(getSelection()) || document.querySelector('#address-list button')!.textContent)).toMatch(/Copied|stream=program/);
  await ctl.getByTestId('addresses').locator('summary').click();
  await cueRow(ctl, 'Anna').click();
  await ctl.locator('#v-take').click();
  await expect(cueRow(ctl, 'Anna')).toHaveClass(/on-air/);
  await ctl.locator('#v-out').click();
  await expect(cueRow(ctl, 'Anna')).not.toHaveClass(/on-air/);
  await cueRow(ctl, 'Ben').click();
  await ctl.locator('#v-take').click();
  await expect(cueRow(ctl, 'Ben')).toHaveClass(/on-air/);
  await cueRow(ctl, 'Kick off').click();
  await ctl.locator('#v-take').click();
  await expect(cueRow(ctl, 'Kick off')).toHaveClass(/on-air/);
  const plus = (p: Page) => p.locator('.field', { hasText: 'Score A' }).locator('button.step', { hasText: '+' });
  await plus(ctl).click();
  await expect(bug.locator('#f1')).toHaveText('89', { timeout: 10_000 });
  await ctl.locator('#editor-events').getByRole('button', { name: '⚡ Start clock' }).click();
  const clockOnAir = () => program(0, 'Bug').map((m) => m.data?.f5).filter((v) => v && v.includes('@')).at(-1);
  await expect.poll(clockOnAir).toBeTruthy();
  const running = clockOnAir();
  // The log is longer than one of the relay's pages.
  const send = (graphic: string, msg: unknown) =>
    ctl.evaluate(async (item) => { await fetch('/relay/send', { method: 'POST', body: JSON.stringify({ items: Array.from({ length: 300 }, () => item) }) }); }, { graphic, stream: 'preview', msg });
  await send('Strap', { t: 'cue', cue: null });
  await send('Strap', { t: 'cue', cue: null });

  // THE RELOAD, with the second page of its read of the log lost once: a failed read is not a short
  // log, so nothing is claimed about air until the rest is in.
  let asked = 0;
  let answer = () => {};
  const answered = new Promise<void>((resolve) => { answer = resolve; });
  await ctl.route((url) => url.origin === origin && url.pathname === '/relay/log' && url.searchParams.get('after') === '500', async (route) => {
    if (route.request().frame() !== ctl.mainFrame()) return serve(route);   // a monitor's own read
    asked += 1;
    if (asked === 1) return route.abort();
    await answered;
    return serve(route);
  });
  await ctl.reload({ waitUntil: 'load' });
  await expect.poll(() => asked, 'the lost read is asked again').toBe(2);
  await expect(ctl.locator('#live-line')).toHaveText('');
  // » Next pressed meanwhile waits for the read, and is still a step of the board on air.
  let from = rows.length;
  await ctl.keyboard.press('n');
  answer();
  await expect.poll(() => program(from, 'Bug').map((m) => m.t)).toEqual(['next']);
  await expect(ctl.locator('#live-line')).toContainText('on air: ● ', { timeout: 10_000 });
  await expect(cueRow(ctl, 'Ben')).toHaveClass(/on-air/);
  await expect(cueRow(ctl, 'Kick off')).toHaveClass(/on-air/);
  await expect(cueRow(ctl, 'Anna')).not.toHaveClass(/on-air/);
  await expect(ctl.locator('#v-allout')).toBeEnabled();

  // The board's cue shows air's score, the next goal counts from it, and a Re-take sends both with
  // the running clock, never the prepared 88.
  await cueRow(ctl, 'Kick off').click();
  await expect(ctl.locator('.field', { hasText: 'Score A' }).locator('input')).toHaveValue('89');
  await plus(ctl).click();
  await expect(bug.locator('#f1')).toHaveText('90', { timeout: 10_000 });
  from = rows.length;
  await ctl.locator('#v-retake').click();
  await expect.poll(() => program(from, 'Bug').map((m) => m.t)).toEqual(['update', 'play', 'cue']);
  expect(program(from, 'Bug')[0].data).toMatchObject({ f1: '90', f3: '84', f5: running });

  // A SECOND WINDOW stands in the same place, and its All out clears every layer.
  const second = await open('controller.html');
  await expect(cueRow(second, 'Kick off')).toHaveClass(/on-air/);
  await cueRow(second, 'Kick off').click();
  await expect(second.locator('.field', { hasText: 'Score A' }).locator('input')).toHaveValue('90');
  // A cue off air has what was last sent for it.
  await cueRow(second, 'Anna').click();
  await expect(second.locator('.field input').first()).toHaveValue('Anna Andersson');

  // THE TWO WINDOWS KEEP IN STEP (#4169): a goal in one is in the other's cue, a name typed there
  // and not sent yet stays, and either window's next send carries what the other put on air.
  const field = (p: Page, label: string) => p.locator('.field', { hasText: label }).locator('input');
  await cueRow(second, 'Kick off').click();
  await plus(ctl).click();
  await expect(field(second, 'Score A')).toHaveValue('91');
  await field(second, 'F0 ·').fill('ASHBY');
  await plus(ctl).click();
  await expect(field(second, 'Score A')).toHaveValue('92');
  // An Update the relay refused leaves the name unsent, so the next goal still leaves it alone.
  await second.route(`${origin}/relay/send`, (route) => route.abort(), { times: 1 });
  await second.locator('#v-update').click();
  await expect(second.locator('#feed')).toContainText('NOT CONFIRMED');
  await plus(ctl).click();
  await expect(field(second, 'Score A')).toHaveValue('93');
  await expect(field(second, 'F0 ·')).toHaveValue('ASHBY');
  from = rows.length;
  await second.locator('#v-update').click();
  await expect.poll(() => program(from, 'Bug')[0]?.data).toMatchObject({ f0: 'ASHBY', f1: '93', f5: running });
  await expect(field(ctl, 'F0 ·')).toHaveValue('ASHBY');
  from = rows.length;
  await ctl.locator('#v-retake').click();
  await expect.poll(() => program(from, 'Bug').map((m) => m.t)).toEqual(['update', 'play', 'cue']);
  expect(program(from, 'Bug')[0].data).toMatchObject({ f0: 'ASHBY', f1: '93', f5: running });
  // Sent, the name follows air again.
  await field(ctl, 'F0 ·').fill('ASHTON');
  await ctl.locator('#v-update').click();
  await expect(field(second, 'F0 ·')).toHaveValue('ASHTON');
  // A Take of another cue, read when only its values are in the log, is not the cue it replaces.
  await cueRow(second, 'Ben').click();
  await cueRow(ctl, 'Anna').click();
  const cut = rows.length + 1;
  let whole = false;
  await second.route((url) => url.origin === origin && url.pathname === '/relay/log', async (route) => {
    if (whole || route.request().frame() !== second.mainFrame()) return serve(route);
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    const head = Math.min(cut, rows.length);
    return route.fulfill({ json: { rows: rows.slice(0, head).filter((r) => r.id > after), head, log: rows[0].at } });
  });
  await ctl.locator('#v-take').click();
  await expect(cueRow(ctl, 'Anna')).toHaveClass(/on-air/);
  await second.waitForTimeout(1000);
  await expect(cueRow(second, 'Ben')).toHaveClass(/on-air/);
  await expect(second.locator('.field input').first()).toHaveValue('Ben Bergman');
  whole = true;
  await expect(cueRow(second, 'Anna')).toHaveClass(/on-air/);
  await expect(second.locator('.field input').first()).toHaveValue('Ben Bergman');
  from = rows.length;
  await second.locator('#v-allout').click();
  await expect.poll(() => shown(bug, '.scoreboard')).toBe('0');
  await expect.poll(() => shown(strap, '.lower-third')).toBe('0');
  await expect(second.locator('#live-line')).toHaveText('○ nothing on air');

  // The per-graphic panel's Stop carries no cue row: a page opened after it does not say on air.
  await cueRow(second, 'Ben').click();
  await takeSettled(second);
  await second.locator('#v-take').click();
  await expect(cueRow(second, 'Ben')).toHaveClass(/on-air/);
  await second.evaluate(async () => { await fetch('/relay/send', { method: 'POST', body: JSON.stringify({ graphic: 'Strap', stream: 'program', msg: { t: 'stop' } }) }); });
  await second.reload({ waitUntil: 'load' });
  await expect(second.locator('#live-line')).toHaveText('○ nothing on air');
  for (const p of [ctl, second, ...outputs]) await p.close();
});

// ── TWO WINDOWS, TWO CUES ON ONE CLOCK GRAPHIC (#4169): a duration's Take and a running correction
// send the clock twice in one press, and both rows come back before the page follows air again. ──
test('two exported controllers keep in step on a clock graphic: over a Take, a correction, a slow Update and a lost answer (#4169)', async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  const controller = await page.evaluate(async () => {
    const { emitGraphic } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { renderProductionControllerHtml } = await __noacgImport('/src/control/productionControllerHtml.ts');
    const board = {
      name: 'Board', js: '', assets: [],
      fields: [
        { field: 'f0', ftype: 'textfield' as const, title: 'Team', value: 'HOME' },
        { field: 'f1', ftype: 'number' as const, title: 'Score', value: '0' },
        { field: 'f2', ftype: 'textfield' as const, title: 'Time', value: '10:00' },
      ],
      html: '<div id="f0">HOME</div><div id="f1">0</div><div class="cd-clock imported-design-clock" id="f2" data-count="down" data-start="10:00">10:00</div>',
    };
    return renderProductionControllerHtml({
      show: 'Two windows', width: 1920, height: 1080,
      graphics: [{ ...emitGraphic(board, null), file: 'g0.html', layer: 1 }],
      cues: [
        { id: 'c1', label: 'First', graphic: 'Board', values: { f0: 'ONE', f1: '88', f2: '10:00' }, note: '' },
        { id: 'c2', label: 'Second', graphic: 'Board', values: { f0: 'TWO', f1: '5', f2: '10:00' }, note: '' },
      ],
    });
  });
  const { serve, rows } = relayServe(new Map([['controller.html', controller], ['g0.html', '<p>g</p>']]));
  const origin = 'http://two-windows.local';
  const open = async () => {
    const p = await context.newPage();
    await routeOrigin(p, origin, serve);
    await p.goto(`${origin}/controller.html`, { waitUntil: 'load' });
    await expect(p.locator('#live-line')).toHaveText('○ nothing on air');
    return p;
  };
  const a = await open();
  const b = await open();
  const field = (p: Page, key: string) => p.locator('.field', { hasText: `${key} ·` }).locator('input');
  const plus = (p: Page) => p.locator('.field', { hasText: 'F1 ·' }).locator('button.step', { hasText: '+' });
  const take = async (p: Page, id: string) => {
    await p.locator(`#cue-${id}`).click();
    await p.locator('#v-take').click();
    for (const w of [a, b]) await expect(w.locator(`#cue-${id}`)).toHaveClass(/on-air/);
  };
  type Msg = { t: string; data?: Record<string, string> };
  const lastWhole = () => rows.filter((r) => r.stream === 'program').map((r) => r.msg as Msg).filter((m) => m.data?.f0).at(-1)?.data;

  // The window that took it hears the other's goal, also after it corrected the running time.
  await take(a, 'c1');
  await b.locator('#cue-c1').click();
  await plus(b).click();
  await expect(field(a, 'F1')).toHaveValue('89');
  await field(a, 'F2').fill('9:00');
  await a.locator('#v-update').click();
  await expect(field(b, 'F2')).toHaveValue('9:00');
  await plus(b).click();
  await expect(field(a, 'F1')).toHaveValue('90');

  // Another cue there and the first one back, taken by the other window with no Out between.
  await take(a, 'c2');
  await takeSettled(b);
  await take(b, 'c1');
  await a.locator('#cue-c1').click();
  await expect(field(a, 'F0')).toHaveValue('ONE');
  await a.locator('#v-retake').click();
  await expect.poll(lastWhole).toMatchObject({ f0: 'ONE', f1: '90' });

  // A name typed back while the Update before it is still out stays as typed.
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await a.route(`${origin}/relay/send`, async (route) => { await held; return serve(route); }, { times: 1 });
  await field(a, 'F0').fill('ASHBY');
  await a.locator('#v-update').click();
  await field(a, 'F0').fill('ONE');
  await plus(b).click();
  await expect(b.locator('#feed')).toContainText('Score: 91');
  await a.waitForTimeout(600);
  await expect(field(a, 'F0')).toHaveValue('ONE');
  answer();
  await expect(field(b, 'F0')).toHaveValue('ASHBY');
  await expect(field(a, 'F0')).toHaveValue('ONE');
  await a.locator('#v-update').click();
  await expect(field(b, 'F0')).toHaveValue('ONE');

  // The other window's goal, unread when this one takes another cue, is in the cue it left.
  const score = Number(await field(b, 'F1').inputValue());
  await expect(field(a, 'F1')).toHaveValue(String(score));
  let read = () => {};
  let unread = Promise.resolve();
  const holdReads = () => { unread = new Promise<void>((resolve) => { read = resolve; }); };
  holdReads();
  await a.route((url) => url.origin === origin && url.pathname === '/relay/log', async (route) => { await unread; return serve(route); });
  await a.waitForTimeout(300);
  await plus(b).click();
  await expect(field(b, 'F1')).toHaveValue(String(score + 1));
  await a.locator('#cue-c2').click();
  await a.locator('#v-take').click();
  await expect(b.locator('#cue-c2')).toHaveClass(/on-air/);
  read();
  await expect(a.locator('#cue-c2')).toHaveClass(/on-air/);
  await a.locator('#cue-c1').click();
  await expect(field(a, 'F1')).toHaveValue(String(score + 1));

  // Before it has read its own Take back it presses Update on the cue it left: those values
  // reach the log after the Take, and are not the new cue's.
  await take(a, 'c1');
  holdReads();
  await a.waitForTimeout(300);
  await a.locator('#cue-c2').click();
  await a.locator('#v-take').click();
  await expect(b.locator('#cue-c2')).toHaveClass(/on-air/);
  await a.locator('#cue-c1').click();
  await a.locator('#v-update').click();
  await expect.poll(lastWhole).toMatchObject({ f0: 'ONE' });
  read();
  await expect(a.locator('#cue-c2')).toHaveClass(/on-air/);
  await a.locator('#cue-c2').click();
  await a.waitForTimeout(300);
  await expect(field(a, 'F0')).toHaveValue('TWO');
  await a.locator('#v-retake').click();
  await expect.poll(lastWhole).toMatchObject({ f0: 'TWO', f1: '5' });

  // A press made before a window has read the other's Take (#4267) shows on air and stays out of the
  // cue taken there, in both windows. First an Update of the cue it replaced, then a goal in cue 2,
  // which both windows follow again; then a goal for the cue it replaced.
  const crossed = async (press: () => Promise<void>) => {
    await take(a, 'c1');
    await a.locator('#cue-c1').click();
    holdReads();
    await a.waitForTimeout(300);
    await b.locator('#cue-c2').click();
    await takeSettled(b);
    await b.locator('#v-take').click();
    await expect(b.locator('#cue-c2')).toHaveClass(/on-air/);
    const at = rows.length;
    await press();
    await expect.poll(() => rows.slice(at).filter((r) => r.stream === 'program').map((r) => (r.msg as Msg & { cue?: string }).cue).at(-1)).toBe('c1');
    read();
    await expect(a.locator('#cue-c2')).toHaveClass(/on-air/);
    await a.locator('#cue-c2').click();
    await a.waitForTimeout(300);
    for (const w of [a, b]) await expect(field(w, 'F0')).toHaveValue('TWO');
  };
  await crossed(() => a.locator('#v-update').click());
  for (const w of [a, b]) await expect(field(w, 'F1')).toHaveValue('5');
  await plus(a).click();
  // Counted from the cue's own figure, not the one air still shows of the other.
  const both = '6';
  for (const w of [a, b]) await expect(field(w, 'F1')).toHaveValue(both);
  await b.locator('#v-update').click();
  await expect.poll(lastWhole).toMatchObject({ f0: 'TWO', f1: both });
  await expect(field(b, 'F2')).toHaveValue('10:00');
  await crossed(() => plus(a).click());
  for (const w of [a, b]) await expect(field(w, 'F1')).toHaveValue(both);
  // An action button's row too, with a figure typed into cue 2 just before its Take, which the other
  // window reads together with the crossed press; and a window opened after it finds the same.
  await field(b, 'F1').fill('40');
  await b.locator('#v-update').click();
  await expect(field(a, 'F1')).toHaveValue('40');
  await b.locator('#cue-c2').click();
  await field(b, 'F1').fill('41');
  await crossed(async () => {
    await b.evaluate(() => fetch('/relay/send', { method: 'POST', body: JSON.stringify({ graphic: 'Board', stream: 'program', msg: { t: 'event', event: 'goal', payload: { f1: '99' }, cue: 'c1' } }) }));
  });
  const late = await context.newPage();
  await routeOrigin(late, origin, serve);
  await late.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(late.locator('#cue-c2')).toHaveClass(/on-air/);
  await late.locator('#cue-c2').click();
  for (const w of [a, b, late]) await expect(field(w, 'F1')).toHaveValue('41');
  await late.close();

  // A goal the relay took and never answered: the log has it, so the cue keeps it past the window.
  await take(a, 'c1');
  await a.route(`${origin}/relay/send`, async (route) => {
    const { items } = route.request().postDataJSON() as { items: { graphic: string; stream: string; msg: unknown }[] };
    for (const it of items) rows.push({ id: rows.length + 1, at: Date.now(), ...it });
  }, { times: 1 });
  await plus(a).click();
  await expect(a.locator('#feed')).toContainText('NOT CONFIRMED', { timeout: 12_000 });
  await a.waitForTimeout(300);
  await expect(field(a, 'F1')).toHaveValue(String(score + 3));
  for (const p of [a, b]) await p.close();
});

// ── OUT, A RELOAD, AND BACK ON (#5015): a page just opened gives a cue off air what was last sent for
// it, as a page left open holds it, so the next Take goes on with the show. ──
test('a cue off air keeps its score, clocks and names when the exported controller is opened again, until a new show or a corrected package (#5015)', async ({ page, context }) => {
  test.setTimeout(150_000);
  await page.goto('/');
  const board = boardWithShotClock(await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    return { ...variantById('sb09')!.create({}), name: 'Board' };
  }));
  const packed = (name: string, score = '1') => page.evaluate(async ({ template, name, score }) => {
    const { emitGraphic } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { renderProductionControllerHtml } = await __noacgImport('/src/control/productionControllerHtml.ts');
    const timer = {
      name: 'Timer', js: '', assets: [],
      fields: [
        { field: 'f0', ftype: 'textarea' as const, title: 'Names', value: 'One\nTwo' },
        { field: 'f1', ftype: 'textfield' as const, title: 'Time', value: '10:00' },
      ],
      html: '<div id="f0"></div><div class="cd-clock imported-design-clock" id="f1" data-count="down" data-start="10:00">10:00</div>',
    };
    const values = Object.fromEntries(template.fields.map((f) => [f.field, String(f.value ?? '')]));
    return renderProductionControllerHtml({
      show: 'Back on', width: 1920, height: 1080,
      graphics: [{ ...emitGraphic(template, null), file: 'g0.html', layer: 1 }, { ...emitGraphic(timer, null), file: 'g1.html', layer: 2 }],
      cues: [
        { id: 'c1', label: 'First match', graphic: 'Board', values: { ...values, f0: name, f1: '1', f3: score }, note: '' },
        { id: 'c2', label: 'Second match', graphic: 'Board', values: { ...values, f1: '0', f3: '0' }, note: '' },
        { id: 'c3', label: 'Interval', graphic: 'Timer', values: { f0: 'One\nTwo', f1: '10:00' }, note: '' },
      ],
    });
  }, { template: board, name, score });
  const files = new Map([['controller.html', await packed('HOME')], ['g0.html', '<p>g</p>'], ['g1.html', '<p>g</p>']]);
  const { serve, rows } = relayServe(files);
  const origin = 'http://back-on.local';
  type Values = Record<string, string>;
  type Msg = { t: string; event?: string; data?: Values; cue?: string | null };
  const open = async (browser = context) => {
    const p = await browser.newPage();
    await routeOrigin(p, origin, serve);
    await p.goto(`${origin}/controller.html`, { waitUntil: 'load' });
    await expect(p.locator('#mode')).toHaveText('● SHOW');
    await expect(p.locator('#live-line')).not.toBeEmpty();
    return p;
  };
  const reload = async (p: Page) => {
    await p.reload({ waitUntil: 'load' });
    await expect(p.locator('#mode')).toHaveText('● SHOW');
    await expect(p.locator('#live-line')).not.toBeEmpty();
  };
  type Page_ = { cueValues: (cue: unknown) => Values; cueById: (id: string) => unknown };
  const held = (p: Page, id: string) => p.evaluate((cue) => { const w = window as unknown as Page_; return w.cueValues(w.cueById(cue)); }, id);
  const program = (from = 0) => rows.slice(from).filter((r) => r.stream === 'program').map((r) => r.msg as Msg);
  const last = (key: string, cue: string) => program().filter((m) => m.cue === cue && m.data?.[key] !== undefined).at(-1)?.data?.[key];
  const field = (p: Page, key: string) => p.locator('.field', { hasText: new RegExp(`^${key} · `) }).locator('input[type="text"], input[type="number"], textarea').first();
  const plus = (p: Page, key: string) => p.locator('.field', { hasText: new RegExp(`^${key} · `) }).locator('button.step', { hasText: '+' });
  const button = (p: Page, name: string) => p.locator('#editor-events').getByRole('button', { name: `⚡ ${name}`, exact: true });
  const select = (p: Page, id: string) => p.locator(`#cue-${id}`).click();
  /** Takes the cue and gives the values its Take sent. */
  const take = async (p: Page, id: string) => {
    await select(p, id);
    await takeSettled(p);
    const from = rows.length;
    await p.locator('#v-take').click();
    await expect(p.locator(`#cue-${id}`)).toHaveClass(/on-air/);
    await expect(left.locator(`#cue-${id}`)).toHaveClass(/on-air/);
    return program(from).find((m) => m.t === 'update' && Object.keys(m.data ?? {}).length > 1)!.data!;
  };
  const off = async (p: Page, id: string, verb = '#v-out') => {
    await p.locator(verb).click();
    await expect(p.locator(`#cue-${id}`)).not.toHaveClass(/on-air/);
    await expect(left.locator(`#cue-${id}`)).not.toHaveClass(/on-air/);
  };

  // LEFT OPEN all along, it presses nothing: it is what the page opened again must agree with.
  const left = await open();
  const ctl = await open();
  await take(ctl, 'c1');
  await plus(ctl, 'F3').click();
  await plus(ctl, 'F3').click();
  await expect.poll(() => last('f3', 'c1')).toBe('3');
  await button(ctl, 'Start clock').click();
  await button(ctl, 'Shot start').click();
  await expect.poll(() => last(SHOT_FIELD, 'c1')).toMatch(/@1\d{12}\//);
  await field(ctl, 'F2').fill('VISITORS');
  await ctl.locator('#v-update').click();
  await expect.poll(() => last('f2', 'c1')).toBe('VISITORS');
  await button(ctl, 'Shot stop').click();
  await expect.poll(() => last(SHOT_FIELD, 'c1')).toMatch(/^0:2\d@(p\d+)?\//);
  await off(ctl, 'c1');

  // The other cue of the board has its own score.
  await take(ctl, 'c2');
  await plus(ctl, 'F1').click();
  await expect.poll(() => last('f1', 'c2')).toBe('1');
  await off(ctl, 'c2');
  // An imported clock, corrected while it runs, and its list of names.
  await take(ctl, 'c3');
  await field(ctl, 'F0').fill('One\nTwo\nThree');
  await field(ctl, 'F1').fill('8:00');
  await ctl.locator('#v-update').click();
  await expect.poll(() => last('f0', 'c3')).toBe('One\nTwo\nThree');
  await off(ctl, 'c3', '#v-allout');

  // OPENED AGAIN: every cue as the page left open holds it, and nothing is sent by opening.
  const before = rows.length;
  await reload(ctl);
  // In another browser too, which has none of the words typed in this one.
  const elsewhere = await context.browser()!.newContext();
  const second = await open(elsewhere);
  for (const id of ['c1', 'c2', 'c3']) {
    const want = await held(left, id);
    expect(await held(ctl, id), id).toEqual(want);
    expect(await held(second, id), id).toEqual(want);
  }
  expect(rows.length).toBe(before);
  expect(await held(ctl, 'c1')).toMatchObject({ f0: 'HOME', f1: '1', f2: 'VISITORS', f3: '3' });
  expect(await held(ctl, 'c2')).toMatchObject({ f1: '1', f3: '0' });
  expect(await held(ctl, 'c3')).toEqual({ f0: 'One\nTwo\nThree', f1: '8:00' });
  await elsewhere.close();

  // THE NEXT TAKE GOES ON WITH THE MATCH: the score, and the clock running from where it was started.
  expect(await take(ctl, 'c1')).toMatchObject({ f2: 'VISITORS', f3: '3' });
  await button(ctl, 'Start clock').click();
  await expect.poll(() => last('f5', 'c1')).toMatch(/@1\d{12}\//);
  // When a running clock would reach 0:00, however its time is written.
  const ends = (value?: string) => {
    const [, m, s, at] = /^(\d+):(\d\d)@(1\d{12})\//.exec(value ?? '') ?? [];
    return (Number(m) * 60 + Number(s)) * 1000 + Number(at);
  };
  const end = ends(last('f5', 'c1'));
  await off(ctl, 'c1', '#v-allout');
  // Pressed before the page has read the log, the Take waits for it. One read of it fails.
  let lost = 0;
  await ctl.route((url) => url.origin === origin && url.pathname === '/relay/log' && url.searchParams.get('after') === '0', (route) =>
    route.request().frame() === ctl.mainFrame() && lost++ === 0 ? route.abort() : serve(route));
  const from = rows.length;
  await ctl.reload({ waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toHaveText('● SHOW');
  await ctl.locator('#v-take').click();
  await expect.poll(() => program(from).map((m) => m.t)).toEqual(['update', 'play', 'cue']);
  expect(program(from)[0].data).toMatchObject({ f1: '1', f2: 'VISITORS', f3: '3' });
  expect(ends(program(from)[0].data?.f5)).toBe(end);
  // A window open meanwhile presses on; the page opened again after its Out has that goal too.
  await expect(left.locator('#cue-c1')).toHaveClass(/on-air/);
  await select(left, 'c1');
  await plus(left, 'F3').click();
  await expect.poll(() => last('f3', 'c1')).toBe('4');
  await off(left, 'c1');
  await reload(ctl);
  expect(await held(ctl, 'c1')).toEqual(await held(left, 'c1'));
  expect(await held(ctl, 'c1')).toMatchObject({ f3: '4' });
  expect(ends((await held(ctl, 'c1')).f5)).toBe(end);
  // A score typed and not sent stays as typed.
  await select(ctl, 'c1');
  await field(ctl, 'F3').fill('5');
  await reload(ctl);
  expect(await held(ctl, 'c1')).toMatchObject({ f1: '1', f3: '5' });
  await select(ctl, 'c1');
  await field(ctl, 'F3').fill('4');

  // A button pressed on a cue that is not on air counts as well.
  await select(ctl, 'c2');
  await button(ctl, 'New shot').click();
  await expect.poll(() => last(SHOT_FIELD, 'c2')).toMatch(/@1\d{12}\//);
  const shot = await held(ctl, 'c2');
  await reload(ctl);
  expect(await held(ctl, 'c2')).toEqual(shot);

  // A CORRECTED PACKAGE over this one, its log still there: what was corrected comes from the package,
  // the rest goes on.
  // A name still on air from the package before stays that package's, also when it is sent again.
  await take(ctl, 'c1');
  files.set('controller.html', await packed('HOMETOWN'));
  await reload(ctl);
  await select(ctl, 'c1');
  await ctl.locator('#v-update').click();
  await expect.poll(() => program().at(-1)?.t).toBe('update');
  expect((await held(ctl, 'c1')).f0).toBe('HOME');
  await off(ctl, 'c1');
  // What the graphic's own panel plays after a Stop of its own is no cue's.
  await take(ctl, 'c2');
  await ctl.evaluate(async () => {
    const msgs = [{ t: 'stop' }, { t: 'update', data: { f1: '77' } }, { t: 'play' }, { t: 'stop' }];
    await fetch('/relay/send', { method: 'POST', body: JSON.stringify({ items: msgs.map((msg) => ({ graphic: 'Board', stream: 'program', msg })) }) });
  });
  await reload(ctl);
  expect(await held(ctl, 'c1')).toMatchObject({ f0: 'HOMETOWN', f2: 'VISITORS', f3: '4' });
  expect(ends((await held(ctl, 'c1')).f5)).toBe(end);
  expect(await held(ctl, 'c2')).toMatchObject({ f1: '1', f3: '0' });
  files.set('controller.html', await packed('HOMETOWN', '2'));
  await reload(ctl);
  expect(await held(ctl, 'c1')).toMatchObject({ f0: 'HOMETOWN', f2: 'VISITORS', f3: '2' });
  // The log of a package from before this does not say what a cue was prepared with.
  const marked = rows.map((r) => r.msg);
  for (const r of rows) r.msg = { ...(r.msg as Msg), prepared: undefined };
  await reload(ctl);
  expect(await held(ctl, 'c2')).toMatchObject({ f1: '0', f3: '0' });
  rows.forEach((r, i) => { r.msg = marked[i]; });

  // A NEW SHOW (#4158) starts from the prepared values.
  await left.close();
  rows.length = 0;
  await reload(ctl);
  expect(await held(ctl, 'c2')).toMatchObject({ f1: '0', f3: '0' });
  expect((await held(ctl, 'c3')).f1).toBe('10:00');
  await ctl.close();
});

// ── THE RELAY STOPS MID-SHOW (#4155) ──
test('the exported controller says that its relay stopped and which presses are not confirmed, and carries on when it is back (#4155)', async ({ page, context }) => {
  await page.goto('/');
  const controller = await page.evaluate(async () => {
    const { emitGraphic } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { renderProductionControllerHtml } = await __noacgImport('/src/control/productionControllerHtml.ts');
    const strap = { name: 'Strap', fields: [{ field: 'f0', ftype: 'textfield' as const, title: 'Name', value: 'Anna' }], js: '', assets: [], html: '<div id="f0">Anna</div>' };
    return renderProductionControllerHtml({
      show: 'Relay show', width: 1920, height: 1080,
      graphics: [{ ...emitGraphic(strap, null), file: 'g0.html', layer: 1 }],
      cues: [{ id: 'c1', label: 'Anna', graphic: 'Strap', values: { f0: 'Anna' }, note: '' }],
    });
  });
  const files = new Map([['controller.html', controller], ['g0.html', '<p>g</p>']]);
  const relay = relayServe(files);
  let stopped = false;
  let hung = false;
  const origin = 'http://stopped-relay.local';
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, (route) => (stopped ? route.abort() : hung ? new Promise<void>(() => {}) : relay.serve(route)));
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  const mode = ctl.locator('#mode');
  const last = ctl.locator('#feed-last');
  await expect(mode).toHaveText('● SHOW');
  await ctl.locator('#v-take').click();
  await expect(ctl.locator('#cue-c1')).toHaveClass(/on-air/);

  stopped = true;
  await expect(mode).toHaveText('○ RELAY NOT ANSWERING');
  const before = relay.rows.length;
  await ctl.locator('#v-retake').click();
  await expect(last).toContainText('NOT CONFIRMED, check the output: ⟳ Take: Anna · Strap');

  // Back with the same log: SHOW again, the cue still on air, and the lost press stays lost.
  stopped = false;
  await expect(mode).toHaveText('● SHOW');
  await expect(last).toContainText('The relay is answering again');
  await expect(ctl.locator('#cue-c1')).toHaveClass(/on-air/);
  expect(relay.rows.length).toBe(before);

  // A relay that takes the connection and never answers (a suspended process) counts as well.
  hung = true;
  await ctl.locator('#v-out').click();
  await expect(mode).toHaveText('○ RELAY NOT ANSWERING', { timeout: 10_000 });
  await expect(last).toContainText('NOT CONFIRMED, check the output: ■ Out: Strap', { timeout: 10_000 });
  await ctl.unrouteAll({ behavior: 'ignoreErrors' });
  await ctl.close();
});

// ── THE EXPORTED PAGES' IMPORTED CLOCK (#1887) ──────────────────────────────────────────────
//
// The standalone control panel and the production controller carry the wire's clock decision
// (control/matchClockPageJs.ts, pinned to control/matchClockWire.ts by
// scripts/clock-page-wire.test.mjs). This walks both pages over a relay and reads what they SEND:
// an imported duration's Take writes its origin before the play, a time corrected while it runs is
// stamped after its update, a resend of the same time moves nothing, and an Out holds it off air,
// exactly the values a hosted output writes. A native clock's Take sends no clock row, as before.
test('the exported panel and controller stamp an imported duration on Take, a running correction and Out (#1887)', async ({ page, context }) => {
  await page.goto('/');
  const pages = await page.evaluate(async () => {
    const { renderControlPanelHtml, emitGraphic } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { renderProductionControllerHtml } = await __noacgImport('/src/control/productionControllerHtml.ts');
    const fields = [
      { field: 'f1', ftype: 'textfield' as const, title: 'Home', value: 'HOME' },
      { field: 'f2', ftype: 'textfield' as const, title: 'Time', value: '0:30' },
    ];
    const duration = {
      name: 'Countdown', fields, js: '', assets: [],
      html: '<div id="f1">HOME</div><div class="cd-clock imported-design-clock" id="f2" data-count="down" data-start="0:30">0:30</div>',
    };
    const native = {
      name: 'Scorebug', fields: [fields[0], { ...fields[1], value: '45:00' }], js: '', assets: [],
      html: '<div id="f1">HOME</div><div class="sb-clock" id="f2" data-count="down" data-start="45:00">45:00</div>',
    };
    const graphics = [duration, native].map((t, i) => ({ ...emitGraphic(t, null), file: `g${i}.html`, layer: i + 1 }));
    return {
      panel: renderControlPanelHtml(duration, null),
      nativePanel: renderControlPanelHtml(native, null),
      controller: renderProductionControllerHtml({
        show: 'Clock show', graphics, width: 1920, height: 1080,
        cues: [
          { id: 'c1', label: 'Countdown', graphic: 'Countdown', values: { f1: 'HOME', f2: '0:30' }, note: '' },
          { id: 'c2', label: 'Scorebug', graphic: 'Scorebug', values: { f1: 'HOME', f2: '45:00' }, note: '' },
        ],
      }),
    };
  });

  const rows: { id: number; graphic: string; stream: string; msg: { t: string; event?: string; data?: Record<string, string> } }[] = [];
  let head = 0;
  let refusing: { page: string; until: Promise<void> } | null = null;
  let refused = 0;
  /** Every /relay/send request, refused or taken. */
  let requests = 0;
  /** Hold the named page's sends open until the answer this returns is called, then refuse them. */
  const refuseSends = (page: string) => {
    let release = () => {};
    refusing = { page, until: new Promise<void>((resolve) => { release = resolve; }) };
    refused = 0;
    return () => release();
  };
  const files = new Map([['panel.html', pages.panel], ['native.html', pages.nativePanel], ['controller.html', pages.controller], ['g0.html', '<p>g</p>'], ['g1.html', '<p>g</p>']]);
  const serve = (route: Route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/relay/ping') return route.fulfill({ json: { ok: true, v: 1, head } });
    if (url.pathname === '/relay/head') return route.fulfill({ json: { head } });
    if (url.pathname === '/relay/log') {
      const after = Number(url.searchParams.get('after') ?? '0');
      // Pages of at most 500, as relay.py and relay.ps1 answer.
      return route.fulfill({ json: { rows: rows.filter((r) => r.id > after).slice(0, 500), head } });
    }
    if (url.pathname === '/relay/send') {
      requests += 1;
      // A relay that holds one page's sends open and then refuses them (`refusing`).
      if (refusing && (route.request().headers().referer ?? '').endsWith(refusing.page)) {
        refused += 1;
        return refusing.until.then(() => route.fulfill({ status: 500, body: 'refused' }));
      }
      const body = route.request().postDataJSON() as { graphic?: string; msg?: unknown; items?: typeof rows };
      for (const item of body.items ?? [body as (typeof rows)[number]]) rows.push({ id: ++head, graphic: item.graphic, stream: item.stream || 'program', msg: item.msg });
      return route.fulfill({ json: { head } });
    }
    const file = files.get(url.pathname.replace(/^\//, ''));
    return file == null ? route.fulfill({ status: 404, body: 'nf' }) : route.fulfill({ status: 200, contentType: 'text/html', body: file });
  };
  /** How many refused sends each page has had its answer to. */
  const refusedAnswers = new Map<Page, number>();
  const refusedSeen = (p: Page) => refusedAnswers.get(p) ?? 0;
  const countRefusals = (p: Page) => p.on('response', (r) => {
    if (r.url().endsWith('/relay/send') && r.status() === 500) refusedAnswers.set(p, refusedSeen(p) + 1);
  });
  /** The program rows sent since `from`, as `t`, `t f2=value` or `event name`. */
  const sent = (from: number) => rows.slice(from).filter((r) => r.stream === 'program' && r.msg.t !== 'cue')
    .map((r) => (r.msg.data?.f2 !== undefined ? `${r.msg.t} f2=${r.msg.data.f2}` : r.msg.event ? `${r.msg.t} ${r.msg.event}` : r.msg.t));
  const STAMP = '1\\d{12}';
  const START = /^event clock_?start$/i;
  /** Rows of another graphic, so a page that boots must page through the whole log to find a clock. */
  const filler = (n: number) => { for (let i = 0; i < n; i++) rows.push({ id: ++head, graphic: 'Other', stream: 'program', msg: { t: 'cue' } }); };
  filler(600);

  // THE STANDALONE PANEL.
  const panel = await context.newPage();
  await panel.route('http://clock-relay.local/**', serve);
  countRefusals(panel);
  await panel.goto('http://clock-relay.local/panel.html', { waitUntil: 'load' });
  await expect.poll(() => panel.evaluate(() => (window as unknown as { relayOk?: boolean }).relayOk)).toBe(true);
  let from = rows.length;
  let asked = requests;
  await panel.getByRole('button', { name: '▶ Play' }).click();
  await expect.poll(() => sent(from).length).toBe(3);
  // ONE PRESS, ONE REQUEST (#2107): the relay serves requests on threads, so the Take's three rows
  // sent apart could land in its log in any order; one batch is logged in the order it was sent.
  expect(requests - asked, 'the Take goes to the relay as one request').toBe(1);
  const take = sent(from);
  expect(take[0], 'never taken, the duration holds its start time off air (#2117)').toBe('update f2=0:30@out/0:30/0:30');
  expect(take[1], 'the Take stamps its origin BEFORE the play').toMatch(new RegExp(`^update f2=0:30@${STAMP}/0:30/0:30$`));
  expect(take[2]).toBe('play');

  // Live off, so the correction airs on ✎ Update rather than on the keystroke.
  await panel.locator('#live').uncheck();
  from = rows.length;
  asked = requests;
  await panel.locator('.field[data-key="f2"] input').fill('0:20');
  await panel.getByRole('button', { name: '✎ Update' }).click();
  await expect.poll(() => sent(from).length).toBe(3);
  expect(requests - asked, 'the correction, the Start and its stamp go as one request').toBe(1);
  const correction = sent(from);
  expect(correction[0], 'a running correction is marked for its row').toMatch(/^update f2=0:20@0z\d+\/0:30\/0:20$/);
  expect(correction[1], 'an output that saw it run out first starts it again (#4175)').toMatch(START);
  expect(correction[2], '…and stamped after it').toMatch(new RegExp(`^update f2=0:20@${STAMP}/0:30/0:20$`));
  const stamped = correction[2].slice('update f2='.length);

  from = rows.length;
  await panel.locator('.field[data-key="f1"] input').fill('AWAY');
  await panel.getByRole('button', { name: '✎ Update' }).click();
  await expect.poll(() => sent(from).length).toBe(1);
  expect(sent(from), 'a score Update resends the running clock, and moves nothing').toEqual([`update f2=${stamped}`]);

  from = rows.length;
  asked = requests;
  await panel.getByRole('button', { name: '■ Stop' }).click();
  await expect.poll(() => sent(from).length).toBe(2);
  expect(requests - asked, 'the Out and its banked clock go as one request').toBe(1);
  expect(sent(from)[0]).toBe('stop');
  expect(sent(from)[1], 'the Out holds it off air').toMatch(/^update f2=0:[12]\d@out\/0:30\/0:20$/);

  // A native clock's panel: a Take carries no clock row (its clock moves on its own verbs only).
  const nativePanel = await context.newPage();
  await nativePanel.route('http://clock-relay.local/**', serve);
  await nativePanel.goto('http://clock-relay.local/native.html', { waitUntil: 'load' });
  await expect.poll(() => nativePanel.evaluate(() => (window as unknown as { relayOk?: boolean }).relayOk)).toBe(true);
  from = rows.length;
  await nativePanel.getByRole('button', { name: '▶ Play' }).click();
  await expect.poll(() => sent(from).length).toBe(2);
  expect(sent(from)).toEqual(['update f2=45:00', 'play']);

  // THE PRODUCTION CONTROLLER.
  const ctl = await context.newPage();
  await ctl.route('http://clock-relay.local/**', serve);
  countRefusals(ctl);
  await ctl.goto('http://clock-relay.local/controller.html', { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toHaveText('● SHOW');
  await ctl.locator('#cue-c1').click();
  from = rows.length;
  await ctl.locator('#v-take').click();
  await expect.poll(() => sent(from).length).toBe(3);
  // It booted at the head of the same relay the panel drove, and learned the panel's Out from the
  // log: the time typed off air is the new length, and the Take counts it from this press.
  expect(sent(from)[0]).toBe('update f2=0:30@out/0:30/0:30');
  expect(sent(from)[1]).toMatch(new RegExp(`^update f2=0:30@${STAMP}/0:30/0:30$`));
  expect(sent(from)[2]).toBe('play');
  const ctlTake = sent(from)[1].slice('update f2='.length);

  // THE PANEL'S TIME BOX FOLLOWS THE SHARED CLOCK (#2110): it last sent 0:20, the controller's Take
  // counts 0:30, and once the panel has read that row its box says 0:30, so its next score Update
  // resends the running clock and moves nothing, never 0:20 as a correction.
  const ctlTakeRows = rows.length;
  await panel.waitForResponse((r) => r.url().includes('/relay/log') && Number(new URL(r.url()).searchParams.get('after')) >= ctlTakeRows);
  await expect(panel.locator('.field[data-key="f2"] input')).toHaveValue('0:30');
  from = rows.length;
  await panel.getByRole('button', { name: '✎ Update' }).click();
  await expect.poll(() => sent(from).length).toBe(1);
  expect(sent(from), 'a score Update after another page moved the clock resends that clock').toEqual([`update f2=${ctlTake}`]);

  // ✎ Update acts on the cue the log says is on air.
  await expect(ctl.locator('#v-update')).toBeEnabled();
  from = rows.length;
  await ctl.locator('.field', { hasText: 'Time' }).locator('input').fill('0:20');
  await ctl.locator('#v-update').click();
  await expect.poll(() => sent(from).length).toBe(3);
  expect(sent(from)[0]).toMatch(/^update f2=0:20@0z\d+\/0:30\/0:20$/);
  expect(sent(from)[1]).toMatch(START);
  expect(sent(from)[2]).toMatch(new RegExp(`^update f2=0:20@${STAMP}/0:30/0:20$`));

  // THE PANEL'S OWN SEND THAT THE RELAY REFUSES: its correction is held open while another window
  // moves the clock, then refused. The panel skipped the other window's row while its own was out,
  // and takes it back once its own is refused (checked by the panel's ■ Stop below). It has read
  // the controller's correction first, so its 0:10 corrects the running clock.
  const correctionRows = rows.length;
  await panel.waitForResponse((r) => r.url().includes('/relay/log') && Number(new URL(r.url()).searchParams.get('after')) >= correctionRows);
  const refuse = refuseSends('/panel.html');
  await panel.locator('.field[data-key="f2"] input').fill('0:10');
  await panel.getByRole('button', { name: '✎ Update' }).click();
  await expect.poll(() => refused).toBe(1);

  // A SECOND CONTROLLER WINDOW (or this one reloaded) learns the running clock from the log, 600
  // rows back and past the relay's 500-row page, and the 0:20 its live cue last sent (#4153): its
  // Take resends that and moves nothing, never its prepared 0:30 as a correction, and then counts the
  // length from this press, as the first window's own Take would.
  // ITS TAKE IS PRESSED BEFORE THAT READ IS DONE (#2074): the press waits for the read, so it works
  // from the running clock and not from the design's 0:30.
  filler(600);
  let answerBoot2 = () => {};
  const boot2 = new Promise<void>((resolve) => { answerBoot2 = resolve; });
  let boot2Held = false;
  const ctl2 = await context.newPage();
  await ctl2.route('http://clock-relay.local/**', (route) => {
    const url = new URL(route.request().url());
    const after = Number(url.searchParams.get('after') ?? '-1');
    // The boot read's second page (rows past the relay's 500-row page), held back until answered.
    if (url.pathname !== '/relay/log' || boot2Held || after <= 0 || after >= head) return serve(route);
    boot2Held = true;
    return boot2.then(() => serve(route));
  });
  await ctl2.goto('http://clock-relay.local/controller.html', { waitUntil: 'load' });
  await expect(ctl2.locator('#mode')).toHaveText('● SHOW');
  await expect.poll(() => boot2Held, 'the boot read is on its second page').toBe(true);
  await ctl2.locator('#cue-c1').click();
  from = rows.length;
  await ctl2.locator('#v-take').click();
  await ctl2.evaluate(() => new Promise((r) => setTimeout(r, 300)));
  expect(sent(from), 'nothing is sent while the boot read is out').toEqual([]);
  answerBoot2();
  await expect.poll(() => ctl2.evaluate(() => (window as unknown as { clocks: Record<string, { held?: string }> }).clocks['program|Countdown']?.held)).toMatch(/^0:30@1/);
  await expect.poll(() => sent(from).length).toBe(3);
  expect(sent(from)[0]).toMatch(new RegExp(`^update f2=0:20@${STAMP}/0:30/0:20$`));
  expect(sent(from)[1]).toMatch(new RegExp(`^update f2=0:30@${STAMP}/0:30/0:20$`));
  expect(sent(from)[2]).toBe('play');
  await ctl2.close();

  // THE STANDALONE PANEL FOLLOWS THE RELAY TOO: still open from above, it has read the clock the
  // controller set, so its ■ Stop banks that clock off air (length 0:30, sent 0:20), never the
  // value it last sent itself, which was already off air and would bank nothing.
  const heard = rows.length;
  await panel.waitForResponse((r) => r.url().includes('/relay/log') && Number(new URL(r.url()).searchParams.get('after')) >= heard);
  refuse();
  await expect.poll(() => refusedSeen(panel)).toBe(1);
  refusing = null;
  from = rows.length;
  await panel.getByRole('button', { name: '■ Stop' }).click();
  await expect.poll(() => sent(from).length).toBe(2);
  expect(sent(from)[0]).toBe('stop');
  expect(sent(from)[1]).toMatch(/^update f2=0:[23]\d@out\/0:30\/0:20$/);
  const banked = sent(from)[1].slice('update f2='.length);

  // Back on the first controller window, which follows that row: the clock is off air already, so
  // its Out sends no clock row, exactly as the wire reads an Out of a clock held off air.
  await expect.poll(() => ctl.evaluate(() => (window as unknown as { clocks: Record<string, { held?: string }> }).clocks['program|Countdown']?.held)).toBe(banked);
  from = rows.length;
  await ctl.locator('#v-out').click();
  await expect.poll(() => rows.slice(from).length).toBeGreaterThan(0);
  await expect.poll(() => sent(from)).toEqual(['stop']);

  // THE CONTROLLER'S OWN SEND THAT THE RELAY REFUSES, as the panel's above: its correction is held
  // open while the panel moves the clock, then refused. The controller takes the panel's row back
  // instead of its value from before the send, so its Out banks the panel's clock (sent 0:10).
  // The Out above is on the controller's tally first, so its toggle takes the cue again.
  await expect.poll(() => ctl.evaluate(() => (window as unknown as { pgmLive: Record<string, string> }).pgmLive.Countdown ?? null)).toBeNull();
  from = rows.length;
  await ctl.locator('#v-take').click();
  await expect.poll(() => sent(from)).toContain('play');
  await expect.poll(() => ctl.evaluate(() => (window as unknown as { clocks: Record<string, { held?: string }> }).clocks['program|Countdown']?.held)).toMatch(/^0:20@1\d+\/0:20\/0:20$/);
  const refuseCtl = refuseSends('/controller.html');
  await ctl.locator('.field', { hasText: 'Time' }).locator('input').fill('0:15');
  await ctl.locator('#v-update').click();
  // Two held open: the preview refresh the typing sends, and the correction.
  await expect.poll(() => refused).toBe(2);
  // The panel has read the controller's Take, so its box follows it (#2110) and 0:10 typed there
  // corrects the running clock.
  const takeRows = rows.length;
  await panel.waitForResponse((r) => r.url().includes('/relay/log') && Number(new URL(r.url()).searchParams.get('after')) >= takeRows);
  await expect(panel.locator('.field[data-key="f2"] input')).toHaveValue('0:20');
  from = rows.length;
  await panel.locator('.field[data-key="f2"] input').fill('0:10');
  await panel.getByRole('button', { name: '✎ Update' }).click();
  await expect.poll(() => sent(from).length).toBe(3);
  expect(sent(from)[2]).toMatch(new RegExp(`^update f2=0:10@${STAMP}/0:20/0:10$`));
  const panelRow = rows.length;
  await ctl.waitForResponse((r) => r.url().includes('/relay/log') && Number(new URL(r.url()).searchParams.get('after')) >= panelRow);
  refuseCtl();
  await expect.poll(() => refusedSeen(ctl)).toBe(2);
  refusing = null;
  from = rows.length;
  await ctl.locator('#v-out').click();
  await expect.poll(() => sent(from).length).toBe(2);
  expect(sent(from)[0]).toBe('stop');
  expect(sent(from)[1], 'the Out banks the panel\'s clock').toMatch(/^update f2=0:\d\d@out\/0:20\/0:10$/);

  // A CONTROLLER WHOSE BOOT READ ANSWERS LATE: its poll has already taken the panel's newer clock
  // row, and the late read's older rows do not put the older clock back.
  // The last page of its boot read, held back: it answers the log as it stood when it was asked,
  // as a slow answer does, and arrives after the poll has taken a newer row.
  let answerBootRead = () => {};
  const bootRead = new Promise<void>((resolve) => { answerBootRead = resolve; });
  let lastPageHeld = false;
  let lateAnswered = false;
  const ctl3 = await context.newPage();
  await ctl3.route('http://clock-relay.local/**', (route) => {
    const url = new URL(route.request().url());
    const after = Number(url.searchParams.get('after') ?? '-1');
    const left = rows.filter((r) => r.id > after);
    if (url.pathname !== '/relay/log' || lastPageHeld || after >= head || left.length > 500) return serve(route);
    lastPageHeld = true;
    const answer = { rows: left, head };
    return bootRead.then(() => route.fulfill({ json: answer })).then(() => { lateAnswered = true; });
  });
  await ctl3.goto('http://clock-relay.local/controller.html', { waitUntil: 'load' });
  await expect(ctl3.locator('#mode')).toHaveText('● SHOW');
  // The panel has read the controller's Out, so 0:12 typed off air is one row, the new length.
  const outRows = rows.length;
  await panel.waitForResponse((r) => r.url().includes('/relay/log') && Number(new URL(r.url()).searchParams.get('after')) >= outRows);
  from = rows.length;
  await panel.locator('.field[data-key="f2"] input').fill('0:12');
  await panel.getByRole('button', { name: '✎ Update' }).click();
  await expect.poll(() => sent(from).length).toBe(1);
  const newest = sent(from)[0].slice('update f2='.length);
  const held3 = () => ctl3.evaluate(() => (window as unknown as { clocks: Record<string, { held?: string }> }).clocks['program|Countdown']?.held ?? null);
  await expect.poll(held3).toBe(newest);
  expect(lastPageHeld, 'the boot read reached its last page').toBe(true);
  answerBootRead();
  await expect.poll(() => lateAnswered).toBe(true);
  // A task later, the page has read the late page.
  await ctl3.evaluate(() => new Promise((r) => setTimeout(r, 50)));
  expect(await held3(), 'the late boot read leaves the newer clock').toBe(newest);
  await ctl3.close();

  // THE PANEL'S CORRECTION REFUSED WITH NO OTHER ROW MEANWHILE: the panel goes back to the clock
  // the relay confirmed (the controller's Take), which the relay's outputs still run, so its Stop
  // banks that clock (sent 0:15), never the refused 0:05.
  await expect.poll(() => ctl.evaluate(() => (window as unknown as { pgmLive: Record<string, string> }).pgmLive.Countdown ?? null)).toBeNull();
  from = rows.length;
  await ctl.locator('#v-take').click();
  await expect.poll(() => sent(from)).toContain('play');
  const confirmed = sent(from).filter((r) => /@1\d+\//.test(r)).at(-1)!.slice('update f2='.length);
  expect(confirmed).toMatch(/^0:15@1\d+\/0:15\/0:15$/);
  const takenRows = rows.length;
  await panel.waitForResponse((r) => r.url().includes('/relay/log') && Number(new URL(r.url()).searchParams.get('after')) >= takenRows);
  const refuseAgain = refuseSends('/panel.html');
  const refusedBefore = refusedSeen(panel);
  await panel.locator('.field[data-key="f2"] input').fill('0:05');
  await panel.getByRole('button', { name: '✎ Update' }).click();
  await expect.poll(() => refused).toBe(1);
  refuseAgain();
  await expect.poll(() => refusedSeen(panel)).toBe(refusedBefore + 1);
  refusing = null;
  from = rows.length;
  await panel.getByRole('button', { name: '■ Stop' }).click();
  await expect.poll(() => sent(from).length).toBe(2);
  expect(sent(from)[0]).toBe('stop');
  expect(sent(from)[1], 'the Stop banks the clock the relay confirmed').toMatch(/^update f2=0:1\d@out\/0:15\/0:15$/);

  // The native scorebug's Take on the same controller: no clock row.
  await ctl.locator('#cue-c2').click();
  from = rows.length;
  await ctl.locator('#v-take').click();
  await expect.poll(() => sent(from).length).toBe(2);
  expect(sent(from)).toEqual(['update f2=45:00', 'play']);
  for (const p of [panel, nativePanel, ctl]) await p.close();
});

test('a match clock and a shot clock: the exported panel and controller stamp both, and a reloaded page has both (#769)', async ({ page, context }) => {
  await page.goto('/');
  const board = boardWithShotClock(await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    return { ...variantById('sb09')!.create({}), name: 'Board' };
  }));
  const files = await page.evaluate(async (template) => {
    const { renderControlPanelHtml, emitGraphic } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { renderProductionControllerHtml } = await __noacgImport('/src/control/productionControllerHtml.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const values = Object.fromEntries(template.fields.map((f) => [f.field, String(f.value ?? '')]));
    const show = shows.createShowNamed('Two clocks');
    shows.addGraphicToShow(show.id, template, { graphicId: createGraphic(template, { name: 'Board' }).doc!.id });
    return {
      zip: await (await buildShowZipFor(shows.loadShows().find((s) => s.id === show.id)!, 'html-overlay')).generateAsync({ type: 'base64' }),
      panel: renderControlPanelHtml(template, null),
      controller: renderProductionControllerHtml({
        show: 'Two clocks', width: 1920, height: 1080,
        graphics: [{ ...emitGraphic(template, null), file: 'g0.html', layer: 1 }],
        cues: ['c1', 'c2'].map((id) => ({ id, label: `Board ${id}`, graphic: 'Board', values, note: '' })),
      }),
    };
  }, board);
  type Msg = { t: string; event?: string; data?: Record<string, string> };
  const RUNS = /^\d+:\d\d@1\d{12}\/0:24\/0:24$/;
  const HELD = /^0:2\d@(p\d+)?\/0:24\/0:24$/;
  const RUNS_ON = /^0:\d\d@1\d{12}\/0:24\/0:24$/;
  /** The last value the log has for a field, and the log's messages. */
  const last = (rows: { msg: unknown }[], field: string) => rows.map((r) => (r.msg as Msg).data?.[field]).filter((v) => v !== undefined).pop();

  for (const at of ['panel', 'controller'] as const) {
    const relay = relayServe(new Map([['page.html', files[at]], ['g0.html', '<p>g</p>']]));
    const ctl = await context.newPage();
    const origin = `http://two-clocks-${at}.local`;
    await routeOrigin(ctl, origin, relay.serve);
    await ctl.goto(`${origin}/page.html`, { waitUntil: 'load' });
    if (at === 'panel') {
      await expect.poll(() => ctl.evaluate(() => (window as unknown as { relayOk?: boolean }).relayOk)).toBe(true);
      await ctl.getByRole('button', { name: '▶ Play' }).click();
    } else {
      await expect(ctl.locator('#mode')).toHaveText('● SHOW');
      await ctl.locator('#cue-c1').click();
      await ctl.locator('#v-take').click();
    }
    await expect.poll(() => relay.rows.some((r) => (r.msg as Msg).t === 'play')).toBe(true);
    const button = (name: string) => ctl.getByRole('button', { name: new RegExp(`^(⚡ )?${name}$`) });
    await button('Start clock').click();
    await button('Shot start').click();
    await expect.poll(() => last(relay.rows, SHOT_FIELD), at).toMatch(RUNS);
    const order = relay.rows.map((r) => r.msg as Msg);
    const pressed = order.findIndex((m) => m.event === 'shotStart');
    expect(order[pressed - 1].data?.[SHOT_FIELD], 'the origin goes before the press').toMatch(RUNS);
    // The box shows the time alone, and an Update resends both clocks with their origins.
    await (at === 'panel' ? ctl.getByRole('button', { name: '✎ Update' }) : ctl.locator('#v-update')).click();
    await expect.poll(() => { const m = relay.rows[relay.rows.length - 1].msg as Msg; return m.t === 'update' && Object.keys(m.data ?? {}).length > 2; }).toBe(true);
    const whole = (relay.rows[relay.rows.length - 1].msg as Msg).data!;
    expect(whole[SHOT_FIELD]).toMatch(RUNS);
    expect(whole.f5).toMatch(/@1\d{12}\//);
    const box = at === 'panel' ? ctl.locator(`.field[data-key="${SHOT_FIELD}"] input`) : ctl.locator('.field', { hasText: `${SHOT_FIELD.toUpperCase()} · ` }).locator('input');
    await expect(box).toHaveValue('0:24');
    // A page that reloads resends what it held, then Shot stop holds one clock and Stop clock both.
    if (at === 'panel') {
      await ctl.reload({ waitUntil: 'load' });
      await expect.poll(() => ctl.evaluate(() => (window as unknown as { relayOk?: boolean }).relayOk)).toBe(true);
      await expect(box).toHaveValue('0:24');
    }
    await button('Shot stop').click();
    await expect.poll(() => last(relay.rows, SHOT_FIELD), at).toMatch(HELD);
    expect(last(relay.rows, 'f5'), 'the match clock runs on').toMatch(/@1\d{12}\//);
    // A TIME TYPED WHILE IT RUNS runs on from the press, and a score sent after it resends that (#4406).
    const matchBox = at === 'panel' ? ctl.locator('.field[data-key="f5"] input') : ctl.locator('.field', { hasText: /^F5 · / }).locator('input[type="text"]');
    const send = at === 'panel' ? ctl.getByRole('button', { name: '✎ Update' }) : ctl.locator('#v-update');
    await matchBox.fill('5:00');
    await send.click();
    await expect.poll(() => last(relay.rows, 'f5'), at).toMatch(/^5:00@1\d{12}\/10:00\/5:00$/);
    const corrected = last(relay.rows, 'f5');
    await expect(matchBox).toHaveValue('5:00');
    const sentBefore = relay.rows.length;
    await send.click();
    await expect.poll(() => relay.rows.length).toBeGreaterThan(sentBefore);
    expect(last(relay.rows, 'f5'), 'a resend moves nothing').toBe(corrected);
    await ctl.waitForTimeout(1_100);
    await button('Shot start').click();
    await expect.poll(() => last(relay.rows, SHOT_FIELD)).toMatch(RUNS);
    await button('Stop clock').click();
    await expect.poll(() => last(relay.rows, SHOT_FIELD)).toMatch(HELD);
    expect(last(relay.rows, 'f5'), 'Stop banks the time on screen, not the time typed').toMatch(/^4:5\d@(p\d+)?\/10:00\/5:00$/);
    // The box shows that time now, so the time last sent is an edit there.
    await expect(matchBox).toHaveValue(/^4:5\d$/);
    await matchBox.fill('5:00');
    await send.click();
    await expect.poll(() => last(relay.rows, 'f5'), at).toBe('5:00@/10:00/5:00');
    // THE MATCH CLOCK ENDS BY ITSELF (#4535): the shot clock stopped with it. Two Updates one after the
    // other resend the time it had then, and so does a late Stop.
    for (const retyped of at === 'panel' ? [false, true] : [false]) {
      if (retyped) await ctl.locator('#live').uncheck();
      await matchBox.fill('0:03');
      await send.click();
      await expect.poll(() => last(relay.rows, 'f5'), at).toBe('0:03@/10:00/0:03');
      await button('Start clock').click();
      await button('Shot start').click();
      await expect.poll(() => last(relay.rows, SHOT_FIELD), at).toMatch(RUNS_ON);
      const wire = (field: string) => last(relay.rows, field)!;
      const zeroAt = Number(wire('f5').split('@')[1].split('/')[0]) + 3_000;
      const shotAt = Number(wire(SHOT_FIELD).split('@')[1].split('/')[0]);
      const left = Number(wire(SHOT_FIELD).split('@')[0].split(':')[1]) * 1000 - (zeroAt - shotAt);
      await expect.poll(() => Date.now(), { timeout: 10_000 }).toBeGreaterThan(zeroAt + 1_500);
      const wholes = () => relay.rows.filter((r) => Object.keys((r.msg as Msg).data ?? {}).length > 2).length;
      const wholesBefore = wholes();
      // With Live off, the same time typed again in the box is no new time.
      if (retyped) {
        const shown = await box.inputValue();
        await box.fill('0:01');
        await box.fill(shown);
      }
      await send.click();
      await send.click();
      await expect.poll(wholes).toBe(wholesBefore + 2);
      const time = (value: string) => { const [, s, part] = /^0:(\d\d)@(?:p(\d+))?\//.exec(value)!; return Number(s) * 1000 - Number(part ?? 0); };
      expect(time(wire(SHOT_FIELD)), at).toBe(left);
      await button('Stop clock').click();
      await expect.poll(() => wire('f5')).toBe('0:00@/10:00/0:03');
      expect(time(wire(SHOT_FIELD)), at).toBe(left);
    }
    await matchBox.fill('5:00');
    await send.click();
    await expect.poll(() => last(relay.rows, 'f5'), at).toBe('5:00@/10:00/5:00');
    if (at === 'controller') {
      // Another cue of the board runs the clock and stops it: the first cue's Take sends its time,
      // held, and never the start it was once sent with.
      const take = async (id: string) => {
        await ctl.locator(`#cue-${id}`).click();
        await ctl.locator('#v-take').click();
        await expect(ctl.locator(`#cue-${id}`)).toHaveClass(/on-air/);
      };
      await button('Start clock').click();
      await expect.poll(() => last(relay.rows, 'f5')).toMatch(/^5:00@1\d{12}\//);
      await expect(matchBox).toHaveValue('5:00');
      await take('c2');
      await button('Stop clock').click();
      await expect.poll(() => last(relay.rows, 'f5')).toMatch(/^(10:00|9:5\d)@(p\d+)?\//);
      await take('c1');
      const on = (stream: string) => last(relay.rows.filter((r) => (r.stream ?? 'program') === stream), 'f5');
      expect(on('program')).toBe('5:00@/10:00/5:00');
      expect(on('preview'), 'PREVIEW showed the time the Take sent').toBe('5:00');
      // Off air and reopened, the page still has the time typed.
      await ctl.locator('#v-out').click();
      await expect(ctl.locator('#cue-c1')).not.toHaveClass(/on-air/);
      await ctl.reload({ waitUntil: 'load' });
      await ctl.locator('#cue-c1').click();
      await expect(matchBox).toHaveValue('5:00');
    }
    await ctl.close();
  }

  // THE GRAPHIC ITSELF, reloaded after New shot: its log is replayed at once, and the replayed press
  // must not start the clock over at the reload.
  const zip = await JSZip.loadAsync(files.zip, { base64: true });
  const pack = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir && /\.(html|json)$/.test(n)) pack.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  }
  const relay = relayServe(pack);
  const origin = 'http://two-clocks-air.local';
  const [ctl, air] = [await context.newPage(), await context.newPage()];
  await routeOrigin(ctl, origin, relay.serve);
  await routeOrigin(air, origin, relay.serve);
  const file = (JSON.parse(pack.get('payload.json')!) as { graphics: { file: string }[] }).graphics[0].file;
  await air.goto(`${origin}/${file}?stream=program`, { waitUntil: 'load' });
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toHaveText('● SHOW');
  await ctl.locator('.cue').first().click();
  await ctl.locator('#v-take').click();
  await ctl.getByRole('button', { name: /^(⚡ )?New shot$/ }).click();
  const shot = async () => Number(((await air.locator(`#${SHOT_FIELD}`).textContent()) ?? '').split(':')[1]);
  await expect.poll(shot, { timeout: 15_000 }).toBeLessThanOrEqual(19);
  await air.reload({ waitUntil: 'load' });
  await expect.poll(() => air.evaluate(() => getComputedStyle(document.documentElement).opacity), { timeout: 15_000 }).toBe('1');
  await expect.poll(shot, { timeout: 5_000 }).toBeLessThanOrEqual(19);
  await air.waitForTimeout(300);
  expect(await shot()).toBeLessThanOrEqual(19);
  // The match clock, corrected while it runs: a reload goes on from there, and Stop holds what is on
  // screen (#4406).
  await ctl.getByRole('button', { name: /^(⚡ )?Start clock$/ }).click();
  await ctl.locator('.field', { hasText: /^F5 · / }).locator('input[type="text"]').fill('5:00');
  await ctl.locator('#v-update').click();
  const match = air.locator('#f5');
  await expect(match).toHaveText(/^4:5[0-7]$/, { timeout: 15_000 });
  await air.reload({ waitUntil: 'load' });
  await expect(match).toHaveText(/^4:5[0-6]$/, { timeout: 5_000 });
  await ctl.getByRole('button', { name: /^(⚡ )?Stop clock$/ }).click();
  await expect.poll(() => last(relay.rows, 'f5')).toMatch(/^4:[45]\d@(p\d+)?\//);
  await expect(match).toHaveText(last(relay.rows, 'f5')!.split('@')[0]);
  await ctl.close();
  await air.close();
});

// ── ONE COMPETITOR AFTER ANOTHER (#5123): a clock with data-new-run that ended by itself starts over with
// the next cue, on the real graphic in the page's own monitors. No row says that it ended. ──
test('controller.html: a run clock that ended by itself waits at the next cue\'s own time, and the same cue keeps the end', async ({ page, context }) => {
  test.setTimeout(150_000);
  await page.goto('/');
  const files = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { emitGraphic } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { renderProductionControllerHtml } = await __noacgImport('/src/control/productionControllerHtml.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const base = { ...variantById('sb09')!.create({}), name: 'Board' };
    const el = document.createElement('div');
    el.innerHTML = base.html;
    const clock = el.querySelector('#f5')!;
    clock.setAttribute('data-count', 'down');
    clock.setAttribute('data-start', '0:05');
    clock.setAttribute('data-new-run', '');
    clock.textContent = '0:05';
    const template = { ...base, html: el.innerHTML, fields: base.fields.map((f) => (f.field === 'f5' ? { ...f, value: '0:05' } : f)) };
    const values = Object.fromEntries(template.fields.map((f) => [f.field, String(f.value ?? '')]));
    const show = shows.createShowNamed('Runs');
    shows.addGraphicToShow(show.id, template, { graphicId: createGraphic(template, { name: 'Board' }).doc!.id });
    const zip = await buildShowZipFor(shows.loadShows().find((s) => s.id === show.id)!, 'html-overlay');
    const pack: Record<string, string> = {};
    for (const n of Object.keys(zip.files)) if (!zip.files[n].dir && /\.(html|json)$/.test(n)) pack[n.replace(/^[^/]+\//, '')] = await zip.file(n)!.async('string');
    const file = (JSON.parse(pack['payload.json']) as { graphics: { file: string }[] }).graphics[0].file;
    pack['controller.html'] = renderProductionControllerHtml({
      show: 'Runs', width: 1920, height: 1080,
      graphics: [{ ...emitGraphic(template, null), file, layer: 1 }],
      cues: ['nalle', 'bella'].map((id) => ({ id, label: `Run ${id}`, graphic: 'Board', values: { ...values, f0: id }, note: '' })),
    });
    return pack;
  });
  const { serve, rows } = relayServe(new Map(Object.entries(files)));
  const origin = 'http://one-after-another.local';
  const open = async () => {
    const p = await context.newPage();
    await routeOrigin(p, origin, serve);
    await p.goto(`${origin}/controller.html`, { waitUntil: 'load' });
    await expect(p.locator('#mode')).toHaveText('● SHOW');
    await expect(p.locator('#live-line')).not.toBeEmpty();
    return p;
  };
  type Msg = { t: string; event?: string; data?: Record<string, string> };
  const wire = () => rows.filter((r) => r.stream === 'program').map((r) => (r.msg as Msg).data?.f5).filter((v) => v !== undefined).pop();
  let ctl = await open();
  const shows = (stream: 'program' | 'preview') => ctl.frameLocator(`iframe[src*="stream=${stream}"]`).locator('#f5');
  const button = (name: string) => ctl.getByRole('button', { name: new RegExp(`^(⚡ )?${name}$`) });
  const box = () => ctl.locator('.field', { hasText: /^F5 · / }).locator('input[type="text"]');
  const select = (id: string) => ctl.locator(`#cue-${id}`).click();
  const take = async (id: string) => {
    await select(id);
    await takeSettled(ctl);
    await ctl.locator('#v-take').click();
    await expect(ctl.locator(`#cue-${id}`)).toHaveClass(/on-air/);
  };
  const runsOut = async () => {
    await button('Start clock').click();
    await expect(shows('program')).toHaveText('0:00', { timeout: 15_000 });
  };
  /** At its own time on both monitors, and it stays there until Start. */
  const waits = async (id: string) => {
    await expect.poll(wire).toBe(`0:05@/0:05/0:05~${id}`);
    await expect(shows('program')).toHaveText('0:05');
    await ctl.waitForTimeout(1_500);
    await expect(shows('program'), 'it waits for Start').toHaveText('0:05');
  };

  await take('nalle');
  await expect.poll(wire).toBe('0:05@/0:05/0:05~nalle');
  await runsOut();
  const ended = wire();
  expect(ended).toMatch(/^0:05@1\d{12}\/0:05\/0:05~nalle$/);

  // A name corrected and the same cue taken again keep the end.
  await ctl.locator('#v-update').click();
  await ctl.locator('#v-retake').click();
  await ctl.waitForTimeout(1_000);
  await expect(shows('program')).toHaveText('0:00');
  expect(wire()).toBe(ended);

  // The next cue, seen on PREVIEW first, with no Out between.
  await select('bella');
  await expect(shows('preview')).toHaveText('0:05');
  expect(wire()).toBe(ended);
  await take('bella');
  await waits('bella');
  await expect(box()).toHaveValue('0:05');

  // Its own run counts, and ends. A window that only looked on takes the next cue, and this one goes on.
  const second = await open();
  await runsOut();
  await second.locator('#cue-nalle').click();
  await takeSettled(second);
  await second.locator('#v-take').click();
  await expect(ctl.locator('#cue-nalle')).toHaveClass(/on-air/);
  await waits('nalle');
  await second.close();

  // A time typed and not sent is the run's from Start on, so the next cue with that same time starts over.
  await select('nalle');
  await box().fill('0:04');
  await button('Start clock').click();
  await expect.poll(wire).toMatch(/^0:04@1\d{12}\/0:05\/0:04~nalle$/);
  await expect(shows('program')).toHaveText('0:00', { timeout: 15_000 });
  await select('bella');
  await box().fill('0:04');
  await take('bella');
  await expect.poll(wire).toBe('0:04@/0:05/0:04~bella');
  await expect(shows('program')).toHaveText('0:04');
  await box().fill('0:05');
  await ctl.locator('#v-update').click();
  await waits('bella');

  // PREVIEW ran along with the run, which was stopped on air: the next cue stands still there.
  await button('Start clock').click();
  await select('bella');
  await expect(shows('preview')).toHaveText(/^0:0[1-4]$/);
  await button('Stop clock').click();
  await select('nalle');
  await expect(shows('preview')).toHaveText('0:04');
  await ctl.waitForTimeout(1_500);
  await expect(shows('preview')).toHaveText('0:04');
  await box().fill('0:05');
  await expect(shows('preview')).toHaveText('0:05');
  await select('bella');
  await button('Reset clock').click();
  await expect.poll(wire).toBe('0:05@/0:05/0:05~bella');

  // The page is reopened, and an Out comes before the next Take.
  await runsOut();
  await ctl.locator('#v-out').click();
  await expect(ctl.locator('#cue-bella')).not.toHaveClass(/on-air/);
  await ctl.close();
  ctl = await open();
  await take('bella');
  await ctl.waitForTimeout(1_000);
  await expect(shows('program'), 'the same cue after an Out and a reload').toHaveText('0:00');
  await take('nalle');
  await waits('nalle');

  // A Take the relay refused while the clock ran gives it back to the cue it belongs to.
  await button('Start clock').click();
  await expect.poll(wire).toMatch(/^0:05@1\d{12}\/0:05\/0:05~nalle$/);
  await ctl.route(`${origin}/relay/send`, (route) => {
    const { items } = route.request().postDataJSON() as { items: { stream?: string; msg: Msg }[] };
    return items.some((it) => it.stream === 'program') ? route.fulfill({ status: 500, body: 'no' }) : serve(route);
  });
  const at = wire();
  await select('bella');
  await ctl.locator('#v-take').click();
  await expect(ctl.locator('#feed')).toContainText('NOT CONFIRMED');
  await ctl.unroute(`${origin}/relay/send`);
  await expect(shows('program')).toHaveText('0:00', { timeout: 15_000 });
  await ctl.locator('#cue-nalle').click();
  await takeSettled(ctl);
  await ctl.locator('#v-retake').click();
  await ctl.waitForTimeout(1_000);
  await expect(shows('program')).toHaveText('0:00');
  expect(wire()).toBe(at);

  // Nothing on air: Start pressed for the next cue counts from that cue's own time, and is its run.
  await ctl.locator('#v-out').click();
  await expect(ctl.locator('#cue-nalle')).not.toHaveClass(/on-air/);
  await select('bella');
  await button('Start clock').click();
  await expect.poll(wire).toMatch(/^0:05@1\d{12}\/0:05\/0:05~bella$/);
  await ctl.close();

  // A page that cannot read the log does not know whose clock it is: its Take goes as it always did.
  ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.route((url) => url.origin === origin && url.pathname === '/relay/log', (route) => route.abort());
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toHaveText('● SHOW');
  await select('nalle');
  await takeSettled(ctl);
  await ctl.locator('#v-take').click();
  await expect.poll(wire, { timeout: 15_000 }).toBe('0:05');
  await ctl.close();
});

test('controller.html: a clock that stopped with the match clock keeps the last cue\'s time out of the next cue (#5123)', async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  const board = boardWithShotClock(await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    return { ...variantById('sb09')!.create({}), name: 'Board' };
  }));
  board.html = board.html.replace(`id="${SHOT_FIELD}"`, `id="${SHOT_FIELD}" data-new-run`);
  const controller = await page.evaluate(async (template) => {
    const { emitGraphic } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { renderProductionControllerHtml } = await __noacgImport('/src/control/productionControllerHtml.ts');
    const values = Object.fromEntries(template.fields.map((f) => [f.field, String(f.value ?? '')]));
    return renderProductionControllerHtml({
      show: 'Linked', width: 1920, height: 1080,
      graphics: [{ ...emitGraphic(template, null), file: 'g0.html', layer: 1 }],
      cues: ['nalle', 'bella'].map((id) => ({ id, label: `Run ${id}`, graphic: 'Board', values: { ...values, f0: id, f5: '0:04' }, note: '' })),
    });
  }, board);
  const { serve, rows } = relayServe(new Map([['controller.html', controller], ['g0.html', '<p>g</p>']]));
  const origin = 'http://linked-run.local';
  const ctl = await context.newPage();
  await routeOrigin(ctl, origin, serve);
  await ctl.goto(`${origin}/controller.html`, { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toHaveText('● SHOW');
  const wire = (field: string) => rows.map((r) => (r.msg as { data?: Record<string, string> }).data?.[field]).filter((v) => v !== undefined).pop();
  const button = (name: string) => ctl.getByRole('button', { name: new RegExp(`^(⚡ )?${name}$`) });
  const box = ctl.locator('.field', { hasText: `${SHOT_FIELD.toUpperCase()} · ` }).locator('input');
  await ctl.locator('#cue-nalle').click();
  await ctl.locator('#v-take').click();
  await expect(ctl.locator('#cue-nalle')).toHaveClass(/on-air/);
  await button('Start clock').click();
  await button('Shot start').click();
  await expect.poll(() => wire(SHOT_FIELD)).toMatch(/^0:24@1\d{12}\/0:24\/0:24~nalle$/);
  const zero = Number(wire('f5')!.split('@')[1].split('/')[0]) + 4_000;
  await expect.poll(() => Date.now(), { timeout: 10_000 }).toBeGreaterThan(zero + 500);
  await ctl.locator('#v-out').click();
  await expect(ctl.locator('#cue-nalle')).not.toHaveClass(/on-air/);
  await ctl.locator('#cue-bella').click();
  await button('Start clock').click();
  await expect.poll(() => wire(SHOT_FIELD)).toMatch(/^0:2\d@(p\d+)?\/0:24\/0:24~nalle$/);
  await ctl.waitForTimeout(500);
  await expect(box).toHaveValue('0:24');
  await ctl.reload({ waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toHaveText('● SHOW');
  await ctl.locator('#cue-bella').click();
  await ctl.waitForTimeout(500);
  await expect(box).toHaveValue('0:24');
  await takeSettled(ctl);
  await ctl.locator('#v-take').click();
  await expect.poll(() => wire(SHOT_FIELD)).toBe('0:24@/0:24/0:24~bella');
  await ctl.close();
});

test('an imported duration never taken: a time typed before a Reset is what the first Take counts, on the exported panel and controller (#2117)', async ({ page, context }) => {
  await page.goto('/');
  const built = await page.evaluate(async (markup) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const { svgSourceRevision } = await __noacgImport('/src/ai/svgInterpretation/contract.ts');
    const { IMPORTED_SVG } = await __noacgImport('/src/templates/importedDesign/svg.ts');
    const { renderControlPanelHtml, emitGraphic } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { renderProductionControllerHtml } = await __noacgImport('/src/control/productionControllerHtml.ts');
    const { clockSpecFromHtml } = await __noacgImport('/src/control/matchClockWire.ts');
    const draft = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
    const row = draft.svgFields.find((f) => f.on && f.clock)!;
    const svgClock = { candidateId: row.candidateId, mode: 'duration' as const, revision: svgSourceRevision(draft.designSvg!.markup) };
    const template = { ...IMPORTED_SVG.create({ designSvg: D.svgDesignOptions({ ...draft, svgClock }) }), name: 'Countdown' };
    const field = clockSpecFromHtml(template.html)!.field;
    const values = Object.fromEntries(template.fields.map((f) => [f.field, String(f.value ?? '')]));
    return {
      field,
      other: template.fields.find((f) => f.field !== field && f.ftype === 'textfield')?.field,
      panel: renderControlPanelHtml(template, null),
      controller: renderProductionControllerHtml({
        show: 'Duration show', width: 1920, height: 1080,
        graphics: [{ ...emitGraphic(template, null), file: 'g0.html', layer: 1 }],
        cues: [{ id: 'c1', label: 'Countdown', graphic: 'Countdown', values, note: '' }],
      }),
    };
  }, readFileSync(new URL('./fixtures/jev-svg/dev/score-clock-1.svg', import.meta.url), 'utf8'));
  const STAMP = '1\\d{12}';
  const clockRows = (rows: { stream: string; msg: unknown }[]) => rows
    .filter((r) => r.stream === 'program')
    .map((r) => (r.msg as { t: string; data?: Record<string, string> }))
    .filter((m) => m.t === 'update' && m.data?.[built.field] !== undefined)
    .map((m) => m.data![built.field]);

  // THE STANDALONE PANEL: Live off, 0:50 typed and not sent, Reset, then ▶ Play.
  const panelRelay = relayServe(new Map([['panel.html', built.panel]]));
  const panel = await context.newPage();
  await routeOrigin(panel, 'http://never-taken.local', panelRelay.serve);
  await panel.goto('http://never-taken.local/panel.html', { waitUntil: 'load' });
  await expect.poll(() => panel.evaluate(() => (window as unknown as { relayOk?: boolean }).relayOk)).toBe(true);
  await panel.locator('#live').uncheck();
  await panel.locator(`.field[data-key="${built.field}"] input`).fill('0:50');
  await panel.getByRole('button', { name: /^(⚡ )?Reset$/ }).click();
  await expect.poll(() => clockRows(panelRelay.rows).length).toBe(1);
  expect(clockRows(panelRelay.rows)[0], 'the Reset keeps the drawn time off air').toBe('12:08@out/12:08/12:08');
  await panel.getByRole('button', { name: '▶ Play' }).click();
  await expect.poll(() => clockRows(panelRelay.rows).length).toBe(3);
  expect(clockRows(panelRelay.rows)[1]).toBe('0:50@out/0:50/0:50');
  expect(clockRows(panelRelay.rows)[2], 'the Take counts the typed 0:50, not the drawn 12:08').toMatch(new RegExp(`^0:50@${STAMP}/0:50/0:50$`));

  // THE PRODUCTION CONTROLLER: the cue's time typed 0:50, Reset, then ⟳ TAKE.
  const ctlRelay = relayServe(new Map([['controller.html', built.controller], ['g0.html', '<p>g</p>'], ['panel.html', built.panel]]));
  const ctl = await context.newPage();
  await routeOrigin(ctl, 'http://never-taken.local', ctlRelay.serve);
  await ctl.goto('http://never-taken.local/controller.html', { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toHaveText('● SHOW');
  await ctl.locator('#cue-c1').click();
  await ctl.locator('.field', { hasText: `${built.field.toUpperCase()} · ` }).locator('input').fill('0:50');
  await ctl.getByRole('button', { name: /^(⚡ )?Reset$/ }).click();
  await expect.poll(() => clockRows(ctlRelay.rows).length).toBe(1);
  expect(clockRows(ctlRelay.rows)[0], 'the Reset keeps the drawn time off air').toBe('12:08@out/12:08/12:08');
  await ctl.locator('#v-take').click();
  await expect.poll(() => clockRows(ctlRelay.rows).length).toBe(3);
  expect(clockRows(ctlRelay.rows)[1]).toBe('0:50@out/0:50/0:50');
  const running = clockRows(ctlRelay.rows)[2];
  expect(running, 'the Take counts the typed 0:50, not the drawn 12:08').toMatch(new RegExp(`^0:50@${STAMP}/0:50/0:50$`));

  // A FRESH PANEL ON THAT RELAY, PRESSED BEFORE ITS BOOT READ IS DONE: the press waits for the read,
  // so it resends the running clock instead of reading the unknown clock as never taken and
  // putting the drawn time off air over it.
  let answerBoot = () => {};
  const boot = new Promise<void>((resolve) => { answerBoot = resolve; });
  let bootHeld = false;
  const fresh = await context.newPage();
  await routeOrigin(fresh, 'http://fresh-panel.local', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/relay/log' || bootHeld || url.searchParams.get('after') !== '0') return ctlRelay.serve(route);
    bootHeld = true;
    return boot.then(() => ctlRelay.serve(route));
  });
  await fresh.goto('http://fresh-panel.local/panel.html', { waitUntil: 'load' });
  await expect.poll(() => bootHeld, 'the boot read is out').toBe(true);
  await fresh.locator('#live').uncheck();
  const before = clockRows(ctlRelay.rows).length;
  // The held press keeps the values of its own moment: a field typed after it and not sent stays
  // staged, never riding the held press.
  expect(built.other, 'the design has a text field beside the clock').toBeTruthy();
  const other = fresh.locator(`.field[data-key="${built.other}"] input`);
  await other.fill('PRESSED');
  await fresh.getByRole('button', { name: '✎ Update' }).click();
  await other.fill('TYPED AFTER');
  // » Next, pressed after it, is held behind it too, so it reaches the relay after the Update.
  const rowsBefore = ctlRelay.rows.length;
  await fresh.getByRole('button', { name: '» Next' }).click();
  // ■ Stop, held too, banks the time at ITS press, not at the moment the read lets it go 2 s later.
  const stopFrom = Date.now();
  await fresh.getByRole('button', { name: '■ Stop' }).click();
  const stopTo = Date.now();
  await fresh.evaluate(() => new Promise((r) => setTimeout(r, 2200)));
  expect(ctlRelay.rows.length, 'nothing is sent while the boot read is out').toBe(rowsBefore);
  answerBoot();
  await expect.poll(() => ctlRelay.rows.slice(rowsBefore).map((r) => (r.msg as { t: string }).t)).toEqual(['update', 'next', 'stop', 'update']);
  expect(clockRows(ctlRelay.rows).length).toBe(before + 2);
  const origin = Number(running.split('@')[1].split('/')[0]);
  const at = (t: number) => { const s = Math.max(0, 50 - Math.floor((t - origin) / 1000)); return `0:${String(s).padStart(2, '0')}`; };
  const banked = clockRows(ctlRelay.rows)[before + 1];
  expect([`${at(stopTo)}@out/0:50/0:50`, `${at(stopFrom)}@out/0:50/0:50`], 'the held Stop banks the time at its press').toContain(banked);
  expect(clockRows(ctlRelay.rows)[before], 'the press resends the running clock').toBe(running);
  const held = ctlRelay.rows[rowsBefore].msg as { t: string; data?: Record<string, string> };
  expect(held.data![built.other!], 'the held press sends the value of its moment').toBe('PRESSED');
  await expect(fresh.locator(`.field[data-key="${built.field}"] input`)).toHaveValue('0:50');
  for (const p of [panel, ctl, fresh]) await p.close();
});

// A PRESS THE GRAPHIC REFUSES MOVES NOTHING (#4570). Home Ground's Second half pressed while the clock
// runs, or before kick-off, put 45:00 on air with the next Stop, Start or reload. Which presses count is
// scripts/relay-follow.test.mjs; here are the pages, the output and the order they send in.
async function homeGround(page: Page, context: BrowserContext, other: BrowserContext, surface: 'controller.html' | 'controlpanel.html', saved?: { html: string; css: string; js: string }) {
  await page.goto('/app');
  await awaitDurableReady(page);
  const b64 = await page.evaluate(async (saved) => {
    const { parsePack, installPack } = await __noacgImport('/src/packs/graphicsPack.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const raw = await (await fetch('/packs/home-ground.noacgpack.json')).json();
    // In place of its scorebug, when a test brings one.
    if (saved) Object.assign(raw.graphics.find((g: { js: string }) => g.js.includes('"secondHalf"')), saved);
    const { pack } = parsePack(JSON.stringify(raw));
    return (await buildShowZipFor(await installPack(pack!), 'html-overlay')).generateAsync({ type: 'base64' });
  }, saved && { html: saved.html, css: saved.css, js: saved.js });
  const zip = await JSZip.loadAsync(b64, { base64: true });
  const files = new Map<string, string>();
  for (const name of Object.keys(zip.files)) {
    if (!zip.files[name].dir && /\.(html|json)$/.test(name)) files.set(name.replace(/^[^/]+\//, ''), await zip.file(name)!.async('string'));
  }
  const file = [...files.keys()].find((name) => !name.endsWith('controlpanel.html') && name.includes('/') && files.get(name)!.includes(saved ? '"resumePlay"' : '"secondHalf"'))!;
  const relay = relayServe(files);
  const origin = 'http://refused-host.local';
  // The output is another browser's, as in OBS: it cannot answer the page.
  const air = await context.newPage();
  await routeOrigin(air, origin, relay.serve);
  await air.goto(`${origin}/${file}`);
  const ctl = await other.newPage();
  // What the page's reads and sends wait for, while a test holds them.
  const hold: { log?: Promise<void>; send?: Promise<void> } = {};
  await ctl.route(`${origin}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/relay/log') await hold.log;
    if (path === '/relay/send') await hold.send;
    return relay.serve(route);
  });
  await ctl.goto(`${origin}/${surface === 'controller.html' ? surface : `${file.split('/')[0]}/${surface}`}`);
  // A greyed ⚡ on air still presses (#1727); one that is truly disabled waits for its cue to be on air.
  const press = async (name: string) => {
    const button = ctl.getByRole('button', { name: new RegExp(`^(⚡ )?${name}$`) }).first();
    await expect.poll(() => button.evaluate((b) => (b as HTMLButtonElement).disabled)).toBe(false);
    await button.click({ force: true });
  };
  if (surface === 'controller.html') {
    await ctl.locator('.cue', { hasText: /clock/i }).first().click();
    await ctl.locator('#v-take').click();
  } else await press('▶ Play');
  await expect.poll(() => air.evaluate(() => (window as unknown as { noacgMachineState: () => { groups: Record<string, string> } }).noacgMachineState().groups.main)).not.toBe('off');
  const reads = () => air.locator('#digits').textContent();
  const clock = () => air.evaluate(() => (window as unknown as { noacgMachineState: () => { groups: Record<string, string> } }).noacgMachineState().groups.clock);
  const events = () => relay.rows.map((r) => r.msg as { t: string; event?: string; refused?: boolean }).filter((m) => m.t === 'event').map((m) => (m.refused ? `${m.event}, refused` : m.event));
  return { ...relay, air, ctl, press, reads, clock, events, hold };
}

for (const surface of ['controller.html', 'controlpanel.html'] as const) {
  test(`${surface}: Second half refused by the graphic changes no time, and is taken once the clock stops`, async ({ page, context, browser }) => {
    test.setTimeout(90_000);
    const other = await browser.newContext();
    const { air, ctl, press, reads, clock, events } = await homeGround(page, context, other, surface);
    // Before kick-off, then while the first half runs.
    await press('Second half');
    await expect.poll(events).toEqual(['secondHalf, refused']);
    await press('Start clock');
    await expect.poll(clock).toBe('running');
    // The page says which press comes first, and that this one changed nothing (#5023).
    if (surface === 'controller.html') {
      await expect(ctl.getByRole('button', { name: /^(⚡ )?Second half$/ })).toHaveAttribute('title', 'Press Stop clock first. Second half waits for it.');
    }
    await press('Second half');
    await expect.poll(events).toEqual(['secondHalf, refused', 'clockStart', 'secondHalf, refused']);
    if (surface === 'controller.html') {
      const activity = () => ctl.locator('#feed').evaluate((el) => Array.from(el.children).map((row) => (row.lastChild?.textContent ?? '')).filter((text) => text.includes('Second half')));
      expect(await activity()).toEqual(['Second half changed nothing on Score and clock. Press Stop clock first.', 'Second half changed nothing on Score and clock.']);
    }
    await expect.poll(reads).toMatch(/^0:0[2-9]$/);
    await press('Stop clock');
    await expect.poll(clock).toBe('stopped');
    expect(await reads()).toMatch(/^0:/);
    await air.reload();
    await expect.poll(clock).toBe('stopped');
    await expect.poll(reads).toMatch(/^0:0[2-9]|^0:1/);
    // Stopped, it is the graphic's to take, and so is the Start after it.
    await press('Second half');
    await expect.poll(reads).toBe('45:00');
    await press('Start clock');
    await expect.poll(clock).toBe('running');
    await expect.poll(reads).toMatch(/^45:0[1-9]$/);
    expect(events().slice(-2)).toEqual(['secondHalf', 'clockStart']);
    await other.close();
  });
}

for (const surface of ['controller.html', 'controlpanel.html'] as const) {
  test(`${surface}: an Interval that a scorebug from before #3196 refuses still stops its clock`, async ({ page, context, browser }) => {
    test.setTimeout(90_000);
    const other = await browser.newContext();
    const saved = JSON.parse(readFileSync('e2e/fixtures/scorebug-before-3196.json', 'utf8'));
    const { press, clock, events } = await homeGround(page, context, other, surface, saved);
    for (const round of [1, 2]) {
      await press('Start clock');
      await expect.poll(clock, `round ${round}`).toBe('running');
      await press('Interval');
      await expect.poll(clock, `round ${round}`).toBe('stopped');
    }
    expect(events()).toEqual(['clockStart', 'interval', 'clockStop', 'clockStart', 'interval, refused', 'clockStop']);
    await other.close();
  });
}

test('controlpanel.html: presses in quick succession go in order, each with what it was made with, and an Out never waits', async ({ page, context, browser }) => {
  test.setTimeout(90_000);
  const other = await browser.newContext();
  const { rows, ctl, press, reads, clock, events, hold } = await homeGround(page, context, other, 'controlpanel.html');
  const later = (key: 'log' | 'send') => { let go = () => {}; hold[key] = new Promise<void>((done) => { go = done; }); return () => { go(); hold[key] = undefined; }; };
  const box = (key: string) => ctl.locator(`.field[data-key="${key}"] input`).first();
  const tail = (from: number) => rows.slice(from).map((r) => r.msg as { t: string; event?: string; refused?: boolean; data?: Record<string, string> });
  await press('Start clock');
  await expect.poll(clock).toBe('running');
  await expect.poll(reads).toMatch(/^0:0[1-9]$/);

  // The relay is slow to take the Stop: Second half right after it is one the graphic takes.
  const taken = later('send');
  await press('Stop clock');
  await press('Second half');
  await ctl.waitForTimeout(300);
  taken();
  await expect.poll(events).toEqual(['clockStart', 'clockStop', 'secondHalf']);
  await expect.poll(reads).toBe('45:00');
  await press('Start clock');
  await expect.poll(clock).toBe('running');

  // Refused, with an Update pressed at once and a name typed after both: the Update sends the name as
  // it was, and nothing of the refused press.
  await ctl.locator('#live').uncheck();
  await box('f0').fill('ABC');
  let from = rows.length;
  let read = later('log');
  await press('Second half');
  await press('✎ Update');
  await box('f0').fill('ABCDE');
  read();
  await expect.poll(() => tail(from).map((m) => (m.refused ? 'refused' : m.t))).toEqual(['refused', 'update']);
  const update = tail(from)[1].data!;
  expect([update.f0, update.f5.startsWith('45:00@')]).toEqual(['ABC', true]);
  await expect(box('f0')).toHaveValue('ABCDE');

  // A + right after a button that moves the same figure counts from what the button left.
  await ctl.locator('#live').check();
  await expect(box('f0')).toHaveValue('ABCDE');
  const more = ctl.locator('.field').filter({ has: ctl.locator('.num-input') }).filter({ hasText: /added/i }).first();
  const was = Number(await more.locator('.num-input').inputValue());
  read = later('log');
  await press('Added time \\+1');
  await more.getByRole('button', { name: '+', exact: true }).click();
  read();
  await expect(more.locator('.num-input')).toHaveValue(String(was + 2));
  await ctl.locator('#live').uncheck();

  // An Out while the log is out goes at once, after the press before it and in one request.
  from = rows.length;
  read = later('log');
  await press('Half-time');
  await press('■ Stop');
  await expect.poll(() => tail(from).map((m) => m.event ?? m.t), { timeout: 900 }).toEqual(['halfTime', 'clockStop', 'update', 'stop']);
  expect(tail(from).some((m) => m.refused), 'counted, as it could not be judged').toBe(false);
  read();
  await other.close();
});

test('controller.html: an Out during the read ends the press, and a log that does not answer lets it count', async ({ page, context, browser }) => {
  test.setTimeout(90_000);
  const other = await browser.newContext();
  const { rows, ctl, press, clock, events, hold } = await homeGround(page, context, other, 'controller.html');
  await press('Start clock');
  await expect.poll(clock).toBe('running');
  let go = () => {};
  hold.log = new Promise<void>((done) => { go = done; });
  await press('Second half');
  await ctl.waitForTimeout(100);
  await ctl.locator('#v-out').click();
  await expect.poll(() => rows.some((r) => (r.msg as { t: string }).t === 'stop')).toBe(true);
  go();
  hold.log = undefined;
  await ctl.waitForTimeout(1200);
  expect(events(), 'the press was for the showing before the Out').toEqual(['clockStart']);

  await ctl.locator('#v-take').click();
  await expect.poll(clock).toBe('running');
  // The page reads its own Take back from the log, so the log is held only once it has.
  await expect(ctl.locator('#v-retake')).toBeEnabled();
  // A Take of it again during the read is waited for, and the log read again after it.
  hold.log = new Promise<void>((done) => { go = done; });
  await press('Second half');
  await ctl.locator('#v-retake').click();
  go();
  hold.log = undefined;
  await expect.poll(events).toEqual(['clockStart', 'secondHalf, refused']);
  await ctl.waitForTimeout(600);
  hold.log = new Promise<void>((done) => { go = done; });
  await press('Second half');
  await expect.poll(events, { timeout: 4000 }).toEqual(['clockStart', 'secondHalf, refused', 'secondHalf']);
  go();
  await other.close();
});

test('an output keeps a press marked refused only when its graphic, moved off the log, takes it', async ({ page, context, browser }) => {
  test.setTimeout(90_000);
  const other = await browser.newContext();
  const { rows, air, press, clock } = await homeGround(page, context, other, 'controlpanel.html');
  await press('Start clock');
  await expect.poll(clock).toBe('running');
  const { graphic, stream } = rows[rows.length - 1];
  const kept = () => air.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('noacg.relay.baseline.'));
    return key ? (JSON.parse(localStorage.getItem(key)!) as { data: Record<string, string>; cursor: number }) : null;
  });
  const mark = async (event: string, payload: Record<string, string>) => {
    rows.push({ id: rows[rows.length - 1].id + 1, at: Date.now(), graphic, stream, msg: { t: 'event', event, payload, refused: true } });
    await expect.poll(async () => (await kept())?.cursor).toBe(rows[rows.length - 1].id);
    return (await kept())!.data.f4;
  };
  expect(await mark('halfTime', { f4: 'REFUSED' })).not.toBe('REFUSED');
  // As NoaCG Bridge moves it, with no row on the log.
  await air.evaluate(() => (window as unknown as { noacgDispatch: (event: string) => void }).noacgDispatch('clockStop'));
  expect(await mark('halfTime', { f4: 'HT' })).toBe('HT');
  await air.reload();
  await expect.poll(clock).toBe('running');
  expect((await kept())!.data.f4).toBe('HT');
  await other.close();
});

// ── SHOWN AGAIN AFTER A WHILE HIDDEN (#4619) ─────────────────────────────────────────────────
// A browser source of a scene that is not shown gets no animation frames, and its timers run rarely.
test.describe('an exported overlay, hidden and shown again', () => {
  type W = { __hide(on: boolean): void; __pass(ms: number): void; calls: string[]; countFrom: number; takenAt: number; most: number; play(): void; stop(): void };
  // One card: a second to come up, then a count starts; a second to go.
  const JS = [
    'window.calls = []; window.countFrom = 0;',
    "function update(d) { window.calls.push('update'); if (JSON.parse(d).bad) throw new Error('a value it cannot take'); }",
    "function play() { window.calls.push('play'); window.takenAt = Date.now(); gsap.killTweensOf('#card'); gsap.timeline().to('#card', { opacity: 1, duration: 1, ease: 'none' }).call(function () { window.countFrom = Date.now(); }); }",
    "function stop() { window.calls.push('stop'); gsap.killTweensOf('#card'); gsap.to('#card', { opacity: 0, duration: 1, ease: 'none' }); }",
    "function next() { window.calls.push('next'); }",
    "function noacgDispatch(name) { window.calls.push(name); gsap.timeline().to('#card', { opacity: 0.5, duration: 1 }).to('#card', { opacity: 1, duration: 1 }); return true; }",
  ].join('\n');

  /** What the frames ended on, or all of them if one was part way. */
  const settled = (seen: number[]) => (seen.every((v) => v === 0 || v === 1) ? String(seen[seen.length - 1]) : seen.join(' '));

  /** The exported file of one target, as its page. */
  async function open(page: Page, context: BrowserContext, opts: { target?: 'htmlOverlay' | 'h2r' | 'casparcg' | 'spxStarter'; design?: string; query?: string; init?: string; rows?: { t: string; ago: number }[] } = {}) {
    await page.goto('/app#/home');
    const b64 = await page.evaluate(async ([target, js, design]) => {
      const mod = await __noacgImport(`/src/export/targets/${target}.ts`);
      const { variantById } = await __noacgImport('/src/templates/catalog.ts');
      const t = variantById(design || 'lt01')!.create({});
      const card = design ? {} : { html: '<!DOCTYPE html><html><head></head><body><div id="card" style="opacity: 0">On</div></body></html>', css: '', js };
      const zip = await (mod.htmlOverlayTarget ?? mod.h2rTarget ?? mod.spxTarget ?? mod.casparTarget).build({ ...t, name: 'Card', ...card });
      return zip.generateAsync({ type: 'base64' });
    }, [opts.target ?? 'htmlOverlay', JS, opts.design ?? ''] as const);
    const zip = await JSZip.loadAsync(b64, { base64: true });
    const page1 = Object.keys(zip.files).find((n) => /\/card\.html$/.test(n))!;
    const files = new Map<string, string>();
    for (const [path, file] of Object.entries(zip.files)) if (/\.(html|js)$/.test(path)) files.set(path.slice(page1.lastIndexOf('/') + 1), await file.async('string'));
    const origin = 'http://hidden-overlay.local';
    const { serve, rows } = relayServe(files);
    const view = await context.newPage();
    let answers = true;
    let skew = 0;
    /** A press, as the relay logs it: how long ago by the page's clock. */
    const send = (t: string, ago = 0, msg: object = {}) => rows.push({ id: rows.length + 1, at: Date.now() + skew - ago, graphic: 'Card', stream: 'program', msg: { t, ...msg } });
    for (const row of opts.rows ?? []) send(row.t, row.ago);
    await view.route(`${origin}/**`, (route) => (answers || !/\/relay\/log/.test(route.request().url()) ? serve(route) : route.abort()));
    if (opts.init) await view.addInitScript(opts.init);
    await view.addInitScript(HIDEABLE);
    await view.goto(`${origin}/card.html${opts.query ?? '?stream=program'}`);
    return {
      view,
      send,
      answer: () => { answers = true; },
      /** The relay is out of reach, and the page stays shown; from now on what each frame draws is kept. */
      cut: () => {
        answers = false;
        return view.evaluate(() => {
          const w = window as unknown as { seen: number[]; looking?: true };
          w.seen = [];
          if (w.looking) return;
          w.looking = true;
          (function look() { w.seen.push(Math.round(Number(getComputedStyle(document.getElementById('card')!).opacity) * 100) / 100); requestAnimationFrame(() => setTimeout(look, 0)); })();
        });
      },
      calls: () => view.evaluate(() => (window as unknown as W).calls.filter((c) => c !== 'update').join(' ')),
      card: () => view.evaluate(() => Number(getComputedStyle(document.getElementById('card')!).opacity)),
      hide: async (relay = true) => { answers = relay; await view.evaluate(() => (window as unknown as W).__hide(true)); },
      pass: async (ms: number) => { skew += ms; await view.evaluate((ms) => (window as unknown as W).__pass(ms), ms); },
      /** Show the page, and answer what its first new frame will draw. From then on, what it draws
       *  in each frame is kept. */
      show: () => {
        answers = true;
        return view.evaluate(() => {
          const w = window as unknown as W & { seen: number[] };
          const card = () => Math.round(Number(getComputedStyle(document.getElementById('card')!).opacity) * 100) / 100;
          w.__hide(false);
          w.seen = [];
          const look = () => { if (w.seen[w.seen.length - 1] !== card()) w.seen.push(card()); requestAnimationFrame(() => setTimeout(look, 0)); };
          requestAnimationFrame(() => setTimeout(look, 0));
          return card();
        });
      },
      seen: () => view.evaluate(() => (window as unknown as { seen: number[] }).seen),
    };
  }

  test('shown all along, a page that could not reach the relay plays no old goal; what came after it, and a fresh goal, animate (#5017)', async ({ page, context }) => {
    test.setTimeout(120_000);
    const out = await open(page, context);
    out.send('play');
    await expect.poll(out.card).toBe(1);
    const goal = { event: 'goal', payload: {} };
    /** Away for 7 s, with these sent meanwhile: what the frames drew once the page is level again. */
    const away = async (sent: [t: string, ago: number, msg?: object][]) => {
      await out.cut();
      await out.view.waitForTimeout(7_000);
      for (const [t, ago, msg] of sent) out.send(t, ago, msg);
      const had = (await out.calls()).split(' ').length;
      out.answer();
      await expect.poll(async () => (await out.calls()).split(' ').length).toBe(had + sent.filter(([t]) => t !== 'update').length);
      await out.view.waitForTimeout(2_300);
      return out.seen();
    };
    const part = (seen: number[]) => seen.filter((v) => v > 0 && v < 1).length;
    expect(part(await away([['event', 6_000, goal], ['update', 5_900, { data: { a: '1' } }]])), 'an old goal').toBe(0);
    expect(part(await away([['event', 1_000, goal]])), 'a goal from just now').toBeGreaterThan(10);
    const left = await away([['event', 6_000, goal], ['stop', 5_500]]);
    expect(left[left.length - 1]).toBe(0);
    expect(part(left), 'a missed Stop behind it leaves').toBeGreaterThan(10);
    expect([...new Set(await away([['play', 6_500], ['event', 6_000, goal], ['stop', 5_500]]))], 'taken, scored and out again').toEqual([0]);
    // Put up by something else than the relay (NoaCG Bridge, a panel, a playout server, autoplay): it
    // leaves with its exit too.
    await out.view.evaluate(() => (window as unknown as W).play());
    await expect.poll(out.card).toBe(1);
    expect(part(await away([['event', 6_000, goal], ['stop', 5_500]])), 'put up by something else').toBeGreaterThan(10);
    const back = await away([['play', 6_000]]);
    expect(back[back.length - 1]).toBe(1);
    expect(part(back), 'a missed Play enters').toBeGreaterThan(10);
  });

  test('over the relay: what went off is gone, what was taken is up, and a live press keeps its motion', async ({ page, context }) => {
    const out = await open(page, context);
    out.send('play');
    await expect.poll(out.card).toBe(1);
    await out.hide();
    out.send('stop');
    await expect.poll(out.calls).toBe('play stop');
    await out.pass(30_000);
    expect(await out.show()).toBe(0);

    await out.hide();
    out.send('play');
    await expect.poll(out.calls).toBe('play stop play');
    await out.pass(300);
    const shown = await out.show();
    expect(shown, 'a Take from just now is part way').toBeGreaterThan(0.25);
    expect(shown).toBeLessThan(1);
    await expect.poll(out.card).toBe(1);

    // The relay is out of reach while away: the rows come after the return, and run at their time.
    await out.hide(false);
    await out.pass(120_000);
    out.send('stop', 60_000);
    expect(await out.show(), 'nothing is emptied before the log has answered').toBe(1);
    await expect.poll(out.calls).toBe('play stop play stop');
    await page.waitForTimeout(300);
    expect(settled(await out.seen()), 'up, then gone, with nothing in between').toBe('0');

    await out.hide(false);
    await out.pass(120_000);
    out.send('play', 60_000);
    out.send('stop', 30_000);
    out.send('play', 20_000);
    await out.show();
    await expect.poll(out.calls).toBe('play stop play stop play stop play');
    await page.waitForTimeout(300);
    expect(settled(await out.seen()), 'gone, then up').toBe('1');
    const count = await out.view.evaluate(() => { const w = window as unknown as W; return [Date.now() - w.takenAt, w.countFrom - w.takenAt]; });
    expect(count[0], 'taken twenty seconds ago').toBeGreaterThan(19_500);
    expect(Math.abs(count[1] - 1_000), 'its count began a second later').toBeLessThan(100);

    // A value the graphic cannot take, between a Take and an Out, costs itself: nothing is drawn.
    out.send('stop');
    await expect.poll(out.card).toBe(0);
    await out.hide(false);
    await out.pass(120_000);
    out.send('play', 60_000);
    out.send('update', 40_000, { data: { bad: 1 } });
    out.send('stop', 20_000);
    await out.show();
    await expect.poll(out.calls).toBe(Array(5).fill('play stop').join(' '));
    await page.waitForTimeout(300);
    expect(await out.seen()).toEqual([0]);
    out.send('play');
    await expect.poll(out.card).toBe(1);

    // Read to the end since: a press now is live.
    out.send('stop');
    await expect.poll(out.calls).toMatch(/stop$/);
    expect(await out.card()).toBeGreaterThan(0.2);
    await expect.poll(out.card).toBe(0);
  });

  test('a page that loads hidden with a graphic on air is up at its first frame', async ({ page, context }) => {
    const out = await open(page, context, { init: 'window.__startHidden = true;', rows: [{ t: 'play', ago: 40_000 }] });
    await expect.poll(out.calls).toBe('play');
    await out.pass(5_000);
    expect(await out.show()).toBe(1);
    expect(await out.view.evaluate(() => document.documentElement.style.opacity)).toBe('');
  });

  test('a countdown taken a minute ago, read only after the return, shows the time it has reached', async ({ page, context }) => {
    const out = await open(page, context, { design: 'gt01' });
    await out.view.waitForFunction(() => typeof (window as unknown as { play?: unknown }).play === 'function');
    out.send('update', 0, { data: { f1: '5' } });
    await page.waitForTimeout(500);
    await out.hide(false);
    await out.pass(120_000);
    out.send('play', 60_000);
    await out.view.evaluate(() => (window as unknown as W).__hide(false));
    out.answer();
    const left = () => out.view.evaluate(() => { const [m, s] = document.querySelector('.game-timer-clock')!.textContent!.split(':').map(Number); return m * 60 + s; });
    await expect.poll(left, { timeout: 5_000 }).toBeLessThan(242);
    expect(await left()).toBeGreaterThan(230);
  });

  test('driven by the Bridge, a playout server and a panel, and OBS still plays the entrance on program', async ({ page, context }) => {
    // The Bridge's event in OBS.
    const obs = await open(page, context, { query: '', init: 'window.obsstudio = {}; window.__startHidden = true;' });
    const bridge = (t: string) => obs.view.evaluate((t) => window.dispatchEvent(new CustomEvent('noacg', { detail: { v: 1, graphic: 'Card', msgs: [{ t }] } })), t);
    const program = (active: boolean) => obs.view.evaluate((active) => window.dispatchEvent(new CustomEvent('obsSourceActiveChanged', { detail: { active } })), active);
    await expect.poll(() => obs.view.evaluate(() => (window as unknown as W).calls)).toContain('update');
    await obs.pass(60_000);
    expect(await obs.show(), 'off until the source is on program').toBe(0);
    await program(true);
    expect(await obs.card(), 'the entrance starts from rest').toBeLessThan(0.5);
    await expect.poll(obs.card).toBe(1);
    await obs.hide();
    await program(false);
    await obs.pass(60_000);
    expect(await obs.show(), 'reset when it left').toBe(0);
    await bridge('play');
    await expect.poll(obs.card).toBe(1);
    await obs.hide();
    await bridge('stop');
    await obs.pass(5_000);
    expect(await obs.show()).toBe(0);
    await obs.view.close();

    // A playout server calls the functions itself.
    for (const target of ['casparcg', 'h2r', 'spxStarter'] as const) {
      const out = await open(page, context, { target, query: '' });
      await out.view.evaluate(() => (window as unknown as W).play());
      await expect.poll(out.card, target).toBe(1);
      await out.hide();
      await out.view.evaluate(() => (window as unknown as W).stop());
      await out.pass(5_000);
      expect(await out.show(), target).toBe(0);
      await out.view.close();
    }
  });
});

// ── A VALUE THE TEMPLATE THROWS ON, REPLAYED AFTER A RELOAD (#4647) ───────────────────────────
test.describe('an exported overlay reloaded with a value on the log that its template cannot take', () => {
  type W = { calls: string[]; aired: number };
  const FIELDS = '["f0", "f1", "f2"]';
  /** One card with three fields. `write` is how its update() takes them. */
  const card = (write: string) => [
    'window.calls = []; window.aired = 0;',
    `function update(d) { d = JSON.parse(d); ${write} }`,
    "function play() { window.calls.push('play'); window.aired = Date.now(); gsap.to('#card', { opacity: 1, duration: 0.3 }); }",
    "function stop() { window.calls.push('stop'); gsap.to('#card', { opacity: 0, duration: 0.3 }); }",
    "function next() { window.calls.push('next'); throw new Error('a step it cannot take'); }",
  ].join('\n');
  const SET = `${FIELDS}.forEach(function (k) { if (d[k] === undefined) return;`;
  const WRITES = {
    // Field by field: what comes after the broken one is not written.
    'field by field': `${SET} if (d[k] === 'bad') throw new Error('cannot take it'); document.getElementById(k).textContent = d[k]; }); document.getElementById('line').textContent = ${FIELDS}.map(function (k) { return document.getElementById(k).textContent; }).join(' ');`,
    // As the scoreboards do: all fields first, and what is seen is built from the page after.
    'all, then built from the page': `${SET} document.getElementById(k).textContent = d[k]; }); if (document.getElementById('f1').textContent === 'bad') throw new Error('cannot take it'); document.getElementById('line').textContent = ${FIELDS}.map(function (k) { return document.getElementById(k).textContent; }).join(' ');`,
    // One that needs every field in every call.
    'only all fields together': `if (${FIELDS}.some(function (k) { return d[k] === undefined || d[k] === 'bad'; })) throw new Error('cannot take it'); document.getElementById('line').textContent = ${FIELDS}.map(function (k) { return d[k]; }).join(' ');`,
  };

  async function reloaded(page: Page, context: BrowserContext, js: string) {
    await page.goto('/app#/home');
    const html = await page.evaluate(async (js) => {
      const { htmlOverlayTarget } = await __noacgImport('/src/export/targets/htmlOverlay.ts');
      const { variantById } = await __noacgImport('/src/templates/catalog.ts');
      const body = '<div id="card" style="opacity: 0"><span id="line">Sample</span></div><div hidden><i id="f0">Name</i><i id="f1">0</i><i id="f2">Town</i></div>';
      const own = '<script>window.SPXGCTemplateDefinition = { DataFields: [{ field: "f0", value: "Name" }, { field: "f1", value: "0" }, { field: "f2", value: "City" }] };</script>';
      const t = { ...variantById('lt01')!.create({}), name: 'Card', html: `<!DOCTYPE html><html><head>${own}</head><body>${body}</body></html>`, css: '', js };
      const zip = await htmlOverlayTarget.build(t);
      const name = Object.keys(zip.files).find((n) => /\/card\.html$/.test(n))!;
      return zip.file(name)!.async('string');
    }, js);
    const origin = 'http://thrown-overlay.local';
    const { serve, rows } = relayServe(new Map([['card.html', html]]));
    const whole = { reads: 0, answers: true };
    const view = await context.newPage();
    await view.route(`${origin}/**`, (route) => {
      if (/\/relay\/log\?after=0$/.test(route.request().url()) && ++whole.reads && !whole.answers) return;
      return serve(route);
    });
    return {
      view,
      rows,
      whole,
      send: (t: string, data?: object, ago = 0) => rows.push({ id: (rows[rows.length - 1]?.id ?? 0) + 1, at: Date.now() - ago, graphic: 'Card', stream: 'program', msg: data ? { t, data } : { t } }),
      open: () => view.goto(`${origin}/card.html?stream=program`),
      line: () => view.evaluate(() => document.getElementById('line')!.textContent),
      calls: () => view.evaluate(() => (window as unknown as W).calls.join(' ')),
      /** What a viewer sees of the card. */
      seen: () => view.evaluate(() => Number(getComputedStyle(document.documentElement).opacity) * Number(getComputedStyle(document.getElementById('card')!).opacity)),
    };
  }

  for (const [kind, write] of Object.entries(WRITES)) {
    test(`${kind}: it is back on air with the newest values it can take`, async ({ page, context }) => {
      const out = await reloaded(page, context, card(write));
      out.send('update', { f0: 'Ann', f1: '1', f2: 'Oslo' });
      out.send('update', { f1: 'bad' });
      out.send('update', { f0: 'Bob', f1: '2' });
      out.send('update', { f1: 'bad' });
      out.send('play');
      // The whole log: a page that opens on this machine for the first time.
      await out.open();
      await expect.poll(out.seen).toBe(1);
      expect(await out.line()).toBe('Bob 2 Oslo');
      expect(out.whole.reads).toBe(1);

      // Live, a broken value costs itself. The page's own note of the log holds one from before the Take.
      out.send('update', { f0: 'Cid', f1: 'bad' });
      out.send('update', { f1: '3', f2: 'Rome' });
      out.send('update', { f1: 'bad' });
      await page.waitForTimeout(800);
      await out.open();
      await expect.poll(out.seen).toBe(1);
      expect(await out.line()).toBe('Cid 3 Rome');
      expect(await out.calls(), 'taken once').toBe('play');
      expect(out.whole.reads, 'the values from before the Take are read once more').toBe(2);
      // A relay that leaves that read hanging: the page does not wait for it long.
      if (kind === 'field by field') {
        out.whole.answers = false;
        await out.open();
        await expect.poll(out.seen, { timeout: 10_000 }).toBe(1);
        expect(await out.line()).toBe('Cid 3 Rome');
        expect(await out.calls()).toBe('play');
      }
      // And it goes on from there.
      out.send('update', { f0: 'Dag', f1: '4', f2: 'Rome' });
      await expect.poll(out.line).toBe('Dag 4 Rome');
      out.send('stop');
      await expect.poll(out.seen).toBe(0);
    });
  }

  test('a step that throws, and an update() that always does, never keep the page blank', async ({ page, context }) => {
    const out = await reloaded(page, context, card(WRITES['field by field']));
    out.send('play');
    out.send('next');
    out.send('update', { f0: 'Ann' });
    await out.open();
    await expect.poll(out.seen).toBe(1);
    expect(await out.line()).toBe('Ann 0 Town');

    const never = await reloaded(page, context, card("throw new Error('never');"));
    never.send('update', { f0: 'Ann' });
    never.send('play');
    await never.open();
    await expect.poll(never.seen).toBe(1);
    await page.waitForTimeout(1500);
    expect(never.whole.reads).toBe(1);
    never.send('stop');
    await expect.poll(never.seen).toBe(0);
    never.send('play');
    await expect.poll(never.seen).toBe(1);
  });

  test('a field with no value it can take costs only itself, and a long log ends on its newest values', async ({ page, context }) => {
    const out = await reloaded(page, context, card(WRITES['all, then built from the page']));
    out.send('update', { f0: 'Ann', f1: 'bad', f2: 'Oslo' });
    out.send('play');
    await out.open();
    await expect.poll(out.seen).toBe(1);
    expect(await out.line()).toBe('Ann 0 Oslo');
    // A field that is not on the log keeps what the page shows, not the file's sample value.
    const few = await reloaded(page, context, card(WRITES['all, then built from the page']));
    few.send('update', { f0: 'Ann', f1: 'bad' });
    few.send('play');
    await few.open();
    await expect.poll(few.seen).toBe(1);
    expect(await few.line()).toBe('Ann 0 Town');

    // An update() that takes its time: more tries than there is time for.
    const long = await reloaded(page, context, card(`var t = performance.now(); while (performance.now() - t < 6) {} ${WRITES['field by field']}`));
    long.send('update', { f0: 'Ann', f1: '1', f2: 'Oslo' });
    for (let i = 1; i <= 400; i++) long.send('update', { f0: `Guest ${i}`, f1: 'bad', f2: `City ${i}` });
    long.send('play');
    await long.open();
    await expect.poll(long.seen, { timeout: 15_000 }).toBe(1);
    expect(await long.line()).toBe('Guest 400 1 City 400');
  });

  test('a countdown keeps its time, and another log takes the graphic off', async ({ page, context }) => {
    const clock = 'var clockTimer = null; function startClock() {} function tickClock() {}\n';
    const out = await reloaded(page, context, clock + card(WRITES['field by field']));
    out.send('update', { f0: 'Ann', f1: '1' }, 61_000);
    out.send('update', { f1: 'bad' }, 60_500);
    out.send('play', undefined, 60_000);
    out.send('update', { f0: 'Bob', f1: 'bad', f2: 'Rome' }, 30_000);
    await out.open();
    await expect.poll(out.seen).toBe(1);
    expect(await out.line()).toBe('Bob 1 Rome');
    const ago = await out.view.evaluate(() => Date.now() - (window as unknown as W).aired);
    expect(ago).toBeGreaterThan(59_000);

    // A new show at this address, on a page that is open: a broken value, then a Stop.
    out.rows.splice(0);
    out.send('update', { f1: 'bad' });
    out.send('stop');
    await expect.poll(out.seen).toBe(0);
  });

  test('a match clock that was held stays held at its time, and the score is there', async ({ page, context }) => {
    test.setTimeout(120_000);
    const { air, ctl, rows, files } = await cupTiePackage(page, context, 'http://thrown-clock.local');
    await ctl.locator('.cue', { hasText: 'Kick-off' }).click();
    await ctl.locator('#v-take').click();
    await expect(air.locator('#f5')).toHaveText('10:00', { timeout: 10_000 });
    await ctl.locator('.field', { hasText: /^F1 · / }).locator('button.step', { hasText: '+' }).click();
    await ctl.locator('#editor-events').getByRole('button', { name: '⚡ Start clock' }).click();
    await expect(air.locator('#f5')).toHaveText('9:57', { timeout: 20_000 });
    await ctl.locator('#editor-events').getByRole('button', { name: '⚡ Stop clock' }).click();
    await page.waitForTimeout(1500);
    const held = await airState(air);
    expect(held.score).toBe('89');

    // The board as it is, except that one name throws, as a hand-made change to it could.
    const RELAY = '/* == LOCAL RELAY (NoaCG)';
    const THROWS = "(function () { var own = window.update; window.update = function (d) { if (JSON.parse(d).f0 === 'bad') throw new Error('cannot take it'); return own(d); }; })();\n";
    for (const [name, html] of files) if (html.includes(RELAY)) files.set(name, html.replace(RELAY, () => THROWS + RELAY));
    const last = rows[rows.length - 1];
    rows.push({ ...last, id: last.id + 1, at: Date.now(), msg: { t: 'update', data: { f0: 'bad' } } });
    const back = async () => {
      await air.reload({ waitUntil: 'load' });
      await expect.poll(() => airState(air).then((s) => s.score), { timeout: 15_000 }).toBe('89');
      await expect.poll(() => airState(air).then((s) => s.opacity), { timeout: 15_000 }).toBe('1');
      await page.waitForTimeout(1200);
      return airState(air);
    };
    expect(await back(), 'broken after the Take').toEqual(held);
    // Off and taken again with the clock held: the running time of the airing before is on the log.
    await ctl.locator('#v-out').click();
    await page.waitForTimeout(800);
    await ctl.locator('#v-take').click();
    await page.waitForTimeout(1500);
    const again = await airState(air);
    for (const row of rows) { const msg = row.msg as { t: string; data?: Record<string, string> }; if (msg.t === 'update' && msg.data?.f0) msg.data.f0 = 'bad'; }
    await air.evaluate(() => localStorage.clear());
    expect(await back(), 'and never one it can take').toEqual(again);
    expect(again.clock).toBe(held.clock);
  });
});
