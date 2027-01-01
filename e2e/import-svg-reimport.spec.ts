// covers: src/templates/importedDesign/reimport.ts, src/blocks/svgIdentity.ts
// covers: src/components/wizard/import/draft.ts, src/components/wizard/import/keepPlace.ts, src/assets/embeddedMedia.ts
// covers: src/components/wizard/shell/walkState.ts, src/components/wizard/steps/FinishStep.tsx, src/components/wizard/CreationWizard.tsx
//
// REIMPORT KEEPS THE WORK (docs/work-specs/jev-svg-import/spec.md, row 27, AC-15). Changed artwork
// imported over a saved graphic keeps every verified-match layer's field id, the keys and labels
// made after the earlier import, and an identity the editor minted on a keyed artwork layer. A
// removed or look-alike layer is never guessed: it is named, and the earlier graphic is kept.

import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SCORE_SVG, dropSvg, intoProduction } from './_svg-import';
import { addToProductionFromFinish, startNewProject } from './_create';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { acted, arm, install } from './_saveMatrix';

/** Version one: a plate, a name and a role. */
const V1 = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="240" viewBox="0 0 1280 240" font-family="sans-serif" fill="#fff">
  <rect x="0" y="0" width="1280" height="240" fill="#122036"/>
  <g id="Plate"><rect x="40" y="60" width="760" height="140" fill="#243b5a" rx="12"/></g>
  <text x="70" y="118" font-size="36" id="name">Guest name</text>
  <text x="70" y="166" font-size="22" id="role">Guest role</text>
</svg>`;

/** Version two: a new plate colour, new words, and a BADGE drawn before the name, so the build
 *  numbers it first and every earlier id would move by one. */
const V2 = V1.replace('#243b5a', '#7a1f2b')
  .replace('Guest name', 'Presenter')
  .replace('<text x="70" y="118"', '<text x="900" y="40" font-size="20" id="badge">LIVE</text>\n  <text x="70" y="118"');

/** Version three: the role layer deleted. */
const V3 = V1.replace(/\s*<text[^>]*id="role">Guest role<\/text>/, '');

/** Version two with the role layer deleted: the badge is built under the name's earlier id, and the
 *  name under the role's. */
const V2_NO_ROLE = V2.replace(/\s*<text[^>]*id="role">Guest role<\/text>/, '');

/** Version four: the role drawn twice, exactly alike. */
const V4 = V1.replace('</svg>', '  <text x="70" y="166" font-size="22" id="role">Guest role</text>\n</svg>');

/** Build each artwork as the wizard does, save-shaped: the first with a key on the role and an
 *  edited label, then reimport the second over it. */
async function reimport(page: Page, first: string, second: string) {
  return page.evaluate(async ([a, b]) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const A = await __noacgImport('/src/blocks/animData.ts');
    const variant = variantsFor('imported-design').find((v) => v.id === 'svg01')!;
    const build = (markup: string) => {
      const patch = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
      return buildDraftTemplate(variant, mergeDraft(initialDraft(), { ...patch, name: 'Guest' }));
    };
    const baseline = build(a);
    const role = baseline.fields.find((f) => f.title === 'role')!.field;
    // The work made after the import: two Position X keys on the role, and the role relabelled.
    const data = A.parseAnimData(baseline.js)!;
    data.steps[0].layers[`#${role}`] = { ...data.steps[0].layers[`#${role}`], x: [{ time: 0, value: -40 }, { time: 0.5, value: 0, ease: 'power2.out' }] };
    // ...and the first entrance track the import made, deleted.
    const name = Object.keys(data.steps[0].layers).find((sel) => Object.keys(data.steps[0].layers[sel]).length > 0) ?? '';
    const deleted = name ? Object.keys(data.steps[0].layers[name])[0] : null;
    if (deleted) delete data.steps[0].layers[name][deleted];
    const fields = baseline.fields.map((f) => (f.field === role ? { ...f, title: 'Job title' } : f));
    const prior = { ...baseline, js: A.spliceAnimData(baseline.js, data)!, fields };
    let built = build(b);
    // The new build's own motion on its first field (the badge in version two), which must follow
    // that field through any id rename.
    const first = built.fields[0];
    const builtData = A.parseAnimData(built.js)!;
    builtData.steps[0].layers[`#${first.field}`] = { ...builtData.steps[0].layers[`#${first.field}`], scale: [{ time: 0, value: 0.5 }, { time: 0.3, value: 1 }] };
    built = { ...built, js: A.spliceAnimData(built.js, builtData)! };
    const out = D.svgReimported({ template: prior, baseline }, built)!;
    const doc = new DOMParser().parseFromString(out.template.html, 'text/html');
    const textOf = (id: string) => doc.getElementById(id)?.textContent ?? null;
    const outData = A.parseAnimData(out.template.js)!;
    return {
      priorIds: Object.fromEntries(baseline.fields.map((f) => [f.title, f.field])),
      builtIds: Object.fromEntries(built.fields.map((f) => [f.title, f.field])),
      ids: Object.fromEntries(out.template.fields.map((f) => [f.field, f.title])),
      texts: Object.fromEntries(out.template.fields.map((f) => [f.field, textOf(f.field)])),
      roleKeys: outData.steps[0].layers[`#${role}`]?.x ?? null,
      firstScale: outData.steps[0].layers[`#${out.template.fields.find((f) => f.title === first.title)?.field}`]?.scale ?? null,
      deleted,
      deletedBack: deleted ? Object.keys(outData.steps[0].layers[name] ?? {}).includes(deleted) : null,
      definition: out.template.html.includes('"title": "Job title"'),
      unresolved: out.unresolved,
      role,
    };
  }, [first, second]);
}

test('changed artwork keeps every matched id, its keys and its label; an added layer takes a fresh id', async ({ page }) => {
  await page.goto('/app');
  const r = await reimport(page, V1, V2);
  // The fresh build numbers the badge first, so its name and role ids moved...
  expect(r.priorIds).toEqual({ name: 'f0', role: 'f1' });
  expect(r.builtIds).toEqual({ badge: 'f0', name: 'f1', role: 'f2' });
  // ...and the reimport gives them back, with the badge on an id the earlier graphic never used.
  expect(r.ids).toEqual({ f0: 'name', f1: 'Job title', f2: 'badge' });
  expect(r.texts).toEqual({ f0: 'Presenter', f1: 'Guest role', f2: 'LIVE' });
  expect(r.roleKeys).toEqual([{ time: 0, value: -40 }, { time: 0.5, value: 0, ease: 'power2.out' }]);
  // The new build's motion on the badge follows the badge through the id cycle (f0 -> f2).
  expect(r.firstScale).toEqual([{ time: 0, value: 0.5 }, { time: 0.3, value: 1 }]);
  // A track deleted after the import does not come back from the new build.
  expect(r.deleted, 'the import makes an entrance track').not.toBeNull();
  expect(r.deletedBack).toBe(false);
  expect(r.definition).toBe(true);
  expect(r.unresolved).toEqual([]);
});

// WHAT THE READER SET ON A LINE COMES ACROSS WITH IT (review of 2026-11-20). "Stays on one line"
// and an alignment set on the earlier walk ride the matched field, even where the new build moves
// that field's id and said nothing about the line itself; a line the new walk set keeps its own.
test('changed artwork keeps a matched line\'s wrap and alignment answers', async ({ page }) => {
  await page.goto('/app');
  const r = await page.evaluate(async ([a, b]) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const variant = variantsFor('imported-design').find((v) => v.id === 'svg01')!;
    const build = (markup: string, said: boolean) => {
      const patch = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
      const fields = said
        ? patch.svgFields!.map((f: { title: string }) =>
            f.title === 'name' ? { ...f, oneLine: true } : f.title === 'role' ? { ...f, align: { h: 'end', v: 'bottom' } } : f)
        : patch.svgFields;
      return buildDraftTemplate(variant, mergeDraft(initialDraft(), { ...patch, svgFields: fields, name: 'Guest' }));
    };
    const prior = build(a, true);
    const built = build(b, false);
    const out = D.svgReimported({ template: prior, baseline: prior }, built)!;
    const table = /var NOACG_LAYOUT = \{[\s\S]*?\n\};/.exec(out.template.js)?.[0] ?? '';
    return { table, ids: Object.fromEntries(out.template.fields.map((f) => [f.title, f.field])), unresolved: out.unresolved, builtTable: /var NOACG_LAYOUT/.test(built.js) };
  }, [V1, V2]);
  expect(r.builtTable, 'the new walk said nothing about any line').toBe(false);
  expect(r.ids.name).toBe('f0');
  expect(r.table).toContain("{ el: 'f0', wrap: false }");
  expect(r.table).toContain(`{ el: '${r.ids.role}', h: 'end', v: 'bottom' }`);
  expect(r.unresolved).toEqual([]);
});

test('a removed layer and look-alike layers are named, never guessed', async ({ page }) => {
  await page.goto('/app');
  const removed = await reimport(page, V1, V3);
  expect(removed.unresolved).toEqual([
    { kind: 'removed', label: 'Job title' },
  ]);
  // Its keys are not written onto the gone id, where a later layer could pick them up.
  expect(removed.roleKeys).toBeNull();
  const twins = await reimport(page, V1, V4);
  expect(twins.unresolved.map((u) => u.kind)).toContain('ambiguous');
});

