// THE NEUTRAL SCAFFOLD: a graphic type's SEMANTICS without a catalog LOOK.
//
// A type owns the broadcast half of a graphic - its fields and their roles, the state machine
// and its operator controls, the required structural parts, the capabilities - and wraps
// whatever design it is given in four platform passes (`variantsFromType`: attachMachine,
// missingParts, withLineValues, withContentValues). Every shipped design is a composed, styled
// catalog look. This module supplies the OTHER kind of design: a valid, UNSTYLED spine that
// carries the type's semantics and runtime and imposes no composition - the starting point for
// a coding agent (docs/AGENT_CLI.md) that wants the scoreboard's machine and four fields and
// will draw the look itself, or for anyone who wants the contract without the catalog's taste.
//
// It builds through the category's OWN assembler (the standard `makeDefineVariant` factories,
// the scoreboard's `defineScoreboardVariant` - with the type's own runtime in place of the
// match clock where its catalog designs share one - and the quiz's `defineQuizVariant`), so the result inherits the :root contract, the
// `.<prefix>-box` / `-mask` spine, the field ids in declaration order, `runtimeJs`, the marked
// ANIMATION region converted to NOACG_ANIM, the SPX definition and export readiness - exactly
// what the catalog's designs get, with plain CSS in the place of a look. A type is a declaration
// and never a second way to build a template (graphicType.ts); this is a design like any other.
//
// COVERAGE is honest rather than total: the categories whose assembler is the shared standard
// one (lower thirds, info cards, corner bugs), the scoreboard family (with the duel score's own
// runtime), and the quiz show board. A type whose category has its own assembler shape
// (tickers, credits, the classic answer boards, competition, ...) returns null - the catalog
// chassis and the typeless spine (`neutralSpineFor`) are still available for it.
//
// `neutralSpineFor` is the TYPELESS scaffold: an arbitrary field list - what an agent building a
// graphic NoaCG has no type for declares - as a valid `blank` template with the implicit linear
// machine: the control layer derives an input per field and Take/Update/Next/Out from it
// (docs/CONTROL_LAYER.md), no category consulted.

import type { FieldKind, FieldOption } from '../../model/fieldModel';
import type { SpxField } from '../../model/types';
import { EVERY_FILE, replaceDefinitionInHtml } from '../../model/spxDefinition';
import { BOTTOM_INSET, type Palette, type ResolvedOptions, type TemplateVariant, type WizardOptions } from '../../model/wizard';
import { DATA_SOURCE_CLASS, dataSourceCss } from '../shared/base';
import { lineMasksFor, makeDefineVariant, type CategorySpec, type StandardDesign } from '../shared/standard';
import { defineVariant as defineLowerThirdVariant } from '../lowerThirds/shared';
import { defineCardVariant } from '../infoCards/shared';
import { defineBugVariant } from '../cornerBug/shared';
import { defineScoreboardVariant, type SbDesign } from '../scoreboards/shared';
import { duelRuntimeJs } from '../scoreboards/duelShared';
import { clockSpanHtml } from '../scoreboards/scorebugShared';
import { matchBoardRuntimeJs, teamColoursRuntimeJs } from '../scoreboards/boardRuntimes';
import { defineQuizVariant, showBoardRowsHtml, SHOW_BOARD_CONTENT, type QuizContent, type QuizDesign } from '../quiz/shared';
import { typeFieldsToSpx, typeLines, type GraphicType, type TypeDesign, type TypeField } from './graphicType';

type StandardFactory = ReturnType<typeof makeDefineVariant>;

/**
 * The scaffold's placeholder colours: plain greys that read on air and look undesigned. They used
 * to be the house palette (near-black panel, amber accent), and an author who starts from a
 * finished-looking graphic hands in that graphic: of sixteen one-line requests, fourteen came back
 * on a near-black panel and half of them with an amber or gold accent (#3433).
 */
const WIREFRAME: Palette = {
  id: 'wireframe',
  name: 'Wireframe',
  styleTags: [],
  accent: '#c9cdd1',
  text: '#ffffff',
  textDim: '#e4e6e8',
  panel: '#54585e',
};

/** The shared `:root` comments offer a finished look to retint; a scaffold's values are blanks. */
function wireframeNotes<T extends { css: string }>(template: T): T {
  return {
    ...template,
    css: template.css
      .replace('change these variables to retint the whole graphic.', "placeholders. Set them from your design; NoaCG's Style panel edits them.")
      .replace('/* the one accent color */', '/* placeholder accent */'),
  };
}

/** The categories whose assembler is the shared standard one, by `type.structure.category`. */
const STANDARD_FACTORIES: Record<string, StandardFactory> = {
  'lower-third': defineLowerThirdVariant,
  'info-card': defineCardVariant,
  'corner-bug': defineBugVariant,
};

/**
 * The runtime functions a type's machine CALLS from its state timelines (`calls: [{call}]`).
 * A called function is design-owned runtime code - the live bug's word painter, the sponsor
 * rotation, the podium's spotlight - unless the category's own assembler ships it; a neutral
 * spine that does not carry it would offer buttons that fire into nothing, which is not an
 * honest scaffold.
 */
