// Infographic scaffolding. Infographics host TWO data shapes — a big stat callout
// (headline number + label) and a horizontal bar chart — so unlike the standard
// categories the DESIGN owns its SPX fields and may ship extra runtime JS:
//   - stat designs: plain fields written straight into #fN elements, no extra JS.
//   - bar designs: a rebuildInfographic() function (in runtimeExtraJs) re-renders the
//     bar rows from the field values, exactly like tickers re-render their items.
//
// Structure contract:
//   <div class="infographic">                 root — zone positioned; opacity:0 until play()
//     <div class="infographic-box">           the panel; presets reveal this
//       …design markup: stat value (#f0), labels, or #infographic-bars with .infographic-bar-fill rows…
//     </div>
//   </div>
//
// The runtime calls rebuildInfographic() ONLY if the design defined one — the scaffold
// itself never assumes which of the two shapes it is hosting.

import { REVEAL_MASK_CSS } from '../shared/revealMask';
import type { SpxField, SpxTemplate } from '../../model/types';
import { definitionScriptBlock } from '../../model/spxDefinition';
import { resolveEasing } from '../../model/easings';
import {
  resolveOptions,
  type ResolvedOptions,
  type TemplateVariant,
  type WizardOptions,
} from '../../model/wizard';
import {
  baseSettings,
  computeScale,
  DATA_SOURCE_CLASS,
  dataSourceCss,
  documentHtml,
  maxTextWidthCss,
  stageBoxCss,
  resetCanvasCss,
  resolveHeadingFont,
  rootVarsCss,
  setFieldValueJs,
  zoneCssText,
} from '../shared/base';
import type { PresetConfig } from '../lowerThirds/animPresets';
import type { AnimData } from '../../blocks/animData';
import { convertToDataRegion } from '../shared/standard';
import { STOP_AGAIN_GUARD_JS } from '../shared/animRuntime';
import { valueGlideJs } from '../shared/valueGlide';
import { stageExtraJs } from '../shared/stageFit';
import { growsByRows, rowsFitJs } from './rowsFit';
import { igPresetById } from './igPresets';
import { IG_MOTION_JS } from './igMotion';
import { BOARD_LANGUAGE_FIELD, boardWordsJs, type BoardWords } from './boardWords';
import { IG_NUMBERS_JS, NUMBER_STYLE_FIELD } from './igNumbers';
import { appendedFieldId } from '../tickers/shared';
import { resolveTokens, type ThemeTokens, type TokenOverrides } from '../../model/themeTokens';

export interface IgDesign {
  /**
   * THE STAGE WIDTH, in px at 1080p: the room this graphic was drawn for (`stageBoxCss` in
   * shared/base.ts carries the whole contract).
   *
   * With one declared, the panel stops hugging the operator's text and the text lives inside
   * it instead - which is what a BOARD needs, because the same panel is on air with different
   * content all evening and an audience reads a graphic that re-sizes itself as a broken one.
   * The number holds a realistic worst case; shorter content leaves reserved room where the
   * anchor already reads.
   */
  stageWidth?: number;
  /** Inner HTML of .infographic — must contain .infographic-box (stat markup or #infographic-bars rows). */
  html: string;
  /** Variant CSS (panel, value, labels, bars). Colors via :root vars only. */
  css: string;
  /** The design's own SPX fields — infographics don't use the wizard's line editor. */
  fields: SpxField[];
  /** Extra runtime JS (bar designs define rebuildInfographic() here; stat designs pass ''). */
  runtimeExtraJs: string;
  /**
   * The board reads or prints figures, so it carries a Number style field: English
   * ("1,234.5", the default) or Finnish/Swedish ("1 234,5"). The scaffold adds the field and its
   * hidden holder after the design's own; igNumbers.ts is what reads it.
   */
  numberStyle?: boolean;
  /**
   * The board's words in English, Finnish and Swedish (boardWords.ts), by field id. The scaffold
   * adds a field for each one the runtime prints, and the Number style field becomes a Board
   * language that sets words and figures together.
   */
  words?: BoardWords;
  /**
   * Where this design disagrees with its style family's shape tokens
   * (model/themeTokens.ts). Every entry is conformance debt - DESIGN_LANGUAGE §8's rule is
   * "reuse the exact token values, don't improvise new ones per category".
   */
  tokens?: TokenOverrides;
}

export interface IgMeta {
  name: string;
  description: string;
  /** SPX UI color label, "1".."7". */
  uicolor: string;
}

