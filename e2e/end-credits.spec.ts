// covers: src/templates/**
// covers: src/components/{editorFoundation/EditorFoundation,wizard/steps/FinishStep}.tsx
// covers: src/components/wizard/**, !src/components/wizard/import/**
//
// animData.ts is the animation DATA MODEL, and one of its questions is read outside the timeline
// entirely: `hasMeasuredMotion` decides whether the wizard's preview plays a graphic or settles it
// (components/wizard/WizardPreview.tsx). A change to that predicate changes the FIRST FRAME
// somebody judges a template by, and both specs that measure it live here rather than under the
// `timeline` covers line.
// covers: src/blocks/animData.ts

import { test, expect, type FrameLocator, type Page } from '@playwright/test';
import { bootstrapGraphic, finishIntoNewEditor } from './_create';
import { toApp } from './_bench';
import { mountWorkingDocument, updateWorkingDocument } from './_frame';
import { chooseType, pickDesign } from './_browse';
import { expectLateFaceMatches, lateFaceRoute } from './_lateFace';

// END CREDITS - the promise is that a credit roll is ONE field (docs/END_CREDITS.md). A show
// with five camera operators must not add five fields to the template: the whole list is pasted
// into a single textarea, in the studio or later in whatever is driving the graphic, and the
// template parses it at runtime.
//
// The parser's own rules are unit-tested against the EMITTED JavaScript
// (scripts/credits-parser.test.mjs). What only a browser can answer is the half those tests
// cannot see: that the parsed groups actually reach the DOM as one role over its people, and
// that the emphasis the Style step offers is the one the graphic ships with.

// Deliberately shares NOTHING with any design's own sample: a fixture that overlapped would
// let a paste that never landed pass every assertion below.
const PASTE = [
  '# CREW',
  'Sound: Ingrid Vasquez',
  'Camera Operators:',
  'Dara Nkemelu',
  'Elin Kristiansen',
  'Tomas Halvorsen',
  '',
  'With thanks to everyone who gave a Saturday to this',
].join('\n');

/** Paste the whole credit list into f0 the way an operator does: the working graphic mounted the
 *  way playout composes it, then an update() carrying the field value. Returns that document. */
async function pasteCredits(page: Page, text: string): Promise<FrameLocator> {
  const doc = await mountWorkingDocument(page);
  await updateWorkingDocument(doc, { f0: text });
  return doc;
}

test('the whole credit roll is one field, and one role can credit five people', async ({ page }) => {
  await bootstrapGraphic(page, 'Classic Roll Credits');

  // ONE field for the list. Three more exist and none of them is per-person: the year line,
  // the logo, and the operator's speed (owner walk 2026-08-28 - a roll has to fit whatever is
  // under it, and that is set at the desk).
  const fields = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    return useTemplateStore.getState().template.fields.map((f) => `${f.field}:${f.ftype}:${f.title}`);
  });
  expect(fields).toEqual([
    'f0:textarea:Credits',
    'f1:textfield:Year / copyright',
    'f2:filelist:Logo',
    'f3:number:Scroll speed (%)',
  ]);

  const frame = await pasteCredits(page, PASTE);

  // "Camera Operators:" over three names is ONE block holding one role and three names - the
  // shape a repeated "Camera Operator | Name" pairing could never produce.
  const group = frame.locator('.credits-group', { hasText: 'Camera Operators' });
  await expect(group.locator('.credits-role')).toHaveText('Camera Operators');
  await expect(group.locator('.credits-name')).toHaveText(['Dara Nkemelu', 'Elin Kristiansen', 'Tomas Halvorsen']);

  // A marked heading is a heading…
  await expect(frame.locator('.credits-heading')).toHaveText(['CREW']);
  // …and the sentence a roll ends on is NOT one. It used to be, because headings were promoted
  // by position, which set it in accent capitals at kicker size.
  await expect(frame.locator('.credits-entry')).toHaveText([
    'With thanks to everyone who gave a Saturday to this',
  ]);
});

test('a list pasted with no marks at all still reads as names', async ({ page }) => {
  await bootstrapGraphic(page, 'Classic Roll Credits');
  const frame = await pasteCredits(page, 'Anna Lind\nBengt Ohlsson\nCecilia Ruiz');
  await expect(frame.locator('.credits-entry')).toHaveText(['Anna Lind', 'Bengt Ohlsson', 'Cecilia Ruiz']);
  await expect(frame.locator('.credits-heading')).toHaveCount(0);
});

