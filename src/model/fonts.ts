// Bundled open-source fonts (SIL Open Font License). The files live in public/fonts/ (served at
// /fonts/<file> in dev) and are copied into exported packages under fonts/<file>, so templates are
// fully offline at playout. Generated CSS contains a visible @font-face rule referencing the
// relative path "fonts/<file>" — teachable and 1:1 with the export.

/**
 * The style families. 'noacg' is the house family — the product's own on-air look
 * (dark control-room panels, one amber accent, mono technical labels).
 *
 * 'editorial' and 'cinematic' are the two on-air voices the first four could not cover:
 * - **editorial** — the magazine/newsroom voice. Rules instead of panels, wide-tracked small-caps
 *   kickers, a printed-page hierarchy. Where minimal removes everything, editorial ORGANISES:
 *   a hairline rule and a kicker are structure, not decoration.
 * - **cinematic** — the documentary/title-card voice. No panel edge at all; text sits on a soft
 *   scrim and carries its own shadow, set in light, widely tracked caps. It is the one family
 *   whose display type OPENS UP (positive tracking) instead of tightening.
 *
 * Both are full families: they carry a FAMILY_TOKENS row (model/themeTokens.ts), palettes, font
 * affinities, and wizard filter chips, exactly like the original four.
 *
 * 'sticker', 'showtime' and 'arcade' are the three GAME-SHOW families (2026-09-19). Each ships a
 * quiz board, a two-player score strip and a lower third, so a quiz show can be built in one
 * look, and they are drawn to be as far from each other as from the six above:
 * - **sticker** - the neo-brutal voice. A flat light panel, a thick ink outline and a hard
 *   offset shadow with no blur; rows tilt a fraction of a degree like stuck-on labels.
 * - **showtime** - the theatre marquee. Deep warm pills inside a cream keyline, a row of
 *   bulbs along the edge, and a high-contrast serif for the words.
 * - **arcade** - the cabinet screen. Stair-stepped pixel corners, a neon rim, scanlines, and
 *   a squared technical face with mono labels.
 * One kit resolves into them, the Quiz Show kit (templates/packs.ts): eight graphic types ship a
 * design in each, which is a whole two-player show. Every other pack reaches for types these
 * families do not draw, so the kit picker offers them for that one kit and no other.
 */
export type StyleTag =
  | 'minimal' | 'sport' | 'glass' | 'noacg' | 'editorial' | 'cinematic'
  | 'sticker' | 'showtime' | 'arcade';

export interface BundledFont {
  id: string;
  /** CSS font-family name used in generated code. */
  family: string;
  /** File name under public/fonts/ (dev) and fonts/ (export). */
  file: string;
  /** Variable-font weight range covered by the file, e.g. [400, 800]. */
  weights: [number, number];
  /** Which style tags this font suits (used to order the wizard's font picker). */
  styleTags: StyleTag[];
  /** Fallback stack appended after the family in generated CSS. */
  fallback: string;
  /** Short flavor line shown in the wizard. */
  blurb: string;
  /**
   * Whether this face renders EQUAL-WIDTH digits under `font-variant-numeric: tabular-nums`
   * - either because it carries the `tnum` feature or because its figures are already even.
   *
   * MEASURED, never declared by hand: `node scripts/numerals.mjs --fonts` renders each digit
   * at 200 px and reports the spread. Six of the bundled faces fail it - Oswald, Playfair
   * Display, Libre Franklin, Anton, Big Shoulders, DM Sans - and on those a `tabular-nums`
   * declaration is a silent no-op (DM Sans's digits vary by 41% of the em). That is the whole
   * reason this flag exists rather than a blanket declaration: see `numericFontStack`.
   *
   * Measured ACROSS THE WEIGHT RANGE, and that is not a detail. A variable face can be even at
   * one weight and uneven at another: Oswald's digits are perfectly even at 400 and span 16% of
   * the em at 700. Measuring only the default weight called it tabular while every scoreboard
   * in the catalog - Oswald is the sport family's display face, set at 700 - still jiggled.
   */
  tabularFigures: boolean;
  /**
   * The bundled face this one's LIVE NUMBERS are set in, when its own digits cannot hold a
   * width. Declared only on the six faces that need it (`tabularFigures: false`).
   *
   * Paired by hand rather than derived, because the useful pairing is a judgement a heuristic
   * gets wrong: the nearest match by registry order gives a scoreboard the wrong width, and
   * the nearest by fallback stack gives Oswald a face that only exists at weight 400. Each
   * pairing below shares a style family with its partner and keeps its voice — a serif stays
   * a serif, a condensed sport face stays condensed.
   *
   * A face with no pairing (an imported one) falls back to {@link MONO_STACK}: numbers that
   * cannot jiggle, in a typeface nobody chose. That is the last resort, not the rule — a
   * monospaced code face on a sport slab reads as a terminal, and JetBrains Mono's slashed
   * zero cannot be turned off (measured: no `zero`/`ss19`/`ss20` setting changes the glyph).
   */
  numericFallbackId?: string;
}

/**
 * The monospaced fallback for figures - the same stack the house family uses for its labels.
 * A number set in it can never jiggle, whatever the heading typeface does.
 */
export const MONO_STACK = '"JetBrains Mono", Consolas, "Courier New", monospace';

/** What a caller has to know about a typeface to work out its numbers. */
export interface NumericSource {
  tabularFigures?: boolean;
  numericFallbackId?: string;
}