/** What moves on an Update on air (shared/valueGlide.ts): bars, rings, the majority marker, the
 *  counted figures and the rows of a list that is ranked. Captions and typed words change at once. */
const IG_GLIDE_JS = valueGlideJs({
  root: '.infographic',
  row: '.infographic-row',
  name: '.infographic-party, .infographic-bar-label, .infographic-stat-label, .infographic-code, .infographic-name',
  fills: '.infographic-bar-fill, .infographic-milestone-fill',
  markers: '#infographic-majority',
  ring: '.infographic-ring-fill',
  figures: '.infographic-value, .infographic-seats, .infographic-bar-num, .infographic-bar-value, .infographic-stat-figure, #infographic-percent, ' +
    '#infographic-margin, #infographic-swing, #infographic-current, #infographic-sub',
  fades: '.infographic-node',
  typed: '.infographic-stat-figure',
  nordic: 'igNordic()',
});

/**
 * The infographic runtime: standard SPX entry points + the optional rebuild hook.
 *
 * ONE ORDERING INVARIANT RUNS THROUGH THIS FILE, and breaking it puts a wrong number on air with
 * nothing on screen to say so. Every rebuild reads its figure from `data-target` and falls back
 * to the live `textContent` (dataRuntimes.ts), while `buildInTimeline()` paints the entrance's
 * own first frame during the take (shared/animRuntime.ts) — which writes `0` into every readout
 * it is about to count. So NOTHING may read a readout's figure after an entrance frame has been
 * rendered: `play()` rebuilds before it builds the entrance, and every count builder reads its
 * target while it is being constructed, never later.
 *
 * Measured 2026-09-04 by putting `play()`'s two lines the other way round: ig22, ig23, ig30 and
 * ig31 stamped `data-target="0"` on their own totals and counted 0 -> 0 for as long as the
 * graphic was up. Today the reversal writes figures back over their opening zero and replaces
 * rows the entrance holds instead (infographics/AGENTS.md, the capture rule). The gate is
 * `e2e/counting-settle.spec.ts`: it checks that every opening zero is still on its readout, in
 * the document, when play() returns.
 */
function igRuntimeJs(name: string, animationBlock: string, hasWords: boolean): string {
  return `// ${name} — generated by NoaCG Studio. SPX calls update(), play(), stop(), next().

${setFieldValueJs}

// update(data): SPX sends field values as JSON, e.g. {"f0":"87%","f1":"Task completion"}.
// Each value is written into the element whose id matches the field name (f0 -> id="f0").
// Bar designs define rebuildInfographic() (re-renders the bars from the field values);
// stat designs don't — so it is only called when it exists.
function update(data) {
  var fields = (typeof data === 'string') ? JSON.parse(data) : data;
  var drawn = glideRead();         // the board as the viewer sees it, before the new values
  for (var key in fields) {
    var el = document.getElementById(key);
    if (el) {
      setFieldValue(el, fields[key]);
      // Keep an untouched copy of the value: animations rewrite textContent while they
      // run (count-up shows "0%", "43%"…), so presets read the real target from here.
      el.setAttribute('data-target', fields[key] === null ? '' : fields[key]);
    }
  }
  // A Finnish or Swedish board shows a number field's decimal ("71.4") in its own style.
  igStyleFields();${hasWords ? '\n  igPaintWords();                  // the words follow the board\'s language' : ''}
  if (typeof rebuildInfographic === 'function') rebuildInfographic();
  // Designs on a stage hold their lines to the rows they were drawn for (no-op otherwise).
  if (typeof fitStagedText === 'function') fitStagedText();
  glideTo(drawn);                  // on air, the bars, figures and rows move to the new values
}

// The timeline currently on air. play()/stop() kill it before starting a new one (a stop()
// while the exit already runs leaves it alone) —
// gsap.killTweensOf('*') only matches DOM elements, so it would MISS tweens that
// target plain objects (like count-up's counter) and an interrupted replay would
// leave the old tween running against the new one. Killing the whole timeline
// stops every tween it owns, whatever kind of target it has.
var activeTl = null;

// play(): take the infographic on air — rebuild (fresh values), then run the entrance.
function play() {
  if (activeTl) activeTl.kill();   // stop everything the previous timeline started
  if (typeof rebuildInfographic === 'function') rebuildInfographic();
  if (typeof fitStagedText === 'function') fitStagedText();   // rows built again are fitted as update() fits them
  activeTl = buildInTimeline();
}

// stop(): take the infographic off air — run the exit timeline. Pressed again while the
// graphic leaves, it lets that exit finish: killing it would freeze the graphic on air.
function stop() {
  ${STOP_AGAIN_GUARD_JS}
  if (activeTl) activeTl.kill();
  activeTl = buildOutTimeline();
}

// next(): SPX Continue — advance one step along the default path. This design ships
// single-step, so it normally does nothing; it still funnels to the interpreter so a
// template that GROWS a step (or a state machine) stays drivable through the SPX contract.
function next() {
  return (typeof revealNextStep === 'function') ? revealNextStep() : null;
}

${animationBlock}
`;
}