function machineCalls(machine: unknown): Set<string> {
  const out = new Set<string>();
  walkMachine(machine, (m) => {
    if (Array.isArray(m.calls)) for (const c of m.calls) if (c && typeof c === 'object' && typeof (c as { call?: unknown }).call === 'string') out.add((c as { call: string }).call);
  });
  return out;
}

/** Every layer key any timeline in a type's machine animates (`layers: { accent: ... }`). */
function machineLayers(machine: unknown): Set<string> {
  const out = new Set<string>();
  walkMachine(machine, (m) => {
    if (m.layers && typeof m.layers === 'object') for (const key of Object.keys(m.layers)) out.add(key);
  });
  return out;
}

/** Visit every object in a type's machine declaration, depth first. */
function walkMachine(node: unknown, visit: (m: Record<string, unknown>) => void): void {
  if (Array.isArray(node)) node.forEach((n) => walkMachine(n, visit));
  else if (node && typeof node === 'object') {
    visit(node as Record<string, unknown>);
    Object.values(node).forEach((v) => walkMachine(v, visit));
  }
}

/** What the scoreboard assembler's own runtime defines for every design (shared/matchClock.ts):
 *  the match-clock verbs, the `mark*` state markers and the repaint of both (scoreboards/shared.ts). */
const SCOREBOARD_RUNTIME_CALL = /^(?:mark(?:InPlay|Break|Final|Live)|paintMatchState|(?:start|stop|reset|paint|tick|init)MatchClock|matchClock\w*)$/;

/**
 * Scoreboard types whose catalog designs share a runtime of their own instead of the match
 * clock. Keyed by TYPE, because such a runtime reads the type's own field ids (the duel's
 * scores are f1 and f3); `calls` is what it defines for the machine to call.
 */
const SCOREBOARD_TYPE_RUNTIMES: Record<string, { calls: string[]; js: () => string }> = {
  'duel-score': { calls: ['scorePoint', 'markFinal', 'markLive'], js: duelRuntimeJs },
};

/**
 * Quiz types with a neutral board, and the content their rows are drawn from. The quiz
 * assembler builds its fields from a `QuizContent`, not from the type, so a quiz type qualifies
 * only where that content is known to match its declared fields.
 */
const QUIZ_CONTENT: Record<string, QuizContent> = {
  'quiz-show': SHOW_BOARD_CONTENT,
};

/** What the quiz assembler's runtime defines for a board with this content (quiz/shared.ts):
 *  the lock and the audience result only where the content keeps them. */
function quizRuntimeCalls(content: QuizContent): string[] {
  return [
    'applySelection',
    'revealAnswer',
    ...(content.lock === false ? [] : ['applyLock']),
    ...(content.audience === false ? [] : ['applyAudienceResult']),
  ];
}

/** Is a neutral design available for this type? (See the coverage note above.) */
export function hasNeutralDesign(type: GraphicType): boolean {
  const category = type.structure.category;
  const calls = [...machineCalls(type.machine)];
  if (category === 'quiz') {
    const content = QUIZ_CONTENT[type.id];
    return !!content && calls.every((c) => quizRuntimeCalls(content).includes(c));
  }
  if (category === 'scoreboard') {
    // A type's own runtime REPLACES the match clock (`matchClock: false`), so it must define
    // every call the machine makes.
    const own = SCOREBOARD_TYPE_RUNTIMES[type.id];
    return calls.every((c) => (own ? own.calls.includes(c) : SCOREBOARD_RUNTIME_CALL.test(c)));
  }
  if (!(category in STANDARD_FACTORIES)) return false;
  return calls.length === 0;
}

/**
 * The type's neutral design - a `TypeDesign` exactly like the catalog's, so `variantFromType`
 * (and so `variantsFromType`'s four platform passes) compile it the ordinary way. Null when the
 * type's category has no neutral builder yet.
 */
export function neutralDesignFor(type: GraphicType): TypeDesign | null {
  if (!hasNeutralDesign(type)) return null;
  const category = type.structure.category;
  return {
    id: `${type.id}-neutral`,
    name: `${type.name} (neutral)`,
    description:
      `The ${type.name} type's fields, state machine, controls and runtime on a plain, valid spine - ` +
      'a scaffold to design on, not a look.',
    styleTag: 'minimal',
    palette: WIREFRAME,
    fontId: 'inter',
    create: (t, options) =>
      wireframeNotes(
        (category === 'scoreboard'
          ? neutralScoreboardVariant(t)
          : category === 'quiz'
            ? neutralQuizVariant(t, QUIZ_CONTENT[t.id])
            : neutralStandardVariant(t, STANDARD_FACTORIES[category])
        ).create(options),
      ),
  };
}

// ── Standard categories ──────────────────────────────────────────────────────