test('a key on an edited artwork layer follows that layer; a changed layer leaves it named', async ({ page }) => {
  await page.goto('/app');
  const r = await page.evaluate(async ([a, b]) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const A = await __noacgImport('/src/blocks/animData.ts');
    const { commitSvgIdentity } = await __noacgImport('/src/blocks/svgIdentity.ts');
    const { getTemplateParts } = await __noacgImport('/src/model/structure.ts');
    const variant = variantsFor('imported-design').find((v) => v.id === 'svg01')!;
    const build = (markup: string) => {
      const patch = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
      return buildDraftTemplate(variant, mergeDraft(initialDraft(), { ...patch, name: 'Guest' }));
    };
    const baseline = build(a);
    // The editor mints an identity for each unnamed rectangle it keys: the backdrop, and the plate
    // inside the Plate group.
    const rects = getTemplateParts(baseline.html, baseline.fields, true).filter((p) => p.selector.startsWith('body:nth-of-type(') && />rect:nth-of-type\(\d+\)$/.test(p.selector));
    let prior = baseline;
    const ids: string[] = [];
    for (const part of rects) {
      const done = commitSvgIdentity(prior, part.selector);
      prior = done.template;
      ids.push(done.selector);
    }
    const data = A.parseAnimData(prior.js)!;
    for (const id of ids) data.steps[0].layers[id] = { opacity: [{ time: 0, value: 0 }, { time: 0.4, value: 1 }] };
    prior = { ...prior, js: A.spliceAnimData(prior.js, data)! };
    const out = D.svgReimported({ template: prior, baseline }, build(b))!;
    const doc = new DOMParser().parseFromString(out.template.html, 'text/html');
    return {
      ids,
      fills: ids.map((id) => doc.querySelector(id)?.getAttribute('fill') ?? null),
      keyed: ids.map((id) => !!A.parseAnimData(out.template.js)!.steps[0].layers[id]),
      unresolved: out.unresolved,
    };
  }, [V1, V2]);
  expect(r.ids).toEqual(['#artwork-1', '#artwork-2']);
  // The backdrop is drawn the same in both versions and takes its identity and key across; the
  // plate's colour changed, so its key is named rather than moved onto a guess, and not written
  // where nothing holds it (the earlier graphic keeps it).
  expect(r.fills).toEqual(['#122036', null]);
  expect(r.keyed).toEqual([true, false]);
  expect(r.unresolved).toEqual([{ kind: 'key', label: 'Plate' }]);
});

test('an edited identity on one of two look-alike layers is not moved onto the survivor', async ({ page }) => {
  await page.goto('/app');
  // Two identical marks in two unnamed groups; version two drops the second.
  const marks = (both: boolean) => V1.replace('</svg>', `  <g transform="translate(900 20)"><rect width="40" height="40" fill="#fff"/></g>\n${both ? '  <g transform="translate(960 20)"><rect width="40" height="40" fill="#fff"/></g>\n' : ''}</svg>`);
  const r = await page.evaluate(async ([a, b]) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const A = await __noacgImport('/src/blocks/animData.ts');
    const { commitSvgIdentity } = await __noacgImport('/src/blocks/svgIdentity.ts');
    const { getTemplateParts } = await __noacgImport('/src/model/structure.ts');
    const variant = variantsFor('imported-design').find((v) => v.id === 'svg01')!;
    const build = (markup: string) => {
      const patch = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
      return buildDraftTemplate(variant, mergeDraft(initialDraft(), { ...patch, name: 'Guest' }));
    };
    const baseline = build(a);
    // Key the SECOND mark, the one version two removes.
    const second = getTemplateParts(baseline.html, baseline.fields, true).filter((p) => /g:nth-of-type\(\d+\)>rect:nth-of-type\(1\)$/.test(p.selector)).pop()!;
    const done = commitSvgIdentity(baseline, second.selector);
    const data = A.parseAnimData(done.template.js)!;
    data.steps[0].layers[done.selector] = { opacity: [{ time: 0, value: 0 }, { time: 0.4, value: 1 }] };
    const prior = { ...done.template, js: A.spliceAnimData(done.template.js, data)! };
    const out = D.svgReimported({ template: prior, baseline }, build(b))!;
    return {
      moved: new DOMParser().parseFromString(out.template.html, 'text/html').querySelector(done.selector) !== null,
      unresolved: out.unresolved.map((u) => u.kind),
    };
  }, [marks(true), marks(false)]);
  expect(r.moved).toBe(false);
  expect(r.unresolved).toContain('key');
});

// A save by an agent stores the large pictures of a graphic as files (assets/embeddedMedia.ts).
test('a picture that was saved as a file is still the same layer; a changed or doubled one is named', async ({ page }) => {
  await page.goto('/app');
  const r = await page.evaluate(async (v1) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { liftEmbeddedMediaToKeep } = await __noacgImport('/src/assets/embeddedMedia.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const A = await __noacgImport('/src/blocks/animData.ts');
    const { commitSvgIdentity } = await __noacgImport('/src/blocks/svgIdentity.ts');
    const { getTemplateParts } = await __noacgImport('/src/model/structure.ts');
    const variant = variantsFor('imported-design').find((v) => v.id === 'svg01')!;
    const build = (markup: string) => {
      const patch = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
      return buildDraftTemplate(variant, mergeDraft(initialDraft(), { ...patch, name: 'Guest' }));
    };
    const picture = (fill: string) => `data:image/png;base64,${fill.repeat(800_000)}`;
    const photo = (fill: string) => `<image id="f:Photo" x="900" y="60" width="140" height="140" href="${picture(fill)}"/>`;
    const mark = `<g transform="translate(1100 20)"><image width="90" height="90" href="${picture('B')}"/></g>`;
    const art = (...more: string[]) => v1.replace('</svg>', `${more.join('')}</svg>`);
    const badge = '<text x="900" y="40" font-size="20" id="badge">LIVE</text>';

    const baseline = build(art(photo('A'), mark));
    const part = getTemplateParts(baseline.html, baseline.fields, true).filter((p) => />g:nth-of-type\(\d+\)>image:nth-of-type\(1\)$/.test(p.selector)).pop()!;
    const done = commitSvgIdentity(baseline, part.selector);
    const photoField = baseline.fields.find((f) => f.title === 'Photo')!.field;
    const data = A.parseAnimData(done.template.js)!;
    const keys = { opacity: [{ time: 0, value: 0 }, { time: 0.4, value: 1 }] };
    data.steps[0].layers[done.selector] = keys;
    data.steps[0].layers[`#${photoField}`] = keys;
    const edited = { ...done.template, js: A.spliceAnimData(done.template.js, data)!, fields: done.template.fields.map((f) => (f.field === photoField ? { ...f, title: 'Portrait' } : f)) };
    const prior = liftEmbeddedMediaToKeep(edited);
    const over = (markup: string) => {
      const answer = (template: typeof prior) => {
        const out = D.svgReimported({ template, baseline }, build(markup))!;
        const layers = A.parseAnimData(out.template.js)!.steps[0].layers;
        return {
          photo: out.template.fields.find((f) => f.field === photoField)?.title ?? null,
          keys: JSON.stringify(layers[`#${photoField}`]?.opacity) === JSON.stringify(keys.opacity),
          mark: JSON.stringify(layers[done.selector]?.opacity) === JSON.stringify(keys.opacity)
            && new DOMParser().parseFromString(out.template.html, 'text/html').querySelector(done.selector)?.localName === 'image',
          unresolved: out.unresolved.map((u) => `${u.kind}: ${u.label}`),
        };
      };
      return { saved: answer(prior), inline: answer(edited) };
    };
    // A picture swapped in the editor before the save is another picture than the artwork's.
    const swapped = { ...baseline, html: baseline.html.replace(picture('A'), 'images/own.png'), assets: [{ path: 'images/own.png', data: picture('D') }] };
    return {
      files: prior.assets.map((a) => a.path),
      added: over(art(badge, photo('A'), mark)),
      changed: over(art(photo('C'), mark)),
      doubled: over(art(photo('A'), photo('A'), mark)),
      swapped: D.svgReimported({ template: swapped, baseline }, build(art(photo('A'), mark)))!.unresolved.map((u) => `${u.kind}: ${u.label}`),
    };
  }, V1);
  expect(r.files.length, 'the save took both pictures out').toBe(2);
  expect(r.added.saved).toEqual({ photo: 'Portrait', keys: true, mark: true, unresolved: [] });
  expect(r.changed.saved.unresolved).toEqual(['removed: Portrait']);
  expect(r.doubled.saved.unresolved).toEqual(['ambiguous: Portrait']);
  expect(r.swapped).toEqual(['removed: Photo']);
  // The answer never depends on where the picture is kept.
  for (const one of [r.added, r.changed, r.doubled]) expect(one.saved).toEqual(one.inline);
});

test('an earlier id another node of the new artwork holds is not given back', async ({ page }) => {
  await page.goto('/app');
  // Version two drops the name, so the role builds as f0 and would take back f1, but a
  // designer's rectangle in version two is already called f1.
  const b = V3.replace(/\s*<text[^>]*id="name">Guest name<\/text>/, '').replace('</svg>', '  <rect id="f1" x="1200" y="10" width="20" height="20" fill="#fff"/>\n</svg>');
  // The role as it was, and restyled, when only its name still says which layer it is (#5434).
  for (const [size, kind] of [[22, 'ambiguous'], [23, 'removed']] as const) {
    const r = await page.evaluate(async ([first, second]) => {
      const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
      const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
      const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
      const D = await __noacgImport('/src/components/wizard/import/draft.ts');
      const variant = variantsFor('imported-design').find((v) => v.id === 'svg01')!;
      const build = (markup: string) => {
        const patch = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
        return buildDraftTemplate(variant, mergeDraft(initialDraft(), { ...patch, name: 'Guest' }));
      };
      const prior = build(first);
      const out = D.svgReimported({ template: prior, baseline: prior }, build(second))!;
      const doc = new DOMParser().parseFromString(out.template.html, 'text/html');
      return { prior: prior.fields.map((f) => `${f.field} ${f.title}`), unresolved: out.unresolved, f1Nodes: doc.querySelectorAll('[id="f1"]').length };
    }, [V1, b.replace(/\s*<text[^>]*id="role">Guest role<\/text>/, '').replace('</svg>', '  <text x="70" y="166" font-size="' + size + '" id="role">Guest role</text>\n</svg>')]);
    expect(r.prior).toEqual(['f0 name', 'f1 role']);
    expect(r.unresolved).toEqual([{ kind: 'removed', label: 'name' }, { kind, label: 'role' }]);
    expect(r.f1Nodes).toBeLessThanOrEqual(1);
  }
});