/**
 * The BUNDLED face a graphic's live numbers must be set in, or null when the heading face can
 * hold a width itself and the numbers simply follow it.
 *
 * A non-null answer means a second `@font-face` has to ship with the graphic, exactly as the
 * house family's label face already does - `templates/shared/base.ts` emits it and the export
 * writers pick it up from the `url("fonts/…")` reference like any other bundled file.
 */
export function numericFaceFor(font: NumericSource): BundledFont | null {
  if (font.tabularFigures) return null;
  if (!font.numericFallbackId) return null;
  return FONTS.find((f) => f.id === font.numericFallbackId) ?? null;
}

/**
 * What `--font-numeric` resolves to for a chosen heading face.
 *
 * A live number must hold its width as it changes (docs/DESIGN_LANGUAGE.md §1). Three answers,
 * in order of how much of the design's voice they keep:
 *
 * 1. **The heading face**, where its own digits are already even. The numbers belong to the
 *    design and nothing is added to the export.
 * 2. **Its paired sibling** (`numericFallbackId`) - a bundled face that shares a style family,
 *    keeps the voice, and can hold a width. Costs one more woff2 in the package.
 * 3. **The mono stack**, only when there is no pairing to reach for - an imported typeface
 *    nobody has measured against a partner. Numbers that cannot jiggle, in a face nobody
 *    chose; a monospaced code face on a sport slab reads as a terminal, so this is the last
 *    resort rather than the rule.
 *
 * Call this EVERYWHERE `--font-heading` is written. A look or a typeface swap applied after
 * creation that updates one without the other silently reverts the numerals.
 */
/**
 * A family name reduced to what it IDENTIFIES — lowercase letters and digits only. Two spellings
 * of one family have to compare equal: a design app writes "JetBrainsMono" where the library says
 * "JetBrains Mono", and no amount of word-splitting can know that "JetBrains" is one word. Use it
 * for LOOKING UP a face, never for declaring one — an `@font-face` still has to carry the exact
 * name the CSS asking for it wrote.
 */