test('the same text lays out as columns in the column design', async ({ page }) => {
  // The format says what the content IS, never how it is arranged - so switching design never
  // means retyping the credits. cr02 puts the role beside its names instead of above them.
  await bootstrapGraphic(page, 'Column Roll Credits');
  const frame = await pasteCredits(page, PASTE);
  const row = frame.locator('.credits-row', { hasText: 'Camera Operators' });
  await expect(row.locator('.credits-role')).toHaveText('Camera Operators');
  await expect(row.locator('.credits-names .credits-name')).toHaveCount(3);

  // Beside, not above: the role's column ends where the names' column begins.
  const role = await row.locator('.credits-role').boundingBox();
  const name = await row.locator('.credits-name').first().boundingBox();
  expect(role!.x + role!.width).toBeLessThanOrEqual(name!.x);
});

// The promise is only kept if the SURFACE keeps it. The template had one field from the start;
// what the wizard DREW was a row-per-line grid with an ✕ on every line and "+ Add a row" under
// it - one box per person, and no way to paste a roll in at all, since sixty lines have nowhere
// to go in a single-line input. That is the shape this category exists to avoid, and it shipped
// because nothing asserted on this step.
test('the Fields step is one paste box, not a field per person', async ({ page }) => {
  await page.goto('/app');
  await expect(page.locator('.wz-modal')).toBeVisible();
  await page.locator('[data-entry="template"]').click();
  await chooseType(page, 'Credits & thanks');
  await pickDesign(page, 'Classic Roll Credits');
  await page.getByRole('button', { name: 'Next →' }).click(); // Fields

  const paste = page.getByTestId('list-paste-editor');
  await expect(paste).toBeVisible();
  // Not the ticker's rows grid: no per-line inputs, and nothing offering to add a line.
  await expect(page.getByTestId('list-rows-editor')).toHaveCount(0);
  await expect(page.getByTestId('list-row-add')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '+ Add a line' })).toHaveCount(0);

  // A real roll pastes in WHOLE - the case a row grid cannot express at any length.
  const roll = [
    '# CREW',
    'Camera Operators:',
    ...Array.from({ length: 40 }, (_, i) => `Operator Number ${i + 1}`),
  ].join('\n');
  await paste.fill(roll);
  await expect(paste).toHaveValue(roll);

  await finishIntoNewEditor(page);

  // …and it is still ONE field on the other side, holding all 40 names under one role.
  const fields = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    return useTemplateStore.getState().template.fields.map((f) => `${f.field}:${f.ftype}`);
  });
  expect(fields).toEqual(['f0:textarea', 'f1:textfield', 'f2:filelist', 'f3:number']);

  // The paste is the field's SAMPLE on the other side. The mounted document renders the
  // design's defaults, so the value the store holds is handed to it the way playout would, and
  // the 40 names it paints are the ones that crossed the wizard.
  const sample = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    return useTemplateStore.getState().sampleData.f0 ?? '';
  });
  expect(sample).toBe(roll);
  const frame = await mountWorkingDocument(page);
  await updateWorkingDocument(frame, { f0: sample });
  const group = frame.locator('.credits-group', { hasText: 'Camera Operators' });
  await expect(group.locator('.credits-name')).toHaveCount(40);
});

// Nothing about a broadcaster's graphic may be MANDATORY. The roll declared logo: 'built-in',
// which renders the wizard's checkbox ticked AND disabled - so a broadcaster who does not want a
// logo slot could not export without one. It defaults ON, because a closing roll conventionally
// ends on a mark; the point is that it can be switched off.
test('the closing logo is a default, not a requirement', async ({ page }) => {
  await page.goto('/app');
  await expect(page.locator('.wz-modal')).toBeVisible();
  await page.locator('[data-entry="template"]').click();
  await chooseType(page, 'Credits & thanks');
  await pickDesign(page, 'Classic Roll Credits');
  await page.getByRole('button', { name: 'Next →' }).click(); // Fields

  const logo = page.getByRole('checkbox').first();
  await expect(logo).toBeChecked();
  await expect(logo).toBeEnabled();
  await logo.uncheck();

  await finishIntoNewEditor(page);

  // No field, and no markup or styling for a slot the graphic does not have.
  const built = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const t = useTemplateStore.getState().template;
    return {
      // The FIELD, not an id: with the logo off the speed field takes f2, so an id is no
      // longer evidence either way about a logo.
      fields: t.fields.map((f) => `${f.field}:${f.ftype}`),
      logoField: t.fields.some((f) => f.ftype === 'filelist'),
      logoInHtml: t.html.includes('credits-logo'),
      logoInCss: t.css.includes('.credits-logo'),
      logoInJs: t.js.includes('credits-logo'),
    };
  });
  expect(built).toEqual({
    fields: ['f0:textarea', 'f1:textfield', 'f2:number'],
    logoField: false,
    logoInHtml: false,
    logoInCss: false,
    logoInJs: false,
  });

  // The roll still signs off - the hairline and the year are not the logo's dependants.
  const frame = await mountWorkingDocument(page);
  await expect(frame.locator('.credits-end .credits-year')).toBeVisible();
  await expect(frame.locator('.credits-logo-slot')).toHaveCount(0);
});

