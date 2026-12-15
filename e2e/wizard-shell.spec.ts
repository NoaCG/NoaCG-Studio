// covers: src/components/wizard/**, !src/components/wizard/import/**
// focus

import { test, expect, type Page } from '@playwright/test';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { pickDesign } from './_browse';
import { installDoor } from './_door';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

/** One sample per animation frame: what `#root` held, and whether the wizard was in it. */
interface WizardFrame {
  root: string;
  wizard: boolean;
}
declare global {
  interface Window {
    __wzFrames?: WizardFrame[];
  }
}

// The wizard's SHELL — the header row, and the two ways out of it.
//
// Neither of these is about a step's content. The ✕ decides what "cancel" means once a mode
// has been chosen, and the step counter decides whether the header is telling the truth about
// a walk the reader has not picked yet. Both were reported by the owner against the shipped
// build, and both are invisible to every other spec here.

/** Open the wizard on its Entry step. A fresh context has no autosaved project, so /app
 *  auto-opens it. */
async function wizard(page: Page) {
  await page.goto('/app');
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  await expect(page.locator('[data-entry="template"]')).toBeVisible();
}

const counter = (page: Page) => page.getByTestId('wz-stepcount');

test('the step counter appears from the second step, counting the ACTIVE mode', async ({ page }) => {
  await wizard(page);

  // Entry has no answer to give: no mode is chosen, and the denominator is not the same
  // number for every door. "Step 1 / 6" there states a walk the reader has not picked.
  await expect(counter(page)).toHaveCount(0);

  await page.locator('[data-entry="template"]').click();
  await expect(counter(page)).toHaveText(/Step\s*2\s*\/\s*6/);
  await page.locator('.wz-variant').first().click();
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(counter(page)).toHaveText(/Step\s*3\s*\/\s*6/);

  // Create with AI is a THREE-step walk, so a hard-coded 6 would be a lie on its own screen.
  await page.locator('.wz-header .gallery-close').click();
  await expect(page.locator('[data-entry="ai"]')).toBeVisible();
  await page.locator('[data-entry="ai"]').click();
  await expect(counter(page)).toHaveText(/Step\s*2\s*\/\s*3/);
});

test('the header keeps its shape whether or not the counter is there', async ({ page }) => {
  await wizard(page);

  // THE HEADER RULE (re-design/handoff.md §6, src/components/AGENTS.md): the ✕ is a 32px
  // bordered square hard right, ALWAYS last. Removing the counter cluster must not let two
  // auto margins split the row and park the ✕ mid-header — which is exactly what happens if
  // the `margin-left: auto` handoff between counter and button is written the obvious way.
  const geometry = async () => {
    const header = (await page.locator('.wz-header').boundingBox())!;
    const close = (await page.locator('.wz-header .gallery-close').boundingBox())!;
    return { gap: header.x + header.width - (close.x + close.width), w: close.width, h: close.height };
  };

  const onEntry = await geometry();
  expect(onEntry.w).toBe(32);
  expect(onEntry.h).toBe(32);

  await page.locator('[data-entry="template"]').click();
  await expect(counter(page)).toBeVisible();
  const onBrowse = await geometry();
  expect(onBrowse.w).toBe(32);
  // Same distance from the right edge with the counter present as without it.
  expect(Math.abs(onBrowse.gap - onEntry.gap)).toBeLessThan(1);
  // And the counter sits BEFORE it, never after.
  const count = (await counter(page).boundingBox())!;
  const close = (await page.locator('.wz-header .gallery-close').boundingBox())!;
  expect(count.x + count.width).toBeLessThanOrEqual(close.x);
});

