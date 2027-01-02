// covers: src/control/**
// covers: src/components/fields/**
// covers: src/components/playoutKeys.ts, src/control/keyOwner.ts, src/components/{home,save}/**
// focus

import { test, expect } from '@playwright/test';
import { bootstrapGraphic, openWorkingGraphicInEditor } from './_create';
import { settleDurableWrites } from './_durable';
import { importProofCase, PROOF_TOTALS, PROOF_VOTES } from './_proofCase';
import { appliedIn, receiverHost } from './_receiverHost';
import { frameCss, type AppliedAppearance } from '../src/control/cueAdjust';
import { installDoor } from './_door';

// This file serves documents the app does not boot; they need the door too (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

// PUBLISHED CONTROL (docs/CONTROL_LAYER.md + docs/SAVED_CONTENT_MODEL.md §4): what a production
// publishes for its operators and outputs, pinned offline. A show's published `panel` spec carries
// every graphic's saved entries and dataset rows (the data API and panels read it); the receiver
// block keeps an exported graphic on air from the shared log; the published payload carries the
// cues an output plays.
//
// Publishing and operating need a real backend, which this suite deliberately does not have
// (offline-pinned). What is pinned here is the half that runs locally: which library record a show
// graphic's entries come from, what the payload and panel spec say, and how the receiver behaves.
//
// The file keeps its name after the hosted control page's retirement
// (docs/work-specs/retire-hosted-control/spec.md): "hosted" here is the hosted-control log and the
// published payload, which every production still has.

test('a saved graphic carries its entries into the show it is added to', async ({ page }) => {
  await bootstrapGraphic(page, 'Hairline');
  await openWorkingGraphicInEditor(page);

  // Save it, then build two entries on its control panel — the operator's rundown rows.
  await page.getByTestId('save-graphic').click();
  await page.getByTestId('save-name').fill('Presenter lower third');
  await page.getByTestId('save-confirm').click();
  await expect(page.getByTestId('save-status')).toHaveText('Saved');

  await page.getByTestId('open-home').click();
  await page.getByTestId('home-nav-graphics').click();
  const row = page.locator('.lib-row', { hasText: 'Presenter lower third' });
  await row.getByTestId('row-menu').click();
  await row.getByTestId('open-control').click();
  await expect(page.getByTestId('graphic-control-page')).toBeVisible();
  await page.getByTestId('add-entry').click();
  await page.getByTestId('entry-field-f0').fill('Anna Andersson');
  await page.getByTestId('entry-field-f1').fill('Presenter');
  await page.getByTestId('add-entry').click();
  await page.getByTestId('entry-field-f0').fill('Michael Smith');
  await expect(page.locator('.control-entry')).toHaveCount(2);

  // Pool the saved graphic from its current control page after its entries are durable.
  await settleDurableWrites(page);
  await page.getByTestId('control-add-production').click();
  await page.getByTestId('control-new-production-name').fill('Evening Show');
  await page.getByTestId('control-new-production').click();
  await expect(page.getByTestId('production-page')).toBeVisible();

  // The show's copy records WHICH library graphic it came from — the link the panel follows
  // (a name match would pass here by luck; this pins the id).
  const link = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { graphicById } = await __noacgImport('/src/model/library.ts');
    const id = loadShows()[0].graphics[0].graphicId ?? null;
    return { id, name: id ? graphicById(id)?.name : null };
  });
  expect(link.name).toBe('Presenter lower third');

  // The published panel spec — what the hosted page renders from — carries both entries.
  const panel = await page.evaluate(async () => {
    const { buildPanelSpec } = await __noacgImport('/src/control/hostedControl.ts');
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return buildPanelSpec(loadShows()[0]);
  });
  expect(panel).toHaveLength(1);
  expect(panel[0].entries.map((e) => e.label)).toEqual(['Anna Andersson', 'Michael Smith']);
  expect(panel[0].entries[0].values.f1).toBe('Presenter');
  // Never the template payload, and not its script either (#2667): the payload carries both, and
  // repeating the script here nearly doubled the publish write. `typedSchema` is null for a graphic
  // that takes no typed data: the server's typed follow reads it (migration 0143).
  expect(Object.keys(panel[0])).toEqual(['name', 'fields', 'typedSchema', 'images', 'entries', 'dataRows']);
  expect(panel[0].typedSchema).toBeNull();
});