test('the Style step picks which line of a credit is the loud one', async ({ page }) => {
  await page.goto('/app');
  await expect(page.locator('.wz-modal')).toBeVisible();
  await page.locator('[data-entry="template"]').click();
  await chooseType(page, 'Credits & thanks');
  await pickDesign(page, 'Classic Roll Credits');
  await page.getByRole('button', { name: 'Next →' }).click(); // Fields
  await page.getByRole('button', { name: 'Next →' }).click(); // Style

  const emphasis = page.getByTestId('wz-style-choice-emphasis');
  await expect(emphasis).toBeVisible();
  // The design's own answer is the one highlighted before anything is touched.
  await expect(emphasis.locator('button[data-value="role"]')).toHaveClass(/active/);
  await emphasis.locator('button[data-value="name"]').click();

  await finishIntoNewEditor(page);
  const frame = await pasteCredits(page, PASTE);
  await expect(frame.locator('.credits-box')).toHaveClass(/credits-box--emph-name/);
  // The choice is real type, not just a class: the name is now the bigger of the two.
  const px = (value: string) => parseFloat(value);
  const group = frame.locator('.credits-group', { hasText: 'Camera Operators' });
  const roleSize = px(await group.locator('.credits-role').evaluate((el) => getComputedStyle(el).fontSize));
  const nameSize = px(await group.locator('.credits-name').first().evaluate((el) => getComputedStyle(el).fontSize));
  expect(nameSize).toBeGreaterThan(roleSize);
});

// FOUR CREDIT ROLLS, FOUR DIFFERENT CARDS. A roll's settled frame is its closing mark, a logo
// over a year, and the four roll designs differ almost only in how they set names, so their
// Browse cards were four pictures of the same thing. Each now declares a poster frame
// (TemplateVariant.posterAt) and the card shows it in flight, names on screen. The measure is
// the one scripts/card-pair-sweep.mjs uses for near-duplicates: RMS difference over a 96x54
// greyscale thumbnail of the card. Measured on 2026-12-08: with the poster frame switched off the
// closest pair (Classic Roll Credits and Remembrance Credits) scored 0.029; with it, 0.082.
test('the four credit roll cards show four different frames', async ({ page }) => {
  await page.goto('/app');
  await expect(page.locator('.wz-modal')).toBeVisible();
  await page.locator('[data-entry="template"]').click();
  await chooseType(page, 'Credits & thanks');
  const names = ['Classic Roll Credits', 'Column Roll Credits', 'Remembrance Credits', 'Programme Roll Credits'];
  const shots: string[] = [];
  for (const name of names) {
    await page.locator('.wz-browse-search').fill(name);
    const card = page.locator('.wz-variant', { hasText: name }).first();
    const mini = card.locator('.wz-mini');
    const frame = mini.frameLocator('iframe');
    // Settled: the rows are built, and the card has framed the graphic's reported box.
    await expect(frame.locator('#credits-track > *').first()).toBeAttached();
    await expect(mini.locator('iframe')).toHaveAttribute('style', /scale/);
    shots.push((await mini.screenshot({ animations: 'disabled' })).toString('base64'));
  }
  const distances = await page.evaluate(async (pngs) => {
    const W = 96;
    const H = 54;
    const grey = async (b64: string) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, W, H);
      const { data } = ctx.getImageData(0, 0, W, H);
      const out: number[] = [];
      for (let i = 0; i < data.length; i += 4) out.push((0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255);
      return out;
    };
    const greys = await Promise.all(pngs.map(grey));
    const pairs: { a: number; b: number; d: number }[] = [];
    for (let a = 0; a < greys.length; a += 1) {
      for (let b = a + 1; b < greys.length; b += 1) {
        let sum = 0;
        for (let i = 0; i < greys[a].length; i += 1) sum += (greys[a][i] - greys[b][i]) ** 2;
        pairs.push({ a, b, d: Math.sqrt(sum / greys[a].length) });
      }
    }
    return pairs;
  }, shots);
  for (const { a, b, d } of distances) {
    expect(d, `${names[a]} and ${names[b]} show near-identical cards (RMS ${d.toFixed(3)})`).toBeGreaterThan(0.05);
  }
});