test('✕ past Entry returns to the wizard front page, keeping the project format', async ({ page }) => {
  await wizard(page);
  await page.locator('[data-entry="template"]').click();

  // Change the format, then walk in far enough to have a real draft to lose.
  await page.locator('.wz-browse-format select').first().selectOption('9:16');
  await page.locator('.wz-variant').first().click();
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(counter(page)).toHaveText(/Step\s*3\s*\/\s*6/);
  const format = await page.locator('.wz-rail-format').textContent();
  expect(format).toContain('9:16');

  await page.locator('.wz-header .gallery-close').click();

  // Back to Entry — NOT out of the wizard. Losing the whole surface to correct one wrong
  // turn is the fault this fixes.
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  await expect(page.locator('[data-entry="template"]')).toBeVisible();
  await expect(counter(page)).toHaveCount(0);
  // The mode's own choices go with the mode: the header no longer names a design.
  await expect(page.locator('.wz-title-doc')).toHaveCount(0);

  // The FORMAT survives, because it is a property of the thing being made rather than of the
  // route taken to make it. Re-entering any mode finds it still set.
  await page.locator('[data-entry="template"]').click();
  await expect(page.locator('.wz-rail-format')).toHaveText(format!);
  // The design choice did not survive with it.
  await expect(page.getByRole('button', { name: 'Next →' })).toBeDisabled();
});

test('Escape goes exactly where the ✕ goes', async ({ page }) => {
  await wizard(page);
  await page.locator('[data-entry="template"]').click();
  await page.locator('.wz-variant').first().click();
  await expect(counter(page)).toBeVisible();

  // Two ways out of one surface that disagreed about where "out" is was the fault: a reader
  // who learns the ✕ rewinds and then loses the draft to the key beside it has been told two
  // different things by the same wizard.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  await expect(page.locator('[data-entry="template"]')).toBeVisible();
  await expect(counter(page)).toHaveCount(0);

  // And from the front page it leaves, exactly as the ✕ does there.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('creation-wizard')).toHaveCount(0);
  await expect(page.getByTestId('home-page')).toBeVisible();
});

test('✕ on the Entry step still leaves the wizard', async ({ page }) => {
  await wizard(page);
  await page.locator('.wz-header .gallery-close').click();
  // Nowhere left to rewind to, so it closes exactly as it always did.
  await expect(page.getByTestId('creation-wizard')).toHaveCount(0);
  await expect(page.getByTestId('home-page')).toBeVisible();
});

test('Home is one press from any step, and the logo is the front page', async ({ page }) => {
  await wizard(page);
  await page.locator('[data-entry="template"]').click();
  await page.locator('.wz-variant').first().click();
  await expect(counter(page)).toBeVisible();

  // TWO DOORS, TWO DESTINATIONS. The logo means the site's front page, as it does on the
  // editor's topbar and as a logo does everywhere else — before this there was no way back
  // to the public page from inside the studio at all. Home keeps its own button, because ✕
  // only rewinds to the wizard's front page and a reader mid-walk still needs their work.
  await expect(page.locator('.wz-header .brand-home')).toHaveAttribute('href', '/');

  await page.getByTestId('wz-home').click();
  await expect(page.getByTestId('home-page')).toBeVisible();
  await expect(page.getByTestId('creation-wizard')).toHaveCount(0);
});

test('the wizard shell answers a hover in amber, exactly as the entry cards do', async ({ page }) => {
  await wizard(page);

  // The owner's report: the cards inside the wizard light up and the chrome framing them
  // stays grey, so the controls on the product's primary door read as less alive than its
  // contents. No literal colour is written down here — the brand token is resolved at run
  // time and the CARDS are asserted against it first, so this stays a test of "the shell
  // answers like the cards" and survives a repaint of the palette.
  const border = (sel: string) =>
    page.evaluate((s) => getComputedStyle(document.querySelector(s)!).borderColor, sel);

  // The border COLOUR the amber token resolves to, read off a throwaway element - the border
  // is transitioned, so reading a real control the instant it is hovered catches it mid-fade.
  const amber = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.borderColor = 'var(--accent)';
    document.body.append(probe);
    const value = getComputedStyle(probe).borderColor;
    probe.remove();
    return value;
  });

  // The reference: this is the answer the cards already gave, stated here so the assertions
  // below are pinned to the CARDS' behaviour and not merely to a token.
  await page.hover('.wz-entry-card');
  await expect.poll(() => border('.wz-entry-card')).toBe(amber);

  for (const sel of ['.wz-header .brand-home', '.wz-header .gallery-close', '.wz-header .wz-home']) {
    await page.hover(sel);
    await expect.poll(() => border(sel), { message: `${sel} should answer like an entry card` }).toBe(amber);
  }

  // The rail's steps are shell too, and they only exist once a mode is chosen.
  await page.locator('[data-entry="template"]').click();
  await expect(page.locator('.wz-dot').first()).toBeVisible();
  await page.hover('.wz-dot:not(:disabled)');
  await expect.poll(() => border('.wz-dot:not(:disabled)')).toBe(amber);
});