test('an edited identity a designer node of the new artwork happens to wear is not trusted', async ({ page }) => {
  await page.goto('/app');
  const r = await page.evaluate(async ([a, b]) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const A = await __noacgImport('/src/blocks/animData.ts');
    const { commitSvgIdentity } = await __noacgImport('/src/blocks/svgIdentity.ts');
    const { getTemplateParts } = await __noacgImport('/src/model/structure.ts');
    const variant = variantsFor('imported-design').find((v) => v.id === 'svg01')!;
    const build = (markup: string) => {
      const patch = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
      return buildDraftTemplate(variant, mergeDraft(initialDraft(), { ...patch, name: 'Guest' }));
    };
    const baseline = build(a);
    // Key the backdrop through an identity the editor mints (artwork-1).
    const backdrop = getTemplateParts(baseline.html, baseline.fields, true).find((p) => /^body.*>svg:nth-of-type\(1\)>rect:nth-of-type\(1\)$/.test(p.selector))!;
    const done = commitSvgIdentity(baseline, backdrop.selector);
    const data = A.parseAnimData(done.template.js)!;
    data.steps[0].layers[done.selector] = { opacity: [{ time: 0, value: 0 }, { time: 0.4, value: 1 }] };
    const prior = { ...done.template, js: A.spliceAnimData(done.template.js, data)! };
    const out = D.svgReimported({ template: prior, baseline }, build(b))!;
    const doc = new DOMParser().parseFromString(out.template.html, 'text/html');
    return {
      selector: done.selector,
      wearer: doc.querySelector(done.selector)?.getAttribute('fill') ?? null,
      keyed: !!A.parseAnimData(out.template.js)!.steps[0].layers[done.selector],
      unresolved: out.unresolved.map((u) => u.kind),
    };
  }, [V1, V1.replace('#122036', '#334455').replace('</svg>', '  <circle id="artwork-1" cx="1250" cy="20" r="8" fill="#ff0000"/>\n</svg>')]);
  expect(r.selector).toBe('#artwork-1');
  // The new artwork's own node keeps its id, but the backdrop's keys are not handed to it.
  expect(r.wearer).toBe('#ff0000');
  expect(r.keyed).toBe(false);
  expect(r.unresolved).toContain('key');
});

test('a removed field never lands on its unbound look-alike', async ({ page }) => {
  await page.goto('/app');
  // Two identical captions in two unnamed groups; only the first is a field. Version two deletes
  // the first, and its walk binds the survivor.
  const caption = (x: number) => `  <g transform="translate(${x} 0)"><text x="70" y="220" font-size="18">Caption</text></g>\n`;
  const a = V1.replace('</svg>', caption(0) + caption(600) + '</svg>');
  const b = V1.replace('</svg>', caption(600) + '</svg>');
  const r = await page.evaluate(async ([first, second]) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const variant = variantsFor('imported-design').find((v) => v.id === 'svg01')!;
    const build = (markup: string, unbindLastCaption: boolean) => {
      const patch = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
      const captions = patch.svgFields.filter((f) => f.sample === 'Caption');
      const off = unbindLastCaption ? captions[captions.length - 1].candidateId : null;
      const svgFields = patch.svgFields.map((f) => (f.candidateId === off ? { ...f, on: false } : f));
      return buildDraftTemplate(variant, mergeDraft(initialDraft(), { ...patch, svgFields, name: 'Guest' }));
    };
    const prior = build(first, true);
    const out = D.svgReimported({ template: prior, baseline: prior }, build(second, false))!;
    const captionId = prior.fields.find((f) => f.value === 'Caption' || f.title.toLowerCase().includes('caption'))?.field ?? null;
    return { prior: prior.fields.map((f) => f.field), captionId, unresolved: out.unresolved.map((u) => u.kind), ids: out.template.fields.map((f) => f.field) };
  }, [a, b]);
  // The caption field's id is not handed to the other caption; the earlier graphic is kept.
  expect(r.unresolved).toContain('ambiguous');
  expect(r.ids).not.toContain(r.captionId);
});

test('a behaviour keeps its fields and its actions; dropping it in the walk is the walk\'s choice', async ({ page }) => {
  await page.goto('/app');
  const r = await page.evaluate(async (markup) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const A = await __noacgImport('/src/blocks/animData.ts');
    const { allOperatorEvents } = await __noacgImport('/src/blocks/animMachine.ts');
    const variant = variantsFor('imported-design').find((v) => v.id === 'svg01')!;
    const build = (svg: string, plain = false) => {
      const patch = D.svgDraftFromImport(importSvgMarkup(svg), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
      return buildDraftTemplate(variant, mergeDraft(initialDraft(), { ...patch, ...(plain ? { svgBehaviour: null } : {}), name: 'Board' }));
    };
    const events = (js: string) => { const m = A.parseAnimData(js)?.machine; return m ? allOperatorEvents(m).sort() : []; };
    const first = build(markup);
    // The same board with a new background colour.
    const again = D.svgReimported({ template: first, baseline: first }, build(markup.replace(/<svg([^>]*)>/, '<svg$1><rect width="10" height="10" fill="#010203"/>')))!;
    const plain = D.svgReimported({ template: first, baseline: first }, build(markup, true))!;
    return {
      recipe: first.js.includes('NOACG_BEHAVIOUR'),
      fields: first.fields.map((f) => `${f.field} ${f.title}`),
      againFields: again.template.fields.map((f) => `${f.field} ${f.title}`),
      events: events(first.js),
      againEvents: events(again.template.js),
      againUnresolved: again.unresolved,
      againSilenced: again.silenced,
      plainKinds: [...new Set(plain.unresolved.map((u) => u.kind))],
      plainSilenced: plain.silenced,
      firstLabels: (await __noacgImport('/src/control/controlModel.ts')).eventButtons(first.js).map((b) => b.label),
    };
  }, readFileSync(SCORE_SVG, 'utf8'));
  expect(r.recipe).toBe(true);
  expect(r.againUnresolved).toEqual([]);
  expect(r.againFields).toEqual(r.fields);
  // Every action keeps its identity: the same operator events, by name.
  expect(r.events.length).toBeGreaterThan(0);
  expect(r.againEvents).toEqual(r.events);
  // Which actions the new build answers is the walk's current behaviour: dropping the recipe
  // lists nothing (the score fields are the artwork's own and stay matched), but Finish names the
  // actions the earlier graphic answered and this one does not, by their control labels (#1987
  // point 4). Mutation: `silenced: []` in svgReimported fails the first expectation.
  expect(r.plainKinds).toEqual([]);
  expect(r.plainSilenced.length).toBeGreaterThan(0);
  expect(r.firstLabels).toEqual(expect.arrayContaining(r.plainSilenced));
  expect(r.againSilenced).toEqual([]);
});

test('an id is held whichever quote wrote it, and a pattern character is read as itself (#1987 points 5, 6)', async ({ page }) => {
  await page.goto('/app');
  const r = await page.evaluate(async () => {
    const { idHeld } = await __noacgImport('/src/templates/importedDesign/reimport.ts');
    const html = `<svg><text id="f1">a</text><rect id='f2'/><g data-id="f3"/><circle id="f(4"/></svg>`;
    return ['f1', 'f2', 'f3', 'f(4', 'f4', 'f.'].map((id) => { try { return idHeld(html, id); } catch { return 'threw'; } });
  });
  // Mutation: the unescaped pattern of before throws on `f(4`; the double-quote-only check misses f2.
  expect(r).toEqual([true, true, false, true, false, false]);
});

