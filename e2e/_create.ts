import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import type { SpxTemplate } from '../src/model/types';
import type { ProjectBrand } from '../src/model/brand';

// Fast project bootstrap for specs whose subject is NOT the creation flow itself.
//
// Walking the wizard UI costs ~1.5-2 s per test and re-exercises the same clicks hundreds of
// times per run. This helper produces the EXACT template the wizard's Create button would -
// it runs the same code path in the page (buildDraftTemplate on a default draft with the
// variant picked, formatTemplate, applyTemplate with resetSampleData, the doc-kind flip, and
// the project-brand capture) - without the click walk. The wizard's own specs
// (wizard-*.spec.ts, flows.spec.ts, ux.spec.ts's direction test, ...) keep clicking through the
// real steps; that is what covers the wizard.

type Built = {
  template: SpxTemplate;
  look: { name: string; brand: ProjectBrand };
};
// The created template and its look, per spec, for this worker. Building one costs the page the
// whole catalog's modules (about 0.7 s of a fresh context's boot) and gives the same bytes every
// time (checked over all 539 variants), so the first call in a worker builds it through the
// wizard's own code and later calls hand that result to the same apply, look and flush steps.
const BUILT = new Map<string, Built>();

/** Browsers whose graphics go on air for real: a Take of our own sample name asks first there
 *  (control/sampleName.ts, #5073), so what is created in them starts with a name somebody typed. */
const NAMED = new WeakSet<BrowserContext>();
export const typeNames = (page: Page, on = true): void => void (on ? NAMED.add(page.context()) : NAMED.delete(page.context()));

export interface CreateSpec {
  /** Exact catalog variant name, e.g. 'Hairline', 'Match Strip', 'Glass Mark'. */
  name?: string;
  /** Category id ('lower-third') or wizard label ('Lower thirds') - used with `index`. */
  category?: string;
  /** Variant index within the category (the wizard's default order). Defaults to 0. */
  index?: number;
  /** The Animation step's "Reveal in steps" checkbox. */
  steps?: boolean;
  /** The Fields step's Setup checkboxes (`GraphicType.options`), e.g. `{ lock: false }`. */
  typeOptions?: Record<string, boolean>;
}

/**
 * Put a created catalog graphic in the working slot and land on HOME (`#/home`). Every surface
 * that still exists starts from there and reads the working document: a production
 * (`openProductionWithCurrent`), the export window (`openExportWindow`) and the new editor.
 */