test('the wizard header and the Home topbar are the same bar, to the pixel', async ({ page }) => {
  // The wizard is FULL-SCREEN and opens OVER the Home page it was launched from - `.wz-modal`
  // covers the viewport and Home stays mounted underneath - so the brand lockup is not
  // re-drawn on a new page, it is REPLACED in its own corner. Any difference in where it lands
  // is a lurch on the one press an audience watches. Measured before this was fixed:
  // the bar 53px against 69px, the logo at (20,14) against (32,22), all of it header padding.
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/app');
  await expect(page.getByTestId('creation-wizard')).toBeVisible();

  /** Whichever bar this surface wears, and where it puts the brand mark and the two doors
   *  beside it (owner, 2026-09-28: logo, Home and + New graphic in the same positions).
   *  Read once the page's FONTS have landed. Every face is `font-display: swap`, so until one
   *  loads its text is laid out in the fallback face, and the lockup and the doors are a pixel or
   *  two narrower or wider. The faces load lazily, the first time a text needs them, so on a busy
   *  machine one bar was read in the fallback and the other in the real face, and the spec failed
   *  on a difference between font states rather than between bars (CI run 37058565218: Home at
   *  127 against 126; locally, the door 105 against 107 wide). The layout read first is what
   *  starts any load the current viewport needs, so `fonts.ready` cannot resolve ahead of it. */
  const bar = () =>
    page.evaluate(async () => {
      document.body.getBoundingClientRect();
      await document.fonts.ready;
      const el = document.querySelector('.wz-header') ?? document.querySelector('.topbar')!;
      const logo = el.querySelector('.brand-home svg')!.getBoundingClientRect();
      const box = (sel: string) => {
        const r = el.querySelector(sel)!.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height].map(Math.round);
      };
      return {
        height: Math.round(el.getBoundingClientRect().height),
        logoX: Math.round(logo.x),
        logoY: Math.round(logo.y),
        home: box('[data-testid="wz-home"], [data-testid="home-door"]'),
        newGraphic: box('[data-testid="wz-new-graphic"], [data-testid="home-new-project"]'),
      };
    });

  const inWizard = await bar();
  // Read while the wizard is still on screen - `.wz-wizard` is gone the moment Home is pressed,
  // and a null here would make the dialog comparison at the end pass against nothing.
  const wizardPad = await page.evaluate(
    () => getComputedStyle(document.querySelector('.wz-wizard .wz-header')!).padding,
  );
  expect(wizardPad).toBeTruthy();

  await page.getByTestId('wz-home').click();
  await expect(page.getByTestId('home-page')).toBeVisible();
  const onHome = await bar();

  // Not "close enough": both bars carry the same 32px content row and the same `.shell-nav`
  // (BrandLogo, Home, + New graphic) with its own spacing, so identical padding is identical
  // geometry - whichever of the two doors is the current page. A delta here is the lurch.
  expect(inWizard).toEqual(onHome);
  // And it holds across the topbar's width ladder, which steps the bar's own gap down.
  for (const width of [1100, 1600]) {
    await page.setViewportSize({ width, height: 768 });
    const homeAt = await bar();
    await page.getByTestId('home-new-project').click();
    await expect(page.getByTestId('creation-wizard')).toBeVisible();
    expect(await bar(), `the two bars at ${width}px`).toEqual(homeAt);
    await page.getByTestId('wz-home').click();
    await expect(page.getByTestId('home-page')).toBeVisible();
  }

  // And the wizard's header is the one that moved. The ten-odd DIALOGS that borrow `.wz-header`
  // keep the roomier dialog padding, which is what the `.wz-wizard` scope on the rule protects -
  // without it, a later "simplify" that drops the scope passes the check above and silently
  // reshapes Settings, Save and Export too. Asserted as a DIFFERENCE rather than against a
  // literal `18px 28px`: dropping the scope makes the two equal, which is the defect, while
  // a deliberate re-spacing of dialogs is somebody's decision and not this test's business.
  await page.getByTestId('home-settings').click();
  const dialogPad = await page.evaluate(
    () => getComputedStyle(document.querySelector('.settings-modal .wz-header')!).padding,
  );
  expect(dialogPad).not.toBe(wizardPad);
});

