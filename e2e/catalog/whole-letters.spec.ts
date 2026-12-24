import { test, expect } from '@playwright/test';
import { toApp } from '../_bench';
import { ONLY_DESIGNS, SCOPE_NOTE } from '../_catalogScope';

// NO DESIGN CUTS A LETTER (#4242).
//
// A line slides out from behind a mask, and a mask that hides overflow cuts at the LINE BOX. Most
// faces draw the ring of Å and the tail of g a little outside it, so 357 of 555 designs shaved a
// name like "Åke Gjörgy" for as long as it was on air, with every gate green: the runtime bench
// compares the letters' body, cap line to baseline, on purpose. src/templates/shared/revealMask.ts
// holds the room the letters need; this measures that every design has it.
//
// Measured on the unplayed document, which already has its final layout, with the design's own
// default typeface: the ink of the test word against the nearest edge that cuts it vertically.

/** All four ways out of a line box: a ring, dots, and tails left and right. */
const WORD = 'ÅÖ gjpqy';
/** Share of the type size that may go: below this it is rounding, not a visible cut. */
const SLACK = 0.03;

/** Designs allowed to cut, with the reason. Checked in both directions below. */
const MAY_CUT: Record<string, string> = {
  card83: 'Stacked Words - three poster rows locked together: a whole ring lands on the row above',
};

/** The boxes credits roll through: they cut a line at both ends of the ride on purpose. */
const ROLL_WINDOW = '.credits, .credits-box';

test(`no design cuts the ring of Å or the tail of g${SCOPE_NOTE}`, async ({ page }) => {
  test.setTimeout(240_000);
  await toApp(page);
  const result = await page.evaluate(async ({ only, word, slack, roll }: { only: string[] | null; word: string; slack: number; roll: string }) => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const { clipBoxFor } = await __noacgImport('/src/validation/runtimeBench.ts');
    const queue = Object.values(CATALOG).flat().filter((v) => v && (!only || only.includes(v.id)));
    const measured: string[] = [];
    const cuts: { id: string; line: string; by: string; top: number; bottom: number }[] = [];
    let lines = 0;

    const worker = async () => {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px;border:0;opacity:0;pointer-events:none;';
      document.body.appendChild(frame);
      for (let variant = queue.shift(); variant; variant = queue.shift()) {
        const loaded = new Promise((resolve) => { frame.onload = resolve; });
        frame.srcdoc = composeDocument(variant.create({}));
        await loaded;
        const win = frame.contentWindow!;
        const doc = frame.contentDocument!;
        const texts = Array.from(doc.querySelectorAll<HTMLElement>('body *')).filter((el) =>
          !el.children.length && !/^(SCRIPT|STYLE)$/.test(el.tagName) && !el.closest('svg')
          && !el.classList.contains('noacg-data-source') && /[a-z]/i.test(el.textContent ?? ''));
        const write = () => texts.forEach((el) => { el.textContent = word; });
        write();
        void doc.body.offsetHeight;      // asks for the faces the word needs
        await doc.fonts.ready;
        write();                         // a ticking runtime may have written its own text meanwhile
        const pen = doc.createElement('canvas').getContext('2d')!;
        for (const el of texts) {
          const cs = win.getComputedStyle(el);
          if (!el.getClientRects().length || cs.writingMode !== 'horizontal-tb') continue;
          let top = -Infinity;
          let bottom = Infinity;
          let by = '';
          for (let box: HTMLElement | null = el; box && box !== doc.body; box = box.parentElement) {
            if (box.matches(roll)) continue;
            const s = win.getComputedStyle(box);
            const r = box.getBoundingClientRect();
            const before = [top, bottom];
            if (s.overflowY !== 'visible') {
              const room = s.overflowY === 'clip' ? parseFloat(s.getPropertyValue('overflow-clip-margin')) || 0 : 0;
              top = Math.max(top, r.top - room);
              bottom = Math.min(bottom, r.bottom + room);
            }
            const clip = clipBoxFor(box, s, r);
            if (clip) { top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom); }
            if (top > before[0] || bottom < before[1]) by = box === el ? 'itself' : String(box.className);
          }
          const mark = doc.createElement('span');
          mark.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
          el.append(mark);
          const baseline = mark.getBoundingClientRect().bottom;
          mark.remove();
          pen.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          const ink = pen.measureText(cs.textTransform === 'uppercase' ? word.toUpperCase() : word);
          const size = parseFloat(cs.fontSize);
          const over = (px: number) => Math.round((px / size) * 1000) / 1000;
          const cut = {
            top: over(top - (baseline - ink.actualBoundingBoxAscent)),
            bottom: over(baseline + ink.actualBoundingBoxDescent - bottom),
          };
          lines += 1;
          if (cut.top > slack || cut.bottom > slack) cuts.push({ id: variant.id, line: el.id || String(el.className), by, ...cut });
        }
        measured.push(variant.id);
      }
      frame.remove();
    };
    await Promise.all([worker(), worker(), worker()]);
    return { measured, cuts, lines };
  }, { only: ONLY_DESIGNS, word: WORD, slack: SLACK, roll: ROLL_WINDOW });

  // Never vacuous: a selector that stopped matching would otherwise pass with nothing measured.
  if (!ONLY_DESIGNS) {
    expect(result.measured.length).toBeGreaterThan(500);
    expect(result.lines).toBeGreaterThan(1000);
  }
  expect(
    result.cuts.filter((c) => !(c.id in MAY_CUT)),
    'These lines lose part of a letter (shares of the type size). Give the box that cuts them the '
      + 'room in src/templates/shared/revealMask.ts instead of a plain `overflow: hidden`.',
  ).toEqual([]);
  expect(
    Object.keys(MAY_CUT).filter((id) => result.measured.includes(id) && !result.cuts.some((c) => c.id === id)),
    'Listed in MAY_CUT but whole now: delete the entry.',
  ).toEqual([]);
});
