// WHICH NAMED FONTS A PACKAGE DOES NOT CARRY. The browser says nothing about one: it draws the
// text in a fallback, on the machine that checks the graphic as well as the one that airs it, so
// the widths every fit check measures are the wrong face's too.

import type { SpxTemplate } from '../model/types';
import type { ValidationIssue } from './validateTemplate';

/** Names that ask the machine for a kind of face, or defer to another rule, rather than name one. */
const NOT_A_FAMILY = /^(?:(?:ui-)?(?:sans-serif|serif|monospace|rounded)|system-ui|-apple-system|blinkmacsystemfont|cursive|fantasy|math|emoji|fangsong|inherit|initial|unset|revert(?:-layer)?|)$/i;

/** The font stack a `font` shorthand ends with: names and variables, separated by commas. */
const STACK_NAME = String.raw`(?:"[^"]*"|'[^']*'|var\((?:[^()]|\([^()]*\))*\)|[a-z][\w-]*(?: [a-z][\w-]*)*)`;
const SHORTHAND_STACK = new RegExp(String.raw`(?:^|\s)(${STACK_NAME}(?:\s*,\s*${STACK_NAME})*)\s*$`, 'i');

/** The family a stack leads with, or null where it leads with a generic name. */
function leadFamily(stack: string): string | null {
  const lead = (/^\s*(?:"([^"]*)"|'([^']*)'|([^,]*))/.exec(stack) ?? []).slice(1).find((part) => part !== undefined)?.trim() ?? '';
  return NOT_A_FAMILY.test(lead) ? null : lead;
}

/** The families the graphic paints with and has no `@font-face` file for, as written, each once. */
export function unshippedFonts(template: Pick<SpxTemplate, 'html' | 'css'>): string[] {
  const doc = new DOMParser().parseFromString(template.html, 'text/html');
  const shipped = new Set<string>();
  const stacks: string[] = [];
  const variables = new Map<string, string[]>();
  const read = (style: CSSStyleDeclaration) => {
    // A `font` shorthand that holds a variable gives its text and no family of its own.
    stacks.push(style.getPropertyValue('font-family') || (SHORTHAND_STACK.exec(style.getPropertyValue('font'))?.[1] ?? ''));
    for (const property of Array.from(style)) {
      if (property.startsWith('--')) variables.set(property, [...(variables.get(property) ?? []), style.getPropertyValue(property)]);
    }
  };
  // An imported SVG's text states its own fonts. The page default behind it is not the artwork's.
  const artwork = doc.querySelector('svg.imported-design-art') !== null;
  const walk = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSFontFaceRule) {
        const family = leadFamily(rule.style.getPropertyValue('font-family'));
        if (family && /url\(/i.test(rule.style.getPropertyValue('src'))) shipped.add(family.toLowerCase());
        continue;
      }
      if (rule instanceof CSSStyleRule && !(artwork && /^(?:html|body)(?:\s*,\s*(?:html|body))*$/i.test(rule.selectorText))) read(rule.style);
      if ('cssRules' in rule) walk(rule.cssRules as CSSRuleList);
    }
  };
  for (const css of [template.css, ...Array.from(doc.querySelectorAll('style'), (el) => el.textContent ?? '')]) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    walk(sheet.cssRules);
  }
  for (const el of doc.querySelectorAll<HTMLElement | SVGElement>('[style], [font-family]')) {
    read(el.style);
    stacks.push(el.getAttribute('font-family') ?? '');
  }

  const missing = new Map<string, string>();
  const followed = new Set<string>();
  // `stacks` grows as a variable leads to the stacks declared for it.
  for (const stack of stacks) {
    const variable = /^\s*var\(\s*(--[\w-]+)\s*(?:,(.*)\))?/s.exec(stack);
    if (variable) {
      const [, property, fallback] = variable;
      if (!followed.has(property)) stacks.push(...(variables.get(property) ?? []));
      if (!variables.has(property) && fallback) stacks.push(fallback);
      followed.add(property);
      continue;
    }
    const family = leadFamily(stack);
    if (family && !shipped.has(family.toLowerCase()) && !missing.has(family.toLowerCase())) missing.set(family.toLowerCase(), family);
  }
  return [...missing.values()];
}

/** `noacg validate`'s non-blocking finding for each family, and how to supply it. */
export function unshippedFontWarnings(template: Pick<SpxTemplate, 'html' | 'css'>): ValidationIssue[] {
  return unshippedFonts(template).map((family) => ({
    rule: 'font-not-in-package',
    message: `"${family}" has no font file in this package, so a machine without it installed draws another font, with other widths. ${supplyFont(family)}`,
  }));
}

/** What an author does about it, in one sentence. */
export function supplyFont(family: string): string {
  return `Add it with \`noacg fonts add "${family}" <dir>\` if it is a Google font, or copy the file into fonts/ and declare it under this exact name with @font-face in css/template.css.`;
}
