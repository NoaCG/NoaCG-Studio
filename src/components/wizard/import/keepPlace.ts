// A reimport leaves a saved graphic where it stands and as large as it is. The import walk never asks
// for a place or a size, so what a fresh build says of them is a default and not an answer.

import { cssDeclarations, findRuleBody, setCssDeclaration } from '../../../blocks/edit';
import { getCssVariable, setCssVariable } from '../../../model/cssVars';
import type { SpxTemplate } from '../../../model/types';
import { PREFIX } from '../../../templates/importedDesign/shared';
import { artOf, parseHtml } from '../../../templates/importedDesign/reimport';

const ROOT = `.${PREFIX}`;
/** What the editor moves, resizes and turns. */
const BOX = `.${PREFIX}-box`;

const near = (a: number, b: number) => Math.abs(a / b - 1) < 0.005;

/** The drawing's shape, and how wide it is: as its box declares it and on the screen. NaN where that
 *  cannot be read, as in a width somebody wrote by hand. */
function sizeOf({ html, css, resolution }: SpxTemplate) {
  const [, , w, h] = (artOf(parseHtml(html))?.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const body = findRuleBody(css, BOX)?.body ?? '';
  const width = cssDeclarations(body).filter((d) => d.name === 'width').pop()?.value ?? '';
  const scale = Number(getCssVariable(css, 'scale') ?? NaN);
  const [, scaled, plain] = /^(?:calc\(\s*([\d.]+)px\s*\*\s*var\(--scale\)\s*\)|([\d.]+)px)$/.exec(width) ?? [];
  const shape = w / h;
  const shown = scaled ? Number(scaled) * scale : Number(plain ?? NaN);
  return { shape, width, scale, drawn: Number(scaled ?? NaN), shown, whole: near(shown, resolution.width) && near(shape, resolution.width / resolution.height) };
}

/** A rule's declarations for a `--scale` that became `by` times as large: what it multiplies shrinks. */
function rescaled(body: string, by: number): string {
  if (by === 1) return body;
  const multiplied = (name: string) => new RegExp(`var\\(${name}\\)\\s*\\*\\s*var\\(--scale`).test(body);
  return cssDeclarations(body).reverse().reduce((css, { name, value, start, end }) => {
    if (!value.includes('var(--scale') && !(name.startsWith('--') && multiplied(name))) return css;
    return css.slice(0, start) + value.replace(/(-?[\d.]+)px/g, (_, px: string) => `${+(Number(px) / by).toFixed(2)}px`) + css.slice(end);
  }, body);
}

/** `built` in the place and at the size of the graphic it is saved over. Artwork of another shape keeps
 *  them too, except to or from a drawing of the whole frame, whose place says nothing about the other. */
export function keepPlace(built: SpxTemplate, prior: SpxTemplate): SpxTemplate {
  if (built.resolution.width !== prior.resolution.width || built.resolution.height !== prior.resolution.height) return built;
  const [now, was] = [sizeOf(built), sizeOf(prior)];
  const same = near(now.shape, was.shape);
  if (!same && (now.whole || was.whole)) return built;
  // Everything placed on the artwork follows --scale, so that is what makes up for another export size.
  const size = same ? was.shown / now.drawn : was.scale;
  const scale = size > 0 ? +size.toFixed(4) : now.scale;
  const by = was.scale > 0 ? scale / was.scale : 1;
  let css = built.css;
  for (const selector of [ROOT, BOX]) {
    const [to, from] = [findRuleBody(css, selector), findRuleBody(prior.css, selector)];
    if (to && from) css = css.slice(0, to.start) + rescaled(from.body, by) + css.slice(to.end);
  }
  css = setCssDeclaration(css, BOX, 'width', now.width);
  return { ...built, css: setCssVariable(css, 'scale', String(scale)) };
}