function specFor(type: GraphicType): Omit<TemplateVariant, 'create'> {
  const lineCount = type.fields.filter((f) => f.role === 'line').length;
  return {
    id: `${type.id}-neutral`,
    typeId: type.id,
    category: type.structure.category,
    name: `${type.name} (neutral)`,
    styleTag: 'minimal',
    description: `Neutral scaffold of the ${type.name} type.`,
    maxLines: Math.max(type.capabilities.maxLines, lineCount),
    suggestedLines: typeLines(type.fields),
    logo: type.capabilities.logo,
    animationPresets: type.capabilities.animationPresets,
    defaultPalette: WIREFRAME,
    defaultFontId: 'inter',
    defaultZone: type.capabilities.defaultZone,
    bottomInset: BOTTOM_INSET, // a scaffold to design on, not one of the minimal family's looks
    ...(type.capabilities.defaultSteps ? { defaultSteps: true } : {}),
  };
}

function neutralStandardVariant(type: GraphicType, define: StandardFactory): TemplateVariant {
  const spec = specFor(type);
  return define(spec, { name: spec.name, description: spec.description, uicolor: '7' }, (o) =>
    neutralStandardDesign(type, o),
  );
}

/**
 * The spine for a standard-category type. The LINE fields are the masked lines every standard
 * design has (`lineMasksFor`, ids f0..n-1 from the resolved options); the type's other fields
 * follow with the ids `typeFieldsToSpx` assigns in declaration order - a `data` value as a
 * visible line, a `hidden` value as a hidden source the runtime reads, a `logo` as an image
 * element - and any other part the type requires as an empty, honestly named node.
 *
 * NOTE: the ids assume the caller passes no operator `extraFields` (the assembler numbers those
 * between the lines and the design's own fields); the bridge's scaffold never does.
 */
function neutralStandardDesign(type: GraphicType, o: ResolvedOptions): StandardDesign {
  const p = type.structure.prefix;
  const spx = typeFieldsToSpx(type.fields);
  const rest = type.fields
    .map((field, i) => ({ field, spx: spx[i] }))
    .filter(({ field }) => field.role !== 'line');
  const hasAccent = type.structure.parts.some((part) => part.selector === `.${p}-accent`);
  const emittedClasses = new Set([`${p}-box`, `${p}-mask`, `${p}-accent`, `${p}-stack`, `${p}-logo`, `${p}-data`]);
  // A type that requires a media part (the logo-only bug) gets its logo INSIDE that part, over a
  // worded placeholder: with no text beside it, an empty slot would put nothing on air at all.
  const wantsMedia = type.structure.parts.some((part) => part.required && part.selector === `.${p}-media`);
  let media = false;

  const lines: string[] = [];
  const holders: string[] = [];
  for (const { field, spx: f } of rest) {
    if (field.role === 'hidden') {
      holders.push(`    <!-- ${field.label} (${f.field}) — input only: SPX writes it here, the runtime reads it. -->\n` +
        `    <div id="${f.field}" class="${DATA_SOURCE_CLASS}">${escapeText(f.value)}</div>`);
    } else if (field.role === 'logo' && wantsMedia && !media) {
      media = true;
      emittedClasses.add(`${p}-media`);
      lines.push(`        <!-- ${field.label} (${f.field}) over its placeholder; a picked file adds .has-image, which hides the placeholder. -->\n` +
        `        <div class="${p}-media">\n` +
        `          <div class="${p}-mark">${escapeText(field.label.toUpperCase())}</div>\n` +
        `          <img id="${f.field}" class="${p}-logo" style="display: none" alt="" />\n` +
        `        </div>`);
    } else if (field.role === 'logo') {
      lines.push(`        <!-- ${field.label} (${f.field}) — an image path; empty hides the element. -->\n` +
        `        <img id="${f.field}" class="${p}-logo" alt="" />`);
    } else {
      lines.push(`        <!-- ${field.label} (${f.field}) — SPX writes this field's value straight into the element. -->\n` +
        `        <div class="${p}-mask"><span id="${f.field}" class="${p}-data">${escapeText(f.value)}</span></div>`);
    }
  }
  // Every other required class part the type promises, as an empty node inside the box.
  const extraParts = type.structure.parts
    .filter((part) => part.required && part.selector.startsWith('.') && !emittedClasses.has(part.selector.slice(1)))
    .map((part) => `      <!-- ${part.id}: a part the ${type.name} type requires; draw it or leave it empty. -->\n` +
      `      <div class="${part.selector.slice(1)}"></div>`);

  const html = [
    `    <!-- NEUTRAL SCAFFOLD: a valid ${type.name}. The structure below is the contract (the box,`,
    `         one mask per line, the ids); everything about how it LOOKS is yours to change. -->`,
    `    <div class="${p}-box">`,
    ...(hasAccent ? [`      <div class="${p}-accent"></div>`] : []),
    `      <div class="${p}-stack">`,
    lineMasksFor(p, o, '        '),
    ...lines,
    `      </div>`,
    ...extraParts,
    `    </div>`,
    ...holders,
  ].join('\n');

  return {
    plainMask: true,
    html,
    css: neutralCss(p, { accent: hasAccent, holders: holders.length > 0, media }),
    hasAccent,
    extraFields: rest.map(({ spx: f }) => f),
  };
}