test('a production dataset publishes the rows its graphics can load', async ({ page }) => {
  // The hosted control page never sees the show record, only what publishing wrote — so the
  // Data workspace's other half (loading a row into a cue) reaches it as PUBLISHED rows,
  // matched by the same `control/cueData.ts` the in-app page runs live. Before this the hosted
  // page had no data loading at all, on the surface a class actually operates from.
  await bootstrapGraphic(page, 'Hairline');

  const spec = await page.evaluate(async () => {
    const { buildPanelSpec } = await __noacgImport('/src/control/hostedControl.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { setFieldTitle } = await __noacgImport('/src/blocks/edit.ts');
    // Name the first two fields so a table can bind to them by title.
    let template = useTemplateStore.getState().template;
    template = setFieldTitle(template, 'f0', 'Name');
    template = setFieldTitle(template, 'f1', 'Role');
    const show = {
      id: 'show-data-1',
      name: 'Data Show',
      updatedAt: new Date().toISOString(),
      graphics: [
        { id: 'copy-1', name: 'Guest strap', type: template.type, savedAt: new Date().toISOString(), template },
      ],
      datasets: [
        {
          id: 'ds1',
          name: 'Guests',
          kind: 'roster',
          columns: [
            { key: 'c0', label: 'Name' },
            { key: 'c1', label: 'Role' },
          ],
          rows: [
            { id: 'r1', values: { c0: 'Anna Andersson', c1: 'Presenter' } },
            { id: 'r2', values: { c0: 'Ben Berg', c1: 'Reporter' } },
          ],
        },
      ],
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return buildPanelSpec(show as any)[0].dataRows;
  });

  // One row per table row (no A/B sides on a lower third), labelled by the first non-empty
  // cell, with the values already resolved against the FIELD IDS.
  expect(spec.map((r: { label: string }) => r.label)).toEqual(['Guests: Anna Andersson', 'Guests: Ben Berg']);
  expect(spec[0].side).toBeNull();
  expect(spec[0].values).toEqual({ f0: 'Anna Andersson', f1: 'Presenter' });
});

test('entries resolve by library id, fall back to a unique name, and never guess', async ({ page }) => {
  await bootstrapGraphic(page, 'Hairline');

  const result = await page.evaluate(async () => {
    const { createGraphic, newEntry } = await __noacgImport('/src/model/library.ts');
    const { buildPanelSpec } = await __noacgImport('/src/control/hostedControl.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const template = useTemplateStore.getState().template;

    const linked = createGraphic(template, {
      name: 'Presenter lower third',
      entries: [newEntry('Anna Andersson', { f0: 'Anna Andersson' })],
    }).doc;
    // Two library graphics sharing a name: no unique match, so no entries may be guessed.
    createGraphic(template, { name: 'Twin', entries: [newEntry('Left', { f0: 'Left' })] });
    createGraphic(template, { name: 'Twin', entries: [newEntry('Right', { f0: 'Right' })] });

    const show = (graphics: unknown[]) =>
      ({ id: 'show-1', name: 'Evening Show', graphics, updatedAt: new Date().toISOString() });
    const copy = (name: string, graphicId?: string) => ({
      id: `copy-${name}-${graphicId ?? 'none'}`,
      name,
      type: template.type,
      savedAt: new Date().toISOString(),
      template,
      ...(graphicId ? { graphicId } : {}),
    });

    const spec = (graphics: unknown[]) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      buildPanelSpec(show(graphics) as any).map((g) => g.entries.map((e) => e.label));

    return {
      byId: spec([copy('Renamed in the show', linked.id)]),
      byName: spec([copy('Presenter lower third')]),
      ambiguous: spec([copy('Twin')]),
      staleLink: spec([copy('Presenter lower third', 'not-a-record')]),
      unknown: spec([copy('Never saved')]),
    };
  });

  // The id wins even when the show's copy was renamed…
  expect(result.byId).toEqual([['Anna Andersson']]);
  // …an older copy with no link resolves by its unique name…
  expect(result.byName).toEqual([['Anna Andersson']]);
  // …and an ambiguous name, a stale link, or an unsaved graphic publishes nothing.
  expect(result.ambiguous).toEqual([[]]);
  expect(result.staleLink).toEqual([[]]);
  expect(result.unknown).toEqual([[]]);
});

// ── THE HOSTED RECEIVER'S BOOT, offline ──────────────────────────────────────────────────
//
// The block appended to a graphic whose production has a hosted control page (hostedReceiver.ts)
// is plain generated JS talking to two addresses: the REST RPCs and the Realtime socket. Both
// can be answered in-spec, so the discipline that decides whether a published graphic survives a
// bad minute IS pinnable offline - it had simply never been pinned, and the defects below rode a
// year of releases on the plane real productions publish onto.
//
// Load is not how this family reproduces. Injecting the dropped request is, and it is
// deterministic in one run - the technique local-relay.spec.ts uses for the local half.

/** The receiver block for a fixed capability, generated by the real exporter. */
async function receiverBlock(page: import('@playwright/test').Page): Promise<string> {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  return page.evaluate(async () => {
    const { hostedReceiverBlock } = await __noacgImport('/src/control/hostedReceiver.ts');
    return hostedReceiverBlock({ ref: 'bootref', key: 'anon-key', slug: 'cap-slug', graphic: 'Board' });
  });
}

test('a hosted graphic whose boot resolve is dropped still comes back on air', async ({ page, context }) => {
  test.setTimeout(120_000);
  // THE RESOLVE IS THE ONE REQUEST THE WHOLE AIRING HANGS ON: it carries the show id (no id, no
  // subscription), the log baseline and the graphic's own last report. It used to be asked once,
  // with a failure swallowed into null and read as the answer a REVOKED slug gives - so a single
  // dropped request left the graphic dead for the whole show, silently, and nothing would ever
  // wake it. Here the first two attempts fail; the airing must survive them.
  const html = receiverHost(await receiverBlock(page));

  let resolves = 0;
  const graphic = await context.newPage();
  await graphic.routeWebSocket('wss://bootref.supabase.co/**', () => {
    /* joined and silent: this test is about the boot, not about live rows */
  });
  await graphic.route('https://bootref.supabase.co/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'control_show_by_slug') {
      resolves += 1;
      if (resolves <= 2) return route.abort('failed');
      return route.fulfill({
        json: [{ id: 'show-1', last_event_id: 7, live: { Board: { data: { f0: 'RECOVERED' } } } }],
      });
    }
    return route.fulfill({ json: [] });
  });
  await graphic.route('http://hosted-boot.local/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: html }),
  );

  await graphic.goto('http://hosted-boot.local/board.html', { waitUntil: 'load' });
  // The graphic rebuilds from its own last report only once the resolve finally answers.
  await expect(graphic.locator('#f0')).toHaveText('RECOVERED', { timeout: 30_000 });
  expect(resolves, 'the dropped attempts must be retried, not concluded from').toBeGreaterThan(2);

  await graphic.close();
});

test('a hole in the hosted log is filled from the log, not papered over by the row that revealed it', async ({ page, context }) => {
  test.setTimeout(120_000);
  // A row arriving with rows missing in front of it means the socket dropped some. The receiver
  // used to APPLY that row and then fill the tail - but applying it pushed the cursor past the
  // gap, so the tail's older rows came back and were dropped as duplicates. The gap closed on
  // paper while the commands inside it never ran: here that is the PLAY, so the board would have
  // taken its new score without ever coming on air.
  const html = receiverHost(await receiverBlock(page));

  const log = [
    { id: 1, graphic: 'Board', msg: { t: 'play' } },
    { id: 2, graphic: 'Board', msg: { t: 'update', data: { f0: 'B' } } },
    { id: 3, graphic: 'Board', msg: { t: 'update', data: { f0: 'C' } } },
  ];
  // The three rows are written only AFTER the receiver's boot tail fill has come back empty.
  // Without that the first version of this test proved nothing: the fill that runs before the
  // socket had already delivered all three, so the live row was a duplicate and the hole path
  // never ran - it passed with the defect put back, which is how it was caught.
  const visible: typeof log = [];
  let tailReads = 0;
  let socket: import('@playwright/test').WebSocketRoute | null = null;

  const graphic = await context.newPage();
  await graphic.routeWebSocket('wss://bootref.supabase.co/**', (ws) => {
    socket = ws;
  });
  await graphic.route('https://bootref.supabase.co/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'control_show_by_slug') {
      // Nothing reported yet, and the baseline is the log's start: everything below is a gap.
      return route.fulfill({ json: [{ id: 'show-1', last_event_id: 0, live: {} }] });
    }
    if (name === 'control_tail') {
      const after = Number((route.request().postDataJSON() as { p_after?: number }).p_after ?? 0);
      tailReads += 1;
      return route.fulfill({ json: visible.filter((r) => r.id > after) });
    }
    return route.fulfill({ json: [] });
  });
  await graphic.route('http://hosted-hole.local/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: html }),
  );

  await graphic.goto('http://hosted-hole.local/board.html', { waitUntil: 'load' });
  // The join-time fill has run and found nothing…
  await expect.poll(() => tailReads, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(await appliedIn(graphic)).toEqual([]);
  // …now the show happens, and only the LAST of its three rows reaches the socket: rows 1 and 2
  // are the ones a dropped connection eats. That is the hole.
  visible.push(...log);
  socket!.send(JSON.stringify({ event: 'postgres_changes', payload: { data: { record: log[2] } } }));

  // All three run, in log order. Under the old code this read ['update:C'] alone: the row that
  // revealed the hole was applied first and the two it was hiding were then dropped.
  await expect
    .poll(() => appliedIn(graphic), { timeout: 30_000 })
    .toEqual(['play', 'update:B', 'update:C']);

  await graphic.close();
});

test('a hosted graphic that has never reported airs what was commanded before it existed', async ({ page, context }) => {
  test.setTimeout(120_000);
  // THE COLD BOOT ON THE RELAY PLANE (docs/CLOUD_PLAYOUT.md §3). The operator takes a cue and
  // THEN the graphic loads - a browser source pasted into OBS after the production is already up,
  // which is the ordinary order in a control room. Nothing has ever reported for this graphic, so
  // the log's whole content is a command no renderer has ever rendered.
  //
  // The receiver used to seed its cursor with `last_event_id`, the log HEAD, which is a claim
  // about the RENDERER - "everything up to here is already on air" - made here about a log that
  // nothing had ever followed. So the take was dropped for good: no report to rebuild from, no
  // row left to replay, a dark layer until an operator happened to send another command. The
  // /output plane fixed exactly this; this is the same rule on the plane exported packages run on.
  const html = receiverHost(await receiverBlock(page));

  const log = [
    { id: 1, graphic: 'Board', msg: { t: 'update', oid: 'take-data', data: { f0: 'AIRED' } } },
    { id: 2, graphic: 'Board', msg: { t: 'play', oid: 'take-play' } },
    // The send committed but lost its answer. Its resend appends new rows with the SAME command
    // ids: the row cursor alone cannot distinguish that echo from another entrance (#1574).
    { id: 3, graphic: 'Board', msg: { t: 'update', oid: 'take-data', data: { f0: 'AIRED' } } },
    { id: 4, graphic: 'Board', msg: { t: 'play', oid: 'take-play' } },
  ];

  const graphic = await context.newPage();
  await graphic.routeWebSocket('wss://bootref.supabase.co/**', () => {
    /* joined and silent: everything this graphic must show is already history */
  });
  await graphic.route('https://bootref.supabase.co/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'control_show_by_slug') {
      // The take and its resend are in the log, and nobody has rendered either.
      return route.fulfill({ json: [{ id: 'show-1', last_event_id: 4, live: {} }] });
    }
    if (name === 'control_tail') {
      const after = Number((route.request().postDataJSON() as { p_after?: number }).p_after ?? 0);
      return route.fulfill({ json: log.filter((r) => r.id > after) });
    }
    return route.fulfill({ json: [] });
  });
  await graphic.route('http://hosted-cold.local/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: html }),
  );

  await graphic.goto('http://hosted-cold.local/board.html', { waitUntil: 'load' });

  // Both commands run once, in log order. Seeded from the head this read [] for the whole airing.
  await expect
    .poll(() => appliedIn(graphic), { timeout: 30_000 })
    .toEqual(['update:AIRED', 'play']);
  await expect(graphic.locator('#f0')).toHaveText('AIRED');

  await graphic.close();
});