test('a node of the new artwork still wearing the minted identity on the same layer keeps its keys (#1987 point 7)', async ({ page }) => {
  await page.goto('/app');
  const backdrop = '<rect x="0" y="0" width="1280" height="240" fill="#122036"/>';
  // Version two was exported from the saved graphic, so the backdrop still wears artwork-1.
  const v2 = V1.replace(backdrop, backdrop.replace('<rect ', '<rect id="artwork-1" ')).replace('Guest role', 'Producer');
  const r = await page.evaluate(async ([a, b]) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const A = await __noacgImport('/src/blocks/animData.ts');
    const { commitSvgIdentity } = await __noacgImport('/src/blocks/svgIdentity.ts');
    const { getTemplateParts } = await __noacgImport('/src/model/structure.ts');
    const variant = variantsFor('imported-design').find((v) => v.id === 'svg01')!;
    const build = (markup: string) => {
      const patch = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
      return buildDraftTemplate(variant, mergeDraft(initialDraft(), { ...patch, name: 'Guest' }));
    };
    const baseline = build(a);
    const part = getTemplateParts(baseline.html, baseline.fields, true).find((p) => /^body.*>svg:nth-of-type\(1\)>rect:nth-of-type\(1\)$/.test(p.selector))!;
    const done = commitSvgIdentity(baseline, part.selector);
    const data = A.parseAnimData(done.template.js)!;
    data.steps[0].layers[done.selector] = { opacity: [{ time: 0, value: 0 }, { time: 0.4, value: 1 }] };
    const prior = { ...done.template, js: A.spliceAnimData(done.template.js, data)! };
    const built = build(b);
    const out = D.svgReimported({ template: prior, baseline }, built)!;
    const doc = new DOMParser().parseFromString(out.template.html, 'text/html');
    return {
      selector: done.selector,
      worn: new DOMParser().parseFromString(built.html, 'text/html').querySelector(done.selector)?.getAttribute('fill') ?? null,
      fill: doc.querySelector(done.selector)?.getAttribute('fill') ?? null,
      keys: A.parseAnimData(out.template.js)!.steps[0].layers[done.selector]?.opacity ?? null,
      unresolved: out.unresolved,
    };
  }, [V1, v2]);
  expect(r.selector).toBe('#artwork-1');
  expect(r.worn, 'the new build keeps the designer-exported identity on the backdrop').toBe('#122036');
  // Mutation: deleting `if (found && verified && twins[0] === found) continue` lists the key.
  expect(r.unresolved).toEqual([]);
  expect(r.fill).toBe('#122036');
  expect(r.keys).toEqual([{ time: 0, value: 0 }, { time: 0.4, value: 1 }]);
});

test('a state-machine edit made after the import is not compared: the documented limit (#1987 point 3)', async ({ page }) => {
  await page.goto('/app');
  // No surface edits the machine today (blocks/machineEdit has no UI caller). This pins what a
  // reimport does with such an edit, so the surface that adds one finds it and compares it
  // (templates/importedDesign/reimport.ts `carryKeys`).
  const r = await page.evaluate(async (markup) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const A = await __noacgImport('/src/blocks/animData.ts');
    const variant = variantsFor('imported-design').find((v) => v.id === 'svg01')!;
    const patch = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
    const first = buildDraftTemplate(variant, mergeDraft(initialDraft(), { ...patch, name: 'Board' }));
    const data = A.parseAnimData(first.js)!;
    const state = data.machine!.groups[0].states[0];
    state.name = 'Renamed after the import';
    const prior = { ...first, js: A.spliceAnimData(first.js, data)! };
    const out = D.svgReimported({ template: prior, baseline: first }, first)!;
    return { unresolved: out.unresolved, name: A.parseAnimData(out.template.js)!.machine!.groups[0].states.find((s) => s.id === state.id)?.name ?? null };
  }, readFileSync(SCORE_SVG, 'utf8'));
  expect(r.unresolved).toEqual([]);
  expect(r.name).not.toBe('Renamed after the import');
});

// ── THE SAME NAME (#5434) ────────────────────────────────────────────────────────────────────
// A restyled or moved text has no exact key, and is known by the name its designer gave it. Each
// row is one pair of drawings; `kept` maps an earlier field to the words its layer now draws.

/** A drawing of text layers, each `[id, words, x, y, fill, group]`; the group `plate` makes it
 *  the rectangle under one. */
type Line = [id: string | null, words: string, x: number, y: number, fill?: string, group?: string];
const drawing = (lines: Line[]) => `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="400" viewBox="0 0 1280 400" font-family="sans-serif">
  <rect x="0" y="0" width="1280" height="400" fill="#122036"/>
${lines.map(([id, words, x, y, fill = '#ffffff', group]) => {
    if (group === 'plate') return `  <rect id="${id}" x="${x}" y="${y}" width="300" height="40" fill="#333"/>`;
    const text = `<text${id ? ` id="${id}"` : ''} x="${x}" y="${y}" font-size="30" fill="${fill}">${words}</text>`;
    return group ? `  <g id="${group}"><rect x="${x}" y="${y}" width="9" height="9" fill="#333"/>${text}</g>` : `  ${text}`;
  }).join('\n')}
</svg>`;

interface Work {
  /** Field names typed on the Fields step, by layer label: of the first import, of the second. */
  relabel?: Record<string, string>;
  relabelAgain?: Record<string, string>;
  /** A label changed after the import, by title. */
  later?: Record<string, string>;
  /** A rule the editor writes for a field, by title. */
  colour?: string;
  /** An attribute changed on a field's own node, by title. */
  attribute?: string;
  noBaseline?: boolean;
  /** Saved before the import kept the designer's names. */
  noNames?: boolean;
  /** A layer switched off with the editor's eye after the first import. */
  hide?: string;
  /** Layers left as drawing in both imports. */
  off?: string[];
}

async function sameName(page: Page, first: Line[] | string, second: Line[] | string, work: Work = {}) {
  return page.evaluate(async ([a, b, w]) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const variant = variantsFor('imported-design').find((v) => v.id === 'svg01')!;
    const build = (markup: string, names: Record<string, string> = {}) => {
      const patch = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
      const svgFields = patch.svgFields.map((f) => ({ ...f, title: names[f.title] ?? f.title, on: f.on && !(w.off ?? []).includes(f.title) }));
      return buildDraftTemplate(variant, mergeDraft(initialDraft(), { ...patch, svgFields, svgBehaviour: null, name: 'Guest' }));
    };
    const first = build(a, w.relabel);
    const baseline = w.noNames ? { ...first, html: first.html.replace(/\s+data-noacg-names="[^"]*"/, '') } : first;
    if (w.noNames && baseline.html === first.html) throw new Error('no kept names to take out');
    const idOf = (title: string) => baseline.fields.find((f) => f.title === title)!.field;
    let prior = { ...baseline, fields: baseline.fields.map((f) => ({ ...f, title: w.later?.[f.title] ?? f.title })) };
    if (w.colour) prior = { ...prior, css: `${prior.css}\n#${idOf(w.colour)} {\n  fill: #ff0000;\n}\n` };
    if (w.attribute) prior = { ...prior, html: prior.html.replace(`id="${idOf(w.attribute)}"`, `id="${idOf(w.attribute)}" letter-spacing="3"`) };
    if (w.hide) {
      const { editArtworkMetadata } = await __noacgImport('/src/blocks/artworkEdits.ts');
      prior = editArtworkMetadata(prior, `#${idOf(w.hide)}`, { hidden: true });
    }
    const out = D.svgReimported({ template: prior, ...(w.noBaseline ? {} : { baseline }) }, build(b, w.relabelAgain))!;
    const doc = new DOMParser().parseFromString(out.template.html, 'text/html');
    const now = new Set(out.template.fields.map((f) => f.field));
    return {
      kept: Object.fromEntries(baseline.fields.filter((f) => now.has(f.field)).map((f) => [f.title, doc.getElementById(f.field)?.textContent ?? null])),
      unresolved: out.unresolved.map((u) => `${u.kind} ${u.label}`),
    };
  }, [typeof first === 'string' ? first : drawing(first), typeof second === 'string' ? second : drawing(second), work] as const);
}

const GUEST: Line[] = [['Name', 'Anna Example', 70, 100], ['Role', 'Chair, Tampere', 70, 150]];

test('a restyled or moved text keeps its field by the name its designer gave it (#5434)', async ({ page }) => {
  await page.goto('/app');
  const all = { kept: { Name: 'Anna Example', Role: 'Chair, Tampere' }, unresolved: [] };
  const restyles: Record<string, Line[]> = {
    colour: [GUEST[0], ['Role', 'Chair, Tampere', 70, 150, '#ffcc00']],
    moved: [GUEST[0], ['Role', 'Chair, Tampere', 73, 153]],
    'both, and the other one too': [['Name', 'Anna Example', 60, 90, '#ffcc00'], ['Role', 'Chair, Tampere', 73, 153, '#00ccff']],
  };
  for (const [what, second] of Object.entries(restyles)) expect(await sameName(page, GUEST, second), what).toEqual(all);
  // A new layer in front takes the first number of the build; new words are only the sample.
  expect(await sameName(page, GUEST, [['Badge', 'LIVE', 900, 40], ['Name', 'Ben Sample', 60, 90], ['Role', 'Host', 70, 150, '#ffcc00']]))
    .toEqual({ kept: { Name: 'Ben Sample', Role: 'Host' }, unresolved: [] });
  // Names with the designer's own numbers, in their own groups, and a label changed afterwards.
  const teams: Line[] = [['Score 1', '0', 70, 100, undefined, 'Home'], ['Score 2', '3', 300, 100, undefined, 'Away']];
  const restyled = teams.map(([id, words, x, y, , group]) => [id, words, x, y, '#ffcc00', group] as Line);
  expect(await sameName(page, teams, restyled, { later: { 'Score 1': 'Score 2' } }))
    .toEqual({ kept: { 'Score 1': '0', 'Score 2': '3' }, unresolved: [] });
  // Names typed on the Fields step are labels: the layers are still told by the designer's names.
  expect(await sameName(page, GUEST, restyles['both, and the other one too'], { relabel: { Name: 'Role', Role: 'Town' } }))
    .toEqual({ kept: { Role: 'Anna Example', Town: 'Chair, Tampere' }, unresolved: [] });
  // An unchanged drawing matches whatever the labels say.
  expect(await sameName(page, GUEST, GUEST, { relabel: { Name: 'Role', Role: 'Town' } }))
    .toEqual({ kept: { Role: 'Anna Example', Town: 'Chair, Tampere' }, unresolved: [] });
});

