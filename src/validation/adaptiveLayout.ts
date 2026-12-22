// Measure one rendered graphic in output pixels. Never inspect the preview host's scaling or
// mutate the live DOM. The same snapshots can be taken from the bench and a local catalog scan.
import { detectPrefix } from '../model/structure';
import type { SpxTemplate, SpxField } from '../model/types';
import { defaultData, stressData } from './stressValues';
import { typeFloorFor } from './typeFloor';
import type { ValidationIssue } from './validateTemplate';

type FieldSample = {
  text: string;
  x: number;
  y: number;
  proportions: number;
  effectivePx: number;
  fontPx: number;
};
type Layout = Map<string, FieldSample>;

const protectedField = (f: SpxField) =>
  f.ftype === 'number' || /\b(score|points|clock|timer|time|period)\b/i.test(f.title)
  || /^\s*[\d.,%+:-]+\s*$/.test(f.value);

// Hugs (especially lower thirds) can move their content when growing. A scoreboard cannot let
// an edit to a team move the score or the clock. Imported packages often have type "blank" even
// when their documented structure declares the actual category.
function fixedStage(template: SpxTemplate): boolean {
  return template.type === 'scoreboard' || template.type === 'esports-score'
    || template.css.includes('--stage-width:')
    || (template.type === 'blank' && detectPrefix(template.html) === 'scoreboard');
}

/** One extra probe only for fixed stages with a protected anchor. The normal stress pass
 *  changes the scores too, so comparing their positions there could blame a wider number. */
export function nameStressData(template: SpxTemplate): Record<string, string> | null {
  if (!template.fields.some(protectedField) || !fixedStage(template)) return null;
  const data = defaultData(template);
  const stress = stressData(template);
  let changed = false;
  for (const f of template.fields) {
    // Revealing an empty optional sponsor or detail row changes the layout
    // deliberately. The full stress pass covers it. Isolate growing labels here.
    if (f.ftype !== 'textfield' || protectedField(f) || !data[f.field]?.trim() || data[f.field] === stress[f.field]) continue;
    data[f.field] = stress[f.field];
    changed = true;
  }
  return changed ? data : null;
}

// A transform may live on a parent mask, on the text or on both. Compose first and measure the
// resulting basis vectors. Taking just matrix.a misreads a rotation as a horizontal squeeze.
// Translation and transform-origin do not affect either length. Non-affine projection, hidden
// content and moving targets cannot support a reliable comparison between two settled frames.
function axes(win: Window, el: Element): { x: number; y: number } | null {
  const gsap = (win as Window & { gsap?: { isTweening?: (target: Element) => boolean } }).gsap;
  let matrix = new DOMMatrix();
  for (let node: Element | null = el; node; node = node.parentElement) {
    const s = win.getComputedStyle(node);
    if (s.display === 'none' || s.visibility !== 'visible' || Number(s.opacity) < 0.1
      || node.getAnimations().some(a => a.playState === 'running') || gsap?.isTweening?.(node)) return null;
    const local = new DOMMatrix();
    if (s.rotate && s.rotate !== 'none') {
      // Computed angles are in degrees. Skip 3D rotations.
      if (!/^(?:z )?[-+.0-9e]+deg$/i.test(s.rotate)) return null;
      local.rotateSelf(parseFloat(s.rotate.replace(/^z /, '')));
    }
    if (s.scale && s.scale !== 'none') {
      const [x, y = x] = s.scale.split(' ').map(Number);
      local.scaleSelf(x, y);
    }
    if (s.zoom) local.scaleSelf(parseFloat(s.zoom) || 1);
    if (s.transform !== 'none') local.multiplySelf(new DOMMatrix(s.transform));
    // GSAP often writes a translate3d with zero depth. It is still an affine transform in XY.
    if (!local.is2D && (local.m13 || local.m23 || local.m31 || local.m32 || local.m14 || local.m24 || local.m34)) return null;
    matrix = local.multiply(matrix);
  }
  const x = Math.hypot(matrix.a, matrix.b), y = Math.hypot(matrix.c, matrix.d);
  return x > 0 && y > 0 && Number.isFinite(x + y) ? { x, y } : null;
}

export function captureLayout(win: Window, template: SpxTemplate, exempt: readonly Element[] = []): Layout {
  const result: Layout = new Map();
  if (win.document.fonts.status !== 'loaded') return result;
  for (const f of template.fields) {
    const root = win.document.getElementById(f.field);
    if (!root || exempt.some(e => e.contains(root))) continue;
    const rect = root.getBoundingClientRect();
    const text = root.textContent?.trim();
    if (!text || !rect.width || !rect.height) continue;
    // Some fields split their digits into spans or put the type on an inner element.
    const walker = win.document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let leaf = walker.nextNode();
    while (leaf && !leaf.textContent?.trim()) leaf = walker.nextNode();
    const el = leaf?.parentElement;
    if (!el || exempt.some(e => e.contains(el))) continue;
    const scale = axes(win, el);
    if (!scale) continue;
    const fontPx = parseFloat(win.getComputedStyle(el).fontSize);
    if (!(fontPx > 0)) continue;
    result.set(f.field, {
      text, x: rect.x, y: rect.y, proportions: scale.x / scale.y, effectivePx: fontPx * scale.y, fontPx,
    });
  }
  return result;
}

export function adaptiveLayoutWarnings(
  template: SpxTemplate, before: Layout, after: Layout,
  typeFloorPx = typeFloorFor(template.type === 'bug' ? 'corner-bug' : template.type),
): ValidationIssue[] {
  const warnings: ValidationIssue[] = [];
  const fixed = fixedStage(template);
  for (const f of template.fields) {
    const a = before.get(f.field), b = after.get(f.field);
    if (!a || !b) continue;
    const label = f.title ? f.field + ' (' + f.title + ')' : f.field;
    // Compare the design to itself. An authored condensed face or constant squash is not
    // additional compression from fitting longer copy. Both levels are advisory.
    const retained = b.proportions / a.proportions;
    if (retained < 0.9 - 1e-5) warnings.push({
      rule: 'bench-text-compression',
      message: label + ' retains only ' + Math.round(100 * retained) + '% of its original width relative to height with stress data'
        + (retained < 0.7 - 1e-5 ? ' (severe compression)' : '') + '. Allow room to wrap or use an approved shorter label.',
    });

    // A stressed font may shrink, and an authored transform can reduce the effective size even
    // at rest. Avoid duplicating an already-small unchanged CSS size reported by the type check.
    const below = (s: FieldSample) => s.effectivePx < typeFloorPx - 0.01;
    const sample = below(b) && (b.effectivePx < a.effectivePx - 0.01 || b.effectivePx < b.fontPx - 0.01)
      ? b : below(a) && a.effectivePx < a.fontPx - 0.01 ? a : null;
    if (sample) warnings.push({
      rule: 'bench-effective-size',
      message: label + ' renders at ' + Number(sample.effectivePx.toFixed(1)) + 'px after scaling '
        + (sample === b ? 'with stress data' : 'at its default') + ', below the ' + typeFloorPx + 'px minimum. Give it more room.',
    });

    const dx = b.x - a.x, dy = b.y - a.y;
    if (fixed && protectedField(f) && a.text === b.text && Math.max(Math.abs(dx), Math.abs(dy)) > 1) warnings.push({
      rule: 'bench-anchor-shift',
      message: label + ' moved ' + Math.round(Math.hypot(dx, dy)) + 'px while its value stayed unchanged with stress data. '
        + 'Reserve a fixed position for this field as other text grows.',
    });
  }
  return warnings;
}