export function fontNameKey(family: string): string {
  return family.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function numericFontStack(font: NumericSource): string {
  if (font.tabularFigures) return 'var(--font-heading)';
  const face = numericFaceFor(font);
  return face ? fontStack(face) : MONO_STACK;
}

export const FONTS: BundledFont[] = [
  {
    id: 'inter',
    family: 'Inter',
    file: 'inter.woff2',
    weights: [400, 800],
    styleTags: ['minimal', 'glass', 'cinematic'],
    fallback: 'Arial, sans-serif',
    blurb: 'Neutral, crisp UI classic — never wrong.',
    tabularFigures: true,
  },
  {
    id: 'space-grotesk',
    family: 'Space Grotesk',
    file: 'space-grotesk.woff2',
    weights: [400, 700],
    styleTags: ['noacg', 'minimal', 'glass', 'sticker'],
    fallback: 'Arial, sans-serif',
    blurb: 'Modern grotesque with a technical edge — the NoaCG house display face.',
    tabularFigures: true,
  },
  {
    id: 'jetbrains-mono',
    family: 'JetBrains Mono',
    file: 'jetbrains-mono.woff2',
    weights: [400, 700],
    styleTags: ['noacg', 'arcade'],
    fallback: 'Consolas, "Courier New", monospace',
    blurb: 'Technical monospace — labels, data, timecode (the NoaCG house label face).',
    tabularFigures: true,
  },
  {
    id: 'manrope',
    family: 'Manrope',
    file: 'manrope.woff2',
    weights: [400, 800],
    styleTags: ['glass', 'minimal', 'cinematic'],
    fallback: 'Arial, sans-serif',
    blurb: 'Soft, rounded, friendly — social/stream feel.',
    tabularFigures: true,
  },
  {
    id: 'archivo',
    family: 'Archivo',
    file: 'archivo.woff2',
    weights: [400, 900],
    styleTags: ['sport', 'minimal', 'editorial', 'sticker'],
    fallback: 'Arial, sans-serif',
    blurb: 'Sturdy grotesque; heavy weights hit hard.',
    tabularFigures: true,
  },
  {
    id: 'oswald',
    family: 'Oswald',
    file: 'oswald.woff2',
    weights: [400, 700],
    styleTags: ['sport', 'editorial', 'showtime'],
    fallback: '"Arial Narrow", Arial, sans-serif',
    blurb: 'Condensed broadcast workhorse — big names, tight space.',
    tabularFigures: false,
    numericFallbackId: 'saira',  // the sport family's data face — semi-condensed like Oswald, and 400-900 so a heavy scoreline still has a weight to reach
  },
  {
    id: 'bebas-neue',
    family: 'Bebas Neue',
    file: 'bebas-neue.woff2',
    weights: [400, 400],
    styleTags: ['sport', 'cinematic'],
    fallback: '"Arial Narrow", Arial, sans-serif',
    blurb: 'All-caps display impact; pair with a quiet body font.',
    tabularFigures: true,
  },
  // ── The 2026-08 growth set (docs/GOALS_ARCHIVE.md "Student release" step 5): every style family
  // gets at least three strong faces, and the catalog gains its first serifs. All variable
  // latin-subset woff2 from Google Fonts, OFL 1.1 - each copyright line is appended to
  // src/assets/OFL.txt (the licence follows the bytes, src/export/AGENTS.md). Every face, these
  // and the seven above, also ships Google's latin-ext file of the same version beside it
  // (`latinExtFile`), fetched with the same axes so its outlines match the latin file's.
  {
    id: 'playfair-display',
    family: 'Playfair Display',
    file: 'playfair-display.woff2',
    weights: [400, 900],
    styleTags: ['editorial', 'cinematic', 'showtime'],
    fallback: 'Georgia, "Times New Roman", serif',
    blurb: 'Editorial display serif — mastheads, culture, title cards.',
    tabularFigures: false,
    numericFallbackId: 'source-serif-4',  // the editorial serif that can hold a width — a serif design keeps a serif number
  },
  {
    id: 'source-serif-4',
    family: 'Source Serif 4',
    file: 'source-serif-4.woff2',
    weights: [400, 700],
    styleTags: ['editorial'],
    fallback: 'Georgia, "Times New Roman", serif',
    blurb: 'Readable text serif — printed-page warmth for longer lines.',
    tabularFigures: true,
  },
  {
    id: 'ibm-plex-sans',
    family: 'IBM Plex Sans',
    file: 'ibm-plex-sans.woff2',
    weights: [100, 700],
    styleTags: ['minimal', 'editorial'],
    fallback: 'Arial, sans-serif',
    blurb: 'Engineered grotesque — corporate clarity without coldness.',
    tabularFigures: true,
  },
  {
    id: 'libre-franklin',
    family: 'Libre Franklin',
    file: 'libre-franklin.woff2',
    weights: [400, 800],
    styleTags: ['editorial', 'minimal'],
    fallback: 'Arial, sans-serif',
    blurb: 'American newsroom grotesque — headlines with heritage.',
    tabularFigures: false,
    numericFallbackId: 'archivo',  // the same grotesque voice one notch sturdier; shares editorial and minimal
  },
  {
    id: 'sora',
    family: 'Sora',
    file: 'sora.woff2',
    weights: [400, 800],
    styleTags: ['noacg', 'glass'],
    fallback: 'Arial, sans-serif',
    blurb: 'Geometric with a tech pulse — esports and product.',
    tabularFigures: true,
  },
  {
    id: 'outfit',
    family: 'Outfit',
    file: 'outfit.woff2',
    weights: [400, 900],
    styleTags: ['glass', 'minimal'],
    fallback: 'Arial, sans-serif',
    blurb: 'Clean geometric rounds — the modern stream look.',
    tabularFigures: true,
  },
  {
    id: 'anton',
    family: 'Anton',
    file: 'anton.woff2',
    weights: [400, 400],
    styleTags: ['sport', 'cinematic'],
    fallback: '"Arial Narrow", Arial, sans-serif',
    blurb: 'One heavy condensed shout — scorelines and stings.',
    tabularFigures: false,
    numericFallbackId: 'saira',  // Anton exists at one weight only, so its numbers borrow the sport family's data face
  },
  {
    id: 'big-shoulders',
    family: 'Big Shoulders',
    file: 'big-shoulders.woff2',
    weights: [400, 900],
    styleTags: ['cinematic', 'sport'],
    fallback: '"Arial Narrow", Arial, sans-serif',
    blurb: 'Condensed display with attitude — posters and openers.',
    tabularFigures: false,
    numericFallbackId: 'saira',  // condensed display paired with the condensed data face beside it
  },
  {
    id: 'saira',
    family: 'Saira',
    file: 'saira.woff2',
    weights: [400, 900],
    styleTags: ['sport', 'arcade'],
    fallback: 'Arial, sans-serif',
    blurb: 'Semi-condensed technical family — sport data and names.',
    tabularFigures: true,
  },
  {
    id: 'dm-sans',
    family: 'DM Sans',
    file: 'dm-sans.woff2',
    weights: [400, 900],
    styleTags: ['minimal', 'glass'],
    fallback: 'Arial, sans-serif',
    blurb: 'Friendly geometric — quiet, current, versatile.',
    tabularFigures: false,
    numericFallbackId: 'outfit',  // the geometric sibling — shares glass and minimal, and the same round voice
  },
];

export function fontById(id: string): BundledFont {
  return FONTS.find((f) => f.id === id) ?? FONTS[0];
}

/**
 * The Latin Extended-A/B range Google ships as the `latin-ext` subset (Š š Ž ž Ł ő ğ ...).
 * Each bundled `file` is the `latin` subset only, so every bundled face has a second file for
 * these letters; without it "Šimon Žáková" sets its Š and Ž in the fallback stack.
 */
export const LATIN_EXT_RANGE =
  'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF';

/** The bundled face's `latin-ext` file, beside its `latin` one under public/fonts/. */
export function latinExtFile(font: BundledFont): string {
  return font.file.replace(/\.woff2$/, '-latin-ext.woff2');
}

/**
 * A bundled face's `font-weight` descriptor. A variable file declares the range it covers. A STATIC
 * file (Bebas Neue, Anton: one weight) declares the whole 100-900: a heavier request then matches
 * the file as it is drawn, and the browser never paints a synthesised bold, which Blink adds only
 * when the matched face's declared range tops out below 600. Honoured since Chromium 62, so on
 * CasparCG 2.3's Chromium 71 too, and for a literal `font-weight: 700` as for the token.
 */
export function faceWeightLine(font: BundledFont): string {
  return font.weights[0] === font.weights[1]
    ? `  font-weight: 100 900;        /* one static weight: declared for every request, so a bold is never synthesised */`
    : `  font-weight: ${font.weights[0]} ${font.weights[1]};  /* variable font: covers this weight range */`;
}

/**
 * The two `@font-face` rules of one bundled face under `family`: the latin file with no
 * `unicode-range` (so it still answers every letter it has, a decomposed "A + ring" included),
 * then the latin-ext file limited to {@link LATIN_EXT_RANGE}. Declared second, the latin-ext
 * rule is the one the browser tries first for a letter in its range.
 */
export function bundledFaceRules(family: string, font: BundledFont, weightLine = faceWeightLine(font)): string {
  return `@font-face {
  font-family: "${family}";
  src: url("fonts/${font.file}") format("woff2");
${weightLine}
  font-display: swap;          /* show fallback text until the font loads */
}
${latinExtFaceRule(family, font, weightLine)}`;
}

/** The second of {@link bundledFaceRules}: the latin-ext file, limited to its range. */
function latinExtFaceRule(family: string, font: BundledFont, weightLine: string): string {
  return `@font-face {
  font-family: "${family}";
  src: url("fonts/${latinExtFile(font)}") format("woff2");
${weightLine}
  font-display: swap;
  unicode-range: ${LATIN_EXT_RANGE};  /* latin-ext: Š Ž Ł ő ğ and the rest of Latin Extended */
}`;
}

/** The visible @font-face rules generated into template CSS (exports 1:1). */
export function fontFaceCss(font: BundledFont): string {
  return `/* Bundled open-source font (the file ships with the export — no internet at playout). */
${bundledFaceRules(font.family, font)}`;
}

/** Full font-family value for CSS (family + fallback stack). */
export function fontStack(font: BundledFont): string {
  return `"${font.family}", ${font.fallback}`;
}

/**
 * A design-owned SECOND typeface (e.g. the NoaCG house label mono). Deliberately worded
 * differently from fontFaceCss: the Style panel / looks swap the FIRST "Bundled open-source
 * font" block (the heading face), and this comment keeps a label face out of that match.
 */
export function labelFontFaceCss(font: BundledFont): string {
  return `/* Design-owned label font (bundled OFL file — ships with the export, offline at playout).
   The Style panel's font picker swaps the heading face above; this one belongs to the design. */
${bundledFaceRules(font.family, font)}`;
}

/**
 * The `@font-face` for a graphic's NUMERIC face — the third kind of bundled face, beside the
 * heading one and a family's design-owned label face.
 *
 * Worded differently from both on purpose: the Style panel swaps the FIRST "Bundled
 * open-source font" block, and neither the label face nor this one may be caught by that
 * match. This one is derived, not chosen — swapping the heading typeface can change it.
 */
export function numericFontFaceCss(font: BundledFont): string {
  return supportingFontFaceCss(
    font,
    `The graphic's own typeface cannot hold a digit's width, so its live numbers are set in
   this one instead. Change --font-numeric below to overrule it.`,
  );
}

/**
 * A SUPPORTING bundled face — one the graphic uses beside its heading typeface, because a
 * variable points at it. `why` says which variable and what for, so the generated CSS explains
 * its own second font file.
 */
export function supportingFontFaceCss(font: BundledFont, why: string): string {
  return `/* Supporting face (bundled OFL file — ships with the export, offline at playout).
   ${why} */
${bundledFaceRules(font.family, font)}`;
}

/**
 * The bundled face a `font-family` VALUE names, or null for one we did not bundle.
 *
 * Matches the family name inside the stack, so it reads back a value this app wrote
 * (`"Saira", Arial, sans-serif`) as well as one somebody typed by hand.
 */
export function fontByStack(value: string): BundledFont | null {
  const family = (/^\s*"([^"]+)"/.exec(value) ?? /^\s*([^,]+)/.exec(value))?.[1]?.trim();
  if (!family) return null;
  return FONTS.find((f) => f.family === family) ?? null;
}