test('a name that is no evidence, or speaks against the place, never moves one field\'s words to another layer (#5434)', async ({ page }) => {
  await page.goto('/app');
  const none = (...labels: string[]) => ({ kept: {}, unresolved: labels });
  const yellow = (lines: Line[]) => lines.map(([id, words, x, y, , group]) => [id, words, x, y, '#ffcc00', group] as Line);
  // Two lines that traded places in one style.
  expect(await sameName(page, GUEST, [['Name', 'Anna Example', 70, 150], ['Role', 'Chair, Tampere', 70, 100]]), 'traded places')
    .toEqual(none('ambiguous Name', 'ambiguous Role'));
  // Only one of the two has a name that says anything ("Title" draws its own name).
  const half: Line[] = [['Title', 'Title', 70, 100], ['Host', 'Anna Example', 70, 150]];
  expect(await sameName(page, half, [['Title', 'Title', 70, 150], ['Host', 'Anna Example', 70, 100]]), 'traded, one name')
    .toEqual(none('ambiguous Title', 'ambiguous Host'));
  // Rows moved by one row: a new one on top, and the top one gone.
  const rows: Line[] = [['Row A', 'Anna', 70, 100], ['Row B', 'Ben', 70, 150], ['Row C', 'Carl', 70, 200]];
  const pushed = await sameName(page, rows, [['Row N', 'Nina', 70, 100], ['Row A', 'Anna', 70, 150], ['Row B', 'Ben', 70, 200], ['Row C', 'Carl', 70, 250]]);
  expect(pushed.kept, 'pushed down').toEqual({});
  expect(pushed.unresolved).toHaveLength(3);
  const pulled = await sameName(page, rows, [['Row B', 'Ben', 70, 100], ['Row C', 'Carl', 70, 150]]);
  expect(pulled.kept, 'moved up').toEqual({});
  expect(pulled.unresolved).toHaveLength(3);
  // Repeated names, also with one of the two left as drawing.
  const twice: Line[] = [['Score', '1', 70, 100, undefined, 'Home'], ['Score', '2', 300, 100, undefined, 'Away']];
  expect(await sameName(page, twice, yellow(twice)), 'repeated').toEqual(none('removed Score', 'removed Score 2'));
  expect(await sameName(page, twice, yellow(twice), { off: ['Score'] }), 'repeated, one off').toEqual(none('removed Score 2'));
  // One of two same-named rows dropped: the survivor may be the other team's.
  expect(await sameName(page, [twice[0]], yellow([twice[1]])), 'another group').toEqual(none('removed Score'));
  // No name at all, and a name that is only the layer's own words.
  const plain: Line[] = [[null, 'Anna', 70, 100], [null, 'Ben', 70, 150]];
  expect(await sameName(page, plain, [[null, 'Ben', 75, 105, '#ffcc00'], [null, 'Anna', 75, 155, '#ffcc00']]), 'unnamed, words traded')
    .toEqual(none('removed Anna', 'removed Ben'));
  expect(await sameName(page, [['Host', 'Host', 70, 100]], [['Host', 'Anna', 90, 150, '#ffcc00']]), 'own words').toEqual(none('removed Host'));
  // The new drawing would drop what somebody changed on the layer after its import.
  const role = yellow([GUEST[1]]);
  expect(await sameName(page, GUEST, [GUEST[0], ...role], { colour: 'Role' }), 'colour from the editor')
    .toEqual({ kept: { Name: 'Anna Example' }, unresolved: ['removed Role'] });
  expect(await sameName(page, GUEST, [GUEST[0], ...role], { attribute: 'Role' }), 'changed node')
    .toEqual({ kept: { Name: 'Anna Example' }, unresolved: ['removed Role'] });
  expect(await sameName(page, GUEST, [GUEST[0], ...role], { hide: 'Role' }), 'hidden in the editor')
    .toEqual({ kept: { Name: 'Anna Example' }, unresolved: ['removed Role'] });
  // Names the file numbered itself say where a row stands: a new row above renumbers them all.
  const counted: Line[] = [['Name', 'Anna', 70, 100], ['Name 2', 'Ben', 70, 150]];
  expect(await sameName(page, counted, [['Name', 'Nina', 70, 90], ['Name 2', 'Anna', 70, 130], ['Name 3', 'Ben', 70, 170]]), 'renumbered')
    .toEqual(none('removed Name', 'removed Name 2'));
  expect(await sameName(page, counted, [['Name', 'Nina', 70, 50], ['Name 2', 'Anna', 70, 100], ['Name 3', 'Ben', 70, 150]]), 'renumbered, in place')
    .toEqual({ kept: { Name: 'Anna', 'Name 2': 'Ben' }, unresolved: [] });
  // The same count through a row's group, and through the plate under a text.
  expect(await sameName(page, [['Host 2', 'Anna', 70, 100, undefined, 'Host']], [['Host 2', 'Nina', 70, 90, undefined, 'Host'], ['Host 4', 'Anna', 70, 130, undefined, 'Host 3']]), 'counted with its group')
    .toEqual(none('removed Host 2'));
  expect(await sameName(page, [['Host', 'Anna', 70, 100, undefined, 'Host 2']], [['Host', 'Nina', 70, 90, undefined, 'Host 2'], ['Host 3', 'Anna', 70, 130, undefined, 'Host 4']]), 'its group counted')
    .toEqual(none('removed Host'));
  const plate = (name: string, line: Line): Line[] => [[name, '', line[2], line[3], undefined, 'plate'], line];
  expect(await sameName(page, plate('Name', ['Name 2', 'Anna', 70, 100]), [...plate('Name', ['Name 2', 'Nina', 70, 90]), ...plate('Name 3', ['Name 4', 'Anna', 70, 130])]), 'counted with its plate')
    .toEqual(none('removed Name 2'));
  // A hidden twin with the same name, and the two change places.
  const twins = (shown: Line, hidden: Line) => drawing([shown, hidden]).replace(/<text(?=[^>]*>OFF )/, '<text display="none"');
  expect(await sameName(page, twins(['Guest', 'Anna', 70, 100], ['Guest', 'OFF Ben', 70, 150]), twins(['Guest', 'Ben', 75, 155], ['Guest', 'OFF Anna', 70, 100])), 'a hidden twin')
    .toEqual(none('removed Guest'));
  // The same on curved texts, where the path inside the text carries the name.
  const curve = (words: string, y: number, rest: string, fill: string) => `<text font-size="30" fill="${fill}"${rest}><textPath href="#arc" data-name="Guest" startOffset="${y}">${words}</textPath></text>`;
  const arcs = (...texts: string[]) => `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="400" viewBox="0 0 1280 400" font-family="sans-serif"><defs><path id="arc" d="M50 300 Q600 50 1200 300"/></defs>${texts.join('')}</svg>`;
  expect((await sameName(page, arcs(curve('Anna', 10, '', '#ffffff'), curve('Ben', 300, ' display="none"', '#ffffff')), arcs(curve('Anna', 10, ' display="none"', '#ffcc00'), curve('Ben', 300, '', '#ffcc00')))).kept, 'a hidden curved twin').toEqual({});
  expect(await sameName(page, [['Live 2', 'Live', 70, 100]], [['Live 2', 'Anna', 90, 150]]), 'own words, numbered').toEqual(none('removed Live 2'));
  // A name of the group around it: another text may sit there next time.
  const strap = await sameName(page, [[null, 'Anna', 70, 100, undefined, 'Strap']], [[null, 'LIVE', 400, 60, undefined, 'Strap'], ['Title', 'Anna', 75, 105, undefined, 'Strap']]);
  expect(strap.kept, 'name of the group').toEqual({});
  expect(strap.unresolved).toHaveLength(1);
  // A name with a bar in it cannot be kept in the list.
  expect(await sameName(page, [['Name | Role', 'Anna', 70, 100]], [['Name | Role', 'Anna', 75, 105]]), 'a bar').toEqual(none('removed Name | Role'));
  // A graphic saved before the names were kept: the restyled text is listed, the other one matches.
  expect(await sameName(page, GUEST, [GUEST[0], ...role], { noNames: true }), 'saved before the names')
    .toEqual({ kept: { Name: 'Anna Example' }, unresolved: ['removed Role'] });
  // A save from before baselines; and a field that is now a number.
  expect((await sameName(page, GUEST, [GUEST[0], ...role], { noBaseline: true })).kept, 'no baseline').toEqual({ Name: 'Anna Example' });
  expect((await sameName(page, GUEST, [GUEST[0], ['Role', '84', 75, 155]])).kept, 'now a number').toEqual({ Name: 'Anna Example' });
});

// ── THE DOORS ────────────────────────────────────────────────────────────────────────────────
// The same reimport through the product: import into a production, make work on the saved
// graphic, then import the next version under the same name.

/** The artwork as a file the drop zone takes, named so every version reads as "guest". */
function asFile(markup: string, tag: string): string {
  const file = path.join(mkdtempSync(path.join(tmpdir(), `reimport-${tag}-`)), 'guest.svg');
  writeFileSync(file, markup);
  return file;
}

/** The work a person makes after the first import: keys on the role, the role relabelled, and the
 *  role bound to production data. Written through the model, as the editor and the data
 *  workspace write it. */