// A SETTLED credit roll must have names on screen. Every surface that shows a graphic without
// a playback gesture - a Home card, a library thumbnail, the operator's preview before the
// first take - drives it to rest with preview/settleGraphic.ts, and "at rest" for a roll or a
// reel is not `progress(1)`: every credits design carries an ambient background drift with
// `repeat: -1`, which makes GSAP report the whole timeline's duration as its infinity sentinel.
// The two designs whose travel is ITSELF endless (the credits-loop reel, cr06 and cr08) landed
// at an arbitrary phase of that loop and settled to a COMPLETELY EMPTY frame on every one of
// those surfaces. Nothing measured it, so nothing said so.
//
// IT RUNS ON BOTH RECIPES, because there are two and they are meant to be the same one. The
// thumbnail surfaces settle through preview/settleGraphic.ts; the editor canvas has its own copy
// in preview/simulatorRuntime.ts. They diverged for a day (2026-08-26) while a counting
// infographic needed the opposite call order, and the canvas paid for it: cr06 settled at 51% of
// its viewport and cr08 at 69% where the thumbnails showed 100% of both. Measuring only one
// recipe is how that divergence lasted as long as it did.
for (const recipe of ['thumbnail', 'canvas'] as const) {
  test(`every credits design settles with its names ON SCREEN (${recipe})`, async ({ page }) => {
    test.setTimeout(120_000);
    await toApp(page);

    const covered = (await page.evaluate(`(async () => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const { postPreviewCmd } = await __noacgImport('/src/preview/previewProtocol.ts');
    const recipe = ${JSON.stringify(recipe)};
    const out = [];
    for (const variant of CATALOG['end-credits']) {
      const f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;left:-4000px;top:0;width:1920px;height:1080px;';
      document.body.appendChild(f);
      // The REAL bootstrap in both cases - composeDocument serializes settleGraphic (and, for
      // the canvas, runSimCommand) into the document, so this measures the shipped recipe
      // rather than a copy of it.
      const doc = composeDocument(variant.create({}), recipe === 'canvas'
        ? { simulate: true }
        : { settleWithData: '{}' });
      await new Promise((res) => { f.onload = res; f.srcdoc = doc; });
      await new Promise((r) => setTimeout(r, 220));
      if (recipe === 'canvas') {
        postPreviewCmd(f.contentWindow, { cmd: 'sim-settle', data: '{}' });
        await new Promise((r) => setTimeout(r, 220));
      }
      const w = f.contentWindow;
      const box = w.document.querySelector('.credits-box');
      const track = w.document.querySelector('#credits-track');
      let pct = null;
      let drawnPx = null;
      if (box && track) {
        const b = box.getBoundingClientRect(); const t = track.getBoundingClientRect();
        const overlap = Math.max(0, Math.min(b.bottom, t.bottom) - Math.max(b.top, t.top));
        pct = b.height > 0 ? Math.round((overlap / b.height) * 100) : 0;
        // AND SOMETHING IS ACTUALLY DRAWN THERE. A rect overlap cannot see a hidden row, and
        // since the roll runs its list off the frame and hides it (creditsEndBeat), a design
        // whose closing beat failed would park a full-height track of INVISIBLE rows over the
        // viewport and report 100% coverage. So measure the parts that are still painted.
        const parts = w.document.querySelectorAll('.credits-page, .credits-end');
        drawnPx = 0;
        for (const part of parts) {
          if (Number(w.getComputedStyle(part).opacity) < 0.05) continue;
          const r = part.getBoundingClientRect();
          drawnPx += Math.max(0, Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top));
        }
        drawnPx = Math.round(drawnPx);
      }
      out.push({ id: variant.id, pct, drawnPx });
      f.remove();
    }
    return out;
  })()`)) as { id: string; pct: number | null; drawnPx: number | null }[];

    expect(covered.length).toBeGreaterThan(10);
    for (const design of covered) {
      // A number, not a truthy check: 0 is exactly the failure this exists for.
      expect(design.pct, design.id).not.toBeNull();
      expect(design.pct, design.id).toBeGreaterThan(20);
      // A settled ROLL shows its closing mark rather than a frame of names, so what is asserted
      // here is that the frame is not EMPTY - the failure this whole test exists for.
      expect(design.drawnPx, `${design.id} draws nothing in its viewport`).toBeGreaterThan(20);
    }
  });
}