test('the page you stand on is marked current and is not a button, on the wizard and on Home', async ({ page }) => {
  // Owner, 2026-09-28: Wizard and Home share one top bar, and the CURRENT page is shown as
  // current rather than as a clickable button. On Entry + New graphic used to be a button whose
  // press did nothing; on Home, Home was a dim crumb that looked like neither.
  await wizard(page);
  const current = (scope: string) =>
    page.evaluate((sel) => {
      const bar = document.querySelector(sel)!;
      return [...bar.querySelectorAll('.shell-nav [aria-current="page"]')].map((el) => ({
        tag: el.tagName.toLowerCase(),
        text: el.textContent!.trim(),
        cursor: getComputedStyle(el).cursor,
      }));
    }, scope);

  // THE WIZARD'S FRONT PAGE: + New graphic is current, Home is a real door.
  await expect.poll(() => current('.wz-header')).toEqual([{ tag: 'span', text: '+ New graphic', cursor: 'default' }]);
  await expect(page.locator('.wz-header').getByRole('button', { name: '+ New graphic' })).toHaveCount(0);
  await expect(page.getByTestId('wz-home')).toHaveJSProperty('tagName', 'BUTTON');
  // Nothing is chosen on Entry, and the current door already says "New graphic": no crumb.
  await expect(page.locator('.wz-header .wz-title')).toHaveCount(0);

  // MID-WALK the front page is another page, so + New graphic is a door again (the guarded
  // start-over, e2e/project.spec.ts) and the crumb continues from it with the chosen mode.
  await page.locator('[data-entry="template"]').click();
  await expect(counter(page)).toBeVisible();
  await expect.poll(() => current('.wz-header')).toEqual([]);
  await expect(page.getByTestId('wz-new-graphic')).toHaveJSProperty('tagName', 'BUTTON');
  await expect(page.locator('.wz-header .wz-title-step')).toHaveText('Start from a template');
  await page.locator('.wz-header .gallery-close').click();

  // HOME'S DASHBOARD: Home is current, + New graphic is the door.
  await page.getByTestId('wz-home').click();
  await expect(page.getByTestId('home-page')).toBeVisible();
  await expect.poll(() => current('.home-page .topbar')).toEqual([{ tag: 'span', text: 'Home', cursor: 'default' }]);
  await expect(page.getByTestId('home-new-project')).toHaveJSProperty('tagName', 'BUTTON');

  // A HOME SECTION is its own page: the rail marks it current, and Home in the bar is the way
  // back to the dashboard (the rail has no entry for it).
  await page.getByTestId('home-nav-graphics').click();
  await expect(page.getByTestId('home-nav-graphics')).toHaveAttribute('aria-current', 'page');
  await expect.poll(() => current('.home-page .topbar')).toEqual([]);
  await page.getByTestId('home-door').click();
  await expect.poll(() => current('.home-page .topbar')).toEqual([{ tag: 'span', text: 'Home', cursor: 'default' }]);
  await expect(page.getByTestId('home-nav-graphics')).not.toHaveAttribute('aria-current', 'page');
});