async function makeWork(page: Page) {
  await page.evaluate(async () => {
    const { loadGraphics, updateGraphic } = await __noacgImport('/src/model/library.ts');
    const { loadShows, setFieldBinding } = await __noacgImport('/src/model/shows.ts');
    const { replaceDefinitionInHtml } = await __noacgImport('/src/model/spxDefinition.ts');
    const A = await __noacgImport('/src/blocks/animData.ts');
    const g = loadGraphics().find((d) => d.name === 'Guest')!;
    const role = g.template.fields.find((f) => f.title === 'role')!.field;
    const data = A.parseAnimData(g.template.js)!;
    data.steps[0].layers[`#${role}`] = { ...data.steps[0].layers[`#${role}`], x: [{ time: 0, value: -40 }, { time: 0.5, value: 0 }] };
    const fields = g.template.fields.map((f) => (f.field === role ? { ...f, title: 'Job title' } : f));
    const html = replaceDefinitionInHtml(g.template.html, g.template.settings, fields);
    updateGraphic(g.id, { template: { ...g.template, html, fields, js: A.spliceAnimData(g.template.js, data)! } });
    setFieldBinding(loadShows()[0].id, 'Guest', role, 'guest.role');
  });
  await settleDurableWrites(page);
}

/** What the library and the production hold. */
async function state(page: Page) {
  await awaitDurableReady(page);
  return page.evaluate(async () => {
    const { loadGraphics, resolveSavedGraphicDoc } = await __noacgImport('/src/model/library.ts');
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const A = await __noacgImport('/src/blocks/animData.ts');
    const show = loadShows()[0];
    const guest = show.graphics.find((g) => g.name === 'Guest');
    return {
      library: loadGraphics().map((g) => {
        const doc = new DOMParser().parseFromString(g.template.html, 'text/html');
        const steps = A.parseAnimData(g.template.js)?.steps ?? [];
        return {
          id: g.id,
          name: g.name,
          fields: g.template.fields.map((f) => `${f.field} ${f.title} ${doc.getElementById(f.field)?.textContent ?? ''}`.trim()),
          keyed: Object.entries(steps[0]?.layers ?? {}).filter(([, t]) => (t as Record<string, unknown[]>).x?.length === 2).map(([sel]) => sel),
        };
      }),
      bindings: show.bindings ?? {},
      pool: show.graphics.map((g) => g.name),
      poolGuest: show.graphics.find((g) => g.name === 'Guest')?.template.fields.map((f) => `${f.field} ${f.title}`) ?? null,
      poolIdentity: show.graphics.map((g) => ({ id: g.id, graphicId: g.graphicId })),
      cueIdentity: show.cues?.map((c) => ({ id: c.id, sourceId: c.sourceId })),
      resolvedGuest: guest
        ? resolveSavedGraphicDoc(guest, loadGraphics())?.template.fields.map((f) => `${f.field} ${f.title}`)
        : null,
    };
  });
}

/** From a fresh visit to the Finish step of the next version, named like the saved graphic. */
async function reimportToFinish(page: Page, file: string, name = 'Guest'): Promise<void> {
  await page.goto('/app');
  await dropSvg(page, file);
  await page.getByTestId('wz-skip-to-finish').click();
  await expect(page.getByTestId('wz-stepcount')).toContainText('5');
  await page.getByTestId('wz-finish-name').fill(name);
  const pick = page.getByTestId('wz-finish-production');
  await pick.selectOption((await pick.locator('option', { hasText: 'Show' }).getAttribute('value'))!);
}

async function pressAdd(page: Page): Promise<void> {
  await addToProductionFromFinish(page);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
}

test('reimporting changed artwork through Finish keeps the graphic, its ids, keys, label and binding', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/app');
  await dropSvg(page, asFile(V1, 'v1'));
  await intoProduction(page, 'Guest', 'Show');
  await makeWork(page);
  const before = await state(page);

  await reimportToFinish(page, asFile(V2, 'v2'));
  // Nothing is unresolved, so Finish says what it always says about a held name.
  await expect(page.getByTestId('wz-finish-name-taken')).toBeVisible();
  await expect(page.getByTestId('wz-finish-reimport')).toHaveCount(0);
  // Two presses of one walk: Export saves the reconciled graphic, then the production door saves
  // again from a fresh build, and must reconcile again rather than write that build over it.
  await page.getByTestId('wz-finish-export').click();
  await expect(page.getByTestId('export-window')).toBeVisible();
  await page.getByTestId('export-window').locator('.gallery-close').click();
  await pressAdd(page);

  const after = await state(page);
  expect(after.library.map((g) => g.id)).toEqual(before.library.map((g) => g.id));
  // In the new artwork's order: the badge is drawn first and took an id nobody used.
  expect(after.library[0].fields).toEqual(['f2 badge LIVE', 'f0 name Presenter', 'f1 Job title Guest role']);
  expect(after.library[0].keyed).toEqual(['#f1']);
  // The binding still names the role's id, and that id is still the role layer.
  expect(after.bindings).toEqual(before.bindings);
  expect(after.bindings).toEqual({ Guest: { f1: 'guest.role' } });
  expect(after.pool).toEqual(['Guest']);
});

test('a restyled text imported under the same name keeps the cue, its typed words and its binding (#5434)', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/app');
  await dropSvg(page, asFile(V1, 'v1'));
  await intoProduction(page, 'Guest', 'Show');
  await makeWork(page);
  // Words typed for the show, in the cue itself.
  const typed = await page.evaluate(async () => {
    const { loadShows, updateShowCue } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    const cue = show.cues![0];
    updateShowCue(show.id, cue.id, { values: { ...cue.values, f0: 'Anna Virtanen', f1: 'Chair, Tampere' } });
    return { id: cue.id, sourceId: cue.sourceId };
  });
  await settleDurableWrites(page);
  const before = await state(page);

  // Next week's look: both texts moved and recoloured, and a badge drawn before them.
  const restyled = V2.replace('x="70" y="118" font-size="36"', 'x="74" y="121" font-size="38" fill="#ffcc00"')
    .replace('x="70" y="166" font-size="22"', 'x="74" y="170" font-size="22" fill="#9fd3ff"');
  await reimportToFinish(page, asFile(restyled, 'restyled'));
  await expect(page.getByTestId('wz-finish-reimport')).toHaveCount(0);
  await page.getByTestId('wz-finish-production-go').click();
  await expect(page.getByTestId('wz-finish-production-confirm')).toContainText('Replace it in this production?');
  await expect(page.getByTestId('wz-finish-production-confirm')).not.toContainText('no longer match');
  await page.getByTestId('wz-finish-production-confirm-go').click();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });

  const after = await state(page);
  expect(after.library.map((g) => g.id)).toEqual(before.library.map((g) => g.id));
  expect(after.library[0].fields).toEqual(['f2 badge LIVE', 'f0 name Presenter', 'f1 Job title Guest role']);
  expect(after.library[0].keyed).toEqual(['#f1']);
  expect(after.pool).toEqual(['Guest']);
  expect(after.bindings).toEqual({ Guest: { f1: 'guest.role' } });
  expect(after.cueIdentity).toEqual([typed]);
  const now = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    return { values: show.cues![0].values, html: show.graphics[0].template.html };
  });
  expect(now.values).toMatchObject({ f0: 'Anna Virtanen', f1: 'Chair, Tampere' });
  expect(now.html).toContain('#ffcc00');

  // And the week after: the names were kept with their new fields, so it works again.
  await reimportToFinish(page, asFile(restyled.replace('#ffcc00', '#ff8800').replace('x="74" y="170"', 'x="80" y="176"'), 'week-three'));
  await expect(page.getByTestId('wz-finish-reimport')).toHaveCount(0);
  await pressAdd(page);
  const third = await state(page);
  expect(third.library[0].fields).toEqual(after.library[0].fields);
  expect(third.cueIdentity).toEqual([typed]);
});

test('a removed layer saves the new version beside the earlier one; Replace anyway keeps a copy', async ({ page }) => {
  test.setTimeout(110_000);
  await page.goto('/app');
  await dropSvg(page, asFile(V1, 'v1'));
  await intoProduction(page, 'Guest', 'Show');
  await makeWork(page);
  const before = await state(page);
  const earlier = before.library[0];

  const v3 = asFile(V3, 'v3');
  await reimportToFinish(page, v3);
  const review = page.getByTestId('wz-finish-reimport');
  await expect(review).toContainText('Not carried over to this version: Job title.');
  await expect(review).toContainText('saves this one as Guest 2');
  await expect(page.getByTestId('wz-finish-name-taken')).toHaveCount(0);
  // The production door says the same before the press: a new graphic beside the earlier one (#5435).
  await expect(page.getByTestId('wz-finish-production-go')).toContainText('Saved to your library as Guest 2 first.');
  await page.getByTestId('wz-finish-production-go').click();
  const confirm = page.getByTestId('wz-finish-production-confirm');
  await expect(confirm).toContainText('Add it to this production?');
  await expect(confirm).toContainText('Guest 2 goes into this production:');
  await expect(confirm).toContainText('Guest 2 is saved to your library. Guest and its cues stay as they are.');
  await expect(confirm).not.toContainText('takes its place');
  await expect(page.getByTestId('wz-finish-production-confirm-go')).toHaveText('Add it and go there');
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
  // Saved separately through Export first; Finish then carries the name it was saved under, so
  // the production door that follows adds that graphic rather than renaming it back over Guest.
  await page.getByTestId('wz-finish-export').click();
  await expect(page.getByTestId('export-window')).toBeVisible();
  await page.getByTestId('export-window').locator('.gallery-close').click();
  await expect(page.getByTestId('wz-finish-name')).toHaveValue('Guest 2');
  await pressAdd(page);
  let now = await state(page);
  // The earlier graphic, its work, its binding and its place in the production are untouched; the
  // new version is its own graphic beside it.
  expect(now.library.find((g) => g.id === earlier.id)).toEqual(earlier);
  expect(now.library.map((g) => g.name).sort()).toEqual(['Guest', 'Guest 2']);
  expect(now.library.find((g) => g.name === 'Guest 2')!.keyed).toEqual([]);
  expect(now.bindings).toEqual({ Guest: { [earlier.fields[1].split(' ')[0]]: 'guest.role' } });
  expect(now.pool.sort()).toEqual(['Guest', 'Guest 2']);
  expect(now.poolGuest).toEqual(before.poolGuest);

  // With the badge in front, no id of the new build is missing among the earlier ones: only the
  // reconciled ids tell that the role's cue values are lost.
  await reimportToFinish(page, asFile(V2_NO_ROLE, 'v2-no-role'));
  await page.getByTestId('wz-finish-reimport-replace').check();
  await expect(page.getByTestId('wz-finish-reimport')).toContainText('keeps the earlier one as Guest copy');
  // The production door's one confirmation names the dropped field (#2412); the add then replaces
  // the production's copy with no second question.
  await page.getByTestId('wz-finish-production-go').click();
  await expect(confirm).toContainText('Replace it in this production?');
  await expect(confirm).toContainText('The earlier one is kept as Guest copy.');
  await expect(confirm).toContainText('Cue values for role no longer match');
  await page.getByTestId('wz-finish-production-confirm-go').click();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  now = await state(page);
  expect(now.poolGuest).toEqual(['f2 badge', 'f0 name']);
  const replaced = now.library.find((g) => g.id === earlier.id)!;
  expect(replaced.fields).toEqual(['f2 badge LIVE', 'f0 name Presenter']);
  // The earlier version stays recoverable as its own graphic, work included.
  const copy = now.library.find((g) => g.name === 'Guest copy')!;
  expect({ ...copy, id: earlier.id, name: earlier.name }).toEqual(earlier);
});

