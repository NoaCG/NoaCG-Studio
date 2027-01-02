// Build a single runnable HTML document from a template, for the live preview iframe.
//
// In the editor the HTML references external files (css/template.css, js/template.js,
// js/gsap.min.js). Those don't exist inside an iframe srcdoc, so here we strip those local
// references and inline the CSS, the bundled GSAP, and the template JS instead. The exported
// package keeps the external references (the files are written to disk by the exporter).

import { BRAND_SLOT_TITLES } from '../model/brandSlot';
import { prepareOutRuntime, preparePlacedTextOutput } from '../blocks/animMigration';
import { upgradeSoundRuntime } from '../assets/productionSounds';
import { authoringCompositionCss } from '../model/compositionPlacement';
import { upgradeFontCss } from '../model/fonts';
import gsapSource from '../assets/gsap.min.js?raw';
import lottieSource from '../assets/lottie.min.js?raw';
import { flexGapShimTag } from '../assets/flexGapSupport';
import { soundBridgeJs } from '../assets/soundBridge';
import { inlineAssetRefs } from '../assets/assetUtils';
import { namedPicturesTag } from '../assets/namedPictures';
import { templateUsesLottie } from '../assets/lottieSupport';
import { settleGraphic, reportGraphicBox, measureGraphic } from './settleGraphic';
import { WALK_TO_REST_JS } from './walkToRest';
import {
  PREVIEW_CMD_TYPE,
  PREVIEW_STATE_TYPE,
  PREVIEW_PLAYHEAD_TYPE,
  PREVIEW_CMD_ERROR_TYPE,
  PREVIEW_HELD_TYPE,
  PREVIEW_READY_TYPE,
  PREVIEW_RESTYLED_TYPE,
  FRAME_HOLD_CAP_MS,
} from './previewProtocol';
import { killAllTimelines, resetGraphicInline, runSimCommand } from './simulatorRuntime';
import {
  CANVAS_CMD_TYPE,
  CANVAS_QUERY_TYPE,
  CANVAS_REPLY_TYPE,
  CANVAS_RECTS_TYPE,
  CANVAS_MARK,
} from './canvasControlProtocol';
import { COUNT_RECOVERY_JS } from '../model/countRecovery';
import { HIDDEN_TIME_JS } from '../assets/hiddenTime';
import { SETTLE_MOTION_JS } from '../assets/settleMotion';
import { SETTLE_PRESS_JS } from '../assets/settlePress';
import { COLOUR_UPDATE_JS } from '../assets/colourUpdate';
import { hasNamedPaints, namePaints } from '../blocks/paints';
import { matchesOf } from '../model/regexMatches';
import type { SpxTemplate } from '../model/types';
import { expandInset, expandInsetInMarkup } from '../assets/cssCompat';

// Shared output composition facade, also used by the deterministic render document.
export { preparePlacedTextOutput };

/** Remove <link>/<script> tags that point at local template files we will inline instead.
 *  (Exported: render/composeRenderDocument composes its own self-contained document.) */
export function stripLocalAssetTags(html: string): string {
  return html
    // <link rel="stylesheet" href="css/..."> and similar relative stylesheets
    .replace(/<link\b[^>]*href=["'](?:\.\/)?(?:css\/|js\/)[^"']*["'][^>]*>/gi, '')
    // <script src="js/..."></script> (gsap, template.js, any local js)
    .replace(/<script\b[^>]*src=["'](?:\.\/)?(?:js\/|css\/)[^"']*["'][^>]*>\s*<\/script>/gi, '');
}

/** Stands where the script goes until the document is put together (scriptInPlace). */
const SCRIPT_SLOT = '<!--noacg-template-js-->';

/** The html with the slot where its own tag runs js/template.js. Null where that is the end of the
 *  page, as the preview runs it: no tag (one in a comment is none), or one the browser holds back
 *  until the page is read. Two tags run the script twice, so neither place alone says what happens. */
