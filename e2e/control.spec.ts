// covers: src/export/**, src/control/**
// covers: src/components/editorFoundation/{LiveDataControls.tsx,EditorFoundation.tsx,operations.ts,session.ts}
// covers: src/templates/{scoreboards/**,types/{sportsBugs.ts,scoreboard.ts}}
// covers: src/components/fields/**
// covers: src/components/{ExportSurface.tsx,PlayoutCompatibility.tsx}
// covers: src/components/NewGraphicButton.tsx, src/components/{ExportWindow,ExportSurface}.tsx
// focus
//
// The quiz runtime is also the exported control panel's recovery subject and the audience
// pack's answer boards.
// covers: src/templates/quiz/**

import { test, expect, type Locator, type Page, type Route } from '@playwright/test';
import { bootstrapGraphic, openExportWindow, openWorkingGraphicInEditor } from './_create';
import JSZip from 'jszip';
import { editorPreview } from './_frame';
import { readFileSync } from 'node:fs';
import { installDoor } from './_door';

// This file serves documents the app does not boot; they need the door too (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

// Era 4: control panels. The modular engine turns a graphic's SPX fields into an operator
// panel — text → input, number → stepper, textarea → line list, image → picker — with no
// per-template code.
//
// SCOREBOARD SCORES ARE NUMBER FIELDS, and this note used to say the opposite. They were
// textfields so an operator could type a composite score like "0 - 0", which reads sensibly
// until you watch someone work: a score is bumped far more often than it is typed, and the
// stepper turns awarding a goal into one press instead of a select-and-retype under pressure.
// The composite case moves to the period or note line, or to a design that declares its own
// fields. The clock deliberately did NOT follow — it parses on ':' and no number input holds
// "43:12" (src/templates/scoreboards/scorebugShared.ts carries the full reasoning).

async function createScoreboard(page: Page) {
  await bootstrapGraphic(page, { category: 'Scoreboards', name: 'Match Strip' });
}

test("export bundles controlpanel.shtml + injects the receiver into the graphic's own html", async ({ page }) => {
  await createScoreboard(page);
  await openExportWindow(page, 'SPX export');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Validate & download/ }).click(),
  ]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const names = Object.keys(zip.files);
  expect(names).toContain('match_strip/controlpanel.shtml');
  // The template file carries the graphic's own name — SPX rundowns list files, and an
  // index.html-per-folder package listed every template as "index".
  expect(names).toContain('match_strip/match_strip.html');

  const index = await zip.file('match_strip/match_strip.html')!.async('string');
  expect(index).toContain('spx-control-receiver');
  expect(index).toContain('new BroadcastChannel');

  const panel = await zip.file('match_strip/controlpanel.shtml')!.async('string');
  expect(panel).toContain('spx-control-match_strip'); // channel name matches the receiver's
  expect(panel).toContain('"key":"f0"'); // controls are field-derived
});

test('the exported control panel escapes the graphic name (it is the page title)', async ({ page }) => {
  // The panel's <title> and <h1> ARE the graphic name, which for an imported community template
  // is author-controlled — and the page carries the Supabase key and the hosted-control slug, so
  // an unescaped name is a real injection. Everything else on the page rides jsonForScript into
  // the <script>; the name is the one value written as markup.
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });

  const fired = await page.evaluate(async () => {
    const { renderControlPanelHtml } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const base = useTemplateStore.getState().template;
    const evil = {
      ...base,
      name: 'Pwn</title><script>parent.__cpx = 1</script><img src=x onerror="parent.__cpy = 1">',
    };
    const html = renderControlPanelHtml(evil, null, {});

    const w = window as unknown as { __cpx?: number; __cpy?: number };
    w.__cpx = 0;
    w.__cpy = 0;
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;left:-9999px;width:600px;height:400px';
    document.body.appendChild(f);
    f.contentDocument!.open();
    f.contentDocument!.write(html);
    f.contentDocument!.close();
    await new Promise((r) => setTimeout(r, 400));
    const out = { script: w.__cpx, img: w.__cpy, title: f.contentDocument!.title };
    f.remove();
    return out;
  });

  // Neither injected vector ran, and the name survived intact as plain text.
  expect(fired.script).toBe(0);
  expect(fired.img).toBe(0);
  expect(fired.title).toContain('Pwn</title>');
});

