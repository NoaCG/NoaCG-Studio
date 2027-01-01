// covers: src/blocks/**, src/templates/**, src/assets/**

import { test, expect, type Page } from '@playwright/test';
import { toApp, HELPERS, rules } from './_bench';

// The runtime bench (src/validation/runtimeBench.ts) - the deterministic half of the AI
// harness's quality gate. Fast checks only:
//  1. Detection fixtures: hand-built bad templates must trip the exact rule they violate.
//  2. Design adjustments: an AI-adjusted assembly must still pass the bench.
// The exhaustive per-catalog-variant calibration tripwire lives in
// e2e/catalog/catalog-bench.spec.ts (npm run test:e2e:catalog) - it does not run as part of the
// default merge-gate suite because it only needs to run when the catalog or the bench itself
// changes, same as type-floor.mjs/overflow-sweep.mjs/l3-sweep.mjs.

test.describe('runtime bench detection fixtures', () => {
  test('two overlapping text elements trip bench-overlap', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(`(async () => { ${HELPERS}
      const tpl = fixture({
        html: doc('<div class="fx">' +
          '<div style="position:absolute;left:200px;top:200px;font-size:48px;color:#fff;">Alpha headline text</div>' +
          '<div style="position:absolute;left:210px;top:210px;font-size:48px;color:#fff;">Beta headline text</div>' +
          '</div>'),
        js: FIXTURE_JS,
      });
      return bench(tpl, { houseContract: false });
    })()`);
    expect((res as { ok: boolean }).ok).toBe(false);
    expect(rules((res as { errors: { rule: string }[] }).errors)).toContain('bench-overlap');
  });

  test('a coincident same-text layer (karaoke wipe) is allowed; a misaligned one is not', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(`(async () => { ${HELPERS}
      const layered = (offset) => fixture({
        html: doc('<div class="fx">' +
          '<div style="position:absolute;left:400px;top:800px;font-size:44px;color:#555;">Sing the same line here</div>' +
          '<div style="position:absolute;left:' + (400 + offset) + 'px;top:800px;font-size:44px;color:#fc3;">Sing the same line here</div>' +
          '</div>'),
        js: FIXTURE_JS,
      });
      const coincident = await bench(layered(0), { houseContract: false });
      const misaligned = await bench(layered(30), { houseContract: false });
      return { coincident, misaligned };
    })()`);
    const { coincident, misaligned } = res as {
      coincident: { ok: boolean; errors: { rule: string }[] };
      misaligned: { errors: { rule: string }[] };
    };
    expect(rules(coincident.errors)).not.toContain('bench-overlap');
    expect(coincident.ok).toBe(true);
    expect(rules(misaligned.errors)).toContain('bench-overlap');
  });

  // A PANEL OWNS NO TEXT, so it is not a leaf, so `bench-overlap` can never pair it with the
  // text it covers however completely the text disappears (docs/NOACG_PRO_PLAN.md §26.1). Each
  // fixture below covers the SAME line with the SAME box and differs only in what that box
  // paints - the two quiet cases are the constructions this rule would be unusable without.
  const coverFixture = (style: string) => `(async () => { ${HELPERS}
    const tpl = fixture({
      html: doc('<div class="fx">' +
        '<div id="f0" style="position:absolute;left:200px;top:400px;font-size:48px;color:#fff;">Covered headline text</div>' +
        '<div class="cover" style="position:absolute;left:200px;top:400px;width:700px;height:70px;${style}"></div>' +
        '</div>'),
      js: FIXTURE_JS,
      fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: 'Covered headline text' }],
    });
    return bench(tpl, { houseContract: false });
  })()`;

  test('an opaque panel painted over text trips bench-occluded', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(coverFixture('background:#101418;'));
    const { ok, errors } = res as { ok: boolean; errors: { rule: string }[] };
    expect(rules(errors)).toContain('bench-occluded');
    expect(ok).toBe(false);
    // A colour with no blue in it, rgb(204, 0, 0), is as solid (#4640).
    const red = await page.evaluate(coverFixture('background:#c00;')) as { errors: { rule: string }[] };
    expect(rules(red.errors)).toContain('bench-occluded');
    // The panel owns no text, so the check that already existed cannot see this at all - which
    // is the whole reason the rule exists. If this ever starts passing, the two checks have
    // merged and one of them is redundant.
    expect(rules(errors)).not.toContain('bench-overlap');
  });

  test('a tint and a gradient scrim over text do NOT trip bench-occluded', async ({ page }) => {
    await toApp(page);
    // A scrim laid over the lower third of a frame is the commonest legitimate construction in
    // broadcast, and it is a gradient that is transparent exactly where the text is. A rule that
    // called it a defect would be one authors learn to ignore.
    const tint = await page.evaluate(coverFixture('background:#101418;opacity:0.3;'));
    const scrim = await page.evaluate(coverFixture('background:linear-gradient(to top, rgba(0,0,0,.9), transparent);'));
    for (const res of [tint, scrim]) {
      const { errors, warnings } = res as { errors: { rule: string }[]; warnings: { rule: string }[] };
      expect(rules(errors)).not.toContain('bench-occluded');
      expect(rules(warnings)).not.toContain('bench-occluded');
    }
  });

  test('text escaping the canvas trips bench-overflow', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(`(async () => { ${HELPERS}
      const tpl = fixture({
        html: doc('<div class="fx">' +
          '<div style="position:absolute;left:-300px;top:400px;width:500px;font-size:40px;color:#fff;">Half off the canvas</div>' +
          '</div>'),
        js: FIXTURE_JS,
      });
      return bench(tpl, { houseContract: false });
    })()`);
    expect(rules((res as { errors: { rule: string }[] }).errors)).toContain('bench-overflow');
  });

  test('a fixed box that clips doubled text trips bench-stress (and passes with defaults)', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(`(async () => { ${HELPERS}
      const tpl = fixture({
        html: doc('<div class="fx">' +
          '<div style="position:absolute;left:200px;top:800px;width:260px;overflow:hidden;white-space:nowrap;">' +
          '<span id="f0" style="font-size:32px;color:#fff;">Short</span>' +
          '</div></div>'),
        js: FIXTURE_JS,
        fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: 'Short' }],
      });
      return bench(tpl, { houseContract: false });
    })()`);
    const errs = (res as { errors: { rule: string }[] }).errors;
    expect(rules(errs)).toContain('bench-stress');
    // The default value fits - the failure must come from the stress pass only.
    expect(rules(errs)).not.toContain('bench-overflow');
    expect(rules(errs)).not.toContain('bench-binding');
  });

  test('a number that points past the list does not hide the doubled text from bench-stress', async ({ page }) => {
    await toApp(page);
    // The title shows only while the number names one of the two talks, as an agenda's "next talk"
    // does. At the stress value (188) a closing line stands in its place, so the clipped title was never
    // judged. It fades back slower than the bench waits: half way, the two lines would collide.
    const res = await page.evaluate(`(async () => { ${HELPERS}
      const agenda = (width) => fixture({
        html: doc('<div class="fx">' +
          '<div style="position:absolute;left:200px;top:800px;width:' + width + 'px;overflow:hidden;white-space:nowrap;">' +
          '<span id="f0" style="font-size:32px;color:#fff">Opening words</span></div>' +
          '<div id="end" style="position:absolute;left:200px;top:800px;font-size:32px;color:#fff;opacity:0;">That was the last talk</div></div>'),
        js: FIXTURE_JS + "var u = window.update; window.update = function (d) { u(d); var over = Number(JSON.parse(d).f1) > 2; ['f0', 'end'].forEach(function (k) { document.getElementById(k).style.transition = over ? 'none' : 'opacity 1s'; }); document.getElementById('f0').style.opacity = over ? 0 : 1; document.getElementById('end').style.opacity = over ? 1 : 0; };",
        fields: [{ field: 'f0', ftype: 'textfield', title: 'Talk', value: 'Opening words' }, { field: 'f1', ftype: 'number', title: 'Next talk', value: '1' }],
      });
      return { narrow: await bench(agenda(260), { houseContract: false }), wide: await bench(agenda(1200), { houseContract: false }) };
    })()`);
    const { narrow, wide } = res as Record<string, { errors: { rule: string; message: string }[] }>;
    expect(narrow.errors.filter((e) => e.rule === 'bench-stress').map((e) => e.message).join()).toContain('every number at its sample');
    expect(rules(wide.errors)).not.toContain('bench-stress');
  });

  // A clip-path cuts painted output with NO overflow property anywhere, so the
  // overflow-ancestor walk never saw it - text could lose most of its glyphs and every
  // geometry check still passed.
  const clipFixture = (clipPath: string, value: string) => `(async () => { ${HELPERS}
      const tpl = fixture({
        html: doc('<div class="fx">' +
          '<div style="position:absolute;left:200px;top:800px;width:600px;height:80px;' +
          'clip-path:${clipPath};background:#123;">' +
          '<span id="f0" style="font-size:40px;color:#fff;white-space:nowrap;">${value}</span>' +
          '</div></div>'),
        js: FIXTURE_JS,
        fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: '${value}' }],
      });
      return bench(tpl, { houseContract: false });
    })()`;

  test('a clip-path that cuts text mid-line trips bench-overflow', async ({ page }) => {
    await toApp(page);
    // The panel paints only its left 40% (240px); the name needs far more.
    const res = await page.evaluate(clipFixture('inset(0 60% 0 0)', 'Amina Okafor, East Africa Correspondent'));
    expect(rules((res as { errors: { rule: string }[] }).errors)).toContain('bench-overflow');
  });

  // Text spilling past its own painted panel is NOT clipped, sits inside the canvas, and can sit
  // inside title-safe - so every geometry branch above missed it. Observed in a generated lower
  // third whose name ran ~30px past its plate: unusable by eye, clean by bench.
  const spillFixture = (panel: string, value: string, extra = '') => `(async () => { ${HELPERS}
      const tpl = fixture({
        html: doc('<div class="fx">' +
          '<div style="position:absolute;left:200px;top:700px;${panel}">' +
          '<span id="f0" style="font-size:40px;color:#fff;white-space:nowrap;${extra}">${value}</span>' +
          '</div></div>'),
        js: FIXTURE_JS,
        fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: '${value}' }],
      });
      const res = await bench(tpl, { houseContract: false });
      return { errors: res.errors, warnings: res.warnings };
    })()`;

  test('text spilling past its own painted panel warns, without being clipped or off-canvas', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(spillFixture('width:300px;height:70px;background:#123;', 'Elena Marsh, Senior Correspondent'));
    const { errors, warnings } = res as { errors: { rule: string }[]; warnings: { rule: string }[] };
    expect(rules(warnings)).toContain('bench-unbacked-text');
    // It is a warning on purpose: a headline overhanging its bar is a designed look, and this
    // gate runs over the whole catalog. Nothing here may block.
    expect(rules(errors)).not.toContain('bench-unbacked-text');
  });

  test('the same panel sized to its content does not warn - the twin that keeps the check honest', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(spillFixture('width:max-content;padding:12px 20px;background:#123;', 'Elena Marsh, Senior Correspondent'));
    const { warnings } = res as { warnings: { rule: string }[] };
    expect(rules(warnings)).not.toContain('bench-unbacked-text');
  });

  test('a scrim painted by a pseudo-element counts as the surface', async ({ page }) => {
    await toApp(page);
    // The panel itself paints nothing; its ::after does. That is how the observed frame drew its
    // surface, and reading only real elements would have found no surface and stayed silent.
    const res = await page.evaluate(`(async () => { ${HELPERS}
      const tpl = fixture({
        html: doc('<style>.plate::after{content:"";position:absolute;inset:0;background:#123;z-index:-1}</style>' +
          '<div class="fx">' +
          '<div class="plate" style="position:absolute;left:200px;top:700px;width:300px;height:70px;isolation:isolate;">' +
          '<span id="f0" style="font-size:40px;color:#fff;white-space:nowrap;">Elena Marsh, Senior Correspondent</span>' +
          '</div></div>'),
        js: FIXTURE_JS,
        fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: 'Elena Marsh, Senior Correspondent' }],
      });
      const res = await bench(tpl, { houseContract: false });
      return { warnings: res.warnings };
    })()`);
    expect(rules((res as { warnings: { rule: string }[] }).warnings)).toContain('bench-unbacked-text');
  });

  test('a glass panel counts as the surface however faint its tint', async ({ page }) => {
    await toApp(page);
    // A frosted panel: a near-transparent fill over a blurred backdrop, which the viewer sees as
    // the panel. The ticker and device checks already counted it; this one read it as bare (#893).
    const res = await page.evaluate(spillFixture(
      'width:300px;height:70px;background:rgba(255,255,255,0.04);backdrop-filter:blur(12px);',
      'Elena Marsh, Senior Correspondent',
    ));
    const { warnings } = res as { warnings: { rule: string }[] };
    expect(rules(warnings)).toContain('bench-unbacked-text');
  });

  test('text over bare video is silent here - that is the legibility floor\'s question, not this one', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(spillFixture('width:300px;height:70px;', 'Elena Marsh, Senior Correspondent'));
    const { warnings } = res as { warnings: { rule: string }[] };
    expect(rules(warnings)).not.toContain('bench-unbacked-text');
  });

  // A REVEAL MASK squeezed below its line (#770). A flex row shrinks an overflow-hidden mask,
  // which has no minimum width, so the line's end is cut off at rest. The bench used to skip
  // the mask and then describe the cut-off part as text past its panel.
  const maskFixture = (panel: string, span: string, value: string) => `(async () => { ${HELPERS}
      const tpl = fixture({
        html: doc('<div class="fx">' +
          '<div style="position:absolute;left:200px;top:700px;padding:12px 20px;background:#123;${panel}">' +
          '<div class="fx-mask" style="overflow:hidden"><span id="f0" style="display:inline-block;font-size:40px;color:#fff;white-space:nowrap;${span}">${value}</span></div>' +
          '</div></div>'),
        js: FIXTURE_JS,
        fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: '${value}' }],
      });
      const res = await bench(tpl, { houseContract: false });
      return { errors: res.errors, warnings: res.warnings };
    })()`;

  test('a mask that cuts its line off is reported as the cut, not as text past the panel', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(maskFixture('display:flex;width:300px;', '', 'Elena Marsh, Senior Correspondent'));
    const { warnings } = res as { warnings: { rule: string; message: string }[] };
    expect(warnings.some((w) => w.rule === 'bench-overflow' && w.message.includes('cut off by its mask .fx-mask'))).toBe(true);
    expect(rules(warnings)).not.toContain('bench-unbacked-text');
  });

  test('a block line whose words overflow its own box is cut too; one parked outside the mask is not', async ({ page }) => {
    await toApp(page);
    const cutAtRest = (res: unknown) => (res as { warnings: { message: string }[] }).warnings
      .some((w) => w.message.includes('cut off by its mask') && w.message.includes('default field values'));
    // The block is as wide as the squeezed mask, so only its words show the cut.
    expect(cutAtRest(await page.evaluate(maskFixture('display:flex;width:300px;', 'display:block;', 'Elena Marsh, Senior Correspondent')))).toBe(true);
    // Wholly outside its mask, waiting for an entrance: nothing of it shows, so nothing is cut.
    expect(cutAtRest(await page.evaluate(maskFixture('', 'transform:translateX(-120%);', 'Elena Marsh')))).toBe(false);
    // An ellipsis is a truncation the design chose and shows.
    expect(cutAtRest(await page.evaluate(maskFixture('display:flex;width:300px;',
      'display:block;overflow:hidden;text-overflow:ellipsis;', 'Elena Marsh, Senior Correspondent')))).toBe(false);
  });

  test('tracked caps hanging their last letter-spacing past the mask are not a cut', async ({ page }) => {
    await toApp(page);
    // Centred tracked caps pull the last letter's spacing back with a negative margin, so the
    // line's box hangs exactly that far past its mask with no ink in it (lt33).
    const res = await page.evaluate(maskFixture('', 'letter-spacing:12px;margin-right:-12px;', 'ALEXANDRA RIVA'));
    const { warnings } = res as { warnings: { rule: string; message: string }[] };
    // At its own value; the long stress name is wider than the frame and is cut there.
    expect(warnings.filter((w) => w.message.includes('cut off by its mask') && w.message.includes('default field values'))).toEqual([]);
  });

  test('a numeral its mask cuts at rest is reported; the shipped debate clock and glyph overhang are not (#1259)', async ({ page }) => {
    // The H7 debate clock: built from dc01, then edited until the opposition clock's numeral lost
    // its bottom to its .scoreboard-mask in every settled frame, while validate said nothing,
    // because a mask was measured sideways only. A taller numeral in a mask held to a fixed height
    // stands for that edit. The shipped scaffold hides ~3px of descent no digit uses, and a mask
    // sized to a tight line box trims descender tails; neither cuts the letters' body.
    test.setTimeout(120_000);
    await toApp(page);
    const told = await page.evaluate(async () => {
      const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
      const { benchTemplateRuntime } = await __noacgImport('/src/validation/runtimeBench.ts');
      const dc01 = Object.values(CATALOG).flat().find((v) => v?.id === 'dc01')!;
      const cuts = async (css: string) => {
        const tpl = dc01.create({});
        tpl.css += css;
        const res = await benchTemplateRuntime(tpl, { fieldPaints: true });
        return res.warnings.filter((w) => w.message.includes('cut off by its mask') && w.message.includes('default field values')).map((w) => w.message);
      };
      return {
        shipped: await cuts(''),
        edited: await cuts('.scoreboard-time { font-size: calc(130px * var(--scale)); } ' +
          '.scoreboard-side .scoreboard-mask:has(.scoreboard-time) { height: calc(100px * var(--scale)); overflow: hidden; clip-path: none; }'),
        // A transform the design keeps at rest does not exempt the line.
        moved: await cuts('.scoreboard-time { font-size: calc(130px * var(--scale)); transform: translateY(0.5px); } ' +
          '.scoreboard-side .scoreboard-mask:has(.scoreboard-time) { height: calc(100px * var(--scale)); overflow: hidden; clip-path: none; }'),
        // The catalog's own mask cuts by its clip-path, a little outside its box (#4242): the same
        // numeral is whole in 100px, and cut again in 80px.
        room: await cuts('.scoreboard-time { font-size: calc(130px * var(--scale)); } ' +
          '.scoreboard-side .scoreboard-mask:has(.scoreboard-time) { height: calc(100px * var(--scale)); }'),
        clipped: await cuts('.scoreboard-time { font-size: calc(130px * var(--scale)); } ' +
          '.scoreboard-side .scoreboard-mask:has(.scoreboard-time) { height: calc(80px * var(--scale)); }'),
        tight: await cuts('.scoreboard-name { line-height: 0.9; }'),
      };
    });
    expect(told.shipped).toEqual([]);
    expect(told.edited.some((m) => m.startsWith('#f6 ') && m.includes("bottom edge cuts"))).toBe(true);
    expect(told.moved.some((m) => m.startsWith('#f6 ') && m.includes('bottom edge cuts'))).toBe(true);
    expect(told.room).toEqual([]);
    expect(told.clipped.some((m) => m.startsWith('#f6 ') && m.includes('bottom edge cuts'))).toBe(true);
    expect(told.tight).toEqual([]);
  });

  test('no untouched neutral scaffold cuts its text at a mask or runs it past its panel (#770, #928)', async ({ page }) => {
    // Six scaffolds said "extends past ... the nearest thing painted behind it" under the stress
    // values about text their own mask had cut off - text nowhere in the picture. Then the cut
    // itself (#928): a flex row squeezed the scoreboard's score mask to "18" of 188, and the
    // station bug's mask cut one long word to "Konstantopou". Every type with a neutral scaffold
    // is benched, so a new one starts clean too.
    test.setTimeout(240_000);
    await toApp(page);
    const told = await page.evaluate(async () => {
      const bridge = await __noacgImport('/src/bridge/bridgeApi.ts');
      const { benchTemplateRuntime } = await __noacgImport('/src/validation/runtimeBench.ts');
      const out: string[] = [];
      const types = (await bridge.types()).filter((t) => t.neutral).map((t) => t.id);
      if (types.length < 10) out.push(`only ${types.length} neutral scaffolds found`);
      for (const type of types) {
        const { template } = await bridge.scaffold({ type, design: 'neutral' });
        const res = await benchTemplateRuntime(template, { fieldPaints: true });
        for (const w of [...res.errors, ...res.warnings]) {
          if (w.message.includes('the nearest thing painted behind it') || w.message.includes('cut off by its mask')) {
            out.push(`${type}: ${w.message}`);
          }
        }
      }
      return out;
    });
    expect(told).toEqual([]);
  });

  test('the catalog designs that cut a long name at a mask now wrap it (#928, #2216)', async ({ page }) => {
    // Under the stress name these cut their line's end off at a reveal mask: a flex row shrank
    // the mask below its text, a capped panel could not wrap one long word (overflow-wrap:
    // break-word never narrows an inline-block line), or a nowrap label had nowhere to go.
    test.setTimeout(120_000);
    await toApp(page);
    const told = await page.evaluate(async () => {
      const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
      const { benchTemplateRuntime } = await __noacgImport('/src/validation/runtimeBench.ts');
      const ids = ['lt60', 'ls03', 'ls07', 'ls20', 'card48', 'al09', 'gt08', 'sb27', 'bug33', 'bug34', 'vs02', 'sb26', 'lt64', 'card80'];
      // These four also cut DOWN (#2216): at the type floor the stage fitter held a line to its
      // one-row reserve and the rows it still needed spilled past the mask. They are held to both.
      const down = ['al09', 'sb26', 'lt64', 'card80'];
      const out: string[] = [];
      for (const id of ids) {
        const variant = Object.values(CATALOG).flat().find((v) => v?.id === id);
        if (!variant) { out.push(`${id}: not in the catalog`); continue; }
        const res = await benchTemplateRuntime(variant.create({}), { fieldPaints: true });
        for (const w of res.warnings) {
          if (!w.message.includes('cut off by its mask')) continue;
          if (w.message.includes('wider than the mask') || down.includes(id)) out.push(`${id}: ${w.message}`);
        }
      }
      return out;
    });
    expect(told).toEqual([]);
  });

  test('a line that fits itself after the update is whole; a box sized by its entrance says it cuts on air only (#1244)', async ({ page }) => {
    await toApp(page);
    const told = async (js: string) => {
      await page.evaluate((source) => { (window as unknown as { graphicJs: string }).graphicJs = source; }, js);
      const res = await page.evaluate(`(async () => { ${HELPERS}
        return bench(fixture({
          html: doc('<div class="fx"><div style="position:absolute;left:200px;top:700px;width:520px;background:#123">' +
            '<div class="fx-mask" style="overflow:hidden"><span id="f0" style="display:block;font-size:40px;color:#fff">High school league final</span></div></div></div>'),
          js: FIXTURE_JS + window.graphicJs,
          fields: [{ field: 'f0', ftype: 'textfield', title: 'League', value: 'High school league final' }, { field: 'f1', ftype: 'number', title: 'Round', value: '1' }],
        }), { houseContract: false });
      })()`);
      return (res as { warnings: { rule: string; message: string }[] }).warnings.filter((w) => w.rule === 'bench-stress').map((w) => w.message);
    };
    // The text wraps 300 ms after the update, and a CSS transition grows the mask to its new height.
    expect(await told("var u = window.update; window.update = function (d) { u(d); var s = document.getElementById('f0'); s.style.whiteSpace = 'nowrap'; setTimeout(function () { s.style.whiteSpace = 'normal'; }, 300); };")).toEqual([]);
    expect(await told("var u = window.update; window.update = function (d) { var m = document.querySelector('.fx-mask'), from = m.offsetHeight; u(d); m.style.transition = 'none'; m.style.height = 'auto'; var to = m.offsetHeight; m.style.height = from + 'px'; m.offsetHeight; m.style.transition = 'height 2s'; m.style.height = to + 'px'; };")).toEqual([]);
    // Measured at the Take and never again: cut on air, whole in the stress picture.
    const entrance = await told("var p = window.play; window.play = function () { var m = document.querySelector('.fx-mask'); m.style.height = 'auto'; m.style.height = m.offsetHeight + 'px'; p(); };");
    expect(entrance).toHaveLength(1);
    expect(entrance[0]).toContain('a Take with the same values shows the text whole');
    // Cut in both: nothing is said about the Take.
    const always = await told("document.querySelector('.fx-mask').style.height = '50px';");
    expect(always).toHaveLength(1);
    expect(always[0]).not.toContain('a Take with the same values');
  });

  test('a figure broken onto two lines is named, and a long name in front of a number is tried (#769)', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(`(async () => { ${HELPERS}
      const score = (style) => bench(fixture({
        html: doc('<div class="fx"><div id="f0" style="position:absolute;left:200px;top:700px;width:60px;font-size:48px;color:#fff;' + style + '">0</div></div>'),
        js: FIXTURE_JS,
        fields: [{ field: 'f0', ftype: 'number', title: 'Score', value: '0' }],
      }), { houseContract: false });
      const rows = await bench(fixture({
        html: doc('<div class="fx"><div id="f0" hidden></div><div style="position:absolute;left:200px;top:700px;width:300px;overflow:hidden;white-space:nowrap;font-size:32px;color:#fff"><span id="name"></span></div></div>'),
        js: FIXTURE_JS + "var u = window.update; window.update = function (d) { u(d); document.getElementById('name').textContent = JSON.parse(d).f0.split('|')[0]; };",
        fields: [{ field: 'f0', ftype: 'textarea', title: 'Rows', value: 'Maya Okonkwo | 42' }],
      }), { houseContract: false });
      return { broken: await score('overflow-wrap:anywhere'), whole: await score('white-space:nowrap'), rows };
    })()`);
    const stress = (r: unknown) => (r as { warnings: { rule: string; message: string }[] }).warnings.filter((w) => w.rule === 'bench-stress').map((w) => w.message).join();
    const { broken, whole, rows } = res as Record<string, unknown>;
    expect(stress(broken)).toContain('#f0 breaks the figure "188" onto 2 lines');
    expect(stress(whole)).not.toContain('breaks the figure');
    expect(stress(rows)).toContain('#name is clipped by');
    expect(stress(rows)).toContain('once the earlier parts of each list line are doubled too');
  });

  test('eight rows titled "Place 1: name" that long names push out of the frame trip bench-stress (#4584)', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(`(async () => { ${HELPERS}
      const places = [1, 2, 3, 4, 5, 6, 7, 8];
      const board = (width, column) => bench(fixture({
        html: doc('<div class="fx"><div style="position:absolute;left:200px;top:120px;width:' + width + 'px;font-size:60px;line-height:1.1;color:#fff">' +
          places.map((n) => '<div id="f' + (n - 1) + '" style="padding:8px 0">Kalle Virta</div>').join('') + '</div></div>'),
        js: FIXTURE_JS,
        fields: places.map((n) => ({ field: 'f' + (n - 1), ftype: 'textfield', title: 'Place ' + n + ': ' + column, value: 'Kalle Virta' })),
      }), { houseContract: false });
      return { narrow: await board(720, 'name'), wide: await board(1500, 'name'), other: await board(720, 'note') };
    })()`);
    type Found = { errors: { rule: string }[]; warnings: { rule: string }[] };
    const { narrow, wide, other } = res as Record<string, Found>;
    expect(rules([...narrow.errors, ...narrow.warnings])).toContain('bench-stress');
    expect(rules([...wide.errors, ...wide.warnings])).not.toContain('bench-stress');
    // Doubled alone, the same rows still fit: it is the long name that finds the lost one.
    expect(rules([...other.errors, ...other.warnings])).not.toContain('bench-stress');
  });

  test('a clip-path the text fits inside does not trip bench-overflow', async ({ page }) => {
    await toApp(page);
    // Same 240px clip, a 232px name - a near miss, so the detector must not fire.
    const res = await page.evaluate(clipFixture('inset(0 60% 0 0)', 'Amina Okafor'));
    expect(rules((res as { errors: { rule: string }[] }).errors)).not.toContain('bench-overflow');
  });

  test('text inside a sheared bar\'s bbox but outside the shear trips bench-overflow', async ({ page }) => {
    await toApp(page);
    // The skewed-accent idiom from the spike review ("cuts of"): the bar's BOUNDING BOX is
    // 600px and the name fits it, but at the text's own height the sheared shape is far
    // narrower, so glyphs are sliced at both ends. A bbox-only check waves this through.
    const res = await page.evaluate(
      clipFixture('polygon(20% 0, 100% 0, 80% 100%, 0 100%)', 'PLAY-BY-PLAY COMMENTARY'),
    );
    expect(rules((res as { errors: { rule: string }[] }).errors)).toContain('bench-overflow');
  });

  test('an angled polygon clip that cuts text trips bench-overflow', async ({ page }) => {
    await toApp(page);
    // The chevron idiom - a polygon bbox is an over-approximation, so firing here means
    // the text escaped even the most generous reading of the shape.
    const res = await page.evaluate(
      clipFixture('polygon(0 0, 30% 0, 30% 100%, 0 100%)', 'Amina Okafor, East Africa Correspondent'),
    );
    expect(rules((res as { errors: { rule: string }[] }).errors)).toContain('bench-overflow');
  });

  // What the layout checks hold a line to, and when (#4640). Each pair differs in one thing only:
  // whether a viewer can see the fault.
  const line = (id: string, style: string, text: string) =>
    `<div id="${id}" style="position:absolute;white-space:nowrap;font-size:48px;line-height:1.1;color:#fff;${style}">${text}</div>`;
  type Found = { ok: boolean; errors: { rule: string; message: string }[]; warnings: { rule: string; message: string }[] };

  /** The verdict on one drawing; `next` is what a press of Next runs. */
  const judged = async (page: Page, given: { body: string; next?: string; js?: string; fields?: object[] }) => {
    await page.evaluate((g) => { (window as unknown as { __given: unknown }).__given = g; }, given);
    return await page.evaluate(`(async () => { ${HELPERS}
      const { body, next, js = '', fields } = window.__given;
      return bench(fixture({ html: doc('<div class="fx">' + body + '</div>'), ...(fields && { fields }), ...(next && { settings: { steps: '2' } }),
        js: js + FIXTURE_JS.replace('window.next = function () {};', () => 'window.next = function () { ' + (next || '') + ' };') }), { houseContract: false });
    })()`) as Found;
  };
  const name = [{ field: 'f0', ftype: 'textfield', title: 'Name', value: 'Alpha' }];

  test('clear padding is not text, and everything a line does paint is still measured (#4640)', async ({ page }) => {
    await toApp(page);
    const run = async (body: string) => {
      return rules((await judged(page, { body })).errors);
    };
    const under = line('b', 'left:200px;top:300px', 'Second line of text');
    // 40 px of clear padding reaches over the next line; the letters stand clear of it.
    expect(await run(line('a', 'left:200px;top:230px;padding-bottom:40px', 'First line of text') + under), 'clear padding').toEqual([]);
    // The same line, where a viewer sees the collision.
    expect(await run(line('a', 'left:200px;top:280px;padding-bottom:40px', 'First line of text') + under), 'the letters meet').toContain('bench-overlap');
    for (const [what, style] of [
      ['a panel', 'background:#c00'],
      ['a gradient', 'background:linear-gradient(90deg,#c00,#00c)'],
      ['a border', 'border-bottom:4px solid #fff'],
      ['a shadow', 'box-shadow:0 0 0 4px #c00'],
    ]) {
      expect(await run(line('a', `left:200px;top:230px;padding-bottom:40px;${style}`, 'First line of text') + under), what).toContain('bench-overlap');
    }
    // Letters that run out of their content box, into the padding and on, are still letters.
    expect(await run(line('a', 'left:200px;top:300px;width:100px;padding-right:400px', 'A long first line of text')
      + line('b', 'left:420px;top:300px', 'Second')), 'words past the content box').toContain('bench-overlap');
    // Tall letters over a tight line height, in a box with padding.
    expect(await run(line('a', 'left:200px;top:290px;height:10px;padding-bottom:60px', 'First line of text') + under), 'letters below a low box').toContain('bench-overlap');
    // Off the frame: by padding alone, and by letters.
    expect(await run(line('a', 'left:1500px;top:300px;width:300px;padding-right:300px', 'Near the edge')), 'padding off the frame').not.toContain('bench-overflow');
    expect(await run(line('a', 'left:1800px;top:300px;padding-right:60px', 'Past the edge')), 'letters off the frame').toContain('bench-overflow');
    // Cut by a box that hides overflow: by padding alone, and by letters.
    const cut = (left: number) => `<div style="position:absolute;left:200px;top:300px;width:500px;height:120px;overflow:hidden">${line('a', `left:${left}px;top:20px;padding-right:260px`, 'Cut or whole')}</div>`;
    expect(await run(cut(20)), 'padding cut').not.toContain('bench-overflow');
    expect(await run(cut(380)), 'letters cut').toContain('bench-overflow');
    // Turned, the padding cannot be told from the box, so the whole box counts as before.
    expect(await run(line('a', 'left:200px;top:230px;padding-bottom:40px;transform:rotate(1deg)', 'First line of text') + under), 'a turned line').toContain('bench-overlap');
    // Paint in the padding that hangs on something else: a chip around the line, a rule in it, an
    // outline, an underline. Each reaches 40 px over the next line, as the clear padding above did.
    const chip = '<div style="position:absolute;left:200px;top:230px;background:#c00"><div id="a" style="white-space:nowrap;font-size:48px;line-height:1.1;color:#fff;padding-bottom:40px">First line of text</div></div>';
    expect(await run(chip + under), 'a chip around the line').toContain('bench-overlap');
    const layered = '<style>.chip::before{content:"";position:absolute;inset:0;background:#c00;z-index:-1}</style>' + chip.replace('<div style="', '<div class="chip" style="z-index:0;').replace('background:#c00', '');
    expect(await run(layered + under), 'a chip drawn by ::before').toContain('bench-overlap');
    expect(await run(line('a', 'left:200px;top:230px;padding-bottom:40px;outline:4px solid #fff', 'First line of text') + under), 'an outline').toContain('bench-overlap');
    expect(await run(line('a', 'left:200px;top:230px;padding-bottom:40px;text-decoration:underline;text-underline-offset:30px', 'First line of text') + under), 'an underline').toContain('bench-overlap');
    expect(await run(line('a', 'left:200px;top:230px;padding-bottom:40px', 'First line of text<i style="position:absolute;left:0;bottom:0;width:300px;height:30px;background:#fff"></i>') + under), 'a rule in it').toContain('bench-overlap');
    // The ink that the padding is there for: tails, and a hard shadow, cut by a box that hides overflow.
    const tails = (height: number, style: string) => `<div style="position:absolute;left:200px;top:300px;width:700px;height:${height}px;overflow:hidden">${line('a', `left:0;top:0;line-height:0.8;padding-bottom:20px;${style}`, 'Gypsy jogging')}</div>`;
    expect(await run(tails(56, '')), 'tails whole').not.toContain('bench-overflow');
    expect(await run(tails(40, '')), 'tails cut').toContain('bench-overflow');
    expect(await run(tails(56, 'text-shadow:0 18px 0 #c00')), 'a hard shadow cut').toContain('bench-overflow');
  });

  test('live text may stand on a picture that fills its place, and still collides at its edge or under it', async ({ page }) => {
    await toApp(page);
    const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const photo = (box: string, fit = 'object-fit:cover') => `<img id="photo" src="${pixel}" style="position:absolute;${box};${fit}">`;
    const run = async (body: string, value?: string) => {
      const { ok, errors, warnings } = await judged(page, { body, fields: value ? name.map((f) => ({ ...f, value })) : name });
      return { ok, errors: rules(errors), about: [...errors, ...warnings].filter(({ message }) => message.includes('photo')).map(({ rule }) => rule) };
    };
    const full = 'left:0;top:0;width:1920px;height:1080px';
    const text = line('f0', 'left:200px;top:800px', 'Alpha');
    expect(await run(photo(full) + text), 'behind the text, over the whole frame').toEqual({ ok: true, errors: [], about: [] });
    expect(await run(photo('left:-96px;top:-54px;width:2112px;height:1188px') + text), 'the same while it grows').toEqual({ ok: true, errors: [], about: [] });
    const card = (inner: string) => `<div style="position:absolute;left:150px;top:500px;width:900px;height:500px;overflow:hidden">${inner}</div>`;
    expect(await run(card(photo('left:-20px;top:-20px;width:940px;height:540px') + line('f0', 'left:50px;top:300px', 'Alpha'))), 'in a smaller place').toMatchObject({ ok: true, about: [] });
    const long = 'Alexandra Konstantopoulos Vandermeulen';
    const wrapped = `<div style="position:absolute;left:200px;top:700px;width:700px;font:48px/1.2 sans-serif;color:#fff"><span id="f0">${long}</span></div>`;
    expect((await run(photo(full) + wrapped, long)).about, 'a line that wraps').toEqual([]);
    const half = `<div style="position:absolute;left:960px;top:0;width:960px;height:1080px;overflow:hidden">${photo('left:-38px;top:-43px;width:1036px;height:1166px')}</div>`;
    expect((await run(half + wrapped, long)).about, 'half of the frame, slowly growing').toEqual([]);
    // What stays wrong.
    const spills = `<div id="f0" style="position:absolute;left:200px;top:700px;width:420px;white-space:nowrap;font:48px sans-serif;color:#fff">${long}</div>`;
    expect((await run(photo('left:150px;top:500px;width:500px;height:500px') + spills, long)).errors, 'a line longer than its box runs off it').toContain('bench-overlap');
    expect((await run(text + photo(full))).errors, 'over the text').toContain('bench-occluded');
    expect((await run(photo('left:260px;top:500px;width:900px;height:500px') + text)).errors, 'the text runs over its edge').toContain('bench-overlap');
    expect((await run(text + photo(`${full};opacity:.5`))).errors, 'over the text, see-through').toContain('bench-overlap');
    expect((await run(card(photo('left:0;top:0;width:1200px;height:500px')) + line('f0', 'left:1000px;top:700px', 'Alpha'))).errors, 'the text runs over the edge that shows').toContain('bench-overlap');
    expect((await run(photo('left:190px;top:790px;width:300px;height:80px', 'object-fit:contain') + text)).errors, 'a logo in the way').toContain('bench-overlap');
    expect((await run(card(photo('left:-300px;top:20px;width:600px;height:300px')) + text)).errors, 'cut by its place').toContain('bench-overflow');
  });

  test('a press is judged where its motion ends, and what stands wrong on the way is still found (#4640)', async ({ page }) => {
    await toApp(page);
    const found = async (body: string, next: string) => {
      const res = await judged(page, { body, next });
      return res.errors.filter((e) => /default field values/.test(e.message)).map((e) => e.rule);
    };
    const rest = line('b', 'left:200px;top:300px', 'Second line of text');
    const mover = line('a', 'left:200px;top:100px', 'First line of text');
    // Across the other line in 4 s, to a clear place: nobody calls that a collision.
    expect(await found(mover + rest, "gsap.to('#a', { y: 400, duration: 4, ease: 'none' });"), 'passes by').toEqual([]);
    // 4 s to a place on top of the other line: it was still on its way after 80 ms.
    expect(await found(mover + rest, "gsap.to('#a', { y: 200, duration: 4, ease: 'none' });"), 'ends on it').toContain('bench-overlap');
    // Lands on it, stands there for 4 s and leaves: seen, though nothing is left of it at rest.
    const visit = "gsap.timeline().to('#a', { y: 200, duration: 0.2 }).to('#a', { y: 0, duration: 0.2 }, 4.2);";
    expect(await found(mover + rest, visit), 'stands on it and leaves').toContain('bench-overlap');
    // The same visit on a panel that covers the line: one text at a time is read.
    const panel = '<div id="a" style="position:absolute;left:180px;top:80px;width:700px;height:100px;background:#c00">'
      + line('t', 'left:20px;top:20px', 'First line of text') + '</div>';
    expect(await found(rest + panel, visit), 'a panel covers the line').toEqual([]);
    // While the panel is wiped off, the line under it comes out bit by bit: that is a motion too.
    const wiped = "gsap.timeline().to('#a', { y: 200, duration: 0.2 }).to('#a', { clipPath: 'inset(0% 0% 0% 100%)', duration: 1.4, ease: 'none' }, 2).set('#a', { autoAlpha: 0 });";
    expect(await found(rest + panel.replace('style="', 'style="clip-path:inset(0% 0% 0% 0%);'), wiped), 'a panel wiped off the line').not.toContain('bench-overlap');
    // A thin timer bar that runs out in front of two lines on top of each other hides nothing.
    const bar = '<div id="bar" style="position:absolute;left:200px;top:324px;width:600px;height:6px;background:#c00;transform-origin:left"></div>';
    const timed = visit.replace(';', '') + ".to('#bar', { scaleX: 0, duration: 4.2, ease: 'none' }, 0);";
    expect(await found(mover + rest + bar, timed), 'a timer bar in front').toContain('bench-overlap');
    // Under a clear panel both are read, and that is a collision.
    expect(await found(rest + panel.replace('#c00', 'rgba(200,0,0,0.3)'), visit), 'a clear panel does not').toContain('bench-overlap');
    // An endless loop never ends: it is measured where it stands, as before.
    const loops = "gsap.set('#a', { y: 200 }); gsap.to('#a', { x: 4, duration: 1, yoyo: true, repeat: -1 });";
    expect(await found(mover + rest, loops), 'an endless loop').toContain('bench-overlap');
    // Half of the line sticks out from under the panel: that is no clean cover.
    const wide = (style: string) => panel.replace('width:700px', 'width:260px').replace('background:#c00', style).replace('left:20px;top:20px', 'left:20px;top:20px;font-size:20px');
    expect(await found(rest + wide('background:#c00'), visit), 'half covered').not.toEqual([]);
    // Two thirds of the line are covered for 4 s, an eighth of it from then on: the hold is the error.
    const block = '<div id="a" style="position:absolute;left:180px;top:80px;width:300px;height:100px;background:#c00"></div>';
    const eases = "gsap.timeline().to('#a', { y: 200, duration: 0.2 }).to('#a', { x: -230, duration: 0.2 }, 4.2);";
    expect(await found(rest + block, eases), 'covered less at rest').toEqual(['bench-occluded']);
    // A panel that lets the line through, in any way of writing its colour, and a transparent picture.
    for (const paint of ['background:rgba(200,0,0,0.9)', 'background:color-mix(in srgb, #c00 30%, transparent)',
      'background:linear-gradient(90deg, #c00, transparent)', 'opacity:0.7;background:#c00']) {
      expect(await found(rest + panel.replace('background:#c00', paint), visit), paint).toContain('bench-overlap');
    }
    expect(await found(rest + panel.replace('background:#c00', 'background:linear-gradient(90deg, #c00 50%, #00c 50%)'), visit), 'solid stripes').toEqual([]);
    // A transparent picture over it hides nothing.
    const clear = panel.replace('background:#c00', 'background:url(data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7)');
    expect(await found(rest + clear, visit), 'a transparent picture').toContain('bench-overlap');
    // A solid panel behind a line that takes no clicks is still behind it.
    const plate = '<div style="position:absolute;left:180px;top:280px;width:700px;height:100px;background:#00c"></div>';
    expect(await found(plate + (mover + rest).replaceAll('style="', 'style="pointer-events:none;'), visit), 'a panel behind the lines').toContain('bench-overlap');
    // It drifts and pulses while it stands there: still a hold.
    const drifts = "gsap.timeline().to('#a', { y: 200, duration: 0.2 }).to('#a', { scale: 1.03, opacity: 0.8, duration: 4 }).to('#a', { y: 0, scale: 1, opacity: 1, duration: 0.2 });";
    expect(await found(mover + rest, drifts), 'a slow zoom').toContain('bench-overlap');
    // Two texts that change places by fading are no collision.
    const both = line('a', 'left:200px;top:300px;opacity:0', 'First line of text') + rest;
    expect(await found(both, "gsap.to('#a', { opacity: 1, duration: 0.6, delay: 1.4 }); gsap.to('#b', { opacity: 0, duration: 0.6, delay: 1.4 });"), 'a cross-fade').toEqual([]);
    // A line parked below its mask is not seen, so it touches nothing.
    const parked = '<div style="position:absolute;left:200px;top:100px;width:600px;height:60px;overflow:hidden">' + line('a', 'left:0;top:200px', 'First line of text') + '</div>';
    expect((await found(parked + rest, "gsap.timeline().to('#a', { y: -200, duration: 0.4 }, 4);")).filter((r) => r === 'bench-overlap'), 'parked in its mask').toEqual([]);
  });

  test('what a self-leaving moment looked like is still said, and once (#4640)', async ({ page }) => {
    await toApp(page);
    const looks = async (next: string) => {
      const res = await judged(page, { next,
        body: line('b', 'left:200px;top:300px;background:#000;padding:10px', 'Second line of text')
          + '<div id="a" style="position:absolute;left:200px;top:500px;padding:20px;background:#777;visibility:hidden">'
          + '<div id="f0" style="white-space:nowrap;font-size:48px;color:#888">Goal for Kuusysi</div></div>',
        fields: [{ field: 'f0', ftype: 'textfield', title: 'Goal', value: 'Goal for Kuusysi' }] });
      return res.warnings.filter((w) => /Goal for Kuusysi.*against the surface behind it/.test(w.message)).length;
    };
    expect(await looks("gsap.timeline().set('#a', { autoAlpha: 1 }).set('#a', { autoAlpha: 0 }, 4);"), 'a banner that leaves by itself').toBe(1);
    expect(await looks("gsap.timeline().set('#a', { autoAlpha: 1 }).to('#b', { y: 40, duration: 4 });"), 'one that stays').toBe(1);
    expect(await looks("gsap.timeline().set('#a', { autoAlpha: 1 }).to('#f0', { color: '#fff', duration: 0.4 }, 3);"), 'one whose letters turn light later').toBe(1);
  });

  test('a graphic that stops the clock itself does not use up the time for its presses (#4640)', async ({ page }) => {
    await toApp(page);
    // Its first press stops halfway. The later one, with the long name, runs into the line beside it
    // after 5 s, stands there for a moment and goes back.
    const next = "window.n = (window.n || 0) + 1; if (window.n === 1) { gsap.to('#c', { x: 50, duration: 6 }); gsap.globalTimeline.pause(); }"
      + " else { gsap.globalTimeline.resume(); gsap.timeline().to('#a', { y: 200, duration: 0.2 }, 5).to('#a', { y: 0, duration: 0.2 }, 7.6); }";
    const res = await judged(page, { next, fields: name, body: line('a', 'left:200px;top:100px', '<span id="f0">Alpha</span>')
      + line('b', 'left:380px;top:300px', 'Second line of text') + line('c', 'left:200px;top:700px', 'Third line of text') });
    expect(rules(res.errors)).toEqual(['bench-stress']);
  });

  test('long values are judged on the way too, and an operator event as a Next (#4640)', async ({ page }) => {
    await toApp(page);
    const visit = "gsap.timeline().to('#a', { y: 200, duration: 0.2 }).to('#a', { y: 0, duration: 0.2 }, 4.2);";
    // Side by side with the sample text; doubled, the visitor runs into the line beside it. It has
    // the same words when it is back in its place.
    const alpha = line('a', 'left:200px;top:100px', '<span id="f0">Alpha</span>');
    const res = await judged(page, { body: alpha + line('b', 'left:380px;top:300px', 'Second line of text'), next: visit, fields: name });
    expect(rules(res.errors)).toEqual(['bench-stress']);
    // A margin moves it as well as a transform does.
    const pushed = "gsap.timeline().to('#a', { marginTop: 200, duration: 0.2 }).to('#a', { marginTop: 0, duration: 0.2 }, 4.2);";
    const margin = await judged(page, { body: alpha + line('b', 'left:380px;top:300px', 'Second line of text'), next: pushed, fields: name });
    expect(rules(margin.errors), 'by its margin').toEqual(['bench-stress']);
    // The same inside a box, which grows with the margin while the letters stay as they are.
    const boxed = alpha.replace('position:absolute;', '').replace('left:200px;top:100px', '');
    const inside = await judged(page, { body: `<div style="position:absolute;left:200px;top:100px;display:flow-root">${boxed}</div>` + line('b', 'left:380px;top:300px', 'Second line of text'), next: pushed, fields: name });
    expect(rules(inside.errors), 'by its margin, in a box').toEqual(['bench-stress']);
    // Another text of the same class that is fitted after it says nothing about it.
    const twins = await judged(page, { body: line('a', 'left:200px;top:100px', '<span class="name" id="f0">Alpha</span>')
        + line('b', 'left:380px;top:300px', '<span class="name">Second line of text</span>') + line('c', 'left:200px;top:700px', '<span class="name">Third line of text</span>'),
      next: `${pushed}gsap.set('#c', { fontSize: 48 });gsap.set('#c', { fontSize: 40, delay: 5 });`, fields: name });
    expect(rules(twins.errors), 'beside a twin that is fitted').toEqual(['bench-stress']);
    // The visitor is on its way home while another line is still too near the edge of the picture:
    // what is said of that line says nothing about the visitor.
    const homeward = "gsap.timeline().to('#a', { y: 200, duration: 0.2 }).to('#a', { y: 0, duration: 3, ease: 'none' }, 3);";
    const edge = await judged(page, { body: alpha + line('b', 'left:380px;top:300px', 'Second line of text') + line('c', 'left:10px;top:700px', 'Near the edge'), next: homeward, fields: name });
    expect(edge.errors.map((e) => e.message).join('\n')).toContain('overlap');
    // A panel that covers the end of the long name for 4 s and then slides, fades or is wiped away.
    for (const leaves of ["{ x: 900, duration: 0.2 }", "{ autoAlpha: 0, duration: 0.2 }", "{ clipPath: 'inset(0% 0% 0% 100%)', duration: 0.2 }"]) {
      const away = `gsap.timeline().set('#p', { x: 0, autoAlpha: 1, clipPath: 'inset(0% 0% 0% 0%)' }).to('#p', ${leaves}, 4.2);`;
      const covered = await judged(page, { next: away, fields: name,
        body: alpha + '<div id="p" style="position:absolute;left:335px;top:80px;width:300px;height:100px;background:#c00"></div>' });
      expect(rules([...covered.errors, ...covered.warnings]), leaves).toContain('bench-stress');
    }
    // The same when it only grows for a while, and so stands over its own place all the time.
    const grows = "gsap.timeline().to('#a', { scale: 3, transformOrigin: '0 0', duration: 0.2 }).to('#a', { scale: 1, duration: 0.2 }, 4.2);";
    const grown = await judged(page, { body: alpha + line('b', 'left:680px;top:180px', 'Second line of text'), next: grows, fields: name });
    expect(grown.errors.map((e) => e.message).join('\n')).toContain('overlap');
    const event = async (move: string) => {
      const anim = { version: 2, root: '.fx', speed: 1, steps: [{ name: 'In', duration: 0.1, ease: 'none', layers: {} }, { name: 'Out', duration: 0.1, ease: 'none', layers: {} }],
        machine: { groups: [{ id: 'main', initial: 'off', defaultPath: ['in', 'out'],
          states: [{ id: 'off', name: 'Off' }, { id: 'in', name: 'In' }, { id: 'out', name: 'Out' }],
          transitions: [{ from: 'off', to: 'in', trigger: 'lifecycle', event: 'play' }, { from: 'in', to: 'in', trigger: 'operator', event: 'goal' }, { from: 'in', to: 'out', trigger: 'lifecycle', event: 'stop' }] }] } };
      const js = `var NOACG_ANIM = ${JSON.stringify(anim)};window.noacgMachineState = function () { return { groups: { main: 'in' } }; };`
        + `window.noacgSnap = function () { gsap.killTweensOf('#a'); gsap.set('#a', { y: 0 }); };window.noacgDispatch = function () { ${move} };`;
      const out = await judged(page, { js, body: line('a', 'left:200px;top:100px', 'First line of text') + line('b', 'left:200px;top:300px', 'Second line of text') });
      return out.errors.filter((e) => /"goal" event/.test(e.message)).map((e) => e.rule);
    };
    expect(await event("gsap.to('#a', { y: 400, duration: 4, ease: 'none' });"), 'passes by').toEqual([]);
    expect(await event("gsap.to('#a', { y: 200, duration: 4, ease: 'none' });"), 'ends on it').toEqual(['bench-overlap']);
    expect(await event(visit), 'stands on it and leaves').toEqual(['bench-overlap']);
  });

  test('a graphic that never hides on stop trips bench-hidden', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(`(async () => { ${HELPERS}
      const tpl = fixture({
        html: doc('<div class="fx"><div style="position:absolute;left:200px;top:200px;font-size:40px;color:#fff;">Always on air</div></div>'),
        js: FIXTURE_JS.replace("window.stop = function () { document.querySelector('.fx').style.visibility = 'hidden'; };",
                               'window.stop = function () {};'),
      });
      return bench(tpl, { houseContract: false });
    })()`);
    expect(rules((res as { errors: { rule: string }[] }).errors)).toContain('bench-hidden');
  });

  test('a layer a step hid or moved off and the next Take leaves out trips bench-replay-state (#3212)', async ({ page }) => {
    // A reveal graphic: Next hides the "Waiting" placeholder. One play() never puts it back, so
    // the second Take airs without it; its twin's play() resets it and passes.
    await toApp(page);
    const [leaks, resets, slides] = (await page.evaluate(`(async () => { ${HELPERS}
      const html = doc('<div class="fx"><div id="wait" style="position:absolute;left:200px;top:200px;font-size:40px;color:#fff;">Waiting</div>' +
        '<div style="position:absolute;left:200px;top:400px;font-size:40px;color:#fff;">Score</div></div>');
      const hide = "window.next = function () { document.getElementById('wait').style.opacity = '0'; };";
      const leakJs = FIXTURE_JS.replace('window.next = function () {};', hide);
      // The twin also carries a clock that ticks between the two Takes: changed words on an
      // element still on screen are not gone.
      const resetJs = leakJs.replace("window.play = function () {", "window.play = function () { document.getElementById('wait').style.opacity = '1';") +
        "setInterval(function () { document.getElementById('clock').textContent = String(Date.now()); }, 50);";
      const clocked = html.replace('</div></body>', '<div id="clock" style="position:absolute;left:200px;top:600px;font-size:40px;color:#fff;">0</div></div></body>');
      return [
        await bench(fixture({ html, js: leakJs, settings: { steps: '2' } }), { houseContract: false }),
        await bench(fixture({ html: clocked, js: resetJs, settings: { steps: '2' } }), { houseContract: false }),
        // Next slides the placeholder off the canvas instead of fading it: still drawn, not seen.
        await bench(fixture({ html, js: FIXTURE_JS.replace('window.next = function () {};', "window.next = function () { document.getElementById('wait').style.left = '-2400px'; };"), settings: { steps: '2' } }), { houseContract: false }),
      ];
    })()`)) as { errors: { rule: string }[]; warnings: { rule: string; message: string }[] }[];
    expect(rules(leaks.errors)).not.toContain('bench-replay');
    const found = leaks.warnings.find((w) => w.rule === 'bench-replay-state');
    expect(found?.message).toContain('"Waiting"');
    expect(found?.message).not.toContain('"Score"');
    expect(rules(resets.warnings)).not.toContain('bench-replay-state');
    expect(slides.warnings.find((w) => w.rule === 'bench-replay-state')?.message, 'a layer left off canvas is gone too').toContain('"Waiting"');
  });

  test('a graphic that is only a drawing is on air when it is drawn, and off when it is not', async ({ page }) => {
    // No text and no image, only an inline SVG (the Join QR Code is that graphic): the entrance
    // and the replay see it, and one that never hides still trips bench-hidden. A graphic WITH
    // words is still judged by them: a drawing beside words that never reveal is no entrance.
    await toApp(page);
    const drawing = '<div class="fx"><svg style="position:absolute;left:200px;top:200px;width:240px;height:240px" viewBox="0 0 2 2"><path d="M0 0h1v1h-1z"/></svg></div>';
    const unrevealed = drawing.replace('</div>', '<div style="position:absolute;left:600px;top:200px;font-size:40px;color:#fff;opacity:0">Never revealed</div></div>');
    const [shown, stuck, empty, words] = (await page.evaluate(`(async () => { ${HELPERS}
      const stay = FIXTURE_JS.replace("window.stop = function () { document.querySelector('.fx').style.visibility = 'hidden'; };", 'window.stop = function () {};');
      return [
        await bench(fixture({ html: doc(${JSON.stringify(drawing)}), js: FIXTURE_JS }), { houseContract: false }),
        await bench(fixture({ html: doc(${JSON.stringify(drawing)}), js: stay }), { houseContract: false }),
        await bench(fixture({ html: doc(${JSON.stringify(drawing.replace('M0 0h1v1h-1z', ''))}), js: FIXTURE_JS }), { houseContract: false }),
        await bench(fixture({ html: doc(${JSON.stringify(unrevealed)}), js: FIXTURE_JS }), { houseContract: false }),
      ];
    })()`)) as { errors: { rule: string }[] }[];
    expect(rules(shown.errors)).not.toContain('bench-entrance');
    expect(rules(shown.errors)).not.toContain('bench-replay');
    expect(rules(stuck.errors)).toContain('bench-hidden');
    expect(rules(empty.errors), 'an svg with nothing drawn in it is not on air').toContain('bench-entrance');
    expect(rules(words.errors), 'a drawing does not stand in for words that never reveal').toContain('bench-entrance');
  });

  test('a graphic whose fields default empty is on air as its panel', async ({ page }) => {
    // The skill lets a default be empty. A lower third scaffolded with empty Name and Title shows
    // only its panel: that is on air, it comes off on stop, and it replays. A design that shows
    // nothing at all without its fields is told why, not sent to its animation code.
    await toApp(page);
    const fields = [{ field: 'f0', ftype: 'textfield', title: 'Name', value: '' }];
    const panel = '<div class="fx"><div style="position:absolute;left:120px;top:800px;padding:20px;background:#123"><span id="f0" style="font-size:48px;color:#fff"></span></div></div>';
    const bare = panel.replace('background:#123', 'background:transparent');
    // Declared but drawing nothing: a shadow and a gradient made of transparent colours.
    const ghost = panel.replace('background:#123', 'box-shadow:0 0 8px transparent;background-image:linear-gradient(transparent,transparent)');
    // The fixture data goes in as a value, not spliced into the evaluated source.
    await page.evaluate((input) => { (window as unknown as { __emptyDefaults: unknown }).__emptyDefaults = input; }, { fields, panel, bare, ghost });
    const [shown, stuck, empty, unpainted] = (await page.evaluate(`(async () => { ${HELPERS}
      const { fields, panel, bare, ghost } = window.__emptyDefaults;
      const stay = FIXTURE_JS.replace("window.stop = function () { document.querySelector('.fx').style.visibility = 'hidden'; };", 'window.stop = function () {};');
      return [
        await bench(fixture({ html: doc(panel), js: FIXTURE_JS, fields }), { houseContract: false }),
        await bench(fixture({ html: doc(panel), js: stay, fields }), { houseContract: false }),
        await bench(fixture({ html: doc(bare), js: FIXTURE_JS, fields }), { houseContract: false }),
        await bench(fixture({ html: doc(ghost), js: FIXTURE_JS, fields }), { houseContract: false }),
      ];
    })()`)) as { errors: { rule: string; message: string }[] }[];
    expect(rules(shown.errors)).not.toContain('bench-entrance');
    expect(rules(shown.errors)).not.toContain('bench-replay');
    expect(rules(shown.errors)).not.toContain('bench-preplay');
    expect(rules(stuck.errors), 'a panel that never hides is still on air').toContain('bench-hidden');
    expect(empty.errors.find((e) => e.rule === 'bench-entrance')?.message, 'nothing to see names the empty defaults')
      .toContain('default field values are empty');
    expect(rules(unpainted.errors), 'a transparent shadow or gradient paints nothing').toContain('bench-entrance');
  });

  test('update() that ignores a field trips bench-binding', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(`(async () => { ${HELPERS}
      const tpl = fixture({
        html: doc('<div class="fx"><span id="f0" style="position:absolute;left:200px;top:200px;font-size:40px;color:#fff;">Static</span></div>'),
        js: FIXTURE_JS.replace('window.update = function (data) {', 'window.update = function (data) { return; '),
        fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: 'Static' }],
      });
      return bench(tpl, { houseContract: false });
    })()`);
    expect(rules((res as { errors: { rule: string }[] }).errors)).toContain('bench-binding');
  });

  test('a script that looks for its elements while it loads in the head trips bench-runtime (#5254)', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(`(async () => { ${HELPERS}
      const tag = '<script src="js/template.js"></' + 'script>';
      const box = '<div class="fx"><div style="position:absolute;left:200px;top:200px;font-size:40px;color:#fff;">Plain graphic</div></div>';
      const observes = "new MutationObserver(function () {}).observe(document.querySelector('.fx'), { childList: true });";
      const remembers = "var box = document.querySelector('.fx'); window.play = function () { box.style.visibility = 'visible'; };";
      const waits = "document.addEventListener('DOMContentLoaded', function () {" + observes + "});";
      const dollar = "function money(n) { return '$' + n; }";
      const plays = async (js) => {
        const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
        const frame = document.createElement('iframe');
        await new Promise((done) => {
          frame.onload = done;
          frame.srcdoc = composeDocument(fixture({ html: doc(box).replace('</head>', tag + '</head>'), js: FIXTURE_JS + js }));
          document.body.appendChild(frame);
        });
        return { ok: typeof frame.contentWindow.play === 'function', errors: [] };
      };
      const run = (head, js, end = '') => bench(fixture({ html: doc(box + end).replace('</head>', head + '</head>'), js: FIXTURE_JS + js }), { houseContract: false });
      return {
        observes: await run(tag, observes),
        remembers: await run(tag, remembers),
        // What the head says after the script is not there yet when it runs.
        tooEarly: await run(tag + '<script>window.named = {};</' + 'script>', 'window.named.x = 1;'),
        afterIt: await run('<script>window.named = {};</' + 'script>' + tag, 'window.named.x = 1;'),
        // The same scripts where the elements exist, and one whose text holds a closing tag.
        atEnd: await run('', observes, tag),
        deferred: await run(tag.replace(' src', ' defer src'), observes),
        module: await run(tag.replace(' src', ' type=module src'), observes),
        moduleSpaced: await run(tag.replace(' src', ' type = "module" src'), observes),
        // It fails in the head and runs again at the end, where it works.
        twice: await run(tag, observes, tag.replace('.js', '.js?v=2')),
        inComment: await run('<!-- ' + tag + ' -->', observes),
        waits: await run(tag, waits + "var closing = '</body></head>';"),
        styled: await bench(fixture({ html: doc(box).replace('</head>', tag + '</head>'), js: FIXTURE_JS, css: '.fx { visibility: hidden; } /* before </head> */' }), { houseContract: false }),
        plain: await run(tag, ''),
        dollar: await run(tag, dollar),
        dollarInPreview: await plays(dollar),
      };
    })()`) as Record<string, { ok: boolean; errors: { rule: string; message: string }[] }>;
    for (const name of ['observes', 'remembers']) {
      const said = res[name].errors.filter((e) => e.rule === 'bench-runtime').map((e) => e.message).join(' ');
      expect(said, name).toContain('js/template.js loads in the <head>');
    }
    expect(rules(res.tooEarly.errors)).toContain('bench-runtime');
    for (const name of ['afterIt', 'atEnd', 'deferred', 'module', 'moduleSpaced', 'twice', 'inComment', 'waits', 'styled', 'plain']) expect(res[name].errors, name).toEqual([]);
    // A dollar sign before a quote reaches the page as written, here and in the preview (#5328).
    expect(res.dollar.errors).toEqual([]);
    expect(res.dollarInPreview.ok).toBe(true);
  });

  test('the house editability contract is enforced by default and waivable for imports', async ({ page }) => {
    await toApp(page);
    const res = await page.evaluate(`(async () => { ${HELPERS}
      const tpl = fixture({
        html: doc('<div class="fx"><div style="position:absolute;left:200px;top:200px;font-size:40px;color:#fff;">Plain graphic</div></div>'),
        js: FIXTURE_JS,
      });
      const strict = await bench(tpl);
      const waived = await bench(tpl, { houseContract: false });
      return { strict, waived };
    })()`);
    const { strict, waived } = res as {
      strict: { errors: { rule: string }[] };
      waived: { ok: boolean; errors: { rule: string }[] };
    };
    expect(rules(strict.errors)).toContain('bench-editability');
    expect(rules(waived.errors)).not.toContain('bench-editability');
    expect(waived.ok).toBe(true);
  });
});