function scriptPlace(html: string): { inHead: boolean; html: string } | null {
  const read = html.replace(/<!--[\s\S]*?-->/g, (comment) => ' '.repeat(comment.length));
  const tags = matchesOf(read, /<script\b[^>]*\ssrc=["'](?:\.\/)?js\/template\.js(?:\?[^"']*)?["'][^>]*>\s*<\/script>/gi);
  if (tags.length !== 1 || /\s(?:defer|async)\b|\stype\s*=\s*["']?\s*module\b/i.test(tags[0][0])) return null;
  const [{ 0: tag, index }] = tags;
  return { inHead: index < read.search(/<\/head>/i), html: html.slice(0, index) + SCRIPT_SLOT + html.slice(index + tag.length) };
}

/** What a document drawn again and again needs beside the runtime (`ComposeOptions.redrawn`), for the
 *  inside of the control script. The elements made since it was first drawn are noted for the snap's
 *  reset, as animRuntime.ts `noacgNoteAllInline` notes those that stood before: never what GSAP moved.
 *  An older saved runtime without notes is left as it is. And a clock held on air is held here. */
const REDRAWN_JS = `
  var stood = null;
  function noteStood() {
    stood = new WeakSet();
    var all = document.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) stood.add(all[i]);
  }
  function noteMade() {
    if (typeof noacgInlineNoted === 'undefined' || !noacgInlineNoted || typeof noacgInlineNames !== 'function' || typeof noacgAnimated === 'undefined') return;
    // An element update() has since replaced is let go.
    noacgInlineNoted = noacgInlineNoted.filter(function (element) { return element.isConnected || stood.has(element); });
    var all = document.querySelectorAll('[style]');
    for (var i = 0; i < all.length; i++) {
      var element = all[i];
      if (stood.has(element) || element.__noacgInline) continue;
      var note = document.createElement('i').style;
      note.cssText = element.getAttribute('style');
      if (element._gsap) noacgInlineNames(note).forEach(function (name) { if (noacgAnimated.test(name)) note.removeProperty(name); });
      if (!note.length) continue;
      element.__noacgInline = note.cssText;
      noacgInlineNoted.push(element);
    }
  }
  /* What PROGRAM's clocks hold is taken as it is. On air the press that held one came first, and here
     only its value comes: a match clock that runs here would run on from it, as from a correction, and
     a time last sent before would be passed over as a resend, by a debate board's pair too. */
  function holdClocks(data) {
    if (typeof debateSent !== 'undefined' && debateSent) debateSent = { a: null, b: null };
    if (typeof matchClockEl !== 'function' || typeof matchClockOriginOf !== 'function' || typeof stopMatchClock !== 'function') return;
    var el = matchClockEl();
    var value = el && JSON.parse(data)[el.id];
    if (value == null || matchClockOriginOf(String(value)) !== null) return;
    if (matchClockOriginOf(el.getAttribute('data-start') || '') !== null) return; // counts to a fixed instant
    stopMatchClock();
    matchClockSent = null; // the same plain time again is this time, not a resend
  }`;

/** Options for the live preview composition. */
export interface ComposeOptions {
  /** Only output documents opt in. Authoring and monitor compositions are silent. */
  sound?: 'program';
  soundQuiet?: boolean;
  /**
   * Run the template's script where its own tag loads it, as an exported HTML package does, instead
   * of at the end of the body. In the head no element exists yet, so a script that looks for one
   * while it loads fails there and nowhere else. The runtime bench only (#5254).
   */
  scriptInPlace?: boolean;
  /**
   * Authoring/pasteboard mode — the EDITOR PREVIEW ONLY. Render the canvas inset by this pad
   * (canvas px) inside a larger viewport so content positioned OUTSIDE the canvas (an
   * entrance that starts off the left edge) is still painted and reachable. Pad is a pure
   * editor-view concept: it never enters the template code, keyframes, or any persisted
   * state, and it is NEVER used by exports/renders/thumbnails (those use their own composers).
   */
  authoring?: { padX: number; padY: number };
  /**
   * Park the graphic at its settled on-air state from INSIDE the document, driving it with this
   * data (a JSON string, the shape `update()` takes) once and reporting the result back. Once
   * settled, the document also reports its own bounding box back to `parent`
   * (`{ type: 'spx-preview-box', x, y, w, h }`) — a caller that needs to frame on the graphic
   * (preview/frameGraphic.ts) reads that instead of a `contentDocument` read, which the iframe's
   * `sandbox="allow-scripts"` (no `allow-same-origin`) makes impossible from outside.
   *
   * For a one-shot preview — the moderation queue's look at a stranger's template, a Home card's
   * thumbnail, a wizard picker card — this is the whole recipe: without it, every graphic that is
   * hidden until `play()` would show as a black rectangle, on the one surface whose only job is
   * to LOOK at the thing. A preview that needs REPEATED control after that (play again, push new
   * data, fire an operator event) reaches for `liveControl` below instead; the two options
   * compose (WizardPreview and GraphicControlPage use `liveControl` alone and settle their first
   * frame with an explicit `'settle'`/`'play'` command instead, since here the data to settle
   * with can change after compose without rebuilding the document — see their own comments).
   */
  settleWithData?: string;
  /** With `settleWithData`: park the settle part of the way through the entrance instead of at
   *  its end, for a picker card (TemplateVariant.posterAt). Absent = the settled frame. */
  posterAt?: number;
  /**
   * Install a COMMAND CHANNEL inside the document instead of settling it once: the wizard's
   * persistent live preview (WizardPreview.tsx) needs to play/stop/update the SAME document
   * repeatedly (Replay, Out, a demo-text push) at times the parent can't predict, so a one-shot
   * settle isn't enough — but the template being previewed can be AI-generated or hand-imported
   * code, so the iframe still carries no `allow-same-origin` and the parent still can't reach in
   * directly.
   *
   * The document listens for the commands in preview/previewProtocol.ts's `PreviewCmd` union
   * (play/stop/next/update/settle/measure/dispatch/state) and calls the matching SPX or machine
   * function; a caller should send through that module's `postPreviewCmd`, not a raw
   * `postMessage`, so the wire shape can't drift. `'play'`, `'settle'` and `'measure'` reply with
   * the document's box exactly like `settleWithData` does, so a caller measuring for the
   * zoom-to-graphic framing never needs `contentDocument`; `'state'` replies with the machine's
   * pointers (`PreviewStateMessage`), for a caller polling what a state chip names and what greys
   * an event button. `'play'` and `'settle'` wait (capped) on `document.fonts.ready` first, so a
   * font choice shows whether the play/settle comes from the initial load or a later command.
   */
  liveControl?: boolean;
  /**
   * With `liveControl`: this document is drawn again and again by a settle and a snap, as PREVIEW
   * draws a graphic that is on air around the selected cue. The reset inside a snap puts back only
   * the inline styles noted before the first cue, which is right for an output, whose document meets
   * that reset only when it is new. Here `update()` has made elements since (a score's digit), and
   * theirs are noted before each snap, or they lose their size (#4825). A clock's held value
   * holds it, since the press that stopped it never comes here (#4828). PROGRAM and the outputs
   * never set this.
   */
  redrawn?: boolean;
  /**
   * The legacy simulator channel: play/stop/next/settle/scrub/snap,
   * distinct from `liveControl`'s plain commands because these prefer the house builder contract
   * (`buildInTimeline`/`buildOutTimeline`/`revealNextStep`) when the template has one, own
   * `window.__activeTl`/`__scrubTl` for a pushed playhead (`PreviewPlayheadMessage`, read by
   * StepTimeline/LegacyTimeline instead of polling `contentWindow`), and schedule the SPX `out`
   * auto-exit timer off the document's own `SPXGCTemplateDefinition` — none of which
   * WizardPreview/GraphicControlPage need. The command set (`'sim-play'`/`'sim-stop'`/
   * `'sim-next'`/`'sim-settle'`/`'scrub'`/`'snap'`, plus the plain `'update'`/`'dispatch'`/
   * `'state'` this option ALSO answers so the editor's iframe needs no other option turned on
   * for those) lives in preview/previewProtocol.ts's `PreviewCmd`; the composition itself is
   * preview/simulatorRuntime.ts's `runSimCommand`, serialized here for the same reason
   * `settleGraphic` is — it drives live GSAP timeline objects that cannot cross `postMessage`.
   */
  simulate?: boolean;
  /**
   * The legacy canvas direct-manipulation channel: hit-testing, live
   * drag/scale/rotate previews, and inline text editing, none of which fit `liveControl`'s
   * discrete commands — see preview/canvasControlProtocol.ts for the full design (a continuous
   * rect-push stream in place of per-pointermove hit-test queries, plus a small correlated
   * request/reply for the handful of reads a rect can't answer: a GSAP-resolved transform value,
   * an element's live text). This document tracks whatever selectors the `'track'` command names
   * and reports their rects every animation frame (`CanvasRectsMessage`) regardless of whether
   * anything is selected — hover hit-testing needs them too.
   */
  canvasControl?: boolean;
}

/**
 * Serialize one helper INTO a preview document, bound under BOTH names it can be called by.
 * Every `${fn.toString()}` in this file goes through here — that is the whole rule.
 *
 * `.toString()` hands back the function's source AS THE BUNDLER LEFT IT. Under `npm run dev`
 * Vite serves the original identifiers, so `killAllTimelines` is still spelled
 * `killAllTimelines`. A production build MINIFIES it to `Q` — and a SIBLING serialized function
 * that calls it (`runSimCommand` calls it four times) therefore carries `Q(...)` in its own
 * emitted source. Binding the helper only under the readable alias left `Q` undefined inside the
 * document, and composeDocument wraps every command in `try { … } catch (e) {}`, so the
 * `ReferenceError` went nowhere: on https://noacg.studio the editor stage never settled and
 * Play, Stop, Next, scrub and snap all did nothing, while dev was perfect. Reported 2026-08-27,
 * measured and fixed 2026-09-02; `scripts/check-preview-serialization.mjs` is the gate.
 *
 * So bind the BUNDLE's own name (`fn.name` — `killAllTimelines` in dev, `Q` in production) and
 * alias it to the readable name the hand-written code in these tags calls. Each tag runs inside
 * its own IIFE, so neither binding reaches the template's globals. The aliases are all
 * multi-character and a minifier hands out single characters, so an alias can never collide with
 * another helper's bundle name.
 */
function serializeHelper(fn: { name: string; toString(): string }, alias: string): string {
  const bound = fn.name || alias;
  const decl = `var ${bound} = ${fn.toString()};`;
  return bound === alias ? decl : `${decl}\n  var ${alias} = ${bound};`;
}

/** Inject inline <style>, GSAP, and the template JS into the document <head>/<body>. */
export function composeDocument(template: SpxTemplate, options: ComposeOptions = {}): string {
  template = { ...template, js: preparePlacedTextOutput(prepareOutRuntime(upgradeSoundRuntime(template.js))), css: upgradeFontCss(template.css) };
  // A document that can be told a style names its drawn colors, so an imported drawing takes one (blocks/paints.ts).
  const recoloured = !!options.liveControl && !options.authoring && !options.canvasControl && !options.simulate;
  if (recoloured) template = namePaints(template);
  // PREVIEW's redrawn document (`redrawn`) settles for every change and is never on air.
  const colourUpdates = recoloured && !options.redrawn && hasNamedPaints(template);
  // Inline uploaded assets (assets/foo.png -> data URL) so the preview renders media
  // without a server. The exported package keeps the relative paths + real files.
  // `inset` rewritten into longhands for CasparCG 2.3's Chromium 71, which drops it (assets/cssCompat.ts).
  const place = options.scriptInPlace ? scriptPlace(template.html) : null;
  let html = expandInsetInMarkup(stripLocalAssetTags(inlineAssetRefs(place?.html ?? template.html, template.assets)));
  const css = expandInset(inlineAssetRefs(options.authoring ? authoringCompositionCss(template.css, template.resolution) : template.css, template.assets));

  const { width, height } = template.resolution;

  // Base style: ensure the canvas is always exactly the right resolution even if the
  // template CSS doesn't set it (e.g. the blank template). Template CSS can override.
  const baseStyle = `html, body { width: ${width}px; height: ${height}px; overflow: hidden; }`;

  const styleTag = `<style id="spx-base-style">\n${baseStyle}\n</style>\n<style id="spx-inline-css">\n${css}\n</style>`;

  // Authoring/pasteboard mode (editor preview only, never exported): the iframe VIEWPORT is
  // grown to canvas + pad on every side by its host, so painting off-canvas content
  // requires a viewport larger than the canvas. This style — injected AFTER the template CSS
  // so it wins the cascade — insets the canvas by `pad` and stops the body from clipping.
  // `position: relative` is the least-invasive containing block: it keeps the root and every
  // absolutely-positioned descendant resolving against the canvas-sized body, so a 1920x1080
  // template lays out exactly as it does on air (verified by the pasteboard spike). No
  // transform/contain (would add a compositing layer) and no innerWidth shim — the residual
  // divergences (position:fixed, vw/vh, window.innerWidth reflecting the padded viewport) are
  // unused by the house px-based templates and stay honest rather than half-shimmed.
  const authoringStyleTag = options.authoring
    ? `<style id="spx-authoring-style">
html { overflow: hidden; }
body { position: relative; overflow: visible !important; margin: ${options.authoring.padY}px ${options.authoring.padX}px !important; }
</style>`
    : '';
  // Flex `gap` on an engine that lacks it (CasparCG 2.3.x renders on Chromium 71; flex gap is
  // 84): the shim puts the gap back as margins there and returns untouched everywhere else.
  // It rides in every composed document because this composer is what the output page airs
  // through, and the preview must lay out exactly what playout will (src/assets/flexGapShim.js).
  const flexGapTag = flexGapShimTag();
  const gsapTag = `<script id="spx-gsap">\n${gsapSource}\n</script>`;
  // The bundled Lottie player rides along ONLY when the template uses it (unlike GSAP,
  // which every template animates with) — see src/assets/lottieSupport.ts.
  const lottieTag = templateUsesLottie(template) ? `\n<script id="spx-lottie">\n${lottieSource}\n</script>` : '';
  const jsTag = `<script id="spx-template-js">\nwindow.noacgSoundMode = ${JSON.stringify(options.sound === 'program' ? 'program' : 'silent')};\nwindow.noacgSoundInitialQuiet = ${options.soundQuiet === true};\n${options.sound === 'program' ? soundBridgeJs(template.assets) : ''}\n${inlineAssetRefs(template.js, template.assets.filter(a => !a.audio))}\n</script>`;

  // Uploaded assets exist as in-memory data URLs, so an image path the template sets at RUNTIME
  // (update() writing an <img> src, a rebuild injecting <img src="images/...">) can't resolve
  // inside the srcdoc iframe.
  const assetShimTag = namedPicturesTag('spx-preview-assets', template.assets, options.liveControl);

  // Capture runtime errors and report them to the builder (for the validator / inline feedback).
  // Defined before the template JS so it also catches errors thrown there.
  const captureTag = `<script id="spx-error-capture">
window.onerror = function (message, source, lineno) {
  try { parent.postMessage({ type: 'spx-preview-error', message: String(message), line: lineno }, '*'); } catch (e) {}
  return false;
};
window.addEventListener('unhandledrejection', function (ev) {
  try { parent.postMessage({ type: 'spx-preview-error', message: String(ev.reason) }, '*'); } catch (e) {}
});
</script>`;

  // Preview-only: match the editor's color-scheme (styles.css :root). Chromium disables
  // iframe TRANSPARENCY when the embedder's and the iframe's color-schemes disagree — a
  // dark app around an undeclared (light) srcdoc would paint the stage opaque white.
  // Exported packages don't get this tag; playout servers control their own background.
  const colorSchemeTag = `<meta name="color-scheme" content="dark">`;

  // GSAP must load before the template JS. Put both at the end of <head> if possible. The
  // authoring style comes LAST so it overrides the template's own resetCanvasCss.
  const headInjection = `${colorSchemeTag}\n${assetShimTag}${flexGapTag}\n${gsapTag}${lottieTag}\n${styleTag}\n${authoringStyleTag ? `${authoringStyleTag}\n` : ''}`;
  // Every insertion is a function: in a replacement string the graphic's own `$'` or `$&` is a pattern (#5328).
  if (place?.inHead) {
    // What the script needs comes before it, and the rest of the head after it, as in the package.
    html = html.replace(SCRIPT_SLOT, () => `${headInjection}${SCRIPT_SLOT}`);
  } else if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, () => `${headInjection}</head>`);
  } else {
    html = headInjection + html;
  }

  // The settle bootstrap: the SHARED recipe (preview/settleGraphic.ts), serialized into the
  // document so it can run where the parent cannot reach. One definition, two places it executes.
  const settleTag = options.settleWithData
    ? `\n<script id="spx-settle">
(function () {
  ${serializeHelper(settleGraphic, 'settle')}
  ${serializeHelper(reportGraphicBox, 'report')}
  var run = function () {
    settle(window, ${JSON.stringify(options.settleWithData)}${typeof options.posterAt === 'number' ? `, ${JSON.stringify(options.posterAt)}` : ''});
    // A design that refits its text does it in a mutation observer, which answers after this task:
    // measured in it, the card would frame the box from before the refit.
    Promise.resolve().then(function () { report(window); });
  };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(run, run);
  else run();
})();
</script>`
    : '';

  // The live-control bootstrap (see ComposeOptions.liveControl): a command channel over
  // postMessage in place of contentWindow/contentDocument access. `waitFonts` mirrors the
  // fonts-ready cap the settle bootstrap folds into `run` above; here it gates every 'play'
  // (not just the first) since a Replay click should also show the chosen font, and awaiting an
  // already-resolved `fonts.ready` costs nothing observable.
  const liveControlTag = options.liveControl
    ? `\n<script id="spx-live-control">
(function () {
  ${serializeHelper(settleGraphic, 'settle')}
  ${serializeHelper(reportGraphicBox, 'report')}
  ${serializeHelper(measureGraphic, 'measureBox')}
  ${COUNT_RECOVERY_JS}
  ${SETTLE_MOTION_JS}
  ${HIDDEN_TIME_JS}${options.redrawn ? REDRAWN_JS : ''}
  ${WALK_TO_REST_JS}${colourUpdates ? `\n  ${COLOUR_UPDATE_JS}` : ''}
  /* The wait the queue stands on now, or null: is it over, and what ends it. A hidden page's timers run
     rarely, so a page that comes back ends a wait that is over itself (below), or an old command would
     play after its return. A wait that is not over yet goes on as on any page. */
  var queueWait = null;
  function waitUntil(at, end) {
    queueWait = { over: function () { return Date.now() >= at; }, end: end };
  }
  function waitFonts(cb) {
    if (document.fonts && document.fonts.ready) {
      var done = false;
      var go = function () { if (done) return; done = true; queueWait = null; inItsTime(cb); };
      waitUntil(Date.now() + 400, go);
      document.fonts.ready.then(go, go);
      setTimeout(go, 400);
    } else {
      cb();
    }
  }
  /* NO FONT GATES A FRAME. A web font requested during the first layout holds back this
     document's load, and the output stage keeps a frame hidden, with its commands queued, until
     load: a font request that never answers would keep the graphic off air for good. So a
     document that is fully parsed but still not loaded ${FRAME_HOLD_CAP_MS} ms later says what it
     is waiting for, and the stage releases it onto its fallback faces. Its scripts have all run
     by then; only subresources are outstanding. */
  function reportHeld() {
    if (document.readyState === 'complete') return;
    var fonts = [];
    if (document.fonts && document.fonts.forEach) {
      document.fonts.forEach(function (face) {
        var name = String(face.family).replace(/^["']|["']$/g, '');
        if (face.status === 'loading' && fonts.indexOf(name) < 0) fonts.push(name);
      });
    }
    try { parent.postMessage({ type: ${JSON.stringify(PREVIEW_HELD_TYPE)}, fonts: fonts }, '*'); } catch (e) {}
  }
  function armHold() { setTimeout(reportHeld, ${FRAME_HOLD_CAP_MS}); }
  /* READY'S OWN LOOK AT THIS DOCUMENT (previewProtocol.ts, PREVIEW_READY_TYPE): every declared font
     face asked to load - a face a hidden element names is otherwise not fetched until the first
     Take lays it out - and every image decoded, then what is left, answered once and capped at
     ${FRAME_HOLD_CAP_MS} ms so a font host that never answers cannot hold the answer back. It runs
     OUTSIDE the command queue: a Take arriving behind the warm pass must not wait for fonts. */
  function checkReady(warmError) {
    var audioError = null;
    var waits = [];
    if (document.fonts && document.fonts.forEach) {
      document.fonts.forEach(function (face) {
        if (face.status !== 'unloaded') return;
        try { waits.push(face.load().then(null, function () {})); } catch (e) {}
      });
      if (document.fonts.ready) waits.push(document.fonts.ready.then(null, function () {}));
    }
    var imgs = document.images ? Array.prototype.slice.call(document.images) : [];
    if (window.noacgSoundPrepare) waits.push(window.noacgSoundPrepare().catch(function (e) { audioError = String(e.message || e); }));
    imgs.forEach(function (img) {
      if (!img.getAttribute('src') || !img.decode) return;
      try { waits.push(img.decode().then(null, function () {})); } catch (e) {}
    });
    var sent = false;
    function answer() {
      if (sent) return;
      sent = true;
      if (window.noacgSoundStatus) audioError = window.noacgSoundStatus();
      var sounds = window.noacgSoundMode === 'program' && window.noacgSoundStats ? window.noacgSoundStats() : undefined;
      var failed = [];
      var loading = [];
      if (document.fonts && document.fonts.forEach) {
        document.fonts.forEach(function (face) {
          var name = String(face.family).replace(/^["']|["']$/g, '');
          if (face.status === 'error' && failed.indexOf(name) < 0) failed.push(name);
          if (face.status === 'loading' && loading.indexOf(name) < 0) loading.push(name);
        });
      }
      var broken = [];
      var pending = 0;
      imgs.forEach(function (img) {
        var src = img.getAttribute('src');
        if (!src) return;
        if (!img.complete) pending += 1;
        else if (!img.naturalWidth) broken.push(src.indexOf('data:') === 0 ? 'an embedded image' : String(src.split('/').pop()).slice(0, 60));
      });
      try {
        parent.postMessage({ type: ${JSON.stringify(PREVIEW_READY_TYPE)}, error: warmError || audioError, scriptError: warmError, fonts: { failed: failed, loading: loading }, images: { broken: broken, pending: pending }, sounds: sounds }, '*');
      } catch (e) {}
    }
    Promise.all(waits).then(answer, answer);
    setTimeout(answer, ${FRAME_HOLD_CAP_MS});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', armHold);
  else armHold();
  /* ONE COMMAND AT A TIME, IN ARRIVAL ORDER. 'play' and 'settle' wait on the fonts and every
     other command runs at once, so a burst that arrives together - a renderer's boot catch-up
     replaying update, play, then the operator's Select and Lock - used to run the two events
     BEFORE the entrance: the machine was still off, both were illegal, and the renderer came up
     on the question with the lock gone. A command that arrives while one is waiting now waits
     behind it. */
  var waiting = false;
  var backlog = [];
  function drain() {
    while (!waiting && backlog.length > 0) {
      var next = backlog.shift();
      if (next.cmd === 'late') { lateRows(next); continue; }
      /* A hidden page's animations stand still: they are brought to this command's own time first. */
      bringUp(next.arrived);
      inItsTime(function () { run(next); });
    }
    holdStill();
  }
  /* COMMANDS READ FROM THE LOG AFTER THEIR TIME (previewProtocol.ts 'late', #4619): all of one read
     in one task, so nothing between them is drawn. Only the fonts are waited for in real time, and
     before any of it. */
  var together = false;
  /* The faces the last style among them names are loaded first, beside the ones in use, or the first
     picture would be in the fallback face. applyStyle then takes that sheet over. Not where they end
     in an Out: nothing is drawn, and what is off air must not wait. */
  var ahead = null;
  function lookAhead(items) {
    var faces = '';
    var out = false;
    for (var i = 0; i < items.length; i++) {
      var cmd = items[i].cmd;
      if (cmd.cmd === 'style') faces = cmd.faces || '';
      else if (cmd.cmd === 'play' || cmd.cmd === 'stop') out = cmd.cmd === 'stop';
    }
    var sheet = document.getElementById('noacg-appearance-faces');
    if (ahead) { ahead.remove(); ahead = null; }
    if (out || !faces || (sheet && sheet.textContent === faces) || !document.fonts) return;
    var had = [];
    document.fonts.forEach(function (face) { had.push(face); });
    ahead = document.createElement('style');
    ahead.textContent = faces;
    (document.head || document.documentElement).appendChild(ahead);
    document.fonts.forEach(function (face) { if (had.indexOf(face) < 0) face.load().then(null, function () {}); });
  }
  function lateRows(msg) {
    function go() {
      together = true;
      var rest;
      try { rest = runLate(msg.items, function (item) { run(item.cmd); }, function () { return waiting; }); } finally { together = false; }
      if (rest.length) backlog.unshift({ cmd: 'late', items: rest });
    }
    lookAhead(msg.items);
    if (!document.fonts || document.fonts.status !== 'loading') return go();
    waiting = true;
    var done = false;
    function on() { if (done) return; done = true; queueWait = null; waiting = false; go(); drain(); }
    waitUntil(Date.now() + 400, on);
    document.fonts.ready.then(on, on);
    setTimeout(on, 400);
  }
  /* The page is hidden, or back (#4619, assets/hiddenTime.ts). Its own event, heard before its first
     new frame: what still waits runs now, each command at the time it came, and the animations come
     level with now. */
  document.addEventListener('visibilitychange', function () {
    if (pageHidden()) { if (stoodAt === null) leave(); return; }
    while (queueWait && queueWait.over()) queueWait.end();
    comeBack();
  });
  if (pageHidden()) leave();
  /* A STILL PREVIEW (previewProtocol.ts 'settle' with still, the wizard on a phone, #3159): the
     settled frame with the clock stopped. GSAP wakes its own ticker whenever anything new is
     tweened, a refit or an update included, so being still is a MODE that is restated after every
     command and once more after the settle has had a frame, never a one-off pause. A motion
     command (play, stop, next, dispatch) is the reader asking for motion and lets it go. */
  var still = false;
  /* An update's own motion (the wizard's stretch demo) runs until this instant before the hold
     comes back. */
  var thawUntil = 0;
  /* What the hold paused, so letting go restarts exactly that and never an animation the
     template itself had paused. */
  var heldTimeline = false;
  var heldAnims = [];
  /* A template's own timer can tween again (a clock, a countdown), which wakes GSAP's ticker:
     the hold is restated once a second for as long as the document is still. */
  var stillTimer = null;
  var thawTimer = null;
  function holdAfterFont() { setTimeout(holdStill, 0); }
  function holdStill() {
    if (!still || Date.now() < thawUntil) return;
    try {
      var g = window.gsap;
      if (g && g.globalTimeline && !g.globalTimeline.paused()) { g.globalTimeline.pause(); heldTimeline = true; }
      if (g && g.ticker) g.ticker.sleep();
    } catch (e) {}
    try {
      if (document.getAnimations) document.getAnimations().forEach(function (a) {
        if (a.playState === 'running') { a.pause(); if (heldAnims.indexOf(a) < 0) heldAnims.push(a); }
      });
    } catch (e) {}
  }
  function thaw() {
    try {
      var g = window.gsap;
      if (g && g.globalTimeline && heldTimeline) g.globalTimeline.resume();
      if (g && g.ticker) g.ticker.wake();
    } catch (e) {}
    heldTimeline = false;
    var anims = heldAnims;
    heldAnims = [];
    anims.forEach(function (a) { try { if (a.playState === 'paused') a.play(); } catch (e) {} });
  }
  function beginStill() {
    still = true;
    thawUntil = 0;
    if (stillTimer === null) {
      stillTimer = setInterval(holdStill, 1000);
      if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', holdAfterFont);
    }
    setTimeout(holdStill, 100);
  }
  function releaseStill() {
    if (!still) return;
    still = false;
    if (stillTimer !== null) {
      clearInterval(stillTimer);
      stillTimer = null;
      if (document.fonts && document.fonts.removeEventListener) document.fonts.removeEventListener('loadingdone', holdAfterFont);
    }
    thaw();
  }
  /* A MOTION THAT ENDS STILL (previewProtocol.ts 'play' and 'stop' with still, the phone's Replay
     and Out, #3337). The motion's length is read from what is running, never from the authored
     duration, which the interpreter treats as a floor: a credit roll measures its travel from the
     list and runs on. The motion goes still once nothing with an end is left to run, so the
     endless loops a graphic keeps after its entrance never hold it open; never before its after,
     so an entrance that starts late is not read as over. A motion that keeps finding more to run
     (a template that chains its own tweens) is settled and held at its within. */
  var endWatch = null;
  var endBound = null;
  function stopEndWatch() {
    if (endWatch !== null) clearInterval(endWatch);
    if (endBound !== null) clearTimeout(endBound);
    endWatch = null;
    endBound = null;
  }
  function endsStill() {
    stopEndWatch();
    beginStill();
    holdStill();
  }
  function watchEnd(ends) {
    stopEndWatch();
    var from = Date.now() + (Number(ends.after) || 0);
    endWatch = setInterval(function () { if (Date.now() >= from && !motionRunning()) endsStill(); }, 100);
    endBound = setTimeout(function () { settleOnAir(); endsStill(); }, Number(ends.within) || 0);
  }
  /* The latest finite end inside a timeline that reports GSAP's endless sentinel, at any depth:
     a part that is an endless loop of its own adds nothing. */
  function finiteEnd(tl) {
    var end = 0;
    var parts = tl.getChildren ? tl.getChildren(false, true, true) : [];
    for (var j = 0; j < parts.length; j++) {
      var part = parts[j];
      var total = part.totalDuration();
      if (!isFinite(total) || total >= 1e9) {
        if (!part.repeat || part.repeat() !== 0) continue;
        total = finiteEnd(part);
      }
      /* A part's own speed: slowed to a quarter, it takes four times as long here. */
      end = Math.max(end, part.startTime() + total / Math.abs(part.timeScale() || 1));
    }
    return end;
  }
  /* How far everything with an end has run, in milliseconds. Endless motion is left out: a drift or a
     pulse is what the graphic looks like at rest, so counting it would make a graphic that has arrived
     read as one still arriving. A timeline that also holds an endless child counts up to its last part
     with an end (finiteEnd), so a pause between two parts is not the end. A move about to start counts
     as moving; one further off (a graphic that takes itself out) is a wait.
     WHILE ANYTHING RUNS THE ANSWER IS -1, and motionNow gives the clock instead, so two answers always
     differ. A computer too busy to draw answers without a frame in between, and the same playhead twice
     would read as standing still halfway through a fade. */
  function finitePlayhead(gsap) {
    var sum = 0;
    var now = gsap.globalTimeline.time();
    var kids = gsap.globalTimeline.getChildren(false, true, true);
    for (var i = 0; i < kids.length; i++) {
      var kid = kids[i];
      var total = kid.totalDuration();
      var endless = !isFinite(total) || total >= 1e9;
      var end = endless && kid.getChildren ? finiteEnd(kid) : 0;
      if (endless && (!end || kid.repeat() < 0)) continue;
      var due = kid.startTime() - now;
      if (due > 0) {
        if (due <= 3 && !kid.paused() && !isTimer(kid) && !gsap.globalTimeline.paused()) return -1;
        continue;
      }
      var at = endless ? Math.min(kid.time(), end) : kid.totalTime();
      sum += Math.round(at * 1000);
      var speed = kid.paused() ? 0 : kid.timeScale();
      if (speed > 0 ? at < (endless ? end : total) : speed < 0 && at > 0) {
        if (!gsap.globalTimeline.paused()) return -1;
      }
    }
    return sum;
  }
  function motionNow() {
    var motion = 0;
    try {
      if (window.gsap) motion = finitePlayhead(window.gsap);
      if (motion < 0) return Date.now();
    } catch (e1) {}
    try {
      /* Chromium 71, which CasparCG 2.3.x embeds, has no getAnimations - GSAP is the engine
         there and this half simply reads 0. */
      var css = document.getAnimations ? document.getAnimations() : [];
      for (var i = 0; i < css.length; i++) {
        var timing = css[i].effect && css[i].effect.getComputedTiming ? css[i].effect.getComputedTiming() : null;
        if (timing && !isFinite(timing.endTime)) continue;
        if (css[i].playState === 'running') return Date.now();
        motion += Math.round(Number(css[i].currentTime) || 0);
      }
    } catch (e2) {}
    return motion;
  }
  /* Whether anything with an end is still running. GSAP reports a timeline holding an endless
     child at its 1e10 s sentinel (settleOnAir below): such a timeline runs until its finite parts
     have, and an endless loop of its own never counts, nor does a timer. A parked timeline is paused and does not count either. A
     reading that throws counts as running, and the bound ends it. */
  function motionRunning() {
    try {
      var g = window.gsap;
      var kids = g && g.globalTimeline && g.globalTimeline.getChildren ? g.globalTimeline.getChildren(false, true, true) : [];
      for (var i = 0; i < kids.length; i++) {
        var kid = kids[i];
        if (kid.paused()) continue;
        if (isTimer(kid)) continue;
        var total = kid.totalDuration();
        if (isFinite(total) && total < 1e9) {
          if (kid.totalTime() < total) return true;
        } else if (kid.repeat && kid.repeat() === 0) {
          if (kid.time() < finiteEnd(kid)) return true;
        }
      }
    } catch (e) { return true; }
    try {
      if (document.getAnimations) {
        var anims = document.getAnimations();
        for (var k = 0; k < anims.length; k++) {
          var a = anims[k];
          var endTime = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming().endTime : Infinity;
          if (isFinite(endTime) && a.playState === 'running') return true;
        }
      }
    } catch (e) { return true; }
    return false;
  }
  /* A SETTLED TAKE (obs-scenes OS1a R9), run in the same task as play(), so no frame of the entrance
     is ever drawn. A machine is snapped to the pose the Take reached, timers armed, which is how a
     restart puts a graphic back: its loops, clocks and rotations keep running. Without a machine,
     what has an end is jumped to where it first stands (assets/settleMotion.ts). */
  function settleOnAir() {
    try {
      var state = typeof window.noacgSnap === 'function' && typeof window.noacgMachineState === 'function' ? window.noacgMachineState() : null;
      if (state && state.groups) {
        window.noacgSnap(state.groups, { timers: true });
        /* The snap clears every inline style under the root, the data's own with them (a value's
           fitted size): the values go back on, as a restart's recovery restates them after its snap. */
        if (lastData != null && window.update) window.update(replayed());
        return;
      }
      settleMotion();
    } catch (e) {}
  }
  function afterFonts(cb) {
    if (together) return cb();
    waiting = true;
    waitFonts(function () {
      /* finally: a callback that throws must never leave every later command stuck behind it. */
      try { cb(); } finally {
        waiting = false;
        drain();
      }
    });
  }
  function stepOn() {
    try { window.next && window.next(); } catch (e) {}
  }
  /* Run cb once nothing with an end is left to run; the queue waits. ms bounds all the waits since the
     last Take together, so a long entrance may use the time the steps after it do not need. */
  var stepsUntil = 0;
  function afterMotion(ms, cb) {
    waiting = true;
    if (!stepsUntil) stepsUntil = Date.now() + ms;
    var until = stepsUntil;
    function go() {
      clearInterval(watch);
      queueWait = null;
      inItsTime(cb);
      waiting = false;
      drain();
    }
    /* Hidden: only as far as this wait needs, so what follows it starts at its own time. */
    function over() {
      /* The computer's clock was set back: bringUp measures anew from here. */
      if (stoodAt !== null && stoodAt > Date.now()) bringUp(Date.now());
      while (stoodAt !== null && stoodAt < Math.min(Date.now(), until) && motionRunning()) bringUp(Math.min(stoodAt + 50, Date.now(), until));
      return (stoodAt === null ? Date.now() : stoodAt) >= until || !motionRunning();
    }
    var watch = setInterval(function () { if (over()) go(); }, 50);
    queueWait = { over: over, end: go };
  }
  /* TYPE AND COLOUR (previewProtocol.ts 'style'). The variables go on documentElement, which no
     reset under the graphic's root wipes, and REPLACE the ones set before; the faces they name are
     declared in one stylesheet of this command's own. The queue waits while those faces load,
     capped as a Take's font wait is, then the graphic is refitted (below), but only when
     something that moves the text changed (the faces, the heading or numeric face, the heading
     weight): a colour moves nothing, and a fit replayed for it is work, or a credits roll
     re-rendered mid-air. THE LATEST-REQUEST GUARD: a load that completes after a newer style was
     applied does nothing, so a slow face never refits the graphic over the selection that
     replaced it. */
  var styleSeq = 0;
  var styleSet = [];
  var styleMetric = '||||'; /* the design's own: no faces, no type variables, no logo */
  var styleOwed = false;
  /* The values the graphic was last given: a design that fits in update() rather than on
     fonts.ready measured the fallback when its face came in after the 400 ms hold, so a late
     refit gives it the same values again. */
  var lastData = null;
  /* update() writes only the fields it is given and leaves the rest as they were, so the values
     the graphic holds are every update merged, oldest first: a one-field bump must not make a
     later replay forget the others. */
  function keepValues(values) {
    if (lastData == null) { lastData = JSON.stringify(values); return; }
    try {
      var cur = JSON.parse(lastData) || {};
      for (var k in values) if (Object.prototype.hasOwnProperty.call(values, k)) cur[k] = values[k];
      lastData = JSON.stringify(cur);
    } catch (e) {}
  }
  function keepData(json) {
    var values;
    try { values = JSON.parse(json); } catch (e) { lastData = json; return; }
    if (values && typeof values === 'object' && !Array.isArray(values)) keepValues(values);
    else lastData = json;
  }
  /* THE LOOK'S LOGO (previewProtocol.ts 'style' logo). It stands in for the design's own picture and
     nothing else: whatever is about to be written into the field, by an update, an event or a replay,
     is judged against the design's default, and only that default becomes the look's logo. So the
     template's own update() draws it, as if an operator had picked that file, and lastData keeps the
     values as they were given. A field set once is restated by every replay: the rest a Take
     returns to may be from before the logo came or went. */
  var logo = null;
  var logoField = null;
  function fieldNamed(field) {
    var fields = (window.SPXGCTemplateDefinition && window.SPXGCTemplateDefinition.DataFields) || [];
    for (var i = 0; i < fields.length; i++) if (fields[i] && fields[i].field === field) return fields[i];
    return null;
  }
  function ownPicture(field) {
    var known = fieldNamed(field);
    return known ? known.value : '';
  }
  /* The design's own place for the organisation's logo, as model/brandSlot.ts 'logoFieldOf' reads it. */
  function logoSlot(field) {
    var known = fieldNamed(field);
    var el = document.getElementById(field);
    return !!known && known.ftype === 'filelist' && ${JSON.stringify(BRAND_SLOT_TITLES)}.indexOf(String(known.title || '').trim().toLowerCase()) >= 0 &&
      !!el && el.tagName === 'IMG' && /-logo\\b/.test(el.getAttribute('class') || '');
  }
  /* A picture is named by its path in a value and stands inlined in the definition here
     (assets/namedPictures.ts): both read as the file itself. */
  function pictureFile(value) {
    var path = String(value == null ? '' : value).trim().replace(/^\\.\\//, '');
    var held = window.noacgPictures;
    return held && Object.prototype.hasOwnProperty.call(held, path) ? held[path] : path;
  }
  function pictureNow(value) {
    var own = ownPicture(logoField);
    var given = value === undefined ? own : value;
    return logo && pictureFile(given) === pictureFile(own) ? logo.data : given;
  }
  function dressValues(values, whole) {
    if (!logoField || !values || typeof values !== 'object' || Array.isArray(values)) return values;
    var has = Object.prototype.hasOwnProperty.call(values, logoField);
    if (!has && !whole) return values;
    var out = {};
    for (var k in values) if (Object.prototype.hasOwnProperty.call(values, k)) out[k] = values[k];
    out[logoField] = pictureNow(has ? values[logoField] : undefined);
    return out;
  }
  function dress(json, whole) {
    if (!logoField || typeof json !== 'string') return json;
    try { return JSON.stringify(dressValues(JSON.parse(json), whole)); } catch (e) { return json; }
  }
  /* The values the graphic holds, to give it again. */
  function replayed() { return dress(lastData != null ? lastData : '{}', true); }
  /* The logo came, changed or went: the field alone is written again, with what it holds. A look
     restored after the design was replaced can name a field that is now a text, a portrait or gone:
     it draws nothing. */
  function setLogo(next) {
    if (next && !logoSlot(next.field)) next = null;
    if ((logo ? logo.field + logo.data : '') === (next ? next.field + next.data : '')) return;
    var held = {};
    try { held = JSON.parse(lastData) || {}; } catch (e) {}
    var one = {};
    if (logo) one[logoField] = held[logoField] === undefined ? ownPicture(logoField) : held[logoField];
    logo = next;
    if (next) {
      logoField = next.field;
      one[logoField] = pictureNow(held[logoField]);
    }
    try { window.update && window.update(JSON.stringify(one)); } catch (e) {}
  }
  /* THE GRAPHIC AT REST: every element's inline style attribute (and an SVG element's transform
     attribute, where GSAP writes an SVG transform) as it stood just before the last Take, or the
     first command that animated it, once its values were in. Put back verbatim, never with GSAP's
     clearProps, which also wipes layout a design's own code wrote inline and will not write again
     for unchanged values (the Minute Rule's tick positions). The render runtime's probe reset is
     the same move (src/render/runtimeScript.ts). Null until something first animates the
     graphic: a freshly loaded document has nothing to clean. */
  var restStyles = null;
  function keepRest() {
    var all = document.body ? document.body.querySelectorAll('*') : [];
    restStyles = [];
    for (var i = 0; i < all.length; i++) {
      var svg = typeof SVGElement !== 'undefined' && all[i] instanceof SVGElement;
      restStyles.push([all[i], all[i].getAttribute('style'), svg ? all[i].getAttribute('transform') : undefined]);
    }
  }
  function putAttr(el, name, value) {
    if (value === null) el.removeAttribute(name);
    else el.setAttribute(name, value);
  }
  function backToRest() {
    for (var i = 0; i < restStyles.length; i++) {
      var el = restStyles[i][0];
      putAttr(el, 'style', restStyles[i][1]);
      if (restStyles[i][2] !== undefined) putAttr(el, 'transform', restStyles[i][2]);
      /* GSAP keeps its own copy of a transform; have it read the restored one. */
      if (el._gsap) el._gsap.uncache = 1;
    }
  }
  /* An event the template accepts writes its payload into the fields (animRuntime.ts
     noacgApplyPayload) after the update that set lastData, so a late refit would put the old
     values back: the values replayed take each applied payload in. A refused event applies none. */
  var payloadsKept = false;
  function keepPayloads() {
    if (payloadsKept || typeof window.noacgApplyPayload !== 'function') return;
    payloadsKept = true;
    var apply = window.noacgApplyPayload;
    window.noacgApplyPayload = function (payload) {
      if (lastData != null && payload && typeof payload === 'object') keepValues(payload);
      return apply.apply(this, [dressValues(payload)].concat(Array.prototype.slice.call(arguments, 1)));
    };
  }
  function applyStyle(msg) {
    keepPayloads();
    var seq = ++styleSeq;
    var given = msg.vars || {};
    var metric = [msg.faces || '', given['font-heading'] || '', given['font-numeric'] || '', given['display-weight'] || '', msg.logo ? msg.logo.data : ''].join('|');
    /* A refit a newer style overtook is still owed: its face may be the one now loading. */
    var refit = styleOwed || metric !== styleMetric;
    styleMetric = metric;
    styleOwed = refit;${colourUpdates ? '\n    if (refit) colourUpdate.owe();' : ''}
    var root = document.documentElement;
    for (var i = 0; i < styleSet.length; i++) root.style.removeProperty('--' + styleSet[i]);
    styleSet = [];
    var vars = msg.vars || {};
    for (var k in vars) {
      if (!Object.prototype.hasOwnProperty.call(vars, k) || typeof vars[k] !== 'string') continue;
      root.style.setProperty('--' + k, vars[k]);
      styleSet.push(k);
    }
    var sheet = document.getElementById('noacg-appearance-faces');
    if (msg.faces) {
      if (ahead && ahead.textContent === msg.faces) {
        if (sheet) sheet.remove();
        sheet = ahead;
        sheet.id = 'noacg-appearance-faces';
        ahead = null;
      }
      if (!sheet) {
        sheet = document.createElement('style');
        sheet.id = 'noacg-appearance-faces';
        (document.head || root).appendChild(sheet);
      }
      /* The same faces are not declared again: a fresh declaration is a fresh face, and an
         Update that only changes a colour would draw the fallback until it loaded. */
      if (sheet.textContent !== msg.faces) sheet.textContent = msg.faces;
    } else if (sheet) {
      sheet.parentNode.removeChild(sheet);
    }
    setLogo(msg.logo || null);
    var loads = [];
    /* A Take waits for the logo as it waits for a face, so its first frame has it. */
    if (logo) {
      var picture = new Image();
      picture.src = logo.data;
      loads.push(picture.decode().then(null, function () {}));
    }
    if (document.fonts && document.fonts.forEach) {
      document.fonts.forEach(function (face) {
        /* A face an earlier style started is waited for too: the faces are kept, not re-declared. */
        if (face.status === 'unloaded') { try { loads.push(face.load().then(null, function () {})); } catch (e) {} }
        else if (face.status === 'loading' && face.loaded) loads.push(face.loaded.then(null, function () {}));
      });
    }
    waiting = !together;
    var released = together;
    function release() {
      if (released) return;
      released = true;
      queueWait = null;
      waiting = false;
      drain();
    }
    if (!released) {
      waitUntil(Date.now() + 400, release);
      setTimeout(release, 400);
    }
    Promise.all(loads).then(function () {
      if (seq !== styleSeq) return release();
      styleOwed = false;
      var late = released && loads.length > 0;
      /* THE REFIT is the template's own update(), never its font-ready callbacks: a staged
         design's (templates/shared/stageFit.ts, 312 of the 325 that have one) is a one-time
         calibration that, run again, keeps one row of each reserve, and a credits roll's
         re-renders the roll. A face in by the time the hold lets go is fitted by the Update the
         style rides (or PREVIEW's settle on this answer); one that came later gets the last
         values again. A data update never starts a transition. */
      /* An appearance-only update (msg.alone, phase 3) has no Update riding with it: its refit runs
         now, with the values the graphic last took, never with an empty object. */
      if (refit && (late || msg.alone) && lastData != null) { try { window.update && window.update(replayed()); } catch (e) {} }
      try { parent.postMessage({ type: ${JSON.stringify(PREVIEW_RESTYLED_TYPE)}, seq: seq, refit: refit }, '*'); } catch (e) {}
      release();
    });
  }
  window.addEventListener('message', function (ev) {
    if (ev.source !== window.parent) return;
    var msg = ev.data;
    if (!msg || msg.type !== ${JSON.stringify(PREVIEW_CMD_TYPE)}) return;
    msg.arrived = Date.now();
    backlog.push(msg);
    drain();
  });
  ${SETTLE_PRESS_JS}
  function run(msg) {
    var moves = msg.cmd === 'play' || msg.cmd === 'stop' || msg.cmd === 'next' || msg.cmd === 'dispatch';
    if (moves || msg.cmd === 'settle') stopEndWatch();${options.redrawn ? '\n    if (!stood) noteStood();' : ''}
    if (moves) releaseStill();
    /* The rest a later Take returns to is the graphic before ANYTHING animated it, not only before
       a Take: an output that reloads mid-show snaps a graphic straight back on air, and the Out and
       Take after that must still come back to rest. */
    if (!restStyles && (msg.cmd === 'snap' || msg.cmd === 'dispatch' || msg.cmd === 'next' || msg.cmd === 'stop') &&
        typeof window.buildInTimeline === 'function') keepRest();
    if (msg.cmd === 'update') {
      if (still) {
        thaw();
        thawUntil = Date.now() + 1200;
        clearTimeout(thawTimer);
        thawTimer = setTimeout(holdStill, 1250);
      }
      if (msg.settle) settlePress();
      /* An update with no values (an appearance-only one, phase 3) merges nothing, so it leaves
         the values a refit gives the graphic as they were. */
      if (msg.data != null) keepData(msg.data);${options.redrawn ? '\n      try { holdClocks(msg.data); } catch (e) {}' : ''}
      ${colourUpdates ? 'if (msg.paint && colourUpdate.nothingNew(dress(msg.data))) return;\n      ' : ''}try { window.update && window.update(dress(msg.data)); } catch (e) {}
    } else if (msg.cmd === 'play') {
      stepsUntil = 0;
      afterFonts(function () {
        try {
          if (msg.data != null) keepData(msg.data);
          /* A TAKE AGAIN starts from the graphic at rest (#1618). This document stays loaded
             between cues, and an exit (an Out, or an event into an off state) can leave inline
             props the entrance never resets: a results board's Out fades the rows' container, its
             cascade entrance animates only the rows, and the second Take aired the header over an
             empty board. So the styles kept before the last Take go back, and the values the
             graphic holds are restated over them, as the editor's monitor does before every play
             (simulatorRuntime.ts sim-play). Only under the house builder contract, as there. */
          var builder = typeof window.buildInTimeline === 'function';
          if (builder && restStyles) {
            backToRest();
            /* A restatement that throws must not keep the Take off air. */
            try { window.update && window.update(replayed()); } catch (e) {}
          } else if (msg.data != null) {
            window.update && window.update(dress(msg.data));
          }
          if (builder) keepRest();
          window.play && window.play();
          if (msg.settled) settleOnAir();
        } catch (e) {}
        if (msg.still) watchEnd(msg.still);
        report(window);
      });
    } else if (msg.cmd === 'settle') {
      afterFonts(function () {
        if (msg.data != null) keepData(msg.data);
        /* A plain settle is no request for stillness: it lets go of one held before. */
        if (msg.still) beginStill();
        else releaseStill();
        if (msg.rest) noteTickers();
        settle(window, dress(msg.data));
        /* A graphic with no builder settles by PLAYING, so a still one jumps what has an end to it
           before the hold stops the clock on its first frame. */
        if (still && typeof window.buildInTimeline !== 'function') settleOnAir();
        /* An identified settle answers with the whole measurement (settleGraphic.ts measureGraphic). */
        if (typeof msg.id !== 'number') return report(window);
        var played = typeof window.buildInTimeline !== 'function' && typeof window.play === 'function';
        stoodBox = stoodPaint = null;
        if (msg.rest && played && motionRunning()) walkToRest(function () { answerBox(msg.id, played); });
        else answerBox(msg.id, played);
      });
    } else if (msg.cmd === 'stop') {
      var priorQuiet = window.noacgSoundQuiet === true;
      if (msg.sound === false && window.noacgSoundSetQuiet) window.noacgSoundSetQuiet(true);
      try { window.stop && window.stop(); } catch (e) {}
      if (msg.sound === false && window.noacgSoundSetQuiet) window.noacgSoundSetQuiet(priorQuiet);
      if (msg.still) watchEnd(msg.still);
    } else if (msg.cmd === 'next') {
      /* A step put back after a restart waits for what runs, as the operator did (previewProtocol.ts). */
      if (msg.settled) { stepOn(); settleOnAir(); }
      else if (msg.after) afterMotion(msg.after, stepOn);
      else stepOn();
    } else if (msg.cmd === 'dispatch') {
      /* Set and LEFT, never cleared after the call: noacgDispatch queues the event and the
         state's own calls fire a frame later, so clearing it here would put it back to null
         before the clock that needed it reads it. Every event rewrites it (to null when there
         is no instant), so it always reads as the most recent event's. */
      window.noacgEventAt = (typeof msg.at === 'number' && msg.at > 0) ? msg.at : null;
      keepPayloads();
      try { window.noacgDispatch && window.noacgDispatch(msg.event, msg.payload); } catch (e) {}
    } else if (msg.cmd === 'measure') {
      if (typeof msg.id === 'number') answerBox(msg.id);
      else report(window);
    } else if (msg.cmd === 'warm') {
      /* THE WARM PASS (previewProtocol.ts 'warm'): the update runs HERE, in the queue, so a Take
         sent after it lands after it and airs its own values; what it threw is part of the answer,
         which a plain 'update' swallows. */
      var warmError = null;
      if (msg.data != null) {
        keepData(msg.data);
        try { window.update && window.update(dress(msg.data)); } catch (e) { warmError = String((e && e.message) || e); }
      }
      checkReady(warmError);
    } else if (msg.cmd === 'sound-quiet') {
      if (window.noacgSoundSetQuiet) window.noacgSoundSetQuiet(msg.on);
    } else if (msg.cmd === 'offair') {
      if (window.noacgSoundSetQuiet) window.noacgSoundSetQuiet(msg.on);
      /* OFF AIR, FROM THE INSIDE (previewProtocol.ts's 'offair'): the root paints transparent
         and everything under it keeps running at the frame rate it would have on air. Set as
         important so a template's own root rule cannot win, and REMOVED to come back, which
         leaves any opacity the template itself set exactly as it was. */
      if (msg.on) document.documentElement.style.setProperty('opacity', '0', 'important');
      else document.documentElement.style.removeProperty('opacity');
    } else if (msg.cmd === 'style') {
      applyStyle(msg);
    } else if (msg.cmd === 'snap') {
      // Recovery semantics (docs/CLOUD_PLAYOUT.md §3): the output renderer restores a live
      // graphic's pose instantly — timers arm unless the sender says otherwise, exactly like
      // the exported receivers' noacgSnap path.${options.redrawn ? '\n      try { noteMade(); } catch (e) {}' : ''}
      try {
        window.noacgSnap && window.noacgSnap(
          msg.assignments || null,
          { timers: msg.timers !== false, awards: msg.awards, lit: msg.lit }
        );
      } catch (e) {}
      /* A countdown goes on from where it was, never from its full length (#4174). */
      try { noacgCountBack(msg.count); } catch (e9) {}
    } else if (msg.cmd === 'state') {
      /* EVERY ASK IS ANSWERED, whatever any one question does. Each part has its own try/catch
         and the reply is sent outside all of them: a template whose noacgMachineState() throws
         used to answer NOTHING, and the renderer's catch-up walk reads an unanswered ask as a
         graphic it cannot call still - one such template would hold a boot off air for the
         whole ceiling. */
      var s = null;
      try { s = window.noacgMachineState ? window.noacgMachineState() : null; } catch (e1) {}
      /* WHICH VALUES DID NOT FIT (previewProtocol.ts's PreviewStateMessage.overflow). */
      var over = null;
      try { over = window.noacgTextOverflow ? window.noacgTextOverflow() : null; } catch (e2) {}
      /* …whether a NEWER LIST WAITS for the next take (PreviewStateMessage.waits)… */
      var waits = false;
      try { waits = window.noacgCreditsWaiting === true; } catch (e6) {}
      /* …and, while it waits, the list held on air under its field (PreviewStateMessage.held). */
      var held = null;
      try {
        if (waits && typeof window.noacgCreditsHeld === 'string' && window.noacgFieldFor) {
          /* The list's role, CREDITS_FIELD_ROLE (templates/behaviours/credits.ts). */
          var heldField = window.noacgFieldFor('credits', null);
          if (heldField) { held = {}; held[heldField] = window.noacgCreditsHeld; }
        }
      } catch (e8) {}
      /* …the count of a countdown under way (PreviewStateMessage.count)… */
      var count = null;
      try { count = noacgCountNow(); } catch (e10) {}
      /* …and HOW FAR ITS ANIMATIONS HAVE RUN (PreviewStateMessage.motion). Two equal readings mean
         nothing with an end moved, which is what the output renderer waits for before ending a
         hidden boot catch-up so a replayed exit never finishes on air. */
      try {
        parent.postMessage({ type: ${JSON.stringify(PREVIEW_STATE_TYPE)}, state: s, overflow: over, waits: waits, held: held, count: count, motion: motionNow() }, '*');
      } catch (e5) {}
    }
  }
})();
</script>`
    : '';

  // The editor's simulator bootstrap (see ComposeOptions.simulate): runSimCommand
  // (preview/simulatorRuntime.ts) drives window.__activeTl/__scrubTl directly, so the
  // composition has to live where those timeline objects do. It also answers the plain
  // 'update'/'dispatch'/'state' commands itself (the editor's iframe turns on `simulate` alone,
  // never `liveControl`, so exactly one script is ever listening for a given message — running
  // both would double-handle a shared command name like 'dispatch'). The playhead push is a
  // free-running rAF loop: while a timeline is active it reports {phase, time, duration} every
  // frame so StepTimeline/LegacyTimeline can draw a live playhead without polling
  // contentWindow; it costs nothing while idle (an active-check and nothing else).
  const simulateTag = options.simulate
    ? `\n<script id="spx-simulate">
(function () {
  ${serializeHelper(killAllTimelines, 'killAllTimelines')}
  ${serializeHelper(resetGraphicInline, 'resetGraphicInline')}
  ${serializeHelper(runSimCommand, 'runSimCommand')}
  /* A command that throws is NEVER nothing to say. Swallowing it silently is what let a
     minified-name mismatch kill settle, play, stop, next, scrub and snap on the deployed site for
     a week while every local reading stayed green (2026-09-02): no console error, no badge, just
     a blank stage and a Play button that did nothing. Every command runs through sim() below,
     which reports the throw and — just as importantly — CLEARS on the press that works, so a
     single bad scrub does not haunt the stage. It is its own channel rather than the load-time
     'spx-preview-error' one because that one is an export blocker that only a rebuild clears, and
     "this press failed" is not "this graphic cannot ship". The rAF playhead loop below keeps its
     silent catch: it fires sixty times a second. */
  function sim(name, run) {
    var message = null;
    try {
      run();
    } catch (e) {
      message = name + ': ' + ((e && e.message) || String(e));
    }
    try {
      parent.postMessage({ type: ${JSON.stringify(PREVIEW_CMD_ERROR_TYPE)}, message: message }, '*');
    } catch (ignored) {}
  }
  window.addEventListener('message', function (ev) {
    if (ev.source !== window.parent) return;
    var msg = ev.data;
    if (!msg || msg.type !== ${JSON.stringify(PREVIEW_CMD_TYPE)}) return;
    if (msg.cmd === 'update') {
      /* An update() that throws is the single most common failure in generated code - a field id
         that does not exist, a data shape the template did not expect - and it produces exactly
         the symptom this channel was added for: stale content on the stage and nothing said. */
      sim('update', function () { window.update && window.update(msg.data); });
    } else if (msg.cmd === 'dispatch') {
      /* Set and LEFT, never cleared after the call: noacgDispatch queues the event and the
         state's own calls fire a frame later, so clearing it here would put it back to null
         before the clock that needed it reads it. Every event rewrites it (to null when there
         is no instant), so it always reads as the most recent event's. */
      window.noacgEventAt = (typeof msg.at === 'number' && msg.at > 0) ? msg.at : null;
      sim('dispatch', function () { window.noacgDispatch && window.noacgDispatch(msg.event, msg.payload); });
    } else if (msg.cmd === 'state') {
      try {
        var s = window.noacgMachineState ? window.noacgMachineState() : null;
        // …and, in the same reply, WHICH VALUES DID NOT FIT (previewProtocol.ts's
        // PreviewStateMessage.overflow). Its own try/catch: a template answering one of the
        // two questions must still answer the one it has.
        var over = null;
        try { over = window.noacgTextOverflow ? window.noacgTextOverflow() : null; } catch (e2) {}
        parent.postMessage({ type: ${JSON.stringify(PREVIEW_STATE_TYPE)}, state: s, overflow: over }, '*');
      } catch (e) {}
    } else if (msg.cmd === 'sim-play') {
      sim('sim-play', function () { runSimCommand(window, { action: 'sim-play', data: msg.data }); });
    } else if (msg.cmd === 'sim-stop') {
      sim('sim-stop', function () { runSimCommand(window, { action: 'sim-stop' }); });
    } else if (msg.cmd === 'sim-next') {
      sim('sim-next', function () { runSimCommand(window, { action: 'sim-next' }); });
    } else if (msg.cmd === 'sim-settle') {
      sim('sim-settle', function () { runSimCommand(window, { action: 'sim-settle', data: msg.data }); });
    } else if (msg.cmd === 'scrub') {
      sim('scrub', function () { runSimCommand(window, { action: 'scrub', phase: msg.phase, time: msg.time, data: msg.data, from: msg.from }); });
    } else if (msg.cmd === 'snap') {
      sim('snap', function () { runSimCommand(window, { action: 'snap', assignments: msg.assignments, timers: msg.timers }); });
    }
  });
  (function tickPlayhead() {
    requestAnimationFrame(tickPlayhead);
    var active = window.__activeTl || window.__scrubTl;
    try {
      if (active) {
        var dur = Math.max(active.tl.duration(), 0.001);
        var time = active.tl.time() % (dur + 0.0001);
        parent.postMessage({ type: ${JSON.stringify(PREVIEW_PLAYHEAD_TYPE)}, active: true, phase: active.phase, time: time, duration: dur, runId: active.runId }, '*');
      } else {
        parent.postMessage({ type: ${JSON.stringify(PREVIEW_PLAYHEAD_TYPE)}, active: false, phase: '', time: 0, duration: 0, runId: 0 }, '*');
      }
    } catch (e) {}
  })();
})();
</script>`
    : '';

  // WHAT A MARK LOOKS LIKE (canvasControlProtocol.ts's `CANVAS_MARK` and its 'mark' command).
  // Shipped with the channel rather than pushed by the caller, because a class the document
  // cannot paint is a class that does nothing - so the document owning the paint is what makes
  // the command's contract complete.
  //
  // The wash is an SVG FILTER rather than a fill, because it has to sit OVER the shape's own
  // colour and an element has one fill: feFlood makes a sheet of amber, feComposite cuts it to
  // the shape's own alpha, and feMerge lays that over the shape unchanged. So a rounded plate, a
  // freehand path and a plate turned three degrees all light up as the shape the designer drew,
  // which is the whole reason this is a class going IN rather than a box drawn on top from a
  // rect coming out (docs/TEXT_BOX_BINDING.md, "the preview overlay").
  //
  // THE FILTER REGION IS LEFT AT SVG'S OWN DEFAULT (-10% to 120% of the bounding box) rather than
  // pinned to the box, because a plate with a stroke paints outside its bounding box and pinning
  // the region would CLIP that stroke - the artwork visibly changing because somebody pointed at
  // a checklist row, which is the one thing a preview of an import must never do. The price is
  // that a marked element's `getBoundingClientRect` grows by the region's margin while it is lit,
  // and nothing reads it there: a mark only exists while the pointer is on the CHECKLIST, and the
  // pointer reaching the canvas is the same event that clears it.
  const canvasMarkTag = `
<svg id="spx-canvas-mark-defs" width="0" height="0" aria-hidden="true" style="position:absolute">
  <filter id="spx-canvas-lit-tint">
    <feFlood flood-color="#f6a623" flood-opacity="0.12" result="wash" />
    <feComposite in="wash" in2="SourceAlpha" operator="in" result="onShape" />
    <feMerge>
      <feMergeNode in="SourceGraphic" />
      <feMergeNode in="onShape" />
    </feMerge>
  </filter>
</svg>
<style id="spx-canvas-mark-style">
.${CANVAS_MARK.LIT} { filter: url(#spx-canvas-lit-tint); }
</style>`;

  // The editor canvas's direct-manipulation channel (see ComposeOptions.canvasControl and
  // preview/canvasControlProtocol.ts). `tracked` starts empty until the parent's first 'track'
  // command arrives (right after load), so the rect push is a no-op until then.
  const canvasControlTag = options.canvasControl
    ? `\n${canvasMarkTag}
<script id="spx-canvas-control">
(function () {
  var tracked = [];
  var framed = [];
  function elDepth(el) {
    var n = 0;
    for (var q = el.parentElement; q; q = q.parentElement) n++;
    return n;
  }
  window.addEventListener('message', function (ev) {
    if (ev.source !== window.parent) return;
    var msg = ev.data;
    if (!msg) return;
    if (msg.type === ${JSON.stringify(CANVAS_CMD_TYPE)}) {
      if (msg.cmd === 'track') {
        tracked = msg.selectors || [];
        framed = msg.frames || [];
      } else if (msg.cmd === 'mark') {
        // ONE COMMAND IS THE WHOLE STATE OF A MARK: everything wearing the class loses it, then
        // every named selector gains it. So a caller never has to remember what it lit last, and
        // an empty list is how it clears.
        try {
          var wearing = document.querySelectorAll('.' + msg.className);
          for (var w = 0; w < wearing.length; w++) wearing[w].classList.remove(msg.className);
          var want = msg.selectors || [];
          for (var s = 0; s < want.length; s++) {
            var marked = [];
            try { marked = document.querySelectorAll(want[s]); } catch (e) {}
            for (var q = 0; q < marked.length; q++) marked[q].classList.add(msg.className);
          }
        } catch (e) {}
      } else if (msg.cmd === 'gsap-set') {
        try {
          var gEl = document.querySelector(msg.selector);
          if (gEl && window.gsap) window.gsap.set(gEl, msg.vars);
        } catch (e) {}
      } else if (msg.cmd === 'set-style') {
        try {
          var sEl = document.querySelector(msg.selector);
          if (sEl) {
            for (var k in msg.props) {
              if (Object.prototype.hasOwnProperty.call(msg.props, k)) sEl.style[k] = msg.props[k];
            }
          }
        } catch (e) {}
      } else if (msg.cmd === 'set-scale-var') {
        try {
          if (msg.value == null) document.documentElement.style.removeProperty('--scale');
          else document.documentElement.style.setProperty('--scale', String(msg.value));
        } catch (e) {}
      } else if (msg.cmd === 'set-text') {
        try {
          var tEl = document.querySelector(msg.selector);
          if (tEl && tEl.tagName !== 'IMG') tEl.textContent = msg.text;
        } catch (e) {}
      }
    } else if (msg.type === ${JSON.stringify(CANVAS_QUERY_TYPE)}) {
      try {
        var values = (msg.requests || []).map(function (r) {
          try {
            var el = document.querySelector(r.selector);
            if (!el) return null;
            if (r.kind === 'text') return el.textContent;
            var v = window.gsap && window.gsap.getProperty ? window.gsap.getProperty(el, r.prop) : null;
            var n = Number(v);
            return isNaN(n) ? null : n;
          } catch (e) {
            return null;
          }
        });
        parent.postMessage({ type: ${JSON.stringify(CANVAS_REPLY_TYPE)}, reqId: msg.reqId, values: values }, '*');
      } catch (e) {}
    }
  });
  (function tickRects() {
    requestAnimationFrame(tickRects);
    try {
      var rects = {};
      for (var i = 0; i < tracked.length; i++) {
        var sel = tracked[i];
        var el2 = null;
        try { el2 = document.querySelector(sel); } catch (e) {}
        if (el2 && el2.getClientRects().length > 0) {
          var r = el2.getBoundingClientRect();
          rects[sel] = { left: r.left, top: r.top, width: r.width, height: r.height, depth: elDepth(el2) };
        } else {
          rects[sel] = null;
        }
      }
      // THE ELEMENT'S OWN FRAME, for the selectors that asked for one (CanvasFrame). getBBox
      // leaves out every transform above the element, so those numbers are the same on any
      // canvas rendering the same markup; getScreenCTM carries the whole chain, so a caller can
      // draw a rectangle in the element's space and let CSS do the turning. A plain HTML node
      // has neither and answers with its rect and the identity, which is exactly true for it.
      var frames = {};
      for (var j = 0; j < framed.length; j++) {
        var fsel = framed[j];
        var fel = null;
        try { fel = document.querySelector(fsel); } catch (e) {}
        if (!fel || fel.getClientRects().length === 0) {
          frames[fsel] = null;
          continue;
        }
        // Read PER ELEMENT, because the whole push shares one try: getBBox throws on a handful
        // of shapes an imported file can contain, and an unguarded one would take the rects down
        // with it - every frame, for every selector, so the hover box, the pick hit-test and the
        // draw marquee would all go quiet at once and say nothing about why.
        var bb = null;
        var ctm = null;
        try {
          bb = fel.getBBox ? fel.getBBox() : null;
          ctm = fel.getScreenCTM ? fel.getScreenCTM() : null;
        } catch (e) {}
        if (bb && ctm) {
          frames[fsel] = {
            box: { x: bb.x, y: bb.y, width: bb.width, height: bb.height },
            m: [ctm.a, ctm.b, ctm.c, ctm.d, ctm.e, ctm.f],
          };
        } else {
          var fr = fel.getBoundingClientRect();
          frames[fsel] = {
            box: { x: fr.left, y: fr.top, width: fr.width, height: fr.height },
            m: [1, 0, 0, 1, 0, 0],
          };
        }
      }
      parent.postMessage(
        { type: ${JSON.stringify(CANVAS_RECTS_TYPE)}, rects: rects, frames: frames },
        '*',
      );
    } catch (e) {}
  })();
})();
</script>`
    : '';

  // Error capture + template JS go right before </body> so the DOM exists when functions run, unless
  // the caller asked for the place the package runs it (scriptInPlace).
  const scriptTags = `${captureTag}\n${jsTag}`;
  const atEnd = place ? '' : scriptTags;
  if (/<\/body>/i.test(html)) {
    html = html.replace(
      /<\/body>/i,
      () => `${atEnd}${settleTag}${liveControlTag}${simulateTag}${canvasControlTag}\n</body>`,
    );
  } else {
    html = html + atEnd + settleTag + liveControlTag + simulateTag + canvasControlTag;
  }

  if (place) html = html.replace(SCRIPT_SLOT, () => scriptTags);

  return html;
}