/** The design with a field and a hidden holder for each word its runtime prints. */
function withWordFields(design: IgDesign): IgDesign {
  const printed = Object.entries(design.words ?? {}).filter(([, w]) => w.title);
  if (printed.length === 0) return design;
  const fields = [...design.fields];
  let html = `${design.html}
    <!-- Hidden words the rebuild prints. {n} is where the figure goes. -->`;
  for (const [field, word] of printed) {
    // The rebuild reads the word by its id, so an id out of step is a wrong word on air.
    if (field !== appendedFieldId(html, fields.length)) throw new Error(`Board word ${field} is not the next field.`);
    html += `\n    <div id="${field}" class="${DATA_SOURCE_CLASS}">${word.en}</div>`;
    fields.push({ field, ftype: 'textfield', title: word.title!, value: word.en });
  }
  return { ...design, html, fields };
}

/**
 * The design with its Number style field and hidden holder added, when it asks for one. The
 * holder also lists the design's number fields, the ones whose bare decimals the runtime prints
 * in the board's style (igStyleFields in igNumbers.ts).
 */
function withNumberStyle(ownDesign: IgDesign): IgDesign {
  const design = withWordFields(ownDesign);
  if (!design.numberStyle) return design;
  const style = design.words ? BOARD_LANGUAGE_FIELD : NUMBER_STYLE_FIELD;
  const numberFields = design.fields.filter((f) => f.ftype === 'number').map((f) => f.field).join(' ');
  const field = appendedFieldId(design.html, design.fields.length);
  return {
    ...design,
    html: `${design.html}
    <!-- Hidden Number style holder - SPX writes field ${field} here; igNumbers.ts reads it. -->
    <div id="${field}" class="${DATA_SOURCE_CLASS}" data-number-style data-number-fields="${numberFields}">en</div>`,
    fields: [
      ...design.fields,
      {
        field,
        ftype: 'dropdown',
        title: style.label,
        value: style.value,
        items: style.options.map((o) => ({ text: o.label, value: o.value })),
      },
    ],
  };
}