/** The plain stylesheet: every colour through the :root vars, every size through --scale and
 *  --type-scale, readable sizes, no composition beyond a stack in a panel. */
function neutralCss(p: string, has: { accent: boolean; holders: boolean; media?: boolean }): string {
  return `/* WIREFRAME - placeholder geometry, not a design. Write your own; keep the class names the
   structure contract names (.${p}-box, .${p}-mask${has.accent ? `, .${p}-accent` : ''}) and the
   :root variables above, and the editor, the Style panel and the timeline keep working. */
.${p}-box {
  display: flex;                   /* accent bar beside the stack of lines */
  align-items: stretch;
  gap: calc(20px * var(--scale));
  padding: calc(20px * var(--scale)) calc(28px * var(--scale));
  background: var(--panel-bg);     /* the panel behind the text */
  color: var(--text-color);
}
${has.accent ? `.${p}-accent {
  flex: 0 0 auto;
  width: calc(6px * var(--scale));  /* a plain accent bar - the one accent colour */
  background: var(--accent);
  border-radius: calc(3px * var(--scale));
}
` : ''}.${p}-stack {
  display: flex;
  flex-direction: column;
  gap: calc(6px * var(--scale));
  min-width: 0;                    /* lets long lines wrap instead of pushing the panel */
}
.${p}-name {
  font-size: calc(48px * var(--scale) * var(--type-scale));
  font-weight: 700;
  line-height: 1.3;                /* the mask clips at the line box: tighter cuts the tails off g and y in some faces */
}
.${p}-title {
  font-size: calc(28px * var(--scale) * var(--type-scale));
  font-weight: 500;
  color: var(--text-dim);
  line-height: 1.3;
}
.${p}-extra {
  font-size: calc(24px * var(--scale) * var(--type-scale));
  color: var(--text-dim);
  line-height: 1.3;
}
.${p}-data {
  font-size: calc(40px * var(--scale) * var(--type-scale));
  font-weight: 700;
  font-variant-numeric: tabular-nums;  /* numbers keep their width while they change */
}
.${p}-logo {
  display: block;
  height: calc(64px * var(--scale));
  width: auto;
}
${has.media ? `.${p}-media {
  display: grid;                   /* the placeholder and the logo share one cell */
  place-items: center;
}
.${p}-media > * {
  grid-area: 1 / 1;
}
.${p}-mark {
  padding: calc(14px * var(--scale)) calc(20px * var(--scale));
  border: calc(2px * var(--scale)) dashed var(--text-dim);  /* a slot waiting for its file */
  font-size: calc(20px * var(--scale) * var(--type-scale));
  font-weight: 700;
  letter-spacing: 0.08em;
  color: var(--text-dim);
}
.${p}-media.has-image .${p}-mark {
  display: none;                   /* a picked logo replaces the placeholder */
}
` : ''}${has.holders ? `\n${dataSourceCss}\n` : ''}`;
}

// ── Scoreboards ──────────────────────────────────────────────────────────────

function neutralScoreboardVariant(type: GraphicType): TemplateVariant {
  const spec = specFor(type);
  return defineScoreboardVariant(
    spec,
    { name: spec.name, description: spec.description, uicolor: '7' },
    () => neutralScoreboardDesign(type),
  );
}

/**
 * The scoreboard family's spine, built from the TYPE's own field contract. The plain scorebug
 * is four fields; the sports-pack boards own richer sets (a clock, a period, crests, club
 * colours, an event card) and the assembler lets a design own its fields (`SbDesign.fields`) -
 * so the neutral design declares exactly the type's fields, pairs its line fields into rows of
 * two (team + score reads naturally; an odd count just ends with a single), draws a visible
 * element for every text `data` field, an image for a logo or image field, a hidden source for
 * every `hidden` one and for what a runtime reads rather than airs (club colours, the period
 * breakdown), and an empty node for every other part the type requires (`.scoreboard-pip`,
 * `#scoreboard-periods` - the runtime hooks the type's machine and the match-clock wire expect
 * to find). The clock FIELD is itself the `.scoreboard-clock` element, so the time on air is the
 * one the match clock ticks (#3196).
 */