const WEIGHT_NAMES: Record<number, string> = {
  100: 'Thin', 200: 'Extra light', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semibold', 700: 'Bold', 800: 'Extra bold', 900: 'Black',
};
/**
 * The weights a typeface can really draw (R1.2b.2), for a font family or stack: a bundled face's
 * own range in steps of 100, so a choice never falls back to a browser-synthesised bold (Bebas
 * Neue and Anton answer Regular alone); an IMPORTED face (`imported` names the families a
 * template ships as its own files) Regular alone, because its one file's weights are unknown (it
 * declares 100-900 so that no request is synthesised, see `customFontFaceCss`); any other family,
 * Regular to Extra bold. Named as type menus name them.
 */
export function fontWeights(family: string, imported: readonly string[] = []): { value: number; label: string }[] {
  const named = stackFamily(family);
  const isImported = !!named && imported.some((f) => fontNameKey(f) === fontNameKey(named));
  const [low, high] = isImported ? [400, 400] : fontByStack(family)?.weights ?? [400, 800];
  const weights: { value: number; label: string }[] = [];
  for (let w = Math.ceil(low / 100) * 100; w <= high; w += 100) weights.push({ value: w, label: WEIGHT_NAMES[w] });
  return weights;
}

/** Whether the app knows a family's real weights: a bundled face, or an imported one (Regular).
 *  A face it does not ship (a system or installed family) is never narrowed. */
export function knownFace(family: string, imported: readonly string[] = []): boolean {
  const named = stackFamily(family);
  return !!fontByStack(family) || (!!named && imported.some((f) => fontNameKey(f) === fontNameKey(named)));
}

/** The weights the heading weight token really draws, as strings, or null where a face is not
 *  known (then nothing is narrowed). The token also weights the numbers a sibling face draws
 *  (Saira under Anton or Oswald), so the face `--font-numeric` names counts too; a design that
 *  draws no live numbers declares no `--font-numeric`. */