// THE SCROLL RUNS ALL THE WAY THROUGH, AND THE SPEED IS THE OPERATOR'S (owner walk 2026-08-28:
// "anything with scrolling graphics should have a speed setting in the control panel, and the
// scroll runs all the way through by default"). Before that walk a roll stopped with the last
// names still on screen and the closing logo held in the middle of the frame, which is not what a
// credit roll does anywhere else.
//
// Both halves are measured off the BUILT timeline rather than watched, because the travel is
// tens of seconds long: the list must reach far enough that its last row leaves the viewport,
// and the end block must arrive afterwards, alone and centred. Two designs, two axes - the crawl
// is the same change along x, and a fix that only reached the roll would pass on one of them.
for (const design of [
  { id: 'cr01', axis: 'y', name: 'roll' },
  { id: 'cr04', axis: 'x', name: 'crawl' },
]) {
  test(`the ${design.name} runs the list off the frame, then brings the mark in on its own`, async ({ page }) => {
    await toApp(page);

    const measured = (await page.evaluate(`(async () => {
      const { variantById } = await __noacgImport('/src/templates/catalog.ts');
      const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
      const axis = ${JSON.stringify(design.axis)};
      const tpl = variantById(${JSON.stringify(design.id)}).create({});
      const speedField = tpl.fields.filter((f) => f.ftype === 'number')[0];

      const f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;left:-4000px;top:0;width:1920px;height:1080px;';
      document.body.appendChild(f);
      await new Promise((res) => { f.onload = res; f.srcdoc = composeDocument(tpl, {}); });
      await new Promise((r) => setTimeout(r, 250));

      const w = f.contentWindow;
      const d = w.document;
      const box = d.querySelector('.credits-box');
      const track = d.querySelector('#credits-track');

      // Build the entrance at a given operator speed and report where its finite motion ends.
      // (The ambient background drift repeats forever, so the timeline's own duration is GSAP's
      // infinity sentinel - the same reason preview/settleGraphic.ts computes this.)
      const build = (percent) => {
        d.getElementById(speedField.field).textContent = String(percent);
        w.gsap.killTweensOf('*');
        w.rebuildCredits();
        const tl = w.buildInTimeline();
        tl.pause();
        let finite = 0;
        const kids = tl.getChildren(false);
        for (let i = 0; i < kids.length; i++) {
          const total = kids[i].totalDuration();
          if (isFinite(total) && total < 1e9) finite = Math.max(finite, kids[i].startTime() + total);
        }
        return { tl, finite };
      };

      const run = build(100);
      // QUERY THE ROWS AFTER THE BUILD, and again after anything that rebuilds them. Every
      // rebuild replaces the track's children, so a reference taken before one is detached -
      // and a detached element's computed style is EMPTY, which Number('') turns into a
      // perfectly passing 0. That is why the readers below re-query rather than close over a row.
      const pages = Array.prototype.slice.call(track.querySelectorAll('.credits-page'));
      run.tl.seek(0.001);
      // How far the LIST reaches inside the track, measured where it sits.
      const trackAt0 = track.getBoundingClientRect();
      const lastPage = pages[pages.length - 1].getBoundingClientRect();
      const listExtent = axis === 'y' ? lastPage.bottom - trackAt0.top : lastPage.right - trackAt0.left;

      // The furthest the track ever travels, sampled across the whole entrance.
      let maxTravel = 0;
      for (let i = 0; i <= 60; i++) {
        run.tl.seek((run.finite * i) / 60);
        const travelled = -w.gsap.getProperty(track, axis);
        if (travelled > maxTravel) maxTravel = travelled;
      }

      // Where the VISIBLE mark sits, from the union of the end block's own children rather than
      // from the block's rect. The rect includes the design's air around the mark (cr01 breathes
      // 60px above the hairline and 15px below it), which is exactly the offset this has to be
      // able to see - measuring the same padded box the code centres would agree with a bug.
      const markCentre = () => {
        const kids = track.querySelector('.credits-end').children;
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = 0; i < kids.length; i++) {
          const r = kids[i].getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;
          lo = Math.min(lo, axis === 'y' ? r.top : r.left);
          hi = Math.max(hi, axis === 'y' ? r.bottom : r.right);
        }
        return (lo + hi) / 2;
      };
      const offCentre = () => {
        const b = box.getBoundingClientRect();
        return Math.round(Math.abs(markCentre() - (axis === 'y' ? (b.top + b.bottom) / 2 : (b.left + b.right) / 2)));
      };
      const drawn = () => ({
        pagesGone: Array.prototype.slice.call(track.querySelectorAll('.credits-page'))
          // Bounded rather than exact: the last frame is sampled at the finite motion's end,
          // which is a float, so a fade can report 0.999997 there.
          .every((p) => Number(w.getComputedStyle(p).opacity) < 0.02),
        markOpacity: Number(w.getComputedStyle(track.querySelector('.credits-end')).opacity),
      });

      // The last frame: the list gone, the mark alone in the middle.
      run.tl.seek(run.finite);
      const atEnd = drawn();
      const out = {
        speedField: speedField.field + ':' + speedField.ftype + ':' + speedField.value,
        speedHolderHidden: w.getComputedStyle(d.getElementById(speedField.field)).display === 'none',
        listExtent: Math.round(listExtent),
        maxTravel: Math.round(maxTravel),
        pagesGoneAtEnd: atEnd.pagesGone,
        markOpacityAtEnd: atEnd.markOpacity,
        markOffCentre: offCentre(),
        // The mark is on air and the operator corrects the year. update() re-renders every row,
        // so a closing pose carried on the rows themselves would be thrown away here and the
        // tail of the credit list would come back on top of the mark.
        afterUpdate: (() => {
          w.update(JSON.stringify({ f1: 'Corrected on air' }));
          return drawn();
        })(),
        at100: Math.round(run.finite * 100) / 100,
        at200: Math.round(build(200).finite * 100) / 100,
        atNonsense: Math.round(build('fast').finite * 100) / 100,
      };
      f.remove();
      return out;
    })()`)) as {
      speedField: string; speedHolderHidden: boolean; listExtent: number; maxTravel: number;
      pagesGoneAtEnd: boolean; markOpacityAtEnd: number; markOffCentre: number;
      afterUpdate: { pagesGone: boolean; markOpacity: number };
      at100: number; at200: number; atNonsense: number;
    };

    // The speed is a real operator field, defaulted to the pace the design ships at, and its
    // value never airs - it lives in a hidden holder like every other input-only value.
    expect(measured.speedField).toBe('f3:number:100');   // both designs take a logo, so f2 is its
    expect(measured.speedHolderHidden).toBe(true);

    // All the way through: the track travels at least as far as the list itself reaches, so the
    // last row leaves the viewport rather than parking in it.
    expect(measured.maxTravel, `${design.id} travel vs list extent`).toBeGreaterThanOrEqual(measured.listExtent - 2);

    // Then the closing mark, on its own, in the middle of the viewport.
    expect(measured.pagesGoneAtEnd, `${design.id} list still drawn at the end`).toBe(true);
    expect(measured.markOpacityAtEnd, `${design.id} mark missing at the end`).toBeGreaterThan(0.98);
    expect(measured.markOffCentre, `${design.id} mark off centre`).toBeLessThanOrEqual(2);

    // And it stays that way through an update. The mark is what is on air at this point, so a
    // correction to the year must not bring the credit list back on top of it.
    expect(measured.afterUpdate.pagesGone, `${design.id} list came back on update()`).toBe(true);
    expect(measured.afterUpdate.markOpacity, `${design.id} mark lost on update()`).toBeGreaterThan(0.98);

    // Doubling the speed roughly halves the graphic (roughly, because the entrance fades either
    // side of the travel scale too), and a value the operator could not have meant falls back to
    // the design's own pace rather than to a roll that never finishes.
    expect(measured.at200).toBeGreaterThan(measured.at100 * 0.45);
    expect(measured.at200).toBeLessThan(measured.at100 * 0.6);
    expect(measured.atNonsense).toBe(measured.at100);
  });
}