export async function bootstrapGraphic(page: Page, spec: string | CreateSpec = 'Hairline'): Promise<void> {
  const wanted: CreateSpec = typeof spec === 'string' ? { name: spec } : spec;
  // `#/home` rather than the bare route: a first-ever visit rewrites the bare route to `#/new`
  // and opens the wizard, while an explicit Home route closes the startup wizard (App.tsx), so a
  // first visit and a mid-test re-bootstrap land on the same page. This helper never drives the
  // wizard UI.
  await page.goto('/app#/home');
  // 30 s, NOT the 7 s default. This is a COLD /app boot: Vite transforms the app's module graph
  // on first request, and `/app` then boots through app.html's watchdog with durable-store
  // hydration allowed 4 s of its own before it falls back to localStorage. Under a nine-worker
  // suite on a RAM-bound laptop the first spec through this door regularly wants more than seven
  // seconds, and it fails as "element(s) not found" - which reads like a broken shell rather
  // than a slow one. Measured 2026-09-05: the first two wave2 tests failed here on two
  // consecutive full plans and all six passed in 15 s when the file ran alone.
  await expect(page.getByTestId('home-page')).toBeVisible({ timeout: 30_000 });
  const named = NAMED.has(page.context());
  const key = JSON.stringify([wanted, named]);
  const made = await page.evaluate(async ({ s, ready, named }: { s: CreateSpec; ready: Built | null; named: boolean }) => {
    const { setDefaultBrand } = await __noacgImport('/src/model/brand.ts');
    const { createLook } = await __noacgImport('/src/model/packets.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { flushPendingProject, useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { useDocKindStore } = await __noacgImport('/src/store/docKindStore.ts');

    let built = ready;
    if (!built) {
      const { CATALOG, variantsFor } = await __noacgImport('/src/templates/catalog.ts');
      const { CATEGORIES } = await __noacgImport('/src/model/wizard.ts');
      const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
      const { formatTemplate } = await __noacgImport('/src/format/formatCode.ts');
      const cat = s.category
        ? CATEGORIES.find((c) => c.id === s.category || c.name === s.category)
        : undefined;
      const pool = cat ? variantsFor(cat.id) : Object.values(CATALOG).flat();
      // Exact name first; substring second (the specs historically matched card text with
      // hasText); no name = the category's first card, the wizard's default order.
      const variant = s.name
        ? pool.find((v) => v.name === s.name) ?? pool.find((v) => v.name.includes(s.name!))
        : pool[s.index ?? 0];
      if (!variant) throw new Error(`bootstrapGraphic: no catalog variant for ${JSON.stringify(s)}`);

      const { isSamplePerson } = await __noacgImport('/src/control/sampleName.ts');
      // The same draft the wizard holds after picking this variant card (CreationWizard's
      // onPickVariant patch on a fresh draft), then the same create path as its Create button.
      const draft = mergeDraft(initialDraft(), {
        variantId: variant.id,
        lines: variant.suggestedLines.map((l) => (named && isSamplePerson(l.sample) ? { ...l, sample: 'Maija Virta' } : { ...l })),
        zone: null,
        logoEnabled: null,
        animation: s.steps ? { presetId: null, outPresetId: null, steps: true } : { presetId: null, outPresetId: null },
        paletteId: null,
        customPalette: null,
        fontId: null,
        ...(s.typeOptions ? { typeOptions: s.typeOptions } : {}),
      });
      built = {
        template: await formatTemplate(buildDraftTemplate(variant, draft)),
        look: {
          name: `${variant.name} look`,
          brand: { styleTag: variant.styleTag, palette: variant.defaultPalette, fontId: variant.defaultFontId, customFont: null },
        },
      };
    }
    const store = useTemplateStore.getState();
    store.applyTemplate(built.template, { resetSampleData: true });
    useDocKindStore.getState().setKind('spx');
    // A NAMED brand, and the default pointer at it - the anonymous record Create used to
    // write is retired (model/brand.ts). This is what makes the wizard's footer chooser
    // appear in a spec that starts from a created project, exactly as the old toggle did.
    //
    // It is a DURABLE write where the old `saveBrand` was a synchronous localStorage one, so
    // it is committed below before this bootstrap returns: a spec that reloads soon after
    // would otherwise come back to an empty look list about one time in three, and read as
    // the chooser being broken (e2e/AGENTS.md, the durable-seed hazard).
    const made = createLook(built.look.name, built.look.brand);
    setDefaultBrand(made.id);

    // The production autosaver intentionally waits 800 ms, but this direct bootstrap can
    // reach a reload assertion sooner than a person can finish the wizard. Write that pending
    // autosave now, through the store's own flush, so returning-user tests start from a durable
    // created project. Flushing (rather than a second save beside the timer) also takes the
    // timer down: a stray autosave left pending here lands 800 ms later inside whatever the
    // spec is doing by then, and in a spec that has just made storage refuse writes it is a
    // second refused write the app rightly announces over the page (#1603).
    flushPendingProject();
    await commitDurableWrites();
    // Only a template that crosses to Node whole is kept: a Blob asset would arrive empty.
    return built.template.assets.every((a) => typeof a.data === 'string') ? built : null;
  }, { s: wanted, ready: BUILT.get(key) ?? null, named });
  if (made) BUILT.set(key, made);
  await expect(page.locator('.wz-modal')).toBeHidden();
}

/**
 * Put the working graphic into a NEW production and land on that production's page. The old
 * editor's Rehearse panel did this with "Create", "+ Add current" and "Open production page";
 * this calls the same model functions that panel called (`createShowNamedChecked`, then
 * `addGraphicToShow` with the saved library id when there is one), waits for the durable write,
 * and navigates inside the app rather than reloading, so the page keeps whatever state the spec
 * built up. Returns the production's id.
 */
export async function openProductionWithCurrent(page: Page, name: string): Promise<string> {
  const id = await page.evaluate(async (showName: string) => {
    const { createShowNamedChecked, addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { useRouter } = await __noacgImport('/src/app/router.ts');
    const { show, error: notCreated } = createShowNamedChecked(showName);
    if (notCreated) throw new Error(`openProductionWithCurrent: ${notCreated}`);
    const { template, saved } = useTemplateStore.getState();
    const { error } = addGraphicToShow(show.id, template, { graphicId: saved.graphicId });
    const failure = error ?? (await commitDurableWrites());
    if (failure) throw new Error(`openProductionWithCurrent: ${failure}`);
    useRouter.getState().navigate({ view: 'production', id: show.id });
    // ANSWER FROM A LATER TASK. The page mounts in the microtasks behind `navigate`, and V8 holds
    // an async evaluate's settled promise only weakly until it replies: a garbage collection in
    // those microtasks drops the answer ("Promise was collected"), which Playwright reports as
    // "Execution context was destroyed" with no navigation at all (rule e2e/async-whose-last-act-starts-work).
    await new Promise((resolve) => setTimeout(resolve));
    return show.id;
  }, name);
  await expect(page.getByTestId('production-page')).toBeVisible();
  return id;
}

/** Add a catalog graphic to a production through the same model call the rundown's "+ Add" makes. */
export async function addCatalogGraphic(page: Page, showId: string, name: string, into?: string): Promise<void> {
  await page.evaluate(
    async ([id, wanted, folder, named]) => {
      const { isSamplePerson } = await __noacgImport('/src/control/sampleName.ts');
      const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
      const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
      const { formatTemplate } = await __noacgImport('/src/format/formatCode.ts');
      const { addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const variant = Object.values(CATALOG).flat().find((v) => v.name === wanted);
      if (!variant) throw new Error(`no catalog variant ${wanted}`);
      const draft = mergeDraft(initialDraft(), {
        variantId: variant.id,
        lines: variant.suggestedLines.map((l) => (named && isSamplePerson(l.sample) ? { ...l, sample: 'Maija Virta' } : { ...l })),
        zone: null,
        logoEnabled: null,
        animation: { presetId: null, outPresetId: null },
        paletteId: null,
        customPalette: null,
        fontId: null,
      });
      const { error } = addGraphicToShow(id, await formatTemplate(buildDraftTemplate(variant, draft)), folder ? { into: folder } : {});
      const failure = error ?? (await commitDurableWrites());
      if (failure) throw new Error(failure);
    },
    [showId, name, into, NAMED.has(page.context())] as const,
  );
}

/**
 * Open the NEW editor on the working graphic, by its route (`/app?editor=foundation#/editor-
 * foundation`), the same place Finish's "Edit this graphic" lands. Its header carries the save
 * controls (`save-graphic`, the save dialog) that the old editor's topbar used to. The working
 * slot is durable by then (bootstrapGraphic commits it), so the load reads the created graphic.
 */
export async function openWorkingGraphicInEditor(page: Page): Promise<void> {
  await page.goto('/app?editor=foundation#/editor-foundation');
  await expect(page.getByTestId('editor-foundation')).toBeVisible({ timeout: 30_000 });
}

/**
 * From wherever a wizard walk stands, go to Finish and press "Edit this graphic": the walk's
 * graphic becomes the working document and the NEW editor opens on it. This is the road the old
 * editor's "Create project" and Finish's code-editor door used to take. It waits for whichever of
 * the two controls is on screen rather than sampling one, because Finish paints its doors a frame
 * after the step itself.
 */
export async function finishIntoNewEditor(page: Page): Promise<void> {
  const edit = page.getByTestId('wz-finish-edit-artwork');
  const skip = page.getByTestId('wz-skip-to-finish');
  await expect(edit.or(skip).first()).toBeVisible();
  if (!(await edit.isVisible())) await skip.click();
  await edit.click();
  // 20 s: the modal closes once the cold Prettier format behind the create resolves.
  await expect(page.locator('.wz-modal')).toBeHidden({ timeout: 20_000 });
  await expect(page.getByTestId('editor-foundation')).toBeVisible();
}

/**
 * Open the export window on the WORKING graphic: its template, its sample data and its saved
 * library id, which is exactly what the old editor's Export panel exported. The window renders
 * the same ExportSurface that panel did (components/ExportWindow.tsx), so the target list, the
 * validation and "Validate & download" are the ones under test. The doors that open it (Finish,
 * a Home row) have their own specs. `target` picks one by its label; without it the window keeps
 * the target it opened on.
 */
export async function openExportWindow(page: Page, target?: string): Promise<void> {
  await page.evaluate(async () => {
    const { useExportUi } = await __noacgImport('/src/components/ExportWindow.tsx');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { template, sampleData, saved } = useTemplateStore.getState();
    useExportUi.getState().openExport({ template, sampleData, graphicId: saved.graphicId });
  });
  await expect(page.getByTestId('export-window')).toBeVisible();
  if (target) await page.locator('.issue', { hasText: target }).click();
}

/** The export window's button that gives a ZIP: the OBS target gives its one page first (#5072). */
export async function zipExportButton(page: Page): Promise<Locator> {
  const withPanel = page.getByTestId('export-with-panel');
  return (await withPanel.isVisible()) ? withPanel : page.getByRole('button', { name: /Validate & download/ });
}

/**
 * Open the creation wizard from the topbar's "+ New graphic", clearing the unsaved-changes
 * guard when it interposes.
 *
 * Creating REPLACES the working document, so the SPX topbar routes that button through
 * `requestSwitch` (store/saveActions.ts) and a DIRTY project asks first - which is every
 * project a spec just created, since a wizard create marks the fresh document unsaved. A spec
 * whose subject is not the save flow discards, the same choice library.spec.ts makes for the
 * other switch route; library.spec.ts owns proving that the guard appears at all. A clean
 * project (or the video shell, which never guards) goes straight to the wizard.
 */
export async function startNewProject(page: Page): Promise<void> {
  // The DOOR (NewGraphicButton, `data-door`), never any button with that name: Home's empty
  // library carries a plain "+ New graphic" call to action as well, and a role query then fails
  // strict mode. That is how every signed-in configured spec went red on 2026-09-24, once sign-in
  // landed on Home instead of the old editor. Every surface mounts the door once; the wizard
  // mounts its own copy too, so with the wizard already open this still matches two, as the role
  // query always did.
  await page.locator('[data-door="new-graphic"]').click();
  const guard = page.getByTestId('confirm-switch');
  const wizard = page.getByTestId('creation-wizard');
  await expect(guard.or(wizard)).toBeVisible();
  if (await guard.isVisible()) await guard.getByTestId('switch-discard').click();
  await expect(wizard).toBeVisible();
}

/**
 * Press the Finish step's primary door and answer the confirmation it raises.
 *
 * The door stopped being a one-click hand-off on 2026-09-02 (owner walk): it now names the
 * production the graphic is going into
 * before leaving the wizard, because the door BESIDE it always asked something and the silent
 * one was being pressed by mistake. Every spec that only wants to BE on the production page
 * goes through here, so the ceremony is stated once - wizard-finish.spec.ts owns proving the
 * dialog itself.
 */
export async function addToProductionFromFinish(page: Page): Promise<void> {
  await page.getByTestId('wz-finish-production-go').click();
  await page.getByTestId('wz-finish-production-confirm-go').click();
}