function neutralScoreboardDesign(type: GraphicType): SbDesign {
  const p = type.structure.prefix; // 'scoreboard'
  const requires = (selector: string) => type.structure.parts.some((part) => part.required && part.selector === selector);
  const hasAccent = type.structure.parts.some((part) => part.selector === `.${p}-accent`);
  // The match clock ticks the ONE `.scoreboard-clock` element (shared/matchClock.ts), so the
  // clock FIELD is drawn as that element: an empty clock div beside a static clock field put a
  // second, dead time on air (#3196).
  const clockOnField = requires(`.${p}-clock`) && type.fields.some((f) => f.key === 'clock' && f.role === 'line');
  // The period breakdown is a repeating source the match-board runtime rebuilds into
  // `#scoreboard-periods`; drawn as text it put "Q1 | 0 | 0" on air.
  const periodsSource = requires(`#${p}-periods`);
  const spx = typeFieldsToSpx(type.fields);
  const entries = type.fields.map((field, i) => ({ field, spx: spx[i] }));
  const lines = entries.filter(({ field }) => field.role === 'line');
  const rows: string[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const pair = lines.slice(i, i + 2).map(({ field, spx: f }) => {
      if (clockOnField && field.key === 'clock') {
        return `          <!-- ${field.label} (${f.field}): the match clock. The runtime ticks this element and Start clock runs it. -->\n` +
          `          <div class="${p}-mask ${p}-score-mask">${clockSpanHtml(f.field, 'up', f.value)}</div>`;
      }
      const score = field.kind === 'number';
      // A score's mask holds its width; the team name beside it is the line that wraps.
      return `          <!-- ${field.label} (${f.field}) -->\n` +
        `          <div class="${p}-mask${score ? ` ${p}-score-mask` : ''}"><span id="${f.field}" class="${score ? `${p}-score` : `${p}-team`}">${escapeText(f.value)}</span></div>`;
    });
    rows.push(`        <div class="${p}-row">\n${pair.join('\n')}\n        </div>`);
  }
  const extras: string[] = [];
  const holders: string[] = [];
  const colourHolders = new Set<string>();
  for (const { field, spx: f } of entries) {
    if (field.role === 'line') continue;
    // A colour is never drawn as text: it would air as "#f6a623". It is a hidden holder the
    // colour runtime lifts onto the root as --team-a / --team-b (scoreboards/boardRuntimes.ts).
    const colourClass = field.kind === 'color'
      ? (field.key === 'colourB' ? `${p}-colour-b` : field.key === 'colourA' || field.key === 'colour' ? `${p}-colour-a` : null)
      : null;
    if (colourClass) colourHolders.add(colourClass);
    const sourceClass = colourClass ?? (periodsSource && field.key === 'periods' ? `${p}-periods-src` : null);
    if (field.role === 'hidden' || field.kind === 'color' || sourceClass) {
      holders.push(`    <!-- ${field.label} (${f.field}) — input only: SPX writes it here, the runtime reads it. -->\n` +
        `    <div id="${f.field}" class="${sourceClass ? `${sourceClass} ` : ''}${DATA_SOURCE_CLASS}">${escapeText(f.value)}</div>`);
    } else if (field.role === 'logo' || field.kind === 'image') {
      extras.push(`        <!-- ${field.label} (${f.field}) — an image path; empty hides the element. -->\n` +
        `        <img id="${f.field}" class="${p}-logo" alt="" />`);
    } else {
      extras.push(`        <!-- ${field.label} (${f.field}) — SPX writes this field's value straight into the element. -->\n` +
        `        <div class="${p}-mask"><span id="${f.field}" class="${p}-data">${escapeText(f.value)}</span></div>`);
    }
  }
  const fieldIds = new Set(spx.map((f) => f.field));
  const emittedClasses = new Set([`${p}-box`, `${p}-mask`, `${p}-accent`, `${p}-stack`, `${p}-row`, `${p}-team`, `${p}-score`, `${p}-data`, `${p}-logo`, ...(clockOnField ? [`${p}-clock`] : [])]);
  const extraParts = type.structure.parts
    .filter((part) => part.required)
    .filter((part) => (part.selector.startsWith('#') ? !fieldIds.has(part.selector.slice(1)) : !emittedClasses.has(part.selector.slice(1))))
    .map((part) => {
      const token = part.selector.slice(1);
      const attr = part.selector.startsWith('#') ? `id="${token}" class="${p}-part"` : `class="${token}"`;
      return `      <!-- ${part.id}: a part the ${type.name} type requires (its runtime looks for it); draw it or leave it empty. -->\n` +
        `      <div ${attr}></div>`;
    });
  // Only a machine that animates the accent layer may be said to drive it (#3196).
  const drivesAccent = hasAccent && machineLayers(type.machine).has('accent');
  const teamChips = colourHolders.has(`${p}-colour-a`) && colourHolders.has(`${p}-colour-b`);
  const colourCss = teamChips
    ? `/* The club colours, lifted onto the root by the runtime; the accent when none is set. */
.${p}-row:nth-child(1) .${p}-team { border-left: calc(6px * var(--scale)) solid var(--team-a, var(--accent)); padding-left: calc(12px * var(--scale)); }
.${p}-row:nth-child(2) .${p}-team { border-left: calc(6px * var(--scale)) solid var(--team-b, var(--accent)); padding-left: calc(12px * var(--scale)); }
`
    : colourHolders.size > 0 && hasAccent
      ? `/* The team colour, lifted onto the root by the runtime; the accent when none is set. */
.${p}-accent { background: var(--team-a, var(--accent)); }
`
      : '';
  const hasHolders = holders.length > 0;
  const ownRuntime = SCOREBOARD_TYPE_RUNTIMES[type.id];
  return {
    plainMask: true,
    html: [
      `    <!-- NEUTRAL SCAFFOLD: a valid ${type.name} - the type's fields in one panel. The structure is`,
      `         the contract; the look is yours. -->`,
      `    <div class="${p}-box">`,
      ...(hasAccent ? [`      <div class="${p}-accent"></div>`] : []),
      `      <div class="${p}-stack">`,
      ...rows,
      ...extras,
      `      </div>`,
      ...extraParts,
      `    </div>`,
      ...holders,
    ].join('\n'),
    css: `/* WIREFRAME - placeholder geometry, not a design. Write your own; keep .${p}-box, the masks${clockOnField ? `,
   .${p}-clock on the clock field (the element the match clock ticks)` : ''} and the ids${drivesAccent ? `, and the machine keeps driving .${p}-accent` : ''}. */
.${p}-box {
  display: flex;
  align-items: stretch;
  gap: calc(20px * var(--scale));
  padding: calc(16px * var(--scale)) calc(24px * var(--scale));
  background: var(--panel-bg);
  color: var(--text-color);
}
${hasAccent ? `.${p}-accent {
  flex: 0 0 auto;
  width: calc(6px * var(--scale));  /* ${drivesAccent ? 'the marker the machine animates' : 'a plain accent bar'} */
  background: var(--accent);
  border-radius: calc(3px * var(--scale));
}
` : ''}${colourCss}.${p}-stack {
  display: flex;
  flex-direction: column;
  gap: calc(8px * var(--scale));
  min-width: 0;
}
.${p}-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: calc(40px * var(--scale));
}
.${p}-score-mask {
  flex: none;                      /* a reveal mask has no minimum width: without this a long team
                                      name beside it squeezes the score and its digits are cut */
}
.${p}-team {
  font-size: calc(40px * var(--scale) * var(--type-scale));
  font-weight: 700;
  letter-spacing: 0.02em;
}
.${p}-score,
.${p}-data${clockOnField ? `,
.${p}-clock` : ''} {
  font-size: calc(48px * var(--scale) * var(--type-scale));
  font-weight: 700;
  font-variant-numeric: tabular-nums;  /* numbers keep their width while they change */
}
.${p}-logo {
  display: block;
  height: calc(56px * var(--scale));
  width: auto;
}
.${p}-logo:not([src]),
.${p}-logo[src=""] {
  display: none;                   /* no image chosen yet: nothing on air, not an empty frame */
}
${periodsSource ? `/* The period breakdown the runtime builds from its hidden source: label, home, away. */
.${p}-period {
  display: flex;
  gap: calc(16px * var(--scale));
  font-size: calc(24px * var(--scale) * var(--type-scale));
  font-variant-numeric: tabular-nums;
  color: var(--text-dim);
}
` : ''}.${p}-part {
  min-height: calc(8px * var(--scale));  /* an empty required part - give it a look or leave it */
}
${ownRuntime ? `/* The type's runtime marks the leader on the root (.${p}-lead-a / -b) and the final call
   (.${p}-final). Once final, the other player's row steps back; a tie dims nobody. */
.${p}-row {
  transition: opacity 0.3s;
}
.${p}-final.${p}-lead-a .${p}-row:nth-child(2),
.${p}-final.${p}-lead-b .${p}-row:nth-child(1) {
  opacity: 0.4;
}
` : ''}${hasHolders ? `\n${dataSourceCss}\n` : ''}`,
    hasAccent,
    ...(ownRuntime
      ? { runtimeExtraJs: ownRuntime.js(), matchClock: false }
      : periodsSource
        ? { runtimeExtraJs: matchBoardRuntimeJs() }
        : colourHolders.size > 0
          ? { runtimeExtraJs: teamColoursRuntimeJs() }
          : {}),
    fields: spx,
    lineCount: lines.length,
    popFields: lines.filter(({ field }) => field.kind === 'number').map(({ spx: f }) => f.field),
  };
}