async function createHairline(page: Page) {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
}

/** Give the working graphic the retired graphic-level Sheet block, as a graphic saved before
 *  data-sources C6 carries it, and save it as the working project. */
async function withSheetBlock(page: Page, csvUrl: string, pollSeconds = 5) {
  await page.evaluate(async ({ csvUrl, pollSeconds }) => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { liveDataBlock } = await __noacgImport('/src/control/liveData.ts');
    const { saveProject } = await __noacgImport('/src/model/project.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const store = useTemplateStore.getState();
    const t = store.template;
    store.applyTemplate({ ...t, js: `${t.js}\n${liveDataBlock({ csvUrl, pollSeconds, fields: t.fields })}` });
    const s = useTemplateStore.getState();
    saveProject(s.template, s.baseline, { graphicId: s.saved.graphicId, dirty: s.saved.dirty }, s.aiSpec, s.aiThread);
    await commitDurableWrites();
  }, { csvUrl, pollSeconds });
}

const workingJs = (page: Page) => page.evaluate(async () => (await __noacgImport('/src/store/templateStore.ts')).useTemplateStore.getState().template.js);

test('live data: a new graphic is offered no Sheet panel; one that carries the block shows what it reads, and remove strips it', async ({ page }) => {
  await createHairline(page);
  await openWorkingGraphicInEditor(page);
  await page.getByRole('button', { name: /^Project [▾▸]$/ }).click();
  // A Sheet connects at the production now (sheet-data-flow AC-10): nothing here offers one.
  await expect(page.getByRole('region', { name: 'Live data', exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Published CSV URL', exact: true })).toHaveCount(0);

  await createHairline(page);
  await withSheetBlock(page, 'https://docs.google.com/x/pub?output=csv');
  await openWorkingGraphicInEditor(page);
  await page.getByRole('button', { name: /^Project [▾▸]$/ }).click();
  const js1 = await workingJs(page);
  expect(js1).toContain('== LIVE DATA');
  expect(js1).toContain('"f0": "Name"');   // field → header map, seeded from field titles
  const region = page.getByRole('region', { name: 'Live data', exact: true });
  await expect(region.getByRole('status')).toHaveText('Reads a Sheet in its own code: https://docs.google.com/x/pub?output=csv.');
  await expect(page.getByRole('button', { name: /Add live data|Replace live data/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Remove live data', exact: true }).click();
  await expect.poll(() => workingJs(page)).not.toContain('== LIVE DATA');
  await expect(region).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => workingJs(page)).toBe(js1);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => workingJs(page)).not.toContain('== LIVE DATA');
});

test('live data: a graphic that already carries the block still follows its published CSV (mocked sheet)', async ({ page }) => {
  let pulls = 0, changed = false;
  await page.route('http://sheet-test.local/data.csv', (route: Route) => {
    pulls++;
    return route.fulfill({
      status: 200,
      contentType: 'text/csv',
      headers: { 'access-control-allow-origin': '*' },
      body: changed ? 'Name,Title\nLive Grace,Second sheet row\n' : 'Name,Title\nLive Ada,From The Sheet\n',
    });
  });
  await createHairline(page);
  await withSheetBlock(page, 'http://sheet-test.local/data.csv', 1);
  await openWorkingGraphicInEditor(page);

  // The polling block runs inside the preview and pulls the sheet into the fields.
  const frame = editorPreview(page);
  await expect.poll(() => frame.locator('body').evaluate(() => ['f0', 'f1'].map(id => document.getElementById(id)?.textContent)), { timeout: 6000 }).toEqual(['Live Ada', 'From The Sheet']);
  changed = true;
  await expect(frame.locator('#f0')).toHaveText('Live Grace', { timeout: 6000 });
  await expect(frame.locator('#f1')).toHaveText('Second sheet row');
  expect(pulls).toBeGreaterThanOrEqual(2);
});

// ── Phase 5: the state machine's side of the panel ──────────────────────────
// A template with an explicit machine grows event buttons GENERATED from it — labels and
// sections from the machine's own `controls` metadata, legality from the graph.

test('round-trip: the exported panel fires machine events, greys illegal ones, and shows the state', async ({ page, context }) => {
  await bootstrapGraphic(page, { name: 'Arena Quiz' });
  await openExportWindow(page, 'SPX export');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Validate & download/ }).click(),
  ]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir) files.set(n.replace(/^arena_quiz\//, ''), await zip.file(n)!.async('string'));
  }
  const serve = (route: Route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\//, '') || 'arena_quiz.html';
    const body = files.get(path);
    if (body == null) return route.fulfill({ status: 404, body: 'nf' });
    const ct = path.endsWith('.css') ? 'text/css' : path.endsWith('.js') ? 'application/javascript' : 'text/html';
    return route.fulfill({ status: 200, contentType: ct, body });
  };

  const graphic = await context.newPage();
  await graphic.route('http://cp-machine.local/**', serve);
  await graphic.goto('http://cp-machine.local/arena_quiz.html', { waitUntil: 'load' });

  const panel = await context.newPage();
  await panel.route('http://cp-machine.local/**', serve);
  await panel.goto('http://cp-machine.local/controlpanel.shtml', { waitUntil: 'load' });

  const select = panel.getByRole('button', { name: '⚡ Select answer' });
  const lock = panel.getByRole('button', { name: '⚡ Lock it in' });

  // The hello answer arrives with the resting state: everything machine-side is illegal.
  await expect(panel.locator('.state-chip')).toBeVisible();
  await expect(select).toBeDisabled();
  await expect(lock).toBeDisabled();
  // A graphic answered, so the connectivity story is honest the other way too: no
  // "nothing is answering" banner, and the footer reports the live pairing.
  await expect(panel.locator('#nolisten')).toBeHidden();
  await expect(panel.locator('#status')).toContainText('connected');

  // Play → the walk enters the question waypoint; select and lock both become legal (the
  // hidden-pick flow seals straight from the question) while revealChoice stays out — its
  // only arrow leaves `sealed`. The structural guard, mirrored as greying.
  await panel.getByRole('button', { name: '▶ Play' }).click();
  await expect(select).toBeEnabled();
  await expect(lock).toBeEnabled();
  await expect(panel.getByRole('button', { name: '⚡ Reveal choice' })).toBeDisabled();

  // Stage an answer with Live OFF, then Select: the value must land ONLY as the event's
  // payload (the atomic multi-part change), never as a live update.
  await panel.locator('#live').uncheck();
  // A short constrained choice renders as segmented buttons (the A/B/C/D row), not a dropdown.
  await panel.locator('.field', { hasText: 'Selected answer' }).getByRole('button', { name: 'C', exact: true }).click();
  await expect(graphic.locator('#f6')).not.toHaveText('C');
  await select.click();
  await expect(graphic.locator('#f6')).toHaveText('C');
  await expect(lock).toBeEnabled();
  await expect(panel.locator('.state-chip')).toContainText('Answer selected');

  await panel.close();
  await graphic.close();
});

test('the exported panel says so when no graphic is answering (file:// and cross-engine truth)', async ({ page, context }) => {
  // Student-release acceptance finding: opened from disk the panel used to claim
  // "local channel: …" while every post landed nowhere (file:// pages have private origins;
  // OBS/vMix run their own browser engine). The only proof of a listener is a state reply to
  // the hello — silence must surface, not pretend.
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const panelHtml = await page.evaluate(async () => {
    const { renderControlPanelHtml } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    return renderControlPanelHtml(useTemplateStore.getState().template, null, {});
  });

  const lone = await context.newPage();
  await lone.setContent(panelHtml, { waitUntil: 'load' });
  // Before the verdict: an honest "waiting", never a claimed connection.
  await expect(lone.locator('#status')).toContainText('waiting for a graphic');
  await expect(lone.locator('#nolisten')).toBeHidden();
  // After the grace period with nobody answering, the banner explains what is wrong.
  await expect(lone.locator('#nolisten')).toBeVisible({ timeout: 6000 });
  await expect(lone.locator('#nolisten')).toContainText('No graphic is answering');
  await expect(lone.locator('#nolisten')).toContainText('file://');
  // OBS is the exception (OBS_ON_A_REAL_HOST.md §5): a dock on the source's address pairs.
  await expect(lone.locator('#nolisten')).toContainText('Docks → Custom Browser Docks');
  await expect(lone.locator('#nolisten')).toContainText('same http address as the browser source');
  await lone.close();
});

test('staging + event log: staged data airs only on take, and refresh recovers both sides', async ({ page, context }) => {
  await bootstrapGraphic(page, { name: 'Arena Quiz' });
  await openExportWindow(page, 'SPX export');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Validate & download/ }).click(),
  ]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir) files.set(n.replace(/^arena_quiz\//, ''), await zip.file(n)!.async('string'));
  }
  const serve = (route: Route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\//, '') || 'arena_quiz.html';
    const body = files.get(path);
    if (body == null) return route.fulfill({ status: 404, body: 'nf' });
    const ct = path.endsWith('.css') ? 'text/css' : path.endsWith('.js') ? 'application/javascript' : 'text/html';
    return route.fulfill({ status: 200, contentType: ct, body });
  };

  const graphic = await context.newPage();
  await graphic.route('http://cp-rec.local/**', serve);
  await graphic.goto('http://cp-rec.local/arena_quiz.html', { waitUntil: 'load' });
  const panel = await context.newPage();
  await panel.route('http://cp-rec.local/**', serve);
  await panel.goto('http://cp-rec.local/controlpanel.shtml', { waitUntil: 'load' });

  const machineStateOf = () =>
    graphic.evaluate(() => {
      const w = window as unknown as { noacgMachineState?: () => { groups: Record<string, string> } };
      return w.noacgMachineState?.().groups.main ?? null;
    });

  // On air: play, then select answer C via the event payload (staged with Live off).
  await panel.getByRole('button', { name: '▶ Play' }).click();
  await panel.locator('#live').uncheck();
  // Segmented buttons, not a dropdown — the same constrained-choice rule as the app.
  await panel.locator('.field', { hasText: 'Selected answer' }).getByRole('button', { name: 'C', exact: true }).click();
  await expect(panel.locator('.staged-chip')).toBeVisible(); // typed ≠ aired
  await panel.getByRole('button', { name: '⚡ Select answer' }).click();
  await expect(graphic.locator('#f6')).toHaveText('C');
  await expect(panel.locator('.staged-chip')).toBeHidden(); // the payload took it on air

  // Stage a question edit WITHOUT taking: it must not reach the graphic.
  const question = panel.locator('.field', { hasText: 'Question' }).locator('input[type="text"]');
  await question.fill('Staged, not aired');
  await expect(panel.locator('.staged-chip')).toBeVisible();
  await expect(graphic.locator('#f0')).not.toHaveText('Staged, not aired');

  // ── The graphic crashes (browser-source refresh): the panel's log rebuilds it — the
  // aired data (answer C, not the staged question) and a snap back to `selected`.
  await graphic.reload({ waitUntil: 'load' });
  await expect.poll(machineStateOf).toBe('selected');
  await expect(graphic.locator('#f6')).toHaveText('C');
  await expect(graphic.locator('#f0')).not.toHaveText('Staged, not aired');

  // Explicit take airs the staged question.
  await panel.getByRole('button', { name: '✎ Update' }).click();
  await expect(graphic.locator('#f0')).toHaveText('Staged, not aired');
  await expect(panel.locator('.staged-chip')).toBeHidden();

  // ── The PANEL refreshes: it resumes from its log — sent values in the fields, the last
  // known state on the chip, legality right (lock is legal from `selected`).
  await panel.reload({ waitUntil: 'load' });
  // The segmented row recovers its selection from the log — C wears the active mark.
  await expect(panel.locator('.field', { hasText: 'Selected answer' }).locator('.seg button.on')).toHaveText('C');
  await expect(panel.locator('.field', { hasText: 'Question' }).locator('input[type="text"]')).toHaveValue('Staged, not aired');
  await expect(panel.locator('.state-chip')).toContainText('Answer selected');
  await expect(panel.getByRole('button', { name: '⚡ Lock it in' })).toBeEnabled();

  await panel.close();
  await graphic.close();
});

