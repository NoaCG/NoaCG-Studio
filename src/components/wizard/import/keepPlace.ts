// A reimport leaves a saved graphic where it stands and as large as it is. The import walk never asks
// for a place or a size, so what a fresh build says of them is a default and not an answer.

import { cssDeclarations, findRuleBody, setCssDeclaration } from '../../../blocks/edit';
import { getCssVariable, setCssVariable } from '../../../model/cssVars';
import type { SpxTemplate } from '../../../model/types';
import { PREFIX } from '../../../templates/importedDesign/shared';
import { artOf, parseHtml } from '../../../templates/importedDesign/reimport';

const ROOT = `.${PREFIX}`;
const BOX = `.${PREFIX}-box`;

/** The drawing's shape, the width its box declares, and whether it covers the frame. */
function standing({ html, css, resolution }: SpxTemplate) {
  const [, , w, h] = (artOf(parseHtml(html))?.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const box = findRuleBody(css, BOX);
  const width = box ? cssDeclarations(box.body).filter((d) => d.name === 'width').pop()?.value : undefined;
  const root = findRuleBody(css, ROOT);
  const px = parseFloat(/^calc\(\s*([\d.]+)px/.exec(width ?? '')?.[1] ?? '') * parseFloat(getCssVariable(css, 'scale') ?? '');
  if (!(w > 0 && h > 0 && px > 0) || !width || !root) return null;
  const near = (a: number, b: number) => Math.abs(a / b - 1) < 0.005;
  return { shape: w / h, width, root, whole: near(px, resolution.width) && near(w / h, resolution.width / resolution.height), near };
}

/** `built` in the place and at the size of the graphic it is saved over. Artwork of another shape keeps
 *  them too, except to or from a drawing of the whole frame, whose place says nothing about the other. */
export function keepPlace(built: SpxTemplate, prior: SpxTemplate): SpxTemplate {
  const [now, was] = [standing(built), standing(prior)];
  if (!now || !was || built.resolution.width !== prior.resolution.width || built.resolution.height !== prior.resolution.height) return built;
  const same = now.near(now.shape, was.shape);
  if (!same && (now.whole || was.whole)) return built;
  let css = built.css.slice(0, now.root.start) + was.root.body + built.css.slice(now.root.end);
  css = setCssVariable(css, 'scale', getCssVariable(prior.css, 'scale') as string);
  if (same) css = setCssDeclaration(css, BOX, 'width', was.width);
  return { ...built, css };
}