// ── Quiz boards ──────────────────────────────────────────────────────────────

function neutralQuizVariant(type: GraphicType, content: QuizContent): TemplateVariant {
  const spec = specFor(type);
  return defineQuizVariant(
    spec,
    { name: spec.name, description: spec.description, uicolor: '7' },
    (o) => neutralQuizDesign(o.lines[0]?.sample || content.question, content),
    undefined,
    content,
  );
}

/**
 * The quiz board's spine: the question in its mask, then the answer rows exactly as the
 * catalog's show boards write them (`showBoardRowsHtml`: a `.quiz-option-N` row, its
 * `.quiz-face`, a letter chip and the answer). The runtime marks a row `.quiz-sel` (the pick),
 * `.quiz-correct`, `.quiz-wrong` or `.quiz-dim` (the reveal); each is told apart by shape as
 * well as colour - an outline, a fill, a strike-through, a fade.
 */
function neutralQuizDesign(question: string, content: QuizContent): QuizDesign {
  return {
    plainMask: true,
    html: [
      `    <!-- NEUTRAL SCAFFOLD: a valid quiz board - the question, then one row per answer. The`,
      `         structure is the contract (the box, the mask, the numbered rows and their faces, the`,
      `         ids); how it looks is yours. -->`,
      `    <div class="quiz-box">`,
      `      <div class="quiz-mask"><span id="f0">${escapeText(question)}</span></div>`,
      `      <div class="quiz-options">`,
      showBoardRowsHtml(content),
      `      </div>`,
      `    </div>`,
    ].join('\n'),
    css: `/* WIREFRAME - placeholder geometry, not a design. Write your own; keep the class names above
   (the runtime marks the rows through .quiz-option and paints their .quiz-face) and the :root
   variables. The presets move the ROWS, so style the faces. */
.quiz-box {
  padding: calc(28px * var(--scale)) calc(32px * var(--scale));
  background: var(--panel-bg);     /* the panel behind the board */
  color: var(--text-color);
  border-radius: calc(6px * var(--scale));
  text-align: left;
}
.quiz-mask > span {
  font-size: calc(44px * var(--scale) * var(--type-scale));
  font-weight: 700;
  line-height: 1.3;                /* the mask clips at the line box */
}
.quiz-options {
  margin-top: calc(12px * var(--scale));
}
.quiz-option {
  padding-top: calc(10px * var(--scale));  /* margins, not gap: an older playout browser drops flex gap */
}
.quiz-face {
  display: flex;
  align-items: center;
  padding: calc(12px * var(--scale)) calc(16px * var(--scale));
  border: calc(3px * var(--scale)) solid transparent;  /* the pick's outline, reserved so nothing moves */
  border-radius: calc(4px * var(--scale));
  background: rgba(127, 127, 127, 0.14);
  transition: opacity 0.3s, background-color 0.2s, border-color 0.2s;
}
.quiz-letter {
  flex: none;
  width: calc(44px * var(--scale));
  font-size: calc(30px * var(--scale) * var(--type-scale));
  font-weight: 700;
  color: var(--accent);
}
.quiz-text {
  min-width: 0;
  overflow-wrap: anywhere;         /* a long answer wraps inside its row */
  font-size: calc(32px * var(--scale) * var(--type-scale));
  font-weight: 500;
  line-height: 1.2;
}
/* The pick: an outline. */
.quiz-sel .quiz-face {
  border-color: var(--accent);
}
/* The correct answer: filled, its words in the panel colour so they read on the accent. */
.quiz-correct .quiz-face {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--panel-bg);
}
.quiz-correct .quiz-letter {
  color: inherit;
}
/* A wrong pick: struck through, and it keeps its outline so the viewer sees whose it was. */
.quiz-wrong .quiz-text {
  text-decoration: line-through;
}
.quiz-wrong .quiz-face {
  border-color: var(--text-dim);
}
/* Every other row steps back. */
.quiz-dim .quiz-face {
  opacity: 0.4;
}
`,
    hasAccent: false,
    // The room the board settles at with its own words (the assembler's 1080px floor), held
    // fixed: the operator duplicates the board per question, and a board that re-sizes with
    // each question's text reads as a broken one. Longer words wrap, then shrink to fit.
    stageWidth: 1080,
  };
}

