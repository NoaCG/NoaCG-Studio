import { dataFileScripts } from './dataFile';
import { prepareOutRuntime, preparePlacedTextOutput } from '../blocks/animMigration';
// Shared builder for SINGLE-FILE exports (CasparCG, H2R, HTML overlay): everything the graphic
// needs — CSS, GSAP, template JS, images, fonts — inlined into one .html so the file is
// plug-and-play with no sibling files at playout.
//
// "No sibling files" is the whole contract, so the bundled fonts have to be inlined here too:
// there is no fonts/ folder next to a CasparCG template to resolve url("fonts/…") against.
// See export/bundledFonts.ts.

import gsapSource from '../assets/gsap.min.js?raw';
import lottieSource from '../assets/lottie.min.js?raw';
import { inlineAssetRefs, isFontAsset, isImageAsset } from '../assets/assetUtils';
import { namedPicturesTag } from '../assets/namedPictures';
import { templateUsesLottie } from '../assets/lottieSupport';
import { inlineBundledFonts } from './bundledFonts';
import { fontLicenseComment, upgradeFontCss } from '../model/fonts';
import type { SpxTemplate } from '../model/types';
import { flexGapShimTag } from '../assets/flexGapSupport';
import { appendToBody, injectProjectFormatMeta } from './common';
import { wholePage } from '../model/externalRefs';
import { expandInset, expandInsetInMarkup } from '../assets/cssCompat';
import { inlineSounds } from './inlineSounds';

/** A script a single-file target runs after the template's own JS, in a tag of its own. */
export interface TargetScript {
  /** The tag's id, by which the import door (model/importTemplate.ts) leaves it out. */
  id: string;
  js: string;
}

/**
 * Build the single-file HTML: strip external refs, inline everything. `extraBodyScripts` are
 * appended AFTER the template's own JS, so a target can wrap the globals — e.g. CasparCG's XML
 * data shim or the overlay's autoplay block. Each is its own <script> tag with an id, never part
 * of the template's block: the import door moves that block into the JS pane, so a shim inside it
 * came back as the graphic's code and stacked one more copy on every round trip (issue #901).
 *
 * Async because the bundled font files are fetched from the app's own /fonts/ to be embedded;
 * a font that cannot be read fails the export rather than shipping a dangling reference.
 */
export async function composeSelfContainedHtml(
  template: SpxTemplate,
  extraBodyScripts: TargetScript[] = [],
): Promise<string> {
  template = { ...template, html: wholePage(template.html, template.name), js: preparePlacedTextOutput(prepareOutRuntime(template.js)), css: upgradeFontCss(template.css) };
  // Inline uploaded assets (images/foo.png -> data URL) in markup and styles.
  // `inset` becomes longhands: a CasparCG 2.3 loads this file into Chromium 71 (assets/cssCompat.ts).
  let html = expandInsetInMarkup(injectProjectFormatMeta(inlineAssetRefs(template.html, template.assets), template))
    // Drop the external stylesheet/script references — their contents go inline below.
    .replace(/<link\b[^>]*href=["'](?:\.\/)?(?:css\/|js\/)[^"']*["'][^>]*>\s*/gi, '')
    .replace(/<script\b[^>]*src=["'](?:\.\/)?(?:js\/|css\/)[^"']*["'][^>]*>\s*<\/script>\s*/gi, '');
  // Uploaded fonts are assets and are already substituted by the line below; whatever still
  // reads url("fonts/…") afterwards is a builder-bundled face, embedded here.
  const { css, embedded } = await inlineBundledFonts(expandInset(inlineAssetRefs(template.css, template.assets)));
  // A single-file export has nowhere to put a FONT_LICENSES.md, so when it carries font bytes
  // the licence rides along as a human-readable header — OFL §2's second permitted form.
  const licence = embedded.length > 0 || template.assets.some((a) => isFontAsset(a.path))
    ? `${fontLicenseComment('html')}\n`
    : '';

  const headInjection =
    licence +
    // A CasparCG 2.3 server loads this very file into a Chromium 71 that has no flex gap.
    `${flexGapShimTag()}\n` +
    // An operator page, a cue or a CasparCG command names a picture by its path in images/.
    (template.fields.some((f) => f.ftype === 'filelist') ? namedPicturesTag('noacg-named-pictures', template.assets.filter((a) => isImageAsset(a.path))) : '') +
    `<script>/* GSAP (bundled) — no internet needed at playout. */\n${gsapSource}</script>\n` +
    // The Lottie player inlines only when the graphic uses it; its animation JSON is
    // already a data: URL here (inlineAssetRefs above), so file:// playout works.
    (templateUsesLottie(template)
      ? `<script>/* Lottie player (bundled, MIT) — this graphic uses a Lottie animation. */\n${lottieSource}</script>\n`
      : '') +
    `<style>\n${css}\n</style>\n`;
  // A function, so a `$'` or `$&` in the stylesheet is not read as a pattern (#5328).
  html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, () => `${headInjection}</head>`) : headInjection + html;

  // The extra scripts get the same asset pass as the markup and the styles. The HTML overlay's
  // autoplay block BAKES the Data panel's values, and a filelist field's value is an asset path
  // — so without this the block calls update() on load with `images/logo.png` and overwrites the
  // data: URL that inlineAssetRefs just put in the markup. The logo painted on the first frame
  // and then vanished, with nothing in the console: a broken <img alt=""> over transparent video
  // is indistinguishable from an empty slot.
  // At the END of the body, so it lands after a receiver an earlier pass already appended - and
  // after anything that receiver's own text happens to contain (export/common.ts appendToBody
  // carries the incident). Each appended tag lands after the one before, so the order holds.
  const images = template.assets.filter((a) => !a.audio);
  html = appendToBody(html, `<script>\n${await inlineSounds(template)}\n</script>`);
  for (const { id, js } of [...dataFileScripts(template), ...extraBodyScripts]) {
    html = appendToBody(html, `<script id="${id}">\n${inlineAssetRefs(js, images)}\n</script>`);
  }
  return html;
}