test('a hosted graphic refuses a row carrying typed data, says so, and holds until a native update (#1761)', async ({ page, context }) => {
  test.setTimeout(120_000);
  // A typed Take writes `{t: 'update', data: {}, typed: <envelope>}` then a play. This block cannot
  // read the envelope, and applying its empty data then playing would air the PREVIOUS cue's values
  // (issue #1761). So the row is refused, said on the console and the root's data-noacg-refused,
  // and nothing but a stop reaches the graphic until an update without typed data does.
  const html = receiverHost(await receiverBlock(page));
  const typed = { v: 1, kind: 'values', standard: 'x', schema: 'y', values: { f0: 'TYPED' } };
  const log = [
    { id: 1, graphic: 'Board', msg: { t: 'update', data: { f0: 'NATIVE' } } },
    { id: 2, graphic: 'Board', msg: { t: 'play' } },
    { id: 3, graphic: 'Board', msg: { t: 'update', data: {}, typed } },
    { id: 4, graphic: 'Board', msg: { t: 'play' } },
    { id: 5, graphic: 'Board', msg: { t: 'next' } },
    { id: 6, graphic: 'Board', msg: { t: 'stop' } },
  ];
  const later = [
    { id: 7, graphic: 'Board', msg: { t: 'update', data: { f0: 'BACK' } } },
    { id: 8, graphic: 'Board', msg: { t: 'play' } },
  ];
  const visible = [...log];
  let socket: import('@playwright/test').WebSocketRoute | null = null;
  let reports = 0;
  const graphic = await context.newPage();
  const warned: string[] = [];
  graphic.on('console', (msg) => {
    if (msg.type() === 'warning') warned.push(msg.text());
  });
  await graphic.routeWebSocket('wss://bootref.supabase.co/**', (ws) => {
    socket = ws;
  });
  await graphic.route('https://bootref.supabase.co/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'control_show_by_slug') return route.fulfill({ json: [{ id: 'show-1', last_event_id: 6, live: {} }] });
    if (name === 'control_report') reports += 1;
    if (name === 'control_tail') {
      const after = Number((route.request().postDataJSON() as { p_after?: number }).p_after ?? 0);
      return route.fulfill({ json: visible.filter((r) => r.id > after) });
    }
    return route.fulfill({ json: [] });
  });
  await graphic.route('http://hosted-typed.local/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
  await graphic.goto('http://hosted-typed.local/board.html', { waitUntil: 'load' });

  // The typed Take and the step after it never ran; the stop did.
  await expect.poll(() => appliedIn(graphic), { timeout: 30_000 }).toEqual(['update:NATIVE', 'play', 'stop']);
  await expect(graphic.locator('html')).toHaveAttribute('data-noacg-refused', /cannot read typed data/);
  expect(warned.join('\n')).toContain('cannot read typed data');
  // A held graphic reports nothing, the stop included: a report would bank the native cue's values
  // with no hold, and this graphic's next reload would air them.
  await graphic.waitForTimeout(1500);
  expect(reports).toBe(0);

  // A native Take ends the hold.
  visible.push(...later);
  socket!.send(JSON.stringify({ event: 'postgres_changes', payload: { data: { record: later[1] } } }));
  await expect.poll(() => appliedIn(graphic), { timeout: 30_000 }).toEqual(['update:NATIVE', 'play', 'stop', 'update:BACK', 'play']);
  await expect(graphic.locator('html')).not.toHaveAttribute('data-noacg-refused', /.*/);
  await expect(graphic.locator('#f0')).toHaveText('BACK');
  // Released, it reports again.
  await expect.poll(() => reports, { timeout: 10_000 }).toBeGreaterThan(0);

  await graphic.close();
});

test('a hosted graphic booting from a report that banks typed data refuses it and holds, never airing its empty data', async ({ page, context }) => {
  test.setTimeout(120_000);
  // An /output renderer banks a typed graphic's envelope in its report, with empty native data
  // (E1.2b). The receiver's boot reads the same report: restoring its data and pose would put the
  // graphic on air with its defaults, and the rows after it (a step) would follow.
  const html = receiverHost(await receiverBlock(page));
  const typed = { v: 1, kind: 'values', standard: 'x', schema: 'y', values: { f0: 'TYPED' } };
  const log = [{ id: 3, graphic: 'Board', msg: { t: 'next' } }];
  let tailReads = 0;
  const graphic = await context.newPage();
  await graphic.routeWebSocket('wss://bootref.supabase.co/**', () => {});
  await graphic.route('https://bootref.supabase.co/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'control_show_by_slug') {
      return route.fulfill({ json: [{ id: 'show-1', last_event_id: 3, live: { Board: { data: {}, state: { groups: { main: 'in' }, typed, steps: 0 }, event: 2 } } }] });
    }
    if (name === 'control_tail') {
      tailReads += 1;
      const after = Number((route.request().postDataJSON() as { p_after?: number }).p_after ?? 0);
      return route.fulfill({ json: log.filter((r) => r.id > after) });
    }
    return route.fulfill({ json: [] });
  });
  await graphic.route('http://hosted-typed-boot.local/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
  await graphic.goto('http://hosted-typed-boot.local/board.html', { waitUntil: 'load' });

  await expect(graphic.locator('html')).toHaveAttribute('data-noacg-refused', /cannot read typed data/, { timeout: 30_000 });
  // The tail was read, and its step held with the rest: nothing ran.
  await expect.poll(() => tailReads, { timeout: 30_000 }).toBeGreaterThan(0);
  await graphic.waitForTimeout(500);
  expect(await appliedIn(graphic)).toEqual([]);
  await graphic.close();
});

test('a hosted graphic whose channel never delivers a row still catches up from the log', async ({ page, context }) => {
  test.setTimeout(180_000);
  // THE CHANNEL THAT JOINS AND NEVER SPEAKS. A socket that opens but whose subscription never
  // delivers - a venue proxy that passes the upgrade and eats the frames, a Realtime incident, an
  // old CEF - leaves this receiver with exactly one tail fill (the one at connect time) and then
  // silence for the rest of the show. Nothing retries it: the reconnect path is driven by
  // `onclose`, and this socket never closes. So every command sent after the graphic loaded was
  // lost, on air, with nothing anywhere saying why.
  //
  // The floor under Realtime is a periodic tail fill (control/hostedControl.ts CONTROL_POLL_MS,
  // emitted into this block from the same constant). It is a FLOOR, not the transport: on a
  // healthy production Realtime has already delivered the row long before the poll comes round.
  const html = receiverHost(await receiverBlock(page));

  const log: { id: number; graphic: string; msg: unknown }[] = [];

  const graphic = await context.newPage();
  await graphic.routeWebSocket('wss://bootref.supabase.co/**', () => {
    /* the whole subject: the socket opens, is never joined, and never delivers a single row */
  });
  let tailReads = 0;
  await graphic.route('https://bootref.supabase.co/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'control_show_by_slug') {
      return route.fulfill({ json: [{ id: 'show-1', last_event_id: 0, live: {} }] });
    }
    if (name === 'control_tail') {
      const after = Number((route.request().postDataJSON() as { p_after?: number }).p_after ?? 0);
      tailReads += 1;
      return route.fulfill({ json: log.filter((r) => r.id > after) });
    }
    return route.fulfill({ json: [] });
  });
  await graphic.route('http://hosted-silent.local/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: html }),
  );

  // The poll's own interval, read from the block this receiver runs, and a page clock so the test
  // moves time across it instead of waiting the 30 seconds out (the clock flows in real time
  // until runFor below; the boot fill, the socket and its retries run as they would).
  const pollMs = Number(html.match(/var POLL_MS = (\d+);/)![1]);
  await graphic.clock.install();
  await graphic.goto('http://hosted-silent.local/board.html', { waitUntil: 'load' });
  // The boot fill has run and found an empty log - so whatever appears below arrived through
  // the poll, not through that one read.
  await expect.poll(() => tailReads, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(await appliedIn(graphic)).toEqual([]);

  // …now the operator takes a cue. The socket says nothing about it, ever.
  log.push(
    { id: 1, graphic: 'Board', msg: { t: 'update', data: { f0: 'LATE' } } },
    { id: 2, graphic: 'Board', msg: { t: 'play' } },
  );

  // Move the page's time across one poll interval; the socket still says nothing.
  await graphic.clock.runFor(pollMs);
  await expect
    .poll(() => appliedIn(graphic), { timeout: 15_000 })
    .toEqual(['update:LATE', 'play']);

  await graphic.close();
});