/** Build the complete infographic SpxTemplate. */
export function assembleInfographic(meta: IgMeta, ownDesign: IgDesign, o: ResolvedOptions,
  /** Refine the converted animation data — the seam a graphic TYPE injects its machine
   *  through (see shared/standard.ts composeRefine for the ordering rule). */
  refine?: (data: AnimData) => AnimData,
  /** The design's resolved SHAPE tokens (model/themeTokens.ts). Resolved by the caller,
   *  because the family lives on the VARIANT (styleTag) and this function only sees the
   *  design. Absent = emit no token lines, which is what every template did before they
   *  existed. */
  tokens?: ThemeTokens,
): SpxTemplate {
  const design = withNumberStyle(ownDesign);
  const font = resolveHeadingFont(o); // imported font wins over the bundled set
  const scale = computeScale(o);
  // Infographics carry a value + label block (or a bar chart) — cap a bit wider than a strap.
  const maxTextWidth = Math.round(o.resolution.width * 0.55);

  const settings = baseSettings(meta, o, { steps: '1' }); // infographics have no steps

  const html = documentHtml({
    title: meta.name,
    definitionBlock: definitionScriptBlock(settings, design.fields),
    body: `  <!-- Infographic root — a data callout panel (stat or bar chart). -->
  <div class="infographic">
${design.html}
  </div>`,
  });

  const css = `/* ${meta.name} — generated by NoaCG Studio. Edit freely: this file is yours. */

${rootVarsCss(o, font.stack, scale, { tokens, consumerCss: design.css })}

${font.face}

${resetCanvasCss(o.resolution)}

/* ── Root position (anchor zone) ── */
.infographic {
  position: absolute;
${zoneCssText(o.zone, o.nudge, o.resolution)}
  opacity: 0;                      /* hidden until play() runs the entrance */
}

/* ── Auto-fit: the panel hugs its content and wraps instead of overflowing. ── */
.infographic-box {
${
    design.stageWidth
      ? stageBoxCss(o.resolution, design.stageWidth, o.zone, 'the room this graphic was drawn for')
      : "  width: fit-content;              /* the panel hugs the stat / chart */"
  }
  max-width: ${maxTextWidthCss(o.resolution, maxTextWidth)};  /* the wrap cap — follows --scale, stops at the safe area */
  will-change: transform, opacity; /* hint the browser: this element animates */
}
.infographic-mask {
${REVEAL_MASK_CSS}
}
.infographic-mask > span {
  display: inline-block;           /* so the line can move inside its mask */
  overflow-wrap: anywhere;         /* a word too long for its mask breaks: break-word cannot narrow the line, so the mask cut its end off */
  text-wrap: balance;              /* wrapped rows get even lengths */
}

/* ── Design ── */
${design.css}
${design.html.includes(DATA_SOURCE_CLASS) ? `\n${dataSourceCss}\n` : ''}`;

  const preset = igPresetById(o.animation.presetId);
  // 'auto' uses the preset's hand-tuned ease pair; a named easing preset overrides both phases.
  const ease = resolveEasing(o.animation.easing, preset.autoEase);
  const cfg: PresetConfig = {
    prefix: 'infographic',
    lineCount: ownDesign.fields.length,  // the hidden Number style is no line of the graphic
    hasAccent: false,
    // A stat design may pair a progress bar with its figure (ig05) or not (ig01) — the
    // count-up preset only animates the bar when one actually exists.
    hasBars: design.html.includes('infographic-bar-fill'),
    steps: false, // infographics never step — the whole callout enters at once
    speed: o.animation.speed,
    easeIn: ease.easeIn,
    easeOut: ease.easeOut,
  };

  // The design's extra runtime (e.g. rebuildInfographic()) and the category's MEASURED-MOTION
  // builders (igMotion.ts — the count, the bars, the ring, the cascade) live OUTSIDE the marked
  // ANIMATION region — before it — so the timeline can never rewrite them. The region references
  // the builders by name; every infographic ships all of them, so swapping the motion preset is
  // a pure data edit (docs/DYNAMIC_MOTION_SCOPE.md).
  const staged = stageExtraJs(design.stageWidth, 'infographic', design.runtimeExtraJs).trim();
  // A panel that grows by a row per typed line keeps a long list in the picture (rowsFit.ts).
  const extra = design.stageWidth && growsByRows(design.html) ? `${staged}\n\n${rowsFitJs()}` : staged;
  const js = igRuntimeJs(
    meta.name,
    [IG_NUMBERS_JS, IG_GLIDE_JS, design.words ? boardWordsJs(design.words) : '', extra, IG_MOTION_JS, preset.emit(cfg)].filter((part) => part !== '').join('\n\n'),
    !!design.words,
  );

  const template: SpxTemplate = {
    name: meta.name,
    type: 'infographic',
    resolution: o.resolution,
    fps: o.fps,
    html,
    css,
    js,
    fields: design.fields,
    settings,
    assets: [...o.importedImages, ...(o.customFont ? [o.customFont.asset] : [])],
    layers: design.fields.map((f) => ({
      id: f.field,
      type: 'text' as const,
      label: f.title,
      fieldId: f.field,
      text: f.value,
      styles: {},
    })),
  };

  // Timeline v2: the preset's region becomes the NOACG_ANIM data block. The panel entrance
  // rides across as ordinary keyframes; the measured motion rides across as a `dynamics`
  // segment naming its builder — the builders themselves are untouched, outside the markers.
  return convertToDataRegion(template, refine);
}

/** The authoring API for infographic variant modules. */
export function defineInfographicVariant(
  spec: Omit<TemplateVariant, 'create'>,
  meta: IgMeta,
  buildDesign: (o: ResolvedOptions) => IgDesign,
  /** Optional animation-data refinement (a graphic type's machine rides in here). It is
   *  built per create() because a type's compiled machine depends on the resolved options. */
  refine?: (o: ResolvedOptions) => ((data: AnimData) => AnimData) | undefined,
): TemplateVariant {
  const variant: TemplateVariant = {
    ...spec,
    create(options?: WizardOptions) {
      const o = resolveOptions(variant, options);
      const design = buildDesign(o);
      // The family lives on the variant, the overrides on the design — resolved here
      // because this is the only place that holds both.
      const tokens = resolveTokens(spec.styleTag, design.tokens);
      return assembleInfographic(meta, design, o, refine?.(o), tokens);
    },
  };
  return variant;
}