export function tokenWeights(heading: string | undefined, numeric: string | undefined, imported: readonly string[] = []): Set<string> | null {
  if (!heading || !knownFace(heading, imported)) return null;
  const faces = [heading, ...(numeric && knownFace(numeric, imported) ? [numeric] : [])];
  return new Set(faces.flatMap((f) => fontWeights(f, imported).map((w) => String(w.value))));
}

/** The first family a `font-family` value names, unquoted. */
function stackFamily(value: string): string | null {
  return (/^\s*"([^"]+)"/.exec(value) ?? /^\s*'([^']+)'/.exec(value) ?? /^\s*([^,]+)/.exec(value))?.[1]?.trim() ?? null;
}

/** Whether a font-family value LEADS with this family, by name key ("Foo" never matches "Foo Sans"). */
export function stackNamesFamily(value: string, family: string): boolean {
  const lead = stackFamily(value);
  return !!lead && fontNameKey(lead) === fontNameKey(family);
}

/** The families a stylesheet ships as imported files (their `/* Imported font` blocks). */
export function importedFontFamilies(css: string): string[] {
  return matchesOf(css, /\/\* Imported font[^*]*\*\/\s*@font-face\s*\{[^}]*?font-family:\s*"([^"]+)"/g).map((m) => m[1]);
}

/**
 * Make sure a stylesheet carries the `@font-face` for a bundled face it now references.
 *
 * THE RULE THIS EXISTS FOR: every path that can point a variable at a typeface has to ship
 * that typeface's bytes. Pointing at one whose file never lands is the dangling-reference
 * failure that degrades SILENTLY — the export carries a `url("fonts/…")` nothing wrote,
 * `font-display: swap` quietly renders the fallback stack, and the graphic only comes up in
 * the wrong typeface at playout, where nobody is watching the CSS. Idempotent: a face already
 * referenced by both its files is left alone.
 */
export function ensureFontFace(
  css: string,
  face: BundledFont | null,
  why = 'A style variable points at this face, so its file ships with the graphic.',
  /** 'end' keeps the stylesheet's first font-family its own (a saved look reads its typeface there). */
  place: 'start' | 'end' = 'start',
): string {
  if (!face) return css;
  // Both files count. A block saved before #1744 names the latin file alone; when the use-time
  // upgrade adds its twin, the saved CSS is left as it is.
  const ships = (text: string) => text.includes(`fonts/${face.file}`) && text.includes(`fonts/${latinExtFile(face)}`);
  if (ships(css) || (css.includes(`fonts/${face.file}`) && ships(upgradeFontCss(css)))) return css;
  const block = supportingFontFaceCss(face, why);
  return place === 'end' ? `${css}\n\n${block}` : `${block}\n\n${css}`;
}

/** The same guarantee for whatever `--font-numeric` resolved to. */
export function ensureNumericFontFace(css: string, font: NumericSource): string {
  return ensureFontFace(css, numericFaceFor(font));
}

const GENERATED_BUNDLED_RE =
  /(\/\* (?:Bundled open-source font|Design-owned label font|Supporting face)[^*]*(?:\*(?!\/)[^*]*)*\*\/\s*)(@font-face\s*\{[^}]*\})/g;
const OLD_IMPORTED_NOTE =
  `/* Single file: the browser synthesizes bold/italic. Add more @font-face rules
     with their own files for true weights. */`;
const IMPORTED_NOTE =
  `/* Single file: the style controls offer Regular only. Add more @font-face rules with
     their own files and font-weight for true weights. */`;

/** The family an `@font-face` rule declares. */
export function ruleFamily(rule: string): string | undefined {
  const m = /font-family:\s*(?:"([^"]+)"|'([^']+)')/.exec(rule);
  return m?.[1] ?? m?.[2];
}