// PLACE AND SIZE on the hosted plane (docs/work-specs/playout-adjustments/spec.md, phase 1b, AC-9's
// receiver half): an update that carries an appearance puts it on the page's root; a data row keeps
// it (rule 1); the receiver REPORTS the last one beside its machine state, as the /output renderer
// does, and a boot restores it from that report, which is the only place an undated report's
// appearance survives (its boot resumes from the log head). A dated report then replays the rows
// after it, so the last one applied wins (rule 4). A version this build does not know is ignored.
const LOOK_A: AppliedAppearance = { v: 1, frame: { dx: -40, dy: 0, s: 1, ox: 120, oy: 961 } };
const LOOK_B: AppliedAppearance = { v: 1, frame: { dx: 20, dy: -30, s: 0.9, ox: 120, oy: 961 } };
const lookCss = (a: AppliedAppearance) => frameCss(a).transform;

for (const dated of [false, true]) {
  test(`a hosted graphic restores its place and size from ${dated ? 'a dated' : 'an undated'} report, applies a row's, and reports it`, async ({ page, context }) => {
    test.setTimeout(120_000);
    const html = receiverHost(await receiverBlock(page));
    // Undated: the report is all there is (the boot resumes at the head, 5). Dated: row 4, after the
    // report's event 3, carries B, which is newer than the report's A and must win.
    const log = dated ? [{ id: 4, graphic: 'Board', msg: { t: 'update', data: { f0: 'AFTER' }, appearance: LOOK_B } }] : [];
    const later: { id: number; graphic: string; msg: unknown }[] = [];
    const reports: { p_state?: { appearance?: unknown } }[] = [];
    const graphic = await context.newPage();
    let socket: import('@playwright/test').WebSocketRoute | null = null;
    await graphic.routeWebSocket('wss://bootref.supabase.co/**', (ws) => { socket = ws; });
    await graphic.route('https://bootref.supabase.co/**', (route) => {
      const name = new URL(route.request().url()).pathname.split('/').pop();
      const body = route.request().postDataJSON() as { p_after?: number };
      if (name === 'control_show_by_slug') {
        const mine = { data: { f0: 'REPORTED' }, state: { appearance: LOOK_A }, ...(dated ? { event: 3 } : {}) };
        return route.fulfill({ json: [{ id: 'show-1', last_event_id: dated ? 4 : 5, live: { Board: mine } }] });
      }
      if (name === 'control_tail') return route.fulfill({ json: [...log, ...later].filter((r) => r.id > Number(body.p_after ?? 0)) });
      if (name === 'control_report') reports.push(body as never);
      return route.fulfill({ json: [] });
    });
    await graphic.route('http://hosted-look.local/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
    await graphic.goto('http://hosted-look.local/board.html', { waitUntil: 'load' });
    const transform = () => graphic.evaluate(() => document.documentElement.style.transform);
    // A live row: in the log for any tail read, and delivered on the socket.
    let next = dated ? 5 : 6;
    const deliver = (msg: unknown) => {
      const row = { id: next++, graphic: 'Board', msg };
      later.push(row);
      socket!.send(JSON.stringify({ event: 'postgres_changes', payload: { data: { record: row } } }));
    };

    await expect(graphic.locator('#f0')).toHaveText(dated ? 'AFTER' : 'REPORTED', { timeout: 30_000 });
    await expect.poll(transform).toBe(lookCss(dated ? LOOK_B : LOOK_A));

    // A row's appearance replaces it; a data row keeps it; a later version is ignored.
    await expect.poll(() => socket !== null).toBe(true);
    deliver({ t: 'update', data: { f0: 'B' }, appearance: LOOK_B });
    await expect(graphic.locator('#f0')).toHaveText('B', { timeout: 10_000 });
    expect(await transform()).toBe(lookCss(LOOK_B));
    deliver({ t: 'update', data: { f0: 'C' } });
    deliver({ t: 'update', data: { f0: 'D' }, appearance: { v: 2, frame: { dx: 1, dy: 1, s: 3, ox: 0, oy: 0 } } });
    await expect(graphic.locator('#f0')).toHaveText('D', { timeout: 10_000 });
    expect(await transform()).toBe(lookCss(LOOK_B));
    // …and reports it, so the next boot finds it.
    await expect.poll(() => reports.at(-1)?.p_state?.appearance, { timeout: 10_000 }).toEqual(LOOK_B);

    // An identity takes it off, and the report then carries none.
    deliver({ t: 'update', data: { f0: 'E' }, appearance: { v: 1 } });
    await expect(graphic.locator('#f0')).toHaveText('E', { timeout: 10_000 });
    expect(await transform()).toBe('');
    await expect.poll(() => reports.at(-1)?.p_state ?? null, { timeout: 10_000 }).toBeNull();

    await graphic.close();
  });
}

test('the receiver block emits the SAME baseline rule the app renderer applies', async () => {
  // ONE RULE, TWO FORMS. `control/outputRecovery.ts` decides where a boot starts reading the
  // control log; the receiver block cannot import it (it ships as text inside a graphic's own JS,
  // on an engine that predates `?.`), so the module emits an ES5 copy beside the TypeScript one.
  // Two implementations of a decision this load-bearing drift, and the drift shows up on air and
  // nowhere else - so they are compared here rather than trusted, over every shape the resolve
  // can hand either of them.
  //
  // Node-side, no page: `outputRecovery.ts` imports nothing but a TYPE, so it is a leaf module
  // and both forms can be exercised directly.
  const { receiverFollowFrom, RECEIVER_FOLLOW_FROM_JS } = await import('../src/control/outputRecovery');
  const emitted = new Function(`${RECEIVER_FOLLOW_FROM_JS}\nreturn followFrom;`)() as (
    graphic: string,
    live: unknown,
    logHead: unknown,
  ) => number;

  const cases: { why: string; live: Record<string, { event?: number }>; head: number; want: number }[] = [
    { why: 'a dated report replays after its own baseline', live: { Board: { event: 42 } }, head: 99, want: 42 },
    { why: 'a baseline of 0 is a baseline, not a missing one', live: { Board: { event: 0 } }, head: 99, want: 0 },
    { why: 'never reported at all: the log START, never its head', live: {}, head: 99, want: 0 },
    { why: 'another graphic reported, this one did not', live: { Other: { event: 42 } }, head: 99, want: 0 },
    { why: 'reported but undatable: the head (this plane cannot hide a replay)', live: { Board: {} }, head: 99, want: 99 },
    { why: 'undatable with no head either', live: { Board: {} }, head: 0, want: 0 },
  ];

  for (const c of cases) {
    expect(receiverFollowFrom('Board', c.live, c.head), `TS: ${c.why}`).toBe(c.want);
    expect(emitted('Board', c.live, c.head), `emitted: ${c.why}`).toBe(c.want);
  }
  // The shapes a bad answer arrives in — a resolve row with no `live` at all, and no head.
  for (const live of [null, undefined, {}]) {
    expect(receiverFollowFrom('Board', (live ?? {}) as Record<string, never>, 0)).toBe(0);
    expect(emitted('Board', live, undefined)).toBe(0);
  }

  // ES5 ONLY: a CasparCG 2.3 CEF is Chromium 71, where `?.` and `??` are syntax errors — a dead
  // layer with nothing on air and no clue why (docs/CLOUD_PLAYOUT.md §3). The emitted text is
  // never transpiled by Vite, so this is the only thing standing between the rule and that.
  expect(RECEIVER_FOLLOW_FROM_JS).not.toMatch(/\?\.|\?\?|=>|`|\bconst\b|\blet\b/);
});

test('a production carries its control profile canonically, and deleting it leaves no trace', async ({ page }) => {
  // AC-4 of docs/work-specs/control-panel-any-graphic: `Show.profile` is a versioned, DELETABLE
  // part of the production (docs/CONTROL_PANEL_ANY_GRAPHIC.md §6e). The format's own refusals are
  // pinned node-side in `scripts/control-profile.test.mjs`, which transpiles the leaf module; what
  // only the real app can show is the half below — that the record round trips through the store,
  // that writing it CANONICALIZES, and that deleting it removes the KEY rather than emptying it.
  await bootstrapGraphic(page, 'Hairline');

  const stored = await page.evaluate(async () => {
    const { createShowNamed, setShowProfile, deleteShowProfile, loadShows, upsertShow } = await __noacgImport('/src/model/shows.ts');
    const show = createShowNamed('Vote show');
    // Authored the way a surface would hand it over: keys in no particular order and a default
    // spelled out, plus the `combine` list a build from before 2026-10-02 still carries. All of
    // it must be gone from what lands on the record.
    setShowProfile(show.id, {
      combine: [{ id: 'c1', name: 'Reveal, then the points', steps: [{ kind: 'event', graphic: 'Votes board', control: 'reveal' }] }],
      arrange: { 'Totals board': { plus_katri: { pinned: true, hidden: false } } },
      v: 1,
    } as never);
    const written = JSON.stringify(loadShows().find((s) => s.id === show.id)?.profile);
    const deleted = deleteShowProfile(show.id);
    const after = loadShows().find((s) => s.id === show.id);

    // A profile written by a NEWER build must survive both doors on this one. It is invisible
    // here (every surface reads it as null and renders the generated panel), so a write or a
    // delete would be destroying something the operator was never shown.
    const future = createShowNamed('From a newer build');
    const readOnly = { v: 99, arrange: {}, conditions: [{ when: 'score > 50' }] };
    // Straight onto the record, because that is how it would arrive: written by a build whose
    // format this one does not have.
    upsertShow({ ...future, profile: readOnly as never });
    const set = setShowProfile(future.id, { v: 1, arrange: {} });
    const del = deleteShowProfile(future.id);
    const survived = JSON.stringify(loadShows().find((s) => s.id === future.id)?.profile);

    return {
      written,
      hasKey: after ? 'profile' in after : true,
      stillThere: !!after,
      deletedRefused: deleted.refused,
      setRefused: set.refused,
      delRefused: del.refused,
      survived,
    };
  });

  // Canonical: `v`, then `arrange`; keys sorted; every default omitted; no removed `combine`.
  expect(stored.written).toBe('{"v":1,"arrange":{"Totals board":{"plus_katri":{"pinned":true}}}}');
  // Deleting is ONE action and leaves no key, so a production that never had a profile and one
  // whose profile was deleted are byte-identical — and the generated panel is what remains.
  expect(stored.stillThere).toBe(true);
  expect(stored.hasKey).toBe(false);
  expect(stored.deletedRefused).toBe(false);

  // Read-only holds at BOTH doors, and both say so rather than reporting a write that never
  // happened: the newer build's bytes are still there, verbatim.
  expect(stored.setRefused).toBe(true);
  expect(stored.delRefused).toBe(true);
  expect(stored.survived).toBe('{"v":99,"arrange":{},"conditions":[{"when":"score > 50"}]}');
});

// The READ side of `control_shows.profile` — every shape that column can hand back — is pinned
// node-side in `scripts/control-profile.test.mjs`, which runs in every build. It is not pinned
// here because reaching the normalizer through `hostedControl.ts` would drag the whole Supabase
// and asset graph into a Playwright transform, which is how the first cut of this failed. The
// publish WRITE needs a real backend and is step 8 of the live-verify checklist in
// docs/CONTROL_LAYER.md: `publishControlShow` returns before its upsert when there is no Supabase,
// so no offline spec can see the column being written.

test('the published panel spec arranges from the PUBLISHED bytes, by the one rule the production page uses', async ({ page }) => {
  // AC-5's hosted deployment, pinned as far as an OFFLINE spec honestly can.
  //
  // WHAT THIS PROVES AND WHAT IT DOES NOT. The hosted page rendered from two published things
  // and nothing else: the graphic's published `js` (in the panel spec then, in the payload since
  // #2667), and therefore its declared controls, and the `profile` column. This asserts that those two, run through the
  // SHARED `arrangeControls`, give the three lists the page draws — which is the whole of what
  // ARRANGE does there, since the page has no other input. What it cannot reach is the page's
  // own DOM: mounting it needs a configured backend, so the buttons themselves are step 9 of the
  // live-verify checklist in docs/CONTROL_LAYER.md, with the rest of that surface.
  //
  // ONE RULE IS THE POINT. The in-app case in `production-controls.spec.ts` drives the DOM of
  // the same function on the same graphic; if these two ever disagree, one of the surfaces has
  // grown a second opinion, which is exactly the divergence the shared helper exists to prevent.
  await bootstrapGraphic(page, { name: 'Club Scorebug' });

  const arranged = await page.evaluate(async () => {
    const { buildPanelSpec, buildOutputPayload } = await __noacgImport('/src/control/hostedControl.ts');
    const { arrangeControls, arrangeFor, eventButtons } = await __noacgImport('/src/control/controlModel.ts');
    const { withGraphicArrange, readPublishedProfile } = await __noacgImport('/src/model/profile.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const template = useTemplateStore.getState().template;
    const show = {
      id: 'show-arrange-1',
      name: 'Club Match',
      updatedAt: new Date().toISOString(),
      graphics: [
        { id: 'copy-1', name: 'Club Scorebug', type: template.type, savedAt: new Date().toISOString(), template },
      ],
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const panel = buildPanelSpec(show as any);
    const profile = withGraphicArrange(undefined, 'Club Scorebug', {
      clockStart: { pinned: true },
      clockStop: { name: 'Stop the clock', hidden: true },
    });
    // THROUGH THE PUBLISHED COLUMN, not through the record: `publishControlShow` writes the
    // profile as jsonb and `controlShowBySlug` hands it back through `readPublishedProfile`, so
    // the bytes the page arranges from are the ones that survived that round trip.
    const published = readPublishedProfile(JSON.parse(JSON.stringify(profile)));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const payload = await buildOutputPayload(show as any);
    const buttons = eventButtons(payload.graphics.find((g) => g.key === panel[0].name)!.js);
    const read = arrangeControls(buttons, arrangeFor(published, panel[0].name));
    const generated = arrangeControls(buttons, arrangeFor(null, panel[0].name));
    // A profile a NEWER build wrote. `arrangeFor` applies the version gate itself, so every
    // surface degrades to the generated panel together — the in-app page and the exporter both
    // read the arrangement raw at one point, which rendered a v2 profile's arrangement here and
    // ignored it there: one show, two different panels.
    const newer = arrangeControls(
      buttons,
      arrangeFor({ v: 99, arrange: { 'Club Scorebug': { clockStart: { hidden: true } } } }, panel[0].name),
    );
    const names = (controls: { button: { event: string }; label: string }[]) =>
      controls.map((c) => `${c.button.event}:${c.label}`);
    return {
      pinned: names(read.pinned),
      more: names(read.more),
      sections: read.sections.map(([section, controls]) => [section, names(controls)]),
      generatedSections: generated.sections.map(([section, controls]) => [section, names(controls)]),
      generatedExtras: generated.pinned.length + generated.more.length,
      newerSections: newer.sections.map(([section, controls]) => [section, names(controls)]),
      newerExtras: newer.pinned.length + newer.more.length,
      // The legality table is read off the graphic's own `js` and knows nothing about the
      // profile, which is what makes "a hidden control is still guarded" true by construction.
      hiddenIsStillDeclared: buttons.some((b) => b.event === 'clockStop'),
    };
  });

  expect(arranged.pinned).toEqual(['clockStart:Start clock']);
  expect(arranged.more).toEqual(['clockStop:Stop the clock']);
  // Pinned and hidden are LIFTED out of their section rather than drawn twice, and the sections
  // that were not touched arrive exactly as the author declared them.
  expect(arranged.sections).toEqual([
    ['Goal', ['goalA:Goal A', 'goalB:Goal B']],
    ['Clock', ['clockReset:Reset clock']],
    ['Match', ['interval:Interval', 'resumePlay:Resume play', 'final:Full time']],
  ]);
  expect(arranged.hiddenIsStillDeclared).toBe(true);

  // …and with no profile the same call is the generated panel, which is what deleting one leaves
  // on this surface too.
  expect(arranged.generatedExtras).toBe(0);
  expect(arranged.generatedSections).toEqual([
    ['Goal', ['goalA:Goal A', 'goalB:Goal B']],
    ['Clock', ['clockStart:Start clock', 'clockStop:Stop clock', 'clockReset:Reset clock']],
    ['Match', ['interval:Interval', 'resumePlay:Resume play', 'final:Full time']],
  ]);

  // A profile a newer build wrote arranges NOTHING, on every surface at once. It is read-only at
  // both write doors, so a surface that honoured it would show an arrangement nobody on this
  // build could change — and a panel arranged by rules this build does not understand is worse
  // than the generated one it falls back to.
  expect(arranged.newerExtras, 'a v99 profile must not hide a control').toBe(0);
  expect(arranged.newerSections).toEqual(arranged.generatedSections);
});

test('a bound field in the published panel reads the tree, and a press moves the value rather than the field', async ({
  page,
}) => {
  // The offline proof uses the published payload and the production page's value overlay and
  // press rules. The production tree supplies the live value for both graphics.
  test.setTimeout(120_000);
  await importProofCase(page);

  const measured = await page.evaluate(async ({ VOTES, TOTALS }) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildOutputPayload } = await __noacgImport('/src/control/hostedControl.ts');
    const { eventButtons, pressSend } = await __noacgImport('/src/control/controlModel.ts');
    const { overlayBoundValues, resolveBindings } = await __noacgImport('/src/model/productionData.ts');

    const show = shows.loadShows().find((s) => s.graphics.some((g) => g.name === VOTES))!;
    const payload = await buildOutputPayload(show);
    const cueOf = (graphic: string) => payload.cues.find((c) => c.graphic === graphic)!;
    const button = (event: string) => eventButtons(payload.graphics.find((g) => g.key === TOTALS)!.js).find((b) => b.event === event)!;

    // ONE VALUE, TWO GRAPHICS. The totals board shows panelist 1's points as a number (`plus1`
    // declares `adjust: { f5: 1 }`); the votes board carries the same panelist's slot.
    const PATH = 'panel.alex.points';
    const bindings = { [TOTALS]: { f5: PATH }, [VOTES]: { f5: PATH } };
    const tree = { panel: { alex: { points: 4 } } };
    const resolved = resolveBindings(tree, bindings);

    // A prepared cue can carry an older score. The live tree owns that score on Take.
    const prepared = { ...cueOf(TOTALS).values, f5: '7', f0: 'Alex' };
    const values = overlayBoundValues(prepared, resolved[TOTALS]);
    const valueOf = (key: string) => values[key];
    const boundPress = pressSend(button('plus1'), bindings[TOTALS], valueOf);
    const unboundPress = pressSend(button('plus1'), {}, (key) => cueOf(TOTALS).values[key]);
    // An unbound field on a graphic that has OTHER bound fields is untouched: `plus2` moves f6.
    const mixed = pressSend(button('plus2'), bindings[TOTALS], valueOf);

    return {
      resolvedBoth: [resolved[TOTALS]?.f5, resolved[VOTES]?.f5],
      boundPayload: boundPress.payload ?? null,
      boundTree: boundPress.tree,
      unboundPayload: unboundPress.payload ?? null,
      unboundTree: unboundPress.tree.length,
      mixedPayload: mixed.payload ?? null,
      mixedTree: mixed.tree.length,
      takeValues: values.f5,
      takePrepared: values.f0,
      cueF5: cueOf(TOTALS).values.f5 ?? '',
    };
  }, { VOTES: PROOF_VOTES, TOTALS: PROOF_TOTALS });

  // ONE VALUE, EVERY GRAPHIC BOUND TO IT: both graphics resolve the same figure from one path.
  expect(measured.resolvedBoth).toEqual(['4', '4']);

  // THE PRESS MOVES THE VALUE, NOT THE FIELD. The figure does not ride the event, because it is
  // not this graphic's to carry; it is a TREE write counted from the tree (4), never from the
  // prepared 7 or the published cue's 0.
  expect(measured.boundPayload).toBe(null);
  expect(measured.boundTree).toEqual([{ path: 'panel.alex.points', text: '5', verb: 'adjust' }]);

  // AN UNBOUND FIELD IS UNCHANGED: the figure rides as the event's payload.
  expect(measured.cueF5).toBe('0');
  expect(measured.unboundPayload).toEqual({ f5: '1' });
  expect(measured.unboundTree).toBe(0);

  // A control moving an UNBOUND field of a graphic that binds others is untouched.
  expect(measured.mixedTree).toBe(0);
  expect(measured.mixedPayload).toEqual({ f6: '1' });

  // AND THE TAKE CANNOT REGRESS IT. The tree says 4 and the cue keeps its prepared unbound name.
  expect(measured.takeValues).toBe('4');
  expect(measured.takePrepared).toBe('Alex');
});

test('the SPACE mode is one device preference: one key per browser, the default when unset', async ({
  page,
}) => {
  // The two SPACE modes (docs/PLAYOUT_DASHBOARD.md §2f) are one setting on one machine: every
  // production page in the browser reads the same prefs. Pinned here: a device-level preference
  // beside the other workflow defaults, the two words, and that an unknown value is the default
  // rather than a crash.
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const read = await page.evaluate(async () => {
    const { loadPrefs, savePrefs } = await __noacgImport('/src/model/prefs.ts');
    const { asSpaceMode } = await __noacgImport('/src/control/spaceMode.ts');
    const unset = asSpaceMode(loadPrefs().spaceMode);
    savePrefs({ spaceMode: 'preview-then-take' });
    const set = asSpaceMode(loadPrefs().spaceMode);
    // A value from an older or newer build than this one: the default, never a crash.
    savePrefs({ spaceMode: 'something-older-or-newer' as never });
    const unknown = asSpaceMode(loadPrefs().spaceMode);
    savePrefs({ spaceMode: 'take' });
    return { unset, set, unknown };
  });
  expect(read).toEqual({ unset: 'take', set: 'preview-then-take', unknown: 'take' });
});

// ── » NEXT GREYS AND ✎ UPDATE NAMES WHAT IT KEEPS. `canAdvance` and `movedStateNames`
// (controlModel.ts) are the ONE answer the production page's verb bar reads for these two
// questions. Pinned here over a small hand-authored machine, so the answer is unambiguous rather
// than depending on a real SVG's exact state ids.

test('canAdvance greys past the last waypoint, and movedStateNames names only a state Update would actually keep', async ({
  page,
}) => {
  await page.goto('/app');
  await page.keyboard.press('Escape');

  const measured = await page.evaluate(async () => {
    const { canAdvance, movedStateNames, machineStateNames, pressEnds } = await __noacgImport('/src/control/controlModel.ts');

    // A four-waypoint main group standing in for a quiz's walk - Question, Locked in, Reveal,
    // then the authored Out step (Exit). `ensureLifecycleEdges` fills a lifecycle `stop` edge
    // between the last two waypoints of any real graphic's machine, never an OPERATOR one, so
    // the boundary case below (no authored arrow out of Reveal) is exactly what a real quiz's
    // last step leaves canAdvance looking at.
    const js = `var NOACG_ANIM = ${JSON.stringify({
      version: 2,
      root: '#stage',
      speed: 1,
      steps: [
        { name: 'Question', duration: 0.4, ease: 'power2.out', layers: {} },
        { name: 'Locked in', duration: 0.4, ease: 'power2.out', layers: {} },
        { name: 'Reveal', duration: 0.4, ease: 'power2.out', layers: {} },
        { name: 'Exit', duration: 0.4, ease: 'power2.out', layers: {} },
      ],
      machine: {
        groups: [
          {
            id: 'main',
            initial: 'off',
            defaultPath: ['question', 'locked', 'reveal', 'exit'],
            states: [
              { id: 'off', name: 'Off' },
              { id: 'question', name: 'Question' },
              { id: 'locked', name: 'Locked in' },
              { id: 'reveal', name: 'Reveal' },
              { id: 'exit', name: 'Exit' },
            ],
            transitions: [
              { trigger: 'operator', event: 'lock', from: 'question', to: 'locked' },
              { trigger: 'operator', event: 'reveal', from: 'locked', to: 'reveal' },
            ],
          },
        ],
      },
    })};`;

    const card = js.replace('"transitions":[', '"transitions":[{"trigger":"operator","event":"dismiss","from":"reveal","to":"exit"},');
    const names = machineStateNames(js);
    const at = (id: string) => ({ groups: { main: id } });
    return {
      questionAdvances: canAdvance(js, at('question')),
      lockedAdvances: canAdvance(js, at('locked')),
      revealAdvances: canAdvance(js, at('reveal')),
      revealKeeps: movedStateNames(js, names, at('reveal')),
      questionKeeps: movedStateNames(js, names, at('question')),
      nothingReportedAdvances: canAdvance(js, null),
      // Lock moves this one on, and only a card with an arrow into its exit is ended by a press (#4835).
      ends: {
        lock: pressEnds(js, at('question'), 'lock'),
        nextOnQuestion: pressEnds(js, at('question'), null),
        nextOnReveal: pressEnds(js, at('reveal'), null),
        cardNext: pressEnds(card, at('reveal'), null),
        cardClear: pressEnds(card, at('reveal'), 'dismiss'),
        cardOther: pressEnds(card, at('reveal'), 'lock'),
        cardEarlier: pressEnds(card, at('question'), 'dismiss'),
        cardSilent: pressEnds(card, null, 'dismiss'),
      },
    };
  });

  // » Next moves the graphic on every waypoint but the last: Reveal has no authored arrow into
  // the exit, so it greys - exactly as the dashboard's `verb-next` does on a quiz's Reveal.
  expect(measured.questionAdvances).toBe(true);
  expect(measured.lockedAdvances).toBe(true);
  expect(measured.revealAdvances).toBe(false);
  // ✎ Update keeps whatever the graphic has moved into since Take, in the author's own words.
  expect(measured.revealKeeps).toEqual(['Reveal']);
  // …and nothing is "kept" at the state a Take leaves it on - there is nothing yet for Update to
  // undo, so the note has nothing to say.
  expect(measured.questionKeeps).toEqual([]);
  expect(measured.nothingReportedAdvances).toBe(true);
  expect(measured.ends).toEqual({
    lock: false, nextOnQuestion: false, nextOnReveal: false,
    cardNext: true, cardClear: true, cardOther: false, cardEarlier: false, cardSilent: false,
  });
});

// ── SERVER CUES IN THE PUBLISHED PAYLOAD (docs/CLIP_PLAYBACK_PLAN.md §8) ──
//
// A production with server cues on two channels publishes them apart from its graphic cues, each
// with its CasparCG address, and without the production page's own clip playback settings. Pinned
// through `buildOutputPayload` and read back through `readOutputPayload`, the shared serialiser
// and reader the production page and its outputs use.

test('a published production lists server cues by their address, apart from the graphic cues, with no clip playback settings', async ({ page }) => {
  // The studio's two named channels, in place before the app boots.
  await page.addInitScript(() => {
    localStorage.setItem(
      'spx-gfx-caspar',
      JSON.stringify({
        agentUrl: 'http://127.0.0.1:8899',
        agentToken: 'e2e-token',
        host: '127.0.0.1',
        amcpPort: 5250,
        channel: 1,
        layer: 20,
        v: 1,
        channels: [
          { channel: 1, name: 'Graphics' },
          { channel: 2, name: 'Inserts' },
        ],
        clipChannel: 2,
      }),
    );
  });
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const published = await page.evaluate(async () => {
    const { createShowNamed, addGraphicToShow, addPlayoutItem, loadShows, setCuePlayback } = await __noacgImport('/src/model/shows.ts');
    const { buildOutputPayload, readOutputPayload } = await __noacgImport('/src/control/hostedControl.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const show = createShowNamed('Frozen Server Cues');
    addGraphicToShow(show.id, useTemplateStore.getState().template);
    const clip = addPlayoutItem(show.id, { adapter: 'casparcg', kind: 'media', name: 'GIORNO', channel: 2, mediaKind: 'movie', frames: 1500, fps: 25 });
    addPlayoutItem(show.id, { adapter: 'casparcg', kind: 'template', name: 'HOUSE_STRAP/HOUSE_STRAP' });
    // Phase 3's settings on a clip cue, and an audio file on its own layer: the production page's,
    // and none of them the published payload's.
    setCuePlayback(show.id, clip.cueId!, { end: 'clear', fadeIn: 'short', fadeOut: 'long', levelDb: -12, trimIn: 2, trimOut: 30 });
    addPlayoutItem(show.id, { adapter: 'casparcg', kind: 'media', name: 'STING', channel: 2, mediaKind: 'audio', frames: 75, fps: 25 });
    const record = loadShows().find((s) => s.id === show.id)!;
    const written = JSON.stringify(await buildOutputPayload(record));
    const payload = readOutputPayload(JSON.parse(written));
    return {
      // The cue lists as written, not the graphics' own code, which may say anything.
      carriesPlayback: /playback|levelDb|trimIn/.test(JSON.stringify([JSON.parse(written).cues, JSON.parse(written).playoutCues])),
      mediaKinds: (payload?.playoutCues ?? []).map(c => c.mediaKind),
      graphicCues: (payload?.cues ?? []).map((c) => c.label),
      playoutCues: (payload?.playoutCues ?? []).map(({ label, kind, name, channel, channelName, layer }) => ({
        label,
        kind,
        name,
        channel,
        channelName,
        layer,
      })),
    };
  });
  // The graphic cue is listed on its own; the server cues are listed apart, each with the channel
  // and layer a row prints as `2-10`.
  expect(published.graphicCues).toHaveLength(1);
  expect(published.playoutCues).toEqual([
    { label: 'GIORNO', kind: 'media', name: 'GIORNO', channel: 2, channelName: 'Inserts', layer: 10 },
    { label: 'HOUSE_STRAP', kind: 'template', name: 'HOUSE_STRAP/HOUSE_STRAP', channel: 1, channelName: 'Graphics', layer: 21 },
    { label: 'STING', kind: 'media', name: 'STING', channel: 2, channelName: 'Inserts', layer: 5 },
  ]);
  // The published payload is what it always was: a clip's settings stay on the production page.
  expect(published.carriesPlayback).toBe(false);
  expect(published.mediaKinds).toEqual(['movie', undefined, 'audio']);

});

// An OBS cue and a vMix cue play on an OBS source and a vMix player, not on a CasparCG layer: each
// is published with its adapter and the address the production page prints for it (#3195). A
// CasparCG cue is published as before, with no new field, so a reader that knows only the channel
// and layer reads it as it always did.
test('a published OBS or vMix cue carries its own adapter and address, and a CasparCG cue is unchanged', async ({ page }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const published = await page.evaluate(async () => {
    const { createShowNamed, addGraphicToShow, addPlayoutItem, loadShows } = await __noacgImport('/src/model/shows.ts');
    const { buildOutputPayload, readOutputPayload } = await __noacgImport('/src/control/hostedControl.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const show = createShowNamed('Mixed Server Cues');
    addGraphicToShow(show.id, useTemplateStore.getState().template);
    addPlayoutItem(show.id, { adapter: 'obs', kind: 'media', name: 'Game', obs: { scene: 'Game', source: 'Map vote' }, layer: 0 });
    addPlayoutItem(show.id, { adapter: 'vmix', kind: 'media', name: 'Replays/Opening.mp4', mediaKind: 'movie', layer: 0 });
    addPlayoutItem(show.id, { adapter: 'casparcg', kind: 'media', name: 'GIORNO', channel: 1, mediaKind: 'movie' });
    const payload = readOutputPayload(JSON.parse(JSON.stringify(await buildOutputPayload(loadShows().find((s) => s.id === show.id)!))));
    return (payload?.playoutCues ?? []).map(({ name, adapter, address }) => ({ name, adapter, address }));
  });
  expect(published).toEqual([
    { name: 'Game', adapter: 'obs', address: 'Game / Map vote' },
    { name: 'Replays/Opening.mp4', adapter: 'vmix', address: 'NoaCG Clips' },
    { name: 'GIORNO', adapter: undefined, address: undefined },
  ]);
});

// THE PRODUCTION LOOK SENT TO A HOSTED GRAPHIC (playout adjustments, phase 3): "Send to on-air
// graphics" is an update with an appearance and EMPTY data, so the graphic is given no values of its
// own; when the face changes, the receiver refits with the values it shows, as the relay receiver
// does, and never leaves the fit measured in the old face.
test('a hosted graphic refits with the values it shows when an appearance-only update changes its face', async ({ page, context }) => {
  const html = receiverHost(await receiverBlock(page));
  const graphic = await context.newPage();
  let socket: import('@playwright/test').WebSocketRoute | null = null;
  await graphic.routeWebSocket('wss://bootref.supabase.co/**', (ws) => { socket = ws; });
  await graphic.route('https://bootref.supabase.co/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'control_show_by_slug') return route.fulfill({ json: [{ id: 'show-1', last_event_id: 5, live: { Board: { data: { f0: 'ON AIR' }, state: null } } }] });
    return route.fulfill({ json: [] });
  });
  await graphic.route('http://hosted-look.local/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
  await graphic.goto('http://hosted-look.local/board.html', { waitUntil: 'load' });
  await expect(graphic.locator('#f0')).toHaveText('ON AIR', { timeout: 30_000 });
  await expect.poll(() => socket !== null).toBe(true);
  let id = 6;
  const deliver = (msg: unknown) => socket!.send(JSON.stringify({ event: 'postgres_changes', payload: { data: { record: { id: id++, graphic: 'Board', msg } } } }));
  // A colour alone moves no text: nothing is refitted.
  deliver({ t: 'update', data: {}, appearance: { v: 1, vars: { accent: '#ff7a00' } } });
  await expect.poll(() => graphic.evaluate(() => document.documentElement.style.getPropertyValue('--accent'))).toBe('#ff7a00');
  // A face: the values shown go to update() again once it is in.
  deliver({ t: 'update', data: {}, appearance: { v: 1, vars: { accent: '#ff7a00', 'font-heading': '"Archivo", Arial, sans-serif' } } });
  await expect.poll(() => appliedIn(graphic), { timeout: 10_000 }).toEqual(['update:ON AIR', 'update:', 'update:', 'update:ON AIR']);
  await expect(graphic.locator('#f0')).toHaveText('ON AIR');
  await graphic.close();
});

// A LOOK SENT TO A HOSTED GRAPHIC SURVIVES ITS RELOAD (playout adjustments, phase 3, rule 4): a style
// with no place and size is reported beside the machine state like any appearance, so the boot
// restores it from the report before any row arrives.
test('a hosted graphic reports a style-only appearance and restores it from its report on boot', async ({ page, context }) => {
  const html = receiverHost(await receiverBlock(page));
  const style: AppliedAppearance = { v: 1, vars: { accent: '#ff7a00' } };
  for (const boot of ['row', 'report'] as const) {
    const reports: { p_state?: { appearance?: unknown } }[] = [];
    const graphic = await context.newPage();
    let socket: import('@playwright/test').WebSocketRoute | null = null;
    await graphic.routeWebSocket('wss://bootref.supabase.co/**', (ws) => { socket = ws; });
    await graphic.route('https://bootref.supabase.co/**', (route) => {
      const name = new URL(route.request().url()).pathname.split('/').pop();
      if (name === 'control_show_by_slug') {
        const mine = { data: { f0: 'ON AIR' }, state: boot === 'report' ? { appearance: style } : null };
        return route.fulfill({ json: [{ id: 'show-1', last_event_id: 5, live: { Board: mine } }] });
      }
      if (name === 'control_report') reports.push(route.request().postDataJSON() as never);
      return route.fulfill({ json: [] });
    });
    await graphic.route('http://hosted-look.local/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
    await graphic.goto('http://hosted-look.local/board.html', { waitUntil: 'load' });
    await expect(graphic.locator('#f0')).toHaveText('ON AIR', { timeout: 30_000 });
    const accent = () => graphic.evaluate(() => document.documentElement.style.getPropertyValue('--accent'));
    if (boot === 'report') {
      expect(await accent(), 'restored from the report before any row').toBe('#ff7a00');
    } else {
      await expect.poll(() => socket !== null).toBe(true);
      socket!.send(JSON.stringify({ event: 'postgres_changes', payload: { data: { record: { id: 6, graphic: 'Board', msg: { t: 'update', data: {}, appearance: style } } } } }));
      await expect.poll(accent).toBe('#ff7a00');
      await expect.poll(() => reports.at(-1)?.p_state?.appearance, { timeout: 10_000 }).toEqual(style);
    }
    await graphic.close();
  }
  // Beside the pose, a score board's scoring rows and whom a lit row's number found (#1908, #4760).
  const lit = { text: '1', name: 'anna', same: 0, place: '2', named: false };
  for (const [state, beside] of [
    [{ groups: { main: 'on' }, awards: { a: 'f1' }, lit, showing: ['x'] }, { awards: { a: 'f1' }, lit }],
    [{ groups: { main: 'on' }, lit: 'anna' }, {}],
  ]) {
    const posed = await context.newPage();
    await posed.addInitScript(() => {
      const w = window as unknown as { snaps: unknown[]; noacgSnap: (...args: unknown[]) => void };
      w.snaps = [];
      w.noacgSnap = (...args) => { w.snaps.push(args); };
    });
    let live: import('@playwright/test').WebSocketRoute | null = null;
    await posed.routeWebSocket('wss://bootref.supabase.co/**', (ws) => { live = ws; });
    await posed.route('https://bootref.supabase.co/**', (route) => {
      const name = new URL(route.request().url()).pathname.split('/').pop();
      return route.fulfill({ json: name === 'control_show_by_slug' ? [{ id: 'show-1', last_event_id: 5, live: { Board: { data: { f0: 'ON AIR' }, state } } }] : [] });
    });
    await posed.route('http://hosted-look.local/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
    await posed.goto('http://hosted-look.local/board.html', { waitUntil: 'load' });
    await expect(posed.locator('#f0')).toHaveText('ON AIR', { timeout: 30_000 });
    expect(await posed.evaluate(() => (window as unknown as { snaps: unknown[] }).snaps)).toEqual([[{ main: 'on' }, beside]]);
    // A snap that comes live hands on what its row carries, as the other receivers do (#5161).
    await expect.poll(() => live !== null).toBe(true);
    live!.send(JSON.stringify({ event: 'postgres_changes', payload: { data: { record: { id: 6, graphic: 'Board', msg: { t: 'snap', snap: { main: 'on' }, ...beside } } } } }));
    await expect.poll(() => posed.evaluate(() => (window as unknown as { snaps: unknown[] }).snaps.slice(1).map((args) => JSON.parse(JSON.stringify(args))))).toEqual([[{ main: 'on' }, beside]]);
    await posed.close();
  }
  // A restored look in another face than the file loaded with refits once it is in, as the relay
  // receiver's boot does: the values shown go to update() a second time.
  const face: AppliedAppearance = { v: 1, vars: { accent: '#ff7a00', 'font-heading': '"Archivo", Arial, sans-serif' } };
  const graphic = await context.newPage();
  await graphic.routeWebSocket('wss://bootref.supabase.co/**', () => {});
  await graphic.route('https://bootref.supabase.co/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'control_show_by_slug') return route.fulfill({ json: [{ id: 'show-1', last_event_id: 5, live: { Board: { data: { f0: 'ON AIR' }, state: { appearance: face } } } }] });
    return route.fulfill({ json: [] });
  });
  await graphic.route('http://hosted-look.local/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
  await graphic.goto('http://hosted-look.local/board.html', { waitUntil: 'load' });
  await expect(graphic.locator('#f0')).toHaveText('ON AIR', { timeout: 30_000 });
  await expect.poll(() => appliedIn(graphic), { timeout: 10_000 }).toEqual(['update:ON AIR', 'update:ON AIR']);
  await graphic.close();
});