// A board shrinks its whole list to the frame (fitBoardToFrame). A face that lands after the page
// settled, because the pasted list needs it (#3020), refits it too: the board ends at the scale
// it gets when its face was there from the start.
test('a board whose face lands late ends at the scale its face gives it', async ({ page }) => {
  test.setTimeout(90_000);
  await lateFaceRoute(page);
  await toApp(page);
  const long = Array.from({ length: 6 }, (_, i) => PASTE.replace('# CREW', `# CREW ${i + 1}`)).join('\n\n');
  await expectLateFaceMatches(page, 'cr05', { f0: long });
});

// A roll measures its travel at the take. A face the pasted list needs, still loading then
// (#3035), measures the rows in the fallback; when it lands the running roll measures again, so
// its list still runs all the way off the top and the mark still parks in the middle.
test('a roll taken while its face loads still runs the last name off the frame', async ({ page }) => {
  test.setTimeout(90_000);
  await lateFaceRoute(page);
  await toApp(page);
  const long = Array.from({ length: 6 }, (_, i) => PASTE.replace('# CREW', `# CREW ${i + 1}`)).join('\n\n');
  const got = await page.evaluate(async (list) => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const tpl = variantById('cr01')!.create({});
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:-4000px;top:0;border:0;width:1920px;height:1080px';
    await new Promise((r) => { frame.onload = r; frame.srcdoc = composeDocument(tpl); document.body.append(frame); });
    type Tl = { totalTime(t?: number): number; getChildren(a: boolean, b: boolean, c: boolean): Array<{ vars: Record<string, unknown>; startTime(): number; duration(): number }>; parent: { pause(): void } | null };
    const win = frame.contentWindow as unknown as Window & { update(d: string): void; play(): void; creditsMotionLive: Tl | null };
    const doc = frame.contentDocument!;
    await doc.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const style = doc.createElement('style');
    style.textContent = '@font-face{font-family:LateFace;src:url(/fonts/playfair-display.woff2);font-weight:100 900}' +
      'body,body *{font-family:LateFace,Arial,sans-serif!important}';
    doc.head.append(style);
    win.update(JSON.stringify({ f0: list }));
    win.play();
    const face = () => [...doc.fonts].find((f) => f.family === 'LateFace')!;
    const lateStatus = face().status;
    while (face().status === 'loading') {
      await new Promise((r) => { for (const t of ['loadingdone', 'loadingerror']) doc.fonts.addEventListener(t, r, { once: true }); });
    }
    await doc.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const live = win.creditsMotionLive!;
    live.parent?.pause();
    // The planned end of the travel: the end of the tween that moves the track.
    const travel = live.getChildren(false, true, false).find((t) => t.duration() > 0 && 'y' in t.vars)!;
    live.totalTime(travel.startTime() + travel.duration() - 0.001);
    const box = doc.querySelector('.credits-box')!.getBoundingClientRect();
    const rows = [...doc.querySelectorAll('.credits-page')].flatMap((p) => [...p.children]);
    const lastRow = rows[rows.length - 1].getBoundingClientRect();
    const endBlock = doc.querySelector('.credits-end')!;
    const atTravelEnd = { lastRowBottom: Math.round(lastRow.bottom - box.top), endTop: Math.round(endBlock.getBoundingClientRect().top - box.top) };
    live.totalTime(1e6);
    const end = endBlock.getBoundingClientRect();
    // The content box, as the roll centres it (cr01 breathes more above its mark than below).
    const pad = getComputedStyle(endBlock);
    const mid = (end.top + parseFloat(pad.paddingTop) + end.bottom - parseFloat(pad.paddingBottom)) / 2;
    const offCentre = Math.round(Math.abs(mid - (box.top + box.bottom) / 2));
    frame.remove();
    return { lateStatus, ...atTravelEnd, offCentre };
  }, long);
  expect(got.lateStatus, 'the face was not late, so this measures nothing').toBe('loading');
  // At the end of the travel the last name has just left the top of the frame: not still in it
  // (a travel measured in a narrower fallback stops short), and not long gone either.
  expect(got.lastRowBottom, 'last name still in frame at the end of the roll').toBeLessThanOrEqual(1);
  expect(Math.abs(got.endTop), 'the list ends away from the top of the frame').toBeLessThanOrEqual(2);
  expect(got.offCentre, 'the closing block parks off centre').toBeLessThanOrEqual(2);
});