test('reconciliation follows the record, not the press', async ({ page }) => {
  await page.goto('/app');
  const r = await page.evaluate(async () => {
    const { reimportTarget } = await __noacgImport('/src/components/wizard/import/draft.ts');
    const index = [{ id: 'g', name: 'Guest', updatedAt: 't1', fields: [] }];
    const over = { kind: 'over' as const, targetId: 'g', holder: index[0] };
    const update = { kind: 'update' as const, targetId: 'g', renamedFrom: null, sharesWith: null };
    const made = (m: object) => ({ name: 'Guest', graphicId: 'g', production: null, landedOn: null, ...m });
    return {
      // A graphic this walk never opened.
      over: reimportTarget(over, null, index),
      // This walk's own plain graphic, untouched since: today's plain write.
      ownPlain: reimportTarget(update, made({ at: 't1' }), index),
      // The same graphic after another tab wrote to it: its work is read, not written over.
      ownChanged: reimportTarget(update, made({ at: 't0' }), index),
      // A graphic this walk reconciled: every later press reconciles again.
      ownReconciled: reimportTarget(update, made({ at: 't1', reconciled: true }), index),
      mint: reimportTarget({ kind: 'mint', targetId: null }, null, index),
    };
  });
  expect(r).toEqual({ over: 'g', ownPlain: null, ownChanged: 'g', ownReconciled: 'g', mint: null });
});

test('walking back after a clean reimport, a removed layer is reviewed on Finish and saved beside it', async ({ page }) => {
  test.setTimeout(100_000);
  await page.goto('/app');
  await dropSvg(page, asFile(V1, 'v1'));
  await intoProduction(page, 'Guest', 'Show');
  await makeWork(page);

  await reimportToFinish(page, asFile(V2, 'v2'));
  await page.getByTestId('wz-finish-export').click();
  await expect(page.getByTestId('export-window')).toBeVisible();
  await page.getByTestId('export-window').locator('.gallery-close').click();
  const reconciled = (await state(page)).library.find((g) => g.name === 'Guest')!;
  expect(reconciled.fields).toEqual(['f2 badge LIVE', 'f0 name Presenter', 'f1 Job title Guest role']);

  // Back to the artwork in the same walk, and a version without the role.
  await page.locator('.wz-rail button').nth(1).click();
  await page.getByRole('button', { name: '✕ Use a different design' }).click();
  await page.locator('.wz-drop input[type="file"]').setInputFiles(asFile(V3, 'v3'));
  await expect(page.getByTestId('import-svg-card')).toBeVisible();
  await page.getByTestId('wz-skip-to-finish').click();
  await page.getByTestId('wz-finish-name').fill('Guest');
  // The record is this walk's own now, and the save still reconciles against it: Finish says so.
  // Version three has neither the badge nor the role.
  await expect(page.getByTestId('wz-finish-reimport')).toContainText('Not carried over to this version: badge, Job title.');
  await expect(page.getByTestId('wz-finish-name-yours')).toHaveCount(0);
  const pick = page.getByTestId('wz-finish-production');
  await pick.selectOption((await pick.locator('option', { hasText: 'Show' }).getAttribute('value'))!);
  await pressAdd(page);
  const now = await state(page);
  expect(now.library.find((g) => g.id === reconciled.id)).toEqual(reconciled);
  expect(now.library.map((g) => g.name).sort()).toEqual(['Guest', 'Guest 2']);
});

/** Press "Edit this graphic" on Finish and save the editor's document under the name it offers. */
async function editAndSave(page: Page, offered: string): Promise<void> {
  await page.getByTestId('wz-finish-edit-artwork').click();
  await expect(page.getByTestId('editor-foundation')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('save-graphic').click();
  await expect(page.getByTestId('save-name')).toHaveValue(offered);
  await page.getByTestId('save-confirm').click();
  await expect(page.getByTestId('save-dialog')).toHaveCount(0);
  await settleDurableWrites(page);
}

test('Edit this graphic keeps the reconciled original linked for Save and production bindings; Save As makes a copy (#2103)', async ({ page }, testInfo) => {
  test.setTimeout(100_000);
  await page.goto('/app');
  await dropSvg(page, asFile(V1, 'v1'));
  await intoProduction(page, 'Guest', 'Show');
  await makeWork(page);
  await page.evaluate(async () => {
    const { addShowCue, loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows()[0];
    addShowCue(show.id, show.graphics[0].id, { label: 'Guest interview' });
  });
  await settleDurableWrites(page);
  const before = await state(page);
  const earlier = before.library[0];
  expect(before.poolIdentity[0].graphicId).toBe(earlier.id);
  expect(before.cueIdentity?.some((c) => c.sourceId === before.poolIdentity[0].id)).toBe(true);

  await reimportToFinish(page, asFile(V2, 'v2'));
  await expect(page.getByTestId('wz-finish-reimport')).toHaveCount(0);
  await page.getByTestId('wz-finish-edit-artwork').click();
  await expect(page.getByTestId('editor-foundation')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('save-status')).toHaveText('Unsaved changes');
  // Opening the editor links its working document but does not write the original.
  expect((await state(page)).library).toEqual(before.library);
  await install(page);
  await arm(page, 'L', 'refuse');
  await page.getByTestId('save-graphic').click();
  await expect(page.getByTestId('save-status')).toHaveText('Save failed');
  expect(await acted(page)).toEqual(['refuse L']);
  const refused = await state(page);
  expect(refused.library).toEqual(before.library);
  expect(refused.poolIdentity).toEqual(before.poolIdentity);
  expect(refused.cueIdentity).toEqual(before.cueIdentity);
  expect(refused.bindings).toEqual(before.bindings);
  // The retry still updates the linked record, without asking for a new name.
  await page.getByTestId('save-graphic').click();
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await expect(page.getByTestId('save-dialog')).toHaveCount(0);
  await settleDurableWrites(page);
  const after = await state(page);
  expect(after.library.map((g) => g.id)).toEqual([earlier.id]);
  const edited = after.library[0];
  // Mutation: `prepareEditor` doing nothing leaves the positional build (f0 badge, f1 name, f2
  // role, no keys, label "role").
  expect(edited.fields).toEqual(['f2 badge LIVE', 'f0 name Presenter', 'f1 Job title Guest role']);
  expect(edited.keyed).toEqual(['#f1']);
  expect(after.bindings).toEqual(before.bindings);
  expect(after.poolIdentity).toEqual(before.poolIdentity);
  expect(after.cueIdentity).toEqual(before.cueIdentity);
  expect(after.resolvedGuest).toEqual(['f2 badge', 'f0 name', 'f1 Job title']);
  await page.screenshot({ path: testInfo.outputPath('linked-original-saved.png') });
  // An explicit copy stays available without changing the original or the production links.
  await page.getByTestId('save-menu').click();
  await page.getByTestId('save-as').click();
  await page.getByTestId('save-name').fill('Guest alternate');
  await page.getByTestId('save-confirm').click();
  await expect(page.getByTestId('save-dialog')).toHaveCount(0);
  await settleDurableWrites(page);
  const copy = await state(page);
  expect(copy.library.map((g) => g.name).sort()).toEqual(['Guest', 'Guest alternate']);
  expect(copy.library.find((g) => g.id === earlier.id)).toEqual(edited);
  expect(copy.library.find((g) => g.name === 'Guest alternate')?.id).not.toBe(earlier.id);
  expect(copy.poolIdentity).toEqual(before.poolIdentity);
  expect(copy.cueIdentity).toEqual(before.cueIdentity);
  expect(copy.bindings).toEqual(before.bindings);
});

test('Edit this graphic with work the new version cannot carry opens it under the separate name Finish named (#1986)', async ({ page }) => {
  test.setTimeout(100_000);
  await page.goto('/app');
  await dropSvg(page, asFile(V1, 'v1'));
  await intoProduction(page, 'Guest', 'Show');
  await makeWork(page);
  const earlier = (await state(page)).library[0];

  await reimportToFinish(page, asFile(V3, 'v3'));
  await expect(page.getByTestId('wz-finish-reimport')).toContainText('Not carried over to this version: Job title.');
  await expect(page.getByTestId('wz-finish-reimport')).toContainText('saves this one as Guest 2');
  // Mutation: dropping the rename in `reimportForEditor` offers "Guest", a second graphic under
  // the earlier one's name.
  await editAndSave(page, 'Guest 2');
  const now = await state(page);
  expect(now.library.find((g) => g.id === earlier.id)).toEqual(earlier);
  expect(now.library.map((g) => g.name).sort()).toEqual(['Guest', 'Guest 2']);
});

test('a finished file of the same graphic, dropped under its name, is reviewed on Finish as the save reconciles it (#1987 point 2)', async ({ page }) => {
  test.setTimeout(100_000);
  await page.goto('/app');
  await dropSvg(page, asFile(V1, 'v1'));
  await intoProduction(page, 'Guest', 'Show');
  await makeWork(page);
  const earlier = (await state(page)).library[0];
  // Version three, exported as a NoaCG package, then dropped as a finished file.
  const zip = await page.evaluate(async (markup) => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const D = await __noacgImport('/src/components/wizard/import/draft.ts');
    const { buildGraphicPackage } = await __noacgImport('/src/export/noacgPackage.ts');
    const variant = variantsFor('imported-design').find((v) => v.id === 'svg01')!;
    const patch = D.svgDraftFromImport(importSvgMarkup(markup), { resolution: { width: 1920, height: 1080 }, previous: { name: '', designSvg: null } });
    const template = buildDraftTemplate(variant, mergeDraft(initialDraft(), { ...patch, name: 'Guest' }));
    return (await buildGraphicPackage(template)).generateAsync({ type: 'base64' });
  }, V3);
  await page.goto('/app');
  const modal = page.locator('.wz-modal');
  if (!(await modal.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false))) await startNewProject(page);
  await page.locator('[data-entry="import-graphic"]').click();
  await page.locator('.wz-drop input[type="file"]').setInputFiles({ name: 'guest.zip', mimeType: 'application/zip', buffer: Buffer.from(zip, 'base64') });
  await expect(page.getByTestId('import-template-card')).toBeVisible();
  await page.locator('button.wz-next').click();
  await page.getByTestId('wz-finish-name').fill('Guest');
  // Mutation: no `reimport` on the file-mode FinishStep shows "saves over it" instead.
  await expect(page.getByTestId('wz-finish-reimport')).toContainText('Not carried over to this version: Job title.');
  await expect(page.getByTestId('wz-finish-name-taken')).toHaveCount(0);
  await page.getByTestId('wz-finish-export').click();
  await expect(page.getByTestId('export-window')).toBeVisible();
  const now = await state(page);
  expect(now.library.find((g) => g.id === earlier.id)).toEqual(earlier);
  expect(now.library.map((g) => g.name).sort()).toEqual(['Guest', 'Guest 2']);
});