test.describe('design adjustments', () => {
  test('an aggressively adjusted grounded assembly still passes the bench', async ({ page }) => {
    test.setTimeout(60_000);
    await toApp(page);
    const res = await page.evaluate(`(async () => { ${HELPERS}
      const { specToTemplate } = await __noacgImport('/src/ai/designSpec.ts');
      const { applyDesignAdjustments } = await __noacgImport('/src/ai/designAdjust.ts');
      const spec = {
        fit: 'catalog', reason: 'test', name: 'Adjusted Strap',
        summary: 'test', category: 'lower-third', variantId: 'lt01',
        lines: [{ title: 'Name', sample: 'Ada Lovelace' }, { title: 'Title', sample: 'Chief Analyst' }],
        typography: { scaleRatio: 2.4, headingWeight: 'black', tracking: 'wide', kickerCase: 'caps' },
        density: 'airy', alignment: 'center',
        shape: { corner: 'round', accentForm: 'none', panel: 'none' },
      };
      const assembled = specToTemplate(spec);
      const adjusted = applyDesignAdjustments(assembled.template, spec);
      const res = await bench(adjusted);
      return { ok: res.ok, errors: res.errors, changed: adjusted.css !== assembled.template.css };
    })()`);
    const { ok, errors, changed } = res as { ok: boolean; errors: { rule: string; message: string }[]; changed: boolean };
    expect(changed).toBe(true); // the parameters genuinely reshaped the CSS
    expect(errors, JSON.stringify(errors, null, 2)).toEqual([]);
    expect(ok).toBe(true);
  });
});