test('a cold entry from the landing page paints nothing under the wizard', async ({ page }) => {
  // THE DEFECT, on every single entry into the app from the landing page: `#/new` rendered the
  // HOME dashboard under the full-screen wizard, and the wizard could not be in the frame that
  // painted — a store write made from an effect is scheduled, not flushed — so Home appeared
  // for a frame and was covered. It only reproduces for a RETURNING user (an autosaved project
  // is what leaves the wizard closed at first render), so the spec makes one first.
  await page.goto('/app');
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { saveProject } = await __noacgImport('/src/model/project.ts');
    const s = useTemplateStore.getState();
    saveProject(s.template, s.baseline, { graphicId: null, dirty: false });
  });
  await settleDurableWrites(page);

  // Sample every painted frame of the next document, from before the app boots.
  await page.addInitScript(() => {
    const frames: WizardFrame[] = [];
    window.__wzFrames = frames;
    const sample = () => {
      frames.push({
        root: [...(document.getElementById('root')?.children ?? [])]
          .map((el) => el.className || el.tagName)
          .join(' | '),
        wizard: !!document.querySelector('[data-testid="creation-wizard"]'),
      });
      if (performance.now() < 15000) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });

  await page.goto('/');
  await page.getByRole('link', { name: /Start creating/i }).first().click();
  await expect(page.getByTestId('creation-wizard')).toBeVisible();

  // There is no Home to preserve on a boot that LANDED here, so none is mounted at all.
  await expect(page.locator('.home-page')).toHaveCount(0);

  // And the wizard is in the FIRST frame the app paints - not the second.
  const frames = await page.evaluate(() => window.__wzFrames ?? []);
  const firstPaint = frames.findIndex((f) => f.root !== '');
  const firstWizard = frames.findIndex((f) => f.wizard);
  expect(firstPaint, 'the app never painted').toBeGreaterThanOrEqual(0);
  expect(
    firstWizard - firstPaint,
    `frames painted before the wizard existed: ${JSON.stringify(frames.slice(firstPaint, firstWizard + 1))}`,
  ).toBe(0);
});