test('round-trip: the exported control panel drives the exported graphic over the channel', async ({ page, context }) => {
  await createScoreboard(page);
  await openExportWindow(page, 'SPX export');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Validate & download/ }).click(),
  ]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) {
    if (!zip.files[n].dir) files.set(n.replace(/^match_strip\//, ''), await zip.file(n)!.async('string'));
  }

  // Serve both files from ONE origin so they share the BroadcastChannel (same-origin).
  const serve = (route: Route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\//, '') || 'match_strip.html';
    const body = files.get(path);
    if (body == null) return route.fulfill({ status: 404, body: 'nf' });
    const ct = path.endsWith('.css') ? 'text/css' : path.endsWith('.js') ? 'application/javascript' : 'text/html';
    return route.fulfill({ status: 200, contentType: ct, body });
  };

  const graphic = await context.newPage();
  await graphic.route('http://cp-rt.local/**', serve);
  await graphic.goto('http://cp-rt.local/match_strip.html', { waitUntil: 'load' });

  const panel = await context.newPage();
  await panel.route('http://cp-rt.local/**', serve);
  await panel.goto('http://cp-rt.local/controlpanel.shtml', { waitUntil: 'load' });

  // Drive from the control panel (Live is on → a typed value posts immediately).
  // The score is a number field, so the panel renders a stepper — the value box and a step-size
  // box share the class, so exclude the one that sets the increment.
  const scoreA = panel.locator('.field', { hasText: 'Score A' });
  const box = scoreA.locator('input.num-input:not([title="step size"])');

  // A score with no value is an empty box, also after a reload, and a typed 0 is a 0 (#4517).
  await box.fill('');
  await expect(graphic.locator('#f1')).toHaveText('');
  await panel.reload({ waitUntil: 'load' });
  await expect(box).toHaveValue('');
  await box.fill('0');
  await expect(graphic.locator('#f1')).toHaveText('0');
  await box.fill('');
  await scoreA.getByRole('button', { name: '+' }).click();
  await expect(box).toHaveValue('1');
  await expect(graphic.locator('#f1')).toHaveText('1');

  // Enter held on + runs on; held on Play it is one press, and the next press counts (#4988).
  const hold = async (button: Locator) => {
    await button.focus();
    for (let n = 0; n < 4; n++) await panel.keyboard.down('Enter');
    await panel.keyboard.up('Enter');
    await panel.waitForTimeout(200);
  };
  await hold(scoreA.getByRole('button', { name: '+' }));
  await expect(box).toHaveValue('5');
  await expect(graphic.locator('#f1')).toHaveText('5');
  await graphic.evaluate(() => {
    const page = window as unknown as { play: () => void; plays: number };
    const play = page.play;
    page.plays = 0;
    page.play = () => { page.plays++; play(); };
  });
  const plays = () => graphic.evaluate(() => (window as unknown as { plays: number }).plays);
  await hold(panel.getByRole('button', { name: '▶ Play' }));
  expect(await plays()).toBe(1);
  await hold(panel.getByRole('button', { name: '▶ Play' }));
  expect(await plays()).toBe(2);

  // Type a score, then Play.
  await box.fill('7');
  await panel.getByRole('button', { name: '▶ Play' }).click();

  // The graphic reacted over the channel.
  await expect(graphic.locator('#f1')).toHaveText('7');
  await expect
    .poll(async () => graphic.locator('.scoreboard').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('1');

  await panel.close();
  await graphic.close();
});