/** The bundled face whose latin or latin-ext file a rule's `src` names. */
function ruleFace(rule: string): BundledFont | undefined {
  const file = /url\(["']?(?:\.\/)?fonts\/([\w.-]+\.woff2)["']?\)/.exec(rule)?.[1];
  return file ? FONTS.find((f) => f.file === file || latinExtFile(f) === file) : undefined;
}

/**
 * SVG imports may keep the artwork's original family name while loading a bundled face.
 * Resolve it only when all declarations for that family name the same bundled face.
 */
export function bundledFontAlias(value: string, css: string): BundledFont | undefined {
  const family = stackFamily(value)?.toLowerCase();
  if (!family || fontByStack(value) || !css.includes('@font-face')) return undefined;
  const faces = matchesOf(css, /@font-face\s*\{[^}]*\}/g)
    .map(([rule]) => rule)
    .filter(rule => ruleFamily(rule)?.toLowerCase() === family)
    .map(ruleFace);
  const face = faces[0];
  return face && faces.every(candidate => candidate === face) ? face : undefined;
}

/** Just past the `;` that ends a rule's `src` declaration, or -1. A scan rather than a regex: the
 *  `;` inside a quoted string or a `url(...)` (a data: URL has one) does not end it. */
function srcDeclarationEnd(rule: string): number {
  const start = rule.search(/src\s*:/);
  if (start < 0) return -1;
  let quote = '';
  let depth = 0;
  for (let i = start; i < rule.length; i++) {
    const c = rule[i];
    if (quote) { if (c === quote) quote = ''; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (c === ';' && depth === 0) return i + 1;
  }
  return -1;
}

/**
 * Bring a stylesheet's font rules up to what the generators write today (#1746), so a graphic
 * saved before #1744/#1745 sets Š and Ž in its own face and never draws a synthesised bold:
 * - a static bundled face's `font-weight: 400 400` (or an alias's `400`) becomes 100-900;
 * - a generated bundled block whose latin file has no latin-ext twin gains it, under the same
 *   family and weight;
 * - an `Imported font` block that declares no weight gains `font-weight: 100 900`.
 * Applied on a transient copy where the CSS is used (the composed preview and output document,
 * the render document, every export), never to the saved record, so nothing stamps `updatedAt`.
 * Idempotent, and CSS written by today's generators passes through unchanged.
 */
export function upgradeFontCss(css: string): string {
  if (!css.includes('@font-face')) return css;
  const faceRules = (text: string) => text.match(/@font-face\s*\{[^}]*\}/g) ?? [];
  // Any rule naming a static bundled file, hand-written ones included: the file has one weight, so
  // widening the range only stops the synthesised bold.
  let out = css.replace(/@font-face\s*\{[^}]*\}/g, (rule) => {
    const face = ruleFace(rule);
    if (!face || face.weights[0] !== face.weights[1]) return rule;
    return rule.replace(/font-weight:\s*400(?:\s+400)?\s*;([ \t]*\/\*[^*]*\*\/)?/, faceWeightLine(face).trim());
  });
  // The latin-ext twins already declared, as "<family>|<file>".
  const twins = new Set(faceRules(out).flatMap((rule) => {
    const face = ruleFace(rule);
    const family = ruleFamily(rule);
    return face && family && rule.includes(`fonts/${latinExtFile(face)}`) ? [`${family}|${face.file}`] : [];
  }));
  out = out.replace(GENERATED_BUNDLED_RE, (whole, _comment: string, rule: string) => {
    const face = ruleFace(rule);
    const family = ruleFamily(rule);
    if (!face || !family || !rule.includes(`fonts/${face.file}`) || twins.has(`${family}|${face.file}`)) return whole;
    twins.add(`${family}|${face.file}`);
    const declared = /font-weight:[^;]*;/.exec(rule)?.[0];
    const weightLine = /^[ \t]*font-weight:[^\n]*$/m.exec(rule)?.[0] ?? (declared ? `  ${declared}` : faceWeightLine(face));
    return `${whole}\n${latinExtFaceRule(family, face, weightLine)}`;
  });
  // A family the stylesheet also gives other weighted files (the old note said to add them) keeps
  // its weight-less rule as it was: claiming 100-900 would take their weights from them.
  const weighted = new Set(faceRules(out).filter((r) => /font-weight\s*:/.test(r)).map((r) => ruleFamily(r)));
  // The weight goes after the whole src declaration: past its line breaks and past a data: URL's
  // own semicolon (a single-file export read back in embeds the file that way).
  return out.replace(/(\/\* Imported font[^*]*\*\/\s*)(@font-face\s*\{[^}]*\})/g, (whole, comment: string, rule: string) => {
    if (/font-weight\s*:/.test(rule) || weighted.has(ruleFamily(rule))) return whole;
    const end = srcDeclarationEnd(rule);
    if (end < 0) return whole;
    const weightLine = `\n  font-weight: 100 900;        /* one file, weight unknown: a static file is drawn as it is, a variable one along its axis, never a synthesised bold */`;
    return comment + (rule.slice(0, end) + weightLine + rule.slice(end)).replace(OLD_IMPORTED_NOTE, IMPORTED_NOTE);
  });
}

// The OFL itself, vendored at src/assets/OFL.txt and imported here so the licence TRAVELS with
// the fonts rather than being linked. OFL §2 requires each redistributed copy of the Font
// Software to CONTAIN the copyright notice and this licence — as a stand-alone text file, a
// human-readable header, or readable metadata. A URL pointing at the licence satisfies none of
// those, and §2 is triggered by redistribution, not by sale, so shipping the product free does
// not retire the obligation.
//
// It lives in src/assets/ and not beside the fonts in public/ because Vite refuses to let
// JavaScript import out of the public directory ("Assets in public directory cannot be imported
// from JavaScript") — it serves such an import today but warns on every request. src/assets is
// where the other bundled-and-inlined sources already live (gsap.min.js, lottie.min.js).
import oflLicenseText from '../assets/OFL.txt?raw';

/** The full OFL 1.1 text plus every bundled font's copyright line. */
export const OFL_TEXT = oflLicenseText;

/** License note written into exported packages that bundle a font, as a stand-alone file
 *  (OFL §2's first permitted form). */
export const FONT_LICENSE_NOTE = licenseNoteWith(`Fonts you imported yourself are NOT covered by any of this and are governed by their own
licences — make sure you have the right to embed and distribute them before sharing a
package that contains one.`);

/** The notice around its one varying paragraph: what it says about imported fonts. */
function licenseNoteWith(importedParagraph: string): string {
  return `# Font licenses

The fonts under fonts/ that came from this builder's bundled set are licensed under the
SIL Open Font License, Version 1.1. They may be bundled, embedded, redistributed and used
commercially, but not sold on their own. The complete licence and the copyright notice for
every bundled font follow.

${importedParagraph}

----------------------------------------------------------------------

${oflLicenseText}`;
}

/**
 * The same notice as a comment block, for the surfaces that have nowhere to put a separate
 * file: a single-file export is one .html by contract, and an inlined page cannot ship a
 * sibling. OFL §2 names exactly this form — "human-readable headers".
 *
 * `open`/`close` differ per host language: `/* … *\/` inside CSS, `<!-- … -->` in HTML.
 */