// ── The typeless spine ───────────────────────────────────────────────────────

/** One declared field of a typeless graphic - what an agent says its graphic needs. */
export interface NeutralFieldSpec {
  /** The operator-facing label ("Artist", "Progress"). */
  label: string;
  /** The control kind (model/fieldModel.ts), or `hidden`: a value the runtime reads and nobody
   *  draws (contract §5b) - SPX's `hidden` ftype in a `.noacg-data-source` holder. */
  kind: FieldKind | 'hidden';
  /** The starting value. */
  value?: string;
  /** `select` only: the allowed choices. */
  options?: FieldOption[];
}

/** The category a typeless graphic assembles through: the standard contract under a neutral
 *  prefix, typed `blank` (the type that loses nothing at playout - docs/CONTROL_LAYER.md). */
const NEUTRAL_CATEGORY: CategorySpec = {
  type: 'blank',
  prefix: 'graphic',
  rootComment: 'Graphic root — zone-positioned; opacity 0 until play() runs the entrance.',
  dataRegion: true,
};
const defineNeutralVariant = makeDefineVariant(NEUTRAL_CATEGORY);

const ftypeForKind = (kind: NeutralFieldSpec['kind']): SpxField['ftype'] => {
  switch (kind) {
    case 'hidden': return 'hidden';
    case 'lines': return 'textarea';
    case 'number': return 'number';
    case 'image': return 'filelist';
    case 'select': return 'dropdown';
    case 'toggle': return 'checkbox';
    case 'color': return 'color';
    default: return 'textfield';
  }
};

