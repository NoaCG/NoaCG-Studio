// WHICH NAMED FONTS A PACKAGE DOES NOT CARRY. The browser says nothing about one: it draws the
// text in a fallback, on the machine that checks the graphic as well as the one that airs it, so
// the widths every fit check measures are the wrong face's too.

import type { SpxTemplate } from '../model/types';
import { FONTS, fontFaceCss } from '../model/fonts';
import type { ValidationIssue } from './validateTemplate';

/** Names that ask the machine for a kind of face rather than name one. */
const GENERIC = /^(?:(?:ui-)?(?:sans-serif|serif|monospace|rounded)|system-ui|-apple-system|blinkmacsystemfont|cursive|fantasy|math|emoji|fangsong|)$/i;

/** Elements whose own words are never drawn, a field a script only reads among them. */
const NEVER_DRAWN = 'script, style, title, desc, metadata, template, noscript, .noacg-data-source, .noacg-data-source *';

/** The family a stack leads with, or null where it leads with a generic name. */
function leadFamily(stack: string): string | null {
  const lead = (/^\s*(?:"([^"]*)"|([^,]*))/.exec(stack) ?? []).slice(1).find((part) => part !== undefined)?.trim() ?? '';
  return GENERIC.test(lead) ? null : lead;
}

/**
 * The families the graphic's text is set in that have no `@font-face` file, each once.
 *
 * The browser answers, on a copy of the page at rest in a frame that runs no script and fetches
 * nothing: variables, shorthands, nesting and overrides all come out as the one family each text
 * gets. A script may add an element or a class later, so a font rule that matches nothing yet is
 * asked too, on an element of its own.
 */
export function unshippedFonts(template: Pick<SpxTemplate, 'html' | 'css'> & Partial<Pick<SpxTemplate, 'assets'>>): string[] {
  const source = new DOMParser().parseFromString(template.html, 'text/html');
  source.querySelectorAll('script, link, meta, base, img, image, picture, video, audio, iframe, object, embed').forEach((el) => el.remove());
  // A face whose file is neither in the package nor one of ours ships nothing: its address is dropped.
  const carried = template.assets && new Set([...template.assets.map((a) => a.path), ...FONTS.flatMap((f) => fontFaceCss(f).match(/fonts\/[\w.-]+/g) ?? [])]);
  const styles = [template.css, ...Array.from(source.querySelectorAll('style'), (el) => el.textContent ?? '')];
  source.querySelectorAll('style').forEach((el) => el.remove());

  const absent = (address: string) => {
    const file = /^url\(\s*["']?(?:\.{1,2}\/)*(fonts\/[^"')?#]+)/i.exec(address)?.[1];
    // An address may spell a space as %20, where the package holds the plain name.
    return !!file && !!carried && !carried.has(file.trim()) && !carried.has(file.trim().replace(/%20/g, ' '));
  };

  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.style.cssText = 'position:fixed;left:-9999px;width:1920px;height:1080px;border:0;visibility:hidden';
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const view = frame.contentWindow! as Window & typeof globalThis;
    doc.replaceChild(doc.importNode(source.documentElement, true), doc.documentElement);
    // The browser's own default is a face too, and nobody named it.
    for (const css of [':root { font-family: sans-serif; }', ...styles]) {
      const el = doc.createElement('style');
      // An address keeps its place, which is what says a face has a file, and is never requested.
      el.textContent = css.replace(/url\((?:"[^"]*"|'[^']*'|[^)]*)\)/gi, (address) => (absent(address) ? 'local("")' : 'url(data:,)')).replace(/@import\s*(?:"[^"]*"|'[^']*')?[^;]*;?/gi, '');
      doc.head.append(el);
    }

    const shipped = new Set<string>();
    const used = new Map<string, string>();
    const note = (el: Element) => {
      const family = leadFamily(view.getComputedStyle(el).fontFamily);
      if (family && !used.has(family.toLowerCase())) used.set(family.toLowerCase(), family);
    };
    const drawn = (el: Element) => !el.matches(NEVER_DRAWN);
    for (const el of doc.body.querySelectorAll('*')) {
      if (drawn(el) && Array.from(el.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim())) note(el);
    }
    const walk = (rules: CSSRuleList) => {
      for (const rule of Array.from(rules)) {
        if (rule instanceof view.CSSFontFaceRule) {
          const family = leadFamily(rule.style.getPropertyValue('font-family'));
          if (family && /url\(/i.test(rule.style.getPropertyValue('src'))) shipped.add(family.toLowerCase());
          continue;
        }
        if (rule instanceof view.CSSKeyframesRule || rule instanceof view.CSSPageRule) continue;
        const { style, selectorText } = rule as CSSStyleRule;
        if (style && (style.getPropertyValue('font-family') || style.getPropertyValue('font'))) {
          const matched = selectorText ? Array.from(doc.querySelectorAll(selectorText)) : [];
          // An empty element a font is set on is a place a value is written later.
          for (const el of matched) if (drawn(el) && !el.childNodes.length) note(el);
          if (!matched.length) {
            const probe = doc.createElement('span');
            for (const property of Array.from(style)) {
              if (/^(?:--|font)/.test(property)) probe.style.setProperty(property, style.getPropertyValue(property));
            }
            const shorthand = style.getPropertyValue('font');
            if (shorthand) probe.style.setProperty('font', shorthand);
            doc.body.append(probe);
            note(probe);
            probe.remove();
          }
        }
        if ('cssRules' in rule) walk(rule.cssRules as CSSRuleList);
      }
    };
    for (const sheet of Array.from(doc.styleSheets)) walk(sheet.cssRules);
    return [...used].filter(([key]) => !shipped.has(key)).map(([, family]) => family);
  } finally {
    frame.remove();
  }
}

/** The name as a sentence can hold it: it comes from someone's file. */
const shown = (family: string) => family.replace(/[`"\s]+/g, ' ').trim();

/** `noacg validate`'s non-blocking finding for each family, and how to supply it. */
export function unshippedFontWarnings(template: Parameters<typeof unshippedFonts>[0]): ValidationIssue[] {
  return unshippedFonts(template).map((family) => ({
    rule: 'font-not-in-package',
    message: `"${shown(family)}" has no font file in this package, so a machine without it installed draws another font, with other widths. ${supplyFont(family)}`,
  }));
}

/** What the scaffold of an SVG says of each. */
export function unshippedFontNotes(template: Pick<SpxTemplate, 'html' | 'css'>): string[] {
  return unshippedFonts(template).map((family) => `The font "${shown(family)}" is not in this package. ${supplyFont(family)}`);
}

/** What an author does about it. The command is spelled out only for a name that is safe to paste
 *  into a shell. */
function supplyFont(family: string): string {
  const name = /^[\p{L}\p{N} _.-]+$/u.test(family) ? family : '<family>';
  return `Add it with \`noacg fonts add "${name}" <dir>\` if it is a Google font, or copy the file into fonts/ and declare it under this exact name with @font-face in css/template.css.`;
}