test('every step is its own history entry, and step 0 still leaves', async ({ page }) => {
  // THE DEFECT: the whole wizard was ONE history entry, so browser Back from step four of six
  // left for the landing page and threw the walk away — on the product's primary door.
  await wizard(page);
  await expect(page).toHaveURL(/#\/new$/);

  await page.locator('[data-entry="template"]').click();
  await expect(page).toHaveURL(/#\/new\/step\/browse$/);
  await page.locator('.wz-variant').first().click();
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page).toHaveURL(/#\/new\/step\/fields$/);
  await expect(counter(page)).toHaveText(/Step\s*3\s*\/\s*6/);

  // Back walks the walk, one step per press — never a dead press. (The live preview used to
  // add a history entry of its own on every rebuild; WizardPreview mounts a fresh frame per
  // document now precisely so these presses stay one-to-one.)
  await page.goBack();
  await expect(page).toHaveURL(/#\/new\/step\/browse$/);
  await expect(counter(page)).toHaveText(/Step\s*2\s*\/\s*6/);

  await page.goBack();
  await expect(page).toHaveURL(/#\/new$/);
  await expect(page.locator('[data-entry="template"]')).toBeVisible();
  await expect(counter(page)).toHaveCount(0);

  // Forward is the same walk in the other direction.
  await page.goForward();
  await expect(page).toHaveURL(/#\/new\/step\/browse$/);
  await expect(counter(page)).toHaveText(/Step\s*2\s*\/\s*6/);
});

test('a step URL is NAMED, so it survives a reload and an extra step cannot shift it', async ({ page }) => {
  // Named, never numbered: import mode carries an extra step, so index 3 is Fields on one walk
  // and Style on another. A reload has to land on the step the URL says.
  await page.goto('/app#/new/step/style');
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  await expect(counter(page)).toHaveText(/Step\s*4\s*\/\s*6/);

  // A name this walk does not have degrades to the front page rather than to whatever step
  // happens to sit at some index.
  await page.goto('/app#/new/step/not-a-step');
  await expect(page.locator('[data-entry="template"]')).toBeVisible();
  await expect(counter(page)).toHaveCount(0);
});

test('a cold open on a step URL never paints Entry first', async ({ page }) => {
  // The open seeds its step from the route. Seeded after paint, Entry showed for a frame before
  // the named step, which reads as a glitch on a newcomer's first screen (issue #782).
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const w = window as unknown as { __entryPainted: boolean };
    w.__entryPainted = false;
    const look = () => {
      if (document.querySelector('[data-entry="template"]')) w.__entryPainted = true;
      if (!document.querySelector('[data-testid="wz-stepcount"]')) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.goto('/app#/new/step/style');
  await expect(counter(page)).toHaveText(/Step\s*4\s*\/\s*6/);
  expect(await page.evaluate(() => (window as unknown as { __entryPainted: boolean }).__entryPainted)).toBe(false);
});

// ── WHAT THE SHELL DOES TODAY, PINNED BEFORE IT IS TAKEN APART ──────────────────────────────
// docs/work-specs/wizard-structure/spec.md section 5.3: the walk's lifecycle and the deep link
// move into their own modules in later phases, and each journey below is today's behaviour, so
// a move that changes it fails here first. Asserted only on what a reader sees or the store holds.

test('a reload on any step URL of the template walk lands on that step', async ({ page }) => {
  // A cold open resolves the name against the template walk, the only walk a fresh open is on.
  const steps = [['browse', 2], ['fields', 3], ['style', 4], ['animation', 5], ['finish', 6]] as const;
  for (const [slug, n] of steps) {
    await page.goto(`/app#/new/step/${slug}`);
    await page.reload();
    await expect(counter(page), slug).toHaveText(new RegExp(`Step\\s*${n}\\s*/\\s*6`));
    await expect(page).toHaveURL(new RegExp(`#/new/step/${slug}$`));
  }
});

/** The live preview's document once its newest build has loaded. */
async function previewDoc(page: Page): Promise<string> {
  const stage = page.locator('.wz-stage');
  await expect(stage).toHaveAttribute('data-doc-rev', /\d/, { timeout: 20_000 });
  await expect(stage).not.toHaveAttribute('data-doc-pending', '1', { timeout: 20_000 });
  return page.locator('.wz-side iframe').evaluate((el) => (el as HTMLIFrameElement).srcdoc);
}

test('a deep link starts the walk exactly where the Browse pick of the same design does', async ({ page }) => {
  // `wizard/resolve-deep-linked-through-hit-apply`: one pick, two doors. What the preview builds
  // and what Fields offers are the draft, read from the outside.
  await page.goto('/app#/new/lt01');
  await expect(page.locator('.wz-dot.active')).toHaveText(/Fields/);
  // Fields loads with its own chunk after the rail moves, so its rows are waited for, not read
  // at once (a cold run read none: CI run 38496838758).
  await expect(page.locator('.wz-line-row input').first()).toBeVisible();
  const linked = { doc: await previewDoc(page), fields: await page.locator('.wz-line-row input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)) };

  await page.getByTestId('wz-home').click();
  await page.locator('[data-door="new-graphic"]').click();
  await page.locator('[data-entry="template"]').click();
  await pickDesign(page, 'Hairline');
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page.locator('.wz-dot.active')).toHaveText(/Fields/);
  await expect(page.locator('.wz-line-row input').first()).toBeVisible();
  const picked = { doc: await previewDoc(page), fields: await page.locator('.wz-line-row input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)) };

  expect(linked.fields.length).toBeGreaterThan(0);
  expect(picked).toEqual(linked);
});

test('opened for a production that names a brand, the chooser has that brand chosen', async ({ page }) => {
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible({ timeout: 30_000 });
  await awaitDurableReady(page);
  const ids = await page.evaluate(async () => {
    const { createLook } = await __noacgImport('/src/model/packets.ts');
    const { createShowNamedChecked, setShowBrand } = await __noacgImport('/src/model/shows.ts');
    const { PALETTES } = await __noacgImport('/src/model/wizard.ts');
    const brand = (name: string, palette: (typeof PALETTES)[number]) =>
      createLook(name, { styleTag: 'minimal', palette, fontId: null, customFont: null });
    brand('Other Brand', PALETTES[1]);
    const chosen = brand('Studio Blue', PALETTES[2]);
    const { show } = createShowNamedChecked('Brand Show');
    setShowBrand(show.id, chosen.id);
    return { brand: chosen.id, show: show.id };
  });
  await settleDurableWrites(page);
  await page.evaluate((id) => {
    window.location.hash = `#/production/${id}`;
  }, ids.show);
  await page.getByTestId('production-new-graphic').click();
  await page.locator('[data-entry="template"]').click();
  await expect(page.getByTestId('wz-brand')).toHaveValue(ids.brand);
});

test('a design picked again on Browse asks the steps question again', async ({ page }) => {
  // S2 (spec section 1.3): the steps answer belongs to the design, as on the images walk's
  // Template step, so a re-pick starts from the new design's own default.
  await wizard(page);
  await page.locator('[data-entry="template"]').click();
  const steps = page.locator('.dlg-check', { hasText: 'Reveal in steps' }).locator('input[type="checkbox"]');
  await pickDesign(page, 'Clean Steps');
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Next →' }).click();
  await expect(steps).toBeChecked();
  await steps.uncheck();

  await page.locator('.wz-dot', { hasText: 'Browse' }).click();
  await pickDesign(page, 'Glass Checklist');
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Next →' }).click();
  await expect(steps).toBeChecked();
});

/** The accent the live preview's document is drawn in. */
async function previewAccent(page: Page): Promise<string | null> {
  return /--accent:\s*([^;]+);/.exec(await previewDoc(page))?.[1]?.trim().toLowerCase() ?? null;
}

test('a deep link builds in the brand in force, and a fresh open takes none from the walk before', async ({ page }) => {
  // S3 (spec section 1.3): the deep link is the Browse pick of the same design, brand included.
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible({ timeout: 30_000 });
  await awaitDurableReady(page);
  const ids = await page.evaluate(async () => {
    const { createLook } = await __noacgImport('/src/model/packets.ts');
    const { createShowNamedChecked, setShowBrand } = await __noacgImport('/src/model/shows.ts');
    const { PALETTES } = await __noacgImport('/src/model/wizard.ts');
    const palette = PALETTES.find((p) => p.id === 'signal')!;
    const look = createLook('Signal Brand', { styleTag: 'minimal', palette, fontId: null, customFont: null });
    const { show } = createShowNamedChecked('Brand Show');
    setShowBrand(show.id, look.id);
    return { brand: look.id, show: show.id, accent: palette.accent.toLowerCase() };
  });
  await settleDurableWrites(page);
  await page.evaluate((id) => {
    window.location.hash = `#/production/${id}`;
  }, ids.show);
  await page.getByTestId('production-new-graphic').click();
  await page.locator('[data-entry="template"]').click();
  await expect(page.getByTestId('wz-brand')).toHaveValue(ids.brand);

  // A deep link over the production's brand: the chooser and the preview both carry it.
  await page.evaluate(() => {
    window.location.hash = '#/new/lt01';
  });
  await expect(page.locator('.wz-dot.active')).toHaveText(/Fields/);
  await expect(page.getByTestId('wz-brand')).toHaveValue(ids.brand);
  expect(await previewAccent(page)).toBe(ids.accent);

  // A deep link that opens the wizard fresh lands in the same commit as that open: it takes the
  // brand the open chose (None here), never the one the closed walk still holds.
  await page.getByTestId('wz-home').click();
  await expect(page.getByTestId('home-page')).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = '#/new/lt01';
  });
  await expect(page.locator('.wz-dot.active')).toHaveText(/Fields/);
  await expect(page.getByTestId('wz-brand')).toHaveValue('');
  const fresh = await previewAccent(page);
  expect(fresh).toMatch(/^#[0-9a-f]{6}$/);
  expect(fresh).not.toBe(ids.accent);
});

test('a cold open on a step only another walk has lands on Entry', async ({ context }) => {
  // Decided in S1c (spec section 4): a reload keeps no walk's material, so a cold open resolves
  // the step name against the template walk alone, and a name only another walk has (the import,
  // design, file, AI, video and kit walks) degrades to the front page.
  for (const slug of ['images', 'template', 'design', 'prepare', 'text', 'template-file', 'create', 'video', 'kit']) {
    // A cold open owns a fresh page. Repeatedly navigating one renderer through this large
    // dev-module graph exhausted Chromium's resources before App.tsx could load (#1524).
    const page = await context.newPage();
    await page.goto(`/app#/new/step/${slug}`);
    await expect(page.locator('[data-entry="template"]'), slug).toBeVisible();
    await expect(counter(page), slug).toHaveCount(0);
    // On failure the fixture keeps the page for its screenshot, then closes the context.
    await page.close();
  }
});