/**
 * A valid `blank` template from an arbitrary field list: text fields as the masked lines (ids
 * in declaration order among themselves), every other field as a design-owned element after
 * them - a visible value for numbers, lists, selects, toggles and colours, an image element for
 * pictures, and a `hidden` value as an undrawn holder after the box. No machine is declared, so
 * the implicit linear one applies and the operator gets an input per field plus the lifecycle
 * verbs. The prefix is `graphic`; the agent renames freely.
 *
 * The DEFINITION keeps the declared order, ids and all: the cue editor bands numbered rows
 * (control/cueFieldGroups.ts), so "Name 1, Points 1, Name 2, Points 2" must reach the operator as
 * written. Only the markup groups the lines first, which is the design's to rearrange.
 */
export function neutralSpineFor(fields: NeutralFieldSpec[], options: WizardOptions & { name?: string } = {}) {
  const name = options.name?.trim() || 'Graphic';
  const texts = fields.filter((f) => f.kind === 'text');
  const others = fields.filter((f) => f.kind !== 'text');
  // Each declared field's place in the list, by the id the assembler gives it: a label can repeat.
  const declaredAt = new Map(fields.map((f, i) => [f, i]));
  const rankById = new Map<string, number>(texts.map((f, j) => [`f${j}`, declaredAt.get(f) as number]));
  const variant = defineNeutralVariant(
    {
      id: 'graphic-neutral',
      category: 'lower-third',
      name,
      styleTag: 'minimal',
      description: 'A typeless graphic on the neutral spine.',
      maxLines: Math.max(1, texts.length),
      suggestedLines: texts.length
        ? texts.map((f) => ({ title: f.label, sample: f.value ?? '' }))
        : [{ title: 'Text', sample: 'Text' }],
      logo: 'none',
      animationPresets: ['fade', 'slide-up', 'mask-wipe', 'slide-down', 'flip-3d'],
      defaultPalette: WIREFRAME,
      defaultFontId: 'inter',
      defaultZone: 'bottom-left',
      bottomInset: BOTTOM_INSET,
    },
    { name, description: 'A typeless graphic on the neutral spine.', uicolor: '7' },
    (o) => {
      const p = NEUTRAL_CATEGORY.prefix;
      const base = o.lines.length + o.extraFields.length;
      others.forEach((f, i) => rankById.set(`f${base + i}`, declaredAt.get(f) as number));
      const extraFields: SpxField[] = others.map((f, i) => ({
        field: `f${base + i}`,
        ftype: ftypeForKind(f.kind),
        title: f.label,
        value: f.value ?? '',
        ...(f.kind === 'image' ? { assetfolder: './images/', extension: EVERY_FILE } : {}),
        ...(f.kind === 'select' && f.options?.length
          ? { items: f.options.map((opt) => ({ text: opt.label, value: String(opt.value) })) }
          : {}),
      }));
      const holders: string[] = [];
      const extras = others.flatMap((f, i) => {
        const id = `f${base + i}`;
        if (f.kind === 'hidden') {
          holders.push(`    <!-- ${f.label} (${id}): input only. SPX writes it here and the runtime reads it. -->\n` +
            `    <div id="${id}" class="${DATA_SOURCE_CLASS}">${escapeText(f.value ?? '')}</div>`);
          return [];
        }
        if (f.kind === 'image') {
          return `        <!-- ${f.label} (${id}): an image path. Empty hides the element; there is no placeholder. -->\n` +
            `        <img id="${id}" class="${p}-logo" alt="" />`;
        }
        return `        <!-- ${f.label} (${id}) — SPX writes this field's value straight into the element. -->\n` +
          `        <div class="${p}-mask"><span id="${id}" class="${p}-data">${escapeText(f.value ?? '')}</span></div>`;
      });
      const html = [
        `    <!-- NEUTRAL SPINE: a valid graphic with the fields you declared. The structure is the`,
        `         contract (the box, one mask per line, the ids); how it looks is yours. -->`,
        `    <div class="${p}-box">`,
        `      <div class="${p}-stack">`,
        lineMasksFor(p, o, '        '),
        ...extras,
        `      </div>`,
        `    </div>`,
        ...holders,
      ].join('\n');
      return { html, css: neutralCss(p, { accent: false, holders: holders.length > 0 }), hasAccent: false, extraFields, plainMask: true };
    },
  );
  const template = wireframeNotes(variant.create(options));
  // The assembler emits the lines first and the other fields after; put the definition back in
  // the order the author declared. A field no declaration made (none today) keeps its place.
  const declared = template.fields.filter((f) => rankById.has(f.field));
  declared.sort((a, b) => (rankById.get(a.field) as number) - (rankById.get(b.field) as number));
  let next = 0;
  const ordered = template.fields.map((f) => (rankById.has(f.field) ? declared[next++] : f));
  // The definition is already written into the markup, so it is written again from the new order.
  return { ...template, fields: ordered, html: replaceDefinitionInHtml(template.html, template.settings, ordered) };
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export type { TypeField };