// ── CONTROL ARRANGEMENTS (row 28, AC-25) ──────────────────────────────────────────────────────
// A production pins, hides and renames a graphic's ⚡ controls (home/ActionArranger.tsx). That
// arrangement is keyed by the pool graphic's name and each control's event name, and each control
// moves the fields its declaration names. A reimport of matching artwork keeps both, so the
// arrangement still sits on the same controls and every control still moves the same field.

/** What the production arranged, and what each control of the saved graphic declares it moves:
 *  its event name, its label, and the fields (id and title) it writes or reads. */
async function controlState(page: Page, graphic: string) {
  await awaitDurableReady(page);
  return page.evaluate(async (name) => {
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { eventButtons } = await __noacgImport('/src/control/controlModel.ts');
    const g = loadGraphics().find((d) => d.name === name)!;
    const show = loadShows()[0];
    const pooled = show.graphics.find((d) => d.name === name)!;
    const title = (id: string) => `${id} ${g.template.fields.find((f) => f.field === id)?.title ?? '?'}`;
    const targets = (js: string) =>
      eventButtons(js).map((b) => ({
        event: b.event,
        label: b.label,
        adjust: Object.entries(b.adjust ?? {}).map(([k, d]) => `${title(k)} ${d}`),
        set: Object.entries(b.set ?? {}).map(([k, v]) => `${title(k)} = ${v}`),
        add: Object.entries(b.add ?? {}).map(([k, src]) => `${title(k)} + ${title(src)}`),
        remove: Object.entries(b.remove ?? {}).map(([k, src]) => `${title(k)} - ${title(src)}`),
        payload: (b.payload ?? []).map(title),
      }));
    return {
      id: g.id,
      fields: g.template.fields.map((f) => `${f.field} ${f.title}`),
      targets: targets(g.template.js),
      poolFields: pooled.template.fields.map((f) => `${f.field} ${f.title}`),
      poolTargets: targets(pooled.template.js),
      profile: show.profile ?? null,
    };
  }, graphic);
}

/** The block as the operator sees it: pinned on top, the renamed control in its section under
 *  the production's word, the hidden one behind More. */
async function expectArranged(page: Page, pin: string, rename: string, word: string, hide: string) {
  await expect(page.getByTestId('cue-actions-pinned').getByTestId(`cue-action-${pin}`)).toBeVisible();
  await expect(page.getByTestId('cue-actions-pinned').locator('.pd-action')).toHaveCount(1);
  await expect(page.getByTestId(`cue-action-${rename}`)).toHaveText(word);
  const more = page.getByTestId('cue-actions-more');
  await expect(more.locator('.pd-action')).toHaveCount(1);
  await expect(more.getByTestId(`cue-action-${hide}`)).toHaveCount(1);
}

test('pinned, hidden and renamed controls keep their choices and their targets through save, reopen and a matching reimport', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/app');
  await dropSvg(page, SCORE_SVG);
  await intoProduction(page, 'Board', 'Show');
  await settleDurableWrites(page);
  const imported = await controlState(page, 'Board');
  expect(imported.profile).toBeNull();
  const declared = imported.targets.map((t) => t.event);
  expect(declared).toEqual(expect.arrayContaining(['score1', 'score3', 'newGame']));
  // The canonical targets as the import declared them: Team 1's point moves Team 1's score.
  expect(imported.targets.find((t) => t.event === 'score1')!.adjust).toEqual([`${imported.fields.find((f) => f.endsWith(' Score 1'))} 1`]);

  // Arrange on the block, as the operator does: pin Team 3's point, rename Team 1's, hide New game.
  await page.getByTestId('cue-actions-arrange').click();
  await page.getByTestId('arrange-pin-score3').click();
  await page.getByTestId('arrange-name-score1').fill('Reds score');
  await page.getByTestId('arrange-name-score1').press('Enter');
  await page.getByTestId('arrange-hide-newGame').click();
  await page.getByTestId('cue-actions-arrange').click();
  await expectArranged(page, 'score3', 'score1', 'Reds score', 'newGame');
  await settleDurableWrites(page);
  const arranged = await controlState(page, 'Board');
  expect(arranged.profile).toEqual({
    v: 1,
    arrange: { Board: { newGame: { hidden: true }, score1: { name: 'Reds score' }, score3: { pinned: true } } },
  });

  // Save and reopen: the arrangement is the production's own record.
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  await expectArranged(page, 'score3', 'score1', 'Reds score', 'newGame');
  expect(await controlState(page, 'Board')).toEqual(arranged);

  // Reimport matching artwork over the saved graphic: the same board with a LIVE badge drawn
  // before everything, so a fresh build numbers it first and every field id after it would move.
  const again = readFileSync(SCORE_SVG, 'utf8').replace(/<svg([^>]*)>/, '<svg$1><text x="20" y="30" font-size="20" id="badge">LIVE</text>');
  await reimportToFinish(page, asFile(again, 'board'), 'Board');
  await expect(page.getByTestId('wz-finish-name-taken')).toBeVisible();
  await expect(page.getByTestId('wz-finish-reimport')).toHaveCount(0);
  await pressAdd(page);
  await settleDurableWrites(page);

  // The same graphic, the same fields, the same controls moving the same fields, in the library
  // and in the production's pool, and the arrangement untouched.
  const after = await controlState(page, 'Board');
  expect(after.fields.filter((f) => !f.endsWith(' badge'))).toEqual(arranged.fields);
  expect(after.fields.length, 'the badge is a field of its own').toBe(arranged.fields.length + 1);
  expect({ ...after, fields: arranged.fields, poolFields: arranged.poolFields }).toEqual(arranged);
  // The production's copy is the new build too, badge included.
  expect(after.poolFields).toEqual(after.fields);
  expect(after.poolTargets).toEqual(after.targets);
  await expectArranged(page, 'score3', 'score1', 'Reds score', 'newGame');

  // The renamed control still moves Team 1's score on air, and the pinned one Team 3's.
  const one = imported.fields.find((f) => f.endsWith(' Score 1'))!.split(' ')[0];
  const three = imported.fields.find((f) => f.endsWith(' Score 3'))!.split(' ')[0];
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('action-log')).toContainText('Took');
  const air = page.frameLocator('[data-testid="program-stage"] iframe');
  await page.getByTestId('cue-action-score1').click();
  await expect(page.getByTestId(`cue-field-${one}`)).toHaveValue('1');
  await expect(air.locator(`#${one}`)).toHaveText('1');
  await page.getByTestId('cue-actions-pinned').getByTestId('cue-action-score3').click();
  await expect(air.locator(`#${three}`)).toHaveText('1');
  await expect(air.locator(`#${one}`)).toHaveText('1');
});