export function fontLicenseComment(syntax: 'html' | 'css'): string {
  const body = `Bundled fonts — SIL Open Font License 1.1\n\n${oflLicenseText}`;
  // A comment cannot contain its own terminator. The OFL text has neither sequence, but
  // guarding here means an edit to the licence file can never produce a broken document.
  const safe = body.replace(/--!?>/g, '-- >').replace(/\*\//g, '* /');
  return syntax === 'html' ? `<!--\n${safe}\n-->` : `/*\n${safe}\n*/`;
}

// ── User-imported fonts (embedded in the template + its export) ───────────────

import type { AssetFile } from './types';
import { firstCopyrightLine, type FontLicence } from './googleFontLicence';
import { matchesOf } from './regexMatches.js';

export interface CustomFont {
  /** CSS font-family name (derived from the file name, user-editable). */
  family: string;
  /** @font-face format() string: woff2 | woff | truetype | opentype. */
  format: string;
  /** The font file as a data-URL asset at fonts/<file> — ships inside the export. */
  asset: AssetFile;
  /**
   * Whether this face renders equal-width digits — the imported counterpart of
   * `BundledFont.tabularFigures`, measured by `measureTabularFigures` when the file lands.
   *
   * Optional because it is ADDITIVE: a template saved before this existed carries no flag, and
   * an absent flag reads as "unknown". `numericFontStack` treats unknown as "cannot", so an
   * older project's numbers fall back to the mono stack rather than silently jiggling.
   */
  tabularFigures?: boolean;
  /**
   * The licence the file is redistributed under, when the studio fetched it (a Google Fonts
   * family, model/googleFontLicence.ts). Written into the @font-face rule by `customFontFaceCss`,
   * so it travels wherever the rule does. Absent for an upload or an installed font, whose
   * licence the user vouches for. Additive optional, like `tabularFigures`.
   */
  licence?: FontLicence;
}

/**
 * Measure whether a loaded font family renders equal-width digits. Browser-side and cheap
 * (ten layout reads on a detached element), so every import surface can afford to ask.
 *
 * The face must already be registered with `document.fonts` — call `registerAppFont` first, or
 * this measures the fallback and reports its figures instead of the imported one's.
 */
export function measureTabularFigures(family: string): boolean {
  try {
    const el = document.createElement('div');
    document.body.appendChild(el);
    // At BOTH weights the catalog sets numbers in. Evenness is weight-dependent on a variable
    // face - Oswald's digits are perfectly even at 400 and span 16% of the em at 700 - so a
    // single-weight probe reports a face as tabular that visibly is not.
    let even = true;
    for (const weight of [400, 700]) {
      el.style.cssText =
        'position:fixed;left:-9999px;top:0;font-size:200px;white-space:pre;' +
        `font-variant-numeric:tabular-nums;font-weight:${weight};font-family:"${family}"`;
      const widths: number[] = [];
      for (let d = 0; d <= 9; d++) {
        el.textContent = String(d);
        widths.push(el.getBoundingClientRect().width);
      }
      // Half a pixel at 200px type is layout rounding, not a visible jiggle.
      if (Math.max(...widths) - Math.min(...widths) > 0.5) even = false;
    }
    el.remove();
    return even;
  } catch {
    // No DOM (a test runner, a server build): unknown, which numericFontStack reads as "cannot".
    return false;
  }
}

/** Map a font file extension to its @font-face format() string. */
export function fontFormatForExt(ext: string): string {
  return { woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype' }[ext.toLowerCase()] ?? 'woff2';
}

/**
 * THE safe relative asset path for an imported font file: `fonts/<sanitized>.<ext>`. The one
 * path builder every import surface uses (wizard Style step, FontPicker upload, Local Font
 * Access embed, the editor's Style panel) - a space or unicode in a filename used to ride
 * verbatim into the asset path and the emitted url(), which three hand-rolled builders
 * agreed on only by luck. Never a bundled face's path. A path already saved is kept as it is.
 */
export function fontAssetPath(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const base =
    (dot >= 0 ? fileName.slice(0, dot) : fileName).replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'font';
  const ext = dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : 'woff2';
  // An upload named like a bundled file (`archivo.woff2`) would share its path, so a package
  // holding both could ship only one of them (#1754). It gets its own name instead. Compared
  // without case: a package unpacked on Windows or macOS folds `Archivo.woff2` onto it too.
  const bundled = (name: string) => FONTS.some((f) => [f.file, latinExtFile(f)].some((b) => b.toLowerCase() === name.toLowerCase()));
  return `fonts/${bundled(`${base}.${ext}`) ? `${base}-upload` : base}.${ext}`;
}

/** A readable family name from a font file name ("Neue-Machina_Bold.otf" -> "Neue Machina Bold"). */
export function familyFromFileName(name: string): string {
  const base = name.replace(/\.(woff2|woff|ttf|otf)$/i, '');
  return base.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim() || 'My Font';
}

/** The visible @font-face rule for an imported font (the file ships with the export). */
export function customFontFaceCss(font: CustomFont): string {
  return `/* Imported font (your file — embedded in the template and its export). */
@font-face {
  font-family: "${font.family}";
  src: url("${font.asset.path}") format("${font.format}");
  font-weight: 100 900;        /* one file, weight unknown: a static file is drawn as it is, a variable one along its axis, never a synthesised bold */
  font-display: swap;          /* show fallback text until the font loads */
  /* Single file: the style controls offer Regular only. Add more @font-face rules with
     their own files and font-weight for true weights. */${font.licence ? `\n${fontLicenceCss(font.licence)}` : ''}
}`;
}

// ── The licence of an imported font, carried in its stylesheet (issue #3080) ──────────────
//
// INSIDE the @font-face rule, as its last comment, because every path that moves, swaps or
// compares a face takes the rule whole (`[^}]*` up to its closing brace: a look's font swap in
// packets.ts, brandApplication.ts, importedFontFamilies), so the licence goes wherever the
// face goes and leaves with it. The header is the one `noacg fonts add` writes above its rules
// (cli/src/googleFonts.ts), so the export reads both alike. OFL 1.1 §2 allows the licence as a
// human-readable header; the export also copies it into fonts/FONT_LICENSES.md.

const LICENCE_COMMENT_RE = /\/\* ([^\n*]+): font licence \(([^)\n]+)\)\. It travels with these @font-face rules\.\n\n([\s\S]*?)\n\*\//g;

/** A stylesheet with its font licence comments taken out: a face is the same font with or without one. */
export function withoutFontLicences(css: string): string {
  return css.replace(new RegExp(`\\n?${LICENCE_COMMENT_RE.source}`, 'g'), '');
}

/** The licence as the comment written into the face's rule. A comment cannot hold its own end. */
export function fontLicenceCss(licence: FontLicence): string {
  const body = licence.text.includes(licence.copyright) ? licence.text : `${licence.copyright}\n\n${licence.text}`;
  const safe = (s: string) => s.replace(/\*\//g, '* /');
  return `/* ${safe(licence.family).replace(/[*\n]/g, '')}: font licence (${licence.name}). It travels with these @font-face rules.\n\n${safe(body.trim())}\n*/`;
}

/** Every font licence a stylesheet carries, once per family and text. */
export function fontLicencesInCss(css: string): Array<{ family: string; name: string; text: string }> {
  const seen = new Set<string>();
  return matchesOf(css, LICENCE_COMMENT_RE)
    .map((m) => ({ family: m[1].trim(), name: m[2], text: m[3].trim() }))
    .filter((l) => {
      const key = `${l.family}\n${l.text}`;
      return seen.has(key) ? false : (seen.add(key), true);
    });
}

/** The licence written into the rule that ships `assetPath`, read back as a `FontLicence` - so
 *  a look captured from a graphic keeps it (packets.ts). */
export function fontLicenceForAsset(css: string, assetPath: string): FontLicence | undefined {
  const rule = matchesOf(css, /@font-face\s*\{[^}]*\}/g).map((m) => m[0]).find((r) => matchesOf(r, /url\(\s*["']?([^"')\s]+)["']?\s*\)/g).some((m) => m[1] === assetPath));
  if (!rule) return undefined;
  // Inside the rule (the picker), else the stylesheet's licence for the rule's family (the CLI
  // writes one comment above all of a family's rules).
  const family = ruleFamily(rule)?.toLowerCase();
  const found = fontLicencesInCss(rule)[0] ?? fontLicencesInCss(css).find((l) => l.family.toLowerCase() === family);
  if (!found) return undefined;
  const copyright = firstCopyrightLine(found.text);
  return { family: found.family, name: found.name, copyright, text: found.text };
}

/** fonts/FONT_LICENSES.md: the bundled-font notice, then the licence of every imported font
 *  whose stylesheet carries one. With none it is `FONT_LICENSE_NOTE`, byte for byte. */
export function fontLicenseNote(css: string): string {
  const imported = fontLicencesInCss(css);
  if (!imported.length) return FONT_LICENSE_NOTE;
  const sections = imported.map((l) => `## ${l.family} (${l.name})\n\n${l.text}`).join('\n\n----------------------------------------------------------------------\n\n');
  const paragraph =
    `Imported fonts are NOT covered by the bundled set's licence. The licence of each font that came\n` +
    `from Google Fonts (${imported.map((l) => l.family).join(', ')}) follows it, under "Imported fonts".\n` +
    'Any other font you imported yourself is governed by its own licence — make sure you have the\n' +
    'right to embed and distribute it before sharing a package that contains one.';
  return `${licenseNoteWith(paragraph)}\n\n----------------------------------------------------------------------\n\n# Imported fonts\n\n${sections}\n`;
}

export function customFontStack(font: CustomFont): string {
  return `"${font.family}", Arial, sans-serif`;
}

/**
 * Make an imported font renderable in the builder UI itself (pickers, live preview host).
 * Best-effort; the template preview works regardless because it inlines the asset.
 */
export function registerAppFont(family: string, dataUrl: string): Promise<void> {
  try {
    // Every weight, as `customFontFaceCss` declares it: the builder previews the file as it airs.
    const face = new FontFace(family, `url(${dataUrl})`, { weight: '100 900' });
    return face
      .load()
      .then((f) => {
        (document as Document & { fonts: FontFaceSet }).fonts.add(f);
      })
      .catch(() => {
        /* non-fatal — UI falls back to the default font */
      });
  } catch {
    return Promise.resolve();
  }
}

/**
 * Register an imported font AND measure its figures in one step - the shape every import
 * surface wants. Awaiting the registration matters: `measureTabularFigures` called before the
 * face is in `document.fonts` measures the FALLBACK and reports its digits as the import's.
 */
export async function registerAndMeasureFont(family: string, dataUrl: string): Promise<boolean> {
  await registerAppFont(family, dataUrl);
  return measureTabularFigures(family);
}
